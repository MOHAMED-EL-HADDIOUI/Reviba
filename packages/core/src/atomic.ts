import * as fs from 'node:fs';
import * as path from 'node:path';
import * as crypto from 'node:crypto';

/**
 * Crash- and concurrency-safe file primitives for Reviba's local state
 * (state.json dismissals, history log pruning, response cache).
 *
 * Writes are atomic (temp file in the same directory + rename), so a
 * concurrent reader never sees a torn file. Multi-step read-modify-write
 * sequences additionally take an exclusive lock directory
 * (`fs.mkdirSync` is atomic on POSIX and Windows); stale locks (crashed
 * holders) expire by mtime. Everything is synchronous — matching the
 * callers — and best-effort: lock acquisition failure after retries throws,
 * so callers can decide to fail closed.
 */

/** Write a file atomically via temp + rename (same directory = same volume). */
export function atomicWriteFileSync(filePath: string, content: string | Buffer): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(
    dir,
    `.tmp-${process.pid}-${crypto.randomBytes(6).toString('hex')}`
  );
  try {
    // Owner-only permissions: state, cache, and config can carry finding
    // titles/snippets that echo secrets. (No-op where the OS ignores modes.)
    fs.writeFileSync(tmp, content, { mode: 0o600 });
    fs.renameSync(tmp, filePath);
  } catch (err) {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
      // Ignore cleanup failures; report the original error.
    }
    throw err;
  }
}

export interface LockOptions {
  /** Consider a lock stale (crashed holder) after this many ms. Default 10000. */
  staleMs?: number;
  /** How many times to retry acquiring a held lock. Default 20. */
  retries?: number;
  /** Base delay between retries in ms (linear backoff). Default 25. */
  retryDelayMs?: number;
}

function sleepSync(ms: number): void {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    // Busy-wait: sub-50ms lock polling only; keeps the API sync for callers.
  }
}

function lockIsStale(lockPath: string, staleMs: number): boolean {
  try {
    const stat = fs.statSync(lockPath);
    return Date.now() - stat.mtimeMs > staleMs;
  } catch {
    return false;
  }
}

/**
 * Run `fn` while holding an exclusive lock named `name` inside `dir`.
 * Throws if the lock cannot be acquired within the retry budget.
 */
export function withFileLock<T>(
  dir: string,
  name: string,
  fn: () => T,
  opts: LockOptions = {}
): T {
  const { staleMs = 10000, retries = 20, retryDelayMs = 25 } = opts;
  fs.mkdirSync(dir, { recursive: true });
  const lockPath = path.join(dir, `.lock-${name}`);

  let acquired = false;
  let attempts = 0;
  while (!acquired) {
    try {
      fs.mkdirSync(lockPath);
      acquired = true;
    } catch (err: unknown) {
      const code = (err as { code?: string }).code;
      if (code !== 'EEXIST') {
        throw err;
      }
      if (lockIsStale(lockPath, staleMs)) {
        try {
          fs.rmSync(lockPath, { recursive: true, force: true });
        } catch {
          // Fall through to retry.
        }
        continue;
      }
      attempts++;
      if (attempts > retries) {
        throw new Error(
          `Timed out acquiring lock "${name}" in ${dir} after ${retries} retries. ` +
            `Another Reviba process may be writing state; retry the command.`
        );
      }
      sleepSync(retryDelayMs * attempts);
    }
  }

  try {
    return fn();
  } finally {
    try {
      fs.rmSync(lockPath, { recursive: true, force: true });
    } catch {
      // Lock release is best-effort; staleness expiry covers leftovers.
    }
  }
}
