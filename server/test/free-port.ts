import net from 'node:net';

/** Below the ports Linux (32768 and up) and macOS (49152 and up) hand out by themselves. */
const FIRST = 20_000;
const COUNT = 10_000;

function isFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.listen(port, '127.0.0.1', () => server.close(() => resolve(true)));
  });
}

/**
 * A port for a program the test starts later. Never one the system gave (`listen(0)`): the system may give that one
 * to any other test running at the same time before the program takes it (dsh's test failed on GitHub that way).
 */
export async function freePort(): Promise<number> {
  for (let tries = 0; tries < 50; tries++) {
    const port = FIRST + Math.floor(Math.random() * COUNT);
    if (await isFree(port)) return port;
  }
  throw new Error('No free port found for this test.');
}
