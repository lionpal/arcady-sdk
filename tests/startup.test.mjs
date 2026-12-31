import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { BlobWriter, TextReader, ZipWriter } from '@zip.js/zip.js';
import { prepareUpload } from '../dist/archive.js';
import { simulateRide, simulateRevisit } from '../bin/testing.mjs';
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

test('tablet capture and a hands-free finish after stopping', async () => {
  const build = await game(`
    let stopped = false;
    addEventListener('message', ({data}) => {
      if (data.type !== 'body') return;
      if (!data.body.moving) stopped = true;
      else if (stopped) world.finish({ score: 42 });
      else world.progress(0.25);
    });
    world.ready();`);
  const result = await simulateRide(build, { rider: 'stop', seconds: 7, captureAt: [1], layout: 'tablet' });
  assert.equal(result.score, 42);
  assert.equal(result.progress, 0.25);
  assert.equal(result.finished, true);
  assert.equal(result.images[0].png.readUInt32BE(16), 1024);
  assert.equal(result.images[0].png.readUInt32BE(20), 768);
});

test('dropouts skip readings and resume without a zero sample', async () => {
  const result = await simulateRide(await game(`
    let last;
    addEventListener('message', ({data}) => {
      if (data.type !== 'body') return;
      if (!data.body.moving) throw Error('unexpected stop');
      if (data.hostTs - last > 2500) world.finish({score: 8});
      last = data.hostTs;
    });
    world.ready();`), { rider: 'dropout', seconds: 7 });
  assert.equal(result.score, 8);
});

test('idle never advances a race', async () => {
  const result = await simulateRide(await game(`
    addEventListener('message', ({data}) => {
      if (data.type === 'race') world.progress(data.fraction);
    });
    world.ready();`, { race: { meters: 2000 } }), { seconds: 1, rider: 'idle' });
  assert.equal(result.progress, 0);
  assert.equal(result.finished, false);
});

test('runtime failures after startup include the cause', async () => {
  const ride = code => simulateRide(code, { seconds: 3 });
  await assert.rejects(ride(await game("world.ready(); setTimeout(() => { throw Error('late crash') }, 1100)")), /late crash/);
  await assert.rejects(ride(await game("world.ready(); setTimeout(() => world.assets.bytes('late.glb'), 1100)")), /late.glb/);
});

test('reject invalid options before launching a browser', async () => {
  await assert.rejects(simulateRide(new Blob(), { seconds: 5, captureAt: [5] }), /before the end/);
  await assert.rejects(simulateRide(new Blob(), { seconds: -1 }));
});

for (const complete of [true, false]) {
  test('fresh browser restores progress after ' + (complete ? 'finishing' : 'leaving early'), async () => {
    const build = await game(`
      const { memory } = world;
      const returning = memory.kept !== null;
      if (returning && memory.kept.fruit !== 3) throw Error('wrong snapshot');
      if (memory.rides !== (returning && ${complete} ? 1 : 0)) throw Error('wrong ride count');
      if (!returning) {
        memory.keep({fruit: 1});
        memory.keep({fruit: 3});
      }
      world.ready();
      if (returning || ${complete}) world.finish({ score: returning ? memory.kept.fruit : 0 });
    `);
    const [first, second] = await simulateRevisit(build, { seconds: 1 });
    assert.equal(first.finished, complete);
    assert.equal(first.saves, 2);
    assert.equal(second.restored, true);
    assert.equal(second.score, 3);
    assert.equal(second.completedRides, complete ? 2 : 1);
    assert.equal('memory' in second, false);
  });
}

test('an interrupted visit resumes once and keeps the earned reward', async () => {
  const build = await game(`
    world.ready();
    if (world.saved === null) {
      world.memory.keep({reward: 1});
      world.progress(0.5);
      world.save({scene: 'crossing'});
    } else {
      if (world.session.resume.progress !== 0.5 || world.saved.scene !== 'crossing') throw Error('checkpoint lost');
      world.finish({score: world.memory.kept.reward, ranked: false});
    }
  `);
  const [first, second] = await simulateRevisit(build, {seconds: 1});
  assert.equal(first.finished, false);
  assert.equal(second.resumed, true);
  assert.equal(second.score, 1);
  assert.equal(second.completedRides, 1);
});

test('upgrade carries durable data without resuming old code', async () => {
  const old = await game("world.ready(); world.memory.keep({level:3}); world.save({enemy:1});");
  const next = await game("world.ready(); if (world.saved !== null) throw Error('wrong build'); world.finish({score:world.memory.kept.level});");
  const [, visit] = await simulateRevisit(next, {seconds:1}, old);
  assert.equal(visit.resumed, false);
  assert.equal(visit.score, 3);
});

test('injected asset outage reaches game fallback', async () => {
  const code = await game("world.ready(); try { await world.assets.bytes('boat.bin') } catch { world.finish({score:2}) }");
  const zip = new ZipWriter(new BlobWriter(), {useWebWorkers:false});
  await zip.add('world.js', new TextReader(await code.text()));
  await zip.add('boat.bin', new TextReader('model'));
  const result = await simulateRide(await prepareUpload(await zip.close()), {seconds:2,failAsset:'boat.bin'});
  assert.equal(result.score, 2);
});
