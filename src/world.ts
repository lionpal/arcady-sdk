import { filmFrames } from './film.js';
import {createAssets, type Assets} from './assets.js';
import { createActions, type Actions } from './actions.js';
import { quietAudio, worldAudio, type WorldAudio } from './audio.js';
import {
  createPartyChoice,
  createRideChoice,
  type ChoiceView,
  type PartyChoiceOptions,
  type RideChoiceOptions,
} from './choices.js';
import { createPartyClock, type PartyClock, type PartyState } from './party.js';
import {
  API_VERSION,
  HostToWorldV1,
  MAX_SAVED_CHARS,
  MOMENT_AFTER_MAX,
  MOMENT_BEFORE_MAX,
  WorldToHostV1,
  activityForMachine,
  type Activity,
  type Body,
  type Capabilities,
  type ChoiceOption,
  type Hold,
  type HoldCheckpoint,
  type Hud,
  type QualityTier,
  type RiderSheet,
  RoundResult,
  type SessionV1,
  WorldManifestV1,
  type WorldToHostV1 as WorldToHostMessage,
} from './protocol.js';
import { createRaceClock, type RaceClock, type RaceState } from './race.js';
import { createStreams } from './random.js';
import { createPaceClock, type PaceClock, type PaceState } from './rival.js';
import { autoTransport, type WorldTransport } from './transport.js';

const SMOOTH_SECONDS = 0.35;
const HOLD_SMOOTH_SECONDS = 2;
const HOLD_EDGE = 0.02;
const HOLD_GRACE_SECONDS = 2;
const SURGE_JUMP = 0.25;
const SURGE_GAP_SECONDS = 4;

export type SaveStatus = Extract<HostToWorldV1, { type: 'saveStatus' }>['status'];

export interface WorldEvents {
  /** Status of the host's write queue. Older players don't send receipts. */
  saveStatus: { status: SaveStatus };
  /** Each host sample before render smoothing. hostTs is monotonic milliseconds within a session. */
  reading: { body: Readonly<Body>; hostTs: number };
  surge: { effort: number };
  hold: { id: string; won: boolean; share: number };
  started: undefined;
  stopped: undefined;
  zone: { zone: Body['zone'] };
  pause: { paused: boolean };
  caps: { caps: Readonly<Capabilities> };
  still: { still: boolean };
  paused: undefined;
  resumed: undefined;
  completed: RoundResult;
  distanceReached: { meters: number; seconds: number };
  /** @deprecated Use distanceReached for the course, or completed for the game. */
  raceDone: { seconds: number; place: number };
  again: { session: SessionV1 };
  partyActed: {
    n: number;
    at: number;
    sender: string;
    id: string;
    kind: string;
    data: unknown;
    key?: string;
  };
  partyMissed: { key: string; by: string };
}

export interface HoldState {
  phase: 'idle' | 'intro' | 'running';
  id: string;
  left: number;
  held: number;
  where: 'on' | 'under' | 'over';
  behind: number;
  effort: number;
}

export interface HoldsPlugin {
  readonly state: Readonly<HoldState>;
  readonly checkpoint: HoldCheckpoint | undefined;
  start(
    hold: Hold,
    words: { won: { title: string; detail?: string }; lost: { title: string; detail?: string } },
    options?: { graceSeconds?: number; resume?: HoldCheckpoint; waitForPedals?: boolean },
  ): void;
  gauge(text: string): void;
  stop(abandon?: boolean): void;
}

export interface ChoicesPlugin extends ChoiceView {
  createRideChoice(
    name: string,
    options: readonly ChoiceOption[],
    how?: RideChoiceOptions,
  ): ReturnType<typeof createRideChoice>;
  createPartyChoice(
    name: string,
    options: readonly ChoiceOption[],
    how?: PartyChoiceOptions,
  ): ReturnType<typeof createPartyChoice>;
}

export interface MomentSpec {
  kind: string;
  label: string;
  score: number;
  before?: number;
  after?: number;
}

export type FinishOptions = Pick<RoundResult, 'score'> & Partial<Omit<RoundResult, 'score'>>;

