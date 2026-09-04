import { describe, it, expect, vi } from 'vitest';
import { withRetry } from '../packages/llm/src/resilience.js';

describe('withRetry', () => {
  it('returns value immediately on success', async () => {
    const fn = vi.fn().mockResolvedValue('ok');
    const res = await withRetry(fn, { maxRetries: 3, baseDelayMs: 10 });
    expect(res).toBe('ok');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('retries on rate limit (429) and succeeds', async () => {
    let callCount = 0;
    const fn = vi.fn().mockImplementation(async () => {
      callCount++;
      if (callCount === 1) {
        const err = new Error('Rate limit exceeded') as any;
        err.status = 429;
        throw err;
      }
      return 'recovered';
    });

    const res = await withRetry(fn, { maxRetries: 2, baseDelayMs: 10 });
    expect(res).toBe('recovered');
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('retries on 503 service unavailable and succeeds', async () => {
    let callCount = 0;
    const fn = vi.fn().mockImplementation(async () => {
      callCount++;
      if (callCount === 1) {
        const err = new Error('Service Unavailable') as any;
        err.status = 503;
        throw err;
      }
      return 'recovered-503';
    });

    const res = await withRetry(fn, { maxRetries: 2, baseDelayMs: 10 });
    expect(res).toBe('recovered-503');
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('throws non-retryable 400 error immediately without retrying', async () => {
    const fn = vi.fn().mockImplementation(async () => {
      const err = new Error('Invalid request parameters') as any;
      err.status = 400;
      throw err;
    });

    await expect(withRetry(fn, { maxRetries: 3, baseDelayMs: 10 })).rejects.toThrow('Invalid request parameters');
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
