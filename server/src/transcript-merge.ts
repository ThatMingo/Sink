import { harnessTraits } from '@sink/shared';
import { withoutEmbeddedFiles } from './embedded-files.js';
import type { Attachment, HarnessStateEvent, Turn, WorkBlockItem } from '@sink/shared';

function comparableText(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** A harness stores a message's attachments as part of its text, so only then is containing it enough. */
export function isSameMessage(
  local: { text: string; attachments?: Attachment[] },
  importedText: string,
): boolean {
  const left = comparableText(local.text);
  const right = comparableText(importedText);
  if (left === right) return true;
  const attachments = local.attachments ?? [];
  if (attachments.length === 0) return false;
  if (left) return right.startsWith(left) || right.endsWith(left);
  return attachments.some((a) => {
    const content = comparableText(a.textContent ?? '');
    return Boolean(content) && right.includes(content);
  });
}

function sameTurnId(local: Turn, imported: Turn): boolean {
  return (
    local.id === imported.id ||
    Boolean(local.externalTurnId && local.externalTurnId === imported.externalTurnId)
  );
}

const NEAR_MS = 2 * 60_000;
const near = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) < NEAR_MS;

function contentSize(turn: Turn): number {
  let size = turn.preWorkText.length + turn.answerText.length;
  for (const item of turn.workItems) {
    size +=
      item.type === 'step'
        ? 50 + withoutEmbeddedFiles(item.step.output ?? '').length
        : item.text.length;
    if (item.type === 'prose') size += item.harnessEvent?.detail?.length ?? 0;
  }
  return size;
}

/** What only Sink knows about a turn, which no harness's transcript has. */
function sinkRecord(turn: Turn): Partial<Turn> {
  const keep: Partial<Turn> = {};
  // The harness has no Sink counter. Order an accepted replacement after
  // the saved copy so an open tab can distinguish it from a slow response.
  if (turn.liveRevision !== undefined) keep.liveRevision = turn.liveRevision + 1;
  if (turn.filesChanged) keep.filesChanged = turn.filesChanged;
  if (turn.pictures) keep.pictures = turn.pictures;
  if (turn.canUndo !== undefined) keep.canUndo = turn.canUndo;
  if (turn.undone) keep.undone = true;
  if (turn.undoSkipped) keep.undoSkipped = turn.undoSkipped;
  return keep;
}

function sameReport(a: HarnessStateEvent, b: HarnessStateEvent): boolean {
  return (
    a.id === b.id ||
    (a.type === b.type &&
      a.label === b.label &&
      a.detail === b.detail &&
      Math.abs(Date.parse(a.timestamp) - Date.parse(b.timestamp)) < 2_000)
  );
}

function workTime(item: WorkBlockItem): number {
  return Date.parse(
    item.type === 'step'
      ? item.step.startedAt
      : item.type === 'thinking'
        ? item.startedAt
        : item.createdAt,
  );
}

function restorePiTurn(local: Turn, imported: Turn): Turn {
  const reported = imported.harnessEvents ?? [];
  const harnessEvents = [
    ...reported,
    ...(local.harnessEvents ?? []).filter(
      (event) => !reported.some((native) => sameReport(event, native)),
    ),
  ];
  // Which texts were replies that ended a run is only in Sink's copy: Pi's file has them as plain text.
  const replies = new Map(
    local.workItems.flatMap((item) =>
      item.type === 'prose' && item.replyEndedAt
        ? [[comparableText(item.text), item.replyEndedAt] as const]
        : [],
    ),
  );
  const nativeWork = imported.workItems.map((item) => {
    const endedAt =
      item.type === 'prose' && !item.harnessEvent && !item.replyEndedAt
        ? replies.get(comparableText(item.text))
        : undefined;
    return endedAt ? { ...item, replyEndedAt: endedAt } : item;
  });
  const liveOnly = local.workItems.filter((item) => {
    if (item.type === 'step') {
      return !nativeWork.some(
        (native) =>
          native.type === 'step' &&
          (native.step.id === item.step.id ||
            (item.step.toolCallId && native.step.toolCallId === item.step.toolCallId)),
      );
    }
    if (item.type === 'steer' || item.type === 'subagent_prose') {
      return !nativeWork.some((native) => native.type === item.type && native.text === item.text);
    }
    const event = item.type === 'prose' ? item.harnessEvent : undefined;
    return event && !reported.some((native) => sameReport(event, native));
  });
  const workItems = [...nativeWork, ...liveOnly]
    .sort((a, b) => workTime(a) - workTime(b))
    .map((item) =>
      item.type === 'step'
        ? { ...item, step: { ...item.step, sessionId: local.sessionId, turnId: local.id } }
        : item,
    );
  return {
    ...imported,
    ...sinkRecord(local),
    id: local.id,
    startedAt: local.startedAt,
    userMessage: local.userMessage,
    workItems,
    harnessEvents: harnessEvents.sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp)),
  };
}

