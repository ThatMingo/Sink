# Sink — Settings

How the Settings window is laid out, how settings apply, and what Settings → Storage shows. Each setting's own behavior is in the doc named next to its section. Terms are defined in `TERMS.md`.

> Each feature's scope is tagged in `FEATURES.md`.

## Settings window

- Settings opens in the Settings window. The Settings window opens from the app menu, with ⌘, and from the Settings Panel (see `LAYOUT.md`).
- There is only ever one Settings window.
- The Settings window has a list of sections on the left and the chosen section's settings on the right.
- The Settings window remembers the last section shown.
- The Settings window is 1280 by 900 at most (owner, 2026-12-27). On a smaller screen it is smaller, and always whole on the screen. It can't be resized by dragging for now.
- A change to a setting applies at once. Settings has no Save button. A setting whose doc says otherwise, such as a change to a provider (see `PROVIDERS.md`), applies the way that doc says.
- Every setting is the same in every project.
- Only the user changes Sink's settings. Agents can ask for a few of them (see "Agents asking for a change" below); nothing changes without **Allow** (owner, 2026-12-27).
- When the settings can't be read at launch, Sink uses the default settings and says so.
- A new version of Sink keeps the user's settings.

## Sections

The sections, in this order:

- **General:** **Open at login** and **Show menu bar icon** (see `LAYOUT.md`), **Keep Mac awake while agents work**, **Detailed log** (see `APP-BASICS.md`), **Log in to GitHub** (see `GIT.md`), **Signed-in devices** with **Sign out other devices** (web only), **Log out**, which ends the Sink login in this browser while agents keep working (web only; owner, 2026-12-26), **Version**: Sink's version number, and which build of Sink and of the Workspace runs (web only), **What’s new**, **Check for updates** and **Show what’s new after an update** (web only, see "New versions"), **Reset all settings**, **Export settings** and **Import settings**.
- **Appearance:** **Appearance**, **Light theme**, **Dark theme**, **Load theme** and the loaded themes (see `APP-BASICS.md`).
- **Chat:** the Chat text size, what Enter does, **Show context in composer**, **Steps shown while working**, **Steps shown after a turn** and **Thinking open**, **Open failed steps**, **Wrap code** (see `CHAT.md`), and **Group by harness** (see `PROJECTS-SESSIONS.md`).
- **Notifications:** agent finished, agent failed, agent needs approval, and **Also notify for the session in view** (see `CHAT.md`). **Notify when a Module fails** (see `MODULES.md`).
- **Harnesses:** **Refresh**, the default harness, the harness idle time, how many helpers may work at once for one chat and in one project, a card for each installed harness with its harness color, its actions, its warnings, whether it can ask other agents and be asked, its model and permission mode when asked, and its running harness programs, each with **Close harness**, the harnesses that Sink can install, and **Compare capabilities** (see `HARNESSES.md`).
- **Providers:** the providers, with **Add provider**, each with its status and what it offers (see `PROVIDERS.md`).
- **Models:** the models' limits in one fold-out per provider, Claude Code's model roles (one list, each role any provider's model), and **Model machines** while an own server exists (see `PROVIDERS.md`).
- **Server Stats:** the Stats rows of each server with Server Stats On, edited next to a live preview of the Server Stats Panel (see `LOCAL-MODELS.md`).
- **Sandbox:** the sandbox switch and the never-list (see `SANDBOX.md`).
- **Modules:** each Module's On/Off, and each Module's options under its row (see `MODULES.md`).
- **Layout:** the Containers' settings, and the setting that hides all show/hide buttons (see `LAYOUT.md`).
- **Keyboard:** every command's keyboard shortcut (see `APP-BASICS.md`).
- **Network:** what agents reach besides the public internet (see "Network" below). Only where Sink runs its own internet gateway.
- **Workspace:** the programs Sink keeps installed in the agents' box (see "Workspace" below). Only where agents have a box of their own.
- **Storage:** everything Sink keeps on disk (see "Storage" below).

## Agents asking for a change

Owner, 2026-12-27. Before, agents could only say where to click.

- A program in the agents' box asks with `sink-settings <name> <value>`. Without anything after it, the command lists what can be asked for and what it is now.
- Agents can ask for: the text size of the Chat, the Code Editor, the Terminal, Run and Test, **Appearance**, **Corners**, **Light theme**, **Dark theme**, and loading a theme file, which Sink then also uses.
- Agents can't ask for anything else. Above all not for keys, providers, permissions, sign-ins, the network, harness settings or notifications.
- Sink checks the value and writes the question itself. The question shows the setting, the old and the new value, whether the change would not show now, and a warning for a theme with low contrast.
- Sink asks every time, in every permission mode. No answer is remembered as "always".
- A question from a chat shows in that chat (see `CHAT.md`, "Approvals"). A question from anywhere else is a notification with **Allow** and **Deny**, on the phone too. Closing that notification is no Deny.
- After **Deny**, the same value isn't asked for again for 10 minutes. A new value for the same setting takes the place of the open question.
- After **Allow**, a notification offers **Undo** for a minute, and for a theme with low contrast until it is closed. The notification always shows in Sink's own colors and font. **Undo** of a loaded theme also takes the theme out of Sink, or brings back the one it replaced.
- A theme file comes from the project, or it is a file attached to the chat that asks. It goes through the same check as **Load theme**.
- A phone keeps its own text size and appearance; agents can't ask for those.

## Keep Mac awake while agents work

- **Keep Mac awake while agents work** is On by default.
- While **Keep Mac awake while agents work** is On and a session is working, the Mac doesn't go to sleep by itself. The display can still turn off.
- **Keep Mac awake while agents work** never stops sleep that the user starts, such as closing a laptop's lid or choosing Sleep.

## Search

- The Settings window has a search field above the list of sections.
- Typing in the search field filters the sections and settings by name, Module options included, with no search index.
- Choosing a search result opens the result's section and highlights the setting.

## Restore defaults

- Every section except Providers, Server Stats, Network and Storage has **Restore defaults**. Server Stats has **Add ready-made rows** instead (`LOCAL-MODELS.md`).
- **Restore defaults** asks first. The dialog lists every setting in the section that will change.
- **Reset all settings** in Settings → General restores the defaults of every section at once. **Reset all settings** asks first, and the dialog lists every setting that will change.
- **Restore defaults** and **Reset all settings** never remove anything the user added, such as projects, providers, Stats rows, allowed addresses, never-list entries, loaded themes, saved Run commands, session labels and the GitHub login.
- A Module that **Restore defaults** or **Reset all settings** turns Off follows the rules for turning a Module Off (see `MODULES.md`).

## Export and import

- **Export settings** saves the settings to a file, in a place the user chooses.
- The settings file holds the settings of every section except Network and Storage, with each Module's options, the Stats rows and the never-list. Each own server's Stats rows are kept inside that provider, and Import gives them to the provider of that name.
- The settings file never holds projects, anything set for one project, provider keys or the GitHub login.
- The settings file names the chosen light and dark themes, and holds no themes. When an imported settings file names a theme that Sink doesn't have, Sink uses the built-in theme of that kind, and the Import dialog says so.
- The settings file holds the providers without their keys. An imported provider that replaces an existing one with the same address keeps the existing key. When the address is different, the Import dialog says so and asks whether to keep the key. Any other imported provider says that its key is missing.
- **Import settings** reads a settings file that the user chooses. Nothing changes until the user confirms.
- The Import dialog lists every setting that will change.
- **Import settings** changes only the settings that the file holds. Every other setting stays.
- **Import settings** saves everything in the file at once, or nothing: when a setting or a provider can't be saved, or a provider or its key changed since the file was opened, nothing is saved and the dialog says why.
- **Import settings** adds the file's providers, Stats rows and never-list entries to the ones already there, and never removes any. An entry with the same name as an existing entry replaces the existing entry.
- A setting that this version of Sink doesn't know is skipped. The Import dialog names the skipped settings.
- When **Import settings** turns the sandbox Off, the Import dialog shows the same warning as turning the sandbox Off by hand (see `SANDBOX.md`).
- Imported settings apply the same way as settings changed by hand.

## Network

- With Sink in two boxes (`SINK-WEB.md`), agents and the Terminal reach the internet only through Sink's internet gateway. It passes web, HTTPS and SSH connections (ports 80, 443 and 22) to public addresses, and refuses private addresses, the home network and the server's own addresses.
- **Allowed addresses** lists the addresses the gateway passes besides those: an address or a name with its port (`192.168.1.20:8080`), a whole network (`192.168.1.0/24:8080`), or one more port to every public address (`*:8080`).
- An address that is allowed as a number is reached only by that number, never by a name that leads there.
- Sink's own box can't be allowed.
- An IPv6 address by its number is refused unless it is allowed here; public names work as always.
- A change applies at once, and cuts the connections agents have through the gateway at that moment.
- The section says when the gateway doesn't run and why, and warns while the server's own public address isn't set (`SINK_HOST_ADDRESSES`).
- Providers don't need an entry: Sink itself asks them, for the agents too.
- The settings file never holds the allowed addresses, and Import never changes them: they belong to the network this server stands in.

## Workspace

- With Sink in two boxes (`SINK-WEB.md`), an update of Sink makes the agents' box new. **System packages** is the list of Debian packages that Sink installs there at once, and again whenever the box is new.
- The box itself brings Git, Python, Node, compilers and small tools. Big programs that only some people need, such as ffmpeg and ImageMagick, are not in it; they go on the list.
- Each package shows its state: waiting, installing, installed, part of Sink's own box, or not installed with the reason and **Try again**. **Remove** takes it off the list and out of the box, with what only it needed.
- A package that came with the box is never removed. Installing or removing one never takes away another; Sink says why instead.
- **Installed by hand** lists what was installed there without the list, each with **Add to list**. Nothing joins the list by itself.
- When the box doesn't answer, the section says so. The list can still be changed; it is applied when the box is back.
- The settings file doesn't hold the list.
- A program in the agents' box asks for a package with `sink-install <name>`. A question from a chat shows in that chat (see `CHAT.md`, "Approvals"). A question from anywhere else, such as the Terminal or Run, is a notification with **Allow** and **Deny** that stays until it is answered or dismissed, on the phone too. Unanswered, it also has a row under **System packages** with the same two buttons.
- **Allow** puts the package on the list. After **Deny**, the same name isn't asked for again for 10 minutes. At most 10 questions wait at once.
- **Restart Workspace** restarts the agents' box, also when it is frozen or full of programs. It first names what still runs there, and restarts only after **Restart Workspace** is pressed in that question. Projects, chats and installed programs stay. Sink never restarts the box by itself.
- While the box starts, restarts or doesn't answer, Sink says so in a notification that stays until it is over or dismissed, on the phone too. When the box doesn't answer, the notification has **Restart Workspace** (on a computer).
- A box that is still away after 6 minutes (12 with programs on the list) did not start: the notification then says so, and what to do.
- When a restart doesn't happen within a minute, Sink says so and what else helps.
- The section links to the guide for when an agent did something the user didn't ask for (`docs/KEEP-RUNNING.md`), because a restart is not enough then.

## New versions

Web only (owner, 2026-12-24 and 2026-12-27).

- When a newer version of Sink is released, a notification says **Sink 1.4.0 is available**, with a link to what is new and **Copy update command**. Dismissed, it doesn't come back in that browser until there is another version.
- Settings → General shows the same under **Version**, with the command and **Copy**, until Sink is updated.
- **Check for updates** is On by default. Sink asks GitHub at most once a day, and only while Sink is open in a browser. The question holds nothing about the user; GitHub sees the internet address of the server. Off: Sink never asks and says nothing.
- Without an answer from GitHub, Sink says nothing and tries again later.
- Sink never updates itself: that would need control over Docker.
- A copy of Sink that doesn't run in Docker doesn't ask, and has no such setting.
- **Version** reads "0.1.0" in a release. Any other build has its number too, "0.1.0 (build b4bc3ae)", because `edge` keeps the number of the last release. When Sink's box and the agents' box run different builds, it always names both and says to update them (owner, 2026-12-29).
- **What's new** (owner, 2026-12-29): a window with what changed. It opens by itself the first time Sink is opened after an update, on a computer or a phone, with the notes of every version since the last one whose notes were shown, newest first. Closed on one device, it doesn't come again on another. A newly installed Sink doesn't open it.
- The window has the version in its title, a small button that opens the notes on GitHub, the notes to scroll, and **Done**, which is always visible.
- Settings → General, **What's new** next to **Version** (on the phone: Phone Settings → **General**) opens it at any time, with every version's notes. The notes come with Sink, so this needs no internet.
- **Show what's new after an update** is On by default. Off: the window never opens by itself, and what was missed meanwhile doesn't come later.

## Storage

- Settings → Storage lists everything Sink keeps on disk, apart from Sink's settings, each item with its size and **Delete**:
  - each project's session copies;
  - each project's branch records (see `CHAT.md`);
  - each project's composer drafts and queued messages (see `CHAT.md`);
  - the lists that each harness last reported for the Chat's pickers and command list;
  - worktrees, both those Sink made and those made outside Sink, which are marked as made outside Sink (see `GIT.md`);
  - the kept data of each removed project, as one item (see `PROJECTS-SESSIONS.md`);
  - worktrees that Sink made for a removed project, until they're deleted;
  - harnesses that Sink installed (see `HARNESSES.md`);
  - Sink's logs;
  - anything else Sink keeps on disk.
- Settings → Storage also shows the total size.
- Sink works out the sizes only while Settings → Storage is shown, never in the background.
- **Delete** asks first. The dialog says what is lost.
- **Delete** on a worktree follows the worktree rules (see `GIT.md`).
- **Delete** is grayed out on an item that a working session is using, and names the session.
- Deleting the session copy of a session that the harness still has loses nothing. Sink makes a new session copy from the harness.
- Deleting the session copy of a session that the harness no longer has removes the session from the Project–Sessions tree.
- Sink's settings are removed with **Reset all settings**.
- Harness data never shows in Settings → Storage. The harness owns its data (see `HARNESSES.md`).
