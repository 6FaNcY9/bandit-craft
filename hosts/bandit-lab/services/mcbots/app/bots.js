'use strict';
require('./itemfix'); // must load before mineflayer
const {noRepeatDigListeners} = require('./digfix');
// One BotRunner per bot: connection lifecycle plus a sequential job queue.
// Adding a job type (crafting, building, ...) = add one entry to JOBS and one
// to VALIDATE; nothing else changes.
const mineflayer = require('mineflayer');
const {pathfinder, Movements, goals} = require('mineflayer-pathfinder');
const {Vec3} = require('vec3');
const {plugin: collectBlock} = require('mineflayer-collectblock');
const {Combat, AVOID_FOOD, deathCause} = require('./combat');
require('./physicsfix');
const {cacheGetBlock} = require('./pathcache');
const {BotTrace, SAMPLE_MS, round} = require('./debug');
const {HourCounter} = require('./counters');
const farsearch = require('./farsearch');
const {backoff, normDim, deadlineMs, insideAreas, shouldFight, stairRing, NO_FIGHT} = require('./world');
const {zoneNamed, inZone, rockBoxes, inRock} = require('./places');
const {STALL, NO_PATH} = require('./rescue'); // a walk that failed for want of a way (no path, think timeout, deadline, stall)
const LEAVES = /_leaves$/;
const buildJob = require('./build');
const huntJob = require('./hunt');
const gravesJob = require('./graves');
const tradeJob = require('./trade');
const treeFarmJob = require('./treefarm');
const wheatFarmJob = require('./wheatfarm');
const cropFarmJob = require('./cropfarm');
const animalFarmJob = require('./animalfarm');
const fluidsJob = require('./fluids');
const unroofJob = require('./unroof');
const homebedJob = require('./homebed');
const levelJob = require('./level');
const tidyJob = require('./tidy');
const storage = require('./storage');
const layout = require('./storage-layout');
const planConfig = require('./plan-config');
const gearJob = require('./gear');
const sealJob = require('./seal');
const owner = require('./owner');
const {loadPrefs, savePrefs} = require('./prefs');
const misa = require('./misa');
const {aliveStep, safeCell, shore, wet} = require('./alive');

const NAME_RE = /^(bot[0-9]{1,2}|MisaBot|EM_Trader)$/; // BotGate's pattern (Velocity plugin), case as written in both
const MAX_QUEUE = 32; // queued jobs per bot; more is refused ('Warteschlange voll')
const LOGIN_GAP_MS = 4500; // Velocity rate-limits logins
const GOTO_TIMEOUT_MS = 90000;
const WATCH_MS = 5000, STILL_MS = 30000;
const UNREACHABLE_CHEST_MS = 30 * 60000;
// A RemoteRunner (hub side) has no map of its own: it reads the worker's snapshot (awayChests).
const chestAway = (r, c, now = Date.now()) => {
  const k = `${c.x},${c.y},${c.z}`;
  return r.unreachableChests ? now - (r.unreachableChests.get(k) ?? -Infinity) < UNREACHABLE_CHEST_MS : !!r.snap?.awayChests?.includes(k);
};
const CHAT_TYPES = new Set(['chat.type.text', '<%s> %s']);
const WHISPER_TYPES = new Set(['commands.message.display.incoming', '%s whispers to you: %s']);
const BACKOFF_START = 5000;
const HITS_MS = 30000;
// " (last 30 s: zombie x6, skeleton x3; walking to the storage)" for the death line: what hurt the bot and what it did.
// A hit with no mob also tells where and how the bot moved ("no mob x2 [y 114 sprint+ground, ...]"): five falls at the
// tower read only "no mob" (main server 2026-11-17).
const hitsNote = (hits, doing, now = Date.now()) => {
  const by = {}, how = [];
  for (const h of hits) if (now - h.t < HITS_MS) {
    by[h.by] = (by[h.by] || 0) + 1;
    if (h.by === 'no mob' && h.y !== undefined) how.push(`y ${h.y}${h.how ? ` ${h.how}` : ''}`);
  }
  const list = Object.entries(by).map(([n, c]) => `${n} x${c}`).join(', ');
  return ` (last 30 s: ${list || 'no hits seen'}${how.length ? ` [${how.join(', ')}]` : ''}; ${doing})`;
};
const BACKOFF_CAP = 300000;
const RESUME_WINDOW_MS = 1800000; // saved jobs wait this long after a hub start for a bot to log in: Paper can be back minutes later, and a login retry is up to BACKOFF_CAP away
// Kept on deposit: what a bot needs to craft a replacement tool or light a mine.
// Natural ground an excavation may remove; never placed blocks (cobblestone is a wall).
const {NATURAL, DIRS, BORDER_K, kindOf} = require('./road');
// The walks of a job end's tidy-up (clearStray, unpillar) dig natural ground and leaves only. Not NATURAL itself:
// goNear lifts that limit to climb out of a hole.
const TIDY_DIG = new RegExp(`${NATURAL.source}|^[a-z_]*leaves$`);
// Built blocks: a dig of one is reported (guardDigs), so the step that dug a finished wall shows in the events.
const BUILT = /^polished_|(bricks|_planks|_stairs|_slab|_bars|_tiles|_wall|_fence|_pane|glass|lantern|campfire|beacon)$/;
const roadJob = require('./roadjob');
const {makeRide} = require('./cartride');
const KEEP_RE = /^(stick|[a-z_]+_planks|coal|charcoal|torch|crafting_table|furnace)$/;
const FOOD_BELOW = 14; // fetch food from the supply chest when hungry and carrying none
const FOOD_RETRY_MS = 600000; // an empty chest is not worth a walk every minute
const RESUMABLE = new Set(['graves', 'mine', 'chop', 'shift', 'goto', 'deposit', 'follow', 'come', 'guard', 'build', 'schematic', 'produce', 'excavate', 'clear', 'shaft', 'level', 'seal', 'hunt', 'bed', 'homebed', 'treefarm', 'wheatfarm', 'cropfarm', 'animalfarm', 'tidy', 'trade', 'highway']);
// Long jobs that survive a restart (see keptOf, saved by server.js, reported by workers).
const KEEP = new Set(['shift', 'guard', 'mine', 'chop', 'build', 'schematic', 'produce', 'excavate', 'shaft', 'level', 'seal', 'hunt', 'homebed', 'treefarm', 'wheatfarm', 'cropfarm', 'animalfarm', 'highway']); // a resumed build/excavate skips what is done
const MAX_INTERRUPTIONS = 3; // deaths of one job before it is given up
const TOOL_RE = /_(pickaxe|axe|shovel|hoe|sword)$|^(shears|bow|crossbow|fishing_rod|shield|trident|flint_and_steel|elytra)$/;
// Above these a kept kind is filed like any other item (bot19 carried 448 sticks, 7 iron pickaxes, 3 tables, 2026-11-11).
const KEEP_CAP = {stick: 64, coal: 64, torch: 64, crafting_table: 1, furnace: 1};
const keepKey = (n) => (n === 'charcoal' ? 'coal' : n);
const keepCap = (n) => KEEP_CAP[keepKey(n)] ?? (/_planks$/.test(n) ? 64 : TOOL_RE.test(n) ? 2 : 0);
// The part of each kept kind above its cap, in inventory order; items outside the keep rules are not returned.
function beyondKeep(items) {
  const used = {};
  const out = [];
  for (const it of items) {
    if (!(KEEP_RE.test(it.name) || TOOL_RE.test(it.name))) continue;
    const k = keepKey(it.name);
    const room = Math.max(0, keepCap(it.name) - (used[k] || 0));
    used[k] = (used[k] || 0) + Math.min(room, it.count);
    if (it.count > room) out.push({...it, count: it.count - room});
  }
  return out;
}

// Global login stagger shared by all runners in this process.
let nextLogin = 0;
function loginDelay() {
  const t = Math.max(Date.now(), nextLogin);
  nextLogin = t + LOGIN_GAP_MS;
  return t - Date.now();
}

const num = (v, lo, hi, what) => {
  const n = Number(v);
  if (!Number.isFinite(n) || n < lo || n > hi) throw new Error(`${what} must be a number in ${lo}..${hi}`);
  return Math.floor(n);
};
// `zone: "<name>"` stands for that zone's box (places.js), resolved when the job is enqueued; unknown = error.
const zoned = (a) => {
  if (a.zone === undefined) return a;
  const b = zoneNamed(String(a.zone));
  if (!b) throw new Error(`no zone called ${a.zone}`);
  return {...a, ...b, top: a.top ?? b.y2, bottom: a.bottom ?? b.y1};
};
const xyz = (a) => ({x: num(a.x, -3e7, 3e7, 'x'), y: num(a.y, -64, 320, 'y'), z: num(a.z, -3e7, 3e7, 'z')});
const player = (a) => {
  if (!/^\w{1,16}$/.test(a.player || '')) throw new Error('player must be a valid Minecraft name');
  return {player: a.player};
};

// The running and queued jobs of a runner that a restart should bring back; a mine/chop keeps only what is left of its count.
// From the first long job on, the whole rest of the chain goes too (a plan chain's withdraw, craft and place
// steps queued behind an excavate), or the tail would be lost and the objective close without it (Codex R6-5).
// A grave waiting in front of the resumed job goes too, or a deploy after a death leaves the loot (BOTS-1-4).
const tailFrom = (jobs) => { const i = jobs.findIndex((j) => KEEP.has(j.type) || j.type === 'grave'); return i < 0 ? [] : jobs.slice(i); };
// A job ends (status set) before its tidy-up walks (clearStray, unpillar): it is no longer kept or resumed (BOTS-1-3).
const ENDED = new Set(['done', 'failed', 'stopped']);
const keptOf = (r) => tailFrom([r.current, ...(r.queue || [])].filter((j) => j && !j.cancelled && !ENDED.has(j.status))).map((j) => {
  const args = {...j.args};
  if (args.count && j.collected) args.count = Math.max(1, args.count - j.collected);
  return {type: j.type, args, ...(j.noFar ? {noFar: true} : {})}; // the keeper's near-only jobs stay near after a restart (HUB-2)
});

// Normalise and validate job arguments (throws on bad input).
// near (menu orders): mine/chop stay within the leash of where the job started, no far search.
const near = (a) => {
  if (a.near !== undefined && typeof a.near !== 'boolean') throw new Error('near must be true or false');
  return a.near ? {near: true} : {};
};
const BUILT_RE = /^(torch|wall_torch|soul_torch|lantern|soul_lantern|light|spawner|chest|trapped_chest|barrel|crafting_table|furnace|blast_furnace|smoker|ladder|scaffolding|glass|glass_pane|stone_bricks|.*_bed|.*_door|.*_trapdoor|.*_sign|.*_slab|.*_stairs|.*_fence|.*_fence_gate|.*rail|lever|.*_button|.*_pressure_plate|hopper|bell)$/;
// The walk back to a resumed job's area; a pen job walks in itself under its own rules (no digging, no pillars, gates shut).
// Building jobs walk under their own plan veto (build.js), which a walk back before the job starts would not have.
const BUILDING = new Set(['build', 'schematic', 'produce']);
const walksBack = (job, at) => at.x !== undefined && job.type !== 'animalfarm' && !BUILDING.has(job.type);
const AREA_JOBS = new Set(['shaft', 'excavate', 'clear', 'rim', 'treefarm', 'wheatfarm', 'cropfarm', 'animalfarm']); // one run covers the area
const ENCHANTABLE = /^(wooden|stone|iron|golden|diamond|netherite)_(pickaxe|axe|shovel|sword|hoe)$|^bow$|^fishing_rod$|^(leather|iron|golden|diamond|netherite)_(helmet|chestplate|leggings|boots)$/;
const VALIDATE = {
  help: () => ({}),
  // Without y (a spot tapped on the dashboard's map): walk there in x and z only.
  goto: (a) => (a.y === undefined || a.y === null ? {x: num(a.x, -3e7, 3e7, 'x'), z: num(a.z, -3e7, 3e7, 'z')} : xyz(a)),
  follow: player,
  come: player,
  give: player, // walk to the player and hand over the haul (in-game "gib")
  // Guard a spot (x,y,z) or a player: fight every hostile within radius of it.
  guard: (a) => ({...(a.player ? player(a) : xyz(a)), radius: num(a.radius ?? 16, 4, 48, 'radius')}),
  mine: (a) => {
    if (!/^[a-z_]{1,48}$/.test(a.block || '')) throw new Error('block must be a block name like iron_ore');
    // Placed blocks are never "collected": an agent's !collectBlocks("torch") dug the base and shaft
    // torches and let mobs spawn (2026-10-10). Craft them, or take them from a chest.
    if (BUILT_RE.test(a.block)) throw new Error(`${a.block} is a placed block, not something to mine: craft it or take it from a chest`);
    // Items the model asked to mine (lab: "torches", 2026-10-11): they are crafted.
    if (/^(torches|sticks?|planks|[a-z]+_planks|[a-z]+_ingot|charcoal)$/.test(a.block)) throw new Error(`${a.block} is crafted, not mined: craft it or take it from a chest`);
    return {block: a.block, count: num(a.count ?? 1, 1, 4096, 'count'), ...near(a)};
  },
  chop: (a) => ({count: num(a.count ?? 1, 1, 4096, 'count'), ...near(a)}),
  // `only` (optional): put just that kind into the chest, even what a normal
  // deposit keeps (coal, torches); used by the keeper.
  // `own` (lagern): the bot's own chest from its prefs, with its own keep list.
  deposit: (a) => {
    if (a.own) {
      if (a.keep === undefined) return {own: true};
      if (!a.keep || typeof a.keep !== 'object' || Array.isArray(a.keep)) throw new Error('keep must be an object like {stick: 64}');
      for (const k of Object.keys(a.keep)) if (!/^[a-z_]{1,48}$/.test(k)) throw new Error(`keep: ${k} is not an item name`);
      return {own: true, keep: Object.fromEntries(Object.entries(a.keep).map(([k, n]) => [k, num(n, 0, 4096, k)]))};
    }
    if (a.only !== undefined && !/^[a-z_]{1,48}$/.test(a.only)) throw new Error('only must be an item name like torch, or logs');
    return {...xyz(a), ...(a.only ? {only: a.only} : {})};
  },
  rearm: xyz,
  setchest: xyz,
  // Collect the dropped items within `radius` of x,y,z (default: the supply chest) and deposit them there.
  tidy: (a) => ({...(a.x !== undefined ? xyz(a) : {}), radius: num(a.radius ?? 16, 2, 32, 'radius')}),
  grave: xyz, // where the bot died; AxGraves keeps the loot in a grave there
  graves: (a) => ({spots: (Array.isArray(a.spots) ? a.spots : []).slice(0, 40).map(xyz)}),
  // Sell sticks to the trading hall's villagers until stopped; the emeralds go to x,y,z (default: the supply chest).
  // Optional hall = {x1,y1,z1,x2,y2,z2} with its `stores` (emerald chests) and `sticks` (stick chests; default: every
  // other chest or barrel in the hall); without a hall it is the owner's (trade.js).
  // Chat trades (handel sticks) add item, minutes, target and sticksFirst (the bot's own chest, tried before the hall's).
  trade: (a) => {
    const stop = {};
    if (a.item !== undefined) { if (a.item !== 'stick') throw new Error('nur stick'); stop.item = 'stick'; }
    if (a.minutes !== undefined) { if (!(a.minutes >= 1 && a.minutes <= 1440)) throw new Error('höchstens 24h'); stop.minutes = Number(a.minutes); }
    if (a.target !== undefined) { if (!(a.target >= 1 && a.target <= 4096)) throw new Error('höchstens 4096 Smaragde'); stop.target = Math.floor(a.target); }
    if (a.sticksFirst !== undefined) stop.sticksFirst = xyz(a.sticksFirst);
    const one = {...(a.x !== undefined ? xyz(a) : {}), ...stop};
    const list = (v, max, what) => { if (!Array.isArray(v) || v.length > max) throw new Error(`${what} must be a list of at most ${max} x,y,z`); return v.map(xyz); };
    // The built-in hall (no box) takes stick chests too: trade.js honours job.args.sticks (trader chests set in game).
    if (a.hall === undefined) return a.sticks !== undefined ? {...one, sticks: list(a.sticks, 128, 'sticks')} : one;
    const p = xyz({x: a.hall?.x1, y: a.hall?.y1, z: a.hall?.z1}), q = xyz({x: a.hall?.x2, y: a.hall?.y2, z: a.hall?.z2});
    const hall = {x1: Math.min(p.x, q.x), y1: Math.min(p.y, q.y), z1: Math.min(p.z, q.z), x2: Math.max(p.x, q.x), y2: Math.max(p.y, q.y), z2: Math.max(p.z, q.z)};
    if (hall.x2 - hall.x1 > 99 || hall.z2 - hall.z1 > 99 || hall.y2 - hall.y1 > 39) throw new Error('a trading hall is at most 100 x 100 blocks and 40 high');
    const stores = list(a.stores, 8, 'stores');
    if (!stores.length) throw new Error('a trading hall needs at least one store chest for the emeralds');
    return {...one, hall, stores, ...(a.sticks !== undefined ? {sticks: list(a.sticks, 128, 'sticks')} : {})};
  },
  craft: (a) => {
    if (!/^[a-z_]{1,48}$/.test(a.item || '')) throw new Error('item must be an item name like stone_pickaxe');
    // Plain words the model uses for real item names ("unknown item: planks", lab 2026-10-10).
    const item = {planks: 'oak_planks', sticks: 'stick', torches: 'torch', chests: 'chest'}[a.item] || a.item;
    return {item, count: num(a.count ?? 1, 1, 64, 'count')};
  },
  enchant: (a) => {
    if (!ENCHANTABLE.test(a.item || '')) throw new Error('item must be a tool, weapon or armour');
    return {item: a.item, level: num(a.level ?? 3, 1, 3, 'level')};
  },
  smelt: (a) => {
    if (!/^[a-z_]{1,48}$/.test(a.item || '')) throw new Error('item must be what goes in, like raw_iron');
    // What the model mixed up on the lab (40 failed smelts, 2026-10-10/11): the result, or an ore that drops its item.
    const out = /^(iron|gold|copper)_ingot$/.exec(a.item);
    if (out) throw new Error(`${a.item} is what comes out: smelt raw_${out[1]}`);
    if (/^(coal|diamond|emerald|lapis|redstone|nether_quartz|deepslate_[a-z]+)_ore$|^(coal|charcoal|diamond|emerald)$/.test(a.item)) throw new Error(`${a.item} is not smelted: mine the ore, it drops the item`);
    return {item: a.item, count: num(a.count ?? 1, 1, 64, 'count')};
  },
  // Work shift: mine a block (or "logs") until stopped, depositing into the
  // chest at x,y,z whenever the inventory fills up.
  shift: (a) => {
    if (!/^[a-z_]{1,48}$/.test(a.block || '')) throw new Error('block must be a block name like stone, or logs');
    return {block: a.block, ...xyz(a)};
  },
  filechests: () => ({}), // empty the old room's chest wall (and some base-chest junk) into the hall
  stock: xyz, // read what is in the chest (the keeper's inventory count)
  withdraw: (a) => {
    if (!/^[a-z_]{1,48}$/.test(a.item || '')) throw new Error('item must be an item name like coal, or logs');
    return {item: a.item, count: num(a.count ?? 1, 1, 1728, 'count'), ...xyz(a)};
  },
  place: (a) => {
    if (!/^[a-z_]{1,48}$/.test(a.item || '')) throw new Error('item must be a block name like chest');
    return {item: a.item, ...xyz(a)};
  },
  light: (a) => {
    if (a.spawner) return {spawner: xyz(a.spawner)};
    const p = xyz({x: a.x1, y: a.y1, z: a.z1}), q = xyz({x: a.x2, y: a.y2, z: a.z2});
    const box = {x1: Math.min(p.x, q.x), y1: Math.min(p.y, q.y), z1: Math.min(p.z, q.z), x2: Math.max(p.x, q.x), y2: Math.max(p.y, q.y), z2: Math.max(p.z, q.z)};
    if (box.x2 - box.x1 > 63 || box.z2 - box.z1 > 63) throw new Error('a light zone is at most 64 x 64 blocks');
    if (box.y2 - box.y1 > 47) throw new Error('a light zone is at most 48 blocks high');
    return {...box, ...(a.zone ? {zone: String(a.zone).slice(0, 32)} : {})};
  },
  // A box to dig out (an underground room): two corners, at most 9x9 wide and 5 high.
  excavate: (a0) => {
    const a = zoned(a0);
    const p = xyz({x: a.x1, y: a.y1, z: a.z1}), q = xyz({x: a.x2, y: a.y2, z: a.z2});
    const box = {x1: Math.min(p.x, q.x), y1: Math.min(p.y, q.y), z1: Math.min(p.z, q.z), x2: Math.max(p.x, q.x), y2: Math.max(p.y, q.y), z2: Math.max(p.z, q.z)};
    if (box.x2 - box.x1 > 8 || box.z2 - box.z1 > 8 || box.y2 - box.y1 > 4) throw new Error('a room is at most 9 x 9 blocks and 5 high');
    return box;
  },
  // Everything in a box except containers, top down (in-game "abbau", up to 32 x 32 x 24); the owner's area rule is
  // checked by the job (misa.js).
  clear: (a) => {
    const p = xyz({x: a.x1, y: a.y1, z: a.z1}), q = xyz({x: a.x2, y: a.y2, z: a.z2});
    const box = {x1: Math.min(p.x, q.x), y1: Math.min(p.y, q.y), z1: Math.min(p.z, q.z), x2: Math.max(p.x, q.x), y2: Math.max(p.y, q.y), z2: Math.max(p.z, q.z)};
    if (box.x2 - box.x1 > 31 || box.z2 - box.z1 > 31 || box.y2 - box.y1 > 23) throw new Error('zu gross: höchstens 32 x 32 Blöcke und 24 hoch');
    return a.anywhere === true ? {...box, anywhere: true} : box; // anywhere: the owner's own order (set by the hub only)
  },
  // One slice of a board job (board.js): at most 4 wide, 64 long and 32 high. The part id leads the label,
  // which is how the board knows its part in the status snapshot.
  part: (a0) => {
    if (!/^[\w.-]{1,40}$/.test(a0.part || '')) throw new Error('part must be a board part id like j1.2');
    const a = zoned(a0);
    const p = xyz({x: a.x1, y: a.y1, z: a.z1}), q = xyz({x: a.x2, y: a.y2, z: a.z2});
    const box = {x1: Math.min(p.x, q.x), y1: Math.min(p.y, q.y), z1: Math.min(p.z, q.z), x2: Math.max(p.x, q.x), y2: Math.max(p.y, q.y), z2: Math.max(p.z, q.z)};
    const w = [box.x2 - box.x1 + 1, box.z2 - box.z1 + 1].sort((m, n) => m - n);
    if (w[0] > 4 || w[1] > 64 || box.y2 - box.y1 > 31) throw new Error('a part is at most 4 wide, 64 long and 32 high');
    return {part: a0.part, ...box};
  },
  // A shaft down to bedrock: a square of up to 16 x 16 from y `top` (default 80) to `bottom`
  // (default -59, the lowest layer without bedrock), with a staircase left along its walls.
  shaft: (a0) => {
    const a = zoned(a0);
    const p = xyz({x: a.x1, y: a.top ?? 80, z: a.z1}), q = xyz({x: a.x2, y: a.bottom ?? -59, z: a.z2});
    const box = {x1: Math.min(p.x, q.x), z1: Math.min(p.z, q.z), x2: Math.max(p.x, q.x), z2: Math.max(p.z, q.z), top: Math.max(p.y, q.y), bottom: Math.max(-59, Math.min(p.y, q.y))};
    if (box.x2 - box.x1 > 15 || box.z2 - box.z1 > 15 || box.x2 - box.x1 < 2 || box.z2 - box.z1 < 2) throw new Error('a shaft is 3 x 3 to 16 x 16 blocks');
    return box;
  },
  // One road from `origin` (the world's 0 0 0 if not given) to the border or to `length`. `frontier` is the job's note of how far it got.
  highway: (a) => {
    if (!Object.hasOwn(DIRS, a.dir ?? '')) throw new Error('dir must be east, west, south or north');
    return {
      dir: a.dir,
      ...(a.length === undefined ? {} : {length: num(a.length, 1, BORDER_K, 'length')}),
      ...(a.frontier === undefined ? {} : {frontier: num(a.frontier, 0, BORDER_K, 'frontier')}),
      ...(a.origin === undefined ? {} : {origin: xyz(a.origin)}),
    };
  },
  // Mining at one height of a shaft (the shaft job's box and top/bottom): `y` is the tunnels' feet level,
  // `length` the main tunnels (4-64) and `branch` the side branches (0-16) every 3rd block.
  level: (a) => {
    const box = VALIDATE.shaft(a);
    const y = num(a.y, box.bottom + 1, box.top - 1, 'y');
    return {x1: box.x1, z1: box.z1, x2: box.x2, z2: box.z2, top: box.top, y, length: num(a.length ?? 32, 4, 64, 'length'), branch: num(a.branch ?? 8, 0, 16, 'branch')};
  },
  // Walls over the cave openings in the side faces of a box (shaft, base and a margin): two corners and a y range.
  seal: (a0) => {
    const a = zoned(a0);
    const p = xyz({x: a.x1, y: a.y1 ?? -59, z: a.z1}), q = xyz({x: a.x2, y: a.y2 ?? 80, z: a.z2});
    return sealJob.validateBox(p, q);
  },
  // A wall around a shaft (the box of the shaft job), one block outside it on the ground.
  rim: (a) => {
    const box = VALIDATE.shaft(a);
    if (!/^[a-z_]{1,48}$/.test(a.item ?? 'cobblestone_wall')) throw new Error('item must be a block name');
    return {x1: box.x1, z1: box.z1, x2: box.x2, z2: box.z2, top: box.top, item: a.item ?? 'cobblestone_wall'};
  },
  // Blueprint {origin, blocks: [{x,y,z,block}], remove?}; protected areas are
  // checked again when the job runs (the hub and workers may differ).
  build: (a) => {
    const plan = buildJob.validate(a);
    const o = plan.origin;
    return {origin: o, blocks: plan.blocks.map((b) => ({x: b.x - o.x, y: b.y - o.y, z: b.z - o.z, block: b.block})), remove: plan.remove};
  },
  // A Litematica file from STATE_DIR/schematics placed at `origin` (rotation and mirror as Litematica shows
  // them), material taken from `chests` in this order. Protected areas are checked when the job runs.
  schematic: (a) => {
    if (!buildJob.SCHEMATIC_RE.test(a.file || '')) throw new Error('file must be the name of a .litematic file in the schematics folder');
    if (![0, 90, 180, 270].includes(a.rotation ?? 0)) throw new Error('rotation must be 0, 90, 180 or 270');
    if (!['none', 'left_right', 'front_back'].includes(a.mirror ?? 'none')) throw new Error('mirror must be none, left_right or front_back');
    const chests = a.chests ?? [];
    if (!Array.isArray(chests) || chests.length > 64) throw new Error('chests must be a list of at most 64 x,y,z');
    // substitute: block -> block of the same shape the bots can make more cheaply, e.g. smooth_stone -> cobblestone
    // (an iron farm's 1676 smooth stone are 3352 smelts, 2026-10-15). Names only; the block states carry over.
    const subs = a.substitute ?? {};
    if (!subs || typeof subs !== 'object' || Array.isArray(subs) || Object.keys(subs).length > 16 || !Object.entries(subs).every(([k, v]) => /^[a-z_]{1,48}$/.test(k) && /^[a-z_]{1,48}$/.test(v))) throw new Error('substitute must map at most 16 block names to block names');
    // clearAll (the owner's choice for a site): anything in the site box may be dug, except containers.
    const anySolid = a.anySolid ?? [];
    if (!Array.isArray(anySolid) || anySolid.length > 8 || anySolid.some((n) => !/^[a-z_]{1,48}$/.test(n))) throw new Error('anySolid must be a list of at most 8 block names');
    if (a.tight !== undefined && typeof a.tight !== 'boolean') throw new Error('tight must be true or false');
    if (a.confine !== undefined && typeof a.confine !== 'boolean') throw new Error('confine must be true or false');
    if (a.digInside !== undefined && typeof a.digInside !== 'boolean') throw new Error('digInside must be true or false');
    return {file: a.file, origin: xyz(a.origin || {}), rotation: a.rotation ?? 0, mirror: a.mirror ?? 'none', chests: chests.map(xyz), ...(a.store ? {store: xyz(a.store)} : {}), ...(a.tight ? {tight: true} : {}), ...(anySolid.length ? {anySolid: [...new Set(anySolid)]} : {}), ...(a.clearAll === true ? {clearAll: true} : {}), ...(a.digInside === true ? {digInside: true} : {}), ...(a.confine === true ? {confine: true} : {}), ...(Object.keys(subs).length ? {substitute: {...subs}} : {})};
  },
  // The water and lava sources of that schematic build, poured from buckets once its blocks stand (fluids.js).
  fluids: (a) => VALIDATE.schematic(a),
  // The materials for that schematic build, made into `store` (the build's chests are counted too).
  produce: (a) => ({...VALIDATE.schematic(a), store: xyz(a.store || {})}),
  // N of any item, by whatever way the game offers (acquire.js): the plan is worked out, not described.
  get: (a) => {
    if (!/^[a-z_]{1,48}$/.test(a.item || '')) throw new Error('item must be an item name like iron_pickaxe');
    // total: `count` in hand in all (a delivery counts what the bot carries), else `count` more than it holds.
    if (a.total !== undefined && typeof a.total !== 'boolean') throw new Error('total must be true or false');
    return {item: a.item, count: num(a.count ?? 1, 1, 256, 'count'), ...(a.total ? {total: true} : {})};
  },
  // Kill (shear) `count` animals of one kind within `radius` of x,y,z and pick the drops up.
  hunt: (a) => {
    if (!Object.hasOwn(huntJob.ANIMALS, a.animal)) throw new Error(`animal must be one of ${Object.keys(huntJob.ANIMALS).join(', ')}`);
    return {animal: a.animal, count: num(a.count ?? 1, 1, 32, 'count'), ...xyz(a), radius: num(a.radius ?? 24, 4, 64, 'radius')};
  },
  // A bed with its foot at x,y,z and its head one block towards `facing`; sets the spawn point.
  bed: (a) => {
    if (!Object.hasOwn(huntJob.FACING, a.facing)) throw new Error('facing must be north, south, east or west');
    return {...xyz(a), facing: a.facing};
  },
  // The bot's own bed slot in the storage rooms: `slot` 0..13, else x,y,z(,facing), else its place in the crew.
  homebed: (a) => {
    if (a.x !== undefined) {
      const facing = a.facing ?? 'north';
      if (!Object.hasOwn(huntJob.FACING, facing)) throw new Error('facing must be north, south, east or west');
      return {...xyz(a), facing};
    }
    return a.slot === undefined ? {} : {slot: num(a.slot, 0, homebedJob.SLOTS - 1, 'slot')};
  },
  // Plant and chop trees in an area of at most 24 x 24 until stopped; logs go to the supply chest, or to `chest`.
  treefarm: (a) => {
    if (a.sapling && !treeFarmJob.SAPLINGS.includes(a.sapling)) throw new Error(`sapling must be one of ${treeFarmJob.SAPLINGS.join(', ')}`);
    return {...treeFarmJob.farmBox(zoned(a)), ...(a.chest ? {chest: xyz(a.chest)} : {}), ...(a.sapling ? {sapling: a.sapling} : {})};
  },
  // Keep a wheat field of at most 9 x 9 going until stopped: harvest, till, plant, bake bread, hand it in at the base chest.
  wheatfarm: (a) => {
    const box = wheatFarmJob.farmBox(zoned(a));
    if (a.y != null) box.y = num(a.y, -64, 320, 'y'); // ground level to search around; default is the supply chest's y
    if (a.fields == null) return box;
    if (!Array.isArray(a.fields) || !a.fields.length || a.fields.length > wheatFarmJob.MAX_FIELDS) throw new Error(`fields must be a list of 1 to ${wheatFarmJob.MAX_FIELDS} fields`);
    return {...box, fields: a.fields.map((f) => wheatFarmJob.farmBox(f))};
  },
  // Keep a farm of at most 16 x 16 with carrots, potatoes, beetroot or sugar cane going until stopped.
  cropfarm: (a) => {
    const box = wheatFarmJob.farmBox(zoned(a), {max: 16, what: 'farm'});
    if (!Object.hasOwn(cropFarmJob.CROP_KINDS, a.crop ?? '')) throw new Error(`crop must be one of ${Object.keys(cropFarmJob.CROP_KINDS).join(', ')}`);
    box.crop = a.crop;
    if (a.y != null) box.y = num(a.y, -64, 320, 'y'); // ground level to search around; default is the supply chest's y
    return box;
  },
  // Tend a pen of at most 16 x 16 until stopped: breed, shear, cull above 8 per kind, hand the drops in.
  animalfarm: (a) => {
    const box = wheatFarmJob.farmBox(zoned(a), {max: 16, what: 'pen'});
    if (a.y != null) box.y = num(a.y, -64, 320, 'y'); // ground level of the gates; default is the supply chest's y
    return box;
  },
  say: (a) => {
    const text = String(a.text ?? '').trim();
    if (!text || text.length > 200) throw new Error('text must be 1..200 characters');
    if (text.startsWith('/')) throw new Error('commands are not allowed');
    return {text};
  },
};

class Cancelled extends Error {}

const at = (c) => `${Math.round(c.x)} ${Math.round(c.y)} ${Math.round(c.z)}`;
// "the supply chest" when x,y,z is the configured one, else the coordinates.
const place = (r, c) => (r.supplyChest && r.supplyChest.x === c.x && r.supplyChest.y === c.y && r.supplyChest.z === c.z ? 'the supply chest' : at(c));
const chatLabel = (j) => owner.chatLabel(j, jobLabel(j));
const jobLabel = (j) => `${j.type} ${Object.values(j.args).map((v) => (Array.isArray(v) ? `${v.length} blocks` : v && typeof v === 'object' ? `at ${at(v)}` : v)).join(' ')}`;

class BotRunner {
  constructor(name, {host, port, log, world, protectedAreas = [], supplyChest = null, loginSeed = null, hostLabel = '', onEvent = null, ownerUuids = []}) {
    this.name = name;
    this.onEvent = onEvent; // (bot, kind, text) -> dashboard event log
    this.dead = false;
    this.hits = []; // {t, by}: who hurt this bot lately, for the death line
    this.angry = new Set(); // ids of the mobs that hurt it: a neutral one (enderman) is a threat from then on (combat.js provoked)
    this.deathSpots = []; // {x, z, t} of its deaths in the last 24 h (graves.js repeatDeath, deathAvoid)
    this.acquireFailed = new Map(); // acquire.js method key -> until: the "get" job leaves that way out meanwhile
    this.skip = new Map(); // block key -> time until which collect() leaves it alone
    this.unreached = new Map(); // block key -> {n: walks there that failed, t: the last}: the next wait doubles
    this.conflicts = {n: 0, at: 0};
    this.hostLabel = hostLabel; // machine this bot runs on, shown in the dashboard
    this.lastSeen = 0;
    this.world = world;
    this.combat = {busy: false, epoch: 0}; // replaced by a Combat per connection
    this.host = host;
    this.protectedAreas = protectedAreas;
    this.corners = new misa.Corners(); // per player: the "ecke" orders of the building words
    this.supplyChest = supplyChest;
    this.pillars = new Map(); // blocks placed to climb to logs (pillars.js), dug back down by unpillar()
    this.stray = new Map(); // scaffold a death or disconnect left standing: dug by clearStray when a later job ends near it
    // Both outlive a restart (a deploy restarts every worker) in the schematic dir, the one a worker can write too.
    this.scaffoldFile = process.env.SCHEMATIC_DIR || process.env.STATE_DIR ? require('node:path').join(SCHEMATIC_DIR, `.scaffold-${name}.json`) : null;
    if (this.scaffoldFile) {
      try { pillars.restore(this.stray, JSON.parse(require('node:fs').readFileSync(this.scaffoldFile, 'utf8'))); } catch {} // none saved yet
      setInterval(() => this.saveScaffold(), 10000).unref(); // shortcut: a restart loses the last 10 s of records; save on each record if that shows
    }
    // VeloAuth account password, derived per bot from a shared seed.
    this.password = loginSeed ? require('node:crypto').createHash('sha256').update(`${loginSeed}:${name}`).digest('hex').slice(0, 32) : null;
    this.port = port;
    this.log = log;
    this.bot = null;
    this.online = false;
    this.queue = [];
    this.current = null;
    this.trace = new BotTrace();
    this.moves = {pullbacks: new HourCounter(), noPath: new HourCounter(), stalls: new HourCounter()}; // per hour, for the bot screen
    this.lastError = '';
    this.backoff = BACKOFF_START;
    this.timer = null;
    this.stopped = false; // process shutdown
    this.jobSeq = 0;
    this.ownerUuids = ownerUuids;
    this.chatJobs = new Set(); // in-game orders whose outcome is whispered back to the player who gave it
    this.strangerOrders = 0;
    this.rolesFile = process.env.STATE_DIR ? require('node:path').join(process.env.STATE_DIR, 'roles.json') : null;
    this.role = owner.loadRole(this.rolesFile, name);
    this.prefsFile = process.env.STATE_DIR ? require('node:path').join(process.env.STATE_DIR, 'prefs.json') : null;
    this.prefs = loadPrefs(this.prefsFile, name);
    // gapMs 3 s: Ingame.say replaces a waiting line within its 2 s gap and worker lines arrive in 1 s status frames, so lines 2 s apart can race and lose "fertig"; 3 s stays 3 s after the rounding.
    this.say = owner.makeSayer((text) => { if (this.answerTo) this.emit('say', `${this.answerTo}: ${text}`); }, {queue: true, gapMs: 3000}); // the hub tells it over the console: Paper rejects the bots' /tell (unsigned command)
  }

  // Every area the hub knows (allAreas) minus those that name this bot (misa.js): consumers read only this view.
  get protectedAreas() { return misa.forBot(this.allAreas, this.name); }
  set protectedAreas(v) { this.allAreas = v; }

  // lastError lives in the trace so the debug panel knows when it happened.
  get lastError() {
    return this.trace.error?.message || '';
  }

  set lastError(v) {
    this.trace.setError(v);
  }

  // Back in the game: the kick that took it out is no problem any more.
  kickOver() {
    if (this.lastError.startsWith('kicked: ')) this.lastError = '';
  }

  start() {
    this.schedule(0);
  }

  // Scaffold the bot could not dig down before it lost the world (death, dimension change, disconnect): say where it stands.
  reportScaffold() {
    const left = pillars.take(this.pillars);
    for (const c of left) pillars.record(this.stray, c.x, c.y, c.z, c.name); // keep them, don't abandon: a later job end near here digs them (clearStray)
    if (left.length) this.emit('info', `scaffold left standing: ${left.length} blocks: ${left.slice(0, 20).map((c) => `${c.x} ${c.y} ${c.z} ${c.name}`).join(', ')}`);
  }

  // The scaffold records as a file (read back into stray by the constructor), written only when they changed.
  saveScaffold() {
    // `pillar` lets the hub tell a worker bot's own pillar cells from its stray ones (/api/scaffold, K22); restore ignores it.
    const text = JSON.stringify([...[...this.pillars.values()].map((c) => ({...c, pillar: true})), ...this.stray.values()]);
    if (!this.scaffoldFile || text === this.scaffoldSaved) return;
    const fs = require('node:fs');
    try {
      fs.writeFileSync(`${this.scaffoldFile}.tmp`, text);
      fs.renameSync(`${this.scaffoldFile}.tmp`, this.scaffoldFile);
      this.scaffoldSaved = text;
    } catch {} // a full disk costs only the cleanup, never the bot
  }

  emit(kind, text, jobId, chatText = text) { // text is the English log line; chatText what the player hears
    // Without this a player hears only "ok" and must guess whether the order worked (guest bot, 2026-10-29).
    if (['done', 'fail', 'stop'].includes(kind) && this.chatJobs.delete(jobId)) this.say(`${{done: 'fertig', fail: 'Problem', stop: 'gestoppt'}[kind]}: ${chatText}`);
    try {
      this.onEvent?.(this.name, kind, text, jobId);
    } catch {}
  }

  bindOwner(bot) {
    if (!this.ownerUuids.length) return;
    bot.on('message', (msg, position, sender, verified) => {
      if (bot !== this.bot) return;
      // The main server sends the chat type's English text, not its key ("<%s> %s"): no bot ever answered
      // the owner there (probe, 2026-10-15). Both forms count.
      const whisper = WHISPER_TYPES.has(msg.translate);
      if (!whisper && !CHAT_TYPES.has(msg.translate)) return;
      const text = msg.with?.[1]?.toString();
      if (text === undefined) return;
      const order = owner.parseOrder(text, this.name, {whisper});
      if (!order) return;
      if (!owner.isOwnerMessage({sender, position, verified}, this.ownerUuids)) { this.strangerOrders++; return; }
      const player = Object.values(bot.players || {}).find((p) => owner.isOwnerMessage({sender: p.uuid, position: 'chat'}, [sender]));
      const name = player?.username;
      if (!name || !/^\w{1,16}$/.test(name)) return;
      this.answerTo = name;
      let jobId;
      try {
        let command = owner.translate(order.words, {owner: name, ownerPos: player.entity?.position || null});
        command = this.builderOrder(command, player, name);
        if (command.unknown) { this.say(owner.HELP); return; }
        if (command.help) { this.say(owner.HELP2); return; }
        const now = command.now;
        const job = command.type ? command : now;
        if (job?.type === 'trade') { // every bot trades in its own hall, else Misa's
          const hall = this.tradeHalls?.[this.name.toLowerCase()] || this.tradeHalls?.misa;
          if (!hall) throw new Error('keine Handelshalle');
          const chest = this.prefs.chest;
          // The hall built into trade.js ({}) takes its emerald chest as x y z: the validator keeps `stores` only with a `hall`.
          job.args = {...job.args, ...hall, ...(chest ? {sticksFirst: chest, ...(hall.hall ? {stores: [chest]} : chest)} : {})};
        }
        let wait = 0, queued = null;
        if (job) {
          if (!this.online || this.dead) throw new Error(this.dead ? 'bot is dead' : 'bot is offline');
          VALIDATE[job.type](job.args); // refuse before touching the queue
          jobId = this.jobSeq + 1;
          this.chatJobs.add(jobId);
          wait = this.chatEnqueue(job.type, job.args, {now: !!now});
          if (!wait && jobId !== this.current?.id && !this.queue.some((j) => j.id === jobId)) { // a duplicate area order: enqueue dropped it
            this.chatJobs.delete(jobId);
            this.say('ok: läuft schon');
            return;
          }
        } else if (command.stop || command.stopAll) {
          const next = this.queue[0];
          if (command.stopAll) this.enqueue('stop');
          else { this.stoppedAt = Date.now(); this.cancel(); }
          queued = command.stopAll ? 'alles gestoppt' : next ? `abgebrochen, weiter mit ${chatLabel(next)}` : 'bleibe stehen';
        } else if (command.queue) {
          const q = command.queue, n = q.remove ?? q.first;
          if (q === 'list') queued = this.queue.length ? this.queue.slice(0, 5).map((j, i) => `${i + 1} ${chatLabel(j)}`).join(', ') : 'leer';
          else if (!(n >= 1 && n <= this.queue.length)) throw new Error(`nur ${this.queue.length} in der Liste`);
          else {
            const [j] = this.queue.splice(n - 1, 1);
            if (q.first) { this.queue.unshift(j); queued = `als nächstes: ${chatLabel(j)}`; }
            else { this.chatJobs.delete(j.id); queued = `weg: ${chatLabel(j)}`; }
          }
        } else if (command.verbose !== undefined) {
          savePrefs(this.prefsFile, this.name, {verbose: command.verbose}); this.prefs.verbose = command.verbose;
          queued = command.verbose ? 'laut' : 'leise';
        } else if (command.chest) {
          const c = this.setChest(bot, player, command.chest);
          queued = `Kiste: ${c.x} ${c.y} ${c.z}`;
        } else if (command.keep) {
          const {item, count} = command.keep;
          if (!bot.registry.itemsByName[item]) throw new Error(`kenne ${item} nicht`);
          const keep = {...this.prefs.keep, [item]: count};
          if (!count) delete keep[item];
          savePrefs(this.prefsFile, this.name, {keep}); this.prefs.keep = keep;
          queued = count ? `behalte ${count} ${item}` : `behalte ${item} nicht mehr`;
        } else if (command.role) { owner.saveRole(this.rolesFile, this.name, command.role); this.role = command.role; }
        const s = command.status && this.snapshot();
        const statusLine = s && `Leben ${s.health}, Essen ${s.food}, ${s.job ? (this.current ? chatLabel(this.current) : s.job.label || '').slice(0, 24) + (s.job.total > 0 ? ` ${Math.round(100 * s.job.done / s.job.total)}%` : '') : 'frei'}, Liste ${this.queue.length}, Inventar ${Math.round(100 * (36 - (s.freeSlots ?? 36)) / 36)}%, Kiste ${this.prefs.chest ? 'ja' : 'nein'}`;
        const receipt = wait ? `kommt dran, Platz ${wait}` : command.receipt ?? statusLine ?? queued ?? (command.role ? `Rolle ${command.role}` : {come: 'komme', follow: 'folge dir', guard: 'halte Wache', mine: 'sammle', chop: 'hole Holz', give: 'bringe dir alles', clear: 'baue ab', schematic: 'baue'}[job?.type] ?? 'verstanden');
        if (!job || wait) this.say(`ok: ${receipt}`); // a job that starts at once is acknowledged by its start line
      } catch (e) {
        this.chatJobs.delete(jobId);
        this.say(`geht nicht: ${e.message}`);
      }
    });
  }

  // Remember the chest (chat `kiste` and the setchest job): the bot's own chest, where it empties itself after work.
  setChest(bot, player, spot, trusted) {
    const c = this.ownChest(bot, player, spot, trusted);
    savePrefs(this.prefsFile, this.name, {chest: c}); this.prefs.chest = c;
    this.unreachableChests?.delete(`${c.x},${c.y},${c.z}`); // a chest set again (path cleared) is tried at once
    return c;
  }

  // The block for `kiste`: the one the player looks at, or the one at x y z. Throws the German reason.
  // A guest may pick any chest it stands at: the main base around spawn is shared (Misa keeps her store there).
  ownChest(bot, player, spot, trusted = false) {
    const box = /^(chest|trapped_chest|barrel)$/;
    if (spot === 'look') {
      if (!player.entity) throw new Error('ich sehe dich nicht');
      const b = bot.blockAtEntityCursor(player.entity);
      if (!b || !box.test(b.name)) throw new Error('schau auf eine Kiste');
      const p = b.position;
      return {x: p.x, y: p.y, z: p.z};
    }
    // trusted (the staff's gaze, checked in botui-jobs): an unloaded chunk is accepted; typed numbers must be seen.
    const b = bot.blockAt(new (require('vec3').Vec3)(spot.x, spot.y, spot.z));
    if (!b && !trusted) throw new Error(`zu weit weg: ${spot.x} ${spot.y} ${spot.z}`);
    if (b && !box.test(b.name)) throw new Error(`keine Kiste bei ${spot.x} ${spot.y} ${spot.z}`);
    return {x: spot.x, y: spot.y, z: spot.z};
  }

  // Misa's words (misa.js): "ecke" notes the block the player stands on, "abbau" and "bau" become a clear or schematic
  // job. The area rule is checked here for the answer and again when the job runs.
  builderOrder(command, player, who) {
    if (!command.corner && !command.clear && !command.build) return command;
    const p = player.entity?.position;
    if (!p) throw new Error('ich sehe dich nicht');
    const here = {x: Math.floor(p.x), y: Math.floor(p.y) - 1, z: Math.floor(p.z)};
    if (command.corner) return {receipt: `Ecke ${this.corners.set(who, here)}: ${here.x} ${here.y} ${here.z}`};
    if (command.clear) {
      const box = this.corners.box(who);
      const bad = misa.boxRule(this.allAreas, this.name, box);
      if (bad) throw new Error(bad);
      return {type: 'clear', args: box};
    }
    const want = `${command.build.name.replace(/\.litematic$/i, '')}.litematic`.toLowerCase();
    let file;
    try { file = require('node:fs').readdirSync(this.schematicDir || SCHEMATIC_DIR).find((f) => f.toLowerCase() === want); } catch {}
    if (!file || !buildJob.SCHEMATIC_RE.test(file)) throw new Error(`kenne ${command.build.name} nicht`);
    if (!this.allAreas.some((a) => a[6]?.includes(this.name))) throw new Error('das liegt nicht ganz in deinem Bereich'); // the whole build is checked when it runs
    const chests = this.bot.findBlocks({point: p, maxDistance: 8, count: 64, matching: (b) => /^(chest|trapped_chest|barrel)$/.test(b?.name)}).map(({x, y, z}) => ({x, y, z}));
    return {type: 'schematic', args: {file, origin: here, rotation: command.build.rotation, chests, confine: true}};
  }

  dropQueue() {
    for (const j of this.queue) if (this.chatJobs.has(j.id)) this.emit('stop', `stopped: ${jobLabel(j)}`, j.id, chatLabel(j));
    this.queue = [];
  }

  // Several bots digging one area refuse each other's blocks all the time;
  // report that as one event per 15 s, not one per refusal.
  conflict() {
    const c = this.conflicts;
    c.n++;
    if (Date.now() - c.at < 15000) return;
    this.emit('claim', `${c.n} block${c.n > 1 ? 's' : ''} skipped: another bot is working on ${c.n > 1 ? 'them' : 'it'}`);
    c.n = 0;
    c.at = Date.now();
  }

  schedule(ms) {
    if (this.stopped) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.connect(), ms + loginDelay());
  }

  connect() {
    if (this.stopped) return;
    this.log(this.name, `connecting to ${this.host}:${this.port}`);
    const bot = mineflayer.createBot({host: this.host, port: this.port, username: this.name, auth: 'offline', version: '26.1', hideErrors: true, fakeHost: process.env.MC_VHOST || undefined}); // MC_VHOST: Velocity forced host (the sandbox)
    this.bot = bot;
    this.bindOwner(bot);
    require('./blocklog').watchBlocks(bot, this.name, (c) => this.world.noteChange?.(c));
    bot.once('spawn', () => guardDigs(this, bot)); // bot.dig exists only once the plugins loaded
    // Idle servants look alive (alive.js).
    bot.once('spawn', () => {
      let aliveState = {}, busyUntil = 0, wetSince = 0;
      const timer = setInterval(() => {
        try {
          if (Date.now() < busyUntil || !this.online || this.dead || this.current || this.queue.length || this.combat?.busy || (this.inShelter() && isNight(bot)) || bot.currentWindow || !bot.entity) return;
          const p = bot.entity.position;
          // Left idle in water it sinks, surfaces for air and sinks again for ever: MisaBot bobbed at 262 61 -10 for
          // an hour (2026-11-07). After 5 s it walks out onto the nearest dry cell, a search every 15 s at most.
          // Wet as the air check counts it: at 262 61 -10 the feet stood in an ocean floor's plants, never "water" (2026-11-07).
          if (!wet(bot.blockAt(p.floored()))) wetSince = 0;
          else if (!wetSince) wetSince = Date.now();
          else if (Date.now() - wetSince > 5000) {
            busyUntil = Date.now() + 15000;
            const land = shore(bot), at = `${Math.floor(p.x)} ${Math.floor(p.y)} ${Math.floor(p.z)}`;
            if (!land) return void this.log(this.name, `idle in water at ${at}: no dry land within 32`);
            this.log(this.name, `idle in water at ${at}: walking out to ${land.position.x} ${land.position.y + 1} ${land.position.z}`);
            bot.pathfinder.goto(new goals.GoalBlock(land.position.x, land.position.y + 1, land.position.z)).catch((e) => this.log(this.name, `could not leave the water: ${e.message}`));
            return;
          }
          const players = Object.values(bot.players).filter((q) => q.username !== bot.username && q.entity).map((q) => ({name: q.username, uuid: q.uuid, ...q.entity.position})); // other bots are not told apart
          const r = aliveStep({me: p, players, owners: this.ownerUuids, now: Date.now(), state: aliveState});
          aliveState = r.state;
          if (r.look) bot.lookAt(new Vec3(r.look.x, r.look.y, r.look.z), true).catch(() => {});
          if (r.sneak) { bot.setControlState('sneak', true); busyUntil = Date.now() + 500; setTimeout(() => { try { bot.setControlState('sneak', false); } catch {} }, 500).unref(); }
          else if (r.aside) {
            const x = Math.floor(p.x) + r.aside.dx, y = Math.floor(p.y), z = Math.floor(p.z) + r.aside.dz;
            const at = (dy) => bot.blockAt(new Vec3(x, y + dy, z));
            if (safeCell(at(-1), at(0), at(1))) {
              busyUntil = Date.now() + 400;
              bot.lookAt(new Vec3(x + 0.5, p.y + 1.6, z + 0.5), true).then(() => { if (!this.current) bot.setControlState('forward', true); setTimeout(() => { try { bot.setControlState('forward', false); } catch {} }, 300).unref(); }).catch(() => {});
            }
          }
        } catch {}
      }, 250);
      timer.unref();
      bot.once('end', () => clearInterval(timer));
    });
    bot.once('spawn', () => { const best = bot.pathfinder.bestHarvestTool; bot.pathfinder.bestHarvestTool = (b) => pathTool(bot, b, best); });
    noRepeatDigListeners(bot);
    bot.loadPlugin(pathfinder);
    useSettledGoto(bot);
    // The bot's own air: mineflayer 4.39 sets bot.oxygenLevel from ANY entity's air_supply, so a swimming sheep or a
    // drowned near three bots sent all three "surfacing" on dry land at once (main server 2026-10-17). Key 1 is the air.
    bot.once('inject_allowed', () => bot._client.on('entity_metadata', ({entityId, metadata}) => {
      if (entityId !== bot.entity?.id) return;
      const a = Array.isArray(metadata) ? metadata.find((m) => m.key === 1) : null;
      if (typeof a?.value === 'number') bot.ownAir = Math.round(a.value / 15);
    }));
    bot.once('inject_allowed', () => bot._client.on('set_passengers', ({entityId, passengers}) => {
      // Mineflayer 4.39 leaves dismounted passengers attached (2026-10-16); run after its plugins.
      const vehicle = bot.entities[entityId];
      if (!vehicle) return;
      vehicle.passengers = vehicle.passengers.filter((e) => {
        if (passengers.includes(e.id)) return true;
        e.vehicle = null;
        return false;
      });
    }));
    // Who hurt it (an arrow counts for its shooter): bot1 died in full iron, "shot by Skeleton", and nothing told
    // what else hit it or what it was doing (main server 2026-10-17).
    bot.on('entityHurt', (e, by) => {
      if (e !== bot.entity) return;
      const now = Date.now();
      const c = bot.controlState || {}, how = [c.sprint && 'sprint', c.jump && 'jump', bot.entity.onGround ? 'ground' : 'air'].filter(Boolean).join('+');
      this.hits = [...this.hits.filter((h) => now - h.t < HITS_MS), {t: now, by: by?.username || by?.name || 'no mob', y: Math.floor(bot.entity.position.y), how}];
      if (by && by.type !== 'player' && by.id !== undefined) this.angry.add(by.id);
    });
    bot.loadPlugin(collectBlock);
    require('./crafting').fixCraftTiming(bot);
    require('./crafting').trackRecipeBook(bot);
    unwedge(bot);
    bot.on('forcedMove', () => { this.trace.correction(); this.moves.pullbacks.add(); });
    const sampler = setInterval(() => {
      this.trace.sample(bot.entity?.position);
      if (this.online) this.lastSeen = Date.now();
    }, SAMPLE_MS);
    sampler.unref();
    bot.once('end', () => clearInterval(sampler));
    let spawnedAt = 0;
    this.combat = new Combat(this);
    bot.once('spawn', () => {
      spawnedAt = Date.now();
      this.online = true;
      this.kickOver();
      const mv = safeMovements(bot, this.protectedAreas, this);
      this.planVeto = false; // a schematic hung on the old connection: these movements have no vetoBreak of its
      bot.pathfinder.setMovements(mv);
      // Armour handed over in game (dropped at the bot's feet) goes on at once: only a digging job's upkeep wore it, and
      // MisaBot carried hers around (2026-11-01).
      bot.on('playerCollect', (collector) => { if (collector === bot.entity) wearArmour(this).catch(() => {}); });
      // Unbounded searches toward buried targets ran the bot process out of
      // memory (2026-10-08); cap planning time and radius.
      bot.pathfinder.thinkTimeout = 4000;
      bot.pathfinder.searchRadius = 80;
      bot.collectBlock.movements = mv;
      this.log(this.name, 'spawned');
      this.emit('connect', 'joined the game');
      this.pump(); // a job kept across a disconnect continues now
    });
    // After a death the next spawn is the respawn; a stale "died" is not an error any more.
    bot.on('spawn', () => {
      if (!this.dead) return;
      this.dead = false;
      if (this.lastError === 'died') this.lastError = '';
      this.emit('respawn', 'respawned');
      this.pump(); // nothing runs while dead
    });
    // VeloAuth holds players without a Minecraft account until /login (or
    // /register the first time). Prompts are matched in English.
    let authed = process.env.BOT_AUTH === 'none'; // validated in config.js
    bot.on('spawn', () => {
      if (!authed && this.password) setTimeout(() => !authed && bot.chat(`/login ${this.password}`), 1500);
    });
    // The holding area sends no normal spawn, so answer its prompts directly.
    bot.on('messagestr', (msg) => {
      // Death messages are only logged, never obeyed.
      const cause = deathCause(this.name, msg);
      if (cause) this.deathCause = {cause, t: Date.now()};
      if (!this.password || authed) return;
      if (/not registered|use \/register/i.test(msg)) bot.chat(`/register ${this.password} ${this.password}`);
      else if (/use \/login|already registered/i.test(msg)) bot.chat(`/login ${this.password}`);
      else if (/logged in successfully|registered successfully|already logged in/i.test(msg)) {
        authed = true;
        this.log(this.name, 'logged in to VeloAuth');
        // VeloAuth picks main when the sandbox is down; ask Velocity for it once on the backend (harmless if there).
        if (process.env.MC_VHOST) setTimeout(() => this.bot === bot && bot.chat('/server sandbox'), 5000);
      } else if (/incorrect password/i.test(msg)) {
        // Retrying cannot fix a wrong password, and VeloAuth then blocks the source IP, which every
        // bot of this container shares (2026-10-10: bot6, registered once by a local stage, locked
        // out the lab crew's address). Give up until mcbots restarts.
        this.lastError = 'VeloAuth: wrong password for this bot name - gave up; unregister the name or rename the bot, then restart mcbots';
        this.log(this.name, this.lastError);
        this.shutdown();
      }
    });
    bot.on('entityGone', (e) => this.world.forgetMob(e.id));
    bot.on('death', () => this.onDeath(bot));
    bot.on('error', (e) => {
      this.lastError = String(e.message || e);
      this.log(this.name, `error: ${this.lastError}`);
    });
    bot.on('kicked', (reason) => {
      this.lastError = `kicked: ${typeof reason === 'string' ? reason : JSON.stringify(reason)}`.slice(0, 300);
      this.log(this.name, this.lastError);
      if (/too fast|throttl/i.test(this.lastError)) this.backoff = Math.max(this.backoff, 30000);
    });
    bot.on('blockUpdate', (o, n) => { if (n) { if (this.pillars.size) pillars.changed(this.pillars, n.position.x, n.position.y, n.position.z, o?.name, n.name); if (this.stray.size) pillars.changed(this.stray, n.position.x, n.position.y, n.position.z, o?.name, n.name); } }); // a player's change drops the cell from both
    bot.on('respawn', () => this.reportScaffold()); // another dimension or a new life: the old cells are not ours to dig any more
    bot.once('end', (why) => {
      this.reportScaffold();
      this.online = false;
      this.dead = false;
      this.shelterAt = null;
      if (spawnedAt) this.emit('disconnect', `left the game (${why})`); // failed connection attempts are not news
      this.combat.stop();
      const was = this.current && !this.current.cancelled && !ENDED.has(this.current.status) ? this.current : null; // a job the user stopped stays stopped
      this.cancel();
      this.resumeLater(was, 'disconnected');
      this.bot = null;
      if (spawnedAt && Date.now() - spawnedAt > 60000) this.backoff = BACKOFF_START;
      const wait = this.backoff;
      this.backoff = Math.min(this.backoff * 2, BACKOFF_CAP);
      this.log(this.name, `disconnected (${why}); reconnect in ${Math.round(wait / 1000)}s`);
      this.schedule(wait);
    });
    // Chat is never a command source: no 'chat'/'whisper' listeners exist.
  }

  shutdown() {
    this.stopped = true;
    clearTimeout(this.timer);
    this.dropQueue();
    this.cancel();
    this.bot?.quit();
  }

  // ---- jobs ----
  // replace: drop the queue and the running job first, so a click means "do
  // this now" instead of waiting behind earlier clicks.
  // first: the job goes ahead of the running one, which is interrupted and goes on afterwards (as after a death).
  enqueue(type, args = {}, {replace = false, first = false, at, noFar = false} = {}) {
    if (type === 'setchest') { // first, so replace never comes with it: it only stores a prefs entry and takes effect at once, whatever runs
      if (!this.online) throw new Error('ist nicht online');
      const c = this.setChest(this.bot, null, VALIDATE.setchest(args), true);
      this.emit('info', `Kiste: ${c.x} ${c.y} ${c.z}`);
      return;
    }
    if (replace && type !== 'stop' && type !== 'remove') {
      this.dropQueue();
      this.stoppedAt = Date.now();
      this.cancel();
    }
    if (type === 'stop') {
      this.dropQueue();
      this.stoppedAt = Date.now(); // the plan must not count a stopped chain as finished (Codex R6-6)
      this.cancel();
      return;
    }
    if (type === 'remove') {
      this.queue = this.queue.filter((j) => j.id !== Number(args.id)); // queued jobs only; "stop" ends the running one
      return;
    }
    if (!VALIDATE[type]) throw new Error(`unknown job type: ${type}`);
    const job = {id: ++this.jobSeq, type, args: VALIDATE[type](args), status: 'queued'};
    if (noFar) job.noFar = true; // the keeper's small fetches stay near the base (bot1 hunted 12 logs 600 blocks north, at an ocean monument: 40 deaths, 2026-11-09)
    // An area job the bot already runs or has queued is not queued again: bot2's agent ordered the same shaft
    // four more times while the first one ran, and every run walks all its layers again (lab, 2026-10-13).
    const same = (j) => j && j.type === type && JSON.stringify(j.args) === JSON.stringify(job.args);
    // A run just cancelled by this very order (replace) is no duplicate: the same farm ordered again stopped and
    // then dropped, and the bot stood idle (sandbox, 2026-10-16).
    if (AREA_JOBS.has(type) && ((same(this.current) && !this.current.cancelled) || this.queue.some(same))) return;
    if (this.queue.length >= MAX_QUEUE) throw new Error('Warteschlange voll');
    if (first) {
      const was = this.current && !this.current.cancelled && !ENDED.has(this.current.status) ? this.current : null;
      this.cancel();
      this.resumeLater(was, type);
      this.queue.unshift(job);
      // gear and loot come back first: an order must not strip them (rearm after a death, grave), and they are quick
      if (was && ['rearm', 'grave'].includes(was.type)) this.queue.unshift({...was, status: 'queued', cancelled: false});
    } else if (at !== undefined) this.queue.splice(at, 0, job);
    else this.queue.push(job);
    this.pump();
  }

  // In-game orders queue up. Player orders beat self-chosen work: come/follow/guard/give, `jetzt`, or any order while an
  // open-ended or non-chat job runs go first (the running job resumes after); the rest append, but before the first queued
  // open-ended or non-chat job so that one never blocks them. Returns the queue place (1-based) when the order must wait, else 0.
  chatEnqueue(type, args, {now = false} = {}) {
    const open = (j) => ['follow', 'guard', 'shift'].includes(j.type) || (j.type === 'trade' && !j.args.minutes && !j.args.target);
    const blocks = (j) => open(j) || !this.chatJobs.has(j.id);
    const running = this.current && !this.current.cancelled ? this.current : null;
    const first = now || ['come', 'follow', 'guard', 'give'].includes(type) || !!(running && blocks(running));
    const busy = !!running || this.queue.length > 0;
    const at = this.queue.findIndex(blocks);
    const id = this.jobSeq + 1;
    this.enqueue(type, args, first ? {first: true} : at < 0 ? {} : {at});
    const place = this.queue.findIndex((j) => j.id === id);
    return !first && busy && place >= 0 ? place + 1 : 0;
  }

  // The bot's 'death' event (a method so the self-check can call it).
  onDeath(bot) {
    const doing = this.activity(); // before `dead`, which hides it
    this.dead = true;
    this.shelterAt = null;
    this.lastError = 'died';
    const p = bot.entity?.position;
    const why = this.deathCause && Date.now() - this.deathCause.t < 5000 ? `: ${this.deathCause.cause}` : '';
    this.deathCause = null;
    // How far it fell and whether the server pulled it back: the tower falls of 2026-11-17 left neither.
    const top = Math.max(...this.trace.positions.filter((q) => Date.now() - q.t < 10000).map((q) => q.y));
    const pulls = this.trace.recentCorrections();
    const fall = `${p && top - p.y > 3 ? `, highest y ${Math.floor(top)} in 10 s` : ''}${pulls ? `, ${pulls} pullbacks` : ''}`;
    this.emit('death', `died${p ? ` at ${Math.round(p.x)} ${Math.round(p.y)} ${Math.round(p.z)}` : ''}${why}${fall}${hitsNote(this.hits, doing)}`);
    if (p && /drown/.test(why)) noteDrowning(this, p);
    this.hits = [];
    this.angry.clear();
    const now = Date.now();
    const earlier = gravesJob.recentDeaths(this.deathSpots, now);
    const near = gravesJob.deathsNear(earlier, p, now);
    this.deathSpots = p ? [...earlier, {x: Math.floor(p.x), z: Math.floor(p.z), t: now}] : earlier;
    const was = this.current && !this.current.cancelled && !ENDED.has(this.current.status) ? this.current : null; // a job the user stopped stays stopped
    this.cancel();
    // A second death at the same place: no grave trip and no resumed job walk back there (bot1, 40 deaths at a monument, 2026-11-09).
    if (near) this.emit('alert', `left the grave at ${Math.round(p.x)} ${Math.round(p.y)} ${Math.round(p.z)}, ${near + 1} deaths there within 24 h${was ? `; ${was.type} not resumed` : ''}`);
    else this.resumeLater(was, 'died');
    // Re-equip at the armoury (else the supply chest) first thing after respawning; `nearest`: a bot that wakes at the old
    // beds by the supply chest re-arms there instead of walking 200 blocks unarmed (spec 2026-11-15-castle-armoury).
    const gp = gearPoint(this);
    if (gp) this.queue.unshift({id: ++this.jobSeq, type: 'rearm', args: {...gp, nearest: true}, status: 'queued'});
    // ... and then fetch the loot from the grave AxGraves made, before the interrupted job goes on.
    let spot = gravesJob.graveAfterDeath({pos: p, dim: bot.game?.dimension, chest: this.supplyChest, areas: this.protectedAreas, jobType: this.current?.type, queued: this.queue, deaths: earlier, now});
    // Not back into the mobs that killed it while three or more are still there (a fit bot handles one or two): bot19 walked back
    // at dawn and a creeper got it too (2026-11-19 02:51).
    const mobs = spot ? (this.world?.hostilesNear(p.x, p.z, normDim(bot.game?.dimension), 16, p.y) || []).filter((m) => !NO_FIGHT.has(m.type)).length : 0;
    if (mobs >= 3) { this.emit('alert', `left the grave at ${spot.x} ${spot.y} ${spot.z}: ${mobs} mobs there`); spot = null; }
    if (spot && !awayFromDrownings(this.world, now)(spot)) { this.emit('alert', `left the grave at ${spot.x} ${spot.y} ${spot.z}: a bot drowned there`); spot = null; }
    // GRAVES=none (the sandbox has no AxGraves): the loot lies on the ground there, so pick it up instead.
    if (spot && process.env.GRAVES === 'none') this.queue.splice(1, 0, {id: ++this.jobSeq, type: 'tidy', args: {x: spot.x, y: spot.y, z: spot.z, radius: 8}, status: 'queued'});
    else if (spot) this.queue.splice(1, 0, {id: ++this.jobSeq, type: 'grave', args: spot, status: 'queued'});
  }

  cancel() {
    this.cancelEpoch = (this.cancelEpoch || 0) + 1; // guardDigs: an equip that began before this must not go on to dig or place
    if (this.current) this.current.cancelled = true;
    const b = this.bot;
    try {
      b?.pathfinder?.stop();
      b?.pathfinder?.setGoal(null); // stop() alone is ignored while no path is active, and goto() then never settles
      b?.collectBlock?.cancelTask().catch(() => {});
      b?.stopDigging?.();
    } catch {}
  }

  inShelter() { return inShelter(this); }

  // A job cut short by a death or a disconnect goes back to the front of the
  // queue (after the re-arm), keeps its progress (job.collected) and walks back
  // to where it was working first. A job that keeps killing the bot is dropped.
  resumeLater(j, why) {
    if (!j || !RESUMABLE.has(j.type)) return;
    j.interrupted = true;
    const n = (j.interruptions || 0) + (why === 'died' ? 1 : 0); // only deaths count; a disconnect (Paper restart, kick) or an order of the player never gives a job up (BOTS-1-5)
    if (n > MAX_INTERRUPTIONS) {
      this.emit('fail', `gave up: ${jobLabel(j)} (${why} ${n} times)`, j.id, `${chatLabel(j)}: zu oft unterbrochen`);
      return;
    }
    const area = j.t?.area || j.startPos;
    this.queue.unshift({...j, status: 'queued', cancelled: false, interrupted: false, interruptions: n, resume: area || true, t: undefined});
  }

  // The floor under the supply chest and the cells next to it (where bots stand) hold the base up: no
  // job removes them (Codex R4-3).
  supportsChest(x, y, z) {
    const c = this.supplyChest;
    return !!c && y === c.y - 1 && Math.abs(x - c.x) <= 1 && Math.abs(z - c.z) <= 1;
  }

  // Cells no dig may remove, whoever asks (digAt, a walk, the pathfinder): the chest's floor and the
  // stair steps of the running shaft (Codex R4-3, R4-4).
  reserved(x, y, z) {
    return this.supportsChest(x, y, z) || !!this.keepCells?.has(`${x},${y},${z}`) || !!this.world?.stepHeldByOther?.(this.name, x, y, z); // ... and every other bot's (Codex R6-1)
  }

  async pump() {
    if (this.current || !this.queue.length) return;
    if (this.dead) return; // the respawn handler pumps again
    if (!this.online) return; // queued jobs (grave, orders) wait for the reconnect, the spawn handler pumps again
    const job = (this.current = this.queue.shift());
    job.status = 'running';
    this.digOnly = ['excavate', 'clear', 'part', 'shaft', 'level', 'treefarm', 'wheatfarm', 'cropfarm'].includes(job.type) ? NATURAL : null; // the walk to the room may dig natural ground only (Codex R3-1); a farm walk never digs logs or leaves (R5-2)
    this.digBox = ['treefarm', 'wheatfarm', 'cropfarm'].includes(job.type) ? job.args : null; // ... and only inside the farm box
    job.startedAt = Date.now();
    job.progress = '';
    job.t = {doing: '', done: 0, total: 0, open: false}; // live detail; sub-jobs share it through the prototype
    const p = this.bot?.entity?.position;
    job.startPos ||= p ? {x: Math.round(p.x), y: Math.round(p.y), z: Math.round(p.z)} : null;
    this.emit('job', `${job.resume ? 'resumed' : 'started'}: ${jobLabel(job)}`);
    let ticker = null;
    if (this.chatJobs.has(job.id)) {
      this.say(`${job.resume ? 'weiter' : 'start'}: ${chatLabel(job)}`);
      let step = 0;
      ticker = setInterval(() => { // verbose is read at each tick, so laut during a job takes effect
        const s = Math.floor(job.t.total > 0 ? 10 * job.t.done / job.t.total : 0);
        if (s > step && s < 10 && this.prefs.verbose) this.say(`${chatLabel(job)} ${(step = s) * 10}%`);
      }, this.progressEveryMs ??= 10000);
      ticker.unref();
    }
    try {
      if (!this.online) throw new Error('bot is offline');
      if (job.resume) {
        const at = job.resume;
        job.resume = null;
        if (walksBack(job, at) && awayFromDrownings(this.world)(at)) { // not back into the water a bot drowned in
          try {
            await goNear(this, job, at.x, at.y, at.z, 6, {doing: 'returning to the job area'});
          } catch (e) {
            if (job.cancelled) throw e; // a stop wins; a failed walk back just starts from here
          }
        }
      }
      for (let tries = 0; ; tries++) {
        const epoch = this.combat.epoch;
        try {
          await JOBS[job.type](this, job);
          break;
        } catch (e) {
          // Combat took over the pathfinder mid-job (retreat / creeper): wait
          // until calm, then resume instead of failing.
          if (job.cancelled || this.combat.epoch === epoch || tries >= 5) throw e;
          await waitCalm(this, job);
        }
      }
      job.status = job.cancelled ? 'stopped' : 'done';
      // The board (board.js) learns a part finished from this: a part done between two of its ticks was never seen running.
      if (job.status === 'done') this.lastDone = {label: jobLabel(job), t: Date.now()};
    } catch (e) {
      job.status = job.cancelled ? 'stopped' : 'failed';
      if (!job.cancelled) {
        this.lastError = `${job.type}: ${e.message}`;
        this.log(this.name, this.lastError);
      }
    }
    clearInterval(ticker);
    // With the leftovers remembered across restarts (pillars.js restore) these walks head for old dirt round a tower
    // and could tunnel its finished walls on the way (main server 2026-11-18): natural ground only, the rest waits.
    this.digOnly = TIDY_DIG;
    // Nor does it place a block: bot2's unpillar climbed its own 40-high pillar again and the next job started up there (K15, 2026-11-19).
    this.noPlace = true;
    // Nor does it climb: no higher than 2 above where the job ended, never onto its own scaffold (safeMovements). bot21 walked
    // up its old dirt at the outpost to y 79 and dropped into the open shaft top (K24, main server 2026-11-20).
    this.tidyTop = this.bot?.entity ? Math.floor(this.bot.entity.position.y) + 2 : null;
    // A few of the floating leftovers an earlier death or failed dig left within reach, so the world tidies as the bots
    // work; first, so a pillar this job end fails to dig waits for a later one instead of a second try from the same spot.
    if (!job.cancelled && this.online) await clearStray(this, job).catch(() => {});
    // Pillars the job left in the open come down before the next one (its own, unchanged ones only; pillars.js).
    if (!job.cancelled && this.online) await unpillar(this, job).catch(() => {});
    const took = Math.round((Date.now() - job.startedAt) / 1000);
    const count = job.type === 'trade' && job.progress ? `, ${job.progress}` : ''; // chat lines of a trade carry its emeralds
    if (job.interrupted) this.emit('info', `interrupted: ${jobLabel(job)} (it continues after the respawn/reconnect)`);
    else if (job.status === 'done') this.emit('done', `finished: ${jobLabel(job)}${job.noop ? ' - already complete' : ''} (${took} s)`, job.id, `${chatLabel(job)}, ${job.noop ? 'war schon erledigt' : took < 60 ? `${took} s` : `${Math.round(took / 60)} min`}${count}`);
    else if (job.status === 'stopped') this.emit('stop', `stopped: ${jobLabel(job)}`, job.id, `${chatLabel(job)}${count}`);
    else { const why = this.lastError.replace(/^\w+: /, ''); this.emit('fail', `${/of a far search heading|and no walkable heading$/.test(why) ? 'gave up' : 'failed'}: ${jobLabel(job)} - ${why}`, job.id, `${chatLabel(job)}: ${owner.germanReason(why)}`); }
    this.current = null;
    this.digOnly = null;
    this.noPlace = false;
    this.tidyTop = null;
    this.digBox = null;
    const spare = this.online && !this.dead && this.prefs?.chest ? ownSpare(this) : [];
    if (shouldEmpty(job, this.queue, this.prefs, spare.length)) {
      this.emit('info', `leert ins Lager: ${spare.reduce((n, it) => n + it.count, 0)} Sachen`);
      this.enqueue('deposit', {own: true});
    }
    setImmediate(() => this.pump());
  }

  snapshot() {
    const b = this.bot;
    const inv = {};
    if (this.online) for (const it of b.inventory.items()) inv[it.name] = (inv[it.name] || 0) + it.count;
    const top = Object.entries(inv).sort((a, c) => c[1] - a[1]);
    const label = jobLabel;
    return {
      name: this.name,
      role: this.role,
      strangerOrders: this.strangerOrders,
      host: this.hostLabel,
      lastSeen: this.online ? Date.now() : this.lastSeen,
      online: this.online,
      health: this.online ? b.health : null,
      food: this.online ? b.food : null,
      pos: this.online && b.entity ? ['x', 'y', 'z'].map((k) => Math.round(b.entity.position[k])) : null,
      dimension: this.online ? normDim(b.game?.dimension) : null,
      isDay: this.online ? b.time?.isDay ?? (Number.isFinite(b.time?.timeOfDay) && b.time.timeOfDay >= 0 && b.time.timeOfDay < 12000) : null,
      safeTrip: this.online && Number.isFinite(b.time?.timeOfDay) ? b.time.timeOfDay >= SAFE_TRIP[0] && b.time.timeOfDay < SAFE_TRIP[1] : null, // the keeper's trips out
      fit: this.online ? !!this.combat?.fit?.() : false, // the keeper sends only a fit bot to a spawner
      combat: this.combat.mode || null,
      sheltered: this.inShelter() && !!b && isNight(b), // in its night shelter (nightShelter)
      gettingFood: !!this.gettingFood, // hungry and fetching food (upkeep)
      job: this.current && {label: label(this.current), progress: this.current.progress, type: this.current.type, done: this.current.t?.done || 0, total: this.current.t?.total || 0, runningS: Math.round((Date.now() - (this.current.startedAt || Date.now())) / 1000)},
      activity: this.activity(),
      dead: this.dead,
      tool: this.tool(),
      freeSlots: this.online ? b.inventory.emptySlotCount() : null,
      chest: this.prefs?.chest ?? null, // the bot's own chest (prefs), for the bot screen
      awayChests: [...(this.unreachableChests || [])].filter(([, t]) => Date.now() - t < UNREACHABLE_CHEST_MS).map(([k]) => k), // for the hub's chestAway
      queue: this.queue.map(label),
      queueIds: this.queue.map((j) => j.id),
      inventory: top.map(([n, c]) => `${n} x${c}`),
      inventoryKinds: top.length,
      scaffold: (this.pillars?.size || 0) + (this.stray?.size || 0), // placed blocks still to dig back (K19), for the dashboard and agents
      armour: this.online ? [5, 6, 7, 8].map((i) => b.inventory.slots?.[i]?.name || null) : null, // worn head, torso, legs, feet (the armour slots), for the state archive
      lastError: this.lastError,
      stoppedAgoS: this.stoppedAt ? Math.round((Date.now() - this.stoppedAt) / 1000) : null,
      lastErrorAgoS: this.trace.error ? Math.round((Date.now() - this.trace.error.t) / 1000) : null,
      lastDone: this.lastDone ? {label: this.lastDone.label, agoS: Math.round((Date.now() - this.lastDone.t) / 1000)} : null,
      pullbacks: this.trace.recentCorrections(),
      moves: {pullbacks: this.moves.pullbacks.count(), noPath: this.moves.noPath.count(), stalls: this.moves.stalls.count()},
    };
  }

  // One plain-language line for the dashboard: what is this bot doing now?
  activity() {
    if (!this.online) return this.lastSeen ? 'offline' : 'connecting...';
    if (this.dead) return 'dead - respawning';
    if (this.combat.busy) return {hunt: `fighting ${this.combat.target?.name || 'a hostile mob'}`, retreat: 'retreating to heal', creeper: 'kiting a creeper', kite: 'kiting the mobs back', air: 'surfacing for air'}[this.combat.mode] || 'fighting';
    const j = this.current;
    if (!j) return this.queue.length ? 'starting the next job' : 'idle - no job';
    return j.t?.doing || `${jobLabel(j)} ${j.progress || ''}`.trim();
  }

  // Held tool and what is left of it (durability), or null with empty hands.
  tool() {
    const it = this.online && this.bot.heldItem;
    if (!it) return null;
    const max = this.bot.registry.itemsByName[it.name]?.maxDurability || 0;
    return {name: it.name, max, left: max ? Math.max(0, max - (it.durabilityUsed || 0)) : null};
  }

  // Everything needed to see why a bot is not moving (GET /api/debug).
  debug() {
    const b = this.bot, e = b?.entity, j = this.current;
    const live = this.online && !!e;
    const pf = live && b.pathfinder;
    return {
      name: this.name,
      host: this.hostLabel,
      lastSeen: this.online ? Date.now() : this.lastSeen,
      online: this.online,
      pos: live ? ['x', 'y', 'z'].map((k) => round(e.position[k])) : null,
      dimension: live ? normDim(b.game?.dimension) : null,
      job: j && {id: j.id, type: j.type, args: j.args, status: j.status, progress: j.progress || '', runningS: round((Date.now() - (j.startedAt || Date.now())) / 1000, 1)},
      queue: this.queue.map(jobLabel),
      combat: this.combat.mode || null,
      claims: this.world?.claimStats(this.name) || {granted: 0, refused: 0, timedOut: 0},
      physics: live ? {onGround: !!e.onGround, collidedHorizontally: !!e.isCollidedHorizontally, velocity: ['x', 'y', 'z'].map((k) => round(e.velocity?.[k], 3)), controls: Object.keys(b.controlState || {}).filter((k) => b.controlState[k]), air: b.oxygenLevel ?? null, inWater: !!e.isInWater} : null,
      pathfinder: pf ? {moving: !!pf.isMoving?.(), mining: !!pf.isMining?.(), building: !!pf.isBuilding?.(), goal: pf.goal?.constructor?.name || null} : null,
      ...this.trace.snapshot(),
    };
  }
}


// Pathing uses mineflayer's default movement (it may dig and pillar outside
// bases). Inside protected areas (player bases) it neither digs nor places.
// A custom unbreakable-block list made the pathfinder plan routes it then
// refused to walk (2026-10-08), so protection is by area only.
// Safety net behind physicsfix.js (the cause of the wall/step wedge: the
// client stopped exactly flush against blocks and the server refused that):
// if a bot is still pulled back every tick (~20 forced moves/s), re-centre it
// in its block (seen after stopping a mining job in a 1-wide pit, 2026-10-08).
function unwedge(bot) {
  let times = [];
  bot.on('forcedMove', () => {
    const now = Date.now();
    times = times.filter((t) => now - t < 1000);
    times.push(now);
    if (times.length < 10) return;
    times = [];
    const pos = bot.entity.position;
    const feet = bot.blockAt(pos.floored());
    const head = bot.blockAt(pos.floored().offset(0, 1, 0));
    if (feet?.boundingBox !== 'empty' || head?.boundingBox !== 'empty') return;
    pos.x = Math.floor(pos.x) + 0.5;
    pos.z = Math.floor(pos.z) + 0.5;
  });
}

// Blocks the pathfinder may place under itself to climb out of a shaft (the default
// list is only dirt, cobblestone, netherrack); the first one a bot carries is used.
const pillars = require('./pillars');
const PILLAR_JOBS = new Set(['chop', 'shift', 'treefarm']); // jobs whose pillars are dug back down
const PILLAR_BLOCKS = ['cobblestone', 'cobbled_deepslate', 'dirt', 'netherrack', 'andesite', 'diorite', 'granite', 'tuff', 'stone', 'deepslate'];

function safeMovements(bot, areas, runner = null) {
  const mv = new Movements(bot);
  // Bots speak 26.1 to a 26.2 server through ViaBackwards. On 2026-10-08 sprint, parkour and diagonals gave 277
  // pullbacks in 15 s; on 2026-11-05 sprint plus parkour gave 0 over 1-3 block gaps and a 30 s soak (sandbox, bot50),
  // and only together do they clear 2-3 block gaps. Diagonals stay off (corners not measured). Watch `pullbacks`.
  mv.allowSprinting = true;
  mv.allowParkour = true;
  mv.allow1by1towers = true;
  // A placed block cost what a step costs, so a bot bridged and pillared rather than walk round, and left the
  // surface full of cobblestone and dirt (857 junk blocks round the base, 2026-10-20); Baritone weighs a placement
  // like four to five steps. Falls stop at 3, where fall damage starts.
  mv.placeCost = 4;
  mv.maxDropDown = 3;
  mv.getMoveDiagonal = () => {};
  mv.scafoldingBlocks = PILLAR_BLOCKS.map((n) => bot.registry.itemsByName[n]?.id).filter((id) => id !== undefined);
  const inside = (blk) => insideAreas(areas, blk.position.x, blk.position.z, blk.position.y);
  const veto = (blk) => (inside(blk) ? 100 : 0);
  const held = (blk) => (runner?.reserved?.(blk.position.x, blk.position.y, blk.position.z) ? 100 : 0);
  // Walks leave built blocks standing: mine, chop, get, grave and combat walks tunnelled castle and base walls (audit
  // 2026-11-19). The last one refused is kept so a walk that fails for it says so (goLeg). Only a running schematic is
  // spared (planVeto): its plan veto (build.js vetoBreak) keeps it off built blocks off the site. produce has none, and its
  // "mine dirt" step dug 37 blocks out of the castle tower (main server 2026-11-19).
  const built = (blk) => {
    if (runner?.planVeto || !BUILT.test(blk.name)) return 0;
    if (runner) runner.keptBuilt = blk;
    return 100;
  };
  // Nor natural rock in a rock zone (the castle rock, owner 2026-11-19), for every walk, so no walk tunnels through it.
  // Soil, grass and leaves stay free; a build clears its own cells with digAt. Not bot1's dig-down to Y -4 (below the
  // zone floor y 48, beside it): that is the walk legs' height limit.
  const rock = (blk) => (inRock(blk.name, blk.position.x, blk.position.y, blk.position.z) ? 100 : 0);
  mv.exclusionAreasBreak = [veto, held, built, rock, (blk) => (runner?.digOnly && !runner.digOnly.test(blk.name) ? 100 : 0), (blk) => (outsideBox(runner?.digBox, blk.position) ? 100 : 0)];
  // Nothing on a chest's lid: towers over the storage room's chests were dug away 400 times (main server 2026-10-19).
  const lid = (blk) => (/(^|_)chest$|shulker_box$/.test(bot.blockAt(blk.position.offset(0, -1, 0))?.name || '') ? 100 : 0);
  mv.exclusionAreasPlace = [veto, lid, () => (runner?.noPlace ? 100 : 0)];
  // The job-end tidy's walk (BotRunner tidyTop): no node above tidyTop, none standing on a recorded scaffold cell (K24).
  const neighbors = mv.getNeighbors.bind(mv);
  const own = (x, y, z) => !!(runner.pillars?.has(pillars.key(x, y, z)) || runner.stray?.has(pillars.key(x, y, z)));
  mv.getNeighbors = (node) => {
    const out = neighbors(node);
    return runner?.tidyTop == null ? out : out.filter((m) => m.y <= runner.tidyTop && !own(m.x, m.y - 1, m.z));
  };
  // An unloaded cell is the library's stand-in without a position: it threw here and took the hub down (2026-11-07). Never there.
  for (const k of ['exclusionAreasBreak', 'exclusionAreasPlace']) mv[k] = mv[k].map((f) => (blk) => (blk?.position ? f(blk) : 100));
  const spawner = bot.registry.blocksByName.spawner?.id;
  if (spawner !== undefined) mv.blocksCantBreak.add(spawner); // not on the way either (see digAt)
  // A landing block without a position (a cell the pathfinder could not read) threw in getMoveDropDown and took the
  // whole bot process down with it (main server 2026-10-17 10:08): no landing there.
  const landing = mv.getLandingBlock.bind(mv);
  mv.getLandingBlock = (node, dir) => { const b = landing(node, dir); return b?.position ? b : null; };
  // The library jumps a gap without looking how deep it is, so a missed sprint jump high up was a long fall: five bots
  // "fell from a high place" on the way to the tower's walls (main server 2026-11-17). A jump is kept only when every
  // cell it crosses has a floor within the drop the walk allows anyway; an unloaded cell counts as no floor.
  const parkour = mv.getMoveParkourForward.bind(mv);
  const floored = (node, dir, d) => { for (let dy = -1; dy >= -(mv.maxDropDown + 1); dy--) if (mv.getBlock(node, dir.x * d, dy, dir.z * d).physical) return true; return false; };
  mv.getMoveParkourForward = (node, dir, neighbors) => {
    const jumps = [];
    parkour(node, dir, jumps);
    for (const m of jumps) {
      const span = Math.abs(m.x - node.x) + Math.abs(m.z - node.z);
      let ok = true;
      for (let d = 1; d < span && ok; d++) ok = floored(node, dir, d);
      if (ok) neighbors.push(m);
    }
  };
  const scaffold = mv.countScaffoldingItems.bind(mv);
  mv.countScaffoldingItems = () => (runner?.noScaffold ? 0 : scaffold()); // a path with 0 blocks places none
  // pathfinder 2.4.5 opens fence gates only, and only with canOpenDoors (off by default): every closed door was a wall
  // (MisaBot, 2026-11-01). Wooden doors join the openable set. An open door or gate is walked through (the library
  // would click it again and close it); a closed door's upper half is left to the click on the lower one, never dug.
  mv.canOpenDoors = true;
  for (const b of bot.registry.blocksArray) if (/_door$/.test(b.name) && b.name !== 'iron_door') mv.openable.add(b.id);
  const rawBlock = mv.getBlock.bind(mv);
  mv.getBlock = (pos, dx, dy, dz) => {
    const b = rawBlock(pos, dx, dy, dz);
    if (b.openable && /_door$|_fence_gate$/.test(b.name || '')) {
      const props = b.getProperties?.() || {};
      if (String(props.open) === 'true' || props.half === 'upper') Object.assign(b, {safe: true, physical: false, openable: false, shapes: []});
    }
    return b;
  };
  // Every block change counts up, so the path cache never answers from before it.
  if (bot.blockVersion === undefined) {
    bot.blockVersion = 0;
    bot.on('blockUpdate', () => bot.blockVersion++);
    bot.on('chunkColumnLoad', () => bot.blockVersion++);
  }
  return cacheGetBlock(mv, Date.now, () => bot.blockVersion);
}

// true when a walk's dig target lies outside the job's box ({x1, z1, x2, z2}; no box: no limit)
const outsideBox = (box, p) => !!box && (p.x < box.x1 || p.x > box.x2 || p.z < box.z1 || p.z > box.z2 || (box.y1 != null && (p.y < box.y1 || p.y > box.y2)));

// ---- job implementations: (runner, job) => Promise; throw on failure ----
const guard = (job) => {
  if (job.cancelled) throw new Cancelled('stopped');
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const HUB_DOWN = 'hub unreachable: not digging without block reservations';
// A hub restart for a deploy takes about a minute: the job waits for the link instead of failing (bots-2-5).
async function hubBack(r, job, ms = 180000) {
  for (const end = Date.now() + ms; r.world?.unreachable; await sleep(1000)) {
    guard(job);
    if (Date.now() > end) throw new Error(HUB_DOWN);
    job.t.doing = 'waiting for the hub';
  }
}

// Jobs pause while combat has the pathfinder (retreating from a hostile).
async function waitCalm(r, job, until = Infinity) {
  while (r.combat.busy && Date.now() < until) {
    guard(job);
    await sleep(300);
  }
  guard(job);
}

// Night under the open sky: dig three blocks down, put a block back on top and wait for the morning. bot1 and
// bot3 died at night in the forest (zombies, an enderman: main server 2026-10-13/14), and the base is dark too.
// Underground nothing changes; owner orders, projects and guards are not paused; no digging in protected areas.
// Three deep, not two: on flat ground the old feet cell has no side block to put the lid against.
const NIGHT = [13000, 23000]; // timeOfDay in which hostile mobs spawn outside (odds.js)
// The keeper's trips out of the base (armoury, lighting): not at daybreak, while the night's mobs are still out (bot19 died twice on
// an armoury trip sent the moment day began, 2026-11-19), and early enough that the round trip is back before dusk (13000):
// an armoury count is 85-103 s out and about 100 s home, a delivery adds the withdraw at the base, 4000 to 5000 ticks in all;
// one started at 8999 walks its last minute home after 13000, in the dark (main server 2026-11-20).
const SAFE_TRIP = [1000, 8000];
const NIGHT_JOBS = new Set(['chop', 'shift', 'treefarm', 'wheatfarm', 'cropfarm', 'hunt', 'mine', 'excavate', 'part', 'level', 'rim', 'tidy', 'get', 'highway']);
const SHELTER_GROUND = /^(dirt|grass_block|coarse_dirt|rooted_dirt|podzol|mud|clay|stone|andesite|diorite|granite|tuff|calcite|deepslate)$/; // nothing that falls
// Standing in tonight's shelter hole. A shelterAt left behind by a Stop, a death or a reconnect says nothing once the bot is elsewhere.
function inShelter(r) {
  const s = r.shelterAt, p = r.bot?.entity?.position;
  return !!s && !!p && Math.floor(p.x) === s.x && Math.floor(p.z) === s.z && Math.floor(p.y) === s.y - 2;
}
const isNight = (bot) => Number.isFinite(bot.time?.timeOfDay) && bot.time.timeOfDay >= NIGHT[0] && bot.time.timeOfDay < NIGHT[1];
// Night plus dawn until SAFE_TRIP: what an unfit bot waits out. Undead burn from about 23460, creepers and spiders never.
const dark = (bot) => Number.isFinite(bot.time?.timeOfDay) && (bot.time.timeOfDay >= NIGHT[0] || bot.time.timeOfDay < SAFE_TRIP[0]);
// Builders shelter only while unfit (no weapon, under 2 armour pieces or hurt): bot2 built on through the night
// without armour and died six times in six minutes at the iron farm (main server 2026-10-17); with gear they build on.
const UNFIT_NIGHT_JOBS = new Set(['schematic', 'produce']);
// Where gear and food come from: the nearer of the armoury and the supply chest, the other as the fallback, each chest
// once; without a position the armoury first. Owner 2026-11-18: bot19 walked 482 blocks from beside the base to the
// armoury and 268 back. A guest uses the armoury only near it and has no supply chest (spec 2026-11-15-castle-armoury).
function gearPoint(r) {
  return gearSources(r)[0] || null;
}
const sameSpot = (a, b) => a.x === b.x && a.y === b.y && a.z === b.z;
function gearSources(r) {
  const g = r.gearChest, p = r.bot?.entity?.position;
  const armoury = g && (!r.gearRange || (p && Math.hypot(p.x - g.x, p.z - g.z) <= r.gearRange)) ? g : null;
  const all = [armoury, r.supplyChest].filter((c, i, list) => c && list.findIndex((d) => d && sameSpot(c, d)) === i);
  return p ? all.sort((a, b) => Math.hypot(p.x - a.x, p.z - a.z) - Math.hypot(p.x - b.x, p.z - b.z)) : all;
}
// Re-arm at each source in turn until `done()`: an empty armoury never costs the supply chest's gear and food (review 2026-11-16).
async function rearmUntil(r, job, done, onError) {
  for (const at of gearSources(r)) {
    if (done()) return;
    await JOBS.rearm(r, child(job, {type: 'rearm', args: at})).catch((e) => { guard(job); onError(e); });
  }
}

// What a night rearm walk could bring: an armour slot empty, no sword or axe, or no food in the bag.
function gearMissing(bot) {
  const worn = ['head', 'torso', 'legs', 'feet'].map((s) => bot.inventory.slots?.[bot.getEquipmentDestSlot?.(s)]);
  const names = bot.inventory.items().map((i) => i.name);
  return worn.some((i) => !i) || !names.some((n) => /_(sword|axe)$/.test(n)) || !names.some((n) => bot.registry?.foodsByName?.[n] && !AVOID_FOOD.has(n));
}

async function nightShelter(r, job) {
  const {bot} = r;
  if (r.sheltered || !bot?.entity || !dark(bot)) return;
  // An unfit bot fetches its grave by day (AxGraves keeps one 24 h): bot2, unarmed, went for its graves through the
  // night and died at each (main server 2026-10-17). It waits where it is, at the base after a respawn.
  if ((job.type === 'grave' || job.type === 'graves') && r.combat && !r.combat.fit()) {
    r.emit('info', 'night: waiting for the morning before fetching the grave');
    // Not `sheltered`: it waits in the open, combat must still flee, kite and duel creepers.
    while (dark(bot)) {
      guard(job);
      job.t.doing = 'night: waiting for the morning to fetch the grave';
      await sleep(5000);
    }
    return;
  }
  // No new hole at dawn; a bot already in tonight's hole waits on until SAFE_TRIP.
  if (!isNight(bot) && !inShelter(r)) return;
  // Every job shelters only while unfit: with iron armour and swords the crew still sat in holes all night chopping and
  // mining (main server 2026-10-19); a fit bot works on and the numbers (odds.js) decide each fight. No combat: as before.
  if (!NIGHT_JOBS.has(job.type) && !UNFIT_NIGHT_JOBS.has(job.type)) return;
  if (r.combat?.fit?.()) return;
  // Gear first, the hole only when the supply chest has none (owner 2026-11-05: the bots work through the night).
  // Only for missing gear: low health makes a bot in full iron unfit too, and the walk sent bot20 at 6 hp 240 blocks
  // through the dark from the sorter site (main server 2026-11-14); healing in a hole on the spot is the safer step.
  if (r.combat && gearPoint(r) && gearMissing(bot) && Date.now() - (r.nightRearmAt || 0) > FOOD_RETRY_MS) {
    r.nightRearmAt = Date.now();
    r.emit('info', `night: fetching gear from ${place(r, gearPoint(r))} before going on`);
    // Stop once the gear is complete: a bot still unfit then is hurt and heals in a hole (the bot20 walk above).
    await rearmUntil(r, job, () => r.combat.fit() || !gearMissing(bot), (e) => r.emit('info', `night: no gear fetched: ${e.message.slice(0, 80)}`));
    if (r.combat.fit()) return;
  }
  if (!r.combat && !NIGHT_JOBS.has(job.type)) return;
  const feet = bot.entity.position.floored();
  // Still in tonight's hole (a new job replaced the waiting one): wait on, do not dig out into the dark.
  const back = inShelter(r);
  const at = (dy) => bot.blockAt(feet.offset(0, dy, 0));
  if (!back) {
    if ((bot.blockAt(feet.offset(0, 1, 0))?.skyLight ?? 0) < 8 || insideAreas(r.protectedAreas, feet.x, feet.z)) return;
    const walled = (dy) => [[1, 0], [-1, 0], [0, 1], [0, -1]].every(([dx, dz]) => bot.blockAt(feet.offset(dx, dy, dz))?.boundingBox === 'block');
    // Nothing for a lid: dirt or grass on top gives one when dug (after a death the inventory is empty, and bot1
    // died three times in one night without a shelter, main server 2026-10-15).
    if (!bot.inventory.items().some((i) => PILLAR_BLOCKS.includes(i.name)) && !/^(dirt|grass_block|podzol)$/.test(at(-1)?.name || '')) return;
    // No hole in a rock zone's rock (the castle rock, owner 2026-11-19): soil there still takes one.
    if (![-1, -2, -3].every((dy) => SHELTER_GROUND.test(at(dy)?.name || '') && walled(dy) && !unsafeDig(bot, feet.offset(0, dy, 0)) && !inRock(at(dy)?.name, feet.x, feet.y + dy, feet.z)) || at(-4)?.boundingBox !== 'block') return;
    // More than 0.2 off the centre the 0.6-wide bot rests on the wall and does not fall (pathfinder reaches a node within 0.35).
    // So it steps to the centre first, as unwedge does, only when its feet and head cells are free (the move stays inside).
    if (Math.abs(bot.entity.position.x - feet.x - 0.5) > 0.2 || Math.abs(bot.entity.position.z - feet.z - 0.5) > 0.2) {
      if (at(0)?.boundingBox !== 'empty' || at(1)?.boundingBox !== 'empty') return;
      bot.entity.position.x = feet.x + 0.5;
      bot.entity.position.z = feet.z + 0.5;
      await sleep(100); // one tick sends the move
      if (Math.abs(bot.entity.position.x - feet.x - 0.5) > 0.2 || Math.abs(bot.entity.position.z - feet.z - 0.5) > 0.2) return; // it did not take
    }
  }
  r.sheltered = true; // combat: no hunting out of the hole
  try {
    if (!back) {
      r.emit('info', `night: sheltering in the ground at ${feet.x} ${feet.y - 3} ${feet.z} until morning`);
      for (const dy of [-1, -2, -3]) {
        job.t.doing = 'night: digging a shelter';
        const b = at(dy);
        await bot.tool?.equipForBlock?.(b, {}).catch(() => {});
        guard(job);
        await bot.dig(b);
        for (let i = 0; i < 20 && bot.entity.position.y > feet.y + dy + 0.1; i++) await sleep(100); // drop into it
      }
      if (bot.entity.position.y > feet.y - 2.9) throw new Error('did not drop into the shelter'); // a lid would leave it on top, "sheltered"
      const lidAt = feet.offset(0, -1, 0), wall = bot.blockAt(lidAt.offset(1, 0, 0));
      const lidItem = () => bot.inventory.items().find((i) => PILLAR_BLOCKS.includes(i.name));
      for (let i = 0; i < 20 && !lidItem(); i++) await sleep(100); // the dug dirt drops into the hole
      if (!lidItem()) throw new Error('no block for the lid');
      // Combat may put the sword back in hand between equip and place: check right before placing, retry once (2026-11-11).
      for (let i = 0; ; i++) {
        if (bot.heldItem?.name !== lidItem()?.name) await bot.equip(lidItem(), 'hand');
        try { await bot.placeBlock(wall, lidAt.minus(wall.position)); break; } catch (e) { if (i || !lidItem()) throw e; guard(job); }
      }
      r.shelterAt = lidAt;
    }
    const top = r.shelterAt;
    while (dark(bot)) {
      guard(job);
      job.t.doing = 'night: waiting in a shelter until morning';
      await sleep(5000);
    }
    const cover = bot.blockAt(top);
    if (cover && cover.boundingBox === 'block') await bot.dig(cover).catch(() => {}); // the walk out climbs from here
    r.shelterAt = null;
  } catch (e) {
    guard(job);
    r.emit('info', `night shelter given up: ${e.message.slice(0, 80)}`);
  } finally {
    r.sheltered = false;
  }
}

// Another bot reported a hostile within 8 blocks of where we are headed:
// give it up to 10 s to move on or die (reports expire), then go anyway. A bot that can fight does not wait.
async function waitSafe(r, job, x, z, y = null) {
  await nightShelter(r, job);
  if (r.combat?.fit?.()) return; // armed and healthy: combat clears the mob when it comes close
  const dim = normDim(r.bot.game?.dimension);
  // Unarmed bot1 kept retreating from zombies in a cave below, combat was busy nearly always and the rearm job hung 4.6 h
  // here (main server 2026-10-19): 30 s in total, then it goes.
  const until = Date.now() + 30000;
  // Mobs 30 blocks below in the dark under a build held a crew 10 s at every walk (sandbox, 2026-10-13).
  // Endermen and the like (NO_FIGHT) never come for the bot: bot1 waited on one in a cave at every leg (main server 2026-10-19).
  for (let i = 0; i < 10 && Date.now() < until && r.world.hostilesNear(x, z, dim, 8, y).some((m) => !NO_FIGHT.has(m.type)); i++) {
    job.progress = 'waiting: hostile near target';
    job.t.doing = 'waiting: a hostile mob is near the target';
    await waitCalm(r, job, until);
    await sleep(1000);
  }
}

// Long walks (respawn at world spawn -> work site, ~225 blocks) go in legs of
// LEG blocks: one 90 s deadline and one path search cannot cover that far.
const LEG = 48;
// A y-less leg goal ranks a node 80 levels down like a surface one: a partial search walked bot1 from Y 66 to Y -19 in
// 2 min (main server 2026-11-19). A leg ends no deeper than LEG_SINK under start, target and SEA (the base floor at
// 55-58 stays legal, a valley between two high points is never forbidden).
const LEG_SINK = 12;
const SEA = 63;
const CLIMB_BUDGET = 1500; // search cost for 16 levels of stairs dug by hand (some 70 a level)
const HAND_LEVEL = 40; // the search's estimate for one level up without a pickaxe (below its true ~70: still finds the stairs)
// The ground a chest stands over: a chest out of a creeper's blast, 5 blocks up in the air (the iron farm's material
// chest went up twice in one evening, main server 2026-10-17), is opened from the ground under it (the server takes a
// block within 5.5 blocks of the eye). A chest on the ground: its own y. Unloaded: its own y.
function groundUnder(bot, x, y, z) {
  for (let dy = 1; dy <= 6; dy++) {
    const b = bot.blockAt(new Vec3(x, y - dy, z));
    if (!b) return y;
    if (b.boundingBox === 'block') return y - dy + 1;
  }
  return y;
}
// A column's surface for the walks' sky lock: its highest solid cell, leaves and logs not counted (a crown is open sky),
// water neither (the lake bed is). null: the column is not loaded. Below the world floor: nothing solid in it.
function surfaceAt(bot, x, z) {
  const lo = bot.game?.minY ?? -64;
  for (let y = lo + (bot.game?.height ?? 384) - 1; y >= lo; y--) {
    const b = bot.blockAt(new Vec3(x, y, z), false);
    if (!b) return null;
    if (b.boundingBox === 'block' && !/_(leaves|log)$/.test(b.name)) return y;
  }
  return lo - 1;
}

// Sunk in a hole under a lake the walks only try to dig up, which water forbids: bot2 and bot3 sat at -201 56 -133 for hours,
// every farm "unsafe: water next to it", with nothing but water over them (sandbox 2026-11-04).
async function swimUp(r, job, y) {
  const {bot} = r, wet = () => {
    const p = bot.entity.position.floored();
    return fluidsJob.waterToAir((dy) => bot.blockAt(p.offset(0, dy, 0))?.name ?? 'stone');
  };
  if (y <= bot.entity.position.y) return false;
  if (!wet()) return false;
  if (job.t) job.t.doing = `swimming up from ${at(bot.entity.position.floored())}`;
  bot.setControlState('jump', true);
  try {
    for (let i = 0; i < 60 && wet(); i++) { await sleep(250); guard(job); }
  } finally {
    bot.setControlState('jump', false);
  }
  return true;
}

async function goNear(r, job, x, y, z, dist, opts = {}) {
  if (r.bot?.entity) await swimUp(r, job, y);
  // A container: walk to the ground under it. Under a chest up in the air only that cell and the ones beside it
  // will do: 3 around the ground let bot1 stand a level lower next to the obsidian under -356 72 -191, 5.6 from the
  // chest where the server opens one 5.5 away, and "the container did not open within 10 s" (main server 2026-10-18).
  if (opts.under) {
    const ground = groundUnder(r.bot, x, y, z);
    if (ground < y) dist = Math.min(dist, 1);
    y = ground;
  }
  // A goal above (a chest on the surface seen from a mine; 12 levels already failed, bot2 at Y 51 under
  // the chest at Y 63) gets no path in one search, so the
  // bot climbs first, 16 levels per walk, digging its own stairs (bot1, bot2 and bot3 were
  // stranded underground with "No path" on the lab, 2026-10-10).
  // Only under natural rock (a mine): anything else overhead is a building, a tree's crown or litter. Under oak leaves bot2
  // climbed "to Y 90" for 8 min, under the outpost's stair floor bot21 climbed its ladder for 5 min (K16, 2026-11-19).
  const covered = () => {
    const p = r.bot.entity.position.floored();
    for (let dy = 2; dy <= Math.min(20, y - p.y); dy++) {
      const b = r.bot.blockAt(p.offset(0, dy, 0));
      if (b?.boundingBox === 'block' && NATURAL.test(b.name)) return true;
    }
    return false;
  };
  // A stone block dug by hand costs the search some 23 against 3 with a pickaxe: the search budget (searchRadius
  // is a cost bound) ran out two steps up, and bot3 without tools sat in a cave under the tree farm for hours with
  // "No path" (main server, 2026-10-14). A climb gets a larger budget, and without a pickaxe a level up is weighed
  // like the stairs it costs, or the search spreads through the rock around and runs out of time.
  const climb = async (roofed) => {
    const pf = r.bot.pathfinder, budget = pf.searchRadius;
    const hand = !(r.bot.inventory?.items() || []).some((i) => /_pickaxe$/.test(i.name));
    pf.searchRadius = budget < 0 ? budget : Math.max(budget, CLIMB_BUDGET);
    let dugOut = 0, limit = null;
    // Last way out of rock under a lake: bot2 and bot3 sat at -202 56 -134 for hours, every walk refused because the only way up
    // lets water in (sandbox 2026-11-04). The water runs into the cave, the bot swims up with it; protected areas stay refused.
    const digWet = (why) => {
      r.bot.wetDig = true;
      if (pf.movements) pf.movements.dontCreateFlow = false;
      r.emit('alert', `trapped at ${at(r.bot.entity.position.floored())}: digging up although water comes in (${why.slice(0, 60)})`);
    };
    try {
      for (let i = 0; i < 8 && r.bot?.entity && y - r.bot.entity.position.y > 4 && roofed(); i++) {
        const p = r.bot.entity.position;
        const up = Math.min(Math.floor(y), Math.floor(p.y) + 16);
        const goal = new goals.GoalY(up);
        if (hand) goal.heuristic = (node) => HAND_LEVEL * Math.abs(up - node.y);
        try {
          await goLeg(r, job, p.x, up, p.z, 2, {...opts, again: true, goal, doing: `climbing to Y ${up} towards ${at({x, y, z})}`});
        } catch (e) {
          // Under sand or gravel the search digs no way up at all: open the column from beside, climb again.
          guard(job);
          if (dugOut >= 3) throw e;
          // The walk up can end at the bottom of a water shaft, where digging is forbidden: swim instead.
          if (await swimUp(r, job, y)) { dugOut++; continue; }
          if (!r.bot.wetDig && /water next to it/.test(e.message)) { digWet(e.message); continue; }
          if (r.digOnly === NATURAL && !limit) {
            // A farm or shaft walk digs natural ground only, a farm's only inside its box: bot3 (wheatfarm) sat in a
            // sandstone cave under its own cobblestone lid with sand all around, "No path" for an hour (main server
            // 2026-10-16). Out of a hole the climb digs what it must. Not where a job digs nothing at all (seal, level).
            limit = {digOnly: r.digOnly, digBox: r.digBox};
            r.digOnly = r.digBox = null;
            r.emit('info', `no way up within the job's dig limits: climbing out digging anything (${at(r.bot.entity.position.floored())})`);
          } else {
            const opened = await unroof(r, job).catch((u) => {
              guard(job);
              if (r.bot.wetDig || !/water next to it/.test(u.message)) throw u;
              digWet(u.message);
              return true;
            });
            if (!opened) throw e;
          }
          dugOut++;
        }
      }
    } finally {
      pf.searchRadius = budget;
      if (limit) Object.assign(r, limit);
      if (r.bot) r.bot.wetDig = false;
      if (pf.movements) pf.movements.dontCreateFlow = true;
    }
  };
  if (!opts.xz) await climb(covered);
  // shortcut: a full path found in time may still dip under the floor mid-leg; only its end and ranking are held.
  // shortcut: an xz walk (y is then the bot's own) to ground that lies wholly under the floor (a ravine below y 51)
  // ends with "no way there"; no unbanded retry on purpose, that retry is the sink this floor stops.
  const low = r.bot?.entity ? Math.min(Math.floor(r.bot.entity.position.y), Number.isFinite(y) ? Math.floor(y) : Infinity, SEA) - LEG_SINK : -Infinity;
  const banded = (g) => {
    const end = g.isEnd.bind(g), h = g.heuristic.bind(g);
    g.isEnd = (n) => n.y >= low && end(n);
    g.heuristic = (n) => h(n) + 2 * Math.max(0, low - n.y);
    return g;
  };
  // Sky lock: bot20 on `goto -374 74 75` dug a tunnel through a hill at y 65, a stair down to 53 and walked into a cave at y 48
  // under a surface of 109 (main server 2026-11-19). A transit leg ends under open sky; once a leg of this walk started under
  // open sky, every later transit leg and sidestep digs only leaves (it got here without digging, so the way on needs none).
  // shortcut: a full path (or the partial one walked while the search runs, sky-ranked) may cross an open cave mid-leg if it
  // ends under sky; the last leg (up to LEG + 16) can still tunnel. Upgrade when a cave walk shows up in a trace.
  // shortcut: nightShelter still digs its 3-deep hole under open sky on a locked leg (night safety; rock zones refuse it).
  const sky = new Map();
  const surface = (sx, sz) => {
    const k = `${sx},${sz}`;
    if (sky.has(k)) return sky.get(k);
    const s = surfaceAt(r.bot, sx, sz);
    if (s !== null) sky.set(k, s); // an unloaded column may load while the bot walks
    return s;
  };
  const open = (n) => {
    const s = surface(Math.floor(n.x), Math.floor(n.z));
    return s !== null && Math.floor(n.y) > s;
  };
  const skyward = (g) => {
    const end = g.isEnd.bind(g), h = g.heuristic.bind(g);
    g.isEnd = (n) => open(n) && end(n);
    g.heuristic = (n) => {
      const s = surface(Math.floor(n.x), Math.floor(n.z));
      return h(n) + (s === null ? 0 : 2 * Math.max(0, s + 1 - n.y));
    };
    return g;
  };
  // Only the overworld has a sky: the nether's surface is its bedrock roof, no leg there could end open. Only goto orders (Hingehen,
  // Hierher rufen): other jobs walk to roofed targets (armoury, hall, sorter); widen per job type later from traces.
  const skyOn = job.type === 'goto' && /overworld$/.test(r.bot?.game?.dimension);
  let locked = null, sidesteps = 0;
  // The lock only narrows the job's own limits: its dig rule AND leaves, its box kept (a level or seal job digs nothing at all).
  const lock = () => {
    if (locked || !skyOn) return;
    const prev = r.digOnly;
    locked = {digOnly: prev, digBox: r.digBox};
    r.digOnly = prev ? {test: (n) => prev.test(n) && LEAVES.test(n)} : LEAVES;
  };
  // The leg point LEG blocks towards the target, turned by `a` round the bot.
  const leg = (a) => {
    const p = r.bot.entity.position, d = Math.hypot(x - p.x, z - p.z);
    const dx = ((x - p.x) * LEG) / d, dz = ((z - p.z) * LEG) / d;
    const lx = p.x + dx * Math.cos(a) - dz * Math.sin(a), lz = p.z + dx * Math.sin(a) + dz * Math.cos(a);
    return goLeg(r, job, lx, y, lz, 4, {...opts, goal: skyOn ? skyward(banded(new goals.GoalNearXZ(lx, lz, 4))) : banded(new goals.GoalNearXZ(lx, lz, 4)), hopOk: locked ? open : null, doing: opts.doing || `walking to ${at({x, y, z})}`});
  };
  try {
    for (let i = 0; i < 20 && (!opts.goal || opts.xz) && r.bot?.entity; i++) {
      if (opts.until?.()) return; // a walk that only has to bring something into view (light) ends between legs
      const p = r.bot.entity.position, d = Math.hypot(x - p.x, z - p.z);
      if (d <= LEG + 16) break;
      if (skyOn && open({x: p.x, y: Math.ceil(p.y - 1e-3), z: p.z})) lock(); // ceil: on farmland or a slab the feet stand at y .94 or .5
      try {
        await leg(0);
      } catch (e) {
        // No way on: turn 60 degrees either way, twice per walk at most, always locked; then the first error as it was.
        guard(job);
        if (!skyOn || !(STALL.test(e.message) || NO_PATH.test(e.message))) throw e;
        let on = false;
        for (const a of [Math.PI / 3, -Math.PI / 3]) {
          if (sidesteps >= 2) break;
          if (opts.until?.()) return;
          sidesteps++;
          lock();
          try {
            await leg(a);
            on = true;
            break;
          } catch {
            guard(job);
          }
        }
        if (!on) throw e;
      }
    }
  } finally {
    if (locked) Object.assign(r, locked);
  }
  if (opts.xz) return goLeg(r, job, x, y, z, dist, {...opts, goal: banded(new goals.GoalNearXZ(x, z, dist))});
  try {
    return await goLeg(r, job, x, y, z, dist, opts);
  } catch (e) {
    // Down an open shaft nothing is overhead, so the climb above was skipped: a goal far above with no
    // path climbs anyway, then walks once more (bot4 stuck at Y 36 under the base chest, 2026-10-11).
    if (opts.goal || !/No path|Took to long/.test(e.message) || !r.bot?.entity) throw e;
    if (y - r.bot.entity.position.y > 4) {
      await climb(() => true);
      return goLeg(r, job, x, y, z, dist, {...opts, again: true});
    }
    if (!/No path/.test(e.message)) throw e;
    return dropDown(r, () => goLeg(r, job, x, y, z, dist, {...opts, again: true}), e);
  }
}

// pathfinder 2.4.5's goto() resolves on ANY path update with an empty path: a search that found nothing
// ('noPath') and one still running ('partial', its per-tick budget spent before it got anywhere). The bot
// never moved and the job went on as if it had arrived (bot4 opened the base chest from 30 blocks away,
// an hour of windowOpen timeouts, 2026-10-11). This one resolves only on goal_reached.
// mineflayer loads plugins only once the connection allows it (inject_allowed), so right after loadPlugin
// bot.pathfinder does not exist yet: swap goto in at spawn (a first fix did it there and never took effect).
function useSettledGoto(bot) {
  bot.on('spawn', () => { if (bot.pathfinder) bot.pathfinder.goto = (goal) => settledGoto(bot, goal); });
}

function settledGoto(bot, goal) {
  return new Promise((resolve, reject) => {
    const done = (err) => {
      bot.removeListener('goal_reached', reached);
      bot.removeListener('path_update', update);
      bot.removeListener('goal_updated', changed);
      bot.removeListener('path_stop', stopped);
      setTimeout(() => (err ? reject(err) : resolve()), 0); // next tick, as upstream: the pathfinder cleans up first
    };
    const reached = () => done();
    const update = (res) => {
      if (res.status === 'noPath' || res.status === 'timeout') {
        const err = new Error(res.status === 'noPath' ? 'No path to the goal!' : 'Took to long to decide path to goal!');
        const best = res.path?.at(-1); // the node nearest the goal: a walk there is progress (goLeg)
        if (best) err.best = {x: best.x, y: best.y, z: best.z};
        done(err);
      }
      // On a block lower than a full one (farmland, a dirt path) the search starts one up and finds the goal
      // reached, but the plugin checks the floored position, one too low, and never says goal_reached: bot50
      // waited 5 min on farmland to pick up a drop (sandbox wheat field, 2026-10-15). That empty path is an arrival.
      else if (res.status === 'success' && !res.path.length && bot.entity) {
        const p = bot.entity.position.floored();
        if (goal.isEnd(p) || goal.isEnd(p.offset(0, 1, 0))) { done(); bot.pathfinder.setGoal(null); }
      }
    };
    const changed = (g) => { if (g !== goal) done(new Error('The goal was changed before it could be completed!')); };
    const stopped = () => done(new Error('Path was stopped before it could be completed! Thus, the desired goal was not reached.'));
    bot.on('goal_reached', reached);
    bot.on('path_update', update);
    bot.on('goal_updated', changed);
    bot.on('path_stop', stopped);
    bot.pathfinder.setGoal(goal);
  });
}

// A perch with no way down: a scaffold top left from chopping a tall tree held bot1 at -251 75 -234 twice, the second
// time until a tree grew round it (main server, 2026-10-16). Once, a longer fall is allowed while health covers it:
// fall damage is the height less 3, and 6 health are kept.
async function dropDown(r, walk, e) {
  const mv = r.bot.pathfinder?.movements;
  const drop = Math.min(12, Math.floor((r.bot.health || 0) - 6) + 3);
  if (!mv || !(drop > mv.maxDropDown)) throw e;
  const was = mv.maxDropDown;
  mv.maxDropDown = drop;
  try {
    return await walk();
  } finally {
    mv.maxDropDown = was;
  }
}

// A walk that found no way is not tried again from the same chunk to the same goal block for 10 min: every try burned a full
// search or deadline (chests and build sites outside the reach memory, 2026-10-20). key -> time of the failure.
const NOPATH_MS = 600000;
const chunkKey = (x, y, z, p) => `${p.x >> 4},${p.z >> 4}>${Math.floor(x)},${Math.floor(y)},${Math.floor(z)}`; // exact goal: a chunk's neighbour block may well be reachable
function noPathAge(map, key, now = Date.now()) {
  const t = map?.get(key);
  return t !== undefined && now - t < NOPATH_MS ? now - t : null;
}
const WIDER = [250, 600]; // search budgets tried after a "No path" at the usual 80
async function goLeg(r, job, x, y, z, dist, {brave = false, goal = null, doing = null, again = false, stop = null, hopOk = null} = {}) {
  guard(job);
  const known = r.bot?.entity ? chunkKey(x, y, z, r.bot.entity.position.floored()) : null;
  const age = again || !known ? null : noPathAge(r.noPath, known);
  if (age !== null) throw new Error(`could not reach ${Math.round(x)} ${Math.round(y)} ${Math.round(z)}: no path (cached, ${Math.round(age / 1000)} s ago)`);
  const label = doing || `walking to ${at({x, y, z})}`;
  if (job.t) job.t.doing = label;
  // Unreachable goals make the pathfinder retry partial paths
  // forever, so every walk has a deadline. Its clock runs while the pathfinder walks, armed anew for every try, not
  // while waitSafe waits out a night or a mob: a night's wait used it up before the walk began, and bot1 then swam
  // against a cave wall at Y 30 for an hour with no deadline at all (main server 2026-10-18).
  const noted = (err) => { if (known) (r.noPath ||= new Map()).set(known, Date.now()); return err; }; // a stop threw Cancelled in guard() before
  let timedOut = false, stalled = false, deadline = null, watch = null, wider = false, boxed = null, hops = 0, countedNoPath = false;
  const pf = r.bot?.pathfinder, budget = pf?.searchRadius;
  const halt = () => {
    timedOut = true;
    if (r.combat?.busy) return; // combat has the pathfinder (retreat, air): clearing its goal left the bot standing (audit bots-2-4)
    r.bot?.pathfinder.stop();
    r.bot?.pathfinder.setGoal(null); // makes a pending goto() reject; stop() alone left one hanging for minutes (2026-10-08)
  };
  // A walk that stays within a block for STILL_MS is given up at once instead of at the deadline: 650 failed walks in
  // 5 days cost 90 s each. A fight or a dig in progress is no stall.
  const arm = () => {
    clearTimeout(deadline);
    clearTimeout(watch);
    timedOut = stalled = false;
    deadline = setTimeout(halt, GOTO_TIMEOUT_MS);
    let last = r.bot?.entity?.position?.clone() || null, still = 0;
    const look = () => {
      const p = r.bot?.entity?.position;
      if (p && (!last || p.distanceTo(last) >= 1)) { last = p.clone(); still = 0; }
      else if (p && !r.combat?.busy && !r.bot.targetDigBlock) still++;
      if (still * WATCH_MS >= STILL_MS) { stalled = true; r.moves?.stalls.add(); halt(); } else watch = setTimeout(look, WATCH_MS);
    };
    watch = setTimeout(look, WATCH_MS);
  };
  // `stop`: checked every tick, a reason ends the walk at once with that reason, no retry (a shaft meeting water).
  let stopped = null;
  const tick = stop && (() => { if (!stopped && (stopped = stop())) halt(); });
  if (tick) r.bot.on('physicsTick', tick);
  try {
    // Something else (combat, a block update) can stop the path mid-walk; walk
    // again instead of failing the job, unless the deadline or a stop hit.
    for (let tries = 0; ; tries++) {
      const epoch = r.combat?.epoch;
      try {
        if (!brave) await waitSafe(r, job, x, z, y);
        if (job.t) job.t.doing = label; // a night's wait wrote over it
        arm();
        r.keptBuilt = null;
        await r.bot.pathfinder.goto(goal || new goals.GoalNear(x, y, z, dist)); // settledGoto on a live bot
        r.noPath?.delete(known);
        return;
      } catch (e) {
        guard(job);
        if (stopped) throw new Error(stopped);
        // The deadline clears the goal, so its error reads "The goal was changed": name the deadline instead (bot1's
        // 90 s in a sand-roofed cave looked like a fight in the archive, 2026-10-15).
        const kept = !timedOut && /No path/.test(e.message) && r.keptBuilt?.position;
        const why = () => (stalled ? `no progress for ${STILL_MS / 1000} s` : timedOut ? `no way there within ${GOTO_TIMEOUT_MS / 1000} s` : kept ? `${e.message} - only through built blocks (kept ${r.keptBuilt.name} at ${at(kept)})` : e.message);
        if (!timedOut && /No path/.test(e.message) && !countedNoPath) { countedNoPath = true; r.moves?.noPath.add(); } // once per walk, not per retry
        const fail = () => new Error(`could not reach ${Math.round(x)} ${Math.round(y)} ${Math.round(z)}: ${why()}`);
        // A fight takes the pathfinder over ("The goal was changed", 67 failed walks in 4 days): wait it
        // out, it is no failed try; the deadline still bounds the walk. Its end changes the goal too, with busy
        // already false (release), so a changed combat epoch counts as well: bot2's shaft failed 60 times in
        // 6 h underground (2026-10-15).
        if (!timedOut && (r.combat?.busy || (epoch !== undefined && r.combat?.epoch !== epoch))) {
          await waitCalm(r, job);
          tries--;
        } else if (!timedOut && /No path/.test(e.message) && budget >= 0 && WIDER.some((b) => b > pf.searchRadius)) {
          // A way round may lie beyond the search budget: look further before giving up, each search still bounded by
          // the think timeout (617 "No path" in 5 days, the cavity under the base among them, main server 2026-10-20).
          pf.searchRadius = WIDER.find((b) => b > pf.searchRadius);
          wider = true;
          tries--;
        } else if (!timedOut && /No path/.test(e.message) && r.digBox && !boxed) {
          // Walled in by its own fill: bot21 sat in the filled half of the cavity under the base, and the next tile's
          // box forbade digging the way out (main server 2026-10-20). One more try digging anything but protected areas.
          boxed = r.digBox;
          r.digBox = null;
          r.emit?.('info', `no way out within the dig limits: digging out once (from ${at(r.bot.entity.position.floored())})`);
          tries--;
        } else if (!timedOut && e.best && hops < 2 && (!hopOk || hopOk(e.best)) && r.bot.entity && Math.hypot(r.bot.entity.position.x - x, r.bot.entity.position.y - y, r.bot.entity.position.z - z) - Math.hypot(e.best.x - x, e.best.y - y, e.best.z - z) >= 5) {
          // "No path" still leaves the node nearest the goal: walk there and plan again from the new spot, twice at most
          // (a long way that needed a hop of its own failed whole; the hop never counts as arrival, 2026-10-20).
          hops++;
          arm();
          await r.bot.pathfinder.goto(new goals.GoalBlock(e.best.x, e.best.y, e.best.z)).catch(() => guard(job));
          tries--;
        } else if (timedOut || tries >= 3) throw noted(fail());
        else await sleep(1000);
        if (timedOut) throw noted(fail());
      }
    }
  } finally {
    clearTimeout(deadline);
    clearTimeout(watch);
    if (tick) r.bot.removeListener('physicsTick', tick);
    if (wider) pf.searchRadius = budget;
    if (boxed && !r.digBox) r.digBox = boxed;
  }
}

// Mine one block and pick up what drops. Replaces mineflayer-collectblock,
// which froze the bot process (synchronous loop until out of memory) when
// asked to mine stone without a pickaxe (2026-10-08).
// Why digging pos would hurt the bot, or null: a fluid would flow in (water
// drowns, lava burns), or the bot stands on it and would fall more than 3.
const FLUID = /^(water|lava|bubble_column)$/;
function unsafeDig(bot, pos) {
  for (const d of [[0, 1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, -1, 0]]) {
    const n = bot.blockAt(pos.offset(...d))?.name || '';
    // A trapped bot may let water in (bot.wetDig, see climb), never lava.
    if (bot.wetDig ? n === 'lava' : FLUID.test(n) || bot.blockAt(pos.offset(...d))?.getProperties?.().waterlogged) return `${n || 'waterlogged block'} next to it`;
  }
  const feet = bot.entity.position.floored();
  if (pos.x === feet.x && pos.z === feet.z && pos.y < feet.y) {
    for (let y = pos.y - 1, fall = 1; ; y--, fall++) {
      const b = bot.blockAt(pos.offset(0, y - pos.y, 0));
      if (!b) return 'unknown blocks below';
      if (FLUID.test(b.name)) return `${b.name} below`;
      if (b.boundingBox === 'block') break;
      if (fall > 3) return `a drop of more than 3 below`;
    }
  }
  return null;
}

// Plug water and lava next to a target with rubble (an idea from the Jarvis plugin):
// each fluid neighbour gets a cobblestone (or other junk block) placed against the
// target's face towards it. true when every neighbour got filled.
const FILLER = ['stone_bricks', 'cobblestone', 'cobbled_deepslate', 'dirt', 'netherrack', 'andesite', 'diorite', 'granite', 'tuff', 'stone'];
// A permitted target does not authorise changes to its neighbours: a fluid block
// inside a protected area is never filled (the target is then left unmined), and
// a stop is honoured between the asynchronous steps.
async function sealFluids(r, job, pos) {
  const {bot} = r;
  const target = bot.blockAt(pos);
  if (!target) return false;
  const dirs = [[0, 1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, -1, 0]];
  // Decide before touching anything: one forbidden neighbour means no sealing at all.
  for (const d of dirs) {
    const n = bot.blockAt(pos.offset(...d));
    // A zone keeps its height: water in the shaft under the Hauptplatz zone (y65-75) is sealed (review 2026-10-19).
    if (n && FLUID.test(n.name) && insideAreas(r.protectedAreas, n.position.x, n.position.z, n.position.y) && !r.mayBuild?.(n.position)) return false;
  }
  for (const d of dirs) {
    guard(job);
    const n = bot.blockAt(pos.offset(...d));
    if (!n || !FLUID.test(n.name)) continue;
    const fill = bot.inventory.items().find((i) => FILLER.includes(i.name));
    if (!fill) return false;
    await bot.equip(fill, 'hand').catch(() => {});
    guard(job);
    await bot.placeBlock(target, new Vec3(...d)).catch(() => {});
    await sleep(250);
    guard(job);
    if (FLUID.test(bot.blockAt(pos.offset(...d))?.name || '')) return false;
    r.emit('info', `sealed ${n.name} at ${at(n.position)} with ${fill.name}`);
  }
  return true;
}

// One line for the "got no answer" events: what the server's dig timing depends on.
function digWhy(bot, block, pos) {
  const e = bot.entity;
  const effects = Object.values(e.effects || {}).map((f) => bot.registry.effects?.[f.id]?.name || f.id).join(',') || 'none';
  const t = bot.digTime ? bot.digTime(block) : '?';
  return `held ${bot.heldItem?.name || 'nothing'}, onGround ${e.onGround}, inWater ${!!e.isInWater}, effects ${effects}, dist ${e.position.distanceTo(pos.offset(0.5, 0.5, 0.5)).toFixed(1)}, est ${Math.round(t)} ms`;
}

// Every dig goes through bot.dig - digAt's and the pathfinder's own (it digs its stairs and tunnels by
// itself, after an awaited equip that a Stop or a path reset does not cancel: Codex R2-2). So the last
// checks sit here: no dig for a stopped job, inside a protected area, or next to a fluid (digAt seals
// fluids first; the pathfinder never does).
//
// The pathfinder awaits bot.equip before it digs or places scaffolding, and a Stop or a path reset
// does not cancel that await (Codex R2-2, R3-2). So an equip that finishes after a Stop (any equip), or
// after a path reset (the pathfinder's own), fails and marks the next dig as stale; placements are
// checked again right before they happen.
function guardDigs(runner, bot) {
  const dig = bot.dig.bind(bot);
  const equip = bot.equip.bind(bot);
  const placeBlock = bot.placeBlock.bind(bot);
  const lookAt = bot.lookAt?.bind(bot);
  let resets = 0, stale = false, looking = null;
  for (const ev of ['path_reset', 'goal_updated', 'path_stop']) bot.on?.(ev, () => resets++);
  const mark = () => ({stops: runner.cancelEpoch || 0, before: resets, own: bot.pathfinder?.isMining?.() || bot.pathfinder?.isBuilding?.()});
  const moved = (m) => (runner.cancelEpoch || 0) !== m.stops || (m.own && resets !== m.before);
  bot.equip = async (...args) => {
    const m = mark();
    const done = await equip(...args);
    if (moved(m)) {
      stale = true;
      setImmediate(() => { stale = false; }); // the pathfinder's dig follows in the same microtask chain
      throw new Error('Equip aborted: the job was stopped or the path was reset');
    }
    return done;
  };
  // Mineflayer's own dig and placeBlock await lookAt before the packet goes out, so a Stop or a path
  // reset in that await would still start the dig or placement (Codex R2-2, R3-2). The wrappers below
  // leave their context for the lookAt call they make synchronously; lookAt re-checks it when the look is done.
  if (lookAt) {
    bot.lookAt = async (...args) => {
      const c = looking;
      await lookAt(...args);
      const why = c && (moved(c.m) || runner.current?.cancelled ? `${c.verb} aborted: the job was stopped or the path was reset` : c.recheck());
      if (why) throw new Error(why);
    };
  }
  const withLook = (verb, fn, recheck) => (...args) => {
    looking = {verb, m: mark(), recheck: () => recheck(...args)};
    try { return fn(...args); } finally { looking = null; }
  };
  const digRefusal = (block) => {
    const p = block?.position;
    if (runner.current?.cancelled || stale) return 'Digging aborted: the job was stopped';
    if (p && insideAreas(runner.protectedAreas, p.x, p.z, p.y) && !runner.mayBuild?.(p)) return 'Digging aborted: protected area'; // as the pathfinder: a zone keeps its height
    if (p && runner.reserved?.(p.x, p.y, p.z)) return 'Digging aborted: that block holds up the base or a shaft step';
    const live = p && bot.blockAt(p);
    if (p && (!live || live.name !== block.name || (block.stateId !== undefined && live.stateId !== block.stateId))) return 'Digging aborted: the block changed';
    // A walk may dig only what the job allows (excavate: natural ground, never its own walls).
    if (runner.digOnly && bot.pathfinder?.isMining?.() && !runner.digOnly.test(block.name)) return `Digging aborted: ${block.name} is not part of the job`;
    if (p && bot.pathfinder?.isMining?.() && outsideBox(runner.digBox, p)) return 'Digging aborted: a walk may not dig outside the farm or the shaft strip';
    const danger = p && unsafeDig(bot, p); // a fluid next to it, or a drop of more than 3 below the bot
    return danger ? `Digging aborted: ${danger}` : null;
  };
  const placeRefusal = (ref, face) => {
    const p = ref?.position && face ? ref.position.plus(face) : null;
    if (runner.current?.cancelled || stale) return 'Placing aborted: the job was stopped';
    if (p && insideAreas(runner.protectedAreas, p.x, p.z, p.y) && !runner.mayBuild?.(p)) return 'Placing aborted: protected area';
    // Water that waters a field (farmland within 4 blocks) is never filled: the pathfinder bridged both new water
    // holes of the wheat fields with cobblestone, and the fields dried out again (main server 2026-10-18).
    if (p && bot.blockAt(p)?.name === 'water') {
      for (let dx = -4; dx <= 4; dx++) for (let dz = -4; dz <= 4; dz++) for (const dy of [0, -1]) {
        if (bot.blockAt(p.offset(dx, dy, dz))?.name === 'farmland') return 'Placing aborted: that water waters a field';
      }
    }
    return null;
  };
  const nativeDig = withLook('Digging', dig, digRefusal);
  bot.dig = (block, ...rest) => {
    const why = digRefusal(block);
    if (why) return Promise.reject(new Error(why));
    const p = block?.position;
    // Walls of a finished tower floor went missing during builds, and nothing said which step dug them (2026-11-18).
    if (p && BUILT.test(block.name)) runner.emit('info', `dug ${block.name} at ${p.x} ${p.y} ${p.z} (${bot.pathfinder?.isMining?.() ? 'on a walk' : 'aimed'}: ${String(runner.current?.t?.doing || runner.current?.type || 'no job').slice(0, 80)})`);
    return nativeDig(block, ...rest);
  };
  // Block and entity activation (bone meal, a bed, shears) look first too; only Stop matters there (R5-1).
  // mineflayer's openBlock (openContainer) calls activateBlock without awaiting it: a refusal there was an
  // unhandled rejection and ended the whole process (a schematic job replaced while it opened a chest,
  // sandbox 2026-10-13). It counts as handled; whoever awaits the promise still gets the error.
  for (const fn of ['activateBlock', 'activateEntity', 'activateEntityAt']) {
    if (!bot[fn]) continue;
    const native = withLook('Activating', bot[fn].bind(bot), () => null);
    bot[fn] = (...args) => {
      const p = runner.current?.cancelled ? Promise.reject(new Error('Activating aborted: the job was stopped')) : native(...args);
      p?.catch?.(() => {});
      return p;
    };
  }
  // ... and then waits for a window that never opens: give up after 10 s.
  if (bot.openContainer) {
    const open = bot.openContainer.bind(bot);
    bot.openContainer = (...args) => {
      let timer;
      return Promise.race([open(...args), new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('the container did not open within 10 s')), 10000); })])
        .finally(() => clearTimeout(timer));
    };
  }
  const nativePlace = withLook('Placing', placeBlock, placeRefusal);
  bot.placeBlock = (ref, face, ...rest) => {
    const why = placeRefusal(ref, face);
    if (why) return Promise.reject(new Error(why));
    // A step straight up from the bot's own column is a pillar: remember it (pillars.js) while it chops; and in any
    // job every block the pathfinder places out in the open or under leaves, a tower step or a bridge (146 towers left
    // above y 67 in 2.3 days, main server 2026-10-18; bridges of cobblestone and dirt among 857 junk blocks round the
    // base, 2026-10-20). Under a roof of stone it is the way back and stays; a job's own placements (a build, a shelter
    // lid) are never scaffolding.
    const p = ref.position.plus(face), held = bot.heldItem?.name;
    const climb = PILLAR_BLOCKS.includes(held) &&
      ((PILLAR_JOBS.has(runner.current?.type) && pillars.isPillarStep(face, ref.position, bot.entity.position)) ||
        (!!bot.pathfinder?.isBuilding?.() && pillars.openAbove((x, y, z) => bot.blockAt(new Vec3(x, y, z)), p.x, p.y, p.z)));
    return nativePlace(ref, face, ...rest).then((out) => {
      if (climb) pillars.record(runner.pillars, p.x, p.y, p.z, held);
      return out;
    });
  };
}

const DIG_REACH = 5;
// Eyes (1.62 above the feet) to the block's centre.
const withinReach = (bot, pos) => bot.entity.position.offset(0, 1.62, 0).distanceTo(pos.offset(0.5, 0.5, 0.5)) <= DIG_REACH;

// true only when this bot dug the block; false when it was gone already, changed, or the dig got
// no answer. expect(name) says which block may be dug (default: the one there now); it is checked
// again after every walk and equip, so a block swapped meanwhile (a player's torch) stays.
// Digging with a sword costs it 2 durability a block, and mineflayer-tool keeps a held sword when nothing digs faster
// (with no free slot it has no empty hand to offer): hold a plain block instead (bot2's diamond sword, 2026-10-16).
async function unarm(bot) {
  if (!/_sword$/.test(bot.heldItem?.name || '')) return;
  if (bot.inventory.emptySlotCount() > 0) return bot.unequip('hand');
  const plain = bot.inventory.items().find((i) => !TOOL_RE.test(i.name) && !bot.registry.foodsByName?.[i.name]);
  if (plain) await bot.equip(plain, 'hand');
}

// The pathfinder digs its way with the first inventory item when none is faster than a hand, often the sword: bot50
// dug a tunnel's stone with it after its pickaxe wore out (sandbox 2026-10-18). Then a plain block, as in unarm.
function pathTool(bot, block, best) {
  const tool = best(block);
  const time = (i) => block.digTime(i ? i.type : null, false, false, false, [], bot.entity?.effects || {});
  if (tool && time(tool) < time(null)) return tool;
  return bot.inventory.items().find((i) => !TOOL_RE.test(i.name) && !bot.registry.foodsByName?.[i.name]) || null;
}

// The right tool for every dig, made from what the bot carries, best first: iron (3 ingots), stone (cobblestone or
// cobbled deepslate), else wood; a wooden one held is replaced as soon as the stone or iron is there. Soil wore out
// bot2's shovels and it dug on with its sword (2026-10-16); bot2 chopped by hand between wooden axes with no cobblestone
// left (2026-10-19). Golden tools wear out first: they count as wood. Stone or better held: nothing to do.
const TOOL_TIERS = ['wooden', 'stone', 'iron', 'diamond', 'netherite'];
const TOOL_HEADS = {pickaxe: 3, axe: 3, shovel: 1};
function toolsToMake(items, kind) {
  const n = (re) => items.filter((i) => re.test(i.name)).reduce((s, i) => s + (i.count ?? 1), 0);
  const held = Math.max(-1, ...items.filter((i) => i.name.endsWith(`_${kind}`)).map((i) => Math.max(0, TOOL_TIERS.indexOf(i.name.slice(0, -kind.length - 1)))));
  if (held >= 1) return [];
  const planks = n(/_planks$/) + 4 * n(/_(log|stem)$/), handle = n(/^stick$/) >= 2 ? 0 : 2; // 2 planks make the sticks
  const heads = TOOL_HEADS[kind];
  return [['iron', n(/^iron_ingot$/) >= heads && planks >= handle], ['stone', n(/^(cobblestone|cobbled_deepslate|blackstone)$/) >= heads && planks >= handle],
    ['wooden', held < 0 && planks >= heads + handle]].filter(([, ok]) => ok).map(([tier]) => `${tier}_${kind}`);
}
async function ensureTool(r, job, block, make = (rr, j, item) => crafting.ensureItem(rr, child(j), item, 1)) {
  const kind = /mineable\/(pickaxe|axe|shovel)/.exec(block?.material || '')?.[1]; // also "plant;mineable/axe"
  const tried = (r.toolTriedAt ||= {});
  // A table placed beside a road bot stands on its road: it carries its pickaxes and digs the rest by hand.
  if (!kind || job.type === 'highway' || Date.now() - (tried[kind] || 0) < 120000) return;
  const items = toolsToMake(r.bot.inventory.items(), kind);
  if (!items.length) return;
  tried[kind] = Date.now();
  let why = '';
  for (const item of items) {
    try {
      await make(r, job, item);
      r.emit('info', `made a ${item} for digging`);
      return;
    } catch (e) {
      guard(job);
      why ||= e.message;
    }
  }
  r.emit('info', `no ${kind} made: ${why.slice(0, 80)}`); // the dig goes on with what there is
}

async function digAt(r, job, pos, expect = null, {pickup = true, stay = false} = {}) {
  const {bot} = r;
  let block = bot.blockAt(pos);
  if (!block || block.name.endsWith('air')) return false;
  const first = block.name;
  // The owner may build XP farms on spawners: they are lit, never dug (main server 2026-10-18).
  if (first === 'spawner') throw new Error('refusing to dig a monster spawner');
  const want = expect || ((n) => n === first);
  if (!want(block.name)) return false;
  const tools = block.harvestTools ? Object.keys(block.harvestTools).map(Number) : null;
  if (tools && !bot.inventory.items().some((i) => tools.includes(i.type))) {
    // Name the tools: "a pickaxe" sent a stone-pickaxe bot back to gold ore (lab, 2026-10-10).
    const names = tools.map((t) => bot.registry.items[t]?.name).filter(Boolean).sort();
    throw new Error(`needs a tool that can harvest ${block.name}: ${names.join(', ') || 'a pickaxe'}`);
  }
  await ensureTool(r, job, block);
  guard(job);
  try {
    // GoalLookAtBlock raycasts against collision shapes: a block without one (wheat, flowers, grass) is never seen, so
    // every walk ran to the 4 s search timeout, some 20 s a cell (sandbox wheat plot, 2026-10-20).
    const sight = block.boundingBox === 'empty' ? {} : {goal: new goals.GoalLookAtBlock(pos, bot.world, {reach: 4})};
    if (!stay || !withinReach(bot, pos)) await goNear(r, job, pos.x, pos.y, pos.z, 4, {...sight, doing: `walking to ${block.name} near ${at(pos)}${tally(job)}`});
  } catch (e) {
    // No spot within 4 (the last cells of a shaft layer, seen from its stair step): the server takes a dig
    // up to its interaction range (4.5) plus a margin, so a block within DIG_REACH of the eyes is dug from
    // here. The walk's false arrivals hid this until settledGoto (self-test shaft, 2026-10-11).
    guard(job);
    if (!/could not reach/.test(e.message) || !withinReach(bot, pos)) throw e;
  }
  guard(job);
  block = bot.blockAt(pos);
  if (!block || block.name.endsWith('air') || !want(block.name)) return false;
  let danger = unsafeDig(bot, pos);
  if (danger && / next to it$/.test(danger) && (await sealFluids(r, job, pos))) danger = unsafeDig(bot, pos);
  if (danger) throw new Error(`unsafe: ${danger}`);
  job.t.doing = `mining ${block.name}${tally(job)} near ${at(pos)}`;
  // A dig the server never answers hangs forever: give it 25 s, then try another block.
  // A fight ends a dig on purpose (see Combat.fight): wait until it is over and dig again.
  // Resolves true when the server never answered, false when dug, null when the block is gone.
  const attempt = async () => {
    for (let tries = 0; ; tries++) {
      await bot.tool.equipForBlock(block, {}).catch(() => {});
      await unarm(bot).catch(() => {});
      guard(job); // a Stop during the equip must not dig
      block = bot.blockAt(pos);
      if (!block || block.name.endsWith('air') || !want(block.name)) return null;
      let digTimer;
      try {
        return await Promise.race([bot.dig(block, true).then(() => false), new Promise((res) => (digTimer = setTimeout(() => res(true), 25000)))]);
      } catch (e) {
        if (!/Digging aborted/.test(e.message) || tries >= 3 || Date.now() - (r.combat?.lastFight || 0) > 2000) throw e;
        while (Date.now() - (r.combat?.lastFight || 0) < 1500) {
          guard(job);
          await sleep(250);
        }
      } finally {
        clearTimeout(digTimer);
      }
    }
  };
  let gave = await attempt();
  if (gave === null) return false;
  if (gave) {
    bot.stopDigging();
    const why = digWhy(bot, block, pos);
    block = bot.blockAt(pos);
    if (block && !block.name.endsWith('air')) {
      // Safety net: the server needs 5x-25x longer while the bot is airborne or in water; settle, then dig once more.
      r.emit('info', `digging ${block.name} at ${at(pos)} got no answer, trying once more: ${why}`);
      for (let i = 0; i < 12 && (!bot.entity.onGround || bot.entity.isInWater); i++) {
        guard(job);
        await sleep(250);
      }
      gave = await attempt();
      if (gave === null) return false;
    }
    if (gave) {
      bot.stopDigging();
      r.emit('info', `digging ${block.name} at ${at(pos)} got no answer: skipped (${digWhy(bot, block, pos)})`);
      return false;
    }
  }
  // Walk over the drops near the block (items merge and fly a little). A schematic site's ground is left
  // lying: three bots chased each other's dirt for a minute per block (sandbox, 2026-10-13).
  if (!pickup) return true;
  await sleep(400);
  // A drop that fell more than 1.5 below the block is left (one dug at eye level lands at the feet): over the shaft each
  // dig's cobblestone fell into the pit and the plaza's builder spent up to 90 s on every one (main server 2026-10-19).
  const drops = Object.values(bot.entities).filter((e) => e.name === 'item' && e.position.distanceTo(pos) <= 4 && e.position.y >= pos.y - 1.5);
  for (const d of drops) {
    guard(job);
    await goNear(r, job, d.position.x, d.position.y, d.position.z, 0.8, {doing: 'picking up the drops'}).catch(() => {});
  }
  if (/_log$/.test(block.name)) await replant(r, pos, block.name).catch(() => {});
  return true;
}

// Dig back down the pillars this job climbed (only cells it placed, still the same block, outside protected
// areas). `target` ({x, z}: the next log) keeps the pillars beside it. One try each, tallest first, from the
// ground at reach; a taller one may need a new step, which the next call removes.
async function unpillar(r, job, target = null) {
  if (!r.pillars?.size) return;
  const feet = PILLAR_JOBS.has(job.type) ? null : r.bot.entity?.position; // a chop climbs down by digging; any other job stands where it arrived
  // A walk ends where it was sent: no trip back into the pit it climbed out of (the cells stay recorded).
  const within = job.type === 'goto' ? 5 : PILLAR_JOBS.has(job.type) ? null : UNPILLAR_REACH;
  const blockAt = (x, y, z) => r.bot.blockAt(new Vec3(x, y, z));
  const cells = pillars.due(r.pillars, {blockAt, protectedAt: (x, z, y) => insideAreas(r.protectedAreas, x, z, y), target, feet, within});
  let failed = 0;
  for (const c of cells) {
    guard(job);
    if (failed >= TIDY_FAILS) return;
    if (outOfTidyReach(r, c)) continue;
    // A recorded cell still on top (a failed one goes to r.stray): digging this one would leave a floating stub (K15, 2026-11-19).
    const up = pillars.key(c.x, c.y + 1, c.z);
    if (r.pillars.has(up) || r.stray?.has(up)) continue;
    r.pillars.delete(pillars.key(c.x, c.y, c.z));
    try {
      await digAt(r, job, new Vec3(c.x, c.y, c.z), (n) => n === c.name);
    } catch (e) {
      failed++;
      pillars.retry(r.stray, c, job.cancelled ? 0 : 1); // tried again at a later job end near it (clearStray)
      guard(job);
      r.emit('info', `pillar at ${c.x} ${c.y} ${c.z} left standing: ${e.message.slice(0, 60)}`);
    }
  }
}

// A job's own pillar this far off waits: bot2 walked back to a 40-high one after a remove plan, failed on its top cells
// ("Took to long to decide path") and was left up at y 94 (K15, main server 2026-11-19).
const UNPILLAR_REACH = 32;
const TIDY_FAILS = 2; // failed digs per job-end pass; the rest waits for a later job end (K15)
const TIDY_REACH_UP = 5; // standing at most at tidyTop, a cell higher than this above it is out of reach: kept, not tried (K24)
const outOfTidyReach = (r, c) => r.tidyTop != null && c.y > r.tidyTop + TIDY_REACH_UP;
const STRAY_REACH = 40; // blocks from the bot: a dead life's leftover scaffold is dug when a later job ends this close, never a trek across the world
const STRAY_PER_JOB = 16; // at most this many per job end, so a finish stays quick; a tall column comes down top-down over the next few finishes

// Scaffold a past death or disconnect left standing (r.stray, from reportScaffold): at a job's end, dig the floating
// leftovers within reach, tallest first, so the dirt pillars around where a bot works come down over time. Only the
// bot's own recorded block, still open to the sky, outside protected areas; a roofed or buried cell stays.
async function clearStray(r, job) {
  if (!r.stray?.size || !r.bot?.entity) return;
  const feet = r.bot.entity.position;
  const blockAt = (x, y, z) => r.bot.blockAt(new Vec3(x, y, z));
  const open = (x, y, z) => pillars.openAbove(blockAt, x, y, z);
  const cells = pillars.due(r.stray, {blockAt, protectedAt: (x, z, y) => insideAreas(r.protectedAreas, x, z, y), feet, within: STRAY_REACH, open}).slice(0, STRAY_PER_JOB);
  let failed = 0;
  for (const c of cells) {
    guard(job);
    if (failed >= TIDY_FAILS) return;
    if (outOfTidyReach(r, c)) continue;
    r.stray.delete(pillars.key(c.x, c.y, c.z));
    try {
      await digAt(r, job, new Vec3(c.x, c.y, c.z), (n) => n === c.name);
    } catch (e) {
      failed++;
      pillars.retry(r.stray, c, job.cancelled ? 0 : 1);
      guard(job); // a stop is not a failure; the rest waits for a later job end
    }
  }
}

// Where a log came off dirt or grass, plant the matching sapling again (the
// forest around a shift's chest was felled bare within a day). Not in protected areas.
const SOIL = new Set(['dirt', 'grass_block', 'podzol', 'coarse_dirt', 'rooted_dirt', 'moss_block', 'mud']);
async function replant(r, pos, logName) {
  const {bot} = r;
  const sapling = bot.inventory.items().find((i) => i.name === logName.replace(/_log$/, '_sapling'));
  const below = bot.blockAt(pos.offset(0, -1, 0));
  if (!sapling || !below || !SOIL.has(below.name) || insideAreas(r.protectedAreas, pos.x, pos.z)) return;
  if (!bot.blockAt(pos)?.name.endsWith('air') || bot.entity.position.distanceTo(pos) > 4.5) return;
  await bot.equip(sapling, 'hand');
  await bot.placeBlock(below, new Vec3(0, 1, 0)).catch(() => {});
  await sleep(250);
  if (/_sapling$/.test(bot.blockAt(pos)?.name || '')) r.emit('info', `replanted ${sapling.name} at ${at(pos)}`);
}

// Report a chest's contents, with its coordinates, to the shared picture (the keeper and the plan plan from the
// observations of their own chest only).
function noteStock(r, job, chest, pos = job.args) {
  const {x, y, z} = pos;
  const items = {};
  for (const it of chest.containerItems()) items[it.name] = (items[it.name] || 0) + it.count;
  r.world?.noteStock(r.name, items, Number.isInteger(chest.inventoryStart) ? chest.inventoryStart - chest.containerItems().length : null, {x, y, z}); // the container's slots minus the stacks in it
}
// "64 cobblestone, 12 coal, 3 more kinds": what a deposit put in, biggest first (an event is 200 characters).
function depositList(byName) {
  const all = Object.entries(byName).sort((a, b) => b[1] - a[1]);
  return [...all.slice(0, 4).map(([n, c]) => `${c} ${n}`), ...(all.length > 4 ? [`${all.length - 4} more kinds`] : [])].join(', ');
}
// "logs" stands for every kind of log; anything else is an exact item name.
const itemMatcher = (what) => (what === 'logs' ? (n) => n.endsWith('_log') : what === 'wool' ? (n) => n.endsWith('_wool') : what === 'coal' ? (n) => n === 'coal' || n === 'charcoal' : (n) => n === what);

// A bot's diorite pillar kept storage shut (2026-10-16): clear any pillar block, including dirt grown into grass.
const SCAFFOLD = new Set([...PILLAR_BLOCKS, 'grass_block']);
// The left half's partner lies clockwise of `facing`, the right half's counter-clockwise (read off
// double chests on the live server, 2026-10-10: north-facing left at x, right at x+1).
const PARTNER_STEP = {north: [1, 0], south: [-1, 0], east: [0, 1], west: [0, -1]};
function partnerOf(bot, block) {
  const {type, facing} = block.getProperties?.() || {};
  const step = PARTNER_STEP[facing];
  if (!step || (type !== 'left' && type !== 'right')) return null;
  const s = type === 'left' ? 1 : -1;
  const b = bot.blockAt(block.position.offset(s * step[0], 0, s * step[1]));
  const q = b?.name === block.name && b.getProperties?.();
  return q && q.facing === facing && q.type === (type === 'left' ? 'right' : 'left') ? b : null;
}
async function openChest(r, job, block) {
  const {bot} = r;
  // A double chest stays shut when either half is covered. Its partner is the one block that the
  // half's left/right and facing point to (a single chest or another pair beside it is not one).
  const partner = partnerOf(bot, block);
  for (const half of /chest/.test(block.name) ? [block, partner].filter(Boolean) : []) {
    guard(job); // a Stop between the covers digs nothing more
    const p = half.position.offset(0, 1, 0);
    const above = bot.blockAt(p);
    // Only a solid, light-blocking block keeps a chest shut: a chest stacked on a chest (the storage
    // walls are two high) or glass does not (filechests refused the lower row, 2026-10-10).
    // A hopper neither: the iron storage hall's pullers sit on its chests (main server 2026-10-19).
    if (!above || above.boundingBox !== 'block' || /(^|_)chest$|glass|^hopper$/.test(above.name)) continue;
    if (!SCAFFOLD.has(above.name) || insideAreas(r.protectedAreas, p.x, p.z)) throw new Error(`${block.name} at ${at(half.position)} is covered by ${above.name}`);
    job.t.doing = `clearing ${above.name} off the chest`;
    r.emit('info', `chest at ${at(half.position)} was covered by ${above.name}: digging it away`);
    const cover = above.name;
    if (!(await digAt(r, job, p, (name) => name === cover))) throw new Error(`could not clear ${cover} off the chest at ${at(half.position)}`);
  }
  guard(job);
  const win = await bot.openContainer(block);
  indexChest(r, block, partner, win);
  return win;
}

// The storage index (world.chests) is fed from here only, on open and again on close: every chest job
// funnels through openChest. Only chests in a 'storage' zone and the base chest are indexed. A double is
// keyed by its smaller half (x, then z) so both halves are one entry.
function indexChest(r, block, partner, win) {
  try {
    const a = block.position, b = partner?.position || a;
    const low = b.x < a.x || (b.x === a.x && b.z < a.z) ? b : a;
    const mine = (p) => inZone('storage', p.x, p.y, p.z) || storage.sameXYZ(p, planConfig.BASE.chest);
    const shared = r.world?.noteChest && (mine(a) || mine(b));
    if (!shared && !r.farmChests) return;
    const note = () => {
      const items = {};
      for (const it of win.containerItems()) items[it.name] = (items[it.name] || 0) + it.count;
      const used = win.containerItems().length;
      if (shared) r.world.noteChest(`${low.x},${low.y},${low.z}`, items, Number.isInteger(win.inventoryStart) ? win.inventoryStart - used : null);
      r.farmChests?.set(`${low.x},${low.y},${low.z}`, {items}); // a road's job: what it read on this trip is all it may use
    };
    note();
    win.once?.('close', note);
  } catch {} // the index is a convenience: never fail a chest job over it
}

// Where a job may empty the inventory: a shift's own chest, else the supply chest.
const chestOf = (r, job) => (job.type === 'shift' ? {x: job.args.x, y: job.args.y, z: job.args.z} : r.prefs?.chest || r.supplyChest);
const edible = (bot, it) => bot.registry.foodsByName[it.name] && !AVOID_FOOD.has(it.name);
const canHarvest = (bot, id) => {
  const tools = bot.registry.blocks[id]?.harvestTools;
  return !tools || bot.inventory.items().some((i) => tools[i.type]);
};
// A child job: shares cancellation with `job`, has its own counters and arguments.
// A shaft's stair step must hold: gravel or sand would fall once the layer below is dug, and air,
// water or lava is no step. Replace it with stone bricks (else cobblestone) while the block under it still stands.
const LOOSE = /^(air|cave_air|gravel|sand|red_sand|water|lava)$/;
async function fixStep(r, job, x, y, z) {
  const Vec3 = require('vec3').Vec3;
  const b = r.bot.blockAt(new Vec3(x, y, z));
  if (!b || !LOOSE.test(b.name)) return;
  try {
    if (/sand|gravel/.test(b.name)) await digAt(r, job, b.position, (n) => n === b.name);
    await JOBS.place(r, child(job, {type: 'place', args: {item: r.bot.inventory.items().some((i) => i.name === 'stone_bricks') ? 'stone_bricks' : 'cobblestone', x, y, z}}));
  } catch (e) {
    guard(job);
    r.emit('info', `stair step at ${x} ${y} ${z} not fixed: ${e.message.slice(0, 80)}`);
  }
}

// A box that would dig the ground under the supply chest fails before it digs anything.
function refuseSupport(r, {x1, z1, x2, z2, y1, y2}) {
  for (let x = x1; x <= x2; x++) for (let z = z1; z <= z2; z++) for (let y = y1; y <= y2; y++) {
    if (r.supportsChest?.(x, y, z)) throw new Error(`${x} ${y} ${z} holds up the supply chest`);
  }
}

// The cells of a layer in growing squares from one of its corners (0-3), so bots that start at
// different corners dig apart until they meet; corner -1 (a room) goes row by row.
function layerOrder(x1, z1, x2, z2, corner) {
  const cx = corner & 1 ? x2 : x1, cz = corner & 2 ? z2 : z1;
  const cells = [];
  for (let x = x1; x <= x2; x++) for (let z = z1; z <= z2; z++) cells.push([x, z]);
  const d = ([x, z]) => Math.max(Math.abs(x - cx), Math.abs(z - cz)) * 1000 + Math.abs(x - cx) + Math.abs(z - cz);
  return corner < 0 ? cells : cells.sort((a, b) => d(a) - d(b));
}

const child = (job, extra = {}) => Object.assign(Object.create(job), {collected: 0, progress: '', ...extra});

// Keep a long job going without the owner: replace a broken pickaxe, fetch food
// when hungry and carrying none, empty a full inventory. Called before every
// block of collect(); the helpers below may call collect themselves (logs for
// a new pickaxe), hence the guard.
// Torches: where the block light at the bot's feet is below TORCH_BELOW, put a
// torch there (it shines 14, so they land about every 7 blocks and nothing in
// between gets back to light 0, where monsters spawn). Out of torches: craft 4
// when there is coal or charcoal (sticks come from planks).
const TORCH_BELOW = 7;
// A torch shines 14 and loses 1 per block of walking distance; a floor spot is lit enough from 8 up. A fixed grid of 8
// left the middle of four torches at 6 (2026-10-20): torches are chosen so that every dark spot is within 6 of one,
// each time the one that lights the most spots still dark.
const LIGHT_GOAL = 8, LIGHT_REACH = 14 - LIGHT_GOAL;
const REACH_OFFSETS = [];
for (let dx = -LIGHT_REACH; dx <= LIGHT_REACH; dx++) for (let dy = -LIGHT_REACH; dy <= LIGHT_REACH; dy++) for (let dz = -LIGHT_REACH; dz <= LIGHT_REACH; dz++) if (Math.abs(dx) + Math.abs(dy) + Math.abs(dz) <= LIGHT_REACH) REACH_OFFSETS.push([dx, dy, dz]);
function lightCandidates(box, blockAt, protectedAt = () => false, torchNear = () => false, chestNear = () => false) {
  const dark = new Map(); // "x,y,z" -> {x, y, z, host}: a floor spot below LIGHT_GOAL; host: a torch may stand there
  const air = ['air', 'cave_air'];
  for (let x = box.x1; x <= box.x2; x++) for (let z = box.z1; z <= box.z2; z++) {
    if (protectedAt(x, z)) continue;
    for (let y = box.y1; y + 2 <= box.y2; y++) {
      const ground = blockAt(x, y, z), feet = blockAt(x, y + 1, z), head = blockAt(x, y + 2, z);
      if (!ground || ground.boundingBox !== 'block' || !feet || !head || !air.includes(feet.name) || !air.includes(head.name)) continue;
      if ((feet.light ?? 15) >= LIGHT_GOAL || torchNear(x, y + 1, z)) continue;
      dark.set(`${x},${y + 1},${z}`, {x, y: y + 1, z, host: !/farmland|leaves|_leaves|_slab|glass|water|lava|wheat|crop/.test(ground.name) && !chestNear(x, z)});
    }
  }
  const out = [];
  const near = (p) => REACH_OFFSETS.map(([dx, dy, dz]) => dark.get(`${p.x + dx},${p.y + dy},${p.z + dz}`)).filter(Boolean);
  for (const first of dark.values()) {
    if (!dark.has(`${first.x},${first.y},${first.z}`)) continue; // lit by a torch picked meanwhile
    let best = null;
    for (const c of near(first)) {
      if (!c.host) continue;
      const n = near(c).length;
      if (!best || n > best.n) best = {c, n};
    }
    if (!best) { dark.delete(`${first.x},${first.y},${first.z}`); continue; } // nowhere to put a torch for it
    out.push({x: best.c.x, y: best.c.y, z: best.c.z});
    for (const q of near(best.c)) dark.delete(`${q.x},${q.y},${q.z}`);
  }
  return out;
}
function spawnerTorchSpot(pos, blockAt) {
  const top = {x: pos.x, y: pos.y + 1, z: pos.z};
  if (['air', 'cave_air'].includes(blockAt(top.x, top.y, top.z)?.name)) return {spot: top, face: new Vec3(0, 1, 0)};
  for (const d of [new Vec3(1, 0, 0), new Vec3(-1, 0, 0), new Vec3(0, 0, 1), new Vec3(0, 0, -1)]) {
    const spot = {x: pos.x + d.x, y: pos.y, z: pos.z + d.z};
    if (['air', 'cave_air'].includes(blockAt(spot.x, spot.y, spot.z)?.name)) return {spot, face: d};
  }
  return null;
}
// A shaft gets a wall torch every 8 blocks of depth; its rim wall one every 6 blocks.
const shaftTorchDue = (top, y) => top - y > 0 && (top - y) % 8 === 0;
const rimTorchDue = (placed) => placed > 0 && placed % 6 === 0;
// `wall`: a shaft or rim torch - placed even where the light is still fine (it lights the way down), on
// a wall only (a floor torch would be dug away with the next layer), and never blocks the dig.
async function lightUp(r, job, ids = [], {wall = false} = {}) {
  const {bot} = r;
  if (!(r.getSettings?.().torches ?? true) || r.combat.busy || bot.currentWindow) return;
  if (Date.now() - (r.torchAt || 0) < 3000) return;
  const feet = bot.entity.position.floored();
  const here = bot.blockAt(feet), below = bot.blockAt(feet.offset(0, -1, 0));
  if (!here || here.name !== 'air' && here.name !== 'cave_air' || !below || below.boundingBox !== 'block' || (!wall && (here.light ?? 15) >= TORCH_BELOW)) return;
  if (insideAreas(r.protectedAreas, feet.x, feet.z)) return;
  // The client's light data lags behind a fresh torch: also count torches close by.
  const torchIds = ['torch', 'wall_torch'].map((n) => bot.registry.blocksByName[n]?.id).filter((id) => id !== undefined);
  if (bot.findBlock({matching: torchIds, maxDistance: 5})) return;
  r.torchAt = Date.now();
  if (!bot.inventory.items().some((i) => i.name === 'torch')) {
    if (!bot.inventory.items().some((i) => i.name === 'coal' || i.name === 'charcoal') || Date.now() - (r.torchCraftAt || 0) < 300000) return;
    r.torchCraftAt = Date.now(); // one try per 5 min, so a missing recipe input cannot stall the job
    await crafting.ensureItem(r, child(job), 'torch', 4);
    guard(job);
  }
  const torch = bot.inventory.items().find((i) => i.name === 'torch');
  if (!torch) return;
  // On a wall at head height when there is one (digging down or along a
  // tunnel leaves it alone), else on the floor at the bot's feet.
  const head = feet.offset(0, 1, 0);
  let ref = null, face = null, spot = feet;
  // Never on a block of the job's target type: digging it next drops the torch.
  // Not on the wall it faces: in a tunnel that is the block it digs next, and the torch fell with it (bot20 placed 8 in
  // two minutes, 7 were gone, main server 2026-10-20). yaw 0 looks at -z.
  const fx = -Math.sin(bot.entity.yaw), fz = -Math.cos(bot.entity.yaw);
  const ahead = (d) => (Math.abs(fx) > Math.abs(fz) ? d.x === Math.sign(fx) : d.z === Math.sign(fz));
  if (['air', 'cave_air'].includes(bot.blockAt(head)?.name)) {
    for (const d of [new Vec3(1, 0, 0), new Vec3(-1, 0, 0), new Vec3(0, 0, 1), new Vec3(0, 0, -1)]) {
      if (ahead(d)) continue;
      const w = bot.blockAt(head.plus(d));
      if (w && w.boundingBox === 'block' && !ids.includes(w.type) && !insideAreas(r.protectedAreas, w.position.x, w.position.z)) { ref = w; face = d.scaled(-1); spot = head; break; }
    }
  }
  if (!ref) {
    if (wall || ids.includes(below.type)) return; // the floor itself is a target: it would fall off
    ref = below; face = new Vec3(0, 1, 0);
  }
  const held = bot.heldItem;
  await bot.equip(torch, 'hand');
  await bot.placeBlock(ref, face).catch(() => {}); // placeBlock may time out waiting for the update; check the world instead
  await sleep(250);
  if (!/torch$/.test(bot.blockAt(spot)?.name || '')) throw new Error(`torch at ${at(spot)} did not stay`);
  r.emit('info', `placed a torch at ${at(spot)} (light was ${here.light})`);
  if (held && held.name !== 'torch') await bot.equip(held, 'hand').catch(() => {});
}

// Stone and dirt that ore and log jobs dig through (an idea from the Jarvis plugin):
// keep one stack of cobblestone for torches, crafting and patching, throw the rest
// away so the bot goes to the chest for ore, not for rubble.
// What a deposit leaves with the bot for the next tool (ensureTool): bot2 handed all its cobblestone to the plaza store
// and chopped on with wooden axes (2026-10-19).
const TOOL_STOCK = {cobblestone: 6};
// What stays with the bot on a deposit: TOOL_STOCK, prefs.keep and the job's own keep, per item kind.
const keepBackOf = (r, items, keep) => {
  const spare = {...TOOL_STOCK, ...r.prefs?.keep, ...keep};
  return items.map((it) => { const k = Math.min(spare[it.name] || 0, it.count); spare[it.name] = (spare[it.name] || 0) - k; return {...it, count: it.count - k}; }).filter((it) => it.count > 0);
};
// What `deposit {own:true}` would move now: tools, armour and food stay on the bot, plus the keep lists.
const ownSpare = (r, keep) => keepBackOf(r, r.bot.inventory.items().filter((it) => !(TOOL_RE.test(it.name) || /_(helmet|chestplate|leggings|boots)$/.test(it.name) || r.bot.registry.foodsByName[it.name])), keep);
// Servants empty into their own chest when a top-level gathering job ends and nothing else is queued (Misa 2026-11-06).
// A child job (Object.create(job)) never does; the next queued job may need the items.
const EMPTIES = new Set(['mine', 'chop', 'get', 'shift', 'excavate', 'clear', 'treefarm', 'wheatfarm', 'cropfarm', 'animalfarm', 'hunt', 'produce', 'graves']);
const shouldEmpty = (job, queue, prefs, spareCount) => EMPTIES.has(job.type) && (job.status === 'done' || job.status === 'failed') && !job.interrupted
  && Object.getPrototypeOf(job) === Object.prototype && !queue.length && !!prefs?.chest && spareCount > 0;
const {JUNK} = storage;
const jobWants = (job, item) => [job.args?.block, job.args?.item].some((n) => n && (n === item || (item === 'cobblestone' && n === 'stone')));
async function tossJunk(r, job, pick = (n) => JUNK.has(n)) {
  const {bot} = r;
  // one stack of pillar material is kept: cobblestone first, else the first scaffold block carried
  const held = bot.inventory.items().map((i) => i.name);
  const keep = PILLAR_BLOCKS.find((n) => held.includes(n));
  let kept = false;
  for (const it of bot.inventory.items()) {
    if (!pick(it.name) || jobWants(job, it.name) || r.prefs?.keep?.[it.name]) continue;
    if (it.name === keep && !kept) { kept = true; continue; }
    await bot.tossStack(it).catch(() => {});
    guard(job);
  }
}

// Armour in the inventory goes on at once; no walk to a chest needed.
async function wearArmour(r) {
  const {bot} = r;
  for (const [re, slot] of [[/_helmet$/, 'head'], [/_chestplate$/, 'torso'], [/_leggings$/, 'legs'], [/_boots$/, 'feet']]) {
    if (bot.inventory.slots[bot.getEquipmentDestSlot(slot)]) continue;
    const it = bot.inventory.items().find((i) => re.test(i.name));
    if (it) await bot.equip(it, slot).catch(() => {});
  }
  // A shield goes into an empty off-hand (a totem stays there): combat blocks with it between swings.
  const shield = !bot.inventory.slots[bot.getEquipmentDestSlot('off-hand')] && bot.inventory.items().find((i) => i.name === 'shield');
  if (shield) await bot.equip(shield, 'off-hand').catch(() => {});
}

// Iron the bot carries becomes ingots (coal, charcoal, logs or planks burn; the job's own ore is left
// for the chest), then the missing iron pickaxe, sword and armour are crafted and worn. Iron it lacks
// comes from storage first, with logs to burn: a bot that died has nothing left, and 39 raw iron sat in
// the storage hall while bot1 and bot3 died 180 times in 48 h without armour or a sword (2026-10-15).
// One try per 5 min, only when there is something to do; every failure is logged and the job carries on.
// An armoury visit that left the bot without iron to craft with waits this long, not 5 minutes (review 2026-11-16).
const GEAR_IDLE_MS = 30 * 60 * 1000;
// Names of every item carried or worn, the off-hand too: inventory.items() leaves slot 45 out, so a worn shield looked missing
// and a new one was crafted at each armoury visit, the spare handed back: 37 shields there (main server 2026-11-17).
const gearOwned = (bot) => [...bot.inventory.items(), ...['head', 'torso', 'legs', 'feet', 'off-hand'].map((s) => bot.inventory.slots[bot.getEquipmentDestSlot(s)]).filter(Boolean)].map((i) => i.name);

async function ensureGear(r, job) {
  const {bot} = r;
  const n = (name) => craftingLib.count(bot, name);
  if (Date.now() - (r.gearTriedAt || 0) < 300000 || Date.now() < (r.gearIdleUntil || 0)) return;
  const ownedNow = () => gearOwned(bot);
  let owned = ownedNow();
  let wanted = gearJob.ingotsWanted(owned) - n('iron_ingot');
  // Nothing to make at all: no need either. (gearPlan(n('iron_ingot'), ...) asked what the carried iron makes, and a bot
  // with none returned before it fetched any, sandbox 2026-10-18.)
  if (!gearJob.ingotsWanted(owned)) { r.world?.dropNeed?.(r.name, 'iron_ingot'); return; }
  // A worn-out pickaxe or axe waits while a lesser one still works and no gear source is within 48: bot19's iron pickaxe
  // broke 100 blocks down at -264 2 -62 and it climbed towards the armoury twice ("could not reach", 2026-11-18) with a
  // stone pickaxe in its pack. Never a sword, shield or armour piece: those keep it alive. A block the lesser tool cannot
  // dig gets its pickaxe from upkeep (replacePickaxe).
  const src = gearSources(r)[0], me = bot.entity?.position;
  const near = src && me && Math.hypot(me.x - src.x, me.y - src.y, me.z - src.z) <= 48;
  if (!near && gearJob.gearPlan(Infinity, owned).every((item) => /^iron_(pick)?axe$/.test(item) && owned.some((n) => n.endsWith(item.slice(4))))) return;
  // The armoury first: a ready piece there is taken before a new one is crafted (spec 2026-11-15-castle-armoury).
  let atArmoury = false, fetched = false;
  if (r.gearChest && gearPoint(r) === r.gearChest && !jobWants(job, 'iron_ore')) {
    r.gearTriedAt = Date.now();
    atArmoury = true;
    await JOBS.rearm(r, child(job, {type: 'rearm', args: r.gearChest})).catch((e) => { guard(job); r.emit('info', `gear: no re-arm at the armoury: ${e.message.slice(0, 80)}`); });
    owned = ownedNow();
    wanted = gearJob.ingotsWanted(owned) - n('iron_ingot');
    if (!gearJob.ingotsWanted(owned)) { r.world?.dropNeed?.(r.name, 'iron_ingot'); return; }
  }
  // Standing at the armoury even a shield's single ingot is worth taking; elsewhere only a gap of 3 or more, as before.
  if ((wanted - n('raw_iron') >= 3 || (atArmoury && wanted > 0)) && gearSources(r).length && !jobWants(job, 'iron_ore')) {
    r.gearTriedAt = Date.now();
    // Each source in turn (the armoury, then the supply chest) until `left()` is covered; one farther than 48 only by day and
    // when the storage index says it holds the item: one shield ingot cost a walk of 520 blocks (bots-2-1, audit 2026-11-19).
    const held = (at, item) => Object.entries(r.world?.stockAt?.(at)?.items || {}).some(([k, c]) => c > 0 && (item === 'logs' ? /_log$/.test(k) : k === item));
    const fetch = async (item, left) => {
      for (const at of gearSources(r)) {
        if (left() <= 0) return;
        if (!(me && Math.hypot(me.x - at.x, me.y - at.y, me.z - at.z) <= 48) && (dark(bot) || !held(at, item))) continue;
        fetched = true; // a skipped source is no visit: only a real try earns the 30-minute rest
        await JOBS.withdraw(r, child(job, {type: 'withdraw', args: {item, count: left(), far: true, ...at}}))
          .catch((e) => { guard(job); r.emit('info', `gear: no ${item} from ${place(r, at)}: ${e.message.slice(0, 80)}`); });
      }
    };
    // Ingots first: 21 lay in the supply chest while bot2 went without armour or sword, as only raw iron was fetched
    // (2026-10-16).
    await fetch('iron_ingot', () => gearJob.ingotsWanted(owned) - n('iron_ingot'));
    if (n('iron_ingot') >= gearJob.ingotsWanted(owned)) r.world?.dropNeed?.(r.name, 'iron_ingot');
    else if (r.supplyChest && wanted > n('iron_ingot')) {
      try { r.world?.postNeed(r.name, 'iron_ingot', Math.min(256, Math.max(1, wanted - n('iron_ingot'))), r.supplyChest, 'gear: no iron_ingot from storage'); } catch {}
    }
    wanted = gearJob.ingotsWanted(owned) - n('iron_ingot');
    if (wanted - n('raw_iron') > 0) await fetch('raw_iron', () => wanted - n('raw_iron'));
    // Logs to burn, plus 2 for the sticks of the pickaxe and sword: 20 logs for 29 iron all burned and left
    // the bot with armour but no sword (sandbox, 2026-10-15).
    const smelts = Math.min(n('raw_iron'), wanted);
    const logsHeld = () => bot.inventory.items().filter((i) => /_log$/.test(i.name)).reduce((s, i) => s + i.count, 0);
    const logs = Math.ceil(smelts / 1.5) + 2 - logsHeld(), before = logsHeld();
    if (smelts >= 3 && logs > 0 && !['coal', 'charcoal'].some((f) => n(f) >= Math.ceil(smelts / 8))) await fetch('logs', () => logs - (logsHeld() - before));
  }
  if (n('raw_iron') < 3 && !n('iron_ingot')) {
    if (atArmoury || fetched) r.gearIdleUntil = Date.now() + GEAR_IDLE_MS;
    return;
  }
  const smeltN = Math.min(n('raw_iron'), wanted);
  const canSmelt = smeltN >= 1 && n('raw_iron') >= 3 && !jobWants(job, 'iron_ore') && !!craftingLib.fuelFor(bot, 'raw_iron', smeltN);
  if (!canSmelt && !gearJob.gearPlan(n('iron_ingot'), owned).length) return;
  r.gearTriedAt = Date.now();
  if (canSmelt) {
    await crafting.smelt(r, child(job, {type: 'smelt'}), 'raw_iron', smeltN)
      .then(() => r.emit('info', `smelted ${smeltN} raw iron`))
      .catch((e) => { guard(job); r.emit('info', `could not smelt the iron: ${e.message.slice(0, 80)}`); });
  }
  for (const item of gearJob.gearPlan(n('iron_ingot'), owned)) {
    try {
      await crafting.ensureItem(r, child(job), item, 1);
      r.emit('info', `made an ${item}`);
      await wearArmour(r);
    } catch (e) {
      guard(job);
      r.emit('info', `could not make an ${item}: ${e.message.slice(0, 80)}`);
    }
  }
  if (!gearJob.ingotsWanted(gearOwned(bot))) r.world?.dropNeed?.(r.name, 'iron_ingot');
}

// Food from the project's own chests when they are nearer than the supply chest: bot3 walked 240 blocks at night with
// 5-8 health from the sorter depot, 10 blocks from its chests (main server 2026-11-15). What the crew last counted only
// orders the chests (it may be stale): each is opened until one holds food.
// shortcut: food that is also a material of the build is eaten too, exclude buildJob.stillNeeded when a schematic fills chests with food.
async function siteFood(r, job) {
  const {bot} = r, top = r.current;
  if (!top || !/^(schematic|produce)$/.test(top.type)) return;
  const {Vec3} = require('vec3');
  const far = (c) => bot.entity.position.distanceTo(new Vec3(c.x, c.y, c.z));
  const dim = normDim(bot.game?.dimension);
  const has = (c) => [...(buildJob.chestStock(dim, c)?.keys() || [])].some((name) => edible(bot, {name}));
  const chests = projectChests(top.args).filter((c) => !r.supplyChest || far(c) < far(r.supplyChest)).sort((a, b) => has(b) - has(a));
  if (chests.length) r.emit('info', `hungry (food ${bot.food}, health ${Math.round(bot.health)}) and no food: looking in the project chests`);
  for (const c of chests) {
    guard(job);
    try {
      await goNear(r, job, c.x, c.y, c.z, 3, {under: true, doing: 'walking to the project chests for food'});
      const block = bot.blockAt(new Vec3(c.x, c.y, c.z));
      if (!block || !/chest|barrel/.test(block.name)) continue;
      const box = await openChest(r, job, block);
      try {
        const food = box.containerItems().find((i) => edible(bot, i));
        if (!food) continue;
        await box.withdraw(food.type, food.metadata, Math.min(32, food.count));
        buildJob.forgetChest(dim, c); // the crew counts it again
        return;
      } finally {
        box.close();
      }
    } catch (e) {
      guard(job); // a chest that is walled in or stays shut: the next one
    }
  }
}

// Food and gear, for every job's upkeep and for a builder between its cells (build.js).
async function care(r, job) {
  const {bot} = r;
  // Hurt and below food 18 it does not heal (bot2 stayed at 2.2 health at food 16 with none on it, 2026-10-16): food then too.
  const needFood = bot.food < FOOD_BELOW || (bot.health <= 10 && bot.food < 18);
  // Without a supply chest (MisaBot starved so, 2026-11-15 08:34) the site, stored wheat, the field and the hunt still feed it.
  if (needFood && !bot.inventory.items().some((i) => edible(bot, i)) && Date.now() - (r.foodTriedAt || 0) > FOOD_RETRY_MS) {
    r.foodTriedAt = Date.now();
    // Shown in the snapshot while this runs.
    r.gettingFood = true;
    try {
      await siteFood(r, job);
      if (gearPoint(r) && !bot.inventory.items().some((i) => edible(bot, i))) {
        r.emit('info', `hungry (food ${bot.food}, health ${Math.round(bot.health)}) and no food: fetching some from ${place(r, gearPoint(r))}`);
        // keep working on a failure; the retry timer asks again later
        await rearmUntil(r, job, () => bot.inventory.items().some((i) => edible(bot, i)), (e) => r.emit('info', `no food fetched: ${e.message}`));
      }
      // The chest had none: bread from stored wheat, from the wheat field, else hunt. Same 10-minute timer, so at most
      // one try per bot per 10 minutes.
      if (!bot.inventory.items().some((i) => edible(bot, i))) await storedBread(r, job);
      if (!bot.inventory.items().some((i) => edible(bot, i)) && r.wheatField) await wheatFood(r, job);
      if (!bot.inventory.items().some((i) => edible(bot, i))) await huntFood(r, job);
    } finally {
      r.gettingFood = false;
    }
  }
  // Hungry with food in hand: it eats first. Hungry with none to be had: the gear still gets made (bot1 at food 7
  // and 4.7 health went on without armour while the iron lay in storage, 2026-10-15).
  // Not during a board part: armour and shield trips pulled bots off their slices (spike, 2026-10-23).
  if (!r.boardPart && (bot.food >= FOOD_BELOW || !bot.inventory.items().some((i) => edible(bot, i)))) await ensureGear(r, job);
  // No pickaxe at all: only mining jobs replaced one, so bot50's wore out in a tunnel and the build job dug on by hand,
  // slowly and for no drops (sandbox 2026-10-18). One try per 5 minutes; the timer is set first, as the try runs jobs.
  if (!bot.inventory.items().some((i) => /_pickaxe$/.test(i.name)) && Date.now() - (r.pickaxeTriedAt || 0) > 300000) {
    r.pickaxeTriedAt = Date.now();
    await replacePickaxe(r, job, bot.registry.blocksByName.stone.id).catch((e) => { guard(job); r.emit('info', e.message.slice(0, 120)); });
  }
}

async function upkeep(r, job, ids) {
  if (job.t.upkeep) return;
  job.t.upkeep = true;
  const shown = {done: job.t.done, total: job.t.total};
  try {
    const {bot} = r;
    await lightUp(r, job, ids).catch((e) => { guard(job); r.emit('info', `no torch placed: ${e.message.slice(0, 80)}`); });
    await wearArmour(r);
    for (const id of ids) await ensureTool(r, job, bot.registry.blocks[id]); // the axe before the first log, not after
    const need = ids.find((id) => !canHarvest(bot, id));
    if (need !== undefined) await replacePickaxe(r, job, need);
    await care(r, job);
    if (job.type !== 'shift' && r.prefs?.chest) {
      // Its own chest: nothing is thrown away, and the walk back keeps the job where it was.
      if (bot.inventory.emptySlotCount() < 4) {
        const spot = bot.entity.position.floored();
        await JOBS.deposit(r, child(job, {type: 'deposit', args: {own: true}}));
        await goNear(r, job, spot.x, spot.y, spot.z, 3, {doing: 'returning to the job area'}).catch((e) => { guard(job); r.emit('info', `no way back to the job area: ${e.message.slice(0, 80)}`); });
        if (bot.inventory.emptySlotCount() < 4) throw new Error('Inventar voll mit behaltenen Sachen');
      }
      return;
    }
    if (bot.inventory.emptySlotCount() < 4 && !jobWants(job, 'cobblestone')) await tossJunk(r, job);
    if (bot.inventory.emptySlotCount() < 2) {
      const chest = chestOf(r, job);
      if (!chest) throw new Error('inventory is full and there is no supply chest to deposit into');
      await JOBS.deposit(r, child(job, {type: 'deposit', args: chest}));
      if (bot.inventory.emptySlotCount() < 2) throw new Error('inventory still full after depositing (chest full?)');
    }
  } finally {
    job.t.upkeep = false;
    Object.assign(job.t, shown); // helper jobs borrowed the counters
  }
}

// The wheat field (the `wheat` zone, r.wheatField) is the bots' own food: a hungry bot with none in the chest harvests
// the ripe wheat, replants and bakes bread there, and keeps the bread. No food was left anywhere on the main server
// and it hung on an agent choosing the field (bot1 at food 1, 2026-10-15). One pass: it leaves when nothing is left
// to do. Its own `t`, so the field never becomes where the interrupted job resumes.
// Bread baked from stored wheat: 106 wheat lay in storage, and no bread, while the bots went hungry 104 times in
// 48 h (main server, 2026-10-16). 12 wheat make 4 bread; a short or empty store is no failure.
const withdrawFrom = (r, job, item, count) => (r.supplyChest ? JOBS.withdraw(r, child(job, {type: 'withdraw', args: {item, count, ...r.supplyChest}})) : Promise.reject(new Error('no supply chest')));
async function storedBread(r, job, {withdraw = withdrawFrom, bake = (rr, j, n) => crafting.ensureItem(rr, child(j), 'bread', n)} = {}) {
  const wheat = () => craftingLib.count(r.bot, 'wheat');
  if (wheat() < 12) await withdraw(r, job, 'wheat', 12 - wheat()).catch(() => guard(job));
  const loaves = Math.floor(wheat() / 3);
  if (!loaves) return;
  r.emit('info', `hungry: baking ${loaves} bread from stored wheat`);
  await bake(r, job, loaves).catch((e) => { guard(job); r.emit('info', `no bread baked: ${e.message.slice(0, 80)}`); });
}

// Stair steps a bot inside a shaft's footprint could stand on, nearest first: the step of the layer under its feet
// and of the three below. None when it stands outside the footprint or on a step (the ring is its way already).
function shaftSteps(ring, {x1, z1, x2, z2, top, bottom}, p) {
  if (p.x < x1 || p.x > x2 || p.z < z1 || p.z > z2) return [];
  const stepAt = (y) => ring[(((top - y) % ring.length) + ring.length) % ring.length];
  const under = stepAt(p.y - 1);
  if (under.x === p.x && under.z === p.z) return [];
  const out = [];
  for (let y = p.y - 1; y >= Math.max(bottom, p.y - 4); y--) out.push({...stepAt(y), y: y + 1});
  return out;
}

// bot2 sat some 45 min at a time on old scaffold pillars in the shaft, 8 times in a day (main server, 2026-10-15/16):
// with no scaffolding allowed nothing was in reach. For this one walk to a stair step it may build again.
async function escapeShaft(r, job, ring, args) {
  const {bot} = r;
  const steps = shaftSteps(ring, args, bot.entity.position.floored());
  if (!steps.length) return false;
  const was = r.noScaffold;
  r.noScaffold = false;
  try {
    for (const s of steps) {
      try {
        await goLeg(r, job, s.x, s.y, s.z, 0, {brave: true, goal: new goals.GoalBlock(s.x, s.y, s.z), doing: `out of the shaft to the stair step at ${at(s)}`});
        r.emit('info', `out of the shaft void to the stair step at ${at(s)}`);
        return true;
      } catch (e) {
        guard(job);
      }
    }
    r.emit('info', `stuck in the shaft at ${at(bot.entity.position.floored())}: no way to a stair step`);
    return false;
  } finally {
    r.noScaffold = was;
  }
}

// Iron for a bucket: ingots from storage, else stored raw iron smelted with fuel carried or fetched. ensureItem
// "crafts" ingots from an iron block it does not have and never smelts: bot3 could not water two new wheat fields,
// "need 9 more iron_ingot", while 39 raw iron lay in storage (main server, 2026-10-16).
async function ironIngots(r, job, n, {take = withdrawFrom, smelt = (rr, j, k) => crafting.smelt(rr, child(j, {type: 'smelt'}), 'raw_iron', k)} = {}) {
  const count = (item) => craftingLib.count(r.bot, item);
  if (count('iron_ingot') >= n || !r.supplyChest) return;
  const fetch = (item, k) => take(r, job, item, k).catch(() => guard(job));
  await fetch('iron_ingot', n - count('iron_ingot'));
  const raw = n - count('iron_ingot');
  if (raw <= 0) return;
  if (count('raw_iron') < raw) await fetch('raw_iron', raw - count('raw_iron'));
  if (count('raw_iron') < raw) return; // the craft then says what is missing
  if (!craftingLib.fuelFor(r.bot, 'raw_iron', raw)) await fetch('coal', 1);
  if (!craftingLib.fuelFor(r.bot, 'raw_iron', raw)) await fetch('logs', 2);
  await smelt(r, job, raw);
}

async function wheatFood(r, job) {
  r.emit('info', 'hungry: getting bread from the wheat field');
  await wheatfarm(r, child(job, {type: 'wheatfarm', args: r.wheatField, forFood: true, t: {}}))
    .catch((e) => { guard(job); r.emit('info', `wheat field: ${e.message.slice(0, 100)}`); });
}

// Hungry and the supply chest has no food: hunt two cows or pigs (chickens too when there is fuel to cook
// them) within 24 blocks, then cook the meat if there is fuel, else it is eaten raw (beef, porkchop).
async function huntFood(r, job) {
  const {bot} = r;
  const p = bot.entity.position.floored();
  const fuel = (meat, n) => !!craftingLib.fuelFor(bot, meat, n);
  const animal = huntJob.foodAnimal(Object.values(bot.entities), {x: p.x, y: p.y, z: p.z, radius: 24, areas: r.protectedAreas, done: new Set(), me: bot.entity.position}, fuel('beef', 2));
  if (!animal) return r.emit('info', 'hungry: no cow, pig or cookable chicken within 24 blocks to hunt');
  r.emit('info', `hungry: hunting ${animal}s for food`);
  try {
    await hunt(r, child(job, {type: 'hunt', args: {animal, count: 2, x: p.x, y: p.y, z: p.z, radius: 24}}));
  } catch (e) {
    guard(job);
    r.emit('info', `food hunt: ${e.message.slice(0, 100)}`); // fewer than two found is still food
  }
  const meat = huntJob.MEAT[animal], n = Math.min(craftingLib.count(bot, meat), 6);
  if (n && fuel(meat, n)) await crafting.smelt(r, child(job, {type: 'smelt'}), meat, n).catch((e) => { guard(job); r.emit('info', `could not cook the ${meat}: ${e.message.slice(0, 80)}`); });
}

// No tool that can harvest block id `need`: craft a stone pickaxe, else a wooden one (chopping logs first
// when there is no wood), else take one from the supply chest. Done only when the new pickaxe can harvest
// `need`: a wooden one already held is no answer to iron ore (68 "needs a tool" fails in 4 days, 2026-10-11).
async function replacePickaxe(r, job, need) {
  const {bot} = r;
  job.t.doing = 'replacing the pickaxe';
  const name = bot.registry.blocks[need]?.name || 'the ore';
  r.emit('info', `no pickaxe for ${name}: making a new one`);
  const has = () => canHarvest(bot, need);
  const enough = (item) => { const t = bot.registry.blocks[need]?.harvestTools; return !t || !!t[bot.registry.itemsByName[item]?.id]; };
  let why = '';
  for (const item of ['stone_pickaxe', 'iron_pickaxe', 'wooden_pickaxe'].filter(enough)) {
    try {
      await crafting.ensureItem(r, child(job), item, 1);
      if (has()) return;
    } catch (e) {
      guard(job);
      why ||= e.message; // the cheapest pickaxe's reason, not the iron one's ("need 9 more iron_ingot")
    }
  }
  const logs = Object.keys(bot.registry.blocksByName).filter((n) => n.endsWith('_log'));
  if (enough('wooden_pickaxe') && !bot.inventory.items().some((i) => /_log$/.test(i.name))) { // planks alone (2 of the 3 needed) are no reason to stay without a pickaxe
    try {
      await collect(r, child(job, {noFar: true}), logs, 3, 'logs'); // torches' wood never sends the bot far
      // Stone when it carries some: bot50 had 368 cobblestone (sandbox 2026-10-18), a stone pickaxe lasts twice as long.
      await crafting.ensureItem(r, child(job), enough('stone_pickaxe') && craftingLib.count(bot, 'cobblestone') >= 3 ? 'stone_pickaxe' : 'wooden_pickaxe', 1);
      if (has()) return;
    } catch (e) {
      guard(job);
      why = e.message;
    }
  }
  if (gearPoint(r)) {
    await rearmUntil(r, job, has, (e) => { why = e.message; });
    if (has()) return;
  }
  throw new Error(`no pickaxe for ${name} and could not make or fetch one: ${why}`);
}

// Dig down (or climb) into the ore's Y band, 16 levels per walk so every leg
// fits the walk deadline. The pathfinder digs the stairs and never into fluids.
// Nothing is mined under the base: the nearest stone and ore, mined there for days, hollowed out 11 500 cells beneath
// it, and the bots fell in (main server 2026-10-19). Trees stand on the surface: wood is still taken there.
const BASE_NO_MINE = 48;
const underBase = (home, p) => !!home && Math.hypot(p.x - home.x, p.z - home.z) < BASE_NO_MINE;
// `margin` blocks outside the circle, straight out from the supply chest past the bot.
function outOfBase(home, me, margin) {
  const d = Math.hypot(me.x - home.x, me.z - home.z), k = (BASE_NO_MINE + margin) / d;
  return d > 1 ? [Math.round(home.x + (me.x - home.x) * k), Math.round(home.z + (me.z - home.z) * k)] : [home.x + BASE_NO_MINE + margin, home.z];
}
// Under the base lies an aquifer (water at -307..-246, Y -2..12): bot20 and bot21 dug into it for deepslate and drowned
// (2026-11-17). Why a dig-down at x z from Y top to bottom is unsafe: a fluid in or beside the column, or a block not
// loaded (unknown counts as wet, never as dry). null: dry.
function wetColumn(blockAt, x, z, top, bottom) {
  for (let y = top; y >= bottom; y--) {
    for (const [dx, dz] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const b = blockAt(new Vec3(x + dx, y, z + dz));
      if (!b) return `not loaded at ${x + dx} ${y} ${z + dz}`;
      if (FLUID.test(b.name) || b.getProperties?.().waterlogged) return `${b.name} at ${x + dx} ${y} ${z + dz}`;
    }
  }
  return null;
}
// The first dry column just outside the base circle: straight out past the bot first (as outOfBase), then round the circle
// in 45° steps, nearest first. None dry: an error, no dig.
function descentColumn(blockAt, home, me, margin, top, bottom) {
  const far = BASE_NO_MINE + margin, a0 = Math.hypot(me.x - home.x, me.z - home.z) > 1 ? Math.atan2(me.z - home.z, me.x - home.x) : 0;
  const wet = [];
  for (const k of [0, 1, -1, 2, -2, 3, -3, 4]) {
    const a = a0 + (k * Math.PI) / 4, x = Math.round(home.x + far * Math.cos(a)), z = Math.round(home.z + far * Math.sin(a));
    const why = wetColumn(blockAt, x, z, top, bottom);
    if (!why) return [x, z];
    wet.push(why);
  }
  throw new Error(`no dry column to dig down beside the base: ${wet.join('; ')}`);
}
// Outside the base: the bot's own column when dry, else the nearest dry one within DRY_NEAR (4-block grid, not under the
// base, not in a protected area). null: none, no dig-down. The aquifer reaches past the base circle.
const DRY_NEAR = 16;
function dryColumnNear(blockAt, areas, home, me, top, bottom) {
  const x0 = Math.floor(me.x), z0 = Math.floor(me.z), cells = [];
  for (let dx = -DRY_NEAR; dx <= DRY_NEAR; dx += 4) for (let dz = -DRY_NEAR; dz <= DRY_NEAR; dz += 4) cells.push([x0 + dx, z0 + dz]);
  cells.sort((a, b) => Math.hypot(a[0] - x0, a[1] - z0) - Math.hypot(b[0] - x0, b[1] - z0));
  return cells.find(([x, z]) => !underBase(home, {x, z}) && !insideAreas(areas || [], x, z) && !wetColumn(blockAt, x, z, top, bottom)) || null;
}
// Water or lava in, under or beside the feet or head of a bot digging down: why to stop the shaft, or null.
function shaftWet(blockAt, pos) {
  const p = pos.floored();
  for (const d of [[0, 0, 0], [0, 1, 0], [0, -1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [1, 1, 0], [-1, 1, 0], [0, 1, 1], [0, 1, -1]]) {
    const b = blockAt(p.offset(...d));
    if (b && FLUID.test(b.name)) return `${b.name} at ${at(p.offset(...d))}`;
  }
  return null;
}
async function leaveBase(r, job, what, margin) {
  const me = r.bot.entity.position, [x, z] = outOfBase(r.supplyChest, me, margin);
  await goNear(r, job, x, Math.floor(me.y), z, 3, {xz: true, doing: `walking out of the base for ${what} (nothing is mined under it)`});
}
async function toBand(r, job, band, what) {
  const {bot} = r;
  const target = Math.round((band[0] + band[1]) / 2);
  // Down (or up) only outside the base: walk out first, away from the supply chest, to a column without water.
  if (underBase(r.supplyChest, bot.entity.position)) {
    const me = bot.entity.position, down = target < me.y;
    if (!down) await leaveBase(r, job, what, 8);
    else {
      const [x, z] = descentColumn((p) => bot.blockAt(p), r.supplyChest, me, 8, Math.floor(me.y), target);
      await goNear(r, job, x, Math.floor(me.y), z, 3, {xz: true, doing: `walking out of the base for ${what} (nothing is mined under it)`});
    }
  } else if (target < bot.entity.position.y) {
    // Water down the column here too: a dry one near, or no dig-down (the caller then mines what is in reach).
    const me = bot.entity.position, dry = dryColumnNear((p) => bot.blockAt(p), r.protectedAreas, r.supplyChest, me, Math.floor(me.y), target);
    if (!dry) {
      r.emit('info', `no dry column within ${DRY_NEAR} blocks to dig down for ${what}: water or lava under it, mining what is in reach`);
      return;
    }
    if (dry[0] !== Math.floor(me.x) || dry[1] !== Math.floor(me.z)) await goNear(r, job, dry[0], Math.floor(me.y), dry[1], 1, {xz: true, doing: `stepping to a dry column at ${dry[0]} ${dry[1]} to dig down for ${what} (water under the last one)`});
  }
  const wet = () => {
    const why = shaftWet((p) => bot.blockAt(p), bot.entity.position);
    return why && `stopped digging down for ${what}: ${why} (a shaft into water drowns the bot)`;
  };
  for (let leg = 0; leg < 12 && outside(band, bot.entity.position.y) > 2; leg++) {
    const y = bot.entity.position.y > target ? Math.max(target, Math.floor(bot.entity.position.y) - 16) : Math.min(target, Math.floor(bot.entity.position.y) + 16);
    const p = bot.entity.position;
    await goNear(r, job, p.x, y, p.z, 2, {goal: new goals.GoalY(y), doing: `digging down to Y ${target} for ${what} (now Y ${Math.floor(p.y)})`, stop: y < p.y ? wet : null});
  }
}

// Tunnel EXPLORE_STEP blocks sideways at the same height, a new direction each time. Trees grow on the
// surface: a wood search walks over the ground instead (a tunnel at Y 76 toward the forest ended in
// "No path" some 60 times on the main server, 2026-10-13).
async function explore(r, job, what, n, leash = LEASH, surface = false) {
  const {bot} = r;
  const dirs = [[1, 0], [0, 1], [-1, 0], [0, -1]];
  const p = bot.entity.position;
  // The first direction (bots spread out) whose target is allowed: next to spawn protection every
  // try used to end at once and a chop failed in a second (bot18, 2026-10-10).
  const ok = ([dx, dz]) => {
    const x = Math.floor(p.x) + dx * EXPLORE_STEP, z = Math.floor(p.z) + dz * EXPLORE_STEP;
    return !insideAreas(r.protectedAreas, x, z) && !(anchorOf(job) && Math.hypot(x - anchorOf(job).x, z - anchorOf(job).z) > leash); // shifts stay near the chest, near jobs near their start
  };
  // Underground a new direction each time. Over ground the bot keeps its heading until the leash or a wall
  // turns it: turning every 32 blocks walked it in a square round the main base, never to the forest
  // 150 blocks south (2026-10-14). The heading survives the job, so the next search goes on from there.
  const start = surface ? (r.heading ??= (r.name.charCodeAt(r.name.length - 1) || 0) % 4) : n + (r.name.charCodeAt(r.name.length - 1) || 0);
  const dir = [0, 1, 2, 3].map((i) => dirs[(start + i) % 4]).find(ok);
  if (!dir) return;
  if (surface) r.heading = dirs.indexOf(dir);
  const [dx, dz] = dir;
  const x = Math.floor(p.x) + dx * EXPLORE_STEP, z = Math.floor(p.z) + dz * EXPLORE_STEP;
  r.emit('info', surface ? `no ${what} left in reach: walking ${EXPLORE_STEP} blocks to ${x} ${z}` : `no ${what} left in reach: tunnelling ${EXPLORE_STEP} blocks to ${x} ${Math.floor(p.y)} ${z}`);
  const walk = surface ? {xz: true, doing: `walking to new ${what} ground near ${x} ${z}`} : {doing: `tunnelling to new ${what} ground near ${x} ${Math.floor(p.y)} ${z}`};
  await goNear(r, job, x, Math.floor(p.y), z, 3, walk).catch((e) => {
    guard(job);
    r.emit('info', `${surface ? 'walk' : 'tunnel'} stopped: ${e.message.slice(0, 80)}`);
    if (surface) r.heading = (r.heading + 1) % 4; // a wall or water that way: turn
  });
}

// One hop of the far search: pick a heading once (a second one after a hop that cannot be walked), walk FAR_HOP blocks
// along it. false: no heading left, give up. Surface walk for wood and surface blocks, a tunnel at this height for ores.
async function farHop(r, job, what, far, surface) {
  const p = r.bot.entity.position;
  if (far.dir < 0) {
    far.dir = farsearch.farHeading(p, [...(r.protectedAreas || []), ...gravesJob.deathAvoid(r.deathSpots, Date.now())], r.supplyChest, far.tried); // death spots count as protected
    if (far.dir < 0) { far.stuck = true; return false; }
  }
  far.last = far.dir;
  const d = farsearch.DIRS[far.dir], to = farsearch.hopTarget(p, d), y = Math.floor(p.y);
  far.hops++;
  job.t.farHops = (job.t.farHops || 0) + 1;
  const msg = farsearch.progress(far);
  r.emit('info', msg);
  job.t.doing = msg;
  try {
    await goNear(r, job, to.x, y, to.z, 3, surface ? {xz: true, doing: msg} : {doing: msg});
  } catch (e) {
    guard(job);
    r.emit('info', `far search hop stopped: ${e.message.slice(0, 80)}`);
    far.tried.push(far.dir);
    far.hops--; // a hop not walked is not distance gained
    job.t.farHops--;
    if (++far.fails >= farsearch.FAR_HEADINGS) { far.stuck = true; return false; }
    far.dir = -1; // the next heading, from where it stands
  }
  return true;
}

// Where each ore is densest in 26.2 (the 1.18 distribution): bots mine inside
// these Y bands, digging down (or up) to them first.
const ORE_BAND = {coal_ore: [40, 130], iron_ore: [0, 40], copper_ore: [30, 70], gold_ore: [-30, -5], lapis_ore: [-15, 15], redstone_ore: [-60, -45], diamond_ore: [-60, -45], emerald_ore: [100, 250]};
const outside = (band, y) => (band ? Math.max(0, band[0] - y, y - band[1]) : 0);
// Rock that lies only deep: `produce` asked for deepslate at the sorter (Y 113), saw none within 64 and failed (2026-11-15).
const DEEP_BAND = {deepslate: [-50, 0], tuff: [-50, 0]};
// Where a dig-down for deep rock begins: false = not at all, null = here, else walk there first. Beside the base only:
// the castle and the sorter are no protected area, and a staircase from the depot (Y 113) would cut the sorter's redstone.
// A job tied to a spot away from the base (a shift at the castle depot) does not dig down.
function descentStart(home, me, anchor) {
  if (!home) return false;
  const near = (p) => Math.hypot(p.x - home.x, p.z - home.z) <= BASE_NO_MINE + 16;
  if (anchor && !near(anchor)) return false;
  return near(me) ? null : {x: home.x, y: home.y, z: home.z};
}
// Where an ore dig-down begins (same answers as descentStart): the nearest column within DESCENT_NEAR whose cells and the
// four round it, from 3 over the feet to 16 under them, are air or natural ground (road kindOf: no build, chest, redstone)
// and lie outside protected areas; none there: descentStart. At the depot (Y 113) the stair began at the bot's feet and
// cut through the sorter's floor and redstone (audit bots-2-2). Under the base toBand walks out of the circle itself.
const DESCENT_NEAR = 24;
function oreDescent(blockAt, areas, home, me, anchor) {
  if (underBase(home, me)) return null;
  const x0 = Math.floor(me.x), y0 = Math.floor(me.y), z0 = Math.floor(me.z);
  const plain = (x, z) => !insideAreas(areas || [], x, z) && [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].every(([dx, dz]) => {
    for (let y = y0 + 3; y >= y0 - 16; y--) {
      const b = blockAt(new Vec3(x + dx, y, z + dz));
      if (!b || !['air', 'natural', 'falling'].includes(kindOf(b.name))) return false; // not loaded: not known to be plain
    }
    return true;
  });
  const cells = [];
  for (let dx = -DESCENT_NEAR; dx <= DESCENT_NEAR; dx += 2) for (let dz = -DESCENT_NEAR; dz <= DESCENT_NEAR; dz += 2) if (Math.hypot(dx, dz) <= DESCENT_NEAR) cells.push([dx, dz]);
  cells.sort((a, b) => Math.hypot(...a) - Math.hypot(...b));
  const c = cells.find(([dx, dz]) => plain(x0 + dx, z0 + dz));
  if (!c) return descentStart(home, me, anchor);
  return c[0] || c[1] ? {x: x0 + c[0], y: y0, z: z0 + c[1], near: true} : null;
}
// Where a dig-down after a detour (a rearm, a deposit) goes instead: back to the block it dug last (job.t.area), when
// that lies in the band (as the dig-down tests it) and near. The old stairs are there: bot19 walked to the base, dug a
// new stair and far-searched 134 blocks, 500 in all, with its dug spot 77 blocks away (2026-11-18). Farther than one far
// hop (farsearch FAR_HOP) a new stair beside the base is the shorter way again.
const DIG_BACK_MAX = 96;
const digSpotBack = (area, band, me) => (area && outside(band, area.y) <= 4 && Math.hypot(area.x - me.x, area.z - me.z) <= DIG_BACK_MAX ? area : null);
// Mined out down in the band, deep rock goes to the nearest spot any bot dug it at (world.digSpots) before a blind far
// hop: under the base all was dug, and every job hopped 134 blocks to find some (bot19, twice on 2026-11-18). Not from
// the surface: a staircase dug from there may cut the sorter (descentStart). Within 48 the search (64) saw it empty;
// past two hops the walk costs more than it saves.
const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const deepSpot = (spots, band, me) => spots.filter((p) => outside(band, p.y) <= 4 && flat(p, me) > 48 && flat(p, me) <= 2 * farsearch.FAR_HOP)
  .sort((a, b) => flat(a, me) - flat(b, me))[0] || null;
// A dug deep block is shared once per 16 blocks of a job (world.digSpots), and the shared spot it walked to has worked.
function noteDigSpot(r, job, block, pos) {
  job.t.digSpot = null;
  if (job.t.digNoted && flat(job.t.digNoted, pos) < 16) return;
  job.t.digNoted = {x: pos.x, z: pos.z};
  try { r.world?.learn?.(`dig:${block}:${pos.x},${pos.y},${pos.z}`, {ok: true}); } catch {} // no hub: nothing shared
}
// The shared spot it walked to had nothing free (or no way there): left out until a bot digs there again.
function dropDigSpot(r, job) {
  if (!job.t.digSpot) return;
  try { r.world?.learn?.(job.t.digSpot, {ok: false}); } catch {}
  job.t.digSpot = null;
}
// A drowning, shared with every bot like a dug spot: for 24 h no bot takes rock or ore, walks back or fetches a grave within
// 32 blocks of it (graves.js deathsNear). bot1 drowned twice in a flooded tunnel under a lake east of the base, and the
// keeper's next coal and iron jobs sent bot1 and bot19 back there, where the nearest ore was (2026-11-19).
function noteDrowning(r, pos) {
  try { r.world?.learn?.(`drown:${Math.floor(pos.x)},${Math.floor(pos.y)},${Math.floor(pos.z)}`, {ok: false}); } catch {} // no hub: nothing shared
}
const awayFromDrownings = (world, now = Date.now()) => { const spots = world?.drownSpots?.() || []; return (p) => !gravesJob.deathsNear(spots, p, now); };
const EXPLORE_STEP = 32;
// T04 (2026-10-20): one search toward the TOPK nearest free blocks instead of a walk to one that may be sealed in
// (535 "could not reach" a day); only for a first block farther than TOPK_NEAR, so close work stays a single short walk.
const TOPK = 8, TOPK_NEAR = 8;
const topTargets = (found, blocked, k = TOPK) => found.filter((p) => !blocked(p)).slice(0, k);
const LEASH = 64; // blocks a shift may work from its chest (more for logs: forests thin out)
const WOOD_LEASH = 192; // the main base's forest was felled within 128; the next one starts 80-190 blocks south (2026-10-14)
const EXPLORE_MAX = 6;
// A shift anchored inside the base circle gets the circle's width on top: its ore starts 48 out, so 64 left a 16-wide ring (coal "no free", 2026-10-20).
// What a job works around: a shift its chest, a near mine/chop where it started (startPos), else nothing.
const anchorOf = (job) => (job.type === 'shift' ? job.args : job.args?.near ? job.startPos || null : null);
const shiftLeash = (home, anchor, wood) => (wood ? WOOD_LEASH : LEASH) + (anchor && underBase(home, anchor) ? BASE_NO_MINE : 0);

// Torches need wood (2 planks, or a log). A deep miner carries coal but never chops, so it runs dry.
const needsWood = (items) => {
  const sum = (re) => items.filter((i) => re.test(i.name)).reduce((n, i) => n + i.count, 0);
  return sum(/_log$/) < 2 && sum(/_planks$/) < 8;
};
// Take 4 logs from the supply chest when short; a chest without logs is an info event, not a failure.
// `force` skips the retry timer (rearm is already at the chest).
async function fetchWood(r, job, force) {
  if (!r.supplyChest || !needsWood(r.bot.inventory.items())) return;
  if (!force && Date.now() - (r.woodTriedAt || 0) < FOOD_RETRY_MS) return;
  if (!force) r.woodTriedAt = Date.now();
  try {
    await JOBS.withdraw(r, child(job, {type: 'withdraw', args: {item: 'logs', count: 4, ...r.supplyChest}}));
    r.emit('info', 'took logs from the supply chest for torches');
  } catch (e) {
    guard(job);
    r.emit('info', `no logs fetched for torches: ${e.message.slice(0, 80)}`);
  }
}

// A log of a tree: the top of its column has leaves (nether stems: wart blocks) within 2. Building beams have none:
// chop jobs took 50 spruce beams and the slabs over them out of castle K1's roof (main server 2026-11-16..18).
const CANOPY = /(_leaves|_wart_block|^shroomlight)$/;
function treeLog(bot, p, cache = new Map()) {
  let top = p.y;
  while (top < p.y + 32 && /_(log|stem)$/.test(bot.blockAt(new Vec3(p.x, top + 1, p.z))?.name || '')) top++;
  const k = `${p.x},${top},${p.z}`;
  if (!cache.has(k)) {
    let tree = false;
    for (let dy = 0; dy <= 2 && !tree; dy++) for (let dx = -2; dx <= 2 && !tree; dx++) for (let dz = -2; dz <= 2 && !tree; dz++) tree = CANOPY.test(bot.blockAt(new Vec3(p.x + dx, top + dy, p.z + dz))?.name || '');
    cache.set(k, tree);
  }
  return cache.get(k);
}

async function collect(r, job, matching, count, what) {
  const {bot} = r;
  // An ore below Y 0 is the deepslate variant: mining iron_ore also takes deepslate_iron_ore.
  const names = matching.flatMap((n) => (/^[a-z]+_ore$/.test(n) ? [n, `deepslate_${n}`] : [n]));
  const ids = names.map((n) => bot.registry.blocksByName[n]?.id).filter((i) => i !== undefined);
  if (!ids.length) throw new Error(`unknown block: ${what}`);
  const ore = names.some((n) => n.endsWith('_ore'));
  const wood = names.every((n) => /_(log|stem)$/.test(n));
  const leash = shiftLeash(r.supplyChest, anchorOf(job), wood && !job.args?.near); // near wood: 64, not 192
  const range = ore || wood ? 128 : 64; // the bot sees every block within its view distance (no anti-xray)
  const deep = !ore && names.every((n) => DEEP_BAND[n]);
  const band = bot.game?.dimension?.endsWith('overworld') !== false ? ORE_BAND[matching.find((n) => ORE_BAND[n])] || (deep ? DEEP_BAND[names[0]] : null) : null;
  let explored = 0, descents = 0, left = 0, far = null;
  if (names.some((n) => ORE_BAND[n.replace(/^deepslate_/, '')])) await fetchWood(r, job);
  let got = job.collected || 0; // survives a combat interruption + resume
  let misses = 0, topWalked = false;
  if (!job.t.open) Object.assign(job.t, {done: got, total: count});
  while (got < count) {
    await waitCalm(r, job);
    await upkeep(r, job, ids);
    // Nearest block that no other bot is working on, so bots spread out
    // instead of all walking to the same ore.
    const dim = normDim(bot.game?.dimension);
    const keyOf = (p) => `${dim}:${p.x},${p.y},${p.z}`;
    // A reservation is only valid once the shared table granted it: on a
    // remote worker the hub decides (one round trip), so a lab bot and a
    // laptop bot never dig the same block.
    await hubBack(r, job);
    let pos = null;
    let key = null;
    // Ores: nearest first, so a vein is finished before the next one. Stone and
    // logs: digging down costs a staircase and leads into dark caves, so a block
    // below the bot counts 2 extra per level.
    const me = bot.entity.position;
    const cost = (p) => p.distanceTo(me) + (ore ? 4 * outside(band, p.y) : 2 * Math.max(0, Math.floor(me.y) - p.y));
    // Zones out before the nearest 64 are kept: beside the base those were all dirt under it, and the plaza's 64 dirt
    // failed with "no free dirt" (bot1 and bot2, 2026-10-19). Digging a target is direct (not pathfinder), hence here.
    const seen = bot.findBlocks({matching: ids, maxDistance: range, count: 1024});
    const canopy = new Map(); // one look per tree top
    const dry = awayFromDrownings(r.world);
    const rock = rockBoxes(); // the castle rock is not mined (owner 2026-11-19); its trees are still chopped
    let found = seen.filter((p) => !insideAreas(r.protectedAreas, p.x, p.z) && (wood ? treeLog(bot, p, canopy) : !underBase(r.supplyChest, p) && dry(p) && !insideAreas(rock, p.x, p.z, p.y)))
      .sort((a, b) => cost(a) - cost(b)).slice(0, 64);
    // Ore or deep rock, nothing inside the band near enough, and the bot is not in the band: go there first.
    let start = null;
    if (band && descents < 2 && outside(band, me.y) > 4 && !found.some((p) => !outside(band, p.y) && p.distanceTo(me) <= 48)
      && (start = deep ? descentStart(r.supplyChest, me, anchorOf(job)) : oreDescent((p) => bot.blockAt(p), [...r.protectedAreas, ...rock], r.supplyChest, me, anchorOf(job))) !== false) {
      descents++; // twice at most, then mine what is in reach
      const back = digSpotBack(job.t.area, band, me);
      if (back && dry(back)) { // not back down into the water a bot drowned in
        try {
          await goNear(r, job, back.x, back.y, back.z, 3, {doing: `walking back down to where it dug ${what} at ${at(back)}`});
          continue;
        } catch (e) {
          guard(job);
          r.emit('info', `no way back to ${at(back)}, digging down instead: ${e.message.slice(0, 80)}`);
        }
      }
      if (start?.near) await goNear(r, job, start.x, start.y, start.z, 1, {xz: true, doing: `stepping to natural ground at ${start.x} ${start.z} to dig down for ${what} (never through a build)`});
      else if (start) await goNear(r, job, start.x, start.y, start.z, 4, {xz: true, doing: `walking to the base to dig down for ${what} (never under a build)`});
      await toBand(r, job, band, what);
      continue;
    }
    // A shift works around its own chest: never more than LEASH blocks away from it.
    const anchor = anchorOf(job);
    if (anchor && Math.hypot(me.x - anchor.x, me.z - anchor.z) > leash - 8) { // e.g. respawned at world spawn
      await goNear(r, job, anchor.x, anchor.y, anchor.z, 3, {doing: `walking back to the shift's chest ${at(anchor)}`});
      continue;
    }
    const filtered = found.length;
    if (anchor) found = found.filter((p) => Math.hypot(p.x - anchor.x, p.z - anchor.z) <= leash);
    const inLeash = found.length;
    const isBlocked = (p) => (r.skip.get(keyOf(p)) || 0) > Date.now() || r.world?.learned?.(`reach:${keyOf(p)}`)?.blocked;
    const top = topTargets(found, isBlocked);
    if (!topWalked && top.length >= 2 && top[0].distanceTo(me) > TOPK_NEAR) {
      topWalked = true; // once per dug block: a walk that ends beside the "wrong" block must not repeat
      try {
        await goNear(r, job, top[0].x, top[0].y, top[0].z, 4, {goal: new goals.GoalCompositeAny(top.map((p) => new goals.GoalLookAtBlock(p, bot.world, {reach: 4}))), doing: `walking to the nearest of ${top.length} ${what} blocks near ${at(top[0])}${tally(job)}`});
      } catch (e) {
        guard(job);
        if (!/could not reach/.test(e.message)) throw e;
        const until = Date.now() + backoff(1);
        for (const p of top) r.skip.set(keyOf(p), until);
        r.emit('info', `skipped ${top.length} ${what} blocks (no path to any of them) near ${at(top[0])}`);
      }
      continue;
    }
    let blocked = 0, claimed = 0;
    for (const p of found) {
      if ((r.skip.get(keyOf(p)) || 0) > Date.now() || r.world?.learned?.(`reach:${keyOf(p)}`)?.blocked) { // could not get there lately, any bot
        blocked++;
        continue;
      }
      const k = keyOf(p);
      if (r.world && !(await r.world.claim(r.name, k))) {
        claimed++;
        r.conflict();
        continue;
      }
      pos = p;
      key = k;
      job.t.area = {x: p.x, y: p.y, z: p.z}; // where a resumed job walks back to
      break;
    }
    if (!pos) {
      dropDigSpot(r, job); // walked to a shared spot and nothing is free there
      // At the base everything in sight is under it (keeper's "mine stone 64" there failed at once, 2026-10-20): walk
      // out once, 4 past the circle so a shift anchored at the supply chest still has its ring up to the leash.
      if (!wood && left < 3 && underBase(r.supplyChest, me)) { // again when the digging led back in (bot2: 9 of 41, 2026-10-20)
        left++;
        await leaveBase(r, job, what, 4);
        continue;
      }
      // Mined out around here: tunnel on at the same height and look again.
      if ((ore || wood) && explored < EXPLORE_MAX) {
        explored++;
        await explore(r, job, what, explored, leash, wood);
        continue;
      }
      // Nothing free in view and nowhere left to explore: travel on in one direction (not shifts: they keep their leash).
      if (!anchor && !job.args?.near && !job.noFar && (job.t.farHops || 0) < farsearch.FAR_TOTAL && (!far || far.hops < farsearch.FAR_HOPS)) {
        if (dark(bot) && r.combat && !r.combat.fit()) { // an unfit bot does not set out in the dark: shelter, then look again
          await waitSafe(r, job, me.x, me.z, me.y);
          // No hole (protected ground, nothing for a lid): wait on the clock. A bare `continue` spun without yielding,
          // the worker's keepalive starved and MisaBot and EM_Trader timed out for hours (2026-11-07).
          while (dark(bot) && !r.combat.fit()) {
            guard(job);
            job.t.doing = 'night: waiting for the morning before searching farther';
            await sleep(5000);
          }
          continue;
        }
        // Deep rock, down in the band: first a spot any bot dug it at lately, walked to as a hop is (along the band).
        const spot = deep && outside(band, me.y) <= 4 ? deepSpot((r.world?.digSpots?.(names[0]) || []).filter(awayFromDrownings(r.world)), band, me) : null;
        if (spot) {
          job.t.digSpot = `dig:${names[0]}:${spot.x},${spot.y},${spot.z}`;
          try {
            await goNear(r, job, spot.x, Math.floor(me.y), spot.z, 3, {xz: true, doing: `walking to ${at(spot)}, where ${what} was dug lately`});
          } catch (e) {
            guard(job);
            dropDigSpot(r, job);
            r.emit('info', `no way to ${at(spot)}: ${e.message.slice(0, 80)}`);
          }
          continue;
        }
        if (await farHop(r, job, what, far ??= {hops: 0, tried: [], dir: -1, fails: 0, start: {x: me.x, z: me.z}}, !ore)) continue;
      }
      if (far?.hops || far?.stuck) {
        // Back to where the far search began, so the next retry does not start from out here and drift on.
        try { await goNear(r, job, far.start.x, bot.entity.position.y, far.start.z, 8, {xz: true, doing: 'walking back from the far search'}); } catch (e) { guard(job); }
        throw new Error(farsearch.farFail(what, far));
      }
      if (job.args?.near) throw new Error(`no free ${what} within ${leash} blocks of the start`);
      throw new Error(`no free ${what} within ${range} blocks (collected ${got}/${count}${explored ? `, searched ${explored} more spots` : ''}; seen ${seen.length}, ${filtered} outside base and protected areas, ${inLeash} within leash ${leash}, ${blocked} blocked, ${claimed} claimed)`);
    }
    far = null; // found something: a later dry spell searches afresh
    try {
      if (wood) await unpillar(r, job, pos);
      await waitSafe(r, job, pos.x, pos.z, pos.y);
      if (!(await digAt(r, job, pos))) {
        r.skip.set(key, Date.now() + 300000); // not dug by us: do not count it, try another block
        continue;
      }
      misses = 0;
    } catch (e) {
      guard(job);
      // One block nobody can walk to (or whose dig was aborted by a block update, e.g. falling
      // gravel) must not end a long job: skip it for 5 min, give up after 5 in a row.
      if (/^unsafe: /.test(e.message)) { // never counts towards giving up: there is other ore
        r.skip.set(key, Date.now() + 1800000);
        r.emit('info', `left a ${what} block at ${at(pos)}: ${e.message}`);
        continue;
      }
      if (!/could not reach|Digging aborted/.test(e.message) || ++misses > 5) throw e;
      const now = Date.now(), away = /could not reach/.test(e.message);
      for (const [k, until] of r.skip) if (until < now) r.skip.delete(k);
      for (const [k, u] of r.unreached) if (now - u.t > 4 * 3600000) r.unreached.delete(k);
      const n = away ? (r.unreached.get(key)?.n || 0) + 1 : 1;
      if (away) r.unreached.set(key, {n, t: now});
      const until = now + backoff(n);
      r.skip.set(key, until);
      // The rest of that vein sits behind the same water or wall: skip it too,
      // or each of its blocks costs another full walk timeout.
      if (away) for (const q of found) if (q.distanceTo(pos) <= 4) { r.skip.set(keyOf(q), until); try { r.world?.learn?.(`reach:${keyOf(q)}`, {ok: false}); } catch {} }
      r.emit('info', `skipped a ${what} block (${e.message.slice(0, 40)}) at ${at(pos)}`);
      continue;
    } finally {
      r.world?.release(r.name, key);
    }
    topWalked = false;
    if (deep) noteDigSpot(r, job, names[0], pos);
    job.collected = ++got;
    job.progress = `${got}/${count}`;
    if (!job.t.open) Object.assign(job.t, {done: got, total: count});
  }
  await unpillar(r, job); // a mine step of produce or get climbs to drops too, not only a chop
}

// " 12/32" for jobs that count their blocks, else "".
const tally = (job) => (job.t?.total ? ` ${job.t.done}/${job.t.total}` : '');
const dist3 = (a, p) => Math.hypot(a.x - p.x, a.y - p.y, a.z - p.z);

// come/follow. Entity tracking only reaches the server's tracking range, so a
// farther player is approached via BlueMap's position (same dimension only)
// and the live entity takes over once it is visible. `stop` cancels the job.
async function chase(r, job, follow, now = Date.now) {
  const {bot} = r;
  const name = job.args.player;
  const start = Date.now();
  let maxDist = 0;
  let mode = null; // what the current pathfinder goal chases
  let goalAt = null;
  let epoch = r.combat.epoch;
  // "No path" while chasing was silent: MisaBot stood at the ledge Misa had jumped down (2026-11-01). A player below
  // gets the longer fall dropDown allows; a way still missing after 30 s ends the job with the reason.
  let noPathAt = 0;
  const mv = bot.pathfinder?.movements, wasDrop = mv?.maxDropDown;
  const onPath = (res) => { noPathAt = res.status === 'noPath' ? noPathAt || now() : 0; };
  bot.on('path_update', onPath);
  try {
    for (;;) {
      guard(job);
      if (!r.online) throw new Error('bot went offline');
      await waitCalm(r, job);
      if (epoch !== r.combat.epoch) {
        epoch = r.combat.epoch;
        mode = null; // combat replaced our goal; re-issue it
      }
      const me = bot.entity.position;
      const e = bot.players[name]?.entity;
      if (noPathAt && mv) {
        const ty = e ? e.position.y : r.world.player(name)?.y;
        const drop = Math.min(12, Math.floor((bot.health || 0) - 6) + 3);
        if (ty != null && me.y - ty > mv.maxDropDown && drop > mv.maxDropDown) { mv.maxDropDown = drop; mode = null; noPathAt = 0; }
        else if (now() - noPathAt > CHASE_NO_PATH_MS) throw new Error(`no path to ${name}`);
      }
      if (e) {
        // A dynamic GoalFollow never started walking with our movement
        // settings (2026-10-08); a fixed GoalNear re-issued whenever the player
        // has moved does.
        const d = dist3(me, e.position);
        maxDist = Math.max(maxDist, d);
        if (!follow && d <= 3) return;
        if (d > 3 && (mode !== 'entity' || !bot.pathfinder.isMoving() || dist3(goalAt, e.position) > 2)) {
          bot.pathfinder.setGoal(new goals.GoalNear(e.position.x, e.position.y, e.position.z, 2));
          mode = 'entity';
          goalAt = e.position.clone();
        }
        job.progress = `${follow ? 'following' : 'tracking'}, ${Math.round(d)} blocks`;
      } else {
        const p = r.world.player(name);
        if (!p) throw new Error(`${name} is not visible and not on the map (offline, or BlueMap unavailable)`);
        const dim = normDim(bot.game?.dimension);
        if (p.dim !== dim) throw new Error(`${name} is in ${p.dim}, the bot is in ${dim}`);
        const d = Math.hypot(me.x - p.x, me.z - p.z);
        maxDist = Math.max(maxDist, d);
        if (!follow && d <= 3) return;
        if (mode !== 'map' || Math.hypot(goalAt.x - p.x, goalAt.z - p.z) > 4) {
          bot.pathfinder.setGoal(new goals.GoalNearXZ(p.x, p.z, 2));
          mode = 'map';
          goalAt = p;
          job.progress = `to map position, ${Math.round(d)} blocks`;
        }
      }
      if (!follow && Date.now() - start > deadlineMs(maxDist)) {
        throw new Error(`could not reach ${name} within ${Math.round(deadlineMs(maxDist) / 1000)} s`);
      }
      await sleep(500);
    }
  } finally {
    bot.removeListener('path_update', onPath);
    if (mv && wasDrop !== undefined) mv.maxDropDown = wasDrop;
    r.bot?.pathfinder?.stop();
  }
}
const CHASE_NO_PATH_MS = 30000;

const craftingLib = require('./crafting');
const crafting = craftingLib.makeCrafting({goNear, guard, fetch: (r, job, item, count) => (r.supplyChest ? JOBS.withdraw(r, child(job, {type: 'withdraw', args: {item, count, ...r.supplyChest}})) : Promise.resolve())});
const enchantLib = require('./enchant');
// A build takes what it lacks from the supply chest (the withdraw job, with the chest's position).
const buildWithdraw = (r, job, item, count) => JOBS.withdraw(r, child(job, {type: 'withdraw', args: {item, count, ...r.supplyChest}}));
// ... and gathers the rest itself (mine, chop, smelt jobs as children of the build).
const buildRunJob = (r, job, type, args) => JOBS[type](r, child(job, {type, args}));
const buildContext = (r) => {
  const {bot} = r;
  const held = (re) => bot.inventory.items().filter((i) => re.test(i.name)).reduce((n, i) => n + i.count, 0);
  return {
    furnace: !!craftingLib.nearBlock(bot, 'furnace'),
    wood: held(/_log$/) >= 1 || held(/_planks$/) >= 4 || !!craftingLib.nearBlock(bot, 'crafting_table'),
    hasFuel: (n) => !!craftingLib.fuelFor(bot, 'cobblestone', n),
  };
};
const build = buildJob.makeBuild({goNear, guard, sleep, goals, digAt, withdraw: buildWithdraw, runJob: buildRunJob, gatherContext: buildContext});
const SCHEMATIC_DIR = process.env.SCHEMATIC_DIR || require('node:path').join(process.env.STATE_DIR || '.', 'schematics'); // a worker has no STATE_DIR, only this
const schematic = buildJob.makeSchematic({goNear, guard, sleep, goals, digAt, natural: NATURAL,
  light: (r, job) => lightUp(r, job).catch((e) => { guard(job); r.emit('info', `no torch placed: ${e.message.slice(0, 80)}`); }),
  dir: SCHEMATIC_DIR, care,
  // Waiting for material, the builder makes some itself: one production step for its own project, never on a far search.
  help: async (r, job) => {
    const a = job.args;
    if (!a.chests?.length) return false;
    const s = await producer(r, child(job, {type: 'produce', t: {}, noFar: true}), {...a, store: a.chests[0]}).step();
    return !s.idle;
  },
  deposit: (r, job, c, only, keep) => JOBS.deposit(r, child(job, {type: 'deposit', args: {x: c.x, y: c.y, z: c.z, ...(only ? {only} : {}), ...(keep ? {keep} : {})}}))});

// Material production for a schematic build (production.js): one short chain at a time (gather, smelt,
// craft, each into the store), until the store and the build's chests hold what the build still needs.
// A step one bot works on is left to the others (this process's bots); a failed step rests 10 minutes.
const productionLib = require('./production');
const PRODUCING = new Map(); // step key -> {by, until}
const TURNS = new Map(); // step key -> until: a step that just ran rests while others are open (production.js)
const TURN_MS = 5 * 60000;
const SUPPORT_STOCK = {glass: 320, dirt: 128}; // the crew climbs on glass over hoppers: some hundred a sorter
// Glass only as the hoppers call for it: the iron farm's 9 hoppers would have had 320 glass made beside its own 68
// (2026-10-16). One per hopper, 16 at least, the sorter's 320 at most.
const supportStock = (plan) => ({...SUPPORT_STOCK, glass: Math.min(SUPPORT_STOCK.glass, Math.max(16, plan.targets.filter((t) => t.name === 'hopper').length))});
// Supports: glass over hoppers (it drops nothing), dirt elsewhere; used up as the build goes. Topped up only once the
// spare stock is below half: a shortfall of a few glass sent bot19 into a skeleton dungeon for 4 sand while the builders
// carried some 60 glass each (main server 2026-11-14).
function addSupports(need, stock, plan) {
  if (!Object.keys(need).length) return need;
  for (const [item, n] of Object.entries(supportStock(plan))) if ((stock[item] || 0) - (need[item] || 0) < n / 2) need[item] = (need[item] || 0) + n;
  return need;
}

const PROJECT_MATERIALS_MS = 60000;
const PROJECT_MATERIALS = new WeakMap();
function projectPlaced(cells, targets, need) {
  const left = {...need};
  let missing = 0;
  for (const t of targets) {
    const item = t.p.item;
    const count = t.p.again ? 2 : 1;
    if ((left[item] || 0) < count) continue;
    left[item] -= count;
    missing++;
  }
  return Math.max(0, cells - missing);
}
const projectChests = (args) => [...new Map([args.store, ...(args.chests || [])].filter(Boolean).map((c) => [`${c.x},${c.y},${c.z}`, c])).values()];
function projectOwner(owner, world) {
  return Object.fromEntries(Object.entries(owner).filter(([item, count]) => acquire.plan({item, count}, world).missing.length));
}

// For the dashboard: what a bot's schematic project still needs, what its chests hold (as the crew last counted
// them) and what the bots cannot make (the owner's part). Null unless the bot runs the project and sees its site.
async function projectMaterials(r) {
  const job = r.current;
  if (!job || !/^(schematic|produce)$/.test(job.type) || !r.bot?.entity) return null;
  const cached = PROJECT_MATERIALS.get(r.bot);
  if (cached?.job === job && Date.now() - cached.t < PROJECT_MATERIALS_MS) return {...cached.value, lacking: {...cached.value.lacking}};
  const plan = await buildJob.schematicPlan(SCHEMATIC_DIR, job.args);
  const {Vec3} = require('vec3');
  if (!r.bot.blockAt(new Vec3(Math.floor((plan.lo.x + plan.hi.x) / 2), plan.lo.y, Math.floor((plan.lo.z + plan.hi.z) / 2)))) return null;
  const dim = normDim(r.bot.game?.dimension);
  const need = buildJob.stillNeeded(r.bot, plan);
  const chests = projectChests(job.args);
  const stock = {};
  let counted = 0;
  for (const c of chests) {
    const s = buildJob.chestStock(dim, c);
    if (!s) continue;
    counted++;
    for (const [n, k] of s) stock[n] = (stock[n] || 0) + k;
  }
  const lacking = {};
  for (const [n, k] of Object.entries(need)) if (k > (stock[n] || 0)) lacking[n] = k - (stock[n] || 0);
  const {planMaterials, rawUnknown} = require('./recipes');
  const p = planMaterials(lacking, {have: stock});
  const cannot = [...p.unknown, ...p.gather.filter((g) => !productionLib.gatherJob(g.how, 1)).map((g) => g.item)];
  const raw = rawUnknown(Object.fromEntries(cannot.map((n) => [n, lacking[n] || p.gather.find((g) => g.item === n)?.count || 1])), {have: stock});
  const result = {file: job.args.file, origin: job.args.origin, lo: plan.lo, hi: plan.hi, cells: plan.targets.length,
    placed: projectPlaced(plan.targets.length, plan.targets, need), need, stock, lacking, owner: projectOwner(raw, acquireWorld(r)), chests: chests.length, counted};
  PROJECT_MATERIALS.set(r.bot, {job, t: Date.now(), value: result});
  return {...result, lacking: {...result.lacking}};
}
// "get N of an item" (acquire.js): plan, do the next step, plan again from what the bot has now. A step is done for
// the whole plan at once (one walk to the trees, not one per log). A mine, hunt or chest step that fails is left out
// for 10 minutes, so the next plan takes another way; a craft or smelt only on its second failure, since it mostly
// lacked an input the next plan gets (bot50's torches ate the coal and a cobblestone, sandbox 2026-10-17).
const acquire = require('./acquire');
const ACQUIRE_FAIL_MS = 10 * 60000;
const NEED_FAILS = new WeakMap();
async function helpOnce(r, job) {
  const fails = NEED_FAILS.get(r) || new Map();
  NEED_FAILS.set(r, fails);
  const now = Date.now();
  for (const [k, until] of fails) if (until <= now) fails.delete(k);
  const needs = r.world?.openNeeds?.(now) || [];
  for (const need of needs) {
    if (need.bot === r.name || fails.has(`${need.bot}:${need.item}`)) continue;
    // What no bot can make (soul sand, the owner's part) is passed over quietly, as the producer's getStep does.
    if (r.bot && acquire.plan({item: need.item, count: Math.min(need.count, 64)}, {...acquireWorld(r), seenOnly: true}).missing.length) {
      fails.set(`${need.bot}:${need.item}`, now + ACQUIRE_FAIL_MS);
      continue;
    }
    const key = `need:${need.item}`;
    if (r.world.claimedByOther?.(r.name, key)) continue;
    if (r.world && !(await r.world.claim(r.name, key))) continue;
    const hold = setInterval(() => {
      if (job.cancelled) { clearInterval(hold); r.world?.release(r.name, key); return; } // a zombie refresher would re-claim forever and idle the crew
      Promise.resolve(r.world?.claim(r.name, key)).catch(() => {});
    }, 45000);
    // The wheat farm digs only natural ground inside its box: iron for another bot lies outside it.
    const limits = {digOnly: r.digOnly, digBox: r.digBox};
    r.digOnly = r.digBox = null;
    try {
      // What the helper carries goes first; get makes only the rest.
      const want = Math.min(need.count, 64), carried = r.bot ? crafting.count(r.bot, need.item) : 0;
      const childJob = child(job, {type: 'get', args: {item: need.item, count: want - carried}, noFar: true}); // a builder's help never walks off on a far search
      try { if (carried < want) await JOBS.get(r, childJob); }
      catch (e) {
        guard(job);
        fails.set(`${need.bot}:${need.item}`, Date.now() + ACQUIRE_FAIL_MS);
        r.emit('info', `could not get ${need.item} for ${need.bot}: ${e.message.slice(0, 80)}`);
        return true;
      }
      await JOBS.deposit(r, child(job, {type: 'deposit', args: {...need.to, only: need.item}}));
      r.emit('info', `helped ${need.bot}: delivered ${need.item}`);
    } catch (e) {
      guard(job);
      // A full or walled-in chest rests the need too: produce retried it at once, forever, without a turn for the event loop.
      fails.set(`${need.bot}:${need.item}`, Date.now() + ACQUIRE_FAIL_MS);
      r.emit('info', `could not help ${need.bot} with ${need.item}: ${e.message.slice(0, 80)}`);
    } finally {
      clearInterval(hold);
      r.world?.release(r.name, key);
      Object.assign(r, limits);
    }
    return true;
  }
  return false;
}
// Walls and floors somewhere even though nothing crafts them: never mined for their drops. Tripwire too: it only lies
// where someone strung it, and the planner wanted 192 of it for the string of 16 beds (main server 2026-10-18).
const PLACED_RE = /^(cobblestone|mossy_cobblestone|cobbled_deepslate|glass|terracotta|[a-z_]+_terracotta|[a-z_]+_concrete|tripwire)$/;
// Block type ids found in the loaded sections within `radius` blocks (every y), or null when a section has no palette
// (then nothing can be ruled out). One pass over the palettes: a plan asks for ~100 block names, and mineflayer's
// findBlocks rebuilds a Block per palette entry per section for each of them (sandbox 2026-10-20: 20 s per get plan, the keepalive timed out).
function presentTypes(bot, radius = 64) {
  const me = bot.entity.position, r = Math.ceil((radius + 8) / 16), cx = Math.floor(me.x / 16), cz = Math.floor(me.z / 16);
  const out = new Set();
  for (let x = cx - r; x <= cx + r; x++) {
    for (let z = cz - r; z <= cz + r; z++) {
      const column = bot.world.getColumn(x, z);
      for (const section of column?.sections || []) {
        if (!section) continue;
        if (!section.palette) return null;
        for (const st of section.palette) { const id = bot.registry.blocksByStateId[st]?.id; if (id !== undefined) out.add(id); }
      }
    }
  }
  return out;
}
// Distance to the nearest block of this id outside the protected areas, or null; `present` is presentTypes() (null: unknown).
// No `useExtraInfo` (it makes mineflayer test every position in range with blockAt).
// shortcut: only the 8 nearest are looked at, so a find ringed by 8 protected blocks reads as none; raise count if that ever shows.
function nearestOutside(bot, id, areas, present = null) {
  if (present && !present.has(id)) return null;
  const me = bot.entity.position;
  const p = bot.findBlocks({matching: id, maxDistance: 64, count: 8}).find((q) => !insideAreas(areas, q.x, q.z));
  return p ? p.distanceTo(me) : null;
}
// acquire.plan asks blockNear for ~100 block names; findBlocks tests every position of each section that holds the type,
// so one plan took 60 s in the sandbox and the keepalive timed out. A plan gets `budgetMs` for these scans, finds are
// remembered for 30 s, and names the budget left no time for read as "not near" until the next plan (the next step).
// shortcut: a name that is not near within the budget is planned as a trip to explore; raise budgetMs if plans start exploring needlessly.
function makeBlockNear(r, {now = Date.now, budgetMs = 300} = {}) {
  const {bot} = r;
  const cache = (r.nearCache ??= new Map());
  const end = now() + budgetMs;
  let present;
  return (name) => {
    const id = bot.registry.blocksByName[name]?.id;
    if (id === undefined) return null;
    const hit = cache.get(name);
    if (hit && hit.until > now()) return hit.d;
    if (now() > end) return null;
    present ??= {types: presentTypes(bot)};
    const d = nearestOutside(bot, id, r.protectedAreas, present.types);
    cache.set(name, {d, until: now() + 30000});
    return d;
  };
}
function acquireWorld(r) {
  const {bot} = r, me = bot.entity.position;
  const have = {};
  for (const i of bot.inventory.items()) have[i.name] = (have[i.name] || 0) + i.count;
  const stores = [];
  for (const [k, c] of r.farmChests || r.world?.chests || []) { // the storage index, as last seen
    const [x, y, z] = k.split(',').map(Number);
    const dist = Math.hypot(x - me.x, y - me.y, z - me.z);
    if (dist <= 256) stores.push({at: {x, y, z}, dist, stock: c.items || {}});
  }
  const now = Date.now();
  for (const [k, until] of r.acquireFailed) if (until < now) r.acquireFailed.delete(k);
  return {
    data: bot.registry, have, stores,
    blockNear: makeBlockNear(r),
    mobNear: (name) => {
      const e = bot.nearestEntity((x) => x.name === name);
      return e ? e.position.distanceTo(me) : null;
    },
    canMine: (b) => !r.farmChests && !BUILT_RE.test(b) && !PLACED_RE.test(b), // a road's job goes to the next farm instead
    elsewhere: (b) => acquire.otherDimension(b, normDim(bot.game?.dimension)),
    canKill: (m) => !r.farmChests && Object.hasOwn(huntJob.ANIMALS, m),
    stationNear: (name) => /^(crafting_table|furnace)$/.test(name) && !!craftingLib.nearBlock(bot, name),
    failed: new Set(r.acquireFailed.keys()),
    learned: (k) => r.world?.learned?.(k) ?? null,
  };
}
// The plan's nodes with this method whose inputs are all in hand: what the next step does together.
const readySteps = (node, key) => [...(node.key === key && node.children.every((c) => c.via === 'have') ? [node] : []), ...node.children.flatMap((c) => readySteps(c, key))];
async function acquireStep(r, job, step, all) {
  const sum = (f) => all.reduce((s, n) => s + n[f], 0);
  const run = (type, args) => JOBS[type](r, child(job, {type, args: VALIDATE[type](args)}));
  const p = r.bot.entity.position.floored();
  if (step.via === 'chest') return run('withdraw', {item: step.item, count: sum('count'), ...step.at});
  if (step.via === 'mine') return run('mine', {block: step.block, count: Math.min(2048, sum('blocks'))});
  if (step.via === 'kill') return run('hunt', {animal: step.mob, count: Math.min(32, sum('kills')), x: p.x, y: p.y, z: p.z, radius: 48});
  if (step.via === 'craft') return run('craft', {item: step.item, count: Math.min(64, sum('count'))});
  if (step.via === 'smelt') return run('smelt', {item: step.input, count: Math.min(64, sum('count'))});
  throw new Error(`no job does "${step.via}"`);
}
async function getItem(r, job) {
  const {item, count} = job.args;
  const held = () => crafting.count(r.bot, item);
  job.target ??= job.args.total ? count : held() + count; // a resumed job keeps its goal
  for (let steps = 0; held() < job.target; steps++) {
    guard(job);
    if (steps >= 80) throw new Error(`still ${job.target - held()} ${item} short after 80 steps`);
    // What it holds of the item is the base the goal counts from, not a source: bot51 held 30 iron, was asked for 30
    // more, planned "all in hand" and stopped "still 30 short" (sandbox 2026-10-18).
    const world = acquireWorld(r);
    world.have[item] = 0;
    const {node, missing} = acquire.plan({item, count: job.target - held()}, world);
    if (steps === 0) {
      r.emit('info', `get ${count} ${item}: ${acquire.summary(node)}`);
      r.log(r.name, `get plan:\n${acquire.explain(node)}`);
    }
    const step = acquire.nextStep(node);
    if (!step) throw new Error(missing.length ? `no way to get ${missing.join(', ')} (for ${item})` : `nothing left to do but still ${job.target - held()} ${item} short`);
    job.progress = `${Math.max(0, count - (job.target - held()))}/${count}`;
    job.t.doing = `getting ${item}: ${acquire.explain({...step, children: []})}`;
    const all = readySteps(node, step.key);
    const units = step.via === 'mine' ? all.reduce((s, n) => s + n.blocks, 0) : step.via === 'kill' ? all.reduce((s, n) => s + n.kills, 0) : step.via === 'craft' ? all.reduce((s, n) => s + n.crafts, 0) : step.via === 'chest' ? 1 : all.reduce((s, n) => s + n.count, 0);
    const started = Date.now();
    try {
      await acquireStep(r, job, step, all);
      try { r.world?.learn?.(step.key, {ok: true, secs: (Date.now() - started) / 1000, units}); } catch {}
    } catch (e) {
      guard(job); // a Stop, a death or a lost connection is no failure of the way (sandbox 2026-10-18)
      // Nothing free in reach (and, now, far) is no failure of the way: learning it would drop the way fleet-wide and the
      // retry would end at once with "no way to get" (Misa's spruce_log, 2026-11-06). The far text reaches the order.
      if (step.via === 'mine' && /^no free .* within/.test(e.message)) throw e;
      // Blocks it could not walk to are the spots' failure (learned as reach:), not the way's: 18 of MisaBot's walks
      // blocked mine:coal_ore and deepslate_coal_ore for every bot for a day (2026-11-07). This bot still tries another way.
      if (!(step.via === 'mine' && /^could not reach/.test(e.message))) try { r.world?.learn?.(step.key, {ok: false, secs: (Date.now() - started) / 1000}); } catch {}
      const fails = (job.fails ||= new Map()).set(step.key, (job.fails.get(step.key) || 0) + 1).get(step.key);
      const out = !/^(craft|smelt):/.test(step.key) || fails >= 2;
      if (out) r.acquireFailed.set(step.key, Date.now() + ACQUIRE_FAIL_MS);
      r.emit('info', `get ${item}: ${step.key} failed${out ? ', trying another way' : ', planning again'}: ${e.message.slice(0, 100)}`);
    }
  }
}
const NONE_STORED = new Map(); // item -> until: the storage hall had none of it (produce)
// One producer for a project: step() runs the next chain (or says why there is none). A step is claimed on the hub,
// so bots on other workers leave it alone too (the builder helps while it waits, 2026-10-16), and in PRODUCING
// for this process's bots.
function producer(r, job, args) {
  const {store} = args;
  const chests = [store, ...args.chests.filter((c) => c.x !== store.x || c.y !== store.y || c.z !== store.z)];
  const dim = normDim(r.bot.game?.dimension);
  let plan = null;
  // The project's chests together are its store (one double chest holds 54 stacks, a sorter needs some 9000
  // items): a withdraw takes from each in turn, a deposit goes into the first with room.
  const viaChests = async (type, a0) => {
    const have = () => r.bot.inventory.items().filter((i) => i.name === a0.item).reduce((a, i) => a + i.count, 0);
    const before = type === 'withdraw' ? have() : 0;
    // As last counted: a withdraw skips the chests without the item, a deposit tops up a stack of it first.
    const n = (c) => buildJob.chestStock(dim, c)?.get(a0.item ?? a0.only) ?? null;
    const order = type === 'withdraw' ? chests.filter((c) => n(c) !== 0) : [...chests].sort((a, b) => (n(b) ? 1 : 0) - (n(a) ? 1 : 0));
    for (const c of order) {
      const a = {...a0, x: c.x, y: c.y, z: c.z};
      if (type === 'withdraw') a.count = a0.count - (have() - before);
      if (type === 'withdraw' && a.count <= 0) return;
      try {
        await JOBS[type](r, child(job, {type, args: VALIDATE[type](a)}));
        if (type === 'deposit') return;
      } catch (e) {
        guard(job);
        if (!/full|^no .* in the chest/.test(e.message)) throw e;
      } finally {
        buildJob.forgetChest(dim, c);
      }
    }
    if (type === 'deposit') throw new Error(`the project's chests are full (${a0.only})`);
    if (have() - before < 1) throw new Error(`no ${a0.item} in the project's chests`);
  };
  const getStep = (items, need, stock, taken, store) => {
    for (const item of items) {
      const count = Math.min(16, (need[item] || 0) - (stock[item] || 0)), key = `get:${item}`;
      // Only from what the crew has seen: planned on a guess (sheep nobody saw, 384 cobwebs), "get 16 white_bed" failed 9
      // times in a day, each resting the step 10 min (main server 2026-10-18). An owner's own `get` may still explore.
      if (count < 1 || taken.has(key) || acquire.plan({item, count}, {...acquireWorld(r), seenOnly: true}).missing.length) continue;
      return {key, label: `get ${count} ${item}`, chain: [['get', {item, count}], ['deposit', {...store, only: item}]]};
    }
    return null;
  };
  async function step() {
    plan ||= await buildJob.schematicPlan(SCHEMATIC_DIR, args);
    const need = buildJob.stillNeeded(r.bot, plan);
    const stock = await buildJob.readStock(r, job, chests, {goNear, guard});
    addSupports(need, stock, plan);
    const now = Date.now();
    for (const [k, t] of PRODUCING) if (t.until < now || t.by === r.name) PRODUCING.delete(k);
    const taken = new Set(PRODUCING.keys());
    for (const [k, until] of TURNS) if (until < now) TURNS.delete(k);
    const resting = new Set(TURNS.keys());
    const slots = r.bot.inventory.emptySlotCount();
    let next = productionLib.nextChain({need, stock, taken, resting, store, slots});
    while (!next.idle && r.world && !(await r.world.claim(r.name, `produce:${next.key}`))) {
      taken.add(next.key); // another worker's bot has it
      next = productionLib.nextChain({need, stock, taken, resting, store, slots});
    }
    // What these chains cannot make, the planner may (acquire.js: white beds from sheep's wool), up to 16 a step.
    if (next.idle) next = getStep(next.left || [], need, stock, taken, store) || next;
    if (next.idle) return {idle: next.idle};
    if (next.key.startsWith('get:') && r.world && !(await r.world.claim(r.name, `produce:${next.key}`))) return {idle: 'the other bots have the open steps'};
    PRODUCING.set(next.key, {by: r.name, until: now + 30 * 60000});
    const claim = `produce:${next.key}`, hold = setInterval(() => {
      if (job.cancelled) { clearInterval(hold); r.world?.release(r.name, claim); return; } // a zombie refresher would re-claim forever and idle the crew
      Promise.resolve(r.world?.claim(r.name, claim)).catch(() => {});
    }, 45000);
    job.progress = next.label;
    job.t.doing = `producing: ${next.label}`;
    try {
      // Stored first: some 1600 cobblestone lay in the storage hall while bot1 mined stone for the iron farm
      // (2026-10-16). As much as the inventory holds; a store without it is asked again after 10 min.
      if (next.gather && r.supplyChest && !((NONE_STORED.get(next.gather.item) || 0) > now)) {
        const {item} = next.gather, held = () => craftingLib.count(r.bot, item), before = held();
        const want = Math.min(next.gather.count, 1728, Math.max(0, r.bot.inventory.emptySlotCount() - 2) * 64);
        job.t.doing = `fetching ${item} from storage`;
        if (want > 0) await JOBS.withdraw(r, child(job, {type: 'withdraw', args: VALIDATE.withdraw({item, count: want, ...r.supplyChest})})).catch(() => guard(job));
        const got = held() - before;
        if (got > 0) {
          r.emit('info', `produce: took ${got} ${item} from storage`);
          await viaChests('deposit', {only: item});
          TURNS.set(next.key, Date.now() + TURN_MS);
          return {ran: `took ${got} ${item} from storage`};
        }
        NONE_STORED.set(item, Date.now() + 10 * 60000);
      }
      r.emit('info', `produce: ${next.label}`);
      for (const [type, a] of next.chain) {
        guard(job);
        if (type === 'deposit' || type === 'withdraw') await viaChests(type, a);
        else await JOBS[type](r, child(job, {type, args: VALIDATE[type](a)}));
      }
      r.emit('info', `produce: done ${next.label}`);
      TURNS.set(next.key, Date.now() + TURN_MS);
      return {ran: next.label};
    } catch (e) {
      guard(job);
      r.emit('info', `produce: ${next.label} failed, resting it 10 min: ${e.message.slice(0, 100)}`);
      PRODUCING.set(next.key, {by: '-', until: Date.now() + 10 * 60000});
      // What the chain took out or made stays in the bag and crowds it: bot19 then walked 200 blocks to the base chest and
      // filed 108 ingots and 10 shears in the hall (2026-11-11). One failed trip ends the give-back.
      for (const item of productionLib.chainItems(next.chain).filter((i) => craftingLib.count(r.bot, i))) {
        try { await viaChests('deposit', {only: item}); } catch { guard(job); break; }
      }
      return {ran: null};
    } finally {
      clearInterval(hold);
      r.world?.release(r.name, claim);
      if (PRODUCING.get(next.key)?.by === r.name) PRODUCING.delete(next.key);
      for (const c of chests) buildJob.forgetChest(dim, c); // the chain changed what the chests hold
    }
  }
  return {step};
}

// A chest it cannot get to right now is a wait, not the end of the order: one stuck walk stood bot2 idle (sandbox 2026-11-05).
const produceStep = (p, r, job) => p.step().catch((e) => {
  guard(job);
  if (!/^could not reach|did not open/.test(e.message)) throw e;
  r.emit('info', `produce: ${e.message.slice(0, 100)}; trying again in a minute`);
  return {idle: 'the way to the chests is blocked'};
});
async function produce(r, job) {
  // A gather that finds nothing near rests 10 min; far hops of 96-768 blocks walked bot2 into an ocean monument (died at z -817,
  // 2026-11-11, as bot1 on 2026-11-09) and bot19 600 blocks south for snow.
  job.noFar = true;
  const p = producer(r, job, job.args);
  for (;;) {
    guard(job);
    // Food, gear and a pickaxe first, as the build job does: bot2 failed its order on the sorter mountain, no path down
    // to the storage without a pickaxe (main server 2026-10-18).
    await care(r, job);
    const s = await produceStep(p, r, job);
    if (!s.idle) continue;
    job.progress = s.idle;
    if (/all it needs/.test(s.idle)) return;
    job.t.doing = `waiting: ${s.idle}`;
    if (await helpOnce(r, job).catch(() => false)) continue;
    // A minute, in slices: a replacing job waited out the whole minute behind it (main server 2026-10-19).
    for (let i = 0; i < 12; i++) {
      guard(job);
      await sleep(5000);
    }
  }
}

const {grave, graves} = gravesJob.makeGraves({goNear, guard, sleep, deposit: (r, job) => JOBS.deposit(r, child(job, {type: 'deposit', args: r.supplyChest}))});
const {trade} = tradeJob.makeTrade({goNear, guard, sleep, count: (bot, name) => crafting.count(bot, name), ensureItem: (r, job, name, want) => crafting.ensureItem(r, job, name, want),
  withdraw: (r, job, item, count, from) => JOBS.withdraw(r, child(job, {type: 'withdraw', args: {item, count, ...from}})),
  deposit: (r, job, store, only) => JOBS.deposit(r, child(job, {type: 'deposit', args: {...store, ...(only ? {only} : {})}}))});
const {hunt, bed, engage} = huntJob.makeHunt({goNear, guard, sleep, goals, waitCalm, crafting, at});

const {homebed} = homebedJob.makeHomebed({goNear, guard, sleep, goals, crafting, run: buildRunJob, at, digAt, NATURAL});

const tidy = tidyJob.makeTidy({goNear, guard, sleep, waitCalm, at, deposit: (r, job) => JOBS.deposit(r, child(job, {type: 'deposit', args: r.supplyChest}))});

const seal = sealJob.makeSeal({goNear, guard, sleep, goals, withdraw: buildWithdraw});

const {level} = levelJob.makeLevel({goNear, waitCalm, guard, sleep, digAt, upkeep, NATURAL, stairRing, at});

const {highway} = roadJob.makeRoad({
  goNear, waitCalm, guard, sleep, digAt, edible, ensureGear, tossJunk, ride: makeRide({guard, sleep}),
  get: (r, job, item, count) => JOBS.get(r, child(job, {type: 'get', args: VALIDATE.get({item, count})})),
  countChest: (r, job, p) => JOBS.stock(r, child(job, {type: 'stock', args: {x: p.x, y: p.y, z: p.z}})),
  chestsNear: (r, {x, y, z}) => r.bot.findBlocks({point: new (require('vec3').Vec3)(x, y, z), matching: (b) => /^(chest|trapped_chest|barrel)$/.test(b.name), maxDistance: 16, count: 256}),
  gearWanted: (r) => {
    return Math.max(0, gearJob.ingotsWanted(gearOwned(r.bot)) - craftingLib.count(r.bot, 'iron_ingot'));
  },
});

const {treefarm} = treeFarmJob.makeTreeFarm({
  goNear, guard, sleep, digAt, waitCalm, at, unpillar, care,
  // every *_log is one kind; a farm with its own chest reads that chest (the hall index never sees it)
  enoughWood: (r, job) => (job.args.chest ? storage.woodRest(r.world?.stocks, job.args.chest) : storage.surplus('oak_log', storage.hallTotals(r.world?.chests))),
  deposit: (r, job, only = 'logs') => JOBS.deposit(r, child(job, {type: 'deposit', args: {...(job.args.chest || r.supplyChest), ...(only ? {only} : {})}})),
  withdraw: (r, job, item, count) => JOBS.withdraw(r, child(job, {type: 'withdraw', args: {item, count, ...(job.args.chest || r.supplyChest)}})),
  // castle sorter (2026-11-15-sorter-flow-design.md): full stacks above the farm chest's quota go into the inbox while
  // the kind's slice has room; no room or a failure rests the haul for 30 min
  haulSurplus: async (r, job) => {
    const chest = job.args.chest, stocks = r.world?.stocks;
    if (!chest || job.t.sorterUntil > Date.now()) return false;
    const items = stocks?.get(`${chest.x},${chest.y},${chest.z}`)?.items || {};
    const kind = Object.keys(items).filter((n) => storage.SORTER.slices[n] != null).sort((a, b) => items[b] - items[a])[0];
    const n = kind ? storage.haulCount(kind, stocks, chest) : 0;
    if (!n) return false;
    job.t.sorterUntil = Date.now() + 30 * 60000; // set first, so a throw below also rests the haul
    await JOBS.stock(r, child(job, {type: 'stock', args: storage.SORTER.top(storage.SORTER.slices[kind])}));
    if (!storage.sorterRoom(kind, r.world?.stocks)) return false;
    job.t.doing = `taking ${n} ${kind} to the sorter`;
    await JOBS.withdraw(r, child(job, {type: 'withdraw', args: {item: kind, count: n, ...chest}}));
    await JOBS.deposit(r, child(job, {type: 'deposit', args: {...storage.SORTER.inbox, only: kind}}));
    job.t.sorterUntil = 0;
    return true;
  },
});

const {fluids, emptyBucket, fillAt} = fluidsJob.makeFluids({
  goNear, guard, sleep, at,
  plan: (a) => buildJob.schematicPlan(SCHEMATIC_DIR, a),
  withdraw: (r, job, item, count) => JOBS.withdraw(r, child(job, {type: 'withdraw', args: {item, count, ...r.supplyChest}})),
  craft: async (r, job, item) => {
    if (item === 'bucket') await ironIngots(r, job, 3);
    return crafting.ensureItem(r, child(job), item, 1);
  },
});

const {unroof} = unroofJob.makeUnroof({
  guard, sleep, at, unsafe: unsafeDig, seal: sealFluids,
  goBlock: (r, job, c) => goLeg(r, job, c.x, c.y, c.z, 0, {brave: true, goal: new goals.GoalBlock(c.x, c.y, c.z), doing: `stepping beside the sand roof to ${at(c)}`}),
});

const {wheatfarm} = wheatFarmJob.makeWheatFarm({
  goNear, guard, sleep, digAt, waitCalm, at, crafting, care,
  base: planConfig.BASE.chest,
  helpOnce,
  craftTable: (r) => !!craftingLib.nearBlock(r.bot, 'crafting_table'),
  // `only` is needed: a plain deposit keeps food. Bread and wheat go to the base chest, where the plan reads them;
  // seeds go without `only` (filed into the hall), `keep` holding back the farm's own.
  deposit: (r, job, only, keep) => JOBS.deposit(r, child(job, {type: 'deposit', args: {...planConfig.BASE.chest, only, keep}})),
  // A field without water: a bucket (supply chest, else crafted) filled at a source outside every field, so no
  // field's own centre water is taken.
  getWater: async (r, job, fields) => {
    await emptyBucket(r, job);
    const lo = {x: Math.min(...fields.map((f) => f.x1)), y: -64, z: Math.min(...fields.map((f) => f.z1))};
    const hi = {x: Math.max(...fields.map((f) => f.x2)), y: 320, z: Math.max(...fields.map((f) => f.z2))};
    // Water at the fields' height: the nearest source was cave water at y 19-21 that no walk reached (2026-10-16).
    await fillAt(r, job, 'water', {lo, hi}, new Set(), {minY: Math.floor(r.bot.entity.position.y) - 6});
  },
});

const {cropfarm} = cropFarmJob.makeCropFarm({
  goNear, guard, sleep, digAt, waitCalm, at,
  // The hall cap, or the quota of the chest it hands in at (a guest's own chest, else the supply chest); 0 without a fresh reading: errs toward working.
  enough: (r, item) => storage.farmEnough(item, r.world, r.prefs?.chest || r.supplyChest),
  deposit: async (r, job, only) => { const c = chestOf(r, job); if (!c) throw new Error('no chest'); return JOBS.deposit(r, child(job, {type: 'deposit', args: {...c, only}})); },
  withdraw: async (r, job, item, count) => { const c = chestOf(r, job); if (!c) throw new Error('no chest'); return JOBS.withdraw(r, child(job, {type: 'withdraw', args: {item, count, ...c}})); },
});

const {animalfarm} = animalFarmJob.makeAnimalFarm({
  goNear, guard, sleep, waitCalm, crafting, at, engage,
  // The hall cap, or the quota of the chest it hands in at (a guest's own chest, else the supply chest); 0 without a fresh reading: errs toward working.
  enough: (r, item) => storage.farmEnough(item, r.world, r.prefs?.chest || r.supplyChest),
  deposit: async (r, job, only) => { const c = chestOf(r, job); if (!c) throw new Error('no chest'); return JOBS.deposit(r, child(job, {type: 'deposit', args: {...c, only}})); },
  withdraw: async (r, job, item, count) => { const c = chestOf(r, job); if (!c) throw new Error('no chest'); return JOBS.withdraw(r, child(job, {type: 'withdraw', args: {item, count, ...c}})); },
});

// Put what `left()` returns into the hall: each item to its category's chests (the ones holding it first,
// known-full ones skipped), overflow to misc, and a "full: expand the hall" event when a run is out of room.
async function fileToHall(r, job, {fill, left, isFood, hall}) {
  const Vec3 = require('vec3').Vec3;
  const open = new Set(hall.map(layout.keyOf));
  const put = async (run, pick) => {
    for (const c of run) {
      const mine = left().filter(pick);
      if (!mine.length) return;
      const known = r.world?.chests?.get(layout.keyOf(c));
      if (known?.free === 0 && !mine.some((it) => known.items[it.name])) continue; // full, and no stack of ours to top up
      let chest;
      try {
        await goNear(r, job, c.stand.x, c.stand.y, c.stand.z, 1, {doing: `walking to the storage hall chest at ${at(c)}`});
        chest = await openChest(r, job, r.bot.blockAt(new Vec3(c.x, c.y, c.z)));
        await fill(chest, mine);
      } catch (e) {
        guard(job); // a Stop is not "this chest is out of reach"
        job.lastFull = e.message;
      } finally {
        chest?.close();
      }
    }
  };
  const catOf = (it) => layout.categoryOf(it.name, isFood);
  const runOf = (cat, items) => layout.order(cat, items.map((i) => i.name), r.world?.chests || new Map()).filter((c) => open.has(layout.keyOf(c)));
  for (const cat of new Set(left().map(catOf))) {
    const pick = (it) => catOf(it) === cat;
    await put(runOf(cat, left().filter(pick)), pick);
    if (!left().some(pick)) continue;
    r.emit('info', `${cat} chests full: expand the hall`);
    if (cat !== 'misc') await put(runOf('misc', left().filter(pick)), pick);
  }
}

const JOBS = {
  light: async (r, job) => {
    const {bot} = r, a = job.args;
    const count = () => bot.inventory.items().filter((i) => i.name === 'torch').reduce((n, i) => n + i.count, 0);
    const getTorch = async () => {
      if (!count() && r.supplyChest) await JOBS.withdraw(r, child(job, {type: 'withdraw', args: {item: 'torch', count: 32, ...r.supplyChest}})).catch((e) => { guard(job); r.emit('info', `torch supply: ${e.message.slice(0, 80)}`); });
      if (!count() && bot.inventory.items().some((i) => i.name === 'coal' || i.name === 'charcoal')) await crafting.ensureItem(r, child(job), 'torch', 4).catch((e) => { guard(job); r.emit('info', `torch craft: ${e.message.slice(0, 80)}`); });
      return count() > 0;
    };
    if (a.spawner) {
      if (!r.combat.fit()) throw new Error('spawner lighting requires a fit bot');
      const p = a.spawner;
      await goNear(r, job, p.x, p.y, p.z, 3, {doing: `walking to the spawner at ${p.x} ${p.y} ${p.z}`});
      guard(job);
      if (bot.blockAt(new Vec3(p.x, p.y, p.z))?.name !== 'spawner') throw new Error('no spawner at the requested position');
      const faces = [[0, 1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]];
      if (faces.some(([dx, dy, dz]) => /torch$/.test(bot.blockAt(new Vec3(p.x + dx, p.y + dy, p.z + dz))?.name || ''))) return;
      const spot = spawnerTorchSpot(p, (x, y, z) => bot.blockAt(new Vec3(x, y, z)));
      if (!spot) throw new Error('no open space beside the spawner');
      const liveSpawner = bot.blockAt(new Vec3(p.x, p.y, p.z));
      if (liveSpawner?.name !== 'spawner' || !['air', 'cave_air'].includes(bot.blockAt(new Vec3(spot.spot.x, spot.spot.y, spot.spot.z))?.name)) throw new Error('spawner or torch spot changed while walking');
      if (!await getTorch()) throw new Error('no torches available');
      await bot.equip(bot.inventory.items().find((i) => i.name === 'torch'), 'hand');
      await bot.placeBlock(liveSpawner, spot.face).catch(() => {});
      await sleep(250);
      if (!/torch$/.test(bot.blockAt(new Vec3(spot.spot.x, spot.spot.y, spot.spot.z))?.name || '')) throw new Error('torch did not stay beside the spawner');
      return;
    }
    // An unloaded box reads as all lit: walk there first (bot19 "lit" five zones 200 blocks away from a hole, 2026-11-11),
    // but only until all of it is loaded: the walk's XZ last leg took bot19 down the base tunnels to y 30 under the wheat
    // field (2026-11-19). Dark spots are walked to one by one below.
    const cx = Math.floor((a.x1 + a.x2) / 2), cz = Math.floor((a.z1 + a.z2) / 2);
    const loaded = () => [a.x1, a.x2].every((x) => [a.z1, a.z2].every((z) => bot.blockAt(new Vec3(x, a.y1, z))));
    if (!loaded()) await goNear(r, job, cx, a.y1, cz, 8, {xz: true, until: loaded, doing: `walking to ${a.zone || 'the box'} to light it`});
    guard(job);
    const chestPoints = [r.supplyChest, ...(r.world?.snapshot().blocks || []).filter((b) => ['chest', 'trapped_chest', 'barrel'].includes(b.type))].filter(Boolean);
    const points = lightCandidates(a, (x, y, z) => bot.blockAt(new Vec3(x, y, z)), (x, z) => insideAreas(r.protectedAreas, x, z), (x, y, z) => {
      const ids = ['torch', 'wall_torch'].map((n) => bot.registry.blocksByName[n]?.id).filter((n) => n !== undefined);
      return bot.findBlocks({matching: ids, maxDistance: 9, count: 64}).some((v) => new Vec3(x, y, z).distanceTo(v) <= 7);
    }, (x, z) => chestPoints.some((c) => Math.hypot(c.x - x, c.z - z) < 2));
    let lit = 0, dry = false;
    // A spot the server refused a torch on waits 24 h, not every keeper round (2026-11-11).
    const refused = (r.refusedLight ||= new Map()), key = (p) => `${p.x},${p.y},${p.z}`;
    for (const p of points) {
      guard(job);
      if ((refused.get(key(p)) || 0) > Date.now()) continue;
      if (!await getTorch()) { dry = true; break; }
      // A spot the walk cannot get near rests 24 h too: each keeper round walked to it again, minutes per zone (audit bots-3-4).
      const far = () => { refused.set(key(p), Date.now() + 24 * 3600000); };
      try { await goNear(r, job, p.x, p.y, p.z, 2); } catch { guard(job); far(); continue; }
      guard(job);
      if (bot.entity.position.distanceTo(new Vec3(p.x, p.y, p.z)) > 3) { far(); continue; }
      const here = bot.blockAt(new Vec3(p.x, p.y, p.z)), below = bot.blockAt(new Vec3(p.x, p.y - 1, p.z));
      if (!here || !below || !['air', 'cave_air'].includes(here.name) || below.boundingBox !== 'block' || (here.light ?? 15) >= LIGHT_GOAL) continue;
      try {
        // Eating or combat may swap the hand between equip and place: bot1 "placed" bread and every such spot stayed dark
        // for 24 h (main server 2026-11-14). Check right before placing, retry once, as the shelter lid does.
        for (let i = 0; ; i++) {
          if (bot.heldItem?.name !== 'torch') await bot.equip(bot.inventory.items().find((it) => it.name === 'torch'), 'hand');
          try { await bot.placeBlock(below, new Vec3(0, 1, 0)); break; } catch (e) { if (i || !count()) throw e; guard(job); }
        }
        await sleep(200);
        if (/^torch$/.test(bot.blockAt(new Vec3(p.x, p.y, p.z))?.name || '')) lit++;
      } catch (e) { guard(job); refused.set(key(p), Date.now() + 24 * 3600000); r.emit('info', `skipped light point ${p.x} ${p.y} ${p.z} for 24 h: ${e.message.slice(0, 60)}`); }
    }
    // Only when a dark spot needed one: a lit zone and an empty hand threw at once, with no torch fetch, for 7 zones in 30 s
    // every keeper round (bot19 2026-11-18 22:30; bot19 79, bot1 39 such failures in the archive).
    if (dry && lit === 0) throw new Error('no torches available');
    r.emit('info', `lit ${a.zone || `box ${a.x1},${a.y1},${a.z1}..${a.x2},${a.y2},${a.z2}`}: ${lit} torches`);
  },
  help: (r, job) => helpOnce(r, job),
  tidy,
  wheatfarm,
  cropfarm,
  animalfarm,
  fluids,
  grave,
  graves,
  trade,
  treefarm,
  homebed,
  level,
  highway,
  seal,
  hunt,
  bed,
  goto: (r, job) => (job.args.y === undefined
    ? goNear(r, job, job.args.x, r.bot.entity.position.y, job.args.z, 2, {xz: true, doing: `walking to ${job.args.x} ${job.args.z}`})
    : goNear(r, job, job.args.x, job.args.y, job.args.z, 1)),

  // Walks to the player (live entity when tracked, else the BlueMap position)
  // and is done within 3 blocks.
  come: (r, job) => chase(r, job, false),

  follow: (r, job) => chase(r, job, true),

  // In-game "gib" (guest bot, 2026-10-29): what a bot fetched stays in its inventory, so it walks up and throws
  // everything but tools, armour and food at the player's feet.
  give: async (r, job) => {
    await chase(r, job, false);
    const {bot} = r, e = bot.players[job.args.player]?.entity;
    if (e) await bot.lookAt(e.position.offset(0, 1.6, 0)).catch(() => {});
    const keep = (it) => TOOL_RE.test(it.name) || /_(helmet|chestplate|leggings|boots)$/.test(it.name) || edible(bot, it);
    for (const it of bot.inventory.items().filter((i) => !keep(i))) {
      guard(job);
      await bot.tossStack(it).catch(() => {});
    }
  },

  // Runs until stopped: hunts hostiles within the radius (combat does the
  // hitting once it is close), else walks back to the post or the player.
  guard: async (r, job) => {
    const {bot} = r;
    const {radius, player: name} = job.args;
    let goal = null; // what the pathfinder chases: a mob entity, or 'post'
    let epoch = r.combat.epoch;
    try {
      for (;;) {
        guard(job);
        if (!r.online) throw new Error('bot went offline');
        await waitCalm(r, job);
        if (epoch !== r.combat.epoch) { epoch = r.combat.epoch; goal = null; } // combat replaced our goal
        const me = bot.entity.position;
        let post = job.args;
        if (name) {
          const e = bot.players[name]?.entity;
          const p = e ? e.position : r.world.player(name);
          if (!p) throw new Error(`${name} is not visible and not on the map (offline, or BlueMap unavailable)`);
          post = {x: p.x, y: p.y, z: p.z};
        }
        const foe = Object.values(bot.entities)
          .filter((e) => e !== bot.entity && e.position && shouldFight(e) && Math.hypot(e.position.x - post.x, e.position.z - post.z) <= radius && Math.abs(e.position.y - post.y) < 16)
          .sort((a, b) => a.position.distanceTo(me) - b.position.distanceTo(me))[0];
        if (foe) {
          job.progress = `fighting ${foe.name}`;
          job.t.doing = `fighting ${foe.name} ${Math.round(foe.position.distanceTo(me))} blocks away`;
          if (goal !== foe) { bot.pathfinder.setGoal(new goals.GoalFollow(foe, 2), true); goal = foe; }
        } else if (Math.hypot(me.x - post.x, me.z - post.z) > Math.max(3, radius / 3)) {
          job.progress = 'returning to post';
          job.t.doing = name ? `staying with ${name}` : `walking back to the post ${at(post)}`;
          if (goal !== 'post' || !bot.pathfinder.isMoving()) { bot.pathfinder.setGoal(new goals.GoalNear(post.x, post.y, post.z, 2)); goal = 'post'; }
        } else {
          job.progress = 'all quiet';
          job.t.doing = `guarding ${name || at(post)}, radius ${radius}: all quiet`;
          if (goal) { bot.pathfinder.setGoal(null); goal = null; }
        }
        await sleep(500);
      }
    } finally {
      if (goal) bot.pathfinder.setGoal(null);
    }
  },

  mine: (r, job) => collect(r, job, [job.args.block], job.args.count, job.args.block),

  chop: (r, job) =>
    collect(r, job, Object.keys(r.bot.registry.blocksByName).filter((n) => n.endsWith('_log')), job.args.count, 'logs').catch(async (e) => {
      await unpillar(r, job).catch(() => {}); // a failed job leaves no pillars either (a Stop cancels this too)
      throw e;
    }),

  async deposit(r, job) {
    const {bot} = r;
    const own = !!job.args.own;
    if (own && !r.prefs?.chest) throw new Error('keine Kiste zugewiesen');
    const target = own ? r.prefs.chest : job.args; // not written into job.args: the job may be shown or resumed
    const {x, y, z} = target;
    // Far from the base chest, cheap surplus the hall is over its cap for is dropped here, never carried home (owner 2026-11-11).
    // Not on an `only` hand-in, and never a kind in `keep`: the farms replant from those (architect review 2026-11-11).
    if (!own && !job.args.only && storage.sameXYZ(job.args, planConfig.BASE.chest) && Math.hypot(bot.entity.position.x - x, bot.entity.position.z - z) > 48) {
      const totals = storage.hallTotals(r.world?.chests);
      await tossJunk(r, job, (n) => storage.DROPPABLE(n) && storage.surplus(n, totals) > 0 && !job.args.keep?.[n]);
    }
    await goNear(r, job, x, y, z, 3, {under: true, doing: `walking to ${place(r, target)} to deposit`}).catch((e) => { if (own && /^could not reach/.test(e.message)) (r.unreachableChests ||= new Map()).set(layout.keyOf(target), Date.now()); throw e; });
    job.t.doing = `depositing at ${place(r, target)}`;
    const Vec3 = require('vec3').Vec3;
    const block = bot.blockAt(new Vec3(x, y, z));
    if (!block || !/chest|barrel/.test(block.name)) throw new Error(`no chest at ${x} ${y} ${z} (found ${block?.name})`);
    const only = job.args.only && itemMatcher(job.args.only);
    const isFood = (n) => !!bot.registry.foodsByName[n];
    // What a normal deposit files away; `only` (the keeper's coal and torches) puts just that kind into the chest.
    // `keep` ({name: n}): that many of a kind stay with the bot (the wheat farm's 64 seeds to replant from).
    const keepBack = (items) => keepBackOf(r, items, job.args.keep);
    // The own chest takes sticks, coal and the rest too (the keep list decides); armour stays on the bot.
    const kept = (it) => TOOL_RE.test(it.name) || KEEP_RE.test(it.name);
    const junk = () => (own ? ownSpare(r, job.args.keep) : keepBack([...bot.inventory.items().filter((it) => !(kept(it) || isFood(it.name))), ...beyondKeep(bot.inventory.items().filter(kept))]));
    const eligible = () => (only ? keepBack(bot.inventory.items().filter((it) => only(it.name))) : junk());
    let moved = 0;
    const byName = {};
    // Put items into the open chest; returns the ones that did not fit (the caller decides what a full chest means).
    const fill = async (chest, items) => {
      const rest = [];
      for (const it of items) {
        guard(job);
        try {
          await chest.deposit(it.type, it.metadata, it.count);
          moved += it.count;
          byName[it.name] = (byName[it.name] || 0) + it.count;
          job.progress = `${moved} items`;
        } catch (e) {
          rest.push(it);
          job.lastFull = e.message;
        }
      }
      return rest;
    };
    const fullError = () => new Error(`chest full or deposit failed after ${moved} items: ${job.lastFull}`);
    // Storage roles: at the base chest, junk goes to the storage-room chests (see storage.js). An `only` deposit
    // there too: a base chest full of junk must still take the coal (Codex R6-4).
    const atBase = !own && storage.sameXYZ(job.args, planConfig.BASE.chest);
    const rooms = atBase
      ? planConfig.BASE.roomChests.filter((c) => bot.blockAt(new Vec3(c.x, c.y, c.z))?.name === 'chest') : [];
    // The storage hall (storage-layout.js): its chests that exist, else the old behaviour.
    const isChest = (c) => bot.blockAt(new Vec3(c.x, c.y, c.z))?.name === 'chest';
    const hall = atBase ? layout.SLOTS.filter(isChest) : [];
    let chest = await openChest(r, job, block);
    try {
      if (!rooms.length && !hall.length) {
        let rest = await fill(chest, eligible());
        if (rest.length && !own) throw fullError();
        noteStock(r, job, chest, target);
        // A double chest's other half is the same inventory, so every container near the own chest is tried, nearest first.
        if (rest.length) {
          chest.close();
          chest = null;
          const near = [];
          for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) for (let dz = -2; dz <= 2; dz++) {
            const c = {x: x + dx, y: y + dy, z: z + dz}, b = bot.blockAt(new Vec3(c.x, c.y, c.z));
            if ((dx || dy || dz) && /^(chest|trapped_chest|barrel)$/.test(b?.name)) near.push({c, b, d: dx * dx + dy * dy + dz * dz});
          }
          for (const {c, b} of near.sort((p, q) => p.d - q.d)) {
            if (!rest.length) break;
            guard(job);
            try {
              await goNear(r, job, c.x, c.y, c.z, 3, {under: true, doing: `walking to the next chest at ${at(c)}`});
              chest = await openChest(r, job, b);
              rest = await fill(chest, eligible());
              noteStock(r, job, chest, c);
            } catch (e) {
              guard(job);
              job.lastFull = e.message;
            } finally {
              chest?.close();
              chest = null;
            }
          }
        }
        if (moved) r.emit('deposit', `deposited ${depositList(byName)} at ${place(r, target)}`);
        if (rest.length) throw new Error('Kiste voll');
        return;
      }
      if (only) {
        if (!(await fill(chest, eligible())).length) { // it fits: nothing to make room for
          r.emit('deposit', `deposited ${depositList(byName)} at ${place(r, job.args)}`);
          noteStock(r, job, chest);
          return;
        }
      } else {
        // The base chest takes an item only up to its quota (storage.js CAPS); the open chest is the stock, so it is current.
        const stock = {};
        for (const it of chest.containerItems()) stock[it.name] = (stock[it.name] || 0) + it.count;
        await fill(chest, junk().filter((it) => {
          if (storage.storeFor(it.name, isFood, (n) => storage.overCap(n, stock)) !== 'base') return false;
          stock[it.name] = (stock[it.name] || 0) + it.count;
          return true;
        }));
      }
      // One-off tidy-up: carry up to 9 stacks of junk, and of surplus above the quota, already in the base chest to the hall too.
      // Only what the index says the hall has room for: a carried stack the full hall rejects would come straight back (2026-11-11).
      const hallRoom = (n) => [...layout.chestsFor(layout.categoryOf(n, isFood)), ...layout.BY_CAT.misc].some((c) => (r.world?.chests?.get(layout.keyOf(c))?.free ?? 0) > 0);
      let carried = 0;
      const held = {};
      for (const it of chest.containerItems()) held[it.name] = (held[it.name] || 0) + it.count;
      // Never food: junk() keeps it in the bag, so carried-out bread never reached the hall and stuck there (audit ECON-3).
      for (const it of chest.containerItems()) {
        if (carried >= 9 || isFood(it.name) || (storage.storeFor(it.name, isFood) !== 'room' && !storage.overCap(it.name, held, -it.count)) || !hallRoom(it.name)) continue;
        guard(job);
        try { await chest.withdraw(it.type, it.metadata, it.count); carried++; held[it.name] -= it.count; } catch { break; } // inventory full
      }
      noteStock(r, job, chest);
      chest.close();
      chest = null;
      if (hall.length) await fileToHall(r, job, {fill, left: junk, isFood, hall});
      for (const c of rooms) {
        const left = junk();
        if (!left.length) break;
        try {
          await goNear(r, job, c.x, c.y, c.z, 3, {doing: `walking to the storage room chest at ${at(c)}`});
          chest = await openChest(r, job, bot.blockAt(new Vec3(c.x, c.y, c.z)));
          await fill(chest, left);
        } catch (e) {
          guard(job); // a Stop is not "this chest is out of reach"
          job.lastFull = e.message;
        } finally {
          chest?.close();
          chest = null;
        }
      }
      // The rooms are full or unreachable: the base chest takes the rest up to its quotas. With `only`, that is the coal that
      // did not fit before; room items and anything over a quota stay with the bot (they filled the supply chest, 2026-11-11).
      if (only ? eligible().length : junk().length) {
        await goNear(r, job, x, y, z, 3, {under: true, doing: `walking back to ${place(r, job.args)} to deposit`});
        chest = await openChest(r, job, bot.blockAt(new Vec3(x, y, z)));
        const stock = {};
        for (const it of chest.containerItems()) stock[it.name] = (stock[it.name] || 0) + it.count;
        const rest = await fill(chest, eligible().filter((it) => {
          if (storage.storeFor(it.name, isFood, (n) => storage.overCap(n, stock)) !== 'base') return false;
          stock[it.name] = (stock[it.name] || 0) + it.count;
          return true;
        }));
        noteStock(r, job, chest);
        if (rest.length) throw fullError();
      }
      if (moved) r.emit('deposit', `deposited ${depositList(byName)} (${hall.length ? 'filed in the storage hall' : 'junk to the storage room'})`);
    } finally {
      chest?.close();
    }
  },

  // File the old room's chest wall into the storage hall: take what a deposit would file out of each
  // wall chest, deposit at the base chest (which files it by category and carries 9 stacks of base-chest
  // junk along), repeat while the wall still gave something. Bounded: 8 rounds.
  async filechests(r, job) {
    const {bot} = r;
    const Vec3 = require('vec3').Vec3;
    const fileable = (it) => !(TOOL_RE.test(it.name) || KEEP_RE.test(it.name) || bot.registry.foodsByName[it.name]);
    for (let round = 0; round < 8; round++) {
      let got = 0;
      for (const c of planConfig.BASE.roomChests) {
        guard(job);
        if (bot.blockAt(new Vec3(c.x, c.y, c.z))?.name !== 'chest') continue;
        await goNear(r, job, c.x, c.y, c.z, 3, {doing: `walking to the storage room chest at ${at(c)} to file it`});
        const chest = await openChest(r, job, bot.blockAt(new Vec3(c.x, c.y, c.z)));
        try {
          for (const it of chest.containerItems().filter(fileable)) {
            guard(job);
            try { await chest.withdraw(it.type, it.metadata, it.count); got += it.count; } catch { break; } // inventory full
          }
        } finally {
          chest.close();
        }
      }
      job.progress = `round ${round + 1}, ${got} taken from the wall`;
      await JOBS.deposit(r, child(job, {type: 'deposit', args: planConfig.BASE.chest}));
      if (!got) break;
    }
  },

  // Open the chest and report what is in it; changes nothing.
  async stock(r, job) {
    const {bot} = r;
    const {x, y, z} = job.args;
    await goNear(r, job, x, y, z, 3, {under: true, doing: `walking to ${place(r, job.args)} to count its contents`});
    const block = bot.blockAt(new (require('vec3').Vec3)(x, y, z));
    if (!block || !/chest|barrel/.test(block.name)) throw new Error(`no chest at ${x} ${y} ${z} (found ${block?.name})`);
    job.t.doing = `counting what is in ${place(r, job.args)}`;
    const chest = await openChest(r, job, block);
    try {
      noteStock(r, job, chest);
    } finally {
      chest.close();
    }
  },

  // Take up to `count` of an item (or "logs") out of the chest.
  async withdraw(r, job) {
    const {bot} = r;
    const {x, y, z, item, count} = job.args;
    const Vec3 = require('vec3').Vec3;
    // Storage roles: what the base chest lacks may have overflowed to the storage-room chests (storage.js).
    // At the base chest the rest is looked up: the index, then the item's hall category, then the old wall.
    const atBase = storage.sameXYZ(job.args, planConfig.BASE.chest);
    const match = itemMatcher(item);
    const rooms = atBase ? layout.withdrawOrder({item, match, chests: r.world?.chests || new Map(), wall: planConfig.BASE.roomChests, from: bot.entity.position, exists: (c) => bot.blockAt(new Vec3(c.x, c.y, c.z))?.name === 'chest'}) : [];
    // A storage chest with no way to it is passed over for 30 min: bot2 spent 90 s at the walled-in -272 58 -219
    // every few minutes and fetched no iron at all, while -251 58 -216 held some (main server 2026-10-18).
    const away = (r.unreachableChests ||= new Map());
    // far: after the hall, any indexed chest holding the item near the supply chest (ensureGear's iron); a dead end there only skips the chest.
    const list = [{x, y, z}, ...rooms];
    // Only by day or fit: up to 200 blocks into the dark to the iron farm would be a new night trap for an unarmed bot (review 2026-10-19).
    if (job.args.far && (!dark(bot) || r.combat?.fit?.())) for (const c of layout.farChests({match, chests: r.world?.chests || new Map(), near: {x, z}, from: bot.entity.position})) if (!list.some((o) => layout.keyOf(o) === layout.keyOf(c))) list.push(c);
    let taken = 0, skipped = 0;
    // A full inventory takes nothing (mineflayer throws): bot1 looped on that for hours (lab 2026-11-06). Toss junk first; if it is
    // still full, say so once and clearly instead of walking to every chest.
    if (bot.inventory.emptySlotCount?.() === 0) {
      await tossJunk(r, job);
      if (bot.inventory.emptySlotCount() === 0) throw new Error(`inventory is full of things to keep, no room for ${item}: deposit first`);
    }
    for (const [i, c] of list.entries()) {
      if (taken >= count) break;
      const room = i > 0, farOne = i > rooms.length;
      if (room && Date.now() - (away.get(layout.keyOf(c)) || -Infinity) < UNREACHABLE_CHEST_MS) { skipped++; continue; }
      const where = room ? `the storage chest at ${at(c)}` : place(r, job.args);
      const stand = c.stand; // hall chests carry their aisle cell
      try {
        if (stand) await goNear(r, job, stand.x, stand.y, stand.z, 1, {doing: `walking to ${where} to take ${item}`});
        else await goNear(r, job, c.x, c.y, c.z, 3, {under: true, doing: `walking to ${where} to take ${item}`});
      } catch (e) {
        guard(job);
        if (!room || !(farOne || /^could not reach/.test(e.message))) throw e;
        away.set(layout.keyOf(c), Date.now());
        // Its neighbours sit behind the same walls: bot1 walked 90 s to each of 12 chests of the closed sorter hall
        // (main server 2026-10-19).
        if (/^could not reach/.test(e.message)) for (const o of list.slice(i + 1)) if (Math.hypot(o.x - c.x, o.y - c.y, o.z - c.z) <= 6) away.set(layout.keyOf(o), Date.now());
        r.emit('info', `${where} is out of reach, passed over for 30 min with its neighbours: ${e.message.slice(0, 80)}`);
        skipped++;
        continue;
      }
      const block = bot.blockAt(new Vec3(c.x, c.y, c.z));
      const chest = block && /chest|barrel/.test(block.name) ? await openChest(r, job, block).catch((e) => { guard(job); if (!farOne) throw e; return null; }) : null;
      if (!chest) {
        if (!farOne) throw new Error(`no chest at ${c.x} ${c.y} ${c.z} (found ${block?.name})`);
        away.set(layout.keyOf(c), Date.now());
        skipped++;
        continue;
      }
      job.t.doing = `taking ${item} from ${where}`;
      try {
        for (const it of chest.containerItems().filter((i) => match(i.name))) {
          guard(job);
          if (taken >= count) break;
          const n = Math.min(count - taken, it.count);
          await chest.withdraw(it.type, it.metadata, n);
          taken += n;
          job.progress = `${taken}/${count}`;
        }
        if (!room) noteStock(r, job, chest);
      } finally {
        chest.close();
      }
    }
    if (!taken) throw new Error(`no ${item} in the chest${rooms.length ? ' or the storage room' : ''}${skipped ? ` (${skipped} storage chests out of reach)` : ''}`);
  },

  // Visit every chest/barrel within 6 blocks of the supply point and take
  // what is missing: best armour per slot, a sword, an axe, a pickaxe, a totem
  // for the off-hand and food up to 32; then wear/hold it.
  async rearm(r, job) {
    const {bot} = r;
    // The death rearm (`nearest`) is settled where the bot woke up (spec 2026-11-15-castle-armoury): the nearer of the
    // armoury and the supply chest (the old beds lie by the supply chest), nothing for a guest far from the armoury.
    const me = bot.entity?.position, far = (c) => Math.hypot(me.x - c.x, me.z - c.z);
    let at = job.args;
    if (job.args.nearest && me) {
      at = gearSources(r).sort((p, q) => far(p) - far(q))[0];
      if (!at) { job.progress = 'the armoury is out of reach and there is no supply chest: nothing fetched'; return; }
    }
    const {x, y, z} = at;
    const Vec3 = require('vec3').Vec3;
    const centre = new Vec3(x, y, z);
    const ids = ['chest', 'trapped_chest', 'barrel'].map((n) => bot.registry.blocksByName[n]?.id).filter((i) => i !== undefined);
    await goNear(r, job, x, y, z, 3, {brave: true, under: true, doing: `walking to ${place(r, at)} to re-arm`}); // getting armour is the safety step
    const spots = bot.findBlocks({matching: ids, point: centre, maxDistance: 6, count: 64});
    if (!spots.length) throw new Error(`no chests within 6 blocks of ${x} ${y} ${z}`);
    const tier = (n) => ['wooden', 'leather', 'golden', 'stone', 'chainmail', 'iron', 'diamond', 'netherite'].findIndex((t) => n.startsWith(t));
    const best = (items, re) => items.filter((i) => re.test(i.name)).sort((a, b) => tier(b.name) - tier(a.name))[0];
    const mine = () => [...bot.inventory.items(), ...['head', 'torso', 'legs', 'feet', 'off-hand'].map((s) => bot.inventory.slots[bot.getEquipmentDestSlot(s)]).filter(Boolean)];
    const WANT = [/_helmet$/, /_chestplate$/, /_leggings$/, /_boots$/, /_sword$/, /_axe$/, /_pickaxe$/, /^totem_of_undying$/, /^shield$/];
    const isFood = (n) => bot.registry.foodsByName[n] && !/rotten|spider_eye|poisonous|pufferfish|chorus|golden_apple/.test(n);
    const foodCount = () => bot.inventory.items().filter((i) => isFood(i.name)).reduce((n, i) => n + i.count, 0);
    const opened = new Set();
    // At the armoury the bot hands back what it carries twice (gear.js handBack); a guest keeps its own (spec 2026-11-15).
    const atArmoury = !!r.gearChest && ['x', 'y', 'z'].every((k) => at[k] === r.gearChest[k]);
    const atGear = atArmoury && !r.gearRange;
    let handed = 0;
    for (const pos of spots) {
      guard(job);
      // A double chest is two blocks but one inventory; skip the second half.
      if ([...opened].some((k) => pos.distanceTo(k) <= 1.01)) continue;
      opened.add(pos);
      job.t.doing = `re-arming from ${place(r, at)}`;
      await goNear(r, job, pos.x, pos.y, pos.z, 3, {brave: true, doing: job.t.doing});
      const box = await openChest(r, job, bot.blockAt(pos));
      // One failed withdrawal (inventory full, another bot took the last one) never ends the visit:
      // the rest of the gear, the food and the equip step below still happen. A Stop does end it.
      const take = async (what, item, n) => {
        try {
          await box.withdraw(item.type, item.metadata, n);
        } catch (e) {
          guard(job);
          r.emit('info', `re-arm: could not take ${what}: ${e.message.slice(0, 80)}`);
        }
        guard(job); // a Stop between withdrawals takes nothing more (the chest still closes)
      };
      try {
        for (const re of WANT) {
          const have = best(mine(), re);
          const offer = best(box.containerItems(), re);
          if (offer && (!have || tier(offer.name) > tier(have.name))) await take(offer.name, offer, 1);
        }
        const food = box.containerItems().filter((i) => isFood(i.name)).sort((a, b) => (b.name === 'golden_carrot') - (a.name === 'golden_carrot'))[0];
        if (food && foodCount() < 32) await take(food.name, food, Math.min(32 - foodCount(), food.count));
        // No torch, no light: the church crew dug in the dark with 65 torches in this chest, and the mobs spawned on (sandbox 2026-11-05).
        const torch = box.containerItems().find((i) => i.name === 'torch');
        const torches = bot.inventory.items().filter((i) => i.name === 'torch').reduce((n, i) => n + i.count, 0);
        if (torch && torches < 16) await take('torch', torch, Math.min(16 - torches, torch.count));
        // A spare pickaxe and 2 logs (table + sticks for a stone pickaxe): a pickaxe that breaks deep
        // underground otherwise strands the bot - no wood there, and the way up by hand is "No path"
        // (bot2 and bot3, 2026-10-10). Last, so they never take a slot the food needs.
        const count = (re) => bot.inventory.items().filter((i) => re.test(i.name)).reduce((n, i) => n + i.count, 0);
        const spare = best(box.containerItems(), /_pickaxe$/);
        if (spare && count(/_pickaxe$/) < 2) await take(spare.name, spare, 1);
        const log = box.containerItems().find((i) => /_log$/.test(i.name));
        if (log && count(/_log$/) < 2) await take(log.name, log, Math.min(2 - count(/_log$/), log.count));
        // Each chest takes what it can; the next one gets the rest (a full chest ends nothing).
        const worn = ['head', 'torso', 'legs', 'feet', 'off-hand'].map((s) => bot.inventory.slots[bot.getEquipmentDestSlot(s)]?.name).filter(Boolean);
        for (const {name, count: n} of atGear ? gearJob.handBack(bot.inventory.items(), worn) : []) {
          const item = bot.inventory.items().find((i) => i.name === name);
          try {
            if (item) { await box.deposit(item.type, item.metadata, n); handed += n; }
          } catch (e) {
            guard(job);
            r.emit('info', `re-arm: could not hand back ${name}: ${e.message.slice(0, 80)}`);
          }
          guard(job);
        }
        // The keeper counts the armoury only every 2 hours (K20): a taken set shows now. Its own chest only (either half), a guest's too.
        if (atArmoury && pos.distanceTo(new Vec3(r.gearChest.x, r.gearChest.y, r.gearChest.z)) <= 1.01) noteStock(r, job, box, r.gearChest);
      } finally {
        box.close();
      }
    }
    // Logs would go back into the chest with the next deposit; planks are kept (KEEP_RE). Only the
    // two spare logs: a woodcutter's load stays logs.
    const carried = bot.inventory.items().filter((i) => /_log$/.test(i.name));
    const noPlanks = [];
    for (const log of carried.reduce((n, i) => n + i.count, 0) <= 2 ? carried : []) {
      const planks = bot.registry.itemsByName[log.name.replace(/_log$/, '_planks')];
      const recipe = planks && bot.recipesFor(planks.id, null, 1, null)[0];
      guard(job); // no craft after a Stop (Codex R2-3)
      const have = () => bot.inventory.items().filter((i) => i.type === planks?.id).reduce((n, i) => n + i.count, 0);
      const before = recipe ? have() : 0;
      let why = recipe ? '' : 'no recipe';
      if (recipe) await craftingLib.holding(r, () => bot.craft(recipe, log.count, null)).catch((e) => { why = e.message.slice(0, 60); });
      guard(job);
      if (recipe && !why && have() <= before) why = 'nothing crafted';
      if (why) noPlanks.push(`${log.name}: ${why}`);
    }
    guard(job);
    if (noPlanks.length) r.emit('info', `re-arm: no planks (${noPlanks.join('; ')})`);
    // A failed equip is tolerated; a Stop is not: none starts after it, whichever equip it lands in (Codex R2-3).
    const wear = async (it, slot) => {
      guard(job);
      await bot.equip(it, slot).catch(() => {});
      guard(job);
    };
    for (const [re, slot] of [[/_helmet$/, 'head'], [/_chestplate$/, 'torso'], [/_leggings$/, 'legs'], [/_boots$/, 'feet']]) {
      const it = best(bot.inventory.items(), re);
      if (it) await wear(it, slot);
    }
    const totem = bot.inventory.items().find((i) => i.name === 'totem_of_undying');
    const shield = bot.inventory.items().find((i) => i.name === 'shield');
    if (totem || shield) await wear(totem || shield, 'off-hand');
    const sword = best(bot.inventory.items(), /_sword$/);
    if (sword) await wear(sword, 'hand');
    const worn = ['head', 'torso', 'legs', 'feet'].filter((s) => bot.inventory.slots[bot.getEquipmentDestSlot(s)]).length;
    const off = bot.inventory.slots[bot.getEquipmentDestSlot('off-hand')]?.name;
    // At the armoury its own logs count; the forced top-up assumes the bot stands at the supply chest (review 2026-11-16).
    if (!(r.gearChest && sameSpot(at, r.gearChest))) await fetchWood(r, job, true);
    job.progress = `armour ${worn}/4, ${sword?.name || 'no sword'}, off-hand ${off || 'empty'}, food ${foodCount()}${noPlanks.length ? ', no planks' : ''}${handed ? `, handed back ${handed}` : ''}`;
  },

  build: (r, job) => build(r, job),
  schematic: (r, job) => schematic(r, job),
  produce: (r, job) => produce(r, job),
  // Dig out a box top-down (an underground room). Only natural ground goes: anything a player or a
  // bot placed (cobblestone walls, chests, torches, planks ...) stays, and so do protected areas.
  async excavate(r, job) {
    const {bot} = r;
    const {x1, y1, z1, x2, y2, z2} = job.args;
    for (const [x, z] of [[x1, z1], [x1, z2], [x2, z1], [x2, z2]]) if (insideAreas(r.protectedAreas, x, z)) throw new Error(`${x} ${z} is inside a protected area`);
    // all (the clear job): every block but containers and nothing to dig in the air, a fluid or bedrock
    const all = job.args.all === true, skipAll = /^(air|cave_air|void_air|water|lava|bedrock|barrier|light)$/;
    refuseSupport(r, {x1, z1, x2, z2, y1, y2});
    const Vec3 = require('vec3').Vec3;
    const dim = normDim(bot.game?.dimension);
    const total = (x2 - x1 + 1) * (y2 - y1 + 1) * (z2 - z1 + 1);
    let left = 0, dug = 0, noTool = 0;
    job.t.total = total;
    for (let y = y2; y >= y1; y--) {
      for (const [x, z] of layerOrder(x1, z1, x2, z2, job.args.corner ?? -1)) {
        {
          guard(job);
          if (job.args.keep && x === job.args.keep.x && z === job.args.keep.z) continue; // a shaft's stair step
          const pos = new Vec3(x, y, z);
          const b = bot.blockAt(pos);
          if (!b) { left++; continue; } // not loaded is not dug (a shaft resumed right after login "finished" in 0 s)
          if (all ? skipAll.test(b.name) || buildJob.CONTAINER.test(b.name) : b.boundingBox === 'empty' || !NATURAL.test(b.name)) continue;
          const k = `${dim}:${x},${y},${z}`;
          if (job.unreachable?.has(k)) { left++; continue; } // no way there in an earlier pass of this layer
          await hubBack(r, job); // a lost hub is no "held by another bot": a shaft would skip its layers (bots-3-2); a deploy restart is waited out (W2)
          if (r.world && !(await r.world.claim(r.name, k))) {
            left++;
            continue;
          }
          try {
            await upkeep(r, job, [b.type]);
            job.t.doing = `digging out the room at ${x1} ${y1} ${z1}`;
            if (await digAt(r, job, pos, (n) => n === b.name)) { dug++; noTool = 0; }
            else left++;
          } catch (e) {
            // One block nobody can reach or dig safely is left, as the mine job does; it ended the whole
            // shaft (2026-10-12: a pillar block hanging over the open shaft at -277 54 -209).
            guard(job);
            // A block that needs a better pickaxe (or a spawner) is left too, not the end of a shaft with 70 layers to go (bots-3-3).
            const tool = /^no pickaxe for |^needs a tool|refusing to dig/.test(e.message);
            if (!tool && !/^unsafe: |could not reach|Digging aborted/.test(e.message)) throw e;
            // shortcut: 5 blocks in a row (no dug block between) that need a better pickaxe end the whole shaft or part; upgrade to a per-block-type skip if bots give up shafts in ore-rich layers
            if (/^no pickaxe for |^needs a tool/.test(e.message) && ++noTool > 4) throw e; // no fitting pickaxe at all: end with its reason, not a "blocked shaft" after a replacePickaxe per block (W1); spawners do not count
            left++;
            if (tool || /No path|Took to long/.test(e.message)) job.unreachable?.add(k); // a fight's "goal was changed" is tried again
            r.emit('info', `left a ${b.name} block at ${at(pos)}: ${e.message.slice(0, 80)}`);
          } finally {
            r.world?.release(r.name, k);
          }
          const done = total - left;
          job.progress = `room ${x1} ${y1} ${z1}: layer y ${y}`;
          job.t.done = done;
        }
      }
    }
    if (left) throw new Error(`${left} blocks of the room were not dug (held by another bot, unloaded, unreachable or unsafe)`);
    job.noop = !dug; // nothing natural left to dig: the event says "already complete"
  },

  // Misa's "abbau": the excavate loop over every block but containers, and only where the area rule (misa.js) allows.
  async clear(r, job) {
    const bad = misa.boxRule(r.allAreas, r.name, job.args, job.args.anywhere === true);
    if (bad) throw new Error(bad);
    const run = child(job, {args: {...job.args, all: true}});
    await JOBS.excavate(r, run);
    job.noop = run.noop;
  },

  // One board slice: the job's needs where the bot stands, then walk over, dig it top down a layer at a time
  // with the excavate loop, then whatever the bot placed there itself. The board reads job.t and the outcome.
  async part(r, job) {
    const {x1, y1, z1, x2, y2, z2, part} = job.args;
    const {bot} = r;
    const cx = (x1 + x2) >> 1, cz = (z1 + z2) >> 1;
    const layerSize = (x2 - x1 + 1) * (z2 - z1 + 1), total = layerSize * (y2 - y1 + 1);
    // Spike 2026-10-23: armour and shield trips pulled bots off mid-piece; a part fetches only what it needs (care()).
    r.boardPart = true;
    try {
      // Needs first (pickaxe, food, free slots): bots that arrived empty-handed walked back to base at once.
      await upkeep(r, job, []);
      const near = () => goNear(r, job, cx, y2 + 1, cz, 4, {doing: `walking to part ${part}`});
      // From 130 blocks away the slice's chunks were not loaded and excavate ended at once (spike, 2026-10-23).
      await near();
      let dug = false;
      for (let y = y2; y >= y1; y--) {
        // An upkeep trip (food, a pickaxe, the chest) may have taken the bot away.
        if (Math.hypot(bot.entity.position.x - cx, bot.entity.position.z - cz) > 8) await near();
        for (let pass = 1; ; pass++) {
          guard(job);
          const layer = child(job, {type: 'excavate', args: {x1, y1: y, z1, x2, y2: y, z2}});
          try {
            await JOBS.excavate(r, layer);
            dug ||= !layer.noop;
            break;
          } catch (e) {
            guard(job);
            if (!/were not dug/.test(e.message) || pass === 2) throw e;
            await sleep(2000);
          }
        }
        Object.assign(job.t, {total, done: (y2 - y + 1) * layerSize}); // excavate borrowed the counters
        job.progress = `part ${part}: down to y ${y}`;
      }
      // excavate digs natural ground only, so the bots' own scaffold stayed (52 cobblestone in spike run 1). Only the
      // blocks bots pillar and bridge with: never a chest, bed, spawner or anything else someone built there.
      let left = 0;
      const dim = normDim(bot.game?.dimension);
      for (let y = y2; y >= y1; y--) {
        for (let x = x1; x <= x2; x++) for (let z = z1; z <= z2; z++) {
          guard(job);
          const pos = new Vec3(x, y, z);
          const b = bot.blockAt(pos);
          if (!b) { left++; continue; }
          if (!PILLAR_BLOCKS.includes(b.name)) continue;
          const k = `${dim}:${x},${y},${z}`;
          if (r.world && !(await r.world.claim(r.name, k))) { left++; continue; }
          try {
            if (await digAt(r, job, pos)) dug = true;
            else left++;
          } catch (e) {
            guard(job);
            if (!/^unsafe: |could not reach|Digging aborted|needs a tool/.test(e.message)) throw e;
            left++;
            r.emit('info', `left a ${b.name} block at ${at(pos)}: ${e.message.slice(0, 80)}`);
          } finally {
            r.world?.release(r.name, k);
          }
        }
      }
      if (left) throw new Error(`${left} blocks left in the slice (unsafe, unreachable or not loaded)`);
      Object.assign(job.t, {total, done: total});
      job.noop = !dug;
    } finally {
      r.boardPart = false;
    }
  },

  // Dig a shaft one layer at a time (the excavate loop on a 1-high box), leaving one block per layer
  // along the walls so the steps spiral down. Blocks next to lava/water, held by another bot or
  // unreachable are left; a layer is retried twice (another bot may still be digging it).
  async shaft(r, job) {
    const {x1, z1, x2, z2, top, bottom} = job.args;
    const ring = stairRing(x1, z1, x2, z2);
    // Stranded in the shaft (on an old scaffold pillar, nothing in reach): out to a stair step first.
    await escapeShaft(r, job, ring, job.args);
    // Walk over first: far away (after a login or a death) the shaft's chunks are not loaded yet.
    await goNear(r, job, (x1 + x2) >> 1, Math.floor(r.bot.entity.position.y), z1 - 2, 4, {doing: 'walking to the shaft'});
    // ponytail: the start corner comes from the name's char-code sum mod 4 (bot3/bot17/bot18 get three
    // different ones); two bots can still share a corner.
    const corner = [...r.name].reduce((n, c) => n + c.charCodeAt(0), 0) % 4;
    refuseSupport(r, {x1, z1, x2, z2, y1: bottom, y2: top});
    let skipped = 0;
    job.t.total = top - bottom + 1;
    // Walking (the pathfinder digs natural ground) must not remove the steps left standing (Codex R4-4).
    r.keepCells = new Set(Array.from({length: top - bottom + 1}, (_, i) => { const k = ring[i % ring.length]; return `${k.x},${top - i},${k.z}`; }));
    // ... and the other bots' navigation must not either: hold the strip as two shared claims for the whole job
    // (refreshed under the claim TTL), and let this bot's walks dig only inside its own strip (Codex R6-1).
    // The plan cuts one shaft into strips; the cells outside this strip belong to a neighbour.
    const held = [`shaft:${x1},${top},${z1}`, `shaftend:${x2},${bottom},${z2}`];
    const hold = () => { for (const k of held) Promise.resolve(r.world?.claim(r.name, k)).catch(() => {}); };
    hold();
    const refresh = setInterval(hold, 45000);
    r.digBox = {x1, z1, x2, z2};
    // No scaffolding while digging the shaft: the pathfinder bridged over the dug-out void, ran out of blocks and left
    // bot2 on a single floating cobblestone, twice (y 35 and y 41, main server 2026-10-15). The ring of steps is the
    // way down and up; a walk without blocks digs its own steps instead (safeMovements).
    r.noScaffold = true;
    const escaped = new Set(); // layers where the bot already walked out of the void once
    try {
      for (let y = top; y >= bottom; y--) {
        const keep = ring[(top - y) % ring.length];
        let dugHere = false;
        // Passes 2 and 3 are for blocks another bot held or that were not loaded: a block with no way to it
        // cost bot2 three walk timeouts each, half an hour a layer, 16 h for a shaft (main server, 2026-10-14).
        const unreachable = new Set();
        for (let pass = 1; ; pass++) {
          guard(job);
          const layer = child(job, {type: 'excavate', args: {x1, y1: y, z1, x2, y2: y, z2, keep, corner}});
          layer.unreachable = unreachable;
          try {
            await JOBS.excavate(r, layer);
            dugHere ||= !layer.noop;
            break;
          } catch (e) {
            guard(job);
            if (!/were not dug/.test(e.message)) throw e;
            if (unreachable.size * 2 > (x2 - x1 + 1) * (z2 - z1 + 1)) {
              if (!escaped.has(y) && (await escapeShaft(r, job, ring, job.args))) { escaped.add(y); unreachable.clear(); continue; }
              throw new Error(`the shaft is blocked at y ${y}: ${unreachable.size} blocks of the layer have no way to them (water, a cave or a drop below?)`);
            }
            if (pass === 3) { skipped += Number(e.message.split(' ')[0]) || 0; break; }
            await sleep(2000);
          }
        }
        // Only a layer this bot dug ground from: above the surface every step is air (2026-10-10: bot3
        // built a floating stair of cobblestone over the shaft).
        if (dugHere) await fixStep(r, job, keep.x, y, keep.z);
        // Every 8 layers a torch on the wall beside the stair step (the box edge, so a wall is there). Only when
        // the bot already carries light; a dark shaft never stops the dig.
        if (dugHere && shaftTorchDue(top, y) && r.bot.inventory.items().some((i) => /^(torch|coal|charcoal)$/.test(i.name))) {
          await goNear(r, job, keep.x, y + 1, keep.z, 0, {goal: new goals.GoalBlock(keep.x, y + 1, keep.z), doing: `walking to the stair at y ${y} for a torch`})
            .then(() => lightUp(r, job, [], {wall: true}))
            .catch((e) => { guard(job); r.emit('info', `no shaft torch at y ${y}: ${e.message.slice(0, 80)}`); });
        }
        Object.assign(job.t, {total: top - bottom + 1, done: top - y + 1}); // excavate borrowed the counters
        job.progress = `shaft ${x1} ${z1}: down to y ${y}${skipped ? `, ${skipped} blocks left (unsafe or unreachable)` : ''}`;
      }
    } finally {
      r.keepCells = null;
      r.digBox = null;
      r.noScaffold = false;
      clearInterval(refresh);
      for (const k of held) r.world?.release(r.name, k);
    }
    if (skipped) throw new Error(`the shaft reached y ${bottom} but ${skipped} blocks were left (unsafe, unreachable or not loaded)`);
  },

  // A wall on the ground around a shaft so nobody walks into it, with a gap where the stairs meet
  // the ground. Cells that are blocked, unsupported or protected are left out.
  async rim(r, job) {
    const {bot} = r;
    const {x1, z1, x2, z2, top} = job.args;
    // The default wall is stone brick when the bot carries bricks (or the walls), else cobblestone.
    const item = job.args.item === 'cobblestone_wall' && bot.inventory?.items().some((i) => i.name === 'stone_bricks' || i.name === 'stone_brick_wall') ? 'stone_brick_wall' : job.args.item;
    const Vec3 = require('vec3').Vec3;
    await goNear(r, job, (x1 + x2) >> 1, Math.floor(bot.entity.position.y), z1 - 2, 3, {xz: true, doing: 'walking to the shaft'});
    // From above the top as well: after a shaft the bot stands at its bottom and took the rock there for the ground (audit bots-3-5).
    const ground = (x, z) => {
      for (let y = Math.max(top, Math.floor(bot.entity.position.y)) + 12; y > -60; y--) {
        const b = bot.blockAt(new Vec3(x, y, z));
        if (!b) return null;
        if (b.boundingBox === 'block' && !b.name.endsWith('_leaves') && !b.name.endsWith('_log')) return y;
      }
      return null;
    };
    const cells = stairRing(x1 - 1, z1 - 1, x2 + 1, z2 + 1).map((c) => ({...c, y: ground(c.x, c.z)}));
    const ys = cells.map((c) => c.y).filter((y) => y !== null).sort((a, b) => a - b);
    if (!ys.length) throw new Error('the ground around the shaft is not loaded');
    // ponytail: the stair step at the median ground height marks the entrance; uneven ground may move it a block.
    const steps = stairRing(x1, z1, x2, z2);
    const k = (top - ys[ys.length >> 1]) % steps.length;
    const near = (c, s) => Math.abs(c.x - s.x) <= 1 && Math.abs(c.z - s.z) <= 1;
    const gap = (c) => near(c, steps[k]) || near(c, steps[(k + 1) % steps.length]);
    let placed = 0, skipped = 0;
    job.t.total = cells.length;
    for (const [i, c] of cells.entries()) {
      guard(job);
      job.t.done = i;
      if (c.y === null || gap(c)) continue;
      try {
        await JOBS.place(r, child(job, {type: 'place', args: {item, x: c.x, y: c.y + 1, z: c.z}}));
        placed++;
        // A torch on top of every 6th wall block, when the bot already carries one (never crafted here).
        if (rimTorchDue(placed) && r.bot.inventory.items().some((i) => i.name === 'torch')) await JOBS.place(r, child(job, {type: 'place', args: {item: 'torch', x: c.x, y: c.y + 2, z: c.z}})).catch((e) => guard(job));
      } catch (e) {
        guard(job);
        skipped++;
      }
    }
    job.progress = `wall around the shaft: ${placed} placed, ${skipped} left out`;
  },

  craft: (r, job) => crafting.ensureItem(r, job, job.args.item, crafting.count(r.bot, job.args.item) + job.args.count),
  get: (r, job) => getItem(r, job),

  // The input may sit in the base chest (the plan's iron goes there): fetch what is missing first.
  async smelt(r, job) {
    const {item, count} = job.args, have = crafting.count(r.bot, item);
    if (have < count && r.supplyChest) await JOBS.withdraw(r, child(job, {type: 'withdraw', args: {item, count: count - have, ...r.supplyChest}})).catch((e) => { guard(job); r.emit('info', `smelt: could not fetch ${item}: ${e.message.slice(0, 80)}`); });
    return crafting.smelt(r, job, item, count);
  },

  async shift(r, job) {
    const {bot} = r;
    const logs = job.args.block === 'logs';
    const matching = logs ? Object.keys(bot.registry.blocksByName).filter((n) => n.endsWith('_log')) : [job.args.block];
    // Sub-jobs share cancellation with the shift (prototype) but keep their own
    // progress, so one stop ends everything.
    const sub = (extra) => Object.assign(Object.create(job), extra);
    let total = 0;
    job.t.open = true; // no end: the dashboard shows a count, not a bar
    for (;;) {
      guard(job);
      if (bot.inventory.emptySlotCount() < 4) {
        job.progress = `depositing (${total} so far)`;
        await JOBS.deposit(r, sub({args: {x: job.args.x, y: job.args.y, z: job.args.z}}));
        if (bot.inventory.emptySlotCount() < 4) throw new Error('inventory still full after depositing (chest full?)');
        continue;
      }
      const round = sub({});
      await collect(r, round, matching, 8, job.args.block);
      total += 8;
      job.progress = `${total} ${job.args.block} mined`;
      job.t.done = total;
    }
  },

  // Put one block (a chest, a crafting table, ...) at x,y,z on top of a solid
  // block; crafts it first when the bot has none and a recipe exists.
  async place(r, job) {
    const {bot} = r;
    const {item, x, y, z} = job.args;
    if (insideAreas(r.protectedAreas, x, z)) throw new Error(`${x} ${z} is inside a protected area`);
    const Vec3 = require('vec3').Vec3;
    const at = new Vec3(x, y, z);
    if (bot.blockAt(at)?.name === item) return; // already there
    await crafting.ensureItem(r, job, item, 1);
    await goNear(r, job, x, y, z, 3, {goal: new goals.GoalPlaceBlock(at, bot.world, {range: 4}), doing: `walking to ${x} ${y} ${z} to place ${item}`});
    const below = bot.blockAt(at.offset(0, -1, 0));
    const here = bot.blockAt(at);
    if (!below || below.boundingBox !== 'block') throw new Error(`nothing solid under ${x} ${y} ${z}`);
    if (here && here.boundingBox !== 'empty') throw new Error(`${here.name} is in the way at ${x} ${y} ${z}`);
    job.t.doing = `placing ${item} at ${x} ${y} ${z}`;
    await bot.equip(bot.inventory.items().find((i) => i.name === item), 'hand');
    guard(job); // a Stop during the equip must not place anything
    await bot.placeBlock(below, new Vec3(0, 1, 0)).catch(() => {}); // 26.x may not echo the update in time
    for (let i = 0; i < 20 && bot.blockAt(at)?.name !== item; i++) await sleep(100);
    if (bot.blockAt(at)?.name !== item) throw new Error(`placing ${item} did not take`);
    r.emit('info', `placed ${item} at ${x} ${y} ${z}`);
  },

  async say(r, job) {
    r.bot.chat(job.args.text);
  },
};

// Lapis comes from the get job (stock, chests), as smelt fetches its input.
JOBS.enchant = enchantLib.makeEnchant({nearBlock: craftingLib.nearBlock, goNear, guard, count: crafting.count,
  getMore: (r, job, item, n) => JOBS.get(r, child(job, {type: 'get', args: {item, count: n}}))});

module.exports = {gearPoint, gearOwned, gearSources, MAX_QUEUE, walksBack, beyondKeep, descentStart, digSpotBack, deepSpot, noteDigSpot, dropDigSpot, noteDrowning, awayFromDrownings, DEEP_BAND, RESUME_WINDOW_MS, BACKOFF_CAP, shouldEmpty, produceStep, acquireWorld, indexChest, upkeep, wearArmour, chase, makeBlockNear, presentTypes, nearestOutside, topTargets, noPathAge, chunkKey, shiftLeash, anchorOf, backoff, care, hitsNote, waitSafe, supportStock, addSupports, projectPlaced, projectChests, projectOwner, dropDown, shaftSteps, ironIngots, storedBread, unarm, pathTool, ensureTool, toolsToMake, underBase, outOfBase, wetColumn, descentColumn, dryColumnNear, shaftWet, toBand, helpOnce, projectMaterials, nightShelter, SCHEMATIC_DIR, goNear, settledGoto, useSettledGoto, tailFrom, lightUp, lightCandidates, spawnerTorchSpot, shaftTorchDue, rimTorchDue, explore, layerOrder, stairRing, BotRunner, NAME_RE, VALIDATE, ENCHANTABLE, KEEP, keptOf, JOBS, unsafeDig, sealFluids, Cancelled, needsWood, digAt, openChest, guardDigs, safeMovements, tossJunk, NATURAL, TIDY_DIG, unpillar, clearStray, treeLog, partnerOf, depositList, chestAway};
