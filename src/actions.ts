import { ChoiceOption, Hold, type Body } from './protocol.js';
import type { ChoicesPlugin, HoldsPlugin } from './world.js';

export interface SprintOptions {
  /** Minimum effort relative to FTP, e.g. 0.85 for 85%. */
  effort: number;
  seconds: number;
  id?: string;
  label?: string;
  intro?: number;
  /** Fraction of the interval that must be on target, default 0.8. */
  need?: number;
  max?: number;
}

export interface RideOptions {
  meters: number;
}

export interface RideProgress {
  readonly elapsedSeconds: number;
  readonly movingSeconds: number;
  readonly distanceMeters: number;
  /** One second at 100% effort contributes one effort-second. */
  readonly effortSeconds: number;
}

export interface ChooseOptions<K extends string> {
  id: string;
  options: readonly (ChoiceOption & { key: K })[];
  default: NoInfer<K>;
}

export interface Actions {
  readonly stats: Readonly<RideProgress>;
  /** Resolves to the selected key after eight seconds, or null on cancellation. */
  choose<const K extends string>(request: ChooseOptions<K>): Promise<K | null>;
  /** Resolves true or false when judged, or null if the round ends early. */
  sprint(request: SprintOptions): Promise<boolean | null>;
  /** Wait for additional riding distance. Does not end the round. */
  ride(request: RideOptions): Promise<RideProgress | null>;
}

function emptyStats() {
  return { elapsedSeconds: 0, movingSeconds: 0, distanceMeters: 0, effortSeconds: 0 };
}

// These tasks share the simulation clock. No wall timers survive a pause or a restart.
export function createActions(holds: HoldsPlugin, choices: ChoicesPlugin) {
  const stats = emptyStats();
  let closed = false;
  let sequence = 0;
  let sprint: ((won: boolean | null) => void) | undefined;
  let card: { step(dt: number): void; cancel(): void } | undefined;
  const goals = new Set<{
    start: RideProgress;
    meters: number;
    resolve(result: RideProgress | null): void;
  }>();

  function cancelSprint() {
    sprint?.(null);
    sprint = undefined;
  }

  const api: Actions = {
    stats,
    async sprint(request) {
      if (closed) return null;
      if (holds.state.phase !== 'idle') throw new Error('An effort challenge is already active.');
      const spec = Hold.parse({
        id: request.id ?? 'sprint-' + ++sequence,
        label: request.label ?? 'Push to ' + Math.round(request.effort * 100) + '%',
        kicker: 'Sprint',
        min: request.effort,
        max: request.max,
        seconds: request.seconds,
        intro: request.intro ?? 3,
        need: request.need ?? 0.8,
      });
      if (spec.max !== undefined && spec.max < spec.min) throw new RangeError('max must be at least effort.');
      return new Promise<boolean | null>((resolve) => {
        sprint = resolve;
        holds.start(
          spec,
          { won: { title: 'Target met!' }, lost: { title: 'Try again next time' } },
          { graceSeconds: 0 },
        );
      });
    },
    async choose<const K extends string>(request: ChooseOptions<K>) {
      if (closed) return null;
      if (card) throw new Error('A choice is already open.');
      if (!request.id || request.id.length > 36)
        throw new RangeError('Use a choice id of 1 to 36 characters.');
      const options = request.options.map((option) => ChoiceOption.parse(option));
      const keys = request.options.map((option) => option.key);
      const index = keys.indexOf(request.default);
      if (index < 0 || index > 2 || new Set(keys).size !== keys.length || keys.some((key) => !key))
        throw new Error('Provide unique option keys and a matching default.');
      const choice = choices.createRideChoice(request.id, options, { defaultIndex: index });
      return new Promise<K | null>((resolve) => {
        card = {
          step(dt) {
            const picked = choice.step(dt);
            if (picked === null) return;
            card = undefined;
            resolve(keys[picked]!);
          },
          cancel() {
            choice.reset();
            resolve(null);
          },
        };
        choice.open();
      });
    },
    async ride({ meters }) {
      if (closed) return null;
      if (!Number.isFinite(meters) || meters <= 0) throw new RangeError('meters must be positive.');
      return new Promise<RideProgress | null>((resolve) =>
        goals.add({ start: { ...stats }, meters, resolve }),
      );
    },
  };

  function cancel() {
    closed = true;
    card?.cancel();
    card = undefined;
    if (sprint) holds.stop(true);
    cancelSprint();
    for (const goal of goals) goal.resolve(null);
    goals.clear();
  }

  return {
    api,
    cancel,
    cancelSprint,
    settle(won: boolean) {
      sprint?.(won);
      sprint = undefined;
    },
    restart() {
      cancel();
      Object.assign(stats, emptyStats());
      closed = false;
    },
    step(dt: number, body: Readonly<Body>) {
      if (closed) return;
      stats.elapsedSeconds += dt;
      if (body.moving) {
        stats.movingSeconds += dt;
        stats.distanceMeters += dt * (body.speedMps ?? 0);
        stats.effortSeconds += dt * body.effort;
      }
      card?.step(dt);
      for (const goal of goals) {
        const start = goal.start;
        if (stats.distanceMeters - start.distanceMeters < goal.meters) continue;
        goals.delete(goal);
        goal.resolve({
          distanceMeters: stats.distanceMeters - start.distanceMeters,
          elapsedSeconds: stats.elapsedSeconds - start.elapsedSeconds,
          movingSeconds: stats.movingSeconds - start.movingSeconds,
          effortSeconds: stats.effortSeconds - start.effortSeconds,
        });
      }
    },
  };
}
