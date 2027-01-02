# Sink — Chat

How the Chat shows a session, how the composer talks to the agent, and how Sink shows what agents changed. Terms are defined in `TERMS.md`. What each harness can do is described in `HARNESSES.md`.

> Each feature's scope is tagged in `FEATURES.md`.

## Transcript

- The Chat shows the active session: the transcript on top, the composer at the bottom.
- While the Composer Panel is in the layout and its place is shown, the composer is in the Composer Panel instead of the Chat.
- The user's messages are on the right, in bubbles. The agent's replies are on the left.
- The transcript is at most 850 points wide, centered in the Chat (owner, 2026-12-25: 768 felt narrow). In a narrower Chat, the transcript fills the Chat's width.
- On the desktop, the text goes up to the Chat's top edge and fades there over a short stretch. **Find** and the x of the Tile lie over it, each on a small round backing in the Chat's color, so they stay readable in a narrow Chat. A chat's first message starts below them (owner, 2026-12-28).
- The Composer is exactly as wide as the transcript, at every Chat width (owner, 2026-12-05).
- Replies stream in as the agent writes them.
- Messages show Markdown and code blocks formatted. Page code (HTML) in a message shows as typed, never as part of the Chat, in the user's messages and the agent's replies alike.
- Code blocks show syntax colors.
- **Wrap code** is a setting, Off by default. While it is Off, long lines in a code block scroll sideways. While it is On, they wrap. The Wrap button on any code block, next to **Copy**, turns it On or Off for every code block (owner, 2026-12-09).
- Images in messages show inline, scaled to fit the Chat.
- **Find** (⌘F) searches the current conversation, with no search index.
- Auto-scroll follows new output only while the transcript is at the bottom. A **Jump to latest** button returns to the bottom.
- Only the user's own move up stops auto-scroll. A message that grows, folds or loads an image never does (owner, 2026-12-27).
- Each session remembers its scroll position. A session left at the bottom opens at the bottom.
- Sending a message returns the transcript to the bottom.
- When a session gets new messages while the session isn't in view, a **New messages** marker shows where the user left off.
- New messages read on the phone count as read everywhere. The **New messages** marker clears for those messages (see `PHONE-REMOTE.md`).
- The Chat text size is a setting. **Bigger** and **Smaller** also change the Chat text size while the Chat has keyboard focus (see `APP-BASICS.md`).
- The Chat text size covers the transcript, the composer and the Steps Panel.
- Sink shows every state the harness reports for a session, including states only that harness has.

## Diagrams

- While the Diagrams Module is On, Mermaid code blocks show as diagrams, in the Chat and in Preview.
- Diagrams are drawn natively, with no web engine, and only while on screen.
- The Diagrams Module is loaded only while a diagram is on screen.
- Each diagram can switch to its code and back.
- A diagram type Sink can't draw, or a diagram with errors, shows as plain code.
- While the Diagrams Module is Off, Mermaid code blocks show as plain code.
- When the Diagrams Module fails, diagrams show as plain code, with the error and a **Restart** button.

## Agent reply

