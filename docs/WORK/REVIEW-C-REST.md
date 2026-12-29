# Review C, second half · 26 December 2026

## Summary

I checked b165fcd on an ARM Mac with Docker 29.10.1, Compose 5.8.1 and zsh. The three port fixes worked. A second copy can still take over the first if started too soon. The project survived. The most important fixes are in the instructions and the explanation of defaults.

**Installing isn’t ready for strangers yet. The folder check can miss saved projects before a restore or removal, and a password that follows the guide can prevent startup.**

## What I checked

- 1A [tried] Compose reading the file, with Sink's password handling checked by reading. I did not sign in with every variant.
- 1B [tried] Held a loopback port with a temporary listener in turn for Sink, dsh and Preview. Each said “address already in use”. Changing back to free ports and starting again worked. An unassigned address said “can't assign requested address”. Removing it worked.
- 1C [tried] With two folders of the same name, both checks listed the existing copy. A separate name and three free ports gave separate boxes and four new volumes. Starting the same name anyway with a changed port let me read the first project's note. Starting again in the original folder restored the first setup.

- 2A [tried] Sent the same interrupt as Control+C to the whole zsh command group during the projects copy in each direction. Both stopped with no success line. Both boxes were stopped. The interrupted backup left a 256 KiB projects file. An immediate status check once said “No such container” as a temporary box disappeared. Rechecking worked. Renamed the partial backup, ran the block again, then repeated the restore after its interruption. Both success lines appeared on the retries and the project note and home file returned.
- 2B [tried] Wrote a 24 MiB test project to a backup on a private 16 MiB disk image. “No space left on device”, no success line, both boxes started again. For restore I limited just the test projects destination to 4 MiB in memory. Tar said it wrote only part of a block and failed. Both boxes stayed stopped. Retrying on normal storage worked.
- 2C and 2D [tried] New folder name, no volumes, copied the backed-up settings and Compose files, including the local test override. Ran both guide blocks with Mac zsh 5.9. Checked markers in Core, projects and the agents' home. The archive files and copied settings had owner-only permissions.
- 3A [tried] Stopped Workspace, listed projects, copied the stopped box's project to saved and read its note. Removed Workspace and the two named volumes, then started again. Project and home markers were gone. The Core marker and the two retained volumes stayed. No real accounts to cancel or reconnect.
- 3B [tried] Stop, start, restart Workspace, rollback, restore the saved settings copy, restart and removal. Made an empty .sink-moved marker in the test data, restarted Workspace and saw the documented refusal in its log. Removed just that empty marker from a temporary box and restarted successfully. [read] Old kernel, missing control groups and wrong network. I left Docker's settings and the network wall alone.
- 3C [tried in part] Used the two files at KEEP-RUNNING.md:204–226 with a local base image, local name and remote pulls off. Replaced the base tag and repeated up. The custom box reported the second build. [read] Registry update with pull enabled.
- 3D [tried] Built 7791a67 from the repository and used today's code with a test build label. Settings → General showed both labels and “They differ” with new Core and old Workspace. Both matched pairs opened and signed in with the opposite revision's Compose file, with no Compose version warning. Going back produced a dated copy. Copying it back and restarting gave two healthy boxes. Version compares the boxes only (web/src/lib/version-text.ts:12–16).
- 4A [tried and read] Fresh Docker screens, fake sessions, code and published harness rules. 4B [tried and read] Compose checks and Sink's handling below.
- 5 [only read] Linux against official documentation, below.
- 6 [tried and read] Built the app and opened fake Sink in Chrome on desktop and at phone size. Checked Projects, Chat controls, Git, Terminal, Edit Layout, Settings, Providers, Models, Harnesses and phone pages. Checked Workspace and empty setup in Docker. Compared INSTALL, KEEP-RUNNING, Compose and all 13 help files including the index. Some actions were checked only in code.

## Fix before M6 closes

### 1. Critical · No boxes can still mean four volumes full of work [tried]

KEEP-RUNNING.md:13–28, 94–108, 228–236 and INSTALL.md:123–140. Make a project, take the boxes down without deleting volumes, then use another folder with the same name. The guide's folder check gave no second line. The volume check still listed all four. From the second folder I read the original project note with a temporary Workspace. I stopped short of deleting it there. Restore would empty those same volumes and Remove would delete them. The note had been written in the first copy before taking it down.

