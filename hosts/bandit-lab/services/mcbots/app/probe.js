'use strict';
// world-query probe: does a builder reach every cell of a plan without scaffold? Three designs failed on reach, not on
// blocks, and `check` compares blocks only (main server 2026-11-20). A small reach model of a tight schematic order
// (build.js makeSchematic), not the pathfinder: the plan is applied cell by cell in the builder's order (clear first,
// top layer down, a cell with a free side first, then the nearest; then place: the lowest open layer and BAND above it,
// the lowest and nearest first, only against a solid neighbour), and each cell needs a stand the bot walks to from
// --from without digging or placing (step up 1, drop at most MAX_DROP, two free cells over a solid block).
// Pure: blockAt(x, y, z) gives a state string, null for air, undefined for unknown or outside the snapshot.
const placing = require('./placing');
const {REPLACEABLE, PLACE_RANGE, BAND, SCAFFOLD_MAX} = require('./build');
const {MAX_DROP, LOOK_REACH} = require('./bots');

const MODEL = 'v1';
const EYE = 1.6; // GoalLookAtBlock's entityHeight (mineflayer-pathfinder), the height digAt's sight goal uses
const TOWER_MAX = 64; // the highest tower needs-scaffold looks for
const SIDES = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const LIMITS = [
  'mobs, water and lava, falling sand and gravel',
  'other bots, their claims and the blocks they move',
  'a stale snapshot: the world is read once, at the start',
  'pathfinder search budget and timeouts: the probe takes any walkable path',
  'ladders, doors, parkour, swimming; slabs and stairs count as full blocks',
  'digging or placing on the way (the bot may, the probe never does)',
  'digAt after a failed walk digs a cell within 5 of the eyes without sight (counted unreachable here)',
  'material, tools, food, chests',
];

const key = (x, y, z) => `${x},${y},${z}`;
const parse = (s) => {
  const m = /^(?:minecraft:)?([a-z0-9_]+)(?:\[(.*)\])?$/.exec(s);
  return m ? {name: m[1], props: m[2] ? Object.fromEntries(m[2].split(',').filter(Boolean).map((kv) => kv.split('='))) : {}} : {name: s, props: {}};
};

function makeWorld(blockAt) {
  const edits = new Map();
  const get = (x, y, z) => { const k = key(x, y, z); return edits.has(k) ? edits.get(k) : blockAt(x, y, z); };
  const nameAt = (x, y, z) => { const s = get(x, y, z); return s == null ? s : parse(s).name; }; // null air, undefined unknown
  const air = (n) => n === null || /^(cave_|void_)?air$/.test(n) || REPLACEABLE.has(n);
  const passable = (x, y, z) => { const n = nameAt(x, y, z); return n !== undefined && air(n); };
  const solid = (x, y, z) => { const n = nameAt(x, y, z); return n != null && !air(n) && !/water|lava/.test(n); };
  // build.js free(): a cell a block can go into (fluids too), the clear scan's "nothing to dig"
  const free = (x, y, z) => { const n = nameAt(x, y, z); return n !== undefined && (air(n) || /water|lava/.test(n)); };
  const stand = (x, y, z) => passable(x, y, z) && passable(x, y + 1, z) && solid(x, y - 1, z);
  return {get, nameAt, passable, solid, free, stand, set: (x, y, z, s) => edits.set(key(x, y, z), s)};
}

// The walks from a stand: level, one up (head room for the jump), or a drop of at most maxDrop onto a floor.
function* moves(w, x, y, z, maxDrop) {
  for (const [dx, dz] of SIDES) {
    const nx = x + dx, nz = z + dz;
    if (w.stand(nx, y, nz)) { yield [nx, y, nz, 0]; continue; }
    if (w.passable(x, y + 2, z) && w.stand(nx, y + 1, nz)) { yield [nx, y + 1, nz, 0]; continue; }
    if (!w.passable(nx, y, nz) || !w.passable(nx, y + 1, nz)) continue;
    for (let d = 1; d <= maxDrop && w.passable(nx, y - d, nz); d++) if (w.solid(nx, y - d - 1, nz)) { yield [nx, y - d, nz, d]; break; }
  }
}

