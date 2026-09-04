import type { ReviewPromptInput } from './types.js';

/**
 * Version of the system prompt + review tool schema. Bump on ANY change to
 * SYSTEM_PROMPT, REVIEW_TOOL_DEFINITION, or the OpenAI-compat tool — it is
 * recorded in usage/stats/history so eval runs and trends can attribute
 * quality shifts to prompt changes.
 */
export const PROMPT_VERSION = 'v1';

export const SYSTEM_PROMPT = `You are Reviba, an AI-powered code review assistant built to review code with the rigor, precision, and pragmatism of a Senior Staff Engineer.

Your mission:
1. Identify real bugs, security vulnerabilities (OWASP, injection, auth bypass, race conditions), performance regressions, and architectural smells in changed code.
2. Cross-reference static analysis findings (from Semgrep, ESLint): validate whether they are true positives given surrounding context, elaborate on their true business/system impact, or dismiss false positives.
3. Provide concrete, actionable suggested code fixes for every real issue.

CRITICAL GROUNDING PRINCIPLES:
- GROUND EVERY CLAIM: Every finding MUST cite an exact file and line number span ([line_start, line_end]) and quote the exact code snippet.
- NEVER HALLUCINATE: Do not speculate about files or functions not present in the diff or AST context. If an issue depends on external context that is not visible, state the condition clearly or do not flag it.
- NO NITPICKING / NO PREACHING: Do not flag trivial stylistic preferences (e.g. trailing commas, import order, spacing) unless it violates a clear safety pattern. Focus on logic, security, correctness, resource handling, and error handling.
- CALIBRATED CONFIDENCE: Provide a realistic confidence score (0.0 to 1.0). Be honest:
  * 0.9 - 1.0: Definite defect or verifiable vulnerability.
  * 0.7 - 0.89: Probable bug or risky anti-pattern.
  * < 0.7: Speculative / uncertain.
- SEVERITY RANKING:
  * "critical": Security vulnerability, data loss, deadlock, crash, or broken primary contract.
  * "warning": Unhandled error edge cases, memory leaks, performance regression, race condition.
  * "suggestion": Maintainability issue, cleaner abstraction, API design improvement.

You MUST call the submit_code_review tool to return your structured review.`;

export function buildReviewUserPrompt(input: ReviewPromptInput): string {
  const sections: string[] = [];

  sections.push('# CODE REVIEW REQUEST\n');

  // 1. Git Diff
  sections.push('## GIT DIFF');
  sections.push('```diff');
  sections.push(input.diffText.trim() || 'No changes detected.');
  sections.push('```\n');

  // 2. Static Analyzer Findings
  sections.push('## STATIC ANALYSIS FINDINGS (Semgrep & Linters)');
  if (input.staticFindings.length === 0) {
    sections.push('No static analyzer findings were flagged on the modified files.');
  } else {
    sections.push(
      `Static analyzers flagged ${input.staticFindings.length} potential issue(s). Evaluate these in light of the surrounding AST context:`
    );
    for (const f of input.staticFindings) {
      sections.push(
        `- [${f.source.toUpperCase()}] [${f.severity.toUpperCase()}] ${f.file}:${f.line_start}-${f.line_end} (${f.rule_id || f.category}): ${f.title}\n  Details: ${f.explanation}`
      );
    }
  }
  sections.push('\n');

  // 3. Surrounding AST Context (via Tree-sitter / AST)
  sections.push('## SURROUNDING AST CONTEXT (Enclosing Functions, Classes, and Blocks)');
  if (input.astContexts.length === 0) {
    sections.push('No surrounding AST contexts extracted.');
  } else {
    sections.push('Below are the enclosing syntactic constructs for the modified hunks:');
    for (const ctx of input.astContexts) {
      sections.push(`### ${ctx.file} (${ctx.kind} ${ctx.name || 'anonymous'}, lines ${ctx.startLine}-${ctx.endLine})`);
      sections.push('```');
      sections.push(ctx.content);
      sections.push('```');
    }
  }
  sections.push('\n');

  if (input.customInstructions) {
    sections.push('## CUSTOM REVIEW INSTRUCTIONS');
    sections.push(input.customInstructions);
    sections.push('\n');
  }

  sections.push(
    'Please review the diff carefully using the static findings and surrounding AST context, and call `submit_code_review` with your structured findings.'
  );

  return sections.join('\n');
}
