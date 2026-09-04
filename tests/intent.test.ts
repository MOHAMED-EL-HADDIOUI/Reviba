import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { execFileSync } from 'node:child_process';
import { runReviewPipeline, DEFAULT_CONFIG } from '../packages/core/src/index.js';
import type { Finding } from '../packages/core/src/index.js';
import { resolveIntentText } from '../packages/cli/src/intent.js';
import { buildIntentMatchBrief } from '../packages/core/src/review-briefs.js';

const RAW_DIFF = `
diff --git a/app.py b/app.py
new file mode 100644
index 0000000..c42611a
--- /dev/null
+++ b/app.py
@@ -0,0 +1,2 @@
+import sqlite3
+query = "SELECT 1"
`;

function finding(id: string, rule?: string): Finding {
  return {
    id,
    file: 'app.py',
    line_start: 1,
    line_end: 1,
    severity: 'suggestion',
    category: 'maintainability',
    title: 'Intent mismatch',
    explanation: 'Diff contradicts stated intent',
    confidence: 0.85,
    source: 'claude',
    rule_id: rule,
    status: 'active',
  };
}

describe('intent-match pipeline pass', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reviba-intent-test-'));
    fs.writeFileSync(path.join(tempDir, 'app.py'), 'import sqlite3\nquery = "SELECT 1"\n', 'utf-8');
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('runs an extra pass with the intent brief and merges its findings', async () => {
    const calls: any[] = [];
    const review = vi.fn(async (input: any) => {
      calls.push(input);
      if (input.customInstructions?.includes('INTENT-MATCH PASS')) {
        return { findings: [finding('intent-1', 'intent-match')] };
      }
      return { findings: [] };
    });

    const result = await runReviewPipeline({
      workspaceDir: tempDir,
      config: { ...DEFAULT_CONFIG, cacheEnabled: false },
      diffOptions: { rawDiff: RAW_DIFF },
      staticRunner: { run: async () => [] },
      contextExtractor: { extract: () => [] },
      llmRunner: { review },
      intentCheck: 'Fix the login redirect bug',
    } as any);

    expect(review).toHaveBeenCalledTimes(2);
    expect(calls[1].customInstructions).toContain('Fix the login redirect bug');
    expect(result.findings.map((f) => f.id)).toContain('intent-1');
  });

  it('skips the extra pass without intentCheck or in dry-run', async () => {
    const review = vi.fn(async () => ({ findings: [] }));
    await runReviewPipeline({
      workspaceDir: tempDir,
      config: { ...DEFAULT_CONFIG, cacheEnabled: false },
      diffOptions: { rawDiff: RAW_DIFF },
      staticRunner: { run: async () => [] },
      contextExtractor: { extract: () => [] },
      llmRunner: { review },
    } as any);
    expect(review).toHaveBeenCalledTimes(1);

    review.mockClear();
    await runReviewPipeline({
      workspaceDir: tempDir,
      config: { ...DEFAULT_CONFIG, cacheEnabled: false },
      diffOptions: { rawDiff: RAW_DIFF },
      staticRunner: { run: async () => [] },
      contextExtractor: { extract: () => [] },
      llmRunner: { review },
      dryRun: true,
      intentCheck: 'Fix things',
    } as any);
    expect(review).toHaveBeenCalledTimes(1);
  });
});

describe('buildIntentMatchBrief', () => {
  it('embeds the intent and constrains the verdict shape', () => {
    const brief = buildIntentMatchBrief('Add user authentication');
    expect(brief).toContain('Add user authentication');
    expect(brief).toContain('intent-match');
    expect(brief).toContain('zero findings');
  });

  it('truncates very long intents', () => {
    const brief = buildIntentMatchBrief(`x${'y'.repeat(5000)}`);
    expect(brief.length).toBeLessThan(3000);
  });
});

describe('resolveIntentText', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reviba-intent-git-'));
    execFileSync('git', ['init', '-b', 'main'], { cwd: tempDir });
    execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '--allow-empty', '-m', 'Fix the login redirect bug'], {
      cwd: tempDir,
    });
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('reads an explicit commit message', async () => {
    const sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: tempDir }).toString().trim();
    await expect(resolveIntentText(tempDir, { commit: sha })).resolves.toContain('Fix the login redirect bug');
  });

  it('falls back to HEAD and uses PR metadata when provided', async () => {
    await expect(resolveIntentText(tempDir, {})).resolves.toContain('Fix the login redirect bug');
    await expect(
      resolveIntentText(tempDir, {
        fetchPRMetadata: async () => ({ title: 'PR title here', body: 'PR body here' }),
      })
    ).resolves.toContain('PR title here');
  });

  it('returns undefined outside a git repo', async () => {
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'reviba-intent-nogit-'));
    try {
      await expect(resolveIntentText(empty, {})).resolves.toBeUndefined();
    } finally {
      fs.rmSync(empty, { recursive: true, force: true });
    }
  });
});
