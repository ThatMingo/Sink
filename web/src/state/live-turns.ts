import { applyTurnChanges, type Turn, type TurnPatch } from '@sink/shared';

// A slow HTTP response may overlap updates that arrived on the socket.
// Remember changes only for the lifetime of those requests.
export class TurnLoads {
  private readonly pending = new Set<(event: TurnPatch) => void>();
  receive(event: TurnPatch) {
    for (const record of this.pending) record(event);
  }
  async load<T>(
    get: () => Promise<T>,
    select: (data: T) => Turn[],
    sessionId?: string,
  ): Promise<T> {
    let delay = 0;
    for (;;) {
      const patches: TurnPatch[] = [];
      const record = (event: TurnPatch) => {
        if (!sessionId || event.sessionId === sessionId) patches.push(event);
      };
      this.pending.add(record);
      try {
        const data = await get();
        const turns = select(data);
        let retry = false;
        for (const event of patches) {
          const index = turns.findIndex(
            (turn) => turn.sessionId === event.sessionId && turn.id === event.turnId,
          );
          // A response can already include messages received during the request.
          if (index < 0 || event.revision <= (turns[index].liveRevision ?? 0)) continue;
          const next = patchTurn(turns[index], event);
          if (!next) {
            // Don't keep replaying the damaged record on the new response.
            retry = true;
            break;
          }
          turns[index] = next;
        }
        if (!retry) return data;
      } finally {
        this.pending.delete(record);
      }
      // A second gap during recovery needs another fresh baseline too.
      // Back off if several consecutive requests are overtaken.
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      delay = Math.min(3000, delay * 2 || 200);
    }
  }
}

function patchTurn(turn: Turn, event: TurnPatch): Turn | undefined {
  // During a reconnect the old view may be several steps behind. Never
  // apply a path to the wrong step. The incoming snapshot replays the
  // updates queued by TurnLoads above against the matching revision.
  if ((turn.liveRevision ?? 0) + 1 !== event.revision) return undefined;
  try {
    const next = applyTurnChanges(turn, { id: event.turnId, changes: event.changes }, true);
    next.liveRevision = event.revision;
    return next;
  } catch {
    // The immutable update leaves the last good turn untouched.
    return undefined;
  }
}

export function patchTurns(turns: Turn[], event: TurnPatch): Turn[] {
  const i = turns.findIndex((t) => t.id === event.turnId);
  if (i < 0) return turns;
  const patched = patchTurn(turns[i], event);
  if (!patched) return turns;
  const next = turns.slice();
  next[i] = patched;
  return next;
}
