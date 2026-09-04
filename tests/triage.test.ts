import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { runReviewPipeline, DEFAULT_CONFIG, TRIAGE_CONFIRM_BRIEF } from '../packages/core/src/index.js';
import type { Finding } from '../packages/core/src/index.js';

const RAW_DIFF = `
diff --git a/app.py b/app.py
new file mode 100644
index 0000000..c42611a
--- /dev/null
+++ b/app.py
@@ -0,0 +1,4 @@
+import sqlite3
+query = "SELECT 1"
+cursor = db.cursor()
+cursor.execute(query)
`;

function candidate(id: string, line: number): Finding {
  return {
    id,
    file: 'app.py',
    line_start: line,
    line_end: line,
    severity: 'warning',
    category: 'bug',
    title: `Candidate ${id}`,
    explanation: 'Proposed by triage',
    confidence: 0.7,
    source: 'claude',
    status: 'active',
  };
}

describe('triage-then-confirm pipeline', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reviba-triage-test-'));
    fs.writeFileSync(
      path.join(tempDir, 'app.py'),
      'import sqlite3\nquery = "SELECT 1"\ncursor = db.cursor()\ncursor.execute(query)\n',
      'utf-8'
    );
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  function baseOptions(review: (...args: any[]) => Promise<any>, extraConfig: Record<string, unknown> = {}) {
    return {
      workspaceDir: tempDir,
      config: { ...DEFAULT_CONFIG, cacheEnabled: false, ...extraConfig },
      diffOptions: { rawDiff: RAW_DIFF },
      staticRunner: { run: async () => [] },
      contextExtractor: { extract: () => [] },
      llmRunner: { review },
    };
  }

  it('routes triage to the cheap model and confirms candidates on the main model', async () => {
    const calls: Array<{ input: any; opts: any }> = [];
    const review = vi.fn(async (input: any, opts?: any) => {
      calls.push({ input, opts });
      if (opts?.model === 'cheap-model') {
        return {
          findings: [candidate('cand-a', 1), candidate('cand-b', 2)],
          usage: { inputTokens: 1000, outputTokens: 200, estimatedCostUsd: 0.001 },
        };
      }
      // Confirm pass: keep only the first candidate, reworded.
      const confirmed = {
        ...input.staticFindings[0],
        id: 'cand-a-confirmed',
        title: 'Confirmed issue',
        source: 'hybrid',
      };
      return {
        findings: [confirmed],
        usage: { inputTokens: 1500, outputTokens: 300, estimatedCostUsd: 0.02 },
      };
    });

    const result = await runReviewPipeline(
      baseOptions(review, { triageModel: 'cheap-model' }) as any
    );

    expect(review).toHaveBeenCalledTimes(2);
    // Pass 1: triage model, full review input, no confirm brief.
    expect(calls[0].opts).toEqual({ model: 'cheap-model' });
    expect(calls[0].input.customInstructions).toBeUndefined();
    // Pass 2: main model (no override), candidates as input, confirm brief.
    expect(calls[1].opts).toBeUndefined();
    expect(calls[1].input.staticFindings.map((f: Finding) => f.id)).toEqual(['cand-a', 'cand-b']);
    expect(calls[1].input.customInstructions).toBe(TRIAGE_CONFIRM_BRIEF);
    // Triage-only candidate never reaches the report.
    expect(result.findings.map((f) => f.id)).toEqual(['cand-a-confirmed']);
    // Usage covers both passes.
    expect(result.stats?.inputTokens).toBe(2500);
    expect(result.stats?.outputTokens).toBe(500);
    expect(result.stats?.estimatedCostUsd).toBeCloseTo(0.021, 4);
  });

  it('skips triage when triageModel equals the main model or in dry-run', async () => {
    const review = vi.fn(async () => ({ findings: [] }));
    await runReviewPipeline(
      baseOptions(review, { model: 'same-model', triageModel: 'same-model' }) as any
    );
    expect(review).toHaveBeenCalledTimes(1);

    review.mockClear();
    await runReviewPipeline({
      ...(baseOptions(review, { triageModel: 'cheap-model' }) as any),
      dryRun: true,
    });
    expect(review).toHaveBeenCalledTimes(1);
  });
});
