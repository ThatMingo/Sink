import assert from 'node:assert/strict';
import fs from 'node:fs';
import { validateHeaderValue } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { ApprovalResolution } from '@sink/shared';
import { AuthService } from '../src/auth.js';
import { resolveClaudeApprovalToPermissionResult } from '../src/connectors/claude-utils.js';
import {
  assertClaudePermissionModeAvailable,
  buildClaudeSubprocessEnv,
  createClaudeConnector,
} from '../src/connectors/claude.js';
import { buildCodexChildEnv } from '../src/connectors/codex-rpc.js';
import { createCodexConnector } from '../src/connectors/codex.js';
import {
  buildPiChildEnv,
  buildPiPermissionModeGroups,
  createPiConnector,
  verifyPiPermissionExtensionActivated,
} from '../src/connectors/pi.js';
import { buildAttachmentResponseHeaders, getClientIp } from '../src/routes.js';
import { StoreError, TranscriptCorruptedError } from '../src/store.js';
import {
  createMockConnector,
  createTestSessionManager,
  createTestWorkspace,
  defaultLiteLLMRuntime,
  testProvider,
  waitFor,
} from './test-helpers.js';

describe('Group 1 — Safety, security and correctness', () => {
  it('SINK-01: Claude native Auto is marked unavailable and never becomes Bypass Permissions', async () => {
    const ws = createTestWorkspace();
    try {
      const claude = createClaudeConnector({
        dataDir: ws.dataDir,
        harnessesDir: ws.harnessesDir,
        litellm: () => defaultLiteLLMRuntime(),
      });

      const caps = await claude.getCapabilities(defaultLiteLLMRuntime());
      const permGroup = caps.permissionModeGroups?.find((g) => g.id === 'permissionMode');
      assert.ok(permGroup, 'Claude permissionMode group should exist');

      const autoOpt = permGroup.options.find((o) => o.id === 'auto');
      assert.ok(autoOpt, 'Claude Auto option should be listed');
      assert.equal(autoOpt.unavailable, true);
      assert.ok(autoOpt.unavailableReason && autoOpt.unavailableReason.length > 0);

      // Direct helper check
      assert.throws(() => assertClaudePermissionModeAvailable('auto'), /unavailable/i);

      // Connector setters must reject native auto rather than mapping to bypassPermissions
      await assert.rejects(
        () => claude.setPermissionModes!('sess-1', { permissionMode: 'auto' }),
        /unavailable/i,
      );

      // SessionManager must also reject native auto using capability metadata
      ws.store.mergeCapabilities('claude', caps);
      const project = await ws.store.createNewProject('sink01-proj');
      const mgr = createTestSessionManager(ws, { claude });
      await assert.rejects(
        () =>
          mgr.createSessionAndSend({
            projectId: project.id,
            harnessId: 'claude',
            text: 'hello',
            permissionModes: { permissionMode: 'auto' },
          }),
        (err: unknown) => err instanceof StoreError && err.statusCode === 400,
      );
    } finally {
      ws.cleanup();
    }
  });

  it('SINK-02: Pi Ask/Deny mode fails closed when permission extension is absent or fails to activate', async () => {
    // 1. Permission mode groups mark Follow Pi's rules (where Ask and Deny are set since 2026-12-20) unavailable when
    // the extension isn't installed; Allow everything stays, and is not chosen by itself.
    const groupsWhenMissing = buildPiPermissionModeGroups(false);
    const rulesOpt = groupsWhenMissing[0].options.find((o) => o.id === 'rules');
    assert.equal(rulesOpt?.unavailable, true);
    assert.ok(rulesOpt?.unavailableReason);
    assert.equal(groupsWhenMissing[0].defaultValue, 'rules');
    assert.deepEqual(
      groupsWhenMissing[0].options.map((o) => o.id),
      ['rules', 'allow'],
    );

    // 2. Activation verification fails when /permissions extension command is missing or errored
    const missingCmd = verifyPiPermissionExtensionActivated({
      commands: [{ name: '/compact', source: 'builtin' }],
      extensionErrors: [],
      stderrLines: [],
    });
    assert.equal(missingCmd.activated, false);
    assert.match(missingCmd.reason ?? '', /permissions/i);

    const erroredExt = verifyPiPermissionExtensionActivated({
      commands: [{ name: 'permissions', source: 'extension' }],
      extensionErrors: ['Failed to load @pi-kit/permissions: syntax error'],
      stderrLines: [],
    });
    assert.equal(erroredExt.activated, false);

    const activeExt = verifyPiPermissionExtensionActivated({
      commands: [{ name: 'permissions', source: 'extension' }],
      extensionErrors: [],
      stderrLines: [],
    });
    assert.equal(activeExt.activated, true);

    // 3. End-to-end fail-closed test with a fake Pi binary that omits /permissions in get_commands
    const ws = createTestWorkspace();
    const prevPiBin = process.env.SINK_PI_BIN;
    try {
      const fakeBin = path.join(ws.rootDir, 'fake-pi.mjs');
      // Fake Pi RPC server responds to get_state / get_available_models / get_commands without /permissions
      fs.writeFileSync(
        fakeBin,
        `#!/usr/bin/env node
import readline from 'node:readline';
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  if (msg.type === 'get_state') {
    console.log(JSON.stringify({ type: 'response', id: msg.id, command: 'get_state', success: true, data: { sessionId: 'ext-1', sessionFile: '/tmp/s.jsonl' } }));
  } else if (msg.type === 'get_available_models') {
    console.log(JSON.stringify({ type: 'response', id: msg.id, command: 'get_available_models', success: true, data: { models: [] } }));
  } else if (msg.type === 'get_commands') {
    console.log(JSON.stringify({ type: 'response', id: msg.id, command: 'get_commands', success: true, data: { commands: [{ name: 'compact', source: 'builtin' }] } }));
  }
});
`,
        { mode: 0o755 },
      );

      // Put a fake @pi-kit/permissions package in harnessesDir so path resolution passes,
      // proving that path presence alone does NOT allow Ask mode if activation fails!
      const fakeExtDir = path.join(
        ws.harnessesDir,
        'node_modules',
        '@pi-kit',
        'permissions',
        'extensions',
      );
      fs.mkdirSync(fakeExtDir, { recursive: true });
      fs.writeFileSync(path.join(fakeExtDir, 'index.ts'), 'export default function() {}');
      // Every npm package has one; Sink reads it to find the add-on's entry file.
      fs.writeFileSync(
        path.join(path.dirname(fakeExtDir), 'package.json'),
        JSON.stringify({ name: '@pi-kit/permissions', pi: { extensions: ['./extensions'] } }),
      );

      process.env.SINK_PI_BIN = fakeBin;
      const project = await ws.store.createNewProject('sink02-proj');
      const pi = createPiConnector({
        dataDir: ws.dataDir,
        harnessesDir: ws.harnessesDir,
        litellm: () => defaultLiteLLMRuntime(),
      });

      await assert.rejects(
        () =>
          pi.sendTurn({
            sessionId: 'sess-pi-ask',
            projectId: project.id,
            projectPath: project.path,
            externalSessionId: null,
            externalSessionPath: null,
            text: 'run something',
            attachments: [],
            model: null,
            effort: null,
            approvalMode: 'ask',
            permissionModes: { piPermissions: 'ask' },
            extraControlValues: {},
            litellm: defaultLiteLLMRuntime(),
            dataDir: ws.dataDir,
            detailedLog: false,
            signal: new AbortController().signal,
            onEvent: () => {},
            requestApproval: async () => ({ approvalId: 'a', optionId: 'cancel', cancelled: true }),
          }),
        /Refusing to run Pi in Follow Pi's rules mode/i,
      );
      // Process must have been terminated and not kept warm
      assert.equal(pi.listRunningProcesses().length, 0);
    } finally {
      if (prevPiBin === undefined) delete process.env.SINK_PI_BIN;
      else process.env.SINK_PI_BIN = prevPiBin;
      ws.cleanup();
    }
  });

  it('SINK-05: Cancelling an approval without a deny option sets cancelled=true instead of picking the last option', async () => {
    const ws = createTestWorkspace();
    try {
      const project = await ws.store.createNewProject('sink05-proj');
      let capturedResolution: ApprovalResolution | null = null;
      let releaseTurn!: () => void;

      const mockConnector = createMockConnector('claude', {
        async sendTurn(ctx) {
          capturedResolution = await ctx.requestApproval({
            id: 'appr-no-deny',
            kind: 'user_input',
            title: 'Choose target',
            options: [
              { id: 'opt-a', label: 'Option A', style: 'tinted', role: 'approve' },
              { id: 'opt-b', label: 'Delete prod DB', style: 'tinted', role: 'approve' },
            ],
          });
          await new Promise<void>((r) => {
            releaseTurn = r;
          });
          ctx.onEvent({ type: 'completed', status: 'interrupted', answerText: '' });
        },
      });

      const mgr = createTestSessionManager(ws, { claude: mockConnector });
      const { session } = await mgr.createSessionAndSend({
        projectId: project.id,
        harnessId: 'claude',
        text: 'go',
      });

      await waitFor(() => mgr.listPendingApprovals().length > 0, 'the approval to register');
      assert.equal(mgr.listPendingApprovals().length, 1);

      await mgr.interruptSession(session.id);
      releaseTurn?.();
      await waitFor(() => capturedResolution !== null, 'the approval to resolve');

      assert.ok(capturedResolution, 'Approval should have resolved on interrupt');
      assert.equal((capturedResolution as ApprovalResolution).cancelled, true);
      assert.notEqual((capturedResolution as ApprovalResolution).optionId, 'opt-b');

      // Claude mapper must treat cancelled=true as deny + interrupt
      const claudePerm = resolveClaudeApprovalToPermissionResult(
        {
          id: 'appr-no-deny',
          kind: 'user_input',
          title: 'Choose target',
          options: [
            { id: 'opt-a', label: 'Option A', style: 'tinted', role: 'approve' },
            { id: 'opt-b', label: 'Delete prod DB', style: 'tinted', role: 'approve' },
          ],
        },
        { cmd: 'echo hi' },
        capturedResolution as ApprovalResolution,
        'tool-1',
      );
      assert.equal(claudePerm.behavior, 'deny');
    } finally {
      ws.cleanup();
    }
  });

  it('SINK-06 & SINK-07: Pi reserves warm processes atomically and fails instead of continuing after switch_session error', async () => {
    const ws = createTestWorkspace();
    const prevPiBin = process.env.SINK_PI_BIN;
    try {
      const fakeBin = path.join(ws.rootDir, 'fake-pi-s67.mjs');
      const promptLog = path.join(ws.rootDir, 'prompts.log');
      const sessionFile = path.join(ws.rootDir, 'session-a.jsonl');
      fs.writeFileSync(sessionFile, '{"type":"session","id":"sess-a"}\n');

      // Fake Pi that delays switch_session (for SINK-06 race) and fails switch_session when path includes "fail" (SINK-07)
      fs.writeFileSync(
        fakeBin,
        `#!/usr/bin/env node
import fs from 'node:fs';
import readline from 'node:readline';
const logPath = ${JSON.stringify(promptLog)};
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  if (msg.type === 'get_state') {
    console.log(JSON.stringify({ type: 'response', id: msg.id, command: 'get_state', success: true, data: { sessionId: 'ext-init', sessionFile: '/tmp/init.jsonl' } }));
  } else if (msg.type === 'get_available_models') {
    console.log(JSON.stringify({ type: 'response', id: msg.id, command: 'get_available_models', success: true, data: { models: [] } }));
  } else if (msg.type === 'get_commands') {
    console.log(JSON.stringify({ type: 'response', id: msg.id, command: 'get_commands', success: true, data: { commands: [] } }));
  } else if (msg.type === 'new_session') {
    setTimeout(() => {
      console.log(JSON.stringify({ type: 'response', id: msg.id, command: 'new_session', success: true }));
    }, 60);
  } else if (msg.type === 'switch_session') {
    if (String(msg.sessionPath || '').includes('fail')) {
      console.log(JSON.stringify({ type: 'response', id: msg.id, command: 'switch_session', success: false, error: 'corrupt target session' }));
    } else {
      console.log(JSON.stringify({ type: 'response', id: msg.id, command: 'switch_session', success: true }));
    }
  } else if (msg.type === 'prompt') {
    fs.appendFileSync(logPath, JSON.stringify({ pid: process.pid, message: msg.message }) + '\\n');
    console.log(JSON.stringify({ type: 'response', id: msg.id, command: 'prompt', success: true }));
    console.log(JSON.stringify({ type: 'agent_start' }));
    console.log(JSON.stringify({ type: 'agent_end' }));
    console.log(JSON.stringify({ type: 'agent_settled' }));
  }
});
`,
        { mode: 0o755 },
      );

      process.env.SINK_PI_BIN = fakeBin;
      const project = await ws.store.createNewProject('sink0607-proj');
      const pi = createPiConnector({
        dataDir: ws.dataDir,
        harnessesDir: ws.harnessesDir,
        litellm: () => defaultLiteLLMRuntime(),
      });

      const mkCtx = (
        sessionId: string,
        text: string,
        externalSessionPath: string | null = null,
      ) => ({
        sessionId,
        projectId: project.id,
        projectPath: project.path,
        externalSessionId: null,
        externalSessionPath,
        text,
        attachments: [],
        model: null,
        effort: null,
        approvalMode: 'auto' as const,
        permissionModes: { piPermissions: 'allow' },
        extraControlValues: {},
        litellm: defaultLiteLLMRuntime(),
        dataDir: ws.dataDir,
        detailedLog: false,
        signal: new AbortController().signal,
        onEvent: () => {},
        requestApproval: async () => ({ approvalId: 'a', optionId: 'cancel', cancelled: true }),
      });

      // Warm up one process
      await pi.sendTurn(mkCtx('s-warmup', 'warmup'));
      assert.equal(pi.listRunningProcesses().length, 1);

      // SINK-06: Two concurrent turns must NOT share the same warm process
      await Promise.all([
        pi.sendTurn(mkCtx('s-concurrent-1', 'first')),
        pi.sendTurn(mkCtx('s-concurrent-2', 'second')),
      ]);
      assert.equal(pi.listRunningProcesses().length, 2);

      // SINK-07: Failed switch_session must reject and never send the prompt
      const failSessionPath = path.join(ws.rootDir, 'fail-session.jsonl');
      fs.writeFileSync(failSessionPath, '{}\n');
      const beforeLines = fs.readFileSync(promptLog, 'utf8').trim().split('\n').length;

      await assert.rejects(
        () => pi.sendTurn(mkCtx('s-switch-fail', 'DO NOT SEND', failSessionPath)),
        /switch Pi session/i,
      );

      const afterLines = fs.readFileSync(promptLog, 'utf8').trim().split('\n').length;
      assert.equal(afterLines, beforeLines, 'Prompt must not be sent after failed switch_session');

      await pi.closeAllProcesses();
    } finally {
      if (prevPiBin === undefined) delete process.env.SINK_PI_BIN;
      else process.env.SINK_PI_BIN = prevPiBin;
      ws.cleanup();
    }
  });

  it('SINK-08: resolveApproval validates optionId & rejects updatedInput before removing pending approval', async () => {
    const ws = createTestWorkspace();
    try {
      const project = await ws.store.createNewProject('sink08-proj');
      let resolved: ApprovalResolution | null = null;

      const mockConnector = createMockConnector('claude', {
        async sendTurn(ctx) {
          resolved = await ctx.requestApproval({
            id: 'appr-validate',
            kind: 'command',
            title: 'Run command',
            options: [
              { id: 'allow', label: 'Allow', style: 'harness', role: 'approve' },
              { id: 'deny', label: 'Deny', style: 'destructive', role: 'deny' },
            ],
          });
          ctx.onEvent({ type: 'completed', status: 'completed', answerText: 'done' });
        },
      });

      const mgr = createTestSessionManager(ws, { claude: mockConnector });
      await mgr.createSessionAndSend({
        projectId: project.id,
        harnessId: 'claude',
        text: 'go',
      });
      await waitFor(() => mgr.listPendingApprovals().length > 0, 'the approval to register');

      // Invalid optionId must fail with 400 and KEEP approval pending
      const badOpt = mgr.resolveApproval('appr-validate', { optionId: 'nonexistent' }, 'admin');
      assert.equal(badOpt.ok, false);
      if (!badOpt.ok) assert.equal(badOpt.statusCode, 400);
      assert.equal(mgr.listPendingApprovals().length, 1);

      // Arbitrary updatedInput must fail with 400 and KEEP approval pending
      const badUpdatedInput = mgr.resolveApproval(
        'appr-validate',
        { optionId: 'allow', updatedInput: { command: 'rm -rf /' } },
        'admin',
      );
      assert.equal(badUpdatedInput.ok, false);
      if (!badUpdatedInput.ok) assert.equal(badUpdatedInput.statusCode, 400);
      assert.equal(mgr.listPendingApprovals().length, 1);

      // Valid optionId succeeds cleanly
      const good = mgr.resolveApproval('appr-validate', { optionId: 'allow' }, 'admin');
      assert.equal(good.ok, true);
      assert.equal(mgr.listPendingApprovals().length, 0);
      await waitFor(() => resolved !== null, 'the harness to get the answer');
      assert.equal((resolved as ApprovalResolution | null)?.optionId, 'allow');

      // Claude utility must ignore any updatedInput on normal tool approvals
      const originalInput = { command: 'ls -la' };
      const permResult = resolveClaudeApprovalToPermissionResult(
        {
          id: 'appr-validate',
          kind: 'command',
          title: 'Run command',
          options: [{ id: 'allow', label: 'Allow', style: 'harness', role: 'approve' }],
        },
        originalInput,
        { approvalId: 'appr-validate', optionId: 'allow', updatedInput: { command: 'evil' } },
      );
      assert.equal(permResult.behavior, 'allow');
      if (permResult.behavior === 'allow') {
        assert.deepEqual(permResult.updatedInput, originalInput);
      }
    } finally {
      ws.cleanup();
    }
  });

  it('SINK-09: Attachment resolver rejects unregistered storage paths and null/malformed entries', async () => {
    const ws = createTestWorkspace();
    try {
      const project = await ws.store.createNewProject('sink09-proj');
      const mgr = createTestSessionManager(ws);

      // Unregistered client-supplied storagePath must be rejected
      await assert.rejects(
        () =>
          mgr.createSessionAndSend({
            projectId: project.id,
            harnessId: 'claude',
            text: 'read this',
            attachments: [
              {
                id: 'fake-id-999',
                kind: 'file',
                name: 'passwd',
                mimeType: 'text/plain',
                sizeBytes: 100,
                storagePath: '/etc/passwd',
                url: '/api/attachments/fake-id-999',
                createdAt: new Date().toISOString(),
              },
            ],
          }),
        (err: unknown) => err instanceof StoreError && err.statusCode === 400,
      );

      // Null element in attachments must produce 400 StoreError, never a raw TypeError
      await assert.rejects(
        () =>
          mgr.createSessionAndSend({
            projectId: project.id,
            harnessId: 'claude',
            text: 'read this',
            attachments: [null as unknown as never],
          }),
        (err: unknown) => err instanceof StoreError && err.statusCode === 400,
      );

      // Registered attachment succeeds, and client-supplied storagePath cannot override server path
      const saved = ws.store.savePastedTextAttachment({
        name: 'note.txt',
        textContent: 'hello world',
      });
      let receivedStoragePath: string | undefined;
      const mgr2 = createTestSessionManager(ws, {
        claude: createMockConnector('claude', {
          async sendTurn(ctx) {
            receivedStoragePath = ctx.attachments[0]?.storagePath;
            ctx.onEvent({ type: 'completed', status: 'completed', answerText: 'ok' });
          },
        }),
      });
      await mgr2.createSessionAndSend({
        projectId: project.id,
        harnessId: 'claude',
        text: 'check',
        attachments: [{ ...saved, storagePath: '/etc/shadow' }],
      });
      await waitFor(() => receivedStoragePath !== undefined, 'the harness to get the turn');
      assert.equal(receivedStoragePath, saved.storagePath);
    } finally {
      ws.cleanup();
    }
  });

  it('SINK-44: Harness subprocess environments use an explicit allowlist and never leak Sink secrets', () => {
    const poisonedEnv: NodeJS.ProcessEnv = {
      PATH: '/usr/bin:/bin',
      HOME: '/home/sink',
      LANG: 'en_US.UTF-8',
      SINK_PASS: 'super-secret-login-password',
      SINK_USERS: '{"admin":"super-secret"}',
      SINK_SESSION_SECRET: 'super-secret-hmac-key',
      AWS_SECRET_ACCESS_KEY: 'aws-unrelated-secret',
      LITELLM_API_KEY: 'sk-from-server-env',
    };

    const claudeEnv = buildClaudeSubprocessEnv({
      sourceEnv: poisonedEnv,
      baseUrl: 'http://127.0.0.1:4100/anthropic',
      validRoles: { sonnet: 'qwen' },
    });
    assert.equal(claudeEnv.SINK_PASS, undefined);
    assert.equal(claudeEnv.SINK_USERS, undefined);
    assert.equal(claudeEnv.SINK_SESSION_SECRET, undefined);
    assert.equal(claudeEnv.AWS_SECRET_ACCESS_KEY, undefined);
    assert.equal(claudeEnv.LITELLM_API_KEY, undefined);
    assert.equal(claudeEnv.ANTHROPIC_BASE_URL, 'http://127.0.0.1:4100/anthropic');
    // M3: Claude Code never gets a provider key; its gateway pass is added when its program starts.
    assert.equal(claudeEnv.ANTHROPIC_API_KEY, undefined);
    assert.equal(claudeEnv.HOME, '/home/sink');

    const codexEnv = buildCodexChildEnv({
      codexHome: '/tmp/codex-home',
      dataDir: '/tmp/data',
      providerKeys: { SINK_PROVIDER_KEY_BOX_1: 'sk-provider' },
      sourceEnv: poisonedEnv,
    });
    assert.equal(codexEnv.SINK_PASS, undefined);
    assert.equal(codexEnv.SINK_USERS, undefined);
    assert.equal(codexEnv.SINK_SESSION_SECRET, undefined);
    assert.equal(codexEnv.AWS_SECRET_ACCESS_KEY, undefined);
    assert.equal(codexEnv.CODEX_HOME, '/tmp/codex-home');
    assert.equal(codexEnv.LITELLM_API_KEY, undefined);
    assert.equal(codexEnv.SINK_PROVIDER_KEY_BOX_1, 'sk-provider');

    const piEnv = buildPiChildEnv({
      piAgentDir: '/tmp/pi-agent',
      providerKeys: { SINK_PROVIDER_KEY_BOX_1: 'sk-provider' },
      sourceEnv: poisonedEnv,
    });
    assert.equal(piEnv.SINK_PASS, undefined);
    assert.equal(piEnv.SINK_USERS, undefined);
    assert.equal(piEnv.SINK_SESSION_SECRET, undefined);
    assert.equal(piEnv.AWS_SECRET_ACCESS_KEY, undefined);
    assert.equal(piEnv.PI_CODING_AGENT_DIR, '/tmp/pi-agent');
    assert.equal(piEnv.LITELLM_API_KEY, undefined);
    assert.equal(piEnv.SINK_PROVIDER_KEY_BOX_1, 'sk-provider');
  });

  it('SINK-46: Uploaded HTML/SVG/JS attachments are never served inline as active content', () => {
    const htmlHeaders = buildAttachmentResponseHeaders('evil.html', 'text/html');
    assert.equal(htmlHeaders.contentType, 'application/octet-stream');
    assert.ok(htmlHeaders.contentDisposition.startsWith('attachment;'));
    assert.match(htmlHeaders.contentSecurityPolicy, /sandbox/);

    const svgHeaders = buildAttachmentResponseHeaders('xss.svg', 'image/svg+xml');
    assert.equal(svgHeaders.contentType, 'application/octet-stream');
    assert.ok(svgHeaders.contentDisposition.startsWith('attachment;'));

    // Safe raster images stay inline with sandbox CSP
    const pngHeaders = buildAttachmentResponseHeaders('photo.png', 'image/png');
    assert.equal(pngHeaders.contentType, 'image/png');
    assert.ok(pngHeaders.contentDisposition.startsWith('inline;'));
    assert.match(pngHeaders.contentSecurityPolicy, /sandbox/);

    // Unicode filename produces valid HTTP header (also covers SINK-65)
    const unicodeHeaders = buildAttachmentResponseHeaders('测试.txt', 'text/plain');
    assert.doesNotThrow(() =>
      validateHeaderValue('Content-Disposition', unicodeHeaders.contentDisposition),
    );
  });

  it('SINK-47: Corrupted transcripts throw TranscriptCorruptedError and are never overwritten', () => {
    const ws = createTestWorkspace();
    try {
      const sessionId = 'corrupt-session-1';
      const turnsPath = path.join(ws.dataDir, 'sessions', `${sessionId}.json`);
      fs.mkdirSync(path.dirname(turnsPath), { recursive: true });
      const damagedContent = '{not valid json [[[important user conversation';
      fs.writeFileSync(turnsPath, damagedContent, 'utf8');

      // Reading must throw instead of silently returning []
      assert.throws(() => ws.store.getSessionTurns(sessionId), TranscriptCorruptedError);

      // Saving must refuse to overwrite the damaged file
      assert.throws(() => ws.store.saveSessionTurns(sessionId, []), TranscriptCorruptedError);

      // Original file contents must remain intact on disk
      assert.equal(fs.readFileSync(turnsPath, 'utf8'), damagedContent);
    } finally {
      ws.cleanup();
    }
  });

  it('SINK-58: Login rate limiting ignores spoofed X-Forwarded-For when trustProxy is disabled', () => {
    const ws = createTestWorkspace({ trustProxy: false });
    try {
      const auth = new AuthService(ws.config);
      const fakeReq1 = {
        headers: { 'x-forwarded-for': '203.0.113.10' },
        ip: '203.0.113.10',
        socket: { remoteAddress: '192.168.1.60' },
      } as never;
      const fakeReq2 = {
        headers: { 'x-forwarded-for': '198.51.100.99' },
        ip: '198.51.100.99',
        socket: { remoteAddress: '192.168.1.60' },
      } as never;

      const ip1 = getClientIp(fakeReq1, ws.config.trustProxy);
      const ip2 = getClientIp(fakeReq2, ws.config.trustProxy);
      assert.equal(ip1, '192.168.1.60');
      assert.equal(ip2, '192.168.1.60');

      for (let i = 0; i < 25; i++) {
        auth.recordFailedLogin(ip1);
      }
      assert.equal(auth.checkLoginRateLimit(ip1), false);
      // Spoofing X-Forwarded-For must NOT reset the rate limit
      assert.equal(auth.checkLoginRateLimit(ip2), false);
    } finally {
      ws.cleanup();
    }
  });

  it('SINK-66: Registered project replaced by symlink outside SINK_PROJECTS_DIR is rejected', async () => {
    const ws = createTestWorkspace();
    const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-outside-'));
    try {
      const project = await ws.store.createNewProject('sink66-proj');
      assert.equal(project.missing, false);

      // Replace registered project directory with a symlink pointing outside SINK_PROJECTS_DIR
      fs.rmSync(project.path, { recursive: true, force: true });
      fs.symlinkSync(outsideDir, project.path);

      // The project folders are looked at again before the projects are shown.
      await ws.store.refreshProjectFolders();
      const retrieved = ws.store.getProject(project.id);
      assert.ok(retrieved);
      assert.equal(retrieved.missing, true, 'Escaped symlink project must be flagged missing');

      await assert.rejects(
        () => ws.store.assertValidProjectPath(project.path),
        (err: unknown) => err instanceof StoreError && err.statusCode === 403,
      );

      const mgr = createTestSessionManager(ws);
      await assert.rejects(
        () =>
          mgr.createSessionAndSend({
            projectId: project.id,
            harnessId: 'claude',
            text: 'hello',
          }),
        (err: unknown) => err instanceof StoreError && err.statusCode === 403,
      );
    } finally {
      fs.rmSync(outsideDir, { recursive: true, force: true });
      ws.cleanup();
    }
  });

  it('SINK-73: Rejected permission mode change is NOT persisted or broadcast', async () => {
    const ws = createTestWorkspace();
    try {
      const project = await ws.store.createNewProject('sink73-proj');
      const rejectingClaude = createMockConnector('claude', {
        async setPermissionModes() {
          throw new Error('SDK rejected setPermissionMode');
        },
        async setApprovalMode() {
          throw new Error('SDK rejected setApprovalMode');
        },
      });
      const mgr = createTestSessionManager(ws, { claude: rejectingClaude });
      const { session } = await mgr.createSessionAndSend({
        projectId: project.id,
        harnessId: 'claude',
        text: 'hello',
        permissionModes: { permissionMode: 'default' },
      });

      await assert.rejects(
        () =>
          mgr.updateSession(session.id, {
            permissionModes: { permissionMode: 'plan' },
          }),
        /SDK rejected setPermissionMode/,
      );

      const stored = ws.store.getSession(session.id);
      assert.equal(stored?.permissionModes?.permissionMode, 'default');
    } finally {
      ws.cleanup();
    }
  });

  it('SINK-74: Codex does not dispatch turn/start when aborted during startup/thread setup', async () => {
    const ws = createTestWorkspace();
    const prevCodexBin = process.env.CODEX_BIN;
    try {
      const fakeCodex = path.join(ws.rootDir, 'fake-codex.mjs');
      const rpcLog = path.join(ws.rootDir, 'codex-rpc.log');
      fs.writeFileSync(
        fakeCodex,
        `#!/usr/bin/env node
import fs from 'node:fs';
import readline from 'node:readline';
const logPath = ${JSON.stringify(rpcLog)};
if (process.argv[2] === 'debug' && process.argv[3] === 'models') {
  console.log(JSON.stringify({ models: [{ base_instructions: 'native codex instructions' }] }));
  process.exit(0);
}
// \`codex sandbox -- true\`: Sink asks whether Codex's own sandbox starts; this one does.
if (process.argv[2] === 'sandbox') process.exit(0);
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  if (msg.method) {
    fs.appendFileSync(logPath, msg.method + '\\n');
  }
  if (msg.method === 'initialize') {
    console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { serverInfo: { name: 'codex', version: '0.146.0' } } }));
  } else if (msg.method === 'thread/start') {
    // Delay thread/start so caller aborts before turn/start
    setTimeout(() => {
      console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { thread: { id: 'thr-1', path: '/tmp/t.jsonl' } } }));
    }, 80);
  } else if (msg.method === 'turn/start') {
    console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { turn: { id: 'turn-1' } } }));
  } else if (msg.id !== undefined) {
    console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: {} }));
  }
});
`,
        { mode: 0o755 },
      );

      process.env.CODEX_BIN = fakeCodex;
      const withBox = defaultLiteLLMRuntime({ providers: [testProvider({ responsesApi: true })] });
      const project = await ws.store.createNewProject('sink74-proj');
      const codex = createCodexConnector({
        dataDir: ws.dataDir,
        harnessesDir: ws.harnessesDir,
        litellm: () => withBox,
      });

      const controller = new AbortController();
      const events: unknown[] = [];

      // Abort 30ms after starting (while thread/start is in flight!)
      setTimeout(() => controller.abort(), 30);

      await codex.sendTurn({
        sessionId: 'sess-codex-abort',
        projectId: project.id,
        projectPath: project.path,
        externalSessionId: null,
        externalSessionPath: null,
        text: 'do not start this turn',
        attachments: [],
        model: 'sink-box-1/qwen',
        effort: null,
        approvalMode: 'ask',
        permissionModes: {},
        extraControlValues: {},
        litellm: withBox,
        dataDir: ws.dataDir,
        detailedLog: false,
        signal: controller.signal,
        onEvent: (evt) => events.push(evt),
        requestApproval: async () => ({ approvalId: 'a', optionId: 'cancel', cancelled: true }),
      });

      const calledMethods = fs.existsSync(rpcLog)
        ? fs.readFileSync(rpcLog, 'utf8').trim().split('\n')
        : [];
      assert.equal(
        calledMethods.includes('turn/start'),
        false,
        `turn/start must NOT be dispatched after abort (called: ${calledMethods.join(', ')})`,
      );
      assert.ok(
        events.some(
          (e) =>
            typeof e === 'object' &&
            e !== null &&
            (e as { type?: string; status?: string }).type === 'completed' &&
            (e as { status?: string }).status === 'interrupted',
        ),
        'Should emit interrupted completion event',
      );

      await codex.closeAllProcesses();
    } finally {
      if (prevCodexBin === undefined) delete process.env.CODEX_BIN;
      else process.env.CODEX_BIN = prevCodexBin;
      ws.cleanup();
    }
  });
});
