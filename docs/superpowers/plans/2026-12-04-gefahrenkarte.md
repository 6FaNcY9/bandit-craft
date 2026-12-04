# Danger Map (Gefahrenkarte) and Readable Terrain Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One server-true picture of where mobs are (plugin sample → hub endpoint → one view), plus terrain shading (ambient occlusion + height tint) so slopes and holes read at a glance.

**Architecture:** The BotUi plugin samples living entities of entity-ticking overworld chunks once a second in budgeted slices and serves the last sample as JSON on `GET /world/mobs` (same HTTP server, token and style as `/world/sample`, `/world/stats`). The hub's world-model worker pulls it through on demand (1 s cache), filters by box and class, and reports coverage; `/api/world/mobs` is one more `/api/world/*` route. The view polls that route and draws three instanced meshes; the mesher bakes AO and a height ramp into the vertex colours it already writes.

**Tech Stack:** Java 25 against the pinned Paper jar (no build tool, `javac` in `botui/default.nix`), Node 22 (hub, `node:assert` tests), three.js (page), Nix flake checks.

**Spec:** `docs/superpowers/specs/2026-12-04-gefahrenkarte-design.md` (approved 2026-12-04). Read it with this plan.

All paths below are relative to the worktree `/home/vino/src/bandit-craft-gefahrenkarte` (branch `feat/gefahrenkarte`). `PLUGIN` = `hosts/bandit-lab/services/minecraft/botui`, `APP` = `hosts/bandit-lab/services/mcbots/app`.

## Global Constraints

- Tests: `nix build --no-link "git+file://$PWD?rev=$(git rev-parse HEAD)#checks.x86_64-linux.mcbots-tests"` (hub + view) and `...#checks.x86_64-linux.botui` (plugin; compiles with `-Werror` and runs the `*Check` classes). Both build the committed HEAD: commit first. **Never** the full `nix flake check` (OOM). One topic quickly: `node APP/test/<topic>.js`.
- Commit unsigned: `git commit --no-gpg-sign`. Never push, never deploy; the owner ships with `liefern`.
- Plugin work stays bounded per tick; no full entity scan in one tick. `WorldFeed.tick` and `FeedQueue` are not changed.
- Server mobs never enter `state()`, the WebSocket, `world.noteMob`/`world.hostilesNear` or remote workers. `MAX_MOBS`/`MOB_TTL_MS` in `world.js` stay as they are.
- A mob answer always carries its age; a sample older than 3 s is never shown as present. A box that is not fully covered answers `covered.total > covered.sampled`.
- Overworld only. Not sampled: players (the bots are players), armour stands, anything that is not a `LivingEntity`. No names, no custom names: type and position only.
- Terrain: shading baked into vertex colours in `mesher.js`; no new triangles, materials or draw calls. `LIGHT` face factors stay.
- Page text is German and reaches the DOM through `textContent` only; code and comments are English. Match the dense existing style; `shortcut:` comments for known limits.
- Nix files: `nix fmt -- <file>` after editing.

## Review Focus

1. **Plugin restarted, unreachable or frozen (sample older than 3 s):** the endpoint must answer "unknown" (502, or `covered.sampled: 0` with no mobs), never an empty list that looks covered. → Task 3 test.
2. **Box only partly inside entity-ticking chunks (far from every bot):** mobs of the covered part are listed, `covered.total > covered.sampled`, missing chunks named. → Task 3 test.
3. **More mobs than the cap (a mob farm with thousands of animals), and one entity seen twice in a sliced pass:** hostiles survive the cap, an id appears once. → Task 1 check.
4. **View while the tab is hidden, the chip is off, or the request fails:** no polling when hidden or off; after a failed or uncovered answer old markers are gone and the chip shows `?`, not the last count. → Task 4 test.
5. **Bright blocks high up (snow at y ≥ 140) with the +12 % tint:** a `Uint8Array` wraps above 255 and would turn white into dark; colours must clamp. → Task 5 test.

---

### Task 1: Plugin — class table and sample builder (pure Java)

**Files:**
- Create: `PLUGIN/MobClass.java`, `PLUGIN/MobSample.java`, `PLUGIN/MobSampleCheck.java`
- Modify: `PLUGIN/default.nix` (copy and compile the two classes with the others; compile and run the check exactly like `FeedQueueCheck`)

