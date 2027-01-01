// Runs the browser tests (web/test/*-browser.mjs), each against a fake Sink of its own in a fresh folder, a few at once.
//   node web/test/run-browser-tests.mjs                     all of them (GitHub, every night)
//   node web/test/run-browser-tests.mjs --most-important    the short list below (GitHub, every pull request)
//   node web/test/run-browser-tests.mjs composer-basics providers    only these
// After `npm run build`, with PLAYWRIGHT_MODULE set as for one test by hand (docs/agents/BUILD-AND-TEST.md, "Browser tests").
// BROWSER_TESTS_AT_ONCE (3) says how many run beside each other, BROWSER_TESTS_DIR (/tmp/browser-tests) where the logs and
// pictures go, with result.json. One that fails is tried once more, alone: a busy machine is no fault of Sink. It is then named in the
// result, so a test that needs its second try every time is seen.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');

/** What a person does every day, on the computer and on the phone, in tests that take seconds. */
export const MOST_IMPORTANT = [
  // Signing in, the first minutes, a provider.
  'log-out',
  'first-start',
  'harness-sign-in',
  'providers',
  // The Chat: writing, answering, stopping, reading along.
  'composer-basics',
  'type-right-away',
  'chat-open',
  'reply',
  'follow-end',
  'approvals-on-screen',
  'approval-remembers',
  'stop-all',
  'undo-turn',
  // Files, the Code Editor, Git: nothing gets lost.
  'save-failures',
  'typing-while-saving',
  'code-editor-disk',
  'code-editor-keeps-text',
  'git-workspace',
  'uploads',
  'transfers',
  // Shortcuts, Tiles, a lost connection.
  'keyboard',
  'open-without-place',
  'tile-close',
  'connection-back',
  // The phone.
  'phone-sign-in',
  'phone-files',
  'phone-glide',
  'phone-step4',
  'phone-work-loss',
];

/** Not run here, and why. Every other test runs at night. */
export const LEFT_OUT = {
  'live-load': 'It measures speed for a person to read; nothing in it can fail.',
};

/**
 * What a test needs besides a fresh fake Sink. `sink`: settings of that fake Sink. `runs`: the test runs once with each.
 * `plain`: a second fake Sink without those settings. `models`: the stand-in own servers. `certificate`: a certificate
 * for its own https server, which the fake Sink trusts. `alone`: it needs fixed ports, or all of the machine.
 */
