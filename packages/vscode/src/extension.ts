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
import { ClaudeReviewClient, MockReviewClient } from '@reviba/llm';

const DIAGNOSTIC_SOURCE = 'Reviba';
let diagnosticCollection: vscode.DiagnosticCollection;
let statusBarItem: vscode.StatusBarItem;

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
  const cfg = loadConfig(workspaceDir);
  const settings = vscode.workspace.getConfiguration('reviba');

  const preset = settings.get<string>('preset', 'default');
  cfg.preset = preset as RevibaConfig['preset'];

  if (preset === 'cheap') {
    cfg.model = 'claude-3-5-haiku-20241022';
    cfg.confidenceThreshold = 0.8;
    cfg.batchTokenLimit = 10000;
  } else if (preset === 'thorough') {
    cfg.model = 'claude-3-7-sonnet-20250219';
    cfg.confidenceThreshold = 0.5;
    cfg.batchTokenLimit = 20000;
  }

  const minSev = settings.get<string>('minSeverity');
  if (minSev) cfg.minSeverity = minSev as RevibaConfig['minSeverity'];

  const confidence = settings.get<number>('confidenceThreshold');
  if (confidence !== undefined) cfg.confidenceThreshold = confidence;

  if (settings.get<boolean>('redactSecrets')) cfg.redactSecrets = true;

  return cfg;
}

async function runReview(
  workspaceDir: string,
  rawDiff?: string,
  label = 'review'
): Promise<void> {
  const settings = vscode.workspace.getConfiguration('reviba');
  const apiKey = settings.get<string>('anthropicApiKey') || process.env.ANTHROPIC_API_KEY;
  const isDryRun = settings.get<boolean>('dryRun') || !apiKey;

  if (!apiKey && !isDryRun) {
    vscode.window.showWarningMessage(
      'Reviba: No ANTHROPIC_API_KEY found. Running in dry-run (static-only) mode.',
      'Set API Key'
    ).then(action => {
      if (action === 'Set API Key') {
        vscode.commands.executeCommand('workbench.action.openSettings', 'reviba.anthropicApiKey');
      }
    });
  }

  statusBarItem.text = '$(sync~spin) Reviba reviewing…';
  statusBarItem.show();

  try {
    const config = buildConfig(workspaceDir);
    const analyzerRegistry = new AnalyzerRegistry();
    const contextExtractor = new ASTContextExtractor(
      config.analyzers?.treeSitter?.maxContextLines ?? 60
    );
    const llmRunner = isDryRun
      ? new MockReviewClient()
      : new ClaudeReviewClient({ model: config.model, batchTokenLimit: config.batchTokenLimit });

    const result: ReviewResult = await runReviewPipeline({
      workspaceDir,
      config,
      dryRun: isDryRun,
      diffOptions: { workspaceDir, rawDiff },
      staticRunner: {
        run: async (files, dir, filters, cfg) =>
          analyzerRegistry.runAll(files, { workspaceDir: dir, fileLineFilters: filters }, cfg as any)
      },
      contextExtractor: {
        extract: async (file, lines, dir) => contextExtractor.extract(file, lines, dir)
      },
      llmRunner: {
        review: async (req) => llmRunner.review(req)
      },
      stateStore: new StateStore(workspaceDir),
      telemetry: new TelemetryClient(workspaceDir)
    });

    // Map findings to VS Code diagnostics
    diagnosticCollection.clear();
    const diagMap = new Map<string, vscode.Diagnostic[]>();

    for (const finding of result.findings) {
      const absPath = path.isAbsolute(finding.file)
        ? finding.file
        : path.join(workspaceDir, finding.file);
      const uri = vscode.Uri.file(absPath);
      const key = uri.toString();

      const line = Math.max(0, (finding.line ?? 1) - 1);
      const endLine = Math.max(line, (finding.endLine ?? finding.line ?? 1) - 1);
      const range = new vscode.Range(line, 0, endLine, Number.MAX_SAFE_INTEGER);

      const diag = new vscode.Diagnostic(
        range,
        `[${finding.ruleId}] ${finding.message}`,
        findingToSeverity(finding.severity)
      );
      diag.source = DIAGNOSTIC_SOURCE;
      diag.code = finding.ruleId;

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
  } catch (err: any) {
    statusBarItem.text = '$(error) Reviba: Error';
    vscode.window.showErrorMessage(`Reviba error: ${err?.message ?? String(err)}`);
  }
}

export function activate(context: vscode.ExtensionContext): void {
  diagnosticCollection = vscode.languages.createDiagnosticCollection(DIAGNOSTIC_SOURCE);
  context.subscriptions.push(diagnosticCollection);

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
      statusBarItem.text = '$(search) Reviba';
      vscode.window.showInformationMessage('Reviba: Diagnostics cleared.');
    })
  );
}

export function deactivate(): void {
  diagnosticCollection?.dispose();
  statusBarItem?.dispose();
}
