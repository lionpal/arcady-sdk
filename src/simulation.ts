import type { ArcadyWorld } from './world.js';

/** Feed timestamped host samples, independent of drawing. No credit before
 * the first reading, across pauses, or beyond the stale sample limit. */
export function simulation(step: (effort: number, seconds: number) => void, staleMs = 250) {
  if (!Number.isFinite(staleMs) || staleMs < 20 || staleMs > 1000) throw Error('Invalid stale sample window');
  let previous: number | undefined;
  let power = 0, work = 0, elapsed = 0;
  function reset() { previous = undefined; power = work = elapsed = 0; }
  return {
    reset,
    sample(ms: number, effort: number, moving: boolean) {
      if (!Number.isFinite(ms) || !Number.isFinite(effort)) throw Error('Invalid sensor sample');
      if (previous !== undefined && ms < previous) return;
      const gap = previous === undefined ? 0 : ms - previous;
      let remaining = Math.min(gap, staleMs);
      previous = ms;
      // Integrate interval overlap so a boundary between readings isn't rounded.
      while (remaining > 0) {
        const dt = Math.min(remaining, 20 - elapsed);
        work += power * dt;
        elapsed += dt;
        remaining -= dt;
        if (elapsed >= 20) {
          const average = work / 20;
          elapsed = work = 0;
          step(average, 0.02);
        }
      }
      if (gap > staleMs) elapsed = work = 0;
      power = moving ? Math.max(0, effort) : 0;
    },
  };
}

/** Accumulate time in band. Brief misses preserve the charge but earn nothing. */
export function charge(target: number, seconds: number, grace = 0) {
  if (![target, seconds, grace].every(Number.isFinite) || target <= 0 || seconds <= 0 || grace < 0)
    throw Error('Invalid charge');
  let held = 0, outside = 0;
  return {
    get fraction() { return held / seconds; },
    step(effort: number, dt: number) {
      if (!Number.isFinite(effort) || !Number.isFinite(dt) || dt <= 0 || held >= seconds) return false;
      if (effort >= target) {
        held = held + dt >= seconds - 1e-9 ? seconds : held + dt;
        outside = 0;
      } else if ((outside += dt) > grace + 1e-9) held = 0;
      return held >= seconds;
    },
    reset() { held = outside = 0; },
  };
}

/** A single monotonically increasing clock drives all visual cues. */
export function timeline(cues: readonly (readonly [number, () => void])[], resume = 0) {
  let previous = -1;
  for (const [at] of cues) {
    if (!Number.isFinite(at) || at < 0 || at < previous) throw Error('Cues must be ordered');
    previous = at;
  }
  if (!Number.isInteger(resume) || resume < 0 || resume > cues.length) throw Error('Invalid cue cursor');
  let next = resume;
  return {
    get cursor() { return next; },
    advance(seconds: number) {
      if (!Number.isFinite(seconds)) return;
      while (next < cues.length && cues[next]![0] <= seconds) cues[next++]![1]();
    },
  };
}

/** Subscribe once per ride. Dispose on restart or teardown. */
export function simulate(world: ArcadyWorld, step: (effort: number, seconds: number) => void) {
  const clock = simulation(step);
  const stop = world.on('reading', ({ hostTs, body }) => clock.sample(hostTs, body.effort, body.moving));
  const pause = world.on('pause', clock.reset);
  const again = world.on('again', dispose);
  const teardown = world.onTeardown(dispose);
  function dispose() { stop(); pause(); again(); teardown(); }
  return dispose;
}
