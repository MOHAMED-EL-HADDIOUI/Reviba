# Show HN: Reviba – An AI Code Review Assistant Built on Ground-Truth Static Analysis

<p align="center">
  <img src="../logo/logo.png" alt="Reviba Logo" width="160"/>
</p>

Hey HN,

I built **Reviba** ([github.com/reviba/reviba](https://github.com/reviba/reviba)), an open-source CLI and GitHub PR review assistant. 

### Why another AI review tool?
Most LLM-based code reviewers hallucinate non-existent line numbers, fabricate APIs, or generate verbose walls of obvious comments ("consider adding comments here"). Meanwhile, raw static analysis tools (like Semgrep or linters) have zero hallucinations but trigger lots of false positives on test fixtures, error message strings, or sanitized inputs.

Reviba combines both into a hybrid pipeline:
1. **Deterministic Static Analysis**: Runs Semgrep and linters over modified lines to establish ground-truth candidates.
2. **AST Context Extraction**: Extracts surrounding function and class boundaries across TypeScript, Python, Go, and Java so the model understands the surrounding context.
3. **LLM Reasoning Layer** (your choice: Anthropic Claude, OpenAI GPT, NVIDIA NIM, Google Gemini, or any OpenAI-compatible endpoint): Evaluates reachability, severity, and context like a senior staff engineer.
4. **Anti-Hallucination Grounding Engine**: Every finding cited by the LLM is verified against the physical file on disk and diff boundaries before it can be reported. Any fabricated citation is dropped.
5. **Persistent State Memory**: Dismiss false positives or accepted risks with `reviba dismiss <id> --reason "..."`. Reviba remembers across commits and PR pushes.

---

### Real-World Validation (Not Just Synthetic Fixtures)

Before launching, we benchmarked Reviba against real open-source repositories with known CVEs and production codebases:

- **`appsecco/dvna` (Vulnerable Node/Express app)**:
  - Detected CWE-89 SQL injection (`var query = "SELECT ... WHERE login='" + req.body.login + "'"`) and suggested parameterized bindings.
  - Detected CWE-78 Command injection (`exec('ping -c 2 ' + req.body.address)`).
  - Detected unhandled async loops (`Array.forEach(async ...)`).
  - **Result**: 100% precision, 100% recall.
- **`OWASP/NodeGoat` (Benchmark repo)**:
  - Evaluated 17 files. Initially, naive regex rules triggered false positives on UI error strings (`const errorMessage = "Invalid username and/or password"`). Reviba's LLM reasoning tier verified context and eliminated the false positives.
  - **Result**: 0 false positives.
- **`sindresorhus/is` (Clean production TypeScript)**:
  - Scanned full complex type-checking codebase.
  - **Result**: 0 findings reported. Proved Reviba doesn't generate spam on clean code.

Detailed methodology and findings are documented in [`docs/validation.md`](https://github.com/reviba/reviba/blob/main/docs/validation.md).

---

### What Reviba is NOT (Honest Limitations)

1. **Not a code generator**: Reviba does not write code, autocomplete, or act as an agentic pair-programmer. It only reviews code.
2. **Not a replacement for architectural review**: Reviba cannot tell you if your domain modeling or microservices topology makes business sense.
3. **Not a whole-repo inter-procedural taint engine**: Reviba scopes to changed PR diffs and enclosing AST blocks. If a source and sink are 4 hops away across untouched files, deep taint engines like CodeQL are better suited.

---

### Try It in 30 Seconds

```bash
# In any git repository with uncommitted or staged changes (pick ONE provider key):
export ANTHROPIC_API_KEY="sk-ant-..."   # or OPENAI_API_KEY, NVIDIA_API_KEY, GOOGLE_API_KEY
npx reviba review --stats

# Or try offline dry-run mode (no API key needed):
npx reviba review --dry-run
```

- Code: [github.com/reviba/reviba](https://github.com/reviba/reviba)
- License: MIT

I'd love feedback from developers and security folks on edge cases, rules you'd like to see, or false positives you encounter!
