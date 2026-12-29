// Where Sink's own commands in the agents' box ask: `sink-install` (docker/sink-install, package-requests.ts) and
// `sink-settings` (docker/sink-settings, setting-requests.ts). One address on the inside network, at a fixed port because
// the commands name it. It needs no pass: asking only makes a question for the owner.
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { readBody } from './agent-door.js';
import type { CommandAnswer } from './owner-questions.js';
import type { PackageRequests } from './package-requests.js';
import { MAX_THEME_CHARS, type SettingRequests } from './setting-requests.js';
import { coreLink } from './two-boxes.js';

/** Named in the two commands too. */
export const INSTALL_PORT = 3129;
const MAX_BODY_BYTES = 4096;
/** A theme goes along as text, in which JSON doubles every quotation mark and line end. */
const MAX_SETTINGS_BYTES = 4 * MAX_THEME_CHARS;
/** Commands that wait at the same moment. */
const MAX_WAITING = 50;

/** Starts listening and gives the server, or throws when the port is taken. */
export async function startInstallDoor(
  { packages, settings }: { packages: PackageRequests; settings: SettingRequests },
  onError: (message: string) => void,
  port = INSTALL_PORT,
): Promise<{ port: number; close(): void }> {
  let waiting = 0;
  type Command = (
    asked: Record<string, unknown> | null,
    gone: AbortSignal,
  ) => Promise<CommandAnswer>;
  const commands = new Map<string | undefined, { maxBytes: number; ask: Command }>([
    [
      '/install',
      {
        maxBytes: MAX_BODY_BYTES,
        ask: (asked, gone) => packages.ask(asked?.name, asked?.chat, gone),
      },
    ],
    [
      '/settings',
      { maxBytes: MAX_SETTINGS_BYTES, ask: (asked, gone) => settings.ask(asked, gone) },
    ],
  ]);
  const server = http.createServer((req, res) => {
    const answer = (status: number, body: unknown) =>
      res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    const refuse = (status: number, text: string) => answer(status, { code: 1, text });
    const gone = new AbortController();
    res.on('close', () => gone.abort());
    const handle = async () => {
      // A browser page in the box that found this address.
      if (req.headers.origin !== undefined) return refuse(403, 'Not for web pages.');
      const command = commands.get(req.url);
      if (!command) return refuse(404, 'Nothing here.');
      if (req.method !== 'POST') return refuse(405, 'Only POST.');
      const text = await readBody(req, command.maxBytes);
      if (text === null) {
        res.setHeader('connection', 'close');
        return refuse(413, 'This request is too big.');
      }
      let asked: Record<string, unknown> | null;
      try {
        asked = JSON.parse(text);
      } catch {
        return refuse(400, 'This is not JSON.');
      }
      if (waiting >= MAX_WAITING) return refuse(503, 'Too many programs ask at once.');
      waiting++;
      try {
        answer(200, await command.ask(asked, gone.signal));
      } finally {
        waiting--;
      }
    };
    handle().catch((err) => {
      onError(err instanceof Error ? err.message : String(err));
      if (!res.headersSent) refuse(500, 'Sink could not answer this.');
      else res.destroy();
    });
  });
  server.headersTimeout = 30_000;
  server.requestTimeout = 30_000;
  server.unref();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, coreLink().listen, () => {
      server.off('error', reject);
      resolve();
    });
  });
  return {
    port: (server.address() as AddressInfo).port,
    close: () => {
      server.close();
      server.closeAllConnections();
    },
  };
}
