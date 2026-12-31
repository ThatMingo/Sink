# Sink — Git

How the Git Module shows the working folder's repository and acts on it, and how worktrees work. Terms are defined in `TERMS.md`.

> Each feature's scope is tagged in `FEATURES.md`.

## Basics

- The Git Module works on the repository that holds the working folder, even when that repository starts in a folder above the project folder.
- Apart from branch records (see `CHAT.md`), agent remotes and the branches that Sink's worktrees were made from, Sink keeps no Git state of its own. Git's state lives only in the repository.
- A change made outside Sink, by another app, the Terminal or an agent, shows in Sink by itself, without polling. A branch switched in another app is switched in Sink too.
- Sink uses the user's own Git settings and Git logins, apart from the GitHub login for GitHub remotes (see "GitHub").
- Apart from the GitHub login, Sink never asks for, shows or stores Git passwords, tokens or keys.
- Turning the Git Module Off removes Git only from Sink's screens. The repository stays untouched, and agents still use Git through their harness.
- When Git refuses or fails an action, Sink shows Git's own message.

## No repository

- While the project folder isn't in a Git repository, the Git Panel says so and offers **Initialize repository**.
- **Initialize repository** makes the project folder a Git repository and changes nothing else in the folder.

## Status

- The Git Panel shows the current branch and the changed files.
- Staged files and unstaged files are listed apart.
- Clicking a changed file opens the file in the Code Editor, with its changes highlighted in color.
- While the Code Editor is Off, changed files in the Git Panel are grayed out and say to turn on the Code Editor.
- The number of changed files, staged, unstaged and new together, shows on the Git Panel while the Git Panel is shown in full, shown as icon, or a background tab whose place is shown. At zero, no number shows.
- While the Git Module is On, File Explorer marks each changed file with a letter after its name: **M** modified, **A** added, **U** new. A folder that holds changed files is marked too.
- Deleted files have no row in File Explorer. Deleted files show only in the Git Panel.
- The Git Panel marks each changed file with the same letters, and each deleted file with **D**.
- Sink watches the repository only while the Git Panel is shown in full, shown as icon, or a background tab whose place is shown, or while File Explorer is shown in full. When watching starts again, Git catches up at once.

## Actions

- **Stage** and **Unstage** work on one file, on several files, or on all changed files.
- **Commit** saves the staged files with a message the user types.
- **Write commit messages with** is a Git Module option: **Active session**, the default, or one of the OpenAI-compatible or Google-format providers in Settings → Providers, with one of the provider's models (see `PROVIDERS.md`).
- With **Active session**, **Write message** sends the active session's agent a request for a commit message, as a normal message in that session. The agent's reply fills the commit message box, ready to edit.
- With **Active session**, **Write message** is grayed out while no session is active, while the active session's harness isn't connected, and while the active session is working.
- With a provider, **Write message** sends the staged changes to the provider's model and fills the commit message box with the model's answer, ready to edit. No session and no harness are used.
- With a provider, **Write message** is grayed out while no file is staged and while the provider can't be reached, and says why.
- When the staged changes are too large for the model, **Write message** says so and writes nothing.
- **Create branch** makes a new branch from the current branch and switches to it.
- **Switch branch** lists the repository's branches. Choosing one switches to it.
- **Switch branch** has a search field that narrows the list by branch name.
- **Switch branch** also lists the remote branches. Choosing a remote branch switches to the local branch with the same name. When there is no such local branch, Sink first makes one, linked to the remote branch.
- In **Switch branch**, a branch that a worktree has checked out is grayed out and names the worktree.
- Switching branches in a folder where an agent is working asks first. The dialog says that the switch changes the files the agent is working on.
- **Discard changes** on a file throws away the file's changes since the last commit. It asks first and says that it can't be undone.
- **Discard changes** on a new file deletes the file for good. It asks first here too.
- **Fetch** checks every remote for new commits and changes no files.
- **Pull** brings the new commits of the current branch's remote branch into the current branch.
- **Push** sends the current branch's new commits to the current branch's remote branch.
- Pulling or merging in a folder where an agent is working asks first. The dialog says that the pull or merge changes the files the agent is working on.
- **Stash** puts all uncommitted changes aside. The Git Panel lists the stashes.
- Each stash can be applied back or deleted. Deleting a stash asks first.
- Applying a stash is grayed out while the working folder has uncommitted changes, and says to commit or stash them first.
- **Merge** lists the repository's branches. Choosing one brings that branch into the current branch.

## Remotes

