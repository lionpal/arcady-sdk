import { describe, expect, it, vi } from 'vitest';
import {
  API_VERSION,
  HostToWorldV1,
  WorldManifestV1,
  WorldToHostV1,
  autoTransport,
  connect,
  createMemoryTransportPair,
  createWebWorldHost,
  readSharedChoiceVote,
  seededStream,
  withSharedChoice,
  type Capabilities,
  type RiderSheet,
  type SessionV1,
} from './index.js';

const sampleManifest: WorldManifestV1 = {
  apiVersion: API_VERSION,
  id: 'test-world',
  version: '1.0.0',
  title: 'Test World',
  caption: 'A unit test world.',
  ageRating: 'everyone',
  tiers: { basic: true, lite: true, full: true },
  minutes: [5, 20],
  machines: ['bike'],
  needs: [],
  motion: 'lively',
  character: 'own',
  badges: [{ id: 'finish', title: 'Finished' }],
  race: { meters: 10000 },
  together: { riders: 5 },
  restarts: true,
  announcer: [{ id: 'go-1', group: 'go', text: 'GO!', size: 'big' }],
};

const sampleRider: RiderSheet = {
  id: 'rider-1',
  name: 'Nova',
  username: 'NovaPilot',
  character: 'cyclist',
  palette: { main: '#38b6ff', accent: '#ffd35a' },
  cosmetics: [],
  level: 7,
};

const sampleCaps: Capabilities = {
  machine: 'bike',
  power: true,
  resistance: true,
  heartRate: false,
  buttons: false,
  lean: false,
  reducedMotion: false,
  qualityTier: 'full',
  layout: 'desktop',
  safeAreaInsets: { top: 0, right: 0, bottom: 0, left: 0 },
};

const sampleSession: SessionV1 = {
  phase: 'main',
  budgetSeconds: 600,
  curveScale: 1,
  seed: 42,
  race: {
    meters: 10000,
    ghosts: [
      { id: 'best-1', kind: 'best', label: 'Your best', seconds: 900, trace: [0, 0.5, 1] },
      { id: 'mate-2', kind: 'rider', label: 'Kai', seconds: 920, trace: [0, 1] },
    ],
  },
  party: {
    code: 'ABCD',
    me: 'rider-1',
    riders: [
      { id: 'rider-1', name: 'Nova', palette: { main: '#38b6ff', accent: '#ffd35a' }, level: 7 },
      { id: 'mate-2', name: 'Kai', palette: { main: '#ff5a2a', accent: '#ffffff' }, level: 5 },
    ],
  },
};

describe('@arcady/sdk protocol & API_VERSION', () => {
  it('locks API_VERSION to 1 and enforces manifest guardrails (minutes 2..180, basic tier required)', () => {
    expect(API_VERSION).toBe(1);
    expect(WorldManifestV1.safeParse(sampleManifest).success).toBe(true);
    expect(WorldManifestV1.safeParse({ ...sampleManifest, apiVersion: 2 }).success).toBe(false);
    expect(WorldManifestV1.safeParse({ ...sampleManifest, minutes: [0.5, 10] }).success).toBe(false);
    expect(WorldManifestV1.safeParse({ ...sampleManifest, minutes: [20, 5] }).success).toBe(false);
    expect(WorldManifestV1.safeParse({ ...sampleManifest, minutes: [5, 300] }).success).toBe(false);
    expect(WorldManifestV1.safeParse({ ...sampleManifest, tiers: { basic: false } }).success).toBe(false);
  });

  it('validates HostToWorldV1 and WorldToHostV1 schemas strictly', () => {
    const validInit = {
      v: 1,
      from: 'host',
      type: 'init',
      rider: sampleRider,
      session: sampleSession,
      caps: sampleCaps,
      hostTs: 100,
    };
    expect(HostToWorldV1.safeParse(validInit).success).toBe(true);
    expect(HostToWorldV1.safeParse({ ...validInit, v: 2 }).success).toBe(false);

    const validHoldTick = {
      v: 1,
      from: 'world',
      type: 'holdTick',
      id: 'sprint-1',
      left: 12,
      held: 0.5,
      state: 'on',
      effort: 1.1,
      gauge: '120 m',
    };
    expect(WorldToHostV1.safeParse(validHoldTick).success).toBe(true);
    expect(WorldToHostV1.safeParse({ ...validHoldTick, held: 1.5 }).success).toBe(false);
  });
});

