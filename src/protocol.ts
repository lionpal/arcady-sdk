import { z } from 'zod';

/**
 * Public protocol contract version for third-party Arcady Web worlds.
 * Both the platform host and every compiled world must agree on `API_VERSION = 1`.
 */
export const API_VERSION = 1 as const;
export type ApiVersion = typeof API_VERSION;

const v = z.literal(API_VERSION);
const HexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/);

// ── Shared Limits ────────────────────────────────────────────────────────────
export const PARTY_MAX = 5;
export const MAX_SAVED_CHARS = 4000;
export const MAX_SHARED_CHARS = 240;
export const EMOTE_SECONDS = 4;
export const MOMENT_BEFORE_MAX = 9;
export const MOMENT_AFTER_MAX = 6;

// ── Machine, Body, Capabilities ──────────────────────────────────────────────
export const Machine = z.enum(['bike', 'treadmill', 'rower', 'elliptical']);
export type Machine = z.infer<typeof Machine>;

export const Activity = z.enum(['ride', 'run', 'row', 'stride']);
export type Activity = z.infer<typeof Activity>;

const ACTIVITIES: Record<Machine, Activity> = {
  bike: 'ride',
  treadmill: 'run',
  rower: 'row',
  elliptical: 'stride',
};

export function activityForMachine(machine: Machine = 'bike'): Activity {
  return ACTIVITIES[machine];
}

export const Zone = z.union([
  z.literal(1),
  z.literal(2),
  z.literal(3),
  z.literal(4),
  z.literal(5),
]);
export type Zone = z.infer<typeof Zone>;

/**
 * Real-time body telemetry pushed from the platform host to the world.
 * Includes both raw instant readings and 2-second rolling averages so a world
 * can react instantaneously to pedal surges while judging sustained work cleanly.
 */
export const Body = z.object({
  /** Smoothed rider-relative effort (0 = rest, 1 = sustainable hard, >1 = above threshold). */
  effort: z.number().min(0).max(4),
  /** Raw instant effort from the latest sensor packet (before smoothing). */
  rawEffort: z.number().min(0).max(4).optional(),
  /** 2-second rolling average effort (matches bike-computer 3s power and hold judging). */
  avg2sEffort: z.number().min(0).max(4).optional(),
  /** Smoothed cadence (pedal RPM, steps/min, or strokes/min). */
  cadenceRpm: z.number().min(0).max(250),
  /** Raw instant cadence from the latest sensor packet. */
  rawCadenceRpm: z.number().min(0).max(250).optional(),
  /** 2-second rolling average cadence. */
  avg2sCadenceRpm: z.number().min(0).max(250).optional(),
  /** Smoothed power in watts (when `caps.power` is true or estimated). */
  watts: z.number().min(0).max(2500).optional(),
  /** Raw instant power in watts from the latest sensor packet. */
  rawWatts: z.number().min(0).max(2500).optional(),
  /** 2-second rolling average power in watts. */
  avg2sWatts: z.number().min(0).max(2500).optional(),
  /** Platform-computed virtual road speed (m/s) given power, mass, and grade. */
  speedMps: z.number().min(0).max(40).optional(),
  /** Burst reserve remaining in [0, 1]. */
  reserve: z.number().min(0).max(1),
  zone: Zone,
  moving: z.boolean(),
});
export type Body = z.infer<typeof Body>;

export const QualityTier = z.enum(['full', 'lite', 'basic']);
export type QualityTier = z.infer<typeof QualityTier>;

export const LayoutKind = z.enum(['phone', 'tablet', 'desktop']);
export type LayoutKind = z.infer<typeof LayoutKind>;

export const SafeAreaInsets = z.object({
  top: z.number().min(0).max(400),
  right: z.number().min(0).max(400),
  bottom: z.number().min(0).max(400),
  left: z.number().min(0).max(400),
});
export type SafeAreaInsets = z.infer<typeof SafeAreaInsets>;

