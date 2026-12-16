'use strict';
(async () => { // fluids: the sources a schematic leaves out, poured from buckets (the iron farm's 140, 2026-10-15)
  const assert = require('node:assert/strict');
  const F = require('../fluids');
  const up = (names) => F.waterToAir((dy) => names[dy] ?? 'stone');
  assert.strictEqual(up(['water', 'water', 'water', 'air']), 3, 'water over the head, air above: swim 3 up');
  assert.strictEqual(up(['water', 'air']), 0, 'only the feet wet: it can walk');
  assert.strictEqual(up(['air', 'water', 'air']), 0, 'not in the water');
  assert.strictEqual(up(['water', 'water', 'stone']), 0, 'a roof over the water: swimming up ends nowhere');
  assert.strictEqual(up(Array(40).fill('water')), 0, 'too deep to tell');
  const {Vec3} = require('vec3');
  const {Cancelled} = require('../bots');
  const world = () => {
    const cells = new Map();
    const blockAt = (x, y, z) => {
      const c = cells.get(`${x},${y},${z}`);
      const name = c ? c.name : y <= 63 ? 'stone' : 'air';
      return {name, boundingBox: /water|lava|air/.test(name) ? 'empty' : 'block', getProperties: () => ({level: c?.level ?? 0}), position: new Vec3(x, y, z)};
    };
    return {cells, blockAt, put: (x, y, z, name, level = 0) => cells.set(`${x},${y},${z}`, {name, level})};
  };
  let w = world();
  const fl = [{x: 0, y: 64, z: 0, name: 'water'}, {x: 1, y: 65, z: 0, name: 'water'}, {x: 2, y: 64, z: 0, name: 'lava'}];
  assert.deepStrictEqual(F.missing(fl, w.blockAt, {x: 0, z: 0}).map((f) => `${f.name}${f.y}`), ['water64', 'water65', 'lava64'], 'lowest first, lava last');
  w.put(0, 64, 0, 'water'); w.put(1, 65, 0, 'water', 3);
  assert.deepStrictEqual(F.missing(fl, w.blockAt, {x: 0, z: 0}).map((f) => `${f.name}${f.y}`), ['water65', 'lava64'], 'a source is done, flowing water is not');
  assert.deepStrictEqual(F.aim(w.blockAt, {x: 5, y: 64, z: 5}), {x: 5.5, y: 64, z: 5.5}, 'the floor\'s top face');
  assert.strictEqual(F.aim(w.blockAt, {x: 5, y: 70, z: 5}), null, 'nothing solid around');
  w.put(6, 70, 5, 'cobblestone');
  assert.deepStrictEqual(F.aim(w.blockAt, {x: 5, y: 70, z: 5}), {x: 6, y: 70.5, z: 5.5}, 'else a side');
  w.put(10, 64, 0, 'water'); w.put(11, 64, 0, 'water'); w.put(12, 64, 0, 'water');
  assert.ok(F.refills(w.blockAt, {x: 11, y: 64, z: 0}) && !F.refills(w.blockAt, {x: 10, y: 64, z: 0}), 'the middle of a row of three refills, its end not');
  const box1 = {lo: {x: 0, y: 64, z: 0}, hi: {x: 2, y: 64, z: 0}};
  w.put(0, 65, 0, 'water'); w.put(20, 64, 0, 'water');
  const ok = F.fillable(w.blockAt, box1, 'water', new Set(['0,65,0']));
  assert.deepStrictEqual([ok(w.blockAt(0, 65, 0)), ok(w.blockAt(20, 64, 0)), ok(w.blockAt(11, 64, 0))], [false, true, true], 'not a source the build itself needs (above its box), yes a pond or a refilling row');

  // the job: an empty bucket from the chest, filled at the pond outside the build, poured into each missing cell; no
  // lava anywhere, so the lava cell is left and reported
  w = world();
  w.put(30, 64, 0, 'water');
  const inv = [], infos = [];
  let looking = null;
  const bot = {
    entity: {position: new Vec3(0, 64, 0)},
    inventory: {items: () => inv},
    blockAt: (p) => w.blockAt(p.x, p.y, p.z),
    equip: async () => {},
    lookAt: async (p) => { looking = p; },
    activateItem: async () => {
      const hand = inv.find((i) => /bucket/.test(i.name));
      if (hand.name === 'bucket') { hand.name = 'water_bucket'; return; }
      w.put(Math.floor(looking.x), looking.y, Math.floor(looking.z), 'water');
      hand.name = 'bucket';
    },
    findBlocks: ({matching, count}) => [...w.cells.keys()].map((k) => k.split(',').map(Number)).map(([x, y, z]) => w.blockAt(x, y, z)).filter(matching).slice(0, count).map((b) => b.position),
  };
  const asked = [];
  const {fluids} = F.makeFluids({
    goNear: async (r, j, x, y, z) => { bot.entity.position = new Vec3(x, y, z); },
    guard: (j) => { if (j.cancelled) throw new Cancelled('stopped'); },
    sleep: async () => {}, at: (c) => `${c.x} ${c.y} ${c.z}`,
    plan: async () => ({fluids: [{x: 0, y: 64, z: 0, name: 'water'}, {x: 1, y: 64, z: 0, name: 'water'}, {x: 2, y: 64, z: 0, name: 'lava'}], lo: {x: 0, y: 64, z: 0}, hi: {x: 2, y: 64, z: 0}}),
    withdraw: async (r, j, item) => { asked.push(item); if (item === 'bucket') inv.push({name: 'bucket', count: 1}); },
    craft: async () => {},
  });
  await fluids({bot, world: {claim: async () => true, release() {}}, emit: (k, t) => infos.push(t)}, {t: {}, args: {}, cancelled: false});
  assert.ok(F.isSource(w.blockAt(0, 64, 0), 'water') && F.isSource(w.blockAt(1, 64, 0), 'water'), 'both water cells poured');
  assert.deepStrictEqual(asked, ['bucket'], 'one bucket, refilled at the pond');
  assert.ok(infos.some((t) => /fluids: 2 poured, 1 left: lava at 2 64 0/.test(t)), infos.join('|'));
  console.log('fluids: bucket pour ok');
})();

