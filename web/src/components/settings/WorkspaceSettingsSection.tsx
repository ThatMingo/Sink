import { useEffect, useState } from 'react';
import {
  type AgentsBoxStatus,
  checkPackageName,
  debianPageOf,
  type SystemPackage,
  type SystemPackagesStatus,
} from '@sink/shared';
import { api } from '../../state/api';
import { agentsBoxNotice } from '../../lib/agents-box-notice';
import { AGENT_TROUBLE_GUIDE } from '../../lib/guides';
import { DEBIAN_PAGE_LABEL } from '../../lib/package-question-notice';
import { useSink } from '../../state/store';
import { SinkButton, SinkTextField } from '../primitives';
import { SettingGroupHeader, SettingRow } from './SettingParts';

export const WORKSPACE_SEARCH_ITEMS = [
  {
    id: 'workspace-box',
    section: 'workspace',
    label: 'Restart Workspace',
    keywords: 'agents box start again frozen stuck hangs doesn’t answer',
  },
  {
    id: 'workspace-trouble',
    section: 'workspace',
    label: 'If an agent did something you didn’t ask for',
    keywords: 'recovery hacked stolen taken over tricked security reset clean',
  },
  {
    id: 'workspace-packages',
    section: 'workspace',
    label: 'System packages',
    keywords: 'workspace agents box install program debian apt sudo ffmpeg update keep',
  },
] as const;

const STATE_TEXT: Record<SystemPackage['state'], string> = {
  waiting: 'Waiting',
  installing: 'Installing…',
  removing: 'Removing…',
  installed: 'Installed',
  part_of_box: 'Comes with Sink',
  failed: 'Not installed',
};
const BOX_TEXT: Record<AgentsBoxStatus['state'], string> = {
  ready: '',
  starting: 'Starting…',
  not_started: 'It did not start.',
  restarting: 'Restarting…',
  no_answer: 'It doesn’t answer.',
  problem: 'Sink can’t work with it.',
};
const BUSY: ReadonlySet<SystemPackage['state']> = new Set(['waiting', 'installing', 'removing']);

/**
 * Settings → Workspace (SETTINGS.md "Workspace"): the programs Sink keeps installed in the agents' box. Shown only
 * where agents have a box of their own.
 */
