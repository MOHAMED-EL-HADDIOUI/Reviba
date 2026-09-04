import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { atomicWriteFileSync, withFileLock } from '../packages/core/src/atomic.js';
import { StateStore } from '../packages/core/src/state.js';

describe('atomicWriteFileSync', () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reviba-atomic-test-'));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('writes complete content, creating parents, leaving no temp files', () => {
    const target = path.join(dir, 'nested', 'state.json');
    atomicWriteFileSync(target, '{"a":1}');
    expect(fs.readFileSync(target, 'utf-8')).toBe('{"a":1}');
    expect(fs.readdirSync(path.join(dir, 'nested'))).toEqual(['state.json']);
  });
});

describe('withFileLock', () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reviba-lock-test-'));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('runs the function and releases the lock afterwards', () => {
    const result = withFileLock(dir, 'x', () => 42);
    expect(result).toBe(42);
    expect(fs.existsSync(path.join(dir, '.lock-x'))).toBe(false);
  });

  it('refuses a second holder and releases on exception', () => {
    expect(() =>
      withFileLock(
        dir,
        'x',
        () => withFileLock(dir, 'x', () => 'inner', { retries: 0 }),
        { retries: 0 }
      )
    ).toThrow(/Timed out acquiring lock/);
    // Outer call threw, but its lock must still be released.
    expect(fs.existsSync(path.join(dir, '.lock-x'))).toBe(false);

    expect(() =>
      withFileLock(dir, 'y', () => {
        throw new Error('boom');
      })
    ).toThrow('boom');
    expect(fs.existsSync(path.join(dir, '.lock-y'))).toBe(false);
  });

  it('expires stale locks from crashed holders', () => {
    const lockPath = path.join(dir, '.lock-z');
    fs.mkdirSync(lockPath);
    const ancient = new Date(Date.now() - 60000);
    fs.utimesSync(lockPath, ancient, ancient);
    expect(withFileLock(dir, 'z', () => 'recovered', { staleMs: 1000 })).toBe('recovered');
  });
});

describe('StateStore cross-instance safety (HIGH-2 regression)', () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reviba-state-test-'));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('two instances dismissing alternately keep both dismissals', () => {
    // Simulates two parallel processes deterministically: B loads state
    // BEFORE A writes. Old code lost A dismissal; locked reload keeps both.
    const storeA = new StateStore(dir);
    const storeB = new StateStore(dir);
    storeA.dismiss('finding-aaa', 'reason A');
    storeB.dismiss('finding-bbb', 'reason B');

    const fresh = new StateStore(dir);
    expect(fresh.isDismissed('finding-aaa')).toBe(true);
    expect(fresh.isDismissed('finding-bbb')).toBe(true);
    expect(fresh.listDismissed()).toHaveLength(2);
  });
});
