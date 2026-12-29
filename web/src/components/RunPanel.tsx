import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  canRevealPanel,
  type DiscoveredCommand,
  type Project,
  type RunExecutionInfo,
  type SavedRunCommand,
  type SinkSettings,
} from '@sink/shared';
import { api } from '../state/api';
import { registerModuleHooks } from '../state/module-runtime';
import { useSink } from '../state/store';
import { joinOutput } from '../lib/join-output';
import {
  requestOpenFile,
  requestOpenPreview,
  runOutputTopic,
  runUpdatedTopic,
} from '../state/workspace-events';
import { CommandOutputView } from './CommandOutputView';
import { withRunHeader } from './run-state';
import { useEditLayout } from './layout/EditLayoutContext';
import {
  SinkDialog,
  SinkEmptyState,
  SinkIcon,
  SinkIconButton,
  SinkPanelHeader,
  SinkPill,
  SinkPopup,
  SinkTabs,
  SinkTextField,
  SinkTooltip,
  type SinkPopupEntry,
} from './primitives';
import { PANEL_PAD } from './panelPadding';
import { reportError, reportTo } from '../lib/report-error';

let cachedRuns: RunExecutionInfo[] = [];

registerModuleHooks('run', {
  getBlockers: () =>
    cachedRuns
      .filter((r) => r.state === 'starting' || r.state === 'running')
      .map((r) => ({
        kind: 'running_work',
        moduleId: 'run',
        label: r.label,
        detail: r.cwd,
      })),
  onTurnOff: async () => {
    await api.stopAllRuns();
    cachedRuns = [];
  },
});

const SAVE_COMMANDS_FAILED = 'Could not save the Run commands';

export interface RunPanelProps {
  project: Project | null;
  settings: SinkSettings;
  onOpenProjectAction: () => void;
}

