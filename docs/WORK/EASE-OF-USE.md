# How easy Sink is (2026-12-29)

The ease-of-use part of review D, on `master` at `2d699e5`: Sink in a real browser as someone new, on a computer and at iPhone size. **Report only: nothing in Sink was changed.** The owner picks what gets fixed.

**In short:** a new person gets from an empty Sink to a first answer without a dead end. One thing stops a stranger today, and it isn't a screen: Sink's images can't be downloaded without a GitHub login. The rest can wait.

"Must be fixed before public" holds only what publishes something private, breaks a license or rule, loses work, lets agents reach what they shouldn't, or keeps a stranger from installing Sink or getting a first answer.

## Must be fixed before public

| # | What happens | Fix | Size |
| --- | --- | --- | --- |
| 1 | **Nobody else can download Sink.** GitHub refuses all three images (`sink`, `sink-workspace`, `sink-https`) without a login; a public image asked the same way is given. Images have their own public or private switch, so check them after the repository is public. `INSTALL.md` says that a login is needed until then, but step 14 doesn't list the switch | Set the three images to public. If the new repository has another address, change it in the compose file, `INSTALL.md`, `KEEP-RUNNING.md`, the help pages and `web/src/lib/guides.ts`. Then do the install once without any login | Small, no code except the address |

## Can wait

Each point was compared with `docs/NEW DOCS/`, `DECISIONS.md` and the lists in `SINK-STATUS.md`. The numbers are those of the first version; what was decided is out, see "Left out on purpose".

### Small faults

| # | What happens | What the docs say | Size |
| --- | --- | --- | --- |
| 5 | **Nothing installed yet:** the two helper settings stand between Harness idle time and the **Install** buttons | `DESIGN.md`: **Available to install** follows right under Harness idle time then. The helper settings came later | Small. **Fixed 2026-12-30** |
| 6 | **Add provider works with an empty key,** then says "Key not valid" and "x-api-key header is required" | `PROVIDERS.md` names the status, but nothing covers a key that was never typed. The words are wrong then | Small |
| 8 | **A model server that is off:** the last message is plain, but Pi's four "Retrying" lines above it show program text | Plain words were made for the last message only | Small. **Fixed 2026-12-31** |
| 11 | **New project** and **Clone repository** say "your Sink projects directory" | The docs call it "the projects folder" | Tiny. **Fixed 2026-12-31** |

One small pull request could hold all four.

### Ideas, not faults

Sink does what the docs say here. These would be changes of the design, so they need the owner's yes. **All five are built after the owner's yes (2026-12-30);** the column "Today" tells how they were before.

| # | Today | Idea | Size |
| --- | --- | --- | --- |
| 3 | A file name in code style, such as `index.html` in Pi's reply, is plain text. File links and file names in steps open | Make it a link when that file exists in the project | Medium |
| 4 | With no provider, the page says "Add one with +" | Show the **Add provider** card right away. One click less | Small |
| 7 | **Compare capabilities** opens below the edge, so nothing seems to happen | Scroll to it | Small |
| 9 | The model button opens the chosen model and its level first, then the list. Without levels the first step holds one row | Open the list directly then. One click less | Small |
| 10 | On the phone a folded project has no arrow and no number, so it looks empty | Show the arrow, as on the computer (phone UI) | Small |

## Pictures

**4. No providers yet**

![The empty Providers page](ease-of-use/2-no-providers.png)

**5. The helper settings stand above Install**

![Harnesses with nothing installed](ease-of-use/4-install-below.png)

**6. Added without a key**

![Key not valid](ease-of-use/3-no-key.png)

**7. Compare capabilities, right after the click**

![Nothing seems to open](ease-of-use/5-compare.png)

**8. The model server is off**

![Four lines of program text](ease-of-use/6-retrying.png)

## What works well

- From empty to the first answer with a model server of one's own: 9 clicks. Pi was installed in 8 seconds. After each step the Chat says what is missing, with a button to it.
- What deletes something asks first. Storage says exactly what is lost.
- Pi's approval card is clear, and **Allow once** is the button that stands out.
- A hidden Chat comes back by itself when a chat is chosen.
- On the phone, starting a chat and approving a command worked.

## Left out on purpose

- **Out of the first version, because it was decided that way:** the two buttons of **New project** on the phone (`DESIGN.md` wants Create project on the left there), and the name "Model machines" (`TERMS.md`).
- **Files opens in front of the Sidebar and the Chat, with all projects.** The first version of this report called that a fault. It isn't: `SINK-WEB.md`, section 10, decided a big, Finder-like Panel in a Floating of its own, for everything in Sink. For the open project alone there is File Explorer.
- **Retry and Edit** for a sent message: on the "After public" list (the owner's choice).
- **What a harness is, next to each name:** the owner decided against it for good ([`STRANGER-LOOK.md`](STRANGER-LOOK.md), number 4).
- **The time under a reply changes after a reload:** known and parked. Seen again.

## How it was tried

- **Real:** Sink from the code, without Docker; Pi 1.12.0, installed through Sink; its approval; a model server that goes off.
- **Stand-ins:** the model's answers, and the fake harnesses for most screens. The phone was Chrome acting as an iPhone 15.
- **Not tried:** the install with Docker (two strangers did it on 2026-12-25), a real Claude or ChatGPT login, a paid key, a real iPhone, Safari, screen readers.
