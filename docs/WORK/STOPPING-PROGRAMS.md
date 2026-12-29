# How Sink keeps and stops the programs it starts

Written 2026-12-19. Replaces the way M2 kept track of programs (an environment mark, a once-a-second look at the process list, a list on disk for crashes). Owner's rule for this: no patches on a wrong approach; redo it so it is right.

## In plain words

Every program Sink starts for you or an agent (a Terminal shell, a Run or Test command, Git, a harness) can start more programs: a dev server in the background, a helper that detaches itself, a game. **Stop** must end all of them, and so must closing a Terminal and stopping Sink.

The old way **guessed**. It looked at the list of everything running and tried to work out which programs belonged to which. Each GPT review found a new way for a program to slip past the guess (it detached too fast, the list failed to load for a moment, it cleared its settings). Patching each one never ended, because guessing can't be made exact.

The new way **doesn't guess**. Linux has a feature built for exactly this, called **control groups**. Docker and systemd use it to stop everything a container or service started. Sink now puts each program in its own control group. Everything that program starts lands in the same group, and nothing it does by accident gets it out. Stop asks Linux to end the whole group at once, and Linux says exactly when the group is empty. Sink answers "stopped" only then.

**On a Mac without Docker** there is no such feature, and no program can do this right there. So on a Mac, run Sink in Docker (Docker Desktop or OrbStack) for real work, the same as on the VPS. Without Docker, Sink still runs (for quick tests and the fake Sink): each program is its own process group, Stop ends that group, and Sink says in its log that a program which detaches on purpose is not reached.

## What changed

**Linux (the Docker image, the VPS, the future Workspace box)**

1. When Sink starts the workspace service, it makes one control group for the Workspace, `sink-workspace-<random name>`, inside its own (`server/src/workspace/cgroup.ts`), never over one that is there. It belongs to whoever holds a lock of the same name, which the system ends with its holder (review M3, finding 12; see "One record of a program's life" below). The service itself steps into `…/service` before it runs any of its own code.
2. The service starts each program in its own group inside that one, `p-<program id>` (`workspace/src/programs/containment.ts`). The program first steps into its group, says so on a private pipe, waits there for "go", and only then becomes the program. The service says "started" only after that, so nothing of a program ever runs outside its group, and a stop that came while it started means it never runs (review M3, finding 11).
3. **Stop** (Run, Test, Terminal close, Stop in Running Processes, a start Core gave up on): a polite stop to every process in the group, then after the grace time the kernel's own whole-group stop (`cgroup.kill`, Linux 5.14+). It answers once the kernel says the group is empty. Only a process stuck inside the kernel for 5 more seconds makes it answer "still running", naming the processes.
4. **Stop on one process** (Running Processes): only a process that is in the program's group right now. It answers once that process left the group.
5. **Running Processes** lists what is in each program's group, read from the kernel, not guessed.
6. **The service crashes or stops:** Sink ends everything still in the Workspace's group at once, before it says the Workspace restarted, and again before a new service starts. **Sink stops:** the service stops its programs, then Sink ends whatever is left and removes the group. Groups of a Sink that is no longer running (nobody holds their lock) are cleared by the next Sink that starts on the same machine, without asking (SINK-WEB.md); one it can't clear is said in its log.
7. Removed: the environment mark (`SINK_WORKSPACE_PROGRAM`), the once-a-second look at the process list, the crash list on disk (`leftovers.ts`, `SINK_WORKSPACE_PROGRAMS_LIST`), and every retry around a process list that failed to load. Nothing reads the process list to decide what belongs to a program any more.
8. The Docker image requires it: `SINK_WORKSPACE_CONTAINMENT=required`. If the control group can't be made, the Workspace doesn't start and the screen says why. `compose.playground.yaml` gives the container its own writable control groups (`cgroup: private`, `writable-cgroups=true`, Docker 29 or newer; the VPS has 29.10).

**Mac without Docker:** each program is its own process group (`GroupContainment`): Stop ends the group and answers once it is empty. A program that leaves its group on purpose is not reached, and a crashed service leaves its programs running. Sink says so in its log when it starts. This mode is for development and the fake Sink, not for running agents for real.

