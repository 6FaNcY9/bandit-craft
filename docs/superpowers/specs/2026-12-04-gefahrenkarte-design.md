# Danger map (Gefahrenkarte) and readable terrain — design

Date: 2026-12-04. Follow-up to `2026-11-17-one-view-world-design.md` and `2026-11-18-underground-view-design.md`.

**Owner request (verbatim, condensed):** show monsters and other animals in the view; terrain more exact; height differences easier to notice. Asked why: „Function for Form" — mainly so the bots can **recognise dangers**, also **further away**, as one shared network/overview of dangers; and so the owner sees it better; looking good is welcome but secondary.

## Intent

One shared, server-true picture of where mobs are, usable by (1) the owner in the one view and (2) the bot-manager/ops scripts before sending a bot somewhere (e.g. "is the shaft free?" without walking a bot in). Terrain shading so slopes, holes and ledges read at a glance — a technical aid for judging fall heights and paths, not decoration.

## Goals

1. Mob + animal positions for all **loaded overworld chunks** (≈ view/simulation distance 10 chunks around every bot and player), from the Paper plugin, not from bot eyes.
2. One hub endpoint scripts can query: mobs in a box, by class.
3. Drawn in the one view: hostile / neutral / passive distinguishable, with a toggle chip and a count.
4. Terrain: ambient occlusion (corner darkening) + subtle height tint, baked in the mesher; phones stay smooth.

## Non-goals (this release)

- Bots changing their own pathing or fighting from the danger map (phase 2; the bot-manager/scripts use the endpoint first).
- Nether/End, items, item frames, armour stands, projectiles, XP orbs.
- Mob models or textures (simple shapes only).
- Translucent water, dynamic lights, real-time shadows.

## Anti-goals (failure even if it "works")

- Server lag: the plugin must stay inside its existing tick budget style (bounded work per tick); no full entity scan every tick.
- Phone view gets slower or noticeably heavier on data.
- Danger map shows stale mobs as present (no age → misleading safety decisions).
- Exposing Misa's or players' private data beyond what the view already shows (players are already drawn; keep it that way).

## Constraints

- Plugin changes ship with a Minecraft server restart via owner `liefern`; hub/view changes restart only the bot service. Build as one release (one restart).
- Tests via `nix build --no-link "git+file://$PWD?rev=$(git rev-parse HEAD)#checks.x86_64-linux.mcbots-tests"` plus the plugin's existing `*Check.java` pattern; never full `nix flake check` (OOM).
- Existing caps: hub `MAX_MOBS=200`, `MOB_TTL_MS=30000` (world.js:7-10) — revisit for server-side data.

## Approaches

