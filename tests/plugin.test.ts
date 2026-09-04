import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { ConsoleLogAnalyzer } from '../examples/custom-analyzer-plugin/src/index.js';

describe('Custom Analyzer Plugin System', () => {
  let tempDir: string;
  let plugin: ConsoleLogAnalyzer;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reviba-plugin-test-'));
    plugin = new ConsoleLogAnalyzer();
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('declares analyzer metadata and supports check', () => {
    expect(plugin.name).toBe('console-log-checker');
    expect(plugin.supports('index.ts')).toBe(true);
    expect(plugin.supports('app.js')).toBe(true);
    expect(plugin.supports('style.css')).toBe(false);
  });

  it('analyzes source files and emits style findings for console.log', async () => {
    const code = `
function calculateTax(amount: number) {
  console.log("Debugging tax calculation:", amount);
  return amount * 0.2;
}
`;
    const filePath = path.join(tempDir, 'tax.ts');
    fs.writeFileSync(filePath, code, 'utf-8');

    const findings = await plugin.analyze(['tax.ts'], {
      workspaceDir: tempDir
    });

    expect(findings).toHaveLength(1);
    expect(findings[0].category).toBe('style');
    expect(findings[0].severity).toBe('suggestion');
    expect(findings[0].title).toContain('console.log');
    expect(findings[0].line_start).toBe(3);
  });

  it('respects file line filter bounds', async () => {
    const code = `
const a = 1;
console.log("Filtered out log");
const b = 2;
`;
    const filePath = path.join(tempDir, 'filter.ts');
    fs.writeFileSync(filePath, code, 'utf-8');

    // Only diff lines 1..1
    const filters = new Map<string, Array<{ start: number; end: number }>>();
    filters.set('filter.ts', [{ start: 1, end: 1 }]);

    const findings = await plugin.analyze(['filter.ts'], {
      workspaceDir: tempDir,
      fileLineFilters: filters
    });

    expect(findings).toHaveLength(0);
  });
});
