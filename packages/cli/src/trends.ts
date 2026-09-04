import * as fs from 'node:fs';
import * as path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { computeFindingHash, withFileLock, atomicWriteFileSync, shortRuleId, type Category } from '@reviba/core';

const execFileAsync = promisify(execFile);

/** One finding fingerprint in run history — metadata only, never code. */
export interface HistoryFinding {
  file: string;
  line?: number;
  category: string;
  severity: string;
  rule?: string;
  title?: string;
  source?: string;
}

export interface HistoryRun {
  ts: string;
  mode: 'live' | 'dry-run';
  filesReviewed: number;
  findings: HistoryFinding[];
  /** Provider/model/prompt that produced the run (present when known). */
  provider?: string;
  model?: string;
  promptVersion?: string;
}

export interface DismissalRecord {
  id?: string;
  file?: string;
  category?: string;
  rule_id?: string;
  reason?: string;
  dismissedAt?: string;
}

const HISTORY_FILE = 'history.jsonl';
const MAX_RUNS_KEPT = 500;
const MAX_FINDINGS_PER_RUN = 500;

function revibaDir(workspaceDir: string): string {
  return path.join(workspaceDir, '.reviba');
}

/**
 * Append a run to the local history log (`.reviba/history.jsonl`).
 * Stores finding metadata only (file/category/severity/rule) — no code,
 * snippets, diffs, or keys. Disabled with REVIBA_NO_HISTORY=1.
 */
export function recordRun(
  workspaceDir: string,
  run: Omit<HistoryRun, 'ts'>
): void {
  if (process.env.REVIBA_NO_HISTORY === '1') {
    return;
  }
  try {
    const dir = revibaDir(workspaceDir);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const file = path.join(dir, HISTORY_FILE);
    const entry: HistoryRun = { ...run, ts: new Date().toISOString() };
    entry.findings = entry.findings.slice(0, MAX_FINDINGS_PER_RUN);
    // Owner-only on creation: fingerprints can echo secret-adjacent metadata.
    fs.appendFileSync(file, `${JSON.stringify(entry)}\n`, { encoding: 'utf-8', mode: 0o600 });
    pruneHistory(file);
  } catch {
    // History must never break a review.
  }
}

function pruneHistory(file: string): void {
  // Locked read-modify-write: parallel reviews must not truncate each
  // other's runs. Failures stay best-effort — history must never break a run.
  try {
    withFileLock(path.dirname(file), 'history', () => {
      const lines = fs.readFileSync(file, 'utf-8').split('\n').filter((l) => l.trim().length > 0);
      if (lines.length > MAX_RUNS_KEPT) {
        atomicWriteFileSync(file, `${lines.slice(lines.length - MAX_RUNS_KEPT).join('\n')}\n`);
      }
    });
  } catch {
    // Best effort.
  }
}

/** Read all history runs (newest last). Corrupt lines are skipped. */
export function readHistory(workspaceDir: string): HistoryRun[] {
  const file = path.join(revibaDir(workspaceDir), HISTORY_FILE);
  try {
    if (!fs.existsSync(file)) {
      return [];
    }
    const runs: HistoryRun[] = [];
    for (const line of fs.readFileSync(file, 'utf-8').split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) {
        continue;
      }
      try {
        const parsed = JSON.parse(trimmed) as HistoryRun;
        if (parsed && Array.isArray(parsed.findings)) {
          runs.push(parsed);
        }
      } catch {
        // Skip corrupt lines.
      }
    }
    return runs;
  } catch {
    return [];
  }
}
/** Read dismissal records from `.reviba/state.json`. */
export function readDismissals(workspaceDir: string): DismissalRecord[] {
  try {
    const file = path.join(revibaDir(workspaceDir), 'state.json');
    if (!fs.existsSync(file)) {
      return [];
    }
    const data = JSON.parse(fs.readFileSync(file, 'utf-8')) as {
      dismissed?: Record<string, DismissalRecord>;
    };
    return Object.values(data.dismissed || {});
  } catch {
    return [];
  }
}

