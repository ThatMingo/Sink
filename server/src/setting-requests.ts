// `sink-settings` (SETTINGS.md "Agents asking for a change"): a program in the agents' box asks to change how Sink looks,
// and the owner answers (owner-questions.ts). Only what is on the list here can be asked for: nothing that decides what
// an agent may do, what it reaches, or what the owner is told. Every change needs the owner's Allow, there is no "always",
// and it can be undone. Nothing the box says is trusted: a value is read here, a theme goes through the same check as
// Load theme, and what the owner sees is made here.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import {
  BUILTIN_THEME_NAME,
  parseThemeFile,
  settingChangeTitle,
  themeContrastProblems,
  type Attachment,
  type SettingAsks,
  type SettingChange,
  type SettingUndo,
  type SinkSettings,
  type SinkTheme,
  type ThemeKind,
  type UpdateSettingsRequest,
} from '@sink/shared';
import {
  ANSWER_WAIT_MS,
  OwnerQuestions,
  type ChatMarks,
  type CommandAnswer,
} from './owner-questions.js';
import type { SessionManager } from './session-manager.js';

/** As Load theme in Settings (routes/settings.ts). */
export const MAX_THEME_CHARS = 256 * 1024;
/** How long Undo is offered. For a theme that is hard to read it stays until the owner closes it. */
const UNDO_MS = 60_000;

interface SettingRow {
  name: string;
  /** As in Settings. */
  label: string;
  where: string;
  /** What can be asked for, for the agent. */
  values: (themes: SinkTheme[]) => string;
  now: (settings: SinkSettings) => string;
  /** A value in the agent's words as Sink's own, or null when it isn't one. */
  read: (typed: string, themes: SinkTheme[]) => string | null;
  patch: (value: string) => UpdateSettingsRequest;
  /** How the owner reads a value. */
  show: (value: string) => string;
  notes?: (value: string, settings: SinkSettings, themes: SinkTheme[]) => string[];
}

const capital = (word: string) => `${word[0].toUpperCase()}${word.slice(1)}`;
const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

const PHONE = 'This is for computers. A phone has its own, in Settings on the phone.';

const textSize = (
  name: string,
  label: string,
  where: string,
  unit: 'px' | 'pt',
  now: (settings: SinkSettings) => number,
  patch: (size: number) => UpdateSettingsRequest,
  notes?: string[],
): SettingRow => ({
  name,
  label,
  where,
  values: () => '9 to 32',
  now: (settings) => String(now(settings)),
  read: (typed) => {
    const size = Number(/^(\d{1,2})\s*(?:px|pt)?$/i.exec(typed)?.[1]);
    return size >= 9 && size <= 32 ? String(size) : null;
  },
  patch: (value) => patch(Number(value)),
  show: (value) => `${value} ${unit}`,
  notes: () => notes ?? [],
});

const choice = (
  name: string,
  label: string,
  key: 'theme' | 'corners',
  values: readonly string[],
  notes: SettingRow['notes'],
): SettingRow => ({
  name,
  label,
  where: 'Settings → Appearance',
  values: () => values.join(', '),
  now: (settings) => settings.appearance[key],
  read: (typed) => values.find((v) => sameName(v, typed)) ?? null,
  patch: (value) => ({ appearance: { [key]: value } }),
  show: capital,
  notes,
});

const themeKey = (kind: ThemeKind) => (kind === 'light' ? 'lightTheme' : 'darkTheme');
const themeLabel = (kind: ThemeKind) => (kind === 'light' ? 'Light theme' : 'Dark theme');

/** When a theme shows, for one that isn't sure to show now. */
function showsWhen(kind: ThemeKind, settings: SinkSettings): string[] {
  const { theme } = settings.appearance;
  if (theme === kind) return [];
  if (theme === 'system') return [`It shows while the device is set to ${kind}.`];
  return [`Appearance is ${capital(theme)} now. This theme shows once it is ${capital(kind)}.`];
}

const themeChoice = (kind: ThemeKind): SettingRow => ({
  name: `${kind}-theme`,
  label: themeLabel(kind),
  where: 'Settings → Appearance',
  values: (themes) =>
    [BUILTIN_THEME_NAME, ...themes.filter((t) => t.kind === kind).map((t) => t.name)].join(', '),
  now: (settings) => settings.appearance[themeKey(kind)],
  read: (typed, themes) =>
    sameName(typed, BUILTIN_THEME_NAME)
      ? BUILTIN_THEME_NAME
      : (themes.find((t) => t.kind === kind && sameName(t.name, typed))?.name ?? null),
  patch: (value) => ({ appearance: { [themeKey(kind)]: value } }),
  show: (value) => value,
  notes: (_value, settings) => showsWhen(kind, settings),
});

