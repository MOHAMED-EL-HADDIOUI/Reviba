#!/usr/bin/env node
import * as fs from 'node:fs';
import * as path from 'node:path';
import { Command } from 'commander';
import pc from 'picocolors';
import {
  loadConfig,
  runReviewPipeline,
  StateStore,
  type ReviewResult,
  type Severity,
  type RevibaConfig
} from '@reviba/core';
import { AnalyzerRegistry, ASTContextExtractor } from '@reviba/analyzers';
import { ClaudeReviewClient, MockReviewClient } from '@reviba/llm';
import {
  TerminalRenderer,
  MarkdownRenderer,
  SarifRenderer,
  HtmlRenderer
} from '@reviba/report';
import { GitHubReviewer } from '@reviba/github';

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
  .option('--dry-run', 'Run static analysis and simulated review without calling Anthropic API')
  .option('-c, --config <path>', 'Custom path to reviba.config.json')
  .option('--pr <number>', 'GitHub Pull Request number to review')
  .option('--github-token <token>', 'GitHub personal access token (or GITHUB_TOKEN env)')
  .option('--github-repo <owner/repo>', 'GitHub repository (e.g. owner/repo, or GITHUB_REPOSITORY env)')
  .option('--fail-on-critical', 'Exit with code 1 if any critical findings are detected', true)
  .action(async (opts: ReviewCmdOptions) => {
    try {
      const workspaceDir = process.cwd();
      const config: RevibaConfig = loadConfig(workspaceDir, opts.config);

      if (opts.minSeverity) {
        config.minSeverity = opts.minSeverity;
      }
      if (opts.confidence) {
        config.confidenceThreshold = parseFloat(opts.confidence);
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
          process.exit(1);
        }

        const [owner, repo] = repoStr.split('/');
        const gh = new GitHubReviewer({ token, owner, repo, pullNumber: prNumber });
        console.log(pc.cyan(`Fetching PR #${prNumber} diff from GitHub...`));
        rawDiff = await gh.fetchPRDiff();
      }

      // Initialize LLM Runner
      const apiKey = process.env.ANTHROPIC_API_KEY;
      const isDryRun = opts.dryRun || (!apiKey && !process.env.CI);

      if (isDryRun && !opts.dryRun) {
        console.log(pc.yellow('Notice: ANTHROPIC_API_KEY not found. Running in dry-run / static verification mode.'));
      }

      const llmRunner = isDryRun
        ? new MockReviewClient()
        : new ClaudeReviewClient({
            model: config.model
          });

      console.log(pc.dim('Running Reviba review pipeline...'));

      const result = await runReviewPipeline({
        workspaceDir,
        config,
        dryRun: isDryRun,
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
          formattedOutput = new TerminalRenderer().render(result);
          break;
      }

      if (opts.output) {
        const outPath = path.resolve(workspaceDir, opts.output);
        fs.writeFileSync(outPath, formattedOutput, 'utf-8');
        console.log(pc.green(`✔ Review report written to: ${outPath}`));
      } else {
        console.log(formattedOutput);
      }

      // If PR review was requested and not in dry-run, post to GitHub
      if (prNumber && !isDryRun) {
        const token = opts.githubToken || process.env.GITHUB_TOKEN!;
        const repoStr = opts.githubRepo || process.env.GITHUB_REPOSITORY!;
        const [owner, repo] = repoStr.split('/');
        const gh = new GitHubReviewer({ token, owner, repo, pullNumber: prNumber });
        console.log(pc.cyan(`Posting review comments to GitHub PR #${prNumber}...`));
        const postRes = await gh.postReview(result);
        console.log(pc.green(`✔ Review posted successfully (${postRes.commentsPosted} comments).`));
      }

      // Exit code handling for CI
      if (opts.failOnCritical && result.summary.critical > 0) {
        process.exit(1);
      }
    } catch (err: unknown) {
      console.error(pc.red(`\nReviba Error: ${(err as Error).message || err}`));
      process.exit(1);
    }
  });

program
  .command('dismiss <findingId>')
  .description('Dismiss a finding so Reviba will suppress it in future reviews')
  .option('-r, --reason <reason>', 'Reason for dismissal', 'Dismissed by developer')
  .action((findingId: string, opts: { reason: string }) => {
    const store = new StateStore();
    const record = store.dismiss(
      {
        id: findingId,
        file: 'user-dismissed',
        category: 'maintainability',
        title: `Dismissed finding ${findingId}`
      },
      opts.reason
    );
    console.log(pc.green(`✔ Dismissed finding: ${findingId}`));
    console.log(pc.dim(`  Reason: ${record.reason}`));
  });

program
  .command('undismiss <findingId>')
  .description('Restore a previously dismissed finding')
  .action((findingId: string) => {
    const store = new StateStore();
    const success = store.undismiss(findingId);
    if (success) {
      console.log(pc.green(`✔ Restored finding: ${findingId}`));
    } else {
      console.log(pc.yellow(`Finding ${findingId} was not found in dismissed state.`));
    }
  });

program
  .command('state')
  .description('List or manage dismissed findings')
  .option('--clear', 'Clear all dismissed findings')
  .option('--json', 'Output dismissed findings in JSON format')
  .action((opts: { clear?: boolean; json?: boolean }) => {
    const store = new StateStore();

    if (opts.clear) {
      store.clear();
      console.log(pc.green('✔ Reviba state cleared. All previously dismissed findings are restored.'));
      return;
    }

    const dismissed = store.listDismissed();
    if (opts.json) {
      console.log(JSON.stringify(dismissed, null, 2));
      return;
    }

    if (dismissed.length === 0) {
      console.log(pc.dim('No dismissed findings in state.'));
      return;
    }

    console.log(pc.bold(`\nDismissed Findings (${dismissed.length}):`));
    for (const d of dismissed) {
      console.log(
        `  ${pc.cyan(d.id)} | ${pc.dim(d.dismissedAt.slice(0, 10))} | ${pc.bold(d.reason)}`
      );
    }
    console.log('');
  });

program.parse(process.argv);
