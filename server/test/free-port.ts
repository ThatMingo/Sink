import net from 'node:net';

/** Below the ports Linux (32768 and up) and macOS (49152 and up) hand out by themselves. */
const FIRST = 20_000;
const COUNT = 10_000;

/**
 * A port nothing listens on, for a server that is off. A port the test opened and closed again isn't one: the system
 * may give it to another test running at the same time. It never gives out one this low. (Not 1 or 9: fetch refuses
 * those by itself and never tries to connect.)
 */
export const CLOSED_PORT = 2;

function isFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.listen(port, '127.0.0.1', () => server.close(() => resolve(true)));
  });
}

/**
 * A port for a program the test starts later, or for a server the test stops and then expects to be off. Never one the system gave (`listen(0)`): the system may give that one
 * to any other test running at the same time before the program takes it (dsh's test failed on GitHub that way).
 */
export async function freePort(): Promise<number> {
  for (let tries = 0; tries < 50; tries++) {
    const port = FIRST + Math.floor(Math.random() * COUNT);
    if (await isFree(port)) return port;
  }
  throw new Error('No free port found for this test.');
}
