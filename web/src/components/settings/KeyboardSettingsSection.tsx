import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  SHORTCUT_COMMANDS,
  isValidShortcut,
  reservedShortcutWarning,
  resolveShortcuts,
  shortcutConflict,
  shortcutFromEvent,
  type ShortcutCommand,
  type ShortcutCommandId,
  type SinkSettings,
  type UpdateSettingsRequest,
} from '@sink/shared';
import { SinkButton, SinkIconButton, SinkTooltip } from '../primitives';
import { SettingGroupHeader, SettingRow } from './SettingParts';
import { showShortcut } from '../../lib/shortcut-labels';

const MENUS: ShortcutCommand['menu'][] = ['Sink', 'Session', 'View', 'Code Editor'];

/**
 * Settings → Keyboard (APP-BASICS.md "Keyboard shortcuts"): every command that can have a shortcut, with where it
 * lives and its current shortcut. Change, add or remove a shortcut; one that another command uses is refused,
 * naming that command; one the browser or computer keeps shows a warning.
 */
export function KeyboardSettingsSection({
  settings,
  highlightedId,
  onUpdateSettings,
  onShowList,
}: {
  settings: SinkSettings;
  highlightedId?: string | null;
  onUpdateSettings: (patch: UpdateSettingsRequest) => Promise<SinkSettings>;
  onShowList: () => void;
}) {
  const overrides = settings.keyboard.shortcuts;
  const current = useMemo(() => resolveShortcuts(overrides), [overrides]);
  const [recording, setRecording] = useState<ShortcutCommandId | null>(null);
  const [notes, setNotes] = useState<
    Partial<Record<ShortcutCommandId, { tone: 'warn' | 'failed'; text: string }>>
  >({});

  const save = useCallback(
    (id: ShortcutCommandId, list: string[]) =>
      onUpdateSettings({ keyboard: { shortcuts: { ...overrides, [id]: list } } }),
    [onUpdateSettings, overrides],
  );

  useEffect(() => {
    if (!recording) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.code === 'Escape' && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) {
        setRecording(null);
        return;
      }
      const combo = shortcutFromEvent(e);
      if (!combo) return; // a modifier on its own: keep listening
      if (!isValidShortcut(combo)) {
        setNotes((n) => ({
          ...n,
          [recording]: {
            tone: 'failed',
            text: 'Add Ctrl, Alt or ⌘ to a letter or number, so typing still works.',
          },
        }));
        return;
      }
      const taken = shortcutConflict(combo, recording, current);
      if (taken) {
        setNotes((n) => ({
          ...n,
          [recording]: {
            tone: 'failed',
            text: `${showShortcut(combo)} is already used by ${taken.label}.`,
          },
        }));
        return;
      }
      const warn = reservedShortcutWarning(combo);
      setNotes((n) => ({ ...n, [recording]: warn ? { tone: 'warn', text: warn } : undefined }));
      const id = recording;
      setRecording(null);
      void save(id, [...current[id].filter((k) => k !== combo), combo]);
    };
    // Capture: Sink's own shortcuts must not act while a new one is typed.
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [recording, current, save]);

  return (
    <>
      <SettingRow
        id="keyboard-shortcuts"
        highlighted={highlightedId === 'keyboard-shortcuts'}
        label="Keyboard shortcuts"
        sub="Click Add, then press the new shortcut. Esc cancels. Code Editor shortcuts act while the Code Editor has keyboard focus."
        control={null}
      />
      {MENUS.map((menu) => (
        <div key={menu} style={{ display: 'contents' }}>
          <SettingGroupHeader title={menu} />
          {SHORTCUT_COMMANDS.filter((c) => c.menu === menu).map((c) => {
            const keys = current[c.id];
            const note = notes[c.id];
            const isRecording = recording === c.id;
            return (
              <div key={c.id} data-sink-shortcut={c.id} style={{ display: 'contents' }}>
                <SettingRow
                  label={c.label}
                  sub={note?.text}
                  inlineNote={isRecording ? 'Press the new shortcut…' : undefined}
                  inlineTone="muted"
                  control={
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6,
                        flexWrap: 'wrap',
                        justifyContent: 'flex-end',
                      }}
                    >
                      {keys.length === 0 ? (
                        <span style={{ fontSize: 13, color: 'var(--text-3)' }}>None</span>
                      ) : null}
                      {keys.map((k) => (
                        <span
                          key={k}
                          data-sink-keycap={k}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 2,
                            padding: '2px 4px 2px 8px',
                            borderRadius: 'var(--radius-6)',
                            background: 'var(--surface-4)',
                            fontSize: 12,
                            fontWeight: 600,
                            color: 'var(--text-1)',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {showShortcut(k)}
                          <SinkIconButton
                            icon="x"
                            size="S"
                            tone="quiet"
                            label={`Remove ${showShortcut(k)} from ${c.label}`}
                            onClick={() => {
                              setNotes((n) => ({ ...n, [c.id]: undefined }));
                              void save(
                                c.id,
                                keys.filter((x) => x !== k),
                              );
                            }}
                          />
                        </span>
                      ))}
                      <SinkTooltip
                        label={isRecording ? 'Press keys now, or Esc to cancel' : undefined}
                      >
                        <SinkButton
                          kind="secondary"
                          surface="panel"
                          size="S"
                          label={isRecording ? 'Cancel' : 'Add'}
                          onClick={() => setRecording(isRecording ? null : c.id)}
                        />
                      </SinkTooltip>
                    </div>
                  }
                />
              </div>
            );
          })}
        </div>
      ))}
      <SettingRow
        label="Keyboard Shortcuts"
        sub="The list of the current shortcuts."
        control={
          <SinkButton
            kind="secondary"
            surface="panel"
            size="S"
            label="Show shortcuts"
            onClick={onShowList}
          />
        }
      />
    </>
  );
}
