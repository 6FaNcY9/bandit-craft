# Minecraft bots (Mineflayer)

## Needs board

When a builder or a bot gearing up lacks material, it posts the item, remaining count, destination chest and reason
to the shared needs board. Open needs stay visible for ten minutes and appear in the dashboard under **Bedarf**.
An idle bot, a producer with no project step, or a wheat farmer waiting for growth can claim another bot's oldest
unclaimed need, gather up to 64 items with the normal `get` planner, and deposit them into that chest. Failed
gather attempts rest for ten minutes; workers relay needs through the hub, which validates each post.

## Learned costs

Every `get` step reports how it went to the shared world (`world.learn`): time and planned units on success, a
failure otherwise (a Stop, a death or a lost connection does not count). The planner (`acquire.js`) then uses the
measured seconds per block or kill instead of its guesses and divides every cost by the success rate
`(ok + 1) / (ok + fail + 1)`. A mine, kill or chest way that failed twice in a row is left out for 10 minutes, then
20, 40 ... up to 24 hours; a craft or a smelt only gets dearer. Workers send their outcomes through the hub, which keeps
`STATE_DIR/experience.json` and sends changes back. `GET /api/experience` lists the records.

Mineflayer bots join Paper through Velocity and
BotGate and are controlled from a small web dashboard. Code:
`hosts/bandit-lab/services/mcbots/` (`app/` is the Node app, `default.nix` the
lab deployment). Crafting, smelting and small builds exist; schematic import does
not yet (see Building). Goals in stages: `CONTROL-CENTRE-GOAL.md`. A new job
type is one entry in `JOBS` and one in `VALIDATE` in `app/bots.js`.


## How it fits together

- Since 2026-10-12 only three bots play on the lab, all of them Andy-4.2 agents with a role:
  `bot1` gatherer (base chest), `bot2` miner (shaft, iron level), `bot3` wood and food (tree farm,
  hunting). The scripted crew (`bot4`, `bot10` at the gold farm, `bot16`-`bot18`) is retired and the
  plan (`plan.js`) is removed; `plan-config.js` keeps only the base geometry. The text below still describes them where it explains the code.
- Bots are named `bot1`..`bot4` on the lab (`bot5`+ on the laptop). BotGate
  admits offline logins only for `^(bot[0-9]{1,2}|MisaBot|EM_Trader)$` from the owner laptop
  (`100.102.247.30/32`) or the `mcbots` Docker network (`10.250.77.0/29`).
- Lab: container `mcbots` (nix-built image, non-root uid 1000, 2 GiB / 2 CPUs,
  no capabilities, no mounts) on network `mcbots`, connecting to `velocity:25565`.
  The dashboard listens on `127.0.0.1:8095` (host) and is published to the
  tailnet by the oneshot `mcbots-https` (`tailscale serve`, never Funnel).
- Protocol: Mineflayer 4.39.0 supports up to 26.1; bots join with
  `version: '26.1'` and ViaBackwards translates to the Paper 26.2 server.
- The container is also attached to the `minecraft` network, only to read
  BlueMap at `http://minecraft:8100` (see Shared map). `velocity` is pinned
  with `--add-host=velocity:10.250.77.2` (its `mcbots` address) so the bots
  never reach it from a `minecraft`-network source, which BotGate refuses.
- Logins are staggered (4.5 s apart); reconnects back off 5 s, 10 s, ... up to
  5 min (at least 30 s after "logging in too fast").

## Deploy / disable

Deploy like any lab change (see `bandit-lab-updates.md`). Port 8445 must be
served once: Serve and HTTPS Certificates are already enabled for the panel;
after the first activation run `sudo systemctl restart mcbots-https`.

Disable: set `bandit-lab.mcbots.enable = false;` (or remove the
`./services/mcbots` import in `hosts/bandit-lab/default.nix`) and deploy.
Immediate stop without a deploy: `sudo systemctl stop docker-mcbots mcbots-https`.

## Armoury (castle gear point, 2026-11-15)

Spec `docs/superpowers/specs/2026-11-15-castle-armoury-design.md`. A dashboard marker of kind `armoury` (the Iron chest,
-322 105 -26) is a gear point beside the `supply` chest: every bot's rearm after a death, the night rearm, the food rearm,
the pickaxe rearm and `ensureGear` go to the nearer of the two and fall back to the other when it lacks something
(owner 2026-11-18: a bot beside the base walked 750 blocks to the armoury and back). The `supply` chest stays the material store.
A worn-out iron pickaxe or axe is replaced only within 48 blocks of the nearer chest while a lesser one is carried (bot19 climbed
from 100 blocks down twice, 2026-11-18); a missing sword, shield or armour piece never waits.
At the armoury a bot hands back duplicates (1 sword, 1 axe, 2 pickaxes, 1 shield, worn armour stay; `gear.js handBack`).
Guests get it only when named in `GEAR_GUESTS` (MisaBot), only within 250 blocks, and never hand back. No marker: as before.
The keeper (when on) also keeps the gear-point chest at `keeper.js ARMOURY_STOCK` (64 ingots, 64 bread, 32 torches, 16 logs,
2 of each set piece), carried and crafted from the supply chest after its own quotas; `/api/keeper` shows it as `armoury`.

## Guest bot (MidariBread, 2026-10-29)

`MisaBot` (builder) and `EM_Trader` (trader, `bot23` until 2026-11-03) in `mcbots-worker-5` belong to the player MidariBread: they play on the main
server and obey only MidariBread and the owner (the worker's own `OWNER_UUIDS`; every other process keeps the owner
alone). Design: `docs/specs/2026-10-29-misa-bots.md`. Orders are chat words (or the in-game menu, see below):
`MisaBot komm | folge | stopp | wache | wache hier | hol <n> <block> | gib | status`. `hol 20 eisen` fills
its inventory, `gib` brings that haul and throws everything but tools, armour and food at the player's feet. The bot
reports how an order ended (`fertig: ..., 3 min`, `Problem: ...: <reason>`, `gestoppt: ...`) and when it died; since 2026-11-02 the reply
comes from the console as `tellraw`, not as a `/tell` from the bot.

Phase 1 orders (MisaBot v2, spec `docs/specs/2026-11-03-misabot-v2-design.md`; valid for every bot):
`hol <n> <block>` takes 1..4096; `hilfe` answers one line with the new words only (`HELP2`; the old list `HELP` comes with an unknown word); `status` also gives list length, inventory % and chest yes/no.
Chat orders **queue**: they run one after another. `komm | folge | wache | gib` and `jetzt <order>` go first, and so does any chat
order while the bot follows, guards, runs an unlimited `handel sticks` (no minutes/target) or a job not ordered in chat (the scheduled
trade): the interrupted job resumes afterwards (`weiter: ...`; `chatEnqueue`). A job that starts at once answers `start: ...` (no
`ok:`), a waiting one `ok: kommt dran, Platz n` (n counts the waiting list, not the running job), a repeated identical area order
(`abbau`) `ok: läuft schon`. `liste` / `queue` lists the first 5 waiting jobs, `queue weg n` drops, `queue erst n`
moves to the front, `jetzt <order>` runs it ahead and the current job resumes (only komm, folge, wache, hol, gib, lagern, handel; `jetzt abbau`, `jetzt stopp` etc. answer `kenne ich nicht`). `stopp` (also `bleib`, `fertig`,
`cancel`) ends only the running job, `alles stopp` / `clear` also drops the list (to all bots at once: `alle alles stopp` in public chat, `parseOrder` head `alle`). `laut` / `leise` (also `verbose on|off`)
switches a progress line every 10 %. `kiste` (the block she looks at) or `kiste x y z` sets the bot's own chest (chest,
trapped chest, barrel), `lagern` deposits into it, `behalte <n> <item>` / `behalte nichts <item>` edits the keep list
(English item names; `kenne <item> nicht` otherwise). `handel sticks [1h|30m|<emeralds>]` runs the `trade` job in the
hall `TRADE_HALLS[bot]`, else `TRADE_HALLS.misa` (no hall: `geht nicht: keine Handelshalle`). `lagern` and `handel` need the
chat flow: the Kommandostand has no such order, the dashboard goes through `/api/job`. In the Kommandostand the `Wann` choice decides: `Jetzt` replaces the running job and the list, `Danach` appends; Stopp of a bot drops its list, Alle stopp (owner only) everything. A guest viewer (MidariBread) can only order mine, chop, goto, guard, homebed, graves and stop her own bots there. Replies go to whoever gave the last order. Failure
reasons are German for about 15 common cases (`owner.germanReason`), rare ones stay English.
With a chest set, a job with fewer than 4 free slots walks there, stores everything except tools, armour, food, 6 cobblestone (`TOOL_STOCK`) and the keep list
(sticks, planks, coal, charcoal, torches, crafting table and furnace **are** stored: `KEEP_RE` does not apply to own deposits;
`behalte 8 stick` / `behalte 8 oak_planks` keep what a replacement pickaxe needs, `ensureTool`/`replacePickaxe`: 2 sticks plus 3 planks or 3 cobblestone, a crafting table, logs chopped when none are carried), walks back and continues; a full
chest falls back to any chest or barrel within 2 blocks, else `Kiste voll`. Nothing is fetched back out of it yet, except sticks for `handel`. `lagern` without a chest: `Problem: lagern: keine Kiste zugewiesen`.
`kiste x y z` needs the block loaded (`zu weit weg` otherwise); `kiste` alone can fail with `schau auf eine Kiste` although
the player looks at one: use the coordinates. Per bot `STATE_DIR/prefs.json` holds chest, keep list and verbose. The queue
is not persisted as such: `keptOf` keeps the running job only if it is a `KEEP` job, plus everything from the first `KEEP` job on (mine, chop, guard, build, excavate ...); those come back silently after a worker restart (no `start:`/`fertig:`), shorter orders ahead of them are lost.

Building words (`app/misa.js`): `ecke` notes the block she stands on as corner 1, the next as corner 2 (then 1 again);
`abbau` removes everything between the corners except containers (up to 32 x 32 x 24, top down); `bau <name> [90|180|270]`
builds `<name>.litematic` from the dashboard's schematics with its origin on her block, material from the chests and
barrels within 8 blocks of her. Both are refused unless the whole box lies inside an area that names the bot
(`PROTECTED_AREAS` entry `x1,z1,x2,z2@MisaBot`; several bots `@a+b`) and touches no area that does not. A bot holds
only the areas that do not name it, so a trading hall added to `PROTECTED_AREAS` without `@` stays closed to
everyone. `bau` never clears other people's blocks (`clearAll` is off): `abbau` the spot first.

`EM_Trader` sells sticks in Misa's hall, built into `app/trade.js` (`TRADE_HALLS={"misa":{}}`; another hall would be
`{"name": {"hall": {x1,y1,z1,x2,y2,z2}, "stores": [{x,y,z}], "sticks": [{x,y,z}]}}`): x -32..-14, y 60..70, z -132..-88,
three floors (y 63, 66, 69) with 16 villagers on each side and chests in the middle. 64 of the 96 villagers are fletchers
that buy sticks (32 sticks for one emerald, 16 trades per fill). The 60 stick chests are on the lower two floors (x -22
y 63/64, x -24 y 66/67); the top floor's chests hold other goods. The flow: start at the deposit chest (`-25 69 -95`, then
`-27 69 -95`), fill the inventory from chest to chest, trade until under a stack of sticks is left, craft emerald blocks
at the crafting table (`-24 69 -95`), store them, go again. Empty stick chests end in a wait
(`the stick chests are empty, waiting for a refill`), so the stock in the chests is the real limit: a full day takes
about 1500 trades, or 48000 sticks.

`TRADE_SCHEDULE=EM_Trader=misa@mon,tue,wed,thu,fri,sat,sun/18:00+60` (daily, Europe/Vienna; several entries with `;`) gives it
the job at the start and stops it after the minutes; a hub restart inside the window resumes it; at the window end a running trade is stopped (`stop` also drops the queue behind it); otherwise the queued `trade` entries are removed; the orders players gave meanwhile stay. If the bot is running another job, that one is not touched. A manual trade job outside the window is left alone. The old box `166,409,181,427` in `PROTECTED_AREAS` is another place, not this hall.
`TRADE_HALLS` also goes to every worker in the hub's welcome message so a chat `handel` works on any bot (its own hall, else
`misa`); a host without `TRADE_HALLS` refuses `handel`. So a new guest worker's bots can also take the hall's sticks and bank into
their own chest: consider that before adding a guest worker. A chat `handel` on a bot with a supply chest that finds the stick chests empty may fetch logs from the supply chest (a long walk to the base).

Restock, measured 2026-11-03 from the villagers' `LastRestock` and `RestocksToday` (Paper 26.2; tick 0 is `time query day`):

- **Morning wave:** all 64 fletchers refill within one second at day tick 2008 to 2028, every 24000 ticks (20 minutes).
- **Extra refills:** a villager that was traded with refills up to twice more until day tick 9000: the first at the next
  workstation check (at least 600 ticks after the wave), the second at least 2420 ticks later.
- **After tick 9000:** nothing until the next morning. A villager sold out then waits for the wave.

So one Minecraft day offers up to 3072 trades and the bot makes about 1500 (1.3 per second). It waits only when every
villager is sold out, and then by the game's clock (`soldOutUntil` in `app/trade.js`), not by a fixed time. The prices stay
at 32 sticks: all 64 fletchers had a demand between -34208 and -24324 on 2026-11-03, far below where the price would rise.

