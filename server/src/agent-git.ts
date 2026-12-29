// Git for agents (GIT.md, "GitHub"): a small server in Core, where the agents can reach it, that stands between their Git
// and github.com. It adds the GitHub login for the project's agent remotes and for nothing else, so the login itself
// never gets into the agents' box. Claude Code on the web works the same way.
//
// A chat's program gets it through Git's own settings in its environment (`GIT_CONFIG_COUNT`), so no settings file is
// touched: every github.com address, also an SSH one, leads here, and a pass says which chat asks.
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { AgentRemote } from './agent-remotes.js';
import { askGitHub, passAnswerOn } from './github-git.js';
import { githubRepository } from './github.js';
import { hidePasses } from './provider-keys.js';
import { coreLink } from './two-boxes.js';

/** What Git calls github.com, in every form that leads to a repository there. */
const GITHUB_ADDRESSES = [
  'https://github.com/',
  'http://github.com/',
  'ssh://git@github.com/',
  'git@github.com:',
];
/** GitHub may stay silent while it takes in a big push. */
const SILENCE_MS = 5 * 60_000;
/** Git notes the new remote branch itself right after a push; Sink links the branch after that. */
const LINK_AFTER_MS = 1_500;
/** A push begins with the list of what it changes. Longer than any real one. */
const MAX_COMMANDS = 256 * 1024;

/** What Git asks for: the three addresses of its "smart HTTP", and those of Git LFS. */
const REQUEST =
  /^\/([a-z\d-]+)\/([\w.-]+?)(?:\.git)?\/(info\/refs|git-upload-pack|git-receive-pack|info\/lfs\/(?:objects\/(?:batch|verify)|locks(?:\/verify|\/[\w-]+\/unlock)?))$/i;

/** A pass for one program: its environment, for as long as it runs. */
export interface AgentGitPass {
  env: Record<string, string>;
  pass: string;
  revoke(): void;
}

export interface AgentGitOptions {
  /** The project of the chat with this id. */
  projectOf(sessionId: string): string | null;
  /** The agent remotes of a project, or of every project, that still are as the user allowed them. */
  agentRemotes(projectId: string | null, repository: string): Promise<AgentRemote[]>;
  /** The name of the project's remote for this repository, when it has one. */
  remoteName(projectId: string, repository: string): Promise<string | null>;
  /** The user's GitHub login; null without one. Throws, with words for the user, when GitHub refuses it. */
  token(username: string): Promise<string | null>;
  /** An agent made a new branch on GitHub. */
  onNewBranch(remote: AgentRemote, branch: string, commit: string): Promise<void>;
  onError?: (message: string) => void;
}

const hashOf = (pass: string) => crypto.createHash('sha256').update(pass).digest('hex');

export class AgentGit {
  private server: http.Server | null = null;
  private starting: Promise<string> | null = null;
  /** The chat of each pass, by the pass's hash. Null: a program that works for every project (dsh). */
  private readonly passes = new Map<string, { sessionId: string | null }>();

  constructor(private readonly opts: AgentGitOptions) {}

