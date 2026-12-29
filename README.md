# Sink

*Everything but the kitchen sink.*

**One comfortable place for your coding agents, on your own computer or server.**

Claude Code, Codex and Pi normally run in a terminal. Sink gives them a real chat in your browser, side by side, with your projects, files and Git around it. You bring your own plan, key or local model.

![Sink on a computer: a chat with an agent, and chats with Claude Code, Codex and Pi in the list of projects](docs/images/chat.png)

*The pictures show Sink with made-up projects and a demo model.*

## What it does

- **Several agents, one look:** Claude Code, Codex, Pi and dsh, and others that speak ACP. They can also ask each other: "let Codex check this".
- **Your own models:** a Claude or ChatGPT plan, a key from a service such as OpenRouter, or a model server at home. Local models work without any account.
- **A chat made for agents:** what they did is folded into one line, they can ask you before a step, and you can undo the file edits of one turn.
- **The tools around it:** files, a code editor, a terminal, Git, running and testing, and a preview of the web page you are building. Move them where you want them, or turn them off.
- **On the phone too:** start something at the desk, answer the agent from the sofa.
- **Agents in a box of their own:** they work apart from Sink's passwords and keys, and reach your home network only where you allow it.
- **Yours:** no Sink account, and Sink doesn't track you. It keeps your chats on your machine. What you write goes to the model you choose, and the agents are programs of their own: [Claude Code](https://code.claude.com/docs/en/data-usage) and [Codex](https://learn.chatgpt.com/docs/config-file/config-advanced), for example, send usage data to their makers unless you turn that off in their own settings.

<img src="docs/images/phone.png" alt="The same chat on a phone" width="260">

## Install

You need two things:

- **One computer.** Any one of these will do: a Mac, a Linux computer or server, or a Windows computer (with WSL 2, a small Linux that Windows brings along). On Windows one person has Sink running; we haven't tested it there ourselves.
- **Docker** 29 or newer on it.

It takes about 15 minutes, most of it downloading.

**[Install Sink](docs/INSTALL.md)**, step by step. An agent can do it for you too: send it that page.

After that:

- [How to use Sink](docs/help/README.md)
- [Updates, backups and problems](docs/KEEP-RUNNING.md)

## Good to know

- **Sink is young** (version 0.1). Use it, but expect faults and changes, make backups, and keep your projects in Git.
- **One Sink is for one person.** All agents in it work as the same user and can read each other's sign-ins. Several people? Each one runs their own Sink.
- **Don't open it to the whole internet without need.** The guide shows how to reach it from other devices through a private network.

### Using a Claude plan

Anthropic hasn't confirmed that Sink's **Log in** button for Claude Code, or using a Claude plan together with other providers' models in one chat, is allowed under [its rules](https://code.claude.com/docs/en/legal-and-compliance). What the rules clearly allow is signing in through Claude Code itself: run `claude` in Sink's Terminal and follow its steps. An Anthropic key in **Providers** works without a plan.

### New versions

About once a day, while Sink is open in a browser, it asks GitHub whether there is a newer version. GitHub sees the internet address Sink runs at, and nothing about you. You can turn this off in Settings → **General**. What is new is in the [changelog](CHANGELOG.md).

## Bugs and ideas

[Open an issue](https://github.com/ThatMingo/Sink/issues/new/choose). There is a short form for a fault and one for an idea. Everyone can read it, so leave out keys and passwords.

A security problem? Please [report it privately](https://github.com/ThatMingo/Sink/security/advisories/new) instead.

Want to change the code? Start with [`AGENTS.md`](AGENTS.md). It is written for agents and works for people.

## License

[Apache License 2.0](LICENSE). What Sink uses from others is in [`THIRD-PARTY.md`](THIRD-PARTY.md).

Sink isn't made, supported or approved by Anthropic, OpenAI or the makers of the other agents.
