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
    pattern: /((?:api_?key|auth_?token|secret_?key|password|client_?secret|admin_?token)\s*[:=]\s*["'])([^"'\r\n]{8,})(["'])/gi,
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
