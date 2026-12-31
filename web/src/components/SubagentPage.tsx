import type { Session, SinkSettings, Turn } from '@sink/shared';
import { type CSSProperties, useEffect, useMemo, useRef } from 'react';
import { useFollowEnd } from '../lib/chat-follow';
import {
  showSubagent,
  subagentModelLabel,
  type SubagentView,
  subagentView,
  useOpenSubagent,
} from '../lib/subagent-page';
import { resolveHarnessHex } from './ApprovalCard';
import { BackToChatHeader } from './BackToChatHeader';
import { Markdown } from './Markdown';
import { PhoneBackButton } from './PhoneBackButton';
import { SinkButton, SinkSign } from './primitives';
import { ReplyRows } from './ReplyRows';
import { SubagentTag } from './SubagentTag';
import { formatDurationMs, getTurnElapsedMs } from './WorkBlock';

interface SubagentPageProps {
  session: Session | null;
  turns: Turn[];
  projectId?: string;
  settings: SinkSettings;
  phone: boolean;
  onOpenLocalHref?: (href: string) => void;
  localFileDisabledReason?: string;
}

/** A subagent's conversation over the Chat it belongs to; the chat stays as it was underneath. */
export function SubagentPage({ session, turns, ...rest }: SubagentPageProps) {
  const open = useOpenSubagent();
  const sessionId = session?.id ?? null;
  const shownRef = useRef(sessionId);
  // Going to another chat closes the page: coming back shows the chat, as its row in the list says.
  useEffect(() => {
    if (shownRef.current !== sessionId && open && open.sessionId !== sessionId) showSubagent(null);
    shownRef.current = sessionId;
  }, [open, sessionId]);
  const stepId = open && open.sessionId === sessionId ? open.stepId : null;
  const view = useMemo(() => (stepId ? subagentView(turns, stepId) : null), [stepId, turns]);
  return view ? <Page key={stepId} view={view} {...rest} /> : null;
}

function Page({
  view,
  projectId,
  settings,
  phone,
  onOpenLocalHref,
  localFileDisabledReason,
}: Omit<SubagentPageProps, 'session' | 'turns'> & { view: SubagentView }) {
  const { turn, working } = view;
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  // A working subagent is followed from its newest work; a finished one is read from its task.
  const { away, onScroll, toEnd } = useFollowEnd(scrollRef, contentRef, [], { follow: working });
  const back = () => showSubagent(null);
  // Started without a type of its own, it was once saved under its title.
  const type = view.name === view.title ? null : view.name;
  const model = subagentModelLabel(view.model, settings.providers ?? []);
  return (
    <section
      aria-label={`Subagent: ${view.title}`}
      data-sink-subagent-page=""
      className={phone ? 'sink-phone-subagent-page' : undefined}
      style={{
        position: 'absolute',
        inset: 0,
        // Above everything of the chat underneath, its Composer included.
        zIndex: 20,
        display: 'flex',
        flexDirection: 'column',
        background: 'var(--surface-2)',
        color: 'var(--text-1)',
      }}
    >
      {phone ? (
        <header className="sink-phone-title-bar sink-phone-session-header">
          <PhoneBackButton label="Back to the chat" onClick={back} />
          <div className="sink-phone-session-label">
            <span className="sink-phone-session-title">{view.title}</span>
            <span className="sink-phone-session-project">
              {[type, model].filter(Boolean).join(' · ')}
            </span>
          </div>
        </header>
      ) : (
        <BackToChatHeader title={view.title} onBack={back}>
          {type ? <SubagentTag name={type} /> : null}
          {model ? (
            <span
              title={model}
              style={{
                minWidth: 0,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                fontSize: 13,
                color: 'var(--text-3)',
              }}
            >
              {model}
            </span>
          ) : null}
        </BackToChatHeader>
      )}
      <div
        ref={scrollRef}
        className={phone ? 'sink-phone-scroll-under-title sink-soft-edges' : 'sink-soft-edges'}
        onScroll={onScroll}
        tabIndex={-1}
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: 'auto',
          overflowX: 'hidden',
          outline: 'none',
          padding: phone
            ? '0 var(--phone-transcript-side) calc(28px + var(--phone-bottom, 10px))'
            : '12px 28px 28px',
          ...(phone ? {} : { scrollbarGutter: 'stable both-edges' }),
          boxSizing: 'border-box',
        }}
      >
        <div
          ref={contentRef}
          className={phone ? 'sink-phone-below-title' : undefined}
          style={{
            ...(phone ? ({ '--phone-title-gap': '20px' } as CSSProperties) : {}),
            width: '100%',
            maxWidth: 'var(--width-transcript, 850px)',
            margin: '0 auto',
            display: 'flex',
            flexDirection: 'column',
            gap: 20,
            fontSize: 'var(--chat-font-size, 14px)',
          }}
        >
          {view.task ? (
            <div
              style={{
                alignSelf: 'flex-end',
                maxWidth: 'var(--width-bubble, 85%)',
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
              }}
            >
              <span style={{ alignSelf: 'flex-end', fontSize: 12, color: 'var(--text-3)' }}>
                Task from the main agent
              </span>
              <div
                style={{
                  padding: '12px 20px',
                  background: 'var(--surface-4)',
                  borderRadius: 'var(--radius-20)',
                  lineHeight: 1.5,
                  wordBreak: 'break-word',
                }}
              >
                <Markdown content={view.task} phone={phone} onOpenLocalFile={onOpenLocalHref} />
              </div>
            </div>
          ) : null}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }}>
            <ReplyRows
              turn={turn}
              projectId={projectId}
              phone={phone}
              settings={settings}
              // The Steps Panel shows the main agent's reply, so nothing here is left to it.
              stepsPanelVisible={false}
              harnessHex={resolveHarnessHex(turn.harnessId, settings.harnesses.colors)}
              onJumpToSteps={() => undefined}
              onOpenLocalHref={onOpenLocalHref}
              localFileDisabledReason={localFileDisabledReason}
            />
          </div>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              fontSize: 13,
              color: 'var(--text-3)',
            }}
          >
            {working ? <SinkSign kind="working" /> : null}
            {working
              ? 'This subagent is working. Only the main agent can write to it.'
              : ['Finished', turn.completedAt && formatDurationMs(getTurnElapsedMs(turn, 0))]
                  .filter(Boolean)
                  .join(' · ')}
          </div>
        </div>
      </div>
      {away ? (
        <div
          style={{ position: 'absolute', bottom: 16, left: '50%', transform: 'translateX(-50%)' }}
        >
          <SinkButton
            kind="secondary"
            size={phone ? 'B' : 'S'}
            icon="arrowDown"
            label="Jump to latest"
            onClick={() => toEnd()}
          />
        </div>
      ) : null}
    </section>
  );
}
