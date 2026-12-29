// The screen's copy of the settings reaches it two ways: every change comes over the live connection, in the order Sink
// saved them, and the answer to a save comes on a road of its own. That answer can arrive after a newer change.
import type { SinkSettings } from '@sink/shared';

export class LiveSettings {
  private changes = 0;

  constructor(private readonly show: (settings: SinkSettings) => void) {}

  /** A change that came over the live connection. */
  changed(settings: SinkSettings): void {
    this.changes += 1;
    this.show(settings);
  }

  /** Saves, and shows the answer unless the live connection brought a change meanwhile: it brings the saved one too. */
  async save(send: () => Promise<SinkSettings>): Promise<SinkSettings> {
    const before = this.changes;
    const answer = await send();
    if (this.changes === before) this.show(answer);
    return answer;
  }
}
