import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { runReviewPipeline, DEFAULT_CONFIG } from '../packages/core/src/index.js';

describe('Review Pipeline End-to-End', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reviba-pipeline-test-'));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('runs full pipeline with diff, static analyzer, AST context, and LLM reasoning', async () => {
    const pyContent = `import sqlite3
def get_user(db, username):
    query = f"SELECT * FROM users WHERE name = '{username}'"
    return db.execute(query).fetchone()`;
    fs.writeFileSync(path.join(tempDir, 'app.py'), pyContent, 'utf-8');

    const rawDiff = `
diff --git a/app.py b/app.py
new file mode 100644
index 0000000..c42611a
--- /dev/null
+++ b/app.py
@@ -0,0 +1,4 @@
+import sqlite3
+def get_user(db, username):
+    query = f"SELECT * FROM users WHERE name = '{username}'"
+    return db.execute(query).fetchone()
`;

    const result = await runReviewPipeline({
      workspaceDir: tempDir,
      config: DEFAULT_CONFIG,
      diffOptions: {
        rawDiff
      },
      staticRunner: {
        run: async () => [
          {
            id: 'static-sqli-hash',
            file: 'app.py',
            line_start: 3,
            line_end: 4,
            severity: 'critical',
            category: 'security',
            title: 'SQL injection formatted string',
            explanation: 'Unsanitized parameter formatted into SQL string',
            confidence: 0.9,
            source: 'semgrep',
            rule_id: 'python.lang.security.audit.sqli',
            status: 'active'
          }
        ]
      },
      contextExtractor: {
        extract: () => [
          {
            file: 'app.py',
            name: 'get_user',
            kind: 'function',
            startLine: 2,
            endLine: 4,
            content: 'def get_user(db, username):\n    query = f"SELECT * FROM users WHERE name = \'{username}\'"\n    return db.execute(query).fetchone()'
          }
        ]
      },
      llmRunner: {
        review: async () => ({
          findings: [
            {
              id: 'static-sqli-hash',
              file: 'app.py',
              line_start: 3,
              line_end: 4,
              severity: 'critical',
              category: 'security',
              title: 'Critical SQL Injection Vulnerability',
              explanation: 'Direct f-string interpolation allows remote attackers to bypass authentication or extract arbitrary database records.',
              suggested_fix: 'query = "SELECT * FROM users WHERE name = ?"\nreturn db.execute(query, (username,)).fetchone()',
              confidence: 0.98,
              source: 'hybrid',
              rule_id: 'python.lang.security.audit.sqli',
              status: 'active'
            }
          ],
          summary: 'Critical SQL injection detected.'
        })
      }
    });

    expect(result.filesReviewed).toEqual(['app.py']);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0].severity).toBe('critical');
    expect(result.findings[0].source).toBe('hybrid');
    expect(result.findings[0].suggested_fix).toContain('db.execute(query, (username,))');
    expect(result.summary.critical).toBe(1);
  });

  it('merges overlapping-rule findings without cross-contamination or duplicate IDs', async () => {
    fs.writeFileSync(path.join(tempDir, 'app.py'), 'x = 1\n', 'utf-8');
    const rawDiff = `
diff --git a/app.py b/app.py
new file mode 100644
index 0000000..c42611a
--- /dev/null
+++ b/app.py
@@ -0,0 +1 @@
+x = 1
`;
    const staticA = {
      id: 'overlap-rule-a',
      file: 'app.py',
      line_start: 1,
      line_end: 1,
      severity: 'warning',
      category: 'security',
      title: 'Builtin rule hit',
      explanation: 'Builtin static finding',
      confidence: 0.9,
      source: 'semgrep',
      rule_id: 'builtin-rule',
      status: 'active'
    };
    const staticB = { ...staticA, id: 'overlap-rule-b', rule_id: 'registry-rule', title: 'Registry rule hit' };

    const result = await runReviewPipeline({
      workspaceDir: tempDir,
      config: { ...DEFAULT_CONFIG, cacheEnabled: false },
      diffOptions: { rawDiff },
      staticRunner: { run: async () => [staticA, staticB] },
      contextExtractor: { extract: () => [] },
      llmRunner: {
        review: async () => ({
          findings: [
            { ...staticA, source: 'hybrid', explanation: 'Enriched A' },
            { ...staticB, source: 'hybrid', explanation: 'Enriched B' }
          ]
        })
      }
    });

    const ids = result.findings.map((f) => f.id);
    // No duplicate IDs, no Frankenstein cross-references.
    expect(new Set(ids).size).toBe(ids.length);
    expect(result.findings).toHaveLength(2);
    for (const f of result.findings) {
      expect(f.explanation).not.toContain('hybrid rule');
    }
  });

  it('skips diff paths escaping the workspace root', async () => {
    fs.writeFileSync(path.join(tempDir, 'ok.py'), 'x = 1\n', 'utf-8');
    const rawDiff = `diff --git a/ok.py b/ok.py
new file mode 100644
index 0000000..c42611a
--- /dev/null
+++ b/ok.py
@@ -0,0 +1 @@
+x = 1
diff --git a/../../evil.txt b/../../evil.txt
new file mode 100644
index 0000000..c42611a
--- /dev/null
+++ b/../../evil.txt
@@ -0,0 +1 @@
+pwned
`;
    const seenFiles: string[][] = [];
    const result = await runReviewPipeline({
      workspaceDir: tempDir,
      config: { ...DEFAULT_CONFIG, cacheEnabled: false },
      diffOptions: { rawDiff },
      staticRunner: {
        run: async (files) => {
          seenFiles.push(files);
          return [];
        },
      },
      contextExtractor: { extract: () => [] },
      llmRunner: { review: async () => ({ findings: [] }) },
    });

    expect(result.filesReviewed).toEqual(['ok.py']);
    expect(seenFiles.flat()).not.toContain(expect.stringContaining('..'));
    expect(result.truncationNotice || '').toContain('escaping the workspace');
  });
});
