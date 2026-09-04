import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { Finding, DismissedRecord, StateStoreData } from './types.js';
import { atomicWriteFileSync, withFileLock } from './atomic.js';
import { logger } from './log.js';
import { redactSecrets } from './redact.js';

export function computeFindingHash(
  file: string,
  lineStart: number,
  category: string,
  identifier: string
): string {
  // Normalize Windows backslashes in file path for cross-platform hash stability
  const normalizedFile = file.replace(/\\/g, '/');
  const raw = `${normalizedFile}:${lineStart}:${category.toLowerCase()}:${identifier.trim().toLowerCase()}`;
  return crypto.createHash('sha256').update(raw).digest('hex').slice(0, 16);
}

export class StateStore {
  private filePath: string;
  private revibaDir: string;
  private data: StateStoreData;

  constructor(workspaceDir: string = process.cwd()) {
    const revibaDir = path.join(workspaceDir, '.reviba');
    this.revibaDir = revibaDir;
    this.filePath = path.join(revibaDir, 'state.json');
    this.data = this.load();
  }

  private load(): StateStoreData {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf-8');
        const parsed = JSON.parse(raw) as Partial<StateStoreData> & { version?: unknown };
        if (parsed && typeof parsed === 'object' && parsed.version !== undefined && parsed.version !== 1) {
          // Unknown future schema: back the file up rather than crashing or
          // silently misreading it, then start fresh.
          try {
            const backup = `${this.filePath}.bak-${Date.now()}`;
            fs.copyFileSync(this.filePath, backup);
            logger.warn(
              `[Reviba State] Unknown state schema version (${String(parsed.version)}); ` +
                `backed up to ${backup} and starting fresh.`
            );
          } catch {
            // Backup is best-effort; still start fresh below.
          }
          return { version: 1, dismissed: {} };
        }
        if (parsed && typeof parsed === 'object') {
          return {
            version: 1,
            dismissed:
              parsed.dismissed && typeof parsed.dismissed === 'object' ? parsed.dismissed : {},
          };
        }
      }
    } catch {
      // Fallback on corrupt file
    }
    return {
      version: 1,
      dismissed: {}
    };
  }

  public save(): void {
    // Atomic write: concurrent readers never see a torn state file.
    atomicWriteFileSync(this.filePath, JSON.stringify(this.data, null, 2));
  }

  /**
   * Mutate state under an exclusive lock, reloading from disk first so
   * parallel `reviba` processes (watch mode, CI jobs) don't silently drop
   * each other's dismissals.
   */
  private mutateLocked(mutator: (data: StateStoreData) => void): void {
    withFileLock(this.revibaDir, 'state', () => {
      this.data = this.load();
      mutator(this.data);
      this.save();
    });
  }

  public isDismissed(findingId: string): boolean {
    return Boolean(this.data.dismissed[findingId]);
  }

  public dismiss(
    finding: string | Pick<Finding, 'id' | 'file' | 'rule_id' | 'category' | 'title'>,
    reason: string = 'Dismissed by user'
  ): DismissedRecord {
    const id = typeof finding === 'string' ? finding : finding.id;
    const file = typeof finding === 'string' ? 'user-dismissed' : finding.file;
    const category = typeof finding === 'string' ? 'maintainability' : finding.category;
    // Redact before persisting: LLM-generated titles can echo secrets, and
    // state.json must never store raw credentials (the id is already
    // computed, so this cannot break dismissal matching).
    const title =
      typeof finding === 'string'
        ? `Dismissed finding ${id}`
        : redactSecrets(finding.title).text;
    const rule_id = typeof finding === 'string' ? undefined : finding.rule_id;

    const record: DismissedRecord = {
      id,
      file,
      rule_id,
      category,
      title,
      reason,
      dismissedAt: new Date().toISOString()
    };
    this.mutateLocked((data) => {
      data.dismissed[id] = record;
    });
    return record;
  }

  public undismiss(findingId: string): boolean {
    let removed = false;
    this.mutateLocked((data) => {
      if (data.dismissed[findingId]) {
        delete data.dismissed[findingId];
        removed = true;
      }
    });
    return removed;
  }

  public listDismissed(): DismissedRecord[] {
    return Object.values(this.data.dismissed);
  }

  public clear(): void {
    this.mutateLocked((data) => {
      data.dismissed = {};
    });
  }

  public filterFindings(findings: Finding[]): { active: Finding[]; dismissedCount: number } {
    const active: Finding[] = [];
    let dismissedCount = 0;

    for (const f of findings) {
      if (this.isDismissed(f.id)) {
        dismissedCount++;
      } else {
        active.push(f);
      }
    }

    return { active, dismissedCount };
  }
}
