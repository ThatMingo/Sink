/**
 * Keyboard shortcuts (APP-BASICS.md "Keyboard shortcuts"; SINK-WEB.md §7: web-safe defaults, still editable in
 * Settings → Keyboard). A shortcut is written as its modifiers and the key's position on the keyboard
 * (`KeyboardEvent.code`), because Option changes the letter a key types on a Mac: "Alt+Shift+KeyA".
 * "Mod" is ⌘ on a Mac and Ctrl elsewhere; Sink matches it with either.
 */

export type ShortcutCommandId =
  | 'settings'
  | 'new-session'
  | 'go-to-composer'
  | 'stop'
  | 'approve'
  | 'deny'
  | 'next-session'
  | 'previous-session'
  | 'toggle-sidebar'
  | 'toggle-right-bar'
  | 'toggle-bottom-bar'
  | 'edit-layout'
  | 'keyboard-shortcuts'
  | 'stop-all-work'
  | 'save'
  | 'save-all'
  | 'quick-open'
  | 'search-all'
  | 'find'
  | 'go-to-line'
  | 'comment-lines';

export interface ShortcutCommand {
  id: ShortcutCommandId;
  label: string;
  /** Where the command lives, in place of the macOS menu it would be in. */
  menu: 'Sink' | 'Session' | 'View' | 'Code Editor';
  /** The default shortcuts; empty for a command with no default shortcut. */
  defaults: string[];
  /** The Module whose commands do nothing while it is Off (MODULES.md). */
  moduleId?: 'code-editor';
}

export const SHORTCUT_COMMANDS: readonly ShortcutCommand[] = [
  { id: 'settings', label: 'Settings', menu: 'Sink', defaults: ['Alt+Comma'] },
  { id: 'keyboard-shortcuts', label: 'Keyboard Shortcuts', menu: 'Sink', defaults: [] },
  { id: 'stop-all-work', label: 'Stop all running work', menu: 'Sink', defaults: [] },
  { id: 'new-session', label: 'New Session', menu: 'Session', defaults: ['Alt+KeyN'] },
  { id: 'go-to-composer', label: 'Go to composer', menu: 'Session', defaults: ['Alt+KeyL'] },
  { id: 'stop', label: 'Stop', menu: 'Session', defaults: ['Escape', 'Ctrl+Shift+Period'] },
  { id: 'approve', label: 'Approve', menu: 'Session', defaults: ['Alt+Shift+KeyA'] },
  { id: 'deny', label: 'Deny', menu: 'Session', defaults: ['Alt+Shift+KeyD'] },
  { id: 'next-session', label: 'Next session', menu: 'Session', defaults: ['Alt+ArrowDown'] },
  { id: 'previous-session', label: 'Previous session', menu: 'Session', defaults: ['Alt+ArrowUp'] },
  { id: 'toggle-sidebar', label: 'Show/hide Sidebar', menu: 'View', defaults: ['Alt+Shift+KeyS'] },
  {
    id: 'toggle-right-bar',
    label: 'Show/hide Right Bar',
    menu: 'View',
    defaults: ['Alt+Shift+KeyR'],
  },
  {
    id: 'toggle-bottom-bar',
    label: 'Show/hide Bottom Bar',
    menu: 'View',
    defaults: ['Alt+Shift+KeyB'],
  },
  { id: 'edit-layout', label: 'Edit Layout', menu: 'View', defaults: ['Alt+Shift+KeyE'] },
  {
    id: 'save',
    label: 'Save',
    menu: 'Code Editor',
    defaults: ['Mod+KeyS'],
    moduleId: 'code-editor',
  },
  {
    id: 'save-all',
    label: 'Save All',
    menu: 'Code Editor',
    defaults: ['Mod+Alt+KeyS'],
    moduleId: 'code-editor',
  },
  {
    id: 'quick-open',
    label: 'Quick open',
    menu: 'Code Editor',
    defaults: ['Mod+KeyP'],
    moduleId: 'code-editor',
  },
  {
    id: 'search-all',
    label: 'Search in all files',
    menu: 'Code Editor',
    defaults: ['Mod+Shift+KeyF'],
    moduleId: 'code-editor',
  },
  {
    id: 'find',
    label: 'Find in the Chat or the open file',
    menu: 'View',
    defaults: ['Mod+KeyF'],
  },
  {
    id: 'go-to-line',
    label: 'Go to line',
    menu: 'Code Editor',
    defaults: ['Ctrl+KeyG'],
    moduleId: 'code-editor',
  },
  {
    id: 'comment-lines',
    label: 'Comment lines',
    menu: 'Code Editor',
    defaults: ['Mod+Slash'],
    moduleId: 'code-editor',
  },
];

