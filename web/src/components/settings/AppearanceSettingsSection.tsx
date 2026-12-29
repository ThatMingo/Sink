import { useRef, useState } from 'react';
import {
  BUILTIN_THEME_NAME,
  themeContrastProblems,
  type CornerStyleSetting,
  type SinkSettings,
  type SinkTheme,
  type ThemeKind,
  type ThemeSetting,
  type UpdateSettingsRequest,
} from '@sink/shared';
import { api } from '../../state/api';
import { useSink } from '../../state/store';
import { missingThemeFonts } from '../../lib/loaded-theme';
import {
  SinkButton,
  SinkDialog,
  SinkPill,
  SinkPopup,
  SinkTabs,
  type SinkPopupEntry,
} from '../primitives';
import { SettingGroupHeader, SettingRow } from './SettingParts';
import { saveSetting } from '../../lib/save-setting';

export const APPEARANCE_SEARCH_ITEMS = [
  {
    id: 'appearance-theme',
    section: 'appearance' as const,
    label: 'Appearance (System / Light / Dark)',
    keywords: 'dark light mode system theme',
  },
  {
    id: 'appearance-light-theme',
    section: 'appearance' as const,
    label: 'Light theme',
    keywords: 'theme colors light',
  },
  {
    id: 'appearance-dark-theme',
    section: 'appearance' as const,
    label: 'Dark theme',
    keywords: 'theme colors dark',
  },
  {
    id: 'appearance-corners',
    section: 'appearance' as const,
    label: 'Corners (Rounded / Soft / Square)',
    keywords: 'radius border corner style',
  },
  {
    id: 'appearance-load-theme',
    section: 'appearance' as const,
    label: 'Load theme',
    keywords: 'theme file import colors fonts',
  },
];

/** What a theme's row says about it: its kind, missing fonts and weak contrast (APP-BASICS.md "Themes"). */
function themeNotes(theme: SinkTheme): { warn: string | null; sub: string } {
  const missing = missingThemeFonts(theme);
  const contrast = themeContrastProblems(theme);
  const parts: string[] = [theme.kind === 'light' ? 'Light theme' : 'Dark theme'];
  if (theme.corners)
    parts.push(`${theme.corners[0].toUpperCase()}${theme.corners.slice(1)} corners`);
  if (missing.length)
    parts.push(
      `${missing.join(' and ')} ${missing.length === 1 ? 'isn’t' : 'aren’t'} installed, so Sink’s own font shows in its place`,
    );
  const warn = contrast.length
    ? `Text may be hard to read: less than 4.5:1 contrast (${contrast.slice(0, 2).join(', ')}${contrast.length > 2 ? ', …' : ''})`
    : null;
  return { warn, sub: parts.join(' · ') };
}

/**
 * Settings → Appearance (APP-BASICS.md "Appearance" and "Themes"): Appearance, Light theme, Dark theme,
 * Load theme and the loaded themes. Corners stays as the corner style for themes that set none.
 */
