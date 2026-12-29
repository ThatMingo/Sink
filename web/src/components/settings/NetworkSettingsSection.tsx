import { useEffect, useState } from 'react';
import { checkNetworkAddress, type NetworkStatus } from '@sink/shared';
import { api } from '../../state/api';
import { useSink } from '../../state/store';
import { SinkButton, SinkTextField } from '../primitives';
import { SettingGroupHeader, SettingRow } from './SettingParts';

export const NETWORK_SEARCH_ITEM = {
  id: 'network-allowed',
  section: 'network',
  label: 'Allowed addresses',
  keywords: 'network internet gateway firewall home private address port agents reach block wall',
} as const;

/**
 * Settings → Network (SETTINGS.md "Network"): the addresses agents and the Terminal may reach besides the public
 * internet. Shown only where Sink runs its own internet gateway.
 */
export function NetworkSettingsSection({
  network,
  onChange,
  highlightedId,
}: {
  network: NetworkStatus;
  onChange: (next: NetworkStatus) => void;
  highlightedId?: string | null;
}) {
  const sink = useSink();
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // The gateway can stop or come back while this is open.
  useEffect(() => {
    if (network.running || busy) return;
    const timer = setInterval(() => void api.getNetwork().then(onChange, () => undefined), 2000);
    return () => clearInterval(timer);
  }, [network.running, busy, onChange]);

  const save = async (allowed: string[]): Promise<boolean> => {
    setBusy(true);
    try {
      onChange(await api.saveNetwork(allowed));
      return true;
    } catch (err) {
      sink.pushToast({
        tone: 'error',
        title: 'Could not change the allowed addresses',
        body: err instanceof Error ? err.message : undefined,
      });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const add = async () => {
    const read = checkNetworkAddress(typed);
    if ('error' in read) {
      setError(read.error);
      return;
    }
    if (network.allowed.includes(read.text)) {
      setError(`${read.text} is allowed already.`);
      return;
    }
    if (await save([...network.allowed, read.text])) setTyped('');
  };

  return (
    <>
      <SettingRow
        id="network-gateway"
        highlighted={highlightedId === 'network-gateway'}
        label="Internet for agents"
        sub="Agents and the Terminal reach public web, HTTPS and SSH addresses. Your home network and private addresses are closed to them, except the ones you allow here. Your Providers work either way: Sink asks them itself."
        inlineNote={
          network.running
            ? undefined
            : `Not running${network.problem ? `: ${network.problem}` : ''}`
        }
        inlineTone="failed"
        control={
          network.running ? (
            <span style={{ fontSize: 14, color: 'var(--text-2)' }}>Running</span>
          ) : null
        }
      />
      <SettingRow
        id="network-host"
        highlighted={highlightedId === 'network-host'}
        label="This server’s own address"
        sub={
          network.hostAddresses.length
            ? `Closed to agents: ${network.hostAddresses.join(', ')}`
            : 'If this server has a public address, set SINK_HOST_ADDRESSES to it where you installed Sink. Until then agents can reach the server’s other programs through that address.'
        }
        inlineNote={network.hostAddresses.length ? undefined : 'Not set'}
        inlineTone="warn"
        control={null}
      />

      <SettingGroupHeader title="Allowed addresses" />
      <div
        id="setting-network-allowed"
        style={{
          padding: '4px 8px 8px',
          borderRadius: 'var(--radius-12)',
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
          boxShadow:
            highlightedId === 'network-allowed'
              ? 'inset 0 0 0 2px var(--outline-focus)'
              : undefined,
        }}
      >
        <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <SinkTextField
              value={typed}
              onChange={(value) => {
                setTyped(value);
                setError(null);
              }}
              label="Address to allow"
              placeholder="nas.home:8080"
              error={error ?? undefined}
              disabled={busy}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void add();
              }}
            />
          </div>
          <SinkButton
            kind="secondary"
            surface="panel"
            label={busy ? 'Saving…' : 'Allow'}
            disabled={busy || !typed.trim()}
            onClick={() => void add()}
          />
        </div>
        <span style={{ fontSize: 13, lineHeight: '19px', color: 'var(--text-3)' }}>
          An address or a name with its port. 192.168.1.0/24:8080 allows a whole network, and *:8080
          opens that port to every public address. A change cuts the downloads agents have running
          at that moment.
        </span>
      </div>
      {network.allowed.map((address) => (
        <div key={address} data-sink-network-allowed={address} style={{ display: 'contents' }}>
          <SettingRow
            label={address}
            control={
              <SinkButton
                kind="secondary"
                surface="panel"
                size="S"
                label="Remove"
                disabled={busy}
                onClick={() => void save(network.allowed.filter((a) => a !== address))}
              />
            }
          />
        </div>
      ))}
      {network.allowed.length === 0 ? (
        <span style={{ padding: '4px 8px', fontSize: 13, color: 'var(--text-3)' }}>
          None: agents reach only the public internet.
        </span>
      ) : null}
    </>
  );
}
