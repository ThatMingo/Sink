import { SINK_REPOSITORY, compareSemver, type UpdateStatus } from '@sink/shared';

/** GitHub leaves out drafts and test releases here, and needs no login (docs.github.com/en/rest/releases/releases). */
export const LATEST_RELEASE = `https://api.github.com/repos/${SINK_REPOSITORY}/releases/latest`;
/** An answer counts this long. */
const ASK_AGAIN_MS = 24 * 60 * 60_000;
/** Without an answer (no internet, GitHub is down) Sink tries again after this. */
const TRY_AGAIN_MS = 60 * 60_000;

export interface UpdateCheckOptions {
  version: string;
  /** The image's commit (SINK_BUILD). A copy without one never asks. */
  build: string | undefined;
  /** Settings → General: may Sink ask? */
  allowed: () => boolean;
  fetch?: typeof fetch;
  now?: () => number;
}

/**
 * Asks GitHub which release of Sink is the newest: only while a screen is open, at most once a day, and never when the
 * setting is off. The question says nothing about the user or this Sink; GitHub sees the server's internet address.
 */
export class UpdateCheck {
  private newest: string | null = null;
  private askAt = 0;
  private asking: Promise<void> | null = null;
  private readonly now: () => number;

  constructor(private readonly opts: UpdateCheckOptions) {
    this.now = opts.now ?? Date.now;
  }

  async status(): Promise<UpdateStatus> {
    const { version, allowed } = this.opts;
    const canCheck = Boolean(this.opts.build);
    if (canCheck && allowed() && this.now() >= this.askAt)
      this.asking = this.ask().finally(() => (this.asking = null));
    // Another screen may have asked a moment ago: this one waits for the same answer.
    await this.asking;
    // Asked again: the setting can be turned off while GitHub answers.
    const newer = canCheck && allowed() && compareSemver(this.newest, version) > 0;
    return { version, canCheck, newer: newer ? this.newest : null };
  }

  /** What isn't an answer changes nothing: a release seen before still counts. */
  private async ask(): Promise<void> {
    this.askAt = this.now() + TRY_AGAIN_MS;
    try {
      const response = await (this.opts.fetch ?? fetch)(LATEST_RELEASE, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Sink' },
        signal: AbortSignal.timeout(10_000),
      });
      // 404: nothing is released yet.
      if (!response.ok) {
        await response.body?.cancel();
        return;
      }
      const { tag_name: tag } = (await response.json()) as { tag_name?: unknown };
      const version = typeof tag === 'string' ? /^v?(\d+\.\d+\.\d+)$/.exec(tag)?.[1] : undefined;
      if (!version) return;
      this.newest = version;
      this.askAt = this.now() + ASK_AGAIN_MS;
    } catch {
      // No internet, or GitHub is down: nobody has to know, and Sink tries again later.
    }
  }
}
