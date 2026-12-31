import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { BlobWriter, TextReader, ZipWriter } from '@zip.js/zip.js';
import { prepareUpload } from '../dist/archive.js';
import { simulateParty, simulateRide, simulateRevisit } from '../bin/testing.mjs';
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

test('one sensor trace has identical scores across frame schedules', async () => {
  const build = await game(`
    let frames = 0, readings = 0;
    function draw() { frames++; requestAnimationFrame(draw); }
    requestAnimationFrame(draw);
    world.on('reading', () => {
      readings++;
      world.hud({score: readings});
      world.progress(frames / 100);
    });
    world.ready();`);
  const trace = [{at:0, effort:0.6}, {at:0.25, effort:1, paused:true},
    {at:0.45, effort:0}, {at:0.65, effort:0, disconnected:true}, {at:0.85, effort:1}];
  for (const fps of [10, 30, 60]) {
    const report = await simulateRide(build, { seconds:1, trace, fps });
    assert.equal(report.readings, 12);
    assert.equal(report.score, 12);
    assert.equal(report.pauses, 1);
    assert.equal(report.progress, Math.round(0.95 * fps) / 100);
  }
  await assert.rejects(simulateRide(build, {trace:trace.slice(1)}), /zero/);
});

test('local preview survives rebuild, replay and disposable rider reset', async () => {
  const { play } = await import('../bin/play.mjs');
  const { launch } = await import('../bin/verify.mjs');
  const { mkdtemp, rm, writeFile } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const folder = await mkdtemp(join(tmpdir(), 'arcady-reload-'));
  const path = join(folder, 'world.js');
  const browser = await launch();
  const build = await game(`
    world.on('reading', ({body}) => {
      if (body.effort > 1) { world.memory.keep({ earned: true }); world.save({ mile: 8 }); }
    });
    world.ready();`);
  await writeFile(path, 'v1');
  const page = await browser.newPage({serviceWorkers: 'block'});
  const running = play(path, async () => build, page);
  try {
    page.setDefaultTimeout(10000);
    await page.waitForFunction(() => window.rideReport?.readings > 1);
    await page.locator('#effort').fill('110');
    await page.waitForFunction(() => window.rideReport?.checkpoints > 0);
    await page.locator('#pause').click();
    await page.waitForFunction(() => window.rideReport?.pauses === 1);
    await page.locator('#pause').click();
    await page.locator('#effort').fill('60');
    await writeFile(path, 'v2 rebuild');
    await page.waitForFunction(() => window.rideReport?.resumed);
    await page.locator('#save').filter({hasText:'mile'}).waitFor();
    await page.getByText('Ride again').click();
    await page.waitForFunction(() => window.rideReport?.resumed === false && window.rideReport.memory.kept);
    await page.getByText('Reset test rider').click();
    await page.waitForFunction(() => window.rideReport?.readings > 1 && !window.rideReport.memory.kept);
  } finally {
    await browser.close();
    await running;
    await rm(folder, {recursive:true, force:true});
  }
});

test('simulator receipts are local and repeat finishes are reported', async () => {
  const result = await simulateRide(await game(`
    world.on('saveStatus', ({status}) => {
      if (status !== 'local' || world.memory.status !== status) throw Error('unexpected receipt');
      world.finish({score: 1});
    });
    world.ready();
    world.memory.keep({ test: true });`), {seconds: 1});
  assert.equal(result.finishes, 1);
  await assert.rejects(simulateRide(await game(`
    world.ready();
    world.finish({score: 1});
    parent.postMessage({v:1, from:'world', type:'finish'}, '*');`), {seconds:1}), /more than once/);
});

test('Lantern Bay rescues a companion who appears in Star Ferry without copying its checkpoint', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile('bin/starter/bay.ts', 'utf8');
  async function pack(ferry) {
    const result = await build({
      stdin: {contents: source.replace('const ferry = false;', 'const ferry = ' + ferry + ';')
        .replace("id: 'bay'", "id: '" + (ferry ? 'ferry' : 'bay') + "'"), resolveDir:process.cwd(), loader:'ts'},
      bundle: true, format:'esm', write:false,
    });
    return new Blob([result.outputFiles[0].contents]);
  }
  const [bay, ferry] = await simulateRevisit(await pack(true), {seconds:9, rider:'beginner'}, await pack(false));
  assert.equal(bay.saves, 1);
  assert.ok(bay.checkpoints >= 8);
  assert.equal(ferry.resumed, false);
  assert.equal(ferry.restored, true);
  assert.equal(ferry.score, 1);
  assert.equal(ferry.saves, 0);
  for (const version of [1, 3]) {
    const fixture = JSON.stringify({ arcadyRecords:1, next:2, entries:{
      'bay.companion': {revision:1, value:{version, name:'Kit'}},
    }});
    const upgraded = await simulateRide(await pack(false), {seconds:1, fixture});
    assert.equal(upgraded.saves, version === 1 ? 1 : 0);
  }
});

test('party: separate saves, shared poses and one winner per claim', async () => {
  const code = await game(`
    const p = world.party;
    const mate = p.mates[0];
    p.share({ id: p.me.id });
    p.pose(1, 0, 'help');
    let won = false, missed = false;
    world.on('partyActed', e => { won = e.sender === p.me.id });
    world.on('partyMissed', e => { missed = e.by === mate.id });
    world.ready();
    p.act('rescue', {}, 'boat');
    world.on('reading', ({body}) => {
      if (body.watts !== (p.me.id === 'r1' ? 90 : 225)) throw Error('wrong FTP');
      if (mate.shared?.id === mate.id && mate.doing === 'help' && (won || missed))
        world.finish({score: world.memory.kept.points + (won ? 1 : 0)});
    });`);
  const reports = await simulateParty(code, { seconds: 2, riders: [
    { ftp: 120, fixture: '{"points":10}' }, { ftp: 300, fixture: '{"points":20}' },
  ] });
  assert.deepEqual(reports.map(r => [r.score, r.actions, r.missed]), [[11, 1, 0], [20, 0, 1]]);
});