describe('@arcady/sdk transport auto-selection', () => {
  it('selects Godot, iOS WKWebView, Android WebView, and iframe transports in priority order', () => {
    const sent: unknown[] = [];
    const godotWin = {
      __arcadyHost: { postMessage: (p: unknown) => sent.push(p) },
      webkit: { messageHandlers: { arcady: { postMessage: () => {} } } },
      ArcadyAndroid: { postMessage: () => {} },
    } as unknown as Window;
    const tGodot = autoTransport(godotWin);
    expect(tGodot.kind).toBe('godot');
    tGodot.send({ hello: 1 });
    expect(sent[0]).toBe('{"hello":1}');
    const got: unknown[] = [];
    tGodot.onMessage((m) => got.push(m));
    (godotWin as unknown as { __arcadyReceive: (p: string) => void }).__arcadyReceive('{"ok":true}');
    expect(got).toEqual([{ ok: true }]);
    tGodot.dispose();

    const iosWin = {
      webkit: { messageHandlers: { arcady: { postMessage: (p: unknown) => sent.push(p) } } },
    } as unknown as Window;
    const tIos = autoTransport(iosWin);
    expect(tIos.kind).toBe('ios-wkwebview');
    tIos.dispose();

    const androidWin = {
      ArcadyAndroid: { postMessage: (p: string) => sent.push(p) },
    } as unknown as Window;
    const tAndroid = autoTransport(androidWin);
    expect(tAndroid.kind).toBe('android-webview');
    tAndroid.dispose();

    const listeners = new Map<string, (ev: MessageEvent) => void>();
    const fakeParent = { postMessage: vi.fn() };
    const iframeWin = {
      parent: fakeParent,
      addEventListener: (k: string, fn: (ev: MessageEvent) => void) => listeners.set(k, fn),
      removeEventListener: (k: string) => listeners.delete(k),
    } as unknown as Window;
    const tIframe = autoTransport(iframeWin);
    expect(tIframe.kind).toBe('iframe');
    tIframe.send({ ping: 1 });
    expect(fakeParent.postMessage).toHaveBeenCalledWith({ ping: 1 }, '*');
    tIframe.dispose();
  });
});

