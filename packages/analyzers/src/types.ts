import type { Finding } from '@reviba/core';

export interface AnalyzerOptions {
  workspaceDir: string;
  config?: Record<string, unknown>;
  fileLineFilters?: Map<string, Array<{ start: number; end: number }>>;
  /** Hard timeout for this analyzer invocation (registry sets it). */
  timeoutMs?: number;
}

export interface AnalyzerPlugin {
  readonly name: string;
  supports(filePath: string): boolean;
  isAvailable(): Promise<boolean>;
  analyze(files: string[], options: AnalyzerOptions): Promise<Finding[]>;
}