**Interfaces:**
- Consumes: nothing. These classes must not import `org.bukkit` (the checks run with `java -ea -cp classes:checks`, no Paper on the classpath).
- Produces:
  - `static String MobClass.of(String type, boolean enemy)` → `"hostile" | "neutral" | "passive"`, or `null` = not sampled. `type` is the lower-case entity key (`zombie`, the same names mineflayer uses in `world.js`).
  - `static boolean MobClass.danger(String type)`.
  - `record MobSample.Mob(int id, String type, String cls, boolean danger, double x, double y, double z)`.
  - `void MobSample.add(int id, String type, boolean enemy, double x, double y, double z)` (ignores a `null` class; a second `add` of the same id replaces the first; coordinates rounded to 0.1), `void MobSample.chunk(int cx, int cz)`, `List<Mob> MobSample.capped(double[] playersXZ, int max)`, `int MobSample.size()`, `int[] MobSample.chunks()` (flat `cx, cz, cx, cz…`).

Table (one place, in `MobClass`): `null` for `player`, `armor_stand`. Neutral: `enderman`, `spider`, `cave_spider` (these three `danger`), `piglin`, `zombified_piglin`, `wolf`, `bee`, `iron_golem`, `llama`, `trader_llama`, `polar_bear`, `panda`, `dolphin`, `goat`. Everything else: `enemy` → hostile, otherwise passive. The neutral list wins over `enemy` (enderman and spider are `Enemy` in Bukkit).

Cap order in `capped`: rank hostile 0, neutral with danger 1, neutral 2, passive 3; inside a rank the smallest squared x/z distance to the nearest player first (`playersXZ` flat `x, z…`; empty = rank only). Returns at most `max`.

- [ ] **Step 1: Write the failing check** `MobSampleCheck.java` (`main` with `assert`, same shape as `FeedQueueCheck`):

```java
assert "hostile".equals(MobClass.of("zombie", true)) && "hostile".equals(MobClass.of("slime", true)) && "hostile".equals(MobClass.of("phantom", true));
assert "neutral".equals(MobClass.of("enderman", true)) && MobClass.danger("enderman") && MobClass.danger("spider") && MobClass.danger("cave_spider");
assert "neutral".equals(MobClass.of("iron_golem", false)) && !MobClass.danger("wolf") && !MobClass.danger("zombie");
assert "passive".equals(MobClass.of("cow", false)) && "passive".equals(MobClass.of("villager", false)) && "passive".equals(MobClass.of("some_new_animal", false));
assert MobClass.of("player", false) == null && MobClass.of("armor_stand", false) == null;
MobSample s = new MobSample();
s.add(1, "cow", false, 0.04, 64, 0);          // near the player
s.add(2, "zombie", true, 100, 64.26, 100);    // far
s.add(3, "zombie", true, 5, 64, 5);           // near
s.add(4, "enderman", true, 50, 64, 50);
s.add(5, "armor_stand", false, 0, 64, 0);     // not sampled
s.add(3, "zombie", true, 6, 64, 6);           // seen again in a later slice: replaces
assert s.size() == 4;
List<MobSample.Mob> c = s.capped(new double[] {0, 0}, 3);
assert c.stream().map(MobSample.Mob::id).toList().equals(List.of(3, 2, 4)) : c;   // hostiles nearest first, then danger; the cow is cut
assert c.get(0).x() == 6.0 && c.get(1).y() == 64.3 && c.get(2).danger();
s.chunk(-3, 7); s.chunk(0, 0);
assert java.util.Arrays.equals(s.chunks(), new int[] {-3, 7, 0, 0});
```

- [ ] **Step 2: Wire it into `default.nix`** and run `git add -A PLUGIN && git commit --no-gpg-sign -m wip && nix build --no-link "git+file://$PWD?rev=$(git rev-parse HEAD)#checks.x86_64-linux.botui"`. Expected: FAIL, `MobClass` not found.
- [ ] **Step 3: Implement `MobClass` and `MobSample`** as specified above.
- [ ] **Step 4: Run the same build.** Expected: PASS (no `-Werror` lint findings).
- [ ] **Step 5: Commit** (amend the wip commit): `git commit --no-gpg-sign --amend -m "feat(botui): mob class table and sample builder"`.

### Task 2: Plugin — sliced sampler and `GET /world/mobs`

