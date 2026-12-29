// Following Pi's subagents through Sink's bridge add-on (read-only).
import crypto from 'node:crypto';
import { SINK_SUBAGENT_EVENT_PREFIX } from '../pi-extensions/sink-subagent-bridge.js';
import { extractLastNonEmptyLine } from './events.js';
import { toIsoTimestamp } from './session-files.js';
import type { PiManagedProcess, TrackedSubagent } from './types.js';
import type { PiRuntime } from './runtime.js';

export function createPiSubagents(_pi: PiRuntime): PiSubagents {
  // --------------------------------------------------------------------------
  // Subagent Event Bridge Handling (`SINK_SUBAGENT_EVENT:` from `sink-subagent-bridge`)
  // --------------------------------------------------------------------------

  function handleBridgedSubagentEvent(proc: PiManagedProcess, rawMessage: string): boolean {
    if (!rawMessage.startsWith(SINK_SUBAGENT_EVENT_PREFIX)) {
      return false;
    }

    const turn = proc.activeTurn ?? proc.lastTurn;
    if (!turn) return false;

    let envelope: { event?: string; timestamp?: string; payload?: Record<string, unknown> };
    try {
      envelope = JSON.parse(rawMessage.slice(SINK_SUBAGENT_EVENT_PREFIX.length)) as typeof envelope;
    } catch {
      return true;
    }

    const eventName = envelope.event || 'subagents:event';
    const ts = envelope.timestamp || new Date().toISOString();
    const payload =
      envelope.payload && typeof envelope.payload === 'object' ? envelope.payload : {};

    const getStr = (...keys: string[]): string | undefined => {
      for (const k of keys) {
        const v = payload[k];
        if (typeof v === 'string' && v.trim()) return v.trim();
      }
      return undefined;
    };

    const subagentId =
      getStr('id', 'subagentId', 'agentId', 'taskId', 'runId') ||
      getStr('name', 'agent', 'agentType') ||
      `sub-${crypto.randomUUID().slice(0, 8)}`;
    const subagentName =
      getStr('name', 'agent', 'agentType', 'alias', 'handle', 'type', 'role', 'label') ||
      'subagent';
    const parentToolUseId =
      getStr('parentToolUseId', 'toolCallId') ||
      (turn.activeSubagentToolCallIds.length > 0
        ? turn.activeSubagentToolCallIds[turn.activeSubagentToolCallIds.length - 1]
        : null);

    const activeEvents = [
      'subagents:created',
      'subagents:started',
      'subagents:steered',
      'subagents:compacted',
    ];
    const terminalEvents = ['subagents:completed', 'subagents:failed'];
    if (activeEvents.includes(eventName) || terminalEvents.includes(eventName)) {
      const active = activeEvents.includes(eventName);
      const owner = proc.subagentOwners.get(subagentId) ?? turn;
      if (active) proc.subagentOwners.set(subagentId, owner);
      else proc.subagentOwners.delete(subagentId);
      owner.ctx.onEvent({
        type: 'agent_activity',
        active,
        agent: {
          id: subagentId,
          name: subagentName,
          startedAt: toIsoTimestamp(
            typeof payload.startedAt === 'number' ? payload.startedAt : undefined,
            ts,
          ),
          action: getStr('description', 'task'),
        },
      });
    }

    if (!proc.activeTurn) {
      turn.ctx.onEvent({
        type: 'harness_event',
        event: {
          id: crypto.randomUUID(),
          type: eventName,
          label: subagentName,
          detail: getStr('result', 'error', 'description'),
          timestamp: ts,
          raw: envelope,
        },
      });
      return true;
    }

    const ensureTrackedSubagent = (): TrackedSubagent => {
      let tracked = turn.bridgedSubagents.get(subagentId);
      if (!tracked) {
        const stepId = `pi-subagent-${subagentId}`;
        const taskDesc = getStr('task', 'prompt', 'description', 'instruction', 'title');
        tracked = {
          stepId,
          subagentId,
          subagentName,
          parentToolUseId,
          startedAtMs: Date.now(),
          streamedText: '',
          completed: false,
        };
        turn.bridgedSubagents.set(subagentId, tracked);

        turn.ctx.onEvent({
          type: 'step_start',
          step: {
            id: stepId,
            kind: 'subagent',
            toolName: 'subagent',
            verb: 'Subagent',
            target: taskDesc || subagentName,
            status: 'running',
            startedAt: ts,
            parentToolUseId,
            subagentName,
            subagentId,
            input: payload,
          },
        });
      }
      return tracked;
    };

    switch (eventName) {
      case 'subagents:created':
      case 'subagents:started': {
        const tracked = ensureTrackedSubagent();
        const note = getStr('model', 'status');
        if (note) {
          turn.ctx.onEvent({
            type: 'step_update',
            stepId: tracked.stepId,
            patch: { status: 'running', note },
          });
        }
        break;
      }

      case 'subagents:output':
      case 'subagents:text':
      case 'subagents:delta': {
        const tracked = ensureTrackedSubagent();
        const delta = getStr('delta', 'text', 'chunk', 'output', 'content');
        if (delta) {
          tracked.streamedText += delta;
          turn.ctx.onEvent({
            type: 'text_delta',
            itemId: `${tracked.stepId}-text`,
            delta,
            parentToolUseId: tracked.parentToolUseId,
            subagentName: tracked.subagentName,
            subagentId: tracked.subagentId,
          });
          turn.ctx.onEvent({
            type: 'step_output_delta',
            stepId: tracked.stepId,
            delta,
            liveLine: extractLastNonEmptyLine(delta),
          });
        }
        break;
      }

      case 'subagents:steered': {
        const tracked = ensureTrackedSubagent();
        const steerText = getStr('message', 'instruction', 'text');
        if (steerText) {
          turn.ctx.onEvent({
            type: 'step_output_delta',
            stepId: tracked.stepId,
            delta: `\n[Steered] ${steerText}\n`,
            liveLine: `Steered: ${steerText}`,
          });
        }
        turn.ctx.onEvent({
          type: 'harness_event',
          event: {
            id: crypto.randomUUID(),
            type: eventName,
            label: `Subagent steered (${tracked.subagentName})`,
            detail: steerText,
            timestamp: ts,
            raw: envelope,
          },
        });
        break;
      }

      case 'subagents:completed': {
        const tracked = ensureTrackedSubagent();
        const output =
          getStr('output', 'result', 'summary', 'text', 'response') || tracked.streamedText || null;
        const durationMs = Math.max(0, Date.now() - tracked.startedAtMs);
        tracked.completed = true;
        if (output && !tracked.streamedText) {
          turn.ctx.onEvent({
            type: 'text_complete',
            itemId: `${tracked.stepId}-text`,
            text: output,
            parentToolUseId: tracked.parentToolUseId,
            subagentName: tracked.subagentName,
            subagentId: tracked.subagentId,
          });
        }
        turn.ctx.onEvent({
          type: 'step_complete',
          stepId: tracked.stepId,
          patch: {
            status: 'completed',
            completedAt: ts,
            durationMs,
            output,
          },
        });
        break;
      }

      case 'subagents:failed': {
        const tracked = ensureTrackedSubagent();
        const errorMsg = getStr('error', 'message', 'reason') || 'Subagent failed';
        const durationMs = Math.max(0, Date.now() - tracked.startedAtMs);
        tracked.completed = true;
        turn.ctx.onEvent({
          type: 'step_complete',
          stepId: tracked.stepId,
          patch: {
            status: 'failed',
            completedAt: ts,
            durationMs,
            error: errorMsg,
          },
        });
        break;
      }

      default: {
        const labelMap: Record<string, string> = {
          'subagents:workflow_started': 'Subagent workflow started',
          'subagents:workflow_settled': 'Subagent workflow settled',
          'subagents:compacted': `Subagent context compacted (${subagentName})`,
          'subagents:usage': `Subagent usage (${subagentName})`,
          'subagents:ready': 'Pi subagents ready',
        };
        turn.ctx.onEvent({
          type: 'harness_event',
          event: {
            id: crypto.randomUUID(),
            type: eventName,
            label: labelMap[eventName] || eventName,
            detail: getStr('summary', 'message', 'workflow', 'name'),
            timestamp: ts,
            raw: envelope,
          },
        });
        break;
      }
    }

    return true;
  }

  return { handleBridgedSubagentEvent };
}

export interface PiSubagents {
  handleBridgedSubagentEvent(proc: PiManagedProcess, rawMessage: string): boolean;
}
