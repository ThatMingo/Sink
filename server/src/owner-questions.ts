// Questions that a program in the agents' box asks the owner through one of Sink's own commands (package-requests.ts,
// setting-requests.ts). Every program there may ask, because asking only makes a question. A question from a chat is an
// approval in that chat, in every permission mode; any other is a question of its own. It outlives the command that
// asked, and the first answer counts.
import crypto from 'node:crypto';
import type { ApprovalOption, ApprovalRequest, Session } from '@sink/shared';
import type { SessionManager } from './session-manager.js';
import { cancelApproval, openApproval } from './sessions/approvals.js';

/** Shorter than any agent's own limit for a command that is known (Claude Code 2.1.358: 2 minutes). */
export const ANSWER_WAIT_MS = 90_000;
/** After Deny the same isn't asked again for a while: an agent that tries again and again would be a nuisance. */
const DENIED_MS = 10 * 60_000;

/** What the command prints, and the code it ends with: 0 done, 1 not, 75 not yet ("try again later"). */
export interface CommandAnswer {
  code: 0 | 1 | 75;
  text: string;
}

const OPTIONS: ApprovalOption[] = [
  { id: 'allow', label: 'Allow', style: 'harness', role: 'approve', shortcut: 'approve' },
  { id: 'deny', label: 'Deny', style: 'destructive', role: 'deny', shortcut: 'deny' },
];

/** Which chat a harness program belongs to: the marks in their environments (CHAT_MARK_ENV). */
export class ChatMarks {
  private readonly marks = new Map<string, string>();

  /**
   * A mark for one chat's harness program, so that a question shows in the chat it comes from. `keep`: the mark a
   * running program has, when that program goes on with another chat (Pi). Not a secret: a wrong one only makes the
   * question show elsewhere.
   */
  mark(sessionId: string, keep?: string): string {
    const mark = keep ?? crypto.randomUUID();
    this.marks.set(mark, sessionId);
    return mark;
  }

  sessionOf(mark: unknown): string | undefined {
    return typeof mark === 'string' ? this.marks.get(mark) : undefined;
  }
}

export type Outcome = 'allowed' | 'denied' | 'withdrawn' | { failed: string };

export interface OpenQuestion<About> {
  id: string;
  /** What it is about: the same thing asked twice is one question. */
  key: string;
  about: About;
  /** The approval in the chat that asked; null when it was asked outside a chat. */
  approvalId: string | null;
  outcome: Promise<Outcome>;
}

/** One question to ask. */
interface NewQuestion<About> {
  key: string;
  about: About;
  /** What a Deny is remembered for. */
  deny: string;
  card: Pick<ApprovalRequest, 'title' | 'systemPackage' | 'settingChange'>;
  mark: unknown;
  /** The owner allowed it. What it throws is told to the owner and to who asked. */
  allowed: () => void;
}

interface Kept<About> extends OpenQuestion<About>, NewQuestion<About> {
  settle: (outcome: Outcome) => void;
}

export interface OwnerQuestionsOptions {
  sm: SessionManager;
  marks: ChatMarks;
  /** The command, for errors. */
  command: string;
  /** Told every change of the questions from outside a chat. */
  onOutside: () => void;
  now: () => number;
}

export class OwnerQuestions<About> {
  private readonly open = new Map<string, Kept<About>>();
  private readonly deniedAt = new Map<string, number>();

  constructor(private readonly opts: OwnerQuestionsOptions) {}

  get count(): number {
    return this.open.size;
  }

  get(key: string): OpenQuestion<About> | undefined {
    return this.open.get(key);
  }

  /** The questions from outside a chat. */
  outside(): OpenQuestion<About>[] {
    return [...this.open.values()].filter((q) => q.approvalId === null);
  }

  wasDenied(deny: string): boolean {
    const at = this.deniedAt.get(deny);
    return at !== undefined && this.opts.now() - at < DENIED_MS;
  }

  ask(question: NewQuestion<About>): OpenQuestion<About> {
    const sessionId = this.opts.marks.sessionOf(question.mark);
    const session = sessionId ? this.opts.sm.store.getSession(sessionId) : null;
    const id = crypto.randomUUID();
    let settle!: Kept<About>['settle'];
    const outcome = new Promise<Outcome>((resolve) => (settle = resolve));
    const kept = { ...question, id, approvalId: session ? id : null, outcome, settle };
    this.open.set(question.key, kept);
    if (session) this.askInChat(session, kept);
    else this.opts.onOutside();
    return kept;
  }

  private askInChat(session: Session, question: Kept<About>): void {
    const { sm } = this.opts;
    void openApproval(sm, {
      id: question.id,
      harnessId: session.harnessId,
      projectId: session.projectId,
      projectName: sm.store.getProject(session.projectId)?.name ?? 'Project',
      sessionId: session.id,
      sessionTitle: session.customLabel || session.title || 'Session',
      // No turnId: the question outlives the reply that asked.
      kind: 'other',
      ...question.card,
      options: OPTIONS,
      createdAt: new Date(this.opts.now()).toISOString(),
      status: 'pending',
    }).then(({ optionId, cancelled }) => {
      if (cancelled) this.settle(question, 'withdrawn');
      else this.decide(question, optionId === 'allow');
    });
  }

  /** The owner's answer to a question from outside a chat. False: it is answered already. */
  answer(id: string, allow: boolean): boolean {
    const question = [...this.open.values()].find((q) => q.id === id && q.approvalId === null);
    if (!question) return false;
    this.decide(question, allow);
    return true;
  }

  /** The owner put a question from outside a chat away, which is no Deny: it may be asked again. */
  close(id: string): boolean {
    const question = this.outside().find((q) => q.id === id);
    if (question) this.settle(question, 'withdrawn');
    return Boolean(question);
  }

  private decide(question: Kept<About>, allow: boolean): void {
    // Settled another way at the same moment.
    if (this.open.get(question.key) !== question) return;
    if (!allow) {
      this.deniedAt.set(question.deny, this.opts.now());
      return this.settle(question, 'denied');
    }
    try {
      question.allowed();
      this.settle(question, 'allowed');
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err);
      this.opts.sm.store.recordError(this.opts.command, `${question.key}: ${why}`);
      this.settle(question, { failed: why });
    }
  }

  /** Ends a question, here by its key when something else answered it. */
  settle(which: string | OpenQuestion<About>, outcome: Outcome): void {
    const question = this.open.get(typeof which === 'string' ? which : which.key);
    if (!question || (typeof which !== 'string' && question.id !== which.id)) return;
    this.open.delete(question.key);
    question.settle(outcome);
    if (question.approvalId) cancelApproval(this.opts.sm, question.approvalId);
    else this.opts.onOutside();
  }

  /** Waits a while for the answer; undefined when it hasn't come. The question stays open after that. */
  async answerTo(
    question: OpenQuestion<About>,
    ms: number,
    gone: AbortSignal,
  ): Promise<Outcome | undefined> {
    const answered = new AbortController();
    const outcome = await Promise.race([
      question.outcome,
      pause(ms, AbortSignal.any([gone, answered.signal])),
    ]);
    answered.abort();
    return outcome;
  }
}

/** Waits, at most until `gone`. */
export function pause(ms: number, gone: AbortSignal): Promise<undefined> {
  return new Promise((resolve) => {
    const end = () => {
      clearTimeout(timer);
      gone.removeEventListener('abort', end);
      resolve(undefined);
    };
    const timer = setTimeout(end, Math.max(0, ms));
    gone.addEventListener('abort', end);
    if (gone.aborted) end();
  });
}
