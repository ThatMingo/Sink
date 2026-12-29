import { useRef, useState } from 'react';
import {
  MODULE_REGISTRY,
  buildSettingsFile,
  planImport,
  setHideContainerToggleButtons,
  updateContainerConfig,
  type ContainerId,
  type ImportPlan,
  type LayoutSettingsPart,
  type LayoutState,
  type ModuleId,
  type ProviderView,
  type SinkSettings,
  type SinkTheme,
} from '@sink/shared';
import {
  canShareFiles,
  downloadsReplaceSink,
  fileToShare,
  shareFile,
} from '../../lib/home-screen-save';
import { api, apiErrorCode } from '../../state/api';
import { SinkButton, SinkDialog, SinkToggle, SoftBox } from '../primitives';
import { SettingRow } from './SettingParts';

export const EXPORT_IMPORT_SEARCH_ITEMS = [
  {
    id: 'general-export',
    section: 'general' as const,
    label: 'Export settings',
    keywords: 'save backup file download settings',
  },
  {
    id: 'general-import',
    section: 'general' as const,
    label: 'Import settings',
    keywords: 'load restore file upload settings',
  },
];

const CONTAINERS: readonly ContainerId[] = ['sidebar', 'topBar', 'rightBar', 'bottomBar'];

/** A provider's address and key version, as Import saw them. */
interface ProviderAsSeen {
  address: string;
  keyVersion?: string;
}

function providersAsSeen(providers: ProviderView[]): Record<string, ProviderAsSeen> {
  return Object.fromEntries(
    providers.map((p) => [
      p.id,
      { address: p.address, ...(p.keyVersion ? { keyVersion: p.keyVersion } : {}) },
    ]),
  );
}

export function layoutSettingsPart(layout: LayoutState): LayoutSettingsPart {
  const containers: LayoutSettingsPart['containers'] = {};
  for (const id of CONTAINERS) {
    const c = layout.containers[id];
    if (c) containers[id] = { enabled: c.enabled, canHide: c.canHide, autoHide: c.autoHide };
  }
  return { containers, hideContainerToggleButtons: layout.hideContainerToggleButtons };
}

type SaveFilePicker = (options: {
  suggestedName: string;
  types: Array<{ description: string; accept: Record<string, string[]> }>;
}) => Promise<{
  createWritable: () => Promise<{
    write: (data: Blob) => Promise<void>;
    close: () => Promise<void>;
  }>;
}>;

