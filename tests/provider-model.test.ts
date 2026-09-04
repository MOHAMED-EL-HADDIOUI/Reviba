import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  detectProviderName,
  resolveEffectiveModel,
  PROVIDER_DEFAULT_MODELS,
} from '../packages/core/src/ai-provider.js';

const ENV_KEYS = [
  'REVIBA_PROVIDER',
  'REVIBA_MODEL',
  'MODEL',
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'OPENAI_API_KEY',
  'NVIDIA_API_KEY',
  'GOOGLE_API_KEY',
  'REVIBA_API_KEY',
];

let saved: Record<string, string | undefined>;

beforeEach(() => {
  saved = {};
  for (const k of ENV_KEYS) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
});

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe('detectProviderName', () => {
  it('prefers REVIBA_PROVIDER, then explicit, then key order, then anthropic', () => {
    expect(detectProviderName()).toBe('anthropic');
    process.env.OPENAI_API_KEY = 'x';
    expect(detectProviderName()).toBe('openai');
    process.env.NVIDIA_API_KEY = 'x';
    expect(detectProviderName()).toBe('nvidia');
    expect(detectProviderName('google')).toBe('google');
    process.env.REVIBA_PROVIDER = 'custom';
    expect(detectProviderName('google')).toBe('custom');
  });

  it('treats ANTHROPIC_AUTH_TOKEN as anthropic', () => {
    process.env.ANTHROPIC_AUTH_TOKEN = 'x';
    expect(detectProviderName()).toBe('anthropic');
  });
});

describe('resolveEffectiveModel', () => {
  it('follows explicit > REVIBA_MODEL > MODEL > provider default', () => {
    expect(resolveEffectiveModel({})).toBe(PROVIDER_DEFAULT_MODELS.anthropic);
    expect(resolveEffectiveModel({ provider: 'nvidia' })).toBe(PROVIDER_DEFAULT_MODELS.nvidia);
    process.env.MODEL = 'env-model';
    expect(resolveEffectiveModel({})).toBe('env-model');
    process.env.REVIBA_MODEL = 'reviba-model';
    expect(resolveEffectiveModel({})).toBe('reviba-model');
    expect(resolveEffectiveModel({ model: 'explicit' })).toBe('explicit');
  });
});
