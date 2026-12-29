// Clone repository: a new project from a repository's address (GIT.md "Clone").
import { useEffect, useRef, useState } from 'react';
import type { Project } from '@sink/shared';
import { cloneFolderName } from '../lib/clone-folder-name';
import { api } from '../state/api';
import { SinkDialog, SinkTextField } from './primitives';

export function CloneRepositoryDialog({
  onClose,
  onOpenFolder,
}: {
  onClose: () => void;
  onOpenFolder: (path: string) => Promise<Project>;
}) {
  const [url, setUrl] = useState('');
  /** Null until the user types a name of their own: the name then follows the address. */
  const [typedName, setTypedName] = useState<string | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const running = useRef<AbortController | null>(null);
  useEffect(() => () => running.current?.abort(), []);

  const name = typedName ?? cloneFolderName(url);
  const busy = progress !== null;

  const clone = async () => {
    if (running.current) return;
    const stop = new AbortController();
    running.current = stop;
    setProgress('Connecting…');
    setError(null);
    try {
      const project = await api.cloneRepository(url.trim(), name.trim(), {
        signal: stop.signal,
        onProgress: setProgress,
      });
      await onOpenFolder(project.path);
      onClose();
    } catch (err) {
      if (stop.signal.aborted) return;
      setError(err instanceof Error ? err.message : 'Could not clone the repository.');
    } finally {
      running.current = null;
      setProgress(null);
    }
  };

  return (
    <SinkDialog
      kind="confirm"
      title="Clone repository"
      body="Copies a repository into a new folder inside your Sink projects directory and opens it."
      warning={error ?? undefined}
      foot={progress ?? undefined}
      okLabel={busy ? 'Cloning…' : 'Clone'}
      okDisabled={busy || !url.trim() || !name.trim()}
      onCancel={onClose}
      onConfirm={() => void clone()}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <SinkTextField
          label="Address"
          value={url}
          onChange={setUrl}
          placeholder="https://github.com/user/repo.git"
          mono
          surface="popup"
          autoFocus
          disabled={busy}
        />
        <SinkTextField
          label="Folder name"
          value={name}
          onChange={setTypedName}
          placeholder="repo"
          surface="popup"
          disabled={busy}
        />
      </div>
    </SinkDialog>
  );
}
