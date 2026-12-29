#!/usr/bin/env node
// A fake `dsh web`: prints an address with a launch token and shows what reaches it.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { WebSocketServer } from 'ws';

const args = process.argv.slice(2);
const port = Number(args[args.indexOf('--port') + 1]);
fs.writeFileSync(
  path.join(process.env.DSH_HOME, 'started.json'),
  JSON.stringify({ args, env: process.env, pid: process.pid }),
);
const server = http.createServer((req, res) => {
  if (req.url.startsWith('/?token=')) {
    res.writeHead(200, {
      'Content-Type': 'text/html',
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'",
      'Set-Cookie': ['dsh_session=abc; HttpOnly; Path=/', 'sink_session=stolen; Path=/'],
    });
    return res.end('<title>dsh</title>dsh page');
  }
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ method: req.method, url: req.url, headers: req.headers, body }));
  });
});
const wss = new WebSocketServer({ server });
wss.on('connection', (ws, req) => {
  ws.send(JSON.stringify({ cookie: req.headers.cookie ?? null, host: req.headers.host }));
  ws.on('message', (m) => ws.send(`echo ${m}`));
});
server.listen(port, '127.0.0.1', () => {
  console.log(`\u001b[36mdsh\u001b[0m web UI at http://127.0.0.1:${port}/?token=launch-123`);
});
