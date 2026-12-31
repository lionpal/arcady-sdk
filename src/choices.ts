import {
  slugifyChoiceOptionKey,
  type ChoiceHow,
  type ChoiceOption,
  type ChoiceOutcome,
  type RideChoice,
} from './protocol.js';
import type { PartyState } from './party.js';

export type ChoiceIndex = 0 | 1 | 2;
export type PartyChoiceMode = 'personal' | 'follow' | 'consensus';

export interface ChoiceView {
  open(choice: RideChoice): void;
  clear(): void;
  onSelect(fn: (id: string, index: number) => void): () => void;
  resolved(choice: {
    choiceId: string;
    optionKey: string;
    optionIndex: ChoiceIndex;
    defaultIndex: ChoiceIndex;
    optionName: string;
    how: ChoiceHow;
    tags?: readonly string[];
    outcome?: ChoiceOutcome;
  }): void;
}

export interface SharedChoiceVote {
  k: string;
  i: ChoiceIndex;
  t: boolean;
}

export interface RideChoiceSave {
  phase: 'waiting' | 'open' | 'picked';
  selected: ChoiceIndex;
  remaining: number;
  tapped?: boolean;
}

export interface RideChoiceOptions {
  defaultIndex?: number;
}

export interface PartyChoiceOptions extends RideChoiceOptions {
  mode?: PartyChoiceMode;
  party?: Readonly<PartyState> | null;
  onVote?: (vote: SharedChoiceVote) => void;
  readVote?: (shared: unknown, key: string) => SharedChoiceVote | null;
}

const SECONDS = 8;
const isCard = (n: unknown): n is ChoiceIndex => n === 0 || n === 1 || n === 2;
let serial = 0;

export function readSharedChoiceVote(shared: unknown, key: string): SharedChoiceVote | null {
  if (!shared || typeof shared !== 'object') return null;
  const rec = shared as Record<string, unknown>;
  const c = rec['_c'];
  if (!c || typeof c !== 'object') return null;
  const cRec = c as Record<string, unknown>;
  if (cRec['k'] === key && isCard(cRec['i'])) {
    return { k: key, i: cRec['i'], t: cRec['t'] === true };
  }
  const entry = cRec[key];
  if (Array.isArray(entry) && isCard(entry[0])) {
    return { k: key, i: entry[0], t: entry[1] === 1 || entry[1] === true };
  }
  return null;
}

export function withSharedChoice<T extends Record<string, unknown>>(
  payload: T,
  vote: SharedChoiceVote | null,
): T & { _c?: Record<string, [ChoiceIndex, 0 | 1]> } {
  if (!vote) return payload;
  const prev = payload['_c'];
  const existing =
    prev && typeof prev === 'object' && !Array.isArray(prev)
      ? (prev as Record<string, [ChoiceIndex, 0 | 1]>)
      : undefined;
  return { ...payload, _c: { ...existing, [vote.k]: [vote.i, vote.t ? 1 : 0] } };
}

export function resolveRoomTap(
  votes: ReadonlyArray<{ index: ChoiceIndex; tapped: boolean; absGap: number }>,
  count: number,
): ChoiceIndex | null {
  const active = votes.filter((v) => v.tapped && v.index < count);
  if (active.length === 0) return null;
  const counts = new Map<ChoiceIndex, { n: number; bestGap: number }>();
  for (const v of active) {
    const cur = counts.get(v.index);
    if (!cur) counts.set(v.index, { n: 1, bestGap: v.absGap });
    else {
      cur.n++;
      cur.bestGap = Math.min(cur.bestGap, v.absGap);
    }
  }
  let best: { idx: ChoiceIndex; n: number; bestGap: number } | null = null;
  for (const [idx, info] of counts) {
    if (!best || info.n > best.n || (info.n === best.n && info.bestGap < best.bestGap)) {
      best = { idx, n: info.n, bestGap: info.bestGap };
    }
  }
  return best ? best.idx : null;
}

