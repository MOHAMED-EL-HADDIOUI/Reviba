import type { Finding } from '@reviba/core';

export interface AnalyzerOptions {
  workspaceDir: string;
  config?: Record<string, unknown>;
  fileLineFilters?: Map<string, Array<{ start: number; end: number }>>;
}

export interface AnalyzerPlugin {
  readonly name: string;
  supports(filePath: string): boolean;
  isAvailable(): Promise<boolean>;
  analyze(files: string[], options: AnalyzerOptions): Promise<Finding[]>;
}
