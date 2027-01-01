import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { removeHandedOffAttachment } from './agents/handoff.js';
import { ProviderStore } from './provider-store.js';
import {
  readProviders,
  checkSavedSettings,
  serverLiteLLM,
  wasServerLiteLLM,
  withRowsOfProviders,
} from './provider-settings.js';
import {
  CLAUDE_MODEL_ROLES,
  CLAUDE_ROLE_SETTINGS,
  type ClaudeModelRole,
  cleanClaudeRoles,
  type Provider,
  cloneProviders,
  cleanServerStatsSettings,
  CODE_EDITOR_FONTS,
  DEFAULT_MODULE_SETTINGS,
  DEFAULT_SETTINGS,
  MODULE_IDS,
  cloneModuleSettings,
  harnessInfo,
  isAcpHarnessId,
  readAddedHarnesses,
  listHarnessIds,
  type AcpHarnessId,
  type AddedHarness,
  type CodeEditorFontSetting,
  unknownCapabilities,
  type Attachment,
  type AttachmentKind,
  type BrowseFolderEntry,
  type BrowseFoldersResponse,
  type HarnessCapabilitiesCache,
  type HarnessId,
  type LayoutState,
  type MentionFileEntry,
  type ModuleId,
  type ModuleSettings,
  type Project,
  type SearchFilesResponse,
  type WorkspaceEntry,
  type Session,
  type SessionDraft,
  type SinkSettings,
  type Turn,
  type UpdateSettingsRequest,
  BUILTIN_THEME_NAME,
  harnessTraits,
  cleanShortcutOverrides,
  parseThemeFile,
  type ShortcutOverrides,
  type SinkTheme,
} from '@sink/shared';
import { isMessageId, trimPhoneMessageIds } from './phone-message-ids.js';
import { redactSecrets, type SinkConfig } from './config.js';
import { codexTitleFromUserText, safeCodexSessionName } from './connectors/codex-mapper.js';
import {
  AttachmentUseUnknown,
  attachmentsNobodyUses,
  attachmentsOlderThan,
  errorCode,
} from './attachment-use.js';
import { writeFileAtomic, writeJsonAtomic } from './fs-utils.js';
import { WorkspaceCallError, isWorkspaceAway } from './workspace/errors.js';
import { unlockSession } from './sessions/locks.js';
import { UserLayouts } from './user-layouts.js';
import { SaveLater } from './save-later.js';
import { KeptProjects } from './kept-projects.js';
import { StoreError } from './store-error.js';
import { workspaceHost } from './workspace/host.js';
import {
  TranscriptFiles,
  dropUnusable,
  isPlainObject,
  isUsableProject,
  isUsableSession,
  readDrafts,
  readJsonKeepingDamaged,
  usableDraft,
} from './data-files.js';
import { removeKey } from './provider-keys.js';
import { providerModelId } from './connectors/harness-providers.js';
import { mergeAsking, settingsPatchProblem, thinkingOpenOf } from './settings-validation.js';

/** How old an attachment that nothing uses must be before Settings → Storage offers to delete it. */
const UNUSED_AFTER_MS = 7 * 24 * 3600_000;

export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024; // 20 MB

const MAX_DIAGNOSTIC_ERRORS = 100;
const IGNORED_SEARCH_DIRS = new Set(['node_modules', '.git']);
const MAX_SEARCH_VISITED = 6000;
const MAX_SEARCH_DEPTH = 10;

export interface DiagnosticErrorEntry {
  timestamp: string;
  source: string;
  message: string;
}

export { StoreError };

export class TranscriptCorruptedError extends StoreError {
  readonly sessionId: string;
  readonly filePath: string;

  constructor(sessionId: string, filePath: string, reason: string) {
    super(
      `Sink can't read this chat from its disk now (${reason}). Nothing of it was changed or deleted.`,
      500,
    );
    this.name = 'TranscriptCorruptedError';
    this.sessionId = sessionId;
    this.filePath = filePath;
  }
}

/** A saved yes/no setting, or its default when the saved value is missing or not a yes/no. */
function boolOr(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function readJsonSafe<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf8');
    if (!raw.trim()) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function emptyDraft(): SessionDraft {
  return {
    text: '',
    attachments: [],
    updatedAt: new Date(0).toISOString(),
  };
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function buildDefaultSettings(): SinkSettings {
  return {
    harnesses: {
      defaultHarness: DEFAULT_SETTINGS.harnesses.defaultHarness,
      idleMinutes: DEFAULT_SETTINGS.harnesses.idleMinutes,
      colors: { ...DEFAULT_SETTINGS.harnesses.colors },
      added: [],
      asking: structuredClone(DEFAULT_SETTINGS.harnesses.asking),
    },
    litellm: {
      defaultCodexModel: '',
      defaultPiModel: '',
      claudeOpusModel: '',
      claudeSonnetModel: '',
      claudeHaikuModel: '',
      claudeHelperModel: '',
    },
    chat: { ...DEFAULT_SETTINGS.chat },
    notifications: { ...DEFAULT_SETTINGS.notifications },
    modules: cloneModuleSettings(DEFAULT_MODULE_SETTINGS),
    general: { ...DEFAULT_SETTINGS.general },
    appearance: { ...DEFAULT_SETTINGS.appearance },
    keyboard: { shortcuts: {} },
    serverStats: cleanServerStatsSettings(undefined),
    providers: [],
  };
}

function mergeModulesWithDefaults(
  raw: Partial<ModuleSettings> | null | undefined,
  defaults: ModuleSettings,
): ModuleSettings {
  const src = raw ?? {};
  const enabled = { ...defaults.enabled };
  if (src.enabled && typeof src.enabled === 'object') {
    for (const id of MODULE_IDS) {
      const val = (src.enabled as Partial<Record<ModuleId, unknown>>)[id];
      if (typeof val === 'boolean') enabled[id] = val;
    }
  }
  const ce: Partial<ModuleSettings['codeEditor']> = src.codeEditor ?? {};
  const font = (CODE_EDITOR_FONTS as readonly string[]).includes(String(ce.font))
    ? (ce.font as CodeEditorFontSetting)
    : defaults.codeEditor.font;
  const ceTextSize =
    typeof ce.textSize === 'number' && Number.isFinite(ce.textSize)
      ? clamp(Math.round(ce.textSize), 9, 32)
      : defaults.codeEditor.textSize;
  const term: Partial<ModuleSettings['terminal']> = src.terminal ?? {};
  const termTextSize =
    typeof term.textSize === 'number' && Number.isFinite(term.textSize)
      ? clamp(Math.round(term.textSize), 9, 32)
      : defaults.terminal.textSize;
  const shellIdleMinutes =
    typeof term.shellIdleMinutes === 'number' && Number.isFinite(term.shellIdleMinutes)
      ? Math.max(0, Math.round(term.shellIdleMinutes))
      : defaults.terminal.shellIdleMinutes;
  const outputLimitLines =
    typeof term.outputLimitLines === 'number' && Number.isFinite(term.outputLimitLines)
      ? clamp(Math.round(term.outputLimitLines), 500, 200000)
      : defaults.terminal.outputLimitLines;
  const prev: Partial<ModuleSettings['preview']> = src.preview ?? {};
  const zoom =
    typeof prev.zoom === 'number' && Number.isFinite(prev.zoom)
      ? clamp(Math.round(prev.zoom), 25, 300)
      : defaults.preview.zoom;
  const runTextSize =
    typeof src.run?.textSize === 'number' && Number.isFinite(src.run.textSize)
      ? clamp(Math.round(src.run.textSize), 9, 32)
      : defaults.run.textSize;
  const testTextSize =
    typeof src.test?.textSize === 'number' && Number.isFinite(src.test.textSize)
      ? clamp(Math.round(src.test.textSize), 9, 32)
      : defaults.test.textSize;

  return {
    enabled,
    codeEditor: {
      font,
      textSize: ceTextSize,
      autoSave: typeof ce.autoSave === 'boolean' ? ce.autoSave : defaults.codeEditor.autoSave,
      reloadChangedFiles:
        typeof ce.reloadChangedFiles === 'boolean'
          ? ce.reloadChangedFiles
          : defaults.codeEditor.reloadChangedFiles,
      lineNumbers:
        typeof ce.lineNumbers === 'boolean' ? ce.lineNumbers : defaults.codeEditor.lineNumbers,
      wordWrap: typeof ce.wordWrap === 'boolean' ? ce.wordWrap : defaults.codeEditor.wordWrap,
      indentGuides:
        typeof ce.indentGuides === 'boolean' ? ce.indentGuides : defaults.codeEditor.indentGuides,
      visibleWhitespace:
        typeof ce.visibleWhitespace === 'boolean'
          ? ce.visibleWhitespace
          : defaults.codeEditor.visibleWhitespace,
    },
    fileExplorer: {
      showHiddenFiles:
        typeof src.fileExplorer?.showHiddenFiles === 'boolean'
          ? src.fileExplorer.showHiddenFiles
          : defaults.fileExplorer.showHiddenFiles,
    },
    git: {
      showWorktrees:
        typeof src.git?.showWorktrees === 'boolean'
          ? src.git.showWorktrees
          : defaults.git.showWorktrees,
      commitMessageSource:
        typeof src.git?.commitMessageSource === 'string' && src.git.commitMessageSource.trim()
          ? src.git.commitMessageSource.trim()
          : defaults.git.commitMessageSource,
    },
    terminal: {
      textSize: termTextSize,
      shellIdleMinutes,
      outputLimitLines,
    },
    preview: {
      autoReload:
        typeof prev.autoReload === 'boolean' ? prev.autoReload : defaults.preview.autoReload,
      zoom,
    },
    run: { textSize: runTextSize },
    test: { textSize: testTextSize },
  };
}

/** The text of a file, or undefined when it isn't text. Browsers report many text files as binary. */
function decodeText(buffer: Buffer): string | undefined {
  if (buffer.includes(0)) return undefined;
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buffer);
  } catch {
    return undefined;
  }
}

function stringOr<T extends string | undefined>(value: unknown, fallback: T): string | T {
  return typeof value === 'string' ? value : fallback;
}

/**
 * The server type each saved provider had for Server Stats before step 12 (oMLX, Strata or Other), by its id: its
 * rows were by type then, and the user's own rows go to each server of that type.
 */
function oldStatsTypes(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of Array.isArray(raw) ? (raw as unknown[]) : []) {
    if (!p || typeof p !== 'object') continue;
    const { id, stats } = p as { id?: unknown; stats?: { serverType?: unknown } };
    if (typeof id === 'string' && stats && typeof stats.serverType === 'string')
      out[id] = stats.serverType;
  }
  return out;
}