export function WorkspaceSettingsSection({
  status,
  onChange,
  onRestart,
  highlightedId,
}: {
  status: SystemPackagesStatus;
  onChange: (next: SystemPackagesStatus) => void;
  /** Opens the question before a restart. */
  onRestart: () => void;
  highlightedId?: string | null;
}) {
  const sink = useSink();
  const box = sink.agentsBox ? agentsBoxNotice(sink.agentsBox) : null;
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Followed while something goes on; otherwise asked now and then, for what agents install by hand meanwhile.
  const working = status.problem !== null || status.packages.some((p) => BUSY.has(p.state));
  useEffect(() => {
    if (busy) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    // The next question only after the last answer, so slow answers don't pile up or overtake each other.
    const next = () => {
      timer = setTimeout(
        () =>
          void api.getSystemPackages().then(
            (answer) => active && onChange(answer),
            () => active && next(),
          ),
        working ? 1500 : 10_000,
      );
    };
    next();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [status, working, busy, onChange]);

  const change = async (action: 'add' | 'remove' | 'retry', name: string): Promise<boolean> => {
    setBusy(true);
    try {
      onChange(await api.changeSystemPackages(action, name));
      return true;
    } catch (err) {
      sink.pushToast({
        tone: 'error',
        title: 'Could not change the system packages',
        body: err instanceof Error ? err.message : undefined,
      });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const add = async () => {
    const read = checkPackageName(typed);
    if ('error' in read) return setError(read.error);
    if (status.packages.some((p) => p.name === read.name && !p.leaving))
      return setError(`${read.name} is on the list already.`);
    if (await change('add', read.name)) setTyped('');
  };

  const onList = status.packages.filter((p) => !p.leaving);
  const leavingNow = status.packages.filter((p) => p.leaving);
  const failedRemoval = new Map(
    leavingNow.filter((p) => p.state === 'failed').map((p) => [p.name, p.message]),
  );
  const button = (label: string, action: 'add' | 'remove' | 'retry', name: string) => (
    <SinkButton
      kind="secondary"
      surface="panel"
      size="S"
      label={label}
      disabled={busy}
      onClick={() => void change(action, name)}
    />
  );

  return (
    <>
      <SettingRow
        id="workspace-box"
        highlighted={highlightedId === 'workspace-box'}
        label="The agents’ box"
        sub="Agents, the Terminal, Run and Test work in a box of their own, beside Sink. An update of Sink makes it new: what is on this list is then installed again, and other programs installed with apt are gone. Projects, harnesses and the home folder always stay."
        inlineNote={
          box
            ? [BOX_TEXT[sink.agentsBox!.state], sink.agentsBox!.message].filter(Boolean).join(' ')
            : status.problem
              ? `No answer: ${status.problem}`
              : undefined
        }
        inlineTone="warn"
        control={
          <SinkButton
            kind="secondary"
            surface="panel"
            size="S"
            label="Restart Workspace"
            disabled={sink.agentsBox?.state === 'restarting'}
            onClick={onRestart}
          />
        }
      />

      <SettingRow
        id="workspace-trouble"
        highlighted={highlightedId === 'workspace-trouble'}
        label="If an agent did something you didn’t ask for"
        sub="A restart is not enough then. The guide says which logins to cancel and what to throw away."
        control={
          <a
            href={AGENT_TROUBLE_GUIDE}
            target="_blank"
            rel="noopener noreferrer"
            style={{ fontSize: 13, color: 'var(--text-2)' }}
          >
            Open the guide
          </a>
        }
      />

      <SettingGroupHeader title="System packages" />
      <div
        id="setting-workspace-packages"
        style={{
          padding: '4px 8px 8px',
          borderRadius: 'var(--radius-12)',
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
          boxShadow:
            highlightedId === 'workspace-packages'
              ? 'inset 0 0 0 2px var(--outline-focus)'
              : undefined,
        }}
      >
        <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <SinkTextField
              value={typed}
              onChange={(value) => {
                setTyped(value);
                setError(null);
              }}
              label="Package to install"
              placeholder="ffmpeg"
              error={error ?? undefined}
              disabled={busy}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void add();
              }}
            />
          </div>
          <SinkButton
            kind="secondary"
            surface="panel"
            label={busy ? 'Saving…' : 'Install'}
            disabled={busy || !typed.trim()}
            onClick={() => void add()}
          />
        </div>
        <span style={{ fontSize: 13, lineHeight: '19px', color: 'var(--text-3)' }}>
          The name of a program in Debian’s own collection, as in “sudo apt install”. You can look
          names up at packages.debian.org.
        </span>
      </div>
      {sink.packageQuestions.map(({ id, name }) => (
        <div key={id} data-sink-package-question={name} style={{ display: 'contents' }}>
          <SettingRow
            label={name}
            inlineNote="Asked for outside a chat"
            inlineTone="warn"
            sub={
              <a
                href={debianPageOf(name)}
                target="_blank"
                rel="noopener noreferrer"
                style={{ color: 'inherit' }}
              >
                {DEBIAN_PAGE_LABEL}
              </a>
            }
            control={(['Allow', 'Deny'] as const).map((label) => (
              <SinkButton
                key={label}
                kind="secondary"
                surface="panel"
                size="S"
                label={label}
                onClick={() => sink.answerPackageQuestion(id, label === 'Allow')}
              />
            ))}
          />
        </div>
      ))}
      {onList.map((p) => (
        <div key={p.name} data-sink-package={p.name} style={{ display: 'contents' }}>
          <SettingRow
            label={p.name}
            inlineNote={STATE_TEXT[p.state]}
            inlineTone={p.state === 'failed' ? 'failed' : 'muted'}
            sub={p.message}
            control={
              <>
                {p.state === 'failed' ? button('Try again', 'retry', p.name) : null}
                {button('Remove', 'remove', p.name)}
              </>
            }
          />
        </div>
      ))}
      {leavingNow
        .filter((p) => p.state !== 'failed')
        .map((p) => (
          <div key={p.name} data-sink-package={p.name} style={{ display: 'contents' }}>
            <SettingRow label={p.name} inlineNote={STATE_TEXT.removing} control={null} />
          </div>
        ))}
      {status.packages.length === 0 ? (
        <span style={{ padding: '4px 8px', fontSize: 13, color: 'var(--text-3)' }}>None yet.</span>
      ) : null}

      {status.byHand.length ? (
        <>
          <SettingGroupHeader title="Installed by hand" />
          <span style={{ padding: '0 8px 4px', fontSize: 13, color: 'var(--text-3)' }}>
            Gone after the next update of Sink, unless you add them to the list. As the agents’ box
            reports it.
          </span>
          {status.byHand.map((name) => (
            <div key={name} data-sink-by-hand={name} style={{ display: 'contents' }}>
              <SettingRow
                label={name}
                sub={failedRemoval.get(name)}
                control={button('Add to list', 'add', name)}
              />
            </div>
          ))}
        </>
      ) : null}
    </>
  );
}
