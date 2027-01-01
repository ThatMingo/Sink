import {
  hasChatSessions,
  harnessInfo,
  listHarnessIds,
  type HarnessId,
  type Session,
} from '@sink/shared';
import { Fragment, type ReactNode } from 'react';
import { dotLabel, programOfChat } from '../lib/chat-program';
import { helpersRowKey, helpersRowLabel, splitHelpers } from '../lib/helper-rows';
import {
  formatPhoneShortAge,
  phoneSessionSigns,
  type PhoneProjectGroup,
} from '../lib/phone-layout';
import { useSink } from '../state/store';
import { resolveHarnessHex } from './ApprovalCard';
import { ForkMark } from './ForkMark';
import { SinkIcon, SinkIconButton, SinkPill, SinkSign } from './primitives';

function SessionSigns({ sessions }: { sessions: Session[] }) {
  return phoneSessionSigns(sessions).map((kind) => kind && <SinkSign key={kind} kind={kind} />);
}

/** Says that a row folds, and which way it is now. */
function FoldArrow({ open }: { open: boolean }) {
  return <SinkIcon icon={open ? 'chevD' : 'chevR'} size={12} color="var(--text-3)" />;
}

/** The harness's icon, and whether it is on for one of these chats. */
function HarnessBadge({
  id,
  chats,
  dotOnly,
}: {
  id: HarnessId;
  chats: Session[];
  dotOnly?: boolean;
}) {
  const { settings, harnesses } = useSink();
  const meta = harnessInfo(id, settings.harnesses.added);
  const status = harnesses.find((harness) => harness.id === id);
  const connected = status?.connectionState === 'connected';
  const on = chats.some((chat) => programOfChat(chat, harnesses) !== null);
  return (
    <span className="sink-phone-harness-badge">
      <SinkSign kind={on ? 'dotOn' : 'dotOff'} ariaLabel={dotLabel(meta.displayName, on, status)} />
      {!dotOnly && (
        <SinkSign
          kind="badge"
          size="s"
          text={meta.badge}
          ariaLabel={meta.displayName}
          harness={resolveHarnessHex(id, settings.harnesses.colors)}
          dim={!connected}
        />
      )}
    </span>
  );
}

function SessionRow({
  session,
  grouped,
  helper,
  onOpen,
}: {
  session: Session;
  grouped?: boolean;
  /** Stands under the chat whose agent asked for it. */
  helper?: boolean;
  onOpen: () => void;
}) {
  const readOnly = session.readOnly || session.signs.readOnly;
  return (
    <button
      type="button"
      className="sink-phone-tree-button sink-phone-tree-session"
      data-grouped={grouped || undefined}
      data-helper={helper || undefined}
      onClick={onOpen}
    >
      <HarnessBadge id={session.harnessId} chats={[session]} dotOnly={grouped} />
      {session.pinned && <SinkSign kind="pin" />}
      <ForkMark session={session} />
      <span className="sink-phone-tree-name" data-dim={readOnly || undefined}>
        {session.customLabel || session.title}
      </span>
      {session.worktreeBranch && (
        <SinkPill kind="tag" icon="branch" label={session.worktreeBranch} fit limit={88} />
      )}
      {readOnly && <SinkSign kind="lock" />}
      <SessionSigns sessions={[session]} />
      <span className="sink-phone-tree-age">{formatPhoneShortAge(session.lastActivityAt)}</span>
    </button>
  );
}