/**
 * Claude Code's one role list (M3). A settings file from before it has the roles per provider: they move into the one
 * list once, from the LiteLLM provider (the one most chats use), else from the first provider with roles, each as that
 * provider's model. The roles per provider stay in the file, so an older Sink still reads them.
 */
function claudeRolesOf(
  src: Partial<SinkSettings>,
): Pick<SinkSettings['litellm'], (typeof CLAUDE_ROLE_SETTINGS)[ClaudeModelRole]> {
  const saved = src.litellm as Record<string, unknown> | undefined;
  const out = Object.fromEntries(
    CLAUDE_MODEL_ROLES.map((role) => [CLAUDE_ROLE_SETTINGS[role], '']),
  ) as Record<(typeof CLAUDE_ROLE_SETTINGS)[ClaudeModelRole], string>;
  const hasList = CLAUDE_MODEL_ROLES.some(
    (role) => typeof saved?.[CLAUDE_ROLE_SETTINGS[role]] === 'string',
  );
  if (hasList) {
    for (const role of CLAUDE_MODEL_ROLES) {
      const v = saved?.[CLAUDE_ROLE_SETTINGS[role]];
      out[CLAUDE_ROLE_SETTINGS[role]] = typeof v === 'string' ? v.trim().slice(0, 500) : '';
    }
    return out;
  }
  const providers = Array.isArray(src.providers) ? (src.providers as Provider[]) : [];
  const from =
    providers.find((p) => wasServerLiteLLM(p) && p.claudeRoles) ??
    providers.find((p) => p?.claudeRoles && typeof p.id === 'string');
  const roles = from ? cleanClaudeRoles(from.claudeRoles) : undefined;
  if (!from || !roles) return out;
  for (const role of CLAUDE_MODEL_ROLES) {
    const model = roles[role];
    if (model) out[CLAUDE_ROLE_SETTINGS[role]] = providerModelId(from, model);
  }
  return out;
}

function mergeSettingsWithDefaults(
  raw: Partial<SinkSettings> | null | undefined,
  defaults: SinkSettings,
  serverLiteLLMAddress: string,
): SinkSettings {
  const src = raw ?? {};
  const textSize =
    typeof src.chat?.textSize === 'number' && Number.isFinite(src.chat.textSize)
      ? clamp(Math.round(src.chat.textSize), 9, 32)
      : defaults.chat.textSize;
  const idleMinutes =
    typeof src.harnesses?.idleMinutes === 'number' && Number.isFinite(src.harnesses.idleMinutes)
      ? Math.max(0, Math.round(src.harnesses.idleMinutes))
      : defaults.harnesses.idleMinutes;
  const added = readAddedHarnesses(src.harnesses?.added);

  const merged: SinkSettings = {
    harnesses: {
      defaultHarness:
        src.harnesses?.defaultHarness &&
        listHarnessIds(added).includes(src.harnesses.defaultHarness)
          ? src.harnesses.defaultHarness
          : defaults.harnesses.defaultHarness,
      idleMinutes,
      colors: {
        ...defaults.harnesses.colors,
        ...Object.fromEntries(
          Object.entries(src.harnesses?.colors ?? {}).filter(
            ([id, color]) =>
              (id in defaults.harnesses.colors || isAcpHarnessId(id)) &&
              typeof color === 'string' &&
              color,
          ),
        ),
      },
      added,
      asking: mergeAsking(src.harnesses?.asking, defaults.harnesses.asking),
    },
    litellm: {
      defaultCodexModel: stringOr(
        src.litellm?.defaultCodexModel,
        defaults.litellm.defaultCodexModel,
      ),
      defaultPiModel: stringOr(src.litellm?.defaultPiModel, defaults.litellm.defaultPiModel),
      ...claudeRolesOf(src),
    },
    chat: {
      textSize,
      enterBehavior:
        src.chat?.enterBehavior === 'newline' || src.chat?.enterBehavior === 'send'
          ? src.chat.enterBehavior
          : defaults.chat.enterBehavior,
      showContextInComposer: boolOr(
        src.chat?.showContextInComposer,
        defaults.chat.showContextInComposer,
      ),
      stepsWhileWorking:
        src.chat?.stepsWhileWorking === 'folded' ||
        src.chat?.stepsWhileWorking === 'last_10' ||
        src.chat?.stepsWhileWorking === 'all'
          ? src.chat.stepsWhileWorking
          : defaults.chat.stepsWhileWorking,
      stepsAfterTurn:
        src.chat?.stepsAfterTurn === 'folded' || src.chat?.stepsAfterTurn === 'all'
          ? src.chat.stepsAfterTurn
          : defaults.chat.stepsAfterTurn,
      thinkingOpen: thinkingOpenOf(src.chat?.thinkingOpen, defaults.chat.thinkingOpen),
      failedStepsOpen: boolOr(src.chat?.failedStepsOpen, defaults.chat.failedStepsOpen),
      groupByHarness: boolOr(src.chat?.groupByHarness, defaults.chat.groupByHarness),
      codeWrap: boolOr(src.chat?.codeWrap, defaults.chat.codeWrap),
    },
    notifications: {
      agentFinished: boolOr(src.notifications?.agentFinished, defaults.notifications.agentFinished),
      agentFailed: boolOr(src.notifications?.agentFailed, defaults.notifications.agentFailed),
      agentNeedsApproval: boolOr(
        src.notifications?.agentNeedsApproval,
        defaults.notifications.agentNeedsApproval,
      ),
      notifyActiveSession: boolOr(
        src.notifications?.notifyActiveSession,
        defaults.notifications.notifyActiveSession,
      ),
      moduleFailed: boolOr(src.notifications?.moduleFailed, defaults.notifications.moduleFailed),
    },
    modules: mergeModulesWithDefaults(src.modules, defaults.modules),
    // The Detailed log always resets to false on server load per Step 1 spec
    general: {
      detailedLog: false,
      newVersions: boolOr(src.general?.newVersions, defaults.general.newVersions),
      whatsNew: boolOr(src.general?.whatsNew, defaults.general.whatsNew),
    },
    appearance: {
      theme:
        src.appearance?.theme === 'light' ||
        src.appearance?.theme === 'dark' ||
        src.appearance?.theme === 'system'
          ? src.appearance.theme
          : defaults.appearance.theme,
      lightTheme:
        typeof src.appearance?.lightTheme === 'string' && src.appearance.lightTheme.trim()
          ? src.appearance.lightTheme
          : defaults.appearance.lightTheme,
      darkTheme:
        typeof src.appearance?.darkTheme === 'string' && src.appearance.darkTheme.trim()
          ? src.appearance.darkTheme
          : defaults.appearance.darkTheme,
      corners:
        src.appearance?.corners === 'rounded' ||
        src.appearance?.corners === 'soft' ||
        src.appearance?.corners === 'square'
          ? src.appearance.corners
          : defaults.appearance.corners,
    },
    keyboard: { shortcuts: cleanShortcutOverrides(src.keyboard?.shortcuts) },
    serverStats: cleanServerStatsSettings(src.serverStats, oldStatsTypes(src.providers)),
    providers: [],
  };
  merged.providers = readProviders(src, serverLiteLLMAddress);
  return withRowsOfProviders(merged);
}

/** For a question about a path: `value` when the Workspace refused it, but an error when it couldn't be asked. */
function noAnswer<T>(value: T): (err: unknown) => T {
  return (err) => {
    if (isWorkspaceAway(err)) throw err;
    return value;
  };
}

export class SinkStore {
  private readonly config: SinkConfig;
  private readonly projectsFile: string;
  private readonly sessionsFile: string;
  private readonly deletedPhoneChatsFile: string;
  private deletedPhoneChats: string[] = [];
  private readonly sessionsDir: string;
  private readonly blankDraftsFile: string;
  private readonly attachmentsDir: string;
  private readonly capabilitiesFile: string;
  private readonly settingsFile: string;
  private readonly themesFile: string;
  /** Settings → Providers; keys in their own file (SINK-WEB.md §7: in Sink's data on the server, not the Keychain). */
  readonly providers: ProviderStore;
  /** The themes the user loaded (APP-BASICS.md "Themes"); Sink's own data, never in the settings file. */
  private themes: SinkTheme[] = [];

  private projects: Project[] = [];
  private projectsAsSaved = '[]';
  private sessions = new Map<string, Session>();
  private readonly kept: KeptProjects;
  private blankDrafts: Record<string, SessionDraft> = {};
  private capabilities: Partial<Record<HarnessId, HarnessCapabilitiesCache>>;
  private settings: SinkSettings;
  private readonly recentErrors: DiagnosticErrorEntry[] = [];
  private readonly layouts: UserLayouts;
  private readonly dataWarnings: string[] = [];

