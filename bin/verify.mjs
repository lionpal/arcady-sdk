import { runParty } from './party.mjs';
import { chromium } from 'playwright-core';
import { createWriteStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { startupFiles } from '../dist/archive.js';
import { checkStartup } from '../dist/startup.js';

// Mirror the anonymous player shell offline. No token, account, browser profile,
// network access or Node bindings are available to the game.
const player = `<!doctype html><style>html,body,canvas{width:100%;height:100%;margin:0}</style>
<canvas id="c"></canvas><p hidden id="fail"></p><script>
const channel = new MessageChannel();
channel.port1.onmessage = async ({data}) => {
  channel.port1.close();
  const url = URL.createObjectURL(new Blob([data], {type:'text/javascript'}));
  try { await import(url); }
  catch (error) { parent.postMessage({type:'startup-error', detail:String(error)}, '*'); }
  finally { URL.revokeObjectURL(url); }
};
parent.postMessage({type:'module-port'}, '*', [channel.port2]);
</script>`;

// The host advances one 50 ms sensor tick at a time. Run exactly the
// requested number of animation callbacks between ticks, even on a slow GPU.
function frames(fps) {
  const callbacks = new Map();
  let id = 0, frame = 0, startup = 0;
  window.requestAnimationFrame = fn => { callbacks.set(++id, fn); return id; };
  window.cancelAnimationFrame = key => callbacks.delete(key);
  addEventListener('message', event => {
    if (event.source !== parent) return;
    // Some renderers call ready only after presenting the first scene.
    // Give them animation callbacks without advancing the ride clock.
    if (event.data?.type === 'preview-startup') {
      event.stopImmediatePropagation();
      if (callbacks.size) {
        startup += 1000 / fps;
        for (const [key, fn] of [...callbacks]) if (callbacks.delete(key)) fn(startup);
      }
      return;
    }
    if (event.data?.type !== 'preview-frame') return;
    event.stopImmediatePropagation();
    const count = Math.round(event.data.now * fps / 1000);
    while (frame < count) {
      const at = startup + ++frame * 1000 / fps;
      for (const [key, fn] of [...callbacks]) if (callbacks.delete(key)) fn(at);
    }
  });
}

export async function sandbox(page, fps) {
  await page.context().route('**/*', route => {
    if (route.request().url() !== 'https://slingshot.arcady.dev/worlds/player/v1/player.html?q=basic')
      return route.abort();
    return route.fulfill({
      contentType: 'text/html',
      headers: { 'Content-Security-Policy': "default-src 'none'; base-uri 'none'; form-action 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval' blob:; worker-src blob:; font-src data:; style-src 'unsafe-inline'; img-src data: blob:; media-src blob:; connect-src blob: data:" },
      body: fps ? player.replace('<script>', '<script>(' + frames.toString() + ')(' + fps + ');') : player,
    });
  });
}

export async function launch(headless = true) {
  for (const channel of ['chrome', 'msedge', undefined]) {
    try {
      const env = { ...process.env };
      delete env.ARCADY_TOKEN;
      return await chromium.launch({ channel, chromiumSandbox: true, env, headless });
    } catch { /* Try the next local browser. */ }
  }
  throw Error('Could not launch a sandboxed browser. Install Chrome or Edge, or run npx playwright-core install chromium and use a non-root account.');
}

export async function verify(build, timeout = 45000) {
  await run(build, timeout);
  console.log('Startup passed. The SDK responded after simulated pedaling.');
}

export async function run(build, timeout, ride, memory) {
  const input = await startupFiles(build);
  const browser = await launch();
  let folder, watchdog;
  try {
    folder = await mkdtemp(join(tmpdir(), 'arcady-check-'));
    const path = join(folder, 'ride.bin');
    await pipeline(build.stream(), createWriteStream(path, { mode: 0o600 }));
    const viewport = ride?.layout === 'tablet' ? { width: 1024, height: 768 } : { width: 390, height: 760 };
    const page = await browser.newPage({ serviceWorkers: 'block', viewport });
    await sandbox(page, ride?.fps);
    await page.setContent('<input hidden type="file">');
    await page.setInputFiles('input', path);
    const images = [];
    if (ride?.riders) {
      await page.addScriptTag({ content: 'window.startSeat = ' + checkStartup.toString() });
    }
    const session = page.evaluate(ride?.riders ? runParty : checkStartup, { ...input, timeout, ride, memory }).catch(error => {
      // Module exceptions may contain untrusted strings. Only show one plain line.
      throw Error(error.message.split('\n')[0].replace(/^page.evaluate: Error: /, '').replace(/[\x00-\x1f\x7f-\x9f]/g, ''));
    });
    // A blocked renderer can also block its own JavaScript timeout.
    const limit = new Promise((_, reject) => {
      watchdog = setTimeout(() => reject(Error('Browser stopped responding.')), timeout + (ride?.seconds ?? 0) * 1000 + 10000);
    });
    const result = Promise.race([session, limit]);
    for (const at of ride?.captureAt ?? []) {
      const reached = page.waitForFunction(t => window.rideReport?.elapsed >= t, at, { timeout: 0 });
      if (await Promise.race([result.then(() => true), reached.then(() => false)])) break;
      const png = await page.screenshot({ timeout: 5000 });
      images.push({ at, png });
    }
    const report = await result;
    return { ...report, images };
  } finally {
    clearTimeout(watchdog);
    await browser.close();
    if (folder) await rm(folder, { recursive: true, force: true });
  }
}
