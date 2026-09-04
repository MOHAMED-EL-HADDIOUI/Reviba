import * as fs from 'node:fs';
import * as path from 'node:path';
import type { AnalyzerPlugin, AnalyzerOptions, Finding } from '../../../packages/core/src/index.js';
import { computeFindingHash } from '../../../packages/core/src/index.js';

export class ConsoleLogAnalyzer implements AnalyzerPlugin {
  public readonly name = 'console-log-checker';

  public supports(filePath: string): boolean {
    const ext = path.extname(filePath).toLowerCase();
    return ['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs'].includes(ext);
  }

  public async isAvailable(): Promise<boolean> {
    // Pure JavaScript/TypeScript analyzer, always available
    return true;
  }

  public async analyze(files: string[], options: AnalyzerOptions): Promise<Finding[]> {
    const findings: Finding[] = [];
    const applicableFiles = files.filter((f) => this.supports(f));

    for (const file of applicableFiles) {
      const fullPath = path.isAbsolute(file) ? file : path.join(options.workspaceDir, file);
      if (!fs.existsSync(fullPath)) continue;

      let content: string;
      try {
        content = fs.readFileSync(fullPath, 'utf-8');
      } catch {
        continue;
      }

      const lines = content.split(/\r?\n/);
      const normalizedPath = file.replace(/\\/g, '/');

      lines.forEach((line, index) => {
        const lineNum = index + 1;

        // Check if line falls within changed diff ranges if filters supplied
        if (options.fileLineFilters && options.fileLineFilters.has(normalizedPath)) {
          const ranges = options.fileLineFilters.get(normalizedPath)!;
          const insideDiff = ranges.some((r) => lineNum >= r.start && lineNum <= r.end);
          if (!insideDiff) return;
        }

        if (line.includes('console.log(')) {
          const id = computeFindingHash(normalizedPath, lineNum, 'style', 'no-console-log');
          findings.push({
            id,
            file: normalizedPath,
            line_start: lineNum,
            line_end: lineNum,
            severity: 'suggestion',
            category: 'style',
            title: 'Unexpected console.log statement',
            explanation: 'Remove debug console.log call before merging code to production.',
            suggested_fix: '// removed debug logging',
            confidence: 1.0,
            source: 'semgrep', // custom analyzer source
            rule_id: 'custom.no-console-log',
            code_snippet: line.trim(),
            status: 'active'
          });
        }
      });
    }

    return findings;
  }
}

export default ConsoleLogAnalyzer;
