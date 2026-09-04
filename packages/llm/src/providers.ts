/**
 * Multi-provider LLM client for Reviba.
 * Uses Node.js built-in fetch (Node >=18) — zero extra dependencies.
 *
 * The user picks ONE provider — set a single API key and Reviba does the rest:
 *   "anthropic"  — Anthropic Claude via native SDK (https://api.anthropic.com)
 *   "openai"     — OpenAI GPT (https://api.openai.com/v1, OpenAI API)
 *   "nvidia"     — NVIDIA NIM (https://integrate.api.nvidia.com/v1, OpenAI-compatible API)
 *   "google"     — Google AI Gemini (https://generativelanguage.googleapis.com/v1beta/openai, OpenAI-compatible API)
 *   "custom"     — ANY custom endpoint speaking the OpenAI chat-completions API
 *                  (Ollama, vLLM, LM Studio, Together AI, OpenRouter, self-hosted, ...)
 *
 * Auto-detection order:
 *   REVIBA_PROVIDER env  >  config.provider  >  first matching API key in env
 *   (config.provider is undefined unless the user sets it, so env keys win by default)
 *
 * Required env vars per provider:
 *   anthropic : ANTHROPIC_API_KEY (or ANTHROPIC_AUTH_TOKEN for Anthropic-compatible
 *               gateways) + optional ANTHROPIC_BASE_URL (e.g. https://api.tokenrouter.com)
 *   openai    : OPENAI_API_KEY
 *   nvidia    : NVIDIA_API_KEY (+ optional NVIDIA_BASE_URL override)
 *   google    : GOOGLE_API_KEY (+ optional GOOGLE_BASE_URL override)
 *   custom    : REVIBA_API_KEY + REVIBA_BASE_URL (+ optional REVIBA_MODEL)
 *
 * Model override (all providers): explicit config > REVIBA_MODEL > MODEL > provider default.
 * Example — Anthropic-compatible gateway (TokenRouter) serving a third-party model:
 *   ANTHROPIC_BASE_URL="https://api.tokenrouter.com"
 *   ANTHROPIC_AUTH_TOKEN="<gateway-token>"
 *   MODEL="z-ai/glm-5.3-free"
 */

import { withRetry } from "./resilience.js";
import type { ReviewPromptInput, LLMClientConfig, RawLLMFinding, LLMReviewResponse } from "./types.js";
import type { LLMReviewResult } from "./client.js";
import { buildReviewUserPrompt, SYSTEM_PROMPT, PROMPT_VERSION } from "./prompts.js";
import { computeFindingHash } from "@reviba/core";
import type { FileDiff, Finding } from "@reviba/core";
// Canonical provider/model resolution lives in core so the pipeline cache
// keys on the exact model the clients use. Reused here, not duplicated.
import {
  detectProviderName,
  resolveEffectiveModel,
  PROVIDER_DEFAULT_MODELS,
  type AIProviderName,
} from "@reviba/core";

// ─── Types ────────────────────────────────────────────────────────────────────

export type ProviderName = AIProviderName;

export interface ProviderConfig extends LLMClientConfig {
  provider?: ProviderName;
  baseUrl?: string;
  batchTokenLimit?: number;
}

// ─── Provider metadata ────────────────────────────────────────────────────────
// Model defaults are canonical in core (PROVIDER_DEFAULT_MODELS); only
// transport base URLs live here.

const PROVIDER_DEFAULTS: Record<ProviderName, { model: string; baseUrl: string }> = {
  anthropic: {
    model:   PROVIDER_DEFAULT_MODELS.anthropic,
    baseUrl: "https://api.anthropic.com/v1",         // unused (native SDK handles this)
  },
  openai: {
    model:   PROVIDER_DEFAULT_MODELS.openai,
    baseUrl: "https://api.openai.com/v1",
  },
  nvidia: {
    model:   PROVIDER_DEFAULT_MODELS.nvidia,
    baseUrl: "https://integrate.api.nvidia.com/v1",
  },
  google: {
    model:   PROVIDER_DEFAULT_MODELS.google,
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
  },
  custom: {
    model:   PROVIDER_DEFAULT_MODELS.custom,
    baseUrl: "http://localhost:11434/v1",            // Ollama-style default
  },
};

