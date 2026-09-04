import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { generateFeedbackReport } from '../packages/cli/src/feedback.js';

describe('Feedback Assistant', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reviba-feedback-test-'));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('generates pre-filled markdown report and issue URL', () => {
    const report = generateFeedbackReport(tempDir, {
      type: 'false-positive',
      title: 'False positive on my-file.ts'
    });

    expect(report.markdown).toContain('Reviba Version');
    expect(report.markdown).toContain('Environment & System Diagnostics');
    expect(report.issueUrl).toContain('github.com/reviba/reviba/issues/new');
    expect(report.issueUrl).toContain('False%20positive');
  });
});