  private address(): Promise<string> {
    if (this.starting) return this.starting;
    const server = http.createServer((req, res) => void this.handle(req, res));
    server.headersTimeout = 30_000;
    // A big push takes as long as it takes.
    server.requestTimeout = 0;
    // It never keeps Sink running by itself.
    server.unref();
    this.server = server;
    const { listen, name } = coreLink();
    const starting = new Promise<string>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, listen, () => {
        server.off('error', reject);
        resolve(`http://${name}:${(server.address() as AddressInfo).port}/`);
      });
    });
    this.starting = starting;
    starting.catch(() => {
      if (this.starting !== starting) return;
      this.starting = null;
      this.server = null;
    });
    return starting;
  }

  /**
   * A pass for the program of one chat. `keep`: the pass a running program already has, when that program goes on with
   * another chat (Pi); from now on it is that chat's.
   */
  async issue(sessionId: string | null, keep?: AgentGitPass): Promise<AgentGitPass> {
    const kept = keep && this.passes.get(hashOf(keep.pass));
    if (keep && kept) {
      kept.sessionId = sessionId;
      return keep;
    }
    const base = await this.address();
    const pass = `sink-pass-${crypto.randomBytes(32).toString('base64url')}`;
    const hash = hashOf(pass);
    this.passes.set(hash, { sessionId });
    // The pass goes in a header, not in the address, which Git shows in what it prints.
    const settings: Array<[string, string]> = [
      [`http.${base}.extraHeader`, `Authorization: Bearer ${pass}`],
      ...GITHUB_ADDRESSES.map((from): [string, string] => [`url.${base}.insteadOf`, from]),
    ];
    const env: Record<string, string> = { GIT_CONFIG_COUNT: String(settings.length) };
    for (const [index, [key, value]] of settings.entries()) {
      env[`GIT_CONFIG_KEY_${index}`] = key;
      env[`GIT_CONFIG_VALUE_${index}`] = value;
    }
    return { env, pass, revoke: () => void this.passes.delete(hash) };
  }

  /** How many passes work now (tests). */
  get passCount(): number {
    return this.passes.size;
  }

  async close(): Promise<void> {
    this.passes.clear();
    const server = this.server;
    this.server = null;
    this.starting = null;
    if (!server) return;
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    try {
      await this.answer(req, res);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (res.destroyed) return;
      this.opts.onError?.(hidePasses(message));
      if (res.headersSent) res.destroy();
      else say(res, 502, "Sink could not pass this on to GitHub. It's worth trying again.");
    }
  }

  private async answer(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    // Git never sends an Origin: this is a web page that found the address.
    if (req.headers.origin !== undefined) return say(res, 403, 'Not for web pages.');
    const bearer = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? '')?.[1];
    const entry = bearer ? this.passes.get(hashOf(bearer)) : undefined;
    if (!entry) return say(res, 403, "This program can't use GitHub through Sink any more.");

    const url = new URL(req.url ?? '/', 'http://localhost');
    const parts = REQUEST.exec(url.pathname);
    const [, owner, name, action = ''] = parts ?? [];
    const repository = parts && githubRepository(`https://github.com/${owner}/${name}`);
    const reads = action === 'info/refs' || action === 'info/lfs/locks';
    const allowed =
      action === 'info/lfs/locks' ? ['GET', 'POST'] : [action === 'info/refs' ? 'GET' : 'POST'];
    if (!repository || !allowed.includes(req.method ?? '') || (url.search && !reads))
      return say(res, 404, 'Sink passes only Git itself on to GitHub.');

    const projectId = entry.sessionId === null ? null : this.opts.projectOf(entry.sessionId);
    // A chat that is gone has no project: its program gets no login.
    const remotes =
      entry.sessionId !== null && projectId === null
        ? []
        : await this.opts.agentRemotes(projectId, repository);
    let remote: AgentRemote | undefined;
    let token: string | null = null;
    for (const one of remotes) {
      try {
        token = await this.opts.token(one.username);
      } catch (err) {
        return say(res, 403, err instanceof Error ? err.message : String(err));
      }
      remote = one;
      if (token) break;
    }

    const creates = token && action === 'git-receive-pack' ? watchPush(req) : null;
    // GitHub knows an address in any spelling; its own answer is kept as Git asked for it.
    const path = `/${owner}/${name}.git/${action}${url.search}`;
    const answer = await askGitHub(req, res, path, token, SILENCE_MS);
    const status = answer.statusCode ?? 502;

    if (status >= 300 && status < 400) {
      answer.resume();
      const to = movedTo(answer.headers.location, action);
      if (!to) return say(res, 502, 'GitHub sent Sink somewhere else for this repository.');
      // The login is only for the repository the user allowed.
      if (token)
        return say(
          res,
          403,
          `This repository is now ${to.repository} on GitHub. Change the remote's address in Sink's Git Panel.`,
        );
      res.writeHead(status, { location: to.path }).end();
      return;
    }
    if (status === 401) {
      answer.resume();
      return say(res, 403, await this.whyRefused(projectId, repository, remote, token));
    }
    if (token && (status === 403 || status === 404)) {
      const words = (await textOf(answer)).trim();
      return say(
        res,
        status,
        [
          words || `GitHub refused ${repository}.`,
          'If the address is right, check on GitHub that your Sink app may use this repository.',
        ].join('\n'),
      );
    }
    if (creates && remote && status === 200) this.linkWhenDone(answer, creates, remote);
    passAnswerOn(answer, res);
  }

  /** GitHub asked for a login that this request didn't have, or didn't take it. Git shows these words to the agent. */
  private async whyRefused(
    projectId: string | null,
    repository: string,
    remote: AgentRemote | undefined,
    token: string | null,
  ): Promise<string> {
    if (token)
      return "GitHub refused Sink's login. The user has to log in again: Sink, Settings → General → Log in to GitHub.";
    if (remote)
      return 'GitHub wants a login. The user has to log in first: Sink, Settings → General → Log in to GitHub.';
    const name = projectId ? await this.opts.remoteName(projectId, repository) : null;
    if (name)
      return `Agents may not use the remote "${name}" with the GitHub login yet. The user can allow it: Sink, Git Panel, Remotes → Allow agents.`;
    return `GitHub has no public repository ${repository} that can be used without a login. Sink gives agents the GitHub login only for the project's own remotes, which the user adds or allows in the Git Panel.`;
  }

  /** Follows GitHub's answer to a push, and links each branch it says it made. */
  private linkWhenDone(
    answer: http.IncomingMessage,
    creates: () => Map<string, string>,
    remote: AgentRemote,
  ): void {
    let said = '';
    answer.on('data', (chunk: Buffer) => {
      said = (said + chunk.toString('latin1')).slice(-MAX_COMMANDS);
    });
    answer.on('end', () => {
      const made = [...creates()].filter(([branch]) =>
        said.includes(`ok refs/heads/${Buffer.from(branch).toString('latin1')}\n`),
      );
      if (!made.length) return;
      setTimeout(() => {
        void (async () => {
          for (const [branch, commit] of made) await this.opts.onNewBranch(remote, branch, commit);
        })().catch((err) => this.opts.onError?.(err instanceof Error ? err.message : String(err)));
      }, LINK_AFTER_MS).unref();
    });
  }
}