export function AppearanceSettingsSection({
  settings,
  highlightedId,
  onUpdateSettings,
}: {
  settings: SinkSettings;
  highlightedId?: string | null;
  onUpdateSettings: (patch: UpdateSettingsRequest) => Promise<SinkSettings>;
}) {
  const sink = useSink();
  const fileRef = useRef<HTMLInputElement>(null);
  const [openPicker, setOpenPicker] = useState<ThemeKind | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const themes = sink.themes;

  const picker = (kind: ThemeKind) => {
    const key = kind === 'light' ? 'lightTheme' : 'darkTheme';
    const chosenName = settings.appearance[key];
    const ofKind = themes.filter((t) => t.kind === kind);
    const chosen = ofKind.find((t) => t.name === chosenName) ?? null;
    const notes = chosen ? themeNotes(chosen) : null;
    const items: SinkPopupEntry[] = [
      { id: BUILTIN_THEME_NAME, label: BUILTIN_THEME_NAME, second: 'Built in', chosen: !chosen },
      ...ofKind.map((t) => ({ id: t.name, label: t.name, chosen: chosen?.name === t.name })),
    ].map((item) => ({
      ...item,
      onClick: () => {
        setOpenPicker(null);
        saveSetting(onUpdateSettings, { appearance: { [key]: item.id } });
      },
    }));
    return (
      <SettingRow
        id={`appearance-${kind}-theme`}
        highlighted={highlightedId === `appearance-${kind}-theme`}
        label={kind === 'light' ? 'Light theme' : 'Dark theme'}
        sub={notes?.warn ? notes.warn : `Used while the appearance is ${kind}.`}
        inlineNote={notes?.warn ? 'Low contrast' : undefined}
        inlineTone="warn"
        control={
          <div style={{ position: 'relative', minWidth: 0 }}>
            <SinkPill
              kind="picker"
              fit
              label={chosen?.name ?? BUILTIN_THEME_NAME}
              open={openPicker === kind}
              onClick={() => setOpenPicker(openPicker === kind ? null : kind)}
            />
            {openPicker === kind ? (
              <div style={{ position: 'absolute', top: 36, right: 0, zIndex: 250 }}>
                <SinkPopup
                  width={220}
                  ariaLabel={kind === 'light' ? 'Light theme' : 'Dark theme'}
                  onClose={() => setOpenPicker(null)}
                  items={items}
                />
              </div>
            ) : null}
          </div>
        }
      />
    );
  };

  const loadFile = async (file: File) => {
    setBusy(true);
    try {
      const text = await file.text();
      const res = await api.loadTheme(text);
      sink.pushToast({
        tone: 'success',
        title: res.replaced
          ? `Replaced the theme ${res.theme.name}`
          : `Loaded the theme ${res.theme.name}`,
        body: `It shows in ${res.theme.kind === 'light' ? 'Light theme' : 'Dark theme'}.`,
      });
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : 'Sink could not read the theme file.');
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  return (
    <>
      <SettingRow
        id="appearance-theme"
        highlighted={highlightedId === 'appearance-theme'}
        label="Appearance"
        sub="System follows this device’s light or dark appearance."
        control={
          <SinkTabs
            kind="view"
            surface="panel"
            ariaLabel="Appearance"
            items={(['system', 'light', 'dark'] as const).map((id) => ({
              id,
              label: id === 'system' ? 'System' : id === 'light' ? 'Light' : 'Dark',
              text: id === 'system' ? 'System' : id === 'light' ? 'Light' : 'Dark',
              selected: settings.appearance.theme === id,
            }))}
            onSelect={(id) =>
              saveSetting(onUpdateSettings, { appearance: { theme: id as ThemeSetting } })
            }
          />
        }
      />
      {picker('light')}
      {picker('dark')}
      <SettingRow
        id="appearance-corners"
        highlighted={highlightedId === 'appearance-corners'}
        label="Corners"
        sub={
          sink.activeTheme?.corners
            ? `The theme ${sink.activeTheme.name} sets its own corners.`
            : 'Used when the theme sets no corner style.'
        }
        control={
          <SinkTabs
            kind="view"
            surface="panel"
            ariaLabel="Corner style"
            items={(['rounded', 'soft', 'square'] as const).map((id) => ({
              id,
              label: id[0].toUpperCase() + id.slice(1),
              text: id[0].toUpperCase() + id.slice(1),
              selected: settings.appearance.corners === id,
            }))}
            onSelect={(id) =>
              saveSetting(onUpdateSettings, { appearance: { corners: id as CornerStyleSetting } })
            }
          />
        }
      />
      <SettingRow
        id="appearance-load-theme"
        highlighted={highlightedId === 'appearance-load-theme'}
        label="Load theme"
        sub="Adds a theme from a theme file: its name, light or dark, a value for every color role, and optionally fonts and corners."
        control={
          <>
            <input
              ref={fileRef}
              type="file"
              accept=".json,application/json"
              data-sink-theme-file
              style={{ display: 'none' }}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void loadFile(f);
              }}
            />
            <SinkButton
              kind="secondary"
              surface="panel"
              size="S"
              label={busy ? 'Loading…' : 'Load theme…'}
              disabled={busy}
              onClick={() => fileRef.current?.click()}
            />
          </>
        }
      />
      {themes.length > 0 ? <SettingGroupHeader title="Loaded themes" /> : null}
      {themes.map((t) => {
        const notes = themeNotes(t);
        return (
          <div key={t.name} data-sink-loaded-theme={t.name} style={{ display: 'contents' }}>
            <SettingRow
              label={t.name}
              sub={notes.warn ? `${notes.sub} · ${notes.warn}` : notes.sub}
              inlineNote={notes.warn ? 'Low contrast' : undefined}
              inlineTone="warn"
              control={
                <SinkButton
                  kind="secondary"
                  surface="panel"
                  size="S"
                  label="Remove"
                  onClick={() => {
                    void api.removeTheme(t.name).catch((e) =>
                      sink.pushToast({
                        tone: 'error',
                        title: `Could not remove ${t.name}`,
                        body: e instanceof Error ? e.message : undefined,
                      }),
                    );
                  }}
                />
              }
            />
          </div>
        );
      })}
      <SinkDialog
        open={Boolean(loadError)}
        kind="confirm"
        title="Sink can't load this theme"
        body={loadError ?? ''}
        okLabel="OK"
        hideCancel
        onCancel={() => setLoadError(null)}
        onConfirm={() => setLoadError(null)}
      />
    </>
  );
}
