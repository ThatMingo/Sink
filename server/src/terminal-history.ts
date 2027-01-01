import { terminalSize, type TerminalReplayStep } from '@sink/shared';

/** What the shell's helper writes into the output at the exact place where the shell got a new size. */
export const SIZE_MARK = '\x1b]7764;sink-size;';
const MARK = new RegExp(`${SIZE_MARK.replace(']', '\\]')}(\\d{1,5});(\\d{1,5})\\x07`);

/** Finds the size marks in a shell's output and takes them out, also one that arrives in two pieces. */
export class SizeMarkReader {
  private held = '';

  read(chunk: string): Array<string | { cols: number; rows: number }> {
    let text = this.held + chunk;
    this.held = '';
    const parts: Array<string | { cols: number; rows: number }> = [];
    for (let m = MARK.exec(text); m; m = MARK.exec(text)) {
      if (m.index > 0) parts.push(text.slice(0, m.index));
      // Any program can print such a mark: it never gives a size the Terminal can't have.
      parts.push(terminalSize(Number(m[1]), Number(m[2])));
      text = text.slice(m.index + m[0].length);
    }
    const at = text.lastIndexOf('\x1b');
    const tail = at === -1 ? '' : text.slice(at);
    if (tail && (SIZE_MARK.startsWith(tail) || /^\d{0,5}(?:;\d{0,5})?$/.test(afterMark(tail)))) {
      this.held = tail;
      text = text.slice(0, at);
    }
    if (text) parts.push(text);
    return parts;
  }
}

function afterMark(tail: string): string {
  return tail.startsWith(SIZE_MARK) ? tail.slice(SIZE_MARK.length) : 'no mark';
}

/** The page draws the kept output again step by step: a program that prints size after size must not freeze it. */
export const MAX_STEPS = 200;
const MAX_CHARS = 1024 * 1024; // 1 MB hard cap per shell

/**
 * A shell's kept output, with the size the shell had at each part. When a shell is resized it moves up and wipes the
 * lines its prompt took at that width; shown again at another width, that wipes other lines.
 */
export class TerminalHistory {
  private steps: TerminalReplayStep[];

  constructor(cols: number, rows: number) {
    this.steps = [{ cols, rows, data: '' }];
  }

  resize(cols: number, rows: number): void {
    const last = this.steps[this.steps.length - 1]!;
    if (last.cols === cols && last.rows === rows) return;
    if (!last.data) return void Object.assign(last, { cols, rows });
    this.steps.push({ cols, rows, data: '' });
    if (this.steps.length <= MAX_STEPS) return;
    // The oldest two become one: no output is lost, only the exact place of a size long ago.
    const [oldest] = this.steps.splice(0, 1);
    this.steps[0]!.data = oldest!.data + this.steps[0]!.data;
  }

  append(text: string, maxLines: number): void {
    this.steps[this.steps.length - 1]!.data += text;
    let lines = Math.max(0, maxLines);
    let chars = MAX_CHARS;
    for (let i = this.steps.length - 1; i >= 0; i -= 1) {
      const step = this.steps[i]!;
      let start = Math.max(0, step.data.length - chars);
      for (let at = step.data.length - 1; at >= start; at -= 1) {
        if (step.data.charCodeAt(at) === 10 && --lines <= 0) start = at + 1;
      }
      if (start > 0) {
        step.data = step.data.slice(start);
        this.steps.splice(0, step.data || i === this.steps.length - 1 ? i : i + 1);
        return;
      }
      chars -= step.data.length;
    }
  }

  replay(): TerminalReplayStep[] {
    return this.steps.map((s) => ({ ...s }));
  }

  text(): string {
    return this.steps.map((s) => s.data).join('');
  }
}
