import fsp from 'node:fs/promises';
import type { ServerResponse } from 'node:http';
import {
  WORKSPACE_COMMAND_MAX,
  type WorkspaceDiskSpace,
  type WorkspaceDiskUsage,
  type WorkspacePorts,
  type WorkspaceProcesses,
} from '@sink/shared';
import { WorkspaceError, fromSystemError, queryValue, sendJson } from './http.js';
import { checkPath, type Roots } from './paths.js';
import { runTool } from './programs/tools.js';

/** Folder sizes, free disk space, processes and their open ports (SINK-ARCHITECTURE.md, sections 5.1 and 5.5). */

const MB = 1024 * 1024;

/** How much room a folder takes on the disk (`du -sk`, which is much faster than walking big folders). */
export async function diskUsage(roots: Roots, url: URL, res: ServerResponse): Promise<void> {
  const raw = queryValue(url, 'path');
  const { abs } = checkPath(roots, raw, { follow: false });
  await fsp.lstat(abs).catch((err: unknown) => {
    throw fromSystemError(err, raw);
  });
  // `du` answers 1 when it couldn't read some folder inside, and still prints the total of the rest.
  const stdout = await runTool('du', ['-sk', abs], {
    timeoutMs: 60_000,
    maxBytes: MB,
    okExitCodes: [1],
  });
  const lines = stdout.trim().split('\n');
  const kb = Number.parseInt(lines[lines.length - 1]?.split(/\s+/)[0] ?? '', 10);
  if (!Number.isFinite(kb)) throw new WorkspaceError('failed', `du gave no size for ${raw}`);
  const answer: WorkspaceDiskUsage = { bytes: kb * 1024 };
  sendJson(res, 200, answer);
}

export async function diskSpace(roots: Roots, url: URL, res: ServerResponse): Promise<void> {
  const raw = queryValue(url, 'path');
  const { abs } = checkPath(roots, raw, { follow: true });
  const st = await fsp.statfs(abs).catch((err: unknown) => {
    throw fromSystemError(err, raw);
  });
  const answer: WorkspaceDiskSpace = {
    totalBytes: st.blocks * st.bsize,
    freeBytes: st.bfree * st.bsize,
    availableBytes: st.bavail * st.bsize,
  };
  sendJson(res, 200, answer);
}

export async function processes(res: ServerResponse): Promise<void> {
  const stdout = await runTool('ps', ['-eo', 'pid=,ppid=,rss=,args='], {
    timeoutMs: 3000,
    maxBytes: 16 * MB,
  });
  const answer: WorkspaceProcesses = { processes: [] };
  for (const line of stdout.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    if (m)
      answer.processes.push({
        pid: Number(m[1]),
        ppid: Number(m[2]),
        rssKb: Number(m[3]),
        command: m[4]!.trim().slice(0, WORKSPACE_COMMAND_MAX),
      });
  }
  sendJson(res, 200, answer);
}

/** Listening TCP ports per process, from `lsof` (it answers 1 when nothing listens). */
export async function ports(res: ServerResponse): Promise<void> {
  const stdout = await runTool('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-Fpn'], {
    timeoutMs: 3000,
    maxBytes: 4 * MB,
    okExitCodes: [1],
  });
  const byPid = new Map<number, Set<number>>();
  let pid: number | null = null;
  for (const line of stdout.split('\n')) {
    if (line.startsWith('p')) {
      pid = Number.parseInt(line.slice(1), 10);
    } else if (line.startsWith('n') && pid !== null) {
      const m = /:(\d+)$/.exec(line.slice(1));
      const port = m ? Number(m[1]) : 0;
      if (port > 0 && port <= 65535) {
        const set = byPid.get(pid) ?? new Set<number>();
        set.add(port);
        byPid.set(pid, set);
      }
    }
  }
  const answer: WorkspacePorts = {
    ports: [...byPid].map(([p, set]) => ({ pid: p, ports: [...set].sort((a, b) => a - b) })),
  };
  sendJson(res, 200, answer);
}
