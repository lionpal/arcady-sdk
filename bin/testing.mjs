import { z } from 'zod';
import { run } from './verify.mjs';

const options = z.object({
  rider: z.enum(['beginner', 'steady', 'intervals', 'idle', 'stop', 'dropout']).default('steady'),
  seconds: z.number().int().min(1).max(3600).default(10),
  layout: z.enum(['phone', 'tablet']).default('phone'),
  fixture: z.string().max(4000).optional(),
  fps: z.number().int().min(1).max(120).optional(),
  trace: z.array(z.object({
    at: z.number().min(0), effort: z.number().min(0).max(3),
    paused: z.boolean().optional(), disconnected: z.boolean().optional(),
  }).strict()).min(1).max(72001).optional(),
  failAsset: z.string().min(1).max(240).optional(),
  captureAt: z.array(z.number().positive()).max(6).default([]),
}).strict();

function parse(input) {
  const ride = options.parse(input);
  if (ride.fixture !== undefined) JSON.parse(ride.fixture);
  if (ride.trace?.some(({ at }, i, rows) => i ? at <= rows[i - 1].at || at > ride.seconds : at !== 0))
    throw Error('Start the trace at zero and use increasing timestamps in seconds within the ride.');
  ride.captureAt = [...new Set(ride.captureAt)].sort((a, b) => a - b);
  if (ride.captureAt.some(t => t >= ride.seconds))
    throw Error('Choose capture times before the end of the ride.');
  return ride;
}

export async function simulateRide(build, input = {}) {
  const { fixture, ...ride } = parse(input);
  const { memory, ...report } = await run(build, 45000, ride, { rides: 0, kept: fixture });
  return report;
}

// The second visit gets a new browser. Only the host snapshot crosses visits.
export async function simulateRevisit(build, input = {}, previousBuild) {
  const { fixture, ...ride } = parse(input);
  const { memory, ...first } = await run(previousBuild ?? build, 45000, ride, { rides: 0, kept: fixture });
  // Durable progress follows the world. An interrupted session belongs to one build.
  if (previousBuild) delete memory.resume;
  const { memory: final, ...second } = await run(build, 45000, ride, memory);
  return [
    { ...first, completedRides: memory.rides, restored: fixture !== undefined },
    { ...second, completedRides: final.rides, restored: memory.kept !== undefined },
  ];
}

const partyOptions = options.pick({ seconds: true, layout: true, fps: true, failAsset: true }).extend({
  riders: z.array(options.pick({ rider: true, trace: true, fixture: true }).extend({
    network: z.array(z.object({
      at: z.number().min(0),
      latencyMs: z.number().int().min(0).max(5000).default(0),
      offline: z.boolean().default(false),
    }).strict()).max(72001).default([]),
    ftp: z.number().int().min(1).max(1000).default(200),
  })).min(2).max(5),
});

export async function simulateParty(build, input) {
  const { riders, ...ride } = partyOptions.parse(input);
  for (const { ftp, network, ...rider } of riders) {
    if (network.some(({ at }, i) => at > ride.seconds || i > 0 && at <= network[i - 1].at))
      throw Error('Network changes need increasing timestamps within the ride.');
    parse({ ...ride, ...rider });
    if (rider.trace?.some(row => row.effort * ftp > 2500))
      throw Error('Keep power at or below 2500 watts in each rider trace.');
  }
  // Each sandbox loads and decodes the complete build on the same machine.
  const result = await run(build, 45000 * riders.length, { ...ride, riders, fps: ride.fps ?? 30 });
  return result.riders;
}
