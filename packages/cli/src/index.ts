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
  type ReviewResult,
  type Severity,
  type RevibaConfig
} from '@reviba/core';
import { AnalyzerRegistry, ASTContextExtractor } from '@reviba/analyzers';
import { ClaudeReviewClient, MockReviewClient, UniversalReviewClient } from '@reviba/llm';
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
  cache?: boolean;
  quiet?: boolean;
  verbose?: boolean;
  preset?: 'default' | 'cheap' | 'thorough';
  provider?: 'anthropic' | 'openai' | 'nvidia' | 'google' | 'custom';
  baseUrl?: string;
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
  .option('--no-cache', 'Disable response caching in .reviba/cache/')
  .option('-q, --quiet', 'Minimal output showing only findings (suppresses banners and stats)')
  .option('-v, --verbose', 'Verbose output with execution breakdown and rule identifiers')
  .option('--preset <preset>', 'Configuration preset: default, cheap (Haiku+fast), thorough (deep analysis)')
  .option('--provider <provider>', 'AI provider: anthropic, openai, nvidia, google, custom (default: auto-detect from env)')
  .option('--base-url <url>', 'Custom API base URL for openai-compatible or self-hosted providers')
  .action(async (opts: ReviewCmdOptions) => {
    const startTime = Date.now();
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
      if (opts.provider) {
        config.provider = opts.provider;
      }
      if (opts.baseUrl) {
        config.baseUrl = opts.baseUrl;
      }

      const analyzerRegistry = new AnalyzerRegistry();
      const contextExtractor = new ASTContextExtractor(config.analyzers?.treeSitter?.maxContextLines ?? 60);

      let rawDiff: string | undefined;
      let prNumber: number | undefined;

      // Handle GitHub PR mode
      if (opts.pr) {
        prNumber = parseInt(opts.pr, 10);
        const token = opts.githubToken || process.env.GITHUB_TOKEN;
        const repoStr = opts.githubRepo || process.env.GITHUB_REPOSITORY;

        if (!token || !repoStr) {
          console.error(pc.red('Error: Both GITHUB_TOKEN and GITHUB_REPOSITORY are required for --pr reviews.'));
          console.error(pc.dim('  • Set via environment: export GITHUB_TOKEN="..." export GITHUB_REPOSITORY="owner/repo"'));
          process.exit(1);
        }

        const [owner, repo] = repoStr.split('/');
        const gh = new GitHubReviewer({ token, owner, repo, pullNumber: prNumber });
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
          pc.dim('  Set ANTHROPIC_API_KEY, OPENAI_API_KEY, NVIDIA_API_KEY, or GOOGLE_API_KEY to enable LLM review.')
        ));
      }

      const universalClient = new UniversalReviewClient({
        provider: config.provider as any,
        model: config.model,
        baseUrl: config.baseUrl,
        batchTokenLimit: config.batchTokenLimit,
      });

      if (!opts.quiet && !isDryRun) {
        const providerLabel = universalClient.provider.toUpperCase();
        const resolvedModel = universalClient.describe().model;
        console.log(pc.dim(`Running Reviba review pipeline via ${providerLabel} (${resolvedModel})...`));
      } else if (!opts.quiet) {
        console.log(pc.dim('Running Reviba review pipeline (static analysis only)...'));
      }

      const llmRunner = isDryRun ? new MockReviewClient() : universalClient;

      const result = await runReviewPipeline({
        workspaceDir,
        config,
        dryRun: isDryRun,
        redact: opts.redact,
        maxFiles: config.maxFiles,
        maxDiffSize: config.maxDiffSize,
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
            return analyzerRegistry.runAll(files, { workspaceDir: dir, fileLineFilters: filters }, cfg as any);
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
        process.exit(1);
      }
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
      process.exit(1);
    }
  });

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
    const store = new StateStore(process.cwd());
    store.dismiss(findingId, opts.reason);
    console.log(pc.green(`✔ Finding ${findingId} dismissed.`));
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

program.parse(process.argv);
