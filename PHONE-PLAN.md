# Sink — Phone plan

The starting point and the steps for the phone part of Sink. Written 2026-12-06 for the builder who does the phone work on its own branches. This file stands alone: you don't need any earlier chat.

## Read first

1. `docs/NEW DOCS/` is **the spec and wins over everything**, including this file. For the phone: `PHONE-REMOTE.md`, `CHAT.md`, `PROJECTS-SESSIONS.md`, `FEATURES.md`.
2. `docs/NEW DOCS/TERMS.md`: use only these terms, in code comments, docs and messages to the owner.
3. `SINK-STATUS.md`: where things stand and how the owner wants to work.
4. `SINK-WEB.md`: what changes because Sink is a web app on a VPS. On the phone, Sink is the same web app with a phone layout. There is no pairing and no QR code; the Sink login protects it.
5. `DECISIONS.md`: decisions builders already made.

## Ground rules

- **Don't change the desktop.** The phone page lives in its own files (today `web/src/components/PhoneShell.tsx` and `web/src/lib/phone-layout.ts`). If a shared file must change, the desktop must look and work exactly as before. Say so in the PR.
- **New npm packages need the owner's OK first.** Ask before adding any.
- **Changes to `docs/NEW DOCS/` need the owner's OK first.**
- **One PR per step**, from its own branch into `master`. Another builder reviews each PR before the owner merges it.
- **Test at iPhone sizes** (for example iPhone 15 and iPhone 17 Pro, portrait and landscape, Light and Dark) and put screenshots in the PR.
- **Update `SINK-STATUS.md`** in the same PR as every change, including its "Parked for later" list.
- No secrets, keys or private addresses in the repo.
- The owner isn't technical: explain in plain, short words.

## What the phone is for

The phone is a **remote control for the owner's agents**, not a second desktop. The test for each feature: would you really do this on a train with one thumb? If not, it stays on the desktop.

**On the phone:**

- Projects and sessions, and starting a new session with a chosen harness.
- The full chat: send, queue, **Steer**, **Stop**, approvals, images and files.
- Notifications when a turn finishes or needs an approval.
- A short phone Settings page: default harness and model, Claude Code's roles, how the chat shows steps, model machines, signing in to a harness, stop all work, restart the Workspace, signed-in devices (owner, 2026-12-25), notifications, appearance (Light/Dark, text size) and log out.
- Read-only glances: Git status, Server Stats, Usage (owner, 2026-12-28) and the Plan Panel.
- **File upload and download** (owner, 2026-12-06): for example sending test screenshots from the phone to a project, and downloading a new build to the phone.

**Desktop only:** Edit Layout, the Code Editor, the Terminal, editing in the File Explorer, and the full Settings (Inference, Modules, Keyboard, Storage, Export/Import).

## Why the old weakening is lifted

The old phone spec was written for a Mac app reached from the home network. It showed only image names and plain text file links, and left out files, Git, Settings and notifications. Sink now runs on a VPS, all traffic goes over WireGuard (encrypted), and the Sink login is on. So these limits are lifted: the phone shows images, opens file links, and gets the features listed above.

## Steps, in order

**Before Step 1:** PR #15 is merged. Start every step from the newest `master`.
1. **Update the phone docs, and wait for the owner's OK before building.** Change `PHONE-REMOTE.md` (and `FEATURES.md`, `TERMS.md` where needed) to match this scope:
   - Drop the weakened rules: images as file name only, file links as text that open nothing, "shows no files, Git, Terminal, Run, Test or Settings", "Sink sends no notifications to phones".
   - Replace pairing, QR codes, the certificate and Phone access with the Sink login (see `SINK-WEB.md`).
   - Add rules for the new features: phone Settings page, notifications, read-only glances, file upload and download.
   - Keep the rules that still fit, such as the phone leaving the desktop's active project, active session, layout and failed sign as they were, and safe sending. Reading new messages on the phone counts as read everywhere (owner, 2026-12-06).
   - Show the owner a short list of what changed, in plain words. Build nothing until they say OK.
2. **Fix the bugs that can lose work** (from the earlier audit table):
   - Phone and desktop independence: opening or reading a session on the phone leaves the desktop layout, active project, active session and failed sign as they were. Reading new messages on the phone clears the new messages sign and **New messages** marker for those messages everywhere.
   - Drafts: the phone draft stays on the phone (survives a reload), typing during a send is kept, and only the accepted message is cleared.
   - Safe retries: retrying after a lost response never sends a message twice, including the first message of a new session.
   - **Stop** applies only to the turn shown when tapped.
3. **The rest of the audit table:**
   - Project and session rows and signs as in `PROJECTS-SESSIONS.md` (Group by harness, connection dots, pins, worktree tags, read-only locks, missing-folder warnings, separate working and working outside Sink signs).
   - Transcript in pages: latest messages first, older ones on scroll, scroll position kept when you go back to Projects and return.
   - Queue: tap to edit, **Steer**, swipe left to delete (no **X**).
   - Approval buttons at phone sizes; a late answer says so even when the card already closed.
   - Remove controls that do nothing on the phone (for example **Undo turn** coming from the shared reply, inactive harness buttons).
   - Fonts served by Sink or already on the phone (nothing from Google).
   - Connection state shown on the session screen too, not only on Projects.
4. **Phone Settings page and notifications.** Notifications on iPhone need the Home Screen app and HTTPS (step 6). Build them so they can be tested locally; ask the owner before adding any package for them.
5. **File upload and download.** The phone uses the Transfers Core Panel and its server routes, including resumable uploads.
6. **HTTPS for the Home Screen app** is VPS setup (for example DuckDNS and Caddy), not code. Keep it out of the repo; at most write the steps in a doc for the owner.
