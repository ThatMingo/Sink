/** Reply under a whole message quotes at most this much of it: the agent has the message, the quote says which one. */
const MAX_LINES = 6;
const MAX_CHARS = 400;

/** The start of a message, enough to know it by. A short message stays whole. */
export function startForQuote(text: string): string {
  const whole = text.trim();
  const lines = whole.split(/\r?\n/);
  let start = lines.slice(0, MAX_LINES).join('\n').trimEnd();
  if (start.length > MAX_CHARS) {
    // End after a whole word, or, in text without spaces, never inside an emoji.
    const cut = start.slice(0, MAX_CHARS + 1);
    const space = cut.search(/\s\S*$/);
    start =
      space > MAX_CHARS / 2
        ? cut.slice(0, space).trimEnd()
        : cut.slice(0, MAX_CHARS).replace(/[\uD800-\uDBFF]$/, '');
  }
  return start === whole ? whole : `${start} …`;
}

/** Text as a Markdown quote, ready for the words that answer it: every line starts with "> ". */
export function quoteText(text: string): string {
  const lines = text
    .replace(/\u00a0/g, ' ')
    .trim()
    .split(/\r?\n/)
    .map((line) => (line.trim() ? `> ${line}` : '>'));
  return `${lines.join('\n')}\n`;
}
