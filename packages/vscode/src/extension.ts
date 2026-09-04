import * as vscode from 'vscode';
import * as path from 'path';
import * as os from 'os';
import {
  loadConfig,
  runReviewPipeline,
  StateStore,
  TelemetryClient,
  type ReviewResult,
  type Finding,
  type RevibaConfig
} from '@reviba/core';
import { AnalyzerRegistry, ASTContextExtractor } from '@reviba/analyzers';
import { MockReviewClient, UniversalReviewClient, type ProviderName } from '@reviba/llm';

const DIAGNOSTIC_SOURCE = 'Reviba';
let diagnosticCollection: vscode.DiagnosticCollection;
let statusBarItem: vscode.StatusBarItem;

/** Live findings by document, powering hovers and quick-fix dismissals. */
const findingCache = new Map<string, Finding>();

function findingKey(uri: vscode.Uri, findingId: string): string {
  return `${uri.toString()}#${findingId}`;
}

class RevibaCodeActionProvider implements vscode.CodeActionProvider {
  public provideCodeActions(
    _document: vscode.TextDocument,
    _range: vscode.Range,
    context: vscode.CodeActionContext
  ): vscode.CodeAction[] {
    const actions: vscode.CodeAction[] = [];
    for (const diag of context.diagnostics) {
      if (diag.source !== DIAGNOSTIC_SOURCE || typeof diag.code !== 'string') {
        continue;
      }
      const action = new vscode.CodeAction(
        `Reviba: dismiss finding ${diag.code}`,
        vscode.CodeActionKind.QuickFix
      );
      action.command = {
        command: 'reviba.dismissFinding',
        title: 'Dismiss Reviba finding',
        arguments: [diag.code],
      };
      action.diagnostics = [diag];
      actions.push(action);
    }
    return actions;
  }
}

class RevibaHoverProvider implements vscode.HoverProvider {
  public provideHover(
    document: vscode.TextDocument,
    position: vscode.Position
  ): vscode.Hover | undefined {
    const prefix = `${document.uri.toString()}#`;
    for (const [key, finding] of findingCache) {
      if (!key.startsWith(prefix)) {
        continue;
      }
      const startLine = Math.max(0, (finding.line_start ?? 1) - 1);
      const endLine = Math.max(startLine, (finding.line_end ?? finding.line_start ?? 1) - 1);
      if (position.line < startLine || position.line > endLine) {
        continue;
      }
      const md = new vscode.MarkdownString();
      md.appendMarkdown(`**[${finding.rule_id ?? finding.category}] ${finding.title}**\n\n`);
      md.appendMarkdown(`${finding.explanation}\n\n`);
      if (finding.suggested_fix) {
        md.appendCodeblock(finding.suggested_fix, 'suggestion');
      }
      md.appendMarkdown(`\n*Finding ID: \`${finding.id}\` — dismiss via Quick Fix.*`);
      md.isTrusted = false;
      const range = new vscode.Range(startLine, 0, endLine, Number.MAX_SAFE_INTEGER);
      return new vscode.Hover(md, range);
    }
    return undefined;
  }
}

function findingToSeverity(severity: string): vscode.DiagnosticSeverity {
  switch (severity) {
    case 'critical':
    case 'warning':
      return vscode.DiagnosticSeverity.Warning;
    case 'suggestion':
      return vscode.DiagnosticSeverity.Information;
    default:
      return vscode.DiagnosticSeverity.Hint;
  }
}

function buildConfig(workspaceDir: string): RevibaConfig {
  const settings = vscode.workspace.getConfiguration('reviba');

  const preset = settings.get<string>('preset', 'default') as RevibaConfig['preset'];
  const cfg = loadConfig(workspaceDir, undefined, { preset });

  const minSev = settings.get<string>('minSeverity');
  if (minSev) cfg.minSeverity = minSev as RevibaConfig['minSeverity'];

  const confidence = settings.get<number>('confidenceThreshold');
  if (confidence !== undefined) cfg.confidenceThreshold = confidence;

  if (settings.get<boolean>('redactSecrets')) cfg.redactSecrets = true;

  const provider = settings.get<string>('provider');
  if (provider) cfg.provider = provider as RevibaConfig['provider'];

  const baseUrl = settings.get<string>('baseUrl');
  if (baseUrl) cfg.baseUrl = baseUrl;

  const model = settings.get<string>('model');
  if (model) cfg.model = model;

  return cfg;
}

