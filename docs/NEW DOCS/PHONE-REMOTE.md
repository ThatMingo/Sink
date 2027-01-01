# Sink — Phone page

How the user keeps up with agents from a phone. Terms are defined in `TERMS.md`.

> Each feature's scope is tagged in `FEATURES.md`.

## Basics

- The phone page is part of the same Sink web app that runs on the VPS. The phone reaches it over WireGuard and uses the Sink login.
- The phone page works in Safari on iPhone, also when added to the Home Screen.
- The phone page fills the available screen. In the Home Screen app, the frosted chat title bar reaches behind the clock. Controls stay clear of the clock, the Dynamic Island and the home indicator.
- Sink serves the phone page and its fonts. The page can also use fonts already on the phone.
- While the phone page can't reach Sink, both Projects and the session screen say so.
- While the phone page is open, it gets only what changed. The transcript opens with the latest messages. Scrolling up loads older messages, and returning to the session from Projects restores its scroll position.

## Messages on the phone page

- Messages show Markdown, code blocks and images. Images served by Sink show inline, scaled to fit the phone page.
- A file link, including a file path in a step row, shows with a file icon. Tapping the link opens the file for viewing, with **Download** available.
- A web link shows in the harness's color with the web icon. It opens in the phone's browser when the user taps it.
- A message never runs scripts or loads embedded HTML or images from outside Sink.

## Phone page

- The phone page lists the projects and their sessions, with the same session signs and the same rules as the Project–Sessions Panel (see `PROJECTS-SESSIONS.md`).
- On the phone page, the working sign and the working outside Sink sign stand still while the phone's **Reduce motion** setting is on.
- Every waiting approval from all sessions shows at the top of the phone page.
- An approval on the phone page shows the same content and the same answer options as on the desktop (see `CHAT.md`).
- The first answer to an approval counts, from the desktop or a phone. An answer from a phone that comes after the approval closed is ignored, and the phone page says so.
- Opening a session on the phone page shows the session's transcript.
- The transcript scrolls behind the stationary, frosted title bar, including behind the clock in the Home Screen app. The title and buttons stay sharp.
- The Home Screen app keeps the title bar and the whole message box visible with the on-screen keyboard. In landscape, the message field and its buttons share one row while typing. In a Safari tab, the browser bars and keyboard can leave too little room in landscape.
- Replies on the phone page show the messages, the Work blocks and the answer in the order they happened, with the same rules as the Chat, including **Steps shown while working** and **Steps shown after a turn** (see `CHAT.md`).
- On the phone page, steps always show in the Work block, also while the Steps Panel is shown on the desktop.
- On the phone page, a reply has no Files changed list.
- An open session's waiting approval shows on the session's screen, on top of the phone page's message box, with the same answer options as at the top of the phone page.
- The phone page offers **Reply** and **Copy** on each sent message and each reply, and **Copy** on each code block, with the same rules as the Chat (see `CHAT.md`).
- Opening or reading a session on the phone page leaves the desktop's active project, active session, layout and failed sign as they were.
- Reading new messages on the phone marks those messages as read everywhere. The new messages sign and **New messages** marker clear for those messages on all devices.
- The phone page has its own message box. Each draft stays on that phone and survives reloading the phone page.
- The phone page's message box offers **Send**. The round Send button has the same gap from the side and bottom edges of the message box.
- While the agent works and the phone page's message box holds no text and no attachments, the phone page's message box offers **Stop**.
- While the agent works and the phone page's message box holds text or attachments, the phone page's message box offers **Queue** in place of **Stop**.
- A message sent from the phone page shows as sending until Sink confirms it. Confirmation clears only the message Sink accepted. Text and attachments added while it was sending stay in the message box.
- When sending fails or can't be confirmed, the phone page says so and keeps the draft. Retrying never sends the same message twice, including the first message of a new session.
- **Stop** from the phone page applies only to the turn that was running when the user tapped **Stop**. When that turn already ended, the phone page says so and nothing happens.
- One tap on the phone page never starts two sessions.
- Queued messages belong to the session. A message queued from a phone shows in the session's queue on the desktop, and a message queued on the desktop shows on the phone page.
- Queued messages show above the phone page's message box, each with **Steer**, with the same rules as the composer (see `CHAT.md`).
- On the phone page, each queued message shows at most two lines of the queued message's text. A one-line and a two-line queued message take the same height.
- Tapping a queued message on the phone page edits the queued message. Swiping a queued message to the left deletes the queued message.
- Photos and files from the phone can be attached to a message. The attachments follow the same rules as attachments in the composer (see `CHAT.md`).
- The phone page switches a session's approval mode between **Ask** and **Auto**, with the same rules as on the desktop.
- A new session can be started from the phone page in a project, by choosing one of the connected harnesses.
- While no harness can work, the first page says what is missing and that it is done on a computer (owner, 2026-12-27).
- A new project can be made from the phone page: **+** next to Projects asks for a folder name, the same as **New project** on the desktop (owner, 2026-12-05).
- A read-only session shows as read-only on the phone page, with the reason.
- The phone page has the model picker and the effort picker, with the same choices and rules as the composer (see `CHAT.md`).
- On the phone page, opening the model list shows only the model list, with a back arrow.
- Lists on the phone page never scroll sideways: long names and descriptions go on the next line (owner, 2026-12-26).
- On the phone page, choosing a model closes the model list and shows the model and effort picker again.
- On the phone page, the back arrow closes the model list without changing the model. While the chosen model has no effort levels, it goes straight back to the message box (owner, 2026-12-30).
- On the phone page, projects and the harness rows under them show an arrow that says whether they are folded, as on the desktop (owner, 2026-12-30).
- The phone page's message box shows how full the session's context window is, with the same rules as the composer (see `CHAT.md`).
- The phone page offers no session actions, such as **Rename**, **Pin**, **Export as Markdown**, **Export for another Sink**, **Undo turn**, **Hand off** or deleting a session.

