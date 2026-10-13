# Schematic builds: the bots gather, craft and build the owner's Litematica schematics

Status: owner's goal of 2026-10-13, in progress on branch `bots-schematic`.

## Goal

The owner places a Litematica schematic in the main world. The bots gather every material they can
reach, craft it, store it in a project chest next to the site, and build the schematic there exactly,
redstone included, without the owner's help apart from what bots cannot reach.

First project: `SL_V01` "Multi Item Sorter System" (author ingrid), 14 x 19 x 40, 1775 blocks, almost
all redstone. Placed unrotated at the owner's logout spot: origin -308 111 11 (overworld, to be
confirmed in game). The file is a third-party download: it lives in the mcbots state volume
(`schematics/`), never in this public repository.

Owner's decisions (2026-10-13): the bots gather everything they can, the long way (filler items too);
the Nether and End parts come from the owner.

## Bill of materials (sorter)

Blocks: 347 hoppers, 334 chests, 322 stone, 104 comparators, 96 redstone, 90 droppers, 80 powered
rails, 69 observers, 57 activator rails, 43 targets, 42 barrels, 32 composters, 25 repeaters, 23 sticky
pistons, 23 redstone lamps, ... Container contents (filters and fillers): 1160 shears, 5693 snowballs,
147 eggs, 25 iron nuggets, 5 black banners, 2 ferns, 1 powder snow bucket; 1 hopper minecart.

Raw: about 4140 raw iron, 1490 oak logs, 1040 cobblestone, 450 redstone, 84 raw gold, 580 coal, 5 sand.
From the owner: 173 nether quartz, 92 glowstone dust, 23 slime balls, 2 shulker shells.
Needs own work: snowballs (snow), eggs (chickens), wool and black dye (banners), string (dispensers'
bows), wheat (targets' hay bales), fern, powder snow.

## Parts

| Part | State |
| --- | --- |
| `schematic.js`: read .litematic, bill of materials, placement (rotation, mirror), build order | done |
| `recipes.js`: gather/smelt/craft plan from a bill of materials | done |
| `placing.js`: how to click for each block state; checked live by `tools/mcbots-placetest` (347/347) | done |
| `build.js` `schematic` job: clear the site, place in order from material chests, repair, final check | sandbox test |
| Container contents (filters) after the blocks | open |
| Material production: mining, chopping, smelting and crafting at scale into the project chest | open |
| Bots on the main server: owner-only commands (`2026-10-12-in-game-bot-control.md` part 1) | open |
| Mining and chopping areas in the main world, decided with the owner | open |

## The build job

`schematic {file, origin, rotation, mirror, chests}`: several bots may run it on one site (block claims).
Each loop: (1) the site top down: natural ground, trees and wrong blocks the build placed come out of
cells that are air in the schematic or hold another block; anything else is the owner's and is only
reported; (2) the next cell in build order (bottom up, carrying blocks before attachments, power
sources, observers and pistons last) that has a neighbour to click and whose item is at hand or in a
chest; (3) walk within reach (never into the cell), sneak, turn, click, set delay/mode/note by
right-clicks; (4) a cell of the right block in a wrong state is dug and placed again (3 tries); (5) once
all cells match, a final check of rail shapes and double chests, repairs, done. Material is taken from
the chests in the given order, as much as the next open cells need; missing items are looked for again
every 5 minutes.
