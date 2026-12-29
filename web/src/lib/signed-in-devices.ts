import { useCallback, useEffect, useState } from 'react';
import type { SignedInDevice } from '@sink/shared';
import { api } from '../state/api';
import { useSink } from '../state/store';
import { reportError } from './report-error';

export function lastUsed(iso: string): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return '';
  const min = Math.floor(Math.max(0, Date.now() - ts) / 60_000);
  if (min < 2) return 'used just now';
  if (min < 60) return `used ${min} minutes ago`;
  const hours = Math.floor(min / 60);
  if (hours < 24) return hours === 1 ? 'used 1 hour ago' : `used ${hours} hours ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? 'used yesterday' : `used ${days} days ago`;
}

/** The browsers signed in to Sink, and signing the others out, for Settings → General and Phone Settings. */
export function useSignedInDevices(open: boolean) {
  const { pushToast } = useSink();
  const [devices, setDevices] = useState<SignedInDevice[] | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    let active = true;
    void api
      .signedInDevices()
      .then((r) => {
        if (active) setDevices(r.devices);
      })
      .catch((err) => {
        if (active) reportError('Could not load the signed-in devices', err);
      });
    return () => {
      active = false;
    };
  }, [open]);

  const signOutOthers = useCallback(() => {
    setBusy(true);
    void api
      .signOutOtherDevices()
      .then(({ signedOut }) => {
        pushToast({
          tone: 'success',
          title:
            signedOut === 1 ? 'Signed out 1 other device' : `Signed out ${signedOut} other devices`,
        });
        return api.signedInDevices().then((r) => setDevices(r.devices));
      })
      .catch((error) =>
        pushToast({
          tone: 'error',
          title: 'Sign out other devices',
          body: error instanceof Error ? error.message : undefined,
        }),
      )
      .finally(() => setBusy(false));
  }, [pushToast]);

  const others = devices?.filter((d) => !d.current) ?? [];
  return { devices, others, busy, signOutOthers };
}
