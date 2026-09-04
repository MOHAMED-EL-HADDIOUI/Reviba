import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { runReviewPipeline, DEFAULT_CONFIG } from '../packages/core/src/index.js';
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
    id: 'static-cache-1',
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

describe('hunk cache keys on the resolved model (HIGH-1 regression)', () => {
  let tempDir: string;
  const savedModel = process.env.MODEL;
  const savedRevibaModel = process.env.REVIBA_MODEL;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reviba-model-cache-'));
    fs.writeFileSync(path.join(tempDir, 'app.py'), 'import sqlite3\nquery = "SELECT 1"\n', 'utf-8');
    delete process.env.MODEL;
    delete process.env.REVIBA_MODEL;
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
    if (savedModel === undefined) delete process.env.MODEL;
    else process.env.MODEL = savedModel;
    if (savedRevibaModel === undefined) delete process.env.REVIBA_MODEL;
    else process.env.REVIBA_MODEL = savedRevibaModel;
  });

  async function runOnce() {
    const review = vi.fn(async () => ({
      findings: [
        {
          ...staticFinding(),
          id: 'llm-cache-1',
          title: 'LLM finding',
          source: 'claude',
        },
      ],
    }));
    const result = await runReviewPipeline({
      workspaceDir: tempDir,
      config: { ...DEFAULT_CONFIG, cacheEnabled: true },
      diffOptions: { rawDiff: RAW_DIFF },
      staticRunner: { run: async () => [staticFinding()] },
      contextExtractor: { extract: () => [] },
      llmRunner: { review },
    } as any);
    return { result, review };
  }

  it('misses on first run, hits on repeat, misses again after MODEL switch', async () => {
    process.env.MODEL = 'model-a';
    const first = await runOnce();
    expect(first.result.stats?.cacheMisses).toBe(1);
    expect(first.result.stats?.cacheHits).toBe(0);
    expect(first.review).toHaveBeenCalledTimes(1);

    const second = await runOnce();
    expect(second.result.stats?.cacheHits).toBe(1);
    expect(second.review).not.toHaveBeenCalled();

    process.env.MODEL = 'model-b';
    const third = await runOnce();
    expect(third.result.stats?.cacheMisses).toBe(1);
    expect(third.result.stats?.cacheHits).toBe(0);
    expect(third.review).toHaveBeenCalledTimes(1);
  });
});