export const NEEDS = {
  'whats-new': { sink: { SINK_FAKE_WHATS_NEW: 'on' } },
  'new-version': { sink: { SINK_FAKE_NEW_VERSION: '1.5.0' } },
  'background-stop': { sink: { SINK_FAKE_RESUME_MS: '6000' } },
  'chat-follow': { sink: { SINK_FAKE_WORD_MS: '150' } },
  'claude-model-switch': { sink: { SINK_FAKE_REFUSE_MODEL: 'sink-signin/default' } },
  'claude-provider-effort': {
    runs: [
      {},
      {
        sink: { SINK_FAKE_NO_EFFORT_ANSWER: '1' },
        test: { SINK_FAKE_NO_EFFORT_ANSWER: '1' },
      },
    ],
  },
  'claude-providers': { sink: { SINK_FAKE_PROVIDER_CHECK_MS: '2000' } },
  'codex-providers': { sink: { SINK_FAKE_PROVIDER_CHECK_MS: '2000' } },
  'first-start': {
    runs: [
      { sink: { SINK_FAKE_NOT_INSTALLED: 'pi,codex,claude,dsh' }, test: { PART: 'none' } },
      {
        sink: { SINK_FAKE_NOT_INSTALLED: 'codex,claude,dsh', SINK_FAKE_NO_MODELS: 'pi' },
        test: { PART: 'models' },
      },
      {
        sink: { SINK_FAKE_NOT_INSTALLED: 'codex,dsh', SINK_FAKE_NO_MODELS: 'claude' },
        test: { PART: 'default' },
      },
    ],
  },
  fork: { sink: { SINK_FAKE_FORKS: 'on' } },
  'edit-message': { sink: { SINK_FAKE_FORKS: 'on' } },
  'follow-end': { sink: { SINK_FAKE_SUBAGENT_STEP_MS: '4000' } },
  'git-write-message': { sink: { SINK_FAKE_PROVIDER_CHECK_MS: '2000' } },
  'harnesses-not-installed': { sink: { SINK_FAKE_NOT_INSTALLED: 'pi,dsh' } },
  'https-proxy': {
    alone: true,
    port: 3091,
    sink: {
      SINK_TRUST_PROXY: 'true',
      SINK_ALLOWED_HOSTS: 'sink.test',
      SINK_PREVIEW_PUBLIC_PORT: '3445',
    },
  },
  'model-limits-folds': { certificate: true },
  'model-picker-search': { certificate: true },
  'network-settings': { sink: { SINK_FAKE_NETWORK: 'on' }, plain: true },
  'options-row': {
    runs: ['tile', 'narrowTile', 'rightBar', 'floating'].map((PLACE) => ({ test: { PLACE } })),
  },
  'phone-glide': { sink: { SINK_FAKE_WORD_MS: '150' } },
  'phone-push': { capture: true },
  'phone-settings-more': { sink: { SINK_FAKE_PACKAGES: 'on' } },
  'phone-usage': { sink: { SINK_FAKE_PLAN_USAGE: '47,92', SINK_FAKE_USAGE_STEP_MS: '20' } },
  'pi-providers': { sink: { SINK_FAKE_PROVIDER_CHECK_MS: '2000' } },
  'plan-usage-refresh': { sink: { SINK_FAKE_PLAN_USAGE: '47,39' } },
  // Its kept numbers have to be there before Sink starts; server/test/provider-plan-usage.test.ts checks those.
  'provider-plan-usage': { runs: [{ test: { SINK_DATA_DIR: '' } }] },
  'reply-order': { alone: true, sink: { SINK_FAKE_NARRATE_MS: '400' } },
  'restart-workspace': { sink: { SINK_FAKE_PACKAGES: 'on' } },
  'sink-install': { sink: { SINK_FAKE_PACKAGES: 'on' } },
  'sink-settings': { sink: { SINK_FAKE_PACKAGES: 'on' } },
  'slow-start': { sink: { SINK_FAKE_PACKAGES: 'on' } },
  'small-batch': { models: true },
  'subagent-fold': { sink: { SINK_FAKE_SUBAGENT_STEP_MS: '1200' } },
  'subagent-page': { sink: { SINK_FAKE_SUBAGENT_STEP_MS: '2500' } },
  'system-packages': { sink: { SINK_FAKE_PACKAGES: 'on' }, plain: true },
  'thinking-open': { sink: { SINK_FAKE_NARRATE_MS: '1500' } },
  'theme-switch': { sink: { SINK_FAKE_PACKAGES: 'on' } },
  'usage-sources': { sink: { SINK_FAKE_PLAN_USAGE: '47,39' } },
  'usage-tokens': { sink: { SINK_FAKE_USAGE_STEP_MS: '20' } },
  'waiting-and-failed-steps': { sink: { SINK_FAKE_NARRATE_MS: '1000' } },
};

export const allTests = () =>
  fs
    .readdirSync(here)
    .filter((f) => f.endsWith('-browser.mjs'))
    .map((f) => f.slice(0, -'-browser.mjs'.length));

const TEST_LIMIT_MS = 10 * 60_000;
const out = path.resolve(process.env.BROWSER_TESTS_DIR ?? '/tmp/browser-tests');

/** Starts a program that writes to `log`; `ended` gives its exit code (or null when it was stopped). */
function start(args, env, log) {
  const file = fs.openSync(log, 'a');
  const child = spawn(process.execPath, args, {
    cwd: root,
    env: { ...process.env, ...env },
    stdio: ['ignore', file, file],
    detached: true,
  });
  fs.closeSync(file);
  const ended = new Promise((resolve) => child.once('exit', (code) => resolve(code)));
  return {
    ended,
    async stop() {
      try {
        process.kill(-child.pid, 'SIGTERM');
      } catch {
        return; // It ended by itself.
      }
      const late = setTimeout(() => process.kill(-child.pid, 'SIGKILL'), 5_000);
      await ended;
      clearTimeout(late);
    },
  };
}

