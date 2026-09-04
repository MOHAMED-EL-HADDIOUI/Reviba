import { describe, it, expect, vi } from 'vitest';
import {
  FallbackReviewClient,
  parseFallbackProviders,
  isRetryableProviderError,
  type FallbackCandidate,
  type LLMReviewResult,
  type ReviewPromptInput,
} from '../packages/llm/src/index.js';
import type { Finding } from '../packages/core/src/index.js';

function emptyInput(): ReviewPromptInput {
  return { diffText: '', files: [], staticFindings: [], astContexts: [] };
}

function okFinding(): Finding {
  return {
    id: 'candidate-ok-1',
    file: 'app.py',
    line_start: 1,
    line_end: 1,
    severity: 'warning',
    category: 'bug',
    title: 'Candidate finding',
    explanation: 'Proposed by stub',
    confidence: 0.8,
    source: 'claude',
    status: 'active',
  };
}

function okResult(): LLMReviewResult {
  return { findings: [okFinding()] };
}

type ReviewImpl = (
  input: ReviewPromptInput,
  opts?: { model?: string }
) => Promise<LLMReviewResult>;

function stubCandidate(name: string, impl: ReviewImpl, available = true): FallbackCandidate {
  return { provider: name, isAvailable: () => available, review: vi.fn(impl) };
}

describe('isRetryableProviderError', () => {
  it('retries transport/server faults, fails fast on auth/client errors', () => {
    expect(isRetryableProviderError({ status: 429 })).toBe(true);
    expect(isRetryableProviderError({ status: 503 })).toBe(true);
    expect(isRetryableProviderError({ statusCode: 529 })).toBe(true);
    expect(isRetryableProviderError(new Error('fetch failed'))).toBe(true);
    expect(isRetryableProviderError({ status: 401 })).toBe(false);
    expect(isRetryableProviderError({ status: 400 })).toBe(false);
    expect(isRetryableProviderError(new Error('bad request'))).toBe(false);
    expect(isRetryableProviderError(null)).toBe(false);
  });
});

describe('parseFallbackProviders', () => {
  it('parses, dedupes, and drops unknown names', () => {
    expect(parseFallbackProviders(undefined)).toEqual([]);
    expect(parseFallbackProviders('')).toEqual([]);
    expect(parseFallbackProviders('openai, google,openai')).toEqual(['openai', 'google']);
    expect(parseFallbackProviders('openai, wat')).toEqual(['openai']);
  });
});

describe('FallbackReviewClient', () => {
  it('uses the first healthy candidate without touching the rest', async () => {
    const first = stubCandidate('anthropic', async () => okResult());
    const second = stubCandidate('openai', async () => okResult());
    const chain = new FallbackReviewClient([first, second]);
    await expect(chain.review(emptyInput())).resolves.toEqual(okResult());
    expect(first.review).toHaveBeenCalledTimes(1);
    expect(second.review).not.toHaveBeenCalled();
  });

  it('fails over on retryable errors and forwards model opts', async () => {
    const first = stubCandidate('anthropic', async () => {
      throw { status: 503, message: 'overloaded' };
    });
    const second = stubCandidate('openai', async (_input, opts) => {
      expect(opts).toEqual({ model: 'cheap' });
      return okResult();
    });
    const chain = new FallbackReviewClient([first, second]);
    const result = await chain.review(emptyInput(), { model: 'cheap' });
    expect(result.findings.map((f) => f.id)).toEqual(['candidate-ok-1']);
  });

  it('fails fast on auth errors without trying backups', async () => {
    const first = stubCandidate('anthropic', async () => {
      throw { status: 401, message: 'invalid key' };
    });
    const second = stubCandidate('openai', async () => okResult());
    const chain = new FallbackReviewClient([first, second]);
    await expect(chain.review(emptyInput())).rejects.toMatchObject({ status: 401 });
    expect(second.review).not.toHaveBeenCalled();
  });

  it('skips unavailable candidates and throws when all fail', async () => {
    const down = stubCandidate(
      'nvidia',
      async () => {
        throw { status: 500 };
      },
      false
    );
    const failing = stubCandidate('google', async () => {
      throw { status: 500 };
    });
    const chain = new FallbackReviewClient([down, failing]);
    expect(chain.availableProviders).toEqual(['google']);
    await expect(chain.review(emptyInput())).rejects.toMatchObject({ status: 500 });
  });

  it('throws a clear error with zero candidates', async () => {
    const chain = new FallbackReviewClient([]);
    expect(chain.isAvailable()).toBe(false);
    await expect(chain.review(emptyInput())).rejects.toThrow(/No AI provider API key/);
  });
});
