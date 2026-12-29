// The before/after diffs Sink shows for Claude Code's file edits and writes.
import path from 'node:path';
import { workspaceHost } from '../../workspace/host.js';
import type { DiffLine, FileDiff } from '@sink/shared';

// ============================================================================
// Diff Computation for File Edit / Write Approvals & Steps
// ============================================================================

export function computeLineDiff(
  oldText: string,
  newText: string,
  filePath: string,
  status?: 'added' | 'modified' | 'deleted' | 'renamed',
): FileDiff {
  const oldLines = oldText.length === 0 ? [] : oldText.replace(/\r\n/g, '\n').split('\n');
  const newLines = newText.length === 0 ? [] : newText.replace(/\r\n/g, '\n').split('\n');

  const lines: DiffLine[] = [];
  let additions = 0;
  let deletions = 0;

  // Use LCS for reasonably sized files; fall back to pure remove+add for huge inputs.
  const MAX_LCS_CELLS = 250_000;
  if (
    oldLines.length * newLines.length <= MAX_LCS_CELLS &&
    (oldLines.length > 0 || newLines.length > 0)
  ) {
    const m = oldLines.length;
    const n = newLines.length;
    const dp = new Int32Array((m + 1) * (n + 1));
    const stride = n + 1;

    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        if (oldLines[i] === newLines[j]) {
          dp[i * stride + j] = dp[(i + 1) * stride + (j + 1)] + 1;
        } else {
          const down = dp[(i + 1) * stride + j];
          const right = dp[i * stride + (j + 1)];
          dp[i * stride + j] = down >= right ? down : right;
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (oldLines[i] === newLines[j]) {
        lines.push({
          type: 'context',
          content: oldLines[i],
          oldLineNumber: i + 1,
          newLineNumber: j + 1,
        });
        i++;
        j++;
      } else if (dp[(i + 1) * stride + j] >= dp[i * stride + (j + 1)]) {
        lines.push({
          type: 'remove',
          content: oldLines[i],
          oldLineNumber: i + 1,
          newLineNumber: null,
        });
        deletions++;
        i++;
      } else {
        lines.push({
          type: 'add',
          content: newLines[j],
          oldLineNumber: null,
          newLineNumber: j + 1,
        });
        additions++;
        j++;
      }
    }
    while (i < m) {
      lines.push({
        type: 'remove',
        content: oldLines[i],
        oldLineNumber: i + 1,
        newLineNumber: null,
      });
      deletions++;
      i++;
    }
    while (j < n) {
      lines.push({
        type: 'add',
        content: newLines[j],
        oldLineNumber: null,
        newLineNumber: j + 1,
      });
      additions++;
      j++;
    }
  } else {
    for (let i = 0; i < oldLines.length; i++) {
      lines.push({
        type: 'remove',
        content: oldLines[i],
        oldLineNumber: i + 1,
        newLineNumber: null,
      });
      deletions++;
    }
    for (let j = 0; j < newLines.length; j++) {
      lines.push({
        type: 'add',
        content: newLines[j],
        oldLineNumber: null,
        newLineNumber: j + 1,
      });
      additions++;
    }
  }

  // Build compact unified diff string
  const unifiedLines: string[] = [`--- a/${filePath}`, `+++ b/${filePath}`];
  for (const line of lines) {
    if (line.type === 'add') unifiedLines.push(`+${line.content}`);
    else if (line.type === 'remove') unifiedLines.push(`-${line.content}`);
    else if (line.type === 'context') unifiedLines.push(` ${line.content}`);
    else unifiedLines.push(line.content);
  }

  const inferredStatus =
    status ??
    (oldText.length === 0 && newText.length > 0
      ? 'added'
      : newText.length === 0 && oldText.length > 0
        ? 'deleted'
        : 'modified');

  return {
    path: filePath,
    status: inferredStatus,
    additions,
    deletions,
    lines,
    unifiedDiff: unifiedLines.join('\n'),
  };
}

