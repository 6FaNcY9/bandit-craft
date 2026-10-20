# Bot lessons catalogue (Erfahrungskatalog)

Draft for the from-scratch rewrite of the Mineflayer bot crew. It collects what went wrong in
2026-10-08 .. 2026-10-21, mined from incident comments in the bot code, the test suite, the
operator notes and the runbooks. Treat each row as a requirement or a regression test to carry
over, not as a design.

- Tags: `[main]` happened on the main server, `[sandbox]` only in the sandbox or arena (lab, scenario
  runner, soak), `[both]` seen in both. The sandbox's dark flat sky platform is not representative
  of a lit base (see Combat / night).
- Columns: Situation, what went wrong, what helped (or **open**), source. Sources are
  `file:line` relative to `hosts/bandit-lab/services/mcbots/app/` (lines drift; grep the quoted
  words), or a date for session notes. Commit ids refer to the tools repo.
- No secrets, addresses or credentials are listed here on purpose.

## Movement / pathfinding

| Situation | What went wrong | What helped / open | Source |
| --- | --- | --- | --- |
| [main] Search toward buried targets | Unbounded searches ran the bot process out of memory (2026-10-08); a mine without a pickaxe froze the process in a synchronous loop | Cap think time (4 s) and search radius; refuse to plan digs without the tool | bots.js:494, bots.js:1347 |
| [main] Pathfinder dig/place costs | A placed block cost one step, so bots bridged and pillared instead of walking: 857 junk blocks round the base, 146 towers above y 67 in 2.3 days | Placement cost about 4-5 steps (Baritone-like), falls stop at 3 | bots.js:856, bots.js:1514 |
| [main] A block no walk reaches | A coal ore in a cave cost three bots 90 s every 5 min all night | Shared backoff 5 min doubling to 2 h, kept 4 h; experience key `reach:` | world.js:60 |
| [main] "No path" | 617 "No path" in 5 days, the cavity under the base among them; the search budget (80 over straight distance) was too small | Widen searchRadius stepwise, each bounded by think timeout; walk to the nearest node and replan (max 2 hops) | bots.js:1314, bots.js:1327, bots.js:934 |
| [main] Same failing walk retried | Every try burned a full search or deadline (chests, build sites) | No retry from the same chunk to the same goal block for 10 min | bots.js:1244 |
| [main] Walk deadline | A night's wait (waitSafe) used up the deadline before the walk began; bot1 then swam against a cave wall for an hour with no deadline at all | Deadline starts after the wait | bots.js:1262, test.js:5651 |
| [main] Combat busy during a walk | The walk failed "The goal was changed" 60 times in 6 h (shaft); the deadline error also read like a fight | Compare a combat epoch; name the real reason (stalled, timed out) | bots.js:1302, bots.js:1308, test.js:5979 |
| [main] goto returns without moving | Job went on as if arrived (bot4 opened the base chest from 30 blocks, an hour of windowOpen timeouts); also GoalNear floors the position and never reports goal_reached (bot50 waited 5 min on farmland) | Resolve only on goal_reached; an empty successful path counts as arrival | bots.js:1185, bots.js:1211 |
| [main] Pending goto after stop | `pathfinder.stop()` alone left a goto hanging for minutes | `setGoal(null)` rejects the pending goto | bots.js:1269 |
| [main] Stuck underground, no tools | bot3 sat in a cave for hours with "No path": the climb cost bound ran out two steps up; bot4 stuck at the bottom of an open shaft | Climb gets a larger budget, level up weighed like stairs; climb anyway when a goal far above has no path | bots.js:1124, bots.js:1171, bots.js:1115 |
| [main] Perch with no way down | A scaffold top left from chopping held bot1 twice, until a tree grew round it | Allow one longer fall while health covers it (fall damage = height - 3, keep 6 health) | bots.js:1228 |
| [main] Hole under a protected zone | bot1, bot2, bot19 fell into holes and climbed in place for hours; bot17 walled in by its own seal; bot4 at the bottom of a shaft | Hub teleport rescue after N no-path walks or STUCK_MS on one spot, only onto ground with room to stand, never for a bot on the other server | rescue.js:2, rescue.js:51, rescue.js:48 |
| [main] Walled in by own fill | bot21 sat in the filled half of a cavity; the tile's dig box forbade digging out | One more try digging anything but protected areas | bots.js:1320 |
| [main] Zone box without height | A 2D zone box walled off bedrock to sky; bot2 sat 24 h under a hall zone; 2D check also refused a highway leg under an iron hall | Zones carry y bounds; callers without y stay 2D | world.js:28, build.js:519 |
| [sandbox] Wedge on step/wall | Sprinting and diagonal corner-cutting made the server pull the bot back (277 corrections in 15 s vs 0); a stopped 1-wide pit left a bot pulled every tick | `allowSprinting=false`, physics fix, unwedge re-centres the bot | bots.js:851, bots.js:823, physicsfix.js:6 |
| [main] Landing block without position | `getMoveDropDown` threw and took the whole bot process down | No landing there | bots.js:872 |
| [main] Item pickup walks | A drop that fell into a pit cost the plaza builder up to 90 s each; three bots chased each other's dirt | Leave drops more than 1.5 below the block; leave site ground lying | bots.js:1676, bots.js:1672 |
| [sandbox] Non-collision targets | GoalLookAtBlock raycasts collision shapes; wheat, flowers, grass are never seen, so each cell ran the 4 s search timeout (about 20 s/cell) | GoalNear for blocks with an empty bounding box | bots.js:1608 |
| [sandbox] Swim up to air | Pathfinder let go of the jump; bot50 hung in a pool with no air; the nearest air can be a cave under the pool floor | Swim straight up without a goal, only air above the feet | combat.js:167, combat.js:178 |
| [main] Search for wood | Turning every 32 blocks walked bots in a square round the base, never to the forest 150 blocks south; a tunnel toward the forest ended in "No path" about 60 times | Keep a heading per bot across jobs; wood searches walk the surface | bots.js:2280, bots.js:2267 |
| [main] Nothing mined under the base | The nearest stone and ore, mined for days, hollowed out 11 500 cells beneath the base and the bots fell in | BASE_NO_MINE radius 48; shifts anchored in the base get extra leash | bots.js:2241, bots.js:2309 |
| [main] Seal/walk through water | Drownings: a pathfinder bridged the field-watering holes with cobblestone, drying the fields | Never fill water that waters farmland within 4 blocks | bots.js:1473, test.js:3009 |
| [main] Passengers on mounts | Mineflayer does not move passengers with mounts (suspected spearing deaths) and leaves dismounted passengers attached | Use the vehicle position for mobs; fix passengers after plugins | world.js:21, bots.js:459 |
| [main] Pathfinder fluid cache | Cached air that just became water must never come from the cache | 100 ms window only, invalidate on block update | pathcache.js:4 |
| [both] Research, 2026-10-20 | Hard search radius fails whole walks; scaffolding is never cleaned up by any framework | Idea list: partial paths (Baritone-style), stuck watchdog (less than 2 blocks in 20 s), failure memory with decay in the hub, GoalCompositeAny over top-k candidates | research note 2026-10-20 |
| [sandbox] Top-k target search | 535 "could not reach" a day: single target chosen first may be sealed in | One search toward the top-k nearest free blocks, only for a first block beyond TOPK_NEAR | bots.js:2302 |
| [sandbox] First walk after restart | Scenario "goto 30 blocks" stopped 4.5 blocks short without error once | **open** (settledGoto arrival tolerance) | tasklist T52, 2026-10-20 |

