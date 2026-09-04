import { describe, it, expect } from 'vitest';
import { applyIgnoreDirectives } from '../packages/core/src/ignore-directives.js';
import type { Finding } from '../packages/core/src/index.js';

function finding(id: string, overrides: Partial<Finding> = {}): Finding {
  return {
    id,
    file: 'app.js',
    line_start: 5,
    line_end: 5,
    severity: 'warning',
    category: 'bug',
    title: 'Something',
    explanation: 'Details',
    confidence: 0.9,
    source: 'semgrep',
    rule_id: 'some-rule',
    status: 'active',
    ...overrides,
  };
}

const contents = (text: string) => new Map([['app.js', text]]);

describe('applyIgnoreDirectives', () => {
  it('suppresses next-line findings for //, #, --, and <!-- markers', () => {
    const cases = [
      '// reviba-ignore-next-line\nconst x = 1;',
      '# reviba-ignore-next-line\nx = 1',
      '-- reviba-ignore-next-line\nSELECT 1',
      '<!-- reviba-ignore-next-line -->\n<div/>',
      'const y = compute(); // reviba-ignore-next-line\nconst x = 1;',
    ];
    for (const [i, text] of cases.entries()) {
      const lines = text.split('\n');
      const f = finding(`f${i}`, { line_start: 2, line_end: 2 });
      const res = applyIgnoreDirectives([f], contents(text));
      expect(res.kept).toEqual([]);
      expect(res.suppressedCount).toBe(1);
      expect(lines).toHaveLength(2);
    }
  });

  it('ignores the keyword without a comment marker (fail-closed)', () => {
    const text = 'const note = "reviba-ignore-next-line";\nconst x = 1;';
    const res = applyIgnoreDirectives([finding('f')], contents(text));
    expect(res.kept.map((f) => f.id)).toEqual(['f']);
    expect(res.suppressedCount).toBe(0);
  });

  it('scopes suppression by rule, category, or severity', () => {
    const text = '// reviba-ignore-next-line [some-rule]\nconst x = 1;';
    const match = finding('m', { line_start: 2, line_end: 2 });
    const noMatch = finding('n', { line_start: 2, line_end: 2, rule_id: 'other-rule' });
    const res = applyIgnoreDirectives([match, noMatch], contents(text));
    expect(res.kept.map((f) => f.id)).toEqual(['n']);

    // Trailing-segment match: semgrep namespaces file rules by config path
    const namespaced = finding('p', {
      line_start: 2,
      line_end: 2,
      rule_id: 'C.Users.me.Reviba.packages.cli.dist.rules.javascript-hardcoded-secret',
    });
    const resNs = applyIgnoreDirectives([namespaced], contents(text.replace('some-rule', 'javascript-hardcoded-secret')));
    expect(resNs.kept).toEqual([]);

    const catText = '// reviba-ignore-next-line [security]\nconst x = 1;';
    const sec = finding('s', { line_start: 2, line_end: 2, category: 'security', rule_id: 'sec-rule' });
    const res2 = applyIgnoreDirectives([sec], contents(catText));
    // Security without reason survives + warns
    expect(res2.kept.map((f) => f.id)).toEqual(['s']);
    expect(res2.warnings).toHaveLength(1);
  });

  it('requires a reason for security suppressions', () => {
    const withReason = '// reviba-ignore-next-line [security] -- validated: input allowlisted\nconst x = 1;';
    const sec = finding('s', { line_start: 2, line_end: 2, category: 'security' });
    const res = applyIgnoreDirectives([sec], contents(withReason));
    expect(res.kept).toEqual([]);
    expect(res.suppressedCount).toBe(1);
  });

  it('reviba-ignore-file suppresses the whole file', () => {
    const text = '// reviba-ignore-file: generated mocks\nconst x = 1;';
    const res = applyIgnoreDirectives(
      [finding('a', { line_start: 2 }), finding('b', { line_start: 1 })],
      contents(text)
    );
    expect(res.kept).toEqual([]);
    expect(res.suppressedCount).toBe(2);
  });

  it('only suppresses the immediately following line', () => {
    const text = '// reviba-ignore-next-line\nconst x = 1;\nconst y = 2;';
    const res = applyIgnoreDirectives(
      [finding('a', { line_start: 2, line_end: 2 }), finding('b', { line_start: 3, line_end: 3 })],
      contents(text)
    );
    expect(res.kept.map((f) => f.id)).toEqual(['b']);
  });

  it('keeps everything when file content is unavailable', () => {
    const res = applyIgnoreDirectives([finding('f')], new Map());
    expect(res.kept.map((f) => f.id)).toEqual(['f']);
  });
});