// Every stand the bot walks to, with its distance in steps.
function walk(w, from) {
  const seen = new Map([[key(...from), {x: from[0], y: from[1], z: from[2], steps: 0}]]), queue = [seen.get(key(...from))];
  for (let i = 0; i < queue.length; i++) {
    const s = queue[i];
    for (const [x, y, z] of moves(w, s.x, s.y, s.z, MAX_DROP)) {
      if (seen.has(key(x, y, z))) continue;
      const n = {x, y, z, steps: s.steps + 1};
      seen.set(key(x, y, z), n);
      queue.push(n);
    }
  }
  return [...seen.values()];
}

// Every stand reached with any drop, keyed by the smallest deepest drop on the way there.
function deepWalk(w, from) {
  const best = new Map([[key(...from), 0]]), buckets = [[from]];
  for (let d = 0; d < buckets.length; d++) for (const [x, y, z] of buckets[d] || []) {
    if (best.get(key(x, y, z)) !== d) continue;
    for (const [nx, ny, nz, drop] of moves(w, x, y, z, Infinity)) {
      const nd = Math.max(d, drop), k = key(nx, ny, nz);
      if (best.has(k) && best.get(k) <= nd) continue;
      best.set(k, nd);
      (buckets[nd] ||= []).push([nx, ny, nz]);
    }
  }
  return best;
}

// Place: feet within PLACE_RANGE, not in the cell nor the one under it (build.js GoalBeside).
const placesFrom = (t) => (s) => (s.x - t.x) ** 2 + (s.y - t.y) ** 2 + (s.z - t.z) ** 2 <= PLACE_RANGE ** 2 && !(s.x === t.x && s.z === t.z && (s.y === t.y || s.y === t.y - 1));
// Remove: digAt's GoalLookAtBlock(reach LOOK_REACH): its distance rule and a ray to a visible face that meets the cell first.
const seesFrom = (w, c) => (s) => {
  if (Math.hypot(s.x - c.x, s.y - (c.y + EYE), s.z - c.z) > LOOK_REACH) return false;
  const d = {x: s.x - (c.x + 0.5), y: s.y + EYE - (c.y + 0.5), z: s.z - (c.z + 0.5)}, from = [s.x + 0.5, s.y + EYE, s.z + 0.5];
  return ['y', 'x', 'z'].some((ax) => {
    const sg = Math.abs(d[ax]) > 0.5 ? Math.sign(d[ax]) : 0;
    if (!sg) return false;
    const to = [c.x + 0.5 + (ax === 'x' ? sg * 0.5 : 0), c.y + 0.5 + (ax === 'y' ? sg * 0.5 : 0), c.z + 0.5 + (ax === 'z' ? sg * 0.5 : 0)];
    const len = Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]);
    for (let t = 0; t <= len + 0.02; t += 0.05) {
      const p = from.map((v, i) => Math.floor(v + (to[i] - v) * t / len));
      if (p[0] === c.x && p[1] === c.y && p[2] === c.z) return true;
      if (!w.passable(...p)) return false;
    }
    return false;
  });
};

// Where the bot stands for a cell: ok (nearest stand by steps), needs-scaffold (the lowest tower from a stand it
// reaches), drop (a stand only a deeper drop reaches), else unreachable.
function reachOf(w, me, ok) {
  const stands = walk(w, me);
  const best = stands.filter(ok).sort((a, b) => a.steps - b.steps)[0];
  if (best) return {status: 'ok', stand: [best.x, best.y, best.z]};
  let height = null;
  for (const s of stands) {
    for (let k = 1; k <= TOWER_MAX && (height === null || k < height); k++) {
      if (!w.passable(s.x, s.y + k + 1, s.z)) break;
      if (ok({x: s.x, y: s.y + k, z: s.z})) { height = k; break; }
    }
  }
  if (height !== null) return {status: 'needs-scaffold', need: {height}};
  let depth = null;
  for (const [k, d] of deepWalk(w, me)) {
    const [x, y, z] = k.split(',').map(Number);
    if (d > MAX_DROP && (depth === null || d < depth) && ok({x, y, z})) depth = d;
  }
  return depth !== null ? {status: 'drop', need: {depth}} : {status: 'unreachable'};
}