## Digging / building / scaffold

| Situation | What went wrong | What helped / open | Source |
| --- | --- | --- | --- |
| [main] Clean-up of floating junk | 14 blocks in the air "finished" with all 14 still there | No way to any cell to clear is an error, not "already complete" | build.js:12 |
| [sandbox] Air-only schematic | Site spanned "NaN Infinity NaN" | Site spans the air cells | build.js:413 |
| [sandbox] Invisible light block | "dig time for light is Infinity" ended the plaza build | Treat light as replaceable, place straight into it | build.js:23 |
| [main] Double chest at schematic edge | A half without its partner is single in Minecraft; the crew dug and placed it three times and the final check failed | Plan the half single | build.js:377 |
| [sandbox] Water/lava in schematics | Builders waited on 1436 water and 9 lava blocks of a downloaded farm | Not built; sources get a bucket step | build.js:405 |
| [sandbox] Schematic cache | A replaced file kept being built from the old parse | Re-parse on stamp change | build.js:392 |
| [sandbox] CPU in site reads | Uncached state reads kept the event loop busy until keepAlive dropped three bots | Per-site block cache, invalidated by block update | build.js:526 |
| [sandbox] Dropped blocks fall into hoppers | Dirt and rails went round the sorter into 30 containers | Glass supports (drop nothing) | build.js:364 |
| [sandbox] Dug stone returns as cobble | 174 of the sorter's 322 blocks lost when the walk dug through the build | Walk may dig only plain blocks that drop themselves (PLAIN) | build.js:566 |
| [sandbox] Scaffold on comparators | Bot took the same comparator out three times in 5 min; at the far end the only way led over them | Avoid only while a path exists (noPath < 2) | build.js:929 |
| [sandbox] Cobblestone as scaffold | Cobblestone used by the pathfinder stayed in the sorter's air cells | Climb/bridge with dirt only, glass first | build.js:925 |
| [main] Scaffold ate material | 6 cobblestone spent on one walk | Veto scaffold with the build's material | build.js:206 |
| [sandbox] Layering | A dropper tower to y 17 first, then minutes searching a way up | Lowest open layer plus two above, supports first | build.js:1068 |
| [main] Supports far away | In scan order bot2 ran 20 blocks across the farm per dirt support | Nearest of equal heights | build.js:1138 |
| [sandbox] Supports and pistons | A dirt support beside a piston carried power and kept the piston out; hoppers filled after supports left had no way in (108 empty) | Fill hoppers before removing supports; take supports out last, then final check | build.js:1154 |
| [sandbox] Crew clearing | All three bots queued for the same block (2-3 per minute); a support walled in by the finished machine blocked the final check | Each bot takes the nearest top-layer cell; after 3 tries report, do not retry | build.js:963, build.js:1011 |
| [sandbox] Bot standing in a build cell | bot53 stood in a comparator cell for 40 min while bot51 kept placing it | A bot giving up leaves the build's cells (not on stop) | build.js:1346 |
| [sandbox] Click distance | Walk into a dense site searched for minutes although the block was in reach (4.5 plus margin) | No walk when the block is within reach | build.js:1277 |
| [main] Restock | 1972 cobblestone took 16 trips at two stacks each; bot21 carried 186 andesite/diorite/granite and 110 dirt; shears occupied slots | Stow natural blocks first; stacks per kind (8 instead of 2, glass only for hoppers, ebe787f) | build.js:740, build.js:354, build.js:711, handoff 2026-10-20 |
| [sandbox] Material chests | Three bots walked all 57 filler chests for one item; the two-stack cap read 0 until the window closed so one bot took every stack; a chest opened from the edge of reach stayed shut | Visit chests known to hold the item; count after close; retry once from next to it | build.js:632, build.js:687, build.js:674 |
| [main] Waiting for material | bot2 waited most of a morning while bot1 alone made material | Builder makes some itself, one step per minute | build.js:1253 |
| [main] Builder unarmoured | bot2 built on at 2 health, food 14, no armour or sword | `care()` before and during builds | build.js:959 |
| [main] Tunnel "finished" with open cells | 6 walkway cells left, dug three times without a pickaxe | Say it: report unclear cells; pickaxe replacement outside mining jobs | build.js:1193, bots.js:2067 |
| [sandbox] Digging around a fill | bot51 dug through a test cavity's roof | `digInside` box: nothing dug outside the site; exclusion 100 reads as unbreakable | build.js:620, test.js:5051 |
| [main] Bridges on lids | Towers over the storage chests dug away 400 times | Cost 100 for blocks standing on a chest | bots.js:867 |
| [main] Scaffold left behind | A diorite pillar kept storage shut; a double chest stays shut if either half is covered | Pillar register; dig back pillar blocks, including grass-grown dirt; hopper/glass do not keep a chest shut | bots.js:1738, bots.js:1761, pillars.js:3 |
| [main] Perch pillars | bot2 sat 45 min at a time, 8 times a day, on old scaffold pillars | Allow scaffolding for the one walk to a stair step | bots.js:2128 |
| [sandbox] Pillars on repeat updates | A repeated cobblestone update dropped the bridge-block record; goto onto a 5-high plateau dropped back into the pit | Record kept (c1c8d79); within/feet rules | pillars.js:37, tasklist 2026-10-20 |
| [main] Torches | Torch placed on the wall it faces fell with the next dig (7 of 8 gone in 2 min); a fixed grid of 8 left dark spots at 6 | Never on the facing wall; greedy placement so every dark spot is within 6 | bots.js:1922, bots.js:1849 |
| [main] Digging with the sword | Costs 2 durability a block; bot2's diamond sword; pathTool picks the first item when none is faster | Hold a plain block instead | bots.js:1536, bots.js:1545 |
| [main] Tool tiers | Soil wore out bot2's shovels, it chopped by hand between wooden axes | Replace wood with stone/iron as soon as available; keep 6 cobblestone | bots.js:1555, bots.js:1949 |
| [main] Spawner | Owner XP farms sit on spawners | Refuse to dig a spawner; light instead | bots.js:1594 |
| [main] Sand roof over a mine | Sand roof dropped; a roof dug from below buries the bot | `unroof` steps beside the column; plug water beside it first | unroof.js:4, unroof.js:57 |
| [main] Sealing | Hostiles walked into the shaft from caves (11 deaths in 10 min, lab 2026-10-10) | `seal` plugs side faces of the box with blocks | docs/runbooks/minecraft/BOTS.md (seal) |
| [main] Farm scan | Waterlogged blocks wet farmland; a pond at an edge wetted 6 of 81 cells | Count waterlogged; place a source in the centre | wheatfarm.js:77, wheatfarm.js:275 |
| [main] Tree farm | A farm area of bare stone failed "nothing to farm" 13 times an hour | Check BARE ground before taking the job | treefarm.js:16 |
| [main] Highway legs | Two legs apart walled each other's walkway down to one block; dirt bridges | Lit tunnel the pathfinder sprints through | highway.js:4, highway.js:63 |
| [main] Block updates through wrappers | Mineflayer installs dig/placeBlock after createBot and overwrites earlier wrappers | Wrap at spawn | blocklog.js:132 |

