export interface SelectedFileItem {
  file: File;
  relativePath: string;
}

export function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / Math.pow(1024, idx);
  return `${value >= 10 || idx === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`;
}

export function downloadBytes(bytes: Uint8Array, filename: string, mimeType = 'application/octet-stream') {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

interface FsEntry {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  file?: (cb: (file: File) => void, err?: (e: unknown) => void) => void;
  createReader?: () => {
    readEntries: (cb: (entries: FsEntry[]) => void, err?: (e: unknown) => void) => void;
  };
}

function readAllDirectoryEntries(reader: NonNullable<FsEntry['createReader']> extends () => infer R ? R : never): Promise<FsEntry[]> {
  return new Promise((resolve, reject) => {
    const collected: FsEntry[] = [];
    const readBatch = () => {
      reader.readEntries((batch) => {
        if (batch.length === 0) {
          resolve(collected);
        } else {
          collected.push(...batch);
          readBatch();
        }
      }, reject);
    };
    readBatch();
  });
}

async function traverseEntry(entry: FsEntry, prefix: string): Promise<SelectedFileItem[]> {
  if (entry.isFile && entry.file) {
    const file = await new Promise<File>((resolve, reject) => entry.file!(resolve, reject));
    return [{ file, relativePath: prefix ? `${prefix}/${entry.name}` : entry.name }];
  }
  if (entry.isDirectory && entry.createReader) {
    const reader = entry.createReader();
    const children = await readAllDirectoryEntries(reader);
    const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
    const nested = await Promise.all(children.map((child) => traverseEntry(child, nextPrefix)));
    return nested.flat();
  }
  return [];
}

export async function extractDroppedItems(dataTransfer: DataTransfer): Promise<{
  items: SelectedFileItem[];
  hasFolder: boolean;
}> {
  const dtItems = Array.from(dataTransfer.items || []);
  let hasFolder = false;

  const entries = dtItems
    .map((item) => {
      const getter = (item as DataTransferItem & { webkitGetAsEntry?: () => FsEntry | null })
        .webkitGetAsEntry;
      return getter ? getter.call(item) : null;
    })
    .filter((entry): entry is FsEntry => Boolean(entry));

  if (entries.length > 0) {
    hasFolder = entries.some((entry) => entry.isDirectory);
    const results = await Promise.all(entries.map((entry) => traverseEntry(entry, '')));
    return { items: results.flat(), hasFolder };
  }

  const files = Array.from(dataTransfer.files || []).map((file) => ({
    file,
    relativePath: file.webkitRelativePath || file.name,
  }));
  return { items: files, hasFolder: files.some((f) => f.relativePath.includes('/')) };
}
