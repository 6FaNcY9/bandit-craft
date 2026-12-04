'use strict';
// The page shell: one inline script (CSP), the bottom bar and sheets, the 2D map gone, the Plan tab kept.
const assert = require('node:assert'), fs = require('node:fs'), path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
assert.strictEqual((html.match(/<script>/g) || []).length, 1, 'one inline script: the CSP hashes the first only');
for (const m of html.matchAll(/<script[^>]+src="([^"]+)"/g)) assert.match(m[1], /^\/(oneview|vendor)\/[\w.-]+\.js$/);
for (const gone of ['drawMap', 'planThree', '/api/tile/', 'data-page="map"', 'id="tabs"', 'architect/chat']) assert.ok(!html.includes(gone), gone);
assert.ok(html.includes('/api/schematic/blocks') && html.includes('Datei ansehen'), 'the Plan tab lives on as „Datei ansehen“');
for (const need of ['id="view"', 'id="bar"', 'data-sheet="bots"', 'data-sheet="plan"', 'data-sheet="menu"', 'id="chatBtn"', 'id="sheet"', 'id="stopAll"', 'id="me"', '/api/architect/status']) assert.ok(html.includes(need), need);
assert.match(html, /<button[^>]*id="chatBtn"[^>]*hidden/);
for (const page of ['home', 'orders', 'chests', 'project', 'plan', 'server']) assert.ok(html.includes(`data-page="${page}"`), page);
// a page opened in a hidden tab pauses the worker before the view's first message makes it fetch
const start = html.slice(html.indexOf('function startWorld'), html.indexOf("window.addEventListener('load', startWorld)"));
assert.match(start, /new Worker\([^)]*\);\n\s*const pause = [^\n]*\n\s*pause\(\);/, 'pause is the first message to the worker');
// the world's files run after the inline script, which uses them only from the load event
assert.deepStrictEqual([...html.slice(html.indexOf('</script>')).matchAll(/<script src="([^"]+)"><\/script>/g)].map((m) => m[1]), ['/oneview/blocks.js', '/oneview/planview.js', '/oneview/view.js', '/oneview/layers.js']);
// a throw in the 3D layer never stops the old dashboard: toWorld() runs last, caught
const onWs = html.slice(html.indexOf('ws.onmessage'), html.indexOf('ws.onclose'));
assert.match(onWs, /renderBots\(\);[\s\S]*loadEvents\(\);\n\s*try \{ toWorld\(\); \} catch/, 'toWorld() after the old renders, in try');
assert.strictEqual(onWs.match(/toWorld\(\)/g).length, 1);
// a world that cannot start says so instead of „Welt lädt …“ forever
assert.match(start, /then\(\(\) => \{ try \{\n[\s\S]*\} catch \(e\) \{ worldFail\(e\); \} \},/); assert.match(start, /worker\.onerror = worldFail;/); assert.ok(html.includes('Welt geht hier nicht. Seite neu laden.'));
// the name field and „Wer?“ live under Auftrag now
for (const gone of ['Trag oben', 'Erst oben']) assert.ok(!html.includes(gone), gone);
assert.match(html, /top: 50vh; top: 50dvh;/); assert.match(html, /bottom: 50vh; bottom: 50dvh;/);
// Safari before 15.5 has no worker-src fallback to script-src: without it the worker falls to default-src 'none'
assert.ok(fs.readFileSync(path.join(__dirname, '../server.js'), 'utf8').includes("connect-src 'self'; worker-src 'self';"), 'worker-src in the page CSP');
// underground: the camera follows the cut's ack, a covered bot gets an automatic cut, ghosts and heights, the loose chip
assert.ok(html.match(/<div id="world">.*<\/div>\n/)[0].includes('<button class="b" id="looseChip" hidden></button>'), 'the loose chip sits in the world, a 44 px button');
assert.match(html, /chip = \$\('looseChip'\)[^\n]*\n\s*chip\.textContent = `🟥 \$\{n\} lose Erde`;\n\s*chip\.hidden = !n;/, 'N via textContent, hidden at 0');
assert.match(html, /store\.get\('looseOn', true\)/); assert.match(html, /worker\.postMessage\(\{t: 'loose', on: looseOn\}\)/);
assert.match(html, /else if \(m\.t === 'cut'\) view\.level\(m\.y\); else if \(m\.t === 'probe'\) onProbe\(m\);/, 'the camera moves on the worker\'s ack');
assert.match(html.slice(html.indexOf('r.root.onclick'), html.indexOf('rows.set(b.name, r)')), /view\.flyTo\(x, Math\.max\(y \+ 2, 70\), z\);[^\n]*\n\s*probing = \{x, y, z\};\n\s*worker\.postMessage\(\{t: 'probe', x, y, z\}\);/, 'a bot-row tap flies above ground and probes');
assert.match(html.slice(html.indexOf('function onPlan'), html.indexOf('function worldMsg')), /if \(!b\) return; probing = null; if \(cutAuto\) setCut\(319\); view\.flyTo\(/, 'a plan-chip tap voids the probe and removes an automatic cut');
{ // ruling U2: the worker cannot cancel a probe, so only the answer to the last tap counts; a slider move voids it
  const body = html.slice(html.indexOf('// the cut slider'), html.indexOf('// the camera looks almost straight down'));
  const els = {}, sent = [], levels = [], $ = (id) => (els[id] ||= {hidden: true, value: '319', textContent: '', classList: {toggle() {}}});
  const page = new Function('$', 'worker', 'view', 'setTimeout', 'clearTimeout', `${body}; return {onProbe, tap: (p) => { probing = p; }, auto: () => cutAuto};`)($, {postMessage: (m) => sent.push(m)}, {level: (y) => levels.push(y)}, () => 0, () => {});
  const A = {x: -449.5, y: 40, z: 101.5}, B = {x: -270.5, y: 64, z: -20.5}, answer = (p, roof) => page.onProbe({t: 'probe', ...p, roof});
  page.tap(A); page.tap(B); answer(A, 9); answer(B, 0);
  assert.deepStrictEqual(sent, [], 'a late answer for the first tap sets no cut after the second tap');
  page.tap(A); answer(A, 3); answer(A, 3);
  assert.deepStrictEqual(sent, [{t: 'cut', y: 41}], 'covered: a cut at head height, once');
  assert.ok(page.auto() && !els.cutY.hidden && !els.cutLbl.hidden && els.cutLbl.textContent === 'Höhe 41' && +els.cutY.value === 41, 'slider and label show the automatic cut');
  page.tap(B); answer(B, 2);
  assert.deepStrictEqual(sent.at(-1), {t: 'cut', y: 319}, 'not covered: the automatic cut goes'); assert.ok(!page.auto()); assert.deepStrictEqual(levels, [319], 'removing a cut raises the camera at once');
  page.tap(A); answer(A, 4); els.cutY.value = '26'; els.cutY.oninput();
  assert.ok(sent.length === 3 && !page.auto(), 'a slider move makes the automatic cut a cut by hand');
  page.tap(B); answer(B, 0);
  assert.strictEqual(sent.length, 3, 'a cut by hand stays');
  page.tap(A); els.cutY.oninput(); answer(A, 5);
  assert.strictEqual(sent.length, 3, 'a slider move voids the waiting probe');
}
const viewJs = fs.readFileSync(path.join(__dirname, '../public/oneview/view.js'), 'utf8');
assert.match(viewJs, /let base = cam\.y = Math\.max\(cam\.y, 70\)/, 'a saved camera starts above ground: the cut is not kept');
assert.match(viewJs, /function level\(y\) \{ lvl = y; cam\.y = y >= 319 \? base : Math\.min\(base, y \+ 1\);/, 'the target goes underground only with a cut');
assert.match(viewJs, /function flyTo\(x, y, z, r = 30\) \{ base = y; [^\n]*level\(lvl\); \}/);
assert.match(viewJs, /canvas\.dataset\.loose = s\.loose; canvas\.dataset\.cut = lvl;/); assert.match(viewJs, /return \{flyTo, level,/);
const layersJs = fs.readFileSync(path.join(__dirname, '../public/oneview/layers.js'), 'utf8');
assert.match(layersJs, /color: c, transparent: true, opacity: 0\.45, depthTest: false, depthWrite: false/, 'each marker has a ghost that shows through rock');
assert.match(layersJs, /m\.tag\.textContent = y < 60 \? `\$\{name\} · Höhe \$\{Math\.floor\(y\)\}` : name;/, 'an underground tag says the Höhe');
assert.match(html, /main \{[^}]*grid-template-columns: minmax\(0, 1fr\)/, 'a long row never makes the cards wider than a phone');
assert.match(html, /\/\(\\S\+\)\\\.litematic\/\.exec\(\(lead \|\| crew\[0\]\)\?\.job\.label/, 'the project title comes from the builder label "schematic <file>.litematic …"');
// the danger map: mobs as markers, a chip that cycles all / without animals / off, a poll that only runs when it can be seen
assert.ok(html.match(/<div id="world">.*<\/div>\n/)[0].includes('<button class="b" id="looseChip" hidden></button><button class="b" id="mobChip"></button>'), 'the mob chip sits right after the loose chip');
assert.match(html, /#mobChip \{ position: absolute;/);
assert.match(html, /store\.get\('mobsOn', 2\)/);
assert.match(html, /\/api\/world\/mobs\?[^\n]*brief=1/);
assert.match(html, /document\.hidden \|\| !mobsOn/, 'no polling in a hidden tab or with the chip off');
assert.match(html, /layers\.mobs\(\[\]\)/, 'a failed or uncovered answer clears the markers');
assert.match(layersJs, /return \{bots, plan, mobs\};/);
assert.strictEqual((layersJs.match(/new THREE\.InstancedMesh\(mobGeo/g) || []).length, 1, 'three meshes from one loop, made once');
assert.match(viewJs, /return \{flyTo, level, [^\n]*viewR, center, pickables\}/);
assert.match(viewJs, /top\.distance <= hit\.distance\)\) top\.object\.userData\.onPick\(top\.instanceId\)/, 'a mob wins a tap only when no terrain is in front of it');
{ // layers.mobs against the real three (it loads in node; no WebGL needed): meshes, scale, easing, picking, clearing
  const warn = console.warn; console.warn = () => {}; const THREE = require('../public/vendor/three.min.js'); console.warn = warn;
  let t = 0, draws = 0, shot = null;
  const tag = () => ({hidden: false, style: {}, textContent: '', remove() {}}), canvas = {dataset: {}}, tags = [];
  const tagsEl = {parentElement: {querySelector: () => canvas}, appendChild: (e) => { tags.push(e); return e; }};
  const make = (viewR) => {
    const view = {scene: new THREE.Scene(), viewR, pickables: [], draw: () => { draws++; }, project: () => ({x: 1, y: 2, visible: true})};
    return {view, layers: new Function('THREE', 'self', 'performance', 'document', 'setTimeout', 'clearTimeout', `${fs.readFileSync(path.join(__dirname, '../public/oneview/layers.js'), 'utf8')}; return self.OV.makeLayers;`)(THREE, {}, {now: () => t}, {createElement: tag}, (f) => { shot = f; return 1; }, () => {})(view, tagsEl)};
  };
  const mob = (id, class_, over = {}) => ({id, type: class_ === 'neutral' ? 'wolf' : 'zombie', class: class_, danger: false, x: id * 10, y: 64, z: 20, ...over});
  const m4 = new THREE.Matrix4(), place = (mesh, i) => { mesh.getMatrixAt(i, m4); return {p: new THREE.Vector3().setFromMatrixPosition(m4), s: +new THREE.Vector3().setFromMatrixScale(m4).x.toFixed(2)}; };
  const scale = (mesh, i) => place(mesh, i).s, at = (mesh, i) => place(mesh, i).p;
  let {view, layers} = make(9);
  const [hostile, neutral, passive] = view.pickables;
  assert.strictEqual(view.pickables.length, 3);
  assert.ok(passive.material.transparent && passive.material.opacity === 0.5 && !hostile.material.transparent);
  layers.mobs([mob(1, 'hostile'), mob(2, 'neutral', {danger: true, type: 'spider'}), mob(3, 'neutral'), mob(4, 'passive')]);
  assert.deepStrictEqual([hostile.count, neutral.count, passive.count], [1, 2, 1]); assert.strictEqual(+canvas.dataset.mobs, 4);
  assert.deepStrictEqual([scale(neutral, 0), scale(neutral, 1), scale(hostile, 0)], [1, 0.7, 1], 'plain neutrals are smaller than the dangerous ones');
  { // a tap that hits a cube shows the tag with the type and the Höhe, and it goes after 3 s
    const ray = new THREE.Raycaster(new THREE.Vector3(10, 80, 20), new THREE.Vector3(0, -1, 0)), hit = ray.intersectObjects(view.pickables, false)[0];
    hit.object.userData.onPick(hit.instanceId);
    assert.ok(hit.object === hostile && tags[0].textContent === 'zombie · Höhe 64' && !tags[0].hidden);
    shot();
    assert.ok(tags[0].hidden, 'the tag is timed');
  }
  layers.mobs([mob(1, 'hostile', {x: 12})]); // moves: eased over a second on a desktop
  t = 500; draws = 0; view.scene.onBeforeRender();
  assert.ok(at(hostile, 0).x > 10.5 && at(hostile, 0).x < 11.5 && draws === 1, 'half way, and another frame is asked for');
  t = 1500; draws = 0; view.scene.onBeforeRender();
  assert.ok(at(hostile, 0).x === 12 && draws === 0, 'arrived: no more frames');
  assert.ok(new THREE.Raycaster(new THREE.Vector3(12, 80, 20), new THREE.Vector3(0, -1, 0)).intersectObjects(view.pickables, false).length, 'a tap finds a cube where it moved to');
  assert.deepStrictEqual([neutral.count, passive.count], [0, 0], 'a mob gone from the answer is gone');
  draws = 0; layers.mobs([]); layers.mobs([]);
  assert.ok(hostile.count === 0 && +canvas.dataset.mobs === 0 && draws === 1, 'empty clears, and empty after empty draws nothing');
  layers.mobs(Array.from({length: 701}, (_, i) => mob(i, 'hostile')));
  assert.strictEqual(hostile.count, 700, 'a full mesh drops the rest');
  ({view, layers} = make(5)); layers.mobs([mob(1, 'hostile')]); layers.mobs([mob(1, 'hostile', {x: 40})]);
  assert.ok(at(view.pickables[0], 0).x === 40, 'phones snap');
}
{ // the page's poll and chip: what is asked, what shows, when nothing runs
  const body = html.slice(html.indexOf('// the danger map'), html.indexOf('// ---- chests ----')), chip = {classList: {on: false, toggle(_, on) { this.on = on; }}}, urls = [], calls = [], saved = {};
  let answer, doc = {hidden: false}, wait;
  const signals = [], fetch = (u, o) => { urls.push(u); signals.push(o?.signal); return wait ? wait.then(() => answer()) : Promise.resolve(answer()); };
  const view = {viewR: 9, center: () => ({x: 100.5, z: -20})}, layers = {mobs: (l) => calls.push(l.length)};
  const page = new Function('$', 'store', 'document', 'fetch', 'setInterval', 'view', 'layers', `${body}; return {poll: pollMobs, click: $('mobChip').onclick};`)(() => chip, {get: (k, d) => d, set: (k, v) => { saved[k] = v; }}, doc, fetch, () => {}, view, layers);
  const ok = (mobs, covered = {sampled: 4, total: 4}) => () => ({ok: true, json: async () => ({mobs, covered})}), H = {class: 'hostile'}, P = {class: 'passive'};
  assert.ok(chip.textContent === '👾 ?' && chip.classList.on, 'before the first answer: count unknown, chip on');
  (async () => {
    answer = ok([H, H, P]);
    await page.poll();
    assert.strictEqual(urls.length, 1); assert.ok(urls[0].includes('x1=-44&y1=-64&z1=-164&x2=244&y2=319&z2=124') && urls[0].endsWith('&brief=1') && !urls[0].includes('class='), 'the box is the view, all heights, all classes');
    assert.deepStrictEqual(calls, [3]); assert.strictEqual(chip.textContent, '👾 2', 'hostiles counted');
    assert.ok(signals[0] instanceof AbortSignal && /AbortSignal\.timeout\(3000\)/.test(body), 'a stalled request times out into the clearing path');
    answer = ok([H], {sampled: 3, total: 4}); await page.poll(); assert.strictEqual(chip.textContent, '👾 1?', 'a sample that missed chunks says so');
    answer = ok([H], {sampled: 0, total: 4}); await page.poll(); assert.ok(calls.at(-1) === 0 && chip.textContent === '👾 ?', 'nothing sampled: cleared, unknown');
    answer = ok([H]); await page.poll(); answer = () => ({ok: false}); await page.poll();
    assert.ok(calls.at(-1) === 0 && chip.textContent === '👾 ?', 'a 502 clears too');
    answer = () => { throw new Error('offline'); }; await page.poll(); assert.ok(calls.at(-1) === 0, 'a failed fetch clears too');
    answer = ok([H]); urls.length = 0; page.click(); assert.ok(saved.mobsOn === 1 && chip.textContent === '👾 ? · ohne Tiere', 'second state: without animals'); await page.poll();
    assert.ok(urls[0].includes('&class=hostile,neutral&brief=1'), 'and the box says so');
    await new Promise((r) => setImmediate(r)); assert.strictEqual(chip.textContent, '👾 1 · ohne Tiere', 'the answer lands with its count');
    calls.length = 0; urls.length = 0; page.click(); assert.ok(saved.mobsOn === 0 && chip.textContent === '👾 aus' && !chip.classList.on && calls.join() === '0', 'off clears at once');
    await page.poll(); assert.strictEqual(urls.length, 0, 'off: no request');
    page.click(); assert.ok(saved.mobsOn === 2 && chip.textContent === '👾 ?', 'back to all, the old count is not shown'); await new Promise((r) => setImmediate(r));
    urls.length = 0; doc.hidden = true; await page.poll(); assert.strictEqual(urls.length, 0, 'hidden tab: no request'); doc.hidden = false;
    let go; wait = new Promise((r) => { go = r; }); calls.length = 0;
    const a1 = page.poll(), a2 = page.poll(); assert.strictEqual(urls.length, 1, 'one request at a time');
    page.click(); go(); await a1; await a2; assert.deepStrictEqual(calls, [], 'an answer for the old state is dropped');
  })().catch((e) => { console.error(e); process.exit(1); });
}