  constructor(config: SinkConfig) {
    this.config = config;
    const d = config.dataDir;
    this.projectsFile = path.join(d, 'projects.json');
    this.sessionsFile = path.join(d, 'sessions.json');
    this.deletedPhoneChatsFile = path.join(d, 'deleted-phone-chats.json');
    this.sessionsDir = path.join(d, 'sessions');
    this.blankDraftsFile = path.join(d, 'drafts', 'blank-projects.json');
    this.attachmentsDir = path.join(d, 'attachments');
    this.capabilitiesFile = path.join(d, 'capabilities.json');
    this.layouts = new UserLayouts(path.join(d, 'layouts'), (m) => this.recordError('layout', m));
    this.settingsFile = path.join(d, 'settings.json');
    this.themesFile = path.join(d, 'themes.json');

    fs.mkdirSync(this.sessionsDir, { recursive: true });
    fs.mkdirSync(path.dirname(this.blankDraftsFile), { recursive: true });
    fs.mkdirSync(this.attachmentsDir, { recursive: true });

    const onDamaged = this.reportDataProblem;

    const defaults = buildDefaultSettings();
    const savedSettings = readJsonKeepingDamaged<Partial<SinkSettings> | null>(
      this.settingsFile,
      null,
      isPlainObject,
      onDamaged,
    );
    this.settings = mergeSettingsWithDefaults(savedSettings, defaults, config.litellm.baseUrl);
    const keysFile = path.join(d, 'local-server-keys.json');
    const savedKeys = readJsonKeepingDamaged<Record<string, unknown>>(
      keysFile,
      {},
      isPlainObject,
      onDamaged,
    );
    this.providers = new ProviderStore(
      {
        readProviders: () => this.settings.providers,
        // Sink's copy changes only once the file is written (review A re-check 2, finding 24).
        writeProviders: (providers) => {
          this.changeSettings(withRowsOfProviders({ ...this.settings, providers }));
        },
      },
      keysFile,
      savedKeys,
    );
    // The key first: if Sink stops between the two saves, the next start does both again.
    const first = serverLiteLLM(
      savedSettings,
      this.settings.providers,
      config.litellm,
      readJsonSafe<{ address?: unknown }>(path.join(d, 'litellm-key-address.json'), {}).address,
    );
    if (first && !this.providers.getKey(first.id))
      this.providers.saveFirstKey(first.id, config.litellm.apiKey.trim(), first.address);
    // Damaged providers and sign-ins in addresses are reported; the cleaned settings are saved at once.
    if (checkSavedSettings(savedSettings, this.settings.providers, this.settingsFile, onDamaged))
      this.persistSettings();

    // One odd entry never stops the others from opening (reliability audit, finding 5).
    const savedProjects = readJsonKeepingDamaged<Project[]>(
      this.projectsFile,
      [],
      Array.isArray,
      onDamaged,
    );
    const goodProjects = dropUnusable(this.projectsFile, savedProjects, isUsableProject, onDamaged);
    this.projects = goodProjects ?? savedProjects;
    this.projectsAsSaved = JSON.stringify(this.projects);
    if (goodProjects) this.persistProjects();
    const loadedSessions = readJsonKeepingDamaged<Session[]>(
      this.sessionsFile,
      [],
      Array.isArray,
      onDamaged,
    );
    const goodSessions = dropUnusable(
      this.sessionsFile,
      loadedSessions,
      isUsableSession,
      onDamaged,
    );
    for (const session of goodSessions ?? loadedSessions) {
      // Which harness is connected is asked anew at every start.
      if (session.readOnlyCause === 'harness') unlockSession(session);
      this.sessions.set(session.id, this.normalizeSession(session));
    }
    if (goodSessions) this.persistSessions();
    this.deletedPhoneChats = readJsonKeepingDamaged<string[]>(
      this.deletedPhoneChatsFile,
      [],
      Array.isArray,
      onDamaged,
    );
    // Left by a Sink from before 2026-12-24.
    if (this.freeHelpers().length + this.regroupVersions()) this.persistSessions();
    this.kept = new KeptProjects(d, onDamaged);
    this.blankDrafts = readDrafts(this.blankDraftsFile, onDamaged);
    if (this.kept.settle(this.projects, this.sessions, this.blankDrafts)) this.saveMoveNowOrLater();

    const savedCaps = readJsonSafe<Partial<Record<HarnessId, HarnessCapabilitiesCache>>>(
      this.capabilitiesFile,
      {},
    );
    this.capabilities = {};
    for (const id of listHarnessIds(this.settings.harnesses.added)) {
      this.capabilities[id] = {
        ...unknownCapabilities(id),
        ...(savedCaps[id] ?? {}),
        harnessId: id,
      };
    }

    const savedThemes = readJsonKeepingDamaged<unknown[]>(
      this.themesFile,
      [],
      Array.isArray,
      onDamaged,
    );
    for (const raw of savedThemes) {
      const parsed = parseThemeFile(JSON.stringify(raw));
      if ('theme' in parsed) this.themes.push(parsed.theme);
    }

    this.recoverInterruptedTurns();
  }

  // --------------------------------------------------------------------------
  // Loaded themes (APP-BASICS.md "Themes")
  // --------------------------------------------------------------------------

  listThemes(): SinkTheme[] {
    return this.themes.map((t) => ({ ...t, colors: { ...t.colors } }));
  }

  /** Adds a loaded theme. A theme with the same name as an earlier loaded theme replaces it. */
  saveTheme(theme: SinkTheme): {
    themes: SinkTheme[];
    replaced: boolean;
    settings: SinkSettings | null;
  } {
    const at = this.themes.findIndex((t) => t.name.toLowerCase() === theme.name.toLowerCase());
    const replaced = at >= 0;
    const earlier = replaced ? this.themes[at] : null;
    const themes = replaced
      ? this.themes.map((t, i) => (i === at ? theme : t))
      : [...this.themes, theme];
    writeJsonAtomic(this.themesFile, themes);
    this.themes = themes;
    // A replaced theme that was chosen as the other kind can't stay chosen there.
    let settings: SinkSettings | null = null;
    if (earlier && earlier.kind !== theme.kind) {
      const key = earlier.kind === 'light' ? 'lightTheme' : 'darkTheme';
      if (this.settings.appearance[key].toLowerCase() === earlier.name.toLowerCase()) {
        settings = this.updateSettings({ appearance: { [key]: BUILTIN_THEME_NAME } });
      }
    }
    return { themes: this.listThemes(), replaced, settings };
  }

  /** Removes a loaded theme. A removed theme that was chosen is replaced by the built-in theme of its kind. */
  removeTheme(name: string): { themes: SinkTheme[]; settings: SinkSettings | null } {
    const theme = this.themes.find((t) => t.name.toLowerCase() === name.toLowerCase());
    if (!theme) throw new StoreError('That theme is not loaded.', 404);
    const themes = this.themes.filter((t) => t !== theme);
    writeJsonAtomic(this.themesFile, themes);
    this.themes = themes;
    const key = theme.kind === 'light' ? 'lightTheme' : 'darkTheme';
    let settings: SinkSettings | null = null;
    if (this.settings.appearance[key].toLowerCase() === theme.name.toLowerCase()) {
      settings = this.updateSettings({ appearance: { [key]: BUILTIN_THEME_NAME } });
    }
    return { themes: this.listThemes(), settings };
  }

  private normalizeSession(session: Session): Session {
    const normalized: Session = {
      ...session,
      pinned: Boolean(session.pinned),
      approvalMode: session.approvalMode === 'auto' ? 'auto' : 'ask',
      permissionModes: session.permissionModes ? { ...session.permissionModes } : undefined,
      readOnly: Boolean(session.readOnly),
      signs: {
        approval: Boolean(session.signs?.approval),
        approvalCount: session.signs?.approvalCount ?? 0,
        working: Boolean(session.signs?.working),
        agentsWorking: Boolean(session.signs?.agentsWorking),
        workingOutside: Boolean(session.signs?.workingOutside),
        failed: Boolean(session.signs?.failed),
        newMessages: Boolean(session.signs?.newMessages),
        readOnly: Boolean(session.signs?.readOnly || session.readOnly),
      },
      queuedMessages: Array.isArray(session.queuedMessages) ? session.queuedMessages : [],
      draft: usableDraft(session.draft) ?? emptyDraft(),
    };
    trimPhoneMessageIds(normalized);
    // Sink before 2026-12-07 saved turn TOTALS as the context size (e.g. 1.4M of 256k): such a count is dropped until
    // the next turn. A newer one past the window is real, the chat is over-full, and shows as 100%.
    const cu = normalized.contextUsage;
    const turnTotal = cu && cu.usedTokens > cu.maxTokens && !(cu.updatedAt >= '2026-12-07');
    if (cu && (!(cu.maxTokens > 0) || turnTotal)) {
      normalized.contextUsage = null;
    }
    return normalized;
  }

  private recoverInterruptedTurns(): void {
    const now = new Date().toISOString();
    let sessionsDirty = false;

    for (const session of this.sessions.values()) {
      // A damaged transcript stays untouched on disk and never stops Sink from starting.
      let turns: Turn[];
      try {
        turns = this.getSessionTurns(session.id);
      } catch {
        turns = [];
      }
      if (
        harnessTraits(session.harnessId).titleIsSafeName &&
        !safeCodexSessionName(session.title)
      ) {
        session.title =
          turns.map((turn) => codexTitleFromUserText(turn.userMessage.text)).find(Boolean) ||
          'Codex session';
        sessionsDirty = true;
      }
      let turnsDirty = false;
      let hadInterruptedTurn = false;

      for (const turn of turns) {
        // No harness program outlives Sink, and its subagents don't either.
        if (turn.agents?.length) {
          turn.agents = [];
          turnsDirty = true;
        }
        const waited = turn.waitsForAgents && turn.status === 'completed';
        if (turn.waitsForAgents) {
          turn.waitsForAgents = undefined;
          turnsDirty = true;
        }
        if (waited) {
          // What it said stays, but it isn't the whole answer. It keeps the time its reply ended.
          turn.status = 'interrupted';
          turn.interruptedByServerRestart = true;
          hadInterruptedTurn = true;
        }
        if (turn.status === 'starting' || turn.status === 'running') {
          turn.status = 'interrupted';
          turn.interruptedByServerRestart = true;
          turn.completedAt = now;
          turn.durationMs = Math.max(0, Date.now() - Date.parse(turn.startedAt));
          turn.coldStartNotice = null;
          for (const item of turn.workItems) {
            if (item.type === 'thinking' && item.streaming) {
              item.streaming = false;
              item.completedAt = now;
            } else if (item.type === 'step' && item.step.status === 'running') {
              item.step.status = 'cancelled';
              item.step.completedAt = now;
            }
          }
          turnsDirty = true;
          hadInterruptedTurn = true;
        }
      }

      if (turnsDirty) {
        this.saveSessionTurns(session.id, turns);
      }

      if (
        hadInterruptedTurn ||
        session.activeTurnId ||
        session.signs.working ||
        session.signs.agentsWorking ||
        session.signs.approval ||
        session.signs.approvalCount > 0
      ) {
        session.activeTurnId = null;
        session.signs.working = false;
        session.signs.agentsWorking = false;
        session.signs.approval = false;
        session.signs.approvalCount = 0;
        if (hadInterruptedTurn) {
          session.signs.failed = true;
          session.signs.newMessages = false;
        }
        sessionsDirty = true;
      }
    }

    if (sessionsDirty) {
      this.persistSessions();
    }
  }

  // The project folders are in the Workspace: Sink asks the workspace service where they lead and what they are.

  private async projectsRootReal(): Promise<string> {
    const resolved = path.resolve(this.config.projectsDir);
    const [real] = await (
      await workspaceHost()
    ).client
      .realpaths([resolved])
      .catch(noAnswer([null]));
    return real ?? resolved;
  }

