import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { BlobWriter, TextReader, ZipWriter } from '@zip.js/zip.js';
import { prepareUpload } from '../dist/archive.js';
import { verify } from '../bin/verify.mjs';

async function game(start, extra = {}) {
  const manifest = {
    apiVersion: 1, id: 'test', title: 'Test', machines: ['bike'],
    minutes: [2, 10], caption: '', character: 'own', motion: 'calm', needs: [], ...extra,
  };
  const result = await build({
    stdin: {
      contents: `import { connect } from './dist/index.js';
        const world = await connect({canvas: document.querySelector('#c'), manifest: ${JSON.stringify(manifest)}});
        ${start}`,
      resolveDir: process.cwd(),
    },
    bundle: true, format: 'esm', write: false,
  });
  return new Blob([result.outputFiles[0].contents]);
}

test('the SDK starts on a bike with no race or saved data', async () => {
  await verify(await game(`
    if (world.race || self.origin !== 'null') throw Error('unexpected session');
    world.ready();`));
});
test('race initialization and streamed ZIP assets', async () => {
  const code = await game(`
    if (!world.race) throw Error('race missing');
    const bytes = await world.assets.bytes('models/track.bin');
    if (bytes.byteLength !== 600000) throw Error('bad asset');
    world.ready();`, { race: { meters: 10000 } });
  const zip = new ZipWriter(new BlobWriter(), { useWebWorkers: false });
  await zip.add('world.js', new TextReader(await code.text()));
  await zip.add('models/track.bin', new TextReader('x'.repeat(600000)));
  await verify(await prepareUpload(await zip.close()));
});
test('missing asset names the path', async () => {
  await assert.rejects(verify(await game("await world.assets.bytes('cat.glb')")), /Missing asset: cat.glb/);
});
test('invalid race distance', async () => {
  await assert.rejects(verify(await game('world.ready()', { race: { meters: 7 } })), /race.meters/);
});
test('module with an unbundled dependency', async () => {
  await assert.rejects(verify(new Blob(["import '@arcady/sdk'"])), /arcady\/sdk/);
});
test('missing connect', async () => {
  await assert.rejects(verify(new Blob(['export {}']), 3000), /No SDK connection/);
});
test('missing ready', async () => {
  await assert.rejects(verify(await game(''), 3000), /world.ready/);
});
test('error after the first pedal stroke', async () => {
  await assert.rejects(verify(await game(`
    addEventListener('message', e => { if (e.data.type === 'body') throw Error('pedal failed') });
    world.ready();`)), /pedal failed/);
});
