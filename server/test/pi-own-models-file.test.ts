import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { promisify } from 'node:util';
import { getPiAgentDir, getSinkGeneratedDir } from '../src/agents/paths.js';
import { createPiConnector } from '../src/connectors/pi.js';
import {
  PI_FORMATS,
  piModelsFileSinkNames,
  writePiProvidersFile,
} from '../src/connectors/pi-models-config.js';
import sinkProviders, {
  PI_MODEL_DEFAULTS,
  SINK_PI_PROVIDERS_ENV,
} from '../src/connectors/pi-extensions/sink-providers.js';
import { issueHarnessPass, passKeys } from '../src/connectors/harness-providers.js';
import type { HarnessConnector, HarnessProvider } from '../src/connectors/types.js';
import { turnContext, withEnv, writeFakePi } from './fake-harnesses.js';
import {
  createTestWorkspace,
  defaultLiteLLMRuntime,
  testProvider,
  type TestWorkspace,
} from './test-helpers.js';

// Review M3 re-check, the critical finding (docs/WORK/REVIEW-M3-RECHECK.md): Sink deleted the owner's own Pi providers named
// `litellm` or `sink-…` from Pi's models file, and wrote `providers: null` over. GPT's second re-check found the
// one-time tidy that followed still removed the owner's providers that looked like Sink's, could write over a copy,
// and swept files by name. Now Pi's models file is the owner's alone: Sink never writes it, not even to take out what an
// older Sink may have put there. Sink's providers reach each Pi it starts through Sink's own Pi add-on, which reads a
// providers file of that Pi's own, made new in Sink's own folder and removed (only if unchanged) once that Pi ended.

const opened: HarnessConnector[] = [];
after(async () => {
  for (const c of opened) await c.closeAllProcesses?.().catch(() => undefined);
});

async function withWorkspace(run: (ws: TestWorkspace) => Promise<void>): Promise<void> {
  const ws = createTestWorkspace();
  try {
    await run(ws);
  } finally {
    ws.cleanup();
  }
}

const tmp = (name: string) => fs.mkdtempSync(path.join(os.tmpdir(), `sink-${name}-`));

const allow = { permissionModes: { piPermissions: 'allow' as const } };

/** The reviewer's file: the owner's own providers, named the way Sink once named its own. */
const OWNERS_FILE = `${JSON.stringify(
  {
    $schema: 'https://example.invalid/pi-models.json',
    providers: {
      litellm: {
        baseUrl: 'http://127.0.0.1:4000/v1',
        api: 'openai-completions',
        apiKey: 'LITELLM_MASTER_KEY_LITERAL',
        models: [{ id: 'my-local-model' }],
      },
      'sink-personal': {
        baseUrl: 'https://example.invalid/v1',
        api: 'openai-completions',
        apiKey: '$PERSONAL_KEY',
        models: [{ id: 'personal-model' }],
      },
      mine: { baseUrl: 'http://mine:1234/v1', api: 'openai-completions', models: [] },
    },
  },
  null,
  2,
)}\n`;

function piFor(ws: TestWorkspace): HarnessConnector {
  const pi = createPiConnector({
    dataDir: ws.dataDir,
    harnessesDir: ws.harnessesDir,
    litellm: () => defaultLiteLLMRuntime({ providers: [testProvider()] }),
  });
  opened.push(pi);
  return pi;
}

