import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { runInit } from '../packages/cli/src/init.js';

describe('runInit', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reviba-init-test-'));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('generates config, ignore, and workflow files', () => {
    runInit({ yes: true }, tempDir);

    const configPath = path.join(tempDir, 'reviba.config.json');
    const ignorePath = path.join(tempDir, '.reviba', 'ignore');
    const workflowPath = path.join(tempDir, '.github', 'workflows', 'reviba.yml');

    expect(fs.existsSync(configPath)).toBe(true);
    expect(fs.existsSync(ignorePath)).toBe(true);
    expect(fs.existsSync(workflowPath)).toBe(true);

    const config = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
    // Fresh projects leave model/provider unset so the provider default and
    // REVIBA_MODEL/MODEL env resolution apply (multi-provider friendly).
    expect(config.model).toBeUndefined();
    expect(config.cacheEnabled).toBe(true);
    expect(config.redactSecrets).toBe(true);
  });

  it('generated workflow installs reviba and uploads SARIF', () => {
    runInit({ yes: true }, tempDir);

    const workflowPath = path.join(tempDir, '.github', 'workflows', 'reviba.yml');
    const workflow = fs.readFileSync(workflowPath, 'utf-8');

    expect(workflow).toContain('Install Reviba');
    expect(workflow).toContain('--format sarif --output reviba.sarif');
    expect(workflow).toContain('upload-sarif');
    expect(workflow).toContain('security-events: write');
    expect(workflow).toContain('OPENAI_API_KEY');
    expect(workflow).toContain('NVIDIA_API_KEY');
  });

  it('skips workflow file when workflow: false is specified', () => {
    runInit({ yes: true, workflow: false }, tempDir);

    const configPath = path.join(tempDir, 'reviba.config.json');
    const workflowPath = path.join(tempDir, '.github', 'workflows', 'reviba.yml');

    expect(fs.existsSync(configPath)).toBe(true);
    expect(fs.existsSync(workflowPath)).toBe(false);
  });

  it('does not overwrite existing config without force: true', () => {
    const configPath = path.join(tempDir, 'reviba.config.json');
    fs.writeFileSync(configPath, '{"custom": true}', 'utf-8');

    runInit({ yes: true, force: false }, tempDir);

    const content = fs.readFileSync(configPath, 'utf-8');
    expect(content).toBe('{"custom": true}');
  });
});
