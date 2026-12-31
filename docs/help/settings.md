# Settings

The gear at the bottom left. The search field above the list finds a setting by its name. A change counts at once, without saving. Only the user changes settings. An agent can ask you for a few of them: see [asking.md](asking.md).

| Section | What is in it |
|---|---|
| **Harnesses** | Install, update and sign in to agents; default harness; idle time; agents asking other agents; Add harness |
| **Providers** | Where models come from: cloud services and your own servers, with keys and status |
| **Models** | Context sizes, thinking levels, pictures, Claude Code's roles, default models, Model machines |
| **Server Stats** | The rows of live numbers from your own servers |
| **Chat** | Text size, what Enter does, how many steps show, wrapping code, Group by harness |
| **Notifications** | When Sink tells you that an agent finished, failed or needs you |
| **Modules** | Turn the Terminal, Git, Run, Test, Preview and others on or off, and their options |
| **Appearance** | Light or dark, corners, themes (see [themes.md](themes.md)) |
| **Layout** | The bars, Edit Layout, Reset |
| **Keyboard** | Shortcuts |
| **General** | GitHub login, signed-in devices, Log out, version, news of new versions, export and import of settings, diagnostics, Reset all settings |
| **Network** | What agents reach besides the public internet. Only when Sink runs in its two boxes |
| **Workspace** | Programs installed in the agents' box, and restarting it. Only when Sink runs in its two boxes |
| **Storage** | What Sink keeps on disk, with sizes and Delete |

- **Restore defaults** in a section shows what will change and asks first. It never removes providers, projects or anything else you added.
- **Moving settings to another Sink:** General → **Export settings** and **Import settings**. Keys are never in the file.
- **Signed-in devices:** a browser stays signed in until Sink wasn't used in it for a year. **General** lists them, and **Sign out other devices** ends all but this one. **Log out** ends this one.
- **A new version of Sink:** Sink says so in a notification, and General shows how to update under **Version**. Sink never updates itself. **Check for updates** turns this off.
- **What changed:** after an update, **What's new** opens once by itself. General → **What's new** opens it at any time. **Show what's new after an update** stops it from opening by itself.
- **Sink's own name and password** are not in Settings. They are set where Sink is installed (`SINK_USER` and `SINK_PASS`).
