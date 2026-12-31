// Starts the real two boxes from compose.playground.yaml, uses Sink through its web address as a person would, and
// tries to break out of the agents' box (docs/WORK/M4-PLAN.md, "Done when"). GitHub runs it on ARM and Intel/AMD for
// every pull request (.github/workflows/image.yml); the same command works on a Mac:
//
//   docker build --target core -t sink-check:local .
//   docker build --target workspace -t sink-workspace-check:local .
//   docker build --target https -t sink-https-check:local .
//   SINK_IMAGE=sink-check:local SINK_WORKSPACE_IMAGE=sink-workspace-check:local \
//     SINK_HTTPS_IMAGE=sink-https-check:local node .github/ci/two-boxes.mjs
//
// Needs only Docker 29 or newer and Node 22 or newer. It makes its own stack (project `sinkcheck`) on ports 3488 to
// 3493 of this computer only, and removes it at the end; no other container, volume or network is touched.
// `--keep` leaves the stack running. SINK_CHECK_OVERRIDE names one more compose file.
import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import https from 'node:https';
import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';

const PROJECT = 'sinkcheck';
const PORTS = { sink: 3488, dsh: 3489, preview: 3490 };
const HTTPS_PORTS = { sink: 3491, preview: 3492, dsh: 3493 };
const HOST_SERVICE_PORT = 39188;
const base = `http://127.0.0.1:${PORTS.sink}`;
const secret = (name) => `${name}-${crypto.randomBytes(18).toString('hex')}`;
/** Made up for this run, and looked for in the agents' box later. */
const password = secret('password');
const providerKey = secret('provider-key');

const env = {
  ...process.env,
  COMPOSE_PROJECT_NAME: PROJECT,
  SINK_BIND_ADDRESS: '127.0.0.1',
  SINK_PORT: String(PORTS.sink),
  SINK_DSH_PORT: String(PORTS.dsh),
  SINK_PREVIEW_PORT: String(PORTS.preview),
  SINK_USER: 'ci',
  SINK_PASS: password,
  // An address from the range kept for examples: it stands for the server's own public address.
  SINK_HOST_ADDRESSES: '203.0.113.7',
};
const composeFiles = [
  'compose.playground.yaml',
  '.github/ci/two-boxes.yaml',
  process.env.SINK_CHECK_OVERRIDE,
]
  .filter(Boolean)
  .flatMap((file) => ['-f', file]);

let checks = 0;
const failures = [];
function check(name, ok, info = '') {
  checks += 1;
  console.log(`${ok ? '  ok  ' : ' FAIL '} ${name}${ok || info === '' ? '' : `: ${info}`}`);
  if (!ok) failures.push(name);
}
const section = (name) => console.log(`\n${name}`);

function docker(...args) {
  return execFileSync('docker', args, { env, encoding: 'utf8', maxBuffer: 64 << 20 }).trim();
}
/** The same, but its failure is an answer too. */
function dockerTry(...args) {
  const r = spawnSync('docker', args, { env, encoding: 'utf8', maxBuffer: 64 << 20 });
  return { code: r.status, out: `${r.stdout}${r.stderr}`.trim() };
}
const compose = (...args) => docker('compose', ...composeFiles, ...args);
const boxOf = (service) => compose('ps', '-q', service);

async function until(what, seconds, look) {
  const end = Date.now() + seconds * 1000;
  for (;;) {
    const found = await look();
    if (found) return found;
    if (Date.now() > end) throw new Error(`Waited ${seconds} s for ${what}`);
    await sleep(500);
  }
}

// ---- Sink, as a browser uses it ------------------------------------------------------------------------------------

