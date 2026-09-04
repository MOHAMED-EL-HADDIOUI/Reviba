# Triage Process — Reviba

<p align="center">
  <img src="../logo/logo.png" alt="Reviba Logo" width="160"/>
</p>

**Version**: v0.1.0+  
**Owner**: Core maintainers  

---

## Weekly Triage Cadence

Every **Monday** (or first working day of the week):

1. **Review new GitHub Issues** filed since last triage
   - Apply labels: `bug`, `false-positive`, `false-negative`, `feature`, `docs`, `question`
   - Assign priority: `P0` (critical/blocking), `P1` (high), `P2` (medium), `P3` (low)
2. **Review open PRs** — respond to any PR open > 5 days
3. **Check false-positive tracker** (see below) — close resolved FPs
4. **Update v0.2.0 milestone** — move confirmed bugs/FPs into the milestone if in-scope

---

## False Positive Tracking

All false positives get a `false-positive` label plus a structured comment:

```
FP-REPORT
Rule: <ruleId>
Repo: <owner/repo or "private">
Context: <1-sentence description of what the code was doing>
Why wrong: <why Reviba was incorrect>
Mitigation idea: <confidence adjustment / rule skip / better heuristic>
```

Track in [`docs/false-positives.md`](./false-positives.md) with running ID `FP-NNN`.

**Target FP rate**: < 10% of findings accepted by user as false positives within 30 days of v0.1.0 release.

---

## False Negative Tracking

When a user reports Reviba missed a real bug:

- Label: `false-negative`
- Add a test fixture diff in `tests/fixtures/fn-NNN/` demonstrating the missed case
- Add or improve Semgrep rule / LLM prompt to catch it
- Verify fix with `pnpm test`

---

## v0.2.0 Milestone Scope

Based on dogfooding results (see [`docs/dogfooding.md`](./dogfooding.md)):

### In scope for v0.2.0

| Item | Priority | Source |
|------|----------|--------|
| Improve logic-level auth gap detection via LLM prompt engineering | P1 | Dogfooding #3, #9 |
| Tighten prototype pollution rule (partial hit on #7) | P1 | Dogfooding #7 |
| SSRF-specific LLM prompt heuristic | P1 | Dogfooding #10 |
| VS Code extension: auto-review on save (opt-in) | P2 | Phase 6 feature |
| VS Code extension: code action to dismiss finding | P2 | Phase 6 feature |
| `reviba review --watch` mode (re-run on file save in terminal) | P2 | User request |
| Config UI: `reviba config set <key> <value>` helper | P3 | Onboarding UX |
| SARIF upload to GitHub Code Scanning | P2 | CI integration |
| Support `.reviba/rules/` directory for custom Semgrep rules | P2 | Extensibility |

### Explicitly out of scope for v0.2.0
- New LLM providers beyond the supported five (anthropic, openai, nvidia, google, custom OpenAI-compatible)
- Full IDE support beyond VS Code (deferred)
- Auto-fix / code patching (deferred — high false-fix risk)

---

## Release Cadence

| Release | Target | Scope |
|---------|--------|-------|
| v0.1.0 | 2026-09-04 | Public launch — full pipeline, static + multi-provider LLM, caching, GitHub bot, VS Code ext |
| v0.1.x patch | As needed | Bug fixes, rule improvements, FP fixes |
| v0.2.0 | 2026-10-01 (target) | Items above + community feedback |

---

## First-Response SLAs

| Issue Type | First Response Target |
|------------|----------------------|
| P0 bug (breaking) | 24 hours |
| P1 bug / FP report | 3 business days |
| Feature request | 1 week (triage label + milestone assignment) |
| Question | 2 business days |

---

## Feedback Loop with `reviba feedback`

Users can run `reviba feedback` to open a pre-filled GitHub issue. The feedback command captures:
- Reviba version, OS, node version
- Finding hash (anonymised)
- User rating (helpful / not helpful)

Aggregate feedback is reviewed during weekly triage to identify systemic FP patterns.
