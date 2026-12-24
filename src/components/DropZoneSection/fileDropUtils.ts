// src/components/DropZoneSection/fileDropUtils.ts
export const SUPPORTED_MOTION_EXTS = [
  '.vmd', '.glb', '.gltf', '.vrma', '.fbx', '.npy', '.bvh', '.anim', '.json',
] as const;

export function isSupportedMotionFile(name: string): boolean {
  const lower = name.toLowerCase();
  return SUPPORTED_MOTION_EXTS.some((ext) => lower.endsWith(ext));
}

export function filterMotionFiles(files: File[], isCameraMode: boolean): File[] {
  return files.filter((f) =>
    isCameraMode ? f.name.toLowerCase().endsWith('.vmd') : isSupportedMotionFile(f.name)
  );
}

export function splitPmxFiles(files: FileList | File[]): {
  pmxFile: File | null;
  extraFiles: File[];
} {
  let pmxFile: File | null = null;
  const extraFiles: File[] = [];

  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    if (f.name.toLowerCase().endsWith('.pmx') && !pmxFile) {
      pmxFile = f;
    } else {
      extraFiles.push(f);
    }
  }

  return { pmxFile, extraFiles };
}

function readDirectoryEntries(dirReader: any): Promise<any[]> {
  return new Promise((resolve) => {
    const entries: any[] = [];
    const readBatch = () => {
      dirReader.readEntries(
        (batch: any[]) => {
          if (!batch || batch.length === 0) {
            resolve(entries);
          } else {
            entries.push(...batch);
            readBatch();
          }
        },
        () => resolve(entries)
      );
    };
    readBatch();
  });
}

function readFileSystemEntry(entry: any): Promise<File[]> {
  return new Promise((resolve) => {
    if (!entry) {
      resolve([]);
      return;
    }
    if (entry.isFile) {
      entry.file(
        (file: File) => resolve([file]),
        () => resolve([])
      );
      return;
    }
    if (entry.isDirectory) {
      const dirReader = entry.createReader();
      readDirectoryEntries(dirReader).then(async (subEntries) => {
        const nested = await Promise.all(subEntries.map(readFileSystemEntry));
        resolve(nested.flat());
      });
      return;
    }
    resolve([]);
  });
}

export async function scanFilesFromDataTransfer(dataTransfer: DataTransfer): Promise<File[]> {
  const items = dataTransfer.items;
  if (items && items.length > 0 && typeof items[0].webkitGetAsEntry === 'function') {
    const entries: any[] = [];
    for (let i = 0; i < items.length; i++) {
      const entry = items[i].webkitGetAsEntry();
      if (entry) entries.push(entry);
    }
    const nested = await Promise.all(entries.map(readFileSystemEntry));
    return nested.flat();
  }

  return dataTransfer.files ? Array.from(dataTransfer.files) : [];
}
