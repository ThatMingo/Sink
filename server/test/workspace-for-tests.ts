// Loaded before every unit test file (`npm test`): programs that tests start run in a workspace service next to the
// test, as in Sink (SINK-ARCHITECTURE.md, section 5.8), working in the whole disk so tests can use any temporary
// folder. Server test files get it before their first test, as Sink starts it at start-up (so a test's timing doesn't
// include starting it); other test files only if one of their tests starts a program. It goes when the file ends.
import path from 'node:path';
import { setWorkspaceHost, setWorkspaceHostFactory } from '../src/workspace/host.js';
import { LocalWorkspace } from '../src/workspace/local.js';

const start = () =>
  LocalWorkspace.start({
    roots: ['/'],
    build: 'test',
    onLog: (level, message) => {
      if (level !== 'info') console.warn(`[test workspace] ${message}`);
    },
  });

setWorkspaceHostFactory(start);
const testFile = process.argv[1] ?? '';
if (testFile.includes(`${path.sep}server${path.sep}test${path.sep}`))
  setWorkspaceHost(await start());
