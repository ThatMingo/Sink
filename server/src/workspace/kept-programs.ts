import fs from 'node:fs';
import path from 'node:path';
import type { RunExecutionInfo, TerminalShellInfo, TestExecutionInfo } from '@sink/shared';
import { writeFileAtomic } from '../fs-utils.js';

/**
 * The programs in the Workspace box that go on when Sink stops (docs/WORK/M4-PLAN.md): Terminals, Run commands and
 * test runs. Sink writes each one down as it starts and strikes it out when it ends or is stopped, so the next Sink
 * knows which to pick up again; everything else an earlier Sink left is ended. Only with a Workspace box: a workspace
 * service that Sink starts itself takes its programs with it.
 */
export type KeptProgram = {
  /** The workspace service's name for it. */
  programId: string;
  pid: number;
} & (
  | { kind: 'terminal'; info: TerminalShellInfo; shellPid: number | null; marksSize?: boolean }
  | { kind: 'run'; info: RunExecutionInfo }
  | { kind: 'test'; info: TestExecutionInfo }
);

const KINDS = new Set(['terminal', 'run', 'test']);

function readable(value: unknown): value is KeptProgram {
  const v = value as Partial<KeptProgram> | null;
  return (
    !!v &&
    typeof v === 'object' &&
    typeof v.programId === 'string' &&
    typeof v.pid === 'number' &&
    KINDS.has(v.kind as string) &&
    !!v.info &&
    typeof v.info.id === 'string' &&
    typeof v.info.cwd === 'string'
  );
}

export class KeptPrograms {
  private readonly file: string;
  private readonly programs = new Map<string, KeptProgram>();

  constructor(
    dataDir: string,
    private readonly onProblem: (message: string) => void = () => undefined,
  ) {
    this.file = path.join(dataDir, 'workspace-programs.json');
    try {
      const list: unknown = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (Array.isArray(list))
        for (const one of list) if (readable(one)) this.programs.set(one.programId, one);
    } catch (err) {
      // An unreadable list costs only the picking up: those programs are ended like any other leftover.
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT')
        onProblem(`Sink can't read which programs to pick up again: ${String(err)}`);
    }
  }

  list(): KeptProgram[] {
    return [...this.programs.values()];
  }

  ids(): Set<string> {
    return new Set(this.programs.keys());
  }

  set(program: KeptProgram): void {
    this.programs.set(program.programId, structuredClone(program));
    this.save();
  }

  remove(programId: string | null | undefined): void {
    if (programId && this.programs.delete(programId)) this.save();
  }

  private save(): void {
    try {
      writeFileAtomic(this.file, JSON.stringify(this.list(), null, 2), { mode: 0o600 });
    } catch (err) {
      this.onProblem(`Sink can't write down which programs to pick up again: ${String(err)}`);
    }
  }
}
