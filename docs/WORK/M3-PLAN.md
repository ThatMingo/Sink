# M3 plan: the model gateway (draft for the owner's OK)

Status: written 2026-12-18, **updated 2026-12-19**. Words follow `docs/NEW DOCS/TERMS.md`.

**Update 2026-12-19 (owner):** the owner has no API keys, only subscriptions (Claude, ChatGPT, Gemini). So "GPT behind a Claude Code role" (which needs an OpenAI API key) is **dropped**, and with it every translation step below. The real goal is spreading one project's work across subscriptions: any agent can be the boss and ask any other agent, each on its own login. That is its own plan, [`ASK-ANY-AGENT-PLAN.md`](ASK-ANY-AGENT-PLAN.md), accepted in principle and built **after** the Stop fix (#255) and the M4 safety wall. The gateway and the one role list stay (pass-through only, for local Qwen and other own servers).

**Built so far (branches pushed, no pull requests yet, paused):** `claude/project-thread-yu9t6c` (M3a, the gateway on its own), `claude/project-thread-yu9t6c-claude-roles` (M3c–e, Claude Code through the gateway and the one role list), `claude/project-thread-yu9t6c-harnesses` (M3b, Pi, dsh, Codex and added harnesses through the gateway: work in progress, a few old tests still to update).

The full architecture plan (`SINK-ARCHITECTURE.md`, in this folder since 2026-12-22) couldn't be read when this plan was written, so it is built from `SINK-STATUS.md`, `docs/NEW DOCS/` (mainly `PROVIDERS.md` and `HARNESSES.md`), `docs/WORK/REVIEW-M2.md`, the current code, and the owner's requirements below. Where it disagrees with `SINK-ARCHITECTURE.md`, that file wins and this plan gets fixed.

## In plain words

