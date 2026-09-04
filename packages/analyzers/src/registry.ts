import type { Finding } from '@reviba/core';
import { logger } from '@reviba/core';
import type { AnalyzerPlugin, AnalyzerOptions } from './types.js';
import { SemgrepAnalyzer } from './semgrep.js';
import { ESLintAnalyzer } from './eslint.js';

export interface AnalyzerRunConfig {
  enabled?: boolean;
  timeoutMs?: number;
  [key: string]: unknown;
}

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
    // Values are optional-aware so RevibaConfig['analyzers'] (all-optional
    // sub-configs) is directly assignable without casts.
    enabledAnalyzers?: Record<string, AnalyzerRunConfig | undefined>
  ): Promise<Finding[]> {
    const promises: Promise<Finding[]>[] = [];

    for (const [name, plugin] of this.plugins.entries()) {
      if (enabledAnalyzers && enabledAnalyzers[name]?.enabled === false) {
        continue;
      }

      const timeoutMs = enabledAnalyzers?.[name]?.timeoutMs ?? (name === 'semgrep' ? 120000 : 30000);

      promises.push(this.runWithResilience(plugin, files, { ...options, timeoutMs }, timeoutMs));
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

  private async runWithResilience(
    plugin: AnalyzerPlugin,
    files: string[],
    options: AnalyzerOptions,
    timeoutMs: number
  ): Promise<Finding[]> {
    const name = plugin.name;

    try {
      // 1. Circuit Breaker Availability Check
      const available = await plugin.isAvailable();
      if (!available) {
        logger.warn(
          `[Reviba Circuit Breaker] Analyzer "${name}" is not installed or available on this system. Skipping gracefully.`
        );
        return [];
      }

      // 2. Stage Execution with Configurable Timeout
      const analyzePromise = plugin.analyze(files, options);
      const timeoutPromise = new Promise<never>((_, reject) => {
        const timer = setTimeout(() => {
          reject(new Error(`Analyzer "${name}" timed out after ${timeoutMs}ms`));
        }, timeoutMs);
        if (typeof timer.unref === 'function') {
          timer.unref();
        }
      });

      return await Promise.race([analyzePromise, timeoutPromise]);
    } catch (err) {
      logger.warn(
        `[Reviba Circuit Breaker] Analyzer "${name}" encountered an error or timed out: ${(err as Error).message || err}. Skipping to preserve pipeline.`
      );
      return [];
    }
  }
}
