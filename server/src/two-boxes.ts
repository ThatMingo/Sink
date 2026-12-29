import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import type http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { WORKSPACE_TOKEN_MIN_LENGTH } from '@sink/shared';
import { writeFileAtomic } from './fs-utils.js';

/**
 * Sink in two boxes side by side (docs/WORK/M4-PLAN.md): the Core box runs Sink and holds its secrets, the Workspace
 * box runs the agents. `SINK_WORKSPACE_URL` turns it on (the Core image's compose file sets it). Without it nothing
 * here is used: Sink starts the workspace service next to itself (a Mac without Docker, the fake Sink, tests).
 *
 * The Core box is on two networks: a normal one (your browser and the internet) and the inside one, which only the
 * Workspace shares. What the Workspace may use of Core (the model gateway, GitHub for Git, the internet gateway)
 * listens on the inside address only; Sink's own pages listen on every other address, never on the inside one.
 */
export interface TwoBoxes {
  /** Where the workspace service answers, such as `http://workspace:7070`. */
  workspaceUrl: string;
  /** The folder both boxes see, which only Core can write: the workspace token is put here. */
  configDir: string;
  /** A folder in the Core box, readable by all in it, for the settings of the internet gateway. */
  runDir: string;
  /** Core's name on the inside network, as the Workspace calls it. */
  coreName: string;
}

export function twoBoxesFromEnv(env: NodeJS.ProcessEnv = process.env): TwoBoxes | null {
  const workspaceUrl = env.SINK_WORKSPACE_URL?.trim();
  if (!workspaceUrl) return null;
  return {
    workspaceUrl,
    configDir: path.resolve(env.SINK_WORKSPACE_CONFIG_DIR?.trim() || '/workspace-config'),
    runDir: path.resolve(env.SINK_RUN_DIR?.trim() || '/run/sink'),
    coreName: env.SINK_CORE_NAME?.trim() || 'core',
  };
}

// ---- Where the Workspace reaches Core ------------------------------------------------------------------------------

/** Where Core listens for the Workspace, and the name the Workspace uses for it. */
export interface CoreLink {
  listen: string;
  name: string;
  /** The internet gateway's port, where there is one: the agents' only road out (internet-gateway.ts). */
  internetPort?: number;
}

/** Fixed, because the Workspace image's own settings (apt, SSH) name it too. */
export const INTERNET_PORT = 3128;

const SAME_COMPUTER: CoreLink = { listen: '127.0.0.1', name: '127.0.0.1' };
let link: CoreLink = SAME_COMPUTER;

export function coreLink(): CoreLink {
  return link;
}

/** Set once when Sink starts, before anything listens. Null: agents run on the same computer as Sink. */
export function setCoreLink(next: CoreLink | null): void {
  link = next ?? SAME_COMPUTER;
}

/**
 * What tells programs in the Workspace to use the internet gateway: the settings that curl, Git, npm, pip, Go, Rust,
 * browsers and most others read, Node's own switch for them, and Java's. Empty where agents have the normal network.
 */
export function internetEnv(): Record<string, string> {
  const { name, internetPort } = link;
  if (!internetPort) return {};
  const url = `http://${name}:${internetPort}`;
  const direct = `${name},localhost,127.0.0.1,::1`;
  const java = ['http', 'https'].flatMap((s) => [
    `-D${s}.proxyHost=${name}`,
    `-D${s}.proxyPort=${internetPort}`,
  ]);
  return {
    HTTP_PROXY: url,
    HTTPS_PROXY: url,
    http_proxy: url,
    https_proxy: url,
    NO_PROXY: direct,
    no_proxy: direct,
    NODE_USE_ENV_PROXY: '1',
    JAVA_TOOL_OPTIONS: [...java, `-Dhttp.nonProxyHosts=${name}|localhost|127.*|[::1]`].join(' '),
  };
}

export interface OwnAddress {
  address: string;
  /** The network connection it belongs to, such as `eth0`. */
  device: string;
}

/** Every address of this box, without the ones that only work on one cable (link-local IPv6). */
export function ownAddresses(interfaces = os.networkInterfaces()): OwnAddress[] {
  return Object.entries(interfaces).flatMap(([device, list]) =>
    (list ?? [])
      .filter((a) => !/^fe80:/i.test(a.address))
      .map((a) => ({ address: a.address, device })),
  );
}

