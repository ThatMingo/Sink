# What Sink uses from others

Sink itself is under the [Apache License 2.0](LICENSE). It uses the work of many others, under their own licenses. All were checked on 2026-12-29. `server/test/licenses.test.ts` fails when a new package's license doesn't fit.

## Where the license texts are

- **Packages whose code is in Sink's page:** all together in one file beside the page, at `/third-party-notices.txt` of any running Sink. It is made new with every build.
- **Packages of the two boxes:** in `/app/node_modules`, each with its own license file.
- **Programs from Debian in the images,** such as Git and Squid: in `/usr/share/doc/<name>/copyright`. Their source is at [Debian](https://www.debian.org/distrib/packages). Sink runs them as separate programs and doesn't change them.
- **The optional https box:** Caddy and everything built into it, in `/usr/share/licenses/caddy`.
- **The fonts** Inter and JetBrains Mono (SIL Open Font License 1.1): beside them, in `web/public/fonts`.

## Not under MIT, BSD, ISC or Apache

Most packages are under one of those. These aren't. Sink uses each one unchanged, and its source is at the address.

| Package | License | For |
|---|---|---|
| [elkjs](https://github.com/kieler/elkjs) | EPL 2.0 (or GPL 3.0 or later; Sink uses it under the EPL) | Drawing diagrams, as a part of Mermaid |
| [web-push](https://github.com/web-push-libs/web-push) | MPL 2.0 | Notifications |
| [DOMPurify](https://github.com/cure53/DOMPurify) | Apache 2.0 or MPL 2.0; Sink uses it under Apache 2.0 | Cleaning HTML before it is shown |
| [JSZip](https://github.com/Stuk/jszip) | MIT or GPL 3.0; Sink uses it under MIT | Showing Word documents |

## Anthropic's Claude Agent SDK

Sink talks to Claude Code through the [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview). It isn't open source: it is "© Anthropic PBC. All rights reserved", under [Anthropic's terms](https://code.claude.com/docs/en/legal-and-compliance). Sink's Apache license doesn't cover it, and Sink's images don't contain it. Sink downloads it from Anthropic's npm page when Claude Code is installed, one exact version, and checks its fingerprint. Without Claude Code nothing of it is downloaded.

## The harnesses

Claude Code, Codex, Pi and dsh aren't part of Sink. Sink downloads one from its makers only when you press **Install**, and it stays under its makers' license and terms.

## Names

Claude and Claude Code are names of Anthropic; Codex and ChatGPT are names of OpenAI. The other names belong to their owners too. Sink isn't made, supported or approved by any of them. The Apache license doesn't give anybody the right to use the name Sink for something else.
