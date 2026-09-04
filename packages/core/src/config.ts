import * as fs from 'node:fs';
import * as path from 'node:path';
import { z } from 'zod';
import { SeveritySchema, type RevibaConfig, type Severity } from './types.js';

export const RevibaConfigSchema = z.object({
  preset: z.enum(['default', 'cheap', 'thorough']).optional(),
  provider: z.enum(['anthropic', 'openai', 'nvidia', 'google', 'custom']).optional(),
  baseUrl: z.string().url().optional(),
  depth: z.enum(['quick', 'standard', 'deep']).optional(),
  minSeverity: SeveritySchema.optional(),
  confidenceThreshold: z.number().min(0).max(1).optional(),
  failOnSeverity: SeveritySchema.optional(),
  model: z.string().optional(),
  triageModel: z.string().optional(),
  maxFiles: z.number().int().positive().optional(),
  maxDiffSize: z.number().int().positive().optional(),
  batchTokenLimit: z.number().int().positive().optional(),
  maxCostUsd: z.number().positive().optional(),
  cacheEnabled: z.boolean().optional(),
  redactSecrets: z.boolean().optional(),
  timeouts: z.object({
    semgrepMs: z.number().int().positive().optional(),
    eslintMs: z.number().int().positive().optional(),
    llmMs: z.number().int().positive().optional()
  }).optional(),
  severityOverrides: z.record(z.string(), SeveritySchema).optional(),
  directives: z.object({
    enabled: z.boolean().optional()
  }).optional(),
  analyzers: z.object({
    semgrep: z.object({
      enabled: z.boolean().optional(),
      config: z.array(z.string()).optional(),
      timeoutMs: z.number().int().positive().optional()
    }).optional(),
    eslint: z.object({
      enabled: z.boolean().optional(),
      configPath: z.string().optional(),
      timeoutMs: z.number().int().positive().optional()
    }).optional(),
    treeSitter: z.object({
      enabled: z.boolean().optional(),
      maxContextLines: z.number().int().positive().optional()
    }).optional()
  }).optional(),
  plugins: z.array(z.string()).optional(),
  ignore: z.array(z.string()).optional()
});

export function validateConfig(config: unknown): { valid: boolean; errors?: string[] } {
  const result = RevibaConfigSchema.safeParse(config);
  if (result.success) {
    return { valid: true };
  }
  const errors = result.error.errors.map((e) => {
    const pathStr = e.path.length > 0 ? e.path.join('.') : 'root';
    return `[${pathStr}]: ${e.message}`;
  });
  return { valid: false, errors };
}

export const DEFAULT_DENY_PATTERNS: string[] = [
  '**/.env',
  '**/.env.*',
  '**/*.env',
  '**/*.pem',
  '**/*.key',
  '**/*.pfx',
  '**/*.pkcs12',
  '**/*.cer',
  '**/*.crt',
  '**/id_rsa*',
  '**/id_ed25519*',
  '**/id_ecdsa*',
  '**/*credentials*',
  '**/*secrets*',
  '**/*.kdbx',
  '**/*.p12',
  '**/*.keystore'
];

export const DEFAULT_CONFIG: Required<Omit<RevibaConfig, 'triageModel' | 'baseUrl' | 'provider' | 'model' | 'maxCostUsd' | 'directives'>> & { triageModel?: string; baseUrl?: string; provider?: RevibaConfig['provider']; model?: string; maxCostUsd?: number; directives?: RevibaConfig['directives'] } = {
  preset: 'default',
  // NB: provider AND model stay undefined by default so UniversalReviewClient can
  // auto-detect the provider from env (ANTHROPIC_API_KEY, OPENAI_API_KEY,
  // NVIDIA_API_KEY, GOOGLE_API_KEY, REVIBA_API_KEY, ANTHROPIC_AUTH_TOKEN) and
  // resolve the model (config file > REVIBA_MODEL/MODEL env > preset/provider
  // default). Pinning defaults here would shadow the user's env.
  provider: undefined,
  baseUrl: undefined,
  depth: 'standard',
  minSeverity: 'suggestion' as Severity,
  confidenceThreshold: 0.6,
  failOnSeverity: 'critical' as Severity,
  model: undefined,
  triageModel: undefined,
  maxFiles: 50,
  maxDiffSize: 500 * 1024, // 500 KB limit
  batchTokenLimit: 15000,
  cacheEnabled: true,
  redactSecrets: false,
  maxCostUsd: undefined,
  directives: undefined,
  timeouts: {
    semgrepMs: 60000,
    eslintMs: 30000,
    llmMs: 120000
  },
  severityOverrides: {},
  plugins: [],
  analyzers: {
    semgrep: {
      enabled: true,
      config: ['p/default', 'p/security-audit'],
      timeoutMs: 60000
    },
    eslint: {
      enabled: true,
      timeoutMs: 30000
    },
    treeSitter: {
      enabled: true,
      maxContextLines: 60
    }
  },
  ignore: [
    '**/node_modules/**',
    '**/dist/**',
    '**/.git/**',
    '**/*.min.js',
    '**/package-lock.json',
    '**/pnpm-lock.yaml',
    '**/yarn.lock',
    ...DEFAULT_DENY_PATTERNS
  ]
};

