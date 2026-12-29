# Local model recovery · Second recheck of PR 305

## Summary

The slow restart no longer erased Low or High. A temporary failure after an empty page also left the saved list intact. Two sends still used the wrong level. Real Pi sent Off after a round trip through a model without levels. A queued message used High on a model offering only Medium. An interrupted refusal also brought back old models.

**Not safe to merge pull request 305 because the level shown can still differ from the request and a refused key can leave old models available in the picker.**

## Five verdicts

- **A · Partly fixed.** All 15 desktop Claude Code checks passed. On the phone, Low and High both survived a real restart for Claude Code, Codex and Pi. I sent before the model appeared and checked the browser request, saved chat and recorded turn. All six choices survived the list arriving. The failures below involve switching models.
- **B · Fixed.** Even after an empty page or one listing only an embedding model, a temporary failure kept both saved chat models after reopening the list offline. A successful replacement removed old names. See `server/src/provider-models.ts:347–384`.
- **C · Partly fixed.** Complete 401 and 403 replies ended the saved list on either page. Page one still appeared in the current check after a later refusal and disappeared offline. A complete 404 or unreadable reply on page two kept only the new first page. Neither brought back a model missing from that page. An interrupted reply can bring back old names, as shown below. A temporary failure can also show older names marked as kept, by design.
- **D · Partly fixed.** The original `text-to-image` example disappeared. Video chat, audio chat, chat with images and image-text-to-text stayed visible. One real name for embeddings still gets through. The new filter also hides text translation.
- **E · Fixed.** [Providers, line 93](../../NEW%20DOCS/PROVIDERS.md#L93) now explicitly says Off disables thinking and excludes it from automatic choices for unfamiliar names. This matches Pi 1.8.0’s `dist/api/google-generative-ai.js:245–266`.

## Findings

### High · Older than the recovery · Pi sends Off after switching back

Use one running Pi chat. Give the first model Off, Low, Medium and High. Set Thinks to No for the second model. Pick Low on the first, send, switch to the second, send, switch back and send without touching the level. Repeat with High.

With Sink’s Pi connector and real Pi 1.8.0, the local receiver got Low, no level, then **none** (Off). The second run gave High, no level, then **none**. On the last send Sink still had Low or High, while Pi reported Off.

Switching changes Pi’s actual level. Sink remembers only the new model and skips setting the level when it matches what Sink remembers. See `server/src/connectors/pi/connector.ts:875–887,918,1059–1070` and `server/src/connectors/pi/rpc.ts:94`. The comparison predates the recovery. Preserving the saved choice now exposes the mismatch even after sending on the model without levels.

### High · Older than the recovery · A queued send ignores the model’s default

1. In fake Sink give one model Low and High, and a second model only Medium. Start a chat on High. While the first reply runs, change the chat to the second model.
2. Queue a message with Medium and allow the reply to finish. Leave the model unchanged. Read the second turn and the saved chat.
3. For both Codex and Pi, the second turn named the second model but recorded High. The chat still held High. An ordinary send on the same model saved and used Medium. A separate test with the session manager recorded High reaching all three stand-in harnesses.

The browser includes Medium. The queue keeps only the message and attachments. At send time the server checks for a model with no levels, but accepts High when the only choice is Medium. See `web/src/state/store.tsx:1525–1534`, `server/src/routes/sessions.ts:261–277`, `server/src/sessions/turns.ts:484–488` and `server/src/sessions/helpers.ts:210–216`. The queue already dropped the choice before this recovery.

### Medium · Left over · A refusal can be lost when its explanation is cut short

Save two models named old and older. Keep the same address and key. List only fresh on page one. On page two send 401 headers declaring 100 bytes, write six bytes and close the connection after 20 milliseconds. The current check shows fresh, old and older. Stop the provider and reopen the list service on the same folder. **Only old and older return.** A complete 401 leaves nothing offline.

I reproduced this with 403 too, with a stalled 401, and with the refusal on page one. A cut-short 404 also kept the old list. Sink had the status but lost it when reading the rest failed. It then treated the whole reply as a temporary outage. See `server/src/provider-checks.ts:302–320,573–579,656–661` and `server/src/provider-models.ts:350–380`. This proves stale choices only. It does not show that the key could run a model.

### Medium · Left over · An embedding kind still appears

[Pinecone’s model list](https://docs.pinecone.io/reference/api/2026-10/inference/list-available-models) calls an embedding model **embed**. Return one entry with an id and type `embed` in a local OpenAI-compatible model list. Sink offers it. Change only the type to `embedding` and it disappears. The older filter at `ced6dff` recognized embed. The replacement at `7acfc88` lost it. See `server/src/provider-checks.ts:485–488,517,541` and `docs/NEW DOCS/PROVIDERS.md:68`. I replayed the kind in Sink’s supported list format.

### Medium · New · Text translation is hidden as speech transcription

Return an entry with type `translation` in the same list. It disappears on this revision. Use `text-generation` instead and it appears. The previous filter at `7acfc88` allowed translation. At `server/src/provider-checks.ts:513–515` the word audio is optional, so the rule also removes ordinary text translation. That falls outside the 12 kinds in `docs/NEW DOCS/PROVIDERS.md:68`. [Qwen-MT](https://qwenlm.github.io/blog/qwen-mt/) is an example of translation through chat completions. The local replay proves the filter’s behavior, not a specific live listing.

## What I tested

- Reviewed `7acfc88...5e0b524` in a temporary clone. Install, build, typecheck, lint, formatting check and tests passed. **1,248 passed, 77 skipped, zero failed.** Neither root-only failure occurred. Formatting and a second formatting check passed. The install changed only the temporary lockfile, excluded from the commit.
- Fresh fake Sink, Chrome desktop and phone screenshots, real process restarts on the same data, 15 and 18 second delays. Phone runs paired iPhone SE with Pi, iPhone 15 with Codex and iPhone 15 Pro Max with Claude Code, light for Low and dark for High. Also checked new chats, direct and queued sends, switching away and back and the Medium-only default.
- Ran 88 local list cases across the first page and a later page after a new chat model, an empty page or an embedding. Covered valid, empty, missing and malformed lists, 204, redirect, 400, 401, 403, 404, 408, 425, 429, 500, 503, lost connections, stalled and interrupted replies. Reopened saved data with connections dropped. Repeated the interrupted 401 with the server stopped.
- Used a temporary home and a local receiver for real Pi. I connected Sink’s model and level controls to Pi’s running command interface and checked the outgoing requests separately from Sink’s records.

## Unproven

I did not run real Claude Code or Codex, a complete live Sink-to-Pi session, physical phones, cloud accounts, the owner’s servers, Docker or the VPS. The queue test proves what Sink handed off, not how each real harness would handle an unsupported level. I did not verify a live chat provider publishing exactly `type: translation`, or a native Pinecone connection. I found no confirmed loss of a general chat model in a live list. I checked the corrected Pi sentence against the installed library and the previous receiver evidence without repeating the Google-format run.
