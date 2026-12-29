import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  WORKSPACE_ERROR_STATUS,
  WORKSPACE_JSON_MAX_BYTES,
  type WorkspaceErrorBody,
  type WorkspaceErrorKind,
} from '@sink/shared';

/** A failure with one of the fixed kinds (SINK-ARCHITECTURE.md, section 5.7). */
export class WorkspaceError extends Error {
  constructor(
    readonly kind: WorkspaceErrorKind,
    message: string,
    readonly extra: { protocol?: number; build?: string } = {},
  ) {
    super(message);
  }
}

/** Compares two strings without giving away, by the time it takes, how much of them matched. */
export function constantTimeEqual(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

/** What the operating system said, as one of the fixed kinds, in plain words. */
export function fromSystemError(err: unknown, what: string): WorkspaceError {
  if (err instanceof WorkspaceError) return err;
  const code = (err as NodeJS.ErrnoException | undefined)?.code;
  switch (code) {
    case 'ENOENT':
      return new WorkspaceError('not_found', `${what}: no such file or folder`);
    case 'EACCES':
    case 'EPERM':
      return new WorkspaceError('not_allowed', `${what}: no permission`);
    case 'EROFS':
      return new WorkspaceError('not_allowed', `${what}: the disk is read-only`);
    case 'EEXIST':
      return new WorkspaceError('already_exists', `${what}: already exists`);
    case 'ENOTEMPTY':
      return new WorkspaceError('bad_request', `${what}: the folder isn't empty`);
    case 'ENOSPC':
    case 'EDQUOT':
    case 'EFBIG':
      return new WorkspaceError('too_big', `${what}: the disk is full`);
    case 'ENOTDIR':
      return new WorkspaceError('bad_request', `${what}: part of the path is not a folder`);
    case 'EISDIR':
      return new WorkspaceError('bad_request', `${what}: that is a folder`);
    case 'ENAMETOOLONG':
      return new WorkspaceError('bad_request', `${what}: the name is too long`);
    case 'ELOOP':
      return new WorkspaceError('bad_request', `${what}: too many links in a row`);
    case 'EXDEV':
      return new WorkspaceError('bad_request', `${what}: can't move between disks`);
    case 'EINVAL':
      return new WorkspaceError('bad_request', `${what}: not possible`);
    default:
      return new WorkspaceError(
        'failed',
        `${what}: ${err instanceof Error ? err.message : String(err)}`,
      );
  }
}

export function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(text),
    'cache-control': 'no-store',
  });
  res.end(text);
}

export function sendError(res: ServerResponse, err: WorkspaceError): void {
  const body: WorkspaceErrorBody = {
    error: { kind: err.kind, message: err.message, ...err.extra },
  };
  if (res.headersSent) {
    // Part of a file was already sent: the only honest thing left is to cut the answer off.
    res.destroy(err);
    return;
  }
  sendJson(res, WORKSPACE_ERROR_STATUS[err.kind], body);
}

/** Reads a small JSON body (never a file's contents: those are streamed). */
export async function readJson(
  req: IncomingMessage,
  maxBytes = WORKSPACE_JSON_MAX_BYTES,
): Promise<Record<string, unknown>> {
  const type = String(req.headers['content-type'] ?? '');
  if (!/^application\/json\b/i.test(type))
    throw new WorkspaceError('bad_request', 'The request must be JSON');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > maxBytes) throw new WorkspaceError('too_big', 'The request is too big');
    chunks.push(chunk);
  }
  let value: unknown;
  try {
    value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new WorkspaceError('bad_request', 'The request is not valid JSON');
  }
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new WorkspaceError('bad_request', 'The request must be a JSON object');
  return value as Record<string, unknown>;
}

export function stringField(body: Record<string, unknown>, name: string): string {
  const value = body[name];
  if (typeof value !== 'string' || !value)
    throw new WorkspaceError('bad_request', `"${name}" is missing`);
  return value;
}

export function optionalStringField(
  body: Record<string, unknown>,
  name: string,
): string | undefined {
  const value = body[name];
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !value)
    throw new WorkspaceError('bad_request', `"${name}" must be a path`);
  return value;
}

export function booleanField(body: Record<string, unknown>, name: string): boolean {
  const value = body[name];
  if (value === undefined) return false;
  if (typeof value !== 'boolean')
    throw new WorkspaceError('bad_request', `"${name}" must be true or false`);
  return value;
}

/** A query value that must be there once. */
export function queryValue(url: URL, name: string): string {
  const values = url.searchParams.getAll(name);
  if (values.length !== 1 || !values[0])
    throw new WorkspaceError('bad_request', `"${name}" is missing`);
  return values[0];
}

/** A query value that may be left out, but is given at most once and not empty. */
export function optionalQueryValue(url: URL, name: string): string | undefined {
  const values = url.searchParams.getAll(name);
  if (values.length === 0) return undefined;
  if (values.length !== 1 || !values[0])
    throw new WorkspaceError('bad_request', `"${name}" is given wrongly`);
  return values[0];
}

/** A query switch: `1` or `true` is on, missing is off. */
export function queryFlag(url: URL, name: string): boolean {
  const value = url.searchParams.get(name);
  if (value === null) return false;
  if (value === '1' || value === 'true') return true;
  if (value === '0' || value === 'false') return false;
  throw new WorkspaceError('bad_request', `"${name}" must be 1 or 0`);
}

export function stringArrayField(body: Record<string, unknown>, name: string): string[] {
  const value = body[name];
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string'))
    throw new WorkspaceError('bad_request', `"${name}" must be a list of words`);
  return value as string[];
}

/** An environment: names and values, all text. */
export function envField(body: Record<string, unknown>, name: string): Record<string, string> {
  const value = body[name];
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new WorkspaceError('bad_request', `"${name}" must be names and values`);
  for (const [key, item] of Object.entries(value)) {
    if (
      typeof item !== 'string' ||
      !key ||
      key.includes('=') ||
      key.includes('\0') ||
      item.includes('\0')
    )
      throw new WorkspaceError('bad_request', `"${name}" holds a wrong entry: ${key}`);
  }
  return value as Record<string, string>;
}

export function optionalNumberField(
  body: Record<string, unknown>,
  name: string,
  min: number,
  max: number,
): number | undefined {
  const value = body[name];
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max)
    throw new WorkspaceError(
      'bad_request',
      `"${name}" must be a whole number from ${min} to ${max}`,
    );
  return value;
}
