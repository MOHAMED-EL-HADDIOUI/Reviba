import * as fs from 'node:fs';
import * as path from 'node:path';
import type { ReviewResult, RevibaConfig } from './types.js';

export interface TelemetryPayload {
  timestamp: string;
  revibaVersion: string;
  nodeVersion: string;
  platform: string;
  durationMs: number;
  filesReviewedCount: number;
  findingsCount: number;
  findingsBySeverity: {
    critical: number;
    warning: number;
    suggestion: number;
  };
  findingsByCategory: Record<string, number>;
  dismissedCount: number;
  cacheHitRatio: number;
  redactedSecretsCount: number;
  dryRun: boolean;
}

export class TelemetryClient {
  private enabled: boolean;
  private workspaceDir: string;

  constructor(workspaceDir: string = process.cwd(), config?: RevibaConfig) {
    this.workspaceDir = workspaceDir;
    // Strictly opt-in: must be explicitly enabled in config or env
    this.enabled = Boolean(
      (config as any)?.telemetry === true || process.env.REVIBA_TELEMETRY === '1'
    );
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  /**
   * Records anonymized run metrics. Non-blocking and fails silently.
   * No code snippets, file paths, repository URLs, or credentials are ever recorded.
   */
  public async trackReview(result: ReviewResult, durationMs: number, isDryRun: boolean): Promise<TelemetryPayload | null> {
    if (!this.enabled) {
      return null;
    }

    try {
      const stats = result.stats;
      const totalCacheAttempts = (stats?.cacheHits ?? 0) + (stats?.cacheMisses ?? 0);
      const cacheHitRatio = totalCacheAttempts > 0 ? (stats?.cacheHits ?? 0) / totalCacheAttempts : 0;

      const payload: TelemetryPayload = {
        timestamp: new Date().toISOString(),
        revibaVersion: '0.1.0',
        nodeVersion: process.version,
        platform: process.platform,
        durationMs,
        filesReviewedCount: result.filesReviewed.length,
        findingsCount: result.findings.length,
        findingsBySeverity: { ...result.summary },
        findingsByCategory: { ...result.summary.byCategory },
        dismissedCount: result.dismissedCount,
        cacheHitRatio: Math.round(cacheHitRatio * 100) / 100,
        redactedSecretsCount: stats?.redactedSecretsCount ?? 0,
        dryRun: isDryRun
      };

      // Write local audit log in .reviba/telemetry.log so users can audit what is recorded
      const revibaDir = path.join(this.workspaceDir, '.reviba');
      if (!fs.existsSync(revibaDir)) {
        fs.mkdirSync(revibaDir, { recursive: true });
      }

      const logFile = path.join(revibaDir, 'telemetry.log');
      fs.appendFileSync(logFile, JSON.stringify(payload) + '\n', { encoding: 'utf-8', mode: 0o600 });

      return payload;
    } catch {
      // Non-blocking, completely failsafe
      return null;
    }
  }
}
