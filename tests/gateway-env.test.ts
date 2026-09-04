import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createServer, type Server, type IncomingMessage, type ServerResponse } from 'node:http';
import { UniversalReviewClient } from '../packages/llm/src/providers.js';
import { ClaudeReviewClient } from '../packages/llm/src/client.js';

const ENV_KEYS = [
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'ANTHROPIC_BASE_URL',
  'ANTHROPIC_MODEL',
  'OPENAI_API_KEY',
  'NVIDIA_API_KEY',
  'GOOGLE_API_KEY',
  'REVIBA_API_KEY',
  'REVIBA_BASE_URL',
  'REVIBA_MODEL',
  'REVIBA_PROVIDER',
  'MODEL',
];

let savedEnv: Record<string, string | undefined>;

beforeEach(() => {
  savedEnv = {};
  for (const k of ENV_KEYS) {
    savedEnv[k] = process.env[k];
    delete process.env[k];
  }
  vi.unstubAllGlobals();
});

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  vi.unstubAllGlobals();
});

describe('Anthropic-compatible gateway env handling (e.g. TokenRouter)', () => {
  it('detects anthropic provider from ANTHROPIC_AUTH_TOKEN alone', () => {
    process.env.ANTHROPIC_AUTH_TOKEN = 'gateway-token';
    const client = new UniversalReviewClient({});
    expect(client.provider).toBe('anthropic');
    expect(client.isAvailable()).toBe(true);
  });

  it('resolves gateway base URL and MODEL override via describe()', () => {
    process.env.ANTHROPIC_BASE_URL = 'https://api.tokenrouter.com';
    process.env.ANTHROPIC_AUTH_TOKEN = 'gateway-token';
    process.env.MODEL = 'z-ai/glm-5.3-free';
    const client = new UniversalReviewClient({});
    expect(client.describe()).toMatchObject({
      provider: 'anthropic',
      model: 'z-ai/glm-5.3-free',
      baseUrl: 'https://api.tokenrouter.com',
      hasKey: true,
    });
  });

  it('prefers REVIBA_MODEL over MODEL, explicit config over env', () => {
    process.env.MODEL = 'env-model';
    process.env.REVIBA_MODEL = 'reviba-model';
    expect(new UniversalReviewClient({}).describe().model).toBe('reviba-model');
    expect(new UniversalReviewClient({ model: 'explicit-model' }).describe().model).toBe('explicit-model');
  });

  it('falls back to anthropic defaults with no env (unavailable)', () => {
    const client = new UniversalReviewClient({});
    expect(client.provider).toBe('anthropic');
    expect(client.isAvailable()).toBe(false);
  });

  it('ClaudeReviewClient posts to the gateway URL with the gateway token and model', async () => {
    // NB: the Anthropic SDK talks via node-fetch shims, NOT globalThis.fetch,
    // so stubbing fetch would still hit the network. Use a local gateway instead.
    const seen: Array<{ url?: string; method?: string; headers: Record<string, string | string[] | undefined>; body: string }> = [];
    let server: Server | undefined;
    const port = await new Promise<number>((resolve) => {
      server = createServer((req: IncomingMessage, res: ServerResponse) => {
        let body = '';
        req.on('data', (chunk) => (body += chunk));
        req.on('end', () => {
          seen.push({ url: req.url, method: req.method, headers: req.headers, body });
          const payload = {
            id: 'msg_test',
            type: 'message',
            role: 'assistant',
            model: 'z-ai/glm-5.3-free',
            content: [
              {
                type: 'tool_use',
                id: 'tool_1',
                name: 'submit_code_review',
                input: { overall_summary: 'ok', findings: [] },
              },
            ],
            stop_reason: 'tool_use',
            usage: { input_tokens: 10, output_tokens: 5 },
          };
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify(payload));
        });
      });
      server.listen(0, '127.0.0.1', () => {
        const addr = server!.address();
        resolve(typeof addr === 'object' && addr ? addr.port : 0);
      });
    });

    try {
      process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${port}`;
      process.env.ANTHROPIC_AUTH_TOKEN = 'gateway-token';
      process.env.MODEL = 'z-ai/glm-5.3-free';

      const client = new ClaudeReviewClient({});
      const result = await client.review({ diffText: '', files: [], staticFindings: [], astContexts: [] });

      expect(result.findings).toEqual([]);
      expect(seen).toHaveLength(1);
      // SDK appends /v1/messages to the gateway base URL (no /v1 doubling)
      expect(seen[0].url).toBe('/v1/messages');
      const body = JSON.parse(seen[0].body);
      expect(body.model).toBe('z-ai/glm-5.3-free');
      expect(seen[0].headers['x-api-key']).toBe('gateway-token');
    } finally {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
  });
});
