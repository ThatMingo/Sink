import { useEffect, useState, type ReactNode } from 'react';
import {
  CODE_EDITOR_FONTS,
  MODULE_IDS,
  MODULE_REGISTRY,
  PANEL_REGISTRY,
  isPanelPlaced,
  type CodeEditorFontSetting,
  type LayoutState,
  type ModuleId,
  type ModuleSettings,
  type UpdateSettingsRequest,
  type Provider,
} from '@sink/shared';
import { providerCommitModels, useProviderChecks } from '../lib/commit-message-models';
import { modelWords } from '../lib/model-names';
import { CONTROL_ROW_WORDS } from './settings/SettingParts';
import type { ModuleTurnOffPlan } from '../state/module-runtime';
import { SAVE_SETTING_FAILED, saveSetting } from '../lib/save-setting';
import { reportTo } from '../lib/report-error';
import {
  SinkDialog,
  SinkIcon,
  SinkIconButton,
  SinkPill,
  SinkPopup,
  SinkToggle,
  type SinkPopupEntry,
} from './primitives';

export interface ModuleSearchItem {
  id: string;
  moduleId: ModuleId;
  label: string;
  keywords: string;
}

export const MODULE_SEARCH_ITEMS: readonly ModuleSearchItem[] = [
  {
    id: 'mod-code-editor',
    moduleId: 'code-editor',
    label: 'Code Editor',
    keywords: 'module editor code',
  },
  {
    id: 'mod-code-editor-font',
    moduleId: 'code-editor',
    label: 'Code Editor › Font',
    keywords: 'font monospace jetbrains',
  },
  {
    id: 'mod-code-editor-size',
    moduleId: 'code-editor',
    label: 'Code Editor › Text size',
    keywords: 'text size font pt',
  },
  {
    id: 'mod-code-editor-autosave',
    moduleId: 'code-editor',
    label: 'Code Editor › Auto save',
    keywords: 'auto save',
  },
  {
    id: 'mod-code-editor-reload',
    moduleId: 'code-editor',
    label: 'Code Editor › Reload changed files',
    keywords: 'reload changed disk',
  },
  {
    id: 'mod-code-editor-lines',
    moduleId: 'code-editor',
    label: 'Code Editor › Line numbers',
    keywords: 'line numbers gutter',
  },
  {
    id: 'mod-code-editor-wrap',
    moduleId: 'code-editor',
    label: 'Code Editor › Word wrap',
    keywords: 'word wrap',
  },
  {
    id: 'mod-code-editor-indent',
    moduleId: 'code-editor',
    label: 'Code Editor › Indent guides',
    keywords: 'indent guides',
  },
  {
    id: 'mod-code-editor-ws',
    moduleId: 'code-editor',
    label: 'Code Editor › Visible whitespace',
    keywords: 'whitespace spaces tabs',
  },
  {
    id: 'mod-file-explorer',
    moduleId: 'file-explorer',
    label: 'File Explorer',
    keywords: 'module files tree folder',
  },
  {
    id: 'mod-file-explorer-hidden',
    moduleId: 'file-explorer',
    label: 'File Explorer › Show hidden files',
    keywords: 'hidden dotfiles',
  },
  { id: 'mod-git', moduleId: 'git', label: 'Git', keywords: 'module git branch commit' },
  {
    id: 'mod-git-worktrees',
    moduleId: 'git',
    label: 'Git › Show worktrees',
    keywords: 'worktrees git',
  },
  {
    id: 'mod-git-commit-msg',
    moduleId: 'git',
    label: 'Git › Write commit messages with',
    keywords: 'commit message ai litellm',
  },
  {
    id: 'mod-terminal',
    moduleId: 'terminal',
    label: 'Terminal',
    keywords: 'module shell bash zsh',
  },
  {
    id: 'mod-terminal-size',
    moduleId: 'terminal',
    label: 'Terminal › Text size',
    keywords: 'text size terminal font pt',
  },
  {
    id: 'mod-terminal-idle',
    moduleId: 'terminal',
    label: 'Terminal › Shell idle time',
    keywords: 'shell idle timeout',
  },
  {
    id: 'mod-terminal-limit',
    moduleId: 'terminal',
    label: 'Terminal › Output limit',
    keywords: 'output limit scrollback lines',
  },
  {
    id: 'mod-preview',
    moduleId: 'preview',
    label: 'Preview',
    keywords: 'module preview markdown html pdf web',
  },
  {
    id: 'mod-preview-reload',
    moduleId: 'preview',
    label: 'Preview › Auto reload',
    keywords: 'auto reload preview',
  },
  {
    id: 'mod-preview-zoom',
    moduleId: 'preview',
    label: 'Preview › Zoom',
    keywords: 'zoom scale preview',
  },
  { id: 'mod-run', moduleId: 'run', label: 'Run', keywords: 'module run commands' },
  {
    id: 'mod-run-size',
    moduleId: 'run',
    label: 'Run › Text size',
    keywords: 'text size run output pt',
  },
  { id: 'mod-test', moduleId: 'test', label: 'Test', keywords: 'module test runner' },
  {
    id: 'mod-test-size',
    moduleId: 'test',
    label: 'Test › Text size',
    keywords: 'text size test output pt',
  },
  {
    id: 'mod-running-processes',
    moduleId: 'running-processes',
    label: 'Running Processes',
    keywords: 'module processes port ram',
  },
  {
    id: 'mod-server-stats',
    moduleId: 'server-stats',
    label: 'Server Stats',
    keywords: 'module server stats own servers numbers metrics prometheus ollama',
  },
];

