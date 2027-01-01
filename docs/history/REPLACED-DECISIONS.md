# Replaced decisions

**None of these count any more.** They moved here word for word from [`DECISIONS.md`](../../DECISIONS.md), each with what replaced it, so that nobody builds by them or tries the same thing twice without knowing.

## Edit a sent message: where earlier versions stand (2026-12-31)

**Replaced by:** "Fork, Edit and Retry after the owner's test" (2027-01-01): arrows under the message.

- **Earlier versions share the row of the helper chats:** one row under a chat, not two.

## Edit Layout: a clash with another device (2026-12-04)

**Replaced by:** "Save in Edit Layout always saves" (2026-12-30).

- If concurrent placements conflict, Save reports the conflict and keeps the draft open.

## Harnesses, Models & Step 1 Scope

**Replaced by:** the providers ("Step 10c", 2026-12-15) and "Sink's generated files in its own folder" (2026-12-20).

- **Per-harness LiteLLM model format filtering:** Filter discovered LiteLLM `/v1/models` strictly by prefix format (`mac/*`, `pc/*` Anthropic format for Claude Code only; `mac-oai/*`, `pc-oai/*` OpenAI format for Codex and Pi only, never hard-coding model names) across Composer, Settings role pickers, Codex `model_catalog.json`, and Pi `models.json` — prevents format mismatches when every local model is registered twice in LiteLLM.
- **Isolated harness config homes (`CODEX_HOME` & `PI_CODING_AGENT_DIR`):** Write Sink-managed Codex `config.toml` (`wire_api = "responses"`, `env_key = "LITELLM_API_KEY"`) and Pi `models.json` (`api: "openai-completions"`, `apiKey: "$LITELLM_API_KEY"`) inside `SINK_DATA_DIR/harness-home/` — satisfies both `SINK-WEB.md` LiteLLM routing and `LOCAL-MODELS.md`'s rule never to mutate user-owned harness configs.
- **LiteLLM Settings UI & connection status:** Show the configured `LITELLM_BASE_URL`, live reachability/auth status, `/v1/responses` compatibility check, discovered `/v1/models` list, and Claude Code role mappings without ever returning or logging `LITELLM_API_KEY`, and mark a harness `Connected` when its binary/SDK is runnable and LiteLLM accepts the key (hiding `Log in` unless a harness explicitly reports missing auth) — aligns Settings with Sink Web's single-proxy VPS architecture.
- **Deduplicated canonical model limits auto-prefilled by `mac`/`pc` prefix:** Merge Anthropic (`mac/*`, `pc/*`) and OpenAI (`mac-oai/*`, `pc-oai/*`) LiteLLM pairs into one canonical row in Settings → Models auto-prefilled from LiteLLM `/model/info` or machine defaults (`Mac (oMLX)`: `262144` / `65536`; `PC (Strata)`: `131072` / `28672` / `131072`), storing click-to-edit overrides under `settings.litellm.modelLimits[canonicalId]` (shared across both formats, with a single `Reset` button when overridden) and propagating them to Claude Code env vars, Codex `model_catalog.json`, and Pi `models.json` — removes duplicate rows and manual preset buttons while keeping local limits accurate out of the box.

## Settings → Inference (2026-12-06)

**Replaced by:** Settings → Providers ("Going public, step 3b", 2026-12-09).

- LOCAL-MODELS.md "Local model servers" with SINK-WEB.md §6: each server has a name, an address, a key when it needs one, a server type (**oMLX**, **Strata**, **Other**) and an optional dashboard address; **Other** also has the address of its numbers. There is no list of harnesses per server: the harnesses reach the models through LiteLLM (§6), so these servers are only for Server Stats and the unload buttons.
- Keys (§7, in place of the Keychain) are kept in Sink's data on the server (`local-server-keys.json`, readable only by Sink), never in the settings, never sent to agents and never logged. The settings only say whether a server has a key. Settings → Inference shows the key hidden; the eye button asks the server for it. Editing a server with the key field left empty keeps the key; **Remove key** removes it.
- Sink asks a server only while Settings → Inference is shown (or with **Check again**). It asks the OpenAI-compatible model list (`/v1/models`) and says **Running · N models**, **Not running** (no answer), **Key refused** (401/403; "needs a key" when Sink has none) or **Not supported** (answers, but no model list). Strata's address is llama-swap's; Sink reads its loaded models from `/running`.
- The order of the servers can be changed (up/down), since Server Stats' **Auto** shows the first running server. Removing a server asks first and forgets its key. **Reset all settings** keeps the servers (SETTINGS.md). Inference has no **Restore defaults** (SETTINGS.md).

