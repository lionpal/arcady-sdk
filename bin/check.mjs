#!/usr/bin/env node
import { openAsBlob } from 'node:fs';
import { prepareUpload, maxUpload } from '../dist/archive.js';
import { verify } from './verify.mjs';

try {
  const path = process.argv[2] ?? 'world.zip';
  const file = await openAsBlob(path);
  if (!/\.(zip|m?js)$/i.test(path) || !file.size || file.size > maxUpload)
    throw Error('Expected a ZIP or JavaScript module up to 1 GB.');
  await verify(/\.zip$/i.test(path) ? await prepareUpload(file) : file);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
