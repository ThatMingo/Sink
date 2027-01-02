import fsp from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import {
  PICTURE_MAX_BYTES,
  pictureType,
  WORKSPACE_PICTURES_MAX,
  type WorkspacePictures,
} from '@sink/shared';
import { readFile } from './files.js';
import { WorkspaceError, queryValue, readJson, sendJson, stringArrayField } from './http.js';

/**
 * Pictures anywhere in the box: agents make most of their screenshots in /tmp, outside the workspace folders. This is the
 * only way to a file out there, and it opens for nothing but a picture, by what is in the file.
 */
async function pictureAt(raw: string) {
  if (!path.isAbsolute(raw) || raw.includes('\0')) return null;
  try {
    const real = await fsp.realpath(raw);
    const st = await fsp.stat(real);
    if (!st.isFile() || st.size > PICTURE_MAX_BYTES) return null;
    const file = await fsp.open(real, 'r');
    try {
      const { buffer, bytesRead } = await file.read(Buffer.alloc(4096), 0, 4096, 0);
      const head = buffer.subarray(0, bytesRead);
      const svg = /\.svg$/i.test(raw) && /<svg[\s>]/i.test(head.toString('utf8'));
      if (!svg && !pictureType(head)) return null;
    } finally {
      await file.close();
    }
    return { real, size: st.size, mtimeMs: st.mtimeMs };
  } catch {
    return null;
  }
}

export async function findPictures(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const paths = stringArrayField(await readJson(req), 'paths');
  if (paths.length > WORKSPACE_PICTURES_MAX)
    throw new WorkspaceError('too_big', `More than ${WORKSPACE_PICTURES_MAX} paths`);
  const pictures: WorkspacePictures['pictures'] = [];
  for (let i = 0; i < paths.length; i += 16)
    for (const found of await Promise.all(paths.slice(i, i + 16).map(pictureAt)))
      pictures.push(found && { size: found.size, mtimeMs: found.mtimeMs });
  sendJson(res, 200, { pictures } satisfies WorkspacePictures);
}

export async function readPicture(
  url: URL,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const raw = queryValue(url, 'path');
  const found = await pictureAt(raw);
  if (!found) throw new WorkspaceError('not_found', `${raw}: no picture there`);
  const folder = [path.dirname(found.real)];
  const at = new URL(url);
  at.searchParams.set('path', found.real);
  await readFile({ given: folder, real: folder }, at, req, res);
}
