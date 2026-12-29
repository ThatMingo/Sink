// The Claude Code connector. Its parts live in ./claude/ (one file per job); this file only puts them together.
import type { HarnessConnector } from './types.js';
import { createClaudeEffortAsks } from './claude/ask-models.js';
import { createClaudeConnectorObject } from './claude/connector.js';
import { createClaudeModels } from './claude/models.js';
import { createClaudeProbes } from './claude/probes.js';
import { createClaudeProcesses } from './claude/processes.js';
import { createClaudeState, type ClaudeRuntime } from './claude/runtime.js';
import { createClaudeSdkLoader } from './claude/sdk-loader.js';
import { createClaudeSdkMessages } from './claude/sdk-messages.js';
import { createClaudeTurnState } from './claude/turn-state.js';
import type { ClaudeConnectorFactoryOptions } from './claude/types.js';

export {
  assertClaudePermissionModeAvailable,
  buildClaudeSubprocessEnv,
  type ClaudeConnectorFactoryOptions,
} from './claude/types.js';

export function createClaudeConnector(opts: ClaudeConnectorFactoryOptions): HarnessConnector {
  // One shared object: the state first, then each part adds its functions, so the parts can call each other.
  const claude = createClaudeState(opts) as ClaudeRuntime;
  Object.assign(claude, createClaudeSdkLoader(claude));
  Object.assign(claude, createClaudeModels(claude));
  Object.assign(claude, createClaudeProbes(claude));
  Object.assign(claude, createClaudeTurnState(claude));
  Object.assign(claude, createClaudeSdkMessages(claude));
  Object.assign(claude, createClaudeProcesses(claude));
  Object.assign(claude, createClaudeEffortAsks(claude));
  return createClaudeConnectorObject(claude);
}
