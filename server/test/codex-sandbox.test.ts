import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  ensureCodexConfigToml,
  resetCodexBaseInstructionsCache,
} from '../src/connectors/codex-rpc.js';
import { codexSandboxStarts, resetCodexSandboxCheck } from '../src/connectors/codex/sandbox.js';
import {
  buildCodexPermissionModeGroups,
  CODEX_SANDBOX_CANT_START_REASON,
  resolveCodexSandboxMode,
} from '../src/connectors/codex/types.js';
import { createTestWorkspace, defaultLiteLLMRuntime } from './test-helpers.js';

// Owner's diagnostic report (2026-12-09): inside Sink's container Codex's own sandbox (bubblewrap) can't start,
// because Docker's standard safety filter forbids it. The owner chose: Sink's container and agent wall are then
// Codex's sandbox, and the Sandbox setting says so.

/** A stand-in Codex whose `codex sandbox -- true` works or fails the way the real one does in the container. */
function writeCodex(dir: string, name: string, sandboxStarts: boolean): string {
  const bin = path.join(dir, name);
  fs.writeFileSync(
    bin,
    `#!/usr/bin/env node
if (process.argv[2] === 'debug' && process.argv[3] === 'models') {
  console.log(JSON.stringify({ models: [{ base_instructions: 'native' }] }));
  process.exit(0);
}
if (process.argv[2] === 'sandbox') {
  ${
    sandboxStarts
      ? 'process.exit(0);'
      : `process.stderr.write('WARNING: proceeding, even though we could not create PATH aliases\\n');
  process.stderr.write('\\u001b[31mbwrap: No permissions to create new namespace\\u001b[0m\\n');
  process.exit(1);`
  }
}
process.exit(3);
`,
    { mode: 0o755 },
  );
  return bin;
}

describe("Codex's own sandbox where it can't start", () => {
  it('asks Codex itself, once per program, and says why in the log', async () => {
    const ws = createTestWorkspace();
    try {
      resetCodexSandboxCheck();
      const works = writeCodex(ws.rootDir, 'works.mjs', true);
      const blocked = writeCodex(ws.rootDir, 'blocked.mjs', false);
      const logs: string[] = [];
      assert.equal(await codexSandboxStarts(works, ws.dataDir), true);
      assert.equal(await codexSandboxStarts(blocked, ws.dataDir, (_l, m) => logs.push(m)), false);
      assert.equal(logs.length, 1);
      assert.match(logs[0], /can't start here \(bwrap: No permissions to create new namespace\)/);
      assert.ok(!logs[0].includes('\u001b'), 'no colour codes in the log');
      // Kept per program: asking again doesn't run Codex again.
      fs.writeFileSync(blocked, '#!/usr/bin/env node\nprocess.exit(0);\n', { mode: 0o755 });
      assert.equal(await codexSandboxStarts(blocked, ws.dataDir), false);
      // Installing or updating Codex asks the new program.
      resetCodexSandboxCheck();
      assert.equal(await codexSandboxStarts(blocked, ws.dataDir), true);
      assert.equal(await codexSandboxStarts(null, ws.dataDir), null);
      // The check leaves nothing behind in the agents' temp folder.
      const left = fs
        .readdirSync(ws.dataDir, { recursive: true })
        .filter((f) => String(f).includes('sink-codex-sandbox-probe-'));
      assert.deepEqual(left, []);
    } finally {
      resetCodexSandboxCheck();
      ws.cleanup();
    }
  });

  it('the Sandbox setting offers only Full access, with the reason, and makes it the default', () => {
    const sandbox = (starts: boolean | null) =>
      buildCodexPermissionModeGroups(starts).find((g) => g.id === 'codexSandboxMode')!;

    for (const starts of [true, null]) {
      const group = sandbox(starts);
      assert.equal(group.defaultValue, 'workspace-write');
      assert.ok(group.options.every((o) => !o.unavailable));
    }

    const group = sandbox(false);
    assert.equal(group.defaultValue, 'danger-full-access');
    const byId = Object.fromEntries(group.options.map((o) => [o.id, o]));
    assert.equal(byId['workspace-write'].unavailable, true);
    assert.equal(byId['read-only'].unavailable, true);
    assert.equal(byId['workspace-write'].unavailableReason, CODEX_SANDBOX_CANT_START_REASON);
    assert.ok(!byId['danger-full-access'].unavailable);
    // The Approval policy stays as it is.
    assert.deepEqual(
      buildCodexPermissionModeGroups(false)[0],
      buildCodexPermissionModeGroups(true)[0],
    );
  });

  it('a turn runs with full access whatever was saved, only when the sandbox cannot start', () => {
    const saved = { codexSandboxMode: 'workspace-write' };
    assert.equal(resolveCodexSandboxMode(saved, {}, false), 'danger-full-access');
    assert.equal(
      resolveCodexSandboxMode({ codexSandboxMode: 'read-only' }, {}, false),
      'danger-full-access',
    );
    assert.equal(resolveCodexSandboxMode(saved, {}, true), 'workspace-write');
    assert.equal(resolveCodexSandboxMode(saved, {}, null), 'workspace-write');
    assert.equal(resolveCodexSandboxMode(undefined, undefined), 'workspace-write');
  });

  it("Codex's settings file names full access only when the sandbox cannot start (no bubblewrap message)", async () => {
    const ws = createTestWorkspace();
    try {
      resetCodexSandboxCheck();
      resetCodexBaseInstructionsCache();
      const litellm = defaultLiteLLMRuntime({
        baseUrl: 'http://127.0.0.1:4000',
        models: [],
        modelLimits: {},
      });
      for (const [starts, expected] of [
        [true, 'workspace-write'],
        [false, 'danger-full-access'],
      ] as const) {
        const bin = writeCodex(ws.rootDir, `codex-${starts}.mjs`, starts);
        const home = path.join(ws.dataDir, `codex-home-${starts}`);
        const { configArgs } = await ensureCodexConfigToml(home, litellm, {
          binPath: bin,
          dataDir: ws.dataDir,
        });
        assert.ok(configArgs.includes(`sandbox_mode="${expected}"`), configArgs.join(' '));
      }
    } finally {
      resetCodexSandboxCheck();
      resetCodexBaseInstructionsCache();
      ws.cleanup();
    }
  });
});