export async function buildFileDiffsFromToolInput(
  toolName: string,
  input: Record<string, unknown> | undefined,
  projectPath: string,
  readExistingFile = false,
): Promise<FileDiff[] | null> {
  if (!input) return null;

  const rawPath =
    (typeof input.file_path === 'string' && input.file_path) ||
    (typeof input.path === 'string' && input.path) ||
    (typeof input.notebook_path === 'string' && input.notebook_path) ||
    '';

  if (!rawPath) return null;
  const displayPath = toDisplayPath(rawPath, projectPath);

  if (toolName === 'Edit' || toolName === 'StrReplace' || toolName === 'replace_file_content') {
    const oldStr = typeof input.old_string === 'string' ? input.old_string : '';
    const newStr = typeof input.new_string === 'string' ? input.new_string : '';
    if (!oldStr && !newStr) return null;
    return [computeLineDiff(oldStr, newStr, displayPath, 'modified')];
  }

  if (toolName === 'MultiEdit' && Array.isArray(input.edits)) {
    const allLines: DiffLine[] = [];
    let totalAdd = 0;
    let totalDel = 0;
    const unifiedParts: string[] = [`--- a/${displayPath}`, `+++ b/${displayPath}`];

    input.edits.forEach((edit, idx) => {
      if (!edit || typeof edit !== 'object') return;
      const rec = edit as Record<string, unknown>;
      const oldStr = typeof rec.old_string === 'string' ? rec.old_string : '';
      const newStr = typeof rec.new_string === 'string' ? rec.new_string : '';
      if (idx > 0) {
        allLines.push({ type: 'hunk', content: `@@ edit ${idx + 1} @@` });
        unifiedParts.push(`@@ edit ${idx + 1} @@`);
      }
      const d = computeLineDiff(oldStr, newStr, displayPath, 'modified');
      totalAdd += d.additions;
      totalDel += d.deletions;
      if (d.lines) {
        for (const l of d.lines) {
          allLines.push(l);
          if (l.type === 'add') unifiedParts.push(`+${l.content}`);
          else if (l.type === 'remove') unifiedParts.push(`-${l.content}`);
          else if (l.type === 'context') unifiedParts.push(` ${l.content}`);
        }
      }
    });

    if (allLines.length === 0) return null;
    return [
      {
        path: displayPath,
        status: 'modified',
        additions: totalAdd,
        deletions: totalDel,
        lines: allLines,
        unifiedDiff: unifiedParts.join('\n'),
      },
    ];
  }

  if (toolName === 'Write') {
    const content = typeof input.content === 'string' ? input.content : '';
    let existing = '';
    let existed = false;
    if (readExistingFile) {
      try {
        const resolved = path.isAbsolute(rawPath) ? rawPath : path.resolve(projectPath, rawPath);
        // Read in the Workspace, where the agent writes it; a file over 500 KB is shown as new.
        const { client } = await workspaceHost();
        existing = (await client.readBytes(resolved, 512_000)).data.toString('utf8');
        existed = true;
      } catch {
        existed = false;
      }
    }
    return [computeLineDiff(existing, content, displayPath, existed ? 'modified' : 'added')];
  }

  if (toolName === 'NotebookEdit') {
    const newSource = typeof input.new_source === 'string' ? input.new_source : '';
    const editMode = typeof input.edit_mode === 'string' ? input.edit_mode : 'replace';
    if (editMode === 'delete') {
      return [computeLineDiff(newSource || '(cell removed)', '', displayPath, 'modified')];
    }
    if (newSource) {
      return [computeLineDiff('', newSource, displayPath, 'modified')];
    }
  }

  return null;
}

export function toDisplayPath(filePath: string, projectPath: string): string {
  if (!filePath) return '';
  if (!projectPath) return filePath;
  const rel = path.relative(projectPath, filePath);
  if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
    return rel;
  }
  return filePath;
}
