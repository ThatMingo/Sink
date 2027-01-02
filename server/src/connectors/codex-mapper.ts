import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parseUnifiedDiff, type ApprovalResolution } from '@sink/shared';
import {
  dataAddressNote,
  embeddedFileOf,
  viewedPictureNote,
  withoutCutPictures,
} from '../embedded-files.js';
import {
  buildCodexQuestionForm,
  buildMcpElicitationForm,
  codexAnswersFromForm,
  mcpContentFromForm,
} from './approval-forms.js';
import type {
  ApprovalOption,
  Attachment,
  ContextUsage,
  TokenCounts,
  DiffLine,
  FileDiff,
  StepItem,
  StepKind,
  StepStatus,
  Turn,
  TurnStatus,
  WorkBlockItem,
} from '@sink/shared';
import type {
  CodexApplyPatchApprovalLegacyParams,
  CodexCollabAgentTool,
  CodexCommandAction,
  CodexCommandExecutionRequestApprovalParams,
  CodexExecCommandApprovalLegacyParams,
  CodexFileChangeRequestApprovalParams,
  CodexFileUpdateChange,
  CodexMcpServerElicitationRequestParams,
  CodexPermissionsRequestApprovalParams,
  CodexThread,
  CodexThreadItem,
  CodexThreadTokenUsage,
  CodexTokenUsageBreakdown,
  CodexToolRequestUserInputQuestion,
  CodexTurn,
  CodexTurnError,
  CodexUserInput,
} from './codex-rpc.js';
import { askCardTitle } from './ask-others.js';
import type { ConnectorApprovalRequest, LoadedSessionTranscript } from './types.js';

// ============================================================================
// Pure Pass-Through UserInput Builder
// ============================================================================

export function buildCodexUserInputs(
  text: string,
  attachments: Attachment[] = [],
): CodexUserInput[] {
  const inputs: CodexUserInput[] = [];

  if (text.length > 0 || attachments.length === 0) {
    inputs.push({
      type: 'text',
      text,
      text_elements: [],
    });
  }

  for (const att of attachments) {
    if (att.kind === 'image') {
      if (att.storagePath) {
        inputs.push({ type: 'localImage', path: att.storagePath });
      } else if (att.url) {
        inputs.push({ type: 'image', url: att.url });
      } else {
        throw new Error(`The attached image "${att.name}" could not be read.`);
      }
    } else if (att.kind === 'pasted_text') {
      const pasted =
        att.textContent ?? (att.storagePath ? readFileSync(att.storagePath, 'utf8') : '');
      if (pasted) {
        inputs.push({
          type: 'text',
          text: pasted,
          text_elements: [],
        });
      }
    } else if (att.kind === 'file') {
      if (att.storagePath) {
        inputs.push({
          type: 'mention',
          name: att.name,
          path: att.storagePath,
        });
      } else if (att.textContent) {
        inputs.push({
          type: 'text',
          text: att.textContent,
          text_elements: [],
        });
      }
    }
  }

  return inputs;
}

// ============================================================================
// Unified Diff Parsers
// ============================================================================

/** A whole file as one change: every line added (a new file) or removed (a deleted one). */
function wholeFileDiff(content: string, type: 'add' | 'remove') {
  const rows = content.split(/\r?\n/);
  // The end of the last line is not a line of its own.
  if (rows.at(-1) === '') rows.pop();
  const added = type === 'add';
  const lines: DiffLine[] = rows.map((row, index) => ({
    type,
    content: row,
    oldLineNumber: added ? null : index + 1,
    newLineNumber: added ? index + 1 : null,
  }));
  return {
    additions: added ? rows.length : 0,
    deletions: added ? 0 : rows.length,
    unifiedDiff: rows.map((row) => `${added ? '+' : '-'}${row}`).join('\n'),
    lines,
  };
}

export function mapFileUpdateChangesToDiffs(changes: CodexFileUpdateChange[]): {
  diffs: FileDiff[];
  additions: number;
  deletions: number;
} {
  const diffs: FileDiff[] = [];
  let totalAdditions = 0;
  let totalDeletions = 0;

  for (const change of changes) {
    const text = change.diff ?? '';
    // For a new or deleted file Codex sends the file itself here, not a list of changes (app-server, `item/fileChange`).
    const whole =
      (change.kind?.type === 'add' || change.kind?.type === 'delete') && !/^@@ -\d/m.test(text)
        ? wholeFileDiff(text, change.kind.type === 'add' ? 'add' : 'remove')
        : null;
    const parsed = whole ?? parseUnifiedDiff(text);
    let status: FileDiff['status'] = 'modified';
    let oldPath: string | undefined;

    if (change.kind?.type === 'add') {
      status = 'added';
    } else if (change.kind?.type === 'delete') {
      status = 'deleted';
    } else if (change.kind?.type === 'update' && change.kind.move_path) {
      status = 'renamed';
      oldPath = change.path;
    }

    totalAdditions += parsed.additions;
    totalDeletions += parsed.deletions;

    diffs.push({
      path:
        change.kind?.type === 'update' && change.kind.move_path
          ? change.kind.move_path
          : change.path,
      oldPath,
      status,
      additions: parsed.additions,
      deletions: parsed.deletions,
      unifiedDiff: whole?.unifiedDiff ?? change.diff,
      lines: parsed.lines,
    });
  }

  return { diffs, additions: totalAdditions, deletions: totalDeletions };
}

