import type { DiagnosticsReport } from '@sink/shared';

/** As GitHub shows a commit; `dev` is a service started from a copy that isn't from an image. */
const short = (build: string | null): string =>
  !build || build === 'dev' ? 'a development copy' : build.slice(0, 7);

/**
 * Settings → General, Version: Sink's version number and the build of it that runs. Sink's box and the agents' box are
 * named one by one only when they differ (owner, 2026-12-29).
 */
export function versionText({
  sinkVersion,
  build,
  workspaceBuild,
}: Pick<DiagnosticsReport, 'sinkVersion' | 'build' | 'workspaceBuild'>): string {
  const sink = short(build);
  const version = `${sinkVersion} (${build && build !== 'dev' ? `build ${sink}` : sink})`;
  if (!workspaceBuild) return `${version}. Workspace: it hasn’t answered yet.`;
  const workspace = short(workspaceBuild);
  if (sink === workspace) return version;
  return `${sinkVersion}. Sink: ${sink}. Workspace: ${workspace}. They differ: update both to the same version.`;
}
