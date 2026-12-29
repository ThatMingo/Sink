// Sink's own copy of the Claude Agent SDK, downloaded from npm. Anthropic keeps all rights to the SDK, so Sink's images
// may not contain it (THIRD-PARTY.md); a Sink that runs from its source code has it from `npm install` instead.
//
// It goes into Sink's data folder, which agents can't open (in Docker their box doesn't even have it), never into the
// harness folder (docs/WORK/WALL-PLAN.md, step 1). Only the exact file this version of Sink was tested with is taken:
// its fingerprint is checked after the download and again each time Sink starts, before anything of it runs.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { runSinkToolAsync } from '../../sink-tools.js';

/** The version and fingerprint in package-lock.json (server/test/claude-sdk-download.test.ts holds them together). */
export const CLAUDE_SDK = {
  version: '0.3.357',
  integrity:
    'sha512-ToJ7vOvah9x9ZklHULF+sAVbiNWy9pMh7k5eAatQN2L/3Twbic3J6/CQT0C4K+EFWI0HOO312r1O9u849uOHYA==',
};
export type ClaudeSdkFile = typeof CLAUDE_SDK & { url?: string };

/** The library can't be had now. `checkAgainMs`: when it makes sense to try again. */
export class ClaudeSdkMissingError extends Error {
  readonly checkAgainMs = TRY_AGAIN_MS;
}

const DOWNLOAD_MS = 60_000;
/** After a failure nobody asks npm again for this long. */
export const TRY_AGAIN_MS = 60_000;
/** All Sink needs of the package: the library itself needs none of the other files. */
const FILES = ['package.json', 'sdk.mjs', 'LICENSE.md', 'README.md'];

export interface ClaudeSdkDownload {
  /** The folder of the checked library; downloads it when it isn't there. */
  folder(): Promise<string>;
  /** The next call asks npm again, also right after a failure. */
  tryAgainNow(): void;
  /** Deletes it. */
  remove(): Promise<void>;
}

export function createClaudeSdkDownload(
  dataDir: string,
  sdk: ClaudeSdkFile = CLAUDE_SDK,
): ClaudeSdkDownload {
  const home = path.join(dataDir, 'claude-agent-sdk');
  const file = path.join(home, `${sdk.version}.tgz`);
  const url =
    sdk.url ??
    `https://registry.npmjs.org/@anthropic-ai/claude-agent-sdk/-/claude-agent-sdk-${sdk.version}.tgz`;
  let ready: Promise<string> | null = null;
  let failed: { error: ClaudeSdkMissingError; at: number } | null = null;

  const fits = (bytes: Buffer) =>
    `sha512-${crypto.createHash('sha512').update(bytes).digest('base64')}` === sdk.integrity;

  async function download(): Promise<void> {
    const res = await fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_MS) });
    if (!res.ok) throw new Error(`npm answered ${res.status}`);
    const bytes = Buffer.from(await res.arrayBuffer());
    if (!fits(bytes)) throw new Error('the file isn’t the one Sink was tested with');
    // Whole or not at all: under another name first.
    const part = `${file}.part`;
    await fs.writeFile(part, bytes, { mode: 0o600 });
    await fs.rename(part, file);
  }

  async function prepare(): Promise<string> {
    await fs.mkdir(home, { recursive: true, mode: 0o700 });
    const there = await fs.readFile(file).catch(() => null);
    if (!there || !fits(there)) await download();
    // Unpacked anew from the checked file, so nothing left from before is ever run.
    const folder = path.join(home, sdk.version);
    await fs.rm(folder, { recursive: true, force: true });
    await fs.mkdir(folder, { mode: 0o700 });
    await runSinkToolAsync(
      'tar',
      [
        ...['-xzf', file, '-C', folder, '--strip-components=1'],
        ...FILES.map((name) => `package/${name}`),
      ],
      { timeout: 30_000 },
    );
    // Versions of earlier Sinks.
    for (const name of await fs.readdir(home)) {
      if (name !== path.basename(file) && name !== sdk.version)
        await fs.rm(path.join(home, name), { recursive: true, force: true });
    }
    return folder;
  }

  return {
    folder() {
      if (ready) return ready;
      if (failed && Date.now() - failed.at < TRY_AGAIN_MS) return Promise.reject(failed.error);
      const run = prepare().catch((err: unknown) => {
        const cause = (err as { cause?: { code?: string } }).cause?.code;
        const why = [err instanceof Error ? err.message : String(err), cause]
          .filter(Boolean)
          .join(', ');
        const error = new ClaudeSdkMissingError(
          `Sink needs Anthropic’s Agent SDK for Claude Code and couldn’t download it from npm (${why}). Sink tries again every minute.`,
          { cause: err },
        );
        if (ready === run) ready = null;
        failed = { error, at: Date.now() };
        throw error;
      });
      ready = run;
      return run;
    },
    tryAgainNow() {
      failed = null;
    },
    async remove() {
      await ready?.catch(() => undefined);
      ready = null;
      failed = null;
      await fs.rm(home, { recursive: true, force: true });
    },
  };
}
