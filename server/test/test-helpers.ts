import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  HarnessCapabilitiesCache,
  HarnessId,
  HarnessStatus,
  ProviderFormat,
  ProviderModel,
  ServerEvent,
} from '@sink/shared';
import type { SinkConfig } from '../src/config.js';
import type {
  HarnessConnector,
  HarnessProvider,
  LiteLLMRuntimeConfig,
  SendTurnContext,
} from '../src/connectors/types.js';
import { LiteLLMManager } from '../src/litellm.js';
import { ModelGateway } from '../src/model-gateway.js';
import { SessionManager } from '../src/session-manager.js';
import { SinkStore } from '../src/store.js';
import { WorkspaceCgroup } from '../src/workspace/cgroup.js';

/**
 * Whether Sink gives each program its own control group on this machine (Linux with control groups version 2 that
 * this user may change, as in the Docker image). Only then does Stop end what left its process group on purpose
 * (docs/WORK/STOPPING-PROGRAMS.md), so the tests of that need it. `SINK_WORKSPACE_CONTAINMENT=required` (GitHub's
 * Checks) makes a machine without them an error, never a skip.
 */
export const controlGroupsHere: boolean = await (async () => {
  const opened = await WorkspaceCgroup.open();
  if (opened instanceof WorkspaceCgroup) {
    await opened.close();
    return true;
  }
  if (process.env.SINK_WORKSPACE_CONTAINMENT === 'required')
    throw new Error(`The tests need control groups here, but ${opened.problem}`);
  return false;
})();

/**
 * Whether a process still runs, on Linux and on a Mac. One that ended but whose parent hasn't collected it yet (a
 * zombie) counts as ended. The one copy for the server's tests: three Linux-only copies read `/proc`, which a Mac
 * doesn't have, so a running process looked ended there (GPT's M3 re-check, program-life.test.ts on a Mac).
 */
export function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  let state: string | undefined;
  try {
    if (process.platform === 'linux') {
      const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
      state = stat.slice(stat.lastIndexOf(')') + 2)[0];
    } else {
      state = execFileSync('/bin/ps', ['-o', 'stat=', '-p', String(pid)], {
        encoding: 'utf8',
      }).trim()[0];
    }
  } catch {
    return false; // It ended between the two questions.
  }
  return state !== undefined && state !== 'Z' && state !== 'X';
}

/** For a test of what only control groups promise: skipped (with the reason) where Sink has none. */
export const needsControlGroups = {
  skip: !controlGroupsHere && 'needs control groups (Linux, a group this user may change)',
};

/**
 * Waits until `check` is true, for at most `ms`. A turn reaches its harness only after Sink's own work at the turn's
 * start (the change tracker asks git through the workspace service), so a test waits for what it needs to see, never
 * for a fixed time.
 */