(async () => { // unroof: out of a cave under sand, the column dug from beside (bot1 at -181 58 -218, 2026-10-15)
  const assert = require('node:assert/strict');
  const U = require('../unroof');
  const {Vec3} = require('vec3');
  const {Cancelled} = require('../bots');
  const world = () => {
    const cells = new Map();
    const name = (x, y, z) => cells.get(`${x},${y},${z}`) ?? (y <= 57 ? 'granite' : 'air');
    const blockAt = (x, y, z) => ({name: name(x, y, z), boundingBox: /air|water|lava/.test(name(x, y, z)) ? 'empty' : 'block', position: new Vec3(x, y, z)});
    const put = (x, y, z, n) => cells.set(`${x},${y},${z}`, n);
    // dig, then let what stands on it fall to the next floor (sand and gravel only)
    const dig = (x, y, z) => {
      put(x, y, z, 'air');
      for (let yy = y + 1; U.GRAVITY.test(name(x, yy, z)); yy++) {
        const n = name(x, yy, z);
        put(x, yy, z, 'air');
        let land = yy - 1;
        while (blockAt(x, land - 1, z).boundingBox === 'empty') land--;
        put(x, land, z, n);
      }
    };
    return {cells, blockAt, put, dig};
  };
  // bot1's pocket: open to the north, sandstone walls, one sandstone and two sand overhead, sky from 63
  let w = world();
  const p = {x: 0, y: 58, z: 0};
  for (const [x, z] of [[1, 0], [-1, 0], [0, -1]]) for (const y of [58, 59, 60]) w.put(x, y, z, 'sandstone');
  w.put(0, 60, 0, 'sandstone'); w.put(0, 61, 0, 'sand'); w.put(0, 62, 0, 'sand');
  assert.ok(U.sandRoof(w.blockAt, p), 'sand in the roof');
  assert.deepStrictEqual(U.nextDig(w.blockAt, p), {x: 0, y: 60, z: 0}, 'the lowest solid cell first');
  assert.deepStrictEqual(U.side(w.blockAt, p), {x: 0, y: 58, z: 1, dig: []}, 'the open cell beside');
  const stone = world();
  stone.put(0, 60, 0, 'stone'); stone.put(0, 61, 0, 'stone');
  assert.ok(!U.sandRoof(stone.blockAt, p), 'a stone roof is the walk\'s own business');
  stone.put(0, 62, 0, 'gravel');
  assert.ok(U.sandRoof(stone.blockAt, p), 'gravel on the stone roof');
  const shut = world();
  for (const [x, z] of [[1, 0], [-1, 0], [0, -1], [0, 1]]) for (const y of [58, 59]) shut.put(x, y, z, 'stone');
  shut.put(1, 60, 0, 'sand'); // never dig a side with sand on it: it would fall into the bot's own cell
  assert.deepStrictEqual(U.side(shut.blockAt, p), {x: -1, y: 58, z: 0, dig: [{x: -1, y: 58, z: 0}, {x: -1, y: 59, z: 0}]}, 'a closed side is dug, not the one under sand');

  // the job: steps north, digs the sandstone (the sand falls into the column), digs the sand twice, done
  const dug = [], infos = [];
  const bot = {
    entity: {position: new Vec3(0.5, 58, 0.5)},
    blockAt: (q) => w.blockAt(q.x, q.y, q.z),
    dig: async (b) => {
      const me = bot.entity.position.floored();
      assert.ok(!(b.position.x === me.x && b.position.z === me.z), `never digs the column it stands in (${b.position})`);
      dug.push(`${b.name}${b.position.y}`);
      w.dig(b.position.x, b.position.y, b.position.z);
    },
  };
  const {unroof} = U.makeUnroof({
    goBlock: async (r, j, c) => { bot.entity.position = new Vec3(c.x + 0.5, c.y, c.z + 0.5); },
    guard: (j) => { if (j.cancelled) throw new Cancelled('stopped'); },
    sleep: async () => {}, unsafe: () => null, at: (c) => `${c.x} ${c.y} ${c.z}`,
  });
  assert.strictEqual(await unroof({bot, emit: (k, t) => infos.push(t)}, {t: {}, cancelled: false}), true);
  assert.deepStrictEqual(dug, ['sandstone60', 'sand58', 'sand58'], 'the roof from beside, then the fallen sand');
  assert.ok(!U.sandRoof(w.blockAt, p) && w.blockAt(0, 58, 0).name === 'air', 'the column is open');
  assert.ok(infos.some((t) => /dug the sand out of the roof over 0 58 0/.test(t)), infos.join('|'));
  // a stone roof: nothing to do here
  bot.entity.position = new Vec3(0.5, 58, 0.5);
  w = stone;
  w.put(0, 62, 0, 'stone');
  assert.strictEqual(await unroof({bot, emit: () => {}}, {t: {}, cancelled: false}), false);
  // water beside the roof: sealed first, then dug; without a seal the dig is refused
  for (const sealOk of [true, false]) {
    const wet = world();
    wet.put(0, 60, 0, 'sand'); wet.put(1, 60, 0, 'water');
    w = wet;
    bot.entity.position = new Vec3(0.5, 58, 0.5);
    dug.length = 0;
    let sealed = false;
    const {unroof: u2} = U.makeUnroof({
      goBlock: async (r, j, c) => { bot.entity.position = new Vec3(c.x + 0.5, c.y, c.z + 0.5); },
      guard: () => {}, sleep: async () => {}, at: (c) => `${c.x} ${c.y} ${c.z}`,
      unsafe: (b, q) => (!sealed && q.y === 60 ? 'water next to it' : null),
      seal: async () => (sealed = sealOk),
    });
    if (sealOk) { assert.strictEqual(await u2({bot, emit: () => {}}, {t: {}, cancelled: false}), true); assert.ok(dug.includes('sand60'), 'sealed, then dug: ' + dug); }
    else await assert.rejects(u2({bot, emit: () => {}}, {t: {}, cancelled: false}), /unsafe: water next to it/);
  }
  console.log('unroof: sand roof dug from beside ok');
})();

