/** Deterministic FNV-1a + Mulberry32 PRNG streams keyed by session seed and stream name. */

function mix(seed: number, name: string): number {
  let h = 0x811c9dc5 ^ (seed | 0);
  for (let i = 0; i < name.length; i++) {
    h ^= name.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function seededStream(seed: number, name: string): () => number {
  let a = mix(seed, name);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createStreams(seedNow: () => number): {
  stream(name: string): () => number;
  restart(): void;
} {
  const live = new Map<string, () => number>();
  return {
    stream: (name) => () => {
      let next = live.get(name);
      if (!next) {
        next = seededStream(seedNow(), name);
        live.set(name, next);
      }
      return next();
    },
    restart: () => live.clear(),
  };
}
