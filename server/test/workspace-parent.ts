// A stand-in for Sink in workspace-client.test.ts: starts the workspace service and a program in it, says their
// process ids, then waits to be killed.
import path from 'node:path';
import { LocalWorkspace } from '../src/workspace/local.js';

const tmp = process.argv[2]!;
const local = await LocalWorkspace.start({
  roots: [path.join(tmp, 'projects')],
  build: 'test',
  onLog: () => {},
});
const program = await local.client.start({
  command: 'sleep',
  args: ['60'],
  cwd: path.join(tmp, 'projects'),
  env: { PATH: '/usr/local/bin:/usr/bin:/bin' },
});
console.log(`pids ${local.pid} ${program.pid}`);
setInterval(() => {}, 1000);
