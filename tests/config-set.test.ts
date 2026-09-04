import { describe, it, expect } from 'vitest';
import {
  parseConfigValue,
  getConfigValue,
  setConfigValue,
} from '../packages/cli/src/configCmd.js';

describe('parseConfigValue', () => {
  it('parses JSON literals, falls back to string', () => {
    expect(parseConfigValue('warning')).toBe('warning');
    expect(parseConfigValue('0.8')).toBe(0.8);
    expect(parseConfigValue('true')).toBe(true);
    expect(parseConfigValue('["a","b"]')).toEqual(['a', 'b']);
    expect(parseConfigValue('not json {')).toBe('not json {');
  });
});

describe('getConfigValue', () => {
  it('reads nested dot-paths, undefined when missing', () => {
    const cfg = { timeouts: { llmMs: 90000 }, minSeverity: 'warning' };
    expect(getConfigValue(cfg, 'timeouts.llmMs')).toBe(90000);
    expect(getConfigValue(cfg, 'minSeverity')).toBe('warning');
    expect(getConfigValue(cfg, 'timeouts.missing')).toBeUndefined();
    expect(getConfigValue(cfg, '')).toBeUndefined();
  });
});

describe('setConfigValue', () => {
  it('sets top-level and nested values, creating objects', () => {
    const cfg: Record<string, unknown> = {};
    expect(setConfigValue(cfg, 'minSeverity', 'warning')).toEqual({ ok: true });
    expect(setConfigValue(cfg, 'timeouts.llmMs', '90000')).toEqual({ ok: true });
    expect(cfg).toMatchObject({ minSeverity: 'warning', timeouts: { llmMs: 90000 } });
  });

  it('rejects schema violations without mutating semantics', () => {
    const cfg: Record<string, unknown> = { confidenceThreshold: 0.6 };
    const res = setConfigValue(cfg, 'confidenceThreshold', '1.5');
    expect(res.ok).toBe(false);
    expect(res.error).toContain('confidenceThreshold');
  });

  it('refuses credential-like keys', () => {
    const cfg: Record<string, unknown> = {};
    for (const key of ['apiKey', 'ANTHROPIC_API_KEY', 'authToken', 'db.password']) {
      const res = setConfigValue(cfg, key, 'obviously-fake-test-value');
      expect(res.ok).toBe(false);
      expect(res.error).toContain('environment variables');
    }
    expect(cfg).toEqual({});
  });

  it('rejects empty keys and non-object traversal', () => {
    expect(setConfigValue({}, '', 'x').ok).toBe(false);
    expect(setConfigValue({ a: 1 }, 'a.b', 'x').ok).toBe(false);
  });

  it('refuses prototype-pollution paths', () => {
    const cfg: Record<string, unknown> = {};
    for (const key of ['__proto__.polluted', 'a.__proto__.b', 'constructor.prototype.x', 'settings.prototype']) {
      const res = setConfigValue(cfg, key, 'evil');
      expect(res.ok).toBe(false);
      expect(res.error).toContain('prototype');
    }
    expect(({} as Record<string, unknown>)['polluted' as string]).toBeUndefined();
    expect(cfg).toEqual({});
  });
});
