# Sink — Run, Test and Running Processes

How the Run, Test and Running Processes Modules run the project and show what's running, and how Open on iPhone works. Terms are defined in `TERMS.md`.

> Each feature's scope is tagged in `FEATURES.md`.

## Run

- The Run Panel runs the project's saved commands in the working folder.
- Each project has its own list of saved commands. The list is the same in all of the project's worktrees.
- The command list sits in the Run Panel. Commands are added, edited, removed and picked there.
- One saved command is the default. **Start** runs the default command.
- Opening the command list also shows commands found in the project, such as the scripts in `package.json` and the shell scripts (`.sh`) in the project's top folder. Sink looks for them only when the command list opens.
- Picking a found command saves it to the list.
- No command starts by itself.
- Several commands can run at the same time. The Run Panel shows a strip with one entry per running command. Clicking an entry shows that command's output.
- Each running command stays tied to the folder it started in, also when the working folder changes.
- **Stop** ends the command shown in the strip and everything the command started.
- **Restart** stops the command shown in the strip and starts it again in the same folder.
- Each entry in the strip shows its command's state: starting, running, stopped, ended or failed to start.
- When a command fails to start, the Run Panel says why.
- **Start** on a command that's already running in the same folder shows the running command instead of starting it again.
- An ended or stopped command's output stays in the strip until the user closes the entry or starts the command again.
- When a command ends by itself, the Run Panel says so and shows whether the command succeeded or failed.
- The Run Panel draws only the output lines on screen, and keeps a limited number of output lines, with a limit the architects set.
- File paths and web links in the output open the same way as in the Terminal (see `TERMINAL.md`).
- The Run Panel's text size is a Run Module option (see `APP-BASICS.md`).

## Test

- The Test Panel runs the project's test command in the working folder.
- The test command is set in the Test Panel. Commands found in the project are offered there, the same way as in Run.
- **Run tests** runs the test command and shows its output.
- When the run ends, the Test Panel shows whether the run passed or failed, from the test command's result.
- When the run ends, the Test Panel shows when the run ended and how long it took.
- **Stop** ends a test run. A stopped test run shows as stopped, not as passed or failed.
- A test run stays tied to the folder it started in, also when the working folder changes.
- **Run tests** is grayed out while a test run is going in the same folder.
- When the test command fails to start, the Test Panel says why.
- The last test run's output and result stay until the next test run.
- File paths in the output open the file at the right line.
- The Test Panel's text size is a Test Module option (see `APP-BASICS.md`).
- A failed run offers **Ask Agent**. **Ask Agent** adds the failure output to the composer. Nothing is sent.
- Sink never writes or changes tests.

## Running Processes

- The Running Processes Panel lists every process Sink started that is still running: processes started by agents through their harness, by Terminal shells, by Run and by Test.
- A process that broke away from its harness program shows in Running Processes only while Sink can find the process (see `HARNESSES.md`).
- Each process shows its name, its project, its port and its RAM use.
- The Port and RAM columns can be made wider or narrower by dragging the line before their names, and the process's name gets the rest. A double-click on the line brings back the width Sink chooses. The widths stay in this browser (owner, 2026-12-31).
- The numbers update only while the Running Processes Panel is shown in full, at most once every 2 seconds.
- **Stop** ends a process.
- Next to each port, **Never let agents reach this** adds the port to the never-list (see `SANDBOX.md`).
- Stopping a process that an agent started asks first while that agent's session is working.
- Running Processes never lists processes that Sink didn't start.
- Turning the Running Processes Module Off stops no process. The processes keep running, and only the list goes away.

## Local addresses

- A local address in Run output, in Running Processes or in Preview's address field offers **Open in Preview**.
- A local address in Run output, in Running Processes or in Preview's address field also offers a **QR** button for Open on iPhone.
- The QR code holds the address as the Mac's address on the home network, so a phone on the same network can open it.
- When Sink can tell that the server accepts connections only from this Mac, the QR button says so.
- Each Module shows its own QR button. Open on iPhone needs no other Module.
