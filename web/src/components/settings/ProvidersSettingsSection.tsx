import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Provider, ProviderView } from '@sink/shared';
import { api } from '../../state/api';
import { reportError } from '../../lib/report-error';
import { SinkDialog } from '../primitives';
import { NewProviderCard, ProviderCard, type Check } from './ProviderCard';

export const PROVIDERS_SEARCH_ITEMS = [
  {
    id: 'providers-list',
    section: 'providers' as const,
    label: 'Providers (Add provider)',
    keywords:
      'providers cloud own server key address format openai anthropic ollama models inference local server stats',
  },
];

/**
 * Settings → Providers (PROVIDERS.md; DESIGN.md "Settings"): the provider cards, with no group label above them.
 * Add provider (+) and Refresh sit in the section's header (SettingsModal). Replaces Settings → Inference: a
 * local model server is an own server with Server Stats on. Sink asks the providers when this section is shown,
 * after a change and when Refresh is clicked.
 */
export function ProvidersSettingsSection({
  providers: saved,
  highlightedId,
  addRequest,
  checkRequest,
}: {
  /** The providers in the settings (without keys); the list is read again when they change. */
  providers: Provider[];
  highlightedId?: string | null;
  /** Goes up by one each time the header's Add provider is clicked. */
  addRequest: number;
  /** Goes up by one each time the header's Refresh is clicked. */
  checkRequest: number;
  /** The LiteLLM address that waits for the owner's yes to get the key, if any: a yes there changes its check. */
}) {
  const [providers, setProviders] = useState<ProviderView[] | null>(null);
  const [checks, setChecks] = useState<Record<string, Check>>({});
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<ProviderView | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);

  // Only the newest check of a provider may show (review A, finding 19): a slow check of an old address that
  // answers after a quick one of the new address is dropped.
  const latest = useRef<Record<string, number>>({});
  const check = useCallback((id: string) => {
    const n = (latest.current[id] ?? 0) + 1;
    latest.current[id] = n;
    const show = (result: Check) => {
      if (latest.current[id] === n) setChecks((c) => ({ ...c, [id]: result }));
    };
    show('checking');
    api
      .checkProvider(id)
      .then(show)
      .catch((err: unknown) => show({ failed: err instanceof Error ? err.message : String(err) }));
  }, []);

  useEffect(() => {
    if (addRequest > 0) setAdding(true);
  }, [addRequest]);

  // Without any provider the card to add one is there right away; Cancel leaves the line that names the + instead.
  // It opens as with the +, so a provider that arrives from another window doesn't take away what was typed.
  const none = providers?.length === 0;
  useLayoutEffect(() => {
    if (none) setAdding(true);
  }, [none]);

  // Read the list again whenever the settings come again (here or in another window). A new key changes no setting,
  // but Sink sends the settings after every provider change, so a key replaced in another window is seen too
  // (review A re-check, finding 19).
  // Only the newest list shows: an older answer that comes late never replaces a newer one (re-check 2, finding 19).
  const listSeq = useRef(0);
  useEffect(() => {
    let live = true;
    const n = ++listSeq.current;
    api
      .listProviders()
      .then((res) => {
        if (live && n === listSeq.current) setProviders(res.providers);
      })
      .catch((err: unknown) => reportError('Could not read the providers', err));
    return () => {
      live = false;
    };
  }, [saved]);

  // Checks start here only (review A re-check, finding 19): every provider when the section is shown and on Refresh,
  // and a provider whatever saved it (this card, Add provider, another window) when what its check asks with
  // changes: address, formats, numbers address, model names, the Only models starting with filters, or its key.
  const checked = useRef<{ request: number; stamps: Record<string, string> }>({
    request: -1,
    stamps: {},
  });
  useEffect(() => {
    if (!providers) return;
    const all = checked.current.request !== checkRequest;
    const stamps: Record<string, string> = {};
    for (const p of providers) {
      stamps[p.id] = JSON.stringify([
        p.type,
        p.address,
        p.formats,
        p.stats?.numbersAddress ?? '',
        p.stats?.numbersKey ?? '',
        p.numbersKeyVersion ?? '',
        p.manualModels ?? [],
        p.modelPrefixes ?? {},
        p.hasKey,
        p.keyVersion ?? '',
      ]);
      if (all || checked.current.stamps[p.id] !== stamps[p.id]) check(p.id);
    }
    checked.current = { request: checkRequest, stamps };
  }, [providers, checkRequest, check]);

  const move = async (p: ProviderView, toIndex: number) => {
    try {
      const list = (await api.moveProvider(p.id, toIndex)).providers;
      listSeq.current += 1;
      setProviders(list);
    } catch (err) {
      reportError(`Could not move ${p.name}`, err);
    }
  };

  const list = providers ?? [];

  return (
    <div
      id="setting-providers-list"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        borderRadius: 'var(--radius-16)',
        boxShadow:
          highlightedId === 'providers-list' ? 'inset 0 0 0 2px var(--outline-focus)' : undefined,
      }}
    >
      {adding ? (
        <NewProviderCard
          onCancel={() => setAdding(false)}
          onAdded={() => {
            setAdding(false);
            const n = ++listSeq.current;
            void api
              .listProviders()
              .then((res) => {
                if (n === listSeq.current) setProviders(res.providers);
              })
              .catch((err: unknown) => reportError('Could not read the providers', err));
          }}
        />
      ) : null}
      {providers && list.length === 0 && !adding ? (
        <div style={{ padding: '6px 8px', fontSize: 13, color: 'var(--text-3)' }}>
          No providers yet. Add one with +.
        </div>
      ) : null}
      {list.map((p, index) => (
        <ProviderCard
          key={p.id}
          provider={p}
          index={index}
          count={list.length}
          check={checks[p.id]}
          onList={(next) => {
            // A list from a save is newer than any list still on its way.
            listSeq.current += 1;
            setProviders(next);
          }}
          onMove={(to) => void move(p, to)}
          onRemove={() => {
            setRemoveError(null);
            setRemoving(p);
          }}
        />
      ))}
      {list.some((p) => p.stats) && list.length > 1 ? (
        <div style={{ padding: '0 8px', fontSize: 12, color: 'var(--text-3)' }}>
          Server Stats&apos; Auto shows the one that is working. This order decides between equals.
        </div>
      ) : null}

      <SinkDialog
        open={Boolean(removing)}
        kind="confirm"
        danger
        title={`Remove ${removing?.name ?? 'provider'}?`}
        body={
          removeError ??
          'Its models are no longer offered, Server Stats stops showing it, and Sink forgets its key.'
        }
        okLabel="Remove"
        okDisabled={Boolean(removeError)}
        onCancel={() => setRemoving(null)}
        onConfirm={() => {
          const target = removing;
          if (!target) return;
          api
            .removeProvider(target.id)
            .then((res) => {
              setRemoving(null);
              setProviders(res.providers);
            })
            .catch((err: unknown) =>
              setRemoveError(err instanceof Error ? err.message : String(err)),
            );
        }}
      />
    </div>
  );
}
