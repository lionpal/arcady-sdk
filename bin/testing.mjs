import { z } from 'zod';
import { run } from './verify.mjs';

const options = z.object({
  rider: z.enum(['beginner', 'steady', 'intervals', 'idle', 'stop', 'dropout']).default('steady'),
  seconds: z.number().int().min(1).max(3600).default(10),
  layout: z.enum(['phone', 'tablet']).default('phone'),
  captureAt: z.array(z.number().positive()).max(6).default([]),
}).strict();

function parse(input) {
  const ride = options.parse(input);
  ride.captureAt = [...new Set(ride.captureAt)].sort((a, b) => a - b);
  if (ride.captureAt.some(t => t >= ride.seconds))
    throw Error('Choose capture times before the end of the ride.');
  return ride;
}

export async function simulateRide(build, input = {}) {
  const { memory, ...report } = await run(build, 45000, parse(input));
  return report;
}

// The second visit gets a new browser. Only the host snapshot crosses visits.
export async function simulateRevisit(build, input = {}) {
  const ride = parse(input);
  const { memory, ...first } = await run(build, 45000, ride);
  const { memory: final, ...second } = await run(build, 45000, ride, memory);
  return [
    { ...first, completedRides: memory.rides, restored: false },
    { ...second, completedRides: final.rides, restored: memory.kept !== undefined },
  ];
}
