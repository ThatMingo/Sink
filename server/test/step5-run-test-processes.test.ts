import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  discoverProjectCommands,
  ProcessRunnerManager,
  ProjectCommandsStore,
} from '../src/process-runner.js';
import { createTestWorkspace } from './test-helpers.js';

describe('Step 5: Run, Test & Running Processes server', () => {
  it('persists saved run commands and test command separately from settings', () => {
    const ws = createTestWorkspace();
    try {
      const store1 = new ProjectCommandsStore(ws.dataDir);
      const saved = store1.saveRunCommands('p1', [
        { id: 'c1', label: 'Dev', command: 'npm run dev', isDefault: true },
        { id: 'c2', label: 'Build', command: 'npm run build' },
      ]);
      assert.equal(saved.runCommands.length, 2);
      assert.equal(saved.runCommands[0].isDefault, true);
      store1.setTestCommand('p1', 'npm test');

      // Resetting Sink settings leaves saved project commands untouched (`SETTINGS.md` line 53)
      ws.store.resetSettings();

      const store2 = new ProjectCommandsStore(ws.dataDir);
      const loaded = store2.get('p1');
      assert.equal(loaded.runCommands.length, 2);
      assert.equal(loaded.testCommand, 'npm test');
    } finally {
      ws.cleanup();
    }
  });

  it('discovers package.json scripts and top-folder .sh scripts on demand', async () => {
    const ws = createTestWorkspace();
    const proj = path.join(ws.projectsDir, 'disc');
    fs.mkdirSync(proj, { recursive: true });
    try {
      fs.writeFileSync(
        path.join(proj, 'package.json'),
        JSON.stringify({ scripts: { dev: 'vite', test: 'vitest', build: 'tsc' } }),
      );
      fs.writeFileSync(path.join(proj, 'deploy.sh'), '#!/bin/sh\necho hi\n');
      fs.mkdirSync(path.join(proj, 'scripts'), { recursive: true });
      fs.writeFileSync(path.join(proj, 'scripts', 'nested.sh'), '#!/bin/sh\n');

      const found = await discoverProjectCommands(proj);
      assert.ok(found.some((c) => c.command === 'npm run dev' && c.source === 'package.json'));
      assert.ok(found.some((c) => c.command === 'npm test' && c.source === 'package.json'));
      assert.ok(found.some((c) => c.command === './deploy.sh' && c.source === 'top folder'));
      assert.equal(
        found.some((c) => c.command.includes('nested.sh')),
        false,
      );
    } finally {
      ws.cleanup();
    }
  });

  it('runs commands, deduplicates already-running commands, reports non-executable scripts, and tracks test pass/fail/stop', async () => {
    const ws = createTestWorkspace();
    const proj = path.join(ws.projectsDir, 'runner');
    fs.mkdirSync(proj, { recursive: true });
    fs.writeFileSync(path.join(proj, 'noexec.sh'), '#!/bin/sh\necho nope\n', { mode: 0o644 });

    const runner = new ProcessRunnerManager({
      dataDir: ws.dataDir,
      onRunUpdated: () => {},
      onRunOutput: () => {},
      onTestUpdated: () => {},
      onTestOutput: () => {},
    });

    try {
      // Non-executable script reports clear failed_to_start reason
      const bad = await runner.startRun({ projectId: 'p1', cwd: proj, command: './noexec.sh' });
      assert.equal(bad.execution.state, 'failed_to_start');
      assert.ok(bad.execution.errorMessage?.includes('executable'));
      // A link's own permission bits say nothing: what it leads to decides.
      fs.symlinkSync('noexec.sh', path.join(proj, 'link.sh'));
      const badLink = await runner.startRun({ projectId: 'p1', cwd: proj, command: './link.sh' });
      assert.equal(badLink.execution.state, 'failed_to_start');
      assert.ok(badLink.execution.errorMessage?.includes('executable'));

      // Start long-running command, deduplicate second Start, then Stop
      const r1 = await runner.startRun({ projectId: 'p1', cwd: proj, command: 'sleep 30' });
      assert.equal(r1.alreadyRunning, false);
      const r2 = await runner.startRun({ projectId: 'p1', cwd: proj, command: 'sleep 30' });
      assert.equal(r2.alreadyRunning, true);
      assert.equal(r2.execution.id, r1.execution.id);

      runner.stopRun(r1.execution.id);
      const stopDeadline = Date.now() + 4000;
      while (
        Date.now() < stopDeadline &&
        runner.listRuns('p1').find((r) => r.id === r1.execution.id)?.state !== 'stopped'
      ) {
        await new Promise((r) => setTimeout(r, 40));
      }
      assert.equal(runner.listRuns('p1').find((r) => r.id === r1.execution.id)?.state, 'stopped');

      // Passing test run
      await runner.startTest({ projectId: 'p1', cwd: proj, command: 'echo PASS_OK && exit 0' });
      let deadline = Date.now() + 4000;
      while (
        Date.now() < deadline &&
        runner.getTestExecution('p1').execution?.state === 'running'
      ) {
        await new Promise((r) => setTimeout(r, 40));
      }
      let t = runner.getTestExecution('p1');
      assert.equal(t.execution?.state, 'passed');
      assert.ok(t.output.includes('PASS_OK'));

      // Failing test run
      await runner.startTest({ projectId: 'p1', cwd: proj, command: 'echo FAIL_MSG && exit 1' });
      deadline = Date.now() + 4000;
      while (
        Date.now() < deadline &&
        runner.getTestExecution('p1').execution?.state === 'running'
      ) {
        await new Promise((r) => setTimeout(r, 40));
      }
      t = runner.getTestExecution('p1');
      assert.equal(t.execution?.state, 'failed');
      assert.ok(t.output.includes('FAIL_MSG'));

      // Stopped test run is marked stopped (not passed or failed)
      await runner.startTest({ projectId: 'p1', cwd: proj, command: 'sleep 30' });
      await new Promise((r) => setTimeout(r, 80));
      // Starting a second test in same folder is rejected while running
      await assert.rejects(() =>
        runner.startTest({ projectId: 'p1', cwd: proj, command: 'echo nope' }),
      );
      runner.stopTest('p1');
      deadline = Date.now() + 4000;
      while (
        Date.now() < deadline &&
        runner.getTestExecution('p1').execution?.state === 'running'
      ) {
        await new Promise((r) => setTimeout(r, 40));
      }
      assert.equal(runner.getTestExecution('p1').execution?.state, 'stopped');
    } finally {
      runner.dispose();
      ws.cleanup();
    }
  });
});
