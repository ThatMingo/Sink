import {
  type AskingSettings,
  CODE_EDITOR_FONTS,
  HARNESS_IDS,
  MODULE_IDS,
  isAcpHarnessId,
  isShortcutCommandId,
  isValidShortcut,
  isValidStatsRows,
  MAX_HELPERS_AT_ONCE,
  listHarnessIds,
  type ThinkingOpenSetting,
  type UpdateSettingsRequest,
} from '@sink/shared';

type Json = Record<string, unknown>;
type Check = (value: unknown) => boolean;

const isObject = (v: unknown): v is Json =>
  Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const isBool: Check = (v) => typeof v === 'boolean';
const isString: Check = (v) => typeof v === 'string' && v.length <= 500;
const oneOf =
  (...values: unknown[]): Check =>
  (v) =>
    values.includes(v);
const isThinkingOpen = oneOf('never', 'while_thinking', 'always');
const isNumber: Check = (v) => typeof v === 'number' && Number.isFinite(v);
function section(fields: Record<string, Check>): Check {
  return (value) =>
    isObject(value) &&
    Object.entries(value).every(([key, v]) => v === undefined || (fields[key]?.(v) ?? false));
}

const isHarnessId: Check = (v) =>
  typeof v === 'string' && ((HARNESS_IDS as readonly string[]).includes(v) || isAcpHarnessId(v));

const isHarnessList: Check = (v) => Array.isArray(v) && v.length <= 100 && v.every(isHarnessId);
const isHarnessModels: Check = (v) =>
  isObject(v) && Object.entries(v).every(([id, model]) => isHarnessId(id) && isString(model));
const isHarnessModes: Check = (v) =>
  isObject(v) &&
  Object.entries(v).every(
    ([id, modes]) => isHarnessId(id) && isObject(modes) && Object.values(modes).every(isString),
  );
const isHelperCount: Check = (v) =>
  Number.isInteger(v) && (v as number) >= 1 && (v as number) <= MAX_HELPERS_AT_ONCE;

const ASKING: Record<keyof AskingSettings, Check> = {
  mayNotAsk: isHarnessList,
  mayNotBeAsked: isHarnessList,
  models: isHarnessModels,
  permissionModes: isHarnessModes,
  likeMainChat: isHarnessList,
  perChat: isHelperCount,
  perProject: isHelperCount,
};

/** The saved or sent asking settings over `base`; a value that can't be read keeps the one there. */
export function mergeAsking(
  given: Partial<AskingSettings> | null | undefined,
  base: AskingSettings,
): AskingSettings {
  const good = Object.fromEntries(
    Object.entries(isObject(given) ? given : {}).filter(([key, v]) =>
      ASKING[key as keyof AskingSettings]?.(v),
    ),
  );
  return structuredClone({ ...base, ...good });
}

/**
 * Thinking open as Sink keeps it. It was On or Off until 2026-12-28, and saved settings and exported settings files
 * still say so: On is Always, Off is While thinking. Anything else gives `fallback`.
 */
export function thinkingOpenOf(value: unknown, fallback: ThinkingOpenSetting): ThinkingOpenSetting {
  if (value === true) return 'always';
  if (value === false) return 'while_thinking';
  return isThinkingOpen(value) ? (value as ThinkingOpenSetting) : fallback;
}

const isHarnessColors: Check = (value) =>
  isObject(value) &&
  Object.entries(value).every(
    ([id, color]) => isHarnessId(id) && typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color),
  );