export const Capabilities = z.object({
  machine: Machine,
  power: z.boolean(),
  resistance: z.boolean(),
  heartRate: z.boolean(),
  buttons: z.boolean(),
  lean: z.boolean(),
  reducedMotion: z.boolean(),
  qualityTier: QualityTier,
  layout: LayoutKind,
  safeAreaInsets: SafeAreaInsets,
});
export type Capabilities = z.infer<typeof Capabilities>;

// ── Pseudonymous Rider Identity ──────────────────────────────────────────────
export const CharacterKind = z.enum(['cat', 'horseRider', 'cyclist']);
export type CharacterKind = z.infer<typeof CharacterKind>;

export const Palette = z.object({
  main: HexColor,
  accent: HexColor,
});
export type Palette = z.infer<typeof Palette>;

export const Avatar = z.object({
  id: z.string().max(80),
  title: z.string().max(40),
  image: z.string().max(200),
});
export type Avatar = z.infer<typeof Avatar>;

export const RiderStats = z.object({
  sprint: z.number().min(0).max(100),
  tempo: z.number().min(0).max(100),
  endurance: z.number().min(0).max(100),
  consistency: z.number().min(0).max(100),
});
export type RiderStats = z.infer<typeof RiderStats>;

/** Pseudonymous rider summary passed to worlds at init. No PII or account secrets. */
export const RiderSheet = z.object({
  id: z.string().min(1).max(64),
  name: z.string().min(1).max(40),
  username: z.string().min(3).max(24),
  avatar: Avatar.optional(),
  character: CharacterKind,
  palette: Palette,
  cosmetics: z.array(z.string()).default([]),
  level: z.number().int().min(1),
  stats: RiderStats.optional(),
});
export type RiderSheet = z.infer<typeof RiderSheet>;

// ── Race & Rivals ────────────────────────────────────────────────────────────
export const RaceSpec = z.object({
  meters: z.union([z.literal(2000), z.literal(5000), z.literal(10000), z.literal(20000)]),
});
export type RaceSpec = z.infer<typeof RaceSpec>;

export const Ghost = z.object({
  id: z.string().max(80),
  kind: z.enum(['best', 'last', 'past', 'pacer', 'rider']),
  label: z.string().max(24),
  world: z.string().max(60).optional(),
  seconds: z.number().positive().max(6 * 3600),
  trace: z.array(z.number().min(0).max(1)).min(2).max(6 * 3600),
});
export type Ghost = z.infer<typeof Ghost>;

export const Race = z.object({
  meters: z.number().positive(),
  ghosts: z.array(Ghost).max(6),
});
export type Race = z.infer<typeof Race>;

export const Rival = Ghost.omit({ seconds: true, trace: true }).extend({
  meters: z.array(z.number().min(0)).min(2).max(6 * 3600 + 1),
});
export type Rival = z.infer<typeof Rival>;

export const Rivals = z.object({
  seconds: z.number().positive().max(6 * 3600),
  rivals: z.array(Rival).max(4),
  steady: z.number().positive().max(40).optional(),
});
export type Rivals = z.infer<typeof Rivals>;

export function ghostAt(g: Pick<Ghost, 'trace' | 'seconds'>, t: number): number {
  if (t <= 0) return 0;
  if (t >= g.seconds) return 1;
  const i = Math.floor(t);
  const a = g.trace[Math.min(i, g.trace.length - 1)]!;
  const last = i + 1 >= g.trace.length;
  const b = last ? 1 : g.trace[i + 1]!;
  const span = last ? Math.max(1e-3, g.seconds - i) : 1;
  return a + (b - a) * Math.min(1, (t - i) / span);
}

