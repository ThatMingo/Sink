import { applyTurnChanges, type ServerEvent, type Turn, type TurnChange } from '@sink/shared';
import { compare, snapshot } from './transcript-log.js';

// The harness keeps the same object when its saved copy is replaced.
// A full message starts a new baseline even if both copies had the same number.
const replaced = new WeakMap<Turn, number>();
export function markReplaced(turn: Turn) {
  replaced.set(turn, Math.max(replaced.get(turn) ?? 0, turn.liveRevision ?? 0));
}

type Delta = Extract<ServerEvent, { type: 'turn_delta' | 'step_output_delta' }>;

function compareDelta(old: Turn, turn: Turn, event: Delta, changes: TurnChange[]) {
  if (old.workItems.length !== turn.workItems.length) return false;
  const target = event.type === 'step_output_delta' ? 'step' : event.target;
  const indices = [];
  let found = target === 'answer' || target === 'pre_work';
  // Text may also end earlier thinking or prose. Inspect the flags, but
  // don't traverse unrelated steps, agent histories, plans or command output.
  for (const [i, item] of old.workItems.entries()) {
    const match =
      event.type === 'step_output_delta'
        ? item.type === 'step' && item.step.id === event.stepId
        : item.type === target && item.id === event.itemId;
    if (match) found = true;
    if (match || ((item.type === 'thinking' || item.type === 'prose') && item.streaming))
      indices.push(i);
  }
  if (!found) return false;
  for (const key of ['status', 'coldStartNotice', 'answerText', 'preWorkText'] as const) {
    if (turn[key] === undefined) {
      if (old[key] !== undefined) changes.push([[key], 'remove']);
    } else compare(old[key], turn[key], [key], changes);
  }
  for (const i of indices) compare(old.workItems[i], turn.workItems[i], ['workItems', i], changes);
  return true;
}

// One reference copy shared by every browser. Live turns remain owned by
// their harness, including after completion while late reports are possible.
export class LiveTurns {
  private readonly previous = new WeakMap<Turn, Turn>();

  event(event: ServerEvent, active: (sessionId: string) => Turn | undefined): ServerEvent {
    let turn: Turn | undefined;
    switch (event.type) {
      case 'turn_started':
      case 'turn_updated':
      case 'turn_completed':
        turn = event.turn;
        break;
      case 'turn_delta':
      case 'step_output_delta':
      case 'step_started':
      case 'step_updated':
        turn = active(event.sessionId);
        if (!turn || turn.id !== event.turnId) return event;
        break;
      default:
        return event;
    }
    const old = this.previous.get(turn);
    const prior = replaced.get(turn);
    if (prior !== undefined) {
      replaced.delete(turn);
      turn.liveRevision = Math.max(prior, turn.liveRevision ?? 0, old?.liveRevision ?? 0) + 1;
      this.previous.set(turn, snapshot(turn) as Turn);
      return event.type === 'turn_started'
        ? event
        : { type: 'turn_updated', sessionId: turn.sessionId, turn };
    }
    if (!old) {
      turn.liveRevision ??= 0;
      this.previous.set(turn, snapshot(turn) as Turn);
      return event;
    }
    const changes: TurnChange[] = [];
    if (
      (event.type !== 'turn_delta' && event.type !== 'step_output_delta') ||
      !compareDelta(old, turn, event, changes)
    )
      compare(old, turn, [], changes);
    const revision = (old.liveRevision ?? 0) + 1;
    turn.liveRevision = revision;
    const update = { id: turn.id, changes: snapshot(changes) as TurnChange[] };
    applyTurnChanges(old, update).liveRevision = revision;
    return {
      type: 'turn_patch',
      sessionId: turn.sessionId,
      turnId: turn.id,
      revision,
      changes,
      completed: event.type === 'turn_completed',
      status: turn.status,
      waits: turn.waitsForAgents,
    };
  }
}
