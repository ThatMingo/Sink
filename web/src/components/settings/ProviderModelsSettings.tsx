// Settings → Models for Settings → Providers (PROVIDERS.md "Model limits", "Harnesses and providers"; going public,
// step 10): one fold-out per provider, closed at first, own servers first and the cloud
// providers together in one, Cloud, at the end. An own server's holds all its chat models; a cloud provider's
// holds only the models the user set something for, and a field to find another one, since its catalogue can be hundreds
// of models whose numbers it reports itself (owner, 2026-12-23). Claude Code's model roles are one list for every
// provider (ClaudeRolesSettings, M3).
import {
  type HarnessId,
  harnessInfo,
  PROVIDER_TYPE_LABELS,
  isHarnessFormat,
  type ModelLimits,
  type Provider,
  type ProviderCheck,
} from '@sink/shared';
import { useState } from 'react';
import { api, type ModelSettingsPatch } from '../../state/api';
import { reportTo } from '../../lib/report-error';
import { namesInWords, shownHarnessIds } from '../../lib/shown-harnesses';
import { useSink } from '../../state/store';
import { ModelLimitsTable, type ModelLimitField, type ModelLimitRow } from './ModelLimitsTable';
import { SinkIcon, SinkTextField } from '../primitives';
import { SettingGroupHeader } from './SettingParts';

/** The providers whose models a harness can use: a provider with an OpenAI-compatible, Anthropic or Google format. */
const chatProviders = (providers: readonly Provider[]) =>
  providers.filter((p) => p.formats.some(isHarnessFormat));

/** One provider's rows: every chat model it offers, then names with typed numbers it no longer lists. */
export function providerRows(
  provider: Provider,
  check: ProviderCheck | undefined,
): ModelLimitRow[] {
  const typed = provider.modelLimits ?? {};
  const reported = new Map<string, ModelLimits>();
  for (const m of check?.models ?? []) {
    if (!isHarnessFormat(m.format)) continue;
    const before = reported.get(m.id) ?? {};
    reported.set(m.id, {
      contextWindow: before.contextWindow ?? m.contextWindow,
      maxOutputTokens: before.maxOutputTokens ?? m.maxOutputTokens,
      thinks: before.thinks ?? m.thinks,
      thinkingLevels: before.thinkingLevels ?? m.thinkingLevels,
      seesImages: before.seesImages ?? m.seesImages,
    });
  }
  const source = `Reported by ${provider.name}`;
  const rowOf = (name: string, listed: boolean): ModelLimitRow => {
    const r = reported.get(name) ?? {};
    const base: ModelLimitRow['base'] = {};
    for (const field of ['contextWindow', 'maxOutputTokens'] as const) {
      const value = r[field];
      if (value) base[field] = { value, source };
    }
    return {
      id: `${provider.id}\n${name}`,
      name,
      tag: provider.name,
      ...(listed ? {} : { note: 'Your numbers · not in the latest model list' }),
      typed: { ...(typed[name] ?? {}) },
      base,
      reported: { thinks: r.thinks, thinkingLevels: r.thinkingLevels, seesImages: r.seesImages },
    };
  };
  const rows = [...reported.keys()].map((name) => rowOf(name, true));
  for (const name of Object.keys(typed)) if (!reported.has(name)) rows.push(rowOf(name, false));
  return rows;
}

const FOOTER =
  'The numbers each provider reports are used until you type your own. Click any number to change it; clear it or use Reset to go back to what the provider reports. An output limit or an auto-compact point above the context size is used as the context size. Thinks, Levels and Sees images tell the harnesses what the model can do; at Not set, what the provider reports is used, and without a report a harness stays as it is. Reset also clears them.';

/** The most found models shown under a cloud provider's search field. */
const MAX_FOUND = 8;

const small = { fontSize: 12, lineHeight: 1.5, color: 'var(--text-3)' } as const;

