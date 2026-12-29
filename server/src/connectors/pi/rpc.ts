// Talking to a running Pi: one JSON line per command, answers matched by id, and ending a turn.
import type { TurnStatus } from '@sink/shared';
import type { ActiveTurnState, PiManagedProcess, PiRpcResponse } from './types.js';
import type { PiRuntime } from './runtime.js';

export function createPiRpc(_pi: PiRuntime): PiRpc {
  // --------------------------------------------------------------------------
  // RPC Wire Helpers
  // --------------------------------------------------------------------------

  function writeJsonLine(proc: PiManagedProcess, payload: Record<string, unknown>): void {
    if (proc.closed || proc.child.stdin.destroyed || !proc.child.stdin.writable) {
      throw new Error('Pi process stdin is closed.');
    }
    proc.child.stdin.write(`${JSON.stringify(payload)}\n`);
  }

  function sendRpcCommand<T = unknown>(
    proc: PiManagedProcess,
    command: Record<string, unknown>,
    timeoutMs = 30_000,
  ): Promise<PiRpcResponse<T>> {
    const id = `sink-pi-${++proc.cmdSeq}`;
    const cmdType = String(command.type || 'unknown');

    return new Promise<PiRpcResponse<T>>((resolve, reject) => {
      const timer = setTimeout(() => {
        proc.pendingCommands.delete(id);
        reject(new Error(`Pi RPC command "${cmdType}" timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      proc.pendingCommands.set(id, {
        command: cmdType,
        resolve: resolve as (r: PiRpcResponse) => void,
        reject,
        timer,
      });

      try {
        writeJsonLine(proc, { ...command, id });
      } catch (err) {
        clearTimeout(timer);
        proc.pendingCommands.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  function finalizeTurn(
    proc: PiManagedProcess,
    turn: ActiveTurnState,
    status: TurnStatus,
    raw?: unknown,
  ): void {
    if (turn.settled) return;
    turn.settled = true;

    if (turn.handledCheckTimer) {
      clearTimeout(turn.handledCheckTimer);
      turn.handledCheckTimer = null;
    }

    // Close any open thinking item
    if (turn.currentThinkingItemId) {
      const dur =
        turn.currentThinkingStartedAtMs !== null
          ? Math.max(0, Date.now() - turn.currentThinkingStartedAtMs)
          : undefined;
      turn.ctx.onEvent({
        type: 'thinking_end',
        itemId: turn.currentThinkingItemId,
        durationMs: dur,
      });
      turn.currentThinkingItemId = null;
      turn.currentThinkingStartedAtMs = null;
    }

    proc.working = false;
    proc.isStreaming = false;
    proc.isCompacting = false;
    proc.isRetrying = false;
    proc.lastActivityMs = Date.now();
    proc.lastActivityAt = new Date(proc.lastActivityMs).toISOString();
    if (proc.activeTurn === turn) {
      proc.activeTurn = null;
      proc.lastTurn = turn;
    }

    turn.ctx.onEvent({
      type: 'completed',
      status,
      answerText: turn.answerText || undefined,
      modelUsed: turn.currentModel || proc.currentModel,
      effortUsed: turn.currentEffort || proc.currentEffort,
      raw,
    });

    turn.resolveDone();
  }

  return { writeJsonLine, sendRpcCommand, finalizeTurn };
}

export interface PiRpc {
  writeJsonLine(proc: PiManagedProcess, payload: Record<string, unknown>): void;
  sendRpcCommand<T = unknown>(
    proc: PiManagedProcess,
    command: Record<string, unknown>,
    timeoutMs?: number,
  ): Promise<PiRpcResponse<T>>;
  finalizeTurn(
    proc: PiManagedProcess,
    turn: ActiveTurnState,
    status: TurnStatus,
    raw?: unknown,
  ): void;
}
