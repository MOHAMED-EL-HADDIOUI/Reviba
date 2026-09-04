import * as fs from 'node:fs';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import type { Finding } from './types.js';
import { redactSecrets } from './redact.js';
import { atomicWriteFileSync } from './atomic.js';

export interface CacheEntry {
  version: number;
  key: string;
  createdAt: string;
  findings: Finding[];
  summary?: string;
}

export class ResponseCache {
  private cacheDir: string;

  constructor(workspaceDir: string) {
    this.cacheDir = path.join(workspaceDir, '.reviba', 'cache');
  }

  public computeKey(
    filePath: string,
    fileContent: string,
    diffText: string,
    model: string = 'claude'
  ): string {
    const hash = crypto.createHash('sha256');
    hash.update(filePath);
    hash.update('::');
    hash.update(fileContent);
    hash.update('::');
    hash.update(diffText);
    hash.update('::');
    hash.update(model);
    return hash.digest('hex');
  }

  public get(key: string): CacheEntry | null {
    const entryPath = path.join(this.cacheDir, `${key}.json`);
    if (!fs.existsSync(entryPath)) {
      return null;
    }

    try {
      const data = fs.readFileSync(entryPath, 'utf-8');
      const parsed: CacheEntry = JSON.parse(data);
      if (parsed && parsed.version === 1 && Array.isArray(parsed.findings)) {
        return parsed;
      }
    } catch {
      // Corrupt cache file, treat as cache miss
    }

    return null;
  }

  public set(key: string, findings: Finding[], summary?: string): void {
    try {
      if (!fs.existsSync(this.cacheDir)) {
        fs.mkdirSync(this.cacheDir, { recursive: true });
      }

      // Security check: ensure no raw secret tokens are saved to disk.
      // Titles included: LLM-generated titles can echo secrets verbatim
      // (finding IDs are computed before this point, so redaction here
      // never breaks dismissal matching).
      const sanitizedFindings: Finding[] = findings.map((f) => {
        const cleanFix = f.suggested_fix ? redactSecrets(f.suggested_fix).text : undefined;
        const cleanSnippet = f.code_snippet ? redactSecrets(f.code_snippet).text : undefined;
        const cleanExplanation = redactSecrets(f.explanation).text;
        const cleanTitle = redactSecrets(f.title).text;

        return {
          ...f,
          title: cleanTitle,
          explanation: cleanExplanation,
          suggested_fix: cleanFix,
          code_snippet: cleanSnippet
        };
      });

      const entry: CacheEntry = {
        version: 1,
        key,
        createdAt: new Date().toISOString(),
        findings: sanitizedFindings,
        summary: summary ? redactSecrets(summary).text : undefined
      };

      const entryPath = path.join(this.cacheDir, `${key}.json`);
      // Atomic write so concurrent readers never parse a torn entry.
      // Last-writer-wins across processes is acceptable for cache data.
      atomicWriteFileSync(entryPath, JSON.stringify(entry, null, 2));
    } catch (err) {
      console.warn('Failed to write to Reviba cache:', err);
    }
  }

  public clear(): number {
    if (!fs.existsSync(this.cacheDir)) {
      return 0;
    }

    try {
      const files = fs.readdirSync(this.cacheDir);
      let count = 0;
      for (const file of files) {
        if (file.endsWith('.json')) {
          fs.rmSync(path.join(this.cacheDir, file), { force: true });
          count++;
        }
      }
      return count;
    } catch {
      return 0;
    }
  }
}
