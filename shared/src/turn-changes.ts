import type { Turn } from './types.js';
type Key = string | number;
export type TurnChange = [Key[], 'set', unknown] | [Key[], 'append', string] | [Key[], 'remove'];
// The server owns its private snapshot. In React copy only the paths touched
// by this update, once per container. Never follow inherited properties.
export function applyTurnChanges(
  previous: Turn | undefined,
  update: { id: string; changes: TurnChange[] },
  immutable = false,
): Turn {
  const copied = immutable ? new Set<object>() : undefined;
  let turn = previous && immutable ? { ...previous } : previous;
  for (const [keys, op, value] of update.changes) {
    if (!keys.length && op === 'set' && !turn) {
      turn = value as Turn;
      continue;
    }
    let parent: unknown = turn;
    for (const [i, key] of keys.entries()) {
      if (
        !parent ||
        typeof parent !== 'object' ||
        (Array.isArray(parent)
          ? !Number.isSafeInteger(key) || typeof key !== 'number' || key < 0 || key > parent.length
          : typeof key !== 'string')
      )
        throw Error('Invalid transcript path');
      const target = parent as Record<Key, unknown>;
      const before = Object.hasOwn(target, key) ? target[key] : undefined;
      if (i < keys.length - 1) {
        if (copied && before && typeof before === 'object' && !copied.has(before)) {
          const copy = Array.isArray(before) ? before.slice() : { ...before };
          copied.add(copy);
          Object.defineProperty(target, key, {
            value: copy,
            enumerable: true,
            writable: true,
            configurable: true,
          });
          parent = copy;
        } else parent = before;
        continue;
      }
      if (op === 'remove') {
        // Shrinking arrays are sent as a replacement. Reject an invalid
        // index removal instead of leaving a hole or shifting later paths.
        if (Array.isArray(parent)) throw Error('Invalid array removal');
        delete target[key];
      } else if (
        op === 'set' ||
        (op === 'append' && typeof before === 'string' && typeof value === 'string')
      ) {
        Object.defineProperty(target, key, {
          value: op === 'append' ? String(before) + value : value,
          enumerable: true,
          writable: true,
          configurable: true,
        });
      } else throw Error('Invalid transcript change');
    }
  }
  if (!turn || turn.id !== update.id) throw Error('Wrong transcript turn');
  return turn;
}
