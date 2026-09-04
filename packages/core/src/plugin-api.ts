import type { Finding, ReviewResult } from './types.js';

export interface AnalyzerOptions {
  workspaceDir: string;
  fileLineFilters?: Map<string, Array<{ start: number; end: number }>>;
  config?: unknown;
}

/**
 * Stable interface for custom third-party static analyzers.
 * Third-party plugins implement this to contribute findings to Reviba reviews.
 */
export interface AnalyzerPlugin {
  /** Unique name identifier for the analyzer (e.g. 'gosec', 'bandit', 'custom-rules') */
  readonly name: string;

  /** Checks if this analyzer supports reviewing the given file extension or path */
  supports(filePath: string): boolean;

  /** Verifies whether required CLI binaries, dependencies, or linters are installed on host */
  isAvailable(): Promise<boolean>;

  /** Runs analysis on applicable files and returns structured findings */
  analyze(files: string[], options: AnalyzerOptions): Promise<Finding[]>;
}

/**
 * Stable interface for custom report generators and formatters.
 */
export interface Reporter {
  /** Output format identifier (e.g. 'json', 'pdf', 'slack', 'terminal') */
  readonly name: string;

  /** Renders the full review result into formatted string or markup */
  render(result: ReviewResult): string;

  /** Optionally renders an inline comment for a single finding */
  renderInlineComment?(finding: Finding): string;
}

/**
 * Dynamically loads an external analyzer plugin from an npm package or local file path.
 *
 * SECURITY CONTRACT — read before wiring this into any automatic flow:
 * loading a plugin executes its module top-level code with full process
 * privileges. NEVER call this on paths from untrusted sources (cloned
 * `reviba.config.json` files, PR diffs, remote configs) without explicit,
 * informed user consent (e.g. a dedicated `--allow-plugins` flag plus a
 * visible warning naming the exact file). The review pipeline deliberately
 * does NOT auto-load `config.plugins` today for exactly this reason.
 */
export async function loadExternalPlugin(modulePath: string): Promise<AnalyzerPlugin> {
  try {
    const mod = await import(modulePath);
    const PluginClass = mod.default || mod.Plugin || Object.values(mod).find(
      (v) => typeof v === 'function' && typeof (v as any).prototype?.analyze === 'function'
    );

    if (!PluginClass) {
      throw new Error(`Module "${modulePath}" does not export a valid AnalyzerPlugin constructor or default export.`);
    }

    const instance: AnalyzerPlugin = new (PluginClass as new () => AnalyzerPlugin)();
    if (typeof instance.analyze !== 'function' || typeof instance.supports !== 'function') {
      throw new Error(`Instantiated plugin from "${modulePath}" does not adhere to AnalyzerPlugin interface.`);
    }

    return instance;
  } catch (err) {
    throw new Error(`Failed to load external plugin "${modulePath}": ${(err as Error).message}`);
  }
}
