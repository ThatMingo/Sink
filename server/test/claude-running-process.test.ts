// Running Processes knows which program is a chat's Claude Code (2026-12-30): its SDK starts the program through Sink's
// launcher, and the chat never learned the program's number. The row then showed no memory, and the same program stood
// below it a second time as one of nobody's: Stop there didn't ask while the chat worked (RUN.md, "Running Processes").
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createClaudeConnector } from '../src/connectors/claude.js';
import { runningProcessRows } from '../src/running-processes.js';
import { stopWorkspaceProcess, workspaceFamilies } from '../src/workspace/system.js';
import { fakeClaudeSdkEntry, turnContext, writeFakeClaudeSdk } from './fake-harnesses.js';
import { createTestWorkspace, defaultLiteLLMRuntime, testProvider } from './test-helpers.js';

it('Claude Code has one row with its memory, and what it started stands under it', async () => {
  const ws = createTestWorkspace();
  const fake = writeFakeClaudeSdk(ws);
  // Stands for the Claude Code program: it starts one program of its own and stays.
  fake.program = { command: '/bin/sh', args: ['-c', 'sleep 300 & wait'] };
  const litellm = defaultLiteLLMRuntime({ providers: [testProvider()] });
  const claude = createClaudeConnector({
    dataDir: ws.dataDir,
    harnessesDir: ws.harnessesDir,
    litellm: () => litellm,
    sdkEntryForTests: fakeClaudeSdkEntry(ws),
  } as Parameters<typeof createClaudeConnector>[0]);
  try {
    const project = await ws.store.createNewProject('rows');
    await claude.sendTurn(turnContext(ws, project, { model: 'sink-box-1/qwen', litellm }));

    const familyOfChat = async () =>
      (await workspaceFamilies())?.find((f) => f.cwd === project.path && f.processes.length === 2);
    let family = await familyOfChat();
    for (const until = Date.now() + 5000; !family && Date.now() < until;) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      family = await familyOfChat();
    }
    assert.ok(family, 'the program and what it started run');

    const [proc] = claude.listRunningProcesses();
    const rows = runningProcessRows({
      owners: [
        {
          id: `harness:${proc!.processId}`,
          pid: proc!.pid,
          name: 'Claude Code',
          projectId: project.id,
          projectName: project.name,
          source: 'harness',
          sourceLabel: 'Claude Code',
          harnessWorking: true,
          stopKind: 'harness',
          targetId: proc!.processId,
        },
      ],
      families: [family],
      ports: new Map(),
      projects: [],
      fallback: (owner) => ({ ...owner, ports: [], ramBytes: null }),
    });
    assert.deepEqual(
      rows.map((r) => [r.name, r.stopKind, r.startedBy ?? null, r.harnessWorking]),
      [
        ['Claude Code', 'harness', null, true],
        ['sleep 300', 'process', `harness:${proc!.processId}`, true],
      ],
    );
    assert.ok(rows[0]!.ramBytes, 'its own memory');
  } finally {
    await claude.closeAllProcesses();
    // Closing Claude Code leaves what its agents started running (HARNESSES.md, "Agent processes").
    for (const f of (await workspaceFamilies()) ?? [])
      if (f.cwd.startsWith(ws.rootDir)) await stopWorkspaceProcess(f.id).catch(() => undefined);
    ws.cleanup();
  }
});
