/**
 * Export settings and Import settings (SETTINGS.md "Export and import"). The settings file holds every section's
 * settings except Storage, with each Module's options; the providers without their keys, each with its Server Stats
 * rows; the
 * chosen theme names but no themes. It never holds projects, anything set for one project, keys or logins.
 */
import { BUILTIN_THEME_NAME, type SinkTheme } from './themes.js';
import { MAX_STATS_ROWS, cleanStatsRow, type StatsRow } from './inference.js';
import {
  cleanProviders,
  type Provider,
  type ProviderStats,
  type ProviderView,
} from './providers.js';
import { listHarnessIds, type UpdateSettingsRequest } from './types.js';
import { DEFAULT_SETTINGS, type SinkSettings } from './settings.js';
import type { ContainerId } from './layout.js';

export const SETTINGS_FILE_KIND = 'sink-settings';
export const SETTINGS_FILE_VERSION = 1;

/** The Layout section's settings, which Sink keeps in the layout. */
export interface LayoutSettingsPart {
  containers: Partial<
    Record<ContainerId, { enabled?: boolean; canHide?: boolean; autoHide?: boolean }>
  >;
  hideContainerToggleButtons?: boolean;
}

/** A provider in the settings file: as saved, without its id and its key. */
export type ExportedProvider = Omit<Provider, 'id'>;

/**
 * A provider as the settings file holds it. Where a key may go (Server Stats' Numbers key) is left out, like the keys:
 * a file never makes Sink send a key to one more place.
 */
export function exportedProvider(p: Provider): ExportedProvider {
  const { id: _id, ...rest } = p;
  const { stats, statsWhenOff, ...others } = rest;
  const off = statsWhenOff && withoutNumbersKey(statsWhenOff);
  return {
    ...others,
    ...(stats ? { stats: withoutNumbersKey(stats) } : {}),
    ...(off && Object.keys(off).length ? { statsWhenOff: off } : {}),
  };
}

function withoutNumbersKey(stats: ProviderStats): ProviderStats {
  const { numbersKey: _choice, ...rest } = stats;
  return rest;
}

export interface SettingsFile {
  kind: typeof SETTINGS_FILE_KIND;
  version: number;
  exportedAt: string;
  settings: Record<string, unknown>;
}

const CONTAINER_IDS: readonly ContainerId[] = ['sidebar', 'topBar', 'rightBar', 'bottomBar'];

/** Settings sections a patch can change, with the label Settings shows. */
const SECTION_LABELS: Record<string, string> = {
  harnesses: 'Harnesses',
  litellm: 'Models',
  providers: 'Providers',
  chat: 'Chat',
  notifications: 'Notifications',
  modules: 'Modules',
  general: 'General',
  appearance: 'Appearance',
  keyboard: 'Keyboard',
  serverStats: 'Server Stats',
  layout: 'Layout',
};

