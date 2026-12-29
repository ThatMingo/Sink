import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  canRevealPanel,
  type DiscoveredCommand,
  type Project,
  type SinkSettings,
  type TestExecutionInfo,
} from '@sink/shared';
import { api } from '../state/api';
import { registerModuleHooks } from '../state/module-runtime';
import { useSink } from '../state/store';
import { joinOutput } from '../lib/join-output';
import {
  askAgentSnippetTopic,
  requestOpenFile,
  testOutputTopic,
  testUpdatedTopic,
} from '../state/workspace-events';
import { CommandOutputView, stripAnsi } from './CommandOutputView';
import { applyStartedTest } from './run-state';
import { useEditLayout } from './layout/EditLayoutContext';
import {
  SinkButton,
  SinkDialog,
  SinkEmptyState,
  SinkIcon,
  SinkIconButton,
  SinkPanelHeader,
  SinkPill,
  SinkPopup,
  SinkTextField,
  SinkTooltip,
  type SinkPopupEntry,
} from './primitives';
import { PANEL_PAD } from './panelPadding';
import { errorText, reportError, reportTo } from '../lib/report-error';

const runningTestsByProject = new Map<string, TestExecutionInfo>();

registerModuleHooks('test', {
  getBlockers: () =>
    [...runningTestsByProject.values()]
      .filter((t) => t.state === 'running')
      .map((t) => ({
        kind: 'running_work',
        moduleId: 'test',
        label: t.command,
        detail: t.cwd,
      })),
  onTurnOff: async () => {
    await api.stopAllTests();
    runningTestsByProject.clear();
  },
});

export interface TestPanelProps {
  project: Project | null;
  settings: SinkSettings;
  onOpenProjectAction: () => void;
}

function formatClock(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
}

