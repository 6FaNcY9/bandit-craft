'use strict';
// The builder's walk and reach numbers, shared by bots.js, build.js and world-query probe (probe.js). No dependencies:
// world-query runs on the laptop from a checkout without node_modules (2026-11-20).
// `light`: the invisible light block cannot be dug in survival ("dig time for light is Infinity" ended the plaza's
// sandbox build over the shaft, 2026-10-19); a block is placed straight into it.
const REPLACEABLE = new Set(['air', 'cave_air', 'short_grass', 'tall_grass', 'grass', 'fern', 'large_fern',
  'dandelion', 'poppy', 'snow', 'dead_bush', 'light']);
const MAX_DROP = 3; // the deepest drop a walk takes (fall damage starts below it), safeMovements
const LOOK_REACH = 4; // a dig walks until the block is in sight within this, digAt
// A builder places from feet within PLACE_RANGE of the cell (GoalBeside), the lowest open layer and BAND above it
// (makeSchematic).
const PLACE_RANGE = 4, BAND = 2;
const SCAFFOLD_MAX = 32; // the highest pillar the build puts up (the sorter needs 14 for a hopper at its edge)

module.exports = {REPLACEABLE, MAX_DROP, LOOK_REACH, PLACE_RANGE, BAND, SCAFFOLD_MAX};
