import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  rowsOfServer,
  statsServers,
  type GitChangedFile,
  type GitCommitSummary,
  type GitStatusResponse,
  type Project,
  type Session,
  type Turn,
} from '@sink/shared';
import { serverStateTitle, serverStateWord, useServerStats } from '../lib/server-stats';
import { api } from '../state/api';
import type { PhoneTranscriptState } from '../state/phone-transcript';
import { useSink } from '../state/store';
import { gitChangedTopic } from '../state/workspace-events';
import { PlanPanel, sessionSub } from './PlanPanel';
import { SinkEmptyState, SinkIcon, SinkIconButton, SinkPill, SinkPopup } from './primitives';
import { StatsNotice } from './server-stats/ServerStatsPanel';
import { StatsRows } from './server-stats/StatsRows';
import { UsageCard, usageSourceKey, useUsage } from './UsagePanel';
import { PhoneBackButton } from './PhoneBackButton';
import '../styles/phone-readonly-views.css';

const VIEWS = {
  git: { label: 'Git status', icon: 'branch' },
  stats: { label: 'Server Stats', icon: 'monitor' },
  usage: { label: 'Usage', icon: 'usage' },
  plan: { label: 'Plan', icon: 'plan' },
} as const;

export type PhoneView = keyof typeof VIEWS;

export function PhoneViewsMenu({
  hasSession,
  onOpen,
  onSearch,
}: {
  hasSession: boolean;
  onOpen: (view: PhoneView) => void;
  onSearch?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);
  const views: PhoneView[] = hasSession
    ? ['git', 'stats', 'usage', 'plan']
    : ['git', 'stats', 'usage'];
  const select = (action: () => void) => {
    anchor.current?.querySelector('button')?.blur();
    setOpen(false);
    action();
  };

  return (
    <div ref={anchor} className="sink-phone-views-trigger">
      <SinkIconButton
        icon="moreVertical"
        size="B"
        label="More views"
        aria-haspopup="menu"
        aria-expanded={open}
        active={open}
        onClick={() => setOpen((value) => !value)}
      />
      {open && (
        <SinkPopup
          width={208}
          ariaLabel="More views"
          anchor={anchor.current}
          style={{ translate: 'calc(-1 * env(safe-area-inset-right, 0px))' }}
          onClose={() => setOpen(false)}
          items={[
            ...(onSearch
              ? [
                  {
                    id: 'search',
                    label: 'Search',
                    icon: 'search' as const,
                    onClick: () => select(onSearch),
                  },
                ]
              : []),
            ...views.map((view) => ({
              ...VIEWS[view],
              id: view,
              onClick: () => select(() => onOpen(view)),
            })),
          ]}
        />
      )}
    </div>
  );
}

export function PhoneReadOnlyView({
  view,
  project,
  session,
  turns,
  transcript,
  onBack,
}: {
  view: PhoneView;
  project: Project;
  session: Session | null;
  turns: Turn[];
  transcript: PhoneTranscriptState;
  onBack: () => void;
}) {
  const { settings, wsState } = useSink();
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    element?.querySelector('h1')?.focus();
    return () => element?.close();
  }, []);

  return (
    <dialog
      ref={dialog}
      className="sink-phone-readonly"
      aria-labelledby="sink-phone-readonly-title"
      onCancel={(event) => {
        event.preventDefault();
        onBack();
      }}
    >
      {view === 'stats' && settings.modules.enabled['server-stats'] ? (
        <PhoneServerStats onBack={onBack} />
      ) : view === 'usage' ? (
        <PhoneUsage onBack={onBack} />
      ) : (
        <PhoneViewLayout title={VIEWS[view].label} onBack={onBack}>
          {view === 'git' &&
            (settings.modules.enabled.git ? (
              <PhoneGitStatus key={project.id} project={project} />
            ) : (
              <SinkEmptyState
                title="Git is Off"
                line="Turn it on in Settings → Modules on the desktop."
              />
            ))}
          {view === 'stats' && (
            <SinkEmptyState
              title="Server Stats is Off"
              line="Turn it on in Settings → Modules on the desktop."
            />
          )}
          {view === 'plan' && (
            <>
              <p className="sink-phone-readonly-sub">{sessionSub(session, settings)}</p>
              {transcript.ready ? (
                <PlanPanel
                  phone
                  session={session}
                  turns={turns}
                  settings={settings}
                  earlierPlan={transcript.earlierPlan}
                />
              ) : transcript.error ? (
                <SinkEmptyState
                  title="Could not load the plan"
                  action="Retry"
                  actionMinSize="B"
                  onAction={transcript.retry}
                />
              ) : (
                <SinkEmptyState
                  title={wsState === 'connected' ? 'Loading plan…' : 'Waiting for Sink…'}
                />
              )}
            </>
          )}
        </PhoneViewLayout>
      )}
    </dialog>
  );
}