function wasSteeredIn(turn: Turn | undefined, text: string): boolean {
  return Boolean(
    turn?.workItems.some((item) => item.type === 'steer' && isSameMessage(item, text)),
  );
}

/**
 * Adds what the harness knows to Sink's session copy without removing anything from the copy
 * (PROJECTS-SESSIONS.md: "A failed or partial refresh never removes content from a session copy").
 * Turns that ran in Sink keep Sink's own record; turns only the harness has are inserted in order.
 */
export function mergeImportedTurns(localTurns: Turn[], importedTurns: Turn[]): Turn[] {
  if (localTurns.length === 0) return importedTurns;
  const merged: Turn[] = [];
  let next = 0;
  const importedIds = new Set(importedTurns.map((t) => t.externalTurnId));
  /** Its harness id is in no imported turn: the harness keeps the message under another one. */
  const unknownId = (local: Turn) =>
    Boolean(local.externalTurnId) && !importedIds.has(local.externalTurnId);
  /**
   * Fork cuts a chat by the harness's id of a message. A copy from before Sink kept that id gets it only when no other
   * message can be meant: sent at the same time, or with words that are there once.
   */
  const surelySame = (local: Turn, imported: Turn): boolean => {
    if (near(local.startedAt, imported.startedAt)) return true;
    const once = (all: Turn[]) =>
      all.filter((t) => isSameMessage(local.userMessage, t.userMessage.text)).length === 1;
    return once(localTurns) && once(importedTurns);
  };

  for (const imported of importedTurns) {
    let matchAt = localTurns.findIndex((local, i) => i >= next && sameTurnId(local, imported));
    if (matchAt < 0 && imported.userMessage.text.trim()) {
      matchAt = localTurns.findIndex(
        (local, i) =>
          i >= next &&
          (!(local.externalTurnId && imported.externalTurnId) ||
            (unknownId(local) && near(local.startedAt, imported.startedAt))) &&
          isSameMessage(local.userMessage, imported.userMessage.text),
      );
    } else if (
      matchAt < 0 &&
      harnessTraits(imported.harnessId).transcriptMerge === 'restore-from-copy'
    ) {
      // Old copies of image-only Pi prompts have neither text nor a native ID.
      matchAt = localTurns.findIndex(
        (local, i) =>
          i >= next &&
          !local.externalTurnId &&
          local.userMessage.attachments.length > 0 &&
          isSameMessage(local.userMessage, imported.userMessage.text) &&
          Math.abs(Date.parse(local.startedAt) - Date.parse(imported.startedAt)) < 60_000,
      );
    }

    if (matchAt === -1) {
      if (wasSteeredIn(merged[merged.length - 1], imported.userMessage.text)) continue;
      merged.push(imported);
      continue;
    }

    while (next < matchAt) {
      merged.push(localTurns[next]);
      next += 1;
    }
    const local = localTurns[matchAt];
    next = matchAt + 1;
    const importedHasMore = contentSize(imported) >= contentSize(local);
    const piMerge = harnessTraits(local.harnessId).transcriptMerge === 'restore-from-copy';
    if (piMerge && importedHasMore) {
      merged.push(restorePiTurn(local, imported));
    } else if (local.id === imported.id && importedHasMore) {
      merged.push({ ...imported, ...sinkRecord(local) });
    } else if (local.interruptedByServerRestart && importedHasMore) {
      merged.push({
        ...imported,
        ...sinkRecord(local),
        id: local.id,
        userMessage: local.userMessage,
      });
    } else {
      merged.push(
        (!local.externalTurnId || unknownId(local)) &&
          imported.externalTurnId &&
          (piMerge || surelySame(local, imported))
          ? { ...local, externalTurnId: imported.externalTurnId }
          : local,
      );
    }
  }

  while (next < localTurns.length) {
    merged.push(localTurns[next]);
    next += 1;
  }
  // Some harness snapshots cover only the current context after compaction. Time orders
  // unmatched turns across the two sources, while equal timestamps keep their input order.
  return merged.sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt));
}
