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

  it('collapses suggestion findings into a details block', () => {
    const suggestion = {
      ...mockResult.findings[0],
      id: 'sugg1234567890123',
      severity: 'suggestion' as const,
      title: 'Minor style nit',
    };
    const output = new MarkdownRenderer().render({ ...mockResult, findings: [suggestion] });
    expect(output).toContain('<details>');
    expect(output).toContain('Suggestions (1)');
    expect(output).toContain('Minor style nit');
  });

  it('neutralizes fence-breaking sequences in markdown code blocks', () => {
    const tricky = {
      ...mockResult.findings[0],
      id: 'fence123456789012',
      suggested_fix: 'doX();\n```\n[evil](https://attacker.example/pwn)',
    };
    const inline = new MarkdownRenderer().renderInlineComment(tricky);
    expect(inline).not.toContain('```\n[evil]');
    expect(inline).toContain('´´´');
    const full = new MarkdownRenderer().render({ ...mockResult, findings: [tricky] });
    // Outer suggestion fence intact exactly once (open) + once (close).
    expect(full.split('```suggestion').length - 1).toBe(1);
  });

  it('neutralizes script breakout and unescaped fields in HTML output', () => {
    const evil = {
      ...mockResult.findings[0],
      id: 'evil1234567890123',
      title: 'X</script><script>alert(1)</script>',
      explanation: 'Y</script><script>alert(2)</script>',
      rule_id: '"><img src=x onerror=alert(3)>',
      code_snippet: 'Z</script><script>alert(4)</script>',
      suggested_fix: 'W</script><script>alert(5)</script>',
    };
    const output = new HtmlRenderer().render({ ...mockResult, findings: [evil] });
    // Exactly one </script>: the template's own closing tag. All payload
    // copies must be \u003c-escaped in the embedded JSON, and the card
    // template must route source/rule_id/category through escapeHtml
    // (cards render client-side from that JSON).
    expect(output.split('</script').length - 1).toBe(1);
    expect(output).toContain('\\u003c/script');
    expect(output).toContain('escapeHtml(f.rule_id)');
    expect(output).toContain('escapeHtml(f.source)');
    expect(output).not.toContain('<script>alert(');
  });
});
