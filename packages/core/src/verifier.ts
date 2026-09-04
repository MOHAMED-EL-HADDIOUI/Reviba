import * as fs from 'node:fs';
import * as path from 'node:path';
import type { Finding, FileDiff } from './types.js';

export interface GroundingVerificationResult {
  valid: boolean;
  reason?: string;
}

export function verifyFindingGrounding(
  finding: Finding,
  workspaceDir: string,
  fileDiffs: FileDiff[]
): GroundingVerificationResult {
  const fullPath = path.isAbsolute(finding.file)
    ? finding.file
    : path.join(workspaceDir, finding.file);

  // 1. File existence check
  if (!fs.existsSync(fullPath)) {
    return { valid: false, reason: `File ${finding.file} does not exist on disk` };
  }

  let fileContent: string;
  try {
    fileContent = fs.readFileSync(fullPath, 'utf-8');
  } catch (err) {
    return { valid: false, reason: `Unable to read file ${finding.file}: ${(err as Error).message}` };
  }

  const lines = fileContent.split(/\r?\n/);
  const totalLines = lines.length;

  // 2. Line range boundary check
  if (finding.line_start < 1 || finding.line_start > totalLines) {
    return {
      valid: false,
      reason: `line_start ${finding.line_start} is out of file bounds (1-${totalLines})`
    };
  }

  if (finding.line_end < finding.line_start || finding.line_end > totalLines) {
    return {
      valid: false,
      reason: `line_end ${finding.line_end} is invalid for file length ${totalLines}`
    };
  }

  // 3. Diff intersection check: line must be within or immediately adjacent to changed lines
  const normalizedPath = finding.file.replace(/\\/g, '/');
  const matchingDiff = fileDiffs.find((d) => {
    const diffTo = (d.to || d.from || '').replace(/^[ab]\//, '').replace(/\\/g, '/');
    return diffTo === normalizedPath;
  });

  if (matchingDiff && matchingDiff.changedLineRanges.length > 0) {
    const margin = 2; // Allow small contextual boundary
    const overlaps = matchingDiff.changedLineRanges.some(
      (range) =>
        Math.max(finding.line_start, range.start - margin) <=
        Math.min(finding.line_end, range.end + margin)
    );

    if (!overlaps) {
      return {
        valid: false,
        reason: `Lines ${finding.line_start}-${finding.line_end} fall outside the modified diff hunks`
      };
    }
  }

  // 4. Code snippet exact match check
  if (finding.code_snippet && finding.code_snippet.trim()) {
    const margin = 3;
    const startIdx = Math.max(0, finding.line_start - 1 - margin);
    const endIdx = Math.min(totalLines, finding.line_end + margin);
    const excerpt = lines.slice(startIdx, endIdx).join('\n');

    const cleanSnippet = finding.code_snippet.trim().replace(/\r\n/g, '\n');
    const cleanExcerpt = excerpt.replace(/\r\n/g, '\n');

    // Remove leading/trailing spaces per line for comparison
    const normalizedSnippet = cleanSnippet
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .join('\n');
    const normalizedExcerpt = cleanExcerpt
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .join('\n');

    if (normalizedSnippet.includes('[REDACTED_')) {
      const escaped = normalizedSnippet.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const pattern = escaped.replace(/\\\[REDACTED_[A-Z_]+\\\]/g, '.+');
      const regex = new RegExp(pattern);
      if (!regex.test(normalizedExcerpt)) {
        return {
          valid: false,
          reason: `Quoted snippet does not match actual file contents around line ${finding.line_start}`
        };
      }
    } else if (!normalizedExcerpt.includes(normalizedSnippet)) {
      return {
        valid: false,
        reason: `Quoted snippet does not match actual file contents around line ${finding.line_start}`
      };
    }
  }

  return { valid: true };
}

export function filterGroundedFindings(
  findings: Finding[],
  workspaceDir: string,
  fileDiffs: FileDiff[]
): {
  verified: Finding[];
  ungroundedDiscarded: Array<{ finding: Finding; reason: string }>;
} {
  const verified: Finding[] = [];
  const ungroundedDiscarded: Array<{ finding: Finding; reason: string }> = [];

  for (const finding of findings) {
    const check = verifyFindingGrounding(finding, workspaceDir, fileDiffs);
    if (check.valid) {
      verified.push(finding);
    } else {
      ungroundedDiscarded.push({
        finding,
        reason: check.reason || 'Ungrounded finding discarded'
      });
    }
  }

  return { verified, ungroundedDiscarded };
}
