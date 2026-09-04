import * as fs from 'node:fs';
import * as path from 'node:path';
import pc from 'picocolors';
import { shortRuleId } from '@reviba/core';
import {
  findAllHistoryMatches,
  readDismissals,
  type HistorySighting,
} from './trends.js';

export interface DismissalInfo {
  reason: string;
  dismissedAt: string;
}

export interface CodeState {
  exists: boolean;
  lineInBounds?: boolean;
  lineContent?: string;
}

export interface FindingExplanation {
  findingId: string;
  found: boolean;
  file?: string;
  title?: string;
  category?: string;
  severity?: string;
  rule?: string;
  origin?: string;
  sightings: HistorySighting[];
  dismissal?: DismissalInfo;
  code: CodeState;
}

function originLabel(source?: string): string {
  switch (source) {
    case 'semgrep':
      return 'Static analyzer (Semgrep rule)';
    case 'eslint':
      return 'Static analyzer (ESLint rule)';
    case 'hybrid':
      return 'Static finding enriched by LLM reasoning';
    case 'claude':
    case 'openai':
    case 'nvidia':
    case 'google':
    case 'custom':
      return `LLM review (${source})`;
    default:
      return 'unknown (recorded before source tracking existed)';
  }
}

/**
 * Assemble everything Reviba knows about a finding ID from local records:
 * run history, dismissal state, and the live state of the cited code.
 * Pure disk reads — no network, no LLM. Returns `found: false` when the ID
 * appears nowhere (typo, other repo, or pre-history finding).
 */
export function collectExplanation(
  workspaceDir: string,
  findingId: string
): FindingExplanation {
  const sightings = findAllHistoryMatches(workspaceDir, findingId);
  const latest = sightings[sightings.length - 1]?.finding;

  let dismissal: DismissalInfo | undefined;
  try {
    const match = readDismissals(workspaceDir).find((d) => d.id === findingId);
    if (match?.reason) {
      dismissal = { reason: match.reason, dismissedAt: match.dismissedAt || 'unknown date' };
    } else if (match) {
      dismissal = { reason: '(no reason recorded)', dismissedAt: match.dismissedAt || 'unknown date' };
    }
  } catch {
    dismissal = undefined;
  }

  const code: CodeState = { exists: false };
  if (latest) {
    const fullPath = path.isAbsolute(latest.file)
      ? latest.file
      : path.join(workspaceDir, latest.file);
    try {
      if (fs.existsSync(fullPath)) {
        code.exists = true;
        const lines = fs.readFileSync(fullPath, 'utf-8').split(/\r?\n/);
        if (latest.line !== undefined && latest.line >= 1 && latest.line <= lines.length) {
          code.lineInBounds = true;
          code.lineContent = lines[latest.line - 1];
        } else {
          code.lineInBounds = false;
        }
      }
    } catch {
      code.exists = false;
    }
  }

  if (!latest && !dismissal) {
    return { findingId, found: false, sightings: [], code: { exists: false } };
  }

  return {
    findingId,
    found: true,
    file: latest?.file,
    title: latest?.title ?? latest?.rule,
    category: latest?.category,
    severity: latest?.severity,
    rule: latest?.rule,
    origin: latest ? originLabel(latest.source) : undefined,
    sightings,
    dismissal,
    code,
  };
}

export function renderExplanation(exp: FindingExplanation): string {
  const lines: string[] = [];
  if (!exp.found) {
    lines.push(pc.yellow(`No record of finding ${pc.bold(exp.findingId)}.`));
    lines.push(
      pc.dim('  It may be mistyped, from another repository, or predate local run history.')
    );
    lines.push(pc.dim('  History starts accumulating after your first `reviba review` in this repo.'));
    return lines.join('\n');
  }

  lines.push('\n' + pc.bold(pc.cyan(`🔍 Finding ${exp.findingId}`)));
  if (exp.title) {
    lines.push(`  ${pc.bold(exp.title)}`);
  }
  const meta: string[] = [];
  if (exp.file) {
    meta.push(exp.file);
  }
  if (exp.category) {
    meta.push(`[${exp.category}]`);
  }
  if (exp.severity) {
    meta.push(exp.severity);
  }
  if (exp.rule) {
    meta.push(`rule: ${shortRuleId(exp.rule)}`);
  }
  if (meta.length > 0) {
    lines.push(pc.dim(`  ${meta.join('  ')}`));
  }
  if (exp.origin) {
    lines.push(`  Reported by: ${exp.origin}`);
  }
  lines.push(
    `  Seen in ${pc.bold(exp.sightings.length)} recorded run(s)` +
      pc.dim(
        exp.sightings.length > 0
          ? ` (${exp.sightings[0].ts} → ${exp.sightings[exp.sightings.length - 1].ts}, ` +
            `${exp.sightings.filter((s) => s.mode === 'live').length} live)`
          : ''
      )
  );
  if (exp.dismissal) {
    lines.push(pc.yellow(`  Dismissed: "${exp.dismissal.reason}" (${exp.dismissal.dismissedAt})`));
  } else {
    lines.push(pc.dim('  Status: active (not dismissed)'));
  }

  if (!exp.code.exists) {
    lines.push(pc.yellow('  Code today: file no longer exists (moved or deleted since the finding).'));
  } else if (exp.code.lineInBounds === false) {
    lines.push(
      pc.yellow('  Code today: cited line is out of bounds — the file changed substantially since.')
    );
  } else if (exp.code.lineContent !== undefined) {
    lines.push(`  Code today: ${pc.bold(exp.code.lineContent.trim() || '(blank line)')}`);
  }
  lines.push('');
  lines.push(
    pc.dim(
      '  Note: per-finding verifier reasoning is not persisted; this shows what was ' +
        'recorded and whether the cited code still exists.'
    )
  );
  return lines.join('\n');
}
