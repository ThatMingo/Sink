import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { writeProjectFile } from '../src/code-editor.js';
import { ProjectFiles } from '../src/project-files.js';
import { runSinkToolAsync } from '../src/sink-tools.js';

// Review M2, finding 1 (docs/WORK/REVIEW-M2.md): programs that run as Sink (or as root before it) must never be found
// in a folder agents can write. In the Docker image the agents' folders come first on PATH.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

describe('Review M2, finding 1: Core never runs a program an agent put on PATH', () => {
  it("Sink's own du is the system's, and gets none of Sink's environment", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-planted-'));
    const marker = path.join(dir, 'ran');
    fs.writeFileSync(path.join(dir, 'du'), `#!/bin/sh\necho planted > ${marker}\necho '1 x'\n`, {
      mode: 0o755,
    });
    const savedPath = process.env.PATH;
    process.env.PATH = `${dir}:${savedPath}`;
    try {
      const out = await runSinkToolAsync('du', ['-sk', dir], { timeout: 10_000 });
      assert.ok(!fs.existsSync(marker), 'the planted du ran');
      assert.match(out, /^\d+\s/);
    } finally {
      process.env.PATH = savedPath;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('the Docker images start their start scripts, Sink and the health checks by full paths', () => {
    const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');
    for (const file of ['docker/core-start.sh', 'docker/workspace-start.sh']) {
      const script = read(file);
      assert.match(script, /^#!\/bin\/sh\n/, 'the start script names its shell by the full path');
      // Before any command runs as root, PATH holds only the system's folders.
      const lines = script.split('\n');
      const firstCommand = lines.findIndex((line) => /^(?!#|\s*$|set |[A-Z_]+=)/.test(line.trim()));
      const trusted = lines.findIndex((line) => /^PATH=\/usr\/local\/sbin:/.test(line));
      assert.ok(
        trusted >= 0 && trusted < firstCommand,
        `${file}: PATH is the system folders before any command`,
      );
    }
    assert.match(read('docker/core-start.sh'), /exec \/usr\/bin\/setpriv /);
    assert.match(read('docker/workspace-start.sh'), /exec \/bin\/sh \/app\/workspace\/start\.sh$/m);
    const dockerfile = read('Dockerfile');
    for (const box of ['core', 'workspace'])
      assert.match(
        dockerfile,
        new RegExp(`^ENTRYPOINT \\["/usr/local/bin/${box}-start\\.sh"\\]$`, 'm'),
      );
    assert.match(dockerfile, /^CMD \["\/usr\/local\/bin\/node", /m);
    assert.equal(dockerfile.match(/CMD \/usr\/bin\/curl /g)?.length, 2);
  });
});

describe('Review M2, finding 2: a Code Editor save never overwrites a newer edit', () => {
  it('an edit made between the save check and the write is kept, and the save says so', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-save-race-'));
    const file = path.join(dir, 'a.txt');
    fs.writeFileSync(file, 'opened\n');
    const opened = fs.statSync(file);
    const proto = ProjectFiles.prototype as unknown as {
      stat: (...args: unknown[]) => Promise<unknown>;
    };
    const real = proto.stat;
    // The save looks once (still as opened); someone else saves right after that look.
    let looked = false;
    proto.stat = async function (this: unknown, ...args: unknown[]) {
      const answer = await real.apply(this, args);
      if (!looked) {
        looked = true;
        fs.writeFileSync(file, 'someone else, longer\n');
        fs.utimesSync(file, new Date(), new Date(Date.now() + 60_000));
      }
      return answer;
    };
    try {
      const res = await writeProjectFile(dir, {
        path: 'a.txt',
        content: 'mine\n',
        expectedMtimeMs: opened.mtimeMs,
      });
      assert.equal(res.conflict, true);
      assert.equal(fs.readFileSync(file, 'utf8'), 'someone else, longer\n');
    } finally {
      proto.stat = real;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
