// Export for another Sink: saves a chat as a file that Import chats takes in (PROJECTS-SESSIONS.md, "Sessions").
import { useEffect, useRef, useState } from 'react';
import { CHAT_PACKAGE_EXTENSION, type Session } from '@sink/shared';
import {
  canShareFiles,
  downloadsReplaceSink,
  fileToShare,
  shareFile,
} from '../lib/home-screen-save';
import { sessionFileName } from '../lib/session-file-name';
import { api } from '../state/api';
import { SinkDialog } from './primitives';

export function ExportChatDialog({
  session,
  harnessName,
  onClose,
}: {
  session: Session;
  harnessName: string;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [warning, setWarning] = useState<string | null>(null);
  /** Made already, when iOS wants a second tap before it saves. */
  const made = useRef<Blob | null>(null);
  const stop = useRef(new AbortController());
  useEffect(() => {
    const running = new AbortController();
    stop.current = running;
    return () => running.abort();
  }, []);

  const save = async () => {
    const { signal } = stop.current;
    const name = `${sessionFileName(session)}${CHAT_PACKAGE_EXTENSION}`;
    setBusy(true);
    setWarning(null);
    try {
      made.current ??= await api.exportChat(session.id, signal);
      if (signal.aborted) return;
      if (downloadsReplaceSink() && canShareFiles()) {
        const done = await shareFile(fileToShare(name, [made.current]));
        if (done !== 'saved') {
          if (done === 'needs-tap') setWarning('The file is ready. Press Export again to save it.');
          setBusy(false);
          return;
        }
      } else {
        const url = URL.createObjectURL(made.current);
        const link = document.createElement('a');
        link.href = url;
        link.download = name;
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
      }
      onClose();
    } catch (err) {
      if (signal.aborted) return;
      setWarning(err instanceof Error ? err.message : 'The chat could not be exported.');
      setBusy(false);
    }
  };

  return (
    <SinkDialog
      title="Export for another Sink"
      width={460}
      body={`Saves “${session.customLabel || session.title}” as a file. In the other Sink, right-click a project, press Import chats…, and choose this file. The chat goes on there with ${harnessName}. This one stays as it is.`}
      warning={warning ?? undefined}
      okLabel={busy ? 'Exporting…' : 'Export'}
      okDisabled={busy}
      onCancel={onClose}
      onConfirm={() => void save()}
    >
      <span style={{ fontSize: 13, lineHeight: '18px', color: 'var(--text-3)' }}>
        The file holds the whole chat, also what the agent read and what its commands printed. That
        can include passwords. It doesn&apos;t hold the project&apos;s files.
      </span>
    </SinkDialog>
  );
}
