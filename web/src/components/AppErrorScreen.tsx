import { Component, type ErrorInfo, type ReactNode } from 'react';
import { SinkEmptyState } from './primitives';

/**
 * The last net under the whole screen. A Panel that fails has its own (PanelErrorBoundary); an error anywhere else
 * would make React take everything away and leave an empty page. The phone has no reload button to get out of that.
 */
export class AppErrorScreen extends Component<{ children: ReactNode }, { message: string | null }> {
  state: { message: string | null } = { message: null };

  static getDerivedStateFromError(error: unknown): { message: string } {
    return { message: error instanceof Error && error.message ? error.message : String(error) };
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error('[sink] The screen failed', error, info.componentStack);
  }

  render(): ReactNode {
    if (this.state.message === null) return this.props.children;
    return (
      <main
        role="alert"
        style={{ height: '100%', display: 'flex', background: 'var(--surface-0)' }}
      >
        <SinkEmptyState
          title="Sink’s screen stopped"
          line={this.state.message}
          action="Reload Sink"
          onAction={() => window.location.reload()}
        />
      </main>
    );
  }
}
