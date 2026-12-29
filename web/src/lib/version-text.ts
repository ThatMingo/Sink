import type { DiagnosticsReport } from '@sink/shared';

/** As GitHub shows a commit; `dev` is a service started from a copy that isn't from an image. */
const short = (build: string | null): string =>
  !build || build === 'dev' ? 'a development copy' : build.slice(0, 7);

/**
 * Settings → General, Version: the number alone for a release, and with its build for anything else, because `edge`
 * keeps the number of the last release. Sink's box and the agents' box are named one by one when they differ, also in a
 * release (owner, 2026-12-29).
 */
export function versionText({
  sinkVersion,
  released,
  build,
  workspaceBuild,
}: Pick<DiagnosticsReport, 'sinkVersion' | 'released' | 'build' | 'workspaceBuild'>): string {
  const sink = short(build);
  const which = build && build !== 'dev' ? `build ${sink}` : sink;
  const version = released ? sinkVersion : `${sinkVersion} (${which})`;
  if (!workspaceBuild) return `${version}. Workspace: it hasn’t answered yet.`;
  const workspace = short(workspaceBuild);
  if (sink === workspace) return version;
  return `${sinkVersion}. Sink: ${sink}. Workspace: ${workspace}. They differ: update both to the same version.`;
}
