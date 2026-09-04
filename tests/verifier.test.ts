import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import {
  verifyFindingGrounding,
  filterGroundedFindings,
  type Finding,
  type FileDiff
} from '../packages/core/src/index.js';

describe('Anti-Hallucination Ground Truth Verifier', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reviba-verifier-test-'));
    const testFile = path.join(tempDir, 'service.ts');
    fs.writeFileSync(
      testFile,
      `
import { db } from './db';

export function getUser(userId: string) {
  const query = "SELECT * FROM users WHERE id = " + userId;
  return db.query(query);
}
`.trim(),
      'utf-8'
    );
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const sampleDiff: FileDiff[] = [
    {
      to: 'service.ts',
      from: 'service.ts',
      hunks: [],
      changedLineRanges: [{ start: 3, end: 6 }]
    }
  ];

  it('accepts grounded finding with accurate line numbers and real code snippet', () => {
    const finding: Finding = {
      id: 'valid-1',
      file: 'service.ts',
      line_start: 4,
      line_end: 5,
      severity: 'critical',
      category: 'security',
      title: 'SQL Injection',
      explanation: 'Concatenating userId',
      confidence: 0.95,
      source: 'claude',
      code_snippet: 'const query = "SELECT * FROM users WHERE id = " + userId;',
      status: 'active'
    };

    const result = verifyFindingGrounding(finding, tempDir, sampleDiff);
    expect(result.valid).toBe(true);
  });

  it('discards hallucinated finding targeting nonexistent file', () => {
    const finding: Finding = {
      id: 'fake-file',
      file: 'nonexistent.ts',
      line_start: 1,
      line_end: 2,
      severity: 'critical',
      category: 'bug',
      title: 'Fake bug',
      explanation: 'Fake',
      confidence: 0.9,
      source: 'claude',
      status: 'active'
    };

    const result = verifyFindingGrounding(finding, tempDir, sampleDiff);
    expect(result.valid).toBe(false);
    expect(result.reason).toContain('does not exist on disk');
  });

  it('discards hallucinated finding with out-of-bounds line numbers', () => {
    const finding: Finding = {
      id: 'bad-lines',
      file: 'service.ts',
      line_start: 999,
      line_end: 1005,
      severity: 'critical',
      category: 'bug',
      title: 'Out of bounds bug',
      explanation: 'Fake',
      confidence: 0.9,
      source: 'claude',
      status: 'active'
    };

    const result = verifyFindingGrounding(finding, tempDir, sampleDiff);
    expect(result.valid).toBe(false);
    expect(result.reason).toContain('out of file bounds');
  });

  it('discards finding citing lines untouched by diff', () => {
    const diffOnlyLine1: FileDiff[] = [
      {
        to: 'service.ts',
        from: 'service.ts',
        hunks: [],
        changedLineRanges: [{ start: 1, end: 1 }] // Only import changed
      }
    ];

    const finding: Finding = {
      id: 'outside-diff',
      file: 'service.ts',
      line_start: 5,
      line_end: 6,
      severity: 'warning',
      category: 'bug',
      title: 'Untouched bug',
      explanation: 'Line was not changed in this PR',
      confidence: 0.9,
      source: 'claude',
      status: 'active'
    };

    const result = verifyFindingGrounding(finding, tempDir, diffOnlyLine1);
    expect(result.valid).toBe(false);
    expect(result.reason).toContain('fall outside the modified diff hunks');
  });

  it('discards finding where quoted code snippet was fabricated', () => {
    const finding: Finding = {
      id: 'hallucinated-snippet',
      file: 'service.ts',
      line_start: 4,
      line_end: 5,
      severity: 'critical',
      category: 'security',
      title: 'Fabricated code',
      explanation: 'The LLM invented code that does not exist',
      confidence: 0.9,
      source: 'claude',
      code_snippet: 'eval(userInput.untrustedCommand());',
      status: 'active'
    };

    const result = verifyFindingGrounding(finding, tempDir, sampleDiff);
    expect(result.valid).toBe(false);
    expect(result.reason).toContain('does not match actual file contents');
  });

  it('filters list of findings and returns ungrounded count', () => {
    const goodFinding: Finding = {
      id: 'good-1',
      file: 'service.ts',
      line_start: 4,
      line_end: 4,
      severity: 'critical',
      category: 'security',
      title: 'Real SQLi',
      explanation: 'Real',
      confidence: 0.95,
      source: 'claude',
      code_snippet: 'const query = "SELECT * FROM users WHERE id = " + userId;',
      status: 'active'
    };

    const badFinding: Finding = {
      id: 'bad-1',
      file: 'service.ts',
      line_start: 50,
      line_end: 60,
      severity: 'warning',
      category: 'bug',
      title: 'Hallucination',
      explanation: 'Fake',
      confidence: 0.8,
      source: 'claude',
      status: 'active'
    };

    const { verified, ungroundedDiscarded } = filterGroundedFindings(
      [goodFinding, badFinding],
      tempDir,
      sampleDiff
    );

    expect(verified).toHaveLength(1);
    expect(verified[0].id).toBe('good-1');
    expect(ungroundedDiscarded).toHaveLength(1);
    expect(ungroundedDiscarded[0].finding.id).toBe('bad-1');
  });
});