export interface ArcadyWorld extends Actions {
  readonly assets: Assets;
  readonly apiVersion: typeof API_VERSION;
  readonly transportKind: WorldTransport['kind'];
  readonly body: Readonly<Body>;
  readonly rider: Readonly<RiderSheet>;
  readonly session: Readonly<SessionV1>;
  readonly caps: Readonly<Capabilities>;
  readonly activity: Activity;
  readonly race: Readonly<RaceState> | null;
  readonly rival: Readonly<PaceState> | null;
  readonly party: Readonly<PartyState> | null;
  readonly holds: HoldsPlugin;
  readonly choices: ChoicesPlugin;
  readonly audio: () => WorldAudio;
  readonly saved: unknown;
  readonly memory: { readonly status: SaveStatus | undefined; readonly rides: number; readonly kept: unknown; keep(value: unknown): void };
  readonly lastHostTs: number;
  readonly paused: boolean;
  on<K extends keyof WorldEvents>(type: K, fn: (detail: WorldEvents[K]) => void): () => void;
  onTeardown(fn: () => unknown): () => void;
  frame(dt: number): void;
  afterRender(): void;
  ready(laps?: Record<string, number>): void;
  hud(hud: Hud): void;
  target(effort: number | null): void;
  progress(fraction: number): void;
  window(id: string, hit: boolean, accuracy: number): void;
  resistance(value: number): void;
  save(state: unknown): void;
  moment(m: MomentSpec): void;
  capture: {
    photo(label: string): void;
    clip(o: { seconds: number; label: string }): boolean;
  };
  award(badgeId: string): void;
  announce(groupOrId: string, opts?: { text?: string; size?: 'call' | 'big' | 'finisher' }): void;
  caption(who: string, text?: string, thought?: boolean): void;
  reportSlow(level: QualityTier, fps: number): void;
  finish(result: FinishOptions): void;
  random(stream: string): () => number;
}

type Outgoing = WorldToHostMessage extends infer M
  ? M extends { type: string }
    ? Omit<M, 'v' | 'from'>
    : never
  : never;

export interface ConnectOptions {
  manifest: WorldManifestV1;
  canvas?: HTMLCanvasElement;
  transport?: WorldTransport;
}

/**
 * Connects a third-party Three.js Web world to the Arcady platform host (`API_VERSION = 1`).
 * Automatically selects native Godot / iOS WKWebView / Android WebView / sandboxed iframe transport.
 */
