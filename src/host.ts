import {
  API_VERSION,
  HostToWorldV1,
  WorldToHostV1,
  type Body,
  type Capabilities,
  type Emoted,
  type PartyBeat,
  type RiderSheet,
  type SessionV1,
  type WorldManifestV1,
} from './protocol.js';
import { createIframeHostTransport, type HostTransport } from './transport.js';

export interface RateLimitRule {
  /** Maximum messages allowed in a burst. */
  capacity: number;
  /** Sustained messages per second. */
  refillPerSecond: number;
}

export interface HostStats {
  accepted: number;
  droppedInvalid: number;
  droppedVersion: number;
  droppedRateLimited: number;
  lastRttMs: number | null;
  avgRttMs: number | null;
  pingsSent: number;
  pongsReceived: number;
}

export interface WebWorldHostOptions {
  transport?: HostTransport;
  iframe?: HTMLIFrameElement;
  targetOrigin?: string;
  rateLimits?: Partial<Record<WorldToHostV1['type'], RateLimitRule>>;
  now?: () => number;
}

const DEFAULT_RATE_LIMITS: Record<WorldToHostV1['type'], RateLimitRule> = {
  hello: { capacity: 2, refillPerSecond: 1 },
  ready: { capacity: 4, refillPerSecond: 1 },
  hud: { capacity: 250, refillPerSecond: 125 },
  target: { capacity: 120, refillPerSecond: 60 },
  progress: { capacity: 250, refillPerSecond: 125 },
  holdStart: { capacity: 6, refillPerSecond: 2 },
  holdTick: { capacity: 130, refillPerSecond: 65 },
  holdEnd: { capacity: 6, refillPerSecond: 2 },
  window: { capacity: 8, refillPerSecond: 3 },
  choice: { capacity: 250, refillPerSecond: 125 },
  choiceResolved: { capacity: 6, refillPerSecond: 2 },
  resistance: { capacity: 250, refillPerSecond: 125 },
  save: { capacity: 10, refillPerSecond: 2 },
  remember: { capacity: 5, refillPerSecond: 1 },
  partyShare: { capacity: 15, refillPerSecond: 5 },
  partyAct: { capacity: 15, refillPerSecond: 8 },
  partyPose: { capacity: 60, refillPerSecond: 30 },
  moment: { capacity: 10, refillPerSecond: 2 },
  award: { capacity: 6, refillPerSecond: 2 },
  announce: { capacity: 6, refillPerSecond: 3 },
  caption: { capacity: 20, refillPerSecond: 10 },
  fps: { capacity: 8, refillPerSecond: 4 },
  slow: { capacity: 4, refillPerSecond: 0.5 },
  finish: { capacity: 2, refillPerSecond: 0.5 },
  tornDown: { capacity: 2, refillPerSecond: 1 },
  still: { capacity: 4, refillPerSecond: 2 },
  pong: { capacity: 40, refillPerSecond: 20 },
};

type MessageByType<T extends WorldToHostV1['type']> = Extract<WorldToHostV1, { type: T }>;
type OutgoingHost = HostToWorldV1 extends infer M ? (M extends { type: string } ? Omit<M, 'v' | 'from'> : never) : never;

export interface WebWorldHost {
  readonly apiVersion: typeof API_VERSION;
  readonly manifest: WorldManifestV1 | null;
  sendInit(payload: { rider: RiderSheet; session: SessionV1; caps: Capabilities }): void;
  sendBody(body: Body): void;
  sendRace(race: { seconds: number; fraction: number; rate: number; done: boolean }): void;
  sendPace(pace: { seconds: number; meters: number; rate: number }): void;
  sendParty(party: { seconds: number; meters: number; rate: number; beats: PartyBeat[]; emotes?: Emoted[] }): void;
  sendPartyActed(acted: { n: number; at: number; sender: string; id: string; kind: string; data: string; key?: string }): void;
  sendPartyMissed(missed: { key: string; by: string }): void;
  sendChoiceSelect(id: string, index: 0 | 1 | 2): void;
  sendPause(paused: boolean): void;
  sendCaps(caps: Capabilities): void;
  sendAgain(session: SessionV1): void;
  sendStill(still: boolean): void;
  sendTeardown(): void;
  ping(): number;
  on<T extends WorldToHostV1['type']>(type: T, fn: (msg: MessageByType<T>) => void): () => void;
  onAny(fn: (msg: WorldToHostV1) => void): () => void;
  onDrop(fn: (reason: 'version' | 'invalid' | 'rate-limit', raw: unknown) => void): () => void;
  stats(): HostStats;
  dispose(): void;
}

/**
 * Reference platform host controller for third-party Arcady Web worlds (`API_VERSION = 1`).
 * Validates every incoming message with Zod, enforces `API_VERSION = 1`, applies per-type
 * token-bucket rate limiting, and measures real-time host <-> world round-trip latency.
 */
