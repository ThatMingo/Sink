// The parts of Phone Settings that read or do something on the server: which model servers are online, and General
// (Stop all running work, Restart Workspace, the signed-in devices and the version).
import { machineState, modelMachines, type DiagnosticsReport } from '@sink/shared';
import { useEffect, useState } from 'react';
import { useProviderChecks } from '../lib/commit-message-models';
import { reportError } from '../lib/report-error';
import { lastUsed, useSignedInDevices } from '../lib/signed-in-devices';
import { versionText } from '../lib/version-text';
import { api } from '../state/api';
import { useSink } from '../state/store';
import { Group, GroupTitle, InfoRow, Row } from './PhoneSettingsRows';
import type { StopWorkKind } from './StopWorkDialog';
import { SinkSign } from './primitives';

/** Model machines (PROVIDERS.md): the computers the own servers run on. Nothing without an own server. */
export function PhoneModelServers() {
  const providers = useSink().settings.providers ?? [];
  const checks = useProviderChecks(providers.length > 0);
  const machines = modelMachines(providers, checks ?? []);
  if (!machines.length) return null;
  return (
    <>
      <GroupTitle>Model machines</GroupTitle>
      <Group>
        {machines.map((m) => {
          const state = machineState(m);
          return (
            <InfoRow
              key={m.host}
              label={m.servers.join(', ')}
              value={state[0].toUpperCase() + state.slice(1)}
              sign={
                m.online === null ? undefined : <SinkSign kind={m.online ? 'dotOn' : 'dotOff'} />
              }
            />
          );
        })}
      </Group>
      <p className="sink-phone-settings-note">
        The computers your own servers run on. Sink checks them every minute.
      </p>
    </>
  );
}

export function PhoneGeneral({
  onStopWork,
  onWhatsNew,
}: {
  onStopWork: (kind: StopWorkKind) => void;
  onWhatsNew: () => void;
}) {
  const { agentsBox } = useSink();
  const { devices, others, busy, signOutOthers } = useSignedInDevices(true);
  const [version, setVersion] = useState<DiagnosticsReport | null>(null);
  useEffect(() => {
    let active = true;
    void api.getDiagnostics().then(
      (report) => active && setVersion(report),
      (err: unknown) => active && reportError('Could not load the version', err),
    );
    return () => {
      active = false;
    };
  }, []);
  return (
    <>
      <Group>
        <Row label="Stop all running work" danger onClick={() => onStopWork('stop')} />
        {agentsBox && (
          <Row
            label={agentsBox.state === 'restarting' ? 'Restarting Workspace…' : 'Restart Workspace'}
            danger
            disabled={agentsBox.state === 'restarting'}
            onClick={() => onStopWork('restart')}
          />
        )}
      </Group>
      <p className="sink-phone-settings-note">Shows what runs, and asks first.</p>
      <GroupTitle>Signed-in devices</GroupTitle>
      <Group>
        {devices ? (
          devices.map((device) => (
            <InfoRow
              key={device.createdAt + device.device}
              label={device.device}
              value={device.current ? 'This phone' : lastUsed(device.lastUsedAt)}
            />
          ))
        ) : (
          <InfoRow label="Loading…" />
        )}
        {others.length > 0 && (
          <Row label="Sign out other devices" danger disabled={busy} onClick={signOutOthers} />
        )}
      </Group>
      <GroupTitle>Version</GroupTitle>
      <Group>
        <InfoRow label={version ? versionText(version) : 'Loading…'} />
        <Row label="What’s new" next onClick={onWhatsNew} />
      </Group>
    </>
  );
}
