import { expect, test, vi } from 'vitest';
import { activity, records, simulation, charge, timeline, regions } from './index.js';

function slot() {
  return { kept: null as unknown, keep(value: unknown) { this.kept = value; } };
}

test('independent records, atomic stale rejection, expiry and bounded writes', () => {
  const memory = slot();
  let now = 100;
  const store = records(memory, () => now);
  expect(store.commit([{ key: 'coins', value: 7, revision: 0 }, { key: 'trip', value: 2, revision: 0, days: 1 }])).toBe(true);
  expect(store.commit([{ key: 'ship', value: 1, revision: 0 }, { key: 'coins', revision: 0, value: 12 }])).toBe(false);
  expect(store.load('ship').value).toBeUndefined();
  now += 86400000;
  expect(store.load('trip').value).toBeUndefined();
  expect(store.load('coins').value).toBe(7);
  expect(() => store.commit([{key:'big', revision:0, value:'🌱'.repeat(2000)}])).toThrow();
  expect(store.commit([{key:'ship', revision:0, value:'sun'}])).toBe(true);
  expect(JSON.stringify(memory.kept)).not.toContain('trip');
  expect(() => records({kept:{legacy:true},keep:vi.fn()}).load('coins')).toThrow();
});

test('a side outing settles once without replacing a campaign', () => {
  const memory = slot();
  activity(memory, 'cup').checkpoint({ mile: 42 });
  const lake = activity(memory, 'lake');
  lake.checkpoint('dawn');
  const delayed = activity(memory, 'lake');
  expect(lake.complete([{key:'fish', value:1, revision:0}])).toBe(true);
  expect(lake.complete()).toBe(false);
  expect(lake.checkpoint('late')).toBe(false);
  expect(delayed.complete([{key:'fish', value:2, revision:0}])).toBe(false);
  expect(activity(memory, 'lake').saved).toBeUndefined();
  expect(activity(memory, 'cup').saved).toEqual({ mile: 42 });
});

test('effort integration is stable at different sample rates and stops on stale data', () => {
  for (const interval of [10, 20, 50, 100, 200]) {
    let total = 0;
    const clock = simulation((effort, dt) => total += effort * dt);
    for (let ms = 0; ms <= 4000; ms += interval) clock.sample(ms, ms % 2000 < 1000 ? 1 : 0.5, true);
    expect(total).toBeCloseTo(3);
    clock.sample(10000, 0, false);
    expect(total).toBeLessThanOrEqual(3.251);
    clock.reset();
    clock.sample(12000, 1, true);
    expect(total).toBeLessThanOrEqual(3.251);
  }
});

test('a brief miss preserves charge and a restored timeline skips earlier cues', () => {
  const action = charge(0.75, 2, 0.2);
  action.step(1, 1);
  action.step(0, 0.2);
  expect(action.step(1, 1)).toBe(true);
  expect(action.step(1, 1)).toBe(false);
  const play = vi.fn();
  const cues = [[1, play], [2, play], [3, play]] as const;
  const first = timeline(cues);
  first.advance(2.5);
  timeline(cues, first.cursor).advance(4);
  expect(play).toHaveBeenCalledTimes(3);
});

test('switching routes cancels late assets and leaves failed regions retryable', async () => {
  const release = vi.fn(), error = vi.fn();
  let fail = true;
  const map = regions({ limit: 1, release, error, load: async id => {
    if (id === 'east' && fail) throw Error('missing');
    return id;
  }});
  map.update(['port']);
  map.update(['east']);
  await vi.waitFor(() => expect(error).toHaveBeenCalledOnce());
  expect(release).toHaveBeenCalledWith('port', 'port');
  fail = false;
  map.retry('east');
  await vi.waitFor(() => expect(map.get('east')).toBe('east'));
  map.clear();
  expect(release).toHaveBeenCalledTimes(2);
});