(async () => { // tools: never dig with a sword; a stone shovel for soil when the shovels are worn out (bot2, 2026-10-16)
  const assert = require('node:assert/strict');
  const {unarm} = require('../bots');
  const item = (name) => ({name});
  const mk = (held, items, empty) => {
    const calls = [];
    return {calls, bot: {heldItem: held && item(held), registry: {foodsByName: {bread: {}}},
      inventory: {items: () => items.map(item), emptySlotCount: () => empty},
      unequip: async (d) => calls.push(['unequip', d]), equip: async (it, d) => calls.push(['equip', it.name, d])}};
  };
  let t = mk('diamond_sword', ['diamond_sword', 'bread', 'dirt'], 1);
  await unarm(t.bot); assert.deepStrictEqual(t.calls, [['unequip', 'hand']], 'a free slot: empty hand');
  t = mk('diamond_sword', ['diamond_sword', 'stone_pickaxe', 'bread', 'dirt'], 0);
  await unarm(t.bot); assert.deepStrictEqual(t.calls, [['equip', 'dirt', 'hand']], 'full: a plain block, not a tool or food');
  t = mk('stone_shovel', ['stone_shovel'], 0);
  await unarm(t.bot); assert.deepStrictEqual(t.calls, [], 'a real tool stays');

  // The pathfinder digs its way with a tool only when it is faster than a hand, else with a plain block (bot50 dug
  // stone with its sword, sandbox 2026-10-18).
  const {pathTool} = require('../bots');
  const inv = (names) => ({entity: {effects: {}}, registry: {foodsByName: {bread: {}}}, inventory: {items: () => names.map((name, i) => ({name, type: i}))}});
  const firstItem = (b) => (bb) => b.inventory.items()[0];
  const block = (fast) => ({digTime: (type) => (type !== null && fast.includes(type) ? 400 : 7500)});
  let b = inv(['iron_sword', 'bread', 'cobblestone']);
  assert.strictEqual(pathTool(b, block([]), firstItem(b)).name, 'cobblestone', 'stone without a pickaxe: no sword');
  b = inv(['iron_sword', 'stone_pickaxe']);
  assert.strictEqual(pathTool(b, block([1]), (bb) => b.inventory.items()[1]).name, 'stone_pickaxe', 'a pickaxe that helps is used');
  assert.strictEqual(pathTool(b, block([0]), firstItem(b)).name, 'iron_sword', 'a sword where it is faster (cobweb)');
  assert.strictEqual(pathTool(b, block([]), firstItem(b)), null, 'only tools: none chosen');

  // the right tool, best first from what is carried (bot2 chopped by hand between wooden axes, 2026-10-19)
  const {toolsToMake} = require('../bots');
  const stack = (name, count = 1) => ({name, count});
  assert.deepStrictEqual(toolsToMake([stack('oak_log', 4), stack('cobblestone', 2)], 'axe'), ['wooden_axe'], 'too little stone: wood');
  assert.deepStrictEqual(toolsToMake([stack('oak_log', 4), stack('cobblestone', 6)], 'axe'), ['stone_axe', 'wooden_axe'], 'stone first, wood if that fails');
  assert.deepStrictEqual(toolsToMake([stack('stick', 2), stack('iron_ingot', 3), stack('cobblestone', 3)], 'pickaxe'), ['iron_pickaxe', 'stone_pickaxe'], 'iron before stone');
  assert.deepStrictEqual(toolsToMake([stack('wooden_axe'), stack('oak_planks', 2), stack('cobbled_deepslate', 3)], 'axe'), ['stone_axe'], 'a wooden one is replaced, not by wood');
  assert.deepStrictEqual(toolsToMake([stack('golden_shovel'), stack('stick', 2), stack('cobblestone')], 'shovel'), ['stone_shovel'], 'gold counts as wood');
  assert.deepStrictEqual(toolsToMake([stack('stone_axe'), stack('iron_ingot', 9), stack('stick', 9)], 'axe'), [], 'stone held: the iron stays for armour');
  assert.deepStrictEqual(toolsToMake([stack('iron_pickaxe'), stack('oak_log', 9)], 'axe'), ['wooden_axe'], 'a pickaxe is no axe');
  assert.deepStrictEqual(toolsToMake([stack('bread')], 'shovel'), [], 'nothing to make it from');
  // nothing mined under the base: 11 500 hollow cells beneath it (main server 2026-10-19)
  const {underBase} = require('../bots');
  const home = {x: -271, y: 66, z: -214};
  assert.deepStrictEqual([underBase(home, {x: -258, z: -196}), underBase(home, {x: -271, z: -160}), underBase(null, {x: 0, z: 0})], [true, false, false]);
  const {outOfBase} = require('../bots');
  const [ox, oz] = outOfBase(home, {x: -258, z: -210}, 4);
  assert.ok(!underBase(home, {x: ox, z: oz}) && Math.hypot(ox - home.x, oz - home.z) < 53 && ox > home.x && oz > home.z, `${ox} ${oz}`);
  assert.deepStrictEqual(outOfBase(home, home, 4), [home.x + 52, home.z]);
  // deep rock: dig down beside the base only, never from the castle depot (Y 113, no protected area; 2026-11-16)
  {
    const {descentStart, DEEP_BAND} = require('../bots');
    const depot = {x: -303, y: 113, z: 6};
    assert.deepStrictEqual(descentStart(home, depot, null), home, 'away from the base: walk to the base first');
    assert.equal(descentStart(home, {x: -250, z: -190}, null), null, 'near the base: dig down here (toBand walks out of the circle)');
    assert.equal(descentStart(home, depot, depot), false, 'a job tied to the depot does not dig down');
    assert.deepStrictEqual(descentStart(home, depot, {x: -270, z: -215}), home, 'a job tied to the base walks back to it');
    assert.equal(descentStart(null, depot, null), false, 'no base: no dig-down');
    assert.ok(DEEP_BAND.deepslate[1] <= 0 && DEEP_BAND.deepslate[0] >= -60, 'deepslate band lies below Y 0');
    // Back from a detour (rearm at the base chest) to where it dug: bot19 dug at -194 -2 -209, then walked to the base,
    // dug a new stair and far-searched 134 blocks (500 in all, 2026-11-18).
    const {digSpotBack} = require('../bots');
    const band = DEEP_BAND.deepslate, base = {x: -271, y: 66, z: -214}, dug = {x: -194, y: -2, z: -209};
    assert.deepStrictEqual(digSpotBack(dug, band, base), dug, 'in the band and near: walk back down there');
    assert.deepStrictEqual(digSpotBack({...dug, y: 4}, band, base), {...dug, y: 4}, 'just above the band is no reason for a new stair');
    assert.equal(digSpotBack({...dug, y: 20}, band, base), null, 'out of the band: dig down as before');
    assert.equal(digSpotBack({...dug, x: base.x + 200}, band, base), null, 'too far: dig down as before');
    assert.equal(digSpotBack(undefined, band, base), null, 'nothing dug yet');
    // Mined out down in the band: the nearest spot any bot dug (world.digSpots) before a blind far hop (bot19 hopped 134
    // blocks from under the base to -267 3 -67, twice on 2026-11-18).
    const {deepSpot} = require('../bots');
    const below = {x: -265, y: -6, z: -160}, good = {x: -267, y: 3, z: -67};
    assert.deepStrictEqual(deepSpot([{x: 500, y: -20, z: 500}, good], band, below), good, 'the nearest one, past two hops is too far');
    assert.equal(deepSpot([{x: -260, y: -5, z: -130}], band, below), null, 'within 48 the search saw it empty');
    assert.equal(deepSpot([{...good, y: 30}], band, below), null, 'out of the band');
    assert.equal(deepSpot([], band, below), null, 'none learned yet');
    // A dug deep block is shared once per 16 blocks of a job; a shared spot that had nothing free is marked.
    const {noteDigSpot, dropDigSpot} = require('../bots');
    const {WorldModel} = require('../world');
    const r = {world: new WorldModel()}, job = {t: {}};
    noteDigSpot(r, job, 'deepslate', {x: -267, y: 3, z: -67});
    noteDigSpot(r, job, 'deepslate', {x: -260, y: 3, z: -60}); // 10 away: not again
    noteDigSpot(r, job, 'deepslate', {x: -250, y: 3, z: -60});
    assert.deepStrictEqual(r.world.digSpots('deepslate'), [{x: -267, y: 3, z: -67}, {x: -250, y: 3, z: -60}]);
    job.t.digSpot = 'dig:deepslate:-250,3,-60';
    dropDigSpot(r, job);
    assert.deepStrictEqual(r.world.digSpots('deepslate'), [{x: -267, y: 3, z: -67}], 'nothing free there: left out');
    assert.equal(job.t.digSpot, null);
    dropDigSpot({world: null}, {t: {}}); // nothing walked to, no world: nothing to do
    // A drowning is shared like a dug spot: for 24 h no bot takes rock or ore, walks back or fetches a grave within 32 blocks
    // of it (bot1 drowned twice in a flooded tunnel under a lake east of the base; the keeper's next coal and iron jobs sent
    // bot1 and bot19 back there, where the nearest ore was, 2026-11-19).
    const {noteDrowning, awayFromDrownings} = require('../bots');
    const w = new WorldModel(), t0 = Date.now();
    noteDrowning({world: w}, {x: -161.5, y: 53, z: -175.5});
    assert.deepStrictEqual(w.drownSpots().map(({x, y, z}) => [x, y, z]), [[-162, 53, -176]]);
    const dry = awayFromDrownings(w);
    assert.deepStrictEqual([dry({x: -158, y: 52, z: -169}), dry({x: -184, y: 45, z: -161}), dry({x: -224, y: 41, z: -175})], [false, false, true], 'within 32 blocks no, 62 away yes');
    assert.equal(awayFromDrownings(w, t0 + 25 * 3600000)({x: -158, y: 52, z: -169}), true, 'after 24 h the rock there is open again');
    assert.equal(awayFromDrownings(null)({x: 0, y: 0, z: 0}), true, 'no world: nothing known');
    const remote = new WorldModel(); // a worker gets it from the hub
    remote.noteExperience('drown:-162,53,-176', {ok: 0, fail: 1, streak: 1, secs: 0, units: 0, lastFail: t0, t: t0});
    assert.equal(awayFromDrownings(remote)({x: -158, y: 52, z: -169}), false);
  }
  const {shiftLeash} = require('../bots');
  // T04: the walk aims at the nearest free blocks, never at skipped ones, and at most k of them
  {
    const {topTargets} = require("../bots");
    const blocks = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((x) => ({x}));
    assert.deepStrictEqual(topTargets(blocks, (p) => p.x === 1 || p.x === 3, 3).map((p) => p.x), [2, 4, 5]);
    assert.deepStrictEqual(topTargets(blocks, () => true), []);
    assert.strictEqual(topTargets(blocks, () => false).length, 8, 'default k is 8');
  }
  assert.deepStrictEqual([shiftLeash(home, {x: -269, z: -211}, false), shiftLeash(home, {x: home.x + 100, z: home.z}, false), shiftLeash(home, {x: -269, z: -211}, true), shiftLeash(home, null, false)], [112, 64, 240, 64], 'a shift anchored under the base reaches past the circle');
  // Menu orders (near): mine/chop stay around where they started; orders without near keep no anchor (far search as before).
  {
    const {anchorOf, VALIDATE} = require('../bots'), {germanReason} = require('../owner'), {explain} = require('../botui-screens'), {classify} = require('../ownalerts');
    const start = {x: 500, y: 70, z: 500};
    assert.deepStrictEqual([anchorOf({type: 'chop', args: {count: 64, near: true}, startPos: start}), anchorOf({type: 'chop', args: {count: 64}, startPos: start}), anchorOf({type: 'shift', args: {x: 1, y: 2, z: 3}})], [start, null, {x: 1, y: 2, z: 3}]);
    assert.strictEqual(shiftLeash(home, start, false), 64, 'near wood gets the plain leash, not 192');
    assert.deepStrictEqual([VALIDATE.chop({count: 64, near: true}), VALIDATE.chop({count: 64}), VALIDATE.mine({block: 'iron_ore', count: 16, near: false})], [{count: 64, near: true}, {count: 64}, {block: 'iron_ore', count: 16}]);
    assert.throws(() => VALIDATE.mine({block: 'stone', near: 'yes'}), /near must be true or false/);
    const fail = 'no free logs within 64 blocks of the start';
    assert.strictEqual(germanReason(fail), 'kein logs in der Nähe (64 Blöcke). Weiter weg: Abbauen… → Egal wie weit');
    assert.strictEqual(explain(`chop: ${fail}`), 'kein logs in der Nähe (64 Blöcke). Weiter weg: Abbauen… → Egal wie weit');
    assert.strictEqual(classify({kind: 'fail', text: `gave up: chop 64 - ${fail}`}), null, 'a near miss is not "missing" material');
  }
  const {ensureTool} = require('../bots');
  const crafted = [], infos = [];
  let carried = [stack('cobblestone', 6), stack('stick', 4)];
  const r = {bot: {inventory: {items: () => carried}}, emit: (k, x) => infos.push(x)};
  const make = async (rr, j, it) => { crafted.push(it); };
  await ensureTool(r, {t: {}}, {material: 'mineable/pickaxe'}, make);
  assert.deepStrictEqual(crafted, ['stone_pickaxe'], 'stone without a pickaxe: one is made');
  await ensureTool(r, {t: {}}, {material: 'mineable/shovel'}, make);
  await ensureTool(r, {t: {}}, {material: 'plant;mineable/axe'}, make);
  assert.deepStrictEqual(crafted, ['stone_pickaxe', 'stone_shovel', 'stone_axe'], 'each kind on its own timer, any material string');
  await ensureTool(r, {t: {}}, {material: 'mineable/shovel'}, make);
  assert.equal(crafted.length, 3, 'not again within 2 min');
  await ensureTool(r, {t: {}}, {material: 'leaves;mineable/hoe'}, make);
  assert.equal(crafted.length, 3, 'no hoes');
  r.toolTriedAt = {};
  await ensureTool(r, {t: {}, type: 'highway'}, {material: 'mineable/shovel'}, make);
  assert.equal(crafted.length, 3, 'a road bot places no table on its road: it digs on with what it carries');
  r.toolTriedAt = {}; carried = [stack('stone_shovel')];
  await ensureTool(r, {t: {}}, {material: 'mineable/shovel'}, make);
  assert.equal(crafted.length, 3, 'a stone shovel at hand: nothing to make');
  carried = [stack('cobblestone', 3), stack('oak_planks', 5)]; r.toolTriedAt = {};
  await ensureTool(r, {t: {}, cancelled: false}, {material: 'mineable/axe'}, async () => { throw new Error('no crafting table'); });
  assert.match(infos.at(-1), /^no axe made: no crafting table/, 'a failed craft is reported, the dig goes on');
  // bread from stored wheat (104 hungry bots in 48 h beside 106 stored wheat, 2026-10-16)
  const {storedBread} = require('../bots');
  let wheat = 0;
  const baked = [], said = [];
  const rb = {bot: {inventory: {items: () => (wheat ? [{name: 'wheat', count: wheat, type: 1}] : [])}, registry: {itemsByName: {wheat: {id: 1}}}}, emit: (k, x) => said.push(x)};
  await storedBread(rb, {t: {}}, {withdraw: async (rr, j, item, n) => { assert.equal(item, 'wheat'); wheat += Math.min(n, 7); }, bake: async (rr, j, n) => baked.push(n)});
  assert.deepStrictEqual(baked, [2], 'only 7 in store: 2 bread');
  wheat = 0; baked.length = 0;
  await storedBread(rb, {t: {}}, {withdraw: async () => { throw new Error('none'); }, bake: async (rr, j, n) => baked.push(n)});
  assert.deepStrictEqual(baked, [], 'none in store: nothing baked, no error');
  // iron for a bucket: stored raw iron smelted when no ingots are stored (bot3's dry wheat fields, 2026-10-16)
  const {ironIngots} = require('../bots');
  const inv2 = [];
  const add = (name, n) => { const e = inv2.find((i) => i.name === name) || (inv2.push({name, count: 0}), inv2.at(-1)); e.count += n; };
  const ri = {bot: {inventory: {items: () => inv2.filter((i) => i.count > 0)}}, supplyChest: {x: 0, y: 64, z: 0}};
  const store = {raw_iron: 39, coal: 5}, asked2 = [], smelted = [];
  const take2 = async (rr, j, item, n) => { asked2.push(item); if (!store[item]) throw new Error(`no ${item} in the chest`); const k = Math.min(n, store[item]); store[item] -= k; add(item, k); };
  await ironIngots(ri, {t: {}}, 3, {take: take2, smelt: async (rr, j, k) => { smelted.push(k); add('raw_iron', -k); add('iron_ingot', k); }});
  assert.deepStrictEqual([asked2, smelted], [['iron_ingot', 'raw_iron', 'coal'], [3]], 'ingots asked first, then raw iron and coal, smelted');
  asked2.length = 0;
  await ironIngots(ri, {t: {}}, 3, {take: take2, smelt: async () => smelted.push('again')});
  assert.deepStrictEqual(asked2, [], 'three ingots at hand: nothing to do');
  // shaft escape: the stair steps near a bot stranded inside the footprint (bot2 on old pillars, 2026-10-16)
  const {shaftSteps, stairRing} = require('../bots');
  const sa = {x1: -291, z1: -222, x2: -276, z2: -207, top: 80, bottom: -59};
  const sr = stairRing(sa.x1, sa.z1, sa.x2, sa.z2);
  assert.deepStrictEqual(shaftSteps(sr, sa, {x: -285, y: 47, z: -208}).slice(0, 2), [{x: -280, y: 47, z: -207}, {x: -281, y: 46, z: -207}], 'bot2 on the pillar at -285 46 -208: the steps of layers 46 and 45');
  assert.strictEqual(shaftSteps(sr, sa, {x: -285, y: 47, z: -208}).length, 4);
  assert.deepStrictEqual(shaftSteps(sr, sa, {x: -280, y: 47, z: -207}), [], 'on a step: nothing to escape');
  assert.deepStrictEqual(shaftSteps(sr, sa, {x: -300, y: 47, z: -208}), [], 'outside the shaft');
  // a perch with no way down: one more try with a longer fall, bounded by health (bot1 on a scaffold top, 2026-10-16)
  const {dropDown} = require('../bots');
  const mv = {maxDropDown: 4}, seen = [];
  const rp = {bot: {health: 20, pathfinder: {movements: mv}}};
  await dropDown(rp, async () => seen.push(mv.maxDropDown), new Error('No path'));
  assert.deepStrictEqual([seen, mv.maxDropDown], [[12], 4], 'up to 12 at full health, restored after');
  rp.bot.health = 9;
  await dropDown(rp, async () => seen.push(mv.maxDropDown), new Error('No path'));
  assert.deepStrictEqual(seen, [12, 6], '9 health: a 6-block fall leaves 6');
  rp.bot.health = 7;
  await assert.rejects(dropDown(rp, async () => seen.push('walked'), new Error('No path')), /No path/, 'too hurt: the walk fails as before');
  // support glass as the hoppers call for it (iron farm: 9 hoppers, not the sorter's 320 glass, 2026-10-16)
  const {supportStock} = require('../bots');
  const hop = (n) => ({targets: Array.from({length: n}, () => ({name: 'hopper'})).concat([{name: 'cobblestone'}])});
  assert.deepStrictEqual([supportStock(hop(9)).glass, supportStock(hop(40)).glass, supportStock(hop(347)).glass, supportStock(hop(0)).dirt], [16, 40, 320, 128]);
  // supports are topped up only below half the target: 4 missing glass sent bot19 into a skeleton dungeon (2026-11-14)
  {
    const {addSupports} = require('../bots');
    const p = hop(347); // glass 320, dirt 128
    assert.deepStrictEqual(addSupports({hopper: 5}, {glass: 316, dirt: 120}, p), {hopper: 5}, 'a few short: no trip');
    assert.deepStrictEqual(addSupports({hopper: 5}, {glass: 100, dirt: 63}, p), {hopper: 5, glass: 320, dirt: 128}, 'below half: the full target again');
    assert.deepStrictEqual(addSupports({stone: 10}, {stone: 10, glass: 0, dirt: 200}, p), {stone: 10, glass: 320}, 'only the low one');
    assert.deepStrictEqual(addSupports({}, {}, p), {}, 'a finished build wants no supports');
  }
  {
    const {helpOnce, JOBS} = require('../bots');
    const needs = [
      {bot: 'bot1', item: 'dirt', count: 1, to: {x: 0, y: 1, z: 0}, t: 1},
      {bot: 'bot2', item: 'hopper', count: 80, to: {x: 1, y: 2, z: 3}, t: 2},
      {bot: 'bot4', item: 'iron_ingot', count: 3, to: {x: 4, y: 5, z: 6}, t: 3},
    ];
    const held = new Set(), calls = [];
    const world = {openNeeds: () => needs, claimedByOther: () => false, claim: async (_by, key) => !held.has(key) && (held.add(key), true), release: (_by, key) => held.delete(key)};
    const oldGet = JOBS.get, oldDeposit = JOBS.deposit;
    let limits = null;
    JOBS.get = async (r, j) => { limits = [r.digOnly, r.digBox]; calls.push(['get', j.args.item, j.args.count]); if (j.args.item === 'hopper') throw new Error('no route'); };
    JOBS.deposit = async (_r, j) => calls.push(['deposit', j.args.only, j.args.x]);
    const box = {x1: 0, z1: 0, x2: 8, z2: 8}, natural = new Set(['dirt']);
    const runner = {name: 'bot1', world, emit() {}, digOnly: natural, digBox: box}; // a wheat farmer helping
    const parent = {type: 'help', args: {}, cancelled: false};
    try {
      assert.strictEqual(await helpOnce(runner, parent), true);
      assert.deepStrictEqual(calls, [['get', 'hopper', 64]], 'oldest other bot is tried, capped at 64; own need is ignored');
      calls.length = 0;
      assert.strictEqual(await helpOnce(runner, parent), true);
      assert.deepStrictEqual(calls, [['get', 'iron_ingot', 3], ['deposit', 'iron_ingot', 4]], 'failed need rests while the next one is served');
      assert.deepStrictEqual(limits, [null, null], 'the help digs outside the farm box');
      assert.deepStrictEqual([runner.digOnly, runner.digBox], [natural, box], 'and the farm limits come back');
      // what the planner cannot make (soul sand, the owner's part) is passed over without a try
      const {Vec3} = require('vec3');
      const helper = {name: 'bot3', world: {...world, chests: new Map(), openNeeds: () => [
        {bot: 'bot2', item: 'soul_sand', count: 4, to: {x: 1, y: 2, z: 3}, t: 1}, {bot: 'bot2', item: 'iron_ingot', count: 5, to: {x: 1, y: 2, z: 3}, t: 2}]},
      emit() {}, acquireFailed: new Map(), protectedAreas: [], bot: {entity: {position: new Vec3(0, 64, 0)}, registry: require('minecraft-data')('26.1'),
        inventory: {items: () => [{name: 'iron_ingot', count: 5}]}, findBlock: () => null, findBlocks: () => [], world: {getColumn: () => null}, nearestEntity: () => null}};
      calls.length = 0;
      assert.strictEqual(await helpOnce(helper, parent), true);
      assert.deepStrictEqual(calls, [['deposit', 'iron_ingot', 1]], 'soul sand skipped, the iron it carries delivered without a get');
    } finally { JOBS.get = oldGet; JOBS.deposit = oldDeposit; }
  }
  console.log('tools: no sword digging, shovel replaced ok');
})().catch((e) => { console.error(e); process.exitCode = 1; });

