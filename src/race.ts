import { type Ghost, type Race, ghostAt, ghostTimeAt } from './protocol.js';

export interface GhostState {
  readonly id: string;
  readonly kind: Ghost['kind'];
  readonly label: string;
  readonly seconds: number;
  fraction: number;
  done: boolean;
  /** Seconds the rider is ahead of this ghost (negative when behind). */
  ahead: number;
}

export interface RaceState {
  readonly meters: number;
  fraction: number;
  /** Fraction of the course per second on the v1 wire. Prefer speedMps in game code. */
  rate: number;
  readonly distanceMeters: number;
  readonly speedMps: number;
  seconds: number;
  started: boolean;
  done: boolean;
  place: number;
  readonly ghosts: readonly GhostState[];
}

export interface RaceClock {
  state: RaceState;
  said(m: { seconds: number; fraction: number; rate: number; done: boolean }): void;
  frame(dt: number): boolean;
  reset(race: Race): void;
  live(id: string, m: { meters: number; rate: number; done: boolean; seconds: number | null }): void;
}

const GHOST_COLORS: Record<Ghost['kind'], string> = {
  best: '#ffd35a',
  last: '#6fe3ff',
  past: '#c9b8ff',
  pacer: '#ffffff',
  rider: '#8dffb4',
};

export const ghostColor = (kind: Ghost['kind']): string => GHOST_COLORS[kind];

export const clockText = (s: number): string =>
  `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}.${Math.floor((s * 10) % 10)}`;

export function createRaceClock(race: Race): RaceClock {
  let from: Race = race;
  let told = { seconds: 0, fraction: 0, rate: 0, done: false };
  let heard = false;
  let doneSaid = false;
  const riders = new Map<string, { fraction: number; rate: number; done: boolean; seconds: number | null }>();
  const ghosts: GhostState[] = [];
  const state: RaceState = {
    meters: race.meters,
    get distanceMeters() { return this.meters * this.fraction; },
    get speedMps() { return this.meters * this.rate; },
    fraction: 0,
    rate: 0,
    seconds: 0,
    started: false,
    done: false,
    place: 1,
    ghosts,
  };

  const reset = (next: Race) => {
    from = next;
    told = { seconds: 0, fraction: 0, rate: 0, done: false };
    heard = false;
    doneSaid = false;
    riders.clear();
    ghosts.splice(
      0,
      ghosts.length,
      ...next.ghosts.map((g) => ({
        id: g.id,
        kind: g.kind,
        label: g.label,
        seconds: g.seconds,
        fraction: 0,
        done: false,
        ahead: 0,
      })),
    );
    Object.assign(state, {
      meters: next.meters,
      fraction: 0,
      rate: 0,
      seconds: 0,
      started: false,
      done: false,
      place: 1,
    });
  };

  reset(race);

  return {
    state,
    reset,
    said(m) {
      if (!heard && m.fraction > 0.002) {
        state.fraction = m.fraction;
        state.seconds = m.seconds;
        state.rate = m.rate;
      }
      heard = true;
      told = { ...m };
    },
    live(id, m) {
      const was = riders.get(id);
      const fraction = Math.min(1, m.meters / from.meters);
      riders.set(id, {
        fraction: m.done ? 1 : fraction,
        rate: m.done ? 0 : m.rate / from.meters,
        done: m.done,
        seconds: m.seconds,
      });
      const s = ghosts.find((g) => g.id === id);
      if (s && !was && fraction > 0.002) s.fraction = fraction;
    },
    frame(dt) {
      told.seconds += told.done || told.rate === 0 ? 0 : dt;
      told.fraction = Math.min(1, told.fraction + told.rate * dt);
      state.started ||= told.fraction > 0;
      state.rate += (told.rate - state.rate) * (1 - Math.exp(-dt / 0.6));
      const on = state.fraction + state.rate * dt;
      state.fraction = Math.min(1, Math.max(state.fraction, on + (told.fraction - on) * (1 - Math.exp(-dt / 0.8))));
      if (told.done) state.fraction = 1;
      state.seconds = told.seconds;

      let ahead = 0;
      from.ghosts.forEach((g, i) => {
        const s = ghosts[i]!;
        if (g.kind === 'rider') {
          const r = riders.get(g.id);
          if (r) {
            r.fraction = Math.min(1, r.fraction + r.rate * dt);
            const next = s.fraction + r.rate * dt;
            s.fraction = r.done ? 1 : Math.min(1, Math.max(s.fraction, next + (r.fraction - next) * (1 - Math.exp(-dt / 0.8))));
            s.done = r.done;
          }
          const pace = Math.max(1e-5, s.fraction < state.fraction ? r?.rate ?? 0 : state.rate, 2 / from.meters);
          s.ahead = (state.fraction - s.fraction) / pace;
          if (state.done || told.done ? r?.done === true && (r.seconds ?? Infinity) < state.seconds : s.fraction > state.fraction) {
            ahead++;
          }
          return;
        }
        s.fraction = ghostAt(g, state.seconds);
        s.done = state.seconds >= g.seconds;
        s.ahead = ghostTimeAt(g, state.fraction) - state.seconds;
        if (state.done || told.done ? g.seconds < state.seconds : s.fraction > state.fraction) ahead++;
      });

      state.place = 1 + ahead;
      state.done = told.done;
      if (told.done && !doneSaid) {
        doneSaid = true;
        return true;
      }
      return false;
    },
  };
}
