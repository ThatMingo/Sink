// What a harness's chat program says between turns (`ProgramNews`, GPT's M3 re-checks): the plan's limits for the Usage
// Panel. Whether requests are refused now changes no queue (sessions/limits.ts).
import type { HarnessId } from '@sink/shared';
import type { ProgramNews } from '../connectors/types.js';
import type { SessionManager } from '../session-manager.js';

/** Hears the news of the harness's programs. Called whenever its connector is made. */
export function listenToPrograms(sm: SessionManager, harnessId: HarnessId): void {
  sm.connectors[harnessId]?.listenProgramNews?.((news) => takeProgramNews(sm, harnessId, news));
}

export function takeProgramNews(sm: SessionManager, harnessId: HarnessId, news: ProgramNews): void {
  if (news.type === 'usage_limits') {
    // From a program on the login signed in now (the connector leaves out older ones): this sign-in's news.
    sm.reportedLimits.record(
      harnessId,
      news.limits,
      Date.now(),
      sm.reportedLimits.generation(harnessId),
    );
    return;
  }
  if (news.type === 'programs_changed') {
    // The screens show which chats' harness is on, and offer Close for those.
    sm.broadcast({ type: 'harness_status_updated', harnesses: sm.getHarnessStatuses() });
    return;
  }
  // Whether requests are refused or go through again, said between replies: Sink keeps nothing of it. It holds back or
  // frees no queue: a chat waits only on its own refused reply (GPT's fourth M3 re-check, owner's decision 2026-12-20).
  // The Usage Panel's bars come from the plan's limits above.
}
