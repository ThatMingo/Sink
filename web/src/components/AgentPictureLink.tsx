import { useCallback, useState, type ReactNode } from 'react';
import type { Turn } from '@sink/shared';
import { agentPictureFor } from '../lib/step-pictures';
import { ImagePreview } from './ImagePreview';

/**
 * For links in a chat to a file outside the project: `open` shows it when it is a picture of the agent's and says
 * whether it was one; `preview` is that picture, to draw anywhere.
 */
export function useAgentPicture(turns: Turn[]): {
  open: (href: string) => boolean;
  preview: ReactNode;
} {
  const [picture, setPicture] = useState<{ url: string; name: string } | null>(null);
  const open = useCallback(
    (href: string) => {
      const found = agentPictureFor(href, turns);
      if (found) setPicture(found);
      return found !== null;
    },
    [turns],
  );
  return {
    open,
    preview: picture ? <ImagePreview image={picture} onClose={() => setPicture(null)} /> : null,
  };
}
