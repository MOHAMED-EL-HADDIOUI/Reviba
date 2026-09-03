import * as path from 'node:path';
import {
  type Finding,
  type Severity,
  type Category,
  computeFindingHash
} from '@reviba/core';
import type { AnalyzerPlugin, AnalyzerOptions } from './types.js';

export class ESLintAnalyzer implements AnalyzerPlugin {
  public readonly name = 'eslint';

  public supports(filePath: string): boolean {
    const ext = path.extname(filePath).toLowerCase();
    return ['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs'].includes(ext);
  }

  private async loadESLint(): Promise<any> {
    try {
      const importer = new Function('specifier', 'return import(specifier)');
      return await importer('eslint');
    } catch {
      return null;
    }
  }

  public async isAvailable(): Promise<boolean> {
    const mod = await this.loadESLint();
    return Boolean(mod?.ESLint);
  }

  public async analyze(files: string[], options: AnalyzerOptions): Promise<Finding[]> {
    const applicableFiles = files.filter((f) => this.supports(f));
    if (applicableFiles.length === 0) {
      return [];
    }

    try {
      const eslintModule = await this.loadESLint();
      if (!eslintModule?.ESLint) return [];
      const { ESLint } = eslintModule;

      const eslint = new ESLint({
        cwd: options.workspaceDir
      });

      const results = await eslint.lintFiles(applicableFiles);
      const findings: Finding[] = [];

      for (const res of results) {
        const relativePath = path.relative(options.workspaceDir, res.filePath).replace(/\\/g, '/');

        for (const msg of res.messages) {
          const startLine = msg.line || 1;
          const endLine = msg.endLine || startLine;

          // Filter by changed line ranges if diff filters are supplied
          if (options.fileLineFilters && options.fileLineFilters.has(relativePath)) {
            const ranges = options.fileLineFilters.get(relativePath)!;
            const overlaps = ranges.some(
              (range) => Math.max(startLine, range.start) <= Math.min(endLine, range.end)
            );
            if (!overlaps) {
              continue;
            }
          }

          const severity: Severity = msg.severity === 2 ? 'warning' : 'suggestion';
          const ruleId = msg.ruleId || 'eslint-rule';
          const category: Category = this.mapCategory(ruleId);
          const id = computeFindingHash(relativePath, startLine, category, ruleId);

          findings.push({
            id,
            file: relativePath,
            line_start: startLine,
            line_end: endLine,
            severity,
            category,
            title: msg.message,
            explanation: `ESLint violation (${ruleId}): ${msg.message}`,
            suggested_fix: msg.fix?.text,
            confidence: 0.9,
            source: 'eslint',
            rule_id: ruleId,
            status: 'active'
          });
        }
      }

      return findings;
    } catch {
      // ESLint not configured or failed in target project
      return [];
    }
  }

  private mapCategory(ruleId: string): Category {
    const lower = ruleId.toLowerCase();
    if (lower.includes('security') || lower.includes('eval') || lower.includes('no-implied-eval')) {
      return 'security';
    }
    if (lower.includes('perf') || lower.includes('memory')) {
      return 'performance';
    }
    if (lower.includes('format') || lower.includes('indent') || lower.includes('semi') || lower.includes('quotes')) {
      return 'style';
    }
    if (lower.includes('unused') || lower.includes('complexity') || lower.includes('max-lines')) {
      return 'maintainability';
    }
    return 'bug';
  }
}