## Combat / night

| Situation | What went wrong | What helped / open | Source |
| --- | --- | --- | --- |
| [sandbox] Dark unlit 60x60 sky-lab platform at midnight (2026-10-20/21) | Effectively a mob farm: up to 22 hostiles at once; 42 deaths in a 2 h soak (20.9/h), 8 deaths in about 26 min baseline, 10 deaths in 50 min after fixes. Not representative of a lit base | Decision 2026-10-21: the new sandbox is realistic (lit base, real terrain). Keep the arena for isolated combat scenarios | tasklist and soak notes 2026-10-20/21 |
| [both] Unfit bots at night | 5 of 8 lab bots stood still at night; bot1 and bot2 died about 20 times in one night "retreating to heal" (5-10 zombie hits each) | Decide from numbers (odds.js), not fixed health lines; kite backwards, strike from 5 blocks, do not turn the back | combat.js:17, combat.js:294 |
| [main] Naked builder at night | bot2 died six times in six minutes at the farm; bot1/bot3 180 deaths in 48 h without armour or sword | Builders shelter only while unfit; gear job first | bots.js:913, bots.js:1982 |
| [main] Whole crew in holes | With iron armour the crew still sat in holes all night chopping and mining | Shelter only while unfit; the odds decide each fight | bots.js:990 |
| [main] Creeper: back off only | A creeper blew up the farm's material chest beside bot1 (twice in one evening, 5 up in the air); bot2 unarmed hunted one and died four times in ten minutes | Fit bot strikes at STRIKE_REACH and steps back (CREEPER_KEEP); unfit bot only backs off; never hunt creepers; chests opened from the ground under them | combat.js:328, combat.js:335, bots.js:1092 |
| [sandbox] Creeper late strike | Combat tick of 500 ms is too slow after a crit jump: one lit and blew up beside bot50 | Tick-by-tick kiting: face them, walk backwards (4.3 vs 2.6 blocks/s) | combat.js:358 |
| [sandbox] Creeper hit range | A hit counted from 6.0 blocks, not 6.5 | Strike from 5, allow lag | combat.js:34 |
| [both] Creepers kill during walling-in or kiting (2026-10-21) | A box only helps if it stands before they arrive | **open** | session 2026-10-21 |
| [sandbox] Night box-in too late (2026-10-21) | Walling in with 10 carried blocks on undiggable ground was triggered with mobs already at the cells, so "the wall did not stay" and the box was given up | Retry per cell (5 tries, ticks apart, 5c04732). **open**: trigger earlier, for example more than N hostiles in sight at night | bots.js:940, session 2026-10-21 |
| [sandbox] Mob in a box cell (2026-10-21) | A mob standing in a cell blocks placement | Same per-cell retry | bots.js:940 |
| [sandbox] Name collision NIGHT (2026-10-21) | combat.js imported `NIGHT` from odds.js (a mob list) and used it as the clock bounds [13000, 23000] from bots.js; the box came down the next tick | Fixed via `runner.night()` (5c04732). Lesson: one shared time helper, no shadowed constant names | combat.js:10, combat.js:300, bots.js:344 |
| [sandbox] Stale `boxAt` (2026-10-21) | After scenario teardown the bot believed it sheltered in a box that no longer existed | Check the roof block | bots.js:928, bots.js:756 |
| [sandbox] Box-in on undiggable ground | One smooth_stone layer: an unarmed bot died 42 times in a 2 h night; 13 zombies killed an iron bot | Wall in with carried blocks, two high with a roof, take back in the morning | bots.js:916, bots.js:953 |
| [main] Shelter needs a lid | After a death the inventory is empty; bot1 died three times in one night without shelter | Dirt/grass on top gives a lid when dug | bots.js:1006 |
| [main] Armour picked up, not worn (2026-10-20/21) | Armour from a grave, chest or give was only put on in rearm; `fit()` counted the bot as bare and it sheltered or acted unarmoured | `wearArmour` at the night check and at job start (18803e4, 7824e64) | bots.js:691, bots.js:993 |
| [main] Death cascade | After a death the bot respawns at world spawn with an empty inventory and the resumed job walks back through the night: one death cascades (bot1 5 deaths 02:28-02:39; 19 deaths in 3 h) | Re-arm first, deaths hold the order (3 in 30 min), graves only by day | bots.js:540, bots.js:647, test.js:82, test.js:92 |
| [main] Death loop at night | Agents sent bot1 out at night 806 times in 17 h: 17 deaths; a mob behind a wall kept bots hunting for hours | Order failure rests 5 min (20 min after "died 4 times"); modes time out (MODE_MAX_MS) | docs/runbooks/minecraft/BOTS.md:219, combat.js:46 |
| [main] Graves at night | bot2 unarmed went for its graves through the night and died at each; a death on the way to a grave repeated | Grave trip by day only, with full gear; skip a grave job that died en route; grave job is a child so a death cancels it | bots.js:974, graves.js:54, graves.js:143 |
| [main] Enderman / piglin provocation | Six endermen killed bot19, seven bot1, provoked by a look while the bots never struck back | NO_FIGHT until one hits the bot; real combat values (health 40/dmg 7) in odds.js (ebe787f era) | combat.js:66, odds.js:9 |
| [main] Hostile waiting loops | Unarmed bot1 retreating from zombies in a cave blocked the rearm job for 4.6 h; endermen never come for the bot | 30 s total cap; ignore NO_FIGHT mobs when waiting | bots.js:1074, bots.js:1078 |
| [main] Drowning | 6 drownings in a day, bot1 three times in one spot; mineflayer's oxygenLevel is any entity's, so a swimming sheep sent three bots "surfacing" on dry land | Own air from entity_metadata key 1; air check before anything else | combat.js:248, bots.js:452, combat.js:181 |
| [main] Lava/fire chase | A bot burned to death hunting a zombie; mobs near lava/fire | Do not chase within 3 blocks of lava/fire | combat.js:131 |
| [sandbox] Eating in a fight | bot50 held bread at food 6 for minutes with a zombie 16 blocks off and fled at 2.5 health | Eat unless a hostile is within EAT_CLEAR | combat.js:338 |
| [main] Starving | bot3 at food 0 health 7 with rotten flesh | Eat rotten flesh when food <= 6 or health <= 8 | combat.js:484 |
| [sandbox] Shield | A "fit" bot with only a shield walked up to two skeletons with it raised, slowed and fared worse (lowest health 1, 14, 0 vs 18, 10, 15) | Shield is no armour for `fit()`; up only between swings | combat.js:21 |
| [sandbox] Arena odds | Three zombies cost an unarmoured bot 13 health, an iron one 2; 2 skeletons 7 and 2; baseline: zombie x3 iron low 18, none low 13, skeleton x2 iron 19 | Half the possible hits; MELEE_HITS/RANGED_HITS fitted in the arena | combat.js:274, odds.js:14, tasklist 2026-10-20 |
| [main] Death cause unknown | "doomed to fall by Creeper" went unnamed; bot1 died in full iron "shot by Skeleton" with no context | Parse vanilla death messages; log last 30 s of hits and the activity | combat.js:26, bots.js:469, bots.js:43 |
| [main] Night walk | bot1 and bot3 died at night in the forest (zombies, enderman) and the base is dark too | Night shelter: dig 3 down, put a block on top | bots.js:905 |
| [main] Lab regression | 7 deaths in 3 h before the 2026-10-20 deploy, 0 in 30 min after | Fixes bundled in one deploy | handoff 2026-10-20 |
| [main] Night watch | Pillager x6 and zombies x8 killed bot2 twice at 18:58; bot3 vs 15 zombies at the wheat farm | Armour provided by hand that night; fit bots work at night | nightwatch 2026-10-19 |
| [sandbox] Human-like look | Unlimited lookAt in combat/hunt/fluids is inhuman | MAX_STEP 40 deg per tick, HUMAN_LOOK=1 gated off until scenarios show no regression | humanlook.js:4, bots.js:448 |

