# Sink review · Stop, model gateway and Claude Code

Reviewed master at `526902a` against `22a5b86`. Only this report changes. Line numbers refer to the reviewed version. Some problems start in older code called by the new features. I identify those separately where it matters.

**I would keep this version on the playground.** Stop all missed a running program in a real test. A fake provider's reply carried a stand-in key back to the harness. A settings update erased a hand-written Pi provider. Those failures matter even with every ordinary test passing.

No real accounts, keys or provider traffic were used. “Reproduced” below describes the part I observed. “Code review” means I traced the behavior without running that scenario.

## Critical

### 1. Stop all can leave work running and report success

**Reproduced on fake Sink and the ARM Linux playground.** In the production image I confirmed the helper was in its own program control group. After the shell succeeded, Run Stop and Stop all both returned success. The helper was still alive and listed 2.3 seconds later. Stopping its individual row worked.

On fake Sink, I used the following check. In Run, start a ten-second sleep in the background with its input and output disconnected, print “ready” and let the shell finish. Running Processes showed “Left running by …”. The summary used by Stop all showed zero running processes. Both the original Run stop request and Stop all returned success. More than two seconds later the same helper was still listed. I stopped it from its individual row. This used a regular background process with no change of process group. The missed call happens before any Mac or Linux difference.

**Cause — two lists of work.** `workspace/src/programs/registry.ts:459–465,495–523,531–538` keeps the family and can stop it. But `server/src/process-runner.ts:378–381,404–412,444–453` drops the handle when the shell exits. `server/src/routes/processes.ts:314–326` and `server/src/sessions/session-ops.ts:337–369` use the older lists and never ask the Workspace to stop all surviving families. `web/src/components/StopWorkDialog.tsx:61–65,87–102` can even disable confirmation. The new Workspace test calls the family operation directly, missing the screen-to-server gap.

Use the Workspace's live families as the source for both the summary and the explicit Stop all action. Wait for the result, including failures. Keep ordinary Close harness separate, as HARNESSES.md:138 requires.

### 2. A provider can accidentally return its key to a harness

**Reproduced with a harmless marker.** I used an in-memory provider with the same fixture value in its credential, a diagnostic response header and a JSON message. With status 400 the harness received the marker in the header only. With status 200 it received it in both places. A service that reports errors inside a successful stream has the same unfiltered return path. This requires the provider or an intermediary to echo the value. I saw no evidence that a real provider did so.

**Cause — partial filtering.** `server/src/model-gateway.ts:113–121,217–220,673–706` removes some headers, then cleans only the text of HTTP errors. `server/src/provider-keys.ts:63–126` covers literal and common URL forms, without decoding JSON string escapes. Cleaning a later screen message cannot undo a disclosure to a harness. The safe boundary needs a small set of approved response headers and a policy for errors inside successful replies. A provider deliberately returning arbitrary secrets cannot be made trustworthy by text replacement. Document that trust assumption and use limited keys.

### 3. Sink can send chat content to a new address before “Send key…” is approved

**Reproduced with the provider list and a mock gateway destination.** Give the server-managed LiteLLM provider a model added by name. Change its address while an existing harness can still call that model. During “Waiting for your OK”, before the next provider check, my model call reached the mock destination and returned 200. After the check the same call returned 404. The key was withheld. The request body was not. Even after the check a model-list request needs no listed model.

**Cause — the decision to wait is lost.** `server/src/app.ts:121–132`, `server/src/provider-models.ts:107–131,184–223`, `server/src/provider-checks.ts:1221–1228`, `server/src/model-gateway.ts:427–436,450–458,562–576`. A waiting provider becomes an ordinary provider with no key. Until the check fills the list, manual entries remain available. PROVIDERS.md:49 promises no contact. Make approval a property of the destination that must hold at forwarding time, independent of the model list.

### 4. A Pi settings read failure can erase the owner's entries

**Reproduced in a disposable harness folder.** I put a personal provider named “mine” in Pi's models file and left one trailing comma. A sync with no Sink providers replaced the entire file with an empty provider list. A temporarily unreadable file followed by a successful write takes the same path. This older behavior also runs when the new role settings are saved. The normal server backup does not cover Pi's separate folder.

**Cause — unreadable is treated as empty.** `server/src/connectors/pi-models-config.ts:84–125`, `server/src/agents/config-files.ts:66–81`, `server/src/routes/settings.ts:36–41`, `server/src/litellm.ts:136–168`. The second read only compares text. It cannot restore edits missing from the first read. The new queue serializes some Sink writes, but Pi startup calls the writer independently at `server/src/connectors/pi/processes.ts:102–103`. Only a genuinely absent file should start empty. A shared file needs a checked read, merge and save that refuses to overwrite a changed or unreadable original.

