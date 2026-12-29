import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  CLAUDE_SDK,
  ClaudeSdkMissingError,
  createClaudeSdkDownload,
  TRY_AGAIN_MS,
  type ClaudeSdkFile,
} from '../src/connectors/claude/sdk-download.js';
import { createClaudeConnector } from '../src/connectors/claude.js';
import type { HarnessHealth } from '../src/connectors/types.js';
import { claudeProjectsDir } from '../src/connectors/claude/session-store.js';
import {
  createMockConnector,
  createTestSessionManager,
  createTestWorkspace,
  defaultLiteLLMRuntime,
  waitFor,
  type TestWorkspace,
} from './test-helpers.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

describe('Anthropic’s Agent SDK, downloaded by Sink', () => {
  let ws: TestWorkspace;
  let server: http.Server;
  let asked: number;
  let answer: { status: number; body: Buffer };
  let sdk: ClaudeSdkFile;
  let dataDir: string;
  let ran: string;
  const oldHome = process.env.CLAUDE_CONFIG_DIR;

  /** A package file as npm serves it. */
  const pack = (code: string): Buffer => {
    const dir = fs.mkdtempSync(path.join(ws.rootDir, 'pack-'));
    fs.mkdirSync(path.join(dir, 'package'));
    for (const [name, text] of [
      ['package.json', JSON.stringify({ version: '1.2.3', type: 'module' })],
      ['sdk.mjs', code],
      ['LICENSE.md', 'all rights reserved'],
      ['README.md', 'readme'],
      ['more.mjs', 'not needed'],
    ])
      fs.writeFileSync(path.join(dir, 'package', name!), text!);
    return execFileSync('tar', ['-czf', '-', '-C', dir, 'package']);
  };
  const fingerprint = (bytes: Buffer) =>
    `sha512-${crypto.createHash('sha512').update(bytes).digest('base64')}`;
  const home = () => path.join(dataDir, 'claude-agent-sdk');

  beforeEach(async () => {
    ws = createTestWorkspace();
    dataDir = path.join(ws.rootDir, 'sink-data');
    fs.mkdirSync(dataDir);
    ran = `__sdkRan_${path.basename(ws.rootDir)}`;
    asked = 0;
    answer = {
      status: 200,
      body: pack(`globalThis['${ran}'] = 'good'; export function query() {}`),
    };
    server = http.createServer((_req, res) => {
      asked += 1;
      res.writeHead(answer.status).end(answer.body);
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const { port } = server.address() as AddressInfo;
    sdk = {
      version: '1.2.3',
      integrity: fingerprint(answer.body),
      url: `http://127.0.0.1:${port}/sdk.tgz`,
    };
  });
  afterEach(() => {
    mock.timers.reset();
    server.close();
    if (oldHome === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = oldHome;
    ws.cleanup();
  });

  it('names the version and fingerprint the tests run with', () => {
    const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
    const { version, integrity } = lock.packages['node_modules/@anthropic-ai/claude-agent-sdk'];
    assert.deepEqual(CLAUDE_SDK, { version, integrity });
  });

  it('is downloaded once, and only Sink can open it', async () => {
    const download = createClaudeSdkDownload(dataDir, sdk);
    const [one, two] = await Promise.all([download.folder(), download.folder()]);
    assert.equal(one, two);
    assert.equal(asked, 1);
    assert.deepEqual(fs.readdirSync(one).sort(), [
      'LICENSE.md',
      'README.md',
      'package.json',
      'sdk.mjs',
    ]);
    assert.equal(fs.statSync(home()).mode & 0o777, 0o700);
    // The next start of Sink uses the kept file.
    await createClaudeSdkDownload(dataDir, sdk).folder();
    assert.equal(asked, 1);
  });

  it('a wrong file is never kept or unpacked', async () => {
    answer.body = pack('globalThis.planted = true;');
    await assert.rejects(createClaudeSdkDownload(dataDir, sdk).folder(), /isn’t the one/);
    assert.deepEqual(fs.readdirSync(home()), []);
  });

  it('a kept file that was changed is downloaded again, and unpacked files are made new', async () => {
    const folder = await createClaudeSdkDownload(dataDir, sdk).folder();
    fs.writeFileSync(path.join(folder, 'sdk.mjs'), 'changed');
    fs.writeFileSync(path.join(folder, 'extra.mjs'), 'planted');
    await createClaudeSdkDownload(dataDir, sdk).folder();
    assert.equal(asked, 1);
    assert.match(fs.readFileSync(path.join(folder, 'sdk.mjs'), 'utf8'), /good/);
    assert.equal(fs.existsSync(path.join(folder, 'extra.mjs')), false);
    fs.appendFileSync(path.join(home(), '1.2.3.tgz'), 'x');
    await createClaudeSdkDownload(dataDir, sdk).folder();
    assert.equal(asked, 2);
  });

  it('a new Sink with another version takes that one and drops the old one', async () => {
    await createClaudeSdkDownload(dataDir, sdk).folder();
    await createClaudeSdkDownload(dataDir, { ...sdk, version: '1.2.4' }).folder();
    assert.deepEqual(fs.readdirSync(home()).sort(), ['1.2.4', '1.2.4.tgz']);
  });

  it('after a failure npm is asked again only a minute later, or at once on Install', async () => {
    mock.timers.enable({ apis: ['Date'], now: Date.now() });
    const download = createClaudeSdkDownload(dataDir, sdk);
    answer.status = 503;
    await assert.rejects(download.folder(), ClaudeSdkMissingError);
    await assert.rejects(download.folder(), /npm answered 503/);
    assert.equal(asked, 1);
    download.tryAgainNow();
    await assert.rejects(download.folder());
    assert.equal(asked, 2);
    answer.status = 200;
    mock.timers.tick(TRY_AGAIN_MS);
    await download.folder();
    assert.equal(asked, 3);
  });

  const connector = () =>
    createClaudeConnector({
      dataDir,
      harnessesDir: ws.harnessesDir,
      litellm: () => defaultLiteLLMRuntime(),
      sdkDownloadForTests: sdk,
    });
  const installClaude = () => {
    const bin = path.join(ws.harnessesDir, 'node_modules', '.bin');
    fs.mkdirSync(bin, { recursive: true });
    fs.writeFileSync(path.join(bin, 'claude'), '#!/bin/sh\necho "2.1.357 (Claude Code)"\n', {
      mode: 0o755,
    });
  };
  const health = (claude: ReturnType<typeof connector>): Promise<HarnessHealth> =>
    claude.checkHealth(defaultLiteLLMRuntime(), { dataDir, harnessesDir: ws.harnessesDir });

  it('without Claude Code nothing of it is downloaded, by the check or the list of chats', async () => {
    process.env.CLAUDE_CONFIG_DIR = path.join(ws.dataDir, 'no-claude');
    const claude = connector();
    // A `claude` outside Sink on the test machine would count as installed.
    const path0 = process.env.PATH;
    process.env.PATH = '/usr/bin:/bin';
    try {
      const status = await health(claude);
      assert.equal(status.connectionState, 'not_installed');
      assert.deepEqual(await claude.listSessions(ws.projectsDir, { dataDir }), []);
    } finally {
      process.env.PATH = path0;
    }
    assert.equal(asked, 0);
    assert.equal(fs.existsSync(home()), false);
  });

  it('a Sink that already has Claude Code gets it at the first check', async () => {
    installClaude();
    const status = await health(connector());
    assert.equal(asked, 1);
    assert.equal(status.installed, true);
    assert.notEqual(status.statusLabel, 'Not ready');
    assert.match(status.installSource ?? '', /SDK 1\.2\.3/);
    assert.equal((globalThis as Record<string, unknown>)[ran], 'good');
  });

  it('when it can’t be had, the card says so, and chats aren’t called broken', async () => {
    installClaude();
    process.env.CLAUDE_CONFIG_DIR = path.join(ws.dataDir, 'claude');
    fs.mkdirSync(claudeProjectsDir(), { recursive: true });
    answer.status = 503;
    const claude = connector();
    const status = await health(claude);
    assert.equal(status.installed, true);
    assert.equal(status.connectionState, 'disconnected');
    assert.match(status.disconnectReason ?? '', /couldn’t download it from npm.*tries again/);
    assert.equal(status.checkAgainMs, TRY_AGAIN_MS);
    assert.deepEqual(await claude.listSessions(ws.projectsDir, { dataDir }), []);
  });

  it('Sink checks a harness again by itself when it says when', async () => {
    let checks = 0;
    const claude = Object.assign(createMockConnector('claude'), {
      checkHealth: async (): Promise<HarnessHealth> => {
        checks += 1;
        const card = await createMockConnector('claude').checkHealth({} as never);
        return checks === 1
          ? { ...card, connectionState: 'disconnected', checkAgainMs: 30 }
          : { ...card, connectionState: 'connected' };
      },
    });
    const sm = createTestSessionManager(ws, { claude });
    await sm.refreshHarnessStatuses(false);
    const card = () => sm.getHarnessStatuses().find((h) => h.id === 'claude')!;
    assert.equal(card().connectionState, 'disconnected');
    assert.equal('checkAgainMs' in card(), false, 'the screen gets only the card');
    await waitFor(() => card().connectionState === 'connected');
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(checks, 2);
  });
});
