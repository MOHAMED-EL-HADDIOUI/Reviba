import { describe, it, expect } from 'vitest';
import { parseGitDiff } from '../packages/core/src/diff.js';

const SAMPLE_DIFF = `
diff --git a/src/auth.ts b/src/auth.ts
index e69de29..b4f2c5d 100644
--- a/src/auth.ts
+++ b/src/auth.ts
@@ -10,4 +10,6 @@ export function verifyToken(token: string) {
   if (!token) throw new Error('Missing token');
-  return jwt.verify(token, 'hardcoded_secret');
+  const secret = process.env.JWT_SECRET;
+  if (!secret) throw new Error('JWT_SECRET unset');
+  return jwt.verify(token, secret);
 }
`;

describe('Git Diff Parser', () => {
  it('parses unified diff and extracts changed line ranges', () => {
    const files = parseGitDiff(SAMPLE_DIFF);
    expect(files).toHaveLength(1);

    const file = files[0];
    expect(file.to).toBe('src/auth.ts');
    expect(file.hunks).toHaveLength(1);

    // Lines 11-13 in the new file are added
    expect(file.changedLineRanges.length).toBeGreaterThan(0);
    const range = file.changedLineRanges[0];
    expect(range.start).toBe(11);
    expect(range.end).toBe(13);
  });

  it('handles empty diff gracefully', () => {
    expect(parseGitDiff('')).toEqual([]);
    expect(parseGitDiff('   \n  ')).toEqual([]);
  });
});