const done = (program, args) =>
  new Promise((resolve, reject) =>
    spawn(program, args, { stdio: 'ignore' })
      .once('error', reject)
      .once('exit', (code) =>
        code === 0 ? resolve() : reject(new Error(`${program} ended with ${code}`)),
      ),
  );

async function startSink(dir, port, env, log) {
  fs.mkdirSync(dir, { recursive: true });
  const sink = start(
    ['--import', 'tsx', 'server/test/fake-server.ts', dir, String(port)],
    env,
    log,
  );
  for (let i = 0; i < 300; i += 1) {
    try {
      if ((await fetch(`http://127.0.0.1:${port}/api/health`)).ok) return sink;
    } catch {
      // Not there yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  await sink.stop();
  throw new Error(`The fake Sink did not start; its log: ${log}`);
}

/** The folder a test opens as its project: the one it names itself, made here when the fake Sink has none like it. */
async function projectFor(name, projects) {
  const test = fs.readFileSync(path.join(here, `${name}-browser.mjs`), 'utf8');
  const wanted = /SINK_PROJECT \?\? '[^']*\/([\w-]+)'/.exec(test)?.[1] ?? 'demo-project';
  const folder = path.join(projects, wanted);
  if (fs.existsSync(folder)) return folder;
  fs.mkdirSync(folder, { recursive: true });
  await done('git', ['init', '--quiet', folder]);
  const who = ['-c', 'user.name=Test', '-c', 'user.email=test@example.com'];
  await done('git', ['-C', folder, ...who, 'commit', '--quiet', '--allow-empty', '-m', 'first']);
  return folder;
}

async function makeCertificate(dir) {
  const key = path.join(dir, 'folds-key.pem');
  const cert = path.join(dir, 'folds-cert.pem');
  const args = 'req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=127.0.0.1 -addext';
  const files = ['-keyout', key, '-out', cert];
  await done('openssl', [...args.split(' '), 'subjectAltName=IP:127.0.0.1', ...files]);
  return cert;
}

/** One test, once, on its own fake Sink. Answers whether it passed; what it said is in `dir`. */
async function runOnce(name, need, run, dir, port) {
  fs.rmSync(dir, { recursive: true, force: true });
  const shots = path.join(dir, 'pictures');
  fs.mkdirSync(shots, { recursive: true });
  const data = path.join(dir, 'sink');
  const started = [];
  const sinkEnv = { ...need.sink, ...run.sink };
  const testEnv = { ...run.test };
  const log = path.join(dir, 'test.log');
  try {
    if (need.certificate) {
      sinkEnv.NODE_EXTRA_CA_CERTS = await makeCertificate(dir);
      testEnv.CERT_DIR = dir;
    }
    if (need.capture) {
      sinkEnv.SINK_FAKE_PUSH_CAPTURE = path.join(dir, 'push.json');
      testEnv.SINK_FAKE_PUSH_CAPTURE = sinkEnv.SINK_FAKE_PUSH_CAPTURE;
    }
    if (need.models) {
      const at = String(port + 6);
      started.push(
        start(['server/test/fake-model-servers.mjs', at], {}, path.join(dir, 'models.log')),
      );
      testEnv.FAKE_MODEL_URL = `http://127.0.0.1:${at}`;
    }
    started.push(await startSink(data, port, sinkEnv, path.join(dir, 'sink.log')));
    if (need.plain) {
      started.push(
        await startSink(path.join(dir, 'plain'), port + 10, {}, path.join(dir, 'plain.log')),
      );
      testEnv.SINK_PLAIN_URL = `http://127.0.0.1:${port + 10}`;
    }
    const test = start(
      [`web/test/${name}-browser.mjs`],
      {
        SINK_URL: `http://127.0.0.1:${port}`,
        SINK_FAKE_DIR: data,
        SINK_STORAGE_DIR: data,
        SINK_DATA_DIR: path.join(data, 'data'),
        SINK_PROJECTS_DIR: path.join(data, 'projects'),
        SINK_PROJECT: await projectFor(name, path.join(data, 'projects')),
        SINK_TEST_PORT: String(port + 14),
        FAKE_MODEL_PORT: String(port + 7),
        SHOTS_DIR: shots,
        SINK_SCREENSHOTS: shots,
        ...testEnv,
      },
      log,
    );
    let late = false;
    const timer = setTimeout(() => {
      late = true;
      void test.stop();
    }, TEST_LIMIT_MS);
    const code = await test.ended;
    clearTimeout(timer);
    if (late)
      fs.appendFileSync(log, `\nStopped: not done after ${TEST_LIMIT_MS / 60_000} minutes.\n`);
    return code === 0;
  } catch (err) {
    fs.appendFileSync(log, `\n${err?.stack ?? err}\n`);
    return false;
  } finally {
    for (const program of started) await program.stop();
    fs.rmSync(data, { recursive: true, force: true });
    fs.rmSync(path.join(dir, 'plain'), { recursive: true, force: true });
  }
}

async function runTest(name, port, again = '') {
  const need = NEEDS[name] ?? {};
  const runs = need.runs ?? [{}];
  const at = Date.now();
  let failedLog = null;
  for (const [i, run] of runs.entries()) {
    const dir = path.join(out, name + (runs.length > 1 ? `-${i + 1}` : '') + again);
    if (await runOnce(name, need, run, dir, need.port ?? port)) continue;
    failedLog = path.join(dir, 'test.log');
    break;
  }
  const seconds = Math.round((Date.now() - at) / 1000);
  console.log(`${failedLog ? 'FAILED' : 'ok    '} ${name} (${seconds} s)`);
  return { name, failedLog };
}

async function main(args) {
  const known = allTests();
  const names = args.filter((a) => !a.startsWith('--'));
  const unknown = names.filter((n) => !known.includes(n));
  if (unknown.length) throw new Error(`No such browser test: ${unknown.join(', ')}`);
  const picked = names.length
    ? names
    : args.includes('--most-important')
      ? MOST_IMPORTANT
      : known.filter((n) => !(n in LEFT_OUT));

  const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
  // Most tests start the browser at this path; without it they look for a Google Chrome.
  process.env.CHROME_PATH ??= chromium.executablePath();
  fs.mkdirSync(out, { recursive: true });

  const together = picked.filter((n) => !NEEDS[n]?.alone);
  const failed = [];
  const atOnce = Number(process.env.BROWSER_TESTS_AT_ONCE ?? 3);
  await Promise.all(
    Array.from({ length: atOnce }, async (_, slot) => {
      for (let name = together.shift(); name; name = together.shift()) {
        const result = await runTest(name, 3200 + slot * 20);
        if (result.failedLog) failed.push(result);
      }
    }),
  );
  for (const name of picked.filter((n) => NEEDS[n]?.alone)) {
    const result = await runTest(name, 3200);
    if (result.failedLog) failed.push(result);
  }

  const said = (log) => fs.readFileSync(log, 'utf8').trim().split('\n').slice(-25).join('\n');
  const broken = [];
  const secondTry = [];
  if (failed.length) console.log('\nOnce more, one at a time:');
  for (const { name, failedLog } of failed) {
    const again = await runTest(name, 3200, '-again');
    if (again.failedLog) broken.push({ name, output: said(again.failedLog) });
    else secondTry.push({ name, output: said(failedLog) });
  }
  // For the nightly report (.github/ci/browser-tests-report.mjs).
  const result = { ran: picked.length, broken, secondTry };
  fs.writeFileSync(path.join(out, 'result.json'), JSON.stringify(result, null, 2));
  for (const { name, output } of secondTry)
    console.log(`\n--- ${name} passed only at its second try. The first said:\n${output}`);
  for (const { name, output } of broken) console.log(`\n--- ${name} FAILED:\n${output}`);
  const namesOf = (tests) => tests.map((t) => t.name).join(', ');
  console.log(
    `\n${picked.length} browser tests: ${picked.length - broken.length} passed` +
      (secondTry.length
        ? `, ${secondTry.length} of them at the second try (${namesOf(secondTry)})`
        : '') +
      (broken.length ? `, ${broken.length} FAILED (${namesOf(broken)})` : ''),
  );
  return broken.length ? 1 : 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err) => {
      console.error(err);
      process.exit(2);
    },
  );