Add the installation volume check to the maintenance check. If there are volumes but no box to identify their folder, stop until the owner has identified the project and backed it up. Also explain late recovery. Stop work, save any new work, start again with the original folder's settings, then give the second folder a fresh project name and ports before starting it. With only a port change, the two boxes even reported different starting folders. Both copies had used one project. Changing the name cannot undo edits already made.

### 2. High · A permitted password can prevent startup [tried]

INSTALL.md:50–59, 237 and compose.playground.yaml:90–91. End a 16-character value with one backslash immediately before the closing single quote. Compose 5.8.1 said “unterminated quoted value”. Two trailing backslashes or one in the middle worked. The same quoting applies to the username. Exclude a final backslash from the suggested form and explain that both quotes matter. The error may repeat the value, so tell people to leave it out of support messages. See the second table.

### 3. High · Closing a shared browser leaves a very long sign-in [tried and read]

INSTALL.md:85, server/src/config.ts:48, server/src/auth.ts:266–294 and web/src/state/store.tsx:1115. Sign in, then open General. It lists devices and can sign out other devices. Neither the login form nor the guide mentions a year of inactivity. Phone Settings has Log out. I found no equivalent desktop action for this device. Explain the year at sign-in and recommend a private window on a borrowed machine, closing all private windows afterwards. Explain how to sign out that device from another one.

### 4. High · A private address is not a list of permitted visitors [read]

INSTALL.md:144–161, compose.playground.yaml:13–15, 69–71. On Linux, publish to a network address and rely on ufw to exclude visitors. Docker says published traffic can be diverted before ufw sees it. With forwarding, another network with a route to that address may also reach it. This concerns who can see the login page, not a way past sign-in. Keep the loopback default. Qualify “nobody else” and tell readers to check which devices can route to that address and use Docker-aware restrictions. The host-network Caddy example is a different case. See Linux below.

### 5. Medium · The command description promises more questions than Claude asks [tried and read]

INSTALL.md:106, help/chat.md:11 and server/src/connectors/claude/types.ts:58. Start a Claude Code chat and open the hand on either screen. Default says it asks before edits and commands. Claude documents a built-in set of read-only commands that run without asking. Say “asks before edits and most commands” and link the help to a short summary of the defaults below. Do not promise that every harness asks before each command.

### 6. Medium · Ordinary logs can grow without a limit [read]

compose.playground.yaml:30–36, 114–121 and KEEP-RUNNING.md:194–202. Install with Docker Engine's standard logging settings and leave the boxes running. Neither service sets a limit. Docker documents no automatic rotation for its default file logs. This Mac used the rotating local driver, so the problem is not universal. Add a short note explaining how to check the driver and set a size and file count for both boxes. Detailed log being off does not bound Docker logs.

### 7. High · A new computer can silently lose the settings beside the backup [read]

KEEP-RUNNING.md:40, 66–77, 94–108, 204–226. Put a change in compose.override.yaml as Update recommends, for instance a custom Workspace. Backup copies the file. The new-computer instructions put only .env and compose.yaml back in the working folder. Docker will use the normal Workspace again. A modified address or other limits in that file could also disappear. My successful move included the override. Tell people to review and copy that file and any files it needs before restoring. On an existing computer, say explicitly that restore uses today's .env and Compose files, leaving the saved copies in backup.

### 8. High · The version check can pass without the command needed to protect a second copy [read]

INSTALL.md:18–32, 127–138 and KEEP-RUNNING.md:173–177. Check the Engine version on a Linux system with a missing or older Compose plugin. The check asks only the Engine. A command Docker doesn't recognize can leave the list empty. The current official Ubuntu installation does include the plugin. Add a check that docker compose version and docker compose volumes --help both succeed. An error is never a free name. See the Linux sources below.

## Can wait

### 9. Medium · The last click is missing for Providers [tried]

