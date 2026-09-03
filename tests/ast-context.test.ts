import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { ASTContextExtractor } from '../packages/analyzers/src/ast-context.js';

describe('ASTContextExtractor', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reviba-ast-test-'));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('extracts enclosing function for TypeScript files', () => {
    const tsCode = `
import { db } from './db';

export function calculateDiscount(price: number, role: string): number {
  if (role === 'admin') {
    return price * 0.5;
  }
  return price * 0.9;
}
`;
    const filePath = path.join(tempDir, 'discount.ts');
    fs.writeFileSync(filePath, tsCode, 'utf-8');

    const extractor = new ASTContextExtractor();
    const contexts = extractor.extractContext('discount.ts', tempDir, [{ start: 6, end: 6 }]);

    expect(contexts).toHaveLength(1);
    expect(contexts[0].name).toBe('calculateDiscount');
    expect(contexts[0].kind).toBe('function');
    expect(contexts[0].content).toContain('export function calculateDiscount');
  });

  it('extracts enclosing def for Python files', () => {
    const pyCode = `
import os

def authenticate_user(username, password):
    if not username:
        return False
    return check_hash(password)
`;
    const filePath = path.join(tempDir, 'auth.py');
    fs.writeFileSync(filePath, pyCode, 'utf-8');

    const extractor = new ASTContextExtractor();
    const contexts = extractor.extractContext('auth.py', tempDir, [{ start: 6, end: 6 }]);

    expect(contexts).toHaveLength(1);
    expect(contexts[0].name).toBe('authenticate_user');
    expect(contexts[0].kind).toBe('function');
    expect(contexts[0].content).toContain('def authenticate_user');
  });
});
