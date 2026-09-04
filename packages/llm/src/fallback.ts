import type { ReviewPromptInput, LLMClientConfig } from "./types.js";
import type { LLMReviewResult } from "./client.js";
import { isRetryableProviderError } from "./resilience.js";
import { logger } from "@reviba/core";
import { UniversalReviewClient, type ProviderName } from "./providers.js";

/**
 * One failover candidate: anything shaped like a review client.
 * UniversalReviewClient satisfies this structurally.
 */
export interface FallbackCandidate {
  readonly provider: string;
  isAvailable(): boolean;
  review(
    input: ReviewPromptInput,
    opts?: { model?: string }
  ): Promise<LLMReviewResult>;
}

/**
 * Try review clients in order, failing over to the next candidate when one
 * fails with a retryable transport/server error (5xx, 429, overload,
 * network). Auth errors (401/403), bad requests, and exhausted candidates
 * fail fast — the same bad key is never sprayed across providers.
 *
 * Note each candidate still applies its own retry policy first, so failover
 * happens after a candidate's retries are exhausted, not on first blip.
 */
export class FallbackReviewClient {
  private readonly candidates: FallbackCandidate[];

  constructor(candidates: FallbackCandidate[]) {
    this.candidates = candidates.filter((c) => c.isAvailable());
  }

  public get availableProviders(): string[] {
    return this.candidates.map((c) => c.provider);
  }

  public isAvailable(): boolean {
    return this.candidates.length > 0;
  }

  public async review(
    input: ReviewPromptInput,
    opts?: { model?: string }
  ): Promise<LLMReviewResult> {
    if (this.candidates.length === 0) {
      throw new Error(
        "No AI provider API key is configured. Set one of ANTHROPIC_API_KEY, " +
          "OPENAI_API_KEY, NVIDIA_API_KEY, GOOGLE_API_KEY, or REVIBA_API_KEY."
      );
    }

    let lastError: unknown = null;
    for (let i = 0; i < this.candidates.length; i++) {
      const candidate = this.candidates[i];
      try {
        return await candidate.review(input, opts);
      } catch (err) {
        lastError = err;
        const isLast = i === this.candidates.length - 1;
        if (!isRetryableProviderError(err) || isLast) {
          throw err;
        }
        logger.warn(
          `[Failover] Provider "${candidate.provider}" failed with a retryable error; ` +
            `trying "${this.candidates[i + 1].provider}".`
        );      }
    }
    throw lastError;
  }
}

export interface FallbackChainConfig extends LLMClientConfig {
  batchTokenLimit?: number;
  baseUrl?: string;
}

const KNOWN_PROVIDERS: ProviderName[] = ["anthropic", "openai", "nvidia", "google", "custom"];

/**
 * Parse `REVIBA_FALLBACK_PROVIDERS="openai,google"` into validated provider
 * names. Unknown entries are dropped (with a warning) so a typo degrades to
 * fewer fallbacks rather than a crash.
 */
export function parseFallbackProviders(raw: string | undefined): ProviderName[] {
  if (!raw) {
    return [];
  }
  const out: ProviderName[] = [];
  for (const part of raw.split(',')) {
    const name = part.trim().toLowerCase();
    if (!name) {
      continue;
    }
    if ((KNOWN_PROVIDERS as string[]).includes(name)) {
      if (!out.includes(name as ProviderName)) {
        out.push(name as ProviderName);
      }
    } else {
      logger.warn(`[Failover] Ignoring unknown provider "${part.trim()}" in REVIBA_FALLBACK_PROVIDERS.`);
    }
  }
  return out;
}

/**
 * Build a failover chain: primary config first, then one client per
 * fallback provider name (comma-separated `REVIBA_FALLBACK_PROVIDERS` at the
 * CLI layer). Providers without a configured key are skipped silently.
 */
export function buildFallbackChain(
  primary: FallbackChainConfig & { provider?: ProviderName },
  fallbackProviders: ProviderName[]
): FallbackReviewClient {
  const seen = new Set<string>();
  const candidates: FallbackCandidate[] = [];
  const add = (cfg: FallbackChainConfig & { provider?: ProviderName }) => {
    const client = new UniversalReviewClient(cfg);
    if (!client.isAvailable() || seen.has(client.provider)) {
      return;
    }
    seen.add(client.provider);
    candidates.push(client);
  };
  add(primary);
  for (const provider of fallbackProviders) {
    // Each fallback resolves its own env key and default model/endpoint:
    // the primary's explicit apiKey/model/baseUrl must NOT leak across
    // providers (wrong credentials on the wrong endpoint). Only the
    // provider-agnostic batch token limit carries over.
    add({ provider, batchTokenLimit: primary.batchTokenLimit });
  }
  return new FallbackReviewClient(candidates);
}
