import { z } from 'zod';

export const SeveritySchema = z.enum(['critical', 'warning', 'suggestion']);
export type Severity = z.infer<typeof SeveritySchema>;

export const CategorySchema = z.enum([
  'bug',
  'security',
  'performance',
  'style',
  'maintainability'
]);
export type Category = z.infer<typeof CategorySchema>;

export const FindingStatusSchema = z.enum(['active', 'dismissed', 'accepted']);
export type FindingStatus = z.infer<typeof FindingStatusSchema>;

export const FindingSchema = z.object({
  id: z.string().describe('Stable hash identifier for deduplication and dismissal tracking'),
  file: z.string().describe('Relative path to the reviewed file'),
  line_start: z.number().int().positive().describe('Starting line number of finding (1-indexed)'),
  line_end: z.number().int().positive().describe('Ending line number of finding (1-indexed)'),
  severity: SeveritySchema,
  category: CategorySchema,
  title: z.string().describe('Short, descriptive title of the finding'),
  explanation: z.string().describe('Technical explanation of the issue and why it matters'),
  suggested_fix: z.string().optional().describe('Code snippet fixing the problem'),
  confidence: z.number().min(0).max(1).describe('Confidence score from 0.0 to 1.0'),
  source: z.enum(['semgrep', 'eslint', 'claude', 'hybrid']).default('claude'),
  rule_id: z.string().optional().describe('Static analyzer or linter rule ID, if applicable'),
  code_snippet: z.string().optional().describe('Original code excerpt at the finding location'),
  status: FindingStatusSchema.default('active'),
  dismiss_reason: z.string().optional()
});

export type Finding = z.infer<typeof FindingSchema>;

export interface DiffHunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: string[];
}

export interface FileDiff {
  from?: string;
  to?: string;
  deleted?: boolean;
  new?: boolean;
  renamed?: boolean;
  hunks: DiffHunk[];
  changedLineRanges: Array<{ start: number; end: number }>;
}

export interface EnclosingContext {
  file: string;
  name?: string;
  kind: 'function' | 'method' | 'class' | 'block' | 'file';
  startLine: number;
  endLine: number;
  content: string;
}

export interface FileContextMap {
  file: string;
  contexts: EnclosingContext[];
  diff: FileDiff;
}

export interface ReviewResult {
  timestamp: string;
  repository?: string;
  commitHash?: string;
  baseRef?: string;
  filesReviewed: string[];
  findings: Finding[];
  dismissedCount: number;
  summary: {
    critical: number;
    warning: number;
    suggestion: number;
    byCategory: Record<Category, number>;
  };
}

export interface SemgrepAnalyzerConfig {
  enabled?: boolean;
  config?: string[];
}

export interface ESLintAnalyzerConfig {
  enabled?: boolean;
  configPath?: string;
}

export interface TreeSitterConfig {
  enabled?: boolean;
  maxContextLines?: number;
}

export interface RevibaConfig {
  minSeverity?: Severity;
  confidenceThreshold?: number;
  model?: string;
  analyzers?: {
    semgrep?: SemgrepAnalyzerConfig;
    eslint?: ESLintAnalyzerConfig;
    treeSitter?: TreeSitterConfig;
  };
  ignore?: string[];
}

export interface DismissedRecord {
  id: string;
  file: string;
  rule_id?: string;
  category: Category;
  title: string;
  reason: string;
  dismissedAt: string;
}

export interface StateStoreData {
  version: number;
  dismissed: Record<string, DismissedRecord>;
}
