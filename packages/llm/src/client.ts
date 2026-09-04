import Anthropic from '@anthropic-ai/sdk';
import { computeFindingHash, type Finding, type FileDiff } from '@reviba/core';
import { REVIEW_TOOL_DEFINITION, REVIEW_TOOL_NAME } from './schema.js';
import { SYSTEM_PROMPT, PROMPT_VERSION, buildReviewUserPrompt } from './prompts.js';
import type { ReviewPromptInput, LLMReviewResponse, LLMClientConfig, RawLLMFinding } from './types.js';
import { withRetry } from './resilience.js';

export interface LLMReviewResult {
  findings: Finding[];
  summary?: string;
  usage?: {
    inputTokens: number;
    outputTokens: number;
    estimatedCostUsd: number;
    promptVersion?: string;
  };
}

export class ClaudeReviewClient {
  private client: Anthropic | null = null;
  private model: string;
  private triageModel?: string;
  private apiKey?: string;
  private baseUrl?: string;
  private batchTokenLimit: number;

  constructor(config: LLMClientConfig & { batchTokenLimit?: number; baseUrl?: string } = {}) {
    // Key: explicit > ANTHROPIC_API_KEY > ANTHROPIC_AUTH_TOKEN (Anthropic-compatible
    // gateways such as TokenRouter accept either).
    this.apiKey = config.apiKey || process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN;
    // Model: explicit > ANTHROPIC_MODEL > REVIBA_MODEL > MODEL (generic gateway var) > default.
    this.model = config.model || process.env.ANTHROPIC_MODEL || process.env.REVIBA_MODEL || process.env.MODEL || 'claude-3-7-sonnet-20250219';
    // Base URL: explicit > ANTHROPIC_BASE_URL (e.g. https://api.tokenrouter.com) > SDK default.
    this.baseUrl = config.baseUrl || process.env.ANTHROPIC_BASE_URL || undefined;
    this.triageModel = config.triageModel;
    this.batchTokenLimit = config.batchTokenLimit || 15000;

    if (this.apiKey) {
      this.client = this.createSdkClient(this.apiKey);
    }
  }

  private createSdkClient(apiKey: string): Anthropic {
    return new Anthropic({ apiKey, baseURL: this.baseUrl });
  }

  public isAvailable(): boolean {
    return Boolean(this.client || this.apiKey);
  }

