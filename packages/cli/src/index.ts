#!/usr/bin/env node
import * as fs from 'node:fs';
import * as path from 'node:path';
import { Command } from 'commander';
import pc from 'picocolors';
import {
  loadConfig,
  validateConfig,
  runReviewPipeline,
  StateStore,
  TelemetryClient,
  ResponseCache,
  setLogLevel,
  type ReviewResult,
  type Severity,
  type RevibaConfig
} from '@reviba/core';
import { AnalyzerRegistry, ASTContextExtractor } from '@reviba/analyzers';
import { ClaudeReviewClient, MockReviewClient, UniversalReviewClient, FallbackReviewClient, buildFallbackChain, parseFallbackProviders } from '@reviba/llm';
import {
  TerminalRenderer,
  MarkdownRenderer,
  SarifRenderer,
  HtmlRenderer
} from '@reviba/report';
import { GitHubReviewer } from '@reviba/github';
import { runInit, type InitOptions } from './init.js';
import { runDoctor } from './doctor.js';
import { runFeedbackCommand, type FeedbackOptions } from './feedback.js';
import { createWatcher } from './watch.js';
import { createPhaseSpinner } from './progress.js';
import { resolveIntentText } from './intent.js';
import {
  resolveConfigPath,
  readRawConfig,
  writeRawConfig,
  getConfigValue,
  setConfigValue,
} from './configCmd.js';
import {
  recordRun,
  readHistory,
  readDismissals,
  aggregateTrends,
  blameTopAuthor,
  findFindingInHistory,
  type HistoryRun,
} from './trends.js';
import { collectExplanation, renderExplanation } from './explain.js';

const program = new Command();

program
  .name('reviba')
  .description('Reviba: AI-Powered Senior Code Review Assistant')
  .version('0.1.0');

interface ReviewCmdOptions {
  staged?: boolean;
  base?: string;
  head?: string;
  commit?: string;
  format?: 'terminal' | 'markdown' | 'sarif' | 'html';
  output?: string;
  minSeverity?: Severity;
  confidence?: string;
  dryRun?: boolean;
  config?: string;
  pr?: string;
  githubToken?: string;
  githubRepo?: string;
  failOnCritical?: boolean;
  stats?: boolean;
  redact?: boolean;
  maxFiles?: string;
  maxDiffSize?: string;
  maxCost?: string;
  cache?: boolean;
  quiet?: boolean;
  verbose?: boolean;
  preset?: 'default' | 'cheap' | 'thorough';
  provider?: 'anthropic' | 'openai' | 'nvidia' | 'google' | 'custom';
  baseUrl?: string;
  model?: string;
  depth?: string;
  intentMatch?: boolean;
  triageModel?: string;
  local?: boolean;
  directives?: boolean;
  watch?: boolean;
}

