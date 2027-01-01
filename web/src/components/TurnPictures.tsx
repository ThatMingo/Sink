import { useState } from 'react';
import type { Turn } from '@sink/shared';
import { turnPictureUrl } from '../lib/step-pictures';
import { ChatPicture } from './ChatPicture';
import { SinkButton } from './primitives';

const FIRST = 4;

/** The pictures the agent made, under its reply. */
export function TurnPictures({ turn }: { turn: Turn }) {
  const [all, setAll] = useState(false);
  const [gone, setGone] = useState<ReadonlySet<number>>(new Set());
  const pictures = turn.pictures ?? [];
  if (pictures.length === 0) return null;
  const shown = all ? pictures : pictures.slice(0, FIRST);
  const more = pictures.length - shown.length;
  const missing = shown.filter((_, i) => gone.has(i));
  return (
    <div data-turn-pictures="" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', gap: 8 }}>
        {shown.map((picture, i) =>
          gone.has(i) ? null : (
            <ChatPicture
              key={picture.path}
              url={turnPictureUrl(turn, i)}
              name={picture.path.slice(picture.path.lastIndexOf('/') + 1)}
              title={picture.path}
              onMissing={() => setGone((before) => new Set([...before, i]))}
            />
          ),
        )}
      </div>
      {missing.length > 0 ? (
        <div style={{ fontSize: 13, color: 'var(--text-3)', overflowWrap: 'anywhere' }}>
          Changed or deleted since: {missing.map((p) => p.path).join(', ')}
        </div>
      ) : null}
      {more > 0 ? (
        <div style={{ display: 'flex' }}>
          <SinkButton
            kind="secondary"
            size="S"
            label={`Show ${more} more ${more === 1 ? 'picture' : 'pictures'}`}
            onClick={() => setAll(true)}
          />
        </div>
      ) : null}
    </div>
  );
}
