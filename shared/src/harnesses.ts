import type { ChatFiles } from './chat-import.js';
import { CLAUDE_CHAT_FILES } from './claude-chat-files.js';
import { CODEX_CHAT_FILES } from './codex-chat-files.js';
import { PI_CHAT_FILES } from './pi-chat-files.js';
import { SIGN_IN_PROVIDER } from './harness-sign-in.js';
import type { Provider } from './providers.js';
import { compareSemver } from './semver.js';
import type { HarnessId } from './types.js';

/**
 * What each harness is like, in one table (docs/WORK/SPILLAGE-PLAN.md, step 3). Code outside the harness code asks
 * these questions ("does it have its own page?", "which images does it take?") instead of asking for a harness by
 * name. Outside server/src/connectors/ this file is the only place a harness name may be compared against (the fence
 * test in server/test/boundaries.test.ts checks it).
 *
 * What a harness can do at run time (Steer, Queue, images…) is reported by its connector as capabilities. This table
 * holds what is fixed for a harness and that Sink itself has to know.
 */
export interface HarnessTraits {
  /** Used in its own page instead of chat sessions: no Chat, Composer or session rows (dsh). */
  ownPage: boolean;
  /** Keeps background subagents working after a turn ended; they report when each ends. */
  continuesAfterTurn: boolean;
  /** Ends those background subagents when the user stopped the turn or it failed. */
  endsBackgroundAgentsOnStopOrError: boolean;
  /** Its own session files can hold turns Sink hasn't seen: read them once each time Sink starts. */
  readsOwnTranscriptOnStart: boolean;
  /** Needs the Responses API (`/v1/responses`) of its provider. */
  needsResponsesApi: boolean;
  /** The wire format of the models it uses: decides which providers' models fit it. */
  modelFormat: 'anthropic' | 'openai';
  /** Which saved default model (Settings → Models) it starts a new chat with; null: its first provider's model. */
  defaultModel: 'codex-default' | 'pi-default' | null;
  /** Uses other models for some of its work, each chosen as a role (Settings → Models: Claude Code's model roles). */
  hasModelRoles: boolean;
  /** Images it takes (MIME types); null when it doesn't limit them. */
  imageTypes: readonly string[] | null;
  /** Other files it takes: PDFs and text files, text files only, or anything (no limit of its own). */
  files: 'pdf-and-text' | 'text' | 'any';
  /** How a refreshed copy of its own transcript is merged with Sink's. 'restore-from-copy': a turn is rebuilt
   *  from the harness's copy when that has more, and image-only prompts are matched by time
   *  (server/src/transcript-merge.ts). */
  transcriptMerge: 'restore-from-copy' | 'standard';
  /** Session titles must be safe names (Codex uses them as thread names). */
  titleIsSafeName: boolean;
  /** Its program comes in a second, machine-specific npm package whose name starts with this. */
  platformPackagePrefix: string | null;
  /**
   * How many providers one session can use (PROVIDERS.md "Harnesses and providers"): 'many' switches to any offered
   * model at any time; 'one' uses one provider at a time.
   */
  providersPerSession: 'one' | 'many';
  /**
   * The newest version Sink was tested with; null when Sink can't know (added harnesses). Raise it only after testing.
   * server/test/tested-versions.test.ts keeps Pi's and Claude Code's equal to the packages the tests run with.
   */
  testedVersion: string | null;
  /** Its chats can be brought in from someone's own computer (Import chats): how they lie there. Null: it has no way. */
  chatFiles: ChatFiles | null;
  /** Can make a new chat of another one, up to any of its replies (Fork). */
  forksChats: boolean;
}

const DEFAULTS: HarnessTraits = {
  ownPage: false,
  continuesAfterTurn: false,
  endsBackgroundAgentsOnStopOrError: false,
  readsOwnTranscriptOnStart: false,
  needsResponsesApi: false,
  modelFormat: 'openai',
  defaultModel: null,
  hasModelRoles: false,
  imageTypes: null,
  files: 'any',
  transcriptMerge: 'standard',
  titleIsSafeName: false,
  platformPackagePrefix: null,
  providersPerSession: 'one',
  testedVersion: null,
  chatFiles: null,
  forksChats: false,
};

