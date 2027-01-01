# Files, Terminal, Run, Preview and more

Each of these is a Module. Settings → **Modules** turns them on and off and has their options.

- **File Explorer:** the project's files. Right-click for new, rename, download and delete. Drop files on it to upload; the Transfers Panel shows how far they are. **Files** is a bigger Panel for everything kept in Sink.
- **Code Editor:** edits text files. Each open file keeps its own undo and shows where you left it. Reloading the page with unsaved text asks first. If a file changed on disk while you typed, for example because an agent wrote to it, Sink never saves over it: choose **Keep my changes** or **Load from disk** above the text. **Quick open** (Ctrl+P, or ⌘P on a Mac) finds a file by a part of its name, from anywhere in Sink. If a file can't be saved by **Auto save**, the reason shows above the text and Sink tries again.
- **Terminal:** **New shell** opens one in the project's folder, in the agents' box. A shell without a running command closes after a while; how long is an option.
- **Run:** keeps the project's commands, such as `npm run dev`. Opening the list also offers the scripts it finds in `package.json`. **Start**, **Stop**, **Restart**.
- **Test:** runs the project's test command. After a failed run, **Ask Agent** puts the output into the message box.
- **Preview:** shows documents, and the web page you are building: type its address, such as `localhost:5173`. The program must run in Sink, through Run, the Terminal or an agent. The size picker shows the page as on a phone or tablet.
- **Running Processes:** what Sink, its agents and you started, with **Stop**. Drag the line before **Port** or **RAM** to make that column wider or narrower; a double-click on the line undoes it.
- **Server Stats:** live numbers of your own model servers. Turn **Server Stats** on in your server's card in Settings → **Providers**, and its Module in Settings → **Modules**. Then drag it into the layout with Edit Layout → **Add Panel**. Servers Sink knows show rows at once; change them, or make your own, in Settings → **Server Stats**. To choose a number, type a part of its name and pick it from the list. For a percentage, such as RAM in use, choose the total as **Maximum** under **Scale** and **%** as the format. With Strata, the **Activity** row shows how much of the prompt is read, then the tokens written. If you already changed your rows, **Add ready-made rows** adds it. If a server shows no numbers, look at its card in Settings → **Providers**.
- **Diagrams:** draws Mermaid diagrams in the Chat and in Preview.
