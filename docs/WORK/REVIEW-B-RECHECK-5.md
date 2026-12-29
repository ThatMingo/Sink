| Finding | Fixed | Why |
|---|---|---|
| 40 | Partly | Known sign-in codes are hidden, but a clearly labelled access token containing slashes reached the card. |
| 41 | Yes | Cancel warned after 20 seconds, blocked Log in until exit and then cleared the warning. |
| 42 | Yes | Blank and unfamiliar Codex account types no longer confirm Log out. |
| 43 | Partly | The newest key check wins, but returning from an address awaiting approval can reuse a discarded check. |
| 44 | Partly | Removed names disappear in the supplied tests, but Codex can add them back and both harnesses can offer a model that stopped supporting chat. |
| 45 | Yes | A replacement refresh carries the update request until Sink accepts a card that included the check. |

**Keep checkpoint B open.** I reviewed PR 174 on master `7b9aaca` against `e012b55`. I found one high, two medium and two low issues within these six findings. All examples used fake data.

### 46. An access token can still appear in the account label

**High · 40** — `server/src/harness-sign-ins.ts:88,99–101,346–352`, `server/src/connectors/claude/sign-in.ts:32–38`, `web/src/components/settings/HarnessSignInPart.tsx:59–61`

I gave Claude Code’s account reader a fake account label beginning with `access_token=` followed by a 44-character Base64 value containing slashes. The complete value reached the card’s “Signed in as” field. The cleaner recognises slashes after “Bearer”, but elsewhere they split a long token into shorter pieces that pass the check. Known sign-in codes are still removed. I have no evidence a real harness has returned a token this way.

**Fix** — Hide the whole label when it contains an explicit credential field or a token-shaped value, including Base64 with slashes. Test both harnesses through the card data.

### 47. Returning to an approved address can skip the fresh check

**Low · 43** — `server/src/provider-models.ts:109–125,255–260`

I started a slow check of LiteLLM address A, checked address B while it awaited approval, then switched back to A before the first check finished. The last request reused the first one. It returned “online” and the old model, but Sink had already disqualified that answer, so the live list stayed empty. Only one network check ran. A later check can recover. I saw no request to B or overwrite of the saved list.

**Fix** — When a provider starts waiting for approval, also stop sharing its earlier check. Only share a running check if it is still the newest one.

### 48. Codex can add a removed provider’s model to a fresh list

**Medium · 44** — `server/src/connectors/codex/processes.ts:79–86`, `server/src/connectors/codex-rpc.ts:721–729`, `server/src/connectors/codex/capabilities.ts:176–186,222`

Sink remembers every model requested during its run. I put a previously requested provider model, `sink-p1/alpha`, in that history and built the next Codex catalogue with no providers or models left. Sink included `alpha` as a visible model. When a fake current program reported that catalogue back, Sink made `alpha` the default. The new check accepts the answer because it came from the new program under the current settings.

**Fix** — Remove past requests from the catalogue when their source disappears. Keep any name needed to resume an old chat separate from the choices and default for new chats.

### 49. Both harnesses can offer a model that no longer supports chat

**Medium · 44** — `server/src/connectors/codex/capabilities.ts:32–46,176–186`, `server/src/connectors/pi/models.ts:28–32,69–87`

I changed LiteLLM’s description of `alpha` from a chat model to an embedding model, which cannot answer a chat. Its name stayed the same. Codex still made it the default and Pi still offered it. Both checks use the name without checking whether the model still supports chat.

**Fix** — Match remembered models against the current list of compatible chat models. Include changes in model type when deciding whether Codex can reuse an answer.

### 50. An older Pi reply can replace newer model details

**Low · 44** — `server/src/connectors/pi/processes.ts:397–430,587–598`, `server/src/connectors/pi/models.ts:69–99`

I delayed one fake Pi reply until after a newer one reported that `alpha` had no reasoning controls. When the older reply arrived, the controls came back on the next list. Pi saves each reply as it arrives. Its settings check omits LiteLLM’s model details, so the older answer still qualifies. The supplied Pi test also checks an empty field that was already empty before the address changed.

**Fix** — Accept only the newest applicable Pi reply and include the LiteLLM model details Pi received in the comparison. Test a late reply and use a recognisable value before changing the address so the test proves it disappears.

### What I tested

All **25 focused tests passed** on the merge, including the stronger forced-stop test for 32 and the revised Pi example. I used the repository’s shared source because the existing local build lacked required exports.

I ran the eight new tests unchanged against `e012b55`. **Seven failed** — the secret label test for 40, the tests for 41, 42, 43 and 45, and both tests for 44. The ordinary label test for 40 passed on both versions, as expected. The key A → B → A test on the merge also checked the saved list after reopening offline.

I separately held a fake sign-in open for 21 seconds with the normal timeout. Cancel answered after 20.003 seconds. Log in was refused until exit, then the warning cleared. I found no nearby regression in 41, 42 or 45.

### What I could not check

I did not use real accounts, keys, providers or live harnesses. I checked the data sent to the screen without opening a browser or sending a chat. I could not establish whether a real account exposed a token or a real chat used an unintended model. I did not run the full suite, build, typecheck, lint, Docker or VPS checks.
