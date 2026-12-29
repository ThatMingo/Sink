import type { HarnessConnector } from './types.js';
import type { PiConnectorOptions } from './pi/types.js';
import { createPiState, type PiRuntime } from './pi/runtime.js';
import { createPiModels } from './pi/models.js';
import { createPiRpc } from './pi/rpc.js';
import { createPiSubagents } from './pi/subagents.js';
import { createPiApprovals } from './pi/approvals.js';
import { createPiRpcEvents } from './pi/rpc-events.js';
import { createPiProcesses } from './pi/processes.js';
import { createPiConnectorObject } from './pi/connector.js';

export {
  buildPiChildEnv,
  buildPiPermissionModeGroups,
  PI_PERMISSIONS_UNAVAILABLE_REASON,
  verifyPiPermissionExtensionActivated,
} from './pi/permissions.js';
export {
  ensurePiRulesFile,
  NEW_PI_RULES_FILE,
  piRulesFilePath,
  piRulesLooserThan,
  readPiRules,
} from './pi/install.js';

// ============================================================================
// Sink Web — Pi Harness Connector (`pi --mode rpc` JSONL over stdin/stdout)
// ============================================================================
// Pure pass-through connector using Pi's official RPC interface:
// - Spawns `pi --mode rpc` lazily and pools idle warm processes by (projectPath, approvalMode)
// - Loads published `@pi-kit/permissions` via `-e` ONLY in Ask mode (omitted in Auto mode)
// - Auto-loads `@tintinweb/pi-subagents` + pure read-only `sink-subagent-bridge` when installed
// - Gives each Pi the Settings → Providers providers through Sink's own add-on (`-e sink-providers`) and its own
//   providers file; Pi's `models.json` is the owner's alone (pi-models-config.ts)
// - Correlates all RPC commands by `id`
// - Waits for `agent_settled` (not `agent_end`) for turn completion
// - Supports bidirectional `extension_ui_request` / `extension_ui_response`
// - Reads Pi's native JSONL session files lazily without spawning Pi
// ============================================================================

// The connector is made of parts in connectors/pi/ that share one object (runtime.ts): models, rpc, subagents,
// approvals, rpc-events, processes, and connector.ts (what the rest of Sink calls).

export function createPiConnector(opts: PiConnectorOptions): HarnessConnector {
  // One shared object: the state first, then each part adds its functions, so the parts can call each other.
  const pi = createPiState(opts) as PiRuntime;
  Object.assign(pi, createPiModels(pi));
  Object.assign(pi, createPiRpc(pi));
  Object.assign(pi, createPiSubagents(pi));
  Object.assign(pi, createPiApprovals(pi));
  Object.assign(pi, createPiRpcEvents(pi));
  Object.assign(pi, createPiProcesses(pi));
  return createPiConnectorObject(pi);
}
