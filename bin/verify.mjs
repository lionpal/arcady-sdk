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

async function launch() {
  for (const channel of ['chrome', 'msedge', undefined]) {
    try {
      const env = { ...process.env };
      delete env.ARCADY_TOKEN;
      return await chromium.launch({ channel, chromiumSandbox: true, env, headless: true });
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
    await page.context().route('**/*', route => {
      if (route.request().url() !== 'https://slingshot.arcady.dev/worlds/player/v1/player.html?q=basic')
        return route.abort();
      return route.fulfill({
        contentType: 'text/html',
        headers: { 'Content-Security-Policy': "default-src 'none'; base-uri 'none'; form-action 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval' blob:; worker-src blob:; font-src data:; style-src 'unsafe-inline'; img-src data: blob:; media-src blob:; connect-src blob: data:" },
        body: player,
      });
    });
    await page.setContent('<input hidden type="file">');
    await page.setInputFiles('input', path);
    const images = [];
    const session = page.evaluate(checkStartup, { ...input, timeout, ride, memory }).catch(error => {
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
