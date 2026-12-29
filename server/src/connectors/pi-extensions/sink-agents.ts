// ============================================================================
// Sink Web: the tools to ask other agents, for the Pi that Sink starts
// ============================================================================
// Loaded per run with `pi --mode rpc -e <path>`, only for a chat that may ask other agents
// (docs/WORK/ASK-ANY-AGENT-PLAN.md, part 3). It gives Pi's own MCP support Sink's door (agent-door.ts) as one more
// server, for this session only, so Sink never touches the owner's `mcp.json`.
//
// Pi shows its model the tools of such a server, but not what the server says about itself (1.11.0, its docs/mcp.md:
// only for servers behind its code mode or a search). So the add-on puts that text into Pi's system prompt, as a
// section of its own.
//
// The door's address and pass come in one environment variable, which is taken out of the environment at once: the
// commands Pi runs would get it otherwise. Pi loads its add-ons again for each conversation it opens, so what was read
// is kept in this process.
// ============================================================================

/** The environment variable with the server's name, what it says about itself and Pi's own config for it, as JSON. */
export const SINK_PI_DOOR_ENV = 'SINK_PI_AGENT_DOOR';

const KEPT = Symbol.for('sink.pi.agent-door');

interface Door {
  name: string;
  instructions: string;
  config: Record<string, unknown>;
}

interface BeforeAgentStart {
  systemPrompt: string;
  /** Sections are not in every Pi that has MCP. */
  systemPromptOptions?: { sections?: Record<string, string> };
}

interface PiMcpAPI {
  /** Not in Pi before 0.99, which has no MCP: such a Pi works without the tools. */
  registerMcpServer?(name: string, config: Record<string, unknown>): void;
  on(
    event: 'before_agent_start',
    handler: (event: BeforeAgentStart) => { systemPrompt: string } | undefined,
  ): void;
}

export default function sinkAgents(pi: PiMcpAPI): void {
  const kept = globalThis as { [KEPT]?: Door };
  const given = process.env[SINK_PI_DOOR_ENV];
  delete process.env[SINK_PI_DOOR_ENV];
  if (given) kept[KEPT] = JSON.parse(given) as Door;
  const door = kept[KEPT];
  if (!door || !pi.registerMcpServer) return;
  pi.registerMcpServer(door.name, door.config);
  pi.on('before_agent_start', (event) => {
    const sections = event.systemPromptOptions?.sections;
    if (!sections) return { systemPrompt: `${event.systemPrompt}\n\n${door.instructions}` };
    sections[door.name] = door.instructions;
    return undefined;
  });
}
