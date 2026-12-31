// The Claude Agent SDK's shapes, written out so Sink works with more than one SDK version.

// ============================================================================
// Claude Agent SDK Runtime Type Definitions (version-resilient)
// ============================================================================

export type ClaudePermissionMode =
  'default' | 'acceptEdits' | 'plan' | 'auto' | 'dontAsk' | 'bypassPermissions';

export type ClaudeEffortLevel = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export type ClaudeThinkingConfig =
  | { type: 'adaptive'; display?: 'summarized' | 'omitted' }
  | { type: 'enabled'; budgetTokens?: number; display?: 'summarized' | 'omitted' }
  | { type: 'disabled' };

export interface ClaudePermissionRuleValue {
  toolName: string;
  ruleContent?: string;
}

export interface ClaudePermissionUpdate {
  type:
    | 'addRules'
    | 'replaceRules'
    | 'removeRules'
    | 'setMode'
    | 'addDirectories'
    | 'removeDirectories';
  rules?: ClaudePermissionRuleValue[];
  behavior?: 'allow' | 'deny' | 'ask';
  mode?: ClaudePermissionMode;
  directories?: string[];
  destination?: 'userSettings' | 'projectSettings' | 'localSettings' | 'session' | 'cliArg';
}

export type ClaudePermissionResult =
  | {
      behavior: 'allow';
      updatedInput?: Record<string, unknown>;
      updatedPermissions?: ClaudePermissionUpdate[];
      toolUseID?: string;
    }
  | {
      behavior: 'deny';
      message: string;
      interrupt?: boolean;
      toolUseID?: string;
    };

export interface ClaudeCanUseToolContext {
  signal: AbortSignal;
  suggestions?: ClaudePermissionUpdate[];
  blockedPath?: string;
  decisionReason?: string;
  toolUseID?: string;
  agentID?: string;
  /** Auto's safety check didn't run for this call: an allow covers this call only. */
  autoModeUnchecked?: true;
  title?: string;
  displayName?: string;
  description?: string;
}

export type ClaudeCanUseTool = (
  toolName: string,
  input: Record<string, unknown>,
  options: ClaudeCanUseToolContext,
) => Promise<ClaudePermissionResult>;

export interface ClaudeSdkUserMessage {
  type: 'user';
  message: {
    role: 'user';
    content: string | Array<Record<string, unknown>>;
  };
  parent_tool_use_id: string | null;
  session_id?: string;
  uuid?: string;
  /** 'next' joins the running turn without stopping it (Steer); unset starts a turn. */
  priority?: 'now' | 'next' | 'later';
}

export interface ClaudeSdkSlashCommand {
  name: string;
  description?: string;
  argumentHint?: string;
}

export interface ClaudeSdkModelInfo {
  value: string;
  displayName?: string;
  description?: string;
  supportsEffort?: boolean;
  supportedEffortLevels?: string[];
  supportsAdaptiveThinking?: boolean;
  supportsAutoMode?: boolean;
  /** The model Claude Code sends for this entry (a provider's chat: the provider's model, by Sink's picker name). */
  resolvedModel?: string;
}

export interface ClaudeMcpHttpServer {
  type: 'http';
  url: string;
  headers?: Record<string, string>;
  /** Milliseconds one tool call may take. */
  timeout?: number;
  /** Its tools are there from the first message, not found by a search first. */
  alwaysLoad?: boolean;
}

export interface ClaudeSdkOptions {
  abortController?: AbortController;
  allowDangerouslySkipPermissions?: boolean;
  /** Where Auto's safety check isn't available, ask the user (`canUseTool`) instead of refusing the call. */
  askWhenAutoModeCannotCheck?: boolean;
  canUseTool?: ClaudeCanUseTool;
  cwd?: string;
  effort?: ClaudeEffortLevel;
  env?: Record<string, string | undefined>;
  extraArgs?: Record<string, string | null>;
  forwardSubagentText?: boolean;
  includePartialMessages?: boolean;
  /** MCP servers for this session only, next to the owner's own. The SDK sends them over the program's input. */
  mcpServers?: Record<string, ClaudeMcpHttpServer>;
  model?: string;
  pathToClaudeCodeExecutable?: string;
  permissionMode?: ClaudePermissionMode;
  resume?: string;
  settingSources?: Array<'user' | 'project' | 'local'>;
  stderr?: (data: string) => void;
  spawnClaudeCodeProcess?: ReturnType<typeof import('../claude-spawn.js').claudeCodeSpawner>;
  /** Claude Code's own instructions. The SDK can also add to or replace them; Sink never does (SINK-WEB.md, section 3). */
  systemPrompt?: { type: 'preset'; preset: 'claude_code' };
  thinking?: ClaudeThinkingConfig;
}