program
  .command('review')
  .description('Review code changes from git diff or pull request')
  .option('--staged', 'Review only git staged changes')
  .option('--base <branch>', 'Review changes against a base branch (e.g. main)')
  .option('--head <branch>', 'Head branch when comparing with base')
  .option('--commit <hash>', 'Review changes introduced in a specific commit')
  .option('-f, --format <format>', 'Output format: terminal, markdown, sarif, html', 'terminal')
  .option('-o, --output <file>', 'Save output report to file')
  .option('--min-severity <level>', 'Minimum severity: critical, warning, suggestion')
  .option('--confidence <number>', 'Minimum confidence threshold (0.0 to 1.0)')
  .option('--dry-run', 'Run static analysis and simulated review without calling any AI provider API')
  .option('-c, --config <path>', 'Custom path to reviba.config.json')
  .option('--pr <number>', 'GitHub Pull Request number to review')
  .option('--github-token <token>', 'GitHub personal access token (or GITHUB_TOKEN env)')
  .option('--github-repo <owner/repo>', 'GitHub repository (e.g. owner/repo, or GITHUB_REPOSITORY env)')
  .option('--no-fail-on-critical', 'Do not exit with code 1 if critical findings are detected')
  .option('--stats', 'Display token usage, cost estimation, cache hits, and performance statistics')
  .option('--redact', 'Mask secret tokens, private keys, and API credentials before sending to LLM')
  .option('--max-files <number>', 'Maximum number of files to analyze before truncating review')
  .option('--max-diff-size <bytes>', 'Maximum diff size in bytes before truncating')
  .option('--max-cost <usd>', 'Soft spend cap: skip optional extra passes (deep, intent) once reached')
  .option('--no-cache', 'Disable response caching in .reviba/cache/')
  .option('--no-directives', 'Ignore reviba-ignore directives (for untrusted code, e.g. fork PRs)')
  .option('-q, --quiet', 'Minimal output showing only findings (suppresses banners and stats)')
  .option('-v, --verbose', 'Verbose output with execution breakdown and rule identifiers')
  .option('--preset <preset>', 'Configuration preset: default, cheap (Haiku+fast), thorough (deep analysis)')
  .option('--provider <provider>', 'AI provider: anthropic, openai, nvidia, google, custom (default: auto-detect from env)')
  .option('--base-url <url>', 'Custom API base URL for openai-compatible or self-hosted providers')
  .option('--model <model>', 'Model override for the selected provider (beats config file and REVIBA_MODEL/MODEL env)')
  .option('--depth <tier>', 'Review depth: quick (static only, free), standard, deep (extra cross-file LLM pass)')
  .option('--local', 'Local-only free tier: static analysis, no LLM calls (same as --depth quick)')
  .option('--triage-model <model>', 'Triage-then-confirm: cheap model proposes candidates, main model confirms (e.g. --triage-model gpt-4o-mini)')
  .option('--intent-match', 'Check the diff against its commit message / PR description (experimental, needs live LLM)')
  .option('--watch', 'Re-run review on file save during local dev (exit with Ctrl+C)')
  .action(async (opts: ReviewCmdOptions) => {
    if (opts.watch) {
      await runWatchMode(opts);
      return;
    }
    process.exit(await executeReview(opts));
  });

/**
 * Single review run. Returns the process exit code instead of exiting so
 * callers (one-shot CLI, watch mode) can decide what to do with it.
 */
