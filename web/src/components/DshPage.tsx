import { useCallback, useEffect, useRef, useState } from 'react';
import type { HarnessStatus } from '@sink/shared';
import { dshPageState } from '../lib/dsh-page';
import { api } from '../state/api';
import { SinkEmptyState } from './primitives';

export interface DshPageProps {
  status: HarnessStatus | undefined;
  /** Hidden rather than removed, so dsh's page stays as it was. */
  visible: boolean;
  onOpened?: () => void;
  onOpenSettings: (section?: string) => void;
}

/** dsh's own web UI in the Chat place. Sink starts it and shows it, nothing more. */
export function DshPage({ status, visible, onOpened, onOpenSettings }: DshPageProps) {
  const [url, setUrl] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [wasRunning, setWasRunning] = useState(false);
  const askedRef = useRef(false);

  const open = useCallback(async () => {
    setOpening(true);
    setError(null);
    setWasRunning(false);
    try {
      setUrl((await api.openDsh()).url);
    } catch (err) {
      setUrl(null);
      setError(err instanceof Error ? err.message : 'dsh could not be started.');
    } finally {
      setOpening(false);
    }
  }, []);

  const connected = status?.connectionState === 'connected';
  const running = (status?.runningProcesses.length ?? 0) > 0;

  useEffect(() => {
    if (!visible || !connected || askedRef.current) return;
    askedRef.current = true;
    void open();
  }, [visible, connected, open]);

  useEffect(() => {
    if (url && running) setWasRunning(true);
  }, [url, running]);

  const state = dshPageState({ status, startedUrl: url, opening, error, wasRunning });
  useEffect(() => {
    if (visible && state === 'shown') onOpened?.();
  }, [visible, state, onOpened]);

  return (
    <div
      style={{
        display: visible ? 'flex' : 'none',
        flexDirection: 'column',
        flex: 1,
        minHeight: 0,
        minWidth: 0,
      }}
    >
      {state === 'shown' ? (
        <iframe
          key={url}
          title="dsh"
          src={url!}
          referrerPolicy="no-referrer"
          sandbox="allow-scripts allow-same-origin allow-forms allow-downloads allow-popups allow-modals"
          style={{ flex: 1, minHeight: 0, width: '100%', border: 'none', background: '#fff' }}
        />
      ) : state === 'unavailable' ? (
        <SinkEmptyState
          title="dsh is not connected"
          line={status?.disconnectReason || status?.statusLabel}
          action="Harnesses"
          onAction={() => onOpenSettings('harnesses')}
        />
      ) : state === 'opening' ? (
        <SinkEmptyState title="Starting dsh…" />
      ) : (
        <SinkEmptyState
          title={state === 'failed' ? 'dsh could not be started' : 'dsh is not running'}
          line={error ?? undefined}
          action="Start dsh"
          onAction={() => void open()}
        />
      )}
    </div>
  );
}
