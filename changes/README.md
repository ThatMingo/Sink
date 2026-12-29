# What the next version brings

One small file for each change that people will notice, waiting for the next release. When a version is prepared, these notes move into [`CHANGELOG.md`](../CHANGELOG.md) and the files are deleted. Each change has a file of its own, so that pull requests open at the same time don't conflict.

**The file:** `changes/<few-words>.md`, for example `changes/stopped-programs.md`. In it one line, or a few:

```md
- Fixed: a program you stopped could still hold its port for a moment.
```

Start with **New:**, **Changed:** or **Fixed:**, and with **By hand:** when people must do something themselves when they update. Write for people who use Sink: what they notice, not how it was done. Links must be whole (`https://…`). A change nobody notices, such as tests or notes, gets no file.