async function executeReview(opts: ReviewCmdOptions): Promise<number> {
    const startTime = Date.now();
    // Phase spinner (stderr only, TTY-gated): stopped at every exit point.
    const progress = createPhaseSpinner(!opts.quiet && process.stderr.isTTY === true);
    const finish = (code: number): number => {
      progress.stop();
      return code;
    };
    // Library diagnostics follow CLI verbosity: --verbose shows debug,
    // --quiet silences everything below errors.
    if (opts.verbose) {
      setLogLevel('debug');
    } else if (opts.quiet) {
      setLogLevel('error');
    }
    try {
      const workspaceDir = process.cwd();
      // --preset flows into loadConfig so preset-implied model defaults stay
      // weaker than an explicit file model or REVIBA_MODEL/MODEL env.
      const config: RevibaConfig = loadConfig(
        workspaceDir,
        opts.config,
        opts.preset ? { preset: opts.preset } : undefined
      );

      if (opts.minSeverity) {
        config.minSeverity = opts.minSeverity;
      }
      if (opts.confidence) {
        config.confidenceThreshold = parseFloat(opts.confidence);
      }
      if (opts.redact) {
        config.redactSecrets = true;
      }
      if (opts.cache === false) {
        config.cacheEnabled = false;
      }
      if (opts.maxFiles) {
        config.maxFiles = parseInt(opts.maxFiles, 10);
      }
      if (opts.maxDiffSize) {
        config.maxDiffSize = parseInt(opts.maxDiffSize, 10);
      }
      if (opts.maxCost !== undefined) {
        const cap = parseFloat(opts.maxCost);
        if (!Number.isFinite(cap) || cap <= 0) {
          console.error(pc.red(`Error: Invalid --max-cost "${opts.maxCost}". Provide a positive USD amount.`));
          return finish(1);
        }
        config.maxCostUsd = cap;
      }
      if (opts.provider) {
        config.provider = opts.provider;
      }
      if (opts.baseUrl) {
        config.baseUrl = opts.baseUrl;
      }
      if (opts.model) {
        config.model = opts.model;
      }
      if (opts.depth) {
        if (!['quick', 'standard', 'deep'].includes(opts.depth)) {
          console.error(pc.red(`Error: Invalid --depth "${opts.depth}". Choose quick, standard, or deep.`));
          return finish(1);
        }
        config.depth = opts.depth as 'quick' | 'standard' | 'deep';
      } else if (opts.local) {
        config.depth = 'quick';
      }
      if (opts.triageModel) {
        config.triageModel = opts.triageModel;
      }
      if (opts.directives === false) {
        config.directives = { ...(config.directives || {}), enabled: false };
      }

      const analyzerRegistry = new AnalyzerRegistry();
      const contextExtractor = new ASTContextExtractor(config.analyzers?.treeSitter?.maxContextLines ?? 60);

      let rawDiff: string | undefined;
      let prNumber: number | undefined;
      let fetchPRMetadata: (() => Promise<{ title: string; body: string }>) | undefined;

      // Handle GitHub PR mode
      if (opts.pr) {
        prNumber = parseInt(opts.pr, 10);
        if (opts.githubToken) {
          // CLI args are visible in process listings and shell history;
          // nudge toward the env var without breaking the flag.
          console.error(
            pc.yellow('Warning: --github-token exposes the token to other local users via process listings; prefer the GITHUB_TOKEN environment variable.')
          );
        }
        const token = opts.githubToken || process.env.GITHUB_TOKEN;
        const repoStr = opts.githubRepo || process.env.GITHUB_REPOSITORY;

        if (!token || !repoStr) {
          console.error(pc.red('Error: Both GITHUB_TOKEN and GITHUB_REPOSITORY are required for --pr reviews.'));
          console.error(pc.dim('  • Set via environment: export GITHUB_TOKEN="..." export GITHUB_REPOSITORY="owner/repo"'));
          return finish(1);
        }

        const [owner, repo] = repoStr.split('/');
        const gh = new GitHubReviewer({ token, owner, repo, pullNumber: prNumber });
        fetchPRMetadata = () => gh.fetchPRMetadata();
        if (!opts.quiet) {
          console.log(pc.cyan(`Fetching PR #${prNumber} diff from GitHub...`));
        }
        rawDiff = await gh.fetchPRDiff();
      }

      // Detect if any provider key is available
      const hasAnyKey = Boolean(
        process.env.ANTHROPIC_API_KEY ||
        process.env.ANTHROPIC_AUTH_TOKEN ||
        process.env.OPENAI_API_KEY ||
        process.env.NVIDIA_API_KEY ||
        process.env.GOOGLE_API_KEY ||
        process.env.REVIBA_API_KEY
      );
      const isDryRun = opts.dryRun || (!hasAnyKey && !process.env.CI);

      if (isDryRun && !opts.dryRun && !opts.quiet) {
        console.log(pc.yellow(
          'Notice: No AI provider API key found. Running in dry-run / static-only mode.\n' +
          pc.dim('  Set one of ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN, OPENAI_API_KEY, NVIDIA_API_KEY, GOOGLE_API_KEY, or REVIBA_API_KEY to enable LLM review.')
        ));
      }

      const universalClient = new UniversalReviewClient({
        provider: config.provider as any,
        model: config.model,
        baseUrl: config.baseUrl,
        batchTokenLimit: config.batchTokenLimit,
      });

      // Opt-in failover chain: comma-separated provider names that take over
      // on retryable transport/server errors (never on auth errors).
      const fallbackNames = parseFallbackProviders(process.env.REVIBA_FALLBACK_PROVIDERS);
      const reviewClient = !isDryRun && fallbackNames.length > 0
        ? buildFallbackChain(
            {
              provider: config.provider as any,
              model: config.model,
              baseUrl: config.baseUrl,
              batchTokenLimit: config.batchTokenLimit,
            },
            fallbackNames
          )
        : universalClient;

      if (!opts.quiet && !isDryRun) {
        const providerLabel = universalClient.provider.toUpperCase();
        const resolvedModel = universalClient.describe().model;
        const fallbackSuffix =
          reviewClient instanceof FallbackReviewClient &&
          reviewClient.availableProviders.length > 1
            ? ` → fallback: ${reviewClient.availableProviders.slice(1).join(', ').toUpperCase()}`
            : '';
        console.log(pc.dim(`Running Reviba review pipeline via ${providerLabel} (${resolvedModel})${fallbackSuffix}...`));
      } else if (!opts.quiet) {
        console.log(pc.dim('Running Reviba review pipeline (static analysis only)...'));
      }

      const llmRunner = isDryRun ? new MockReviewClient() : reviewClient;

      // Opt-in intent-match: resolve the stated intent (commit message / PR
      // description). Skipped silently when unresolvable; dry runs skip the
      // pass with a notice below.
      let intentCheck: string | undefined;
      if (opts.intentMatch) {
        intentCheck = await resolveIntentText(workspaceDir, {
          commit: opts.commit,
          fetchPRMetadata,
        });
        if (!intentCheck && !opts.quiet) {
          console.log(pc.yellow('Notice: --intent-match found no commit message or PR description; skipping intent pass.'));
        }
      }

      const result = await runReviewPipeline({
        workspaceDir,
        config,
        dryRun: isDryRun,
        redact: opts.redact,
        maxFiles: config.maxFiles,
        maxDiffSize: config.maxDiffSize,
        intentCheck,
        onPhase: (phase) => progress.phase(phase),
        diffOptions: {
          workspaceDir,
          staged: opts.staged,
          base: opts.base,
          head: opts.head,
          commit: opts.commit,
          rawDiff
        },
        staticRunner: {
          run: async (files, dir, filters, cfg) => {
            return analyzerRegistry.runAll(files, { workspaceDir: dir, fileLineFilters: filters }, cfg);
          }
        },
        contextExtractor: {
          extract: (filePath, dir, ranges) => {
            return contextExtractor.extractContext(filePath, dir, ranges);
          }
        },
        llmRunner: {
          review: async (input) => {
            return llmRunner.review(input);
          }
        }
      });

      // Format output
      const format = opts.format || 'terminal';
      let formattedOutput = '';

      // Intent verdict signal: zero intent-match findings means "matches".
      // Printed separately so a match stays visible without polluting findings.
      if (opts.intentMatch && !opts.quiet) {
        if (isDryRun) {
          console.log(pc.dim('Intent check skipped in dry-run (needs a live LLM call).'));
        } else if (!result.findings.some((f) => f.rule_id === 'intent-match')) {
          console.log(pc.green('✔ Intent check: diff matches its stated intent.'));
        }
      }

      // Local run history for `reviba trends` (metadata only, never code).
      // Skipped with REVIBA_NO_HISTORY=1.
      recordRun(workspaceDir, {
        mode: isDryRun ? 'dry-run' : 'live',
        filesReviewed: result.filesReviewed.length,
        provider: universalClient.provider,
        model: universalClient.describe().model,
        promptVersion: result.stats?.promptVersion,
        findings: result.findings.map((f) => ({
          file: f.file,
          line: f.line_start,
          category: f.category,
          severity: f.severity,
          rule: f.rule_id,
          title: f.title,
          source: f.source,
        })),
      });

      switch (format) {
        case 'markdown':
          formattedOutput = new MarkdownRenderer().render(result);
          break;
        case 'sarif':
          formattedOutput = new SarifRenderer().render(result);
          break;
        case 'html':
          formattedOutput = new HtmlRenderer().render(result);
          break;
        case 'terminal':
        default:
          formattedOutput = new TerminalRenderer({
            quiet: opts.quiet,
            verbose: opts.verbose
          }).render(result);
          break;
      }

      if (opts.output) {
        const outPath = path.resolve(workspaceDir, opts.output);
        fs.writeFileSync(outPath, formattedOutput, 'utf-8');
        console.log(pc.green(`✔ Review report written to: ${outPath}`));
      } else {
        console.log(formattedOutput);
      }

      // First-run friendly guidance when 0 files changed
      if (result.filesReviewed.length === 0 && !opts.quiet) {
        console.log(pc.yellow('ℹ No modified files detected in current git workspace.'));
        console.log(pc.dim('  • To review staged changes:   reviba review --staged'));
        console.log(pc.dim('  • To compare with a branch:   reviba review --base main'));
        console.log(pc.dim('  • To inspect a commit:        reviba review --commit <hash>\n'));
      }

      // Display truncation notice if present
      if (result.truncationNotice && !opts.quiet) {
        console.log(pc.yellow(`⚠ ${result.truncationNotice}\n`));
      }

      // Suppressions are always visible (never silent): a PR author can
      // plant directives, so the reviewer must see that findings were held.
      if ((result.stats?.suppressedByDirectiveCount ?? 0) > 0 && !opts.quiet) {
        console.log(
          pc.dim(`  ${result.stats?.suppressedByDirectiveCount} finding(s) suppressed by reviba-ignore directives in code.`)
        );
      }

      // Display stats if requested
      if (opts.stats && result.stats && !opts.quiet) {
        const s = result.stats;
        console.log(pc.bold(pc.cyan('⚡ Reviba Run Statistics:')));
        console.log(`  Execution time:   ${pc.bold((s.executionTimeMs / 1000).toFixed(2))}s`);
        console.log(`  Tokens:           ${pc.bold(s.inputTokens)} in, ${pc.bold(s.outputTokens)} out (${pc.bold(s.totalTokens)} total)`);
        console.log(`  Estimated cost:   ${pc.green(`$${s.estimatedCostUsd.toFixed(4)}`)}`);
        console.log(`  Cache:            ${pc.cyan(s.cacheHits)} hit(s), ${pc.dim(s.cacheMisses)} miss(es)`);
        if (s.redactedSecretsCount > 0) {
          console.log(`  Redaction:        ${pc.yellow(`${s.redactedSecretsCount} sensitive token(s) masked`)}`);
        }
        if ((s.suppressedByDirectiveCount ?? 0) > 0) {
          console.log(`  Suppressed:       ${pc.dim(`${s.suppressedByDirectiveCount} finding(s) via reviba-ignore directives`)}`);
        }
        console.log('');
      }

      // Track non-blocking telemetry if opted in
      const durationMs = Date.now() - startTime;
      const telemetry = new TelemetryClient(workspaceDir, config);
      await telemetry.trackReview(result, durationMs, isDryRun);

      // If PR review was requested and not in dry-run, post to GitHub
      if (prNumber && !isDryRun) {
        const token = opts.githubToken || process.env.GITHUB_TOKEN!;
        const repoStr = opts.githubRepo || process.env.GITHUB_REPOSITORY!;
        const [owner, repo] = repoStr.split('/');
        const gh = new GitHubReviewer({ token, owner, repo, pullNumber: prNumber });
        console.log(pc.cyan(`Posting review comments to GitHub PR #${prNumber}...`));
        const postRes = await gh.postReview(result);
        console.log(
          pc.green(
            `✔ Review posted (${postRes.commentsCreated} created, ${postRes.commentsUpdated} updated, summary ${postRes.summaryUpdated ? 'synced' : 'skipped'}).`
          )
        );
      }

      // Exit code handling for CI
      const failSev = config.failOnSeverity || 'critical';
      const failCondition =
        failSev === 'critical'
          ? result.summary.critical > 0
          : failSev === 'warning'
          ? result.summary.critical > 0 || result.summary.warning > 0
          : result.findings.length > 0;

      if (opts.failOnCritical !== false && failCondition) {
        return finish(1);
      }
      return finish(0);
    } catch (err: unknown) {
      const msg = (err as Error).message || String(err);
      if (msg.includes('not a git repository') || msg.includes('fatal: not a git')) {
        console.error(pc.red('\n✖ Reviba Error: Current directory is not inside a git repository.'));
        console.error(pc.dim('  • Run "git init" to initialize a git repository here'));
        console.error(pc.dim('  • Or cd into your project repository before running reviba.\n'));
      } else if (msg.includes('Anthropic API key is not configured')) {
        console.error(pc.red('\n✖ Reviba Error: No AI provider API key is configured.'));
        console.error(pc.dim('  • Set ONE key: ANTHROPIC_API_KEY, OPENAI_API_KEY, NVIDIA_API_KEY,'));
        console.error(pc.dim('    GOOGLE_API_KEY, or REVIBA_API_KEY + REVIBA_BASE_URL (custom OpenAI-compatible endpoint)'));
        console.error(pc.dim('  • Or run in offline dry-run mode: reviba review --dry-run\n'));
      } else {
        console.error(pc.red(`\n✖ Reviba Error: ${msg}`));
      }
      return finish(1);
    }
}

