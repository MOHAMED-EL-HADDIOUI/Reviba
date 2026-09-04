/**
 * Minimal levelled logger for library diagnostics (pipeline, analyzers,
 * resilience). Presentation output (reports, banners, results) stays on
 * `console` in the CLI layer — this is for operational messages only.
 *
 * Level resolution: explicit setLogLevel() > REVIBA_LOG_LEVEL env > 'warn'
 * (preserves historical behavior of always showing warnings).
 * `--verbose` maps to 'debug', `--quiet` maps to 'error' (CLI wiring).
 */

export type LogLevel = 'debug' | 'info' | 'warn' | 'error' | 'silent';

const ORDER: Record<LogLevel, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
  silent: 4,
};

let explicitLevel: LogLevel | undefined;

function envLevel(): LogLevel | undefined {
  const raw = (process.env.REVIBA_LOG_LEVEL || '').toLowerCase();
  if (raw === 'debug' || raw === 'info' || raw === 'warn' || raw === 'error' || raw === 'silent') {
    return raw;
  }
  return undefined;
}

export function setLogLevel(level: LogLevel): void {
  explicitLevel = level;
}

export function resetLogLevel(): void {
  explicitLevel = undefined;
}

export function getLogLevel(): LogLevel {
  return explicitLevel ?? envLevel() ?? 'warn';
}

function enabled(level: LogLevel): boolean {
  return ORDER[level] >= ORDER[getLogLevel()];
}

function emit(consoleFn: (...args: unknown[]) => void, prefix: string, args: unknown[]): void {
  try {
    consoleFn(`[Reviba ${prefix}]`, ...args);
  } catch {
    // Logging must never break a review.
  }
}

export const logger = {
  debug: (...args: unknown[]): void => {
    if (enabled('debug')) {
      emit(console.debug, 'Debug', args);
    }
  },
  info: (...args: unknown[]): void => {
    if (enabled('info')) {
      emit(console.log, 'Info', args);
    }
  },
  warn: (...args: unknown[]): void => {
    if (enabled('warn')) {
      emit(console.warn, 'Warning', args);
    }
  },
  error: (...args: unknown[]): void => {
    if (enabled('error')) {
      emit(console.error, 'Error', args);
    }
  },
};
