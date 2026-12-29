// The agents' one road to the internet (docs/WORK/M4-PLAN.md): what Settings → Network takes, the settings Squid gets,
// and Sink keeping it running. Real Squid, asked from inside a real Workspace box, is in the Docker image check.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, afterEach, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkNetworkAddress, type NetworkAddress } from '@sink/shared';
import { buildAllowlistedHarnessEnv, buildGitEnv, buildTerminalEnv } from '../src/agents/env.js';
import {
  InternetGateway,
  PRIVATE_ADDRESSES,
  hostAddressesFromEnv,
  squidConfig,
} from '../src/internet-gateway.js';
import { INTERNET_PORT, setCoreLink } from '../src/two-boxes.js';

const read = (typed: string): NetworkAddress => {
  const address = checkNetworkAddress(typed);
  assert.ok(!('error' in address), `${typed} is refused`);
  return address;
};

describe('An address to allow', () => {
  it('is read as people type or paste it', () => {
    for (const [typed, text, kind] of [
      [' 192.168.1.20:8080 ', '192.168.1.20:8080', 'address'],
      ['http://192.168.1.20:8000/v1', '192.168.1.20:8000', 'address'],
      ['https://NAS.home/', 'nas.home:443', 'name'],
      ['http://nas', 'nas:80', 'name'],
      ['192.168.1.0/24:8080', '192.168.1.0/24:8080', 'address'],
      ['[FD00::2]:8000', '[fd00::2]:8000', 'address'],
      ['[fd00::/8]:80', '[fd00::/8]:80', 'address'],
      ['*:9418', '*:9418', 'any'],
    ] as const) {
      const got = read(typed);
      assert.deepEqual([got.text, got.kind], [text, kind], typed);
    }
  });

  it("is refused when it isn't one, and never becomes a line of Squid's settings", () => {
    for (const typed of [
      '',
      'nas.home',
      '192.168.1.300:80',
      '1.2.3:80',
      '192.168.1.0/33:80',
      '192.168.1.1:0',
      '192.168.1.1:70000',
      'a b:80',
      'nas:80\nhttp_access allow all',
      'nas"x:80',
      '#nas:80',
      '[zz::1]:80',
      '[fd00::/200]:80',
      'fd00::1:80',
    ])
      assert.ok('error' in checkNetworkAddress(typed), JSON.stringify(typed));
  });

  it("is never Sink's own box", () => {
    for (const typed of [
      '127.0.0.1:3001',
      '127.9.9.9:80',
      '0.0.0.0:80',
      '0.0.0.0/0:80',
      'localhost:3001',
      'http://a.localhost',
      'core:3128',
      '[::1]:80',
      '[::]:80',
      '[::/0]:80',
      '[0:0:0:0:0:0:0:1]:80',
    ]) {
      const got = checkNetworkAddress(typed);
      assert.ok('error' in got && /own box/.test(got.error), typed);
    }
  });
});

describe("Squid's settings", () => {
  const config = (allowed: string[], hostAddresses: string[] = []) =>
    squidConfig({
      listen: '172.21.0.2',
      port: 3128,
      ownAddresses: ['172.21.0.2', '172.20.0.2'],
      hostAddresses,
      allowed: allowed.map(read),
    }).split('\n');
  const rules = (lines: string[]) => lines.filter((l) => l.startsWith('http_access'));

  it('listen on the inside address only, and close private addresses', () => {
    const lines = config([], ['203.0.113.7']);
    assert.deepEqual(
      lines.filter((l) => l.startsWith('http_port')),
      ['http_port 172.21.0.2:3128'],
    );
    assert.ok(lines.includes(`acl private dst ${PRIVATE_ADDRESSES.join(' ')}`));
    assert.ok(lines.includes('acl ports port 80 443 22'));
    assert.ok(lines.includes('acl host dst 203.0.113.7'));
    assert.deepEqual(rules(lines), [
      'http_access deny own',
      'http_access deny crowd',
      'http_access deny !ports',
      'http_access deny six',
      'http_access deny private',
      'http_access deny host',
      'http_access allow all',
    ]);
  });

  it("allow exactly the owner's addresses, after Sink's own box and before the private ones", () => {
    const lines = config(['192.168.1.20:8080', 'nas.home:5000', '*:9418']);
    assert.deepEqual(rules(lines), [
      'http_access deny own',
      'http_access deny crowd',
      'http_access allow number to0 at0',
      'http_access allow to1 at1',
      'http_access deny !ports',
      'http_access deny six',
      'http_access deny private',
      'http_access allow all',
    ]);
    for (const line of [
      'acl own dst 127.0.0.0/8 ::1/128 172.21.0.2 172.20.0.2',
      'acl to0 dst 192.168.1.20',
      'acl at0 port 8080',
      'acl to1 dstdomain -n nas.home',
      'acl at1 port 5000',
      'acl ports port 80 443 22 9418',
    ])
      assert.ok(lines.includes(line), line);
  });

  it("take the server's own addresses as before, and stop on a wrong one", () => {
    assert.deepEqual(hostAddressesFromEnv('203.0.113.7, 203.0.114.0/24 2001:db8::1'), [
      '203.0.113.7',
      '203.0.114.0/24',
      '2001:db8::1',
    ]);
    assert.deepEqual(hostAddressesFromEnv(undefined), []);
    for (const wrong of ['example.com', '1.2.3', '203.0.113.7/40', 'all\nhttp_access'])
      assert.throws(() => hostAddressesFromEnv(wrong), /SINK_HOST_ADDRESSES/);
  });
});