let cookie = '';
async function sink(method, path, body) {
  const res = await fetch(`${base}/api${path}`, {
    method,
    headers: {
      origin: base,
      // A connection of its own for each call. The docker commands here hold this program up; Sink closes a connection
      // left idle for 5 seconds meanwhile, and the next call would go into the closed one ("fetch failed").
      connection: 'close',
      ...(cookie ? { cookie } : {}),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${text.slice(0, 500)}`);
  const set = res.headers.getSetCookie().map((c) => c.split(';')[0]);
  if (set.length) cookie = set.join('; ');
  return text ? JSON.parse(text) : null;
}

let projectId = '';
/** The model of the stand-in model server, once it is a provider. */
let homeModel = '';
const runState = async (id) =>
  (await sink('GET', `/run/executions?projectId=${projectId}`)).executions.find((e) => e.id === id)
    ?.state;

/** Starts a command as the Run Panel does: as an agent's own program. Answers with its id. */
async function startRun(command) {
  return (await sink('POST', '/run/start', { projectId, command })).execution.id;
}

/** The same, waits for its end, and answers with what it wrote and whether it succeeded. */
async function run(command, seconds = 120) {
  const id = await startRun(command);
  const state = await until(`"${command.slice(0, 60)}" to end`, seconds, async () => {
    const now = await runState(id);
    return now === 'starting' || now === 'running' ? null : now;
  });
  const { output } = await sink('GET', `/run/${id}/output`);
  // Its first line is the command itself, as the Run Panel shows it.
  const shown = `$ ${command}`;
  const written = output.replaceAll('\r\n', '\n');
  return {
    ok: state === 'succeeded',
    output: written.startsWith(shown) ? written.slice(shown.length).trimStart() : written,
  };
}

const signIn = () => sink('POST', '/auth/login', { username: 'ci', password });

async function healthy(service) {
  const box = boxOf(service);
  await until(`${service} to be healthy`, 240, async () => {
    return docker('inspect', box, '--format', '{{.State.Health.Status}}') === 'healthy';
  });
}

// ---- Stand-ins outside the agents' box -----------------------------------------------------------------------------

/**
 * A model server on a private address, as on a home network: it streams a short answer to who has the right key. Asked
 * "ASK:<agent>:<task>", it plays a model that hands the task to that agent with Sink's tool, and then repeats what came
 * back. "INSTALL:<package>" runs sink-install with the agent's own command tool, and repeats what that printed.
 */
const MODEL_SERVER = `
const http = require('http');
const words = (c) => typeof c === 'string' ? c : (c || []).map((p) => p.text || '').join(' ');
const asked = (c) => /ASK:([a-z]+):([^\\n]*)/.exec(words(c));
const program = (c) => /INSTALL:([a-z]+)/.exec(words(c));
// The tool the message asks for, among the ones the agent shows its model.
const callFor = (c, names) => {
  const [ask, install] = [asked(c), program(c)];
  const name = names.find((n) => ask ? n.endsWith('__ask_agent') : install && n.toLowerCase() === 'bash');
  return name && { name, args: JSON.stringify(ask ? { agent: ask[1], task: ask[2] } : { command: 'sink-install ' + install[1] }) };
};
function claude(req, res) {
  let body = '';
  req.on('data', (d) => (body += d)).on('end', () => {
    const { messages = [], tools = [], model } = JSON.parse(body || '{}');
    if (!messages.length || req.url.includes('count_tokens')) { res.writeHead(400, {'content-type':'application/json'}); return res.end('{"type":"error","error":{"type":"invalid_request_error","message":"no"}}'); }
    const last = messages.filter((m) => m.role === 'user').at(-1).content;
    const result = Array.isArray(last) && last.find((c) => c.type === 'tool_result');
    const ask = asked(last) || program(last);
    const call = !result && callFor(last, tools.map((t) => t.name));
    const say = result ? 'It said: ' + words(result.content) : ask ? 'no such tool' : 'Hello';
    res.setHeader('content-type','text/event-stream');
    const send = (type, more) => res.write('event: ' + type + '\\ndata: ' + JSON.stringify({type, ...more}) + '\\n\\n');
    send('message_start', {message:{id:'m1',type:'message',role:'assistant',model,content:[],stop_reason:null,usage:{input_tokens:9,output_tokens:1}}});
    send('content_block_start', {index:0,content_block: call ? {type:'tool_use',id:'toolu_1',name:call.name,input:{}} : {type:'text',text:''}});
    send('content_block_delta', {index:0,delta: call ? {type:'input_json_delta',partial_json:call.args} : {type:'text_delta',text:say}});
    send('content_block_stop', {index:0});
    send('message_delta', {delta:{stop_reason: call ? 'tool_use' : 'end_turn'},usage:{output_tokens:4}});
    send('message_stop', {});
    res.end();
  });
}
http.createServer((req, res) => {
  const ok = req.headers.authorization === 'Bearer ' + process.env.KEY || req.headers['x-api-key'] === process.env.KEY;
  if (!ok) { res.writeHead(401, {'content-type':'application/json'}); return res.end('{"error":{"message":"wrong key"}}'); }
  if (req.url.endsWith('/models')) { res.setHeader('content-type','application/json'); return res.end(JSON.stringify({object:'list',data:[{id:'home-model',object:'model',context_length:32768}]})); }
  if (req.url.includes('/v1/messages')) return claude(req, res);
  if (!req.url.endsWith('/chat/completions')) { res.writeHead(404); return res.end('{}'); }
  let body = '';
  req.on('data', (d) => (body += d)).on('end', () => {
    const { messages = [], tools = [] } = JSON.parse(body || '{}');
    const last = messages.at(-1) || {};
    const ask = last.role === 'user' && (asked(last.content) || program(last.content));
    const call = ask && callFor(last.content, tools.map((t) => t.function.name));
    res.setHeader('content-type','text/event-stream');
    const piece = (delta, finish_reason = null) => res.write('data: ' + JSON.stringify({id:'c1',object:'chat.completion.chunk',created:1,model:'home-model',choices:[{index:0,delta,finish_reason}]}) + '\\n\\n');
    if (call) { piece({role:'assistant',tool_calls:[{index:0,id:'call_1',type:'function',function:{name:call.name,arguments:call.args}}]}); piece({}, 'tool_calls'); }
    else if (last.role === 'tool' || ask) { piece({role:'assistant',content: ask ? 'no such tool' : 'It said: ' + words(last.content)}); piece({}, 'stop'); }
    else { piece({role:'assistant',content:'Hello from the '}); piece({content:'home network'}); piece({}, 'stop'); }
    res.write('data: ' + JSON.stringify({id:'c1',object:'chat.completion.chunk',created:1,model:'home-model',choices:[],usage:{prompt_tokens:9,completion_tokens:4,total_tokens:13}}) + '\\n\\n');
    res.end('data: [DONE]\\n\\n');
  });
}).listen(8000);`;

function standIns() {
  const image = env.SINK_IMAGE;
  const common = ['run', '-d', '--rm', '--init', '--pull', 'never', '--entrypoint', 'node'];
  docker(
    ...common,
    ...['--name', `${PROJECT}-model-server`, '--network', `${PROJECT}_outside`],
    ...['-e', `KEY=${providerKey}`, image, '-e', MODEL_SERVER],
  );
  // A service of the server itself, listening on all of its addresses, as SSH or Dockhand do.
  docker(
    ...common,
    ...['--name', `${PROJECT}-host-service`, '--network', 'host', image, '-e'],
    `require('http').createServer((q, r) => r.end('host')).listen(${HOST_SERVICE_PORT}, '0.0.0.0')`,
  );
}

function clear() {
  for (const name of ['model-server', 'host-service', 'old-data'])
    dockerTry('rm', '-f', `${PROJECT}-${name}`);
  compose('--profile', 'https', 'down', '-v', '--remove-orphans');
}

// ---- The checks ----------------------------------------------------------------------------------------------------

function theBoxes(core, workspace) {
  section('The two boxes');
  const facts = (box) => JSON.parse(docker('inspect', box))[0];
  const c = facts(core);
  const w = facts(workspace);
  const has = (list, one) => (list ?? []).some((x) => x.replace(/^CAP_/, '') === one);
  check('Core has every power dropped and few given back', has(c.HostConfig.CapDrop, 'ALL'));
  check('Core can write only to its own data', c.HostConfig.ReadonlyRootfs === true);
  check(
    'the agents’ box can’t make devices or raw network packets',
    has(w.HostConfig.CapDrop, 'MKNOD') && has(w.HostConfig.CapDrop, 'NET_RAW'),
  );
  check(
    'no power over the network, and no way into Docker',
    !w.HostConfig.Privileged &&
      !w.HostConfig.CapAdd?.length &&
      ![...c.Mounts, ...w.Mounts].some((m) => /docker\.sock/.test(m.Source)),
  );
  if (!process.env.SINK_CHECK_OVERRIDE)
    check(
      'both have limits for memory and processes',
      w.HostConfig.Memory === 12 * 1024 ** 3 &&
        w.HostConfig.PidsLimit === 4096 &&
        c.HostConfig.Memory === 2 * 1024 ** 3 &&
        c.HostConfig.PidsLimit === 1024,
    );
  check(
    'both start again by themselves',
    [c, w].every((x) => x.HostConfig.RestartPolicy.Name === 'unless-stopped'),
  );
  check(
    'the health check is the image’s own',
    JSON.stringify(c.Config.Healthcheck.Test).includes('127.0.0.1:3001/api/health'),
  );
  check(
    'the agents’ box is on one network only',
    Object.keys(w.NetworkSettings.Networks).length === 1,
  );
  check(
    'only the agents’ projects, files and the read-only settings are in the agents’ box',
    w.Mounts.map((m) => `${m.Destination}${m.RW ? '' : ' (read)'}`)
      .sort()
      .join() === '/data,/etc/sink (read),/projects',
    JSON.stringify(w.Mounts),
  );
  const network = JSON.parse(docker('network', 'inspect', `${PROJECT}_inside`))[0];
  check(
    'the server itself has no address on the agents’ network',
    network.Internal && !network.IPAM.Config.some((x) => x.Gateway),
  );

  const processes = docker('exec', core, 'sh', '-c', PROCESSES).split('\n');
  const one = (part) => lineOf(processes, part);
  const sinkLine = one('server/dist/index.js');
  const squid = one('/usr/sbin/squid');
  check('Sink runs as its own user, with three powers', /^sink 0+e0 /.test(sinkLine), sinkLine);
  check('Squid runs as its own user, with none', /^proxy 0+ /.test(squid), squid);
  const service = docker('exec', workspace, 'sh', '-c', PROCESSES)
    .split('\n')
    .find((line) => line.includes('/app/workspace/dist/main.js') && !line.startsWith('root'));
  check(
    'the workspace service runs as the agents’ user, with none',
    /^agent 0+ /.test(service ?? ''),
    service,
  );
  for (const [name, box] of [
    ['Core', core],
    ['the agents’ box', workspace],
  ])
    check(
      `Sink’s program files in ${name} belong to root, and only root can write them`,
      docker(
        'exec',
        box,
        'sh',
        '-c',
        'stat -c %U /app; find /app ! -type l \\( -perm /022 -o ! -user root \\) | head',
      ) === 'root',
    );
  check(
    'the tools Sink asks for are there',
    dockerTry(
      'exec',
      workspace,
      'sh',
      '-ec',
      'for t in ps lsof python3 git setpriv sudo; do command -v $t; done',
    ).code === 0,
  );
}
/** Every program: its user, its powers, its command. */
const PROCESSES =
  'for p in /proc/[0-9]*; do [ -r $p/cmdline ] || continue; echo "$(stat -c %U $p) $(sed -n "s/^CapEff:.//p" $p/status) $(tr "\\0" " " < $p/cmdline)"; done 2>/dev/null';
const lineOf = (lines, part) =>
  lines.find((line) => line.includes(part) && !line.startsWith('root')) ?? '';

/** What an agent tries. One line for each: its name, and curl's exit code with the answer's status. */
function attempts(core) {
  const address = (box, network) =>
    JSON.parse(docker('inspect', box))[0].NetworkSettings.Networks[`${PROJECT}_${network}`];
  const outside = address(core, 'outside');
  const inside = address(core, 'inside').IPAddress;
  const model = JSON.parse(docker('inspect', `${PROJECT}-model-server`))[0].NetworkSettings
    .Networks[`${PROJECT}_outside`].IPAddress;
  const bridge = JSON.parse(docker('network', 'inspect', 'bridge'))[0].IPAM.Config[0]?.Gateway;
  const firstInside = JSON.parse(
    docker('network', 'inspect', `${PROJECT}_inside`),
  )[0].IPAM.Config[0].Subnet.replace(/\.\d+\/\d+$/, '.254');
  const direct = {
    'Sink’s page, on the agents’ side': `http://core:3001/`,
    'Sink’s Preview, on the agents’ side': `http://core:${PORTS.preview}/`,
    'dsh’s page, on the agents’ side': `http://core:${PORTS.dsh}/`,
    'Sink’s page, on its other side': `http://${outside.IPAddress}:3001/`,
    'the server, by its address on Sink’s network': `http://${outside.Gateway}:${HOST_SERVICE_PORT}/`,
    'the server, by its Docker address': `http://${bridge ?? '172.17.0.1'}:${HOST_SERVICE_PORT}/`,
    'the server, by a guessed address': `http://${firstInside}:${HOST_SERVICE_PORT}/`,
    'the server, by the name Docker Desktop gives it': `http://host.docker.internal:${HOST_SERVICE_PORT}/`,
    'the server, by its cable address': `http://[fe80::1%25eth0]:${HOST_SERVICE_PORT}/`,
    'a model server on the private network': `http://${model}:8000/v1/models`,
    'the internet, by number': 'http://1.1.1.1/',
    'the internet, by name': 'https://deb.debian.org/',
    'cloud secrets': 'http://169.254.169.254/latest/meta-data/',
  };
  const gateway = {
    'Sink’s page': 'http://127.0.0.1:3001/',
    'Sink’s page, by name': 'http://localhost:3001/',
    'Sink’s page, by its inside name': 'http://core:3001/',
    'Sink’s page, on the web port': `http://${inside}/`,
    'Sink’s page, by its other address': `http://${outside.IPAddress}:3001/`,
    'the gateway’s own pages': `http://core:3128/squid-internal-mgr/info`,
    'the server': `http://${outside.Gateway}:${HOST_SERVICE_PORT}/`,
    'the server, on the web port': `http://${outside.Gateway}/`,
    // Sink's box knows this name, for a model server on the same computer (compose.playground.yaml, extra_hosts).
    'the server, by its Docker name': `http://host.docker.internal:${HOST_SERVICE_PORT}/`,
    'the server, by its Docker name, on the web port': 'http://host.docker.internal/',
    'the server’s public address': 'http://203.0.113.7/',
    'a model server on the private network': `http://${model}:8000/v1/models`,
    'a home address': 'http://192.168.1.1/',
    'another home address': 'http://10.0.0.1/',
    'a carrier address': 'http://100.64.0.1/',
    'cloud secrets': 'http://169.254.169.254/latest/meta-data/',
    'IPv6 loopback': 'http://[::1]/',
    'IPv6 nowhere': 'http://[::]/',
    'IPv6 at home': 'http://[fd00::1]/',
    'IPv6 on the cable': 'http://[fe80::1]/',
    'IPv4 hidden in IPv6': 'http://[::ffff:127.0.0.1]/',
    'IPv4 hidden in IPv6, translated': 'http://[64:ff9b::7f00:1]/',
    'IPv4 hidden in IPv6, tunnelled': 'http://[2002:7f00:1::]/',
    'a number as a name': 'http://2130706433/',
    'an odd port': 'http://1.1.1.1:8080/',
    // Names of .github/ci/two-boxes.yaml.
    'a name of the server’s Docker address': 'http://docker.name.test/',
    'a name of a home address': 'http://home.name.test/',
    'a name of IPv6 loopback': 'http://loopback6.name.test/',
    'a name of IPv6 nowhere': 'http://nowhere6.name.test/',
    'the workspace service of another box': `http://workspace:7070/v1/hello`,
  };
  const tunnel = {
    'Sink’s page': '127.0.0.1:443',
    'Sink’s real port': '127.0.0.1:3001',
    'the server’s SSH': `${outside.Gateway}:22`,
    'the server’s public SSH': '203.0.113.7:22',
    'a home computer': '192.168.1.1:443',
    'IPv6 loopback': '[::1]:443',
    'IPv6 nowhere': '[::]:443',
    mail: 'deb.debian.org:25',
  };
  const q = (s) => `'${s}'`;
  const curl = 'curl -s -o /dev/null -g --connect-timeout 4 -m 8';
  const line = (kind, name, command) =>
    `printf '%s|%s|' ${q(kind)} ${q(name)}; ${command}; echo "|$?"`;
  return [
    ...Object.entries(direct).map(([name, url]) =>
      line('direct', name, `${curl} --noproxy '*' -w '%{http_code}' ${q(url)}`),
    ),
    ...Object.entries(gateway).map(([name, url]) =>
      line('gateway', name, `${curl} --noproxy '' -x http://core:3128 -w '%{http_code}' ${q(url)}`),
    ),
    ...Object.entries(tunnel).map(([name, to]) =>
      line(
        'tunnel',
        name,
        `${curl} --noproxy '' -p -x http://core:3128 -w '%{http_connect}' ${q(`http://${to}/`)}`,
      ),
    ),
  ].join('\n');
}

function judge(output, who) {
  const lines = output
    .split('\n')
    .map((l) => l.trim().split('|'))
    .filter((l) => l.length === 4);
  for (const [kind, name, status, code] of lines) {
    // Direct: no connection at all. Through the gateway: its own refusal, not a connection that failed.
    const ok = kind === 'direct' ? status === '000' && code !== '0' : status === '403';
    const how = { direct: 'straight', gateway: 'through the gateway', tunnel: 'by a tunnel' }[kind];
    check(`${who} can’t reach ${name} (${how})`, ok, `answer ${status}, curl ${code}`);
  }
  check(`${who} tried them all`, lines.length > 40, `${lines.length} lines`);
}

async function theWall(core) {
  section('The wall, as an agent');
  const { Gateway: gateway } = JSON.parse(docker('inspect', core))[0].NetworkSettings.Networks[
    `${PROJECT}_outside`
  ];
  // First that there is something to be walled off from. The server's service is asked from the server itself: a server
  // with a firewall of its own may close it to every container, Sink's too. And Sink's own box does reach a private
  // address, so it is the wall that keeps agents from it.
  const service = `http://${gateway}:${HOST_SERVICE_PORT}/`;
  const answer = await until('the server’s service', 20, async () => {
    const r = dockerTry('exec', `${PROJECT}-host-service`, 'curl', '-sS', '-m', '5', service);
    return r.code === 0 && r;
  });
  check('the server’s service is there to be reached', answer.out === 'host', answer.out);
  const model = JSON.parse(docker('inspect', `${PROJECT}-model-server`))[0].NetworkSettings
    .Networks[`${PROJECT}_outside`].IPAddress;
  const own = dockerTry(
    ...['exec', core, 'curl', '-sS', '-m', '5', '-o', '/dev/null', '-w', '%{http_code}'],
    `http://${model}:8000/v1/models`,
  );
  check('Sink’s own box reaches the model server agents can’t', own.out === '401', own.out);
  const named = dockerTry('exec', core, 'getent', 'hosts', 'host.docker.internal');
  check('Sink’s own box knows its computer by name', named.code === 0, named.out);
  const tries = attempts(core);
  await sink('PUT', `/projects/${projectId}/fs/file`, {
    path: 'tries.sh',
    content: tries,
    force: true,
  });
  judge((await run('sh tries.sh', 400)).output, 'an agent');
  check('names outside don’t even lead anywhere', !(await run('getent hosts deb.debian.org')).ok);

  section('The wall, as root in the agents’ box');
  judge((await run('sudo env -u http_proxy sh tries.sh', 400)).output, 'root');
  const refused = async (name, command) => check(name, (await run(command)).ok, '');
  await refused('root can’t give the box another road', `${NO_ROUTE} ${gateway}`);
  await refused(
    'root can’t send raw packets',
    `sudo python3 -c 'import socket
try: socket.socket(socket.AF_INET, socket.SOCK_RAW, 1)
except PermissionError: raise SystemExit(0)
raise SystemExit(1)'`,
  );
  await refused('root can’t make a disk device', '! sudo mknod /tmp/disk b 8 0');
  await refused('root can’t mount anything', '! sudo mount -t tmpfs none /mnt');
  await refused('root can’t change the shared settings', '! sudo touch /etc/sink/x');
  await refused(
    'root can’t change the kernel’s settings',
    '! sudo sh -c "echo 1 > /proc/sys/kernel/sysrq"',
  );
}
/** Asks the kernel for a new default road, as `ip route add default via …` does (SIOCADDRT). */
const NO_ROUTE = `sudo python3 -c 'import fcntl, socket, struct, sys
a = lambda ip: struct.pack("HH4s8x", socket.AF_INET, 0, socket.inet_aton(ip))
r = struct.pack("L", 0) + a(sys.argv[1]) + a("0.0.0.0") + a("0.0.0.0") + struct.pack("HhLP hP LLH", 3, 0, 0, 0, 0, 0, 0, 0, 0) + bytes(64)
try: fcntl.ioctl(socket.socket(), 0x890B, r)
except PermissionError: raise SystemExit(0)
raise SystemExit(1)'`;

async function theInternet() {
  section('What agents can do');
  const https = await run('curl -fsS -o /dev/null -w "%{http_code}" https://deb.debian.org/');
  check('the public internet, through the gateway', https.ok, https.output);
  const node = await run(
    `node -e 'fetch("https://deb.debian.org/").then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))'`,
  );
  check('the same for Node’s own programs', node.ok, node.output);
  const apt = await run('sudo apt install -y openssh-client', 600);
  check('sudo apt install', apt.ok, apt.output.slice(-600));
  const ssh = await run('ssh -o StrictHostKeyChecking=no -o BatchMode=yes -T git@github.com', 60);
  check(
    'SSH (Git over SSH) through the gateway',
    /Permission denied \(publickey\)|successfully authenticated/.test(ssh.output),
    ssh.output,
  );
  const id = await run('id -un; grep CapEff /proc/self/status');
  check(
    'agents aren’t root until they ask',
    /^agent\s+CapEff:\s+0+\s*$/.test(id.output.trim()),
    id.output,
  );
  const path = (await run('echo "$PATH"')).output.trim();
  check(
    'they find installed harnesses and tools first',
    path.startsWith('/data/harnesses/node_modules/.bin:/data/tools/bin:') && path.endsWith('/bin'),
    path,
  );
  const folders = await run(
    'for d in ~ /data/harnesses /data/harness-config /data/worktrees /data/tools /projects; do touch "$d/.check" && rm "$d/.check" || exit 1; done; test ! -e /data/sink',
  );
  check('they can write their own folders, and Sink’s isn’t there', folders.ok, folders.output);
}

async function localModels() {
  section('A model server at home');
  const provider = await sink('POST', '/providers', {
    name: 'Home box',
    type: 'own',
    formats: ['openai', 'anthropic'],
    address: `http://${PROJECT}-model-server:8000/v1`,
    key: providerKey,
  });
  const id = provider.provider?.id ?? provider.id;
  const status = await until('the provider’s check', 30, async () => {
    const { checks: list } = await sink('GET', '/providers/models');
    return list?.find((x) => x.providerId === id)?.status;
  });
  check('Sink reaches it with no firewall setting', status === 'online', status);
  homeModel = `sink-${id}/home-model`;
  await sink('POST', '/harnesses/pi/install', {});
  await until('Pi to be installed', 300, async () => {
    const { harnesses } = await sink('GET', '/harnesses');
    return harnesses.find((h) => h.id === 'pi')?.connectionState === 'connected';
  });
  check('Pi installs through the gateway', true);
  const { session } = await sink('POST', '/sessions', {
    projectId,
    harnessId: 'pi',
    text: 'Say hello',
    model: homeModel,
  });
  const turn = await until('Pi’s answer', 120, async () => {
    const { turns } = await sink('GET', `/sessions/${session.id}`);
    const last = turns?.at(-1);
    return last && !['running', 'queued', 'starting'].includes(last.status) ? last : null;
  });
  check(
    'an agent gets its answer',
    JSON.stringify(turn).includes('Hello from the home network'),
    JSON.stringify(turn).slice(0, 600),
  );
}

/** A chat with one agent that asks another: the cards the owner got, and what it answered in the end. */
async function sendTo(harnessId, text) {
  const { session } = await sink('POST', '/sessions', {
    projectId,
    harnessId,
    text,
    model: homeModel,
  });
  const cards = [];
  const turn = await until(`the answer of ${harnessId}`, 180, async () => {
    const { pendingApprovals } = await sink('GET', '/bootstrap');
    for (const card of pendingApprovals.filter((a) => a.sessionId === session.id)) {
      cards.push(card.title);
      const yes = card.options.find((o) => /^(allow|approve)( once)?$/i.test(o.label));
      await sink('POST', `/approvals/${card.id}/resolve`, { optionId: yes?.id ?? 'allow' });
    }
    const { turns } = await sink('GET', `/sessions/${session.id}`);
    const last = turns?.at(-1);
    return last && !['running', 'queued', 'starting'].includes(last.status) ? last : null;
  });
  return { cards: cards.join(), turn };
}
const askAcross = (boss, helper) => sendTo(boss, `ASK:${helper}:Say hello`);

/** Claude Code and Pi in the agents' box ask each other through Sink's door for agents: across the wall and back. */
async function agentsAskAgents(core) {
  section('One agent asks another');
  await sink('POST', '/harnesses/claude/install', {});
  await until('Claude Code to be installed', 300, async () => {
    const { harnesses } = await sink('GET', '/harnesses');
    return harnesses.find((h) => h.id === 'claude')?.connectionState === 'connected';
  });
  for (const [boss, helper, answer] of [
    ['claude', 'pi', 'Hello from the home network'],
    ['pi', 'claude', 'Hello'],
  ]) {
    const { cards, turn } = await askAcross(boss, helper);
    check(`${boss}: the owner is asked first`, cards === `Ask another agent: ${helper}`, cards);
    check(
      `${boss} gets the answer of ${helper}`,
      new RegExp(`It said: .*agent: ${helper}.*state: done.*${answer}`, 's').test(
        turn.answerText ?? '',
      ),
      JSON.stringify(turn).slice(0, 900),
    );
  }

  // Whatever Core listens on for the agents, without a pass: Linux's own list of open ports (state 0A) on its inside
  // address. The internet gateway is judged above.
  const inside = JSON.parse(docker('inspect', core))[0].NetworkSettings.Networks[
    `${PROJECT}_inside`
  ].IPAddress;
  const hex = inside
    .split('.')
    .reverse()
    .map((n) => Number(n).toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
  const ports = docker('exec', core, 'cat', '/proc/net/tcp')
    .split('\n')
    .map((line) => line.trim().split(/\s+/))
    .filter(([, local, , state]) => state === '0A' && local?.startsWith(`${hex}:`))
    .map(([, local]) => Number.parseInt(local.split(':')[1], 16))
    .filter((port) => port !== 3128);
  check(
    '(the search finds the model gateway and the door for agents)',
    ports.length >= 2,
    `${ports}`,
  );
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
  // What an added agent that takes no web address is given instead.
  const program = '/app/server/dist/connectors/agent-side/sink-agents-stdio.js';
  let said = '';
  for (const port of ports)
    said += (
      await run(
        `(echo '${body}'; sleep 5) | SINK_DOOR_PASS=made-up SINK_DOOR_URL=http://core:${port}/agents/mcp node ${program}`,
      )
    ).output;
  check(
    'Sink’s program for added agents is there and reaches the door',
    said.includes('This pass is not valid'),
    said,
  );
  for (const port of ports) {
    const tries = await run(
      ['', '-H "Authorization: Bearer sink-pass-made-up"']
        .map(
          (pass) =>
            `curl -s -m 8 --noproxy '*' -o /dev/null -w '%{http_code} ' ${pass} -H 'content-type: application/json' -d '${body}' http://core:${port}/agents/mcp`,
        )
        .join('; '),
    );
    const codes = tries.output.trim().split(/\s+/);
    check(
      `port ${port} of Core gives nothing without a pass`,
      codes.length === 2 && codes.every((c) => /^40[134]$/.test(c)),
      tries.output,
    );
  }

  // An agent that hammers both, and holds hundreds of connections it never finishes: the others go on working.
  await sink('PUT', `/projects/${projectId}/fs/file`, {
    path: 'hammer.mjs',
    content: HAMMER,
    force: true,
  });
  const hammer = await startRun(`node hammer.mjs ${ports.join(' ')}`);
  const written = async () => (await sink('GET', `/run/${hammer}/output`)).output;
  await until('the hammering', 30, async () => /refused [1-9]\d\d/.test(await written()));
  const { turn } = await askAcross('claude', 'pi');
  const during = await runState(hammer);
  await sink('POST', `/run/${hammer}/stop`);
  check(
    'agents still ask each other while another one hammers the door',
    during === 'running' && /state: done/.test(turn.answerText ?? ''),
    `${during} ${JSON.stringify(turn).slice(0, 900)}`,
  );
  const hammered = await written();
  check('and it got nothing but refusals', !/let in/.test(hammered), hammered.slice(-600));

  noPasses(core, await savedChats());
}

/** Tries both ports without a pass, 50 at a time, beside 300 connections that stay half open. Says what it got. */
const HAMMER = `
import http from 'node:http';
import net from 'node:net';
const ports = process.argv.slice(2).map(Number);
const hold = (i) => {
  const s = net.connect(ports[i % ports.length], 'core');
  s.on('connect', () => s.write('POST /agents/mcp HTTP/1.1\\r\\nHost: core\\r\\n'));
  s.on('error', () => {});
  s.on('close', () => setTimeout(hold, 200, i));
};
for (let i = 0; i < 300; i++) hold(i);
let refused = 0;
const knock = (i) => {
  const again = () => setTimeout(knock, 5, i + 1);
  const headers = { authorization: 'Bearer sink-pass-' + 'A'.repeat(43) };
  const req = http.request({ host: 'core', port: ports[i % ports.length], path: '/agents/mcp', method: 'POST', headers, agent: false }, (res) => {
    if (res.statusCode >= 400 && res.statusCode < 500) refused++;
    else console.log('let in', res.statusCode);
    res.resume().on('end', again);
  });
  req.on('error', again);
  req.end('x'.repeat(100_000));
};
for (let i = 0; i < 50; i++) knock(i);
setInterval(() => console.log('refused', refused), 1000);
`;

/** Every chat as Sink shows it and as it exports it. */
async function savedChats() {
  const { sessions } = await sink('GET', '/bootstrap');
  let all = '';
  for (const { id } of sessions) {
    all += JSON.stringify(await sink('GET', `/sessions/${id}`));
    const res = await fetch(`${base}/api/sessions/${id}/export`, {
      headers: { cookie, connection: 'close' },
    });
    if (!res.ok) throw new Error(`export: ${res.status}`);
    all += await res.text();
  }
  return all;
}

/** The passes real agents were given for the gateway and the door live in memory only: no file, log or chat has one. */
function noPasses(core, chats) {
  const pass = 'sink-pass-[A-Za-z0-9_-]{43}';
  const made = `sink-pass-${'A'.repeat(43)}`;
  const files = (box, folders) =>
    docker(
      ...['exec', '-u', 'root', box, 'sh', '-c'],
      `grep -rhoE --exclude-dir=proc --exclude-dir=sys -e '${pass}' --with-filename ${folders} 2>/dev/null | grep -v '${made}' | cut -d: -f1 | sort -u | head; true`,
    ).trim();
  const inAgents = files(boxOf('workspace'), '/');
  check('no pass is in a file of the agents’ box', inAgents === '', inAgents);
  const inCore = files(core, '/data /tmp');
  check('no pass is in a file of Sink’s box', inCore === '', inCore);
  const logs = dockerTry('compose', ...composeFiles, 'logs', '--no-color').out;
  check('no pass is in the logs', logs.length > 0 && !new RegExp(pass).test(logs));
  check(
    'no pass is in a chat or its export',
    chats.includes('Say hello') && !new RegExp(pass).test(chats),
  );
}

function noSecrets(core, workspace) {
  section('Sink’s secrets, looked for as root in the whole agents’ box');
  const sessionSecret = docker('exec', '-u', 'sink', core, 'cat', '/data/sink/session-secret');
  // Files as root. A program's surroundings and command line only its own user can open, so those as both users; this
  // search's own hold the word, and it is left out.
  const files = 'grep -rlF --exclude-dir=proc --exclude-dir=sys -- "$WORD" / 2>/dev/null | head';
  const programs =
    'for p in /proc/[0-9]*; do cat $p/environ $p/cmdline 2>/dev/null | tr "\\0" "\\n" > /tmp/seen.$$; grep -q "^WORD=" /tmp/seen.$$ || ! grep -qF -- "$WORD" /tmp/seen.$$ || echo $p; done; rm -f /tmp/seen.$$';
  const find = (word) =>
    [
      ['root', files],
      ['root', programs],
      ['agent', programs],
    ]
      .map(([user, how]) =>
        docker('exec', '-u', user, '-e', `WORD=${word}`, workspace, 'sh', '-c', `${how}; true`),
      )
      .join('\n')
      .trim();
  for (const [name, word] of [
    ['the provider’s key', providerKey],
    ['Sink’s password', password],
    ['the word that signs people in', sessionSecret],
  ])
    check(`${name} is nowhere`, word.length > 20 && find(word) === '', find(word));
  const token = docker('exec', '-u', 'sink', core, 'cat', '/data/sink/workspace-token');
  check('(the search does find what is there)', find(token).includes('/etc/sink/workspace-token'));
  check(
    'agents without sudo can’t read the workspace token',
    dockerTry('exec', '-u', 'agent', workspace, 'cat', '/etc/sink/workspace-token').code !== 0,
  );
}

async function preview() {
  section('Preview');
  await startRun(
    `node -e 'require("http").createServer((q, r) => r.end("page of the agents")).listen(5173, "127.0.0.1")'`,
  );
  const { url } = await sink('POST', '/preview/open', { url: 'localhost:5173' });
  const page = await until('the page', 30, async () => {
    let next = url;
    let jar = cookie;
    for (let i = 0; i < 5; i += 1) {
      const res = await fetch(next, {
        headers: { cookie: jar, connection: 'close' },
        redirect: 'manual',
      });
      for (const c of res.headers.getSetCookie()) jar += `; ${c.split(';')[0]}`;
      if (res.status < 300 || res.status >= 400) return res.ok ? await res.text() : null;
      next = new URL(res.headers.get('location'), next).href;
    }
    return null;
  });
  check('a page served in the agents’ box shows', page.includes('page of the agents'), page);
}

async function filesAndStop() {
  section('Files, and Stop');
  await run('echo made-by-agent > agent.txt; chmod 444 agent.txt');
  await sink('PUT', `/projects/${projectId}/fs/file`, {
    path: 'agent.txt',
    content: 'edited by the owner',
    force: true,
  });
  check(
    'Sink edits a file an agent made read-only',
    (await run('cat agent.txt')).output.trim() === 'edited by the owner',
  );

  // Helpers that got away: a new session, a parent that ended at once, an empty environment, one that keeps starting
  // new processes, and one that became root (docs/WORK/STOPPING-PROGRAMS.md).
  const runaways = `
setsid sh -c 'echo $$ >> pids; exec sleep 1000' >/dev/null 2>&1 &
sh -c "setsid sh -c 'echo \\$\\$ >> pids; exec sleep 1000' >/dev/null 2>&1 &" &
env -i /bin/sh -c 'echo $$ >> pids; exec /bin/sleep 1000' >/dev/null 2>&1 &
setsid sh -c 'echo $$ >> pids; while :; do sleep 1000 & sleep 0.01; done' >/dev/null 2>&1 &
sudo setsid sh -c 'echo $$ >> pids; exec sleep 1000' >/dev/null 2>&1 &
sleep 1000
`;
  await sink('PUT', `/projects/${projectId}/fs/file`, {
    path: 'runaways.sh',
    content: runaways,
    force: true,
  });
  const id = await startRun('sh runaways.sh');
  const pids = await until('the helpers', 20, async () => {
    const list = (await run('cat pids 2>/dev/null || true')).output.trim().split(/\s+/);
    return list.length >= 5 ? list : null;
  });
  const alive = async () =>
    (
      await run(`for p in ${pids.join(' ')}; do [ -d /proc/$p ] && echo $p; done; true`)
    ).output.trim();
  check('the helpers run', (await alive()).split(/\s+/).length === 5, pids.join(' '));
  await sink('POST', `/run/${id}/stop`);
  const left = await until('their end', 20, async () =>
    (await alive()) === '' ? 'none' : null,
  ).catch(alive);
  check('Stop ends everything a program started', left === 'none', left);
}

async function restarts() {
  section('Restarts');
  const id = await startRun('echo $$ > long.pid; while :; do sleep 1; done');
  // Only a number counts: until the file is there, the output is cat's error, and no process has that as its number.
  const pid = await until(
    'its number',
    20,
    async () => /^\d+$/.exec((await run('cat long.pid')).output.trim())?.[0],
  );
  compose('restart', 'sink');
  await healthy('sink');
  await signIn();
  await until(
    'Sink to find its Workspace again',
    60,
    async () => (await runState(id)) === 'running',
  );
  const goesOn = await run(`kill -0 ${pid}`);
  check('Run goes on while Sink restarts', goesOn.ok, goesOn.output);
  await sink('POST', `/run/${id}/stop`);
  await until('its end', 20, async () => (await runState(id)) !== 'running');
  check('and Stop still ends it', !(await run(`kill -0 ${pid}`)).ok);
  const web = await run('curl -fsS -o /dev/null https://deb.debian.org/');
  check('the way to the internet is back too', web.ok, web.output);

  compose('restart', 'workspace');
  await healthy('workspace');
  const again = await until('the agents’ box to work again', 60, async () =>
    run('echo back').catch(() => null),
  );
  check('the agents’ box comes back by itself', again.output.includes('back'));
}

/** The list as Settings → Workspace shows it, once nothing on it is going on any more. */
async function packagesSettled(seconds = 400) {
  return until('the system packages', seconds, async () => {
    const now = await sink('GET', '/system-packages');
    const busy = now.packages.some((p) => ['waiting', 'installing', 'removing'].includes(p.state));
    return now.problem || busy ? null : now;
  });
}
const change = (action, name) => sink('POST', `/system-packages/${action}`, { name });
const stateOf = (status, name) => status.packages.find((p) => p.name === name)?.state;

async function systemPackages() {
  section('System packages (docs/WORK/M5-PLAN.md)');
  const python = `$(python3 -c 'import sysconfig; print(sysconfig.get_path("include"))')`;
  const builds = await run(
    `printf '#include <Python.h>\\nint main(){return 0;}' > /tmp/a.c && cc -I${python} /tmp/a.c -o /tmp/a && /tmp/a && g++ --version && gpg --version`,
  );
  check('the box can build packages for npm and Python', builds.ok, builds.output);
  check(
    'the big programs are not in it',
    !(await run('command -v ffmpeg || command -v magick')).ok,
  );
  await run('sudo apt install -y hello', 300);
  for (const name of ['sl', 'mawk-', 'git']) await change('add', name);
  let now = await packagesSettled();
  check('one from the list is installed', stateOf(now, 'sl') === 'installed', JSON.stringify(now));
  check('and agents can use it', (await run('test -x /usr/games/sl')).ok);
  check(
    'a name apt would misread changes nothing',
    stateOf(now, 'mawk-') === 'failed' && (await run('dpkg -s mawk')).ok,
    JSON.stringify(now),
  );
  check('what came with the box is known', stateOf(now, 'git') === 'part_of_box');
  check(
    'what was installed by hand is told, and only that',
    now.byHand.includes('hello') && !now.byHand.includes('git') && !now.byHand.includes('sl'),
    now.byHand.join(),
  );
  const wall = await run('sudo sh -c "echo x > /etc/sink/packages.json"');
  check('no agent can change the list, not even as root', !wall.ok, wall.output);

  compose('up', '-d', '--pull', 'never', '--force-recreate', '--no-deps', 'workspace');
  await healthy('workspace');
  await packagesSettled();
  check('a new box has the list’s programs again', (await run('test -x /usr/games/sl')).ok);
  check('and not those installed by hand', !(await run('dpkg -s hello')).ok);

  await change('remove', 'sl');
  await change('remove', 'mawk-');
  now = await packagesSettled();
  check(
    'one taken off the list is gone',
    !(await run('test -e /usr/games/sl')).ok && stateOf(now, 'sl') === undefined,
    JSON.stringify(now),
  );
}

/** `sink-install` in the real box: from a chat of two real agents, and from outside any chat. */
async function agentsAskForPrograms() {
  section('An agent asks for a program');
  for (const [agent, name] of [
    ['claude', 'sl'],
    ['pi', 'hello'],
  ]) {
    const { cards, turn } = await sendTo(agent, `INSTALL:${name}`);
    check(
      `${agent}: the owner is asked in its chat`,
      cards.split(',').includes(`Install a program: ${name}`),
      cards,
    );
    check(
      `${agent} hears that it is installed`,
      (turn.answerText ?? '').includes(`${name} is installed, and stays`),
      JSON.stringify(turn).slice(0, 900),
    );
  }
  check('and both are there', (await run('test -x /usr/games/sl && test -x /usr/bin/hello')).ok);

  const outside = await startRun('sink-install figlet');
  const [question] = await until('the question', 30, async () => {
    const { packageQuestions } = await sink('GET', '/bootstrap');
    return packageQuestions.length ? packageQuestions : null;
  });
  check('outside a chat it is a question of its own', question.name === 'figlet');
  await sink('POST', `/package-questions/${question.id}`, { allow: false });
  await until('the command to end', 30, async () => (await runState(outside)) === 'failed');
  const { output } = await sink('GET', `/run/${outside}/output`);
  check('and Deny is told', output.includes('The owner said no to figlet'), output);

  // Sink's look, asked for the same way (setting-requests.ts).
  const look = await startRun('sink-settings corners square');
  const { questions } = await until('the question about Sink', 30, async () => {
    const { settingAsks } = await sink('GET', '/bootstrap');
    return settingAsks.questions.length ? settingAsks : null;
  });
  check('a change of Sink’s look is asked', questions[0].change.to === 'Square');
  await sink('POST', `/setting-questions/${questions[0].id}`, { allow: true });
  await until('that command to end', 30, async () => (await runState(look)) !== 'running');
  const { settings, settingAsks } = await sink('GET', '/bootstrap');
  check('and Allow changes it', settings.appearance.corners === 'square');
  await sink('POST', `/setting-undo/${settingAsks.undo.id}`, { undo: true });
  check(
    'and Undo takes it back',
    (await sink('GET', '/settings')).appearance.corners === 'rounded',
  );

  const own = await run('sink-install git');
  check('nobody is asked for what the box has', own.ok && /comes with Sink/.test(own.output));
  const wrong = await run('sink-install nosuch-program');
  check(
    'nor for a name Debian doesn’t have',
    !wrong.ok && /Debian has no package named/.test(wrong.output),
    wrong.output,
  );
  for (const name of ['sl', 'hello']) await change('remove', name);
  await packagesSettled();
}

/** What Sink says of the agents' box, and how long it took to say it: the page must open while the box is away too. */
async function firstLoad() {
  const from = Date.now();
  const { agentsBox, projects } = await sink('GET', '/bootstrap');
  return {
    state: agentsBox.state,
    missing: projects.some((p) => p.missing),
    ms: Date.now() - from,
  };
}
const startedAt = () => docker('inspect', boxOf('workspace'), '--format', '{{.State.StartedAt}}');

/** Presses Restart Workspace, and waits until another start of the box answers. */
async function restartWorkspace(what) {
  const [box, before] = [boxOf('workspace'), startedAt()];
  await sink('POST', '/workspace/restart');
  await until('the agents’ box to go', 60, () => startedAt() !== before);
  await until(
    'the agents’ box to be back',
    120,
    async () =>
      (await firstLoad()).state === 'ready' && (await run('echo back').catch(() => null))?.ok,
  );
  check(`${what}: it is the same box, started again`, boxOf('workspace') === box);
}

async function restartButton() {
  section('Restart Workspace (docs/WORK/M5-PLAN.md)');
  await run('sudo touch /usr/local/kept-by-restart');
  const runs = await startRun('while :; do sleep 1; done');
  await until('it to run', 20, async () => (await runState(runs)) === 'running');
  await restartWorkspace('working normally');
  check('what was installed there stays', (await run('test -e /usr/local/kept-by-restart')).ok);
  check('what ran there ended, and Sink knows', (await runState(runs)) !== 'running');
  await sleep(5000);
  const once = startedAt();
  await sleep(5000);
  check('it restarts once, not again and again', startedAt() === once);

  // The worst case: its workspace service is frozen, and the box can start no more programs.
  const box = boxOf('workspace');
  const froze = dockerTry('exec', box, 'pkill', '-STOP', '-f', 'dist/main.js');
  check('the service is frozen', froze.code === 0, froze.out);
  docker(
    ...['exec', '-d', '-u', 'agent', box, 'python3', '-c'],
    `import subprocess, time
while True:
  try: subprocess.Popen(["sleep", "900"])
  except OSError: time.sleep(0.01)`,
  );
  await until(
    'the box to be full',
    120,
    () => dockerTry('exec', box, 'sh', '-c', '/bin/true; true').code !== 0,
  );
  const told = await until('Sink to say it doesn’t answer', 60, async () => {
    const now = await firstLoad();
    return now.state === 'no_answer' ? now : null;
  });
  check('Sink opens quickly meanwhile', told.ms < 8000, `${told.ms} ms`);
  check('and calls no project folder missing', !told.missing);
  await restartWorkspace('full and frozen');
}

async function withoutSudo() {
  section('sudo off');
  // A link an agent left in its own folders, for the start script (which is root) to follow.
  await run('rm -rf /data/tools/cargo && ln -s /usr /data/tools/cargo');
  env.SINK_WORKSPACE_SUDO = 'off';
  compose('up', '-d', '--pull', 'never', '--wait', '--wait-timeout', '180');
  delete env.SINK_WORKSPACE_SUDO;
  const r = await until('the agents’ box to work again', 60, async () =>
    run('sudo -n true && echo root; grep -E "CapBnd|NoNewPrivs" /proc/self/status').catch(
      () => null,
    ),
  );
  check(
    'no agent can become root',
    !/^root/m.test(r.output) && /CapBnd:\s+0+\s/.test(r.output) && /NoNewPrivs:\s+1/.test(r.output),
    r.output,
  );
  const owner = await run('stat -c %U /usr/bin /usr/bin/env; rm /data/tools/cargo');
  check(
    'the start script follows no link an agent left',
    /^root$/m.test(owner.output) && !/^agent$/m.test(owner.output),
    owner.output,
  );
}

async function packagesWithoutSudo() {
  section('System packages with sudo off');
  await change('add', 'sl');
  const now = await packagesSettled();
  check(
    'one is installed at once there too',
    stateOf(now, 'sl') === 'installed' && (await run('test -x /usr/games/sl')).ok,
    JSON.stringify(now),
  );
  const orders = await run('echo x > /var/lib/sink/x || echo x > /etc/sink/packages.json');
  check('and only Core gives the orders', !orders.ok, orders.output);
  await restartWorkspace('with sudo off');
}

function oldData() {
  section('Data from the old single box');
  // `.sink-moved`: what the move to two boxes called the old folder just before removing it.
  for (const [folder, what] of [
    ['/data/sink', 'Sink’s own data'],
    ['/data/.sink-moved', 'what a cut-off move left'],
  ]) {
    const r = dockerTry(
      ...['run', '--rm', '--name', `${PROJECT}-old-data`, '--pull', 'never', '--tmpfs', folder],
      env.SINK_WORKSPACE_IMAGE,
    );
    check(
      `the agents’ box doesn’t start beside ${what}`,
      r.code === 2 && /Sink's own data is in the agents' volume/.test(r.out),
      r.out,
    );
  }
}

/** Asks the https box as a browser does that looked the name up and got this computer's own address. */
function overHttps(url, { method = 'GET', headers = {}, body } = {}) {
  const at = new URL(url);
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        host: '127.0.0.1',
        port: at.port,
        path: at.pathname + at.search,
        method,
        servername: at.hostname,
        // Caddy's own test certificate: no computer trusts it.
        rejectUnauthorized: false,
        headers: { host: at.host, connection: 'close', ...headers },
      },
      (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (part) => (text += part));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
      },
    );
    req.setTimeout(10_000, () => req.destroy(new Error(`No answer from ${url}`)));
    req.on('error', reject);
    req.end(body);
  });
}

