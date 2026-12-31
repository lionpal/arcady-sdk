#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { openAsBlob, watchFile } from 'node:fs';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { prepareUpload, maxUpload } from '../dist/archive.js';
import { simulateParty, simulateRide, simulateRevisit } from './testing.mjs';

async function readBuild(path) {
  if (!/\.(zip|m?js)$/i.test(path)) throw Error('Expected world.zip or bundled JS.');
  const file = await openAsBlob(path);
  if (!file.size || file.size > maxUpload) throw Error('Expected a nonempty build up to 1 GB.');
  return /\.zip$/i.test(path) ? prepareUpload(file) : file;
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    party: { type: 'string' },
    fixture: { type: 'string' },
    play: { type: 'boolean' },
    fps: { type: 'string' }, trace: { type: 'string' },
    from: { type: 'string' }, 'fail-asset': { type: 'string' },
    seconds: { type: 'string' }, rider: { type: 'string' }, layout: { type: 'string' },
    revisit: { type: 'boolean' }, at: { type: 'string' }, watch: { type: 'boolean' }, 'require-finish': { type: 'boolean' },
  } });
  const [path = 'world.zip'] = positionals;
  if (positionals.length > 1 || !/\.(zip|m?js)$/i.test(path)) throw Error('Pass one world.zip or bundled JS file.');
  const options = {
    seconds: Number(values.seconds ?? 10), rider: values.rider, layout: values.layout,
    fixture: values.fixture ? (await readFile(values.fixture, 'utf8')).trim() : undefined,
    fps: values.fps ? Number(values.fps) : undefined,
    trace: values.trace ? JSON.parse(await readFile(values.trace, 'utf8')) : undefined,
    failAsset: values['fail-asset'],
    captureAt: values.at?.split(',').map(Number),
  };

  if (values.party !== undefined && ['play','rider','trace','fixture','revisit','from','at'].some(k => values[k] !== undefined))
    throw Error('Use --party with --seconds, --fps, --layout, --fail-asset, --watch or --require-finish. Put rider settings in the party file.');
  if (values.play) {
    const { play } = await import('./play.mjs');
    return play(path, readBuild, undefined, options.fixture);
  }

  let running = false, changed = false;
  async function test() {
    if (running) { changed = true; return; }
    running = true;
    try {
      const build = await readBuild(path);
      if (values.party !== undefined) {
        const riders = await simulateParty(build, {
          riders: JSON.parse(await readFile(values.party, 'utf8')),
          seconds: options.seconds, fps: options.fps, layout: options.layout, failAsset: options.failAsset,
        });
        const ok = !values['require-finish'] || riders.every(r => r.finished);
        console.log(JSON.stringify({ ok, riders, error: ok ? undefined : 'Not every rider finished.' }));
        process.exitCode = ok ? 0 : 1;
        return;
      }
      const previous = values.from ? await readBuild(values.from) : undefined;
      const visits = values.revisit || previous ? await simulateRevisit(build, options, previous) : [await simulateRide(build, options)];
      const reports = [];
      for (const { images, ...report } of visits) {
        const captures = [];
        if (images.length) {
          const folder = await mkdtemp('arcady-ride-');
          for (const { at, png } of images) {
            const output = join(folder, at + 's.png');
            await writeFile(output, png);
            captures.push(output);
          }
        }
        reports.push({ ...report, captures });
      }
      const ok = !values['require-finish'] || reports.every(r => r.finished);
      const result = values.revisit || previous ? { visits: reports } : reports[0];
      console.log(JSON.stringify({ ok, ...result, error: ok ? undefined : 'No world.finish() before timeout.' }));
      process.exitCode = ok ? 0 : 1;
    } catch (error) {
      fail(error);
    } finally {
      running = false;
      if (changed) { changed = false; await test(); }
    }
  }
  if (values.watch) watchFile(path, { interval: 400 }, () => void test());
  await test();
}

function fail(error) {
  console.log(JSON.stringify({ ok: false, error: error.message }));
  process.exitCode = 1;
}
main().catch(fail);
