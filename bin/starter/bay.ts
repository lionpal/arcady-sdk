import { API_VERSION, connect, records, simulate } from '@arcady/sdk';

// Create a second game with the "ferry" template and link both to one namespace.
const ferry = false;
const canvas = document.querySelector<HTMLCanvasElement>('#c')!;
const ctx = canvas.getContext('2d')!;
const world = await connect({
  canvas,
  manifest: {
    apiVersion: API_VERSION, id: 'bay', version: '1.0.0', title: ferry ? 'Star Ferry' : 'Lantern Bay',
    caption: 'Bring a lost light home.', ageRating: 'everyone', machines: ['bike'],
    tiers: { basic: true, lite: true, full: true }, minutes: [2, 2],
    needs: [], motion: 'calm', character: 'own', badges: [],
  },
});

const store = records(world.memory);
const key = 'bay.companion';
const prior = store.load(key);
const pet = prior.value as { version?: number; name?: string; shore?: string } | undefined;
// An older build can still play with a newer save. Only write shapes we know.
const writable = !pet || pet.version === 1 || pet.version === 2;
const returning = !!pet;
const name = pet?.name ?? 'Pip';
let shore = pet?.shore === 'cove' ? 'cove' : 'pier';
let rescued = returning;
const saved = world.saved as { seconds?: number; push?: boolean } | null;
let seconds = Math.min(119, Math.max(0, Number(saved?.seconds) || 0));
let push = saved?.push === true;
let nextSave = Math.floor(seconds) + 1;

function remember() {
  if (!writable || ferry) return;
  store.commit([{ key, revision: prior.revision, value: { version: 2, name, shore } }]);
}
if (pet?.version === 1) remember();

const stop = simulate(world, (effort, dt) => {
  if (!effort || seconds >= 120) return;
  seconds += dt;
  if (!ferry && !rescued) {
    if (effort >= 0.9) push = true;
    if (seconds >= 8) {
      shore = push ? 'cove' : 'pier';
      rescued = true;
      remember();
    }
  }
  if (seconds >= nextSave) {
    world.save({ seconds, push });
    nextSave++;
  }
  if (seconds >= 120) world.finish({ score: 0, ranked: false, title: 'Home by starlight' });
});

function light(x: number, y: number, radius: number, color: string) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
}

let lastFrame = 0;
function draw(now: number) {
  world.frame(lastFrame ? (now - lastFrame) / 1000 : 0);
  lastFrame = now;
  const w = innerWidth, h = innerHeight;
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const u = Math.min(w, h);
  const sky = ctx.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, '#121333');
  sky.addColorStop(0.57, shore === 'pier' ? '#fd9577' : '#69d3cb');
  sky.addColorStop(0.58, '#225486');
  sky.addColorStop(1, '#0c1434');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);
  for (let i = 1; i <= 65; i++) {
    light((i * 0.618 % 1) * w, (i * i * 0.017 % 0.43) * h, 1, '#fff5cf');
    ctx.fillStyle = '#a6ede22b';
    ctx.fillRect(((i * 0.619 + seconds / 26) % 1) * w, (0.6 + (i * 0.037 % 0.4)) * h, u * 0.08, 2);
  }
  light(w * 0.72, h * 0.45, u * 0.09, '#fff0bc');
  const x = w * (rescued ? 0.48 : 0.8 - seconds * 0.04);
  const y = h * 0.54 + Math.sin(seconds * 3) * u * 0.016;
  ctx.shadowColor = '#ffcb6c';
  ctx.shadowBlur = 22;
  light(x, y, u * 0.055, '#ffdd78');
  ctx.shadowBlur = 0;
  for (const side of [-1, 1]) light(x + side * u * 0.021, y, u * 0.006, '#242440');
  if (rescued) {
    for (let i = 0; i < 7; i++) {
      const t = ((seconds * 0.3 + i / 7) % 1);
      light(w * (0.5 + (shore === 'pier' ? 1 : -1) * t * 0.42), h * (0.7 - t * 0.12), 4, '#ffe695');
    }
  }
  ctx.font = '600 ' + Math.round(u * 0.038) + 'px system-ui';
  ctx.fillStyle = 'white';
  ctx.textAlign = 'center';
  ctx.fillText(rescued ? name + ' lights the ' + shore : ferry ? 'Follow the moon' : 'Pedal to bring Pip home', w / 2, h * 0.31);
  world.progress(Math.min(1, seconds / 120));
  world.afterRender();
  if (seconds < 120) frame = requestAnimationFrame(draw);
}

let frame = requestAnimationFrame(draw);
world.onTeardown(() => { stop(); cancelAnimationFrame(frame); });
world.ready();
world.hud({ score: returning ? 1 : 0 });