export function mapLegacyFileChangesToDiffs(
  fileChanges: CodexApplyPatchApprovalLegacyParams['fileChanges'],
): FileDiff[] {
  const diffs: FileDiff[] = [];
  for (const [filePath, change] of Object.entries(fileChanges ?? {})) {
    if (!change) continue;
    if (change.type === 'add' || change.type === 'delete') {
      const added = change.type === 'add';
      diffs.push({
        path: filePath,
        status: added ? 'added' : 'deleted',
        ...wholeFileDiff(change.content, added ? 'add' : 'remove'),
      });
    } else {
      const parsed = parseUnifiedDiff(change.unified_diff ?? '');
      diffs.push({
        path: change.move_path || filePath,
        oldPath: change.move_path ? filePath : undefined,
        status: change.move_path ? 'renamed' : 'modified',
        additions: parsed.additions,
        deletions: parsed.deletions,
        unifiedDiff: change.unified_diff,
        lines: parsed.lines,
      });
    }
  }
  return diffs;
}

// ============================================================================
// Step & Subagent Mapping
// ============================================================================

export function formatShortId(id: string): string {
  return id.length > 10 ? id.slice(0, 8) : id;
}

export function resolveSubagentLabel(
  agentThreadId: string | undefined,
  knownSubagentNames: Map<string, string>,
  fallbackModel?: string | null,
): string {
  if (agentThreadId) {
    const known = knownSubagentNames.get(agentThreadId);
    if (known) return known;
    return `subagent-${formatShortId(agentThreadId)}`;
  }
  if (fallbackModel) return `subagent (${fallbackModel})`;
  return 'subagent';
}

function mapCommandAction(
  command: string,
  actions: CodexCommandAction[] | undefined,
  inProgress: boolean,
): { kind: StepKind; verb: string; target: string } {
  if (actions && actions.length === 1) {
    const act = actions[0];
    if (act.type === 'read') {
      return {
        kind: 'read',
        verb: inProgress ? 'Reading' : 'Read',
        target: act.path || act.name || command,
      };
    }
    if (act.type === 'listFiles') {
      return {
        kind: 'read',
        verb: inProgress ? 'Listing' : 'Listed',
        target: act.path || '.',
      };
    }
    if (act.type === 'search') {
      return {
        kind: 'search',
        verb: inProgress ? 'Searching' : 'Searched',
        target: [act.query, act.path].filter(Boolean).join(' in ') || command,
      };
    }
  }
  return {
    kind: 'command',
    verb: inProgress ? 'Running' : 'Ran',
    target: command,
  };
}

function mapCodexStatus(status: string | undefined): StepStatus {
  switch (status) {
    case 'inProgress':
      return 'running';
    case 'completed':
      return 'completed';
    case 'failed':
      return 'failed';
    case 'declined':
      return 'denied';
    default:
      return 'completed';
  }
}

function mapCollabVerb(tool: CodexCollabAgentTool, inProgress: boolean): string {
  switch (tool) {
    case 'spawnAgent':
      return inProgress ? 'Spawning subagent' : 'Spawned subagent';
    case 'sendInput':
      return inProgress ? 'Messaging subagent' : 'Messaged subagent';
    case 'resumeAgent':
      return inProgress ? 'Resuming subagent' : 'Resumed subagent';
    case 'wait':
      return inProgress ? 'Waiting for subagent' : 'Waited for subagent';
    case 'closeAgent':
      return inProgress ? 'Closing subagent' : 'Closed subagent';
    default:
      return inProgress ? 'Running subagent' : 'Subagent';
  }
}

function formatCollabStatesOutput(
  agentsStates: Record<string, { status: string; message: string | null } | undefined> | undefined,
  knownSubagentNames: Map<string, string>,
): string | null {
  if (!agentsStates) return null;
  const lines: string[] = [];
  for (const [agentId, state] of Object.entries(agentsStates)) {
    if (!state) continue;
    const label = resolveSubagentLabel(agentId, knownSubagentNames);
    const msgPart = state.message ? `: ${state.message}` : '';
    lines.push(`[${label}] (${state.status})${msgPart}`);
  }
  return lines.length > 0 ? lines.join('\n\n') : null;
}

function serializeMcpResult(
  result: {
    content: unknown[];
    structuredContent: unknown;
  } | null,
): string | null {
  if (!result) return null;
  const parts: string[] = [];
  if (Array.isArray(result.content)) {
    for (const block of result.content) {
      if (
        block &&
        typeof block === 'object' &&
        'text' in block &&
        typeof (block as { text?: unknown }).text === 'string'
      ) {
        parts.push(withoutCutPictures((block as { text: string }).text));
      } else {
        const file =
          block && typeof block === 'object'
            ? embeddedFileOf(block as Record<string, unknown>)
            : null;
        parts.push(file ?? JSON.stringify(block, null, 2));
      }
    }
  }
  if (result.structuredContent !== null && result.structuredContent !== undefined) {
    parts.push(JSON.stringify(result.structuredContent, null, 2));
  }
  return parts.length > 0 ? parts.join('\n') : null;
}

