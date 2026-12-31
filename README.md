# @arcady/sdk

Build a game you control by pedaling. In [Slingshot](https://github.com/lionpal/slingshot), you can tuck your ship into a cargo tug's wake. Pedal too gently and the tug pulls away. Push too hard and you fly past it. The trick is to stay in the beam.

Arcady reads the bike, works out what 85% effort means for this rider and draws the workout controls over your canvas. You decide what happens at 85%.

[Developer guide](https://arcady.app/develop) | [Source on GitHub](https://github.com/lionpal/arcady-sdk) | [npm](https://www.npmjs.com/package/@arcady/sdk) | [My Worlds](https://arcady.app/my-worlds)

~~~sh
npm install @arcady/sdk
~~~

## Test a ride from the terminal

Start with Sunrise, a two-minute ride where pedaling lifts the sun over the hills. Use Node 22 or newer and Chrome, Edge or Playwright Chromium. You can do this offline once the packages and browser are installed.

~~~sh
npx --package @arcady/sdk arcady-create morning-ride
cd morning-ride
npm install
npm test
npm run test:finish
~~~

Run `npm run play` to open the local player. Move the effort slider, pause, or watch the test rider's save change. Edit `main.ts` and run `npm run build` in another terminal. The game reloads at its last checkpoint. **Ride again** starts at the beginning with earned progress. **Reset test rider** clears both. The window never signs in and closing it discards the rider.

For screenshots on every rebuild, keep `npm run watch` open while you run `npm run build` in a second terminal. Each rebuilt ZIP starts a fresh ride and writes a screenshot. The watcher finishes the current test before starting the newest build.

For an existing game, run these from the folder containing `world.zip`. You can also pass a bundled JavaScript file in its place.

~~~sh
npx arcady-test world.zip --rider stop --seconds 8 --at 1,4,7
npx arcady-test world.zip --layout tablet --rider intervals --seconds 20 --at 3,10
npx arcady-test world.zip --seconds 900 --require-finish
~~~

For a repeatable test, save this as `ride.json`. Times are seconds. Effort is a fraction of the rider's calibrated reference.

~~~json
[
  { "at": 0, "effort": 0.5 },
  { "at": 3, "effort": 1.1 },
  { "at": 5, "effort": 0.5, "paused": true },
  { "at": 7, "effort": 0.5 },
  { "at": 9, "effort": 0, "disconnected": true },
  { "at": 11, "effort": 0.6 }
]
~~~

~~~sh
npx arcady-test world.zip --seconds 15 --trace ride.json --fps 10
npx arcady-test world.zip --seconds 15 --trace ride.json --fps 60
~~~

Compare the score, checkpoints and finish count. Both runs deliver the same 20 Hz readings. Zero effort sends a stopped sample. Disconnecting withholds samples. The frame setting schedules animation callbacks between readings. It doesn't benchmark a GPU or change the game's wall clock.

Each run prints one JSON line with elapsed seconds, distinct assets requested, the last progress fraction, memory write count, finish status, score and PNG paths. Times start at `world.ready()` and run in real time. A short preview can pass without finishing. Add `--require-finish` to fail if the game never calls `world.finish()`. A crash or missing asset fails either way.

| Rider | What the game receives |
| --- | --- |
| `steady` (default) | 75% effort |
| `beginner` | 45% effort |
| `intervals` | Four seconds at 115%, then eight at 55%, repeated |
| `idle` | Zero effort throughout |
| `stop` | Steady with zero effort from seconds two to five in each 12-second cycle |
| `dropout` | Same timing as stop, with sensor messages withheld during the gap |

Ask for up to six captures before the time limit. The browser captures the game at or just after each requested time while the ride is running. Check that the action reads on both phone and tablet. The local player uses synthetic bike data, a fresh session and the basic graphics tier. Use the app to check its HUD, actual sensors and saved progress across rides.

## Test a group ride

Put two to five riders in `party.json`. Here, the first rider holds a steady pace. The second pushes, drops out at four seconds and comes back at an easier pace.

~~~json
[
  { "rider": "steady", "ftp": 120 },
  { "ftp": 300, "trace": [
    { "at": 0, "effort": 1.1 },
    { "at": 4, "effort": 0, "disconnected": true },
    { "at": 7, "effort": 0.5 }
  ] }
]
~~~

~~~sh
npx arcady-test world.zip --party party.json --seconds 10
~~~

Effort is relative to each rider’s FTP. At 75%, a rider with a 120 W FTP produces 90 W. A rider with a 300 W FTP produces 225 W.

Each rider runs a copy of your game with a separate save. The JSON report lists riders in file order, starting at `r1`. Add `--require-finish` to check that everyone finishes. From Node, import `simulateParty` from `@arcady/sdk/testing` and pass the build and `{ riders, seconds: 10 }`.

Try switching the traces. Who gets a chance to recover? Can one rider carry on when everyone else drops out? Check `mate.here` before counting effort. For a one-time reward, give `world.party.act` a shared key and award it on `partyActed`. If two riders claim it on the same tick, the first seat wins and the other gets `partyMissed`.

This runs locally. My Worlds still opens solo, so keep a path through the game when `world.party` is null.

### What if the connection drops?

Give either rider a `network` schedule. This one delays incoming room snapshots by 600 ms, clears the delay, then loses the room for seven seconds. The bike keeps sending readings. Run for at least 12 seconds to see the return.

~~~json
[
  { "rider": "steady" },
  {
    "rider": "intervals",
    "network": [
      { "at": 1, "latencyMs": 600 },
      { "at": 2 },
      { "at": 3, "offline": true },
      { "at": 10 }
    ]
  }
]
~~~

Each entry replaces the previous network settings. The simulator rounds latency up to the next 50 ms tick. Old snapshots can arrive after newer ones. `lateSnapshots` counts them. `offlineTicks` counts ticks without a connection. To interrupt sensor readings instead, set `disconnected` in the effort trace.

Call `world.frame(dt)` with elapsed seconds. The SDK stops carrying a teammate’s last effort and motion after four seconds and sets `mate.here` to false after six. Keep the route playable alone. Check `mate.here && mate.moving && !mate.done` before crediting help.

Use `party.share` for the latest state, like which lamp is lit. Use `party.act` for an event, like rescuing a boat. On reconnect, the simulator delivers missed actions in order before it resolves queued claims. The report counts them under `replayed`. A test fails if a rider accumulates more than 64 pending or 256 missed actions. The delay setting affects snapshots only. Test actual network timing separately.

## Check a returning rider

Star Trail adds a star every three seconds of pedaling. End a ride early and the stars you earned should still be there tomorrow.

~~~sh
npx --package @arcady/sdk arcady-create evening-ride stars
cd evening-ride
npm install
npm run test:memory
~~~

Compare the first ride’s four-second PNG with the next ride’s one-second PNG. Both should show one star. At four seconds on the second ride you should see two.

For your own build, run `npx arcady-test world.zip --seconds 5 --revisit --at 1,4`. Each visit gets five seconds. The second browser starts with the last valid `memory.keep()` snapshot and the count of completed rides. The JSON lists both visits. `restored` tells you the second browser received a snapshot. Check a visible change or assert the expected score to prove your game used it.

In Node, import `simulateRevisit` from `@arcady/sdk/testing` and pass it a bundled JS Blob or the result of `prepareUpload(zip)` from `@arcady/sdk/archive`. The two reports include PNG bytes in `images`. Each test starts fresh. Use a signed-in ride to check actual account sync.

## Keep a campaign and take a side trip

Use `world.save(state)` to bookmark the current build. Read `world.saved` before drawing the first frame. Hosts with checkpoint support also give you `world.session.resume` with elapsed seconds, progress and score. A completed ride clears the checkpoint. In My Worlds checkpoints expire after seven days, and a rider keeps at most 32 across builds. Always handle a fresh start, including on older hosts.

For a game with several activities, choose `records` as your save format from the start. It uses the same 4,000-character budget as `world.memory.keep`, including metadata. Migrate any existing save first. Mixing both formats can replace the entire document.

~~~ts
import { activity, records } from '@arcady/sdk';

const journal = records(world.memory);
const fishing = activity(world.memory, 'lake', 7);
const coins = journal.load('coins');

// Save the trip separately from the campaign.
fishing.checkpoint({ dock: 2 });

// At the end of the trip, clear the bookmark and pay the rider together.
const accepted = fishing.complete([{
  key: 'coins',
  revision: coins.revision,
  value: Number(coins.value ?? 0) + 5,
}]);
if (accepted) world.finish({ score: 0, ranked: false });
~~~

Load `fishing.saved` on return. An activity expires seven days after its last write by default. For ordinary records add `days` (1–30) to make a value temporary, or omit it for durable progress. Expired values disappear on read and are pruned on the next commit. Write `undefined` to remove a record. Keep up to 32 keys, with up to 16 changes per commit.

`journal.commit(changes)` checks the revisions of all the local records you touched. A false result means another action already changed one. Re-read before deciding what to do. A true result stages one snapshot. The host checks its revision against the account separately. Two devices cannot automatically merge changes. Keep reward IDs in durable data and check them before paying for a repeated event.

## Tie a mechanic to pedaling

~~~ts
import { charge, simulate, timeline } from '@arcady/sdk';

const gate = charge(0.75, 8, 1);
const scene = timeline([[1, ringBell], [3, raiseGate]]);
const stop = simulate(world, (effort, dt) => {
  if (gate.step(effort, dt)) openLock();
});
~~~

Pedal at 75% effort for eight seconds. A miss of up to one second holds the charge. A longer miss resets it. `simulate` processes timestamped readings in 20 ms steps and caps the last reading at 250 ms across a gap. Call `stop()` to unsubscribe early. Start it again on replay.

Call `scene.advance(elapsedSeconds)` from your game clock. Save `scene.cursor` with that clock and pass the cursor as the second argument to `timeline` on resume. Keep cue ordering stable. Award progress separately from visual effects so replaying an animation cannot pay twice.

## Stream a branching route

~~~ts
import { regions } from '@arcady/sdk';

const map = regions({
  limit: 3,
  load: (id, signal) => world.assets.bytes(id + '.glb', signal),
  release: id => removeScene(id),
  error: id => showFallback(id),
});
map.update(['harbor', 'forest', 'pass']);
world.onTeardown(map.clear);
~~~

Put the rider’s location first and the likely exits next. Call `map.update` at each fork. Read `map.get('forest')` when drawing, handle missing data and call `map.retry('forest')` to retry a failure. Dispose of textures and meshes in your release callback.

## Reproduce an interruption or a missing file

~~~sh
npx arcady-test world.zip --seconds 10 --revisit
npx arcady-test world.zip --seconds 10 --from previous.zip
npx arcady-test world.zip --fail-asset forest.glb
~~~

A revisit restores the latest checkpoint if the first visit ended early. Check `resumed` in the second report. With `--from`, the first visit uses the old build and the second receives only durable memory. Use a disposable fixture for migration tests. A failed asset reaches the game's normal error handler.

## Take a companion into another game

~~~sh
npx --package @arcady/sdk arcady-create lantern-bay bay
npx --package @arcady/sdk arcady-create star-ferry ferry
~~~

Run `npm install` and `npm run build` in each folder. From the parent folder, run both games with one disposable rider.

~~~sh
npx --package @arcady/sdk arcady-test star-ferry/world.zip --from lantern-bay/world.zip --seconds 10 --at 2,9
~~~

Pedal gently for eight seconds to bring Pip home to the pier. A push to 90% on the way takes Pip to the cove instead. In Star Ferry the lights point toward the shore you picked. In the dashboard, upload both games and link them to the same namespace. Each game keeps its own interrupted ride.

To try an older save, put this in `kit.json` and run `npx arcady-test world.zip --play --fixture kit.json` inside Lantern Bay.

~~~json
{
  "arcadyRecords": 1,
  "next": 2,
  "entries": {
    "bay.companion": { "revision": 1, "value": { "version": 1, "name": "Kit" } }
  }
}
~~~

Watch Kit acquire a shore when the game opens. Change the version to 3 and try again. This build leaves the newer record alone.

### Did the save reach the account?

~~~js
world.on('saveStatus', ({ status }) => {
  if (status === 'saved') showHint('Saved')
  if (status === 'conflict') showHint('Reopen to load your latest ride')
})
~~~

The event describes the whole write queue. `pending` means a write is waiting, `saved` means the server confirmed the last queued change. `full` means the account is out of storage and `failed` means delivery is uncertain. The simulator reports `local`. Read `world.memory.status` for the latest signal. It stays undefined until a host sends one. Never award a second copy of a reward on retry.

## Run Slingshot in the web simulator

You can do this on a laptop without a bike. The simulator is built into [My Worlds](https://arcady.app/my-worlds). There's no local server to start. 250 MB free for everyone.

1. [Download Slingshot](https://arcady.app/world-guide/slingshot.zip) and leave it zipped.
2. Sign in to the [developer dashboard](https://arcady.app/develop/dashboard) as the account owner. Turn on **Show My Worlds on Home**.
3. Upload the ZIP with game ID `slingshot` and version `1.0.0`. If you already have that version, use it or pick a new version number.
4. Open [My Worlds](https://arcady.app/my-worlds) in your browser and click **Ride** beside the version you uploaded. Drag the effort slider up to start moving. Drop it to zero to coast.
5. At the shipyard, pick **Cargo Tug Draft**. Move the slider into the highlighted band, then above it. Watch the hold meter as you cross the upper edge. On your next ride, leave the choice alone to see the default.

If you see a blank page after opening `world.js` directly, the game is waiting for Arcady to connect. Use **Ride**. If the game stays on the loading screen there too, check that you call `world.ready()` before waiting for the first pedal stroke.

[See the simulator controls and upload screens](https://arcady.app/develop).

## Change a rule in Slingshot

Use Node.js 22 or newer.

~~~sh
git clone https://github.com/lionpal/slingshot.git
cd slingshot
npm ci
npm run check
~~~

This runs the tests and builds `world.zip` with the game, models and sound. In [rendezvous.ts](https://github.com/lionpal/slingshot/blob/main/src/gameplay/rendezvous.ts), raise the tug reward from 180 to 250. Update the expected points in [the ride test](https://github.com/lionpal/slingshot/blob/main/tests/ride.test.mjs), run `npm run check` again and upload `world.zip` as `slingshot` version `1.0.1`. Both versions stay playable.

## Build a two-minute game

In **Sunrise**, each second of pedaling lifts the sun. Effort controls how brightly it glows. Coasting leaves it hanging in place. After two minutes of moving, the rider earns 100 points. You can change the glow without changing how long a ride takes.

In an empty directory, run these commands.

~~~sh
npm init -y
npm install @arcady/sdk
npm install --save-dev esbuild
~~~

Save this as `main.ts`. Arcady supplies the canvas with ID `c`.

~~~ts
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

  ctx.fillStyle = '#191937';
  ctx.fillRect(0, 0, width, height);
  ctx.save();
  ctx.fillStyle = '#ffcb68';
  ctx.shadowColor = '#ff8b45';
  ctx.shadowBlur = world.body.moving ? 60 * world.body.effort : 0;
  ctx.beginPath();
  const radius = Math.min(width, height) * 0.08;
  ctx.arc(width / 2, height * (0.8 - 0.5 * progress), radius, 0, 2 * Math.PI);
  ctx.fill();
  ctx.restore();
}

let last = performance.now();
let frameId: number;

function tick(now: number) {
  const dt = (now - last) / 1000;
  last = now;
  world.frame(dt);

  const progress = Math.min(1, world.stats.movingSeconds / 120);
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
~~~

Bundle it as a browser module and pack it.

~~~sh
npx esbuild main.ts --bundle --format=esm --outfile=dist/world.js
npx arcady-pack dist
~~~

Upload `world.zip` as `sunrise` version `1.0.0` and open it in the simulator. Try 30 seconds of pedaling, 10 seconds of coasting and another 90 seconds of pedaling. The sun should reach the top after 130 seconds on your watch. Pause halfway through and check that it stays put.

## How a round works

Arcady loads your module, then your game calls `connect`. Your game draws the first picture and sends `ready`. From then on, bike readings and animation frames arrive independently. The slider takes the bike's place in the browser.

![Arcady and the game exchange a manifest, readings and a result.](./diagrams/round.png)

<details>
<summary>Mermaid source</summary>

```mermaid
sequenceDiagram
    participant P as Arcady player
    participant S as SDK
    participant G as Your game
    G->>S: connect with canvas and manifest
    S->>P: Hello
    P-->>S: Rider, session, capabilities and memory
    S-->>G: Connected world
    G->>G: Draw first frame
    G->>S: afterRender and ready
    S->>P: Ready for the rider
    par Whenever effort changes
        P->>S: Timestamped sample
        S-->>G: reading event
    and Every animation frame
        G->>S: frame with elapsed seconds
        G->>G: Read body and stats, update and draw
        G->>S: afterRender
    end
    G->>S: finish with score
    S->>P: Result
```

</details>

## What to read each frame

Call `world.frame(dt)` with elapsed **seconds** before reading the bike. Call `world.afterRender()` after drawing and `world.ready()` after the first picture of each round. The SDK clock stops during a pause. If you move anything on your own clock, check `world.paused` too.

| Value | Use it for |
| --- | --- |
| `world.body.effort` | Brightness, thrust or another immediate response. 0.85 means 85% of this rider's reference effort. |
| `world.body.moving` | Checking that the rider is still pedaling. Smoothed effort can linger after they stop. |
| `world.stats.effortSeconds` | Charging a boost. Ten seconds at 50% adds five. |
| `world.stats.movingSeconds` | A timer that waits for the rider. |
| `world.stats.elapsedSeconds` | A timer that keeps running when the rider coasts. |
| `world.stats.distanceMeters` | Distance covered while moving, when the host supplies speed. |

## What makes a choice matter?

In this smaller version of Slingshot's shipyard, the rider can bank 100 points or risk them for 180. The cargo tug has an upper limit, so a rider who's already pushing hard may need to ease off. That's a different move from a sprint to the finish.

![The rings award 100 points. Drafting earns 180 if the rider holds the band for ten seconds.](./diagrams/choice.png)

<details>
<summary>Mermaid source</summary>

```mermaid
flowchart TD
    A[Open the shipyard choice] --> B{Which route?}
    B -->|Beacon Rings or no tap| C[Bank 100 points]
    B -->|Cargo Tug Draft| D[Show a 3 second countdown]
    D --> E[Track 20 seconds in the beam]
    E --> F{At least 10 seconds in range?}
    F -->|Yes| G[Bank 180 points]
    F -->|No| H[No bonus]
    C --> I[Rejoin the course]
    G --> I
    H --> I
```

</details>

The card tells the rider what to expect. `world.sprint` starts the actual effort check. Here, `need: 0.5` means half of the 20-second window in the 83 to 97% band. For a push of at least 85%, set `effort: 0.85` and leave out `max`. Slingshot also [scales the band](https://github.com/lionpal/slingshot/blob/main/src/gameplay/rendezvous.ts) with the selected difficulty.

~~~ts
import type { ArcadyWorld } from '@arcady/sdk';

async function departure(world: ArcadyWorld) {
  const choice = await world.choose({
    id: 'shipyard',
    default: 'rings',
    options: [
      { key: 'rings', name: 'Beacon Rings', detail: 'Glide through for 100 style.' },
      {
        key: 'tug',
        name: 'Cargo Tug Draft',
        detail: 'Hold steady for 180 style.',
        effort: { min: 0.83, max: 0.97, seconds: 20 },
      },
    ],
  });
  if (choice === null) return null;
  if (choice === 'rings') return 100;
  const won = await world.sprint({
    effort: 0.83,
    max: 0.97,
    seconds: 20,
    need: 0.5,
    label: 'Stay in the beam',
  });
  if (won === null) return null;
  return won ? 180 : 0;
}
~~~

Keep drawing while the rider decides. Add the returned points once.

- Offer two or three options with unique lowercase keys. Riders have eight seconds to change the selection. If they keep their hands on the bars, the default wins.
- The effort on the card is a preview. Calling `sprint` starts the challenge. Its defaults are a three-second lead-in and 80% of the interval on target. Set `max` for an effort band, `intro` for the lead-in and `need` for the required share.
- `await world.ride({ meters: 300 })` waits for another 300 meters. It needs speed data. It returns the stats for that leg and leaves the game running.
- All three calls return `null` if the round ends, restarts or gets torn down while you wait. A missed sprint returns `false`, so check for `null` explicitly.

For a choice that survives closing the game, use `world.choices.createRideChoice(id, options, { defaultIndex: 0 })`. Call `open()` once and `step(dt, world.paused)` each frame until it returns an index. Save `choice.save()` in `world.save(...)` and pass the saved value to `choice.reset(saved)` on resume. Use `world.holds.start` for challenges that need checkpoints or custom feedback.

## Score a ride between frames

A phone drawing 15 frames per second and a tablet drawing 60 can receive exactly the same bike samples. If you award one point per frame above 85%, the tablet can earn four times as much. Even multiplying by `dt` can miss a short surge between frames.

![Animation uses smoothed effort. Scoring uses elapsed time between samples.](./diagrams/scoring.png)

<details>
<summary>Mermaid source</summary>

```mermaid
flowchart LR
    A[Bike or slider] --> B[Timestamped readings]
    B --> C[Latest target]
    C --> D[Smoothed effort on each frame]
    D --> E[Engine glow]
    B --> F[Time between consecutive readings]
    F --> G[Seconds above target]
    G --> H[Bonus points]
```

</details>

This timer credits each interval to the previous sample. If the rider drops below target at 1,250 ms after crossing it at 1,000 ms, they earn 0.25 seconds. A gap longer than a second is treated as a disconnected sensor in this example. Choose a cutoff that fits your input rate.

~~~ts
let previous: { at: number; onTarget: boolean } | undefined;
let heldSeconds = 0;

world.on('reading', ({ body, hostTs }) => {
  if (previous?.onTarget) {
    const gap = hostTs - previous.at;
    if (gap > 0 && gap <= 1000) heldSeconds += gap / 1000;
  }
  previous = {
    at: hostTs,
    onTarget: body.moving && body.effort >= 0.85,
  };
});

world.on('paused', () => { previous = undefined; });
world.on('again', () => {
  previous = undefined;
  heldSeconds = 0;
});
~~~

Save `heldSeconds` and any custom filter state in a checkpoint with `world.save(...)`. On resume, restore the total and start with a fresh timestamp. Time spent away from the game should earn zero points.

## Finish at the line

Call `world.finish({ score, closingSeconds: 40 })` when the result is known. The host gets it immediately. A closing scene can run for up to 45 seconds before the results card appears. The rider can still leave.

## Memory across rides

Arcady loads the current rider's save before `connect()` returns. In Poko Tamer, you could keep the names of the creatures a rider has befriended.

```js
const { memory } = world;
const pokos = new Set(memory.kept?.pokos ?? []);

function befriend(name) {
  pokos.add(name);
  memory.keep({ pokos: [...pokos] });
}
```

`memory.kept` starts at `null`. Each call to `keep` updates it locally and queues a replacement save. Keep the whole save within 4,000 characters of JSON. Save after a milestone, while the game is still running. Read `memory.rides` for the number of completed rides.

Arcady picks the save from the signed-in rider, creator and world ID. Versions share it, so handle older saves when you change the format. Use a different world ID for a fresh start.

To share progress between games, register a namespace in **Shared saves** on your [dashboard](https://arcady.app/develop/dashboard). Link each build that should read and write it. Both games use the same `memory` API and share the ride count too. The namespace starts empty. Switching back to **World save** restores the original progress. Other creators can use the same name without gaining access.

## Mark a film moment

Call this once when something worth replaying happens.

```ts
world.moment({
  kind: 'near-miss',
  label: 'Under the main gun',
  score: 6,
  before: 4,
  after: 3,
});
```

Here the interesting part starts four seconds before the ship clears the gun. The score ranks the shot against other moments in this ride. It adds nothing to the rider's points. You can request up to nine seconds before and six after. On the web, pause to save the last ten seconds or save the highest-scoring moment at the finish. The browser records the game canvas without sound.

## Courses and ghosts

A fixed course can declare `race: { meters: 10000 }, edition: 1` in the manifest. Supported lengths are 2, 5, 10 and 20 km. Use `world.race?.distanceMeters` for position and `speedMps` for speed. When the host signals `distanceReached`, tally the score and call `world.finish(...)`.

Look for `kind === 'last'` in `world.race?.ghosts`. It's the previous ride, which may be slower than the rider's best. A first ride has no ghost. Bump the edition if you change the course or physics enough to make the comparison unfair.

For a branching route, keep track of the path yourself. A distance alone can't tell you which fork someone took.

## Events and tests

`world.on('started', handler)` fires when pedaling starts. Other events include `stopped`, `surge` (a sudden rise in effort), `paused`, `resumed` and `completed`. The return value unsubscribes the handler. Set `restarts: true` to handle `again` in the same scene. Release resources with `world.onTeardown`.

For tests without a bike, pair `createMemoryTransportPair()` with `createWebWorldHost()`. The host controller is available from `@arcady/sdk/host` and message schemas from `@arcady/sdk/protocol`.

## Load files as you ride

Put world.js at the top of dist/ and keep your assets beside it or in subfolders. Run `npx arcady-pack dist` with Node 22 or later, or ZIP that folder yourself. Upload world.zip in Developer Mode. A single world.js still works for a game without assets.

```ts
const url = await world.assets.url("models/slingshot/dart.glb");
try { await loader.loadAsync(url); } finally { URL.revokeObjectURL(url); }
const map = await world.assets.bytes("models/slingshot/comet.glb");
const intro = world.assets.stream("models/slingshot/cruiser.glb", { start: 0, end: 65536 });
```

Each path is relative to world.js and case-sensitive. No leading slash or dot segments. The host reads only the requested file from your active version. A URL waits for that file and stays local to the player. Use stream for backpressure, a byte range (end exclusive) or cancellation with an AbortSignal. Keep the render loop going while loading. Use small self-contained models, load the next scene before you reach it and release old URLs and GPU resources.

## Check a build before you upload

Run `npx arcady-check world.zip` or `npx arcady-check world.js`. You don't need a token or a bike. The upload command runs the same check before it reserves a version, so you can fix an error and try the same version again.

The check opens a fresh, sandboxed browser with a phone-sized canvas and an empty save. It uses Chrome, Edge or Playwright Chromium. On a machine without a browser, run `npx playwright-core install chromium` first. In CI use a non-root account with the Chromium sandbox available.

1. Bundle your dependencies into `world.js`. Include models and sound in the ZIP with the exact paths you pass to `world.assets`.
2. Call `await connect({ manifest, canvas })` at startup. Use API version 1 and include bike support. The Sunrise example above has a complete manifest.
3. Draw the first scene and call `world.ready()` before waiting for the rider to pedal. The check allows 45 seconds for startup.
4. The test rider pedals at 60% effort, then 110%. The SDK must still answer the host after those readings.

The check exits with a nonzero status on failure. If it passes, try a full ride in the simulator. Watch the game react to effort, pause and resume it, and check the finish screen. Only a ride can tell you whether the game looks right, loads later scenes and scores the way you intended.

For CI set ARCADY_TOKEN as a secret on the upload step only, then run `npx arcady-upload my-game 1.0.0 world.zip`. If the connection drops, rerun the command with the same file and version to resume. A completed version is immutable. The ZIP and unpacked version including its file table must each fit in 250 MB on Free or 1 GB on Pass. To reuse space, select a version to replace in the dashboard. The old version stays playable until the upload succeeds. Keep world.js within 32 MB in a ZIP and use up to 4096 assets. See the [world guide](https://arcady.app/develop).

## Work on the SDK

Use Node.js 22.13 or newer. From the root of this repository, run

~~~sh
npm ci
npm run typecheck
npm test
npm run build
~~~

Start with [world.ts](src/world.ts) to see what a game receives from Arcady. [protocol.ts](src/protocol.ts) defines the messages that cross the bridge. The [SDK tests](src/sdk.test.ts) pair a world with an in-memory host so you can exercise a ride without a bike. The [archive tests](src/archive.test.ts) cover packing and reading game files.

[MIT license](LICENSE)
