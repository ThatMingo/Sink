/**
 * Sink with fake harnesses and a fake LiteLLM, for looking at the app in a browser without any
 * model, key or harness: `npx tsx server/test/fake-server.ts <folder> [port]`.
 * Sign in as admin / test-pass-secret-123. Everything lives in the given folder.
 *
 * What a message makes the fake do: "approve" asks for permission, "bigask" asks with a huge command, "remember" asks as Claude Code does for a command with two parts ("remember mixed": suggestions that last differently long), "choose…" asks one question as Claude Code's model does ("choose later…" after 2 seconds), "question" asks several
 * questions, "noresult" leaves a step without a result, "fail" ends in an error, "refused" is refused by a weekly limit after 3 s, "too many" by a limit that gives no time (both queue-at-limit-browser.mjs),
 * "break loudly" runs a long script that prints 60 lines and one of 4,000 letters, and fails after 3 seconds, "long" runs until stopped, "files" changes four files ("files wide name" a fifth with a very long name), "limits" reports plan limits as Claude Code does (a weekly warning), "usage" reports context usage like the real harness (10 model calls, cache
 * and turn totals) and the tokens used (the sign-in's or the model's provider's), "compacting" compacts the context for 8 seconds (Claude Code's events; "compacting pi" / "compacting pi abort" Pi's),
 * "resumes" writes a reply while a background subagent works, ends, and starts again by itself 3 seconds later
 * (SINK_FAKE_RESUME_MS), "The menu covers the logo" is a real-looking turn that tells what it does between its steps
 * (fake-narrated-turn.ts; SINK_FAKE_NARRATE_MS is one beat), "ask codex: <task>" (or claude, pi) asks that agent ("ask codex as Name: …" gives the helper a name) through Sink's own tools, as a real
 * harness does over MCP, and answers with what it said ("hand codex: <task>" doesn't wait for it), "sink-install <name>" or "sink-settings …" runs that command of the agents' box
 * (with SINK_FAKE_PACKAGES=on) and answers with what it printed, anything else streams a
 * short answer with one step. The fake LiteLLM is the LiteLLM provider in Settings → Providers (set by the server);
 * SINK_FAKE_PLAN_USAGE=<5-hour %>,<weekly %> is what Claude Code answers when Sink asks where the plan's limits stand
 * (unset: no Claude chat is open).
 * SINK_FAKE_NEW_VERSION=1.5.0 is a newer Sink released on GitHub.
 * SINK_FAKE_WHATS_NEW=on: this Sink was updated from 0.1.0 to 0.3.0, so "What's new" opens by itself.
 * SINK_FAKE_NOT_INSTALLED=pi,dsh starts without those harnesses (Install and Uninstall work on the fakes);
 * SINK_FAKE_NO_MODELS=pi,claude has them installed, but with no provider and no sign-in to get a model from.
 * SINK_FAKE_FORKS=on: Codex and Pi know their messages again and can fork a chat ("cannot fork" as its first message: refused).
 * SINK_FAKE_PROVIDER_CHECK_MS sets how often Sink checks own servers again; SINK_FAKE_REFUSE_MODEL=<picker name> makes
 * Claude Code refuse to switch a chat to that model. Codex shows its real Approval policy and
 * Sandbox; SINK_FAKE_CODEX_SANDBOX=off makes Codex's own sandbox unable to start, as in Sink's container.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import { RunningPrograms } from '../src/connectors/running-programs.js';
import { execFile } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { signInModelName, type HarnessId } from '@sink/shared';
import { generateRequestDetails } from 'web-push';
import { createSinkServer } from '../src/app.js';
import { fakeGitHubFetch } from './fake-github.js';
import { InternetGateway } from '../src/internet-gateway.js';
import { setWorkspaceHost } from '../src/workspace/host.js';
import { startWorkspace } from '../src/workspace/index.js';
import { createAcpConnector } from '../src/connectors/acp.js';
import { createDshConnector, DSH_PACKAGE } from '../src/connectors/dsh.js';
import { CLAUDE_FREEDOM } from '../src/connectors/claude/types.js';
import { getPiAgentDir } from '../src/agents/paths.js';
import { buildPiPermissionModeGroups, piFreedom } from '../src/connectors/pi/permissions.js';
import { buildCodexPermissionModeGroups, CODEX_FREEDOM } from '../src/connectors/codex/types.js';
import type { SinkConfig } from '../src/config.js';
import { buildClaudeApprovalRequest } from '../src/connectors/claude/approvals.js';
import type { HarnessConnector, SendTurnContext } from '../src/connectors/types.js';
import { LiteLLMManager } from '../src/litellm.js';
import { SinkStore } from '../src/store.js';
import { UpdateCheck } from '../src/update-check.js';
import { WhatsNewNotes } from '../src/whats-new.js';
import { AgentsBox } from '../src/agents-box.js';
import { SystemPackages } from '../src/system-packages.js';
import { startInstallDoor } from '../src/install-door.js';
import { FakePackagesBox } from './fake-packages-box.js';
import { createMockConnector } from './test-helpers.js';
import { FAKE_CLAUDE_OWN_MODELS, FAKE_CODEX_OWN_MODELS, fakeSignIn } from './fake-sign-in.js';
import { fakeStepPictures, pictureTurn } from './fake-picture-turn.js';
import { narratedTurn } from './fake-narrated-turn.js';
import { fakeChatImport } from './fake-chat-import.js';
import { addFakeForks } from './fake-fork.js';
import { fakeAsk } from './fake-agent-client.js';
import { fakeCalls, fakeHarnessUsage } from './fake-usage.js';
import { piRulesFile } from '../src/connectors/pi/install.js';
import { createPiModels } from '../src/connectors/pi/models.js';
import { createClaudeModels } from '../src/connectors/claude/models.js';
import { rememberProviderEfforts } from '../src/connectors/claude/turn-state.js';
import { readClaudePlanUsage, readClaudeRateLimit } from '../src/connectors/claude/rate-limits.js';
import type { ClaudeRuntime } from '../src/connectors/claude/runtime.js';
import { noModelsYet } from '../src/connectors/harness-providers.js';
import { createCodexCapabilities } from '../src/connectors/codex/capabilities.js';
import type { CodexRuntime } from '../src/connectors/codex/runtime.js';
import type { PiRuntime } from '../src/connectors/pi/runtime.js';

/** The agents' box's own command, as an agent's shell runs it. */
const runSinkCommand = (
  command: string,
  args: string[],
  door: number,
  cwd: string,
  mark?: string,
) =>
  new Promise<string>((resolve) =>
    execFile(
      path.join(here, '../../docker', command),
      args,
      {
        cwd,
        env: { ...process.env, SINK_INSTALL_DOOR: `127.0.0.1:${door}`, SINK_CHAT: mark ?? '' },
      },
      (_err, out, err) => resolve(`${out}${err}`),
    ),
  );

