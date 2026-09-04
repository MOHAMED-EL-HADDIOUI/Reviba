import * as fs from 'node:fs';
import * as path from 'node:path';
import pc from 'picocolors';
import { StateStore } from '@reviba/core';

export interface FeedbackOptions {
  type?: 'bug' | 'false-positive' | 'feature';
  title?: string;
}

export function generateFeedbackReport(workspaceDir: string = process.cwd(), options: FeedbackOptions = {}): {
  markdown: string;
  issueUrl: string;
} {
  const nodeVer = process.version;
  const osPlatform = `${process.platform} (${process.arch})`;
  const store = new StateStore(workspaceDir);
  const dismissedCount = store.listDismissed().length;

  let telemetrySnippet = 'None recorded (telemetry disabled)';
  const telFile = path.join(workspaceDir, '.reviba', 'telemetry.log');
  if (fs.existsSync(telFile)) {
    try {
      const lines = fs.readFileSync(telFile, 'utf-8').trim().split('\n').filter(Boolean);
      if (lines.length > 0) {
        const last = JSON.parse(lines[lines.length - 1]);
        telemetrySnippet = `Last run: ${last.filesReviewedCount} files, ${last.findingsCount} findings, duration ${last.durationMs}ms`;
      }
    } catch {
      // ignore
    }
  }

  const issueType = options.type || 'bug';
  const issueTitle = options.title || `[${issueType.toUpperCase()}] Feedback from CLI`;

  const body = `### Description
<!-- Please provide a clear and concise description of the issue or feedback -->

### Environment & System Diagnostics
- **Reviba Version**: 0.1.0
- **Node.js**: ${nodeVer}
- **Operating System**: ${osPlatform}
- **Dismissed Findings in Workspace**: ${dismissedCount}
- **Operational Metrics**: ${telemetrySnippet}

### Steps to Reproduce / Details
<!-- If reporting a false positive, please share the code snippet and the rule/finding that was incorrectly triggered -->
`;

  const baseUrl = 'https://github.com/reviba/reviba/issues/new';
  const encodedTitle = encodeURIComponent(issueTitle);
  const encodedBody = encodeURIComponent(body);
  const issueUrl = `${baseUrl}?title=${encodedTitle}&body=${encodedBody}`;

  return { markdown: body, issueUrl };
}

export function runFeedbackCommand(options: FeedbackOptions = {}, workspaceDir: string = process.cwd()): void {
  console.log(pc.bold(pc.cyan('\n💬 Reviba Feedback & Issue Assistant\n')));

  const { markdown, issueUrl } = generateFeedbackReport(workspaceDir, options);

  console.log(pc.bold('Pre-filled GitHub Issue URL:'));
  console.log(pc.underline(pc.cyan(issueUrl)));
  console.log('');
  console.log(pc.bold('Diagnostic Markdown (copy and paste into GitHub issue if opening manually):'));
  console.log(pc.dim('─'.repeat(70)));
  console.log(markdown);
  console.log(pc.dim('─'.repeat(70)));
  console.log(pc.green('✔ Thank you for helping improve Reviba!\n'));
}
