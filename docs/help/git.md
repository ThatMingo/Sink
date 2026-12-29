# Git and GitHub

The Git Panel shows the branch, the changed files, and buttons for the rest.

- **Commit:** **Stage** the files, write a message, **Commit**. **Write message** lets a model write it; which one is in Settings → **Modules** → Git.
- **Branches:** **Create branch**, **Switch branch**, **Merge**. **Stash** puts changes aside.
- **Discard changes** throws a file's changes away. It can't be undone.
- **Fetch, Pull, Push:** the numbers beside Pull and Push say how many commits wait.
- **Remotes** is folded at first: add, change or remove one, or **Create on GitHub**.

## GitHub login

Settings → **General** → **Set up GitHub**. GitHub opens with a form that is filled in already: create the app, choose the repositories, approve. The app belongs to you alone. **Choose repositories** changes later what Sink may use.

## Agents and GitHub

Agents can push and pull with your GitHub login, through Sink, and never see it. Only for repositories you brought in or allowed: under a remote that isn't, the Git Panel says "Agents can't push here yet." with **Allow agents**.

The same goes for your own **Fetch**, **Pull** and **Push**: they use your GitHub login only for those repositories. If a remote was there before, or you added it in the Terminal, press **Allow agents** once.

Commits made in Sink carry your GitHub account's name and GitHub's no-reply address. A name you set in Git yourself wins.

"Repository not found" for a private repository mostly means that your GitHub app may not use it: **Choose repositories**.