const root = path.resolve(process.argv[2] ?? '');
const port = Number(process.argv[3] ?? process.env.PORT ?? 3091);
if (!process.argv[2]) throw new Error('Give a folder for the fake data.');

const pushCapture = process.env.SINK_FAKE_PUSH_CAPTURE;
const here = path.dirname(fileURLToPath(import.meta.url));
for (const dir of ['data', 'projects', 'harnesses']) {
  fs.mkdirSync(path.join(root, dir), { recursive: true });
}

const allModels = ['mac/demo', 'pc/demo', 'mac-oai/demo', 'pc-oai/demo'];
const litellmServer = http.createServer((req, res) => {
  res.setHeader('Content-Type', 'application/json');
  const url = req.url ?? '';
  if (url.includes('/models')) {
    res.end(JSON.stringify({ data: allModels.map((id) => ({ id, object: 'model' })) }));
  } else {
    // A real LiteLLM answers an empty Responses question with a validation error (review A re-check, finding 16).
    res.statusCode = url.includes('/responses') ? 400 : 200;
    res.end(
      url.includes('/responses')
        ? JSON.stringify({ error: { message: 'input is required', type: 'invalid_request_error' } })
        : '{}',
    );
  }
});
await new Promise<void>((resolve) => litellmServer.listen(0, '127.0.0.1', resolve));
const litellmPort = (litellmServer.address() as { port: number }).port;