## Inventory / armour / food

| Situation | What went wrong | What helped / open | Source |
| --- | --- | --- | --- |
| [main] Hunger | 104 hungry bots in 48 h; 106 wheat in storage, no bread; one 9x9 field feeds three bots poorly | Up to 4 fields, bake bread from stored wheat (12 wheat make 4 bread) | wheatfarm.js:38, bots.js:2104 |
| [main] No food anywhere | bot1 at food 1; the field is the bots' own food | Harvest and bake at the wheat field | bots.js:2100 |
| [main] Heal needs food | bot2 stayed at 2.2 health at food 16 with none on it | Food needed also when health <= 10 and food < 18 | bots.js:2041 |
| [main] Agent replaced the food job | bot1's agent replaced its job right after "getting bread" and stayed at food 0 | `gettingFood` flag blocks agent orders | bots.js:2047 |
| [main] Farmer starves | bot3 at food 5 and 3 health on its own field | `care()` in the field loop | wheatfarm.js:251 |
| [main] Seeds | bot3 carried 1154 seeds and failed every 6 min on "inventory still full" | Plain deposit files seeds above 64 | wheatfarm.js:227 |
| [main] No gear after death | 39 raw iron lay in storage while bots died without armour; 21 ingots lay in the chest as only raw iron was fetched; 20 logs for 29 iron all burned | Gear job: ingots first, logs for fuel plus 2 for sticks | bots.js:1982, bots.js:2000, bots.js:2009 |
| [main] Iron ingots "crafted" | The planner crafts ingots from an iron block it lacks and never smelts: "need 9 more iron_ingot" with 39 raw iron in storage | Dedicated `ironIngots` step | bots.js:2154 |
| [sandbox] Gear need computed from carried iron | A bot with none returned before fetching any | Ask what is wanted, not what carried iron makes | bots.js:1993 |
| [main] Tool stock | Spare pickaxes needed ("no pickaxe left" 4x); wooden pickaxe held answers no iron ore (68 "needs a tool" in 4 days) | Keeper stocks spares; replace until the new tool can harvest the need | keeper.js:58, bots.js:2196 |
| [main] No pickaxe | Only mining jobs replaced one; bot50's wore out and build dug by hand | `care()` replaces every 5 min | bots.js:2067 |
| [main] Deposit emptied tools | bot2 handed all cobblestone to the plaza store and chopped with wooden axes | TOOL_STOCK keeps 6 cobblestone | bots.js:1949 |
| [main] Wrong tool named | "a pickaxe" sent a stone-pickaxe bot back to gold ore | Name the tools needed | bots.js:1600 |
| [main] Full inventory by junk | Storage chest filled with junk; torches had no room | Caps per kind (logs 64, cobblestone 128 ...), rest goes to the hall | storage.js:4, storage.js:10 |
| [sandbox] Equipment/enchant | Items with enchantments broke the tool lookup (2026-10-08); wooden axe taken as ore tool | prismarine-item wrapper; mineable table fix | itemfix.js:6, digfix.js:8 |
| [main] Model names | "torches", "planks", "sticks" in orders; 40 failed smelts (result named as input) | Normalise names; reject mined crafted items | bots.js:115, bots.js:133, bots.js:139 |
| [main] Placed blocks mined | An agent's collect "torch" dug base torches and let mobs spawn | `BUILT_RE` refuses to mine placed blocks | bots.js:112, bots.js:2682 |
| [sandbox] Planner state | Held 30 iron, asked for 30 more: "all in hand", stopped "still 30 short"; raw_iron to block loops; 2 ores counted for 3 without fortune | Held items are the base of the goal; pure-yield check | bots.js:2779, acquire.js:146, acquire.js:27 |
| [main] Planner guesses | `get white_bed` tried kill:sheep 12 times and cobwebs 22 times; plan for 192 tripwire | Shared failure memory in world, seen-only planning, placed blocks never mined | world.js:106, bots.js:2845, bots.js:2682 |
| [sandbox] Planner CPU | 20-60 s per plan (findBlocks per palette entry), keepAlive kick | Single palette pass, time budget, cache 30 s (f47f8ba et al.) | bots.js:2686, bots.js:2712 |
| [main] Stone gone near base | "no free coal_ore within 128" and "no free stone within 64/128", 19 "stopped: shift stone" in 20 min | Burn charcoal when logs are plentiful; minings beyond the base circle | keeper.js:37, handoff 2026-10-20 |
| [main] Iron farm trade | Smooth stone 1676 would be 3352 smelts | `substitute` map (cobblestone instead) | bots.js:220 |
| [main] Crafting window | "windowOpen did not fire within 20000 ms" 1-3 times a day per bot; table found before a long fetch is out of reach (84 blocks) | Re-find station after fetching; name table and distance in the error | crafting.js:27, crafting.js:257 |
| [main] Place crafting table/furnace | "placing crafting_table did not take" ended 7 jobs: the server refuses a block where the body is (0.6 wide); a pit with uneven ground took no furnace for 10 min | Ring of candidate cells, same level / on top / one down, retry per refused spot | crafting.js:78, crafting.js:82 |
| [sandbox] `bot.craft` | Clicks on a stale inventory copy: asked for 9 campfires made 1 and threw "missing ingredient" | Recipe-book rounds, retry twice; craft that makes nothing | crafting.js:264, test.js:6082 |
| [both] Furnace state | Furnace with other input or full output refuses ours; 38 cobblestone over 64 | Take output and input out first | crafting.js:309, crafting.js:313 |
| [main] Substitute materials | Asked for cobbled_deepslate while cobblestone lay in storage; base chest had logs but bot3 could not make a hoe | Tie goes to common stone; fetch from base chest first | crafting.js:241, crafting.js:203, crafting.js:230 |
| [main] Hub claims | Production keys carried only coordinates: "steps" parked for good; bot2 on worker-2 never got a step | Key regex covers produce:craft/smelt/gather/get | hub.js:34, test.js:1386 |