describe("Pi's models file is the owner's (review M3 re-check, the critical finding)", () => {
  it("GPT's case: the owner's `litellm` and `sink-personal` survive a Pi check and a chat, byte for byte", () =>
    withWorkspace(async (ws) => {
      const dir = getPiAgentDir(ws.dataDir);
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, 'models.json');
      fs.writeFileSync(file, OWNERS_FILE);
      const fake = writeFakePi(ws);
      await withEnv({ SINK_PI_BIN: fake.bin }, async () => {
        const pi = piFor(ws);
        const litellm = defaultLiteLLMRuntime({ providers: [testProvider()] });
        await pi.checkHealth(litellm, { dataDir: ws.dataDir, harnessesDir: ws.harnessesDir });
        const project = await ws.store.createNewProject('own-file');
        await pi.sendTurn(
          turnContext(ws, project, { ...allow, model: 'sink-box-1/qwen', litellm }),
        );
      });
      assert.equal(fs.readFileSync(file, 'utf8'), OWNERS_FILE);
    }));

  it('leaves `providers: null`, and any other file, exactly as the owner wrote it', () =>
    withWorkspace(async (ws) => {
      const dir = getPiAgentDir(ws.dataDir);
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, 'models.json');
      const fake = writeFakePi(ws);
      for (const text of [
        '{"providers":null}\n',
        '{ "providers": { "mine": { "baseUrl": "http://mine/v1" }, } }',
        '[1, 2]',
      ]) {
        fs.writeFileSync(file, text);
        await withEnv({ SINK_PI_BIN: fake.bin }, async () => {
          const pi = piFor(ws);
          await pi.checkHealth(defaultLiteLLMRuntime({ providers: [testProvider()] }), {
            dataDir: ws.dataDir,
            harnessesDir: ws.harnessesDir,
          });
          const project = await ws.store.createNewProject(`odd-${text.length}`);
          await pi.sendTurn(turnContext(ws, project, { ...allow, model: 'sink-box-1/qwen' }));
          await pi.closeAllProcesses?.();
        });
        assert.equal(fs.readFileSync(file, 'utf8'), text);
      }
    }));

  it("gives each Pi Sink's providers through Sink's add-on and Sink's own file, also with no models file", () =>
    withWorkspace(async (ws) => {
      const fake = writeFakePi(ws);
      await withEnv({ SINK_PI_BIN: fake.bin }, async () => {
        const pi = piFor(ws);
        const project = await ws.store.createNewProject('addon');
        await pi.sendTurn(turnContext(ws, project, { ...allow, model: 'sink-box-1/qwen' }));
      });
      const [start] = fake.starts();
      const e = start.args.indexOf('-e');
      assert.ok(e >= 0, 'Pi is started with an add-on');
      assert.match(start.args[e + 1], /pi-extensions[/\\]sink-providers\.(ts|js)$/);
      // In Sink's own folder for generated files, never in Pi's (GPT's fourth M3 re-check).
      assert.match(
        path.relative(getSinkGeneratedDir(ws.dataDir), start.providersFile ?? ''),
        /^sink-[0-9a-f]{16}[/\\]pi-providers-[0-9a-f]{16}\.json$/,
      );
      const providers = (start.providers as { providers: Record<string, Record<string, unknown>> })
        .providers;
      assert.deepEqual(Object.keys(providers), ['sink-box-1']);
      assert.equal(providers['sink-box-1'].apiKey, '$SINK_PROVIDER_KEY_BOX_1');
      assert.ok(
        !fs.existsSync(path.join(getPiAgentDir(ws.dataDir), 'models.json')),
        'no models file is made',
      );
    }));
});