export function mapCodexItemToStep(
  item: CodexThreadItem,
  startedAtIso: string,
  knownSubagentNames: Map<string, string>,
): Omit<StepItem, 'sessionId' | 'turnId'> | null {
  switch (item.type) {
    case 'commandExecution': {
      const inProgress = item.status === 'inProgress';
      const mapped = mapCommandAction(item.command, item.commandActions, inProgress);
      return {
        id: item.id,
        toolCallId: item.id,
        kind: mapped.kind,
        toolName: 'shell',
        verb: mapped.verb,
        target: mapped.target,
        status: mapCodexStatus(item.status),
        startedAt: startedAtIso,
        durationMs: item.durationMs ?? null,
        input: { command: item.command, cwd: item.cwd },
        output: item.aggregatedOutput ?? null,
        exitCode: item.exitCode ?? null,
        cwd: item.cwd ?? null,
        error:
          item.status === 'failed'
            ? item.exitCode !== null && item.exitCode !== undefined
              ? `Exited with code ${item.exitCode}`
              : 'Command failed'
            : item.status === 'declined'
              ? 'Command declined by user'
              : null,
      };
    }

    case 'fileChange': {
      const inProgress = item.status === 'inProgress';
      const changes = item.changes ?? [];
      const { diffs, additions, deletions } = mapFileUpdateChangesToDiffs(changes);
      const allAdds = changes.length > 0 && changes.every((c) => c.kind?.type === 'add');
      const allDeletes = changes.length > 0 && changes.every((c) => c.kind?.type === 'delete');
      const verb = allAdds
        ? inProgress
          ? 'Creating'
          : 'Created'
        : allDeletes
          ? inProgress
            ? 'Deleting'
            : 'Deleted'
          : inProgress
            ? 'Editing'
            : 'Edited';
      const target =
        changes.length === 1
          ? changes[0].path
          : changes.length > 1
            ? `${changes.length} files`
            : 'files';
      const note =
        changes.length > 1 ? changes.map((c) => path.basename(c.path)).join(', ') : undefined;

      return {
        id: item.id,
        toolCallId: item.id,
        kind: allAdds ? 'write' : 'edit',
        toolName: 'apply_patch',
        verb,
        target,
        note,
        status: mapCodexStatus(item.status),
        startedAt: startedAtIso,
        diff: diffs,
        additions,
        deletions,
        error:
          item.status === 'failed'
            ? 'File patch failed'
            : item.status === 'declined'
              ? 'File change declined by user'
              : null,
      };
    }

    case 'mcpToolCall': {
      const inProgress = item.status === 'inProgress';
      return {
        id: item.id,
        toolCallId: item.id,
        kind: 'mcp',
        toolName: `${item.server}/${item.tool}`,
        verb: inProgress ? `Calling ${item.server}` : `Called ${item.server}`,
        target: item.tool,
        status: mapCodexStatus(item.status),
        startedAt: startedAtIso,
        durationMs: item.durationMs ?? null,
        input: item.arguments,
        output: serializeMcpResult(item.result),
        error: item.error?.message ?? null,
      };
    }

    case 'dynamicToolCall': {
      const inProgress = item.status === 'inProgress';
      const fullName = item.namespace ? `${item.namespace}/${item.tool}` : item.tool;
      const textOut = item.contentItems
        ?.map((ci) =>
          ci.type === 'inputText'
            ? ci.text
            : ci.type === 'inputImage'
              ? (dataAddressNote(ci.imageUrl) ?? `[image: ${ci.imageUrl}]`)
              : (dataAddressNote(ci.audioUrl) ?? `[audio: ${ci.audioUrl}]`),
        )
        .join('\n');
      return {
        id: item.id,
        toolCallId: item.id,
        kind: 'tool',
        toolName: fullName,
        verb: inProgress ? 'Calling' : 'Called',
        target: fullName,
        status: mapCodexStatus(item.status),
        startedAt: startedAtIso,
        durationMs: item.durationMs ?? null,
        input: item.arguments,
        output: textOut || null,
        error: item.status === 'failed' || item.success === false ? 'Tool call failed' : null,
      };
    }

    case 'collabAgentToolCall': {
      const inProgress = item.status === 'inProgress';
      const primaryAgentId = item.receiverThreadIds?.[0] ?? item.senderThreadId;
      const subagentName = resolveSubagentLabel(primaryAgentId, knownSubagentNames, item.model);
      const receiverLabels = (item.receiverThreadIds ?? []).map((id) =>
        resolveSubagentLabel(id, knownSubagentNames, item.model),
      );
      const promptSnippet = item.prompt
        ? item.prompt.length > 90
          ? `${item.prompt.slice(0, 87)}…`
          : item.prompt
        : undefined;
      const noteParts = [
        item.model ? `model: ${item.model}` : null,
        item.reasoningEffort ? `effort: ${item.reasoningEffort}` : null,
        receiverLabels.length > 1 ? `agents: ${receiverLabels.join(', ')}` : null,
      ].filter(Boolean);

      return {
        id: item.id,
        toolCallId: item.id,
        kind: 'subagent',
        toolName: `collab:${item.tool}`,
        subagentId: primaryAgentId,
        subagentName,
        verb: mapCollabVerb(item.tool, inProgress),
        target: promptSnippet || receiverLabels.join(', ') || subagentName,
        note: noteParts.length > 0 ? noteParts.join(' · ') : undefined,
        status: mapCodexStatus(item.status),
        startedAt: startedAtIso,
        input: {
          tool: item.tool,
          prompt: item.prompt,
          model: item.model,
          reasoningEffort: item.reasoningEffort,
          senderThreadId: item.senderThreadId,
          receiverThreadIds: item.receiverThreadIds,
        },
        output: formatCollabStatesOutput(item.agentsStates, knownSubagentNames),
        error: item.status === 'failed' ? 'Subagent operation failed' : null,
      };
    }

    case 'subAgentActivity': {
      const label = item.agentPath
        ? path.basename(item.agentPath) || item.agentPath
        : resolveSubagentLabel(item.agentThreadId, knownSubagentNames);
      if (item.agentThreadId && label) {
        knownSubagentNames.set(item.agentThreadId, label);
      }
      const verb =
        item.kind === 'started'
          ? 'Subagent started'
          : item.kind === 'interacted'
            ? 'Subagent interacted'
            : 'Subagent interrupted';
      return {
        id: item.id,
        toolCallId: item.id,
        kind: 'subagent',
        toolName: `subAgentActivity:${item.kind}`,
        subagentId: item.agentThreadId,
        subagentName: label,
        verb,
        target: item.agentPath || item.agentThreadId,
        status: item.kind === 'interrupted' ? 'cancelled' : 'completed',
        startedAt: startedAtIso,
      };
    }

    case 'webSearch': {
      return {
        id: item.id,
        toolCallId: item.id,
        kind: 'web',
        toolName: 'webSearch',
        verb: 'Searched web',
        target: item.query,
        status: 'completed',
        startedAt: startedAtIso,
        input: { query: item.query, action: item.action },
        output: item.results ? JSON.stringify(item.results, null, 2) : null,
      };
    }

    case 'imageView': {
      return {
        id: item.id,
        toolCallId: item.id,
        kind: 'read',
        toolName: 'imageView',
        verb: 'Viewed image',
        target: item.path,
        status: 'completed',
        startedAt: startedAtIso,
        input: { path: item.path },
        output: viewedPictureNote(item.path),
      };
    }

    case 'imageGeneration': {
      return {
        id: item.id,
        toolCallId: item.id,
        kind: 'other',
        toolName: 'imageGeneration',
        verb: 'Generated image',
        status: 'completed',
        startedAt: startedAtIso,
        // Codex saves the picture in its own folder and says where, once it is done.
        ...(typeof item.savedPath === 'string'
          ? { input: { path: item.savedPath }, output: viewedPictureNote(item.savedPath) }
          : {}),
      };
    }

    default:
      return null;
  }
}

