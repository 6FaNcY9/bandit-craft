'use strict';
// Bots, players, mobs and plans on the world view: markers with name tags, mob cubes, plan cells by build status.
// Page only; THREE, OV.blocks and the page's COLORS must be there before makeLayers runs. Declares no top-level name.
(function () {
  const EASE = 1000, MOB_CAP = 700, NOT_A_PLAYER = /^(bot\d+|MisaBot|EM_Trader)$/;
  const OVER = {polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1}; // plan faces win against the terrain's

  function makeLayers(view, tagsEl) {
    const {scene} = view, canvas = tagsEl.parentElement.querySelector('canvas');
    const body = new THREE.BoxGeometry(0.6, 1.8, 0.6).translate(0, 0.9, 0), cube = new THREE.BoxGeometry(1, 1, 1), m4 = new THREE.Matrix4();
    const mats = new Map(), ghosts = new Map(), marks = new Map(), plans = new Map(); // colour -> material, colour -> ghost material; name -> marker; key -> [InstancedMesh]
    const mat = (c) => mats.get(c) || mats.set(c, new THREE.MeshBasicMaterial({color: c})).get(c);
    const ghostMat = (c) => ghosts.get(c) || ghosts.set(c, new THREE.MeshBasicMaterial({color: c, transparent: true, opacity: 0.45, depthTest: false, depthWrite: false})).get(c); // over everything: a bot in rock, water or under the lid still shows

    // once per drawn frame: markers ease, tags follow; frames are asked for only while a marker moves
    scene.onBeforeRender = () => {
      const now = performance.now();
      if (mobsMoving) placeMobs(now);
      let moving = mobsMoving;
      if (tipFor) { const s = view.project(tipFor.p.x, tipFor.p.y + 1, tipFor.p.z); tip.hidden = !s.visible; if (s.visible) tip.style.transform = `translate(${s.x}px, ${s.y}px) translate(-50%, -100%)`; }
      for (const m of marks.values()) {
        const k = Math.min(1, (now - m.t0) / EASE), p = m.mesh.position.lerpVectors(m.from, m.to, k);
        m.mesh.updateMatrixWorld(); // the renderer updated the scene's matrices before this hook
        moving ||= k < 1;
        const s = view.project(p.x, p.y + 2.1, p.z);
        m.tag.hidden = !s.visible;
        if (s.visible) m.tag.style.transform = `translate(${s.x}px, ${s.y}px) translate(-50%, -100%)`;
      }
      if (moving) view.draw();
    };

    function bots(state) {
      const want = new Map(), now = performance.now();
      for (const p of state.world?.players || []) if (p.name && !NOT_A_PLAYER.test(p.name) && /overworld/.test(p.dim || '')) want.set(p.name, [p.x, p.y, p.z, '#ffffff']);
      state.bots.forEach((b, i) => { if (b.online && b.pos && /overworld/.test(b.dimension || '')) want.set(b.name, [...b.pos, COLORS[i % 6]]); });
      let changed = false;
      for (const [name, m] of marks) if (!want.has(name)) { scene.remove(m.mesh); m.tag.remove(); marks.delete(name); changed = true; }
      for (const [name, [x, y, z, c]] of want) {
        let m = marks.get(name);
        if (!m) {
          const tag = tagsEl.appendChild(document.createElement('div'));
          m = {mesh: new THREE.Mesh(body, mat(c)), ghost: new THREE.Mesh(body, ghostMat(c)), tag, from: new THREE.Vector3(x, y, z), to: new THREE.Vector3(x, y, z), t0: 0};
          m.mesh.add(m.ghost);
          m.mesh.position.copy(m.to); // a hidden tab draws no frame, and the next update eases from here
          scene.add(m.mesh);
          marks.set(name, m);
        } else if (m.to.x !== x || m.to.y !== y || m.to.z !== z) { m.from.copy(m.mesh.position); m.to.set(x, y, z); m.t0 = now; }
        else if (m.mesh.material === mat(c)) continue;
        m.mesh.material = mat(c);
        m.ghost.material = ghostMat(c);
        m.tag.textContent = y < 60 ? `${name} · Höhe ${Math.floor(y)}` : name; // underground: the Höhe to pull the slider to
        changed = true;
      }
      canvas.dataset.bots = marks.size;
      if (changed) view.draw();
    }

    // ---- mobs: one InstancedMesh per class, made once; a tap shows one shared tag ----
    const mobGeo = new THREE.BoxGeometry(0.6, 0.6, 0.6).translate(0, 0.3, 0), tip = tagsEl.appendChild(document.createElement('div')), kinds = {};
    let recs = new Map(), mobsMoving = false, tipFor = null, tipT = 0; // recs: id -> {type, s, from, to, p, t0}; p is where the cube is drawn now
    tip.hidden = true;
    for (const [cls, color] of [['hostile', 0xff5a1f], ['neutral', 0xfacc15], ['passive', 0x34d399]]) {
      const mesh = new THREE.InstancedMesh(mobGeo, new THREE.MeshBasicMaterial(cls === 'passive' ? {color, transparent: true, opacity: 0.5} : {color}), MOB_CAP);
      mesh.count = 0;
      mesh.userData.onPick = (i) => {
        tipFor = kinds[cls].slots[i];
        tip.textContent = `${tipFor.type} · Höhe ${Math.floor(tipFor.to.y)}`;
        tip.hidden = false;
        clearTimeout(tipT);
        tipT = setTimeout(() => { tip.hidden = true; tipFor = null; }, 3000);
        view.draw();
      };
      scene.add(mesh);
      view.pickables.push(mesh);
      kinds[cls] = {mesh, slots: []};
    }
    function placeMobs(now) { // the instance matrices follow the eased positions
      mobsMoving = false;
      for (const {mesh, slots} of Object.values(kinds)) {
        slots.forEach((m, i) => {
          const k = view.viewR > 5 ? Math.min(1, (now - m.t0) / EASE) : 1; // shortcut: no easing on phones, it would keep the renderer busy half the time; ease there if frames stay cheap
          m.p.lerpVectors(m.from, m.to, k);
          mesh.setMatrixAt(i, m4.makeScale(m.s, m.s, m.s).setPosition(m.p));
          mobsMoving ||= k < 1;
        });
        mesh.count = slots.length;
        mesh.instanceMatrix.needsUpdate = true;
        mesh.boundingSphere = null; // the sphere of the last positions would cull and miss the new ones
      }
    }
    function mobs(list) { // the answer's mobs, already filtered; [] clears; a class that is not known or a full mesh drops the mob
      const now = performance.now(), keep = new Map(), had = recs.size;
      for (const k of Object.values(kinds)) k.slots = [];
      for (const o of list) {
        const kind = kinds[o.class];
        if (!kind || kind.slots.length >= MOB_CAP) continue;
        let m = recs.get(o.id);
        if (m) { m.from.copy(m.p); m.to.set(o.x, o.y, o.z); m.t0 = now; }
        else m = {from: new THREE.Vector3(o.x, o.y, o.z), to: new THREE.Vector3(o.x, o.y, o.z), p: new THREE.Vector3(o.x, o.y, o.z), t0: now};
        m.type = o.type;
        m.s = o.class === 'neutral' && !o.danger ? 0.7 : 1; // danger and plain neutrals share a mesh; the plain ones are smaller
        keep.set(o.id, m);
        kind.slots.push(m);
      }
      recs = keep;
      canvas.dataset.mobs = recs.size;
      placeMobs(now);
      if (had || recs.size) view.draw(); // [] after [] (a plugin that stays away) is no frame
    }

    function group({name, s, xyz}) {
      // s: 0 missing (a ghost in the block's colour), 1 built, 2 wrong (red, a bit bigger), 3 unknown (a grey ghost)
      const color = s === 2 ? 0xef4444 : s === 3 ? 0x9aa1aa : OV.blocks.rgb(name).reduce((a, v) => (a << 8) | v, 0), k = s === 2 ? 1.02 : 1;
      const mesh = new THREE.InstancedMesh(cube, new THREE.MeshBasicMaterial({...OVER, color, transparent: s !== 1, opacity: [0.35, 1, 0.6, 0.35][s], depthWrite: s === 1 || s === 2}), xyz.length / 3);
      for (let i = 0; i < xyz.length; i += 3) mesh.setMatrixAt(i / 3, m4.makeScale(k, k, k).setPosition(xyz[i] + 0.5, xyz[i + 1] + 0.5, xyz[i + 2] + 0.5));
      scene.add(mesh);
      return mesh;
    }
    function plan(msg) {
      for (const m of plans.get(msg.key) || []) { scene.remove(m); m.material.dispose(); m.dispose(); }
      plans.delete(msg.key);
      if (msg.groups) plans.set(msg.key, msg.groups.map(group));
      canvas.dataset.plans = plans.size;
      view.draw();
    }

    return {bots, plan, mobs};
  }

  (self.OV = self.OV || {}).makeLayers = makeLayers;
})();
