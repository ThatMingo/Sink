import {
  type AddedHarness,
  harnessInfo,
  hasChatSessions,
  type HarnessConnectionState,
  type HarnessId,
  type HarnessStatus,
  listHarnessIds,
  showsHarness,
} from '@sink/shared';

/** The harnesses that lists and settings name, in Sink's order: the installed ones (PROJECTS-SESSIONS.md, SETTINGS.md). */
export function shownHarnessIds(
  added: readonly AddedHarness[] | undefined,
  harnesses: readonly HarnessStatus[],
): HarnessId[] {
  return listHarnessIds(added).filter((id) => showsHarness(harnesses.find((h) => h.id === id)));
}

/**
 * The harness a Blank Chat starts with: the one picked there, while it is installed. Else the default one, unless it
 * can't work and another one can (HARNESSES.md): then the first connected one. Null while none is installed.
 */
export function blankChatHarness(
  picked: HarnessId | null,
  defaultHarness: HarnessId | null,
  added: readonly AddedHarness[] | undefined,
  harnesses: readonly HarnessStatus[],
): HarnessId | null {
  const there = shownHarnessIds(added, harnesses).filter(hasChatSessions);
  const isIn = (id: HarnessId, ...states: HarnessConnectionState[]) =>
    harnesses.some((h) => h.id === id && states.includes(h.connectionState));
  if (picked && there.includes(picked)) return picked;
  const byDefault = there.find((id) => id === defaultHarness);
  // While Sink still looks at the default one, nothing jumps to another.
  if (byDefault && isIn(byDefault, 'connected', 'checking')) return byDefault;
  return there.find((id) => isIn(id, 'connected')) ?? byDefault ?? there[0] ?? null;
}

/** What a chat still needs before a message can be sent, and the page in Settings where that is done. */
export interface MissingForChat {
  title: string;
  line?: string;
  /** The phone can only sign in; the rest is done on a computer, so there it says where. */
  phoneLine: string;
  action: { label: string; section: 'harnesses' | 'providers' };
}

/** The next step before this harness can chat (HARNESSES.md); null when it can, or while Sink still looks. */
export function missingForChat(
  id: HarnessId | null,
  added: readonly AddedHarness[] | undefined,
  harnesses: readonly HarnessStatus[],
): MissingForChat | null {
  const harnessSettings = { label: 'Open Harness Settings', section: 'harnesses' } as const;
  if (harnesses.length === 0 || harnesses.some((h) => h.connectionState === 'checking'))
    return null;
  if (!harnesses.some((h) => hasChatSessions(h.id) && showsHarness(h))) {
    return {
      title: 'No harness is installed',
      line: 'Install one in Settings to start a session.',
      phoneLine: 'Install one in Settings on a computer.',
      action: harnessSettings,
    };
  }
  const status = harnesses.find((h) => h.id === id);
  if (!id || !status || status.connectionState === 'connected') return null;
  const name = harnessInfo(id, added).displayName;
  if (status.modelsFrom) {
    const signIn = status.modelsFrom === 'sign-in-or-provider';
    return {
      title: `${name} has no models yet`,
      line: signIn
        ? 'Sign in with its own account, or add a provider in Settings → Providers.'
        : 'Add a provider, or check the one you have, so it has a model to run on.',
      phoneLine: signIn
        ? 'Sign in under Phone Settings → Harnesses and models, or add a provider on a computer.'
        : 'Add a provider in Settings on a computer.',
      action: signIn ? harnessSettings : { label: 'Open Provider Settings', section: 'providers' },
    };
  }
  return {
    title: `${name} isn't connected`,
    line: status.disconnectReason,
    phoneLine: 'Look in Settings on a computer.',
    action: harnessSettings,
  };
}

/** Names in a sentence: "Pi", "Codex and Pi", "Codex, Pi and dsh". */
export function namesInWords(names: readonly string[]): string {
  return names.length < 2
    ? (names[0] ?? '')
    : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}