describe('Programs in the Workspace learn the way out', () => {
  afterEach(() => setCoreLink(null));

  it('harnesses, the Terminal and Git get it with a Workspace box, and nothing without', () => {
    const builders = [
      () => buildAllowlistedHarnessEnv({ sourceEnv: {} }),
      buildTerminalEnv,
      buildGitEnv,
    ];
    for (const build of builders) {
      setCoreLink(null);
      assert.equal(build().NODE_USE_ENV_PROXY, undefined);
      setCoreLink({ listen: '172.21.0.2', name: 'core', internetPort: INTERNET_PORT });
      const env = build();
      for (const key of ['HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy'])
        assert.equal(env[key], 'http://core:3128', key);
      // The model gateway and GitHub for Git are at Core itself, and dev servers next to the program.
      for (const key of ['NO_PROXY', 'no_proxy'])
        assert.equal(env[key], 'core,localhost,127.0.0.1,::1', key);
      assert.equal(env.NODE_USE_ENV_PROXY, '1');
      assert.match(env.JAVA_TOOL_OPTIONS ?? '', /-Dhttps\.proxyHost=core -Dhttps\.proxyPort=3128/);
    }
  });
});

describe('Sink keeps the internet gateway running', () => {
  const fake = [
    process.execPath,
    path.join(path.dirname(fileURLToPath(import.meta.url)), 'fake-squid.mjs'),
  ];
  let tmp: string;
  let port: number;
  let gateway: InternetGateway;
  const log: string[] = [];
  const make = (command: readonly string[] = fake) =>
    new InternetGateway({
      listen: '127.0.0.1',
      port,
      ownAddresses: [],
      hostAddresses: [],
      dataDir: tmp,
      runDir: tmp,
      onLog: (level, message) => log.push(`${level}: ${message}`),
      command,
    });
  const until = async (check: () => boolean) => {
    for (let i = 0; i < 200 && !check(); i += 1) await new Promise((r) => setTimeout(r, 50));
    assert.ok(check());
  };
  const pid = () => (gateway as unknown as { child: { pid: number } | null }).child?.pid;

  before(async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-internet-'));
    const server = net.createServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as AddressInfo).port;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  afterEach(() => gateway.stop());
  after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  it('starts it, starts it again when it dies, and keeps what is allowed for the next start', async () => {
    gateway = make();
    await gateway.start();
    assert.equal(gateway.isRunning, true);
    const first = pid()!;
    process.kill(first, 'SIGKILL');
    await until(() => !gateway.isRunning);
    assert.match(gateway.status().problem ?? '', /stopped \(SIGKILL\)/);
    await until(() => gateway.isRunning);
    assert.notEqual(pid(), first);

    const status = await gateway.setAllowed(['http://192.168.1.20:8000/v1', '192.168.1.20:8000']);
    assert.deepEqual([status.running, status.allowed], [true, ['192.168.1.20:8000']]);
    assert.match(
      fs.readFileSync(path.join(tmp, 'squid.conf'), 'utf8'),
      /acl to0 dst 192\.168\.1\.20\n/,
    );
    await gateway.stop();
    gateway = make();
    assert.deepEqual(gateway.status().allowed, ['192.168.1.20:8000']);
  });

  it("changes nothing when an address is wrong or Squid can't take the list", async () => {
    gateway = make();
    await gateway.start();
    await gateway.setAllowed(['192.168.1.20:8000']);
    const before_ = pid();
    await assert.rejects(gateway.setAllowed(['192.168.1.21:8000', 'nonsense']), /Add the port/);
    await assert.rejects(gateway.setAllowed('*:80'), /list of addresses/);
    await assert.rejects(gateway.setAllowed(['refused.test:80']), /can't work with these/);
    assert.deepEqual(gateway.status().allowed, ['192.168.1.20:8000']);
    assert.equal(pid(), before_, 'still the same one, never interrupted');
  });

  it('says why it is not there, allows nothing when its list is unreadable', async () => {
    fs.writeFileSync(path.join(tmp, 'network.json'), '{"allowed": ["127.0.0.1:3001"]}');
    log.length = 0;
    gateway = make(['/no/such/squid']);
    assert.deepEqual(gateway.status().allowed, []);
    assert.match(log.join('\n'), /can't be read, so none is/);
    await gateway.start();
    assert.equal(gateway.isRunning, false);
    assert.match(gateway.status().problem ?? '', /ENOENT/);
  });
});
