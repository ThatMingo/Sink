# Review C · Installing and keeping Sink running

26 December 2026 · review-c · 767410a01a3893c8d8c38979d93d25a3cdc85ebc · All five required merges present.

## Summary

A backup can pass the guide’s check with all projects missing. Two different folders can also control the same Sink. A complete copy restored twice, and both boxes came back healthy. HTTPS and a first Pi reply worked. The only public destination I observed at startup matched Debian’s package host. This is a partial review. It gives no clearance for the network wall or account protections.

**M6 can't be closed yet. The guide can give false assurance before someone discards their only good copy or replaces the wrong Sink.**

## Fix before M6 closes

### 1. High · An incomplete backup can be called good [tried]

`docs/KEEP-RUNNING.md:45–56, 73–93`. I copied only the real test backup’s data and Sink archives into a new folder. The check printed “The backup is good” with no projects archive. It did catch a truncated archive. It also accepted a compressed text file which the restore program rejected.

There are two ways to get here. When making a copy, the last file copy can hide an earlier error. With the actual Sink image, the archive program reported a missing input and returned 2. Its partial archive still passed the guide’s test. When putting a copy back, the star in the command checks only files present. A missing file prevents that one command from opening its input. The other parts can still be replaced. A readable compressed file with the wrong contents can reach the step that empties a volume before unpacking fails. I did not destroy any original data.

**Smallest fix.** Require the stop, each archive and the final copy to succeed in sequence. Check all three archives by name, both for compression errors and by listing their contents. Check the two settings files too. Do this before declaring success and again before emptying anything. Stop at the first restore error. Keep the original until the restored copy has been checked.

### 2. High · Two folders can point at the same projects [tried]

`docs/KEEP-RUNNING.md:5–11, 79–93, 125–175, 216–224` and `compose.playground.yaml:151–158`. I put the same compose file in sibling folders named `sinkcheck C` and `sinkcheckc`. Both resolved to project `sinkcheckc` and volume `sinkcheckc_sink_projects`. I started only the first. In the second, the guide’s list showed both running boxes from the first. I made no changes through the second folder. Changing ports would leave those names unchanged.

**Smallest fix.** Replace the promise about folders with a check for a distinct Docker project name before setting up another copy. Show how to set a unique `COMPOSE_PROJECT_NAME` in the new copy before first start. Compare the project and source file shown by `docker compose ls -a` with the intended folder before restore, recovery or removal. Changing an existing name can make its data appear to vanish.

## Can wait

### 3. Medium · The address of a model on the same Mac needs an example [tried]

`docs/INSTALL.md:92–99`, `docs/help/models.md:8`, `docs/help/start.md:8`. With Docker Desktop and the repository’s stand-in server running on the Mac, the same OpenAI-compatible Provider check gave these results.

| Address used in Sink | Result |
|---|---|
| `http://127.0.0.1:36537/ollama/v1` | Connection refused |
| `http://host.docker.internal:36537/ollama` | Online, model list returned 404 |
| `http://host.docker.internal:36537/ollama/v1` | Online, model list found |

**Smallest fix.** Give one Docker Desktop example in the guide and link it from help. Explain that localhost inside the box means the box itself. Use the model server’s own path for its chosen format. The example’s `/ollama` belongs to the stand-in. This affects one setup, while other server addresses remain possible.

### 4. Low · One test stops before trying Git on this Mac [tried]

`server/test/agent-git.test.ts:227–228`. The test tries to create a second name that differs only in capitals. This disk already treats it as the same name. The first link fails with EEXIST before the push. The next line uses the same pattern for a folder. Check whether each spelling already refers to the same item before creating a link. Keep every push and pull check.

### 5. Low · A fresh installation contacts Debian before anyone signs in [tried]

The guide does not mention this automatic download. With the usual settings, Workspace refreshes the list of available programs at startup. The request travels through Core. See `docker/workspace-start.sh:46–50` and `docker/workspace-apt.conf:1–3`. Both Debian sources used the same host. The observation below supports a package refresh. I saw no evidence of a usage report.

