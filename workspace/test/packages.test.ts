import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { SystemPackagesReport } from '@sink/shared';
import { REPORT_FILE, SystemPackagesKeeper } from '../src/programs/packages.js';

// M5 (docs/WORK/M5-PLAN.md): the helper of the agents' box, with stand-ins for apt and dpkg that keep a list of
// installed packages in a file. Real apt is tried in the real two boxes (.github/ci/two-boxes.mjs).

const APT = `#!/bin/sh
[ "$HOME:$PWD" = /root:/ ] || { echo "E: started at $HOME:$PWD"; exit 1; }
cd "$(dirname "$0")/.."
echo "$(basename "$0") $*" >> calls
for last; do :; done
has() { grep -qx -- "$1" "$2" 2>/dev/null; }
case "$(basename "$0") $*" in
  dpkg-query*) has "$last" installed && echo "$last installed"; exit 0 ;;
  apt-mark*) cat manual; exit 0 ;;
  apt-cache*) has "$last" lists && has "$last" debian && echo "Package: $last"; exit 0 ;;
  dpkg\\ *) exit 0 ;;
  *clean*|*--fix-broken*) exit 0 ;;
  *update*)
    [ -e offline ] && { echo "E: Failed to fetch https://deb.debian.org"; exit 100; }
    if [ -e locked ]; then rm locked; echo "E: Could not get lock /var/lib/apt/lists/lock."; exit 100; fi
    cp debian lists; exit 0 ;;
  *"install -y"*--simulate*) [ "$last" = rival ] && echo "Remv git [1]"; exit 0 ;;
  *"install -y"*)
    [ "$last" = rival ] && { echo "E: Packages need to be removed but remove is disabled."; exit 100; }
    [ "$last" = broken ] && { echo "Setting up"; echo "E: Sub-process /usr/bin/dpkg returned an error code (1)"; exit 100; }
    [ "$last" = slow ] && sleep 30
    echo "$last" >> installed; echo "$last" >> manual; exit 0 ;;
  *autoremove*--simulate*) echo "Remv $last [1]"; [ "$last" = lib ] && echo "Remv app [1]"; exit 0 ;;
  *autoremove*)
    for f in installed manual; do grep -vx -- "$last" $f > $f.new; mv $f.new $f; done; exit 0 ;;
esac
echo "E: the stand-in doesn't know this: $*"; exit 1
`;