/** Saves the file where the user chooses (the browser's save dialog where it has one, else its downloads). */
async function saveFile(name: string, text: string): Promise<'saved' | 'cancelled'> {
  const blob = new Blob([text], { type: 'application/json' });
  const picker = (window as unknown as { showSaveFilePicker?: SaveFilePicker }).showSaveFilePicker;
  if (picker) {
    try {
      const handle = await picker({
        suggestedName: name,
        types: [{ description: 'Sink settings', accept: { 'application/json': ['.json'] } }],
      });
      const w = await handle.createWritable();
      await w.write(blob);
      await w.close();
      return 'saved';
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return 'cancelled';
      // Fall through to a download.
    }
  }
  if (downloadsReplaceSink() && canShareFiles()) {
    const res = await shareFile(fileToShare(name, [text]));
    if (res === 'needs-tap') throw new Error('iOS did not open the share sheet. Tap Export again.');
    return res === 'saved' ? 'saved' : 'cancelled';
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.setAttribute('data-sink-settings-download', name);
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return 'saved';
}

/**
 * Export settings and Import settings in Settings → General (SETTINGS.md "Export and import"). Import changes nothing
 * until the user confirms; the dialog lists every setting that will change and names what it skips.
 */
export function ExportImportSettings({
  settings,
  layout,
  themes,
  highlightedId,
  applyLayout,
  runWithTurnOffCheck,
  modulesTurningOff,
  onDone,
}: {
  settings: SinkSettings;
  layout: LayoutState;
  themes: SinkTheme[];
  highlightedId?: string | null;
  applyLayout: (update: (prev: LayoutState) => LayoutState) => void;
  runWithTurnOffCheck: (turningOff: ModuleId[], apply: () => Promise<void>) => Promise<boolean>;
  modulesTurningOff: (from: Record<ModuleId, boolean>, to: Record<ModuleId, boolean>) => ModuleId[];
  onDone: (message: { tone: 'success' | 'error'; title: string; body?: string }) => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [applyError, setApplyError] = useState<string | null>(null);
  const [keepKeys, setKeepKeys] = useState<Record<string, boolean>>({});
  const [seen, setSeen] = useState<Record<string, ProviderAsSeen>>({});
  const [busy, setBusy] = useState(false);

  const exportSettings = async () => {
    const file = buildSettingsFile(settings, layoutSettingsPart(layout));
    const day = new Date().toISOString().slice(0, 10);
    const res = await saveFile(`sink-settings-${day}.json`, `${JSON.stringify(file, null, 2)}\n`);
    if (res === 'saved')
      onDone({
        tone: 'success',
        title: 'Settings exported',
        body: 'The file holds no projects, keys or logins.',
      });
  };

  const readFile = async (f: File) => {
    setReadError(null);
    setApplyError(null);
    if (f.size > 2 * 1024 * 1024) {
      setReadError('This file is too big to be a Sink settings file.');
      return;
    }
    const moduleLabels = Object.fromEntries(
      Object.values(MODULE_REGISTRY).map((m) => [m.id, m.label]),
    );
    // What the providers are when the file is opened: the server checks them again before it saves anything.
    let providers: ProviderView[];
    try {
      providers = (await api.listProviders()).providers;
    } catch (err) {
      setReadError(err instanceof Error ? err.message : String(err));
      return;
    }
    const res = planImport({
      text: await f.text(),
      settings,
      layout: layoutSettingsPart(layout),
      themes,
      moduleLabels,
      providers,
    });
    if ('error' in res) {
      setReadError(res.error);
      return;
    }
    setSeen(providersAsSeen(providers));
    setKeepKeys({});
    setPlan(res);
  };

  const apply = async () => {
    if (!plan) return;
    setBusy(true);
    setApplyError(null);
    const current = plan;
    const doApply = async () => {
      try {
        // Review A re-check, finding 23: one request, which the server checks whole before it saves anything, so
        // Import never stops half way. A provider or key changed since the file was opened stops it.
        if (Object.keys(current.patch).length || current.providers.length) {
          try {
            await api.importSettings({
              patch: current.patch,
              providers: current.providers.map((p) => ({
                provider: p.provider,
                ...(p.replacesId
                  ? { replacesId: p.replacesId, seen: seen[p.replacesId] ?? { address: '' } }
                  : {}),
                ...(p.askKeepKey ? { keepKey: Boolean(keepKeys[p.provider.name]) } : {}),
              })),
            });
          } catch (err) {
            if (apiErrorCode(err) !== 'ask_keep_key') throw err;
            throw new Error(
              'A key changed while this window was open. Nothing was imported: open the file again.',
              { cause: err },
            );
          }
        }
        if (current.layout) {
          const part = current.layout;
          applyLayout((prev) => {
            let next = prev;
            for (const [id, cfg] of Object.entries(part.containers))
              next = updateContainerConfig(next, id as ContainerId, cfg ?? {});
            if (part.hideContainerToggleButtons !== undefined)
              next = setHideContainerToggleButtons(next, part.hideContainerToggleButtons);
            return next;
          });
        }
        setPlan(null);
        onDone({
          tone: 'success',
          title: 'Settings imported',
          body: `${current.changes.length} ${current.changes.length === 1 ? 'setting' : 'settings'} changed.`,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        setApplyError(message);
        onDone({ tone: 'error', title: 'Import did not finish', body: message });
      }
    };
    try {
      const enabledNow = settings.modules.enabled;
      const enabledNext = { ...enabledNow, ...(current.patch.modules?.enabled ?? {}) } as Record<
        ModuleId,
        boolean
      >;
      const ran = await runWithTurnOffCheck(modulesTurningOff(enabledNow, enabledNext), doApply);
      // A Module's own dialog takes over; it applies the import when the user goes ahead.
      if (!ran) setPlan(null);
    } finally {
      setBusy(false);
    }
  };

  const nothing = plan && plan.changes.length === 0;

  return (
    <>
      <SettingRow
        id="general-export"
        highlighted={highlightedId === 'general-export'}
        label="Export settings"
        sub="Saves every section's settings to a file, except Storage, Network and Workspace. The file holds no projects, keys or logins."
        control={
          <SinkButton
            kind="secondary"
            size="S"
            label="Export…"
            onClick={() =>
              void exportSettings().catch((err: unknown) =>
                onDone({
                  tone: 'error',
                  title: 'Could not export the settings',
                  body: err instanceof Error ? err.message : undefined,
                }),
              )
            }
          />
        }
      />
      <SettingRow
        id="general-import"
        highlighted={highlightedId === 'general-import'}
        label="Import settings"
        sub="Reads a settings file. Nothing changes until you confirm; only the settings in the file change."
        control={
          <>
            <SinkButton
              kind="secondary"
              size="S"
              label="Import…"
              onClick={() => fileRef.current?.click()}
            />
            <input
              ref={fileRef}
              type="file"
              accept="application/json,.json"
              data-sink-settings-file
              style={{ display: 'none' }}
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) void readFile(f);
              }}
            />
          </>
        }
      />

      <SinkDialog
        open={Boolean(readError)}
        kind="confirm"
        title="Can't import this file"
        body={readError ?? ''}
        hideCancel
        okLabel="OK"
        onCancel={() => setReadError(null)}
        onConfirm={() => setReadError(null)}
      />

      <SinkDialog
        open={Boolean(plan)}
        kind="confirm"
        width={580}
        title={nothing ? 'Nothing to import' : 'Import settings?'}
        body={
          nothing
            ? 'The settings in this file are the same as yours.'
            : `${plan?.changes.length ?? 0} ${plan?.changes.length === 1 ? 'setting changes' : 'settings change'}. Every other setting stays.`
        }
        warning={applyError ?? undefined}
        okLabel={nothing ? 'OK' : 'Import'}
        hideCancel={Boolean(nothing)}
        okDisabled={busy}
        onCancel={() => setPlan(null)}
        onConfirm={() => (nothing ? setPlan(null) : void apply())}
      >
        {plan && plan.changes.length ? (
          <SoftBox
            data-sink-import-changes
            gap={2}
            padding="6px 4px"
            box={{
              maxHeight: '46vh',
              background: 'var(--surface-4)',
              borderRadius: 'var(--radius-12)',
            }}
          >
            {plan.changes.map((c, i) => {
              const imported =
                c.section === 'Providers'
                  ? plan.providers.find((p) => p.provider.name === c.setting)
                  : undefined;
              return (
                <div
                  key={i}
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 2,
                    padding: '5px 8px',
                    fontSize: 13,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, minWidth: 0 }}>
                    <span style={{ color: 'var(--text-3)', flexShrink: 0 }}>{c.section} ·</span>
                    <span
                      style={{
                        color: 'var(--text-1)',
                        fontWeight: 600,
                        minWidth: 0,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {c.setting}
                    </span>
                    <span style={{ flex: 1 }} />
                    {c.old !== undefined ? (
                      <span
                        style={{
                          color: 'var(--text-3)',
                          fontVariantNumeric: 'tabular-nums',
                          wordBreak: 'break-all',
                        }}
                      >
                        {c.old}
                      </span>
                    ) : null}
                    {c.old !== undefined || c.next !== undefined ? (
                      <span style={{ color: 'var(--text-3)' }}>›</span>
                    ) : null}
                    {c.next !== undefined ? (
                      <span
                        style={{
                          color: 'var(--text-1)',
                          fontWeight: 600,
                          fontVariantNumeric: 'tabular-nums',
                          wordBreak: 'break-all',
                        }}
                      >
                        {c.next}
                      </span>
                    ) : null}
                  </div>
                  {c.note ? (
                    <div
                      style={{
                        fontSize: 12,
                        lineHeight: '17px',
                        color: c.tone === 'warn' ? 'var(--warning)' : 'var(--text-2)',
                      }}
                    >
                      {c.note}
                    </div>
                  ) : null}
                  {imported?.askKeepKey ? (
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        fontSize: 12,
                        color: 'var(--text-2)',
                      }}
                    >
                      <SinkToggle
                        checked={Boolean(keepKeys[imported.provider.name])}
                        onChange={(on) =>
                          setKeepKeys((k) => ({ ...k, [imported.provider.name]: on }))
                        }
                        label="Keep the key"
                      />
                      Keep the key
                    </div>
                  ) : null}
                </div>
              );
            })}
          </SoftBox>
        ) : null}
        {plan?.skipped.length ? (
          <div style={{ fontSize: 12, color: 'var(--text-3)', marginTop: 8 }}>
            Skipped, because this version of Sink doesn't know them: {plan.skipped.join(', ')}
          </div>
        ) : null}
      </SinkDialog>
    </>
  );
}