const FIELDS: Record<keyof UpdateSettingsRequest, Record<string, Check>> = {
  harnesses: {
    defaultHarness: (v) => v === null || isHarnessId(v),
    idleMinutes: (v) => isNumber(v) && (v as number) >= 0,
    colors: isHarnessColors,
    asking: section(ASKING),
  },
  litellm: {
    defaultCodexModel: isString,
    defaultPiModel: isString,
    claudeOpusModel: isString,
    claudeSonnetModel: isString,
    claudeHaikuModel: isString,
    claudeHelperModel: isString,
  },
  chat: {
    textSize: isNumber,
    enterBehavior: oneOf('send', 'newline'),
    showContextInComposer: isBool,
    stepsWhileWorking: oneOf('folded', 'last_10', 'all'),
    stepsAfterTurn: oneOf('folded', 'all'),
    // On and Off come from an older settings file (thinkingOpenOf).
    thinkingOpen: (v) => isBool(v) || isThinkingOpen(v),
    failedStepsOpen: isBool,
    groupByHarness: isBool,
    codeWrap: isBool,
  },
  notifications: {
    agentFinished: isBool,
    agentFailed: isBool,
    agentNeedsApproval: isBool,
    notifyActiveSession: isBool,
    moduleFailed: isBool,
  },
  modules: {
    enabled: section(
      Object.fromEntries(MODULE_IDS.map((id) => [id, isBool])) as Record<string, Check>,
    ),
    codeEditor: section({
      font: oneOf(...CODE_EDITOR_FONTS),
      textSize: (v) => isNumber(v) && (v as number) >= 9 && (v as number) <= 32,
      autoSave: isBool,
      reloadChangedFiles: isBool,
      lineNumbers: isBool,
      wordWrap: isBool,
      indentGuides: isBool,
      visibleWhitespace: isBool,
    }),
    fileExplorer: section({
      showHiddenFiles: isBool,
    }),
    git: section({
      showWorktrees: isBool,
      commitMessageSource: isString,
    }),
    terminal: section({
      textSize: (v) => isNumber(v) && (v as number) >= 9 && (v as number) <= 32,
      shellIdleMinutes: (v) => isNumber(v) && (v as number) >= 0,
      outputLimitLines: (v) => isNumber(v) && (v as number) >= 500 && (v as number) <= 200000,
    }),
    preview: section({
      autoReload: isBool,
      zoom: (v) => isNumber(v) && (v as number) >= 25 && (v as number) <= 300,
    }),
    run: section({
      textSize: (v) => isNumber(v) && (v as number) >= 9 && (v as number) <= 32,
    }),
    test: section({
      textSize: (v) => isNumber(v) && (v as number) >= 9 && (v as number) <= 32,
    }),
  },
  general: { detailedLog: isBool, newVersions: isBool, whatsNew: isBool },
  appearance: {
    theme: oneOf('system', 'dark', 'light'),
    lightTheme: (v) => typeof v === 'string' && v.trim().length > 0 && v.length <= 60,
    darkTheme: (v) => typeof v === 'string' && v.trim().length > 0 && v.length <= 60,
    corners: oneOf('rounded', 'soft', 'square'),
  },
  serverStats: {
    rows: isValidStatsRows,
  },
  keyboard: {
    shortcuts: (v) =>
      isObject(v) &&
      Object.entries(v).every(
        ([id, list]) =>
          isShortcutCommandId(id) &&
          Array.isArray(list) &&
          list.every((k) => typeof k === 'string' && isValidShortcut(k)),
      ),
  },
};

/** SINK-48: the first setting in a request that isn't allowed, such as `chat.textSize`; else null. */
export function findInvalidSetting(patch: unknown): string | null {
  if (!isObject(patch)) return 'settings';
  for (const [name, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    const fields = (FIELDS as Record<string, Record<string, Check>>)[name];
    if (!fields || !isObject(value)) return name;
    for (const [key, v] of Object.entries(value)) {
      if (v === undefined) continue;
      if (!fields[key] || !fields[key](v)) return `${name}.${key}`;
    }
  }
  return null;
}

/**
 * Every check a settings change gets before anything is saved, as a StoreError-ready message, or null: the fields, and
 * a default harness that this Sink has. Shared by a change by hand and Import settings, which checks everything first.
 */
export function settingsPatchProblem(
  patch: unknown,
  added: Parameters<typeof listHarnessIds>[0],
): string | null {
  const invalid = findInvalidSetting(patch);
  if (invalid) return `Not a valid setting: ${invalid}`;
  const chosen = (patch as { harnesses?: { defaultHarness?: unknown } }).harnesses?.defaultHarness;
  if (chosen && !listHarnessIds(added).includes(chosen as never))
    return 'Not a valid setting: harnesses.defaultHarness';
  return null;
}
