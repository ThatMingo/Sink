// ============================================================================
// Sink Web — Pure Read-Only Pi Subagent Event Bridge
// ============================================================================
// Loaded ONLY per-run via `pi --mode rpc -e <path>` when `@tintinweb/pi-subagents`
// is installed. ZERO approval logic, ZERO `tool_call` hooks, ZERO prompt text.
//
// Forwards background, nested, and workflow `@tintinweb/pi-subagents` lifecycle
// events from Pi's in-process `pi.events` bus to Sink via `ctx.ui.notify`.
// ============================================================================

export const SINK_SUBAGENT_EVENT_PREFIX = 'SINK_SUBAGENT_EVENT:';

const SUBAGENT_EVENT_NAMES = [
  'subagents:ready',
  'subagents:created',
  'subagents:started',
  'subagents:completed',
  'subagents:failed',
  'subagents:steered',
  'subagents:compacted',
  'subagents:workflow_started',
  'subagents:workflow_settled',
  'subagents:usage',
] as const;

interface PiBridgeContext {
  ui?: { notify?(message: string, type?: 'info' | 'warning' | 'error'): void };
}

interface PiBridgeAPI {
  on(event: string, handler: (_event: unknown, ctx: PiBridgeContext) => void): void;
  events?: { on?(event: string, listener: (payload: unknown) => void): void };
}

function safePayload(value: unknown, depth = 0): unknown {
  if (
    value === null ||
    value === undefined ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  ) {
    return value;
  }
  if (typeof value === 'string') return value;
  if (typeof value !== 'object' || depth >= 3) return undefined;
  if (Array.isArray(value)) return value.slice(0, 30).map((item) => safePayload(item, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>).slice(0, 30)) {
    if (typeof v !== 'function') out[k] = safePayload(v, depth + 1);
  }
  return out;
}

export default function sinkSubagentBridge(pi: PiBridgeAPI): void {
  let latestCtx: PiBridgeContext | null = null;
  const capture = (_event: unknown, ctx: PiBridgeContext): void => {
    if (ctx) latestCtx = ctx;
  };

  pi.on('session_start', capture);
  pi.on('agent_start', capture);
  pi.on('turn_start', capture);

  if (!pi.events || typeof pi.events.on !== 'function') return;
  for (const eventName of SUBAGENT_EVENT_NAMES) {
    pi.events.on(eventName, (payload: unknown) => {
      if (!latestCtx?.ui || typeof latestCtx.ui.notify !== 'function') return;
      try {
        const envelope = {
          event: eventName,
          timestamp: new Date().toISOString(),
          payload: safePayload(payload),
        };
        latestCtx.ui.notify(`${SINK_SUBAGENT_EVENT_PREFIX}${JSON.stringify(envelope)}`, 'info');
      } catch {
        // Read-only telemetry bridge: never interrupt subagent execution.
      }
    });
  }
}