/** Cost per 1M tokens (input, output) in USD */
const COST_TABLE: Array<[string, number, number]> = [
  // Anthropic
  ["claude-3-7-sonnet",               3.0,  15.0],
  ["claude-3-5-sonnet",               3.0,  15.0],
  ["claude-3-5-haiku",                0.8,   4.0],
  ["claude-3-opus",                  15.0,  75.0],
  // OpenAI
  ["gpt-4o-mini",                     0.15,  0.6],
  ["gpt-4o",                          2.5,  10.0],
  ["gpt-4-turbo",                    10.0,  30.0],
  ["o1-mini",                         3.0,  12.0],
  ["o1",                             15.0,  60.0],
  // Google
  ["gemini-2.0-flash",                0.075, 0.3],
  ["gemini-1.5-flash",                0.075, 0.3],
  ["gemini-1.5-pro",                  1.25,  5.0],
  // NVIDIA NIM (approximate)
  ["llama-3.1-70b",                   0.35,  0.40],
  ["llama-3.1-8b",                    0.10,  0.10],
  ["mixtral-8x22b",                   0.60,  0.60],
];

function estimateCost(model: string, inTok: number, outTok: number): number {
  const m = model.toLowerCase();
  const row = COST_TABLE.find(([k]) => m.includes(k));
  const [, inRate, outRate] = row ?? ["", 3.0, 15.0];
  return Math.round(((inTok / 1e6) * inRate + (outTok / 1e6) * outRate) * 10000) / 10000;
}

// ─── Provider / key resolution ────────────────────────────────────────────────
// Provider detection and model resolution are canonical in core
// (detectProviderName / resolveEffectiveModel) — thin wrappers here preserve
// the local names used throughout this module.

function detectProvider(explicit?: ProviderName): ProviderName {
  return detectProviderName(explicit);
}

function resolveApiKey(provider: ProviderName, explicit?: string): string {
  if (explicit) return explicit;
  const envMap: Record<ProviderName, string | undefined> = {
    anthropic: process.env.ANTHROPIC_API_KEY ?? process.env.ANTHROPIC_AUTH_TOKEN,
    openai:    process.env.OPENAI_API_KEY,
    nvidia:    process.env.NVIDIA_API_KEY,
    google:    process.env.GOOGLE_API_KEY,
    custom:    process.env.REVIBA_API_KEY,
  };
  return envMap[provider] ?? "";
}

function resolveBaseUrl(provider: ProviderName, explicit?: string): string {
  if (explicit) return explicit;
  if (provider === "anthropic" && process.env.ANTHROPIC_BASE_URL) return process.env.ANTHROPIC_BASE_URL;
  if (process.env.REVIBA_BASE_URL) return process.env.REVIBA_BASE_URL;
  if (provider === "nvidia" && process.env.NVIDIA_BASE_URL) return process.env.NVIDIA_BASE_URL;
  if (provider === "google"  && process.env.GOOGLE_BASE_URL)  return process.env.GOOGLE_BASE_URL;
  return PROVIDER_DEFAULTS[provider].baseUrl;
}

function resolveModel(provider: ProviderName, explicit?: string): string {
  return resolveEffectiveModel({ provider, model: explicit });
}

// ─── OpenAI-compatible tool schema ────────────────────────────────────────────

