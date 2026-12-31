import {
  EMOTE_SECONDS,
  MAX_SHARED_CHARS,
  type Emote,
  type Emoted,
  type Party,
  type PartyBeat,
  type PartyRider,
} from './protocol.js';

// Match Arcady room presence and extrapolation limits.
const CARRY_SECONDS = 4;
const AWAY_SECONDS = 6;

function stop(mate: Mate) {
  mate.moving = false;
  mate.rate = mate.sideways = mate.effort = mate.rawEffort = mate.avg2sEffort = mate.cadenceRpm = 0;
  mate.doing = '';
}

export interface Emoting {
  id: Emote;
  from: string;
  seconds: number;
}

export interface Mate extends PartyRider {
  meters: number;
  across: number;
  gap: number;
  rate: number;
  sideways: number;
  effort: number;
  rawEffort: number;
  avg2sEffort: number;
  cadenceRpm: number;
  moving: boolean;
  doing: string;
  progress: number | null;
  score: number;
  done: boolean;
  seconds: number | null;
  here: boolean;
  shared: unknown;
  emote?: Emoting | null;
}

export interface PartyState {
  readonly code: string;
  readonly me: PartyRider;
  readonly mates: readonly Mate[];
  readonly seats: readonly string[];
  seconds: number;
  meters: number;
  rate: number;
  place: number;
  effort: number;
  emote?: Emoting | null;
  share(value: unknown): void;
  /** Publish this rider's lateral position, lateral velocity, and action state (10 Hz Party.sync). */
  pose(across: number, sideways?: number, doing?: string): void;
  /** Broadcast an ordered (or keyed claimable) multiplayer event to the room (Party.sync `act`). */
  act(kind: string, data: unknown, key?: string): void;
}

export interface PartyClock {
  state: PartyState;
  said(m: { seconds: number; meters: number; rate: number; beats: readonly PartyBeat[]; emotes?: readonly Emoted[] }): void;
  frame(dt: number, myEffort: number): void;
  reset(p: Party): void;
}

const parseShared = (text: string | undefined): unknown => {
  if (text === undefined) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
};

