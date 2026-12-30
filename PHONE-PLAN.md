# Sink — Phone plan

What the phone part of Sink is for, and what belongs on it. Written 2026-12-06.

## Read first

1. `docs/NEW DOCS/` is **the spec and wins over everything**, including this file. For the phone: `PHONE-REMOTE.md`, `CHAT.md`, `PROJECTS-SESSIONS.md`, `FEATURES.md`.
2. `docs/NEW DOCS/TERMS.md`: use only these terms, in code comments, docs and messages to the owner.
3. `SINK-STATUS.md`: where things stand.
4. `SINK-WEB.md`: what changes because Sink is a web app on a VPS. On the phone, Sink is the same web app with a phone layout. There is no pairing and no QR code; the Sink login protects it.
5. `DECISIONS.md`: decisions builders already made.

## Rules for the phone

The rules for every change are in [`AGENTS.md`](AGENTS.md). For the phone also:

- **Don't change the desktop by accident.** The phone page lives in its own files (`web/src/components/Phone*.tsx`, `web/src/lib/phone-layout.ts`). If a shared file must change, the desktop looks and works as before. Say so in the pull request.
- **Test at iPhone sizes,** portrait and landscape, Light and Dark, and put screenshots in the pull request.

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

The steps are built; what is still open is in the "Parked for later" list of `SINK-STATUS.md`. The steps themselves, and why the phone may show more than the first Mac spec said, are in [`docs/history/PHONE-STEPS.md`](docs/history/PHONE-STEPS.md).
