import { unzip, zip, type AsyncZippable } from 'fflate';

export interface ArchiveEntry {
  path: string;
  data: Uint8Array;
}

export function packFilesToZip(entries: ArchiveEntry[]): Promise<Uint8Array> {
  const input: AsyncZippable = {};
  for (const entry of entries) {
    const cleanPath = entry.path.replace(/^\/+/, '').replace(/\\/g, '/');
    input[cleanPath] = entry.data;
  }

  return new Promise((resolve, reject) => {
    zip(input, { level: 6 }, (err, data) => {
      if (err) reject(err);
      else resolve(data);
    });
  });
}

export function unpackZip(zipBytes: Uint8Array): Promise<ArchiveEntry[]> {
  return new Promise((resolve, reject) => {
    unzip(zipBytes, (err, files) => {
      if (err) {
        reject(err);
        return;
      }
      const entries: ArchiveEntry[] = Object.entries(files)
        .filter(([path]) => !path.endsWith('/'))
        .map(([path, data]) => ({ path, data }));
      resolve(entries);
    });
  });
}
