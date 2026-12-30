// Codex connector: constants, permission modes, capabilities, and the shapes the parts share.
import type {
  ApprovalMode,
  CapabilityState,
  EffortLevelOption,
  FileDiff,
  HarnessCapabilityKey,
  HarnessPermissionModeGroup,
} from '@sink/shared';
import {
  type CodexAskForApproval,
  CodexRpcClient,
  type CodexSandboxMode,
  type CodexSandboxPolicy,
} from '../codex-rpc.js';
import type {
  FreedomOfModes,
  LiteLLMRuntimeConfig,
  SendTurnContext,
  TokenSourceRef,
} from '../types.js';

export const DEFAULT_CODEX_EFFORT_LEVELS: EffortLevelOption[] = [
  { id: 'low', label: 'Low', description: 'Faster responses with lighter reasoning' },
  { id: 'medium', label: 'Medium', description: 'Balanced speed and reasoning depth' },
  { id: 'high', label: 'High', description: 'Thorough reasoning for complex tasks' },
  { id: 'xhigh', label: 'Extra High', description: 'Maximum reasoning depth' },
];

export const CODEX_SANDBOX_CANT_START_REASON = "Codex's own sandbox can't start where Sink runs";

const CODEX_APPROVAL_GROUP: HarnessPermissionModeGroup = {
  id: 'codexAskPolicy',
  label: 'Approval policy',
  options: [
    {
      id: 'on-request',
      label: 'On request',
      description: 'Model decides when to ask for approval',
      icon: 'hand',
    },
    {
      id: 'untrusted',
      label: 'Untrusted',
      description: 'Asks before any untrusted command',
      icon: 'lock',
    },
    {
      id: 'never',
      label: 'Never',
      description: 'Never asks for approval',
      icon: 'bolt',
      isAutoLike: true,
    },
  ],
  defaultValue: 'on-request',
};

/**
 * Codex's Approval policy and Sandbox. When Codex's own sandbox can't start (codex/sandbox.ts), Read-only and
 * Workspace write can't be had: they show as unavailable with the reason, and Full access is the default.
 */
export function buildCodexPermissionModeGroups(
  sandboxStarts: boolean | null,
): HarnessPermissionModeGroup[] {
  const sandboxed = sandboxStarts !== false;
  const cantStart = sandboxed
    ? {}
    : { unavailable: true, unavailableReason: CODEX_SANDBOX_CANT_START_REASON };
  const groups: HarnessPermissionModeGroup[] = [
    CODEX_APPROVAL_GROUP,
    {
      id: 'codexSandboxMode',
      label: 'Sandbox',
      options: [
        {
          id: 'workspace-write',
          label: 'Workspace write',
          description: 'Can edit files inside the project folder',
          icon: 'pencil',
          ...cantStart,
        },
        {
          id: 'read-only',
          label: 'Read-only',
          description: 'Can read files but cannot write or edit',
          icon: 'lock',
          ...cantStart,
        },
        {
          id: 'danger-full-access',
          label: 'Full access',
          description: sandboxed
            ? 'Unrestricted filesystem and command access'
            : "Sink's container and agent wall fence Codex: its own sandbox can't start here",
          icon: 'bolt',
          isAutoLike: true,
        },
      ],
      defaultValue: sandboxed ? 'workspace-write' : 'danger-full-access',
    },
  ];
  // Codex's app server changes neither of them inside a running turn (0.180.0).
  return groups.map((group) => ({
    ...group,
    options: group.options.map((option) => ({ ...option, fromNextTurn: true })),
  }));
}

/**
 * On request lets Codex run what its sandbox allows and decide itself when to ask, so a chat that asks before each change
 * gives Untrusted, and one that only looks Read-only too. Without a sandbox (Docker) On request hardly ever asks.
 */
export const CODEX_FREEDOM: FreedomOfModes = {
  of: ({ codexAskPolicy, codexSandboxMode }) => {
    if (codexSandboxMode === 'read-only') return 'look';
    if (codexAskPolicy === 'untrusted') return 'ask';
    return codexAskPolicy === 'never' && codexSandboxMode === 'danger-full-access' ? 'all' : 'edit';
  },
  modesFor: (freedom) => ({
    codexAskPolicy: freedom === 'all' ? 'never' : 'untrusted',
    codexSandboxMode:
      freedom === 'all'
        ? 'danger-full-access'
        : freedom === 'look'
          ? 'read-only'
          : 'workspace-write',
  }),
};

export const CODEX_CAPABILITIES: Record<HarnessCapabilityKey, CapabilityState> = {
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
  planEvents: 'available',
  undoTurn: 'unavailable',
};

export const CODEX_CAPABILITY_NOTES: Partial<Record<HarnessCapabilityKey, string>> = {
  nativeQueue: 'Sink queues follow-up messages; Codex supports mid-turn steering via turn/steer.',
  editMessage: 'Codex app-server does not expose in-place sent message editing.',
  retryTurn: 'Codex app-server does not expose a native single-turn retry RPC.',
  undoTurn: 'Codex thread/rollback is reserved for a later step.',
};