export function createRideChoice(
  view: ChoiceView,
  name: string,
  options: readonly ChoiceOption[],
  how: RideChoiceOptions = {},
) {
  if (options.length !== 2 && options.length !== 3) {
    throw new Error('A ride choice needs two or three cards');
  }
  const count = options.length;
  const preferred: ChoiceIndex = isCard(how.defaultIndex) && how.defaultIndex < count ? how.defaultIndex : 0;
  const fresh = (): RideChoiceSave => ({ phase: 'waiting', selected: preferred, remaining: SECONDS, tapped: false });

  let state = fresh();
  let id = '';
  let lastKey = '';
  let unsubscribe: (() => void) | null = null;

  const keyOf = () => `${Math.ceil(state.remaining * 5)}:${state.selected}`;

  function show() {
    lastKey = keyOf();
    view.open({ id, selected: state.selected, remaining: state.remaining, options, default: preferred });
  }

  function choose(index: number) {
    if (state.phase !== 'open' || !isCard(index) || index >= count) return;
    state.tapped = true;
    state.selected = index;
    show();
  }

  function preview(index: number) {
    if (state.phase !== 'open' || !isCard(index) || index >= count || state.tapped) return;
    if (state.selected === index) return;
    state.selected = index;
    show();
  }

  function openView() {
    unsubscribe?.();
    id = `${name}-${++serial}`;
    unsubscribe = view.onSelect((source, index) => {
      if (source === id) choose(index);
    });
    show();
  }

  function finish(): ChoiceIndex | null {
    if (state.phase !== 'open') return null;
    state.remaining = 0;
    state.phase = 'picked';
    unsubscribe?.();
    unsubscribe = null;
    view.clear();
    const opt = options[state.selected];
    if (opt) {
      view.resolved({
        choiceId: name,
        optionKey: slugifyChoiceOptionKey(opt.name, state.selected, opt.key),
        optionIndex: state.selected,
        defaultIndex: preferred,
        optionName: opt.name,
        how: state.tapped ? 'tapped' : 'default',
        ...(opt.tags?.length ? { tags: opt.tags } : {}),
      });
    }
    return state.selected;
  }

  return {
    get state(): Readonly<RideChoiceSave> { return state; },
    defaultIndex: preferred,
    save: (): RideChoiceSave => ({ ...state }),
    choose,
    preview,
    finish,
    open() {
      if (state.phase !== 'waiting') return;
      state.phase = 'open';
      openView();
    },
    step(dt: number, paused = false): ChoiceIndex | null {
      if (state.phase !== 'open' || paused) return null;
      state.remaining -= Math.max(0, Math.min(dt, state.remaining));
      if (state.remaining > 0.000001) {
        if (keyOf() !== lastKey) show();
        return null;
      }
      return finish();
    },
    reset(saved?: RideChoiceSave) {
      if (state.phase === 'open') {
        unsubscribe?.();
        unsubscribe = null;
        view.clear();
      }
      state = fresh();
      if (!saved || !isCard(saved.selected) || saved.selected >= count) return;
      if (saved.phase === 'picked') {
        state = { ...state, phase: 'picked', selected: saved.selected, remaining: 0, tapped: saved.tapped === true };
      } else if (saved.phase === 'open' && Number.isFinite(saved.remaining)) {
        state = {
          ...state,
          phase: 'open',
          selected: saved.selected,
          remaining: Math.min(SECONDS, Math.max(0, saved.remaining)),
          tapped: saved.tapped === true,
        };
        openView();
      }
    },
  };
}

