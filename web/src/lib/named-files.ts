// Which names in code style are files of the project, so that the Chat can make them links (CHAT.md, "Links").
// The server says; the answers are kept per project, and asked again when files may have changed.
import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { api } from '../state/api';
import { fsChangedTopic } from '../state/workspace-events';
import { parseLocalFileHref, projectFileHref, type ParsedLocalFileLink } from './code-editor-utils';

/** As many as the server takes at once (`NAMED_FILES_MAX`). */
const AT_ONCE = 200;
/** Names that show up together are asked together. */
const GATHER_MS = 50;
/** An agent that writes many files asks once, not for each. */
const CHANGED_MS = 1000;
const RETRY_MS = 5000;
const RETRY_MAX_MS = 60_000;

/** The file that a text in code style may name, with its line; null when it can't be a file's name. */
export function nameInCode(text: string): ParsedLocalFileLink | null {
  const name = text.trim();
  if (!name || name.length > 300 || /[\n<>|"*]/.test(name) || !/[\p{L}\p{N}]/u.test(name))
    return null;
  const full = name.startsWith('/');
  const parsed = parseLocalFileHref(name, '/');
  // A full path stays one: only the server knows where the project is.
  return parsed && full ? { ...parsed, path: `/${parsed.path}` } : parsed;
}

type Ask = (projectId: string, names: string[]) => Promise<Record<string, string>>;

class NamedFiles {
  /** The answers: a path, or null for a name that is no file. */
  private readonly answers = new Map<string, string | null>();
  /** Names on screen, and how many places show each. */
  private readonly shown = new Map<string, number>();
  private readonly waiting = new Set<string>();
  private readonly listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private due = 0;
  private asking = false;
  private retryMs = RETRY_MS;

  constructor(
    private readonly projectId: string,
    private readonly ask: Ask,
  ) {}

  pathOf(name: string): string | null {
    return this.answers.get(name) ?? null;
  }

  /** Keeps these names answered until the returned function is called. */
  show(names: string[], changed: () => void): () => void {
    this.listeners.add(changed);
    for (const name of names) {
      const places = this.shown.get(name) ?? 0;
      this.shown.set(name, places + 1);
      // An older answer shows meanwhile.
      if (places === 0) this.waiting.add(name);
    }
    if (this.waiting.size > 0) this.askIn(GATHER_MS);
    return () => {
      this.listeners.delete(changed);
      for (const name of names) {
        const places = (this.shown.get(name) ?? 1) - 1;
        if (places > 0) this.shown.set(name, places);
        else {
          this.shown.delete(name);
          this.waiting.delete(name);
        }
      }
    };
  }

  /** Files may have come or gone. */
  askAgain(): void {
    for (const name of this.shown.keys()) this.waiting.add(name);
    if (this.waiting.size > 0) this.askIn(CHANGED_MS);
  }

  /** One question at a time: names that come meanwhile go with the next one. */
  private askIn(ms: number): void {
    if (this.asking) return;
    const due = Date.now() + ms;
    if (this.timer !== null) {
      if (this.due <= due) return;
      clearTimeout(this.timer);
    }
    this.due = due;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.askNow();
    }, ms);
  }

  private async askNow(): Promise<void> {
    const names = [...this.waiting].slice(0, AT_ONCE);
    if (names.length === 0) return;
    for (const name of names) this.waiting.delete(name);
    this.asking = true;
    let next = GATHER_MS;
    try {
      const files = await this.ask(this.projectId, names);
      this.retryMs = RETRY_MS;
      let changed = false;
      for (const name of names) {
        const path = Object.hasOwn(files, name) ? files[name] : null;
        if (this.pathOf(name) !== path) changed = true;
        this.answers.set(name, path);
      }
      if (changed) for (const listener of [...this.listeners]) listener();
    } catch {
      // Sink or the agents' box is away: the names stay as they are, and are asked again later.
      for (const name of names) if (this.shown.has(name)) this.waiting.add(name);
      next = this.retryMs;
      this.retryMs = Math.min(this.retryMs * 2, RETRY_MAX_MS);
    }
    this.asking = false;
    if (this.waiting.size > 0) this.askIn(next);
  }
}

/** One set of answers per project, asked with `ask`. */
export function namedFilesFrom(ask: Ask): (projectId: string) => NamedFiles {
  const projects = new Map<string, NamedFiles>();
  return (projectId) => {
    let files = projects.get(projectId);
    if (!files) {
      files = new NamedFiles(projectId, ask);
      projects.set(projectId, files);
    }
    return files;
  };
}

const namedFilesOf = namedFilesFrom(
  async (projectId, names) => (await api.namedFiles(projectId, names)).files,
);

fsChangedTopic.subscribe(({ projectId }) => namedFilesOf(projectId).askAgain());

/** Looks again when a reply ends: the agent may have made the files it names. */
export function useNamedFilesAfterReply(projectId: string | undefined, working: boolean): void {
  useEffect(() => {
    if (!projectId || !working) return;
    return () => namedFilesOf(projectId).askAgain();
  }, [projectId, working]);
}

/** The links for these texts in code style, in their order: null where a text is no file of the project. */
export function useNamedFileHrefs(
  projectId: string | undefined,
  texts: string[],
): Array<string | null> {
  // The texts and the answers as one string each, so nothing is drawn again while they stay the same.
  const key = JSON.stringify(texts);
  const subscribe = useCallback(
    (changed: () => void) => {
      const names = (JSON.parse(key) as string[]).flatMap((text) => nameInCode(text)?.path ?? []);
      if (!projectId || names.length === 0) return () => undefined;
      return namedFilesOf(projectId).show([...new Set(names)], changed);
    },
    [projectId, key],
  );
  const read = () =>
    JSON.stringify(
      texts.map((text) => {
        const named = projectId ? nameInCode(text) : null;
        const path = named && projectId ? namedFilesOf(projectId).pathOf(named.path) : null;
        return named && path ? projectFileHref({ ...named, path }) : null;
      }),
    );
  const answers = useSyncExternalStore(subscribe, read, read);
  return JSON.parse(answers) as Array<string | null>;
}