const config: SinkConfig = {
  host: '127.0.0.1',
  port,
  dshPort: port + 1,
  previewPort: port + 2,
  // Behind a stand-in HTTPS reverse proxy (web/test/https-proxy-browser.mjs): the same settings a real install sets.
  trustProxy: process.env.SINK_TRUST_PROXY === 'true',
  ...(process.env.SINK_ALLOWED_HOSTS
    ? { allowedHosts: process.env.SINK_ALLOWED_HOSTS.split(',').map((h) => h.trim()) }
    : {}),
  ...(process.env.SINK_PREVIEW_PUBLIC_PORT
    ? { previewPublicPort: Number(process.env.SINK_PREVIEW_PUBLIC_PORT) }
    : {}),
  ...(process.env.SINK_DSH_PUBLIC_PORT
    ? { dshPublicPort: Number(process.env.SINK_DSH_PUBLIC_PORT) }
    : {}),
  users: { admin: 'test-pass-secret-123' },
  sessionSecret: 'fake-server-session-secret-'.padEnd(64, 'x'),
  cookieTtlMs: 24 * 3600_000,
  webPushContact: pushCapture ? 'sink-test@example.com' : undefined,
  projectsDir: path.join(root, 'projects'),
  dataDir: path.join(root, 'data'),
  harnessesDir: path.join(root, 'harnesses'),
  webDistDir: path.resolve(here, '../../web/dist'),
  sinkVersion: '0.1.0-fake',
  litellm: {
    baseUrl: `http://127.0.0.1:${litellmPort}`,
    apiKey: 'sk-fake',
  },
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// The fake Claude Code, and what the real connector's model list reads (its own models with the sign-in, the effort
// levels it reported for providers' models).
const fakeClaude = fakeConnector('claude');
const fakeClaudeRuntime = {
  cachedSdkModels: [],
  signInModels: FAKE_CLAUDE_OWN_MODELS,
  cachedSlashCommands: [],
  capabilitiesUpdatedAt: null,
  providerModelEfforts: new Map(),
  effortAsks: new Map(),
} as unknown as ClaudeRuntime;

function reportFakeEfforts(model: string): void {
  rememberProviderEfforts(fakeClaudeRuntime, [
    {
      value: 'default',
      displayName: 'Default',
      description: '',
      resolvedModel: model,
      supportsEffort: true,
      supportedEffortLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
    },
  ]);
}

/** SINK_FAKE_NOT_INSTALLED: the harnesses that aren't there, until Install. */
const notInstalled = new Set(
  (process.env.SINK_FAKE_NOT_INSTALLED ?? '').split(',').filter(Boolean),
);

/** SINK_FAKE_NO_MODELS: the harnesses that are there, with nothing to run on. */
const withoutModels = new Set((process.env.SINK_FAKE_NO_MODELS ?? '').split(',').filter(Boolean));

function fakeConnector(id: HarnessId): HarnessConnector {
  const aborts = new Map<string, () => void>();
  /** Chats whose background subagent works after the reply ("resumes"), until it ends or its program is closed. */
  const background = new Set<string>();
  /** Its chats' programs: on from the first message until closed, as real Claude Code. */
  const programs = new RunningPrograms<{ path: string; startedAt: string; working: boolean }>();
  const usageState = new Map<
    string,
    { turns: number; total?: ReturnType<typeof fakeHarnessUsage>['threadTotal'] }
  >();
  const connector = createMockConnector(id, {
    async steerTurn() {
      return true;
    },
    async interruptTurn(sessionId: string) {
      aborts.get(sessionId)?.();
    },
    listRunningProcesses: () =>
      [...programs].map(([sessionId, program]) => ({
        processId: `fake-${sessionId}`,
        harnessId: id,
        projectPath: program.path,
        working: program.working || background.has(sessionId),
        activeSessionIds: [sessionId],
        startedAt: program.startedAt,
        lastActivityAt: new Date().toISOString(),
      })),
    listenProgramNews(listener) {
      programs.onChange = listener;
    },
    async closeProcess(processId: string) {
      background.delete(processId.replace('fake-', ''));
      programs.delete(processId.replace('fake-', ''));
    },
    async closeAllProcesses() {
      background.clear();
      programs.clear();
    },
    async deleteSession() {},
    async sendTurn(ctx: SendTurnContext) {
      const now = () => new Date().toISOString();
      const text = ctx.text.toLowerCase();
      if (process.env.SINK_FAKE_LOAD && text === 'connected load') {
        const { liveLoad } = await import('./live-load.js');
        return liveLoad(ctx, Number(process.env.SINK_FAKE_LOAD));
      }
      ctx.onEvent({ type: 'external_session_id', externalSessionId: `fake-${ctx.sessionId}` });
      const asked = /^(ask|hand) (\w+)(?: as ([^:\n]+))?: (.*)$/s.exec(ctx.text);
      if (asked) {
        const answerText = await fakeAsk(ctx, asked[2], asked[4], asked[1] === 'ask', asked[3]);
        ctx.onEvent({ type: 'completed', status: 'completed', answerText });
        return;
      }
      // Sink's own words (what a helper answered or asks) may hold any of the words below.
      if (ctx.text.startsWith('[Message from Sink')) {
        await sleep(500);
        ctx.onEvent({ type: 'completed', status: 'completed', answerText: 'Thanks, noted.' });
        return;
      }
      // Enough commands that the "/" list has to scroll.
      ctx.onEvent({
        type: 'capabilities',
        capabilities: {
          slashCommands: Array.from({ length: 24 }, (_, i) => ({
            name: `/fake-command-${String(i + 1).padStart(2, '0')}`,
            description: `Fake command number ${i + 1}`,
          })),
        },
      } as never);
      if (text.includes('look at the picture')) {
        await pictureTurn(ctx);
        return;
      }
      if (text.toLowerCase().includes('the menu covers the logo')) {
        await narratedTurn(ctx);
        return;
      }
      ctx.onEvent({ type: 'thinking_start', itemId: 'th', startedAt: now() });
      ctx.onEvent({ type: 'thinking_delta', itemId: 'th', delta: 'Looking at the request.' });
      await sleep(300);
      ctx.onEvent({ type: 'thinking_end', itemId: 'th', completedAt: now() });
      const stepId = crypto.randomUUID();
      const phoneFileLink = text === 'review the phone file link';
      ctx.onEvent({
        type: 'step_start',
        step: {
          id: stepId,
          kind: phoneFileLink ? 'read' : 'command',
          verb: phoneFileLink ? 'Read' : 'Run',
          target: phoneFileLink ? path.join(ctx.projectPath, 'Release notes.txt') : 'ls -la',
          status: 'running',
          startedAt: now(),
        } as never,
      });
      await sleep(400);
      if (text.includes('noresult')) {
        ctx.onEvent({ type: 'completed', status: 'completed', answerText: 'No result came.' });
        return;
      }
      ctx.onEvent({
        type: 'step_complete',
        stepId,
        patch: { status: 'completed', output: 'README.md\nsrc', completedAt: now() },
      });
      if (text.includes('plan')) {
        const labels = [
          'Find why the menu covers the logo',
          'Stack the menu',
          'Run the build',
          'Check on a phone',
        ];
        const plan = (done: number) =>
          ctx.onEvent({
            type: 'plan_updated',
            plan: {
              ...(text.includes('written')
                ? {
                    text: '## Plan\n\nThe menu covers the logo below md.\n\n1. Find why the **menu** covers the logo.\n2. Stack the menu under the logo on small screens.\n3. Run the build.\n\n```css\n1. not a step\n```',
                  }
                : {}),
              // "textonly": a written plan with no to-do list, like Claude Code's plan mode.
              items: text.includes('textonly')
                ? []
                : labels.map((label, i) => ({
                    text: label,
                    status: i < done ? 'completed' : i === done ? 'in_progress' : 'pending',
                  })),
              updatedAt: now(),
            },
          });
        plan(1);
        await sleep(1000);
        plan(2);
      }
      if (text.includes('files')) {
        const write = async (rel: string, change: (old: string) => string) => {
          const abs = path.join(ctx.projectPath, rel);
          const old = fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : '';
          const step = {
            id: crypto.randomUUID(),
            kind: 'edit',
            verb: 'Edit',
            target: rel,
            status: 'running',
            startedAt: now(),
          };
          ctx.onEvent({ type: 'step_start', step: step as never });
          await sleep(100);
          fs.mkdirSync(path.dirname(abs), { recursive: true });
          fs.writeFileSync(abs, change(old));
          ctx.onEvent({
            type: 'step_complete',
            stepId: step.id,
            patch: { status: 'completed', completedAt: now() },
          });
        };
        await write('src/components/Nav.tsx', (o) => `${o}line ${Date.now()}\n`);
        await write('src/styles/nav.css', () => '.nav { display: flex }\n');
        await write('src/components/Header.tsx', (o) => `${o}header\n`);
        await write('src/data/links.ts', () => 'export const links = []\n');
        if (text.includes('wide name'))
          await write(
            'src/zombie_animation_controller_generator_for_every_level_test.ts',
            () => 'x\n',
          );
      }
      if (text.includes('approve')) {
        await ctx.requestApproval({
          id: crypto.randomUUID(),
          kind: 'command',
          title: 'Run command',
          command: 'npm test',
          cwd: ctx.projectPath,
          options: [
            {
              id: 'allow',
              label: 'Approve',
              style: 'harness',
              role: 'approve',
              shortcut: 'approve',
            },
            { id: 'deny', label: 'Deny', style: 'destructive', role: 'deny', shortcut: 'deny' },
          ],
        });
      }
      if (text.includes('remember')) {
        // What Claude Code 2.1.358 really suggested for such commands (2026-12-27).
        const rule = (ruleContent: string) => ({
          type: 'addRules' as const,
          rules: [{ toolName: 'Bash', ruleContent }],
          behavior: 'allow' as const,
          destination: 'localSettings' as const,
        });
        const mixed = text.includes('mixed');
        const script = `python3 -I -c "import json,sys; d=json.load(sys.stdin); print('total',d['total'])"`;
        await ctx.requestApproval(
          await buildClaudeApprovalRequest({
            approvalId: crypto.randomUUID(),
            toolName: 'Bash',
            input: {
              command: mixed ? 'mkdir sub' : `node .build/probes/count.mjs 2>&1 | ${script}`,
              description: mixed ? 'Make a folder' : 'Count the triangles',
            },
            projectPath: ctx.projectPath,
            context: {
              signal: new AbortController().signal,
              suggestions: mixed
                ? [
                    rule('mkdir sub *'),
                    {
                      type: 'addDirectories',
                      directories: [ctx.projectPath],
                      destination: 'session',
                    },
                    { type: 'setMode', mode: 'acceptEdits', destination: 'session' },
                  ]
                : [rule('node .build/probes/count.mjs'), rule(script)],
            },
          }),
        );
      }
      if (text.includes('bigask')) {
        // A very big approval, like a Codex heredoc that writes a whole file: the answers must stay reachable.
        const body = Array.from(
          { length: 160 },
          (_, i) => `  line ${i}: const value${i} = compute(${i}); // some code`,
        ).join('\n');
        const command = `/bin/bash -lc "cat > ./ball.html << 'EOF'\n${body}\nEOF"`;
        await ctx.requestApproval({
          id: crypto.randomUUID(),
          kind: 'command',
          title: 'Run command',
          command,
          cwd: './',
          agentReason:
            'The sandbox cannot start on this host. Approve writing the file outside the sandbox? '
              .repeat(128)
              .trim(),
          scopePreview: command.replace(/\s+/g, ' '),
          options: [
            {
              id: 'allow',
              label: 'Approve',
              style: 'harness',
              role: 'approve',
              shortcut: 'approve',
            },
            { id: 'session', label: 'Approve for session', style: 'secondary', role: 'approve' },
            { id: 'deny', label: 'Deny', style: 'destructive', role: 'deny', shortcut: 'deny' },
          ],
        });
      }
      const [command, ...args] = ctx.text.split(' ');
      if (command === 'sink-install' || command === 'sink-settings') {
        const said = await runSinkCommand(
          command,
          args,
          port + 6,
          ctx.projectPath,
          ctx.markChat?.(),
        );
        ctx.onEvent({ type: 'completed', status: 'completed', answerText: said });
        return;
      }
      if (text.startsWith('choose')) {
        if (text.startsWith('choose later')) await sleep(2_000);
        const request = await buildClaudeApprovalRequest({
          approvalId: crypto.randomUUID(),
          toolName: 'AskUserQuestion',
          input: {
            questions: [
              {
                question: 'Which colour should it have?',
                header: 'Colour',
                options: [{ label: 'Red', description: 'Warm' }, { label: 'Blue' }],
              },
            ],
          },
          context: { toolUseID: crypto.randomUUID() } as never,
          projectPath: ctx.projectPath,
        });
        const { optionId } = await ctx.requestApproval(request);
        const label = request.options.find((o) => o.id === optionId)?.label;
        ctx.onEvent({ type: 'completed', status: 'completed', answerText: `Painted it: ${label}` });
        return;
      }
      if (text.includes('question')) {
        const answer = await ctx.requestApproval({
          id: crypto.randomUUID(),
          kind: 'user_input',
          title: 'The fake harness is asking',
          isFreeformQuestion: true,
          form: [
            {
              id: 'colour',
              header: 'Colour',
              label: 'Which colour?',
              kind: 'single',
              allowOther: true,
              options: [
                { id: 'o0', label: 'Red', description: 'Warm' },
                { id: 'o1', label: 'Blue', preview: 'background: blue' },
              ],
            },
            {
              id: 'parts',
              label: 'Which parts?',
              kind: 'multi',
              options: [
                { id: 'o0', label: 'Top' },
                { id: 'o1', label: 'Bottom' },
              ],
            },
            { id: 'key', label: 'The key', kind: 'text', secret: true, required: true },
            { id: 'safe', label: 'Safely?', kind: 'boolean' },
          ],
          options: [
            {
              id: 'submit',
              label: 'Send answers',
              style: 'harness',
              role: 'custom',
              submitsForm: true,
            },
            { id: 'cancel', label: 'Cancel', style: 'secondary', role: 'deny' },
          ],
        });
        ctx.onEvent({
          type: 'completed',
          status: 'completed',
          answerText: `Answers: ${JSON.stringify(answer.formAnswers ?? null)}`,
        });
        return;
      }
      if (text.includes('subagent')) {
        // A subagent with a long description: its notice, its steps, Agent Activity, then it stops mid-step.
        const description =
          'Explore every place in the project that sets the navigation height and report the files, the lines and what each one does in detail';
        const raw = { task_id: 'task-1', tool_use_id: 'agent-1', description };
        ctx.onEvent({
          type: 'harness_event',
          event: {
            id: 'sys-1',
            type: 'task_started',
            label: `Subagent started: ${description}`,
            timestamp: now(),
            raw,
          },
        } as never);
        ctx.onEvent({
          type: 'agent_activity',
          active: true,
          agent: {
            id: 'task-1',
            name: 'Explore',
            startedAt: now(),
            action: description,
            toolUseId: 'agent-1',
          },
        } as never);
        const sub = {
          id: crypto.randomUUID(),
          kind: 'search',
          verb: 'Search',
          target: 'height',
          status: 'running',
          startedAt: now(),
          parentToolUseId: 'agent-1',
          subagentId: 'agent-1',
          subagentName: 'Explore',
        };
        ctx.onEvent({ type: 'step_start', step: sub as never });
        await sleep(1500);
        ctx.onEvent({
          type: 'step_complete',
          stepId: sub.id,
          patch: { status: 'cancelled', completedAt: now() },
        });
        ctx.onEvent({
          type: 'agent_activity',
          active: false,
          agent: { id: 'task-1', name: 'task-1', startedAt: now() },
        } as never);
        ctx.onEvent({
          type: 'harness_event',
          event: {
            id: 'sys-2',
            type: 'task_notification',
            label: 'Subagent stopped',
            detail: 'Stopped by the main agent.',
            timestamp: now(),
            raw,
          },
        } as never);
      }
      if (text.includes('compacting') && text.includes('pi')) {
        // Pi's shape: start and end outside the work, the end can say it gave up ("compacting pi abort").
        ctx.onEvent({
          type: 'harness_event',
          event: {
            id: crypto.randomUUID(),
            type: 'auto_compaction_start',
            label: 'Compacting context…',
            timestamp: now(),
            raw: { type: 'auto_compaction_start', reason: 'threshold' },
          },
        } as never);
        await sleep(6000);
        const aborted = text.includes('abort');
        ctx.onEvent({
          type: 'harness_event',
          event: {
            id: crypto.randomUUID(),
            type: 'auto_compaction_end',
            label: aborted ? 'Context compaction aborted' : 'Context compacted',
            detail: aborted ? 'Summary request failed' : undefined,
            timestamp: now(),
            raw: { type: 'auto_compaction_end', aborted },
          },
        } as never);
        ctx.onEvent({ type: 'completed', status: 'completed', answerText: 'Compacted.' });
        return;
      }
      if (text.includes('delegate')) {
        // A background subagent like Claude Code's: its Agent step ends at once, then its own work
        // streams in under it: short thoughts between its tool calls (owner's screenshots, 2026-12-07).
        const parent = 'agent-d1';
        const sub = {
          parentToolUseId: parent,
          subagentId: parent,
          subagentName: 'general-purpose',
        };
        const stepMs = Number(process.env.SINK_FAKE_SUBAGENT_STEP_MS ?? 250);
        ctx.onEvent({ type: 'thinking_start', itemId: 'main-think-1', startedAt: now() } as never);
        ctx.onEvent({
          type: 'thinking_delta',
          itemId: 'main-think-1',
          delta: 'I will hand the UI files to a subagent.',
        } as never);
        ctx.onEvent({ type: 'thinking_end', itemId: 'main-think-1' } as never);
        ctx.onEvent({
          type: 'text_delta',
          itemId: 'main-p1',
          delta: 'Starting a subagent to read the two UI files.',
        } as never);
        const agentStep = {
          id: parent,
          toolCallId: parent,
          kind: 'subagent',
          toolName: 'Agent',
          verb: 'Subagent',
          target: 'Read two UI files end-to-end',
          note: 'general-purpose',
          status: 'running',
          startedAt: now(),
          input: {
            description: 'Read two UI files end-to-end',
            subagent_type: 'general-purpose',
            prompt:
              'Read lobby_screen.gd and upgrade_draft_ui.gd from top to bottom.\n\nReport every signal they connect and every node path they use.',
          },
        };
        ctx.onEvent({ type: 'step_start', step: agentStep as never });
        await sleep(100);
        ctx.onEvent({
          type: 'step_update',
          stepId: parent,
          patch: { subagentModel: ctx.model ?? undefined },
        });
        ctx.onEvent({
          type: 'step_complete',
          stepId: parent,
          patch: {
            status: 'completed',
            completedAt: now(),
            output: 'Async agent launched successfully.',
          },
        });
        const files = ['lobby_screen.gd', 'upgrade_draft_ui.gd', 'theme.tres'];
        for (let i = 0; i < files.length; i++) {
          // A short thought before each tool call (shown as one line of its text), plus an empty
          // one (nothing to show, so no row).
          const tid = `sub-think-${i}`;
          ctx.onEvent({ type: 'thinking_start', itemId: tid, startedAt: now(), ...sub } as never);
          ctx.onEvent({
            type: 'thinking_delta',
            itemId: tid,
            delta: `Alright, next I'll read ${files[i]} to count its signal connections, then compare it with the others before writing anything down.`,
            ...sub,
          } as never);
          ctx.onEvent({ type: 'thinking_end', itemId: tid, ...sub } as never);
          ctx.onEvent({
            type: 'thinking_start',
            itemId: `${tid}-empty`,
            startedAt: now(),
            ...sub,
          } as never);
          ctx.onEvent({ type: 'thinking_end', itemId: `${tid}-empty`, ...sub } as never);
          const st = {
            id: `sub-read-${i}`,
            kind: 'read',
            verb: 'Read',
            target: `game/ui/${files[i]}`,
            status: 'running',
            startedAt: now(),
            ...sub,
          };
          ctx.onEvent({ type: 'step_start', step: st as never });
          await sleep(stepMs);
          ctx.onEvent({
            type: 'step_complete',
            stepId: st.id,
            patch: {
              status: 'completed',
              completedAt: now(),
              output: `extends Control\n# ${files[i]}`,
            },
          });
        }
        ctx.onEvent({
          type: 'thinking_start',
          itemId: 'sub-think-real',
          startedAt: now(),
          ...sub,
        } as never);
        ctx.onEvent({
          type: 'thinking_delta',
          itemId: 'sub-think-real',
          delta: 'Both files connect pressed signals to the draft manager.',
          ...sub,
        } as never);
        ctx.onEvent({ type: 'thinking_end', itemId: 'sub-think-real', ...sub } as never);
        for (const word of 'The lobby screen connects four signals and the draft UI connects two.'.split(
          ' ',
        )) {
          ctx.onEvent({
            type: 'text_delta',
            itemId: 'sub-prose-1',
            delta: `${word} `,
            ...sub,
          } as never);
          await sleep(30);
        }
        ctx.onEvent({
          type: 'text_delta',
          itemId: 'main-p2',
          delta: 'The subagent finished reading both files.',
        } as never);
      }
      if (text.includes('resumes')) {
        // Claude Code's background subagents (owner's bugs, 2026-12-08): the main agent writes its reply while
        // the subagent's work keeps streaming in, ends its turn, and runs again by itself when the subagent ends.
        const parent = 'agent-r1';
        const sub = {
          parentToolUseId: parent,
          subagentId: parent,
          subagentName: 'general-purpose',
        };
        const agentStep = {
          id: parent,
          toolCallId: parent,
          kind: 'subagent',
          toolName: 'Agent',
          verb: 'Subagent',
          target: 'Check the path geometry',
          note: 'general-purpose',
          status: 'running',
          startedAt: now(),
          input: {
            description: 'Check the path geometry',
            subagent_type: 'general-purpose',
            prompt: 'Check the corridors.',
          },
        };
        ctx.onEvent({ type: 'step_start', step: agentStep as never });
        ctx.onEvent({
          type: 'step_complete',
          stepId: parent,
          patch: {
            status: 'completed',
            completedAt: now(),
            output: 'Async agent launched successfully.',
          },
        });
        const agent = { id: parent, name: 'general-purpose', startedAt: now(), toolUseId: parent };
        background.add(ctx.sessionId);
        ctx.onEvent({ type: 'agent_activity', active: true, agent });
        const reply =
          'I asked the geometry agent to confirm the early return explicitly, since that decides whether a solo run has any way out. Meanwhile, two things from your run would narrow this a lot: was it solo, and what were the two paths?';
        let subStep = 0;
        const words = reply.split(' ');
        for (let i = 0; i < words.length; i++) {
          ctx.onEvent({
            type: 'text_delta',
            itemId: 'main-r1',
            delta: `${i ? ' ' : ''}${words[i]}`,
          } as never);
          await sleep(Number(process.env.SINK_FAKE_WORD_MS ?? 40));
          if (i % 6 === 5) {
            // The subagent works at the same time: its thoughts and steps arrive between the main agent's words.
            const st = {
              id: `sub-r-${subStep++}`,
              kind: 'read',
              verb: 'Read',
              target: `game/paths_${subStep}.gd`,
              status: 'running',
              startedAt: now(),
              ...sub,
            };
            ctx.onEvent({ type: 'step_start', step: st as never });
            ctx.onEvent({
              type: 'step_complete',
              stepId: st.id,
              patch: { status: 'completed', completedAt: now(), output: 'extends Node' },
            });
          }
        }
        ctx.onEvent({ type: 'text_complete', itemId: 'main-r1', text: reply } as never);
        ctx.onEvent({ type: 'completed', status: 'completed', answerText: reply });
        // Later the subagent ends and Claude Code runs the main agent again by itself.
        void (async () => {
          await sleep(Number(process.env.SINK_FAKE_RESUME_MS ?? 3000));
          if (!background.delete(ctx.sessionId)) return;
          ctx.onEvent({ type: 'agent_activity', active: false, agent });
          ctx.onEvent({ type: 'turn_resumed' } as never);
          const st = {
            id: 'main-r-read',
            kind: 'read',
            verb: 'Read',
            target: 'game/report.md',
            status: 'running',
            startedAt: now(),
          };
          ctx.onEvent({ type: 'step_start', step: st as never });
          await sleep(300);
          ctx.onEvent({
            type: 'step_complete',
            stepId: st.id,
            patch: { status: 'completed', completedAt: now() },
          });
          const second = 'The geometry agent is back: corridors never trap a solo player.';
          for (const word of second.split(' ')) {
            ctx.onEvent({ type: 'text_delta', itemId: 'main-r2', delta: `${word} ` } as never);
            await sleep(40);
          }
          ctx.onEvent({ type: 'completed', status: 'completed', answerText: second });
        })();
        return;
      }
      if (text.includes('compacting')) {
        // Claude Code repeats status "compacting" while it works (each a new event), then sends compact_boundary.
        for (let i = 0; i < 8; i++) {
          ctx.onEvent({
            type: 'harness_event',
            inWork: true,
            event: {
              id: `sys-compacting-${Date.now()}-${i}`,
              type: 'status',
              label: 'Compacting context…',
              timestamp: now(),
              raw: { type: 'system', subtype: 'status', status: 'compacting' },
            },
          } as never);
          await sleep(1000);
        }
        ctx.onEvent({
          type: 'harness_event',
          inWork: true,
          event: {
            id: `sys-compacted-${Date.now()}`,
            type: 'compact_boundary',
            label: 'Context compacted',
            timestamp: now(),
            raw: { type: 'system', subtype: 'compact_boundary' },
          },
        } as never);
        ctx.onEvent({ type: 'completed', status: 'completed', answerText: 'Compacted.' });
        return;
      }
      if (text.includes('long')) {
        await new Promise<void>((resolve) => {
          aborts.set(ctx.sessionId, resolve);
          // Stopped before it got here (a helper stopped with its boss at once).
          if (ctx.signal.aborted) resolve();
        });
        ctx.onEvent({ type: 'completed', status: 'interrupted', answerText: '' });
        return;
      }
      if (text.includes('too many')) {
        // A provider that refuses with "too many requests" and names no time.
        await sleep(1000);
        ctx.onEvent({
          type: 'rate_limit',
          rateLimit: { message: 'Too many requests', limitName: null, resetsAt: null },
        } as never);
        ctx.onEvent({ type: 'completed', status: 'rate_limited', error: 'Limit reached' } as never);
        return;
      }
      if (text.includes('refused')) {
        // Claude Code refused by the weekly limit, resetting in two days, after 3 seconds (time to queue a message).
        await new Promise((r) => setTimeout(r, 3000));
        const s = Math.floor(Date.now() / 1000);
        const news = readClaudeRateLimit({
          status: 'rejected',
          resetsAt: s + 2 * 86400,
          rateLimitType: 'seven_day',
          utilization: 1,
        });
        if (news.turn && news.turn !== 'clear')
          ctx.onEvent({ type: 'rate_limit', rateLimit: news.turn });
        ctx.onEvent({ type: 'completed', status: 'rate_limited', error: 'Limit reached' } as never);
        return;
      }
      if (text.includes('break loudly')) {
        const id = crypto.randomUUID();
        const line = (i: number) => `error ${i}: the build could not find module number ${i}`;
        ctx.onEvent({
          type: 'step_start',
          step: {
            id,
            kind: 'command',
            verb: 'Run',
            target: 'npm run build',
            status: 'running',
            startedAt: now(),
            input: { command: `cat > build.sh <<'EOF'\n${'echo building\n'.repeat(80)}EOF` },
          } as never,
        });
        await sleep(3000);
        ctx.onEvent({
          type: 'step_complete',
          stepId: id,
          patch: {
            status: 'failed',
            completedAt: now(),
            error: `${'x'.repeat(4000)}\n${Array.from({ length: 60 }, (_, i) => line(i + 1)).join('\n')}`,
          },
        });
        await sleep(2000);
        ctx.onEvent({ type: 'completed', status: 'completed', answerText: 'The build broke.' });
        return;
      }
      if (text.includes('fail')) {
        ctx.onEvent({ type: 'error', message: 'The fake harness failed on purpose.' } as never);
        ctx.onEvent({ type: 'completed', status: 'failed', error: 'Failed on purpose' } as never);
        return;
      }
      if (phoneFileLink) {
        ctx.onEvent({
          type: 'completed',
          status: 'completed',
          answerText:
            '[Release notes](Release%20notes.txt#L1) ![Remote image](https://example.test/remote.png)',
        });
        return;
      }
      if (text.includes('limits')) {
        // Claude Code's plan-limit news as the owner's account sent it (43% of the 5 hours, 38% of the week, a warning
        // about the week), read by the same code as the real connector's.
        const s = Math.floor(Date.now() / 1000);
        const news = readClaudeRateLimit({
          status: 'allowed_warning',
          resetsAt: s + 3 * 86400,
          rateLimitType: 'seven_day',
          utilization: 0.38,
          unifiedWindows: {
            five_hour: { utilization: 0.43, resetsAt: s + 7200 },
            seven_day: { utilization: 0.38, resetsAt: s + 3 * 86400 },
          },
        });
        ctx.onEvent({ type: 'usage_limits', limits: news.limits });
        if (news.turn && news.turn !== 'clear')
          ctx.onEvent({ type: 'rate_limit', rateLimit: news.turn });
      }
      if (text.includes('usage')) {
        // About 120k in context, 10 model calls: the turn totals reach ~1.3M, like the owner saw.
        const state = usageState.get(ctx.sessionId) ?? { turns: 0 };
        const calls = fakeCalls(120_000 + state.turns * 20_000, 10);
        const report = fakeHarnessUsage(id, calls, state.total);
        usageState.set(ctx.sessionId, { turns: state.turns + 1, total: report.threadTotal });
        for (const usage of report.perCall) {
          if (usage) ctx.onEvent({ type: 'context_usage', usage });
          await sleep(Number(process.env.SINK_FAKE_USAGE_STEP_MS ?? 300));
        }
        if (report.atEnd) ctx.onEvent({ type: 'context_usage', usage: report.atEnd });
        // Whose tokens they were, as the real connectors tell it: the sign-in's, or the model's provider's.
        const providerId = /^sink-([^/]+)\//.exec(ctx.model ?? '')?.[1];
        const source =
          signInModelName(ctx.model ?? null) !== null
            ? ({ kind: 'sign-in' } as const)
            : providerId && ctx.litellm.providers?.some((p) => p.id === providerId)
              ? ({ kind: 'provider', providerId } as const)
              : null;
        if (source)
          for (const used of report.tokens) ctx.onEvent({ type: 'tokens_used', source, ...used });
      }
      for (const word of `Fake answer to: ${ctx.text}`.split(' ')) {
        ctx.onEvent({ type: 'text_delta', itemId: 'a', delta: `${word} ` });
        await sleep(40);
      }
      ctx.onEvent({
        type: 'completed',
        status: 'completed',
        answerText: `Fake answer to: ${ctx.text}`,
      });
    },
  });
  const checkHealth = connector.checkHealth.bind(connector);
  connector.checkHealth = async (...args) => {
    const status = await checkHealth(...args);
    if (!notInstalled.has(id)) {
      return withoutModels.has(id)
        ? { ...status, ...noModelsYet(status.displayName, 'openai', id !== 'pi') }
        : status;
    }
    return {
      ...status,
      installed: false,
      connectionState: 'not_installed',
      statusLabel: 'Not installed',
      version: null,
    };
  };
  connector.installHarness = async () => {
    notInstalled.delete(id);
    return { ok: true, version: '1.0.0' };
  };
  connector.uninstallHarness = async () => {
    notInstalled.add(id);
    return { ok: true };
  };
  const sendTurn = connector.sendTurn.bind(connector);
  connector.sendTurn = async (ctx) => {
    const program = programs.get(ctx.sessionId) ?? {
      path: ctx.projectPath,
      startedAt: new Date().toISOString(),
      working: true,
    };
    program.working = true;
    if (!programs.has(ctx.sessionId)) {
      // Starting takes a moment, after the message was taken.
      await sleep(150);
      programs.set(ctx.sessionId, program);
    }
    try {
      await sendTurn(ctx);
    } finally {
      program.working = false;
    }
  };
  connector.stepPictures = fakeStepPictures;
  if (process.env.SINK_FAKE_FORKS) addFakeForks(connector);
  return connector;
}

const store = new SinkStore(config);
// Every program runs in a workspace service, as in Sink itself (SINK-ARCHITECTURE.md, section 5.8).
const service = startWorkspace(config, (level, message) =>
  (level === 'info' ? console.log : console.warn)(`[fake:workspace] ${message}`),
);
// SINK_FAKE_PACKAGES=on: an agents' box that only says it installs and restarts, for Settings → Workspace.
const packagesBox =
  process.env.SINK_FAKE_PACKAGES === 'on' ? new FakePackagesBox(path.join(root, 'box')) : null;
if (packagesBox) setWorkspaceHost(packagesBox.host(service));
const litellm = new LiteLLMManager(config, store);
void litellm.syncHarnessConfigs();
// A fake dsh, installed; and "Add harness" with: node server/test/fake-acp-agent.mjs <log file>
const bin = path.join(config.harnessesDir, 'node_modules', '.bin');
const pkg = path.join(config.harnessesDir, 'node_modules', ...DSH_PACKAGE.split('/'));
fs.mkdirSync(bin, { recursive: true });
fs.mkdirSync(pkg, { recursive: true });
if (!notInstalled.has('dsh')) {
  fs.writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ version: '1.2.3' }));
  fs.writeFileSync(
    path.join(bin, 'dsh'),
    `#!/bin/sh\nexec "${process.execPath}" "${path.join(here, 'fake-dsh.mjs')}" "$@"\n`,
    { mode: 0o755 },
  );
}
const harnessOptions = {
  dataDir: config.dataDir,
  harnessesDir: config.harnessesDir,
  litellm: () => litellm.getRuntimeConfig(),
};
// SINK_FAKE_NETWORK=on: an internet gateway that only listens, for Settings → Network.
const networkWall =
  process.env.SINK_FAKE_NETWORK === 'on'
    ? new InternetGateway({
        listen: '127.0.0.1',
        port: port + 7,
        ownAddresses: [],
        hostAddresses: [],
        dataDir: config.dataDir,
        runDir: root,
        onLog: (level, message) => console.log(`[network] ${level}: ${message}`),
        command: [process.execPath, path.join(here, 'fake-squid.mjs')],
      })
    : null;