describe('@arcady/sdk end-to-end host <-> world plugins', () => {
  it('delivers all readings before a frame and submits the result before a long closing scene', async () => {
    let time = 1000;
    const pair = createMemoryTransportPair();
    const host = createWebWorldHost({ transport: pair.host, now: () => time });
    host.on('hello', () => host.sendInit({ rider: sampleRider, session: sampleSession, caps: sampleCaps }));
    const world = await connect({ manifest: sampleManifest, transport: pair.world });
    const samples: number[][] = [];
    const results: number[] = [];
    world.on('reading', ({ body, hostTs }) => samples.push([body.effort, hostTs]));
    host.on('finish', ({ result }) => results.push(result.closingSeconds ?? 0));
    for (const effort of [1.3, 0.8]) {
      time += 50;
      host.sendBody({ effort, cadenceRpm: 90, reserve: 1, zone: 4, moving: true });
    }
    expect(samples).toEqual([[1.3, 1050], [0.8, 1100]]);
    world.frame(0.1);
    expect(world.body.rawEffort).toBe(0.8);
    world.finish({ score: 42, closingSeconds: 40 });
    world.finish({ score: 42 });
    expect(results).toEqual([40]);
  });

  it('loads rider progress before connect and refreshes it on replay', async () => {
    const pair = createMemoryTransportPair();
    const host = createWebWorldHost({ transport: pair.host });
    const writes: string[] = [];
    host.on('remember', (msg) => writes.push(msg.kept));
    host.on('hello', () => {
      host.sendInit({ rider: sampleRider, session: sampleSession, caps: sampleCaps });
    });
    const world = await connect({ manifest: sampleManifest, transport: pair.world });
    expect(world.memory.kept).toBeNull();
    world.memory.keep({ pokos: ['Pip'] });
    expect(world.memory.kept).toEqual({ pokos: ['Pip'] });
    world.memory.keep('x'.repeat(4000));
    expect(writes).toEqual(['{"pokos":["Pip"]}']);
    host.sendAgain({ ...sampleSession, memory: { rides: 1, kept: '{"pokos":["Sunny"]}' } });
    expect(world.memory.rides).toBe(1);
    expect(world.memory.kept).toEqual({ pokos: ['Sunny'] });
  });

  it('handles init, body, caps updates, holds, choices, race, party, pause, again, and latency ping/pong', async () => {
    let clockMs = 1000;
    const pair = createMemoryTransportPair();
    const host = createWebWorldHost({ transport: pair.host, now: () => clockMs });

    const received: string[] = [];
    host.onAny((m) => received.push(m.type));
    host.on('hello', () => {
      host.sendInit({ rider: sampleRider, session: sampleSession, caps: sampleCaps });
    });

    const world = await connect({ manifest: sampleManifest, transport: pair.world });
    expect(world.apiVersion).toBe(1);
    expect(host.manifest?.id).toBe('test-world');

    // Ping/pong round-trip latency measurement
    clockMs = 1010;
    const seq = host.ping();
    expect(seq).toBe(1);
    expect(host.stats().pongsReceived).toBe(1);
    expect(host.stats().lastRttMs).toBeGreaterThanOrEqual(0);

    // Live caps update (layout + safeAreaInsets)
    const capsEvents: Capabilities[] = [];
    world.on('caps', ({ caps }) => capsEvents.push({ ...caps }));
    host.sendCaps({
      ...sampleCaps,
      layout: 'phone',
      qualityTier: 'lite',
      safeAreaInsets: { top: 47, right: 0, bottom: 34, left: 0 },
    });
    expect(world.caps.layout).toBe('phone');
    expect(world.caps.safeAreaInsets.top).toBe(47);
    expect(capsEvents).toHaveLength(1);

    // Body + Race + Party stepping
    host.sendBody({ effort: 1.2, cadenceRpm: 92, reserve: 0.9, zone: 5, moving: true });
    host.sendRace({ seconds: 10, fraction: 0.05, rate: 0.002, done: false });
    host.sendParty({
      seconds: 10,
      meters: 500,
      rate: 12,
      beats: [
        {
          id: 'mate-2',
          meters: 520,
          rate: 12.5,
          effort: 1.05,
          cadenceRpm: 88,
          moving: true,
          progress: 0.052,
          score: 120,
          done: false,
          seconds: null,
          here: true,
          shared: JSON.stringify(withSharedChoice({ line: 2 }, { k: 'fork', i: 2, t: true })),
        },
      ],
    });
    for (let i = 0; i < 10; i++) world.frame(0.1);
    expect(world.body.effort).toBeGreaterThan(0.9);
    expect(world.race?.fraction).toBeGreaterThan(0.05);
    expect(world.race?.distanceMeters).toBeCloseTo(world.race!.fraction * world.race!.meters);
    expect(world.race?.speedMps).toBeCloseTo(world.race!.rate * world.race!.meters);
    expect(world.party?.mates[0]?.gap).toBeGreaterThan(0);
    expect(readSharedChoiceVote(world.party?.mates[0]?.shared, 'fork')).toEqual({ k: 'fork', i: 2, t: true });

    const confirmed: number[] = [];
    world.on('partyActed', ({ n }) => confirmed.push(n));
    for (const n of [0, 1, 1, 0, 2]) {
      host.sendPartyActed({ n, at: 10, sender: 'mate-2', id: 'help-' + n, kind: 'help', data: '{}' });
    }
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(confirmed).toEqual([0, 1, 2]);

    // Holds plugin
    const holdResults: Array<{ id: string; won: boolean }> = [];
    world.on('hold', (e) => holdResults.push({ id: e.id, won: e.won }));
    world.holds.start(
      { id: 'sprint-1', kicker: 'Sprint', label: 'Hold 100%', min: 1.0, seconds: 3, need: 0.6, intro: 0 },
      { won: { title: 'Won!' }, lost: { title: 'Missed' } },
    );
    for (let i = 0; i < 35; i++) world.frame(0.1);
    expect(holdResults).toEqual([{ id: 'sprint-1', won: true }]);
    expect(received).toContain('holdStart');
    expect(received).toContain('holdEnd');

    // Choices plugin (party follow + explicit tap)
    let openChoiceId = '';
    host.on('choice', (m) => {
      if (m.choice) openChoiceId = m.choice.id;
    });
    const resolved: string[] = [];
    host.on('choiceResolved', (m) => resolved.push(`${m.choiceId}:${m.optionIndex}:${m.how}`));
    const c = world.choices.createPartyChoice(
      'fork',
      [
        { name: 'Left', effort: { other: 'Easy' } },
        { name: 'Center', effort: { min: 0.9, seconds: 10 } },
        { name: 'Right', effort: { min: 1.1, seconds: 10 } },
      ],
      { mode: 'follow', party: world.party },
    );
    c.open();
    expect(openChoiceId).toContain('fork-');
    expect(c.state.selected).toBe(2);
    host.sendParty({ seconds: 18, meters: 600, rate: 10, beats: [{
      id: 'mate-2', here: false, moving: false, meters: 520, rate: 0, effort: 0, cadenceRpm: 0,
      score: 120, seconds: null, done: false, progress: 0.052,
      shared: JSON.stringify(withSharedChoice({}, { k: 'fork', i: 2, t: true })),
    }] });
    c.step(0.1);
    expect(c.state.selected).toBe(c.defaultIndex);
    host.sendChoiceSelect(openChoiceId, 1);
    let settled: number | null = null;
    for (let i = 0; i < 90 && settled === null; i++) settled = c.step(0.1);
    expect(settled).toBe(1);
    expect(resolved).toEqual(['fork:1:tapped']);

    // Pause freezes world.frame(dt)
    host.sendPause(true);
    const prevSec = world.race!.seconds;
    world.frame(0.5);
    expect(world.race!.seconds).toBe(prevSec);
    host.sendPause(false);

    // Again resets round cleanly
    let againFired = false;
    world.on('again', () => {
      againFired = true;
    });
    host.sendAgain({ ...sampleSession, seed: 99 });
    expect(againFired).toBe(true);
    expect(world.race!.fraction).toBe(0);

    // Seeded determinism
    expect(seededStream(42, 'a')()).toBe(seededStream(42, 'a')());

    host.dispose();
  });

  it('enforces API_VERSION, Zod validation, and per-type rate limiting in createWebWorldHost', () => {
    let clockMs = 0;
    const pair = createMemoryTransportPair();
    const drops: string[] = [];
    const host = createWebWorldHost({
      transport: pair.host,
      now: () => clockMs,
      rateLimits: { hud: { capacity: 2, refillPerSecond: 1 } },
    });
    host.onDrop((reason) => drops.push(reason));

    // Wrong API version dropped
    pair.world.send({ v: 99, from: 'world', type: 'hud', hud: { score: 1 } });
    // Invalid schema dropped
    pair.world.send({ v: 1, from: 'world', type: 'hud', hud: { score: 'not-a-number' } });
    // 3 rapid valid hud messages with capacity=2 -> 3rd rate-limited
    pair.world.send({ v: 1, from: 'world', type: 'hud', hud: { score: 10 } });
    pair.world.send({ v: 1, from: 'world', type: 'hud', hud: { score: 20 } });
    pair.world.send({ v: 1, from: 'world', type: 'hud', hud: { score: 30 } });

    expect(drops).toEqual(['version', 'invalid', 'rate-limit']);
    expect(host.stats()).toMatchObject({
      accepted: 2,
      droppedVersion: 1,
      droppedInvalid: 1,
      droppedRateLimited: 1,
    });

    // After 1.5s token refills -> accepted again
    clockMs = 1500;
    pair.world.send({ v: 1, from: 'world', type: 'hud', hud: { score: 40 } });
    expect(host.stats().accepted).toBe(3);

    host.dispose();
  });
});

