# Security Policy

The Reviba team takes the security of our software, dependencies, and our users' code seriously. Because Reviba processes proprietary source code, diff hunks, and interacts with third-party APIs, protecting credentials and confidentiality is paramount.

## Supported Versions

Only the latest major/minor release of Reviba receives security updates.

| Version | Supported          |
| ------- | ------------------ |
| 0.1.x   | :white_check_mark: |
| < 0.1.0 | :x:                |

## Reporting a Vulnerability

**Do NOT report security vulnerabilities through public GitHub issues.**

If you believe you have discovered a security vulnerability in Reviba (e.g. credential leakage, unintended telemetry, remote code execution in analyzers, or command injection vectors), please report it via private disclosure:

1. **GitHub Security Advisory**: Open a draft advisory under the [Security Advisories](https://github.com/reviba/reviba/security/advisories) tab.
2. **Email**: Send an encrypted report to `security@reviba.dev`.

### What to Include
- Detailed description of the vulnerability.
- Proof-of-concept (PoC) script, test fixture, or reproduction steps.
- The impact on users or CI/CD pipelines.
- Any suggested remediations or patches.

## Response Commitment
- **Initial Response**: Within 48 hours.
- **Triage & Assessment**: Within 5 business days.
- **Coordinated Disclosure**: We aim to resolve and release patched versions within 14 days of confirmation before any public disclosure.
