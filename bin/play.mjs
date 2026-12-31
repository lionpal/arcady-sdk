import { watchFile, unwatchFile, createWriteStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startupFiles } from '../dist/archive.js';
import { checkStartup } from '../dist/startup.js';
import { launch, sandbox } from './verify.mjs';

const panel = `<!doctype html><meta charset="utf-8"><title>Arcady · Local ride</title>
<style>
body{margin:0;background:#090919;color:#edf0ff;font:15px system-ui}
iframe{width:calc(100% - 290px)!important;height:100%!important}
aside{position:absolute;right:0;top:0;bottom:0;width:248px;padding:22px 21px;overflow:auto;background:#12132a}
h1{font-size:21px;margin:0 0 28px}label,summary{font-weight:600}output{float:right;color:#ffc846}
input{width:100%;margin:18px 0;accent-color:#ffc846}button{font:inherit;padding:9px 15px;background:#343653;color:white;border:0;border-radius:22px;cursor:pointer}
button:first-of-type{background:#ffc846;color:#101020}p{color:#c7c8dd;line-height:1.45}
pre{white-space:pre-wrap;overflow-wrap:anywhere;color:#88ead8;font-size:13px}
summary{cursor:pointer}details{margin:28px 0}#error{color:#ff9d96;overflow-wrap:anywhere}
</style>
<input hidden type=file><aside><h1>Arcady · Local ride</h1>
<label for=effort>Effort <output id=level></output></label>
<input id=effort type=range min=0 max=160 value=75>
<button id=pause>Pause</button> <button data-action=replay>Ride again</button>
<p id=state>Loading…</p><p id=error></p>
<details open><summary>Test rider</summary><pre id=save></pre>
<button data-action=reset>Reset test rider</button></details>
<p>Rebuild the file to continue from your last checkpoint. Closing this window clears the test rider.</p>
</aside>`;

function controls(effort) {
  const el = id => document.getElementById(id);
  const slider = el('effort');
  slider.value = effort;
  el('pause').onclick = () => {
    slider.disabled = !slider.disabled;
    el('pause').textContent = slider.disabled ? 'Resume' : 'Pause';
  };
  for (const button of document.querySelectorAll('[data-action]'))
    button.onclick = () => { window.action = button.dataset.action; };
  const decode = text => text == null ? null : JSON.parse(text);
  setInterval(() => {
    el('level').textContent = slider.value + '%';
    const r = window.rideReport;
    if (!r) return;
    el('state').textContent = (r.finished ? 'Finished' : slider.disabled ? 'Paused' : r.resumed ? 'Resumed' : 'Riding')
      + ' · ' + Math.floor(r.elapsed) + 's · ' + r.readings + ' readings';
    el('save').textContent = JSON.stringify({
      rides: r.memory.rides, progress: decode(r.memory.kept), checkpoint: decode(r.memory.resume?.saved),
    }, null, 2);
  }, 150);
}

// Only the trusted parent handles the test rider. No exposed Node functions.
export async function play(path, readBuild, testPage, fixture) {
  if (fixture !== undefined) {
    if (fixture.length > 4000) throw Error('Keep the fixture within 4000 characters.');
    JSON.parse(fixture);
  }
  const browser = testPage?.context().browser() ?? await launch(false);
  const folder = await mkdtemp(join(tmpdir(), 'arcady-play-'));
  const changed = () => { reload = true; };
  let reload = true, memory = { rides: 0, kept: fixture }, effort = '75';
  try {
    const page = testPage ?? await browser.newPage({ viewport: { width: 1280, height: 760 }, serviceWorkers: 'block' });
    await sandbox(page);
    watchFile(path, { interval: 400 }, changed);
    let first = true;
    while (!page.isClosed()) {
      const action = await page.evaluate(() => window.action);
      if (!action && !reload) { await page.waitForTimeout(150); continue; }
      reload = false;
      if (!first) {
        const latest = await page.evaluate(() => ({
          memory: window.rideReport?.memory, effort: document.querySelector('#effort')?.value,
        }));
        memory = latest.memory ?? memory;
        effort = latest.effort ?? effort;
      }
      if (action === 'reset') memory = { rides: 0 };
      if (action === 'replay') delete memory.resume;
      await page.goto('about:blank');
      await page.setContent(panel);
      await page.evaluate(controls, effort);
      try {
        const build = await readBuild(path);
        const input = await startupFiles(build);
        const file = join(folder, 'game.bin');
        await pipeline(build.stream(), createWriteStream(file, { mode: 0o600 }));
        await page.setInputFiles('input[type=file]', file);
        const ride = { interactive: true, seconds: 3600, rider: 'steady', layout: 'tablet' };
        void page.evaluate(checkStartup, { ...input, memory, ride }).catch(async error => {
          if (!page.isClosed() && !error.message.includes('context was destroyed'))
            await page.locator('#error').evaluate((e, text) => e.textContent = text, error.message.split('\n')[0]).catch(() => {});
        });
      } catch (error) {
        await page.locator('#error').evaluate((e, text) => e.textContent = text, error.message);
      }
      first = false;
    }
  } catch (error) {
    if (!/has been closed/.test(error.message)) throw error;
  } finally {
    unwatchFile(path, changed);
    await browser.close();
    await rm(folder, { recursive: true, force: true });
  }
}