export interface ActiveTurnState {
  ctx: SendTurnContext;
  threadId: string;
  externalTurnId: string | null;
  modelUsed: string | null;
  effortUsed: string | null;
  /** Whose tokens the turn uses: Codex's own sign-in, or the provider of its model (the Usage Panel). */
  tokenSource: TokenSourceRef | null;
  turnStartedAtMs: number;
  lastItemCompletedAtMs: number;
  lastAgentMessageText: string;
  agentMessagesByItem: Map<string, string>;
  /** The agent message whose text came last: text of another one is a new message to the user. */
  lastTextItemId?: string;
  openThinkingItems: Map<
    string,
    {
      startedAtMs: number;
      hasSummaryText: boolean;
      hasDelta: boolean;
      streamedChannel: 'summary' | 'raw' | null;
    }
  >;
  closedThinkingIds: Set<string>;
  stepStartTimes: Map<string, number>;
  commandOutputBuffers: Map<string, string>;
  fileChangeDiffs: Map<string, FileDiff[]>;
  emittedSubagentMessages: Map<string, string>;
  pendingServerRequests: Map<string, { resolvedExternally: boolean }>;
  settled: boolean;
  resolveTurn: () => void;
  rejectTurn: (err: Error) => void;
  abortHandler?: () => void;
}

export interface CodexSessionOverride {
  model?: string;
  effort?: string;
  approvalMode?: ApprovalMode;
  permissionModes?: Record<string, string>;
  extraControlValues?: Record<string, string | boolean>;
  explicitAskPolicy?: 'on-request' | 'untrusted' | 'never';
  explicitAskAfterNever?: boolean;
}

export interface CodexProcessEntry {
  processId: string;
  poolKey: string;
  projectPath: string;
  catalogHash: string;
  client: CodexRpcClient;
  startedAt: string;
  lastActivityAt: string;
  loadedThreads: Set<string>;
  /** The provider each loaded thread was opened under (going public, step 7b); none recorded means LiteLLM. */
  threadProviders: Map<string, string>;
  /**
   * Each loaded thread's passes: to Sink's tools for asking other agents, and to GitHub. Codex keeps what a thread was
   * loaded with until the program ends, so they live as long.
   */
  threadPasses: Map<string, Array<{ revoke(): void }>>;
  activeTurnsByThread: Map<string, ActiveTurnState>;
  activeTurnsBySession: Map<string, ActiveTurnState>;
  /** Sink's chats that run in this program, also between their turns; each chat is in its newest program only. */
  chats: Set<string>;
  knownSubagentNames: Map<string, string>;
  capabilitiesFetched: boolean;
  /**
   * The login this program started on ({@link CodexState.signIn}): a program that started before another login still
   * runs on the last one, so what it says about the plan's limits is that account's, never the current one's.
   */
  signIn: number;
}

export function extractSemver(versionOutput: string): string | null {
  const match = /\b(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\b/.exec(versionOutput);
  return match ? match[1] : null;
}

export function extractLastNonEmptyLine(text: string): string | undefined {
  const lines = text.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const trimmed = lines[i].trim();
    if (trimmed.length > 0) return trimmed;
  }
  return undefined;
}

export function resolveAskApprovalPolicy(
  mode: ApprovalMode,
  permissionModes?: Record<string, string>,
  extraControlValues?: Record<string, string | boolean>,
  overrides?: CodexSessionOverride,
): CodexAskForApproval {
  const nativePolicy = permissionModes?.codexAskPolicy;
  if (nativePolicy === 'on-request' || nativePolicy === 'untrusted' || nativePolicy === 'never') {
    return nativePolicy;
  }

  const rawPolicy = extraControlValues?.codexAskPolicy;
  if (mode === 'auto') {
    if (
      rawPolicy !== 'never' &&
      (overrides?.explicitAskPolicy === 'on-request' ||
        overrides?.explicitAskPolicy === 'untrusted')
    ) {
      return overrides.explicitAskPolicy;
    }
    return 'never';
  }
  if (rawPolicy === 'untrusted') {
    return 'untrusted';
  }
  if (rawPolicy === 'never' && !overrides?.explicitAskAfterNever) {
    return 'never';
  }
  return 'on-request';
}

export function resolveCodexSandboxMode(
  permissionModes?: Record<string, string>,
  extraControlValues?: Record<string, string | boolean>,
  sandboxStarts: boolean | null = null,
): CodexSandboxMode {
  // Codex's own sandbox can't start here: Sink's container and agent wall are its sandbox (codex/sandbox.ts).
  if (sandboxStarts === false) return 'danger-full-access';
  const nativeSandbox = permissionModes?.codexSandboxMode;
  if (
    nativeSandbox === 'read-only' ||
    nativeSandbox === 'workspace-write' ||
    nativeSandbox === 'danger-full-access'
  ) {
    return nativeSandbox;
  }
  const raw = extraControlValues?.codexSandboxMode;
  if (raw === 'read-only' || raw === 'workspace-write' || raw === 'danger-full-access') {
    return raw;
  }
  return 'workspace-write';
}

export function buildCodexSandboxPolicy(mode: CodexSandboxMode): CodexSandboxPolicy {
  switch (mode) {
    case 'read-only':
      return { type: 'readOnly', networkAccess: false };
    case 'danger-full-access':
      return { type: 'dangerFullAccess' };
    case 'workspace-write':
    default:
      return {
        type: 'workspaceWrite',
        writableRoots: [],
        networkAccess: false,
        excludeTmpdirEnvVar: false,
        excludeSlashTmp: false,
      };
  }
}

export function mapEffortLabel(id: string): string {
  switch (id.toLowerCase()) {
    case 'none':
      return 'None';
    case 'minimal':
      return 'Minimal';
    case 'low':
      return 'Low';
    case 'medium':
      return 'Medium';
    case 'high':
      return 'High';
    case 'xhigh':
      return 'Extra High';
    default:
      return id.charAt(0).toUpperCase() + id.slice(1);
  }
}

export interface CodexConnectorOptions {
  dataDir: string;
  harnessesDir?: string;
  litellm: () => LiteLLMRuntimeConfig;
  onLog?: (level: 'info' | 'warn' | 'error', msg: string, meta?: unknown) => void;
}
