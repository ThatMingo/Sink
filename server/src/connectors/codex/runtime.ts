// What every part of the Codex connector shares: its options, the running app servers, per-session settings,
// what Codex last reported, and each part's functions (one object, so the parts can call each other).
import { RunningPrograms } from '../running-programs.js';
import type { CodexNativeModel, CodexSkillMetadata } from '../codex-rpc.js';
import type { ProgramNews } from '../types.js';
import type { CodexCapabilities } from './capabilities.js';
import type { CodexNotifications } from './notifications.js';
import type { CodexProbes } from './probes.js';
import type { CodexProcesses } from './processes.js';
import type { CodexServerRequests } from './server-requests.js';
import type { CodexConnectorOptions, CodexProcessEntry, CodexSessionOverride } from './types.js';

export interface CodexState {
  opts: CodexConnectorOptions;
  log: (level: 'info' | 'warn' | 'error', msg: string, meta?: unknown) => void;
  processesByKey: Map<string, CodexProcessEntry>;
  processesById: RunningPrograms<CodexProcessEntry>;
  sessionOverrides: Map<string, CodexSessionOverride>;
  seenRequestedModels: Set<string>;
  processSeq: number;
  cachedSkills: CodexSkillMetadata[];
  /** Codex's own model list (`codex debug models`): the models of its ChatGPT sign-in (going public, step 9). */
  nativeModels: CodexNativeModel[];
  /** Codex's own words when it couldn't give its model list; shown on its card while its sign-in is On. */
  nativeModelsError: string | null;
  capabilitiesUpdatedAt: string | null;
  /** Whether Codex's own sandbox starts here (codex/sandbox.ts); null until known. */
  sandboxStarts: boolean | null;
  lastUpdateCheck: { latestVersion: string | null; checkedAt: string | null };
  /** Where news between turns goes (`HarnessConnector.listenProgramNews`). */
  programNews: ((news: ProgramNews) => void) | null;
  /** Counts the login changes Sink heard of (`retireProcesses('login')`): each program keeps the one it started on. */
  signIn: number;
}

export type CodexRuntime = CodexState &
  CodexCapabilities &
  CodexNotifications &
  CodexServerRequests &
  CodexProcesses &
  CodexProbes;

export function createCodexState(opts: CodexConnectorOptions): CodexState {
  const log = (level: 'info' | 'warn' | 'error', msg: string, meta?: unknown): void => {
    opts.onLog?.(level, msg, meta);
  };

  return {
    opts,
    log,
    processesByKey: new Map<string, CodexProcessEntry>(),
    processesById: new RunningPrograms<CodexProcessEntry>(),
    sessionOverrides: new Map<string, CodexSessionOverride>(),
    seenRequestedModels: new Set<string>(),
    processSeq: 0,
    cachedSkills: [],
    nativeModels: [],
    nativeModelsError: null,
    capabilitiesUpdatedAt: null,
    sandboxStarts: null,
    lastUpdateCheck: { latestVersion: null, checkedAt: null },
    programNews: null,
    signIn: 0,
  };
}