/** The network connections that lead to the internet (a default route), from Linux's own tables (IPv4 and IPv6). */
export function internetDevices(routes: string, routes6 = ''): Set<string> {
  const out = new Set<string>();
  for (const line of routes6.split('\n')) {
    const fields = line.trim().split(/\s+/);
    const device = fields[9];
    // Linux always lists a "no way there" default on the loopback connection: not a road anywhere.
    if (device && device !== 'lo' && /^0{32}$/.test(fields[0] ?? '') && fields[1] === '00')
      out.add(device);
  }
  for (const line of routes.split('\n').slice(1)) {
    const [device, destination, , , , , , mask] = line.trim().split(/\s+/);
    if (device && destination === '00000000' && mask === '00000000') out.add(device);
  }
  return out;
}

/**
 * Core's address on the inside network, and all its others. Core's name (`core`) exists only on the inside network
 * (compose.playground.yaml), so what it leads to is the inside address, however many other networks the box is on (a
 * reverse proxy's, say). It must be this box's own address and must have no road to the internet: anything else means
 * the stack is not set up as it should be, and Sink doesn't start rather than open its pages to the agents.
 */
export function pickInside(
  coreName: string,
  named: readonly string[],
  own: readonly OwnAddress[],
  internet: ReadonlySet<string>,
): { inside: string; outside: string[] } {
  const inside = own.find((a) => named.includes(a.address));
  if (!inside)
    throw new Error(
      `The name "${coreName}" doesn't lead to this box, so Sink can't tell which network the agents are on. Start Sink with its own compose file (docs/KEEP-RUNNING.md).`,
    );
  if (internet.has(inside.device))
    throw new Error(
      `The network the agents are on (${inside.device}) has a road to the internet, so agents would not be walled off. Start Sink with its own compose file (docs/KEEP-RUNNING.md).`,
    );
  return {
    inside: inside.address,
    outside: own.filter((a) => a.device !== inside.device).map((a) => a.address),
  };
}

export async function findNetworks(
  coreName: string,
): Promise<{ inside: string; outside: string[] }> {
  const named = await dns.lookup(coreName, { all: true }).then(
    (list) => list.map((a) => a.address),
    () => [],
  );
  const table = (file: string) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '');
  const internet = internetDevices(table('/proc/net/route'), table('/proc/net/ipv6_route'));
  return pickInside(coreName, named, ownAddresses(), internet);
}

/**
 * Where Sink's own pages listen: every address but the inside one. `SINK_HOST` can narrow it to one address, never to
 * the inside one.
 */
export function pageHosts(host: string, networks: { inside: string; outside: string[] }): string[] {
  if (host === '0.0.0.0' || host === '::') return networks.outside;
  if (host === networks.inside)
    throw new Error(
      `SINK_HOST (${host}) is the network the agents are on; Sink's pages stay off it.`,
    );
  return [host];
}

/**
 * Lets a web server answer on several addresses at the same port, and on no other. The first is the server's own; each
 * other one is a plain listener that hands its connections over (Node's documented way). Answers with a function
 * that stops the extra ones; the server itself is closed as always.
 */
export async function listenOn(
  server: http.Server,
  port: number,
  hosts: readonly string[],
): Promise<() => void> {
  const [first, ...others] = hosts;
  if (first === undefined) throw new Error('No address to listen on');
  const open = (target: net.Server, on: number, host: string) =>
    new Promise<void>((resolve, reject) => {
      target.once('error', reject);
      target.listen(on, host, () => {
        target.off('error', reject);
        resolve();
      });
    });
  const extra: net.Server[] = [];
  const close = () => {
    for (const one of extra) one.close();
  };
  await open(server, port, first);
  const address = server.address();
  const real = address && typeof address === 'object' ? address.port : port;
  try {
    for (const host of others) {
      // The same two settings Node's own web servers use.
      const one = net.createServer({ allowHalfOpen: true, noDelay: true }, (socket) =>
        server.emit('connection', socket),
      );
      extra.push(one);
      await open(one, real, host);
    }
  } catch (err) {
    close();
    server.close();
    throw err;
  }
  return close;
}

// ---- The workspace token -------------------------------------------------------------------------------------------

const TOKEN_FILE = 'workspace-token';

/**
 * The word Core and the workspace service know each other by (SINK-ARCHITECTURE.md, section 5.2). Core makes it once
 * and keeps it in its own data folder; each start puts it in the shared settings folder, which the Workspace can only
 * read. Only root can open it there, so with sudo off no agent can.
 */
export function shareWorkspaceToken(dataDir: string, configDir: string): string {
  const own = path.join(dataDir, TOKEN_FILE);
  let token = '';
  try {
    token = fs.readFileSync(own, 'utf8').trim();
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  if (token.length < WORKSPACE_TOKEN_MIN_LENGTH) {
    token = crypto.randomBytes(48).toString('base64url');
    writeFileAtomic(own, `${token}\n`, { mode: 0o600 });
  }
  writeFileAtomic(path.join(configDir, TOKEN_FILE), `${token}\n`, { mode: 0o400 });
  return token;
}
