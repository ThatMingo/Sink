import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { WORKSPACE_PROTOCOL, WORKSPACE_PROTOCOL_HEADER, type WorkspaceHello } from '@sink/shared';
import { freePort } from '../../server/test/free-port.js';
import { TOKEN } from './helpers.js';

// M1 part 3 (SINK-ARCHITECTURE.md, section 5.2): the Workspace's start script reads the token from the read-only
// settings folder (only root can read it), and starts the service as the agents' user with the token on its input.
// Switching user needs root: those checks run only as root (they do on a development machine and in the image
// check; a runner that is not root checks the refusals only).

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const script = path.join(repo, 'workspace', 'start.sh');
const isRoot = process.getuid?.() === 0;

/** A user other than root that exists on this machine (the image's `agent`, or the machine's first user). */
function otherUser(): string | null {
  for (const name of ['agent', 'node', 'ubuntu', 'nobody']) {
    try {
      execFileSync('id', ['-u', name], { stdio: 'ignore' });
      return name;
    } catch {
      // Not here.
    }
  }
  return null;
}

describe('Workspace start script', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-ws-start-'));
  fs.chmodSync(tmp, 0o755);
  const config = path.join(tmp, 'config');
  const roots = path.join(tmp, 'projects');
  fs.mkdirSync(config);
  fs.mkdirSync(roots);
  fs.chmodSync(roots, 0o777);
  after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  const run = (env: Record<string, string>) =>
    spawn('sh', [script], {
      cwd: repo,
      env: {
        PATH: process.env.PATH ?? '/usr/bin:/bin',
        NODE_OPTIONS: '--import tsx',
        SINK_WORKSPACE_CONFIG: config,
        SINK_WORKSPACE_ENTRY: path.join(repo, 'workspace', 'src', 'main.ts'),
        SINK_WORKSPACE_ROOTS: roots,
        ...env,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

  async function exitOf(
    child: ReturnType<typeof run>,
  ): Promise<{ code: number | null; err: string }> {
    let err = '';
    child.stderr.on('data', (d: Buffer) => (err += d.toString()));
    const code = await new Promise<number | null>((resolve) => child.on('exit', resolve));
    return { code, err };
  }

  it('refuses to start without root', { skip: isRoot && 'this machine runs as root' }, async () => {
    const { code, err } = await exitOf(run({}));
    assert.equal(code, 2);
    assert.match(err, /must start as root/);
  });

  it(
    'refuses to start without a token, and says where it looked',
    { skip: !isRoot && 'needs root' },
    async () => {
      const { code, err } = await exitOf(run({}));
      assert.equal(code, 2);
      assert.match(err, new RegExp(`no workspace token at ${config}/workspace-token`));
    },
  );

  it(
    'starts the service as the agents’ user, with the token only on its input',
    { skip: (!isRoot || !otherUser()) && 'needs root and another user' },
    async () => {
      const user = otherUser()!;
      const tokenFile = path.join(config, 'workspace-token');
      fs.writeFileSync(tokenFile, `${TOKEN}\n`, { mode: 0o600 });
      const port = await freePort();
      const child = run({
        SINK_WORKSPACE_USER: user,
        SINK_WORKSPACE_LISTEN: `127.0.0.1:${port}`,
        SINK_BUILD: 'start-test',
      });
      try {
        await new Promise<void>((resolve, reject) => {
          let err = '';
          child.stderr.on('data', (d: Buffer) => (err += d.toString()));
          child.stdout.on('data', (d: Buffer) => d.toString().includes('listening') && resolve());
          child.on('exit', (c) => reject(new Error(`exited ${c}: ${err}`)));
        });
        const res = await fetch(`http://127.0.0.1:${port}/v1/hello`, {
          headers: {
            authorization: `Bearer ${TOKEN}`,
            [WORKSPACE_PROTOCOL_HEADER]: String(WORKSPACE_PROTOCOL),
          },
        });
        assert.equal(((await res.json()) as WorkspaceHello).build, 'start-test');

        // The same process (setpriv became it), now the other user, with no special powers.
        const pid = child.pid!;
        const status = fs.readFileSync(`/proc/${pid}/status`, 'utf8');
        const uid = execFileSync('id', ['-u', user], { encoding: 'utf8' }).trim();
        assert.match(status, new RegExp(`^Uid:\\s+${uid}\\s+${uid}\\s+${uid}\\s+${uid}$`, 'm'));
        assert.match(status, /^CapEff:\s+0+$/m);
        assert.match(status, /^CapPrm:\s+0+$/m);
        // With sudo allowed (the default) a program may still become root; the next test turns that off.
        assert.match(status, /^NoNewPrivs:\s+0$/m);
        // The token is nowhere in its surroundings or its command line.
        assert.equal(fs.readFileSync(`/proc/${pid}/environ`, 'utf8').includes(TOKEN), false);
        assert.equal(fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes(TOKEN), false);
        // And the token file is closed again.
        const fds = fs.readdirSync(`/proc/${pid}/fd`).map((fd) => {
          try {
            return fs.readlinkSync(`/proc/${pid}/fd/${fd}`);
          } catch {
            return '';
          }
        });
        assert.equal(fds.includes(tokenFile), false);
      } finally {
        child.kill('SIGTERM');
        await new Promise((resolve) => child.on('exit', resolve));
      }
    },
  );

  it('refuses a sudo setting it does not know', { skip: !isRoot && 'needs root' }, async () => {
    fs.writeFileSync(path.join(config, 'workspace-token'), `${TOKEN}\n`, { mode: 0o600 });
    const { code, err } = await exitOf(run({ SINK_WORKSPACE_SUDO: 'maybe' }));
    assert.equal(code, 2);
    assert.match(err, /SINK_WORKSPACE_SUDO must be on or off, not maybe/);
  });

  it(
    'with sudo off, no program in the box can ever become root',
    { skip: (!isRoot || !otherUser()) && 'needs root and another user' },
    async () => {
      fs.writeFileSync(path.join(config, 'workspace-token'), `${TOKEN}\n`, { mode: 0o600 });
      const child = run({
        SINK_WORKSPACE_USER: otherUser()!,
        SINK_WORKSPACE_LISTEN: `127.0.0.1:${await freePort()}`,
        SINK_WORKSPACE_SUDO: 'off',
      });
      try {
        await new Promise<void>((resolve, reject) => {
          child.stdout.on('data', (d: Buffer) => d.toString().includes('listening') && resolve());
          child.on('exit', (c) => reject(new Error(`exited ${c}`)));
        });
        const status = fs.readFileSync(`/proc/${child.pid}/status`, 'utf8');
        assert.match(status, /^NoNewPrivs:\s+1$/m);
        assert.match(status, /^CapBnd:\s+0+$/m);
      } finally {
        child.kill('SIGTERM');
        await new Promise((resolve) => child.on('exit', resolve));
      }
    },
  );
});
