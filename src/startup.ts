// Runs in the trusted parent. Only the opaque-origin player receives game code.
// Keep this function self-contained so the CLI can run it in a fresh browser.
export async function checkStartup(input: {
  code: [number, number];
  files: [string, { start: number; size: number }][];
  build?: Blob;
  seat?: {
    ftp: number;
    party: { me: string; riders: { id: string; name: string }[] };
    ready: (pedal: () => void, send: (type: string, data: object) => void) => void;
    sample: (beat: object) => void;
    receive: (message: { type: string }) => void;
    acknowledge: (tick: number) => void;
    finish: () => void;
  };
  timeout?: number;
  memory?: { rides: number; kept?: string; resume?: { saved: string; seconds: number; meters: number; score: number; progress: number | null } };
  ride?: {
    interactive?: boolean;
    trace?: { at: number; effort: number; paused?: boolean; disconnected?: boolean }[];
    fps?: number;
    failAsset?: string; seconds: number; rider: string; layout: 'phone' | 'tablet' };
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
  const { ride, seat } = input;
  const memory = input.memory ?? { rides: 0 };
  const { resume, ...durable } = memory;
  const report = { memory, checkpoints: 0, readings: 0, pauses: 0, finishes: 0, resumed: !!resume, elapsed: 0, assets: 0, progress: null as number | null, saves: 0, finished: false, score: null as number | null };
  if (ride) {
    frame.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;border:0;pointer-events:none';
    if (!seat) Object.assign(window, { rideReport: report });
  }
  frame.src = 'https://slingshot.arcady.dev/worlds/player/v1/player.html?q=basic';
  return new Promise<typeof report>((resolve, reject) => {
    let loaded = false, initialized = false, ready = false, stopped = false, responded = false;
    let paused = false, traceIndex = 0;
    const controls = ride?.interactive ? document.querySelector<HTMLInputElement>('#effort') : null;
    let started = 0, distance = resume?.meters ?? 0, movingSeconds = resume?.seconds ?? 0;
    const assets = new Set<string>();
    let meters = 0, tick = 0, pending = 0, timer = 0;
    let reason = 'Could not load the Arcady player. Check your connection and try again.';
    let deadline = window.setTimeout(() => end(reason), input.timeout ?? 45000);
    function end(error?: string) {
      if (stopped) return;
      stopped = true;
      clearTimeout(deadline);
      clearInterval(timer);
      window.removeEventListener('message', receive);
      if (!ride) frame.remove();
      if (error) reject(new Error(ride && ready ? report.elapsed.toFixed(2) + 's: ' + error : error));
      else resolve(report);
    }
    function send(type: string, data: object, transfer: Transferable[] = []) {
      frame.contentWindow?.postMessage({ v: 1, from: 'host', hostTs: ride && !controls ? report.elapsed * 1000 : performance.now(), type, ...data }, '*', transfer);
    }
    function pedal() {
      const now = controls ? (performance.now() - started) / 1000 : ++tick / 20;
      const dt = now - report.elapsed;
      report.elapsed = now;
      const phase = now % 12;
      const trace = ride?.trace;
      while (trace && traceIndex + 1 < trace.length && trace[traceIndex + 1]!.at <= now) traceIndex++;
      const sample = trace?.[traceIndex];
      const pause = controls ? controls.disabled : sample?.paused ?? false;
      if (paused !== pause) {
        paused = pause;
        if (paused) report.pauses++;
        send('pause', { paused });
      }
      const effort = controls ? Number(controls.value) / 100 : sample ? sample.effort : !ride ? (tick < 6 ? 0.6 : 1.1)
        : ride.rider === 'idle' ? 0
        : ride.rider === 'beginner' ? 0.45
        : ride.rider === 'intervals' ? (phase < 4 ? 1.15 : 0.55)
        : ride.rider === 'stop' && phase >= 2 && phase < 5 ? 0 : 0.75;
      // During a dropout the browser keeps rendering with its last reading.
      const disconnected = sample ? sample.disconnected : ride?.rider === 'dropout' && phase >= 2 && phase < 5;
      const active = !pause && !disconnected;
      const speed = ride ? effort * 10 : 8;
      if (active) {
        report.readings++;
        const watts = effort * (seat?.ftp ?? 200), rpm = effort ? 80 : 0;
        send('body', { body: {
          effort, rawEffort: effort, avg2sEffort: effort, watts, rawWatts: watts, avg2sWatts: watts,
          cadenceRpm: rpm, rawCadenceRpm: rpm, avg2sCadenceRpm: rpm,
          speedMps: speed, reserve: 0.75, zone: effort > 1 ? 5 : 2, moving: effort > 0,
        } });
        distance += speed * dt;
        if (effort) movingSeconds += dt;
        if (meters) send('race', { seconds: movingSeconds, fraction: Math.min(1, distance / meters),
          rate: speed / meters, done: distance >= meters });
      }
      if (seat) {
        seat.sample({ effort: active ? effort : 0, here: !disconnected, moving: active && effort > 0,
          meters: distance, rate: active ? speed : 0, cadenceRpm: active && effort ? 80 : 0,
          progress: report.progress, score: report.score ?? 0 });
        return;
      }
      if (ride?.fps) send('preview-frame', { now: now * 1000 });
      if (ride ? now >= ride.seconds : tick === 12) {
        clearInterval(timer);
        send('ping', { seq: 12 });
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
        return end((ready ? 'Game error: ' : 'Game error during startup: ') + m.detail.slice(0, 300));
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
        if (ride?.fps) timer = window.setInterval(() => send('preview-startup', {}), 50);
        reason = 'Connected, but the game never called world.ready(). Check asset loading and call ready before waiting for bike data.';
        send('init', {
          rider: { id: seat?.party.me ?? 'preview', name: seat?.party.riders.find(r => r.id === seat.party.me)?.name ?? 'Rider', username: 'rider', character: 'cyclist',
            palette: { main: '#ff4d94', accent: '#38bdf8' }, cosmetics: [], level: 1 },
          session: { ...(seat ? { party: seat.party } : {}), memory: durable, ...(resume ? { resume } : {}), phase: 'main', budgetSeconds: 1200, curveScale: 1, seed: 42,
            ...(meters ? { race: { meters, ghosts: [] } } : {}) },
          caps: { machine: 'bike', power: true, resistance: false, heartRate: false, buttons: false,
            lean: false, reducedMotion: false, qualityTier: 'basic', layout: ride?.layout ?? 'phone',
            safeAreaInsets: { top: 24, right: 0, bottom: 20, left: 0 } },
        });
      } else if (m.type === 'asset-read' && initialized) {
        const { id, path, offset, length } = m;
        if (typeof path !== 'string') return end('Invalid asset path.');
        if (ride?.failAsset === path) {
          send('asset-chunk', { id, done: true });
          return;
        }
        assets.add(path);
        report.assets = assets.size;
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
        clearInterval(timer);
        reason = 'The game stopped responding after ready. Check the first few frames with bike data.';
        if (ride) {
          clearTimeout(deadline);
          deadline = window.setTimeout(() => end('Game stopped responding.'), ride.seconds * 1000 + 5000);
          started = performance.now();
        }
        if (seat) {
          clearTimeout(deadline);
          seat.ready(pedal, send);
        } else timer = window.setInterval(pedal, 50);
      } else if (seat && initialized && !report.finished && ['partyShare', 'partyAct', 'partyPose'].includes(m.type)) {
        seat.receive(m);
      } else if (seat && ready && m.type === 'pong' && m.seq === 1000 + tick) {
        seat.acknowledge(tick);
        if (!report.finished && ride && report.elapsed >= ride.seconds) {
          responded = true;
          if (!pending) end();
        }
      } else if (ride && ready && m.type === 'finish') {
        if (++report.finishes > 1) return end('Game sent finish more than once.');
        report.finished = true;
        seat?.finish();
        clearInterval(timer);
        if ((m.result?.outcome ?? 'completed') === 'completed') {
          delete memory.resume;
          memory.rides++;
        }
        if (Number.isFinite(m.result?.score)) report.score = m.result.score;
        window.setTimeout(() => end(), 100);
      } else if (ride && ready && m.type === 'hud' && Number.isFinite(m.hud?.score)) {
        report.score = m.hud.score;
      } else if (ride && ready && m.type === 'progress' && Number.isFinite(m.fraction)) {
        report.progress = m.fraction;
      } else if (ride && initialized && !report.finished && m.type === 'save') {
        if (typeof m.saved !== 'string' || m.saved.length > 4000) return end('Invalid checkpoint size.');
        try { JSON.parse(m.saved); } catch { return end('Invalid checkpoint JSON.'); }
        report.checkpoints++;
        send('saveStatus', { status: 'local' });
        memory.resume = { saved: m.saved, seconds: movingSeconds, meters: distance, score: report.score ?? 0, progress: report.progress };
      } else if (ride && initialized && m.type === 'remember') {
        if (typeof m.kept !== 'string' || m.kept.length > 4000) return end('Invalid memory size.');
        try { JSON.parse(m.kept); } catch { return end('Invalid memory JSON.'); }
        memory.kept = m.kept;
        report.saves++;
        send('saveStatus', { status: 'local' });
      } else if (!seat && m.type === 'pong' && (ride ? report.elapsed >= ride.seconds : tick === 12) && m.seq === 12) {
        responded = true;
        if (!pending && !report.finished) end();
      }
    }
    window.addEventListener('message', receive);
    document.body.append(frame);
  });
}
