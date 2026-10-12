'use strict';
const nbt = require('prismarine-nbt');
const mcData = require('minecraft-data');

const AIR = new Set(['air', 'cave_air', 'void_air', 'structure_void']);
const SKIP = new Set([...AIR, 'water', 'lava', 'fire', 'soul_fire', 'bubble_column', 'piston_head', 'moving_piston', 'frosted_ice', 'light']);
const AXES = ['x', 'y', 'z'];

async function parseLitematic(buffer) {
  const root = nbt.simplify((await nbt.parse(buffer)).parsed);
  if (!root.Regions || typeof root.Regions !== 'object' || Array.isArray(root.Regions)) throw new Error('litematic: missing Regions');
  const blocks = [];
  const min = {x: Infinity, y: Infinity, z: Infinity};
  const max = {x: -Infinity, y: -Infinity, z: -Infinity};
  for (const [region, r] of Object.entries(root.Regions)) {
    const palette = r?.BlockStatePalette;
    if (!Array.isArray(palette) || !palette.length || palette.some((p) => !p || typeof p.Name !== 'string' || !p.Name.length ||
      (p.Properties != null && (typeof p.Properties !== 'object' || Array.isArray(p.Properties) || Object.values(p.Properties).some((v) => typeof v !== 'string'))))) throw new Error(`region ${region}: bad palette`);
    const size = {}, origin = {};
    for (const ax of AXES) {
      if (!Number.isInteger(r.Size?.[ax]) || !r.Size[ax] || !Number.isInteger(r.Position?.[ax])) throw new Error(`region ${region}: invalid Size or Position`);
      size[ax] = Math.abs(r.Size[ax]);
      origin[ax] = r.Position[ax] + (r.Size[ax] < 0 ? r.Size[ax] + 1 : 0);
    }
    const bits = Math.max(2, Math.ceil(Math.log2(palette.length)));
    const count = size.x * size.y * size.z;
    if (!Number.isSafeInteger(count) || !Array.isArray(r.BlockStates) || r.BlockStates.length < Math.ceil(count * bits / 64)) throw new Error(`region ${region}: truncated BlockStates`);
    const longs = r.BlockStates.map((v) => {
      if (!Array.isArray(v) || v.length !== 2 || !v.every(Number.isInteger)) throw new Error(`region ${region}: invalid BlockStates long`);
      return (BigInt(v[0] >>> 0) << 32n) | BigInt(v[1] >>> 0);
    });
    const mask = (1n << BigInt(bits)) - 1n;
    for (let i = 0; i < count; i++) {
      const bit = i * bits, word = Math.floor(bit / 64), shift = bit % 64;
      let value = longs[word] >> BigInt(shift);
      if (shift + bits > 64) value |= longs[word + 1] << BigInt(64 - shift);
      const p = palette[Number(value & mask)];
      if (!p) throw new Error(`region ${region}: bad palette index at block ${i}`);
      const name = p.Name.replace(/^minecraft:/, '');
      if (AIR.has(name)) continue;
      const b = {x: origin.x + i % size.x, y: origin.y + Math.floor(i / (size.x * size.z)), z: origin.z + Math.floor(i / size.x) % size.z, name, props: {...p.Properties}};
      blocks.push(b);
      for (const ax of AXES) {
        min[ax] = Math.min(min[ax], b[ax]);
        max[ax] = Math.max(max[ax], b[ax]);
      }
    }
  }
  // Blocks start at 0,0,0; offset is where that corner lies relative to the schematic's own origin,
  // which a Litematica placement puts at its origin (regions with negative sizes start below it).
  const size = {x: 0, y: 0, z: 0}, offset = {x: 0, y: 0, z: 0};
  if (blocks.length) for (const ax of AXES) {
    size[ax] = max[ax] - min[ax] + 1;
    offset[ax] = min[ax];
    for (const b of blocks) b[ax] -= min[ax];
  }
  return {name: root.Metadata?.Name ?? '', size, offset, blocks};
}

function billOfMaterials(blocks, version = '26.1') {
  const data = mcData(version);
  if (!data) throw new Error(`unsupported Minecraft version: ${version}`);
  const items = new Map(), unknown = new Map();
  for (const {name, props = {}} of blocks) {
    if (SKIP.has(name) || props.half === 'upper' || props.part === 'head') continue;
    const item = name.replace(/_wall_(torch|sign|hanging_sign|banner|head|skull)$/, '_$1').replace(/^wall_torch$/, 'torch');
    const mapped = item === 'redstone_wire' ? 'redstone' : item === 'tripwire' ? 'string' : item;
    const count = /_slab$/.test(name) && props.type === 'double' ? 2 : Number(props.candles ?? props.pickles ?? props.eggs ?? (name === 'snow' ? props.layers : undefined) ?? 1);
    const parts = name.startsWith('potted_') ? ['flower_pot', name.slice(7)] : [mapped];
    for (const part of parts) {
      if (Object.hasOwn(data.itemsByName, part)) items.set(part, (items.get(part) || 0) + count);
      else unknown.set(name, (unknown.get(name) || 0) + count);
    }
  }
  const sorted = (entries) => [...entries].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return {items: Object.fromEntries(sorted(items)), unknown: sorted(unknown).map(([name]) => name)};
}

module.exports = {parseLitematic, billOfMaterials};
