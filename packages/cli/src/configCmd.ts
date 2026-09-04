import * as fs from 'node:fs';
import * as path from 'node:path';
import { validateConfig, atomicWriteFileSync } from '@reviba/core';

/** Config keys that look like credentials are refused — keys belong in env vars, never in files. */
const SECRET_KEY_PATTERN = /api[_-]?key|auth[_-]?token|secret|password|private[_-]?key/i;

/** Dot-path segments that would pollute Object.prototype if assigned. */
const PROTOTYPE_POLLUTION_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype']);

export function resolveConfigPath(workspaceDir: string, explicitPath?: string): string {
  return explicitPath
    ? path.resolve(workspaceDir, explicitPath)
    : path.join(workspaceDir, 'reviba.config.json');
}

export function readRawConfig(configPath: string): Record<string, unknown> {
  if (!fs.existsSync(configPath)) {
    return {};
  }
  return JSON.parse(fs.readFileSync(configPath, 'utf-8')) as Record<string, unknown>;
}

/** Parse a CLI value: JSON literals first (numbers, booleans, objects), else plain string. */
export function parseConfigValue(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

/** Read a dot-path value (e.g. `timeouts.llmMs`) from a config object. */
export function getConfigValue(config: Record<string, unknown>, keyPath: string): unknown {
  const segments = keyPath.split('.').filter((s) => s.length > 0);
  if (segments.length === 0) {
    return undefined;
  }
  let current: unknown = config;
  for (const seg of segments) {
    if (typeof current !== 'object' || current === null) {
      return undefined;
    }
    current = (current as Record<string, unknown>)[seg];
  }
  return current;
}

export interface SetResult {
  ok: boolean;
  error?: string;
}

/**
 * Set a dot-path value on a config object. Creates missing intermediate
 * objects. Refuses credential-like keys and values that break the schema.
 * Does not write to disk — callers persist with `writeRawConfig`.
 */
export function setConfigValue(
  config: Record<string, unknown>,
  keyPath: string,
  rawValue: string
): SetResult {
  const segments = keyPath.split('.').filter((s) => s.length > 0);
  if (segments.length === 0) {
    return { ok: false, error: 'Empty configuration key.' };
  }
  if (segments.some((s) => PROTOTYPE_POLLUTION_SEGMENTS.has(s))) {
    return {
      ok: false,
      error: `Refusing key "${keyPath}": object prototype paths cannot be set via config.`,
    };
  }
  if (SECRET_KEY_PATTERN.test(keyPath)) {
    return {
      ok: false,
      error:
        `Refusing to store "${keyPath}" in reviba.config.json: API keys and secrets belong in ` +
        `environment variables (e.g. ANTHROPIC_API_KEY), never in config files.`,
    };
  }

  const value = parseConfigValue(rawValue);
  let current: Record<string, unknown> = config;
  for (let i = 0; i < segments.length - 1; i++) {
    const seg = segments[i];
    const next = current[seg];
    if (next === undefined) {
      const created: Record<string, unknown> = {};
      current[seg] = created;
      current = created;
    } else if (typeof next === 'object' && next !== null && !Array.isArray(next)) {
      current = next as Record<string, unknown>;
    } else {
      return { ok: false, error: `"${segments.slice(0, i + 1).join('.')}" is not an object — cannot set "${keyPath}".` };
    }
  }
  current[segments[segments.length - 1]] = value;

  const validation = validateConfig(config);
  if (!validation.valid) {
    return { ok: false, error: `Value rejected by schema: ${(validation.errors || []).join(', ')}` };
  }
  return { ok: true };
}

export function writeRawConfig(configPath: string, config: Record<string, unknown>): void {
  // Atomic write: a concurrent reader (watch mode, second process) never
  // sees a half-written config.
  atomicWriteFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`);
}
