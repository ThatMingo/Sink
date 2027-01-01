// Reading a conversation back from Claude Code's session lines (the files are reached in `session-store.ts`).
import type { Attachment, StepItem, Turn, WorkBlockItem } from '@sink/shared';
import type { LoadedSessionTranscript } from '../types.js';
import type { ClaudeSdkSessionMessage } from './sdk-types.js';
import { buildFileDiffsFromToolInput } from './diffs.js';
import { classifyClaudeTool } from './tools.js';
import { extractToolResultText } from './usage.js';

// ============================================================================
// Claude Session Store Discovery & Transcript Reconstruction (Fallback + SDK)
// ============================================================================

function extractUserPromptText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    const texts: string[] = [];
    for (const block of content) {
      if (block && typeof block === 'object') {
        const rec = block as Record<string, unknown>;
        if (rec.type === 'text' && typeof rec.text === 'string') {
          texts.push(rec.text);
        }
      }
    }
    return texts.join('\n').trim();
  }
  return '';
}

/** The pictures and PDFs of a message: Claude Code's file has what is in them, but no name. */
function sentFiles(content: unknown, messageId: string, createdAt: string): Attachment[] {
  if (!Array.isArray(content)) return [];
  return content.flatMap(
    (block: { type?: string; source?: { media_type?: unknown } } | null, n) => {
      if (block?.type !== 'image' && block?.type !== 'document') return [];
      const isImage = block.type === 'image';
      const type = block.source?.media_type;
      return {
        id: `${messageId}-file-${n}`,
        kind: isImage ? 'image' : 'file',
        name: block.type,
        mimeType: typeof type === 'string' ? type : isImage ? 'image/*' : 'application/pdf',
        sizeBytes: 0,
        createdAt,
      };
    },
  );
}

function isToolResultOnlyUserMessage(content: unknown): boolean {
  if (!Array.isArray(content) || content.length === 0) return false;
  return content.every(
    (b) => b && typeof b === 'object' && (b as Record<string, unknown>).type === 'tool_result',
  );
}

/**
 * A conversation built from every line of Claude Code's session file in the order written, the compacted part
 * included. The SDK's reader gives only the messages after a compaction; Sink shows the earlier ones too, with the
 * compaction between them.
 */
export async function claudeTranscriptFromLines(
  lines: Record<string, unknown>[],
  projectPath: string,
  externalSessionId: string,
): Promise<LoadedSessionTranscript> {
  const records: ClaudeSdkSessionMessage[] = [];
  // The same order as Claude Code's own list of chats, so the name doesn't change between the list and the open chat.
  const titles: { custom?: string; ai?: string; summary?: string } = {};

  for (const obj of lines) {
    if (obj.type === 'summary' && typeof obj.summary === 'string' && obj.summary.trim()) {
      titles.summary = obj.summary.trim();
      continue;
    }
    if (obj.type === 'ai-title' && typeof obj.aiTitle === 'string' && obj.aiTitle.trim()) {
      titles.ai = obj.aiTitle.trim();
      continue;
    }
    if (
      obj.type === 'custom-title' &&
      typeof obj.customTitle === 'string' &&
      obj.customTitle.trim()
    ) {
      titles.custom = obj.customTitle.trim();
      continue;
    }
    if (obj.type === 'system' && obj.subtype === 'compact_boundary') {
      records.push({
        type: 'system',
        subtype: 'compact_boundary',
        message: {},
        uuid: typeof obj.uuid === 'string' ? obj.uuid : undefined,
        timestamp: typeof obj.timestamp === 'string' ? obj.timestamp : undefined,
      });
      continue;
    }
    if (
      (obj.type === 'user' || obj.type === 'assistant') &&
      obj.message &&
      typeof obj.message === 'object'
    ) {
      if (obj.isMeta) continue;
      records.push({
        type: obj.type,
        isCompactSummary: obj.isCompactSummary === true,
        uuid: typeof obj.uuid === 'string' ? obj.uuid : undefined,
        session_id: typeof obj.sessionId === 'string' ? obj.sessionId : externalSessionId,
        message: obj.message as ClaudeSdkSessionMessage['message'],
        parent_tool_use_id:
          typeof obj.parentToolUseID === 'string'
            ? obj.parentToolUseID
            : typeof obj.parent_tool_use_id === 'string'
              ? obj.parent_tool_use_id
              : null,
        timestamp: typeof obj.timestamp === 'string' ? obj.timestamp : undefined,
        tool_use_result: obj.toolUseResult ?? obj.tool_use_result,
      });
    }
  }

  return await buildTurnsFromClaudeMessages({
    messages: records,
    sessionId: externalSessionId,
    projectPath,
    title: titles.custom ?? titles.ai ?? titles.summary,
  });
}

