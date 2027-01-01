// Follow Pi's rules or Allow everything: the permissions add-on, its rules file, and Pi's own environment.
import type { ApprovalMode, HarnessPermissionModeGroup } from '@sink/shared';
import { buildAllowlistedHarnessEnv } from '../../agents/env.js';
import type { AgentDoorPass } from '../../agent-door.js';
import { ASK_CALL_LIMIT_MS, ASK_SERVER } from '../ask-others.js';
import type { FreedomOfModes } from '../types.js';
import { piRulesFilePath, readPiRules } from './install.js';
import { SINK_PI_DOOR_ENV } from '../pi-extensions/sink-agents.js';
import { SINK_PI_PROVIDERS_ENV } from '../pi-extensions/sink-providers.js';

/**
 * Pi's two choices in the Composer (owner, 2026-12-20, GPT's fourth M3 re-check): **Follow Pi's rules**, where Pi's own
 * rules file decides (Ask or Deny and the owner's own rules, through @pi-kit/permissions), or **Allow everything** (the
 * add-on isn't loaded). Sink never changes the rules file: it is the one place the choice is made, so a chat's choice
 * and the file can't disagree. Chats saved with the older Ask or Deny follow the rules file too (`piRulesLooserThan`).
 */
export type PiPermissionMode = 'rules' | 'allow';

/** Old choices a chat may still have saved, from before Pi's rules file decided (both now follow the file). */
export const PI_OLD_RULE_MODES = ['ask', 'deny'] as const;

export const PI_PERMISSIONS_UNAVAILABLE_REASON =
  'Requires @pi-kit/permissions extension (install Pi from Settings → Harnesses)';

export function buildPiPermissionModeGroups(
  permissionsInstalled: boolean,
): HarnessPermissionModeGroup[] {
  return [
    {
      id: 'piPermissions',
      options: [
        {
          id: 'rules',
          label: "Follow Pi's rules",
          description: permissionsInstalled
            ? "Pi's rules file decides: Ask or Deny, and your own rules (Settings → Harnesses → Pi)"
            : PI_PERMISSIONS_UNAVAILABLE_REASON,
          icon: 'hand',
          // Pi loads the add-on that asks only when it starts. Allow everything counts at once (approvals.ts).
          fromNextTurn: true,
          ...(permissionsInstalled
            ? {}
            : { unavailable: true, unavailableReason: PI_PERMISSIONS_UNAVAILABLE_REASON }),
        },
        {
          id: 'allow',
          label: 'Allow everything',
          description: 'Runs without permission prompts',
          icon: 'bolt',
          isAutoLike: true,
        },
      ],
      defaultValue: 'rules',
    },
  ];
}

/**
 * Pi's rules file decides what is asked; Pi has nothing between that and everything. A file that is missing is made,
 * set to Ask, and with a broken one Pi doesn't start (`ensurePiRules`), so only one that says `allow` lets all through.
 */
export const piFreedom = (piAgentDir: string): FreedomOfModes => ({
  of: (modes) => (modes.piPermissions === 'allow' ? 'all' : 'ask'),
  modesFor: (freedom) => ({ piPermissions: freedom === 'all' ? 'allow' : 'rules' }),
  async letsAllThrough(modes) {
    if (modes.piPermissions === 'allow') return null;
    const rules = await readPiRules(piAgentDir);
    return rules.state === 'ok' && rules.defaultMode === 'allow'
      ? `Pi's rules file (${piRulesFilePath(piAgentDir)}) lets everything through that it has no rule for: its defaultMode is "allow", or it names none`
      : null;
  },
});

/** The door as Pi's own MCP support takes a server: its tools shown to the model at once, not behind a search. */
function piDoor(door: AgentDoorPass) {
  return {
    name: ASK_SERVER,
    instructions: door.instructions,
    config: {
      url: door.url,
      headers: { Authorization: `Bearer ${door.pass}` },
      exposure: 'direct',
      timeout: ASK_CALL_LIMIT_MS / 1000,
    },
  };
}

