/**
 * Shared WebAudio graph for third-party worlds:
 *   world sounds -> bed ─┐
 *   announcer    -> voice┴-> out -> destination
 * Handles browser autoplay wake-up and clean fade-out on `still` / teardown.
 */

export interface WorldAudio {
  readonly ctx: AudioContext;
  readonly bed: GainNode;
  readonly voice: GainNode;
  readonly out: GainNode;
  close(): Promise<void>;
}

let cached: WorldAudio | null = null;
let quieted = false;

export function quietAudio(on: boolean): void {
  quieted = on;
  if (!cached) return;
  const { out } = cached;
  const now = out.context.currentTime;
  out.gain.cancelScheduledValues(now);
  out.gain.setValueAtTime(out.gain.value, now);
  out.gain.linearRampToValueAtTime(on ? 0 : 1, now + (on ? 0.5 : 0.25));
}

export function worldAudio(): WorldAudio {
  if (cached) return cached;
  const Ctx =
    (typeof window !== 'undefined' &&
      (window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext)) ||
    null;
  if (!Ctx) {
    throw new Error('Web Audio API is unavailable in this environment');
  }
  const ctx = new Ctx();
  const wake = () => {
    if ((ctx.state as string) !== 'running' && ctx.state !== 'closed') {
      void ctx.resume().catch(() => {});
    }
  };
  const events = ['pointerdown', 'keydown', 'touchstart', 'pageshow', 'focus'] as const;
  for (const ev of events) window.addEventListener(ev, wake, { passive: true });
  const onVis = () => {
    if (document.visibilityState === 'visible') wake();
  };
  document.addEventListener('visibilitychange', onVis);

  const out = ctx.createGain();
  out.gain.value = quieted ? 0 : 1;
  out.connect(ctx.destination);

  const bed = ctx.createGain();
  const voice = ctx.createGain();
  bed.connect(out);
  voice.connect(out);

  const instance: WorldAudio = {
    ctx,
    bed,
    voice,
    out,
    async close() {
      for (const ev of events) window.removeEventListener(ev, wake);
      document.removeEventListener('visibilitychange', onVis);
      if (cached === instance) cached = null;
      if (ctx.state !== 'closed') {
        try {
          await ctx.close();
        } catch {
          /* ignore */
        }
      }
    },
  };
  cached = instance;
  return instance;
}