Stick supply, measured 2026-11-03 over 100 s (the 8 minutes before agree): 126 sticks per minute reach the chests through
the hoppers under the floors (x -24 y 68 and x -22 y 65, both flowing north). The upper line starts on the top floor around
`-23 69 -94`; the farm behind it was not traced, and nearly nothing arrived between 04:29 and about 05:41 for a reason not
known. The numbers that follow from it:

| What | Sticks | Emerald blocks |
| --- | --- | --- |
| One hour of production | 7560 | 26 |
| 24 hours of production | 181000 | 630 |
| The bot's 60 minutes (about 2500 sticks per minute) | up to 150000 | 520 |
| The 60 chests when full (after almost 14 hours) | 103680 | 360 |

One window a day stops at about 385 blocks, because the chests are full before the next one and the hoppers back up. Two
windows 12 hours apart, 40 minutes each, would sell all of it; `TRADE_SCHEDULE` still has the one window. A hopper moves at most
150 items per minute, so more production than that needs a second line.

`GUEST_BOTS` keeps them out of the keeper, board, plan, agent and help jobs, and their worker gets no supply chest (no
rearm from the owner's chest). Protected areas still apply (no bot digs the main base or the owner's other areas).
MidariBread gets no dashboard: a Tailscale login there is full admin (RCON console). The owner can still stop them
(`alle alles stopp` in chat, or the main dashboard's "⏹ Alle" button; plain `stopp` only ends one bot's running job and its list goes on). Deploying adds a name to BotGate, which restarts Velocity: ship it when nobody plays. After a rename the
inventory stays with the old name and the skin must be set again from the Velocity console:
`skin set shopkeeper EM_Trader` once the bot is online.

## In the game: sidebar, replies (2026-11-02), the menus are the Kommandostand (below)

Spec: `docs/specs/2026-11-02-ingame-bots.md` (its Findings hold the verified console facts). Code: `app/ingame.js`
(`Ingame`: sidebar, replies, the "fertig" line), reply path in `app/bots.js`.

- Sidebar (opt-in, off by default since 2026-11-03: the owner wants nothing on the HUD): at start the hub creates team
  `mcbots` (color aqua) and objective `mcbots` (`numberformat blank`) shown on `sidebar.team.aqua`, but joins nobody.
  Every 5 s it pushes one line per bot (name + activity; gray idle/offline, dark_red dead, red recent error, white
  working; max 15, guests dropped last). On for one player: `/team join mcbots <name>` (off: `/team leave <name>`); the
  Kommandostand's Ziele screen has both as "Seitenleiste an" and "Seitenleiste aus". Chat stays quiet: only replies to a player's own orders are told
  (`broadcast-rcon-to-ops = false` in nix-minecraft.nix keeps the hub's RCON traffic out of the ops' chat; deaths are not
  announced).
- Replies: `tellraw <viewer> [bot] text`, coalesced per viewer+bot (2 s). Bots do not `/tell` any more: Paper rejects an
  unsigned `/tell` from an offline-mode bot ("Received unsigned command packet ... requires signable arguments";
  `enforce-secure-profile` stays on). A runner emits event kind `say` with text `"<player>: <text>"` and the hub turns it
  into `tellraw`. Deaths go to every viewer. Chat orders ("MisaBot komm") work as before.
## Kommandostand (2026-11-04)

The in-game control: `/bots` or Shift + F opens vanilla dialogs (Lagebild first); spec `docs/specs/2026-11-04-kommandostand.md`.
The v1 chest menus (CommandPanels `/bots`, `botmenu`) and the `pa data` push and inbox are gone.

- Parts: the Paper plugin `BotUi` (`minecraft/botui/`, built by Nix, linked as `plugins/BotUi.jar` on the main server only, never the
  sandbox) is a bridge on `127.0.0.1:8101`; the hub (`app/botui.js`, `botui-screens.js`, `botui-jobs.js`) writes every screen and
  validates every click. Token: `rcon.password` of the main server (the hub gets it as `RCON_PASSWORD` from seed.env). The container reaches the
  plugin as `BOTUI_URL=http://10.250.77.1:8101` through the socket proxy `mc-bridge-botui` (same firewall rule as RCON and the map).
- Who: `INGAME_VIEWERS="fancy8869=*;MidariBread=MisaBot,EM_Trader"`; anyone else gets "Nicht freigeschaltet". Empty `BOTUI_URL` switches the
  whole thing off; the bots do not care.
- Two worlds: with `MC_VHOST` on the hub, every bot but `GUEST_BOTS` and `MAIN_BOTS` plays in the sandbox, while viewers play on main.
  `MAIN_BOTS` (bot19, owner 2026-11-04; set `mainServer` on its worker too) are the owner's on main: they move on orders only (no keeper,
  board or help job). The screens mark the others "Sandbox" and list them last. A free pick (`Erster freier`, `Alle meine`) takes only bots
  on main and, for the owner, none of a guest's; a named sandbox bot takes no job with a place, since those coordinates are another spot in
  another world. They are off the map, and `Bedarf` and `Ziele` say "Sandbox", because that is where the keeper then works.
- Shipping: the deploy itself restarts `minecraft-server-paper` (nix-minecraft restarts a server whose symlink set changed) and mcbots, which
  kicks players: run the warn script from AGENTS.md first and deploy when nobody plays. The old `bots.yml` and `botmenu.yml` are removed in
  Paper's start-pre (`extraStartPre`, before CommandPanels loads) and again by `minecraft-panels`; both lines are one-time cleanup and can go
  after the first restart with this change.
- The "fertig" line is armed per bot when a viewer orders in the Kommandostand, so it can fire for the end of another job on that bot.
- Troubleshooting: `/bots` says the hub is unreachable -> `docker logs mcbots | grep botui` (one line per outage), then on the lab
  `curl -s -H "Authorization: Bearer $(grep ^rcon.password /srv/minecraft/paper/server.properties | cut -d= -f2)" 127.0.0.1:8101/events?since=0`
  (401 = token mismatch, refused = plugin not loaded or port taken: look for "cannot bind" in the Paper log, BotUi disables itself then)
  and `systemctl restart mc-bridge-botui.socket` after a port change. Nothing happens on Shift + F: the player is not a viewer.
- Test stand without a server of the lab: `tools/botui-stand/stand.sh up` (local Paper on 127.0.0.1:25599, token "stand-token"), the e2e scripts beside it.
- Block model: `WORLD_AREA="x,z,radius"` (blocks, e.g. `-270,-20,320`, radius at most 1024; needs `BOTUI_URL` and `STATE_DIR`) makes the hub pull the plugin's
  chunk sections into `STATE_DIR/world` (`app/worldmodel.js`) and serve them, behind the dashboard login, as `GET /api/world/{sections,changes,blocks,height,materials,mobs,sample,stats}`;
  `/api/state` carries `worldSeq`. Off by default: unset, every route answers 503 `{"error":"world model is off"}`. Blocks the hub changes over RCON
  (`fill`, `setblock` with absolute coordinates) are re-read at once; `/api/debug` also shows `loopDelayMs` (event-loop delay, last full minute).
  Wiping the hub's world store (`STATE_DIR/world`) needs a Paper restart too: the plugin only resends sections whose hash changed.