export function createPartyChoice(
  view: ChoiceView,
  name: string,
  options: readonly ChoiceOption[],
  how: PartyChoiceOptions = {},
) {
  const mode: PartyChoiceMode = how.mode ?? 'follow';
  const readVote = how.readVote ?? readSharedChoiceVote;
  const count = options.length;
  let lastNotified = '';
  let lastFollowed: ChoiceIndex | null = null;

  function emitVote(index: ChoiceIndex, tapped: boolean) {
    const key = `${index}:${tapped ? 1 : 0}`;
    if (key === lastNotified) return;
    lastNotified = key;
    how.onVote?.({ k: name, i: index, t: tapped });
  }

  const wrappedView: ChoiceView = {
    open: (choice) => view.open(choice),
    clear: () => view.clear(),
    onSelect: (fn) =>
      view.onSelect((source, index) => {
        const beforeSel = base.state.selected;
        const beforeTap = base.state.tapped;
        fn(source, index);
        if (base.state.phase === 'open' && base.state.tapped && (base.state.selected !== beforeSel || !beforeTap)) {
          emitVote(base.state.selected, true);
        }
      }),
    resolved: () => {
      // Handled once inside settle() with exact multiplayer provenance.
    },
  };

  const base = createRideChoice(wrappedView, name, options, how);

  function roomPick(): ChoiceIndex | null {
    const party = how.party;
    if (!party || party.mates.length === 0) return null;
    const votes: Array<{ index: ChoiceIndex; tapped: boolean; absGap: number }> = [];
    if (base.state.tapped) votes.push({ index: base.state.selected, tapped: true, absGap: 0 });
    for (const mate of party.mates) {
      if (!mate.here || mate.done) continue;
      const v = readVote(mate.shared, name);
      if (v && v.t) votes.push({ index: v.i, tapped: true, absGap: Math.abs(mate.gap) });
    }
    return resolveRoomTap(votes, count);
  }

  function syncFollowHighlight() {
    if (base.state.phase !== 'open' || mode === 'personal') return;
    if (mode === 'follow' && base.state.tapped) {
      emitVote(base.state.selected, true);
      return;
    }
    const target = roomPick();
    if (target !== lastFollowed) {
      lastFollowed = target;
      base.preview(target ?? base.defaultIndex);
    }
  }

  function settle(raw: ChoiceIndex | null): ChoiceIndex | null {
    if (raw === null) return null;
    let finalPick = raw;
    let settledHow: ChoiceHow = base.state.tapped ? 'tapped' : 'default';
    if (mode === 'consensus') {
      const consensusPick = roomPick();
      if (consensusPick !== null) {
        finalPick = consensusPick;
        settledHow = 'consensus';
      }
    } else if (mode === 'follow' && !base.state.tapped) {
      const followPick = roomPick();
      if (followPick !== null) {
        finalPick = followPick;
        settledHow = 'followed';
      }
    }
    emitVote(finalPick, base.state.tapped === true);
    const opt = options[finalPick];
    if (opt) {
      view.resolved({
        choiceId: name,
        optionKey: slugifyChoiceOptionKey(opt.name, finalPick, opt.key),
        optionIndex: finalPick,
        defaultIndex: base.defaultIndex,
        optionName: opt.name,
        how: settledHow,
        ...(opt.tags?.length ? { tags: opt.tags } : {}),
      });
    }
    return finalPick;
  }

  return {
    get state() { return base.state; },
    get mode() { return mode; },
    defaultIndex: base.defaultIndex,
    save: base.save,
    choose(index: number) {
      base.choose(index);
      if (base.state.tapped) emitVote(base.state.selected, true);
    },
    open() {
      lastFollowed = null;
      base.open();
      syncFollowHighlight();
    },
    step(dt: number, paused = false): ChoiceIndex | null {
      syncFollowHighlight();
      return settle(base.step(dt, paused));
    },
    finish(): ChoiceIndex | null {
      syncFollowHighlight();
      return settle(base.finish());
    },
    reset(saved?: RideChoiceSave) {
      lastNotified = '';
      lastFollowed = null;
      base.reset(saved);
    },
    roomPick,
  };
}