export interface ClaudeSdkQuery extends AsyncGenerator<Record<string, unknown>, void, unknown> {
  interrupt?: () => Promise<void>;
  stopTask?: (taskId: string) => Promise<void>;
  setModel?: (model?: string) => Promise<void>;
  setPermissionMode?: (mode: ClaudePermissionMode) => Promise<unknown>;
  applyFlagSettings?: (settings: Record<string, unknown>) => Promise<void>;
  setEffort?: (effort: ClaudeEffortLevel) => Promise<void>;
  supportedCommands?: () => Promise<ClaudeSdkSlashCommand[]>;
  supportedModels?: () => Promise<ClaudeSdkModelInfo[]>;
  /**
   * What Claude Code's `/usage` shows, its plan's limits included (from the same place as the Claude app's usage page).
   * The SDK marks it experimental, so every answer is checked (`readClaudePlanUsage`).
   */
  usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET?: (opts?: {
    skipBehaviors?: boolean;
  }) => Promise<unknown>;
  close?: () => void;
}

export interface ClaudeSdkSessionInfo {
  sessionId: string;
  summary?: string;
  lastModified: number;
  fileSize?: number;
  customTitle?: string;
  firstPrompt?: string;
  gitBranch?: string;
  cwd?: string;
  createdAt?: number;
}

export interface ClaudeSdkSessionMessage {
  type: 'user' | 'assistant' | 'system';
  subtype?: string;
  isCompactSummary?: boolean;
  uuid?: string;
  session_id?: string;
  message: {
    role?: string;
    content?: unknown;
    model?: string;
    usage?: Record<string, unknown>;
  };
  parent_tool_use_id?: string | null;
  timestamp?: string;
  tool_use_result?: unknown;
}

/** Which stored session (the SDK's `SessionKey`): Claude Code's folder name for the project, and the session. */
export interface ClaudeSessionKey {
  projectKey: string;
  sessionId: string;
  subpath?: string;
}

/** The SDK's summary of one session for its list (`SessionSummaryEntry`); `data` belongs to the SDK. */
export interface ClaudeSessionSummary {
  sessionId: string;
  mtime: number;
  data: Record<string, unknown>;
}

/** The SDK's `SessionStore`, the parts Sink gives it: the readers' side only, nothing is ever written. */
export interface ClaudeSessionStore {
  load(key: ClaudeSessionKey): Promise<Record<string, unknown>[] | null>;
  listSessions(projectKey: string): Promise<Array<{ sessionId: string; mtime: number }>>;
  listSessionSummaries(projectKey: string): Promise<ClaudeSessionSummary[]>;
  delete(key: ClaudeSessionKey): Promise<void>;
}

export interface ClaudeSdkModule {
  query: (params: {
    prompt: string | AsyncIterable<ClaudeSdkUserMessage>;
    options?: ClaudeSdkOptions;
  }) => ClaudeSdkQuery;
  listSessions?: (options?: {
    dir?: string;
    limit?: number;
    offset?: number;
    includeWorktrees?: boolean;
    sessionStore?: ClaudeSessionStore;
  }) => Promise<ClaudeSdkSessionInfo[]>;
  getSessionMessages?: (
    sessionId: string,
    options?: { dir?: string; limit?: number; offset?: number; sessionStore?: ClaudeSessionStore },
  ) => Promise<ClaudeSdkSessionMessage[]>;
  deleteSession?: (
    sessionId: string,
    options?: { dir?: string; sessionStore?: ClaudeSessionStore },
  ) => Promise<void>;
  forkSession?: (
    sessionId: string,
    options: {
      dir?: string;
      upToMessageId?: string;
      title?: string;
      sessionStore?: Pick<ClaudeSessionStore, 'load'> & {
        append(key: ClaudeSessionKey, entries: Record<string, unknown>[]): Promise<void>;
      };
    },
  ) => Promise<{ sessionId: string }>;
  foldSessionSummary?: (
    prev: ClaudeSessionSummary | undefined,
    key: ClaudeSessionKey,
    entries: Record<string, unknown>[],
    options?: { mtime?: number },
  ) => ClaudeSessionSummary;
}
