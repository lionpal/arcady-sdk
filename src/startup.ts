// Runs in the trusted parent. Only the opaque-origin player receives game code.
// Keep this function self-contained so the CLI can run it in a fresh browser.
export async function checkStartup(input: {
  code: [number, number];
  files: [string, { start: number; size: number }][];
  build?: Blob;
  timeout?: number;
}) {
  const build = input.build ?? document.querySelector('input')!.files![0]!;
  const files = new Map(input.files);
  const module = await build.slice(...input.code).arrayBuffer();
  const frame = document.createElement('iframe');
  frame.sandbox.add('allow-scripts');
  frame.referrerPolicy = 'no-referrer';
  frame.tabIndex = -1;
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;top:0;left:0;width:390px;height:760px;opacity:0;pointer-events:none';
  frame.src = 'https://slingshot.arcady.dev/worlds/player/v1/player.html?q=basic';
  return new Promise<void>((resolve, reject) => {
    let loaded = false, initialized = false, ready = false, stopped = false, responded = false;
    let meters = 0, tick = 0, pending = 0, timer = 0;
    let reason = 'Could not load the Arcady player. Check your connection and try again.';
    const deadline = window.setTimeout(() => end(reason), input.timeout ?? 45000);
    function end(error?: string) {
      if (stopped) return;
      stopped = true;
      clearTimeout(deadline);
      clearInterval(timer);
      window.removeEventListener('message', receive);
      frame.remove();
      if (error) reject(new Error(error));
      else resolve();
    }
    function send(type: string, data: object, transfer: Transferable[] = []) {
      frame.contentWindow?.postMessage({ v: 1, from: 'host', hostTs: performance.now(), type, ...data }, '*', transfer);
    }
    function pedal() {
      const effort = ++tick < 6 ? 0.6 : 1.1;
      const watts = effort * 200;
      send('body', { body: {
        effort, rawEffort: effort, avg2sEffort: effort, watts, rawWatts: watts, avg2sWatts: watts,
        cadenceRpm: 80, rawCadenceRpm: 80, avg2sCadenceRpm: 80,
        speedMps: 8, reserve: 0.75, zone: effort > 1 ? 5 : 2, moving: true,
      } });
      if (meters) send('race', { seconds: tick / 20, fraction: Math.min(1, 0.4 * tick / meters), rate: 8 / meters, done: false });
      if (tick === 12) {
        clearInterval(timer);
        send('ping', { seq: tick });
      }
    }
    function receive(event: MessageEvent) {
      if (event.source !== frame.contentWindow || event.origin !== 'null') return;
      const m = event.data;
      if (m?.type === 'module-port' && !loaded && event.ports[0]) {
        loaded = true;
        reason = 'No SDK connection. Check your manifest and call await connect({ manifest, canvas }) when world.js loads.';
        // Report startup exceptions without giving the game access to the host.
        const hook = new TextEncoder().encode(`
          // Older SDK versions log a rejected hello instead of rejecting connect().
          { const report = console.error.bind(console);
          console.error = (...args) => {
            report(...args);
            if (args[0] === '[@arcady/sdk] Dropped invalid outgoing message:' && args[1] === 'hello') {
              parent.postMessage({type:'startup-error', detail:'Invalid ' + args[2][0].path.join('.')}, '*');
            }
          }; }
          addEventListener('error', e => parent.postMessage({type:'startup-error', detail:e.message}, '*'));
          addEventListener('unhandledrejection', e => parent.postMessage({type:'startup-error', detail:String(e.reason)}, '*'));
        `);
        const bytes = new Uint8Array(hook.length + module.byteLength);
        bytes.set(hook);
        bytes.set(new Uint8Array(module), hook.length);
        event.ports[0].postMessage(bytes.buffer, [bytes.buffer]);
        return;
      }
      if (m?.type === 'startup-error' && typeof m.detail === 'string')
        return end('Game error during startup: ' + m.detail.slice(0, 300));
      if (m?.type === 'module-error')
        return end('world.js failed to start. Check for startup exceptions and bundle all imports, including @arcady/sdk, into world.js.');
      if (!loaded || m?.from !== 'world') return;
      if (m.v !== 1) return end('Use API version 1 of @arcady/sdk.');
      if (m.type === 'hello' && !initialized) {
        const manifest = m.manifest;
        if (manifest?.apiVersion !== 1 || typeof manifest.title !== 'string' || !manifest.title.trim() || typeof manifest.id !== 'string' || !/^[a-z0-9-]+$/.test(manifest.id))
          return end('Check manifest.apiVersion (1), title and id. Use lowercase letters, digits and hyphens for the id.');
        if (!Array.isArray(manifest.machines) || !manifest.machines.includes('bike'))
          return end('Include "bike" in manifest.machines for a bike ride.');
        if (manifest.tiers?.basic === false) return end('Support the basic graphics tier for phones.');
        if (manifest.race != null) {
          meters = manifest.race.meters;
          if (![2000, 5000, 10000, 20000].includes(meters)) return end('Use 2000, 5000, 10000 or 20000 for manifest.race.meters, or omit race.');
        }
        initialized = true;
        reason = 'Connected, but the game never called world.ready(). Check asset loading and call ready before waiting for bike data.';
        send('init', {
          rider: { id: 'preview', name: 'Rider', username: 'rider', character: 'cyclist',
            palette: { main: '#ff4d94', accent: '#38bdf8' }, cosmetics: [], level: 1 },
          session: { memory: { rides: 0 }, phase: 'main', budgetSeconds: 1200, curveScale: 1, seed: 42,
            ...(meters ? { race: { meters, ghosts: [] } } : {}) },
          caps: { machine: 'bike', power: true, resistance: false, heartRate: false, buttons: false,
            lean: false, reducedMotion: false, qualityTier: 'basic', layout: 'phone',
            safeAreaInsets: { top: 24, right: 0, bottom: 20, left: 0 } },
        });
      } else if (m.type === 'asset-read' && initialized) {
        const { id, path, offset, length } = m;
        if (typeof path !== 'string') return end('Invalid asset path.');
        const file = files.get(path);
        if (!file) return end('Missing asset: ' + String(path).slice(0, 240) + '. Check the ZIP path and capitalization.');
        if (!Number.isSafeInteger(id) || !Number.isSafeInteger(offset) || offset < 0 || offset >= file.size ||
            !Number.isSafeInteger(length) || length < 1 || length > 524288 || pending >= 68)
          return end('Invalid asset request. Load files with world.assets.');
        const size = Math.min(length, file.size - offset);
        const start = file.start + offset;
        pending++;
        build.slice(start, start + size).arrayBuffer().then(data => {
          pending--;
          if (!stopped) send('asset-chunk', { id, data, done: offset + size === file.size }, [data]);
          if (responded && !pending) end();
        }, () => end('Could not read ' + path));
      } else if (m.type === 'ready' && !ready) {
        if (!initialized) return end('Wait for connect() before calling world.ready().');
        ready = true;
        reason = 'The game stopped responding after ready. Check the first few frames with bike data.';
        timer = window.setInterval(pedal, 50);
      } else if (m.type === 'pong' && tick === 12 && m.seq === tick) {
        responded = true;
        if (!pending) end();
      }
    }
    window.addEventListener('message', receive);
    document.body.append(frame);
  });
}