(async () => { // dig-down beside the base: never into water (bot20, bot21 drowned in the aquifer under the base, 2026-11-17)
  const assert = require('node:assert/strict');
  const {EventEmitter} = require('node:events');
  const {Vec3} = require('vec3');
  const {toBand, wetColumn, DEEP_BAND} = require('../bots');
  const home = {x: 0, y: 64, z: 0};
  const run = (cell) => {
    const bot = Object.assign(new EventEmitter(), {entity: {position: new Vec3(10, 64, 0)}, time: {timeOfDay: 1000}, game: {dimension: 'overworld'}, inventory: {items: () => []}});
    bot.blockAt = (p) => { const n = cell(p.x, p.y, p.z); return n === null ? null : {name: n, boundingBox: n === 'stone' ? 'block' : 'empty', position: p, getProperties: () => ({})}; };
    let halted = false;
    const walks = [];
    bot.pathfinder = {searchRadius: 80, stop() {}, setGoal(g) { if (g === null) halted = true; }, goto: async (goal) => {
      halted = false;
      if (goal.y === undefined) { walks.push([goal.x, goal.z]); bot.entity.position = new Vec3(goal.x, 64, goal.z); return; }
      while (bot.entity.position.y > goal.y) { // a staircase: one step aside on the way
        const p = bot.entity.position;
        bot.entity.position = new Vec3(p.x, p.y - 1, p.y - 1 === 40 ? p.z + 1 : p.z);
        bot.emit('physicsTick');
        await new Promise((res) => setImmediate(res));
        if (halted) throw new Error('The goal was changed');
      }
    }};
    const r = {bot, supplyChest: home, world: {hostilesNear: () => []}, combat: {fit: () => false}, emit() {}, protectedAreas: []};
    return toBand(r, {type: 'mine', t: {}, args: {}, cancelled: false}, DEEP_BAND.deepslate, 'deepslate').then(() => 'ok', (e) => e.message).then((out) => ({out, walks, y: bot.entity.position.y}));
  };
  const ground = (x, y) => (y <= 63 ? 'stone' : 'air');
  // the column straight out (56 0) has water at Y 5: the next one round the circle (40 40) is taken
  let res = await run((x, y, z) => (x === 56 && z === 0 && y === 5 ? 'water' : ground(x, y)));
  assert.deepStrictEqual(res.walks, [[40, 40]], 'the wet column is skipped for a dry one');
  assert.equal(res.out, 'ok', res.out);
  // an aquifer under every column: no dig at all
  res = await run((x, y) => (y === 5 ? 'water' : ground(x, y)));
  assert.match(res.out, /^no dry column to dig down beside the base: water at 56 5 0;/);
  assert.deepStrictEqual([res.walks, res.y], [[], 64], 'all wet: the bot stays on top');
  // water off the column, met by the staircase: the shaft stops at once
  res = await run((x, y, z) => (x === 56 && y === 30 && z === 2 ? 'water' : ground(x, y)));
  assert.match(res.out, /^stopped digging down for deepslate: water at 56 30 2/);
  assert.equal(res.y, 30, 'stopped where the water came beside it, not at the band');
  // a column not loaded is not dry
  assert.match(wetColumn(() => null, 0, 0, 64, 0), /^not loaded at 0 64 0/);
  // outside the base: a water column under the bot (100 0, Y 0..12) moves the dig-down to a dry one near
  const {dryColumnNear} = require('../bots');
  const vein = (x, y, z) => (x >= 98 && x <= 102 && Math.abs(z) <= 2 && y >= 0 && y <= 12 ? 'water' : ground(x, y));
  const at = (cell) => (p) => ({name: cell(p.x, p.y, p.z), getProperties: () => ({})});
  assert.deepStrictEqual(dryColumnNear(at(ground), [], home, {x: 100, z: 0}, 64, -25), [100, 0], 'dry here: here');
  assert.deepStrictEqual(dryColumnNear(at(vein), [], home, {x: 100, z: 0}, 64, -25), [96, 0], 'wet here: the nearest dry column');
  assert.equal(dryColumnNear(at((x, y) => (y === 5 ? 'lava' : ground(x, y))), [], home, {x: 100, z: 0}, 64, -25), null, 'lava everywhere: none');
  const run2 = async (cell) => {
    const bot = Object.assign(new EventEmitter(), {entity: {position: new Vec3(100, 64, 0)}, time: {timeOfDay: 1000}, game: {dimension: 'overworld'}, inventory: {items: () => []}});
    bot.blockAt = (p) => ({name: cell(p.x, p.y, p.z), boundingBox: 'block', position: p, getProperties: () => ({})});
    const walks = [];
    bot.pathfinder = {searchRadius: 80, stop() {}, setGoal() {}, goto: async (goal) => {
      if (goal.y === undefined) { walks.push([goal.x, goal.z]); bot.entity.position = new Vec3(goal.x, 64, goal.z); return; }
      bot.entity.position = new Vec3(bot.entity.position.x, goal.y, bot.entity.position.z);
    }};
    const r = {bot, supplyChest: home, world: {hostilesNear: () => []}, combat: {fit: () => false}, emit() {}, protectedAreas: []};
    const out = await toBand(r, {type: 'mine', t: {}, args: {}, cancelled: false}, DEEP_BAND.deepslate, 'deepslate').then(() => 'ok', (e) => e.message);
    return {out, walks, y: bot.entity.position.y};
  };
  res = await run2(vein);
  console.log('DBG', JSON.stringify(res));
  assert.deepStrictEqual([res.out, res.walks[0], res.y < 0], ['ok', [96, 0], true], 'stepped off the vein, then dug down');
  res = await run2((x, y) => (y === 5 ? 'water' : ground(x, y)));
  assert.deepStrictEqual([res.out, res.walks, res.y], ['ok', [], 64], 'all wet: no dig-down, the bot stays on top');
  console.log('descent: dry column, wet shaft stops ok');
})().catch((e) => { console.error(e); process.exitCode = 1; });