/** Everything an agent can ask for, beside `load-theme`. */
export const ASKABLE_SETTINGS: readonly SettingRow[] = [
  textSize(
    'chat-text-size',
    'Text size in the Chat',
    'Settings → Chat',
    'px',
    (s) => s.chat.textSize,
    (size) => ({ chat: { textSize: size } }),
    [PHONE],
  ),
  textSize(
    'code-editor-text-size',
    'Text size in the Code Editor',
    'Settings → Modules',
    'pt',
    (s) => s.modules.codeEditor.textSize,
    (size) => ({ modules: { codeEditor: { textSize: size } } }) as UpdateSettingsRequest,
  ),
  textSize(
    'terminal-text-size',
    'Text size in the Terminal',
    'Settings → Modules',
    'pt',
    (s) => s.modules.terminal.textSize,
    (size) => ({ modules: { terminal: { textSize: size } } }) as UpdateSettingsRequest,
  ),
  textSize(
    'run-text-size',
    'Text size in Run',
    'Settings → Modules',
    'pt',
    (s) => s.modules.run.textSize,
    (size) => ({ modules: { run: { textSize: size } } }) as UpdateSettingsRequest,
  ),
  textSize(
    'test-text-size',
    'Text size in Test',
    'Settings → Modules',
    'pt',
    (s) => s.modules.test.textSize,
    (size) => ({ modules: { test: { textSize: size } } }) as UpdateSettingsRequest,
  ),
  choice('appearance', 'Appearance', 'theme', ['system', 'light', 'dark'], () => [PHONE]),
  choice(
    'corners',
    'Corners',
    'corners',
    ['rounded', 'soft', 'square'],
    (_value, settings, themes) =>
      themes
        .filter((t) => t.corners && settings.appearance[themeKey(t.kind)] === t.name)
        .map((t) => `The theme ${t.name} sets its own corners, so nothing changes while it shows.`),
  ),
  themeChoice('light'),
  themeChoice('dark'),
];

export const LOAD_THEME = 'load-theme';

/** What was asked for, checked. */
interface Asked {
  /** One open question for each. */
  key: string;
  /** What a Deny is remembered for: this value, not the setting. */
  deny: string;
  /** How to ask for it again. */
  command: string;
  where: string;
  change: SettingChange;
  /** What the agent should tell the owner after Allow, beside a warning. */
  after: string[];
  isSo: () => boolean;
  /** Makes the change, and gives the way back. */
  apply: () => () => void;
}

export interface SettingRequestsOptions {
  sm: SessionManager;
  marks: ChatMarks;
  /** Told every change of the questions from outside a chat, and of the Undo on offer. */
  onChange: (asks: SettingAsks) => void;
  waitMs?: number;
  undoMs?: number;
  now?: () => number;
}

/** Words for the agent instead of a question. */
class Refused extends Error {}

