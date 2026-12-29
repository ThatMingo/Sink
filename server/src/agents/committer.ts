// Who the commits made in the agents' box are from (GIT.md, "GitHub"): the GitHub account the user logged in with, so a
// first `git commit` works without setting Git up. It is only a fallback. Git reads three settings files and the last
// one wins: the machine's, the user's own (`~/.gitconfig`), the project's. Sink gives its programs a machine's file of
// its own (`GIT_CONFIG_SYSTEM`) that takes in the real one, so a name set anywhere by the user or an agent wins, and no
// settings file of theirs is touched.
import { getSinkGeneratedDir } from './paths.js';
import { runAgentProgramBytes } from './launch.js';
import { addSinkFile } from './sink-place.js';

export interface Committer {
  name: string;
  email: string;
}

let settingsFile: string | null = null;

/** What programs that may use Git get in their environment; nothing without a GitHub login. */
export function committerEnv(): Record<string, string> {
  return settingsFile ? { GIT_CONFIG_SYSTEM: settingsFile } : {};
}

/** From now on, programs that start commit as `who`; null: Git's own ways only. */
export async function setCommitter(dataDir: string, who: Committer | null): Promise<void> {
  if (!who) {
    settingsFile = null;
    return;
  }
  const text = `# Made by Sink from your GitHub login. A name in ~/.gitconfig or in the project wins over this one.
[include]
\tpath = ${quoted(await machineSettings())}
[user]
\tname = ${quoted(who.name)}
\temail = ${quoted(who.email)}
`;
  settingsFile = await addSinkFile(dataDir, getSinkGeneratedDir(dataDir), 'git-settings', '', text);
}

/** Where Git's settings for the whole machine are: Git says so itself since 2.41. */
async function machineSettings(): Promise<string> {
  const asked = await runAgentProgramBytes('git', ['var', 'GIT_CONFIG_SYSTEM'], {
    env: { PATH: process.env.PATH },
    timeout: 10_000,
  }).catch(() => null);
  const found = asked?.exitCode === 0 ? asked.stdout.toString('utf8').trim() : '';
  return found || '/etc/gitconfig';
}

/** A value in a Git settings file: one line, in quotes. */
function quoted(value: string): string {
  // eslint-disable-next-line no-control-regex -- control characters are what must not get into the file
  const line = value.replace(/[\x00-\x1f\x7f]+/g, ' ').trim();
  return `"${line.replace(/["\\]/g, '\\$&')}"`;
}
