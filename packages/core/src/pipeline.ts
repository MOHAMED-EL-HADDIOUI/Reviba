import * as fs from 'node:fs';
import * as path from 'node:path';
import ignoreFactory from 'ignore';
import type {
  Finding,
  ReviewResult,
  FileDiff,
  EnclosingContext,
  RevibaConfig,
  Severity,
  Category,
  ReviewStats
} from './types.js';
import { extractGitDiff, type GetDiffOptions } from './diff.js';
import { StateStore } from './state.js';
import { filterGroundedFindings } from './verifier.js';
import { applyIgnoreDirectives } from './ignore-directives.js';
import { ResponseCache } from './cache.js';
import { redactSecrets } from './redact.js';
import { DEEP_CROSS_FILE_BRIEF, TRIAGE_CONFIRM_BRIEF, buildIntentMatchBrief } from './review-briefs.js';
import { logger } from './log.js';
import { resolveEffectiveModel } from './ai-provider.js';

export interface StaticAnalyzerRunner {
  run(
    files: string[],
    workspaceDir: string,
    fileLineFilters?: Map<string, Array<{ start: number; end: number }>>,
    config?: RevibaConfig['analyzers']
  ): Promise<Finding[]>;
}

export interface ContextExtractor {
  extract(
    filePath: string,
    workspaceDir: string,
    changedLineRanges: Array<{ start: number; end: number }>
  ): EnclosingContext[];
}

export interface LLMReviewRunner {
  review(
    input: {
      diffText: string;
      files: FileDiff[];
      staticFindings: Finding[];
      astContexts: EnclosingContext[];
      customInstructions?: string;
    },
    opts?: {
      /** Per-call model override (e.g. triage pass on a cheap model). */
      model?: string;
    }
  ): Promise<{
    findings: Finding[];
    summary?: string;
    usage?: { inputTokens: number; outputTokens: number; estimatedCostUsd: number };
  }>;
}

export type ReviewPhase = 'diff' | 'static' | 'context' | 'llm' | 'verify' | 'done';

export interface RunReviewOptions {
  workspaceDir: string;
  diffOptions?: GetDiffOptions;
  config: RevibaConfig;
  staticRunner?: StaticAnalyzerRunner;
  contextExtractor?: ContextExtractor;
  llmRunner?: LLMReviewRunner;
  stateStore?: StateStore;
  cache?: ResponseCache;
  maxFiles?: number;
  maxDiffSize?: number;
  redact?: boolean;
  dryRun?: boolean;
  /** Stated intent (commit message / PR description) for the opt-in intent-match pass. */
  intentCheck?: string;
  /** Called as each phase starts (powers CLI progress display). Never throws. */
  onPhase?: (phase: ReviewPhase) => void;
}

const SEVERITY_WEIGHTS: Record<Severity, number> = {
  critical: 3,
  warning: 2,
  suggestion: 1
};

/** Invoke the progress hook without ever breaking the review. */
function emitPhase(options: RunReviewOptions, phase: ReviewPhase): void {
  try {
    options.onPhase?.(phase);
  } catch {
    // Progress display must never fail a review.
  }
}

interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
  promptVersion?: string;
}

/** Sum token usage across sequential LLM passes (skips passes without usage). */
function sumUsage(
  base: TokenUsage,
  ...passes: Array<TokenUsage | undefined>
): TokenUsage {
  const out: TokenUsage = { ...base };
  for (const usage of passes) {
    if (!usage) {
      continue;
    }
    out.inputTokens += usage.inputTokens;
    out.outputTokens += usage.outputTokens;
    out.estimatedCostUsd =
      Math.round((out.estimatedCostUsd + usage.estimatedCostUsd) * 10000) / 10000;
    if (out.promptVersion === undefined && usage.promptVersion !== undefined) {
      out.promptVersion = usage.promptVersion;
    }
  }
  return out;
}