export function ghostTimeAt(g: Pick<Ghost, 'trace' | 'seconds'>, fraction: number): number {
  if (fraction >= 1) return g.seconds;
  let lo = 0;
  let hi = g.seconds;
  for (let k = 0; k < 24; k++) {
    const mid = (lo + hi) / 2;
    if (ghostAt(g, mid) < fraction) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

export function rivalAt(r: Pick<Rival, 'meters'>, t: number): number {
  const m = r.meters;
  const last = m.length - 1;
  if (t <= 0) return 0;
  if (t >= last) return m[last]! + (t - last) * (m[last]! - m[Math.max(0, last - 1)]!);
  const i = Math.floor(t);
  return m[i]! + (m[i + 1]! - m[i]!) * (t - i);
}

export function rivalTimeAt(r: Pick<Rival, 'meters'>, meters: number): number {
  let lo = 0;
  let hi = Math.max(1, r.meters.length - 1);
  while (rivalAt(r, hi) < meters && hi < 1e6) hi *= 2;
  for (let k = 0; k < 30; k++) {
    const mid = (lo + hi) / 2;
    if (rivalAt(r, mid) < meters) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

// ── Party / Multiplayer ──────────────────────────────────────────────────────
export const EMOTES = ['thumbs', 'wave', 'clap', 'fire', 'laugh', 'heart'] as const;
export const Emote = z.enum(EMOTES);
export type Emote = z.infer<typeof Emote>;

export const PartyRider = z.object({
  id: z.string().min(1).max(40),
  name: z.string().min(1).max(24),
  avatar: z.string().max(200).optional(),
  palette: Palette,
  level: z.number().int().min(1).max(999),
  ready: z.boolean().optional(),
  warm: z.boolean().optional(),
});
export type PartyRider = z.infer<typeof PartyRider>;

export const Party = z.object({
  code: z.string().min(4).max(8),
  me: z.string().min(1).max(40),
  riders: z.array(PartyRider).min(1).max(PARTY_MAX),
});
export type Party = z.infer<typeof Party>;

export const Emoted = z.object({
  id: Emote,
  from: z.string(),
  to: z.string(),
  at: z.number(),
  age: z.number().min(0),
});
export type Emoted = z.infer<typeof Emoted>;

export const PartyBeat = z.object({
  id: z.string().min(1).max(40),
  /** Forward distance along the course (meters). */
  meters: z.number().min(0).max(1_000_000),
  /** Lateral lane/offset position across the course (meters, matching Godot Party.sync `across`). */
  across: z.number().min(-200).max(200).optional(),
  /** Forward velocity along the course (m/s). */
  rate: z.number().min(0).max(40),
  /** Lateral velocity across the course (m/s, matching Godot Party.sync `sideways`). */
  sideways: z.number().min(-40).max(40).optional(),
  effort: z.number().min(0).max(3),
  rawEffort: z.number().min(0).max(3).optional(),
  avg2sEffort: z.number().min(0).max(3).optional(),
  cadenceRpm: z.number().min(0).max(250),
  moving: z.boolean(),
  /** Short action state tag (e.g. 'sprint', 'draft', 'hit', matching Godot Party.sync `doing`). */
  doing: z.string().max(24).optional(),
  progress: z.number().min(0).max(1).nullable(),
  score: z.number().min(0).max(1e9),
  done: z.boolean(),
  seconds: z.number().min(0).max(6 * 3600).nullable(),
  here: z.boolean(),
  shared: z.string().max(MAX_SHARED_CHARS).optional(),
  age: z.number().min(0).max(3600).optional(),
});
export type PartyBeat = z.infer<typeof PartyBeat>;

// ── Choices, Holds, HUD, Moments, Results ────────────────────────────────────
const choiceId = z.string().min(1).max(48);
const choiceIndex = z.number().int().min(0).max(2);

export const ChoiceOptionKey = z.string().regex(/^[a-z0-9-]+$/).min(1).max(48);
export const ChoiceTag = z.string().regex(/^[a-z0-9-]+$/).min(1).max(24);
export type ChoiceTag = z.infer<typeof ChoiceTag>;
export const ChoiceHow = z.enum(['tapped', 'followed', 'consensus', 'default']);
export type ChoiceHow = z.infer<typeof ChoiceHow>;
export const ChoiceOutcome = z.enum(['won', 'missed', 'none']);
export type ChoiceOutcome = z.infer<typeof ChoiceOutcome>;

export function slugifyChoiceOptionKey(name: string, index: number, key?: string): string {
  if (key && /^[a-z0-9-]{1,48}$/.test(key)) return key;
  const slug = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/, '');
  return slug || `opt-${index}`;
}

export const ChoiceEffortStep = z.object({
  min: z.number().min(0).max(2),
  max: z.number().min(0).max(2).optional(),
  seconds: z.number().min(1).max(3600),
}).refine((s) => s.max === undefined || s.max >= s.min, 'max must be >= min');
export type ChoiceEffortStep = z.infer<typeof ChoiceEffortStep>;

export const ChoiceEffort = z.object({
  min: z.number().min(0).max(2).optional(),
  max: z.number().min(0).max(2).optional(),
  seconds: z.number().min(1).max(3600).optional(),
  steps: z.array(ChoiceEffortStep).min(2).max(3).optional(),
  other: z.string().trim().min(1).max(24).optional(),
}).refine(
  (e) => e.other !== undefined || e.steps !== undefined || (e.min !== undefined && e.seconds !== undefined),
  'effort requires min+seconds, steps, or other',
).refine(
  (e) => e.min === undefined || e.max === undefined || e.max >= e.min,
  'max must be >= min',
);
export type ChoiceEffort = z.infer<typeof ChoiceEffort>;

export const ChoiceOption = z.object({
  key: ChoiceOptionKey.optional(),
  name: z.string().min(1).max(36),
  effort: ChoiceEffort.optional(),
  image: z.string().min(1).max(16384).optional(),
  picture: z.string().min(1).max(16).optional(),
  detail: z.string().min(1).max(80).optional(),
  tags: z.array(ChoiceTag).max(6).optional(),
});
export type ChoiceOption = z.infer<typeof ChoiceOption>;

export const RideChoice = z.object({
  id: choiceId,
  options: z.array(ChoiceOption).min(2).max(3).readonly(),
  selected: choiceIndex,
  remaining: z.number().min(0).max(8),
  default: choiceIndex.optional(),
});
export type RideChoice = z.infer<typeof RideChoice>;

export const Hud = z.object({
  score: z.number().optional(),
  streak: z.number().optional(),
  place: z.string().max(40).optional(),
  note: z.string().max(60).optional(),
});
export type Hud = z.infer<typeof Hud>;

export const Hold = z.object({
  id: z.string().min(1).max(40),
  kicker: z.string().max(40),
  label: z.string().max(60),
  min: z.number().min(0).max(2),
  max: z.number().min(0).max(2).optional(),
  seconds: z.number().min(3).max(3600),
  need: z.number().min(0).max(1),
  intro: z.number().min(0).max(10),
});
export type Hold = z.infer<typeof Hold>;

export const HoldCheckpoint = z.object({
  id: z.string(),
  seconds: z.number().positive(),
  intro: z.number().nonnegative(),
  ridden: z.number().nonnegative(),
  inRange: z.number().nonnegative(),
  effort: z.number().nonnegative(),
  out: z.number().nonnegative(),
  behind: z.number().min(0).max(1),
});
export type HoldCheckpoint = z.infer<typeof HoldCheckpoint>;

export const Moment = z.object({
  kind: z.string().min(1).max(24),
  label: z.string().max(60),
  score: z.number().min(0).max(1_000_000),
  at: z.number().positive(),
  before: z.number().min(0).max(MOMENT_BEFORE_MAX),
  after: z.number().min(0).max(MOMENT_AFTER_MAX),
});
export type Moment = z.infer<typeof Moment>;

/** A world-supplied stat pill displayed on the platform's Completion Screen (max 4 per finish). */
export const FinishStat = z.object({
  label: z.string().min(1).max(24),
  value: z.string().min(1).max(20),
  unit: z.string().max(12).optional(),
});
export type FinishStat = z.infer<typeof FinishStat>;

/**
 * Completion screen payload sent when a round finishes (`world.finish(result)`).
 * The platform owns the Finish screen, XP/Strava/reel controls, and freezes the world via
 * `still: true` once `closingSeconds` has elapsed so the GPU stops burning battery behind the card.
 */
export const RoundResult = z.object({
  ranked: z.boolean().optional(),
  outcome: z.enum(['completed', 'left']),
  score: z.number().min(0),
  possible: z.number().min(0),
  accuracy: z.number().min(0).max(1),
  windows: z.array(z.object({
    id: z.string(),
    hit: z.boolean(),
    accuracy: z.number().min(0).max(1),
  })),
  /** Optional custom headline for the platform Completion Screen (e.g. "Event Horizon Cleared"). */
  title: z.string().max(40).optional(),
  /** Optional one-line summary shown beneath the headline on the Completion Screen. */
  subtitle: z.string().max(120).optional(),
  /** Up to 4 world-specific stat pills rendered on the platform Completion Screen. */
  stats: z.array(FinishStat).max(4).optional(),
  /** Optional closing beat (0–6 s) before the host sends `still: true` and presents the Finish card. */
  closingSeconds: z.number().min(0).max(45).optional(),
});
export type RoundResult = z.infer<typeof RoundResult>;

// ── Manifest & Session ───────────────────────────────────────────────────────
export const Course = z.object({
  points: z.array(z.tuple([z.number(), z.number()])).min(3).max(600),
  anchor: z.object({
    lat: z.number().min(-90).max(90),
    lon: z.number().min(-180).max(180),
    turnDeg: z.number().optional(),
    scale: z.number().positive().optional(),
  }),
  start: z.number().min(0).max(1).optional(),
  closed: z.boolean().optional(),
});
export type Course = z.infer<typeof Course>;

export const RideKind = z.enum(['intervals', 'endurance', 'recovery', 'tempo', 'mixed']);
export type RideKind = z.infer<typeof RideKind>;

export const AnnouncerLine = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/).max(48),
  group: z.string().regex(/^[a-z0-9-]+$/).max(48),
  text: z.string().max(40),
  say: z.string().max(200).optional(),
  size: z.enum(['call', 'big', 'finisher']),
});
export type AnnouncerLine = z.infer<typeof AnnouncerLine>;

