# The phone part: its steps, as planned on 2026-12-06

**History.** Moved here word for word from [`PHONE-PLAN.md`](../../PHONE-PLAN.md) on 2026-12-30. What was built is in `SINK-STATUS.md` and `docs/history/`; what is still open is in the "Parked for later" list.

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
