// Sink's saved settings: their shape and their defaults (SETTINGS.md). Moved out of types.ts.
import type { ShortcutOverrides } from './shortcuts.js';
import { DEFAULT_SERVER_STATS_SETTINGS, type ServerStatsSettings } from './inference.js';
import { DEFAULT_MODULE_SETTINGS, type ModuleSettings } from './modules.js';
import type { AddedHarness } from './added-harnesses.js';
import type { Provider } from './providers.js';
import {
  DEFAULT_HARNESS_COLORS,
  type AcpHarnessId,
  type HarnessId,
  type KnownHarnessId,
} from './types.js';

/** Claude Code's model roles (Opus, Sonnet, Haiku, the subagent model), chosen once in Settings → Models (M3). */
export const CLAUDE_MODEL_ROLES = ['opus', 'sonnet', 'haiku', 'subagent'] as const;
export type ClaudeModelRole = (typeof CLAUDE_MODEL_ROLES)[number];

/**
 * The default models for new Codex and Pi
 * chats, and Claude Code's model roles (Settings → Models), each a provider's model (`sink-<id>/<model>`) or, for a
 * role, one of Claude Code's own sign-in models (`sink-signin/<model>`). An empty role is Claude Code's own choice.
 */
export interface LiteLLMSettings {
  defaultCodexModel?: string;
  defaultPiModel?: string;
  claudeOpusModel?: string;
  claudeSonnetModel?: string;
  claudeHaikuModel?: string;
  claudeHelperModel?: string;
}

/**
 * Where each Claude Code role is saved: one list for every Claude Code chat, each role any model of any provider (M3,
 * docs/WORK/M3-PLAN.md; replaces the roles saved per provider).
 */
export const CLAUDE_ROLE_SETTINGS = {
  opus: 'claudeOpusModel',
  sonnet: 'claudeSonnetModel',
  haiku: 'claudeHaikuModel',
  subagent: 'claudeHelperModel',
} as const satisfies Record<ClaudeModelRole, keyof LiteLLMSettings>;

export type StepsWhileWorkingSetting = 'folded' | 'last_10' | 'all';
export type StepsAfterTurnSetting = 'folded' | 'all';
/** Which thinking is open by itself: none, the one being written, or all (CHAT.md "Thinking open"). */
export type ThinkingOpenSetting = 'never' | 'while_thinking' | 'always';
export type EnterBehaviorSetting = 'send' | 'newline';
/** Appearance (APP-BASICS.md): System follows the device's light or dark appearance. */
export type ThemeSetting = 'system' | 'dark' | 'light';
export type CornerStyleSetting = 'rounded' | 'soft' | 'square';

/** Agents asking other agents (HARNESSES.md "Agents asking agents"). A harness in neither list may do both. */
export interface AskingSettings {
  /** Harnesses whose agents may not ask another agent. */
  mayNotAsk: HarnessId[];
  /** Harnesses no other agent may ask. */
  mayNotBeAsked: HarnessId[];
  /** The model a new helper chat starts with, per harness; without one it is a new chat's. */
  models: Partial<Record<HarnessId, string>>;
  /** The permission modes a new helper chat starts with, per harness and group; without one they are a new chat's. */
  permissionModes: Partial<Record<HarnessId, Record<string, string>>>;
  /** Harnesses whose helper chats have the permissions of the chat that asks instead; what `permissionModes` says waits. */
  likeMainChat: HarnessId[];
  /** How many helpers may work at the same time for one chat, and in one project. */
  perChat: number;
  perProject: number;
}

export const MAX_HELPERS_AT_ONCE = 32;

