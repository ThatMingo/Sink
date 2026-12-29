import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChangedFile, LineCounts, Session, SinkSettings, Turn } from '@sink/shared';
import { api } from '../state/api';
import { CODE_EDITOR_OFF } from './FilesChanged';
import { PanelScroll, PanelShell } from './PanelShell';
import { sessionSub } from './PlanPanel';
import { SinkEmptyState, SinkPanelHeader, SinkTooltip, SinkTreeRow } from './primitives';
import { reportTo } from '../lib/report-error';

const REFRESH_MS = 5000;

export function ChangedFilesPanel({
  session,
  turns,
  settings,
  onOpenFile,
  onReveal,
}: {
  session: Session | null;
  turns: Turn[];
  settings: SinkSettings;
  /** Missing while the Code Editor is Off. */
  onOpenFile?: (path: string) => void;
  /** Missing while the File Explorer is Off. */
  onReveal?: (path: string) => void;
}) {
  const [files, setFiles] = useState<ChangedFile[]>([]);
  const [counts, setCounts] = useState<Record<string, LineCounts>>({});
  const [error, setError] = useState<string | null>(null);
  const visible = useRef(new Set<string>());
  const sessionId = session?.id ?? null;
  const shownFor = useRef<string | null>(sessionId);
  shownFor.current = sessionId;

  /** Counts only for the rows on screen. */
  const loadCounts = useCallback(async (sid: string, paths: string[]) => {
    if (paths.length === 0) return;
    const res = await api.changedFileCounts(sid, paths);
    if (shownFor.current === sid) setCounts((prev) => ({ ...prev, ...res.counts }));
  }, []);

  const refresh = useCallback(async () => {
    if (!sessionId || document.hidden) return;
    try {
      const res = await api.changedFiles(sessionId);
      if (shownFor.current !== sessionId) return;
      setFiles(res.files);
      setError(null);
      await loadCounts(sessionId, [...visible.current]);
    } catch (err) {
      if (shownFor.current === sessionId)
        setError(err instanceof Error ? err.message : 'Unable to load.');
    }
  }, [sessionId, loadCounts]);

  useEffect(() => {
    setFiles([]);
    setCounts({});
    visible.current.clear();
  }, [sessionId]);

  // What the turns report changes the list at once; the file on disk is looked at again regularly.
  const signature = useMemo(
    () =>
      JSON.stringify(
        turns.map((t) => [
          t.id,
          t.undone,
          t.filesChanged?.map((f) => [f.path, f.additions, f.deletions]),
        ]),
      ),
    [turns],
  );
  useEffect(() => {
    void refresh();
    const id = window.setInterval(() => void refresh(), REFRESH_MS);
    const onFocus = () => void refresh();
    window.addEventListener('focus', onFocus);
    return () => {
      window.clearInterval(id);
      window.removeEventListener('focus', onFocus);
    };
  }, [refresh, signature]);

  const observer = useMemo(
    () =>
      new IntersectionObserver((entries) => {
        const fresh: string[] = [];
        for (const e of entries) {
          const path = (e.target as HTMLElement).dataset.path!;
          if (e.isIntersecting) {
            if (!visible.current.has(path)) fresh.push(path);
            visible.current.add(path);
          } else visible.current.delete(path);
        }
        const sid = shownFor.current;
        if (sid)
          void loadCounts(sid, fresh).catch(reportTo('Could not load the changed line counts'));
      }),
    [loadCounts],
  );
  useEffect(() => () => observer.disconnect(), [observer]);
  const watch = useCallback(
    (el: HTMLDivElement | null) => {
      if (!el) return;
      observer.observe(el);
      return () => {
        observer.unobserve(el);
        visible.current.delete(el.dataset.path!);
      };
    },
    [observer],
  );

  return (
    <PanelShell label="Changed Files">
      <SinkPanelHeader
        title="Changed Files"
        count={files.length > 0 ? files.length : undefined}
        sub={sessionSub(session, settings)}
      />
      {files.length > 0 ? (
        <PanelScroll>
          {files.map((f) => {
            const at = f.path.lastIndexOf('/');
            const c = counts[f.path];
            return (
              <div key={f.path} ref={watch} data-path={f.path}>
                <SinkTooltip label={onOpenFile ? undefined : CODE_EDITOR_OFF}>
                  <SinkTreeRow
                    label={f.path.slice(at + 1)}
                    detail={at > 0 ? f.path.slice(0, at) : undefined}
                    title={onOpenFile ? f.path : undefined}
                    add={c?.additions}
                    del={c?.deletions}
                    note={
                      f.status === 'deleted' ? 'deleted' : f.status === 'added' ? 'new' : undefined
                    }
                    dimmed={!onOpenFile}
                    onClick={() => onOpenFile?.(f.path)}
                    actions={
                      onReveal && f.status !== 'deleted'
                        ? [
                            {
                              icon: 'reveal',
                              label: 'Reveal in File Explorer',
                              onClick: () => onReveal(f.path),
                            },
                          ]
                        : undefined
                    }
                  />
                </SinkTooltip>
              </div>
            );
          })}
        </PanelScroll>
      ) : (
        <SinkEmptyState
          title={error ? 'Changed files could not be loaded' : 'No changed files'}
          line={error ?? 'Files the agent changes in this session show here.'}
        />
      )}
    </PanelShell>
  );
}