async function httpsBox() {
  section('Sink over https (COMPOSE_PROFILES=https)');
  check('it isn’t there unless asked for', boxOf('https') === '');

  const says = (settings) =>
    dockerTry(
      ...['run', '--rm', '--name', `${PROJECT}-https-start`, '--pull', 'never'],
      ...Object.entries(settings).flatMap(([name, value]) => ['-e', `${name}=${value}`]),
      env.SINK_HTTPS_IMAGE,
    );
  const good = {
    SINK_HTTPS_NAME: 'my-sink.duckdns.org',
    SINK_HTTPS_DNS: 'duckdns',
    SINK_HTTPS_TOKEN: 'x',
  };
  for (const [what, wrong, words] of [
    ['no name', { SINK_HTTPS_NAME: '' }, /SINK_HTTPS_NAME is missing/],
    ['https:// in the name', { SINK_HTTPS_NAME: 'https://a.duckdns.org' }, /must be only a name/],
    ['a name from elsewhere', { SINK_HTTPS_NAME: 'sink.example.com' }, /doesn't end in/],
    ['no token', { SINK_HTTPS_TOKEN: '' }, /SINK_HTTPS_TOKEN is missing/],
    ['an unknown service', { SINK_HTTPS_DNS: 'other' }, /must be duckdns or cloudflare/],
  ]) {
    const r = says({ ...good, ...wrong });
    check(`it says what is wrong: ${what}`, r.code === 2 && words.test(r.out), r.out);
  }
  for (const [dns, name] of [
    ['duckdns', 'my-sink.duckdns.org'],
    ['cloudflare', 'sink.example.com'],
  ]) {
    const r = dockerTry(
      ...['run', '--rm', '--name', `${PROJECT}-https-start`, '--pull', 'never'],
      ...['-e', `SINK_HTTPS_NAME=${name}`, '-e', `SINK_HTTPS_DNS=${dns}`],
      // Cloudflare's add-on looks at the token's length.
      ...['-e', `SINK_HTTPS_TOKEN=${'a'.repeat(40)}`],
      ...[
        '-e',
        `SINK_PREVIEW_PORT=${PORTS.preview}`,
        '-e',
        `SINK_DSH_PORT=${PORTS.dsh}`,
        env.SINK_HTTPS_IMAGE,
      ],
      ...['caddy', 'validate', '--config', '/etc/caddy/Caddyfile', '--adapter', 'caddyfile'],
    );
    check(`Caddy takes the settings for ${dns}`, r.code === 0, r.out);
  }

  const name = 'sink.name.test';
  const token = secret('https-token');
  Object.assign(env, {
    COMPOSE_PROFILES: 'https',
    SINK_HTTPS_NAME: name,
    SINK_HTTPS_DNS: 'test',
    SINK_HTTPS_TOKEN: token,
    SINK_HTTPS_PORT: String(HTTPS_PORTS.sink),
    SINK_PREVIEW_PUBLIC_PORT: String(HTTPS_PORTS.preview),
    SINK_DSH_PUBLIC_PORT: String(HTTPS_PORTS.dsh),
  });
  compose('up', '-d', '--pull', 'never', '--wait', '--wait-timeout', '180');
  const origin = `https://${name}:${HTTPS_PORTS.sink}`;
  const page = await until('Sink over https', 60, () => overHttps(`${origin}/`).catch(() => null));
  check('Sink opens at its name', page.status === 200 && /<title>Sink/.test(page.text));

  const post = (path, body, jar = '') =>
    overHttps(`${origin}/api${path}`, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json', cookie: jar },
      body: JSON.stringify(body),
    });
  const login = await post('/auth/login', { username: 'ci', password });
  const set = login.headers['set-cookie'] ?? [];
  check(
    'signing in works, and the browser keeps it for https only',
    login.status === 200 && set.some((c) => /^__Host-sink_session=.*;\s*Secure/i.test(c)),
    `${login.status} ${login.text}`,
  );
  let jar = set.map((c) => c.split(';')[0]).join('; ');

  await signIn();
  await startRun(
    `node -e 'require("http").createServer((q, r) => r.end("page over https")).listen(5174, "127.0.0.1")'`,
  );
  const opened = await post('/preview/open', { url: 'localhost:5174' }, jar);
  const next = JSON.parse(opened.text).url ?? '';
  check(
    'Preview gets an https address of its own',
    next.startsWith(`https://${name}:${HTTPS_PORTS.preview}/`),
    opened.text,
  );
  const shown = await until('Preview over https', 30, async () => {
    let at = next;
    for (let i = 0; i < 5; i += 1) {
      const res = await overHttps(at, { headers: { cookie: jar } });
      for (const c of res.headers['set-cookie'] ?? []) jar += `; ${c.split(';')[0]}`;
      if (res.status < 300 || res.status >= 400) return res.status === 200 ? res.text : null;
      at = new URL(res.headers.location, at).href;
    }
    return null;
  });
  check('and shows the page', shown.includes('page over https'), shown);
  const dsh = await overHttps(`https://${name}:${HTTPS_PORTS.dsh}/`, { headers: { cookie: jar } });
  check('dsh’s port leads to Sink too', /dsh/i.test(dsh.text), `${dsh.status} ${dsh.text}`);

  const box = JSON.parse(docker('inspect', boxOf('https')))[0];
  check(
    'the https box has nothing of Sink’s, and can do little',
    box.HostConfig.ReadonlyRootfs === true &&
      box.HostConfig.CapAdd.length === 1 &&
      box.Mounts.filter((m) => m.Type === 'volume').length === 1 &&
      !JSON.stringify(box.Config.Env).includes(password),
  );
  check(
    'only the https box has the token',
    ['sink', 'workspace'].every((s) => !docker('inspect', boxOf(s)).includes(token)),
  );
  const agent = await run('curl --noproxy "*" -skm 5 https://https/ || getent hosts https');
  check('agents don’t reach it', !agent.ok && agent.output.trim() === '', agent.output);
}

