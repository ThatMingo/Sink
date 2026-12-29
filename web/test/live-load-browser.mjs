// From the repo root after build, PLAYWRIGHT_MODULE set as usual:
// node web/test/live-load-browser.mjs 95 (or 500). Use an idle Mac or Linux host.
// CPU is seconds of CPU per wall second (100% = one core). RSS is sampled
// across each process tree, so shared pages may be counted more than once.
import assert from 'node:assert/strict';
import { fork, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const size = Number(process.argv[2] ?? 95);
assert.ok(Number.isInteger(size) && size > 0 && size <= 500);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-load-'));
const port = process.env.SINK_LOAD_PORT ?? '26431';
const base = 'http://127.0.0.1:' + port;
const child = fork('server/test/fake-server.ts', [dir, port], {
  execArgv: ['--import', 'tsx'],
  env: { ...process.env, SINK_FAKE_LOAD: String(size) },
});
let server, browser;
function sample() {
  const rows = execFileSync('ps', ['-axo', 'pid=,ppid=,time=,rss='], { encoding: 'utf8' })
    .trim()
    .split('\n')
    .map((line) => line.trim().split(/\s+/));
  function tree(pid) {
    let cpu = 0,
      rss = 0;
    const ids = new Set([String(pid)]);
    for (const id of ids)
      for (const [p, parent, time, kb] of rows) {
        if (parent === id) ids.add(p);
        if (p === id) {
          cpu += time.split(':').reduce((total, part) => total * 60 + Number(part), 0);
          rss += Number(kb) / 1024;
        }
      }
    return { cpu, rss };
  }
  return { sink: tree(child.pid), browser: tree(server.process().pid), at: performance.now() };
}
try {
  server = await chromium.launchServer();
  browser = await chromium.connect(server.wsEndpoint());
  const page = await browser.newPage();
  page.setDefaultTimeout(60000);
  // SINK_TEST_RECOVERY=1 with size 1 exercises recovery on the same live connection.
  const recovery = process.env.SINK_TEST_RECOVERY === '1';
  const refreshes = [];
  if (recovery) {
    page.on('response', (response) => {
      if (response.ok() && response.url().includes('?turnId=')) refreshes.push(response.url());
    });
    await page.addInitScript(() => {
      window.WebSocket = class extends WebSocket {
        constructor(...args) {
          super(...args);
          this.addEventListener('message', (e) => {
            const msg = JSON.parse(e.data);
            if (msg.type !== 'turn_patch') return;
            const word = msg.changes.find(([path]) => path[0] === 'answerText')?.[2];
            if (word === 'word2 ') return e.stopImmediatePropagation();
            if (word === 'word12 ') msg.revision--;
            else if (word === 'word22 ') msg.revision -= 3;
            else if (word === 'word32 ')
              msg.changes.push([['workItems', 999, 'text'], 'append', 'bad']);
            else return;
            Object.defineProperty(e, 'data', { value: JSON.stringify(msg) });
          });
        }
      };
    });
  }
  await page.addInitScript(() => {
    window.traffic = { bytes: 0, largest: 0, closed: 0 };
    window.WebSocket = class extends WebSocket {
      constructor(...args) {
        super(...args);
        this.addEventListener('message', (e) => {
          if (typeof e.data === 'string') {
            window.traffic.bytes += e.data.length;
            window.traffic.largest = Math.max(window.traffic.largest, e.data.length);
          }
        });
        this.addEventListener('close', () => window.traffic.closed++);
      }
    };
  });
  for (let i = 0; i < 100; i++) {
    if (
      await fetch(base + '/api/auth/status').then(
        (r) => r.ok,
        () => false,
      )
    )
      break;
    await delay(100);
  }
  const req = page.request;
  assert.ok(
    (
      await req.post(base + '/api/auth/login', {
        data: { username: 'admin', password: 'test-pass-secret-123' },
      })
    ).ok(),
  );
  const projectId = (await (await req.get(base + '/api/projects')).json()).projects.find(
    (p) => p.name === 'demo-project',
  ).id;
  await page.goto(base);
  const tree = page.locator('[aria-label="Projects and sessions"] [role=button]');
  await tree.filter({ hasText: 'demo-project' }).first().waitFor();
  const res = await req.post(base + '/api/sessions', {
    data: { projectId, harnessId: 'claude', text: 'connected load' },
  });
  assert.ok(res.ok());
  const row = tree.filter({ hasText: 'connected load' }).first();
  await delay(400);
  if (!(await row.isVisible())) await tree.filter({ hasText: 'demo-project' }).first().click();
  await row.click();
  await page.locator('[data-turn-id]').first().waitFor();
  child.send('fill');
  await page.getByText('Ready to stream.', { exact: false }).first().waitFor();
  await delay(1000);
  const ready = await page.evaluate(() => window.traffic);
  console.log('ready', size, ready);
  assert.ok(ready.bytes >= size * (1024 * 1024 - 1024), 'the browser received the large turn');
  await page.evaluate(() => {
    window.traffic.bytes = 0;
    window.traffic.largest = 0;
  });
  const before = sample();
  const samples = [before];
  const timer = setInterval(() => samples.push(sample()), 150);
  try {
    child.send('stream');
    await delay(4200);
    await page.getByText('word39', { exact: false }).first().waitFor({ timeout: 20000 });
  } finally {
    clearInterval(timer);
    const end = sample();
    samples.push(end);
    const seconds = (end.at - before.at) / 1000;
    for (const name of ['sink', 'browser']) {
      console.log(name, {
        seconds,
        cpuPercent: Math.round(((end[name].cpu - before[name].cpu) * 100) / seconds),
        startMiB: Math.round(before[name].rss),
        peakMiB: Math.round(Math.max(...samples.map((s) => s[name].rss))),
      });
    }
  }
  const traffic = await page.evaluate(() => window.traffic);
  console.log('stream', traffic);
  assert.equal(traffic.closed, 0);
  assert.ok(traffic.bytes < 65536, 'small updates sent history');
  const answer = await page.getByText('word39', { exact: false }).first().innerText();
  assert.ok(
    answer.includes(Array.from({ length: 40 }, (_, i) => 'word' + i).join(' ')),
    'all words arrived in order',
  );
  await page.getByText('Next step 25', { exact: false }).first().waitFor();
  if (recovery) {
    assert.equal(refreshes.length, 4, 'gap, duplicate, rollback and bad path each reloaded once');
    if (process.env.SINK_SCREENSHOTS)
      await page.screenshot({ path: path.join(process.env.SINK_SCREENSHOTS, 'recovered.png') });
  }
  child.send('finish');
  const summary = page
    .locator('[data-turn-id] button')
    .filter({ hasText: /ran .*command/i })
    .first();
  await summary.waitFor();
  child.send('late');
  await summary.click();
  await page.getByText('Late report 1', { exact: false }).first().waitFor({ timeout: 10000 });
  const final = await page.evaluate(() => window.traffic);
  console.log('including completion and late reports', final);
  assert.equal(final.closed, 0);
  assert.ok(final.bytes < 65536);
} finally {
  await browser?.close();
  await server?.close();
  if (child.exitCode === null) {
    const exited = once(child, 'exit');
    child.kill();
    await exited;
  }
  fs.rmSync(dir, { recursive: true, force: true });
}
