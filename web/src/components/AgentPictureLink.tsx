import { useCallback, type ReactNode } from 'react';
import type { Turn } from '@sink/shared';
import { agentPictureFor, projectPictureFor } from '../lib/step-pictures';
import { usePicturePreview } from './ImagePreview';

/**
 * For links in a chat to a picture: `open` shows one outside the project when it is the agent's, `openInProject` any
 * in the project. Both say whether it was one. `preview` is the picture, to draw anywhere.
 */
export function useAgentPicture(turns: Turn[]): {
  open: (href: string) => boolean;
  openInProject: (projectId: string, path: string) => boolean;
  preview: ReactNode;
} {
  const { open: show, preview } = usePicturePreview();
  const open = useCallback(
    (href: string) => {
      const found = agentPictureFor(href, turns);
      if (found) show(found.pictures, found.at);
      return found !== null;
    },
    [turns, show],
  );
  const openInProject = useCallback(
    (projectId: string, path: string) => {
      const found = projectPictureFor(projectId, path, turns);
      if (found) show(found.pictures, found.at);
      return found !== null;
    },
    [turns, show],
  );
  return { open, openInProject, preview };
}
