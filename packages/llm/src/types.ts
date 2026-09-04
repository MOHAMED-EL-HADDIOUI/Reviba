import type { Finding, FileDiff, EnclosingContext, Severity, Category } from '@reviba/core';

export interface ReviewPromptInput {
  diffText: string;
  files: FileDiff[];
  staticFindings: Finding[];
  astContexts: EnclosingContext[];
  customInstructions?: string;
}

export interface RawLLMFinding {
  file: string;
  line_start: number;
  line_end: number;
  severity: Severity;
  category: Category;
  title: string;
  explanation: string;
  suggested_fix?: string;
  confidence: number;
  code_snippet?: string;
  rule_id?: string;
  is_static_enrichment?: boolean;
}

export interface LLMReviewResponse {
  findings: RawLLMFinding[];
  overall_summary?: string;
}

export interface LLMClientConfig {
  apiKey?: string;
  model?: string;
  triageModel?: string;
  maxTokens?: number;
  temperature?: number;
}
