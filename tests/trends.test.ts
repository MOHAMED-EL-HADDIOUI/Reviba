import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { computeFindingHash } from '../packages/core/src/index.js';
import {
  aggregateTrends,
  findFindingInHistory,
  type HistoryRun,
} from '../packages/cli/src/trends.js';

function run(ts: string, mode: 'live' | 'dry-run', findings: HistoryRun['findings']): HistoryRun {
  return { ts, mode, filesReviewed: 1, findings };
}

describe('aggregateTrends', () => {
  it('aggregates hot files, rules, and categories across runs', () => {
    const runs = [
      run('2026-06-01T00:00:00.000Z', 'live', [
        { file: 'src/auth.ts', category: 'security', severity: 'critical', rule: 'no-hardcoded-secret' },
        { file: 'src/auth.ts', category: 'security', severity: 'warning', rule: 'no-hardcoded-secret' },
        { file: 'src/db.ts', category: 'bug', severity: 'warning', rule: 'sql-injection' },
      ]),
      run('2026-06-02T00:00:00.000Z', 'live', [
        { file: 'src/auth.ts', category: 'security', severity: 'critical', rule: 'no-hardcoded-secret' },
      ]),
    ];

    const report = aggregateTrends(runs, [], 10);

    expect(report.runsAnalyzed).toBe(2);
    expect(report.totalFindings).toBe(4);
    expect(report.usingDryRunData).toBe(false);
    expect(report.hotFiles[0]).toMatchObject({ file: 'src/auth.ts', findings: 3, runs: 2, topCategory: 'security' });
    expect(report.recurringRules[0]).toMatchObject({ rule: 'no-hardcoded-secret', findings: 3, files: 1 });
    expect(report.byCategory[0]).toMatchObject({ category: 'security', count: 3 });
  });

  it('prefers live runs and flags dry-run-only data', () => {
    const runs = [
      run('2026-06-01T00:00:00.000Z', 'dry-run', [
        { file: 'a.ts', category: 'bug', severity: 'warning' },
      ]),
      run('2026-06-02T00:00:00.000Z', 'live', [
        { file: 'b.ts', category: 'security', severity: 'critical' },
      ]),
    ];
    const report = aggregateTrends(runs, [], 10);
    expect(report.runsAnalyzed).toBe(1);
    expect(report.hotFiles[0].file).toBe('b.ts');

    const dryOnly = aggregateTrends([runs[0]], [], 10);
    expect(dryOnly.usingDryRunData).toBe(true);
    expect(dryOnly.hotFiles[0].file).toBe('a.ts');
  });

  it('summarizes dismissals and computes dismissal rate', () => {
    const runs = [
      run('2026-06-01T00:00:00.000Z', 'live', [
        { file: 'src/auth.ts', category: 'security', severity: 'critical' },
      ]),
    ];
    const dismissals = [
      { file: 'src/auth.ts', category: 'security', dismissedAt: '2026-06-02T00:00:00.000Z' },
      { file: 'src/other.ts', category: 'style', dismissedAt: '2026-06-03T00:00:00.000Z' },
      { file: 'src/auth.ts', category: 'security', dismissedAt: '2026-06-04T00:00:00.000Z' },
    ];
    const report = aggregateTrends(runs, dismissals, 10);
    expect(report.dismissals).toBe(3);
    expect(report.dismissalRate).toBe(0.75);
    expect(report.topDismissedFiles[0]).toMatchObject({ file: 'src/auth.ts', count: 2 });
    expect(report.topDismissedCategories[0]).toMatchObject({ category: 'security', count: 2 });
  });

  it('handles empty input without crashing', () => {
    const report = aggregateTrends([], [], 10);
    expect(report.runsAnalyzed).toBe(0);
    expect(report.hotFiles).toEqual([]);
    expect(report.dismissalRate).toBe(0);
  });

  it('attributes authors through the injected function, tolerating failures', () => {    const runs = [
      run('2026-06-01T00:00:00.000Z', 'live', [
        { file: 'src/a.ts', category: 'bug', severity: 'warning' },
        { file: 'src/b.ts', category: 'bug', severity: 'warning' },
      ]),
    ];
    const report = aggregateTrends(runs, [], 10, (file) => {
      if (file === 'src/b.ts') {
        throw new Error('blame failed');
      }
      return 'Ada Lovelace';
    });
    const byFile = new Map(report.hotFiles.map((h) => [h.file, h.topAuthor]));
    expect(byFile.get('src/a.ts')).toBe('Ada Lovelace');
    expect(byFile.get('src/b.ts')).toBeUndefined();
  });
});

describe('findFindingInHistory', () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reviba-find-test-'));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('resolves a finding ID back to file/category/title', () => {
    const id = computeFindingHash('src/auth.ts', 10, 'security', 'no-hardcoded-secret');
    const revibaDir = path.join(dir, '.reviba');
    fs.mkdirSync(revibaDir, { recursive: true });
    fs.writeFileSync(
      path.join(revibaDir, 'history.jsonl'),
      JSON.stringify({
        ts: '2026-09-04T00:00:00.000Z',
        mode: 'live',
        filesReviewed: 1,
        findings: [
          {
            file: 'src/auth.ts',
            line: 10,
            category: 'security',
            severity: 'critical',
            rule: 'no-hardcoded-secret',
            title: 'Hardcoded secret',
          },
        ],
      }) + '\n',
      'utf-8'
    );

    expect(findFindingInHistory(dir, id)).toMatchObject({
      id,
      file: 'src/auth.ts',
      category: 'security',
      title: 'Hardcoded secret',
      rule_id: 'no-hardcoded-secret',
    });
  });

  it('returns undefined for unknown IDs and missing history', () => {
    expect(findFindingInHistory(dir, 'doesnotexist1234')).toBeUndefined();
  });
});
