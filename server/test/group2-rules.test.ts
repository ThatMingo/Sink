import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { mapSdkModelsToOptions } from '../src/connectors/claude-utils.js';
import {
  buildCodexModelCatalog,
  ensureCodexConfigToml,
  loadCodexBaseInstructions,
  resetCodexBaseInstructionsCache,
} from '../src/connectors/codex-rpc.js';
import { createCodexConnector } from '../src/connectors/codex.js';
import { writePiProvidersFile } from '../src/connectors/pi-models-config.js';
import { createPiConnector, ensurePiRulesFile } from '../src/connectors/pi.js';
import { classifyResponsesProbeStatus } from '../src/provider-checks.js';
import { getPiAgentDir } from '../src/agents/paths.js';
import {
  createMockConnector,
  createTestSessionManager,
  createTestWorkspace,
  defaultLiteLLMRuntime,
  testProvider,
  waitFor,
} from './test-helpers.js';

describe('Group 2 — Pure pass-through, no guessing, everything through LiteLLM', () => {
  it("SINK-03: Pi's rules file is made with only defaultMode (no Sink-authored allowlists), and the user's rules are never changed", async () => {
    const ws = createTestWorkspace();
    try {
      const piAgentDir = getPiAgentDir(ws.dataDir);
      const cfgPath = await ensurePiRulesFile(piAgentDir);
      const written = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as Record<string, unknown>;

      assert.deepEqual(written, { defaultMode: 'ask' });
      assert.equal(written.tools, undefined);
      assert.equal(written.bash, undefined);
      assert.equal(written.headlessAsk, undefined);
      assert.equal(written.outsideCwd, undefined);

      // The user's rules and their own defaultMode stay exactly as written (since 2026-12-20 Pi's rules file is the one
      // place Ask or Deny is set; Sink never changes it).
      const users = JSON.stringify({ defaultMode: 'deny', bash: { deny: ['custom-cmd'] } });
      fs.writeFileSync(cfgPath, users);
      await ensurePiRulesFile(piAgentDir);
      assert.equal(fs.readFileSync(cfgPath, 'utf8'), users);
    } finally {
      ws.cleanup();
    }
  });

  it('SINK-10: Codex never substitutes Sink-authored base_instructions and fails visibly when unavailable', async () => {
    const ws = createTestWorkspace();
    try {
      resetCodexBaseInstructionsCache();

      // Fake failing codex binary (prints no base_instructions)
      const brokenCodex = path.join(ws.rootDir, 'broken-codex.mjs');
      fs.writeFileSync(brokenCodex, '#!/usr/bin/env node\nprocess.exit(1);\n', { mode: 0o755 });

      const loaded = await loadCodexBaseInstructions(brokenCodex, ws.dataDir);
      assert.equal(loaded, null, 'Must return null when codex debug models fails');

      // buildCodexModelCatalog must reject empty instructions
      assert.throws(
        () => buildCodexModelCatalog({ models: [{ id: 'mac-oai/qwen' }], modelLimits: {} }, ''),
        /native base_instructions/i,
      );

      // ensureCodexConfigToml must throw visibly when launching Codex
      await assert.rejects(
        () =>
          ensureCodexConfigToml(
            path.join(ws.dataDir, 'codex-home'),
            { baseUrl: 'http://127.0.0.1:4000', models: [{ id: 'mac-oai/qwen' }], modelLimits: {} },
            { binPath: brokenCodex, dataDir: ws.dataDir },
          ),
        /Sink will not substitute custom instructions/i,
      );

      // Passive sync skips cleanly without writing fake instructions
      const passive = await ensureCodexConfigToml(
        path.join(ws.dataDir, 'codex-home-passive'),
        { baseUrl: 'http://127.0.0.1:4000', models: [{ id: 'mac-oai/qwen' }], modelLimits: {} },
        { binPath: brokenCodex, dataDir: ws.dataDir, allowSkipWhenCodexMissing: true },
      );
      assert.equal(passive.skipped, true);
      assert.equal(fs.existsSync(passive.catalogPath), false);
    } finally {
      resetCodexBaseInstructionsCache();
      ws.cleanup();
    }
  });

  it("SINK-10: a reading of Codex's instructions answers only for the program it read", async () => {
    const ws = createTestWorkspace();
    try {
      resetCodexBaseInstructionsCache();
      const working = path.join(ws.rootDir, 'working-codex.mjs');
      fs.writeFileSync(
        working,
        `#!/usr/bin/env node\nconsole.log(JSON.stringify({ models: [{ base_instructions: 'native' }] }));\n`,
        { mode: 0o755 },
      );
      const broken = path.join(ws.rootDir, 'broken-codex.mjs');
      fs.writeFileSync(broken, '#!/usr/bin/env node\nprocess.exit(1);\n', { mode: 0o755 });

      // Sink's background reading (at start, or when settings change) is still running when a turn asks for
      // another program's instructions: the turn gets its own program's answer, not the other reading's.
      const background = loadCodexBaseInstructions(broken, ws.dataDir);
      const forTurn = loadCodexBaseInstructions(working, ws.dataDir);
      assert.equal(await background, null);
      assert.equal(await forTurn, 'native');
    } finally {
      resetCodexBaseInstructionsCache();
      ws.cleanup();
    }
  });

  it('SINK-12 & SINK-15: Single Codex catalog writer declares no capability a provider did not report', async () => {
    const box = testProvider({
      models: { openai: [{ name: 'plain-model', contextWindow: 65536 }] },
    });
    const { catalog } = buildCodexModelCatalog(
      { providers: [box] },
      'Native Codex instructions from codex debug models',
    );

    const plain = catalog.models.find((m) => m.slug === 'plain-model');
    assert.ok(plain);
    assert.equal(plain.context_window, 65536);
    assert.equal(plain.supports_reasoning_summaries, undefined);
    assert.equal(plain.default_reasoning_summary, undefined);
    assert.equal(plain.default_reasoning_level, undefined);
    assert.deepEqual(plain.supported_reasoning_levels, []);
    assert.equal(plain.supports_parallel_tool_calls, false);
    assert.equal(plain.input_modalities, undefined);
    assert.equal(plain.shell_type, 'default');

    // Codex connector capabilities must also not invent effort support
    const ws = createTestWorkspace();
    try {
      const runtime = defaultLiteLLMRuntime({ providers: [box] });
      const codex = createCodexConnector({
        dataDir: ws.dataDir,
        harnessesDir: ws.harnessesDir,
        litellm: () => runtime,
      });
      const caps = await codex.getCapabilities(runtime);
      const option = caps.models.find((m) => m.id === 'sink-box-1/plain-model');
      assert.equal(option?.supportsEffort, false);
      assert.deepEqual(option?.effortLevels, []);
    } finally {
      ws.cleanup();
    }
  });

  it("SINK-13 & SINK-14: Sink's providers for Pi declare only discovered capabilities; Pi's models file stays the owner's", async () => {
    const ws = createTestWorkspace();
    try {
      const piDir = getPiAgentDir(ws.dataDir);
      fs.mkdirSync(piDir, { recursive: true });
      const modelsPath = path.join(piDir, 'models.json');
      const owners = JSON.stringify({
        $schema: 'https://example.com/pi-models.schema.json',
        providers: {
          customProvider: {
            baseUrl: 'http://localhost:9999/v1',
            api: 'openai-completions',
            models: [],
          },
        },
      });
      fs.writeFileSync(modelsPath, owners);

      const file = await writePiProvidersFile(
        fs.mkdtempSync(path.join(os.tmpdir(), 'sink-data-')),
        defaultLiteLLMRuntime({
          providers: [
            testProvider({ models: { openai: [{ name: 'basic-model', contextWindow: 65536 }] } }),
          ],
        }),
      );
      const doc = JSON.parse(fs.readFileSync(file, 'utf8')) as {
        providers: Record<string, { models?: Array<Record<string, unknown>> }>;
      };
      const basic = doc.providers['sink-box-1']?.models?.find((e) => e.id === 'basic-model');
      assert.ok(basic);
      assert.equal(basic.reasoning, undefined, 'Must not fabricate reasoning: true');
      assert.equal(basic.input, undefined, 'Must not fabricate vision input');

      // A settings change (LiteLLMManager.syncHarnessConfigs) never touches Pi's models file (review M3 re-check).
      await ws.litellm.syncHarnessConfigs();
      assert.equal(fs.readFileSync(modelsPath, 'utf8'), owners);
    } finally {
      ws.cleanup();
    }
  });

  it('SINK-16: Claude model picker only declares effort support when discovered', () => {
    const models = mapSdkModelsToOptions([
      { value: 'sdk-unknown', displayName: 'SDK Unknown' },
      {
        value: 'sdk-effort',
        displayName: 'SDK Effort',
        supportsEffort: true,
        supportedEffortLevels: ['low', 'high'],
      },
    ]);

    const sdkUnknown = models.find((m) => m.id === 'sdk-unknown');
    assert.equal(sdkUnknown?.supportsEffort, false);
    assert.deepEqual(sdkUnknown?.effortLevels, []);

    const sdkEffort = models.find((m) => m.id === 'sdk-effort');
    assert.equal(sdkEffort?.supportsEffort, true);
    assert.deepEqual(
      sdkEffort?.effortLevels?.map((e) => e.id),
      ['low', 'high'],
    );
  });

  it('SINK-22 & SINK-31: Pi waits strictly for agent_settled, and shows only the models Sink gave it', async () => {
    const ws = createTestWorkspace();
    const prevPiBin = process.env.SINK_PI_BIN;
    try {
      const fakePi = path.join(ws.rootDir, 'fake-pi-s22-31.mjs');
      // Emits non-litellm models + unknown-reasoning litellm model, and delays agent_settled after agent_end
      fs.writeFileSync(
        fakePi,
        `#!/usr/bin/env node
import readline from 'node:readline';
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  if (msg.type === 'get_state') {
    console.log(JSON.stringify({ type: 'response', id: msg.id, command: 'get_state', success: true, data: { sessionId: 's-22', sessionFile: '/tmp/s22.jsonl' } }));
  } else if (msg.type === 'get_available_models') {
    console.log(JSON.stringify({
      type: 'response',
      id: msg.id,
      command: 'get_available_models',
      success: true,
      data: {
        models: [
          { id: 'anthropic-direct/claude', provider: 'anthropic', reasoning: true },
          { id: 'mac-oai/no-reasoning-flag', provider: 'litellm' },
          { id: 'mac-oai/yes-reasoning', provider: 'litellm', reasoning: true }
        ]
      }
    }));
  } else if (msg.type === 'get_commands') {
    console.log(JSON.stringify({ type: 'response', id: msg.id, command: 'get_commands', success: true, data: { commands: [] } }));
  } else if (msg.type === 'set_model') {
    console.log(JSON.stringify({ type: 'response', id: msg.id, command: 'set_model', success: true }));
  } else if (msg.type === 'prompt') {
    console.log(JSON.stringify({ type: 'response', id: msg.id, command: 'prompt', success: true }));
    console.log(JSON.stringify({ type: 'agent_start' }));
    console.log(JSON.stringify({ type: 'agent_end' }));
    setTimeout(() => {
      console.log(JSON.stringify({ type: 'agent_settled' }));
    }, 150);
  }
});
`,
        { mode: 0o755 },
      );

      process.env.SINK_PI_BIN = fakePi;
      const project = await ws.store.createNewProject('sink2231-proj');
      const litellm = defaultLiteLLMRuntime({ providers: [testProvider()] });
      const pi = createPiConnector({
        dataDir: ws.dataDir,
        harnessesDir: ws.harnessesDir,
        litellm: () => litellm,
      });

      const completedTimestamps: number[] = [];
      const startedAt = Date.now();
      await pi.sendTurn({
        sessionId: 's-22-31',
        projectId: project.id,
        projectPath: project.path,
        externalSessionId: null,
        externalSessionPath: null,
        text: 'hello',
        attachments: [],
        model: null,
        effort: null,
        approvalMode: 'auto',
        permissionModes: { piPermissions: 'allow' },
        extraControlValues: {},
        litellm,
        dataDir: ws.dataDir,
        detailedLog: false,
        signal: new AbortController().signal,
        onEvent: (evt) => {
          if (evt.type === 'completed') completedTimestamps.push(Date.now());
        },
        requestApproval: async () => ({ approvalId: 'a', optionId: 'cancel', cancelled: true }),
      });

      // SINK-22: Must wait until agent_settled (~150ms after agent_end)
      assert.equal(completedTimestamps.length, 1);
      assert.ok(completedTimestamps[0] - startedAt >= 120, 'Turn must wait for agent_settled');

      // SINK-31: the models are Settings → Providers' only, never what Pi reports of its own, and none assumes reasoning
      const caps = await pi.getCapabilities(litellm);
      assert.deepEqual(
        caps.models.map((m) => m.id),
        ['sink-box-1/qwen'],
      );
      assert.equal(caps.models[0].supportsEffort, false);

      await pi.closeAllProcesses();
    } finally {
      if (prevPiBin === undefined) delete process.env.SINK_PI_BIN;
      else process.env.SINK_PI_BIN = prevPiBin;
      ws.cleanup();
    }
  });

  it('SINK-36: LiteLLM /v1/responses probe does not treat 5xx errors as supported', () => {
    assert.equal(classifyResponsesProbeStatus(200, JSON.stringify({ id: 'resp_1' })), true);
    // A success that isn't JSON (a sign-in page) says nothing (review A re-check 2, finding 16).
    assert.equal(classifyResponsesProbeStatus(200, '<html>Sign in</html>'), null);
    const err = JSON.stringify({ error: { message: 'input is required' } });
    assert.equal(classifyResponsesProbeStatus(400, err), true);
    assert.equal(
      classifyResponsesProbeStatus(422, JSON.stringify({ detail: [{ loc: ['input'] }] })),
      true,
    );
    // A proxy's page, an empty object or no body says nothing (review A re-check, finding 16).
    assert.equal(classifyResponsesProbeStatus(400, '<html>Bad request</html>'), null);
    assert.equal(classifyResponsesProbeStatus(400, '{}'), null);
    assert.equal(classifyResponsesProbeStatus(422), null);
    assert.equal(classifyResponsesProbeStatus(404), false);
    assert.equal(classifyResponsesProbeStatus(405), false);
    assert.equal(classifyResponsesProbeStatus(501), false);
    assert.equal(classifyResponsesProbeStatus(500), null);
    assert.equal(classifyResponsesProbeStatus(502), null);
    assert.equal(classifyResponsesProbeStatus(503), null);
    assert.equal(classifyResponsesProbeStatus(401), null);
  });

  it('SINK-71: User text with leading/trailing whitespace and newlines is sent verbatim', async () => {
    const ws = createTestWorkspace();
    try {
      const project = await ws.store.createNewProject('sink71-proj');
      const receivedTexts: string[] = [];
      const mgr = createTestSessionManager(ws, {
        claude: createMockConnector('claude', {
          async sendTurn(ctx) {
            receivedTexts.push(ctx.text);
            ctx.onEvent({ type: 'completed', status: 'completed', answerText: 'ok' });
          },
        }),
      });

      const verbatim = '    indented code\n\n  trailing spaces  \n';
      const { session } = await mgr.createSessionAndSend({
        projectId: project.id,
        harnessId: 'claude',
        text: verbatim,
      });
      await waitFor(() => receivedTexts.length > 0, 'the harness to get the turn');

      assert.equal(receivedTexts[0], verbatim);
      const turns = ws.store.getSessionTurns(session.id);
      assert.equal(turns[0].userMessage.text, verbatim);

      // Verify Composer.tsx no longer trims draft.text when submitting
      const composerSrc = fs.readFileSync(
        path.resolve(process.cwd(), 'web/src/components/Composer.tsx'),
        'utf8',
      );
      assert.equal(composerSrc.includes('const textToSend = draft.text.trim()'), false);
      assert.ok(composerSrc.includes('const textToSend = draft.text;'));
    } finally {
      ws.cleanup();
    }
  });
});