/**
 * Watch mode: run once, then re-run the review on every relevant file save.
 * Runs forever until SIGINT/SIGTERM.
 */
async function runWatchMode(opts: ReviewCmdOptions): Promise<void> {
  const workspaceDir = process.cwd();
  console.log(pc.cyan('👀 Reviba watch mode — re-running review on file save. Press Ctrl+C to stop.\n'));

  if (opts.pr && !opts.quiet) {
    console.log(pc.yellow(
      'Note: --pr posting is active; every rerun will sync comments to the PR.\n' +
      pc.dim('  Omit --pr for quiet local-only watch runs.')
    ));
  }

  await executeReview(opts);

  let timer: NodeJS.Timeout | undefined;
  let running = false;
  let queued = false;
  const outputAbs = opts.output ? path.resolve(workspaceDir, opts.output) : undefined;

  const rerun = async (): Promise<void> => {
    if (running) {
      queued = true;
      return;
    }
    running = true;
    try {
      if (!opts.quiet) {
        console.clear();
      }
      await executeReview(opts);
    } catch (err) {
      console.error(pc.red(`\n✖ Watch rerun failed: ${(err as Error).message}`));
    } finally {
      running = false;
      if (queued) {
        queued = false;
        void rerun();
      }
    }
  };

  const watcher = createWatcher(workspaceDir, outputAbs, () => {
    if (timer) {
      clearTimeout(timer);
    }
    timer = setTimeout(() => void rerun(), 750);
  });
  if (!opts.quiet) {
    console.log(pc.dim('Watching for file changes…'));
  }

  const stop = (): void => {
    if (timer) {
      clearTimeout(timer);
    }
    watcher.close();
    if (!opts.quiet) {
      console.log(pc.dim('\n👋 Watch mode stopped.'));
    }
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);

  await new Promise<never>(() => {
    // Run until signalled.
  });
}

