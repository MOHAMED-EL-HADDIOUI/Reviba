import type { Finding } from './types.js';

/**
 * Human-friendly rule identifier: semgrep namespaces file-based rules by
 * config path (e.g. "C.Users.me.Reviba....rules.no-hardcoded-secret"),
 * which is unreadable in output and machine-specific. Display and
 * directive-matching use the trailing segment; finding IDs (hashes) keep
 * the full form for stability — see walkthrough for the migration caveat.
 */
export function shortRuleId(ruleId: string | undefined): string {
  if (!ruleId) {
    return '';
  }
  const segments = ruleId.split('.');
  return segments[segments.length - 1] || ruleId;
}

/**
 * Inline suppression directives, eslint-disable style:
 *
 *   // reviba-ignore-next-line [optional-rule-or-category] -- optional reason
 *   // reviba-ignore-file
 *
 * Supported line-comment markers: `//`, `#`, `--`, `<!--`. The directive
 * keyword must appear after a marker on the same line (so occurrences inside
 * string literals on uncommented code do not count).
 *
 * Anti-footgun rule: `security`-category findings are only suppressed when
 * the directive carries a `-- reason`. Without one the finding survives and
 * a warning is emitted. Whole-file suppression via `reviba-ignore-file`
 * always applies (it is explicit and greppable).
 */

const NEXT_LINE_KEYWORD = 'reviba-ignore-next-line';
const FILE_KEYWORD = 'reviba-ignore-file';
const COMMENT_MARKERS = ['//', '#', '--', '<!--'];

const NEXT_LINE_RE = /reviba-ignore-next-line(?:\s*\[([^\]]+)\])?(?:\s*--\s*(.+))?/;

export interface SuppressionResult {
  kept: Finding[];
  suppressedCount: number;
  warnings: string[];
}

function hasCommentMarkerBefore(line: string, keywordIndex: number): boolean {
  const before = line.slice(0, keywordIndex);
  return COMMENT_MARKERS.some((m) => before.includes(m));
}

function parseNextLineDirective(
  line: string
): { scope?: string; reason?: string } | null {
  const idx = line.indexOf(NEXT_LINE_KEYWORD);
  if (idx === -1 || !hasCommentMarkerBefore(line, idx)) {
    return null;
  }
  const match = NEXT_LINE_RE.exec(line.slice(idx));
  if (!match) {
    return { scope: undefined, reason: undefined };
  }
  return {
    scope: match[1]?.trim() || undefined,
    reason: match[2]?.trim() || undefined,
  };
}

function hasFileDirective(lines: string[]): boolean {
  return lines.some((line) => {
    const idx = line.indexOf(FILE_KEYWORD);
    return idx !== -1 && hasCommentMarkerBefore(line, idx);
  });
}

function scopeMatches(scope: string | undefined, finding: Finding): boolean {
  if (!scope) {
    return true;
  }
  const want = scope.toLowerCase();
  const rid = (finding.rule_id || '').toLowerCase();
  // Accept full rule IDs, trailing segments (semgrep namespaces file-based
  // rules by config path, e.g. "...rules.javascript-hardcoded-secret"),
  // categories, and severities.
  return (
    rid === want ||
    rid.endsWith(`.${want}`) ||
    finding.category.toLowerCase() === want ||
    finding.severity.toLowerCase() === want
  );
}

/**
 * Apply inline directives to findings. `fileContents` maps normalized
 * (`/`-separated) file paths to full file text. Pure function — no I/O.
 */
export function applyIgnoreDirectives(
  findings: Finding[],
  fileContents: Map<string, string>
): SuppressionResult {
  const kept: Finding[] = [];
  let suppressedCount = 0;
  const warnings: string[] = [];

  // Pre-scan each touched file once.
  const fileDirectives = new Map<string, { fileIgnored: boolean; nextLine: Map<number, { scope?: string; reason?: string }> }>();
  for (const f of findings) {
    const key = f.file.replace(/\\/g, '/');
    if (fileDirectives.has(key)) {
      continue;
    }
    const content = fileContents.get(key);
    if (content === undefined) {
      fileDirectives.set(key, { fileIgnored: false, nextLine: new Map() });
      continue;
    }
    const lines = content.split(/\r?\n/);
    const nextLine = new Map<number, { scope?: string; reason?: string }>();
    lines.forEach((line, i) => {
      const parsed = parseNextLineDirective(line);
      if (parsed) {
        nextLine.set(i + 2, parsed); // directive on line N suppresses N+1 (1-indexed)
      }
    });
    fileDirectives.set(key, { fileIgnored: hasFileDirective(lines), nextLine });
  }

  for (const f of findings) {
    const key = f.file.replace(/\\/g, '/');
    const directives = fileDirectives.get(key);

    if (directives?.fileIgnored) {
      suppressedCount++;
      continue;
    }

    const directive = directives?.nextLine.get(f.line_start);
    if (!directive) {
      kept.push(f);
      continue;
    }
    if (!scopeMatches(directive.scope, f)) {
      kept.push(f);
      continue;
    }
    if (f.category === 'security' && !directive.reason) {
      warnings.push(
        `${f.file}:${f.line_start} — security finding "${f.title}" NOT suppressed: ` +
          `reviba-ignore-next-line on security findings requires a reason (add "-- <reason>").`
      );
      kept.push(f);
      continue;
    }
    suppressedCount++;
  }

  return { kept, suppressedCount, warnings };
}
