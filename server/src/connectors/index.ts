import type { HarnessId } from '@sink/shared';
import type { HarnessConnector, LiteLLMRuntimeConfig } from './types.js';
import { createClaudeConnector } from './claude.js';
import { createCodexConnector } from './codex.js';
import { createDshConnector } from './dsh.js';
import { createPiConnector } from './pi.js';

export interface ConnectorFactoryOptions {
  dataDir: string;
  harnessesDir?: string;
  litellm: () => LiteLLMRuntimeConfig;
  onLog?: (level: 'info' | 'warn' | 'error', msg: string, meta?: unknown) => void;
}

export type HarnessConnectors = Partial<Record<HarnessId, HarnessConnector>>;

export function createConnectors(opts: ConnectorFactoryOptions): HarnessConnectors {
  return {
    pi: createPiConnector(opts),
    codex: createCodexConnector(opts),
    claude: createClaudeConnector(opts),
    dsh: createDshConnector(opts),
  };
}

export * from './types.js';