export function RunPanel({ project, settings, onOpenProjectAction }: RunPanelProps) {
  const sink = useSink();
  const edit = useEditLayout();
  const projectId = project?.id ?? null;

  const [savedCommands, setSavedCommands] = useState<SavedRunCommand[]>([]);
  const [discovered, setDiscovered] = useState<DiscoveredCommand[]>([]);
  const [selectedCmdId, setSelectedCmdId] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);

  const [executions, setExecutions] = useState<RunExecutionInfo[]>(cachedRuns);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [outputsByRun, setOutputsByRun] = useState<Record<string, string>>({});

  // Add / edit command dialog
  const [cmdDialog, setCmdDialog] = useState<{
    mode: 'add' | 'edit';
    id?: string;
    label: string;
    command: string;
    isDefault: boolean;
  } | null>(null);

  const pickerRef = useRef<HTMLDivElement | null>(null);

  // Load saved commands for active project
  useEffect(() => {
    if (!projectId) {
      setSavedCommands([]);
      setDiscovered([]);
      setSelectedCmdId(null);
      return;
    }
    let cancelled = false;
    void api
      .getProjectCommands(projectId)
      .then((res) => {
        if (cancelled) return;
        setSavedCommands(res.config.runCommands);
        const def =
          res.config.runCommands.find((c) => c.isDefault) ?? res.config.runCommands[0] ?? null;
        setSelectedCmdId(def?.id ?? null);
      })
      .catch((err) => {
        if (!cancelled) reportError('Could not load the Run commands', err);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  // Runs that wrote something this Panel never got: before it was opened, or while the connection was lost.
  const [incomplete, setIncomplete] = useState<ReadonlySet<string>>(new Set());

  // Sync running executions and live output
  useEffect(() => {
    let cancelled = false;
    void api
      .listRunExecutions()
      .then((res) => {
        if (!cancelled) {
          cachedRuns = res.executions;
          setIncomplete(new Set(res.executions.map((e) => e.id)));
          setExecutions(res.executions);
        }
      })
      .catch((err) => {
        if (!cancelled) reportError('Could not load the running commands', err);
      });

    const unsubRuns = runUpdatedTopic.subscribe((list) => {
      cachedRuns = list;
      setExecutions(list);
    });
    const unsubOut = runOutputTopic.subscribe((ev) => {
      setOutputsByRun((prev) => ({
        ...prev,
        [ev.runId]: (prev[ev.runId] ?? '') + ev.chunk,
      }));
    });
    return () => {
      cancelled = true;
      unsubRuns();
      unsubOut();
    };
  }, [sink.connectedAgain]);

  const projectRuns = useMemo(
    () => (projectId ? executions.filter((e) => e.projectId === projectId) : []),
    [executions, projectId],
  );

  const effectiveRunId = useMemo(() => {
    if (activeRunId && projectRuns.some((r) => r.id === activeRunId)) return activeRunId;
    return projectRuns[0]?.id ?? null;
  }, [activeRunId, projectRuns]);

  const activeRun = useMemo(
    () => projectRuns.find((r) => r.id === effectiveRunId) ?? null,
    [projectRuns, effectiveRunId],
  );

  // Load the whole output when selecting a run whose output isn't here, or not all of it
  const outputMissing =
    effectiveRunId !== null &&
    (!(effectiveRunId in outputsByRun) || incomplete.has(effectiveRunId));
  useEffect(() => {
    if (!effectiveRunId || !outputMissing) return;
    let cancelled = false;
    let meanwhile = '';
    const unsub = runOutputTopic.subscribe((ev) => {
      if (ev.runId === effectiveRunId) meanwhile += ev.chunk;
    });
    void api
      .getRunOutput(effectiveRunId)
      .then((res) => {
        if (!cancelled) {
          setIncomplete((prev) => new Set([...prev].filter((id) => id !== effectiveRunId)));
          const output = joinOutput(res.output, meanwhile);
          setOutputsByRun((prev) => ({ ...prev, [effectiveRunId]: output }));
        }
      })
      .catch((err) => {
        if (!cancelled) reportError('Could not load the command’s output', err);
      });
    return () => {
      cancelled = true;
      unsub();
    };
  }, [effectiveRunId, outputMissing, incomplete]);

  // Discover commands ONLY when the command picker opens (`RUN.md` line 13)
  const openPicker = useCallback(() => {
    setPickerOpen((prev) => {
      const next = !prev;
      if (next && projectId) {
        void api
          .getProjectCommands(projectId, { discover: true })
          .then((res) => {
            setSavedCommands(res.config.runCommands);
            setDiscovered(res.discovered);
          })
          .catch(reportTo('Could not look for commands in the project'));
      }
      return next;
    });
  }, [projectId]);

  const selectedCommand = useMemo(
    () =>
      savedCommands.find((c) => c.id === selectedCmdId) ??
      savedCommands.find((c) => c.isDefault) ??
      savedCommands[0] ??
      null,
    [savedCommands, selectedCmdId],
  );

  const handleStart = useCallback(async () => {
    if (!projectId) return;
    const cmd = selectedCommand;
    if (!cmd) {
      setCmdDialog({ mode: 'add', label: '', command: '', isDefault: true });
      return;
    }
    try {
      const res = await api.startRun({
        projectId,
        command: cmd.command,
        label: cmd.label,
        commandId: cmd.id,
      });
      setActiveRunId(res.execution.id);
      if (!res.alreadyRunning) {
        setOutputsByRun((prev) => ({
          ...prev,
          [res.execution.id]: withRunHeader(prev[res.execution.id], cmd.command),
        }));
      }
    } catch (err) {
      sink.pushToast({
        tone: 'error',
        title: 'Could not start command',
        body: err instanceof Error ? err.message : undefined,
      });
    }
  }, [projectId, selectedCommand, sink]);

  const handleSaveCommandDialog = useCallback(async () => {
    if (!projectId || !cmdDialog || !cmdDialog.command.trim()) return;
    const nextList = [...savedCommands];
    if (cmdDialog.isDefault) {
      for (const c of nextList) c.isDefault = false;
    }
    if (cmdDialog.mode === 'edit' && cmdDialog.id) {
      const idx = nextList.findIndex((c) => c.id === cmdDialog.id);
      if (idx !== -1) {
        nextList[idx] = {
          ...nextList[idx],
          label: cmdDialog.label.trim() || cmdDialog.command.trim(),
          command: cmdDialog.command.trim(),
          isDefault: cmdDialog.isDefault,
        };
      }
    } else {
      nextList.push({
        id: `cmd-${Date.now().toString(36)}`,
        label: cmdDialog.label.trim() || cmdDialog.command.trim(),
        command: cmdDialog.command.trim(),
        isDefault: cmdDialog.isDefault || nextList.length === 0,
      });
    }
    setCmdDialog(null);
    const res = await api.saveProjectRunCommands(projectId, nextList);
    setSavedCommands(res.config.runCommands);
    const picked = res.config.runCommands[res.config.runCommands.length - 1];
    if (picked) setSelectedCmdId(picked.id);
  }, [projectId, cmdDialog, savedCommands]);

  const codeEditorEnabled = settings.modules.enabled['code-editor'] !== false;
  const canOpenCodeEditor =
    codeEditorEnabled && canRevealPanel(edit.storedLayout, 'code-editor', settings.modules.enabled);

  const previewEnabled = settings.modules.enabled.preview !== false;
  const canOpenPreview =
    previewEnabled && canRevealPanel(edit.storedLayout, 'preview', settings.modules.enabled);

  if (!project) {
    return (
      <div style={{ width: '100%', height: '100%', padding: PANEL_PAD, boxSizing: 'border-box' }}>
        <SinkEmptyState
          title="No project open"
          line="Open a project to run saved commands."
          action="New project"
          onAction={onOpenProjectAction}
        />
      </div>
    );
  }

  const isRunningActive = activeRun?.state === 'running' || activeRun?.state === 'starting';

  // Build command list popup items (`run.py` lines 58–61)
  const popupItems: SinkPopupEntry[] = [];
  if (savedCommands.length > 0) {
    popupItems.push({ type: 'section', label: 'Saved' });
    for (const c of savedCommands) {
      popupItems.push({
        id: `saved:${c.id}`,
        label: c.label,
        shortcut: c.isDefault ? 'Default' : undefined,
        chosen: c.id === selectedCommand?.id,
        onClick: () => {
          setSelectedCmdId(c.id);
          setPickerOpen(false);
        },
      });
    }
  }
  const unsavedDiscovered = discovered.filter(
    (d) => !savedCommands.some((s) => s.command === d.command),
  );
  if (unsavedDiscovered.length > 0) {
    popupItems.push({ type: 'section', label: 'Found in this project' });
    for (const d of unsavedDiscovered) {
      popupItems.push({
        id: `found:${d.command}`,
        label: d.label,
        shortcut: d.source,
        onClick: () => {
          setPickerOpen(false);
          if (!projectId) return;
          const next: SavedRunCommand[] = [
            ...savedCommands,
            {
              id: `cmd-${Date.now().toString(36)}`,
              label: d.label,
              command: d.command,
              isDefault: savedCommands.length === 0,
            },
          ];
          api
            .saveProjectRunCommands(projectId, next)
            .then((res) => {
              setSavedCommands(res.config.runCommands);
              const added = res.config.runCommands.find((c) => c.command === d.command);
              if (added) setSelectedCmdId(added.id);
            })
            .catch(reportTo(SAVE_COMMANDS_FAILED));
        },
      });
    }
  }
  popupItems.push({
    id: 'add-cmd',
    label: 'Add command',
    icon: 'plus',
    onClick: () => {
      setPickerOpen(false);
      setCmdDialog({
        mode: 'add',
        label: '',
        command: '',
        isDefault: savedCommands.length === 0,
      });
    },
  });
  if (selectedCommand) {
    popupItems.push({
      id: 'edit-cmd',
      label: `Edit "${selectedCommand.label}"`,
      icon: 'pencil',
      onClick: () => {
        setPickerOpen(false);
        setCmdDialog({
          mode: 'edit',
          id: selectedCommand.id,
          label: selectedCommand.label,
          command: selectedCommand.command,
          isDefault: Boolean(selectedCommand.isDefault),
        });
      },
    });
    popupItems.push({
      id: 'remove-cmd',
      label: `Remove "${selectedCommand.label}"`,
      icon: 'trash',
      danger: true,
      onClick: () => {
        setPickerOpen(false);
        if (!projectId) return;
        const next = savedCommands.filter((c) => c.id !== selectedCommand.id);
        api
          .saveProjectRunCommands(projectId, next)
          .then((res) => {
            setSavedCommands(res.config.runCommands);
            setSelectedCmdId(res.config.runCommands[0]?.id ?? null);
          })
          .catch(reportTo(SAVE_COMMANDS_FAILED));
      },
    });
  }

  return (
    <div
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        padding: PANEL_PAD,
        boxSizing: 'border-box',
        overflow: 'hidden',
        minWidth: 0,
        minHeight: 0,
      }}
    >
      <SinkPanelHeader title="Run" context={project.name} />

      {/* Controls (`run.py` lines 27–33) */}
      <div
        ref={pickerRef}
        style={{
          position: 'relative',
          display: 'flex',
          alignItems: 'center',
          gap: 4,
          flexShrink: 0,
          minWidth: 0,
        }}
      >
        <SinkPill
          kind="picker"
          fit
          label={selectedCommand?.label ?? 'Choose command'}
          open={pickerOpen}
          onClick={openPicker}
        />
        <SinkTooltip label="Start">
          <SinkIconButton icon="run" size="M" label="Start" onClick={() => void handleStart()} />
        </SinkTooltip>
        <SinkTooltip label="Stop">
          <SinkIconButton
            icon="stop"
            size="M"
            label="Stop"
            disabled={!isRunningActive || !activeRun}
            onClick={() => {
              if (activeRun)
                api.stopRun(activeRun.id).catch(reportTo('Could not stop the command'));
            }}
          />
        </SinkTooltip>
        <SinkTooltip label="Restart">
          <SinkIconButton
            icon="retry"
            size="M"
            label="Restart"
            disabled={!activeRun}
            onClick={() => {
              if (!activeRun) return;
              api
                .restartRun(activeRun.id)
                .then((res) => {
                  setActiveRunId(res.execution.id);
                  setOutputsByRun((prev) => ({
                    ...prev,
                    [res.execution.id]: withRunHeader(
                      prev[res.execution.id],
                      res.execution.command,
                    ),
                  }));
                })
                .catch(reportTo('Could not restart the command'));
            }}
          />
        </SinkTooltip>

        {pickerOpen ? (
          <div style={{ position: 'absolute', left: 0, top: 36, zIndex: 40 }}>
            <SinkPopup items={popupItems} width={320} onClose={() => setPickerOpen(false)} />
          </div>
        ) : null}
      </div>

      {/* Strip of running / ended executions (`run.py` lines 35–36, 53–57) */}
      {projectRuns.length > 0 ? (
        <div style={{ flexShrink: 0, overflow: 'hidden' }}>
          <SinkTabs
            kind="file"
            items={projectRuns.map((r) => {
              const running = r.state === 'starting' || r.state === 'running';
              const succeeded = r.state === 'succeeded';
              const failed = r.state === 'failed' || r.state === 'failed_to_start';
              return {
                id: r.id,
                label: r.label,
                text: r.label,
                selected: r.id === effectiveRunId,
                dot: running,
                icon: running ? undefined : succeeded ? 'check' : failed ? 'x' : 'stop',
                iconSize: 12,
                iconColor: failed ? 'var(--failed)' : 'var(--text-3)',
                closeable: !running,
              };
            })}
            onSelect={(id) => setActiveRunId(id)}
            onClose={(id) => void api.dismissRun(id).catch(reportTo('Could not close the run'))}
          />
        </div>
      ) : null}

      {/* Output area or Empty state */}
      {activeRun ? (
        <CommandOutputView
          key={activeRun.id}
          output={outputsByRun[activeRun.id] ?? ''}
          fontSize={settings.modules.run.textSize || 12}
          banner={
            activeRun.state === 'failed_to_start' ? (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 8,
                  marginBottom: 8,
                  fontFamily: 'var(--font-sans)',
                  fontSize: 13,
                  lineHeight: 1.5,
                  color: 'var(--text-1)',
                }}
              >
                <span style={{ display: 'inline-flex', marginTop: 3 }}>
                  <SinkIcon icon="x" size={14} color="var(--failed)" />
                </span>
                <span>{activeRun.errorMessage || `${activeRun.label} failed to start.`}</span>
              </div>
            ) : activeRun.state === 'succeeded' ||
              activeRun.state === 'failed' ||
              activeRun.state === 'stopped' ? (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  marginBottom: 8,
                  fontFamily: 'var(--font-sans)',
                  fontSize: 12,
                  color:
                    activeRun.state === 'failed'
                      ? 'var(--failed)'
                      : activeRun.state === 'succeeded'
                        ? 'var(--connected)'
                        : 'var(--text-3)',
                }}
              >
                <span>
                  {activeRun.state === 'succeeded'
                    ? `${activeRun.label} ended (succeeded).`
                    : activeRun.state === 'failed'
                      ? `${activeRun.label} ended with exit code ${activeRun.exitCode ?? 1}.`
                      : `${activeRun.label} stopped.`}
                </span>
              </div>
            ) : null
          }
          onOpenFile={
            canOpenCodeEditor
              ? (filePath, line, column) => {
                  edit.revealPanelById('code-editor');
                  requestOpenFile({
                    projectId: project.id,
                    path: filePath,
                    line,
                    column,
                    target: 'code-editor',
                  });
                }
              : undefined
          }
          onOpenPreviewUrl={
            canOpenPreview
              ? (url) => {
                  edit.revealPanelById('preview');
                  requestOpenPreview({ projectId: project.id, url });
                }
              : undefined
          }
        />
      ) : (
        <div style={{ flex: 1, display: 'flex', minHeight: 0 }}>
          <SinkEmptyState
            title="Nothing running"
            line="Choose a command and press Start to run it in this folder."
            action={selectedCommand ? `Start ${selectedCommand.label}` : 'Add command'}
            onAction={() => void handleStart()}
          />
        </div>
      )}

      {/* Add / Edit Command Dialog */}
      <SinkDialog
        open={Boolean(cmdDialog)}
        kind="confirm"
        title={cmdDialog?.mode === 'edit' ? 'Edit command' : 'Add command'}
        okLabel="Save"
        okDisabled={!cmdDialog?.command.trim()}
        onCancel={() => setCmdDialog(null)}
        onConfirm={() => void handleSaveCommandDialog().catch(reportTo(SAVE_COMMANDS_FAILED))}
      >
        {cmdDialog ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ fontSize: 13, color: 'var(--text-3)' }}>Command</span>
              <SinkTextField
                value={cmdDialog.command}
                onChange={(v) => setCmdDialog((p) => (p ? { ...p, command: v } : p))}
                placeholder="npm run dev"
                mono
                surface="popup"
                autoFocus
              />
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ fontSize: 13, color: 'var(--text-3)' }}>Name (optional)</span>
              <SinkTextField
                value={cmdDialog.label}
                onChange={(v) => setCmdDialog((p) => (p ? { ...p, label: v } : p))}
                placeholder="Dev server"
                surface="popup"
              />
            </div>
            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                fontSize: 13,
                color: 'var(--text-2)',
                cursor: 'pointer',
              }}
            >
              <input
                type="checkbox"
                checked={cmdDialog.isDefault}
                onChange={(e) =>
                  setCmdDialog((p) => (p ? { ...p, isDefault: e.target.checked } : p))
                }
              />
              <span>Default command</span>
            </label>
          </div>
        ) : null}
      </SinkDialog>
    </div>
  );
}
