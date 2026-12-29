import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { HarnessStatus, Session, SinkSettings, Turn } from '@sink/shared';
import { SinkButton, SinkEmptyState, SinkPanelHeader } from './primitives';
import { groupSubagentChildren, StepRow, SubagentProseRow } from './WorkBlock';
import { useFollowEnd } from '../lib/chat-follow';
import { PANEL_PAD } from './panelPadding';

export interface StepsPanelProps {
  session: Session | null;
  turns: Turn[];
  harnesses: HarnessStatus[];
  settings: SinkSettings;
  jumpTarget: { turnId: string; stepId?: string; nonce: number } | null;
}

export function StepsPanel({ session, turns, settings, jumpTarget }: StepsPanelProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [openStepIds, setOpenStepIds] = useState<Record<string, boolean>>({});
  const [highlightedStepId, setHighlightedStepId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  // Where each session was left: at its newest step, or at a place further up.
  const scrollMemoryRef = useRef<Map<string, number | 'end'>>(new Map());

  const hasRunning = useMemo(
    () =>
      turns.some(
        (t) =>
          t.status === 'running' ||
          t.status === 'starting' ||
          t.workItems.some((w) => w.type === 'step' && w.step.status === 'running'),
      ),
    [turns],
  );

  useEffect(() => {
    if (!hasRunning) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [hasRunning]);

  // Filter turns that have steps or subagent forwarded content
  const turnEntries = useMemo(() => {
    return turns
      .map((turn) => {
        const { topLevelItems, nestedByParentId } = groupSubagentChildren(turn.workItems);
        const stepAndSubItems = topLevelItems.filter(
          (i) => i.type === 'step' || i.type === 'subagent_prose',
        );
        return { turn, items: stepAndSubItems, nestedByParentId };
      })
      .filter((entry) => entry.items.length > 0);
  }, [turns]);

  const totalStepCount = useMemo(
    () => turns.reduce((acc, t) => acc + t.workItems.filter((w) => w.type === 'step').length, 0),
    [turns],
  );

  const allStepIds = useMemo(() => {
    const ids: string[] = [];
    for (const t of turns) {
      for (const w of t.workItems) {
        if (w.type === 'step') ids.push(w.step.id);
      }
    }
    return ids;
  }, [turns]);

  const hasSteps = turnEntries.length > 0;
  const {
    away,
    onScroll: follow,
    settle,
    leaveFor,
    toEnd,
  } = useFollowEnd(scrollRef, contentRef, [session?.id, hasSteps], { room: 60 });

  // Every session opens where it was left. The place is saved from real scroll events only: read while the next
  // session is already on the screen, it was that session's place.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const place = session?.id ? scrollMemoryRef.current.get(session.id) : undefined;
    if (place === undefined || place === 'end') return toEnd();
    el.scrollTop = place;
    settle();
  }, [session?.id, hasSteps, settle, toEnd]);

  // Handle jumpTarget from ChatPanel step-count pills
  useEffect(() => {
    if (!jumpTarget || !scrollRef.current) return;
    const container = scrollRef.current;
    const selector = jumpTarget.stepId
      ? `[data-step-id="${CSS.escape(jumpTarget.stepId)}"]`
      : `[data-steps-turn-id="${CSS.escape(jumpTarget.turnId)}"]`;
    const targetEl = container.querySelector<HTMLElement>(selector);
    if (targetEl) {
      leaveFor(targetEl);
      targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      if (jumpTarget.stepId) {
        setHighlightedStepId(jumpTarget.stepId);
        const timer = window.setTimeout(() => {
          setHighlightedStepId((cur) => (cur === jumpTarget.stepId ? null : cur));
        }, 2000);
        return () => window.clearTimeout(timer);
      }
    }
  }, [jumpTarget, leaveFor]);

  const handleScroll = useCallback(() => {
    const following = follow();
    if (session?.id && scrollRef.current)
      scrollMemoryRef.current.set(session.id, following ? 'end' : scrollRef.current.scrollTop);
  }, [follow, session?.id]);

  const handleToggleStep = useCallback(
    (stepId: string, altKey: boolean) => {
      if (altKey) {
        setOpenStepIds((prev) => {
          const cur = prev[stepId] ?? false;
          const target = !cur;
          const next: Record<string, boolean> = {};
          for (const id of allStepIds) next[id] = target;
          return next;
        });
        return;
      }
      setOpenStepIds((prev) => {
        let isFailed = false;
        for (const t of turns) {
          const found = t.workItems.find((w) => w.type === 'step' && w.step.id === stepId);
          if (found?.type === 'step') {
            isFailed =
              found.step.status === 'failed' ||
              found.step.status === 'denied' ||
              found.step.status === 'cancelled';
            break;
          }
        }
        const cur = prev[stepId] ?? isFailed;
        return { ...prev, [stepId]: !cur };
      });
    },
    [allStepIds, turns],
  );

  const sessionContext = session ? session.customLabel || session.title : undefined;

  return (
    <section
      aria-label="Steps"
      style={{
        position: 'relative',
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        width: '100%',
        minHeight: 0,
        minWidth: 0,
        background: 'var(--surface-2)',
        borderRadius: 'var(--radius-20)',
        padding: PANEL_PAD,
        boxSizing: 'border-box',
        gap: 10,
        overflow: 'hidden',
        fontSize: 'var(--chat-font-size, 14px)',
      }}
    >
      <SinkPanelHeader
        title="Steps"
        count={totalStepCount > 0 ? totalStepCount : undefined}
        context={sessionContext}
      />

      {!hasSteps ? (
        <SinkEmptyState title="No steps yet" line="Each tool call in this session shows here." />
      ) : (
        <div
          ref={scrollRef}
          onScroll={handleScroll}
          className="sink-soft-edges"
          style={{
            flex: 1,
            minHeight: 0,
            overflowY: 'auto',
            padding: '0 8px 48px',
          }}
        >
          <div ref={contentRef} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {turnEntries.map(({ turn, items, nestedByParentId }, idx) => (
              <div
                key={turn.id}
                data-steps-turn-id={turn.id}
                style={{ display: 'flex', flexDirection: 'column', gap: 4 }}
              >
                {idx > 0 ? (
                  <div
                    style={{
                      height: 1,
                      background: 'var(--line-on-2)',
                      margin: '2px 4px 8px',
                    }}
                  />
                ) : null}

                {items.map((item) => {
                  if (item.type === 'subagent_prose') {
                    return <SubagentProseRow key={item.id} item={item} />;
                  }
                  const step = item.step;
                  const isFailed =
                    step.status === 'failed' ||
                    step.status === 'denied' ||
                    step.status === 'cancelled';
                  const isOpen = openStepIds[step.id] ?? isFailed;
                  const nested =
                    (step.toolCallId ? nestedByParentId.get(step.toolCallId) : undefined) ??
                    nestedByParentId.get(step.id);

                  return (
                    <StepRow
                      key={step.id}
                      step={step}
                      isOpen={isOpen}
                      onToggle={handleToggleStep}
                      nowMs={nowMs}
                      highlighted={highlightedStepId === step.id}
                      nested={nested}
                      openMap={openStepIds}
                      thinkingOpen={settings.chat.thinkingOpen}
                    />
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      )}

      {away ? (
        <div
          style={{
            position: 'absolute',
            left: '50%',
            bottom: 12,
            transform: 'translateX(-50%)',
            zIndex: 4,
          }}
        >
          <SinkButton
            kind="secondary"
            surface="panel"
            size="S"
            icon="arrowDown"
            label="Jump to latest"
            onClick={() => toEnd('smooth')}
          />
        </div>
      ) : null}
    </section>
  );
}
