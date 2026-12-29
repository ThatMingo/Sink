import path from 'node:path';

/**
 * Where the harnesses' own config folders live (docs/WORK/SPILLAGE-PLAN.md, step 2; docs/WORK/WALL-PLAN.md, step 2).
 *
 * They belong on the agents' side: the harness programs write there (Codex's login, Pi's sessions), and any agent may
 * set up any harness. In the Docker image `SINK_HARNESS_CONFIG_DIR` puts them in `/data/harness-config`, outside
 * Sink's own data folder. Without it (the Mac, the fake Sink, tests) they stay where they always were, in
 * `<data folder>/harness-home`.
 */
export function getHarnessHomeRoot(dataDir: string): string {
  const configured = process.env.SINK_HARNESS_CONFIG_DIR?.trim();
  return configured ? path.resolve(configured) : legacyHarnessHomeRoot(dataDir);
}

/**
 * Where Sink keeps the worktrees it makes (GIT.md: "a folder Sink manages, outside the project folder"). Agents and
 * Git work in them, so they belong on the agents' side too: in the Docker image `SINK_WORKTREES_DIR` puts them in
 * `/data/worktrees`. Without it (the Mac, the fake Sink, tests) they stay in `<data folder>/worktrees`.
 */
export function getWorktreesRoot(dataDir: string): string {
  const configured = process.env.SINK_WORKTREES_DIR?.trim();
  return configured ? path.resolve(configured) : path.join(dataDir, 'worktrees');
}

/** Where the harness config folders were before batch D: inside Sink's own data folder. */
export function legacyHarnessHomeRoot(dataDir: string): string {
  return path.join(dataDir, 'harness-home');
}

export function getCodexHomeDir(dataDir: string): string {
  return path.join(getHarnessHomeRoot(dataDir), 'codex');
}

export function getPiAgentDir(dataDir: string): string {
  return path.join(getHarnessHomeRoot(dataDir), 'pi');
}

export function getDshHomeDir(dataDir: string): string {
  return path.join(getHarnessHomeRoot(dataDir), 'dsh');
}

/**
 * Sink's own folder for the files it generates for the harnesses (Codex's model list, Pi's providers, dsh's overlay;
 * GPT's fourth M3 re-check). It sits next to the harnesses' folders, never inside one: no harness, owner or agent
 * keeps settings of their own there, so nothing Sink adds can land in someone else's folder. Sink only ever adds
 * files there (sink-place.ts `addSinkFile`), and the harnesses are pointed at them by path.
 */
export function getSinkGeneratedDir(dataDir: string): string {
  return path.join(getHarnessHomeRoot(dataDir), 'sink-generated');
}

/** Files Sink hands to a harness by path (Chat attachments for Codex and ACP agents). */
export function getHandOffDir(dataDir: string): string {
  return path.join(getHarnessHomeRoot(dataDir), 'sink-handoff');
}

/** Temporary folders for harness programs (they must be on the agents' side, not in Sink's own `/tmp` files). */
export function getAgentTempDir(dataDir: string): string {
  return path.join(getHarnessHomeRoot(dataDir), 'tmp');
}