**Files:**
- Create: `PLUGIN/MobFeed.java`
- Modify: `PLUGIN/WorldFeed.java` (own a `MobFeed`: construct in the constructor, start/stop in `start()`/`stop()`; `handle`: `"/world/mobs"` joins the GET case and calls `mobs.handle(x)`; `stats`: four more fields), `PLUGIN/default.nix` (copy + compile `MobFeed.java`)

**Interfaces:**
- Consumes: Task 1's `MobClass`, `MobSample`; `BotUi.reply(HttpExchange, int, Object)`.
- Produces: `GET /world/mobs` (bearer token as every `/world/*` route) → 200
  `{"age_ms": 412, "mobs": [[id, "zombie", "hostile", 0, x, y, z], …], "chunks": [cx, cz, cx, cz, …], "dropped": 0}`
  `age_ms` is `null` (with empty arrays) until the first pass finished; the fourth mob field is danger 0/1; `dropped` is how many the cap cut. `/world/stats` gains `mobs`, `mobChunks`, `mobPassTicks`, `mobMaxTickMs`.

Constants in `MobFeed`: `SAMPLE_TICKS = 20`, `BUDGET_NANOS = 500_000`, `MOB_MAX = 2000`.

Sampler (its own 1-tick task on the main thread; it must run even when `WorldFeed.area` is null):
1. No pass running and 20 ticks since the last start: `pass = world.getLoadedChunks()`, new `MobSample`.
2. Each tick, until `BUDGET_NANOS` is spent or the pass is done: take the next chunk; skip it unless `isLoaded()` and `getLoadLevel() == Chunk.LoadLevel.ENTITY_TICKING` (this is the coverage rule: border ring and chunks the feed loads transiently do not count); `sample.chunk(cx, cz)`; for each `getEntities()` that is a `LivingEntity` and not a `Player`: `sample.add(e.getEntityId(), e.getType().getKey().getKey(), e instanceof Enemy, x, y, z)`.
3. Pass done: cap with the x/z of `world.getPlayers()`, publish one immutable snapshot (mobs, chunks, dropped, `System.nanoTime()`) through a `volatile` field; record ticks the pass took and the worst tick time for the stats. A pass that needs more than 20 ticks just finishes late (the age shows it); the next one starts on the next tick.

The HTTP handler only reads the volatile snapshot (no main-thread hop).

- [ ] **Step 1: Implement `MobFeed`** and the `WorldFeed`/`default.nix` wiring. There is no Bukkit-free seam left to unit-check here; the logic that can be wrong without a server lives in Task 1.
- [ ] **Step 2: Build.** `nix fmt -- PLUGIN/default.nix`, commit, then `nix build --no-link "git+file://$PWD?rev=$(git rev-parse HEAD)#checks.x86_64-linux.botui"`. Expected: PASS. If `Chunk.getLoadLevel()` or `Enemy` does not exist in the pinned Paper API, stop and report (do not fall back to "all loaded chunks": that breaks the coverage rule).
- [ ] **Step 3: Commit** `feat(botui): sample mobs of entity-ticking chunks, GET /world/mobs`.

### Task 3: Hub — `/api/world/mobs` with expiry and coverage

**Files:**
- Create: `APP/worldmobs.js`, `APP/test/world-mobs.js`
- Modify: `APP/worldmodel-worker.js` (`makeModel`: one `makeMobs` instance fed by `plugin('mobs')`, new `ops.mobs`), `APP/worldapi.js:36` (`RAW` gains `'mobs'`), `APP/test.js` (add `'world-mobs'` after `'world-api'`), `APP/test/world-api.js` (one assertion: `mobs` forwards its query raw, like `height`), `docs/runbooks/minecraft/BOTS.md` (short section: the route, `curl` example, "`covered.total > covered.sampled` means unknown, not safe")

