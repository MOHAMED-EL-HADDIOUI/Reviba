import type { Tool } from '@anthropic-ai/sdk/resources/messages.js';

export const REVIEW_TOOL_NAME = 'submit_code_review';

export const REVIEW_TOOL_DEFINITION: Tool = {
  name: REVIEW_TOOL_NAME,
  description:
    'Submit structured, severity-ranked code review findings for the git diff, cross-referencing static analysis findings and AST context.',
  input_schema: {
    type: 'object',
    properties: {
      overall_summary: {
        type: 'string',
        description: 'A 2-3 sentence executive summary of the pull request quality and key risks.'
      },
      findings: {
        type: 'array',
        description: 'The list of verified, grounded review findings.',
        items: {
          type: 'object',
          properties: {
            file: {
              type: 'string',
              description: 'Relative path of the file containing the issue.'
            },
            line_start: {
              type: 'integer',
              description: 'Starting line number of the issue in the new file (1-indexed).'
            },
            line_end: {
              type: 'integer',
              description: 'Ending line number of the issue in the new file (1-indexed).'
            },
            severity: {
              type: 'string',
              enum: ['critical', 'warning', 'suggestion'],
              description: 'Severity level: critical (security flaw, data corruption, severe crash), warning (bug, edge case, memory leak, significant anti-pattern), suggestion (style, maintainability, minor optimization).'
            },
            category: {
              type: 'string',
              enum: ['bug', 'security', 'performance', 'style', 'maintainability'],
              description: 'Category of the finding.'
            },
            title: {
              type: 'string',
              description: 'Crisp, concise title summarizing the exact issue (under 80 characters).'
            },
            explanation: {
              type: 'string',
              description: 'Clear explanation of why this is an issue, the exact risk/failure mode, and how it impacts the system.'
            },
            suggested_fix: {
              type: 'string',
              description: 'Concrete code replacement or fix snippet.'
            },
            confidence: {
              type: 'number',
              minimum: 0,
              maximum: 1,
              description: 'Calibrated confidence score between 0.0 and 1.0. Flag only high-confidence issues (>= 0.7).'
            },
            code_snippet: {
              type: 'string',
              description: 'The exact lines from the code that contain the issue. MUST be verbatim from the input.'
            },
            rule_id: {
              type: 'string',
              description: 'If this finding enriches or references a static analyzer rule, specify rule_id.'
            },
            is_static_enrichment: {
              type: 'boolean',
              description: 'True if this finding validates or enriches a static analyzer finding (Semgrep/ESLint).'
            }
          },
          required: [
            'file',
            'line_start',
            'line_end',
            'severity',
            'category',
            'title',
            'explanation',
            'confidence'
          ]
        }
      }
    },
    required: ['findings']
  }
};
