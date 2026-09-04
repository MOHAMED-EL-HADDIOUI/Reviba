/**
 * Canonical AI provider + model resolution.
 *
 * Lives in core (not the llm package) so non-LLM code — notably the review
 * pipeline's response cache — resolves the EXACT same provider/model the
 * LLM clients will use. The llm package reuses these helpers instead of
 * keeping a parallel implementation.
 *
 * Precedence (documented contract, do not reorder without updating README):
 *   provider: REVIBA_PROVIDER env > explicit config > first matching API key
 *   model:    explicit config > REVIBA_MODEL env > MODEL env > provider default
 */

export type AIProviderName = "anthropic" | "openai" | "nvidia" | "google" | "custom";

export const PROVIDER_DEFAULT_MODELS: Record<AIProviderName, string> = {
  anthropic: "claude-3-7-sonnet-20250219",
  openai:    "gpt-4o",
  nvidia:    "meta/llama-3.1-70b-instruct",
  google:    "gemini-2.0-flash",
  custom:    "gpt-4o",
};

export function detectProviderName(explicit?: AIProviderName): AIProviderName {
  if (process.env.REVIBA_PROVIDER) return process.env.REVIBA_PROVIDER as AIProviderName;
  if (explicit) return explicit;
  if (process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN) return "anthropic";
  if (process.env.NVIDIA_API_KEY)    return "nvidia";
  if (process.env.GOOGLE_API_KEY)    return "google";
  if (process.env.OPENAI_API_KEY)    return "openai";
  if (process.env.REVIBA_API_KEY)    return "custom";
  return "anthropic";
}

export function resolveEffectiveModel(opts?: {
  provider?: AIProviderName;
  model?: string;
}): string {
  if (opts?.model) return opts.model;
  if (process.env.REVIBA_MODEL) return process.env.REVIBA_MODEL;
  if (process.env.MODEL) return process.env.MODEL;
  return PROVIDER_DEFAULT_MODELS[detectProviderName(opts?.provider)];
}