- The Git Panel lists the repository's remotes, each with its name and address.
- **Add remote** asks for a name and an address. The first remote of a repository gets the suggested name `origin`.
- **Add remote** refuses a name that another remote of the repository already uses.
- **Add remote** also offers **Create on GitHub**. **Create on GitHub** asks for the repository's name and whether the repository is private or public, creates an empty repository on GitHub with the GitHub login, and adds the repository as a remote. The remote's name follows the same rules as **Add remote**.
- **Create on GitHub** pushes nothing.
- **Create on GitHub** is grayed out without the GitHub login, and says to log in to GitHub.
- When GitHub refuses to create a repository, such as for a name that's already taken, Sink shows GitHub's own message.
- **Change address** changes the address of one remote.
- **Remove** takes one remote out of the repository. Removing a remote changes no files, no local branches and no commits.
- **Add remote** and **Change address** refuse an address with a password, token or key inside it, and say why.
- A remote's address shows without any password, token or key inside it, also for a remote added outside Sink.
- **Fetch**, **Pull** and **Push** are grayed out while the repository has no remote, and say to add a remote.
- **Pull** is grayed out while the current branch has no remote branch, and says to push first.
- The number of commits waiting shows next to **Pull** (on the remote, not here yet) and next to **Push** (here, not on the remote yet). No number means none. The number for **Pull** is as of the last **Fetch**.
- When the current branch has no remote branch, **Push** uses the repository's only remote. While the repository has more than one remote, **Push** asks which remote to use.
- The first **Push** of a branch makes a remote branch with the same name and links the current branch to it.

## Clone

- The **+** in the Project–Sessions Panel offers **Clone repository** while the Git Module is On. It asks for the repository's address and a folder name, which follows the address until the user types another.
- **Clone** copies the repository into a new folder in the projects folder, links it as a project and makes it the active project. The repository's address becomes the remote `origin`.
- For an address on GitHub, **Clone** uses the GitHub login. Without it, and for every other address, it uses the user's own Git logins.
- **Clone** refuses a folder name that already exists, an address with a password, token or key inside it, and anything that isn't the address of another computer.
- While Git works, the dialog says how far it is. **Cancel**, closing the page or a lost connection stops the clone.
- A failed or stopped clone leaves nothing behind. The dialog stays open after a failure and shows Git's own message.

## GitHub

- **Log in to GitHub** is in Settings → General. It opens GitHub's own sign-in in the same browser tab, and GitHub sends the user back to Sink.
- **Log in to GitHub** uses a GitHub App that belongs to the user. There is no GitHub App shared by all Sinks (owner, 2026-12-24).
- Without a GitHub App, Settings → General shows **Set up GitHub** instead. It opens GitHub's own form in the same browser tab, already filled in. The user creates the App, chooses the repositories, approves the login, and comes back to Sink logged in. Sink keeps the App in its own folder, which agents can't read, and doesn't keep the App's private key.
- For an App made this way, Settings → General also offers **Choose repositories**, which opens GitHub, and **Remove GitHub App**. Removing asks first, ends every GitHub login in this Sink, and leaves the App on GitHub.
- A GitHub App in the server's settings (`docs/DEPLOY.md`, "GitHub login") wins. Sink then offers neither **Set up GitHub** nor **Remove GitHub App**.
- Sink asks GitHub only for access to the user's repositories, including creating new repositories.
- Sink keeps the GitHub login on the server, encrypted, in its own folder, which agents can't read. Sink never shows the GitHub login.
- Each Sink login has its own GitHub login.
- After the user logs in, Settings → General shows the GitHub account's name and offers **Remove**. **Remove** deletes the GitHub login.
- **Fetch**, **Pull** and **Push** use the GitHub login only for the project's agent remotes (owner, 2026-12-26). For every other GitHub remote, and without the GitHub login, they use the user's own Git logins.
- When **Fetch**, **Pull** or **Push** fails because GitHub wants a login for a remote that isn't an agent remote, the message names the remote and **Allow agents**.
- While there is one GitHub login, commits made in Sink are from that GitHub account: its name, and GitHub's no-reply address. A name or address in the user's own or the project's Git settings wins. Without either, Sink says how to set one.
- Agents' Git commands reach GitHub with the GitHub login, through Sink, only for the project's agent remotes.
- An agent's first push of a branch through Sink links the branch to its new remote branch, the same as the first **Push** in the Git Panel.
- A GitHub remote becomes an agent remote when the user brings the repository in with **Clone**, adds the remote with **Add remote** or **Create on GitHub**, or allows the remote with **Allow agents**.
- The Git Panel marks each GitHub remote that isn't an agent remote, such as a remote that an agent or another app added, and offers **Allow agents**.
- **Change address** keeps an agent remote an agent remote. A remote whose address changes outside the Git Panel stops being an agent remote.
- **Remove** on a remote also ends the remote's agent access.
- Agents' Git commands to a GitHub remote that isn't an agent remote get no GitHub login. When Sink can tell for sure, the reply says so and names **Allow agents**.
- Agents get the GitHub login of the Sink user who cloned the repository, or added or allowed the remote. dsh is one program for every project, so its Git commands reach the agent remotes of every project.
- Agents' Git commands can read public repositories on GitHub without the GitHub login.
- Sink never gives the GitHub login to agents.
- Agents reach GitHub only with the GitHub login. Agents never use the user's own Git logins, such as SSH keys or saved Git passwords.
- Sink adds no approval just for pushes. An agent's push goes through the session's normal approvals (see `CHAT.md`).
- When an agent's command fails because the GitHub login is missing or refused, and Sink can tell for sure, the reply says so and names **Log in to GitHub**.

