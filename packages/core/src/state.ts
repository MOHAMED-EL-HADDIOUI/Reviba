import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { Finding, DismissedRecord, StateStoreData } from './types.js';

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
  private data: StateStoreData;

  constructor(workspaceDir: string = process.cwd()) {
    const revibaDir = path.join(workspaceDir, '.reviba');
    this.filePath = path.join(revibaDir, 'state.json');
    this.data = this.load();
  }

  private load(): StateStoreData {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf-8');
        return JSON.parse(raw);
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
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(this.filePath, JSON.stringify(this.data, null, 2), 'utf-8');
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
    const title = typeof finding === 'string' ? `Dismissed finding ${id}` : finding.title;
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
    this.data.dismissed[id] = record;
    this.save();
    return record;
  }

  public undismiss(findingId: string): boolean {
    if (this.data.dismissed[findingId]) {
      delete this.data.dismissed[findingId];
      this.save();
      return true;
    }
    return false;
  }

  public listDismissed(): DismissedRecord[] {
    return Object.values(this.data.dismissed);
  }

  public clear(): void {
    this.data.dismissed = {};
    this.save();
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
