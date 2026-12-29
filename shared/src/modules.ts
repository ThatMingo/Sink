// ============================================================================
// Sink Web — Modules Registry, Defaults & Helper Rules
// ============================================================================

export type ModuleId =
  | 'code-editor'
  | 'file-explorer'
  | 'git'
  | 'terminal'
  | 'preview'
  | 'run'
  | 'test'
  | 'running-processes'
  | 'server-stats'
  | 'diagrams';

/**
 * Built/planned Step 5 Modules in the order of MODULES.md and Settings-Dark.dc.html.
 * Phone Remote is dropped in Sink Web (replaced by responsive phone layout).
 * Diagrams has no Panel (MODULES.md).
 */
export const MODULE_IDS = [
  'code-editor',
  'file-explorer',
  'git',
  'terminal',
  'preview',
  'run',
  'test',
  'running-processes',
  'server-stats',
  'diagrams',
] as const satisfies readonly ModuleId[];

export interface ModuleMeta {
  id: ModuleId;
  label: string;
  description: string;
  /** The Module's Panel; null for a Module without a Panel, such as Diagrams. */
  panelId: Exclude<ModuleId, 'diagrams'> | null;
  defaultEnabled: boolean;
  hasOptions: boolean;
}

export const MODULE_REGISTRY: Record<ModuleId, ModuleMeta> = {
  'code-editor': {
    id: 'code-editor',
    label: 'Code Editor',
    description: 'Open, read and edit code files · Panel: Code Editor',
    panelId: 'code-editor',
    defaultEnabled: true,
    hasOptions: true,
  },
  'file-explorer': {
    id: 'file-explorer',
    label: 'File Explorer',
    description: 'The working folder’s files and folders · Panel: File Explorer',
    panelId: 'file-explorer',
    defaultEnabled: true,
    hasOptions: true,
  },
  git: {
    id: 'git',
    label: 'Git',
    description: 'Git status and actions for the working folder · Panel: Git',
    panelId: 'git',
    defaultEnabled: true,
    hasOptions: true,
  },
  terminal: {
    id: 'terminal',
    label: 'Terminal',
    description: 'Shells in the working folder · Panel: Terminal',
    panelId: 'terminal',
    defaultEnabled: true,
    hasOptions: true,
  },
  preview: {
    id: 'preview',
    label: 'Preview',
    description: 'Documents and web pages, rendered · Panel: Preview',
    panelId: 'preview',
    defaultEnabled: true,
    hasOptions: true,
  },
  run: {
    id: 'run',
    label: 'Run',
    description: 'Saved commands with their output · Panel: Run',
    panelId: 'run',
    defaultEnabled: false,
    hasOptions: true,
  },
  test: {
    id: 'test',
    label: 'Test',
    description: 'The project’s test command and result · Panel: Test',
    panelId: 'test',
    defaultEnabled: false,
    hasOptions: true,
  },
  'running-processes': {
    id: 'running-processes',
    label: 'Running Processes',
    description: 'Processes started from Sink, with ports and RAM · Panel: Running Processes',
    panelId: 'running-processes',
    defaultEnabled: false,
    hasOptions: false,
  },
  'server-stats': {
    id: 'server-stats',
    label: 'Server Stats',
    description:
      'Live numbers from the local model servers in Settings → Providers · Panel: Server Stats',
    panelId: 'server-stats',
    defaultEnabled: false,
    hasOptions: false,
  },
  diagrams: {
    id: 'diagrams',
    label: 'Diagrams',
    description: 'Mermaid code blocks drawn as diagrams, in the Chat and in Preview · No Panel',
    panelId: null,
    defaultEnabled: true,
    hasOptions: false,
  },
};

export const DEFAULT_MODULE_ENABLED: Record<ModuleId, boolean> = {
  'code-editor': true,
  'file-explorer': true,
  git: true,
  terminal: true,
  preview: true,
  run: false,
  test: false,
  'running-processes': false,
  'server-stats': false,
  diagrams: true,
};

