import { it, expect } from 'vitest';
import { ZipWriter, BlobWriter, TextReader } from '@zip.js/zip.js';
import { prepareUpload, readHeader, readTable } from './archive.js';
import { createAssets } from './assets.js';
import { createMemoryTransportPair } from './transport.js';

async function zip(files: string[]) {
  const writer = new ZipWriter(new BlobWriter(), { useWebWorkers: false });
  for (const file of files) await writer.add(file, new TextReader('contents of ' + file));
  return writer.close();
}
it('indexes files by byte position and strips one project folder', async () => {
  const output = await prepareUpload(await zip(['game/art/sky.png', 'game/world.js']));
  const header = readHeader(await output.slice(0, 16).arrayBuffer())!;
  const start = 16 + header.index;
  const table = readTable(await output.slice(16, start).arrayBuffer(), start + header.code, output.size);
  expect(await output.slice(start, start + header.code).text()).toBe('contents of game/world.js');
  expect(await output.slice(table.get('art/sky.png')!.start).text()).toBe('contents of game/art/sky.png');
  expect(readHeader(new ArrayBuffer(16))).toBeNull();
});
it('rejects invalid paths, duplicate names, wrong totals, oversized or missing modules', async () => {
  for (const path of ['../map', '/map', 'folder//map', 'a\\b', '.env', 'world.js', 'path?x']) {
    expect(() => readTable(new TextEncoder().encode(JSON.stringify([[path, 5]])).buffer, 20, 25)).toThrow();
  }
  await expect(prepareUpload(await zip(['game.js']))).rejects.toThrow(/world.js/);
  await expect(prepareUpload(await zip(['world.js', 'tree', 'TREE']))).rejects.toThrow(/Duplicate/);
  await expect(prepareUpload(await zip(['world.js']), 10)).rejects.toThrow(/limit/);
  expect(() => readTable(new TextEncoder().encode('[["a",3]]').buffer, 1, 5)).toThrow();
});
it('reads only on demand, bounds a slice, and rejects after teardown', async () => {
  const { world, host } = createMemoryTransportPair();
  let close = () => {};
  const assets = createAssets(world, (fn) => {
    close = fn;
  });
  const offsets: number[] = [];
  host.onMessage((raw) => {
    const { id, offset } = raw as { id: number; offset: number };
    offsets.push(offset);
    host.send({
      v: 1,
      from: 'host',
      type: 'asset-chunk',
      id,
      data: new Uint8Array([offset]).buffer,
      done: false,
    });
  });
  const reader = assets.stream('level', { start: 3, end: 5 }).getReader();
  expect(offsets).toEqual([]);
  expect((await reader.read()).value?.[0]).toBe(3);
  expect(offsets).toEqual([3]);
  expect((await reader.read()).value?.[0]).toBe(4);
  expect((await reader.read()).done).toBe(true);
  close();
  await expect(assets.bytes('level')).rejects.toThrow();
});