INSTALL.md:92–94, help/start.md:6–8, help/models.md:7–8, help/settings.md:3 and web/src/components/settings/ProviderCard.tsx:170–179, 329–330. Open + and choose Your own server. Name starts empty. Even with an address and format, Add provider needs a name. Cloud presets fill it in but still need Add provider. The general help says a change counts at once. Include Name and the final button on each route. For Codex also mention the Device code authorization switch shown during login (server/src/connectors/codex/sign-in.ts:59).

### 10. Medium · A phone can meet both requirements and still have no alerts [read]

help/phone.md:10–11, compose.playground.yaml:94, server/src/phone-push.ts:95–127 and web/src/state/phone-notifications.ts:45. Leave the normal .env in place. Even with HTTPS and a Home Screen install, a missing contact leaves push unavailable. The phone says the server is not set up. Tell the installer to set SINK_WEB_PUSH_CONTACT to a working email address and apply the change before enabling alerts. The ordinary emulated Safari tab showed the Home Screen instruction first.

### 11. Low · Some controls have different names or appear only on hover [tried and read]

- help/harnesses.md:5. Open an installed card. I saw Delete and Check for updates, not Uninstall and Refresh. The specification calls for Uninstall (NEW DOCS/HARNESSES.md:53). Match that label on the card and use Check for updates in help. See HarnessesSettings.tsx:483–491 and SettingsModal.tsx:1174.
- help/projects.md:6–8, help/start.md:11, INSTALL.md:105 and help/problems.md:14. Move over a desktop project to reveal its +. Right-click a running session and look for Close followed by its harness name. There is no literal Close harness. Without a running process the item is absent. Delete depends on support. Add those conditions (Sidebar.tsx:617–623, 1034–1051).
- KEEP-RUNNING.md:183. After losing a folder look for a warning sign. “Folder missing” is the desktop name's hover text (Sidebar.tsx:604–610), not a permanent line. Say where to point. On a phone the row has the warning sign (PhoneProjectRows.tsx:179).
- help/start.md:8 says to replace localhost even though the same help can be read outside Docker. Add “in Docker”, as help/models.md:8 already does.
- I found no further confirmed difference in the index, Git, Layout, Tools or agents' box pages. In particular Save and Exit in Edit Layout are button labels on icons. A text-only search missed Exit, but the button was present.

### 12. Low · A stopped Sink may stay stopped [tried and read]

KEEP-RUNNING.md:49–53, 62–75, 111. Interrupt the backup during projects. My zsh process never got to the separate start line. An ordinary write error did reach it. Also, Docker's unless-stopped rule on both boxes leaves a deliberately stopped box stopped after reboot. Say to check status after an interrupted backup and use start if necessary. After an interrupted restore, repeat the restore first. If only the last up fails, check both boxes, since one may already have started.

### 13. Low · The custom image update can ask for a download that does not exist [read]

KEEP-RUNNING.md:34–38, 204–226. Follow Update with a locally named build. Docker documents that pull also tries buildable services. It can warn that the local image needs building. For this recipe use pull --ignore-buildable before up. The build already requests a fresh base. The local build and rebuild succeeded without registry access.

## Defaults

Checked on 26 December 2026. The public npm latest labels were Claude Code 2.1.358, Codex 0.180.0, Pi 1.12.0, Pi permissions 0.5.0 and dsh 0.3.0-rc.5. Those are reference versions, not a claim that I ran those programs. Where applicable the links point to the publishers' current documentation.

| Setting | What a newcomer might expect | What actually happens and where explained | Verdict |
|---|---|---|---|
| Remember this device | Closing the browser might end access | [tried and read] One year without use. General shows devices, not duration. Finding 3. | Not OK |
| Commands | Understand which actions need a yes | [tried and read] Nothing installed initially. The hand shows each harness's choices. See below and finding 5. | Not OK |
| GitHub | Nothing connected until setup | [tried and read] General offers Set up GitHub. The app asks for writing contents and workflows and creating repositories (server/src/github.ts:236–240). Repository selection and agents' allowed remotes are explained in help/git.md:11–18. No real grant tested. | OK for a fresh install |
| Model and cost | See the destination and know who sets limits | [tried and read] Empty Providers initially. New chats use an offered saved default for Codex or Pi, then the harness default, a marked default or the first offered model. Active sign-in can come first. The picker shows the choice. No Sink spending cap. shared/src/new-chat.ts:14–29, NEW DOCS/HARNESSES.md:90, KEEP-RUNNING.md:191. | OK |
| Logs | Ordinary use has a disk limit | [tried and read] Detailed log off. Docker decides rotation. Finding 6. | Not OK |
| Notifications | Quiet until enabled, with clear alert contents | [tried and read] Finished, failed and approval alerts off. Module failure on when its Panel isn't fully shown. Desktop alerts can include an error, session name or command. Phone push uses a generic event title and Sink icon, no chat photo. shared/src/settings.ts:156–164, web/src/state/store.tsx:570, 610–620, 869, 936–937, server/src/phone-push.ts:182–193, web/public/phone-notifications.js:16–19. | OK for defaults. Setup gap in finding 10 |

