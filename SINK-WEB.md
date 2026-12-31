# Sink Web — build brief

Read this file first. **The Sink docs (`docs/NEW DOCS/`) and the design are the spec.** This file only says what changes because Sink runs as a web app on a server instead of as a macOS app. Where this file and the docs disagree, the docs win, unless this file names the doc rule it replaces. **The design files show how things look and which components to use. Their contents are examples**: a list of Panels, sample sessions or sample data in a design is never a fixed list to copy. How things behave comes from the docs. If neither covers something, ask the owner. Record every decision in `DECISIONS.md`.

## 1. The checklist

`FEATURES.md` is the checklist. Every feature in it that isn't tagged Idea must exist in Sink, or be listed in `DECISIONS.md` under "Dropped for the web" with the reason and the part of this file that drops it. Before calling any area done, go through its part of `FEATURES.md` line by line, and read that area's own doc. Nothing is skipped because this file doesn't mention it.

## 2. Where Sink runs

- Docker on the owner's VPS (Debian), managed with Dockhand. The one compose file is `compose.playground.yaml`: **two boxes side by side** (M4, `docs/WORK/M4-PLAN.md`), one for Sink with its secrets and one for the agents, with a network wall between them and limits on both. GitHub Actions builds the images on every merge to `master` and the VPS only downloads them; how to install Sink is in `docs/INSTALL.md`, and how to deploy, update and recover in `docs/DEPLOY.md`. Day-to-day use needs no terminal, SSH or config editing.
- Bind only to the VPS's WireGuard address, never to a public interface. The compose file publishes Sink on `SINK_BIND_ADDRESS` (the VPS itself, `127.0.0.1`, unless set); the owner sets it to the WireGuard address.
- A login (username and password) protects everything. A browser stays signed in for good after one sign-in. **Log out** is in Settings → General on the desktop (owner, 2026-12-26; before, the desktop had none) and in Phone Settings on the phone (see `PHONE-REMOTE.md`). The sign-in page says how long a sign-in lasts.
- Settings → General lists the signed-in devices and offers **Sign out other devices** (owner, 2026-12-07). Log out, Sign out other devices and a new `SINK_PASS` end logins on the server, so the old cookies stop working.
- Sink answers only at plain addresses, `localhost`, the machine's own name and the names in `SINK_ALLOWED_HOSTS`.
- **Behind an HTTPS reverse proxy** (such as Caddy): set `SINK_TRUST_PROXY=true`, so Sink reads the address and `https` the browser used from the proxy's `X-Forwarded-Host` and `X-Forwarded-Proto`; put the name in `SINK_ALLOWED_HOSTS`; and let the proxy serve Preview's and dsh's ports over HTTPS too. When the proxy serves them on other ports than Sink's, say which in `SINK_PREVIEW_PUBLIC_PORT` and `SINK_DSH_PUBLIC_PORT`. Preview and dsh's page then open at `https://`, framed only by Sink's own `https://` page, and their cookies go only over HTTPS. Without `SINK_TRUST_PROXY`, forwarded headers are never believed. The optional **https** box in the compose file is such a proxy, ready made for a private network: with `SINK_HTTPS_NAME` these settings fill themselves in (`docs/INSTALL.md`, 2026-12-28).
- Project folders and Sink's data live in Docker volumes, so updating Sink keeps them (SINK.md principle 9).
- **A wall between Sink and the agents** (M4, `docs/WORK/M4-PLAN.md`; before, `docs/WORK/WALL-PLAN.md`): Sink runs in one box, and every program it starts for an agent (harnesses, Terminal, Run, Test, Git, installs) in another, as the user `agent`. Sink's data (password, keys, logins, chats) isn't in the agents' box at all. Agents may use `sudo` there and install programs with `apt` (`SINK_WORKSPACE_SUDO=off` turns it off); it gives them nothing outside their box. All agents share the one `agent` user, home, harness folder and tools folder, so any agent can still set up any harness (owner's rule). Harness programs stay stock. Sink loads Claude Code's SDK library only from its own copy. Since M3 the harnesses never get a provider's key: they reach providers through Sink's model gateway with a pass of their own. Give Sink a LiteLLM key that can only call models (a LiteLLM "virtual key"), never the master key (`docs/DEPLOY.md`).
- **What agents reach on the network:** the agents' box has no road of its own. Sink's internet gateway passes web, HTTPS and SSH connections (ports 80, 443 and 22) to public addresses and refuses private and home ones, and the server's own; Settings → Network allows more (`docs/NEW DOCS/SETTINGS.md` "Network"). A program that can't use a gateway (it opens raw connections and has no setting for one) doesn't reach the internet.

