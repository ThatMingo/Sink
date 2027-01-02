import { useState } from 'react';
import type { Turn } from '@sink/shared';
import { turnPictures } from '../lib/step-pictures';
import { PictureRow } from './PictureRow';

/** The pictures the agent made, under its reply. */
export function TurnPictures({ turn }: { turn: Turn }) {
  const [gone, setGone] = useState<ReadonlySet<number>>(new Set());
  const made = turn.pictures ?? [];
  if (made.length === 0) return null;
  const shown = turnPictures(turn).flatMap((picture, i) =>
    gone.has(i) ? [] : { ...picture, key: i, title: made[i]!.path },
  );
  const missing = made.filter((_, i) => gone.has(i));
  return (
    <div
      data-turn-pictures=""
      style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 }}
    >
      {shown.length > 0 ? (
        <PictureRow
          pictures={shown}
          onMissing={(i) => setGone((before) => new Set([...before, i]))}
        />
      ) : null}
      {missing.length > 0 ? (
        <div style={{ fontSize: 13, color: 'var(--text-3)', overflowWrap: 'anywhere' }}>
          Changed or deleted since: {missing.map((p) => p.path).join(', ')}
        </div>
      ) : null}
    </div>
  );
}
