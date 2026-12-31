/** A part of a shell's output and the size it was drawn for. */
export interface TerminalReplayStep {
  cols: number;
  rows: number;
  data: string;
}

/** The size a shell gets: the page and the server must come to the same one. */
export function terminalSize(cols: number, rows: number): { cols: number; rows: number } {
  return {
    cols: Math.max(20, Math.min(400, Math.floor(cols))),
    rows: Math.max(1, Math.min(200, Math.floor(rows))),
  };
}