program
  .command('init')
  .description('Interactive setup wizard to initialize reviba.config.json, .reviba/ignore, and CI workflows')
  .option('-y, --yes', 'Accept default configuration without interactive prompts')
  .option('--force', 'Overwrite existing configuration and workflow files')
  .option('--no-workflow', 'Do not generate GitHub Actions workflow')
  .action((opts: InitOptions) => {
    runInit(opts, process.cwd());
  });

program
  .command('doctor')
  .description('Run environment diagnostic checklist (Node.js, Git, Semgrep, ESLint, API key, cache)')
  .action(async () => {
    const success = await runDoctor(process.cwd());
    if (!success) {
      process.exit(1);
    }
  });

const configCmd = program.command('config').description('Manage and validate Reviba configuration');

configCmd
  .command('validate')
  .description('Validate reviba.config.json against schema')
  .option('-c, --config <path>', 'Path to configuration file', 'reviba.config.json')
  .action((opts: { config: string }) => {
    const configPath = path.resolve(process.cwd(), opts.config);
    if (!fs.existsSync(configPath)) {
      console.error(pc.red(`Error: Configuration file not found at ${configPath}`));
      process.exit(1);
    }

    try {
      const raw = fs.readFileSync(configPath, 'utf-8');
      const parsed = JSON.parse(raw);
      const validation = validateConfig(parsed);

      if (validation.valid) {
        console.log(pc.green(`✔ Configuration file at ${opts.config} is strictly valid.`));
      } else {
        console.error(pc.red(`✖ Configuration validation failed for ${opts.config}:`));
        for (const err of validation.errors || []) {
          console.error(pc.red(`  • ${err}`));
        }
        process.exit(1);
      }
    } catch (err) {
      console.error(pc.red(`✖ Failed to parse JSON configuration: ${(err as Error).message}`));
      process.exit(1);
    }
  });

