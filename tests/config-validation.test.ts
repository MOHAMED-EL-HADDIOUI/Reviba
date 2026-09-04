import { describe, it, expect } from 'vitest';
import { validateConfig, RevibaConfigSchema } from '../packages/core/src/config.js';

describe('Config Validation', () => {
  it('passes on valid standard configuration', () => {
    const validConfig = {
      minSeverity: 'warning',
      confidenceThreshold: 0.8,
      failOnSeverity: 'critical',
      model: 'claude-3-7-sonnet-20250219',
      triageModel: 'claude-3-5-haiku-20241022',
      maxFiles: 25,
      maxDiffSize: 256000,
      cacheEnabled: true,
      redactSecrets: true,
      timeouts: {
        semgrepMs: 45000,
        eslintMs: 20000,
        llmMs: 90000
      },
      severityOverrides: {
        'rule-1': 'critical'
      },
      analyzers: {
        semgrep: { enabled: true, config: ['p/security'] },
        eslint: { enabled: false }
      },
      plugins: ['./my-plugin.js'],
      ignore: ['**/tests/**']
    };

    const res = validateConfig(validConfig);
    expect(res.valid).toBe(true);
    expect(res.errors).toBeUndefined();
  });

  it('fails with clear error message when minSeverity is invalid', () => {
    const invalidConfig = {
      minSeverity: 'urgent'
    };

    const res = validateConfig(invalidConfig);
    expect(res.valid).toBe(false);
    expect(res.errors).toBeDefined();
    expect(res.errors![0]).toContain('minSeverity');
  });

  it('fails when confidenceThreshold is out of range 0..1', () => {
    const invalidConfig = {
      confidenceThreshold: 1.5
    };

    const res = validateConfig(invalidConfig);
    expect(res.valid).toBe(false);
    expect(res.errors).toBeDefined();
    expect(res.errors![0]).toContain('confidenceThreshold');
  });

  it('fails when maxFiles is negative or zero', () => {
    const invalidConfig = {
      maxFiles: -5
    };

    const res = validateConfig(invalidConfig);
    expect(res.valid).toBe(false);
    expect(res.errors![0]).toContain('maxFiles');
  });
});
