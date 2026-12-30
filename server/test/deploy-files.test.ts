import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { INTERNET_PORT, internetEnv, setCoreLink } from '../src/two-boxes.js';

// Guards for the deploy files (audit 2026-12-07, findings 3, 5, 21, 25). The real image is
// also started and checked by .github/workflows/image.yml on every pull request.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (f: string) => fs.readFileSync(path.join(root, f), 'utf8');

/** The lines of one service in compose.playground.yaml (2-space indented key), without its comments. */
function service(name: string): string {
  const lines = read('compose.playground.yaml').split('\n');
  const start = lines.indexOf(`  ${name}:`);
  assert.ok(start > 0, `service ${name} not found`);
  const body: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (/^ {0,2}\S/.test(line)) break;
    if (!/^\s*#/.test(line)) body.push(line);
  }
  return body.join('\n');
}

describe('Deploy files', () => {
  it('has only the playground compose file (no compose without the wall)', () => {
    for (const f of ['compose.yaml', 'compose.yml', 'docker-compose.yaml', 'docker-compose.yml']) {
      assert.ok(!fs.existsSync(path.join(root, f)), `${f} must not exist`);
    }
  });

  it('the playground pulls ready-made images and builds nothing on the VPS', () => {
    const compose = read('compose.playground.yaml');
    assert.doesNotMatch(compose, /^\s+build:/m);
    assert.doesNotMatch(compose, /dockerfile_inline/);
    assert.match(
      service('sink'),
      /^ {4}image: \$\{SINK_IMAGE:-ghcr\.io\/[a-z0-9-]+\/sink:\$\{SINK_VERSION:-latest\}\}$/m,
    );
    assert.match(
      service('workspace'),
      /^ {4}image: \$\{SINK_WORKSPACE_IMAGE:-ghcr\.io\/[a-z0-9-]+\/sink-workspace:\$\{SINK_VERSION:-latest\}\}$/m,
    );
    assert.match(service('sink'), /^ {4}pull_policy: always$/m);
    assert.match(service('workspace'), /^ {4}pull_policy: always$/m);
  });

  it('needs only a user and a password, and opens only on the server itself unless told', () => {
    const compose = read('compose.playground.yaml');
    const required = [...compose.matchAll(/\$\{(\w+):\?/g)].map((m) => m[1]);
    assert.deepEqual([...new Set(required)].sort(), ['SINK_PASS', 'SINK_USER']);
    const ports = [...service('sink').matchAll(/^ {6}- "([^"]+)"$/gm)].map((m) => m[1]!);
    assert.equal(ports.length, 3);
    for (const p of ports) assert.ok(p.startsWith('${SINK_BIND_ADDRESS:-127.0.0.1}:'), p);
    assert.doesNotMatch(compose, /external: true/);
  });

  it('the agents’ box is only on a network with no way out, not even to the server', () => {
    const compose = read('compose.playground.yaml');
    const networks = compose.slice(compose.indexOf('\nnetworks:\n'));
    assert.match(networks, /^ {2}inside:\n {4}internal: true\n {4}driver_opts:$/m);
    // `internal` alone leaves the server an address there, and with it a way to all its services.
    assert.match(networks, /^ {6}com\.docker\.network\.bridge\.gateway_mode_ipv4: isolated$/m);
    assert.match(networks, /^ {6}com\.docker\.network\.bridge\.gateway_mode_ipv6: isolated$/m);
    const workspace = service('workspace');
    assert.match(workspace, /^ {4}networks:\n {6}- inside\n(?! {6}-)/m);
    assert.doesNotMatch(workspace, /^ {4}(ports|network_mode|extra_hosts|dns):/m);
    // Sink's name for the agents exists on their network only: by it Sink knows which one that is.
    assert.match(
      service('sink'),
      /^ {4}networks:\n {6}outside: \{\}\n {6}inside:\n {8}aliases:\n {10}- core\n/m,
    );
  });

  it('the https box starts only when asked for, on one address, with nothing of Sink’s', () => {
    const box = service('https');
    assert.match(
      box,
      /^ {4}image: \$\{SINK_HTTPS_IMAGE:-ghcr\.io\/[a-z0-9-]+\/sink-https:\$\{SINK_VERSION:-latest\}\}$/m,
    );
    assert.match(box, /^ {4}profiles:\n {6}- https\n(?! {6}-)/m);
    // Not on the agents' network.
    assert.match(box, /^ {4}networks:\n {6}- outside\n(?! {6}-)/m);
    const ports = [...box.matchAll(/^ {6}- "([^"]+)"$/gm)].map((m) => m[1]!);
    assert.equal(ports.length, 3);
    for (const p of ports) assert.ok(p.startsWith('${SINK_HTTPS_ADDRESS:-127.0.0.1}:'), p);
    assert.deepEqual(
      [...box.matchAll(/^ {6}- (\w+)=/gm)].map((m) => m[1]),
      [
        'SINK_HTTPS_NAME',
        'SINK_HTTPS_DNS',
        'SINK_HTTPS_TOKEN',
        'SINK_PREVIEW_PORT',
        'SINK_DSH_PORT',
      ],
    );
    assert.match(box, /cap_drop:\n {6}- ALL\n {4}cap_add:\n {6}- NET_BIND_SERVICE\n(?! {6}-)/);
    assert.match(box, /^ {4}read_only: true$/m);
    assert.doesNotMatch(box, /sink_(core|config|projects|data)|docker\.sock|env_file/);
    assert.equal(read('compose.playground.yaml').match(/\$\{SINK_HTTPS_TOKEN/g)?.length, 1);
    assert.match(read('docker/https.Caddyfile'), /^\tadmin off$/m);
  });

  it('Sink’s secrets are not in the agents’ box, nor its data', () => {
    const workspace = service('workspace');
    const settings = [...workspace.matchAll(/^ {6}- (SINK_\w+|LITELLM_\w+)=/gm)].map((m) => m[1]);
    assert.deepEqual(settings, ['SINK_WORKSPACE_SUDO']);
    assert.doesNotMatch(workspace, /env_file|docker\.sock/);
    const volumes = (name: string) =>
      [...service(name).matchAll(/^ {6}- (sink_\w+:\S+)$/gm)].map((m) => m[1]);
    assert.deepEqual(volumes('workspace'), [
      'sink_projects:/projects',
      'sink_data:/data',
      'sink_config:/etc/sink:ro',
    ]);
    assert.deepEqual(volumes('sink'), ['sink_core:/data/sink', 'sink_config:/workspace-config']);
    // And a volume from the single box, which still holds them, is refused.
    assert.match(read('docker/workspace-start.sh'), /if \[ -e \/data\/sink \][^]*?exit 2/);
  });

  it('both boxes keep their walls and limits', () => {
    const sink = service('sink');
    // Every power dropped; only what the start script and Sink need comes back.
    assert.match(sink, /cap_drop:\n {6}- ALL\n/);
    const added = /cap_add:\n((?: {6}- [A-Z_]+\n)+)/.exec(sink)?.[1].match(/[A-Z_]+/g) ?? [];
    assert.deepEqual(added.sort(), [
      'CHOWN',
      'DAC_OVERRIDE',
      'FOWNER',
      'KILL',
      'SETGID',
      'SETPCAP',
      'SETUID',
    ]);
    assert.match(sink, /no-new-privileges:true/);
    assert.match(sink, /^ {4}read_only: true$/m);
    assert.match(sink, /^ {4}mem_limit: \$\{SINK_CORE_MEM_LIMIT:-\d+g\}$/m);
    assert.match(sink, /^ {4}pids_limit: \d+$/m);

    const workspace = service('workspace');
    assert.match(workspace, /cap_drop:\n {6}- MKNOD\n {6}- NET_RAW\n/);
    assert.doesNotMatch(workspace, /cap_add|privileged|devices:|pid:|ipc:/);
    assert.match(workspace, /^ {4}cgroup: private$/m);
    assert.match(workspace, /security_opt:\n {6}- writable-cgroups=true\n(?! {6}-)/);
    assert.match(workspace, /^ {4}mem_limit: \$\{SINK_MEM_LIMIT:-\d+g\}$/m);
    assert.match(workspace, /^ {4}pids_limit: \$\{SINK_PIDS_LIMIT:-\d+\}$/m);
    // The agents' box waits for Sink, and both come back after a restart of the server.
    assert.match(workspace, /depends_on:\n {6}sink:\n {8}condition: service_healthy\n/);
    for (const box of [sink, workspace]) assert.match(box, /^ {4}restart: unless-stopped$/m);
  });

  it('Sink runs as its own user with three powers, and agents as theirs with none', () => {
    const start = read('docker/core-start.sh');
    assert.match(start, /^powers=\+setuid,\+setgid,\+kill$/m);
    assert.match(start, /exec \/usr\/bin\/setpriv --reuid=sink --regid=sink --init-groups/);
    assert.match(start, /--bounding-set="-all,\$powers"/);
    assert.match(start, /chmod 700 "\$data"/);
    // Root's own scripts never look for a program in a folder agents can write.
    for (const script of [start, read('docker/workspace-start.sh')])
      assert.match(
        script,
        /^PATH=\/usr\/local\/sbin:\/usr\/local\/bin:\/usr\/sbin:\/usr\/bin:\/sbin:\/bin$/m,
      );
    const agents = read('workspace/start.sh');
    assert.match(agents, /--inh-caps=-all --ambient-caps=-all \$no_way_back/);
    assert.match(agents, /off\) no_way_back="--no-new-privs --bounding-set=-all"/);
    assert.match(read('Dockerfile'), /SINK_AGENT_USER=agent/);
  });

  it('the system packages: before the service starts, never in its way, and as root only from Core’s list', () => {
    const start = read('docker/workspace-start.sh');
    const at = (text: string) => {
      const i = start.indexOf(text);
      assert.ok(i > 0, text);
      return i;
    };
    // A failure of the first goes on (`set -e`), and the second runs beside the service.
    assert.match(start, /^\/usr\/local\/bin\/node \/app\/workspace\/dist\/helper\.js start \|\| /m);
    // With the process number the workspace service gets (the script becomes it), so the helper can restart the box;
    // and started again when it ends.
    assert.match(
      start,
      /^\(\n {2}while :; do\n {4}\/usr\/local\/bin\/node \/app\/workspace\/dist\/helper\.js watch \$\$ \|\| true\n {4}sleep 5\n {2}done\n\) &$/m,
    );
    assert.ok(at('helper.js start') < at('helper.js watch'));
    assert.ok(at('helper.js watch') < at('exec /bin/sh /app/workspace/start.sh'));
    // With sudo off too.
    assert.ok(at('\nfi\n') < at('helper.js start'));
    // Docker gives it that time before it calls the box unhealthy.
    assert.match(service('workspace'), /^ {6}start_period: 11m$/m);
    // The list of what came with the box is made after everything was installed.
    const image = read('Dockerfile').split(/^FROM box AS core$/m)[0]!;
    assert.ok(image.indexOf('box-packages') > image.lastIndexOf('apt-get install'));
  });

  it('root touches nothing inside a folder agents can write', () => {
    // An agent could have put a link there. What is inside is made by the agents' own user.
    const script = read('docker/workspace-start.sh');
    const [asRoot, asAgent] = script.split(
      /^setpriv --reuid=agent .*--no-new-privs -- \/bin\/sh -c '$/m,
    );
    assert.ok(asAgent, 'the inner part runs as the agents’ user');
    const folders = /for dir in (.+); do/.exec(asRoot!)![1]!.split(' ');
    const named: Record<string, string> = { '"$home"': '/data/home', '"$tools"': '/data/tools' };
    for (const folder of folders) assert.match(named[folder] ?? folder, /^\/data\/[^/]+$/);
    assert.doesNotMatch(asRoot!, /\$(home|tools)\//);
    assert.doesNotMatch(asAgent.split(/^' sh /m)[1]!, /\$(home|tools)\/|chown|chmod/);
  });

  it('the agents’ box names Sink’s internet gateway where Sink puts it', () => {
    const at = `core:${INTERNET_PORT}`;
    assert.match(read('docker/workspace-apt.conf'), new RegExp(`http::Proxy "http://${at}"`));
    assert.match(read('docker/sink-connect'), new RegExp(`"core", ${INTERNET_PORT}`));
    // What `sudo` keeps is what programs get (two-boxes.ts, internetEnv).
    setCoreLink({ listen: '127.0.0.1', name: 'core', internetPort: INTERNET_PORT });
    const kept = /env_keep \+= "([^"]+)"/.exec(read('docker/workspace-sudoers'))?.[1]?.split(' ');
    assert.deepEqual(kept?.sort(), Object.keys(internetEnv()).sort());
    setCoreLink(null);
  });

  it("Sink's own program files are not given to the user agents run as", () => {
    const dockerfile = read('Dockerfile');
    const chowns = [dockerfile, read('docker/core-start.sh'), read('docker/workspace-start.sh')]
      .join('\n')
      .split('\n')
      .filter((l) => /chown\b/.test(l) && !l.trim().startsWith('#'));
    for (const line of chowns) assert.doesNotMatch(line, /\/app\b/, line.trim());
    assert.doesNotMatch(dockerfile, /COPY --chown/);
    // Every stage that something is copied from takes the write right away.
    const from = new Set([...dockerfile.matchAll(/^COPY --from=(\S+) /gm)].map((m) => m[1]!));
    from.delete('https-program'); // Caddy's own program, for the https box: nothing of Sink's.
    for (const stage of from) {
      const body = dockerfile
        .split(new RegExp(`^FROM .+ AS ${stage}$`, 'm'))[1]!
        .split(/^FROM /m)[0]!;
      assert.match(body, /chmod -R go-w \/app$/m, stage);
    }
  });

  it('the images are built and published for ARM (the VPS, Macs) and for Intel/AMD', () => {
    const workflow = read('.github/workflows/image.yml');
    const platforms = workflow.match(/^ +platforms: .+$/gm) ?? [];
    assert.equal(platforms.length, 6, 'all checked and all published images name their platform');
    // Each processor builds its own half natively, on one of GitHub's machines of that kind.
    for (const line of platforms) assert.match(line, /platforms: \$\{\{ matrix\.platform \}\}$/);
    assert.match(workflow, /^ +platform: linux\/arm64$/m);
    assert.match(workflow, /^ +platform: linux\/amd64$/m);
    // The platform and the machine of each line belong together: no half is built by an emulator.
    assert.match(
      workflow,
      /^ +runner: ubuntu-26\.04-arm\n +platform: linux\/arm64\n +tag: arm64$/m,
    );
    assert.match(workflow, /^ +runner: ubuntu-26\.04\n +platform: linux\/amd64\n +tag: amd64$/m);
    assert.match(workflow, /^ +runs-on: \$\{\{ matrix\.runner \}\}$/m);
    assert.doesNotMatch(workflow, /qemu|binfmt/i);
    // The published name points to both halves, and only after both were checked.
    assert.match(workflow, /^ +needs: image$/m);
    assert.match(workflow, /build-\$GITHUB_SHA-arm64/);
    assert.match(workflow, /build-\$GITHUB_SHA-amd64/);
  });

  it('the unit tests run on ARM and on Intel/AMD', () => {
    const workflow = read('.github/workflows/checks.yml');
    assert.match(workflow, /^ +runner: ubuntu-26\.04-arm$/m);
    assert.match(workflow, /^ +runner: ubuntu-26\.04$/m);
    assert.match(workflow, /^ +runs-on: \$\{\{ matrix\.runner \}\}$/m);
  });

  it('a pull request with only notes skips the image check, never the Checks', () => {
    const onPullRequest = (file: string) =>
      read(`.github/workflows/${file}`).match(/^ {2}pull_request:\n((?: {4}.*\n)*)/m)![1]!;
    const rules = onPullRequest('image.yml')
      .split('\n')
      .filter((line) => line.trim() && !line.trim().startsWith('#'));
    // Only .md files: anything else could change what is in the images.
    assert.deepEqual(rules, ["    paths: ['**', '!**/*.md', 'docs/help/**', 'CHANGELOG.md']"]);
    assert.equal(onPullRequest('browser-tests.yml').trim(), rules[0]!.trim());
    // Unit tests read some of the notes (LAYOUT.md, FEATURES.md…).
    assert.equal(onPullRequest('checks.yml'), '');
    // The images copy no notes but CHANGELOG.md, and nothing of the docs folder but the help pages.
    const dockerfile = read('Dockerfile');
    assert.match(dockerfile, /^COPY CHANGELOG\.md \.\/$/m);
    assert.doesNotMatch(
      dockerfile.replace('COPY CHANGELOG.md ./', ''),
      /^COPY .*(\.md\b|\bdocs\b(?!\/help ))/m,
    );
  });

  it('unit tests that hang are stopped, with the container they run in', () => {
    const workflow = read('.github/workflows/checks.yml');
    assert.match(workflow, /- name: Unit tests\n {8}timeout-minutes: 15\n/);
    assert.match(workflow, /docker run --rm --name sink-unit-tests /);
    assert.match(workflow, /if: always\(\)\n {8}run: docker rm --force sink-unit-tests /);
  });

  it("every job runs on GitHub's own machines, never on someone's own computer", () => {
    // The repository is public: anyone can open a pull request, and its code runs where the job runs.
    const GITHUBS = /^ubuntu-(latest|\d\d\.04(-arm)?)$/;
    const folder = '.github/workflows';
    const files = fs.readdirSync(path.join(root, folder)).filter((f) => /\.ya?ml$/.test(f));
    assert.ok(files.length >= 4, files.join());
    for (const file of files) {
      const workflow = read(`${folder}/${file}`);
      const code = workflow.replace(/^\s*#.*$/gm, '');
      // pull_request_target and workflow_run run with the repository's secrets and write rights, even for forks.
      assert.doesNotMatch(code, /pull_request_target|workflow_run|self-hosted/, file);
      // What a job may do on GitHub is little unless the job itself says more.
      assert.match(workflow, /^permissions:\n {2}contents: read$/m, file);
      const jobs = code
        .split(/^jobs:$/m)[1]!
        .split(/^ {2}(?=[a-z][\w-]*:$)/m)
        .filter((j) => j.trim());
      assert.ok(jobs.length > 0, file);
      for (const job of jobs) {
        const name = `${file}, job ${job.split(':')[0]}`;
        const runsOn = job.match(/^ {4}runs-on: (.+)$/m)?.[1] ?? '';
        const machines =
          runsOn === '${{ matrix.runner }}'
            ? [...job.matchAll(/^ +runner: (.+)$/gm)].map((m) => m[1]!)
            : [runsOn];
        assert.ok(machines.length > 0, name);
        for (const machine of machines) assert.match(machine, GITHUBS, name);
      }
    }
  });

  it('images are published for master only, never for a pull request', () => {
    const workflow = read('.github/workflows/image.yml');
    const masterOnly = "github.event_name != 'pull_request' && github.ref == 'refs/heads/master'";
    assert.ok(workflow.includes(`      PUBLISH: \${{ ${masterOnly} }}\n`));
    assert.ok(workflow.includes(`    if: ${masterOnly}\n`));
    // Every step that logs in to the registry or pushes, in the job that also runs for pull requests.
    const steps = workflow
      .slice(workflow.indexOf('  image:'), workflow.indexOf('  publish:'))
      .split(/^ {6}- /m)
      .filter((step) => /login-action|^ +push: true$/m.test(step));
    assert.equal(steps.length, 4);
    for (const step of steps) assert.match(step, /^ {8}if: env\.PUBLISH == 'true'$/m);
  });

  it('the image check stack keeps apart from the live Sink on the same Docker', () => {
    const workflow = read('.github/workflows/image.yml');
    assert.match(workflow, /node \.github\/ci\/two-boxes\.mjs$/m);
    // The stack makes its own networks and volumes, named after the project, on ports the live Sink doesn't use.
    assert.doesNotMatch(read('compose.playground.yaml'), /external: true|^\s+name:/m);
    const check = read('.github/ci/two-boxes.mjs');
    assert.match(check, /^const PROJECT = 'sinkcheck';$/m);
    assert.match(check, /SINK_BIND_ADDRESS: '127\.0\.0\.1'/);
    for (const port of ['3088', '3089', '3090'])
      assert.doesNotMatch(check, new RegExp(`\\b${port}\\b`));
    for (const file of [workflow, check])
      assert.doesNotMatch(file, /'?(system|image|volume|container|network)'?,? '?prune/);
  });

  it('the image is built on Debian 13 (trixie)', () => {
    const dockerfile = read('Dockerfile');
    const own = [...dockerfile.matchAll(/^FROM .+ AS (\S+)$/gm)].map((m) => m[1]!);
    const froms = [...dockerfile.matchAll(/^FROM (\S+)/gm)].map((m) => m[1]!);
    assert.ok(own.includes('core') && own.includes('workspace'));
    // The https box is Caddy on Caddy's own image; nothing of Sink's boxes is built on it or taken from it.
    const caddy = ['caddy:2-builder', 'caddy:2'];
    for (const from of froms)
      assert.ok(['node:24-trixie-slim', ...caddy].includes(from) || own.includes(from), from);
    assert.equal(froms.filter((from) => caddy.includes(from)).length, 2);
    assert.deepEqual(
      [...dockerfile.matchAll(/^(?:FROM|COPY --from=)(https\S*).*$/gm)].map((m) => m[0]),
      [
        'COPY --from=https-program /usr/bin/caddy /usr/bin/caddy',
        'COPY --from=https-program /licenses /usr/share/licenses/caddy',
      ],
    );
  });

  it('the image knows its commit, so Sink can copy its files before a new version saves (step 13)', () => {
    const dockerfile = read('Dockerfile');
    // Both images, so each can say when they aren't the same version.
    assert.equal(
      dockerfile.match(/^ARG SINK_BUILD=\nENV SINK_BUILD=\$\{SINK_BUILD\}$/gm)?.length,
      2,
    );
    const workflow = read('.github/workflows/image.yml');
    const sinkBuilds =
      workflow.match(/target: \w+\n {10}build-args: SINK_BUILD=\$\{\{ github\.sha \}\}/g) ?? [];
    assert.equal(sinkBuilds.length, 4, 'the checked and the published images, of both boxes');
  });

  it('the image has the system tools Sink asks (ps, lsof), and the image check proves it', () => {
    // The slim base image has neither: without them the Run Panel's memory and port numbers stay empty.
    const dockerfile = read('Dockerfile');
    assert.match(dockerfile, /^ {7}procps \\$/m);
    assert.match(dockerfile, /^ {7}lsof \\$/m);
    assert.match(read('.github/ci/two-boxes.mjs'), /for t in ps lsof python3 git setpriv sudo; do/);
  });

  it('the agents’ box can build packages, and leaves the big programs to the owner’s list', () => {
    // M5-PLAN.md, "Which programs come with the agents' box?": the owner chose B.
    const programs = read('Dockerfile')
      .match(/^ {7}[a-z0-9.+-]+(?= \\$)/gm)!
      .map((p) => p.trim());
    for (const kept of ['build-essential', 'cmake', 'pkg-config', 'libpython3-dev', 'gnupg'])
      assert.ok(programs.includes(kept), kept);
    for (const big of ['ffmpeg', 'imagemagick', 'libicu-dev'])
      assert.ok(!programs.includes(big), big);
  });

  it('the image installs exactly the lockfile', () => {
    const dockerfile = read('Dockerfile');
    assert.match(dockerfile, /RUN npm ci\b/);
    assert.doesNotMatch(dockerfile, /RUN npm install\b/);
  });
});
