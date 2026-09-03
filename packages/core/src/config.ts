import * as fs from 'node:fs';
import * as path from 'node:path';
import type { RevibaConfig, Severity } from './types.js';

export const DEFAULT_CONFIG: Required<RevibaConfig> = {
  minSeverity: 'suggestion' as Severity,
  confidenceThreshold: 0.6,
  model: 'claude-3-7-sonnet-20250219',
  analyzers: {
    semgrep: {
      enabled: true,
      config: ['p/default', 'p/security-audit']
    },
    eslint: {
      enabled: true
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
    '**/yarn.lock'
  ]
};

export function loadConfig(workspaceDir: string = process.cwd(), explicitConfigPath?: string): RevibaConfig {
  const candidates = explicitConfigPath
    ? [path.resolve(workspaceDir, explicitConfigPath)]
    : [
        path.join(workspaceDir, 'reviba.config.json'),
        path.join(workspaceDir, '.revibarc.json'),
        path.join(workspaceDir, '.reviba.json')
      ];

  for (const configPath of candidates) {
    if (fs.existsSync(configPath)) {
      try {
        const raw = fs.readFileSync(configPath, 'utf-8');
        const userConfig = JSON.parse(raw);
        return {
          ...DEFAULT_CONFIG,
          ...userConfig,
          analyzers: {
            semgrep: { ...DEFAULT_CONFIG.analyzers.semgrep, ...userConfig.analyzers?.semgrep },
            eslint: { ...DEFAULT_CONFIG.analyzers.eslint, ...userConfig.analyzers?.eslint },
            treeSitter: { ...DEFAULT_CONFIG.analyzers.treeSitter, ...userConfig.analyzers?.treeSitter }
          },
          ignore: [...(DEFAULT_CONFIG.ignore || []), ...(userConfig.ignore || [])]
        };
      } catch (err) {
        console.warn(`Failed to parse config file at ${configPath}:`, err);
      }
    }
  }

  return DEFAULT_CONFIG;
}
