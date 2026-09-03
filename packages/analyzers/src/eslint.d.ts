declare module 'eslint' {
  export interface LintMessage {
    ruleId: string | null;
    severity: number;
    message: string;
    line?: number;
    column?: number;
    endLine?: number;
    endColumn?: number;
    fix?: {
      range: [number, number];
      text: string;
    };
  }

  export interface LintResult {
    filePath: string;
    messages: LintMessage[];
    errorCount: number;
    warningCount: number;
  }

  export class ESLint {
    constructor(options?: { cwd?: string; overrideConfigFile?: string });
    lintFiles(patterns: string[]): Promise<LintResult[]>;
  }
}
