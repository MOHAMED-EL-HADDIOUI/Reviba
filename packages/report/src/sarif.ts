import type { ReviewResult, Severity } from '@reviba/core';

export class SarifRenderer {
  public render(result: ReviewResult): string {
    const rulesMap = new Map<string, { id: string; name: string; shortDescription: { text: string } }>();

    for (const f of result.findings) {
      const ruleId = f.rule_id || `reviba-${f.category}-${f.id.slice(0, 8)}`;
      if (!rulesMap.has(ruleId)) {
        rulesMap.set(ruleId, {
          id: ruleId,
          name: f.title,
          shortDescription: {
            text: f.title
          }
        });
      }
    }

    const sarifResults = result.findings.map((f) => {
      const ruleId = f.rule_id || `reviba-${f.category}-${f.id.slice(0, 8)}`;
      return {
        ruleId,
        level: this.mapLevel(f.severity),
        message: {
          text: `${f.title}: ${f.explanation}`
        },
        locations: [
          {
            physicalLocation: {
              artifactLocation: {
                uri: f.file.replace(/\\/g, '/')
              },
              region: {
                startLine: f.line_start,
                endLine: f.line_end
              }
            }
          }
        ],
        properties: {
          category: f.category,
          confidence: f.confidence,
          source: f.source,
          suggestedFix: f.suggested_fix
        }
      };
    });

    const sarif = {
      $schema: 'https://raw.githubusercontent.com/oasis-tcs/sarif-spec/master/Schemata/sarif-schema-2.1.0.json',
      version: '2.1.0',
      runs: [
        {
          tool: {
            driver: {
              name: 'Reviba',
              version: '0.1.0',
              informationUri: 'https://github.com/reviba/reviba',
              rules: Array.from(rulesMap.values())
            }
          },
          results: sarifResults
        }
      ]
    };

    return JSON.stringify(sarif, null, 2);
  }

  private mapLevel(severity: Severity): 'error' | 'warning' | 'note' {
    switch (severity) {
      case 'critical':
        return 'error';
      case 'warning':
        return 'warning';
      default:
        return 'note';
    }
  }
}
