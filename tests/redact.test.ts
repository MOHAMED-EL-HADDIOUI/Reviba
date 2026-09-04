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
    const text = 'const token = "ghp_1234567890abcdefghijklmnopqrstuvwxyz12";';
    const result = redactSecrets(text);
    expect(result.redactedCount).toBeGreaterThanOrEqual(1);
    expect(result.text).toContain('[REDACTED_GITHUB_TOKEN]');
    expect(result.text).not.toContain('ghp_1234567890');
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
});