configCmd
  .command('set <key> <value>')
  .description('Set a config value by dot-path (e.g. minSeverity warning, timeouts.llmMs 90000)')
  .option('-c, --config <path>', 'Path to configuration file', 'reviba.config.json')
  .action((key: string, value: string, opts: { config: string }) => {
    const configPath = resolveConfigPath(process.cwd(), opts.config);
    let config: Record<string, unknown>;
    try {
      config = readRawConfig(configPath);
    } catch (err) {
      console.error(pc.red(`✖ Failed to parse JSON configuration: ${(err as Error).message}`));
      process.exit(1);
    }
    const res = setConfigValue(config, key, value);
    if (!res.ok) {
      console.error(pc.red(`✖ ${res.error}`));
      process.exit(1);
    }
    writeRawConfig(configPath, config);
    console.log(pc.green(`✔ Set ${key} in ${opts.config}.`));
  });

configCmd
  .command('get <key>')
  .description('Print a config value by dot-path')
  .option('-c, --config <path>', 'Path to configuration file', 'reviba.config.json')
  .action((key: string, opts: { config: string }) => {
    const configPath = resolveConfigPath(process.cwd(), opts.config);
    if (!fs.existsSync(configPath)) {
      console.error(pc.red(`Error: Configuration file not found at ${configPath}`));
      process.exit(1);
    }
    try {
      const config = readRawConfig(configPath);
      const value = getConfigValue(config, key);
      if (value === undefined) {
        console.log(pc.dim(`(unset) ${key}`));
      } else {
        console.log(typeof value === 'string' ? value : JSON.stringify(value, null, 2));
      }
    } catch (err) {
      console.error(pc.red(`✖ Failed to parse JSON configuration: ${(err as Error).message}`));
      process.exit(1);
    }
  });

