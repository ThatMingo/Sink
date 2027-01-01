# Changes

What is new in each version of Sink, in plain words. What is coming in the next one: [`changes/`](changes/). How a version is released: [`docs/RELEASES.md`](docs/RELEASES.md).

## 0.2.0

Bring the chats from your own computer into Sink, and move them from one Sink to another. After the update you don't have to do anything by hand.

**Moving chats**

- **Import chats from your computer.** Right-click a project, press **Import chats…**, choose Claude Code, Codex or Pi and its folder, and tick the chats you want. Only those are sent to Sink, and you go on with them there. Put the project's files into Sink first: a chat holds the conversation, not the files.
- **Take a chat to another Sink.** Right-click it and press **Export for another Sink…**. In the other Sink, press **Import chats…**, then **Choose exported file…**. It works for Claude Code, Codex and Pi.
- **A chat can hold passwords** and whole files that the agent saw, and they come along. Give an exported file only to people who may see all of it.
- Both work on a computer, not on the phone. More: [Moving chats](https://github.com/ThatMingo/Sink/blob/master/docs/help/moving-chats.md).

**The Chat**

- **Click a file name in an agent's reply to open the file.** A name in code style, such as `player.gd`, is a link when that file is in the project. It works on the phone too.
- **Codex chats on a model from your providers no longer go missing.** They could be gone from the list while another Codex chat was open.
- **More room in a helper's chat:** **Back to chat** stands in the same row as the search button and the x. The name of the chat that asked stands in quotation marks, on the phone too.
- Links whose address stands further down in the text (`[text][1]`) work.
- Code in a sentence keeps what stands between `<` and `>`, such as `Array<String>`.
- A subagent's page no longer hides the x at the top of the Chat.

**Updates**

- **What's new:** after an update, a window shows once what changed. Settings → General → **What's new** opens it at any time, and a switch there stops it from opening by itself.

**First steps**

- While you have no provider yet, Settings → Providers shows the card to add one right away.
- The model button opens the list of models directly when the chosen model has no thinking levels.
- **Compare capabilities** in Settings → Harnesses scrolls to the table it opens.
- On the phone, projects show an arrow, so you see which ones are folded.

**Behind the scenes**

- **In Running Processes each Claude Code chat is one row.** Before, it stood there twice, once without its memory. What the chat started stands below it, and stopping one of those asks first while the chat works.
- **Short light flashes in Chrome on a Mac** while an agent writes are probably gone. The likely cause is a fault in Chrome, and Sink no longer uses the effect that can set it off (a blur behind two small buttons).
- **Sink deletes its own old lists of Codex's models** once they are a day old and no program uses them. Before, each change of your models left a file behind, up to 12 MB with hundreds of models. Lists from before this update stay. If they take much space, remove them with [one command to paste](https://github.com/ThatMingo/Sink/blob/master/docs/DEPLOY.md#removing-old-copies-of-codexs-model-list).

## 0.1.1

Faults fixed, most of them found by the first people who use Sink. After the update you don't have to do anything by hand. If you use Codex with many models, you may want to free disk space once: see **Models**.

**Agents and their permissions**

- **Claude Code has its own standard instructions again.** In Sink it ran without them, for example without the rules to ask before steps that are hard to undo and to report failures honestly. New chats have them now; an older chat gets them after `/compact`. Each request gets about 2,000 tokens longer, which you may notice with a local model that has a small context.
- **Claude Code's own memory works,** as in the Terminal: it can keep notes about a project in its own folder.
- **Pi stops asking when you choose Allow everything while it works.** Before, that counted only from your next message.
- **Helper chats can follow the permissions of the main chat.** Before, they couldn't. In Settings → Harnesses, on each harness's card, set "Default permission mode when asked" to **Same as the main chat**. Until you choose it, nothing changes.
- **The message box no longer shows a new permission mode as if it already counted.** Codex, added (ACP) agents and sometimes Pi take a change only from the next turn, and the message box now says so.
- **When two providers have a model of the same name,** an agent that asks for a helper by that name now reads that none was started, and which names to use. Before, it thought that the helper had a question.

**Models**

- **Sink no longer fills the disk with copies of Codex's model list.** With hundreds of models it saved the list again with each message in a Codex chat, which could add up to many gigabytes. Now it saves it once. The old copies stay until you remove them: [one command to paste](https://github.com/ThatMingo/Sink/blob/master/docs/DEPLOY.md#removing-old-copies-of-codexs-model-list) does it and leaves your chats, settings and logins alone.
- **A Codex chat on a model from your providers no longer starts with up to 200,000 tokens.** That happened when Codex was also logged in with ChatGPT: it put every tool of your ChatGPT apps, such as GitHub or Gmail, into the first message. These chats now go without the ChatGPT apps. OpenAI's models on your ChatGPT login keep them.
- **Models that can't chat, such as Whisper on oMLX, are gone from the model lists** when the server says what they are. oMLX lists DFlash helper models as normal chat models; to hide them, turn on **Hide Helper Models** in oMLX.
- **A model name you add or remove on a provider's card reaches the agents at once.**
- **A provider that wants a key and has none now says "Key missing".** Before, it said that the key was wrong.

**Layout and programs**

- **Save in Edit Layout always saves.** It could say "The same part of the layout changed on another device", again and again, although no other device was open. If another window really changed the same part, the last Save counts.
- **A program you stopped can be started again right away.** Its port could still be taken for a moment. Also, in rare cases a running program was missing in Running Processes.

**Small things on the screen**

- In a narrow Sidebar or Right Bar, the icons and the Settings gear stand in the middle.
- In Sink installed as an app, every empty place in the top row moves the window, and a double-click there works as in other windows.
- The scroll bars in Settings are at the edge, not beside the switches.
- The view buttons at the top right no longer touch the window's edge, the search button and the x at the top of the Chat are the same size, and the Files Panel keeps the same distance from its edge as the other Panels.
- With no harness installed, the message box no longer names a permission mode of Pi, and in Settings → Harnesses **Available to install** comes before the settings for helpers.
- In Settings → General, "Tell me about new versions" is now called **Check for updates** and does the same. The version there is just the number, such as "0.1.1".
- The help pages say more exactly what Undo takes back, and which agents use the numbers in Settings → Models.

## 0.1.0

The first public version. It is early: use it, but expect faults and changes. Sink is a web app for working with coding agents. You run it on your own computer or server and open it in a browser.

- **One place for your agents:** Claude Code, Codex, Pi, dsh, and others that speak ACP, each with its own approvals and settings.
- **Your own models:** cloud services with a key, a Claude or ChatGPT plan, or a model server of your own. Local models work without any account.
- **A wall around the agents:** they work in a box of their own. Sink's password, your providers' keys and your chats are in another one that agents can't open.
- **A layout you make yourself,** with files, a code editor, Git, a terminal, Run, Test and Preview next to the chat.
- **On the phone too:** read along, answer and approve.

To install it, follow [the install guide](https://github.com/ThatMingo/Sink/blob/master/docs/INSTALL.md).