const SHELL_IDLE_OPTIONS = [
  { value: 5, label: '5 minutes' },
  { value: 10, label: '10 minutes' },
  { value: 30, label: '30 minutes' },
  { value: 60, label: '60 minutes' },
  { value: 0, label: 'Never' },
];

const OUTPUT_LIMIT_OPTIONS = [
  { value: 2000, label: '2,000 lines' },
  { value: 5000, label: '5,000 lines' },
  { value: 10000, label: '10,000 lines' },
  { value: 50000, label: '50,000 lines' },
];

function StepperControl({
  valueLabel,
  onDecrement,
  onIncrement,
  canDecrement,
  canIncrement,
  label,
}: {
  valueLabel: string;
  onDecrement: () => void;
  onIncrement: () => void;
  canDecrement: boolean;
  canIncrement: boolean;
  label: string;
}) {
  return (
    <div
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        height: 30,
        padding: 2,
        gap: 2,
        background: 'var(--surface-4)',
        borderRadius: 'var(--radius-pill)',
        boxSizing: 'border-box',
      }}
    >
      <SinkIconButton
        icon="minus"
        size="S"
        tone="quiet"
        label={`Decrease ${label}`}
        disabled={!canDecrement}
        onClick={onDecrement}
      />
      <span
        style={{
          minWidth: 50,
          textAlign: 'center',
          fontSize: 13,
          fontWeight: 600,
          color: 'var(--text-1)',
          fontVariantNumeric: 'tabular-nums',
        }}
      >
        {valueLabel}
      </span>
      <SinkIconButton
        icon="plus"
        size="S"
        tone="quiet"
        label={`Increase ${label}`}
        disabled={!canIncrement}
        onClick={onIncrement}
      />
    </div>
  );
}

function OptionRow({
  id,
  highlighted,
  label,
  control,
}: {
  id: string;
  highlighted: boolean;
  label: string;
  control: ReactNode;
}) {
  return (
    <div
      id={`setting-${id}`}
      style={{
        height: 38,
        boxSizing: 'border-box',
        display: 'flex',
        alignItems: 'center',
        gap: 12,
        padding: '0 8px 0 20px',
        borderRadius: 'var(--radius-12)',
        background: highlighted ? 'var(--surface-4)' : 'transparent',
        boxShadow: highlighted ? 'inset 0 0 0 2px var(--outline-focus)' : undefined,
      }}
    >
      <span
        style={{
          flex: 1,
          minWidth: CONTROL_ROW_WORDS,
          fontSize: 14,
          lineHeight: '20px',
          color: 'var(--text-2)',
        }}
      >
        {label}
      </span>
      <div style={{ minWidth: 0, display: 'flex', alignItems: 'center', gap: 8 }}>{control}</div>
    </div>
  );
}

export interface TurnOffModuleDialogProps {
  plan: ModuleTurnOffPlan | null;
  busy?: boolean;
  onCancel: () => void;
  onConfirmTurnOff: (saveFirst: boolean) => void;
}

