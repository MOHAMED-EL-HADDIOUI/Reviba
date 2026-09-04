import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SemgrepAnalyzer } from '../../packages/analyzers/src/semgrep.js';
import { PROMPT_VERSION } from '../../packages/llm/src/prompts.js';
import { MockReviewClient } from '../../packages/llm/src/index.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const FIXTURES = path.join(REPO_ROOT, 'fixtures', 'vulnerable-app');

interface ExpectedFinding {
  file: string;
  ruleSuffix: string;
  line: number;
  /** False for documented rule gaps: reported but never failing. */
  required: boolean;
  note?: string;
}

// Labeled expectations for the committed fixtures. Measured 2026-09-04:
// 7/8 fire with built-in rules only (no registry configs → offline-safe).
const EXPECTED: ExpectedFinding[] = [
  { file: 'sample.py', ruleSuffix: 'python-sql-injection-fstring', line: 6, required: true },
  {
    file: 'sample.py',
    ruleSuffix: 'python-path-traversal-open',
    line: 13,
    required: false,
    note: 'KNOWN RULE GAP: pattern only matches inline os.path.join(...), not a joined variable',
  },
  { file: 'sample.ts', ruleSuffix: 'javascript-hardcoded-secret', line: 3, required: true },
  { file: 'sample.ts', ruleSuffix: 'javascript-async-foreach', line: 12, required: true },
  { file: 'sample.go', ruleSuffix: 'go-hardcoded-secret', line: 9, required: true },
  { file: 'sample.go', ruleSuffix: 'go-sql-injection-sprintf', line: 17, required: true },
  { file: 'Sample.java', ruleSuffix: 'java-sql-injection-concat', line: 14, required: true },
  { file: 'Sample.java', ruleSuffix: 'java-command-injection-runtime', line: 20, required: true },
];

function ruleSuffixOf(checkId: string | undefined): string {
  return (checkId || '').split('.').pop() || '';
}

describe('eval: static rules precision/recall on labeled fixtures', () => {
  let tempDir: string;
  // One shared analyzer run for all three checks: semgrep cold start
  // dominates runtime (~30s each), so we scan once in beforeAll.
  let scan: Awaited<ReturnType<SemgrepAnalyzer['analyze']>> | null = null;
  let semgrepAvailable = false;

  beforeEach(() => {
    // Empty workspace: no .reviba/rules, so only built-in rules apply.
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reviba-eval-'));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  async function fixtureScan(): Promise<NonNullable<typeof scan>> {
    if (!scan) {
      const analyzer = new SemgrepAnalyzer();
      semgrepAvailable = await analyzer.isAvailable();
      if (!semgrepAvailable) {
        return [];
      }
      const files = [...new Set(EXPECTED.map((e) => e.file)), 'clean.ts'].map((f) =>
        path.join(FIXTURES, f)
      );
      scan = await analyzer.analyze(files, { workspaceDir: tempDir });
    }
    return scan;
  }

  it('recalls all required labeled findings at the right lines', async () => {
    const findings = await fixtureScan();
    if (!semgrepAvailable) {
      console.log('[eval] semgrep unavailable, skipping recall check');
      return;
    }

    const missing: string[] = [];
    const knownGaps: string[] = [];
    for (const exp of EXPECTED) {
      const hit = findings.some(
        (f) =>
          f.file.replace(/\\/g, '/').endsWith(exp.file) &&
          ruleSuffixOf(f.rule_id) === exp.ruleSuffix &&
          Math.abs(f.line_start - exp.line) <= 1
      );
      if (!hit && exp.required) {
        missing.push(`${exp.file}:${exp.line} ${exp.ruleSuffix}`);
      }
      if (!hit && !exp.required) {
        knownGaps.push(`${exp.file}:${exp.line} ${exp.ruleSuffix} (${exp.note})`);
      }
    }
    if (knownGaps.length > 0) {
      console.log(`[eval] known rule gaps (non-failing):\n  - ${knownGaps.join('\n  - ')}`);
    }
    expect(missing).toEqual([]);
  }, 120000);

  it('reports zero findings on the clean control file (no false positives)', async () => {
    const findings = await fixtureScan();
    if (!semgrepAvailable) {
      console.log('[eval] semgrep unavailable, skipping clean-file check');
      return;
    }
    expect(findings.filter((f) => f.file.replace(/\\/g, '/').endsWith('clean.ts'))).toEqual([]);
  }, 120000);

  it('keeps total fixture findings bounded (rule-explosion guard)', async () => {
    const findings = await fixtureScan();
    if (!semgrepAvailable) {
      console.log('[eval] semgrep unavailable, skipping bound check');
      return;
    }
    const vulnFindings = findings.filter((f) => !f.file.replace(/\\/g, '/').endsWith('clean.ts'));
    // Measured 7 with built-ins only; bound allows small growth, not floods.
    expect(vulnFindings.length).toBeLessThanOrEqual(EXPECTED.length + 3);
  }, 120000);
});

describe('eval: prompt version plumbing', () => {
  it('exposes a versioned prompt recorded in mock usage', async () => {
    expect(typeof PROMPT_VERSION).toBe('string');
    expect(PROMPT_VERSION.length).toBeGreaterThan(0);
    const result = await new MockReviewClient().review({
      diffText: '',
      files: [],
      staticFindings: [],
      astContexts: [],
    });
    expect(result.usage?.promptVersion).toBe(PROMPT_VERSION);
  });
});

// Live model eval: spends real API budget. Run explicitly with a funded key:
//   REVIBA_EVAL_LIVE=1 pnpm vitest run tests/eval/eval.test.ts
// Assertions are deliberately lenient (model variance): known-vuln diffs
// must yield at least one security finding; clean diffs must yield zero
// critical findings.
const LIVE = process.env.REVIBA_EVAL_LIVE === '1';

describe.skipIf(!LIVE)('eval: live model quality (costs money)', () => {
  it('flags a known-vulnerable diff', async () => {
    const { UniversalReviewClient } = await import('../../packages/llm/src/index.js');
    const client = new UniversalReviewClient({});
    expect(client.isAvailable()).toBe(true);
    const result = await client.review({
      diffText: 'diff --git a/app.py b/app.py\n+++ b/app.py\n@@ -0,0 +1,3 @@\n+import sqlite3\n+query = f"SELECT * FROM users WHERE id = \'{uid}\'"\n+db.execute(query)',
      files: [],
      staticFindings: [],
      astContexts: [],
    });
    expect(result.findings.some((f) => f.category === 'security')).toBe(true);
  }, 180000);

  it('stays quiet on clean code', async () => {
    const { UniversalReviewClient } = await import('../../packages/llm/src/index.js');
    const client = new UniversalReviewClient({});
    const result = await client.review({
      diffText: 'diff --git a/add.py b/add.py\n+++ b/add.py\n@@ -0,0 +1,2 @@\n+def add(a, b):\n+    return a + b',
      files: [],
      staticFindings: [],
      astContexts: [],
    });
    expect(result.findings.filter((f) => f.severity === 'critical')).toEqual([]);
  }, 180000);
});
