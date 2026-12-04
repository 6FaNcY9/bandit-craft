'use strict';
// The storage hall (live 2026-10-10, x -264..-249 y 58..60 z -219..-214): 56 DOUBLE chests, one cell each
// (the smaller-x half), rows z -219 and -216 face south, -217 and -214 face north, levels y 58 and 59,
// pairs along x from the door outwards. Aisles z -218 (rows -219/-217) and z -215 (rows -216/-214) are
// where a bot stands. Categories are contiguous runs of this fixed slot order, so "where does iron go"
// needs no data; the index (world.chests) says what a chest actually holds.
const PAIR_X = [-263, -261, -259, -257, -255, -253, -251];
const ROWS = [{z: -219, stand: -218}, {z: -217, stand: -218}, {z: -216, stand: -215}, {z: -214, stand: -215}];

const SLOTS = [];
for (const x of PAIR_X) for (const r of ROWS) for (const y of [58, 59]) SLOTS.push({x, y, z: r.z, stand: {x, y: 58, z: r.stand}});

const LAYOUT = [['ore', 4], ['stone', 10], ['dirt_sand', 6], ['wood', 8], ['farm_food', 5], ['mobs', 5], ['tools_gear', 5], ['redstone', 3], ['build', 6], ['misc', 4]];

// The storage yard east of the hall (built 2026-12, open air, floor y 64): 48 DOUBLE chests at y 65 and 66 in rows
// z -222 and -219 (facing south) and -220 and -217 (facing north), aisles z -221 and -218. Pairs along x; row -219 has a
// torch gap at -243, so its pairs from there start one block east. It extends the full hall categories: each category's
// run is its hall chests, then its yard chests.
const XS = [-247, -245, -243, -241, -239, -237], XS_219 = [-247, -245, -242, -240, -238, -236];
const YARD_ROWS = [{z: -222, stand: -221, xs: XS}, {z: -220, stand: -221, xs: XS}, {z: -219, stand: -218, xs: XS_219}, {z: -217, stand: -218, xs: XS}];
const YARD = [];
for (let i = 0; i < XS.length; i++) for (const r of YARD_ROWS) for (const y of [65, 66]) YARD.push({x: r.xs[i], y, z: r.z, stand: {x: r.xs[i], y: 65, z: r.stand}});
const YARD_LAYOUT = [['wood', 16], ['farm_food', 12], ['stone', 6], ['build', 6], ['misc', 8]];

const BY_CAT = {};
let at = 0;
for (const [cat, n] of LAYOUT) { BY_CAT[cat] = SLOTS.slice(at, at + n); at += n; }
at = 0;
for (const [cat, n] of YARD_LAYOUT) { BY_CAT[cat].push(...YARD.slice(at, at + n)); at += n; }
SLOTS.push(...YARD);

const RULES = [ // first match wins; misc is the fallback
  ['tools_gear', /_(pickaxe|axe|shovel|hoe|sword|helmet|chestplate|leggings|boots)$|^(bow|crossbow|shield|shears|trident|fishing_rod|flint_and_steel|elytra|totem_of_undying)$/],
  ['redstone', /^(redstone|repeater|comparator|piston|sticky_piston|observer|hopper|dropper|dispenser|lever|tnt|target|daylight_detector)$|_(button|pressure_plate)$/],
  ['ore', /^(raw_.+|coal|charcoal|diamond|emerald|lapis_lazuli|quartz|amethyst_shard|netherite_.+)$|_(ingot|nugget|ore)$/],
  ['wood', /_(log|wood|planks|sapling|stem|hyphae|leaves)$|^(stick|bamboo)$/],
  ['stone', /^(cobblestone|cobbled_deepslate|stone|deepslate|andesite|diorite|granite|tuff|calcite|netherrack|blackstone|basalt|end_stone|obsidian|sandstone|red_sandstone)$/],
  ['dirt_sand', /^(dirt|coarse_dirt|grass_block|podzol|mycelium|clay|sand|red_sand|gravel|mud|moss_block)$/],
  ['mobs', /^(bone|string|gunpowder|rotten_flesh|spider_eye|ender_pearl|slime_ball|blaze_rod|ghast_tear|phantom_membrane|feather|leather|ink_sac|glow_ink_sac|arrow|honeycomb|egg|prismarine_shard)$/],
  ['farm_food', /_seeds$|^(wheat|carrot|potato|beetroot|sugar_cane|pumpkin|melon_slice|cactus|kelp|sweet_berries|cocoa_beans|bone_meal|hay_block)$/],
  ['build', /_(wool|carpet|glass|glass_pane|bricks|stairs|slab|wall|fence|fence_gate|door|trapdoor|terracotta|concrete|sign|bed|banner)$|^(glass|torch|lantern|ladder|chest|barrel|crafting_table|furnace)$/],
];
const categoryOf = (name, isFood = () => false) => (isFood(name) ? 'farm_food' : (RULES.find(([, re]) => re.test(name)) || ['misc'])[0]);
const chestsFor = (cat) => BY_CAT[cat] || BY_CAT.misc;
const keyOf = (c) => `${c.x},${c.y},${c.z}`;

// Chests of a category to try for `items`, best first: ones the index says already hold one, then the rest of the run.
function order(cat, items, chests) {
  const run = chestsFor(cat);
  const has = (c) => items.some((i) => chests.get(keyOf(c))?.items?.[i]);
  return [...run.filter(has), ...run.filter((c) => !has(c))];
}

// Which chests to open for `item` (a name predicate), in order: those the index says hold it (nearest
// `from` first), then the item's category run, the misc overflow chests, then the old wall; only chests that `exists`. Never all 64.
const GENERIC = {logs: 'oak_log', wool: 'white_wool', coal: 'coal'};
function withdrawOrder({item, match, chests, wall, exists, from}) {
  const holds = (c) => Object.keys(chests.get(keyOf(c))?.items || {}).some(match);
  const dist = (c) => Math.abs(c.x - from.x) + Math.abs(c.z - from.z) + Math.abs(c.y - from.y);
  const seen = new Set(), out = [];
  const add = (list) => list.forEach((c) => { if (!seen.has(keyOf(c)) && exists(c)) { seen.add(keyOf(c)); out.push(c); } });
  add([...SLOTS, ...wall].filter(holds).sort((a, b) => dist(a) - dist(b)));
  add(chestsFor(categoryOf(GENERIC[item] || item)));
  add(BY_CAT.misc); // full category chests overflow into misc (Codex R7-5)
  add(wall);
  return out;
}

// Indexed chests anywhere that hold `item`, nearest `from` first, within `range` blocks (x/z) of `near` (the supply chest):
// the iron farm's 1672 ingots sat ~100 blocks off while bot1 went without gear (main server 2026-10-19). The index has no
// dimension, so the range keeps the Nether gold farm (~800 away) out. Not checked for existence: an unloaded chunk reads null.
function farChests({match, chests, near, from, range = 200}) {
  const dist = (c) => Math.abs(c.x - from.x) + Math.abs(c.z - from.z);
  const out = [];
  for (const [k, v] of chests) {
    const [x, y, z] = k.split(',').map(Number);
    if ([x, y, z].every(Number.isFinite) && Math.abs(x - near.x) <= range && Math.abs(z - near.z) <= range && Object.entries(v?.items || {}).some(([n, c]) => c > 0 && match(n))) out.push({x, y, z});
  }
  return out.sort((a, b) => dist(a) - dist(b));
}

module.exports = {SLOTS, LAYOUT, YARD_LAYOUT, BY_CAT, categoryOf, chestsFor, keyOf, order, withdrawOrder, farChests};
