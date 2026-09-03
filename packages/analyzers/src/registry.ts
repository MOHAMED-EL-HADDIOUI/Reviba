import type { Finding } from '@reviba/core';
import type { AnalyzerPlugin, AnalyzerOptions } from './types.js';
import { SemgrepAnalyzer } from './semgrep.js';
import { ESLintAnalyzer } from './eslint.js';

export class AnalyzerRegistry {
  private plugins: Map<string, AnalyzerPlugin> = new Map();

  constructor() {
    this.register(new SemgrepAnalyzer());
    this.register(new ESLintAnalyzer());
  }

  public register(plugin: AnalyzerPlugin): void {
    this.plugins.set(plugin.name, plugin);
  }

  public get(name: string): AnalyzerPlugin | undefined {
    return this.plugins.get(name);
  }

  public async runAll(
    files: string[],
    options: AnalyzerOptions,
    enabledAnalyzers?: Record<string, { enabled?: boolean }>
  ): Promise<Finding[]> {
    const promises: Promise<Finding[]>[] = [];

    for (const [name, plugin] of this.plugins.entries()) {
      if (enabledAnalyzers && enabledAnalyzers[name]?.enabled === false) {
        continue;
      }
      promises.push(
        plugin.analyze(files, options).catch((err) => {
          console.warn(`Analyzer ${name} encountered an error:`, err);
          return [];
        })
      );
    }

    const results = await Promise.all(promises);
    const flatFindings = results.flat();

    // Deduplicate findings having the same hash
    const unique = new Map<string, Finding>();
    for (const f of flatFindings) {
      if (!unique.has(f.id)) {
        unique.set(f.id, f);
      }
    }

    return Array.from(unique.values());
  }
}
