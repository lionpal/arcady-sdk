import { type Rival, type Rivals, rivalAt, rivalTimeAt } from './protocol.js';

export interface RivalState {
  readonly id: string;
  readonly kind: Rival['kind'];
  readonly label: string;
  readonly world?: string;
  meters: number;
  gap: number;
  ahead: number;
}

export interface PaceState {
  seconds: number;
  meters: number;
  rate: number;
  readonly rivals: readonly RivalState[];
  lead: number;
  place: number;
}

export interface PaceClock {
  state: PaceState;
  said(m: { seconds: number; meters: number; rate: number }): void;
  frame(dt: number): void;
  reset(r: Rivals): void;
}

export function createPaceClock(given: Rivals): PaceClock {
  let from = given;
  let told = { seconds: 0, meters: 0, rate: 0 };
  let heard = false;
  const rivals: RivalState[] = [];
  const state: PaceState = { seconds: 0, meters: 0, rate: 0, rivals, lead: 0, place: 1 };

  const reset = (next: Rivals) => {
    from = next;
    told = { seconds: 0, meters: 0, rate: 0 };
    heard = false;
    rivals.splice(
      0,
      rivals.length,
      ...next.rivals.map((r) => ({
        id: r.id,
        kind: r.kind,
        label: r.label,
        ...(r.world ? { world: r.world } : {}),
        meters: 0,
        gap: 0,
        ahead: 0,
      })),
    );
    Object.assign(state, { seconds: 0, meters: 0, rate: 0, lead: 0, place: 1 });
  };

  reset(given);

  return {
    state,
    reset,
    said(m) {
      if (!heard && m.meters > 1) Object.assign(state, m);
      heard = true;
      told = { ...m };
    },
    frame(dt) {
      told.seconds += told.rate > 0 ? dt : 0;
      told.meters += told.rate * dt;
      state.rate += (told.rate - state.rate) * (1 - Math.exp(-dt / 0.6));
      const on = state.meters + state.rate * dt;
      state.meters = Math.max(state.meters, on + (told.meters - on) * (1 - Math.exp(-dt / 0.8)));
      state.seconds = told.seconds;

      let behind = 0;
      from.rivals.forEach((r, i) => {
        const s = rivals[i]!;
        s.meters = rivalAt(r, state.seconds);
        s.gap = state.meters - s.meters;
        s.ahead = rivalTimeAt(r, state.meters) - state.seconds;
        if (s.gap < 0) behind++;
      });
      state.lead = rivals[0]?.gap ?? 0;
      state.place = 1 + behind;
    },
  };
}
