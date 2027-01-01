// A new chat of Pi that holds another one up to a message, made by Pi itself (its RPC commands `fork` and `clone`, tried
// with 1.12.0). A Pi of its own does it, with nothing of the project loaded. The first chat's file is only read.
import readline from 'node:readline';
import { launchAgentProgram } from '../../agents/launch.js';
import { getPiAgentDir } from '../../agents/paths.js';
import type { ForkedChat } from '../types.js';
import { COPY_ONLY } from './import-chats.js';
import { buildPiChildEnv } from './permissions.js';
import { parseSessionEntries, piUserMessageId, readSessionFile } from './session-files.js';

const TIMEOUT_MS = 60_000;

interface Answer {
  type?: string;
  command?: string;
  success?: boolean;
  error?: string;
  data?: { cancelled?: boolean; sessionId?: string; sessionFile?: string };
}

export async function forkPiChat(opts: {
  dataDir: string;
  binPath: string;
  projectPath: string;
  file: string;
  /** Sink's name for the first message that stays behind (`piUserMessageId`); null: the whole chat comes along. */
  next: string | null;
}): Promise<ForkedChat> {
  let command: Record<string, string> = { type: 'clone' };
  if (opts.next) {
    const { entries } = parseSessionEntries((await readSessionFile(opts.file)).text);
    const entry = entries.findLast(
      (e) =>
        e.type === 'message' &&
        e.message?.role === 'user' &&
        (piUserMessageId(e.message.timestamp) ?? e.id) === opts.next,
    );
    if (!entry?.id) throw new Error('Pi has no message to fork this chat before.');
    command = { type: 'fork', entryId: entry.id };
  }

  const child = launchAgentProgram(opts.binPath, [...COPY_ONLY, '--session', opts.file], {
    cwd: opts.projectPath,
    env: buildPiChildEnv({ piAgentDir: getPiAgentDir(opts.dataDir) }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  let said = '';
  child.stderr.on('data', (chunk: Buffer | string) => (said = `${said}${chunk}`.slice(-2000)));
  const waiting = new Map<string, (answer: Answer) => void>();
  const ended = new Promise<never>((_, reject) => {
    child.once('error', reject);
    child.once('close', () =>
      reject(new Error(said.trim().split('\n').at(-1) || 'Pi ended before it answered.')),
    );
  });
  ended.catch(() => undefined);
  readline.createInterface({ input: child.stdout, crlfDelay: Infinity }).on('line', (line) => {
    try {
      const answer = JSON.parse(line) as Answer;
      if (answer.type === 'response' && answer.command) waiting.get(answer.command)?.(answer);
    } catch {
      // Not an answer.
    }
  });
  const ask = async (request: Record<string, string>): Promise<NonNullable<Answer['data']>> => {
    const answered = new Promise<Answer>((resolve) => waiting.set(request.type!, resolve));
    child.stdin.write(`${JSON.stringify(request)}\n`);
    const answer = await Promise.race([answered, ended]);
    if (!answer.success || answer.data?.cancelled)
      throw new Error(answer.error || 'Pi did not fork the chat.');
    return answer.data ?? {};
  };
  try {
    await ask(command);
    const { sessionId, sessionFile } = await ask({ type: 'get_state' });
    if (!sessionId || !sessionFile || sessionFile === opts.file)
      throw new Error('Pi did not say where the new chat is.');
    return { externalSessionId: sessionId, externalSessionPath: sessionFile };
  } finally {
    child.kill();
  }
}