## Phone Settings

- Phone Settings offers the default harness and model for new sessions started on the phone, notifications, Light or Dark appearance, text size and **Log out**.
- Phone Settings lists only installed harnesses (owner, 2026-12-27, see `HARNESSES.md`). With none installed, it says so.
- Phone Settings also has Claude Code's model roles, under Harnesses and models → Claude Code. They are the same one list as in Settings → Models: a change on the phone applies to every session, on the desktop too (see `PROVIDERS.md`) (owner, 2026-12-25).
- Phone Settings → Chat has **Steps while working**, **Steps after turn**, **Thinking open**, **Open failed steps** and **Wrap code** (see `CHAT.md`). They are the same settings as on the desktop (owner, 2026-12-25).
- Harnesses and models shows **Model machines** while an own server exists (see `PROVIDERS.md`).
- Phone Settings → Harnesses and models → a harness with its own sign-in has the same **Sign-in** as Settings → Harnesses (see `HARNESSES.md`, "Harness sign-in"). The list says **Not signed in** when a harness should use its own sign-in but has none (owner, 2026-12-25).
- Phone Settings → General has **Stop all running work** and, where agents have a box of their own, **Restart Workspace**, each with the desktop's question first; the signed-in devices with **Sign out other devices**; and the version.
- The phone page follows the phone's appearance until the user chooses Light or Dark in Phone Settings.
- **Log out** ends the Sink login on the phone. Agents keep working.

## Notifications

- Sink can notify the phone when a turn finishes, fails or needs an approval, including while the phone page is closed. In Phone Settings the user turns notifications on and chooses **Agent needs approval** (On), **Agent finished** (On) and **Agent failed** (Off). Each phone has its own choice (owner, 2026-12-25).
- An approval from another session shows on the open phone page also while **Agent needs approval** is Off.
- On iPhone, notifications require permission and the Home Screen app over HTTPS.
- Tapping a notification opens its session.

## Read-only views

- Git status shows the current branch and changed files for the open session's folder, or the project folder when no session is open.
- Server Stats shows the reported numbers for running local model servers.
- Usage shows the Usage Panel's cards, one per subscription, with the same rules: asked on opening and on **Refresh**, never on a timer (owner, 2026-12-28, see `CHAT.md` "Usage"). What a token count is made of stands under the count, because a phone has nothing to point with. With no card to show, it says where to sign in on the phone.
- The Plan Panel shows the open session's plan or to-do list as a live checklist.
- Edit Layout, the Code Editor, the Terminal, Run, Test, editing in File Explorer and the rest of Settings stay on the desktop.

## File upload and download

- The user can upload files from the phone to a project and download files from a project to the phone.
- The phone page uses Transfers and its server routes for uploads and downloads, with progress and support for resuming uploads (see `SINK-WEB.md` "Transfers and Download as zip").
