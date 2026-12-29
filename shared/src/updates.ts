/** Where Sink's code, releases and guides are. */
export const SINK_REPOSITORY = 'ThatMingo/Sink';

/** Whether a newer Sink than this one is released (docs/NEW DOCS/SETTINGS.md, "General"). */
export interface UpdateStatus {
  /** The version that runs, such as `1.4.0`. */
  version: string;
  /** False in a copy that isn't from an image: it isn't updated the way `UPDATE_COMMAND` does it, so it never asks. */
  canCheck: boolean;
  /** The newest release, when it is higher than the version that runs and the setting is on. */
  newer: string | null;
}

/** The notes of one release. */
export const releasePage = (version: string): string =>
  `https://github.com/${SINK_REPOSITORY}/releases/tag/v${version}`;

/** What updates Sink, run in its folder (docs/KEEP-RUNNING.md, "Update"). Sink can't do it: that needs Docker itself. */
export const UPDATE_COMMAND = [
  `curl -fsSL -o compose.yaml https://github.com/${SINK_REPOSITORY}/releases/latest/download/compose.yaml`,
  'docker compose pull',
  'docker compose up -d',
].join(' && ');
