'use strict';
// Server mobs for the danger map. The plugin (MobFeed) samples every entity-ticking chunk; this cuts that sample to a
// box and says how old it is and which chunks of the box it did not cover. Pure: fetchSample() supplies the plugin's
// JSON (null: unreachable), so the worker thread owns the HTTP and the tests need no server.
const {parseBox, BadQuery, TooBig} = require('./worldquery');

const TTL_MS = 3000, CACHE_MS = 1000, MAX = 2000, XZ_MAX = 512; // older than TTL_MS says nothing about now
const CLASSES = ['hostile', 'neutral', 'passive'];
class Unreachable extends Error { constructor() { super('plugin unreachable'); } }

function makeMobs({fetchSample, now = Date.now}) {
  let cur = null, loading = null; // cur: {s, at}, the last sample and when the hub asked for it (so its age never reads too young)

  // One plugin fetch at a time, shared by concurrent callers; a failed one is not kept.
  function load() {
    if (cur && now() - cur.at < CACHE_MS) return cur;
    return loading ??= (async () => {
      const at = now();
      try {
        const s = await fetchSample();
        if (!s) throw new Unreachable();
        return (cur = {s, at});
      } finally { loading = null; }
    })();
  }

  return {
    async query(q) {
      const b = parseBox(q);
      for (const [a, n] of [['x', b.x2 - b.x1 + 1], ['z', b.z2 - b.z1 + 1]]) if (n > XZ_MAX) throw new TooBig(`${a}: ${n} > ${XZ_MAX}`);
      const want = q.class === undefined ? CLASSES : String(q.class).split(',');
      if (!want.every((c) => CLASSES.includes(c))) throw new BadQuery('bad class');
      const {s, at} = await load();
      const age = Number.isFinite(s.age_ms) ? s.age_ms + (now() - at) : null;
      const stale = age === null || age > TTL_MS; // stale or no pass finished yet: no mobs, nothing covered

      const have = new Set(), all = [], mobs = [];
      if (!stale) for (let i = 0; i + 1 < s.chunks.length; i += 2) have.add(s.chunks[i] + ',' + s.chunks[i + 1]);
      for (let cx = b.x1 >> 4; cx <= b.x2 >> 4; cx++) for (let cz = b.z1 >> 4; cz <= b.z2 >> 4; cz++) all.push([cx, cz]);
      const missing = all.filter(([cx, cz]) => !have.has(cx + ',' + cz));
      if (!stale) for (const [id, type, cls, danger, x, y, z] of s.mobs) {
        if (mobs.length >= MAX) break;
        if (want.includes(cls) && x >= b.x1 && x < b.x2 + 1 && y >= b.y1 && y < b.y2 + 1 && z >= b.z1 && z < b.z2 + 1) mobs.push({id, type, class: cls, danger: !!danger, x, y, z});
      }
      const covered = {sampled: all.length - missing.length, total: all.length};
      if (q.brief !== '1') covered.chunks_missing = missing;
      return {mobs, age_ms: age, source: 'server', covered, dropped: s.dropped};
    },
  };
}

module.exports = {makeMobs, Unreachable, TTL_MS, CACHE_MS, MAX, XZ_MAX};