export function buildSettingsFile(
  settings: SinkSettings,
  layout: LayoutSettingsPart,
  now = new Date(),
): SettingsFile {
  const { added: _added, ...harnesses } = settings.harnesses;
  return {
    kind: SETTINGS_FILE_KIND,
    version: SETTINGS_FILE_VERSION,
    exportedAt: now.toISOString(),
    settings: {
      harnesses,
      litellm: settings.litellm,
      chat: settings.chat,
      notifications: settings.notifications,
      modules: settings.modules,
      general: settings.general,
      appearance: settings.appearance,
      keyboard: settings.keyboard,
      // Server Stats' rows go with their server (LOCAL-MODELS.md: rows belong to a server).
      providers: settings.providers.map((p) => {
        const rows = settings.serverStats.rows[p.id];
        return { ...exportedProvider(p), ...(rows?.length ? { statsRows: rows } : {}) };
      }),
      layout,
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------------------------------------------

export interface ImportChange {
  section: string;
  setting: string;
  old?: string;
  next?: string;
  note?: string;
  tone?: 'muted' | 'warn';
}

export interface ProviderImport {
  provider: ExportedProvider;
  /** The existing provider with the same name, which it replaces. */
  replacesId?: string;
  /** The existing provider has a key, and the address is different: the dialog asks whether to keep it. */
  askKeepKey: boolean;
  /** The existing provider keeps its key (same address). */
  keepsKey: boolean;
}

/**
 * Import settings as one request (review A re-check, finding 23): the server checks the settings and every provider
 * before it saves anything, and saves them together. `seen` is the replaced provider's address and key version when
 * the file was opened: a provider changed since then stops the import.
 */
/** A server's Server Stats rows from the file, by the provider's name (its id is this Sink's own). */
export interface StatsRowsImport {
  providerName: string;
  /** The server's whole row list after the import. */
  rows: StatsRow[];
}

export interface ImportSettingsRequest {
  patch: UpdateSettingsRequest;
  statsRows?: StatsRowsImport[];
  providers: Array<{
    provider: ExportedProvider;
    replacesId?: string;
    keepKey?: boolean;
    seen?: { address: string; keyVersion?: string };
  }>;
}

export interface ImportPlan {
  /** The settings change, applied the same way as a change by hand. */
  patch: UpdateSettingsRequest;
  layout: LayoutSettingsPart | null;
  providers: ProviderImport[];
  statsRows: StatsRowsImport[];
  changes: ImportChange[];
  /** Settings this version of Sink doesn't know, by name. */
  skipped: string[];
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  Boolean(v) && typeof v === 'object' && !Array.isArray(v);

const humanize = (key: string): string => {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[-_]/g, ' ')
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

const show = (v: unknown): string => {
  if (v === undefined) return '—';
  if (v === null) return 'None';
  if (typeof v === 'boolean') return v ? 'On' : 'Off';
  if (typeof v === 'string') return v || '(empty)';
  if (Array.isArray(v)) return v.length ? v.map(show).join(', ') : 'None';
  if (typeof v === 'number') return String(v);
  return JSON.stringify(v).slice(0, 60);
};

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Keeps the parts of a section that this version knows. Maps whose keys are names (harness colors, model limits,
 * shortcuts) keep every key; the server checks their values.
 */
function knownPart(
  file: Record<string, unknown>,
  shape: Record<string, unknown>,
  path: string,
  skipped: string[],
  openMaps: Set<string>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(file)) {
    const here = `${path}.${key}`;
    if (!(key in shape) && !openMaps.has(path)) {
      skipped.push(here);
      continue;
    }
    const inner = shape[key];
    if (isObj(inner) && isObj(value) && !openMaps.has(here) && !openMaps.has(path)) {
      out[key] = knownPart(value, inner, here, skipped, openMaps);
    } else {
      out[key] = value;
    }
  }
  return out;
}

/** Every leaf of a settings section by its path, with arrays as leaves. */
function leaves(value: unknown, path: string, out: Map<string, unknown>): Map<string, unknown> {
  if (isObj(value)) {
    for (const [k, v] of Object.entries(value)) leaves(v, path ? `${path}.${k}` : k, out);
  } else {
    out.set(path, value);
  }
  return out;
}

export interface PlanImportInput {
  text: string;
  settings: SinkSettings;
  layout: LayoutSettingsPart;
  themes: SinkTheme[];
  moduleLabels?: Record<string, string>;
  /** Settings → Providers as it is now, with whether each has a key. */
  providers?: ProviderView[];
}

/** Reads a settings file and works out what Import would change. Nothing changes until the user confirms. */
export function planImport({
  text,
  settings,
  layout,
  themes,
  moduleLabels = {},
  providers: currentProviders = [],
}: PlanImportInput): ImportPlan | { error: string } {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { error: 'This file is not a Sink settings file: it is not JSON.' };
  }
  if (!isObj(json) || json.kind !== SETTINGS_FILE_KIND || !isObj(json.settings)) {
    return { error: 'This file is not a Sink settings file.' };
  }
  const file = json.settings;
  const skipped: string[] = [];
  const changes: ImportChange[] = [];
  const patch: Record<string, unknown> = {};
  const openMaps = new Set([
    'harnesses.colors',
    'harnesses.asking.models',
    'harnesses.asking.permissionModes',
    'litellm.modelLimits',
    'keyboard.shortcuts',
  ]);
  const current = settings as unknown as Record<string, unknown>;
  const defaults = DEFAULT_SETTINGS as unknown as Record<string, unknown>;

  for (const [section, value] of Object.entries(file)) {
    if (section === 'providers' || section === 'serverStats' || section === 'layout') continue;
    if (section === 'inference') {
      // Files from before providers (going public, step 10) hold Server Stats servers: add them in Settings → Providers.
      skipped.push('inference (servers from an older Sink: add them in Settings → Providers)');
      continue;
    }
    if (!(section in defaults) || !isObj(value)) {
      skipped.push(section);
      continue;
    }
    const shape =
      section === 'harnesses'
        ? { ...(defaults.harnesses as Record<string, unknown>) }
        : (defaults[section] as Record<string, unknown>);
    if (section === 'harnesses') delete (shape as Record<string, unknown>).added;
    // Files from before 2026-12-28 carry the LiteLLM address: it is a provider's now, and never came with a file.
    if (section === 'litellm') delete value.baseUrl;
    const part = knownPart(value, shape, section, skipped, openMaps);
    if (section === 'harnesses') delete part.added;
    // Paths the dialog already explains, with a note of their own.
    const explained = new Set<string>();
    if (
      section === 'harnesses' &&
      typeof part.defaultHarness === 'string' &&
      !listHarnessIds(settings.harnesses.added).includes(part.defaultHarness as never)
    ) {
      changes.push({
        section: SECTION_LABELS.harnesses,
        setting: 'Default harness',
        note: `The harness "${part.defaultHarness}" isn't in Sink here, so the default harness stays as it is.`,
        tone: 'warn',
      });
      delete part.defaultHarness;
    }
    if (section === 'appearance') {
      for (const key of ['lightTheme', 'darkTheme'] as const) {
        const name = part[key];
        if (typeof name !== 'string' || name === BUILTIN_THEME_NAME) continue;
        const kind = key === 'lightTheme' ? 'light' : 'dark';
        if (!themes.some((t) => t.kind === kind && t.name.toLowerCase() === name.toLowerCase())) {
          part[key] = BUILTIN_THEME_NAME;
          explained.add(key);
          changes.push({
            section: SECTION_LABELS.appearance,
            setting: key === 'lightTheme' ? 'Light theme' : 'Dark theme',
            old: show((current.appearance as Record<string, unknown>)[key]),
            next: BUILTIN_THEME_NAME,
            note: `Sink doesn't have the theme "${name}", so the built-in theme is used. Load the theme in Settings → Appearance.`,
            tone: 'warn',
          });
        }
      }
    }
    const was = leaves(current[section], '', new Map());
    const now = leaves(part, '', new Map());
    let changed = false;
    for (const [path, next] of now) {
      const old = was.get(path);
      if (same(old, next)) continue;
      changed = true;
      if (explained.has(path)) continue;
      const parts = path.split('.');
      let setting = parts.map(humanize).join(' › ');
      if (section === 'modules' && parts[0] === 'enabled')
        setting = moduleLabels[parts[1]] ?? humanize(parts[1]);
      changes.push({
        section: SECTION_LABELS[section] ?? humanize(section),
        setting,
        old: show(old),
        next: show(next),
      });
    }
    if (changed) patch[section] = part;
  }

  // Server Stats rows in a file from before step 12 were by server type: they can't be told which server they are for.
  if (file.serverStats !== undefined)
    skipped.push(
      'serverStats (rows by server type, from an older Sink: add rows in Settings → Server Stats)',
    );

  // Providers (SETTINGS.md "Export and import"): added, never removed; the same name replaces the earlier one.
  const statsRows: StatsRowsImport[] = [];
  /**
   * A provider's Server Stats rows: added to its rows already there; a row with the same name replaces it, in its
   * place (SETTINGS.md "Export and import").
   */
  const planStatsRows = (raw: Record<string, unknown>, name: string, existingId?: string) => {
    if (raw.statsRows === undefined) return;
    if (!Array.isArray(raw.statsRows)) {
      skipped.push(`providers: ${name}'s Server Stats rows`);
      return;
    }
    const next = (existingId ? (settings.serverStats.rows[existingId] ?? []) : []).map((r) => ({
      ...r,
    }));
    let changed = false;
    for (const item of raw.statsRows) {
      const row = cleanStatsRow(item);
      if (!row) {
        skipped.push(`providers: a Server Stats row of ${name} Sink can't read`);
        continue;
      }
      const at = next.findIndex((r) => r.name.toLowerCase() === row.name.toLowerCase());
      if (at >= 0) {
        const merged = { ...row, id: next[at].id };
        // Compared the way both were read, so the order of fields doesn't count.
        if (same(merged, cleanStatsRow(next[at]) ?? next[at])) continue;
        next[at] = merged;
        changes.push({
          section: SECTION_LABELS.serverStats,
          setting: `${name} row "${row.name}"`,
          next: 'Replaced',
        });
      } else {
        if (next.some((r) => r.id === row.id)) row.id = `${row.id}-${Date.now().toString(36)}`;
        next.push(row);
        changes.push({
          section: SECTION_LABELS.serverStats,
          setting: `${name} row "${row.name}"`,
          next: 'Added',
        });
      }
      changed = true;
    }
    if (changed) statsRows.push({ providerName: name, rows: next.slice(0, MAX_STATS_ROWS) });
  };
  const providerImports: ProviderImport[] = [];
  const providerList = Array.isArray(file.providers) ? file.providers : null;
  if (file.providers !== undefined && !providerList) skipped.push('providers');
  const names = new Set<string>();
  for (const raw of providerList ?? []) {
    const read = isObj(raw) ? cleanProviders([{ ...raw, id: 'import' }])?.[0] : undefined;
    if (!read || names.has(read.name.toLowerCase())) {
      skipped.push("providers: a provider Sink can't read");
      continue;
    }
    names.add(read.name.toLowerCase());
    const provider = exportedProvider(read);
    const existing = currentProviders.find(
      (p) => p.name.toLowerCase() === provider.name.toLowerCase(),
    );
    planStatsRows(raw as Record<string, unknown>, provider.name, existing?.id);
    if (existing) {
      // Compared the way both were read, so the order of fields doesn't count.
      const now = cleanProviders([{ ...existing, id: 'import' }])?.[0];
      if (now && same(exportedProvider(now), provider)) continue;
      const sameAddress =
        existing.address.replace(/\/+$/, '') === provider.address.replace(/\/+$/, '');
      const askKeepKey = existing.hasKey && !sameAddress;
      providerImports.push({
        provider,
        replacesId: existing.id,
        askKeepKey,
        keepsKey: existing.hasKey && sameAddress,
      });
      changes.push({
        section: SECTION_LABELS.providers,
        setting: provider.name,
        ...(sameAddress ? { next: 'Replaced' } : { old: existing.address, next: provider.address }),
        note: askKeepKey
          ? 'The address is different. Keep the key Sink has for this provider?'
          : existing.hasKey
            ? 'Keeps its key.'
            : undefined,
      });
    } else {
      providerImports.push({ provider, askKeepKey: false, keepsKey: false });
      changes.push({
        section: SECTION_LABELS.providers,
        setting: provider.name,
        next: `Added (${provider.address})`,
        note: 'Its key is missing: the settings file holds no keys. Add it in Settings → Providers if the provider needs one.',
        tone: 'warn',
      });
    }
  }

  // Layout: the Containers' settings and the setting that hides all show/hide buttons.
  let layoutPart: LayoutSettingsPart | null = null;
  if (isObj(file.layout)) {
    const next: LayoutSettingsPart = { containers: {} };
    let changed = false;
    const fileContainers = isObj(file.layout.containers) ? file.layout.containers : {};
    for (const [id, cfg] of Object.entries(fileContainers)) {
      if (!CONTAINER_IDS.includes(id as ContainerId) || !isObj(cfg)) {
        skipped.push(`layout.containers.${id}`);
        continue;
      }
      const c: { enabled?: boolean; canHide?: boolean; autoHide?: boolean } = {};
      for (const key of ['enabled', 'canHide', 'autoHide'] as const) {
        if (cfg[key] === undefined) continue;
        if (typeof cfg[key] !== 'boolean') {
          skipped.push(`layout.containers.${id}.${key}`);
          continue;
        }
        const old = layout.containers[id as ContainerId]?.[key];
        if (old === cfg[key]) continue;
        c[key] = cfg[key] as boolean;
        changed = true;
        const label = {
          sidebar: 'Sidebar',
          topBar: 'Top Bar',
          rightBar: 'Right Bar',
          bottomBar: 'Bottom Bar',
        }[id as ContainerId];
        const what = { enabled: 'On', canHide: 'Show/hide', autoHide: 'Auto show/hide' }[key];
        changes.push({
          section: SECTION_LABELS.layout,
          setting: `${label} › ${what}`,
          old: show(old),
          next: show(cfg[key]),
        });
      }
      for (const key of Object.keys(cfg))
        if (!['enabled', 'canHide', 'autoHide'].includes(key))
          skipped.push(`layout.containers.${id}.${key}`);
      if (Object.keys(c).length) next.containers[id as ContainerId] = c;
    }
    const hide = file.layout.hideContainerToggleButtons;
    if (typeof hide === 'boolean' && hide !== layout.hideContainerToggleButtons) {
      next.hideContainerToggleButtons = hide;
      changed = true;
      changes.push({
        section: SECTION_LABELS.layout,
        setting: 'Hide container toggle buttons',
        old: show(layout.hideContainerToggleButtons),
        next: show(hide),
      });
    }
    for (const key of Object.keys(file.layout))
      if (!['containers', 'hideContainerToggleButtons'].includes(key))
        skipped.push(`layout.${key}`);
    if (changed) layoutPart = next;
  } else if (file.layout !== undefined) {
    skipped.push('layout');
  }

  return {
    patch: patch as UpdateSettingsRequest,
    layout: layoutPart,
    providers: providerImports,
    statsRows,
    changes,
    skipped,
  };
}
