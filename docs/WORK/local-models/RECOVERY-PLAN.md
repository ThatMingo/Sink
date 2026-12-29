# Local models: recovery plan (Stage 3)

Written 21 December 2026 by Claude, from Stage 1 and Stage 2 in [`Sink local models - On purpose or real blocker.md`](Sink%20local%20models%20-%20On%20purpose%20or%20real%20blocker.md). **Approved by the owner on 21 December 2026 (all 10 pull requests). Building in the order below.**

## The owner's goal and choices this plan follows

- **"I just want it to do high when I set high and low when I set low."** The level the owner picks is the level shown, sent and used. Defaults are minor. (21 December)
- **The owner says per model whether it thinks, which levels it takes and whether it reads images, in Settings → Models**, next to the context size, output limit and compaction point already there. (Decision card, 21 December.) Sink reads no brand-specific server pages for this.
- **Sink routes requests and does not change their content** (`AGENTS.md`). Everything below only tells a harness what a model can do; the harness builds the request.
- Keep M3 (the gateway) and Providers. The gateway needs no change (Stage 2).

## What changes for the owner

- **Claude Code:** the thinking slider is back for local models, with the levels Claude Code itself reports (Low to Max), from the first message on. No setting needed.
- **Settings → Models:** each model row gets three more settings: **Thinks** (on or off), **Levels** (which of Off, Low, Medium, High, XHigh, Max it takes) and **Sees images** (on or off). Left as they are, a model behaves exactly as today. Export and Import carry them.
- **Pi, Codex and dsh:** a model with Thinks on shows its slider with the ticked levels, and the chosen level is sent. A model with Sees images on gets pictures.
- **Off means off:** where Off is ticked, choosing it sends an explicit "off", so the model doesn't think anyway (#20).
- **Image warning back (#4):** a model with Sees images *off*, ticked by the owner, refuses a picture before sending and says why. A model nobody ticked is never blocked.

## The pull requests, in order

Each is one small pull request with its own tests, and `SINK-STATUS.md` and `DECISIONS.md` updated. After each, the matching Stage 1 live check is repeated through the relay before the next one starts.

| # | What | Fixes | Tests (written first, failing on today's code) |
|---|---|---|---|
| 1 | **Claude Code keeps its own reported levels for local models.** When a Claude Code chat on a Provider model reports its models, Sink keeps the *levels* it gives for that model (not the names: review B, finding 13 stays) and the picker shows them. Before any report the slider is grayed out with the reason, as `CHAT.md` already says. Every turn sends the level shown, so no level carries over from another model. | #7 (Claude Code), #19, #15 in part | Report with levels → picker offers them; choose Low → the turn sends low; switch models → the new model's shown level is sent, never the old one; restart keeps the choice. Fake harness plus the real Claude Code check through a stand-in gateway, as in earlier phases. |
| 2 | **Settings → Models: Thinks, Levels, Sees images**, saved per provider and model like the sizes, in Export and Import, shown on the phone's list unchanged (phone screen is Codex's part). | base for 3–6 | Saved and read back; reset; Export/Import round trip; an untouched model has no claim (Thinks unknown, Sees images unknown). Browser test of the row. |
| 3 | **Pi** gets `reasoning: true` and a `thinkingLevelMap` from the ticked levels (Pi's own documented fields), and `input: ["text", "image"]` when Sees images is on. Off is sent explicitly when ticked. | #7 (Pi), #8, #20, #11 for Pi | Generated provider file per case; a real Pi 1.10 run against a stand-in shows the levels offered and the value sent for Off, Low, High, and an image counted. |
| 4 | **Codex** gets the ticked levels in its model list (`supported_reasoning_levels`) and image input from Sees images. | #7 (Codex), #11 for Codex | Generated list per case; real Codex 0.179 `model/list` and a turn against a stand-in send Low and High. |
| 5 | **dsh** gets the same facts as Pi in its settings (it uses Pi's library). First step: confirm dsh's field names in its own docs or code; if dsh reads them differently, this PR says so and stops for the owner. | #25 | Generated settings; a real dsh run against a stand-in: levels offered, image sent. |
| 6 | **Image warning back**, only for a model the owner marked "Sees images: off". | #4 | Refused before sending with the reason; unmarked model never refused; the other harnesses unchanged. |
| 7 | **Tests that protect this** for every harness: a model that thinks and sees images keeps those through Settings → Models, the generated files and the picker. Replaces the positive checks removed in #180. | #5 | These are the tests. |

**Size:** medium. Seven small pull requests; 1 can start alone, 3 to 6 need 2. None touches the gateway, the workspace service, or any harness's own files (Sink's generated files only, as `AGENTS.md` requires).

## Other confirmed losses, smaller, after the above

These were lost with no record that anyone chose them, and nothing technical forced them (Stage 1). Each is one small pull request. The owner can approve them with the plan or later.

| # | What | Loss |
|---|---|---|
| 8 | A model list that is slow (up to 20 seconds) still arrives, without holding back other providers. | #1 |
| 9 | A provider that answers but whose model list fails keeps its last list, marked as old, instead of showing zero models. Empty lists, refused keys and changed keys keep today's rules. | #2 |
| 10 | The non-chat filter covers the 12 kinds the old one did (OCR, search, files, batch, vector stores, video generation added). Unknown kinds stay visible. | #3 |

## Not in this plan, and why

- **#13, #22** (sizes through LiteLLM, old LiteLLM numbers): the owner was told and chose. The standard way is to put `max_input_tokens` in LiteLLM's own config, or type the sizes in Settings → Models.
- **#14** (built-in PC compaction point): removed by the go-public plan; typed points work.
- **#21** (separate experimental features switch) and **#26** (Server Stats compacting sign through LiteLLM): the builder recorded them; no standard source exists for #26. Bring back only if the owner asks.
- **#9, #10, #12, #23, #24:** no loss found.
- **#16** (large first message to Claude Code): a real bug, but not a local-model feature. It needs its own fix and is listed separately in the investigation.
- **#17, #18, #27:** small or not yet compared with standalone. Checked again after pull request 1.

## Risks

- **A ticked level the server doesn't take.** Sink sends what the owner ticked; a server that rejects it shows its own error in the chat (as today for any error). Nothing is guessed.
- **Claude Code's reported levels are Claude Code's, not the server's.** Claude Code offers Low to Max for any custom model. Whether the Qwen server treats them differently is the server's business, as the owner's priority asks only that the chosen level is sent.
- **Pi's Off.** Pi documents `thinkingLevelMap`; the exact value that makes each server stop thinking is checked live in pull request 3 before it merges.

## After the plan is done

Repeat the three live check rounds (parts 1–3) on the same Mac setup. The plan is done when every row in this file's "Fixes" column passes there.