- One agent reply holds one whole turn.
- While the session's harness program is starting, the reply says that the harness is starting, and names the harness.
- Once the harness program is running and has the message, and the model hasn't answered yet, the reply says "Waiting for the model" (owner, 2026-12-05: "Starting" stayed while the model was already working).
- A reply shows its start time at the top, and its end time and elapsed time at the bottom.
- A reply shows everything in the order it happened: Work, message, Work, message, and so on, then the answer (owner, 2026-12-23, issue #155).
- Everything the agent writes to the user is a message and never folds: what it says before it starts ("I will do X"), short messages in between ("X is built, now I run the tests") and the answer.
- Only the agent's thinking and its steps fold. Each stretch of them between two messages is one Work block.
- This is the same for every harness, while the agent works and after the chat is loaded again. Sink goes by what the harness says is thinking and what is a message. When a model writes its thinking as normal text, as some local models do, that text shows as a message.
- The Work block starts with a top line. Below the top line, a line in the harness's color runs along the left side of the Work block's items.
- While the agent works, the top line names what the agent is doing now, such as "Thinking" or "Running npm run build", and how long the agent has worked.
- When a Work block is done, because the agent wrote its next message or the turn ended, its top line sums up its own steps by kind, such as "Read 4 files, edited 3 files, ran 2 commands", with how long that stretch took and the number of failed steps. It gives no time where the harness kept none (chats read from Codex's own files).
- The time of the whole turn is under the reply. The time beside what the agent is doing now counts from the turn's start, or from when the agent last started again by itself.
- Sink builds the top line from the steps, with no model call.
- Messages and the answer show as normal text.
- A reply with no thinking and no steps has no Work block.
- A message stays in its place: it never moves when the agent goes on after it or when the turn ends.
- While the agent works, the line that names what it is doing now is always at the bottom of the reply, also while it writes a message.
- A command that still runs when a steered message is sent keeps saying so in its own Work block, above that message.
- A notice from the harness, such as "Context compacted", with no thinking or steps beside it shows as it is, without a Work block.
- When the agent starts again by itself after its turn ended (for example when a background subagent finishes), the answer it ended with stays in its place, and the new work and the new answer show below it (owner, 2026-12-08).
- A subagent's thinking and steps never end the main agent's text: while a subagent works beside it, the main agent's text stays whole in its place (owner, 2026-12-08). A subagent's own text is never a message of the main agent: it folds under the subagent's step row.
- While the agent works, the Work blocks follow the **Steps shown while working** setting: **Folded**, **Last 10** or **All**. **Last 10** is the default.
- **Folded** shows only each Work block's top line.
- **Last 10** opens only the newest Work block, with its last 10 steps and the thinking between them. Earlier Work blocks fold by themselves when the agent goes on (owner, 2026-12-23).
- **All** shows every item of every Work block.
- An open Work block shows each item as it arrives.
- While the agent works, the newest thinking is open (unless **Thinking open** is **Never**) and shows each thought in full as it arrives, with no height limit.
- Once the agent moves on from a piece of thinking, that thinking folds to one line with how long the agent thought. One click opens it.
- **Thinking open** is a setting that says which thinking is open by itself (owner, 2026-12-28):
  - **Never:** none, also not the one being written. Its line still says "Thinking" and how long it has taken.
  - **While thinking:** only the one being written, as above. This is the default.
  - **Always:** all of it, also after the agent moves on.
- One click opens or closes any thinking, whatever the setting says.
- When the turn ends, every Work block follows the **Steps shown after a turn** setting: **Folded** folds each to one line, and **All** shows every item. **Folded** is the default.
- One click on the Work block's top line opens or folds the Work block at any time.
- A Work block opened after its turn ends shows every item.
- The steps list every tool call in order, one row per tool call, with its status and how long it took.
- With **Last 10**, a line above the last 10 steps gives the number of earlier steps and how many of them failed. One click on that line shows every item in place.
- Each row opens to show the tool call's details: the input, what a read returned, a file change in color, or a command's output.
- Rows are closed, except a failed tool call's row, which opens by itself and shows the error.
- A row that opened by itself shows at most the first 5 lines (or 300 letters) of the error, of the input and of a file change, so the chat doesn't jump. One click shows all of each. When the failed step is a subagent, only its error shows and its work stays folded (owner, 2026-12-31).
- **Open failed steps** is a setting, On by default. While it is Off, a failed row stays closed; it is red and says "failed" as before (owner, 2026-12-31).
- Option-click on a row opens or closes every row of the Work block.
- While a command runs, its row shows how long it has been running and the command's latest line of output.
- Long tool output (over 16 lines, or 1,600 letters) shows collapsed inside an open row. One click opens it in full.
- While the steps show in the Steps Panel, the Work block shows the number of steps in place of each run of steps that follow each other.
- When thinking comes right before a run of steps, the number of steps sits at the end of that thinking's line. Otherwise the number of steps sits on its own line in the Work block.
- While those steps are running, the number of steps says so.
- Clicking the number of steps scrolls the Steps Panel to those steps.
- A message with which Sink gives an agent its helper's answer (`HARNESSES.md`, "Agents asking agents") says **Answer from a helper** above it, or **Question from a helper**, so it never looks like the user's own words (owner, 2026-12-24).
- A step that asked another agent (`HARNESSES.md`, "Agents asking agents") has **Open chat** beside it, while that agent works and after. It opens the helper chat. On top of a helper chat stands who asked ("Asked by …") and the way back: **Back to chat** on the desktop, the back arrow on the phone (owner, 2026-12-23). On the desktop both stand in one row with **Find** and the x of the Tile (owner, 2026-12-30).
- While such a step waits for the helper, its row and the Work block's top line say **Waiting for helper** with the time, not the name of Sink's tool, and under the row stands the newest sentence the helper wrote, live (owner, 2026-12-31). While the helper itself waits for the user, to allow or answer something, both say **Helper waits for you**, with no spinner; **Open chat** leads to the request (owner, 2026-12-31).
- A message that an agent wrote, not the user, has **Task from an agent** over it, in the chat and in an export.
- **Open** beside a subagent's step row shows the subagent's own page in the place of the chat: its task, then its work and messages like in any chat, live while it works. Its card in Agent Activity opens the same page. **Back to chat** leads back to the chat as it was. The page is read-only, and a subagent has no entry in the chat list (owner, 2026-12-23).
- The model a subagent runs on shows while it works: on its page, on its card in Agent Activity, and in its step row where there is room (owner, 2026-12-23). It is what the harness reports; when the harness doesn't say it, or it isn't certain, Sink shows none. Today Claude Code reports it.
- Messages and tool calls from a subagent show the subagent's name.
- A subagent's work folds under its step row, closed by default. One click on the row opens or folds everything the subagent did, in the order it did it, set apart from the main agent's work. The prompt the subagent got and its report open from there. Each of the subagent's thoughts shows as one line of its own words, in its place between the tool calls; one click shows the whole thought (owner, 2026-12-07).
- When the harness reports the agent's plan or to-do list, the reply shows it as a live checklist.
- The Plan Panel shows the active session's plan or to-do list as a live checklist.
- The Plan Panel shows how many items of the plan or to-do list are done, out of how many.
- While the active session has no plan or to-do list, the Plan Panel says so.
- When the harness reports that a rate limit is reached, the Chat shows when the limit resets.
- While a rate limit is reached, a new message can be queued. Sink sends the queued message when the limit resets. When the limit gives no reset time, Sink tries again by itself: after a minute, then after two, four and so on, at most an hour (owner, 2026-12-27). Where the harness retries by itself, Sink follows the harness.
- **Copy** under a sent message copies its words exactly as they were sent, with its long pasted text, on the desktop and the phone. Pictures and files are left out (owner, 2026-12-26).
- **Reply** under a message, the user's or the agent's, puts it into the composer as a Markdown quote, after what is typed there, with the cursor below it. A message longer than 6 lines or 400 characters is quoted by its start. **Reply** beside words marked in the transcript quotes exactly those words. A read-only session has no **Reply** (owner, 2026-12-26).
- **Fork from here** under an agent's reply starts a new chat with everything up to and including that reply (owner, 2026-12-31). The Chat shows the messages up to there, with an empty composer. The new chat is made when the user sends its first message, and **Cancel** goes back, with what was typed there before (owner, 2027-01-01). A model, effort or permission mode chosen meanwhile is the new chat's. The first chat stays as it is.
- A forked chat has the first chat's name with "(fork)", its harness, model and permissions, and no **Undo turn** for the replies that came along.
- Forking changes no files: both chats work in the project's folder. Two short lines in the new chat, after the last reply that came along, say so and lead to the first chat. A long name is cut off.
- Fork is offered where the harness can fork a chat (Claude Code, Codex and Pi today), on the computer and on the phone page. A reply the harness doesn't know any more has no **Fork from here**.
- Text the user marks and copies in the Chat reads as it shows: a link stays in its line, without its icon.
- **Copy** on a reply copies the whole reply as Markdown. **Copy** on a code block copies only the code.

## Pictures from agents

- A picture the agent made, such as a screenshot or an SVG, shows as a small preview under its reply. A click opens it large, as with an attached image (owner, 2027-01-01).
- The pictures of a reply stand in one row, all equally tall, whatever their format. When they don't all fit, the row scrolls sideways and fades where there is more; on a computer, arrows show at its ends under the pointer (owner, 2027-01-02).
- On the phone, a tap on a picture's name in the chat opens the picture large too (owner, 2027-01-02).
- This also goes for pictures outside the project, such as screenshots in `/tmp`. Sink keeps no copy: when the file was changed or deleted since, the reply says so.
- A picture the agent only looked at shows when its step is opened (owner, 2027-01-01).

## Links

- Links in the Chat show in the harness's color, with an icon in front: a file icon for file links, a web icon for web links.
- A file link opens the file: code files in the Code Editor, documents in Preview.
- A file link with a line number or a range opens the file at that place.
- A file link uses only Modules that are On. While the Code Editor is Off, a code file opens in Preview if Preview is On.
- While Preview is Off, a Markdown or HTML document opens in the Code Editor if the Code Editor is On.
- A file link that no Module that's On can open is grayed out and says which Module to turn on.
- Web links open in the default browser.
- The file path in a step row is a file link.
- In a reply, a file name in code style is a file link when that file is in the project (owner, 2026-12-30). It keeps its code look.
- Such a name may leave out the folders in front, when only one file in the project fits. A name that fits several files stays plain text, and so does everything else in code style.

## Composer

- The composer grows upward with its text and attachments, up to a height that the architects set, then scrolls.
- The composer's bottom edge never moves while the composer grows.
- **Send** sends the message.
- **Send** is grayed out while the session's harness isn't connected, and says why.
- A Blank Chat shows an empty transcript and the composer. Sending a message there starts a session with the Blank Chat's harness.
- While no harness is installed, the Blank Chat says so. It names none (owner, 2026-12-27).
- While the Blank Chat's harness can't work, the empty Chat says the next missing step, with a button to the page in Settings where it is done: a harness, then a model (a provider, or the harness's own sign-in), else the reason the harness gives (owner, 2026-12-27).
- In a Blank Chat, **Send** is grayed out while no harness is installed or the Blank Chat's harness isn't connected, and says why.
- In a Blank Chat, the composer's text and attachments belong to the project until they're sent.
- The model, the effort and the approval mode chosen in a Blank Chat apply to the session that its first message starts.
- While a session is read-only, the composer is grayed out and says why.
- While Sink is still starting (the agents' box isn't there yet), the composer says so. A message can be written already; **Send** works once the box is there.
- While a session is read-only because its harness isn't logged in, the Chat offers **Log in**. No other read-only cause gets a button in the Chat.
- While the agent works and the composer holds no text and no attachments, the composer offers **Stop**.
- While the agent works and the composer holds text or attachments, the composer offers **Queue** in place of **Stop**.
- **Stop** ends the current turn through the harness.
- When the reply has ended but its subagents still work in the background, the composer offers **Stop** too. It ends them, and the harness doesn't go on with that reply.
- **Queue** holds the message and sends it when the turn ends normally.
- Queued messages show in a list above the composer. Each queued message offers **Steer**.
- **Steer** on a queued message sends the message right away: during a turn as part of the turn, otherwise as a new message.
- A message sent with **Steer** during a turn shows as the user's bubble at the place it was sent, between two Work blocks, and never folds (owner, 2026-12-06 and 2026-12-23). Sent while the agent is writing a message, it stands right after that message.
- After a turn that the user stopped, or a failed turn, queued messages stay in the queue until the user sends or deletes them. At a rate limit, Sink sends the queued messages when the limit resets, or tries again by itself when no time is known (see "Agent reply").
- Each queued message can be edited and deleted.
- Clicking a queued message edits the queued message.
- The field to edit a queued message holds several lines, like the message box. The key that sends in the message box saves the change, and Escape leaves the message as it was.
- **Stop** never sends or deletes queued messages.
- Queued messages survive quitting Sink and a crash.
- Where the harness keeps its own queue, Sink shows and uses the harness's queue.
- A model picker and an effort picker (thinking level) list what the harness offers.
- The model picker, the effort picker and the command list show what the harness last reported. They are grayed out, and say why, until the harness has reported once.
- While the model and effort picker is open on a model whose effort levels aren't known yet, Sink asks the harness for them, where the harness can say them without a message (Claude Code). It never sends a message or asks the model anything for that (owner, 2026-12-22).
- The model picker also lists the models of the local model servers that the session's harness uses (see `LOCAL-MODELS.md`).
- The approval mode picker, the context details, the model and effort picker, the `@` list and the command list open above the composer, one at a time. Opening one closes the others.
- While the approval mode picker, the context details, the model and effort picker, the `@` list or the command list is open, a waiting approval and the queued messages are hidden. Both show again when all of them are closed.
- While a session has both a waiting approval and queued messages, only the waiting approval shows above the composer. The queued messages show again when the waiting approval is answered, canceled or expires.
- While the agent works, an approval mode that the harness takes only from the next turn shows a line in the composer, above the text like its other warnings: "Permission change not applied until next turn. Press Stop to end this one now." The line goes when the turn ends or the earlier mode is chosen again (owner, 2026-12-30).
- The effort picker shows one step for each effort level that the harness offers for the chosen model.
- While the chosen model has no effort levels, and nothing says why, the model button opens the model list directly (owner, 2026-12-30).
- Opening the model list shows the models above the model and effort picker. The chosen model and the effort stay shown.
- The model list opens at the chosen model (owner, 2026-12-26).
- Choosing a model closes the model list.
- The transcript runs under the composer. A picker, a waiting approval or the queued messages above the composer cover the transcript and never move it.
- The composer keeps its place and size while a picker, a list, a waiting approval or the queued messages show above it.
- The composer shows how full the session's context window is, when the harness reports it.
- **Show context in composer** is a setting, On by default. While **Show context in composer** is Off, the composer shows no context fullness.
- Clicking the context fullness opens the context details above the composer: the share of the context window used, and the tokens used of the window's size.
- Hovering over the context fullness shows the share of the context window used.
- When a model had to stop because the context window is full, or at its output limit, the chat says so and what helps.
- The harness's own commands, such as slash commands, can be typed in the composer.
- Typing `/` at the start of the composer lists the commands that the harness offers. Choosing a command puts it in the composer.
- Long text pasted with a command goes to the command in full. When it is longer than the harness allows, the Chat shows the harness's own message and nothing is cut (issue 215).
- Typing `@` in the composer lists the working folder's files and folders. Choosing a file or a folder adds a reference to it to the message.
- The `@` list is searched only while the user types after `@`, with no file index kept.
- In an empty composer, ↑ and ↓ step through the session's earlier messages.
- The composer's text and attachments are saved and survive quitting Sink and a crash.
- Attachments are added by drag and drop, by pasting, or with the **+** button.
- Each attachment can be removed before the message is sent.
- A file dragged from File Explorer into the composer becomes a file reference, not an attachment.
- Attached images show as small previews, in the composer and in a sent message. Clicking a preview enlarges the image, over the whole page. Escape, the x or a click beside the image closes it.
- A large picture has no frame: its name stands at the top left, the x, a round button, near the top right corner of the window. With several pictures in a message or reply, it also says which one it is ("3 of 24"); arrows, the arrow keys, or a swipe on the phone go through them (owner, 2027-01-02).
- On the phone, two fingers zoom a large picture, and one button saves or shares it (owner, 2027-01-02).
- In the composer, attached files and long pasted text show as cards with a name and one detail, such as the file type or the line count.
- An attachment the harness or the model can't take is refused, with the reason.
- Pasted text of more than 25 lines or 2,000 characters shows collapsed in the composer, as a card, and is sent in full. Shorter pasted text stays text that can be edited (owner, 2026-12-25).
- In a sent message, long pasted text shows its words in the bubble, after the typed words and exactly as pasted. When it is longer than 60 lines or 5,000 characters, its first lines show, with **Show more** and its length; **Show more** shows all of it and **Show less** folds it again, and neither moves what the user reads (owner, 2026-12-25). A message sent with **Steer** shows its attachments the same way (issue 154).
- Typing `- ` or `1. ` at the start of a line starts a Markdown list.
- A setting decides what Enter does: send, or start a new line.
- **Edit message** under a sent message puts it into the composer, with its attachments. A line above says that a sent message is being edited, and **Cancel** brings back what was typed there before. Sending it goes on from before that message: what came after it is no longer in the chat (owner, 2026-12-31).
- **Retry** does the same with the same words, right away. It stands only under the last reply, so that one press never takes a longer part of the chat away (owner, 2027-01-01).
- Nothing is lost: the chat as it was stays whole, as another version. Arrows under the message, **< 2 of 3 >**, lead through its versions and show what came after each. A message sent in an earlier version goes on there, unless another version still works. The chat keeps its name, its pin, its queue and its place in the list, also when it is edited more than once.
- When Sink can take back file changes of the replies that are left behind, it asks first. The files stay as they are unless the user turns on **Take back the changed files too**. That is **Undo turn** for each of these replies, the newest first, with its rules and its list. Otherwise nothing is asked. When files were changed and Sink can't take that back, or when the agent ran commands, which may have changed files, Sink says so after sending (owner, 2027-01-01).
- Edit and Retry are offered where the harness can fork a chat (Claude Code, Codex and Pi today), on the computer and on the phone page, and work only while the chat's agent isn't working. Helper chats, read-only sessions and messages that other agents sent don't have them.

## Approvals

- Each session has an approval mode: **Ask** or **Auto**.
- A new session starts in **Ask**. Each session remembers its own approval mode.
- **Auto** approves only what the harness allows.
- An approval mode that the chosen model can't use is greyed out, with the real reason. A session in that mode goes to the harness's default mode when its model changes to such a model.
- Approval requests show in the Chat with **Approve** and **Deny**, or in the Approvals Panel while the Approvals Panel is shown in full.
- Sink sets no time limit on a waiting approval. A waiting approval is canceled or expires only when the harness reports it.
- A waiting approval arriving in the Chat, or leaving the Chat, never scrolls the transcript.
- A command approval shows the command and the folder it runs in.
- An approval also shows the agent's own description of the action, when the harness sends one. The approval marks the description as the agent's words.
- Sink never writes a description of an approval itself.
- When an agent asks for a program with `sink-install <name>`, Sink itself asks: the card shows the package's name, says that it stays installed, links to Debian's own page about it, and has **Allow** and **Deny**, in the same order as the approvals of the harnesses. It shows in every approval mode, and it stays after the reply that asked has ended.
- When an agent asks for a change of Sink's look with `sink-settings` (see `SETTINGS.md`, "Agents asking for a change"), Sink itself asks in the same way: the card shows the setting, the old and the new value, and **Allow** and **Deny**.
- A file change approval shows the change, in color.
- Any other approval shows the harness's own text.
- The harness's own answer options, such as allowing an action for the rest of the session, show next to **Approve** and **Deny**.
- An answer that the harness remembers says for how long, and the approval lists everything it remembers.
- In Claude Code sessions, an approval that can be remembered has **Approve once**, one answer for everything that Claude Code would remember equally long (such as **Always allow in this project** or **Allow for this session**), and **Deny** (owner, 2026-12-27).
- Apart from **Allow this session** in Sink's Pi extension (see `HARNESSES.md`) and in sandbox approvals (see `SANDBOX.md`), Sink keeps no allow-lists of its own for approvals.
- Keyboard shortcuts answer **Approve** or **Deny** for the oldest approval on screen that offers **Approve** and **Deny**, or **Allow this session** and **Deny** on a sandbox approval (see `SANDBOX.md`). With none on screen they do nothing. Questions from harness add-ons are never answered by these shortcuts.
- The approval that the keyboard shortcuts would answer is highlighted.
- The Chat shows when an approval was answered on the phone (see `PHONE-REMOTE.md`).
- In Pi sessions, approvals come from Sink's Pi extension (see `HARNESSES.md`).
- Sandbox approvals and sandbox notes show in the Chat (see `SANDBOX.md`).
- When a harness add-on asks the user a question, Sink shows the question with the add-on's own answers and sends the chosen answer back. The add-on keeps its own rules.

## Notifications

- Sink can send a macOS notification when an agent finishes, fails or needs approval.
- An agent whose subagents still work in the background hasn't finished yet: the notification comes once, when all of it is done.
- Phone notifications follow `PHONE-REMOTE.md`.
- Each of the three notifications is a setting. All three are Off by default.
- The needs approval notification covers every waiting approval.
- A setting, **Also notify for the session in view**, is Off by default.
- While **Also notify for the session in view** is Off, Sink sends no notification about the session in view.
- Clicking a notification opens its session. A closed window comes back.
- When a waiting approval is answered, canceled or expires, Sink removes the approval's notification from Notification Center.
- Notifications that an agent finished or failed stay in Notification Center until the user clears them.
- When macOS doesn't allow notifications from Sink, Settings → Notifications says so and offers **Open System Settings**.

## Usage

- The Chat shows the active session's usage info when the harness reports it.
- The Usage Panel shows one card per subscription, side by side, never one per harness (owner, 2026-12-20): each harness's own sign-in while it is signed in (named after its plan, such as Claude or ChatGPT, with who is signed in and through which harness), and each provider whose service says how much of its plan is left. A harness that only uses providers (Pi, dsh) has no card of its own.
- Each card shows when its numbers were last reported.
- When the Usage Panel opens and when its **Refresh** is pressed, Sink asks a running chat of each harness where its plan's limits stand, so use made outside Sink on the same account shows too. Asking costs no tokens. Never on a timer.
- With no chat of that harness open, the sign-in's card says so and shows the last report; with no report yet, it says the plan's limits show once a chat of that harness reports them.
- Codex on its own ChatGPT sign-in shows the plan's 5-hour and weekly limits, as Codex reports them while it works and when it is asked (owner, 2026-12-20). Codex signed in with no plan says nothing.
- In the Usage Panel, a limit's bar turns amber from 80% of the limit, and red at 100%.
- A provider added as a ready-made cloud service that says how much of its plan is left (OpenCode Go) gets its own card in the Usage Panel, with its limits and when the service last said them (owner, 2026-12-20). Sink asks the service, with the provider's key and only at the provider's own address, when the Usage Panel opens and when its **Refresh** is pressed. Asking costs no tokens. Never on a timer.
- When the service doesn't answer, refuses the key, or the key has no such plan, the card says so and shows the last numbers it gave for that key. Numbers given for another key never show.
- Each card shows the tokens its chats used in Sink today and over the last seven days, in the viewer's own time (owner, 2026-12-20). Pointing at a count says what it is made of: new input, what was read from the model's cache, what was written to it, and output. A sign-in's tokens are those of the account signed in now; tokens used on another account count for that account. A provider whose service reports no plan (a local model server, LiteLLM) gets a card once its chats used tokens in the last seven days, with its tokens only.
- Tokens are counted as the harnesses report them: Claude Code per model (its subagents and roles included, each counted for where it went), Codex per chat, Pi per model call. dsh and added harnesses report none. Use outside Sink is not in these counts, and the first turn after Sink starts counting a chat that existed before only sets where counting starts.

## Changed files

- Each reply lists the files its turn created, changed or deleted, with + and − line counts. The counts compare each file as it was before the turn with the file as it was when the turn ended.
- A reply's list of changed files shows at the bottom of the reply when the turn ends. A turn that changed no files shows no list.
- A reply's list of changed files is headed **Files changed**, with the number of files and the turn's total + and − line counts.
- A reply's list of changed files shows the first 3 files. A line gives the number of more files. One click shows them in place.
- Each file in a reply's list of changed files shows its folder and its name, with the + and − line counts right after the name. A created file and a deleted file say so.
- A reply's list of changed files offers **Undo turn** (see "Undo turn").
- While the Changed Files Panel is in the layout and its place is shown, a reply has no list of changed files (see `LAYOUT.md`). The reply still offers **Undo turn**.
- The Changed Files Panel lists every file that the active session's agents changed, with + and − line counts. The counts compare each file as it was before the session's first change to it with the file as it is on disk now.
- Clicking a deleted file in a list of changed files shows the file's last content before the deletion, read-only, in the Code Editor.
- + and − line counts are worked out only for files shown on screen.
- Files that Git ignores, such as dependencies and build output, never appear in a list of changed files.
- Clicking a changed file opens the file in the Code Editor, with the change highlighted in color.
- While the Code Editor is Off, changed files are grayed out and say to turn on the Code Editor.
- A change is credited to an agent or a session only when Sink can tell for sure. A change that Sink can't credit for sure appears in no list of changed files.
- Changed files and **Undo turn** work while the Git Module is Off.
- For a session that works in a worktree, changed files and **Undo turn** cover the files in that worktree.

## Undo turn

- **Undo turn** reverses one agent turn.
- Where the harness has its own undo, **Undo turn** uses the harness's undo and follows the harness's rules. The harness's undo may also take back part of the conversation.
- Where the harness has its own undo, Sink's own undo also reverses the turn's file changes that the harness's undo didn't reverse, as far as Sink tracked them for sure (below).
- Where the harness has no undo of its own, **Undo turn** uses Sink's own undo.
- Sink's own undo reverses the file changes that Sink tracked for sure: those the harness reports as its agent's own edits.
- Sink's own undo leaves a file that a command wrote alone, because Sink can't tell it from the user's own work (`DECISIONS.md`, "What counts as changed by the agent"). It never touches files that Git ignores.
- Sink's own undo brings back files the turn deleted, and removes files the turn created.
- Sink's own undo never discards unrelated work, such as the user's own edits made since.
- **Undo turn** also puts each branch that the turn moved back where the branch was before the turn, from the turn's branch record.
- **Undo turn** skips a branch that moved again since the turn, by the user, another session or a later turn, and never moves that branch.
- **Undo turn** skips a branch whose commit from before the turn no longer exists, and never moves that branch.
- Before each turn, Sink makes a branch record of the session's repository.
- Sink keeps a branch record only as long as its turn can still be undone.
- Sink's own undo skips a file changed again since the turn, by the user or by a later turn, and never overwrites that file.
- **Undo turn** asks first. The Undo turn dialog lists the files and branches that Sink's own undo will change, and the files and branches that Sink's own undo will skip.
- After **Undo turn**, the Chat says which files and branches were skipped, and the turn's reply shows that the turn was undone.
- **Undo turn** is grayed out while the session is working, also while only its subagents still work in the background, and in a read-only session.
- When the harness goes on with a reply by itself, such as after a background subagent, what it changes then belongs to the same turn: it joins the list of changed files and **Undo turn**. A turn that was undone before can then be undone again, for the new changes.

## Hand off

- **Hand off** moves a task to a new session with another harness.
- **Hand off** is grayed out while the session is working.
- Sink builds the handoff without calling any agent: the user's prompts from the session, the list of changed files, and the agent's last reply.
- The handoff opens in a Blank Chat with the other harness, ready to edit before sending.
- The new session works in the same folder as the original session: the project's folder or the same worktree.
- When the handoff is sent, the new session starts with a link to the original session, and the original session gets a link to the new session.

## Steps Panel

- The Steps Panel shows the steps of every turn in the active session, in order, from the first turn to the newest.
- A line separates the steps of one turn from the steps of the next.
- Steps in the Steps Panel follow the same rules as steps in the Chat.
- **Steps shown while working** and **Steps shown after a turn** apply only to the Chat. The Steps Panel always shows every step.
- The Steps Panel follows the newest step only while the Steps Panel is scrolled to the bottom. A **Jump to latest** button returns to the bottom.
- Clicking the number of steps in the Chat stops the Steps Panel from following the newest step.
- Sending a message returns the Steps Panel to the bottom.
- The Steps Panel remembers its scroll position for each session.
- While the active session has no steps, or the Chat shows a Blank Chat, the Steps Panel says so.

## Agent Activity

- The Agent Activity Panel lists every working session across all projects: its project, harness icon, model and name, what the agent is doing now, and how long the turn has been going.
- The model stands next to the project, with its provider; a long one is cut short. Hovering shows the harness's name and the whole model name. While Sink doesn't know the model, the harness's name stands there (owner, 2026-12-24).
- For each working session, the Agent Activity Panel shows the files the current turn has changed so far, with + and − line counts. They take one row: the file changed last first, as many as fit, then how many more ("+5 more"), without a dropdown. Hovering over that lists the rest. A name too long for the row is cut short, never its counts (owner, 2026-12-28).
- For each working session, the Agent Activity Panel shows the working sign as a line in the harness's color.
- The Agent Activity Panel also lists what's waiting for the user, such as approvals.
- A session with a turn in progress outside Sink shows in the Agent Activity Panel as working outside Sink, with no further detail.
- Clicking an entry in the Agent Activity Panel opens its session.