export function ProviderModelsSettings({
  providers,
  checks,
  highlighted,
  onEditingChange,
}: {
  providers: readonly Provider[];
  /** The latest provider checks; null until the first answer. */
  checks: readonly ProviderCheck[] | null;
  highlighted: boolean;
  onEditingChange: (editing: boolean) => void;
}) {
  const [cloudOpen, setCloudOpen] = useState(false);
  const shown = chatProviders(providers);
  if (shown.length === 0) return null;
  // Own servers first: their models are the ones whose settings are changed here. All cloud providers share one row at
  // the end (owner, 2026-12-23). Within each, the order of Settings → Providers.
  const cloud = shown.filter((p) => p.type === 'cloud');
  const cloudSet = cloud.reduce((n, p) => n + Object.keys(p.modelLimits ?? {}).length, 0);
  const fold = (provider: Provider) => (
    <ProviderFold
      key={provider.id}
      provider={provider}
      check={checks?.find((c) => c.providerId === provider.id)}
      asking={checks === null}
      onEditingChange={onEditingChange}
    />
  );
  return (
    <div
      id="setting-model-limits"
      style={{
        flexShrink: 0,
        minWidth: 0,
        borderRadius: 'var(--radius-16)',
        boxShadow: highlighted ? 'inset 0 0 0 2px var(--outline-focus)' : undefined,
      }}
    >
      <SettingGroupHeader title="Model limits" />
      {shown.filter((p) => p.type !== 'cloud').map(fold)}
      {cloud.length ? (
        <div data-sink-cloud-models>
          <FoldHeading
            name={PROVIDER_TYPE_LABELS.cloud}
            details={[
              `${cloud.length} ${cloud.length === 1 ? 'provider' : 'providers'}`,
              ...withYourSettings(cloudSet),
            ]}
            open={cloudOpen}
            onToggle={() => setCloudOpen(!cloudOpen)}
          />
          {cloudOpen ? <div style={{ paddingLeft: 20 }}>{cloud.map(fold)}</div> : null}
        </div>
      ) : null}
      <p style={{ ...small, margin: '4px 10px 6px' }}>{FOOTER}</p>
    </div>
  );
}

/** How many models have the user's own settings, for a heading; nothing when none has. */
const withYourSettings = (n: number): string[] => (n ? [`${n} with your settings`] : []);

/** A fold-out's heading: the name, what is inside, and the chevron. */
function FoldHeading({
  name,
  details,
  open,
  onToggle,
}: {
  name: string;
  details: readonly string[];
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      data-sink-provider-models-toggle
      aria-expanded={open}
      onClick={onToggle}
      style={{
        width: '100%',
        minHeight: 44,
        padding: '6px 8px',
        border: 'none',
        borderRadius: 'var(--radius-12)',
        background: 'transparent',
        display: 'flex',
        alignItems: 'center',
        flexWrap: 'wrap',
        columnGap: 8,
        textAlign: 'left',
        fontFamily: 'var(--font-sans)',
        fontSize: 14,
        lineHeight: '20px',
        color: 'var(--text-1)',
        cursor: 'pointer',
      }}
    >
      <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{name}</span>
      {details.length ? (
        <span style={{ fontSize: 13, color: 'var(--text-3)' }}>{details.join(' · ')}</span>
      ) : null}
      <SinkIcon icon={open ? 'chevD' : 'chevR'} size={11} color="var(--text-3)" />
    </button>
  );
}