## 3. Pure pass-through

Sink shows what the harness does and adds nothing.

- Never add system prompts, instructions, workflows or any other text to what a harness receives. The only text a harness gets is what the user types and attaches. One exception: agents that get Sink's own tools (asking other agents, `sink-install`) also get the few sentences that explain them (`HARNESSES.md`, "Agents asking agents"), and a helper is told in the same place that it is one (owner, 2026-12-31).
- Use only each harness maker's official interface (section 5). Never screen-scrape a TUI or use undocumented APIs.
- If a harness can't do something through its official interface, the feature is missing for that harness, and the UI says so (SINK.md principle 8).

## 4. Models

Harnesses reach models through the providers in Settings → Providers, exactly as `docs/NEW DOCS/PROVIDERS.md` says (owner, 2026-12-09). What changes because Sink is a web app on a server:

- **Keys** stay in Sink's private folder on the server (`/data/sink`, which agents can't read; section 2), in place of the macOS Keychain. Never hard-code a key or write one into a doc.
- **A LiteLLM named by the server's environment:** `LITELLM_BASE_URL` and `LITELLM_API_KEY` fill in one own server at Sink's first start. After that it is a provider like any other (owner, 2026-12-27). A provider's key goes only to that provider's own address; when an address changes, Sink sends nothing to the new one before the user says yes, and Export/Import settings never carry keys (audit 2026-12-07 finding 24, owner's choice 2026-12-08, made general for every provider).
- **Providers on private addresses** need no setting (M4): Sink itself asks them, for the agents too, and an agent can use only what the model gateway passes. The old firewall and its list (`SINK_LOCAL_MODEL_SERVERS`) are gone.
- **Use limited keys:** since M3 no harness gets a provider's key (Sink's model gateway adds it to each model call), but a limited key still limits the damage if Sink itself is broken into. For LiteLLM, a limited key (Key Type **AI API**), never the master key (`docs/DEPLOY.md`, "A limited LiteLLM key for agents").
- **Harnesses' own sign-ins** (owner, 2026-12-09): Claude Code and Codex get **Use own sign-in** (HARNESSES.md "Harness sign-in"). All agents share the one `agent` user, so any agent can read every harness sign-in; Settings → Harnesses and the docs say so plainly. Other ways to protect sign-ins are on the "Parked for later" list.
- **Local model limits:** harnesses assume frontier limits unless told otherwise, so for a model from an own server Sink sets the harness's own limit settings. For Claude Code: `CLAUDE_CODE_DISABLE_1M_CONTEXT=1` (only when the model's context is under 1M or unknown; owner, 2026-12-10), `CLAUDE_CODE_MAX_CONTEXT_TOKENS`, `CLAUDE_CODE_MAX_OUTPUT_TOKENS`, `CLAUDE_CODE_AUTO_COMPACT_WINDOW` and `CLAUDE_CODE_AUTO_MODE_SERVER=0`; for Codex, its official model metadata. These are never set for cloud providers or harness sign-ins. No numbers are built in: they come from the user or the provider (PROVIDERS.md "Model limits"). A permission mode is never silently replaced by another: if a harness's own mode is unavailable with a model, show it as unavailable with the reason, and never fall back to a less strict mode.

**The owner's own setup** (an example, never built into the code): one LiteLLM on the VPS, as an own server with the OpenAI-compatible and Anthropic formats. Every model exists twice in it, once per format, so the owner sets the "Only models starting with" filters: Anthropic = `mac/`, `pc/`; OpenAI-compatible = `mac-oai/`, `pc-oai/`. Behind LiteLLM: oMLX on the Mac and Strata behind llama-swap on the PC.

## 5. Harness connections (checked 2026-12-02)

Sink is harness-agnostic. Each harness has its own connector using its full official interface. No harness is the main one, and nothing a harness offers is dropped to make the harnesses look alike.