  /**
   * Resolves a user-supplied path strictly within `SINK_PROJECTS_DIR`, links resolved by the Workspace (for the part
   * that exists): no `..` way out, no link that leads out.
   */
  async resolveInsideProjectsDir(inputPath?: string | null): Promise<string> {
    const rootReal = await this.projectsRootReal();
    const raw = (inputPath ?? '').trim();

    if (raw.includes('\0')) {
      throw new StoreError('Invalid path', 400);
    }

    if (!raw || raw === '.' || raw === '/') {
      return rootReal;
    }

    const candidate = path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(rootReal, raw);
    const inside = (p: string) => p === rootReal || p.startsWith(rootReal + path.sep);
    if (!inside(candidate)) {
      throw new StoreError('Path must be inside the projects directory', 403);
    }
    const [real] = await (
      await workspaceHost()
    ).client
      .realpaths([candidate])
      .catch(noAnswer([null]));
    if (!real || !inside(real)) {
      throw new StoreError('Symlink escapes the projects directory', 403);
    }
    return real;
  }

  /** What a resolved path is in the Workspace, links not followed (the path is already resolved). */
  private async kindOf(resolved: string): Promise<string | null> {
    try {
      return (await (await workspaceHost()).client.stat(resolved)).type;
    } catch (err) {
      return noAnswer(null)(err);
    }
  }

  /**
   * The project folder is there, is a folder, and leads only inside `SINK_PROJECTS_DIR` (SINK-66). Null: the Workspace
   * couldn't be asked.
   */
  private async projectFolderValid(projectPath: string): Promise<boolean | null> {
    try {
      return (await this.kindOf(await this.resolveInsideProjectsDir(projectPath))) === 'directory';
    } catch (err) {
      return isWorkspaceAway(err) ? null : false;
    }
  }

  /**
   * Looks at the project folders again (they can go or come back while Sink runs) and keeps the result for
   * `listProjects` and `getProject`, which answer from it. Asked before the projects are shown and before work starts.
   * While the Workspace is away (it restarts, or doesn't answer) nothing is known, so what was known stays.
   */
  async refreshProjectFolders(projectIds?: readonly string[]): Promise<void> {
    const projects = this.projects.filter((p) => !projectIds || projectIds.includes(p.id));
    const valid = await Promise.all(projects.map((p) => this.projectFolderValid(p.path)));
    let changed = false;
    projects.forEach((p, i) => {
      if (valid[i] !== null && p.missing !== !valid[i]) {
        p.missing = !valid[i];
        changed = true;
      }
    });
    if (changed) this.persistProjects();
  }

  /**
   * Re-validates a stored project directory before harness dispatch or file access (SINK-66).
   * Throws StoreError (403 on root escape, 400 if missing/not a directory).
   */
  async assertValidProjectPath(projectPath: string): Promise<string> {
    const resolved = await this.resolveInsideProjectsDir(projectPath);
    if ((await this.kindOf(resolved)) !== 'directory') {
      throw new StoreError('Project folder is missing on disk', 400);
    }
    return resolved;
  }

  // --------------------------------------------------------------------------
  // Projects
  // --------------------------------------------------------------------------

  /** Saves the projects. A save that fails takes the change back, so it isn't saved later without anyone asking. */
  private persistProjects(): void {
    try {
      writeJsonAtomic(this.projectsFile, this.projects);
      this.projectsAsSaved = JSON.stringify(this.projects);
    } catch (err) {
      this.projects = JSON.parse(this.projectsAsSaved) as Project[];
      throw err;
    }
  }

  /** The projects, with `missing` as last looked at (`refreshProjectFolders`). */
  listProjects(): Project[] {
    this.projects.sort((a, b) => a.order - b.order);
    return this.projects.map((p) => ({ ...p }));
  }

  /** A project, with `missing` as last looked at (`refreshProjectFolders`). */
  getProject(projectId: string): Project | null {
    const project = this.projects.find((p) => p.id === projectId);
    return project ? { ...project } : null;
  }

  /** PROJECTS-SESSIONS.md: Change Icon. null takes the icon away, so the first letter shows again. */
  setProjectIcon(projectId: string, icon: string | null): Project {
    if (icon !== null && !isProjectIconData(icon)) {
      throw new StoreError('The icon must be a PNG image of at most 64 KB.', 400);
    }
    const index = this.projects.findIndex((project) => project.id === projectId);
    if (index < 0) throw new StoreError('Project not found', 404);
    const previous = this.projects[index];
    const next = { ...previous };
    if (icon) next.icon = icon;
    else delete next.icon;
    this.projects[index] = next;
    try {
      this.persistProjects();
    } catch (error) {
      this.projects[index] = previous;
      throw error;
    }
    return { ...next };
  }

  setProjectDshOpened(projectId: string, opened: boolean): Project {
    const index = this.projects.findIndex((project) => project.id === projectId);
    if (index < 0) throw new StoreError('Project not found', 404);
    const previous = this.projects[index];
    if (Boolean(previous.dshOpened) === opened) return { ...previous };
    const next = { ...previous };
    if (opened) next.dshOpened = true;
    else delete next.dshOpened;
    this.projects[index] = next;
    try {
      this.persistProjects();
    } catch (error) {
      this.projects[index] = previous;
      throw error;
    }
    return { ...next };
  }

  async createNewProject(name: string, parentPath?: string): Promise<Project> {
    const trimmed = name.trim();
    if (!trimmed) {
      throw new StoreError('Project name is required', 400);
    }
    if (
      trimmed === '.' ||
      trimmed === '..' ||
      trimmed.includes('/') ||
      trimmed.includes('\\') ||
      trimmed.includes('\0')
    ) {
      throw new StoreError('Project name cannot contain path separators', 400);
    }

    const parentDir = await this.resolveInsideProjectsDir(parentPath);
    if ((await this.kindOf(parentDir)) !== 'directory') {
      throw new StoreError('Parent folder does not exist', 404);
    }

    const targetPath = await this.resolveInsideProjectsDir(path.join(parentDir, trimmed));
    if ((await this.kindOf(targetPath)) !== null) {
      throw new StoreError(`A folder named "${trimmed}" already exists here`, 409);
    }

    const { client } = await workspaceHost();
    try {
      await client.mkdir({ path: targetPath, within: parentDir });
    } catch (err) {
      if (err instanceof WorkspaceCallError && err.kind === 'already_exists')
        throw new StoreError(`A folder named "${trimmed}" already exists here`, 409);
      throw new StoreError(`Could not make the folder: ${(err as Error).message}`, 500);
    }
    const [real] = await client.realpaths([targetPath]);

    const now = new Date().toISOString();
    for (const existing of this.projects) {
      existing.order += 1;
    }

    const project: Project = {
      id: crypto.randomUUID(),
      name: trimmed,
      path: real ?? targetPath,
      order: 0,
      missing: false,
      createdAt: now,
      updatedAt: now,
    };

    this.projects.unshift(project);
    this.persistProjects();
    return { ...project };
  }

  async openExistingProject(
    folderPath: string,
  ): Promise<{ project: Project; alreadyExisted: boolean }> {
    const resolved = await this.resolveInsideProjectsDir(folderPath);
    const kind = await this.kindOf(resolved);
    if (kind === null) {
      throw new StoreError('Folder does not exist', 404);
    }
    if (kind !== 'directory') {
      throw new StoreError('Selected path is not a folder', 400);
    }

    const existing = this.projects.find((p) => p.path === resolved);
    if (existing) {
      existing.missing = false;
      existing.updatedAt = new Date().toISOString();
      this.persistProjects();
      return { project: { ...existing }, alreadyExisted: true };
    }

    if (resolved === (await this.projectsRootReal())) {
      throw new StoreError(
        'This folder holds all projects, so it can’t be a project itself. Pick a folder inside it.',
        400,
      );
    }

    const now = new Date().toISOString();
    const project: Project = {
      id: crypto.randomUUID(),
      name: path.basename(resolved),
      path: resolved,
      order: 0,
      missing: false,
      createdAt: now,
      updatedAt: now,
    };

    // The chats and the draft kept for this folder come back: saved here first, then the project, and only then are
    // they forgotten as kept (KeptProjects says why).
    const chats = this.kept.sessionsOf(resolved);
    const draft = this.kept.draftOf(resolved);
    for (const s of chats)
      this.sessions.set(s.id, this.normalizeSession({ ...s, projectId: project.id }));
    if (draft) this.blankDrafts[project.id] = draft;
    try {
      if (chats.length > 0) this.persistSessions();
      if (draft) this.persistBlankDrafts();
      for (const p of this.projects) p.order += 1;
      this.projects.unshift(project);
      this.persistProjects();
    } catch (err) {
      for (const s of chats) this.sessions.delete(s.id);
      delete this.blankDrafts[project.id];
      if (chats.length > 0 || draft) this.saveMoveNowOrLater();
      throw err;
    }
    if (chats.length > 0 || draft) {
      this.kept.forget(resolved);
      this.saveMoveNowOrLater();
    }

    return { project: { ...project }, alreadyExisted: false };
  }

  reorderProjects(projectIds: string[]): Project[] {
    const orderMap = new Map<string, number>();
    projectIds.forEach((id, idx) => orderMap.set(id, idx));

    let nextOrder = projectIds.length;
    for (const project of this.projects) {
      const assigned = orderMap.get(project.id);
      if (assigned !== undefined) {
        project.order = assigned;
      } else {
        project.order = nextOrder++;
      }
    }

    this.projects.sort((a, b) => a.order - b.order);
    this.projects.forEach((p, idx) => {
      p.order = idx;
    });
    this.persistProjects();
    return this.listProjects();
  }

  removeProject(projectId: string, deleteSinkData: boolean): Project[] {
    const idx = this.projects.findIndex((p) => p.id === projectId);
    if (idx === -1) {
      throw new StoreError('Project not found', 404);
    }

    const removed = this.projects[idx];
    const projectSessions = [...this.sessions.values()].filter((s) => s.projectId === projectId);
    const takeOffTheList = () => {
      this.projects.splice(idx, 1);
      this.projects.forEach((p, i) => {
        p.order = i;
      });
      this.persistProjects();
    };

    if (deleteSinkData) {
      // SINK-49: Collect all attachment IDs owned by deleted sessions/drafts/archives before removal
      const candidateAttachmentIds = new Set<string>();
      for (const session of projectSessions) {
        this.collectSessionAttachmentIds(session, candidateAttachmentIds);
      }
      const blankDraft = this.blankDrafts[projectId];
      if (blankDraft) {
        for (const att of blankDraft.attachments ?? []) {
          if (att?.id) candidateAttachmentIds.add(att.id);
        }
      }
      const kept = this.kept.sessionsOf(removed.path);
      for (const att of this.kept.draftOf(removed.path)?.attachments ?? []) {
        if (att?.id) candidateAttachmentIds.add(att.id);
      }
      for (const s of kept) this.collectSessionAttachmentIds(s, candidateAttachmentIds);

      // The project last: when something can't be deleted, it stays in the list and removing it can be tried again.
      for (const s of [...projectSessions, ...kept]) this.deleteSessionTurnsFile(s.id);
      for (const session of projectSessions) this.sessions.delete(session.id);
      delete this.blankDrafts[projectId];
      this.kept.forget(removed.path);
      this.saveDeleted();
      takeOffTheList();
      this.cleanupUnreferencedAttachments(candidateAttachmentIds);
      return this.listProjects();
    }

    // Kept first, then the project off the list, and only then forgotten here (KeptProjects says why).
    const draft = this.blankDrafts[projectId];
    const undo = this.kept.keep(
      removed.path,
      projectSessions,
      draft && (draft.text || draft.attachments.length > 0) ? draft : null,
    );
    try {
      takeOffTheList();
    } catch (err) {
      undo();
      throw err;
    }
    for (const session of projectSessions) this.sessions.delete(session.id);
    delete this.blankDrafts[projectId];
    this.saveMoveNowOrLater();
    return this.listProjects();
  }