/** Minimum and maximum supported ride duration guardrails (minutes) for store publishing. */
export const MIN_WORLD_MINUTES = 2;
export const MAX_WORLD_MINUTES = 180;

export const QualityTiersDeclared = z.object({
  /** Every published world MUST support the `basic` tier for older phones/iPads and WebView RAM safety. */
  basic: z.literal(true),
  lite: z.boolean().optional(),
  full: z.boolean().optional(),
});
export type QualityTiersDeclared = z.infer<typeof QualityTiersDeclared>;

export const PreloadGroup = z.object({
  at: z.string().regex(/^[a-z0-9-]+$/).max(40),
  files: z.array(z.string().max(300)).max(400),
});
export type PreloadGroup = z.infer<typeof PreloadGroup>;

export const WorldManifestV1 = z.object({
  apiVersion: v,
  id: z.string().regex(/^[a-z0-9-]+$/),
  version: z.string().regex(/^[0-9]+\.[0-9]+\.[0-9]+(?:-[a-z0-9.-]+)?$/).default('1.0.0'),
  title: z.string().min(1).max(60),
  caption: z.string().max(200),
  /** Relative path to card cover image inside the package (e.g. "./cover.webp"). */
  cover: z.string().max(200).optional(),
  ageRating: z.enum(['everyone', 'teen']).default('everyone'),
  /** Required supported graphics tiers; `basic: true` is mandatory for store publication. */
  tiers: QualityTiersDeclared.default({ basic: true, lite: true, full: true }),
  /** Shortest and longest ride duration in minutes (guardrailed to 2..180 min). */
  minutes: z.tuple([
    z.number().min(MIN_WORLD_MINUTES).max(MAX_WORLD_MINUTES),
    z.number().min(MIN_WORLD_MINUTES).max(MAX_WORLD_MINUTES),
  ]).refine(([lo, hi]) => lo <= hi, 'minutes[0] must be <= minutes[1]'),
  kind: RideKind.optional(),
  machines: z.array(Machine).min(1),
  needs: z.array(z.enum(['resistance', 'buttons', 'lean', 'power', 'heartRate'])),
  motion: z.enum(['calm', 'lively']),
  character: z.enum(['rider', 'own']),
  badges: z.array(z.object({ id: z.string(), title: z.string() })).default([]),
  race: RaceSpec.optional(),
  edition: z.number().int().min(1).max(999).optional(),
  efforts: z.array(z.object({
    from: z.number().min(0).max(1),
    to: z.number().min(0).max(1),
    effort: z.number().min(0).max(2),
  }).refine((e) => e.to >= e.from, 'effort to must be >= from')).max(120).optional(),
  rival: z.literal(true).optional(),
  together: z.object({ riders: z.number().int().min(2).max(PARTY_MAX) }).optional(),
  course: Course.optional(),
  restarts: z.boolean().optional(),
  /** Lazy-loaded asset/sound groups (e.g. 'start', 'picture', 'later', or per-act track names). */
  sounds: z.array(PreloadGroup).max(40).optional(),
  announcer: z.array(AnnouncerLine).max(120).optional(),
});
export type WorldManifestV1 = z.infer<typeof WorldManifestV1>;