describe('System packages: the helper', () => {
  let dir: string;
  const at = (name: string) => path.join(dir, name);
  const lines = (name: string) =>
    fs.existsSync(at(name)) ? fs.readFileSync(at(name), 'utf8').split('\n').filter(Boolean) : [];
  let revision = 0;
  const want = (...packages: string[]) =>
    fs.writeFileSync(at('packages.json'), JSON.stringify({ revision: ++revision, packages }));
  const make = (extra = {}) =>
    new SystemPackagesKeeper({
      wantedFile: at('packages.json'),
      boxFile: at('box'),
      stateDir: at('state'),
      binPath: `${at('bin')}:/usr/bin:/bin`,
      lockRetryMs: 10,
      onLog: () => {},
      ...extra,
    });
  const report = () =>
    JSON.parse(
      fs.readFileSync(path.join(at('state'), REPORT_FILE), 'utf8'),
    ) as SystemPackagesReport;
  const states = () => Object.fromEntries(report().packages.map((p) => [p.name, p.state]));
  const why = (name: string) => report().packages.find((p) => p.name === name)?.message ?? '';

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-packages-'));
    fs.mkdirSync(at('bin'));
    for (const name of ['apt-get', 'apt-cache', 'apt-mark', 'dpkg', 'dpkg-query'])
      fs.writeFileSync(path.join(at('bin'), name), APT, { mode: 0o755 });
    fs.writeFileSync(at('box'), 'git\n');
    for (const f of ['installed', 'manual']) fs.writeFileSync(at(f), 'git\n');
    fs.writeFileSync(at('debian'), 'git\nffmpeg\nblender\nrival\nbroken\nslow\nlib\napp\n');
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('installs each by itself: a wrong name and a broken one stop nobody else', async () => {
    want('nosuch', 'broken', 'ffmpeg', 'git');
    await make().apply();
    assert.deepEqual(states(), {
      nosuch: 'failed',
      broken: 'failed',
      ffmpeg: 'installed',
      git: 'part_of_box',
    });
    assert.match(why('nosuch'), /no package with exactly this name/);
    assert.match(why('broken'), /returned an error code/);
    assert.equal(report().revision, revision);
  });

  it('does nothing with apt when nothing is missing', async () => {
    want('ffmpeg');
    await make().apply();
    fs.rmSync(at('calls'));
    await make().apply();
    assert.ok(!lines('calls').some((c) => c.startsWith('apt-get')), lines('calls').join('\n'));
    assert.deepEqual(states(), { ffmpeg: 'installed' });
  });

  it('a box made new gets its programs back', async () => {
    want('ffmpeg');
    await make().apply();
    fs.rmSync(at('state'), { recursive: true });
    for (const f of ['installed', 'manual']) fs.writeFileSync(at(f), 'git\n');
    await make().apply();
    assert.ok(lines('installed').includes('ffmpeg'));
  });

  it('removes what left the list, and never what came with the box or was installed by hand', async () => {
    fs.appendFileSync(at('installed'), 'app\n');
    fs.appendFileSync(at('manual'), 'app\n');
    want('ffmpeg', 'git');
    await make().apply();
    want();
    // Another run of the helper, as after a restart: it remembers what the list installed.
    await make().apply();
    assert.deepEqual(lines('installed'), ['git', 'app']);
    assert.deepEqual(report().packages, []);
  });

  it('puts back what came with the box, and doesn’t take it along when it leaves the list', async () => {
    for (const f of ['installed', 'manual']) fs.writeFileSync(at(f), '');
    want('git');
    await make().apply();
    assert.deepEqual(states(), { git: 'part_of_box' });
    want();
    await make().apply();
    assert.deepEqual(lines('installed'), ['git']);
  });

  it('keeps a package another one needs, and says so', async () => {
    want('lib', 'app');
    await make().apply();
    want('app');
    await make().apply();
    assert.ok(lines('installed').includes('lib'));
    assert.equal(states().lib, 'failed');
    assert.match(why('lib'), /because app needs it/);
    // Asked once: afterwards it is one installed by hand.
    want('app');
    await make().apply();
    assert.deepEqual(states(), { app: 'installed' });
  });

  it('never installs by removing something', async () => {
    want('rival');
    await make().apply();
    assert.equal(states().rival, 'failed');
    assert.match(why('rival'), /doesn't go together with git/);
    assert.ok(
      lines('calls')
        .filter((c) => /install/.test(c) && !c.includes('--simulate') && c.startsWith('apt-get'))
        .every((c) => c.includes('--no-remove')),
    );
  });

  it('says when it can’t download, and installs later what is asked again', async () => {
    fs.writeFileSync(at('offline'), '');
    want('ffmpeg');
    const keeper = make();
    await keeper.apply();
    assert.match(why('ffmpeg'), /^Couldn't download: /);
    fs.rmSync(at('offline'));
    want('ffmpeg');
    await keeper.apply();
    assert.deepEqual(states(), { ffmpeg: 'installed' });
  });

  it('waits when somebody else fetches the list of packages', async () => {
    fs.writeFileSync(at('locked'), '');
    want('ffmpeg');
    await make().apply();
    assert.deepEqual(states(), { ffmpeg: 'installed' });
  });

  it('a package that takes too long is stopped, and the next one gets its turn', async () => {
    want('slow', 'ffmpeg');
    await make({ packageMs: 1000 }).apply();
    assert.deepEqual(states(), { slow: 'failed', ffmpeg: 'installed' });
    assert.match(why('slow'), /too long/);
  });

  it('at a start it ends in time and leaves the rest waiting', async () => {
    want('slow', 'ffmpeg');
    const began = Date.now();
    const keeper = make();
    await keeper.apply(began + 1500);
    assert.ok(Date.now() - began < 10_000);
    assert.deepEqual(states(), { slow: 'failed', ffmpeg: 'waiting' });
    want('ffmpeg');
    await keeper.apply();
    assert.deepEqual(states(), { ffmpeg: 'installed' });
  });

  it('a list changed meanwhile is done in the same go', async () => {
    want('ffmpeg');
    const keeper = make();
    const first = keeper.apply();
    want('ffmpeg', 'blender');
    await first;
    assert.deepEqual(states(), { ffmpeg: 'installed', blender: 'installed' });
  });

  it('a list that can’t be read, or with a name apt could misread, changes nothing', async () => {
    want('ffmpeg');
    await make().apply();
    for (const text of ['', '{', '{"revision":9,"packages":["git-","--purge"]}', '[]']) {
      fs.writeFileSync(at('packages.json'), text);
      await make().apply();
      assert.ok(lines('installed').includes('ffmpeg'), text);
    }
  });
});