| Harness | Official interface | Notes |
|---|---|---|
| Claude Code | Agent SDK (TypeScript, `@anthropic-ai/claude-agent-sdk`) | See below. |
| Codex | `codex app-server`, JSON-RPC over stdio | Events include `item/started`, `item/completed`, `item/agentMessage/delta`, `turn/completed`. Has approvals. Use stdio, not the experimental WebSocket. The providers go on the command line of each Codex Sink starts (`-c`, Responses API), with a Codex home of Sink's, never the user's own; Sink never writes its `config.toml` (DECISIONS.md, 2026-12-20). |
| Pi | `pi --mode rpc`, JSONL over stdin/stdout | Correlate commands by `id`. Wait for `agent_settled`, not `agent_end`. Subagents come from the extension `@tintinweb/pi-subagents`. Pi gets the providers from Sink's own add-on (`-e`) and Sink's own providers file; Pi's `models.json` is the owner's and Sink never writes it (review M3 re-check, the critical finding). Approvals use the published `@pi-kit/permissions` extension with its own defaults, in place of the "Sink's Pi extension" section of HARNESSES.md (owner's decision). The Composer's choices are **Follow Pi's rules** (Pi's rules file decides Ask or Deny; Settings → Harnesses → Pi opens it) and **Allow everything** (owner, 2026-12-20). |
| dsh | ACP, for automation only (`dsh --profile acp`) | Checked 2026-12-23: DeepSeek's docs say to avoid it when a person needs dsh's own plans, titles, to-dos or questions; see question 4 in `docs/WORK/ASK-ANY-AGENT-PLAN.md`. So: show dsh's own web UI (`dsh web --no-open`) in the Chat place while dsh is the chosen harness. Don't talk to its internal API. |
| Other harnesses | ACP | Settings → Harnesses → **Add harness**: a name and an ACP start command. ACP features only. |

**Claude Code through the Agent SDK:**

- For a provider, pass `ANTHROPIC_BASE_URL` (Sink's model gateway) and the program's gateway pass through the SDK's `env` option, never the provider's address or key (M3); for a harness sign-in alone, pass neither. `env` replaces the whole environment, so build it from an allowlist: what the harness needs to run (`PATH`, `HOME`, locale) plus its own `ANTHROPIC_*` and `CLAUDE_CODE_*` settings. The same allowlist rule applies to every harness. Never pass Sink's own secrets to any harness.
- Model roles: `ANTHROPIC_DEFAULT_OPUS_MODEL`, `ANTHROPIC_DEFAULT_SONNET_MODEL`, `ANTHROPIC_DEFAULT_HAIKU_MODEL`, `CLAUDE_CODE_SUBAGENT_MODEL`, from the provider's roles in Settings → Models (each otherwise the chat's model). `CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS=1` goes with the provider's other **Local models** settings.
- Subagents work; their messages carry `parent_tool_use_id`. Agent teams don't work in SDK sessions. Remote Control is unavailable with a gateway.
- Approvals through `canUseTool`. Stop with `interrupt()`. `/model <name>` takes the name as an argument; TUI-only commands such as `/login` don't exist.

**Harness programs:** exactly as HARNESSES.md: **Install** into Sink's own folder (kept in a volume), **Refresh** checks for updates, each card shows **Update to <version>** when one is available, **Uninstall** on the card and **Delete** in Settings → Storage. Harnesses keep their own files untouched.

## 6. Local model servers and Server Stats

