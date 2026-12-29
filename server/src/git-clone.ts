import crypto from 'node:crypto';
import path from 'node:path';
import type { Project } from '@sink/shared';
import { buildGitEnv } from './agents/env.js';
import { launchAgentProgram } from './agents/launch.js';
import { hasEmbeddedCredentials } from './git-panel.js';
import { githubGitRemotes, withGitHubTransport } from './github-git.js';
import { StoreError, type SinkStore } from './store.js';
import { isWorkspaceCallError } from './workspace/errors.js';
import { workspaceHost } from './workspace/host.js';

/** Only addresses that lead to another computer: Git also takes local folders and commands (`ext::`) here. */
const CLONE_ADDRESS = /^(?:(?:https?|ssh|git):\/\/[^\s/]+\/\S+|[\w.-]+@[\w.-]+:[^\s/]\S*)$/i;

/** How much of Git's last output is kept, to say why it failed. */
const KEPT_OUTPUT = 16 * 1024;

export interface CloneRequest {
  url: string;
  /** The new folder's name in the projects folder. */
  name: string;
  /** Sink's GitHub login for an address on GitHub; null without one. */
  githubToken: () => Promise<string | null>;
  /** The user pressed Cancel, or their page is gone. */
  signal: AbortSignal;
  /** Git's own words on how far it is ("Receiving objects: 45%"). */
  onProgress: (text: string) => void;
}

/**
 * Clones a repository into a new folder in the projects folder and links it as a project (GIT.md "Clone").
 *
 * Git works in a hidden folder of Sink's own next to it, which gets its real name only when everything is there. So a
 * failed or cancelled clone leaves nothing behind, and Sink never deletes a folder it can't know it made.
 */
export async function cloneRepository(store: SinkStore, req: CloneRequest): Promise<Project> {
  const url = req.url.trim();
  const name = req.name.trim();
  if (hasEmbeddedCredentials(url))
    throw new StoreError('The address cannot contain a password, token, or key.', 400);
  if (!CLONE_ADDRESS.test(url))
    throw new StoreError(
      'Enter the address of a repository, such as https://github.com/user/repo.git.',
      400,
    );
  if (!name || name.startsWith('.') || /[/\\\0]/.test(name))
    throw new StoreError('Use a simple folder name without slashes or a dot at the start.', 400);

  const root = await store.resolveInsideProjectsDir();
  const target = path.join(root, name);
  const taken = () => new StoreError(`A folder named "${name}" already exists here`, 409);
  const { client } = await workspaceHost();
  const there = await client.stat(target).catch((err: unknown) => {
    if (isWorkspaceCallError(err) && err.kind === 'not_found') return null;
    throw err;
  });
  if (there) throw taken();

  const remotes = githubGitRemotes([url]);
  const token = remotes.length ? await req.githubToken() : null;
  const making = path.join(root, '.sink-clone-' + crypto.randomBytes(8).toString('hex'));
  const run = (env?: Record<string, string>) => runClone(root, url, making, env, req);
  try {
    await (token ? withGitHubTransport(remotes, token, run) : run());
    if (req.signal.aborted) throw cancelled();
    await client.rename({ from: making, to: target, within: root }).catch((err: unknown) => {
      if (isWorkspaceCallError(err) && err.kind === 'already_exists') throw taken();
      throw err;
    });
  } catch (err) {
    // Git tidies up after itself, unless it was ended by force. Not there any more is what we want.
    await client.delete({ path: making, recursive: true, within: root }).catch(() => undefined);
    if (err instanceof CloneFailed)
      throw new StoreError(
        explainCloneFailure(err.output, url, remotes.length > 0, token !== null),
        400,
      );
    throw err;
  }
  return (await store.openExistingProject(target)).project;
}

class CloneFailed extends Error {
  constructor(readonly output: string) {
    super('git clone failed');
  }
}

const cancelled = () => new StoreError('Clone cancelled.', 499);

async function runClone(
  cwd: string,
  url: string,
  folder: string,
  env: Record<string, string> | undefined,
  { signal, onProgress }: CloneRequest,
): Promise<void> {
  if (signal.aborted) throw cancelled();
  // No time limit, big repositories take long: only a connection that stands still for a minute ends it.
  const settings = ['http.lowSpeedLimit=1', 'http.lowSpeedTime=60', 'core.hooksPath=/dev/null'];
  const child = launchAgentProgram(
    'git',
    [...settings.flatMap((s) => ['-c', s]), 'clone', '--progress', '--', url, folder],
    { cwd, env: buildGitEnv(env), stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let output = '';
  child.stdout.resume();
  child.stderr.setEncoding('utf8').on('data', (data: string) => {
    output = (output + data).slice(-KEPT_OUTPUT);
    // Git writes its progress over the same line, with a carriage return.
    const line = output.split(/[\r\n]+/).findLast((l) => /^[A-Z][\w ]+: +\d+%/.test(l));
    if (line) onProgress(line.replace(/%.*/s, '%').replace(/: +/, ': '));
  });
  let stopping: Promise<unknown> | null = null;
  const stop = () => {
    stopping ??= child.stopAll(3_000);
  };
  signal.addEventListener('abort', stop, { once: true });
  try {
    const code = await new Promise<number | null>((resolve, reject) => {
      child.once('error', reject);
      child.once('close', resolve);
    });
    await stopping;
    if (signal.aborted) throw cancelled();
    if (code !== 0) throw new CloneFailed(child.lostReason ?? output);
  } finally {
    signal.removeEventListener('abort', stop);
  }
}

/** Git's own message, with the address the user typed instead of Sink's short-lived one, and what to do about it. */
export function explainCloneFailure(
  output: string,
  url: string,
  onGitHub: boolean,
  loggedIn: boolean,
): string {
  const said = output
    .split(/[\r\n]+/)
    .filter((line) => /^(?:fatal|error|remote|ssh|git@.*):/i.test(line))
    .join('\n');
  // With the login, Git only ever knew Sink's own short-lived address (github-git.ts).
  const message =
    (loggedIn
      ? said
          .replace(/http:\/\/[^\s/']+\/[\w-]{32}\/\d+\/?/g, url)
          .replace(/http:\/\/[^\s/']+(?=')/g, 'https://github.com')
      : said
    ).trim() || 'Clone failed.';
  const unseen = /not found|could not read Username|Authentication failed|Permission denied/i;
  if (!onGitHub || !unseen.test(message)) return message;
  return loggedIn
    ? `${message}\nCheck the address, and on GitHub that your Sink app may use this repository.`
    : `${message}\nFor a private repository, log in to GitHub in Settings → General first.`;
}