### What can run without asking

- **Claude Code** [tried and read]. The hand showed Default on both screens. Reading files and a built-in set of read-only shell commands can proceed. Edits and other commands normally ask. See [Claude permissions](https://code.claude.com/docs/en/permissions) and server/src/connectors/claude/models.ts:399–419.
- **Codex** [tried and read]. The hand showed On request and Workspace write in the fake. It can run commands and write within the allowed area without asking every time. When its own sandbox cannot start, Sink uses the agents' box as the boundary. See [Codex approvals](https://developers.openai.com/codex/agent-approvals-security/) and server/src/connectors/codex/types.ts:28–51, 226–270. OpenAI now describes Untrusted as retired. Its presence in the picker is confirmed, its behavior here is unproven.
- **Pi** [tried and read]. The card offers Pi's rules. Sink creates Ask, verifies the add-on and follows its rules. An unmatched shell command asks, some actions are denied outright and earlier grants can cover later calls. The published default shell allow list is empty. Do not rely on every read-only command being exempt solely because NEW DOCS/HARNESSES.md:157 says so. The fake hand supplied no Pi modes. See [Pi permissions](https://pi.dev/packages/@pi-kit/permissions), server/src/connectors/pi/install.ts:178–185 and pi/permissions.ts:100–162.
- **dsh** [tried and read]. Its desktop chat opens its own page. Sink starts the web profile without setting command permissions (server/src/connectors/dsh.ts:273–289). The [presets](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/permission-presets.md) pair workspace writing with Ask. [Approval](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/approval.md) covers actions submitted for review. Work allowed inside the workspace need not ask for each command. I could not confirm the exact web profile's exceptions.
- **Added harnesses** [read]. None on a fresh install. A program may run commands without asking. Sink presents the requests the program sends and its reported modes (server/src/connectors/acp.ts:392–416, 650 and [ACP tool calls](https://agentclientprotocol.com/protocol/tool-calls)). No common command list.

## Mistakes in .env

| What I entered or checked | Result | Clear warning? |
|---|---|---|
| [tried] Unquoted internal space, # touching the previous word, spaces around = | Compose preserved the internal space and attached #. Spaces around = worked. | No warning needed |
| [tried] Space followed by # without quotes | The space and everything after it disappeared. | No |
| [tried] Dollar sign followed by an unset name without quotes | The named part became empty. A defined name would substitute its value. | Warns for an unset name |
| [tried] Only one quote, unescaped apostrophe inside single quotes, final single backslash | Parse failed before startup. See finding 2. | File and line, sometimes part of the value |
| [tried] .env.txt | Set SINK_USER or Set SINK_PASS, as if missing. | Yes, without naming the extra suffix |
| [read] SINK_TRUST_PROXY as TRUE or yes, then an unknown word | First two mean true. Unknown falls back to false (server/src/config.ts:59–69). | No |
| [read] SINK_WORKSPACE_SUDO as yes or TRUE | Workspace refuses anything except on or off (workspace/start.sh:53–59). | Yes, in logs |
| [tried] Swapped the last two letters of SINK_WORKSPACE_SUDO and set it to off | Compose still supplied on. Other unknown optional names are ignored too. | No |
| [tried] SINK_PIDS_LIMIT of -1, a 22-digit number or a word | -1 passes and [means unlimited](https://docs.docker.com/reference/cli/docker/container/run/). The others failed conversion. No load test. | Only for the latter two |
| [tried] Negative memory or a word, main port -1 or 90000 | Compose rejected invalid sizes and ports. | Yes |
| [read] Preview or dsh public port negative, too large or text | No public override, so links can use the wrong port (server/src/config.ts:135–140). | No |
| [tried locally, read for VPS] Missing SINK_HOST_ADDRESSES | Empty list accepted. No automatic public address entry. A malformed entry stops startup (server/src/internet-gateway.ts:117–125). | No for missing. INSTALL.md:63–69 does warn |

For the silent mistakes, add a short table to KEEP-RUNNING.md:194–202. State the valid values, explain that an unknown name leaves the default in place, and flag -1 as unlimited. For passwords, keep the quotes as in INSTALL.md:50–59. Avoid posting a full Compose settings dump because it contains passwords.

## Linux only [read]

Checked 26 December 2026 against [Docker Engine 29.10.2](https://docs.docker.com/engine/release-notes/29/) and [Compose 5.8.1](https://docs.docker.com/compose/releases/release-notes/). I did not run Linux host tests.

- [Docker's installation steps](https://docs.docker.com/engine/install/ubuntu/) include the [Compose plugin](https://docs.docker.com/compose/install/linux/). Check [volumes -q](https://docs.docker.com/reference/cli/docker/compose/volumes/) separately. Engine version alone also cannot establish the kernel version or control group setup. Check the kernel and Docker's reported control group version before startup.
- [Linux permissions](https://docs.docker.com/engine/install/linux-postinstall/). Prefix only Docker calls with sudo, including each one inside the blocks. The ordinary shell makes the backup directory and opens the redirected archives. Its user owns those and the copied .env. Running the whole block as root changes that conclusion. Keep .env private after moving it.
- [Published ports](https://docs.docker.com/engine/network/port-publishing/) and [ufw](https://docs.docker.com/engine/network/packet-filtering-firewalls/) support finding 4. The normal boxes use named volumes. On enforcing SELinux systems the Caddyfile is a separate host file mount. If Caddy cannot read it, check the label on that file. Docker documents [private file labeling](https://docs.docker.com/engine/storage/bind-mounts/). I did not establish that a relabel is always needed.
- [Docker host gateway](https://docs.docker.com/reference/cli/dockerd/#configure-host-gateway-ip) and [Ollama's FAQ](https://docs.ollama.com/faq) agree with the overall approach. Verify the actual bridge address. For a service-managed Ollama, put the listening address in the service environment and restart the service. Typing it only into Sink's .env does not reconfigure Ollama.
- Related checks from [Docker logging](https://docs.docker.com/engine/logging/configure/), [restart rules](https://docs.docker.com/engine/containers/start-containers-automatically/), [Compose pull](https://docs.docker.com/reference/cli/docker/compose/pull/) and [quoting](https://docs.docker.com/compose/how-tos/environment-variables/variable-interpolation/).

## Local models

The extra work is naming the server, choosing the right formats, using the Docker host name and sometimes changing the Linux listener. A cloud preset fills in more. With Ollama keep OpenAI-compatible for Pi. Ollama alone supplies discovery and statistics, not Pi's chat format. No new evidence of lost local-model functions. I did not repeat the first review's model conversation.

## Unproven and limits

No live harness commands, real accounts, phone lock screen, physical iPhone, Windows, registry update, real VPS, reboot or real model request. The fake browser checks did not cover every conditional menu, Git operation, help promise or harness sign-in. I did not verify every permission exception, an older plugin's first working version, or a full conversation across versions. The rollback test checked the copy and healthy restart, not every saved setting. The interruption used a signal during zsh execution, not a person pasting into Terminal. I used disposable markers rather than real keys, chats or installed harnesses.

The npm installation and build passed with Node 26.15.0. The Docker builds used Node 24. Format, format check and lint passed on a clean export of the tracked files. Running lint in the working folder also checked earlier untracked browser output and found 61 errors there. I left that output alone. I did not run the full test suite.

## Cleanup

Stopped the fake server and test listeners, closed test browsers, detached the small disk and removed the review's boxes, volumes, networks and nine image tags. The before and after inventories matched by identity for all 4 containers, 6 volumes, 6 networks, 21 images and 2 Compose projects. Both sink-big boxes remained running and healthy. No source, settings, tests or existing documents changed.