/** Resolve an API key for any supported provider (settings override env vars). */
function resolveAnyApiKey(): string | undefined {
  const settings = vscode.workspace.getConfiguration('reviba');
  const explicit = settings.get<string>('apiKey');
  if (explicit) return explicit;
  // Legacy per-provider setting (back-compat)
  const legacyAnthropic = settings.get<string>('anthropicApiKey');
  return (
    legacyAnthropic ||
    process.env.ANTHROPIC_API_KEY ||
    process.env.ANTHROPIC_AUTH_TOKEN ||
    process.env.OPENAI_API_KEY ||
    process.env.NVIDIA_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    process.env.REVIBA_API_KEY
  );
}

async function runReview(
  workspaceDir: string,
  rawDiff?: string,
  label = 'review'
): Promise<void> {
  const settings = vscode.workspace.getConfiguration('reviba');
  const apiKey = resolveAnyApiKey();
  const isDryRun = settings.get<boolean>('dryRun') || !apiKey;

  if (!apiKey && !isDryRun) {
    vscode.window.showWarningMessage(
      'Reviba: No AI provider API key found. Set one of ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN (+ ANTHROPIC_BASE_URL for gateways), OPENAI_API_KEY, NVIDIA_API_KEY, GOOGLE_API_KEY, or REVIBA_API_KEY (custom OpenAI-compatible endpoint). Running in dry-run (static-only) mode.',
      'Set API Key'
    ).then(action => {
      if (action === 'Set API Key') {
        vscode.commands.executeCommand('workbench.action.openSettings', 'reviba.apiKey');
      }
    });
  }

  statusBarItem.text = '$(sync~spin) Reviba reviewing…';
  statusBarItem.show();
  const reviewStartTime = Date.now();

  try {
    const config = buildConfig(workspaceDir);
    const analyzerRegistry = new AnalyzerRegistry();
    const contextExtractor = new ASTContextExtractor(
      config.analyzers?.treeSitter?.maxContextLines ?? 60
    );
    const llmRunner = isDryRun
      ? new MockReviewClient()
      : new UniversalReviewClient({
          provider: config.provider as ProviderName | undefined,
          apiKey,
          model: config.model,
          baseUrl: config.baseUrl,
          batchTokenLimit: config.batchTokenLimit,
        });

    const result: ReviewResult = await runReviewPipeline({
      workspaceDir,
      config,
      dryRun: isDryRun,
      diffOptions: { workspaceDir, rawDiff },
      staticRunner: {
        run: async (files, dir, filters, cfg) =>
          analyzerRegistry.runAll(files, { workspaceDir: dir, fileLineFilters: filters }, cfg)
      },
      contextExtractor: {
        extract: (filePath, dir, ranges) => contextExtractor.extractContext(filePath, dir, ranges)
      },
      llmRunner: {
        review: async (req) => llmRunner.review(req)
      },
      stateStore: new StateStore(workspaceDir),
    });

    // Non-blocking usage telemetry (opt-in, same as CLI)
    const telemetry = new TelemetryClient(workspaceDir);
    await telemetry.trackReview(result, Date.now() - reviewStartTime, isDryRun);

    // Map findings to VS Code diagnostics
    diagnosticCollection.clear();
    findingCache.clear();
    const diagMap = new Map<string, vscode.Diagnostic[]>();

    for (const finding of result.findings) {
      const absPath = path.isAbsolute(finding.file)
        ? finding.file
        : path.join(workspaceDir, finding.file);
      const uri = vscode.Uri.file(absPath);
      const key = uri.toString();

      const line = Math.max(0, (finding.line_start ?? 1) - 1);
      const endLine = Math.max(line, (finding.line_end ?? finding.line_start ?? 1) - 1);
      const range = new vscode.Range(line, 0, endLine, Number.MAX_SAFE_INTEGER);

      const diag = new vscode.Diagnostic(
        range,
        `[${finding.rule_id ?? finding.category}] ${finding.title}: ${finding.explanation}`,
        findingToSeverity(finding.severity)
      );
      diag.source = DIAGNOSTIC_SOURCE;
      diag.code = finding.id;
      findingCache.set(findingKey(uri, finding.id), finding);

      if (!diagMap.has(key)) diagMap.set(key, []);
      diagMap.get(key)!.push(diag);
    }

    for (const [uriStr, diags] of diagMap) {
      diagnosticCollection.set(vscode.Uri.parse(uriStr), diags);
    }

    const count = result.findings.length;
    const critical = result.findings.filter(f => f.severity === 'critical').length;
    statusBarItem.text = `$(reviba-icon) Reviba: ${count} finding${count !== 1 ? 's' : ''}${critical > 0 ? ` (${critical} critical)` : ''}`;

    if (count === 0) {
      vscode.window.showInformationMessage('Reviba: No issues found.');
    } else {
      vscode.window.showWarningMessage(
        `Reviba: ${count} finding${count !== 1 ? 's' : ''} found${critical > 0 ? ` — ${critical} critical` : ''}. Check the Problems panel.`,
        'Open Problems'
      ).then(action => {
        if (action === 'Open Problems') {
          vscode.commands.executeCommand('workbench.actions.view.problems');
        }
      });
    }
  } catch (err: unknown) {
    statusBarItem.text = '$(error) Reviba: Error';
    const message = err instanceof Error ? err.message : String(err);
    vscode.window.showErrorMessage(`Reviba error: ${message}`);
  }
}