export function loadIgnoreFile(workspaceDir: string): string[] {
  const ignoreFiles = [
    path.join(workspaceDir, '.reviba', 'ignore'),
    path.join(workspaceDir, '.revibaignore')
  ];

  const patterns: string[] = [];
  for (const f of ignoreFiles) {
    if (fs.existsSync(f)) {
      try {
        const content = fs.readFileSync(f, 'utf-8');
        const lines = content
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter((l) => l.length > 0 && !l.startsWith('#'));
        patterns.push(...lines);
      } catch (err) {
        console.warn(`Failed to read ignore file at ${f}:`, err);
      }
    }
  }
  return patterns;
}

/** Model explicitly requested via env (REVIBA_MODEL wins over generic MODEL). */
export function envModel(): string | undefined {
  return process.env.REVIBA_MODEL || process.env.MODEL || undefined;
}

export interface LoadConfigOverrides {
  /** Per-invocation preset (e.g. CLI --preset / VS Code setting) — beats the file preset. */
  preset?: RevibaConfig['preset'];
}

export function loadConfig(workspaceDir: string = process.cwd(), explicitConfigPath?: string, overrides?: LoadConfigOverrides): RevibaConfig {
  const candidates = explicitConfigPath
    ? [path.resolve(workspaceDir, explicitConfigPath)]
    : [
        path.join(workspaceDir, 'reviba.config.json'),
        path.join(workspaceDir, '.revibarc.json'),
        path.join(workspaceDir, '.reviba.json')
      ];

  const fileIgnores = loadIgnoreFile(workspaceDir);
  let loadedConfig: RevibaConfig = { ...DEFAULT_CONFIG };

  for (const configPath of candidates) {
    if (fs.existsSync(configPath)) {
      try {
        const raw = fs.readFileSync(configPath, 'utf-8');
        const userConfig = JSON.parse(raw);
        loadedConfig = {
          ...DEFAULT_CONFIG,
          ...userConfig,
          maxFiles: userConfig.maxFiles ?? DEFAULT_CONFIG.maxFiles,
          maxDiffSize: userConfig.maxDiffSize ?? DEFAULT_CONFIG.maxDiffSize,
          batchTokenLimit: userConfig.batchTokenLimit ?? DEFAULT_CONFIG.batchTokenLimit,
          cacheEnabled: userConfig.cacheEnabled ?? DEFAULT_CONFIG.cacheEnabled,
          redactSecrets: userConfig.redactSecrets ?? DEFAULT_CONFIG.redactSecrets,
          timeouts: {
            ...DEFAULT_CONFIG.timeouts,
            ...userConfig.timeouts
          },
          severityOverrides: {
            ...userConfig.severityOverrides
          },
          analyzers: {
            semgrep: { ...DEFAULT_CONFIG.analyzers.semgrep, ...userConfig.analyzers?.semgrep },
            eslint: { ...DEFAULT_CONFIG.analyzers.eslint, ...userConfig.analyzers?.eslint },
            treeSitter: { ...DEFAULT_CONFIG.analyzers.treeSitter, ...userConfig.analyzers?.treeSitter }
          },
          ignore: [
            ...(DEFAULT_CONFIG.ignore || []),
            ...(userConfig.ignore || []),
            ...fileIgnores,
            ...DEFAULT_DENY_PATTERNS
          ]
        };

        if (overrides?.preset) {
          loadedConfig.preset = overrides.preset;
        }

        // Preset-implied defaults are the weakest signal for model selection:
        // explicit file model > REVIBA_MODEL/MODEL env > preset default.
        if (loadedConfig.preset === 'cheap') {
          loadedConfig.model = userConfig.model ?? envModel() ?? 'claude-3-5-haiku-20241022';
          loadedConfig.confidenceThreshold = userConfig.confidenceThreshold ?? 0.8;
          loadedConfig.batchTokenLimit = userConfig.batchTokenLimit ?? 10000;
        } else if (loadedConfig.preset === 'thorough') {
          loadedConfig.model = userConfig.model ?? envModel() ?? 'claude-3-7-sonnet-20250219';
          loadedConfig.confidenceThreshold = userConfig.confidenceThreshold ?? 0.5;
          loadedConfig.batchTokenLimit = userConfig.batchTokenLimit ?? 20000;
        }

        return loadedConfig;
      } catch (err) {
        console.warn(`Failed to parse config file at ${configPath}:`, err);
      }
    }
  }

  loadedConfig.ignore = [
    ...(loadedConfig.ignore || []),
    ...fileIgnores,
    ...DEFAULT_DENY_PATTERNS
  ];

  // No config file: still honor a per-invocation preset override (e.g. --preset).
  if (overrides?.preset) {
    loadedConfig.preset = overrides.preset;
    if (overrides.preset === 'cheap') {
      loadedConfig.model = envModel() ?? 'claude-3-5-haiku-20241022';
      loadedConfig.confidenceThreshold = 0.8;
      loadedConfig.batchTokenLimit = 10000;
    } else if (overrides.preset === 'thorough') {
      loadedConfig.model = envModel() ?? 'claude-3-7-sonnet-20250219';
      loadedConfig.confidenceThreshold = 0.5;
      loadedConfig.batchTokenLimit = 20000;
    }
  }
  return loadedConfig;
}
