import Anthropic from '@anthropic-ai/sdk';
import { computeFindingHash, type Finding } from '@reviba/core';
import { REVIEW_TOOL_DEFINITION, REVIEW_TOOL_NAME } from './schema.js';
import { SYSTEM_PROMPT, buildReviewUserPrompt } from './prompts.js';
import type { ReviewPromptInput, LLMReviewResponse, LLMClientConfig, RawLLMFinding } from './types.js';

export class ClaudeReviewClient {
  private client: Anthropic | null = null;
  private model: string;
  private apiKey?: string;

  constructor(config: LLMClientConfig = {}) {
    this.apiKey = config.apiKey || process.env.ANTHROPIC_API_KEY;
    this.model = config.model || process.env.ANTHROPIC_MODEL || 'claude-3-7-sonnet-20250219';

    if (this.apiKey) {
      this.client = new Anthropic({ apiKey: this.apiKey });
    }
  }

  public isAvailable(): boolean {
    return Boolean(this.client || this.apiKey);
  }

  public async review(input: ReviewPromptInput): Promise<{ findings: Finding[]; summary?: string }> {
    if (!this.client) {
      if (!this.apiKey) {
        throw new Error(
          'Anthropic API key is not configured. Please set the ANTHROPIC_API_KEY environment variable or pass --api-key.'
        );
      }
      this.client = new Anthropic({ apiKey: this.apiKey });
    }

    const userPrompt = buildReviewUserPrompt(input);

    const response = await this.client.messages.create({
      model: this.model,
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

    const toolUseBlock = response.content.find(
      (c) => c.type === 'tool_use' && c.name === REVIEW_TOOL_NAME
    );

    if (!toolUseBlock || toolUseBlock.type !== 'tool_use') {
      return { findings: [] };
    }

    const rawResponse = toolUseBlock.input as LLMReviewResponse;
    const findings: Finding[] = (rawResponse.findings || []).map((raw: RawLLMFinding) => {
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

    return {
      findings,
      summary: rawResponse.overall_summary
    };
  }
}

export class MockReviewClient {
  public async review(input: ReviewPromptInput): Promise<{ findings: Finding[]; summary?: string }> {
    // Generate simulated review findings for dry-run or testing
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
      summary: 'Automated dry-run review complete. Static findings cross-referenced.'
    };
  }
}
