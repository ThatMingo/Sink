// Settings → Harnesses: the provider an added (ACP) harness gets (going public, step 7d). An added harness uses one
// provider at a time (PROVIDERS.md "Harnesses and providers"); its chats continue under a new one from their next
// message.
import type { AddedHarness, Provider } from '@sink/shared';
import { useState } from 'react';
import { api } from '../../state/api';
import { SinkPill, SinkPopup } from '../primitives';

/** Providers that offer models to harnesses: an OpenAI-compatible or an Anthropic format. */
export function harnessProviders(providers: readonly Provider[]): Provider[] {
  return providers.filter((p) => p.formats.some((f) => f === 'openai' || f === 'anthropic'));
}

/** The provider an added harness uses now: its choice, or none when it never chose (going public, step 10b). */
export function chosenProvider(
  harness: AddedHarness,
  providers: readonly Provider[],
): { id: string | null; label: string } {
  if (harness.provider == null) return { id: null, label: 'None' };
  const found = providers.find((p) => p.id === harness.provider);
  return { id: harness.provider, label: found ? found.name : 'Removed provider' };
}

export function AcpProviderPicker({
  harness,
  providers,
}: {
  harness: AddedHarness;
  providers: readonly Provider[];
}) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const chosen = chosenProvider(harness, providers);

  const choose = async (provider: string | null) => {
    setOpen(false);
    if (provider === chosen.id) return;
    setSaving(true);
    setError(null);
    try {
      // The new choice comes back with the settings Sink sends to every open screen.
      await api.setHarnessProvider(harness.id, provider);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
        <span style={{ color: 'var(--text-3)' }}>Provider</span>
        <div style={{ position: 'relative' }}>
          <SinkPill
            kind="picker"
            width={180}
            label={saving ? 'Saving…' : chosen.label}
            open={open}
            onClick={() => setOpen(!open)}
          />
          {open ? (
            <div style={{ position: 'absolute', top: 36, left: 0, zIndex: 250 }}>
              <SinkPopup
                width={220}
                ariaLabel={`Provider of ${harness.name}`}
                onClose={() => setOpen(false)}
                items={[
                  ...harnessProviders(providers).map((p) => ({
                    id: p.id,
                    label: p.name,
                    chosen: chosen.id === p.id,
                    onClick: () => void choose(p.id),
                  })),
                  {
                    id: '__none',
                    label: 'None (its own settings)',
                    chosen: chosen.id === null,
                    onClick: () => void choose(null),
                  },
                ]}
              />
            </div>
          ) : null}
        </div>
      </div>
      {error ? (
        <span role="alert" style={{ fontSize: 12, fontWeight: 600, color: 'var(--failed)' }}>
          {error}
        </span>
      ) : (
        <span style={{ fontSize: 12, color: 'var(--text-3)' }}>
          {harness.name} gets this provider&apos;s address and key. Its chats continue under a new
          provider from their next message.
        </span>
      )}
    </div>
  );
}
