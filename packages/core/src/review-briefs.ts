/**
 * Extra LLM passes expressed as custom-instruction briefs.
 * These live in core (not the llm package) because the pipeline composes
 * them into review inputs, and the llm package already depends on core —
 * the reverse import would be a cycle.
 */

/**
 * Second-pass brief for `--depth deep`. The first pass reviews each change
 * in place; this pass reasons ONLY about cross-file blast radius using the
 * same diff + AST contexts (changed export signatures, renamed/moved
 * symbols, altered return shapes, and their callers elsewhere).
 */
export const DEEP_CROSS_FILE_BRIEF = [
  'SECOND PASS — CROSS-FILE IMPACT ONLY.',
  'You already reviewed each change in place. Now report ONLY new findings',
  'about cross-file impact: callers or dependents in OTHER files that could',
  'break because of this diff (changed exported function signatures, renamed',
  'or moved symbols, altered return shapes or error contracts, changed config',
  'or schema formats consumed elsewhere).',
  'Use the provided AST contexts to identify enclosing symbols.',
  'Do NOT repeat findings from the in-place review. If there is no cross-file',
  'impact, return an empty findings list.',
].join(' ');

/**
 * Custom-instructions brief for the intent-match pass (`--intent-match`).
 * Asks for AT MOST ONE finding with rule_id "intent-match" when the diff
 * clearly contradicts its stated intent — or zero findings on match.
 * The grounding verifier drops anything citing non-diff lines, so a
 * mismatch that cannot be anchored simply vanishes (fail-safe).
 */
export function buildIntentMatchBrief(intent: string): string {
  return [
    'INTENT-MATCH PASS — AT MOST ONE FINDING.',
    'Compare the diff above against this stated intent (commit message or PR description):',
    `"""${intent.trim().slice(0, 2000)}"""`,
    'If the diff clearly implements something CONTRADICTORY to that intent',
    '(e.g. message says "fix auth bypass" but the diff only reformats logging,',
    'or the PR description promises tests that are absent), report EXACTLY ONE',
    'finding: severity "suggestion", category "maintainability", rule_id',
    '"intent-match", citing the first file and first changed line range of the',
    'diff, quoting the most representative changed snippet verbatim.',
  'Vague, aspirational, or partially-complete intents are NOT mismatches —',
  'only flag direct contradictions. When in doubt, return zero findings.',
  ].join(' ');
}

/**
 * Confirm-pass brief for the triage-then-confirm pipeline
 * (`triageModel` set). The cheap triage model already produced CANDIDATE
 * findings, passed here as the static-findings section. The confirming
 * (usually stronger/expensive) model keeps only what it can verify from the
 * diff + AST contexts: repeat confirmed candidates with identical file and
 * line numbers (titles may be reworded), drop everything else, add nothing.
 */
export const TRIAGE_CONFIRM_BRIEF = [
  'CONFIRM PASS — VERIFY TRIAGE CANDIDATES ONLY.',
  'A cheaper triage model produced the CANDIDATE findings listed in the',
  'static-findings section. Your job is precision, not recall:',
  'for each candidate, either CONFIRM it (repeat it with the identical file,',
  'line_start, line_end, severity, and category — you may improve the title,',
  'explanation, and suggested fix) or DROP it silently.',
  'Do NOT add findings the triage pass did not propose. When nothing is',
  'verifiable from the diff and AST contexts, return an empty findings list.',
].join(' ');