export function mapCodexItemCompletionPatch(
  item: CodexThreadItem,
  completedAtIso: string,
  startedAtMs: number | undefined,
  knownSubagentNames: Map<string, string>,
): Partial<StepItem> | null {
  const mapped = mapCodexItemToStep(item, completedAtIso, knownSubagentNames);
  if (!mapped) return null;

  const computedDuration =
    mapped.durationMs ?? (startedAtMs !== undefined ? Math.max(0, Date.now() - startedAtMs) : null);

  return {
    verb: mapped.verb,
    target: mapped.target,
    ...(item.type === 'imageGeneration' ? { input: mapped.input } : {}),
    note: mapped.note,
    status: mapped.status === 'running' ? 'completed' : mapped.status,
    completedAt: completedAtIso,
    durationMs: computedDuration,
    output: mapped.output,
    diff: mapped.diff,
    additions: mapped.additions,
    deletions: mapped.deletions,
    exitCode: mapped.exitCode,
    error: mapped.error,
    subagentId: mapped.subagentId,
    subagentName: mapped.subagentName,
  };
}

// ============================================================================
// Context Usage & Rate-Limit Detection
// ============================================================================

export function mapCodexTokenUsage(
  tokenUsage: CodexThreadTokenUsage,
  fallbackContextWindow?: number | null,
): ContextUsage | null {
  const maxTokens = tokenUsage.modelContextWindow ?? fallbackContextWindow ?? null;
  // `last` = the latest model call, i.e. what is in the context now.
  // `total` = sum of every call in the thread (grows far past the window), so
  // it is never a context size and must not be shown as one.
  const breakdown = tokenUsage.last && tokenUsage.last.totalTokens > 0 ? tokenUsage.last : null;
  if (!breakdown || !maxTokens || maxTokens <= 0) {
    return null;
  }
  const usedTokens = breakdown.totalTokens || breakdown.inputTokens + breakdown.outputTokens;
  const percentage = Math.min(100, Math.max(0, Math.round((usedTokens / maxTokens) * 1000) / 10));

  return {
    usedTokens,
    maxTokens,
    percentage,
    inputTokens: breakdown.inputTokens,
    outputTokens: breakdown.outputTokens,
    cachedTokens: breakdown.cachedInputTokens,
    reasoningTokens: breakdown.reasoningOutputTokens,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * A Codex count in the Usage Panel's words. Codex's input includes what was read from the cache (and written to it), so
 * the input left is the rest; together they add up to Codex's own total.
 */
export function codexTokenCounts(b: CodexTokenUsageBreakdown): TokenCounts {
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);
  const cacheRead = n(b.cachedInputTokens);
  const cacheWrite = n(b.cacheWriteInputTokens);
  return {
    input: Math.max(0, n(b.inputTokens) - cacheRead - cacheWrite),
    cacheRead,
    cacheWrite,
    output: n(b.outputTokens),
  };
}

export function isCodexRateLimitError(err: CodexTurnError | null | undefined): boolean {
  if (!err) return false;
  const info = err.codexErrorInfo;
  if (info === 'usageLimitExceeded' || info === 'sessionBudgetExceeded') {
    return true;
  }
  if (info && typeof info === 'object') {
    for (const val of Object.values(info)) {
      if (val && typeof val === 'object' && 'httpStatusCode' in val) {
        if ((val as { httpStatusCode?: number | null }).httpStatusCode === 429) {
          return true;
        }
      }
    }
  }
  const lower = (err.message || '').toLowerCase();
  return lower.includes('rate limit') || lower.includes('usage limit') || lower.includes('429');
}

// ============================================================================
// Bidirectional Approval & User-Input Request Mapping
// ============================================================================

export function buildCommandApprovalRequest(
  approvalId: string,
  params: CodexCommandExecutionRequestApprovalParams,
): ConnectorApprovalRequest {
  const options: ApprovalOption[] = [];

  const available = Array.isArray(params.availableDecisions) ? params.availableDecisions : null;
  const allowsStringDecision = (decision: string): boolean => {
    if (!available || available.length === 0) return true;
    return available.includes(decision);
  };

  if (allowsStringDecision('accept')) {
    options.push({
      id: 'accept',
      label: 'Approve',
      style: 'harness',
      role: 'approve',
      shortcut: 'approve',
      payload: 'accept',
    });
  }

  if (allowsStringDecision('acceptForSession')) {
    options.push({
      id: 'acceptForSession',
      label: 'Allow for session',
      style: 'tinted',
      role: 'allow_session',
      payload: 'acceptForSession',
    });
  }

  if (
    Array.isArray(params.proposedExecpolicyAmendment) &&
    params.proposedExecpolicyAmendment.length > 0
  ) {
    const ruleText = params.proposedExecpolicyAmendment.join(' ');
    options.push({
      id: 'acceptWithExecpolicyAmendment',
      label: `Always allow \`${ruleText}\``,
      description: 'Adds a Codex execpolicy rule for matching commands',
      // Codex saves it with its own rules, for every chat (developers.openai.com/codex/rules, 2026-12-27).
      remembers: [`Every command that starts with ${ruleText}, in all projects`],
      style: 'tinted',
      role: 'allow_always',
      payload: {
        acceptWithExecpolicyAmendment: {
          execpolicy_amendment: params.proposedExecpolicyAmendment,
        },
      },
    });
  }

  if (
    Array.isArray(params.proposedNetworkPolicyAmendments) &&
    params.proposedNetworkPolicyAmendments.length > 0
  ) {
    params.proposedNetworkPolicyAmendments.forEach((amendment, idx) => {
      const isAllow = amendment.action === 'allow';
      options.push({
        id: `applyNetworkPolicyAmendment:${idx}`,
        label: `${isAllow ? 'Allow' : 'Deny'} network: ${amendment.host}`,
        description: `Apply Codex network policy (${amendment.action}) for ${amendment.host}`,
        style: isAllow ? 'tinted' : 'secondary',
        role: isAllow ? 'allow_always' : 'custom',
        payload: {
          applyNetworkPolicyAmendment: {
            network_policy_amendment: amendment,
          },
        },
      });
    });
  }

  if (allowsStringDecision('decline')) {
    options.push({
      id: 'decline',
      label: 'Deny',
      style: 'destructive',
      role: 'deny',
      shortcut: 'deny',
      payload: 'decline',
    });
  }

  if (allowsStringDecision('cancel')) {
    options.push({
      id: 'cancel',
      label: 'Cancel turn',
      style: 'secondary',
      role: 'custom',
      payload: 'cancel',
    });
  }

  const netHost = params.networkApprovalContext?.host;
  const title = netHost ? `Network access (${netHost})` : 'Run command';

  return {
    id: approvalId,
    kind: 'command',
    title,
    agentReason: params.reason && params.reason.trim().length > 0 ? params.reason : null,
    command: params.command ?? null,
    cwd: params.cwd ?? null,
    toolName: 'shell',
    toolCallId: params.itemId,
    detail: params.networkApprovalContext
      ? `Network request: ${JSON.stringify(params.networkApprovalContext)}`
      : null,
    options,
    raw: params,
  };
}

export function buildFileChangeApprovalRequest(
  approvalId: string,
  params: CodexFileChangeRequestApprovalParams,
  cachedDiffs: FileDiff[] | null,
): ConnectorApprovalRequest {
  const options: ApprovalOption[] = [
    {
      id: 'accept',
      label: 'Approve',
      style: 'harness',
      role: 'approve',
      shortcut: 'approve',
      payload: 'accept',
    },
    {
      id: 'acceptForSession',
      label: 'Allow for session',
      style: 'tinted',
      role: 'allow_session',
      payload: 'acceptForSession',
    },
    {
      id: 'decline',
      label: 'Deny',
      style: 'destructive',
      role: 'deny',
      shortcut: 'deny',
      payload: 'decline',
    },
    {
      id: 'cancel',
      label: 'Cancel turn',
      style: 'secondary',
      role: 'custom',
      payload: 'cancel',
    },
  ];

  return {
    id: approvalId,
    kind: 'file_change',
    title: 'Apply file changes',
    agentReason: params.reason && params.reason.trim().length > 0 ? params.reason : null,
    toolName: 'apply_patch',
    toolCallId: params.itemId,
    diffs: cachedDiffs,
    scopePreview: params.grantRoot ? `Write access under ${params.grantRoot}` : null,
    options,
    raw: params,
  };
}

export function buildPermissionsApprovalRequest(
  approvalId: string,
  params: CodexPermissionsRequestApprovalParams,
): ConnectorApprovalRequest {
  const grantedProfile: Record<string, unknown> = {};
  const detailParts: string[] = [];

  if (params.permissions?.network) {
    grantedProfile.network = params.permissions.network;
    detailParts.push(`Network: ${JSON.stringify(params.permissions.network)}`);
  }
  if (params.permissions?.fileSystem) {
    grantedProfile.fileSystem = params.permissions.fileSystem;
    detailParts.push(`File system: ${JSON.stringify(params.permissions.fileSystem)}`);
  }

  const options: ApprovalOption[] = [
    {
      id: 'grant_turn',
      label: 'Approve for this turn',
      style: 'harness',
      role: 'approve',
      shortcut: 'approve',
      payload: { permissions: grantedProfile, scope: 'turn' },
    },
    {
      id: 'grant_session',
      label: 'Allow for session',
      style: 'tinted',
      role: 'allow_session',
      payload: { permissions: grantedProfile, scope: 'session' },
    },
    {
      id: 'deny',
      label: 'Deny',
      style: 'destructive',
      role: 'deny',
      shortcut: 'deny',
      payload: { permissions: {}, scope: 'turn' },
    },
  ];

  return {
    id: approvalId,
    kind: 'permissions',
    title: 'Grant additional permissions',
    agentReason: params.reason && params.reason.trim().length > 0 ? params.reason : null,
    cwd: params.cwd ?? null,
    toolCallId: params.itemId,
    toolInput: params.permissions,
    detail: detailParts.length > 0 ? detailParts.join('\n') : JSON.stringify(params.permissions),
    options,
    raw: params,
  };
}

export function buildUserInputApprovalRequest(
  approvalId: string,
  questions: CodexToolRequestUserInputQuestion[],
  itemId: string,
): ConnectorApprovalRequest {
  const only = questions.length === 1 && !questions[0].isSecret ? questions[0] : null;
  const cancel: ApprovalOption = {
    id: 'cancel',
    label: 'Cancel',
    style: 'secondary',
    role: 'custom',
    payload: '__cancel__',
  };

  // One question with choices: the choices are the buttons.
  if (only?.options?.length) {
    return {
      id: approvalId,
      kind: 'user_input',
      title: only.header || 'Codex question',
      detail: only.question,
      toolCallId: itemId,
      isFreeformQuestion: true,
      inputSpec: only.isOther ? { kind: 'text', placeholder: 'Type your answer…' } : null,
      options: [
        ...only.options.map((opt, idx): ApprovalOption => ({
          id: `choice:${idx}`,
          label: opt.label,
          description: opt.description || undefined,
          style: idx === 0 ? 'harness' : 'secondary',
          role: 'custom',
          payload: { answer: opt.label },
        })),
        ...(only.isOther
          ? [
              {
                id: 'submit_input',
                label: 'Submit custom answer',
                style: 'tinted' as const,
                role: 'custom' as const,
                submitsInput: true,
              },
            ]
          : []),
        cancel,
      ],
      raw: questions,
    };
  }

  return {
    id: approvalId,
    kind: 'user_input',
    title: only?.header || 'Codex is asking',
    toolCallId: itemId,
    isFreeformQuestion: true,
    form: buildCodexQuestionForm(questions),
    inputSpec: null,
    options: [
      { id: 'submit_form', label: 'Submit', style: 'harness', role: 'custom', submitsForm: true },
      cancel,
    ],
    raw: questions,
  };
}

/** Codex's answers for a user's resolution; a canceled question has no answers. */
export function codexUserInputAnswers(
  request: ConnectorApprovalRequest,
  questions: CodexToolRequestUserInputQuestion[],
  resolution: ApprovalResolution,
): Record<string, { answers: string[] }> {
  const none = Object.fromEntries(questions.map((q) => [q.id, { answers: [] as string[] }]));
  if (resolution.cancelled) return none;
  const chosen = request.options.find((o) => o.id === resolution.optionId);
  if (!chosen || chosen.payload === '__cancel__') return none;
  if (chosen.submitsForm) return codexAnswersFromForm(questions, resolution.formAnswers ?? {});
  const answer = chosen.submitsInput
    ? resolution.inputValue
    : (chosen.payload as { answer?: string } | undefined)?.answer;
  return answer ? { [questions[0].id]: { answers: [answer] } } : none;
}

/** SINK-29: The MCP server's own fields; what a form can't show can only be declined. */
/** Codex asks through the same message whether a tool of an MCP server may run; its `_meta` says so. */
function mcpToolCallAsked(
  params: CodexMcpServerElicitationRequestParams,
): Record<string, unknown> | null {
  const meta = params._meta as Record<string, unknown> | null | undefined;
  return meta?.codex_approval_kind === 'mcp_tool_call' ? meta : null;
}

function buildMcpToolCallApprovalRequest(
  approvalId: string,
  params: CodexMcpServerElicitationRequestParams,
  meta: Record<string, unknown>,
): ConnectorApprovalRequest {
  const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value : null);
  const tool = text(meta.tool_name) ?? 'a tool';
  const forSession = Array.isArray(meta.persist) && meta.persist.includes('session');
  return {
    id: approvalId,
    kind: 'tool_use',
    title:
      askCardTitle(params.serverName, tool, meta.tool_params) ??
      `Allow ${text(meta.tool_title) ?? tool} (${params.serverName})`,
    toolName: tool,
    toolInput: meta.tool_params ?? null,
    options: [
      {
        id: 'accept',
        label: 'Approve',
        style: 'harness',
        role: 'approve',
        shortcut: 'approve',
        payload: 'accept',
      },
      ...(forSession
        ? [
            {
              id: 'accept_for_session',
              label: 'Allow for session',
              style: 'tinted' as const,
              role: 'allow_session' as const,
              payload: 'accept_for_session',
            },
          ]
        : []),
      {
        id: 'decline',
        label: 'Deny',
        style: 'destructive',
        role: 'deny',
        shortcut: 'deny',
        payload: 'decline',
      },
    ],
    raw: { serverName: params.serverName, mode: params.mode, message: params.message },
  };
}