## Playground firewall: local model servers (2026-12-06)

**Replaced by:** the internet gateway ("M4 part 3", 2026-12-22).

- Settings → Inference and Server Stats ask the owner's model servers (oMLX on the Mac, Strata on the PC) over WireGuard/home-network addresses, which the playground firewall blocks. `compose.playground.yaml` takes an optional `SINK_LOCAL_MODEL_SERVERS` (comma-separated `IPv4:port`, set in Dockhand like `VPS_WG_IP`; no address is written in the repository). Each entry becomes one rule `ip daddr <address> tcp dport <port> accept`, placed with the LiteLLM rule above the WireGuard and private-network drops.
- Only single addresses and single ports: no ranges, subnets or host names (a host name would need DNS to a home resolver, and a range would open more than the owner's servers). A malformed entry stops the firewall container, so the Sink container (which waits for the firewall's healthcheck) doesn't start.
- Unset or empty means no extra rule, the same as before.

## Images for both processor types (2026-12-07)

**Replaced by:** each kind on its own GitHub machine (`docs/CI-RUNNER.md`, 2026-12-29).

- The VPS has an ARM (arm64) processor; GitHub's free machines are Intel/AMD (amd64). Images are published for both (`platforms: linux/amd64,linux/arm64`), so Dockhand picks the VPS's one and the Mac can run the same images.
- arm64 is built on the Intel/AMD machine through an emulator (QEMU, installed with `tonistiigi/binfmt`) rather than on a native ARM GitHub machine: native ARM machines for private repositories aren't certain to be available on the owner's plan, and the emulator always works. Cost: slower builds (the job's time limit is now 120 minutes); layers are cached in their own cache (`sink-multi`, `sink-firewall-multi`), so code-only changes stay faster. If GitHub's ARM machines turn out to be available, moving the arm64 half there is a speed-up, parked.
- The stack check on the GitHub machine still runs the amd64 image (it is the machine's own type). The arm64 image is built on every pull request but only started on the VPS.

## The LiteLLM key goes only to addresses the owner said yes to (2026-12-08, batch E, finding 24)

**Replaced by:** "The server's LiteLLM settings count once" (2026-12-28), and the key rules for every provider ("Review A, part 1").

- Owner's choice: ask before sending the key. The key goes to the server's own address (`LITELLM_BASE_URL`) always, and to at most one other address the owner approved in Settings → Models. Approving another address replaces it.
- The check sits where every harness gets its key (`LiteLLMManager.getRuntimeConfig`), so no harness, health check or Codex/Pi config gets the key for an unapproved address. While waiting, Sink doesn't contact that address at all (status "Key not sent").
- The yes lives in `<data>/litellm-key-address.json` (mode 600), not in Settings: a settings change, an import, or an agent with only the Settings API can't approve an address. The yes names the address the page asked about; if Settings changed in between, it is refused (409).
- Export no longer writes the LiteLLM address; Import drops it from older files and says so (muted note).
- One-time migration: if Settings already holds a different address when this version first starts, that address is approved, so an existing setup keeps working. Later, if `LITELLM_BASE_URL` changes while Settings still holds the old address, Sink asks once.
- The Settings page asks right after a Save (when a new address starts waiting), not each time Settings opens; the **Send key…** button stays until then.

## Checks and images on the owner's VPS (2026-12-09)

**Replaced by:** GitHub's own machines (`docs/CI-RUNNER.md`, 2026-12-29).

- **A self-hosted GitHub Actions runner on the VPS, not GitHub's machines** (owner's choice). GitHub's machines cost money on a private repository after the free amount; own runners don't. Other options offered: build images only after a merge (still uses up the free amount, only later), or make the repository public (free GitHub machines, but only after the go-public cleanup). Going public switches back.
- **Registered to the Sink repository only**, as its own Linux user (`github-runner`) in the `docker` group. The `docker` group can control the whole VPS, so this is safe only while nobody but the owner and the owner's agents can put code into the repository. Every job also refuses pull requests from forks (job-level `if:`, checked by `deploy-files.test.ts`).
- **ARM only, no Intel/AMD image** (owner's choice). Every machine that runs Sink today is ARM; the Intel/AMD image existed because GitHub's machine was Intel/AMD.
- **One image job: build, check the stack, then publish from the same builder.** Before, a second job rebuilt both processors for publishing. Now the published image is the checked one, and the publish step reuses the cached layers.
- **Build cache in the runner's own builder** (`setup-buildx-action` with `name: sink-builder`, `keep-state: true`) instead of GitHub's cache (`type=gha`): the layers are already on the VPS, no upload or download. Layers unused for a week are dropped after each run (`buildx prune --filter until=168h`). On GitHub's machines (after going public) this builder starts empty every time; add `type=gha` back then if builds feel slow.
- **The check stack is apart from the live Sink**: its own project name, network (`.github/ci/compose.check.yaml`) and 127.0.0.1 ports; it only removes what it made. The old `docker system prune -af` (GitHub's throwaway machine) is gone: on the VPS it would delete the live Sink's images.
- **Checks run straight on the VPS**, not in a container: the unit tests must not run as root (2 known root-only failures), and a container job runs as root unless it matches the runner's user. The VPS gets the tools the tests use (`git`, `ps`, `python3`; `docs/CI-RUNNER.md` step 3; the ARM test run had no `lsof` and needed none). `setup-node` installs Node 24 for the runner.

### Intel/AMD back, on a second own runner (2026-12-18)

- **Intel/AMD (x64) is built and tested again, on the owner's own x64 runner** (a small home server; going-public step 13). Not on GitHub's machines: they still cost money while the repository is private. This replaces "ARM only" above.
- **Each processor builds its own half natively**, no emulator: the same image job runs once per processor (a matrix), and each checks its own stack. On a merge, each pushes only a build tag (`build-<commit>-arm64`, `build-<commit>-amd64`); a last job, after both passed, joins them under `latest` and `sha-<commit>` (`docker buildx imagetools create`). So `latest` never points to a half that failed its check. Chosen over pushing by digest and handing the digests between jobs as files: tags need no extra actions and can be looked at in the registry. Cost: two build tags per merge stay in the registry (parked: clean up old ones).
- **The join job runs only for master** (`if:` excludes every pull request), so it is fork-safe without the fork rule; `deploy-files.test.ts` accepts either rule and fails for any job on an own runner with neither, or for `pull_request_target`.
- **The rule in the workflow is not enough once the repository is public**: a fork's pull request runs the workflow files of that pull request, so a stranger could delete the rule. Before going public: switch to GitHub's machines (already the plan) and set Settings → Actions → General → "Require approval for all external contributors" (`docs/CI-RUNNER.md`, "Safety").

## LiteLLM with one model machine off (2026-12-09)

**Replaced by:** "Step 10c" and "Step 11: Model machines from the providers" (2026-12-15).

- **"Is LiteLLM there?" and "which models does it have?" are two questions.** The first uses LiteLLM's health address (`/health/liveliness`, 5 s), which asks no model machine. Only it can make Sink say LiteLLM is unreachable. The second (`/v1/models` and `/model/info`, 20 s) can be slow when a machine is off, because LiteLLM asks each machine behind a wildcard entry before it answers. A slow or failed list is not an outage.
- **Any HTTP answer from the health address means "up"**, not only 200: an OpenAI-style server that isn't LiteLLM answers 404 there, and it is still reachable. Only no answer at all (refused, timed out) means down.
- **The last good list is kept and saved** (`<data>/litellm-models.json`, with its address and time) rather than showing no models. A restart starts from it. It is replaced by the next list that works, and never used for another address. Shown with its time so an old list is never mistaken for a fresh one.
- **No change asked of the LiteLLM config.** `check_provider_endpoint` is what lists the real models behind `mac/*` and `pc/*`; LiteLLM documents no setting to shorten its wait per machine.
- **20 seconds for the list** is longer than the ~6 s seen with one machine off, with room for both machines slow, and short enough that Refresh in Settings doesn't seem stuck.
- **The machines come from LiteLLM's own config** (`/model/info`: each model name and its `api_base`), grouped by scheme, host and port, so `pc/*` and `pc-oai/*` (same machine, one with `/v1`) are one machine. Not from Sink's built-in Mac/PC names, which the go-public cleanup is to remove. Settings → Inference only gives the name, so a machine shows even when nothing is set up there. (The plan said "matched via Inference servers"; this needs no setup and still uses their names.)
- **A machine is "on" when LiteLLM just listed models from it, or when it gives Sink any answer within 4 seconds.** LiteLLM lists a wildcard's models only after reaching the machine, so a listed model proves the machine is on even if Sink itself can't reach it. Sink asks directly only for the rest.
- **Models of a machine that is off stay in the lists, marked**, rather than disappearing: picking one shows what's wrong, and it works again as soon as the machine is back. They are not disabled.
- **(Second fix after the owner's real test) LiteLLM's list is no proof that a machine is on.** The owner's LiteLLM kept listing the PC's models, instantly, for minutes after the PC was off. Only Sink's own direct check decides. The earlier reason for trusting the list (a machine Sink can't reach but LiteLLM can) is not the owner's setup and would show a machine that is off as on, which is worse than the other way round.
- **The minute check is quiet**: it tells the screen and re-checks the harnesses only when what Settings shows changed, skips a turn while a check is still running, and writes a repeated error to the log only once.
- **(Fix after the owner's real test) A machine is a computer (host), and Sink remembers it.** The real LiteLLM leaves a machine out of `/model/info` while it can't reach it, so "what LiteLLM says now" can't show an offline machine. Sink keeps every model name's address it has seen, forgets one only when its machine answers and LiteLLM no longer lists it, and adds the servers from Settings → Inference, so a machine is shown even if Sink has never seen it on. Grouped by host because LiteLLM's two formats and the Inference server use different ports and paths on the same computer.

## Step 5, part 2: context sizes from the servers behind LiteLLM (2026-12-10)

**Replaced by:** dropped by the owner on 2026-12-16; `server/src/litellm-backends.ts` is gone. A size comes from the provider's own list or from the user.

- **Owner's choice:** Sink asks the servers behind LiteLLM, rather than the owner typing the numbers. It is LiteLLM-only code, kept next to Model machines, which reads the same `/model/info`.
- **This is a non-standard extra, kept for convenience** (owner, 2026-12-10). The standard way is to write each model's size in LiteLLM's own config (`model_info: max_input_tokens`), which Sink already reads through `/model/info`. The owner keeps the extra for now; it can be removed later without changing anything else (a number in LiteLLM's config still counts, after the server's). Owner's rule from now on: Sink follows industry standards, and every choice put to the owner says which option is the standard one and which is custom.
- **Only own servers in Settings → Providers are asked.** LiteLLM's config can point anywhere, including cloud services; Sink asks only a server the user added (same scheme, computer and port), with the key Sink has for it. The owner's oMLX and llama-swap servers are already there (they were the Settings → Inference servers).
- **The server's number wins over LiteLLM's.** LiteLLM's numbers come from its own config or built-in list and go stale when a model is reloaded with another size; the server knows the size it runs with. A number typed in Settings → Models still wins over both.
- **The name behind a wildcard:** LiteLLM's target name without its provider part (`openai/qwen` → `qwen`), with the route's `*` filled in from the model's name. Without a target (routes saved before this change), the part the wildcard stands for.

## Step 6, part 1: Sink knows its firewall (2026-12-10)

**Replaced by:** the internet gateway ("M4 part 3", 2026-12-22).

- **Owner's choice:** the firewall stays fixed and Sink explains (the standard way). It never opens itself when a provider is added: the user allows an address in the server's settings (`SINK_LOCAL_MODEL_SERVERS`) and redeploys, the way Docker firewalls are normally run. The custom option, a firewall that opens per provider, would let anything that can change Settings open a door into the home network.
- **Sink reads the same settings the firewall reads** (passed by the compose file), not a live test: a blocked address never answers, so the only sign would be a 5-second wait that looks the same as a machine that is off. A test checks that Sink's list of blocked ranges is the compose file's list, so the two can't drift apart.
- **Blocked providers are not asked**, so no wait; their last model list stays, as for an offline machine.

## Sink owns only what it can prove it made (GPT's second M3 re-check, four critical findings, 2026-12-20)

Single lines of this section; each says what replaced it. The rest still counts and is in `DECISIONS.md`.

- (Replaced 2026-12-20 by "In a harness folder Sink only adds files": nothing is removed or written over there any more; files are named after their content.) **Pi:** no tidy and no sweep any more. Each Pi Sink starts gets a providers file of its own, created new (never over anything) in Sink's place, and Sink removes it once that Pi has ended, and only if it still holds exactly what Sink wrote (the Workspace checks the content right before the delete). Not an environment variable: Linux allows about 128 KB per variable, which a provider with about a thousand models would pass, and Pi would then fail to start (GPT's plan review). A Sink that crashes leaves its small file behind; that is accepted, since removing files later would need a guess.
- (Replaced 2026-12-20 by "Sink's generated files in its own folder; Pi's rules file decides": Sink no longer changes Pi's permissions file.) The one file of the owner's that Sink still changes is Pi's permissions file (the Ask/Deny switch, below), with a save that only replaces the exact text Sink read.

## Sink never writes into a file the owner edits (review M3 re-check, critical finding, 2026-12-19)

Single lines of this section; each says what replaced it. The rest still counts and is in `DECISIONS.md`.

- (Replaced 2026-12-20, see above: one file per Pi, removed when it ends.) Sink's providers file is named by what it holds, so each Pi reads exactly the providers it was started with, even when the settings change while it starts. Files are never removed while Sink runs (a Pi may read its file again when it reloads); files from an earlier run are removed at the first start of Pi.
- (Replaced 2026-12-20, see above: no tidy any more.) The tidy of Sink's old entries is the one write left, and runs once: it removes only an entry that is exactly what Sink wrote (checked against every version in git), keeps a copy of the file first, and marks itself done in Sink's own folder. For any fix that removes something, the question is: can Sink ever remove something it didn't write?
- (Replaced 2026-12-20: Sink no longer changes the file; Pi's rules file decides.) Left as it is: Sink still sets only the Ask/Deny switch (`defaultMode`) in Pi's permissions file, keeping every other line. `@pi-kit/permissions` reads nothing else (no flag, no environment variable), and that switch is what the chat's Ask/Deny control means.

## One word on a chat's limit (GPT's second M3 re-check, 2026-12-20)

**Replaced by:** "A limit holds only the chat it refused" (2026-12-20).

(Replaced 2026-12-20 by "Limits per sign-in, each holding only what it covers": one word per chat let one model's news clear another's refusal and kept an old login's refusal.)

- **Each chat keeps one saved word on its limit**, the newest one it heard: refused or not, when it resets, which limit, and for which model family. The server's queue, the Composer, the phone (same Composer) and a restart all read that one word (`shared/src/queue-wait.ts`). Before, the program's news and the turn's news were two sources, and the screen worked the wait out from the last turn, so a "requests go through" between turns could leave the Composer saying Queue while the server had already sent the queue (GPT's finding).
- **Newest wins by when Sink heard it**, not by which kind of news it was. An older word never replaces a newer one, so a turn that is still finishing can't bring back a refusal that later news cleared, and two chats never change each other's word.
- **Per chat, not per account.** One chat's refusal doesn't hold another chat's queue: Claude Code tells each chat when it tries. A shared per-account word would hold chats whose model the limit doesn't cover.
- **A limit says which requests it covers.** Claude's weekly Opus and Sonnet limits hold only a chat on that model family; the others hold every model. A chat whose model names another family (Sonnet, Haiku) is not held; one whose family can't be told ("default") stays held, so Sink never sends into a refusal over and over. "Requests go through" clears only what the chat's model is under.
- **A refusal said after its own reset time** holds until the next word, for the same reason: that time says nothing about when it ends.
- **A finished turn is a "fine".** Pi and Codex never say "requests go through"; a turn that finished normally proves requests go through, so it clears an old refusal. A refusal with no reset time holds the queue until news says otherwise (sending would only be refused again); Steer still sends now.
- **Old chats:** at the first start, a chat without a word takes one from its last turn (refused with its reset, or fine). Nothing else is read from old files.

## Limits per sign-in, each holding only what it covers (GPT's third M3 re-check, owner's rules, 2026-12-20)

**Replaced by:** "A limit holds only the chat it refused" (2026-12-20).

- **Two kinds of limit, kept apart** (`server/src/limit-holds.ts`, saved in `limit-holds.json` in Sink's data folder). A **subscription limit** is one the harness itself names as its plan's (Claude Code's 5-hour, weekly, weekly Opus or weekly Sonnet): it holds every chat of that harness whose model goes to the sign-in, on the same account, and only the model family it names. **Anything else** (a provider's "too many requests", a refusal with no named plan limit, a chat on the harness's default model) holds **only that chat, on that model**. Owner's rules: a limit holds only the requests it really covers; one provider never holds another; nothing is taken as account-wide unless the harness says so.
- **Per account.** A refusal belongs to the account (Usage generation) the turn began on. A turn begun before Log in that is refused afterwards holds nothing; Log in to another account ends the old account's refusals. (GPT high 3.)
- **News names what it clears.** "Requests go through" for the weekly Sonnet limit ends only the Sonnet limit; a Sonnet reply that went through ends only what covers Sonnet. A weekly Opus refusal stays until Opus news. (GPT high 2.)
- **The chat's model now decides.** Switching a held chat to a model the limit doesn't cover frees it, and a waiting queue goes at once; switching back holds it again. (GPT high 1.)
- **One rule, three answers**, worked out on the server whenever anything in it changes (news, a finished turn, a model switch, Log in, a timer, a restart) and saved on the chat (`Session.limitHold`), which the queue, the Composer and the phone follow: **free**; **wait for news** (no time, or a time at or before Sink heard it); **wait until a time ahead**. A time is never given once it has passed, so no timer ever runs at 0 ms (GPT medium 1; my earlier fix caused that busy loop).
- **Order by a counter**, not the clock: news heard later wins, and the same refusal said again later is kept as the newer news.
- **Claude Code refusing after its own reset time** still refuses: it is kept as "wait for news" (before, it was dropped and the queue sent into the refusal).
- **A chat whose family can't be told** ("default") is not held by a weekly Opus or Sonnet limit (no guessing); if it is refused itself, its own refusal holds it, so Sink never sends into a refusal over and over.
- **Not built:** sharing a provider's refusal between chats (each chat finds out itself), and Codex's own plan refusal as a subscription limit (Codex doesn't name it yet, so it holds only the chat).
- **Queue sent once:** the next queued message is never sent twice when two things free the chat at the same moment (found while building this).

## Claude's limits: newest news wins, queues wait from saved turns, limits per account (GPT's review, 2026-12-19)

Single lines of this section; each says what replaced it. The rest still counts and is in `DECISIONS.md`.

- (Replaced 2026-12-20 by "One word on a chat's limit": each chat now saves its newest word.) **Queue waits are worked out, not saved.** The last turn (refused, reset time) and the queue are already saved; one rule (`shared/src/queue-wait.ts`) gives the time for the server and the Composer. Saving a separate "resume at" would be a second truth that can disagree with them. Timers wait at most an hour and then look at the clock again (a timer can't wait a month, and a computer that slept is caught up).
