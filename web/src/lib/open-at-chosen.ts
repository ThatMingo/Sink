/** Opens a list at its chosen row: the row in the middle, or as near to it as the list's ends allow. */
export function openAtChosen(list: HTMLElement | null, chosenRow: string) {
  const row = list?.querySelector(chosenRow)?.getBoundingClientRect();
  if (!list || !row) return;
  const box = list.getBoundingClientRect();
  list.scrollTop += row.top + row.height / 2 - (box.top + box.height / 2);
}