  /** Saves all lists a project's chats and draft can move between. What was moved to comes before what was moved from. */
  private saveMove(): void {
    this.persistSessions();
    this.persistBlankDrafts();
    this.kept.save();
  }

  /** The chats' own files are gone, so they can't come back: says it when this fails, and still tries again. */
  private saveDeleted(): void {
    try {
      this.saveMove();
    } catch (err) {
      this.saveMoveNowOrLater();
      throw err;
    }
  }

  /** For a move that is done already: a save that fails is tried again, and the next start would settle it too. */
  private saveMoveNowOrLater(): void {
    try {
      this.saveMove();
      this.later.forget('move');
    } catch {
      this.later.add('move', () => this.saveMove());
    }
  }

  async browseFolders(subPath?: string): Promise<BrowseFoldersResponse> {
    const rootPath = await this.projectsRootReal();
    const currentPath = await this.resolveInsideProjectsDir(subPath);
    const { client } = await workspaceHost();
    let listed: WorkspaceEntry[];
    try {
      listed = (await client.list(currentPath, { within: rootPath })).entries;
    } catch {
      throw new StoreError('Folder not found', 404);
    }

    const linkedPaths = new Set(this.projects.map((p) => p.path));
    // Folders, and links to folders that stay inside the projects folder (the Workspace says where they lead).
    const folders = listed.filter((e) => e.type === 'directory');
    const links = folders.filter((e) => e.symlink);
    const linkReals = await client
      .realpaths(links.map((e) => path.join(currentPath, e.name)))
      .catch(() => links.map(() => null));
    const linkReal = new Map(links.map((e, i) => [e.name, linkReals[i]]));
    const entries: BrowseFolderEntry[] = [];
    for (const e of folders) {
      let full = path.join(currentPath, e.name);
      if (e.symlink) {
        const real = linkReal.get(e.name);
        if (!real || (real !== rootPath && !real.startsWith(rootPath + path.sep))) continue;
        full = real;
      }
      entries.push({ name: e.name, path: full, alreadyLinked: linkedPaths.has(full) });
    }

    entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));

    const parentPath = currentPath === rootPath ? null : path.dirname(currentPath);

    return {
      rootPath,
      currentPath,
      parentPath,
      entries,
    };
  }

  /** The @ file search of the Composer: names in the project folder, listed by the Workspace. */
  async searchProjectFiles(
    projectId: string,
    query: string,
    limit = 50,
  ): Promise<SearchFilesResponse> {
    const project = this.getProject(projectId);
    if (!project) {
      throw new StoreError('Project not found', 404);
    }
    let root: string;
    try {
      root = await this.assertValidProjectPath(project.path);
    } catch {
      return { query, entries: [] };
    }
    const { client } = await workspaceHost();

    const q = query.trim().toLowerCase();
    const matches: Array<{ entry: MentionFileEntry; score: number }> = [];
    let visited = 0;

    const walk = async (dir: string, relDir: string, depth: number): Promise<void> => {
      if (depth > MAX_SEARCH_DEPTH || visited >= MAX_SEARCH_VISITED) return;
      let dirents: WorkspaceEntry[];
      try {
        dirents = (await client.list(dir, { within: root })).entries;
      } catch {
        return;
      }

      for (const dirent of dirents) {
        if (visited >= MAX_SEARCH_VISITED) return;
        const name = dirent.name;
        if (IGNORED_SEARCH_DIRS.has(name)) continue;
        visited++;

        // Links aren't followed into, as before (a linked folder counts as a name only).
        const isDirectory = dirent.type === 'directory' && !dirent.symlink;
        const relativePath = relDir ? `${relDir}/${name}` : name;
        const nameLower = name.toLowerCase();
        const relLower = relativePath.toLowerCase();

        let score = 0;
        if (!q) {
          score = depth === 0 ? 3 : 1;
        } else if (nameLower === q || relLower === q) {
          score = 100;
        } else if (nameLower.startsWith(q)) {
          score = 80;
        } else if (relLower.startsWith(q)) {
          score = 60;
        } else if (nameLower.includes(q)) {
          score = 40;
        } else if (relLower.includes(q)) {
          score = 20;
        }

        if (score > 0) {
          matches.push({
            score,
            entry: {
              name,
              relativePath,
              directory: relDir,
              isDirectory,
            },
          });
        }

        if (isDirectory) {
          await walk(path.join(dir, name), relativePath, depth + 1);
        }
      }
    };

    await walk(root, '', 0);

    matches.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (a.entry.relativePath.length !== b.entry.relativePath.length) {
        return a.entry.relativePath.length - b.entry.relativePath.length;
      }
      return a.entry.relativePath.localeCompare(b.entry.relativePath);
    });

    return {
      query,
      entries: matches.slice(0, limit).map((m) => m.entry),
    };
  }

  // --------------------------------------------------------------------------
  // Sessions & Sink Session Copies
  // --------------------------------------------------------------------------

  private persistSessions(): void {
    const list = Array.from(this.sessions.values());
    writeJsonAtomic(this.sessionsFile, list);
  }

  private sessionTurnsFile(sessionId: string): string {
    const safe = sessionId.replace(/[^a-zA-Z0-9_-]/g, '_');
    return path.join(this.sessionsDir, `${safe}.json`);
  }

  /** Throws when a file stays (one that is gone already is fine), so nobody is told it is deleted. */
  private deleteSessionTurnsFile(sessionId: string): void {
    try {
      this.deleteBranchRecords(sessionId);
      fs.rmSync(this.sessionTurnsFile(sessionId), { force: true });
      this.transcripts.copyDeleted(sessionId);
    } catch (err) {
      const why = errorCode(err);
      this.recordError('store', `The files of a chat could not be deleted: ${why}`);
      throw new StoreError(`Sink could not delete the files of this chat (${why}).`, 500);
    }
  }

  listSessions(projectId?: string): Session[] {
    let list = Array.from(this.sessions.values()).filter((session) => !session.hiddenSubagent);
    if (projectId) {
      list = list.filter((s) => s.projectId === projectId);
    }
    list.sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return Date.parse(b.lastActivityAt) - Date.parse(a.lastActivityAt);
    });
    return list.map((s) => ({
      ...s,
      permissionModes: s.permissionModes ? { ...s.permissionModes } : undefined,
      signs: { ...s.signs },
      queuedMessages: s.queuedMessages.map((q) => ({ ...q })),
      draft: { ...s.draft, attachments: [...s.draft.attachments] },
    }));
  }

  getSession(sessionId: string): Session | null {
    const session = this.sessions.get(sessionId);
    if (!session) return null;
    return {
      ...session,
      permissionModes: session.permissionModes ? { ...session.permissionModes } : undefined,
      signs: { ...session.signs },
      queuedMessages: session.queuedMessages.map((q) => ({ ...q })),
      draft: { ...session.draft, attachments: [...session.draft.attachments] },
    };
  }

  findSessionByExternalId(
    projectId: string,
    harnessId: HarnessId,
    externalSessionId: string,
  ): Session | null {
    for (const s of this.sessions.values()) {
      if (
        s.projectId === projectId &&
        s.harnessId === harnessId &&
        s.externalSessionId === externalSessionId
      ) {
        return this.getSession(s.id);
      }
    }
    return null;
  }

  upsertSession(session: Session): Session {
    const normalized = this.normalizeSession(session);
    normalized.rev = this.nextSessionRev(normalized.id);
    this.sessions.set(normalized.id, normalized);
    this.persistSessionsNowOrLater();
    return this.getSession(normalized.id)!;
  }

  /** What is true of the chats is true whether or not the disk takes it now. */
  private persistSessionsNowOrLater(): void {
    try {
      this.persistSessions();
    } catch (err) {
      if (this.later.has('sessions')) return;
      this.later.add('sessions', () => this.persistSessions());
      this.recordError('store', `The list of chats can't be saved now: ${errorCode(err)}`);
    }
  }

  /**
   * Saves what the owner changed on a chat (its name, its model, a queued message). Refused means not done: a save that
   * fails takes the change back, so it isn't saved later without anyone asking. What Sink itself knows of a running
   * chat goes through upsertSession, which keeps it: the chat's real state doesn't depend on the disk.
   */
  saveSessionEdit(session: Session): Session {
    const before = this.sessions.get(session.id);
    const next = this.normalizeSession(session);
    next.rev = this.nextSessionRev(next.id);
    this.sessions.set(next.id, next);
    try {
      this.persistSessions();
      return this.getSession(next.id)!;
    } catch (err) {
      if (before) this.sessions.set(session.id, before);
      else this.sessions.delete(session.id);
      throw err;
    }
  }

  /** Grows with every stored change, so a browser can tell an older snapshot from a newer one. */
  private nextSessionRev(sessionId: string): number {
    return (this.sessions.get(sessionId)?.rev ?? 0) + 1;
  }

  private collectSessionAttachmentIds(session: Session, out: Set<string>): void {
    for (const att of session.draft?.attachments ?? []) {
      if (att?.id) out.add(att.id);
    }
    for (const q of session.queuedMessages ?? []) {
      for (const att of q.attachments ?? []) {
        if (att?.id) out.add(att.id);
      }
    }
    for (const id of this.sessionCopyAttachmentIds(session.id)) out.add(id);
  }

  /** Everything in memory that can name an attachment, also what could not be saved yet. */
  private attachmentUsers(): unknown {
    return [[...this.sessions.values()], this.blankDrafts, this.kept.everything()];
  }

  /** Deletes those of the attachments that nothing uses any more. Returns how many could not be deleted. */
  private cleanupUnreferencedAttachments(candidateIds: Set<string>): number {
    if (candidateIds.size === 0) return 0;
    const ids = [...candidateIds].filter((id) => /^[a-zA-Z0-9_-]+$/.test(id));
    let unused: string[];
    try {
      unused = attachmentsNobodyUses(this.config.dataDir, ids, this.attachmentUsers());
    } catch (err) {
      if (!(err instanceof AttachmentUseUnknown)) throw err;
      // They stay, and Settings → Storage offers them once everything can be read again.
      this.recordError('attachments', `${err.message}, so no attachment was deleted.`);
      return ids.length;
    }
    let failed = 0;
    for (const id of unused) {
      try {
        for (const filePath of [this.attachmentBinPath(id), this.attachmentMetaPath(id)])
          fs.rmSync(filePath, { force: true });
        void removeHandedOffAttachment(this.config.dataDir, id);
      } catch (err) {
        failed += 1;
        this.recordError('attachments', `An attachment could not be deleted: ${errorCode(err)}`);
      }
    }
    return failed;
  }

  /** Forgets a session whose first message could not be sent. Its attachments stay with the draft. */
  discardUnsentSession(sessionId: string, keepMessage = false): void {
    this.sessions.delete(sessionId);
    this.persistSessionsNowOrLater();
    if (keepMessage) return;
    try {
      this.deleteSessionTurnsFile(sessionId);
    } catch {
      // Noted already. What matters to the caller is why the message was not sent.
    }
  }

  /** Whether the owner deleted the chat that began with this message of a phone: a late retry must not bring it back. */
  wasDeletedPhoneChat(id: string): boolean {
    return this.deletedPhoneChats.includes(id);
  }

  /** Deletes the chat. Returns the helper chats it had asked: they are chats like any other now. */
  deleteSession(sessionId: string): Session[] {
    const existing = this.sessions.get(sessionId);
    if (!existing) return [];
    // SINK-49: Collect attachment IDs before removing session & turns file, then delete unreferenced files.
    const candidateAttachmentIds = new Set<string>();
    this.collectSessionAttachmentIds(existing, candidateAttachmentIds);

    // The id only, and before the chat goes: Sink can end in between. A retry comes soon, so the last ones will do.
    if (isMessageId(existing.id)) {
      this.deletedPhoneChats = [...this.deletedPhoneChats, existing.id].slice(-2000);
      writeJsonAtomic(this.deletedPhoneChatsFile, this.deletedPhoneChats);
    }
    // Its files first: when they can't be deleted, the chat stays in the list, and deleting it can be tried again.
    this.deleteSessionTurnsFile(sessionId);
    this.sessions.delete(sessionId);
    const freed = this.freeHelpers();
    this.regroupVersions();
    this.persistSessions();
    this.cleanupUnreferencedAttachments(candidateAttachmentIds);
    return freed;
  }

  /** A helper chat whose asking chat is gone is nobody's helper any more. */
  private freeHelpers(): Session[] {
    const freed: Session[] = [];
    for (const session of this.sessions.values()) {
      if (!session.helperOf || this.sessions.has(session.helperOf.sessionId)) continue;
      session.helperOf = null;
      session.rev = this.nextSessionRev(session.id);
      freed.push(this.getSession(session.id)!);
    }
    return freed;
  }

  /** The newest version of a chat is gone and older ones stay (one couldn't be deleted): still one chat in the list. */
  private regroupVersions(): number {
    const left = [...this.sessions.values()]
      .filter((s) => s.olderVersionOf && !this.sessions.has(s.olderVersionOf))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const newest = new Map<string, string>();
    for (const session of left) {
      const gone = session.olderVersionOf!;
      session.olderVersionOf = newest.get(gone) ?? null;
      if (!newest.has(gone)) newest.set(gone, session.id);
      session.rev = this.nextSessionRev(session.id);
    }
    return left.length;
  }

  private readonly transcripts = new TranscriptFiles(this);
  readonly later = new SaveLater();

  /** The turns of a chat as they are now: also what could not be saved yet. */
  getSessionTurns(sessionId: string): Turn[] {
    return this.transcripts.withAhead(this.readSavedTurns(sessionId));
  }

  readSavedTurns(sessionId: string): Turn[] {
    const file = this.sessionTurnsFile(sessionId);
    try {
      return this.transcripts.read(file, () => {
        const warning = `Recovered the last complete save for session ${sessionId}. An incomplete update was kept separately.`;
        this.dataWarnings.push(warning);
        this.recordError('store:transcript', warning);
      });
    } catch (err) {
      const reason = err instanceof SyntaxError ? 'Invalid JSON' : errorCode(err);
      this.recordError('store:transcript', `Failed reading transcript ${sessionId}: ${reason}`);
      throw new TranscriptCorruptedError(sessionId, file, reason);
    }
  }

  /** A turn that could not be saved yet, as it is now. */
  unsavedTurn(turnId: string): Turn | undefined {
    return this.transcripts.aheadTurn(turnId);
  }

  currentTurn(turn: Turn): Turn | undefined {
    return this.transcripts.current(turn);
  }

  saveLiveTurn(turn: Turn): void {
    this.transcripts.save(turn);
    this.transcripts.caughtUp(turn.id);
    this.later.forget(`turn:${turn.id}`);
  }

  /** The turn could not be saved: it stays here, is shown as it is, and is saved as soon as that works. */
  saveTurnLater(turn: Turn, saved: () => void): void {
    this.transcripts.putAhead(turn.id, turn);
    const key = `turn:${turn.id}`;
    const save = () => {
      // Only when Sink deleted its chat is there nothing to save (`copyDeleted`), never because the file isn't found.
      if (this.transcripts.aheadTurn(turn.id)) this.transcripts.save(turn);
      this.transcripts.caughtUp(turn.id);
    };
    this.later.add(key, save, saved);
  }

  /** Takes back a turn whose chat could not be saved with it, so it never started: nobody sees it, now or later. */
  takeBackTurn({ id, sessionId }: Turn): void {
    this.transcripts.putAhead(id, null);
    const save = () => {
      const saved = this.readSavedTurns(sessionId);
      if (saved.some((t) => t.id === id))
        this.saveSessionTurns(
          sessionId,
          saved.filter((t) => t.id !== id),
        );
      this.transcripts.caughtUp(id);
    };
    try {
      save();
    } catch {
      this.later.add(`turn:${id}`, save);
    }
  }

  saveSessionTurns(sessionId: string, turns: Turn[]): void {
    const filePath = this.sessionTurnsFile(sessionId);
    // SINK-47: Never silently overwrite a transcript that is corrupted or can't be read now: this throws then.
    this.readSavedTurns(sessionId);
    writeJsonAtomic(filePath, turns);
  }

  // --------------------------------------------------------------------------
  // Drafts
  // --------------------------------------------------------------------------

  private persistBlankDrafts(): void {
    writeJsonAtomic(this.blankDraftsFile, this.blankDrafts);
  }

  private sanitizeDraftAttachments(attachments: Attachment[]): Attachment[] {
    if (!Array.isArray(attachments)) return [];
    const safe: Attachment[] = [];
    for (const att of attachments) {
      if (!att || typeof att !== 'object' || typeof att.id !== 'string' || !att.id.trim()) {
        continue;
      }
      const stored = this.getAttachment(att.id);
      if (stored) {
        safe.push({
          ...stored.meta,
          storagePath: stored.filePath,
          url: stored.meta.url,
        });
      }
    }
    return safe;
  }

  saveSessionDraft(sessionId: string, text: string, attachments: Attachment[]): SessionDraft {
    const session = this.sessions.get(sessionId);
    if (!session) {
      throw new StoreError('Session not found', 404);
    }
    const draft: SessionDraft = {
      text,
      attachments: this.sanitizeDraftAttachments(attachments),
      updatedAt: new Date().toISOString(),
    };
    session.draft = draft;
    session.rev = this.nextSessionRev(sessionId);
    this.persistSessions();
    return { ...draft, attachments: [...draft.attachments] };
  }

  clearSessionDraft(sessionId: string): void {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    session.draft = emptyDraft();
    session.rev = this.nextSessionRev(sessionId);
    this.persistSessions();
  }

  getBlankDrafts(): Record<string, SessionDraft> {
    const out: Record<string, SessionDraft> = {};
    for (const [k, v] of Object.entries(this.blankDrafts)) {
      out[k] = { ...v, attachments: [...v.attachments] };
    }
    return out;
  }

  saveBlankDraft(projectId: string, text: string, attachments: Attachment[]): SessionDraft {
    if (!this.getProject(projectId)) {
      throw new StoreError('Project not found', 404);
    }
    const draft: SessionDraft = {
      text,
      attachments: this.sanitizeDraftAttachments(attachments),
      updatedAt: new Date().toISOString(),
    };
    this.blankDrafts[projectId] = draft;
    this.persistBlankDrafts();
    return { ...draft, attachments: [...draft.attachments] };
  }

  clearBlankDraft(projectId: string): void {
    if (this.blankDrafts[projectId]) {
      delete this.blankDrafts[projectId];
      this.persistBlankDrafts();
    }
  }

  // --------------------------------------------------------------------------
  // Attachments (up to 20MB per file)
  // --------------------------------------------------------------------------

  private attachmentMetaPath(id: string): string {
    const safe = id.replace(/[^a-zA-Z0-9_-]/g, '');
    return path.join(this.attachmentsDir, `${safe}.meta.json`);
  }

  private attachmentBinPath(id: string): string {
    const safe = id.replace(/[^a-zA-Z0-9_-]/g, '');
    return path.join(this.attachmentsDir, `${safe}.bin`);
  }

  saveAttachmentFile(params: {
    buffer: Buffer;
    originalName: string;
    mimeType: string;
    kind?: AttachmentKind;
  }): Attachment {
    if (params.buffer.byteLength > MAX_ATTACHMENT_BYTES) {
      throw new StoreError('Attachment exceeds the 20 MB limit', 413);
    }

    const id = crypto.randomUUID();
    const mimeType = params.mimeType || 'application/octet-stream';
    const kind: AttachmentKind = params.kind ?? (mimeType.startsWith('image/') ? 'image' : 'file');

    const binPath = this.attachmentBinPath(id);
    writeFileAtomic(binPath, params.buffer);

    let textContent: string | undefined;
    let lineCount: number | undefined;
    if (kind !== 'image' && mimeType !== 'application/pdf') {
      if (params.buffer.byteLength <= 512 * 1024) {
        textContent = decodeText(params.buffer);
        lineCount = textContent?.split(/\r?\n/).length;
      }
    }

    const attachment: Attachment = {
      id,
      kind,
      name: path.basename(params.originalName || 'attachment'),
      mimeType,
      sizeBytes: params.buffer.byteLength,
      lineCount,
      storagePath: binPath,
      url: `/api/attachments/${id}`,
      textContent,
      createdAt: new Date().toISOString(),
    };

    writeJsonAtomic(this.attachmentMetaPath(id), attachment);
    return attachment;
  }

  savePastedTextAttachment(params: {
    name?: string;
    textContent: string;
    mimeType?: string;
  }): Attachment {
    const buffer = Buffer.from(params.textContent, 'utf8');
    return this.saveAttachmentFile({
      buffer,
      originalName: params.name || 'Pasted text',
      mimeType: params.mimeType || 'text/plain',
      kind: 'pasted_text',
    });
  }

  getAttachment(id: string): { meta: Attachment; filePath: string } | null {
    if (!/^[a-zA-Z0-9_-]+$/.test(id)) return null;
    const metaPath = this.attachmentMetaPath(id);
    const binPath = this.attachmentBinPath(id);
    const meta = readJsonSafe<Attachment | null>(metaPath, null);
    if (!meta || !fs.existsSync(binPath)) return null;
    return { meta, filePath: binPath };
  }

  // --------------------------------------------------------------------------
  // Cached Harness Capabilities
  // --------------------------------------------------------------------------

  // --------------------------------------------------------------------------
  // Settings → Storage (SETTINGS.md "Storage"): what Sink keeps, item by item
  // --------------------------------------------------------------------------

  /** The file that holds a session's copy (its turns). */
  sessionCopyPath(sessionId: string): string {
    return this.sessionTurnsFile(sessionId);
  }

  /** Where a session's branch records and Undo turn copies live. */
  branchRecordsDir(sessionId: string): string {
    return path.join(this.config.dataDir, 'changes', sessionId.replace(/[^a-zA-Z0-9_-]/g, '_'));
  }

  /** Every attachment that a session's copy (its turns) refers to. */
  sessionCopyAttachmentIds(sessionId: string): string[] {
    const ids = new Set<string>();
    try {
      for (const t of this.getSessionTurns(sessionId)) {
        for (const att of t.userMessage?.attachments ?? []) if (att?.id) ids.add(att.id);
        for (const item of t.workItems ?? []) {
          if (item.type !== 'steer') continue;
          for (const att of item.attachments ?? []) if (att?.id) ids.add(att.id);
        }
      }
    } catch {
      // An unreadable copy refers to nothing we can count.
    }
    return [...ids];
  }

  /** Bytes on disk of one attachment (its file and its description). */
  attachmentBytes(id: string): number {
    let total = 0;
    for (const file of [this.attachmentMetaPath(id), this.attachmentBinPath(id)]) {
      try {
        total += fs.statSync(file).size;
      } catch {
        // missing: nothing to count
      }
    }
    return total;
  }

  /**
   * Deletes a session's copy. When the harness still has the session, only the copy goes and Sink
   * makes a new one from the harness; otherwise the session leaves the tree (SETTINGS.md "Storage").
   */
  deleteSessionCopy(sessionId: string, harnessStillHasIt: boolean): void {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    if (!harnessStillHasIt) {
      this.deleteSession(sessionId);
      return;
    }
    const candidates = new Set(this.sessionCopyAttachmentIds(sessionId));
    this.deleteFile(this.sessionTurnsFile(sessionId));
    this.transcripts.copyDeleted(sessionId);
    this.cleanupUnreferencedAttachments(candidates);
  }

  /** One that is gone already is fine; any other failure is told, never passed over (finding 8). */
  private deleteFile(file: string): void {
    try {
      fs.rmSync(file, { recursive: true, force: true });
    } catch (err) {
      throw new StoreError(
        `Sink could not delete ${path.basename(file)} (${errorCode(err)}).`,
        500,
      );
    }
  }

  /** Deletes a session's branch records (and with them the copies Undo turn uses). */
  deleteBranchRecords(sessionId: string): void {
    this.deleteFile(this.branchRecordsDir(sessionId));
  }

  /** The composer drafts and queued messages of a project: each session's, and the Blank Chat's. */
  projectDraftsAndQueues(projectId: string): {
    sessions: Session[];
    blankDraft: SessionDraft | null;
  } {
    const sessions = [...this.sessions.values()].filter(
      (s) =>
        s.projectId === projectId &&
        (Boolean(s.draft?.text) ||
          (s.draft?.attachments?.length ?? 0) > 0 ||
          s.queuedMessages.length > 0),
    );
    const blank = this.blankDrafts[projectId];
    const blankDraft = blank && (blank.text || blank.attachments.length > 0) ? blank : null;
    return { sessions: sessions.map((s) => this.getSession(s.id)!).filter(Boolean), blankDraft };
  }

  /** Empties every composer draft and queued message of a project. Returns the sessions that changed. */
  clearProjectDraftsAndQueues(projectId: string): Session[] {
    const { sessions } = this.projectDraftsAndQueues(projectId);
    const candidates = new Set<string>();
    const changed: Session[] = [];
    for (const copy of sessions) {
      const session = this.sessions.get(copy.id);
      if (!session) continue;
      for (const att of session.draft?.attachments ?? []) if (att?.id) candidates.add(att.id);
      for (const q of session.queuedMessages)
        for (const att of q.attachments ?? []) if (att?.id) candidates.add(att.id);
      session.draft = emptyDraft();
      session.queuedMessages = [];
      session.rev = this.nextSessionRev(session.id);
      changed.push(session);
    }
    const blank = this.blankDrafts[projectId];
    if (blank) {
      for (const att of blank.attachments ?? []) if (att?.id) candidates.add(att.id);
      delete this.blankDrafts[projectId];
      this.persistBlankDrafts();
    }
    if (changed.length > 0) this.persistSessions();
    this.cleanupUnreferencedAttachments(candidates);
    return changed.map((s) => this.getSession(s.id)!).filter(Boolean);
  }

  /** The kept data of each removed project, by the project's folder. */
  listKeptProjectData(): Array<{ path: string; sessions: Session[]; draft: SessionDraft | null }> {
    return this.kept.folders().map((folder) => ({
      path: folder,
      sessions: this.kept.sessionsOf(folder).map((s) => ({ ...s })),
      draft: this.kept.draftOf(folder),
    }));
  }

  /** Deletes the kept data of a removed project, with its session copies, branch records and attachments. */
  deleteKeptProjectData(projectPath: string): void {
    const candidates = new Set<string>();
    const sessions = this.kept.sessionsOf(projectPath);
    for (const s of sessions) this.collectSessionAttachmentIds(s, candidates);
    for (const att of this.kept.draftOf(projectPath)?.attachments ?? [])
      if (att?.id) candidates.add(att.id);
    for (const s of sessions) this.deleteSessionTurnsFile(s.id);
    this.kept.forget(projectPath);
    this.saveDeleted();
    this.cleanupUnreferencedAttachments(candidates);
  }

  /**
   * Attachments that nothing refers to any more: no draft, queued message or session copy. Only those that are a week
   * old: a draft on a phone is on that phone only, so Sink can't see which files wait in it. `problem`: Sink can't look
   * through everything now, so it names none.
   */
  unusedAttachments(): { ids: string[]; problem: string | null } {
    try {
      const old = attachmentsOlderThan(this.attachmentsDir, UNUSED_AFTER_MS);
      return {
        ids: attachmentsNobodyUses(this.config.dataDir, old, this.attachmentUsers()),
        problem: null,
      };
    } catch (err) {
      return {
        ids: [],
        problem: err instanceof AttachmentUseUnknown ? err.message : errorCode(err),
      };
    }
  }

  deleteUnusedAttachments(): void {
    const { ids, problem } = this.unusedAttachments();
    if (problem) throw new StoreError(`${problem}, so nothing was deleted.`, 503);
    const failed = this.cleanupUnreferencedAttachments(new Set(ids));
    if (failed) throw new StoreError(`${failed} of ${ids.length} files could not be deleted.`, 500);
  }

  /** Bytes of the lists that a harness last reported for the Chat's pickers and command list. */
  capabilitiesBytes(harnessId: HarnessId): number {
    const entry = this.capabilities[harnessId];
    return entry ? Buffer.byteLength(JSON.stringify(entry)) : 0;
  }

  /** The harnesses whose lists Sink keeps. */
  capabilityHarnessIds(): HarnessId[] {
    return Object.keys(this.capabilities) as HarnessId[];
  }

  /** The users whose layout Sink keeps, by layout file. */
  layoutFiles(): string[] {
    return this.layouts.files();
  }

  getAllCapabilities(): Record<HarnessId, HarnessCapabilitiesCache> {
    return Object.fromEntries(
      listHarnessIds(this.settings.harnesses.added).map((id) => [id, this.getCapabilities(id)]),
    ) as Record<HarnessId, HarnessCapabilitiesCache>;
  }

  getCapabilities(harnessId: HarnessId): HarnessCapabilitiesCache {
    return { ...(this.capabilities[harnessId] ?? unknownCapabilities(harnessId)) };
  }

  /** Forgets what a harness reported, such as when it's deleted or gets another command. */
  clearCapabilities(harnessId: HarnessId): void {
    delete this.capabilities[harnessId];
    writeJsonAtomic(this.capabilitiesFile, this.capabilities);
  }

  mergeCapabilities(
    harnessId: HarnessId,
    patch: Partial<HarnessCapabilitiesCache>,
  ): HarnessCapabilitiesCache {
    const current = this.capabilities[harnessId] ?? unknownCapabilities(harnessId);
    const merged: HarnessCapabilitiesCache = {
      ...current,
      ...patch,
      harnessId,
      models: patch.models ?? current.models,
      effortLevels: patch.effortLevels ?? current.effortLevels,
      slashCommands: patch.slashCommands ?? current.slashCommands,
      approvalModes: patch.approvalModes ?? current.approvalModes,
      permissionModeGroups: patch.permissionModeGroups ?? current.permissionModeGroups,
      extraControls: patch.extraControls ?? current.extraControls,
      supportedAttachmentTypes: patch.supportedAttachmentTypes ?? current.supportedAttachmentTypes,
      updatedAt: patch.updatedAt ?? new Date().toISOString(),
    };
    this.capabilities[harnessId] = merged;
    writeJsonAtomic(this.capabilitiesFile, this.capabilities);
    return { ...merged };
  }

  // --------------------------------------------------------------------------
  // Per-User Layout State (v2)
  // --------------------------------------------------------------------------

  getLayout(username: string): LayoutState {
    return this.layouts.get(username);
  }

  getLayoutForBootstrap(username: string): { layout: LayoutState; layoutWasCorrupt: boolean } {
    return this.layouts.getForBootstrap(username);
  }

  saveLayout(
    username: string,
    raw: unknown,
    opts: { baseRevision?: number; saveId?: string } = {},
  ): { saved: boolean; layout: LayoutState } {
    return this.layouts.save(username, raw, opts);
  }

  resetLayout(username: string): LayoutState {
    return this.layouts.reset(username);
  }

  // --------------------------------------------------------------------------
  // Settings
  // --------------------------------------------------------------------------

  getSettings(): SinkSettings {
    return {
      harnesses: {
        ...this.settings.harnesses,
        colors: { ...this.settings.harnesses.colors },
        added: this.settings.harnesses.added.map((h) => ({ ...h })),
      },
      litellm: { ...this.settings.litellm },
      chat: { ...this.settings.chat },
      notifications: { ...this.settings.notifications },
      modules: cloneModuleSettings(this.settings.modules),
      general: { ...this.settings.general },
      appearance: { ...this.settings.appearance },
      keyboard: {
        shortcuts: JSON.parse(
          JSON.stringify(this.settings.keyboard.shortcuts),
        ) as ShortcutOverrides,
      },
      serverStats: cleanServerStatsSettings(this.settings.serverStats),
      providers: cloneProviders(this.settings.providers),
    };
  }

  updateSettings(patch: UpdateSettingsRequest): SinkSettings {
    const cur = this.settings;
    const problem = settingsPatchProblem(patch, cur.harnesses.added);
    if (problem) throw new StoreError(problem, 400);
    const next: SinkSettings = {
      harnesses: {
        defaultHarness:
          patch.harnesses?.defaultHarness !== undefined
            ? patch.harnesses.defaultHarness
            : cur.harnesses.defaultHarness,
        idleMinutes:
          typeof patch.harnesses?.idleMinutes === 'number' &&
          Number.isFinite(patch.harnesses.idleMinutes)
            ? Math.max(0, Math.round(patch.harnesses.idleMinutes))
            : cur.harnesses.idleMinutes,
        colors: {
          ...cur.harnesses.colors,
          ...(patch.harnesses?.colors ?? {}),
        },
        added: cur.harnesses.added,
        asking: mergeAsking(patch.harnesses?.asking, cur.harnesses.asking),
      },
      litellm: {
        defaultCodexModel:
          patch.litellm?.defaultCodexModel !== undefined
            ? patch.litellm.defaultCodexModel
            : cur.litellm.defaultCodexModel,
        defaultPiModel:
          patch.litellm?.defaultPiModel !== undefined
            ? patch.litellm.defaultPiModel
            : cur.litellm.defaultPiModel,
        ...Object.fromEntries(
          CLAUDE_MODEL_ROLES.map((role) => {
            const key = CLAUDE_ROLE_SETTINGS[role];
            const next = patch.litellm?.[key];
            return [key, typeof next === 'string' ? next.trim() : (cur.litellm[key] ?? '')];
          }),
        ),
      },
      chat: {
        ...cur.chat,
        ...(patch.chat ?? {}),
        textSize:
          typeof patch.chat?.textSize === 'number' && Number.isFinite(patch.chat.textSize)
            ? clamp(Math.round(patch.chat.textSize), 9, 32)
            : cur.chat.textSize,
        thinkingOpen: thinkingOpenOf(patch.chat?.thinkingOpen, cur.chat.thinkingOpen),
      },
      notifications: {
        ...cur.notifications,
        ...(patch.notifications ?? {}),
      },
      modules: patch.modules
        ? mergeModulesWithDefaults(
            {
              enabled: { ...cur.modules.enabled, ...(patch.modules.enabled ?? {}) },
              codeEditor: { ...cur.modules.codeEditor, ...(patch.modules.codeEditor ?? {}) },
              fileExplorer: {
                ...cur.modules.fileExplorer,
                ...(patch.modules.fileExplorer ?? {}),
              },
              git: { ...cur.modules.git, ...(patch.modules.git ?? {}) },
              terminal: { ...cur.modules.terminal, ...(patch.modules.terminal ?? {}) },
              preview: { ...cur.modules.preview, ...(patch.modules.preview ?? {}) },
              run: { ...cur.modules.run, ...(patch.modules.run ?? {}) },
              test: { ...cur.modules.test, ...(patch.modules.test ?? {}) },
            },
            cur.modules,
          )
        : cloneModuleSettings(cur.modules),
      general: {
        detailedLog:
          typeof patch.general?.detailedLog === 'boolean'
            ? patch.general.detailedLog
            : cur.general.detailedLog,
        newVersions: patch.general?.newVersions ?? cur.general.newVersions,
        whatsNew: patch.general?.whatsNew ?? cur.general.whatsNew,
      },
      appearance: {
        ...cur.appearance,
        ...(patch.appearance ?? {}),
      },
      keyboard: {
        shortcuts:
          patch.keyboard?.shortcuts !== undefined
            ? cleanShortcutOverrides(patch.keyboard.shortcuts)
            : cur.keyboard.shortcuts,
      },
      serverStats: patch.serverStats?.rows
        ? cleanServerStatsSettings({ rows: { ...cur.serverStats.rows, ...patch.serverStats.rows } })
        : cur.serverStats,
      providers: cur.providers,
    };

    this.changeSettings(withRowsOfProviders(next));
    return this.getSettings();
  }

  resetSettings(): SinkSettings {
    // Like installed harnesses, added ones stay: they are no preference.
    const { added } = this.settings.harnesses;
    const { providers, serverStats } = this.settings;
    const defaults = buildDefaultSettings();
    defaults.harnesses.added = added;
    // SETTINGS.md: Reset all settings never removes what the user added, such as providers and Stats rows.
    defaults.providers = cloneProviders(providers);
    defaults.serverStats = { rows: { ...serverStats.rows } };
    this.changeSettings(withRowsOfProviders(defaults));
    return this.getSettings();
  }

  /** Adds a harness with an ACP start command, or brings a deleted one with the same name back. */
  addHarness(name: string, command: string): AddedHarness {
    const { added } = this.settings.harnesses;
    const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
    if (listHarnessIds(added).some((id) => same(harnessInfo(id, added).displayName, name))) {
      throw new StoreError(`There is already a harness named "${name}".`, 409);
    }
    const old = added.find((h) => same(h.name, name));
    let id = old?.id;
    if (!id) {
      const slug =
        name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '') || 'harness';
      for (let n = 1; !id; n++) {
        const candidate: AcpHarnessId = `acp:${n === 1 ? slug : `${slug}-${n}`}`;
        if (!added.some((h) => h.id === candidate)) id = candidate;
      }
    }
    const entry: AddedHarness = { id, name, command };
    this.saveAddedHarnesses([...added.filter((h) => h.id !== id), entry]);
    this.clearCapabilities(id);
    return { ...entry };
  }

  /** Chooses the provider an added harness gets: a provider's id, or null for none. */
  setHarnessProvider(id: HarnessId, provider: string | null): AddedHarness {
    const { added } = this.settings.harnesses;
    const old = added.find((h) => h.id === id && !h.removed);
    if (!old) throw new StoreError(`Unknown harness: ${id}`, 404);
    if (provider !== null && !this.settings.providers.some((p) => p.id === provider)) {
      throw new StoreError('That provider is not in Settings → Providers.', 400);
    }
    const entry: AddedHarness = { ...old, provider };
    this.saveAddedHarnesses(added.map((h) => (h.id === id ? entry : h)));
    return { ...entry };
  }

  /** Deletes an added harness. Its name stays for its old sessions, its command doesn't. */
  removeHarness(id: HarnessId): void {
    const { added } = this.settings.harnesses;
    this.saveAddedHarnesses(
      added.map((h) => (h.id === id ? { id: h.id, name: h.name, command: '', removed: true } : h)),
      this.settings.harnesses.defaultHarness === id ? { defaultHarness: null } : {},
    );
    this.clearCapabilities(id);
  }

  private saveAddedHarnesses(added: AddedHarness[], more: { defaultHarness?: null } = {}): void {
    const harnesses = { ...this.settings.harnesses, ...more, added };
    this.changeSettings({ ...this.settings, harnesses });
  }

  /** The new settings count only once they are saved: a refused change is not saved later without anyone asking. */
  private changeSettings(next: SinkSettings): void {
    this.persistSettings(next);
    this.settings = next;
  }

  /** Settings are saved with the Detailed log off, so a server restart resets it cleanly. */
  private persistSettings(settings = this.settings): void {
    const general = { ...settings.general, detailedLog: false };
    writeJsonAtomic(this.settingsFile, { ...settings, general });
  }

  /** Tells people that one of Sink's own files is damaged or can't be read: on the screen, and in Diagnostics. */
  readonly reportDataProblem = (message: string): void => {
    this.dataWarnings.push(message);
    this.recordError('store', message);
  };

  /** Data files that could not be read at startup (a copy of each was kept on disk). */
  getDataWarnings(): string[] {
    return [...this.dataWarnings];
  }

  // --------------------------------------------------------------------------
  // Diagnostics Ring Buffer (never stores secrets or user prompts)
  // --------------------------------------------------------------------------

  /** Text without the secrets Sink holds: every provider key and the LiteLLM key in every form, passwords, tokens. */
  redact(text: string): string {
    // this.providers is not there yet while the store starts.
    const keys = [this.config.litellm.apiKey, ...(this.providers?.allKeys() ?? [])];
    return keys.reduce((out, key) => removeKey(out, key || null), redactSecrets(text, this.config));
  }

  recordError(source: string, message: string): void {
    const redacted = this.redact(message).slice(0, 500);
    this.recentErrors.push({ timestamp: new Date().toISOString(), source, message: redacted });
    if (this.recentErrors.length > MAX_DIAGNOSTIC_ERRORS) {
      this.recentErrors.splice(0, this.recentErrors.length - MAX_DIAGNOSTIC_ERRORS);
    }
  }

  getRecentErrors(): DiagnosticErrorEntry[] {
    return this.recentErrors.map((e) => ({ ...e }));
  }
}

/** A project icon as Sink keeps it: a PNG data: URL of at most 64 KB (the page makes it 64 × 64 before sending). */
export const PROJECT_ICON_MAX_CHARS = 64 * 1024;
export function isProjectIconData(icon: string): boolean {
  return (
    icon.length <= PROJECT_ICON_MAX_CHARS && /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(icon)
  );
}
