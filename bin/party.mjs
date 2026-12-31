// Runs in the trusted browser parent, alongside checkStartup. One opaque
// iframe per rider. Only public party fields cross the seat boundary.
export async function runParty(input) {
  const { riders, seconds } = input.ride;
  const roster = riders.map((_, i) => ({
    id: 'r' + (i + 1), name: 'Rider ' + (i + 1), level: 1,
    palette: { main: ['#fb7185', '#38bdf8', '#facc15', '#4ade80', '#c084fc'][i], accent: '#ffffff' },
  }));
  const claims = new Map();
  let nextFrame = 0;
  let tick = 0, sequence = 0, scheduled = false;
  const seats = roster.map(({ id }) => ({
    id, ack: 0, queue: [], actions: 0, missed: 0, disconnects: 0, returns: 0,
    beat: { id, here: true, done: false, seconds: null },
  }));

  // Wait for every active SDK to process the last frame. Resolve simultaneous
  // claims in seat order so repeating a test gives the same winner.
  function schedule() {
    if (scheduled || tick >= seconds * 20 || seats.every(s => s.beat.done)) return;
    if (seats.some(s => !s.beat.done && (!s.send || s.ack !== tick))) return;
    scheduled = true;
    nextFrame = Math.max(performance.now(), (nextFrame || performance.now()) + 50);
    setTimeout(step, Math.max(0, nextFrame - performance.now()));
  }

  function step() {
    scheduled = false;
    tick++;
    const active = seats.filter(s => !s.beat.done);
    for (const s of active) s.pedal();
    for (const s of seats) {
      for (const action of s.queue.splice(0)) {
        const by = claims.get(action.key);
        if (by) {
          s.missed++;
          s.send('partyMissed', { key: action.key, by });
          continue;
        }
        if (action.key) claims.set(action.key, s.id);
        s.actions++;
        const event = { ...action, sender: s.id, n: ++sequence, at: (tick - 1) / 20 };
        for (const peer of active) if (peer.beat.here) peer.send('partyActed', event);
      }
    }
    const beats = seats.map(s => s.beat);
    for (const { beat, send } of active) {
      send('party', { seconds: tick / 20, meters: beat.meters, rate: beat.rate, beats });
      send('preview-frame', { now: tick * 50 });
      send('ping', { seq: 1000 + tick });
    }
  }

  const reports = await Promise.all(seats.map(async (s, i) => {
    const seat = {
      ftp: riders[i].ftp,
      party: { code: 'LOCAL', me: s.id, riders: roster },
      ready(pedal, send) {
        Object.assign(s, { pedal, send });
        schedule();
      },
      sample(beat) {
        if (beat.here !== s.beat.here) {
          if (beat.here) s.returns++;
          else s.disconnects++;
        }
        Object.assign(s.beat, beat);
      },
      receive(m) {
        if (!s.beat.here) return;
        const short = (v, max) => typeof v === 'string' && v.length <= max;
        if (m.type === 'partyShare' && short(m.shared, 240)) s.beat.shared = m.shared;
        if (m.type === 'partyPose' && Number.isFinite(m.across) && Math.abs(m.across) <= 200 &&
            Number.isFinite(m.sideways) && Math.abs(m.sideways) <= 40) {
          Object.assign(s.beat, { across: m.across, sideways: m.sideways, doing: short(m.doing, 24) ? m.doing : '' });
        }
        if (m.type === 'partyAct' && short(m.id, 48) && m.id && short(m.kind, 32) && m.kind &&
            short(m.data, 240) && (m.key === undefined || short(m.key, 64)) && s.queue.length < 64) {
          s.queue.push({ id: m.id, kind: m.kind, data: m.data, key: m.key });
        }
      },
      acknowledge(n) {
        s.ack = n;
        schedule();
      },
      finish() {
        Object.assign(s.beat, { done: true, here: false, moving: false, rate: 0, effort: 0, seconds: tick / 20 });
        schedule();
      },
    };
    const { fixture, ...profile } = riders[i];
    try {
      const { memory, ...report } = await window.startSeat({
        ...input, seat, ride: { ...input.ride, ...profile }, memory: { rides: 0, kept: fixture },
      });
      return { id: s.id, ...report, actions: s.actions, missed: s.missed, disconnects: s.disconnects, returns: s.returns };
    } catch (error) {
      throw Error(s.id + ': ' + error.message);
    }
  }));
  return { riders: reports };
}