export const SessionV1 = z.object({
  phase: z.enum(['warmup', 'main', 'cooldown']),
  budgetSeconds: z.number().positive(),
  curveScale: z.number().min(0.4).max(1.3),
  seed: z.number().int(),
  race: Race.optional(),
  rival: Rivals.optional(),
  party: Party.optional(),
  resume: z.object({
    seconds: z.number().min(0),
    progress: z.number().min(0).max(1).nullable(),
    score: z.number().min(0),
    saved: z.string().max(MAX_SAVED_CHARS).optional(),
  }).optional(),
  memory: z.object({
    rides: z.number().int().min(0),
    kept: z.string().max(MAX_SAVED_CHARS).optional(),
  }).optional(),
});
export type SessionV1 = z.infer<typeof SessionV1>;

// ── Host → World (V1) ────────────────────────────────────────────────────────
export const HostToWorldV1 = z.discriminatedUnion('type', [
  z.object({
    v, from: z.literal('host'), type: z.literal('saveStatus'),
    status: z.enum(['pending', 'saved', 'conflict', 'full', 'failed', 'local']),
  }),
  z.object({
    v,
    from: z.literal('host'),
    type: z.literal('init'),
    rider: RiderSheet,
    session: SessionV1,
    caps: Capabilities,
    hostTs: z.number(),
  }),
  z.object({
    v,
    from: z.literal('host'),
    type: z.literal('body'),
    body: Body,
    hostTs: z.number(),
  }),
  z.object({
    v,
    from: z.literal('host'),
    type: z.literal('race'),
    seconds: z.number().min(0),
    fraction: z.number().min(0).max(1),
    rate: z.number().min(0),
    done: z.boolean(),
    hostTs: z.number().optional(),
  }),
  z.object({
    v,
    from: z.literal('host'),
    type: z.literal('pace'),
    seconds: z.number().min(0),
    meters: z.number().min(0),
    rate: z.number().min(0),
    hostTs: z.number().optional(),
  }),
  z.object({
    v,
    from: z.literal('host'),
    type: z.literal('party'),
    seconds: z.number().min(0),
    meters: z.number().min(0),
    rate: z.number().min(0),
    beats: z.array(PartyBeat).max(PARTY_MAX),
    emotes: z.array(Emoted).max(PARTY_MAX).default([]),
    hostTs: z.number().optional(),
  }),
  /** Ordered multiplayer event confirmed by the live room server (Party.sync `acted` parity). */
  z.object({
    v,
    from: z.literal('host'),
    type: z.literal('partyActed'),
    n: z.number().int().nonnegative(),
    at: z.number(),
    sender: z.string().min(1).max(40),
    id: z.string().min(1).max(48),
    kind: z.string().min(1).max(32),
    data: z.string().max(MAX_SHARED_CHARS),
    key: z.string().max(64).optional(),
  }),
  /** Claimable multiplayer event rejected because another rider got `key` first (Party.sync `missed`). */
  z.object({
    v,
    from: z.literal('host'),
    type: z.literal('partyMissed'),
    key: z.string().min(1).max(64),
    by: z.string().min(1).max(40),
  }),
  z.object({
    v,
    from: z.literal('host'),
    type: z.literal('choiceSelect'),
    id: choiceId,
    index: choiceIndex,
    hostTs: z.number().optional(),
  }),
  z.object({
    v,
    from: z.literal('host'),
    type: z.literal('pause'),
    paused: z.boolean(),
    hostTs: z.number().optional(),
  }),
  z.object({
    v,
    from: z.literal('host'),
    type: z.literal('caps'),
    caps: Capabilities,
    hostTs: z.number().optional(),
  }),
  z.object({
    v,
    from: z.literal('host'),
    type: z.literal('again'),
    session: SessionV1,
    hostTs: z.number().optional(),
  }),
  z.object({
    v,
    from: z.literal('host'),
    type: z.literal('still'),
    still: z.boolean(),
    hostTs: z.number().optional(),
  }),
  z.object({
    v,
    from: z.literal('host'),
    type: z.literal('teardown'),
    hostTs: z.number().optional(),
  }),
  z.object({
    v,
    from: z.literal('host'),
    type: z.literal('ping'),
    seq: z.number().int().nonnegative(),
    hostTs: z.number(),
  }),
]);
export type HostToWorldV1 = z.infer<typeof HostToWorldV1>;