/** One provider's fold-out. Its heading says how many models have the user's own settings, also while closed. */
function ProviderFold({
  provider,
  check,
  asking,
  onEditingChange,
}: {
  provider: Provider;
  check: ProviderCheck | undefined;
  /** No provider has answered yet. */
  asking: boolean;
  onEditingChange: (editing: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  // A cloud provider's models found or changed here: their rows stay while the fold-out is on screen, also when nothing
  // is set for them (yet, or any more), until Reset.
  const [picked, setPicked] = useState<readonly string[]>([]);
  const cloud = provider.type === 'cloud';
  const all = providerRows(provider, check);
  const own = Object.keys(provider.modelLimits ?? {});
  const rows = cloud ? all.filter((r) => own.includes(r.name) || picked.includes(r.name)) : all;

  const setLimits = (model: string, limits: ModelSettingsPatch | null) => {
    setPicked((names) =>
      limits
        ? names.includes(model)
          ? names
          : [...names, model]
        : names.filter((name) => name !== model),
    );
    return api
      .setProviderModelLimits(provider.id, model, limits)
      .then(() => undefined)
      .catch(reportTo('Could not save the model settings'));
  };

  // A cloud provider stands under Cloud, so its own heading doesn't say the type again.
  const details = [
    ...(cloud ? [] : [PROVIDER_TYPE_LABELS[provider.type]]),
    ...(cloud || all.length === 0
      ? []
      : [`${all.length} ${all.length === 1 ? 'model' : 'models'}`]),
    ...withYourSettings(own.length),
  ];
  const none = asking
    ? `Asking ${provider.name} for its models…`
    : `${provider.name} offers no chat models yet.`;
  return (
    <div data-sink-provider-models={provider.name} style={{ minWidth: 0 }}>
      <FoldHeading
        name={provider.name}
        details={details}
        open={open}
        onToggle={() => setOpen(!open)}
      />
      {open ? (
        <>
          {cloud ? (
            <FindModel
              provider={provider}
              names={all.map((r) => r.name).filter((n) => !rows.some((r) => r.name === n))}
              none={all.length === 0 ? none : null}
              onPick={(name) => setPicked((names) => [...names, name])}
            />
          ) : null}
          {cloud && rows.length === 0 ? null : (
            <ModelLimitsTable
              rows={rows}
              empty={none}
              resetTitle={`Reset to what ${provider.name} reports`}
              highlighted={false}
              onEditingChange={onEditingChange}
              onSet={(row, field: ModelLimitField, value) =>
                setLimits(row.name, { [field]: value })
              }
              onSetAbilities={(row, patch) => setLimits(row.name, patch)}
              onReset={(row) => setLimits(row.name, null)}
            />
          )}
        </>
      ) : null}
    </div>
  );
}

/** A cloud provider's search field: the found models under it, each opening its row below. */
function FindModel({
  provider,
  names,
  none,
  onPick,
}: {
  provider: Provider;
  /** The provider's models without a row yet. */
  names: readonly string[];
  /** Why there is nothing to find, or null. */
  none: string | null;
  onPick: (name: string) => void;
}) {
  const { settings, harnesses } = useSink();
  /** What a setting changes, for the installed harnesses among these: " (Codex and Pi then offer thinking levels)". */
  const then = (ids: readonly HarnessId[], does: string, what: string) => {
    const shown = shownHarnessIds(settings.harnesses.added, harnesses);
    const names = ids
      .filter((id) => shown.includes(id))
      .map((id) => harnessInfo(id, settings.harnesses.added).displayName);
    return names.length
      ? ` (${namesInWords(names)} then ${does}${names.length === 1 ? 's' : ''} ${what})`
      : '';
  };
  const [search, setSearch] = useState('');
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const found = words.length
    ? names.filter((name) => words.every((w) => name.toLowerCase().includes(w)))
    : [];
  const pick = (name: string) => {
    setSearch('');
    onPick(name);
  };
  return (
    <div style={{ margin: '0 4px 8px', display: 'flex', flexDirection: 'column', gap: 6 }}>
      <span style={{ ...small, padding: '0 6px' }}>
        {none ??
          `All ${provider.name} models work without being listed here. Change one only when you need to: its numbers, whether it thinks${then(['codex', 'pi', 'dsh'], 'offer', 'thinking levels')}, or whether it sees images${then(['pi', 'dsh'], 'send', 'pictures')}.`}
      </span>
      {none ? null : (
        <SinkTextField
          value={search}
          onChange={setSearch}
          icon="search"
          mono
          placeholder={`Find a ${provider.name} model to change`}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && found[0]) {
              e.preventDefault();
              pick(found[0]);
            }
          }}
        />
      )}
      {found.slice(0, MAX_FOUND).map((name) => (
        <button
          key={name}
          type="button"
          data-sink-found-model={name}
          onClick={() => pick(name)}
          style={{
            minHeight: 32,
            padding: '6px 12px',
            border: 'none',
            borderRadius: 'var(--radius-10)',
            background: 'var(--surface-3)',
            color: 'var(--text-1)',
            fontFamily: 'var(--font-mono)',
            fontSize: 12,
            textAlign: 'left',
            overflowWrap: 'anywhere',
            cursor: 'pointer',
          }}
        >
          {name}
        </button>
      ))}
      {words.length && found.length === 0 ? (
        <span style={{ ...small, padding: '0 6px' }}>
          No other model of {provider.name} has that in its name. A model its list doesn’t show can
          be added in Settings → Providers.
        </span>
      ) : null}
      {found.length > MAX_FOUND ? (
        <span style={{ ...small, padding: '0 6px' }}>
          {found.length - MAX_FOUND} more. Type more of the name.
        </span>
      ) : null}
    </div>
  );
}
