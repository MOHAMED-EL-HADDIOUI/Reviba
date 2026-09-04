import pc from 'picocolors';
import type { ReviewResult, Finding, Severity } from '@reviba/core';

export interface TerminalRendererOptions {
  quiet?: boolean;
  verbose?: boolean;
}

export class TerminalRenderer {
  private options: TerminalRendererOptions;

  constructor(options: TerminalRendererOptions = {}) {
    this.options = options;
  }

  public render(result: ReviewResult): string {
    if (this.options.quiet) {
      return this.renderQuiet(result);
    }

    const lines: string[] = [];

    lines.push('\n' + pc.bold(pc.cyan('⚡ Reviba AI Code Review')) + ' ' + pc.dim(`(${result.filesReviewed.length} file(s) reviewed)`));
    lines.push(pc.dim('─'.repeat(70)));

    if (result.findings.length === 0) {
      lines.push(pc.green('✔ No issues found! Clean diff.'));
      if (result.dismissedCount > 0) {
        lines.push(pc.dim(`  (${result.dismissedCount} previously dismissed issue(s) suppressed)`));
      }
      lines.push(pc.dim('─'.repeat(70)) + '\n');
      return lines.join('\n');
    }

    for (const finding of result.findings) {
      lines.push(this.formatFinding(finding));
      lines.push(pc.dim('─'.repeat(70)));
    }

    // Summary block
    lines.push(pc.bold('Review Summary:'));
    lines.push(
      `  Critical: ${result.summary.critical > 0 ? pc.red(pc.bold(result.summary.critical)) : pc.dim(0)} | ` +
      `Warning: ${result.summary.warning > 0 ? pc.yellow(pc.bold(result.summary.warning)) : pc.dim(0)} | ` +
      `Suggestion: ${result.summary.suggestion > 0 ? pc.cyan(pc.bold(result.summary.suggestion)) : pc.dim(0)} | ` +
      `Dismissed: ${pc.dim(result.dismissedCount)}`
    );

    const cats = Object.entries(result.summary.byCategory)
      .filter(([, count]) => count > 0)
      .map(([cat, count]) => `${cat}: ${count}`)
      .join(', ');

    if (cats) {
      lines.push(pc.dim(`  Categories: ${cats}`));
    }

    if (result.lowConfidenceFindings && result.lowConfidenceFindings.length > 0) {
      lines.push(pc.dim(`  Low confidence: ${result.lowConfidenceFindings.length} issue(s) hidden (< threshold)`));
    }

    if (result.ungroundedDiscardedCount > 0) {
      lines.push(pc.dim(`  Grounding: ${result.ungroundedDiscardedCount} hallucinated finding(s) safely filtered`));
    }

    lines.push(pc.dim('  To dismiss a finding: reviba dismiss <finding-id>'));
    lines.push('');

    return lines.join('\n');
  }

  private renderQuiet(result: ReviewResult): string {
    if (result.findings.length === 0) {
      return pc.green('✔ No issues found.');
    }

    const lines: string[] = [];
    for (const f of result.findings) {
      const sev = f.severity.toUpperCase().padEnd(10);
      const coloredSev =
        f.severity === 'critical'
          ? pc.red(sev)
          : f.severity === 'warning'
          ? pc.yellow(sev)
          : pc.cyan(sev);
      const loc = `${f.file}:${f.line_start}`;
      lines.push(`${coloredSev} ${pc.bold(loc)} - ${f.title} (${pc.dim(f.id)})`);
    }
    return lines.join('\n');
  }

  private formatFinding(f: Finding): string {
    const badge = this.getSeverityBadge(f.severity);
    const catBadge = pc.dim(`[${f.category.toUpperCase()}]`);
    const sourceBadge = pc.dim(`(${f.source}${f.rule_id ? `:${f.rule_id}` : ''})`);
    const conf = pc.dim(`conf: ${(f.confidence * 100).toFixed(0)}%`);

    const header = `${badge} ${catBadge} ${pc.bold(f.title)} ${sourceBadge} ${conf}`;
    const location = `  ${pc.underline(pc.bold(`${f.file}:${f.line_start}${f.line_end !== f.line_start ? `-${f.line_end}` : ''}`))}`;
    const idLine = pc.dim(`  ID: ${f.id}`);
    const explanation = `  ${pc.italic(f.explanation)}`;

    const parts = [header, location, idLine, explanation];

    if (f.code_snippet) {
      parts.push('\n' + pc.dim('  Snippet:'));
      for (const line of f.code_snippet.split('\n')) {
        parts.push(pc.dim(`    ${line}`));
      }
    }

    if (f.suggested_fix) {
      parts.push('\n' + pc.green('  Suggested Fix:'));
      for (const line of f.suggested_fix.split('\n')) {
        parts.push(pc.green(`    ${line}`));
      }
    }

    if (this.options.verbose && f.rule_id) {
      parts.push(pc.dim(`  Rule: ${f.rule_id} | Status: ${f.status}`));
    }

    return parts.join('\n');
  }

  private getSeverityBadge(severity: Severity): string {
    switch (severity) {
      case 'critical':
        return pc.bgRed(pc.bold(' CRITICAL '));
      case 'warning':
        return pc.bgYellow(pc.black(pc.bold(' WARNING ')));
      case 'suggestion':
        return pc.bgCyan(pc.black(pc.bold(' SUGGESTION ')));
    }
  }
}