program
  .command('feedback')
  .description('Generate pre-populated GitHub issue template with diagnostic information')
  .option('-t, --type <type>', 'Issue type: bug, false-positive, feature', 'bug')
  .option('--title <title>', 'Issue title')
  .action((opts: FeedbackOptions) => {
    runFeedbackCommand(opts, process.cwd());
  });

program
  .command('dismiss <findingId>')
  .description('Dismiss a finding so Reviba will suppress it in future reviews')
  .option('-r, --reason <reason>', 'Reason for dismissal', 'Dismissed by reviewer')
  .action((findingId: string, opts: { reason: string }) => {
    const workspaceDir = process.cwd();
    const store = new StateStore(workspaceDir);
    // Attribute the dismissal to its real file when the finding appears in
    // local run history; otherwise fall back to an ID-only record.
    const match = findFindingInHistory(workspaceDir, findingId);
    store.dismiss(match ?? findingId, opts.reason);
    console.log(pc.green(`✔ Finding ${findingId} dismissed.`));
    if (match) {
      console.log(pc.dim(`  ${match.file} [${match.category}] ${match.title}`));
    }
    console.log(pc.dim(`  Reason: "${opts.reason}"`));
    console.log(pc.dim(`  Reviba will not report this finding again.`));
  });

program
  .command('undismiss <findingId>')
  .description('Restore a previously dismissed finding')
  .action((findingId: string) => {
    const store = new StateStore(process.cwd());
    const restored = store.undismiss(findingId);
    if (restored) {
      console.log(pc.green(`✔ Finding ${findingId} restored to active review status.`));
    } else {
      console.log(pc.yellow(`Finding ${findingId} was not in dismissed state.`));
    }
  });

program
  .command('state')
  .description('List or manage dismissed findings')
  .option('--clear', 'Clear all dismissed findings')
  .action((opts: { clear?: boolean }) => {
    const store = new StateStore(process.cwd());
    if (opts.clear) {
      store.clear();
      console.log(pc.green('✔ All dismissed findings cleared.'));
      return;
    }

    const dismissed = store.listDismissed();
    if (dismissed.length === 0) {
      console.log(pc.dim('No findings currently dismissed.'));
      return;
    }

    console.log(pc.bold(`\nDismissed Findings (${dismissed.length}):`));
    for (const d of dismissed) {
      console.log(`  ${pc.cyan(d.id)} [${d.category}] ${d.title}`);
      console.log(pc.dim(`    Reason: ${d.reason} (${new Date(d.dismissedAt).toLocaleDateString()})`));
    }
    console.log('');
  });

program
  .command('cache')
  .description('Inspect or clear the local hunk response cache (.reviba/cache/)')
  .option('--clear', 'Delete all cached responses')
  .action((opts: { clear?: boolean }) => {
    const cache = new ResponseCache(process.cwd());
    if (opts.clear) {
      const removed = cache.clear();
      console.log(pc.green(`✔ Cleared ${removed} cached response(s).`));
      return;
    }
    console.log(pc.dim('Response cache lives in .reviba/cache/. Use `reviba cache --clear` to empty it.'));
  });