## Chests / storage

| Situation | What went wrong | What helped / open | Source |
| --- | --- | --- | --- |
| [main] Chest opened from afar | "container did not open within 10 s": server takes a block within 5.5 of the eye; 3 around the ground let bot1 stand a level lower | Stand under the chest on the ground; level choice rule | bots.js:1106, bots.js:1092 |
| [main] Chest covered | A double chest stays shut if either half is covered (found live 2026-10-10) | Check both halves, dig scaffold from the other half | bots.js:1761 |
| [main] Hall chest walls | Chest stacked on chest or glass does not shut it; hopper neither | Only solid, light-blocking block shuts a chest | bots.js:1761 |
| [main] Unreachable storage | bot2 spent 90 s at a walled-in chest every few minutes while another held iron | Passed over for 30 min | bots.js:3318 |
| [main] Storage hall far away | 1672 ingots sat 100 blocks off while bot1 went without gear; hall hard to reach for the bots' pathfinding (east exit missed, 9+ min) | Index range for stock lookups, RCON move of iron to the supply chest by the operator | storage-layout.js:56, nightwatch 2026-10-19 |
| [main] Base chest lost | A creeper blew up the supply chest and the agent kept sending shifts | Alert for the lead agent; chests out of blast range | alerts.js:2 |
| [main] Quota without plan | Keeper had no PLANS entry for a new quota item | Fallback get+deposit; base chest indexed after a stock job | tasklist 2026-10-20 (Inc1) |
| [main] Keeper switch lost | The keeper came back off after a deploy; no standing order ran all night | On/off persisted in a file | keeper.js:96 |
| [main] Keeper double-assign | planLighting gave the same bot a light job on top of a count job | Mark busy at assignment | keeper.js:156 |
| [main] Agent chat | The main server sends the chat type's English text, not the key; no bot ever answered the owner | Match both forms | bots.js:373 |