Today every harness (Claude Code, Codex, Pi, dsh, added harnesses) gets the real keys of the providers it uses, and talks to the providers itself. Any agent can read those keys (`PROVIDERS.md`, "Keys and sign-ins"; GPT's M2 review, "Real provider keys still reach harness programs").

After M3, every harness talks to **one small door inside Sink** (the model gateway). The harness only gets a pass for that door, made for its session. The door looks at which model the harness asks for, adds the real key, and passes the request on to the right provider. Keys never leave Sink's private folder.

Because the door decides where each request goes, Claude Code's three model roles (Opus, Sonnet, Haiku) can each point at any Anthropic-format model: Opus to the Claude subscription, Haiku to a local Qwen. Claude Code itself doesn't change and doesn't know.

## The owner's fixed requirements

1. **One Claude Code role list.** Each role (Opus, Sonnet, Haiku, and the helper model) picks any model from any provider in one dropdown, for example Opus = Claude, Haiku = Qwen on an own server (GPT as a role was dropped 2026-12-19: no API key). (This replaces today's rule "each role lists only models from the provider of the session's main model", `PROVIDERS.md` "Harnesses and providers", and today's roles saved per provider.)
2. **Claude Code's subscription login and its normal functions keep working.** The harness is not modified: Sink only sets its documented settings (environment), as today.
3. **Keys stay in Core**, out of the harnesses and out of the Workspace.
4. **Fewer clicks, not more.** Nothing new to set up for things that work today.

Facts from the owner: their own model servers speak both the Anthropic and the OpenAI format. So no Claude Code role needs a translation between formats.

## Translation between formats: dropped (2026-12-19)

The first draft recommended that the gateway translate Claude Code's Anthropic format into OpenAI's, so a Claude Code role could run on GPT. That needs an OpenAI API key, which the owner doesn't have and doesn't want: their accounts are subscriptions. GPT (and Gemini) are reached instead by **asking that agent itself**, on its own login ([`ASK-ANY-AGENT-PLAN.md`](ASK-ANY-AGENT-PLAN.md)). The gateway only passes requests on: the owner's own servers speak both the Anthropic and the OpenAI format, so no role needs translation. Someone who does have an OpenAI key can still put LiteLLM in front (an own server in Settings → Providers that speaks Anthropic).

## How it works (for builders)

### The gateway

- A separate listener in Core (not Sink's main web port), so the Workspace can be allowed to reach exactly this port and nothing else of Sink (M4's network wall). Until M4, the Workspace runs on the same machine and the gateway listens on 127.0.0.1 only, like the workspace service.
- Three faces, each the provider format's standard paths, passed through unchanged when the target speaks the same format:
  - Anthropic: `/anthropic/v1/messages`, `/v1/messages/count_tokens`, `/v1/models`.
  - OpenAI-compatible: `/openai/v1/chat/completions`, `/responses`, `/models`.
  - Google: `/google/v1beta/...`.
- **Session passes.** Core makes a random pass for each harness session (or harness program) when it starts it, keeps it only in memory, and drops it when the program ends. A pass says which session it belongs to, so the gateway knows that session's route list. A pass that leaks gives model access through Sink only while the session runs, never the real key.
- **Routes.** Each session has a small list: "model name the harness asks for → provider + real model name". Sink writes it when it starts the harness, from the session's chosen model and, for Claude Code, the role list. Unknown names are refused with a plain error, except the own-sign-in case below.
- **Keys.** The gateway removes whatever key the harness sent and adds the provider's real key, with the same rules as today: only to that provider's own address (scheme, computer, port), never along a redirect.
- **Streaming as it comes.** No waiting for the whole answer; Claude Code stops a stream that stays silent too long, so bytes (including pings) must pass at once. No overall time limit on a running answer; a time limit only on "no answer at all".
- **Headers.** Pass `anthropic-version`, `anthropic-beta` and all `anthropic-*` / `x-claude-code-*` headers and body fields through unchanged to Anthropic-format targets (Claude Code's gateway guide says not to filter them: new features arrive as new values).
- **Errors** come back word for word, keys removed, so the Chat can name the provider and show its message (`PROVIDERS.md`).
- **Free extras** (not new features, just data the gateway sees): tokens used per session and provider (for the Usage Panel), and Claude Code's `x-claude-code-compaction` header, which could close the parked item "Server Stats doesn't name a chat that compacts through LiteLLM". Each only if the owner wants it, later.

### Claude Code with its subscription (requirement 2)

Checked against Claude Code's own gateway guide (code.claude.com, "LLM gateway protocol"): when Claude Code is logged in with a Claude subscription and no gateway key is set, it sends its login token in the `Authorization` header to whatever `ANTHROPIC_BASE_URL` says, and a gateway that passes that header and `anthropic-beta` through unchanged works. Sign-in and token refresh never go through the gateway; they go straight to Anthropic. Tailscale's Aperture works the same way.

So for Claude Code:

- `ANTHROPIC_BASE_URL` = the gateway's Anthropic face.
- The session pass goes in a header of Sink's own (`ANTHROPIC_CUSTOM_HEADERS`, for example `x-sink-pass: …`), **not** in `ANTHROPIC_API_KEY` / `ANTHROPIC_AUTH_TOKEN`: setting either would make Claude Code drop its subscription login.
- Only when the session's account has no login (the **Local models** account) does Sink also set `ANTHROPIC_AUTH_TOKEN` to the pass, because Claude Code won't start without some credential.
- `ANTHROPIC_DEFAULT_OPUS_MODEL`, `…_SONNET_MODEL`, `…_HAIKU_MODEL`, `CLAUDE_CODE_SUBAGENT_MODEL` are set from the role list, as today.
- A role set to **Claude Code's own choice (own sign-in)** gets no setting, so Claude Code uses its normal model for that role. When the gateway gets a model name that isn't in the session's routes and the request carries Claude Code's own login, it passes the request on to Anthropic unchanged, login header included. A request with a login is never sent to any other provider, and the login token is never stored or logged.
- A role set to another provider's model: the gateway takes the login header off and adds that provider's key.

Things to check on the real account (can't be tested here): `/login`, `/model` switching, subagents, compaction, `/context` (token count), plan mode, and that the usage limits shown by Claude Code still read right.

### The role list (requirement 1)

- **One list for Claude Code**, in Settings → Models (where the roles already live): Opus, Sonnet, Haiku, Helper. Each is one dropdown with every Anthropic-format model of every provider, grouped by provider, plus **Claude Code's own choice** at the top.
- Default for every role: **Claude Code's own choice**. Nothing changes for a session until the owner picks something.
- The session's main model stays what the model picker shows; the roles are what Claude Code switches to by itself (subagents, `/model opus`, background tasks).
- The list counts for every Claude Code session and every Claude Code account. (Question for the owner below.)
- Today's roles saved per provider move into the one list once: Sink takes the roles of the provider most sessions use (the owner's LiteLLM), and keeps the old ones in the settings file so an older image still works.
- **Limits per role.** Claude Code takes one context size and output limit per program, not per role. Sink keeps today's rule (the main model's numbers). A role whose model has a smaller context gets a clear error from its provider when a request is too big. Sink can also set Claude Code's per-model capability settings (`ANTHROPIC_DEFAULT_*_MODEL_SUPPORTED_CAPABILITIES`) so Claude Code doesn't ask a non-Claude role model for Claude-only features.
- **Local models setting** (`PROVIDERS.md`, "Model limits") stays per provider; when roles mix a cloud Claude with local models, the local-model settings follow the main model, as today.

### The other harnesses

Same door, no translation: each harness already speaks a format its providers speak.

- **Pi and dsh**: their model settings file in Sink's harness folder gets the gateway's address and the session pass instead of the provider's address and key.
- **Codex**: providers through the gateway's OpenAI face (Responses API passed through). Codex's own ChatGPT sign-in is not touched; it never goes through the gateway.
- **Added (ACP) harnesses**: `OPENAI_BASE_URL` / `ANTHROPIC_BASE_URL` point at the gateway, the key variables hold the pass.
- **Git's Write message** is Core's own call: it can use the provider directly (it never leaves Core).

### What changes in the spec (with the owner's OK)

- `PROVIDERS.md`, "Harnesses and providers": roles pick from any provider; "one provider per session" now counts the session's main model only.
- `PROVIDERS.md`, "Keys and sign-ins": "A harness gets the keys of the providers it uses … any agent can read those keys" becomes "A harness never gets a provider's key; it gets a pass for Sink's model gateway that works only while its session runs."
- `HARNESSES.md`, "Harness sign-in": stays true (harness logins are still kept by the harness, and agents can still read them; M3 doesn't change that).
- `SINK-WEB.md` and `docs/DEPLOY.md`: the "use a limited key" advice can relax; the firewall note gets the gateway port.
- `TERMS.md`: add "model gateway" if the owner wants the word on screen (it probably never shows; Settings only show providers and roles).

## Steps (each its own small pull request, each leaves everything working)

Before each step: read "Parked for later" for items touching the same code (owner's rule, 2026-12-09).

1. **M3a, the gateway on its own.** Listener, session passes, routes, key swap, the three faces passed through with streaming, header and redirect rules, plain errors. Not used by any harness yet. Tests with stand-in providers: streaming passes at once, keys only to their own address, unknown pass refused, ended session refused, login header never sent to another provider, a redirect never followed.
2. **M3b, Pi, dsh, Codex and added harnesses through the gateway.** Their settings and environment get the gateway and the pass; no real key goes to them any more. New fence test: no provider key appears in any environment or settings file Sink writes for a harness. Browser tests per harness on the fake server.
3. **M3c, Claude Code through the gateway, same behaviour as today** (one provider per session, today's per-provider roles). LiteLLM's server key stops reaching Claude Code too.
4. **M3d, the one role list.** Settings → Models dropdowns across providers, Claude Code's own choice, the one-time move of today's roles, spec changes above. Routes per role in the gateway.
5. **M3e, roles next to the subscription.** Claude Code logged in, routes for roles to other providers, own-sign-in pass-through to Anthropic. Tested here with a stand-in "Anthropic"; the owner tests with the real subscription.
6. ~~M3f, translation~~: dropped (2026-12-19, see above).
7. **M3g, close.** Remove the old "key goes to the harness" code paths and today's per-provider roles (after the owner's OK that an older image no longer needs them), docs, then the GPT checkpoint review of M3 (`docs/history/2026-12.md`, "Outside review checkpoints").

Parked items that fit: "Server Stats doesn't name a chat that compacts through LiteLLM" (step 1, the gateway sees compaction); the Usage Panel (`OPEN-QUESTIONS.md`), if the owner wants per-session token counts from the gateway; going-public step 10 (remove the old LiteLLM-only path) overlaps step 7.

## Questions for the owner

1. ~~Translate in the gateway, or GPT through LiteLLM?~~ Neither: translation dropped (2026-12-19); GPT and Gemini are asked as agents on their own logins.
2. **One role list for every Claude Code account, or one per account?** Built as one for all (fewest clicks; matches "ONE mapping"). The owner can still say otherwise.
3. **Which old roles move into the one list?** Built as: LiteLLM's (the provider the owner uses most), else the first provider with roles; the owner checks each role once after the move.
4. ~~Google format translation for Claude Code roles?~~ Dropped with translation.

## What this plan did not check

- `SINK-ARCHITECTURE.md` (not readable when this was written; in this folder since 2026-12-22). If it puts the gateway somewhere else or says more about M3, it wins.
- A real Claude subscription through a gateway: based on Claude Code's own gateway guide and Tailscale's guide, not tried. Step 5 tests it on the owner's account.
- Anthropic's terms for the subscription: the gateway passes Claude Code's own requests on unchanged, which Claude Code's guide documents; the owner may still want to read the subscription terms.
