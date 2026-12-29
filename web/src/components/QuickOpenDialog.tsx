import { useEffect, useState } from 'react';
import { canRevealPanel, panelOffNote } from '@sink/shared';
import { api } from '../state/api';
import { useSink } from '../state/store';
import { quickOpenTopic, requestOpenFile } from '../state/workspace-events';
import { useEditLayout } from './layout/EditLayoutContext';
import { SinkDialog, SinkIcon, SinkTextField } from './primitives';

/** Quick open (CODE-EDITOR.md "Search"): a file of the working folder by a part of its name, from anywhere in Sink. */
export function QuickOpenDialog() {
  const sink = useSink();
  const edit = useEditLayout();
  const [open, setOpen] = useState(false);
  const project = sink.activeProject;
  const modules = sink.settings.modules;

  useEffect(
    () =>
      quickOpenTopic.subscribe(() => {
        if (!canRevealPanel(edit.storedLayout, 'code-editor', modules.enabled)) {
          sink.pushToast({ tone: 'info', title: panelOffNote(edit.storedLayout, 'code-editor') });
          return;
        }
        setOpen(true);
      }),
    [edit.storedLayout, modules.enabled, sink],
  );

  if (!open || !project) return null;
  return (
    <QuickOpenList
      projectId={project.id}
      showHidden={modules.fileExplorer.showHiddenFiles}
      onClose={() => setOpen(false)}
      onOpen={(path) => {
        setOpen(false);
        requestOpenFile({ projectId: project.id, path, target: 'code-editor', focus: true });
        edit.revealPanelById('code-editor');
      }}
    />
  );
}

function QuickOpenList({
  projectId,
  showHidden,
  onClose,
  onOpen,
}: {
  projectId: string;
  showHidden: boolean;
  onClose: () => void;
  onOpen: (path: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<{ query: string; paths: string[] }>({ query: '', paths: [] });
  /** Enter came before the list did: the first file opens as soon as the list for this name is here. */
  const [openFirst, setOpenFirst] = useState(false);
  const name = query.trim();
  const ready = found.query === name;

  // Searched while the user types, with no file index.
  useEffect(() => {
    if (!name) return;
    let cancelled = false;
    const show = (paths: string[]) => {
      if (!cancelled) setFound({ query: name, paths });
    };
    const t = setTimeout(() => {
      api.findFsFiles(projectId, name, showHidden).then(
        (res) => show(res.paths.slice(0, 60)),
        () => show([]),
      );
    }, 100);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [name, projectId, showHidden]);

  useEffect(() => {
    if (!openFirst || !ready) return;
    setOpenFirst(false);
    if (found.paths[0]) onOpen(found.paths[0]);
  }, [openFirst, ready, found, onOpen]);

  return (
    <SinkDialog
      kind="confirm"
      width={480}
      title="Quick open"
      hideCancel
      okLabel="Close"
      onCancel={onClose}
      onConfirm={onClose}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <SinkTextField
          kind="field"
          surface="popup"
          icon="search"
          value={query}
          onChange={(next) => {
            setQuery(next);
            setOpenFirst(false);
          }}
          placeholder="Type a file name…"
          label="Quick open file"
          autoFocus
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || !name) return;
            e.preventDefault();
            setOpenFirst(true);
          }}
        />
        <div
          className="sink-soft-edges"
          style={{
            maxHeight: 280,
            overflowY: 'auto',
            display: 'flex',
            flexDirection: 'column',
            gap: 2,
          }}
        >
          {(name ? found.paths : []).map((relPath) => {
            const slash = relPath.lastIndexOf('/');
            const fileName = slash >= 0 ? relPath.slice(slash + 1) : relPath;
            const dir = slash > 0 ? relPath.slice(0, slash) : '';
            return (
              <button
                key={relPath}
                type="button"
                onClick={() => onOpen(relPath)}
                style={{
                  border: 'none',
                  background: 'transparent',
                  borderRadius: 'var(--radius-10)',
                  padding: '6px 10px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  color: 'var(--text-1)',
                  fontSize: 13,
                  textAlign: 'left',
                  cursor: 'pointer',
                  fontFamily: 'var(--font-sans)',
                }}
              >
                <SinkIcon icon="file" size={14} color="var(--text-3)" />
                <span style={{ fontWeight: 600 }}>{fileName}</span>
                {dir ? <span style={{ color: 'var(--text-3)', fontSize: 12 }}>{dir}</span> : null}
              </button>
            );
          })}
          {name && ready && found.paths.length === 0 ? (
            <span style={{ fontSize: 13, color: 'var(--text-3)', padding: '6px 10px' }}>
              No matching files.
            </span>
          ) : null}
        </div>
      </div>
    </SinkDialog>
  );
}
