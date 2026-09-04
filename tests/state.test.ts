import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { computeFindingHash, StateStore, type Finding } from '../packages/core/src/index.js';

describe('StateStore & Finding Hasher', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reviba-test-'));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('generates consistent hashes regardless of path separator', () => {
    const hashUnix = computeFindingHash('src/auth.ts', 42, 'security', 'sql-injection');
    const hashWin = computeFindingHash('src\\auth.ts', 42, 'security', 'sql-injection');
    expect(hashUnix).toBe(hashWin);
    expect(hashUnix.length).toBe(16);
  });

  it('persists and filters dismissed findings', () => {
    const store = new StateStore(tempDir);

    const finding: Finding = {
      id: 'hash123',
      file: 'src/app.ts',
      line_start: 10,
      line_end: 12,
      severity: 'warning',
      category: 'bug',
      title: 'Unchecked null',
      explanation: 'Object might be null',
      confidence: 0.85,
      source: 'claude',
      status: 'active'
    };

    expect(store.isDismissed('hash123')).toBe(false);

    store.dismiss(finding, 'False positive verified');
    expect(store.isDismissed('hash123')).toBe(true);

    const { active, dismissedCount } = store.filterFindings([finding]);
    expect(active).toHaveLength(0);
    expect(dismissedCount).toBe(1);

    // Verify persistence by reloading new instance
    const reloaded = new StateStore(tempDir);
    expect(reloaded.isDismissed('hash123')).toBe(true);
    expect(reloaded.listDismissed()).toHaveLength(1);
    expect(reloaded.listDismissed()[0].reason).toBe('False positive verified');

    // Test undismiss
    reloaded.undismiss('hash123');
    expect(reloaded.isDismissed('hash123')).toBe(false);
  });

  it('backs up and resets unknown future schema versions', () => {
    const revibaDir = path.join(tempDir, '.reviba');
    fs.mkdirSync(revibaDir, { recursive: true });
    fs.writeFileSync(
      path.join(revibaDir, 'state.json'),
      JSON.stringify({ version: 999, dismissed: { x: {} } }),
      'utf-8'
    );

    const store = new StateStore(tempDir);
    expect(store.listDismissed()).toHaveLength(0);

    const backups = fs.readdirSync(revibaDir).filter((f) => f.startsWith('state.json.bak-'));
    expect(backups).toHaveLength(1);
    expect(
      JSON.parse(fs.readFileSync(path.join(revibaDir, backups[0]), 'utf-8')).version
    ).toBe(999);
  });

  it('tolerates a schemaless state file', () => {
    const revibaDir = path.join(tempDir, '.reviba');
    fs.mkdirSync(revibaDir, { recursive: true });
    fs.writeFileSync(path.join(revibaDir, 'state.json'), '{}', 'utf-8');

    const store = new StateStore(tempDir);
    store.dismiss('fresh-id', 'works after empty state');
    expect(store.isDismissed('fresh-id')).toBe(true);
  });
});