const OPENAI_REVIEW_TOOL = {
  type: "function" as const,
  function: {
    name: "submit_code_review",
    description: "Submit structured, severity-ranked code review findings for the git diff.",
    parameters: {
      type: "object",
      properties: {
        overall_summary: { type: "string", description: "2-3 sentence PR quality summary." },
        findings: {
          type: "array",
          items: {
            type: "object",
            properties: {
              file:                 { type: "string" },
              line_start:           { type: "integer" },
              line_end:             { type: "integer" },
              severity:             { type: "string", enum: ["critical","warning","suggestion"] },
              category:             { type: "string", enum: ["bug","security","performance","style","maintainability"] },
              title:                { type: "string" },
              explanation:          { type: "string" },
              suggested_fix:        { type: "string" },
              confidence:           { type: "number", minimum: 0, maximum: 1 },
              code_snippet:         { type: "string" },
              rule_id:              { type: "string" },
              is_static_enrichment: { type: "boolean" },
            },
            required: ["file","line_start","line_end","severity","category","title","explanation","confidence"],
          },
        },
      },
      required: ["findings"],
    },
  },
};

// ─── OpenAI-compatible fetch client ───────────────────────────────────────────

interface OAIMessage   { role: string; content: string }
interface OAIToolCall  { id: string; type: string; function: { name: string; arguments: string } }
interface OAIChoice    { message: { role: string; content: string | null; tool_calls?: OAIToolCall[] } }
interface OAIResponse  { choices: OAIChoice[]; usage?: { prompt_tokens: number; completion_tokens: number } }

async function callOpenAICompat(
  baseUrl: string,
  apiKey: string,
  model: string,
  messages: OAIMessage[],
  tools: typeof OPENAI_REVIEW_TOOL[]
): Promise<OAIResponse> {
  const url = `${baseUrl.replace(/\/$/, "")}/chat/completions`;
  const body = {
    model,
    max_tokens: 4096,
    messages,
    tools,
    tool_choice: { type: "function", function: { name: "submit_code_review" } },
  };

  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type":  "application/json",
      "Authorization": `Bearer ${apiKey}`,
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => res.statusText);
    throw new Error(`[Reviba LLM] ${model} @ ${baseUrl} → ${res.status}: ${text}`);
  }

  return res.json() as Promise<OAIResponse>;
}

// ─── Main provider-agnostic client ────────────────────────────────────────────

/**
 * UniversalReviewClient works with ANY OpenAI-compatible provider.
 * For Anthropic, it delegates to ClaudeReviewClient (native SDK).
 */
export class UniversalReviewClient {
  public readonly provider: ProviderName;
  private model: string;
  private apiKey: string;
  private baseUrl: string;
  private batchTokenLimit: number;

  constructor(cfg: ProviderConfig = {}) {
    this.provider       = detectProvider(cfg.provider);
    this.model          = resolveModel(this.provider, cfg.model);
    this.apiKey         = resolveApiKey(this.provider, cfg.apiKey);
    this.baseUrl        = resolveBaseUrl(this.provider, cfg.baseUrl);
    this.batchTokenLimit = cfg.batchTokenLimit ?? 15000;
  }

  public isAvailable(): boolean {
    return Boolean(this.apiKey);
  }

  /** Exposed for diagnostics (`reviba doctor`) and logging. */
  public describe(): { provider: ProviderName; model: string; baseUrl: string; hasKey: boolean } {
    return { provider: this.provider, model: this.model, baseUrl: this.baseUrl, hasKey: this.isAvailable() };
  }

