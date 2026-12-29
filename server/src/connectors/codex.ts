// The Codex connector. Its parts live in ./codex/ (one file per job); this file only puts them together.
import type { HarnessConnector } from './types.js';
import { createCodexCapabilities } from './codex/capabilities.js';
import { createCodexConnectorObject } from './codex/connector.js';
import { createCodexNotifications } from './codex/notifications.js';
import { createCodexProbes } from './codex/probes.js';
import { createCodexProcesses } from './codex/processes.js';
import { createCodexState, type CodexRuntime } from './codex/runtime.js';
import { createCodexServerRequests } from './codex/server-requests.js';
import type { CodexConnectorOptions } from './codex/types.js';

export type { CodexConnectorOptions } from './codex/types.js';

export function createCodexConnector(opts: CodexConnectorOptions): HarnessConnector {
  // One shared object: the state first, then each part adds its functions, so the parts can call each other.
  const codex = createCodexState(opts) as CodexRuntime;
  Object.assign(codex, createCodexCapabilities(codex));
  Object.assign(codex, createCodexNotifications(codex));
  Object.assign(codex, createCodexServerRequests(codex));
  Object.assign(codex, createCodexProcesses(codex));
  Object.assign(codex, createCodexProbes(codex));
  return createCodexConnectorObject(codex);
}