export function activate(context: vscode.ExtensionContext): void {
  diagnosticCollection = vscode.languages.createDiagnosticCollection(DIAGNOSTIC_SOURCE);
  context.subscriptions.push(diagnosticCollection);
  context.subscriptions.push(
    vscode.languages.registerCodeActionsProvider(
      { scheme: 'file' },
      new RevibaCodeActionProvider(),
      { providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] }
    ),
    vscode.languages.registerHoverProvider({ scheme: 'file' }, new RevibaHoverProvider())
  );

  statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
  statusBarItem.command = 'reviba.reviewCurrentFile';
  statusBarItem.tooltip = 'Click to run Reviba review on current file';
  statusBarItem.text = '$(search) Reviba';
  statusBarItem.show();
  context.subscriptions.push(statusBarItem);

  // Review current file
  context.subscriptions.push(
    vscode.commands.registerCommand('reviba.reviewCurrentFile', async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor) {
        vscode.window.showWarningMessage('Reviba: No active editor.');
        return;
      }
      const workspaceFolder = vscode.workspace.getWorkspaceFolder(editor.document.uri);
      const workspaceDir = workspaceFolder?.uri.fsPath ?? os.tmpdir();
      const relPath = path.relative(workspaceDir, editor.document.uri.fsPath);
      // Build a minimal unified diff for the current file content
      const content = editor.document.getText();
      const lines = content.split('\n');
      const hunk = lines.map((l, i) => `+${l}`).join('\n');
      const rawDiff = `diff --git a/${relPath} b/${relPath}\n--- /dev/null\n+++ b/${relPath}\n@@ -0,0 +1,${lines.length} @@\n${hunk}`;
      await runReview(workspaceDir, rawDiff, 'file');
    })
  );

  // Review staged changes
  context.subscriptions.push(
    vscode.commands.registerCommand('reviba.reviewStagedChanges', async () => {
      const workspaceFolders = vscode.workspace.workspaceFolders;
      if (!workspaceFolders?.length) {
        vscode.window.showWarningMessage('Reviba: No workspace folder open.');
        return;
      }
      const workspaceDir = workspaceFolders[0].uri.fsPath;
      // No rawDiff: pipeline will run git diff --staged automatically
      await runReview(workspaceDir, undefined, 'staged');
    })
  );

  // Clear diagnostics
  context.subscriptions.push(
    vscode.commands.registerCommand('reviba.clearDiagnostics', () => {
      diagnosticCollection.clear();
      findingCache.clear();
      statusBarItem.text = '$(search) Reviba';
      vscode.window.showInformationMessage('Reviba: Diagnostics cleared.');
    })
  );

  // Dismiss a single finding from a Quick Fix code action
  context.subscriptions.push(
    vscode.commands.registerCommand('reviba.dismissFinding', async (findingId: string) => {
      if (typeof findingId !== 'string' || findingId.length === 0) {
        vscode.window.showWarningMessage('Reviba: No finding ID to dismiss.');
        return;
      }
      const folders = vscode.workspace.workspaceFolders;
      const workspaceDir = folders?.[0]?.uri.fsPath ?? os.tmpdir();
      new StateStore(workspaceDir).dismiss(findingId, 'Dismissed from VS Code quick fix');

      // Drop the dismissed markers without clearing unrelated diagnostics.
      diagnosticCollection.forEach((uri, diags) => {
        const kept = diags.filter((d) => d.code !== findingId);
        if (kept.length !== diags.length) {
          diagnosticCollection.set(uri, kept);
        }
      });
      for (const key of [...findingCache.keys()]) {
        if (key.endsWith(`#${findingId}`)) {
          findingCache.delete(key);
        }
      }
      vscode.window.showInformationMessage(`Reviba: finding ${findingId} dismissed.`);
    })
  );
}

export function deactivate(): void {
  diagnosticCollection?.dispose();
  statusBarItem?.dispose();
}