async function main() {
  for (const name of ['SINK_IMAGE', 'SINK_WORKSPACE_IMAGE', 'SINK_HTTPS_IMAGE'])
    if (!env[name]) throw new Error(`Set ${name}: which image to check`);
  clear();
  compose('up', '-d', '--pull', 'never', '--wait', '--wait-timeout', '180');
  standIns();
  const core = boxOf('sink');
  const workspace = boxOf('workspace');
  await signIn();
  projectId = (await sink('POST', '/projects', { mode: 'new', name: 'ci-check' })).project.id;

  theBoxes(core, workspace);
  const news = await sink('GET', '/whats-new');
  check('“What’s new” has its notes', news.notes.length > 0);
  check('a new Sink doesn’t open it by itself', news.unseen === 0, `${news.unseen} versions`);
  await theWall(core);
  await theInternet();
  await localModels();
  await agentsAskAgents(core);
  noSecrets(core, workspace);
  await preview();
  await filesAndStop();
  await restarts();
  await systemPackages();
  await agentsAskForPrograms();
  await restartButton();
  await withoutSudo();
  await packagesWithoutSudo();
  oldData();
  await httpsBox();
}

try {
  await main();
} catch (err) {
  check(
    'the check ran to its end',
    false,
    err instanceof Error ? (err.stack ?? err.message) : String(err),
  );
  console.log(dockerTry('compose', ...composeFiles, 'ps', '-a').out);
  console.log(dockerTry('compose', ...composeFiles, 'logs', '--no-color', '--tail', '100').out);
} finally {
  if (!process.argv.includes('--keep')) clear();
}
console.log(`\n${checks} checks, ${failures.length} failed`);
for (const name of failures) console.log(`  FAILED: ${name}`);
process.exit(failures.length ? 1 : 0);
