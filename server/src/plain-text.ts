/**
 * Terminal codes (colours, bold, cursor moves, window titles) that programs write
 * into their output. Harnesses write them even when their output goes to Sink rather
 * than to a terminal, and Sink keeps that output as plain text (logs, diagnostics,
 * error messages), where the codes would show as garbage like `\u001b[2m`.
 */
const TERMINAL_CODES =
  // eslint-disable-next-line no-control-regex -- matching terminal control codes is the point
  /\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b\[[0-?]*[ -/]*[@-~]|\u001b[@-Z\\-_]/g;

/** `text` without terminal codes. */
export function withoutTerminalCodes(text: string): string {
  return text.replace(TERMINAL_CODES, '');
}
