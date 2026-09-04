import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as path from 'node:path';
import * as fs from 'node:fs';
import * as os from 'node:os';
import {
  runReviewPipeline,
  DEFAULT_CONFIG,
  StateStore
} from '../packages/core/src/index.js';
import { AnalyzerRegistry, ASTContextExtractor } from '../packages/analyzers/src/index.js';
import { MockReviewClient } from '../packages/llm/src/index.js';

describe('End-to-End Real Integration Test with Semgrep', () => {
  const workspaceDir = path.resolve(__dirname, '..');
  const registry = new AnalyzerRegistry();
  const contextExtractor = new ASTContextExtractor();
  const mockLLM = new MockReviewClient();
  let tempStateDir: string;

  beforeEach(() => {
    tempStateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reviba-int-state-'));
  });

  afterEach(() => {
    fs.rmSync(tempStateDir, { recursive: true, force: true });
  });

  it('runs real Semgrep analysis on fixtures and cross-references findings', async () => {
    // Diffs modeled as "new file" additions so every line is a changed line
    const rawDiff = `diff --git a/fixtures/vulnerable-app/sample.py b/fixtures/vulnerable-app/sample.py
new file mode 100644
--- /dev/null
+++ b/fixtures/vulnerable-app/sample.py
@@ -0,0 +1,16 @@
+import sqlite3
+import os
+
+def fetch_user_record(db_conn, user_id):
+    # Bug: SQL injection via format string
+    query = f"SELECT * FROM users WHERE id = '{user_id}'"
+    cursor = db_conn.cursor()
+    cursor.execute(query)
+    return cursor.fetchone()
+
+def read_user_file(base_dir, filename):
+    # Bug: Path traversal vulnerability
+    full_path = os.path.join(base_dir, filename)
+    with open(full_path, 'r') as f:
+        return f.read()
+
diff --git a/fixtures/vulnerable-app/sample.ts b/fixtures/vulnerable-app/sample.ts
new file mode 100644
--- /dev/null
+++ b/fixtures/vulnerable-app/sample.ts
@@ -0,0 +1,16 @@
+export function verifyCredentials(password: string): boolean {
+  // Security flaw: Hardcoded secret and timing attack
+  const HARDCODED_ADMIN_TOKEN = 'secret_admin_token_9999';
+  if (password === HARDCODED_ADMIN_TOKEN) {
+    return true;
+  }
+  return false;
+}
+
+export async function processBatchItems(items: string[]): Promise<void> {
+  // Bug: forEach with async callback leaves promises floating and unhandled
+  items.forEach(async (item) => {
+    await fetch(\`https://api.example.com/item/\${item}\`);
+  });
+}
+
diff --git a/fixtures/vulnerable-app/sample.go b/fixtures/vulnerable-app/sample.go
new file mode 100644
--- /dev/null
+++ b/fixtures/vulnerable-app/sample.go
@@ -0,0 +1,25 @@
+package main
+
+import (
+	"database/sql"
+	"fmt"
+	"log"
+)
+
+const HardcodedAdminToken = "secret_admin_token_go_9999"
+
+type UserService struct {
+	db *sql.DB
+}
+
+func (s *UserService) GetUserByID(userID string) (*sql.Row, error) {
+	// Vulnerability: SQL injection via fmt.Sprintf
+	query := fmt.Sprintf("SELECT id, name, email FROM users WHERE id = '%s'", userID)
+	row := s.db.QueryRow(query)
+	return row, nil
+}
+
+func main() {
+	log.Println("Reviba Go Test Fixture")
+}
+
diff --git a/fixtures/vulnerable-app/Sample.java b/fixtures/vulnerable-app/Sample.java
new file mode 100644
--- /dev/null
+++ b/fixtures/vulnerable-app/Sample.java
@@ -0,0 +1,22 @@
+package com.reviba.example;
+
+import java.sql.Connection;
+import java.sql.ResultSet;
+import java.sql.Statement;
+import java.io.IOException;
+
+public class Sample {
+    private Connection db;
+
+    public ResultSet findUser(String username) throws Exception {
+        // Vulnerability: SQL Injection via Statement concatenation
+        Statement stmt = db.createStatement();
+        String query = "SELECT * FROM accounts WHERE username = '" + username + "'";
+        return stmt.executeQuery(query);
+    }
+
+    public void runMaintenanceScript(String scriptName) throws IOException {
+        // Vulnerability: Command Injection via Runtime.getRuntime().exec
+        Runtime.getRuntime().exec("sh " + scriptName);
+    }
+}
`;

    const isolatedStateStore = new StateStore(tempStateDir);

    const result = await runReviewPipeline({
      workspaceDir,
      stateStore: isolatedStateStore,
      config: {
        ...DEFAULT_CONFIG,
        cacheEnabled: false,
        minSeverity: 'suggestion',
        confidenceThreshold: 0.5
      },
      diffOptions: {
        rawDiff
      },
      staticRunner: {
        run: async (files, dir, filters, cfg) => {
          return registry.runAll(files, { workspaceDir: dir, fileLineFilters: filters }, cfg);
        }
      },
      contextExtractor: {
        extract: (filePath, dir, ranges) => {
          return contextExtractor.extractContext(filePath, dir, ranges);
        }
      },
      llmRunner: {
        review: async (input) => {
          return mockLLM.review(input);
        }
      }
    });

    expect(result.filesReviewed.length).toBeGreaterThanOrEqual(4);
    expect(result.findings.length).toBeGreaterThanOrEqual(4);

    // Verify security findings exist
    const categories = result.findings.map((f) => f.category);
    expect(categories).toContain('security');

    // Check multi-language coverage
    const files = result.findings.map((f) => f.file.replace(/\\/g, '/'));
    const hasPython = files.some((f) => f.includes('sample.py'));
    const hasTS = files.some((f) => f.includes('sample.ts'));
    const hasGo = files.some((f) => f.includes('sample.go'));
    const hasJava = files.some((f) => f.includes('Sample.java'));

    expect(hasPython).toBe(true);
    expect(hasTS).toBe(true);
    expect(hasGo).toBe(true);
    expect(hasJava).toBe(true);

    // Verify ungroundedDiscardedCount is 0 (mock reviews should match grounding)
    expect(result.ungroundedDiscardedCount).toBe(0);
  }, 30000);
});
