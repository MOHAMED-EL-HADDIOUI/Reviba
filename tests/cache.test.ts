import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { ResponseCache } from '../packages/core/src/cache.js';
import type { Finding } from '../packages/core/src/types.js';

describe('ResponseCache', () => {
  let tempDir: string;
  let cache: ResponseCache;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reviba-cache-test-'));
    cache = new ResponseCache(tempDir);
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('computes deterministic cache keys', () => {
    const key1 = cache.computeKey('src/app.ts', 'const a = 1;', '+const a = 1;', 'claude-3-7-sonnet');
    const key2 = cache.computeKey('src/app.ts', 'const a = 1;', '+const a = 1;', 'claude-3-7-sonnet');
    const key3 = cache.computeKey('src/app.ts', 'const a = 2;', '+const a = 2;', 'claude-3-7-sonnet');

    expect(key1).toBe(key2);
    expect(key1).not.toBe(key3);
  });

  it('stores and retrieves cache entries', () => {
    const key = cache.computeKey('src/auth.ts', 'let x = 1;', '+let x = 1;');
    const findings: Finding[] = [
      {
        id: 'finding-1',
        file: 'src/auth.ts',
        line_start: 1,
        line_end: 1,
        severity: 'warning',
        category: 'bug',
        title: 'Unused variable',
        explanation: 'Variable x is never used.',
        confidence: 0.9,
        source: 'claude',
        status: 'active'
      }
    ];

    expect(cache.get(key)).toBeNull();

    cache.set(key, findings, 'Review summary for auth.ts');
    const entry = cache.get(key);

    expect(entry).not.toBeNull();
    expect(entry?.findings).toHaveLength(1);
    expect(entry?.findings[0].id).toBe('finding-1');
    expect(entry?.summary).toBe('Review summary for auth.ts');
  });

  it('sanitizes secrets before saving to cache', () => {
    const key = cache.computeKey('src/secret.ts', 'const x = 1;', '+const x = 1;');
    const findings: Finding[] = [
      {
        id: 'finding-sec',
        file: 'src/secret.ts',
        line_start: 5,
        line_end: 5,
        severity: 'critical',
        category: 'security',
        title: 'Hardcoded Token',
        explanation: 'Found token ghp_1234567890abcdefghijklmnopqrstuvwxyz12 hardcoded.',
        code_snippet: 'const token = "ghp_1234567890abcdefghijklmnopqrstuvwxyz12";',
        suggested_fix: 'const token = process.env.GITHUB_TOKEN;',
        confidence: 0.98,
        source: 'claude',
        status: 'active'
      }
    ];

    cache.set(key, findings);
    const retrieved = cache.get(key);

    expect(retrieved?.findings[0].explanation).toContain('[REDACTED_GITHUB_TOKEN]');
    expect(retrieved?.findings[0].explanation).not.toContain('ghp_1234567890');
    expect(retrieved?.findings[0].code_snippet).toContain('[REDACTED_GITHUB_TOKEN]');
  });

  it('clears cache entries', () => {
    const key = cache.computeKey('a.ts', 'a', '+a');
    cache.set(key, []);
    expect(cache.get(key)).not.toBeNull();

    const cleared = cache.clear();
    expect(cleared).toBe(1);
    expect(cache.get(key)).toBeNull();
  });
});