export async function runReviewPipeline(options: RunReviewOptions): Promise<ReviewResult> {
  const startTime = Date.now();
  const { workspaceDir, diffOptions = {}, config } = options;
  const stateStore = options.stateStore || new StateStore(workspaceDir);
  const cache =
    options.cache !== undefined
      ? options.cache
      : config.cacheEnabled !== false
      ? new ResponseCache(workspaceDir)
      : null;

  let cacheHits = 0;
  let cacheMisses = 0;
  let redactedSecretsCount = 0;
  let truncationNotice: string | undefined;

  // 1. Extract Git Diff
  emitPhase(options, 'diff');
  let { diffText, files } = await extractGitDiff({
    workspaceDir,
    ...diffOptions
  });

  // Guard: Max diff size
  const maxDiffSize = options.maxDiffSize ?? config.maxDiffSize ?? 500 * 1024;
  const diffByteLength = Buffer.byteLength(diffText, 'utf-8');
  if (diffByteLength > maxDiffSize) {
    truncationNotice = `Diff size (${(diffByteLength / 1024).toFixed(0)} KB) exceeded max limit of ${(maxDiffSize / 1024).toFixed(0)} KB. Diff truncated for review.`;
    logger.warn(`[Reviba Guard] ${truncationNotice}`);
    diffText = diffText.slice(0, maxDiffSize) + '\n\n... [Diff truncated by Reviba due to size limit]';
  }

  // Prepare ignore filter
  const ig = ignoreFactory();
  if (config.ignore && config.ignore.length > 0) {
    ig.add(config.ignore);
  }

  let changedFiles = files
    .map((f) => f.to || f.from)
    .filter((f): f is string => typeof f === 'string' && !f.startsWith('/dev/null'));

  // Guard: diff paths must stay inside the workspace. Real git diffs never
  // emit absolute paths or `..` escapes, but a crafted diff fed through
  // --pr/rawDiff must not turn file reads (and their content, which flows
  // to the LLM) into arbitrary local file reads. This runs BEFORE the
  // ignore filter because the ignore matcher itself throws on `..` paths.
  const rootPrefix = path.resolve(workspaceDir) + path.sep;
  const escaped = changedFiles.filter(
    (f) => !path.resolve(workspaceDir, f).startsWith(rootPrefix)
  );
  if (escaped.length > 0) {
    const notice =
      `Skipped ${escaped.length} file(s) escaping the workspace root: ${escaped.join(', ')}.`;
    truncationNotice = truncationNotice ? `${truncationNotice} ${notice}` : notice;
    logger.warn(`[Reviba Guard] ${notice}`);
    const escapedSet = new Set(escaped);
    changedFiles = changedFiles.filter((f) => !escapedSet.has(f));
    files = files.filter((f) => {
      const p = f.to || f.from || '';
      return !escapedSet.has(p);
    });
  }

  changedFiles = changedFiles.filter((f) => !ig.ignores(f.replace(/\\/g, '/')));

  // Guard: Max files
  const maxFiles = options.maxFiles ?? config.maxFiles ?? 50;
  if (changedFiles.length > maxFiles) {
    const notice = `Review limited: modified ${changedFiles.length} files, exceeding limit of ${maxFiles}. Only first ${maxFiles} files analyzed.`;
    truncationNotice = truncationNotice ? `${truncationNotice} ${notice}` : notice;
    logger.warn(`[Reviba Guard] ${notice}`);
    changedFiles = changedFiles.slice(0, maxFiles);
    files = files.filter((f) => {
      const p = (f.to || f.from || '').replace(/^[ab]\//, '');
      return changedFiles.includes(p);
    });
  }

  // If no files changed, return empty result
  if (changedFiles.length === 0) {
    emitPhase(options, 'done');
    return {
      timestamp: new Date().toISOString(),
      filesReviewed: [],
      findings: [],
      lowConfidenceFindings: [],
      dismissedCount: 0,
      ungroundedDiscardedCount: 0,
      truncationNotice,
      stats: {
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        estimatedCostUsd: 0,
        cacheHits: 0,
        cacheMisses: 0,
        redactedSecretsCount: 0,
        executionTimeMs: Date.now() - startTime
      },
      summary: {
        critical: 0,
        warning: 0,
        suggestion: 0,
        byCategory: {
          bug: 0,
          security: 0,
          performance: 0,
          style: 0,
          maintainability: 0
        }
      }
    };
  }

  // Optional Secret Redaction
  const shouldRedact = options.redact ?? config.redactSecrets ?? false;
  if (shouldRedact) {
    const redDiff = redactSecrets(diffText);
    diffText = redDiff.text;
    redactedSecretsCount += redDiff.redactedCount;
  }

  // 2. Map changed line ranges per file for targeted analysis
  const fileLineFilters = new Map<string, Array<{ start: number; end: number }>>();
  for (const f of files) {
    const filePath = (f.to || f.from || '').replace(/^[ab]\//, '').replace(/\\/g, '/');
    if (filePath && changedFiles.includes(filePath) && f.changedLineRanges.length > 0) {
      fileLineFilters.set(filePath, f.changedLineRanges);
    }
  }

  // 3. Run Static Analyzers
  let staticFindings: Finding[] = [];
  if (options.staticRunner) {
    emitPhase(options, 'static');
    staticFindings = await options.staticRunner.run(
      changedFiles,
      workspaceDir,
      fileLineFilters,
      config.analyzers
    );
  }

  if (shouldRedact && staticFindings.length > 0) {
    for (const sf of staticFindings) {
      if (sf.code_snippet) {
        const red = redactSecrets(sf.code_snippet);
        sf.code_snippet = red.text;
        redactedSecretsCount += red.redactedCount;
      }
    }
  }

  // 4. Extract AST Surrounding Context for Changed Hunks
  const astContexts: EnclosingContext[] = [];
  if (options.contextExtractor && config.analyzers?.treeSitter?.enabled !== false) {
    emitPhase(options, 'context');
    for (const [filePath, ranges] of fileLineFilters.entries()) {
      const contexts = options.contextExtractor.extract(filePath, workspaceDir, ranges);
      astContexts.push(...contexts);
    }
  }

  // 5. Response Caching & LLM Reasoning Layer
  let rawFindings: Finding[] = [];
  let llmUsage: TokenUsage = { inputTokens: 0, outputTokens: 0, estimatedCostUsd: 0 };
  const cachedFindingsByFile = new Map<string, Finding[]>();
  const uncachedFiles: FileDiff[] = [];

  if (cache) {
    for (const f of files) {
      const filePath = (f.to || f.from || '').replace(/^[ab]\//, '').replace(/\\/g, '/');
      const fullPath = path.join(workspaceDir, filePath);
      let fileContent = '';
      if (fs.existsSync(fullPath)) {
        try {
          fileContent = fs.readFileSync(fullPath, 'utf-8');
        } catch {
          // ignore
        }
      }

      const hunkText = f.hunks.map((h) => h.lines.join('\n')).join('\n');
      // Cache on the RESOLVED model (config > REVIBA_MODEL/MODEL env >
      // provider default), never the raw config value: otherwise switching
      // models via env serves the previous model's cached findings.
      const cacheModel = resolveEffectiveModel({ provider: config.provider, model: config.model });
      const cacheKey = cache.computeKey(filePath, fileContent, hunkText, cacheModel);
      const cached = cache.get(cacheKey);

      if (cached) {
        cacheHits++;
        cachedFindingsByFile.set(filePath, cached.findings);
      } else {
        cacheMisses++;
        uncachedFiles.push(f);
      }
    }
  } else {
    uncachedFiles.push(...files);
  }

  // If there are uncached files and an LLM runner is configured, run LLM.
  // Depth "quick" skips the LLM entirely: static findings only, zero tokens.
  // Soft spend cap: optional extra passes (deep, intent) are skipped once
  // accumulated spend reaches maxCostUsd, degrading gracefully to the
  // standard result instead of failing. The main pass always runs.
  const appendPipelineNotice = (note: string): void => {
    truncationNotice = truncationNotice ? `${truncationNotice} ${note}` : note;
  };
  const overCostCap = (pass: string): boolean => {
    if (config.maxCostUsd === undefined) {
      return false;
    }
    if (llmUsage.estimatedCostUsd < config.maxCostUsd) {
      return false;
    }
    appendPipelineNotice(
      `Skipping ${pass} pass: estimated cost $${llmUsage.estimatedCostUsd.toFixed(4)} reached --max-cost $${config.maxCostUsd}.`
    );
    return true;
  };
  if (options.llmRunner && uncachedFiles.length > 0 && config.depth !== 'quick') {
    emitPhase(options, 'llm');
    const uncachedPaths = uncachedFiles
      .map((f) => (f.to || f.from || '').replace(/^[ab]\//, '').replace(/\\/g, '/'));
    const relevantStatic = staticFindings.filter((sf) =>
      uncachedPaths.includes(sf.file.replace(/\\/g, '/'))
    );
    const relevantAst = astContexts.filter((ac) =>
      uncachedPaths.includes(ac.file.replace(/\\/g, '/'))
    );

    // Triage-then-confirm: cheap model proposes candidates on the triage
    // model, main model confirms. Triage output never reaches the report
    // directly — only confirmed findings do (plus deterministic static).
    // Skipped when triageModel is unset, identical to the main model, or in
    // dry runs (the mock cannot triage).
    const triageModel = config.triageModel;
    const useTriage =
      Boolean(triageModel) && triageModel !== config.model && !options.dryRun;

    const llmResult = useTriage
      ? await options.llmRunner.review(
          {
            diffText,
            files: uncachedFiles,
            staticFindings: relevantStatic,
            astContexts: relevantAst
          },
          { model: triageModel }
        )
      : await options.llmRunner.review({
          diffText,
          files: uncachedFiles,
          staticFindings: relevantStatic,
          astContexts: relevantAst
        });

    if (useTriage) {
      const confirmResult = await options.llmRunner.review({
        diffText,
        files: uncachedFiles,
        staticFindings: llmResult.findings,
        astContexts: relevantAst,
        customInstructions: TRIAGE_CONFIRM_BRIEF
      });
      rawFindings.push(...confirmResult.findings);
      llmUsage = sumUsage(llmUsage, llmResult.usage, confirmResult.usage);
    } else {
      rawFindings.push(...llmResult.findings);
      if (llmResult.usage) {
        llmUsage = llmResult.usage;
      }
    }

    // Depth "deep": second LLM pass over the same diff, reasoning only about
    // cross-file blast radius. Skipped for dry runs (the mock cannot do it).
    if (config.depth === 'deep' && !options.dryRun && !overCostCap('deep')) {
      const deepResult = await options.llmRunner.review({
        diffText,
        files: uncachedFiles,
        staticFindings: relevantStatic,
        astContexts: relevantAst,
        customInstructions: DEEP_CROSS_FILE_BRIEF
      });
      rawFindings.push(...deepResult.findings);
      llmUsage = sumUsage(llmUsage, deepResult.usage);
    } else if (config.depth === 'deep' && options.dryRun) {
      const note = 'Deep review needs a live LLM call; dry-run completed a standard pass instead.';
      truncationNotice = truncationNotice ? `${truncationNotice} ${note}` : note;
    }

    // Opt-in intent-match pass: does the diff contradict its own stated
    // intent (commit message / PR description)? Skipped for dry runs.
    // Findings use rule_id "intent-match" so callers can detect the verdict.
    if (options.intentCheck && !options.dryRun && !overCostCap('intent-match')) {
      const intentResult = await options.llmRunner.review({
        diffText,
        files: uncachedFiles,
        staticFindings: relevantStatic,
        astContexts: relevantAst,
        customInstructions: buildIntentMatchBrief(options.intentCheck)
      });
      rawFindings.push(...intentResult.findings);
      llmUsage = sumUsage(llmUsage, intentResult.usage);
    }
  }

  // Add back findings from cache
  for (const findings of cachedFindingsByFile.values()) {
    rawFindings.push(...findings);
  }

  // 5.5 Ground Truth Verification: discard hallucinations that cite nonexistent lines/files or fabricated code
  emitPhase(options, 'verify');
  const { verified: verifiedLLMFindings, ungroundedDiscarded } = filterGroundedFindings(
    rawFindings,
    workspaceDir,
    files
  );

  if (ungroundedDiscarded.length > 0) {
    for (const item of ungroundedDiscarded) {
      logger.warn(
        `[Reviba Grounding] Discarded ungrounded finding: ${item.finding.file}:${item.finding.line_start} - ${item.reason}`
      );
    }
  }

  // Save new verified findings into cache
  if (cache && uncachedFiles.length > 0) {
    for (const f of uncachedFiles) {
      const filePath = (f.to || f.from || '').replace(/^[ab]\//, '').replace(/\\/g, '/');
      const fullPath = path.join(workspaceDir, filePath);
      let fileContent = '';
      if (fs.existsSync(fullPath)) {
        try {
          fileContent = fs.readFileSync(fullPath, 'utf-8');
        } catch {
          // ignore
        }
      }
      const hunkText = f.hunks.map((h) => h.lines.join('\n')).join('\n');
      // Cache on the RESOLVED model (config > REVIBA_MODEL/MODEL env >
      // provider default), never the raw config value: otherwise switching
      // models via env serves the previous model's cached findings.
      const cacheModel = resolveEffectiveModel({ provider: config.provider, model: config.model });
      const cacheKey = cache.computeKey(filePath, fileContent, hunkText, cacheModel);
      const fileFindings = verifiedLLMFindings.filter(
        (vf) => vf.file.replace(/\\/g, '/') === filePath
      );
      cache.set(cacheKey, fileFindings);
    }
  }

  // 6. Merge & Deduplicate Findings
  const mergedMap = new Map<string, Finding>();

  // Add static findings first
  for (const sf of staticFindings) {
    mergedMap.set(sf.id, sf);
  }

  // Overwrite or append verified LLM findings.
  // Match order matters: exact id first (an LLM enrichment of a known static
  // finding), then fuzzy location — but never into an already-merged hybrid
  // entry. Merging into hybrids cross-contaminates overlapping rules (e.g. a
  // built-in and a registry rule firing on the same line) and emits duplicate
  // finding IDs like "Cross-verified with hybrid rule".
  for (const lf of verifiedLLMFindings) {
    let matchedKey: string | null = null;
    if (mergedMap.has(lf.id)) {
      matchedKey = lf.id;
    } else {
      for (const [key, existing] of mergedMap.entries()) {
        if (existing.source === 'hybrid') {
          continue;
        }
        if (
          existing.file === lf.file &&
          Math.abs(existing.line_start - lf.line_start) <= 2 &&
          existing.category === lf.category
        ) {
          matchedKey = key;
          break;
        }
      }
    }

    if (matchedKey) {
      const existing = mergedMap.get(matchedKey)!;
      mergedMap.set(matchedKey, {
        ...existing,
        ...lf,
        source: 'hybrid',
        rule_id: existing.rule_id || lf.rule_id,
        explanation: `${lf.explanation} (Cross-verified with ${existing.source} rule: ${existing.rule_id || 'detected'})`
      });
    } else {
      mergedMap.set(lf.id, lf);
    }
  }

  const allFindings = Array.from(mergedMap.values());

  // Inline suppression directives (reviba-ignore-next-line / -file).
  // Reads only files that actually have findings; failures fall back to
  // keeping everything (fail-closed: never drop findings we can't verify).
  // Kill-switch: directives are author-controlled, so untrusted reviews
  // (CI on fork PRs) disable them via config `directives.enabled: false`,
  // `--no-directives`, or REVIBA_NO_DIRECTIVES=1. Any-off-wins.
  let suppressedByDirectiveCount = 0;
  let directiveFindings = allFindings;
  const directivesEnabled =
    config.directives?.enabled !== false && process.env.REVIBA_NO_DIRECTIVES !== '1';
  if (!directivesEnabled) {
    logger.debug('[Reviba Directives] disabled by configuration; skipping suppression pass.');
  }
  if (directivesEnabled && allFindings.length > 0) {
    try {
      const contents = new Map<string, string>();
      for (const f of allFindings) {
        const key = f.file.replace(/\\/g, '/');
        if (contents.has(key)) {
          continue;
        }
        const fullPath = path.isAbsolute(f.file) ? f.file : path.join(workspaceDir, f.file);
        try {
          if (fs.existsSync(fullPath)) {
            contents.set(key, fs.readFileSync(fullPath, 'utf-8'));
          }
        } catch {
          // Unreadable file: directive scan skips it, findings are kept.
        }
      }
      const suppression = applyIgnoreDirectives(allFindings, contents);
      directiveFindings = suppression.kept;
      suppressedByDirectiveCount = suppression.suppressedCount;
      for (const warning of suppression.warnings) {
        logger.warn(`[Reviba Directives] ${warning}`);
      }
    } catch {
      // Fail closed on any unexpected error.
    }
  }

  // Apply Severity Overrides (e.g. downgrade/upgrade rule)
  if (config.severityOverrides) {
    for (const f of directiveFindings) {
      if (f.rule_id && config.severityOverrides[f.rule_id]) {
        f.severity = config.severityOverrides[f.rule_id];
      } else if (config.severityOverrides[f.title]) {
        f.severity = config.severityOverrides[f.title];
      }
    }
  }

  // Filter by minSeverity and partition by confidenceThreshold
  const minSevWeight = SEVERITY_WEIGHTS[config.minSeverity || 'suggestion'] || 1;
  const confThreshold = config.confidenceThreshold ?? 0.6;

  const qualifiedFindings: Finding[] = [];
  const lowConfidenceFindings: Finding[] = [];

  for (const f of directiveFindings) {
    const weight = SEVERITY_WEIGHTS[f.severity] || 1;
    if (weight < minSevWeight) continue;

    if (f.confidence >= confThreshold) {
      qualifiedFindings.push(f);
    } else {
      lowConfidenceFindings.push(f);
    }
  }

  // Sort by severity (critical first) then confidence (highest first)
  const sortFn = (a: Finding, b: Finding) => {
    const diffSev = (SEVERITY_WEIGHTS[b.severity] || 1) - (SEVERITY_WEIGHTS[a.severity] || 1);
    if (diffSev !== 0) return diffSev;
    return b.confidence - a.confidence;
  };

  qualifiedFindings.sort(sortFn);
  lowConfidenceFindings.sort(sortFn);

  // 7. Filter Dismissed Findings from StateStore
  const { active, dismissedCount } = stateStore.filterFindings(qualifiedFindings);
  const { active: activeLowConf } = stateStore.filterFindings(lowConfidenceFindings);

  // 8. Build Review Result Summary & Stats
  const summary = {
    critical: 0,
    warning: 0,
    suggestion: 0,
    byCategory: {
      bug: 0,
      security: 0,
      performance: 0,
      style: 0,
      maintainability: 0
    }
  };

  for (const f of active) {
    if (f.severity in summary) {
      summary[f.severity]++;
    }
    if (f.category in summary.byCategory) {
      summary.byCategory[f.category as Category]++;
    }
  }

  const executionTimeMs = Date.now() - startTime;
  emitPhase(options, 'done');
  const stats: ReviewStats = {
    inputTokens: llmUsage.inputTokens,
    outputTokens: llmUsage.outputTokens,
    totalTokens: llmUsage.inputTokens + llmUsage.outputTokens,
    estimatedCostUsd: llmUsage.estimatedCostUsd,
    cacheHits,
    cacheMisses,
    redactedSecretsCount,
    suppressedByDirectiveCount,
    promptVersion: llmUsage.promptVersion,
    executionTimeMs
  };

  return {
    timestamp: new Date().toISOString(),
    filesReviewed: changedFiles,
    findings: active,
    lowConfidenceFindings: activeLowConf,
    dismissedCount,
    ungroundedDiscardedCount: ungroundedDiscarded.length,
    truncationNotice,
    stats,
    summary
  };
}