export async function buildTurnsFromClaudeMessages(params: {
  messages: ClaudeSdkSessionMessage[];
  sessionId: string;
  projectPath: string;
  title?: string;
}): Promise<LoadedSessionTranscript> {
  const { messages, sessionId, projectPath } = params;
  const turns: Turn[] = [];
  let currentTurn: Turn | null = null;
  let lastModel: string | null = null;
  let title = params.title;
  const internalTurnIds: string[] = [];

  const stepMap = new Map<string, StepItem>();
  const subagentNames = new Map<string, string>();
  let itemSeq = 0;

  const finalizeCurrentTurn = () => {
    if (!currentTurn) return;
    // Move trailing root prose item out of workItems into answerText if answerText is empty
    if (!currentTurn.answerText && currentTurn.workItems.length > 0) {
      const last = currentTurn.workItems[currentTurn.workItems.length - 1];
      if (last.type === 'prose' && !last.harnessEvent) {
        currentTurn.answerText = last.text;
        currentTurn.workItems.pop();
      }
    }
    currentTurn.status = 'completed';
    if (!currentTurn.completedAt) {
      currentTurn.completedAt = currentTurn.startedAt;
    }
    turns.push(currentTurn);
    currentTurn = null;
  };

  for (const record of messages) {
    const ts = record.timestamp || new Date().toISOString();
    const parentToolUseId = record.parent_tool_use_id ?? null;
    const content = record.message?.content;

    if (record.type === 'system' && record.subtype === 'compact_boundary') {
      if (currentTurn) {
        const compactTurn = currentTurn as Turn;
        const event = {
          id: record.uuid || `compact-${++itemSeq}`,
          type: 'compact_boundary',
          label: 'Context compacted',
          timestamp: ts,
        };
        (compactTurn.harnessEvents ??= []).push(event);
        compactTurn.workItems.push({
          id: event.id,
          type: 'prose',
          text: event.label,
          createdAt: ts,
          harnessEvent: event,
        });
      }
      continue;
    }

    if (record.type === 'user') {
      if (record.isCompactSummary) {
        if (record.uuid) internalTurnIds.push(record.uuid);
        continue;
      }
      // Tool result messages belong to the active turn (never start a new turn!)
      if (isToolResultOnlyUserMessage(content)) {
        if (Array.isArray(content)) {
          for (const block of content) {
            const rec = block as Record<string, unknown>;
            const toolUseId = typeof rec.tool_use_id === 'string' ? rec.tool_use_id : '';
            const step = stepMap.get(toolUseId);
            if (step) {
              const output = extractToolResultText(rec.content);
              const isError = Boolean(rec.is_error);
              step.output = output;
              step.status = isError ? 'failed' : 'completed';
              if (isError) step.error = output || 'Tool failed';
              step.completedAt = ts;
            }
          }
        }
        continue;
      }

      // Skip subagent synthetic user prompts (they carry parent_tool_use_id)
      if (parentToolUseId) continue;

      const rawText = extractUserPromptText(content);
      // Without words, it is a message of its own only when it brings a picture or a PDF.
      const attachments = rawText
        ? []
        : sentFiles(content, record.uuid || `hist-user-${turns.length + 1}`, ts);
      if (!rawText && !attachments.length) continue;

      // A background subagent finished: Claude Code tells its main agent, which goes on with the
      // same turn. Live, Sink shows this in that turn, so the saved copy does too.
      const notification = rawText.match(
        /^\s*<task-notification>([\s\S]*?)<\/task-notification>\s*$/,
      );
      if (notification && currentTurn) {
        const body = notification[1];
        const status = body.match(/<status>([^<]*)<\/status>/)?.[1]?.trim() || 'completed';
        const summary = body.match(/<summary>([\s\S]*?)<\/summary>/)?.[1]?.trim();
        const event = {
          id: record.uuid || `task-notification-${++itemSeq}`,
          type: 'task_notification',
          label: `Subagent ${status}`,
          detail: summary,
          timestamp: ts,
        };
        (currentTurn.harnessEvents ??= []).push(event);
        currentTurn.workItems.push({
          id: event.id,
          type: 'prose',
          text: summary || event.label,
          createdAt: ts,
          harnessEvent: event,
        });
        continue;
      }

      // Claude persists slash-command envelopes and command output as user-role records.
      // Keep just the typed command and render its output in the command's reply.
      const command = rawText.match(
        /^<command-name>(\/[^<]+)<\/command-name>\s*<command-message>[^<]*<\/command-message>\s*<command-args>([\s\S]*?)<\/command-args>\s*$/,
      );
      const output = rawText.match(
        /^<local-command-(?:stdout|stderr)>([\s\S]*?)<\/local-command-(?:stdout|stderr)>\s*$/,
      );
      if (command || output) {
        if (record.uuid) internalTurnIds.push(record.uuid);
      }
      if (output) {
        const text = output[1].trim();
        if (
          currentTurn &&
          text &&
          !(
            currentTurn.userMessage.text === '/compact' &&
            currentTurn.harnessEvents?.some(
              (event) => event.type === 'compact_boundary' && /^compacted$/i.test(text),
            )
          )
        ) {
          const event = {
            id: record.uuid || `command-output-${++itemSeq}`,
            type: 'local_command_output',
            label: text,
            timestamp: ts,
          };
          (currentTurn.harnessEvents ??= []).push(event);
          currentTurn.workItems.push({
            id: event.id,
            type: 'prose',
            text,
            createdAt: ts,
            harnessEvent: event,
          });
        }
        continue;
      }

      const userText = command ? [command[1], command[2]].filter(Boolean).join(' ') : rawText;
      finalizeCurrentTurn();

      if (!title) {
        title = userText.replace(/\s+/g, ' ').trim().slice(0, 80);
      }

      const turnId = record.uuid || `hist-turn-${turns.length + 1}`;
      currentTurn = {
        id: turnId,
        sessionId,
        harnessId: 'claude',
        externalTurnId: record.uuid ?? null,
        userMessage: {
          id: record.uuid || `hist-user-${turns.length + 1}`,
          text: userText,
          attachments,
          createdAt: ts,
        },
        status: 'completed',
        startedAt: ts,
        completedAt: ts,
        preWorkText: '',
        workItems: [],
        answerText: '',
      };
      continue;
    }

    if (record.type === 'assistant') {
      if (!currentTurn) {
        const turnId = record.uuid || `hist-turn-${turns.length + 1}`;
        currentTurn = {
          id: turnId,
          sessionId,
          harnessId: 'claude',
          userMessage: {
            id: `hist-user-${turns.length + 1}`,
            text: '',
            attachments: [],
            createdAt: ts,
          },
          status: 'completed',
          startedAt: ts,
          completedAt: ts,
          preWorkText: '',
          workItems: [],
          answerText: '',
        };
      }

      currentTurn.completedAt = ts;
      if (typeof record.message?.model === 'string') {
        lastModel = record.message.model;
        currentTurn.modelUsed = record.message.model;
      }

      const blocks = Array.isArray(content)
        ? content
        : typeof content === 'string'
          ? [{ type: 'text', text: content }]
          : [];

      const subagentName = parentToolUseId
        ? (subagentNames.get(parentToolUseId) ?? 'Subagent')
        : null;

      for (const rawBlock of blocks) {
        if (!rawBlock || typeof rawBlock !== 'object') continue;
        const block = rawBlock as Record<string, unknown>;

        if (block.type === 'thinking' && typeof block.thinking === 'string') {
          const item: WorkBlockItem = {
            id: `hist-think-${++itemSeq}`,
            type: 'thinking',
            text: block.thinking,
            streaming: false,
            startedAt: ts,
            completedAt: ts,
            parentToolUseId,
            subagentName,
            subagentId: parentToolUseId,
          };
          currentTurn.workItems.push(item);
        } else if (block.type === 'tool_use') {
          const toolId = typeof block.id === 'string' ? block.id : `hist-tool-${++itemSeq}`;
          const toolName = typeof block.name === 'string' ? block.name : 'Tool';
          const input =
            block.input && typeof block.input === 'object'
              ? (block.input as Record<string, unknown>)
              : undefined;
          const classified = classifyClaudeTool(toolName, input, projectPath);
          if (classified.isSubagentSpawn && classified.subagentLabel) {
            subagentNames.set(toolId, classified.subagentLabel);
          }
          const diffs = await buildFileDiffsFromToolInput(toolName, input, projectPath, false);
          const step: StepItem = {
            id: toolId,
            turnId: currentTurn.id,
            sessionId,
            toolCallId: toolId,
            parentToolUseId,
            subagentName,
            subagentId: parentToolUseId,
            kind: classified.kind,
            toolName,
            verb: classified.verb,
            target: classified.target,
            note: classified.note,
            status: 'completed',
            startedAt: ts,
            completedAt: ts,
            input,
            diff: diffs && diffs.length === 1 ? diffs[0] : diffs,
            additions: diffs ? diffs.reduce((acc, d) => acc + d.additions, 0) : undefined,
            deletions: diffs ? diffs.reduce((acc, d) => acc + d.deletions, 0) : undefined,
            cwd: classified.cwd ?? null,
          };
          stepMap.set(toolId, step);
          currentTurn.workItems.push({
            id: `hist-step-${toolId}`,
            type: 'step',
            step,
          });
        } else if (block.type === 'text' && typeof block.text === 'string' && block.text.trim()) {
          if (parentToolUseId) {
            currentTurn.workItems.push({
              id: `hist-subprose-${++itemSeq}`,
              type: 'subagent_prose',
              text: block.text,
              streaming: false,
              parentToolUseId,
              subagentName: subagentName || 'Subagent',
              subagentId: parentToolUseId,
              createdAt: ts,
            });
          } else if (currentTurn.workItems.length === 0) {
            currentTurn.preWorkText = currentTurn.preWorkText
              ? `${currentTurn.preWorkText}\n\n${block.text}`
              : block.text;
          } else {
            currentTurn.workItems.push({
              id: `hist-prose-${++itemSeq}`,
              type: 'prose',
              text: block.text,
              streaming: false,
              createdAt: ts,
            });
          }
        }
      }
    }
  }

  finalizeCurrentTurn();

  // If a turn had no workItems at all, move preWorkText -> answerText so it renders as the reply!
  for (const turn of turns) {
    if (turn.workItems.length === 0 && turn.preWorkText && !turn.answerText) {
      turn.answerText = turn.preWorkText;
      turn.preWorkText = '';
    }
  }

  return {
    turns,
    internalTurnIds,
    title,
    model: lastModel,
  };
}
