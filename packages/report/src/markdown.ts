import type { ReviewResult, Finding } from '@reviba/core';

export class MarkdownRenderer {
  public render(result: ReviewResult): string {
    const sections: string[] = [];

    sections.push('## ⚡ Reviba AI Code Review');
    sections.push(
      `Reviewed **${result.filesReviewed.length}** file(s) with ${result.findings.length} actionable finding(s).\n`
    );

    // Summary Table
    sections.push('| Severity | Count |');
    sections.push('|:---|:---|');
    sections.push(`| 🔴 **Critical** | ${result.summary.critical} |`);
    sections.push(`| 🟡 **Warning** | ${result.summary.warning} |`);
    sections.push(`| 🔵 **Suggestion** | ${result.summary.suggestion} |`);
    if (result.dismissedCount > 0) {
      sections.push(`| ⚪ *Dismissed* | ${result.dismissedCount} |`);
    }
    sections.push('\n');

    if (result.findings.length === 0) {
      sections.push('### ✅ All checks passed! No issues detected.');
      return sections.join('\n');
    }

    sections.push('### 📋 Findings\n');

    for (const f of result.findings) {
      const sevIcon = f.severity === 'critical' ? '🔴' : f.severity === 'warning' ? '🟡' : '🔵';
      const loc = `\`${f.file}:${f.line_start}${f.line_end !== f.line_start ? `-${f.line_end}` : ''}\``;

      sections.push(`#### ${sevIcon} [${f.severity.toUpperCase()}] ${f.title}`);
      sections.push(`- **Location**: ${loc}`);
      sections.push(`- **Category**: \`${f.category}\` | **Confidence**: \`${(f.confidence * 100).toFixed(0)}%\` | **Source**: \`${f.source}\``);
      sections.push(`- **Finding ID**: \`${f.id}\``);
      sections.push(`\n${f.explanation}\n`);

      if (f.code_snippet) {
        sections.push('**Original Code:**');
        sections.push('```');
        sections.push(f.code_snippet);
        sections.push('```\n');
      }

      if (f.suggested_fix) {
        sections.push('**Suggested Fix:**');
        sections.push('```suggestion');
        sections.push(f.suggested_fix);
        sections.push('```\n');
      }

      sections.push('---\n');
    }

    if (result.lowConfidenceFindings && result.lowConfidenceFindings.length > 0) {
      sections.push('<details>');
      sections.push(`<summary>🔍 <b>Low-Confidence Findings (${result.lowConfidenceFindings.length})</b></summary>\n`);
      for (const lf of result.lowConfidenceFindings) {
        sections.push(`- **[${lf.severity.toUpperCase()}]** \`${lf.file}:${lf.line_start}\` — ${lf.title} (confidence: ${(lf.confidence * 100).toFixed(0)}%)`);
        sections.push(`  *${lf.explanation}*`);
      }
      sections.push('\n</details>\n');
    }

    if (result.ungroundedDiscardedCount > 0) {
      sections.push(`\n<sub>🛡️ *${result.ungroundedDiscardedCount} hallucinated finding(s) filtered out by Ground Truth Verifier.*</sub>\n`);
    }

    return sections.join('\n');
  }

  public renderInlineComment(f: Finding): string {
    const sevIcon = f.severity === 'critical' ? '🔴' : f.severity === 'warning' ? '🟡' : '🔵';
    const lines: string[] = [
      `### ${sevIcon} Reviba: ${f.title}`,
      `**Category:** \`${f.category}\` | **Severity:** \`${f.severity}\` | **Source:** \`${f.source}\``,
      '',
      f.explanation,
      ''
    ];

    if (f.suggested_fix) {
      lines.push('```suggestion');
      lines.push(f.suggested_fix);
      lines.push('```');
    }

    lines.push(
      '',
      `<!-- reviba-finding-id: ${f.id} -->`,
      `<sub>Finding ID: \`${f.id}\` — Dismiss with \`reviba dismiss ${f.id}\`</sub>`
    );

    return lines.join('\n');
  }

  public renderPRSummary(result: ReviewResult): string {
    return `<!-- reviba-pr-summary -->\n${this.render(result)}`;
  }
}