**Smallest fix.** Mention the download beside the Workspace setting in the maintenance guide. If the requirement is zero outside contacts before an owner action, defer the refresh until the first package request. That makes the first install slower.

## Defaults checked

These are observations about ordinary use. “Open” means I could not give a verdict.

| Setting | What a new user might expect | What I found | Where explained | Verdict |
|---|---|---|---|---|
| Where Sink opens | This computer only | Loopback for all three ports | Install and compose | OK |
| Sign-in | Name and password required | Missing and empty password stopped Compose. The guide recommends 16 characters. The reader accepts a nonempty password. | Install, config.ts:97–101 | OK for the documented steps |
| Remembering a device | Know when to sign in again | One year of inactivity | config.ts, absent from installation steps | Open |
| Wrong passwords | A wait after repeated mistakes | Five free failures per address, up to 15 minutes wait, 100 failures per hour across addresses | logins.ts:44–52 | OK by reading |
| Commands | Know when approval is required | New Pi rules use Ask. Other harnesses control their own modes. Individual modes unverified. | Chat help and Pi install code | Open |
| Administrator rights | Know what agents can install | On in Workspace | Keeping Sink running, More settings | OK by reading |
| Helpers | Know how many can work | Supported harnesses may ask and be asked. Four per chat, eight per project. dsh excluded. | Harnesses help, shared/src/settings.ts | OK by reading |
| GitHub | No account on first start | No login supplied. Permissions after linking untested. | Git help | Open |
| Model and cost | Know who receives a message | No Providers initially. Saved model, then active harness sign-in, then first working Provider model. No Sink spending cap. | Harnesses spec, Good habits | Open |
| Memory and processes | Limits for each box | Workspace 12 GB and 4,096 processes, Core 2 GB and 1,024 | Compose and More settings | OK by reading |
| Logs | Know disk use | No rotation size in Compose. Actual limit depends on Docker settings. | Compose | Open |
| Notifications | Know what appears | Agent finished, failed and approval alerts off. Module failure on. Names and pictures unverified. | shared/src/settings.ts | Open |

## Outside addresses before adding an account

I watched outgoing IPv4 and IPv6 destinations in both test boxes for 120 seconds. I held the normal startup commands until both observers were ready. The only entries in the settings file were the test username and password. The test override supplied local images, loopback ports and the startup pause. No sign-in, Provider or harness installation took place during this window.

| Box | Public destinations observed |
|---|---|
| Core | One, `199.232.142.132`. The package host `deb.debian.org` resolved to this address in Core. |
| Workspace | None directly. Its package requests went through Core. |

The address appeared before my separate name lookup. Workspace contained fresh lists for Debian, updates and security updates. Other destinations were local to the test or Docker’s own name service. I counted destinations, without saving message contents. This does not identify every request to a shared address, cover later scheduled work or include the Mac’s own traffic. I saw no separate connection to Sink’s maker. Image builds and later harness downloads were outside the measurement.

## Local models

Finding 3 adds a step for someone using a server on the same Mac. I also checked a full conversation through HTTPS with a stand-in server in a separate container on the same Mac. I started with zero Providers, added an OpenAI-compatible own server at `http://sinkcheck-model:8000/v1` without a key, installed Pi 1.12.0 and used a new project. Setup used the same requests as the screen. No cloud account was used.

The stand-in received the first chat request for the selected model. The saved turn completed with the exact reply. I then typed “Say hello from the browser” in the Chat box. Two live messages carried parts of the reply. “Greetings from the local test model.” appeared without reloading and remained after reopening. This tests the connection and display with a scripted answer. I did not test a real model’s reasoning, tools, switching or compaction.

## HTTPS through Caddy [tried]

