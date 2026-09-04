import { logger } from '@reviba/core';

export interface RetryOptions {
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
}

export async function withRetry<T>(
  operation: () => Promise<T>,
  options: RetryOptions = {}
): Promise<T> {
  const maxRetries = options.maxRetries ?? 3;
  const baseDelayMs = options.baseDelayMs ?? 1000;
  const maxDelayMs = options.maxDelayMs ?? 10000;

  let attempt = 0;

  while (true) {
    try {
      return await operation();
    } catch (err: unknown) {
      attempt++;
      if (attempt > maxRetries) {
        throw err;
      }

      const isRetryable = checkIfRetryable(err);
      if (!isRetryable) {
        throw err;
      }

      // Check for explicit retry-after header if provided by API error
      let delay = baseDelayMs * Math.pow(2, attempt - 1);
      const retryAfterSec = extractRetryAfter(err);
      if (retryAfterSec !== null && retryAfterSec > 0) {
        delay = retryAfterSec * 1000;
      } else {
        // Add random jitter +/- 20%
        const jitter = delay * (Math.random() * 0.4 - 0.2);
        delay = Math.min(maxDelayMs, delay + jitter);
      }

      logger.warn(
        `[Resilience] Request failed with retryable error (attempt ${attempt}/${maxRetries}). Retrying in ${Math.round(delay)}ms...`
      );
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}

/**
 * Whether an LLM call failure is worth retrying or failing over to another
 * provider: transport errors, rate limits, and 5xx/overloaded statuses.
 * Auth errors (401/403), bad requests (400), and unknown shapes fail fast —
 * retrying them (or spraying the same bad key at backup endpoints) is wrong.
 */
export function isRetryableProviderError(err: unknown): boolean {
  return checkIfRetryable(err);
}

function checkIfRetryable(err: unknown): boolean {
  if (!err || typeof err !== 'object') {
    return false;
  }

  const status = (err as { status?: number; statusCode?: number }).status ||
                 (err as { status?: number; statusCode?: number }).statusCode;

  if (status) {
    // 429 Too Many Requests, 500 Internal, 502 Bad Gateway, 503 Service Unavailable, 529 Overloaded
    if ([429, 500, 502, 503, 504, 529].includes(status)) {
      return true;
    }
  }

  const message = String((err as { message?: string }).message || '').toLowerCase();
  if (
    message.includes('rate limit') ||
    message.includes('overloaded') ||
    message.includes('econnreset') ||
    message.includes('etimedout') ||
    message.includes('fetch failed') ||
    message.includes('network')
  ) {
    return true;
  }

  return false;
}

function extractRetryAfter(err: unknown): number | null {
  if (!err || typeof err !== 'object') return null;
  const headers = (err as { headers?: Record<string, string> }).headers;
  if (headers && headers['retry-after']) {
    const sec = parseInt(headers['retry-after'], 10);
    if (!isNaN(sec)) return sec;
  }
  return null;
}
