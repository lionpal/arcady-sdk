import { API_VERSION, connect } from '@arcady/sdk';

const canvas = document.querySelector<HTMLCanvasElement>('#c')!;
const ctx = canvas.getContext('2d')!;
const world = await connect({
  canvas,
  manifest: {
    apiVersion: API_VERSION,
    id: 'sunrise',
    version: '1.0.0',
    title: 'Sunrise',
    caption: 'Pedal until the sun is up.',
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

function draw(progress: number) {
  const width = canvas.clientWidth || innerWidth;
  const height = canvas.clientHeight || innerHeight;
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;

  const sky = ctx.createLinearGradient(0, 0, 0, height);
  sky.addColorStop(0, '#191937');
  sky.addColorStop(1, 'hsl(18 90% ' + (25 + progress * 45) + '%)');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, width, height);
  // Fade the stars as the sky brightens.
  ctx.fillStyle = 'rgba(255,246,217,' + (1 - progress) * 0.8 + ')';
  for (let i = 1; i <= 90; i++) {
    const x = (i * 0.618034 % 1) * width;
    const y = (i * i * 0.131 % 1) * height * 0.55;
    const size = i % 5 === 0 ? 2 : 1;
    ctx.fillRect(x, y, size, size);
  }
  ctx.save();
  ctx.fillStyle = '#ffcb68';
  ctx.shadowColor = '#ff8b45';
  ctx.shadowBlur = world.body.moving ? 60 * world.body.effort : 0;
  ctx.beginPath();
  const radius = Math.min(width, height) * 0.08;
  ctx.arc(width / 2, height * (0.64 - 0.4 * progress), radius, 0, 2 * Math.PI);
  ctx.fill();
  ctx.restore();

  for (let layer = 0; layer < 3; layer++) {
    ctx.fillStyle = ['#563056', '#302343', '#14152b'][layer]!;
    ctx.beginPath();
    ctx.moveTo(0, height);
    for (let x = 0; x <= width; x += 1) {
      const u = x / width + layer;
      const ridge = Math.sin(9 * u) + 0.45 * Math.cos(23 * u);
      ctx.lineTo(x, height * (0.76 + layer * 0.08 + 0.055 * ridge));
    }
    ctx.lineTo(width, height);
    ctx.fill();
  }
}

let last = performance.now();
let frameId: number;

function tick(now: number) {
  const dt = (now - last) / 1000;
  last = now;
  world.frame(dt);

  const progress = Math.min(1, world.stats.movingSeconds / 120);
  world.progress(progress);
  draw(progress);
  world.afterRender();

  if (progress === 1) {
    world.finish({ score: 100 });
    return;
  }
  frameId = requestAnimationFrame(tick);
}

draw(0);
world.afterRender();
world.ready();
frameId = requestAnimationFrame(tick);
world.onTeardown(() => cancelAnimationFrame(frameId));