function formatDuration(ms?: number): string {
  if (ms === undefined || !Number.isFinite(ms)) return '';
  const sec = Math.max(0, Math.round(ms / 1000));
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${min}m ${rem}s`;
}

export function TestPanel({ project, settings, onOpenProjectAction }: TestPanelProps) {
  const sink = useSink();
  const edit = useEditLayout();
  const projectId = project?.id ?? null;

  const [testCommand, setTestCommand] = useState<string>('');
  const [discovered, setDiscovered] = useState<DiscoveredCommand[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [customDialogOpen, setCustomDialogOpen] = useState(false);
  const [customSaving, setCustomSaving] = useState(false);
  const [customProblem, setCustomProblem] = useState('');
  const [customCmdDraft, setCustomCmdDraft] = useState('');

  const [execution, setExecution] = useState<TestExecutionInfo | null>(null);
  const [output, setOutput] = useState('');
  const [elapsedTick, setElapsedTick] = useState(0);

  // Load saved test command & last execution when project changes
  useEffect(() => {
    if (!projectId) {
      setTestCommand('');
      setExecution(null);
      setOutput('');
      return;
    }
    let cancelled = false;
    let meanwhile = '';
    void Promise.all([api.getProjectCommands(projectId), api.getTestExecution(projectId)])
      .then(([cmds, exec]) => {
        if (cancelled) return;
        setTestCommand(cmds.config.testCommand ?? '');
        setExecution(exec.execution);
        setOutput(joinOutput(exec.output, meanwhile));
        if (exec.execution?.state === 'running') {
          runningTestsByProject.set(projectId, exec.execution);
        } else {
          runningTestsByProject.delete(projectId);
        }
      })
      .catch((err) => {
        if (!cancelled) reportError('Could not load the Test Panel', err);
      });

    const unsubUpd = testUpdatedTopic.subscribe((ex) => {
      if (ex.state === 'running') runningTestsByProject.set(ex.projectId, ex);
      else runningTestsByProject.delete(ex.projectId);
      if (ex.projectId === projectId) {
        setExecution(ex);
      }
    });
    const unsubOut = testOutputTopic.subscribe((ev) => {
      if (ev.projectId === projectId) {
        meanwhile += ev.chunk;
        setOutput((prev) => prev + ev.chunk);
      }
    });

    return () => {
      cancelled = true;
      unsubUpd();
      unsubOut();
    };
  }, [projectId, sink.connectedAgain]);

  // Live 1s elapsed timer while running
  useEffect(() => {
    if (execution?.state !== 'running') return;
    const t = setInterval(() => setElapsedTick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [execution?.state]);

  const openPicker = useCallback(() => {
    setPickerOpen((prev) => {
      const next = !prev;
      if (next && projectId) {
        void api
          .getProjectCommands(projectId, { discover: true })
          .then((res) => setDiscovered(res.discovered))
          .catch(reportTo('Could not look for test commands in the project'));
      }
      return next;
    });
  }, [projectId]);

  const shownProjectRef = useRef(projectId);
  shownProjectRef.current = projectId;

  /** Saved first, then shown: a command that couldn't be saved is never the one Run tests runs. */
  const saveTestCommand = useCallback(
    async (cmd: string) => {
      if (!projectId) return;
      const saved = await api.saveProjectTestCommand(projectId, cmd);
      if (shownProjectRef.current === projectId) setTestCommand(saved.config.testCommand ?? '');
    },
    [projectId],
  );

  const saveCustomCommand = async () => {
    const cmd = customCmdDraft.trim();
    if (!cmd || customSaving) return;
    setCustomSaving(true);
    setCustomProblem('');
    try {
      await saveTestCommand(cmd);
      setCustomDialogOpen(false);
    } catch (err) {
      setCustomProblem(errorText(err) ?? 'Sink could not save it.');
    } finally {
      setCustomSaving(false);
    }
  };

  const handleRunTests = useCallback(async () => {
    if (!projectId) return;
    if (!testCommand.trim()) {
      setCustomCmdDraft('npm test');
      setCustomProblem('');
      setCustomDialogOpen(true);
      return;
    }
    try {
      setOutput('');
      const res = await api.startTest(projectId, testCommand.trim());
      setExecution((current) => applyStartedTest(current, res.execution));
    } catch (err) {
      sink.pushToast({
        tone: 'error',
        title: 'Could not start tests',
        body: err instanceof Error ? err.message : undefined,
      });
    }
  }, [projectId, testCommand, sink]);

  const handleAskAgent = useCallback(() => {
    const clean = stripAnsi(output).trim();
    const tail = clean.length > 8000 ? clean.slice(clean.length - 8000) : clean;
    const snippet = `The test command \`${execution?.command || testCommand}\` failed:\n\`\`\`\n${tail}\n\`\`\``;
    askAgentSnippetTopic.emit({ text: snippet });
    edit.revealPanelById('chat');
  }, [output, execution?.command, testCommand, edit]);

  const codeEditorEnabled = settings.modules.enabled['code-editor'] !== false;
  const canOpenCodeEditor =
    codeEditorEnabled && canRevealPanel(edit.storedLayout, 'code-editor', settings.modules.enabled);

  const runningDurationMs = useMemo(() => {
    void elapsedTick;
    if (execution?.state !== 'running') return execution?.durationMs;
    const start = Date.parse(execution.startedAt);
    return Number.isFinite(start) ? Math.max(0, Date.now() - start) : 0;
  }, [execution, elapsedTick]);

  if (!project) {
    return (
      <div style={{ width: '100%', height: '100%', padding: PANEL_PAD, boxSizing: 'border-box' }}>
        <SinkEmptyState
          title="No project open"
          line="Open a project to run its test command."
          action="New project"
          onAction={onOpenProjectAction}
        />
      </div>
    );
  }

  const isRunning = execution?.state === 'running';
  // RUN.md: Run tests is grayed out while a run is going; with no test command there is nothing to run yet.
  const runTestsReason = isRunning
    ? 'A test run is going in this folder.'
    : !testCommand.trim()
      ? 'Set the test command first.'
      : undefined;

  const popupItems: SinkPopupEntry[] = [];
  if (discovered.length > 0) {
    popupItems.push({ type: 'section', label: 'Found in this project' });
    for (const d of discovered) {
      popupItems.push({
        id: `d:${d.command}`,
        label: d.label,
        shortcut: d.source,
        chosen: d.command === testCommand,
        onClick: () => {
          setPickerOpen(false);
          void saveTestCommand(d.command).catch(reportTo('Could not save the test command'));
        },
      });
    }
  }
  popupItems.push({
    id: 'custom',
    label: 'Set custom command…',
    icon: 'pencil',
    onClick: () => {
      setPickerOpen(false);
      setCustomCmdDraft(testCommand || 'npm test');
      setCustomProblem('');
      setCustomDialogOpen(true);
    },
  });

  // Result banner matching `test.py` lines 28–50
  const renderResultCard = () => {
    if (!execution || execution.state === 'idle') return null;

    let mark: React.ReactNode;
    let title: string;
    let line: string;
    let showAskAgent = false;

    if (execution.state === 'running') {
      mark = <SinkIcon icon="spin" size={20} color="var(--text-2)" spin />;
      title = 'Running';
      line = `started ${formatClock(execution.startedAt)} · ${formatDuration(runningDurationMs)}`;
    } else if (execution.state === 'passed') {
      mark = (
        <span
          style={{
            width: 20,
            height: 20,
            flexShrink: 0,
            borderRadius: '50%',
            background: 'var(--connected)',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <SinkIcon icon="check" size={12} color="var(--surface-0)" />
        </span>
      );
      title = 'Passed';
      line = `${formatClock(execution.endedAt)} · ${formatDuration(execution.durationMs)}`;
    } else if (execution.state === 'stopped') {
      mark = (
        <span
          style={{
            width: 20,
            height: 20,
            flexShrink: 0,
            borderRadius: '50%',
            background: 'var(--surface-5)',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <SinkIcon icon="stop" size={12} color="var(--text-1)" />
        </span>
      );
      title = 'Stopped';
      line = `${formatClock(execution.endedAt)} · ${formatDuration(execution.durationMs)}`;
    } else {
      mark = (
        <span
          style={{
            width: 20,
            height: 20,
            flexShrink: 0,
            borderRadius: '50%',
            background: 'var(--failed)',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <SinkIcon icon="x" size={12} color="var(--surface-0)" />
        </span>
      );
      title = execution.state === 'failed_to_start' ? 'Failed to start' : 'Failed';
      line =
        execution.state === 'failed_to_start' && execution.errorMessage
          ? execution.errorMessage
          : `${formatClock(execution.endedAt)} · ${formatDuration(execution.durationMs)}`;
      showAskAgent = execution.state === 'failed';
    }

    return (
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          padding: 12,
          background: 'var(--surface-3)',
          borderRadius: 'var(--radius-16)',
          flexShrink: 0,
        }}
      >
        {mark}
        <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
          <span style={{ fontWeight: 700, fontSize: 14, color: 'var(--text-1)' }}>{title}</span>
          <span style={{ fontSize: 12, color: 'var(--text-3)' }}>{line}</span>
        </div>
        {showAskAgent ? (
          <SinkButton
            kind="secondary"
            size="M"
            surface="popup"
            label="Ask Agent"
            onClick={handleAskAgent}
          />
        ) : null}
      </div>
    );
  };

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
      <SinkPanelHeader title="Test" context={project.name} />

      {/* Controls (`test.py` lines 21–26) */}
      <div
        style={{
          position: 'relative',
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          flexShrink: 0,
          minWidth: 0,
        }}
      >
        <SinkPill
          kind="picker"
          fit
          label={testCommand || 'Set test command'}
          open={pickerOpen}
          onClick={openPicker}
        />
        <span style={{ flex: 1 }} />
        <SinkTooltip label={runTestsReason}>
          <SinkButton
            kind="main"
            size="M"
            label="Run tests"
            disabled={Boolean(runTestsReason)}
            onClick={() => void handleRunTests()}
          />
        </SinkTooltip>
        <SinkTooltip label="Stop">
          <SinkIconButton
            icon="stop"
            size="M"
            label="Stop"
            disabled={!isRunning}
            onClick={() => {
              if (projectId)
                void api.stopTest(projectId).catch(reportTo('Could not stop the tests'));
            }}
          />
        </SinkTooltip>

        {pickerOpen ? (
          <div style={{ position: 'absolute', left: 0, top: 38, zIndex: 40 }}>
            <SinkPopup items={popupItems} width={300} onClose={() => setPickerOpen(false)} />
          </div>
        ) : null}
      </div>

      {renderResultCard()}

      {execution ? (
        <CommandOutputView
          key={execution.id}
          output={output}
          fontSize={settings.modules.test.textSize || 12}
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
        />
      ) : (
        <div style={{ flex: 1, display: 'flex', minHeight: 0 }}>
          <SinkEmptyState
            title="No test run yet"
            line="Set the project’s test command and press Run tests."
            action={testCommand ? 'Run tests' : 'Set test command'}
            onAction={() => (testCommand.trim() ? void handleRunTests() : openPicker())}
          />
        </div>
      )}

      {/* Custom Test Command Dialog */}
      <SinkDialog
        open={customDialogOpen}
        kind="confirm"
        title="Test command"
        okLabel="Save"
        okDisabled={!customCmdDraft.trim() || customSaving}
        onCancel={() => setCustomDialogOpen(false)}
        onConfirm={() => void saveCustomCommand()}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span style={{ fontSize: 13, color: 'var(--text-3)' }}>Command</span>
          <SinkTextField
            value={customCmdDraft}
            onChange={setCustomCmdDraft}
            placeholder="npm test"
            mono
            surface="popup"
            autoFocus
            onKeyDown={(e) => {
              if (e.key === 'Enter' && customCmdDraft.trim()) {
                e.preventDefault();
                void saveCustomCommand();
              }
            }}
          />
          {customProblem ? (
            <span role="alert" style={{ fontSize: 13, color: 'var(--failed)' }}>
              Not saved: {customProblem}
            </span>
          ) : null}
        </div>
      </SinkDialog>
    </div>
  );
}
