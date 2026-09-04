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
  source: z.enum(['semgrep', 'eslint', 'claude', 'hybrid', 'openai', 'nvidia', 'google', 'custom']).default('claude'),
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

export interface ReviewStats {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
  cacheHits: number;
  cacheMisses: number;
  redactedSecretsCount: number;
  executionTimeMs: number;
  suppressedByDirectiveCount?: number;
  promptVersion?: string;
}

export interface ReviewResult {
  timestamp: string;
  repository?: string;
  commitHash?: string;
  baseRef?: string;
  filesReviewed: string[];
  findings: Finding[];
  lowConfidenceFindings: Finding[];
  dismissedCount: number;
  ungroundedDiscardedCount: number;
  truncationNotice?: string;
  stats?: ReviewStats;
  summary: {
    critical: number;
    warning: number;
    suggestion: number;
    byCategory: Record<Category, number>;
  };
}

// NOTE: these are `type` aliases (not interfaces) on purpose — object-type
// aliases carry implicit index signatures, so RevibaConfig['analyzers']
// stays assignable to the registry's Record<string, ...> parameter without
// casts. Do not convert back to interfaces.
export type SemgrepAnalyzerConfig = {
  enabled?: boolean;
  config?: string[];
  timeoutMs?: number;
};

export type ESLintAnalyzerConfig = {
  enabled?: boolean;
  configPath?: string;
  timeoutMs?: number;
};

export type TreeSitterConfig = {
  enabled?: boolean;
  maxContextLines?: number;
};

export interface RevibaTimeouts {
  semgrepMs?: number;
  eslintMs?: number;
  llmMs?: number;
}

export interface RevibaConfig {
  preset?: 'default' | 'cheap' | 'thorough';
  provider?: 'anthropic' | 'openai' | 'nvidia' | 'google' | 'custom';
  model?: string;
  baseUrl?: string;
  triageModel?: string;
  depth?: 'quick' | 'standard' | 'deep';
  minSeverity?: Severity;
  confidenceThreshold?: number;
  failOnSeverity?: Severity;
  maxFiles?: number;
  maxDiffSize?: number;
  batchTokenLimit?: number;
  cacheEnabled?: boolean;
  redactSecrets?: boolean;
  /** Soft spend cap in USD: optional extra passes (deep, intent) are skipped once reached. */
  maxCostUsd?: number;
  timeouts?: RevibaTimeouts;
  severityOverrides?: Record<string, Severity>;
  analyzers?: {
    semgrep?: SemgrepAnalyzerConfig;
    eslint?: ESLintAnalyzerConfig;
    treeSitter?: TreeSitterConfig;
  };
  /**
   * Inline suppression directives (`reviba-ignore-next-line` / `-file`).
   * Disable entirely when reviewing untrusted code (e.g. CI on fork PRs),
   * since directives are author-controlled: a malicious diff can plant them
   * to hide its own findings. Suppressions are always counted in stats.
   */
  directives?: {
    enabled?: boolean;
  };
  plugins?: string[];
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
