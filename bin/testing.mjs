import { z } from 'zod';
import { run } from './verify.mjs';

const options = z.object({
  rider: z.enum(['beginner', 'steady', 'intervals', 'idle', 'stop', 'dropout']).default('steady'),
  seconds: z.number().int().min(1).max(3600).default(10),
  layout: z.enum(['phone', 'tablet']).default('phone'),
  captureAt: z.array(z.number().positive()).max(6).default([]),
}).strict();

export async function simulateRide(build, input = {}) {
  const ride = options.parse(input);
  ride.captureAt = [...new Set(ride.captureAt)].sort((a, b) => a - b);
  if (ride.captureAt.some(t => t >= ride.seconds))
    throw Error('Choose capture times before the end of the ride.');
  return run(build, 45000, ride);
}