export function buildPiChildEnv(params: {
  harnessesBin?: string | null;
  piAgentDir: string;
  /** Sink's providers file for this Pi, read by Sink's Pi add-on (pi-extensions/sink-providers.ts). */
  providersFile?: string;
  /** The pass in each Settings → Providers provider's key variable, named in Sink's providers file. */
  providerKeys?: Record<string, string>;
  /** Sink's door for asking other agents, read (and taken out again) by Sink's add-on pi-extensions/sink-agents.ts. */
  door?: AgentDoorPass | null;
  /** The chat's mark (chat-mark.ts). */
  chatMark?: Record<string, string>;
  /** What makes its Git reach GitHub through Sink (github-for-agents.ts). */
  git?: Record<string, string>;
  sourceEnv?: NodeJS.ProcessEnv;
}): Record<string, string> {
  // SINK-44: Explicit allowlist only; never forward Sink's own secrets.
  return buildAllowlistedHarnessEnv({
    sourceEnv: params.sourceEnv,
    prependPaths: params.harnessesBin ? [params.harnessesBin] : undefined,
    extra: {
      ...params.providerKeys,
      ...params.chatMark,
      ...params.git,
      ...(params.providersFile ? { [SINK_PI_PROVIDERS_ENV]: params.providersFile } : {}),
      ...(params.door ? { [SINK_PI_DOOR_ENV]: JSON.stringify(piDoor(params.door)) } : {}),
      PI_CODING_AGENT_DIR: params.piAgentDir,
      NO_COLOR: '1',
    },
  });
}

/**
 * Verifies that `@pi-kit/permissions` actually loaded and activated in the live Pi RPC process
 * (SINK-02). Checking a file path alone is insufficient — the extension must register its
 * `/permissions` extension command and emit no load error.
 */
export function verifyPiPermissionExtensionActivated(params: {
  commands: Array<{ name: string; source?: string }> | null | undefined;
  extensionErrors: string[];
  stderrLines: string[];
}): { activated: boolean; reason?: string } {
  const permErr = params.extensionErrors.find((msg) => /permission/i.test(msg));
  if (permErr) {
    return {
      activated: false,
      reason: `Pi permission extension reported an error: ${permErr}`,
    };
  }

  const stderrErr = params.stderrLines.find(
    (line) =>
      /pi-kit[/-]permissions/i.test(line) &&
      /(error|failed|cannot find|syntaxerror|typeerror)/i.test(line),
  );
  if (stderrErr) {
    return {
      activated: false,
      reason: `Pi permission extension failed during startup: ${stderrErr}`,
    };
  }

  if (!Array.isArray(params.commands)) {
    return {
      activated: false,
      reason:
        'Could not query active Pi commands (get_commands failed) to verify @pi-kit/permissions.',
    };
  }

  const hasPermissionsCmd = params.commands.some((c) => {
    const normalized = c.name.replace(/^\/+/, '').toLowerCase();
    return normalized === 'permissions' && c.source === 'extension';
  });

  if (!hasPermissionsCmd) {
    return {
      activated: false,
      reason:
        'Pi did not register the @pi-kit/permissions extension (/permissions command missing); refusing to run without active permission gating.',
    };
  }

  return { activated: true };
}

export function resolvePiPermissionMode(
  permissionModes?: Record<string, string>,
  approvalMode?: ApprovalMode,
): PiPermissionMode {
  const raw = permissionModes?.piPermissions;
  if (raw === 'allow') return 'allow';
  // Follow Pi's rules, and the older Ask and Deny: Pi's rules file decides.
  if (raw === 'rules' || (PI_OLD_RULE_MODES as readonly string[]).includes(raw ?? ''))
    return 'rules';
  return approvalMode === 'auto' ? 'allow' : 'rules';
}
