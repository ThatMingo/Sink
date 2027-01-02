// The body of a reply in the order it happened: Work, message, Work, message, …, then the answer (CHAT.md, issue #155).
import { useMemo, type ReactNode } from 'react';
import type { SinkSettings, Turn } from '@sink/shared';
import { foldCompactionEvents, type FoldedNotice } from '../lib/compaction';
import { useNamedFilesAfterReply } from '../lib/named-files';
import { planChecklist } from '../lib/plan';
import { partTurns, splitAtMessages, steersAfterMessage, workingSince } from '../lib/reply-parts';
import { CompactionRow } from './CompactionRow';
import { HarnessNotice } from './HarnessNotice';
import { Markdown } from './Markdown';
import { WritingMark } from './WritingMark';
import { SinkChecklist } from './SinkChecklist';
import { SteerRow } from './SteerRow';
import { TurnPictures } from './TurnPictures';
import { WorkBlock } from './WorkBlock';

/** A harness notice, or one compaction as one row. */
export function renderNotice(notice: FoldedNotice) {
  return notice.kind === 'compaction' ? (
    <CompactionRow key={notice.id} state={notice.state} detail={notice.detail} />
  ) : (
    <HarnessNotice key={notice.event.id} label={notice.event.label} detail={notice.event.detail} />
  );
}

interface ReplyRowsProps {
  turn: Turn;
  projectId?: string;
  phone: boolean;
  settings: SinkSettings;
  stepsPanelVisible: boolean;
  harnessHex: string;
  onJumpToSteps: (turnId: string, stepId?: string) => void;
  onOpenLocalHref?: (href: string) => void;
  localFileDisabledReason?: string;
}

export function ReplyRows({
  turn,
  projectId,
  phone,
  settings,
  stepsPanelVisible,
  harnessHex,
  onJumpToSteps,
  onOpenLocalHref,
  localFileDisabledReason,
}: ReplyRowsProps) {
  const isWorking = turn.status === 'starting' || turn.status === 'running';
  useNamedFilesAfterReply(projectId, isWorking);
  const coldStartNotice = turn.coldStartNotice?.trim() || null;
  const hasActiveInnerWork = turn.workItems.some(
    (w) =>
      (w.type === 'thinking' && w.streaming) ||
      (w.type === 'prose' && w.streaming) ||
      (w.type === 'step' && w.step.status === 'running'),
  );
  const replyParts = useMemo(() => {
    const parts = splitAtMessages(turn);
    const turns = partTurns(turn, parts);
    return parts.map((part, i) => ({ ...part, turn: turns[i] }));
  }, [turn]);
  const message = (key: string, text: string, streaming: boolean) => (
    <div key={key} data-agent-message="">
      <Markdown
        content={text}
        growing={streaming}
        phone={phone}
        namesIn={projectId}
        onOpenLocalFile={onOpenLocalHref}
        localFileDisabledReason={localFileDisabledReason}
      />
      {streaming ? <WritingMark /> : null}
    </div>
  );
  const work = (key: string, part: Turn) => (
    <WorkBlock
      key={key}
      turn={part}
      replyWorking={isWorking}
      settings={settings}
      stepsPanelVisible={stepsPanelVisible}
      onPhoneFileHref={phone ? onOpenLocalHref : undefined}
      onJumpToSteps={onJumpToSteps}
    />
  );
  /*
   * The reply in the order it happened: Work, message, Work, message (CHAT.md, issue #155). A message keeps its key
   * when the agent goes on after it, and so does the live line under it, so nothing is drawn anew or jumps.
   */
  const replyRows: ReactNode[] = [];
  const started = Boolean(turn.preWorkText || turn.workItems.length || turn.answerText);
  const partWorks = (part: Turn) => part.status === 'starting' || part.status === 'running';
  if (turn.preWorkText) replyRows.push(message('first', turn.preWorkText, false));
  let someoneWorks = false;
  replyParts.forEach((part, i) => {
    const last = i === replyParts.length - 1;
    const realWork = part.workItems.some((item) => item.type !== 'prose');
    // Only the harness's own notices ("Context compacted"): they show as they are, with no Work line to fold them.
    const notices = realWork
      ? []
      : foldCompactionEvents(
          part.workItems.flatMap((item) =>
            item.type === 'prose' && item.harnessEvent ? [item.harnessEvent] : [],
          ),
          isWorking,
        );
    replyRows.push(...notices.map(renderNotice));
    if (notices.some((notice) => notice.kind === 'compaction' && notice.state === 'running'))
      someoneWorks = true;
    if (realWork) {
      replyRows.push(work(`work-${i}`, part.turn));
      if (partWorks(part.turn)) someoneWorks = true;
    } else if (last && started && !coldStartNotice && !someoneWorks && partWorks(part.turn)) {
      replyRows.push(work(`work-${i}`, { ...part.turn, workItems: [] }));
    }
    if (part.end?.type === 'steer')
      replyRows.push(<SteerRow key={part.end.id} item={part.end} phone={phone} />);
    else if (part.end) replyRows.push(message(`message-${i}`, part.end.text, false));
  });
  const plan = planChecklist(turn.plan);
  const planRow = plan.length ? (
    <SinkChecklist key="plan" items={plan} harness={harnessHex} />
  ) : null;
  if (planRow && !isWorking) replyRows.push(planRow);
  if (turn.answerText) {
    const steersAfter = steersAfterMessage(turn);
    const key =
      turn.preWorkText || turn.workItems.length > steersAfter.length
        ? `message-${replyParts.length - 1}`
        : 'first';
    replyRows.push(message(key, turn.answerText, isWorking && !hasActiveInnerWork));
    replyRows.push(
      ...steersAfter.map((item) => <SteerRow key={item.id} item={item} phone={phone} />),
    );
    if (isWorking && !someoneWorks && !coldStartNotice)
      replyRows.push(
        work(key === 'first' ? 'work-0' : `work-${replyParts.length}`, {
          ...turn,
          startedAt: workingSince(turn, replyParts),
          workItems: [],
          agents: [],
        }),
      );
  }
  if (planRow && isWorking) replyRows.push(planRow);
  if (!isWorking) replyRows.push(<TurnPictures key="pictures" turn={turn} />);

  return <>{replyRows}</>;
}
