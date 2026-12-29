/**
 * Files and folders dropped from Finder (FILE-EXPLORER.md "Dropping files from Finder onto a folder
 * in the tree copies them into that folder"). A dropped folder is read through its entries, so its
 * files keep their paths inside the drop ("assets/img/a.png") and its empty folders are kept too.
 */
export interface DroppedFile {
  file: File;
  /** Path inside the drop, "/"-separated, starting with the dropped item's own name. */
  relativePath: string;
}

export interface DroppedItems {
  files: DroppedFile[];
  emptyDirs: string[];
}

interface EntryLike {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  file?: (ok: (f: File) => void, fail: (e: unknown) => void) => void;
  createReader?: () => {
    readEntries: (ok: (list: EntryLike[]) => void, fail: (e: unknown) => void) => void;
  };
}

/**
 * Takes the entries out of a drop. Must run inside the drop event, before any await: the browser
 * empties the DataTransfer once the event handler returns.
 */
export function takeDropEntries(dt: DataTransfer): { entries: EntryLike[]; files: File[] } {
  const entries: EntryLike[] = [];
  for (const item of Array.from(dt.items ?? [])) {
    if (item.kind !== 'file') continue;
    const entry = (
      item as DataTransferItem & { webkitGetAsEntry?: () => EntryLike | null }
    ).webkitGetAsEntry?.();
    if (entry) entries.push(entry);
  }
  return { entries, files: Array.from(dt.files ?? []) };
}

function readAllEntries(dir: EntryLike): Promise<EntryLike[]> {
  const reader = dir.createReader?.();
  if (!reader) return Promise.resolve([]);
  const all: EntryLike[] = [];
  // readEntries hands back the folder in batches (about 100 at a time) until an empty batch.
  return new Promise((resolve, reject) => {
    const next = () =>
      reader.readEntries((batch) => {
        if (batch.length === 0) resolve(all);
        else {
          all.push(...batch);
          next();
        }
      }, reject);
    next();
  });
}

function entryFile(entry: EntryLike): Promise<File> {
  return new Promise((resolve, reject) => {
    if (!entry.file) reject(new Error(`Could not read ${entry.name}`));
    else entry.file(resolve, reject);
  });
}

/** Every file of the drop with its path inside the drop, and the drop's empty folders. */
export async function collectDroppedItems(taken: {
  entries: EntryLike[];
  files: File[];
}): Promise<DroppedItems> {
  if (taken.entries.length === 0) {
    return { files: taken.files.map((file) => ({ file, relativePath: file.name })), emptyDirs: [] };
  }
  const files: DroppedFile[] = [];
  const emptyDirs: string[] = [];
  const walk = async (entry: EntryLike, prefix: string): Promise<void> => {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isFile) {
      files.push({ file: await entryFile(entry), relativePath: rel });
    } else if (entry.isDirectory) {
      const children = await readAllEntries(entry);
      if (children.length === 0) emptyDirs.push(rel);
      for (const child of children) await walk(child, rel);
    }
  };
  for (const entry of taken.entries) await walk(entry, '');
  return { files, emptyDirs };
}