  public async review(
    input: ReviewPromptInput,
    opts?: { model?: string }
  ): Promise<LLMReviewResult> {
    // Per-call override powers the triage-then-confirm pipeline.
    const model = opts?.model ?? this.model;
    // Delegate Anthropic calls to the native Claude client (already handles tool use),
    // forwarding any user-configured gateway base URL (explicit --base-url,
    // ANTHROPIC_BASE_URL, or REVIBA_BASE_URL — e.g. TokenRouter).
    // NB: never forward PROVIDER_DEFAULTS.anthropic.baseUrl: it carries a `/v1`
    // suffix while the Anthropic SDK appends `/v1/...` paths itself
    // (`/v1/v1/messages`). `undefined` keeps the SDK default.
    if (this.provider === "anthropic") {
      const { ClaudeReviewClient } = await import("./client.js");
      const gatewayBaseUrl =
        this.baseUrl !== PROVIDER_DEFAULTS.anthropic.baseUrl ? this.baseUrl : undefined;
      const claude = new ClaudeReviewClient({
        apiKey: this.apiKey,
        model,
        baseUrl: gatewayBaseUrl,
        batchTokenLimit: this.batchTokenLimit,
      });
      return claude.review(input);
    }

    // All other providers via OpenAI-compatible chat completions
    const batches = this.partitionIntoBatches(input.files);
    const allFindings: Finding[] = [];
    const summaries: string[] = [];
    let inTokens = 0;
    let outTokens = 0;

    for (const batchFiles of batches) {
      const batchPaths = batchFiles.map((f) =>
        (f.to || f.from || "").replace(/^[ab]\//, "").replace(/\\/g, "/")
      );
      const batchStatic = input.staticFindings.filter((sf) =>
        batchPaths.includes(sf.file.replace(/\\/g, "/"))
      );
      const batchAst = input.astContexts.filter((ac) =>
        batchPaths.includes(ac.file.replace(/\\/g, "/"))
      );

      const userPrompt = buildReviewUserPrompt({
        ...input,
        files: batchFiles,
        staticFindings: batchStatic,
        astContexts: batchAst,
      });

      const response = await withRetry(() =>
        callOpenAICompat(
          this.baseUrl,
          this.apiKey,
          model,
          [
            { role: "system", content: SYSTEM_PROMPT },
            { role: "user",   content: userPrompt },
          ],
          [OPENAI_REVIEW_TOOL]
        )
      );

      inTokens  += response.usage?.prompt_tokens     ?? 0;
      outTokens += response.usage?.completion_tokens ?? 0;

      const toolArgs = response.choices[0]?.message?.tool_calls?.[0]?.function?.arguments;
      if (!toolArgs) continue;

      let raw: LLMReviewResponse;
      try { raw = JSON.parse(toolArgs) as LLMReviewResponse; }
      catch { continue; }

      if (raw.overall_summary) summaries.push(raw.overall_summary);

      for (const r of raw.findings ?? []) {
        const id = computeFindingHash(r.file, r.line_start, r.category, r.rule_id ?? r.title);
        allFindings.push({
          id,
          file:          r.file.replace(/\\/g, "/"),
          line_start:    Number(r.line_start) || 1,
          line_end:      Number(r.line_end)   || Number(r.line_start) || 1,
          severity:      r.severity,
          category:      r.category,
          title:         r.title,
          explanation:   r.explanation,
          suggested_fix: r.suggested_fix,
          confidence:    Math.max(0, Math.min(1, Number(r.confidence) || 0.8)),
          // NB: `this.provider` is narrowed here to openai|nvidia|google|custom
          // (anthropic returns early via ClaudeReviewClient above).
          source:        r.is_static_enrichment ? "hybrid" : this.provider,
          rule_id:       r.rule_id,
          code_snippet:  r.code_snippet,
          status:        "active",
        } satisfies Finding);
      }
    }

    return {
      findings: allFindings,
      summary:  summaries.join(" "),
      usage: {
        inputTokens:      inTokens,
        outputTokens:     outTokens,
        estimatedCostUsd: estimateCost(model, inTokens, outTokens),
        promptVersion:    PROMPT_VERSION,
      },
    };
  }

  private partitionIntoBatches(files: FileDiff[]): FileDiff[][] {
    if (files.length <= 1) return [files];
    const maxChars = this.batchTokenLimit * 4;
    const out: FileDiff[][] = [];
    let cur: FileDiff[] = [], chars = 0;
    for (const f of files) {
      const fc = f.hunks.reduce((a, h) => a + h.lines.reduce((b, l) => b + l.length, 0), 0);
      if (cur.length && chars + fc > maxChars) { out.push(cur); cur = [f]; chars = fc; }
      else { cur.push(f); chars += fc; }
    }
    if (cur.length) out.push(cur);
    return out;
  }
}
