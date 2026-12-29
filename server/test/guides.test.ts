import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { AGENT_TROUBLE_GUIDE } from '../../web/src/lib/guides.js';

// M6 step 4: the guides say the names and settings Sink really has.
const read = (file: string) => fs.readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');

/** A heading's address, as GitHub makes it. */
const anchor = (heading: string) =>
  heading
    .toLowerCase()
    .replace(/[^\w\- ]/g, '')
    .replace(/ /g, '-');

describe('The guides', () => {
  it('have the heading Settings → Workspace links to', () => {
    const [address, wanted] = AGENT_TROUBLE_GUIDE.split('#');
    assert.ok(address!.endsWith('/docs/KEEP-RUNNING.md'));
    const headings = [...read('docs/KEEP-RUNNING.md').matchAll(/^#+ (.+)$/gm)].map((m) =>
      anchor(m[1]!),
    );
    assert.ok(headings.includes(wanted!), wanted);
  });

  it('name only settings the compose file has', () => {
    const compose = read('compose.playground.yaml');
    const install = read('docs/INSTALL.md');
    const guides = install + read('docs/KEEP-RUNNING.md');
    for (const name of new Set(guides.match(/\bSINK_[A-Z_]+\b/g)))
      assert.ok(compose.includes(`\${${name}:`), `${name} is not in compose.playground.yaml`);
    // Caddy passes each public port on to the port Sink opens on the server.
    for (const [name, port] of [
      ['SINK_PORT', 3088],
      ['SINK_PREVIEW_PORT', 3090],
      ['SINK_DSH_PORT', 3089],
    ] as const) {
      assert.ok(compose.includes(`\${${name}:-${port}}`), name);
      assert.ok(install.includes(`reverse_proxy 127.0.0.1:${port}`), name);
    }
  });

  // The stranger test (2026-12-25): two copies of Sink on one computer, and the guide's search for volume names found
  // both copies' projects, right before the line that deletes them.
  it('never pick a volume by a part of its name, and keep backups private', () => {
    for (const file of ['docs/KEEP-RUNNING.md', 'docs/DEPLOY.md', 'docs/INSTALL.md']) {
      const text = read(file);
      assert.doesNotMatch(text, /docker volume ls[^\n]*(grep|--filter "?name)/, file);
      // The shell writes each backup, under umask 077: a file that tar in the box writes is readable by everyone.
      assert.doesNotMatch(text, /\btar c\w*f/, file);
      for (const [block] of text.matchAll(/```sh\n[^]*?```/g))
        if (/ cz -C /.test(block)) assert.match(block, /umask 077/, file);
    }
  });

  it('back up and put back every volume worth keeping', () => {
    const compose = read('compose.playground.yaml');
    const running = read('docs/KEEP-RUNNING.md');
    const volumes = [...compose.matchAll(/^ {6}- sink_(\w+):(\S+)$/gm)];
    assert.ok(volumes.length >= 3);
    for (const [, name, folder] of volumes) {
      if (name === 'config' || name === 'https') continue; // Core and Caddy make them anew.
      assert.ok(running.includes(`cz -C ${folder} .`), `${folder} is not backed up`);
      assert.ok(running.includes(`tar xz -C ${folder}'`), `${folder} is not put back`);
    }
  });

  // Review C, finding 1 (2026-12-26): a backup with a part missing or cut short was called good. The guide's own lines
  // run here, with a stand-in for Docker that packs small folders.
  describe('the backup lines', () => {
    const blocks = [...read('docs/KEEP-RUNNING.md').matchAll(/```sh\n([^]*?)```/g)].map(
      (m) => m[1]!,
    );
    const backUp = blocks.find((b) => b.includes('cz -C /projects'))!;
    const putBack = blocks.find((b) => b.includes('tar xz -C /projects'))!;
    const STAND_IN = `#!/bin/sh
echo "$*" >> "$LOG"
case "$*" in
  *" cz -C "*)
    for last; do folder="$before"; before="$last"; done
    if [ "$folder" = "$FAILS" ]; then tar cz -C "$SAMPLE" . ./missing; exit 2; fi
    tar cf - -C "$SAMPLE" . > "$LOG.tar" && gzip -c "$LOG.tar" ;;
  *"$FAILS"*" xz -C "*) exit 1 ;;
  *" xz -C "*) cat > /dev/null ;;
esac
`;
    function inFolder(use: (run: (lines: string, fails?: string) => string, dir: string) => void) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-guide-'));
      try {
        for (const sub of ['bin', 'sample', 'sink']) fs.mkdirSync(path.join(dir, sub));
        fs.writeFileSync(path.join(dir, 'bin/docker'), STAND_IN, { mode: 0o755 });
        fs.writeFileSync(path.join(dir, 'sample/file'), 'words');
        for (const file of ['.env', 'compose.yaml', 'compose.override.yaml'])
          fs.writeFileSync(path.join(dir, 'sink', file), 'x');
        const log = path.join(dir, 'log');
        use(
          (lines, fails = 'nothing fails') => {
            fs.writeFileSync(log, '');
            const env = {
              ...process.env,
              PATH: `${path.join(dir, 'bin')}:${process.env.PATH}`,
              LOG: log,
              SAMPLE: path.join(dir, 'sample'),
              FAILS: fails,
            };
            const done = spawnSync('bash', ['-c', lines], { cwd: path.join(dir, 'sink'), env });
            return `${done.stdout}${fs.readFileSync(log, 'utf8')}`;
          },
          path.join(dir, 'sink/backup'),
        );
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }

    it('say "good" for a whole backup, and put it back', () =>
      inFolder((run, backup) => {
        assert.match(run(backUp), /The backup is good/);
        assert.ok(fs.existsSync(path.join(backup, 'compose.override.yaml')));
        const out = run(putBack);
        assert.match(out, /The backup is back/);
        assert.equal(out.match(/ xz -C /g)?.length, 3);
      }));

    for (const folder of ['/data/sink', '/projects', '/data'])
      it(`don't say "good" when copying ${folder} fails, and start Sink again`, () =>
        inFolder((run) => {
          const out = run(backUp, folder);
          assert.doesNotMatch(out, /good/);
          assert.match(out, /compose start/);
        }));

    const damage: Record<string, (file: string) => void> = {
      missing: (file) => fs.rmSync(file),
      empty: (file) => fs.truncateSync(file),
      'cut short': (file) => fs.truncateSync(file, fs.statSync(file).size - 12),
      'no archive': (file) =>
        fs.writeFileSync(file, spawnSync('gzip', { input: 'just words' }).stdout),
    };
    for (const [how, spoil] of Object.entries(damage))
      it(`touch nothing when a part of the backup is ${how}`, () =>
        inFolder((run, backup) => {
          run(backUp);
          spoil(path.join(backup, 'projects.tgz'));
          const out = run(putBack);
          assert.doesNotMatch(out, /back|compose/);
        }));

    it('stop at the first part that can’t be put back', () =>
      inFolder((run) => {
        run(backUp);
        const out = run(putBack, '/projects');
        assert.doesNotMatch(out, /The backup is back|compose up/);
        assert.equal(out.match(/ xz -C /g)?.length, 2);
      }));
  });

  // Finding 2: Docker knows a Sink by its folder's name only.
  it('check which Sink it is before anything is deleted', () => {
    const running = read('docs/KEEP-RUNNING.md');
    for (const [section] of running.matchAll(/^## [^]*?(?=^## |(?![^]))/gm))
      if (/-delete|docker volume rm|```sh\ndocker compose down -v/.test(section))
        assert.match(section, /Is it the right Sink\?/, section.split('\n')[0]);
  });

  // Review C, second half, finding 1: a Sink without boxes still has its projects.
  it('look for volumes too, and never take an error for a free name', () => {
    const [check] = read('docs/KEEP-RUNNING.md').match(/## Is it the right Sink\?[^]*?(?=^## )/m)!;
    assert.match(check, /working_dir[^]*?\ndocker compose volumes -q\n/);
    const install = read('docs/INSTALL.md');
    assert.ok(
      install.indexOf('docker compose volumes --help') < install.indexOf('docker compose up -d'),
    );
  });

  // Finding 6: Docker's usual logs grow until the disk is full.
  it('every box keeps a limited log', () => {
    const compose = read('compose.playground.yaml');
    assert.match(compose, /max-size: 10m\n {4}max-file: "5"/);
    assert.equal(compose.match(/^ {4}logging: \*logging$/gm)?.length, 3);
  });

  // Finding 7: a new computer without the owner's own changes to the compose file.
  it('bring the own compose file to a new computer', () => {
    const [back] = read('docs/KEEP-RUNNING.md').match(/## Put a backup back[^]*?(?=^## )/m)!;
    assert.match(back, /On a new computer[^\n]*compose\.override\.yaml/);
  });

  // Putting a backup back empties both first: a folder of the user's computer in there would lose its files.
  it("keep a folder of the user's computer out of what a restore empties", () => {
    const targets = [...read('docs/INSTALL.md').matchAll(/^ *target: (\S+)\n *(\S.*)$/gm)];
    assert.ok(targets.length > 0);
    for (const [, target, next] of targets) {
      assert.doesNotMatch(target!, /^\/(projects|data|etc)(\/|$)/);
      assert.equal(next, 'read_only: true');
    }
    const [back] = read('docs/KEEP-RUNNING.md').match(/## Put a backup back[^]*?(?=^## )/m)!;
    assert.ok(back.indexOf('Did you give Sink a folder') < back.indexOf('-delete'));
  });

  // The first agent that installed Sink on Windows tried it without Docker.
  it('keep an agent from installing Sink without its wall', () => {
    const install = read('docs/INSTALL.md');
    const [rules] = install.match(/## For an agent that installs Sink[^]*?(?=^## )/m)!;
    assert.match(rules, /Never switch to "Without Docker"/);
    const [without] = install.match(/## Without Docker[^]*?(?=^## )/m)!;
    assert.match(without, /Not on Windows/);
  });

  // Finding 3: `localhost` in Sink's box is the box.
  it('say how to reach a model server on the same computer', () => {
    assert.match(read('compose.playground.yaml'), /^ {6}- host\.docker\.internal:host-gateway$/m);
    for (const file of ['docs/INSTALL.md', 'docs/help/models.md', 'docs/help/start.md'])
      assert.match(read(file), /http:\/\/host\.docker\.internal:/, file);
  });
});