export class SettingRequests {
  private readonly asked: OwnerQuestions<Asked>;
  private readonly now: () => number;
  private offered: (SettingUndo & { isSo: () => boolean; back: () => void }) | null = null;
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly opts: SettingRequestsOptions) {
    this.now = opts.now ?? Date.now;
    this.asked = new OwnerQuestions({
      sm: opts.sm,
      marks: opts.marks,
      command: 'sink-settings',
      onOutside: () => this.tell(),
      now: this.now,
    });
  }

  private get store() {
    return this.opts.sm.store;
  }

  asks(): SettingAsks {
    // Changed by hand since: then there is nothing to take back.
    const undo = this.offered?.isSo() ? this.offered : null;
    return {
      questions: this.asked.outside().map(({ id, about }) => ({ id, change: about.change })),
      undo: undo && { id: undo.id, change: undo.change },
    };
  }

  private tell(): void {
    this.opts.onChange(this.asks());
  }

  /** The owner's answer to a question from outside a chat; null puts it away. False: it is answered already. */
  answer(id: string, allow: boolean | null): boolean {
    return allow === null ? this.asked.close(id) : this.asked.answer(id, allow);
  }

  /** Undo, or closing the offer. False: it is gone, or the setting was changed since. */
  undo(id: string, back: boolean): boolean {
    const offered = this.offered;
    if (offered?.id !== id) return false;
    const works = !back || offered.isSo();
    this.offer(null);
    if (back && works) offered.back();
    return works;
  }

  /** After any change of settings or themes: one made by hand since leaves nothing to take back. */
  settingsChanged(): void {
    if (this.offered && !this.offered.isSo()) this.offer(null);
  }

  private offer(offered: SettingRequests['offered']): void {
    clearTimeout(this.timer);
    this.offered = offered;
    if (offered && !offered.change.warning) {
      this.timer = setTimeout(() => this.offer(null), this.opts.undoMs ?? UNDO_MS);
      this.timer.unref();
    }
    this.tell();
  }

  /** Answers the command: without a name what can be asked for, else asks the owner and waits a while. */
  async ask(request: unknown, gone: AbortSignal): Promise<CommandAnswer> {
    const { name, value, theme, chat } = (request ?? {}) as Record<string, unknown>;
    if (name === undefined || name === null) return { code: 0, text: this.list() };
    let asked: Asked;
    try {
      asked = name === LOAD_THEME ? this.themeFile(value, theme, chat) : this.setting(name, value);
    } catch (err) {
      if (!(err instanceof Refused)) throw err;
      return { code: 1, text: err.message };
    }
    const { change, command, where } = asked;
    const done = (words: string): CommandAnswer => ({
      code: 0,
      text: [words, ...asked.after, change.warning].filter(Boolean).join(' '),
    });
    if (asked.isSo()) return done(`${change.setting} is ${change.to} already.`);
    const denied: CommandAnswer = {
      code: 1,
      text: `The owner said no to this change. Don't ask for it again now. They can make it themselves: ${where}.`,
    };

    let question = this.asked.get(asked.key);
    if (question && question.about.deny !== asked.deny) {
      // Another value for the same setting: only the newest question stands.
      this.asked.settle(question, 'withdrawn');
      question = undefined;
    }
    if (!question && this.asked.wasDenied(asked.deny)) return denied;
    question ??= this.asked.ask({
      key: asked.key,
      about: asked,
      deny: asked.deny,
      card: { title: settingChangeTitle(change), settingChange: change },
      mark: chat,
      allowed: () => this.change(asked),
    });
    const outcome = await this.asked.answerTo(question, this.opts.waitMs ?? ANSWER_WAIT_MS, gone);
    if (outcome === 'allowed')
      return done(`Done. ${change.setting}: ${change.to} (before: ${change.from}).`);
    if (outcome === 'denied') return denied;
    if (outcome === 'withdrawn')
      return { code: 1, text: 'The question was closed without an answer. Nothing was changed.' };
    if (outcome)
      return { code: 1, text: `The owner allowed it, but it didn't work: ${outcome.failed}` };
    return {
      code: 75,
      text: `The owner hasn't answered yet, and the question stays open. Go on with something else, and run "${command}" again later to see the answer.`,
    };
  }

  private change(asked: Asked): void {
    if (asked.isSo()) return;
    const back = asked.apply();
    this.offer({ id: crypto.randomUUID(), change: asked.change, isSo: asked.isSo, back });
  }

  private save(patch: UpdateSettingsRequest): void {
    const settings = this.store.updateSettings(patch);
    this.opts.sm.broadcast({ type: 'settings_updated', settings });
  }

  private list(): string {
    const settings = this.store.getSettings();
    const themes = this.store.listThemes();
    const rows = ASKABLE_SETTINGS.map(
      (s) => `  ${s.name}: ${s.now(settings)} (can be: ${s.values(themes)})`,
    );
    return `What you can ask the owner to change in Sink, and what it is now:
${rows.join('\n')}
  ${LOAD_THEME}: a theme file, in the project or attached to this chat

Ask with "sink-settings <name> <value>" or "sink-settings ${LOAD_THEME} <file>". Everything else in Sink only the owner changes, in Settings.`;
  }

  private setting(name: unknown, value: unknown): Asked {
    const row = ASKABLE_SETTINGS.find((s) => s.name === name);
    if (!row)
      throw new Refused(
        `You can't ask for that. You can ask for: ${[...ASKABLE_SETTINGS.map((s) => s.name), LOAD_THEME].join(', ')}. Everything else in Sink only the owner changes, in Settings.`,
      );
    const themes = this.store.listThemes();
    const typed = typeof value === 'string' ? value.trim() : '';
    const to = row.read(typed, themes);
    if (to === null) throw new Refused(`${row.name} can be: ${row.values(themes)}.`);
    const settings = this.store.getSettings();
    const now = () => row.now(this.store.getSettings());
    const notes = row.notes?.(to, settings, themes) ?? [];
    const chosen = themes.find((t) => row.name === `${t.kind}-theme` && t.name === to);
    return {
      key: row.name,
      deny: `${row.name} ${to}`,
      command: `sink-settings ${row.name} ${to}`,
      where: row.where,
      change: {
        setting: row.label,
        from: row.show(now()),
        to: row.show(to),
        notes,
        ...lowContrast(chosen),
      },
      after: notes,
      isSo: () => now() === to,
      apply: () => {
        // Removed since it was asked for.
        if (row.read(to, this.store.listThemes()) === null)
          throw new Error(`${row.show(to)} isn't there any more.`);
        const before = now();
        this.save(row.patch(to));
        return () => this.save(row.patch(before));
      },
    };
  }

  private themeFile(value: unknown, sent: unknown, chat: unknown): Asked {
    const file = typeof value === 'string' ? value.trim() : '';
    if (!file) throw new Refused(`Say which file: sink-settings ${LOAD_THEME} <file>`);
    const text = typeof sent === 'string' ? sent : this.attached(file, chat);
    if (text.length > MAX_THEME_CHARS)
      throw new Refused('This is no theme file: a theme has at most 256 KB.');
    const parsed = parseThemeFile(text);
    if ('error' in parsed)
      throw new Refused(`${parsed.error} Sink's help page themes.md explains the format.`);
    const { theme } = parsed;
    // The owner reads the name on the card.
    if (/\p{C}/u.test(theme.name))
      throw new Refused('The name of the theme has signs in it that can not be seen.');

    const loaded = () => this.store.listThemes().find((t) => sameName(t.name, theme.name));
    const key = themeKey(theme.kind);
    const settings = this.store.getSettings();
    const replaces = loaded();
    const after = showsWhen(theme.kind, settings);
    return {
      key: LOAD_THEME,
      deny: `${LOAD_THEME} ${JSON.stringify(theme)}`,
      command: `sink-settings ${LOAD_THEME} ${file}`,
      where: 'Settings → Appearance → Load theme',
      change: {
        setting: themeLabel(theme.kind),
        from: settings.appearance[key],
        to: theme.name,
        notes: [
          replaces && !isDeepStrictEqual(replaces, theme)
            ? 'A theme with this name is loaded already. The new one replaces it.'
            : 'This loads the theme into Sink and uses it.',
          ...after,
        ],
        ...lowContrast(theme),
      },
      after,
      isSo: () =>
        this.store.getSettings().appearance[key] === theme.name &&
        isDeepStrictEqual(loaded(), theme),
      apply: () => {
        const { lightTheme, darkTheme } = this.store.getSettings().appearance;
        const earlier = loaded();
        this.store.saveTheme(theme);
        this.tellThemes();
        this.save({ appearance: { [key]: theme.name } });
        return () => {
          if (earlier) this.store.saveTheme(earlier);
          else this.store.removeTheme(theme.name);
          this.tellThemes();
          this.save({ appearance: { lightTheme, darkTheme } });
        };
      },
    };
  }

  private tellThemes(): void {
    this.opts.sm.broadcast({ type: 'themes_updated', themes: this.store.listThemes() });
  }

  /**
   * A file the owner attached to this chat, by its name: some harnesses give their model only the words in it, and one
   * that wrote them down again could make mistakes. The newest one of that name.
   */
  private attached(file: string, chat: unknown): string {
    const sessionId = this.opts.marks.sessionOf(chat);
    const name = file.split('/').at(-1)!;
    const found = sessionId
      ? this.attachmentsOf(sessionId).findLast((a) => sameName(a.name, name))
      : undefined;
    const stored = found && this.store.getAttachment(found.id);
    if (!stored)
      throw new Refused(
        `There is no file "${file}" here, and none of that name is attached to this chat.`,
      );
    if (stored.meta.sizeBytes > MAX_THEME_CHARS)
      throw new Refused('This is no theme file: a theme has at most 256 KB.');
    return fs.readFileSync(stored.filePath, 'utf8');
  }

  private attachmentsOf(sessionId: string): Attachment[] {
    const saved = this.store.getSessionTurns(sessionId);
    const running = this.opts.sm.activeTurns.get(sessionId)?.turn;
    const turns = running ? [...saved.filter((t) => t.id !== running.id), running] : saved;
    return turns.flatMap((t) => [
      ...t.userMessage.attachments,
      ...t.workItems.flatMap((w) => (w.type === 'steer' ? (w.attachments ?? []) : [])),
    ]);
  }
}

function lowContrast(theme: SinkTheme | undefined): Pick<SettingChange, 'warning'> {
  return theme && themeContrastProblems(theme).length
    ? { warning: 'Low contrast: text may be hard to read in this theme.' }
    : {};
}
