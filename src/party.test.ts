import { expect, it } from 'vitest';
import { createPartyClock } from './party.js';

const riders = ['a', 'b'].map(id => ({ id, name: id, level: 1, palette: { main: '#112233', accent: '#ffffff' } }));
const room = { code: 'TEST', me: 'a', riders };
const snapshot = (seconds: number, effort: number, age = 0) => ({
  seconds, meters: 0, rate: 0,
  beats: [{ id: 'b', effort, age, moving: true, meters: 100, rate: 8, cadenceRpm: 90, progress: null,
    score: 0, done: false, seconds: null, here: true, shared: JSON.stringify({ effort }) }],
});

it('silence stops extrapolation, removes stale support and permits a fresh reconnect', () => {
  const c = createPartyClock(room, () => {});
  const mate = c.state.mates[0]!;
  c.said(snapshot(10, 1.2));
  c.frame(1, 0.5);
  expect(mate.effort).toBeGreaterThan(1);
  c.frame(3.1, 0.5);
  expect(mate).toMatchObject({ here: true, moving: false, rawEffort: 0, cadenceRpm: 0, rate: 0 });
  c.frame(2, 0.5);
  expect(mate.here).toBe(false);
  expect(c.state.effort).toBe(0.5);
  c.said(snapshot(10, 2));
  c.said(snapshot(9, 2));
  expect(mate.here).toBe(false);
  c.said(snapshot(17, 0.4));
  expect(mate).toMatchObject({ here: true, moving: true, rawEffort: 0.4 });
  c.said(snapshot(18, 2, 4));
  expect(mate.rawEffort).toBe(0.4);
  c.reset(room);
  c.said(snapshot(0, 0.6));
  expect(c.state.mates[0]?.rawEffort).toBe(0.6);
});

it('repeated cached snapshots cannot refresh an idle rider', () => {
  const c = createPartyClock(room, () => {});
  for (let i = 0; i <= 7; i++) c.said(snapshot(10 + i, 1.2, i));
  expect(c.state.mates[0]).toMatchObject({ here: false, moving: false, effort: 0 });
});
