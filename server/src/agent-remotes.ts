// The GitHub remotes agents may use with a GitHub login (GIT.md, "GitHub": agent remotes). The user makes a remote one in
// the Git Panel; nothing an agent does can. Each is bound to its repository: when the address changes outside the Git
// Panel, the entry no longer fits and counts for nothing.
import path from 'node:path';
import { readJsonKeepingDamaged } from './data-files.js';
import { writeFileAtomic } from './fs-utils.js';
import { githubRepository } from './github.js';

export interface AgentRemote {
  projectId: string;
  /** The remote's name in the project's repository, such as `origin`. */
  name: string;
  /** `owner/name` on GitHub, in small letters. */
  repository: string;
  /** Whose GitHub login agents get here: the Sink user who allowed it. */
  username: string;
}

interface RemoteAddresses {
  name: string;
  fetchUrl: string;
  pushUrl: string;
}

const isEntry = (value: unknown): value is AgentRemote =>
  typeof value === 'object' &&
  value !== null &&
  ['projectId', 'name', 'repository', 'username'].every(
    (key) => typeof (value as Record<string, unknown>)[key] === 'string',
  );

/** Whether agents may use this remote as it is now: both its addresses lead to the repository that was allowed. */
export function fits(entry: AgentRemote, remote: RemoteAddresses): boolean {
  return (
    entry.name === remote.name &&
    [remote.fetchUrl, remote.pushUrl].every((url) => githubRepository(url) === entry.repository)
  );
}

export class AgentRemotes {
  private readonly file: string;
  private entries: AgentRemote[];

  constructor(dataDir: string, onDamaged: (message: string) => void = () => undefined) {
    this.file = path.join(dataDir, 'agent-remotes.json');
    this.entries = readJsonKeepingDamaged<AgentRemote[]>(
      this.file,
      [],
      (value) => Array.isArray(value) && value.every(isEntry),
      onDamaged,
    );
  }

  /** All of one project, or of every project. */
  list(projectId?: string): AgentRemote[] {
    return this.entries.filter((e) => projectId === undefined || e.projectId === projectId);
  }

  find(projectId: string, name: string): AgentRemote | undefined {
    return this.entries.find((e) => e.projectId === projectId && e.name === name);
  }

  /** Lets agents use a remote. False when its address isn't a repository on GitHub: then there is nothing to allow. */
  allow(projectId: string, name: string, url: string, username: string): boolean {
    const repository = githubRepository(url);
    this.save([
      ...this.entries.filter((e) => e.projectId !== projectId || e.name !== name),
      ...(repository ? [{ projectId, name, repository, username }] : []),
    ]);
    return repository !== null;
  }

  remove(projectId: string, name?: string): void {
    this.save(
      this.entries.filter(
        (e) => e.projectId !== projectId || (name !== undefined && e.name !== name),
      ),
    );
  }

  private save(entries: AgentRemote[]): void {
    if (JSON.stringify(entries) === JSON.stringify(this.entries)) return;
    writeFileAtomic(this.file, JSON.stringify(entries, null, 2) + '\n', { mode: 0o600 });
    this.entries = entries;
  }
}
