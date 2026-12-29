# Sink — Computer Use and images

How agents look at images and use the computer. Terms are defined in `TERMS.md`.

> Each feature's scope is tagged in `FEATURES.md`.

## Images

- Sink passes images attached in the composer to the harness (see `CHAT.md`).
- Sink adds no image understanding of its own. Whether an agent can look at an image depends on the harness and the model.
- Screenshots that a harness reports in a tool call show in that tool call's output.

## Basics

- Computer Use is the harness's own. Sink builds no Computer Use of its own.
- Harness add-ons that control the user's web browser, such as Claude in Chrome or Codex for Chrome, count as Computer Use.
- While the sandbox is On, agents use Computer Use only after the user allows it in a sandbox approval (see `SANDBOX.md`).
- A test browser doesn't count as Computer Use. Agents use test browsers without asking, such as to check a web app that an agent built.
- A test browser never opens the user's own browser profile, logins or cookies.
- Sink knows from the harness's capabilities whether a session's harness has Computer Use set up (see `HARNESSES.md`).
- Sink never turns on or sets up Computer Use inside a harness. The user sets up Computer Use in the harness.
- Sink asks macOS for no Screen Recording or Accessibility permission for Computer Use. The harness's own Computer Use gets those permissions from macOS.
- A harness's Computer Use works as the harness's own settings say.
- Sink passes none of its own macOS permissions to a harness's Computer Use (see `HARNESSES.md`).

## While an agent uses the computer

- Sink notices when an agent uses the computer.
- While Sink can tell that an agent is using the computer, the reply's live tool call and the Agent Activity Panel show that the agent is using the computer. The Chat shows nothing more.
- The Computer Use icon shows in the menu bar while Sink can tell that an agent is using the computer.
- The Computer Use icon shows even while **Show menu bar icon** is Off (see `LAYOUT.md`).
- Clicking the Computer Use icon stops Computer Use: Sink ends the current turn of every session that is using the computer, the same way as **Stop** in the composer.
- The Computer Use icon stays until Sink can tell that no agent is using the computer. When stopping a turn fails, Sink says so.
- While an agent uses the computer, the Dock icon's menu offers **Stop** for that session. **Stop** ends the session's current turn, the same way as **Stop** in the composer.
- The harness's own way to stop Computer Use, such as a stop key, keeps working.
- The harness's own approvals for Computer Use, such as approving each app, show and are answered the same way as other approvals (see `CHAT.md`).
