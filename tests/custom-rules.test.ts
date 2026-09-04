import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { collectCustomRuleFiles } from '../packages/analyzers/src/semgrep.js';

describe('collectCustomRuleFiles', () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reviba-rules-test-'));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('returns empty list when .reviba/rules does not exist', () => {
    expect(collectCustomRuleFiles(dir)).toEqual([]);
  });

  it('collects yml/yaml files, sorted, ignoring other files and dirs', () => {
    const rulesDir = path.join(dir, '.reviba', 'rules');
    fs.mkdirSync(rulesDir, { recursive: true });
    fs.writeFileSync(path.join(rulesDir, 'b-rule.yaml'), 'rules: []', 'utf-8');
    fs.writeFileSync(path.join(rulesDir, 'a-rule.yml'), 'rules: []', 'utf-8');
    fs.writeFileSync(path.join(rulesDir, 'notes.txt'), 'not a rule', 'utf-8');
    fs.mkdirSync(path.join(rulesDir, 'nested.yml'));

    const found = collectCustomRuleFiles(dir);
    expect(found).toEqual([
      path.join(rulesDir, 'a-rule.yml'),
      path.join(rulesDir, 'b-rule.yaml'),
    ]);
  });
});
