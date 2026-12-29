// What every part of the Pi connector shares: its options, the running Pi processes, what Pi last reported, and
// each part's functions (one object, so the parts can call each other).
import { RunningPrograms } from '../running-programs.js';
import type { HarnessSlashCommand } from '@sink/shared';
import { BASELINE_PI_COMMANDS, type PiConnectorOptions, type PiManagedProcess } from './types.js';
import type { PiPermissionMode } from './permissions.js';
import type { PiModels } from './models.js';
import type { PiRpc } from './rpc.js';
import type { PiSubagents } from './subagents.js';
import type { PiApprovals } from './approvals.js';
import type { PiRpcEvents } from './rpc-events.js';
import type { PiProcesses } from './processes.js';

export interface PiState {
  dataDir: string;
  harnessesDir: string | undefined;
  getLiteLLM: PiConnectorOptions['litellm'];
  onLog: PiConnectorOptions['onLog'];
  processesBySession: Map<string, PiManagedProcess>;
  processesById: RunningPrograms<PiManagedProcess>;
  permissionModeBySession: Map<string, PiPermissionMode>;
  /** Cached live capabilities learned from running Pi processes (never spawns Pi to populate). */
  cachedCommands: HarnessSlashCommand[];
  cachedCapabilitiesAt: string | null;
  lastCheckedUpdateInfo: { latestVersion: string | null; checkedAt: string | null };
  log: (level: 'info' | 'warn' | 'error', msg: string, meta?: unknown) => void;
}

export type PiRuntime = PiState &
  PiModels &
  PiRpc &
  PiSubagents &
  PiApprovals &
  PiRpcEvents &
  PiProcesses;

export function createPiState(opts: PiConnectorOptions): PiState {
  const { dataDir, harnessesDir, litellm: getLiteLLM, onLog } = opts;

  const log = (level: 'info' | 'warn' | 'error', msg: string, meta?: unknown): void => {
    onLog?.(level, `[pi] ${msg}`, meta);
  };

  return {
    dataDir,
    harnessesDir,
    getLiteLLM,
    onLog,
    processesBySession: new Map<string, PiManagedProcess>(),
    processesById: new RunningPrograms<PiManagedProcess>(),
    permissionModeBySession: new Map<string, PiPermissionMode>(),
    cachedCommands: [...BASELINE_PI_COMMANDS],
    cachedCapabilitiesAt: null,
    lastCheckedUpdateInfo: { latestVersion: null, checkedAt: null },
    log,
  };
}