export interface HistoryMatch {
  id: string;
  file: string;
  category: Category;
  title: string;
  rule_id?: string;
}

export interface HistorySighting {
  ts: string;
  mode: 'live' | 'dry-run';
  finding: HistoryFinding;
}

/**
 * All recorded sightings of a finding ID, oldest first. Used by
 * `reviba explain` to show recurrence over time.
 */
export function findAllHistoryMatches(
  workspaceDir: string,
  findingId: string
): HistorySighting[] {
  const sightings: HistorySighting[] = [];
  for (const run of readHistory(workspaceDir)) {
    for (const f of run.findings) {
      if (f.line === undefined) {
        continue;
      }
      const id = computeFindingHash(f.file, f.line, f.category, f.rule ?? f.title ?? '');
      if (id === findingId) {
        sightings.push({ ts: run.ts, mode: run.mode, finding: f });
      }
    }
  }
  return sightings;
}

/**
 * Resolve a finding ID back to its file/category/title by recomputing
 * finding hashes over recorded history fingerprints. Entries recorded
 * before line/title tracking existed simply don't match (caller falls back
 * to the ID-only dismissal path).
 */
export function findFindingInHistory(
  workspaceDir: string,
  findingId: string
): HistoryMatch | undefined {
  const sightings = findAllHistoryMatches(workspaceDir, findingId);
  // Attribute to the most recent sighting.
  const latest = sightings[sightings.length - 1];
  if (!latest) {
    return undefined;
  }
  const f = latest.finding;
  // History is our own prior output, so the category string is one of
  // the known union members; cast for the typed dismiss() signature.
  return {
    id: findingId,
    file: f.file,
    category: f.category as Category,
    title: f.title ?? f.rule ?? findingId,
    rule_id: f.rule,
  };
}

export interface FileHotspot {
  file: string;
  findings: number;
  runs: number;
  topCategory: string;
  topAuthor?: string;
}

export interface RuleRecurrence {
  rule: string;
  findings: number;
  files: number;
}

export interface TrendsReport {
  runsAnalyzed: number;
  liveRuns: number;
  dryRuns: number;
  oldestTs?: string;
  newestTs?: string;
  usingDryRunData: boolean;
  totalFindings: number;
  hotFiles: FileHotspot[];
  recurringRules: RuleRecurrence[];
  byCategory: Array<{ category: string; count: number }>;
  bySeverity: Array<{ severity: string; count: number }>;
  dismissals: number;
  dismissalRate: number;
  topDismissedFiles: Array<{ file: string; count: number }>;
  topDismissedCategories: Array<{ category: string; count: number }>;
}

function topEntry<T>(counts: Map<string, { count: number; extra?: T }>): string {
  let best = '';
  let bestCount = -1;
  for (const [key, value] of counts) {
    if (value.count > bestCount) {
      best = key;
      bestCount = value.count;
    }
  }
  return best;
}

/**
 * Aggregate history runs + dismissals into a trends report.
 * Pure function — easily testable. `attributeAuthor` maps a finding to an
 * author string (best-effort git blame, injected for testability).
 */
