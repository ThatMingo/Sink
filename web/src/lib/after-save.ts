/**
 * What a text box shows once its save has ended (GPT's last M3 check, F1). The owner can go on typing while a save is
 * under way, so the answer never simply replaces the box: only text that is still exactly what was sent does change.
 */

/** The text of a box that is emptied once its text was used (a commit message, a name that was added). */
export const emptiedAfter = (sent: string, shown: string): string => (shown === sent ? '' : shown);

/**
 * A file's text box after its save. `sent` is what was saved, `shown` what the box holds now, `file` what the file holds
 * after the save. `base` is the text the next save expects in the file: always one the owner has seen, so a text they
 * haven't seen is never saved over.
 */
export function afterFileSave(
  sent: string,
  shown: string,
  file: string | null,
): { text: string; base: string | null; saved: boolean } {
  if (shown !== sent) return { text: shown, base: sent, saved: false };
  return { text: file ?? '', base: file, saved: file === sent };
}