export function connect(opts: ConnectOptions): Promise<ArcadyWorld> {
  if (opts.manifest.apiVersion !== API_VERSION) {
    return Promise.reject(new Error(`Manifest apiVersion must be ${API_VERSION}`));
  }
  // A rejected hello otherwise leaves connect() waiting for an init that cannot arrive.
  const manifest = WorldManifestV1.safeParse(opts.manifest);
  if (!manifest.success) {
    const details = manifest.error.issues.map(issue => issue.path.join('.') + ': ' + issue.message);
    return Promise.reject(new Error('Invalid manifest: ' + details.join(', ')));
  }

  const transport = opts.transport ?? autoTransport();

  return new Promise((resolve) => {
    const listeners: { [K in keyof WorldEvents]?: Array<(d: WorldEvents[K]) => void> } = {};
    const emit = <K extends keyof WorldEvents>(type: K, detail: WorldEvents[K]) => {
      for (const fn of listeners[type] ?? []) fn(detail);
    };

    const teardowns: Array<() => unknown> = [];
    const registerTeardown = (fn: () => unknown) => {
      teardowns.push(fn);
      return () => {
        const idx = teardowns.indexOf(fn);
        if (idx >= 0) teardowns.splice(idx, 1);
      };
    };

    const send = (msg: Outgoing) => {
      const full = { v: API_VERSION, from: 'world' as const, ...msg };
      const checked = WorldToHostV1.safeParse(full);
      if (!checked.success) {
        console.error('[@arcady/sdk] Dropped invalid outgoing message:', msg.type, checked.error.issues);
        return;
      }
      transport.send(checked.data);
    };

    const resting: Body = {
      effort: 0,
      rawEffort: 0,
      avg2sEffort: 0,
      cadenceRpm: 0,
      rawCadenceRpm: 0,
      avg2sCadenceRpm: 0,
      watts: 0,
      rawWatts: 0,
      avg2sWatts: 0,
      speedMps: 0,
      reserve: 1,
      zone: 1,
      moving: false,
    };
    const target: Body = { ...resting };
    const body: Body = { ...resting };

    let clock = 0;
    let paused = false;
    let saveStatus: SaveStatus | undefined;
    let started = false;
    let lastHostTs = 0;
    let lastPartyAction = -1;
    let drawn = 0;
    let drawnSince = performance.now();
    let lastSurgeAt = -SURGE_GAP_SECONDS;

    let race: RaceClock | null = null;
    let rival: PaceClock | null = null;
    let party: PartyClock | null = null;
    let caps: Capabilities | null = null;
    let restart: ((session: SessionV1) => void) | null = null;

    let activeChoiceId: string | null = null;
    const selectListeners = new Set<(id: string, index: number) => void>();

    const hold: HoldState = { phase: 'idle', id: '', left: 0, held: 0, where: 'on', behind: 0, effort: 0 };
    let holding: {
      spec: Hold;
      words: { won: { title: string; detail?: string }; lost: { title: string; detail?: string } };
      graceSeconds?: number;
      waitForPedals?: boolean;
      inRange: number;
      ridden: number;
      intro: number;
      gauge?: string;
      sinceTick: number;
      effort: number;
      out: number;
    } | null = null;

    const band = (spec: Hold, effort: number): 'on' | 'under' | 'over' =>
      effort < spec.min - HOLD_EDGE
        ? 'under'
        : spec.max !== undefined && effort > spec.max + HOLD_EDGE
          ? 'over'
          : 'on';

    const reportHold = () => {
      if (!holding) return;
      holding.sinceTick = 0;
      send({
        type: 'holdTick',
        id: holding.spec.id,
        left: hold.left,
        held: Math.min(1, hold.held),
        state: hold.where,
        effort: Math.min(3, Math.max(0, holding.effort)),
        ...(holding.gauge !== undefined ? { gauge: holding.gauge } : {}),
      });
    };

    const endHold = (won: boolean, share: number) => {
      if (!holding) return;
      const { spec, words } = holding;
      holding = null;
      hold.phase = 'idle';
      const text = won ? words.won : words.lost;
      send({
        type: 'holdEnd',
        id: spec.id,
        won,
        title: text.title.slice(0, 48),
        ...(text.detail ? { detail: text.detail.slice(0, 80) } : {}),
      });
      send({ type: 'window', id: spec.id, hit: won, accuracy: Math.min(1, Math.max(0, share)) });
      send({ type: 'target', effort: null });
      actions.settle(won);
      emit('hold', { id: spec.id, won, share });
    };

    const stepHold = (dt: number) => {
      const h = holding;
      if (!h) return;
      const { spec } = h;
      const stopped = spec.min > 0 && !body.moving;
      if (stopped && h.waitForPedals) return;
      h.effort = stopped
        ? 0
        : h.effort + (body.effort - h.effort) * (1 - Math.exp(-dt / HOLD_SMOOTH_SECONDS));
      hold.effort = h.effort;
      hold.where = band(spec, h.effort);
      if (hold.phase === 'intro') {
        h.intro -= dt;
        if (h.intro <= 0) {
          hold.phase = 'running';
          reportHold();
        }
        return;
      }
      dt = Math.min(dt, spec.seconds - h.ridden);
      h.ridden += dt;
      h.out = hold.where === 'on' ? 0 : h.out + dt;
      const slipped = h.out > (h.graceSeconds ?? HOLD_GRACE_SECONDS);
      if (!slipped && !stopped) h.inRange += dt;
      const off =
        hold.where === 'under' ? spec.min - h.effort : hold.where === 'over' ? h.effort - (spec.max ?? 2) : 0;
      hold.behind = Math.min(
        1,
        Math.max(0, hold.behind + (hold.where === 'on' ? -0.3 : slipped ? 0.06 + off * 0.9 : 0) * dt),
      );
      hold.left = Math.max(0, spec.seconds - h.ridden);
      hold.held = h.inRange / spec.seconds;
      h.sinceTick += dt;
      if (h.sinceTick > 0.2) reportHold();
      if (hold.left <= 0) endHold(hold.held >= spec.need, hold.held);
    };

    const holds: HoldsPlugin = {
      state: hold,
      get checkpoint() {
        if (!holding) return undefined;
        const { spec, intro, ridden, inRange, effort, out } = holding;
        return {
          id: spec.id,
          seconds: spec.seconds,
          intro: Math.max(0, intro),
          ridden,
          inRange,
          effort,
          out,
          behind: hold.behind,
        };
      },
      start(spec, words, options) {
        if (holding) holds.stop(true);
        const saved = options?.resume;
        const resume =
          saved &&
          saved.id === spec.id &&
          saved.seconds === spec.seconds &&
          saved.ridden < spec.seconds &&
          saved.inRange <= saved.ridden &&
          saved.intro <= spec.intro
            ? saved
            : undefined;
        const { intro, inRange, ridden, effort, out, behind } = resume ?? {
          intro: spec.intro,
          inRange: 0,
          ridden: 0,
          effort: body.effort,
          out: 0,
          behind: 0,
        };
        holding = {
          spec,
          words,
          graceSeconds: options?.graceSeconds,
          waitForPedals: options?.waitForPedals,
          inRange,
          ridden,
          intro,
          sinceTick: 0,
          effort,
          out,
        };
        Object.assign(hold, {
          phase: intro > 0 ? 'intro' : 'running',
          id: spec.id,
          left: spec.seconds - ridden,
          held: inRange / spec.seconds,
          where: resume ? band(spec, effort) : 'on',
          behind,
          effort,
        });
        send({ type: 'holdStart', hold: resume ? { ...spec, intro } : spec });
        if (intro === 0) reportHold();
        send({ type: 'target', effort: spec.min });
      },
      gauge(text) {
        if (holding) holding.gauge = text.slice(0, 24);
      },
      stop(abandon) {
        if (!holding) return;
        if (abandon) {
          actions.cancelSprint();
          send({ type: 'holdEnd', id: holding.spec.id, won: false, title: '' });
          holding = null;
          hold.phase = 'idle';
          send({ type: 'target', effort: null });
          return;
        }
        const share = holding.inRange / Math.max(holding.ridden, 1);
        endHold(share >= holding.spec.need && holding.ridden > holding.spec.seconds * 0.5, share);
      },
    };

    const choiceView: ChoiceView = {
      open(choice) {
        activeChoiceId = choice.id;
        send({ type: 'choice', choice });
      },
      clear() {
        if (activeChoiceId !== null) send({ type: 'choice', choice: null });
        activeChoiceId = null;
      },
      onSelect(fn) {
        selectListeners.add(fn);
        return () => {
          selectListeners.delete(fn);
        };
      },
      resolved(r) {
        send({
          type: 'choiceResolved',
          choiceId: r.choiceId,
          optionKey: r.optionKey,
          optionIndex: r.optionIndex,
          defaultIndex: r.defaultIndex,
          optionName: r.optionName,
          how: r.how,
          ...(r.tags?.length ? { tags: [...r.tags] } : {}),
          ...(r.outcome ? { outcome: r.outcome } : {}),
        });
      },
    };

    const choices: ChoicesPlugin = {
      ...choiceView,
      createRideChoice: (name, options, how) => createRideChoice(choiceView, name, options, how),
      createPartyChoice: (name, options, how) => createPartyChoice(choiceView, name, options, how),
    };

    const actions = createActions(holds, choices);
    let finished = false;
    const shareParty = (shared: string) => send({ type: 'partyShare', shared });
    const poseParty = (across: number, sideways: number, doing?: string) =>
      send({ type: 'partyPose', across, sideways, ...(doing ? { doing } : {}) });
    const actParty = (id: string, kind: string, data: string, key?: string) =>
      send({ type: 'partyAct', id, kind, data, ...(key ? { key } : {}) });
    const lastAnnouncedByGroup = new Map<string, string>();

    const unsubscribeTransport = transport.onMessage((raw) => {
      const parsed = HostToWorldV1.safeParse(raw);
      if (!parsed.success) return;
      const m = parsed.data;

      if (m.type === 'saveStatus') {
        saveStatus = m.status;
        emit('saveStatus', { status: m.status });
        return;
      }

      if (m.type === 'ping') {
        lastHostTs = m.hostTs;
        send({ type: 'pong', seq: m.seq, hostTs: m.hostTs, worldTs: performance.now() });
        return;
      }

      if (m.type === 'init') {
        if (started) return;
        started = true;
        const film = opts.canvas && !opts.transport ? filmFrames(opts.canvas) : undefined;
        if (film) registerTeardown(film.close);
        lastHostTs = m.hostTs;
        caps = { ...m.caps, safeAreaInsets: { ...m.caps.safeAreaInsets } };
        let session = m.session;
        const streams = createStreams(() => session.seed);
        const announceRand = streams.stream('announcer');
        if (session.race) race = createRaceClock(session.race);
        if (session.rival) rival = createPaceClock(session.rival);
        if (session.party) party = createPartyClock(session.party, shareParty, poseParty, actParty);

        let memoryMine: { of: unknown; value: unknown } | null = null;

        const world: ArcadyWorld = {
          assets: createAssets(transport, registerTeardown),
          ...actions.api,
          apiVersion: API_VERSION,
          transportKind: transport.kind,
          body,
          rider: m.rider,
          get session() {
            return session;
          },
          get caps() {
            return caps!;
          },
          get activity() {
            return activityForMachine(caps!.machine);
          },
          get race() {
            return race?.state ?? null;
          },
          get rival() {
            return rival?.state ?? null;
          },
          get party() {
            return party?.state ?? null;
          },
          get lastHostTs() {
            return lastHostTs;
          },
          get paused() {
            return paused;
          },
          holds,
          choices,
          audio: worldAudio,
          on(type, fn) {
            const list = (listeners[type] ??= [] as never[]);
            list.push(fn as never);
            return () => {
              const i = list.indexOf(fn as never);
              if (i >= 0) list.splice(i, 1);
            };
          },
          onTeardown: registerTeardown,
          frame(dt) {
            if (paused || !Number.isFinite(dt) || dt < 0) return;
            clock += dt;
            const k = 1 - Math.exp(-dt / SMOOTH_SECONDS);
            const k2 = 1 - Math.exp(-dt / HOLD_SMOOTH_SECONDS);
            body.effort += (target.effort - body.effort) * k;
            body.rawEffort = target.rawEffort ?? target.effort;
            body.avg2sEffort =
              target.avg2sEffort !== undefined
                ? target.avg2sEffort
                : (body.avg2sEffort ?? 0) + (body.rawEffort - (body.avg2sEffort ?? 0)) * k2;
            body.cadenceRpm += (target.cadenceRpm - body.cadenceRpm) * k;
            body.rawCadenceRpm = target.rawCadenceRpm ?? target.cadenceRpm;
            body.avg2sCadenceRpm =
              target.avg2sCadenceRpm !== undefined
                ? target.avg2sCadenceRpm
                : (body.avg2sCadenceRpm ?? 0) + (body.rawCadenceRpm - (body.avg2sCadenceRpm ?? 0)) * k2;
            if (target.watts !== undefined || target.rawWatts !== undefined) {
              const w = target.watts ?? target.rawWatts ?? 0;
              body.watts = (body.watts ?? w) + (w - (body.watts ?? w)) * k;
              body.rawWatts = target.rawWatts ?? w;
              body.avg2sWatts =
                target.avg2sWatts !== undefined
                  ? target.avg2sWatts
                  : (body.avg2sWatts ?? w) + (body.rawWatts - (body.avg2sWatts ?? w)) * k2;
            }
            if (target.speedMps !== undefined) {
              body.speedMps =
                (body.speedMps ?? target.speedMps) +
                (target.speedMps - (body.speedMps ?? target.speedMps)) * k;
            }
            body.reserve += (target.reserve - body.reserve) * k;
            body.zone = target.zone;
            body.moving = target.moving;
            actions.step(dt, target);
            stepHold(dt);
            if (race?.frame(dt)) {
              emit('distanceReached', { meters: race.state.meters, seconds: race.state.seconds });
              emit('raceDone', { seconds: race.state.seconds, place: race.state.place });
            }
            rival?.frame(dt);
            party?.frame(dt, body.effort);
          },
          afterRender() {
            if (!paused) film?.draw();
            drawn++;
            const now = performance.now();
            if (now - drawnSince >= 1000) {
              send({ type: 'fps', fps: Math.round((drawn * 1000) / (now - drawnSince)) });
              drawn = 0;
              drawnSince = now;
            }
          },
          ready(laps) {
            send({ type: 'ready', ...(laps ? { laps } : {}) });
          },
          hud(hud) {
            send({ type: 'hud', hud });
          },
          target(effort) {
            send({ type: 'target', effort });
          },
          progress(fraction) {
            send({ type: 'progress', fraction: Math.min(1, Math.max(0, fraction)) });
          },
          window(id, hit, accuracy) {
            send({ type: 'window', id, hit, accuracy: Math.min(1, Math.max(0, accuracy)) });
          },
          resistance(value) {
            send({ type: 'resistance', value: Math.min(1, Math.max(-1, value)) });
          },
          save(state) {
            const saved = JSON.stringify(state);
            if (saved === undefined || saved.length > MAX_SAVED_CHARS) return;
            send({ type: 'save', saved });
          },
          get saved() {
            try {
              return session.resume?.saved === undefined
                ? null
                : (JSON.parse(session.resume.saved) as unknown);
            } catch {
              return null;
            }
          },
          memory: {
            get status() { return saveStatus; },
            get rides() {
              return session.memory?.rides ?? 0;
            },
            get kept() {
              if (memoryMine && memoryMine.of === session) return memoryMine.value;
              try {
                return session.memory?.kept === undefined
                  ? null
                  : (JSON.parse(session.memory.kept) as unknown);
              } catch {
                return null;
              }
            },
            keep(value: unknown) {
              const text = JSON.stringify(value);
              if (text === undefined || text.length > MAX_SAVED_CHARS) return;
              memoryMine = { of: session, value };
              send({ type: 'remember', kept: text });
            },
          },
          moment(spec) {
            send({
              type: 'moment',
              moment: {
                kind: spec.kind.slice(0, 24),
                label: spec.label.slice(0, 60),
                score: Math.max(0, Math.min(1_000_000, spec.score)),
                at: Date.now(),
                before: Math.min(MOMENT_BEFORE_MAX, Math.max(0, spec.before ?? 7)),
                after: Math.min(MOMENT_AFTER_MAX, Math.max(0, spec.after ?? 3)),
              },
            });
          },
          capture: {
            photo(label) {
              world.moment({ kind: label.slice(0, 24) || 'photo', label, score: 1 });
            },
            clip(o) {
              world.moment({
                kind: o.label.slice(0, 24) || 'clip',
                label: o.label,
                score: 2,
                before: 1,
                after: Math.min(MOMENT_AFTER_MAX, o.seconds),
              });
              return true;
            },
          },
          award(badgeId) {
            send({ type: 'award', badgeId: badgeId.slice(0, 48) });
          },
          announce(groupOrId, aOpts) {
            const lines = (opts.manifest.announcer ?? []).filter((l) => l.group === groupOrId);
            if (lines.length > 0) {
              const lastId = lastAnnouncedByGroup.get(groupOrId);
              const pool = lines.length > 1 ? lines.filter((l) => l.id !== lastId) : lines;
              const picked = pool[Math.floor(announceRand() * pool.length)] ?? lines[0]!;
              lastAnnouncedByGroup.set(groupOrId, picked.id);
              send({
                type: 'announce',
                id: picked.id,
                text: aOpts?.text ?? picked.text,
                size: aOpts?.size ?? picked.size,
              });
              return;
            }
            send({
              type: 'announce',
              id: groupOrId.slice(0, 48),
              ...(aOpts?.text ? { text: aOpts.text.slice(0, 60) } : {}),
              ...(aOpts?.size ? { size: aOpts.size } : {}),
            });
          },
          caption(who, text = '', thought = false) {
            send({ type: 'caption', who: who.slice(0, 40), text: text.slice(0, 180), thought });
          },
          reportSlow(level, fps) {
            send({ type: 'slow', level, fps });
          },
          finish(input) {
            if (finished) return;
            const result = RoundResult.parse({
              outcome: 'completed',
              possible: input.score,
              accuracy: 1,
              windows: [],
              ...input,
              title: input.title?.slice(0, 40),
            });
            finished = true;
            actions.cancel();
            send({ type: 'finish', result });
            if (result.outcome === 'completed') emit('completed', result);
          },
          random: (name) => streams.stream(name),
        };

        restart = (next) => {
          actions.restart();
          finished = false;
          choices.clear();
          session = next;
          streams.restart();
          if (next.race) race ? race.reset(next.race) : (race = createRaceClock(next.race));
          else race = null;
          if (next.rival) rival ? rival.reset(next.rival) : (rival = createPaceClock(next.rival));
          else rival = null;
          lastPartyAction = -1;
          if (next.party)
            party
              ? party.reset(next.party)
              : (party = createPartyClock(next.party, shareParty, poseParty, actParty));
          else party = null;
          holding = null;
          Object.assign(hold, { phase: 'idle', id: '', left: 0, held: 0, where: 'on', behind: 0, effort: 0 });
          Object.assign(target, resting);
          Object.assign(body, resting);
          lastSurgeAt = clock - SURGE_GAP_SECONDS;
          emit('again', { session: next });
        };

        resolve(world);
        return;
      }

      if (m.type === 'body') {
        lastHostTs = m.hostTs;
        if (m.body.moving !== target.moving) emit(m.body.moving ? 'started' : 'stopped', undefined);
        if (m.body.zone !== target.zone) emit('zone', { zone: m.body.zone });
        if (m.body.effort - body.effort > SURGE_JUMP && clock - lastSurgeAt > SURGE_GAP_SECONDS) {
          lastSurgeAt = clock;
          emit('surge', { effort: m.body.effort });
        }
        Object.assign(target, { speedMps: 0, rawEffort: m.body.effort }, m.body);
        if (!paused && !finished) emit('reading', { body: m.body, hostTs: m.hostTs });
        return;
      }

      if (m.type === 'race') {
        race?.said({ seconds: m.seconds, fraction: m.fraction, rate: m.rate, done: m.done });
        return;
      }

      if (m.type === 'pace') {
        rival?.said({ seconds: m.seconds, meters: m.meters, rate: m.rate });
        return;
      }

      if (m.type === 'party') {
        party?.said(m);
        for (const b of m.beats) race?.live(b.id, b);
        return;
      }

      if (m.type === 'partyActed') {
        // The host delivers an ordered log and may replay its tail on reconnect.
        if (m.n <= lastPartyAction) return;
        lastPartyAction = m.n;
        let data: unknown = null;
        try {
          data = JSON.parse(m.data);
        } catch {
          data = m.data;
        }
        emit('partyActed', { n: m.n, at: m.at, sender: m.sender, id: m.id, kind: m.kind, data, key: m.key });
        return;
      }

      if (m.type === 'partyMissed') {
        emit('partyMissed', { key: m.key, by: m.by });
        return;
      }

      if (m.type === 'choiceSelect') {
        if (activeChoiceId === m.id) {
          for (const fn of selectListeners) fn(m.id, m.index);
        }
        return;
      }

      if (m.type === 'pause') {
        if (paused === m.paused) return;
        paused = m.paused;
        emit(paused ? 'paused' : 'resumed', undefined);
        emit('pause', { paused });
        return;
      }

      if (m.type === 'caps') {
        if (caps) {
          Object.assign(caps, m.caps, { safeAreaInsets: { ...m.caps.safeAreaInsets } });
          emit('caps', { caps });
        }
        return;
      }

      if (m.type === 'again') {
        if (paused) {
          paused = false;
          emit('resumed', undefined);
          emit('pause', { paused: false });
        }
        quietAudio(false);
        if (opts.manifest.restarts) restart?.(m.session);
        return;
      }

      if (m.type === 'still') {
        quietAudio(m.still);
        emit('still', { still: m.still });
        send({ type: 'still', still: m.still });
        return;
      }

      if (m.type === 'teardown') {
        finished = true;
        actions.cancel();
        void (async () => {
          for (const fn of teardowns.splice(0).reverse()) {
            try {
              await fn();
            } catch (err) {
              console.warn('[@arcady/sdk] teardown hook failed:', err);
            }
          }
          send({ type: 'tornDown' });
          unsubscribeTransport();
          transport.dispose();
        })();
      }
    });

    send({ type: 'hello', manifest: opts.manifest });
  });
}