## History

- **History** lists the current branch's commits, newest first, each with its message, author and time.
- Clicking a commit lists the files it changed. Clicking one of those files opens that change in the Code Editor, read-only.
- History is read-only.

## Merge conflicts

- When a pull, a merge or applying a stash ends with conflicts, the Git Panel lists the conflicted files.
- Clicking a conflicted file opens it in the Code Editor. Each conflict offers **Keep mine**, **Keep theirs** and **Keep both**.
- While the Code Editor is Off, conflicted files are grayed out and say to turn on the Code Editor.
- A conflict that **Keep mine**, **Keep theirs** and **Keep both** can't resolve, such as in a binary file, a deleted file or a renamed file, shows in the list with the reason, and says to resolve the conflict in the Terminal Panel.
- A conflicted file counts as resolved when no conflict is left in the file. Sink stages each resolved file, and only a file that Git has in conflict.
- **Commit** is grayed out while conflicts are left, and says why. When every conflict of a merge or pull is resolved, **Commit** finishes the merge or pull.
- When every conflict of an applied stash is resolved, the changes stay uncommitted and the stash stays in the list.
- **Abort** stops the merge, pull or stash apply, and returns the repository to how it was before. After an aborted stash apply, the stash stays in the list.

## Worktrees

- **Show worktrees** is a Git Module option, Off by default.
- While **Show worktrees** is Off, Sink offers no way to make a worktree. Worktrees that already exist still show.
- While **Show worktrees** is On, the **+** on a project also offers **New session in a worktree**.
- **New session in a worktree** is grayed out while the project folder isn't in a Git repository, and says why.
- While the Git Module is Off, **New session in a worktree** is grayed out and says to turn on the Git Module. Sessions that already work in a worktree keep working there.
- **New session in a worktree** asks for a harness and a name, with a suggested name. Sink makes a worktree from the project's current branch, on a new branch with that name, and shows a Blank Chat in it.
- Sink keeps the worktrees it makes in a folder Sink manages, outside the project folder.
- A worktree that Sink made belongs to the project it was made from. A worktree made outside Sink belongs to the project whose folder is nearest to the repository's top folder.
- A worktree's sessions show under the project the worktree belongs to, and each of those session rows shows the worktree's name.
- When several projects share one repository, each of those projects' Git Panels lists all of the repository's worktrees, and marks the ones that belong to another project.
- The Git Panel lists all of the repository's worktrees, including worktrees that agents or other apps made. A worktree that Sink didn't make is marked as made outside Sink.
- Each worktree offers **Merge**, **Delete** and **Reveal in Finder**. The same rules apply to worktrees made outside Sink.
- Sink lists the repository's worktrees only while the Git Panel is shown in full or Settings → Storage is shown.
- Sink remembers the branch that each worktree Sink made was made from.
- **Merge** on a worktree that Sink made brings the worktree's branch into the branch the worktree was made from.
- **Merge** on a worktree made outside Sink, or on a worktree whose original branch no longer exists, asks which branch to merge into.
- **Merge** on a worktree is grayed out while the folder where the branch to merge into is checked out has uncommitted changes, and says why.
- A worktree merge that ends with conflicts follows the merge conflict rules (see "Merge conflicts").
- **Merge** on a worktree is grayed out while the worktree has uncommitted changes, and says to commit them first.
- After a worktree is merged, Sink offers to delete the worktree, and says that nothing is lost because the work is merged.
- **Delete** removes the worktree's folder and keeps its branch. A worktree whose branch is merged has that branch deleted too.
- **Delete** asks first. The dialog lists the uncommitted changes and unsaved files that will be lost, the running work in the worktree that will stop, such as Terminal shells, Run commands and test runs, and the sessions that become read-only sessions.
- **Delete** on a worktree that belongs to another project is grayed out, and names that project.
- **Delete** is grayed out while a session is working in the worktree. Sink can't know in which folder an agent works at the moment, so any session that works in the repository counts.
- When Git can't look into a worktree, Sink never takes that for "no changes": **Merge** is grayed out and says so, and **Delete** warns that uncommitted changes may be lost.
- The sessions of a deleted worktree stay in the tree as read-only sessions, with their session copies.