export function createWebWorldHost(opts: WebWorldHostOptions): WebWorldHost {
  const transport =
    opts.transport ??
    (opts.iframe ? createIframeHostTransport(opts.iframe, opts.targetOrigin ?? '*') : null);
  if (!transport) {
    throw new Error('createWebWorldHost requires either `transport` or `iframe`');
  }

  const now = opts.now ?? (() => performance.now());
  const limits: Record<WorldToHostV1['type'], RateLimitRule> = {
    ...DEFAULT_RATE_LIMITS,
    ...opts.rateLimits,
  };
  const buckets = new Map<string, { tokens: number; at: number }>();

  const typedListeners = new Map<string, Set<(msg: WorldToHostV1) => void>>();
  const anyListeners = new Set<(msg: WorldToHostV1) => void>();
  const dropListeners = new Set<(reason: 'version' | 'invalid' | 'rate-limit', raw: unknown) => void>();

  let manifest: WorldManifestV1 | null = null;
  let seq = 0;
  const rttSamples: number[] = [];
  const stats: HostStats = {
    accepted: 0,
    droppedInvalid: 0,
    droppedVersion: 0,
    droppedRateLimited: 0,
    lastRttMs: null,
    avgRttMs: null,
    pingsSent: 0,
    pongsReceived: 0,
  };

  function allow(type: WorldToHostV1['type']): boolean {
    const rule = limits[type];
    const t = now();
    const bucket = buckets.get(type) ?? { tokens: rule.capacity, at: t };
    const elapsedSec = Math.max(0, (t - bucket.at) / 1000);
    bucket.tokens = Math.min(rule.capacity, bucket.tokens + elapsedSec * rule.refillPerSecond);
    bucket.at = t;
    if (bucket.tokens < 1) {
      buckets.set(type, bucket);
      return false;
    }
    bucket.tokens -= 1;
    buckets.set(type, bucket);
    return true;
  }

  function emitDrop(reason: 'version' | 'invalid' | 'rate-limit', raw: unknown) {
    for (const fn of dropListeners) fn(reason, raw);
  }

  function send(msg: OutgoingHost) {
    const full = { v: API_VERSION, from: 'host' as const, ...msg };
    const checked = HostToWorldV1.safeParse(full);
    if (!checked.success) {
      throw new Error(`Invalid HostToWorldV1 message (${msg.type}): ${checked.error.message}`);
    }
    transport!.send(checked.data);
  }

  const unsubscribe = transport.onMessage((raw) => {
    if (!raw || typeof raw !== 'object') {
      stats.droppedInvalid++;
      emitDrop('invalid', raw);
      return;
    }
    const candidate = raw as Record<string, unknown>;
    if (candidate['v'] !== API_VERSION) {
      stats.droppedVersion++;
      emitDrop('version', raw);
      return;
    }
    const parsed = WorldToHostV1.safeParse(raw);
    if (!parsed.success) {
      stats.droppedInvalid++;
      emitDrop('invalid', raw);
      return;
    }
    const msg = parsed.data;
    if (!allow(msg.type)) {
      stats.droppedRateLimited++;
      emitDrop('rate-limit', msg);
      return;
    }

    stats.accepted++;
    if (msg.type === 'hello') {
      manifest = msg.manifest;
    } else if (msg.type === 'pong') {
      stats.pongsReceived++;
      const rtt = Math.max(0, now() - msg.hostTs);
      stats.lastRttMs = rtt;
      rttSamples.push(rtt);
      if (rttSamples.length > 30) rttSamples.shift();
      stats.avgRttMs = rttSamples.reduce((a, b) => a + b, 0) / rttSamples.length;
    }

    const set = typedListeners.get(msg.type);
    if (set) {
      for (const fn of set) fn(msg);
    }
    for (const fn of anyListeners) fn(msg);
  });

  return {
    apiVersion: API_VERSION,
    get manifest() { return manifest; },
    sendInit({ rider, session, caps }) {
      send({ type: 'init', rider, session, caps, hostTs: now() });
    },
    sendBody(body) {
      send({ type: 'body', body, hostTs: now() });
    },
    sendRace(race) {
      send({ type: 'race', ...race, hostTs: now() });
    },
    sendPace(pace) {
      send({ type: 'pace', ...pace, hostTs: now() });
    },
    sendParty(party) {
      send({ type: 'party', ...party, emotes: party.emotes ?? [], hostTs: now() });
    },
    sendPartyActed(acted) {
      send({ type: 'partyActed', ...acted });
    },
    sendPartyMissed(missed) {
      send({ type: 'partyMissed', ...missed });
    },
    sendChoiceSelect(id, index) {
      send({ type: 'choiceSelect', id, index, hostTs: now() });
    },
    sendPause(paused) {
      send({ type: 'pause', paused, hostTs: now() });
    },
    sendCaps(caps) {
      send({ type: 'caps', caps, hostTs: now() });
    },
    sendAgain(session) {
      send({ type: 'again', session, hostTs: now() });
    },
    sendStill(still) {
      send({ type: 'still', still, hostTs: now() });
    },
    sendTeardown() {
      send({ type: 'teardown', hostTs: now() });
    },
    ping() {
      const next = ++seq;
      stats.pingsSent++;
      send({ type: 'ping', seq: next, hostTs: now() });
      return next;
    },
    on(type, fn) {
      let set = typedListeners.get(type);
      if (!set) {
        set = new Set();
        typedListeners.set(type, set);
      }
      const wrapped = fn as (msg: WorldToHostV1) => void;
      set.add(wrapped);
      return () => { set?.delete(wrapped); };
    },
    onAny(fn) {
      anyListeners.add(fn);
      return () => { anyListeners.delete(fn); };
    },
    onDrop(fn) {
      dropListeners.add(fn);
      return () => { dropListeners.delete(fn); };
    },
    stats() {
      return { ...stats };
    },
    dispose() {
      unsubscribe();
      transport.dispose();
      typedListeners.clear();
      anyListeners.clear();
      dropListeners.clear();
    },
  };
}