await networkWall?.start();
process.on('exit', () => void networkWall?.stop());

const systemPackages =
  packagesBox &&
  new SystemPackages({
    dataDir: config.dataDir,
    configDir: packagesBox.configDir,
    ask: () => packagesBox.ask(),
    onLog: (level, message) => console.log(`[packages] ${level}: ${message}`),
  });

const agentsBox =
  packagesBox &&
  new AgentsBox({
    looks: packagesBox,
    configDir: packagesBox.configDir,
    hasPackages: () => systemPackages?.hasAny ?? false,
    onLog: (level, message) => console.log(`[agents-box] ${level}: ${message}`),
  });

// Set up GitHub and Log in to GitHub, without GitHub: a new App's code is `good-code`, every login is `fake-user`.
globalThis.fetch = fakeGitHubFetch(globalThis.fetch);

/** Three versions, the newest too long for its window. */
const FAKE_CHANGELOG = `# Changes

## 0.3.0

File names in a reply are links now, and old chats can move into Sink.

### New

- **File names are links:** click one in a reply, and the file opens. [How it works](https://github.com/ThatMingo/Sink).
- **Move your chats into Sink:** chats you had outside Sink can come in.

### Fixed

${Array.from({ length: 24 }, (_, i) => `- Small fix number ${i + 1}, which people notice in their daily work with Sink.`).join('\n')}

## 0.2.0

- **Helpers** can have the permissions of the main chat.

## 0.1.0

The first public version.
`;