export function TurnOffModuleDialog({
  plan,
  busy = false,
  onCancel,
  onConfirmTurnOff,
}: TurnOffModuleDialogProps) {
  if (!plan) return null;

  const unsavedCount = plan.unsavedFiles.length;
  const runningCount = plan.runningWork.length;

  return (
    <SinkDialog
      open
      kind="confirm"
      width={480}
      danger={!plan.hasUnsavedFiles}
      title={plan.title}
      cancelLabel="Cancel"
      secondaryAction={
        plan.hasUnsavedFiles
          ? {
              label: 'Discard and Turn Off',
              kind: 'destructive',
              disabled: busy,
              onClick: () => onConfirmTurnOff(false),
            }
          : undefined
      }
      okLabel={plan.hasUnsavedFiles ? 'Save and Turn Off' : 'Turn Off'}
      okDisabled={busy}
      onCancel={onCancel}
      onConfirm={() => onConfirmTurnOff(plan.hasUnsavedFiles)}
    >
      {unsavedCount > 0 ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span style={{ color: 'var(--text-2)' }}>
            {unsavedCount === 1
              ? '1 file has unsaved changes:'
              : `${unsavedCount} files have unsaved changes:`}
          </span>
          {plan.unsavedFiles.map((item, idx) => (
            <div
              key={`unsaved-${item.label}-${idx}`}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                height: 29,
                padding: '0 8px',
                borderRadius: 'var(--radius-10)',
              }}
            >
              <SinkIcon icon="file" size={15} color="var(--text-3)" />
              <span style={{ color: 'var(--text-1)', fontSize: 14 }}>{item.label}</span>
              {item.detail ? (
                <span style={{ color: 'var(--text-3)', fontSize: 12 }}>{item.detail}</span>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}

      {runningCount > 0 ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span style={{ color: 'var(--text-2)' }}>
            {runningCount === 1
              ? 'Turning this Module Off will stop:'
              : `Turning this Module Off will stop ${runningCount} running items:`}
          </span>
          {plan.runningWork.map((item, idx) => (
            <div
              key={`running-${item.label}-${idx}`}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                height: 29,
                padding: '0 8px',
                borderRadius: 'var(--radius-10)',
              }}
            >
              <SinkIcon icon="terminal" size={15} color="var(--text-3)" />
              <span
                style={{ color: 'var(--text-1)', fontSize: 14, fontFamily: 'var(--font-mono)' }}
              >
                {item.label}
              </span>
              {item.detail ? (
                <span style={{ color: 'var(--text-3)', fontSize: 12 }}>{item.detail}</span>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
    </SinkDialog>
  );
}

export interface ModulesSettingsSectionProps {
  modules: ModuleSettings;
  providers: readonly Provider[];
  storedLayout: LayoutState;
  highlightedId: string | null;
  onUpdateSettings: (patch: UpdateSettingsRequest) => Promise<unknown>;
  onRequestToggleModule: (moduleId: ModuleId, nextEnabled: boolean) => Promise<boolean>;
}

export function ModulesSettingsSection({
  modules,
  providers,
  storedLayout,
  highlightedId,
  onUpdateSettings,
  onRequestToggleModule,
}: ModulesSettingsSectionProps) {
  const [expanded, setExpanded] = useState<Record<ModuleId, boolean>>(() => ({
    'code-editor': modules.enabled['code-editor'],
    'file-explorer': modules.enabled['file-explorer'],
    git: modules.enabled.git,
    terminal: modules.enabled.terminal,
    preview: modules.enabled.preview,
    run: modules.enabled.run,
    diagrams: modules.enabled.diagrams,
    test: modules.enabled.test,
    'running-processes': false,
    'server-stats': false,
  }));
  const [openPicker, setOpenPicker] = useState<string | null>(null);

  // Choosing a search result inside collapsed options opens them (MODULES.md)
  useEffect(() => {
    if (!highlightedId) return;
    const hit = MODULE_SEARCH_ITEMS.find((i) => i.id === highlightedId);
    if (hit && MODULE_REGISTRY[hit.moduleId].hasOptions) {
      setExpanded((prev) => (prev[hit.moduleId] ? prev : { ...prev, [hit.moduleId]: true }));
    }
  }, [highlightedId]);

  const handleToggle = async (moduleId: ModuleId, nextEnabled: boolean) => {
    const changed = await onRequestToggleModule(moduleId, nextEnabled);
    if (changed && !nextEnabled) {
      // Turning a Module Off collapses its options (MODULES.md)
      setExpanded((prev) => ({ ...prev, [moduleId]: false }));
    }
  };

  // Each OpenAI-compatible provider's models (going public, step 7e; LiteLLM is one of them since step 10b).
  const providerChecks = useProviderChecks(openPicker === 'git-commit-msg');
  const providerModels = providerCommitModels(providers, providerChecks ?? []);
  const commitSource = modules.git.commitMessageSource;
  const commitSourceLabel =
    commitSource === 'active' ? 'Active session' : modelWords(commitSource, providers);
  const chooseCommitSource = (id: string) => {
    setOpenPicker(null);
    saveSetting(onUpdateSettings, { modules: { git: { commitMessageSource: id } } });
  };

  const renderOptions = (id: ModuleId): ReactNode => {
    if (id === 'code-editor') {
      const ce = modules.codeEditor;
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <OptionRow
            id="mod-code-editor-font"
            highlighted={highlightedId === 'mod-code-editor-font'}
            label="Font"
            control={
              <div style={{ position: 'relative' }}>
                <SinkPill
                  kind="picker"
                  label={ce.font}
                  open={openPicker === 'ce-font'}
                  onClick={() => setOpenPicker(openPicker === 'ce-font' ? null : 'ce-font')}
                />
                {openPicker === 'ce-font' ? (
                  <div style={{ position: 'absolute', top: 36, right: 0, zIndex: 250 }}>
                    <SinkPopup
                      width={200}
                      ariaLabel="Code Editor font"
                      onClose={() => setOpenPicker(null)}
                      items={CODE_EDITOR_FONTS.map((f): SinkPopupEntry => ({
                        id: f,
                        label: f,
                        chosen: ce.font === f,
                        onClick: () => {
                          setOpenPicker(null);
                          saveSetting(onUpdateSettings, {
                            modules: { codeEditor: { font: f as CodeEditorFontSetting } },
                          });
                        },
                      }))}
                    />
                  </div>
                ) : null}
              </div>
            }
          />
          <OptionRow
            id="mod-code-editor-size"
            highlighted={highlightedId === 'mod-code-editor-size'}
            label="Text size"
            control={
              <StepperControl
                label="Code Editor text size"
                valueLabel={`${ce.textSize} pt`}
                canDecrement={ce.textSize > 9}
                canIncrement={ce.textSize < 32}
                onDecrement={() =>
                  saveSetting(onUpdateSettings, {
                    modules: { codeEditor: { textSize: Math.max(9, ce.textSize - 1) } },
                  })
                }
                onIncrement={() =>
                  saveSetting(onUpdateSettings, {
                    modules: { codeEditor: { textSize: Math.min(32, ce.textSize + 1) } },
                  })
                }
              />
            }
          />
          <OptionRow
            id="mod-code-editor-autosave"
            highlighted={highlightedId === 'mod-code-editor-autosave'}
            label="Auto save"
            control={
              <SinkToggle
                checked={ce.autoSave}
                label="Auto save"
                onChange={(v) =>
                  saveSetting(onUpdateSettings, { modules: { codeEditor: { autoSave: v } } })
                }
              />
            }
          />
          <OptionRow
            id="mod-code-editor-reload"
            highlighted={highlightedId === 'mod-code-editor-reload'}
            label="Reload changed files"
            control={
              <SinkToggle
                checked={ce.reloadChangedFiles}
                label="Reload changed files"
                onChange={(v) =>
                  saveSetting(onUpdateSettings, {
                    modules: { codeEditor: { reloadChangedFiles: v } },
                  })
                }
              />
            }
          />
          <OptionRow
            id="mod-code-editor-lines"
            highlighted={highlightedId === 'mod-code-editor-lines'}
            label="Line numbers"
            control={
              <SinkToggle
                checked={ce.lineNumbers}
                label="Line numbers"
                onChange={(v) =>
                  saveSetting(onUpdateSettings, { modules: { codeEditor: { lineNumbers: v } } })
                }
              />
            }
          />
          <OptionRow
            id="mod-code-editor-wrap"
            highlighted={highlightedId === 'mod-code-editor-wrap'}
            label="Word wrap"
            control={
              <SinkToggle
                checked={ce.wordWrap}
                label="Word wrap"
                onChange={(v) =>
                  saveSetting(onUpdateSettings, { modules: { codeEditor: { wordWrap: v } } })
                }
              />
            }
          />
          <OptionRow
            id="mod-code-editor-indent"
            highlighted={highlightedId === 'mod-code-editor-indent'}
            label="Indent guides"
            control={
              <SinkToggle
                checked={ce.indentGuides}
                label="Indent guides"
                onChange={(v) =>
                  saveSetting(onUpdateSettings, { modules: { codeEditor: { indentGuides: v } } })
                }
              />
            }
          />
          <OptionRow
            id="mod-code-editor-ws"
            highlighted={highlightedId === 'mod-code-editor-ws'}
            label="Visible whitespace"
            control={
              <SinkToggle
                checked={ce.visibleWhitespace}
                label="Visible whitespace"
                onChange={(v) =>
                  saveSetting(onUpdateSettings, {
                    modules: { codeEditor: { visibleWhitespace: v } },
                  })
                }
              />
            }
          />
        </div>
      );
    }

    if (id === 'file-explorer') {
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <OptionRow
            id="mod-file-explorer-hidden"
            highlighted={highlightedId === 'mod-file-explorer-hidden'}
            label="Show hidden files"
            control={
              <SinkToggle
                checked={modules.fileExplorer.showHiddenFiles}
                label="Show hidden files"
                onChange={(v) =>
                  saveSetting(onUpdateSettings, {
                    modules: { fileExplorer: { showHiddenFiles: v } },
                  })
                }
              />
            }
          />
        </div>
      );
    }

    if (id === 'git') {
      const items: SinkPopupEntry[] = [
        {
          id: 'active',
          label: 'Active session',
          chosen: commitSource === 'active',
          onClick: () => chooseCommitSource('active'),
        },
        ...providerModels.flatMap((m, i): SinkPopupEntry[] => [
          ...(providerModels[i - 1]?.group !== m.group
            ? [{ type: 'section' as const, label: m.group }]
            : []),
          {
            id: m.id,
            label: m.label,
            chosen: commitSource === m.id,
            onClick: () => chooseCommitSource(m.id),
          },
        ]),
      ];
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <OptionRow
            id="mod-git-worktrees"
            highlighted={highlightedId === 'mod-git-worktrees'}
            label="Show worktrees"
            control={
              <SinkToggle
                checked={modules.git.showWorktrees}
                label="Show worktrees"
                onChange={(v) =>
                  saveSetting(onUpdateSettings, { modules: { git: { showWorktrees: v } } })
                }
              />
            }
          />
          <OptionRow
            id="mod-git-commit-msg"
            highlighted={highlightedId === 'mod-git-commit-msg'}
            label="Write commit messages with"
            control={
              <div style={{ position: 'relative', minWidth: 0 }}>
                <SinkPill
                  kind="picker"
                  fit
                  label={commitSourceLabel}
                  title={commitSourceLabel}
                  open={openPicker === 'git-commit-msg'}
                  onClick={() =>
                    setOpenPicker(openPicker === 'git-commit-msg' ? null : 'git-commit-msg')
                  }
                />
                {openPicker === 'git-commit-msg' ? (
                  <div style={{ position: 'absolute', top: 36, right: 0, zIndex: 250 }}>
                    <SinkPopup
                      width={260}
                      maxHeight={280}
                      ariaLabel="Write commit messages with"
                      onClose={() => setOpenPicker(null)}
                      items={items}
                    />
                  </div>
                ) : null}
              </div>
            }
          />
        </div>
      );
    }

    if (id === 'terminal') {
      const term = modules.terminal;
      const idleLabel =
        SHELL_IDLE_OPTIONS.find((o) => o.value === term.shellIdleMinutes)?.label ??
        `${term.shellIdleMinutes} minutes`;
      const limitLabel =
        OUTPUT_LIMIT_OPTIONS.find((o) => o.value === term.outputLimitLines)?.label ??
        `${term.outputLimitLines.toLocaleString('en-US')} lines`;

      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <OptionRow
            id="mod-terminal-size"
            highlighted={highlightedId === 'mod-terminal-size'}
            label="Text size"
            control={
              <StepperControl
                label="Terminal text size"
                valueLabel={`${term.textSize} pt`}
                canDecrement={term.textSize > 9}
                canIncrement={term.textSize < 32}
                onDecrement={() =>
                  saveSetting(onUpdateSettings, {
                    modules: { terminal: { textSize: Math.max(9, term.textSize - 1) } },
                  })
                }
                onIncrement={() =>
                  saveSetting(onUpdateSettings, {
                    modules: { terminal: { textSize: Math.min(32, term.textSize + 1) } },
                  })
                }
              />
            }
          />
          <OptionRow
            id="mod-terminal-idle"
            highlighted={highlightedId === 'mod-terminal-idle'}
            label="Shell idle time"
            control={
              <div style={{ position: 'relative' }}>
                <SinkPill
                  kind="picker"
                  label={idleLabel}
                  open={openPicker === 'term-idle'}
                  onClick={() => setOpenPicker(openPicker === 'term-idle' ? null : 'term-idle')}
                />
                {openPicker === 'term-idle' ? (
                  <div style={{ position: 'absolute', top: 36, right: 0, zIndex: 250 }}>
                    <SinkPopup
                      width={180}
                      ariaLabel="Shell idle time"
                      onClose={() => setOpenPicker(null)}
                      items={SHELL_IDLE_OPTIONS.map((o): SinkPopupEntry => ({
                        id: String(o.value),
                        label: o.label,
                        chosen: term.shellIdleMinutes === o.value,
                        onClick: () => {
                          setOpenPicker(null);
                          saveSetting(onUpdateSettings, {
                            modules: { terminal: { shellIdleMinutes: o.value } },
                          });
                        },
                      }))}
                    />
                  </div>
                ) : null}
              </div>
            }
          />
          <OptionRow
            id="mod-terminal-limit"
            highlighted={highlightedId === 'mod-terminal-limit'}
            label="Output limit"
            control={
              <div style={{ position: 'relative' }}>
                <SinkPill
                  kind="picker"
                  label={limitLabel}
                  open={openPicker === 'term-limit'}
                  onClick={() => setOpenPicker(openPicker === 'term-limit' ? null : 'term-limit')}
                />
                {openPicker === 'term-limit' ? (
                  <div style={{ position: 'absolute', top: 36, right: 0, zIndex: 250 }}>
                    <SinkPopup
                      width={180}
                      ariaLabel="Terminal output limit"
                      onClose={() => setOpenPicker(null)}
                      items={OUTPUT_LIMIT_OPTIONS.map((o): SinkPopupEntry => ({
                        id: String(o.value),
                        label: o.label,
                        chosen: term.outputLimitLines === o.value,
                        onClick: () => {
                          setOpenPicker(null);
                          saveSetting(onUpdateSettings, {
                            modules: { terminal: { outputLimitLines: o.value } },
                          });
                        },
                      }))}
                    />
                  </div>
                ) : null}
              </div>
            }
          />
        </div>
      );
    }

    if (id === 'preview') {
      const prev = modules.preview;
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <OptionRow
            id="mod-preview-reload"
            highlighted={highlightedId === 'mod-preview-reload'}
            label="Auto reload"
            control={
              <SinkToggle
                checked={prev.autoReload}
                label="Auto reload"
                onChange={(v) =>
                  saveSetting(onUpdateSettings, { modules: { preview: { autoReload: v } } })
                }
              />
            }
          />
          <OptionRow
            id="mod-preview-zoom"
            highlighted={highlightedId === 'mod-preview-zoom'}
            label="Zoom"
            control={
              <StepperControl
                label="Preview zoom"
                valueLabel={`${prev.zoom}%`}
                canDecrement={prev.zoom > 50}
                canIncrement={prev.zoom < 200}
                onDecrement={() =>
                  saveSetting(onUpdateSettings, {
                    modules: { preview: { zoom: Math.max(50, prev.zoom - 10) } },
                  })
                }
                onIncrement={() =>
                  saveSetting(onUpdateSettings, {
                    modules: { preview: { zoom: Math.min(200, prev.zoom + 10) } },
                  })
                }
              />
            }
          />
        </div>
      );
    }

    if (id === 'run') {
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <OptionRow
            id="mod-run-size"
            highlighted={highlightedId === 'mod-run-size'}
            label="Text size"
            control={
              <StepperControl
                label="Run text size"
                valueLabel={`${modules.run.textSize} pt`}
                canDecrement={modules.run.textSize > 9}
                canIncrement={modules.run.textSize < 32}
                onDecrement={() =>
                  saveSetting(onUpdateSettings, {
                    modules: { run: { textSize: Math.max(9, modules.run.textSize - 1) } },
                  })
                }
                onIncrement={() =>
                  saveSetting(onUpdateSettings, {
                    modules: { run: { textSize: Math.min(32, modules.run.textSize + 1) } },
                  })
                }
              />
            }
          />
        </div>
      );
    }

    if (id === 'test') {
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <OptionRow
            id="mod-test-size"
            highlighted={highlightedId === 'mod-test-size'}
            label="Text size"
            control={
              <StepperControl
                label="Test text size"
                valueLabel={`${modules.test.textSize} pt`}
                canDecrement={modules.test.textSize > 9}
                canIncrement={modules.test.textSize < 32}
                onDecrement={() =>
                  saveSetting(onUpdateSettings, {
                    modules: { test: { textSize: Math.max(9, modules.test.textSize - 1) } },
                  })
                }
                onIncrement={() =>
                  saveSetting(onUpdateSettings, {
                    modules: { test: { textSize: Math.min(32, modules.test.textSize + 1) } },
                  })
                }
              />
            }
          />
        </div>
      );
    }

    return null;
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '6px 2px 8px' }}>
      {MODULE_IDS.map((moduleId) => {
        const meta = MODULE_REGISTRY[moduleId];
        const isOn = modules.enabled[moduleId];
        const isOpen = meta.hasOptions && expanded[moduleId];
        const panelMeta = meta.panelId ? PANEL_REGISTRY[meta.panelId] : null;
        const showPlaceNote =
          isOn &&
          !!meta.panelId &&
          !!panelMeta?.available &&
          !isPanelPlaced(storedLayout, meta.panelId);
        const isHighlighted = highlightedId === `mod-${moduleId}`;

        return (
          <div
            key={moduleId}
            id={`setting-mod-${moduleId}`}
            style={{
              boxSizing: 'border-box',
              padding: 12,
              background: 'var(--surface-3)',
              borderRadius: 'var(--radius-16)',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
              boxShadow: isHighlighted ? 'inset 0 0 0 2px var(--outline-focus)' : undefined,
            }}
          >
            <div style={{ minHeight: 38, display: 'flex', alignItems: 'center', gap: 12 }}>
              <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
                <span
                  style={{
                    fontSize: 15,
                    lineHeight: '20px',
                    fontWeight: 700,
                    color: 'var(--text-1)',
                  }}
                >
                  {meta.label}
                </span>
                <span
                  style={{
                    fontSize: 13,
                    lineHeight: '18px',
                    color: 'var(--text-3)',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  {meta.description}
                </span>
              </div>

              {meta.hasOptions ? (
                <SinkIconButton
                  icon={isOpen ? 'chevD' : 'chevR'}
                  size="S"
                  tone="quiet"
                  label={`${meta.label} options`}
                  onClick={() => setExpanded((prev) => ({ ...prev, [moduleId]: !prev[moduleId] }))}
                />
              ) : null}

              <SinkToggle
                checked={isOn}
                label={meta.label}
                onChange={(checked) =>
                  void handleToggle(moduleId, checked).catch(reportTo(SAVE_SETTING_FAILED))
                }
              />
            </div>

            {showPlaceNote ? (
              <div
                style={{
                  minHeight: 32,
                  boxSizing: 'border-box',
                  display: 'flex',
                  alignItems: 'center',
                  padding: '6px 10px',
                  background: 'var(--surface-4)',
                  borderRadius: 'var(--radius-10)',
                  fontSize: 13,
                  lineHeight: '18px',
                  color: 'var(--text-2)',
                }}
              >
                Place its Panel with Edit Layout → Add Panel.
              </div>
            ) : null}

            {isOpen ? renderOptions(moduleId) : null}
          </div>
        );
      })}
    </div>
  );
}
