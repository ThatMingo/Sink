import fs from 'node:fs';
import { WORKSPACE_LISTENING_LINE } from '@sink/shared';
import { readWorkspaceConfig } from './config.js';
import { makeRoots } from './paths.js';
import { CgroupContainment, GroupContainment, type Containment } from './programs/containment.js';
import { createWorkspaceService } from './server.js';

/** Starts the workspace service (SINK-ARCHITECTURE.md, section 5). */
let config;
try {
  const fromStdin = process.argv.includes('--token-stdin') ? fs.readFileSync(0, 'utf8') : undefined;
  // The token file stays open no longer than needed.
  if (fromStdin !== undefined) fs.closeSync(0);
  config = readWorkspaceConfig(process.env, fromStdin);
} catch (err) {
  console.error(`Workspace service: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(2);
}
delete process.env.SINK_WORKSPACE_TOKEN;

// Where programs and everything they start are kept: their own control groups when Core gives a control group,
// else their own process groups (programs/containment.ts).
let containment: Containment;
try {
  containment = config.cgroup ? CgroupContainment.open(config.cgroup) : new GroupContainment();
} catch (err) {
  console.error(`Workspace service: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(2);
}

let roots;
try {
  roots = makeRoots(config.roots);
} catch (err) {
  console.error(`Workspace service: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(2);
}

const service = createWorkspaceService({
  token: config.token,
  roots,
  build: config.build,
  containment,
  packages: config.packages,
});
service.server.listen(config.port, config.host, () => {
  // The real port (the setting may say 0: any free one, when Core starts the service itself and reads this line).
  const address = service.server.address();
  const port = typeof address === 'object' && address ? address.port : config.port;
  console.log(`${WORKSPACE_LISTENING_LINE} ${config.host}:${port} (build ${config.build})`);
});

// Programs get a polite stop and a few seconds before the box goes (Docker waits 10 s by default).
let stopping = false;
const stop = () => {
  if (stopping) return;
  stopping = true;
  // Every program gets its stop, whatever another one's refusal; those still running are named (review M2, finding 9).
  void service.shutdown(5000).then(
    (left) => {
      for (const p of left)
        console.error(
          `Workspace service: program ${p.id} (${p.command}) is still running, processes ${p.pids.join(', ') || (p.pid ?? '?')}${p.problem ? `: ${p.problem}` : ''}`,
        );
      process.exit(left.length ? 1 : 0);
    },
    (err: unknown) => {
      console.error(
        `Workspace service: stopping failed: ${err instanceof Error ? err.message : String(err)}`,
      );
      process.exit(1);
    },
  );
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);

// Started by Core itself (no Workspace box yet): it goes when Core goes, even when Core was killed and couldn't say
// so, and takes its programs with it, as before the service existed.
if (process.argv.includes('--exit-with-parent')) {
  const parent = process.ppid;
  setInterval(() => {
    if (process.ppid !== parent) stop();
  }, 1000);
}
