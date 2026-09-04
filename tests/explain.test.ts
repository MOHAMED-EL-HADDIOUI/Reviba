import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { computeFindingHash } from '../packages/core/src/index.js';
import { collectExplanation, renderExplanation } from '../packages/cli/src/explain.js';

function seedHistory(dir: string, findings: unknown[]): void {
  const revibaDir = path.join(dir, '.reviba');
  fs.mkdirSync(revibaDir, { recursive: true });
  fs.writeFileSync(
    path.join(revibaDir, 'history.jsonl'),
    JSON.stringify({
      ts: '2026-09-04T00:00:00.000Z',
      mode: 'live',
      filesReviewed: 1,
      findings,
    }) + '\n',
    'utf-8'
  );
}

describe('collectExplanation', () => {
  let dir: string;
  const id = computeFindingHash('src/auth.ts', 10, 'security', 'no-hardcoded-secret');

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reviba-explain-test-'));
    const srcDir = path.join(dir, 'src');
    fs.mkdirSync(srcDir, { recursive: true });
    const lines = Array.from({ length: 12 }, (_, i) => `line${i + 1}`);
    lines[9] = 'const secret = "abcdef123456";';
    fs.writeFileSync(path.join(srcDir, 'auth.ts'), lines.join('\n'), 'utf-8');
    seedHistory(dir, [
      {
        file: 'src/auth.ts',
        line: 10,
        category: 'security',
        severity: 'critical',
        rule: 'no-hardcoded-secret',
        title: 'Hardcoded secret',
        source: 'semgrep',
      },
    ]);
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('assembles origin, sightings, and live code state', () => {
    const exp = collectExplanation(dir, id);
    expect(exp.found).toBe(true);
    expect(exp.file).toBe('src/auth.ts');
    expect(exp.origin).toContain('Semgrep');
    expect(exp.sightings).toHaveLength(1);
    expect(exp.dismissal).toBeUndefined();
    expect(exp.code.exists).toBe(true);
    expect(exp.code.lineInBounds).toBe(true);
    expect(exp.code.lineContent).toContain('const secret');
  });

  it('reports dismissal details when dismissed', () => {
    const state = {
      version: 1,
      dismissed: {
        [id]: {
          id,
          file: 'src/auth.ts',
          category: 'security',
          title: 'Hardcoded secret',
          reason: 'Accepted risk in fixture',
          dismissedAt: '2026-09-05T00:00:00.000Z',
        },
      },
    };
    fs.writeFileSync(path.join(dir, '.reviba', 'state.json'), JSON.stringify(state), 'utf-8');
    const exp = collectExplanation(dir, id);
    expect(exp.dismissal).toMatchObject({ reason: 'Accepted risk in fixture' });
  });

  it('detects moved code and unknown IDs', () => {
    fs.rmSync(path.join(dir, 'src', 'auth.ts'));
    const moved = collectExplanation(dir, id);
    expect(moved.found).toBe(true);
    expect(moved.code.exists).toBe(false);

    const unknown = collectExplanation(dir, 'deadbeefdeadbeef');
    expect(unknown.found).toBe(false);
    expect(renderExplanation(unknown)).toContain('No record');
  });

  it('renders a human-readable explanation', () => {
    const raw = renderExplanation(collectExplanation(dir, id));
    expect(raw).toContain('Seen in');
    expect(raw).toContain(id);
    expect(raw).toContain('Hardcoded secret');
    expect(raw).toContain('recorded run(s)');
    expect(raw).toContain('not persisted');
  });
});
