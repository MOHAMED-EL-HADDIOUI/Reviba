import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { runReviewPipeline, DEFAULT_CONFIG, type ReviewPhase } from '../packages/core/src/index.js';
import { createPhaseSpinner } from '../packages/cli/src/progress.js';

describe('pipeline onPhase hook', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reviba-phase-test-'));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('emits phases in order around an empty review', async () => {
    const seen: ReviewPhase[] = [];
    await runReviewPipeline({
      workspaceDir: tempDir,
      config: { ...DEFAULT_CONFIG, cacheEnabled: false },
      diffOptions: { rawDiff: '\n' },
      onPhase: (p) => seen.push(p),
    });

    expect(seen[0]).toBe('diff');
    expect(seen[seen.length - 1]).toBe('done');
  });

  it('emits the full sequence for a review with findings', async () => {
    fs.writeFileSync(path.join(tempDir, 'a.txt'), 'hello\n', 'utf-8');
    const rawDiff = `diff --git a/a.txt b/a.txt
new file mode 100644
index 0000000..1111111
--- /dev/null
+++ b/a.txt
@@ -0,0 +1 @@
+hello
`;
    const seen: ReviewPhase[] = [];
    await runReviewPipeline({
      workspaceDir: tempDir,
      config: { ...DEFAULT_CONFIG, cacheEnabled: false },
      diffOptions: { rawDiff },
      staticRunner: { run: async () => [] },
      contextExtractor: { extract: () => [] },
      llmRunner: { review: async () => ({ findings: [] }) },
      onPhase: (p) => seen.push(p),
    });

    for (const phase of ['diff', 'static', 'context', 'llm', 'verify', 'done'] as const) {
      expect(seen).toContain(phase);
    }
    expect(seen.indexOf('diff')).toBeLessThan(seen.indexOf('static'));
    expect(seen.indexOf('static')).toBeLessThan(seen.indexOf('llm'));
    expect(seen.indexOf('llm')).toBeLessThan(seen.indexOf('verify'));
    expect(seen.indexOf('verify')).toBeLessThan(seen.indexOf('done'));
  });

  it('survives a throwing hook', async () => {
    await expect(
      runReviewPipeline({
        workspaceDir: tempDir,
        config: { ...DEFAULT_CONFIG, cacheEnabled: false },
      diffOptions: { rawDiff: '\n' },
      onPhase: () => {
        throw new Error('hook exploded');
      },
      })
    ).resolves.toBeDefined();
  });
});

describe('createPhaseSpinner', () => {
  it('is inert when disabled and stoppable when enabled', () => {
    const quiet = createPhaseSpinner(false);
    expect(() => {
      quiet.phase('llm');
      quiet.stop();
    }).not.toThrow();

    vi.useFakeTimers();
    try {
      const spinner = createPhaseSpinner(true);
      const write = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
      try {
        spinner.phase('llm');
        vi.advanceTimersByTime(200);
        expect(write).toHaveBeenCalled();
        spinner.stop();
      } finally {
        write.mockRestore();
      }
    } finally {
      vi.useRealTimers();
    }
  });
});
