import type { WorkspaceRunResult } from '@sink/shared';
import type { Launched } from './containment.js';

export interface RunSpec {
  command: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
  stdin?: Buffer;
  timeoutMs: number;
  maxBytes: number;
  /** Core went away before the end (its request was cut): everything the run started is stopped. */
  signal?: AbortSignal;
}

/** How long output may still come after the program ended, from what it left running. */
const OUTPUT_AFTER_EXIT_MS = 1000;

/**
 * Gives back all the output of a program run to its end (Git, version checks, installs), started and kept by the
 * registry (`ProgramRegistry.runToEnd`). A time-out, too much output or Core going away ends everything it started
 * at once (SINK-ARCHITECTURE.md, section 5.5). What it leaves running in the background is the registry's to keep.
 */
export function collectRun(launched: Launched, spec: RunSpec): Promise<WorkspaceRunResult> {
  const { child } = launched;
  return new Promise((resolve) => {
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let outBytes = 0;
    let errBytes = 0;
    let timedOut = false;
    let tooBig = false;

    // Remembered (`Launched.stop`): a run stopped while it starts never runs, and no second stop is needed.
    const stopAll = () => {
      launched.stop();
    };
    const timer = setTimeout(() => {
      timedOut = true;
      stopAll();
    }, spec.timeoutMs);
    if (spec.signal?.aborted) stopAll();
    spec.signal?.addEventListener('abort', stopAll, { once: true });

    child.stdout.on('data', (data: Buffer) => {
      outBytes += data.length;
      if (outBytes > spec.maxBytes) {
        tooBig = true;
        stopAll();
      } else out.push(data);
    });
    child.stderr.on('data', (data: Buffer) => {
      errBytes += data.length;
      if (errBytes > spec.maxBytes) {
        tooBig = true;
        stopAll();
      } else err.push(data);
    });
    // A program that doesn't read its input is not an error.
    child.stdin.on('error', () => undefined);
    child.stdin.end(spec.stdin ?? undefined);
    // What it started in the background may keep its output open long after it ended, so `close` would wait for that
    // (review M2, fourth check: a run never answered, also past its time limit). Output still on its way gets a
    // moment; then the run answers, and what still runs stays kept by the registry.
    child.once('exit', () => {
      const drain = setTimeout(() => {
        child.stdout.destroy();
        child.stderr.destroy();
      }, OUTPUT_AFTER_EXIT_MS);
      drain.unref();
      child.once('close', () => clearTimeout(drain));
    });
    child.once('close', (code, signal) => {
      clearTimeout(timer);
      spec.signal?.removeEventListener('abort', stopAll);
      resolve({
        exitCode: code,
        signal,
        stdout: Buffer.concat(out).toString('base64'),
        stderr: Buffer.concat(err).toString('base64'),
        timedOut,
        tooBig,
      });
    });
  });
}
