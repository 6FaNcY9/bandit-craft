'use strict';
// world-query probe (probe.js): the reach model of a tight schematic build on hand-made worlds, no hub. Three designs
// failed on reach, not on blocks, and `check` compares blocks only (main server 2026-11-20).
const assert = require('node:assert');
const {probe} = require('../probe');
const {MAX_DROP} = require('../reach');

// A world from a rule: (x, y, z) -> state or null (air); undefined outside the known box (|x|, |z| <= 30, y 40..120).
const world = (rule) => (x, y, z) => (Math.abs(x) > 30 || Math.abs(z) > 30 || y < 40 || y > 120 ? undefined : rule(x, y, z));
const ground = (top) => (x, y) => (y <= top ? 'minecraft:stone' : null); // flat stone up to y top
const problems = (r) => r.cells.filter((c) => c.status !== 'ok');

{ // the control: flat ground, two blocks set beside the stand, one dirt block cleared: no finding
  const dirt = (x, y, z) => (x === 0 && y === 64 && z === 3 ? 'minecraft:dirt' : ground(63)(x, y, z));
  const r = probe(world(dirt), {set: [[2, 64, 0, 'minecraft:cobblestone'], [3, 64, 0, 'minecraft:cobblestone_stairs[facing=east,half=bottom]']], remove: [[0, 64, 3]]}, [0, 64, 0]);
  assert.deepStrictEqual(problems(r), [], JSON.stringify(r.cells));
  assert.strictEqual(r.first, null);
  assert.deepStrictEqual(r.cells.map((c) => c.op), ['remove', 'set', 'set'], 'clear first, then place');
  assert.match(r.model, /^v\d+$/);
  assert.ok(r.limits.length && r.limits.some((l) => /mobs/.test(l)));
}
{ // a path with a 13-deep drop: the stand is on a plateau 13 above the ground the cell stands on
  const plateau = (x, y, z) => (Math.abs(x) <= 3 && Math.abs(z) <= 3 && y <= 76 ? 'minecraft:stone' : ground(63)(x, y, z));
  const r = probe(world(plateau), {set: [[10, 64, 0, 'minecraft:cobblestone']], remove: []}, [0, 77, 0]);
  assert.ok(13 > MAX_DROP);
  assert.deepStrictEqual([r.first.status, r.first.need], ['drop', {depth: 13}]);
}
{ // a slice whose lowest layer lies 16 under the stand: a pit in the ground at y 79
  const pit = (x, y, z) => (x >= 5 && x <= 9 && Math.abs(z) <= 2 && y >= 64 ? null : ground(79)(x, y, z));
  const r = probe(world(pit), {set: [[6, 64, 0, 'minecraft:cobblestone'], [7, 64, 0, 'minecraft:cobblestone'], [6, 65, 0, 'minecraft:cobblestone']], remove: []}, [0, 80, 0]);
  assert.deepStrictEqual([r.first.y, r.first.status, r.first.need], [64, 'drop', {depth: 16}]);
}
{ // remove cells 5 to 7 from any stand: floating dirt over a chasm east of the ledge (a bot left 3 such cells, 2026-11-20)
  const chasm = (x, y, z) => (y === 64 && z === 0 && x >= 5 && x <= 7 ? 'minecraft:dirt' : x <= 0 ? ground(63)(x, y, z) : null);
  const r = probe(world(chasm), {set: [], remove: [[5, 64, 0], [6, 64, 0], [7, 64, 0]]}, [0, 64, 0]);
  assert.deepStrictEqual(r.cells.map((c) => c.status), ['unreachable', 'unreachable', 'unreachable']);
  assert.deepStrictEqual([r.first.op, r.first.x], ['remove', 5]);
}
{ // a tidy cell on top of a 40-high dirt column: only a tower of about 37 reaches it
  const column = (x, y, z) => (x === 5 && z === 0 && y >= 64 && y <= 103 ? 'minecraft:dirt' : ground(63)(x, y, z));
  const r = probe(world(column), {set: [], remove: [[5, 103, 0]]}, [0, 64, 0]);
  assert.strictEqual(r.first.status, 'needs-scaffold');
  assert.ok(r.first.need.height >= 35 && r.first.need.height <= 38, JSON.stringify(r.first));
}
{ // a set cell with nothing to click against waits for a support pillar: needs-scaffold with its height
  const r = probe(world(ground(63)), {set: [[3, 67, 0, 'minecraft:cobblestone']], remove: []}, [0, 64, 0]);
  assert.deepStrictEqual([r.first.status, r.first.need], ['needs-scaffold', {height: 4}]);
}
{ // a block right before the head, the only stand in a stone pocket: the sight ray must reach its face (probe-06a, 2026-12-04)
  const pocket = (x, y, z) => (x === 0 && z === 0 && y >= 64 && y <= 66 ? null : x === 0 && y === 65 && z === 1 ? 'minecraft:dirt' : 'minecraft:stone');
  const r = probe(world(pocket), {set: [], remove: [[0, 65, 1]]}, [0, 64, 0]);
  assert.deepStrictEqual(r.cells.map((c) => [c.status, c.stand]), [['ok', [0, 64, 0]]], JSON.stringify(r.cells));
}
assert.throws(() => probe(world(ground(63)), {set: [[1, 64, 0, 'minecraft:stone']], remove: []}, [0, 70, 0]), /no stand/, '--from must be a stand');
