#!/usr/bin/env node
import { openAsBlob, createWriteStream } from 'node:fs';
import { readdir, realpath } from 'node:fs/promises';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { ZipWriter, BlobWriter, BlobReader } from '@zip.js/zip.js';
import { prepareUpload, maxUpload } from '../dist/archive.js';

const input = await realpath(process.argv[2] || 'dist');
const output = resolve(process.argv[3] || 'world.zip');
if (!relative(input, output).startsWith('..') && !isAbsolute(relative(input, output)))
  throw Error('Write the ZIP outside your build folder.');
const zip = new ZipWriter(new BlobWriter(), { level: 0, useWebWorkers: false });
let bytes = 0;
async function add(folder = '') {
  for (const entry of await readdir(join(input, folder), { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
    const name = folder + entry.name;
    if (entry.isDirectory()) await add(name + '/');
    else {
      if (!entry.isFile() || /\.(pem|key|p12|pfx)$/i.test(name))
        throw Error('Remove ' + name + ' from the build.');
      const file = await openAsBlob(join(input, name));
      bytes += file.size;
      if (bytes > maxUpload) throw Error('Build exceeds 1 GB.');
      await zip.add(name, new BlobReader(file));
    }
  }
}
await add();
const archive = await zip.close();
const verified = await prepareUpload(archive);
await pipeline(archive.stream(), createWriteStream(output));
console.log('Packed ' + output + ' (' + verified.size + ' bytes of My Worlds storage).');