## One record of a program's life (review M3, 2026-12-19)

GPT's review of Stop and M3 (`docs/WORK/REVIEW-M3.md`, findings 1, 6, 11 and 12) found four faults with one cause: Sink kept two records of whether a program still runs (Sink's own, which forgot a program when its first process ended, and the Workspace's, which knows the whole family), and a program's life has more moments than either had. Stop was an event that could be missed, not something remembered. The control groups were right; the bookkeeping around them was replaced:

- **Three ends, each its own moment.** The Workspace's record of a program (`Program` in `workspace/src/programs/registry.ts`) has: the program itself ended (`exited`, Node's `exit`), its output closed (`closed`, Node's `close`; a helper can keep it open), and nothing it started runs any more (`gone`; looked for every quarter second, then every two seconds). Each is a message on the live connection, in that order, replayed after a reconnect (workspace protocol 2).
- **A harness's gateway pass ends when the harness itself ends** (`passes` in `server/src/agents/launch.ts`), not when its output closes: a helper holding the output can no longer keep the pass working (finding 6).
- **Run and Test follow the whole family** (`followFamily`): an entry stays running, with its Stop, until nothing the command started runs (RUN.md: "Stop ends the command shown in the strip and everything the command started"). Running Processes shows what it left under its row (finding 1).
- **Stop all** goes by the Workspace's record: after turns and harness programs, it stops every program Sink started that still runs, waits, looks again, and says what it could not stop. Sink's own short jobs (Git) are left to end by themselves while they run. Close harness stays separate (finding 1).
- **Two-step start.** The program waits in its group for "go". A stop, a time limit, a cut request or a start Core gave up on before that is remembered (`Launched.stop`), and "go" never comes, as container tools do it (runc's create and start). With process groups (a Mac without Docker) a program runs at once; a stop then ends it as soon as it can (finding 11).
- **Ownership by a lock, not a process number.** Sink holds a local socket named after its Workspace group (Linux's abstract names: no file, gone when the holder ends, also by a crash). A group nobody holds is an earlier Sink's: the next Sink holds its lock while it clears it, so two Sinks never clear one. Groups an older Sink named by its process number are still cleared the old way, once (finding 12).

## Why this design (and not the others)

- **Control groups** are the standard: Docker, systemd, Kubernetes and every Linux service manager keep programs this way. Membership is the kernel's record, not a guess, and the kernel ends a whole group at once (no race with a program that keeps starting new ones). Picked.
- **An environment mark** (what M2 had, as Jenkins does): any program that clears its environment (`env -i`, many daemons) escapes. Dropped.
- **Watching the process list**: always a race with a program that detaches and whose parent ends between two looks; and the list itself can fail to load. Dropped.
- **A "subreaper" helper per program** (orphans come back to it): needs a native helper (no new packages), still has to walk process trees, and is Linux-only anyway. Control groups do the same job better.
- **A separate container per program**: far heavier, and the Workspace box (M4) is already one container for all agents.
- **macOS**: nothing equivalent exists for normal programs (no control groups, no subreaper; its own "coalitions" are private to Apple). Running the Workspace in a Linux container is the only exact way on a Mac.

## Fits the Workspace box (M4)

SINK-ARCHITECTURE.md (version 2) plans one Workspace container that runs the workspace service as `agent`, with `init: true`. Nothing here is thrown away there: the service code stays the same. Only who makes the Workspace's control group changes: the box's start script (root) instead of Core. `workspace/start.sh` already does it: it makes `/sys/fs/cgroup/sink-workspace`, gives it to `agent`, steps into it and hands its path to the service in `SINK_WORKSPACE_CGROUP` (with `SINK_WORKSPACE_CONTAINMENT=required` it refuses to start without it). Checked in a Docker 29 container: the service ran as `agent` in the group, a program and the helper it detached were in their own group, and Stop emptied it. The box needs the same `writable-cgroups` setting. A Workspace restart already ends everything in the box. A Core restart doesn't touch the box's groups, so terminals keep running, as the plan wants.

## Limits, said plainly

- **Deliberate escape.** The agents and the service are the same user, so an agent that sets out to do it can move its own process into another of the Workspace's groups. It still stays inside the Workspace's group, which Sink ends when the service stops, and inside the container. With sudo (M4) an agent can do anything in its box; SINK-ARCHITECTURE.md section 4.1 already says that, and the box's stop still ends it.
- **Sink and its service killed together by force on Linux outside Docker** (for example `kill -9` on both): their programs keep running until the next Sink starts on that machine, which ends them, without asking (HARNESSES.md asks Stop or Keep on a Mac; the web Sink can't, SINK-WEB.md). In Docker this can't happen: the container stops.
- **A process stuck inside the kernel** in an earlier Sink's group: the next Sink says in its log that it could not end it, and tries again at its next start.
- **A program's own name (`$0`)** is now the full path of the file its name was found as (`/usr/bin/git`, not `git`), because it is started through the step into its group. The environment is exactly the one Core sent; the step adds nothing.
- **Mac without Docker**: see above.

## Hostile self-review (2026-12-19)

Tried to break it the way the M2 reviews did, across the whole class rather than the old repros. Each is a test (`workspace/test/programs.test.ts`, "everything a program starts is stopped with it") or checked in a real Docker container:

- A helper that starts a new session; one whose parent ends at once; one with an empty environment; one that keeps starting new processes: all listed as the program's, all ended by Stop, before Stop answers.
- The same after the program itself ended and Core forgot it; at shutdown; for a run to its end (Git) that left them; for one that timed out; for one Core gave up waiting for.
- A program starting new processes as fast as it can: ended at once, no race.
- One process stopped on its own: refused when it isn't the program's, ended before the answer when it is, the others keep running.
- "Ended" means ended for good (`workspace/test/really-ended.test.ts`, 2026-12-29). Linux shows two signs too early: a program with several threads looks ended once its first thread is, and an ending process leaves its group's list, and the group counts as empty, a moment before its end is complete. So Stop also looks at each process it told to end (`hasEnded` in `workspace/src/programs/processes.ts`) and answers only when that one holds nothing any more, its port included.
- A program whose group can't be made: refused, nothing of it runs. A program that isn't there or may not run: refused as before.
- The environment: exactly the one given, also with and without `PWD`.
- The service killed by force with four escaping helpers running: all gone within 0.1 seconds, before the new service answered (real Docker 29, control groups version 2, Sink as `sink` with its four powers, agents as `agent`, the same settings as `compose.playground.yaml`).
- Stop on a Run command with the same four helpers: all gone in 0.1 seconds, in the same container.
- Several Sinks, and several services in one Sink (tests), side by side: each has its own Workspace group; none ends another's.
- A process list that can't be read, a process number given out again, a group of ended processes on a Mac, a forced stop the system refuses: none of these decide anything any more on Linux. The only "still running" answer is the kernel saying the group isn't empty 5 seconds after its forced stop.

GitHub's **Docker image** check now runs the Run-and-Stop case in the real image on both runners, and checks the log says each program has its own control group.

**Second round, found by GitHub's Checks (2026-12-19).** The Checks' runners may not make control groups, so the first run of this pull request fell back to process groups and the tests of what only control groups promise failed there. Rather than skip them, the Checks now run every unit test in a container set up like Sink's own (`.github/ci/in-cgroup-box.sh`: its own control groups, writable, an init, as the runner's own user), and `SINK_WORKSPACE_CONTAINMENT=required` makes missing control groups an error, never a skip. Run that way, as a normal user, two real faults showed up, and both are fixed at their root:

- **Lost output of a program that ends at once.** The service listened to a program's output only after the step into its control group said it worked. A quick program (`git remote -v`) could end and close its output in that moment, and Node throws away output nobody listens to once a program ended: the Git panel showed no remotes now and then. Now starting a program answers as soon as it exists, whoever takes it listens to its output and its end at once, and only then waits for it to be in its group (`Launched.entered`). Test: 300 quick runs, 30 at a time, each with its exact output; it failed on the old code.
- **A group of only ended processes counted as running (process groups, no init).** Where nobody collects ended processes (a container without an init), the system still answers for their group, so Stop waited 5 seconds and said it could not end it. Now a group in which nothing runs is gone (`groupRuns`). Sink's own container has an init, so this only mattered on such a machine.