| | Approach | Trade-off | Picked |
|---|---|---|---|
| A | Bot eyes only (today's `noteMob` from mineflayer, 24-block radius) + draw it + add passive animals | No restart; but huge blind spots — empty wherever no bot stands (shaft before a bot enters) → useless as a danger map | no |
| **B** | **Paper plugin samples entities in loaded chunks, hub stores them, view draws them, endpoint for scripts** | Complete and exact, animals for free, sees the shaft before a bot goes; plugin change + one server restart | **yes (owner, 2026-12-04)** |
| C | RCON polling (`/execute … @e`) | Text parsing, truncation (known RCON gotcha), load on the console; hacky | no |

Terrain: shading baked into vertex colours in `mesher.js` (no new triangles, no draw calls) vs. a lit material with normals (more GPU on phones). Picked: baked (same reasoning as 2026-11-18).

## Design

### 1. Plugin (WorldFeed side, `botui/`)
- Every 20 ticks (1 s): iterate loaded overworld chunks in bounded slices (spread over the second, same budget idea as `WorldFeed.tick`), collect `LivingEntity` except players and the bots' own player entities: `{id (entity UUID short or int id), type, x, y, z}` (block-precision floats rounded to 0.1).
- Class per type: `hostile` (Monster, Slime, Phantom, Ghast, Shulker…), `neutral` (Enderman, Piglin, Wolf, Bee, Iron Golem, Llama, Spider by day — use Bukkit types; spider/enderman count as **neutral but dangerous** → flagged `danger: true`), `passive` (Animals, Villager, WanderingTrader…). Mapping table in one place, unit-checked.
- Delivered to the hub the same way sections/changes go today (builder: follow the existing WorldFeed → hub path).

### 2. Hub
- Store server mobs separately from bot-seen mobs (keep `noteMob` as is), with `t` = server sample time; entries older than 3 s are dropped (server data is complete per sample, so no long TTL).
- Raise cap to fit (e.g. 2000) with a hard bound; if exceeded, keep hostiles first, nearest to bots first.
- Server mobs do **not** go into `state()`/the WebSocket (`broadcast()` sends one identical JSON to all clients from ~10 handlers; 2000 mobs there would be resent constantly). (call made in builder check)
- New read endpoint: `GET /api/world/mobs?x1&y1&z1&x2&y2&z2[&class=hostile]` → `{mobs:[…], age_ms, source:"server", covered:{sampled:n, total:n, chunks_missing:[[cx,cz],…]}}`; bounded box size like `/api/world/blocks`.
- **Coverage rule (anti-goal "stale = safe"):** the plugin reports which chunks it sampled. Only chunks that are entity-ticking (loaded because of a player/bot, not chunks the feed loads transiently for sections, not the frozen border ring) count as covered. A box that is not fully covered answers `covered.total > covered.sampled`; scripts must treat that as **unknown, not safe**. (call made in builder check)
- `world.hostilesNear` and the bots' own decisions stay on bot-seen data in this release (non-goal; avoids passive/caged mobs making a bot abandon a grave, and shipping server mobs to remote workers). (call made in builder check)

### 3. View (`public/oneview/`)
- Data: the view polls `/api/world/mobs` for a box around its own camera centre every 2 s while the tab is visible and the chip is on; radius = its `viewR` (5 chunks phone, 9 desktop), y = full height. Budget: ≤ 40 KB/min extra on a phone in a busy area (measure before/after). (call made in builder check)
- `layers.js`: `mobs(state)` next to `bots(state)`, one `InstancedMesh` per class (≤ 3 draw calls), small cubes (0.6), colours: hostile red-orange, neutral/danger yellow, passive green. No DOM tags per mob (too many); a tag only on hover/tap.
- Chip next to `#looseChip`: „👾 N" (hostile count in view), toggle stored as `mobsOn` (default on). Passive animals shown dimmer; long-press/second state hides passives.
- Movement eased like bots.

### 4. Terrain (`mesher.js`)
- Ambient occlusion per vertex (classic 3-neighbour rule) on visible faces, baked into vertex colours.
- Height tint: slight brightness ramp by world y (e.g. ±12 % between y 0 and y 140), so levels separate at a glance; top faces only, cut lid unaffected.
- Keep `LIGHT` face factors; budget check: mesh time per section on phone must not rise > 30 % (measure in worker, log once).

### 5. Terrain scope (call made in builder check)
This release: AO + height tint only. Real block shapes (stairs, slabs, snow layers, translucent water so water depth reads) are a bigger mesher/blocks.js job and come as a separate follow-up if the shaded view is still not enough to judge fall heights.

## Checks (definition of done)
1. Unit: type→class table; hub sample expiry and cap ordering; endpoint box validation; mesher AO on a known 3×3 corner case.
2. mcbots-tests green; plugin checks green.
3. Live after delivery: `/api/world/mobs` for the shaft box (with a bot nearby so it is covered) returns the creepers/endermen the bots saw today (or none, with age < 3 s); view shows mobs around the base; phone at 390 px stays smooth and WebSocket bytes/min measured before/after.

## Left to the builder
Exact transport plugin→hub, entity id format, AO weights, chip icon, cap number — keep them minimal and consistent with existing code.
