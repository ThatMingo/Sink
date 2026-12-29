import fs from 'node:fs';
import path from 'node:path';
import { SYSTEM_PACKAGES_FILE, WORKSPACE_RESTART_FILE } from '@sink/shared';
import { SystemPackagesKeeper, readWanted } from './programs/packages.js';
import { watchForRestart } from './restart.js';

/**
 * The agents' box's helper (docs/WORK/M5-PLAN.md): the one part of Sink that works as root there. The box's start
 * command (docker/workspace-start.sh) runs it twice:
 *
 * - `helper.js start`, before the workspace service: installs what is missing from the list, then ends. After the time
 *   limit it leaves the rest to the second one, so nothing keeps the box from starting.
 * - `helper.js watch <service>`, beside the service for as long as the box runs: does what changes in Core's list, and
 *   restarts the box when Core asks (restart.ts). `<service>`: the process number of the workspace service.
 *
 * Settings: SINK_WORKSPACE_CONFIG (Core's settings folder), SINK_WORKSPACE_STATE (this box's own notes),
 * SINK_WORKSPACE_BOX_PACKAGES (what came with the box).
 */
const START_MS = 10 * 60_000;
const LOOK_MS = 1000;
/** The service itself gives its programs 5 seconds (main.ts). */
const POLITE_MS = 10_000;

const env = process.env;
const configDir = env.SINK_WORKSPACE_CONFIG || '/etc/sink';
const wantedFile = path.join(configDir, SYSTEM_PACKAGES_FILE);
const keeper = new SystemPackagesKeeper({
  wantedFile,
  boxFile: env.SINK_WORKSPACE_BOX_PACKAGES || '/usr/local/share/sink/box-packages',
  stateDir: env.SINK_WORKSPACE_STATE || '/var/lib/sink',
  onLog: (message) => console.log(`System packages: ${message}`),
});
const failed = (err: unknown) =>
  console.error(`System packages: ${err instanceof Error ? err.message : String(err)}`);

if (process.argv[2] === 'start') {
  if (readWanted(wantedFile)?.packages.length)
    await keeper.apply(Date.now() + START_MS).catch(failed);
} else {
  const service = Number(process.argv[3]);
  if (Number.isSafeInteger(service) && service > 1)
    watchForRestart({
      file: path.join(configDir, WORKSPACE_RESTART_FILE),
      service,
      politeMs: POLITE_MS,
      lookMs: LOOK_MS,
      onLog: (message) => console.log(`Restart: ${message}`),
    });
  else console.error('Restart: no process number of the workspace service was given');

  let done = -1;
  const look = () => {
    const wanted = readWanted(wantedFile);
    if (!wanted || wanted.revision === done) return;
    done = wanted.revision;
    void keeper.apply().then(look, failed);
  };
  // The file's own state is asked, once a second: change messages don't cross between two boxes everywhere.
  fs.watchFile(wantedFile, { interval: LOOK_MS }, look);
  look();
}
