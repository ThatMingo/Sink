// Claude Code constants and small text and formatting helpers.
import { providerSecrets } from '../harness-providers.js';
import { hidePasses } from '../../provider-keys.js';
import type { LiteLLMRuntimeConfig } from '../types.js';
import {
  type EffortLevelOption,
  type HarnessModelOption,
  type HarnessSlashCommand,
} from '@sink/shared';
import type { ClaudeSdkModelInfo, ClaudeSdkSlashCommand } from './sdk-types.js';

// ============================================================================
// Constants & Formatting Helpers
// ============================================================================

export const CLAUDE_EFFORT_LEVELS: EffortLevelOption[] = [
  { id: 'low', label: 'Low', description: 'Faster responses with lighter reasoning' },
  { id: 'medium', label: 'Medium', description: 'Balanced reasoning depth' },
  { id: 'high', label: 'High', description: 'Deeper reasoning for complex work' },
  { id: 'xhigh', label: 'Extra High', description: 'Extended reasoning depth' },
  { id: 'max', label: 'Max', description: 'Maximum reasoning effort' },
];

const TUI_ONLY_SLASH_COMMANDS = new Set([
  'login',
  'logout',
  'exit',
  'quit',
  'vim',
  'terminal-setup',
  'theme',
  'color',
  'keybindings',
  'ide',
  'remote-control',
  'teleport',
  'desktop',
  'chrome',
  'statusline',
  'install-github-app',
  'install-slack-app',
  'resume',
  'fork',
  'copy',
  'export',
]);

/** Every key Claude Code may get: each Anthropic-format provider's (going public, step 8). */
export function claudeSecrets(litellm: Pick<LiteLLMRuntimeConfig, 'providers'>): string[] {
  return providerSecrets(litellm.providers, 'anthropic');
}

export function redactSecrets(text: string, secrets: string[]): string {
  // Claude Code's own pass too (in its key variable or Sink's header), whatever it printed it in (review M3, 13).
  let out = hidePasses(text);
  for (const secret of secrets) {
    if (secret && secret.length >= 6) {
      out = out.split(secret).join('[REDACTED]');
    }
  }
  return out;
}

export function parseClaudeCliVersion(output: string): string | null {
  const match = output.match(/(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/);
  return match ? match[1] : null;
}

export function filterClaudeSlashCommands(
  rawCommands: Array<string | ClaudeSdkSlashCommand>,
): HarnessSlashCommand[] {
  const seen = new Set<string>();
  const result: HarnessSlashCommand[] = [];

  for (const entry of rawCommands) {
    const rawName = typeof entry === 'string' ? entry : entry.name;
    if (!rawName) continue;
    const normalized = rawName.replace(/^\/+/, '').trim();
    if (!normalized) continue;
    const lower = normalized.toLowerCase();
    if (TUI_ONLY_SLASH_COMMANDS.has(lower)) continue;
    if (seen.has(lower)) continue;
    seen.add(lower);

    result.push({
      name: `/${normalized}`,
      description: typeof entry === 'string' ? undefined : entry.description,
      argumentHint: typeof entry === 'string' ? undefined : entry.argumentHint,
      source:
        lower === 'model' ||
        lower === 'compact' ||
        lower === 'cost' ||
        lower === 'context' ||
        lower === 'init' ||
        lower === 'review' ||
        lower === 'memory'
          ? 'builtin'
          : 'skill',
      raw: entry,
    });
  }

  return result;
}

/** The models Claude Code's own sign-in reports (step 9), as picker choices in the group "Claude Code". */
export function mapSdkModelsToOptions(sdkModels: ClaudeSdkModelInfo[]): HarnessModelOption[] {
  const result: HarnessModelOption[] = [];
  const seen = new Set<string>();

  const pushModel = (opt: HarnessModelOption) => {
    const key = opt.id.trim();
    if (!key || seen.has(key)) return;
    seen.add(key);
    result.push(opt);
  };

  for (const m of sdkModels) {
    // SINK-16: Only declare effort support when explicitly reported by the SDK.
    const hasExplicitLevels =
      Array.isArray(m.supportedEffortLevels) && m.supportedEffortLevels.length > 0;
    const supportsEffort = m.supportsEffort === true || hasExplicitLevels;
    const effortLevels = supportsEffort
      ? hasExplicitLevels
        ? m.supportedEffortLevels!.map((level) => {
            const known = CLAUDE_EFFORT_LEVELS.find((e) => e.id === level);
            return known ?? { id: level, label: level.charAt(0).toUpperCase() + level.slice(1) };
          })
        : CLAUDE_EFFORT_LEVELS
      : [];

    pushModel({
      id: m.value,
      label: m.displayName || m.value,
      group: 'Claude Code',
      description: m.description,
      supportsEffort,
      effortLevels,
      defaultEffort: supportsEffort ? 'medium' : undefined,
      raw: m,
    });
  }

  return result;
}
