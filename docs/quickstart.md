# 🚀 5-Minute Quickstart: Your First Reviba Review

This guide is 100% copy-pasteable and assumes zero prior setup. In under 5 minutes, you will initialize Reviba, review code, see a detected security flaw, and dismiss an intentional warning.

---

## Prerequisites

- **Node.js**: >= 20.0.0 (`node -v`)
- **Git**: (`git --version`)
- *(Optional)* Anthropic API Key for live Claude reasoning (`export ANTHROPIC_API_KEY="sk-ant-..."`). Reviba automatically runs in offline dry-run mode if no key is provided.

---

## Step 1: Initialize an Example Project

Open your terminal and run:

```bash
# Create and navigate to a fresh directory
mkdir my-app && cd my-app

# Initialize a git repository
git init -b main

# Initialize Reviba configuration (.reviba/ignore, reviba.config.json, CI workflow)
npx reviba init
```

---

## Step 2: Create Code with an Intentional Bug

Create a file `app.ts` containing a common security issue (hardcoded secret) and an unhandled async pattern:

```typescript
// app.ts
export function checkAccess(token: string): boolean {
  // Flaw 1: Hardcoded secret credential
  const ADMIN_SECRET_TOKEN = 'super_secret_production_key_1234';
  return token === ADMIN_SECRET_TOKEN;
}

export async function processUsers(users: string[]): Promise<void> {
  // Flaw 2: Array.forEach does not await async callbacks
  users.forEach(async (user) => {
    await fetch(`https://api.example.com/users/${user}`);
  });
}
```

---

## Step 3: Run Your First Code Review

Run Reviba against your unstaged git changes:

```bash
npx reviba review --stats
```

### What happens:
1. **Static Analysis Layer**: Semgrep detects the hardcoded credential pattern and async `forEach` antipattern.
2. **AST Context Extraction**: Identifies the enclosing `checkAccess` and `processUsers` function boundaries.
3. **Claude Reasoning Layer**: Evaluates reachability, severity, and context.
4. **Anti-Hallucination Verifier**: Validates cited lines and code snippets against physical files on disk.
5. **Output**: A color-coded terminal report with exact line numbers, explanations, and suggested fixes.

---

## Step 4: Dismiss a False Positive or Accepted Finding

If a finding is an accepted risk or expected for your test suite, dismiss it:

```bash
# Dismiss finding by its unique ID (printed in the review output)
npx reviba dismiss <finding-id> --reason "Accepted risk: used only in local testing"

# Verify dismissal state
npx reviba state
```

Run `npx reviba review` again. Notice that the dismissed finding is suppressed, and your review comes back clean!

---

## Step 5: Validate Your Setup

Run the built-in diagnostic tool to verify your local environment:

```bash
npx reviba doctor
```

🎉 **Congratulations!** You've completed the Reviba quickstart. To set up automated pull request reviews on GitHub, add `ANTHROPIC_API_KEY` to your GitHub Repository Secrets; the workflow at `.github/workflows/reviba.yml` handles the rest.