I used the four settings in `docs/INSTALL.md:137–166` and a test-only name. On the Mac I put Caddy on the test project’s Docker network and sent requests to the Sink service by name. I used the box’s internal ports, with three different loopback ports for the browser. The browser alone mapped the test name to those ports. This replaced the guide’s Linux host network. Caddy issued its own certificate with `tls internal`. I checked it against its temporary root and limited Chrome’s exception to that test certificate’s public key. I did not change system trust or public DNS.

- **Sign-in and chat.** Chrome showed the login form. Sign-in worked. The cookie had Secure and HttpOnly. Chat received the answer live through the encrypted WebSocket.
- **Files.** From the signed-in page, I sent a sample text file through the upload address and fetched it through the download address. The results were 201 and 200. The text including an emoji and line break matched exactly. I did not use the file picker.
- **Separate pages.** Preview showed the sample page served in Workspace on the public Preview port 8443. The installed dsh 0.3.0-rc.5 opened its workspace chooser on 8444. Both returned 200. I did not start a dsh conversation.

I then left out one line at a time, restarted Core and tried an ordinary sign-in in a fresh browser. I checked the links Sink returned without following incorrect links.

| Line left out | What happened |
|---|---|
| `SINK_ALLOWED_HOSTS` | No sign-in form. The page returned 421 and told me to add the name to this setting. |
| `SINK_PREVIEW_PUBLIC_PORT` | The Preview link used 3090 instead of 8443. |
| `SINK_DSH_PUBLIC_PORT` | The dsh link used 3089 instead of 8444. |
| `SINK_TRUST_PROXY` | Sign-in still worked. The cookie lacked Secure and both page links used HTTP. |

Restoring the four lines restored the Secure cookie and both correct HTTPS links. The guide already includes all four. Add a troubleshooting note to check them together if sign-in works but either page fails.

