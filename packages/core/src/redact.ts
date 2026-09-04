export interface RedactionResult {
  text: string;
  redactedCount: number;
}

const SECRET_PATTERNS: Array<{ name: string; pattern: RegExp; replacement: string }> = [
  // Private Keys
  {
    name: 'private_key',
    pattern: /-----BEGIN (?:[A-Z0-9_-]+\s+)?PRIVATE KEY-----[\s\S]*?-----END (?:[A-Z0-9_-]+\s+)?PRIVATE KEY-----/g,
    replacement: '[REDACTED_PRIVATE_KEY]'
  },
  // AWS Access Key ID
  {
    name: 'aws_access_key',
    pattern: /\b(AKIA[0-9A-Z]{16})\b/g,
    replacement: '[REDACTED_AWS_KEY]'
  },
  // Anthropic API key (specific before generic sk- rule below)
  {
    name: 'anthropic_key',
    pattern: /\b(sk-ant-[A-Za-z0-9_-]{20,})\b/g,
    replacement: '[REDACTED_ANTHROPIC_KEY]'
  },
  // OpenAI / generic sk- keys
  {
    name: 'openai_key',
    pattern: /\b(sk-(?:proj|live|svcacct|user)-[A-Za-z0-9_-]{20,}|sk-[A-Za-z0-9]{20,})\b/g,
    replacement: '[REDACTED_OPENAI_KEY]'
  },
  // NVIDIA NIM key
  {
    name: 'nvidia_key',
    pattern: /\b(nvapi-[A-Za-z0-9_-]{16,})\b/g,
    replacement: '[REDACTED_NVIDIA_KEY]'
  },
  // Google AI key
  {
    name: 'google_key',
    pattern: /\b(AIza[0-9A-Za-z_-]{35})\b/g,
    replacement: '[REDACTED_GOOGLE_KEY]'
  },
  // JWT (header.payload.signature)
  {
    name: 'jwt',
    pattern: /\b(eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})\b/g,
    replacement: '[REDACTED_JWT]'
  },
  // npm auth token
  {
    name: 'npm_token',
    pattern: /\b(npm_[A-Za-z0-9_-]{20,})\b/g,
    replacement: '[REDACTED_NPM_TOKEN]'
  },
  // Stripe keys
  {
    name: 'stripe_key',
    pattern: /\b((?:sk|rk|whsec)_(?:live|test)_[A-Za-z0-9]{10,})\b/g,
    replacement: '[REDACTED_STRIPE_KEY]'
  },
  // GitHub Personal / OAuth Access Token
  {
    name: 'github_token',
    pattern: /\b(gh[pousr]_[A-Za-z0-9_]{36,}|github_pat_[A-Za-z0-9_]{82})\b/g,
    replacement: '[REDACTED_GITHUB_TOKEN]'
  },
  // Slack Token
  {
    name: 'slack_token',
    pattern: /\b(xox[baprs]-[0-9a-zA-Z-]{20,})\b/g,
    replacement: '[REDACTED_SLACK_TOKEN]'
  },
  // Generic Bearer Token
  {
    name: 'bearer_token',
    pattern: /(Bearer\s+)([A-Za-z0-9_\-\.]{24,})/g,
    replacement: '$1[REDACTED_BEARER_TOKEN]'
  },
  // Common Secret Variable Assignments (e.g. const apiKey = "abc...";)
  {
    name: 'secret_assignment',
    pattern: /((?:api_?key|api_?token|auth_?token|secret_?key|aws_secret_access_key|aws_?secret|access_?token|private_?token|password|client_?secret|admin_?token)\s*[:=]\s*["'])([^"'\r\n]{8,})(["'])/gi,
    replacement: '$1[REDACTED_SECRET]$3'
  }
];

export function redactSecrets(text: string): RedactionResult {
  if (!text) {
    return { text, redactedCount: 0 };
  }

  let result = text;
  let totalRedacted = 0;

  for (const { pattern, replacement } of SECRET_PATTERNS) {
    // Count matches
    const matches = result.match(pattern);
    if (matches) {
      totalRedacted += matches.length;
      result = result.replace(pattern, replacement);
    }
  }

  return {
    text: result,
    redactedCount: totalRedacted
  };
}
