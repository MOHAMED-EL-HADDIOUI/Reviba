import type {
  Finding,
  ReviewResult,
  FileDiff,
  EnclosingContext,
  RevibaConfig,
  Severity,
  Category
} from './types.js';
import { extractGitDiff, type GetDiffOptions } from './diff.js';
import { StateStore } from './state.js';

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
  review(input: {
    diffText: string;
    files: FileDiff[];
    staticFindings: Finding[];
    astContexts: EnclosingContext[];
    customInstructions?: string;
  }): Promise<{ findings: Finding[]; summary?: string }>;
}

export interface RunReviewOptions {
  workspaceDir: string;
  diffOptions?: GetDiffOptions;
  config: RevibaConfig;
  staticRunner?: StaticAnalyzerRunner;
  contextExtractor?: ContextExtractor;
  llmRunner?: LLMReviewRunner;
  dryRun?: boolean;
}

const SEVERITY_WEIGHTS: Record<Severity, number> = {
  critical: 3,
  warning: 2,
  suggestion: 1
};

export async function runReviewPipeline(options: RunReviewOptions): Promise<ReviewResult> {
  const { workspaceDir, diffOptions = {}, config } = options;
  const stateStore = new StateStore(workspaceDir);

  // 1. Extract Git Diff
  const { diffText, files } = await extractGitDiff({
    workspaceDir,
    ...diffOptions
  });

  const changedFiles = files
    .map((f) => f.to || f.from)
    .filter((f): f is string => typeof f === 'string' && !f.startsWith('/dev/null'));

  // If no files changed, return empty result
  if (changedFiles.length === 0) {
    return {
      timestamp: new Date().toISOString(),
      filesReviewed: [],
      findings: [],
      dismissedCount: 0,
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

  // 2. Map changed line ranges per file for targeted analysis
  const fileLineFilters = new Map<string, Array<{ start: number; end: number }>>();
  for (const f of files) {
    const filePath = (f.to || f.from || '').replace(/^[ab]\//, '').replace(/\\/g, '/');
    if (filePath && f.changedLineRanges.length > 0) {
      fileLineFilters.set(filePath, f.changedLineRanges);
    }
  }

  // 3. Run Static Analyzers
  let staticFindings: Finding[] = [];
  if (options.staticRunner) {
    staticFindings = await options.staticRunner.run(
      changedFiles,
      workspaceDir,
      fileLineFilters,
      config.analyzers
    );
  }

  // 4. Extract AST Surrounding Context for Changed Hunks
  const astContexts: EnclosingContext[] = [];
  if (options.contextExtractor && config.analyzers?.treeSitter?.enabled !== false) {
    for (const [filePath, ranges] of fileLineFilters.entries()) {
      const contexts = options.contextExtractor.extract(filePath, workspaceDir, ranges);
      astContexts.push(...contexts);
    }
  }

  // 5. Run LLM Reasoning Layer
  let rawFindings: Finding[] = [];
  if (options.llmRunner) {
    const llmResult = await options.llmRunner.review({
      diffText,
      files,
      staticFindings,
      astContexts
    });
    rawFindings = llmResult.findings;
  }

  // 6. Merge & Deduplicate Findings
  const mergedMap = new Map<string, Finding>();

  // Add static findings first
  for (const sf of staticFindings) {
    mergedMap.set(sf.id, sf);
  }

  // Overwrite or append LLM findings
  for (const lf of rawFindings) {
    // Check if an existing static finding covers the same span
    let matchedKey: string | null = null;
    for (const [key, existing] of mergedMap.entries()) {
      if (
        existing.file === lf.file &&
        Math.abs(existing.line_start - lf.line_start) <= 2 &&
        existing.category === lf.category
      ) {
        matchedKey = key;
        break;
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

  // Filter by minSeverity and confidenceThreshold
  const minSevWeight = SEVERITY_WEIGHTS[config.minSeverity || 'suggestion'] || 1;
  const confThreshold = config.confidenceThreshold ?? 0.6;

  const qualifiedFindings = allFindings.filter((f) => {
    const weight = SEVERITY_WEIGHTS[f.severity] || 1;
    return weight >= minSevWeight && f.confidence >= confThreshold;
  });

  // Sort by severity (critical first) then confidence (highest first)
  qualifiedFindings.sort((a, b) => {
    const diffSev = (SEVERITY_WEIGHTS[b.severity] || 1) - (SEVERITY_WEIGHTS[a.severity] || 1);
    if (diffSev !== 0) return diffSev;
    return b.confidence - a.confidence;
  });

  // 7. Filter Dismissed Findings from StateStore
  const { active, dismissedCount } = stateStore.filterFindings(qualifiedFindings);

  // 8. Build Review Result Summary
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

  return {
    timestamp: new Date().toISOString(),
    filesReviewed: changedFiles,
    findings: active,
    dismissedCount,
    summary
  };
}
