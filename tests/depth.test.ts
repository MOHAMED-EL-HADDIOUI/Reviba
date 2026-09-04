import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import {
  runReviewPipeline,
  DEFAULT_CONFIG,
  DEEP_CROSS_FILE_BRIEF,
} from '../packages/core/src/index.js';
import type { Finding } from '../packages/core/src/index.js';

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

function staticFinding(): Finding {
  return {
    id: 'static-1',
    file: 'app.py',
    line_start: 2,
    line_end: 2,
    severity: 'warning',
    category: 'bug',
    title: 'Static finding',
    explanation: 'Found by static analysis',
    confidence: 0.9,
    source: 'semgrep',
    status: 'active',
  };
}

function llmFinding(id: string, title: string, line = 2, category: 'bug' | 'performance' = 'bug'): Finding {
  return {
    id,
    file: 'app.py',
    line_start: line,
    line_end: line,
    severity: 'warning',
    category,
    title,
    explanation: 'Found by LLM',
    confidence: 0.9,
    source: 'claude',
    status: 'active',
  };
}

describe('Review depth tiers', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reviba-depth-test-'));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  function baseOptions(llmReview: (...args: any[]) => Promise<any>) {
    // The ground-truth verifier drops LLM findings that cite files missing
    // from disk, so the reviewed file must physically exist.
    fs.writeFileSync(path.join(tempDir, 'app.py'), 'import sqlite3\nquery = "SELECT 1"\n', 'utf-8');
    return {
      workspaceDir: tempDir,
      config: { ...DEFAULT_CONFIG, cacheEnabled: false },
      diffOptions: { rawDiff: RAW_DIFF },
      staticRunner: { run: async () => [staticFinding()] },
      contextExtractor: { extract: () => [] },
      llmRunner: { review: llmReview },
    };
  }

  it('quick depth never calls the LLM and still reports static findings', async () => {
    const review = vi.fn(async () => ({ findings: [llmFinding('llm-1', 'LLM finding')] }));
    const result = await runReviewPipeline({
      ...baseOptions(review),
      config: { ...DEFAULT_CONFIG, cacheEnabled: false, depth: 'quick' },
    } as any);

    expect(review).not.toHaveBeenCalled();
    expect(result.findings.map((f) => f.id)).toContain('static-1');
  });

  it('deep depth runs a second pass with the cross-file brief and merges usage', async () => {
    const calls: any[] = [];
    const review = vi.fn(async (input: any) => {
      calls.push(input);
      if (input.customInstructions) {
        // Distinct line+category so the deep finding survives the
        // same-location merge as its own entry.
        return {
          findings: [llmFinding('deep-1', 'Cross-file breakage', 3, 'performance')],
          usage: { inputTokens: 100, outputTokens: 50, estimatedCostUsd: 0.001 },
        };
      }
      return {
        findings: [llmFinding('std-1', 'Standard finding')],
        usage: { inputTokens: 200, outputTokens: 100, estimatedCostUsd: 0.002 },
      };
    });
    const result = await runReviewPipeline({
      ...baseOptions(review),
      config: { ...DEFAULT_CONFIG, cacheEnabled: false, depth: 'deep' },
    } as any);

    expect(review).toHaveBeenCalledTimes(2);
    expect(calls[1].customInstructions).toContain('CROSS-FILE IMPACT ONLY');
    expect(calls[1].customInstructions).toBe(DEEP_CROSS_FILE_BRIEF);
    const ids = result.findings.map((f) => f.id);
    expect(ids).toContain('std-1');
    expect(ids).toContain('deep-1');
    expect(result.stats?.inputTokens).toBe(300);
    expect(result.stats?.outputTokens).toBe(150);
  });

  it('deep + dry-run runs a single pass and notes the fallback', async () => {
    const review = vi.fn(async () => ({ findings: [llmFinding('std-1', 'Standard finding')] }));
    const result = await runReviewPipeline({
      ...baseOptions(review),
      dryRun: true,
      config: { ...DEFAULT_CONFIG, cacheEnabled: false, depth: 'deep' },
    } as any);

    expect(review).toHaveBeenCalledTimes(1);
    expect(result.truncationNotice || '').toContain('Deep review needs a live LLM');
  });

  it('--max-cost skips the deep pass once spend reaches the cap', async () => {
    const review = vi.fn(async () => ({
      findings: [llmFinding('std-1', 'Standard finding')],
      usage: { inputTokens: 1000, outputTokens: 500, estimatedCostUsd: 0.05 },
    }));
    const result = await runReviewPipeline({
      ...baseOptions(review),
      config: { ...DEFAULT_CONFIG, cacheEnabled: false, depth: 'deep', maxCostUsd: 0.01 },
    } as any);

    expect(review).toHaveBeenCalledTimes(1);
    expect(result.truncationNotice || '').toContain('Skipping deep pass');
    // Static finding survives merged under the LLM finding's id (merge
    // behavior: same location/category collapse into one hybrid entry).
    expect(result.findings.map((f) => f.id)).toEqual(['std-1']);
    expect(result.findings[0].source).toBe('hybrid');
  });
});