## Process / test operation

| Situation | What went wrong | What helped / open | Source |
| --- | --- | --- | --- |
| [sandbox] `pkill -f "node .*server.js"` (2026-10-20/21) | The pattern appeared in the agent's own command line, so it killed the agent's shell (exit 144) | Kill by verified pid (check `/proc/<pid>/cwd`) | session 2026-10-21 |
| [sandbox] Kill via `$P` with several pids (2026-10-20/21) | The kill failed, so up to three bot servers ran with the same bot name, contaminating runs | Ensure exactly one: `pgrep -fc "^node server\.js"` before a run | session 2026-10-21 |
| [sandbox] Soak aborted with SIGINT | Aborted/contaminated rows stay in `scenario-results.jsonl` | Mark or filter them; never mix into baselines | session 2026-10-21 |
| [sandbox] `test.js` async IIFE assertion failure | Does not change the exit code: exit 0 despite `AssertionError` | Grep output for AssertionError, or make the runner fail on unhandled rejections | session 2026-10-21 |
| [sandbox] BOX scenario runner | Several runners corrupt a run | Run exactly once under `flock` with a `pgrep` guard | session 2026-10-21 |
| [sandbox] Two runners 16 s apart sharing bot50 | Night soak attempt 1 invalid; rows 19:08-19:25 contaminated | One clean run under flock | tasklist 2026-10-20 19:27 |
| [sandbox] zsh word-splitting | Unquoted variable not split: first arena matrix summoned nothing | Quote or use arrays; check the matrix actually ran | tasklist 2026-10-20 13:20 |
| [sandbox] Flaky tests | Wheat scenario flake: seeds grow to age 2 in 150 s; flaky checkPhase tests block deploys | Accept ages 0-3 (bbeac5c) | tasklist T39, 2026-10-20 18:30 |
| [sandbox] Stale "no path" cache in scenarios | Scenario 5 hit a 510 s old cached no-path, not a fresh measurement | Rotate the target per run | tasklist 2026-10-20 12:45 |
| [sandbox] A/B soak | 30 min each: baseline 35/44 pass, 0.009 failed walks/block; HEAD 47/47, 0.007, 0 deaths. Night soak 2 h later: 64 runs, 24 pass, 42 deaths | Compare against a baseline worktree; the night platform is unrepresentative | tasklist 2026-10-20 19:15, 21:30 |
| [both] Two sessions, one checkout | Parallel sessions worked in the same working tree | One session per checkout | handoff 2026-10-20 06:20 |
| [main] Dev vs live | Jobs resumed 1-3 s after a deploy, "finished" strips; a bot online before its job resumed looked idle | Idle for IDLE_MS before counted | plan.js:336, plan.js:259 |
| [main] Restart / deploy | Bots took the gap after every restart before jobs resumed | Orders kept in a state file, restart resume | server.js:48 |
| [both] Sandbox fallback | Velocity sent bots to the other server when one was down; bots on the main server while they belong in the sandbox | Kick sends them back; rescue ignores bots on the other server; evict tick | admin.js:185, rescue.js:48, server.js:770, bots.js:528 |
| [main] RCON | RCON closes on two reads at once; long replies come in 4096-byte pieces; truncation | One command at a time; count with `execute if data` instead of reading lists | admin.js:38, memory notes |
| [main] Login rate | "logging in too fast" kick at restart; wrong password locked out the shared source address | Give up until restart on a wrong password | bots.js:530, handoff 2026-10-20 |
| [main] Unhandled rejections | A schematic job replaced while it opened a chest ended the whole process | Wrap `activateBlock` and friends | bots.js:1489, test.js:6781 |
| [main] Probing the live server | Non-interactive operations on the main server need owner OK; no test output in game chat | RCON scan-first, guarded with `execute if` | tasklist 2026-10-20 |
| [main] Archive size | Event archive is huge | Filter with jq or python, never print | handoff 2026-10-20 |
| [main] Duplicate orders | bot2's agent ordered the same shaft four times; a replaced order then dropped itself | Area jobs deduped, a cancelled run is no duplicate | bots.js:620, bots.js:623 |
| [main] Job interruptions | Deaths/disconnects of one job | Give up after MAX_INTERRUPTIONS (3), resume keeps progress | bots.js:60, bots.js:647 |
| [sandbox] Sandbox without graves | AxGraves missing, so loot lies on the ground | Tidy job at the death spot (`GRAVES=none`) | bots.js:556 |
| [main] Scenario seeds | Sandbox weather leaves a snow layer in a door gap | Accept snow in the gap | tasklist 2026-10-20 13:10 |