- Local model servers are own servers in **Settings → Providers** with **Server Stats** On (PROVIDERS.md, LOCAL-MODELS.md "Local model servers"). Server Stats reads only standard addresses, with no code for one brand (owner's choice, 2026-12-15).
- **Server Stats** is exactly LOCAL-MODELS.md "Server Stats" and "Rows", drawn with web technology.
- The owner's own setup (an example, never built into the code): Strata on the PC answers `/metrics` at its own address, so its numbers address is typed there; oMLX on the Mac has no standard numbers address. Loading and unloading models is done in each server's own dashboard (**Open dashboard**).

## 7. macOS features and their web replacements

| Docs (macOS) | Web |
|---|---|
| macOS menus (Sink, File, Edit, View, Session, Window, Help) | No menus. Every command stays reachable where the docs offer it elsewhere: right-click menus, Panels, Settings and keyboard shortcuts. **Diagnostics** moves to Settings → General. **Keyboard Shortcuts** is Settings → Keyboard. What the View menu brings back is brought back with the show/hide shortcuts and the Edit Layout Panel. |
| Quit Sink and the Quit dialog | Dropped. Closing the tab stops nothing, since agents run on the server. There's no "Stop all" button. |
| At launch, Stop or Keep for processes an earlier Sink left running (HARNESSES.md) | Dropped: nobody may be there to answer. In a single box on Linux, Sink ends what an earlier Sink left in its Workspace control group when it starts, and says in its log what it could not end (review M3, finding 12; docs/WORK/STOPPING-PROGRAMS.md). On the VPS (two boxes, M4) Terminals, Run commands and test runs go on while Sink restarts, and the new Sink picks them up without asking; it ends everything else an earlier Sink left. |
| Dock icon, number and bounce | The tab title shows the waiting-approval count, e.g. "(2) Sink", plus a browser notification while the tab isn't focused. |
| Menu bar icon | Dropped. |
| Window, title bar, window growing or shrinking on the display | In a browser tab, dropped: the browser owns the window. Installed as an app, Sink gets its own window. In Chrome and Edge on a computer the layout then fills the strip at its top, as LAYOUT.md says: no title bar, the window's buttons stand in Sink's top row, which looks the same in a browser tab, and empty space at the top moves the window. The browser asks for one click first (the small arrow at the window's top right). In other browsers, and in full screen, the browser keeps the strip, in the page's background color. No window grows or shrinks by itself: showing an outer Tile takes space inside the page; the other Tiles shrink, never below their minimum sizes. |
| Open at login, Keep Mac awake while agents work | Dropped. Both boxes start again with the server. |
| Settings window | A Settings overlay in the same tab, laid out as SETTINGS.md says. |
| macOS color panel | A web color picker. |
| macOS notifications | Browser notifications. |
| Keychain | Keys stored in Sink's data on the server, never shown to agents, never logged. |
| Finder and macOS folder picker | An in-app folder browser inside the projects volume. |
| Keyboard shortcuts that the browser reserves | Web-safe defaults, still editable in Settings → Keyboard. |
| Phone page | Sink uses the same web app and login, with the phone layout built from the PhoneChat and PhonePage designs. See `PHONE-REMOTE.md` for the phone features. |
| Computer Use | Dropped. There's no desktop on the VPS. |
| Sandbox (SANDBOX.md, scope S6) | Dropped. The agents' box is the boundary (section 2). What agents reach on the network is set in Settings → Network. |
| Saved layout and window size | Saved on the server per user, the same on every device. |

The resource principles in SINK.md apply to both the browser page and the server.

## 8. Not yet verified

- **Usage:** local models have no subscription limits. Use LiteLLM's usage data where it exists, plus what each harness reports. Never ask a harness for usage just to fill the Panel.

## 9. Transfers and Download as zip (web only)

The Mac app copies files with Finder. On the web, big files go through the browser, so Sink shows what's moving instead of leaving the user waiting blindly.

- **Transfers Panel**, a Core Panel: every download and upload with its name, a progress bar, size done of total, speed and time left. Running rows have **Cancel**; failed or canceled downloads have **Retry**; finished rows have **Clear**, and the header has **Clear finished**. Finished rows stay until cleared, for up to a day.
- Transfers is Core because uploads also come from the Composer, and File Explorer can be Off (`MODULES.md` "Between Modules").
- The server keeps the list, so it shows on every device and after a reload.
- A download is the browser's own download, so a big file never sits in the page's memory. **Exception:** Sink opened from the iPhone's or iPad's Home Screen, where iOS would put its own file screen in place of Sink with no way back. There the page fetches the file (up to 200 MB) and hands it to the share sheet. The share sheet needs an `https://` address; at `http://`, and for bigger files, the file opens in a window of its own over Sink. The server counts the bytes it sends; the Panel asks for the numbers once a second while anything runs, and not at all otherwise.
- Signs on the Transfers Panel's tab and icon: the working sign while a transfer runs, and the failed sign while a failed transfer is listed.
- In the default layout, Transfers is in the Top Bar just left of View (`LAYOUT.md` "Default layout"). In a bar it's too small for its rows, so it shows as an icon and opens as a popup, like any Panel.
- **Download as zip** and the skip list: `FILE-EXPLORER.md` "Download". The Code Editor's Download goes through Transfers too.
- **Uploads are resumable** (the tus standard): a file over 1 MB dropped on File Explorer goes up in 8 MB pieces, 3 at a time side by side, and waits on the server (in Sink's data folder) until it's whole; only then does it move into the project, with the same naming rules as any drop. A dropped connection is retried by itself; **Retry** carries on from the last piece the server has, and so does dropping the same files on the same folder again after a reload. **Cancel** throws the unfinished pieces away; files of the drop that were already whole stay. Pieces of an upload nobody finishes are deleted after a day.
- **Small files go up together**: files up to 1 MB go up many to a request (up to 200 files or 8 MB), so a folder of small files isn't held up by a network round trip per file. A request that breaks off is sent again; the server places a request's files only once.
- One drop is one row: the file's name, or the folder's name with its number of files, or "12 files". An upload runs in the page that started it, so its row shows only there. Reloading or closing the page pauses it: the browser asks first while an upload runs, and after a reload the row shows **Paused by a reload** with how much is in. Dropping the same files on the same folder carries it on in the same row: files already in are skipped, a half-sent big file resumes, and everything lands in the same folder (no "copy"). Clearing a paused row deletes its pieces on the server right away; files that were already whole stay.
- Composer attachments stay as they are: they're capped at 20 MB (CHAT.md attachment rules), so they don't need pieces.
- No firewall change: the browser reaches Sink on the same address and port as everything else.
- Projects too big for the browser (many GB, or hundreds of thousands of files): git or rsync, section 11.

## 10. Files Panel (web only)

On the Mac, Finder shows everything on the computer. On the VPS there's no Finder, so Sink has its own: a big, Finder-like Panel for everything the user keeps in Sink.

- **Files** is a second Panel of the File Explorer Module (`MODULES.md`). The File Explorer Panel stays as it is: the working folder's tree, for quick work in the Sidebar.
- **Default place:** its own Floating, hidden at first. The View Panel lists every Floating (`LAYOUT.md`), so Files' View entry shows and hides it. Like any Panel it can be moved into a Tile or a Container in Edit Layout.
- **Roots:** **Projects** (the projects folder, `/projects` on the VPS) and **Storage** (the folder Sink's data folder sits in, `/data` on the VPS; `SINK_FILES_ROOT` sets another). Nothing above them can be reached: paths are checked on the server, and a link that leads outside both roots is shown but can't be opened. A link into the other root (Home's `projects` link) opens there.
- **Private files are never listed, read, changed, zipped or uploaded to:** Sink's own data folder (settings, keys, logins, chats, upload pieces), the harnesses' settings folders (`/data/harness-config`: Codex's login, Pi's sessions; they used to sit inside Sink's data folder) and sign-in folders anywhere in Storage (`.ssh`, `.gnupg`, `.aws`, `.docker`, `.netrc`, `.git-credentials`, `.npmrc`, `.claude`, `.claude.json`, `.codex`, `.pi`, `.kube`, `.pypirc`, `credentials.toml`, `.bash_history`, and `gh` and `gcloud` inside `.config`; the rest of `.config` stays visible; owner's choice 2026-12-08). Search doesn't name them either.
- **Places list** on the left, inside the Panel: Projects, Storage, and Home, Tools and Harnesses when they exist. It hides when the Panel is narrower than 560.
- **Toolbar:** Back and Forward, the path (each part opens that folder and takes drops), Search, the view (**Icons**, **List**, **Columns**), New Folder, Upload (files or a folder), Download (the selection; with nothing selected, this folder as a zip) and More (sort by Name, Date Modified, Size or Kind, ascending or descending; Hidden Files).
- **Icons** shows thumbnails: images through the browser, PDFs' first page drawn with `pdfjs-dist`. Thumbnails are made only for files on screen; big folders draw only the rows on screen. **List** has sortable columns Name, Date Modified, Size and Kind. **Columns** shows one column per folder level and a preview column for a chosen file. Folders are always listed first.
- **Search** filters the open folder as you type, and from 2 letters also lists matches in the folders below.
- **Open:** double-click (or Enter) opens a folder; a file opens in **Quick Look** (Space too): images, PDFs and text files up to 1 MB are shown, other files show their kind and size, with Download.
- **Actions** (right-click, or keys): Quick Look, Download (a folder as a zip, through the Download as zip dialog), Rename (F2), Copy Path, Delete (Delete key), and on the empty part New Folder, Upload, Download This Folder as Zip, Show Hidden Files. Several selected items download as one zip (**Download N Items as Zip**, also the toolbar's Download), as in File Explorer. Dragging items onto a folder, a path part or a place moves them; files dropped from the computer upload there, through Transfers (section 9). Moving between Projects and Storage isn't possible yet.
- **Asking first:** Delete always asks and lists the full paths. Rename and Move ask first, with the full paths, when the item is outside a Sink project or is a project's own folder.
- Selection, sort, view, hidden files and the open folder are kept in the browser.
- The Files Panel uses the File Explorer's server routes with `files:projects` or `files:storage` in place of a project id, so both Panels share the same actions, naming rules, drops, zips and Transfers.


## 11. Huge projects: git and rsync (web only)

The browser handles uploads of a few GB (section 9). For bigger projects, or folders with hundreds of thousands of files, copy them outside the browser. Both ways below resume where they stopped, and neither needs a network change: agents can't reach the Mac, so the copy goes **from the Mac** to GitHub or to the VPS host over WireGuard.

Placeholders: `VPS_WG_IP` is the VPS's WireGuard address, `you` is your user on the VPS, `my-project` is the folder name.

**A. Code projects: git through GitHub.** Best when the project is already a git repo: only the history moves, and `node_modules` and build output stay out (`.gitignore`).

1. On the Mac: `git push` (to a private GitHub repo).
2. In Sink: **+** → **Clone repository**, and paste the repository's address. A private one needs Sink's GitHub login (`docs/DEPLOY.md`, "GitHub login").
3. Later changes: **Pull** and **Push** in Sink's Git Panel, and pull on the Mac.
   Agents use the same login, only for the repositories you added or allowed in the Git Panel (`GIT.md`, "GitHub"). Without the GitHub login, in Sink's Terminal: `git clone`, `git pull` and `git push`. A private repo asks for your GitHub user name and a fine-grained token as the password; to be asked only once, run `git config --global credential.helper store` first (it saves the token in `/data/home/.git-credentials`, one of the private files the Files Panel never shows).

**B. Any folder: rsync to the VPS over WireGuard.** Best for big non-git folders (data, media, models). Run it on the Mac. macOS's built-in rsync is old or a stand-in, so install the real one first: `brew install rsync`.

1. Once, on the VPS, find where Docker keeps Sink's projects volume:
   `docker volume ls | grep sink_projects` then `docker volume inspect <that name> --format '{{ .Mountpoint }}'`
   It looks like `/var/lib/docker/volumes/<stack>_sink_projects/_data`; below it's called `PROJECTS`. (Storage, `/data` in Sink, is the `sink_data` volume, found the same way.)
2. Copy from the Mac into a folder in your VPS home (no sudo needed):
   `rsync -aP --exclude node_modules --exclude .DS_Store "/path/to/my-project/" you@VPS_WG_IP:~/incoming/my-project/`
   `-P` shows progress and keeps half-sent files: if the connection drops, run the same line again and it carries on. The trailing `/` on the source matters: it copies the folder's contents into `my-project`.
3. On the VPS, move it into Sink's volume, owned by the agents' user (`agent`, uid 1000):
   `sudo rsync -a --chown=1000:1000 --remove-source-files ~/incoming/my-project/ PROJECTS/my-project/`
4. In Sink: **+** → **Open Folder** → `/projects/my-project`.

If `sudo` on the VPS needs no password, steps 2 and 3 can be one line from the Mac:
`rsync -aP --chown=1000:1000 --rsync-path="sudo rsync" --exclude node_modules "/path/to/my-project/" you@VPS_WG_IP:PROJECTS/my-project/`

**Getting a project back to the Mac:** git: `git push` in Sink's Terminal, `git pull` on the Mac. rsync, from the Mac: `rsync -aP --rsync-path="sudo rsync" you@VPS_WG_IP:PROJECTS/my-project/ ~/Downloads/my-project/` (or without `--rsync-path` from a copy in your VPS home). For one folder of normal size, the Files Panel's Download as zip is simpler.

Don't copy into a project while an agent in Sink is changing the same files.
