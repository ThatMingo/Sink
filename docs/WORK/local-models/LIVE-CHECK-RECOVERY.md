Pi, Codex and Claude Code all sent Low for Low and High for High on both servers in the same-chat check.

| Test | Result | What happened |
| --- | --- | --- |
| 1. Model settings | PASS | Both OpenAI names kept Thinks Yes, Off, Low, Medium, High and Sees images Yes after reload. The Claude Code names were left alone. |
| 2. Low, High, Low | PASS | All six chats sent the three selected levels in order. Some Codex turns on the Mac server had no answer. |
| 3. Off | PASS for the level | All four sent `none`. Pi on both servers and Codex on the PC server answered without a thinking row. Codex on the Mac server did too on the isolated retry. |
| 4a. Switch away and back | PASS | Pi and Codex hid the level on the PC server. Back on the Mac server each restored Low, then High in a separate chat. |
| 4b. Claude Code switches | PASS | Both directions kept the chosen level. |
| 5. Queue | not tested | Automatic approval review blocked the temporary Medium-only setting and queued send. |
| 6. Restart | PASS | All three sent Low after the first restart and High after the second. Codex on the Mac server timed out after sending High. |
| 7. Pictures | PASS for delivery | At least one image reached the relay in every picture chat. All four harness and server combinations for Pi and Codex eventually identified red left and blue right. dsh did too at both levels on both servers. |
| 7. Images disabled | PASS | Pi refused the picture, named the model and pointed to Sees images No in Settings → Models. No model request reached the relay. |
| 8. Offline and recovery | FAIL for Pi, PASS for Codex and Claude Code | Pi disabled its picker. The others showed the models offline. Pi worked after recovery. |
| 9. Thinking time | Observation only | In separate fresh Pi chats the Mac server showed 2s Low and 2s High. The PC server showed 4s Low and 3s High. One pair each cannot establish a trend. |

## Test 8 failure — Pi lost access to the picker

1. Stop only the relay. In Settings → Providers press Refresh. Open an existing Pi chat and then start a new one.
2. The old model name was still on the button, but the button was disabled. The new session menu said Pi had no models yet. The chat told me to add a provider. Settings → Models still had both OpenAI names.
3. Restart the test stack with the relay still stopped. Open a new Pi chat. The same warning and disabled picker remained. Before and after restart, Codex and Claude Code showed all four Qwen names with an offline warning.
4. The relay was stopped, so there was no request, level field or status to inspect. See screenshots `8before`, `8PiNew`, `8PiAfter`, `8beforeCodex`, `8afterCodex`, `8beforeClaude Code` and `8afterClaude Code` with the prefix below.
5. Start the relay and press Refresh. LiteLLM showed Online with 44 models. A new Pi chat worked.

## What the results mean

I overlapped some early checks. After I stopped replies in Sink, the Mac server still showed two active requests. I could not tie those requests to particular chats. The earlier timings and timeouts cannot tell us how fast the model is on its own. I waited for zero active and zero waiting on the Mac server before continuing one send at a time. I checked the PC server model was loaded. I did not have an active request count for it.

I checked the level that reached the relay. A matching level can still have no answer. A response status of 200 alone does not mean the answer finished. The relay cannot show how a model used the level.

## Send record

Each entry gives the picker, then the relay value. Unless marked otherwise, the relay saw status 200 and Sink showed an answer. “Stopped” means no answer by the cutoff. The screenshots are in the test screens folder and start with `r4-`.