export function buildMcpElicitationApprovalRequest(
  approvalId: string,
  params: CodexMcpServerElicitationRequestParams,
): ConnectorApprovalRequest {
  const toolCall = mcpToolCallAsked(params);
  if (toolCall) return buildMcpToolCallApprovalRequest(approvalId, params, toolCall);
  const isUrl = params.mode === 'url';
  const form = isUrl ? null : buildMcpElicitationForm(params.requestedSchema);
  const canAccept = isUrl || form !== null;

  const options: ApprovalOption[] = [
    ...(canAccept
      ? [
          {
            id: 'accept',
            label: isUrl ? 'Accept' : 'Submit',
            style: 'harness' as const,
            role: 'custom' as const,
            payload: 'accept',
            ...(form && form.length > 0 ? { submitsForm: true } : {}),
          },
        ]
      : []),
    { id: 'decline', label: 'Decline', style: 'destructive', role: 'custom', payload: 'decline' },
    { id: 'cancel', label: 'Cancel', style: 'secondary', role: 'custom', payload: 'cancel' },
  ];

  return {
    id: approvalId,
    kind: 'user_input',
    title: `MCP: ${params.serverName}`,
    detail: [params.message, isUrl && params.url ? `URL: ${params.url}` : '']
      .filter(Boolean)
      .join('\n'),
    blockedWarning: canAccept
      ? null
      : 'This server asks for something Sink can’t show as a form, so it can only be declined or canceled.',
    isFreeformQuestion: true,
    form: form && form.length > 0 ? form : null,
    inputSpec: null,
    options,
    raw: { serverName: params.serverName, mode: params.mode, message: params.message },
  };
}