export function aggregateTrends(
  runs: HistoryRun[],
  dismissals: DismissalRecord[],
  limit: number,
  attributeAuthor?: (file: string) => string | undefined
): TrendsReport {
  const liveRuns = runs.filter((r) => r.mode === 'live');
  const pool = liveRuns.length > 0 ? liveRuns : runs;
  const usingDryRunData = liveRuns.length === 0 && runs.length > 0;

  const fileCounts = new Map<string, { findings: number; runs: Set<string>; categories: Map<string, number> }>();
  const ruleStats = new Map<string, { findings: number; files: Set<string> }>();
  const catCounts = new Map<string, number>();
  const sevCounts = new Map<string, number>();
  let totalFindings = 0;

  pool.forEach((run, runIdx) => {
    const runKey = `${run.ts}#${runIdx}`;
    for (const f of run.findings) {
      totalFindings++;
      catCounts.set(f.category, (catCounts.get(f.category) || 0) + 1);
      sevCounts.set(f.severity, (sevCounts.get(f.severity) || 0) + 1);

      let file = fileCounts.get(f.file);
      if (!file) {
        file = { findings: 0, runs: new Set(), categories: new Map() };
        fileCounts.set(f.file, file);
      }
      file.findings++;
      file.runs.add(runKey);
      file.categories.set(f.category, (file.categories.get(f.category) || 0) + 1);

      if (f.rule) {
        let rule = ruleStats.get(f.rule);
        if (!rule) {
          rule = { findings: 0, files: new Set() };
          ruleStats.set(f.rule, rule);
        }
        rule.findings++;
        rule.files.add(f.file);
      }
    }
  });

  const hotFiles: FileHotspot[] = [...fileCounts.entries()]
    .sort((a, b) => b[1].findings - a[1].findings)
    .slice(0, limit)
    .map(([file, stats]) => {
      const topCategory = topEntry(
        new Map([...stats.categories.entries()].map(([k, v]) => [k, { count: v }]))
      );
      let topAuthor: string | undefined;
      if (attributeAuthor) {
        try {
          topAuthor = attributeAuthor(file);
        } catch {
          topAuthor = undefined;
        }
      }
      return { file, findings: stats.findings, runs: stats.runs.size, topCategory, topAuthor };
    });

  const recurringRules: RuleRecurrence[] = [...ruleStats.entries()]
    .sort((a, b) => b[1].findings - a[1].findings)
    .slice(0, limit)
    .map(([rule, stats]) => ({ rule: shortRuleId(rule) || rule, findings: stats.findings, files: stats.files.size }));

  const byCategory = [...catCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([category, count]) => ({ category, count }));
  const bySeverity = [...sevCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([severity, count]) => ({ severity, count }));

  const dismissedFiles = new Map<string, number>();
  const dismissedCats = new Map<string, number>();
  for (const d of dismissals) {
    dismissedFiles.set(d.file || '(unknown)', (dismissedFiles.get(d.file || '(unknown)') || 0) + 1);
    dismissedCats.set(d.category || '(unknown)', (dismissedCats.get(d.category || '(unknown)') || 0) + 1);
  }
  const topDismissedFiles = [...dismissedFiles.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([file, count]) => ({ file, count }));
  const topDismissedCategories = [...dismissedCats.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([category, count]) => ({ category, count }));

  const timestamps = pool.map((r) => r.ts).filter(Boolean).sort();

  return {
    runsAnalyzed: pool.length,
    liveRuns: liveRuns.length,
    dryRuns: runs.length - liveRuns.length,
    oldestTs: timestamps[0],
    newestTs: timestamps[timestamps.length - 1],
    usingDryRunData,
    totalFindings,
    hotFiles,
    recurringRules,
    byCategory,
    bySeverity,
    dismissals: dismissals.length,
    dismissalRate:
      totalFindings + dismissals.length > 0
        ? Math.round((dismissals.length / (totalFindings + dismissals.length)) * 100) / 100
        : 0,
    topDismissedFiles,
    topDismissedCategories,
  };
}

/**
 * Best-effort author attribution for a file via a single `git blame`.
 * Returns the most frequent author for blamed lines, or undefined when
 * git/blame is unavailable. Never throws.
 */
export async function blameTopAuthor(
  workspaceDir: string,
  file: string
): Promise<string | undefined> {
  try {
    const { stdout } = await execFileAsync('git', ['blame', '--line-porcelain', '--', file], {
      cwd: workspaceDir,
      timeout: 15000,
      maxBuffer: 10 * 1024 * 1024,
    });
    const counts = new Map<string, number>();
    for (const line of stdout.split('\n')) {
      if (line.startsWith('author ')) {
        const author = line.slice('author '.length).trim();
        if (author && author !== 'Not Committed Yet') {
          counts.set(author, (counts.get(author) || 0) + 1);
        }
      }
    }
    let best: string | undefined;
    let bestCount = 0;
    for (const [author, count] of counts) {
      if (count > bestCount) {
        best = author;
        bestCount = count;
      }
    }
    return best;
  } catch {
    return undefined;
  }
}