const sink = createSinkServer({
  networkWall,
  systemPackages,
  agentsBox,
  // SINK_FAKE_NEW_VERSION=1.5.0: that version is released on GitHub.
  updates: new UpdateCheck({
    version: config.sinkVersion,
    build: process.env.SINK_FAKE_NEW_VERSION,
    allowed: () => store.getSettings().general.newVersions,
    fetch: async () => Response.json({ tag_name: `v${process.env.SINK_FAKE_NEW_VERSION}` }),
  }),
  ...(process.env.SINK_FAKE_WHATS_NEW
    ? {
        whatsNew: new WhatsNewNotes({
          dataDir: config.dataDir,
          version: '0.3.0',
          changelog: FAKE_CHANGELOG,
          fresh: false,
          allowed: () => store.getSettings().general.whatsNew,
        }),
      }
    : {}),
  // A real service's usage address is fixed, so it can't point at a stand-in: every key is refused here, and nothing
  // leaves this machine.
  planUsageFetch: async () => new Response('{}', { status: 401 }),
  config,
  store,
  litellm,
  sendPhonePush: pushCapture
    ? async (subscription, payload, options) => {
        const details = generateRequestDetails(subscription, payload, options);
        fs.appendFileSync(
          pushCapture,
          JSON.stringify({
            alert: JSON.parse(String(payload)),
            encoding: details.headers['Content-Encoding'],
            signed: typeof details.headers.Authorization === 'string',
          }) + '\n',
        );
        return { statusCode: 201, body: '', headers: {} };
      }
    : undefined,
  createAcpConnector: (h) => createAcpConnector(h, harnessOptions),
  connectors: {
    dsh: createDshConnector({ ...harnessOptions, port: port + 3 }),
    claude: {
      ...fakeClaude,
      ...fakeChatImport(),
      freedom: CLAUDE_FREEDOM,
      signIn: fakeSignIn('claude', 'paste-code'),
      // Like real Claude Code inside a provider's chat: it reports its own effort levels for that provider's model with
      // the first message (local-model recovery, plan PR 1).
      async sendTurn(ctx: SendTurnContext) {
        const result = await fakeClaude.sendTurn(ctx);
        if (ctx.model?.startsWith('sink-') && !ctx.model.startsWith('sink-signin/'))
          reportFakeEfforts(ctx.model);
        return result;
      },
      // Real Claude Code also says them when asked without a message (the model and effort picker). It takes a second.
      // SINK_FAKE_NO_EFFORT_ANSWER=1: it never answers that, only with the first message.
      askModelEffort(model: string) {
        if (!model.startsWith('sink-') || model.startsWith('sink-signin/')) return null;
        if (fakeClaudeRuntime.providerModelEfforts.has(model)) return null;
        const done = sleep(1000).then(() => {
          fakeClaudeRuntime.effortAsks.delete(model);
          if (process.env.SINK_FAKE_NO_EFFORT_ANSWER !== '1') reportFakeEfforts(model);
        });
        fakeClaudeRuntime.effortAsks.set(model, { done, abortController: new AbortController() });
        return done;
      },
      // SINK_FAKE_REFUSE_MODEL=<picker name>: Claude Code refuses to switch to that model, as real Claude Code refuses a
      // name it doesn't know.
      async setModel(_sessionId: string, model: string) {
        if (model === process.env.SINK_FAKE_REFUSE_MODEL)
          throw new Error(`Unable to validate model: ${model}`);
      },
      // SINK_FAKE_PLAN_USAGE=<5-hour %>,<weekly %>: what a running Claude Code chat answers when asked where the plan's
      // limits stand (its `/usage`), as if the Claude app had used more since; read by the real connector's reader.
      async readPlanLimits() {
        const [fiveHour, week] = (process.env.SINK_FAKE_PLAN_USAGE ?? '').split(',').map(Number);
        if (!Number.isFinite(fiveHour) || !Number.isFinite(week))
          return { none: 'no-chat' as const };
        const at = (s: number) => new Date(Date.now() + s * 1000).toISOString();
        const limits = readClaudePlanUsage({
          rate_limits_available: true,
          rate_limits: {
            five_hour: { utilization: fiveHour, resets_at: at(7200) },
            seven_day: { utilization: week, resets_at: at(3 * 86400) },
          },
        });
        return limits ? { limits } : { none: 'no-answer' as const };
      },
      // Claude Code's real model list with each Anthropic-format provider as its own group (going public, step 8).
      async getCapabilities() {
        const caps = await fakeConnector('claude').getCapabilities!(litellm.getRuntimeConfig());
        // With its own sign-in On and signed in, its own models as the group "Claude Code" (step 9).
        const { models, permissionModeGroups } = createClaudeModels(
          fakeClaudeRuntime,
        ).buildCapabilitiesCache(litellm.getRuntimeConfig());
        return {
          ...caps,
          permissionModeGroups,
          models: [...caps.models, ...models.filter((m) => m.id.startsWith('sink-'))],
        };
      },
    },
    codex: {
      ...fakeConnector('codex'),
      freedom: CODEX_FREEDOM,
      signIn: fakeSignIn('codex', 'device-code'),
      // Codex's real Approval policy and Sandbox. SINK_FAKE_CODEX_SANDBOX=off: its own sandbox can't start, as in
      // Sink's container.
      async getCapabilities() {
        const caps = await fakeConnector('codex').getCapabilities(litellm.getRuntimeConfig());
        const starts = process.env.SINK_FAKE_CODEX_SANDBOX !== 'off';
        // Codex's real model list: LiteLLM's models and each provider as its own group (going public, step 7b).
        // With its own sign-in On and signed in, Codex's own models as the group "Codex" (going public, step 9).
        const codex = {
          cachedCodexModels: [],
          cachedSkills: [],
          nativeModels: FAKE_CODEX_OWN_MODELS,
        } as unknown as CodexRuntime;
        const { models, defaultModel } = createCodexCapabilities(codex).buildCapabilitiesSnapshot(
          litellm.getRuntimeConfig(),
        );
        return {
          ...caps,
          models,
          defaultModel,
          permissionModeGroups: buildCodexPermissionModeGroups(starts),
        };
      },
    },
    pi: {
      ...fakeConnector('pi'),
      freedom: piFreedom(getPiAgentDir(config.dataDir)),
      // Pi's own rules file, opened and saved from Settings → Harnesses → Pi, as with the real Pi.
      rulesFile: piRulesFile(config.dataDir),
      // Pi's real model list: LiteLLM's models and each provider in Settings → Providers as its own group (going
      // public, step 7a).
      async getCapabilities() {
        const caps = await fakeConnector('pi').getCapabilities!(litellm.getRuntimeConfig());
        const runtime = { getLiteLLM: () => litellm.getRuntimeConfig(), cachedModels: [] };
        const models = createPiModels(runtime as unknown as PiRuntime).mergeModels(
          litellm.getRuntimeConfig(),
        );
        return { ...caps, models, permissionModeGroups: buildPiPermissionModeGroups(true) };
      },
    },
  },
});
// The real door and the real command of the agents' box: `SINK_INSTALL_DOOR=127.0.0.1:<port + 6> docker/sink-install x`.
if (sink.sessionManager.packageRequests)
  await startInstallDoor(
    {
      packages: sink.sessionManager.packageRequests,
      settings: sink.sessionManager.settingRequests!,
    },
    console.error,
    port + 6,
  );

await sink.sessionManager.refreshHarnessStatuses(false);
// Each provider's models, as in index.ts (PROVIDERS.md "Models").
sink.providerModels.onHarnessChange(() => void sink.sessionManager.refreshHarnessStatuses(false));
sink.providerModels.start(Number(process.env.SINK_FAKE_PROVIDER_CHECK_MS) || 60_000);
if (store.listProjects().length === 0) {
  const project = await store.createNewProject('demo-project');
  fs.writeFileSync(path.join(project.path, 'README.md'), '# Demo\n');
  await store.createNewProject('second-project');
}
sink.dshServer!.listen(config.dshPort, '127.0.0.1');
sink.previewServer.listen(config.previewPort, '127.0.0.1');
process.on(
  'SIGTERM',
  () => void sink.sessionManager.stopAllRunningWork().then(() => process.exit(0)),
);
sink.server.listen(port, '127.0.0.1', () => {
  console.log(`Fake Sink on http://127.0.0.1:${port}`);
});
