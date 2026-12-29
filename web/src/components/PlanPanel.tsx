import { useMemo } from 'react';
import {
  harnessInfo,
  type Session,
  type SinkSettings,
  type Turn,
  type TurnPlanState,
} from '@sink/shared';
import { currentPlanState, planProgress } from '../lib/plan';
import { resolveHarnessHex } from './ApprovalCard';
import { PanelScroll, PanelShell } from './PanelShell';
import { SinkEmptyState, SinkPanelHeader, SinkProgress } from './primitives';
import { SinkChecklist } from './SinkChecklist';

/** "Fix nav on mobile · Pi": the active session, as Panel headers name it. */
export function sessionSub(session: Session | null, settings: SinkSettings): string | undefined {
  if (!session) return undefined;
  return `${session.customLabel || session.title} · ${harnessInfo(session.harnessId, settings.harnesses.added).displayName}`;
}

export function PlanPanel({
  session,
  turns,
  settings,
  phone = false,
  earlierPlan,
}: {
  session: Session | null;
  turns: Turn[];
  settings: SinkSettings;
  phone?: boolean;
  earlierPlan?: TurnPlanState;
}) {
  const plan = useMemo(() => currentPlanState(turns, earlierPlan), [turns, earlierPlan]);
  const items = plan ? plan.items : null;
  const progress = items ? planProgress(items) : null;
  const checklist =
    items && session ? (
      <SinkChecklist
        items={items}
        harness={resolveHarnessHex(session.harnessId, settings.harnesses.colors)}
      />
    ) : null;
  const body =
    checklist && progress ? (
      <>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '0 8px' }}>
          <span style={{ fontSize: 13, color: 'var(--text-3)' }}>
            {progress.done} of {progress.total} done
          </span>
          <SinkProgress
            size="S"
            color="var(--text-3)"
            pct={progress.total > 0 ? (progress.done / progress.total) * 100 : 0}
            ariaLabel="Plan progress"
          />
        </div>
        {phone ? checklist : <PanelScroll>{checklist}</PanelScroll>}
      </>
    ) : (
      <SinkEmptyState
        title="No plan"
        line="The agent’s plan or to-do list shows here while it has one."
      />
    );
  return phone ? (
    body
  ) : (
    <PanelShell label="Plan">
      <SinkPanelHeader title="Plan" sub={sessionSub(session, settings)} />
      {body}
    </PanelShell>
  );
}
