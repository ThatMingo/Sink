// A harness's card in Settings → Harnesses: whether it is there and connected, its version and updates, warnings,
// what it can do, its running programs and its own sign-in. Moved out of types.ts (going public, step 9).
import type { HarnessSignInStatus } from './harness-sign-in.js';
import type {
  CapabilityState,
  HarnessBadge,
  HarnessCapabilityKey,
  HarnessConnectionState,
  HarnessId,
} from './types.js';

export interface HarnessWarning {
  id: string;
  code: 'pi_double_prompt' | 'update_disabled' | 'gateway_warning' | 'custom';
  title: string;
  detail?: string;
}

export interface HarnessUpdateInfo {
  currentVersion: string | null;
  latestVersion: string | null;
  updateAvailable: boolean;
  checkedAt: string | null;
  canUpdate: boolean;
  disabledReason?: string;
}

export interface RunningHarnessProcess {
  processId: string;
  harnessId: HarnessId;
  projectPath: string;
  projectId?: string;
  projectName?: string;
  pid?: number;
  startedAt: string;
  lastActivityAt: string;
  working: boolean;
  /** The chats it runs for, also while none of them works. */
  activeSessionIds: string[];
}

export interface HarnessStatus {
  id: HarnessId;
  displayName: string;
  badge: HarnessBadge;
  installed: boolean;
  connectionState: HarnessConnectionState;
  statusLabel: string;
  disconnectReason?: string;
  /** Set while it only misses models to run on: where they can come from. */
  modelsFrom?: 'provider' | 'sign-in-or-provider';
  requiresLogin?: boolean;
  /** The harness's own sign-in, for a harness that has one (HARNESSES.md "Harness sign-in"). */
  signIn?: HarnessSignInStatus;
  /** The harness's own rules file, which the owner opens and edits in Settings → Harnesses (Pi's rules). */
  rulesFile?: { label: string };
  version: string | null;
  installSource: string | null;
  canUninstall?: boolean;
  uninstallDisabledReason?: string;
  updateInfo: HarnessUpdateInfo;
  warnings: HarnessWarning[];
  capabilities: Record<HarnessCapabilityKey, CapabilityState>;
  capabilityNotes?: Partial<Record<HarnessCapabilityKey, string>>;
  runningProcesses: RunningHarnessProcess[];
  lastCheckedAt: string | null;
}

/**
 * Whether Sink shows this harness outside Settings → Harnesses (owner, 2026-12-27): not one that isn't installed.
 * While Sink still looks, it isn't known yet, so nothing disappears for a moment after Sink starts.
 */
export function showsHarness(
  status: Pick<HarnessStatus, 'installed' | 'connectionState'> | undefined,
): boolean {
  return Boolean(status && (status.installed || status.connectionState === 'checking'));
}