/** Reads along at the start of a push: the branches it makes on GitHub, with the commit each gets. */
function watchPush(req: http.IncomingMessage): () => Map<string, string> {
  const chunks: Buffer[] = [];
  let size = 0;
  if (!req.headers['content-encoding'])
    req.on('data', (chunk: Buffer) => {
      if (size > MAX_COMMANDS) return;
      chunks.push(chunk);
      size += chunk.length;
    });
  return () => newBranches(Buffer.concat(chunks));
}

/** The commands of a push, in Git's "pkt-line" form: four hex digits of length, `<old> <new> <ref>`; `0000` ends them. */
export function newBranches(push: Buffer): Map<string, string> {
  const out = new Map<string, string>();
  let at = 0;
  while (at + 4 <= push.length) {
    const length = Number.parseInt(push.toString('latin1', at, at + 4), 16);
    if (!(length > 4) || at + length > push.length) break;
    const line = push.toString('utf8', at + 4, at + length);
    const command = /^(0+) ([\da-f]{40,64}) refs\/heads\/([^\0\n]+)/.exec(line);
    if (command && !/^0+$/.test(command[2]!)) out.set(command[3]!, command[2]!);
    at += length;
  }
  return out;
}

/** Where GitHub says a renamed repository is now, as an address of this server. Only github.com counts. */
function movedTo(
  location: string | undefined,
  action: string,
): { repository: string; path: string } | null {
  if (!location || !URL.canParse(location, 'https://github.com')) return null;
  const url = new URL(location, 'https://github.com');
  const parts = REQUEST.exec(url.pathname);
  if (url.origin !== 'https://github.com' || parts?.[3] !== action) return null;
  return { repository: `${parts[1]}/${parts[2]}`, path: url.pathname + url.search };
}

/** Words for whoever reads what Git prints: Git shows the text of a refused request, but never that of a 401. */
function say(res: http.ServerResponse, status: number, text: string): void {
  // The rest of a request that isn't read would keep the connection busy.
  res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', connection: 'close' });
  res.end(text + '\n');
}

async function textOf(answer: http.IncomingMessage): Promise<string> {
  let text = '';
  for await (const chunk of answer.setEncoding('utf8')) {
    text += chunk as string;
    if (text.length > 4096) break;
  }
  return text.slice(0, 4096);
}