program
  .command('trends')
  .description('Report recurring issue patterns from local run history and dismissals')
  .option('--limit <number>', 'Maximum entries per section', '10')
  .option('--days <number>', 'Only consider runs from the last N days', '90')
  .option('--format <format>', 'Output format: terminal, json', 'terminal')
  .action(async (opts: { limit: string; days: string; format: string }) => {
    const workspaceDir = process.cwd();
    const limit = Math.max(1, parseInt(opts.limit, 10) || 10);
    const days = Math.max(1, parseInt(opts.days, 10) || 90);
    const cutoff = Date.now() - days * 86400 * 1000;

    const inWindow = (r: HistoryRun): boolean => {
      const ts = Date.parse(r.ts);
      return Number.isNaN(ts) || ts >= cutoff;
    };

    const runs = readHistory(workspaceDir).filter(inWindow);
    const dismissals = readDismissals(workspaceDir).filter((d) => {
      if (!d.dismissedAt) {
        return true;
      }
      const ts = Date.parse(d.dismissedAt);
      return Number.isNaN(ts) || ts >= cutoff;
    });

    if (runs.length === 0 && dismissals.length === 0) {
      console.log(pc.dim('No local history yet. Run `reviba review` a few times, then retry.'));
      console.log(pc.dim('History lives in .reviba/history.jsonl (metadata only, never code).'));
      console.log(pc.dim('Disable recording with REVIBA_NO_HISTORY=1.'));
      return;
    }

    const report = aggregateTrends(runs, dismissals, limit);

    // Best-effort author attribution for hotspot files (bounded, never fatal).
    for (const hot of report.hotFiles) {
      hot.topAuthor = await blameTopAuthor(workspaceDir, hot.file);
    }

    if (opts.format === 'json') {
      console.log(JSON.stringify(report, null, 2));
      return;
    }

    const lines: string[] = [];
    lines.push('\n' + pc.bold(pc.cyan('📈 Reviba Trends')) + pc.dim(`  (last ${days} days)`));
    lines.push(pc.dim('─'.repeat(70)));
    lines.push(
      `Runs analyzed: ${pc.bold(report.runsAnalyzed)} ` +
      pc.dim(`(${report.liveRuns} live, ${report.dryRuns} dry-run)`) +
      (report.usingDryRunData ? pc.yellow('  — no live runs yet, showing dry-run data') : '')
    );
    if (report.oldestTs) {
      lines.push(pc.dim(`Window: ${report.oldestTs} → ${report.newestTs}`));
    }
    lines.push(`Total findings: ${pc.bold(report.totalFindings)}  |  Dismissed: ${report.dismissals}  |  Dismissal rate: ${pc.bold(`${Math.round(report.dismissalRate * 100)}%`)}`);
    lines.push('');

    if (report.hotFiles.length > 0) {
      lines.push(pc.bold('Hottest files (recurring findings):'));
      for (const h of report.hotFiles) {
        const author = h.topAuthor ? pc.dim(` — mostly ${h.topAuthor}`) : '';
        lines.push(`  ${pc.bold(h.findings)} finding(s) in ${h.runs} run(s)  ${pc.underline(h.file)} ${pc.dim(`[${h.topCategory}]`)}${author}`);
      }
      lines.push('');
    }

    if (report.recurringRules.length > 0) {
      lines.push(pc.bold('Recurring rules:'));
      for (const r of report.recurringRules) {
        lines.push(`  ${pc.bold(r.findings)}×  ${pc.cyan(r.rule)} ${pc.dim(`(${r.files} file(s))`)}`);
      }
      lines.push('');
    }

    if (report.byCategory.length > 0) {
      lines.push(pc.dim(`Categories: ${report.byCategory.map((c) => `${c.category}: ${c.count}`).join(', ')}`));
    }
    if (report.bySeverity.length > 0) {
      lines.push(pc.dim(`Severities: ${report.bySeverity.map((s) => `${s.severity}: ${s.count}`).join(', ')}`));
    }
    if (report.topDismissedFiles.length > 0) {
      lines.push('');
      lines.push(pc.bold('Most dismissed (accepted-risk hotspots):'));
      for (const d of report.topDismissedFiles) {
        lines.push(`  ${pc.bold(d.count)}×  ${d.file}`);
      }
    }
    lines.push('');
    console.log(lines.join('\n'));
  });

program
  .command('explain <findingId>')
  .description('Show the reasoning trail for a finding: origin, sightings, dismissal, current code')
  .action((findingId: string) => {
    console.log(renderExplanation(collectExplanation(process.cwd(), findingId)));
  });

program.parse(process.argv);