- One view: the dashboard is one live 3D view with a bottom bar (🤖 Bots / 🏰 Plan / ☰ Mehr). The world comes from the block model (`/api/world/sections` + `/api/world/changes`) in a Web Worker; bots and players come from `/ws`. Each schematic project's plan shows built/missing/wrong/unknown via `GET /api/plan/status?bot=<name>` or `?file=<f>&origin=x,y,z`; the old view-only plan viewer lives on as 🏰 → „Datei ansehen“. Underground: a tap on a bot's row in the 🤖 sheet sets the height cut by itself (Höhe = the bot's block + 1) when at least 3 drawn non-leaves blocks lie 2 to 9 blocks above its feet, and the camera goes down with the cut; the chip „🟥 N lose Erde“ counts dirt blocks with at most one drawn side neighbour (shown red, a tap switches the red off).
  Local stand (real hub, fake plugin, fake bots, one plan): `NODE_PATH=$(ls -dt /nix/store/*-mcbots-0.1.0/lib/node_modules/mcbots/node_modules | head -1) node tools/oneview-stand/stand.js`, then `node tools/oneview-stand/check.js [--out <dir>]` (headless Chromium checks and screenshots).

### Bot control phase 1 (2026-11-06): staff, Wenn frei, alerts, upload, alive

Spec `docs/superpowers/specs/2026-11-06-bot-control-design.md`, plan `docs/superpowers/plans/2026-11-06-bot-control-phase1.md`.

- Zauberstab: a stick with PDC `botui:staff`, from `/zauberstab` or the Lagebild button (viewers only; the stick carries no rights).
  Right-click emits `open` with the gaze (block, and `entity` from `getTargetEntity(32)`): aimed at a bot the viewer commands → that
  bot's screen; any other hit → Auftrag with `contextJobs` rows; nothing hit and no corner → Lagebild. Left-click emits `lage`.
  Shift + F sends the same `open`; `/bots` emits `lage` (always the Lagebild).
- Wenn frei (`app/idle.js`, `STATE_DIR/idle.json`): per bot one of holz, stein, wache, baumfarm, tiere, feld (keeper for the owner's bots). The
  minute sweep starts it after 60 s idle when the bot has no owner order, project, keeper work or board slice; `remember:false`, so it
  never becomes a standing order. A `stop` holds the bot's Wenn frei until its next order; Stop-all holds all. An idle job's end waits
  `ORDER_RETRY_MS`. Holds are in memory (a hub restart clears them).
- Meine Kiste: staff on a chest → `Als Kiste merken` (`setchest`, applied at enqueue, never queued, also on remote workers; coordinates
  must equal the viewer's gaze). After a top-level gathering job (mine, chop, get, shift, excavate, clear, treefarm, wheatfarm, hunt,
  produce, graves) with an empty queue the runner queues `deposit {own:true}` (`shouldEmpty`, `app/autoempty`-tested). Guests never fall
  back to the owner's supply chest.
- Far search (`app/farsearch.js`): when nothing free is in view (all protected, under the base, mined out) a non-shift job travels in
  hops of 96 blocks, one heading away from the base and protected boxes, ≤ 8 hops per search, ≤ 16 per run, 2 headings at most;
  progress `sucht weiter Richtung …` as an event and in `doing`. The full failure is "gave up" (retry after 4× `ORDER_RETRY_MS`).
  Deep rock (deepslate, tuff) down in its band first walks to the nearest spot any bot dug it at (49-192 blocks away,
  experience key `dig:<block>:x,y,z`, one per 16 dug blocks, shared through the hub); a spot found empty is left out.
  The keeper's jobs never search far (`noFar`, also over the worker link): bot1 walked 600 blocks north for 12 logs and died
  some 40 times at an ocean monument (main server 2026-11-09).
  `getItem` no longer learns a "no free … within" failure as a broken way (it used to block `mine:<item>` fleet-wide up to 24 h).
  Internal torch wood (`noFar`) stays local.
  Death spots (`app/graves.js`): a death within 32 blocks of one in the last 24 h sends no grave trip and resumes no job (one
  `alert`: "left the grave at …, N deaths there"); far searches avoid 64-block boxes around those spots. Per bot, in memory.
- Stress test (`tools/mcbots-report/`): before and after a deploy, `curl -s https://bandit-lab.tail7facc9.ts.net:8445/api/archive/events.jsonl
  > /tmp/ev.jsonl && node tools/mcbots-report/report.js /tmp/ev.jsonl --days 4`: done/fail/death per bot and day, the top fails
  (digits as #) and death cells (32 blocks). A fail that keeps its count after a deploy was not fixed.
- Alerts to the bot's owner (`app/ownalerts.js`): dead, stuck (No path / no progress), missing (`no way to get`), done (≥ 600 s), one
  per viewer|bot|kind per 10 min, via `ingame.say`. Join digest via `Ingame.tell` (one tellraw, ≤ 6 lines) from the quit time in
  `STATE_DIR/viewers.json`; no stored quit = no digest.
- Plan upload (`app/uploads.js`, `public/upload.html`): Lagebild `Bauplan hochladen` → one-time link (`UPLOAD_BASE`, default the
  dashboard URL) valid 10 min. Exactly `GET/POST /upload` skip the Tailscale-login allowlist; the token is the only gate there (GET peeks,
  a successful POST consumes, a failed one keeps it). ≤ 2 MB, ≤ 50 files per player, file `<player>-<name>.litematic`. Guests see shared
  plans plus their own. `parseLitematic` caps gunzip at 32 MiB and regions at 8 M cells (also for the dashboard upload). Misa's node needs
  `tcp:8445` on the lab in the tailnet policy.
- Alive (`app/alive.js`): an idle bot (no job, empty queue, not fighting, sheltering, dead or in a window) looks at the nearest player
  within 8 blocks every 250 ms, bows (500 ms sneak) once per approach to an owner within 3 blocks, steps one block aside from a player
  within 0.8 blocks onto a safe cell (no water, lava, fire, plates, tripwire, magma, cactus, campfire, berries, cobweb, powder snow).
- Movement counters (`app/counters.js`): bot screen `Wege/h: n Rücksetzer · n kein Weg · n fest` (per hour). Movement course in the
  sandbox: `tools/mcbots-parkour/`, results in `docs/runbooks/minecraft/movement-check.md`.

#### Picture menus (2026-11-06)

Spec `docs/superpowers/specs/2026-11-06-bot-menus-design.md`; old-dialog coverage in `docs/runbooks/minecraft/botui-coverage.md`.
Chest and hopper windows with item icons replace the text dialogs as the main surface (plugin `/menu`, `/actionbar`; the hub renders in
`app/botui-menus.js`, routes in `app/botui.js`). The staff now goes into the hand.

- Open: `/bots` or staff left click → overview `ov` (a head per bot with a health bar, a badge for its job, bottom row Alle: Stopp, Alle: Komm,
  Karte, Bauplan hochladen, Einstellungen). Staff right click on a bot, or a head → bot page `botm`.
- Bot page icons: lead Folg mir, ender pearl Komm her, sword Bewach diesen Ort, chest Einlagern, barrier Stopp, pickaxe Abbauen…, axe Holz holen,
  bricks Bauen…, sapling Baumfarm, carrot Tiere & Felder… (`farmm`, see Farms), clock Wenn frei… (`idlem`), hopper Kiste merken, barrel Inventar (`invm`), arrow Zurück. A glint marks the active job.
- Shift window `shiftm` (hopper, staff right click on a minable block opens it pre-filled): five slots Wer → Was → Wie viel (16/64/256/∞) → Wohin → Los.
  Was opens the block grid `gridm` (tabs, recently used first, pages); a log gives `shiftlogs` or `chop`, infinite gives `shift`/`shiftlogs`.
- Pointing: `Zeig drauf` (grid) and `Kiste merken` / Wohin close the menu and take the viewer's next staff right click as the answer (60 s,
  `PICK_MS`; actionbar hint; wrong target = flash, pick stays). A plugin restart ends a live pick.
- Staff right click on a chest → `chestm` (heads of the viewer's bots → `setchest`).
- Part 2a (2026-11-07): bot page crafting table Herstellen… (`craftm`, a chest look-alike: the 3×3 recipe, missing ingredients as grey
  panes, result click = 1 batch, shift = all; `craft` when the inventory covers it, else `get`), furnace Schmelzen… (`smeltm`, a real
  `MenuType.FURNACE` view: input, fuel, output preview; output click = 8, shift = all; `smelt` with input and fuel, else `get` of the
  result), chest minecart Holen… (`gridm` mode `get`: click = 16, shift = 64, for the page's bot). Sneak + staff right click on a crafting
  table or a furnace/blast furnace/smoker opens `craftm` / `smeltm`; a plain right click still uses the block. Recipe-book clicks on our
  views are cancelled (Paper `PlayerRecipeBookClickEvent`).
- Part 2b (2026-11-08): marks (sneak + staff on the ground = spot, again elsewhere = area; one store per viewer, 6 h; overview slot 47 `markclear` drops it with its ghost), Mehr… and
  Bewachen…/Hingehen… on the bot page, chest jobs (`chestjobs`, staff on a chest), staff on an animal (`huntm`), wheat or a spawner (`whom`),
  schematic grid `schemm` and the Platzieren ghost (blue `BlockDisplay` box follows the gaze, sneak + click rotates, click sets; plugin
  `/outline ghost/follow`, restart Paper), Bauen / Material sammeln (`buildm`), Bereich (`aream`: Ausheben, Abbauen, Schacht, Ausleuchten,
  Versiegeln; no ore mining from an area), Verzaubern (`enchm`, a fake table, bots do not grind XP), Karte (`kartem`) and Einstellungen
  (`zielm`) as menus. Dialogs left: `stopall`, `upload`, `ziele` sliders; any other saved screen name falls back to `ov`.
  Ledger: `botui-coverage.md`; test guides `docs/guides/{owner,misa}-test.de.html`.
- Menu items cannot be taken; the viewer is the Bukkit player, orders pass the same `VALIDATE`/`resolveBots` checks as before.

## Phone notifications

After an operator deploys this configuration, ntfy listens only on host loopback
(`127.0.0.1:2586`); `ntfy-https` serves it on the tailnet at
`https://bandit-lab.tail7facc9.ts.net:8447` (never Funnel). No public firewall
port is needed. Keep Tailscale connected on the phone.

1. Install the **ntfy** app from the phone's app store and allow notifications.
2. On bandit-lab, read the generated read-only login with this exact command:
   `sudo cat /var/lib/mcbots/ntfy/read-credentials`.
   Keep the password private; do not paste it into chat or commit it.
3. In ntfy's account/server settings, add the server URL above and the `phone`
   username/password. Add a subscription for topic **mcbots**, selecting that
   server (full topic URL: `https://bandit-lab.tail7facc9.ts.net:8447/mcbots`).
4. On Android, allow background operation/battery exemption for ntfy so its
   connection to the private server remains active. On iOS, the configured
   `upstream-base-url` sends wake-up poll requests through ntfy.sh/APNS; message
   content remains on this server and the phone fetches it over Tailscale.
   See [ntfy's iOS setup](https://docs.ntfy.sh/config/#ios-instant-notifications).

Messages cover deaths (with the reported cause), repeated failures/resting,
supply chest capacity and missing food/torches/pickaxes, completed shaft/room/
level/treefarm jobs, and worker processes absent for more than five minutes.
Minecraft reconnects alone do not trigger worker-loss notifications. Deaths
and worker loss use high priority; other messages use normal priority. The hub
limits each kind per bot to once in ten minutes and all publish attempts to
30 per rolling hour. Limits reset when the hub restarts; sends are best-effort.

Mute: use the subscription's **Mute notifications** setting in the ntfy app
(or disable that subscription's notifications in the phone settings). To turn
publishing off in a manual/laptop run, leave `NTFY_URL` or `NTFY_TOKEN` unset.
The lab hub gets its URL/topic declaratively and its token from a root-only
Docker environment file; workers never receive it.

`ntfy-seed` generates credentials once, atomically, in `/var/lib/mcbots/ntfy`
(mode 0700, files 0600), following the existing agent-token pattern. The native
ntfy service provisions two non-admin users into its StateDirectory auth DB,
`/var/lib/ntfy-sh/user.db`: `mcbots` can only write topic `mcbots`, and `phone`
can only read it. All other topic access, including anonymous access, is denied.
No credentials are stored in Git or SOPS. If Serve was not ready on first
activation, the operator can run `sudo systemctl restart ntfy-https` afterward.

## Dashboard

Open `https://bandit-lab.tail7facc9.ts.net:8445` from a tailnet device.
`tailscale serve` adds the header `Tailscale-User-Login`; the app answers 403 to
anything (HTTP or WebSocket) whose login is not in `ALLOWED_TS_LOGINS`
(`6FaNcY9@github`). POSTs and WebSocket upgrades also need a same-origin
`Origin`. Without `ALLOWED_TS_LOGINS` (laptop) the dashboard binds to
`127.0.0.1` only and refuses any other `DASHBOARD_HOST`.

![Dashboard on the local stage: two bots mining, queue, events, map](img/dashboard.png)

The map is at the top: terrain from BlueMap's low-res tiles (`GET /api/tile/<map>/<lod>/x<i>/z<j>.png`,
fetched server-side from `BLUEMAP_URL`, cached 5 min). Drag to move, wheel to zoom. Click a bot
(select it: map actions then go to that bot only; show card; centre; stop), a player (selected bot
or all bots: come, follow) or a spot (go here, at the surface height read from the tile).

**Markers** (stage 1 of `CONTROL-CENTRE-GOAL.md`): right-click or click a spot, "Add a marker here…",
name, kind (`supply`, `chest`, `site`, `home`, `afk`) and y (for a chest: the chest block's own height,
F3). Click a marker for its actions: chests (empty inventory here, re-arm, count), sites (work shift
for logs/stone/ores into the nearest chest marker, guard), AFK (park the bot, fighting off), go here;
move, rename, delete. The first overworld `supply` marker replaces `SUPPLY_CHEST` for all bots, the
hub and the keeper; the first `site` marker replaces `KEEPER_SITE`. Kept in `STATE_DIR/places.json`.
Laptop workers get the supply chest only when they connect.

Each bot card has an **In-game view** (also from the map menu): a 256x144 first-person picture (at most 150 ms of rendering per frame, at most one frame per 1 s or 4x its render time)
rendered on the server from the blocks the bot has loaded (`app/view.js`, `GET /api/view/<bot>.png`,
one frame per bot per 0.7 s, refreshed every second while open). Blocks are flat colours by name,
players blue and hostile mobs red boxes; no textures. Laptop workers (bot5) have no view yet.

**Settings** per bot (card, or map menu): fight hostile mobs on/off, fight range (2-16 blocks: a bot
with a sword or axe, two armour pieces and more than 12 health walks up to a hostile this close, so skeletons no
longer shoot it from afar; never to a creeper), retreat below
health, eat below food. `POST /api/settings {"bot": "bot1", "settings": {...}}` (same-origin JSON);
kept in `STATE_DIR/settings.json`, on the lab the named volume `mcbots-state` (the only mount the
`lab-mcbots` check allows). Worker bots (bot16-bot18, laptop bots) use the same card: the hub validates and
stores the settings, forwards them to the worker (`settings` frame, validated again there), and sends them
with every `welcome`, so a changed value reaches a worker that was away and survives a restart of either side.

**Guard** job: `guard {x, y, z, radius}` or `guard {player, radius}` (radius 4-48, default 16). Until
stopped, the bot fights every hostile within the radius of the spot or player and walks back when
all is quiet. Map menu: "guard this spot" / "guard <player>"; composer: "Guard a spot", "Guard a player".

**Combat precision**: every swing lands exactly when the weapon is fully charged (sword 0.65 s,
axe 1.03 s) and is a critical hit (jump, strike on the way down: x1.5 and the crit sparkles); with
a sword and two or more hostiles together it is a ground swing instead, so the sweep hits all of
them. Live: two zombies killed in about 10 s, no server pull-backs. No sprint or strafing: movement
is where Paper pulls bots back.

**Torches** (setting "place torches where it is dark", on by default): during `mine`, `chop` and
`shift`, where the block light at the bot's feet is below 7 and no torch is within 5 blocks, it puts a
torch on a wall at head height (floor if there is no wall). Out of torches with coal or charcoal in
the inventory: it crafts 4 (one try per 5 min).

**Ore heights**: an ore job first digs down (or up) into the ore's band (iron 0..40, copper 30..70,
coal 40..130, gold -30..-5, lapis -15..15, redstone/diamond -60..-45, emerald 100..250; 26.2 keeps
the 1.18 distribution), ores outside the band count 4 extra per level, and when nothing is left in
reach it tunnels 32 blocks sideways (up to 6 times) instead of failing. Live: `mine iron_ore 8`
from the surface, 11 raw iron in 153 s, ending at Y 32.

**Staying put and kitted**: a shift never works more than 64 blocks (horizontally) from its chest;
an unreachable block makes the bot skip the whole vein around it (4 blocks) for 5 min; armour in the
inventory goes on at once; a log job without an axe makes a stone or wooden one first.

**Sealing**: water or lava next to a target block is plugged first: the bot places a rubble block
(cobblestone, cobbled deepslate, dirt, granite, ...) against the target's face towards the fluid,
then mines the target; without rubble it skips the block. Live: water above a test ore sealed with
granite, ore mined in 16 s.

**Jobs survive restarts**: every 2 s the running and queued `shift`, `guard`, `mine` and `chop` jobs
are saved to `STATE_DIR/jobs.json` (a mine/chop with what is left of its count) and queued again
once each bot is back online after a restart or deploy (a bot away for more than 5 min starts
empty). Worker bots count too: each worker reports its own list in the status frame, the hub saves it and
queues it again when the worker is connected and its bot idle (a worker that kept playing through a hub
restart is not given the job twice). A worker restarted *alone* is handled by the hub, which still has the bot's last reported list: it queues the jobs again when the bot is online and idle, within 5 min of the worker's hello (a plain reconnect of a worker that kept playing is not given them twice; `Stop` forgets them). A shift whose bot is far from the chest (respawned at world spawn) walks back first.
A **double chest** stays shut when either half is covered, so a bot checks both halves and digs away scaffold (dirt, stone, cobblestone) on top of the other half too (found live 2026-10-10: a covered second half gave `windowOpen did not fire` on every deposit). The other half is the one block that `facing` and `type` point to (the `left` half's partner lies clockwise of `facing`, the `right` half's counter-clockwise: north-facing left at x, right at x+1); a neighbouring pair or a single chest is never touched.

**Forests**: log jobs search 128 blocks and a log shift may work 128 blocks from its chest (64 for
stone and ore); with nothing left the bot walks on to new ground. Where a log came off dirt or grass
the bot plants the matching sapling again (live: `replanted birch_sapling at ...`), so the forest
around the chest regrows. Long walks go in 48-block legs.

**Junk**: during ore and log jobs, with fewer than 4 free slots, the bot throws away cobblestone
(keeping one stack), cobbled deepslate, dirt, gravel, granite, diorite, andesite, tuff and the like
(not what the job is mining). Torches never hang on a block of the job's target type.

**Targets**: `mine`/`shift` of an ore also take its deepslate variant; ores are searched within 128
blocks (no anti-xray on the server, so bots see ores through stone), nearest first so a vein is
finished; stone and logs prefer blocks at or above the bot (2 extra cost per level down).

One card per bot: an activity line in plain words ("mining stone 6/40 near -94
66 -2", "walking to the supply chest to deposit", "idle - no job", "dead -
respawning", "offline - last seen 3 min ago"), a progress bar for jobs that
count (a work shift has no end, so no bar), health and food, the held tool with
its durability (red below 15 %), inventory summary with free slots, host
(`@bandit-lab`, `@laptop (remote worker)`), position, and the queue with an x
to remove a queued job. A "problem" line shows the last error with its age
(grey after 5 min); a death clears itself on respawn.

Each card has "Give a job" (job types with fields; coordinates start at the
supply chest; "Run now" replaces the running job and the queue, "Queue" adds
behind it, "Stop" clears both). "Stop all" in the header and "Give the same job
to several bots" (select bots, none = all) work on many bots. "Come to me" uses
the player name typed into "your player name". The map shows bots, players,
mobs, chests/ores, claimed blocks (orange), the supply chest and the protected
areas (zoom with the wheel). "Advanced: debug" is the panel described below.

### Managing from the dashboard (phone friendly)

All write endpoints below are for humans only (same-origin JSON POST behind the Tailscale login
check, `TRUSTED_PROXIES` rule unchanged).

A job given on the dashboard (`POST /api/job`) is the owner's order: until that
job finishes, or the owner stops or replaces it, it is kept (also while it waits to be resumed after a restart). A failure
does not end it: once a minute an order whose bot is online and idle starts again, 5 min after a failure (20 min
after `gave up ... (died 4 times)`) and right after a restart, event `the owner's <type> order goes on` (one exploded project chest had ended two orders, and the agents
then sent bot1 out at night 806 times in 17 h: 17 deaths, 2026-10-17). The open order per bot (type and args)
is kept in `STATE_DIR/owner-orders.json`; a dashboard Stop clears it. A body with `"remember": false` (botchef's
one-off orders) runs the job once and leaves the standing order and the project as they were; with `"replace": true`
it replaces the running job, which its standing order or project starts again afterwards. A hub restart can still
resume a one-off from `jobs.json`.
The same failure again (numbers masked) doubles the wait each time, 5, 10, 20, 40, then 60 min at most, for orders
and projects alike; the third one in a row is an `alert` event (`its <type> order failed 3 times the same way ...`).
A new order, a finish or a project's end starts the count over (`orderloop.failStreak`; EM_Trader's full inventory and
bot19 in a hole each failed every 6-7 min for days, 2026-11-11).

- **Projects** (`POST /api/project {bot, action: pause|resume|stop}`): one row per bot with a
  shaft/excavate/level/seal/rim/treefarm/homebed/build/grave job running, queued or remembered, with progress.
  The server remembers each bot's last project and its validated arguments in `STATE_DIR/projects.json`
  (any `/api/job` without `"remember": false` notes it; a stop marks it paused). Pause keeps it, Resume queues
  the *last project given to that bot* again, Stop forgets it. Pausing a *running* project is a bot stop, so that bot's queue
  goes too; a merely queued project is removed alone.
- **Quick actions** in every bot card: Stop, Home (`goto` the supply chest), Come to me (the "your player
  name" field), Rearm, Home bed (+ slot field, 0..13;
  blank = by crew order), and a job picker (any job type, arguments as JSON, validated by `VALIDATE`).
  There is no Graves button: the graves feature only queues a grave job at a death and keeps no list.
- **Supply chest** panel: the last count (age, who, free slots, contents) and warnings: full (< 4 free
  slots), no food, no torches/coal, no pickaxes, no saplings. "Count it" sends an idle bot. When the chest
  turns full one ntfy message goes out (once per fill). Free slots come from `chest.inventoryStart`
  minus the stacks in it; an older worker that does not send them shows no "full" warning.

### Events and `GET /api/events`

The Events panel lists the last 200 events (job started / finished / failed /
stopped, death (with the cause from Paper's death message when it arrived in the
5 s before, e.g. `died at -278 46 -168: fell from a high place`), respawn, deposit, a bot skipping blocks another bot holds,
joined/left the game, a worker connecting or going offline). They live in a ring
buffer in the hub process (`app/events.js`, lost on restart); `GET
/api/events?since=<id>` returns `{lastId, events: [{id, t, bot, kind, text}]}`
with ids above `since`. Workers send theirs with their status frames; the hub
keeps only events for the worker's own bots, with a known kind and at most 200
characters.

**Archive** (2026-10-15, for later evaluation and training): every event also goes to
`STATE_DIR/archive/events.jsonl` as `{server_session, event}`, and every 30 s every bot's `/api/state`
entry (position, health, food, job, activity, inventory, worn armour) to `states.jsonl` as `{server_session,
t, bots}`. At 50 MB a file becomes `.1` and the `.1` before it is kept as `.<ms>`; nothing is deleted, as
with the demonstration and block logs and the agents' `decisions.jsonl`. `GET /api/archive` lists the
files with their sizes, `GET /api/archive/<name>` returns one (human dashboard path only, never the agent
bearer), for example
`curl -s https://bandit-lab.tail7facc9.ts.net:8445/api/archive/events.jsonl > events.jsonl`.

Two event texts are read by the lead agent: a `build` or `excavate` that found nothing to do ends
`finished: ... - already complete (0 s)`, and a deposit names what went in (`deposited 64
cobblestone, 12 coal at the supply chest`, biggest four kinds). `/api/state` carries the supply
chest as the last bot saw it, `world.stock: {items, by, age}` (null before the first count).

The page's Content-Security-Policy allows exactly its own inline script and
style by hash (`default-src 'none'`, `connect-src 'self'`): no CDN, no other
origin. A change to the page changes the hashes automatically.

### Debug panel and `GET /api/debug`

The "Debug" section on the dashboard (collapsed by default; polls every 2 s while
open) shows per bot: how often the server pulled the bot back in the last 30 s
(red from 10), the current job step with its running time, pathfinder and
physics state (on ground, wall contact, velocity, pressed keys), the last error
with its age, and the last 30 s of positions as a small track. "Copy
/api/debug JSON" copies the same data for a bug report.

`GET /api/debug` returns `{generatedAt, windowS, bots: [{name, online, pos,
dimension, job{type,args,status,progress,runningS}, queue, combat, physics,
pathfinder, positions[{agoS,x,y,z}], corrections{total,last30s,lastAgoS},
lastError{message,agoS}}]}`. It sits behind the same login check as the rest of
the dashboard. Positions are sampled every 500 ms (rounded to 0.01) and kept for
30 s. The bot cards also show "pulled back N x in 30 s" when it is not zero.

`GET /api/scaffold` (same login) returns per bot `{pillars: [[x,y,z,block]], stray: [[x,y,z,block,tries]]}`, the scaffold cells it still has to dig back (the snapshot's `scaffold` counts them); a worker bot's come from its `.scaffold-<name>.json` in the schematics folder, up to 10 s old.

### Server mobs: `GET /api/world/mobs` (danger map)

The plugin samples the mobs of every entity-ticking chunk (the ones a player or bot keeps loaded) and the hub cuts that
sample to a box (same login as the rest of `/api/world/*`):

```bash
curl -s 'http://127.0.0.1:8095/api/world/mobs?x1=-300&y1=-64&z1=-60&x2=-250&y2=100&z2=-20&class=hostile,neutral' | jq '{age_ms, covered: (.covered | {sampled, total}), mobs: [.mobs[] | {type, x, y, z}]}'
```

Answer: `{mobs: [{id, type, class, danger, x, y, z}], age_ms, source: "server", covered: {sampled, total, chunks_missing: [[cx, cz], …]}, dropped}`.
`class` is `hostile`, `neutral` and/or `passive` (comma list; unknown name 400); `danger` is set for the neutral kinds that still
attack a bot (enderman, spiders), so go/no-go checks use `class=hostile,neutral`. A box side over 512 blocks in x or z is 413, a plugin that does not answer 502.

- **`covered.total > covered.sampled` means unknown, not safe.** An empty `mobs` only says "none seen" for the chunks that were sampled; `chunks_missing` lists the others.
- `age_ms` is the sample's age; the hub reuses one for 1 s. Older than 3 s (or no pass finished since the plugin started, `age_ms: null`) the answer is `mobs: []`, `sampled: 0` and every chunk missing.
- `dropped > 0` means the plugin's sample was cut at 2000 mobs (hostiles first, then nearest to a player): the answer is incomplete, like a missing chunk.
- At most 2000 mobs, in the plugin's order. `brief=1` is the view's form: gzipped, without `chunks_missing`.

### Discord: `/api/remote/` (2026-11-11)

The Discord admin bot (`services/discord-admin`, the owner's `/bots status | stopp | weiter` in `#bot-kommando`) has
its own door, `app/remote.js`, outside the login allowlist: `Authorization: Bearer <token>` and three routes, nothing
else of the API. `GET /api/remote/fleet` returns `{bots: [{name, online, job, queued, paused}]}` (`paused`: the type
of a paused project). `POST /api/remote/stop {"bot": "bot2"}` is the dashboard's Stop, without `bot` its Stop all.
`POST /api/remote/resume` queues paused projects again, one bot's or all (`no paused project` otherwise; a running
project is never queued twice). Token: `mcbots-seed` derives it from the worker token
(`sha256("mcbots-remote:<shared token>")`), hands it to the hub as `REMOTE_TOKEN` and to the bot as
`/run/mcbots/remote-token`; no token, no door. A request Tailscale Serve forwarded (`X-Forwarded-For`) or one from
outside `TRUSTED_PROXIES` is refused even with the token. Every use, and every refusal of a tried token, is in the hub log
under `[remote]`. Check on the lab: `journalctl -u docker-mcbots | grep remote`.

## 3D map and box orders

Dashboard panel "3D map and box orders" (closed by default; the vendored three.js `app/public/vendor/three.min.js`, r159, MIT, is fetched only when you press Load, and the CSP allows scripts from the app itself).

1. Pick an area (shaft, base, room, treefarm, wheat: the base boxes from `plan-config.js`, or "custom"), press **Load**. `GET /api/voxels?x1..z2` reads the blocks with `bot.blockAt` from the hub's online overworld bot nearest to the box centre and sends only visible blocks (a solid next to air, water, glass, leaves or a plant; a fluid only where it meets air; `app/voxels.js`). Limits: 80 x 80 columns, 200 high, 600000 cells, y -64..319. Unloaded chunks come back empty and are counted in the status line. The read is synchronous (about a second for a full box).
2. Drag to orbit, right-drag or shift-drag to pan, wheel or pinch to zoom. The y sliders, the cutaway slider (hides the southern part) and the rock/fluid toggles thin the view; cyan outlines are the plan areas, red the protected areas.
3. Click a block for corner A, another for corner B (a third click starts over); the six numbers can be edited by hand. Choose the job (excavate, seal, shaft, level, treefarm, wheatfarm, tidy), the bot (online bots, marked agent bot / plan roster) and read the exact job line before **Send** (`POST /api/job`; the server's answer or error appears below). Mapping: excavate and seal take the box; shaft and level take x/z with `top` = box top and `bottom` / `y` = box bottom; the farms take x/z; tidy takes the centre at the box's lowest y and a radius from its size.

Limits: bots running in a worker process (bot16-18 etc.) cannot be read, only the hub's own bots can; there is no hub RPC for chunks. The endpoint is human-only (an agent bearer gets 403). Needs WebGL; without it the panel reports the error and the rest of the dashboard is unaffected.

## Hub: bots on other machines (laptop bot5)

The lab app is also the hub. A worker on another machine runs its own bots
(Mineflayer on that machine, joining Velocity from its tailnet address) and
reports to the hub; the dashboard then lists them next to bot1..bot4 and bot10 with host,
online state and last-seen, sends their jobs, and the hub decides every block
reservation so lab and laptop bots never dig the same block.

```bash
nix run .#mcbots-worker -- bot5          # on the laptop; Ctrl-C stops the bot
```

- Names must match BotGate (`bot5`..`bot99`) and not be one of the lab's
  `BOT_NAMES`. The laptop is admitted by its tailnet address as before.
- Wiring: the container publishes the worker port on `127.0.0.1:8096`;
  `mcbots-https` exposes it with `tailscale serve --https=8446` (tailnet only,
  never Funnel). The port serves nothing but the WebSocket upgrade on `/worker`
  and needs `Authorization: Bearer <token>`; everything else is 404. The
  dashboard (8445) stays limited to `ALLOWED_TS_LOGINS` and has no worker route.
- Token: sops secret `mcbots-worker-token` in `secrets/lab.yaml` and
  `secrets/bandit.yaml` (same value). The lab hands it to the container through
  `/run/mcbots/seed.env` (never the plain environment); the laptop reads
  `/run/secrets/mcbots-worker-token` (`nixos/secrets-workstation.nix`, owner
  `vino`, 0400; needs one `nrs` after the first pull). Rotate by setting both
  keys again, deploying the lab, `sudo systemctl restart mcbots-seed docker-mcbots`
  and `nrs` on the laptop.
- Lab workers: each worker container has its own credential, `sha256("mcbots-worker:<label>:<shared token>")` (written by `mcbots-seed` to `/run/mcbots/worker-<label>.env`; the hub derives the same from `HUB_WORKERS` in `default.nix`). It may run only the names listed for its label; the shared token (laptops) may run every other remote name, never a lab worker's. Refusal: `bot16 may not be run with this worker credential` / `... belong to a lab worker` (4003), also right after a hub restart. Laptop workers still share one credential.
- Names: a bot name belongs to the worker that first announced it, until the hub restarts. A worker is known by `wid` (an HMAC of its login seed, so it needs that seed; a worker without `wid` is known by its host label). Another worker holding the token is refused (`bot12 is taken by another worker`, close code 4003) instead of replacing the owner; the owner reconnects freely and takes a stale socket over. To hand a name to another machine, restart the hub (deploy).
- What a worker may do: act only for the names in its hello, claim at most 8
  blocks per bot, report mobs/blocks/status. Everything it sends is
  re-validated and size-capped on the hub (`hub.js`). Jobs go the other way
  and are validated on the hub first, then again on the worker.
- Reservations: the hub's `WorldModel` is the only table. A worker asks per
  block (about one tailnet round trip) before it digs; if the hub is
  unreachable it refuses ("hub unreachable: not digging without block
  reservations") instead of guessing. Claims of a worker that disconnects are
  freed at once; otherwise they expire after 2 min.
- Offline: a worker that disconnects (or goes silent for 30 s) stays in the
  list as offline with its last-seen time. `Stop` for "all" skips absent
  workers; naming an absent bot is an error. A worker keeps its bots playing
  while the hub is away and reconnects with back-off (1 s .. 30 s).
- Protected areas and the supply chest come from the hub (`welcome`), so the
  laptop needs no copy of them.
- Troubleshooting: `HTTP 401` = wrong or missing token; `HTTP 404` on
  `/worker` = old image or Serve not published (`tailscale serve status`, then
  `sudo systemctl restart mcbots-https`); hub log lines start with `[hub]`
  (`sudo docker logs --tail 50 mcbots | grep '\[hub\]'`).

## Laptop (stand-alone, without the hub)

```bash
BOT_NAMES=bot5,bot6 MC_HOST=100.125.161.81 nix run .#mcbots
# dashboard: http://127.0.0.1:8095
```

Other variables: `MC_PORT` (25565), `DASHBOARD_PORT` (8095). Use at most the
names not used by the lab. Ctrl-C quits the bots cleanly.

## Shared map and combat

All bots in a process share one world model (`app/world.js`), shown on the
dashboard radar and served by `GET /api/state` (`bots`, `world`,
`protectedAreas`; also `GET /api/world`) and over the WebSocket.

- Players: BlueMap `/maps/<map>/live/players.json` for `world`,
  `world_the_nether`, `world_the_end`, polled every 2 s (`BLUEMAP_URL`; empty
  disables). Players hidden from BlueMap are not seen. If BlueMap fails, the
  radar shows "unavailable" and bots fall back to entity tracking.
- Hostile mobs seen by any bot (30 s, at most 200), chests/barrels and
  diamond/emerald/ancient debris ore within 32 blocks of a bot (10 min, at most
  100). A bot waits up to 10 s before walking to or mining at a spot with a
  reported hostile within 8 blocks, then goes anyway.
- Access: BlueMap listens on the `minecraft` container; the bots container
  joins the `minecraft` network to read it. Paper there has `velocity.enabled`
  and rejects logins without Velocity's forwarding secret (config-derived, not
  tested at runtime); the container has no mounts or capabilities. It can also
  reach Paper's RCON port 25575 there (password in its own environment, used by the Server panel).
- `come`/`follow`: when the player is not tracked, the bot walks toward the
  BlueMap position (same dimension only; otherwise the job fails) and switches
  to the live player once visible. `come` allows 90 s plus 1 s per block of
  distance, at most 10 min.
- **Air** (`app/combat.js`, before anything else): with its head in water (eye block water, kelp, seagrass or
  waterlogged) and its own air (`bot.ownAir`, read from its own entity metadata: mineflayer's `oxygenLevel` takes
  any entity's air) at 12 of 20 or less (about 6 s left) the bot
  drops its job and surfaces: straight up where open water reaches the air, else the pathfinder takes it to the
  nearest air above its feet; at 18 it goes on (dashboard `surfacing for air`, debug `physics.air`). 6 drownings in
  a day before (2026-10-17); sandbox: 75 s idle at the bottom of an 8-deep pool, full health.
- **Shield** (`app/combat.js`, `app/gear.js`): iron gear brings a shield right after the sword (1 ingot, 6 planks),
  worn in the off-hand (a totem keeps that slot). In a close fight it goes up right after each swing and down for
  the next one (it counts after 5 ticks, so it guards most of a sword's 0.65 s), facing the target; it comes down
  when nothing hostile is within 6 blocks, to eat, and to surface for air (and in a creeper duel). It is no armour
  for fit(). Sandbox 2026-10-17, iron sword, no armour, normal: 3 zombies all killed at lowest
  health 8 and 11 (the shield took 30 damage) against death without it; 2 skeletons about the same either way.
- Combat (`app/combat.js`, every 500 ms): hostile mobs only, never players or
  animals. A hostile within 5 blocks is attacked with the best sword/axe in the
  inventory (swords before axes). The server takes a hit from up to 6 blocks, eye to hitbox (its interaction range
  3 plus 3 for lag: bot50 hit a still creeper from 6.0 blocks, not 6.5), so a bot strikes from 5, out of a zombie's
  reach. A hunting bot follows its mob at 3 blocks.
- **Fight or keep away** (`app/odds.js`): the bot works out what clearing the hostiles it sees (24 blocks) that can get at it would cost (a wall counts only from 5 blocks out, and not for a kind that just hit it):
  nearest first, each killed in its health over the weapon's damage times speed; a zombie hits once it has walked up,
  an archer from the start, half the hits each could land, after armour (the vanilla formula). It fights while the
  expected loss leaves more than 6 health, else, once one is within 16 blocks, it kites (melee) or walks off (archers, until 20 blocks away); `retreatHealth` stays a floor.
  With no mob in sight `fit()` (hunting, night and grave jobs) asks the same against a usual night, two zombies and a
  skeleton: only full iron with an iron sword passes at full health. Creepers keep their own kiting. Arena check
  2026-10-18 (iron sword, 3 zombies / 2 skeletons, unarmoured vs iron): the verdicts matched what the bot lost.
- Creepers (`duel()`): a fit bot kites every creeper within 6 blocks, tick by tick: it faces them and walks
  backwards (away from all of them, a step only onto ground at most 2 down and no fluid) while the nearest is closer
  than 5 or one hisses within 7, and strikes the nearest whenever the sword is ready and it is within 5.5 (no crit
  jump; a zombie in reach gets a hit meanwhile). A creeper lights within 3 blocks of its target; each hit knocks it
  back a block and it takes about 5 s to kill. The duel lasts while they come (at most 60 s); one that stays out of
  reach for 8 s is left alone for 2 minutes unless it comes within 6. An unfit bot backs away as before. Backing off
  alone let a creeper blow up the iron farm's material chest beside bot1 (main server 2026-10-17). Sandbox, iron
  armour and sword, 3 creepers at a time, three rounds: lowest health 19-20, no explosion, 6 of 9 killed (the rest
  wandered off); 3 zombies lowest 18, 2 skeletons 19; without armour 3 zombies lowest 4 (it died there before).
- Endermen, piglins, wardens, the wither/dragon, ghasts and breezes
  are never attacked. Below 8 health the bot retreats from hostiles within 16
  blocks until health is 12; its job pauses and resumes afterwards. Food below
  15 is eaten when nothing hostile is near, and a hurt bot (health below 20) eats
  already below food 18, because health only regenerates at food 18 or more
  (not raw chicken, rotten flesh, spider eyes, pufferfish, poisonous potatoes,
  golden apples).
  Defending inside `PROTECTED_AREAS` is allowed.

Dashboard radar: top-down, north up, centred on any bot or BlueMap player,
zoom by slider or wheel; shows bots, players, hostiles (fading), chests/ores
and the protected boxes (overworld only).

## Jobs

Each bot runs its queue one job at a time. Chat is never read as a command.

| Job | Arguments | Notes |
| --- | --- | --- |
| `goto` | x y z | walks within 1 block; gives up after 90 s; waits briefly if a hostile is reported at the target |
| `follow` | player | until `stop`; uses the BlueMap position when the player is not tracked; fails if the player is in another dimension or not on the map |
| `come` | player | walks to the player (BlueMap position when far); 90 s + 1 s/block, max 10 min |
| `mine` | block, count | `mine iron_ore 8`; nearest block within 64, best tool is equipped |
| `chop` | count | any `*_log` within 64 blocks |
| `shift` | block (or `logs`), x y z | work shift until stopped: mine/chop and deposit into the chest at x y z when full; stays within 64 blocks of it |
| `guard` | x y z or player, radius | fight hostiles within radius (4-48, default 16) until stopped |
| `craft` | item, count | crafts up to 64, making a crafting table first when needed |
| `smelt` | item, count | smelts up to 64 of an input such as `raw_iron` |
| `build` | blueprint, optional `remove` | places (or digs back) up to 75 plain blocks in a 5x5x3 box; see Building |
| `deposit` | x y z, optional `only` | puts everything except tools, food and crafting stock (planks, sticks, coal, torches, table, furnace) into the chest/barrel there; with `only` (an item name, `logs` or `coal`) just that kind, including what is normally kept |
| `withdraw` | item, count, x y z | takes up to `count` of an item (or `logs`) out of the chest/barrel |
| `stock` | x y z | opens the chest and reports its contents (changes nothing); for the supply chest the numbers go to the keeper |
| `place` | item, x y z | puts one block (chest, crafting table, ...) on top of the solid block under x y z; crafts it first when missing; refused inside protected areas |
| `hunt` | animal, count, x y z, optional radius | kills `count` (1-32) sheep, cows, pigs or chickens within `radius` (4-64, default 24) of x y z and picks the drops up; with shears a sheep is sheared instead (the sheep lives, one that gives no wool does not count); never named or baby animals, never in protected areas; a sword sweep that kills a neighbour counts too; fails with how many it got when none are left in range |
| `tidy` | optional x y z, optional `radius` 2-32 (default 16) | picks up the dropped items lying within `radius` of x y z (default the supply chest) one at a time, nearest first (`app/tidy.js`), then runs `deposit` on the supply chest (whatever `deposit` keeps stays: tools, food, planks, coal, torches; without a supply chest the items stay in the inventory). Never walks to an item inside a protected area, in lava, fire, a cactus or a cobweb; an item it cannot reach is tried twice, then left; stops after 60 visits or 3 minutes; Stop-safe; resumed after a death. Agents: `!collectDrops(radius)` (centred on where the bot stands; a foreman assigns it to a worker), `tidy` is in the agent token policy. Live on the stage 2026-10-10: 4 tossed cobblestone picked up in 2 s; with a chest, 2 items picked up and the whole inventory (228 cobblestone ...) deposited |
| `bed` | x y z, facing | a bed with its foot at x y z and its head towards `facing` (north/south/east/west): both cells must be free with solid ground below and outside protected areas; crafts it from 3 wool of one colour and 3 planks when the bot holds none (`need 3 wool of one colour` otherwise: hunt first); a bed already lying there is not placed again; then clicks it (at night sleeps in it for a moment), which sets the spawn point; the event `spawn set at x y z` says so |
| `homebed` | optional `slot` 0-13, or x y z (+ `facing`) | the bot's own bed in the storage rooms (`app/homebed.js`, agents: `!setHomeBed`). Slot = foot at z -213 (room 1, x -272..-266, y 58) or z -205 (room 2, slots 7-13), head towards north; without `slot` the crew order bot1 bot2 bot3 bot4 bot16 bot17 bot18 gives slots 0-6. Walks there, refuses protected cells, only clicks when a bed already lies there. Otherwise gets 3 wool of one colour (supply chest first; else `hunt` sheep here, then at 8 stops on a ring 70/140 blocks around the chest), planks (a log from the chest, else `chop`), crafts the bed, stands in the head cell facing north, places it and hands the click to `bed` (spawn set). |
| `grave` | x y z | walks to where a bot died, finds AxGraves' grave entity within 3 blocks, sneaks, right-clicks it (only the owner can), checks the inventory grew, puts on better armour, then deposits everything except tools, food and `KEEP_RE` into the supply chest; event `grave at x y z: N items back`; refused inside protected areas; fails `gave nothing` when it is not the bot's grave or already taken |
| `graves` | none | fetches this bot's open overworld graves from its deaths in the last 24 h, nearest first; skips graves that are gone or out of reach and reports fetched/gone/out-of-reach totals |
| `trade` | optional x y z (the emerald chest) | sells sticks to every villager of the trading hall (x -32..-14, z -132..-88, both floors) that buys them, until stopped (`app/trade.js`, dashboard "Sticks → Emeralds"): sticks from the owner's stick chests between the cell rows (x -22 y 63/64, x -24 y 66/67), logs it carries become sticks; emeralds into the double chest at -25 69 -95, when full the one to its right (-27 69 -95). Sold-out villagers are visited again after 10 min, villagers without a stick offer never; with every stick chest empty it waits for a refill (no walk to the base). A failed walk is retried after 30 s, three failures at one place end it. Optional `item` (`stick`), `minutes` (stop after), `target` (stop at that many emeralds), `sticksFirst` (chest {x,y,z} whose sticks are used before the hall's; a chat `handel` passes the bot's own chest as `stores` and `sticksFirst`); out of sticks a chat trade ends with `keine Sticks, Smaragde: n` (no chopping yet; the scheduled trade waits for a refill); limits 24 h and 4096 emeralds; the emeralds go in mostly as emerald blocks, the count `Smaragde: n` is in the end line |
| `level` | x1 z1 x2 z2 (the shaft's box), y, optional top, length, branch | mining at one height of a shaft: see "Mining levels" |
| `seal` | x1 z1 x2 z2, y1, y2 | walls over the cave openings in the four side faces of a box (at most 24 x 24, 160 high; the shaft plus a margin): see "Sealing cave openings" |
| `treefarm` | x1 z1 x2 z2 | tree farm in an area of 3 x 3 to 24 x 24 until stopped: plants saplings (oak first, then birch, spruce, acacia, cherry, jungle; never dark oak or pale oak, which need a 2x2) on a 3-block grid on grass/dirt cells with 4 free blocks above, takes saplings from the supply chest when it has none, chops grown trees (only natural `*_log` blocks inside the area whose base stands on soil and that carry leaves; leaves stay), picks up saplings, apples and logs that fall inside the area, replants, uses bone meal if it has some, and puts the logs into the supply chest when the inventory fills or there is nothing to do. Fails with `no saplings` when the chest has none and nothing grows. Protected areas are skipped; the pathfinder may dig only logs and leaves on the way. Needs room in the supply chest (a full chest fails the job with `destination full`). Live (laptop, 2026-10-10): 4 saplings planted in 90 s, a grown oak chopped (4 logs), its drops and the saplings from decaying leaves picked up and replanted, Stop ends it as `stopped`. Agent command `!tendTreeFarm(x1, z1, x2, z2)` |
| `wheatfarm` | x1 z1 x2 z2 [fields] | wheat field in an area of at most 9 x 9 until stopped (y is the ground the bot finds; a field that is one of the dashboard's wheat zones brings all of them, up to 4, tended in turn, and a field with a dry centre gets a water bucket filled outside the fields and poured there): harvests wheat at age 7, picks up wheat and seeds, clears grass off soil, tills dirt/grass with a hoe (crafts a wooden or stone hoe when it has none), plants `wheat_seeds`, crafts bread from every 3 wheat (at a crafting table; walks to the base chest first when none is near) and hands bread and wheat in at the base chest (`BASE.chest`) at 16 bread or a nearly full inventory (all bread goes, so the bot keeps none to eat). Water is not placed by the job: only soil within 4 blocks of water on its level or one above is tilled; with no water at all it fails with `no water in the field: place a water source at x y z`, except that a `water_bucket` in the inventory is poured into the dug-out centre cell. No seeds: breaks short/tall grass within 24 blocks (at most 2 minutes, then a 5 minute pause). Waits (`waiting for the wheat to grow`) when nothing is ripe. Protected areas are skipped; the walk digs natural ground inside the area only. The plan objective `wheat-farm` uses `BASE.wheat` (placeholder, confirm the terrain). Live (sandbox, 2026-10-15, after the farmland arrival fix): 3 ripe wheat harvested, bread baked, soil tilled with a hoe, 24 seeds planted, grass broken for more seeds; the bucket pour is unverified. Agent command `!tendWheatField(x1, z1, x2, z2)` |
| `cropfarm` | x1 z1 x2 z2, crop, optional y | carrots, potatoes, beetroot or sugar cane in a box of at most 16 x 16 until stopped; see Farms |
| `animalfarm` | x1 z1 x2 z2, optional y | tends a fenced pen of at most 16 x 16 (cows, sheep, pigs, chickens) until stopped; see Farms |
| `get` | item, count (1-256), total (optional) | gets `count` more of any item (with `total: true`: until it holds `count` in all, for a delivery; the keeper sends it so) by whatever way the game offers, worked out by `app/acquire.js` (see below); dashboard card "Besorgen" |
| `say` | text | up to 200 characters; text starting with `/` is rejected |
| `stop` | | clears the queue and stops walking/digging |

### Getting any item (`get` job, `app/acquire.js`)

Nothing about the item is written down: the planner reads the game's data (minecraft-data for the bots' version) and
weighs every way there is to get it:

- held in the inventory;
- in a chest of the storage index (`world.chests`, as last seen, within 256 blocks);
- crafted (every recipe variant);
- smelted (`recipes.js` SMELT);
- mined from a block that drops it (the block list's drops in full, the loot table's other drops at a tenth, because
  minecraft-data drops their conditions: leaves do not give a stick every time);
- killed from an animal the `hunt` job takes (sheep give wool).

Each way gets a time estimate in seconds: the walk to the nearest such block or mob the bot sees, or 300 s to look for
one, dig time from hardness, 10 s a smelt. It also lists what it needs first: a crafting table for a 3x3 recipe, a
furnace and coal for a smelt, one of the block's harvest tools. Those are made once and kept. Costs are relaxed to a
fixpoint, so recipe cycles such as iron block <-> ingot cannot win. Blocks that are crafted and drop themselves
(planks, wool), and walls (`BUILT_RE`, cobblestone, glass, concrete) are never mined.

The job plans, does the next step (all the plan's steps of the same kind at once: one walk to the trees), and plans
again from the new inventory. A step that fails is left out for 10 minutes, so the next plan takes another way. The
first plan goes to the event log as one line (`get 1 iron_pickaxe: ~121 s: mine 3 oak_log, mine 11 stone, mine 2
iron_ore, mine 1 coal_ore; then 10 crafts, 3 smelts`), the whole tree to the bot's log.

### Scan (`GET /api/scan/<bot>`)

`app/scan.js` `scanAround(bot, r = 10)` is a small text map for the Andy agents: everything relative to the bot
(`dx,dy,dz`: +x east, +y up, +z south; N is -z), under 300 characters, most dangerous first: lava and water
within 4 blocks (nearest of each, `x2` = how many), `drop E6` (a fall of more than 3 right next to the bot),
`mobs zombie 7m` (hostile, within 16, nearest 4), `up 3 exits E,S,W` (free blocks above the head, directions
with a free 1x2 cell next to the bot), `items 2 near(3,0,0) oak_log` (dropped items within 10), chests, beds,
furnaces and crafting tables (nearest 4, a bed or double chest once), `ores coal(-1,-1,0) ...` (nearest 6).
Too long: the least important tokens go first; `data` keeps the full lists. The endpoint returns `{text, data}`;
for a bot of a worker container the hub asks the worker (`scan_req` / `scan` messages, like `view_req`),
waits up to 2 s and reuses an answer for 2 s (404 offline, 503 no answer). The agent bearer may read it, for
its own agent bots only. The agent service puts its bot's text in the prompt as `Around you (...)`, a 120
character `around:` line under each worker for a foreman, and answers `!nearbyBlocks` with it.

### Beds and respawn (R5)

`hunt` and `bed` (`app/hunt.js`; the agents reach them as `!huntAnimals(type, num)` and
`!placeBed(x, y, z, facing)`, and `hunt`/`bed` are in the agent token policy). Minecraft sets the spawn point
when a player right-clicks a bed, by day too ("Respawn point set"); sleeping is not needed. Seen live on the
stage (bot12, 2026-10-10): 3 summoned sheep killed in 11 s, 4 in 21 s including the drops; a bed crafted from
white wool and birch planks (the bot placed its own crafting table), placed and clicked in 12 s with
`spawn set at`; after `kill bot12` the bot came back next to the bed, not at the world spawn. Traps found:
a sword sweeps and kills the sheep beside the target (counted now); the bed's head block reaches the client a
moment after the foot, so the job waits for both before it judges the facing; with wool but no planks `ensureItem` picked the "any bed + dye" recipe and failed (`need 1 more bone`), so `bed` makes the 3 planks first and says `need 3 more planks and have no logs (chop first)`; a bed whose head cell hangs over a
pit is refused beforehand (`nothing solid under ...`). The night path (`bot.sleep`, refused near monsters or when
too far) falls back to the plain click; it was not run live (the stage was in daylight).

`homebed` is the one-per-bot version: each bot sleeps in its own slot so a death respawns at the base. The
slots are the south row of the rooms because `bed` stands behind the foot, which is the wall there; `homebed`
stands in the head cell instead (mineflayer's `placeBlock` would turn the bot towards the block, so the job sets the
yaw itself and places with `forceLook: 'ignore'`). Animals are sent to a client only within ~48 blocks, so a
search that sees no sheep from the base finds none: on 2026-10-10 neither the base, nor a ring of 8 stops up to 140
blocks out, had sheep, so wool has to come from the supply chest. Not run live yet: placing the bed (needs 3 wool:
`/give bot14 white_wool 3` on the stage).

### Graves (AxGraves)

A dying bot leaves its items and XP in an AxGraves grave for 24 h (then they drop). `app/graves.js`: on its own
death a bot queues `grave` at the death position right behind the re-arm (before the interrupted job continues),
only for an overworld death within 1500 blocks of the supply chest, outside protected areas, and not when it died
on the way to a grave (no loop at a deadly spot). Agents reach it as `!collectGrave(x, y, z)` (`grave` is in the
agent token policy). The grave is two packet entities at the death block: an `armor_stand` (type `living`) and a
`text_display` (type `other`); the job tries the nearest of the entities within 3 blocks. mineflayer's
`bot.activateEntity` always sends `sneaking: false`, which AxGraves ignores, so `graves.js` writes `use_entity`
itself (interact-at, then interact, `sneaking: true`). Live on the stage (bot11 578 items, bot13 432 items,
2026-10-10): kill -> respawn -> re-arm -> grave -> deposit, about 45 s with the walk from spawn, the click itself
under 1 s.

### Mining levels (`level` job)

`app/level.js`. At height `y` (the tunnels' feet level; the bot stands on the shaft's stair step of layer `y - 1`; `y` must lie
between the shaft's bottom + 1 and top - 1) the bot digs a 2-high tunnel straight out of the middle of each of the shaft's four
walls (`length` blocks, default 32, 4-64) and, every 3rd block, a 1 x 2 branch to both sides (`branch` blocks, default 8,
0-16): two blocks of rock stay between neighbours, so every ore of the layer shows. Every ore that touches a dug block is
mined, with its vein (up to 24 blocks, within 8 of the dug block). A tunnel needs about 770 columns at the defaults.
Arguments are the shaft job's (`x1 z1 x2 z2`, `top` default 80) plus `y`, so the same box serves `shaft`, `rim` and `level`.

- Several bots on one level: each bot starts on another arm (the name decides, `armOrder`), works the other arms afterwards, and
  every block is claimed through the shared table (`claims`), so none is dug twice. A block held by another bot makes the arm
  wait for the next pass (3 passes, 3 s apart); the event says which tunnel was left, run the level again for it.
- Rules like `excavate`: natural ground only (a chest, torch or cobblestone ends the arm there), never protected areas or
  the supply chest's floor, no digging next to a fluid (`guardDigs`; a fluid neighbour is plugged when possible, else that tunnel
  ends), gravel that falls into the tunnel is dug again. `upkeep` places torches, wears armour, replaces the pickaxe and
  deposits into the supply chest when the inventory fills. A Stop, a death or a restart resumes it (`KEEP`/`RESUMABLE`); cells
  already dug cost nothing.
- The walk down uses the shaft's own stair, 16 layers per leg, and waits for a fight to end (a creeper backing the bot off
  changes the pathfinder's goal, so the walk is repeated up to 4 times).
- (Retired with mcagents, 2026-11-11.) Agent command `!mineLevel(y)` (uses the lab shaft box, `SHAFT=x1,z1,x2,z2` overrides in `tools/mcagents`); a foreman only assigns it.
- Live (2026-10-10, local stage, bot11/bot12 against the lab world, shaft -291 -222 -276 -207): y 40, length 6, branch 4: 88
  columns in 704 s, 9 ores (a copper vein: 32 raw copper), all four tunnels. y 36 (bot12): 889 s, 4 ores, three tunnels (the
  fourth was unreachable while a creeper kept changing the pathfinder's goal; that is why walks now wait and retry). A Stop
  and a death/resume work. Not seen live: two bots digging at once (only the claim logic is unit-tested), because unlit
  tunnels without torches filled with zombies and killed the stage bots (no coal, no armour): give level bots coal or torches.
  Level heights worth queueing: y 16 (iron peak, plus coal and copper), y -54 (diamonds, redstone; lava lakes start at -55, so
  expect plugged fluids), optionally y -16 (gold) and y 0 (lapis).

### Sealing cave openings (`seal` job)

`app/seal.js`. Hostiles walked into the shaft and its tunnels from natural caves (lab 2026-10-10: 11 deaths in 10 minutes), and light
blocks do not stop mobs arriving from the sides. `seal` scans the four side faces of a box (two corners and a y range, at most
24 x 24 wide and 160 high, so the shaft plus a margin) and puts a block into every face cell that is air (`air`/`cave_air`) and has a
non-solid block just outside the box. The top and bottom faces are never walled (the shaft stays open).

- **Place only.** The pathfinder may neither dig nor scaffold during the job (`digOnly` matches nothing, scaffolding is empty; both
  come back in `finally`), so natural ground is never removed. The bot stands inside the box, off the boundary when it can, and
  places against a solid neighbour of the cell. Water and lava on the boundary are counted and left alone; an air cell next to
  fluid outside is walled like any other.
- **Left alone:** cells in protected areas, within 1 block of the supply chest, within 1 block of a bed, `reserved()` cells, cells
  open to the sky (nothing solid above them within 40 blocks, leaves do not count: the surface around the shaft is the `rim` job's
  business), cells not loaded yet. The info line at the start counts them.
- **Material:** cobblestone, else cobbled deepslate, else dirt. With none carried it takes up to 128 cobblestone from the supply chest
  (`withdraw`); with no chest, or an empty one, the job fails with `out of wall blocks ... (N walls placed this run, M openings were left)`.
  A torch goes on the inside face of a new wall when the bot carries one and none shines within 5 blocks.
- **Bounded:** at most 300 walls and 30 minutes per run; then the job ends with an info note (`capped at 300 walls this run, run it
  again for the rest`). A cell that fails twice (no path, no stand, did not take) is given up; the job then fails with `N walls placed, M
  openings left (unreachable, ...)`.
- **Stop-safe and resumable** (`KEEP`/`RESUMABLE`): the world is the state, so a Stop, a death or a restart scans again and places
  only what is still open. A fight that takes the pathfinder restarts the job body after the fight (the counters start again).
- Agent command `!sealArea(x1, z1, x2, z2, y1, y2)` (workers; a foreman assigns it). It refuses a box whose side wall runs through the
  shaft footprint (`SHAFT`), which would cover the stairs along the shaft walls. Dashboard: job picker `seal`, listed as a project.
- **Existing tunnels are plugged too.** A mining tunnel (`level` job) that leaves the box is an opening like any cave: sealing puts
  cobblestone in its mouth, and `level` (natural ground only) cannot dig that out. Mine the levels first, or open the plug by hand.
- Live (2026-10-10, local stage, bot11 against the lab world, box -293 -224 -274 -205): y 50..64: 136 openings, 45 of them open to the
  sky and left; the bot mined 120 stone as it went and ended with 24 left that no path reached (`No path to the goal` for stands up
  on the shaft's cliff). A Stop ended the job as `stopped` after 3 walls, a restart resumed it (`resumed after restart: seal`, 86 -> 77 openings).

## Long runs

What a bot does on its own while a `mine`, `chop` or `shift` job runs (`upkeep()`
in `app/bots.js`, checked before every block):

- **Iron gear** (`ensureGear`, `app/gear.js`, once per 5 min, only when the food is fine and there is
  something to do; a builder runs it between its cells too): iron ingots, then raw iron for the rest, are taken from
  the supply chest when 3 or more are missing; 3 or more raw iron and coal or charcoal in the inventory are smelted into ingots (no
  more than the missing gear needs, and never the ore the job itself is mining, which belongs in the
  chest). Then, with the ingots on hand and in this order: iron pickaxe (3), iron sword (2), then the
  cheapest empty armour slot first (boots 4, helmet 5, leggings 7, chestplate 8), worn at once. Iron
  or better already held (a diamond pickaxe counts) or any piece already in a slot is never replaced.
  A failure (no wood for the sticks or the table, no cobblestone for the furnace) is an info event and the
  job carries on. Live on the local stage (bot11, 2026-10-10, `mine stone`, given 20 raw iron, 4 coal, 4
  logs, 16 cobblestone): `smelted 20 raw iron`, then pickaxe, sword, boots, helmet (6 ingots left, leggings
  need 7); a second job after 10 more raw iron made leggings and chestplate, and no second pickaxe.
- **Broken tool**: no pickaxe that can harvest the block: craft a stone pickaxe,
  else a wooden one (chopping 3 logs first when it has no wood), else take one
  from the supply chest; then carry on where it was. Chopping without an axe is
  fine, so a broken axe is not replaced.
- **Hunger**: food below 14 (or health 10 or less below food 18, where it does not heal), none in the inventory and a
  supply chest set, also for a builder between its cells: walk there and take food (the `rearm` routine), at most once per 10 min. Every withdrawal in `rearm` is allowed to fail (full inventory, another bot took the last one): it is logged as `re-arm: could not take ...` and the armour, food and equip steps still happen. Food comes before the spare pickaxe and the 2 logs. Planks that could not be crafted show as `no planks` in the job's progress. The
  existing combat loop eats from the inventory below 15 (below 18 while hurt).
- **No wood for torches**: a `mine` or `shift` on an ore, with a supply chest set and
  fewer than 2 logs and fewer than 8 planks in the inventory, first takes 4 logs from the
  chest (at most once per 10 min; `rearm` does it every time, at its end). No logs in the
  chest is an info event, not a failure. Live (bot6, `mine iron_ore 5` from the surface):
  `took logs from the supply chest for torches`, then 3 torches placed underground.
- **Full inventory** (fewer than 2 free slots) in a job that is not a `shift`:
  deposit into the supply chest and carry on. A `shift` deposits into its own
  chest. Without a chest the job fails with a clear message.
- **Death or disconnect**: the running job (`mine`, `chop`, `shift`, `goto`,
  `deposit`, `follow`, `come`) goes back to the front of the queue behind the
  re-arm, keeps its count (`collected`), and the bot first walks back to the
  last block it worked on. Nothing runs while the bot is dead. A job interrupted
  more than 3 times is given up ("gave up" event). A job you stopped is never
  resumed. `craft`/`smelt` are short and start over.
- **Unreachable block** (`could not reach`): skipped for 5 min; five in a row end
  the job. A dig the server never answers is abandoned after 25 s; a walk that
  never settles is ended by the 90 s deadline (`pathfinder.stop()` alone does not
  settle a pending `goto`, `setGoal(null)` does); its error reads `no way there within 90 s`.
- **Under sand or gravel** (`unroof.js`): the pathfinder never digs a block with sand or gravel on
  top, so a cave under a desert has no way up. A climb that fails there steps beside the column over
  its feet, digs the roof from the side (the sand falls into the column, not onto the bot), digs the
  fallen sand again and climbs the open column (up to 3 times a walk; event `dug the sand out of the
  roof over x y z from beside it`). Sandbox 2026-10-15, bedrock pocket under sandstone and two sand:
  out in 33 s with full health; without it `No path to the goal!` at once.
- **Out of a hole past the job's dig limits**: a farm, shaft or excavate walk digs natural ground only (a farm's
  only inside its box). A climb that finds no way up within them lifts both for that climb, once, and puts them
  back after; a job phase that digs nothing at all (`seal`, `level` placing) keeps that (event `no way up within the job's dig limits: climbing out digging anything`). bot3 sat an hour in a
  sandstone cave under its own cobblestone lid with sand all around; in the sandbox copy of that cave a wheatfarm
  bot got out in 5 s with it, and failed with `No path to the goal!` without.
- **Claims** that expired no longer count toward the per-bot cap of 8 and are
  pruned; a remote bot offline for over an hour leaves the list; a wrong token
  earns the guesser a 429 after 20 tries a minute but never locks the real
  worker out.

## Standing orders (keeper)

**Lighting:** `light` accepts a bounded zone box or `{spawner:{x,y,z}}`. Zone lighting places standing torches on dark, safe ground; known overworld base, wheat, storage and treefarm zones are checked every 30 minutes in daylight while standing orders are enabled. Known unlit spawners are assigned only to fit bots. Spawners are never dug.

A switch on the dashboard ("Standing orders") that keeps the supply chest stocked
(`app/keeper.js`). Quotas are declared in `default.nix` (`KEEPER_QUOTAS`, now
`logs:64,cobblestone:128,coal:32,torch:64,raw_iron:16,iron_ingot:64,iron_pickaxe:2,iron_sword:1`; optional `KEEPER_SITE=x,y,z` to walk to
before chopping or mining). Without `SUPPLY_CHEST` or quotas the panel is absent.

- **Off on first start, then as you left it** (`STATE_DIR/keeper.json`, 2026-10-19: it came back off after a deploy and no
  standing order ran all night). Switching on does nothing but read the chest and
  plan; switching off stops planning (bots finish their jobs; use Stop to end them).
- **Stock** comes from whichever bot last opened the chest (`deposit`,
  `withdraw`, `stock` jobs, also from laptop workers). Numbers older than 15 min
  or unknown: an idle bot is sent to count (`stock` job).
- **Planning** every 5 s: the first quota a quarter or more below target (a target of 4
  or less: any piece) with nobody on it goes to the idle bot nearest to the chest
  (idle for 10 s, no queue, not dead, online; lab bots and connected workers
  alike), at most two bots at once, at most 64 items per chain, as normal queued
  jobs: logs = `chop` + `deposit only logs`; cobblestone = `mine stone` + `deposit
  only cobblestone`; coal = `mine coal_ore` + `deposit only coal`; torch = `withdraw
  coal`, `withdraw logs`, `craft torch`, `deposit only torch` (only when the chest
  already holds the coal and a log); raw_iron = `mine iron_ore` + `deposit only raw_iron`; iron_pickaxe
  and iron_sword = `withdraw` raw iron (3 or 2 per tool), coal, 8 cobblestone and logs, `smelt`, `craft`,
  `deposit only <tool>` (blocked until the chest holds all of it; `rearm` hands out the best pickaxe and sword).
  The stone pickaxe quota was dropped for this kit; `PLANS.stone_pickaxe` is still there. Everything shows up in the cards, the event log
  ("keeper") and can be stopped like any other job.
- A chain that ends without the chest getting more of the item puts that item on a
  10 min cooldown (no ore nearby must not become a loop). Items without a recipe
  in the keeper show "no way to make this".
- A supply chest with 2 free slots or fewer (last count) gets a plain `deposit` at it from an idle bot with 12 free
  slots, at most every 10 min: the deposit carries 9 stacks of surplus and junk to the storage hall (1443 cobblestone
  had left 1 slot, 2026-11-11).
- Bots dig where they stand (nearest blocks within 64); set `KEEPER_SITE` if the
  spawn surroundings should stay untouched. Protected areas stay protected.
- API: `GET /api/keeper`, `POST /api/keeper {"enabled": true|false}` (same-origin
  JSON only); the state is also part of every `/api/state` and WebSocket frame.

![Standing orders panel: quotas, stock and who works on what](img/standing-orders.png)

## Board (`app/board.js`)

The job board (spec `docs/specs/2026-10-23-bots-redesign.md`) takes an owner's job, cuts it into
slices ("parts") of at most 4 wide and hands each to an idle bot of `BOARD_BOTS` as a `part` job.
The keeper never tasks those bots. Today it knows one kind: `excavate`, a box of at most
64 x 32 x 64 (x, y, z).

- Start a job: `POST /api/board/jobs {"kind": "excavate", "box": {"x1":..,"y1":..,"z1":..,"x2":..,"y2":..,"z2":..}}`
  (owner only, same-origin JSON). A box touching a protected area is refused with the area named.
- Watch: `GET /api/board` lists every job with its parts (`open`, `claimed` by a bot, `done`,
  `failed`), their progress and the job's `problem` (last error of a part that failed 3 times).
  Changes are in the event log under `board`.
- Control: `POST /api/board/jobs/<id> {"action": "pause"|"resume"|"cancel"}`. Stop all on the
  dashboard pauses every running job; resume each one by hand.
- Takeover: a part whose bot is offline for 45 s goes back to `open` with its progress kept; the
  next idle bot finishes it. Only the part's own errors (`part: ...`, `died`) count as tries; an
  owner order to a board bot frees its part without a try.
- A `part` digs natural ground top down, then the blocks the bots placed there (scaffold), and
  leaves torches. It fetches only what it needs (pickaxe, food, room in the inventory), no armour.

## Building (`build` job)

Status 2026-10-10: built (`app/build.js`), unit-tested with a fake world in `app/test.js`, and
live-tested on the local stage: bot6 built a 3x3 cobblestone pad at -121 77 9 (west of the
protected spawn box, in the area earlier bot tests dug) in 7 s and removed it in 58 s, getting all
9 blocks back; 0 server pull-backs, 19 claims granted, 0 refused.

**B3 (2026-10-10): a build takes its missing blocks from the supply chest.** Before placing,
`build` counts what the blueprint still needs against the inventory; for each missing item it
runs the `withdraw` job against the supply chest for exactly the missing count (never in `remove`
mode, a stop is honoured between items). An item the chest does not hold is not an error yet;
after all items the job recounts and fails with `missing material: 9 cobblestone (not in the
supply chest either)` if anything is still short (without a supply chest the message has no
suffix). Live on the local stage (bot6, chest at -116 77 9, pad at -121 77 9): 9 cobblestone in
the chest, bot6 carrying none, `build` finished in 3 s including the withdrawal, chest 9 -> 0,
9/9 cells placed, 9 claims granted, 0 refused, no pull-back; `remove` took 40 s and gave all 9 back;
a second build with chest and bot empty failed with the message above (before B4). Not yet:
several bots on one build live (claims are shared, untested), a dashboard form (API only).

**B4 (2026-10-10): the builder gathers what is still missing.** After the chest, `build` gathers
the rest itself with child jobs (`GATHER` in `build.js`; the event `build gathers: mine stone x9`
marks each one): `cobblestone` = mine stone, `dirt` = mine dirt, `stone` = mine stone, then
`smelt cobblestone` (8 more stone for a furnace and a `chop` of 2 logs for its table when neither
is in reach, `coal_ore` for fuel when the bot carries none; one smelt per 64). Anything else
(logs, planks, glass, ...) fails before any job runs with `cannot gather 2 oak_planks yet`. The
job recounts afterwards; if drops were lost it gathers again, but never more than 2x the blueprint's
block count in total (`missing material: ... (gathered 18, the limit is 18)`). Building `stone` also
keeps cobblestone out of the pathfinder's scaffolding. Never in `remove` mode. Live on the local
stage (bot6, no supply chest, no cobblestone carried, pad at -121 77 9): `build` ran `mine stone
x9` and placed 9/9 in 23 s, 18 claims (9 dug, 9 placed), 0 refused; `remove` took 36 s and gave 9
cobblestone back. Not live-tested: the `stone` path (furnace, coal, smelt) and `dirt`; they are
unit-tested as a plan only. Limits: the mine job picks stone anywhere within its leash, so a
build over ground the bot also mines can lose supporting blocks; one bot gathers sequentially.

```bash
# blueprint relative to the origin; same-origin JSON, as for any job
curl -X POST http://127.0.0.1:8095/api/job -H 'Content-Type: application/json' \
  -H 'Origin: http://127.0.0.1:8095' -d '{"bots":["bot6"],"type":"build","args":
  {"origin":{"x":-121,"y":77,"z":9},"blocks":[{"x":0,"y":0,"z":0,"block":"cobblestone"}]}}'
```

Add `"remove": true` to dig the same blueprint back out. It removes **only blocks a build
placed** (a record per dimension and blueprint, kept in the bot process's memory): a matching
block that was there before stays, and without a record (after a restart) remove is refused.
Rules: plants from a fixed list (grass, flowers) in a target cell are broken first; anything
else there, a torch or redstone too, is "in the way" and fails the job. The pathfinder may not
dig, place or spend the blueprint's own blocks as scaffolding inside the build's box while the
job runs. A Stop is checked after every walk and equip, right before a block is placed or dug.
The job fails after 60 s without progress (held or unreachable blocks), a block that will not
come out is given up after 3 digs, and build jobs survive a restart (placed blocks are skipped).
These rules come from Codex's MC-3 review (2026-10-10).

- **Blueprint**: JSON `{"origin": {"x","y","z"}, "blocks": [{"x","y","z","block"}]}`
  with x, y, z relative to the origin, `block` a plain block name (no states, no
  containers, no gravity blocks, no liquids, no doors). At most 75 blocks and a
  5x5x3 bounding box; the origin must not be inside a protected area, and every
  target position must be air (or replaceable: grass, flowers) with a solid or
  already planned block under or beside it.
- **Order**: bottom layer first (y ascending), then z, then x, so every block has
  a neighbour to be placed against. A block waits until that neighbour exists.
- **Scaffolding**: none. The height limit of 3 keeps every target within reach
  (4.5 blocks) from the ground beside the structure; bots stand outside the
  footprint (`GoalPlaceBlock`), never pillar, never dig to make room. A target
  that is not reachable from the ground is reported, not worked around.
- **Several bots**: each takes the next free block through the existing claim
  table (key `dim:x,y,z`, the same as for digging, so a dig and a placement can
  never meet on one block), places it, releases it, and takes the next one. A
  `build` job is "place blocks of this blueprint until none is left", so any
  idle bot can join by queueing the same job.
- **Material**: counted up front from the blueprint; the job fails before
  placing anything when the inventory lacks it (`missing material: 3 stone`).
- **Undo**: a `build` with `remove: true` digs the same blueprint top-down with
  the same claims and keeps the blocks; the live test would end with it.
- **Tests first**: pure functions for validation (bounds, protected areas,
  allowed blocks), ordering and the "has a neighbour" rule, with a fake world,
  before any bot places a block.

## Farms (`animalfarm`, `cropfarm`, 2026-11-11)

Spec `docs/superpowers/specs/2026-11-11-animals-crops-design.md`. Both jobs run until stopped, like `treefarm`, and are
kept over restarts. Code: `app/animalfarm.js` (decisions in `app/animals.js`), `app/cropfarm.js`; checks `VALIDATE` in
`app/bots.js`; menu `farmPage` in `app/botui-menus.js`, `ACTIONS.farmm` / `ACTIONS.farmgo` in `app/botui.js`.

| Job | Arguments | Does |
| --- | --- | --- |
| `cropfarm` | x1 z1 x2 z2 (at most 16 on a side, `farmBox` `max: 16`), `crop` = `carrot`, `potato`, `beetroot` or `sugar_cane` (`CROP_KINDS` in `cropfarm.js`), optional y (-64..320, `VALIDATE` in `bots.js`) | harvests ripe crops, picks the drops up, replants the same cell from the drops (else 16 from the chest), clears grass off wet soil and tills it with a hoe (asks the chest for an iron, stone or wooden hoe when it has none). Sugar cane: cuts only the block above the base; cane is never planted. |
| `animalfarm` | x1 z1 x2 z2 (at most 16 on a side), optional y (ground level of the gates) | per kind (cow, sheep, pig, chicken; `KINDS` in `animals.js`): feeds two unfed adults to breed (cows/sheep wheat, pigs carrot, chickens wheat_seeds; 16 from the chest when short), shears woolly sheep (crafts shears when it has none), picks up eggs and drops, culls adults above the kept number, newest first (highest entity ids), never the pair being bred. Never a named animal, never a baby, nothing outside the box (edges count as inside) or in a protected area, no kind but these four (no villagers, horses, wolves, cats). Optional y: -64..320. |

**Start (picture menu).** Bot page → carrot **Tiere & Felder…** (slot 21) → page `farmm`.
- First time: **Zwei Ecken zeigen** (menu closes, two staff clicks, the page comes back) or **Markierter Bereich**, then one
  picture: **Tiere** (wheat) or a crop (Karotten, Kartoffeln, Rote Bete, Zuckerrohr). From the bot page that is 3 menu clicks
  (plus the 2 staff clicks for the corners). The box is saved as a place `Tiere x z` (kind `pen`) or `Feld x z` (kind `field`,
  with its crop; `ZONE_KINDS` in `places.js`).
- After that: the saved farm is a picture in the bottom row of `farmm` (at most 8 shown) and starts with one click, so 2
  clicks from the bot page.
- A box over 16 x 16 is refused with `zu groß: höchstens 16 x 16`; the corners stay selected.
- Wenn frei: **Tiere** / **Feld** start the first saved pen / field (`zone: 'first'` in `app/idle.js`); without one the
  choice does nothing (`keine Tier-Zone` / `keine Feld-Zone`). Guests see the page too; `ground()` limits them to their ground.
- Stopp and Weiter work as for any job.

**Numbers (checkable in the code).**
- Retry: a missing input (food, shears, seeds, hoe) or a failed hand-in never fails the job; that chore waits
  `RETRY_MS` = 300000 ms (5 minutes) in `animalfarm.js` and `cropfarm.js`. `job.t.doing` says what it waits for.
- Kept animals: `KEEP` = 8 adults per kind; at most `CULL_MAX` = 4 culled per round (`animals.js`).
- Pen bound: no breeding once a kind has `PEN_MAX` = 16 (adults plus babies) in the pen (`animals.js`), so at most 64 over
  the four kinds. Fed and shorn animals are remembered `MEMORY_MS` = 300000 ms (`animals.js`).
- Hall caps: `HALL_CAPS` in `app/storage.js`: 864 each of carrot, potato, beetroot, beetroot_seeds, sugar_cane, beef,
  porkchop, mutton, chicken, leather, feather, wool (all colours); egg 432.
- Chest quota: `CHEST_QUOTA` in `app/storage.js`: 128 per output kind in the chest the farm hands in at (egg 32; all wool
  colours one kind). Read from the last reading of that exact chest (`world.stocks`, `chestAbove`); a reading older than
  `STOCK_TTL_MS` = 1800000 ms (30 minutes) counts as unknown, and after a process restart there is none until a bot opens
  that chest again: unknown means no brake (errs toward working).
- Pause (`farmEnough` in `app/storage.js`): a kind rests while the hall holds more than its cap OR the chest more than its
  quota. `cropfarm` checks its crop; `animalfarm` rests a kind while ANY of its outputs is over. With nothing left to do:
  `enough in the hall, waiting`, checked again every 60 s, never a failure.
- Known limit: leather and feathers have no consumer, so 128 of them in the chest rest a cow or chicken pen (no breeding, no
  cull) until the owner empties them; a later change could brake per chore (cull on meat, shear on wool).
- Chest: hand-in and supplies use the bot's own chest when it has one (`r.prefs?.chest`, set with Kiste merken; guests),
  else the supply chest (`chestOf` in `app/bots.js`). Neither: the hand-in fails with `no chest` and waits `RETRY_MS`.

**Owner rules (the bots only tend).**
- Stock the bot's chest (its own, else the supply chest) before the first run: wheat (cows, sheep), carrots (pigs, and planting), wheat_seeds (chickens),
  seeds or the crop to plant, a hoe, shears (or 2 iron). Breeding needs 2 food in the bag; what is missing waits `RETRY_MS`.
- Fence the pen and give it a fence gate. After every crossing of the box edge the bot closes every open fence gate on the
  border, read fresh (`shut()` in `animalfarm.js`): also one you left open, and also when the pen was unloaded at the start.
  Inside the job it digs nothing and builds no pillars. A resumed job (after a death or reconnect) does not take the generic
  walk back to its area (`walksBack` in `app/bots.js`); it walks in itself under those rules.
- Put the first two animals of a kind in by hand: breeding needs 2 adults.
- Protect pets with a name tag: named animals are never fed, shorn or culled. A lead does not protect an animal inside
  the box (the code does not look at leads).
- Make the field by hand, with its water: the bots never place water (they till only wet soil).

**Not done by the bots:** building pens, catching or leading animals, placing water, planting sugar cane, cooking meat,
horses, wolves, cats or any other animal.

## Limits

- Bots defend themselves against hostile mobs only (see above). They avoid
  digging into fluids or drops (see Sealing) but do not recognise players'
  builds: the only protection is `PROTECTED_AREAS`, where the pathfinder may
  neither break nor place. They cannot cross dimensions.
  `mine`/`chop` do break blocks: do not point them at player builds.
- Pathing uses Mineflayer's default movements without sprint, parkour or
  diagonals (server pull-backs), so it may dig through and bridge over blocks
  outside protected areas; a goal it still cannot reach is reported as
  "could not reach".
- BotGate admits names `bot0`..`bot99` by source address, and the mcbots container is one address on the `/29` network (gateway .1, Velocity .2), so the `/29` does not limit the bot count (checked 2026-10-10 against `BotGate.java` and `minecraft/default.nix`). Bots log in 4.5 s apart because Velocity rate-limits logins per address. CPU is the real limit: one Node process (see Performance).
- The dashboard trusts the `Tailscale-User-Login` header. Only `tailscale serve`
  (host) and containers on `mcbots` (Velocity) can reach it; keep it that way.

Reservation counters: `/api/debug` shows per bot `claims {granted, refused,
timedOut}` (timeouts = the hub did not answer within 3 s) and, for remote bots,
a `workers` summary per host; the Debug panel prints them as "reservations".

## Shipping to the lab

`tools/ship-claude [--dry-run] SHA...` prepares a ship from a branch: clean
detached worktree on `origin/main`, `cherry-pick -S` (your GPG key), signature
check, build of the committed `bandit-lab` revision, then it prints the exact
`git push origin HEAD:main` line and stops. It never pushes; the push deploys
within the hour. `--dry-run` skips signing and the build. Test:
`tools/ship-claude.test.sh` (throw-away repos, asserts nothing is pushed and the
dirty tree does not leak).

## Troubleshooting

- Bot offline, "logging in too fast" / throttled: wait; the runner backs off
  itself. Do not restart repeatedly.
- Kicked with a not-whitelisted/online-mode message: BotGate refused it. Check
  `sudo docker logs velocity 2>&1 | grep -i botgate` for the decision line (name
  pattern or source address). The name must match `^(bot[0-9]{1,2}|MisaBot|EM_Trader)$` and come
  from the allowlisted source.
- Other Velocity problems: `sudo docker logs --tail 100 velocity`.
- Dashboard: `sudo journalctl -u docker-mcbots -u mcbots-https -n 50`,
  `sudo docker logs --tail 100 mcbots`. HTTPS unreachable: `tailscale serve status`,
  then `sudo systemctl restart mcbots-https`. 403: your Tailscale login is not in
  `ALLOWED_TS_LOGINS`, or the request bypassed `tailscale serve`.
- Bot stuck at a block (dashboard shows the same position, ~20 server
  corrections per second, "breaking the block frees it"): Paper 26.2 refuses a
  position whose box touches a block face exactly (gap 0.0), while a gap of
  1e-6 is accepted. Mineflayer's collision ends exactly flush, so the server
  pulled the bot back every tick. `app/physicsfix.js` makes every horizontal
  collision stop 1e-4 short (found 2026-10-08 with raw position packets against
  a one-block step; fixed and checked with 3 round trips to -104 71 -7, 0
  corrections). Widening the player box instead does not work: prismarine-physics
  lets a box that already overlaps a wall walk straight through it. If it
  returns, count `forcedMove` per bot first; `unwedge()` in `bots.js` only
  re-centres as a last resort.
- "digging X at ... got no answer": the server never confirmed a break within 25 s.
  `digAt()` now stops the dig, waits up to 3 s until the bot is on the ground and out of
  water, and digs once more; the first event says `trying once more: held ..., onGround ...,
  inWater ..., effects ..., dist ..., est ... ms`, a second failure says `skipped`.
  Measured 2026-10-10 (bot6, `mine redstone_ore 16` at y -47..-55): 5 first digs got no
  answer, all with the right pickaxe held, on the ground, dry, no effects, 1-3.5 blocks
  away, and all 5 worked on the second try, 0 skipped. So the cause is not the held
  item, airborne or water; it is a lost first dig that a fresh one fixes (a rejected or
  ignored start packet is the likeliest, unproven). Separate finding: minecraft-data
  gives ores the material `incorrect_for_wooden_tool` instead of `mineable/pickaxe`, so
  mineflayer's `digTime` ignores the pickaxe speed for every ore (`est 6750 ms` for
  deepslate redstone with a diamond pickaxe; vanilla takes about 840 ms).
- Image changed but the old one runs: the image tag is the Nix store hash;
  `sudo systemctl restart docker-mcbots` after activation.

## Performance

Profile 2026-10-10 (local stage, four bots: log shift, stone shift, coal mine, idle; 10 min, `NODE_OPTIONS="--cpu-prof"`): the process was busy 52 % of the time (about 0.6 of a core) and the top self-time was the pathfinder asking for blocks: `Block`/`fromStateId`/`getBlockEntity`/`Biome` in prismarine (about 111 s of 319 busy seconds), because each A* node looks at the same neighbours dozens of times and every lookup built a new Block. `app/pathcache.js` now returns the same Block within a 100 ms window; the same run then needed 262 busy seconds (-18 %) and the Block construction fell to about 46 s. The next items are the pathfinder's own `digTime`, `bestHarvestTool` and `getNumEntitiesAt`. Runs differ with what the bots happen to do, so compare busy seconds over equal mixes only.
