#!/usr/bin/env node
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const id = process.argv[2];
if (!id || !/^[a-z][a-z0-9-]{0,47}$/.test(id)) {
  console.error('Usage: arcady-create morning-ride');
  process.exit(1);
}
const read = path => readFile(new URL(path, import.meta.url), 'utf8');
const { version, devDependencies } = JSON.parse(await read('../package.json'));
const pkg = {
  name: id, private: true, type: 'module',
  scripts: {
    build: 'tsc --noEmit && esbuild main.ts --bundle --format=esm --outfile=dist/world.js && arcady-pack dist',
    test: 'npm run build && arcady-test --seconds 6 --rider stop',
    'test:finish': 'npm run build && arcady-test --seconds 130 --require-finish',
    watch: 'arcady-test --seconds 5 --watch --at 3',
  },
  dependencies: { '@arcady/sdk': '^' + version },
  devDependencies: { esbuild: devDependencies.esbuild, typescript: devDependencies.typescript },
};
const config = { compilerOptions: {
  strict: true, target: 'ES2022', module: 'ESNext', moduleResolution: 'Bundler', skipLibCheck: true,
}, include: ['main.ts'] };
const json = value => JSON.stringify(value, null, 2) + '\n';
const files = {
  'main.ts': (await read('starter/main.ts')).replace("id: 'sunrise'", "id: '" + id + "'"),
  'package.json': json(pkg),
  'tsconfig.json': json(config),
  '.gitignore': 'node_modules/\ndist/\nworld.zip\narcady-ride-*/\n',
  'AGENTS.md': `The rider controls Sunrise by pedaling. Keep it playable with both hands on the bars.
Edit main.ts. Put bundled art under dist/ and load it with world.assets.
Run npm test after edits. Run npm run test:finish for the full two-minute ride.
Inspect the PNGs from npm run watch as you rebuild with npm run build in another terminal.
Keep upload tokens out of this project. Ask the rider before uploading a build.
`,
};
await mkdir(id);
for (const [file, data] of Object.entries(files)) await writeFile(join(id, file), data, { flag: 'wx' });
console.log('Created ' + id + '. Run cd ' + id + ', then npm install and npm test.');
