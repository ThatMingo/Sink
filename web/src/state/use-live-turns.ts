import { useEffect, useReducer, useState } from 'react';
import type { Turn, ServerEvent } from '@sink/shared';
import { finishesActiveTurn, mergeTurnInList } from './turn-merge';
import { api } from './api';
import { patchTurns, TurnLoads } from './live-turns';

type Sessions = Record<string, Turn[]>;
type State = { turns: Sessions; pending: Turn[] };
type Action =
  | ((turns: Sessions) => Sessions)
  | Extract<
      ServerEvent,
      { type: 'turn_started' | 'turn_updated' | 'turn_completed' | 'turn_patch' }
    >
  | { original: Turn; fresh?: Turn };

// Settle patch failures in state. Only the effect makes requests, even
// when React runs the updater twice or batches several broken messages.
function update(state: State, action: Action): State {
  if (typeof action === 'function') return { ...state, turns: action(state.turns) };
  if ('original' in action) {
    const { original, fresh } = action;
    const pending = state.pending.filter((t) => t !== original);
    const list = state.turns[original.sessionId] ?? [];
    const i = list.findIndex((t) => t.id === original.id);
    // A refresh can reset the counter if the view is unchanged or the turn ended.
    if (
      !fresh ||
      i < 0 ||
      (list[i] !== original &&
        (list[i].liveRevision ?? 0) >= (fresh.liveRevision ?? 0) &&
        !finishesActiveTurn(list[i], fresh))
    )
      return { ...state, pending };
    const next = list.slice();
    next[i] = fresh;
    return { turns: { ...state.turns, [original.sessionId]: next }, pending };
  }
  const { sessionId } = action;
  const list = state.turns[sessionId] ?? [];
  if (action.type !== 'turn_patch') {
    const next = mergeTurnInList(list, action.turn, false);
    return { ...state, turns: { ...state.turns, [sessionId]: next } };
  }
  const { turnId } = action;
  const next = patchTurns(list, action);
  if (next !== list) return { ...state, turns: { ...state.turns, [sessionId]: next } };
  // Don't pull unopened history onto a phone. Loads replay those changes.
  const original = list.find((t) => t.id === turnId);
  if (!original || state.pending.some((t) => t.id === turnId && t.sessionId === sessionId))
    return state;
  return { ...state, pending: [...state.pending, original] };
}

export function useLiveTurns() {
  const [turnLoads] = useState(() => new TurnLoads());
  const [{ turns, pending }, dispatch] = useReducer(update, { turns: {}, pending: [] });
  const original = pending[0];
  useEffect(() => {
    if (!original) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const { sessionId, id } = original;
    async function refresh(attempt = 0) {
      try {
        const data = await turnLoads.load(
          () => api.getSession(sessionId, id),
          (r) => r.turns,
          sessionId,
        );
        if (!stopped) dispatch({ original, fresh: data.turns.find((t) => t.id === id) });
      } catch {
        if (stopped) return;
        if (attempt < 2) timer = setTimeout(() => void refresh(attempt + 1), 500 * (attempt + 1));
        else dispatch({ original });
      }
    }
    void refresh();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [original, turnLoads]);
  return [turns, dispatch, turnLoads] as const;
}