export function mcpElicitationResponse(
  request: ConnectorApprovalRequest,
  params: CodexMcpServerElicitationRequestParams,
  resolution: ApprovalResolution,
): {
  action: 'accept' | 'decline' | 'cancel';
  content: unknown;
  _meta: { persist: 'session' } | null;
} {
  const payload = resolution.cancelled
    ? 'cancel'
    : request.options.find((o) => o.id === resolution.optionId)?.payload;
  if (payload === 'accept_for_session')
    return { action: 'accept', content: {}, _meta: { persist: 'session' } };
  if (payload === 'accept') {
    return {
      action: 'accept',
      content:
        params.mode === 'url'
          ? null
          : mcpContentFromForm(params.requestedSchema, resolution.formAnswers ?? {}),
      _meta: null,
    };
  }
  return { action: payload === 'decline' ? 'decline' : 'cancel', content: null, _meta: null };
}

export function buildLegacyExecApprovalRequest(
  approvalId: string,
  params: CodexExecCommandApprovalLegacyParams,
): ConnectorApprovalRequest {
  return {
    id: approvalId,
    kind: 'command',
    title: 'Run command',
    agentReason: params.reason && params.reason.trim().length > 0 ? params.reason : null,
    command: Array.isArray(params.command)
      ? params.command.join(' ')
      : String(params.command ?? ''),
    cwd: params.cwd ?? null,
    toolName: 'shell',
    toolCallId: params.callId,
    options: [
      {
        id: 'approved',
        label: 'Approve',
        style: 'harness',
        role: 'approve',
        shortcut: 'approve',
        payload: 'approved',
      },
      {
        id: 'approved_for_session',
        label: 'Allow for session',
        style: 'tinted',
        role: 'allow_session',
        payload: 'approved_for_session',
      },
      {
        id: 'denied',
        label: 'Deny',
        style: 'destructive',
        role: 'deny',
        shortcut: 'deny',
        payload: { denied: { rejection: 'Denied by user' } },
      },
      {
        id: 'abort',
        label: 'Cancel turn',
        style: 'secondary',
        role: 'custom',
        payload: 'abort',
      },
    ],
    raw: params,
  };
}