  public async review(
    input: ReviewPromptInput,
    opts?: { model?: string }
  ): Promise<LLMReviewResult> {
    if (!this.client) {
      if (!this.apiKey) {
        throw new Error(
          'Anthropic API key is not configured. Please set the ANTHROPIC_API_KEY (or ANTHROPIC_AUTH_TOKEN for Anthropic-compatible gateways) environment variable or pass --api-key.'
        );
      }
      this.client = this.createSdkClient(this.apiKey);
    }

    // Per-call override powers the triage-then-confirm pipeline.
    const model = opts?.model ?? this.model;

    // Partition files into batches fitting within batchTokenLimit (approx 4 chars/token)
    const batches = this.partitionIntoBatches(input.files);
    const allFindings: Finding[] = [];
    const summaries: string[] = [];
    let totalInputTokens = 0;
    let totalOutputTokens = 0;

    for (const batchFiles of batches) {
      const batchFilePaths = batchFiles.map((f) =>
        (f.to || f.from || '').replace(/^[ab]\//, '').replace(/\\/g, '/')
      );
      const batchStatic = input.staticFindings.filter((sf) =>
        batchFilePaths.includes(sf.file.replace(/\\/g, '/'))
      );
      const batchAst = input.astContexts.filter((ac) =>
        batchFilePaths.includes(ac.file.replace(/\\/g, '/'))
      );

      const userPrompt = buildReviewUserPrompt({
        ...input,
        files: batchFiles,
        staticFindings: batchStatic,
        astContexts: batchAst
      });

      const response = await withRetry(async () => {
        return this.client!.messages.create({
          model,
          max_tokens: 4096,
          system: SYSTEM_PROMPT,
          messages: [
            {
              role: 'user',
              content: userPrompt
            }
          ],
          tools: [REVIEW_TOOL_DEFINITION],
          tool_choice: { type: 'tool', name: REVIEW_TOOL_NAME }
        });
      });

      if (response.usage) {
        totalInputTokens += response.usage.input_tokens || 0;
        totalOutputTokens += response.usage.output_tokens || 0;
      }

      const toolUseBlock = response.content.find(
        (c) => c.type === 'tool_use' && c.name === REVIEW_TOOL_NAME
      );

      if (toolUseBlock && toolUseBlock.type === 'tool_use') {
        const rawResponse = toolUseBlock.input as LLMReviewResponse;
        if (rawResponse.overall_summary) {
          summaries.push(rawResponse.overall_summary);
        }

        const batchFindings: Finding[] = (rawResponse.findings || []).map((raw: RawLLMFinding) => {
          const source = raw.is_static_enrichment ? 'hybrid' : 'claude';
          const id = computeFindingHash(
            raw.file,
            raw.line_start,
            raw.category,
            raw.rule_id || raw.title
          );

          return {
            id,
            file: raw.file.replace(/\\/g, '/'),
            line_start: Number(raw.line_start) || 1,
            line_end: Number(raw.line_end) || Number(raw.line_start) || 1,
            severity: raw.severity,
            category: raw.category,
            title: raw.title,
            explanation: raw.explanation,
            suggested_fix: raw.suggested_fix,
            confidence: Math.max(0, Math.min(1, Number(raw.confidence) || 0.8)),
            source,
            rule_id: raw.rule_id,
            code_snippet: raw.code_snippet,
            status: 'active'
          };
        });

        allFindings.push(...batchFindings);
      }
    }

    const estimatedCostUsd = this.calculateCost(
      model,
      totalInputTokens,
      totalOutputTokens
    );

    return {
      findings: allFindings,
      summary: summaries.join(' '),
      usage: {
        inputTokens: totalInputTokens,
        outputTokens: totalOutputTokens,
        estimatedCostUsd,
        promptVersion: PROMPT_VERSION
      }
    };
  }

  private partitionIntoBatches(files: FileDiff[]): FileDiff[][] {
    if (files.length <= 1) {
      return [files];
    }

    const maxChars = this.batchTokenLimit * 4;
    const batches: FileDiff[][] = [];
    let currentBatch: FileDiff[] = [];
    let currentChars = 0;

    for (const f of files) {
      const fileChars = f.hunks.reduce(
        (acc, h) => acc + h.lines.reduce((lAcc, l) => lAcc + l.length, 0),
        0
      );

      if (currentBatch.length > 0 && currentChars + fileChars > maxChars) {
        batches.push(currentBatch);
        currentBatch = [f];
        currentChars = fileChars;
      } else {
        currentBatch.push(f);
        currentChars += fileChars;
      }
    }

    if (currentBatch.length > 0) {
      batches.push(currentBatch);
    }

    return batches;
  }

  private calculateCost(model: string, inTokens: number, outTokens: number): number {
    let inPerMillion = 3.0;
    let outPerMillion = 15.0;

    const lower = model.toLowerCase();
    if (lower.includes('haiku')) {
      inPerMillion = 0.8;
      outPerMillion = 4.0;
    } else if (lower.includes('opus')) {
      inPerMillion = 15.0;
      outPerMillion = 75.0;
    }

    const cost = (inTokens / 1_000_000) * inPerMillion + (outTokens / 1_000_000) * outPerMillion;
    return Math.round(cost * 10000) / 10000;
  }
}

export class MockReviewClient {
  public async review(
    input: ReviewPromptInput,
    _opts?: { model?: string }
  ): Promise<LLMReviewResult> {
    const findings: Finding[] = [];

    // Synthesize enrichment of static findings
    for (const sf of input.staticFindings) {
      findings.push({
        ...sf,
        source: 'hybrid',
        confidence: 0.95,
        explanation: `[Verified by Reviba reasoning] ${sf.explanation}. This introduces a real vulnerability under concurrent conditions.`
      });
    }

    return {
      findings,
      summary: 'Automated dry-run review complete. Static findings cross-referenced.',
      usage: {
        inputTokens: 420,
        outputTokens: 110,
        estimatedCostUsd: 0.0029,
        promptVersion: PROMPT_VERSION
      }
    };
  }
}
