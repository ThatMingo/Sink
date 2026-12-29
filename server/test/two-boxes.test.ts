// Sink in two boxes (docs/WORK/M4-PLAN.md): which address the agents may reach, and that Sink's own pages are never
// on it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { withGitHubTransport } from '../src/github-git.js';
import {
  internetDevices,
  listenOn,
  pageHosts,
  pickInside,
  setCoreLink,
  shareWorkspaceToken,
  twoBoxesFromEnv,
} from '../src/two-boxes.js';
import { healthy, setCoreHealth } from '../src/workspace/host.js';

const OWN = [
  { address: '127.0.0.1', device: 'lo' },
  { address: '172.20.0.2', device: 'eth0' },
  { address: '172.21.0.2', device: 'eth1' },
  { address: 'fd00::2', device: 'eth1' },
];
const ROUTES = `Iface\tDestination\tGateway\tFlags\tRefCnt\tUse\tMetric\tMask\tMTU\tWindow\tIRTT
eth0\t00000000\t010014AC\t0003\t0\t0\t0\t00000000\t0\t0\t0
eth0\t000014AC\t00000000\t0001\t0\t0\t0\t0000FFFF\t0\t0\t0
eth1\t000015AC\t00000000\t0001\t0\t0\t0\t0000FFFF\t0\t0\t0
`;
const ZEROS = '0'.repeat(32);

describe("Core's two networks", () => {
  it('is off unless the compose file turns it on', () => {
    assert.equal(twoBoxesFromEnv({}), null);
    assert.deepEqual(twoBoxesFromEnv({ SINK_WORKSPACE_URL: 'http://workspace:7070' }), {
      workspaceUrl: 'http://workspace:7070',
      configDir: '/workspace-config',
      runDir: '/run/sink',
      coreName: 'core',
    });
  });

  it("takes the address Core's name leads to, and leaves that whole network out for its pages", () => {
    assert.deepEqual(pickInside('core', ['172.21.0.2'], OWN, internetDevices(ROUTES)), {
      inside: '172.21.0.2',
      outside: ['127.0.0.1', '172.20.0.2'],
    });
  });

  it('refuses a name that leads nowhere or to another box', () => {
    for (const named of [[], ['172.21.0.9']])
      assert.throws(() => pickInside('core', named, OWN, new Set()), /doesn't lead to this box/);
  });

  it('refuses an agents network with a road to the internet, by IPv4 or IPv6', () => {
    assert.throws(
      () => pickInside('core', ['172.20.0.2'], OWN, internetDevices(ROUTES)),
      /road to the internet/,
    );
    const six = `${ZEROS} 00 ${ZEROS} 00 fd000000000000000000000000000001 00000400 00000001 00000000 00000003 eth1
${ZEROS} 00 ${ZEROS} 00 ${ZEROS} ffffffff 00000001 00000000 00200200 lo
`;
    assert.deepEqual([...internetDevices(ROUTES, six)].sort(), ['eth0', 'eth1']);
    assert.throws(
      () => pickInside('core', ['172.21.0.2'], OWN, internetDevices(ROUTES, six)),
      /road to the internet/,
    );
  });

  it("never puts Sink's pages on the agents' network, also when SINK_HOST asks for it", () => {
    const networks = { inside: '172.21.0.2', outside: ['127.0.0.1', '172.20.0.2'] };
    assert.deepEqual(pageHosts('0.0.0.0', networks), networks.outside);
    assert.deepEqual(pageHosts('::', networks), networks.outside);
    assert.deepEqual(pageHosts('172.20.0.2', networks), ['172.20.0.2']);
    assert.throws(() => pageHosts('172.21.0.2', networks), /network the agents are on/);
  });
});

const linux = process.platform === 'linux';

/** Whether anything answers there. */
function answers(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect(port, host);
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => resolve(false));
  });
}

// Linux answers on all of 127.0.0.0/8, so these stand for the box's networks; a Mac has only 127.0.0.1.
describe('Listening on chosen addresses', { skip: !linux }, () => {
  it('answers on each of them at one port, not on another, and stops on all', async () => {
    const server = http.createServer((req, res) => res.end(`hello ${req.socket.localAddress}`));
    const stop = await listenOn(server, 0, ['127.0.0.1', '127.0.0.2']);
    const { port } = server.address() as AddressInfo;
    for (const host of ['127.0.0.1', '127.0.0.2'])
      assert.equal(await (await fetch(`http://${host}:${port}/`)).text(), `hello ${host}`);
    assert.equal(await answers('127.0.0.3', port), false);
    stop();
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
    assert.equal(await answers('127.0.0.1', port), false);
    assert.equal(await answers('127.0.0.2', port), false);
  });

  it('says when one is taken, and leaves none open', async () => {
    const taken = net.createServer();
    await new Promise<void>((resolve) => taken.listen(0, '127.0.0.2', resolve));
    const { port } = taken.address() as AddressInfo;
    const server = http.createServer();
    await assert.rejects(listenOn(server, port, ['127.0.0.1', '127.0.0.2']), /EADDRINUSE/);
    assert.equal(await answers('127.0.0.1', port), false);
    taken.close();
  });
});

describe('What the agents may use of Core', () => {
  afterEach(() => {
    setCoreLink(null);
    setCoreHealth(null);
  });

  it(
    "GitHub for Git listens on the agents' network only, by Core's name",
    { skip: !linux },
    async () => {
      setCoreLink({ listen: '127.0.0.5', name: 'core' });
      const remotes = [{ address: 'https://github.com/a/b.git', repository: 'a/b' }];
      const seen = await withGitHubTransport(remotes as never, 'secret-token', async (config) => {
        const text = JSON.stringify(config);
        const m = /http:\/\/core:(\d+)\//.exec(text);
        assert.ok(m, text);
        assert.ok(!text.includes('secret-token'));
        const port = Number(m[1]);
        return [await answers('127.0.0.5', port), await answers('127.0.0.1', port)];
      });
      assert.deepEqual(seen, [true, false]);
    },
  );

  it("Core's health is its own, not the Workspace's", async () => {
    setCoreHealth(() => true);
    assert.equal(await healthy(), true);
    setCoreHealth(() => false);
    assert.equal(await healthy(), false);
  });
});

describe('The workspace token', () => {
  it('is made once, kept, and put where only root in the Workspace can read it', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-token-'));
    try {
      const data = path.join(tmp, 'data');
      const shared = path.join(tmp, 'shared');
      fs.mkdirSync(data);
      fs.mkdirSync(shared);
      const token = shareWorkspaceToken(data, shared);
      assert.ok(token.length >= 32);
      assert.equal(shareWorkspaceToken(data, shared), token);
      const file = path.join(shared, 'workspace-token');
      assert.equal(fs.readFileSync(file, 'utf8').trim(), token);
      assert.equal(fs.statSync(file).mode & 0o777, 0o400);
      assert.equal(fs.statSync(path.join(data, 'workspace-token')).mode & 0o777, 0o600);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
