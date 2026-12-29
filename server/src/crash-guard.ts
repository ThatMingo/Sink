// What Sink does with an error nobody caught (audit 2026-12-07, finding 11). Without this, Node ends the whole
// program on the first promise error nobody handled, which stops every running agent and, on the playground
// (restart is off on purpose), leaves Sink down until a redeploy.

export interface CrashGuardOptions {
  /** Writes the error to Diagnostics (the store redacts secrets) and the log. */
  record: (source: string, message: string) => void;
  /** Stops agents cleanly, then ends the program with this exit code. */
  shutdown: (reason: string, exitCode: number) => void;
}

function describe(err: unknown): string {
  if (err instanceof Error) return err.stack || err.message || err.name;
  try {
    return typeof err === 'string' ? err : (JSON.stringify(err) ?? String(err));
  } catch {
    return String(err);
  }
}

export function installCrashGuard(
  target: NodeJS.EventEmitter,
  opts: CrashGuardOptions,
): () => void {
  // A forgotten promise error (a background check, a fire-and-forget save): record it and keep running. One
  // failed background step must not end every agent's work.
  const onRejection = (reason: unknown) => {
    opts.record('process', `Unhandled error (Sink keeps running): ${describe(reason)}`);
  };
  // A real crash: Sink's state may be broken, so it stops its agents cleanly and ends, rather than going on.
  let crashed = false;
  const onException = (err: unknown) => {
    opts.record('process', `Sink stopped after an unexpected error: ${describe(err)}`);
    if (crashed) return;
    crashed = true;
    opts.shutdown('an unexpected error', 1);
  };
  target.on('unhandledRejection', onRejection);
  target.on('uncaughtException', onException);
  return () => {
    target.off('unhandledRejection', onRejection);
    target.off('uncaughtException', onException);
  };
}