export interface SinkSettings {
  harnesses: {
    defaultHarness: HarnessId | null;
    /** Idle timeout in minutes; 0 means Never. Default: 10. */
    idleMinutes: number;
    /** Hex color per harness (Dark mode base; Light mode auto-darkens for >=4.5:1 contrast). */
    colors: Record<KnownHarnessId, string> & Partial<Record<AcpHarnessId, string>>;
    /** Harnesses added with an ACP start command. Changed only through /api/harnesses/added. */
    added: AddedHarness[];
    asking: AskingSettings;
  };
  /**
   * Settings → Providers (PROVIDERS.md), never with their keys.
   */
  providers: Provider[];
  litellm: LiteLLMSettings;
  chat: {
    /** Chat font size in pt/px, 9–32. Default: 14. */
    textSize: number;
    enterBehavior: EnterBehaviorSetting;
    showContextInComposer: boolean;
    stepsWhileWorking: StepsWhileWorkingSetting;
    stepsAfterTurn: StepsAfterTurnSetting;
    /** Default: 'while_thinking'. */
    thinkingOpen: ThinkingOpenSetting;
    /** A step that failed opens by itself and shows its error (CHAT.md). Default: true. */
    failedStepsOpen: boolean;
    groupByHarness: boolean;
    /** Long lines in code blocks wrap instead of scrolling sideways (CHAT.md). Default: false. */
    codeWrap: boolean;
  };
  notifications: {
    agentFinished: boolean;
    agentFailed: boolean;
    agentNeedsApproval: boolean;
    notifyActiveSession: boolean;
    moduleFailed: boolean;
  };
  modules: ModuleSettings;
  general: {
    /** Resets to false on server restart. */
    detailedLog: boolean;
    /** Asks GitHub for Sink's newest release, and says when there is one. Default: true. */
    newVersions: boolean;
    /** Opens "What's new" by itself, once after each update. Default: true. */
    whatsNew: boolean;
  };
  appearance: {
    theme: ThemeSetting;
    /** The chosen light theme and dark theme, by name; "Default" is the built-in one. */
    lightTheme: string;
    darkTheme: string;
    /** The corner style used when the theme sets none. */
    corners: CornerStyleSetting;
  };
  /** Settings → Keyboard: only the user's changes; every other command keeps its default shortcuts. */
  /** Settings → Server Stats: each server's rows, by its provider id (LOCAL-MODELS.md "Rows"). */
  serverStats: ServerStatsSettings;
  keyboard: {
    shortcuts: ShortcutOverrides;
  };
}

export const DEFAULT_SETTINGS: SinkSettings = {
  harnesses: {
    defaultHarness: null,
    idleMinutes: 10,
    colors: {
      pi: DEFAULT_HARNESS_COLORS.pi.dark,
      codex: DEFAULT_HARNESS_COLORS.codex.dark,
      claude: DEFAULT_HARNESS_COLORS.claude.dark,
      dsh: DEFAULT_HARNESS_COLORS.dsh.dark,
    },
    added: [],
    asking: {
      mayNotAsk: [],
      mayNotBeAsked: [],
      models: {},
      permissionModes: {},
      likeMainChat: [],
      perChat: 4,
      perProject: 8,
    },
  },
  providers: [],
  litellm: {
    defaultCodexModel: '',
    defaultPiModel: '',
    claudeOpusModel: '',
    claudeSonnetModel: '',
    claudeHaikuModel: '',
    claudeHelperModel: '',
  },
  chat: {
    textSize: 14,
    enterBehavior: 'send',
    showContextInComposer: true,
    stepsWhileWorking: 'last_10',
    stepsAfterTurn: 'folded',
    thinkingOpen: 'while_thinking',
    failedStepsOpen: true,
    groupByHarness: false,
    codeWrap: false,
  },
  notifications: {
    agentFinished: false,
    agentFailed: false,
    agentNeedsApproval: false,
    notifyActiveSession: false,
    moduleFailed: true,
  },
  modules: DEFAULT_MODULE_SETTINGS,
  general: {
    detailedLog: false,
    newVersions: true,
    whatsNew: true,
  },
  appearance: {
    theme: 'system',
    lightTheme: 'Default',
    darkTheme: 'Default',
    corners: 'rounded',
  },
  serverStats: { rows: { ...DEFAULT_SERVER_STATS_SETTINGS.rows } },
  keyboard: {
    shortcuts: {},
  },
};
