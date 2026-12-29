import crypto from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import https from 'node:https';
import type { AddressInfo } from 'node:net';
import { githubRepository } from './github.js';
import { coreLink } from './two-boxes.js';

interface AuthorizedRemote {
  address: string;
  repository: string;
}

export function githubGitRemotes(urls: string[]): AuthorizedRemote[] {
  return [...new Set(urls)].flatMap((address) => {
    const repository = githubRepository(address);
    return repository ? [{ address, repository }] : [];
  });
}

/** Whether Git's message says that GitHub wanted a login and got none, by HTTPS or by SSH. */
export function lacksGitHubLogin(message: string): boolean {
  return /could not read Username for 'https:\/\/github\.com'|git@github\.com: Permission denied|Host key verification failed|Authentication failed for 'https:\/\/github\.com/.test(
    message,
  );
}

/**
 * Passes one request of Git's on to github.com, with Sink's login when there is a `token`, and gives GitHub's answer.
 * Only what Git needs of the request goes along, never its own `Authorization`.
 */
export function askGitHub(
  incoming: IncomingMessage,
  outgoing: ServerResponse,
  path: string,
  token: string | null,
  timeout = 60_000,
): Promise<IncomingMessage> {
  const headers: Record<string, string> = {};
  if (token)
    headers.Authorization = 'Basic ' + Buffer.from('x-access-token:' + token).toString('base64');
  for (const key of [
    'content-type',
    'content-length',
    'content-encoding',
    'accept',
    'git-protocol',
  ]) {
    const header = incoming.headers[key];
    if (typeof header === 'string') headers[key] = header;
  }
  return new Promise((resolve, reject) => {
    const request = https.request(
      { hostname: 'github.com', path, method: incoming.method, headers, timeout },
      resolve,
    );
    outgoing.on('close', () => request.destroy());
    request.on('timeout', () => request.destroy());
    request.on('error', reject);
    incoming.pipe(request);
  });
}

/** Hands GitHub's answer to Git as it comes. */
export function passAnswerOn(response: IncomingMessage, outgoing: ServerResponse): void {
  const headers: Record<string, string> = {};
  for (const key of ['content-type', 'content-encoding', 'cache-control']) {
    const value = response.headers[key];
    if (typeof value === 'string') headers[key] = value;
  }
  outgoing.writeHead(response.statusCode ?? 502, headers);
  response.pipe(outgoing);
  // Cut short: Git must not take the half for the whole.
  response.on('error', () => outgoing.destroy());
  outgoing.on('close', () => response.destroy());
}

/** Serve only the Git smart HTTP requests for this operation. Git and its hooks receive a
 * short-lived address of Sink's, reachable only from where Git runs (two-boxes.ts), and never receive the GitHub token. */
export async function withGitHubTransport<T>(
  remotes: AuthorizedRemote[],
  token: string,
  execute: (env: Record<string, string>) => Promise<T>,
): Promise<T> {
  const grant = crypto.randomBytes(24).toString('base64url');
  const prefix = '/' + grant + '/';
  const gitServer = createServer((incoming, outgoing) => {
    let url: URL;
    try {
      // A malformed request target (e.g. "//") must not throw out of this sync callback: that became an
      // uncaughtException and crash-guard shut all of Core down. Answer it like any other bad path (audit 2026-12-24).
      url = new URL(incoming.url ?? '/', 'http://localhost');
    } catch {
      outgoing.writeHead(404).end();
      return;
    }
    const parts = url.pathname.startsWith(prefix)
      ? /^(\d+)\/(info\/refs|git-upload-pack|git-receive-pack)$/.exec(
          url.pathname.slice(prefix.length),
        )
      : null;
    const remote = parts && remotes[Number(parts[1])];
    const action = parts?.[2];
    const service = url.searchParams.get('service');
    const validRequest =
      action === 'info/refs'
        ? incoming.method === 'GET' &&
          (service === 'git-upload-pack' || service === 'git-receive-pack') &&
          url.searchParams.size === 1
        : incoming.method === 'POST' && !url.search;
    if (!remote || !action || !validRequest) {
      outgoing.writeHead(404).end();
      return;
    }
    const path = '/' + remote.repository + '.git/' + action + url.search;
    void askGitHub(incoming, outgoing, path, token)
      .then((response) => {
        const status = response.statusCode ?? 502;
        if (status >= 300 && status < 400) {
          response.resume();
          outgoing.writeHead(502).end('GitHub redirected this repository.');
          return;
        }
        passAnswerOn(response, outgoing);
      })
      .catch(() => {
        if (!outgoing.headersSent) outgoing.writeHead(502);
        outgoing.end('Could not reach GitHub.');
      });
  });
  const { listen, name } = coreLink();
  await new Promise<void>((resolve, reject) => {
    gitServer.once('error', reject);
    gitServer.listen(0, listen, resolve);
  });
  try {
    const base = 'http://' + name + ':' + (gitServer.address() as AddressInfo).port + prefix;
    const entries = remotes.map((remote, index) => [
      'url.' + base + index + '/.insteadOf',
      remote.address,
    ]);
    const env: Record<string, string> = { GIT_CONFIG_COUNT: String(entries.length) };
    for (const [index, [key, value]] of entries.entries()) {
      env['GIT_CONFIG_KEY_' + index] = key;
      env['GIT_CONFIG_VALUE_' + index] = value;
    }
    return await execute(env);
  } finally {
    gitServer.close();
    gitServer.closeAllConnections();
  }
}
