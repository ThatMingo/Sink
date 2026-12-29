import { useMemo } from 'react';
import type {
  ApprovalRequest,
  ApprovalResolution,
  HarnessStatus,
  Project,
  Session,
  SinkSettings,
} from '@sink/shared';
import { SinkEmptyState, SinkPanelHeader } from './primitives';
import { resolveHarnessHex, SinkApprovalCard } from './ApprovalCard';
import { PANEL_PAD } from './panelPadding';

export interface ApprovalsPanelProps {
  approvals: ApprovalRequest[];
  projects: Project[];
  sessions: Session[];
  harnesses: HarnessStatus[];
  /** The request that Approve and Deny on the keyboard answer. */
  keyboardApprovalId: string | null;
  onResolve: (id: string, res: ApprovalResolution) => Promise<void>;
  onSelectSession: (projectId: string, sessionId: string) => void;
  settings?: SinkSettings;
}

export function ApprovalsPanel({
  approvals,
  projects,
  sessions,
  harnesses,
  keyboardApprovalId,
  onResolve,
  onSelectSession,
  settings,
}: ApprovalsPanelProps) {
  const projectMap = useMemo(() => {
    const m = new Map<string, Project>();
    for (const p of projects) m.set(p.id, p);
    return m;
  }, [projects]);

  const sessionMap = useMemo(() => {
    const m = new Map<string, Session>();
    for (const s of sessions) m.set(s.id, s);
    return m;
  }, [sessions]);

  const harnessMap = useMemo(() => {
    const m = new Map<string, HarnessStatus>();
    for (const h of harnesses) m.set(h.id, h);
    return m;
  }, [harnesses]);

  const pendingApprovals = useMemo(
    () =>
      approvals
        .filter((a) => a.status === 'pending')
        .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt)),
    [approvals],
  );

  return (
    <section
      aria-label="Approvals"
      style={{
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
      }}
    >
      <SinkPanelHeader
        title="Approvals"
        count={pendingApprovals.length > 0 ? pendingApprovals.length : undefined}
      />

      {pendingApprovals.length === 0 ? (
        <SinkEmptyState
          title="No waiting approvals"
          line="Approvals from every session show here."
        />
      ) : (
        <div
          className="sink-soft-edges"
          style={{
            flex: 1,
            minHeight: 0,
            overflowY: 'auto',
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
            padding: '0 2px 4px',
          }}
        >
          {pendingApprovals.map((approval) => {
            const proj = projectMap.get(approval.projectId);
            const sess = sessionMap.get(approval.sessionId);
            const harness = harnessMap.get(approval.harnessId) ?? null;
            const sessionName = sess?.customLabel || sess?.title || approval.sessionTitle;
            const projectName = proj?.name || approval.projectName;
            const harnessColor = resolveHarnessHex(approval.harnessId, settings?.harnesses.colors);

            return (
              <SinkApprovalCard
                key={approval.id}
                place="panel"
                approval={approval}
                harness={harness}
                harnessColor={harnessColor}
                projectName={projectName}
                sessionName={sessionName}
                isKeyboardTarget={keyboardApprovalId === approval.id}
                onResolve={onResolve}
                onClickSession={() => onSelectSession(approval.projectId, approval.sessionId)}
              />
            );
          })}
        </div>
      )}
    </section>
  );
}
