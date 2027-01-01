// One picture of a step, for the screen: asked for only when someone opens the step.
import type { StepPicture } from '../connectors/types.js';
import type { SessionManager } from '../session-manager.js';
import { StoreError } from '../store-error.js';

/** A step with several pictures asks for each by itself: the chat's file is looked through once for all of them. */
const KEEP_MS = 30_000;
const kept = new Map<string, Promise<StepPicture[]>>();

export async function getStepPicture(
  sm: SessionManager,
  sessionId: string,
  stepId: string,
  index: number,
): Promise<NonNullable<StepPicture>> {
  const key = JSON.stringify([sessionId, stepId]);
  let pictures = kept.get(key);
  if (!pictures) {
    pictures = readPictures(sm, sessionId, stepId);
    kept.set(key, pictures);
    const forget = () => {
      if (kept.get(key) === pictures) kept.delete(key);
    };
    pictures.then(
      // Nothing found may only mean that the harness is still writing it down.
      (found) => (found.length > 0 ? setTimeout(forget, KEEP_MS).unref() : forget()),
      forget,
    );
  }
  const picture = (await pictures)[index];
  if (!picture) throw new StoreError('Picture not found', 404);
  return picture;
}

async function readPictures(
  sm: SessionManager,
  sessionId: string,
  stepId: string,
): Promise<StepPicture[]> {
  const session = sm.store.getSession(sessionId);
  const project = session && sm.store.getProject(session.projectId);
  if (!session?.externalSessionId || !project) return [];
  const running = [sm.activeTurns.get(sessionId)?.turn, ...sm.store.getSessionTurns(sessionId)];
  for (const turn of running)
    for (const item of turn?.workItems ?? [])
      if (item.type === 'step' && item.step.id === stepId)
        return (
          (await sm
            .connector(session.harnessId)
            .stepPictures?.(project.path, session.externalSessionId, item.step, {
              externalSessionPath: session.externalSessionPath,
            })) ?? []
        );
  return [];
}
