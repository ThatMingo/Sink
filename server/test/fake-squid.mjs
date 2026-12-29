// A stand-in for Squid (server/src/internet-gateway.ts): checks and "runs" a settings file by only listening where it
// says. The real one is tried by the Docker image check (.github/workflows/image.yml).
import fs from 'node:fs';
import net from 'node:net';

const args = process.argv.slice(2);
const config = fs.readFileSync(args[args.indexOf('-f') + 1], 'utf8');
if (args.includes('parse')) process.exit(config.includes('refused.test') ? 1 : 0);
const [, host, port] = /^http_port (.+):(\d+)$/m.exec(config);
const server = net.createServer((socket) => socket.end());
server.on('error', (err) => {
  console.error(err.message);
  process.exit(1);
});
server.listen(Number(port), host);
