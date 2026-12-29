import { Component, type ErrorInfo, type ReactNode } from 'react';
import { PANEL_REGISTRY, type PanelId } from '@sink/shared';
import { reportPanelFailure, restartPanel, usePanelFailure } from '../../state/panel-failures';
import { SinkEmptyState } from '../primitives';

// MODULES.md "Failures": a Panel that fails never stops Core or the other Modules. It becomes Unavailable, shows the
// error and a Restart button, and Sink never restarts it by itself.

class Boundary extends Component<
  { panelId: PanelId; failed: boolean; children: ReactNode },
  { caught: boolean }
> {
  state = { caught: false };

  static getDerivedStateFromError(): { caught: boolean } {
    return { caught: true };
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error(`[sink] The ${this.props.panelId} Panel failed`, error, info.componentStack);
    reportPanelFailure(this.props.panelId, error);
  }

  render(): ReactNode {
    // While the failure is recorded, show nothing of the Panel; the wrapper below draws the Unavailable state.
    if (this.state.caught || this.props.failed) return null;
    return this.props.children;
  }
}

export function PanelErrorBoundary({
  panelId,
  children,
}: {
  panelId: PanelId;
  children: ReactNode;
}) {
  const { failure, restarts } = usePanelFailure(panelId);
  const label = PANEL_REGISTRY[panelId]?.label ?? 'This Panel';
  return (
    <>
      {/* A new key on Restart mounts the Panel fresh. */}
      <Boundary key={restarts} panelId={panelId} failed={failure !== null}>
        {children}
      </Boundary>
      {failure ? (
        <div
          data-sink-panel-unavailable={panelId}
          role="alert"
          style={{ flex: 1, minHeight: 0, minWidth: 0, display: 'flex', overflow: 'auto' }}
        >
          <SinkEmptyState
            title={`${label} is unavailable`}
            line={failure.message}
            action="Restart"
            onAction={() => restartPanel(panelId)}
          />
        </div>
      ) : null}
    </>
  );
}
