// A private upload is a seekable object. Layout: signature, two uint32 lengths
// (little endian), UTF-8 JSON file table, world.js, then each asset in order.
// Only the uploader handles ZIP decompression. Players never inflate untrusted data.
const magic = 'ARCADY01';
export const headerBytes = 16;
const maxIndex = 1_048_576;
const maxCode = 32_000_000;
const maxFiles = 4096;
export const maxUpload = 1_000_000_000;
export type AssetRange = { start: number; size: number };
export type FileTable = Map<string, AssetRange>;

function checkPath(path: string) {
  if (
    path.length > 240 ||
    !path.split('/').every((part) => /^[A-Za-z0-9_@-][A-Za-z0-9_@. -]*$/.test(part) && !/[ .]$/.test(part))
  )
    throw Error('Invalid asset path: ' + path);
}

function length(value: unknown, max: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= max;
}

export function readHeader(bytes: ArrayBuffer) {
  if (new TextDecoder().decode(bytes.slice(0, 8)) !== magic) return null;
  if (bytes.byteLength !== headerBytes) throw Error('Incomplete game header.');
  const view = new DataView(bytes);
  const index = view.getUint32(8, true);
  const code = view.getUint32(12, true);
  if (!length(index, maxIndex) || !length(code, maxCode)) throw Error('Invalid game header.');
  return { index, code };
}

export function readTable(bytes: ArrayBuffer, start: number, total: number): FileTable {
  if (!length(bytes.byteLength, maxIndex) || !length(total, maxUpload) || !length(start, total))
    throw Error('Invalid file table.');
  const entries: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  if (!Array.isArray(entries) || entries.length > maxFiles) throw Error('Invalid file count.');
  const table: FileTable = new Map();
  const names = new Set(['world.js']);
  for (const row of entries) {
    if (
      !Array.isArray(row) ||
      row.length !== 2 ||
      typeof row[0] !== 'string' ||
      !length(row[1], total - start)
    )
      throw Error('Invalid asset.');
    const [name, size] = row as [string, number];
    checkPath(name);
    const key = name.toLowerCase();
    if (names.has(key)) throw Error('Duplicate file: ' + name);
    names.add(key);
    table.set(name, { start, size });
    start += size;
  }
  if (start !== total) throw Error('Incorrect game size.');
  return table;
}

export async function prepareUpload(zip: Blob, limit = maxUpload): Promise<Blob> {
  if (!length(zip.size, maxUpload)) throw Error('Choose a ZIP up to 1 GB.');
  const { BlobReader, ZipReader, BlobWriter } = await import('@zip.js/zip.js');
  const reader = new ZipReader(new BlobReader(zip), {
    useWebWorkers: false,
    checkSignature: true,
    checkOverlappingEntry: true,
  });
  try {
    const files = [];
    let count = 0,
      total = 0;
    for await (const file of reader.getEntriesGenerator()) {
      if (++count > maxFiles * 2 + 2) throw Error('Too many ZIP entries.');
      if (file.symlink || file.encrypted) throw Error('Remove links and encrypted files.');
      if (
        file.directory ||
        file.filename.startsWith('__MACOSX/') ||
        file.filename.split('/').pop() === '.DS_Store'
      )
        continue;
      checkPath(file.filename);
      if (
        files.length > maxFiles ||
        !length(file.uncompressedSize, maxUpload) ||
        ![0, 8].includes(file.compressionMethod)
      )
        throw Error('Use nonempty files and standard ZIP compression.');
      total += file.uncompressedSize;
      if (total > Math.min(limit, maxUpload))
        throw Error('Unpacked game exceeds your storage or build limit.');
      files.push(file);
    }
    const main =
      files.find((f) => f.filename === 'world.js') ??
      files.find((f) => f.filename.split('/').length === 2 && f.filename.endsWith('/world.js'));
    if (!main && files.some(f => /(^|\/)src\/main\.[jt]sx?$/.test(f.filename)))
      throw Error('This ZIP contains source code. Bundle your game and @arcady/sdk into world.js, then ZIP it with its assets.');
    if (!main) throw Error('Include world.js at the root of your ZIP.');
    const prefix = main.filename.slice(0, -8);
    if (!files.every((f) => f.filename.startsWith(prefix)))
      throw Error('Put all assets beside world.js or in subfolders.');
    if (main.uncompressedSize > maxCode)
      throw Error('Keep world.js under 32 MB and put media in separate files.');
    const assets = files.filter((f) => f !== main);
    const index = new TextEncoder().encode(
      JSON.stringify(assets.map((f) => [f.filename.slice(prefix.length), f.uncompressedSize])),
    );
    const size = headerBytes + index.length + total;
    if (size > Math.min(limit, maxUpload)) throw Error('Game exceeds your storage or build limit.');
    readTable(index.buffer, headerBytes + index.length + main.uncompressedSize, size);
    const header = new DataView(new ArrayBuffer(headerBytes));
    new Uint8Array(header.buffer).set(new TextEncoder().encode(magic));
    header.setUint32(8, index.length, true);
    header.setUint32(12, main.uncompressedSize, true);
    const parts: BlobPart[] = [header.buffer, index];
    for (const file of [main, ...assets]) {
      const blob = await file.getData(new BlobWriter());
      if (blob.size !== file.uncompressedSize) throw Error('Invalid size for ' + file.filename);
      parts.push(blob);
    }
    return new Blob(parts);
  } finally {
    await reader.close();
  }
}

export async function startupFiles(build: Blob) {
  const header = readHeader(await build.slice(0, headerBytes).arrayBuffer());
  if (!header) return { code: [0, build.size] as [number, number], files: [] };
  const start = headerBytes + header.index;
  const end = start + header.code;
  const table = readTable(await build.slice(headerBytes, start).arrayBuffer(), end, build.size);
  return { code: [start, end] as [number, number], files: [...table] };
}