On 26 December 2026 I checked [Caddy 2.11.9](https://github.com/caddyserver/caddy/releases/tag/v2.11.9), its [local certificates](https://caddyserver.com/docs/caddyfile/directives/tls) and [reverse proxy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy), [Pi 1.12.0](https://github.com/earendil-works/pi/releases/tag/v1.12.0), [dsh releases](https://github.com/deepseek-ai/deepseek-harness/releases) and [Playwright release notes](https://playwright.dev/docs/release-notes). The browser check used the existing Playwright 1.62.1 installation.

## Evidence and limits

- **Tried on Mac.** Docker Engine 29.10.1, Compose 5.8.1, Node 26.15.0. Built both images from a clean export of the commit. Used local image names, disabled pulling and used ports 3588–3590. No owner installation was used. Repeated startup worked. Sign-in succeeded with a single-quoted sample containing a space, dollar sign, hash, double quote and backslash, with Windows line endings.
- **Backup and restore.** The backup folder had mode 700 and its files 600. A second backup stopped at “File exists”. I restored into new volumes in another folder and repeated there. Both times sign-in worked and four test Provider entries returned. After startup, Core data was 1001:1001 mode 700, projects 1000:1000 mode 755 and Workspace data 0:0 mode 755. No real project files or account sign-ins were tested. I supplied the test override separately because the backup did not include it.
- **Build.** npm install, build, format, format check and lint passed in an isolated copy. npm test reported 1,727 passed, 83 skipped by the suite and one failure. No tests were changed. The follow-up used Chrome and temporary screenshots.
- **Read only.** Installation and maintenance guides, selected deployment, milestone, earlier review, status, help and specification sections, Compose and selected startup and settings files. Checked [Docker project names](https://docs.docker.com/compose/how-tos/project-name/), [Compose releases](https://github.com/docker/compose/releases) and [Docker Desktop networking](https://docs.docker.com/desktop/features/networking/networking-how-tos/) on 26 December 2026. Results above apply to the installed versions.
- **Unproven.** No penetration testing or search for bypasses. No independent network wall verdict. No public certificate issuance, Linux host networking or long-term traffic observation. No complete comparison of screens, settings, Linux permissions, firewall, SELinux or versions. No port conflict, unavailable bind address, unquoted password, full disk, live interruption, incident recovery, custom image, version mismatch or complete invalid-setting matrix. The archive error was simulated with a missing input. The incomplete backup was checked without restoring over user data.
- **Cleanup.** The stand-in servers closed. Removed the named test containers, volumes, networks and both Sink images. The follow-up also removed its observers and Caddy image. Compared the first two fields of each row of the five Docker inventories before and after. They matched, including the original container IDs. Both sink-big boxes were still running.

## Failing checks and test code

### Backup checks · Terminal, no test file

In an empty disposable folder with a complete test backup in `backup`, run in zsh. The first check printed success without projects. The second printed success with an invalid archive. Listing it failed with “Unrecognized archive format”.

```sh
mkdir partial
cp backup/data.tgz backup/sink.tgz partial/
gzip -t partial/*.tgz && echo "The backup is good"
mkdir sample
printf test | gzip > sample/data.tgz
gzip -t sample/*.tgz && echo "The backup is good"
tar tzf sample/data.tgz
```

In another empty test folder beneath a test installation with the two settings files, run in zsh. The first command returned 2. The last printed success. The two copies stand in for the other readable archives.

```sh
(
  docker run --name sinkcheck-proof --rm --network none --entrypoint tar sinkcheck-core:local cz /etc/os-release /missing-project > projects.tgz
  echo "tar status $?"
  cp projects.tgz data.tgz
  cp projects.tgz sink.tgz
  cp ../.env ../compose.yaml .
) && gzip -t *.tgz && echo "The backup is good"
```

### server/test/agent-git.test.ts · npm test

The complete failing test follows. It uses the setup already in that file. Failure at line 227 was `EEXIST` while linking `owner/mine.git` to `owner/Mine.git`.

```ts
  it('pushes, fetches and pulls an agent remote, also by its SSH address, and links the new branch', async () => {
    await logIn();
    await remotes('add', { name: 'origin', url: 'git@github.com:Owner/Mine.git' });
    assert.deepEqual(await marks(), [['origin', true]]);
    fs.symlinkSync(path.join(hubRoot, 'owner/mine.git'), path.join(hubRoot, 'owner/Mine.git'));
    fs.symlinkSync(path.join(hubRoot, 'owner'), path.join(hubRoot, 'Owner'));

    const pushed = await agent('push', 'origin', 'main');
    assert.ok(pushed.ok, pushed.text);
    assert.equal(git(path.join(hubRoot, 'owner/mine.git'), 'log', '--format=%s', 'main'), 'one');
    const linked = () => {
      try {
        return git(project.path, 'rev-parse', '--abbrev-ref', 'main@{upstream}');
      } catch {
        return '';
      }
    };
    await waitFor(() => linked() !== '', 'the link to the new branch');
    assert.equal(linked(), 'origin/main');

    commit('two');
    assert.ok((await agent('push')).ok);
    // Someone else's commit comes back with a pull.
    const other = path.join(ws.rootDir, 'other-computer');
    git(ws.rootDir, 'clone', '-q', path.join(hubRoot, 'owner/mine.git'), other);
    git(other, 'commit', '-qm', 'three', '--allow-empty');
    git(other, 'push', '-q');
    const pulled = await agent('pull', '--ff-only');
    assert.ok(pulled.ok, pulled.text);
    assert.equal(git(project.path, 'log', '-1', '--format=%s'), 'three');

    // Neither the login nor the pass is anywhere the agent's Git shows or writes.
    const shown = (await agent('remote', '-v')).text + pushed.text + pulled.text;
    const config = fs.readFileSync(path.join(project.path, '.git/config'), 'utf8');
    for (const text of [shown, config, JSON.stringify(pass.env)])
      assert.ok(!text.includes('fake-token'));
    for (const text of [shown, config]) assert.ok(!text.includes(pass.pass));
    assert.match(config, /git@github\.com:Owner\/Mine\.git/);
  });
```
