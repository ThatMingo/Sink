// Agents asking other agents (docs/WORK/ASK-ANY-AGENT-PLAN.md, part 1). An agent (the boss) asks through Sink's door
// (agent-door.ts); Sink opens a normal chat on the other agent (a helper chat) in the same project and hands its answer
// back. What the boss may do is checked here on every call, from the chat its pass belongs to.
import { isDeepStrictEqual } from 'node:util';
import {
  type ApprovalRequest,
  type AskingSettings,
  type HarnessCapabilitiesCache,
  type HarnessId,
  hasChatSessions,
  helpersCalled,
  modelDisplayName,
  modelEffortLevels,
  modelProviderLabel,
  newChatModel,
  permissionModeGroupsFor,
  pickPermissionModes,
  type Session,
  SIGN_IN_PROVIDER,
  type Turn,
  type TurnUserMessage,
  finalReply,
} from '@sink/shared';
import {
  AgentDoor,
  type AgentTool,
  type AgentToolAnswer,
  type AgentToolCall,
} from '../agent-door.js';
import { type Freedom, FREEDOMS } from '../connectors/types.js';
import { helpPagesFolder } from '../help-pages.js';
import type { SessionManager } from '../session-manager.js';
import { StoreError } from '../store.js';
import { answerOf, questionWords } from './helper-questions.js';
import type { ActiveTurnState } from './helpers.js';
import type { AskedBy } from './send.js';

/** The most models named for one agent in the whole list; asking for that one agent gives them all. */
const MODELS_SHOWN = 25;
/** How much of an unfinished reply a boss is shown: enough to see what the helper is at. */
const LATEST_WORDS = 400;
/** The longest name of a helper: it stands on one line of the chat list. */
const NAME_CHARS = 60;
/** The most earlier helpers named to a boss that starts a new one; check_helper names them all. */
const EARLIER_SHOWN = 10;

/**
 * What an agent reads first. It names the agents, or a model asked to "ask Claude Code" doesn't see that these tools do
 * that and starts the program in its shell (Codex did, 2026-12-23), where the owner can't see, answer or stop it.
 */
function askingWords(names: readonly string[]): string {
  const here = names.length ? `: ${names.join(', ')}` : '';
  return `Sink runs several coding agents for one owner${here}. With these tools you can hand a task to another agent and get its answer. When the owner wants another agent or its model to do something, use them, even if that agent's program is installed here: work you give it in a shell is out of the owner's sight, and they can't answer or stop it. Each helper costs the owner usage, so ask when it helps the task or the owner wants it.`;
}

/** For a chat that no other agent works for. */
const IN_SINK = 'You run in Sink, an app for coding agents.';

/** What a helper can't know from its task alone (owner, 2026-12-31). It stands first: Claude Code reads 2,048 characters. */
const HELPER_WORDS = ` In this chat you are a helper: another agent gives you a task, and your final answer is all it gets of your work. So put everything it needs there, also limitations, what you didn't test and problems that stay open. An answer to a question of yours can take hours. If you can do the work well without it, go on, say what you assumed, and put the question at the end of your final answer. This is not about permissions: never work around one you don't have. The owner can write to you here too.`;

/** Where agents have a box of their own (docs/WORK/M5-PLAN.md, part 3). */
const INSTALLS =
  ' Need a Debian package that is missing here? Run "sink-install <package>" in your shell: the owner is asked, and what they allow stays installed. What "sudo apt install" installs is gone after the next update of Sink.';

/**
 * Where the help pages are, for the one who has a question about Sink (docs/WORK/HELP-PAGES-PLAN.md), and what an agent
 * can do when the owner wants Sink itself changed (setting-requests.ts). `asks`: Sink's commands are there.
 */
const helpPages = (folder: string, asks: boolean) =>
  ` Sink's help pages are in ${folder}, starting with README.md. Read them only when the owner asks how something in Sink works, wants something made for Sink itself, such as a theme, or wants Sink changed. You can't change Sink's settings yourself. ${asks ? 'For its text sizes, light or dark, corners and themes, run "sink-settings" in your shell: it asks the owner. For anything else, say where to click.' : 'Say where to click.'}`;

/** For a chat whose agent may not ask others. Codex shows its model what a server says only when it has a tool too. */
const HELP_TOOL: AgentTool = {
  name: 'sink_help',
  title: "Sink's help",
  description:
    'Says where the help pages of Sink are, the app you run in, and what you can ask the owner to change in it. Only for questions about Sink itself.',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  annotations: { readOnlyHint: true, openWorldHint: false },
};

