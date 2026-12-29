#!/usr/bin/env node
import { verify } from './verify.mjs';
import { uploadBuild } from '../dist/uploadBuild.js';
import { openAsBlob } from 'node:fs';
import { prepareUpload, maxUpload } from '../dist/archive.js';

const [game, version, file = 'world.zip'] = process.argv.slice(2);
if (
  !/^[a-z0-9][a-z0-9-]{1,47}$/.test(game ?? '') ||
  !/^[a-zA-Z0-9_-][a-zA-Z0-9._-]{0,63}$/.test(version ?? '') ||
  !process.env.ARCADY_TOKEN
)
  throw Error('Set ARCADY_TOKEN and run arcady-upload game-id version world.zip');
const source = await openAsBlob(file);
const body = /\.zip$/i.test(file) ? await prepareUpload(source) : source;
if (!/\.(zip|m?js)$/i.test(file) || !body.size || body.size > maxUpload)
  throw Error('Expected a ZIP or JavaScript module up to 1 GB.');
try {
  await verify(body);
} catch (error) {
  console.error('Upload stopped. ' + error.message);
  process.exit(1);
}
await uploadBuild(game, version, body, { token: process.env.ARCADY_TOKEN });
console.log('Saved ' + game + ' ' + version + ' to My Worlds.');
