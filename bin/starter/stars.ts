import { API_VERSION, connect } from '@arcady/sdk';

const canvas = document.querySelector<HTMLCanvasElement>('#c')!;
const ctx = canvas.getContext('2d')!;
const world = await connect({
  canvas,
  manifest: {
    apiVersion: API_VERSION,
    id: 'stars',
    version: '1.0.0',
    title: 'Star Trail',
    caption: 'Light a trail across the night sky.',
    ageRating: 'everyone',
    tiers: { basic: true, lite: true, full: true },
    minutes: [2, 2],
    machines: ['bike'],
    needs: [],
    motion: 'calm',
    character: 'own',
    badges: [],
  },
});

const saved = world.memory.kept;
const start = saved && typeof saved === 'object' && 'stars' in saved &&
  typeof saved.stars === 'number' && Number.isSafeInteger(saved.stars) && saved.stars >= 0
  ? saved.stars : 0;
let stars = start;

function draw(charge: number) {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const sky = ctx.createLinearGradient(0, 0, w, h);
  sky.addColorStop(0, '#090e29');
  sky.addColorStop(0.7, '#392361');
  sky.addColorStop(1, '#174663');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#b3b5ff';
  for (let i = 1; i <= 170; i++) {
    ctx.fillRect((i * 0.618 % 1) * w, (i * i * 0.137 % 1) * h, 1.5, 1.5);
  }

  const size = Math.min(w, h);
  const lit = stars % 20;
  ctx.beginPath();
  for (let i = 0; i <= lit; i++) {
    const x = w * (0.17 + 0.66 * i / 19);
    const y = h * (0.52 + 0.10 * Math.cos(i * 0.52));
    ctx.lineTo(x, y);
    ctx.fillStyle = i < lit ? '#ffdb89' : '#99f7ff';
    ctx.shadowBlur = 18;
    ctx.shadowColor = ctx.fillStyle;
    const r = size * (i < lit ? 0.009 : 0.01 + charge * 0.015);
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  ctx.strokeStyle = '#ffdb8988';
  ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.textAlign = 'center';
  ctx.fillStyle = '#fff5d7';
  ctx.font = 'bold ' + Math.round(size * 0.055) + 'px system-ui';
  ctx.fillText(stars + (stars === 1 ? ' star' : ' stars'), w / 2, h * 0.32);
}

let last = performance.now();
let frame: number;
function tick(now: number) {
  world.frame((now - last) / 1000);
  last = now;
  const seconds = Math.min(120, world.stats.movingSeconds);
  const earned = Math.floor(seconds / 3);
  if (start + earned > stars) {
    stars = start + earned;
    world.memory.keep({ stars });
  }
  draw(seconds / 3 - earned);
  world.progress(seconds / 120);
  world.afterRender();
  if (seconds >= 120) world.finish({ score: earned });
  else frame = requestAnimationFrame(tick);
}

draw(0);
world.afterRender();
world.ready();
frame = requestAnimationFrame(tick);
world.onTeardown(() => cancelAnimationFrame(frame));