const COMMAND_IDS = new Set<string>(SHORTCUT_COMMANDS.map((c) => c.id));
export const isShortcutCommandId = (id: string): id is ShortcutCommandId => COMMAND_IDS.has(id);

/** Settings → Keyboard keeps only the user's changes: a command's own list, or [] for "no shortcut". */
export type ShortcutOverrides = Partial<Record<ShortcutCommandId, string[]>>;

const MODIFIERS = ['Mod', 'Ctrl', 'Alt', 'Shift', 'Meta'] as const;
const KEY =
  /^(Key[A-Z]|Digit[0-9]|F([1-9]|1[0-2])|Arrow(Up|Down|Left|Right)|Escape|Enter|Space|Tab|Backspace|Delete|Home|End|PageUp|PageDown|Comma|Period|Slash|Backslash|Semicolon|Quote|BracketLeft|BracketRight|Minus|Equal|Backquote)$/;

/** A shortcut Sink can store: known modifiers in order, then one key. */
export function isValidShortcut(combo: string): boolean {
  const parts = combo.split('+');
  const key = parts.pop() ?? '';
  if (!KEY.test(key)) return false;
  let last = -1;
  for (const p of parts) {
    const at = MODIFIERS.indexOf(p as (typeof MODIFIERS)[number]);
    if (at <= last) return false;
    last = at;
  }
  if (parts.includes('Mod') && (parts.includes('Ctrl') || parts.includes('Meta'))) return false;
  // A plain letter or digit would stop typing.
  if (parts.length === 0 && /^(Key|Digit)/.test(key)) return false;
  if (parts.length === 1 && parts[0] === 'Shift' && /^(Key|Digit)/.test(key)) return false;
  return true;
}

/** The current shortcuts of every command: the defaults with the user's changes. */
export function resolveShortcuts(
  overrides: ShortcutOverrides | undefined,
): Record<ShortcutCommandId, string[]> {
  const out = {} as Record<ShortcutCommandId, string[]>;
  for (const c of SHORTCUT_COMMANDS) {
    const own = overrides?.[c.id];
    out[c.id] = Array.isArray(own) ? own.filter(isValidShortcut) : [...c.defaults];
  }
  return out;
}

/** Two shortcuts that the same key press would match ("Mod+KeyS" matches "Ctrl+KeyS" and "Meta+KeyS"). */
export function shortcutsOverlap(a: string, b: string): boolean {
  if (a === b) return true;
  const expand = (s: string) =>
    s.includes('Mod+') ? [s.replace('Mod+', 'Ctrl+'), s.replace('Mod+', 'Meta+')] : [s];
  const norm = (s: string) => {
    const parts = s.split('+');
    const key = parts.pop()!;
    return [
      ...parts.sort((x, y) => MODIFIERS.indexOf(x as never) - MODIFIERS.indexOf(y as never)),
      key,
    ].join('+');
  };
  return expand(a).some((x) => expand(b).some((y) => norm(x) === norm(y)));
}

/** The command that already uses a shortcut, apart from the given one (APP-BASICS.md: refused, naming it). */
export function shortcutConflict(
  combo: string,
  forCommand: ShortcutCommandId,
  current: Record<ShortcutCommandId, string[]>,
): ShortcutCommand | null {
  // Sink-wide shortcuts also act while the Code Editor has keyboard focus, so every command is checked.
  for (const c of SHORTCUT_COMMANDS) {
    if (c.id === forCommand) continue;
    if ((current[c.id] ?? []).some((k) => shortcutsOverlap(k, combo))) return c;
  }
  return null;
}

