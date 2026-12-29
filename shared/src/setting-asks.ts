/**
 * What an agent may ask the owner to change in Sink itself, with `sink-settings` (server/src/setting-requests.ts,
 * SETTINGS.md "Agents asking for a change"): only how Sink looks. Sink writes these words, never the agent.
 */

/** One change, as the owner reads it before Allow, and beside Undo afterwards. */
export interface SettingChange {
  /** The setting's name, such as "Dark theme". */
  setting: string;
  from: string;
  to: string;
  /** What else to know, such as that a theme only shows while Sink is dark. */
  notes?: string[];
  /** Why the owner may regret it, such as weak contrast. */
  warning?: string;
}

/** What an approval is about when Sink itself asks, because an agent ran one of Sink's own commands. */
export interface AskedThroughSink {
  /** The Debian package `sink-install` asks for; the card links to Debian's own page about it. */
  systemPackage?: string;
  /** The change `sink-settings` asks for. */
  settingChange?: SettingChange;
}

/** A question from outside any chat. One from a chat is an approval in that chat. */
export interface SettingQuestion {
  id: string;
  change: SettingChange;
}

/** The last change an agent asked for, while it can be taken back with one press. */
export interface SettingUndo {
  id: string;
  change: SettingChange;
}

export interface SettingAsks {
  questions: SettingQuestion[];
  undo: SettingUndo | null;
}

export type SettingAsksEvent = { type: 'setting_asks_updated' } & SettingAsks;

export const settingChangeTitle = (change: SettingChange) => `Change Sink: ${change.setting}`;
export const settingChangeWords = ({ from, to }: SettingChange) => `${from} → ${to}`;