export function buildLegacyPatchApprovalRequest(
  approvalId: string,
  params: CodexApplyPatchApprovalLegacyParams,
): ConnectorApprovalRequest {
  const diffs = mapLegacyFileChangesToDiffs(params.fileChanges);
  return {
    id: approvalId,
    kind: 'file_change',
    title: 'Apply file changes',
    agentReason: params.reason && params.reason.trim().length > 0 ? params.reason : null,
    toolName: 'apply_patch',
    toolCallId: params.callId,
    diffs,
    scopePreview: params.grantRoot ? `Write access under ${params.grantRoot}` : null,
    options: [
      {
        id: 'approved',
        label: 'Approve',
        style: 'harness',
        role: 'approve',
        shortcut: 'approve',
        payload: 'approved',
      },
      {
        id: 'approved_for_session',
        label: 'Allow for session',
        style: 'tinted',
        role: 'allow_session',
        payload: 'approved_for_session',
      },
      {
        id: 'denied',
        label: 'Deny',
        style: 'destructive',
        role: 'deny',
        shortcut: 'deny',
        payload: { denied: { rejection: 'Denied by user' } },
      },
      {
        id: 'abort',
        label: 'Cancel turn',
        style: 'secondary',
        role: 'custom',
        payload: 'abort',
      },
    ],
    raw: params,
  };
}

// ============================================================================
// Historical Transcript Mapping (`thread/read` -> `LoadedSessionTranscript`)
// ============================================================================

function toIsoFromUnixSeconds(sec: number | null | undefined, fallbackIso: string): string {
  if (!sec || !Number.isFinite(sec)) return fallbackIso;
  // Codex timestamps are Unix seconds, guard against ms just in case
  const ms = sec > 1e12 ? sec : sec * 1000;
  return new Date(ms).toISOString();
}

function mapCodexTurnStatus(turn: CodexTurn): TurnStatus {
  if (turn.status === 'completed') return 'completed';
  if (turn.status === 'interrupted') return 'interrupted';
  if (turn.status === 'inProgress') return 'running';
  if (turn.status === 'failed') {
    return isCodexRateLimitError(turn.error) ? 'rate_limited' : 'failed';
  }
  return 'completed';
}