describe('single-player creator API', () => {
  async function setup(race?: SessionV1['race']) {
    const pair = createMemoryTransportPair();
    const host = createWebWorldHost({ transport: pair.host });
    const session = { ...sampleSession, party: undefined, race };
    host.on('hello', () => host.sendInit({ rider: sampleRider, session, caps: sampleCaps }));
    const world = await connect({
      manifest: { ...sampleManifest, together: undefined, race: race ? { meters: 10000 } : undefined },
      transport: pair.world,
    });
    const pedal = (effort = 1, speedMps = 10) =>
      host.sendBody({ effort, speedMps, cadenceRpm: 90, reserve: 1, zone: 4, moving: effort > 0 });
    return { host, world, session, pedal };
  }

  it('credits moving time and effort independently of game progress or race metadata', async () => {
    const { host, world, pedal } = await setup();
    expect(world.race).toBeNull();
    const transitions: string[] = [];
    world.on('paused', () => transitions.push('paused'));
    world.on('resumed', () => transitions.push('resumed'));
    const leg = world.ride({ meters: 20 });
    pedal(0.5);
    world.frame(1);
    host.sendPause(true);
    world.frame(30);
    host.sendPause(false);
    pedal(0);
    world.frame(3);
    pedal(1);
    world.frame(1);
    expect(await leg).toEqual({
      elapsedSeconds: 5,
      movingSeconds: 2,
      distanceMeters: 20,
      effortSeconds: 1.5,
    });
    expect(transitions).toEqual(['paused', 'resumed']);
    const second = world.ride({ meters: 5 });
    world.frame(0.5);
    expect((await second)?.distanceMeters).toBe(5);
    expect(world.stats.distanceMeters).toBe(25);
    await expect(world.ride({ meters: 0 })).rejects.toThrow();
  });

  it('judges a sprint, a capped effort band and a stopped rider', async () => {
    const { world, pedal } = await setup();
    pedal();
    world.frame(2);
    const request = { effort: 0.85, seconds: 3, intro: 0 };
    const sprint = world.sprint(request);
    await expect(world.sprint(request)).rejects.toThrow();
    world.frame(3.1);
    expect(await sprint).toBe(true);
    const band = world.sprint({ ...request, max: 0.9 });
    world.frame(3);
    expect(await band).toBe(false);
    pedal(0);
    const stopped = world.sprint(request);
    world.frame(3);
    expect(await stopped).toBe(false);
    await expect(world.sprint({ ...request, max: 0.5 })).rejects.toThrow();
  });

  it('offers stable keys with hands-free defaults, optional taps and no stale input', async () => {
    const { host, world } = await setup();
    const request = {
      id: 'moon',
      default: 'deck',
      options: [
        { key: 'outer', name: 'Outer' },
        { key: 'deck', name: 'Deck' },
      ],
    } as const;
    let id = '';
    host.on('choice', ({ choice }) => {
      if (choice) id = choice.id;
    });
    const first = world.choose(request);
    const stale = id;
    world.frame(8);
    expect(await first).toBe('deck');
    const second = world.choose(request);
    host.sendChoiceSelect(id, 0);
    host.sendChoiceSelect(stale, 1);
    world.frame(8);
    expect(await second).toBe('outer');
    await expect(world.choose<string>({ ...request, default: 'missing' })).rejects.toThrow();
  });

  it('keeps crossing the course separate from completing the game', async () => {
    const { host, world, session } = await setup({ meters: 10000, ghosts: [] });
    const distance = vi.fn(),
      completed = vi.fn(),
      finish = vi.fn();
    world.on('distanceReached', distance);
    world.on('completed', completed);
    host.on('finish', finish);
    host.sendRace({ seconds: 750, fraction: 1, rate: 0, done: true });
    world.frame(0.1);
    world.frame(0.1);
    expect(distance).toHaveBeenCalledExactlyOnceWith({ meters: 10000, seconds: 750 });
    expect(completed).not.toHaveBeenCalled();
    world.finish({ score: 1200 });
    world.finish({ score: 1 });
    expect(finish).toHaveBeenCalledTimes(1);
    expect(completed).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ score: 1200, outcome: 'completed' }),
    );
    host.sendAgain(session);
    world.finish({ score: 0, outcome: 'left' });
    expect(completed).toHaveBeenCalledTimes(1);
  });

  it('cancels pending activities on restart, finish, manual stop and teardown', async () => {
    const { world, host, session } = await setup();
    const sprint = () => world.sprint({ effort: 0.85, seconds: 15 });
    const a = sprint(),
      b = world.ride({ meters: 100 }),
      c = world.choose({
        id: 'fork',
        default: 'a',
        options: [
          { key: 'a', name: 'A' },
          { key: 'b', name: 'B' },
        ],
      });
    host.sendAgain(session);
    expect(await Promise.all([a, b, c])).toEqual([null, null, null]);
    const d = sprint();
    world.holds.stop(true);
    expect(await d).toBeNull();
    const e = sprint();
    world.finish({ score: 5 });
    expect(await e).toBeNull();
    host.sendAgain(session);
    const f = sprint();
    host.sendTeardown();
    expect(await f).toBeNull();
  });
});
