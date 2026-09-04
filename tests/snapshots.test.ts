import { describe, it, expect } from 'vitest';
import type { ReviewResult } from '../packages/core/src/index.js';
import {
  MarkdownRenderer,
  SarifRenderer,
  HtmlRenderer
} from '../packages/report/src/index.js';

const deterministicResult: ReviewResult = {
  timestamp: '2026-09-03T12:00:00.000Z',
  filesReviewed: ['src/auth.ts', 'src/query.py'],
  dismissedCount: 1,
  ungroundedDiscardedCount: 0,
  lowConfidenceFindings: [],
  findings: [
    {
      id: 'snap-crit-1',
      file: 'src/auth.ts',
      line_start: 10,
      line_end: 12,
      severity: 'critical',
      category: 'security',
      title: 'Hardcoded Secret',
      explanation: 'Hardcoded authentication secret in source code.',
      suggested_fix: 'const secret = process.env.AUTH_SECRET;',
      confidence: 0.95,
      source: 'hybrid',
      rule_id: 'security-token',
      code_snippet: 'const secret = "admin_secret_key";',
      status: 'active'
    },
    {
      id: 'snap-warn-2',
      file: 'src/query.py',
      line_start: 25,
      line_end: 26,
      severity: 'warning',
      category: 'bug',
      title: 'Resource Leak',
      explanation: 'File opened without context manager.',
      suggested_fix: 'with open(path) as f:\n    data = f.read()',
      confidence: 0.85,
      source: 'claude',
      code_snippet: 'f = open(path)\ndata = f.read()',
      status: 'active'
    }
  ],
  summary: {
    critical: 1,
    warning: 1,
    suggestion: 0,
    byCategory: {
      bug: 1,
      security: 1,
      performance: 0,
      style: 0,
      maintainability: 0
    }
  }
};

describe('Renderer Snapshots', () => {
  it('matches Markdown snapshot', () => {
    const md = new MarkdownRenderer().render(deterministicResult);
    expect(md).toMatchSnapshot();
  });

  it('matches SARIF snapshot', () => {
    const sarif = new SarifRenderer().render(deterministicResult);
    expect(sarif).toMatchSnapshot();
  });

  it('matches HTML snapshot', () => {
    const html = new HtmlRenderer().render(deterministicResult);
    expect(html).toMatchSnapshot();
  });
});
