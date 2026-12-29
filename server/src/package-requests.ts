// `sink-install <name>` (docs/WORK/M5-PLAN.md, part 3): a program in the agents' box asks for a Debian package, and the
// owner answers (owner-questions.ts). Nothing the box says is trusted: the name is checked here, and what the owner sees
// is made here.
import { SYSTEM_PACKAGES_MAX, checkPackageName, type PackageQuestion } from '@sink/shared';
import {
  ANSWER_WAIT_MS,
  ChatMarks,
  OwnerQuestions,
  pause,
  type CommandAnswer,
  type OpenQuestion,
} from './owner-questions.js';
import type { SessionManager } from './session-manager.js';
import type { SystemPackages } from './system-packages.js';

const MAX_OPEN = 10;
const LOOK_MS = 1_000;

export interface PackageRequestsOptions {
  sm: SessionManager;
  packages: SystemPackages;
  /** Told every change of the questions from outside a chat. */
  onQuestions: (questions: PackageQuestion[]) => void;
  waitMs?: number;
  now?: () => number;
}

export class PackageRequests {
  /** Which chat asks; Sink's other commands go by the same marks. */
  readonly marks = new ChatMarks();
  private readonly asked: OwnerQuestions<string>;
  private readonly now: () => number;

  constructor(private readonly opts: PackageRequestsOptions) {
    this.now = opts.now ?? Date.now;
    this.asked = new OwnerQuestions({
      sm: opts.sm,
      marks: this.marks,
      command: 'sink-install',
      onOutside: () => opts.onQuestions(this.questions()),
      now: this.now,
    });
    // Put on the list in Settings meanwhile: that answers the question too.
    opts.packages.onAdded = (name) => this.asked.settle(name, 'allowed');
  }

  mark(sessionId: string, keep?: string): string {
    return this.marks.mark(sessionId, keep);
  }

  questions(): PackageQuestion[] {
    return this.asked.outside().map(({ id, about }) => ({ id, name: about }));
  }

  /** The owner's answer to a question from outside a chat. False: it is answered already. */
  answer(id: string, allow: boolean): boolean {
    return this.asked.answer(id, allow);
  }

  /** Asks the owner, and waits a while for the answer and the installation. The question stays open after that. */
  async ask(typed: unknown, mark: unknown, gone: AbortSignal): Promise<CommandAnswer> {
    const read = checkPackageName(typeof typed === 'string' ? typed : '');
    if ('error' in read) return { code: 1, text: read.error };
    const { name } = read;
    const until = this.now() + (this.opts.waitMs ?? ANSWER_WAIT_MS);
    if (this.opts.packages.has(name)) return this.installation(name, until, gone);

    const question = this.asked.get(name) ?? this.question(name, mark);
    if ('code' in question) return question;
    const outcome = await this.asked.answerTo(question, until - this.now(), gone);
    if (outcome === 'allowed') return this.installation(name, until, gone);
    if (outcome === 'denied') return { code: 1, text: DENIED(name) };
    if (outcome === 'withdrawn')
      return { code: 1, text: `The question about ${name} was closed without an answer.` };
    if (outcome)
      return {
        code: 1,
        text: `The owner allowed ${name}, but it didn't work: ${outcome.failed}`,
      };
    return {
      code: 75,
      text: `The owner hasn't answered yet. The question about ${name} stays open. Go on with something else, and run "sink-install ${name}" again later to see the answer.`,
    };
  }

  private question(name: string, mark: unknown): OpenQuestion<string> | CommandAnswer {
    if (this.asked.wasDenied(name)) return { code: 1, text: DENIED(name) };
    if (this.asked.count >= MAX_OPEN)
      return {
        code: 1,
        text: `${MAX_OPEN} questions wait for the owner already. Ask again once they are answered.`,
      };
    if (this.opts.packages.count >= SYSTEM_PACKAGES_MAX)
      return {
        code: 1,
        text: `The owner's list of programs is full (${SYSTEM_PACKAGES_MAX}). One must be removed first, in Settings → Workspace.`,
      };
    return this.asked.ask({
      key: name,
      about: name,
      deny: name,
      card: { title: `Install a program: ${name}`, systemPackage: name },
      mark,
      // Settles the question through `onAdded`.
      allowed: () => this.opts.packages.add(name),
    });
  }

  private async installation(
    name: string,
    until: number,
    gone: AbortSignal,
  ): Promise<CommandAnswer> {
    for (;;) {
      const { packages } = await this.opts.packages.status();
      const now = packages.find((p) => p.name === name && !p.leaving);
      if (!now)
        return { code: 1, text: `The owner took ${name} off the list of programs meanwhile.` };
      if (now.state === 'installed' || now.state === 'part_of_box')
        return { code: 0, text: `${name} is installed, and stays after updates of Sink.` };
      if (now.state === 'failed')
        return {
          code: 1,
          text: `The owner allowed ${name}, but it could not be installed: ${now.message ?? 'no reason given.'} The owner can press Try again in Settings → Workspace.`,
        };
      const left = until - this.now();
      if (left <= 0 || gone.aborted)
        return {
          code: 75,
          text: `The owner allowed ${name}, and it is being installed. Run "sink-install ${name}" again to wait for the end.`,
        };
      await pause(Math.min(LOOK_MS, left), gone);
    }
  }
}

const DENIED = (name: string) =>
  `The owner said no to ${name}. Don't ask for it again; go on without it, or tell the owner why you need it.`;
