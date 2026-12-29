import { WORKSPACE_PROTOCOL, type WorkspaceErrorKind } from '@sink/shared';

/**
 * A call to the workspace service that didn't work, with one of the fixed kinds (SINK-ARCHITECTURE.md, section 5.7).
 * `message` is already in plain words for the screen. What the service said is text from the Workspace: it is never
 * trusted, only shown (and cut to a short length).
 */
export class WorkspaceCallError extends Error {
  constructor(
    readonly kind: WorkspaceErrorKind,
    message: string,
    readonly extra: { protocol?: number; build?: string; status?: number } = {},
  ) {
    super(message);
    this.name = 'WorkspaceCallError';
  }
}

/** The longest text from the Workspace that Sink passes on in a message. */
export const WORKSPACE_TEXT_MAX = 500;

/** Text from the Workspace, made safe to put in a message: one line, no control characters, cut to a length. */
export function workspaceText(value: string, max = WORKSPACE_TEXT_MAX): string {
  // eslint-disable-next-line no-control-regex -- removing control characters is the point
  const plain = value.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').trim();
  return plain.length > max ? `${plain.slice(0, max)}…` : plain;
}

export function workspaceDown(why: string): WorkspaceCallError {
  return new WorkspaceCallError(
    'workspace_down',
    `Workspace not reachable (${workspaceText(why)})`,
  );
}

export function versionMismatch(protocol: number | null, build?: string): WorkspaceCallError {
  const theirs =
    protocol === null
      ? 'an unknown version'
      : `protocol ${protocol}${build ? ` (build ${build})` : ''}`;
  return new WorkspaceCallError(
    'version_mismatch',
    `The Workspace speaks ${theirs}; this Sink needs protocol ${WORKSPACE_PROTOCOL}. Update both images to the same version.`,
    { ...(protocol === null ? {} : { protocol }), ...(build ? { build } : {}) },
  );
}

export function badAnswer(what: string): WorkspaceCallError {
  return new WorkspaceCallError(
    'failed',
    `The Workspace sent an answer Sink can't read (${workspaceText(what, 200)})`,
  );
}

export function isWorkspaceCallError(err: unknown): err is WorkspaceCallError {
  return err instanceof WorkspaceCallError;
}

/** The Workspace couldn't be asked at all, so nothing is known about what was asked for. */
export function isWorkspaceAway(err: unknown): boolean {
  return isWorkspaceCallError(err) && (err.kind === 'workspace_down' || err.kind === 'timed_out');
}