describe("Sink's providers file", () => {
  it('is shared by Pis started with the same providers, holds no key, and is never removed', () =>
    withWorkspace(async (ws) => {
      const fake = writeFakePi(ws);
      await withEnv({ SINK_PI_BIN: fake.bin }, async () => {
        const pi = piFor(ws);
        for (const name of ['one', 'two']) {
          const project = await ws.store.createNewProject(name);
          await pi.sendTurn(turnContext(ws, project, { ...allow, model: 'sink-box-1/qwen' }));
        }
        const starts = fake.starts();
        const files = starts.map((start) => start.providersFile ?? '');
        assert.equal(files.length, 2);
        // The same providers share one file; other providers (here: each test chat has a gateway of its own) another.
        const texts = starts.map((start) => JSON.stringify(start.providers));
        assert.equal(files[0] === files[1], texts[0] === texts[1]);
        // What each Pi read from its file when it started.
        for (const start of starts) {
          assert.ok(start.providers, 'read at the start');
          assert.ok(!JSON.stringify(start.providers).includes('sk-box-test-key'), 'no key in it');
        }
        await pi.closeAllProcesses?.();
        await new Promise((resolve) => setTimeout(resolve, 300));
        assert.ok(fs.existsSync(files[0]!), 'Sink never deletes in a harness folder');
      });
    }));

  it("GPT's third re-check, critical 2: an edit to the file is never lost (Sink doesn't delete it, and starts another)", async () => {
    const dataDir = tmp('pi-data');
    const runtime = defaultLiteLLMRuntime({ providers: [testProvider()] });
    const made = await writePiProvidersFile(dataDir, runtime);
    fs.writeFileSync(made, 'the owner’s notes');
    const next = await writePiProvidersFile(dataDir, runtime);
    assert.notEqual(next, made);
    assert.equal(fs.readFileSync(made, 'utf8'), 'the owner’s notes');
  });

  it("GPT's case: files and folders that look like Sink's but that Sink didn't make are never touched", () =>
    withWorkspace(async (ws) => {
      const dir = getPiAgentDir(ws.dataDir);
      // Where older Sinks kept their files, and a folder named like Sink's own: the owner's notes in each.
      const theirs = [
        path.join(dir, 'sink-providers', 'providers-0123456789abcdef.json'),
        path.join(dir, 'sink-providers', 'models-file-tidied.json'),
        path.join(dir, 'sink', 'notes.txt'),
        path.join(dir, 'sink-0123456789abcdef', 'providers-0123456789abcdef.json'),
        path.join(dir, 'models.json.before-sink-tidy-0123456789ab'),
      ];
      for (const file of theirs) {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, `notes in ${path.basename(file)}`);
      }
      const fake = writeFakePi(ws);
      await withEnv({ SINK_PI_BIN: fake.bin }, async () => {
        const pi = piFor(ws);
        const project = await ws.store.createNewProject('look-alikes');
        await pi.sendTurn(turnContext(ws, project, { ...allow, model: 'sink-box-1/qwen' }));
        await pi.closeAllProcesses?.();
      });
      for (const file of theirs)
        assert.equal(fs.readFileSync(file, 'utf8'), `notes in ${path.basename(file)}`, file);
    }));
});

describe("Pi's models file: nothing in it is ever removed", () => {
  it("GPT's cases: an exact copy of an old Sink entry, `__proto__` and `mine` all stay, byte for byte", () =>
    withWorkspace(async (ws) => {
      const dir = getPiAgentDir(ws.dataDir);
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, 'models.json');
      // Exactly the shape older Sinks wrote, so nothing but a guess could tell it from one of them.
      const text =
        '{"providers":{"litellm":{"baseUrl":"https://example.invalid/v1","api":"openai-completions",' +
        '"apiKey":"$LITELLM_API_KEY","models":[{"id":"mine","name":"mine","contextWindow":45678}]},' +
        '"__proto__":{"baseUrl":"x"},"mine":{"baseUrl":"y"},' +
        '"sink-gone":{"baseUrl":"http://10.0.0.5:8000/v1","api":"openai-completions","apiKey":"$SINK_PROVIDER_KEY_GONE","models":[]}}}';
      fs.writeFileSync(file, text);
      const fake = writeFakePi(ws);
      await withEnv({ SINK_PI_BIN: fake.bin }, async () => {
        const pi = piFor(ws);
        await pi.checkHealth(defaultLiteLLMRuntime({ providers: [testProvider()] }), {
          dataDir: ws.dataDir,
          harnessesDir: ws.harnessesDir,
        });
        const project = await ws.store.createNewProject('exact-copy');
        await pi.sendTurn(turnContext(ws, project, { ...allow, model: 'sink-box-1/qwen' }));
        await pi.closeAllProcesses?.();
      });
      assert.equal(fs.readFileSync(file, 'utf8'), text);
      assert.deepEqual(
        fs.readdirSync(dir).filter((name) => name.startsWith('models.json')),
        ['models.json'],
        'no copies made either',
      );
    }));
});

