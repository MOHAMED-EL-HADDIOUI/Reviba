---
name: False positive report
about: Report a finding that Reviba flagged incorrectly
title: '[FALSE POSITIVE] '
labels: ['false-positive', 'triage']
assignees: ''
---

**Finding Details**
- **Finding ID**: (e.g. `3662170b9a8439d6`)
- **Rule ID**: (e.g. `packages.analyzers.rules.javascript-hardcoded-secret`)
- **Severity**: [Critical / Warning / Suggestion]

**Code Snippet**
The exact lines of code that triggered the finding:
```typescript
// paste code here
```

**Reviba's Explanation**
What did Reviba state was the issue?
```
<paste explanation here>
```

**Why this is a False Positive**
Explain why this code is safe, intended, or not a vulnerability (e.g. "This is a public mock API token in a unit test", "Input is sanitized upstream by API gateway middleware"):

**Proposed Fix / Suggestion**
How could the rule or LLM verification prompt be improved to recognize this pattern?