export async function waitFor(check: () => boolean, what: string, ms = 5000): Promise<void> {
  const until = Date.now() + ms;
  while (!check()) {
    if (Date.now() > until) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

export interface TestWorkspace {
  rootDir: string;
  dataDir: string;
  projectsDir: string;
  harnessesDir: string;
  config: SinkConfig;
  store: SinkStore;
  litellm: LiteLLMManager;
  events: ServerEvent[];
  cleanup: () => void;
}

export function createTestWorkspace(overrides?: Partial<SinkConfig>): TestWorkspace {
  // Its real place: on a Mac the usual temporary folder is a link, and Sink opens a project only by its real path.
  const rootDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sink-test-')));
  const dataDir = path.join(rootDir, 'data');
  const projectsDir = path.join(rootDir, 'projects');
  const harnessesDir = path.join(rootDir, 'harnesses');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(projectsDir, { recursive: true });
  fs.mkdirSync(harnessesDir, { recursive: true });

  const config: SinkConfig = {
    host: '127.0.0.1',
    port: 3001,
    dshPort: 3089,
    previewPort: 3090,
    trustProxy: false,
    users: { admin: 'test-pass-secret-123' },
    sessionSecret: 'a'.repeat(64),
    cookieTtlMs: 3600_000,
    projectsDir,
    dataDir,
    harnessesDir,
    webDistDir: path.join(rootDir, 'web-dist'),
    sinkVersion: '0.1.0-test',
    litellm: {
      baseUrl: 'http://127.0.0.1:4000',
      apiKey: 'sk-litellm-test-key',
      claudeRoles: {
        opus: '',
        sonnet: '',
        haiku: '',
        subagent: '',
        disableExperimentalBetas: true,
      },
    },
    ...overrides,
  };

  const store = new SinkStore(config);
  const litellm = new LiteLLMManager(config, store);
  const events: ServerEvent[] = [];

  return {
    rootDir,
    dataDir,
    projectsDir,
    harnessesDir,
    config,
    store,
    litellm,
    events,
    cleanup: () => {
      try {
        fs.rmSync(rootDir, { recursive: true, force: true });
      } catch {
        // ignore
      }
    },
  };
}

export function createMockConnector(
  id: HarnessId,
  overrides: Partial<HarnessConnector> = {},
): HarnessConnector {
  const defaultCaps: HarnessCapabilitiesCache = {
    harnessId: id,
    updatedAt: new Date().toISOString(),
    models: [],
    defaultModel: null,
    effortLevels: [],
    defaultEffort: null,
    slashCommands: [],
    approvalModes: ['ask', 'auto'],
    permissionModeGroups: [],
    extraControls: [],
    supportsSteer: id !== 'claude',
    supportsNativeQueue: false,
    supportsEditMessage: false,
    supportsRetryTurn: false,
    supportsAttachments: true,
    supportedAttachmentTypes: ['image', 'text', 'file'],
    supportsContextUsage: true,
  };

  const defaultStatus: HarnessStatus = {
    id,
    displayName: id === 'claude' ? 'Claude Code' : id === 'codex' ? 'Codex' : 'Pi',
    badge: id,
    installed: true,
    connectionState: 'connected',
    statusLabel: 'Connected',
    version: '1.0.0',
    installSource: 'Sink managed',
    canUninstall: true,
    updateInfo: {
      currentVersion: '1.0.0',
      latestVersion: null,
      updateAvailable: false,
      checkedAt: null,
      canUpdate: true,
    },
    warnings: [],
    capabilities: {
      streaming: 'available',
      thinking: 'available',
      toolCalls: 'available',
      approvals: 'available',
      approvalModes: 'available',
      modelSelection: 'available',
      effortControl: 'available',
      contextUsage: 'available',
      slashCommands: 'available',
      fileAttachments: 'available',
      imageAttachments: 'available',
      steerMidTurn: 'available',
      nativeQueue: 'unavailable',
      interrupt: 'available',
      resumeExternalSessions: 'available',
      deleteSession: 'available',
      subagents: 'available',
      subagentTextForwarding: 'available',
      editMessage: 'unavailable',
      retryTurn: 'unavailable',
      planEvents: 'unavailable',
      undoTurn: 'unavailable',
    },
    runningProcesses: [],
    lastCheckedAt: new Date().toISOString(),
  };

  return {
    id,
    displayName: defaultStatus.displayName,
    badge: id,
    defaultColor: '#888888',
    async checkHealth() {
      return defaultStatus;
    },
    async getCapabilities() {
      return defaultCaps;
    },
    async listSessions() {
      return [];
    },
    async loadSessionTranscript() {
      return { turns: [] };
    },
    async sendTurn(ctx: SendTurnContext) {
      ctx.onEvent({
        type: 'completed',
        status: 'completed',
        answerText: 'ok',
      });
    },
    async interruptTurn() {},
    listRunningProcesses() {
      return [];
    },
    async closeProcess() {},
    async closeAllProcesses() {},
    async reapIdle() {
      return [];
    },
    ...overrides,
  };
}

export function createTestSessionManager(
  ws: TestWorkspace,
  connectorsOverride?: Partial<Record<HarnessId, HarnessConnector>>,
): SessionManager {
  const connectors: Partial<Record<HarnessId, HarnessConnector>> = {
    claude: connectorsOverride?.claude ?? createMockConnector('claude'),
    codex: connectorsOverride?.codex ?? createMockConnector('codex'),
    pi: connectorsOverride?.pi ?? createMockConnector('pi'),
  };
  return new SessionManager({
    config: ws.config,
    store: ws.store,
    litellm: ws.litellm,
    connectors,
    broadcast: (evt) => {
      ws.events.push(evt);
    },
  });
}

export function defaultLiteLLMRuntime(
  overrides: Partial<LiteLLMRuntimeConfig> = {},
): LiteLLMRuntimeConfig {
  const runtime: LiteLLMRuntimeConfig = {
    providers: [],
    // A gateway of its own that knows these providers; it listens only once something asks it.
    gateway: new ModelGateway({ providers: () => runtime.providers ?? [] }),
    ...overrides,
  };
  return runtime;
}

/** A Settings → Providers provider as the harnesses get it: an own server that answered, with one OpenAI-format model. */
export function testProvider(overrides: Partial<HarnessProvider> = {}): HarnessProvider {
  return {
    id: 'box-1',
    name: 'Home box',
    type: 'own',
    address: 'http://127.0.0.1:4000/v1',
    key: 'sk-box-test-key',
    localModels: true,
    offline: false,
    answered: true,
    responsesApi: null,
    models: { openai: [{ name: 'qwen' }], anthropic: [{ name: 'qwen' }] },
    ...overrides,
  };
}

/**
 * Gives the workspace's harnesses these providers, as Settings → Providers would once they answered (going public,
 * step 10: a chat's model is always a provider's). For tests that run a real connector through the session manager.
 */
export function useTestProviders(ws: TestWorkspace, providers = [testProvider()]): void {
  ws.litellm.useHarnessProviders(() => providers);
}

/** What a real check gives beside its models: each format's list as its server gave it. */
export function byFormat(
  models: readonly ProviderModel[],
): Partial<Record<ProviderFormat, ProviderModel[]>> {
  const lists: Partial<Record<ProviderFormat, ProviderModel[]>> = {};
  for (const m of models) (lists[m.format] ??= []).push(m);
  return lists;
}
