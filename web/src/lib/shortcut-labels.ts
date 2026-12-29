import {
  formatShortcut,
  resolveShortcuts,
  type ShortcutCommandId,
  type SinkSettings,
} from '@sink/shared';

export const isMacLike = (): boolean =>
  typeof navigator !== 'undefined' &&
  /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/** A shortcut as it reads on this computer: "⌥⇧A" on a Mac, "Alt + Shift + A" elsewhere. */
export const showShortcut = (combo: string): string => formatShortcut(combo, isMacLike());

/** A command's first shortcut as it reads now, or '' when it has none (Settings → Keyboard can remove it). */
export function shortcutHint(
  settings: Pick<SinkSettings, 'keyboard'> | null | undefined,
  id: ShortcutCommandId,
): string {
  const first = resolveShortcuts(settings?.keyboard?.shortcuts)[id][0];
  return first ? showShortcut(first) : '';
}

/** "Settings (⌥,)", or just "Settings" when the command has no shortcut. */
export function labelWithShortcut(
  label: string,
  settings: Pick<SinkSettings, 'keyboard'> | null | undefined,
  id: ShortcutCommandId,
): string {
  const hint = shortcutHint(settings, id);
  return hint ? `${label} (${hint})` : label;
}