export function mapCodexThreadToTranscript(
  thread: CodexThread,
  sessionId: string,
): LoadedSessionTranscript {
  const knownSubagentNames = new Map<string, string>();
  const turns: Turn[] = [];
  const threadCreatedIso = toIsoFromUnixSeconds(thread.createdAt, new Date().toISOString());

  for (const codexTurn of thread.turns ?? []) {
    const startedAt = toIsoFromUnixSeconds(codexTurn.startedAt, threadCreatedIso);
    const completedAt = codexTurn.completedAt
      ? toIsoFromUnixSeconds(codexTurn.completedAt, startedAt)
      : null;

    const userTextParts: string[] = [];
    const attachments: Attachment[] = [];
    const workItems: WorkBlockItem[] = [];
    let preWorkText = '';
    let answerText = '';
    const proseBuffer: Array<{ id: string; text: string }> = [];
    // The agent goes on after its messages: they get their place, before its first work or between two pieces of it.
    const placeMessages = () => {
      for (const p of proseBuffer.splice(0)) {
        if (workItems.length === 0) {
          preWorkText = preWorkText ? `${preWorkText}\n\n${p.text}` : p.text;
        } else {
          workItems.push({
            id: p.id,
            type: 'prose',
            text: p.text,
            streaming: false,
            createdAt: startedAt,
          });
        }
      }
    };

    for (const item of codexTurn.items ?? []) {
      if (item.type === 'userMessage') {
        // Once the agent has begun, a message of the user's is one steered into the turn: it stays where it was sent.
        const steered = workItems.length > 0 || proseBuffer.length > 0;
        const texts: string[] = [];
        const files: Attachment[] = [];
        for (const content of item.content ?? []) {
          if (content.type === 'text') {
            if (safeCodexSessionName(content.text)) texts.push(content.text);
          } else if (content.type === 'localImage' || content.type === 'image') {
            files.push({
              id: `${item.id}-img-${files.length}`,
              kind: 'image',
              name: content.type === 'localImage' ? path.basename(content.path) : 'image',
              mimeType: 'image/*',
              sizeBytes: 0,
              storagePath: content.type === 'localImage' ? content.path : undefined,
              url: content.type === 'image' ? content.url : undefined,
              createdAt: startedAt,
            });
          } else if (content.type === 'mention') {
            files.push({
              id: `${item.id}-file-${files.length}`,
              kind: 'file',
              name: content.name,
              mimeType: 'application/octet-stream',
              sizeBytes: 0,
              storagePath: content.path,
              createdAt: startedAt,
            });
          }
        }
        if (!steered) {
          userTextParts.push(...texts);
          attachments.push(...files);
        } else if (texts.length > 0 || files.length > 0) {
          placeMessages();
          workItems.push({
            id: item.id,
            type: 'steer',
            text: texts.join('\n'),
            attachments: files,
            createdAt: startedAt,
          });
        }
        continue;
      }

      if (item.type === 'reasoning') {
        const text =
          item.summary && item.summary.length > 0
            ? item.summary.join('\n\n')
            : (item.content ?? []).join('\n');
        if (text) {
          placeMessages();
          workItems.push({
            id: item.id,
            type: 'thinking',
            text,
            streaming: false,
            startedAt,
            completedAt,
          });
        }
        continue;
      }

      if (item.type === 'agentMessage') {
        proseBuffer.push({ id: item.id, text: item.text });
        continue;
      }

      // Any step item flushes buffered prose into preWorkText (if first work) or workItems prose
      const mappedStep = mapCodexItemToStep(item, startedAt, knownSubagentNames);
      if (mappedStep) {
        placeMessages();
        workItems.push({
          id: mappedStep.id,
          type: 'step',
          step: {
            ...mappedStep,
            sessionId,
            turnId: codexTurn.id,
          },
        });

        if (item.type === 'collabAgentToolCall' && item.agentsStates) {
          for (const [agentId, state] of Object.entries(item.agentsStates)) {
            if (state?.message) {
              workItems.push({
                id: `${item.id}:subagent:${agentId}`,
                type: 'subagent_prose',
                text: state.message,
                streaming: false,
                parentToolUseId: item.id,
                subagentId: agentId,
                subagentName: resolveSubagentLabel(agentId, knownSubagentNames, item.model),
                createdAt: startedAt,
              });
            }
          }
        }
      }
    }

    // Remaining buffered prose becomes the final answerText
    if (proseBuffer.length > 0) {
      answerText = proseBuffer.map((p) => p.text).join('\n\n');
    }

    const turnStatus = mapCodexTurnStatus(codexTurn);
    turns.push({
      id: codexTurn.id,
      sessionId,
      harnessId: 'codex',
      externalTurnId: codexTurn.id,
      userMessage: {
        id: `${codexTurn.id}:user`,
        text: userTextParts.join('\n'),
        attachments,
        createdAt: startedAt,
        editable: false,
      },
      status: turnStatus,
      startedAt,
      completedAt,
      durationMs: codexTurn.durationMs ?? null,
      preWorkText,
      workItems,
      answerText,
      error: codexTurn.error?.message ?? null,
      rateLimit:
        turnStatus === 'rate_limited' && codexTurn.error
          ? { message: codexTurn.error.message, raw: codexTurn.error }
          : null,
    });
  }

  return {
    turns,
    title:
      safeCodexSessionName(thread.name) ||
      turns.map((turn) => codexTitleFromUserText(turn.userMessage.text)).find(Boolean) ||
      codexTitleFromUserText(thread.preview),
    workingOutsideSink: Boolean(activeCodexTurnId(thread)),
  };
}

export function isCodexSubagent(thread: {
  source?: unknown;
  parentThreadId?: string | null;
  thread_source?: unknown;
}): boolean {
  const agentSource = (source: unknown): boolean => {
    if (typeof source === 'string') return /^sub_?agent/i.test(source);
    return (
      source !== null &&
      typeof source === 'object' &&
      Object.keys(source).some((kind) => /^sub_?agent/i.test(kind))
    );
  };
  return (
    Boolean(thread.parentThreadId) ||
    agentSource(thread.thread_source) ||
    agentSource(thread.source)
  );
}

export function safeCodexSessionName(text?: string | null): string | undefined {
  const name = text?.trim();
  if (
    !name ||
    /^(?:<environment_context\b|<permissions instructions\b|<collaboration_mode\b|<skills_instructions\b|# AGENTS\.md instructions)/i.test(
      name,
    )
  ) {
    return undefined;
  }
  return name;
}

export function codexTitleFromUserText(text?: string): string | undefined {
  return safeCodexSessionName(text)?.split(/\r?\n/, 1)[0].slice(0, 120);
}

export function activeCodexTurnId(thread: CodexThread): string | undefined {
  const latest = thread.turns?.at(-1);
  return thread.status?.type === 'active' && latest?.status === 'inProgress'
    ? latest.id
    : undefined;
}
