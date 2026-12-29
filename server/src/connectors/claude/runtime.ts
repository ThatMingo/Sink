// What every part of the Claude Code connector shares: its options, the running sessions, per-session settings,
// what Claude Code last reported, and each part's functions (one object, so the parts can call each other).
import { RunningPrograms } from '../running-programs.js';
import type { ApprovalMode, HarnessUpdateInfo } from '@sink/shared';
import type {
  ClaudeEffortLevel,
  ClaudeSdkModelInfo,
  ClaudeSdkModule,
  ClaudeSdkSlashCommand,
} from '../claude-utils.js';
import type { ClaudeEffortAsks } from './ask-models.js';
import type { ClaudeModels } from './models.js';
import type { ClaudeProbes } from './probes.js';
import type { ClaudeProcesses } from './processes.js';
import type { ClaudeSdkLoader } from './sdk-loader.js';
import type { ClaudeSdkMessages } from './sdk-messages.js';
import type { ClaudeTurnState } from './turn-state.js';
import type { ProgramNews } from '../types.js';
import type { ClaudeConnectorFactoryOptions, SessionProcess } from './types.js';

export interface ClaudeState {
  opts: ClaudeConnectorFactoryOptions;
  log: (level: 'info' | 'warn' | 'error', msg: string, meta?: unknown) => void;
  processesBySession: Map<string, SessionProcess>;
  processesById: RunningPrograms<SessionProcess>;
  /** Per-session overrides set via setModel / setEffort / setApprovalMode / setPermissionModes / setExtraControls when idle. */
  sessionModelOverrides: Map<string, string>;
  sessionEffortOverrides: Map<string, ClaudeEffortLevel>;
  sessionModeOverrides: Map<string, ApprovalMode>;
  sessionPermissionModes: Map<string, Record<string, string>>;
  sessionExtraControls: Map<string, Record<string, string | boolean>>;
  /** Cached capabilities discovered during live queries (never spawned solely for pickers!). */
  /** The models Claude Code lists with its own sign-in (going public, step 9); asked once it is signed in. */
  signInModels: ClaudeSdkModelInfo[];
  /**
   * The effort levels Claude Code itself reported for a provider's model, by the model's picker name (local-model
   * recovery, plan PR 1). Only the levels are kept, never Claude Code's names for them (review B, finding 13).
   */
  providerModelEfforts: Map<
    string,
    Pick<ClaudeSdkModelInfo, 'supportsEffort' | 'supportedEffortLevels'>
  >;
  /** The models whose effort levels Claude Code is being asked for now (`askProviderEffort`). */
  effortAsks: Map<string, { done: Promise<void>; abortController: AbortController }>;
  cachedSlashCommands: ClaudeSdkSlashCommand[];
  capabilitiesUpdatedAt: string | null;
  lastUpdateInfo: HarnessUpdateInfo;
  cachedSdkModule: { mod: ClaudeSdkModule; version: string | null; source: string } | null;
  /** Where news between turns goes (`HarnessConnector.listenProgramNews`). */
  programNews: ((news: ProgramNews) => void) | null;
  /** Counts the login changes Sink heard of (`retireProcesses('login')`): each program keeps the one it started on. */
  signIn: number;
}

export type ClaudeRuntime = ClaudeState &
  ClaudeSdkLoader &
  ClaudeModels &
  ClaudeProbes &
  ClaudeTurnState &
  ClaudeSdkMessages &
  ClaudeEffortAsks &
  ClaudeProcesses;

export function createClaudeState(opts: ClaudeConnectorFactoryOptions): ClaudeState {
  const log = (level: 'info' | 'warn' | 'error', msg: string, meta?: unknown): void => {
    opts.onLog?.(level, `[claude] ${msg}`, meta);
  };

  return {
    opts,
    log,
    processesBySession: new Map<string, SessionProcess>(),
    processesById: new RunningPrograms<SessionProcess>(),
    sessionModelOverrides: new Map<string, string>(),
    sessionEffortOverrides: new Map<string, ClaudeEffortLevel>(),
    sessionModeOverrides: new Map<string, ApprovalMode>(),
    sessionPermissionModes: new Map<string, Record<string, string>>(),
    sessionExtraControls: new Map<string, Record<string, string | boolean>>(),
    signInModels: [],
    providerModelEfforts: new Map(),
    effortAsks: new Map(),
    cachedSlashCommands: [],
    capabilitiesUpdatedAt: null,
    lastUpdateInfo: {
      currentVersion: null,
      latestVersion: null,
      updateAvailable: false,
      checkedAt: null,
      canUpdate: true,
    },
    cachedSdkModule: null,
    programNews: null,
    signIn: 0,
  };
}
