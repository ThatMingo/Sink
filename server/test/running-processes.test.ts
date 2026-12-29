import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { RunningProcessEntry, WorkspaceFamily } from '@sink/shared';
import {
  parseProcessTarget,
  processName,
  runningProcessRows,
  type OwnerRow,
} from '../src/running-processes.js';

// Issue 217: Running Processes lists each process Sink started (an agent's server, a game, a viewer), each with its
// name, project, port, memory and Stop, right under what started it. Never a process Sink didn't start.

const harness: OwnerRow = {
  id: 'harness:h1',
  pid: 100,
  name: 'Claude Code',
  projectId: 'p1',
  projectName: 'Game',
  source: 'harness',
  sourceLabel: 'Claude Code',
  harnessWorking: true,
  stopKind: 'harness',
  targetId: 'h1',
};

const family = (over: Partial<WorkspaceFamily>): WorkspaceFamily => ({
  id: 'aa',
  pid: 100,
  label: '',
  command: 'claude',
  cwd: '/projects/game',
  kind: 'program',
  running: true,
  known: true,
  processes: [],
  ...over,
});

const fallback = (owner: OwnerRow): RunningProcessEntry => ({ ...owner, ports: [], ramBytes: 1 });

describe('Running Processes rows', () => {
  it('lists each process a harness started under it, with its own port, memory and Stop', () => {
    const rows = runningProcessRows({
      owners: [harness],
      families: [
        family({
          id: 'aa',
          processes: [
            { pid: 100, ppid: 1, command: '/usr/bin/node /opt/claude/cli.js', memoryBytes: 300 },
            { pid: 101, ppid: 100, command: '/bin/sh -c godot --path .', memoryBytes: 10 },
            { pid: 102, ppid: 101, command: '/usr/local/bin/godot --path .', memoryBytes: 900 },
            // Left its group and its parent ended: found by its mark.
            {
              pid: 150,
              ppid: 1,
              command: '/usr/bin/websockify 6080 localhost:5900',
              memoryBytes: 50,
            },
          ],
        }),
      ],
      ports: new Map([
        [102, [8060]],
        [150, [6080]],
      ]),
      projects: [],
      fallback,
    });
    assert.deepEqual(
      rows.map((r) => [r.name, r.ports, r.ramBytes, r.startedBy ?? null, r.stopKind, r.targetId]),
      [
        ['Claude Code', [], 300, null, 'harness', 'h1'],
        ['godot --path .', [], 10, 'harness:h1', 'process', 'aa:101'],
        ['godot --path .', [8060], 900, 'harness:h1', 'process', 'aa:102'],
        ['websockify 6080 localhost:5900', [6080], 50, 'harness:h1', 'process', 'aa:150'],
      ],
    );
    // Stopping an agent's process while its session works still asks first.
    assert.ok(rows.slice(1).every((r) => r.source === 'harness' && r.harnessWorking === true));
    assert.equal(rows[2]!.projectName, 'Game');
  });

  it('a wrapper around a shell is not listed on its own; what a program that ended left running is', () => {
    const terminal: OwnerRow = {
      ...harness,
      id: 'term:t1',
      pid: 201,
      name: 'bash',
      source: 'terminal',
      sourceLabel: 'Terminal',
      harnessWorking: undefined,
      stopKind: 'terminal',
      targetId: 't1',
    };
    const rows = runningProcessRows({
      owners: [terminal],
      families: [
        family({
          id: 'bb',
          pid: 200,
          processes: [
            { pid: 200, ppid: 1, command: 'pty-helper', memoryBytes: 5 },
            { pid: 201, ppid: 200, command: 'bash', memoryBytes: 6 },
            { pid: 202, ppid: 201, command: 'vite', memoryBytes: 7 },
          ],
        }),
        family({
          id: 'cc',
          pid: 300,
          label: 'npm run dev',
          running: false,
          known: false,
          cwd: '/projects/game/web',
          processes: [{ pid: 301, ppid: 1, command: 'node server.js', memoryBytes: 8 }],
        }),
        family({ id: 'dd', pid: 400, processes: [] }),
      ],
      ports: new Map(),
      projects: [
        { id: 'p0', name: 'All', path: '/projects' },
        { id: 'p1', name: 'Game', path: '/projects/game' },
      ],
      fallback,
    });
    assert.deepEqual(
      rows.map((r) => [r.name, r.source, r.sourceLabel, r.projectName, r.targetId]),
      [
        ['bash', 'terminal', 'Terminal', 'Game', 't1'],
        ['vite', 'terminal', 'Terminal', 'Game', 'bb:202'],
        ['node server.js', 'background', 'Left running by npm run dev', 'Game', 'cc:301'],
      ],
    );
  });

  // Review M3, finding 1: a Run whose command ended keeps what it left running under its own row, with its Stop.
  it('a Run whose command ended lists what it left running under it, found by its program', () => {
    const run: OwnerRow = {
      id: 'run:r1',
      pid: 300,
      name: 'npm run dev',
      projectId: 'p1',
      projectName: 'Game',
      source: 'run',
      sourceLabel: 'Run',
      stopKind: 'run',
      targetId: 'r1',
    };
    const rows = runningProcessRows({
      owners: [{ ...run, programId: 'cc' }],
      families: [
        family({
          id: 'cc',
          pid: 300,
          running: false,
          processes: [{ pid: 301, ppid: 1, command: 'node server.js', memoryBytes: 8 }],
        }),
      ],
      ports: new Map([[301, [5173]]]),
      projects: [],
      fallback,
    });
    assert.deepEqual(
      rows.map((r) => [r.name, r.startedBy ?? null, r.ports, r.stopKind, r.targetId]),
      [
        ['npm run dev', null, [], 'run', 'r1'],
        ['node server.js', 'run:r1', [5173], 'process', 'cc:301'],
      ],
    );
    assert.equal('programId' in rows[0]!, false, 'the program id is never shown');
    const without = runningProcessRows({
      owners: [{ ...run, programId: 'cc' }],
      families: null,
      ports: new Map(),
      projects: [],
      fallback,
    });
    assert.equal('programId' in without[0]!, false);
  });

  it('when the Workspace cannot be asked, each known row shows as before', () => {
    const rows = runningProcessRows({
      owners: [harness],
      families: null,
      ports: new Map(),
      projects: [],
      fallback,
    });
    assert.deepEqual(rows, [{ ...harness, ports: [], ramBytes: 1 }]);
  });

  it('names and stop targets', () => {
    assert.equal(
      processName('/usr/bin/python3 -m http.server 8000'),
      'python3 -m http.server 8000',
    );
    assert.deepEqual(parseProcessTarget('ab12:345'), { id: 'ab12', pid: 345 });
    for (const bad of ['ab12', 'ab12:1', 'zz:12', 'ab:12:13', ':12'])
      assert.equal(parseProcessTarget(bad), null, bad);
  });
});
