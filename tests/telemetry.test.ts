import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { TelemetryClient } from '../packages/core/src/telemetry.js';
import type { ReviewResult } from '../packages/core/src/types.js';

describe('TelemetryClient', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reviba-telem-test-'));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
    delete process.env.REVIBA_TELEMETRY;
  });

  it('is disabled by default', async () => {
    const client = new TelemetryClient(tempDir);
    expect(client.isEnabled()).toBe(false);

    const mockResult: ReviewResult = {
      filesReviewed: ['src/app.ts'],
      findings: [],
      summary: { critical: 0, warning: 0, suggestion: 0, byCategory: {} },
      dismissedCount: 0
    };

    const payload = await client.trackReview(mockResult, 120, false);
    expect(payload).toBeNull();

    const logFile = path.join(tempDir, '.reviba', 'telemetry.log');
    expect(fs.existsSync(logFile)).toBe(false);
  });

  it('collects only anonymous operational metrics when explicitly enabled', async () => {
    const client = new TelemetryClient(tempDir, { telemetry: true } as any);
    expect(client.isEnabled()).toBe(true);

    const mockResult: ReviewResult = {
      filesReviewed: ['src/super-secret-business-logic.ts'],
      findings: [
        {
          id: 'test-finding',
          file: 'src/super-secret-business-logic.ts',
          line_start: 10,
          line_end: 10,
          severity: 'critical',
          category: 'security',
          title: 'Vulnerability',
          explanation: 'Secret code explanation',
          code_snippet: 'const super_secret_token = 12345;',
          confidence: 0.99,
          source: 'semgrep',
          status: 'active'
        }
      ],
      summary: {
        critical: 1,
        warning: 0,
        suggestion: 0,
        byCategory: { security: 1 }
      },
      dismissedCount: 0,
      stats: {
        executionTimeMs: 1500,
        inputTokens: 300,
        outputTokens: 100,
        totalTokens: 400,
        estimatedCostUsd: 0.002,
        cacheHits: 2,
        cacheMisses: 1,
        redactedSecretsCount: 1
      }
    };

    const payload = await client.trackReview(mockResult, 1500, false);
    expect(payload).not.toBeNull();
    expect(payload?.findingsCount).toBe(1);
    expect(payload?.filesReviewedCount).toBe(1);
    expect(payload?.findingsBySeverity.critical).toBe(1);
    expect(payload?.redactedSecretsCount).toBe(1);

    // CRITICAL: Ensure NO proprietary code, file paths, or snippets leaked into telemetry
    const serialized = JSON.stringify(payload);
    expect(serialized).not.toContain('super-secret-business-logic');
    expect(serialized).not.toContain('super_secret_token');
    expect(serialized).not.toContain('Secret code explanation');

    // Check local audit log was written
    const logFile = path.join(tempDir, '.reviba', 'telemetry.log');
    expect(fs.existsSync(logFile)).toBe(true);
    const logContent = fs.readFileSync(logFile, 'utf-8');
    expect(logContent).toContain('"findingsCount":1');
  });
});
