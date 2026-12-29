# Sink

*"Everything but the kitchen sink."*

## What Sink is

Sink is a native macOS app for building software with AI coding agents. It gives coding-agent harnesses, which otherwise run in a terminal, a comfortable home: a real chat, with the copy/paste, formatting and everyday comforts the terminal doesn't have.

Sink supports Pi, Codex and Claude Code. Several can run side by side, for example a frontier model through Claude Code or Codex, and a local model (Qwen) through Pi. Sink isn't tied to any one harness.

The Code Editor, Terminal, Git, Preview and other tools are built-in Modules: optional, switched On or Off. They're there to check, review and tweak what the agents did, not to make Sink a full-blown IDE.

## Why it exists

- **The terminal is painful.** Running harnesses there works, but copy/paste, formatting and ease of use are bad.
- **Big IDEs are too heavy.** VS Code takes 4–5 GB just by being open. A local model running in Pi needs most of the Mac's RAM and GPU.
- **Big IDEs do too much.** They're more program than needed for simple apps and websites.

**If Sink uses about as many resources as VS Code, it has failed.**

## How it's used

1. The idea is planned beforehand, with Claude or ChatGPT.
2. A project folder is created on the Mac and opened in Sink.
3. Work happens in the chat: prompt, talk, review. Frontier agents do the bigger work. Qwen in Pi does small or one-off tasks, to save rate limits.
4. The owner checks code here and there and adds his own when needed.

## Who it's for

Anyone who wants to run coding agents on their own computer or server. Each person runs their own Sink.

## Principles

1. **Lighter than the big IDEs, clearly.** When nothing is happening, Sink does almost nothing.
   - Resource use counts all of Sink's work, helper processes included. Moving work into another process isn't a saving.
   - A small change redraws and reprocesses only what changed.
   - Fast output, such as a streaming reply or a busy Terminal, never freezes the window and never makes memory grow without limit.
   - Keeping up with fast output never skips agent messages, errors or approval requests.
   - Long lists, such as sessions, files and output, draw only the rows on screen.
2. **Native.** Native code, with Sink's own look, not the macOS look. Web rendering only where it's truly necessary (for example, previewing a web page).
3. **Optional Modules really release resources.**
   - The user sees only **On/Off** for Modules, and **Show/Hide** for places in the window.
   - Sink decides by itself when a Module is loaded, and releases it when it's hidden and idle.
   - A Module that's Off or released holds nothing, does nothing, and its memory is returned to macOS. How that's done is the architects' call (see `MODULES.md`).
4. **Chat stays light in long sessions.** Only what's on screen is drawn and kept in memory.
5. **Harness-agnostic.** Sink is not a harness. Sink installs a harness only when the user asks, and only an open-source one. Each harness keeps its own sessions and data. How heavy a harness is, is the harness's business.
6. **Great UI, light effects.** Sink looks great without heavy effects. Rich motion and visual effects come only after their cost is measured.
7. **Simple, not dumbed down.** Easy to start with, without getting in the way of those who use Codex, Claude or VS Code every week.
8. **Nothing pretends to work.** If something isn't available, there's no button, or it's grayed out with the reason. Failures always show a message.
9. **Never lose work.** Edits aren't lost, not even in a crash. Running work isn't stopped without asking, apart from what the user set to close by itself, such as idle Terminal shells. A new version of Sink keeps the user's projects, session labels, settings and layout.
10. **Sink cleans up after itself.** Everything Sink stores on disk can be seen and removed from inside Sink.
    - Nothing Sink made is left behind once the work it was made for is gone.
    - Sink works out how much it stores only while the user looks, never in the background.
11. **Agents stay in their project.** While the sandbox is On, agents work freely inside the project, and reach the rest of the Mac, the user's logins and Sink itself only as `HARNESSES.md` "What agents reach" allows. The sandbox never claims more than it enforces (see `SANDBOX.md`).

## What Sink is not

- Not for Windows or Linux.
- No accounts, telemetry, store or auto-update.

## How to read these docs

These docs say **what** Sink does and **why**. They don't say **how**. Architecture is the architects' job. The modular release idea is a goal, not a tested design: architects should confirm it saves resources, or propose something better. Every term is defined in `TERMS.md`. If the docs don't cover something, ask the owner. Don't invent it.

## Scopes

Sink is built in six scopes, in order. `FEATURES.md` tags every feature with the scope in which the feature first works.

- **S1 Agent home:** projects, sessions and the Chat with Pi and Codex, approvals and notifications, the Dock icon's number and bounce for waiting approvals, and the default layout with show/hide and Panels shown as icons, in dark appearance.
- **S2 Chat comfort:** the rest of working with agents, before any Module: session and project actions, the rest of the Chat and the composer, the menu bar icon, the Containers' settings, Settings → General, Chat, Layout and Keyboard, logs and Diagnostics, and crash recovery.
- **S3 Check and tweak:** the Code Editor, Terminal, Preview, File Explorer and Git Modules with their basic features, the Changed Files and Steps Panels, Tiles, tabs, Edit Layout and Add Panel, Claude Code and Install.
- **S4 Power:** the Approvals, Agent Activity, Plan, Usage and Composer Panels, Run, Test and Running Processes, local models and Server Stats, worktrees, Undo turn, Hand off, Floatings, light appearance, and the extra features of the Code Editor, Terminal, Preview, File Explorer and Git Modules.
- **S5 Away from the desk:** the phone page and Computer Use.
- **S6 Sandbox:** the sandbox, added folders, and agents reaching GitHub only through Sink.

A feature of a later scope doesn't exist in an earlier scope: no control, no setting and no Panel for it. Features tagged Idea aren't built.

Each scope is built so the later scopes add to it without reworking it.

Until S6, every mention of the sandbox in these docs is not in force, and Sink runs as if the sandbox isn't there. So the sandbox can be added without reworking the app, Sink launches each harness, and carries its input and output, through one replaceable layer, and assumes nothing about the harness running in the same process, or on the same machine, as the app.