function PhoneViewLayout({
  title,
  onBack,
  trailing,
  children,
}: {
  title: string;
  onBack: () => void;
  trailing?: ReactNode;
  children: ReactNode;
}) {
  return (
    <>
      <header className="sink-phone-title-bar sink-phone-readonly-header">
        <PhoneBackButton onClick={onBack} />
        <h1 id="sink-phone-readonly-title" tabIndex={-1}>
          {title}
        </h1>
        {trailing}
      </header>
      <div className="sink-phone-readonly-scroll sink-phone-scroll-under-title sink-soft-edges">
        <div className="sink-phone-readonly-content sink-phone-below-title">{children}</div>
      </div>
    </>
  );
}

const CHANGE_LABEL: Record<GitChangedFile['mark'], string> = {
  M: 'Modified',
  A: 'Added',
  U: 'Untracked',
  D: 'Deleted',
};

function PhoneGitStatus({ project }: { project: Project }) {
  const { watchProjectGit, wsState } = useSink();
  const [data, setData] = useState<{ status: GitStatusResponse; commits: GitCommitSummary[] }>();
  const [error, setError] = useState(false);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    if (project.missing) return;
    let active = true;
    let loading = false;
    let pending = false;
    const load = async () => {
      if (loading) {
        pending = true;
        return;
      }
      loading = true;
      do {
        pending = false;
        try {
          const [status, { commits }] = await Promise.all([
            api.getGitStatus(project.id),
            api.getGitHistory(project.id, 12),
          ]);
          if (active) {
            setData({ status, commits });
            setError(false);
          }
        } catch {
          if (active) setError(true);
        }
      } while (active && pending);
      loading = false;
    };
    const unsubscribe = gitChangedTopic.subscribe(({ projectId }) => {
      if (projectId === project.id) void load();
    });
    const unwatch = wsState === 'connected' ? watchProjectGit(project.id) : undefined;
    void load();
    return () => {
      active = false;
      unsubscribe();
      unwatch?.();
    };
  }, [project.id, project.missing, refresh, watchProjectGit, wsState]);

  const { status, commits = [] } = data ?? {};
  return (
    <>
      <div className="sink-phone-readonly-toolbar">
        <div>
          <p className="sink-phone-readonly-sub">{project.name}</p>
          {status?.isRepo && (
            <div className="sink-phone-git-branch">
              <SinkIcon icon="branch" size={16} />
              <strong>
                {status.branch ??
                  (status.detachedHead ? `Detached HEAD · ${status.detachedHead}` : 'No branch')}
              </strong>
            </div>
          )}
        </div>
        {!project.missing && (
          <SinkIconButton
            icon="retry"
            label="Refresh Git status"
            size="L"
            minSize="B"
            onClick={() => setRefresh((value) => value + 1)}
          />
        )}
      </div>
      {error && (
        <p role="status" className="sink-phone-readonly-sub">
          Could not refresh Git status.
        </p>
      )}
      {project.missing ? (
        <SinkEmptyState title="Project folder missing" />
      ) : !status ? (
        !error && <SinkEmptyState title="Loading Git status…" />
      ) : !status.isRepo ? (
        <SinkEmptyState title="No Git repository" />
      ) : (
        <>
          <section aria-label="Changed files" className="sink-phone-readonly-section">
            <h2>Changed files</h2>
            {!status.changedCount && <p>No changed files</p>}
            <GitFiles title="Conflicts" files={status.conflicts} />
            <GitFiles title="Staged" files={status.staged} />
            <GitFiles title="Changes" files={status.unstaged} />
          </section>
          <section aria-label="Recent commits" className="sink-phone-readonly-section">
            <h2>Recent commits</h2>
            {commits.length ? (
              <ul>
                {commits.map((commit) => (
                  <li key={commit.hash}>
                    <strong>{commit.subject}</strong>
                    <span>
                      <code>{commit.shortHash}</code> · {commit.author} · {commit.relativeTime}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p>No commits yet</p>
            )}
          </section>
        </>
      )}
    </>
  );
}

function GitFiles({
  files,
  title,
}: {
  files: Array<
    Pick<GitChangedFile, 'repoPath' | 'path' | 'oldPath'> & { mark?: GitChangedFile['mark'] }
  >;
  title: string;
}) {
  if (!files.length) return null;
  return (
    <div>
      <h3>{title}</h3>
      <ul>
        {files.map((file) => (
          <li key={file.repoPath} className="sink-phone-git-file">
            <span>{file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}</span>
            {file.mark && <small>{CHANGE_LABEL[file.mark]}</small>}
          </li>
        ))}
      </ul>
    </div>
  );
}

function PhoneServerStats({ onBack }: { onBack: () => void }) {
  const { settings } = useSink();
  const servers = statsServers(settings.providers);
  const [choice, setChoice] = useState('auto');
  const [pickerOpen, setPickerOpen] = useState(false);
  const picker = useRef<HTMLDivElement>(null);
  const chosen = servers.some((server) => server.id === choice) ? choice : 'auto';
  const { shown, checks, fields, history, reported } = useServerStats({
    servers,
    chosen,
    active: servers.length > 0,
  });
  const check = shown ? checks[shown.id] : undefined;
  const rows = shown
    ? rowsOfServer(settings.serverStats.rows, shown.id, reported).filter((row) => !row.hidden)
    : [];
  const pickerLabel = chosen === 'auto' && shown ? `Auto · ${shown.name}` : (shown?.name ?? 'Auto');
  const choices = [
    {
      id: 'auto',
      label: 'Auto',
      second: chosen === 'auto' && shown ? `Showing ${shown.name}` : 'The working server',
    },
    ...servers.map((server) => {
      return {
        id: server.id,
        label: server.name,
        second: serverStateWord(checks[server.id]),
      };
    }),
  ];

  return (
    <PhoneViewLayout
      title={VIEWS.stats.label}
      onBack={onBack}
      trailing={
        servers.length > 0 && (
          <div ref={picker} className="sink-phone-server-picker">
            {servers.map((server) => (
              <span key={server.id} className="sink-phone-server-picker-size" aria-hidden="true">
                Auto · {server.name}
              </span>
            ))}
            <SinkPill
              kind="picker"
              width="100%"
              label={pickerLabel}
              ariaLabel={`Choose server, ${pickerLabel}`}
              open={pickerOpen}
              onClick={() => setPickerOpen((open) => !open)}
            />
            {pickerOpen && (
              <SinkPopup
                width={260}
                role="listbox"
                ariaLabel="Local model servers"
                anchor={picker.current}
                style={{ translate: 'calc(-1 * env(safe-area-inset-right, 0px))' }}
                onClose={() => setPickerOpen(false)}
                items={choices.map((item) => ({
                  ...item,
                  chosen: item.id === chosen,
                  onClick: () => {
                    picker.current?.querySelector('button')?.focus();
                    setChoice(item.id);
                    setPickerOpen(false);
                  },
                }))}
              />
            )}
          </div>
        )
      }
    >
      {!servers.length ? (
        <SinkEmptyState title="No server with Server Stats on" />
      ) : !shown ? (
        <SinkEmptyState
          title={
            Object.keys(checks).length < servers.length
              ? 'Checking the servers…'
              : 'None of these servers is running'
          }
        />
      ) : !check ? (
        <SinkEmptyState title={`Checking ${shown.name}…`} />
      ) : check.state !== 'running' ? (
        <SinkEmptyState
          title={serverStateTitle(shown.name, check)}
          line={
            check.state === 'key_refused' || check.state === 'not_supported'
              ? check.message
              : undefined
          }
        />
      ) : (
        <>
          {check.notice && <StatsNotice text={check.notice} />}
          {rows.length ? (
            <div className="sink-phone-stats-card">
              <StatsRows phone rows={rows} fields={fields} history={history} />
            </div>
          ) : (
            <SinkEmptyState title="No Stats rows" />
          )}
        </>
      )}
    </PhoneViewLayout>
  );
}

/** The Usage Panel's cards on the phone: one per subscription, the same numbers and the same Refresh. */
function PhoneUsage({ onBack }: { onBack: () => void }) {
  const { settings } = useSink();
  const usage = useUsage();
  const { data, failed, asking, ask } = usage;

  return (
    <PhoneViewLayout
      title={VIEWS.usage.label}
      onBack={onBack}
      trailing={
        <SinkIconButton
          icon="retry"
          label="Refresh"
          size="L"
          minSize="B"
          disabled={asking}
          spin={asking}
          onClick={() => void ask()}
        />
      }
    >
      {failed && data && (
        <p role="status" className="sink-phone-readonly-sub">
          Could not refresh Usage. These are the last numbers.
        </p>
      )}
      {!data ? (
        failed ? (
          <SinkEmptyState
            title="Could not load Usage"
            action="Retry"
            actionMinSize="B"
            onAction={() => void ask()}
          />
        ) : (
          <SinkEmptyState title="Loading Usage…" />
        )
      ) : !data.sources.length ? (
        <SinkEmptyState
          title="No subscriptions yet"
          line="Sign in to Claude or ChatGPT in Phone Settings → Harnesses and models, or add OpenCode Go in Settings → Providers on a computer."
        />
      ) : (
        <div className="sink-phone-usage">
          {data.sources.map((source) => (
            <UsageCard
              key={usageSourceKey(source)}
              source={source}
              usage={usage}
              settings={settings}
              phone
            />
          ))}
        </div>
      )}
    </PhoneViewLayout>
  );
}