const BUILT_IN: Record<'claude' | 'codex' | 'pi' | 'dsh', HarnessTraits> = {
  claude: {
    ...DEFAULTS,
    continuesAfterTurn: true,
    endsBackgroundAgentsOnStopOrError: true,
    readsOwnTranscriptOnStart: true,
    modelFormat: 'anthropic',
    defaultModel: null,
    hasModelRoles: true,
    imageTypes: ['image/jpeg', 'image/png', 'image/gif', 'image/webp'],
    files: 'pdf-and-text',
    testedVersion: '2.1.357',
    chatFiles: CLAUDE_CHAT_FILES,
    forksChats: true,
  },
  codex: {
    ...DEFAULTS,
    needsResponsesApi: true,
    defaultModel: 'codex-default',
    titleIsSafeName: true,
    platformPackagePrefix: '@openai/codex-',
    testedVersion: '0.180.0',
    chatFiles: CODEX_CHAT_FILES,
    forksChats: true,
  },
  pi: {
    ...DEFAULTS,
    continuesAfterTurn: true,
    readsOwnTranscriptOnStart: true,
    defaultModel: 'pi-default',
    files: 'text',
    providersPerSession: 'many',
    transcriptMerge: 'restore-from-copy',
    testedVersion: '1.11.0',
    chatFiles: PI_CHAT_FILES,
    forksChats: true,
  },
  dsh: {
    ...DEFAULTS,
    ownPage: true,
    // Real dsh 0.2.2: a chat moves to another provider's model in its own page (going public, step 7c).
    providersPerSession: 'many',
    testedVersion: '0.3.0-rc.4',
  },
};

/**
 * The provider part of a model's picker name (going public, step 7): `sink-<id>` for a Settings → Providers model
 * (`sink-<id>/<model>`), `litellm` for any other name.
 */
export function modelProviderKey(modelId: string): string {
  const slash = modelId.indexOf('/');
  return modelId.startsWith('sink-') && slash > 0 ? modelId.slice(0, slash) : 'litellm';
}

/** A Settings → Providers model's picker name, the way the harnesses name it: `sink-<provider id>/<model>`. */
export function providerModelPickerId(providerId: string, model: string): string {
  return `sink-${providerId}/${model}`;
}

/** A model's own name, for showing: a Settings → Providers model without its `sink-<id>/` part. */
export function modelDisplayName(modelId: string): string {
  return modelProviderKey(modelId) === 'litellm'
    ? modelId
    : modelId.slice(modelId.indexOf('/') + 1);
}

/**
 * Where a model comes from, for showing next to its name (step 10: the same model name can come from two providers):
 * the provider's name in Settings → Providers, "own sign-in" for a harness's own sign-in, null when unknown.
 */
export function modelProviderLabel(
  modelId: string | null | undefined,
  providers: readonly Pick<Provider, 'id' | 'name'>[],
): string | null {
  if (!modelId) return null;
  const key = modelProviderKey(modelId);
  if (key === SIGN_IN_PROVIDER) return 'own sign-in';
  return providers.find((p) => `sink-${p.id}` === key)?.name ?? null;
}

/** The traits of any harness; an added (ACP) harness has the defaults. */
export function harnessTraits(id: HarnessId): HarnessTraits {
  return (BUILT_IN as Record<string, HarnessTraits | undefined>)[id] ?? DEFAULTS;
}

/** Whether the harness has chat sessions (every harness except one used in its own page). */
export function hasChatSessions(id: HarnessId): boolean {
  return !harnessTraits(id).ownPage;
}

/** The version Sink was tested up to, when `version` is newer than that; else null (HARNESSES.md). */
export function testedUpTo(id: HarnessId, version: string | null | undefined): string | null {
  const tested = harnessTraits(id).testedVersion;
  return tested && compareSemver(version, tested) > 0 ? tested : null;
}
