'use strict';

const YAW = {north: 0, west: Math.PI / 2, south: Math.PI, east: 3 * Math.PI / 2};
const DIRS = {north: [0, 0, -1], south: [0, 0, 1], west: [-1, 0, 0], east: [1, 0, 0], up: [0, 1, 0], down: [0, -1, 0]};
const OPP = {north: 'south', south: 'north', west: 'east', east: 'west', up: 'down', down: 'up'};
const FACES = [[0, -1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0]];
const PLAYER = new Set(['furnace', 'smoker', 'blast_furnace', 'chest', 'trapped_chest', 'ender_chest',
  'carved_pumpkin', 'jack_o_lantern', 'loom', 'stonecutter', 'lectern', 'beehive', 'bee_nest',
  'chiseled_bookshelf', 'end_portal_frame']);
const UNSUPPORTED = new Set(['redstone_wire', 'repeater', 'comparator', 'piston', 'sticky_piston',
  'observer', 'dispenser', 'dropper', 'hopper', 'crafter', 'sea_pickle', 'vine', 'scaffolding']);
const strip = (name) => name.replace(/^minecraft:/, '');
const neg = (v) => v.map((n) => n ? -n : 0);

function itemOf(name) {
  const item = strip(name).replace(/_wall_(torch|sign|hanging_sign|banner|head|skull)$/, '_$1').replace(/^wall_torch$/, 'torch');
  return item === 'redstone_wire' ? 'redstone' : item === 'tripwire' ? 'string' : item;
}

function skip(name, props = {}) {
  return props.half === 'upper' || /_bed$/.test(strip(name)) && props.part === 'head';
}

function way(against, look = null, height = null) {
  const face = neg(against);
  let cursor = null;
  if (height != null) {
    cursor = [0.5, height, 0.5];
    for (const i of [0, 2]) if (face[i]) cursor[i] = face[i] > 0 ? 1 : 0;
  }
  return {against: [...against], face, cursor, look};
}

function halfWays(half, look = null) {
  const top = half === 'top';
  return FACES.filter(([, y]) => y !== (top ? -1 : 1)).map((v) => way(v, look, v[1] ? null : top ? 0.75 : 0.25));
}

function placement(name, props = {}) {
  name = strip(name);
  if (skip(name, props) || ['rotation', 'face', 'attachment', 'candles', 'pickles'].some((p) => Object.hasOwn(props, p)) ||
    UNSUPPORTED.has(name) || /rail|sign|banner|shulker_box|candle|(?:^|_)anvil$/.test(name)) return null;
  const result = (check, ways) => ({item: itemOf(name), check, ways});
  const f = props.facing, horizontal = Object.hasOwn(YAW, f);
  if (Object.hasOwn(props, 'axis')) {
    const i = {x: 0, y: 1, z: 2}[props.axis];
    return i == null ? null : result(['axis'], FACES.filter((v) => v[i]).map((v) => way(v)));
  }
  if (/_slab$/.test(name)) {
    if (!['bottom', 'top', 'double'].includes(props.type)) return null;
    const out = result(['type'], halfWays(props.type));
    if (props.type === 'double') out.again = {against: [0, 0, 0], face: [0, 1, 0], cursor: null, look: null};
    return out;
  }
  if (/_stairs$/.test(name)) return horizontal && ['bottom', 'top'].includes(props.half) ?
    result(['facing', 'half'], halfWays(props.half, f)) : null;
  if (/_door$/.test(name)) {
    if (!horizontal || props.half !== 'lower') return null;
    const w = way(FACES[0], f);
    const left = {north: 0.25, south: 0.75, east: 0.25, west: 0.75}[f];
    const h = props.hinge === 'right' ? 1 - left : left;
    // Neighbours can override this hinge; only facing and half are checked.
    w.cursor = f === 'north' || f === 'south' ? [h, 1, 0.5] : [0.5, 1, h];
    return result(['facing', 'half'], [w]);
  }
  if (/_trapdoor$/.test(name)) {
    if (!horizontal || !['bottom', 'top'].includes(props.half)) return null;
    const top = props.half === 'top', behind = neg(DIRS[f]);
    return result(['facing', 'half'], FACES.filter((v) => v[1] === (top ? 1 : -1) ||
      v.every((n, i) => n === behind[i])).map((v) => way(v, v[1] ? OPP[f] : null, v[1] ? null : top ? 0.75 : 0.25)));
  }
  if (PLAYER.has(name) || /_glazed_terracotta$/.test(name) || name === 'barrel') return (horizontal ||
    name === 'barrel' && Object.hasOwn(DIRS, f)) ? result(['facing'], FACES.map((v) => way(v, OPP[f]))) : null;
  if (/_fence_gate$/.test(name) || name === 'campfire' || name === 'soul_campfire' || /_bed$/.test(name)) return horizontal ?
    result(['facing'], (/_bed$/.test(name) ? FACES.slice(0, 1) : FACES).map((v) => way(v, f))) : null;
  if (['wall_torch', 'soul_wall_torch', 'redstone_wall_torch', 'ladder'].includes(name)) return horizontal ?
    result(['facing'], [way(neg(DIRS[f]))]) : null;
  if (name === 'lantern' || name === 'soul_lantern') return result(['hanging'], [way(FACES[props.hanging === 'true' ? 5 : 0])]);
  if (['torch', 'soul_torch', 'redstone_torch', 'flower_pot'].includes(name) || /_(carpet|pressure_plate)$/.test(name)) return result([], [way(FACES[0])]);
  if (['facing', 'hinge', 'part', 'type', 'half'].some((p) => Object.hasOwn(props, p))) return null;
  return result([], FACES.map((v) => way(v)));
}

function matches(want, have) {
  const p = placement(want.name, want.props);
  return p !== null && strip(want.name) === strip(have.name) &&
    p.check.every((key) => String(want.props?.[key]) === String(have.props?.[key]));
}

module.exports = {placement, skip, matches, itemOf, YAW, DIRS};
