import type { DiagnosticsReport } from '@sink/shared';

/** As GitHub shows a commit; `dev` is a service started from a copy that isn't from an image. */
const short = (build: string | null): string =>
  !build || build === 'dev' ? 'a development copy' : build.slice(0, 7);

/** Settings → General, Version: Sink's version number, and which build runs in its box and in the agents' box. */
export function versionText({
  sinkVersion,
  build,
  workspaceBuild,
}: Pick<DiagnosticsReport, 'sinkVersion' | 'build' | 'workspaceBuild'>): string {
  const sink = short(build);
  if (!workspaceBuild) return `${sinkVersion}. Sink: ${sink}. Workspace: it hasn’t answered yet.`;
  const workspace = short(workspaceBuild);
  const both = `${sinkVersion}. Sink: ${sink}. Workspace: ${workspace}.`;
  return sink === workspace ? both : `${both} They differ: update both to the same version.`;
}