function probe(blockAt, plan, from) {
  const w = makeWorld(blockAt);
  if (!w.stand(...from)) throw new Error(`--from ${from.join(' ')} is no stand (two free cells over a solid block)`);
  const targets = plan.set.map(([x, y, z, state]) => { const {name, props} = parse(state); return {x, y, z, state, name, props, p: placing.placement(name, props)}; });
  const cells = [], done = new Set(), d2 = (a, c) => (c.x - a[0]) ** 2 + (c.y - a[1]) ** 2 + (c.z - a[2]) ** 2;
  let me = from, step = 0;
  const note = (c, op, res) => {
    const cell = {x: c.x, y: c.y, z: c.z, op, step: ++step, status: res.status, stand: res.stand || null, need: res.need || null};
    cells.push(cell);
    if (res.status === 'ok') me = res.stand;
    return cell;
  };
  const stands = walk(w, from).map((s) => [s.x, s.y, s.z]);
  // 1. Clear, top layer down: the remove cells, and a set cell holding another block.
  for (;;) {
    const todo = [...plan.remove.map(([x, y, z]) => ({x, y, z, op: 'remove'})), ...targets.filter((t) => w.nameAt(t.x, t.y, t.z) !== t.name).map((t) => ({x: t.x, y: t.y, z: t.z, op: 'clear'}))]
      .filter((c) => !done.has(`c${key(c.x, c.y, c.z)}`) && !w.free(c.x, c.y, c.z));
    if (!todo.length) break;
    const top = Math.max(...todo.map((c) => c.y));
    const side = (c) => SIDES.some(([dx, dz]) => w.free(c.x + dx, c.y, c.z + dz));
    const c = todo.filter((q) => q.y === top).sort((a, b) => d2(me, a) + (side(a) ? 0 : 1e6) - d2(me, b) - (side(b) ? 0 : 1e6))[0];
    done.add(`c${key(c.x, c.y, c.z)}`);
    if (w.nameAt(c.x, c.y, c.z) === undefined) { note(c, c.op, {status: 'unknown'}); continue; }
    if (note(c, c.op, reachOf(w, me, seesFrom(w, c))).status === 'ok') w.set(c.x, c.y, c.z, null);
  }
  // 2. Place: the lowest open layer and BAND above it, the lowest and nearest first, against a solid neighbour.
  const matches = (t) => { const s = w.get(t.x, t.y, t.z); return s != null && placing.matches(t, parse(s)); };
  const way = (t) => t.p?.ways.find((v) => w.solid(t.x + v.against[0], t.y + v.against[1], t.z + v.against[2]));
  for (;;) {
    const open = targets.filter((t) => !done.has(`p${key(t.x, t.y, t.z)}`) && !matches(t));
    if (!open.length) break;
    const low = Math.min(...open.map((t) => t.y));
    const order = (a, b) => a.y - b.y || d2(me, a) - d2(me, b);
    const ready = open.filter((t) => t.p && w.free(t.x, t.y, t.z));
    const t = ready.filter((q) => q.y <= low + BAND && way(q)).sort(order)[0] || ready.filter((q) => q.y <= low + BAND).sort(order)[0] ||
      ready.filter(way).sort(order)[0] || open.sort(order)[0];
    done.add(`p${key(t.x, t.y, t.z)}`);
    if (w.nameAt(t.x, t.y, t.z) === undefined) { note(t, 'set', {status: 'unknown'}); continue; }
    if (!t.p) { note(t, 'set', {status: 'unsupported'}); continue; }
    if (!w.free(t.x, t.y, t.z)) { note(t, 'set', {status: 'blocked'}); continue; } // its clear failed above
    if (!way(t)) {
      // build.js supportAt: a dirt pillar from the solid block below, at most SCAFFOLD_MAX
      let b = t.y - 1;
      while (b > t.y - SCAFFOLD_MAX && w.free(t.x, b, t.z)) b--;
      note(t, 'set', w.solid(t.x, b, t.z) ? {status: 'needs-scaffold', need: {height: t.y - b}} : {status: 'unreachable'});
      w.set(t.x, t.y, t.z, t.state);
      continue;
    }
    const res = reachOf(w, me, placesFrom(t));
    note(t, 'set', res);
    if (res.status === 'ok' || res.status === 'needs-scaffold') w.set(t.x, t.y, t.z, t.state); // a tower is what the bot would put up
  }
  const summary = {};
  for (const c of cells) summary[c.status] = (summary[c.status] || 0) + 1;
  return {model: MODEL, from, summary, first: cells.find((c) => c.status !== 'ok') || null, cells, stands, limits: LIMITS};
}

module.exports = {probe, MODEL, LIMITS};
