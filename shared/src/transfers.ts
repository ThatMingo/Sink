// ============================================================================
// Transfers — uploads and downloads shown in the Transfers Panel (SINK-WEB.md).
// ============================================================================

/**
 * Folders that "Download as zip" leaves out unless the user ticks them.
 * Each name is matched against every folder name at any depth.
 */
export const ZIP_SKIP_NAMES = [
  'node_modules',
  '.git',
  'dist',
  'build',
  '.next',
  '.nuxt',
  '.turbo',
  '.cache',
  'coverage',
  '__pycache__',
  '.venv',
] as const;

export type ZipSkipName = (typeof ZIP_SKIP_NAMES)[number];

export function isZipSkipName(value: unknown): value is ZipSkipName {
  return typeof value === 'string' && (ZIP_SKIP_NAMES as readonly string[]).includes(value);
}

export type TransferKind = 'download' | 'upload';
export type TransferState = 'running' | 'done' | 'failed' | 'canceled';

export interface TransferEntry {
  id: string;
  kind: TransferKind;
  /** What the row shows: a file name, or a folder name ending in .zip. */
  name: string;
  projectId: string;
  /** Path inside the project ('' for the project folder). */
  path: string;
  zip: boolean;
  /** The chosen items of a selection zip (then `path` is the folder they share). */
  paths?: string[];
  /** Skipped folders the user chose to include (zip only). */
  include: ZipSkipName[];
  bytesDone: number;
  /** Null while the total isn't known yet. */
  bytesTotal: number | null;
  /** Files left out because they couldn't be read (zip only). */
  skippedUnreadable: number;
  state: TransferState;
  error?: string;
  startedAt: string;
  endedAt?: string;
}

/** Ids are made by the browser so it can name a download before the server answers. */
export function isTransferId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9-]{8,64}$/.test(value);
}

export function zipNameFor(projectName: string, relPath: string): string {
  const parts = relPath.split('/').filter(Boolean);
  const base = parts.length > 0 ? parts[parts.length - 1]! : projectName || 'project';
  return `${base.replace(/[\\/:*?"<>|\r\n]/g, '_')}.zip`;
}

/** A selection zip is named after the folder its items share, with how many items it holds. */
export function selectionZipNameFor(
  projectName: string,
  sharedPath: string,
  count: number,
): string {
  const base = zipNameFor(projectName, sharedPath).replace(/\.zip$/, '');
  return `${base} (${count} ${count === 1 ? 'item' : 'items'}).zip`;
}

/**
 * The chosen items of a selection zip without the ones inside another chosen folder (they're in the zip already),
 * and the folder they all share ('' for the project folder). Paths are project-relative with forward slashes.
 */
export function selectionZipTops(paths: readonly string[]): { tops: string[]; shared: string } {
  const rels = [...new Set(paths.map((p) => p.replace(/^\/+|\/+$/g, '')))].sort();
  const tops = rels.filter(
    (r) => !rels.some((o) => o !== r && (o === '' || r.startsWith(`${o}/`))),
  );
  const parents = tops.map((r) => r.split('/').slice(0, -1));
  const shared: string[] = [];
  for (
    let i = 0;
    parents.length > 0 && parents.every((p) => i < p.length && p[i] === parents[0]![i]);
    i += 1
  ) {
    shared.push(parents[0]![i]!);
  }
  return { tops, shared: shared.join('/') };
}