### 5. A program's control group is managed by the same user as the program

**Code review, Linux only.** A program that deliberately changes its membership within the Workspace can remain running when Stop empties the original group. The original group's empty result is then accurate but insufficient. This does not require escaping the container. STOPPING-PROGRAMS.md:45 acknowledges the limitation. It conflicts with the hostile-agent requirement here.

**Cause — shared authority.** `server/src/workspace/cgroup.ts:81–90`, `server/src/agents/launch.ts:43–54,73–80`, `workspace/src/programs/containment.ts:249–265,308–339`, `workspace/start.sh:32–44`. The [Linux delegation rules](https://docs.kernel.org/admin-guide/cgroup-v2.html#delegation) protect the outer boundary while allowing management inside the delegated tree. Give a trusted supervisor exclusive control of membership. Separating Core and Workspace alone leaves this problem if agents and their supervisor still share that power.

### 6. A pass can remain live after the harness exits

**Reproduced the delayed exit notification on macOS and Linux.** In the Linux image, as an ordinary user, the shell had exited successfully at the 250 ms check. The registry still said running until its helper closed the output. I ran a shell that left a one-second helper holding its output open. After 200 milliseconds the shell had exit code zero and the Workspace still reported it running. Only after the helper exited did that change. I traced the pass consequence in code. I did not use another process's pass.

**Cause — process exit and finished output are treated as the same event.** `workspace/src/programs/registry.ts:265–270,380–388`, `server/src/workspace/child.ts:159–170,197–215`, `server/src/connectors/pi/processes.ts:259–263,319–323`, `server/src/connectors/dsh.ts:277–288`, `server/src/connectors/codex-rpc.ts:946–961`. [Node distinguishes exit from close](https://nodejs.org/api/child_process.html#event-close). A helper can hold output open indefinitely. Revocation needs the original program's exit signal independently of output draining and of whether helpers may continue.

### 7. A live pass identifies whoever holds it

**Code review.** Start two harnesses in one Workspace. The gateway checks possession of a pass. It has no evidence which program made a request. Children may inherit the same environment, and shared-user programs share access to harness files and potentially process information. One copy carries the issuing program's rights until revocation. A second program receiving that copy can use it. This is separate from guessing a pass or using it after revocation.

**Cause — the programs share a trust boundary.** `server/src/model-gateway.ts:285–296,362–385`, `server/src/connectors/harness-providers.ts:62–80`, `Dockerfile:167–174,198–204,243–249`. Pi, dsh and Codex allow all providers in their formats, including later additions. ACP is narrower. A different random value per launch helps with revocation. It cannot isolate mutually hostile programs. Make each trust boundary explicit before granting access to paid accounts.

## High

### 8. Weekly resets can leave queued messages waiting forever

**Reproduced.** Queue a message while the turn is working, then have the harness refuse the turn with a reset 48 hours away. The real scheduler created zero timers for that reset and one for a one-hour reset. The Composer promises automatic sending in both cases. Restart also loses a pending timer.

**Cause — an older one-day cutoff under the new weekly display.** `server/src/sessions/turns.ts:349–381`, `web/src/components/Composer.tsx:532–536,1060–1063`, CHAT.md:85–86,120. Persist the reason for waiting and the time to resume. Reconcile it after restart so the promise survives the week.

### 9. An unrelated limit notice can replace or cancel the real refusal

**Reproduced in the Claude message handler.** Send a weekly rejection resetting in 10,000 seconds, then a five-hour warning resetting in 200 seconds. The refusal flag stayed true but the displayed limit changed to the warning. A five-hour “allowed” notice with a reset already 60 seconds past then cleared the weekly refusal. A later error can be classified incorrectly, and the queue can use the wrong time. A generic assistant rate-limit error can also replace a precise reset with no time.

**Cause — one flag and one message for every limit.** `server/src/connectors/claude/rate-limits.ts:44–65`, `sdk-messages.ts:607–616,846–858,900–910` in the same folder, `server/src/sessions/turn-events.ts:462–474`. Track each window separately and derive the blocking state from the active refusals. A general all-clear and a report about a single window have different meanings.

### 10. Two models with one name can send work to the wrong account

**Reproduced in the route builder with synthetic names.** Give a provider's main model and a signed-in Helper model the same exact name, “example”. Both got the same request name and the provider won. With a signed-in main chat and a provider role, a reply bearing the same plain name was also attributed to that provider by the reply-label function. The real outcome depends on the names Claude Code sends after expanding its aliases. I did not observe a real account making the wrong call.

**Cause — the name is asked to identify both model and destination.** `server/src/connectors/claude/models.ts:56–66,194–228,274–290`, `server/src/model-gateway.ts:475–496`. The main name is reserved before sign-in names are considered. A provider match wins before login handling. This can send content to the wrong place even though the subscription header is stripped. Give every provider route a distinct identity and use the actual route for attribution. Refuse ambiguous configurations if the harness cannot distinguish them.

### 11. A short job can miss its cancellation while starting

**Reproduced in the Linux image at the Workspace registry.** I started a job that printed a marker and waited 0.1 seconds, then cancelled immediately without awaiting startup. As an ordinary user, 6 of 10 jobs printed the marker and finished successfully, 2 reported group entry failure, and 2 stopped without completing. A separate root run had 7 of 10 finish successfully. These were short jobs. None remained at teardown. This tests early cancellation, not the separate client disconnect or timeout cases.

Cancel a run-to-completion job while the launcher is starting, before the shell confirms group entry. The first forced stop can find the group empty. The job can then enter and run. If it was the time limit itself that fired early, there is no second timer. A separate gap exists if the client disconnects while the folder is being checked.

**Cause — cancellation is an event, with no pending stop applied at entry.** `workspace/src/program-routes.ts:176–205`, `workspace/src/programs/run.ts:36–44,74–85`, `registry.ts:402–431` and `containment.ts:320–339` in that folder. The later check waits for the result it is supposed to bring about. Register cancellation before the first wait and carry it through launch, entry and verified cleanup. The test that cancels after seeing helper IDs starts too late to cover this.

### 12. A startup cleanup can kill work without asking, or silently miss it

**Code review.** In a persistent Linux group, start Sink with a populated former Workspace whose owner is gone. It automatically ends the work. HARNESSES.md:140 requires Stop or Keep first. The review brief asks for automatic cleanup. Those rules conflict. If another process now has the old owner's number, cleanup skips that group. A cleanup error is silently ignored. A freshly created Docker container normally has no such old group.

**Cause — process numbers are the only ownership record.** `server/src/workspace/cgroup.ts:81–99,193–227`, `server/src/workspace/local.ts:179–184`. The same number and counter can also reopen an existing directory. Use a supervisor-owned lifetime and make incomplete cleanup visible. Resolve the product rule before treating automatic termination of earlier work as approved.

## Medium and Low

### 13. Medium · The pass can travel farther than intended

**Code review.** A client supplying the pass in the address gets different treatment according to format. The gateway accepts this form for every format but removes it only for Google. Also, a Claude diagnostic repeating the custom pass header can reach detailed logs because the cleaner receives only provider keys.

**Cause — different rules for accepting and removing credentials.** `server/src/model-gateway.ts:362–381,579–585,601–613`, `server/src/connectors/claude/processes.ts:286–303`, `server/src/connectors/claude/format.ts:48–59`, `server/src/config.ts:250–274`. No evidence that stock Claude emits this diagnostic. Use one credential policy for request construction and logging.

### 14. Medium · The gateway checks a different model name from the one it sends

**Code review.** Compare a catalog with names that differ only by a leading “models/”. The gateway treats the names as interchangeable even for OpenAI and Anthropic, then forwards the original spelling. A provider can reject it or select another model. A model-list response is also the upstream list, without Sink's model filters.

**Cause — a Google naming convention is shared across formats.** `server/src/model-gateway.ts:161–163,435–436,456–463,688–706`. Use the same format-specific identity for checking and sending.

### 15. Medium · Slow uploads and large provider errors can stall Sink

**Code review.** A slow upload holds buffered data. Revoking the pass while that upload is in progress prevents eventual forwarding but does not stop the read. A large error page is read in full before the harness gets anything. Successful streams do honor back pressure.

**Cause — limits cover only part of the call.** `server/src/model-gateway.ts:84,244–248,405–416,636–655,677–706`. The 128 MiB request cap applies separately to each request, with extra copies during parsing. The error reader has no corresponding cap. Apply cancellation and resource limits across the full request lifetime.

### 16. Medium · Usage from the previous account can appear under a new login

**Code review.** Record weekly usage on one Claude account. Change accounts and receive only a five-hour report. The previous week's bar remains alongside the new one and the combined record gets a fresh timestamp. An older report arriving late can also replace a newer one. This concerns the saved data, independent of screen refresh.

**Cause — one record per harness.** `server/src/usage.ts:24–60`, `server/src/sessions/turn-events.ts:479–481`. Separate account lifetimes and retain timing for each window. No login secret is needed for this.

### 17. Low · The deployment check can say healthy while work cannot start

**Partially reproduced.** The built image refused a direct Workspace start without writable control groups. The health check conclusion follows from code. Use the new image with an older pasted Compose file. Core starts and retries Workspace startup. The health check asks only for sign-in status. The log check in DEPLOY.md:32–35 is important. Its diagnosis misses a host with no usable version 2 control groups or no whole-group stop support.

**Cause — the check measures only the web server.** `compose.playground.yaml:161–165,207–215`, `Dockerfile:293`, `server/src/workspace/local.ts:100–104,151–163`, `server/src/workspace/cgroup.ts:77–96`. Check the Docker server version, group support and a successful Workspace launch. The image correctly refuses to silently fall back in this case.

## Design answers

### Stop on the VPS

Keep the control groups. Normal Run, Test, Terminal, Git and harness launches pass through the Workspace. The wrapper starts in the service group, enters the program group, acknowledges entry, then starts the requested executable. Ordinary forks, a new session, backgrounding and losing the original parent do not change group membership. The kernel's [whole-group stop](https://docs.kernel.org/admin-guide/cgroup-v2.html#core-interface-files) covers descendants and racing forks. Concurrent stops share one operation and shorten the deadline. The actual work begins before the service receives the acknowledgement, which matters for cancellation.

The outer group is a useful recovery mechanism. Core clears it on service exit and awaits cleanup before launching the replacement. When Core itself dies there is no automatic parent-death feature in the group. The service watches its parent once a second and Docker's container lifetime supplies the last layer. The supplied stack uses an init and no automatic restart. I did not verify forced termination on the VPS. Outside Docker a simultaneous loss of both supervisors depends on startup cleanup.

Compose gives Sink a private writable group tree, no privileged mode, no host Docker socket, no host process namespace and no host filesystem bind. It drops capabilities then restores seven for setup. The entry script keeps four for Core. Agents get none. The firewall has network administration in the shared network namespace. A separate daemon launching work elsewhere would own those processes. I found no configured host launcher or nested Docker service. Outbound IPv4 is still possible and blocking the host's public address depends on configuration. The excess authority for this design is giving the managed user control of the same tree. A supervisor with a narrowly delegated subtree is sufficient.

### Gateway and threat model

Keep key insertion in Core. Assume Core and the operator are trusted, providers can make mistakes, projects and tools are untrusted, and a Preview page can run arbitrary browser scripts. The gateway binds a random port on 127.0.0.1 (`server/src/model-gateway.ts:242–260`). The Workspace and firewall share that network namespace with Core. A normal neighboring container or remote browser does not share it. The published ports are Sink, dsh and Preview. On a bare Mac any local program can connect. A browser's localhost refers to the browser's machine. Preview requires a signed grant to change its target port, strips Sink cookies and does not issue model passes (`server/src/preview-proxy.ts:21–59`, `auth-proxy.ts:99–125`). Browser protections are not the gateway's authentication.

The pass has 32 random bytes. The lookup hashes it and checks a map. This is not a constant-time comparison, but I found no useful incremental guessing signal. The map stores digests. The clear value also exists in launch environments and some in-memory redaction lists. Revoking removes the entry and aborts active forwarding. Restart loses the map. A key change deliberately keeps the pass. Each new call looks up the current provider, although by-provider calls take that snapshot before the body finishes arriving. Pi and Codex can reuse programs across conversations. A pass is not a session identity.

Provider keys are in a separate file written with mode 0600 inside a 0700 folder. Server-created backups include that file in a 0700 backup directory (`server/src/provider-store.ts:131–146`, `backups.ts:57–72`, `Dockerfile:198–201`). Protect backups like live keys. The Settings list and export use provider data without key values. Show key deliberately returns a user-entered key to the authenticated browser, but withholds the environment key (`routes/providers.ts:81–86`, `web/src/components/settings/ProviderCard.tsx:472`). I found no new browser local-storage write for these credentials. Harness sign-ins are different. HARNESSES.md:92 and PROVIDERS.md:108 explicitly allow every agent to read them. Thus a hostile agent may get a Claude login today even if all gateway forwarding is correct. The wording about “logins” in DEPLOY.md:11 needs that distinction.

On upgrade, Pi and Codex managed entries now use gateway addresses and variable names. Codex may skip its rewrite when unavailable. dsh writes its overlay only on start with an overlay. This is not a cleanup of arbitrary old files, backups, logs or custom settings. I found no proof that the preceding managed files all contained keys. Earlier harness environments did receive them. Treat credentials already exposed to untrusted programs as previously shared.

### Claude subscription

With no provider role, a signed-in chat keeps the stock connection. With a provider role, Sink sets the base address and a custom pass header. A provider chat uses the pass as its API key unless it also needs the login. On a provider match, Sink builds fresh headers, removes OAuth beta flags, excludes the login, cookies and pass header, and adds only that provider's key. On the signed-in fallback the destination is fixed to Anthropic. A hostname that merely looks similar cannot select this branch. Redirects fail. I found no retry that changes the destination on an upstream error (`server/src/model-gateway.ts:466–545,588–670`).

**I found no normal route forwarding the Claude Authorization header to a different provider.** That conclusion is narrower than a guarantee about account safety. The login branch forwards unmatched requests without the provider model-call checks. It trusts the harness to identify its login. Subscription traffic is reissued with connection headers changed and some response headers dropped. Provider-bound model aliases can cause JSON to be rewritten, while the rest of the message, including any metadata, is retained. The gateway does not modify the installed Claude program. A warm switch uses the native name only if settings match. Changed routes take effect through a new program on the next turn. No real subscription, refresh, retries, plan mode or compaction were tested.

### Simpler ownership

Use one trusted supervisor for the program's lifetime, group membership, stop result and pass revocation. Keep output draining separate. Make the gateway own the final decision about each destination, including consent and model identity. A single role list is simpler. The migration deliberately selects LiteLLM's list or the first available list and leaves other lists on disk. Other providers' unique choices cease to apply. An unavailable provider role acts as unset, while Settings says “not offered now” (`server/src/store.ts:318–345`, `server/src/connectors/claude/models.ts:133–145`, `web/src/components/settings/ClaudeRolesSettings.tsx:54–65`). This deserves an upgrade note because it can change which provider handles future work.

## Checks and limits of this review

- Install, build, type check, lint and formatting check passed on macOS with Node 26.15.0. Unit tests reported 988 passed, 73 skipped, zero failed. No tests were edited. The repository's boundary tests passed. The new key check counts particular text patterns and cannot prove that a value never crosses a boundary.
- Chrome with fresh fake servers passed 5 model-switch checks and 8 limit checks. The picker, refusal message, warning color, reset day and usage examples worked. The separate automatic refresh issue is outside this review.
- The ordinary redirect, pass revocation, streaming and login-header tests passed with stand-ins. The additional observations above used temporary settings, fake Sink, mocked providers and direct calls to the reviewed functions.
- **Linux follow-up at 526902a.** Docker Desktop 29.10.1 on ARM64, Linux 7.0.14, control groups v2, Node 24.24.0. Clean Git snapshot, locked install, build and the full suite as a non-root user with control groups required. 1,005 passed, zero failed, 56 skipped. No control-group tests skipped. Of the 56, 53 were web scope exclusions, one needed mount permission and two needed root. Both root tests passed separately. The first attempt to read the test child's environment was denied, so I repeated those tests in a disposable container with process inspection permission. The playground itself used normal Compose permissions.
- **Playground.** Both images built. The repository's running-stack checks passed on alternate loopback ports, including firewall, user separation, file editing and stopping four helpers. Three trials stopping a live Run twice left its sibling running and stopped only the intended family. The separate Stop all failure in finding 1 concerns a shell that already ended.
- **Crash drills.** Forcibly terminating the Workspace service cleared the old helper and a replacement service successfully ran another command. Killing Core while a helper was active ended the container with exit 137. Recreating the stack with the same volumes started a healthy Workspace, with the old helper gone and two previously saved files intact. This does not cover a write interrupted mid-save. Temporary stack and volumes removed.
- No production VPS deployment, real subscription, external model, old VPS volume, phone test or load test. I did not inspect real credentials. The referenced SINK-ARCHITECTURE.md was absent from the reviewed tree. I used the owner spec, the supplied brief and available design notes. I reviewed the production paths and sampled supporting tests and historical deletions. This is not an exhaustive line-by-line verification of every deleted line and fixture.
