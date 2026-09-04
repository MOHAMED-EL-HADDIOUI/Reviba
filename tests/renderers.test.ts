import { describe, it, expect } from 'vitest';
import type { ReviewResult } from '../packages/core/src/index.js';
import {
  TerminalRenderer,
  MarkdownRenderer,
  SarifRenderer,
  HtmlRenderer
} from '../packages/report/src/index.js';

const mockResult: ReviewResult = {
  timestamp: '2026-09-03T20:00:00.000Z',
  filesReviewed: ['src/db.ts'],
  dismissedCount: 1,
  findings: [
    {
      id: 'abc1234567890123',
      file: 'src/db.ts',
      line_start: 15,
      line_end: 18,
      severity: 'critical',
      category: 'security',
      title: 'SQL Injection in Query Builder',
      explanation: 'User input concatenated directly without parameterization.',
      suggested_fix: 'db.query("SELECT * FROM users WHERE id = $1", [id]);',
      confidence: 0.98,
      source: 'hybrid',
      rule_id: 'sql-injection-rule',
      code_snippet: 'db.query(`SELECT * FROM users WHERE id = ${id}`);',
      status: 'active'
    }
  ],
  summary: {
    critical: 1,
    warning: 0,
    suggestion: 0,
    byCategory: {
      bug: 0,
      security: 1,
      performance: 0,
      style: 0,
      maintainability: 0
    }
  }
};

describe('Report Renderers', () => {
  it('renders terminal output with severity and code snippet', () => {
    const output = new TerminalRenderer().render(mockResult);
    expect(output).toContain('Reviba AI Code Review');
    expect(output).toContain('SQL Injection in Query Builder');
    expect(output).toContain('CRITICAL');
  });

  it('renders markdown with table and suggestion diff', () => {
    const output = new MarkdownRenderer().render(mockResult);
    expect(output).toContain('## ⚡ Reviba AI Code Review');
    expect(output).toContain('🔴 **Critical**');
    expect(output).toContain('```suggestion');
    expect(output).toContain('db.query("SELECT * FROM users WHERE id = $1", [id]);');
  });

  it('renders valid OASIS SARIF v2.1.0', () => {
    const output = new SarifRenderer().render(mockResult);
    const parsed = JSON.parse(output);
    expect(parsed.version).toBe('2.1.0');
    expect(parsed.runs).toHaveLength(1);
    expect(parsed.runs[0].tool.driver.name).toBe('Reviba');
    expect(parsed.runs[0].results).toHaveLength(1);
    expect(parsed.runs[0].results[0].level).toBe('error');
    expect(parsed.runs[0].results[0].locations[0].physicalLocation.artifactLocation.uri).toBe('src/db.ts');
  });

  it('renders standalone interactive HTML report', () => {
    const output = new HtmlRenderer().render(mockResult);
    expect(output).toContain('<!DOCTYPE html>');
    expect(output).toContain('Reviba AI Code Review Report');
    expect(output).toContain('SQL Injection in Query Builder');
  });

  it('renders side-by-side before/after diff when snippet and fix exist', () => {
    const output = new HtmlRenderer().render(mockResult);
    expect(output).toContain('diff-grid');
    expect(output).toContain('renderCodeComparison');
    expect(output).toContain('Before');
    expect(output).toContain('After');
  });
});