// ── World → Host (V1) ────────────────────────────────────────────────────────
export const WorldToHostV1 = z.discriminatedUnion('type', [
  z.object({
    v,
    from: z.literal('world'),
    type: z.literal('hello'),
    manifest: WorldManifestV1,
  }),
  z.object({
    v,
    from: z.literal('world'),
    type: z.literal('ready'),
    laps: z.record(z.string().max(40), z.number()).optional(),
  }),
  z.object({
    v,
    from: z.literal('world'),
    type: z.literal('hud'),
    hud: Hud,
  }),
  z.object({
    v,
    from: z.literal('world'),
    type: z.literal('target'),
    effort: z.number().min(0).max(2).nullable(),
  }),
  z.object({
    v,
    from: z.literal('world'),
    type: z.literal('progress'),
    fraction: z.number().min(0).max(1),
  }),
  z.object({
    v,
    from: z.literal('world'),
    type: z.literal('holdStart'),
    hold: Hold,
  }),
  z.object({
    v,
    from: z.literal('world'),
    type: z.literal('holdTick'),
    id: z.string().min(1).max(40),
    left: z.number().min(0),
    held: z.number().min(0).max(1),
    state: z.enum(['on', 'under', 'over']),
    effort: z.number().min(0).max(3).optional(),
    gauge: z.string().max(24).optional(),
  }),
  z.object({
    v,
    from: z.literal('world'),
    type: z.literal('holdEnd'),
    id: z.string().min(1).max(40),
    won: z.boolean(),
    title: z.string().max(48),
    detail: z.string().max(80).optional(),
  }),
  z.object({
    v,
    from: z.literal('world'),
    type: z.literal('window'),
    id: z.string().min(1).max(40),
    hit: z.boolean(),
    accuracy: z.number().min(0).max(1),
  }),
  z.object({
    v,
    from: z.literal('world'),
    type: z.literal('choice'),
    choice: RideChoice.nullable(),
  }),
  z.object({
    v,
    from: z.literal('world'),
    type: z.literal('choiceResolved'),
    choiceId,
    optionKey: ChoiceOptionKey,
    optionIndex: choiceIndex,
    defaultIndex: choiceIndex,
    optionName: z.string().min(1).max(36),
    how: ChoiceHow,
    tags: z.array(ChoiceTag).max(6).optional(),
    outcome: ChoiceOutcome.optional(),
  }),
  z.object({
    v,
    from: z.literal('world'),
    type: z.literal('resistance'),
    value: z.number().min(-1).max(1),
  }),
  z.object({
    v,
    from: z.literal('world'),
    type: z.literal('save'),
    saved: z.string().max(MAX_SAVED_CHARS),
  }),
  z.object({
    v,
    from: z.literal('world'),
    type: z.literal('remember'),
    kept: z.string().max(MAX_SAVED_CHARS),
  }),
  z.object({
    v,
    from: z.literal('world'),
    type: z.literal('partyShare'),
    shared: z.string().max(MAX_SHARED_CHARS),
  }),
  /** Send an ordered (or keyed claimable) multiplayer action through the live room server (Party.sync `act`). */
  z.object({
    v,
    from: z.literal('world'),
    type: z.literal('partyAct'),
    id: z.string().min(1).max(48),
    kind: z.string().min(1).max(32),
    data: z.string().max(MAX_SHARED_CHARS),
    key: z.string().max(64).optional(),
  }),
  /** Publish this rider's lateral position/velocity/action for 10 Hz Party.sync broadcast. */
  z.object({
    v,
    from: z.literal('world'),
    type: z.literal('partyPose'),
    across: z.number().min(-200).max(200),
    sideways: z.number().min(-40).max(40),
    doing: z.string().max(24).optional(),
  }),
  z.object({
    v,
    from: z.literal('world'),
    type: z.literal('moment'),
    moment: Moment,
  }),
  z.object({
    v,
    from: z.literal('world'),
    type: z.literal('award'),
    badgeId: z.string().min(1).max(48),
  }),
  z.object({
    v,
    from: z.literal('world'),
    type: z.literal('announce'),
    id: z.string().min(1).max(48),
    text: z.string().max(60).optional(),
    size: z.enum(['call', 'big', 'finisher']).optional(),
  }),
  z.object({
    v,
    from: z.literal('world'),
    type: z.literal('caption'),
    who: z.string().max(40),
    text: z.string().max(180),
    thought: z.boolean().optional(),
  }),
  z.object({
    v,
    from: z.literal('world'),
    type: z.literal('fps'),
    fps: z.number().min(0).max(1000),
  }),
  z.object({
    v,
    from: z.literal('world'),
    type: z.literal('slow'),
    level: QualityTier,
    fps: z.number().min(0).max(1000),
  }),
  z.object({
    v,
    from: z.literal('world'),
    type: z.literal('finish'),
    result: RoundResult,
  }),
  z.object({
    v,
    from: z.literal('world'),
    type: z.literal('tornDown'),
  }),
  z.object({
    v,
    from: z.literal('world'),
    type: z.literal('still'),
    still: z.boolean(),
  }),
  z.object({
    v,
    from: z.literal('world'),
    type: z.literal('pong'),
    seq: z.number().int().nonnegative(),
    hostTs: z.number(),
    worldTs: z.number(),
  }),
]);
export type WorldToHostV1 = z.infer<typeof WorldToHostV1>;