**Interfaces:**
- Consumes: Task 2's JSON; `parseBox`, `BadQuery`, `TooBig` from `worldquery.js`.
- Produces:
  - `makeMobs({fetchSample, now = Date.now}) → {query(q): Promise<object>}`; `fetchSample()` resolves to the plugin's parsed JSON or `null` (unreachable). Exported constants `TTL_MS = 3000`, `CACHE_MS = 1000`, `MAX = 2000`, `XZ_MAX = 512`.
  - `GET /api/world/mobs?x1&y1&z1&x2&y2&z2[&class=hostile[,neutral[,passive]]][&brief=1]` →
    `{mobs: [{id, type, class, danger, x, y, z}], age_ms, source: "server", covered: {sampled, total, chunks_missing: [[cx, cz], …]}}`
  - Errors: bad box or unknown class name 400; a side longer than `XZ_MAX` blocks in x or z 413; plugin unreachable 502 `{error: 'plugin unreachable'}` (the worker's existing `down()`).
  - `brief=1` is the view's form: no `chunks_missing` key, body gzipped (`gzip: true` like `planStatus`). Without it plain JSON, so `curl … | jq` works for scripts.

Rules: one plugin fetch at a time, shared by concurrent callers; a sample is reused for `CACHE_MS`. `age_ms` = the plugin's `age_ms` + time since the hub fetched it. If `age_ms` is `null` or above `TTL_MS`: `mobs: []`, `covered.sampled: 0`, every chunk of the box in `chunks_missing`. Otherwise `total` = chunks the box touches, `sampled` = those in the sample's `chunks`; mobs inside the box (inclusive, y too) in the plugin's order, at most `MAX`.

- [ ] **Step 1: Write the failing test** `APP/test/world-mobs.js`:

```js
const sample = (age_ms = 200) => ({age_ms, dropped: 0, chunks: [0, 0, 1, 0],
  mobs: [[7, 'zombie', 'hostile', 0, 3.5, 64, 4], [8, 'enderman', 'neutral', 1, 20, 30.2, 2], [9, 'cow', 'passive', 0, 5, 64, 5], [10, 'creeper', 'hostile', 0, 100, 64, 100]]});
let t = 1000, calls = 0, next = sample();
const m = makeMobs({fetchSample: async () => { calls++; return next; }, now: () => t});
const box = {x1: '0', y1: '-64', z1: '0', x2: '31', y2: '319', z2: '15'};

let r = await m.query(box);                                  // fully covered
assert.deepStrictEqual(r.mobs.map((x) => x.id), [7, 8, 9]);
assert.deepStrictEqual(r.mobs[1], {id: 8, type: 'enderman', class: 'neutral', danger: true, x: 20, y: 30.2, z: 2});
assert.deepStrictEqual([r.age_ms, r.source, r.covered], [200, 'server', {sampled: 2, total: 2, chunks_missing: []}]);
t += 900; r = await m.query({...box, class: 'hostile,neutral'});  // cache: no second fetch, age grows
assert.deepStrictEqual([calls, r.age_ms, r.mobs.map((x) => x.id)], [1, 1100, [7, 8]]);
r = await m.query({...box, y1: '60'});                        // y is part of the box
assert.deepStrictEqual(r.mobs.map((x) => x.id), [7, 9]);
r = await m.query({...box, x2: '47'});                        // Review Focus 2: partly covered
assert.deepStrictEqual(r.covered, {sampled: 2, total: 3, chunks_missing: [[2, 0]]});
assert.strictEqual(r.mobs.length, 3);
r = await m.query({...box, brief: '1'});
assert.ok(!('chunks_missing' in r.covered));
t += 200; next = sample(3500); r = await m.query(box);        // Review Focus 1: refetched, but the sample is stale
assert.deepStrictEqual([calls, r.mobs, r.covered.sampled, r.covered.total, r.covered.chunks_missing.length], [2, [], 0, 2, 2]);
t += 1100; next = sample(null); r = await m.query(box);       // no pass finished yet (fresh restart)
assert.deepStrictEqual([r.mobs, r.age_ms, r.covered.sampled], [[], null, 0]);
t += 1100; next = null;
await assert.rejects(m.query(box), /unreachable/);            // the worker maps this to 502
await assert.rejects(m.query({...box, class: 'evil'}), BadQuery);
await assert.rejects(m.query({...box, x1: 'a'}), BadQuery);
await assert.rejects(m.query({...box, x2: '512'}), TooBig);   // 513 blocks wide
t += 1100; next = {...sample(), mobs: Array.from({length: 2500}, (_, i) => [i, 'zombie', 'hostile', 0, 1, 64, 1])};
assert.strictEqual((await m.query(box)).mobs.length, 2000);   // hard bound, plugin order kept
```

Also, with `makeModel` and a fake `fetch` as in `test/world-model.js`: `handle('mobs', box)` → status 200 and a JSON body; with `brief: '1'` → `gzip: true` and `zlib.gunzipSync(body)` parses; fetch failing → status 502.

- [ ] **Step 2: Run** `node APP/test/world-mobs.js`. Expected: FAIL, cannot find `../worldmobs`.
- [ ] **Step 3: Implement** `worldmobs.js`, `ops.mobs`, the `RAW` entry, the `test.js` entry, the `world-api.js` assertion, the runbook section.
- [ ] **Step 4: Run** `node APP/test/world-mobs.js && node APP/test/world-api.js && node APP/test/world-model.js`. Expected: all exit 0.
- [ ] **Step 5: Commit** `feat(mcbots): /api/world/mobs, server mobs with age and coverage`.

### Task 4: View — mobs layer, chip, polling

**Files:**
- Modify: `APP/public/oneview/layers.js` (new `mobs`), `APP/public/oneview/view.js` (return also `viewR`, `center`, `pickables`; `pick` asks `pickables` before the terrain), `APP/public/index.html` (CSS near line 25, the `#world` line 91, world script ~550–635), `APP/test/view-page.js`

**Interfaces:**
- Consumes: Task 3's route with `brief=1`.
- Produces:
  - `view.viewR` (5 or 9), `view.center() → {x, z}` (the camera target), `view.pickables` (array of meshes; `pick` raycasts them first and on a hit calls `hit.object.userData.onPick(hit.instanceId)` instead of `onPick` for terrain).
  - `layers.mobs(list)`: `list` = the answer's `mobs` (already filtered), or `[]` to clear. Sets `canvas.dataset.mobs`.
  - Page: `<button class="b" id="mobChip"></button>` right after `#looseChip`; `store` key `mobsOn`: 2 all (default), 1 without passives, 0 off; a click cycles 2 → 1 → 0 → 2.

Decisions:
- Three `InstancedMesh`es made once (capacity 700 each, `count` set per update; overflow is dropped): `BoxGeometry(0.6, 0.6, 0.6)` lifted 0.3. Hostile `0xff5a1f`; neutral `0xfacc15` (danger and plain share the mesh; plain ones scaled 0.7); passive `0x34d399`, `transparent`, `opacity 0.5`. `MeshBasicMaterial`, normal depth test.
- Movement: on desktop (`view.viewR > 5`) positions ease over the existing `EASE` inside the existing `scene.onBeforeRender` (matrices rewritten only while something moves). On phones they snap: `// shortcut: no easing on phones, it would keep the renderer busy half the time; ease there if frames stay cheap`.
- Tap on a mob: one shared tag in `#tags`, `textContent` = `` `${type} · Höhe ${Math.floor(y)}` ``, hidden again after 3 s. No per-mob DOM, no hover.
- Polling (page): every 2000 ms, only when `!document.hidden`, `mobsOn > 0`, `view` exists and no request is in flight. Box: `center()` ± `viewR * 16` blocks, `y1=-64&y2=319`; `class=hostile,neutral` in state 1; always `brief=1`. On a good answer `layers.mobs(mobs)`; on any failure, a non-200, or `covered.sampled === 0`: `layers.mobs([])` and the count is unknown. Turning the chip off clears at once.
- Chip text: state 2 `` `👾 ${n}` ``, state 1 `` `👾 ${n} · ohne Tiere` ``, state 0 `👾 aus`; `n` = hostiles in the answer, `?` when unknown, with a trailing `?` (`👾 3?`) when `covered.sampled < covered.total`. Class `sel` while on. CSS: `#mobChip { position: absolute; top: 52px; left: 48px; }`; check it does not cover `#looseChip` or the Höhe slider at 390 px.

- [ ] **Step 1: Write the failing assertions** in `APP/test/view-page.js` (the file's existing regex style):

```js
assert.ok(html.match(/<div id="world">.*<\/div>\n/)[0].includes('<button class="b" id="looseChip" hidden></button><button class="b" id="mobChip"></button>'));
assert.match(html, /#mobChip \{ position: absolute;/);
assert.match(html, /store\.get\('mobsOn', 2\)/);
assert.match(html, /\/api\/world\/mobs\?[^\n]*brief=1/);
assert.match(html, /document\.hidden \|\| !mobsOn/, 'no polling in a hidden tab or with the chip off');   // Review Focus 4
assert.match(html, /layers\.mobs\(\[\]\)/, 'a failed or uncovered answer clears the markers');            // Review Focus 4
assert.match(layersJs, /return \{bots, plan, mobs\};/);
assert.strictEqual((layersJs.match(/new THREE\.InstancedMesh\(mobGeo/g) || []).length, 1, 'three meshes from one loop, made once');
assert.match(viewJs, /return \{flyTo, level, [^\n]*viewR, center, pickables\}/);
```

- [ ] **Step 2: Run** `node APP/test/view-page.js`. Expected: FAIL on the `mobChip` assertion.
- [ ] **Step 3: Implement** `view.js`, `layers.js`, `index.html` as decided above.
- [ ] **Step 4: Run** `node APP/test/view-page.js`. Expected: exit 0. Then look at it once: hub from the worktree is not runnable without the server, so open `APP/public/index.html`'s world against a stubbed `fetch` only if a local harness already exists; otherwise the live check is in Task 6's handoff.
- [ ] **Step 5: Commit** `feat(mcbots): mobs in the one view, chip with count`.

### Task 5: Mesher — ambient occlusion and height tint

**Files:**
- Modify: `APP/public/oneview/mesher.js`, `APP/public/oneview/worker.js:29` (pass `sy`; time the call), `APP/test/view-mesher.js`

**Interfaces:**
- Consumes: nothing from other tasks.
- Produces: `meshSection(sec, nb, capY = 16, {lid = false, loose = true, sy = null} = {})`; same return shape. `sy = null` means no tint (existing callers and tests keep their colours).

Algorithm (the tests do not fully determine it):
- `AO = [0.55, 0.7, 0.85, 1]`. Per vertex of a drawn face, look at the three cells in the layer in front of the face that touch the vertex besides the face's own front cell: two sides and the corner. Level = both sides solid ? 0 : 3 − (side1 + side2 + corner). Colour byte = `Math.round(base * AO[level])`, where `base` is the byte the mesher writes today (after `LIGHT`, loose red and the lid's 0.3).
- Solid lookup for a cell: inside the section `SOLID`; exactly one coordinate outside 0..15 → that neighbour's border layer `L[k]`; two or more outside → not solid (`// shortcut: no occlusion across section edges and corners, diagonal neighbour sections are not loaded here; pass them in if seams show`).
- The lid's top faces (`d === 3 && y === lidY`) get no AO and no tint.
- Tint, top faces only, when `sy !== null`: factor `0.88 + 0.24 * clamp((sy * 16 + y) / 140, 0, 1)`; every byte `Math.min(255, Math.round(…))`.
- If `ao0 + ao2 < ao1 + ao3`, split the quad along the other diagonal (`v+1, v+2, v+3` and `v+1, v+3, v`) so the dark corner does not smear; winding stays outward.
- `worker.js`: sum `performance.now()` around `meshSection` for the first 200 meshed sections, then `console.log` the mean ms per section once.

- [ ] **Step 1: Write the failing tests** in `APP/test/view-mesher.js` (helpers `one`, `A6`, `faces` exist; stone is grey, top byte 138, ±x 110, ±z 90):

```js
// 3x3 stone floor at y 4 (x, z 4..6) with one block on its centre: the classic corner case
const idx3 = new Uint16Array(4096);
for (let x = 4; x <= 6; x++) for (let z = 4; z <= 6; z++) idx3[(4 << 8) | (z << 4) | x] = 1;
idx3[(5 << 8) | (5 << 4) | 5] = 1;
m = meshSection({palette: ['minecraft:air', 'minecraft:stone'], idx: idx3}, A6);
const count = (v) => m.col.reduce((n, c) => n + (c === v), 0);
assert.strictEqual(count(117), 36, 'floor tops: 4 edge cells x 2 + 4 corner cells x 1 vertices at 138 x 0.85');
assert.strictEqual(count(77), 12, 'pillar +-x sides: 2 faces x 2 foot vertices at 110 x 0.7');
assert.strictEqual(count(63), 12, 'pillar +-z sides: 2 faces x 2 foot vertices at 90 x 0.7');
// winding still outward after a flipped quad: reuse the triangle-normal loop above on a face of this mesh
// a lone block and an open plain keep today's colours
assert.deepStrictEqual([...new Set(meshSection(one(3, 4, 5), A6).col)].sort((p, q) => p - q), [69, 90, 110, 138]);
// height tint: top faces only, +-12 % between y 0 and y 140, off without sy
const top = (o) => Math.max(...meshSection(one(3, 0, 5), A6, 16, o).col);
assert.deepStrictEqual([top({}), top({sy: 0}), top({sy: -4}), top({sy: 9})], [138, Math.round(138 * 0.88), Math.round(138 * 0.88), Math.round(138 * 1.12)]);
assert.deepStrictEqual([...new Set(meshSection(one(3, 0, 5), A6, 16, {sy: 9}).col)].sort((p, q) => p - q), [69, 90, 110, 155], 'sides and bottom untinted');
// Review Focus 5: a bright block high up clamps instead of wrapping
const snow = meshSection(one(3, 0, 5, 'minecraft:snow_block'), A6, 16, {sy: 9}), plain = meshSection(one(3, 0, 5, 'minecraft:snow_block'), A6);
assert.ok(snow.col.every((c, i) => c >= plain.col[i]));
// the lid is flat: no AO, no tint
m = meshSection(STONE, S6, 8, {sy: 9});
assert.ok(faces(m) === 256 && colSet(m).length === 1 && colSet(m)[0] === 41);
```

If one of the three counts differs, recount by hand against the algorithm above before touching the number (the counts are derived, not measured).

- [ ] **Step 2: Run** `node APP/test/view-mesher.js`. Expected: FAIL on `count(117)`.
- [ ] **Step 3: Measure the baseline** before changing the mesher: a throwaway `node -e` that times 200 × `meshSection` on the 3D checkerboard and on the 3×3 case above; note ms per section.
- [ ] **Step 4: Implement** the mesher change and the `worker.js` lines.
- [ ] **Step 5: Run** `node APP/test/view-mesher.js && node APP/test/view-worker.js`. Expected: exit 0. Repeat the Step 3 timing: the mean must not rise more than 30 %. If it does, hoist the lookups (precompute a padded 18³ solid grid once per section) before giving up on anything.
- [ ] **Step 6: Commit** `feat(mcbots): terrain ambient occlusion and height tint`, with both timings in the commit body.

### Task 6: Final verification and handoff

**Files:** none (fix only what these checks show).

- [ ] **Step 1: Hub and view suite.** Clean tree, then `nix build --no-link "git+file://$PWD?rev=$(git rev-parse HEAD)#checks.x86_64-linux.mcbots-tests"` (3–5 min). Expected: builds.
- [ ] **Step 2: Plugin.** `nix build --no-link "git+file://$PWD?rev=$(git rev-parse HEAD)#checks.x86_64-linux.botui"`. Expected: builds (compiles `-Werror`, runs `SectionCodecCheck`, `FeedQueueCheck`, `MobSampleCheck`).
- [ ] **Step 3: Lab build with this checkout** (AGENTS.md), from a bandit-nix checkout on current `main` (`~/src/bandit-nix` may sit on an old branch: check `git -C ~/src/bandit-nix status -sb` first and use a `main` worktree if so): `nix build --no-link --override-input bandit-craft "git+file:///home/vino/src/bandit-craft-gefahrenkarte" .#nixosConfigurations.bandit-lab.config.system.build.toplevel`. Expected: builds. Not `nix flake check`.
- [ ] **Step 4: Spec walk.** Tick each line of the spec's "Checks" 1–2; list what only the live server can show.
- [ ] **Step 5: Handoff notes for the owner** (in the final report, no action here):
  - One release: the plugin change needs a **Paper restart** (players are disconnected; ship when nobody plays, `tools/minecraft-restart-warn.sh` per AGENTS.md); hub and view restart only the bot service. The owner ships with `liefern`.
  - Live checks after delivery (spec check 3): `curl -H … '/api/world/mobs?<shaft box>'` with a bot nearby → `age_ms < 3000`, `covered.sampled === covered.total`; the same box with no bot near → `sampled < total`. `/api/world/stats` → `plugin.mobMaxTickMs` well under 1 and `mobPassTicks` ≤ 20. Phone at 390 px: view stays smooth, the worker's one-time "ms per section" log, and HTTP bytes per minute of `/api/world/mobs` (budget ≤ 40 KB/min; if over, raise the poll to 3 s).
