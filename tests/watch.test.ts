import { describe, it, expect } from 'vitest';
import * as path from 'node:path';
import { shouldWatchTrigger } from '../packages/cli/src/watch.js';

const DIR = process.platform === 'win32' ? 'C:\\proj' : '/proj';

describe('shouldWatchTrigger', () => {
  it('triggers on source files', () => {
    expect(shouldWatchTrigger(DIR, 'src/app.ts')).toBe(true);
    expect(shouldWatchTrigger(DIR, 'lib/model.py')).toBe(true);
    expect(shouldWatchTrigger(DIR, 'nested/dir/file.go')).toBe(true);
  });

  it('skips build output, deps, and VCS metadata', () => {
    expect(shouldWatchTrigger(DIR, 'node_modules/pkg/index.js')).toBe(false);
    expect(shouldWatchTrigger(DIR, '.git/index')).toBe(false);
    expect(shouldWatchTrigger(DIR, 'dist/index.js')).toBe(false);
    expect(shouldWatchTrigger(DIR, 'build/out.js')).toBe(false);
    expect(shouldWatchTrigger(DIR, 'coverage/lcov.info')).toBe(false);
  });

  it('skips dot-paths (reviba cache/state writes must not self-trigger)', () => {
    expect(shouldWatchTrigger(DIR, '.reviba/cache/abc123.json')).toBe(false);
    expect(shouldWatchTrigger(DIR, '.reviba/telemetry.log')).toBe(false);
    expect(shouldWatchTrigger(DIR, '.env')).toBe(false);
  });

  it('skips the review output file itself (prevents rerun loops)', () => {
    const out = path.resolve(DIR, 'reviba-report.md');
    expect(shouldWatchTrigger(DIR, 'reviba-report.md', out)).toBe(false);
    expect(shouldWatchTrigger(DIR, 'src/app.ts', out)).toBe(true);
  });

  it('skips temp and editor swap files', () => {
    expect(shouldWatchTrigger(DIR, 'src/app.ts.swp')).toBe(false);
    expect(shouldWatchTrigger(DIR, 'debug.log')).toBe(false);
  });

  it('rejects empty and hostile input', () => {
    expect(shouldWatchTrigger(DIR, '')).toBe(false);
  });
});