const TOOLS: readonly AgentTool[] = [
  {
    name: 'list_agents',
    title: 'List agents',
    description:
      'Lists the agents you can ask for help with ask_agent, with their models. Name one agent to see all its models and their effort levels.',
    inputSchema: {
      type: 'object',
      properties: { agent: { type: 'string', description: 'Only this agent, in full.' } },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'ask_agent',
    title: 'Ask an agent',
    description: `Gives a task to another coding agent (Claude Code, Codex, Pi or one the owner added) and waits for its answer. The helper works in the same project folder as you, in its own chat, which the owner can watch, answer and stop. It sees only the task you write, not your conversation, so put everything it needs in it. You both change the same files: don't work on the same ones at the same time. A long task answers "still working"; then call check_helper until it is done. If your reply ends before that, the answer comes to you as a message. A new helper knows nothing of what other helpers did. To go on with one you asked before, which still knows its work, give its name as helper. The owner sets how many can work for you at once and, in Settings → Harnesses, what a new helper may do without asking: you can't choose that.`,
    inputSchema: {
      type: 'object',
      properties: {
        task: { type: 'string', description: 'What to do, with everything the helper needs.' },
        agent: { type: 'string', description: 'Which agent, from list_agents. For a new helper.' },
        name: {
          type: 'string',
          description:
            'A short name for a new helper that says what it is for, such as "Level design". You go on with it by this name, and the owner sees it in the chat list.',
        },
        helper: {
          type: 'string',
          description: 'An earlier helper to go on with, instead: its name or its id.',
        },
        model: { type: 'string', description: "One of its models. Leave out for the owner's." },
        effort: { type: 'string', description: "An effort level. Leave out for the owner's." },
      },
      required: ['task'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
  },
  {
    name: 'check_helper',
    title: 'Check a helper',
    description:
      'Waits for a helper that is still working and gives its answer. Without a name it lists the helpers you asked in this chat and how each is doing, without waiting.',
    inputSchema: {
      type: 'object',
      properties: {
        helper: { type: 'string', description: 'Its name, or the id ask_agent gave.' },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'answer_helper',
    title: "Answer a helper's question",
    description:
      "Answers a question your helper asks while it works, then waits for it like ask_agent. If only the owner can know the answer, don't guess: tell the owner, who can answer in the helper's chat.",
    inputSchema: {
      type: 'object',
      properties: {
        helper: { type: 'string', description: 'Its name, or the id ask_agent gave.' },
        answers: {
          type: 'array',
          items: { type: 'string' },
          description:
            'One answer for each question, in order: the name of an option, or your own words. Several options: with commas between them.',
        },
      },
      required: ['helper', 'answers'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
  },
];

/** A helper being started: it counts as working before its turn exists. */
interface Starting {
  bossId: string;
  projectId: string;
  /** The name it gets: no second one may get it meanwhile. */
  name?: string;
  /** The owner stopped or deleted the boss meanwhile. */
  cancelled?: boolean;
}

interface Wait {
  ms: number;
  signal: AbortSignal;
}

type HelperState =
  | 'working'
  | 'waiting for your answer'
  | 'waiting for the owner'
  | 'done'
  | 'failed'
  | 'refused by a limit'
  | 'stopped'
  | 'cut off'
  | 'deleted';

/** How a helper ends that its boss must hear of. One the owner stopped or deleted is the owner's own doing. */
const NEWS: readonly HelperState[] = ['done', 'failed', 'refused by a limit', 'cut off'];

/** What Sink writes to a boss that stopped working before its helpers did. */
export interface HelperNews {
  text: string;
  answers: NonNullable<TurnUserMessage['helperAnswers']>;
  questions: string[];
}

const WORKING: readonly HelperState[] = [
  'working',
  'waiting for your answer',
  'waiting for the owner',
];
const isWorking = (state: HelperState) => WORKING.includes(state);

/** Words for the agent instead of a result. */
const refuse = (message: string) => new StoreError(message, 400);

function textArg(args: Record<string, unknown>, name: string): string | undefined {
  const value = args[name];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw refuse(`"${name}" must be text.`);
  return value.trim() || undefined;
}

export class HelperChats {
  readonly door: AgentDoor;
  /** Chats being deleted: who waits for one hears that, not of the Stop it begins with. */
  readonly deleting = new Set<string>();
  /** Asks and Stops of chats in the order they came. */
  private order = 0;
  /** The last Stop of a chat: it covers all it asked before, whatever Sink hears of that later. */
  private readonly stops = new Map<string, number>();
  private readonly starting = new Set<Starting>();
  /** Questions of helpers the boss was told. It needs no second time: the owner may be the one to answer. */
  private readonly toldQuestions = new Set<string>();
  private readonly waiters = new Map<string, Set<() => void>>();

  constructor(private readonly sm: SessionManager) {
    this.door = new AgentDoor({
      tools: [...TOOLS, HELP_TOOL],
      shows: (id, tool) => this.isAsker(id) !== (tool === HELP_TOOL),
      instructions: (id) =>
        this.isAsker(id)
          ? `${askingWords(this.agents().map((a) => a.name))}${this.aboutSink()}`
          : `${IN_SINK}${this.isHelper(id) ? HELPER_WORDS : ''}${this.aboutSink()}`,
      call: (call) => this.call(call),
      onError: (message) => sm.store.recordError('agent-door', sm.store.redact(message)),
    });
  }

  private isHelper(sessionId: string): boolean {
    return Boolean(this.sm.store.getSession(sessionId)?.helperOf);
  }

  private isAsker(sessionId: string): boolean {
    const session = this.sm.store.getSession(sessionId);
    return Boolean(session && this.mayAsk(session));
  }

  /** What every agent hears, also one that may not ask others. */
  private aboutSink(): string {
    const ownBox = this.sm.packageRequests !== null;
    const help = helpPagesFolder(ownBox);
    return `${ownBox ? INSTALLS : ''}${help ? helpPages(help, ownBox) : ''}`;
  }

  /** Tells whoever waits for this chat to look again: its turn, or its background agents, ended or began. */
  changed(sessionId: string): void {
    for (const wake of [...(this.waiters.get(sessionId) ?? [])]) wake();
    // Nobody may be waiting: then its answer goes to the boss as a message, like the queue (`armQueueWait`).
    const mark = this.sm.store.getSession(sessionId)?.helperOf;
    if (mark?.owed && this.isNews(sessionId, mark.turnId)) this.sm.armQueueWait(mark.sessionId);
  }

  private isNews(helperId: string, turnId: string): boolean {
    if (this.deleting.has(helperId)) return false;
    return (
      NEWS.includes(this.look(helperId, turnId).state) ||
      Boolean(this.untoldQuestion(helperId, turnId))
    );
  }

  /** What this helper waits for: approvals, and questions of its model, for what the boss asked it. */
  private asks(helperId: string, turnId: string): ApprovalRequest[] {
    return this.sm
      .listPendingApprovals()
      .filter((a) => a.sessionId === helperId && (!a.turnId || a.turnId === turnId));
  }

  /** The question of its model. An approval is never the boss's to answer. */
  private question(helperId: string, turnId: string): ApprovalRequest | undefined {
    return this.asks(helperId, turnId).find((a) => a.agentQuestions?.length);
  }

  private untoldQuestion(helperId: string, turnId: string): ApprovalRequest | undefined {
    const question = this.question(helperId, turnId);
    return question && !this.toldQuestions.has(question.id) ? question : undefined;
  }

  /** The helpers of this chat that ended, or ask something, without it knowing. */
  private unheard(boss: Session): Session[] {
    return this.sm.store
      .listSessions(boss.projectId)
      .filter((s) => s.helperOf?.sessionId === boss.id && s.helperOf.owed)
      .filter((s) => this.isNews(s.id, s.helperOf!.turnId));
  }

  /** Whether Sink has something to tell this chat's agent. */
  hasNews(boss: Session): boolean {
    return this.unheard(boss).length > 0;
  }

  /** What Sink tells this chat's agent, as it is now: all of it in one message, so it wakes once. */
  news(bossId: string): HelperNews | null {
    const boss = this.sm.store.getSession(bossId);
    const helpers = boss ? this.unheard(boss) : [];
    if (!helpers.length) return null;
    const questions: string[] = [];
    const answers = helpers.map((s) => {
      const { turnId } = s.helperOf!;
      const question = this.untoldQuestion(s.id, turnId);
      if (question) questions.push(question.id);
      if (question) return { sessionId: s.id, turnId, question: true as const };
      return { sessionId: s.id, turnId, endedAt: this.turn(s.id, turnId)!.completedAt };
    });
    const texts = answers.map((a) => this.words(a.sessionId, a.turnId).text);
    return {
      text: `[Message from Sink, not from the owner] News from what you asked other agents, after you had stopped waiting:\n\n${texts.join('\n\n---\n\n')}`,
      answers,
      questions,
    };
  }

  /** The boss has this message now. */
  sent({ answers, questions }: HelperNews): void {
    for (const id of questions) this.toldQuestions.add(id);
    for (const answer of answers)
      if (this.tellsTheEnd(answer)) this.heard(answer.sessionId, answer.turnId);
  }

  /**
   * Whether this message to a boss says how the helper ended, as it is now: not when it was a question, nor when the
   * helper has gone on since. One an older Sink sent doesn't say which end it tells: there a helper ended once.
   */
  private tellsTheEnd({ sessionId, turnId, question, endedAt }: HelperNews['answers'][number]) {
    if (question) return false;
    return endedAt === undefined || endedAt === this.turn(sessionId, turnId)?.completedAt;
  }

  /**
   * A helper goes on by itself after its reply ended (a command it left running is done, say). Its boss may have heard
   * the first end already. What it asks from now on, and how it ends then, the boss hears as well.
   */
  goesOn(helper: Session, turnId: string): void {
    if (helper.helperOf?.turnId === turnId) helper.helperOf = { ...helper.helperOf, owed: true };
  }

  /** The boss has the answer to what it asked in this turn. */
  heard(helperId: string, turnId: string): void {
    const helper = this.sm.store.getSession(helperId);
    if (!helper?.helperOf?.owed || helper.helperOf.turnId !== turnId) return;
    helper.helperOf = { ...helper.helperOf, owed: undefined };
    this.sm.broadcast({ type: 'session_updated', session: this.sm.store.upsertSession(helper) });
  }

  /** At start: an answer whose message was saved just before Sink ended is not sent again. */
  dropAlreadySent(): void {
    for (const { id, helperOf } of this.sm.store.listSessions()) {
      if (!helperOf?.owed) continue;
      try {
        const sent = this.sm.store
          .getSessionTurns(helperOf.sessionId)
          .some((t) =>
            t.userMessage.helperAnswers?.some(
              (a) => a.turnId === helperOf.turnId && this.tellsTheEnd(a),
            ),
          );
        if (sent) this.heard(id, helperOf.turnId);
      } catch {
        // A transcript that can't be read is reported where it is read.
      }
    }
  }

  /** Whether this turn answers an agent that is still working, so that one hears how it ended. */
  bossIsWaiting(session: Session, turnId: string): boolean {
    const mark = session.helperOf;
    return Boolean(mark && mark.turnId === turnId && this.sm.activeTurns.has(mark.sessionId));
  }

  /** Stops what the helpers of this chat do for it; a turn the owner started in a helper chat goes on. */
  async stopHelpersOf(bossId: string): Promise<void> {
    this.stops.set(bossId, ++this.order);
    for (const slot of this.starting) if (slot.bossId === bossId) slot.cancelled = true;
    // What they answered or still answer wakes a stopped chat no more. It can be read with check_helper.
    for (const { id, helperOf } of this.sm.store.listSessions())
      if (helperOf?.sessionId === bossId) this.heard(id, helperOf.turnId);
    const working = this.working().filter((s) => s.askedBy?.sessionId === bossId);
    await Promise.allSettled(
      working
        .filter((s) => !s.userInterrupted || this.sm.background.has(s.turnId))
        .map((s) => this.sm.interruptSession(s.sessionId, s.turnId)),
    );
  }

  /** Whether what this helper was asked last isn't done yet, also when its reply ended and it goes on after its agents. */
  unfinished(helper: Session): boolean {
    const turnId = helper.helperOf?.turnId;
    return Boolean(turnId && this.working().some((s) => s.turnId === turnId));
  }

  /** Whether a reply may go on by itself: not for a boss that is gone or was stopped since it asked. */
  mayReturn(state: ActiveTurnState): boolean {
    const by = state.askedBy;
    if (!by) return true;
    if (!this.sm.store.getSession(by.sessionId)) return false;
    return by.order > (this.stops.get(by.sessionId) ?? 0);
  }

  private async call({
    sessionId,
    name,
    args,
    waitMs,
    signal,
  }: AgentToolCall): Promise<AgentToolAnswer> {
    const wait = { ms: waitMs, signal };
    try {
      if (name === HELP_TOOL.name) return { text: this.aboutSink().trim() };
      if (name === 'list_agents') return { text: this.list(this.asker(sessionId), args) };
      if (name === 'ask_agent') return await this.ask(sessionId, args, wait);
      const boss = this.boss(sessionId);
      const helper = textArg(args, 'helper');
      if (!helper) return { text: this.helpersOf(boss) };
      const session = this.ownHelper(boss, helper);
      if (name === 'answer_helper') this.answer(sessionId, session, args);
      return await this.report(session.id, session.helperOf!.turnId, wait);
    } catch (err) {
      if (!(err instanceof StoreError)) throw err;
      return { text: this.sm.store.redact(err.message), isError: true };
    }
  }

  private get asking() {
    return this.sm.store.getSettings().harnesses.asking;
  }

  /** Whether this chat's agent gets the tools to ask others: no helper does, and no harness the owner turned off. */
  mayAsk(session: Session): boolean {
    return !session.helperOf && !this.asking.mayNotAsk.includes(session.harnessId);
  }

  /**
   * After Settings changed: a program gets the tools, or not, when it starts. So the programs of a harness whose
   * "may ask" changed serve no further turn; the reply they work on now goes on, and asks nobody (`boss`).
   */
  settingsChanged(before: AskingSettings): void {
    const now = this.asking.mayNotAsk;
    for (const { id } of this.sm.getHarnessStatuses())
      if (before.mayNotAsk.includes(id) !== now.includes(id))
        this.sm.connectors[id]?.retireProcesses?.();
  }

  /** The chat that asks, as it is now. */
  private boss(sessionId: string): Session {
    const session = this.sm.store.getSession(sessionId);
    if (!session) throw refuse('Your chat was deleted.');
    // One level (the owner's rule): no helper asks further, so no chain or circle can form.
    if (session.helperOf) throw refuse("You are a helper yourself, and helpers can't ask others.");
    return session;
  }

  /** The same, for asking. An answer that is already on its way can still be read. */
  private asker(sessionId: string): Session {
    const boss = this.boss(sessionId);
    if (!this.mayAsk(boss)) throw refuse('The owner turned off asking other agents for you.');
    return boss;
  }

  /** The boss's reply that asks. Without one the owner sees nothing working and could stop nothing. */
  private bossTurn(bossId: string): { sessionId: string; turnId: string } {
    const active = this.sm.activeTurns.get(bossId);
    if (!active || active.completed)
      throw refuse('You can only ask while you are working on a reply.');
    if (active.userInterrupted) throw refuse('The owner stopped you.');
    return { sessionId: bossId, turnId: active.turnId };
  }

  /** The helpers of this chat, the one that worked last first. */
  private helperList(boss: Session): Session[] {
    return this.sm.store
      .listSessions(boss.projectId)
      .filter((s) => s.helperOf?.sessionId === boss.id)
      .sort((a, b) => Date.parse(b.lastActivityAt) - Date.parse(a.lastActivityAt));
  }

  private ownHelper(boss: Session, wanted: string): Session {
    const mine = this.helperList(boss);
    const found = helpersCalled(mine, wanted);
    if (found.length === 1) return this.sm.store.getSession(found[0].id)!;
    if (found.length)
      throw refuse(
        `Several of your helpers are called "${wanted}". Give the id of the one you mean:\n${this.lines(found)}`,
      );
    // The same words for a chat of someone else: a boss sees nothing of other chats.
    throw refuse(`You have no helper "${wanted}". ${this.earlier(mine)}`);
  }

  /**
   * The name the boss gives with this task. One that a helper of its has already is refused: a boss that wants to go on
   * with "Worker 1" and leaves "helper" out would otherwise tell a new one of work it never did (owner, 2026-12-31).
   */
  private newName(
    boss: Session,
    helper: Session | null,
    args: Record<string, unknown>,
  ): string | undefined {
    const name = textArg(args, 'name')?.replace(/\s+/g, ' ');
    if (!name) return undefined;
    const has = helper?.helperOf?.name;
    if (has?.toLowerCase() === name.toLowerCase()) return undefined;
    if (has)
      throw refuse(
        `That helper is called "${has}". To go on with it, leave "name" out. For a new helper, leave "helper" out.`,
      );
    if (name.length > NAME_CHARS)
      throw refuse(`That name is too long. Give one of at most ${NAME_CHARS} characters.`);
    const others = this.helperList(boss).filter((s) => s.id !== helper?.id);
    const starting = [...this.starting].some(
      (s) => s.bossId === boss.id && s.name?.toLowerCase() === name.toLowerCase(),
    );
    if (starting || helpersCalled(others, name).length)
      throw refuse(
        `Nothing was started: you already have a helper called "${name}". To go on with it, call ask_agent with helper "${name}" and without "name". For a new helper, which knows nothing yet, give another name.`,
      );
    return name;
  }

  // ---- list_agents ---------------------------------------------------------------------------------------------------

  private agents(): Array<{ id: HarnessId; name: string; caps: HarnessCapabilitiesCache }> {
    return this.sm
      .getHarnessStatuses()
      .filter((s) => s.installed && s.connectionState === 'connected' && hasChatSessions(s.id))
      .filter((s) => !this.asking.mayNotBeAsked.includes(s.id))
      .map((s) => ({ id: s.id, name: s.displayName, caps: this.sm.store.getCapabilities(s.id) }));
  }

  private agent(wanted: string) {
    const all = this.agents();
    const lower = wanted.toLowerCase();
    const found =
      all.find((a) => a.id.toLowerCase() === lower) ??
      all.find((a) => a.name.toLowerCase() === lower);
    if (!found)
      throw refuse(
        `"${wanted}" can't be asked now. ${all.length ? `You can ask: ${all.map((a) => a.id).join(', ')}.` : 'No agent is ready.'}`,
      );
    return found;
  }

  private defaultModel(id: HarnessId, caps: HarnessCapabilitiesCache): string {
    const chosen = this.asking.models[id];
    // The owner's model for helpers, while the harness still has it.
    if (chosen && caps.models.some((m) => m.id === chosen)) return chosen;
    const { litellm, providers = [] } = this.sm.store.getSettings();
    return newChatModel(id, caps.models, caps.defaultModel, litellm, {
      providers,
      chats: this.sm.store.listSessions(),
    });
  }

  /**
   * A model as people see it, its name and its provider's ("GLM · OpenRouter"): the owner reads the asking, the card and
   * the answer, and Sink's own name for it (`sink-<id>/…`) says nothing. That one only where two would read the same.
   */
  private modelName(caps: HarnessCapabilitiesCache, id: string): string {
    const providers = this.sm.store.getSettings().providers ?? [];
    const nameOf = (model: string) =>
      [
        caps.models.find((m) => m.id === model)?.label ?? modelDisplayName(model),
        modelProviderLabel(model, providers),
      ]
        .filter(Boolean)
        .join(' · ');
    const name = nameOf(id);
    return caps.models.some((m) => m.id !== id && nameOf(m.id) === name) ? id : name;
  }

  private list(boss: Session, args: Record<string, unknown>): string {
    const wanted = textArg(args, 'agent');
    const agents = wanted ? [this.agent(wanted)] : this.agents();
    if (!agents.length) return 'No agent is ready to be asked.';
    return agents
      .map(({ id, name, caps }) => {
        const usual = this.defaultModel(id, caps);
        // The one used unless another is named first, then the own sign-in's: a long list of a provider hides neither.
        const rank = (m: { id: string; provider?: string | null }) =>
          m.id === usual ? 0 : m.provider === SIGN_IN_PROVIDER ? 1 : 2;
        const models = [...caps.models].sort((a, b) => rank(a) - rank(b));
        const shown = wanted ? models : models.slice(0, MODELS_SHOWN);
        const lines = shown.map((m) => {
          const about = [
            m.provider !== SIGN_IN_PROVIDER && m.group,
            m.id === usual && 'used when you name none',
            wanted &&
              modelEffortLevels(m, caps.effortLevels).length > 0 &&
              `effort: ${modelEffortLevels(m, caps.effortLevels)
                .map((l) => l.id)
                .join(', ')}`,
          ].filter(Boolean);
          return `  - ${this.modelName(caps, m.id)}${about.length ? ` (${about.join('; ')})` : ''}`;
        });
        const left = caps.models.length - shown.length;
        if (left > 0) lines.push(`  - and ${left} more: list_agents with agent "${id}"`);
        const same =
          id === boss.harnessId ? ' (the same program as you, in a chat of its own)' : '';
        return `${id}: ${name}${same}\n${lines.length ? `  Models:\n${lines.join('\n')}` : '  Its models are not known yet; name none.'}`;
      })
      .join('\n\n');
  }

  // ---- ask_agent -----------------------------------------------------------------------------------------------------

  private async ask(
    bossId: string,
    args: Record<string, unknown>,
    wait: Wait,
  ): Promise<AgentToolAnswer> {
    const boss = this.asker(bossId);
    const reply = this.bossTurn(bossId);
    const task = args.task;
    if (typeof task !== 'string' || !task.trim()) throw refuse('Write the task.');
    const wantedAgent = textArg(args, 'agent');
    const wantedHelper = textArg(args, 'helper');
    const helper = wantedHelper ? this.ownHelper(boss, wantedHelper) : null;
    const name = this.newName(boss, helper, args);
    if (helper) this.mayGoOn(helper, reply.turnId);
    if (!helper && !wantedAgent) throw refuse('Say which agent (see list_agents).');
    const agent = this.agent(helper ? helper.harnessId : wantedAgent!);
    if (helper && wantedAgent && this.agent(wantedAgent).id !== agent.id)
      throw refuse(`That helper is ${agent.id}. For another agent, leave "helper" out.`);
    const model = this.model(agent, textArg(args, 'model'));
    const effort = this.effort(
      agent,
      model ?? helper?.model ?? this.defaultModel(agent.id, agent.caps),
      textArg(args, 'effort'),
    );

    const startModel = model ?? this.defaultModel(agent.id, agent.caps);
    const likeMainChat = this.followsBoss(agent.id, helper)
      ? this.modesLikeBoss(boss, agent, helper ? (model ?? helper.model ?? startModel) : startModel)
      : undefined;
    const permissionModes =
      likeMainChat ?? (helper ? undefined : this.permissionModes(agent, startModel));
    if (!helper && !startModel && agent.caps.models.length > 0)
      throw refuse(
        `No model is chosen for ${agent.id}, and Sink takes none by chance. Name one (see list_agents), or ask the owner to set its model when asked in Settings → Harnesses.`,
      );

    const slot = this.takeSlot(boss);
    slot.name = name;
    // An answer it never read is not lost under the new task.
    const last = helper?.helperOf;
    const unread =
      last?.owed && this.isNews(helper!.id, last.turnId)
        ? finalReply(this.turn(helper!.id, last.turnId)!).trim()
        : '';
    const mayStart = () => {
      if (slot.cancelled) throw refuse('The owner stopped you.');
      this.asker(bossId);
      this.agent(agent.id);
    };
    const askedBy: AskedBy = {
      ...reply,
      order: ++this.order,
      likeMainChat,
      name,
      mayStart,
      starts: () => {
        mayStart();
        this.starting.delete(slot);
      },
    };
    let started: { session: Session; turn?: Turn };
    try {
      if (likeMainChat) await this.assertNotFreer(boss, agent, likeMainChat);
      started = helper
        ? await this.sm.sendTurn(
            helper.id,
            { text: task, model, effort, permissionModes },
            { askedBy },
          )
        : await this.sm.createSessionAndSend(
            {
              projectId: boss.projectId,
              harnessId: agent.id,
              text: task,
              model: startModel || undefined,
              effort,
              permissionModes,
            },
            { askedBy },
          );
    } finally {
      this.starting.delete(slot);
    }
    const helperId = started.session.id;
    const turnId = started.turn!.id;
    const isNew = helper ? undefined : this.isNew(boss, helperId);
    const answer = await this.report(helperId, turnId, wait, isNew);
    if (!unread) return answer;
    return {
      ...answer,
      text: `${answer.text}\n\nIts answer to your task before this one:\n${unread}`,
    };
  }

  /** The boss answers what its helper's model asks, as the owner could on the card; the first answer counts. */
  private answer(bossId: string, helper: Session, args: Record<string, unknown>): void {
    this.asker(bossId);
    this.bossTurn(bossId);
    const raw = typeof args.answers === 'string' ? [args.answers] : args.answers;
    if (!Array.isArray(raw) || !raw.every((a): a is string => typeof a === 'string'))
      throw refuse('"answers" must be a list of texts.');
    const question = this.question(helper.id, helper.helperOf!.turnId);
    if (!question)
      throw refuse('This helper has no question for you now. Call check_helper to see how it is.');
    const result = this.sm.resolveApproval(question.id, answerOf(question, raw), 'agent');
    if (!result.ok) throw refuse(result.error);
  }

  private mayGoOn(helper: Session, bossTurnId: string): void {
    if (this.question(helper.id, helper.helperOf!.turnId))
      throw refuse(
        'This helper waits for an answer to its question. Give it with answer_helper; check_helper shows the question.',
      );
    if (this.sm.activeTurns.has(helper.id) || this.unfinished(helper))
      throw refuse('This helper is still working. Call check_helper to wait for it.');
    const last = this.turn(helper.id, helper.helperOf!.turnId);
    // The owner's Stop holds for the rest of the reply that asked.
    if (
      last?.status === 'interrupted' &&
      !last.interruptedByServerRestart &&
      helper.helperOf!.askedInTurnId === bossTurnId
    )
      throw refuse('The owner stopped this helper. Go on without it, or ask the owner.');
  }

  private model(agent: ReturnType<HelperChats['agent']>, wanted?: string): string | undefined {
    if (!wanted) return undefined;
    const { models } = agent.caps;
    if (models.some((m) => m.id === wanted)) return wanted;
    const lower = wanted.toLowerCase();
    const named = models.filter((m) =>
      [m.id, m.label, modelDisplayName(m.id), this.modelName(agent.caps, m.id)].some(
        (n) => n.toLowerCase() === lower,
      ),
    );
    if (named.length === 1) return named[0].id;
    throw refuse(
      named.length
        ? `No helper was started. Several models are called "${wanted}". Call ask_agent again with one of these as model, exactly as written: ${named.map((m) => `"${this.modelName(agent.caps, m.id)}"`).join(', ')}.`
        : `${agent.name} has no model "${wanted}". See list_agents with agent "${agent.id}".`,
    );
  }

  /**
   * What a new helper may do without asking: the owner's choice in Settings, else what their own new chat with this
   * agent starts with (the Composer's rule). The boss can't choose it, only reads that a choice can't be had now: the
   * default could be looser, and nobody sees a helper start.
   */
  private permissionModes(
    agent: ReturnType<HelperChats['agent']>,
    model: string,
    chosen: Record<string, string> = this.asking.permissionModes[agent.id] ?? {},
    whose = 'the owner chose for it when asked',
  ): Record<string, string> {
    const groups = this.modeGroups(agent.caps, model);
    for (const [groupId, modeId] of Object.entries(chosen)) {
      const mode = groups.find((g) => g.id === groupId)?.options.find((o) => o.id === modeId);
      // One that only this model can't have (Claude Code's Auto) gives way to the default, as in any chat.
      if (mode && (!mode.unavailable || mode.dependsOnModel)) continue;
      throw refuse(
        `${agent.name} can't be asked now: the permission mode ${whose}, "${mode?.label ?? modeId}", can't be had${mode?.unavailableReason ? ` (${mode.unavailableReason})` : ''}. Only the owner can change it, in Settings → Harnesses.`,
      );
    }
    return pickPermissionModes(groups, chosen);
  }

  private modeGroups(caps: HarnessCapabilitiesCache, model: string | null | undefined) {
    const option = caps.models.find((m) => m.id === model);
    return permissionModeGroupsFor(caps.permissionModeGroups ?? [], option);
  }

  /**
   * Whether this task brings the asking chat's permissions along. A helper asked again gets them anew, so that a main
   * chat the owner made stricter doesn't go on through a freer helper; not when the owner chose others in its own chat.
   */
  private followsBoss(id: HarnessId, helper: Session | null): boolean {
    if (!this.asking.likeMainChat.includes(id)) return false;
    if (!helper) return true;
    const given = helper.helperOf?.likeMainChat;
    return Boolean(given && isDeepStrictEqual(given, { ...helper.permissionModes }));
  }

  /**
   * The permissions the asking chat has at this moment, for a helper. On the same harness its very modes. On another one
   * the modes that come closest and give no more freedom, or that ask the owner first; never a looser one instead. An
   * added harness doesn't say what its modes allow: asked by another harness it starts as a new chat does, and what it
   * asks another harness for counts as a chat that asks before each change.
   */
  private modesLikeBoss(
    boss: Session,
    agent: ReturnType<HelperChats['agent']>,
    model: string,
  ): Record<string, string> {
    const whose = 'of the chat that asks';
    if (boss.harnessId === agent.id)
      return this.permissionModes(agent, model, this.modesNow(boss), whose);
    const { freedom } = this.sm.connector(agent.id);
    if (!freedom) return pickPermissionModes(this.modeGroups(agent.caps, model), undefined);
    const wanted = this.freedomOf(boss);
    const modes = pickPermissionModes(this.modeGroups(agent.caps, model), freedom.modesFor(wanted));
    const rank = (f: Freedom) => FREEDOMS.indexOf(f);
    if (rank(freedom.of(modes)) > Math.max(rank(wanted), rank('ask')))
      throw refuse(
        `${agent.name} can't be asked now: its helpers have the permissions of your chat, and it has no mode now that allows no more than yours. Only the owner can change that, in Settings → Harnesses.`,
      );
    return modes;
  }

  /**
   * The harness's own file may let through what the mode would ask for (Pi's rules file). For a helper that counts as
   * everything. For the asking chat it doesn't: the file can still forbid single things, which a helper on another
   * harness wouldn't know.
   */
  private async assertNotFreer(
    boss: Session,
    agent: ReturnType<HelperChats['agent']>,
    modes: Record<string, string>,
  ): Promise<void> {
    if (boss.harnessId === agent.id || this.freedomOf(boss) === 'all') return;
    const why = await this.sm.connector(agent.id).freedom?.letsAllThrough?.(modes);
    if (why)
      throw refuse(
        `${agent.name} can't be asked now: its helpers have the permissions of your chat, and ${why}. Only the owner can change that, in Settings → Harnesses → ${agent.name}.`,
      );
  }

  /** How much the asking chat may do at this moment. An added harness doesn't say: it counts as one that asks. */
  private freedomOf(boss: Session): Freedom {
    return this.freedomWith(boss, this.modesNow(boss)) ?? 'ask';
  }

  private freedomWith(boss: Session, chosen: Record<string, string>): Freedom | undefined {
    const modes = pickPermissionModes(this.groupsOf(boss), chosen);
    return this.sm.connector(boss.harnessId).freedom?.of(modes);
  }

  private groupsOf(boss: Session) {
    const caps = this.sm.store.getCapabilities(boss.harnessId);
    return this.modeGroups(caps, boss.model ?? caps.defaultModel);
  }

  /**
   * The modes the asking chat's reply works with. A mode that waits for the next reply doesn't count yet
   * (`fromNextTurn`), or a helper would be freer than the chat; one that is stricter does, as the owner wants less now.
   */
  private modesNow(boss: Session): Record<string, string> {
    const chosen = boss.permissionModes ?? {};
    const active = this.sm.activeTurns.get(boss.id);
    const used = active && this.turn(boss.id, active.turnId)?.permissionModesUsed;
    if (!used) return chosen;
    const now = { ...chosen };
    for (const { id, options } of this.groupsOf(boss)) {
      if (now[id] === used[id] || !options.find((o) => o.id === now[id])?.fromNextTurn) continue;
      if (used[id] === undefined) delete now[id];
      else now[id] = used[id];
    }
    const [inUse, next] = [now, chosen].map((modes) => this.freedomWith(boss, modes));
    return inUse && next && FREEDOMS.indexOf(next) < FREEDOMS.indexOf(inUse) ? chosen : now;
  }

  private effort(
    agent: ReturnType<HelperChats['agent']>,
    model: string,
    wanted?: string,
  ): string | undefined {
    if (!wanted) return undefined;
    const option = agent.caps.models.find((m) => m.id === model) ?? null;
    // Not reported yet: the harness decides, as with the owner's saved level.
    if (option?.effortPendingReason) return wanted;
    const levels = modelEffortLevels(option, agent.caps.effortLevels).map((l) => l.id);
    if (levels.includes(wanted)) return wanted;
    throw refuse(
      levels.length
        ? `This model has no effort "${wanted}". It has: ${levels.join(', ')}.`
        : 'This model has no effort levels. Leave "effort" out.',
    );
  }

  private takeSlot(boss: Session): Starting {
    const busy = [
      ...this.working().map((s) => ({ bossId: s.askedBy!.sessionId, projectId: s.projectId })),
      ...this.starting,
    ];
    const { perChat, perProject } = this.asking;
    const mine = busy.filter((h) => h.bossId === boss.id).length;
    const here = busy.filter((h) => h.projectId === boss.projectId).length;
    const many = (n: number) => (n === 1 ? '1 helper already works' : `${n} helpers already work`);
    const most = 'as many as the owner allows';
    if (mine >= perChat)
      throw refuse(`${many(mine)} for you, ${most}. Wait for one with check_helper.`);
    if (here >= perProject)
      throw refuse(`${many(here)} in this project, ${most}. Try again later.`);
    const slot: Starting = { bossId: boss.id, projectId: boss.projectId };
    this.starting.add(slot);
    return slot;
  }

  /** The replies to a boss that aren't done yet, each once: running, or ended with work of theirs left. */
  private working(): ActiveTurnState[] {
    const all = [...this.sm.activeTurns.values(), ...this.sm.background.all()];
    return [...new Set(all)].filter((state) => state.askedBy);
  }

  // ---- check_helper, and the answer of both ----------------------------------------------------------------------------

  private turn(helperId: string, turnId: string): Turn | undefined {
    const active = this.sm.activeTurns.get(helperId);
    if (active?.turnId === turnId) return active.turn;
    const { store } = this.sm;
    return (
      store.unsavedTurn(turnId) ?? store.getSessionTurns(helperId).find((t) => t.id === turnId)
    );
  }

  private look(helperId: string, turnId: string): { state: HelperState; turn?: Turn } {
    const turn = this.sm.store.getSession(helperId) ? this.turn(helperId, turnId) : undefined;
    if (!turn) return { state: 'deleted' };
    // Also when its reply ended, but a background agent of its own still works and it goes on after that one.
    const running =
      this.sm.activeTurns.get(helperId)?.turnId === turnId || this.sm.background.has(turnId);
    if (running) {
      if (this.question(helperId, turnId)) return { state: 'waiting for your answer', turn };
      const asks = this.asks(helperId, turnId).length > 0;
      return { state: asks ? 'waiting for the owner' : 'working', turn };
    }
    switch (turn.status) {
      case 'completed':
        return { state: 'done', turn };
      case 'interrupted':
        return { state: turn.interruptedByServerRestart ? 'cut off' : 'stopped', turn };
      case 'rate_limited':
        return { state: 'refused by a limit', turn };
      default:
        return { state: 'failed', turn };
    }
  }

  private helpersOf(boss: Session): string {
    const helpers = this.helperList(boss);
    return helpers.length ? this.lines(helpers) : 'You have asked no helper in this chat.';
  }

  /** One line for each: its id, how it is, and what it is called. */
  private lines(helpers: readonly Session[]): string {
    return helpers
      .map((s) => {
        const { name, turnId } = s.helperOf!;
        const shown = s.customLabel || s.title;
        const owners = name && shown !== name ? ` (the owner calls it "${shown}")` : '';
        return `${s.id}: ${s.harnessId}, ${this.look(s.id, turnId).state}, "${name ?? shown}"${owners}`;
      })
      .join('\n');
  }

  private earlier(helpers: readonly Session[]): string {
    if (!helpers.length) return 'You have asked no helper in this chat.';
    const left = helpers.length - EARLIER_SHOWN;
    const more = left > 0 ? `\nand ${left} more: call check_helper without a name.` : '';
    return `Your earlier helpers:\n${this.lines(helpers.slice(0, EARLIER_SHOWN))}${more}`;
  }

  /** Said once, when a helper was started: a boss may think it goes on with an earlier one. */
  private isNew(boss: Session, helperId: string): string {
    const others = this.helperList(boss).filter((s) => s.id !== helperId);
    const about = 'This helper is new: it knows only the task you wrote, nothing of earlier work.';
    if (!others.length) return about;
    return `${about} To go on with one that knows its work, give its name or id as helper. ${this.earlier(others)}`;
  }

  /** Waits until the helper is done, or for as long as one call may, and says how it is. */
  private async report(
    helperId: string,
    turnId: string,
    wait: Wait,
    isNew?: string,
  ): Promise<AgentToolAnswer> {
    const until = Date.now() + wait.ms;
    for (;;) {
      const left = until - Date.now();
      if (left <= 0 || wait.signal.aborted) break;
      if (this.untoldQuestion(helperId, turnId)) break;
      if (!this.deleting.has(helperId) && !isWorking(this.look(helperId, turnId).state)) break;
      await this.nextChange(helperId, left, wait.signal);
    }
    const answer = this.words(helperId, turnId, isNew);
    // A call given up meanwhile brings its answer nowhere.
    if (wait.signal.aborted) return answer;
    const question = this.question(helperId, turnId);
    if (question) this.toldQuestions.add(question.id);
    else if (!isWorking(this.look(helperId, turnId).state)) this.heard(helperId, turnId);
    return answer;
  }

  private nextChange(helperId: string, ms: number, signal: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      const waiting = this.waiters.get(helperId) ?? new Set();
      this.waiters.set(helperId, waiting);
      const done = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', done);
        waiting.delete(done);
        if (!waiting.size && this.waiters.get(helperId) === waiting) this.waiters.delete(helperId);
        resolve();
      };
      const timer = setTimeout(done, ms);
      waiting.add(done);
      signal.addEventListener('abort', done);
      if (signal.aborted) done();
    });
  }

  /** `isNew`: said before its reply, so nobody takes it for the helper's own words. */
  private words(helperId: string, turnId: string, isNew?: string): AgentToolAnswer {
    const { state, turn } = this.look(helperId, turnId);
    const session = this.sm.store.getSession(helperId);
    if (!turn || !session) return { text: 'The owner deleted this helper chat.', isError: true };
    const caps = this.sm.store.getCapabilities(session.harnessId);
    // The one that gave this answer: the owner may have picked another for the chat since.
    const model = turn.modelUsed ? `, ${this.modelName(caps, turn.modelUsed)}` : '';
    // The screen finds the helper by the first two lines (web/src/lib/helper-links.ts).
    const name = session.helperOf?.name ? `name: ${session.helperOf.name}\n` : '';
    const head = `helper: ${helperId}\nagent: ${session.harnessId}${model}\n${name}${isNew ? `${isNew}\n` : ''}`;
    const reply = finalReply(turn).trim();
    const latest = reply ? `\n\nIts latest words:\n…${reply.slice(-LATEST_WORDS)}` : '';
    const soFar = reply ? `\n\nWhat it wrote before that:\n${reply}` : '';
    const why = turn.error || turn.rateLimit?.message;
    switch (state) {
      case 'working':
        return {
          text: `${head}state: still working. Call check_helper with this helper to go on waiting.${latest}`,
        };
      case 'waiting for your answer':
        return {
          text: `${head}state: it asks you something, and waits for the answer.\n\n${questionWords(this.question(helperId, turnId)!.agentQuestions!)}\n\nAnswer with answer_helper. The owner sees the question too, so if only they can know, leave it to them: tell them, or call check_helper to go on waiting.${latest}`,
        };
      case 'waiting for the owner':
        return {
          text: `${head}state: still working. It waits for the owner to allow or answer something, which only the owner can do. Call check_helper with this helper to go on waiting.${latest}`,
        };
      case 'done':
        return { text: `${head}state: done\n\n${reply || '(It finished without a reply.)'}` };
      case 'stopped':
        return {
          text: `${head}state: stopped by the owner. Don't ask it again unless the owner wants that.${soFar}`,
        };
      case 'cut off':
        return { text: `${head}state: cut off, because Sink restarted.${soFar}`, isError: true };
      case 'refused by a limit':
        return {
          text: `${head}state: refused by a usage limit of the owner's plan.${why ? ` ${why}` : ''}${soFar}`,
          isError: true,
        };
      default:
        return { text: `${head}state: failed.${why ? ` ${why}` : ''}${soFar}`, isError: true };
    }
  }
}
