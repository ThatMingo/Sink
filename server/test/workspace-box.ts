// A workspace service as Docker runs it in its own box (docs/WORK/M4-PLAN.md): apart from Sink, so it and its
// programs go on when Sink goes. For tests of what outlives Sink.
import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import { workspaceEntry } from '../src/workspace/local.js';
import { RemoteWorkspace, type RemoteWorkspaceOptions } from '../src/workspace/remote.js';
import { freePort } from './free-port.js';

export const PROGRAM_ENV = { PATH: '/usr/local/bin:/usr/bin:/bin' };

export class WorkspaceBox {
  readonly log: string[] = [];
  private readonly token = crypto.randomBytes(48).toString('base64url');
  private service: ChildProcess | null = null;

  private constructor(
    private readonly root: string,
    private readonly port: number,
  ) {}

  static async make(root: string): Promise<WorkspaceBox> {
    return new WorkspaceBox(root, await freePort());
  }

  get pid(): number | undefined {
    return this.service?.pid;
  }

  start(): void {
    this.service = spawn(process.execPath, [...workspaceEntry().args, '--token-stdin'], {
      env: {
        ...PROGRAM_ENV,
        SINK_WORKSPACE_ROOTS: this.root,
        SINK_WORKSPACE_LISTEN: `127.0.0.1:${this.port}`,
        SINK_BUILD: 'theirs',
      },
      stdio: ['pipe', 'ignore', 'inherit'],
    });
    this.service.stdin!.end(this.token);
  }

  async stop(): Promise<void> {
    const child = this.service;
    this.service = null;
    if (!child) return;
    const exited = new Promise((resolve) => child.once('exit', resolve));
    child.kill('SIGTERM');
    await exited;
  }

  /** A Sink's connection to it. */
  connect(extra: Partial<RemoteWorkspaceOptions> = {}): RemoteWorkspace {
    return new RemoteWorkspace({
      url: `http://127.0.0.1:${this.port}`,
      token: this.token,
      roots: [this.root],
      build: 'ours',
      onLog: (level, message) => this.log.push(`${level}: ${message}`),
      retryMs: 50,
      steadyMs: 100,
      ...extra,
    });
  }
}

/** What a killed Sink does for its programs: nothing. */
export function killSink(sink: RemoteWorkspace): void {
  (sink as unknown as { stopped: boolean }).stopped = true;
}
