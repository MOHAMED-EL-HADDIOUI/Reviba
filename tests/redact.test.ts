import { describe, it, expect } from 'vitest';
import { redactSecrets } from '../packages/core/src/redact.js';

describe('redactSecrets', () => {
  it('masks AWS access keys', () => {
    const text = 'export AWS_ACCESS_KEY_ID=AKIAIOSFODNN7EXAMPLE;';
    const result = redactSecrets(text);
    expect(result.redactedCount).toBe(1);
    expect(result.text).toBe('export AWS_ACCESS_KEY_ID=[REDACTED_AWS_KEY];');
  });

  it('masks GitHub personal access tokens', () => {
    const text = 'const token = "ghp_FAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKE12";';
    const result = redactSecrets(text);
    expect(result.redactedCount).toBeGreaterThanOrEqual(1);
    expect(result.text).toContain('[REDACTED_GITHUB_TOKEN]');
    expect(result.text).not.toContain('ghp_FAKEFAKE');
  });

  it('masks PEM private keys', () => {
    const text = `
-----BEGIN RSA PRIVATE KEY-----
MIIEowIBAAKCAQEA0Y8...fake_key_data...
-----END RSA PRIVATE KEY-----
`;
    const result = redactSecrets(text);
    expect(result.redactedCount).toBe(1);
    expect(result.text).toContain('[REDACTED_PRIVATE_KEY]');
    expect(result.text).not.toContain('fake_key_data');
  });

  it('masks Bearer tokens and generic credentials', () => {
    const text = 'Authorization: Bearer abcdef1234567890abcdef123456';
    const result = redactSecrets(text);
    expect(result.redactedCount).toBe(1);
    expect(result.text).toBe('Authorization: Bearer [REDACTED_BEARER_TOKEN]');
  });

  it('returns unchanged text if no secrets present', () => {
    const text = 'function calculateTotal(a: number, b: number): number { return a + b; }';
    const result = redactSecrets(text);
    expect(result.redactedCount).toBe(0);
    expect(result.text).toBe(text);
  });

  it('masks provider API keys (obviously-fake fixtures only)', () => {
    const cases: Array<[string, string]> = [
      ['export KEY="sk-ant-FAKEFAKEFAKEFAKEFAKE01"', '[REDACTED_ANTHROPIC_KEY]'],
      ['export KEY="sk-FAKEFAKEFAKEFAKEFAKEFAKE02"', '[REDACTED_OPENAI_KEY]'],
      ['export KEY="nvapi-FAKEFAKEFAKEFAKE03"', '[REDACTED_NVIDIA_KEY]'],
      ['export KEY="AIzaFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAK"', '[REDACTED_GOOGLE_KEY]'],
      ['export KEY="npm_FAKEFAKEFAKEFAKEFAKEFAKE05"', '[REDACTED_NPM_TOKEN]'],
      ['export KEY="sk_live_FAKEFAKEFAKEFAKE06"', '[REDACTED_STRIPE_KEY]'],
    ];
    for (const [text, marker] of cases) {
      const result = redactSecrets(text);
      expect(result.text).toContain(marker);
      expect(result.text).not.toContain('FAKEFAKE');
    }
  });

  it('masks JWTs and expanded secret assignments', () => {
    const jwt = 'eyJFAKEHEADER.FAKEFAKEPAYLOAD.FAKEFAKESIGNATURE';
    expect(redactSecrets(`token=${jwt}`).text).toContain('[REDACTED_JWT]');
    expect(redactSecrets('api_token = "FAKEFAKEFAKEFAKE"').text).toContain('[REDACTED_SECRET]');
    expect(redactSecrets('aws_secret_access_key = "FAKEFAKEFAKEFAKE"').text).toContain(
      '[REDACTED_SECRET]'
    );
  });

  it('does not flag ordinary words resembling prefixes', () => {
    // Short/word-like values must pass through untouched.
    expect(redactSecrets('const mask = "short";').redactedCount).toBe(0);
    expect(redactSecrets('task = "ski-resort";').redactedCount).toBe(0);
  });
});
