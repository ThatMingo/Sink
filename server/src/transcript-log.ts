import { createHash } from 'node:crypto';
import { applyTurnChanges, type TurnChange as Change, type Turn } from '@sink/shared';

// A session starts with the original JSON array. Each subsequent record changes
// one turn. ASCII RS cannot occur literally inside JSON, including pretty JSON.
// The newline commits the record. Check both its position and its contents.
const RS = 0x1e;
const HEADER_BYTES = 1 + 64; // RS and the hex SHA-256 digest
type Key = string | number;
interface Update {
  index: number;
  id: string;
  changes: Change[];
}

// Compare against a private copy, never against the harness's mutable objects.
// In particular, a step can be updated long after newer steps have started.
export function compare(old: unknown, value: unknown, path: Key[], changes: Change[]): void {
  if (old === value) return;
  if (typeof old === 'string' && typeof value === 'string' && value.startsWith(old)) {
    changes.push([path, 'append', value.slice(old.length)]);
  } else if (Array.isArray(old) && Array.isArray(value) && value.length >= old.length) {
    for (let i = 0; i < value.length; i++) compare(old[i], value[i], [...path, i], changes);
  } else if (object(old) && object(value)) {
    for (const key of Object.keys(old)) {
      if (!Object.hasOwn(value, key) || value[key] === undefined)
        changes.push([[...path, key], 'remove']);
    }
    for (const key of Object.keys(value)) {
      if (value[key] !== undefined)
        compare(
          Object.hasOwn(old, key) ? old[key] : undefined,
          value[key],
          [...path, key],
          changes,
        );
    }
  } else {
    changes.push([path, 'set', value]);
  }
}

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

// Strings are immutable. Keep them by reference so comparisons of old command
// output don't scan megabytes of identical text on every event.
export function snapshot(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(snapshot);
  if (object(value))
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => [k, snapshot(v)]),
    );
  return value;
}

function digest(offset: number, body: string): string {
  return createHash('sha256')
    .update(String(offset) + ':')
    .update(body)
    .digest('hex');
}

export function readTranscript(bytes: Buffer): { turns: Turn[]; validBytes: number } {
  let offset = bytes.indexOf(RS);
  const turns: Turn[] = JSON.parse(bytes.toString('utf8', 0, offset < 0 ? bytes.length : offset));
  if (!Array.isArray(turns)) throw Error('Expected an array of turns');
  while (offset >= 0) {
    const end = bytes.indexOf(10, offset);
    if (end < 0) {
      if (bytes.indexOf(RS, offset + 1) >= 0) throw Error('Damaged transcript update');
      return { turns, validBytes: offset };
    }
    const body = bytes.toString('utf8', offset + HEADER_BYTES, end);
    if (
      end < offset + HEADER_BYTES ||
      digest(offset, body) !== bytes.toString('utf8', offset + 1, offset + HEADER_BYTES)
    )
      throw Error('Damaged transcript update');
    const update: Update = JSON.parse(body);
    if (!Number.isSafeInteger(update.index) || update.index < 0 || update.index > turns.length)
      throw Error('Invalid turn position');
    turns[update.index] = applyTurnChanges(turns[update.index], update);
    offset = end + 1;
    if (offset === bytes.length) break;
    if (bytes[offset] !== RS) throw Error('Invalid transcript separator');
  }
  return { turns, validBytes: bytes.length };
}

export class TurnWriter {
  constructor(
    readonly index: number,
    private previous?: Turn,
  ) {}
  write(turn: Turn, offset: number, append: (record: string) => void): void {
    const changes: Change[] = [];
    compare(this.previous, { ...turn, agents: undefined, notSaved: undefined }, [], changes);
    if (!changes.length) return;
    const body = JSON.stringify({ index: this.index, id: turn.id, changes });
    // Detach just the changes. Advance only after a successful append.
    const update = { index: this.index, id: turn.id, changes: snapshot(changes) as Change[] };
    append('\x1e' + digest(offset, body) + body + '\n');
    this.previous = applyTurnChanges(this.previous, update);
  }
}