export function PhoneProjectRows({
  group,
  expanded,
  onToggle,
  onOpenSession,
  onNewSession,
  onStartSession,
  onOpenFiles,
  canStart,
}: {
  group: PhoneProjectGroup;
  expanded: Record<string, boolean>;
  onToggle: (key: string, open: boolean) => void;
  onOpenSession: (projectId: string, sessionId: string) => void;
  onNewSession: (projectId: string, anchor: HTMLElement) => void;
  onStartSession: (projectId: string, harnessId: HarnessId) => void;
  onOpenFiles: () => void;
  canStart: boolean;
}) {
  const { settings, harnesses, phonePreferences } = useSink();
  const { project, sessions } = group;
  const open = Boolean(expanded[project.id]);
  const groupByHarness = phonePreferences.groupByHarness ?? settings.chat.groupByHarness;
  const { chats, helpers } = splitHelpers(sessions);
  const groups = new Map<HarnessId, Session[]>();
  if (groupByHarness) {
    for (const session of chats) {
      const members = groups.get(session.harnessId);
      if (members) members.push(session);
      else groups.set(session.harnessId, [session]);
    }
  }

  const harnessOrder = new Set([...listHarnessIds(settings.harnesses.added), ...groups.keys()]);
  const renderSessions = (members: Session[], grouped?: boolean): ReactNode =>
    members.map((session) => {
      const own = helpers.get(session.id);
      const key = helpersRowKey(session.id);
      const isOpen = Boolean(expanded[key]);
      return (
        <Fragment key={session.id}>
          <SessionRow
            session={session}
            grouped={grouped}
            onOpen={() => onOpenSession(project.id, session.id)}
          />
          {own && (
            <button
              type="button"
              className="sink-phone-tree-button sink-phone-tree-helpers"
              data-grouped={grouped || undefined}
              aria-expanded={isOpen}
              onClick={() => onToggle(key, isOpen)}
            >
              <FoldArrow open={isOpen} />
              <span className="sink-phone-tree-name">{helpersRowLabel(own)}</span>
              {!isOpen && <SessionSigns sessions={own} />}
            </button>
          )}
          {own &&
            isOpen &&
            own.map((helper) => (
              <SessionRow
                key={helper.id}
                session={helper}
                helper
                onOpen={() => onOpenSession(project.id, helper.id)}
              />
            ))}
        </Fragment>
      );
    });

  return (
    <div className="sink-phone-tree-group">
      <div className="sink-phone-tree-row">
        <button
          type="button"
          className="sink-phone-tree-button"
          aria-label={project.name}
          aria-expanded={open}
          onClick={() => onToggle(project.id, open)}
        >
          <FoldArrow open={open} />
          <SinkSign kind="letter" text={(project.name.trim()[0] || 'P').toUpperCase()} />
          <span className="sink-phone-tree-name" data-dim={project.missing || undefined}>
            {project.name}
          </span>
          {project.missing && <SinkSign kind="warning" ariaLabel="Project folder missing" />}
          {!open && <SessionSigns sessions={[...chats, ...[...helpers.values()].flat()]} />}
        </button>
        {!project.missing && (
          <SinkIconButton
            icon="folder"
            size="L"
            minSize="B"
            label={`Files in ${project.name}`}
            onClick={onOpenFiles}
          />
        )}
        {canStart && (
          <SinkIconButton
            icon="plus"
            size="L"
            minSize="B"
            label={`New session in ${project.name}`}
            onClick={(event) => onNewSession(project.id, event.currentTarget)}
          />
        )}
      </div>
      {open &&
        (sessions.length === 0 ? (
          <p className="sink-phone-tree-empty">No sessions yet</p>
        ) : groupByHarness ? (
          [...harnessOrder].flatMap((id) => {
            const members = groups.get(id);
            if (!members) return [];
            const key = `${project.id}:${id}`;
            const name = harnessInfo(id, settings.harnesses.added).displayName;
            const status = harnesses.find((harness) => harness.id === id);
            const isOpen = expanded[key] ?? true;
            return (
              <div className="sink-phone-tree-group" key={key}>
                <div className="sink-phone-tree-row sink-phone-tree-harness">
                  <button
                    type="button"
                    className="sink-phone-tree-button"
                    aria-expanded={isOpen}
                    onClick={() => onToggle(key, isOpen)}
                  >
                    <FoldArrow open={isOpen} />
                    <HarnessBadge id={id} chats={members} />
                    <span className="sink-phone-tree-name">{name}</span>
                    {!isOpen && (
                      <SessionSigns
                        sessions={members.flatMap((s) => [s, ...(helpers.get(s.id) ?? [])])}
                      />
                    )}
                  </button>
                  {canStart && hasChatSessions(id) && status?.connectionState === 'connected' && (
                    <SinkIconButton
                      icon="plus"
                      size="L"
                      minSize="B"
                      label={`New ${name} session in ${project.name}`}
                      onClick={() => onStartSession(project.id, id)}
                    />
                  )}
                </div>
                {isOpen && renderSessions(members, true)}
              </div>
            );
          })
        ) : (
          renderSessions(chats)
        ))}
    </div>
  );
}
