/**
 * A program's output as it was when it was asked for, plus what came in while the answer was on its way. The first part
 * of that is usually in the answer already, and isn't added twice.
 */
export function joinOutput(loaded: string, meanwhile: string): string {
  for (let known = Math.min(loaded.length, meanwhile.length); known > 0; known--)
    if (loaded.endsWith(meanwhile.slice(0, known))) return loaded + meanwhile.slice(known);
  return loaded + meanwhile;
}