export type CodeEditorFontSetting =
  'JetBrains Mono' | 'SF Mono' | 'Menlo' | 'Fira Code' | 'System Mono';

export const CODE_EDITOR_FONTS: readonly CodeEditorFontSetting[] = [
  'JetBrains Mono',
  'SF Mono',
  'Menlo',
  'Fira Code',
  'System Mono',
] as const;

export interface ModuleSettings {
  enabled: Record<ModuleId, boolean>;
  codeEditor: {
    font: CodeEditorFontSetting;
    textSize: number;
    autoSave: boolean;
    reloadChangedFiles: boolean;
    lineNumbers: boolean;
    wordWrap: boolean;
    indentGuides: boolean;
    visibleWhitespace: boolean;
  };
  fileExplorer: {
    showHiddenFiles: boolean;
  };
  git: {
    showWorktrees: boolean;
    /** 'active' (Active session) or a LiteLLM model ID. */
    commitMessageSource: string;
  };
  terminal: {
    textSize: number;
    /** Idle minutes before closing idle shell; 0 = Never. */
    shellIdleMinutes: number;
    outputLimitLines: number;
  };
  preview: {
    autoReload: boolean;
    zoom: number;
  };
  run: {
    textSize: number;
  };
  test: {
    textSize: number;
  };
}

export interface UpdateModulesSettingsRequest {
  enabled?: Partial<Record<ModuleId, boolean>>;
  codeEditor?: Partial<ModuleSettings['codeEditor']>;
  fileExplorer?: Partial<ModuleSettings['fileExplorer']>;
  git?: Partial<ModuleSettings['git']>;
  terminal?: Partial<ModuleSettings['terminal']>;
  preview?: Partial<ModuleSettings['preview']>;
  run?: Partial<ModuleSettings['run']>;
  test?: Partial<ModuleSettings['test']>;
}

export const DEFAULT_MODULE_SETTINGS: ModuleSettings = {
  enabled: { ...DEFAULT_MODULE_ENABLED },
  codeEditor: {
    font: 'JetBrains Mono',
    textSize: 12,
    autoSave: false,
    reloadChangedFiles: true,
    lineNumbers: true,
    wordWrap: false,
    indentGuides: true,
    visibleWhitespace: false,
  },
  fileExplorer: {
    showHiddenFiles: true,
  },
  git: {
    showWorktrees: false,
    commitMessageSource: 'active',
  },
  terminal: {
    textSize: 12,
    shellIdleMinutes: 10,
    outputLimitLines: 10000,
  },
  preview: {
    autoReload: false,
    zoom: 100,
  },
  run: {
    textSize: 12,
  },
  test: {
    textSize: 12,
  },
};

const MODULE_ID_SET = new Set<string>(MODULE_IDS);

export function isModuleId(value: unknown): value is ModuleId {
  return typeof value === 'string' && MODULE_ID_SET.has(value);
}

export function isModuleEnabled(
  moduleId: ModuleId,
  enabled?: Partial<Record<ModuleId, boolean>>,
): boolean {
  if (!enabled) return DEFAULT_MODULE_ENABLED[moduleId];
  const val = enabled[moduleId];
  return typeof val === 'boolean' ? val : DEFAULT_MODULE_ENABLED[moduleId];
}

export function moduleTurnOnNote(moduleId: ModuleId): string {
  return `Turn on ${MODULE_REGISTRY[moduleId].label} in Settings → Modules`;
}

export function cloneModuleSettings(m: ModuleSettings): ModuleSettings {
  return {
    enabled: { ...m.enabled },
    codeEditor: { ...m.codeEditor },
    fileExplorer: { ...m.fileExplorer },
    git: { ...m.git },
    terminal: { ...m.terminal },
    preview: { ...m.preview },
    run: { ...m.run },
    test: { ...m.test },
  };
}