export function createPartyClock(
  given: Party,
  sendShare: (text: string) => void,
  sendPose?: (across: number, sideways: number, doing?: string) => void,
  sendAct?: (id: string, kind: string, data: string, key?: string) => void,
): PartyClock {
  const mates: Mate[] = [];
  const seats: string[] = [];
  let told = new Map<string, PartyBeat & { sampledAt: number }>();
  let mine = { seconds: 0, meters: 0, rate: 0 };
  let heard = false;
  let lastSnapshot = -Infinity;
  let lastShared = '';
  let actSeq = 0;
  let shownEmotes = new Set<string>();

  const state: PartyState = {
    code: given.code,
    me: given.riders.find((r) => r.id === given.me) ?? given.riders[0]!,
    mates,
    seats,
    seconds: 0,
    meters: 0,
    rate: 0,
    place: 1,
    effort: 0,
    emote: null,
    share(value: unknown) {
      const text = JSON.stringify(value);
      if (text === undefined || text.length > MAX_SHARED_CHARS) {
        console.error(`[arcady/party] shared payload exceeds ${MAX_SHARED_CHARS} chars (${text?.length ?? 0})`);
        return;
      }
      if (text !== lastShared) {
        lastShared = text;
        sendShare(text);
      }
    },
    pose(across: number, sideways = 0, doing?: string) {
      sendPose?.(across, sideways, doing);
    },
    act(kind: string, data: unknown, key?: string) {
      const text = JSON.stringify(data ?? null);
      if (text === undefined || text.length > MAX_SHARED_CHARS) {
        console.error(`[arcady/party] act payload exceeds ${MAX_SHARED_CHARS} chars (${text?.length ?? 0})`);
        return;
      }
      sendAct?.(`${state.me.id}-${++actSeq}`, kind.slice(0, 32), text, key?.slice(0, 64));
    },
  };

  const reset = (p: Party) => {
    told = new Map();
    mine = { seconds: 0, meters: 0, rate: 0 };
    heard = false;
    lastSnapshot = -Infinity;
    lastShared = '';
    shownEmotes = new Set();
    Object.assign(state, {
      code: p.code,
      me: p.riders.find((r) => r.id === p.me) ?? p.riders[0]!,
      seconds: 0,
      meters: 0,
      rate: 0,
      place: 1,
      effort: 0,
      emote: null,
    });
    seats.splice(0, seats.length, ...p.riders.map((r) => r.id));
    mates.splice(
      0,
      mates.length,
      ...p.riders
        .filter((r) => r.id !== p.me)
        .map((r): Mate => ({
          ...r,
          meters: 0,
          across: 0,
          gap: 0,
          rate: 0,
          sideways: 0,
          effort: 0,
          rawEffort: 0,
          avg2sEffort: 0,
          cadenceRpm: 0,
          moving: false,
          doing: '',
          progress: null,
          score: 0,
          done: false,
          seconds: null,
          here: false,
          shared: null,
          emote: null,
        })),
    );
  };

  reset(given);

  return {
    state,
    reset,
    said(m) {
      // One ordered room timeline per ride. A late response cannot rewind it.
      if (m.seconds <= lastSnapshot) return;
      lastSnapshot = m.seconds;
      if (!heard && m.meters > 1) {
        Object.assign(state, { seconds: m.seconds, meters: m.meters, rate: m.rate });
        for (const b of m.beats) {
          const s = mates.find((x) => x.id === b.id);
          if (s) s.meters = b.meters;
        }
      }
      heard = true;
      const lag = Math.max(0, state.seconds - m.seconds);
      mine = { seconds: m.seconds + lag, meters: m.meters + m.rate * Math.min(lag, CARRY_SECONDS), rate: m.rate };
      for (const b of m.beats) {
        const s = mates.find((x) => x.id === b.id);
        if (!s) continue;
        const was = told.get(b.id);
        const age = (b.age ?? 0) + lag;
        const sampledAt = m.seconds - (b.age ?? 0);
        if (was && (was.done || (sampledAt + 0.001 < was.sampledAt && b.here && !b.done))) continue;
        told.set(b.id, { ...b, age, sampledAt });
        Object.assign(s, {
          moving: b.moving,
          doing: b.doing ?? '',
          rawEffort: b.rawEffort ?? b.effort,
          avg2sEffort: b.avg2sEffort ?? b.effort,
          progress: b.progress,
          score: b.score,
          done: b.done,
          seconds: b.seconds,
          here: b.here && age < AWAY_SECONDS,
        });
        if (!s.here || !s.moving || s.done || age >= CARRY_SECONDS) stop(s);
        if (b.shared !== was?.shared) s.shared = parseShared(b.shared);
      }
      for (const e of m.emotes ?? []) {
        const key = `${e.from}:${e.at}`;
        const on = e.to === state.me.id ? state : mates.find((x) => x.id === e.to);
        if (!on || shownEmotes.has(key)) continue;
        shownEmotes.add(key);
        on.emote = { id: e.id, from: e.from, seconds: e.age };
      }
    },
    frame(dt, myEffort) {
      const ease = (seconds: number) => 1 - Math.exp(-dt / seconds);
      mine.seconds += dt;
      mine.meters += mine.rate * dt;
      state.seconds = mine.seconds;
      state.rate += (mine.rate - state.rate) * ease(0.6);
      const on = state.meters + state.rate * dt;
      state.meters = Math.max(state.meters, on + (mine.meters - on) * ease(0.8));

      for (const target of [state, ...mates]) {
        if (target.emote && (target.emote.seconds += dt) > EMOTE_SECONDS) target.emote = null;
      }

      let ahead = 0;
      let sum = myEffort;
      let count = 1;
      for (const s of mates) {
        const b = told.get(s.id);
        if (b) {
          b.age = (b.age ?? 0) + dt;
          if (b.age >= AWAY_SECONDS) s.here = false;
          if (!s.here || b.done || b.age >= CARRY_SECONDS) stop(s);
          const going = s.moving ? b.rate : 0;
          b.meters += going * dt;
          s.rate += (going - s.rate) * ease(0.6);
          const next = s.meters + s.rate * dt;
          s.meters = Math.max(s.meters, next + (b.meters - next) * ease(0.8));
          const targetAcross = b.across ?? 0;
          const targetSideways = s.moving ? (b.sideways ?? 0) : 0;
          s.sideways += (targetSideways - s.sideways) * ease(0.35);
          s.across += (targetAcross - s.across) * ease(0.25);
          s.effort += ((s.moving ? b.effort : 0) - s.effort) * ease(0.5);
          s.cadenceRpm += ((s.moving ? b.cadenceRpm : 0) - s.cadenceRpm) * ease(0.5);
        }
        s.gap = s.meters - state.meters;
        if (s.gap > 0) ahead++;
        if (s.here && !s.done) {
          sum += s.effort;
          count++;
        }
      }
      state.place = 1 + ahead;
      state.effort = sum / count;
    },
  };
}
