'use strict';
// /api/world/mobs: the plugin's mob sample cut to a box, with its age and which chunks of the box it covered;
// then through the worker's request handler (fake fetch).
const assert = require('node:assert');
const zlib = require('node:zlib');
const {makeMobs} = require('../worldmobs');
const {makeModel} = require('../worldmodel-worker');
const {BadQuery, TooBig} = require('../worldquery');

const sample = (age_ms = 200) => ({age_ms, dropped: 0, chunks: [0, 0, 1, 0],
  mobs: [[7, 'zombie', 'hostile', 0, 3.5, 64, 4], [8, 'enderman', 'neutral', 1, 20, 30.2, 2], [9, 'cow', 'passive', 0, 5, 64, 5], [10, 'creeper', 'hostile', 0, 100, 64, 100]]});
const box = {x1: '0', y1: '-64', z1: '0', x2: '31', y2: '319', z2: '15'};

(async () => {
  let t = 1000, calls = 0, next = sample();
  const m = makeMobs({fetchSample: async () => { calls++; return next; }, now: () => t});

  let r = await m.query(box);                                  // fully covered
  assert.deepStrictEqual(r.mobs.map((x) => x.id), [7, 8, 9]);
  assert.deepStrictEqual(r.mobs[1], {id: 8, type: 'enderman', class: 'neutral', danger: true, x: 20, y: 30.2, z: 2});
  assert.deepStrictEqual([r.age_ms, r.source, r.covered, r.dropped], [200, 'server', {sampled: 2, total: 2, chunks_missing: []}, 0]);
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
  t += 1100; next = {...sample(), dropped: 7};
  assert.strictEqual((await m.query(box)).dropped, 7);           // the plugin's own cut is passed through: > 0 = incomplete

  // the box is whole blocks: a mob in the last block column, on either side of 0, and a single-cell box
  const edge = makeMobs({now: () => t, fetchSample: async () => ({age_ms: 0, dropped: 0, chunks: [1, 0, -1, -1, 2, 0],
    mobs: [[1, 'zombie', 'hostile', 0, 31.5, 64.5, 15.5], [2, 'zombie', 'hostile', 0, -0.5, 10.9, -0.5], [3, 'zombie', 'hostile', 0, 32, 64, 0], [4, 'zombie', 'hostile', 0, -271.5, 64, 1]]})});
  const ids = async (q) => (await edge.query(q)).mobs.map((x) => x.id);
  assert.deepStrictEqual(await ids({x1: '31', y1: '64', z1: '15', x2: '31', y2: '64', z2: '15'}), [1]);   // single cell
  assert.deepStrictEqual(await ids({x1: '0', y1: '0', z1: '0', x2: '31', y2: '100', z2: '15'}), [1]);     // 32.0 belongs to the next box
  assert.deepStrictEqual(await ids({x1: '32', y1: '0', z1: '0', x2: '63', y2: '100', z2: '15'}), [3]);
  assert.deepStrictEqual(await ids({x1: '-16', y1: '10', z1: '-16', x2: '-1', y2: '10', z2: '-1'}), [2]); // block -1 is [-1, 0)
  assert.deepStrictEqual(await ids({x1: '-16', y1: '10', z1: '-16', x2: '-2', y2: '10', z2: '-2'}), []);
  assert.deepStrictEqual(await ids({x1: '-272', y1: '64', z1: '0', x2: '-272', y2: '64', z2: '1'}), [4]); // -271.5 is in block -272

  // concurrent callers share one plugin fetch; a failed fetch is not kept
  t += 1100; calls = 0; next = sample();
  await Promise.all([m.query(box), m.query(box), m.query(box)]);
  assert.strictEqual(calls, 1);
  t += 1100; next = null; await assert.rejects(m.query(box), /unreachable/);
  next = sample(); assert.strictEqual((await m.query(box)).mobs.length, 3);

  // through the worker: 200 JSON, brief = gzip, plugin failure = 502 (mobs never reads the store)
  const asked = [];
  const model = (reply) => makeModel({store: {}, url: 'http://p', token: 't', area: {cx1: 0, cz1: 0, cx2: 1, cz2: 1},
    fetch: async (u, o) => { asked.push([u, o.headers.authorization]); return reply(); }});
  const ok = model(async () => ({ok: true, status: 200, arrayBuffer: async () => Buffer.from(JSON.stringify(sample(0)))}));
  let h = await ok.handle('mobs', box);
  assert.deepStrictEqual([h.status, h.type, h.gzip, JSON.parse(h.body).mobs.length, asked], [200, 'application/json', undefined, 3, [['http://p/world/mobs', 'Bearer t']]]);
  h = await ok.handle('mobs', {...box, brief: '1'});
  assert.strictEqual(h.gzip, true);
  assert.deepStrictEqual(Object.keys(JSON.parse(zlib.gunzipSync(h.body)).covered), ['sampled', 'total']);
  h = await model(async () => { throw new Error('down'); }).handle('mobs', box);
  assert.deepStrictEqual([h.status, JSON.parse(h.body).error], [502, 'plugin unreachable']);
  assert.strictEqual((await model(async () => ({ok: false, status: 404, arrayBuffer: async () => Buffer.from('{}')})).handle('mobs', box)).status, 502);
  assert.strictEqual((await ok.handle('mobs', {...box, class: 'evil'})).status, 400);
  assert.strictEqual((await ok.handle('mobs', {...box, x2: '600'})).status, 413);
  console.log('world-mobs ok');
})();
