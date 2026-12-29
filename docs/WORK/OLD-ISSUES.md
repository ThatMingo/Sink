# Open issues of the private repository

Copied on 2026-12-29, because GitHub can't move issues from a private repository to a public one. Their numbers belong to the old repository. An issue that is still wanted gets a new one in the public repository, or a line on a list in `SINK-STATUS.md`.

## Old issue 153: Display image previews in expanded chat tool calls

Labels: enhancement.

### Current behavior

When an agent works with visual files, such as PNG screenshots or SVG graphics, expanding the corresponding tool call in the chat can display large amounts of raw data or source code instead of the image itself.

### Expected behavior

Expanding a tool call containing visual content should display a rendered image preview, allowing the user to visually inspect the agent's work directly within the chat.

### Scope

Visual content displayed within expanded chat tool calls, including PNG and SVG files.

## Old issue 157: iPhone PWA intermittently displays a blank screen on launch

Labels: bug.

### Current behavior

When launching Sink from the iPhone Home Screen, the installed PWA occasionally displays only a blank screen matching the current appearance mode: white in Light mode and dark in Dark mode. No application interface is displayed.

### Steps to reproduce

1. Launch Sink from the iPhone Home Screen.
2. Completely close and reopen the app repeatedly.
3. Observe whether the app displays a blank screen instead of its interface.

The issue is intermittent. In the owner's latest test, it occurred on approximately the eighth launch. A screenshot supplied by the owner confirms the blank white screen, with no visible loading indicator or error message.

### Expected behavior

Sink should reliably display its application interface when launched from the iPhone Home Screen.

### Verification

The symptom is supported by the owner's screenshot. The underlying cause has not been established.

## Old issue 158: Cannot return to Sink after downloading a project file on iPhone

Labels: bug.

### Current behavior

When downloading a project file through Files in the installed iPhone PWA, the download succeeds and an iOS file-opening screen appears. There is no Back, Close or Done button, and the back gesture does not work. The user must completely close and reopen Sink to continue using the application.

### Steps to reproduce

1. Open Sink from the iPhone Home Screen.
2. Open Files for a project.
3. Download a file, for example `AGENTS.md` (3 KB).
4. Observe the file-opening screen and attempt to return to Sink.

The owner's screenshot shows `AGENTS.md`, Open in “Pages” and More…, with no visible navigation control to return to Sink.

### Expected behavior

Users should be able to return to Sink after downloading or previewing a downloaded file without restarting the application.

### Verification

The symptom is supported by the owner's screenshot. Sink delegates downloads to the browser using a hidden iframe (`web/src/state/transfers.ts`). Existing phone browser tests do not establish that the iOS file-opening screen can be dismissed. The underlying cause remains unconfirmed.

## Old issue 159: Improve steering during pending approvals

Labels: enhancement.

1. Expose native harness functionality for providing corrective instructions directly through approval requests, wherever supported.
2. Keep queued messages and their Steer controls accessible while an approval card is displayed, without requiring layout changes. **Discuss the UI design with the owner and obtain approval before implementing this change.**

Use existing harness capabilities rather than inventing custom approval mechanisms.

## Old issue 161: Audit Chat stability and responsiveness following the provider migration

Labels: bug.

### Observed symptoms

Since the work to make Sink public and provider-independent began, the owner has noticed the following:

- Sessions take longer to load.
- The thinking effort selector occasionally disappears after changing models. Switching sessions and selecting the model again restores it.
- Continuous text streaming repeatedly stalls mid-word or mid-sentence for approximately two seconds, then resumes with several paragraphs appearing simultaneously.
- Chat generally feels less fluid and responsive than before.

The streaming problem has been observed in Pi and Claude Code and is distinct from the previously documented Codex-specific buffering issue.

### Owner's question

Could the VPS's approximately 70% disk utilization or associated storage performance be contributing to these symptoms? This remains an unverified possibility.

### Requested investigation

Perform a targeted regression audit of Chat against its behavior before the provider migration. Identify the underlying causes without assuming the migration itself is responsible.

## Old issue 162: General performance and resource efficiency audit

Labels: none.

Perform a focused audit of Sink's resource usage and long-term runtime behavior.

Check for:

- Memory leaks and unnecessary RAM consumption.
- Excessive CPU usage.
- Unnecessary polling and background operations.
- Accumulating temporary or obsolete files.
- Excessive disk I/O.
- Orphaned processes and inadequate resource cleanup.

Identify actual problems and recommend corrections where justified. Avoid unnecessary optimization or architectural changes.

**This is a preventive audit. The owner has not identified any specific problems in these areas.**

## Old issue 218: Display active /goal status in Chat

Labels: enhancement.

### Current behavior

After submitting `/goal`, there is no persistent indication of its status beyond the original message. The user cannot determine whether the goal was successfully applied or whether it is still active.

### Expected behavior

Provide a persistent indication of:

- Whether the goal was successfully applied.
- Whether the goal is still active or has ended.

Use actual harness-reported status wherever supported, rather than assuming a goal is active because the command was submitted.

Discuss the UI design with the owner before implementation.
