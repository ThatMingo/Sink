import { useMemo, useState } from 'react';
import type { StepItem } from '@sink/shared';
import { outputAndPictures, stepPictureUrl } from '../lib/step-pictures';
import { PictureRow } from './PictureRow';
import { StepOutputBox } from './StepOutputBox';

const NONE: ReadonlySet<number> = new Set();

/** What an opened step gave back: its text, and the pictures that came with it, fetched only now. */
export function StepOutput({ step, text: output }: { step: StepItem; text: string }) {
  const [missing, setMissing] = useState(NONE);
  const { text, pictures } = useMemo(() => outputAndPictures(output, missing), [output, missing]);
  const name = (step.kind === 'read' && step.target?.split('/').pop()) || 'Picture';
  return (
    <>
      {text.trim() || pictures.length === 0 ? (
        <StepOutputBox
          text={text}
          label={typeof step.exitCode === 'number' ? `Output (exit ${step.exitCode})` : undefined}
        />
      ) : null}
      {pictures.length > 0 ? (
        <div style={{ margin: '2px 0 6px', minWidth: 0 }}>
          <PictureRow
            pictures={pictures.map((n) => ({
              key: n,
              url: stepPictureUrl(step.sessionId, step.id, n),
              name,
            }))}
            onMissing={(n) => setMissing((before) => new Set([...before, n]))}
          />
        </div>
      ) : null}
    </>
  );
}