/** Shortcuts the browser or the computer keeps for itself; Sink may not get them (SINK-WEB.md §7). */
const RESERVED = [
  'Mod+KeyT',
  'Mod+KeyW',
  'Mod+KeyN',
  'Mod+KeyQ',
  'Mod+KeyL',
  'Mod+KeyR',
  'Mod+Shift+KeyT',
  'Mod+Shift+KeyN',
  'Mod+Shift+KeyW',
  'Mod+Tab',
  'Ctrl+Tab',
  'Ctrl+Shift+Tab',
  'Mod+KeyH',
  'Mod+KeyM',
  'Mod+Comma',
  'Mod+Space',
  'Mod+Digit1',
  'Mod+Digit2',
  'Mod+Digit3',
  'Mod+Digit4',
  'Mod+Digit5',
  'Mod+Digit6',
  'Mod+Digit7',
  'Mod+Digit8',
  'Mod+Digit9',
  'Alt+F4',
  'F5',
  'F11',
  'F12',
  'Mod+Shift+KeyI',
  'Mod+Shift+KeyJ',
  'Mod+Shift+KeyC',
  'Mod+Alt+KeyI',
];

/** A warning for a shortcut the browser or computer uses itself; null when Sink should get it. */
export function reservedShortcutWarning(combo: string): string | null {
  return RESERVED.some((r) => shortcutsOverlap(r, combo))
    ? 'The browser or your computer uses this shortcut itself, so it may never reach Sink.'
    : null;
}

const KEY_NAMES: Record<string, string> = {
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  BracketLeft: '[',
  BracketRight: ']',
  Minus: '−',
  Equal: '=',
  Backquote: '`',
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  Escape: 'Esc',
  Enter: 'Enter',
  Space: 'Space',
  Tab: 'Tab',
  Backspace: '⌫',
  Delete: 'Del',
};

/** How a shortcut reads, e.g. "Alt + Shift + A"; mac: "⌥⇧A". */
export function formatShortcut(combo: string, mac = false): string {
  const parts = combo.split('+');
  const key = parts.pop()!;
  const keyName = KEY_NAMES[key] ?? key.replace(/^Key|^Digit/, '');
  if (mac) {
    const sym: Record<string, string> = { Mod: '⌘', Meta: '⌘', Ctrl: '⌃', Alt: '⌥', Shift: '⇧' };
    const order = ['Ctrl', 'Alt', 'Shift', 'Mod', 'Meta'];
    return (
      parts
        .sort((a, b) => order.indexOf(a) - order.indexOf(b))
        .map((p) => sym[p])
        .join('') + keyName
    );
  }
  return [...parts.map((p) => (p === 'Mod' ? 'Ctrl' : p === 'Meta' ? 'Win' : p)), keyName].join(
    ' + ',
  );
}

/** The shortcut a key press makes, or null for a press of a modifier alone. */
export function shortcutFromEvent(e: {
  code: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
}): string | null {
  if (!KEY.test(e.code)) return null;
  const mods = [
    e.ctrlKey && 'Ctrl',
    e.altKey && 'Alt',
    e.shiftKey && 'Shift',
    e.metaKey && 'Meta',
  ].filter(Boolean);
  return [...mods, e.code].join('+');
}

/** Whether a key press matches one of a command's shortcuts. */
export function eventMatches(
  e: { code: string; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean },
  shortcuts: readonly string[],
): boolean {
  const pressed = shortcutFromEvent(e);
  return Boolean(pressed) && shortcuts.some((s) => shortcutsOverlap(s, pressed!));
}

/** The shortcut in CodeMirror's own spelling ("Mod-s"), for the Code Editor's key map. */
export function toCodeMirrorKey(combo: string): string {
  const parts = combo.split('+');
  const key = parts.pop()!;
  const cmKey: Record<string, string> = {
    Comma: ',',
    Period: '.',
    Slash: '/',
    Backslash: '\\',
    Semicolon: ';',
    Quote: "'",
    BracketLeft: '[',
    BracketRight: ']',
    Minus: '-',
    Equal: '=',
    Backquote: '`',
    Space: 'Space',
  };
  const name =
    cmKey[key] ??
    (key.startsWith('Key')
      ? key.slice(3).toLowerCase()
      : key.startsWith('Digit')
        ? key.slice(5)
        : key);
  return [...parts, name].join('-');
}

/** Keeps only known commands and shortcuts Sink can read; [] means the user removed every shortcut. */
export function cleanShortcutOverrides(raw: unknown): ShortcutOverrides {
  const out: ShortcutOverrides = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [id, list] of Object.entries(raw as Record<string, unknown>)) {
    if (!isShortcutCommandId(id) || !Array.isArray(list)) continue;
    out[id] = [
      ...new Set(list.filter((k): k is string => typeof k === 'string' && isValidShortcut(k))),
    ];
  }
  return out;
}
