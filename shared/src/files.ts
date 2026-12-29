// ============================================================================
// Files Panel (SINK-WEB.md "Files Panel"): a big, Finder-like view of the
// projects folder and Sink's storage. It uses the File Explorer's routes with
// a root's id ("files:projects", "files:storage") in place of a project id.
// ============================================================================

export type FilesRootId = 'projects' | 'storage';

export const FILES_ROOT_IDS: readonly FilesRootId[] = ['projects', 'storage'];

/** Put in front of a root's id where a project id goes: `files:storage`. */
export const FILES_ROOT_PREFIX = 'files:';

export function isFilesRootId(value: unknown): value is FilesRootId {
  return typeof value === 'string' && (FILES_ROOT_IDS as readonly string[]).includes(value);
}

export function filesRootProjectId(root: FilesRootId): string {
  return `${FILES_ROOT_PREFIX}${root}`;
}

/** An entry in the Files Panel's places list. */
export interface FilesPlace {
  id: string;
  label: string;
  root: FilesRootId;
  path: string;
  icon: string;
  /** For a root: its full path on the server, shown where Sink asks before a change. */
  absPath?: string;
}

export interface FilesPlacesResponse {
  places: FilesPlace[];
}
