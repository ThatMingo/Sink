/** The folder name Git itself would take from a repository's address: its last part, without `.git`. */
export function cloneFolderName(address: string): string {
  const last = address.trim().replace(/\/+$/, '').split(/[/:]/).pop()!;
  return last.replace(/\.git$/i, '');
}