test('party: five riders can ease off, leave, return and finish independently', async () => {
  const code = await game(`
    const p = world.party;
    let away = false, seen = false;
    world.ready();
    world.on('reading', () => {
      const peer = p.mates.find(m => m.id === 'r5');
      if (!peer) return;
      if (peer.rawEffort > 1) seen = true;
      if (seen && !peer.here && !peer.moving && !peer.rawEffort) away = true;
      if (away && peer.here && peer.rawEffort === 0.4) world.finish({ score: p.mates.length });
    });`);
  const reports = await simulateParty(code, { seconds: 2, riders: [
    { rider: 'steady' }, { rider: 'intervals' }, { rider: 'beginner' }, { rider: 'idle' },
    { trace: [{ at: 0, effort: 1.1 }, { at: 0.5, effort: 1.1, disconnected: true }, { at: 1, effort: 0.4 }] },
  ] });
  assert.deepEqual(reports.map(r => r.score), [4, 4, 4, 4, null]);
  assert.deepEqual([reports[4].disconnects, reports[4].returns, reports[4].readings], [1, 1, 30]);
});

test('party: invalid profiles fail before launching the browser', async () => {
  await assert.rejects(simulateParty(null, { riders: [
    { ftp: 900, trace: [{ at: 0, effort: 3 }] }, {},
  ] }), /2500 watts/);
  for (const riders of [[{}], [{ ftp: 0 }, {}], Array(6).fill({}), [{ trace: [{ at: 1, effort: 1 }] }, {}]])
    await assert.rejects(simulateParty(null, { riders }), /Too small|Too big|Start the trace/);
});

test('party: swapping effort swaps support and a rider can finish alone', async () => {
  const code = await game(`
    const mate = world.party.mates[0];
    let helped = false;
    world.on('reading', ({body, hostTs}) => {
      if (mate.here && mate.rawEffort > 1 && body.effort > 0) helped = true;
      if (hostTs >= 1400 && !mate.here) world.finish({score: helped ? 2 : 1});
    });
    world.ready();`);
  for (const [lead, other, expected] of [[0.55, 1.1, 2], [1.1, 0.55, 1]]) {
    const reports = await simulateParty(code, { seconds: 2, riders: [
      { trace: [{ at: 0, effort: lead }] },
      { trace: [{ at: 0, effort: other }, { at: 1, effort: 0, disconnected: true }] },
    ] });
    assert.equal(reports[0].score, expected);
    assert.equal(reports[1].finished, false);
  }
});

test('party: a renderer may need frames before ready without starting the ride', async () => {
  const code = await game(`
    let rendered = false;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      rendered = true;
      world.ready();
    }));
    world.on('reading', ({hostTs}) => {
      if (!rendered || hostTs !== 50) throw Error('ride started during setup');
      world.finish({score: 1});
    });`);
  const reports = await simulateParty(code, { seconds: 1, riders: [{}, {}] });
  assert.deepEqual(reports.map(r => r.score), [1, 1]);
});

test('party: delayed room snapshots cannot undo a recovery and network loss preserves the bike', async () => {
  const code = await game(`
    const mate = world.party.mates[0];
    let seen = false, away = false, recovered = false;
    world.on('reading', ({hostTs}) => {
      world.frame(0.05);
      if (mate.here && mate.rawEffort === 1.1) {
        if (recovered) throw Error('stale effort returned');
        seen = true;
      }
      if (mate.rawEffort === 0.5) recovered = true;
      if (seen && recovered && !mate.here && mate.rawEffort === 0) away = true;
      if (hostTs === 9000) world.finish({ score: away && mate.here && mate.rawEffort === 0.5 ? 1 : 0 });
    });
    world.ready();`);
  const trace = [{ at: 0, effort: 1.1 }, { at: 0.6, effort: 0.5 }];
  const reports = await simulateParty(code, { seconds: 10, riders: [
    { trace, network: [{ at: 0.35, latencyMs: 600 }, { at: 0.65 }] },
    { trace, network: [{ at: 1.5, offline: true }, { at: 8.5 }] },
  ] });
  assert.deepEqual(reports.map(r => [r.score, r.readings]), [[1, 180], [1, 180]]);
  assert.equal(reports[1].offlineTicks, 140);
  assert.equal(reports[0].lateSnapshots, 6);
});

test('party: reconnect replays missed events before resolving a queued competing claim', async () => {
  const code = await game(`
    const seen = [];
    const p = world.party;
    world.on('partyActed', e => seen.push(e.sender));
    world.on('reading', ({hostTs}) => {
      if (hostTs === 500) p.act('rescue', {}, 'boat');
      if (hostTs === 750) p.act('help', {});
      if (hostTs === 1500) world.finish({ score: seen.join() === 'r2,r2,r1' ? 3 : 0 });
    });
    world.ready();`);
  const reports = await simulateParty(code, { seconds: 2, riders: [
    { network: [{ at: 0.2, offline: true }, { at: 1 }] }, {},
  ] });
  assert.deepEqual(reports.map(r => [r.score, r.replayed, r.missed]), [[3, 2, 1], [3, 0, 0]]);
});
