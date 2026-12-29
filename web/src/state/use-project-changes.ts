import { useEffect, useRef } from 'react';
import { useSink } from './store';
import { fsChangedTopic, gitChangedTopic } from './workspace-events';

/**
 * Watches a project's files, and with `git` its repository too (a commit changes no file, only what Git says about
 * them), and calls `onChange` shortly after something changed, and once after a lost connection came back: nobody
 * says what changed meanwhile. No project: nothing is watched.
 */
export function useProjectChanges(
  projectId: string | null,
  git: boolean,
  onChange: () => void,
): void {
  const { watchProjectFs, watchProjectGit, connectedAgain } = useSink();

  useEffect(() => {
    if (!projectId) return;
    return watchProjectFs(projectId);
  }, [projectId, watchProjectFs]);

  useEffect(() => {
    if (!projectId || !git) return;
    return watchProjectGit(projectId);
  }, [projectId, git, watchProjectGit]);

  useEffect(() => {
    if (!projectId) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const soon = (ev: { projectId: string }) => {
      if (ev.projectId !== projectId) return;
      clearTimeout(timer);
      timer = setTimeout(onChange, 100);
    };
    const unsubs = [fsChangedTopic.subscribe(soon), gitChangedTopic.subscribe(soon)];
    return () => {
      clearTimeout(timer);
      for (const unsub of unsubs) unsub();
    };
  }, [projectId, onChange]);

  const connectedBefore = useRef(connectedAgain);
  useEffect(() => {
    if (connectedBefore.current === connectedAgain) return;
    connectedBefore.current = connectedAgain;
    if (projectId) onChange();
  }, [projectId, onChange, connectedAgain]);
}