describe("Pi's card: the owner's providers with Sink's names", () => {
  it('names them, and says when one has the name of a Sink provider', () =>
    withWorkspace(async (ws) => {
      const dir = getPiAgentDir(ws.dataDir);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(
        path.join(dir, 'models.json'),
        JSON.stringify({
          providers: {
            'sink-box-1': { baseUrl: 'x' },
            mine: { baseUrl: 'y' },
            // Exactly as an older Sink wrote it: still named, since nothing proves who wrote it.
            'sink-gone': {
              baseUrl: 'http://10.0.0.5:8000/v1',
              api: 'openai-completions',
              apiKey: '$SINK_PROVIDER_KEY_GONE',
              models: [],
            },
          },
        }),
      );
      const names = await piModelsFileSinkNames(dir, [testProvider()]);
      assert.deepEqual(names.named, ['sink-box-1', 'sink-gone']);
      assert.deepEqual(names.clashes, ['sink-box-1']);
      const pi = piFor(ws);
      const status = await pi.checkHealth(defaultLiteLLMRuntime({ providers: [testProvider()] }), {
        dataDir: ws.dataDir,
        harnessesDir: ws.harnessesDir,
      });
      const warning = status.warnings.find((w) => w.id === 'pi-models-file-names');
      assert.match(warning?.detail ?? '', /"sink-box-1".*Pi uses Sink's provider instead of yours/);
    }));
});

describe("Sink's Pi add-on", () => {
  const entry = {
    baseUrl: 'http://127.0.0.1:1/gw/p/box-1/openai',
    api: 'openai-completions',
    apiKey: '$SINK_PROVIDER_KEY_BOX_1',
    compat: { supportsStore: false },
    models: [{ id: 'qwen', name: 'qwen', contextWindow: 32768 }],
  };

  function load(fileText: string | null): Array<[string, Record<string, unknown>]> {
    const registered: Array<[string, Record<string, unknown>]> = [];
    const dir = tmp('pi-addon');
    const file = path.join(dir, 'providers.json');
    if (fileText !== null) fs.writeFileSync(file, fileText);
    const saved = process.env[SINK_PI_PROVIDERS_ENV];
    process.env[SINK_PI_PROVIDERS_ENV] = file;
    try {
      sinkProviders({ registerProvider: (name, config) => registered.push([name, config]) });
    } finally {
      if (saved === undefined) delete process.env[SINK_PI_PROVIDERS_ENV];
      else process.env[SINK_PI_PROVIDERS_ENV] = saved;
    }
    return registered;
  }

  it("registers each provider with Pi's own defaults for what the provider didn't report", () => {
    const [[name, config]] = load(JSON.stringify({ providers: { 'sink-box-1': entry } }));
    assert.equal(name, 'sink-box-1');
    assert.deepEqual(config, {
      baseUrl: entry.baseUrl,
      api: entry.api,
      apiKey: entry.apiKey,
      models: [
        {
          ...PI_MODEL_DEFAULTS,
          input: ['text'],
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
          id: 'qwen',
          name: 'qwen',
          contextWindow: 32768,
          compat: { supportsStore: false },
        },
      ],
    });
  });

  it("says so when Sink's file can't be read, and does nothing when Sink didn't start this Pi", () => {
    assert.throws(() => load(null), /Sink's providers file .* can't be read/);
    assert.throws(() => load('{"providers": []}'), /has no providers/);
    const registered: unknown[] = [];
    const saved = process.env[SINK_PI_PROVIDERS_ENV];
    delete process.env[SINK_PI_PROVIDERS_ENV];
    try {
      sinkProviders({ registerProvider: (...args) => registered.push(args) });
    } finally {
      if (saved !== undefined) process.env[SINK_PI_PROVIDERS_ENV] = saved;
    }
    assert.deepEqual(registered, []);
  });
});

describe('The real Pi with Sink’s add-on', () => {
  const piBin = path.resolve('node_modules', '.bin', 'pi');
  const addon = path.resolve('server', 'src', 'connectors', 'pi-extensions', 'sink-providers.ts');
  /** Runs Pi with nothing to read on its input (with `-p`, Pi waits for the input to end). */
  const run = (bin: string, args: string[], opts: { env: NodeJS.ProcessEnv; timeout: number }) => {
    const running = promisify(execFile)(bin, args, opts);
    running.child.stdin?.end();
    return running;
  };

  it("offers the owner's providers and Sink's, and asks Sink's through the gateway with Pi's pass", async () => {
    // A provider that answers every chat with "pong", and notes what it was asked.
    const asked: Array<{ auth?: string; body: Record<string, unknown> }> = [];
    const server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c: Buffer) => (body += c.toString()));
      req.on('end', () => {
        asked.push({
          auth: req.headers.authorization,
          body: JSON.parse(body || '{}') as Record<string, unknown>,
        });
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        const chunk = (choice: object, extra: object = {}) =>
          res.write(
            `data: ${JSON.stringify({ id: '1', object: 'chat.completion.chunk', created: 1, model: 'qwen', choices: [{ index: 0, ...choice }], ...extra })}\n\n`,
          );
        chunk({ delta: { role: 'assistant', content: 'pong' }, finish_reason: null });
        chunk(
          { delta: {}, finish_reason: 'stop' },
          { usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } },
        );
        res.end('data: [DONE]\n\n');
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    try {
      const provider: HarnessProvider = testProvider({
        address: `http://127.0.0.1:${port}/v1`,
        models: { openai: [{ name: 'qwen', contextWindow: 32768 }] },
      });
      const litellm = defaultLiteLLMRuntime({ providers: [provider] });
      const dir = tmp('pi-real');
      fs.writeFileSync(path.join(dir, 'models.json'), OWNERS_FILE);
      const providersFile = await writePiProvidersFile(tmp('pi-real-data'), litellm);
      const pass = issueHarnessPass(litellm, 'Pi', PI_FORMATS);
      const env = {
        PATH: process.env.PATH ?? '',
        HOME: dir,
        PI_CODING_AGENT_DIR: dir,
        // Pi offers a provider only when its key is there: the owner's key for their own provider.
        PERSONAL_KEY: 'owners-own-key',
        [SINK_PI_PROVIDERS_ENV]: providersFile,
        ...passKeys(litellm.providers, PI_FORMATS, pass.pass),
      };
      const common = ['--no-extensions', '-e', addon];
      const listed = await run(piBin, [...common, '--list-models'], { env, timeout: 60_000 });
      const rows = listed.stdout
        .split('\n')
        .map((line) => line.trim().split(/\s+/).slice(0, 2).join(' '));
      for (const row of [
        'litellm my-local-model',
        'sink-personal personal-model',
        'sink-box-1 qwen',
      ])
        assert.ok(rows.includes(row), `${row} offered:\n${listed.stdout.slice(0, 400)}`);

      const answered = await run(
        piBin,
        [...common, '--no-session', '-p', '--model', 'sink-box-1/qwen', 'ping'],
        { env, timeout: 60_000 },
      );
      assert.match(answered.stdout, /pong/);
      assert.equal(asked.length, 1);
      // The gateway put the provider's own key in place of Pi's pass, and Pi sent no `store` (Google refused it).
      assert.equal(asked[0].auth, 'Bearer sk-box-test-key');
      assert.equal('store' in asked[0].body, false);
      assert.equal(asked[0].body.model, 'qwen');
      pass.revoke();
      assert.equal(fs.readFileSync(path.join(dir, 'models.json'), 'utf8'), OWNERS_FILE);
    } finally {
      server.close();
    }
  });
});
