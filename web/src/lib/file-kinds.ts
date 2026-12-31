import type { FileTreeEntry } from '@sink/shared';
import type { SinkIconName } from '../components/primitives';

/** What a file is, and its size and date in words: for the Files Panel. */
export const IMAGE_EXT = new Set([
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'avif',
  'bmp',
  'ico',
  'svg',
]);
const TEXT_EXT = new Set([
  'txt',
  'md',
  'json',
  'js',
  'jsx',
  'ts',
  'tsx',
  'mjs',
  'cjs',
  'css',
  'html',
  'yml',
  'yaml',
  'toml',
  'xml',
  'sh',
  'py',
  'rb',
  'go',
  'rs',
  'swift',
  'java',
  'kt',
  'c',
  'h',
  'cpp',
  'hpp',
  'sql',
  'env',
  'ini',
  'conf',
  'log',
  'csv',
]);
export const extOf = (name: string) =>
  name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : '';
export const isImage = (e: FileTreeEntry) =>
  !e.isDirectory && IMAGE_EXT.has(extOf(e.name)) && (e.size ?? 0) < 25 * 1024 * 1024;
export const isPdf = (e: FileTreeEntry) =>
  !e.isDirectory && extOf(e.name) === 'pdf' && (e.size ?? 0) < 60 * 1024 * 1024;
export const isText = (e: FileTreeEntry) =>
  !e.isDirectory && (TEXT_EXT.has(extOf(e.name)) || !e.name.includes('.'));

export function kindOf(e: FileTreeEntry): string {
  if (e.link === 'outside') return 'Link';
  if (e.isDirectory) return 'Folder';
  const ext = extOf(e.name);
  if (IMAGE_EXT.has(ext)) return `${ext.toUpperCase()} image`;
  if (ext === 'pdf') return 'PDF document';
  if (ext === 'zip' || ext === 'gz' || ext === 'tgz' || ext === 'tar' || ext === 'dmg')
    return `${ext.toUpperCase()} archive`;
  return ext ? `${ext.toUpperCase()} file` : 'Document';
}

export function formatSize(n: number | undefined): string {
  if (n === undefined) return '—';
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v >= 100 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}

export function formatDate(ms: number | undefined): string {
  if (!ms) return '—';
  const d = new Date(ms);
  const now = new Date();
  const time = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === now.toDateString()) return `Today at ${time}`;
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return `Yesterday at ${time}`;
  return `${d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })} at ${time}`;
}

export function entryIcon(e: FileTreeEntry): SinkIconName {
  if (e.link === 'outside') return 'outside';
  if (e.isDirectory) return 'folder';
  if (IMAGE_EXT.has(extOf(e.name))) return 'image';
  return 'file';
}
