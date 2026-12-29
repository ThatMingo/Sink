import { useState } from 'react';
import type { SignedInDevice } from '@sink/shared';
import { lastUsed, useSignedInDevices } from '../../lib/signed-in-devices';
import { reportError } from '../../lib/report-error';
import { useSink } from '../../state/store';
import { SinkButton } from '../primitives';
import { SettingRow } from './SettingParts';

export const SIGNED_IN_DEVICES_SEARCH_ITEM = {
  id: 'general-devices',
  section: 'general',
  label: 'Sign out other devices',
  keywords: 'signed in devices sign out sessions phone browser login',
} as const;

export const LOG_OUT_SEARCH_ITEM = {
  id: 'general-log-out',
  section: 'general',
  label: 'Log out',
  keywords: 'logout sign out this browser login user',
} as const;

function describe(devices: SignedInDevice[] | null, others: SignedInDevice[]): string {
  if (!devices) return 'Every browser signed in to Sink.';
  if (others.length === 0) return 'Only this browser is signed in.';
  return (
    `This browser and ${others.length === 1 ? '1 other' : `${others.length} others`}: ` +
    others.map((d) => `${d.device} (${lastUsed(d.lastUsedAt)})`).join(', ')
  );
}

/** Settings → General: the browsers signed in to Sink, and a way to sign the others out (audit finding 4). */
export function SignedInDevicesSettings({
  open,
  highlighted,
}: {
  open: boolean;
  highlighted: boolean;
}) {
  const { devices, others, busy, signOutOthers } = useSignedInDevices(open);
  return (
    <SettingRow
      id={SIGNED_IN_DEVICES_SEARCH_ITEM.id}
      highlighted={highlighted}
      label="Signed-in devices"
      sub={describe(devices, others)}
      control={
        <SinkButton
          kind="secondary"
          surface="panel"
          size="S"
          label="Sign out other devices"
          disabled={busy || others.length === 0}
          onClick={signOutOthers}
        />
      }
    />
  );
}

/** Settings → General: ends this browser's own sign-in (owner, 2026-12-26). */
export function LogOutSettings({ highlighted }: { highlighted: boolean }) {
  const { logOut, user } = useSink();
  const [busy, setBusy] = useState(false);
  return (
    <SettingRow
      id={LOG_OUT_SEARCH_ITEM.id}
      highlighted={highlighted}
      label="Log out"
      sub={`Signs ${user?.username ?? 'you'} out of Sink in this browser. Agents keep working.`}
      control={
        <SinkButton
          kind="secondary"
          surface="panel"
          size="S"
          label={busy ? 'Logging out…' : 'Log out'}
          disabled={busy}
          onClick={() => {
            setBusy(true);
            logOut().catch((err) => {
              setBusy(false);
              reportError('Could not log out', err);
            });
          }}
        />
      }
    />
  );
}
