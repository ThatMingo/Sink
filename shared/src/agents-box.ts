/**
 * The agents' box as the screen shows it (docs/WORK/M5-PLAN.md, part 2): whether it answers, and Restart Workspace.
 * Only where agents have a box of their own.
 */

/** Asks the box's helper for a restart: a file in the settings folder that only Core can write. */
export const WORKSPACE_RESTART_FILE = 'restart.json';
export interface WorkspaceRestartWanted {
  /** New for every restart. The helper restarts the box when it changes, never for one that was there before it. */
  id: string;
}

/**
 * - `ready`: it answers.
 * - `starting`: nothing answers there: the box is starting, or stopped.
 * - `not_started`: nothing answers there for longer than any start takes; `message` says what to do.
 * - `restarting`: the owner asked for a restart, and it is still going down.
 * - `no_answer`: it is there but says nothing (frozen, or far too busy).
 * - `problem`: it answers, but Sink can't work with it; `message` says why.
 */
export type AgentsBoxState =
  'ready' | 'starting' | 'not_started' | 'restarting' | 'no_answer' | 'problem';

/** While the agents' box starts: in the message box, and the server's answer to whatever needs the box. */
export const SINK_STARTING = 'Sink is still starting. This can take a few minutes after an update.';

/** The code of the server's answer to something that couldn't be done because the agents' box is away. */
export const AGENTS_BOX_AWAY = 'agents_box_away';

export interface AgentsBoxStatus {
  state: AgentsBoxState;
  /** More about it in plain words, or null. With `ready`: a restart that didn't happen. */
  message: string | null;
}
