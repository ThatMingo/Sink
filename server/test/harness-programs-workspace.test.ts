import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import {
  anyInWorkspace,
  installedPackageVersion,
  prepareHarnessFolder,
  removeFromHarnessFolder,
  withAgentTempFolder,
} from '../src/agents/harness-folder.js';
import { commandExists } from '../src/connectors/acp.js';
import { resolveCodexBinary } from '../src/connectors/codex-rpc.js';
import {
  resolvePiBinary,
  resolvePiPermissionsExtension,
  resolveSubagentsExtension,
} from '../src/connectors/pi/install.js';
import { resolveDefaultShell } from '../src/terminal.js';
import { setWorkspaceHost } from '../src/workspace/host.js';
import { LocalWorkspace } from '../src/workspace/local.js';

// M2d part 4 (M2-PLAN.md): harness programs and Sink's harness folder are looked at in the Workspace. The other tests
// run a service that may use the whole disk; this one gives it only the folders it has in Sink (a data folder with
// the harness folder in it), because system programs (a shell, a harness on the PATH) are outside those folders and
// must still be found.

describe('Harness programs are found and installed through the Workspace', () => {
  let tmp: string;
  let data: string;
  let harnesses: string;
  let outsideBin: string;
  let local: LocalWorkspace;
  const saved = { ...process.env };

  const runnable = (file: string) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '#!/bin/sh\necho 1.2.3\n', { mode: 0o755 });
  };

  before(async () => {
    tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sink-harness-programs-')));
    data = path.join(tmp, 'data');
    harnesses = path.join(data, 'harnesses');
    outsideBin = path.join(tmp, 'system', 'bin');
    fs.mkdirSync(data, { recursive: true });
    fs.mkdirSync(outsideBin, { recursive: true });
    local = await LocalWorkspace.start({ roots: [data], build: 'test', onLog: () => {} });
    setWorkspaceHost(local);
  });
  after(async () => {
    process.env = saved;
    setWorkspaceHost(null);
    await local.stop();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("finds the Terminal's shell outside the workspace folders", async () => {
    process.env.SHELL = '/bin/bash';
    assert.equal(await resolveDefaultShell(), fs.existsSync('/bin/bash') ? '/bin/bash' : '/bin/sh');
  });

  it('finds Codex, Pi and an added harness on the PATH outside the workspace folders', async () => {
    for (const name of ['codex', 'pi', 'my-agent']) runnable(path.join(outsideBin, name));
    fs.writeFileSync(path.join(outsideBin, 'not-runnable'), 'x', { mode: 0o644 });
    process.env.PATH = `${outsideBin}:/usr/bin:/bin`;
    delete process.env.CODEX_BIN;
    delete process.env.SINK_PI_BIN;

    // No fixed places: a Codex installed on this machine (Homebrew on a Mac) must not win over the test's copy.
    const codex = await resolveCodexBinary(data, harnesses, []);
    assert.equal(codex?.binPath, path.join(outsideBin, 'codex'));
    assert.equal(codex?.managedBySink, false);
    // A fixed place comes before the PATH; one that isn't there is passed over.
    const fixedBin = path.join(tmp, 'fixed', 'codex');
    runnable(fixedBin);
    const missing = path.join(tmp, 'missing', 'codex');
    const fixed = await resolveCodexBinary(data, harnesses, [
      { binPath: missing, installSource: 'Homebrew', managedBySink: false },
      { binPath: fixedBin, installSource: 'Global CLI', managedBySink: false },
    ]);
    assert.equal(fixed?.binPath, fixedBin);
    assert.equal(fixed?.installSource, 'Global CLI');

    const pi = await resolvePiBinary(data, harnesses);
    assert.equal(pi?.binPath, path.join(outsideBin, 'pi'));

    assert.equal(await commandExists('my-agent', { PATH: outsideBin }), true);
    assert.equal(await commandExists('not-runnable', { PATH: outsideBin }), false);
    assert.equal(await commandExists(path.join(outsideBin, 'my-agent'), {}), true);
  });

  it("prefers the copy in Sink's harness folder, and Pi's add-ons are read there", async () => {
    const pkgs = path.join(harnesses, 'node_modules');
    fs.mkdirSync(path.join(pkgs, '.bin'), { recursive: true });
    runnable(path.join(pkgs, '@openai', 'codex', 'bin', 'codex.js'));
    fs.symlinkSync('../@openai/codex/bin/codex.js', path.join(pkgs, '.bin', 'codex'));
    runnable(path.join(pkgs, '@earendil-works', 'pi-coding-agent', 'dist', 'cli.js'));
    fs.symlinkSync('../@earendil-works/pi-coding-agent/dist/cli.js', path.join(pkgs, '.bin', 'pi'));
    const perms = path.join(pkgs, '@pi-kit', 'permissions');
    fs.mkdirSync(path.join(perms, 'extensions'), { recursive: true });
    fs.writeFileSync(path.join(perms, 'extensions', 'index.ts'), '');
    fs.writeFileSync(
      path.join(perms, 'package.json'),
      JSON.stringify({ version: '0.5.1', pi: { extensions: ['./extensions'] } }),
    );

    assert.equal(
      (await resolveCodexBinary(data, harnesses, []))?.binPath,
      path.join(pkgs, '.bin', 'codex'),
    );
    const pi = await resolvePiBinary(data, harnesses);
    assert.equal(pi?.binPath, path.join(pkgs, '.bin', 'pi'));
    assert.equal(pi?.harnessesDir, harnesses);
    assert.deepEqual(await resolvePiPermissionsExtension(data, harnesses), {
      installed: true,
      extensionPath: path.join(perms, 'extensions', 'index.ts'),
    });
    assert.equal(await installedPackageVersion(harnesses, '@pi-kit/permissions'), '0.5.1');
    const subagents = await resolveSubagentsExtension(
      data,
      path.join(data, 'harness-config', 'pi'),
      harnesses,
    );
    assert.equal(subagents.installed, false);
  });

  it("never reads an add-on that leads out of Sink's harness folder", async () => {
    const sub = path.join(harnesses, 'node_modules', '@tintinweb', 'pi-subagents');
    const elsewhere = path.join(data, 'elsewhere');
    fs.mkdirSync(elsewhere, { recursive: true });
    fs.writeFileSync(path.join(elsewhere, 'package.json'), JSON.stringify({ main: 'x.js' }));
    fs.mkdirSync(path.dirname(sub), { recursive: true });
    fs.symlinkSync(elsewhere, sub);
    const subagents = await resolveSubagentsExtension(
      data,
      path.join(data, 'harness-config', 'pi'),
      harnesses,
    );
    assert.equal(subagents.extensionPath, null);
  });

  it('prepares the harness folder once, and removes only what is inside it', async () => {
    const fresh = path.join(data, 'fresh-harnesses');
    await prepareHarnessFolder(fresh);
    const pkg = path.join(fresh, 'package.json');
    assert.equal(JSON.parse(fs.readFileSync(pkg, 'utf8')).name, 'sink-harnesses');
    fs.writeFileSync(pkg, '{"name":"mine"}');
    await prepareHarnessFolder(fresh);
    assert.equal(fs.readFileSync(pkg, 'utf8'), '{"name":"mine"}', 'kept as it was');

    // A link an agent left where a harness program was: the link goes, what it leads to stays.
    const keep = path.join(data, 'keep.txt');
    fs.writeFileSync(keep, 'keep');
    const bin = path.join(fresh, 'node_modules', '.bin');
    fs.mkdirSync(bin, { recursive: true });
    fs.symlinkSync(keep, path.join(bin, 'claude'));
    const pkgDir = path.join(fresh, 'node_modules', '@anthropic-ai', 'claude-code');
    fs.mkdirSync(pkgDir, { recursive: true });
    fs.writeFileSync(path.join(pkgDir, 'cli.js'), '');
    const leftovers = [path.join(bin, 'claude'), pkgDir, path.join(fresh, 'missing')];
    assert.equal(await anyInWorkspace(leftovers), true);
    await removeFromHarnessFolder(fresh, leftovers);
    assert.equal(await anyInWorkspace(leftovers), false);
    assert.equal(fs.readFileSync(keep, 'utf8'), 'keep');

    // A path outside the harness folder is never removed.
    await assert.rejects(removeFromHarnessFolder(fresh, [keep]));
    assert.ok(fs.existsSync(keep));
  });

  it('gives a harness check an empty folder of its own, and removes it afterwards', async () => {
    let seen = '';
    const answer = await withAgentTempFolder(data, 'sink-check', async (folder) => {
      seen = folder;
      assert.deepEqual(fs.readdirSync(folder), []);
      fs.writeFileSync(path.join(folder, 'written-by-harness'), 'x');
      return 42;
    });
    assert.equal(answer, 42);
    assert.ok(seen.startsWith(path.join(data, 'harness-home', 'tmp')), seen);
    assert.equal(fs.existsSync(seen), false);
  });
});