| Test | Harness and server | Picker → relay and outcome in order |
| --- | --- | --- |
| 2 | Pi, each server | Low → low, High → high, Low → low |
| 2 | Codex, Mac server | First attempt Low → low, stopped at 2m 31s after I lost control of the browser. Two Low requests, neither with a status. New chat Low → low stopped, High → high stopped, Low → low answered. Both stops at 1m 58s without a status. |
| 2 | Codex, PC server | Low → low, High → high, Low → low |
| 2 | Claude Code, each server | No level shown → high on the first send. Then Low → low, High → high, Low → low |
| 3 | Pi, each server and Codex, PC server | Off → none |
| 3 | Codex, Mac server | Off → none, stopped at 1m 58s without a status. No thinking row. |
| 4a | Pi, Mac server → PC server → Mac server | Low → low, hidden → absent, Low → low. High → high, hidden → absent, High → high. |
| 4a | Codex, same route | Low → low stopped at 1m 58s without a status, hidden → low, Low → low. High → high, hidden → high, High → high. Codex keeping the level was expected. |
| 4b | Claude Code | Mac server Medium → medium then Low → low. PC server Low → low twice. Mac server then PC server Low → low each. High → high five times starting on the PC server and alternating. |
| 2 and 3, isolated repeat | Codex, Mac server | Low → low, High → high, Low → low, Off → none. All answered. No thinking row for Off. |
| 6, preparation | Pi, Mac server | Low → low with a leftover picture from the refusal check. I repeated it in a clean chat without the picture and used that chat for the restart. |
| 6, Low | Pi, Codex and Claude Code, Mac server | Each sent Low → low before restart. Immediately after reopening, Pi and Codex showed Low → low. Claude Code showed no level yet → low, then displayed Low. All answered. |
| 6, High | Same three, Mac server | Each sent High → high before restart. After reopening, Pi and Codex showed High → high. Codex stopped at 1m 58s without a status. Claude Code showed no level yet → high, then displayed High. Pi and Claude Code answered. |
| 7 | Pi and Codex, Mac server | Low → low each. One image each. Both identified red left and blue right. |
| 7 | Pi, PC server | Low → low, one image. One failed command and no answer by 1m 58s. Fresh retry Low → low, one image, red left and blue right. |
| 7 | Codex, PC server | Low → low on three requests with one image each. Red left and blue right. |
| 7 | dsh, Mac server, early run | Low → low on ten requests with one image each. High → high on five requests with two or three images in the same chat. Both stopped near the two-minute limit without a color answer. |
| 7 | dsh, Mac server, separate fresh chats | Low → low once and High → high four times. One image per request. Both answered red left and blue right. |
| 7 | dsh, PC server, separate fresh chats | Low → low twice with one image each. High → high three times with one, one and two images. Both answered red left and blue right. |
| 7 | Pi, Mac server, images disabled | Medium shown. Refused before sending. No relay fields. |
| 8 | Pi, Mac server, after recovery | Low → low |
| 9 | Pi, Mac server | Low → low and High → high. The earlier overlapping run showed 4s each. The isolated repeat showed 2s each. |
| 9 | Pi, PC server | Low → low and High → high. Thinking times in the table above. |

For the restart checks I used the same three chats, stopped and started the whole test stack without removing its data, and sent on opening each chat without touching the level. The High restart timeout happened with one active request on the Mac server. It continued processing after Sink stopped. I waited until it cleared.

The relay fields were `reasoning_effort` for Pi and dsh, `reasoning.effort` for Codex and `output_config.effort` for Claude Code. Both Pi requests with the level hidden omitted all five level fields. dsh offered Off, Low, Medium and High on both servers.

### Separate requests with zero tools

Claude Code sent four to the Mac server, all High, including one when starting the PC server chat. dsh sent three to the Mac server and two to the PC server, all with `none`. These had no images, returned 200 and were excluded from the level checks.

## Versions and scope

Sink 963430b, Docker 29.10.1, Pi 1.10.0, Codex 0.179.0, Claude Code 2.1.353 and dsh 0.3.0-rc.4. Sink warned about the Pi version. I used the two already loaded models through LiteLLM and the relay.

| Server | Pi, Codex and dsh | Claude Code |
| --- | --- | --- |
| Mac server | `mac-oai/Qwen4-35B-A3B-GSQ-RCO-Q4_K_S` | `mac/Qwen4-35B-A3B-GSQ-RCO-Q4_K_S` |
| PC server | `pc-oai/qwen4-35b-a3b-gsq-rco-q4_k_s` | `pc/qwen4-35b-a3b-gsq-rco-q4_k_s` |

The queued change from High to Medium remains untested for Pi and Codex. I did not repeat every earlier switch in isolation. Some retry screenshots replaced earlier captures under the same name, including the Mac server Codex sequence and Pi timing checks. Both OpenAI names were back at the Test 1 settings at the end. The test stack and relay were left running.
