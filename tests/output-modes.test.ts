import { describe, it, expect } from 'vitest';
import { TerminalRenderer } from '../packages/report/src/terminal.js';
import type { ReviewResult } from '../packages/core/src/types.js';

describe('TerminalRenderer Output Modes', () => {
  const sampleResult: ReviewResult = {
    filesReviewed: ['src/index.ts'],
    findings: [
      {
        id: 'finding-abc',
        file: 'src/index.ts',
        line_start: 15,
        line_end: 15,
        severity: 'critical',
        category: 'security',
        title: 'SQL Injection Vulnerability',
        explanation: 'Concatenation detected in query',
        confidence: 0.95,
        source: 'semgrep',
        rule_id: 'rules.sqli',
        code_snippet: 'db.query("SELECT * FROM " + table);',
        suggested_fix: 'db.query("SELECT * FROM ?", [table]);',
        status: 'active'
      }
    ],
    summary: {
      critical: 1,
      warning: 0,
      suggestion: 0,
      byCategory: { security: 1 }
    },
    dismissedCount: 0
  };

  it('renders quiet mode as concise one-liner', () => {
    const renderer = new TerminalRenderer({ quiet: true });
    const output = renderer.render(sampleResult);

    expect(output).toContain('src/index.ts:15');
    expect(output).toContain('SQL Injection Vulnerability');
    expect(output).not.toContain('Review Summary:');
    expect(output).not.toContain('⚡ Reviba AI Code Review');
  });

  it('renders quiet mode clean diff when 0 findings', () => {
    const renderer = new TerminalRenderer({ quiet: true });
    const emptyResult: ReviewResult = {
      filesReviewed: ['clean.ts'],
      findings: [],
      summary: { critical: 0, warning: 0, suggestion: 0, byCategory: {} },
      dismissedCount: 0
    };
    const output = renderer.render(emptyResult);
    expect(output).toContain('No issues found.');
    expect(output).not.toContain('Review Summary:');
  });

  it('renders verbose mode with rule details', () => {
    const renderer = new TerminalRenderer({ verbose: true });
    const output = renderer.render(sampleResult);

    expect(output).toContain('Rule: rules.sqli');
    expect(output).toContain('Status: active');
    expect(output).toContain('Snippet:');
  });
});
