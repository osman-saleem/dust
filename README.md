# Dust

Dust is a Three.js island survival and building game. It now runs as a shared
multiplayer world over WebSockets.

> **Owner feedback round (2026-12-25, owner-trial branch `feature/owner-feedback-round`):**
> fifteen follow-up fixes are implemented and verified on the branch, awaiting
> owner trial: bots close doors and eat/forage real food, fill both furnace ore
> slots, build more furnaces and never a 2×1 base for teams of 3+, idle bots
> take real work under strategy auto, the Tool Cupboard protection radius is
> **30 m** (60 m spacing), a new **Half Wall** building block exists for all
> four tiers with LODs and appears in generated bases, triangle foundation
> sides block the player, zero hunger/water drains 1 health/s, fall damage is
> height-based, `/team_create` and `/stopserver` exist, chat scrolls,
> Bow/Arrow recipes and crafting categories are updated, and inventory
> drag/drop supports stack merging, middle-click half-splits, shift-click
> transfers and click-positioned ghosts. See the final README section
> “Owner feedback round (2026-12-25)” for details and probe evidence.

> **Plan for bots after navigation:** [`docs/living-bot-plan.md`](docs/living-bot-plan.md)
> — what to reuse, what must change, and the ordered slices for shared movement,
> physical blueprint construction, discovery and survival, universal combat,
> adaptive raids, and long-lived organic variety.

> **Base-game prerequisites + Slice A/B retrofit status (2026-12-23, owner-trial
> branch `feature/base-game-prerequisites`):** implemented and verified on the
> branch, awaiting owner trial. Player identity/operator gate, Escape-menu
> rename, the one-time Rock + Torch starter reset, Rock/Torch/Stone Axe/Stone
> Pickaxe, a full real-model inventory icon audit, Sleeping Bags (death-screen
> respawn list, 5-minute cooldown + 100 m propagation, server-authoritative
> random beach respawn, hold-E Rename/Give, Hammer pickup), Tool Cupboard
> (foundation/floor only, 30 m build-authorization protection, hold-E
> Authorize/Deauthorize + Clear, 60 m no-overlap, never pickable) and Hammer
> pickup of every other owned deployable are in place. Slice A/B are retrofitted:
> ordinary builders start with Rock + Torch, bootstrap Stone Axe + Stone
> Pickaxe, build a ≥1×2 target (default `compact` 1×2 bunk) and must physically
> install a Sleeping Bag + Tool Cupboard before completion; the old 1×1 `hut` is
> sandbox-only. Slice C+ is not started. See “Base-game prerequisites” below.
> `AGENTS.md` section 0 records the owner's standing expectation to reuse
> existing code, models, icon pipeline, radial menus and interaction conventions.

## Base-game prerequisites (2026-12-23 owner trial)

This branch implements [`BASE_GAME_PREREQUISITES_HANDOFF.md`](BASE_GAME_PREREQUISITES_HANDOFF.md)
and the required Slice A/B retrofit. Summary of the player-facing behaviour and
the invariants the probes pin down:

### Identity, operators and rename

- **ME is the persistent browser token.** The first tab stores its opaque token
  in `localStorage['dust.playerToken']` (plus a per-tab `sessionStorage`
  mirror); reloading or restarting the server resumes the same player id/token.
  Extra tabs opened while that profile is online are **new players** with
  distinct ids/tokens — the tab never hijacks ME and `localStorage` keeps ME.
- **Operators are host-local by default.** A connection whose remote address is
  the server host's own address (loopback or any local interface address,
  IPv4-mapped IPv6 normalised) starts as an operator; every other remote
  address is a regular player. Extra host tabs are operators by address, not by
  tab order. An explicit `/operator grant <playerId>` / `/operator revoke
  <playerId>` is authoritative and survives reconnect/default logic.
- **Every slash command is operator-only** — `/help`, `/give`, `/spawnbot`,
  `/buildrequest`, `/operator`, unknown commands and bare `/` alike. Regular
  players get a private “Operators only” system reply with no side effect;
  ordinary chat is still allowed for everyone. `/operator list` shows every
  human profile with its stable id, display name, operator/regular flag and
  online state. Any operator can grant/revoke any player.
- **Rename lives in the existing Escape/OPTIONS panel** (Character Name field +
  APPLY, Enter applies, validation in `#character-name-status`). The server op
  `player:rename` trims/strips control characters and accepts 1–18 characters;
  duplicate display names are allowed. `player:renamed` broadcasts the new name
  to every client (roster, remote avatar, chat, future backpacks) while the
  stable player id, token, operator flag, ownership, authorizations and bag
  records stay untouched. A returning profile keeps its renamed name even if
  the URL still carries a stale `?name=`; `?name=` only names a new character.

### Starter inventory and one-time migration

- A fresh character and every death respawn start with **exactly one Rock and
  one Torch** in hotbar slots 0/1 (inventory indices 24/25), with slot 0 (Rock)
  selected. No axe, pickaxe, hammer, plan, bow, arrows, doors, clothes or other
  items are granted. The kit lives once in `shared/game-rules.js`
  (`STARTER_KIT` / `starterInventory()`), consumed by the client default
  factory, server fresh profiles, respawn, migration and tests.
- **One-time legacy reset:** state version 3 (`MIGRATIONS[2]`) resets every saved
  profile (online and offline) to the starter kit, clears guns and bow state
  and selects the Rock slot; `starterKitRevision` on the room records the reset
  so later restarts never wipe inventories again. Equipment (worn clothing) is
  left alone. Rooms restored from an old save without the marker get the same
  one-time reset.

### Tools: Rock, Torch, Stone Axe, Stone Pickaxe

- Shared `TOOL_TABLE` in `shared/game-rules.js` is the single source for
  targets, yields, swing intervals and animation envelopes; client swings and
  server bot actions both use `toolCanHarvest`, `toolSwingInterval`,
  `toolYieldTotal` and the deterministic integer `toolYieldForHit` schedule
  (cumulative floor shares: exact totals, no rounding up, no lost units).

  | tool | targets | yield vs metal | interval | tree total | log total | stone-node total |
  |---|---|---|---|---|---|---|
  | `axe` / `pickaxe` (metal) | trees+logs / nodes | 100% | 1.0 s / 1.5 s | 1000 | 10 | 1000 |
  | `stone_axe` / `stone_pickaxe` | trees+logs / nodes | 75% | 0.8 s / 1.2 s | 750 (37/38 per hit) | 7 | 750 |
  | `rock` | **trees, logs and every node** | 50% | 1.4 s (2.1 s on nodes) | 500 (25 per hit) | 5 (0/1 alternating) | 500 |

  Node rewards scale the same way (metal 600 ore + 2 HQM → stone 450 + 1, rock
  300 + 1; sulfur 300 → 225 / 150; HQM node 400 + 20 → 300 + 15 / 200 + 10).
  Same hit counts per depletion (20 tree, 10 log, 14 node); metal behaviour is
  unchanged. A rock swing that lands on a node extends its cadence to 2.1 s
  measured from swing start. Stone tools/rock cannot substitute for the wrong
  target class (stone axe cannot mine, stone pickaxe cannot chop).
- **Recipes (Tools):** Rock = 10 Stone; Torch = 10 Wood + 5 Cloth; Stone Axe and
  Stone Pickaxe = 200 Wood + 100 Stone each. Models reuse the axe/pickaxe
  silhouettes with stone heads + wooden handles; the rock is a bare rough hand
  stone. All use the existing equip/swing/release viewmodel pipeline and have
  held, world-drop and transparent icon models.
- **Torch:** starts **off** on every equip and when switching away; right-click
  while it is the held item toggles on/off freely (no fuel/burnout) and cannot
  conflict with the bow draw, hammer upgrade wheel or build placement. When lit
  it drives a warm pooled `PointLight` with **12 m** radius (fixed pool of 8,
  2 on the low-end profile — never adds/removes lights on toggle), with flame
  and ember exempt from night tinting. `torchLit` replicates to remote
  observers, whose BlockyPlayer avatars show the held torch/flame and feed the
  same light pool. Left-click with a torch does nothing.

### Real-model inventory icons

- **Every inventory item now uses a transparent 256×256 render of its real 3D
  model** (or the existing authored gun renders): 36 manifest ids in
  `item-icons.js`/`icons/` — the previous 16 plus `hammer`, `metal_door`,
  `armored_door`, `metal`, `high_quality_metal`, `sulfur`, `charcoal`,
  `gunpowder`, `cloth`, `bandage`, `c4`, `berries`, `rifle_bullets`,
  `9mm_bullets`, and the six new items `rock`, `torch`, `stone_axe`,
  `stone_pickaxe`, `sleeping_bag`, `tool_cupboard`. Rifle/Uzi keep their
  authored `./icons/rifle.png`/`uzi.png`; the five clothing items keep their
  equipment renders. No flat canvas/procedural item icon code remains in stage
  07; `RENDERED_MODEL_ICON_IDS` is derived from the manifest, and
  `ITEMS[id].iconKind === 'rendered-model'` + `iconModel === 'icons/<id>.png'`.
- Generate/refresh with `node dbg/render_item_icons.js` (BASE_URL to an isolated
  server; existing 16 renders are byte-stable). `SHOT=1 node
  dbg/task55_model_icons_world_models.js` audits the whole catalog, alpha
  cutouts and real inventory slots. Missing world drops for bandage, berries,
  refined materials, gunpowder, cloth and both ammo kinds were wired to their
  real models through stage 15 `buildItemMesh`.

### Sleeping bags and death/respawn

- **Item:** `sleeping_bag` — Sleeping Bag, Items category, **30 cloth**.
  Deployable on bare ground **or** a foundation/floor through the ordinary
  placement/ghost/collision/replication/save path; owned by its placer's stable
  player id. Model is a rolled olive bedroll (0.95 × 1.9 × 0.26 m); low
  walk-over silhouette (no blocking collider); the Tool Cupboard is the only
deployable that blocks a bag's placement via the 30 m rule.
- **Death screen:** the bottom strip lists **all sleeping bags owned by the
  dying player and only theirs** (name, `Available`, or `Cooldown m:ss` with a
  live countdown; on-cooldown buttons disabled). `#respawn-btn` (“RESPAWN AT
  RANDOM BEACH”) sits to the right and is always enabled, even with bags
  available or on cooldown.
- **Random beach respawn:** server-authoritative, injectable/seeded RNG picks a
  dry (height 0.45–6 m), low-slope shoreline point (open water within 160 m
  seaward), clear of structures, deployables, trees, nodes, client-reported
  static nav obstacles and players. It never changes any bag cooldown.
- **Bag respawn:** choosing an available owned bag teleports the player to a
  safe standing point on/adjacent to the bag's host surface, restores full
  vitals + the starter kit, and starts a **5-minute cooldown at respawn time**
  on that bag plus every other bag of the same owner within **100 m** of it
  (only owned bags participate; bags outside stay available). Cooldowns are
  server-owned expiry timestamps (`rec.data.cooldownUntil`) projected against
  the room clock — no client-side cooldown timer is authoritative, and an
  expired bag becomes selectable again without any reconnect. The physical bag keeps
  its identity, name and cooldown when given away; ownership is always by
  stable player id.
- **Hold-E radial (owner only):** exactly two options, `Rename` and `Give to
  Other Player`, rendered in the shared `#radial` ring/hub/wedge system with
  the same hold/release/cancel rules (0.32 s hold; Esc/blur cancel; click also
  selects). Non-owners get no wheel and a private “You do not own this sleeping
  bag.” notice. **Rename** opens a code-pad-styled modal; the server trims,
  strips control characters, rejects empty / >24 char names and broadcasts
  `bag:update`. **Give** lists the human players currently online (name +
  stable id); clicking transfers ownership server-side, the giver's list loses
  the bag and the recipient's gains it; `not_owner`, `same_player` and
  `player_gone` refusals are shown honestly.
- **Hammer pickup:** own a bag, hold the Hammer and swing at it to remove the
  real record and return a Sleeping Bag item through the authoritative
  inventory path; redeploying consumes it normally. Survivors: no duplicate
  records or stranded items across save/restore.

### Tool Cupboard, build authorization and Hammer pickup

- **Item:** `tool_cupboard` — Tool Cupboard, Construction, **1000 wood**.
  Foundation/floor only (server checks a foundation/floor polygon contains the
  whole 1.15 × 0.70 m footprint at the reported base height; bare ground is
  rejected `not_on_foundation`). Height 1.68 m with a matching solid collider.
  Born owned by the placer, **nobody is authorized at placement** (client
`authorized` lists are ignored). Two cupboards must stay ≥ **60 m** apart
(30 m protection circles must not intersect; 2 × 30 m) — a second placement is
  rejected `cupboard_too_close`. The Tool Cupboard can never be picked up.
- **Authorization:** a persisted, server-owned list of stable player ids
  (`rec.authorized`). Any player may authorize themselves with **E** on the
  cupboard (tap = idempotent explicit set) or via the hold-E radial; owner does
  not auto-authorize. The radial has two fixed wedges in the shared wheel:
  1. `Authorize` / `Deauthorize` — the same slot dynamically reflects the
     acting player's membership and sends an explicit desired boolean;
  2. `Clear authorization list` — disabled for unauthorized players; selecting
     it anyway is refused privately (`not_authorized`) and the server enforces
     that only a currently authorized player can clear. `cupboard:set`
     broadcasts the sanitized list to everyone.
- **30 m protection gate (server-authoritative):** `build:add`,
  `build:upgrade`, every `deploy:add` kind (doors, ladders, furniture, bags,
  cupboards) and `deploy:pickup` are rejected `cupboard_unauthorized` when the
  placement/pickup target lies inside a covering cupboard's radius and the
  actor is not authorized — before any charge/consume/world mutation. Client
  ghosts/buildbar show “requires Tool Cupboard authorization” and rejected
  deployables are removed locally with their item refunded. Breaking/removing
  structures or deployables, damaging trees/nodes, harvesting, opening/using
  doors/chests/furnaces, combat and C4 throwing/arming/detonation remain
  allowed inside an unauthorized radius.
- **Hammer pickup of deployables:** the Hammer's left-click swing at an owned
  placed deployable sends `deploy:pickup`; the room validates alive actor,
  ownership by stable id, Hammer in the authoritative inventory, 8.5 m reach
  and facing, covering-cupboard authorization, empty contents (chest items;
  furnace fuel/ore/output/on), no attached code lock (`remove_code_lock_first`)
  and inventory room before atomically deleting the record. Success broadcasts
  `deploy:remove {reason:'pickup'}` and returns the item via `inventory:set`
  (`reason:'deploy:pickup'`); redeploying consumes it. Refusals:
  `deploy:pickup:rejected` + chat feedback, nothing removed or lost. Every
  ordinary deployable kind is pickable **except `tool_cupboard`**
  (`not_pickable`).

### Slice A/B retrofit

- `/spawnbot` and `/work` create ordinary starter bots with only the shared
  Rock + Torch kit (no free tools); `/work` mine with the rock. `/base` and
  `/campaign` remain **explicitly labelled sandbox fixtures** that grant free
  metal axe+pickaxe for their showcases (never the construction economy path).
- `/buildrequest [compact|shed|lodge|townhouse|tower|auto] [seed]` defaults to
  `auto`; **`hut` is refused for bots** (1×1 sandbox-only `/basegen hut`).
  Bot blueprints are version 2 and must be ≥ **1×2 tiles (6 m × 3 m)**; the new
  default/minimum **`compact`** style builds an explicit 6 × 3 m 1×2 bunk with
  door, small chest, furnace, sleeping bag and tool cupboard. `auto` and
  terrain retries fall back to `compact`, never below 1×2.
- **Completion package:** every bot blueprint requires the old package plus a
  physically installed, owned **Sleeping Bag** (30 cloth) and **Tool Cupboard**
  (1000 wood, on a foundation/floor tile). Missing/uninstalled slots reopen the
  ledger like any other target. The builder installs the cupboard and then
  **self-authorizes** through the same authoritative `cupboard:set` path (new
  ActionRuntime `cupboard_authorize` + WorkerRunner step) so all later
  build/place orders pass `_cupboardGate`; a human removing a piece or clearing
  the authorization list reopens work which the builder re-authorizes/rebuilds.
- **Stone bootstrap & economy:** ordinary builders start Rock + Torch only,
  gather the tool materials with the rock (50% yield), **craft and equip both
  Stone Axe and Stone Pickaxe (200 wood + 100 stone each) before bulk
  gathering**, then use the 75% stone tools for main gathering. For the compact
  bunk the raw demand is **wood 3620 / stone 400 / cloth 30** (no smelt):
  rock-only 17 tree hits (425 wood) + 6 stone-node hits (214 stone), then 86
  stone-axe tree hits (3195 wood), 4 stone-pickaxe node hits (186 stone) and 3
  hemp plants (30 cloth). `ProductionPlanner`/`blueprintDemand` include the
  tool bootstrap and a real cloth path (hemp: WorldView hemp catalog, `/buildrequest`
  + `/buildstatus` client scene `hemp` rows, WorkerRunner `pickHemp`, reused
  `pick_hemp` action).
- **Legacy saves:** blueprint v1 sites (including the old 1×1 hut) still load
  for inspection but are marked **legacy** — paused, not complete, no dispatch
  and resume refused; new generated sites are always v2 with both new required
  slots.


## Play

1. Install Node.js 18 or newer (no npm packages are needed).
2. Double-click `start-server.bat`, or run:

   ```powershell
   node server.js
   ```

3. Open <http://localhost:8021/>. To play with someone on the same network,
   give them `http://<your-computer's-LAN-IP>:8021/` and allow Node through
   the firewall if Windows asks.

Everyone who opens the same server URL joins the shared `main` room and sees
the same island, players, buildings, deployables, dropped items, arrows,
tree/resource damage, furnace progress and day/night clock. The top-right HUD
shows connection state and who is nearby.

Optional URL parameters:

- `?name=YourName` chooses a display name (otherwise a guest name is assigned).
- `?room=other-room` creates a separate shared world for testing or groups.
- `?quality=low` / `?quality=high` forces the graphics profile. Left unset,
  Dust automatically selects **low** on integrated Intel/AMD and basic GPUs
  and **high** on discrete NVIDIA/AMD cards; see “Low-end / integrated-GPU
  rendering profile” below. A `localStorage['dust.quality']` value of `low`
  or `high` is honored when no URL override is present.

Multiplayer is automatic when the page is served by `server.js`. If the
WebSocket cannot be reached (for example, a plain static file server), the HUD
shows **Offline · solo** and the single-player game remains playable.

### See the demo bots

Ordinary Dust launches have no bots. To preview the Phase 1 server-owned
actors, stop any normal `node server.js` process (Ctrl+C), start Dust with the
opt-in demo seed, and open or refresh the page:

```powershell
node server.js --demo-bots
```

As soon as the first living player joins a room with no bots, two real bot
players appear on the slope directly in front of the default spawn: **Blue
Scout** (`BOT · blue`, holding a rifle) walks a repeating loop 3–6 m ahead,
and **Red Runner** (`BOT · red`, holding an axe) patrols a slower loop on the
right. They are normal remote avatars with name tags, walk animation and roster
rows; no console commands or client changes are needed. The controllers only
stand or walk fixed points, so they do not decide to shoot by themselves; you
can still shoot them with a normal Rifle. `--bots` and `DUST_DEMO_BOTS=1` are
aliases, and the port remains optional (`node server.js 8123 --demo-bots`).
The seed runs once per fresh room and is persisted like any other bot; a room
that already contains a bot is left alone.

To try it beside a server already running on 8021 without stopping it, give
the demo its own port and state file (PowerShell):

```powershell
$env:PORT='8022'; $env:DUST_STATE_FILE=(Join-Path $env:TEMP 'dust-bot-demo.json'); node server.js --demo-bots
```

Then open <http://localhost:8022/>. The expected first-person view is
`dbg/agents_demo_spawn.png`.

## Chat commands

Press **T**, type a slash command, and press **Enter** (the chat composer closes
back to gameplay as with ordinary chat):

```text
/spawnbot              spawn a standing bot named Scout
/spawnbot Nova Prime   spawn a bot with a custom display name
/team_create [size] [name]   spawn [size] bots in a line on the aimed dry ground (default 4) and assign every one to team [name] (default Squad; name is one 1-24 char token of letters, digits, _ or -)
/work                  beside an ore node, spawn a Miner with a visible job
/work Rigin            same, with a custom bot name
/help                  list the available commands
/give [item] [amount]  give yourself any item at any stack size (amount defaults to 1)
/day                   make the shared world daytime (noon)
/night                 make the shared world nighttime (midnight)
/spawnnode [stone|metal|sulfur|high_quality_metal]   spawn an ore node where you look
/spawntree [pine|birch|maple|spruce]                 spawn a real tree where you look
/spawnhemp                                           spawn a hemp bush where you look
/groupbuild [compact|shed|lodge|townhouse|tower|auto] [seed]   make ALL free ordinary starter bots one work crew and build a base where you look (no nearby resources required; they explore, find and bootstrap)
/team <botId> <teamId>                               reassign an existing bot to a 1-24 character team id (two ordinary groups in one room)
/teambuild <teamId> [compact|shed|lodge|townhouse|tower|auto] [seed]   same as /groupbuild, limited to ordinary starter bots on that team
/stopserver                                         save world state cleanly through the same flush path as Ctrl+C/SIGTERM, then shut the server down (operators only)
/strategy [status [teamId]]                        show Slice E group beliefs, base evidence, intents, decision reasons, team armament, armory bills, registered fighters, kills/loot and raid phase
/strategy auto <teamId> on|off                     enable/disable automatic scouting, strategy and adaptive raids for that team
/strategy scout <teamId> [targetTeamId] [trips]    order real LOS scouting trips (default 3)
/strategy raid <teamId> <targetTeamId> [acceptedRisk]   request a raid; refuses or prepares a real package first when unready
/strategy decide <teamId> | standdown <teamId>     force one strategy decision, or cancel trips/intents/raid and disable auto
/noclip                                               toggle collision-free 3D flying
/kickbots                                             remove every bot from the server
/squad [squadId] <attack|hold|retreat>               set real tactical squad orders (tactics-enabled rooms)
/formation <squadId> <line|column|wedge> [spacing]   opt-in squad formation slot spacing
/role <botId> <leader|follower|flanker>              assign a tactical fighter role
/tactics [rifle|bow|patrol]                         start a tactical bot demo where you look
/base [quick|raid]                                  start a production demo yard where you look
/mission [status]                                   start a full two-base raid demo where you look
/campaign [status]                                  start the autonomous tools-only arms race in a fresh room
/basegen [style] [seed]                             generate a base blueprint and place it on the ground you look at
/walkto [botId] [x z [storey]|stop]                  walk a /spawnbot bot to aimed ground or explicit X Z; enters real bases/doors/stairs
/navstatus [botId]                                  show that bot's walk status, storey/surface, doors and path stats
```

### Base blueprints (`/basegen`)

Aim at dry open ground, press **T**, type `/basegen [style] [seed]`, and press **Enter**. Generation is terrain-first: seeded normal layouts (`auto`, `shed`, `lodge`, `townhouse`, `tower`) are tried first and can rotate toward uphill ground, use deep per-foundation terraced stone skirts on a slope, and slide their anchor along your aim away from you when the full footprint would otherwise spawn through you. The reply reports any slide. Normal generated bases now require **at least two ground-floor furnaces** (scaled with the crew the base is for: 2 for 1–3, 3 for 4–7, 4 for 8–11, 5 for 12–15, 6 for 16, clamped by real tile packing) and place a ring of **1.5 m Half Wall parapets** on the outer edges of the top roof; the /basegen sandbox still permits the explicit 1×2 `compact` bunk (one furnace, no half walls) and the sandbox-only `hut`. On a bot build request a team of **3 or more** never gets the 2×1 compact bunk: explicit `compact` is refused and auto/downgrade chains drop compact, so the crew must fit a larger generated base or the command refuses honestly (aim at a larger open dry patch). Normal bases keep sealed walls, real doors/airlocks, supported multi-storey stairs with open stairwells, furnace/chest/door requirements and optional furniture spots validated when full. Everything is ordinary replicated/persistent world state. Blueprint data, terrain rules, future `expandbase` hooks and tests are in [docs/base-blueprints.md](docs/base-blueprints.md).

### Bot showcase commands (`/tactics`, `/base`, `/mission`, `/campaign`)

These are the playable entry points for the Phase 5/6/7 bot systems (the same
systems the `dbg/*_unit.js` probes drive). The start forms take the strict
centre-screen ground hit like `/spawnbot`: press **T**, aim at open dry ground
within 44 m, type the command, press **Enter**. They run through the normal
room tick, so you can just watch the bots; everything is authoritative and
replicated.

- **`/tactics [rifle|bow|patrol]`** enables the TacticalRuntime in this room
  (if needed), builds/reuses a local real-terrain navigation arena around the
  aimed point and spawns real registered fighters with reserve ammo:
  - `rifle` (default): Blue `Rifle Leader` (leader) + `Flanker` (flanker
    role) vs Red `Red Leader` + `Red Wing`; each has a rifle and 64
    `rifle_bullets`. They react, aim/fire, reload from reserve, flinch when
    hit, get suppressed by near misses, take cover, retreat, call out and
    flank on their own. **Demo pacing:** the teams stand 12 m apart with demo
    HP 200 and aim error 10° — the skirmish now runs ~30–40 s (first death
    ~30 s, resolution ~35 s) instead of dying in ~3 s at point blank with
    default stats. Suppressions, flinches, reloads and retreats still occur
    during it. (Before this tune, 5 m apart / aim error 2.5° / 100 hp killed
    the first bot at ~1 s and resolved at ~3 s.)
  - `bow`: Blue `Archer` (bow + 24 `arrow` quiver) + Blue `Guard` (rifle
    follower) vs Red `Red Scout` (rifle leader), 10 m apart with 6° aim error
    (~16 s fight) — watch real arrows launch and the 900 ms nock/reload.
  - `patrol`: Blue leader + follower walk a looping 4-point patrol with real
    navigation and no opponents until you add some with `/tactics rifle`.
  The reply lists bot names and ids. Steer the same fighters with `/squad
  blue hold|attack|retreat`, `/formation blue wedge 2`, `/role <botId>
  flanker`. Aim at open flat land for line of sight; a fresh room is safest.
- **`/base [quick|raid]`** provisions a real yard where you look: a
  foundation_sq build, a chest and furnace deployable (broadcast through the
  ordinary `build:add`/`deploy:add` messages), chest stock, real worker bots
  and a BaseManager plan:
  - `quick` (default): one `Base Worker`; chest has wood20; bill `build_plan`
    x1 — the worker withdraws 20 wood, crafts 5 s and deposits build_plan1
    (about 10–20 s).
  - `raid`: two `Base Worker`s; chest has sulfur_ore100, wood400, metal10;
    furnace fixture; bills gunpowder x5 → rifle_ammo x1 (`after:
    ['gunpowder-bill']`): real smelt sulfur100 (wood84), burn charcoal
    (wood105), five gunpowder crafts, then the dependent ammo bill consumes
    gunpowder5 + metal10 → rifle_bullets3. The furnace lights up and produces
    sulfur100 + charcoal151; final chest is rifle_bullets3, wood211, charcoal1.
    This takes a few minutes of real time — watch the furnace and chest.
- **`/mission [status]`** is the Phase 7 raid showcase; use a fresh room
  (`?room=...`) for it. Around the aimed point it builds two real yards along
  an axis perpendicular to your view so neither base sits under you: Blue's
  foundation + 48-slot chest (`mission-1-blue:e1`) and Red's foundation, a
  separate forward foundation carrying a real 3 m wall directly on the aim
  point, and Red's loot chest (`mission-1-red:e1`). Blue starts with an
  empty-handed `Raid Leader` + `Raid Breacher`; the real blue chest holds the
  authored strike package `rifle` x2, `rifle_bullets` x24, `c4` x2. Red
  `Red Guard` + `Red Watch` are a registered red TacticalRuntime squad with
  real rifles/ammo (authored demo health 90, aim error 16°, reaction 650 ms).
  Red's chest holds the loot `high_quality_metal` x5 + `metal` x20. Blue's
  aim error is 3°, reaction 300 ms, demo health 150; both sides use
  `retreatHealth: 0` in this showcase so the assault fights to a decision.
  A real `BaseManager` (no bills/workers; plan target = the blue chest) gates
  the campaign on actual chest stock. Then normal room ticks drive:
  `preparing -> equipping` (both bots withdraw their real rifle + 12 bullets;
  the breacher also withdraws both C4 and equips the rifle) `-> staging ->`
  `travel` (real navmesh walking to the wall) `-> breach` (the breacher gets a
  real tactical `breach` order, plants both C4 charges on the wall, waits for
  each real fuse) `-> assault` (blue `attack` orders; both sides fire real
  rounds; the wall survives the first explosion with `c4Damage 1` and breaks
  on the second) `-> loot` (a living raider withdraws the red chest) `->`
  `returning -> depositing -> complete` (the loot is physically in the blue
  chest and no longer on a bot). Measured deterministic probe run: 839 x
  50 ms ticks (~42 s simulated), both blue raiders alive at 150 hp, both red
  defenders dead, 78 shots / 10 hits recorded by tactics, final blue chest
  `high_quality_metal:5, metal:20`, red chest empty. The command broadcasts
  one Dust chat line per phase and `/mission status` prints the live
  status/phase, blue and red alive counts, wall state and failure reason.
  Losing the breacher before the wall falls fails cleanly (`breacher_lost`)
  and puts survivors on `hold`.
- **`/campaign [status]`** is the complete Phase 7 autonomous arms race; it
  needs a completely fresh room (`?room=...`; no bots, bases, build/deployables,
  navigation arena or mission yet). Around the aim point it builds two exactly
  mirrored real bases (Blue foundation/chest/furnace at -U, Red at +U, with
  Red's chest and furnace the point-reflections of Blue's) and places four
  real raw resource sites per faction: a metal node, a sulfur node, a
  high-quality-metal node and a real tree. `Blue Raider` + `Blue Quartermaster`
  and `Red Sentinel` + `Red Forgehand` each start with **only an axe1 and
  pickaxe1**; both chests contain zero produced items. Red's chest holds only
  non-ingredient loot (`bandage` x3 + `berries` x12). Each base has its own
  real `BaseManager` and furnace, with bills `uzi` x1 and `9mm_bullets` x1 (the
  game's real 4-round recipe) and no hand-written jobs. The managers really
  chop/mine the nodes, smelt metal210 + high_quality_metal10 + sulfur100 +
  charcoal in their own furnaces, then craft each base's own complete strike
  package `uzi:1, 9mm_bullets:4` into its own chest. Blue's MissionController
  stays in `preparing` until `readiness()` proves that real package exists,
  then withdraws/equips it and launches a real raid (no wall in this compact
  open-yard package: `equipping -> staging -> travel -> assault -> loot ->
  returning -> depositing -> complete`). Red's `DefenceController` waits for
  its own produced package, withdraws/equips it with real WorkerRunner
  actions, registers `Red Sentinel` on the red tactical squad and stands it on
  `hold`. Its `onArmed` hook then uses `BaseManager.addBill()` to add a real
  `build_plan` x5 reserve bill; the same now-armed worker gets dispatched back
  to a real running craft job. When Blue reaches the yard the mission's
  `assault` transition issues the defend alert: `TacticalRuntime` records
  `tactic:defense_order`, switches Red to `attack`, sees the hostile while the
  craft action is busy, cancels/refunds that action and interrupts Red
  Sentinel's **same** WorkerRunner run (`worker:interrupted`,
  `tactic:worker_interrupted`, `tactic:defense_order`). If the threat clears,
  the existing tactical resume path calls `worker.resume` on that same run and
  records `tactic:defense_resumed`; `dbg/tactics_defense_unit.js` proves the
  craft is refunded, the job resumes and finishes as build_plan1. In the
  full campaign both sides fire real uzi rounds: measured deterministic run
  finishes at **9761 x 100 ms ~= 976 s (~16.3 min real normal-speed)** in
  budget, Blue's raider survives at 136 hp, Red Sentinel dies, Blue hits 7
  times and Red fires 4 shots / lands 1 hit (tactics totals 19 shots, 8 hits).
  Killed bots now physically drop every inventory stack as ordinary world
  drops (`Room.dropBotLoot` / `drop:add`) at the body; Red's death drops its
  uzi, ammo, axe and pickaxe, fails/invalidate its active reserve bill/job
  (`removed`) and releases all reservations. Loot `bandage3 + berries12` is
  physically withdrawn from Red's chest, carried home and deposited into
  Blue's chest. One public Dust line is printed per mission phase plus an
  arming line and the tools-only starting explanation; no commands/jobs are
  needed during the run. `/campaign status` prints Blue mission status/phase,
  both chests' uzi/9mm counts, both managers' bill statuses, Red defence state
  and the defender's tool/tactical/defending state. Full normal-speed run
  takes roughly 16–17 minutes; watch the real furnaces/bots meanwhile.
- Arena sharing: `/tactics`/`/base` reuse an existing arena (e.g. from `/work`)
  only when the aimed point is inside its bounds. `/mission` additionally
  requires its whole two-base layout to fit inside the arena (about 20 m
  around the aim point); an existing small arena is refused with fresh-room
  guidance. `/work` itself needs a room with no custom navigation arena yet,
  so run `/work` before `/tactics`, `/base` or `/mission` in the same room, or
  use a fresh room (`?room=...`).
- `node dbg/showcase_commands_unit.js` **11/11** covers: `/help` listing both;
  missing target / unknown modes refused with no side effects; `/tactics`
  rifle spawns/registers 4 fighters (leader+flanker vs leader+follower) with
  rifle + 64 bullets and they really fire in simulated room ticks; `/squad
  blue hold`, `/formation blue wedge 2`, `/role <id> follower` work on them;
  `/tactics bow` archer fires a real arrow owned by it; `/tactics patrol` walks
  with real navigation (searchMoves>0, no shots); `/base` quick provisions the
  yard and completes build_plan1; `/base raid` completes the full
  gunpowder→rifle_ammo chain with the real furnace and expected final chest.
  `node dbg/mission_unit.js` **13/13** covers `/mission`: help + client
  look-ray target regex; no-target/unknown-mode guards; `BaseManager.readiness`
  live stock report; the start state (real builds/chests/bots,
  red squad registration, empty-handed blue); second-start refusal; the
  missing-rifle readiness gate holding `preparing` then advancing after
  restock; the full nine-transition run with physical withdrawals, staging
  movement, two real C4 explosions, real gunfire hits, loot carry-back and
  final chest contents; `/mission status`; and the `breacher_lost` failure.
  `node dbg/campaign_unit.js` **13/13** is the Phase 7 acceptance probe:
  tools-only fresh-room start; both mirrored bases' independent raw-node→
  smelt→craft production with real readiness gates; actual gathered/smelted
  conservation; Red arms from its own package and returns to a real job;
  defend alert + real craft-job interrupt; full autonomous raid through loot
  deposit with both sides firing; `/campaign status`; death drops/job
  invalidation/reservation release; and optional unknown-target scouting
  (SC1, real WorkerRunner waypoint movement then discovery reveal).
  `node dbg/tactics_defense_unit.js` **6/6** covers the general visible-threat
  defense interrupt while a timed WorkerRunner craft is busy: no damage needed,
  craft refunded, same run suspended, held while threat fresh, resumed after
  `forgetMs` and completed; explicit `hold` never triggers it.

### Administration and flight commands

- **World spawns.** `/spawnnode [type]` defaults to stone when omitted and
  accepts `stone`, `metal`, `sulfur` or `high_quality_metal` (aliases `hq`,
  `high_quality`). `/spawntree [type]` defaults to pine and accepts `pine`,
  `birch`, `maple`, `spruce`. `/spawnhemp` takes no argument. Chat attaches the
  actual strict centre-screen ground hit; the server rechecks alive owner,
  authoritative aim cone,120m reach and solid surface like `/spawnbot`.
  Invalid types/missing ground return a clear private Dust reply and create
  nothing. Success broadcasts a room event so the requester and observers all
  materialize real geometry immediately: full-health harvestable nodes with
  collider triangles, full-size authored-species instanced+falling trees in
  reserved zero-matrix slots with trunk colliders/billboards, or procedural
  hemp in a reserved variant slot. Dynamic ids/slots (`stone-50001` etc,
  tree indices ≥30001, hemp ≥100001) are stable, saved in authoritative
  state/welcome/late joins, and their counts join the per-area respawn
  ledger, so they are not temporary client decorations.
- **`/noclip`.** Toggles a per-player free-flight mode. Real WASD moves
  horizontally relative to camera yaw at12m/s; Space rises and Ctrl descends at9m/s;
  holding Shift multiplies both by2.5 (measured27.99m/s fast vs12 normal in
  the browser probe). No gravity, collision, ladder drag or terrain snap runs;
  releasing Space/W hovers in place. Shift-flying is not sprinting (normal
  hunger/water drain). Toggle again to fall normally under ordinary physics.
  `window.__island.commands` exposes `noclip`, `noclipConfig`, `dynamicCounts`.
- **`/kickbots` and lethal cleanup.** `/kickbots` calls the authoritative bot
  removal for every live bot, cancelling its scripted action/worker/nav work,
  deleting it from `world.players` and broadcasting `player:leave` so the
  ONLINE roster and late joiners no longer see it. A bot killed by a lethal
  human gunshot or arrow is likewise removed immediately after its hit event
  instead of lingering as a dead actor. Live test spawned two real bots via
  chat then kicked both; node unit shoots a bot lethally and checks only the
  shooter remains. `node dbg/task65_commands.js` passes **24/24**, including
  real chat spawning all three entity types, invalid-type refusal, live and
  late-join materialization, persistent export/restore, real Space/Ctrl/W/
  Shift+W noclip flight, kickbots roster removal and zero page errors.

### Watch a working bot in-game: `/work [name]`

1. Walk up to any visible ore boulder (stone, sulfur, metal, or the pale
   high-quality metal). The nearest sulfur field to the usual spawn is about
   100 m away, around `x=150.9, z=34.3`.
2. Stand beside it, aim the reticle at **open ground next to the boulder** (not
   on the ore itself), press **T**, type `/work` or `/work Rigin`, and press
   **Enter**.
3. Watch the bot and the **BOT WORK** panel under the ONLINE roster. The new
   blue Miner walks to the real ore, equips a pickaxe, physically swings five
   times, carries the ore back, and deposits it into the yard chest. The panel
   shows `WORKING`, the current activity (`Walking — 4.2 m left`,
   `Pickaxe mining sulfur-50`, `Depositing sulfur_ore → chest at x, z`), a progress bar, hit count
   `0 / 5 … 5 / 5 hits`, ore gained, and step progress. The final card turns
   green: `DONE — Stored 107 sulfur_ore in yard chest at x, z`. The Dust start message explicitly names the newly built yard chest and its coordinates; HUD tool text follows the actual held tool and deposit/final text names the real chest destination. Stored is shown only after the real container slot contents changed.
4. `/work` is a **sandbox demo command**, not a resource-free survival
   recipe: it registers the real nearby client-rendered ore/tree locations,
   creates a local navigation arena, and provisions a foundation + empty chest
   yard behind the bot for that loop. Those are real world records/messages
   visible to every client. It works for an ore field; `/work` with no ore
   within18 m explains how to use it. The first camp in a room is reusable for
   later `/work` runs once its node is no longer assigned—aim at another open
   patch, since the previous Miner still stands on its yard stop. A different
   ore field needs a fresh room/server run because one Phase3 arena exists per
   room.

```powershell
# Fresh ephemeral real-browser demo (does not touch your running server)
$env:SHOT='1'; node dbg/work_chat_browser.js; Remove-Item Env:SHOT
# Fast server-only command/camp/HUD projection probe
node dbg/work_command_unit.js
```

The real-browser probe prints **7/7** and writes
`dbg/agents_worker_hud_gathering.png` (Miner mid-swing at sulfur with the blue
HUD showing `Mining sulfur-50`, `2 / 5 hits`, `+42 sulfur_ore`) and
`dbg/agents_worker_hud_complete.png` (green `DONE`, `107 sulfur_ore`, `4 / 4`
steps beside the actual yard chest). Normal `/spawnbot` remains useful for
placing a standing actor where you look; it intentionally does not assign
work. `/work` creates the worker and starts its script.

- **Where it spawns.** Aim the centre reticle at terrain or at a live
  structural floor/wall top, then open chat and send `/spawnbot [name]`.
  `client/stages/09-viewmodel-dragdrop.js`'s ground ray march gets a real
  world-space hit; unlike build aiming it uses strict mode and does **not**
  invent the two-and-a-half-metre fallback when looking at the sky. While
  typing, the camera stays pointed at that spot. The command attaches that
  look-ray hit (`target:[x,y,z]`) only to `chat:send`.
- **Server validation and spawning.** `server/commands.js` handles slash text
  inside `Room`'s `chat:send`; it never broadcasts or stores the typed slash
  text as player chat. It checks the sender is alive, reconstructs the look
  direction from the room's authoritative yaw/pitch at eye height, and requires
  the reported target to lie within that view cone, within **120 m**, inside
  the island, not underwater, and on the actual standing surface. Surface
  height is the shared deterministic terrain plus the tops of live structural
  pieces (`world.builds`). It then calls ordinary `room.spawnBot` with the
  server-recomputed ground y: a real ready, alive, server-owned blue-team Scout
  holding a physical axe, facing the spawner, with stable automatic id
  `bot-N`. There is no fake client. Max 64 bots/room; command bots are durable
  like any other bot and can be targeted by the existing gun/arrow rules.
- **Feedback.** A successful spawn broadcasts one blue-tinted Dust system
  confirmation to everyone (`Spawned Nova Prime (bot-2) on the ground at …`)
  and appends that confirmation to chat history. Failure/help feedback is sent
  privately to the requester and is not logged. Examples: aim at the ground
  when looking at the sky; only the ground in front when the target disagrees
  with the current view; too far; solid ground for a floating/mismatched y;
  underwater; dead; Bot limit reached. Unknown slash commands get a private
  `Try /help` reply.
- **Normal chat is unchanged.** Text not starting with `/` still broadcasts
  normally. Commands are case-insensitive. The composer placeholder now hints
  at `/work [name]`. `/spawnbot` still creates a standing actor with no
  automatic route/task. `/work` gives one bot an explicit four-step physical
  loop and publishes its live progress to the HUD; no general planner/job
  board exists yet.
- **Live bot-work HUD.** Every `WorkerRunner` transition/progress update
  broadcasts transient `{t:'worker:task', task}` to all clients. The task
  projection is bounded public text/numbers: bot id, run name, status/reason,
  current step/type/tool/ore/item, hit counts/gained primary reward, walking
  distance, cycle/step counts and final actual result. No inventory, sockets,
  paths or private lock data is included. The client stores it at
  `MP.botTasks`, includes snapshots in `welcome.tasks`, clears on leave, and
  renders `#worker-hud` under the roster with textContent-only dynamic values.
  Statuses are WORKING (blue), INTERRUPTED/PAUSED (amber), DONE (green),
  FAILED/STALLED (red), CANCELLED. Updates are limited to ~5 Hz on the same
  authoritative clock; final/interrupt events publish immediately. Manual
  `botRunScript` calls, not only `/work`, get the same in-game cards. The card
  remains as the last run status for that bot until replaced/removed.

### C4 demolition charges

- **Recipe and model.** C4 is craftable in Weapons for exactly **2,000
  Gunpowder → 1 C4** (normal editable 5 s queue time). Its code-built model is
  three olive explosive bricks held by dark tape bands with a black detonator,
  emissive red LED, studded keypad, aerial and red/blue/yellow ignition wires.
  The same model appears held, thrown, attached and in its drawn inventory icon.
- **Held throw and sticking.** While C4 is held (selected hotbar slot), a
  **left click throws one live charge** from the stack along the view
  direction with the existing item arc and gravity; the remaining charges
  stay in hand. Only that live charge (`throwC4FromHand`, `c4Live:true`)
  tests actual structural and closed-door colliders; when it touches a
  wall/floor/stair/foundation or door it stops, attaches to that piece's
  Three.js group (so a door swing carries it), and is excluded from pickup.
  Charges reaching terrain/other surfaces rest and still explode harmlessly.
  Each armed charge blinks its red LED with increasing urgency during its
  **7,000 ms** fuse.
- **Dragging out is an inert drop.** Dragging a C4 stack out of the inventory
  uses the ordinary item drag-out path: the whole stack arcs, lands and rests
  on the ground like any other dropped item, never enters a charge/fuse phase,
  and can be picked back up with E. It does not arm, stick, blink or explode.
- **Authoritative demolition.** Online the owner requests `c4:arm` against the
  physical target UID; the room validates it belongs to a real existing piece
  and owns the wall-clock fuse, broadcast `c4:armed`, explosion and removal.
  The room only accepts `c4:arm` for a drop created as live
  (`drop:add` with `c4Live:true`, preserved across snapshots/persistence);
  forged or accidental arm requests for inert dragged-out stacks are ignored.
  Every ordinary building piece absorbs its **first** explosion (recorded as
  `c4Damage`/`c4Hits`) and is destroyed by the **second** charge; a door is
  destroyed by **one**. Offline play follows the same two-hit/one-hit rules
  locally. Destroyed structures use the existing removal path and five-shard
  break debris. The explosion creates a short-lived expanding additive
  fireball/core, ground shockwave ring, 22 arcing embers, smoke and embers.
  Diagnostics: `window.__island.c4` exposes `charges` (live flying/armed),
  `inert` (dragged-out/dropped stacks), `stats.thrown/dropped/armed/
  detonated/structuresDestroyed`, `activeFx`, `durationMs:7000`, `buildHits:2`,
  `doorHits:1`, and `throwHeld`. `SHOT=1 node dbg/task60_c4.js` passes 29/29
  (deterministic room tests including inert arm refusal, early-tick, invalid
  target, two-hit wall, one-hit door and saved-state liveness; real browser
  craft, drag into hotbar, two real left-click throws that stick and explode
  on 7 s fuses, drag-out as an inert stack, a full-fuse wait with no
  detonation, and E pickup). `node dbg/task74_c4_throw_replication.js` passes
  9/9 (a second real client sees a held throw as a live remote charge and a
  dragged-out stack as remote inert, still pick-up-able). Screenshots
  `dbg/task60_c4_stuck.png`, `task60_c4_explosion.png`,
  `task60_c4_recipe.png`, `task60_c4_held.png` and
  `task60_c4_dropped_inert.png` inspected. Risk/scope: the blast damages only
  the attached structure, not nearby players/other structures; a target that
  is removed by another cause before expiry still detonates harmlessly.
  Regressions re-run: `actions_unit.js` 60/60, `persistence_unit.js` 25/25,
  `task13_multiplayer.js` 40/40, `task66_hotbar_swap.js` 10/10 and
  `task10_pickup.js` ALL PASS. Updated catalog regression
  `node dbg/task57_crafting_queue.js` 27/27.

### Bandages and the held application timer

- **Recipe.** The **Medical** tab now contains a **Bandage** card: exactly
  **5 Cloth → 1 Bandage**, taking the normal editable **5 seconds** in the
  crafting queue. Bandage stacks to 1,000, has its own drawn gauze-roll/red-cross
  icon and is never part of the default spawn loadout. Cloth comes from wild
  hemp bushes.
- **Holding and applying.** Put a Bandage stack on the hotbar and select it to
  hold its code-built 3D gauze roll (cream wrap ridges, red cross badge and
  curled tail). **LMB** starts a **3.000-second** application using real game
  time. Repeated clicks do not stack or restart it. Switching the held item,
  throwing the stack or dying cancels it with no heal and no consumption. At
  full health or with no bandage, LMB is a harmless refusal.
- **Healing.** Only completion consumes exactly one real Bandage and restores
  **+5 health**, clamped at 100. A partial application never heals. The HUD
  immediately shows the new health. Online the room measures the application,
  requires the persistent profile to hold a bandage, consumes it at completion,
  adds the fixed +5 itself and broadcasts `player:heal` plus authoritative
  player state to observers; early/spam finish requests are rejected.
- **Same timer animation.** While applying, the bandage's hotbar icon gets the
  same warm-gold `.reload-pie` ring as firearm reloads: at the start the whole
  disc is gold and a transparent wedge grows clockwise from the top as
  `--reload-gone` sweeps 0→360°, leaving the bandage icon visible underneath.
  It stays centred over the actual inventory icon in both normal gameplay and
  the open inventory, then is removed at completion/cancellation. Diagnostics:
  `window.__island.bandage` (`active`, `start`, `cancel`, `tick`,
  `durationMs:3000`, `heal:5`, `stats.started/completed/cancelled/restored`).
  `SHOT=1 node dbg/task59_bandage.js` passes 15/15 and writes inspected
  `dbg/task59_bandage_recipe.png`, `task59_bandage_holding.png`,
  `task59_bandage_timing.png` and `task59_bandage_applying.png` (inventory open,
  pie over the icon around one-third elapsed, health still 60).

## Wild hemp and cloth

- **Procedural hemp bushes.** The grassy island carries about 2,000 wild hemp
  bushes, scattered with a fixed seed and patch-noise probability across all
  four quadrants (not in the cabin clearing, rock, sand, snow or occupied
  collider space). Each is modelled entirely in code from low-poly stalks,
  palmate fans of narrow bright-green leaflets and clustered amber/green
  flower buds. Three vertex-coloured variants share three instanced draws, so
  the whole scatter costs almost nothing to render. Aim at a nearby bush to
  see **Press E to pick Hemp**.
- **Foraging yields Cloth.** Picking hemp with **E** removes the plant for
  everyone and adds **10 Cloth** to the player's inventory. Cloth is a new
  stackable raw item (cap 1,000) with its own folded-fabric icon. A full
  inventory refuses the pickup and leaves the bush standing. The server
  accepts the first removal per `hemp-N` id, includes harvested plants in
  snapshots and persistent state, and broadcasts live removal to every client.
- **Bots can forage too.** The authoritative bot action
  `room.botAct(id, 'pick_hemp', { id: 'hemp-N', point: [x,y,z] })` (no tool
  needed, within 4 m and facing the bush) completes through the normal timed
  action state machine, adds 10 Cloth to the bot's physical inventory and
  emits the same shared `hemp:pick` event. It rejects unknown/malformed ids,
  already harvested plants, out-of-range/not-facing targets and full packs.
- **Verification.** `SHOT=1 node dbg/task58_hemp_cloth.js` passes 13/13:
  catalog and bot-forage authority, duplicate rejection, persistence/late
  join, live island scatter and procedural model, real E pickup for a browser
  player, live replication to another client and errors. It writes
  `dbg/task58_hemp_bush.png`, inspected in first person for the leafy green
  bush and pickup prompt.

## Wild bushes, red berries, and eating

- **Existing bushes enlarged and fruited.** Every existing wild foliage bush
  (three existing procedural variants) is **2× its former world scale**
  (roughly 1.64–2.54 instead of 0.82–1.27); ferns and grasses are unchanged.
  Each of the 11,740 bushes carries six real red icosphere fruits seated on
  sampled rendered leaf vertices, facing outward in three dimensions. All
  70,440 berries share one instanced draw. Berries are independent: picking
  one hides only that sphere and leaves its five siblings ripe.
- **E pickup, individual five-minute regrowth.** Walk near a bush, look at one
  red fruit and press **E** on `Press E to pick Berries` to receive **one
  physical Berries item** (stack cap 1,000, drawn red berry-cluster icon). The
  room accepts one `berry:pick` per `berry-N` slice, records its own epoch
  timestamp, broadcasts it to everyone and includes picked slices in snapshots
  and persistent state. Each slice regrows independently **5 minutes
  (300,000 ms)** later through an authoritative `berry:ripe` tick broadcast;
  offline uses the same clock locally. Full inventories refuse pickup.
- **Holding and eating.** Drag Berries onto the hotbar and select the stack to
  hold a procedural cluster of glossy red drupes with stem and green leaves.
  **LMB** starts a **1.000-second** eat timer, drawn as the same warm-gold
  clockwise-clear `.reload-pie` over its hotbar inventory icon as firearm
  reloads and bandage application. Switching away/death cancels with no
  consumption. Only completion consumes exactly one Berries item and restores
  up to **+5 hunger AND +5 water equally**, each independently capped at 100.
  `window.__island.berries` exposes bush
  slices/stats/config (`regrowMs`, `durationMs`, `advance`) and
  `window.__island.berriesFood` exposes `active`, `stats`, `start`, `cancel`,
  `tick`, `durationMs:1000`, `restore:5`, `waterRestore:5`. `SHOT=1 node dbg/task62_berries.js`
  passes **14/14**: room duplicate/forged rejection, persistence, no early
  ripen, exact five-minute ripe event, enlarged/fruited live world, real E
  pickup, late real client sees hidden matrix, held model, real LMB timer pie
  over the icon, early no consumption and final 94→~99 for both hunger and
  water. Screenshots
  `dbg/task62_berry_bush.png`, `task62_berries_picked.png`,
  `task62_berries_holding.png`, `task62_berries_eating.png` inspected. The
  probe seeds hunger=94 for its arithmetic check; the later survival item
  makes natural depletion live, and the final held-berry check now uses the
  real draining hunger value.

## Resource density and island stewardship (respawn)

- **Eight-times denser ore.** Harvestable nodes now use a 60 m jittered lattice
  at 90% eligibility (old 120 m / 42%). The current seed yields **2,013 live
  nodes: 635 stone, 636 metal, 636 sulfur and 106 high-quality** — 8.18× the
  previous 246 and the same ~5% high-quality share. Hemp is about equal at
  1,990; dense but still perlin-patch weighted. All existing geometry,
  materials, hit counts, yields and collision clearances are reused.
- **Sections and targets.** At startup the client counts each initial living
  **tree species, ore kind and hemp** in 450 m map sections (785 section
  targets). The existing uneven Perlin-based forest/ground population is the
  target: dense sections may start with up to 189 pines, 19 stone nodes or 52
  hemp bushes while clear sections have a handful. Nothing is flattened to a
  uniform quota. When a count is below target, eligible dead slots of the same
  kind wait **60 seconds** after being harvested/felled, then one is revived at
  a newly sampled location inside the understocked section.
- **Weighted clear placement.** Random sites are accepted only on green valid
  terrain with `treeEligibility` plus a patch-noise weight for trees and
  patch-noise weights for nodes/hemp, so clearings stay sparse and groves retain
  their dense character. `resourceSpotClear` checks the live collision grid
  against every solid building piece (foundations/walls/floors/stairs), doors,
  trees, nodes and other obstacles before accepting; sites on actual
  foundation/wall colliders are rejected while open ground passes.
- **Multiplayer and persistence.** Client `tree:respawn` / `resource:respawn` /
  `hemp:respawn` requests are accepted by the room only for that genuinely
  dead id/slot, then broadcast as alive reset records. Every client rebuilds
  the original-kind tree at the new site (instanced trunk/canopy/billboard,
  matrix, scale, pivot and trunk collider), moves the node mesh with fresh
  full-health collider triangles, or revives the hemp instance/matrix. Alive
  slots reject duplicate overwrite; late joiners and server restart restore
  moved records from snapshot/export. Offline uses the same sampling and
  local mutation. Diagnostics: `window.__island.respawn` exposes `snapshot()`
  (targets/live counts/deficits), `stats`, `pending`, `advance(seconds)`,
  `sample(category,ix,iz)`, `isClear(x,z,r)`, `delayMs:60000`, `cellSize:450`.
  `node dbg/task61_resource_respawn.js` passes **16/16**: room authority,
  duplicate rejection, export/restore, measured density, varying targets,
  building-site rejection, real forage/node-break/tree-felling deaths, timed
  re-growth at moved clear green sites with visual collider restoration, and a
  late browser joining the same room. No Dust server remains after the runs.

## Landmark rock formations (modelled; not placed on the map yet)

Four oversized cover landmarks modelled from the owner's reference sheet
(`Type 1: Tall & Sharp Spire`, `Type 2: Natural Arch`, `Type 3: Cantilevered
Anvil`, `Type 4: Natural Hollow Tor`) live in `rock-formations.js` as
deterministic, dependency-free procedural meshes, with `rock-studio.html` as
their preview studio. **Nothing is spawned at world load** — the island, seeds,
saved state and 32,657 base colliders are unchanged; the placement API is
ready for the later map pass.

| Reference type | id | Footprint W×D×H (m, bbox incl. buried skirt) | Above ground | Chunks / tris | vs largest boulder (bbox volume) |
|---|---|---|---|---|---|
| 1. Tall & Sharp Spire | `tall-sharp-spire` | 61.8 × 47.3 × 102.3 | 96.0 m | 23 / 868 | 3.28× |
| 2. Natural Arch | `natural-arch` | 139.2 × 49.4 × 87.0 | 80.4 m | 41 / 1,100 | 6.55× |
| 3. Cantilevered Anvil | `cantilevered-anvil` | 100.5 × 65.1 × 70.0 | 64.5 m | 29 / 892 | 5.02× |
| 4. Natural Hollow Tor | `natural-hollow-tor` | 99.9 × 48.4 × 91.3 | 89.5 m | 46 / 1,236 | 4.84× |

The largest existing scattered boulder was measured from stage 04's displaced
icosahedron math at its widest instance (2.3× scale): **57.1 × 39.5 × 40.4 m**,
~91,200 m³ bbox. Every formation is larger on **every** axis and 3.3–6.6× its
bounding volume.

- **In-game look.** Each formation is one merged, non-indexed `BufferGeometry`
  (one draw call) with flat face normals and baked per-face linear vertex
  colours: cool grey slate in shadowed facets, warm sand/taupe limestone and
  sun-dried pale tops. The material is the same matte `MeshStandardMaterial`
  recipe as the scenery boulders (`roughness 1`, `metalness 0`, `flatShading`,
  vertex colours) and runs through the existing half-strength fog cap. The
  sculpts are assemblies of closed, convex hull chunks (faceted lumps, pointed
  shards, and voussoir/tower ring sections) so they match Dust's low-poly rock
  language rather than smooth sculpts.
- **Collision.** `buildRockFormationColliders(id, placement, options)` returns
  one ordinary `t: 3` boulder collider per convex chunk: the exact rendered
  triangles (`tris`, used for standing/support and arrows) plus 0.4 m-spaced
  horizontal convex hull slices (`levels`) covering the walking/jumping band.
  Because each chunk is its own convex collider, openings are genuinely open:
  the Arch leaves a ~48 m-wide ground passage (centre column has ~39 m head
  clearance) with solid pillars/feet; the Tor window is a real hole; the Anvil
  slab has **no slice levels** (11 overhang-only chunks) and only its stem,
  foot and skirt block at ground level. Small step-over pebbles stay walkable
  and are tagged `navExclude`.
- **Navmesh.** The existing navmesh obstacle feed serialises each collider
  through stage 17's `navObstacleTriple()` → `nav:obstacles` → server
  `TerrainNavigator.buildObstacleOverlay()` with no protocol change. On flat
  ground the Spire/Arch/Anvil/Tor contribute **15/13/14/13** conservative
  circles: the Arch adds 13 on legs, feet and buttresses while leaving the
  whole central corridor uncovered (no red nodes in the 20 m × 32 m core,
  15 green terrain nodes open there); pebbles add none. The nav signature
  changes on spawn/remove, so `/walkto` planning and the `/navmesh` overlay
  update and revert live.
- **Collision grid.** A rock chunk can be wider than the 32 m collision cell
  (Anvil slabs reach 59 m). Formation colliders carry `gridHalfX/gridHalfZ`;
  `addCollider()` registers those in every cell they touch and
  `nearbyColliders()` de-duplicates by identity. Ordinary boulders keep their
  single-cell registration. `removeCollider()` removes every registration.
- **Placement API (idle at boot).** `window.__island.rockFormations` exposes
  `defs`, `ids`, `list`, `count`, `material`, `info(id)`, `navCircles(record)`,
  `seatHeight(id,x,z,{yaw,scale})`, `spawn(id,x,z,{yaw,scale,y,sink})`,
  `remove(recordOrUid)` and `clear()`. `spawn` seats a formation under the
  highest terrain under its footprint minus 4.5% of its height (clamped
  2–5.5 m, scaled), supports any yaw/uniform scale, adds the mesh plus its
  chunk colliders through `addCollider`, and returns the record. Building
  placement (`conflictReason`) now also rejects pieces whose vertical band
  overlaps a formation's exact collision slices. Tree/ore/boulder seeding at
  world load is untouched; future map placement only needs to call `spawn`
  (and `remove` when unloading).
- **Preview & screenshots.** With the project server running, open
  `/rock-studio.html` for the reference-style 2×2 sheet (same module, material
  and game light recipe; fake contact shadows only in the studio). Committed
  evidence: `docs/rock-formations/overview.png`,
  `docs/rock-formations/in-game-{spire,arch,anvil,tor}.png`,
  `dbg/rock_formations_walkthrough.png` (standing under the arch) and
  `dbg/rock_formations_navmesh.png` (`/navmesh on 80` after spawning).
- **Checks.**
  - `node dbg/rock_formations_unit.js` → **33/33**: watertight outward chunks,
    deterministic hashes, scale gate vs the largest boulder formula, baked
    colours/flat normals, collider slice bands, 16 m arch corridor & rays,
    Tor window, Anvil overhang chunks, yaw/scale/offset transform.
  - `BASE_URL=http://localhost:<port> node dbg/rock_formations_browser.js` →
    **15/15** on the live game+server: API present / count 0 at boot, mesh +
    colliders, real player physics walking through the arch, walls stopping
    the player at the Spire/Anvil/Tor/Arch pillar without resting inside rock,
    nav feed count grows by the formation's circles, `/navmesh` red nodes
    0 → 59 → 0 with the centre corridor open, clean removal, zero page errors.
    `SHOT=1` refreshes the walkthrough + navmesh PNGs.
  - `BASE_URL=http://localhost:<port> node dbg/rock_formations_studio.js` →
    **3/3** WebGL studio render + per-quadrant pixel proof; `SHOT=1` refreshes
    `docs/rock-formations/overview.png`.

## Source layout

- `main.js` is now only the browser entry module importing `client/boot.js`.
  The client implementation is split into 19 documented stages under
  `client/stages/` (foundation/config, world scene, terrain/foliage, collision,
  resources/particles/ocean, player physics, item visuals/icons, inventory/UI,
  viewmodel/drag-drop, building placement, building visuals, building aim/UI,
  deployables, death/backpacks, drops/thrown/arrows, tools/chopping, and
  firearm gameplay, loop/multiplayer). Start at [`client/README.md`](client/README.md) for the
  load-order contract, per-stage map and “where to edit what” guide.
- `server.js` is the small CLI/entry point. Its dependency-free HTTP/WebSocket
  implementation lives in `server/`: `config`, `util`, `combat`, `furnace`,
  `room`, `transport`, `persistence`, `app`, `commands`, and `agents/runtime`/`actions`/`navigation`/`world-view`/`worker`/`demo`.
  `shared/game-rules.js` and `shared/terrain-height.js` are the UMD gameplay-data
  and deterministic-island modules loaded by both Node and the browser. See [`server/README.md`](server/README.md)
  for the dependency graph, protocol responsibilities and extension guide.
- Both guides explain the key initialization invariant: client stages load in
  order as strict classic scripts sharing global lexical bindings, while the
  server uses ordinary CommonJS modules and has no circular dependencies.

## Frame-budget optimizations

- **What was measured.** A 1280×720 live headless-Edge baseline rendered
  **49.63M triangles / 382 draw calls** per frame, and `updateWater` alone
  spent **~13.1 ms of main-thread JavaScript every frame** deforming 66,049
  ocean vertices and recomputing their normals. That CPU loop is a major
  frame-rate ceiling even on fast graphics cards. The headless software
  renderer was capped at 60 fps both before and after, so that capped number
  is not a hardware-FPS gain claim; the regressions assert the actual GPU
  submission and CPU work removed.
- **GPU geometry load: ~42% fewer submitted triangles.** The live count is now
  ~28.57M (measured 28,568,499 renderer triangles; ~28.71M by per-object sum)
  with the same 382 calls and asset categories, a reduction of ~21.06M
  triangles/frame. Authored maple/birch leaf lobes no longer use hidden
  interior icosahedron subdivision (canopies 800→200 and 880→220 triangles),
  pine/spruce tiers use fewer cone sides, and trunks keep their roots, limbs
  and stubs at leaner radial/height tessellation. Hemp leaves use faceted
  octahedra instead of 20-triangle icosahedra. Red berry spheres use
  single-subdivision icosahedra (80→20 triangles each; 70,440 instances now
  cost1.41M vs5.64M). Species meshes, colours, textures, counts, materials
  and billboard LOD distances are unchanged; screenshot
  `dbg/task64_optimized_world.png` was inspected and shows the same faceted
  low-poly forest/island silhouette.
- **Ocean CPU: ~13.1 ms → ~0.83 ms per frame (about 94% less).** The swell
  uses only three long-wavelength sines; a 64×64 grid (4,225 vertices, 8,192
  triangles) is ample where 256×256 was previously updated on the CPU. Same
  `updateWater(t)` formula, waves, material and appearance role; the old
  geometry cost ~131k ocean triangles versus ~8k.
- **Per-frame housekeeping.** Berry view-target lookup now hashes the 70,440
  slices into 4 m cells and visits only nearby cells (measured ~0.0012 ms
  per lookup rather than scanning every berry each frame). Short-grass
  regeneration now runs every 3 m of travel instead of 1.5 m with a larger
  rebuild padding ring (fadeStart23/fadeEnd34 unchanged), halving the
  expensive local rebuild frequency while keeping coverage. Renderer asks
  for `powerPreference:'high-performance'`, no longer forces
  `preserveDrawingBuffer`, and caps device pixel ratio at 1.5 rather than 2
  to avoid wasted high-DPI fill rate. Normal compositor screenshots work;
  legacy debug scripts that call `canvas.toDataURL()` directly after a manual
  render should render into their own target or temporarily re-enable
  preservation.
- **Verification.** `SHOT=1 node dbg/task64_performance.js` PASS 7/7 with actual
  measured values: high-performance/no-preserve/pixel-ratio1.5 cap, triangle
  reduction42.15%, simplified species counts, ocean0.825ms avg/0.9ms max,
  berry lookup0.0012ms, grass cadence, 60.16fps headless cap over3s with zero
  errors. Updated `node dbg/task7_tree_models.js` for intentionally leaner
  low-poly silhouette thresholds (still asserts species geometry/material/UV/
  instancing richness): PASS. Real-GPU frame-rate soak on the owner's hardware
  was not available in this environment; no gameplay behavior, density,
  inventory or network state was changed by these optimizations.

## Low-end / integrated-GPU rendering profile (2026-12-23)

The original rendering path is preserved as **high**. A second **low** profile
is selected automatically from `WEBGL_debug_renderer_info` on integrated
Intel/AMD/basic GPUs (the 10-year-old laptop case) and can be forced with
`?quality=low` / `?quality=high` (a `localStorage['dust.quality']` value is
honoured when the URL has no override). Software rasterizers are deliberately
left on high so the historical headless contracts keep working; force
`?quality=low` when testing on SwiftShader. The active profile, detected GPU
name, reasons, draw counts and render scale are exposed as
`window.__island.quality`.

- **What low changes — and what stays identical.** The world generator,
  terrain grid (`sampleTerrain` stays 320²), tree/foliage/berry placement,
  colliders, navigation, recipes, inventory and network protocol are
  unchanged. On the live spawn, high and low both generate exactly 26,683
  trees, 35,152 foliage instances, 70,440 berry slices and 2,013 resource
  nodes in the same order. Low only changes presentation:
  - `antialias:false` + no alpha/stencil backbuffer; an internal ~560k-pixel
    budget (0.78× at 1280×720, CSS upscales) with a feedback controller that
    steps down toward 0.45× if capped rAF drops below 50 fps and recovers
    headroom when it exceeds 57 fps.
  - Camera-distance **instance compaction**: the 40 static scatter meshes are
    rebuilt only after 8 m of movement (18 m margin), copying just the nearby
    instances into their existing `InstancedMesh` buffers and shrinking
    `mesh.count`. LOD=95 m (from 300 m) for trees/foliage/berries/hemp; at
    spawn that draws 82 trees, 151 foliage clumps, 312 berries and 12 hemp
    bushes instead of 258k+ instances. Trees keep canonical `tree.matrix` and
    an original `bbInst` billboard slot; low-end `tree.inst` is the compact
    trunk/canopy slot and `S.nearTrees` maps raycast hits back to the real
    record. Falling/shrink animations, decals, remote tree-gone/spawn messages
    and respawns all write through the canonical state. Hemp/berry compaction
    marks the scatter dirty on pick/ripen/spawn/respawn so dynamic state stays
    in sync; all six berry slice indices and all pick messages are preserved
    for cross-profile multiplayer.
  - Ore nodes have individual meshes (247 of 382 baseline draw calls); low
    distance-culls them beyond 88 m (visual `mesh.visible` only; records,
    colliders, respawn, pickaxe targeting and commands are untouched).
  - Static world MeshStandard/Physical materials are replaced once at boot by
    MeshLambert materials with the same colour/map/vertex-colour/side and
    copied LOD/fog shader hooks (2,124 surfaces, 38 unique materials), dropping
    PBR/Bump/normal-map cost from terrain, trees, foliage, hemp, berries and
    scenery. Terrain detail stays at its 1024² colour map with anisotropy 2
    instead of 16; tree texture anisotropy is 2. Held viewmodel and firearm
    overlay materials stay authored. The furnace light pool shrinks from 10
    always-resident lights to 2 (plus the cabin fire light), so lit shaders
    loop over 3 point lights instead of 11.
  - The ocean's three-sine swell and analytic normals run in the vertex
    shader (opaque Lambert, no per-frame CPU vertex/normal rewrite). Low short
    grass uses 4 blades × 2 segments (16 tris/tuft), spacing 0.48, fadeEnd 24,
    regenStep 4 (≈6–7k tufts), and the low-end respawn ledger short-circuits
    its ~30k-entity scan while nothing is dead.
- **Measured result (headless Edge 1280×720, NVIDIA RTX 3080 for relative
  measurement, capped 60 Hz and uncapped rAF).** At the default spawn:
  **29,354,231 → 689,581 submitted triangles (42.6× fewer)**, **382 → 136
  draw calls**, **11 → 3 point lights**, **2,178 → 53 MeshStandardMaterial
  mesh surfaces**, internal scale 0.78, MSAA off. Uncapped rAF goes
  **193.7 → 1,693.7 fps (8.7×)**; main-thread frame time in the uncapped sample
  is ~0.6 ms. Capped rAF is 60.2 fps low vs 59.97 high on this machine. The
  owner's actual 10-year-old Intel laptop is not physically available from
  this environment, so the 5→45+ fps hardware claim is unverified here; the
  profile auto-activates on its Intel GPU and the adaptive resolution is the
  safety margin. On the CPU SwiftShader proxy, page-online time dropped from
  15.2 s to 4.3 s and baseline 13.1 s frames became sub-millisecond frames
  with a single cold outlier (noisy proxy; not a hardware-FPS claim).
- **Evidence & verification.**
  `BASE_URL=http://localhost:<port> SHOT=1 node dbg/task75_low_end_performance.js`
  → **ALL PASS 15/15** (exit 0): profile/MSAA/scale, >=30× triangle reduction,
  draw-call drop, Lambert material counts, light-pool drop, compacted near-set
  sizes, exact high/low world+ordering signature, capped >45 fps check,
  axe-raycast→decal→20-hit fall→gone lifecycle, distance-culled ore harvest,
  authoritative berry pick, hemp pick leaving the compact draw range, zero
  page errors. Screenshot `dbg/task75_low_end_world.png` inspected: same
  forest/cabin/rocks/tools, slightly sparser near grass, softer PBR removed.
  High-quality regressions on this branch: `task64_performance` 7/7,
  `task7_tree_models` PASS, `task5_foliage` PASS, `task4_door` 20/20,
  `task8_building_models` PASS, `task62_berries` 14/14,
  `task72_berry_lod_cutoff` 6/6, `task58_hemp_cloth` 13/13. The required suite
  (`task1_hq_metal` 14/14, `task2_item_models` 37/37, `task3_furnace` 72/72,
  `task13_multiplayer` 40/40 = 163/163) is rerun on merged master.
  Pre-existing, unrelated-to-low-end probes `task3_tree_decal` (fails on the
  unmodified integrated master too), `task9_short_grass` (expects the old 60
  resource nodes) and `task14_furnace_lag` (placement fixture predates the
  authoritative building rules) remain red/historical and are not in the
  required suite.

## Selected-hotbar drag invariant (ghost held item fix)

The currently selected hotbar slot owns the first-person held viewmodel. A
real inventory drag that swaps the **selected** hotbar slot now re-selects
that same index through the normal equip path after the stack swap:
upper→selected immediately equips the incoming item (for example furnace over
the held axe, wood over the held blueprint), selected→upper or another hotbar
equips the item swapped into its old slot, and moving the held stack into an
empty slot hides the viewmodel and exits build mode when appropriate. Swaps
that do not involve the selected slot leave the hand model untouched. The
same resync happens when the selected non-gun stack is dragged into the world:
all dropped copies leave, the selected slot becomes empty, and its old
viewmodel is cleared instead of floating in hand. Root cause was the plain
drag-swap path calling only `renderSlots()` (and the generic throw path never
re-electing the emptied slot), so inventory DOM changed while `vmId`/`vmGroup`
retained the previous item. `node dbg/task66_hotbar_swap.js` passes **10/10**
using actual mouse drags, real Tab/Digit keys and the live rendered models:
axe→(drag furnace)→furnace, Digit2→blueprint, drag wood onto blueprint→wood,
drag wood out→blueprint back in hand, drag blueprint to empty upper slot→no
viewmodel/build mode, nonselected storage swap leaves held furnace untouched,
and dragging held wood to the world creates the real 20-wood drop with no
ghost item in hand. No page errors. This is client UI remediation only; no
inventory stack costs or item behavior changed.

## Health, water, and hunger

The bottom-right HUD shows three stacked, translucent colour bars styled after
`health bar.png`: lime **Health** with a cross icon, blue **Water** with a
droplet, and orange **Hunger** with cutlery. On wide windows they sit level
with the hotbar; on narrower windows they lift above it so the two never
overlap.

- **Health** is live gameplay state from 0 to 100. Gameplay damage is applied
  through `damagePlayer(amount, cause)` (exposed as
  `window.__island.damagePlayer(...)` for the browser console and tests). It
  immediately shrinks the health fill and its accessible value, flashes the
  bar, and pulses it at 25 health or below. The reduced health travels with
  the player's shared state, so other players and late joiners see it too.
  A lethal hit applies only the remaining health, clamps it at 0, freezes the
  player, releases the cursor, and opens the **YOU DIED** / **RESPAWN**
  screen. Clicking **RESPAWN** returns to the island spawn with all three
  vitals at 100 and restores hidden-cursor camera control.
  `window.__island.respawnPlayer()` exposes the same reset for tests, and
  `window.__island.vitals` reports the current values and last damage.
- **Water** and **Hunger** are live 0–100 mechanics. From the first real click
  both continuously drain on game time at **1 point per minute normally** and
  **10 points per minute while genuinely sprinting** (holding Shift while
  moving forward; standing still or walking is the normal rate). Both use the
  same rate, preserve fractional values in state, round only the HUD display
  to 0.1, clamp at 0 and stop draining while dead. Damage does not reset
  them. Respawn resets both to fresh 100s as a new character. States travel at
  20 Hz with the existing owner player state so observers, late joiners and
  persistent profiles see the same values. The room accepts only decreases
  from the owner's state packets, preventing stale packets rolling back a
  drain; the explicit `player:eat` room action consumes a physical berry and
  raises BOTH hunger and water by the shared +5 each. `window.__island.survival` exposes
  `snapshot()`, `hunger`, `water`, `config`, `stats` and `advance(seconds,
  {sprinting})` for deterministic game-time checks. `node
  dbg/task63_survival_rates.js` passes 12/12: authoritative room monotonic
  sync/feeding/persistence, real stationary 2.2 s measured ~1.0004/min on
  both bars, real held Shift+W moved >11 m and measured ~9.5/min (~9.5×,
  both bars), observer live updates, real held berry +5 to both bars feeding to observer,
  integrated exact −1,−1,−10 per-minute deltas and clamp0. Updated
  `node dbg/task19_vitals.js` to expect draining near-full hunger/water while
  retaining all health/death assertions: PASS 28/28. `node
  dbg/task62_berries.js` again PASS 14/14. (The later owner-requested berry change
  below does add +5 water restoration per berry, exactly equal to its +5 hunger.)
- **Zero-need exposure (owner feedback item 8):** when hunger and/or water reaches
  0, health drains at **1 point per second total** (both at 0 is still 1/s, not
  2/s) until death; health clamps at 0 and never goes negative. A single empty
  need reports `starvation` or `dehydration`, both empty reports `exposure`,
  with clear death-screen messages. Bots use the same shared zero-need helpers
  server-side; a bot that starves dies, drops its carried loot and leaves the
  roster. Respawn restores all three vitals to 100. Humans remain
  client-authoritative for vitals (like the existing hunger/water decay); bots
  are server-authoritative.
- **Fall damage (owner feedback item 9):** damage is based on the real vertical
  drop from takeoff height to landing height, not impact speed. Falling one
  wall height (**3 m**) or less does **0** damage; falling five wall heights
  (**15 m**) or more deals **100** (lethal); damage interpolates linearly
  between them — 6 m = 25, 9 m = 50, 12 m = 75. Flat jumps and ordinary steps
  do no damage. The shared formula is `DustRules.fallDamageForDrop(meters)`;
  lethal landings use the normal death/respawn/sync path with cause `fall`.

The HUD provides the live damage/death/respawn path. Arrow hits and falls use it
too (see below). Bots still have gravity but no bot fall damage.

## Arrow combat

Arrows fired from the bow hit other players in the shared room. While flying,
each arrow sweeps through the actual animated body boxes of living remote
avatars, excluding held tools/bows and name tags; it stops at the first player
surface it reaches and becomes a shared stuck arrow there.

- A **body hit** deals **40 damage**. A **headshot** (a hit on any head-group
  mesh other than the neck) deals **80 damage**.
- Hit registration and damage belong to the room: it derives each launch from
  the owner's authoritative position/aim, simulates the arrow ballistically,
  sweeps its own standing body/neck/head volumes, and decides the target and
  headshot-vs-body zone without trusting a client ray or `player:hit` report.
  Each arrow can hurt at most one living player and health is clamped at 0.
  The authoritative hit syncs immediately to the victim's health bar, death
  screen, the shooter's roster and late joiners. Dying from an arrow shows the
  normal **YOU DIED** / **RESPAWN** flow; respawning restores full health
  across the room.
- A body hit throws a compact burst of **24** red blood droplets at the exact
  impact point, using the same flying-particle idea as tool sparks but with
  normal-blended crimson drops that arc under gravity. A headshot is visibly
  more intense: **56** larger, faster and longer-lived droplets with a wider
  spray. The shooter, victim's damage HUD and observers all receive the hit;
  the victim's first-person view has no self-splatter, so it stays readable.
- An arrow that hits a player stays embedded in that player instead of hanging
  at the old impact point in mid-air. Its position and direction are stored
  relative to the victim's feet and body yaw, so it walks, falls, turns and
  rotates with them on the shooter's, victim's and observers' screens. The
  arrow is part of the server's room snapshot, so a late joiner also finds it
  in the moving player. It remains an ordinary dropped arrow: the player can
  look at it and press **E** to pick it back up, which removes it for everyone.
- An arrow stuck in anything that can disappear also remembers its host: a
  built wall/floor, deployable furnace/door, harvestable node, tree trunk,
  fallen log, or a player. When that host is removed, felled, broken, opened
  or leaves the room, the arrow is released at its last world transform and
  falls under gravity to an ordinary sleeping ground drop; observers and late
  joiners see the landed state. Terrain is permanent, so arrows in the ground
  stay stuck.

## Death, detached limbs, and lootable backpacks

- A lethal hit hides the standing player avatar immediately. The visible
  explorer breaks into seven independent physical pieces — head, both arms,
  both legs, upper torso and pelvis — spawned at their exact death pose. They
  carry outward/tumbling velocities, bounce under gravity, settle on the
  ground after about two seconds, and all disappear ten seconds after death.
  Other players see the same dismemberment at the victim's position; the
  victim's own view also spawns the same physical limbs behind the death
  screen. Respawning restores a whole living avatar without waiting for the
  old limbs' timer.
- Every inventory slot (including hotbar tools, ammo and deployables) is copied
  into a 30-slot **Backpack** at the death location. The room owns this
  storage record and stamps it with a one-hour lifetime. Every client sees the
  same canvas rucksack. Aim at it and press **E** to loot: the storage grid
  opens beside the player's inventory. Drag stacks either way, or press
  **Take All**; **Tab/E/Esc** closes. Changes replicate live to every player.
  When the last stack is removed the bag and its world model disappear
  immediately; otherwise the server expires it after 3,600,000 ms.
- Respawning is a genuinely fresh character loadout, not a continuation of
  whatever survived or was collected before death: all 30 slots are replaced
  with new copies of the shared starter kit — exactly one **Rock** (selected)
  and one **Torch** — the bow chamber/draw and guns are cleared and the
  hotbar/inventory UI is repainted. The old backpack remains an independent
  loot container. The death screen also lists the player's owned sleeping bags
  at the bottom (see “Sleeping bags and death/respawn” above): choosing an
  available bag respawns there and starts its 5-minute cooldown; the button to
  the right (`RESPAWN AT RANDOM BEACH`) asks the room for a safe dry shoreline
  point and never touches bag cooldowns.

## Breaking building pieces into physical shards

When a building piece breaks or is removed, the intact mesh is replaced on
the very next frame by **five** independently moving shard meshes. They are
not generic particles: each shard owns an exact subset of the original
rendered triangles with the original normals, UVs and materials, so all five
together reconstruct the source wall/floor/foundation/stairs design. Each
shard is launched in its own fanned outward direction with a strong impulse
(4.4–6.8 m/s radial, 6.0–8.5 m/s lift) and fast tumble spin (7–11.5 rad/s),
so even the bottom strip visibly lifts and flies clear of the break instead
of jolting in place. Shards bounce/rest under gravity, are purely aesthetic
(they register no colliders or walkable floors), and disappear with their
geometries ten seconds after breaking. Cascade and multiplayer removals shatter
on every observing client; internal room resets and the debug `clearAll`
cleanup are silent. `window.__island.buildingShards` exposes `{ active, stats,
config, breakById }` for diagnostics.

- **Believable resting, not frozen mid-air.** Each shard now collides using its
  actual rendered vertices against the local terrain, never an enclosing rotated
  box whose empty corners could hold it above the ground or let it penetrate.
  After the strong burst and damped bounces, a shard eases onto its broad flat
  face aligned with the terrain normal (the thin axis of a wall band lies down,
  floors stay broad-side down) while staying vertex-grounded, then sleeps.
  Shards remain exact subsets of the original piece and still settle well inside
  the existing ≤4.2 s window / 10 s lifetime. `buildingShards.stats.settled`
  counts the completed rest transitions; each active record reports
  `restGap`/`restNormalDot`/`settledAge`. `node dbg/task54_shard_rest_quality.js`
  measures wall/floor/L-stairs rest gaps and tilt angles and writes
  `dbg/task54_shards_at_rest.png` in `SHOT=1` mode.

## Building stability

Every building piece has a live **stability percentage** (`piece.stability`,
also available through `window.__island.build.stabilities` / `stabilityOf(id)`).
Foundations are the rooted sources and always report **100%**. The rest of a
building is solved like an electrical support network: each piece conducts
between its structural neighbours (explicit parent/anchor/seat relations plus
shared-edge floor slab contacts), while each wall/floor/stairs has a
type-specific dead-load leak. Wider, multi-foundation bases feed that network
in parallel and carry more height; each extra storey or outward floor tile
consumes support and lowers the percentage. The resulting raw percentage is
`(supportPotential - 25) / 75 * 100`; at zero or below the piece fails.

- There is no blanket "maximum N storeys/tiles" rule. With the tuned network, a
  single narrow foundation/floor column carries seven more wall courses before
  the next placement breaks; a 3x3 foundation platform with connected floor
  slab carries eight more wall courses on its centre tile. A one-foundation
  floor cantilever stays up for eleven outward tiles (3–33 m) and the next
  overloads and breaks. The numbers emerge from the graph/loads, not hard caps.
- A newly placed piece whose own stability is zero or negative stands only for
  that placement step, then **breaks immediately** with the same five-shard
  physics animation. Its transient load does not destroy an already-stable
  building; the failed placement returns `{ok:false, reason:'unstable'}`.
- Removing/breaking any piece removes its explicit dependents and then
  recalculates the entire remaining structure. Every non-foundation at zero or
  below immediately breaks with shards too, repeating until stable. This
  catches snapped floors and upper walls that aren't in the legacy recursive
  `fid/sup` tree; disconnected or floating pieces solve to zero and cannot
  remain. Removing a foundation also takes down its whole attached stack.
- Remote observers refresh their displayed stability values on replicated
  adds and perform the same local cascade break on replicated removals; each
  collapsing piece sends its own build removal, so the room ends consistent.

## Multiplayer model

- `server.js` is a dependency-free Node HTTP + RFC 6455 WebSocket server. It
  serves the game and hosts in-memory shared rooms. A room resets when its
  last player leaves.
- Player transforms and animation poses stream at 20 Hz and are interpolated
  on other clients. Every remote explorer is a blocky voxel character with
  idle, walk/sprint, jump, axe/pickaxe swing and bow-draw animations.
- World state is server-owned: tree/log/resource damage, building pieces,
  doors, ladders, furnace contents and smelting, dropped objects and fired
  arrows. Furnaces keep smelting on the server while players are away.
- Thrown objects are simulated by the player who launched them and their
  positions stream in real time; they become shared pick-up-able world objects
  once they land. Arrows are different: the room derives each launch from the
  owner's authoritative position/aim, advances ballistic flight on its own
  tick, and is solely responsible for detecting player contacts. Late joiners
  receive a complete snapshot.
- Static world generation and scenery stay deterministic and client-side, so
  only changes need to travel over the network.
- Every shared room has plain-text chat: `chat:send` messages are broadcast to
  all clients in that room and the latest history is included in a late
  joiner's welcome snapshot. Names/colors travel with each message; input is
  length-limited, stripped of control/HTML angle brackets and rendered with
  `textContent`.

## Bow model and held-tool rendering

- The bow (both held viewmodel and dropped world item) is one traditional,
  symmetric smooth arc shaped like a parenthesis `(`: its belly is the leftmost
  point at the wrapped centre grip, both limbs curve smoothly outward to the
  rightmost rounded tips, and there are no recurved tips, cams, hubs or pins.
  A straight green string joins the tips; pulling RMB draws its nock back along
  the aiming plane while the bow raises into the existing aim pose. The five
  binding bands follow the curved leather sleeve, and the arrow/rest dimensions
  use the same arc constants as the aiming overlay.
- The carried bow is rolled around its handle axis so the string rises and the
  bow lies flatter, then lowered to y=-0.34 so it stays below the reticle and
  blocks less of the view. At full draw the bow is rolled broadside and moved
  closer to the eye (z=-0.367) with a compact 0.23 viewmodel scale. Its local
  plane normal is parallel to the arrow axis (dot -1), and the middle of the
  leather handle lies exactly on the arrow axis between fletching and tip. The
  full-draw string nock is centred behind the grip at the handle's x=-0.165
  centreline instead of at the right-hand tips (-0.165 vs old 0.115). The
  separate aiming-arrow overlay keeps its camera-local tip fixed at (0,0,-1):
  drawing changes the bow around the arrow, never the arrow's centred aim
  position. `node dbg/task41_bow_handle_aligned.js` checks these invariants.
- Held axe, pickaxe and bow meshes are real solid depth-tested, depth-writing
  geometry in the viewmodel. Rear-facing parts (the bow bands/string, axe head
  faces/bands and pickaxe blades/socket/haft) are therefore hidden by nearer
  solid surfaces instead of being drawn through them in render order. The axe
  haft now shares the head's model transform and has an oval section that fits
  inside the poll block, so the head encloses it while the knob above and shaft
  below remain visible. The separate nocked-arrow aiming overlay intentionally
  stays on top so its reticle tip is never hidden behind the bow limb.

## Grass lighting

Short-grass carpet blades and the 3D tall-grass variants are thin double-sided
ribbons, not opaque two-faced solids. Both sides use a sky-biased upward normal
and keep it through the lighting shader instead of flipping the back face
downward into the dark hemisphere. This removes the near-black underside
spikes and their harsh contrast with the lawn while retaining the day/night
sun, ambient sky and per-blade colour variation. Short grass keeps its vertex
colour gradient and wind shader; tall-grass blade geometry uses soft upward
normals and its baked distance billboard uses the same soft-normal material so
the LOD matches up close.

## Island-wide ore nodes

Stone, metal, sulfur and the rare shiny high-quality metal all grow across the
whole island, not just in the spawn clearing. Their deterministic terrain seed
places them on a jittered 120 m lattice over the full island, with the same
green-ground, slope, cabin-clearance and scenery-clearance checks for every
kind. Accepted cells draw from shuffled kind quotas, keeping the three common
kinds balanced and high-quality metal at roughly one node in twenty. The
  original seed produced 246 nodes; the current 8× denser 60 m lattice produces
  2,013 nodes (635 stone, 636 metal, 636 sulfur and 106 high-quality) spanning
  every world quadrant and every 500 m distance band. Broken nodes now regrow
  through the per-section weighted respawn stewardship described above.

## Door code locks

- **Code Lock** is a stackable deployable item with its own PNG icon. New
  players receive exactly **3** in upper inventory slot 3; the six-slot hotbar
  is unchanged (drag the stack to a hotbar slot to equip it). While held, its
  hardware ghost snaps only to existing door deployables, on whichever face the
  aim ray hits, and shows green where a lock fits. One lock fits per door; a
  real LMB placement consumes one lock from the stack.
- The lock is a dark keypad board with a drawn 3×4 number pad, a big **green
  lamp on the left** and a big **red lamp on the right**. It is parented to the
  door's hinge pivot, so it swings, turns and moves with the door leaf. Freshly
  placed it is **unlocked**: green on, red off. At this state a plain **E** on
  the door never opens it; it opens only the full-screen keypad modal, which
  blurs the gameplay background and contains just the number pad (no inventory
  or furnace panel). Type four digits (top-row or numpad keys) and press
  **Enter**, or click the on-screen keys and **ENTER**. An incomplete entry is
  refused. The first valid 4-digit code locks the door: the green lamp turns
  off, the red lamp turns on, and the player who entered the code becomes its
  first authorized user.
- **Both faces of the door carry the hardware.** One placed Code Lock mounts two
  complete models on the hinge pivot: the primary board on the side it was
  placed from (`door.lockModel`) and an identical duplicate on the opposite
  face (`door.lockModelBack`), rotated 180° about the leaf so its keypad and
  lamps face outward. They share the one authoritative `door.lock` record
  (`door.lockModels` lists both); green/red lamps, the electrical zap and the
  crosshair hit-test apply to both. Aim, tap-E keypad, hold-E radial and the
  locked/unlocked door toggle work identically from either side of the leaf,
  and both models swing with it. (Covered by
  `dbg/code_lock_both_sides_browser.js`, below.)
- When a lock is **locked**, authorized players can open and close the door
  freely with plain **E** and never need to retype the code. An unauthorized
  player pressing **E** on the door or lock gets the blurred keypad in
  authorize mode and the door stays closed. Entering the correct code adds
  that player's id to the shared authorized list (any number of players may
  be authorized); tapping **Esc** cancels without changing the lock.
  Authorization is remembered until the lock is unlocked. Entering a wrong
  code clears the entry and deals **10 damage** to that player through the
  authoritative room damage path, while a bright cyan-white electrical zap
  briefly flickers and shakes the lock hardware for every player. The keypad
  stays open for another try unless the damage was lethal.
- **Hold E while aiming at the mounted code lock itself** to open its hardware
  radial menu. Icon choices are:
  - **Locked:** **Unlock**, **Open Door / Close Door** (label and state follow
    the door), and **Knock**. The locked radial is only shown to already
    authorized players; a locked-out player holding E gets no bypass menu and
    receives the code prompt on release.
  - **Unlocked:** **Lock**, **Remove Lock**, **Knock**, and **Open Door /
    Close Door**. **Lock** opens the SET CODE numpad (still unlocked until a
    4-digit code is confirmed). **Remove Lock** is available only in this
    unlocked state: it detaches the hardware and returns one Code Lock to the
    inventory (or drops it if the inventory is full). **Knock** gives a brief
    physical rattle of the door leaf plus a two-tap audio cue and replicates
    to observers.
  - **Unlock** returns the lock to its fresh green state, deletes the code and
    clears all authorizations, so the next person must set a new code and old
    users must authorize again. Removing the lock leaves an ordinary door.
- Lock state (locked flag, code, authorized id list and mount side) is stored
  in the door's replicated deployable data and included in late-join snapshots.
  Code changes, authorization, unlock, removal, knock and lamp/zap feedback
  replicate to every client. The room unions successful authorizations rather
  than replacing them and is authoritative for wrong-code damage/death state.

## Rifle and Uzi firearms

- **Items and icons.** `Rifle` and `Uzi` are new inventory items using the
  supplied `rifle.glb` and `uzi.glb` assets. A fresh character starts with both
  guns and two 128-round ammunition stacks in upper inventory slots 4–7; the
  six-slot hotbar is unchanged, so drag a gun to the hotbar before selecting
  it with **1–6**. The printed key numbers are intentionally removed from the
  hotbar tiles; the keys still work. A gun **on the hotbar shows its current
  loaded-round count** in large bright numerals beside its icon (`16`/`30`
  at full; `0` in warm red when empty) and updates after every shot/reload.
  Stacked non-gun items keep their existing `xN` counts. `Rifle Bullets` and
  `9mm Bullets` are separate stackable
  inventory items capped at **128** per stack. The firearm icons are real
  model renders with a transparent background: `icons/rifle.png` and
  `icons/uzi.png` (512×512, generated by `gun-studio.html` from the same
  loader). Ammunition has drawn brass icons and no authored world model yet.
- **Authored models.** The dependency-free `gun-models.js` glTF-binary loader
  reads the actual vertices, indices, normals, UVs, PBR materials and embedded
  textures of both files. Both are loaded before the client stages start.
  Rifle has 496 mesh parts / 73,720 triangles / 40 materials / 17 textures;
  Uzi has 340 parts / 63,324 triangles / 43 materials. No model detail is
  replaced by a procedural approximation. Dropping either gun creates that
  real GLB as its world object at the held 0.25 scale; it tumbles, rests flat
  with a measured ground-contact offset, can be picked back up, and is shared
  with other players/late joiners. Dragging the actually held gun out of the
  hotbar also clears its viewmodel, trigger and crosshair.
- **Held viewmodels.** Both photos were matched by fitting the rigid GLB to the
  reference silhouette (source pixels, perspective pose and lens field of
  view). Each held gun renders in its own depth-cleared overlay pass so its
  reference lens stays fixed while the world FOV option remains free. The
  camera-local pose is the fitted native-placement vector scaled uniformly by
  0.25; the angle is unchanged. `window.__island.vmGunPose` reports the live
  values and `window.__island.GUN_VIEW_POSES` stores the constants:
  - Rifle — lens **42.36879°** vertical (at 16:9), position
    `[0.171027223, -0.1365692405, -0.6127444975]`, YXZ Euler
    `[-0.009748137, 1.668825226, 0.082286848]`.
  - Uzi — lens **44.40595°** vertical (at 16:9), position
    `[0.188842605, -0.13821852, -0.5760097075]`, YXZ Euler
    `[0.0842309, -1.5068515578, -0.1100114771]`.
  Both viewpoints look from behind/above the receiver toward the muzzle, with
  the stock low-right and the textured rear/side electronics readable. The
  Rifle keeps its reference photo fit; the Uzi carry pose is deliberately
  **2.8 cm lower** in camera-local Y than the original fit (moved from
  `-0.11021852` to `-0.13821852`, about 43 px down at 720p) at the owner's
  request, with X/depth/rotation/scale unchanged. Firearm sway is also held
  tighter than tools: actual walking/sprint position **and** rotation offsets
  are scaled to **38%** of the original sway, and look-around lag is scaled
  to **32%**, for both Rifle and Uzi (`GUN_VIEW_POSES[id].sway`). Other held
  items keep their full original sway. There is
  no aim-down-sights state and **RMB** does nothing for guns.
- **Ammunition and firing.** Both magazines start full (and reset to full on a
  fresh respawn). **Rifle** is semi-automatic: one shot per real click,
  fixed **0.3 s** minimum spacing, **16-round** magazine. Holding the button
  does not auto-repeat, and a click during cooldown is not queued. **Uzi** is
  fully automatic while LMB is held at **10 rounds/second** (100 ms absolute
  cadence), **30-round** magazine. An empty gun **never reloads automatically**:
  releasing the trigger is not necessary, but pulling/holding a dry trigger
  only gives a dry click (debounced) and leaves the magazine at`0`, the
  reserve untouched, and the trigger pull cannot spend or chamber anything.
  The player must press **R** while holding that gun. Each gun's manual reload
  takes **1.000 second** of game time; pressing R on a full gun, with no
  matching reserve, or again during the same reload does nothing. Reloading
  blocks firing for the full second and cancels a held trigger; switching
  away/holstering, dropping the gun or dying cancels the countdown with no
  ammo transfer. On completion, only the missing rounds (up to the magazine
  capacity) move from matching inventory stacks (`16` Rifle /`30` Uzi when
  empty). Ammo counts and reserve are unchanged mid-reload.
- **Reload countdown on the gun's hotbar tile.** Pressing R adds a `76×76`
  circular pie centered directly over that gun's hotbar icon. It initially
  fills the entire circle with warm gold; a transparent sector then grows
  clockwise from the top, bounded by a radial line that sweeps the full
  `0°→360°` over the reload second, shrinking the remaining gold wedge to
  nothing. The current loaded-round badge (`0`, red) stays visible above the
  pie. On completion the icon disappears and badge changes to the full
  magazine number as the rounds transfer. DOM diagnostics:
  `.slot.reloading .reload-pie` with `--reload-gone`/`data-progress`/
  `data-remaining-ms`; `guns.state.reload`/`reloading`/`reloads` provide live
  remaining milliseconds, progress and weapon. `gunAPI.reloadDurationMs=1000`;
  `guns.stats.reloadsStarted/reloadsCompleted/reloadsCancelled/autoReloads`
  and `lastReload` (`durationMs:1000, automatic:false`) expose the history.
- **Recoil.** Gun recoil is deliberately intense at the owner's request:
  every previous camera and viewmodel kick is now **3x** its earlier value.
  Each Rifle shot adds a fixed **+0.036 rad** upward camera recoil and an
  independent random horizontal kick up to **±0.0135 rad**. Uzi remains
  lighter than Rifle but is also tripled: **+0.018 rad** up and
  **±0.0075 rad** sideways per shot. The camera eases toward its accumulated
  target very quickly
  (exponential time constants 0.032 s Rifle / 0.027 s Uzi) rather than
  snapping; applied recoil remains after the shot, so repeated shots climb.
  The first-person damped spring drive triples from80→**240** (Rifle) and
  54→**162** (Uzi) with the same stiffness/damping and displacement-per-kick
  coefficients, so actual pose displacement and rotation peak at3x but return
  at the original timing. Remote avatars also kick three times harder
  (world-model impulse96→**288** Rifle,62→**186** Uzi) with the same spring.
  Both settle back to the exact resting hold pose.
- **Shot feedback.** Every accepted shot spawns a multi-layer additive
  white-gold muzzle flash plus grey smoke puffs that stagger, expand, drift
  and fade, and ejects a real brass casing model from the receiver port.
  The muzzle flash is now **2x bigger**: local core base sizes grow
  .145→**.290** (Rifle) and .112→**.224** (Uzi), with both side tongues and
  their spacing scaling proportionally; observers' remote world flash core
  bases likewise grow .32→**.64** / .235→**.47**. Flash lifetime, opacity
  fade, smoke puffs and casing physics are unchanged. The
  casing has gravity, initial right/up velocity and tumbling spin in world
  space, and is removed on the exact frame it first reaches the ground
  (no bounce, resting state or linger). A dedicated four-tick crosshair with
  an exact centre dot appears only while a gun is carried; dialogs/death hide
  it and every other held item keeps the original round reticle.
- **Gun smoke sits beyond the muzzle, behind the gun when they overlap.**
  First-person shot smoke is depth-tested against the opaque parts of the
  authored gun in the overlay scene and never writes depth itself. Puffs start
  slightly down-range (camera −Z) and drift farther from the eye as they grow,
  so the barrel/receiver hide the smoke that is behind them instead of smoke
  painting over the metal. The separate additive muzzle flash and world-space
  third-person flashes retain their on-top / normal world rendering.
  `window.__island.guns.smokePuffs` includes `depthTest`, `depthWrite` and
  `renderOrder`; `node dbg/task51_gun_smoke_depth.js` captures actual GPU
  pixels with the puffs shown/hidden to guard the occlusion.
- **All held viewmodels darken when it is dark outside.** The sky update
  publishes its existing `nightT` as global `worldNightAmount` (0 daylight,
  0→1 twilight/night,1 deep night). Every frame after `updateSky` and on each
  equip, `applyViewmodelNightLighting` scales each held model's own cloned
  albedo and emissive material colours from white toward a cool moonlit tint:
  **24% red / 28% green / 38% blue** at deep night (weighted albedo is about
  0.279 of daylight). This covers every supported held model — axe,
  pickaxe, bow (plus its nocked-arrow overlay), Rifle, Uzi, stone, sulfur ore,
  metal ore, high-quality metal ore, tied wood bundle, build blueprint and
  clay furnace and the gauze Bandage roll. Tools/resources were still world-lit but read too bright at
  midnight under their camera rig; guns use a dedicated fixed studio overlay,
  so this explicit tint synchronizes both paths. Only viewmodel materials are
  touched: the HUD, additive muzzle flash/smoke sprites, tracers and world
  objects keep their own brightness. Original material colours are stored
  once and recomputed from that baseline, so daytime restores exact day
  colours with no cumulative darkening. `VIEWMODEL_NIGHT_TINT` and
  `window.__island.viewmodelLighting` expose the active factor.
- **Hitscan combat.** LMB sends a perfectly accurate centre-ray hit scan, not
  a projectile or spread cone. Aim uses the real camera direction (position,
  head yaw, pitch). Firearms deal **Rifle 20 body / 50 headshot**, **Uzi 14
  body / 25 headshot**. A shot stops at the first solid world surface it
  meets. The client sends only a fire request/sequence and optional
  obstruction distance; the room independently derives its own eye ray from
  the freshly synced authoritative pose, intersects its standing body / neck /
  head volumes, chooses nearest target and zone, computes damage, clamps
  health to zero and broadcasts `player:hit` with the weapon. Legacy or
  forged `player:hit` reports, wrong held weapon/tool, extra target/damage/
  zone fields and a third-party `gun:fire` are ignored. A hit plays exactly
  the existing arrow blood animation: 24 red body droplets or 56 faster,
  larger, longer-lived headshot droplets at the server hit point, visible to
  shooter and observers, never as first-person self-splatter. Death uses the
  normal YOU DIED / RESPAWN flow and reports `A shot found its mark.`;
  `window.__island.guns` exposes live state/stats/logs/casings for diagnostics.

### Firearm sound, third-person guns, and tracers

- **Authored gunshot audio.** The tracked owner files `rifle.wav` and
  `uzi.wav` (48 kHz/16-bit stereo PCM, 3 s) are fetched and decoded once on
  demand by `gun-audio.js` (first firearm equip or replicated firearm state, so
  archery/building-only play pays no audio-context cost). Every accepted physical shot — both the shooter's local
  first-person shot and each observer's replicated `gun:fire` event — plays
  the corresponding WAV from its beginning through WebAudio
  (`AudioBufferSourceNode → GainNode`, with an optional distance filter).
  Local shots use gain 0.62 and no filter. No procedural sound replaces the
  WAVs.
- **Slight per-shot pitch variation.** Every playback draws a new rate from
  `1.0 ± 5.5%` (about ±0.93 semitone); adjacent shots are guaranteed to
  differ by at least 0.6 percentage points. It is a small irregular up/down
  shift, not a fixed pitch and not a new random sample. A Uzi burst therefore
  plays each report at the faster cadence with a slightly distinct pitch.
- **Other players visibly carry and fire guns.** A remote `tool: 'rifle'` or
  `'uzi'` lazily creates the matching real authored GLB (496-part Rifle or
  340-part Uzi, 0.27 uniform scale) on that avatar's upper-body gun anchor.
  Both blocky arms move to the grip/fore-end, the muzzle points along the
  owner's aim direction, and Rifle/Uzi hand offsets match their native model
  orientation. The avatar owns a damped world-model recoil spring: each
  replicated shot kicks the gun back toward the shoulder, pitches it upward
  and moves the arms; the Rifle impulse is stronger than the Uzi's and both
  settle back exactly to the hold pose. Switching tools hides the old gun and
  shows the new one; gunless avatars incur no model cost.
- **Replicated shot feedback.** The room now broadcasts a public `gun:fire`
  event for every accepted shot, including clean misses, with attacker,
  weapon, sequence, authoritative eye origin/direction, usable range, hit
  flag/point, and endpoint. The shooter already has local feedback and ignores
  the echo. Each observer handles the event by starting the remote gun's
  recoil animation, placing a short-lived additive gold-white multi-sprite
  muzzle flash in the **main world scene** at that avatar's actual `gun-muzzle-world`
  marker (the authored GLB muzzle socket, including its pose/recoil), playing
  its WAV, and emitting a white tracer. No local viewmodel overlay is used for
  remote fire. Hits still arrive as the separate authoritative `player:hit`
  with unchanged damage/blood behaviour.
- **Remote distance audio.** Distance is the observer camera's distance to
  the shooter's replicated sound origin. Gain falls smoothly with distance
  beyond arm's reach (full near gain 0.68 through 8 m, then
  `0.68 / (1 + (d − 8) / 70)`). The low-pass muffle deliberately does **not**
  begin until **100 m**: at 0–100 m the filter cutoff is 20 kHz and no
  BiquadFilter node is inserted. Beyond 100 m a real WebAudio `lowpass`
  BiquadFilter (Q=0.7071) closes logarithmically from 20 kHz toward 400 Hz at
  420 m, with additional fade; cutoff at distance `d` is
  `20000 × 0.02^((d − 100) / 320)` Hz. Beyond 420 m no new source is
  scheduled. `window.__island.guns.mixForDistance(d)` and `guns.audio` report
  the pure curve, loaded buffers and each actual scheduled node's metadata.
  `GUN_AUDIO_CONFIG` exposes the thresholds.
- **White hitscan tracers.** Firing still resolves damage immediately in the
  same click/update and is not projectile combat. For each local or remote
  shot, a bright white camera-facing ribbon geometry (`gun-tracer-line`,
  white `MeshBasicMaterial`, dynamic world-space geometry with depth testing
  disabled for visibility) starts at the real gun muzzle and races toward the
  endpoint at **720 m/s**. The moving head advances exactly
  `720 × dt` metres per frame with a luminous trail behind it of
  `min(distance, max(4, distance × 0.5), 24)` metres. It reaches a nearby
  target in a few milliseconds (often one render frame), remains at the
  endpoint briefly, fades over 0.085 s and is disposed. A local hit received
  from the room shortens the still-flying tracer to the authoritative server
  hit point; misses/remote shoots use the room's obstruction/range endpoint.
  Thus hit detection is instant while the visible line still streaks away so
  quickly it is difficult to perceive any lag. `guns.tracers` exposes live
  head/tail/progress/distance/speed/opacity/colour records.
- **Bullet-impact sparks.** A fired round that lands on solid world geometry
  or a player now emits a visible additive yellow-white/orange spark burst at
  that exact landing point. The existing shared world spark pool is reused
  (`spawnToolSparks(..., 'gun-impact')` with `SPARK_STATS.lastTarget ===
  'gun-impact'`): hexahedral hot flecks spray from the surface with random
  cone velocity and upward kick, gravity, shrinking scale and a 0.24–0.54 s
  lifetime, then are removed. Rifle impacts spawn **16** sparks; the lighter
  Uzi impact spawns **10**. World ray marching now bisects the first blocked
  22 cm sample to within ~1 mm, so tracers and sparks sit on the visible
  surface instead of inside it. In single-player the local world landing is
  known immediately. Online, the room's public `gun:fire` echo authoritatively
  confirms each landing: a hit sparks at `hitPoint` (alongside the existing
  damage/blood animation); a solid-world miss (`worldHit:true`) sparks at
  its replicated endpoint; a range/sky miss (`worldHit:false`) never invents
  sparks in mid-air. Every observer spawns its own local world spark burst at
  that endpoint in `applyRemoteGunShot`; the shooter's echo only confirms
  landing sparks and never duplicates audio/recoil/tracer. `guns.stats`
  exposes `sparkBursts`, `sparksSpawned`, `lastSparkPoint`, `lastSparkWeapon`,
  `lastSparkSource`, `lastSparkAt`; `window.__island.sparkStats.active`
  reports the live shared particle count.

## Inventory-style UI

The inventory is the visual reference for the game's functional menus, after
`inventory-styling.webp`: neutral translucent dark sheets with white sans-serif
headings, flat square controls, and transparent square slots that are only a
little brighter than what lies behind them. Inventory/hotbar slots, the clay
furnace sidebar (six unlabelled fuel/ore/output slots and its one bottom Turn button), the code-lock
keypad (64 px square digits, number keys and a plain translucent ENTER),
death-backpack looting and the options/death dialogs all use this language.
The old brown/teal/orange material skins, rounded bevels, colourful glow
gradients and serif display titles are gone. The green/blue/orange health,
water and hunger bars are deliberately unchanged. Radial menus instead keep
the shared building-wheel style described below.

### Item-panel design language — READ THIS BEFORE ADDING ANY FUTURE UI

All current and future item UIs share one layout language. The centered
inventory never moves in **any** scenario in which it is shown: its
`#inv-upper` grid, `INVENTORY` title and hotbar keep their default centered
rectangles. Do not add a `body.<panel>-open #inv-upper` left/bottom/transform
override. Opening a panel only raises z-index for the inventory/cursor and
builds the new UI in the free area to the **left of the inventory**, using the
same neutral translucent dark sheet (`rgba(23,26,29,.82)`), white sans-serif
title, plain square zero-radius slots (`rgba(225,228,228,.20)`, same as
inventory slots), and flat square translucent buttons. Secondary panels are
compact sidebars (furnace 250 px; loot bag 260 px at ≥1280 px wide) with
responsive shrinking below 1280 px; keep their right edge clear of the fixed
inventory. Show only a short title and necessary controls — no decorative
slot labels, status/readout sentences or hint paragraphs. Chests, crafting
and any future item/storage menu must follow this same note and the marked
CSS block at the end of `index.html`.

The **Furnace** sidebar now follows that language. It appears at the far left
beside the unchanged centered inventory; its only visible heading is
`Furnace` and its only button is the bottom `Turn On` / `Turn Off` control.
The old slot labels/tags, state badge, wood/burn readout, hint paragraph and
**Take Outputs** button are gone (the underlying text nodes are kept hidden
only for backward-compatible diagnostics). Six unlabelled squares hold one
wood fuel, two ore inputs and three outputs, with their stack counts. Output
stacks are taken solely by dragging them to the inventory. All smelting,
drag/drop, replication and radial behavior is unchanged.
`SHOT=1 node dbg/task56_furnace_sidebar_ui.js` compares real inventory
rectangles for plain inventory vs open furnace, checks sidebar position/styles
and visible text, tests responsive widths and the real Turn On/Off button.
`node dbg/task39_inventory_ui_language.js`, `task3_furnace.js` and
`task16_furnace_tab.js` cover the related styling, output dragging and focus
return.

### Model-rendered inventory icons and dropped items

**Every inventory item uses a transparent screenshot of its real 3D model as
its inventory icon** — the whole-catalog audit is part of the base-game
prerequisites. The 36 manifest-rendered ids are `axe`, `wood`, `build_plan`,
`bow`, `arrow`, `pickaxe`, `door`, `ladder`, `furnace`, `code_lock`, `stone`,
`metal_ore`, `high_quality_metal_ore`, `sulfur_ore`, `chest`, `small_chest`,
`hammer`, `metal_door`, `armored_door`, `metal`, `high_quality_metal`,
`sulfur`, `charcoal`, `gunpowder`, `cloth`, `bandage`, `c4`, `berries`,
`rifle_bullets`, `9mm_bullets`, `rock`, `torch`, `stone_axe`, `stone_pickaxe`,
`sleeping_bag` and `tool_cupboard`; the authored Rifle/Uzi PNG renders and the
five clothing equipment renders are unchanged. Each manifest icon is a
256×256 RGBA cutout under `icons/`, generated from the game's own
`buildItemMesh` result in a lit transparent studio by `node
dbg/render_item_icons.js` (point `BASE_URL` at an isolated server; a standalone
run never needs port 8021). The script also embeds the PNG bytes as data URLs
in `item-icons.js`, imported before the stages and assigned in stage07 so
existing synchronous `data:image/png` slot rendering still works.
`RENDERED_MODEL_ICON_IDS` is derived from that manifest and
`ITEMS[id].iconModel` points at the source render file; `ITEMS[id].iconKind ===
'rendered-model'`. The old flat canvas icon generators were removed from stage
07, and `buildItemMesh` now also returns real models for bandage, berries, the
refined materials, gunpowder, cloth and both ammunition kinds (plus the new
tools/deployables). `SHOT=1 node dbg/task55_model_icons_world_models.js` audits
all 36 PNGs, alpha/cutout coverage, catalog/file byte identity and the real
inventory display; `dbg/base_game_identity_browser.js` additionally asserts the
full catalog has zero flat icons and that real crafting/inventory slots paint
rendered PNGs.
- **Dropped Door and Ladder are their real world models.** Dragging either out
  now builds the same multi-part wooden door (boards, braces, hinges, brass
  knobs) or rail/rung ladder used by deployment, at full upright design size;
  `restItem` lays it on its side with the measured ground-contact lift so its
  lowest face rests on the terrain. Both remain ordinary stack drops that can
  be picked back up. `window.__island.inventory.dropped` records show
  `mesh.name === 'door-dropped-model'/'ladder-dropped-model'` and
  `droppedFromModel`.
- **Dropped Axe and Pickaxe are compact, grounded tools.** Their world drops
  now use `TOOL_DROP_SCALE = 0.245` of the modelling frame — about **0.64 m**
  for the axe and **0.60 m** for the pickaxe instead of the old ~2.6 m giants.
  `restLift` is measured from each model's real thickness (no default-radius
  gap or penetration). The held viewmodels and their poses are unchanged.

### Text encoding and UI glyphs

All served source and markup are UTF-8, and the UI draws its punctuation as
real Unicode: degrees in the OPTIONS Field of View readout (`72°`, U+00B0),
the building bar's valid/cross marks (`✓` U+2713 / `✗` U+2717) and middle-dot
hints (`·` U+00B7), and the pickup stack count (`×3`, U+00D7). A Windows
PowerShell rewrite had decoded UTF-8 as Windows-1252 and re-saved it, producing
double-encoded sequences such as `Â°`, `âœ“`, `Â·` and `Ã—`; these showed up in
the live FOV value, building-piece description/hints and pickup counts, and
also corrupted punctuation in source comments. The runtime text was repaired
to the intended glyphs. `node dbg/task53_mojibake_text.js` guards the complete
served JavaScript/HTML corpus against those lead characters/replacement
glyphs and checks the real building, OPTIONS and pickup text. When editing on
Windows, write these files as UTF-8 (not the ANSI/cp1252 default); the
regression scanner fails before merging if this returns.

## One radial-menu style

The building-piece wheel is the visual reference for every radial menu in
Dust. The clay-furnace and code-lock radials use the exact same cream paper
ring (760 px), translucent dark hub (400 px) with inset rim and shadow, red
picture glyphs, and red gradient selected tab with white glyphs and the same
clipped trapezoid shape (10 px rounded corners, soft shadow). Their choices
sit on the paper ring around the large hub with no pill buttons, coloured
glass or glowing gradients; only each menu's choice directions and glyphs
differ. `node dbg/task37_radial_style_consistency.js` compares their computed
materials against the building wheel so future radials cannot drift into a
different skin.

## Operator internals, clothing, and live BlockyPlayer world models

The branch carries the rigged **Operator** asset: 53 bones, 13 skinned modules and
34 clips exported from `blender_mcp_test/operator_rig/operator_rigged.glb`
(see that folder's `README.md` for the source and rebuild scripts). The game
copy is `assets/operator/operator_character.glb` with the matching
`operator_character.json` manifest. This rig is retained for internal item
tooling and some legacy operator-layer features, **not as the live world-player
model**. `client/stages/17-loop-multiplayer.js` creates every remote player with
the primary game's `player-models.js` **BlockyPlayer**. The model shown and tuned
by the Pose Editor WORLD AVATAR tab is that same BlockyPlayer.

`operator-character.js` (ES module, imported by boot) provides
`OperatorCharacter`: a cloned skeleton with layered pose sampling. A full-body
locomotion clip is evaluated first, then the masked upper-body carry clip is
slerped over its 40 arm/torso/finger bones, then an action clip is laid over
the same mask. Locomotion picks idle, forward/back/left/right walk, sprint,
crouch idle, crouch walk, and jump start/air/land from the authoritative
motion state. `client/stages/17b-operator.js` maps the existing gameplay
timers to `draw_*` on hotbar change, `fire_*`, `reload_*`, `swing_tool`, and
`bow_draw`/`bow_release`; clips remain in-place and the controller moves
`avatar.root`.

**First-person viewmodel: items only, no hands.** Dust renders only the held
item in first person. The earlier first-person arm rig — `viewmodel-arms.js`,
`assets/operator/viewmodel_arms.glb`, the `ViewmodelArms` class, the Operator
forearm fallback and every first-person palm target, grip style, hand
rotation, forearm hint, finger-curl and arm-visibility control — has been
removed from the project. No first-person hand or arm meshes or skeleton are
loaded, created, shown or animated, and the pose editor has no first-person hand controls.

First-person viewmodels keep every holdable item and its own animation.
`updateViewmodel()` still computes the resting pose, locomotion/look sway, gun
recoil, bow draw/aim and tool swing pose. After it runs, stage 17b's
`opUpdateViewmodelAnimation(dt)` resolves authored first-person item keyframes
for the current clip/time (`opAnimResolve('view', id, clip, t)`) and layers
their additive position/rotation/scale offsets and keyed movable-part transforms on
top of that motion. If a user deletes a built-in key, the same resolver samples the
remaining effective keys as an absolute timeline so the removed control no longer
influences playback. The previously missing 11 item ids (plus foraged cloth) are built by
`operatorBuildFpModel` (`kind:'operator'` in `ITEM_VIEWMODEL_BUILDERS`), which
clones the same calibrated master held models used by world avatars. Night
tinting, sway, recoil, muzzle flashes, casings, the bow arrow overlay, ammo
and HUD behaviour are unchanged.

- **Clothes are equipment, not baked into the character.** The player starts
  wearing only the drab boxer shorts. Shirt, jacket, trousers, boots and the
  chest rig are ordinary inventory items (upper starter slots 9–13, stack 1).
  Opening **Tab** shows an **EQUIPMENT** paper-doll to the left of the unchanged
  centered inventory. Drag a garment into its slot to equip it; clicking a
  worn slot returns it to the first free inventory slot. Coverage is geometric:
  shirt hides the torso body, jacket hides the arms body mesh, trousers hide
  legs + underwear, boots hide bare feet, and open-jacket/front gaps reveal the
  body. Equipping/unequipping swaps the displaced item in place and updates the
  local third-person avatar, remote viewers and respawn state.
- **Persistence and multiplayer.** `operatorEquipmentSnapshot()` is part of the
  `player:loadout` profile payload; the server validates only the five slot →
  garment-id pairs, saves `equipment` in each profile, restores it on token
  reconnect, and clears it on respawn. `player:state` now also carries
  `crouching`, `crouchBlend`, compact world velocity (`vx`, `vz`) and the
  current `anim: { action, t, weight }`. This replicated action/time is also what
  the world-item tuning hook uses for held-prop keyframes. Remote peers are
  ordinary **BlockyPlayer** instances, exactly as on primary; their
  `remotePlayers` entries expose the Blocky `avatar` root and animation state.
- **Hold C** crouches: eye height blends 1.70 → 1.12 m, walk target runs at
  1.75 m/s instead of 3.64, and sprint is suppressed. The rig uses the crouch
  idle / crouch walk clips while held and blends out on release. Jump, ladder,
  movement/collision rules and the existing tuned walk/sprint values are
  unchanged otherwise.
- **World players use BlockyPlayer, not the Operator rig.** The old operator V
  preview binding and `operatorCreateAvatar` path are not used by the live game
  loop. **Pose Editor → WORLD AVATAR** renders a dedicated real `BlockyPlayer`
  and tunes its actual held-item groups.
- **Internal item masters and first-person cloning.** The branch provides
  calibrated item masters for all 38 non-clothing holdables — every entry in
  the canonical `shared/game-rules.js` `ITEMS` table: Rifle, Uzi, Axe, Pickaxe,
  Bow, Rock, Torch, Stone Axe, Stone Pickaxe, Hammer, Wood, raw ores, Building
  Plan, Wood/Metal/Armored Door, Ladder, Furnace, Chest, Small Chest, Code Lock,
  Sleeping Bag, Tool Cupboard, Arrow, the two bullet boxes, Metal, High Quality
  Metal, Sulfur, Charcoal, Gunpowder, Cloth, Bandage, C4 and Berries. Clothing is
  equipment-only and is kept out of the hotbar rather than being treated as an
  invisible held tool.
  - `opBuildHeldMaster` in stage 17b builds one shared item model per id with
    its origin at the actual grip: the Rifle/Uzi use their authored native
    pistol-grip coordinates; Axe/Pickaxe use the wrapped haft below the head;
    Bow uses the leather grip; one-handed items use a lower-right/front cradle
    point on their real model. Furnace/chest/door/ladder/code-lock now use
    hand-held model scales instead of their full world-drop size. Arrow, the
    bullet boxes, two refined metals, sulfur, charcoal, gunpowder and cloth got
    small authored 3D held models (no more box placeholder); bandage, C4 and
    berries reuse the item-specific models added with those gameplay systems.
    Hammer, Metal/Armored Door, Sleeping Bag and Tool Cupboard use the same
    shared builders so every canonical `ITEMS` entry has a real world held model.
  - Operator-rig hand tables (dormant legacy path, not live remote players):
    `OP_HAND_ORIENT` specifies each grip's knuckle direction and back-of-hand
    direction in the root frame (`pistolR`, `supportL`, `verticalR`, `bowL`,
    `bowLfp`, `stringR`, `cradleR`). `opHandAxes` converts these into world
    quaternions; `solveArmIK` takes the hand's palm direction into account and
    stage 17b writes the hand quaternion explicitly after the elbow solve.
    Finger curls come from the carry/action clip. The live **WORLD AVATAR**
    editor tunes `BlockyPlayer` held groups instead — every canonical `ITEMS`
    holdable; finger-curvature coefficients and outfit controls are not exposed.
  - The world anchors the prop to the animated right palm before IK; for the
    Bow it anchors to the left grip. The Rifle's left hand is re-solved onto
    the fore-end and follows the authored magazine gesture during reload; the
    Bow right hand is re-solved onto the moving string/nock as the string draws
    and releases; tool swings use the swing arc. For one-handed items the
    unused left arm is restored from the `carry_unarmed` clip each frame so it
    hangs relaxed at the side for both the local preview and remote avatars.
    Those operator-rig tables remain dormant. Live world-held tuning is
    `OP_BLOCKY_CFG[id]` plus the optional
    `globalThis.DustWorldItemTuning.resolve` hook called from
    `BlockyPlayer._applyHeldTuning`.
  - First person clones those items with `operatorBuildFpModel` and renders the
    item alone. Its authored motion is item-level: the resting viewmodel pose
    plus sway, recoil, bow and swing layers, and the optional additive item
    keyframes authored in the Pose Editor below. There is no first-person IK,
    no hand mesh and no arm-visibility state.
- **Rigged corpse snapshot.** Death of an operator avatar now snapshots the
  posed skeleton into one rigid full-body corpse (the legacy BlockyPlayer
  detached-limb path is unchanged for that fallback), so no live unbound
  SkinnedMesh is left behind.

Diagnostics: `window.__island.operator` exposes `{ equipment, apply(eq),
unequip(slot), setThirdPerson(bool), avatar, animation, equipState,
viewmodel }`; `viewmodel` is `{ visible, state }` with
`state = { carry, clip, action, time }` for the first-person held item.
`__island.player.crouching`/`crouchBlend` and `__island.thirdPerson` are
getters. Probes in `dbg/operator_*`: `operator_studio_shot.js` (asset/layer
QA), `operator_holdable_probe.js` (deterministic per-item first-person item +
four third-person-angle screenshots and action poses for all holdables; writes
`dbg/operator_holdable_shots/`), `operator_fp_probe.js` (real-time first-person
screenshots for axe, pickaxe, bow, rifle and uzi — items only, zero
first-person arm nodes for each), `operator_wardrobe_probe.js` (server
persistence + real DOM drag/drop + crouch/preview), `operator_multiplayer_probe.js`
(two browsers: equipment and animation sync), `operator_action_probe.js`
(gun fire/reload, swing, bow draw, corpse snapshot; uses
`operator.viewmodel.state`). `operator-studio.html` is the standalone world-rig
studio; `gun-studio.html` remains the gun/icon studio.

### Pose Editor — default item poses and a keyframe editor

Open **`http://localhost:8021/pose-tuner.html`** while the game server is
running (same host/port as the game). The page embeds the real game runtime in
an iframe with its animation loop frozen. **FIRST-PERSON ITEM** shows the real
first-person held-item renderer (`updateViewmodel()` and
`opUpdateViewmodelAnimation()`, item only, no hands). **WORLD AVATAR** shows
the actual live-game **BlockyPlayer** from `player-models.js` — the model every
remote player uses — and edits the real held-item groups on that model.

The editor only touches held-item data. It has three jobs:

1. **Default item pose** — pick any of the **38 holdables** (every canonical
   `ITEMS` entry, including Rock/Torch/Stone tools/Hammer and the newer Cloth,
   Bandage, C4 and Berries) and drag the **POSITION**
   (camera-local metres, +X right · +Y up · −Z forward) and **ROTATION**
   (Euler XYZ degrees) sliders. These edit the resting pose the item returns
   to with no key selected: `GUN_VIEW_POSES[id].rest` for Rifle/Uzi,
   `VM_BOW_REST` for Bow, per-item `ITEM_VIEWMODEL_POSES[id].rest` for
   everyone else (Axe and Pickaxe have their own copies instead of sharing
   `VM_REST`). Gun recoil/sway, bow aim and tool swing layer on top of the
   resting pose. The Default Item Pose card always edits this default, even
   while a keyframe is selected.
2. **Keyframe Editor** — choose an animation clip the selected item actually
   has, scrub normalised clip time, **Play / Pause**, Loop and change Speed.
   The timeline shows the game's **built-in stock keys** alongside any edits:
   - **Axe and Pickaxe `swing_tool`** show the real Windup, Hit and
     Follow-through controls from `SWING_ANIM` at their existing times
     (Windup at `impact * 0.54`, Hit at `impact`, Follow-through at
     `impact + 0.19`, plus Rest at 0% and 100%). Axe and Pickaxe therefore
     have different key times and pose values.
   - **Bow `bow_draw` and `bow_release`** show five stock poses sampled from
     the real `VM_BOW_REST` ↔ `VM_BOW_AIM` smoothstep blend: Rest, Quarter,
     Half, Three-quarter and Full draw (reversed for release). They include
     the existing aim scale and the existing `@bow-nock` bowstring pull, so
     editing the stock Full draw key starts from the actual aim pose and
     nocked-arrow state rather than an empty track.
   - **`draw_*` clips** show the existing equip raise as Raised (0%) and
     Resting (100%) keys for every item; the preview matches those poses at
     their exact times.
   - A clip with no built-in first-person item motion (for example
     `reload_rifle`) starts with an empty timeline. **+ Add key at time**
     creates a Custom key using the item's real resting pose (including the
     Rifle/Uzi hand scale), ready for an entirely new animation.
   - Clicking a ◆ stock chip parks the preview at that key and shows its
     resulting **KEY POSITION** (camera-local metres), **KEY ROTATION**
     (degrees, Euler XYZ) and **KEY SCALE** in the Keyframe Editor. Those
     sliders display the full pose, including built-in motion. Moving one
     stores only the difference from the original animation at that key.
   - The first stock edit also writes zero-delta anchors at the other stock
     control times. Editing Pickaxe Hit therefore affects the wind-up→hit and
     hit→follow sections while Rest, Windup and Follow-through stay exactly
     as shipped. Offsets interpolate linearly between keys and clamp before
     the first/after the last key; untouched stock keys continue to play the
     game's original non-linear motion underneath.
   - **Delete selected key** really deletes either a custom key or a built-in
     stock key. Deleting a stock key records a per-clip deletion, removes its
     row from the timeline and switches that clip to an absolute timeline
     sampled from the remaining effective keys: deleting Axe Hit makes the
     swing interpolate Windup → Follow-through instead of still playing the
     hit pose. Remaining untouched stock keys stay anchored, and **Reset clip
     to stock** clears the deletions and restores the original timeline and
     nonlinear game motion. Deletion survives Save in this browser + reload
     (exported under `anim.deletedStock`). For a stock key the key panel's
     other action remains **Reset this key to its built-in pose**; custom
     keys offer **Reset key to rest pose**.
   - **Keyframe Movable Parts** (visible only while a key is selected): pick any
     named node prefix of the item's model (for example `SR_Mag` for the whole
     rifle magazine family, a longer prefix for one piece, or
     `BSR_Receiver_Bolt` on the Uzi). Its position/rotation offsets are
     model-local; all matching nodes move rigidly around their shared pivot.
     Part tracks are stored on that key only. The picker comes from the real
     model node names. For the Bow, **Bow string nock — pull point**
     (`@bow-nock`) starts at the existing stock pull offset at that time;
     editing it reshapes both string halves and moves the nock point (the
     nocked arrow follows). Other uses: magazine during reload, bolt/slide/
     barrel piece during fire, trigger, sight, any node group.
   - Clip data is stored per item and per clip under `OP_ANIM.view[id][clip]`
     as `{ t, pose: { viewOffset: { p, r, s? }, parts } }`. `viewOffset`
     remains an additive item-space delta over the clip's own first-person
     animation (missing axes are zero), and stock keys are derived live from
     the unmodified game tables. The runtime samples authored offsets in
     normal play, the Pose Editor preview and via the file/browser override
     hooks. First-person keyframes only move the first-person held item; world
     avatar keyframes are the separate `OP_ANIM.world` track below.
3. **WORLD AVATAR — real BlockyPlayer held-prop grip + animation**. This mode
   renders `player-models.js` **BlockyPlayer**, the same remote-player class the
   live loop creates. The item selector lists **every holdable in the canonical
   `ITEMS` table** (currently 38: the original tools/guns plus Rock, Torch,
   Stone Axe, Stone Pickaxe, Hammer, Sleeping Bag, Tool Cupboard, Metal/Armored
   Door, refined materials, ammo, Cloth, Bandage, C4, Berries, …). The list is
   derived live from `ITEMS` through `DustRules.holdableItemIds()` (Stage 17b
   `OP_BLOCKY_WORLD_IDS`) and refreshed by the editor, so adding an item to the
   canonical table with a shared held model makes it appear here automatically —
   there is no hard-coded world-item list in the pose tuner.
   - **Held models on every item:** `BlockyPlayer` keeps its native box props
     for Axe/Pickaxe/Stone Axe/Stone Pickaxe/Rock/Torch, Bow and the authored
     Rifle/Uzi GLBs. Every other canonical item is built lazily from the real
     shared Stage-17b held-item masters (`opBuildHeldMaster` via
     `globalThis.DustWorldItemTuning.build`), joined to the same right-hand
     `toolAnchorR` and the same `tools[id]` visibility/tuning path; an item with
     no shared model is treated as not held rather than shown as a flat
     placeholder. Non-tool items are cradled in front of the right hip so their
     model stays readable in the preview and on remote players.
   - **World Held Item** edits each item's real held group through
     `OP_BLOCKY_CFG[id]`: **Item Position Offset** (`off`, metres local to the
     existing mount), **Item Rotation Offset** (`rot`, Euler XYZ degrees
     relative to the built-in hold), and uniform/per-axis **Item Scale**
     (`scale`, default `[1,1,1]`). Built-in mounts are the right-hand tool
     anchor for tools (Axe/Pickaxe/Hammer/Stone tools/Rock/Torch), the
     right-hand carry anchor for the remaining items, the left-hand bow anchor
     for Bow, and the upper-torso gun anchor for Rifle/Uzi. The visible
     BlockyPlayer updates live; **Reset world grip to code default** restores
     the item.
   - **World Item Keyframes** reflects the real BlockyPlayer procedural clips:
     `swing_tool` for Axe/Pickaxe/Hammer/Stone tools/Rock with phase anchors
     **Rest 0% · Wind-up 28% · Hit 52% · Follow-through 72% · Rest 100%**, and
     `bow_draw`/`bow_release` for Bow with
     Rest/Quarter/Half/Three-quarter/Full-draw steps. Clicking a phase key seeds
     zero-offset anchors; the panel's **WORLD POSITION / ROTATION / SCALE
     OFFSET** sliders layer after BlockyPlayer's built-in procedural
     arm/tool/bow animation. Keys are stored under
     `OP_ANIM.world[id][clip].pose.worldOffset`; **Delete selected key / Reset
     clip to stock** work here too. Rifle/Uzi and the carry-only items have no
     world keyframe clip; they are grip-tuned.
   - **Live application:** `BlockyPlayer._applyHeldTuning(state)` asks
     `globalThis.DustWorldItemTuning.resolve(id, state)` for the combined base
     grip + active-clip offsets and writes them to the actual item group. It
     runs on every remote BlockyPlayer in the normal game loop; replicated
     `anim: { action, t }` drives world keyframe timing. The shipped game
     without a hook is unchanged.
   - **Free world camera:** drag = orbit, right-drag = pan, wheel = zoom,
     **W/A/S/D** move along the view plane, **Q/E** down/up, **Shift** faster,
     plus **FRONT / BACK / LEFT / RIGHT / TOP / RESET** buttons. The orbit target
     is the BlockyPlayer; the camera is collision-free and only affects the
     Pose Editor preview.
   - **Save + reload / export** include `worldCfg` (one entry per canonical
     holdable — currently all 38 ids, identity defaults for untouched items),
     `anim.world`, and `anim.deletedStock.world`. Saved browser tuning applies
     in the normal game to remote BlockyPlayers rendered by that browser;
     shipping the exported file applies it to everyone using the build.
     Legacy top-level `world`/`hand`/`fp` sections and old Operator-rig world
     fields are ignored. World part editing is not offered for Blocky props.

How edits are saved:

1. **Save in this browser** writes the live item tables to `localStorage`
   (`dust.operator.poseOverrides.v1`). Every subsequent normal game load (and
   other tabs on the same origin) applies it after the code defaults, so you
   can tune and immediately play with the result. **Forget browser save**
   removes it; the preview keeps its current values until this page is
   reloaded.
2. **Download overrides JSON** produces `operator_grip_overrides.json`
   (version 2): `{ version, savedAt, viewPose, worldCfg, anim: { view, world,
   deletedStock: { view, world } }, parts: { view } }`. `worldCfg` contains the
   BlockyPlayer held-prop config for every canonical holdable (one per `ITEMS`
   entry, currently all 38 ids); `anim.world...worldOffset` contains their
   additive world keyframes.
   Replace `assets/operator/operator_grip_overrides.json` with it; `boot.js`
   fetches that file before stages and stage 17b applies it for everyone using
   this build. Clear the browser save afterwards so it does not mask the file.
   The shipped default is `{}` (no overrides). Legacy `hand`, `fp` and `world`
   sections from the removed hand editor are ignored on import/boot; the
   supported item schema is `worldCfg`.
3. **Reset this item / Reset everything** restores the code-default first-person
   poses and world grips and clears view/world keyframes, deleted-key records
   and part tracks. Reset everything does not alter the saved browser override;
   click Save in this browser afterwards if you want that reset to persist.
4. **Import overrides JSON** loads an exported item-pose file into the live
   preview.

Every editable number is a range slider with a live numeric readout; there
are no number spinners and no first-person arm, finger-curl, outfit or
free-form skeleton controls. Files: `pose-tuner.html`, `pose-tuner.js`, the
view/world item tuning + animation methods on `window.__operatorPoseTuner` at
the end of stage 17b, `opUpdateViewmodelAnimation`,
`BlockyPlayer._applyHeldTuning` in `player-models.js` and the boot-time
`operatorGripOverrides` hook in `client/boot.js`. Probes:
`dbg/pose_tuner_delete_world_probe.js` (**37/37**) covers real deletion of a
built-in key (timeline removal, Windup→Follow-through interpolation, persistence,
reset) and world tuning on the real BlockyPlayer: source check that live remote
creation uses BlockyPlayer, all-38 world-item selector derived from `ITEMS`, base held-prop
position/rotation/scale sliders on the actual item group, free-camera drag/
wheel/right-drag/WASD/E/presets/reset, Blocky phase anchors at
0/28/52/72/100%, world Hit offsets and interpolation while its procedural arm
swing keeps running, Bow full-draw nock/tuning, browser save/reload, export,
world-key deletion/reset, and a real two-client test proving a remote
BlockyPlayer uses both the saved Axe grip and replicated Hit keyframe offsets.
`dbg/pose_tuner_all_items_probe.js` (**13/13**) covers the all-item world list
on the live BlockyPlayer: all 38 `ITEMS` holdables in the WORLD AVATAR
selector, every item selection rendering its own real prop and populating the
world grip editor, Wood position/rotation/scale sliders, per-item independence
and reset, a future item auto-included in the dropdown, and save/export/reload
of all 38 `worldCfg` entries. Its screenshots
`01_world_mode_all_items.png` … `10_world_berries.png` are under
`dbg/pose_tuner_all_items_shots/`. `dbg/pose_tuner_world_list_unit.js`
(**23/23**, no browser) verifies the canonical + synthetic item derivation,
the absence of any stale five-item list, a real shared held-model builder for
every canonical item, and BlockyPlayer hold/tuning behaviour for all 38 plus a
synthetic new item. The existing pose probes serve an empty
`operator_grip_overrides.json` so the owner's shipped tuning cannot mask their
code-default expectations; browser save/reload still uses the real
localStorage path.
`dbg/pose_tuner_keyframes_probe.js` (**32/33 on the current tree**) is
the end-to-end keyframe check: every current holdable builds a visible item
model; Axe and Pickaxe show their distinct built-in Rest/Windup/Hit/
Follow-through keys; Bow draw/release show built-in aim, scale and bowstring
pull; draw clips show the existing raise; edited Pickaxe Hit keeps other stock
poses untouched and blends correctly mid-strike; Bow edits persist without
touching Pickaxe; custom Rifle reload keys animate position, rotation and
scale and interpolate back to rest; save + reload restores every item
separately and reset restores stock. Its single failing check is a pre-existing
first-person-only gap unrelated to WORLD AVATAR: `metal_door`, `armored_door`,
`sleeping_bag` and `tool_cupboard` have no first-person held-viewmodel builders
in stages 07/09 (they do have real world models and are editable in WORLD
AVATAR); the probe's assertion was left un-narrowed.
`dbg/operator_pose_tuner_probe.js`
(editor UI is item-focused with no character hand/outfit controls, default
pose moves the real viewmodel, slider audit, persistence, reset, first-person
and world APIs/exports; 19/19 checks),
`dbg/operator_studio_probe.js` (custom key between stock Axe keys, real
Play/Pause, save/reload, delete and reset to stock; 12/12 checks),
`dbg/operator_parts_probe.js` (built-in bowstring pull, keyed nock edit,
magazine rigid move/rotation, persistence and replay; 13/13 checks) and
`dbg/operator_override_probe.js` (override file item poses and additive
keyframe applied in the normal game loop, legacy hand sections ignored; 7/7
checks). World/deletion screenshots `06_world_avatar_axe_grip.png`,
`07_world_avatar_axe_animated.png`, `08_world_avatar_camera_side.png` are under
`dbg/pose_tuner_keyframe_shots/` alongside view screenshots; other shots are under
`dbg/operator_pose_tuner_shots/` and `dbg/operator_fp_shots/`.

## Controls

**WASD** move, **Shift** sprint, **Space** jump, **mouse** look, **LMB**
use/swing/fire (hold on Uzi for automatic fire; while holding C4, throws one
live charge), **RMB** aim bow, **R** manually reload the held firearm over one
second, **Tab** inventory, **Q** crafting, **1–6** hotbar, **E**
interact/pick up (hold on a furnace for its radial), **Esc** options. Drag
items out of the inventory to throw them; a dragged-out C4 is an inert dropped
stack, not a live charge. **Hold C** crouch.
With inventory open, drag clothing into the EQUIPMENT panel or click a worn
slot to remove it.

- Selecting the **Building Plan** (hotbar slot 2) enters build mode and holds
  the blueprint low in the right hand. The whole held sheet sits below and to
  the right of the centre reticle, leaving the aim point and placement ghost
  visible; its detailed sheet, rolled edges and world-drop model are unchanged.
- Hold **RMB** in build mode to open the building-piece radial. The game keeps
  native pointer lock for the whole hold and draws a white, black-outlined
  arrow pointer at a virtual cursor position over the cream ring. Every
  opening starts that arrow at the exact hub centre with no wedge
  highlighted. Mouse movement is relative while locked: moving anywhere in a
  wedge's pie slice glides the arrow there, highlights that wedge and mirrors
  it in the hub; releasing **RMB** selects it. Releasing in the hub keeps the
  current piece. Closing hides the drawn arrow and resumes normal
  relative mouse-look immediately, with unlimited rotation and no screen-edge
  limit. Because pointer lock is never exited or re-requested, the pointer is
  consistently visible on every opening, including the first one after
  placing a block.
- Floor edge snapping follows the reticle, not just the horizontal heading:
  the centre view ray is intersected with the candidate floor-top plane and
  the valid edge-flush tile whose footprint is nearest that aimed point wins,
  including tiles attached to other slabs of the same platform. The ghost is
  rebuilt whenever the chosen tile/position changes, so it always previews
  the slab that a click would actually place.
- Wall tops are floor anchors on every storey: square and triangular floors
  can attach edge-flush to either long side or end of a wall without any
  floor already existing at that height. The same ray/top-plane distance
  ranks all valid square or triangular seats, including upward aims at
  elevated slabs, so the reticle-nearest aligned tile wins rather than a
  merely forward-heading selection. `node dbg/task40_floor_walltop_snapping.js`
  covers triangle alignment and wall-top attachment.
- **T** opens the shared text chat. Type a message and press **Enter** to send
  it to everyone in the room; sending closes the chat and immediately returns
  the hidden cursor to camera control. **Tab** closes/discards the chat the
  same way. Chat history stays visible above the hotbar after closing. If the
  browser refuses the native pointer-lock request, camera look stays live in
  the hidden-cursor soft-lock state until the next allowed input upgrades it.
- **Esc** opens/closes the options dialog; closing it returns directly to
  hidden-cursor camera control (the browser-consumed Esc that exits pointer
  lock also opens the dialog on the first press).
- The options dialog has two live sliders: **Field of View** (70–90°, default
  72°, applied to the world camera projection) and **Mouse Sensitivity**
  (0.2–3.0× in 0.05 steps, default 1.0 = original feel, displayed as
  20–300%). The sensitivity multiplier scales every camera-look mouse delta —
  horizontal yaw, vertical pitch and Alt free head-look — by the same amount;
  it does not affect UI dragging or the virtual building-radial pointer. Its
  value is retained while the page remains open and across Esc open/close,
  and it is independent of FOV (both default to fresh values on reload, like
  FOV). `window.__island.mouseSensitivity` reports/sets the clamped live
  multiplier. `SHOT=1 node dbg/task52_mouse_sensitivity.js` exercises the
  native range controls, 100% / 200% / 50% readouts, real relative-look
  amounts and independent FOV (`dbg/task52_mouse_sensitivity_*.png`).
- A clay furnace workbench is opened with **E** and closed with **Tab** (or
  **E**) back to camera control; **Esc** closes it and opens OPTIONS instead.
  **E** on a furnace
  still picks up/operates other aimed objects first as before. Its left
  sidebar has only the **Furnace** heading and the bottom **Turn On** /
  **Turn Off** button visibly; drag fuel/ore in and drag outputs out (there is
  no Take Outputs button). The centered inventory stays exactly where it is.
- Vertically stacked ladders form one continuous climb: at the small overlap
  between two ladders the higher ladder owns the movement zone, so the lower
  ladder can never pin the player to the upper ladder's underside. Ordinary
  **WASD** movement stays on the slow, heavily dragged molasses model.
- On a deployed ladder, a fresh **Space** press is a quick, brief velocity
  jolt: with no movement held it is straight up only; with movement held it
  follows the look-relative direction (holding **W** while looking level is
  purely forward). The first tick can reach 7.5 m/s, but the same heavy ladder
  drag immediately decays it on following ticks instead of sustaining a high
  speed. If that short jolt carries the feet out of the ladder zone, normal
  gravity takes over with exactly the residual velocity at the boundary.

## Crafting

Press **Q** in normal gameplay to open the crafting menu. It uses the shared
inventory UI language (neutral translucent dark sheets, white sans-serif
headings, plain brighter translucent zero-radius squares; see the item-panel
design note above). The layout follows `crafting_menu.webp`: a vertical
category bar on the left, the selected category's recipe cards in the main
area, and a wide **Crafting Queue** bar at the bottom. Cards show the
inventory icon of the real item model, recipe name, yield when above one,
ingredient chips (missing ingredients tinted pale red), and its per-item time.

| Category | Recipe | Cost | Output | Time |
|---|---|---|---|---|
| Items | Furnace | 200 stone + 100 wood | 1 furnace | 5 s |
| Items | Sleeping Bag | 30 cloth | 1 sleeping bag | 5 s |
| Items | Chest | 250 wood | 1 chest | 5 s |
| Items | Small Chest | 100 wood | 1 small chest | 5 s |
| Tools | Axe | 100 wood + 75 metal | 1 axe | 5 s |
| Tools | Pickaxe | 100 wood + 125 metal | 1 pickaxe | 5 s |
| Tools | Rock | 10 stone | 1 rock | 5 s |
| Tools | Torch | 10 wood + 5 cloth | 1 torch | 5 s |
| Tools | Stone Axe | 200 wood + 100 stone | 1 stone axe | 5 s |
| Tools | Stone Pickaxe | 200 wood + 100 stone | 1 stone pickaxe | 5 s |
| Construction | Building Plan | 20 wood | 1 plan | 5 s |
| Construction | Hammer | 100 wood | 1 hammer | 5 s |
| Construction | Ladder | 300 wood | 1 ladder | 5 s |
| Construction | Code Lock | 100 metal | 1 code lock | 5 s |
| Construction | Wood Door | 300 wood | 1 wood door | 5 s |
| Construction | Metal Door | 250 metal | 1 metal door | 5 s |
| Construction | Armored Door | 25 high-quality metal | 1 armored door | 5 s |
| Construction | Tool Cupboard | 1000 wood | 1 tool cupboard | 5 s |
| Ammo | Gunpowder | 20 sulfur + 30 charcoal | 1 gunpowder | 5 s |
| Ammo | 9mm | 5 gunpowder + 10 metal | **4** × 9mm bullets | 5 s |
| Ammo | Rifle Ammo | 5 gunpowder + 10 metal | **3** × rifle bullets | 5 s |
| Ammo | Arrow | 25 wood + 10 stone | **2** × arrows | 5 s |
| Weapons | Rifle | 475 metal + 5 high-quality metal | 1 rifle | 5 s |
| Weapons | Uzi | 200 metal + 10 high-quality metal | 1 Uzi | 5 s |
| Weapons | Bow | 200 wood + 50 cloth | 1 bow | 5 s |
| Medical | Bandage | 5 cloth | 1 bandage | 5 s |
| Weapons | C4 | 2000 gunpowder | 1 C4 | 5 s |

The shared `CRAFT_RECIPES` table has **27 recipes**. Furnace, Chest, Small Chest
and Sleeping Bag live under **Items**; Bow is under **Weapons** and Arrow under
**Ammo**. Clothing and Miscellaneous remain selectable categories with nothing
craftable yet (an unobtrusive empty-state line is shown). Ammo yields use the
existing physical 9mm/Rifle/Arrow item stacks (128/128/1000 caps).

- **Queue rules.** Clicking an affordable recipe consumes its exact listed
  inventory ingredients immediately and appends one job per click to a FIFO
  queue. Only the first job advances; each uses `recipe.timeMs` (every recipe
  starts at `CRAFT_DEFAULT_TIME_MS = 5000`, editable independently in the
  `CRAFT_RECIPES` table, e.g. Axe 1234 ms is honoured by its next job).
  At completion the output (including 4×/3× ammo yields) is added through the
  normal stacking inventory; if genuinely full, only the excess is dropped at
  the player's feet through the ordinary shared drop path. Unaffordable
  clicks are harmless denials and consume nothing.
- **Queue bar.** Each job is a plain square icon tile using that output's
  inventory icon, with a translucent fill rising as game time elapses and a
  remaining-seconds readout. Tiles are real buttons; clicking **any** tile
  cancels it immediately and refunds its full ingredient cost (including a
  partially completed active job; work done is lost, no output is granted).
  The bar stays visible while the menu is open and shows an empty placeholder
  when idle; completed/cancelled jobs leave the queue. The queue continues
  through normal play even while the menu is closed.
- **Menu keys.** From normal gameplay **Q** opens crafting. While crafting,
  **Q or Tab swaps to the normal inventory** (crafting hidden). While the
  inventory is open, **Q swaps to crafting**; **Tab** closes inventory back to
  normal aiming. The crafting menu never shows the inventory grid/title/hotbar
  or status bars. **Esc from crafting, inventory, furnace, backpack or a
  code-lock keypad closes that UI and opens OPTIONS; closing OPTIONS always
  returns directly to normal aiming** (never restores the old UI). Esc in bare
  gameplay still toggles OPTIONS as before. The owner's wording says Q can
  both close crafting and swap to inventory; the explicit swap rule is
  implemented: Q from crafting → inventory, then Q from inventory → crafting;
  use Tab from inventory to return to normal play.
- **Movement stays live.** The crafting menu, inventory and furnace sidebar
  are non-modal workbenches: real **W/A/S/D**, **Shift** sprint and **Space**
  jump continue driving the player while they are open (even with the cursor
  released for clicking, and even mid-craft-queue). Opening a furnace no
  longer clears held movement keys and Space is no longer disabled in
  inventory; OPTIONS/death/chat/keypad still pause input as before.
- **Diagnostics.** `window.__island.crafting` exposes `{ open, activeCategory,
  categories, recipes, queue, stats, config, openMenu, close, toggle,
  swapToInventory, swapToCrafting, setCategory, enqueue/craft, cancel,
  tick(seconds), canAfford, count, recipe, render }`. Queue snapshots include
  `recipeId/outId/outCount/elapsedMs/durationMs/remainingMs/progress/active`;
  stats track enqueued/completed/cancelled/itemsCompleted and last events.
  `SHOT=1 node dbg/task57_crafting_queue.js` covers the catalog, every category
  click, real Q/Tab/Esc routing, live WASD+sprint+jump in all three
  workbenches, all 11 costs/yields/time, real-time 5 s completion, real queue
  tile cancellation/refunds, per-item editability and FIFO sequencing. Images:
  `dbg/task57_crafting_items.png`, `task57_crafting_ammo_ready.png`,
  `task57_crafting_ammo_queue.png`.

## Chests and free furniture placement

**Chest** and **Small Chest** are deployable storage items. A fresh character
gets **3 of each** in upper inventory slots 7 and 8 (filled default stacks
13→15), alongside their real procedural trunk models and model-rendered icons
(`icons/chest.png`, `icons/small_chest.png`, generated by
`dbg/render_item_icons.js`). Both look like the owner's `large_box.webp` /
`small_box.webp` references: warm textured wood with dark iron bands and rope
handles for the large chest; a warmer, simpler banded wooden crate with a
four-board top for the small chest. The same builder is used for the placed
prop, held viewmodel, ground drop and icon render.

- **Storage grids and UI.** Chest holds a **6 columns × 8 rows = 48 stack**
  grid; Small Chest holds **6 × 3 = 18 stacks**. Press **E** on a placed chest
  to open its sidebar and inventory together. Following the item-panel rules
  above, the panel sits to the **left of the unchanged centered inventory**
  (same neutral translucent dark sheet, white sans-serif title `Chest` or
  `Small Chest`, zero-radius plain squares `rgba(225,228,228,.20)`, no extra
  labels/buttons). Real drag/drop transfers stacks between inventory and
  chest, merges matching items up to their stack caps, refuses different
  occupied items, and allows chest↔chest rearrangement/swap. Left-dragging a
  stack onto a non-full same-item stack merges them (overflow stays in the
  source); middle-click dragging carries half the stack (`ceil(n/2)`, source
  keeps `floor(n/2)`); Shift-click auto-transfers a stack between inventory and
  an open chest/small chest/furnace/backpack as far as it fits; the picked-up
  ghost appears under the cursor on mouse-down before any movement. **Tab/E**
  close it to camera control;
  **Esc** closes it and opens OPTIONS like every other core UI. The lid lifts
  locally while open. The inventory rectangles/title/hotbar are pixel
  identical before and during chest UI, and chest panels are responsive.
- **Replication.** Each placed chest's contents live in its replicated
  deployable record `state.items` (fixed-length slot list). Server
  `CHEST_GRIDS`/`ITEM_STACK_LIMITS` (6×8 or6×3; per-item cap) normalize every
  `chest:set`; unknown ids/extra slots are dropped and counts clamped. The room
  broadcasts accepted changes live, and snapshot/welcome include deep-cloned
  chest contents for late joiners. Sequential multi-client edits were tested;
  simultaneous whole-list edits are last-write-wins (risk noted below).
- **Access validation — no using containers through walls.** Chest and furnace
  use one shared policy (`shared/container-access.js`) on both the client
  crosshair/open/transfer path and the authoritative room:
  - **Reach** is measured from the eye to the nearest point of the container's
    volume: chest and small chest **4.6 m**, furnace **5.5 m** (the client's
    existing crosshair reaches, plus 0.15 m tolerance for camera bob).
  - **Line of sight** is the segment from the eye (`feet + 1.7 m`) to the
    container's centre against the real structural records: solid walls
    (3 × 3 × 0.25 m), doorway jambs + lintel around a real **1.5 × 2.1 m
    opening**, window walls (solid apron/header/jambs **and the glass pane**,
    which blocks reach), floor/foundation slabs across storeys and a **closed
    door leaf** filling the doorway. An open door leaf is ignored, so an open
    doorway can be reached through; a closed door, solid wall or glazed window
    cannot. Stairs, ladders, furniture and terrain are not blockers.
  - **Client:** `chestUnderCrosshair` / `furnaceUnderCrosshair`, `openChest` /
    `openFurnace`, every deposit/withdraw/move/toggle and the publication
    choke points all require the shared check. The non-modal chest/furnace
    sidebar closes itself on the frame its container leaves reach/line of
    sight (with a `Lost line of sight to the container.` / `Moved out of reach`
    Build notice) so the player cannot keep editing an inaccessible container.
    **E** with an accessible container under the crosshair wins over an open
    door's virtual panel, so an open doorway no longer makes E close the door
    instead of opening the chest/furnace just inside it; a closed door hides
    the container (crosshair null) and still takes E itself.
  - **Server (authoritative):** `containerAccess(playerLike, rec)` on `Room` is
    the reusable helper (accepts a human `c.player` or any `{x,y,z,alive?,health?}`
    body such as a bot's player record). `chest:set` and `furnace:set` run it
    from the room's own player position before any mutation. A write from a
    dead player, an unknown position, beyond reach or without line of sight is
    refused: state, `lastSetBy`, `lastSetSeq` and furnaces' burn clocks are
    untouched, nothing is broadcast, and only the author receives
    `{t:'container:rejected', op, uid, reason:'occluded'|'too_far'|'dead'|'invalid_player', blocker, items|state}`
    with the unchanged authoritative contents. The client rolls an optimistic
    local container edit back to that payload and closes the panel. Legitimate
    in-room edits from the real UI continue to sanitize/broadcast as before.
    Bot container use adds its own stricter must-be-inside-the-walled-room rule
    in `server/agents/interior.js`; `room.containerAccess` is the shared
    reach/LOS half if a bot path wants to reuse it.
  - Unit evidence: `node dbg/container_access_unit.js` (47 checks: shared
    geometry for walls/open doorway/closed+open leaf/jamb/window glass/floor
    slab/foundation/tri slab/reach and yaw; authoritative Room accept + reject
    for chest and furnace, dead player, far write that would overwrite existing
    stock, missing position, window and floor). Real browser evidence:
    `dbg/container_access_browser.js` (21 checks + screenshots below).
- **Free placement for chests and furnaces.** Furnaces no longer snap to a
  3×3 foundation lattice and chests have no snap points. With one of these
  items held, the ghost follows the exact aim ray intersection on a
  foundation/floor top. **R** adds **90°** to the placement angle for Chest,
  Small Chest and Furnace (furnaces still face the placer by default; other R
  bindings such as stair rotation and firearm reload are unchanged).
- **Collision-aware validity.** A placement is valid only when the whole
  footprint lies on that support slab and its volume is clear of every solid
  collider (walls, stairs, other deployed solids/props) and every living
  player, including the placer. Rotated boxes are checked as boxes/circles in
  the item's actual height band. Dropped items have no colliders and may be
  overlapped — they only react to collision, as requested. Clients see the
  ghost turn red/green; the room stores the accepted transforms. Placed
  chests register real box colliders and are removed with their host slab;
  furnaces keep their existing solid prop shape/top. Removing a chest host
  deletes its stored contents (there is no chest pickup or Take All UI yet).
- **Room-size reference.** Interior width 3 m; collision safety margin uses
  2.75 m usable width. **Chest** is 1.50 m long × 0.84 m deep × 0.84 m tall:
  one in the left back corner + one rotated 90° in the right gap fit with
  **0.41 m** slack. **Small Chest** is 1.00 × 0.56 × 0.58 m: two unrotated fit
  along the back wall; a third unrotated does not, while a third rotated 90°
  fits with **0.17 m** slack. These are deliberate slightly-smaller-than-exact
  dimensions so humans can place them comfortably.
- **Diagnostics/verification.** Stage13 exposes `buildChestModel`; deploy API
  has `chestConfig`, `chests`, `openChestId`, `chestOpen`, `openChest`,
  `closeChest`, `tryOpenChest`, `chestUnderCrosshair`, `chestDeposit`,
  `chestWithdraw`, `chestMove`, `chestItems`, plus
  `furnaceConfig.freePlacement`, `rotationStep`, `shape` and
  `validatePlacement`. `SHOT=1 node dbg/task57_chests_free_deployables.js`
  covers 47 checks: icons/stacks/grids/sizes/room-fit arithmetic, real
  rotation/free placement/collision rejections (wall/stairs/self),
  dropped-item overlap allowance, model/drop geometry, chest UI positions
  and drag/drop, live multi-client sync and late join sanitization.
  Screenshots: `dbg/task57_large_chests_room.png`,
  `task57_chest_ui_inventory.png`, `task57_small_chest_ui.png`,
  `task57_chest_ui_shared.png`. `dbg/task3_furnace.js` migrated its old
  nine-lattice assertions to free aim/rotation/collision placement and keeps
  all smelting/GUI/output coverage (72 checks in the merged tree).

## Server-owned bot actors (AI roadmap Phases 1–2)

The original bot-actor phases 1 and 2 are implemented; the current plan and status live in
[`docs/living-bot-plan.md`](docs/living-bot-plan.md).
`Room.spawnBot(options)` creates a server-owned actor directly in
`room.world.players`; it is not a WebSocket client and owns no socket. Every
client renders it through the existing remote-player avatar path. `welcome`
lists living/dead bots in `players`, and the normal `player:join` /
`player:state` / `player:hit` / `player:leave` messages replicate them at the
same 20 Hz cadence as humans. Bot players carry stable `id`/`botId`,
`isBot:true`, `teamId` and the ordinary pose/vitals/tool fields. The HUD roster
marks them `BOT · <team>` in the same count as other occupants.

```js
// From the server process (or a test holding the Room returned by createDustServer):
const bot = room.spawnBot({
  id: 'bot-blue-scout', name: 'Blue Scout', teamId: 'blue',
  position: { x: 10, y: 20, z: 10 },           // or [x,y,z]
  loadout: { tool: 'rifle', items: [{ id: 'rifle', count: 1 }] },
  route: { points: [[10, 20, 16], { x: 15, y: 20, z: 16 }], loop: true, speed: 2.4 },
});
room.removeBot(bot.id); // normal player:leave; returns false if it did not exist
```

- **Scripted movement only.** With no `route` the bot stands at its spawn. A
  route is an authored list of fixed `[x,y,z]`/`{x,y,z}` points (omitted `y`
  keeps the previous height), moving in a straight line at `speed` (default
  2.4, capped 12; `loop` defaults true for multi-point routes). It broadcasts
  ordinary walking `player:state` only while moving and stops at the final
  point for a non-loop route. There is no terrain sampling, collision
  avoidance, door logic, navmesh or local steering yet; Phase 1 is for a flat
  authored lane/test arena, not general traversal.
- **Real targets and attackers.** Bot entries participate in the unchanged
  server gun ray and arrow sweep/ballistic rules, with ordinary headshot/body
  zones, damage, death timestamps, corpse replication and embedded arrows.
  Human gun/arrow ops needed no bot-specific branch. `room.botFireGun(id,
  { targetId? })` uses the same `fireGunFor` implementation as human
  `gun:fire`; `room.botFireArrow(id, { targetId? })` uses the same
  `launchArrow` plus room-tick arrow simulation as a human bow shot. `targetId`
  only lets the scripted controller aim first at a living opponent; weapon
  ownership, cadence, line, zone and damage stay authoritative.
  `loadout.tool` must be `rifle`/`uzi` to fire that gun and `bow` to launch an
  arrow; dead or unarmed bots cannot attack.
- **Debugging.** `room.agents.list()` returns bot copies with their route and
  `room.agents.events` is a bounded recent log of spawn/remove/fire/launch
  records. `window.__island.multiplayer.remotePlayers` includes
  `isBot`,`botId`,`teamId` for diagnostics.
- **Persistence and scope.** Durable bot records live under `room.agents` in
  the saved state (see below): identity/team/appearance, physical loadout
  slots, held tool, authored route, waypoint progress, arrow sequence and
  public pose/health/death. Sockets, timers, logs and any derived controller
  state are never persisted; a restored living walker resumes its route.
  Phase 1 itself supplied movement and combat only. Phase 2 below adds the
  authoritative survival/work actions. There is still no job board,
  BaseManager, squad AI, cover or mission controller.
- **Easy preview launcher.** `node server.js --demo-bots` (or
  `createDustServer({demoBots:true})`) installs the opt-in
  `server/agents/demo.js` hook. On the first living owner `player:state` in a
  room with no bots it calls `room.spawnBot` twice for Blue Scout and Red
  Runner. At the deterministic default spawn it uses terrain-sampled patrol
  heights on the slope in front of the player; elsewhere the fallback places
  both ahead along the player's facing at foot elevation, intended for
  relatively level ground. Repeated state packets never duplicate them, and
  restored rooms that already contain bots are untouched. Normal
  `node server.js`, `start-server.bat`, and other programmatic use stay
  bot-free unless they explicitly call the API or enable this option.

### Phase 2 — shared gameplay rules and authoritative actions

`shared/game-rules.js` is now the single catalog for **items/stack limits,
craft categories and all 11 recipes (cost, yield and `timeMs`), harvestable
resource total yields, axe/log/pickaxe swing timing, and core gun specs**.
The browser loads it before all stages (the existing globals `ITEMS`,
`CRAFT_RECIPES`, `RESOURCE_TYPES`, `SWING_CFG`, `MAX_STACK`, etc. are the same
objects/values); Node `config.js` and the action runtime require the same file.
Presentation (Three materials, icons, DOM, effect fields) remains client-side.

`server/agents/actions.js` is the authoritative action runtime attached to
`room.agents.actions`. A scripted controller aims and asks for one concrete
primitive through the Room API:

```js
room.botAimAt(botId, { x, y, z });       // scripted look direction for range/facing actions
const started = room.botAct(botId, 'equip', { tool: 'axe' });
// {ok:true,id:'act-…',botId,type,status:'in_progress'} or {ok:false,reason}
room.botAction(botId);                    // last action snapshot: status elapseds/result/reason
room.botCancelAction(botId, 'changed_plan'); // before impact: no effect; craft refunds inputs
```

- **One state machine at a time.** `in_progress → done | failed | cancelled`.
  Every action validates preconditions against actual room state, runs on the
  Room's 20 Hz clock with a wind-up, impact and recovery, and can fail cleanly
  (`out_of_range`, `not_facing`, `wrong_tool`, `cooldown`, `busy`, `no_space`,
  `insufficient_items`, `locked`, `invalid_support`, etc.). Another action or
  bot gun/bow shot cannot start while one is active. Walking pauses during a
  deliberate action. Bots still have no planner: a script chooses the action.
- **Gather / equip / craft.** `equip {tool}` takes 200 ms and requires that
  physical item in the bot's pack. `gather {kind:'tree'|'log',index,point,
  normal?}` needs the held axe within 4 m/60° and gives +50 wood per real tree
  hit or +1 per log hit. `gather {kind:'resource',id,nodeType,point}` needs the
  held pickaxe and gives the same per-hit cumulative-floor yields as a human
  (stone 1000, metal 600 ore +2 rare ore, sulfur 300, high-quality 400+20 over
  14 hits). It emits the existing `player:state.swing`, `tree:hit`, `log:hit`
  and `resource:hit` messages, so observers see swings, chopped-trunk decals,
  sparks and node health changes. Swings use the shared axe/pickaxe
  wind-up/impact/recovery and 1 s/1.5 s cooldowns.
  `craft {recipe}` takes the shared per-recipe `timeMs` (5000 ms now), consumes
  the exact ingredients at start, reserves stack/slot capacity, grants the real
  output on completion, and refunds every ingredient if cancelled before then.
- **Physical inventory and storage.** A bot's 30-slot `rec.inventory` is the
  same array previously called `loadout.items`; it is not an abstract stock.
  `deposit {uid,itemId,count?,slot?}` and `withdraw {uid,itemId,count?,slot?}`
  move actual stacks between that pack and a real chest/small-chest
  `state.items` grid, including partial splits, with range/facing checks and
  ordinary `chest:set` replication. `pickup {uid}` takes a whole real ground
  drop into the pack and broadcasts `drop:remove`. No item duplication or
  partial-loss path is used when a requested transfer does not fit.
- **Real structures and furniture.** `build {piece:'foundation_sq'|
  'foundation_tri',x,z,yaw}` requires the physical `build_plan` and creates a
  normal `build:add` descriptor (stable `uid/nid`, polygons, top/bottom) after
  650 ms. `build {piece:'wall'|'wall_window'|'wall_doorway',hostUid,edge}`
  snaps to an owned foundation edge after 600 ms with remappable `fid/e` and
  the full wall descriptor. `place {type:'chest'|'small_chest'|'furnace',
  hostUid,x,z,yaw}` spends one real inventory item, validates its host slab,
  footprint containment, free-placement clearance and range/facing, and adds
  the normal `deploy:add` record after 450 ms. `place {type:'door',hostUid}`
  consumes a door and mounts it on an owned `wall_doorway`; existing browsers
  build the authored foundation/wall/door/chest/furnace models, colliders,
  floor regions and furnace simulation UI path exactly as for remote humans.
  Foundation elevation is the bot's authoritative foot height in this flat/
  gentle-slope phase; floors, stairs, L/U stairs and arbitrary construction
  geometry validation are not part of this layer yet (navigation comes in
  Phase 3).
- **Doors, locks and authorization.** `lock_door {uid,code,side?}` consumes a
  physical `code_lock` and creates the real locked four-digit lock authorized
  to that bot; `authorize_door {uid,code}` follows the normal correct-code
  grant or wrong-code 10-damage zap; `unlock_door {uid}` clears code and
  authorizations; `open_door {uid,open?}` toggles only a lock-authorized bot
  (refuses `locked`) and broadcasts ordinary `lock:set`/`door:set` events.
  Observers get the real mounted keypad/lock model and door-leaf animation.
- **Furnaces.** `load_furnace {uid,itemId,count?,slot?}` moves real wood fuel
  or smeltable ore from the bot pack into the real `state.fuel`/`state.ore`
  slots; `operate_furnace {uid,on}` turns it on/off through the existing
  normalized state; `unload_furnace {uid,itemId?,count?}` moves physical
  outputs back into the pack. Every edit is a timed action and uses the normal
  `furnace:set` replication. The room's existing deterministic tick then burns
  fuel and produces charcoal/metal exactly as for humans.
- **Firearms and remaining limits.** `equip {tool:'rifle'|'uzi'|'bow'}`
  updates the held tool/loadout that Phase 1's shared `botFireGun`/
  `botFireArrow` use; gun cadence/sequence/ray/zone/damage remain authoritative
  and a gun/bow shot is refused while another action is busy. Bot magazine and
  physical arrow-ammunition consumption, use of a breach charge, and
  depositing into backpacks/furnaces from the pack are not implemented: Dust
  has no breach/explosive item yet, and those combat/economy layers arrive with
  later phases. Existing human gameplay ops are unchanged; the Phase 2
  state machines are the authoritative path used by bots and server harnesses.
- **Durability/debug.** The mutated physical bot inventory and monotonic
  numeric build/deploy ids persist in `room.agents` (export/restore round-trip);
  in-flight actions, cooldowns and logs are transient. `room.agents.events`
  records `action:start` and `action:done|failed|cancelled` entries. The demo
  `--demo-bots` launcher still intentionally only walks its two preview bots;
  it does not turn on autonomous planning.

### Phase 3 — server-side navigation (small arena/prefab slice)

`server/agents/navigation.js` adds the handoff's deliberately small Phase 3
slice: an authoritative walkability model, polygon A* with
funnel/string-pulling, capability/gate links and live path following. It is
**not** a whole-island or arbitrary multi-storey navmesh generator.
`shared/terrain-height.js` now holds the exact deterministic island noises and
height field previously embedded in client stage 01; the browser stage reads
the same `DustTerrain` values, and `DustTerrain.sampleTerrain(x,z)` matches the
client's 320×320 Float32 triangle interpolation (verified to 0 difference in
the real-browser probe).

```js
const nav = room.enableNavigation({
  bounds: { minX: 190, maxX: 216, minZ: 106, maxZ: 128 }, // a small arena
  cell: 1,                                              // internal polygon lattice
  heightAt: require('./shared/terrain-height').sampleTerrain,
  obstacles: [{ id: 'tree-1', x: 197.3, z: 123.9, radius: 1.58 }], // rock/tree circles
  maxSlope: 1.0, maxSlideSlope: 2.2, agentRadius: 0.36,
  gates: [{ id: 'hut-door', open: false, locked: true, authorized: ['bot-alice'] }],
  barriers: [/* segments; a segment with gateId is that doorway */],
});
const plan = room.botNavigateTo('bot-alice', { x: 194.8, z: 125.5 }, { speed: 2.6 });
// {ok:true,status:'following',waypoints:[...],polygonIds:[...],corners,cost}
// or {ok:false,reason:'goal_blocked'|'door_blocked'|'unreachable'|...,blockedGates}
room.botNavigation('bot-alice');     // following / arrived / failed / cancelled + path info
room.botStopNavigation('bot-alice'); // stop now and clear moving/speed
```

- **Static bake and convex polygons.** Bounds + cell size + a height function
  produce CCW triangles with plane gradients. Ground steeper than `maxSlope`
  (gradient 1.0 ≈ 45°) is excluded from ordinary walking. A steeper face up to
  `maxSlideSlope` is baked as `grade:'slide'`; its links are directed downhill
  only (higher→lower), so the same cliff cannot be climbed but can be slid down.
  The west gentle ramp and the steep east slide of the synthetic hill are
  covered by the deterministic probe. Static rock/tree obstacle circles remove
  incident triangles with `radius + 0.85*agentRadius` clearance, so funnel
  corners cannot clip them.
- **A*, taut string, steering.** A* runs over directed portal links with
  geometric cost. Mononen's funnel/string-pull collapses dozens of polygon
  transitions to a few corner waypoints. Wall-endpoint corners are rounded
  outward by the agent radius so centre paths keep clearance from jambs and
  corners. `NavigationRuntime.tickBot` follows the corner list on the normal
  20 Hz Room clock at the requested speed, updates y from the shared height
  field, eases heading toward movement direction, broadcasts ordinary walking
  `player:state`, and stops exactly at the destination. `mesh.steerMove` is the
  local collision safety net: it resolves/pushes away from inflated
  rock/tree/body circles and refuses steps into static obstacles, hard walls or
  closed doors. Active Phase 2 timed actions pause movement; the same path
  resumes afterward.
- **Directed gates without geometry rebuilds.** A barrier segment with a
  `gateId` is a doorway portal. `mesh.setDoor(id,{open,locked,authorized})`
  only updates edge permission: `open && (!locked || authorized.has(actorId))`.
  Closed/unauthorized paths fail with `door_blocked` and the gate id; wrong-code
  handling is unchanged from the Phase 2 action. Closing a door while a bot is
  walking through its plan bumps the revision; the next tick replans from the
  actual position and cancels cleanly (`nav:blocked`) if no route remains.
  Gate changes never alter polygon objects, count or generation.
- **Local wall updates.** `mesh.addWall({id,a:[x,z],b:[x,z]})` and
  `mesh.removeWall(id)` recompute only portal status/cost of links whose
  centroid crossing hits the segment (or comes within the wall clearance
  band). Triangle geometry, ids and array objects remain untouched
  (`generation` unchanged); `mesh.lastBarrierUpdate` reports
  `{op,id,linksChanged,revision}`. Tests add a wall while a bot walks a direct
  route → next tick it replans around the endpoint; removing the wall mid-detour
  → next tick the path becomes direct again. Replacing a destination with a new
  `botNavigateTo` also replaces the active plan. Caller-initiated requests and
  derived path/revision state are in memory only, never added to durable bot
  state.
- **Prefab-hut acceptance case.** The deterministic lab encloses a 6 m square
  with hard wall segments and a gated south doorway. Closed/unlocked/locked
  permission cases are tested per actor (authorized Alice enters, locked Bob is
  refused, unlocked Bob enters, closing re-blocks). Removing the west wall
  while the door stays locked opens a new route through the gap; adding it back
  blocks that route again. Alice's followed path rounds both wall corners with
  >0.4 m clearance from center to hard walls and crosses the doorway within its
  actual opening. A real-browser probe separately plans on Dust's actual
  sloping spawn terrain around two real deterministic tree colliders and
  observes the replicated bot walking the detour (elevation follows the island
  height field, body clearance never penetrates a tree, zero page errors).
- **Scope/next integration.** This is the handoff's “small flat test arena and
  one-storey prefab hut” first slice. Navigation is opt-in per room via
  `room.enableNavigation(options)`; ordinary `node server.js`/`--demo-bots`
  startup is unchanged and no autonomous job planner uses paths yet. The
  prefab walls/gates are authored navigation geometry. Automatic ingestion of
  every live `world.builds`/deployable into raised floor overlays, stairs,
  multi-level spaces, arbitrary holes/rubble and whole-island bake/LOD remain
  future integration work. Phase 4 world-view/perception and Phase 5 jobs can
  now consume `botNavigateTo` instead of a test harness relocating bots.

### Phase 4 — world view, perception and worker action runner

`server/agents/world-view.js` and `server/agents/worker.js` add the handoff's
Phase 4 slice. `AgentRuntime` attaches a read-only `WorldView` at
`room.worldView` and an interruptible `WorkerRunner` at `room.agents.worker`.
The runner is now directly usable in-game: `/work [name]` beside a real ore
node provisions a small sandbox work camp and starts a visible Miner loop, and
every worker publishes live progress to the client's **BOT WORK** HUD. A worker
is still a script runner: it executes explicit steps; it is not the Phase 5
job board or an autonomous base planner.

```js
// Static ore/tree locations are registered by the server adapter that owns
// them. Dynamic condition/contents always come from room.world.
const view = room.enableWorldView({
  heightAt: require('./shared/terrain-height').sampleTerrain, // default already
  perceptionRange: 32, memoryMs: 30000,
  resources: [{ id: 'sulfur-50', type: 'sulfur', x: 150.88, z: 34.31, radius: 0.645 }],
  trees: [{ index: 16035, x: 139.26, z: 30.91, radius: 1.76, species: 3 }],
  // occluders: [{ id:'screen', a:[x,z], b:[x,z], minY:0, maxY:3 }],
});
const seen = view.snapshot('bot-miner', { radius: 25 });
const ore = seen.resources.find((n) => n.id === 'sulfur-50');
// {health:14,hitsTaken:0,alive:true,remainingRewards:{sulfur_ore:300},
//  x,y,z,distance,observedAt:...,ageMs:0,visible:true,stale:false,freshness:'live'}
const start = room.botRunScript('bot-miner', {
  name: 'Sulfur field loop', speed: 2.4,
  steps: [
    { type: 'equip', tool: 'pickaxe' },
    { type: 'gather', resourceId: 'sulfur-50', hits: 4 },
    { type: 'goto', point: [155, 0, 37.5] },       // y is ignored; mesh supplies it
    { type: 'deposit', containerUid: 'yard-chest', itemId: 'sulfur_ore' },
  ],
});
room.botTask('bot-miner');                         // detached progress/result snapshot
room.botInterruptTask('bot-miner', 'combat_priority'); // stops real action/path
room.botResumeTask('bot-miner');                   // reissues from the current step
room.botCancelTask('bot-miner', 'shift_over');     // terminal
```

- **Read-only facts, fresh vs remembered.** `snapshot(actorId,{radius,
  includeStale,includeDepleted,includeFelled,...})` returns detached
  `resources`, `trees`, `containers`, `stations`, `doors`, `players`,
  `enemies` and `allies` arrays plus counts, numeric `at`, ISO timestamp and
  revision. `nearbyResources`, `nearbyTrees`, `containers`, `stations`,
  `doors`, `nearbyPlayers`, `enemies` are convenient live-only category
  queries. Returned data is a clone: changing it cannot alter inventories,
  station states or the world. View calls never write authoritative state;
  only per-actor perception memory and a revision counter are internal.
- **Catalog vs live state.** The real game scatters ore/tree meshes in the
  browser, so server adapters register the deterministic static identities/
  locations they are responsible for with `resources`/`resourceNodes` or
  `trees` (or `addResource`/`addTree`). Server tests and the browser probe use
  this API; they do not fabricate positions. Health/hits/remaining estimated
  rewards for ore, felled state for trees, every chest slot, furnace fuel/ore/
  output/progress, door open/lock/authorization, and player pose/health/tool
  are read live from `room.world` on every refresh. A missing static catalog
  entry simply is not discoverable by that view. The view does not yet
  generate the entire procedural ore/tree catalog itself.
- **Visibility and timestamps.** `observe`/`canSee`/`lineOfSight` combine the
  query range, vertical eye height, actual shared terrain height sampling, and
  opaque real `wall`/`wall_window` pieces plus closed real door leaves.
  Optional server occluder segments can represent additional opaque geometry.
  Fresh entities get `visible:true,stale:false,freshness:'live',observedAt:now`.
  A hidden entity is absent from ordinary snapshots. `snapshot(...,{includeStale:true})`
  returns its last-seen record marked `visible:false,stale:true,
  freshness:'stale'` with the original `observedAt`/`ageMs`, not current hidden
  health, position, contents or permissions. `recall(actorId)` returns
  remembered facts only and always marks them `remembered` without refreshing.
  Memory is per actor and expires after `memoryMs`; seeing the entity again
  replaces it with fresh facts. Lock codes are never exposed by door queries
  (only locked state and whether this actor is authorized).
- **Containers/stations/doors.** Chest results contain cloned occupied
  `{slot,id,count}` entries, used slots, slot capacity and update revision;
  out-of-range/occluded containers are absent. Furnaces are `stations` with
  cloned full state. Doors expose open/locked/per-requester authorized/access.
  Ore queries default to live nodes and include actual remaining health,
  hitsTaken, alive/depleted and estimated remaining rewards; `includeDepleted`
  also shows exhausted nodes. Tree queries expose health/state and optionally
  fallen trees. Players include id/name/isBot/team/relation/pose/health/alive/
  tool only while visible; the relation is ally/enemy for two explicit
  non-neutral teams, neutral otherwise, self when requested.
- **Worker runner / Phase 2+3 integration.** A run is an ordered bounded list
  (max 64 steps), with optional `{name,speed,repeats}`. Supported steps:
  - `equip {tool}`: real timed Phase 2 equip action.
  - `gather {resourceId,hits}`: requires a held physical pickaxe, auto-selects
    a reachable standing point around the ore using real polygon paths, aims
    at the node, and issues real gather actions until the requested hits or
    natural depletion. A node vanishing at any time returns `target_gone`
    promptly; naturally using its last health succeeds with `depleted:true`.
    Returns `{resourceId,hits,gained,depleted,nodeType}` from real action
    results. Wrong/missing tool, no space, unknown resource etc. are explicit
    terminal failures. Trees/logs through the runner are not implemented yet;
    only ore resource nodes use this specialized gather step.
  - `goto {x,z}|{point:[x,y,z]}`: real Phase 3 route at the run speed.
  - `deposit {containerUid,itemId,count?}`: auto-approaches a real chest,
    aims, and deposits all carried `itemId` (or the requested count) through
    the real transfer action. Returns the actual deposit result; `container_full`
    is explicit.
  - `openDoor {doorUid}`: approaches a real Phase 2 door and runs its real
    `open_door` lock/authorization check. Success updates linked nav gates;
    unauthorized/locked failure is reported as `door_locked`.
  - `action {action,params}`: escape hatch for another Phase 2 primitive; the
    caller chooses its params (no implicit approach/tool selection).
  Movement/actions are performed only by existing runtimes. The runner does
  not teleport, add items, or mutate node/chest state directly. Auto-approach
  checks real start positions/reach and real `mesh.findPath` candidates around
  the target; it uses no hidden path shortcut. Already-in-reach targets work
  without a navigation mesh, but walking requires Phase 3 enabled.
- **Results, interruption and cancellation.** `botRunScript` returns
  `{ok,runId,name,status:'running',steps,repeats}` or a clear rejection
  (`unknown_bot`, `dead`, `busy`, `bad_steps`, `bad_step`, ...). `botTask(id)`
  gives a cloned run: status `running|interrupted|done|failed|cancelled`,
  current step index/cycle, reason, result, per-step status/attempt timings/
  reason/actual result and interruption count. `botInterruptTask(id,reason)`
  cancels the worker-owned real action/path, clears moving/speed and leaves
  the run resumable; `botResumeTask(id)` reissues navigation from the actual
  stopped position and continues the current logical step. A canceled
  wind-up did not land; a gather impact already committed during the recovery
  window is counted once on resume, so interruption does not duplicate or
  lose physical items. `botCancelTask` is terminal; removal or death cancels/
  fails the run. Active action wind-ups, paths and worker progress are derived/
  transient and are not exported as durable bot or room state. Normal
  `worker:*`, `action:*`, `nav:*` debug events are recorded.
- **Real doors and navigation links.** Phase 3 gates may now carry
  `doorUid:'real-door-uid'` in `enableNavigation({gates})`. Before bot thinking
  each Room tick, `syncDoorGates` copies the real door's open/locked/
  authorized state into that gate. This is edge-only (same polygons); actual
  human/Phase 2 opens, closes or authorization changes become path revisions.
  Ordinary synthetic gates without `doorUid` keep their independent behavior.
  A closed door fails a plain `goto` with `door_blocked` on the first
  decision. An `openDoor` step can recover an authorized closed leaf, after
  which `goto` walks through the now-open doorway. An enemy-locked door fails
  promptly with `door_locked` and the bot stays outside. Link sync and the
  runner do not automatically pick locks, guess codes or open arbitrary doors.
- **Acceptance evidence.** `dbg/worker_unit.js` **31/31** deterministic checks
  cover the complete gather→return→deposit loop with exact physical
  conservation, validation, wrong tool/no nav/missing resource, node vanishing
  during approach and after one hit, natural depletion, interrupt during
  navigation and during action wind-up, resume without loss/duplication,
  terminal cancel/removal/death, bounded repeats, synced closed/authorized/
  enemy door cases. `dbg/worker_browser.js` **12/12** uses one real Edge
  observer and the actual deterministic sulfur-50 node on real terrain:
  page-derived ore/tree catalogs, real mesh carving, live snapshots, real-time
  Miner equips pickaxe → four swings (ore rises21/42/64/85, node14→10 health)
  → navigates back → deposits exactly85 sulfur ore in a rendered 48-slot
  chest. The server trajectory tracks real terrain height exactly at every
  sample; the observer sees the walking/swinging replicated bot and final
  node/chest/server/browser facts all agree. `SHOT=1` writes inspected
  `dbg/agents_phase4_worker_gather.png` (Miner with pickaxe beside the actual
  yellow sulfur node) and `dbg/agents_phase4_worker_deposit.png` (Miner at the
  rendered chest on its foundation in the same forest). The probe authors a
  physical foundation+chest fixture through normal `build:add`/`deploy:add`
  records because this slice tests the worker, not placement again.
- **In-game work camp + progress HUD.** `/work [name]` in chat (stage17
  attaches its strict look-ray ground target and bounded actual nearby
  resource/tree metadata) is handled by `server/commands.js` `workerCommand`.
  It registers the real client-rendered ore/tree catalog in WorldView, enables
  one local real-terrain navigation arena (cell1, min/max bounds around target
  and nearest ore with10 m pad, real tree/node obstacles), selects the nearest
  live unassigned ore within18 m, and provisions a sampled foundation+real
 48-slot chest yard behind the spawner via ordinary `build:add`/`deploy:add`
  fixture records. It spawns an ordinary blue Miner with axe+pickaxe and runs
  the explicit loop equip→five pickaxe hits→goto spawn→deposit primary reward
  in that yard chest. This is a sandbox demo provision: it creates the yard
  rather than requiring crafted chest/foundation, and accepts bounded scenery
  observations from the calling local client because there is no automatic
  global server catalog yet. Only one camp/arena per room; same camp reusable
  sequentially at another unoccupied open patch; assigned nodes reject concurrent second workers. No ore near
  the target gives private guidance. `/spawnbot` remains the general standing
  actor command.
- **Published progress.** `WorkerRunner` broadcasts bounded transient
  `worker:task` projections (`_summary`) at start/step changes/action results/
  interrupt/resume/final, plus throttled (~180 ms authoritative action clock)
  movement updates. Fields include bot/run/name/status/reason, step index/count/
  type/label/tool/resource/item, gather `current/total/unit='hits'` and gained
  totals, walking remaining/initial distance, deposit count queued, cycle/
  repeat/interruption counts and final physical deposit result. No inventory
  array, path, socket or secrets are sent. Welcome includes `tasks` for live
  runs; client `MP.botTasks` stores them, `worker:task` updates them, leave
  clears them. Stage17 renders `#worker-hud` below the roster as click-through
  blue cards with textContent-only values and clamped width bars. WORKING,
  PAUSED/INTERRUPTED amber, DONE green, STALLED/FAILED red, CANCELLED; activity
  shows Equipping, Walking distance, Mining id with `n / 5 hits` and gained
  reward, Depositing item, then completed deposited count. Completed cards
  remain as last status until the bot is removed/replaced. The HUD is driven by
  real runner messages for any server API script, not hard-coded to `/work`.
  `dbg/work_command_unit.js` **11/11** covers actual sulfur/tree command camp,
  rendered fixture messages, real five-hit107 ore loop and progress messages;
  `SHOT=1 node dbg/work_chat_browser.js` **7/7** real Edge types `/work Rigin`,
  observes live HUD transitions/pickaxe swings/bar growth and green DONE,
  producing inspected `dbg/agents_worker_hud_gathering.png` and
  `dbg/agents_worker_hud_complete.png`.
- **Limits/next.** This is one scripted worker loop over one registered small
  arena/resource catalog per room, not Phase 5. `/work` is a sandbox demo
  provision rather than a survival construction flow or general command to
  choose arbitrary recipes. No job records/priorities/reservations/
  BaseManager, no automatic multi-resource chooser or self-directed retries,
  no tree/log gathering through the runner, no full procedural server catalog
  generation, no general visibility for foliage/transparent windows, and no
  player-coordination/combat interrupts beyond caller-initiated pause/resume.
  Phase 5 can build job/expiry/BaseManager layers on these observations and
  action results; Phase 6 will supply tactical interrupt reasons.

### Phase 5 — first job-board / BaseManager production slice

This is the first working Phase 5 slice, **not the complete Phase 5 done
criterion**. `server/agents/jobs.js` now provides a derived job ledger and
`server/agents/base-manager.js` provides a physical supply-contract manager on
top of Phase 4 workers. It runs without new client protocol; assigned workers
display their normal BOT WORK progress cards.

```js
const manager = room.createBaseManager({
  id: 'stone-yard', name: 'Stone yard stock',
  workers: ['bot-a', 'bot-b'],
  priority: 20, batchHits: 4, speed: 2.5,
  returnStands: { 'bot-a': { x: 4.5, z: 1.5 }, 'bot-b': { x: 4.5, z: -1.5 } },
  targets: [{ containerUid: 'yard-chest', items: { stone: 570 } }],
  sources: [{ resourceId: 'stone-101', itemId: 'stone' },
            { resourceId: 'stone-102', itemId: 'stone' }],
});
room.getBaseManager('stone-yard'); // live plan/stock/jobs/stats snapshot
room.stopBaseManager('stone-yard', 'done');
```

- **Job ledger.** `room.agents.jobs` (`JobBoard`) records id/type/label/params/
  priority/dependencies/plan, status (`pending|ready|claimed|running|done|
  failed|cancelled|blocked`), assignee/lease/attempts/runId/timestamps/
  progress/result and reservation ids. Higher numeric priority wins, then
  creation order/id. Dependencies keep jobs pending; completion makes the next
  front ready; failed/cancelled/blocked dependencies block dependents.
  Claims lease a job to one worker; expired leases return it to ready.
- **Reservations.** `reserve({jobId,kind,key,quantity,ttlMs})` gives one job
  exclusive use of a physical resource key; another job cannot reserve it.
  Completion/failure/cancel releases claims. Expiry releases them and marks a
  running job ready with `reservation_expired` for replanning, or blocks a
  pending job. The board is an in-memory derived ledger like paths/nav; physical
  items/containers remain authoritative in `room.world` and are not exported
  as parallel inventory.
- **BaseManager supply contracts.** A `BasePlan` authors real target chests and
  desired stock plus real registered ore sources. Each tick the manager sums
  live chest contents and active expected yields, posts `gather_deliver` jobs
  for deficits, reserves distinct live source nodes, claims ready work for
  idle planned workers and starts their existing WorkerRunner script: equip
  pickaxe → gather computed physical hit batch → optional goto per-worker
  return stand → deposit primary item into the target chest. It renews leases
  and mirrors task progress on the job. Physical WorkerRunner results (never
  direct item writes) complete or fail jobs. Failures count per source/item;
  after configured attempts a dead/failed source is not retried until manager
  restarts.
- **Storage/recovery behavior proven now.** With two bots and two real stone
  nodes, both jobs run concurrently and deposit into one real 48-slot chest.
  Each 4-hit batch yields285 stone; two workers produce exactly570. Both nodes
  lose four health/hits, both bots return tools-only, reservations are empty,
  manager becomes complete. Removing100 finished stone from the chest causes
  complete→replan; it posts and executes real replacement work, physically
  replenishing stock at/above570. No abstract base inventory is used.
  `returnStands` should be distinct per worker so they do not occupy the same
  approach point around one chest; without them single-worker jobs work and
  concurrent depositors can contend under Phase 3 occupancy steering.
- **Verification.** `node dbg/jobs_unit.js` **14/14** covers job record shape,
  priority/dependencies, exclusive claims, lease expiry/reclaim, reservation
  exclusivity/release/expiry, failed dependency blocking, two-worker physical
  gathering/depositing/conservation, stock-theft replan, and stop cleanup.
  Existing worker31/work-command11/world-view22/chat17/navigation33/actions60/
  agents28 deterministic suites green. `dbg/agents_unit.js` was updated for
  the newer primary rule that lethally hit bots are auto-removed: gun/bow
  refusal reason is now `unknown_bot` instead of stale `dead`.
- **Still missing for full Phase 5.** Dependency records/expiry mechanics are
  implemented but production dependency expansion is not yet wired: the
  manager does not yet recursively expand complete CRAFT_RECIPES from desired
  final stock, generate craft jobs and ingredient subjobs, withdraw owned
  materials to a crafter, build/place furnace and chests from a starter
  blueprint, load/operate/unload real furnaces, reserve furnace inputs/outputs
  or chest item/slot capacity, choose destinations among multiple real
  containers/packs/ground piles by rules, or execute two-worker end-to-end
  gunpowder→C4/rifle ammunition raid-package production. There is no UI job
  board beyond each worker’s existing activity HUD and server snapshot APIs.
  The current manager is a sound ledger/reservations/two-worker supply slice,
  not the full autonomous BaseManager/raid acceptance.

### Phase 5 prerequisite progress — pure recipe/furnace production planner

Further prerequisite work on `feature/phase5-phase6-completion` adds real
WorkerRunner `withdraw`, `loadFurnace`, `operateFurnace`, and `unloadFurnace`
steps. Withdraw walks/aims at a real chest and uses the authoritative withdrawal
action; furnace steps approach a real furnace and use its real load/operate/
unload actions. Verified: chest30 wood → timed craft consumes20 → deposits one
building plan back (final chest20wood+plan, worker10wood); load50wood+10ore,
switch furnace on, real burn produces10metal+charcoal, physically unload10metal.
This is still primitives, not yet the coordinated reserved full production DAG.

`server/agents/production.js` now provides `ProductionPlanner`, a pure
deterministic backward expansion over the real shared `CRAFT_RECIPES`,
`FURNACE_RECIPES`, yields and furnace burn constants. `new ProductionPlanner({stock}).plan({item:qty})`
consumes existing finished stock first, scales hand-craft batches/yields,
recurses ingredients, models furnace ore counts, exact burn-seconds,
fractional fuel wood and whole charcoal coproduct, credits charcoal toward
other needs, expands remaining charcoal as additional wood burn, and returns
bottom-up dependency-ordered operations plus raw-item demands and estimated
ore/axe hits. Missing routes (for example cloth without a gathering route in
this planner) are explicit gaps rather than fabricated operations.

Examples from actual current recipes: one C4 expands to 2000 gunpowder crafts
→40000 sulfur ore plus furnace fuel/coproduct wood; `uzi:1` +
`9mm_bullets:4` expands to real metal/high-quality-metal/sulfur smelts and
crafts with all prerequisites represented. `node dbg/production_unit.js`
**8/8** verifies stock offsets, batch scaling, recursive ordering, C4 scale,
fuel/charcoal accounting and explicit unsupported gaps.

**The planner itself is pure planning.** Its hand-craft operations are now
executed by the `BaseManager` craft-bill slice below when the ingredients are
already physically stocked in the target chest. It still does not generate
dependency subjobs or execute smelt/furnace chains, reserve slots for
arbitrary items, or run two-worker end-to-end raid production.

### Phase 5 progress — recipe-driven BaseManager craft bills

`BaseManager` now accepts an authored `bills` array next to `targets`/`sources`.
Each bill names a real `CRAFT_RECIPES` recipe (recipe id, or `itemId`/`item`
output), how many output items should be present in a real chest (`count`), and
that chest's uid (`containerUid`; defaults to the first target chest):

```js
const manager = room.createBaseManager({
  id: 'plan-yard', name: 'Yard plans', workers: ['bot-a'], speed: 4,
  bills: [{ id: 'make-plan', recipeId: 'build_plan', count: 1, containerUid: 'yard-chest' }],
});
```

For every open bill the manager runs the pure `ProductionPlanner` against the
chest's live contents. An all-craft plan whose ingredients are already
physically present becomes one real `craft_bill` job: the planned worker walks
to the chest, withdraws every ingredient (`withdraw`), performs the real timed
`craft` action once per recipe batch, and deposits the output back into that
chest (`deposit`). The job carries the expanded operations (`ops`, `batches`,
`cost`), is reserved on that chest with a `craft_container` reservation so a
second bill cannot spend the same ingredients concurrently, and completes only
after the physical `WorkerRunner` deposit. No item is written directly by the
manager, and bill/job/reservation records stay derived and are not exported.
`room.getBaseManager(id).bills` reports per-bill `status` (values `open`,
`queued`, `blocked`, `complete`, `failed`), `gap`, `gapDetail`, `jobId`,
`attempts` and `completedAt`.

Honest gaps: missing ingredients are reported as `raw_materials_needed`;
a recipe with no production route reports `no_production_route`; a plan
needing more ingredients/batches than the WorkerRunner step limit reports
`bill_too_large`; a smelt-dependent bill without a real furnace reports
`unknown_furnace` (the smelt-bill slice below executes those when a real
furnace is provided). If a human steals a reserved ingredient mid-job, the
real withdraw fails, the job is recorded failed and the bill reopens and
reports the real gap; restoring the ingredients lets a new live-stock plan
retry and finish (bounded by `maxAttempts`). A bill completes once its wanted
output count is physically in the chest, so pre-existing output stock counts.
`node dbg/craft_bill_unit.js` **10/10** covers a one-craft bill (20 wood → 1
plan, conservation, tools-only worker), two-batch scaling (40 wood → 2 plans,
two 5 s craft actions), missing material gap → restock → completion, missing
furnace gap → real sulfur/charcoal intermediates → gunpowder craft, stolen
ingredient failure → restore → retry, and two bills sharing one chest running
serialized. `node dbg/jobs_unit.js` **14/14** remains green.

### Phase 5 progress — BaseManager smelt bills and the raw→gunpowder chain

Smelt bills extend the same `bills` contract. A bill may name a
`FURNACE_RECIPES` output (`itemId: 'metal' | 'sulfur' | 'high_quality_metal'`)
or a craft bill whose ingredients need smelting (for example `gunpowder`).
The plan needs a real existing furnace: set `furnaceUid` on the `BasePlan` or
on the bill. `WorkerRunner` gained a real `waitFurnace` step (validated uid,
optional item id/count, bounded `timeoutMs`): the worker stands at the furnace
and waits until the Room's own furnace simulation reports it off and the
wanted output is physically in the output slots — it never advances or writes
furnace state itself.

A smelt op becomes a real script: withdraw ore + fuel wood from the chest →
load wood fuel → load ore → operate on → `waitFurnace` → unload the real
output plus charcoal coproduct → deposit both. When a following craft needs
more charcoal than the smelt coproduct plus chest stock, the manager adds an
explicit `burn` op (the same furnace, wood only) to make the deficit before
that craft. Ops still run bottom-up in one `craft_bill` job under the same
`craft_container` reservation. A bill whose plan contains a `smelt` or `burn`
op also takes an exclusive **`furnace_use` reservation** on its `furnaceUid`
for the job's duration. Another smelt/burn bill (even on a different chest)
sees the furnace busy and reports gap `furnace_busy` until it is released;
craft-only bills are not blocked by a busy furnace. The reservation is renewed
with the job lease and released on completion/failure/cancel.

Verified in `node dbg/smelt_bill_unit.js` **10/10**:

- Direct `metal:10` bill from chest metal_ore20 + wood300: one smelt op
  (metal_ore10, 30 s, fuel wood17). The real furnace ends off/empty with
  produced metal10 + charcoal13; chest ends metal10, charcoal13, metal_ore10,
  wood283; worker tools-only.
- Full intermediate chain: chest sulfur_ore40 + wood300 with `gunpowder:1`
  expands to `smelt:sulfur` (sulfur_ore20, fuel17, 30 s) →
  `burn:charcoal` (extra charcoal17 from wood22) → `craft:gunpowder`
  (sulfur20 + charcoal30). The real worker runs 19 steps through two furnace
  burns and a timed craft; the chest ends gunpowder1, sulfur_ore20, wood261,
  charcoal1 and the furnace recorded sulfur20 + charcoal31 (the planner
  credited 30; real fractional charcoal progress carries one whole extra unit).
- `unknown_furnace` when no real furnace; `raw_materials_needed` with
  `gapDetail.wood` when fuel wood is short. Removing the furnace mid-job makes
  the real worker fail `unknown_furnace`, the bill reopens/blocks, and putting
  the furnace back retries from live chest stock and completes — withdrawn ore
  and wood physically stay in the worker inventory (no duplication/teleport).
- `craft_bill_unit.js` **10/10** remains green (its no-furnace gunpowder case
  now reports `unknown_furnace`; with real intermediates it still crafts
  without a smelt op).

### Phase 5 progress — raw-input gather subjobs and dependency chains

When a bill's `ProductionPlanner` expansion reports missing raw inputs
(`rawNeeds`) and the plan has configured `sources` for them, BaseManager now
covers those needs itself: each missing raw item becomes real
`gather_deliver` subjob(s) into that bill's own chest (same authoritative
gather/deposit worker script and real source-node reservations). The bill job
is then created against the projected incoming stock with JobBoard `deps`
equal to those gather job ids: it stays `pending` and cannot be claimed until
every gather subjob is `done` and the materials are physically in the chest.
Raw items with no configured source stay `raw_materials_needed` (no fake job).
Fuel wood is not a source-backed raw item here, so it must still be stocked.

`node dbg/bill_gather_unit.js` **6/6** covers the complete chain from a real
sulfur source node to gunpowder in one manager:

- a raw-need `gunpowder:1` bill (chest wood300, one sulfur node) posts a
  `gather_deliver` subjob (sulfur_ore, hits4, expected85) and a dependent
  `craft_bill` job (`deps:[gather]`, ops smelt:sulfur → burn:charcoal →
  craft:gunpowder) that is still `pending` while the gather job runs;
- the gather subjob mines 4 real node hits and deposits 85 sulfur_ore, and
  only then does the dependent job run its 19-step smelt/burn/craft script:
  sulfur node hitsTaken 4; chest ends gunpowder1, charcoal1, sulfur_ore65,
  wood261; furnace produced sulfur20 + charcoal31; worker ends with only its
  tools; both jobs done, stats jobsCreated2/jobsCompleted2, reservations empty;
- no configured source for the raw need → `raw_materials_needed` gap
  (gapDetail sulfur_ore20), no job, nothing consumed;
- the gather subjob failing (`target_gone` when the node vanishes) makes the
  dependent bill job `blocked` with `dependency_failed` and the bill reports
  `raw_materials_needed`; restoring the source posts fresh gather+craft jobs
  and completes the full chain physically (attempts2, one failed job recorded).

`node dbg/furnace_reservation_unit.js` **3/3** verifies furnace contention: two
metal:10 smelt bills on different chests (ya, yb) plus a build_plan craft bill
on a third chest (yc) sharing the plan furnace `kiln` and two workers. First
tick: metal-a holds `furnace_use kiln` + `craft_container ya` and runs; metal-b
is blocked `furnace_busy` with no job; the craft-only make-plan bill is not
blocked and runs concurrently on the second worker (two craft_container
reservations, one furnace_use). After a real-clock drive all three jobs/bills
complete, metal-b's job only starts after metal-a's job ended, the furnace
reservation is released and the one real furnace produced metal20 charcoal27
(second burn carries fractional progress → charcoal14 in yb) with both worker
inventories tools-only and chests ya=metal10+charcoal13+wood283,
yb=metal10+charcoal14+wood283, yc=build_plan1.

### Phase 5 progress — BaseManager build/place orders (blueprint → real foundation + furnace/chest)

`BasePlan.builds` is an authored fixed-blueprint list. Each order names a
foundation pad (`foundation: { type: 'foundation_sq'|'foundation_tri', x, z, yaw }`)
and zero or more deployables on it (`deploy: [{ type: 'furnace'|'chest'|'small_chest', x, z, yaw }]`),
plus an optional `containerUid` supply chest. The manager turns each order
into one `build_order` job. The worker withdraws any missing `build_plan` or
deployable items from the supply chest, runs the real WorkerRunner **`build`**
step (walk/aim → authoritative `build` action) and then the new **`place`**
step (`place` action; `hostStep` refers to the foundation uid returned by the
earlier build step). `place` supports furnace/chest/small_chest on owned
foundation/floor slabs; a wall build with `hostStep`/`hostUid` and `edge` is
supported by the runner too. Results carry real uids/top/base/state records.
The build_plan is reusable; only the placed deployable item is consumed. An
order fails `missing_build_plan`/`item_not_in_inventory` through the real
worker path when no blueprint/items exist and no supply chest is configured
(bounded by maxAttempts); a failed order reopens with its gap.

`node dbg/build_order_unit.js` **4/4**:

- A build order with supply chest {build_plan1, furnace1} and foundation pad
  (-2,2) + furnace at (-2,2) runs one `build_order` job with steps
  `withdraw(build_plan) → build(foundation_sq) → withdraw(furnace) → place(furnace)`;
  the place step's host uid equals the build step's result uid.
- The world really contains a builder-owned `foundation_sq` at (-2,2), top 0.3,
  and a real builder-owned furnace deployable on that top (base 0.3,
  normalized off state); both script results match their world uids;
  `buildsCompleted` 1, order complete with `resultUid` = furnace uid.
- Supply chest emptied; builder inventory = axe + reusable build_plan;
  jobsCreated1/jobsCompleted1/jobsFailed0; no reservations.
- No blueprint + no supply: two real job failures `missing_build_plan`
  (maxAttempts 2) leave order `failed` with that gap and no structures/items.

### Phase 5 progress — wood sourcing via tree sources and WorkerRunner chopTree

`plan.sources` (or `plan.treeSources`) may now name real trees: entries with
`treeIndex` (or `treeId: 'tree-7'`) and item `wood` are resolved through
WorldView `treeState`. Missing raw wood is therefore covered by the same
gather subjobs as ore: `gather_deliver` job params carry `treeIndex` /
`nodeType: 'tree'` / hits / expectedQuantity (= hits × TREE_WOOD_PER_HIT = 50),
hold a `tree` reservation with key `tree:<index>`, and the worker runs the new
WorkerRunner **`chopTree`** step: equip axe → approach/aim → the authoritative
gather action kind tree per swing → stop when the requested hits are done or
the tree falls → deposit wood into the bill chest. Tree targets work in both
target stock deficits and bill raw-need coverage (the bill job depends on the
gather job, same as ore). Failure keys use `tree:<index>|wood`. `chopTree`
normalizes treeIndex ≥ 0 / hits ≥ 1 (`bad_chop_tree` / `bad_chop_hits`).

`node dbg/wood_source_unit.js` **4/4**:

- W0: chopTree validation accepts a numeric treeIndex/hits and rejects bad values.
- W1: a build_plan bill (needs 20 raw wood) with an empty chest and one tree
  source posts a gather_deliver subjob wood / treeIndex 7 / hits 4 / expected
  200 with a `tree:7` reservation, and a pending dependent craft_bill job.
- W2: real chopping: 4 swings drop the tree health 20→16, the worker deposits
  200 wood; the dependent bill withdraws 20 wood, runs the 5 s build_plan
  craft and deposits the plan → chest build_plan1 + wood180, worker
  tools-only, both jobs complete, reservations empty.
- W3: chopTree with hits 25 on a 20-health tree stops when it falls: task
  done, result fell true / hits 20 / gained wood 1000, tree state falling
  health 0, worker holds exactly 1000 wood.

### Phase 5 acceptance slice — two-worker end-to-end raid package (raw nodes → rifle bullets)

`node dbg/raid_package_unit.js` **5/5** is the end-to-end acceptance probe: two
workers with starter tools (axe + pickaxe, no stock) use real raw nodes — a
sulfur ore node, a metal ore node and a tree — plus a single real furnace
(`kiln`) and an empty depot chest, to produce a finished strike package
(`rifle_bullets` ×3) through the real BaseManager job graph.

- R1 recipe expansion/dependencies: the `rifle_ammo:3` bill expands into 3 raw
  gather subjobs (sulfur_ore expected 171, wood from tree index7 expected 400,
  metal_ore expected 342) and one pending `craft_bill` with `deps` on all
  three. Two workers run two gathers concurrently; the third gather waits
  ready. Expanded ops are ordered `smelt:sulfur, smelt:metal, burn:charcoal,
  craft:gunpowder, craft:rifle_bullets`.
- R2 one clean pass: 4 jobs total, all done, jobsCreated4/jobsCompleted4/
  jobsFailed0, bill attempts1, billsCompleted1, manager complete, reservations
  empty; total simulated ~409 s with no deadlock; the bill's 36-step script ran
  after all three gathers ended.
- R3 long pending dependency: with plan `ttlMs: 8000` the bill job waited
  ~25.7 s (> TTL) on its gathers without any reservation expiring; it was
  claimed only after all gathers ended and no job was blocked
  `reservation_expired`.
- R4 physical result: depot starts empty and ends `rifle_bullets:3,
  charcoal:2, sulfur_ore:71, metal_ore:332, wood:210`; the single furnace
  produced sulfur100 + metal10 + charcoal152 and ends off with empty fuel/ore/
  output; the 36-step script executed 2 smelts, 3 waitFurnace waits, 5 fuel/ore
  loads and 6 timed craft actions.
- R5 conservation: consumed sulfur_ore100 + metal_ore10 + wood190 exactly
  matches raw node withdrawals (171−71, 342−332, 400−210); charcoal152 = 150
  consumed + 2 left; sulfur100, metal10, gunpowder5 fully consumed into
  rifle_bullets3; players hold only tools + the metal node's co-product
  high_quality_metal_ore1; sulfur/metal node hitsTaken8, tree health12.

Three defects found by that integration run and fixed in this slice:

- **Pending-dependency TTL expiry.** `JobBoard.renew` only accepted
  claimed/running jobs, so a bill job waiting on gather dependencies never
  renewed its reservations and churned `blocked reservation_expired` jobs.
  `renew` now refreshes reservations for any non-terminal job and only moves
  `leaseExpiresAt` for claimed/running; BaseManager `_monitor` renews every
  active job, not just running ones.
- **Smelt/craft ordering with charcoal coproduct credit.** ProductionPlanner
  credits the charcoal coproduct of all smelts (including the metal smelt of
  the same bill) toward gunpowder crafts, but its topo order could place
  `craft:gunpowder` before `smelt:metal`, so physically only 138 charcoal
  existed at the craft. BaseManager now orders all smelt ops, then the burn
  op, then craft ops (smelt inputs are raw ores; crafts keep planner order).
- **Two-worker approach deadlock.** steering excludes other bots
  (radius+0.42), and a worker's chest approach point could lie inside the
  other worker's parked exclusion circle, so navigation could never reach the
  final waypoint. WorkerRunner `_approach` now penalises candidate stand
  points occupied by another body and cancels/replans the approach after 40
  ticks without actual movement (`approach_stuck`).

### Phase 5 progress — multi-container sourcing and destination choice for bills

A bill may now list several candidate chests: `containerUids: ['ca','cb']`
(a single `containerUid` still works and is the first candidate when both are
given). Each manager tick, before planning, the bill filters out candidates
another active bill already holds with a `craft_container` reservation, then
ranks the remaining candidates by rule:

1. a chest whose **live stock can execute the plan now** (0 missing) wins;
2. otherwise a chest whose missing raw inputs are all **coverable by the
   plan's configured ore/tree sources** (gather subjobs);
3. otherwise any other blocked plan; authored order breaks ties.

The winning chest becomes the bill's `containerUid` for that attempt (a
`manager:bill_container` record is added when it changes); all gather
subjobs, the craft_bill job, reservations and deposits then target that
chosen chest. If every candidate is held by another active bill, the bill
reports blocked gap `containers_busy` with `gapDetail.containerUids` and no
job is created.

`node dbg/multi_container_unit.js` **6/6**:

- A: chest ca has wood5 (insufficient), cb has wood20 → the bill picks cb
  (executable live stock first), job targets cb; ca untouched, cb ends
  build_plan1.
- B: two empty chests + a tree source → both raw-coverable, authored order
  tie-break keeps ca; tree gather subjob deposits into ca and the pending
  bill job depends on it; ca ends build_plan1+wood180, cb empty, tree health16.
- C: bill-a takes fixed ca; bill-b [ca,cb] skips busy ca and chooses free
  executable cb; bill-c (only ca) is blocked containers_busy with no job and
  no consumption. One worker then completes all three: ca build_plan1, cb
  build_plan1, jobsCompleted2/jobsFailed0/billsCompleted3, reservations empty.

**Cross-container aggregation.** If no single free candidate chest can execute
the bill (`bestRank > 0` with ≥2 free candidates), BaseManager sums the live
stock of all free candidates and plans from that aggregate. On success the
first free candidate becomes the primary/output chest, `bill.aggregate` is
true and the job records `aggregateContainers`. The worker script then
withdraws each needed item from whichever candidate chests hold it (authored
order, tracked against a per-script stock snapshot, split into several
`withdraw` steps as needed) and deposits every output into the primary chest.
Single-container behavior is unchanged. `node dbg/cross_container_unit.js`
**4/4**:

- A: ca wood10 + cb wood10, build_plan needing 20 → aggregate plan is one
  build_plan craft (cost wood20), job params aggregateContainers [ca,cb];
  script withdraws 10 from ca and 10 from cb → timed craft → deposits
  build_plan1 into primary ca; cb empty; jobsCompleted1, tools-only worker.
- B: raw gunpowder with ca sulfur_ore40 + cb wood300 → aggregate ops
  smelt:sulfur, burn:charcoal, craft:gunpowder; all ore from ca and all fuel
  wood from cb (39 wood → cb wood261), outputs to primary ca → ca ends
  gunpowder1 + charcoal1 + sulfur_ore20; real furnace produced sulfur20 +
  charcoal31, off/empty; worker tools-only; attempts1, jobsFailed0.

**Chest output-slot reservations.** When a craft bill job is created, the
manager computes `_billOutputSlots(containerUid, itemId, count)` — the number
of NEW chest slots the final output needs after filling partial stacks of the
same item — and reserves that many as a `chest_slots` reservation on the bill
job (key = primary chest uid, quantity = slots) alongside `craft_container`.
While a `chest_slots` reservation is active, `WorkerRunner._tickDeposit`
checks reservations for the deposit chest that belong to OTHER jobs (the
owning job is found via `job.runId === ctx.run.id` and exempt): if
freeSlots − newSlotsNeeded < reservedOther the deposit step fails with reason
`reserved_slots` before any item moves; otherwise it proceeds. New slots
account for partial stacks of the same item (stack size) and existing partial
stacks; reservations are released with the job like all JobBoard reservations.
`node dbg/slot_reservation_unit.js` **3/3**:

- R1: chest ca has wood20 + 45 filler stacks (46/48 slots used, 2 free); the
  queued build_plan bill job gets a `chest_slots` reservation key ca, quantity
  1, jobId = the craft_bill job, alongside `craft_container`.
- R2: a hauler next to ca deposits cloth1 into the last-but-one free slot
  (allowed: free2−1=1 ≥ reserved1), then its bow deposit would leave 0 < 1 →
  step fails with `reserved_slots`; bow stays in inventory, ca still has 1 free
  slot and wood20 intact.
- R3: the owning bill job is exempt (own runId): it withdraws wood20, crafts
  and deposits build_plan1 into ca with the reserved slot (final ca: build_plan1
  + cloth1 + 45 fillers, 1 free), completes with jobsCompleted1/jobsFailed0 and
  all reservations released.

**Multi-level bill dependency chains.** Bills accept `after: [billId, ...]`
(unique cleaned ids, copied into every bill snapshot). While any named
prerequisite bill is not `complete` — including unknown ids — the dependent
bill stays `status:'waiting'` with `gap:'waiting_deps'` and
`gapDetail.after` listing the unmet ids; no job or reservation is created for
it. Once all prerequisites complete, the next `_createBillJobs` tick plans the
dependent bill normally against the same chest where the prerequisite's job
deposited its outputs (stock, slots, furnace and container reservations all
apply as usual). This gives multi-stage chains such as gunpowder bill →
rifle_ammo bill on one real furnace. `node dbg/bill_dependency_unit.js`
**3/3**:

- D1: with `ammo-bill.after=['gp-bill']` only ONE craft_bill job exists
  (gp-bill, queued/running); ammo-bill is waiting with gap waiting_deps,
  gapDetail.after [gp-bill], attempts0/jobId null; no chest_slots for it;
  chest untouched (sulfur_ore100, wood400, metal10); both bills keep their
  authored `after` lists.
- D2: the chain runs physically in order — gp-bill completes first: smelt
  sulfur100 from sulfur_ore100 (fuel wood84), burn extra charcoal from wood105,
  craft 5 gunpowder batches (100 sulfur + charcoal) → total wood189; then
  ammo-bill is planned and consumes gunpowder5 + metal10 → deposits
  rifle_bullets×3. Final ca = rifle_bullets:3 + wood:211 + charcoal:1 (the real
  furnace yielded charcoal67 from the 84 fuel wood vs planner coproduct 66, so
  1 charcoal remains); furnace produced sulfur100/charcoal151, off + empty;
  jobsCompleted2/jobsFailed0/billsCompleted2; both attempts1; two jobs
  (gp-bill job-1 ends before job-2 ammo-bill starts/ends); reservations empty;
  worker tools-only.
- D3: a bill with `after:['ghost-bill']` never runs: waiting/waiting_deps,
  gapDetail.after [ghost-bill], zero jobs, no reservations, chest wood20
  untouched, attempts0.

**Still not full Phase 5.** Bill-to-bill prerequisite chains (`after`) now
exist above, but one bill's own smelt/burn/craft stages still run as one
ordered job script (no per-stage dependency subjobs are auto-generated), and
BaseManager still does not reserve fine-grained furnace ore/fuel-slot
granularity or item quantities (the furnace is held exclusively via
`furnace_use`; chest output slots have `chest_slots` above), or source from
packs/ground piles (cross-container aggregation covers free candidate chests
only, and only when it makes the plan fully executable from aggregate live
stock — raw-need aggregation with gather subjobs is not combined). Build orders are authored coordinates (no
auto-placement search), have no dependency on the bill that crafts the
furnace and no reservations; build actions still do not consume construction
materials. Raw subjobs now come from configured ore/stone nodes and explicit
tree sources (wood); hemp/cloth and log harvesting are still not planned and
there is no automatic tree discovery. A smelt op is limited to one ore stack
(≤ MAX_STACK ore, ≤ furnace fuel capacity wood); larger plans report
`smelt_too_large`. The two-worker end-to-end raid-package acceptance is now
proven for rifle bullets; C4/9mm are the same mechanisms at larger scale
(not run end-to-end in a probe).

### Phase 6 — first tactical combat slice

Completion-branch progress adds bot-usable `plant_c4` and WorkerRunner
`plantC4`: requires physical C4, approaches/aims at a real wall/door, consumes
one at impact, creates the ordinary armed seven-second fuse drop, and uses the
existing authoritative explosion/damage broadcasts. First real blast damages a
wall, second destroys it; one destroys a door; cancellation before impact keeps
C4. Tactical `setSquadOrder(bot,'breach',{targetKind,targetUid})` starts a real
planting run. Authoritative incoming damage suspends that exact run before
impact and retains the charge; after contact memory expires the same run
resumes and arms the charge. Full Phase6 acceptance is still not declared.

This is a working small-arena tactical slice, **not full Phase 6**. Opt in with
`const tactics = room.enableTactics(options)` then
`room.registerFighter(botId,{weapon,squadId,reactionMs,aimErrorDeg,sightRange,attackRange})`.
`room.fighterState`, `setSquadOrder(botId,'attack'|'hold'|'retreat')` and
`squadSnapshot` expose public state.

- **Perception/call-outs.** Fighters use WorldView visibility (terrain, real
  walls/closed doors, range) to find hostile teams. Contact includes source,
  target, last-seen position/time and expires (default8s) from a per-squad
  `SquadBlackboard`. A teammate without line of sight hears the call-out,
  remembers target/last-seen and becomes alerted; explicit hold keeps it in
  place. Not a permanent wallhack map.
- **Human-like firing.** Visible threats are fired on only after a default
  280ms reaction delay (`reactAt`). Aim goes through the authoritative
  `room.botFireGun` path after applying deterministic per-shot aim error
  (default2.5°, configurable to zero for controlled tests). Actual hits use
  normal server gun ray/damage. Magazine count is tracked and a fighter
  pauses firing ~2.5s to reload. Reloads now draw real rounds from the bot's
  physical inventory reserve (`GUN_SPECS[weapon].ammoId`): partial reloads are
  allowed, an empty reserve ends in `out_of_ammo` with zero invented shots,
  and putting real rounds back in the inventory lets the fighter reload again.
  Taking a real hit sets a damage-sized aim flinch window that multiplies the
  deterministic shot error (default 450 ms at 20 damage → ×2, capped ×4).
  Authentic weapon spread/recoil beyond the deterministic angular error is
  still not modelled. Tactical C4 planting is covered by the breach
  paragraphs above.
- **Priority interrupts.** `Room.fireGunFor` and arrow hits stamp authoritative
  `lastHitBy/lastHitAt` on the victim. At the next AI tick an armed fighter
  that has a running Phase4 job calls `WorkerRunner.interrupt('combat:<id>')`:
  real action/path stops, body holds idle, no firing before reaction delay.
  It returns fire after the delay. When threats are gone and contact memory
  expires, it resumes the interrupted job from its real stopped position.
  WorkerRunner naturally revalidates target/preconditions on resume. The
  probe interrupts a real goto job, takes one server20-damage shot, returns
  fire, removes the threat, then observes the bot physically finish its
  original destination. No fake pause/resume or direct damage write.
- **Cover/retreat.** `tactics.findCover(bot,threat,{radius})` samples nearby
  reachable nav-mesh points whose body-height position is hidden from the
  threat by real world occlusion, returns sorted distance/height/hiddenFrom.
  Hurt fighters (<65 health) try a real navigation path to the nearest found
  cover (`taking_cover`→`in_cover`); critically hurt at/below35 health adopt a
  retreat order, navigate away from the threat (or hold if no route), and
  stop returning fire. Orders attack/hold/retreat are recorded on the squad
  board. The deterministic probe uses an actual built wall for cover and
  verifies a critically hurt bot moves farther away then holds.
- **Reserve ammo and damage flinch.** Reload completion physically moves
  rounds from the bot inventory into the magazine (`removeInventory`), fills
  partial amounts when only a few rounds remain, and ends `out_of_ammo` when
  the reserve is dry (`reloads`, `roundsLoaded`, `dryReloads` counters and
  `tactic:reloaded` records; `reloadMs` default 2500). A new real hit computes
  the health drop, sets `flinchDmg`/`flinchErrorScale` (1 + damage/20, capped
  ×4) and `flinchUntil` (default `flinchMs` 450 scaled by damage); while the
  window is active the next shots' deterministic aim error is multiplied by
  that factor. `node dbg/tactics_fire_discipline_unit.js` **9/9** verifies:
  full-magazine start leaves 20-round reserve untouched; after the 16th shot
  the 2500 ms reload window invents no shot, keeps reserve 20 and magazine 0;
  completion draws 16 (reserve 4, roundsLoaded 16) and firing resumes; next
  reload loads the remaining 4 (partial magazine, reserve 0); the third reload
  is dry (`dryReloads` 1, `out_of_ammo`, 36 real shots total: 16+16+4, target
  health −720); out_of_ammo stays silent for 6 s; adding 5 real rounds lets a
  fresh reload load them and fire again (37th shot, magazine 4, roundsLoaded
  25). Flinch: a real 20-damage body hit (100→80) sets dmg 20, scale 2,
  `flinchUntil`=hit+450, stats.flinches 1; measured deviation for shots 2–3
  inside the window is ≈2× the identical control-room shots (spherical
  rounding 1.9993/1.9946) and shot 4 after expiry matches the control exactly.
- **Squad roles and formations.** Registration auto-assigns the first member
  of a squad as `leader` and later members as `follower`; the optional `role`
  option and `tactics.assignRole(botId, role)` accept `leader` / `follower` /
  `flanker` (assigning a new leader demotes the previous one; invalid roles
  return false). `tactics.setFormation(squadId, { type: 'line'|'column'|'wedge',
  spacing })` is opt-in (no formation by default) and stores a squad formation
  (spacing clamped 0.8–10, default 1.8). Idle, threat-free followers with no
  target/paused work/call-out walk a real navigation path (`_startMove`) to
  their slot relative to the leader facing (`headYaw`, rotated forward/right
  basis): line = abreast alternating ±, column = single file behind increasing
  distance, wedge = alternating behind/outward; `flanker` takes the wide outer
  slot. Hold/retreat/cover/combat states are never overridden; arriving
  followers return to `idle`. `node dbg/tactics_formation_unit.js` **5/5**
  covers auto roles + assignRole validation, formation validation, a 3-bot
  wedge (leader at origin, flanker at (-4,-2), wing at (2,-2), both arrived
  idle with real nav moves counted), switch to column 1.5 (flanker (0,-1.5),
  wing (0,-3)), and leader handoff/demotion.
- **Call-out-driven help.** An attack-order ally that only HEARS a squad
  contact (no personal line of sight) now advances a real navigation path to a
  stand-off point `calloutStop` (default 4 m) before the called-out
  `lastSeen` position — it does not wallhack and still needs its own sight to
  fire. Hold-order allies stay put; retreat/paused/cover states are untouched.
  The heard-callout flag now clears when the squad board contacts expire, so
  the ally returns to `idle` instead of staying permanently alerted on stale
  knowledge. `stats.calloutMoves` counts help moves.
  `node dbg/tactics_callout_help_unit.js` **4/4** covers: a spotter's visible
  contact (reaction 10 s, no shot) is heard by a distant sightRange-2 ally 20 m
  away which starts a real help move (targetId/lastSeen/heardCallout true,
  status responding, navigation active, calloutMoves 1) while a hold-order
  ally stays fixed; the helper walks from (-12,0) to the 4 m stand-off (4,0)
  with no personal LOS and zero shots, arrives status alerted with target
  remembered; after removing the refreshing spotter the 8000 ms contact TTL
  expires and heardCallout/targetId/lastSeen clear, status idle, no nav.
- **Tactical chat orders.** `/squad [squadId] <attack|hold|retreat>` applies
  real orders through `room.setSquadOrder` to every registered fighter in that
  squad (all registered fighters when squadId is omitted);
  `/formation <squadId> <line|column|wedge> [spacing]` sets the opt-in
  formation; `/role <botId> <leader|follower|flanker>` assigns a role (leader
  promotion demotes the prior leader). Each replies privately with a Dust
  system message, records `command:squad|formation|role` agent events,
  rejects bad/unknown squad/order/role cleanly, and refuses when the room has
  no tactical runtime. `/help` lists all three.
  `node dbg/squad_commands_unit.js` **7/7** covers: `/squad hold` → all 3
  fighters hold with board entries and a private confirmation; `/squad blue
  attack` → only blue's 2 fighters change, red stays hold; `/squad red
  retreat` plus invalid squad/order rejection; `/formation blue wedge 2` and
  default spacing 1.8 for `/formation red column` with bad type rejection;
  `/role` flanker then leader promotion (bot-alpha demoted to follower) with
  invalid role/bot rejection; `/help` lists the commands; tactics-disabled
  room refuses all three cleanly.
- **Bow fighters.** `register` now also accepts a bot holding a real `bow`
  (`['rifle','uzi','bow']`), equips it, and treats the bow as a single-arrow
  weapon (`_specFor`: magazine 1, ammoId `arrow`). A bow shot uses
  `runtime.aimBowAt` (ballistic) then the same deterministic per-shot flinch/
  aim-error perturbation as firearms and launches a real authoritative arrow
  through `Room.botFireArrow` (no targetId so our aim is kept); `Room.tick`
  simulates the arrow like any other. After a shot the 900 ms `bowReloadMs`
  nock takes one physical `arrow` from the bot inventory via the shared
  `_finishReload` path (reloads/roundsLoaded counters), or ends `out_of_ammo`
  when the quiver is dry — no invented arrows. `node dbg/tactics_bow_unit.js`
  **5/5** covers: registration (bow in inventory, tool equipped, one nocked
  arrow, 3 physical arrows untouched; non-weapon rejected); first tick launches
  one real arrow record (world.arrows 1, shots 1, mag 0, reloading until
  1000+900); the arrow flies and damages a hostile within 2 s of simulated
  flight while the archer only fires once; inventory 3→2→1→0 over 4 total
  shots (1 starting nocked + 3 loaded; reloads 4, roundsLoaded 3), then dry
  reload → out_of_ammo and 1.5 s of further ticks add no shots/damage.
  `dbg/tactics_unit.js` still **15/15** (its superseded "bow registration is
  rejected" assertion now uses an actual non-weapon `pickaxe`).
- **Advance/search patrols.** `tactics.setPatrol(squadId, points, { loop })`
  stores an opt-in authored waypoint route (1–64 finite {x,z} points; cleared
  with `clearPatrol(squadId)`), resetting that squad's `searchIndex`. With no
  visible enemy, no callout, not holding/retreat/paused/orderedNav, attack-
  order members walk their squad's points in order using real navigation:
  status `searching`, per-member `searchIndex`, `stats.searchMoves`. Arrival
  returns to idle then advances to the next point; `loop:false` stops at the
  last point, `loop:true` cycles to the first. A hold order suppresses the
  patrol (an in-flight nav leg may finish first). The patrol block is
  evaluated before formation. `node dbg/tactics_patrol_unit.js` **6/6**:
  validation/clearPatrol; a two-point route (0,0)→(4,0)→(4,4) walked by real
  navigation with searchIndex 1 and searchMoves≥2; loop=false stays at the end
  for 1.5 s; loop=true cycles (4,4)→(4,0)→(4,4)→(4,0); hold freezes position
  in place with status holding; clearPatrol stops searching.
- **Flanking movement.** A fighter with role `flanker` and a visible threat
  makes one real navigation flank move per target before firing: from its
  position it walks to a lateral flank point 6 m to the side and 2 m short of
  the target (side chosen deterministically by bot-id length parity), status
  `flanking`; orderedNav completion sets `engaged` + `flankSettled`, and the
  flanker then fires normally from there (it still needs personal sight).
  `flankTargetId`/`flankGoal`/`flankMoves` track it and `stats.flankMoves`
  counts moves; when the threat is forgotten the flank state resets so a new
  target can be flanked. Cover/retreat/hold/paused states are untouched;
  follower allies do not flank. `node dbg/tactics_flanking_unit.js` **3/3**:
  F1 first contact → flanker doesn't fire from the spot, starts nav to
  (6,−6) (goal computed from threat (8,0)), status flanking, orderedNav,
  flankMoves 1; follower fires from its place (no nav). F2 arrives within
  0.2 m at the flank point, orderedNav clears, status engaged, flankSettled
  true, shots ≥1; follower never flanked. F3 1.5 s more combat ticks add
  shots but no second flank move and the flanker holds position.
- **Cover suppression.** Suppressing fire: after a missed gun shot from a
  registered fighter (accepted but not a hit), `_suppressNearMiss` measures the
  closest distance from every other living registered fighter's body centre to
  the shot ray. Within `suppressRadius` (default 2.2 m, clamped 0.2–10) the
  target's `suppressedUntil = now + suppressMs` (default 1400 ms, clamped
  100–10000) is set, `stats.suppressions` counts events and a
  `tactic:suppressed` record is written. While `now < suppressedUntil` the
  suppressed fighter's own deterministic aim error is multiplied by at least
  `suppressErrorScale` (default 1.6, clamped 1–5; the max of this and any
  flinch multiplier applies). Direct hits remain the flinch mechanic.
  `node dbg/tactics_suppression_unit.js` **2/2**: a 30°-error gunner shot
  misses a red fighter by <2.2 m → red `suppressedUntil=1000+1400`,
  `stats.suppressions` 1 (control room with gunner on hold has none); red's
  own 6 shots at 1000/1300/1600/1900/2200/2500 ms have measured aim deviation
  ≈1.6× the identical control room shots for the first five (ratios
  1.5997/1.5993/1.5962/1.5997/1.5994, spherical rounding) and exactly the
  control deviation for shot 6 after expiry at 2500 ms.
- **Fight-balance tuning baseline and live tunables.**
  `tactics.balanceSnapshot()` returns a detached read-only copy of the derived
  weapon balance for a 100 hp target and the active `tunables`:
  rifle 20 body / 50 head damage → 5 body shots, 1200 ms body TTK, 2 head
  shots (300 ms), 16-round magazine, `rifle_bullets`; Uzi 14/25 → 8 body shots,
  700 ms, 4 head shots (300 ms), 30-round magazine, `9mm_bullets`; bow 40/80 →
  3 body shots (2×900 ms nock = 1800 ms), 2 head shots (900 ms), magazine 1,
  `arrow`. TTK assumes first shot at t=0 then weapon `intervalMs` / bow
  `bowReloadMs`. `tactics.setTuning(patch)` changes defaults used by FUTURE
  registrations (already-registered fighters keep captured values): known
  numeric keys are clamped (e.g. suppressErrorScale 1–5, flinchMs 0–2000,
  attackRange 1–180, bowReloadMs 100–10000), unknown/non-numeric ignored,
  returns count applied and records `tactic:tuning`. Defaults reported:
  reaction 280 ms, aim error 2.5°, reload 2500 ms, bowReload 900 ms, flinch
  450 ms, suppression 2.2 m / 1400 ms / ×1.6, retreat health 35, calloutStop
  4 m, attackRange 28, sightRange 36. `node dbg/tactics_balance_unit.js`
  **7/7**: B1 weapon TTK baseline numbers; B2 default tunables snapshot;
  B3 clamping + ignoring + count 4; B4 future-only registration effect
  (bot-tuned 150 ms/1.5°, bot-old still 280 ms/2.5°); B5 attackRange 999→180
  and null/non-object no-op; B6 snapshot is detached; B7 bowReloadMs 1200
  makes bow body TTK 2400 ms / head 1200 ms while rifle/Uzi stay 1200/700.
- **Verification.** `node dbg/tactics_unit.js` **15/15**: registration/tool/
  inventory validation, squad contact expiry, reaction window with zero
  premature shots, real aim/fire body20 damage/magazine/stats, hold suppress,
  second member call-out reaction, incoming-damage job interrupt/reaction/
  return-fire/disengage/resume/completion, real wall cover query, low-health
  retreat physical distance/holding, detached state, invalid order rejection.
  Existing regressions are listed in the ledger. This is deterministic server
  simulation only; no Phase6-specific browser/HUD or spectator UI was added.
- **Phase 6 status.** All previously listed Phase 6 gaps are now closed
  (formations/roles, suppression, flanking, call-out help, reserve-ammo
  consumption, flinch, chat orders, bow fighters, advance/search patrols, and
  the tuning hooks/baseline above). Balance tuning is exposed through
  `setTuning`/`balanceSnapshot` rather than a browser tuning UI; bow hit
  statistics are not tracked (only shot/nock counters). Squad
  orders/formations/roles are available through the `/squad`, `/formation`
  and `/role` chat commands; `/tactics [rifle|bow|patrol]` and `/base
  [quick|raid]` are the in-game showcase commands (see Chat commands above).
  There is no dedicated tactical HUD beyond private chat replies and worker
  activity cards. Bot C4 planting and the breach order are implemented (see
  the breach paragraphs above).

### Phase 7 — mission controller and autonomous first raid (done)

**Phase 7 is implemented** in `server/agents/missions.js` with the `/campaign`
provisioning in `server/commands.js`. The first `/mission` slice remains the
walled-C4 sandbox showcase described in this section; the completion slice is
the autonomous tools-only `/campaign` arms race documented below and in the
Chat commands section. The original done-when criterion is met by
`dbg/campaign_unit.js`: two mirrored bases starting from tools only
independently gather raw nodes/trees, smelt, craft each their own raid
package, and one launches a real raid with no human job writes.

- **Campaign state and readiness gate.** `MissionRuntime` /
  `MissionController` attach lazily at `runtime.missions` through
  `room.enableMissions()`; `room.createMission(def)` returns the controller,
  and `room.getMission(id)` / `room.listMissions()` return detached snapshots.
  A mission is created `active` in `preparing` with its campaign/name,
  team/squad ids, strike-package items, source chest, objective wall / loot
  chest / defender ids / loot list and an append-only `history` of phase
  transitions. `BaseManager.readiness(requirements, options?)` is the Phase 7
  readiness check: it rebuilds a detached report from real chest slots on
  every call (`ready`, `checkedAt`, `containers`, `items: [{itemId, want,
  have, missing}]`, `missing`), never reserves or moves anything, and never
  trusts virtual counts. Requirements accept `[{itemId,count}]`,
  `{itemId:count}` or `{items:[...]}`. By default it reads the real chest UIDs
  already named by plan `targets` and bill `containerUid`/`containerUids`;
  `options.containerUids` overrides that set. `MissionController` polls it in
  `preparing`; a missing rifle keeps the campaign waiting with the deficit
  reported, and restoring the actual rifle stacks lets the next ticks enter
  `equipping` (probe G1).
- **Phase state machine.** Allowed transitions are
  `preparing -> equipping -> [scouting ->] staging -> travel -> [breach ->]
  assault -> loot -> returning -> depositing -> complete`, with `failed`
  reachable from every live phase. `scouting` is used only when an optional
  unknown target is configured; `breach` is used when the objective has a
  wall and is skipped (travel -> assault) for the compact open-yard campaign
  package. `MISSION_TRANSITIONS` is enforced on every change; each change
  records a `mission:phase` event (`from`, `to`, `reason`, `missionId`) and
  calls the optional `onPhase` observer callback. The `/mission` chat demo
  uses that hook to broadcast a Dust line per phase; snapshots and
  `room.listMissions()` are the passive observer/read hook. There is no
  dedicated spectator UI.
- **Real actions per phase (the `/mission` showcase).** The demo provisions
  only the authored sandbox stage: two real bases with three foundations (blue
  yard, red yard, forward red wall foundation), one real 3 m wall on the aim
  point, two real 48-slot chests, and four real bots. Blue's two bots start
  empty-handed and the strike package (`rifle` x2, `rifle_bullets` x24, `c4`
  x2) exists only as real stacks in the blue chest. A no-worker, no-bill
  `BaseManager` whose target is that chest supplies the readiness gate. Then:
  - `equipping`: WorkerRunner `withdraw` steps physically take each rifle, 12
    bullets per raider, and both C4 for the breacher; `equip` holds the rifle;
    only after checking each inventory does the controller register the blue
    squad in the real TacticalRuntime and put it on `hold`. The probe sees the
    chest empty, leader `rifle:1,rifle_bullets:12`, breacher
    `rifle:1,rifle_bullets:12,c4:2` at the first `staging` tick (S3).
  - `staging` then `travel`: real WorkerRunner `goto` navigation moves both
    raiders to the blue yard assembly slots, then up to slots 3.4 m in front
    of the wall. Staging slots are chosen inside the wall's shadow so Red's
    line of sight stays blocked until breach.
  - `breach`: the breacher receives a real TacticalRuntime `breach` order for
    the wall. Its WorkerRunner `plantC4` action consumes the two real charges
    in sequence; real armed drops tick on the Room's C4 fuse. The first
    explosion sets `wall.c4Damage = 1` (wall still standing), the second
    destroys the wall and broadcasts `build:remove`. While an armed charge for
    the ordered target is counting down, `TacticalRuntime` now reports
    `breach_armed` and waits for its detonation instead of starting another
    planting run: a two-charge breacher therefore does not waste the third
    attempt on an empty inventory, and still replants after a failed first
    explosion if the wall survives. `dbg/breach_tactics_unit.js` stays 8/8.
  - `assault`: blue gets real `attack` orders. Blue and Red registered
    fighters see each other only after the wall is gone, aim with their
    configured reaction/aim error through real `botFireGun`, consume real
    reserve bullets on reload, flinch/suppress, and Red's two defenders die
    (`health 0`). The probe observes both sides firing, real hits, blue raiders
    still alive (S5).
  - `loot`: the first living raider (leader in the measured run) withdraws
    `high_quality_metal` x5 + `metal` x20 from the red chest; the red chest is
    empty as the phase changes to `returning`.
  - `returning` then `depositing`: living raiders navigate home and the looter
    deposits both stacks into the blue chest through WorkerRunner
    `deposit` actions. `complete` is only entered after the blue chest
    actually holds the loot (S6). Final measured chest:
    `high_quality_metal:5, metal:20`; red chest empty; no loot on any bot.
- **Failure path in this slice.** `_fail` sets `failed` / `failureReason` /
  `failureDetail`, cancels only WorkerRunner scripts the mission started, puts
  living squad members on `hold`, and is terminal. Covered reasons include a
  lost squad member, `strike_package_missing` at equip time, a lost breacher
  (`breacher_lost`; F1 removes the breacher in `breach`: the wall remains
  standing and the survivor is on `hold`), lost looter, failed script steps,
  missing loot/chest, and per-phase timeouts. Missing real stock before equip
  keeps the campaign in `preparing` instead of failing. On lethal combat
  removal a bot now drops every physical inventory stack as ordinary world
  drops at its body (`Room.dropBotLoot`, `drop:add`); its cancelled job is
  failed/reopened through the normal BaseManager monitor path and all job
  reservations release. A surviving defender resumes its interrupted job; a
  wiped raid squad leaves the terminal `failed` campaign (abort), which is the
  documented Phase 7 recovery behavior.
- **Probe.** `node dbg/mission_unit.js` **13/13** (H1, V1, R1, S1, S1b, G1,
  S2-S7, F1). The deterministic full `/mission` run completes in 839 x 50 ms
  `Room.tick` steps (~42 s simulated; room runs normally at 20 Hz): both blue
  raiders finish at 150 hp, both red defenders are dead, tactics records 78
  shots / 10 hits, exactly two `c4:explode` broadcasts hit the wall (`destroyed
  false` then `true`), and the final blue chest is the red loot exactly.
- **Scouting for an unknown target.** `objective.scout` accepts authored
  search `points`, hidden `target {x,z}`, `radius` and optional `botId`. The
  mission equips first, then enters `scouting` instead of `staging`. Snapshots
  show `objective.targetKnown:false` with target chest/wall ids redacted (and
  `scout.discovered:false`). A living squad member actually walks each
  waypoint through WorkerRunner `goto`; only when physically within `radius`
  of the hidden target does the controller set `targetKnown:true`, reveal the
  objective ids, record `mission:scout_found` and transition
  `scouting -> staging` (`target_located`). Exhausting every point without
  finding it fails cleanly with `target_not_found`. Campaign probe SC1 covers
  redaction, real search movement and discovery; known-target missions never
  enter this phase.
- **Defending squad interrupts its jobs and receives defense orders.**
  `DefenseController` (`room.createDefense(def)`, `getDefense`,
  `listDefenses`) waits for its manager's real defence-package readiness,
  runs real WorkerRunner withdraw/equip steps, then registers the defender
  in TacticalRuntime (standing `hold` for the campaign). `BaseManager.addBill`
  lets the arming hook return that same bot to a real job; `alert()` switches
  the squad to `attack` when the raid reaches `assault` (`defense:alert`).
  `TacticalRuntime.observe` now detects a personally visible hostile while an
  attack-order registered worker is running any ordinary WorkerRunner job,
  including during a busy timed action. It records `tactic:defense_order`
  (`reason:'visible_threat'`, threat id, run id, step), increments
  `stats.defenseOrders`/`stats.interruptions`, cancels/refunds the in-flight
  action through `WorkerRunner.interrupt`, sets `defending`/`pausedWorker`,
  and fights only while the threat is fresh. When the threat clears and
  `forgetMs` expires, the existing resume path calls `worker.resume` on the
  **same** run, clears `defending`, and records `tactic:defense_resumed`
  (`stats.defenseResumes`). Explicit `hold` never triggers the interrupt.
  `dbg/tactics_defense_unit.js` **6/6** (B1–B6) covers all of this, including
  the refunded build_plan craft finishing as build_plan1 after resume.
- **Autonomous tools-only arms race (`/campaign`).** `campaignDemoCommand`
  provisions two mirrored real yards/furnaces, per-base raw metal/sulfur/
  high-quality-metal nodes + tree, and four workers with only axe+pickaxe.
  Two independent BaseManagers run the real `uzi` + `9mm` bills (gather raw →
  furnace smelt metal/HQM/sulfur + charcoal → craft). No stock is injected
  and no jobs are written from the test. Blue's MissionController waits in
  `preparing` until `BaseManager.readiness()` passes on the actual blue chest,
  then withdraws/equips its produced uzi+ammo and launches the raid. Red's
  DefenceController arms Red Sentinel from Red's produced chest on `hold`,
  `onArmed` adds the `build_plan` x5 reserve bill via `BaseManager.addBill`,
  and the Red BaseManager dispatches that same bot on a real craft job. When
  Blue reaches the yard the assault transition calls `defense.alert()`: Red
  switches to attack, sees Blue while its craft action is busy, and the same
  WorkerRunner run is interrupted/refunded under defense order as above.
  Blue wins the small firefight (both sides fired real shots; Blue survived
  at 136 hp), kills Red Sentinel (whose whole inventory drops physically as
  world drops), loots bandage3+berries12 from the red chest, returns and
  deposits them in the blue chest. `BaseManager.addBill` adds a real bill to
  a running manager; `Room.dropBotLoot` implements physical bot death drops.
- **Phase 7 completion probes and measured acceptance run.**
  `node dbg/campaign_unit.js` **13/13** (H1, V1, C1, C1b, P1, P2, P3, D1, D2,
  F1, F2, R1, SC1). Deterministic `Room.tick` run: 9761 x 100 ms ticks
  (~976 s simulated, about 16.3 minutes at normal game speed) to
  `preparing -> equipping -> staging -> travel -> assault -> loot -> returning
  -> depositing -> complete`; both bases complete 5 gather_deliver + 2
  craft_bill jobs with jobsFailed0 before readiness, both furnaces produce
  metal210 + high_quality_metal10 + sulfur100 + charcoal, all six nodes are
  mined and both trees chopped. The 19-shot fight records 8 hits: Blue hits7,
  Red fires4 shots and lands1 (leaving Blue at 136 hp), flinches7,
  suppressions11, defenseOrders1, interruptions1. Death drops contain the
  dead Red Sentinel's uzi1 + its 9mm + axe + pickaxe; its reserve bill fails
  (`removed`) and no reservations remain. This satisfies the Phase 7
  done-when: both mirrored bases start from tools only, independently gather,
  build and craft a complete raid package, and one autonomously launches a
  real raid with no human writing jobs. `dbg/tactics_defense_unit.js` **6/6**
  adds the focused interrupt/resume proof, and the earlier sandbox
  `dbg/mission_unit.js` **13/13** remains the walled C4/siege showcase proof.
- **Phase 7 status — DONE.** All Phase 7 roadmap items are implemented and
  probe-verified: campaign state with strike-package requirement; real-stock
  readiness; real equip/staging/travel/breach/assault/loot/return/deposit
  phases; optional scouting for an unknown target; defending squad interrupting
  its own WorkerRunner job for defense orders and resuming when safe; death
  drops plus job/reservation invalidation and terminal campaign abort; two
  mirrored autonomous bases in one room launching the first real raid with no
  human-written jobs; observer hooks (`onPhase`, `mission:*`/`defense:*`
  events, detached snapshots, `/mission status`, `/campaign status`).
  Scope notes (not unmet roadmap gates): the compact autonomous campaign uses
  an open-yard `uzi` + 4 rounds package (no C4/wall; `/mission` still proves
  the breach path), full normal-speed production takes ~16 minutes, helpers
  are neutral civilians, showcase combat tuning is asymmetric for a decisive
  Blue win, and the observer surface is chat/status/events/snapshots rather
  than a dedicated spectator window. Missions/defences are derived in-memory
  state; durable persistence is Phase 8, which remains not started.

### Navigation slice 1 — whole-island terrain walking, dynamic collision avoidance, bot vitals + `/walkto`

The old Phase 3 navigation mesh is still a small hand-bounded arena for worker
probes; it is not map navigation. Slice 1 adds a separate map-scale terrain
navigator in `server/agents/terrain-navigation.js` and an in-game way to
control a `/spawnbot` actor.

- **Play it.** `/spawnbot [name]` places a real bot at the ground you aim at
  (its id is shown in the chat reply, e.g. `bot-1`). Aim at a second walkable
  ground point and type `/walkto` — with no id/coords it chooses the latest
  bot you spawned. `/walkto <botId>` chooses a specific bot; `/walkto [botId]
  <x> <z>` accepts explicit world coordinates (useful beyond the 120 m look
  range); `/walkto [botId] stop` cancels. `/navstatus [botId]` prints
  following/arrived/cancelled/failed, remaining distance and waypoint
  index/total, planned route cost and last A* timings. Both commands give
  private Dust chat replies; the walker is replicated through the ordinary
  `player:state` stream and needs no manual client setup: once online, the
  page automatically sends its current collision catalog. `/spawnbot` marks
  the bot with the player who created it so the no-id forms are unambiguous.
  `/navstatus` also prints a `Needs:` line (`hunger 99.86/100, water
  99.86/100`) from the authoritative bot record, so you can watch its hunger
  and water tick down while it walks (and continue to drain if it idles).
- **Global terrain graph.** The whole 8400 m × 8400 m island is sampled at
  8 m spacing into 1051×1051 = 1,104,601 nodes. A node is walkable only above
  water level (`> 0.2 m`) and where the local terrain surface gradient is at
  most 1.0 (the same limit family as the arena mesh). Edges connect the 8
  neighbours only when both endpoints are walkable, the rise over the full
  step is at most `maxSlope * distance`, diagonal moves cannot cut a blocked
  cardinal corner, and quarter/half/three-quarter samples along the edge are
  dry and not on a steep strip. The deterministic bake yields 372,258
  walkable nodes with edge bitmasks in about 0.9 s on the test machine; the
  shared navigator is cached lazily once per server process, so only the first
  `/walkto` pays the bake cost.
- **Route planning.** A* uses a binary heap over those nodes with octile
  distance, a small squared-slope movement penalty, and stamped reusable
  typed arrays (~30 MB) rather than per-query graph objects. Typical local
  queries expand tens–hundreds of nodes in 0–1 ms; a 1.86 km cross-map query
  expands only its corridor. The resulting grid route is string-pulled with
  continuous terrain sampling every ≤2 m: a shortcut is kept only if the
  whole straight segment is dry and walkable under the same slope limit.
  Output waypoints are the exact bot start, a few natural terrain corners,
  and the exact requested destination (heights from `sampleTerrain`).
  Measured: a short blocked-straight route `(-2432,-304) → (-2232,-240)`
  becomes 3 waypoints / ~280 m via the real corner around the terrain barrier
  (26 raw grid nodes); `(-432,-1168) → (-2064,-2024)` is a ~2.24 km route with
  5 waypoints from 269 raw nodes. A deterministic 60-pair random sweep checks
  all successful smoothed segments are terrain-walkable; separated terrain
  islands return clean `unreachable`, not a fake path. Water, steep endpoints
  and out-of-world points return `goal_not_walkable` / `start_not_walkable` /
  `out_of_bounds`.
- **Movement.** `AgentRuntime.terrainWalker` (`TerrainWalker`) owns transient
  terrain walks for free bots. On normal 20 Hz `Room.tick` it advances the
  real authoritative player position along the smoothed polyline at 3.2 m/s,
  sets height from the shared terrain sampler every tick, updates yaw/moving/
  speed and broadcasts state. It does not teleport to the goal, snap through
  blocked cells, or claim a route it cannot sample. `/walkto stop` stops
  exactly in place; a new valid `/walkto` retargets; remove/restore cancels/
  clears derived walks. Only an idle plain `/spawnbot` bot is accepted:
  WorkerRunner/action-busy bots, registered tactical fighters and bots on
  arena paths are refused with a clear message.
- **Dynamic collision obstacles (trees, resource nodes, logs, rocks, cabin).**
  Trees, ore/resource rocks, logs and other pieces are dynamic world actors,
  not a hard-coded obstacle list. The client derives a compact catalog from
  the *current* rendered `colliders` array: type-0 trees/trunks/harvestable
  nodes/furnaces as their real trunk circles; alive fallen logs and boulders
  as conservative bounding circles around their real XZ footprint vertices;
  and the original static cabin boxes as circles. Dynamic constructed walls/
  foundations/doors/chests are deliberately not in this catalog yet. Each entry is
  `[round(x*10), round(z*10), ceil(radius*100)]`. The page sends the catalog
  automatically shortly after welcome and re-hashes it twice a second; a
  changed signature (a `/spawntree`, `/spawnnode`, chopped/fallen tree, dead
  log or respawn) is re-sent in ≤11 bounded chunks, and `/walkto` forces a
  final freshness check before its chat op. On the live scene the catalog has
  32,657 footprints (26,683 trees + 2,013 resource nodes/etc. type-0, 2,336
  type-2 logs/branches, 1,598 boulders, 25 cabin boxes; ~580 KB compact JSON).
  The server validates/bounds chunks, stores the catalog as derived per-room
  data (never persisted), and increments `navObstacles.revision` atomically.
  `TerrainNavigator.buildObstacleOverlay(circles)` inflates each circle by
  agent clearance `0.36 + 0.04 = 0.40 m` and builds per-room typed
  `blockedNodes`/`blockedEdges` over the shared terrain graph plus a sparse
  bucket index for exact point/0.2 m-sampled segment tests. A* skips blocked
  nodes and directed edges; string-pulled shortcuts must clear every obstacle
  circle as well as the terrain. The first real-catalog overlay took ~88 ms
  (24,237 blocked grid nodes / ~135k blocked outgoing edge bits); typical
  local plans stay ~0–1 ms, a 1.86 km route with overlay took ~21 ms
  (8 waypoints, ~2.25 km) and a 2.9 km route ~65 ms (18 waypoints). Obstacles
  are circles, so logs/boulders over-approximate their footprint rather than
  modelling their exact silhouette; narrow gaps may be treated as blocked.
  `/walkto` replies say `Static collision avoidance ON` with catalog count/
  revision and still warn that constructed walls/doors/floors are not
  modelled yet. If no client catalog was ever synced (for example a raw
  headless command probe), it falls back to the old terrain-only message.
- **Live dynamic changes while a bot is walking.** `TerrainWalker` stores the
  room catalog revision with each path. When a new revision arrives (a piece
  spawned in, was removed or respawned), the next `Room.tick` rebuilds/uses
  the new overlay and replans from the bot's real current position to the same
  goal. If the new piece appeared on top of the bot, `nearestFreePoint`
  resolves penetration to the nearest free walkable point (bounded ≤12 m,
  normally the inflated circle boundary just outside the trunk), records
  `nav:terrain_escaped_obstacle` with distance, then plans from there; a
  normal replan records `nav:terrain_replanned` (`reason:
  obstacle_catalog_changed`, `catalogRevision`, new nodes/cost/timing). If the
  destination itself is now blocked, the state becomes failed with
  `replan_goal_blocked`, the bot broadcasts moving=false/speed=0 immediately
  and stays put instead of continuing into the new obstacle. Clearing an
  obstacle re-syncs an empty catalog, clears the overlay and replans to the
  direct route. `/navstatus` includes obstacle-aware/circle/replan info in the
  walk state; `/walkto` refuses starts/goals inside a footprint with
  `start_blocked`/`goal_blocked` guidance.
- **Hunger/water for bots.** All living bots now deplete hunger and water on
  the authoritative Room clock in `AgentRuntime.tick`, using the same
  `SURVIVAL_RATES` as the human owner client: normal 1 point/minute walking or
  idle (sprinting flag 10/minute), clamped at 0. Values are part of the real
  bot `player` record, broadcast in ordinary `player:state` while the walker
  moves, and persisted/restored instead of resetting to 100. Client survival
  explicitly invents no starvation/dehydration damage yet, so health remains
  unaffected at zero; this mirrors that rule. A ~8.1 s obstacle-detour walk
  drained both hunger and water by ~0.135, health stayed 100, and the client's
  remote-bot snapshot showed the lowered vitals. During a walk use
  `/navstatus <botId>` to read the live `Needs:` values; the HUD bars are the
  local human's own vitals, not the bot's.
- **Slice boundary.** Terrain plus the live static-scenery collision catalog
  above is now avoided; player-built/dynamic walls, doors, foundations,
  floors/stairs and pass-through door portals are NOT in this overlay yet,
  nor are chests or other constructed/deployed collider types beyond the
  trunk-like type-0 circles listed above. The original cabin is approximated
  as circles; `/basegen` builds are not walkable-by-doorway/interior
  navigation yet. The next slices remain: (2) real builds/deployables/floors/
  doors from authoritative world records with a layered navigation mesh,
  (3) door approach/open/cross/close state machine, then full WorkerRunner/
  tactics integration and performance/LOD. A `/walkto` bot still cannot enter
  a base through its door or climb its stairs.
- **Probes.** `node dbg/terrain_navigation_unit.js` **11/11** (N1, N1b, N2, N3,
  N4, N4b, N5, C1–C4) covers the terrain graph/bake, water/slope refusals,
  direct/winding/cross-map routes, random-pair validity, ownership, aimed
  `/walkto`, arrival, `/navstatus`, stop, and a 280 m detour with no explicit
  obstacle catalog. `node dbg/nav_obstacles_unit.js` **11/11** (O1–O6, V1–V4)
  covers the inflated-circle overlay/detour/inside-goal refusals, chunk
  protocol validation, real obstacle-following walking, dynamic spawn during
  a walk, dynamic removal/direct replan, a real-size r1.5 tree spawning on the
  bot with depenetration + replan, blocked-goal clean stop, walking/idle
  vitals drain, zero clamp/no damage, broadcast values and restore
  persistence. `node dbg/nav_obstacles_browser.js` is the real-Edge live
  probe: it typed `/spawnbot Walker`, `/walkto`, then `/spawntree pine` aimed
  at `(170,-160)` while the bot walked `(160,-160) → (180,-160)`; the scene's
  automatic sync went 32,657→32,658 footprints / revision 1→2, the r1.5 pine
  was in the new overlay, the bot resolved a 1.91 m penetration, replanned
  once to 3 waypoints (22.49 m), passed the tree center at ≥1.9 m and arrived
  exactly on terrain; server hunger/water fell below 100 and the remote-bot
  snapshot replicated lowered values with zero page errors.

### Navigation slice 2 — layered building navigation: real `/basegen` interiors, stairs, automatic doors + locks

Slice 2 lets a `/walkto` bot walk into and around real constructed bases instead
of treating only scenery as solid. It is derived from the live authoritative
world (never a hard-coded template): `NavWorld` in
`server/agents/nav-world.js` builds a fine layered local graph from the real
`world.builds` / `world.deployables` records that `/basegen`, player building
and restored saves all write. The slice-1b terrain graph and the live scenery
catalog still do outdoor travel and trees/rocks/logs; they were not redone.

- **Play it (hut, first visible win).** With a Dust server running, aim at dry
  open ground and `/basegen hut`. Aim at open ground a few metres outside the
  hut and `/spawnbot Walker`. Now aim the crosshair at the visible floor just
  inside the open doorway and type `/walkto` (or `/walkto bot-1 <x> <z>`).
  The reply begins `Walking Walker (bot-1) to ... (storey 0, surface height
  222.41...)` with `building-aware route ...`, `Layered building navigation
  ON: structure revision ...` and, when the door is closed, `1 closed door on
  the route will be opened on approach and closed behind the bot`. The bot
  walks to the door, faces it, opens it through the same authoritative
  280+280 ms `open_door` timed action bots already use, waits for the
  authoritative `door:set`, crosses onto the raised foundation at its real
  `top` height, then turns and closes the door behind it and stops on the
  floor. `/navstatus` shows the surface/storey, structure revision, local
  waypoint count, door gates and `opened N, closed N` counts.
- **Play it (multi-storey).** On the same flat site `/basegen townhouse
  townhouse7` (U stairs) or `townhouse3` (L stairs); `/spawnbot Walker`
  outside; then `/walkto bot-1 -221 -138.5 1` (storey 1, an upper-floor
  point). It passes both real airlock doors (each closed again behind it),
  climbs the real 18-tread staircase at real tread heights and arrives on the
  upper floor at `baseY + 3`. `/walkto bot-1 -221 -138.5` with **no** storey
  argument goes to the ground floor at the same `(x,z)` instead: goals are
  level-aware.
- **Play it (locked doors).** Locking a real door puts its red/green lock state
  on `deployable.data.lock`. A locked door the bot id is not listed in
  `lock.authorized` for is refused before walking: `/walkto` replies `A locked
  door blocks the route and Walker (bot-1) is not authorized to use it.` and
  the walk state fails with reason `door_locked`; the door stays untouched.
  Add the bot's player id (for bots that is its `bot-...` id) to
  `lock.authorized` (the same real authorization a player gets by entering the
  code) and the same `/walkto` works: the action is allowed and the bot
  opens/crosses/closes. A door with a mounted but unlocked code lock needs a
  code the bot cannot enter → refused as `door_needs_code`. A door left open
  by someone else is simply passable and is not closed by the bot.
- **/walkto syntax.** `[botId]` optional when you spawned the bot; explicit
  `x z` may be followed by an optional 0-based [`storey`] (`0` ground floor,
  `1` second storey, ...). With no coordinates the strict look-ray target is
  used. Aimed targets carry `payload.target.y`, the height of the surface the
  crosshair is really on. The browser now raycasts the actual rendered
  building piece tops (`screenToWalkSurface`), so aiming through a doorway at
  an inner ground-floor slab sends that lower floor's height instead of the
  roof height field's phantom top; open terrain still uses the old strict
  ground hit. The server accepts an aimed `/walkto` target that matches any
  real floor/foundation/stair-top surface at that `(x,z)` (not just the
  topmost slab).
- **Layered NavWorld model (authoritative, no hard-coded base).** Every build
  / deployable record contributes real geometry:
  - walkable surfaces: `foundation_sq`/`foundation_tri` and `floor_sq`/
    `floor_tri` tops (real `d.top`), wall-top caps (`d.maxY`), and stair
    surfaces for `l_stairs`/`u_stairs`/`stairs`: the union of the descriptor's
    `polys` footprint with its landing rectangle and its 18 real tread tops.
    Stair cells take the height of the nearest real tread centre (a
    quantised ramp) so a 0.2 m lattice never loses a 0.167 m tread between
    cell centres; the walker then interpolates along the resulting tread
    heights (waypoints keep their real per-tread `y`).
  - solid blockers: wall segment boxes with doorway gaps and window openings
    preserved exactly like `buildPieceInto` (doorway 1.5 m wide / 2.1 m high
    header only above 2.1 m, window sill/header, solid wall fills the rest),
    foundation/floor slab bodies, stair treads (thin for L/U, solid columns
    for straight `stairs`), chest/small-chest oriented boxes (real 1.50×0.84
    and 1.00×0.58 footprints from the client specs), furnace circles r 0.46,
    and closed door panels (1.42×0.09×2.04 real door leaf box).
  - Geometry pieces are grouped into clusters by bounding-box overlap. Each
    cluster gets its own 0.2 m lattice covering the structure plus a 3 m
    terrain apron (hut: 48×47 cells, 2,230 layered nodes; townhouse: about
    5–6k). Each cell holds one node per walkable surface height at that
    `(x,z)`, so a ground floor and an upper floor stacked at the same `(x,z)`
    are distinct nodes. A cluster larger than 90,000 cells (~60 m square) is
    skipped and reported (`structure_too_large`), not silently flattened.
  - A candidate node is walkable when no blocker overlaps its body band
    `[y, y+1.7]` within **0.28 m** horizontal clearance. A solid whose top is
    at most the client `STEP_OVER` 0.55 m above the surface is a step rather
    than a blocker (foundation lip at the threshold, next stair tread);
    terrains under a floor within one step snap to the floor top, mirroring
    the client's `playerGroundAt`. Closed doors are blockers unless the door
    is open or the planner may operate it (no code lock, or locked with the
    bot id in `lock.authorized`; a mounted-unlocked code lock is not
    operable). Such doors are re-enabled for the search and returned as
    `gates`; `autoDoors:false` refuses them.
  - Adjacency: 8 neighbours with `|dy| ≤ 0.55`; diagonals require both corner
    cells to carry a level connecting them; same-cell vertical links cover
    tread/ramp overlap. Local terrain nodes connect to the global 8 m terrain
    grid through real sampled-walkable connectors (≤2 nearest), so a single
    mixed A* searches `[global terrain grid + every cluster's layered local
    graph]` and either endpoint can be a terrain or structure node.
- **Level-aware goals.** `goal.y` from an aimed target selects the surface
  within 0.35 m of that height at the point; explicit `goal.level` selects
  storey `floorBase + level*3` (floorBase = lowest structural surface of that
  cluster; `0` ground storey). A goal whose exact cell has no walkable surface
  on that storey is snapped to the nearest walkable surface of the same
  storey within 2.2 m (reported as `snapped 0.66 m ...`); e.g. `/walkto` at
  the small chest centre walks to the floor beside it, never into it. Aimed
  heights that are unreachable from outdoors (the roof-height field above a
  roofed hut is the common case) fall back to the next nearest surface at that
  point and flag `adjusted`; an explicit storey is not silently changed.
- **Walking real heights.** `TerrainWalker` now reads
  `world.structureAware`, `structureRevision`, `localNodes`,
  `localWaypoints`, `gates`, `gateCount`, `doorsOpened`, `doorsClosed`,
  `phase`, `doorWait`. On structure-aware routes each segment between two
  non-terrain waypoints linearly interpolates `y` between their real surface
  heights; all-terrain segments still resample `sampleTerrain` every tick
  exactly as slice 1. Arrival sets the exact goal x/z and its surface `y`
  (foundation top for the hut, base+3 for storey 1). No teleports: per 100 ms
  tick displacement stays ≤0.32 m horizontally (the stair interpolation step
  is measured in the probe).
- **Automatic door state machine (approach → open → cross → close).** A
  planned route through a closed, operable door returns `gates` with
  `nearIndex` (last near-side waypoint) and `clearIndex` (first waypoint at
  least 0.55 m beyond the door plane) plus door uid/x/z/base/yaw. The walker
  walks to the near-side waypoint, stops, faces the door and calls the real
  authoritative timed action `open_door {uid, open:true}`; the runtime's
  action system enforces reach (4 m), facing, lock authorization and
  `needs_code`. While the action runs the bot is busy/stationary; after its
  `done` the walker requires the real `door.data.open === true` (the room's
  `door:set` broadcast has already happened) before continuing across. Once
  it has crossed to the `clearIndex` waypoint it stops, faces the door and
  starts `open_door {uid, open:false}`; that is courtesy only — a refused
  close is recorded (`nav:door_close_skipped`) and the walk continues. State
  transitions are recorded as `nav:door_open_started`, `nav:door_opened`,
  `nav:door_close_started`, `nav:door_closed`, `nav:door_failed` and
  `nav:door_gone`. An airlock is simply two gates in order (outer then inner,
  each opened → crossed → closed). A door destroyed during the open action
  fails that action (`unknown_door`) → the walker records `nav:door_failed
  door_gone`, rebuilds the world from reality and replans from its current
  position (reason `door_changed`); it does not wait forever on a dead door.
- **Dynamic structure revisions.** `room.getNavWorld()` caches a `NavWorld`
  keyed by a cheap signature of build/deployable ids+types plus each door's
  open flag and lock `{locked, authorized}` state. Any real
  build/deploy/door/lock mutation (op, `/basegen`, C4 destruction, restore)
  changes the signature on the next walker tick; `structureRevision`
  increments, the derived world/graphs are rebuilt lazily and an active walk
  replans from the bot's real current position with reason
  `structure_changed` (recorded as `nav:terrain_replanned`). Verified live: a
  door removed mid-walk → gate list rebuilt empty, still arrives; a new
  standalone wall added across the outdoor approach mid-walk → detour, still
  arrives. Door open/close state changes are included too (someone closing a
  door mid-cross triggers the same replan). The derived NavWorld is never
  persisted: `restoreState` clears it and the first use rebuilds it from the
  restored records.
- **Scenery catalog composition.** The slice-1b client collision circles are
  applied to local nodes/edges at query time: a local node inside an
  inflated circle is closed and an edge whose midpoint is inside is skipped,
  so a tree/rock overlapping an interior cell blocks that level/route
  (`node dbg/nav_interior_unit.js` I9: blocking the hut corridor with a
  circle makes the interior unreachable; a tree circle on the townhouse
  upper floor forces a detour that stays ≥0.70 m from the trunk centre). One
  interaction needed care: after `/basegen` its furnace is a real deployable
  and the client catalog now also reports that furnace collider as a type-0
  circle (inflated by the scenery clearance 0.40). `NavWorld` matches those
  overlay circles back to real furnace deployables (quantised centre + r
  0.46) and ignores only those duplicates on the local layer, because the
  deployment is already modelled as the exact furnace furniture blocker with
  the local 0.28 m clearance — otherwise the duplicate would over-block the
  hut's one-cell corridor. All other scenery circles keep the full 0.40
  clearance.
- **Explicit approximations / still unsupported.** This is a 0.2 m lattice
  with a **0.28 m navigation clearance**, deliberately narrower than the
  0.60 m human pushout capsule (the hut's interior is only about a
  one-cell-wide gap once furniture is considered; with a 0.40/0.60 m radius
  the hut could not be entered at all). Walls/furniture are conservative
  boxes/circles; door leaves are only modelled as a closed panel blocker — an
  open leaf's swing area is not avoided (the client removes its collider as
  soon as the open state arrives, and the walker follows that). No door
  lease/queue mechanism between several bots: a second bot simply sees the
  authoritative open/closed state (it will use an open door or start its own
  open when it gets there); no leave-open policy for combat/urgent states
  beyond the default open→cross→close-behind; closing behind is not
  attempted for a door someone else had already opened. Doors are closed
  immediately after crossing the 0.55 m clear point (the server has no
  animation clock; the client plays its own swing). Straight `stairs` follows
  the same nearest-tread ramp but basegen only emits L/U stairs. Ladders are
  not walkable vertical links. Windows are modelled as solid sill/header with
  the client's non-colliding glass gap left unwalkable because the sill is
  1.0 m. No jumping and no planned drop-down routes (accidental support loss now falls under follow-up 3 gravity), no stair-well LOD, no partial tile updates:
  the local graph is rebuilt lazily per structure revision (cheap at current
  sizes; measured NavWorld geometry extraction ~1–2 ms, first hut local graph
  ~24 ms, first aimed-fallback hut route ~161 ms because the unreachable roof
  candidate is explored first, then ~1 ms; townhouse first plan ~103 ms with
  3,313 A* expansions, ~7 ms on the next plan). A cluster over the 90k-cell
  cap is reported `structure_too_large` and not navigated. Scenery circles
  are still conservative circles (logs/boulders over-approximated). Player/
  bot bodies are not mutual obstacles. WorkerRunner/TacticalRuntime/missions
  still use their old small-arena/staged movement and are not wired to this
  navigator yet; Phase 8 is untouched.
- **Probes.** `node dbg/nav_interior_unit.js` — **ALL PASS 19/19** (I1–I18,
  I5b; I11/I12 = follow-up 1, I13–I16 = follow-up 2, I17–I18 = follow-up 3 below): authoritative geometry from real records + cache; hut route only
  through the 1.5 m doorway at foundation-top height with furniture/wall
  clearance; real command flow `/basegen hut` → `/spawnbot` → aimed
  `/walkto` opens via the timed action, crosses at floor height, closes
  behind (1 opened/1 closed, ordered events, no tick >0.33 m); explicit
  storey parsing/snapping; townhouse7 U-stairs and townhouse3 L-stairs upper
  floor routes climb through 8–9 distinct real tread heights to base+3 with 2
  airlock doors (opened 2/closed 2) and every elevated waypoint rested on a
  real slab/tread/landing, while the same x,z with no storey goes to ground
  level; lock refused/authorized/unlocked-code-lock matrix; door destroyed
  during its open action → rebuilt + replanned arrival; mid-walk structure
  revision replans (door removed; wall added across the approach); scenery
  overlay blocking the hut corridor / forcing an upper-floor detour ≥R;
  export/restore rebuild. `node dbg/nav_interior_browser.js` — real Edge
  (`LIVE_BROWSER_OK true`): a served page typed `/basegen hut navhut`, aimed
  `/spawnbot Walker` outside, then aimed through the doorway at the visible
  floor (`screenToWalkSurface` hit y=base+0.008) and typed `/walkto`: state
  structureAware/gateCount 1/goal storey 0/snapped 0.12 m, `phase=await_door`
  observed, door opened → crossed at y=base → closed, arrived at
  (-221.1, 222.414, -135.5), replicated remote bot at the same floor height;
  second room `/basegen townhouse townhouse7` + `/walkto bot-1 -221 -138.5 1`
  arrived at (-221, 225.414, -138.5) after climbing (first elevated tick seen
  at 0.36 m above base) with 2 gates opened/closed and zero page errors. The
  slice-1 terrain obstacle suite still passes (`node
  dbg/terrain_navigation_unit.js` 11/11, `node dbg/nav_obstacles_unit.js`
  11/11, real-Edge `node dbg/nav_obstacles_browser.js` LIVE_BROWSER_OK true)
  and `node dbg/base_blueprints_unit.js` remains 36/36.


#### Navigation slice 2 follow-up fixes (2026-12-22, after first user testing)

- **Rotated / offset stair seams.** A rotated building (the `-45°` `/basegen
  tower` seed `tower1`) can have the top tread of a staircase and its
  upper-floor exit tile separated by a 0.2–0.4 m seam where no 0.2 m lattice
  cell centre lies on any surface (`surfaceHeightAt` empty in between). The
  normal neighbour/diagonal rules therefore left the staircase top
  disconnected from the upper floor and `/walkto` to any upper storey of
  that tower was `unreachable`. `NavWorld` now adds **same-level seam bridges**
  between walkable nodes at most 0.45 m / 2 cells apart (`|dy| ≤ 0.08` only)
  when the straight span is clear of every blocker by ≥90% of the clearance
  and no intermediate cell already links them (so normal routes and obstacle
  corners are untouched); tested seeds `tower1`, `t2`, `t3`, `t4` + auto
  tower `a1` all reach every storey now. Probe I11 walks tower1 from outside
  to storey 2 (base+6) through the real staircases.
- **Stairs no longer look like flying.** The earlier stair surface took the
  top of the *nearest tread centre* for every cell: a quantised step function
  whose compressed path segments could have slopes up to 2.5× (bot y jumped
  ~0.5 m per 100 ms tick on its way up). `stairHeightAt` now interpolates
  continuously along the centreline polyline through the real tread tops
  (same 45° slope as the staircase, landing stays flat). Also: zero-horizontal
  waypoint steps are no longer dropped by collinear compression; when a
  `<=0.55 m` same-cell step remains it is walked at the normal 3.2 m/s rate
  (vertical movement is time-based, never an instant y snap). I11 asserts
  max dy per 100 ms tick ≤0.55 m while climbing.
- **Connectors are validated against the building.** The local terrain node →
  global terrain grid connector is a straight span. Before, only terrain
  sampling was checked, so a far-away route could use a connector that cut
  through the hut corner (symptom: 385 m far walk died at the door with
  `door_out_of_range` because the gate “near” waypoint was a wall-corner
  connector point 5 m from the door). `buildLocalGraph` now samples every
  connector against all clusters' structure blockers at the terrain height
  there (`connectorClear`); wall/slab-crossing connectors are rejected.
  Probe I12: a bot spawned at `(160,-160)` walks the ~404 m route into the
  hut at (-221,-134) and arrives inside at foundation-top height.
- **Far aimed `/walkto`.** Aimed `/walkto` reused `validateGroundTarget`'s
  `SPAWN_REACH = 120 m` limit (meant for `/spawnbot`). `/walkto` now uses
  `WALKTO_REACH = terrain.WORLD_SIZE` (8400 m) so a player can aim at a far
  base and send the bot there; `/spawnbot` still refuses beyond 120 m. The
  explicit `x z [storey]` form was never distance-limited. The world is not
  "only nav-meshed near spawn": the 8 m terrain graph is whole-island and
  `NavWorld` builds local clusters from every structure record in the room;
  the only previous far blocker was this command limit plus the connector
  cut-through bug.
- **Height.** There is no building-height cap in the navigator. Storeys are
  matched geometrically (`goal.level` → `floorBase + level*3`, ±0.8 m; aimed
  y ±0.35 m); the optional storey argument accepts 0..32 (96 m above the
  cluster's lowest structural surface) and aimed heights have no extra cap.
  The only size cap is area: a cluster over 90,000 cells (~60 m square)
  reports `structure_too_large`. Probe I11 covers 3 storeys/9 m; fuzzing
  tower seeds reached base+6. Navigation never introduces a vertical jump:
  every edge is a real `|dy| ≤ 0.55 m` step or stair ramp.
- **Probes after follow-up (branch + merged master):** `node
  dbg/nav_interior_unit.js` **ALL PASS 13/13** (I1–I12; I11 tower, I12 far
  aimed walk); real-Edge `node dbg/nav_interior_browser.js`
  **LIVE_BROWSER_OK true** with three flows: hut, townhouse storey 1, and
  rotated tower storey 2 (arrived at base+6, gateCount 2, opened 2/closed 2,
  max dy per poll 0.49 m, zero page errors). Established 38-probe sweep green
  on branch and merged primary (see `todo-progress.md` last entries).


#### Navigation slice 2 follow-up 2 (2026-12-22, after second user testing): multi-cluster A*, physical bot collision, `/navmesh` nearby points

The second real-world report: a bot could not reach a plain foundation in the open (`No walkable route…`) while a first 3-storey building worked; a second nearby 2×2 3-storey U-stairs tower's second storey was unreachable; and a `/walkto` away from that base made the bot walk straight through the building. Root cause of all three: `NavWorld._getContext` stored each cluster's adjacency array as `adj[offset + i] = graph.adj[i]` but its edge targets were still **graph-local** indices. Only graph 0 (offset 0) worked; every cluster after it pointed at the wrong flat nodes (usually graph 0's), so storeys of the second/third clusters were unreachable and local A* could take phantom cross-cluster edges (a route that walks through walls). Fixed by mapping each edge to `offset + e.to` when the graph offset is > 0. Verified on the user's 3-cluster saved world and by unit probe I13 (two nearby `/basegen` sites → second cluster storey 1 reachable from beside and from the first base; a real walk arrives; every ctx adjacency target is inside its own graph block).

- **Physical collision for walking bots.** New `NavWorld._solidIndex()`: lazy 1 m spatial buckets over all cluster solids + closed door panels (pad CLEAR+0.06). `resolveBody(x,z,y,{radius,overlay,ignoreDoors})` does iterative circle-vs-poly/circle pushout using the same body band/step rules as the graph candidate test; live scenery circles are tested at raw `r` + body radius (duplicate real-furnace circles are skipped exactly as in local nav). `segmentBlocked(p,q,{…})` samples at 0.2 m. `TerrainWalker.tickBot`: before following a new waypoint leg it calls `segmentBlocked`; if blocked it replans with cause `collision_ahead` (bounded, records `nav:collision_ahead`). Every movement micro-step then passes its candidate `(nx,nz,ny)` through `resolveBody`, so a collidable the planner missed is still solid: pushout removes only the normal component (slide), `state.collisionHits` counts touches. No forward progress for 350 ms (tick progress <0.02 m while colliding) triggers `_replan(…,'collision_blocked')` (bounded, `nav:collision_blocked`); after the budget the walk fails `collision_blocked` instead of passing through. `collisionRadius = BOT_RADIUS = 0.25 m` (inside the planner's CLEAR 0.28; deliberately not the human's 0.6 m pushout — the 0.28 m corridor is what makes huts/stairwells walkable), but the behaviour is real hard collision against walls, slabs, furniture, closed doors and live scenery. A pending door gate's panel is exempt until its authoritative open action runs (the hut's near waypoint sits 0.1 m from the closed door; without that the body could never reach the trigger).
  - I14: `resolveBody` pushes a body at a real hut wall centre to exactly 0.25 m clearance (hit true); a free point is unchanged; `segmentBlocked` flags a straight leg crossing that wall; the legal door-open hut route has 0 blocked legs; feet on the wall top are not blocked. I15: a forced illegal straight leg through the north wall with normal look-ahead records `nav:collision_ahead`, replans BEFORE touching (`collisionHits 0`), opens the real door and arrives; with the look-ahead replan budget exhausted the body hits the wall head-on (80 collision hits in 23 ticks), has 0 ticks penetrated (check radius 0.24), slides around the OUTSIDE corner, never enters the hut, opens no door, and ends `failed: collision_blocked`.
  - **Optimisation.** `connectorClear` used to loop every cluster's solids for every 0.2 m sample of every candidate connector (user's 3-cluster world: first ctx build 4001 ms). It now uses the same solid bucket index. First ctx build on that world: **352 ms** for 16,919 nodes (11× faster); warm plan queries 1–16 ms (A* expanded 15–5,507). The ~0.9 s world-initialisation time measured in that script is the existing slice-1 whole-island terrain bake, once per process, not per world revision.
- **`/navmesh` nearby-points overlay.** `/navmesh [on|off|toggle] [radius]` (bare = toggle; radius 4–80 m, default **12 m**). `NavWorld.debugSnapshot({botId,overlay,focus,radius})` sends only a local window: local layered NavWorld nodes inside the true 2D radius with colour categories 0 terrain (green), 1..6 storey 0..5, 9 red = blocked by the live scenery overlay (`_allowedFor(ctx,overlay)`), plus whole-island 8 m terrain-grid nodes around the focus inside the same radius. Message: `{t:'navmesh', on:true, revision, overlayRevision, radius, botId, nodes:[x,y,z,cat…], counts, pointSize:0.16}`. Client (`17-loop-multiplayer.js`): one `THREE.Points` named `navmesh-debug-points`, vertex colours, `depthTest:false` (visible through walls), renderOrder 100000; `on:false` or disconnect removes and disposes it. `Room.tick` re-sends when the structure/scenery revision or radius changes, or the player moved >3.5 m from the focus of the last snapshot (throttled 400 ms). Default 12 m window on tower1 = 7,175 of 20,341 context nodes (35.3 %, max distance 11.99 m) — deliberately not the whole mesh; `/navmesh on 8` → 2,842 points (max 7.98 m). I16 covers toggle, radius, nearby bounds, categories, invalid args and auto-refresh. Real-Edge probe types `/navmesh` → scene object `navmesh-debug-points` with >500 points within 13.5 m of the camera, depthTest false; `/navmesh off` → object removed; zero page errors.
- **Probes after follow-up 2.** `node dbg/nav_interior_unit.js` **ALL PASS 17/17** (I13 multi-cluster, I14 collision primitives, I15 forced illegal route, I16 `/navmesh`); real-Edge `node dbg/nav_interior_browser.js` **LIVE_BROWSER_OK true** (hut incl. `/navmesh` toggle, townhouse storey 1, rotated tower storey 2); `terrain_navigation_unit` 11/11, `nav_obstacles_unit` 11/11, `base_blueprints_unit` 36/36; full 38-probe sweep green on branch and merged primary (ledger entry below).

#### Navigation slice 2 follow-up 3 (2026-12-22, after user testing): bot gravity when a floor is broken

User report after the multi-cluster/collision/`/navmesh` fixes: “if a bot is standing in a building and i break it, he stays floating in the air. so the bots need the same gravity applied to them as me.” Bots had planned/elevated heights but no vertical body simulation when no controller was moving them.

- **One gravity value for people and bots.** `shared/game-rules.js` now owns `GRAVITY = 25` (m/s²); the browser player (`client/stages/01-foundation.js`) reads `DustRules.GRAVITY`, and `AgentRuntime` reads `rules.GRAVITY`. There is no separate “bot gravity” tuning.
- **Real support underneath every bot.** `NavWorld.supportAtOrBelow(x,z,maxY)` is a lazy 1 m spatial index over every walkable piece surface (foundation/floor tops, wall caps, stair treads/landings) from `this.pieces`, plus the deterministic terrain height. It is derived from live `world.builds`/`world.deployables`, rebuilt with the same structure revision as navigation, and is not saved. `supportUnderBody(x,z,maxY,radius=0.25)` takes the highest surface under the bot's 0.25 m circular footprint (centre + 12 rim samples), so a foot resting across a tiny polygon seam or a hole's edge does not look airborne; once the footprint is fully over a removed 3 m sheet it has no surface within range.
- **Per-tick bot vertical body** (`AgentRuntime._applyBotGravity`, runs for every living bot before any controller): a grounded bot stays on support within the player's 0.6 m step/snap distance and follows it down; a floor that disappears by more than one step starts a fall from rest. Airborne integration is the player's semi-implicit step, `v -= 25*dt; y += v*dt`, with the highest crossed support at/under the old feet stopping it (no tunnelling through lower floors). It records `nav:gravity_fall_started` / `nav:gravity_landed`, sets `player.onGround=false` while airborne and broadcasts **each falling state** (`player:state` y + onGround), then lands on the next real floor or terrain and sets onGround true. Controllers and fixed routes are paused while airborne; a `/walkto` that was active lands first and its existing `structure_changed` replan then runs from the new floor. Bot `_vy`/`_fall` are transient, not persisted.
- **Why footprint support matters.** During the production 50 ms tick test, the rotated tower's stair-top → floor seam (the ≤0.46 m coverage seam that slice 2's seam bridges already cross) made a centre-only query think the bot had no floor at `base+5.94`. Gravity started a fall at the top of the stairs; the pinned walker then produced a 2.84 m y jump. Support under the 0.25 m footprint keeps the bot held across that modelled seam, restores the tower climb to max dy 0.49 m per 100 ms browser poll, and still lets a bot at a removed tile's centre fall to the floor below (the tile's nearest remaining floor is >1 m away from the centre).
- **Probes.** `nav_interior_unit` I17: real `build:remove` of the storey-1 townhouse floor under a standing bot; support drops base+3 → base; first 100 ms tick drop 0.25 m and vy −2.5, second drop 0.50 m (GRAVITY 25 exactly as the player's integration), lands at the real storey-0 floor after 5 ticks (sample drops 0.25, 0.50, 0.75, 1.00, 0.50), then stays three ticks with onGround true/vy 0; 4 airborne `player:state` broadcasts have successively lower y. I18: remove the floor immediately after issuing `/walkto` from storey 1 to the ground; tick 1 pauses the still-following walker (moving false, onGround false, y −0.25), lands after 5 ticks, the `structure_changed` replan event occurs after landing, and the same walk arrives at the lower ground goal (25 more ticks, replan 1) with no failed walk. Both checks also cover `supportAtOrBelow` and the transient fall events.
- **Real browser.** `dbg/nav_interior_browser.js` adds flow D: `/basegen townhouse`, `/spawnbot`, `/walkto ... 1`, then a real `build:remove` of the floor under the arrived bot. Server y and onGround fall; the Edge page's replicated remote receives `target.onGround=false` with progressively lower target y (it first exposed a replication bug: only the fall's start/land states were sent; fixed to broadcast every airborne step), and finally renders at the lower floor (remote display y 222.414, target y 222.414, onGround true). Zero page errors; the existing hut + `/navmesh`, townhouse storey 1 and rotated tower storey 2 flows still pass (`maxDy` 0.49 m).
- **Regression.** `node dbg/nav_interior_unit.js` **ALL PASS 19/19**; real-Edge `node dbg/nav_interior_browser.js` **LIVE_BROWSER_OK true** (four flows); `nav_obstacles_browser.js` `LIVE_BROWSER_OK true`; the established 38-probe sweep green on branch and merged primary; `terrain_navigation_unit` 11/11, `nav_obstacles_unit` 11/11, `base_blueprints_unit` 36/36, `agents_unit` 28/28, `worker_unit` 31/31. Branch `fix/nav-bot-gravity` → `47a84de`; merged `--no-ff` into master; docs commit follows.
- **Boundary.** Bots have gravity (fall/land), not jumping, air control or fall damage; the 0.25 m bot footprint is used for support, still narrower than the player's 0.6 m horizontal pushout. Bots on a ladder/rope or authored below the terrain height are not simulated as falling; dead bots are left where they died. All prior navigation boundaries remain (no WorkerRunner/tactics/missions NavWorld wiring, 90k-cell cap, no incremental tiles, player/bot bodies not mutual obstacles).


### Bot Slice A — shared movement/activity layer (landed on master)

Slice A is merged on `master` as fast-forward `e55804c` (implementation `1f07195`, ledger `e55804c`; the original branch `feature/bot-shared-activities` and worktree remain). It joins the existing worker, tactical and mission behaviour to the map-scale/layered navigator instead of the old small-arena runtime.

- **One shared mover.** `server/agents/activities.js` (`AgentActivityRuntime`) is the activity/mover layer enabled by `room.enableActivities()`. `AgentRuntime` advances `TerrainWalker` once, then tactics/worker controllers observe that result or submit the next move/action. The old `NavigationRuntime` remains only as an explicit legacy arena/test backend via `room.enableNavigation(...)`; ordinary chat commands use `enableActivities()`.
- **Workers, tactics and doors on real layers.** WorkerRunner `goto`/`_approach` choose reachable stances against the real NavWorld/terrain at the intended surface height; a stance must resolve on that intended surface (not merely within the navigator's 0.35 m goal tolerance) and close to the requested ring. Tactics patrol/cover/retreat/flank/formation movement uses the same mover; real door leases give one owner at a time, FIFO waiters, expiry and close/leave-open policy; cancel/interrupt/death clean up.
- **Interrupt/resume.** WorkerRunner interruption cancels the shared walk, preserves the run/claim state and resumes from the real stopped body, revalidating physical targets (for example a vanished chest fails honestly with carried wood unchanged).
- **Temporary Slice A commands removed after review.** `/actdemo queue|guard`, `/actstatus` and `/actstop` were deliberately provisional inspection commands; they have been removed from the server command table and from client target/scene routing. `dbg/activity_slice_unit.js` keeps shared-worker/queue/cancel/interrupt/tactics coverage by building the same sandbox hut fixture directly (no temporary command); the dedicated `dbg/activity_slice_browser.js` was deleted with the commands after passing 3/3 real-Edge before removal.
- **Verification on landed primary `e55804c`.** Required suite `task1_hq_metal` 14/14, `task2_item_models` 37/37, `task3_furnace` 72/72, `task13_multiplayer` 40/40 = 163/163; focused `activity_slice_unit` 9/9 (later 7/7 after the two temporary-command checks were removed), `nav_interior_unit` 19/19, `terrain_navigation_unit` 11/11, `nav_obstacles_unit` 11/11, `worker_unit` 31/31, `tactics_unit` 15/15, `work_command_unit` 11/11, `showcase_commands_unit` 11/11, `mission_unit` 13/13, `campaign_unit` 13/13, `base_blueprints_unit` 36/36; real-Edge `activity_slice_browser.js` 3/3 before its removal.

### Bot Slice B — blueprint to physical construction (complete)

**Final state (2026-12-23):** Slice B now has one permanent flow. `/spawnbot` creates an ordinary starter bot carrying exactly an axe and pickaxe; `/buildrequest [style] [seed]` assigns that existing bot a seeded, terrain-fitted blueprint through the normal ConstructionRuntime/JobBoard/WorkerRunner path; `/buildstatus [siteId]` and `/buildstop [siteId|all]` are permanent inspection/control commands. The temporary `/builddemo` auto-spawn sandbox is retired (unknown command) and its old saved sites still restore. The historical first-loop bullets below describe how the capability was built; the manifest/tier section below supersedes the old `BUILD_COSTS`/smelt notes.

The Slice B implementation makes a generated, validated blueprint a goal and lets one bot holding only an axe and pickaxe obtain everything and install it physically. It never uses `materializeBlueprint`, `/basegen`, `command:basegen` or any direct build/deployable stamp for the target: only the ordinary action runtime adds pieces/deployables, and only the bot's real inventory/chest/furnace state supplies materials.

- **Blueprint as goal + construction ledger.** `server/agents/construction.js` exports `ConstructionRuntime` (`room.agents.constructions`), reachable through `room.createConstructionSite`, `room.getConstructionSite`, `room.describeConstructionSite`, `room.stopConstructionSite` and `room.resumeConstructionSite`. A site stores the validated blueprint + world placement, owner, known sources and status. Every tick the ledger matches target parts to real `world.builds` records owned by the builder by exact geometry/height (not blueprint labels), required slots to real deployable records by world pose, `delivered` from the contents of installed target chest(s), `carried` from the bot inventory, and `stock` as their sum. It also tracks the full required BOM, remaining raw/craft/smelt needs, live work-order claims (JobBoard jobs on plan `construction:<siteId>`), navigation blocks, failures and removal/reopen events. The ledger is a derived projection: persistence stores the site intention; restore rebuilds progress only from real world records and physical stock.
- **Shared real costs and production.** `shared/game-rules.js` adds `BUILD_COSTS` for every structural piece (`foundation_sq/tri`, `wall`, `wall_window`, `wall_doorway`, `floor_sq/tri`, `stairs`, `l_stairs`, `u_stairs`) and three missing craft recipes: `door` (wood 100 + metal 10), `chest` (wood 250), `small_chest` (wood 100). The existing `ProductionPlanner` expands the target BOM: a hut needs raw wood 507 / stone 230 / metal ore 10, and plans `build_plan`, `metal` smelt, `door`, `small_chest` and `furnace` with no gaps. The builder crafts the reusable plan, crafts chest/furnace/door, mines ore and wood, fuels and lights the real placed furnace, waits for a real smelt, and unloads/deposits metal + charcoal. A door can therefore be made by the ordinary recipe chain instead of being minted.
- **Authoritative build/place actions for all target pieces.** `ActionRuntime.build` now consumes the shared material cost from real inventory at impact; supports foundations (with optional terrain-checked base height for blueprint placement); ground and upper walls on foundations or floor slabs; `floor_sq`/`floor_tri` on foundations/lower slabs or anchored to a real wall top for the next storey; and `stairs`/`l_stairs`/`u_stairs` using the same 18-tread descriptor layout as the generator/client/nav mesh. It revalidates live host ownership/existence, support type and overlap/occupied edge at wind-up and impact. `place` accepts the real `door` item in a doorway wall as well as chest/small_chest/furnace on a slab; the placer's own body no longer blocks its placement (other bodies still do; WorkerRunner first walks to a clear ring when too close). WorkerRunner `build` steps accept all the new kinds; its approach layout is shared with the construction dispatcher.
- **Work orders from live state.** Each idle tick ConstructionRuntime re-plans from current stock and dispatches at most one concrete WorkerRunner script through a real JobBoard job: gather raw wood/ore from known live sources (equip → chop/gather → deliver), craft from actual ingredients (withdraw → timed craft action(s) → deliver), smelt in the real installed furnace (withdraw ore + wood fuel → load → light → wait → unload → deliver) or install one supported piece/slot (withdraw missing materials/item → real `build`/`place`). The target's own required storage slot bootstraps the site chest; after that the bot deposits carried construction stock into that chest and later withdraws from it. Every consumed/produced item is physical; the chest can fill or be emptied by a player and the ledger reflects it.
- **Partial-build navigation.** Before dispatching an install order the runtime computes the same working position/stand surface as WorkerRunner (`buildLayout`) and checks either current reach or `activities.chooseApproach` on the live NavWorld. A part whose working position is unreachable is recorded in `ledger.navigationBlocks` and skipped, letting the next ready order proceed; an approach failure marks a short skip-backoff. `chooseApproach` now requires the resolved stance to be on the requested surface height and close to the requested standoff ring, so a worker cannot "approach" a foundation-top job by slipping into terrain 0.3 m below or a furniture/wall footprint. Orders use real supports, so foundations/walls/stairs/slabs/upper walls are attempted only when their support is installed; doors are installed after structural work. Completed real hut/townhouse geometry is accepted by the existing NavWorld (probes walk through the built closed door and up the built staircase to storey 1).
- **Resumable state.** `Room.exportState()` includes construction sites through `agents.constructions`; `Room.restoreState()` rebuilds them after bots/world, discards saved claims/tasks/paths and re-derives the ledger from actually installed UIDs and physical chest/inventory stock. An explicit WorkerRunner interrupt pauses the same claim; resume returns to the same run. After a full mid-build export → fresh-room restore, the same site finishes with every previously installed UID preserved and no duplicated world records. Removing an installed wall (real `build:remove`) reopens it as planned (uid null), recomputes remaining cost and rebuilds a new UID; taking wood from the site chest plus removing another wall makes raw wood demand reappear, the bot really gathers fresh wood and completes again.
- **Commands (permanent after Slice B finalization).**

  | Command | What it does |
  |---|---|
  | `/spawnbot [name]` | Spawns one ordinary idle bot at the aimed ground with the standard starter kit: one axe and one pickaxe. |
  | `/buildrequest [hut\|shed\|lodge\|townhouse\|tower\|auto] [seed]` | Aim at open dry ground near known trees and matching ore. The client sends its own nearby rendered scenery as known/provisioned raw sites (not organic discovery). The server generates/validates the seeded target, terrain-fits it, and assigns the nearest idle existing bot with axe+pickaxe through real work orders. It never spawns a builder, materialises a base or stocks materials. |
  | `/buildstatus [siteId]` | Prints live ledger summary: style/seed, installed pieces + required deployables, carried and delivered chest stock, current work order/wait reason, remaining raw/production needs, last error and reopen count. |
  | `/buildstop [siteId\|all]` | Cancels the current order/run and pauses dispatch. Installed pieces and stock remain physically in the world; `room.resumeConstructionSite(id)` resumes. |

  The old temporary `/builddemo [style] [seed]` auto-spawn helper is retired; `/help` no longer lists it and sending it returns Unknown command. Legacy saved sites with `origin:'builddemo'` remain ordinary saved construction facts.

- **Verification (2026-12-22, after the stance-ring fix).** `node dbg/construction_b_unit.js` **ALL PASS 22/22**: shared rules/production planning; fresh tools-only hut ledger zero-stock start; full real hut build (gather, craft, smelt, deliver, install part/slot); completed hut navigable through its real door; explicit interrupt/resume; mid-build export → fresh Room restore finishing with old UIDs preserved; removal of an installed wall and of chest wood reopening work with fresh gathering; injected unreachable-stance preflight deferred in favour of another ready order; complete two-storey townhouse (71 pieces, U stairs, upper floors/walls/roofs, all required deployables) and walking its real stairs to storey 1. Real-Edge `node dbg/construction_b_browser.js` **ALL PASS 5/5**: typed `/builddemo hut`, live `/buildstatus`, tools-only bot replicated and rendered, real-terrain hut to completion with real smelted metal and chest stock, zero page errors. Required suite **163/163 PASS (task1_hq_metal 14/14, task2_item_models 37/37, task3_furnace 72/72, task13_multiplayer 40/40; all exit 0, zero FAIL lines, port free)** and full unit sweep **45/45 unit probes exit 0, zero FAIL lines, port free (43 counted probes sum 519/519 checks; breach_tactics_unit and breach_unit are assertion scripts that also PASS)** (see `todo-progress.md` for the per-probe list). A deterministic real-terrain reproduction with the client's 32k-circle scenery overlay was also used to catch and fix the stance-ring snap that could leave a placer inside a future wall or furnace footprint.
- **Follow-up — /builddemo terrain parity with /basegen and live-shed recovery (2026-12-22).** A live shed showed `bad_ground_fit`: the custom /builddemo fitter chose one shared top while the authoritative check demanded each foundation's own local high+0.3, so only the highest foundation passed and dispatch tight-looped. `/builddemo` now uses the same `planBlueprintSite` preflight as `/basegen` (shared top = global peak+0.3, up to 4.5 m sampled relief, deep per-foundation `localLow-0.6` skirts, all entrance rows checked, live scene obstacles, yaw/anchor search). `ActionRuntime` accepts that shared top with the same relief rule and builds the deep skirts; builder stances avoid the new foundation, wall and stair footprints and bodies block foundations; wall-edge occupancy is owner-scoped (numeric fid/e collide across owners); failed orders get a short backoff. Close-range door/furniture placement falls back to the current in-reach position when chooseApproach reports unreachable, then `_impactPlace` pushes the placer's body out of the new solid with NavWorld.resolveBody. Sites persist `sourceCatalog`; after a restart `/buildstatus` can also re-register only the site's already-known source rows from the nearby browser scene for older saves. Verification after this follow-up: `construction_b_unit` **ALL PASS 22/22** (new B5d legacy-save refresh, B10 shared-level sloped shed with an unrelated-owner fid/e record, B11 close-range fallback + self-push-out), real-Edge `construction_b_browser.js` **ALL PASS 5/5**, full unit sweep **45/45 unit probes exit 0 (43 count probes 522/522 checks; breach probes assertion-style PASS)**, required **163/163 on the prior Slice B commit — not rerun after this follow-up because the owner's live server held port 8021**. Offline replay of the owner's saved `main`/`build-1` shed after restart + `/buildstatus build-1` refresh reached 30/30 pieces and 3/3 required deployables in 1442 simulated ticks with zero new order failures.
- **Honest boundaries.** This is one builder/owner per site, not a multi-builder crew or shared ownership model. Sources are known/provisioned (client scene catalog for `/buildrequest`, explicit fixture lists in probes); organic discovery and survival are Slice C. Structural installs enforce live support-chain/ownership/overlap/terrain-fit rules and the target passes the generator's stability validation, but the runtime does not derive a general stability network for arbitrary non-blueprint structures. Costs are authoritative in the bot ActionRuntime and shared `build:add`/`build:upgrade` paths. The finished flow is verified end-to-end for the generated hut and townhouse; shed and a three-storey tower also completed in development smoke runs, not in the permanent probes. No GOAP/HTN, LLM planner, polygon-navmesh rewrite, organic exploration, tool combat or strategic raid choice is added.

### Bot Slice C — perception, discovery, survival and work choice (merged to `master`, 2026-12-24)

Implemented on branch `feature/bot-slice-c` on top of the owner-trial base-game
prerequisites, the Slice A/B retrofit and the harvest world-truth fix; merged
to `master` as `4fe6e81` (with the follow-up ledger commit `2bc4e28`).

- **Limited knowledge.** `server/agents/knowledge.js` stores per-bot and
  per-team (`teamId`) records for resource/tree/hemp/berry sightings and
  familiar structures: position, `observedAt`, live health/ripe count,
  depletion invalidation, claims (`claim`/`release`), failed-trip backoff and a
  180 s target window (15 min record TTL). Records are fed only by
  `WorldView.snapshot` perception (LOS + range) or trusted same-team callouts;
  a bot never reads the world map for candidates. Knowledge and the
  `/explore` autonomy flag persist in `Room.exportState()`; claims are
  re-derived and dropped on restore.
- **Exploration as an activity.** `server/agents/discovery.js` runs
  `DiscoveryRuntime` (`room.agents.discovery`): periodic perception, a real
  shared-mover `goto` exploration script toward seeded dry ring points or a
  stale remembered location, and re-observation on arrival. Failed trips are
  remembered with a backoff; a construction `search_for_<item>` gap starts an
  explore run for that item.
- **Utility work choice.** Candidates are ranked by terrain-navigator route
  cost, freshness, familiarity and seeded variation
  (`room.agents.discovery.candidates(rec, item)` /
  `knowledge.candidates`). A claimed target is excluded from other bots'
  candidates. Self-directed bots choose among known wood/stone/cloth/berries
  (berries are weighted when a need is low) and explore when nothing useful is
  known.
- **Authoritative food + survival pre-emption.** `WorldView` now admits
  reported berry bushes into `room.world.berries` and derives
  `berryState(id)` ripe slices from the six server-owned pick timestamps
  (`BERRY_REGROW_MS`), with coords persisted. `ActionRuntime` adds
  `pick_berry` and `eat`; `WorkerRunner` adds `pickBerry` and `eat` steps.
  Eating consumes one real carried berry for the shared +5 hunger / +5 water.
  Shared `SURVIVAL_POLICY` is `lowNeedEnter 35`, `lowNeedExit 60`,
  `foodSearchEnter 55`, `berryReserve 2`. A bot with carried berries safely
  interrupts its active worker run (`worker.interrupt('low_need')`), eats
  through the authoritative action until hysteresis, then resumes the same
  run. No new starvation/dehydration damage or private bot economy is added —
  without carried food the bot keeps working instead of inventing a meal.
- **Discovery-driven construction.** `/buildrequest` still registers the
  client-reported nearby rendered scenery as WORLD truth, but now creates the
  site with an empty `sources` list. Bootstrap and main gathering in
  `ConstructionRuntime` use perceived, claimed knowledge targets when no
  provisioned source is live; run completion/failure releases or invalidates
  the claim (`targetKey` metadata) so a depleted/taken target is reacquired.
- **Commands (operator-gated, private replies).**

  | Command | What it does |
  |---|---|
  | `/explore [on\|off] [botId\|all]` | Registers the nearby scene as world truth, then starts/stops self-directed discovery for the selected living bot(s). Inspect the chosen job/search with `/knowledge`. |
  | `/knowledge [botId]` | Prints the bot's hunger/water, carried berries, autonomy, sighting counts, active claims, failed trips, freshest beliefs, current search/utility job and eating state — the belief vs physical world observation surface. |

  `/explore` is the ordinary in-game way to start the slice; `/knowledge` is
  its observer view. The client adds nearby `berryBushes` rows to the existing
  scene payload for `/buildrequest`, `/buildstatus`, `/work` and `/explore`.

- **Verification.** `node dbg/slice_c_unit.js` — **19/19** deterministic checks:
  LOS/range-limited knowledge, team callout, claims, failure backoff,
  depletion, target-window expiry, knowledge/autonomy export-restore,
  authoritative pick_berry/eat, exploration to a tree never in a source list,
  utility + claim exclusion, low-need pre-emption/eat/resume-hysteresis,
  no-food no-pre-empt, `/explore` + `/knowledge` commands, and a full
  Rock+Torch → Stone Axe/Pickaxe → 1x2 compact bunk build with an EMPTY source
  list (10 pieces + 5 deployables) plus restore. Full unit sweep **51/51**.
- **Boundaries kept.** Exploration is seeded local ring search + stale recall,
  not a global planner; `teamId` is the only trusted callout group; `build`
  still uses the existing shared mover/action/worker/ledger path; combat and
  raids remain Slice D/E; `/work` remains an explicit provisioned sandbox;
  the server still depends on client-reported nearby deterministic scenery
  rows for world truth (the world-view catalog is derived, never a bot-side
  free map read).

### Bot Slice D — combat for ordinary bots (owner trial, 2026-12-24)

Implemented on branch `feature/bot-slice-d` from `master` `2bc4e28`; **not
merged to `master` yet**.

- **Universal threat perception.** `server/agents/defense.js`
  (`DefenseRuntime`, `room.agents.defense`) observes every living bot before
  the action-busy gate: it stores last-seen visible hostiles as awareness
  (sightings are not aggression — merely seeing a red-team bot does not abandon
  work), real damage evidence (`lastHitBy`/`lastHitAt`), and trusted same-team
  callouts (`alertTtlMs 8s`, `assistRange 20m`). A new threat starts only from
  real damage or a trusted team callout.
- **Real tool melee.** `ActionRuntime.tool_attack` is a timed action with
  wind-up/impact/swing pose, range/facing/held-tool/cooldown validation, and
  calls `Room.applyToolHit` (HP, `lastHitBy`, `player:hit` broadcast with
  `weapon`, death/drop path for bots). Damage comes from the shared
  `TOOL_ATTACKS` table: rock 8, torch 4, hammer 15, axe/pickaxe 22, stone
  axe/pickaxe 18. Guns/bows are refused (`not_a_tool_weapon`).
- **Tool-only early-game defence.** On a real threat an ordinary worker's
  running WorkerRunner script is interrupted (`combat:<threatId>`), it alerts
  nearby same-team bots, and after the reaction window either: fights when
  healthy and in reach (closes on the threat with the shared mover, aims and
  starts real `tool_attack` swings), or at health <= 45 / outranged
  evades/breaks contact/seek cover via the shared
  `findCoverCandidates` (real NavWorld/LOS + live path cost, also used by
  TacticalRuntime). When the threat is gone and contact memory expires
  (`forgetMs 3s`) the same interrupted run is resumed; the worker revalidates
  its target. Door policy for defensive moves is `leave-open`.
- **Armed ordinary bots reuse TacticalRuntime.** Bots carrying a real
  ranged weapon with reserve ammo are auto-registered on first real threat
  (`TacticalRuntime.register(..., { autoDefense: true })`) and use its real
  `botFireGun` / `botFireArrow`, reaction, flinch, suppression, cover and
  squad callout behaviour. The previous real tool is restored before the
  interrupted worker run resumes (so `chopTree` does not fail `wrong_tool`) and
  the weapon is re-equipped on a later threat. Existing `/tactics` fighters
  are untouched.
- **Owner extras.** Self-directed (`/explore`) bots now haul harvested
  wood/stone/cloth and surplus berries (keeping the shared 2-berry reserve) to
  a chest they actually perceived, through ordinary WorkerRunner `deposit`
  steps. Only every 10th deterministic bush bears berries
  (`shared/game-rules.js` `berryBushBearsFruit(index)`); the other nine remain
  normal client foliage bushes, and `WorldView.addBerry` rejects non-fruit
  indices so stale/old-save rows are not berry sources. `/knowledge [botId]`
  now also shows `defending (...)` / `auto-armed defender (...)`.
- **Verification.** `node dbg/slice_d_unit.js` **15/15** deterministic checks:
  tool_attack damage/range/weapon refusal/death drop, real damage interrupts a
  tool worker and alerts an ally, tool-only close/fight/dead raider, same-run
  resume after clear, low-health evade+resume, armed auto-defence with real
  rifle shots + tool restore + resume, haul to known chest (keeps berry
  reserve), no chest => no haul, and 1-in-10 berry bush admission. Full unit
  sweep **52/52** exit 0 with zero FAIL lines; required suite **163/163** on
  own isolated port-8169 server (task1 14/14, task2 37/37, task3 72/72,
  task13 40/40); real-Edge `task62_berries` **14/14** (1-in-10 berry bushes,
  real E pick + eat + regrow).
- **Boundaries kept.** Threat response starts on actual violence (damage or
  callout), not on passive enemy sight; the server still does not simulate a
  hearing/vision cone finer than WorldView LOS; ranged fighters keep the
  existing TacticalRuntime ammo/magazine conventions (first magazine comes
  from the carried weapon; reloads consume real reserve ammo); no raids,
  scouting strategy or group variety yet (E/F).

### Bot Slice D.5 — work crews and island resource discovery (owner trial, 2026-12-24)

Implemented on branch `feature/bot-work-crews`, stacked on
`feature/bot-slice-d`; **neither branch is merged to `master` yet**.

Owner request after trying Slice D: spawn a bunch of ordinary bots and have
them go out, explore, find their own resources and build **together** on bases,
without resources already sitting beside the site and without one bot doing
all the work.

- **`/groupbuild [compact|shed|lodge|townhouse|tower|auto] [seed]`**
  (operator, aimed at open dry ground) creates one `origin:'groupbuild'`
  ConstructionRuntime site for **all free ordinary `Rock + Torch` starter
  bots** (up to 16; the nearest becomes the lead/owner in `site.crew`). Bots
  already in another active/paused crew, tactical fighters and bots busy with
  another worker/action are skipped. Active `/explore` searches/gathers are
  yielded: discovery cancels only its own search/gather runs and releases their
  target claims. Unlike `/buildrequest`, **no tree, ore or hemp is required
  near the site** and the site has no source list; nearby scenery is still
  registered as world truth/blockers for terrain fit. Every member immediately
  observes the world truth in their own 32 m LOS after the command.
- **Real crew construction.** `site.crew` is persisted and used by
  `ConstructionRuntime` reconciliation: builds and deployables owned by any
  crew member count toward the single site; `stock` = installed site chest(s)
  plus all living crew inventories. Every member first bootstraps their **own**
  `build_plan + Stone Axe + Stone Pickaxe` with the rock (17 rock tree hits and
  6 rock stone-node hits each), then any idle member can claim ready work
  orders concurrently. Claim keys guard each part/slot/recipe/smelts and
  knowledge claims guard raw targets; a per-member `gapsByBot` drives
  `search_for_<item>` exploration without one member's gap blocking another.
  `ActionRuntime` lets a crew member build/place onto a teammate's host while
  ownership stays with the actor; wall edge occupancy is compared by real
  world geometry rather than colliding per-owner nids. Each member
  self-authorizes at the Tool Cupboard. `blueprintDemand(blueprint, crewSize)`
  includes one reusable plan + stone-tool bootstrap kit per member.
  Client replication resolves cross-owner nids by real geometry for build
  parents (`fid`/`sup`/`snapFloor`) and deployable hosts, so a door, chest,
  furnace or Tool Cupboard placed by one crew member on another member's
  wall/slab renders and links correctly (only sleeping bags on bare ground are
  host-less). Without this, a crew's multi-owner pieces would be invisible to
  observers or attached to the wrong support.
  `/buildstatus` shows `Crew (N): ... [lead] ...`, crew-carried stock and
  per-member bootstrap state/Snapshot `crewInfo`; `/buildstop` cancels every
  member's claim and any construction-triggered discovery search; resume
  re-dispatches. Mid-build export → fresh Room restore keeps the crew and
  ownership and the same site finishes.
- **Island resource discovery through the existing client.** The browser
  streams deterministic scenery around every living bot as `scenery:sync`
  (`client/stages/17-loop-multiplayer.js`): real trees, resource nodes, hemp
  and fruit-bearing berry bushes within 72 m of the bot; first send then only
  after a >16 m move or 15 s refresh, bounded rows. `Room.receiveScenerySync`
  validates the named living bot and proximity, then admits each row via
  `WorldView.add*` into `room.world` and its catalog as **world truth only**.
  Bots still learn solely from their own 32 m LOS `WorldView.snapshot` (or
  trusted team callouts); no bot reads the world catalog as a map.
  `WorldView.snapshot` now cheaply bbox-skips far catalog rows. `scenery:sync`
  is a quiet op (normal autosave, no per-sync urgent save); admitted rows
  persist like other world truth and rebuild catalogs after restore. With empty
  room catalogs and no client, bots simply have nothing to find; once a client
  streams around them they can walk out of the originally registered scene,
  discover resources, and return to build. The client also routes
  `/groupbuild` through the existing strict ground aim + nearby scene payload.
  Incoming system replies are displayed up to 1600 characters (outgoing player
  chat stays capped at 300), so the longer crew `/buildstatus` ledger reaches
  the observer intact in the chat log.
- **Verification.** `node dbg/work_crews_unit.js` **10/10 ALL PASS**, exit 0 —
  `/groupbuild` help/refusal, all-four crew formation with active `/explore`
  yield, no near resources and empty catalogs at command time, far-resource
  discovery from only a simulated 72 m bot-centred client stream,
  per-member 17/6 bootstrap, concurrent multi-owner compact build
  (10/10 pieces, 5/5 deployables) with mid-build export/restore, per-owner
  crew/outsider authorization, `/buildstatus`, streaming-vs-knowledge
  boundary, `/buildstop`/resume, busy-bot skip. Real-Edge
  `node dbg/work_crews_browser.js` **4/4 ALL PASS**, exit 0 (in-process
  ephemeral server, real terrain, real client): `scenery:sync` messages/rows for
  the four bots reached the server, which admitted real trees/nodes/hemp;
  typed `/groupbuild compact crew-browser` built the 10-piece + 5-deployable
  compact bunk in a few minutes with all four crew members claiming
  orders, two different crew members owning final pieces and all four owning
  orders; page rendered 10 pieces + all 5 deployables (small chest, furnace,
  Tool Cupboard, sleeping bag, closed door) + 4 remote bots with valid
  cross-owner parent refs and positive stability, zero page errors; typed
  `/buildstatus` showed the full crew/complete ledger. Screenshot inspected:
  `.qwen/work_crews_browser.png` (real night-time bunk, four crew roster/BOT
  WORK cards, full status text). Existing focused
  regressions on the new tree: `construction_b_unit` **25/25**,
  `building_tiers_unit` **38/38**, `slice_c_unit` **19/19**,
  `slice_d_unit` **15/15**, `world_view_unit` **22/22**, `actions_unit`
  **61/61**, `worker_unit` **31/31**, `chat_commands_unit` **17/17**.
  Full unit sweep on the new tree: **53/53 `dbg/*_unit.js` exit 0, zero FAIL
  lines** (adds `work_crews_unit` to the previous 52).
  Required browser suite on an own isolated port-8171 server
  (`DUST_STATE_FILE=.qwen/work-crews-required-state.json`,
  `BASE_URL=http://localhost:8171`): `task1_hq_metal` **14/14**,
  `task2_item_models` **37/37**, `task3_furnace` **72/72**,
  `task13_multiplayer` **40/40** = **163/163**, all exit 0; own server
  stopped and port confirmed closed. The owner's 8021 server/state was never
  touched. After the owner-trial deadlock fix below, `node
  dbg/crew_unstick_unit.js` **6/6**, the full unit sweep **54/54**, and a fresh
  real-Edge `node dbg/work_crews_browser.js` **4/4** all re-ran green; the
  required suite re-ran **163/163** (14/14, 37/37, 72/72, 40/40) on an
  isolated port-8171 server, which was then stopped and confirmed closed.
- **Boundaries.** `/buildrequest` remains the single-builder path; crew members
  are excluded from a second assignment. Site location is still operator-aimed
  (not autonomous site selection). The crew is a construction-site group, not
  a persistent faction or settlement brain; all members are full builders (no
  job classes). Client streaming gives the server physical truth around bots,
  not a bot omniscient map; there is no server-side procedural whole-island
  catalog and no new runtime dependency. `/buildstop` pauses but there is still
  no chat `/buildresume` (existing `room.resumeConstructionSite` resumes).
  Scouting, strategy, raids, individual traits and home defence remain Slice
  E/F.
- **Owner-trial deadlock fix: stale recalls aimed inside the remembered node
  (2026-12-24 evening).** In the owner's first 4-bot lodge trial the crew
  finished 13 foundations + the site chest, then all four showed
  `Stalled — goal_blocked` at `search_for_stone` (stock wood 9170, stone 164;
  still needed stone 36 + cloth 30). Cause: construction asked discovery to
  explore for stone; `_exploreGoal` preferred the nearest **stale** sighting
  (the nearly-depleted `stone-416`, last seen ~10 minutes earlier) and issued
  `goto` to the resource's exact remembered `(x,z)`. With the live client's
  obstacle overlay, that centre sits inside the node's own collider and the
  layered navigator correctly answers `goal_blocked`. `_searchTick` recorded
  the failure under `explore:recall:<key>`, a key `_exploreGoal` never checked,
  and `tick()` asked again on the very next tick: ~25 failed starts/second/bot,
  over 10,000 attempts each, zero movement and a `worker:task` storm. The
  familiar workaround (moving stock into the chest) only helped when it covered
  the raw shortfall and cleared the `search_for_stone` gap; it did not fix the
  loop. The live bots only started moving again at **17:39:57**, when the stale
  record hit its 15-minute knowledge TTL and recall fell back to random rings;
  the live run then finished by itself (48/48 pieces + 6/6 deployables,
  17:46:31).
  **Fix (`server/agents/discovery.js`):** stale-recall trips now pick a
  reachable stand-off around the remembered point through the existing
  `activities.chooseApproach` (which tests the real overlay/body fit), walk
  there, and let ordinary 32 m LOS perception refresh or invalidate the record
  — no omniscient target read, no rules change. A failed trip is recorded
  against the sighting's own `resource:*`/`tree:*`/`hemp:*` key, so `recall`
  and `candidates` skip it, and every failed explore waits a 2 s retry backoff
  (`nextExploreAt`) before another start; timeouts use the same key. Ring
  fallback goals also pass through `chooseApproach` (a blocked random wish is
  rejected instead of handed to the walker). Covered by
  `dbg/crew_unstick_unit.js` **6/6** and a replay of the captured 17:38:44
  deadlock state under the patched code: four bots walked to the reachable
  stand-off immediately, refreshed the stone sighting through their own
  perception at 22 s, claimed stone/cloth at 34.5 s, installed the first new
  piece at 90.4 s and completed 48/48 pieces + 6/6 deployables in a simulated
  158 s with 0 explore failures (3,004 `worker:task` messages total, versus
960 in 4 s in the loop). The owner's running 8021 process/state was not
modified or restarted.

### Bot Slice E — scouting, strategy, adaptive raids and home defence (2026-12-24)

Implemented on branch `feature/bot-slice-e` on top of the merged Slice D.5
master. The full design targets are in
[`docs/living-bot-plan.md`](docs/living-bot-plan.md#slice-e--scouting-raid-decisions-and-adaptive-raids).
The previous `/mission` and `/campaign` demos remain unchanged regression
fixtures; Slice E is the ordinary-economy strategy path.

- **Explicit groups, opt-in strategy.** A group is a bot `teamId` (non-neutral).
  `/team <botId> <teamId>` moves an existing bot; `/teambuild <teamId> ...`
  and `/groupbuild ... team:<id>` reuse the whole Slice D.5 work-crew builder
  for one team only. Strategy is off by default (existing bot tests and
  players are untouched); `/strategy auto <teamId> on` enables it for that
  team. Each group has deterministic, inspectable character values
  (`aggression`, `caution`, `patience`) derived from its team id and used as
  weights in decisions, never as hard-coded scripts.
- **Beliefs from real perception, plus an owner-authorized coarse direction.**
  `server/agents/strategy.js` (`StrategyRuntime`, `room.agents.strategy`)
  samples only living members' own WorldView line-of-sight (rotating a few
  observers at a time; terrain, walls and closed doors still occlude). It
  records enemy base positions, visible structure parts/types/tiers, door
  lock/open state, visible containers with their actual contents, visible
  defenders/tools, first/last seen timestamps and a confidence value. Team
  members share beliefs; no exact coordinates or unseen enemy state come from
  the map. **Owner exception (2026-12-24):** every group also knows the
  general direction to the closest enemy base — one coarse 45° compass sector
  derived from enemy-owned world structures, with no coordinates, distance or
  contents. Past attacks update the target team's relationship (`hostile`) and
  `attackedUs` count; friendly fire from the same team is ignored as an
  invasion signal. Beliefs, character, base registration, intents and history
  persist in `Room.exportState()`; trips, claims and active mission controllers
  are derived and reset on restore.
- **Scouting is a real activity.** `DiscoveryRuntime`/`WorkerRunner` are not
  bypassed: a selected member gets an ordinary `WorkerRunner` `goto` script
  through the shared layered mover to a reachable observation point (a
  rotating side of a believed base, remembered target, the hinted compass
  sector, or a seeded dry ring point). With no belief, auto scouts try rings
  outward along five rays within the 45° hinted sector. It observes along the
  way; partial contact ends the outbound sweep and switches to a close
  observation orbit around the seen parts. **Automatic scouts press on when
  detected** — the detection is still recorded and visible in history/status —
  instead of cancelling the trip and retrying the same exposed pair forever;
  operator-ordered scouts keep abort-on-detection. Trips still complete, time
  out or fail with real partial facts and backoff. A fresh adequate belief
  (confidence ≥ 0.5) ends an automatic scout intent immediately; stale/low
  confidence beliefs trigger targeted scouting.
- **Strategy decisions are explainable.** Every decision records
  `kind`, target, risk, threshold, expected value, confidence and the reasons
  it was refused (`risk_above_threshold`, `expected_value_too_low`,
  `belief_stale`, `raid_package_not_ready`, ...). A group with no intelligence
  scouts; stale/low-confidence beliefs trigger targeted scouting; a viable
  target with real readiness launches a raid; otherwise the group records a
  `prepare` intent or `wait` with the blocking reason. No target/source IDs
  are scripted into the planner.
- **Real armory readiness.** When a raid needs a package, the group reuses the
  existing `BaseManager`/`ProductionPlanner` job ledger against its own real
  base chest, furnace and known resource/tree sources (from the group's
  Knowledge records; new sightings are merged as they arrive). The package is
  `uzi` + `9mm_bullets` per raider, plus `c4` when no unlocked door is known:
  one C4 is queued as 2000 real gunpowder through chunked BaseManager bills
  (each under the WorkerRunner step cap). A raid is never launched until
  `manager.readiness(package)` confirms the actual chest slots; otherwise it
  stays in `prepare` and reports exactly what is missing. Ordinary bots use
  the best tool they actually carry (Rock or crafted Stone tools), not a
  sandbox-granted metal tool.
- **Adaptive raid executor.** The raid is driven through the existing
  `MissionController` phases (`preparing -> equipping -> staging -> travel ->
  breach -> assault -> loot -> returning -> depositing -> complete`) with real
  withdrawals, navigation, C4, gunfire, death and deposits; the strategy layer
  supervises it and records every phase. It re-evaluates the entrance from
  fresh belief: an unlocked door is preferred; a destroyed planned breach
  target is replaced with another observed wall; if no breach route remains
  the raid aborts. New defenders / strength can push risk above the accepted
  threshold, in which case the supervisor aborts and orders survivors to
  retreat rather than feeding them in. After the breach/squad enters the
  opened base through the shared mover, and the loot list is refreshed from
  the actual container when the squad reaches it. A failed/aborted raid is
  recorded with its reason and puts the target on a cooldown.
- **Home defence and retaliation.** Real damage evidence (`lastHitBy` /
  `lastHitAt`) or loss of an owned construction part raises a timed group
  alert (`security` intent) and marks the attacker's team hostile. Idle team
  members with a carried ranged weapon register in `TacticalRuntime`; unarmed
  members may withdraw a real weapon and ammo from the group's own chest
  through the ordinary WorkerRunner steps (`uzi`/`rifle` plus ammo) and then
  register. Tool-only members fall back to `DefenseRuntime`. The alert
  stands down when no member is engaged and its TTL expires, returning to
  automatic decisions; attacked groups prioritise retaliation because the
  attacker's belief is now hostile.
- **Commands.** `/strategy [status [teamId]]` prints group auto/members/
  character, home chest/furnace, intents, alert, per-team belief bases with
  confidence/age/parts/locked doors/defenders/loot, last decision with
  risk/expected value, armory gaps and raid phase. `/strategy auto|scout|raid|
  decide|standdown` are operator-only and reply privately. `/strategy raid`
  refuses unknown/stale beliefs and never bypasses readiness; when the package
  is missing it returns `preparing` and the missing real items. `/teambuild`
  and `/groupbuild ... team:<id>` were added so two ordinary groups can be
  formed in one room without touching other teams. `/help` lists them.
- **Verification.** `node dbg/slice_e_unit.js` — 24/24 deterministic checks:
  opt-in groups; `/team` + `/strategy auto`; LOS-only beliefs; real WorkerRunner
  scout trip + detection/partial facts; full automatic raid from beliefs to
  loot deposit; locked-base refusal/prepare with real chunked C4 armory bills;
  readiness launch after real stock; breach-wall replan; risk abort/retreat;
  home-defence alert + real arm-from-own-chest + clear; export → fresh-room
  restore; operator status/help text; `/teambuild`/team-filter crew selection;
  a full replanned C4 breach that destroys the second wall and deposits the
  actual loot; coarse closest-base direction (no coordinates), a live-like
  221 m two-team deadlock regression (scattered bots, mutual detection, both
  teams reach prepare via press-on + orbit), and friendly-fire alert
  suppression. `node dbg/slice_e_browser.js` is the
  real-Edge probe (two materialized real bases, typed `/strategy auto blue on`,
  real-time raid, typed `/strategy status blue` rendered in the chat DOM, zero
  page errors) — **3/3 ALL PASS**. The required real-Edge suite and full unit
  sweep must be green on the synced branch; see `todo-progress.md` for the
  exact commands/results.
- **Boundaries kept.** Raids still use authored mission phase machinery under
  the new supervisor; there is no LLM/GOAP planner. A group's home site is
  still chosen by the operator's aim for `/groupbuild`; exact base knowledge
  still requires local LOS trips — only the coarse direction to the closest
  enemy base is given. C4 production is deliberately expensive
  (real 2000 gunpowder) and will make many groups choose to wait/scout rather
  than raid early. The ordinary economy produces weapons/ammo/C4 through the
  existing BaseManager bills; it is not free. Persistent factions/traits/
  history affecting future decisions beyond these fields remain Slice F.

### Bot team armament, organic armed fights, server gun obstruction and post-kill looting (2026-12-24)

Owner item 9, on the same `feature/bot-slice-e` branch. This is the ordinary
strategy path (not a demo): once a group's base is down its next goal is to
arm every living member, then any peacetime encounter with another team's bots
is a real fight, and a killer loots the real death drops before continuing the
work it was doing.

- **Post-base armament goal.** In `server/agents/strategy.js` the decision
  order is now growth/base → `armament` → scouting → raid prepare/raid. A base
  is complete when the group owns a real chest **and** furnace, and - when the
  base came from a `ConstructionRuntime` site (`base.siteId` or a site ledger
  that installed the chest) - that site's status is `complete`; sandbox/
  registered bases without a site only need the real chest+furnace pair.
  `server/agents/armament.js` (`ArmamentRuntime`, `room.agents.strategy.armament`)
  targets `uzi` + 4×`9mm_bullets` per unarmed member (a rifle plus matching
  rounds already carried or present in the chest is accepted too). Existing
  members with a ranged weapon and at least one matching round count as armed
  (the tactical runtime loads the 30-round uzi magazine; 4 reserve rounds are
  one real 9mm craft batch, and a member with fewer than 4 available rounds is
  still armed with what the chest really holds; it is restocked once it runs
  out).
- **Real economy only, own ledger.** Stock already in the group's own chest is
  withdrawn through an ordinary `WorkerRunner` script
  (`withdraw uzi 1` → `withdraw 9mm N` → `equip uzi`, with labels/events
  `armament:arm_started` / `armament:armed`). Missing stock is produced by a
  dedicated `BaseManager` ledger id `strategy-armament-<team>` (priority 35,
  bills only `uzi` and `9mm_bullets`, same `ProductionPlanner` recipes, own
  furnace, real `_knowledgeSources` merged on the armory cadence, worker
  contracts from the jobs board). It never adds C4 or gunpowder chunks, so a
  raid's breach package can never starve the guns. Production is
  **incremental**: at most one open bill per item, each sized `live chest
  stock + one chunk` so the planner produces exactly one chunk beyond what is
  already in the chest — **one uzi per bill** (200 metal + 10 HQM) and **one
  4-round 9mm batch per bill** (5 gunpowder + 10 metal). The first crafted uzi
  can be withdrawn and equipped as soon as it lands (together with whatever
  matching ammo is already in the chest); nobody waits for all members' guns
  or all members' ammo to be produced before the first member arms. Uzi chunks
  are queued before ammo chunks, and no ammo is produced beyond each unarmed
  member's 4-round target.
  When every living member is armed the ledger is cancelled and removed; a
  later unarmed member or a member with zero matching rounds re-opens the goal
  and a fresh ledger is derived. `group.armament` is durable through
  `strategy.exportState()` / restore; managers, pending scripts and roster
  registration are re-derived on the first tick after restore.
- **Unavailable ingredients never deadlock the group.** Blocked/failed bills
  and the gap reason (`raw_materials_needed`, `no_production_route`,
  `unknown_furnace`, `furnace_busy`, `waiting_for_stock`, `members_busy`, ...)
  stay visible. After a 1.5 s no-progress grace the goal is marked `stalled`,
  the armament intent ends as `stalled` (`armament_stalled` /
  `intent_stalled` events) and the group may still scout or prepare while the
  ledger keeps retrying (failed bills reopen when new knowledge appears or
  after 20 s). Any real progress (stock/armed count/active jobs changing)
  revives the goal; an automatic scout trip or raid preparation is then
  cancelled with `team_armament_priority`, the team arms first, and only then
  resumes scouting/preparing. Operator-ordered scouting and live raid/security
  intents are never pre-empted. `/strategy auto ... off` / `standdown` cancels
  the armament ledger and in-flight arm scripts but keeps armed members.
- **Peacetime fights.** `ArmamentRuntime._syncRoster` registers every armed
  living member of an armament-tracked group with the ordinary
  `TacticalRuntime` (`squadId = teamId`, `order = attack`) and keeps them
  registered. `TacticalRuntime` already engages any visible bot on a different
  non-neutral team (`WorldView.enemies`), so an armed gatherer/builder/scout
  is interrupted by `_tryDefenseInterrupt` (`tactic:defense_order`,
  `tactic:worker_interrupted`), or by real damage, and fires through the same
  `Room.botFireGun` path with the real magazine/ammo reserve and cadence.
  If the member was holding a work tool (pickaxe/axe/hammer), it is swapped
  for the carried weapon (`tactic:combat_equip`) and the old tool is restored
  (`tactic:tool_restored` / `tactic:auto_tool_restored`) **before** the
  interrupted run resumes; the worker then continues the same run/step.
  `TacticalRuntime.tickBot` now retries the resume of a paused run on later
  ticks even if its status already fell to `idle`, and releases the tick while
  a post-combat looting run owns the worker slot. An active mission keeps
  ownership of its squad's orders; after a mission finishes, an armed
  survivor's `hold` is promoted back to `attack`, and a `retreat` that has
  outlived its threat is restored to `attack`, so the next encounter is again
  a fight. Friendly fire is still excluded by the existing bot same-team ray
  filter. Idle armed members remain free for the idle-recovery home walk;
  a running low-priority home `goto` is interrupted/resumed by the same
  tactical pause path.
- **Authoritative world obstruction for bot gunfire.** Human shots still send
  the client-measured `blockedAt` cap and keep the original hit rule. Bots have
  no client, so `Room.fireGunFor` now calls
  `combat.gunWorldObstruction(room, origin, dir, spec.range)` for bot actors
  and caps range at the nearest real obstruction: opaque `wall` / `wall_window`
  pieces (same rectangle geometry and opacity rule as `WorldView._lineBlock`),
  closed `door`/`metal_door`/`armored_door` leaves (an opened leaf passes
  rounds, a doorway frame without a door is an opening), registered static
  occluders, and a terrain march with surface refinement. The replicated
  `gun:fire` still carries `maxRange`/`end`; a blocked bot miss also sets
  `worldHit`, `blockedAt` and the tracer ends on the wall/door/ground. No
  damage or `combat:hit` is produced through a wall. Human behaviour and all
  existing hit-scan tests are unchanged; the two pure-unit gun fixtures that
  place synthetic bots on a flat plane (`bot_friendly_fire_unit.js`,
  `agents_unit.js`) now give their room that same flat `heightAt`, because the
  real island terrain is ~160 m high at the origin and the new authoritative
  terrain trace correctly treats those old underground shots as blocked.
- **Combat telemetry.** Every accepted gun hit records `combat:hit`
  (`attacker`, `attackerTeam`, `target`, `targetTeam`, `weapon`, `zone`,
  `damage` (applied), `health`, `alive`, `killed`); a lethal bot hit records
  `combat:bot_killed` after `Room.dropBotLoot` with `victim`, `victimTeam`,
  `attacker`, `attackerTeam`, `weapon` and the real `dropUids`. No item or
  damage is invented by the events.
- **Post-kill looting.** `server/agents/loot.js` (`LootRuntime`) tails runtime
  events for `combat:bot_killed` (gun kills) and, only when the killer is an
  already-registered armed fighter, arrow/tool combat removals of bots
  (tool-only `DefenseRuntime` kills keep their own pause/resume ownership and
  are not hijacked). The killer is the looter; if the killer is dead or
  unavailable, a nearby living armed teammate (within 24 m) is chosen; no
  looter within the 8 s give-up window leaves the drops on the ground
  (`loot:none`, `unclaimed`). Drops are read from the real `world.drops`
  records (nearest first, max 14 per run) and only stacks that fit the
  looter's real 30-slot inventory are planned (inventory capacity simulated
  with the shared `addInventory`/`inventoryCapacity`). Pickup is the
  first-class `WorkerRunner` `pickup` step / authoritative `pickup` action:
  the looter walks to each real drop, aims and picks it up; nothing is
  teleported or removed except by that action.
- **Looting never loses the interrupted task.** If the looter's original run
  is running it is interrupted (`combat_loot`); a running low-priority
  "return home" fallback is cancelled instead (it is not a real task). The
  loot steps then run through `worker.startPriority(...)`, which parks the
  interrupted original; when the loot run finishes (done/failed/cancelled) the
  parked original is restored still interrupted and the looter's previous
  tool is already back in hand. A `TacticalRuntime`-paused fighter is resumed
  by its own retry path (`loot:resume.resumedBy = 'tactics'`,
  `tactic:worker_resumed`); a task interrupted only by looting is resumed by
  the loot runtime (`resumedBy = 'loot'`). An idle killer simply finishes the
  loot run and remains an armed, registered defender at home. Events:
  `loot:kill`, `loot:assigned`, `loot:skipped`, `loot:picked`,
  `loot:partial`, `loot:complete`, `loot:resume`, `loot:failed`, `loot:none`,
  `loot:looter_lost`, `loot:run_lost`, `loot:assign_failed`; partial loot
  reports the leftover real drop uids and the kill is marked `partial`.
- **Status surface.** `snapshotTeam()` gains `armament` (`tracked`, `complete`,
  `armed`, `total`, per-member `armed/weapon/ammo/pending`, `pending`,
  `baseComplete`/`baseReason`, `managerId`, live `bills`, `ready`, `stalled`/
  `stallReason`, `missing`, plan) and `combat` (`fighters` with weapon/order/
  status/pausedWorker/shots/hits, `kills`, `lootPickups`, `lootItems`, and
  `loot` with per-team stats, active loot runs and recent kill records).
  `describe()` appends an `Armament: a/b armed (complete|in progress|stalled:
  reason|base not complete: reason) [...]` line and, once there is anything to
  report, a `Combat: N registered fighter(s), K kill(s), P loot stack(s) / I
  item(s) looted [...]` line; `/strategy status <team>` prints them.
- **Cost/time of the real gun economy (no recipe changes).** Per member, one
  uzi = 200 metal + 10 HQM, and 4×9mm = one 9mm batch = 5 gunpowder + 10 metal.
  With the real furnace/smelting chain that is, per member: 210 metal smelted
  (3 s/item = 630 s), 10 HQM (9 s/item = 90 s), 100 sulfur (1.5 s/item = 150 s)
  and charcoal for 5 gunpowder (the smelts coproduce some; worst case 150
  charcoal = 187.5 wood ≈ 338 s of burn at 0.555 wood/s), i.e. roughly 20 min
  of single-furnace burn time before ore-slot scheduling and gathering travel.
  A four-member team with empty chests needs 800 metal (40 min), 40 HQM
  (6 min), 400 sulfur (10 min) and 600 charcoal (750 wood ≈ 22.5 min burn):
  about 78 min of furnace burn time. With chests that already hold 8×9mm each
  (the owner snapshot), only two extra 9mm chunks per team are needed, about
  63 min. Armament therefore arms members incrementally as each chunk lands,
  but the underlying gun/gunpowder economy remains expensive; changing those
  recipes/rates was explicitly out of scope for this item.
- **Verification.** New `node dbg/bot_team_combat_unit.js` — **27/27**
  deterministic Room/AgentRuntime checks: base gating (chest without furnace,
  in-progress vs complete construction site, sandbox base); full team
  armament by real chest withdraw/equip (no minting, conservation, status,
  both members registered, stays armed); real `BaseManager` craft production
  of incremental `uzi` + 4-round `9mm` chunks from chest ingredients (the
  first uzi lands while teammates are still unarmed; chest passes through 1
  uzi and a 4-round ammo chunk before completion) then withdrawal; wall / closed
  door / open door / terrain / clear-line obstruction for real bot shots
  (and human `blockedAt` semantics preserved); a whole loop where an armed
  gatherer's real `WorkerRunner` gather run is interrupted on sight of a
  hostile bot, the pickaxe is swapped for its uzi, four real shots kill the
  enemy while the enemy auto-arms its carried rifle and really wounds the
  gatherer (100→80 hp), the killer walks to the five real death drops and
  picks them all up, the original gather run is restored at the paused step
  and finishes with real stone, and the team stays armed 2/2 with kill/loot
  stats; full-backpack partial looting (only the 4 dropped 9mm rounds merge
  and fit; rock/metal/berries stay on the ground and are reported); and the
  empty-chest stall → later-stock revival that pre-empts automatic scouting
  and arms first; plus a restart check where an incomplete armament (1/2
  armed, ledger stalled) survives `Room.exportState()` → fresh `Room.restoreState()`
  with real inventories/team ownership, then rebuilds its ledger from live
  stock, revives, arms the remaining member and re-registers both fighters.
  `dbg/slice_e_unit.js` was updated only for the intentional new order:
  E2 stock 4 uzi + 16 ammo (2 uzi + 8 ammo are consumed by armament; the
  remaining 2 + 8 is the raid package) and attackers end with 2 uzi + 8 9mm
  each (armament package + withdrawn raid package); E3 delivered stock
  4 uzi + 16 ammo + 1 C4 for the same reason and waits up to 260 ticks because
  the scout must physically walk back to the chest and arm before the package
  is checked; E5 stock 2 uzi + 8 ammo so both members arm; E6 waits for the
  real red belief before snapshotting; E9c keeps 1 uzi + 8 ammo. No assertion
  was weakened or removed. `dbg/bot_friendly_fire_unit.js` and
  `dbg/agents_unit.js` only gained the flat `heightAt` fixture described above.
- **Boundaries.** Looted items stay in the looter's real inventory (no
  automatic home deposit and no second raid-loot rewrite); partial pickup
  works at stack granularity (a drop whose whole stack does not fit is left
  intact); only the first 14 nearest drops per run are planned; ammo is
  restocked when a member has zero matching rounds left, not topped up after
  every exchange; arming uses uzi by default and accepts a carried or stocked
  rifle, never a bow. Kills by unarmed/tool-only defenders are not
  auto-looted. `strategy.ownerTeams` now remembers an owner bot's team after
  that bot dies (persisted, bounded) so a base/chest built by the sole
  defender stays attributed to its team: without it, a peacetime scout killing
  the only defender orphaned the target chest and a following raid failed
  `loot_container_gone`. This also keeps a base when its builder dies.

### Bots also shoot real human players (2026-12-25, `feature/bot-player-combat`)

Owner follow-up: *"do bots shoot me/other real players too? they should"*.
Before this follow-up armed bots only selected enemy-team players through
`WorldView.enemies()`. Real humans join with no `teamId` (relation `neutral`),
so bots returned fire only after being hit (Slice D `forcedThreatId` / hit
metadata) and never acquired an unprovoked human. Now:

- **Combat-target perception.** `WorldView.hostiles()` is
  `enemies(actorId, { includeHumans: true })`: the same live, range- and
  LOS-checked scan, plus real (non-bot) players who are alive and have
  reported `player:state` (`ready === true`). Humans who share the actor's
  non-neutral team are skipped. `enemies()` and `snapshot().enemies` keep
  their original team-relation-only contract; knowledge/belief code is
  unchanged.
- **Who opens fire.** `TacticalRuntime._sees` uses `hostiles()`, so every
  registered fighter shoots visible real humans on sight: auto-team members
  after the armament goal, mission/raid/demo squad fighters and active
  defenders. `DefenseRuntime` uses `hostiles()` for sighting/active defence
  too. Unprovoked ordinary workers are unchanged: they stay non-aggressive
  until armament makes them fighters, or until real damage/a trusted callout
  starts a defence state (tool-only bots still do not attack on sight).
  Reaction delay, deterministic aim error, flinch/suppression, real
  Uzi/rifle/bow ammo and cadence, `gunWorldObstruction` for bot rounds, the
  authoritative hit, `player:hit` and human death/respawn all stay on the
  existing paths; only the target set grew.
- **Protections preserved.** Unready humans (still joining) and dead humans
  are not acquired; range, terrain, built walls and closed doors hide people
  exactly as they hide enemy-team bots. A same-team human is not targeted and
  bot gunfire still passes friendly bodies. If a human hits a bot first, the
  existing hit-driven response/`forcedThreatId` path applies even if the bot
  is not yet a registered fighter.
- **Human death is not bot death.** Killing a real player uses the normal
  human death path: the record stays in `world.players` for respawn, the HUD
  gets the replicated `gun:fire` + `serverHit` `player:hit` and enters death
  with the real cause. No bot-only `combat:bot_killed`, death drops, loot
  assignment or `/strategy` kill count is invented for humans; bots do not
  auto-loot human inventories (there are no bot death drops to pick up).
- **Verification.** New `node dbg/bot_human_combat_unit.js` — **14/14**
  deterministic checks: `hostiles()` vs `enemies()` (ready, unready, dead,
  same-team, out-of-range, neutral bot, wall occlusion); an armed registered
  fighter in a room with no enemy-team bot acquires and kills a real joined
  human who never attacked it (8 real Uzi hits, 100→86→…→2→0 HP, 8 spent
  magazine rounds, `serverHit` broadcasts, attacker blue/target neutral);
  same-team human safe; unready human ignored then killed once ready; wall
  blocks targeting until removed; and the real post-base armament path
  (ordinary auto team withdraws/equips its Uzi and registers as attack-order
  fighter first) then kills a real human in view. New
  `node dbg/bot_human_combat_browser.js` — **4/4** real-Edge checks on an
  ephemeral server: a real browser page joins neutral, the real Uzi fighter
  kills it in 8 hits, its own `__island.vitals` goes to `health 0`, `dead`,
  `deathCause 'uzi'`, the page renders the gun-firing bot, and there are zero
  console/page errors. Fixture repairs only (no assertion weakened):
  `campaign_unit.js` and `showcase_commands_unit.js` chat-only observers are
  now `ready:false` so the bot-vs-bot probes are not also live human targets;
  `agents_browser.js` clears the blue scout's unclaimed death drop before
  spawning the red gunner (a pre-existing failure on `1f220c2`: the item-9
  loot runtime assigned the newly spawned red bot the nearby drop, so the
  manual gunshot returned `busy`; now 17/17).
- **Boundaries.** Humans remain neutral in the relation model (there is no
  `/team` for humans); every bot team therefore treats a real player as a
  hostile target, including the operator. There is no safe zone, no
  faction-specific diplomacy and no bot raid targeting of human-owned bases;
  auto loot/`Combat: kills` counts remain bot-kill-only. `slice_e_browser.js`
  (not a required-suite probe, unchanged since the first Slice E work) is
  stale after item 9's armament-first order: its two-member fixture engages
  the red defender while arming and runs short of ammo for the raid package;
  it is not claimed green by this follow-up. The required Edge suite and all
  unit probes are green (see `todo-progress.md`).

### Bot owner hardening: per-bot bags, door locks, player parity and 10-bot performance (2026-12-24)

Implemented on the same `feature/bot-slice-e` branch after the owner's trial
report:

- **One real Sleeping Bag per living crew member.** `blueprintDemand` now asks
  for `max(crewSize, reservedRestSlots)` bags (30 cloth each from real hemp).
  `ConstructionRuntime` assigns a required bag slot to each crew member and
  `_matchSlot`/placement require the matching bot's ownership; extra bags are
  placed in legal free floor/bag poses chosen by `planCrewBagPoses`
  (ground-floor foundations/floors first, then roof slabs when the crew is
  bigger than the interior). The bot physically crafts/withdraws and places its
  own bag. A single builder still needs one. Mid-build restore preserves the
  extra slots/assignment.
- **Every built door gets a real Code Lock.** `blueprintDemand` adds one
  `code_lock` item per required door (100 metal = 100 metal_ore + real furnace
  fuel wood, smelted in the site furnace). After placing a door, the worker
  withdraws the real code_lock, runs the existing `lock_door` action (which
  consumes the item), locks it with the site's deterministic 4-digit
  `crewLockCode(site)`, and leaves the code lock mounted. The ledger's slot
  state includes the lock; completion requires every required door locked; a
  removed/replaced door reopens and gets re-locked. Other crew members do not
  get free authorization: every member with the site code performs the real
  `authorize_door` action at the locked door using the ordinary WorkerRunner
  path (work_crews_unit confirms all four are authorized after the door is
  locked). `/buildrequest`, `/groupbuild` and `/teambuild` now name the metal
  requirement; `/buildrequest` refuses if no known metal node is nearby.
- **Player-identical foundation height rule.** `foundationTerrainFit` mirrors
  the client's 9-sample `terrainUnder`; `foundationTopRule` accepts only:
  free placement = local terrain max + 0.3 m, or a shared/snapped top beside an
  existing same-level foundation within 4.5 m where local slope <= 0.9,
  ground max <= top - 0.02, top - local ground max <= 1.5 m and top >= local
  minimum. `resolveBlueprintLevel` computes the highest legal free foundation
  peak + 0.3 m and proves an adjacency-expanding placement order for the rest;
  bot planning (`/buildrequest`, `/groupbuild`, `/teambuild`) passes
  `playerLegal:true` and `createSite` re-checks it. Sandbox `/basegen` keeps its
  separate 4.5 m relief/deep-skirt allowance. ActionRuntime re-runs the rule at
  impact for shared/snapped tops, so deleting the neighbour during wind-up
  refuses the foundation. This removes the old bot-only "up to 4.5 m above
  local ground" shortcut.
- **No structural or deployable placement through ANY living body.** A shared
  body test (`bodyVerticalOverlap`/`bodyHitsPolys`) compares real piece
  footprint polygons/boxes and vertical bands with every living player and bot
  (including the placer). Foundations, walls/windows/doorways, floors and
  stairs all check it at wind-up and impact; deployables use the real furniture
  footprints/height and also reject the placer, with no after-the-fact
  push-out. WorkerRunner approach stances use the exact clearance/standoff so
  the crew walks to a clear ring first instead of spawning a wall on top of a
  teammate.
- **10-bot performance.** `WorldView.enemies()` used to build a complete
  8-category snapshot (all resource/tree/hemp/berry catalogs, deployables,
  LOS + wall checks, JSON clones) for every living bot every 50 ms. It is now a
  players-only live LOS scan with the same fields/distance rounding/relation;
  a neutral or no-hostile room returns the frozen empty array immediately.
  `snapshot()` now uses grid spatial indexes for all four catalogs, precomputed
  occluder plans, allocation-free line tests, squared-distance early rejects,
  no hot-path JSON clones and incremental counts; Knowledge/Discovery avoid
  double clones and cache exact route costs; perception is deterministically
  staggered (~1 Hz per bot); discovery reads live WorkerRunner state rather
  than deep-cloning botTask; DefenseRuntime has a zero-allocation no-enemy
  path and no longer ping-pongs team alerts between two allies (which had
  kept workers interrupted forever after an attacker left LOS). `isEngaged`
  reads the live tactical fighter record instead of cloning it.
  **Measured by `node --expose-gc dbg/bot_perf_unit.js --scenario=all` on the
  integrated branch** (`10 bots, 1000 trees / 300 resources / 240 hemp / 120
  berries, 16 wall pieces, real DustTerrain`, 240 ticks @ 50 ms):
  - 10 working crew bots: **20.641 -> 0.677 ms/tick mean** (~30x), p95
    **48.243 -> 2.182 ms**, p99 **52.873 -> 4.323 ms**, allocation
    **13.6 MB -> 756 KB/tick** (~18x), peak heap 155.5 -> 87.7 MB;
  - 10 idle bots: **18.262 -> 0.248 ms/tick mean**, p95 **23.274 -> 0.798 ms**;
  - armed skirmish (10 blue vs 4 red fighters): **25.19 -> 1.642 ms/tick
    mean**, p95 **45.166 -> 1.734 ms**; the remaining max tick ~259 ms is a
    one-time new-NavWorld local-graph build spike (also ~325 ms before), not
    steady-state cost. Clean vs profiled benchmark state digests match.
  The benchmark is committed as `dbg/bot_perf_unit.js` (scenarios `work`,
  `idle`, `combat` or `all`).
- **Verification.** `work_crews_unit` **11/11** now builds a 4-bot compact
  crew with **4 real bags** (3 ground + 1 roof, each owned/placed by its
  assigned bot), a **locked door** with all four crew really authorized;
  `construction_b_unit` **25/25**; new `dbg/bot_build_parity_unit.js` covers
  the player foundation rule, body overlap, per-bot bag ownership and door
  locks; `bot_perf_unit.js` passes all scenarios; `slice_e_unit` **21/21**;
  `slice_e_browser` **3/3**; full unit sweep, required real-Edge suite and
  updated `work_crews_browser` results are recorded in `todo-progress.md`.

### Bot owner-trial follow-up: coarse enemy direction, parallel bootstrap, hunger sprint and all-item world models (2026-12-24)

Implemented on `feature/bot-slice-e` after the owner's live two-team trial
(team ids `1` and `2`, four bots each, two completed compact bases 221 m apart)
and their follow-up list.

- **Coarse direction to the closest enemy base, and an end to the scout
  deadlock.** `StrategyRuntime._closestEnemyBaseHint` clusters enemy-owned world
  structures and reports only the nearest cluster's 45° compass sector
  (`N/NE/E/SE/S/SW/W/NW`, north = −Z, east = +X), target team and timestamp —
  never coordinates, distance, contents or lock state. It is owner-authorized
  cheating, recorded in `group.lastDecision` and `/strategy status` (`Enemy
  direction: closest base (team …) is roughly NW …`). With no belief, auto
  scouts sweep outward along five rays inside that sector (rings 200, 280, 380,
  500, 660, 860 m; 45° sector split into 0, ±11.25°, ±22.5°). On first partial
  contact they stop the outbound sweep and target a close observation orbit
  around the seen parts; a fresh belief at confidence ≥ 0.5 ends the scout
  intent at once. **Automatic scouts now press on when detected** — each first
  detection is still recorded (`scout_detected`, `pressOn: true`, detector id)
  but no longer cancels the trip; operator-ordered `/strategy scout` keeps its
  abort-on-detection rule. This removes the live loop where the nearest blue
  and red scouts (`bot-4` and `bot-7`, 29 m apart) saw each other every ~5 s,
  cancelled, and retried forever. The live snapshot replayed offline through
  the real room restore + real terrain now has both teams discover the other
  base and enter `prepare` (~30 s for team 2, ~80 s for team 1 because team 1's
  first contact was a single wall and needed the orbit). Also fixed a related
  bug: same-team friendly fire no longer raises a home-invasion alert or marks
  the team hostile against itself. More importantly, **bots no longer
  friendly-fire their own squad**: bot-fired gunshots and bot-owned arrows skip
  same-team bodies at hit resolution (`room.fireGunFor` passes a team predicate
  for bot actors; `combat.sweepGunRayAgainstPlayers`/`sweepArrowAgainstPlayers`
  keep their original every-body rule for humans). This fixes a trailing
  raider killing the squadmate in front of the enemy; human friendly fire is
  unchanged. `dbg/bot_friendly_fire_unit.js` (**4/4**) pins the bot gun, arrow,
  raw-sweep and human-friendly-fire cases.
- **Equipped crew members keep working while teammates finish bootstrap.** The
  old `ConstructionRuntime._dispatch` gate (`if (!_allBootstrapped(site)) return
  crew_bootstrapping`) blocked every member until all four owned Stone Axe +
  Stone Pickaxe. It is now strictly per-member: a member may take shared site
  work as soon as they personally carry their own build plan + both stone
  tools. Coupled correctness work: mixed crews plan only for ready members and
  exclude bootstrappers' reserved carried materials from planner stock; a
  member with tools but no plan first crafts their own plan; bootstrap wood/
  stone is no longer deposited into a chest (it stays in their inventory for
  their own kit, and only surplus is shared afterwards); cross-phase target
  claims stop a ready member's main gather and a bootstrapper's rock gather
  from chopping/mining the same tree/node (including via remembered
  knowledge); no kit is ever crafted or handed to another member. `/buildstatus`
  reports the mixed phase. New `dbg/bootstrap_parallel_unit.js` (**10/10**)
  proves a ready member installs a real foundation before a raw teammate
  finishes and that both still complete own bootstraps, bags and door lock.
  `work_crews_unit` W2b now asserts the real invariant (the first installer
  already owns their own kit; all four still finish exact own bootstrap stats).
- **Bots sprint while hunger is strictly above 20%.** Shared
  `shared/game-rules.js` now owns `SPRINT_SPEED_MULTIPLIER = 1.6` (the player's
  `RUN_SPEED = WALK_SPEED * 1.6`) and `SPRINT_HUNGER_PERCENT = 20`, plus
  `canSprint`/`sprintSpeed`; new `server/hunger.js` derives effective speed and
  the replicated `player.sprinting` flag per tick from real hunger. All server
  locomotion paths use it — shared `TerrainWalker` (workers, scouts, raiders,
  construction, discovery, tactics, home defence, `/walkto`), legacy
  `NavigationRuntime` and fixed authored routes. Hunger/water already drain via
  `SURVIVAL_RATES` (1/min normal, 10/min sprinting while the flag is on), so
  sprinting uses the exact player cost model with no stamina pool, no invented
  starvation damage, and the flag clears on arrival/cancel/fail/death/idle.
  Crossing 20% mid-trip slows the bot to its base pace immediately. New
  `dbg/bot_sprint_unit.js` (**29/29**) covers threshold exactness, x1.6 pace on
  every mover, sprint drain and no-starvation, mid-trip slowdown, arrival
  clearing, worker/tactics/fixed routes, restore and death. Seven old probes
  that assert walking-speed baselines pin their fixture bot to hunger 20; no
  assertion was weakened. `/navstatus` now says `is sprinting` and documents
  the 10/min sprint drain beside the walking rate.
- **Pose Editor WORLD AVATAR lists and renders every canonical item.** The old
  hard-coded five (`axe, pickaxe, bow, rifle, uzi`) lived in
  `client/stages/17b-operator.js` and as a `pose-tuner.js` fallback; live
  `BlockyPlayer` also rejected other items. Now `DustRules.holdableItemIds(ITEMS)`
  (non-clothing canonical items) derives a 38-item world list at runtime, so a
  future `ITEMS` addition appears automatically. Stage 17b drives world
  defaults/set/reset/import/export/preview/tuning from that list and exposes
  real shared held-model builders (adding Hammer, Metal/Armored Door, Sleeping
  Bag and Tool Cupboard branches; no placeholders). `BlockyPlayer.setTool`
  accepts every canonical holdable and lazily mounts the real shared model on
  the right-hand anchor through the existing `tools[id]` visibility/tuning
  path; native tools/Bow/Rifle/Uzi keep their own props. New
  `dbg/pose_tuner_world_list_unit.js` (**23/23**) proves canonical + synthetic
  new-item auto-inclusion, all 38 real builders and BlockyPlayer hold/tuning;
  `dbg/pose_tuner_all_items_probe.js` (**13/13**, isolated server) proves all 38
  selectable/rendered/edited in the real browser, synthetic future item, and
  38-id save/export/reload, with screenshots under
  `dbg/pose_tuner_all_items_shots/`. The owner override file is intercepted
  with an empty object in default-pose probes so shipped tuning cannot mask
  code defaults. Full Pose Editor behavior is documented in the Pose Editor
  section above. `pose_tuner_delete_world_probe` **37/37**,
  `operator_pose_tuner_probe` **19/19**. `pose_tuner_keyframes_probe` is
  **32/33**; its single failure is a pre-existing first-person-only gap
  (metal/armored door, sleeping bag and tool cupboard have no first-person
  viewmodel builders in stages 07/09), left un-narrowed and out of scope here.
- **Verification.** Full `dbg/*_unit.js` sweep after all changes: **61/61 probes
  exit 0, zero `FAIL` lines** (includes `slice_e_unit` **24/24**,
  `bootstrap_parallel_unit` 10/10, `bot_sprint_unit` 29/29,
  `bot_friendly_fire_unit` 4/4, `pose_tuner_world_list_unit` 23/23, `work_crews_unit` 11/11,
  `construction_b_unit` 25/25, `bot_build_parity_unit` 46/46,
  `bot_perf_unit` all checks PASS). Log:
  `.qwen/agent-integration/runs/owner-followup-final-sweep.log`. Required
  real-Edge suite on an isolated server/state (separate from owner `.dust`):
  `task1_hq_metal` **14/14**, `task2_item_models` **37/37**,
  `task3_furnace` **72/72**, `task13_multiplayer` **40/40** = **163/163**, plus
  `slice_e_browser.js` **3/3** (both raiders alive, 2 living members, real
  raid, loot deposited, chat DOM report, zero page errors). Sprint-affected
  browser probes were pinned to walking baselines where they assert fixed
  walking step bounds: `agents_browser` **17/17** (also repaired two
  pre-existing fixture drifts: fresh starter kit has no Rifle, so it grants one
  through `/give`; lethal gun hits now auto-remove a bot, so it asserts the
  documented player-leave/roster cleanup instead of a corpse),
  `nav_obstacles_browser` **LIVE_BROWSER_OK true**, `navigation_browser`
  **8/8**, `nav_interior_browser` **LIVE_BROWSER_OK true** (canonical townhouse
  required-deployable count derived instead of a stale 4). The older
  `worker_browser` and `work_chat_browser` still fail on pre-existing hardcoded
  resource positions (sulfur no longer at those coordinates); they were not
  affected by these changes and were not rewritten. `task4_sprint.js` is a
  stale player-speed probe (expects old 4.55/11 constants); untouched. Exact
  logs and the ledger entry are recorded in `todo-progress.md`.

## Persistent world state

`node server.js` persists every room's dynamic world to
`.dust/state.json` (git-ignored; override with `DUST_STATE_FILE`, alias
`DUST_STATE_PATH`, resolved from the process working directory). The static
map (terrain/scenery generation) is not stored in the state document; it is
re-created deterministically by the client. Saved dynamic data includes:
placed building pieces (full descriptors and stable ids), tree/log/resource
damage and felled/broken state, deployables (doors with lock/open state,
ladders, furnaces with full smelting state, chest/small-chest contents,
sleeping bags with server-owned name/cooldown, tool cupboards with their
server-owned `authorized` id list),
shared grounded drops, stuck/in-flight arrows, death backpacks and their
absolute expiry, chat history, the day/night clock, durable server-owned bot
actors (under `agents`) and each player's
  identity/name/position/yaw/pitch/vitals/death state, operator flag +
  explicit flag, inventory, selected hotbar slot, gun magazines and bow
  chambered arrow. Transient cosmetic effects
(shards, detached limbs, casings, muzzle effects) and an active reload
countdown are not persisted; partial reloads cancel with their reserve
intact. Mid-air thrown drops have no saved velocity and restore at the saved
transform (owner reconnect lets them settle).

- **Rooms and profiles.** State is partitioned by room name. When the last
  player leaves, the live room is evicted but its snapshot is kept in the
  store (no reset-on-empty wipe); the next join — same process or after a
  restart — hydrates it. This applies to `main` too. The room owns token-keyed
  persistent player profiles (max 500 offline profiles/room; oldest offline
  pruned first). The browser remembers its opaque token in `localStorage`
  `dust.playerToken` and a per-tab `sessionStorage` `dust.playerToken.session`
  (optional `?player=<token>` override is never stored). A second live tab
  presenting an already-online token gets its own fresh identity; a returning
  token restores the same player id/name/loadout/position. Restored dead
  players see the death screen (with their owned sleeping bags); RESPAWN gives
  the fresh Rock + Torch starter loadout while their old backpack remains
  lootable. `?name=` only names a new character — a returning profile keeps
  its latest (possibly renamed) display name. Clock/furnaces resume from saved
  values (downtime is not simulated).
- **When it saves.** Mutations schedule a debounced atomic snapshot
  (`DUST_SAVE_DEBOUNCE_MS`, default 500 ms); live room/player ticking is
  covered by a periodic autosave (`DUST_SAVE_INTERVAL_MS`, default 15000 ms);
  player leave is urgent and last-leave flushes immediately.
  `server.close()` flushes synchronously before closing; `server.dustShutdown()`
  saves, closes clients and does a final flush. The `node server.js` CLI
  handles SIGINT, SIGTERM and Windows SIGBREAK by calling `dustShutdown()` and
  exiting 0. Writes go to a same-directory temporary file, are fsynced and
  atomically renamed. `DUST_STATE_DISABLED=1` (or `createDustServer({
  persistence:false })`) keeps an in-memory-only world for test isolation.
- **Delete the state file to wipe everything dynamic.** Missing state starts
  fresh; a corrupt file is logged and ignored, then replaced by the next valid
  save. There are no backups or fallback resurrection. Deleting the file while
  a page is open resets the world on restart and the auto-reconnecting client
  clears its own old character instead of re-uploading it. `savedAt` and
  `format:'dust-state'` identify the document; the state contains bearer
  player tokens and plaintext door-lock codes, so keep `.dust/` private.
- **Schema designed for future features.** `server/persistence.js` owns
  `STATE_VERSION` (currently 3), `MIGRATIONS` (forward-only `0→1→2→3`), tolerant
  `migrateState`, and `StatePersistence`. The JSON envelope is
  `{format:'dust-state', version, savedAt, rooms:{name:{clock,trees,logs,
  resources,builds,deployables,drops,arrows,backpacks,chat,profiles,agents,...}}}`.
  Version 2's `1→2` step gives older rooms an empty `agents` roster while
  preserving all prior records and unknown fields. Version 3's `2→3` step is
  the one-time legacy starter reset: every saved profile (online or offline) is
  cleared to one Rock + one Torch with the Rock slot selected (guns/bow
  cleared; equipment kept) and the room gets `starterKitRevision`; later
  restarts at version 3 never wipe inventories again. Profiles also persist
  `operator`/`operatorExplicit`; tool cupboards persist `authorized`; sleeping
  bags persist `data.name`/`data.cooldownUntil`.
  `Room.exportState()` snapshots all dynamic collections; `Room.restoreState()`
  fills field defaults, skips invalid entries and preserves unknown fields at
  top-level, room, record, nested descriptor, profile, gun and bow levels.
  The loader refuses to overwrite a file written by a newer version
  (in-memory-only read-only mode). When adding a future dynamic feature,
  extend export/restore, bump `STATE_VERSION` and add the next migration step;
  do not reset/widen-wipe existing state or store static map data there.
- **Verification.** `node dbg/persistence_unit.js` — 25 checks: env/path,
  migrations/future/corrupt/missing/disabled files, atomic writes, complete
  Room export/restore equality incl. builds/deployables/door lock/furnace/
  chest items/drops/arrows/backpacks/chat/clock/profiles, unknown-field
  preservation, token resume/duplicate-tab, debounced save, graceful shutdown,
  WebSocket restart, empty-room stash/rehydrate, `server.close()`,
  deletion-reset, SIGINT exit0 and SIGKILL crash recovery after autosave.
  `node dbg/persistence_browser.js` — 13 checks, self-hosts an isolated server
  on port 8157 with a temporary state file: two real browsers author world
  state/chest contents and a death backpack, SIGTERM restart auto-reconnects
  and restores everything, full reload again, real RESPAWN, post-restore new
  placements get fresh ids, then deleting the file + restart wipes all
  tracked dynamic data even in the open reconnecting page. Both probes pass on
  merged primary (25/25, 13/13). Tests that run against the default port with
  the shared `main` room should use a fresh temporary `DUST_STATE_FILE` per
  run (or disable persistence for regression-only runs) so prior test runs do
  not leak into the next one.

## Verification

All `dbg/` probes import `dbg/virtual_input.js` instead of `puppeteer-core`
directly. It launches the isolated `headless: 'shell'` browser and replaces
`page.mouse` with a page-local synthetic mouse: pointer/mouse move, button,
click, drag and wheel events are dispatched as DOM events inside the page.
Pointer Lock is emulated in that page too, so the native browser lock and the
host computer's actual cursor are never touched. Running tests therefore does
not move or click the real mouse or require foreground focus. Keep new probes
on this wrapper; never call native `page.mouse`/CDP pointer input directly.

With the server running on port 8021:

```powershell
node dbg/task13_multiplayer.js
```

The probe opens several real browser clients in a private room and checks
roster/HUD, movement, avatar animations, shared resource/tree health, building
and deployable replication, server-driven furnace progress, thrown items,
fired arrows, late-join snapshots and disconnect cleanup.

The earlier single-player regression probes remain under `dbg/`:
`node dbg/task1_hq_metal.js`, `node dbg/task2_item_models.js`,
`node dbg/task3_furnace.js`.

### Base-game prerequisites probes (2026-12-23 owner-trial branch)

All browser probes take `BASE_URL` (point it at your own isolated server on a
non-8021 port with a private `DUST_STATE_FILE`; `SHOT=1` writes the named PNGs).
The two unit probes need no server.

- `node dbg/base_game_prereqs_unit.js` — **106 deterministic checks**: operator
  address normalisation/host-local defaults, explicit grant/revoke persistence
  and the operator-only slash gate, rename validation + id/token/operator/
  ownership invariance, fresh starter kit, v2→v3 migration / once-only legacy
  reset, shared tool table integer schedules and timings, Tool Cupboard
  foundation/footprint/100 m checks, authorization add/remove/clear/idempotence,
  the 50 m gate on `build:add` / `build:upgrade` / all `deploy:add` kinds /
  `deploy:pickup`, allowed destruction/C4/harvest, Hammer pickup refusals and
  return path/persistence, sleeping-bag placement/death `bags:state`/5-minute
  cooldown + 100 m same-owner propagation, random-beach validity/seeded
  RNG/obstacle avoidance/untouched cooldowns, expired availability,
  rename/give validation + transfer + reconnect/persistence. **ALL PASS 106/106.**
- `node dbg/sliceb_retrofit_unit.js` — **13 checks**: shared-tier rock/stone/
  metal tree/log/node yields + timings + `wrong_tool`, bot Tool Cupboard gate,
  `cupboard_authorize` idempotence/broadcast, bag ground/foundation placement,
  Tool Cupboard foundation-only + `authorized: []`, OBB overlap. **13/13.**
- `node dbg/gather_world_truth_unit.js` — **14 checks**: harvest targets come
  only from authoritative room.world records (never a WorldView catalog row or
  a lazy default); re-reporting a live scenery row never resets health/state;
  legacy live records get their missing position backfilled; a client-respawn
  relocation of a tree/node/hemp slot is followed at its NEW position while the
  stale spot is refused `out_of_range` with no payout; a missing record is
  null/non-target and is refused `target_gone` at prepare and impact with no
  fabricated record. **14/14.**
- `BASE_URL=... SHOT=1 node dbg/base_game_identity_browser.js` — **19 checks**:
  fresh Rock+Torch starter, ME/operator token + reload + extra-tab distinct
  player, full 36-icon catalog audit (zero flat icons, 256² RGBA PNGs), real
  Escape-menu rename validation/broadcast/reload, empty-bag death screen +
  random-beach respawn (dry shoreline, starter kit), crafting/inventory
  rendered-icon UI. PNGs: `dbg/base_game_inventory_icons.png`,
  `dbg/base_game_crafting_tools.png`, `dbg/base_game_death_random.png`.
  **19/19.**
- `BASE_URL=... SHOT=1 node dbg/base_game_tools_torch_browser.js` — **32 checks**:
  shared tool table/yield schedules/cooldowns/eligibility for rock/stone/metal
  on real trees/logs/nodes with real held-LMB swings, viewmodels + animations,
  torch always-off onboarding / RMB toggle / pooled 12 m local light / night
  tint exemption / no bow or upgrade conflicts, and remote `torchLit` + flame +
  light on a second real page. PNGs: `dbg/base_game_tools_viewmodels.png`,
  `dbg/base_game_torch_lit_night.png`,
  `dbg/base_game_torch_remote_observer.png`. **32/32.**
- `BASE_URL=... SHOT=1 node dbg/base_game_bags_cupboard_browser.js` — **72
  checks**: ground/foundation sleeping-bag placement + real 38-mesh model,
  death-list owned bags/countdown/disabled/enabled, bag respawn cooldown +
  100 m propagation + untouched far bag, random-beach button, hold-E
  Rename/Give radials + dialogs (real typed Space-containing rename, live give
  list), non-owner refusal, Tool Cupboard placement/bare-ground refusal/100 m
  spacing/E tap + radial Authorize/Deauthorize/Clear, 50 m
  build/deploy/pickup gate + client rejection rollback/refund, allowed use of
  chests inside a radius, Hammer pickup (bag, empty chest, chest-with-contents,
  Tool Cupboard, non-owner, unauthorized), reload persistence. PNGs:
  `dbg/base_game_bag_death_list.png`, `dbg/base_game_bag_radial.png`,
  `dbg/base_game_bag_rename_dialog.png`, `dbg/base_game_bag_give_list.png`,
  `dbg/base_game_cupboard_radial.png`, `dbg/base_game_cupboard_world.png`.
  **72/72.**
- `dbg/probe_kit.js` — shared legacy-kit browser fixture (explicit old
  20-stack kit for probes that are not about the starter; `LEGACY_KIT` /
  `LEGACY_KIT_NO_CLOTHES` + `grantLegacyKit(page, rows?)`). Older probes were
  updated to grant it explicitly or to assert the new starter: `task28`
  rewritten (17/17), `persistence_unit` 27/27, `persistence_browser` 13/13
  (STATE_VERSION 3/migration), `task55_model_icons_world_models` 10/10,
  `task57_chests_free_deployables` 47/47, `task1..task13` required suite
  163/163. Slice B: `node dbg/construction_b_unit.js` **25/25** (compact 1×2
  BOM/bootstrap ordering/completion/re-auth/legacy), real-Edge
  `node dbg/construction_b_browser.js` **7/7**, `base_blueprints_unit` 43/43,
  `building_tiers_unit` 38/38, `activity_slice_unit` 7/7, `production_unit`
  11/11, `actions_unit` 61/61, `worker_unit` 31/31, `chat_commands_unit` 17/17,
  `work_command_unit` 11/11, `campaign_unit` 13/13, `showcase_commands_unit`
  11/11.

Additional gameplay regressions:

- `node dbg/agents_unit.js` — 28 server/protocol checks for Phase 1 actors:
  `spawnBot`/`removeBot`, duplicate/malformed input, welcome/late-join
  replication, bounded smooth fixed-point patrol and stopping, arrows/guns
  hitting bots, authoritative bot gun/bow attacks and cadence/death rules,
  durable export/restore round-trips and tolerant loading. Self-contained, no
  game server required.
- `node dbg/agents_browser.js` — 17 real-browser checks, self-hosting an
  isolated persistence-free server on an ephemeral port. Two humans watch a
  bot patrol with the existing avatar/walk/rifle animation, an observer
  verifies smooth interpolation, a late joiner receives the same bot through
  `welcome`, real Alice rifle clicks kill it on all three clients, a bot
  gunshot drops Alice's HUD health through the normal hit path, and removal
  clears every avatar/roster row with zero page errors. `SHOT=1` writes
  `dbg/agents_patrol.png`, `dbg/agents_rifle_aim.png` and
  `dbg/agents_rifle_hit.png` for the bot roster tag, aimed shot, muzzle flash
  and wound splatter evidence.
- `node dbg/agents_demo.js` — 15 checks for the opt-in preview launcher:
  CLI/env switch parsing, first-living-player seeding, idempotence, dead-first
  update handling, no duplicate seeding after restore, looping patrol with
  smooth bounded ground-following steps, fallback ahead of an arbitrary
  player, and a real self-hosted browser showing both visible, animated bots
  in the forward view with `BOT · blue` / `BOT · red` roster rows. `SHOT=1`
  also writes the inspected first-person evidence
  `dbg/agents_demo_spawn.png`.
- `node dbg/actions_unit.js` — **60/60** self-contained deterministic Phase 2
  action-chain checks (no browser or running game server; the furnace uses the
  real Room timer for a few seconds). One bot starts with tools only and:
  equips axe/pickaxe; hits a tree twice plus a third time after crafting
  (exact 50/hit), cancels a wind-up without effects, mines real stone shares
  (71+71+72=214) and metal ore (42); crafts a Furnace using exact shared
  200 stone +100 wood over 5000 ms with a mid-craft cancel/refund; builds a
  foundation and doorway wall; places a door, consumes a code lock, is refused
  as unauthorized on another bot, then opens it as authorized; deposits and
  withdraws crafted furnace and partial stone stacks through real chest slots;
  places the chest and furnace spending real inventory; loads wood/ore, turns
  the furnace on through the ordinary Room tick, observes real metal/charcoal
  output, unloads and switches off; picks up a ground stack; dies mid-windup
  without effect; and round-trips its mutated inventory/build ids through
  save/restore. It also asserts rejection reasons, busy/cooldown, bounds,
  exact physical accounting, server-authored client events and zero leaked
  inputs/actions. This is the Phase 2 “scripted harness with no planner”.
- `SHOT=1 node dbg/actions_browser.js` — **27/27**, self-hosts an isolated
  no-disk server on an ephemeral port and drives one real Edge observer.
  Verifies the shared rule objects loaded in the browser; the bot's real axe
  swing appears in the remote avatar animation and a normal `tree:hit` adds a
  physical chop decal to the real tree; a second hit and pickaxe mining update
  actual browser rock health with sparks and exact server-only rewards; after
  the real-time craft, the remaining bot-gathered wood, stone, ore and spent
  inventory become visible built objects. The browser renders the bot's
  remote-authored foundation/wall with real geometry, floors and colliders,
  mounted animated door/code-lock hardware, physical chest contents during
  deposit/withdraw, crafted clay furnace with real fire/collider, and live
  server-driven smelting output, then empty output after unload. Observer
  inventory/vitals stay unchanged and there are zero console/page errors.
  `SHOT=1` writes four inspected evidence images:
  `dbg/agents_phase2_chop_hit.png` (observer view after the real axe decal),
  `dbg/agents_phase2_mine_hit.png` (bot at the actual stone node),
  `dbg/agents_phase2_door_open.png` (foundation, opened locked doorway wall)
  and `dbg/agents_phase2_furnace_burning.png` (completed bot-built chest,
  furnace, open door and owner name tag).
- `node dbg/navigation_unit.js` — **33/33** deterministic server-only Phase 3
  checks: shared terrain parity; baked convex CCW triangles and symmetric
  links; obstacle-circle clearance; A* route around a real oak/boulder pair
  where the straight line collides; funnel produces 3 taut corners vs 26
  polygons; 20 Hz following bounded step/heading/monotonic arrival and normal
  player:state; cancel/replace/failed goal behavior; adding a wall mid-walk
  changes only 6-ish local portal links, generation/polygon identity unchanged,
  next tick replans and steering clears the endpoint; removing the wall
  mid-detour replans back to direct; prefab hut closed/locked authorization for
  Alice vs Bob, door-state edge-only revision changes, authorized entry through
  the real opening with >0.36 m wall clearance and rounded corners; removing
  west wall opens a route, readding closes it; closing door mid-route stops
  Bob with door_blocked and no further state; reopening reaches an unoccupied
  interior goal; hill terrain separates 456 gentle walk triangles from 24
  steep slide triangles, gentle west ramp path climbs0→2 m only on walk
  polygons, east uphill fails unreachable, summit→east downhill uses slide
  polygons and descends2→0, no slide link points uphill; local steering
  refuses to penetrate an obstacle; timed equip pauses then resumes a path;
  derived polygon ids are absent from durable bot export.
- `SHOT=1 node dbg/navigation_browser.js` — **8/8**, self-hosts an isolated
  ephemeral no-disk server and opens one real Edge observer. Node and browser
  terrain samples match exactly; the live `DustTerrain` module is loaded; the
  arena uses actual nearby deterministic tree colliders/real sloping island
  heights. A direct line to the far side crosses a real tree; the baked
  walkable polygons (with tree vertices carved out) and A* funnel route take
  more corners than the obstacle-free route and clear the collider. A server
  bot follows for ~12 real seconds: ≥20 observations, bounded steps, exact
  terrain height every server sample, real clearance around both trees, many
  moving interpolated browser samples with elevation variation and low lag,
  visible idle pose at the goal, observer healthy and zero page errors.
  `SHOT=1` writes `dbg/agents_phase3_tree_detour.png`; inspected image shows
  the blue `Pathfinder` bot at mid-stride carrying its axe on the actual grassy
  sloping forest floor with name tag and roster row.
- `node dbg/chat_commands_unit.js` — **17/17** server-only `/spawnbot` and
  `/help` checks: private help without history; normal public chat preserved;
  missing/bad target aiming hint; target outside authoritative view direction,
  beyond120m, floating above surface, dead requester, underwater/ground
  mismatch rejected without actor/id consumption; success at exact terrain
  x/z with recomputed sampled y, ready alive blue axe bot id bot-1, physical
  inventory, facing spawner, ordinary player:join to both humans; exactly one
  marked Dust confirmation broadcast/logged and never the slash input;
  mixed-case command/default Scout; custom trimmed multi-word name Nova Prime;
  unknown/malformed slash commands targeted only/unlogged/no spawns; a solid
  foundation top counts as standing ground while aiming underneath it is
  refused; 64-bot cap rejects with private message; spawned bot and system
  confirmation present in durable export.
- `SHOT=1 node dbg/chat_commands_browser.js` — **10/10** with two real Edge
  pages (Alice/Bob) and an isolated no-disk ephemeral server. Actual T opens
  composer, literal `/spawnbot Scout` typing, and Enter sends and closes it.
  Camera aimed down at a real terrain point produces a strict
  ground hit (no fallback); server spawns bot-1 at that exact point and both
  pages show Scout as a visible replicated axe avatar at the position, BOT ·
  blue roster tag, Dust success system line, no errors. Second actual typed
  `/spawnbot   Nova Prime` spawns bot-2 at a new looked-at spot with trimmed
  name. Looking at sky yields strict null, no target sent, private Aim at the
  ground reply to Alice only, no bot/no Bob message. Actual `/help` private,
  ordinary typed chat still reaches both. `agents_spawnbot_chat.png` inspected:
  clear third-person observer view shows Scout facing Alice with axe and name
  tag on real grass, Bob/Alice/Scout roster and blue Dust spawned line.
- `node dbg/work_command_unit.js` — **11/11** deterministic `/work Rigin`
  checks on actual sulfur-area catalog data: no-nearby-ore private guidance
  with no mutations; real-terrain arena/catalog registration; spawned blue
  Miner with physical tools at target; provisioned foundation and 48-slot
  chest in world/messages; four-step five-hit task plus first public
  worker:task; assigned-node rejection for concurrent second worker; actual
  simulation completes 107 sulfur ore deposited, bot tools-only, node 9/14
  health/hitsTaken5; progress messages include hit counts0..4/5, gained
  values, walk remaining distance and deposit count; final done projection
  bounded/no internals; reuse same camp after completion with no rebuild;
  interrupted and cancelled projections update HUD state; removed bot absent
  from listTasks.
- `SHOT=1 node dbg/work_chat_browser.js` — **7/7** real Edge interactive
  `/work Rigin`: human beside actual sulfur field warps/aims at real terrain,
  presses T, types command, Enter. Server derives nearby actual ore/trees,
  builds arena, spawns Rigin, renders provisioned yard fixture. DOM HUD visible
  under roster as live blue card; sampled real progress shows Equipping,
  Walking with distance, Mining sulfur-50, hits0..4 of5, changing bar, gained
  ore text and Depositing sulfur_ore; final green DONE card `Work complete —
  deposited 107 sulfur_ore`,100% bar,4/4 steps. Browser node9 health/5 hits,
  rendered chest107 ore on real foundation, remote idle pickaxe bot at yard,
  observer health100/zero errors. New inspected evidence
  `dbg/agents_worker_hud_gathering.png` and
  `dbg/agents_worker_hud_complete.png` show HUD live/green and actual world.
- `node dbg/world_view_unit.js` — **22/22** deterministic server checks:
  validated resource/tree catalogs; detached sorted fresh snapshots with
  consumed health/hits/estimated remaining rewards; fallen trees only when
  requested; relationships/self; cloned actual chest contents/capacity/
  revision; cloned furnace state; door authorization without leaking code;
  mutations of returned data do not change world; timestamp/health refresh;
  opaque real built wall hides actors/chests/furnaces/doors/ores behind it;
  remembered facts retain last-seen health/position/contents/permissions and
  original timestamp rather than following hidden state; per-actor memory;
  expiry after memoryMs; fresh restoration after wall removal; closed/open
  actual door leaf occlusion; explicit `occluders`; per-query radius; injected
  terrain ridge occlusion; default shared DustTerrain; unknown actors/no
  authoritative writes.
- `node dbg/worker_unit.js` — **31/31** deterministic Room-clock checks: real
  equip + four pickaxe swings on stone-101 + return + actual chest deposit285,
  inventory/node/chest conservation, bounded real movement and replicated
  moving/swing/tool, only4 resource:hit +1 chest:set, nav/action/worker events,
  transient unattached save state, detached snapshots; malformed script
  rejections; bare-array plan/custom speed; immediate wrong_tool/no_navigation/
  unknown_resource; node vanishing while approaching cancels path/target_gone;
  node vanishing after one physical hit leaves only71 stone; natural depletion
  success with143 stone/depletedtrue; interrupt during navigation stops it and
  resumes to completion without loss; interrupt during gather wind-up cancels
  before impact and resume lands exactly2 hits; terminal cancel/removal/death;
  three bounded repeated equip cycles; linked closed gate sync no rebuild;
  initial closed door fails door_blocked; authorized openDoor recovers and goto
  enters; enemy lock fails door_locked outside; external real-door change syncs
  and an unoccupied goal succeeds.
- `SHOT=1 node dbg/worker_browser.js` — **12/12**, self-hosted no-disk server
  plus one real Edge observer. Actual deterministic ore/tree data and exact
  terrain heights from the live page seed a walkable real arena; a rendered
  foundation+48-slot chest fixture is world/deploy:add-backed. Miner starts
  with real tools only; snapshots see actual sulfur-50/yield/tree/empty chest;
  live20Hz loop samples tool/pickaxe/swing, intermediate yields21/42/64/85,
  node health14→10/hits4, return walking, deposit85 only at final step,
  server position elevation exact terrain each sample, bounded motion; browser
  node/chest/remote model/roster agree and observer healthy/no errors.
  Screenshots `dbg/agents_phase4_worker_gather.png` and
  `dbg/agents_phase4_worker_deposit.png` inspected: Miner at the yellow sulfur
  node with pickaxe, then beside the chest on its foundation in the forest.
- `node dbg/task41_bow_handle_aligned.js` — checks the lowered/rolled resting
  pose, real RMB full draw (pose/scale/string), mid-handle point lying on the
  arrow axis with zero perpendicular offset, bow plane normal antiparallel to
  arrow direction, centered handle nock and unchanged fixed arrow tip at
  camera-local (0,0,-1) / zero NDC. `SHOT=1 node dbg/task33_bow_viewmodel_depth.js`
  passes 10/10 and writes inspected `dbg/task33_bow_rest.png` and
  `dbg/task33_bow_aim.png` (compact broadside bow, arrow running from centered
  tip through the leather grip).
- `node dbg/task40_floor_walltop_snapping.js` — checks triangle-floor snapping
  to the actual aimed side of a square slab with an exact shared edge and
  committed geometry, plus square floors anchored to both long sides and both
  ends of an upper-storey wall only (wall-top height, flush boundary, selected
  ghost and committed snapshot).
- `node dbg/task39_inventory_ui_language.js` — checks computed styling of the
  inventory/hotbar, furnace workbench, backpack, code-lock keypad, options,
  death/respawn dialogs and the untouched vitals bars. `SHOT=1` also writes
  `dbg/task39_inventory_ui.png` (open transparent inventory squares).
- `node dbg/task37_radial_style_consistency.js` — verifies the shared radial
  design: building, furnace and code-lock rings/hubs have identical computed
  backgrounds and shadows; glyphs use the same reds; selected choices use the
  same red tab, white glyphs, clip polygon and shadow. Furnace and code-lock
  screenshots (`dbg/task3_radial.png`, `dbg/task3_radial_nowood.png`,
  `dbg/task35_lock_radial_locked.png`, `dbg/task35_lock_radial_unlocked.png`)
  were regenerated and inspected.
- `node dbg/task3_resource_distribution.js` — checks the island-wide ore field:
  all four kinds are alive with the shared 14-hit health, clearances and
  textured geometry; every kind occurs in every quadrant; common counts are
  balanced, high-quality stays rare, and the field reaches every 500 m radial
  band without putting nodes on beach or steep ground.
- `node dbg/task14_furnace_lag.js` — checks that equipping or placing a clay
  furnace does not stall the frame. It samples real animation-frame gaps and
  the renderer's shader-program/rendered-light counts around the first equip,
  repeated placements, and turning a furnace on/off. Furnace fire illumination
  comes from a permanent 10-light pool (the nearest burning furnaces), so
  placing or equipping a furnace never changes the point-light count.
- `node dbg/task15_escape_lock.js` — checks one-press Escape options behavior:
  normal Escape toggling, opening options when the browser consumes Escape to
  exit pointer lock, and the hidden-cursor soft-lock fallback that keeps mouse
  look live and silently reacquires real pointer lock on the next allowed
  gesture. It also verifies the cursor returns for inventory and options.
- `node dbg/task16_furnace_tab.js` — opens a real clay furnace with E, closes
  its workbench with Tab (without toggling inventory), and verifies immediate
  camera look on return. It also covers the hidden-cursor fallback when
  pointer lock is rejected on close. `SHOT=1` saves the workbench screenshot
  `dbg/task16_furnace_tab.png`.
- `node dbg/task17_prop_tops.js` — checks that clay furnaces and harvestable
  ore nodes are solid, silhouette-shaped props with walkable tops: the furnace
  side follows the pot lathe dimensions, a node uses its rendered lumpy
  triangles and horizontal hull slices, and the player can land on both tops
  from above or by holding W and jumping beside them. It also guards against
  phantom top support: spawning and walking downhill from the spawn point must
  stay on the real terrain, not on an invisible platform around distant ore
  nodes (the closest-point foot-overhang sampling is local to each prop).
- `node dbg/task8_ladder.js` — ladder placement, climbing and brief-jolt
  physics. Jumping with no movement keys is pure upward (7.5 m/s at the fresh
  tick); holding W uses the look-relative direction. Inside the zone the jolt
  is rapidly damped by the molasses (not a constant-speed push); if it exits
  immediately or after damping, the exact boundary velocity carries into
  normal gravity.
- `node dbg/task27_ladder_stack_jolt.js` — two real stacked ladder
  deployments across a two-storey wall. Samples the zone every 5 mm across
  the seam (no gaps, upper owns overlap), climbs with WASD only through both
  ladders to the top, crosses the seam with a damped Space jolt, verifies
  quick exponential decay (7.5→5.94→4.70→3.72 m/s on successive 60 Hz ticks),
  residual exit velocity into gravity, and a brief level W+Space forward jolt.
- `SHOT=1 node dbg/task18_text_chat.js` — multi-client room chat regression:
  T/focus, typing, Enter send + close/relock, Tab cancel + close/relock,
  everyone-in-room delivery with names/colors, plain-text sanitization,
  late-join history, and the hidden-cursor camera fallback on rejected
  pointer lock. `SHOT=1` writes `dbg/task18_chat_open.png` and
  `dbg/task18_chat_messages.png`.
- `SHOT=1 node dbg/task19_vitals.js` — bottom-right vitals HUD regression:
  reference-style translucent lime/blue/orange bars and icons, accessibility
  labels/values, placement clear of the hotbar, full 100 startup,
  hunger/water staying at 100 through sprinting, damage, death and respawn,
  live health damage (`damagePlayer(40)` leaves a 60% bar; invalid and
  post-death hits are ignored), the death dialog with frozen input and a free
  cursor, the real **RESPAWN** click restoring spawn/camera control, low-health
  state, and health sync for a second player and a late joiner. `SHOT=1`
  writes `dbg/task19_vitals_full.png`, `dbg/task19_vitals_damaged.png`, and
  `dbg/task19_vitals_dead.png`.
- `SHOT=1 node dbg/task20_plan_view.js` — verifies the held building-plan
  viewmodel in real placement mode (start click, then hotbar key **2**): the
  blueprint is lowered and right-shifted from its old centre pose, its actual
  rendered vertices clear an 80×80 px safe region around the crosshair, and it
  sits entirely below and right of the reticle at 1280×720, 1920×1080 and the
  reported 2560×1217 view while the placement ghost stays visible. In the
  2560×1217 view a substantial top area is visible above the placement bar and
  the blueprint stays clear of the bottom-right vitals HUD. Also covers
  switching back to the axe and re-equipping the plan. `SHOT=1` writes
  `dbg/task20_plan_build_1280.png` and `dbg/task20_plan_build_2560.png`.
- `SHOT=1 node dbg/task21_arrow_hits.js` — three-client real-input arrow
  combat regression. Alice clicks to start, presses **3**, draws with real RMB
  and releases with real LMB at Bob's rendered body and head on a verified
  clear lane. Verifies real arrows collide instead of passing through, 40
  damage body hits (100→60→20→dead), real RESPAWN click back to 100, an 80
  damage full-health headshot (100→20), lethal body hit at 20 health, blood
  splashes for shooter/observer with the stronger 56-droplet headshot burst,
  no arrow-landing sparks on player hits, server confirmation/replay and spoof
  rejection, and health sync for a late joiner. `SHOT=1` writes
  `dbg/task21_arrow_body_hit.png`, `dbg/task21_arrow_headshot.png`, and
  `dbg/task21_arrow_victim_health20.png`.
- `node dbg/task22_arrow_attachment.js` — four-client real-input regression
  for arrows embedded in players. After a real bow hit on Bob, real held **S**
  moves him over a metre and a turn rotates him in place; the arrow's
  translation and orientation follow him on the victim, shooter and observer
  clients. It also verifies the victim and player-local anchor in the server
  snapshot for late joiner Dina, and that Bob can really aim at the embedded
  arrow and press **E** to pick it up (40 → 41 arrows) with its removal synced
  to everyone. `SHOT=1` writes
  `dbg/task22_arrow_stuck_to_moved_player.png`, showing the arrow still in Bob
  after he has moved away from the original hit point.
- `node dbg/task23_radial_cursor_repeat.js` — building-radial pointer
  regression. Real clicks, **Digit2**, RMB holds, relative mouse movement and
  a real left-button placement run in headless Edge. It verifies native
  pointer lock is acquired once at start and never released (one
  `pointerlockchange` total), the opaque drawn arrow is visible at exact hub
  centre with no wedge highlighted on every opening, relative motion
  highlights and selects Wall, Square Foundation and L Stairs while staying
  locked, and the very first opening immediately after placing a foundation
  is still centred and visible. After closing, a 2500 px relative sweep turns
  the camera 5.5 radians without hitting a screen edge, and a 1500 px reverse
  sweep looks back. `SHOT=1` writes `dbg/task23_radial_cursor_center.png` and
  `dbg/task23_radial_cursor_after_place.png`; both were inspected and show
  the arrow clearly over the ring/hub at centre.
- `node dbg/task24_server_arrow_authority.js` — server-authoritative arrow hit
  registration: two real clients equip/fire a bow; a live arrow deliberately
  fired away from the target is paired with forged legacy `player:hit` reports
  from its owner and from a third client. Both reports are ignored (Bob stays
  at 100 health, with no blood, hit stats or embedded arrow) and the runtime
  no longer exposes the old client avatar raycast hit tester.
- `node dbg/task25_arrow_support_loss.js` — real bow shots into a built wall,
  deployed clay furnace, living tree trunk and Bob. Removing the wall, picking
  up the furnace, felling the tree with an axe contact, and Bob leaving the
  room each release the stuck arrow to fall and sleep on the ground. Checks
  Alice, observer Bob and late-joiner Cara plus the permanent-terrain control.
- `SHOT=1 node dbg/task26_death_backpack.js` — three-client death regression.
  Bob dies carrying controlled stacks of stone/wood/metal ore plus defaults:
  checks the hidden standing avatar, seven labeled physical limbs with real
  velocities/tumbling, all settling on the ground by ~2.5 s and vanishing at
  the ten-second limit. Checks the shared canvas bag, exact 30-slot contents,
  one-hour server timestamp, centre-reticle prompt, real **E** opening the loot
  grid, real mouse drags in both directions, live observer updates, **Take
  All** emptying and removing the bag/model everywhere, plus deterministic
  Room unit checks for dead-only creation, empty-input rejection, no duplicate
  per death and expiry-on-tick. `SHOT=1` writes
  `dbg/task26_corpse_and_backpack.png` and `dbg/task26_backpack_loot_open.png`.
- `node dbg/task28_respawn_inventory.js` — real death screen → RESPAWN click
  inventory reset: starts from the canonical defaults, customizes/depletes
  every carried category and chambers a bow arrow, dies, clicks RESPAWN and
  verifies all 30 slots exactly match fresh defaults, equipment/UI reset, the
  old backpack remains independent, template copies are independent, and a
  second customized death cycle resets completely again.
- `SHOT=1 node dbg/task29_floor_snap_aim.js` — gaze-accurate floor snap
  regression. Off-centre diagonal aim offers both valid west and north tiles
  but picks west because the reticle plane target is inside its footprint;
  on a two-tile platform aim near a valid tile attached to the other slab
  chooses that tile rather than the underfoot heading choice. Verifies live
  ghost position and the slab actually committed. `SHOT=1` writes the
  inspected `dbg/task29_floor_snap_aim.png`.
- `SHOT=1 node dbg/task30_building_shards.js` — physical building shard
  regression. Breaks real wall, elevated square floor and L-stairs pieces;
  compares the multiset of all original rendered world triangles (including
  detail meshes/materials/UVs) to the five shard meshes and requires an exact
  subset reconstruction. Verifies synchronous replacement before removal,
  per-shard velocities/spins, gravity tumbling/grounded rest, no new gameplay
  colliders/floors, 10-second removal/geometry disposal, silent debug cleanup
  and zero page errors. `SHOT=1` writes the inspected
  `dbg/task30_building_shards.png`.
- `node dbg/task31_building_stability.js` — stability/collapse regression.
  Verifies foundation100, decreasing numeric percentages, finite narrow
  vertical tower, strictly taller central column on a wider 3x3 platform,
  finite horizontal cantilever, immediate shatter of a new unstable piece
  without collateral loss of stable existing pieces, cascading removal of a
  snapped-floor subtree plus walls into 5 shards each, and complete collapse
  of an attached stack when its foundation is removed.
- `SHOT=1 node dbg/task32_floor_snap_elevated.js` — elevated-floor reticle
  regression. From below a wall-top-height two-tile platform, aims upward at
  the north-west edge tile. The real 3D view ray enters that slab volume, so it
  must beat the other valid edge tile that the legacy ground-projected aim
  distance preferred. Verifies both edge candidates are valid, the selected
  ghost is the looked-at tile (-3,-3) rather than the ground-favoured (-3,0),
  placing from the live aim commits that flush elevated slab, and zero page
  errors. `SHOT=1` writes the inspected `dbg/task32_floor_snap_elevated.png`.
- `SHOT=1 node dbg/task33_bow_viewmodel_depth.js` — bow-shape and held-tool
  depth regression. Equips the bow with real key **3**, checks all twelve parts
  are opaque depth-tested/depth-writing meshes, the old cams/hubs/pins are
  gone, and both limb centre lines are symmetric monotonic paren arcs measured
  from real tube vertices. Real RMB draw verifies the aimed bow stays visible
  while the nocked-arrow reticle overlay remains on top and centred. Real keys
  **1** and **5** verify every mesh of the held axe and pickaxe now tests and
  writes depth. `SHOT=1` writes the inspected `dbg/task33_bow_rest.png`,
  `dbg/task33_bow_aim.png`, `dbg/task33_axe.png` and
  `dbg/task33_pickaxe.png`.
- `SHOT=1 node dbg/task34_grass_softness.js` — grass back-face lighting
  regression. Renders the same frozen frame with the short-grass carpet hidden
  and visible to isolate real blade pixels against the terrain beneath them,
  then verifies the dark-underside luminance ratios are lifted and very dark
  blade pixels are gone. Checks the compiled soft-normal shader marker and
  tests real tall-grass detail pixels the same way, including all three tall
  variants' materials. `SHOT=1` writes the inspected
  `dbg/task34_short_grass.png` and `dbg/task34_tall_grass.png`.
- `SHOT=1 node dbg/task35_code_lock.js` — three-client real-input door code-lock
  regression. Verifies the default three locks/icon/hotbar, real hotbar ghost
  snapping and LMB placement on a real door, hinge parenting and moving with
  the opened door, green/red lamp states, full-screen blurred keypad only,
  real keyboard and on-screen-click code entry, creator authorization, door
  open/close without re-entry, wrong-code server damage 100→90 plus flashing
  zap visible to all clients, multiple-player authorization, unauthorized
  radial denial, locked/unlocked Hold-E radials with all icons, dynamic
  Open/Close labels, knock replication, unlock clearing code/auth, Lock opening
  the SET CODE modal, re-keying, Remove Lock pickup/removal and ordinary door
  behavior afterwards. `SHOT=1` writes the inspected `dbg/task35_*.png`
  captures: ghost, clean unlocked/locked hardware, set/authorize/wrong-code
  numpads, electrical zap, open authorized door, and both radial menus.
- `SHOT=1 node dbg/task42_guns.js` — local firearm regression (43 checks):
  parses both authored GLBs and checks their mesh/triangle/material/texture
  counts; loads the transparent 512 px icon PNGs in the browser, checks real
  alpha and model-colour pixels and the starter slots; uses real inventory
  drags to hotbar slots, real hotbar keys and real mouse buttons; checks the
  fitted hip poses/lenses, centre-drawn gun-only reticle, no ADS, Rifle
  semi-auto spacing, Uzi10/s full-auto cadence,16/30-round magazines, manual
  one-second R reloads, dry pulls that never auto-reload or consume reserve,
  numeric loaded-round badges, fixed vertical/random lateral
  recoil that eases and persists, the viewmodel spring, additive flash,
  smoke, gravity/tumble/ground-contact-removal for brass casings at 60 Hz,
  128-stack splitting, real world drops resting on terrain, dropping the held
  gun without a ghost viewmodel, and fresh respawn reset. `SHOT=1` writes the
  inspected captures `task42_inventory_guns.png`, `task42_rifle_viewmodel.png`,
  `task42_rifle_firing.png`, `task42_uzi_viewmodel.png`,
  `task42_uzi_firing.png` and `task42_gun_drops.png`.
- `SHOT=1 node dbg/task43_gun_combat.js` — three-client multiplayer hitscan
  regression (25 checks): real Rifle and Uzi clicks and Uzi held LMB at a
  verified clear lane; body/head values 20/50 and 14/25; miss consumes ammo
  but deals no damage; 16/30 magazine accounting; server-confirmed health and
  HUD/roster sync; lethal clamp/death cause/RESPAWN; exact reuse of the arrow
  body 24-droplet and headshot 56-droplet bursts on shooter and observer with
  no victim self-splatter; bow-only stats unpolluted; observer/forged
  `gun:fire`, legacy `player:hit`, wrong held weapon and named target/damage
  payload fields cannot hurt Bob. `SHOT=1` writes the inspected
  `task43_rifle_body_hit.png` and `task43_uzi_auto_fire.png` captures (live
  blood, smoke, muzzle flash and ejected brass).
- `SHOT=1 node dbg/task44_gun_audio_tracers.js` — authored audio and
  first-person tracer regression (15 checks): verifies the tracked WAV
  identities, real WebAudio decode of both 3 s stereo buffers, actual local
  Rifle/Uzi shot source selection and gain, many actual shots with unique
  bounded pitch rates, the complete distance gain/cutoff/filter threshold
  curve, and a deterministic 240 Hz local tracer: true GLB muzzle origin,
  white line geometry, ~3 m head advance per 1/240 s (720 m/s), finite trail,
  endpoint arrival/fade/disposal, no errors. `SHOT=1` writes the inspected
  `task44_rifle_tracer.png` (bright white streak leaving the muzzle on a real
  shot).
- `SHOT=1 node dbg/task45_remote_gun_feedback.js` — two-client remote-gun
  regression (20 checks): observer Bob sees Alice holding the real full Rifle
  GLB in third person (496 parts /73,720 triangles, real authored muzzle
  marker) and then Uzi (340/63,324); replicated misses start springs/visible
  recoil, third-person world muzzle flashes, and white tracers; both return
  to rest; Bob’s actual WebAudio events use rifle.wav then uzi.wav with
  independently varied rates; real end-to-end shots at ~78 m, ~170 m and
  ~270 m prove lower gain at distance, no lowpass node through 100 m, then a
  real `lowpass` BiquadFilter with progressively lower cutoff and quieter
  gain farther away. `SHOT=1` writes inspected third-person captures
  `task45_remote_rifle_fire.png` and `task45_remote_uzi_fire.png` (visible
  held gun, world flash and white tracer).
- `SHOT=1 node dbg/task46_gun_tuning_impact_sparks.js` — tuning and local
  impact-spark regression (15 checks): client/server Rifle300 ms and Uzi100 ms
  tables; a real Rifle ground shot emits16 sparks, real scene children moving
  above the server-confirmed landing; they burn out and are removed; a sky
  miss makes none; the actual Uzi pose is0.028 m lower and emits10 sparks at
  its own landing; real walking, real sprinting and real relative mouse
  movement for both guns confirm actual viewmodel position/rotation offsets
  equal38% locomotion sway and32% look-lag response rather than merely a
  changed idle pose. `SHOT=1` writes inspected
  `task46_rifle_ground_sparks.png` and `task46_uzi_lower_viewmodel.png`.
- `SHOT=1 node dbg/task47_bullet_impact_sparks_multiplayer.js` — two-client
  replicated-sparks regression (7 checks): observer Bob spawns a16-particle
  burst at Alice's replicated solid-world landing endpoint; shooter and
  observer landings coincide within server rounding and each pool clears
  naturally; a player hit still applies normal damage/blood and sparks once
  per client at the exact server hitPoint (no player:hit or self-echo
  duplication). `SHOT=1` writes inspected
  `task47_observer_impact_sparks.png` (Bob sees sparks on the ground where
  Alice's round landed).
- `SHOT=1 node dbg/task48_recoil_flash_night_viewmodels.js` — recoil, flash
  and viewmodel darkness regression (16 checks): exact3x client camera/view
  spring constants and unchanged timing; runtime same-clock old-vs-new shot
  measures viewmodel peak kick/velocity and applied camera rise at3.00x;
  actual spawned local core/tongue sprite scales show doubled base sizes and
  unchanged life/count/smoke; all12 supported held models plus bow overlay
  have every cloned material tinted at deep night to24/28/38% channels with
  mean luminance around0.27–0.28x day, then restored exactly at daytime.
  `SHOT=1` writes `task48_day_*.png` / `task48_night_*.png` for axe, bow,
  Rifle, Uzi; committed inspected comparison is
  `task48_viewmodels_day_night.png`.
- `SHOT=1 node dbg/task49_remote_recoil_flash.js` — two-client observer
  intensity regression (7 checks): actual replicated shots produce world
  flash cores at exactly doubled .64/.47 base sizes with larger animated
  tongues; remote first8ms spring kick is exactly triple the old value
  (rifle .473088→1.419264; Uzi .305536→.916608), full peaks rise to
  ~2.322 Rifle/~1.50 Uzi, anchors kick back/up and muzzle pitches up, then
  settle exactly to rest. `SHOT=1` writes inspected
  `task49_remote_rifle_recoil_flash.png` and
  `task49_remote_uzi_recoil_flash.png`.
- `SHOT=1 node dbg/task50_manual_reload_hotbar.js` — manual-reload/HUD
  regression (15 checks): no printed1–6 `.num` nodes; hotbar Rifle/Uzi show
  plain loaded counts16/30, decrement live, become warm-red0 when empty.
  Real held Uzi fires exactly30 then dry-clicks with no auto reload/reserve
  change; R starts a centered76px circular pie over that gun tile. Exact
  game-time stepping confirms full gold disc at0ms,25%→90° removed,50% steps,
  87.5%→315° removed/45° gold remains, and1000ms hides it, badge0→30, moves
 30 reserve rounds and records duration1000ms. Trigger pulls/R repeats during
  loading cannot fire or restart it. Real empty Rifle completes in~0.99s and
  transfers16 reserve rounds, with no effect from R when full. Captures:
  `task50_ammo_badges.png`, `task50_reload_start.png`,
  `task50_reload_quarter.png`, `task50_reload_almost.png`,
  `task50_reload_complete.png`.

## Night visibility of high-quality metal ore

The polished high-quality ore keeps its bright silver studio reflections and
clearcoat during daylight, but those lighting-independent contributions fade
with the world's `worldNightAmount`: at deep night the studio environment,
emissive self-fill and clearcoat are zero and the material becomes a rough,
low-metal matte rock under the same moon/hemisphere lights as ordinary nodes.
Sunrise restores the original values exactly. The material is shared by every
high-quality node and its dropped/held ore model, while stone, metal and sulfur
materials are unchanged. Regression: `SHOT=1 node dbg/task67_hq_night.js` passes
**8/8**, measuring actual frozen-frame ore pixels: daytime mean luminance
187.53 -> midnight 20.01 (about -89%), no brighter than an ordinary stone
boulder at the same midnight (25.39). Inspected screenshots:
`dbg/task67_hq_day.png`, `dbg/task67_hq_night.png`, `dbg/task67_stone_night.png`.

## Remote-player airborne pose

Remote avatars keep a persistent airborne blend while `onGround` is false. The
jump tuck (legs +0.36/-0.30 rad, arms -0.42/-0.32 rad and ±0.34 rad out, bob
0.025 m) now accumulates over successive frames at high frame rates and eases
back to the grounded stride after landing, instead of restarting each frame at
a tiny fraction. `node dbg/player_airborne_pose.js` is the deterministic
regression (8/8); `node dbg/task13_multiplayer.js` observes the real replicated
jump pose across rendered frames and waits for replicated node/tree outcomes
rather than fixed-delay samples (40/40).

## Giving items: `/give [item] [amount]`

Open chat with **T** and type `/give cloth 5000` (or use an item's display
name, such as `/give High Quality Metal 4321`). Item ids and display names are
case-insensitive; spaces, underscores and hyphens are interchangeable for
matching. With no amount, one is given. The amount must be a positive whole
number representable exactly by JavaScript (up to `Number.MAX_SAFE_INTEGER`,
9007199254740991). This is an explicit sandbox command: it bypasses the normal
1000-item stack cap for every catalog entry, including tools/guns and limited
ammunition. Ordinary crafting, harvesting, furnace/chest/death-bag storage
limits remain unchanged.

The server owns the grant: it resolves the real catalog item and amount,
updates the requesting player's persistent profile, and sends a private
`inventory:grant` with the final slot/count plus a Dust confirmation. An
existing stack of that item grows in place; otherwise an empty hotbar slot is
preferred, then the first empty upper slot. A full inventory or unknown item
or invalid amount is refused privately and changes nothing. Reloading/rejoining
restores the exact oversized stack. The inventory count stays readable on the
tile (long counts shrink only their own font).

While the composer contains `/give ` followed by a partial item id at the end,
the matching item's untyped remainder is drawn inline in muted grey immediately
after the white text the player typed: `/give clo` shows `th` in grey, forming
`/give cloth`. Unknown prefixes, a complete id, or text after the item name
show no ghost. The actual input value is never changed, so Enter sends exactly
what was typed. This is a visual validity hint, not an automatic insertion.

Regression: `SHOT=1 node dbg/task68_give_command.js` passes **18/18** — unit
authority for every catalog item at oversized counts, exact safe-integer
maximum and overflow refusal, full-pack refusals and merge behavior, loadout
acceptance/export/restore, plus a real Edge chat test (`/give clo` grey `th`,
unknown/exact/amount hiding, `/give cloth 5000` -> real stack/UI, second
995000 -> 1,000,000, display-name High Quality Metal 4321, Arrow 40 -> 5040,
invalid reply, reload preserves exact oversized stacks, zero page errors).
Inspected screenshots: `dbg/task68_give_autocomplete.png` (white `/give clo`
and grey `th` in the open composer) and `dbg/task68_give_inventory.png` (the
open inventory with Cloth x1000000, High Quality Metal x4321 and Arrow x5040).

## Day/night cycle: 45-minute day + 15-minute night (one shared clock)

`shared/day-cycle.js` is the single source of truth for the cycle, loaded in the
browser boot manifest before the sky stage and `require()`d by `server/config.js`
(`DAY_LENGTH`), the authoritative `Room.tick` and `server/commands.js`. The sky
mapping is unchanged: `timeOfDay` `0` = sunrise, `0.25` = noon (sun elevation
+1), `0.5` = sunset, `0.75` = midnight (sun elevation −1), with the sun/moon
arc, dusk warmth, star fade, lighting, fog and night dimming computed exactly as
before from that phase. What changed is the **clock rate**, so the sun is up for
45 minutes and down for 15 in a 60-minute (3600 s) cycle:

| phase `timeOfDay` | sun | real seconds | phase rate |
| --- | --- | --- | --- |
| `[0, 0.5)` sunrise → sunset (day / light half) | above horizon | **2700 s = 45 min** | `1/5400` per second |
| `[0.5, 1)` sunset → sunrise (night / dark half) | below horizon | **900 s = 15 min** | `1/1800` per second |

Day fraction = 0.75, night fraction = 0.25, full cycle = 2700 + 900 = 3600 s.
`DAY_LENGTH = 3600`, `DAYTIME_SECONDS = 2700`, `NIGHTTIME_SECONDS = 900`,
`DAY_RATE = 1/5400`, `NIGHT_RATE = 1/1800`; noon is the middle of the 45-minute
day and midnight the middle of the 15-minute night. `advanceTimeOfDay(t, dt)`
integrates the two rates exactly across sunrise/sunset (no jump at the boundary,
no drift over cycles) and both the client `updateSky` and `Room.tick` call it.
Because the phase→sky mapping is untouched, every existing `setDayTime(t)`
probe/screenshot keeps the lighting it had; only wall-clock timing changed.
(`/night` at midnight leaves ~7.5 min of dark before sunrise; `/day` at noon
leaves ~22.5 min of light before sunset.)

The chat commands are unchanged in meaning: while alive or dead, any player can
type `/day` or `/night` in chat. `/day` jumps the room's authoritative clock to
true noon (`timeOfDay = 0.25`, the middle of the 45-minute light half) and
`/night` to true midnight (`0.75`, the middle of the 15-minute dark half). The
room immediately broadcasts a `clock` update to every connected client; the
sun/moon, sky/fog/stars, lights, terrain dimming and dark viewmodels follow it
within the next frame. The requester gets a private Dust confirmation
(`Time set to day (noon). Daytime lasts 45 minutes.` or `Time set to night
(midnight). Nighttime lasts 15 minutes.`). The normal cycle keeps advancing
from the new time at the rate of the half it is in and the value is persisted
with the room clock. Both commands are listed by `/help` with the 45/15-minute
halves.

- `node dbg/day_cycle_unit.js` passes **15/15**: constants/rates, landmark
  elevations, `[0, 0.5)` day boundary, exact 2700 s/900 s halves and wrap,
  integration across sunset/sunrise and through midnight, a simulated 3600 s
  cycle (2700 s light / 900 s dark), three irregular-dt cycles with no drift,
  `/day`/`/night` + help text, `Room.tick` at both rates, persistence/resume
  and the client/server wiring (both call the shared advance; config reads the
  shared `DAY_LENGTH`; no old 600 s constant remains).
- `BASE_URL=http://localhost:8021 node dbg/task2_day.js` passes **5/5**: client
  `dayLength === 3600`/cycle constants, measured client sky rate
  `1/5400`/s in the light half and `1/1800`/s in the dark half, and noon bright
  / midnight dark with the new `isDaytime` flag.
- `SHOT=1 node dbg/task69_day_night_commands.js` passes **12/12**:
  authoritative Room broadcasts/refusals, export/restore, `/help`, and two real
  Edge clients (one sends `/day` then `/night`, the other sees each shared
  change and later sends `/day` itself). Day renders brightness/night factor 0
  with bright sky; night renders darkness factor 1 with the starfield; after
  `/day` 0.9 s adds `0.00017` (light-half rate) and after `/night` 1.2 s adds
  `0.00067` (night-half rate) instead of the old uniform `1/600` per second.
  Inspected screenshots: `dbg/task69_day_command.png` (sunny island with
  `Dust Time set to day (noon).`) and `dbg/task69_night_command.png` (same view
  under stars with both Dust confirmations).
- `dbg/task13_multiplayer.js`'s shared-clock assertion was updated to the
  night-half rate for `setDayTime(0.72)` (~`1/1800`/s, 1.15 s adds ~`0.00064`).
- `dbg/task2_day.js` header updated from the old 600 s / 5+5 min assumption.

## World interactions verification (two-sided locks, no container reach through walls)

- **Two-sided code locks** (`client/stages/13-deployables.js`):
  `SHOT=1 node dbg/code_lock_both_sides_browser.js` on an isolated server passes
  **19/19** with three real Edge clients (Alice outside, Bob and Cara inside a
  3×3 room with a door in its south doorway):
  - one LMB-placed lock creates `lockModel` (outside, side −1) and
    `lockModelBack` (inside, side +1, yaw +π) on the same hinge pivot, 0.154 m
    apart across the 0.09 m leaf, both facing outward with board/keypad/two
    lamps/zap mesh; one `door.lock`, one `lockedDoors` entry, one item consumed;
  - unlocked green and locked red states show on both models on every client;
    A sets `1234` through the real outside keypad; Bob (unauthorized, inside)
    aims at the inside duplicate (`underCrosshair` side +1), gets the
    authorize keypad on E, enters wrong codes from inside: the server deals
    10 damage each and the zap arcs on **both models on all three clients**;
    correct `1234` authorizes Bob on the single shared lock;
  - Bob's hold-E radial from the inside shows Unlock / Open Door / Knock; his
    E toggles the locked door open/closed without a keypad, both hardware
    models riding the leaf; no page errors.
  - Inspected screenshots: `dbg/world_lock_front_locked.png` (outside face,
    keypad + red lamp on, green off), `dbg/world_lock_back_locked.png` (inside
    face, same hardware, red lamp on), `dbg/world_lock_front_zap.png` (arc on
    the outside primary while Bob types a wrong code inside),
    `dbg/world_lock_back_zap.png` (Cara's unblurred inside view of the
    duplicate arcing), `dbg/world_lock_back_wrongcode.png` (Bob's blurred
    authorize keypad + WRONG CODE −10 HEALTH), and
    `dbg/world_lock_back_radial.png` (inside hold-E radial).
- **No container use through walls** (`shared/container-access.js`,
  `Room.containerAccess`, `chest:set`/`furnace:set` gates,
  `client/stages/13-deployables.js`, `17-loop-multiplayer.js`
  `container:rejected` rollback + publish guards):
  `SHOT=1 BASE_URL=http://localhost:8124 node dbg/container_access_browser.js`
  passes **21/21** with two real Edge clients (Alice in/around a 3×3 room with
  a closed south door, a chest and a furnace inside; Bob as remote observer):
  - in-room aim resolves the chest and real E opens its sidebar; dragging 17
    wood in is accepted and the observer converges on `{wood:17}`; walking
    behind the north wall auto-closes the panel with `Build Lost line of sight
    to the container.`;
  - outside the solid north wall, aiming exactly at the chest centre gives
    `chestUnderCrosshair() === null`, E opens nothing, and a raw `chest:set`
    (with an optimistic local overwrite) is refused `container:rejected`
    `occluded`/`wall`; the local edit rolls back to `{wood:17}` and the
    observer is untouched;
  - outside the closed south door the crosshair is null and a raw `chest:set`
    is refused `occluded`/`closed_door`, rolled back; a real E there opens the
    door itself (never the hidden chest). With the door open through that same
    real E, the chest resolves through the doorway, E opens it from outside and
    the door stays open; closing the door seals it again;
  - the same through-wall denial holds for the furnace: `furnaceUnderCrosshair`
    null, E tap does nothing, raw `furnace:set` refused `occluded`/`wall` with
    the optimistic on/50-wood edit rolled back to off/0; in-room E tap opens the
    furnace sidebar, 17 wood deposits, the power toggle is accepted/replicated
    (on, fuel ~16.7 and ticking), walking behind the wall auto-closes the panel,
    and a raw off/0 write from outside is refused while the burning stock
    survives on both clients. No page errors.
  - Inspected screenshots: `dbg/world_chest_through_wall.png` (crosshair on the
    opaque outside wall, no chest UI, lost-LOS notice),
    `dbg/world_chest_in_room.png` (real chest sidebar inside the room, 17 wood,
    lid up), `dbg/world_chest_through_doorway.png` (chest visible and resolved
    through the really-open doorway), `dbg/world_furnace_through_wall.png`
    (opaque wall, no furnace UI, denial notices) and
    `dbg/world_furnace_in_room.png` (open burning furnace sidebar, fuel 16,
    Turn Off).
  - Existing behaviour kept: `task35_code_lock.js` **40/40**, `task57_chests_free_deployables.js`
    **47/47** (small-chest UI stance moved into its own walled room; large
    chest reopen after returning to room A), `task69_day_night_commands.js`
    **12/12**, `task2_day.js` **5/5** on the isolated server; deterministic
    `day_cycle_unit.js` **15/15**, `container_access_unit.js` **47/47**,
    `persistence_unit.js` **27/27**, `base_game_prereqs_unit.js` **106/106**,
    `actions_unit.js` **61/61**, `worker_unit.js` **31/31**,
    `chat_commands_unit.js` **17/17**.
  - Known limits: `door:set`, code-lock operations and Hammer `deploy:pickup`
    keep their existing validation (pickup is owner-only, empty-only and
    already reach/facing/cupboard gated) and are not line-of-sight gated by
    this change; chest/furnace edits are whole-container writes validated by
    reach+LOS and the existing sanitizers, not per-drag transactions; the
    client's carried inventory remains client-owned as before, so a
    server-rejected write rolls the container back but the rare legitimate
    race (an edit sent in the same frame the player loses access) can leave the
    local carried stack out of step until the next loadout sync.
  - Adjacent-suite note (not caused by items 1–3): `node dbg/task3_furnace.js`
    on the shared tree scored **69/72**; the failing group is the wall-block
    preview check and its second-spot follow-up. The fixture's observer
    foundation landed EAST of the main foundation (`obs = main + (3,0)`), so
    the newly placed east wall sits between the player and the aimed floor
    points and `freeFurnitureCandidateForRay` correctly returns no preview
    (`wallPrev/secondPrev = null`). That is a task-8 stepped-foundation
    placement side-effect on the probe's fixture assumption, not container
    access; owner should either pick a non-east observer stance in the probe or
    place the test wall away from the observer.

## Held-item depth contract (chests and bandage)

The held **Chest**, **Small Chest** and **Bandage** are solid overlapping
multi-part objects, so their parts now use the same depth-buffer viewmodel
contract as the held tools: `material.depthTest=true`, `material.depthWrite=true`,
cloned per equipped model, all on the normal solid render order. A nearer face
therefore always hides geometry behind it; later-drawn rear shapes cannot paint
over the front. Every opaque mesh built for a non-firearm held model now has
`userData.vmDepthTest=true` (chest boxes and rope handles included). The
regression covers all 15 non-firearm models and would fail if a future solid
part forgets this flag.

The bandage had a second geometry bug: its builder multiplied part positions by
the viewmodel scale while also scaling the whole group, effectively applying
the scale twice to positions. That embedded the red-cross badge and wrap ridges
inside the larger outer roll; once depth was working correctly, the roll hid
the badge. Positions are now in the same local units as geometry and scaled
once by the group. The gauze ridges wrap the roll surface and the full red cross
badge sits visibly in front.

`SHOT=1 node dbg/task70_held_item_depth.js` passes **9/9** with real WebGL
frame readback: Chest 57/57 meshes, Small Chest 35/35 and Bandage 8/8 are
depth-writing opaque materials. Re-creating the old painter-order state on a
frozen frame changes 27,113 Chest pixels, 10,018 Small Chest pixels and 16,371
Bandage pixels; restoring depth reproduces the correct frame exactly. The
depth-correct pixel at the red badge centre is (82,21,21) and counts as red,
whereas the painter-order frame there is (103,70,65) with thousands fewer red
pixels. Inspected captures: `dbg/task70_chest_held.png` (iron-banded trunk
with front boards/latch cleanly in front), `dbg/task70_small_chest_held.png`
(warm banded crate front unobstructed), and `dbg/task70_bandage_held.png`
(gauze roll with intact front red cross and ridges behind it).

## Berries restore water and food equally

One completed berry eat restores **+5 hunger and +5 water**, using the equal
`BERRY_HUNGER_RESTORE = 5` and `BERRY_WATER_RESTORE = 5` values in shared
game rules. Each bar is applied independently and clamped at 100: with food 90
and water 80, one berry at completion shows food about 95 and water about 85
and both HUD bars move. At the cap, only the missing amount is actually added
(for example 98 food/+2, 99 water/+1) while both still attempt the same +5.
The timer, single physical berry consumption, early-cancel/no-consume rules
and reload-pie animation are unchanged.

Online, the authoritative `player:eat` room action consumes the stored berry,
raises both `p.hunger` and `p.water`, and broadcasts `player:fed` with both
values (plus `amount`/`appliedWater`) and updated player state. Both the owner
and observers adopt increases to either bar from that event; normal owner state
packets still cannot roll back a drain. Both vitals persist through
export/restore. Client diagnostics:
`window.__island.berriesFood` exposes `restore:5`, `waterRestore:5`,
`stats.restored`, `stats.waterRestored`, and `lastResult` containing both
`hunger`/`water` and both restored deltas.

Verification: `node dbg/task71_berry_restore_equal.js` passes **8/8** (shared
constants; authoritative Room +5/+5 from 87.6/91.4 to 92.6/96.4, exact one
berry consumed, independent caps at 100, empty-stack refusal, export/restore;
real Edge held-berry LMB: food about90→95 and water80→85 with both HUD bars and
equal local stats; real second client observer sees both rises). The existing
real pick/timer/visual checks in `node dbg/task62_berries.js` were updated to
expect the new requested behavior and pass **14/14**; `node
dbg/task63_survival_rates.js` now checks +5 to both online and passes
**12/12**. No starvation/dehydration damage or separate drinking action was
added.

## Berry distance LOD cutoff

Berries exist only on the detailed 3D bush models. Once the shared
`BILLBOARD_DIST` (**300 m**, the same swap distance used for trees and the
detailed/billboard ground foliage), the berry `InstancedMesh` must not draw
through or over the far bush sprite. Its material now patches
`#include <project_vertex>` to collapse all vertices of a fruit instance to a
zero-area point when its owning bush is beyond 300 m; normal berries at or
inside 300 m use the unchanged lit red material, and picked slices keep their
zero matrices. The check is GPU-side (no per-frame CPU scan of 70,440 slices)
and all instances still share the one instanced draw.

Each berry carries a per-instance `aBerryBushOrigin` attribute holding its
parent bush's instance origin. The cutoff is measured from that origin, not
the berry's own surface position: otherwise fruit nearer the camera by up to
the bush radius would continue drawing for a short band after its bush had
already become a billboard. `window.__island.berries.lodDistance` reports 300.

`SHOT=1 node dbg/task72_berry_lod_cutoff.js` passes **6/6** using actual
WebGL frames from a telephoto camera aimed at a berry-bearing bush at the
boundary. At bush distances 299.5 m and 300.0 m, toggling berry visibility
changes 145 and 144 significant pixels with +106/+102 red pixels in a compact
fruit region. At 300.5 m, 301 m and 400 m it changes no significant/red pixels;
the 300.5 m frame differs only by seven single-level antialias rounding samples
and has identical red pixel count with berries shown or hidden. Compiled
program contains `DUST_BERRY_LOD_CUTOFF`, and the prior fog clamp is preserved.
Inspected magnified captures: `dbg/task72_berries_before_cutoff.png` (detailed
green bush with red fruit just inside the cutoff) and
`dbg/task72_berries_after_cutoff.png` (same view just beyond: just the far
foliage billboard, no floating red berries). Existing berry pickup/timer and
restoration probes `task62_berries.js` 14/14 and `task71_berry_restore_equal.js`
8/8 still pass.

## Player-facing deployable placement previews

Every deployable placed freely on a flat foundation/floor now uses the same
player-relative default orientation as the clay furnace. **Chest**, **Small
Chest** and **Furnace** previews compute
`baseYaw = atan2(player.x - aimed.x, player.z - aimed.z)`, so local +Z (the
chest latch/front or furnace firebox) points toward the player from any side of
the slab. Orbiting a foundation turns the preview with the player instead of
leaving it at a fixed world angle. This lives in the shared
`freeFurnitureCandidateForRay` path, so every furniture kind supported there
uses the same rule. **R** still calls the normal held-deployable rotation path
and adds one 90° quarter turn to the displayed preview, ghost and subsequent
placed record/group; four presses return to facing the player. The held item's
pose and collision/footprint validation are unchanged.

`SHOT=1 node dbg/task73_deployable_facing.js` passes **9/9** in real Edge:
Chest, Small Chest and Furnace each produce a valid preview facing the player
from all eight surrounding bearings (0°,45°,90°,…,315°); ghost forward dotted
with the horizontal player direction is 1.0, and the eight default yaws are
distinct. Real R key turns each preview +90° per press, ghost follows, and the
actual placed Chest matches the rotated facing yaw. Inspected captures:
`dbg/task73_chest_facing_player.png`,
`dbg/task73_small_chest_facing_player.png`,
`dbg/task73_furnace_facing_player.png`. The older `task57_chests_free_deployables.js`
room-fit/UI/storage regression was updated to hold its observer on controlled
bearings (via existing noclip) so its absolute geometry assertions remain
meaningful; it passes **47/47**.

## Building tiers, hammer upgrades and door family (owner trial, 2026-12-22)

This section supersedes the old `BUILD_COSTS` / global C4 paragraphs above. The single authoritative building manifest is `shared/building-pieces.js` (loaded by `client/boot.js` after `shared/game-rules.js` and required by server modules). It owns the 10 structural piece ids, cost multipliers, four tier definitions, base costs, C4 thresholds, the door-family predicate/thresholds and visual builder keys; `shared/game-rules.js` no longer exports `BUILD_COSTS`, `C4_BUILD_DAMAGE` or `C4_DOOR_DAMAGE`.

- **Tiers and costs.** `wood`, `stone`, `metal`, `high_quality_metal` (display Wood, Stone, Metal, High Quality Metal). Base cost is paid in the same raw resource: Wood 200 wood, Stone 300 stone, Metal 200 metal, High Quality Metal 20 high_quality_metal, multiplied by the piece multiplier (`foundation_sq`/`wall` 1x, `foundation_tri`/`floor_sq`/`wall_window`/`wall_doorway`/`stairs`/`l_stairs`/`u_stairs` 0.5x, `floor_tri` 0.25x; any unspecified future piece defaults to 0.5x). Examples: foundation or wall Wood 200 / Stone 300 / Metal 200 / HQM 20; Triangle Floor Wood 50 / Stone 75 / Metal 50 / HQM 5. There are no tiered building-piece inventory items.
- **Human placement and upgrades are authoritative.** `build:add` (op) in `server/room.js` validates the manifest piece id, placement/support shape, a reusable `build_plan` and the full Wood cost in the profile inventory, then deducts the real resource atomically and broadcasts `build:add` with `tier: 'wood'`. Rejections send `build:rejected` and the client removes its optimistic piece without debris/cost. `build:upgrade` requires a Hammer in inventory, a valid higher tier, reach and line of sight, charges the full destination-tier cost, mutates the SAME record/uid in place (`tier`, `c4Damage = 0`), and broadcasts only `build:tier`. No `build:remove`/`build:add`, shards, collider/floor or NavWorld rebuild. Bots pay the same shared costs via `ActionRuntime`; blueprints compile Wood cost/demand from the same manifest (hut raw need is now 1520 wood + 200 stone, no metal/smelt).
- **Hammer and radial.** `hammer` is a reusable stack-1 item crafted in Construction for 100 wood (no durability). It has a dedicated procedural wooden-mallet viewmodel. Holding right mouse while holding the hammer on a placed structural piece opens the existing wheel DOM/CSS/helpers (`#radial`, `#radialfx`, `#radial-cursor`) with four FIXED wedges in Wood, Stone, Metal, High Quality Metal order. Lower/equal and unaffordable higher tiers are greyed but stay in place; the current tier carries a muted plate + CURRENT label; the hub shows destination cost and missing amount. Releasing right mouse on an enabled higher tier upgrades; hub/greyed releases, Escape/other UI/blur/death cancel unchanged. Offline solo uses the same shared helpers and local inventory.
- **Models/LOD/collision.** `client/stages/11-building-visuals-commit.js` has distinct high-detail geometry/material builders per tier for all 10 pieces (`stone`: masonry courses + flagstones; `metal`: riveted plates/frames; `high_quality_metal`: polished dark panels, pale bevels and gold diamonds/gold trim); Wood keeps the original builders. Each piece/tier has a far-LOD primitive shared per piece (tier-coloured solid), rendered on layer 1 so hidden stand-ins never steal placement/furniture raycasts and swapped at `BUILD_LOD_DISTANCE` (40 m). Colliders/floor regions/nav descriptors are identical across tiers; a tier visual swap keeps the same collider/floor objects.
- **C4 thresholds and door family.** Structural C4 hits: Wood 1, Stone 2, Metal 4, High Quality Metal 8 (`buildC4Hits`); hits accumulate in `c4Damage`, upgrade resets it to 0. Deployable doors stay non-tiered (`door`, `metal_door`, `armored_door`) with thresholds Wood Door 1, Metal Door 1, Armored Door 2 (`isDoorType`, `doorC4Hits`). Door recipes in Construction: Wood Door `door` 300 wood, Metal Door `metal_door` 250 metal, Armored Door `armored_door` 25 high_quality_metal (all outCount 1, default 5 s). They share snapping/locks/models paths; `door` keeps its historical item id so old saves are Wood Doors. Blueprint door slots accept the whole door family while bots craft/install the default Wood Door.
- **Permanent /buildrequest path.** `/buildrequest [style] [seed]` uses the shared target/scene/provision-preflight/generation and assigns the generated blueprint project to an EXISTING ordinary bot through the normal `ConstructionRuntime` ledger/JobBoard/WorkerRunner path. It never spawns a bot and never materialises a piece or stocks materials; with no suitable bot (none living with axe+pickaxe, or all already owning an active/paused site) it refuses honestly. Sites persist as ordinary room facts (`origin: 'buildrequest'`, `temporary: false`) and are inspectable with permanent `/buildstatus [siteId]`; `/buildstop [siteId|all]` pauses/resumes control. One builder/owner per site. Blueprint parts keep the same uid/installed ledger state after a human tier upgrade.
- **Slice B finalization (2026-12-23).** The normal path is now fully playable without a sandbox helper: `/spawnbot` creates an idle ordinary bot carrying the standard starter kit (axe + pickaxe), then `/buildrequest [style] [seed]` assigns that same bot through normal work orders. `/builddemo` is retired (Unknown command, no auto-spawn path); `/buildstatus` and `/buildstop` are permanent controls. A real-Edge probe (`construction_b_browser`) now runs this exact `/spawnbot`→`/buildrequest` flow on real terrain to a completed hut and walks the builder out, with zero materialisation and zero page errors. Legacy saved `origin:'builddemo'` sites still restore; `temporary`/`origin` remain only as provenance/compatibility fields.
- **Hitch investigation/fix (0.5 s).** The client's `syncNavObstaclesNow()` used to walk every scenery collider, rebuild the flat circle array and hash the whole list twice a second even when nothing changed, and door/tier world rebuilds could amplify it. Stage 17 now caches `navCircles`/`navFlat`/`navCatalogSig`: `addCollider`/`removeCollider` only flip `navDirty`, periodic ticks increment `calls`+`skipped` with zero rebuilds/sends while idle, and only the next tick after a real collider change (or a forced `/walkto` sync) rebuilds once. Tier upgrades never touch colliders/catalog. `__island.multiplayer.stats.navSyncStats` exposes calls/rebuilds/skipped/sends/lastMs/lastRebuildMs/maxMs. Browser probe measured 3 idle calls over 1.6 s → 0 rebuilds/0 sends and `lastRebuildMs` ≈3.5 ms only when actually rebuilding (warm build once at startup). Server-side NavWorld revision also stayed unchanged across a real tier upgrade. See `todo-progress.md` for the full verification record.
- **Owner-feedback follow-up (2026-12-23).** (1) `/builddemo hut` could stall/finish with the builder wedged against the closed door or sealed behind furniture: the autoDoors graph treated an operable closed door as empty clearance and let interior routes use nodes that graze the physical panel, and the hut's 0.61 m gap between chest/furnace was too narrow for the 0.28 m navigation clearance (the back strip became a separate component). `nav-world.js` now keeps every closed door panel (and an open door reserved by another bot until handoff) as a body-clearance blocker and adds explicit crossing edges through the real doorway; only those edges produce a gate and open the door. `base-blueprints.js` moves the small chest to x=0.84 and the furnace to x=-0.90 (still inside the inner wall faces), widening the central aisle to 0.78 m so the back strip routes to the door once both exist. `validateSingleRoomHut` still accepts the exact legacy chest/furnace poses so saved hut blueprints/sites from before the aisle fix validate and restore instead of being dropped. (2) Wood foundations now use warm timber materials and plank/timber details instead of the old grey stone palettes; Wood walls/floors/stairs are unchanged. (3) Stone/Metal/HQM wall top caps now span the wall thickness (`WALL_T + 0.06/0.07`) instead of the 3 m room footprint; the HQM crest is a slim top rail, not a plate. **Bots are still Wood-only:** blueprint construction uses `buildCost(type,'wood')` and the normal build actions, crafts no Hammer and never issues `build:upgrade`; humans can still hammer-upgrade any finished structural piece, including bot-built ones.
- **Probes added/updated.** New: `node dbg/building_tiers_unit.js` (37/37, deterministic manifest/cost/upgrade/C4/door/ledger/buildrequest checks) and `node dbg/building_tiers_browser.js` (17/17 with server, real Edge; `SHOT=1` writes the `dbg/building_tiers_*.png` screenshots, including `building_tiers_wall_caps.png`). `dbg/nav_interior_unit.js` is 21/21 (new I2b closed-door grazing + I2c connected-hut-aisle regressions). Updated/verified affected probes: `task8_building_models.js`, `task4_door.js`, `task60_c4.js`; required suite `task1_hq_metal.js` 14/14, `task2_item_models.js` 37/37, `task3_furnace.js` 72/72, `task13_multiplayer.js` 40/40. Full unit sweep results are in `todo-progress.md` / handback.

## Stepped foundations and stepped base generation (owner items 7 & 8, 2026-12-24)

Half-wall (1.5 m) up/down foundation snapping, authoritative foundation
validation, and per-foundation stepped base generation/construction. Files:
`shared/building-pieces.js`, `client/stages/10-building-placement.js`,
`client/stages/12-building-aim-ui.js`, `server/agents/actions.js`,
`server/room.js` (build validation / `build:add` only),
`server/base-blueprints.js`, `server/agents/construction.js`,
`server/commands.js` (basegen/planner sections), `server/agents/nav-world.js`
(terrain A* under raised slabs), `dbg/stepped_foundations_unit.js`,
`dbg/stepped_construction_e2e_unit.js`, `dbg/stepped_foundations_browser.js`,
and the fixture updates in `dbg/bot_build_parity_unit.js`/`dbg/nav_interior_unit.js`/`dbg/persistence_unit.js`
(see below).

### Item 7 — snapping a foundation one half-wall step up/down

- **One source of truth for the rules.** `shared/building-pieces.js` exports
  `WALL_HEIGHT=3`, `FOUNDATION_STEP=1.5` (= `WALL_HEIGHT/2`), `FOUNDATION_RISE=0.3`,
  `FOUNDATION_SINK=0.6`, `FOUNDATION_MAX_SLOPE=0.9`,
  `FOUNDATION_MAX_ABOVE_GROUND=1.5`, `NEAR_FOUNDATION_RANGE=4.5`,
  `foundationTerrainFit(poly,heightAt)` (the client `terrainUnder` sample set:
  footprint vertices + centroid + edge midpoints, 0.5 m central-difference
  slope), `foundationFitChecks`, `foundationSnapReason`, `foundationNeighbors`
  and `foundationTopRule(poly,x,z,requested,heightAt,builds)`. The browser
  preview, `server/room.js` human `build:add` validation and the bot
  `ActionRuntime` all call the same functions (actions.js re-exports them, so
  `require('../server/agents/actions').foundationTopRule` is the same object).
- **Legal top rule.** A foundation top is legal when it is
  (1) *local/free*: exactly `local terrain max + 0.3` (anywhere, no slope
  limit — unchanged), or
  (2) *snapped same-level*: equal to an existing foundation's top within
  4.5 m, or
  (3) *snapped stepped*: exactly one `FOUNDATION_STEP` (1.5 m) **above**
  (`mode: 'step_up'`) or **below** (`mode: 'step_down'`) an existing
  foundation's top within 4.5 m.
  Snapped/stepped joins additionally require all of: `slope <= 0.9`,
  `top - local terrain max <= 1.5` (A +1.5 step is only legal if the local
  ground is high enough: `tr.max >= neighbourTop`; on flat ground it is
  refused "too far off the ground for this step"), `top >= local terrain min`
  (a -1.5 step fully below the ground is refused "fully under the terrain"),
  and `local terrain max <= top - 0.02` (`sharedLevel`: a stepped slab may not
  be buried; a -1.5 step whose ground is above the stepped-down top is refused
  "buried in the terrain"). The client preview uses the same checks and shows
  the shared clear reasons (`too far off the ground`, `too far off the ground
  for this step`, `fully under the terrain`, `buried in the terrain`, `ground
  rises above this foundation`, `ground rises above this stepped foundation`,
  `ground is too steep`). Stepped joins only ever attach to an existing
  foundation, at the same edge-flush XZ socket/yaw, one step max per placement;
  square and triangle foundations both work (the socket/yaw solver is the
  existing `snapYaw`).
- **Candidates.** `candidatesFor(type, aim)` (used by `socketsAt` and as the
  base for the look pass) offers, per edge-flush socket, same-level first and
  then the `+1` and `-1` variants at the same XZ/yaw; validity ordering is
  unchanged (valid snap before free; same-level stays the first valid at a
  socket; `socketsAt`/`candidatesFor` remain aim-based).
- **Gaze rule (look pass).** `lookCandidatesFor` adds ray-aimed sockets: the
  horizontal view ray passes over the socket tile (`lateral <= 1.4 m` square /
  `1.0 m` triangle at the socket centre) and, at the **snap-point depth** (the
  shared edge midpoint), the reticle is on the socket's vertical column
  (`T - 1.5 - G <= rayY <= T + 1.5 + G`). The **snap point** is the shared edge
  midpoint at the neighbour's top `T`; the view ray's height at that depth
  minus `T` selects the level: `>= +G` → looking up → `+1.5 m` step;
  `<= -G` → looking down → `-1.5 m` step; otherwise looking level → same-level
  edge-flush join. `G = FOUNDATION_GAZE = 1.2 m` (80% of the 1.5 m step), so
  aiming at the ground in the new tile, at the edge or at the neighbour's top
  keeps the same-level join; the stepped join needs a deliberate raise/lower
  of the reticle (max one step). At the primary aimed socket its
  gaze-selected level is the outline **even when the terrain refuses it**
  (red ghost + clear reason, e.g. looking down on flat ground shows the −1.5
  ghost "buried in the terrain"/"fully under the terrain"; looking up on too
  low ground shows "+1.5 too far off the ground for this step"); the valid
  same-level join is the next candidate in the list. Valid candidates at other
  sockets/free placement still rank valid-first. `build.gazeStep(rayY, top)`,
  `build.stepConstants()` and the candidate fields `step`/`socketKey`/
  `socketTop`/`snapX/Z`/`socketX/Z` are exposed for probes. The band is
  evaluated at the snap-point depth (not the socket centre) so a downward look
  at the snap edge keeps the socket aimed even though the ray keeps falling
  toward the tile centre.
- **Attachment, stability and visuals.** Walls/doors, floors/roofs, stairs and
  L/U stairs already seat on `host.maxY`, so in a stepped base every piece
  attaches to its own foundation's top; stability only follows explicit
  `fid`/`sup`/`snapFloor` links (no accidental support from a neighbouring
  higher/lower foundation). A wall on a lower foundation's edge may sit flush
  against a joined neighbour foundation one step higher: `conflictReason`
  allows only the 0.125 m half-thickness strip overlap (`polyAreaOverlap <=
  WALL_T*3*0.5`), never a real crossing. The foundation mesh/skirt already
  spans `bottom..top` per foundation (bottom = local terrain min − 0.6 for a
  placed piece), so raised slabs show a tall stone/timber plinth and lower
  steps extend to their own terrain.
- **Server authority for humans.** `server/room.js` `build:add` no longer
  trusts the client descriptor for foundations. `_foundationBuildDescriptor`
  rebuilds the footprint polygon from `type/x/z/yaw` (client `poly` ignored),
  re-runs `foundationTopRule` against the real terrain sampler and existing
  builds for **all** foundations (same-level and stepped), requires the
  requested `d.top`/`d.maxY` to be legal (`bad_ground_fit` /
  `no_terrain_support`, no cost charged, `build:rejected`), and stores a
  server-derived descriptor: server poly, validated top, skirt
  `bottom = fit.low - 0.6`, `step`, `mode` (unknown extra descriptor fields
  are preserved for forward-compatible persistence). Non-foundation pieces keep
  their existing shape/support checks. Bots go through the same
  `foundationTopRule` in `_prepareBuild`/`_impactBuild`, using each part's
  expected absolute top (`exp.top`).
- **Client/server parity tests.** `dbg/stepped_foundations_unit.js` covers the
  shared rule (step up/down legality, slope/above-ground/buried refusals,
  forged top/step/poly refusals through real `Room` `build:add` with no cost
  charged), candidate/step metadata, and blueprint/materialization.
  `dbg/bot_build_parity_unit.js` P1* (foundation parity) and P2* (blueprint
  level resolver + real bot build) still pass unchanged.

### Item 8 — stepped base generation (per-foundation top levels)

- **Representation/API.** A *stepped blueprint* is the flat generated template
  plus `blueprint.levels = { step: 1.5, foundation: { [foundationPartId]: k },
  max }` (integer `k >= 0`, `min k = 0`), with the parts themselves already
  shifted relative to the placement benchmark: foundation `d.top = k*1.5`
  (`bottom = top - 1.5`), ground walls `d.base = k*1.5 .. +3`, storey-1 roof
  slabs `d.top = k*1.5 + 3`, and every slot/furniture pose `base += k*1.5` on
  its host tile's level. **Absolute top = `placement.baseY + part.d.top`**;
  `placement.baseY` remains the single level-0 benchmark (`max_i(local nominal_i
  - k_i*1.5)`), `placement.foundationBottoms[partId]` stays an absolute
  per-foundation skirt. Flat blueprints carry no `levels` and are byte-identical
  to before. `worldDescriptor(part, placement, baseY)` is unchanged (it adds
  `baseY`), so `materializeBlueprint`, `ConstructionRuntime` (`_matchPart`,
  `_expectedSlot`, `_tryInstallPart`, `_partBuildStep`), `availableSlots` and
  `restoreInstall` work on stepped blueprints through the same code paths.
  `worldGeometry(blueprint, placement)` adds the relative `top` to each
  foundation and to every entrance approach sample (absolute doorway threshold
  = `baseY + top`); `materializeBlueprint` applies `foundationBottoms` to both
  square and triangular foundations and records the stepped blueprint in the
  install origin.
- **Planner.** `base-blueprints.planSteppedBlueprint(blueprint, placement,
  heightAt)` handles single-storey layouts (`storeys === 1`: `compact` is still
  flat-only because its strict template validator is separate; `shed` and
  single-storey `lodge` step): for every foundation it picks the unique lattice
  top `baseY + k*1.5` inside the player-legal band `[local terrain max + 0.02,
  local terrain max + 1.5]`, with at least one free local-nominal anchor per
  connected component, adjacent levels differing by at most one step (existing
  interior doorway/partition edges pin both tiles to the same level), slope
  `<= 0.9` for snapped tiles, and a complete player-legal build order through
  `foundationTopRule` (lowest legal ground first). Candidate benchmarks are
  ranked by most free anchors, least fill above local terrain, then highest
  benchmark (deterministic; same seed/site → same plan). A candidate is skipped
  if its furniture cannot be made usable. `applySteppedLevels` adds a **step
  wall** on every shared edge between different levels, hosted on the LOWER
  tile: `base = lower top`, `top = lower top + 3 = upper top + 1.5` (so it
  starts at the lower room's floor and rises >= 1.4 m above the upper floor —
  both rooms stay enclosed and the lower room keeps its wall ring).
  `arrangeSteppedFurniture` deterministically re-seats ground-floor furniture
  (backtracking, original tiles first, optional spots dropped only if they
  cannot fit) so every level-region keeps a free, connected walkable set
  containing its door tiles, and every furniture tile has a free reachable
  neighbour in its own region; a region with no exterior entrance reserves a
  free boundary-wall tile. `ensureRegionEntrances` cuts a real doorway (wall
  part → `wall_doorway` + required door slot + entrance metadata, best approach
  scored) into every level-region that has no entrance, and a candidate is
  accepted only if **all** entrances (template doors + added region doors)
  pass the first-two-rows `0.55 m` step-over (and not buried) at their own
  level's threshold. `blueprint.entrances` therefore has one exterior door per
  region; `blueprintDemand` includes the added doors/code locks/step walls.
  `resolveSteppedLevel(blueprint, placement, heightAt, existingBuilds)` re-derives
  the same benchmark for an already-stepped blueprint by trying each foundation
  as the free anchor; `construction.resolveBlueprintLevel` validates stepped
  blueprints with it and, for a FLAT blueprint, tries the flat shared level
  first and only falls back to the stepped plan when the flat level is not
  player-legal (flat results are unchanged).
- **Validator.** `validateBlueprint` is level-aware: foundation/roof/wall/stair/
  furniture heights use the tile's `k*1.5` base; `blueprint.levels` must cover
  every foundation with integers, `min = 0`; adjacent foundations may differ by
  at most one step; every mixed-level edge must carry a full step wall on the
  lower tile (`base = lower top`, `top >= upper top + 1.4`, no doorway across a
  step — a removed step wall is rejected); route/furniture checks are
  region-aware (`furnitureIssues` walk graph: same-level, non-solid edges;
  every free interior node must be reachable from an exterior doorway, every
  region needs its own entrance, every slot needs a reachable approach tile);
  stability uses the shifted heights (stepped roofs on different levels do not
  tie).
- **`/basegen`, `/buildrequest`, `/basegroup` fit logic** (`commands.js`
  `planBlueprintSiteAtYaw`, `construction.fitBlueprintToSite`): flat player-legal
  fit first → stepped plan if flat fails → for sandbox `/basegen` only, the
  historical shared-floor-with-deep-skirts placement (relief `<= 4.5 m`) as a
  last resort. So moderate slopes get real stepped bases (e.g.
  `/basegen lodge` at `(-110,-54)` and `(-221,-134)` → stepped 2-level 44-piece
  lodge with `terrainFit: 'stepped-levels'`; `/basegen auto` at `(50,-80)` →
  stepped lodge), while the **steep spawn hillside `(216.25,116.55)` keeps the
  legacy shared-level deep-skirt placement** (the old 42-piece rotated lodge
  for `/basegen tower steep-test`, basegen_walk's larger rotating slope base);
  stepping is not possible there because every candidate's region doors fail
  the step-over on that hillside. `/basegen`'s reply appends
  `Foundations are stepped across N half-wall levels (+0×1.5 m, +1×1.5 m from
  <baseY> m); step walls and an exterior door into every level-region keep each
  room reachable.` when stepped, and the `command:basegen` record carries
  `stepped`/`stepLevels`. `/buildrequest` and `/groupbuild` are bot targets:
  no legacy fallback (only player-legal flat or stepped; multi-storey
  townhouse/tower stay flat and the existing style chain falls back to
  single-storey stepped/flat styles then compact).
- **Limitations (explicit).**
  - Multi-storey styles (`townhouse`, `tower`) and `compact` stay flat-only;
    only single-storey layouts (`shed`, single-storey `lodge`) step.
  - No internal stairs/ramp are added between the 1.5 m levels. Each level is a
    sealed region with its own exterior door, and upper regions are only
    walkable from ground that is within 0.55 m of their top (e.g. the uphill
    side in the stepped shed on the rounded hill). Bots build all stepped
    foundations and the first walls through real work orders/actions, but
    **full-site bot completion is currently BLOCKED** (see E2E below): after
    9 foundations + 3 walls the builder ends at terrain height inside the
    raised slab footprint and subsequent `withdraw`/`install_part` orders fail
    `start_blocked (phase approach)`. The trace shows it leaving the upper
    slab through the open doorway, dropping onto the hillside and then
    following a terrain/local path back under the upper foundation; an
    experimental terrain-A*/local-node under-slab block was tried and
    reverted because it did not change the path or resolve the stall. Treat
    "bots build a complete stepped base" as **unverified/broken** until a
    full-site E2E completes.
- **E2E stepped construction.**
  `node dbg/stepped_construction_e2e_unit.js` (deterministic, ~1–2 min):
  `fitBlueprintToSite` returns a stepped 2-level shed on a rounded hill
  (`levels 111111000`, tops 10.419 / 11.919, 3 step walls, 2 entrances);
  `createConstructionSite` accepts it; the ordinary rock+torch starter bot
  builds **all 9 stepped foundations across BOTH tops through real work orders
  and real `build` actions** (real bootstrap + Wood costs, zero
  `bad_ground_fit`/`overlaps_entity` refusals, adjacent diffs 0 or exactly
  1.5 m, ledger marks all 9 foundations installed). Result: **ALL PASS 5/5**.
  *Full-site completion (all 33 pieces + 6 deployables) is NOT yet verified.*
  The longer 40k-tick run stalls after 9 foundations + 3 walls (parts 12/33,
  slots 2/6): the bot ends at terrain height inside the raised slab footprint
  and `withdraw`/`install_part` orders fail `start_blocked (phase approach)`;
  `e2e6.log`/lead trace show it moving from the upper slab (11.92) through the
  doorway onto the hillside (11.57) and then under the upper slab to terrain
  height (11.0), where nav `start_blocked` persists. Root cause is in
  stepped-base worker/nav routing and/or install order (no internal access
  between regions; chest on the lower region); it is NOT fixed. Treat "bots
  build a complete stepped base" as unverified/broken; the probe asserts only
  the foundation phase and says so.
- **Browser probe (real Edge, isolated in-process server — no port 8021/owner
  state).** `node dbg/stepped_foundations_browser.js` drives the real client
  view: looks level / up / down at a snapped foundation edge, checks the same /
  +1.5 / -1.5 candidate tops and ghost colours, places stepped foundations
  through the real client → server `build:add` path, rejects an illegal step,
  and runs `/basegen` on a slope showing stepped foundations. Screenshots in
  `dbg/`: `stepped_ghost_up.png`, `stepped_ghost_down.png`,
  `stepped_ghost_illegal_up.png`, `stepped_placed_up.png`,
  `stepped_placed_down.png`, `stepped_basegen_slope.png`. Owner probe run:
  ALL PASS 17/17 (see `.qwen/verify-required/building-test/`). The downward
  look case drove a real fix: the ray-socket vertical band is evaluated at the
  snap-point depth (see Gaze rule).
- **Probes/expectations.** `dbg/stepped_foundations_unit.js` (59/59),
  `dbg/stepped_construction_e2e_unit.js` (5/5, foundation phase),
  `dbg/stepped_foundations_browser.js` (17/17), `dbg/building_tiers_unit.js`
  (38/38), `dbg/base_blueprints_unit.js` (43/43 — the steep spawn-hillside
  `/basegen tower steep-test` keeps the former 42-piece rotated lodge via the
  legacy fallback; untouched), `dbg/base_game_prereqs_unit.js` (106/106),
  `dbg/construction_b_unit.js` (25/25), `dbg/bot_build_parity_unit.js` (46/46),
  `dbg/nav_interior_unit.js` (21/21 — I8's forged `top=g0+3.1` blocking pillar
  was replaced by a player-legal foundation at its terrain nominal + a real
  wall on its route-facing edge; 8 builds / nav pieces >= 11), and
  `dbg/persistence_unit.js` (27/27 — the round-trip fixtures now use
  `legalFoundation(x,z,yaw)` = real terrain nominal `high+0.3` / skirt
  `low-0.6`; the unknown `futureBuildField` is preserved on the stored
  descriptor). `dbg/basegen_walk.js` (real Edge slope walk) is unchanged in
  intent: the spawn hillside still gets the legacy shared-floor rotated base
  and `/basegen hut` is unchanged.

## Bot task-completion recovery and indoor container use (owner follow-up, 2026-12-25)

Owner items 4, 5 and 6 on `feature/bot-slice-e`.

### Item 4 — idle bots walk home after finishing a task

`server/agents/idle.js` (`IdleRecoveryRuntime`, `room.agents.idle`) runs after
every higher-priority controller has had its chance to assign work. When a
living bot has no active WorkerRunner task, action, walk, fight,
autonomous-exploration job or authored route, and it has a real home, it starts
an ordinary WorkerRunner `goto` named **return home** through the shared
navigator and real door gates. It never teleports a bot and never moves items.

- **Home choice.** The group's own strategy base chest first; then a completed
  construction site's installed chest (or site centre); then the nearest chest
  owned by a living member of the bot's team; otherwise no home. Sleeping-bag /
  chest ownership uses the persisted team attribution (`strategy.ownerTeams`)
  so a team's completed base remains its home after its builder dies.
- **No interference while work still owns the bot.** The fallback waits a 700 ms
  grace after going idle (managers, construction, armory and missions tick
  first), and skips entirely:
  * members of an **active** construction site (status `active`) — they stay on
    the site between orders so a home walk cannot cross a teammate's pending
    sleeping-bag/placement footprint (regression caught by
    `bootstrap_parallel_unit` BP3c);
  * members of an active mission squad or an arming `DefenseController` batch
    (their batch observes completed runs by id in `worker.lastByBot`);
  * tactical fighters with an active `breach` order or paused worker;
  * autonomous `/explore` bots and bots on an authored fixed route.
- **Real work always wins.** The home walk is a WorkerRunner run flagged
  `lowPriority: true`. `worker.isActive(bot)` returns false while such a run is
  merely walking, so BaseManager, construction, armory, scouting, missions and
  combat can claim the bot normally; `worker.start`/`botRunScript` atomically
  cancels the home walk (`worker:cancelled` reason `preempted_by_work`) and
  starts the real job. If a defender/combat interrupts the walk, it pauses like
  any worker run and the tactical runtime resumes it after the fight. After
  the real job completes, the fallback re-evaluates and walks the bot home
  again. A second priority run is refused while one is active; a briefly
  failed/unreachable home retries after 9 s.
- **Observability.** Events `idle:return_home`, `idle:home_arrived`,
  `idle:at_home`, `idle:home_failed`, `idle:home_unreachable`; `room.agents.idle
  .snapshot()` / `describe(botId)`; `room.botActivity(id).activity.label` shows
  `Returning home` / `At home` (kind remains `idle`). `idle:at_home` is set
  only when the bot is actually inside/near the home chest (interior rule for
  walled rooms), not merely after the worker reported done.
- **Verification.** `node dbg/idle_home_unit.js` — **9/9**: real compact base
  with a locked/authorized door, bot finishes a distant goto, auto-walks home
  through the door and ends inside near the chest; team-chest fallback without
  any strategy group; already-at-home bot stays put with no loop; no-home bot
  is left alone; real job started mid-walk pre-empts the home run and the bot
  re-homes after the job. `node dbg/bootstrap_parallel_unit.js` **10/10**
  (mixed crew + active-site no-interference), `slice_e_unit` **24/24**
  (missions/raids unaffected), `worker_priority_pickup_unit` **6/6**.
  Offline replay of a copy of the owner's snapshot through real
  `Room.restoreState`/terrain: the far-away team members start real
  `idle:return_home` runs, one enters its base (`idle:at_home`) and the other
  continues through the locked door, while team 3's active build crew is not
  diverted. Owner `.dust/state.json` was never used for tests and no server was
  started against it.

### Item 5 — bots must go inside before using a base chest/furnace

`server/agents/interior.js` derives a room from the real structural records, and
both the WorkerRunner approach and the authoritative ActionRuntime enforce it.

- **Interior rule.** For a chest/furnace whose floor is surrounded by a closed
  ring of same-storey walls, a bot may only deposit, withdraw, load, unload,
  light or watch the furnace while its feet are on that room's floor inside the
  wall ring. `enclosureFor()` casts 32 rays from the container and considers it
  enclosed only when every ray hits a wall (so open-yard / open-platform
  containers keep the old behaviour). The walls included are those starting at
  or below the container floor (within 0.35 m) and reaching at least 1.4 m above
  it, which covers stepped-base walls hosted on the lower foundation as well as
  ordinary rooms. A **doorway wall stays part of the ring whether its leaf is
  open or closed**; crossing the doorway is what puts the body inside. A point
  is inside when it is on the container's floor height (within 0.25 m, never the
  terrain beneath the slab) and the straight segment from that point to the
  container crosses no wall; the doorway threshold itself is inside the wall box
  and is rejected.
- **Worker path.** `_tickDeposit`, `_tickWithdraw`, `_tickFurnace` and
  `_tickWaitFurnace` pass an interior-stance predicate into
  `AgentActivityRuntime.chooseApproach`; a stance outside the wall is never
  offered. The old early "already in reach → act immediately" shortcut is
  disabled for an outdoor stance, so a bot parked just outside a door within
  chest reach now has to open the door, walk through the real doorway and reach
  an interior stance before the first transfer action starts. For an open-yard
  container the predicate is always true, preserving all existing sandbox/crew
  fixtures.
- **Authoritative path.** `ActionRuntime._prepareTransfer` / `_impactTransfer`
  and `_prepareFurnace` / `_impactFurnace` reject with reason
  **`must_enter_base`** when an enclosed container is used from outside or from
  the doorway; nothing is moved and no furnace state changes. This cannot be
  bypassed by a script or client because it runs at action start and impact.
  The bot-side rule is stricter than the human reach/LOS policy above: a human
  may reach a chest through an actually open doorway; a bot must still step
  inside a walled room.
- **Observability.** Action rejections surface as worker `step.reason =
  must_enter_base`; interior geometry helpers are exported from
  `server/agents/interior.js` (`enclosureFor`, `isPointInside`,
  `botContainerBlock`, `levelWalls`); the check is derived from live world
  records and is never persisted.
- **Verification.** `node dbg/container_interior_unit.js` — **12/12**: a real
  compact base's chest/furnace are enclosed (doorway wall remains a barrier when
  the leaf is open), open platforms are not; a bot outside within the old reach
  shortcut is refused `must_enter_base` for deposit, withdraw, furnace load and
  furnace operate with state/inventory unchanged; the same deposit from inside
  succeeds; the real WorkerRunner deposit from just outside the door walks
  through the doorway and is on the room floor at the moment the chest changes,
  finishing `done`; an open-yard chest still works from outside.
  Existing container/crew/construction probes remain green:
  `multi_container_unit` 6/6, `cross_container_unit` 4/4,
  `work_crews_unit` 11/11, `construction_b_unit` 25/25,
  `bootstrap_parallel_unit` 10/10, `worker_unit` 31/31,
  `activity_slice_unit` 7/7, `agents_unit` 28/28, `slice_e_unit` 24/24.

### Item 6 — owner tuned grip overrides pushed

The owner's updated `assets/operator/operator_grip_overrides.json` (version 2,
38 first-person view poses incl. rock/torch/stone tools/sleeping bag etc.) was
committed on its own as **`fc87341`** (`chore(operator): update grip overrides
from owner tuning`) and pushed to `origin/feature/bot-slice-e` before the other
follow-up work, so it is independently reviewable.

## Owner feedback round (2026-12-25, `feature/owner-feedback-round`)

Fifteen follow-up items from the owner. The branch is for **owner trial**; the
primary checkout was not modified. Earlier sections above describe the history
at the time they were written, so where they say "no starvation damage",
"fall damage backlog", "50 m cupboard" or "10 build pieces", this section and
the live shared tables are authoritative.

### 1. Bots close doors behind them

Every normal, defensive and retreat/evade movement now uses `doorPolicy: close`.
Previously a route that found a door **already open** marked the gate done and
walked through without closing it; now the walker adopts that door with a real
lease, crosses, and closes it behind itself. Cancelling/failing or replanning
while holding an open door starts a real close action (or hands the open door
to a queued waiter, which adopts/closes it). A bot that dies/despawns cannot
act, so an open door with no waiter may remain open — the only unavoidable
case. A locked door the bot is not authorized for cannot be closed by it.
New events: `nav:door_adopted_open`, `nav:door_close_handoff`,
`nav:terrain_start_recovered` (bots in a doorway threshold recover to a nearby
same-level graph node instead of freezing). Probes: `owner_feedback_bots_unit`
A1–A6, `idle_home_unit`, `nav_interior_unit`, `work_crews_unit`,
`construction_b_unit`.

### 2. Bots use both furnace ore slots

`server/furnace.js` now has pure dual-slot loading helpers
(`planFurnaceOreLoads`, `furnaceOreLoadCapacity`, `furnaceOreSlotCaps`). A
BaseManager bill or construction smelt emits explicit `loadFurnace` steps with
`slot: 0` / `slot: 1` and splits one ore load across both real slots (e.g. 200
metal ore → 100 + 100); it never mixes different ores in one slot and tops up
a matching existing stack. Smelt capacity is `2 × MAX_STACK` (2000) per run;
oversized plans smelt the chunk that fits and the next plan iteration covers
the remainder. A second burn is not started when the previous burn's output is
already sitting in the chest. Verified physically including both slots loaded,
simultaneous smelting, output/charcoal and a real 200-ore bill in
`owner_feedback_bots_unit` F1–F3, updated `smelt_bill_unit`/`raid_package_unit`.

### 3. More furnaces; no 2×1 base for teams of 3+

- Every generated multi-tile blueprint requires **at least two ground-floor
  furnaces** on distinct tiles; the target scales with the team the base is
  for: **2** for sizes 1–3, **3** for 4–7, **4** for 8–11, **5** for 12–15,
  **6** for 16 (clamped by the chosen footprint's real whole-tile packing
  capacity). Compact remains the explicit 1×2, 10-piece, 1-furnace, 5-required
  -slot minimum for solo/duo teams only; the sandbox hut is unchanged.
  **Superseded by the 2026-12-25 revamp below:** furnaces now pack 2–3 per
  shared foundation bank (one tile for 3 furnaces), and storage shares a tile;
  the crew-scaled count is no longer footprint-clamped.
- `/buildrequest` uses the living bots on the assigned builder's team;
  `/groupbuild` uses the crew count; `/teambuild` / `team:<id>` uses
  `max(crew count, living bots on that team)`. For team size **>= 3** explicit
  `compact` is refused, compact is removed from the auto/downgrade chains, and
  if no larger generated base fits the aimed terrain the command fails honestly
  instead of silently creating a 2×1. `/basegen` sandbox may still place
  `compact` (it is not a bot build).
- 4-bot `/groupbuild shed` therefore selects a 42-piece 3×3 shed with 3
  furnaces and 12 roof-edge half-wall parapets; `owner_feedback_basegen_unit`
  covers compact refusal, auto selection, teambuild and no-fit paths. The exact
  reported case `/team_create 6 4` then `/teambuild 4 tower` is pinned too: it
  now selects the generated tower (115 pieces, 3 required furnaces, 12 half-wall
  parapets, crew 6), never the old compact 2×1 downgrade. The old code had no
  team-size input and its tower chain was `tower → townhouse → lodge → compact`,
  so a failed larger fit silently fell all the way back to a 2×1 bunk.

### 4. Bots gather food

**Superseded by the 2026-12-25 revamp below: working bots are never pre-empted
for low needs; food is boundary eating plus idle/auto work, and bots no longer
take zero-need damage.**

Discovery's survival state machine now handles working bots as well as idle
ones. At `min(hunger, water) <= 35` (and not in combat/defence) a bot safely
interrupts its worker order, eats carried berries, and if it lacks enough food
goes to a **known ripe berry bush** (claimed from its own/team knowledge) or
walks a real search around its current position, picks real slices through the
authoritative `pick_berry` action, eats via the authoritative `eat` action
until `>= 60`, then resumes the **same** interrupted order. It picks/eats a
bounded number of trips (6) with a 45 s travel timeout and 15 s retry cooldown;
targets are only temporarily failed on preemption, never marked gone. A world
with no real berry bushes keeps the old behavior. Verified in
`owner_feedback_bots_unit` S1–S3 and 17/17 overall, plus updated `slice_c_unit`.

### 5. Tool Cupboard protection radius = 30 m

`TOOL_CUPBOARD_RADIUS` is **30 m**; the minimum spacing between two cupboards
is **60 m** (`TOOL_CUPBOARD_MIN_SEPARATION`, two 30 m circles touching). The
same shared constants drive client previews, hold-E radial readouts, the
authoritative `_cupboardGate` on `build:add`/`build:upgrade`/every
`deploy:add`/`deploy:pickup`, tests and docs. Sleeping-bag cooldown propagation
remains 100 m.

### 6. Half Wall building block (all tiers, LODs, base generation)

- `shared/building-pieces.js` appends the 11th structural piece
  **`half_wall` / "Half Wall"**: shape/builder wall-like, **1.5 m** tall
  (`HALF_WALL_HEIGHT`), **1× wall cost** per tier — Wood 200, Stone 300,
  Metal 200, HQM 20 — C4 hits 1/2/4/8. It is the 11th build-radial wedge.
- Full high-detail visuals exist for all four tiers (wood boards/rails/brace,
  stone masonry + capstones, riveted metal plates/strap, HQM panels + gold trim)
  plus a shared far-LOD slab (`3.0 × 1.5 × 0.25 m` at base+0.75) swapping at the
  existing 40 m `BUILD_LOD_DISTANCE`. Tier/detail/LOD keys:
  `half_wall|<tier>` and `half_wall|lod`.
- Placement snaps to foundation/floor edges and stacks on wall or half-wall
  tops: half-on-half, wall-on-half, half-on-wall and wall-on-wall heights are
  computed from `pieceHeight`. It blocks bodies to 1.5 m (solid to cap in
  nav/combat/container reach), has a walkable cap, the same stability contract
  (`link .95 / load .050`), costs/upgrades/C4 like a wall, and is built by both
  human and authoritative bot action paths (roof-hosted parapets use
  `roof: true` so the builder stands on the storey below). Half walls do not
  enclose a room for interior-container purposes and do not count as full walls
  for doorways/windows/stair anchors.
- **Base generation:** every generated normal base gets a ring of **12–20
  roof-edge half-wall parapets** on outer edges of the top roof (validation,
  stability, materialisation, stepped plans and bot build orders all include
  them). Compact and sandbox hut have no half walls. Stepped plans shift
  parapets with their roof. `dbg/owner_feedback_building_unit.js` 43/43,
  `building_tiers_unit` 38/38, `base_blueprints_unit` 48/48,
  `stepped_foundations_unit` 59/59, `owner_feedback_basegen_unit` **10/10**
  (including the exact 6-bot `/teambuild 4 tower` regression).
  Real-Edge screenshots inspected and kept as tracked evidence:
  `dbg/owner_feedback_half_wall_radial.png`,
  `dbg/owner_feedback_half_wall_tiers.png`.

### 7. Triangle foundation sides now have hitboxes

Root cause: the client registered triangle polygon colliders as `t: 5` without
`x/z`, so `colliderGridCells`/`addCollider` bucketed them at a `NaN` cell and
`nearbyColliders` never returned them. Triangle foundation and triangle floor
colliders now carry their centroid `x/z`; the collision grid additionally
derives a polygon centroid + bounding half-extents as a robust fallback, and
removal uses the same multi-cell footprint. The camera/body now collides with
all three sides while the top remains walkable. Verified for all 3 sides of
both triangle foundation and triangle floor in
`owner_feedback_building_unit.js` plus the real Edge frame
`dbg/owner_feedback_triangle_foundation.png`.

### 8. Zero hunger/water drains health 1/s

See “Health, water, and hunger” above. Shared helpers:
`zeroNeedActive`, `zeroNeedDeathCause`, `zeroNeedDrain`,
`zeroNeedExposureSeconds`, `ZERO_NEED_DRAIN_PER_SECOND = 1`. Client survival and
server bots use the same formula; death messages are `You starved.`,
`You died of thirst.`, `Hunger and thirst claimed you.`; respawn resets all
state. Probes: `owner_feedback_survival_unit.js` 31/31 (including real client
17g VM, real AgentRuntime/Room bots, exact 100 s death boundary, loot drops)
and alt-port `owner_feedback_survival_browser.js` 18/18; `task63_survival_rates`
12/12.

### 9. Fall damage

See “Health, water, and hunger” above. `FALL_DAMAGE_SAFE_HEIGHT = 3`,
`FALL_DAMAGE_LETHAL_HEIGHT = 15`, `FALL_DAMAGE_MAX = 100`,
`fallDamageForDrop(drop)` (linear 100·(drop−3)/12, clamped 0..100, 100 at
>=15 m). Client physics records takeoff height on jump/walk-off and applies
damage at landing through `damagePlayer(damage, 'fall')`; normal flat jumps
produce drop 0. Real-Edge physics drops 3/6/9/12/15/60 m verified in
`owner_feedback_survival_browser.js` (0/25/50/75/100/100 damage; lethal fall
replicates to observers); debug hook `__island.survival.fall`.

### 10. Idle bots under strategy auto take real work

**Superseded by the 2026-12-25 revamp below: idle self-directed work is
universal (no strategy-auto/armament gate, no 3 s grace); see the revamp's
food/idle section.**

Once a team's armament is complete and there is no close hostile contact /
active scout / defence / mission / construction / tactical ownership, an idle
strategy-auto member waits a 3 s grace and then takes low-priority, pre-emptible
Discovery work: **food first** (eat/forage until needs >= 60 and reserve >= 2),
else gather wood/stone/cloth from known targets and haul surplus to the team
chest. Real worker orders always pre-empt the fallback; pre-empted auto work is
not marked gone and resumes afterwards. Non-auto idle home recovery is
unchanged. `owner_feedback_bots_unit` A1–A6, `idle_home_unit` 9/9,
`slice_e_unit` 24/24, `work_crews_unit` 11/11.

### 11. `/team_create [size] [name]`

Operator-only (like every slash command). Defaults: size **4**, team
**Squad**; size is a whole number 1–64 limited by remaining bot slots (64
total); name uses the same single-token `^[A-Za-z0-9_-]{1,24}$` rule as
`/team` (letters, digits, underscore or hyphen; no spaces). `/team_create 3 Red`
spawns 3 bots on team `Red`; `/team_create 5` spawns 5 on team `Squad`.
Bots spawn in a line along the horizontal right vector, centred on the aimed
dry ground, **1.4 m** apart, each an ordinary Rock + Torch starter bot named
`<name> 1..N` with `teamId = [name]`, facing the placer. Every line slot is
checked inside the island on dry ground before any bot is created; any failure
rolls back already-created bots (all-or-nothing). The client attaches the
centre-screen look-ray target for `/team_create`. Unit + real-Edge probe:
`owner_feedback_commands_unit.js` 25/25, `owner_feedback_commands_browser.js`
16/16 (`/team_create 3 Red` replicated to a second page).

### 12. Chat scrolling

`#chat.open` and its `#chat-log` accept pointer input; wheel over the open log
scrolls the log (deltaY, line/page deltas converted) with `preventDefault` and
no camera/build-wheel leak. New messages auto-scroll only when the reader is
already at the bottom; otherwise their scroll position is preserved. While
chat is open, **PageUp/PageDown/Home/End** scroll the log. T/Escape/Enter/Tab
behaviour is unchanged. Verified with real wheel events and screenshots in
`owner_feedback_commands_browser.js` 16/16.

### 13. Bow/Arrow recipes and crafting categories

`CRAFT_RECIPES` (27 total): **Bow** = 200 wood + 50 cloth → 1 Bow (Weapons);
**Arrow** = 25 wood + 10 stone → **2** Arrows (Ammo); **Furnace, Chest, Small
Chest** (and Sleeping Bag) are in **Items**. The crafting UI renders categories
and cards from the shared tables, so no parallel UI table exists. The crafting
table above is updated; `owner_feedback_commands_browser.js` exercises the real
Q menu in Items/Weapons/Ammo/Construction.

### 14. Inventory drag/drop improvements

Implemented in stage 09's shared transfer toolkit and used by inventory, chest,
small chest, furnace and backpack:

- **Stack merge:** left-dragging a non-full stack onto a non-full same-item
  stack combines up to the stack cap; leftover stays in the source (or in the
  container stack when dragging out). A full same-item target is a no-op;
  different-item swap behaviour is unchanged.
- **Middle-click half-split:** middle-dragging carries `ceil(n/2)` while the
  source immediately keeps `floor(n/2)` (so a 1-item stack carries 1 and
  leaves 0). Works inventory↔inventory, inventory↔chest, chest→chest,
  inventory→furnace fuel/ore and inventory↔backpack. Overflow returns to the
  source; dropping on a different occupied item or outside cancels and restores
  the carried half; closing the container / dying also restores it losslessly.
  Burning-furnace splits publish the reduced base at mouse-down so server ticks
  cannot duplicate the carried half; cancel restores the split base and ON
  state.
- **Shift-click auto-transfer:** with a chest, small chest, furnace or backpack
  open, Shift-click an inventory stack to fill matching stacks then empty slots
  in the open container (wood→fuel; ore→matching ore stack then free ore slot;
  never into output slots). Shift-click a container stack to transfer into the
  inventory (matching stacks then hotbar-first empty slots). Remainder stays at
  the source. Shift-click never starts a drag or changes the selected hotbar
  unless the selected slot's stack actually moved.
- **Ghost at mouse-down:** all drag sources set the ghost's `left/top` from the
  click coordinates before any mousemove, so the picked-up icon appears under
  the cursor immediately.
- Verification: serverless VM probe `owner_feedback_inventory_unit.js` 63/63
  and real-Edge probe `owner_feedback_inventory_browser.js` 73/73 (requires
  `BASE_URL` to an alt-port server, deliberately refuses to default to 8021).
  Existing `task66_hotbar_swap` 10/10, `task57_chests_free_deployables` 47/47,
  `task16_furnace_tab` 14/14. (Older `task9_inventory` has two pre-existing CSS
  colour-token expectation failures; `task26_death_backpack` has four stale
  legacy-kit fixture expectations — neither is caused by transfer behaviour.)

### 15. Safely stopping the server

**Killing the Node process abruptly is not safe.** Ctrl+C / SIGINT / SIGTERM
(and Windows SIGBREAK) already call the graceful path in `server.js`:
`server.dustShutdown()` synchronously flushes the complete world state, closes
WebSockets/HTTP and flushes room stashes. A forced kill (`taskkill /F`,
TerminateProcess, power loss) skips that and can lose state written since the
last snapshot (500 ms debounce / 15 s autosave).

The new operator-only **`/stopserver`** sends a private confirmation, waits a
bounded 250 ms so the reply is delivered, then invokes that exact same
`dustShutdown` path and exits cleanly. In a plain `Room`/`app` with no CLI
shutdown handler it refuses honestly (`shutdown_unavailable`) and stops
nothing. The real CLI probe in `owner_feedback_commands_unit.js` starts a child
server with a huge debounce/autosave interval, changes the clock, runs
`/stopserver`, and confirms the reply, clean exit 0 and a flushed state file.

### Verification for the round

- New probes: `owner_feedback_bots_unit.js` 17/17, `owner_feedback_building_unit.js`
  43/43, `owner_feedback_basegen_unit.js` 10/10, `owner_feedback_survival_unit.js`
  31/31, `owner_feedback_commands_unit.js` 25/25,
  `owner_feedback_inventory_unit.js` 63/63.
- Alt-port real-Edge probes: `owner_feedback_commands_browser.js` 16/16,
  `owner_feedback_survival_browser.js` 18/18,
  `owner_feedback_inventory_browser.js` 73/73, plus the building screenshots
  above. Command evidence kept as `dbg/owner_feedback_chat_scrolled.png` and
  `dbg/owner_feedback_crafting_items.png`. Port 8021 and the owner's live state
  were never touched.
- Required browser suite (`task1_hq_metal`, `task2_item_models`, `task3_furnace`,
  `task13_multiplayer`) was **not run** on 8021 because the owner's live server
  occupied the shared slot; the builder/owner should run it on the trial
  branch. Known stale probes not updated: `building_tiers_browser.js`,
  `task8_building_models.js`, `task8_radial_hold.js`,
  `task23_radial_cursor_repeat.js` still hardcode 10 wedges/40 build combos;
  `task57_crafting_queue.js` passes catalog/category/queue checks (26/27) but
  one legacy furnace non-modal Space/close step is stale; `task65_commands` is
  24/24 with its stale operator fixture fixed; some older browser probes assume
  the old 20-stack legacy kit.


---

## Owner revamp round (2026-12-25, `feature/bot-work-revamp`)

The owner rejected the previous round's live behaviour: six-bot towers took an
hour, many bots sat on "work complete"/`low_need`, two crews never finished a
door/lock, and one furnace sat alone on each foundation tile. The branch is for
**owner trial**; primary was not edited. This section supersedes the previous
round's statements about pre-emption (§4), strategy-auto-only idle work (§10)
and one-furnace-per-tile packing (§3).

### What the frozen live state showed

From a read-only copy of the running state (~62–64 min in): two 6-bot tower
crews; `build-1` 39/115 parts and `build-2` 114/115 parts, **zero doors and zero
locks** in the whole world; six furnaces on six separate foundation tiles;
most bots 100–500 m from base at hunger 0–59. The old scheduler (a) gathered
the **entire** 22,870-wood bill before raising a wall, one target per round
trip; (b) built all 115 parts before installing a door and put smelting/locks
last; (c) smelted on ONE furnace with a waiting bot while three furnaces stood
idle; (d) pre-empted workers at low need and sent them on long berry searches;
(e) reserved a whole 3×3 foundation per piece of furniture; and (f) only sent
the client's 56/64 m scene window for `/teambuild` — both live bases had zero
ore/hemp rows and build-1's nearest metal/stone/hemp were 124–166 m away, so
bots spent the first quarter-hour wandering in search.

### 1. Incremental, crew-first construction scheduler (`server/agents/construction.js`)

- **No raw hoarding.** Bots build/craft/smelt from stock already in the chest
  first and gather only when no ready order is affordable. A **hard foundation
  gate** still requires every foundation before any wall (an already-built wall
  on a missing neighbour's edge permanently overlapped that foundation — the
  old 114/115 dead-end).
- **Early entrance.** Doorway walls sort first; the real door is crafted and
  hung **unlocked** as soon as its doorway stands (bench: three physical doors
  at 143/151/157 s). The Tool Cupboard is installed after the ground-storey
  walls, before upper storeys/roofs.
- **Crew field kit.** `/groupbuild` and `/teambuild` issue each crew member
  missing `stone_axe` + `stone_pickaxe` + reusable `build_plan` from the crew
  locker at site start (no free items for `/buildrequest` solo builders or
  combat bots, who still do the real rock-only bootstrap). First workers are
  productive on tick 1 instead of spending 100–140 s each on bootstrap.
- **Batch gathering.** Nearest-first batches chain several `chopTree` /
  `gather` / `pickHemp` steps with one deposit: up to 6 trees, 8 hemp plants or
  3 nodes. Before any foundation exists, wood trips are one tree; until the
  entrance door is hung, two trees; then full batches. Batch size is split
  fairly across currently-free crew (a 2,850-wood remainder is four one-tree
  trips, not one 6-tree trip with five idle teammates).
- **Material lanes.** Idle gatherers spread across metal → stone → cloth →
  wood; once every lane has a claim, extras join the largest uncovered need
  (wood). A single free worker (solo builder / mixed bootstrap crew) takes
  wood first so the first foundation goes up immediately. If every known
  target is already claimed, the bot gets a `waiting_for_<item>` gap instead of
  exploring the island.
- **Wide provisioned window.** Build commands now send and accept a 180 m
  scene window (`client/stages/17-loop-multiplayer.js`, `server/commands.js`):
  nearby trees, ore, hemp and berries are registered as real world truth and
  passed as the site's nearest-first source list (with perception/search
  fallback if a row is genuinely absent). This is what makes far-but-known
  stone/metal/hemp reachable by planned batch trips instead of blind search.
- **Claim reservations.** Every order records its planned chest withdrawals so
  other members cannot promise the same wood/stone/metal twice; the planner
  also subtracts reserved stock. Plan results are cached per tick and
  invalidated when an order starts; preflight navigation blocks have a 5 s
  cooldown instead of a per-tick approach-plan storm.

### 2. Asynchronous, parallel smelting

- The planner's pending smelt output is counted as pipeline stock, so it never
  queues a second burn or extra ore trip for metal already coming.
- A `smelt` order now only withdraws fuel + ore, loads both real ore slots
  explicitly, lights the furnace and **releases the bot**; nobody waits five
  minutes at a furnace. `smelt_collect` unloads and deposits finished output.
- Smelting starts only once **all required furnaces are installed**, and the
  whole remaining demand is split evenly across the installed furnaces (300
  ore → 100/100/100; 200 → 67/67/66), so three furnaces finish together
  instead of one furnace hogging a 15-minute solo burn. `_syncSmelting`
  reconstructs in-flight pipeline state after restore.

### 3. Real doors, real locks, no stranded crew

- Doors are usable immediately (unlocked) while the build runs. The real code
  locks are installed in the final sweep, after all parts and non-door slots
  are in place and the `code_lock` items exist (metal was already smelting from
  ~minute 2). Locking the outer door mid-build stranded outside bots and
  produced `door_locked`/`door_out_of_range` retry loops; the final sweep keeps
  deliveries working and still ends with every door locked to the crew code
  and every living member on its real `authorize_door` list.
- Door lock/authorize/placement stances no longer require standing at the
  plinth height: outside terrain is ~0.3 m below the foundation, so the old
  surface check rejected every outside approach on real ground. Worker and
  scheduler door approaches now accept either side.

### 4. Dense furniture — no more one-furnace-per-foundation

`server/base-blueprints.js` now packs generated normal bases:

- **Furnace bank:** 3 furnaces on ONE foundation tile at `(-0.80,-0.80)`,
  `(0.80,-0.80)`, `(0,0.75)`; K=2 uses two on one tile; 4–6 use two bank tiles
  (2+2 / 3+2 / 3+3). 6-bot tower = 3 furnaces on one tile (bench confirmed all
  three physically hosted by `foundation:c3r2`). Optional leftover apex/corner
  positions become optional furnaces on the same tile.
- **Storage bank:** chest + sleeping bag + Tool Cupboard share ONE tile at
  `(0.945,0)`, `(-0.89,0)`, `(0.055,0)`; optional storage spots remain
  whole-tile extras that the crew scheduler does not build.
- Validation now checks real `DEPLOY_SPECS` footprints inside the tile's inner
  faces (±1.375 m), pairwise non-overlap, shared `slot.access.cell`, and keeps
  old whole-tile centre poses valid. `slot.packed`, `rules.packedFurniture`,
  `rules.maxFurnacesPerTile=3`, `furnitureBanks()` and `arrangeSteppedFurniture`
  moving banks as units are the new contract. Hut/compact exact templates are
  untouched. `dbg/packed_furniture_placement_unit.js` (real WorkerRunner +
  ActionRuntime) placed 7/7 packed layouts
  (shed 3-on-one, shed 4 across 2 tiles, townhouse solo/crew12, tower crew16
  6 furnaces on 2 tiles, lodge) from reachable free tiles with zero failures.

### 5. No low-need pauses, no idle sitting

- **Removed** Discovery's working-bot survival pre-emption state machine and
  **removed bot zero-need health damage/death** (human players still lose
  1 hp/s at zero hunger/water through the unchanged client rule). Bots keep
  hunger/water drain and eat/forage behaviour.
- Boundary eating: idle bots with carried berries eat them quickly through the
  authoritative `eat` action (`discovery.quickEat`, hysteresis to 60). At
  order boundaries the bot is never interrupted mid-order.
- **Universal idle work:** `IdleRecoveryRuntime` no longer gates on strategy
  auto/armament or a 3 s grace. Any truly idle bot (completed site, non-auto
  team, ordinary bot, or an active-site crew member with no claim) takes the
  same low-priority, pre-emptible work: eat → forage/bounded local berry search
  when hungry → haul surplus to its/team chest (active crews only near the
  site) → gather wood/stone/cloth near the anchor → bounded work scan → home
  only when nothing. Active crew with a live claim stays owned by the site.
  Food search is allowed a wider local ring (to ~46 m) so hungry idle bots
  actually reach the nearest bush instead of repeating a futile 22 m scan.
  Active **BaseManager** workers are owned by their running plan (they wait
  for the manager's next gather/craft order instead of chopping the remaining
  campaign trees or carrying its ore away); once the manager completes,
  normal idle work applies. A bot on an active `/walkto` is left alone until
  the route ends (idle work must not replace the terrain walker underneath a
  navigation probe/user walk).
- Result in the final bench: **0 low_need pre-empts, 0 low-need bot-ticks, 0
  deaths, 100 health**, hunger/water minima 41.2+, 16 auto berry meals (20
  berries eaten), truly idle 0.9 %, and low-priority idle work fills gaps.

### 6. Navigation/planning performance (`server/agents/activities.js`, `nav-world.js`, `terrain-navigation.js`)

- `chooseApproach` tries nearest bearing first, unoccupied stances first,
  accepts the first near-straight valid stance (else best of two), pre-filters
  reach, and memoises exact paths for 6 s within a world/overlay revision.
- `nav-world.findPath`: static component prefilter skips disconnected goal
  choices before A*; terrain components are computed once per navigator;
  per-door-signature context sharing; cell-indexed goal snapping;
  `requireGoalY` skips wrong-storey goals; faster A* heuristic/buffers; faster
  local graph build. `terrain-navigation` skips full replans for
  structure-only revisions when the remaining route/doors are still valid.
  `findPath` also recovers a planning origin a few centimetres off the layered
  graph at a doorway threshold (snap to the nearest real same-storey free node
  within 1.8 m, never teleport the body) — this removes the `start_blocked`
  loop when a builder stands in the doorway of the packed 3×3 shed and tries
  to collect its furnaces.
- Probe on the real 6-bot tower fixture: pristine cold approach 82.8 s / 384
  `findPath` → 0.19–0.31 s / 162 cold, 2–4 ms warm. Reference parity 9/9.
  Remaining hotspot (follow-up): local-graph/ctx rebuild per structure or
  door-state revision; caching graphs across door toggles is the next lever.

### 7. Explicit `/basegen` style is honoured before downgrade

Dense furniture made stepped single-storey fits succeed more often, which
turned an explicit `/basegen townhouse` on a slope into a single-storey stepped
lodge. Explicit styles now try (1) the requested style player-legally,
(2) the same requested style on the historical shared-level-with-skirts fit
(so townhouse/tower keep their real stairs), and only then downgrade
(3) other styles player-legally/legacy, then compact, then the sandbox hut.

### Live two-team tower trial + follow-up fixes (round 2)

After the first revamp commit (`05879e5`) was pushed, the owner asked for a
real trial: wipe the state, start fresh, spawn **two teams of 4 about 200 m
apart**, make both build **Tower**, turn `/strategy auto` on both, and watch.
Three live trials were run on port 8021 from this worktree (state wiped
between runs; original owner state backed up under `.qwen/revamp/`). Setup was
identical each time: fresh worktree state; `/team_create 4 alpha` and
`/team_create 4 bravo` on clear staging pads; both `/teambuild <team> tower
revamp-bench-v1` accepted as **Stepped watchtower — tower, seed
revamp-bench-v1, 115 pieces + 12 deployables** (not downgraded); bases
**200.5 m apart**; `/strategy auto alpha on` / `bravo on`; rich 180 m window
(~200 trees, 5–10 ore, 14–23 hemp). Evidence: `.qwen/live/trial1-*`,
`.qwen/live/trial2-*`, `.qwen/live/trial3-*` and `shots*` in the worktree.

**Trial 1 (pushed `05879e5`, before follow-up fixes).** Both towers completed:
**alpha 12m 17s** (created 17:00:11 → complete 17:12:28), **bravo 15m 44s**
(17:00:15 → 17:15:59); 115/115 parts + 12/12 deployables each; all three
furnaces physically clustered on ONE foundation tile per base; 4 sleeping bags
each; 3 doors per base closed/locked with the site code and all 4 crew
authorized; three-storey towers; zero bots below floor level after foundations
(near-base y min = floor top 49.42/49.48, max upper storeys), no deaths, health
100, no low-need pre-emption. But the trial exposed four real defects, all
fixed here:

1. **Stale cloth gather blocked Bravo's completion for ~5 minutes.** bot-8
   started `Gather 80 cloth (8 sites)` at 17:09:06 and kept foraging until
   ~17:14:31 (**5m 22s**) after all four bags already existed (3 installed + 1
   sitting in the chest). Because the last bag is owned by its assigned placer
   (bot-8), the other three crew could not install it and fell into
   `explore berries` / `explore area`; Bravo had all 115 pieces at 17:10:39 but
   completed only at 17:15:59. Alpha's bot-3 was likewise sent on a pointless
   `Gather 30 cloth (3 sites)` trip near the end.
   **Fix:** `_reconcileGatherClaims(site)` + `_cancelGatherClaim` now run every
   active-site tick after `_monitor`. They re-plan `rawNeeds`, and cancel
   in-flight gather claims whose item is no longer needed (`remain <= 0`) or
   whose expected yield exceeds the remaining need by more than one average
   target (paused/interrupted claims and a bot already on the deposit step are
   left alone). Cancelled trips release their knowledge targets (partly
   harvested trees keep real health and can be re-picked), carried stock is
   delivered by Priority 2, the freed bot re-dispatches a right-sized batch,
   and `ordersCancelled` is tracked (net `ordersStarted` keeps
   done+failed=started). This also lets a returning assigned placer install its
   bag instead of foraging.
2. **~2m 20s no-structure plateau while all 8 bots chopped huge wood batches.**
   In trial 1 builds stayed at **46/230 from T+197 to T+337** (17:04:09→17:06:29)
   while every bot was on `Gather 4500 wood (6 sites)` / cloth trips; then
   47→157 in the next ~100 s. Not idle, but the base visibly stood still.
   **Fix:** `_pickGatherBatch` caps — wood at **2 trees / 1,500 wood** after the
   early phase (1 before first foundation, 2 while entrance missing), cloth at
   **3 hemp / 30 cloth** (was 8 sites / 80 cloth), ore nodes at 3. Short trips
   deliver frequently, leave a sliver of need for the next free member, and
   keep builders supplied; the 6-tree all-hands batch / single-bot 8-hemp
   marathon can no longer happen.
3. **Post-completion armament idling at the yard (~4 minutes).** After alpha
   completed at 17:12:28, its `strategy-armament-alpha` BaseManager stalled
   with `uzi:blocked(containers busy)` / `9mm_bulletsx4:queued`; three alpha
   bots showed **DONE** at the yard and one was on `Wait for sulfur`; all four
   stood stationary near the chest from **17:14:26 to 17:18:21** (hunger
   16.4–26.3), because `IdleRecoveryRuntime._ownedByBatchController` treated
   every active BaseManager worker as owned and refused universal idle work.
   **Fix:** `_isStrategyArmamentManager` (plan id `strategy-armament-*` or name
   ending `team armament`) is exempted from ownership: an armament worker with
   a running job is already skipped by `worker.isActive`, while a worker with
   no job falls through to universal idle work (eat/forage/haul) and is
   pre-empted when an armament order becomes ready. Ordinary BaseManagers
   (campaign, armory) keep the original ownership rule. New probe
   `dbg/armament_idle_unit.js` **8/8** (real room/strategy/armament manager:
   idle member forages and eats while a 9mm bill is blocked; running armament
   job untouched; ready job pre-empts low-priority auto; campaign control still
   owns/park its idle member).
4. **Free crew on low-priority `explore/forage` during active-site material
   waits.** Reduced by the batch/reconcile fixes (no 3-bot 93s forage window);
   remaining cases are short: when the last missing amount fits one partial
   tree, one bot gathers while another free hungry bot takes a low-priority
   berry search instead of standing idle. Documented as a residual, not an
   idle state (HUD shows WORKING/foraging, not DONE at the yard).

**Trial 2 (fixes 1–3, before the late-failure cooldown / lock-demand fixes).**
Bravo finished **13m 14s** (17:36:59 → 17:50:13) — **2m 30s faster** than trial
1, with no stale cloth trip and no bag stall; alpha finished **14m 43s**
(17:36:56 → 17:51:38), slower than trial 1 because of the two late-stage issues
below. Post-completion idle was gone: at trial end every bot had a running
task — alpha's four were all on `alpha team armament · job-*`, six bots were
moving on auto forage/armament returns, and two were on real `Wait for sulfur`
furnace waits (alpha 2 and bravo 1, stationary at the furnace/yard as real
smelt steps, not DONE). No bot stood at the yard marked DONE. Two more
late-stage defects surfaced and were fixed:

- **Alpha late failure storm (9 → 68 failed orders).** At T+630–652, while the
  remaining wood need was small, a nearest gather target that could not be
  reached/felled was retried by every free bot in a tight loop — 56 retries in
  ~22 s — because `_gatherCandidates` adds provisioned `site.sources` rows from
  the world view directly and bypassed the per-bot knowledge failure cooldown.
  **Fix:** `ledger.targetCooldown` keyed by target key; `_claimFailed` sets
  8 s (20 s for approach failures) and `_gatherCandidates` skips cooling
  targets, so another target is chosen. Partly chopped targets stay reusable
  after the cooldown.
- **Extra smelt/gather-metal during the lock sweep.** While three `lock_door`
  claims were in flight, `_wanted` still counted a `code_lock` for each
  unlocked door while `_mainStock` subtracted the code_lock reserved by those
  very claims, so the planner thought it was short and started a pointless
  `Gather 129 metal_ore` + extra wood (and could start another smelt). **Fix:**
  `_wanted` skips the `code_lock` demand for a door whose real
  `lock:<slotId>` claim is already in flight; if that claim fails the demand
  and reserved stock immediately return.

**Trial 3 (final fixes: cooldown + lock-demand + all above).** Both teams
completed within 29 s of each other and **all eight bots had real armament jobs
immediately after completion** (no DONE-at-yard idle). Alpha: created 17:59:10
→ complete 18:12:13 = **783 s (13m 03s)**; bravo: created 17:59:14 → complete
18:12:42 = **808 s (13m 28s)**. Both towers 115/115 + 12/12, 3 locked doors
with all 4 crew authorized, 3 furnaces clustered on one tile, 4 bags, three
storeys. Both towers were finished together at 18:12:42 = **13m 32s after the
first `/teambuild`**, vs **15m 48s** in trial 1 (2m 16s faster overall; bravo
2m 16s faster than trial 1; alpha 46 s slower than trial 1 because the
conservative 2-tree batches left less endgame surplus, but 1m 40s faster than
trial 2 and the completion spread shrank from 3m 27s to 29 s).
- Alpha: orders 204 started / 189 done / **11 failed** / 12 cancelled / 15
  gathers; bravo: 200 / 188 / **8 failed** / 13 cancelled / 18 gathers. The
  trial-2 late failure storm is gone (11 vs 68; no 56-retry burst), and no
  `Gather 129/96 metal_ore` or extra smelt started while the three lock_door
  orders were in flight (lock-demand fix). Cancelled over-sized gathers are
  reported separately from failures; no stale cloth trip and no bag stall.
- Post-completion: for the first ~1.5 minutes alpha's four members were all on
  `alpha team armament · job-414..419`, bravo's four all on `bravo team
  armament · job-429..433`, walking to real harvest/smelt/arm steps; no bot
  stood at the yard marked DONE. After that first armament wave, at the end of
  the 3-minute window all eight still had a running task: **alpha 2 and bravo
  1 on a real `Wait for sulfur` furnace wait** (stationary at the furnace,
  shown WORKING — a real smelt step, not DONE), **alpha 4 on armament `Return
  to yard`** (moving 133 m), and the other five moving on low-priority `explore
  berries` / `discover berries` (hunger 16–19). No bot was DONE at the yard;
  the old pattern of 3 DONE + 1 wait for ~4 minutes did not recur.

New regression probe `dbg/gather_reconcile_unit.js` — **10/10** (~12 s) — drives
real `/team_create` + `/teambuild` crews through the live tick loop:
- 4-crew shed (64 pieces + 10 deployables): 28 gather claims started, **16
  cancelled live** (12 need-covered, 5 over-sized, 1 both; 3 cloth, 9 wood, 3
  metal_ore, 1 stone), 12 completed normally; controls: 12 still-needed gathers
  never cancelled; every cancelled case has a reconcile-time justification
  (e.g., cloth 30 trip cancelled at raw cloth 0; wood 1500 trip cancelled with
  remaining need 718 after an older 4500 claim, avg target 750); freed bots
  either delivered carried stock on the same tick or re-dispatched a smaller
  batch (1500/2-tree → 75/1-tree); every started gather obeys cloth≤3, wood≤2
  trees, nodes≤3; chest/inventories equal ledger at all cancellation ticks and
  completion; 64 owned builds + 10 owned deployables; all 4 bags placed by
  their assigned placer.
- 2-crew compact bag scenario: the assigned placer of the last bag is on a real
  3-plant/30-cloth gather when raw cloth need hits 0 (both bags already crafted
  and carried/held); the reconciler cancels that gather, the bot delivers its
  carried cloth and installs its OWN bag 140 ticks later; zero hemp picks
  after the cancel; 10/10 + 6/6 complete; physical stock == ledger.

`construction_b_unit.js` B3c/B6b updated for the new batching semantics:
B3c accepts short whole-tree surpluses and counts completed gathers + cancelled
trips (≥6 attempts; physical stock still equals delivered, stone/metal/ore/
charcoal exact); B6b counts fresh gather attempts as completed gathers +
cancelled trips whose carried wood is then really delivered.

### Spawn cabin removed permanently (owner follow-up, 2026-12-25)

Owner asked to remove the log cabin at the spawn permanently ("I don't need it
any more") and start a fresh-state server with two 4-bot teams already moving
along their progression. The cabin was purely a client-side procedural prop
in `client/stages/03-cabin-ground-foliage.js`; it is now not built at all:

- `const cabin` is only a deterministic terrain-selected **spawn anchor**
  (`{x,z,yaw,cs,sn,plat,low,removed:true}`) used for initial/respawn facing and
  the old coordinates used by spawn/clearing/debug code. There is no cabin
  group/mesh, no materials, no fireplace/fire light, no foundation/platform
  floor regions, no door/window/table/stool meshes, and no type-4 colliders
  (live check: colliders 33029→32630, t4 391→**0**, floorRegions 316→**0**,
  `cabin.fireLight`/`cabin.group` false).
- The 30 m open spawn meadow (`cabinClears`, around the old anchor x234.62
  z115.06) and scenery/respawn exclusions are kept so the player spawns in a
  clean open clearing instead of inside dense forest. The spawn point itself is
  unchanged (210.62, 96.45, 115.06); initial/respawn yaw still faces the open
  meadow/old site.
- `client/stages/10-building-placement.js`: the old log-cabin footprint veto
  ("the cabin is here", `cabinPoly`) is removed. The old cabin site is ordinary
  buildable ground now; verified by a real typed `/basegen hut` at (233.9,
  93.4, 115.1) in a throwaway room (`Generated Compact hut ... Placed at
  233.9, 93.4, 115.1`), with zero page/console errors.
- Spawn screenshot with no cabin (open meadow/forest, HUD only):
  `.qwen/live/shots/cabin-removed-spawn.png`; old-site hut check:
  `.qwen/live/shots/cabin-old-site-build.png`.

Fresh-state server started after wiping the worktree `.dust/state.json`;
`/team_create 4 alpha` + `/team_create 4 bravo`, both `/teambuild <team> tower
revamp-bench-v1` accepted as Stepped watchtower (115 pieces + 12 deployables),
`/strategy auto alpha on` + `/strategy auto bravo on`. At 2026-12-25 20:00:28
both sites were active with 4 live orders each and all eight bots moving
(alpha at 588,234 staging → 588,208 target; bravo at 396,336 → 412,304;
200.5 m between bases); server PID **125176** on 8021. This is the live state
left for the owner to join and watch (owner state copy is fresh, not the
previous trials).

### Post-build TeamSteward: always-on needs-driven job board (owner follow-up, 2026-12-26)

Owner feedback after the cabins were removed: once a tower was complete, team
alpha wandered, every furnace sat cold/empty, bots walked instead of sprinting
(hungry), and there was no mechanism that kept putting "get the furnaces
running / get ore / get wood / get food / craft guns" jobs onto a board for any
idle bot to take. Root causes found in the live room: the armament
BaseManager is an order-driven ledger with one bill at a time on one shared
chest and one long smelt-and-wait job per bill; after the order phase it
stopped covering all raw needs (metal ore only), left every other furnace
unused, and the automatic food search could wander far while bots starved.

**New runtime:** `server/agents/steward.js` (`TeamStewardRuntime`, attached as
`room.agents.steward`, ticked after `strategy` and before missions /
constructions / discovery). It is enabled per non-neutral team that has opted
into strategy (`group.enabled || group.auto`), owns a real chest + furnaces,
and has a completed construction site crewed by its members. Pure construction
fixtures and non-auto teams are untouched. It watches real world state every
tick and posts **short claimable jobs** that any free team member can receive;
it never moves items, fills a furnace directly, or mutates stock. Jobs are
ordinary WorkerRunner scripts over the real actions.

**What the board constantly creates (highest priority first):**

- **Food (per hungry/thirsty free bot, hunger/water < 60):** eat carried
  berries up to 80; otherwise choose a real ripe bush in the local base area
  (<=160 m from the team chest, preferring more ripe slices and less travel
  from the bot), `pickBerry` the available slices, then one real `eat` step
  per berry until restored. Eat to 80 gives a buffer so bots stay above the
  >20 sprint gate; once fed they visibly sprint to the next job. Uses the
  authoritative berry picked timestamps/regrowth, never sends a starving bot
  across the island for one lone far berry; if every local bush is empty the
  bot waits/eats carried food and retries. Observed: hungry bots (19-52) were
  eating within seconds of joining; most reached 58-79 and sprinted to their
  next job, while bots still on a gather trip kept working and were fed as
  soon as it finished; one navigation-blocked bush failed over to the next
  local bush with zero stuck bots.
- **Bring home carried stock:** any free bot carrying wood / metal_ore /
  sulfur_ore / HQ ore / metal / HQ metal / sulfur / charcoal / gunpowder
  deposits every carried stack into the base chest (`deliver`), so old gather
  trips and failed withdrawals are not stranded in inventories.
- **Furnace tending (all owned furnaces, not one):** for every furnace that is
  off and not already claimed: if output slots hold charcoal/metal/sulfur/HQ
  metal, first post **Collect furnace outputs** (`unloadFurnace` + real
  deposits for every output kind present); if it still holds ore, post
  **Relight** (withdraw wood, load fuel, operate on); otherwise post **Get
  furnace running** (withdraw fuel wood + ore from the chest, load the real
  dual ore slots via shared `furnace.planFurnaceOreLoads`, then light it). The
  worker does **not** wait for the burn: the job ends right after lighting,
  so that bot goes back to food/gather/craft while the furnace simulates.
  Ore priority follows the gun bottleneck: HQ ore (uzi) → sulfur ore
  (gunpowder/ammo) → metal ore; chunks are capped (metal 60, sulfur 24, HQ 20)
  with 1.15x fuel + 8 wood margin; all three furnaces per team can burn
  concurrently. Jobs reserve their furnace and withdrawn wood/ore so two bots
  cannot double-load or empty the same chest.
- **Gather raw materials:** targets only real full/alive nodes and trees from
  the live worldView catalog, nearest to the base, each reserved to one job.
  Metal nodes yield metal_ore + the rare HQ ore with the real stone pickaxe
  yield (`gather` 14 hits + deposits of the actual rewards); sulfur nodes yield
  sulfur_ore; trees yield wood (`chopTree` 20 hits with stone axe). Concurrent
  metal trips are capped at two per team (counted across **in-flight** jobs,
  not re-posted every tick — this was a tested bug: six bots were all sent to
  metal and nobody chopped wood), sulfur at one, wood at one normally and two
  when wood <110. If wood falls low, wood jobs outrank metal; the demo saw
  wood recover 8→659 and stay stocked while furnaces burned.
- **Craft guns / ammo / intermediates:** from real chest stock minus active-job
  reservations, posting short craft jobs that withdraw the real ingredients,
  run the real timed `craft` action per batch, and deposit the product:
  gunpowder (sulfur20 + charcoal30 per batch, target needed for missing ammo),
  9mm bullets (gunpowder5 + metal10 → 4 bullets, up to 4 batches), and uzi
  (metal200 + HQ metal10, up to one per job). Team targets are 4 uzi + 16 9mm
  total counted across chest **and** member inventories, so armed bots do not
  trigger over-crafting. Successful entries in the isolated real-server tests:
  `Craft 4 9mm` and `Craft 2 Gunpowder` completed via the real action (a wrong recipe-id
  bug, `9mm_bullets` vs recipe id `9mm`, was caught in the stressed run and
  fixed; a timeout on a far-away crafter was raised to 90 s + 8 s/batch).
- **Armament ledger stays for readiness/arming only:** when the steward is
  enabled, the armament BaseManager is created with `plan.passive = true`
  (`BaseManager.tick` records/checks nothing and claims no jobs); `armament`
  still computes readiness/missing from live chest stock and runs its real
  withdraw/equip arming scripts once the chest holds uzi + matching ammo.
  This removes the competing one-bill-at-a-time manager jobs without changing
  the arming contract or any non-steward tests.

**Fairness/claiming:** the steward never interrupts real work (construction,
armament, scout, raid, defence, anything non-low-priority); it may preempt
only WorkerRunner low-priority auto search/return-home, exactly like other
real work. Every tick it first feeds hungry free bots, then delivers carried
stock, then fills the remaining free bots from the needs list (collect > craft
uzi > light furnace > craft ammo/gunpowder > deliver/gather wood/metal/sulfur).
For craft/furnace/collect it prefers the free bot nearest the base; for gather
the nearest free bot to the node. Each job is monitored by its WorkerRunner
runId and released on done/failed/cancelled/timeout; failures back off per
target (5 s → 120 s exponential) and never spin. `/jobs [teamId]` (operator
chat) prints the live steward jobs, stats, recent outcomes and per-team
stock/needs; `room.agents.steward.snapshot()` is the structured form.

**Verification evidence:**

- `node --check` clean for `steward.js`, `runtime.js`, `base-manager.js`,
  `armament.js`, `commands.js`.
- Isolated real-server tests on `.qwen/live/steward-test-state.json` (a copy of
  the owner's mid-run state; port 8137, own state file, never touched the
  live room) drove the stressed state from all-cold/all-empty with bots at
  hunger 2-19 to: all three alpha and all three bravo furnaces burning ore;
  outputs collected (metal 0→180, charcoal/HQ collected); wood 8→659;
  delivered metal/gunpowder/sulfur/HQ; completed real crafts for gunpowder
  and 4×9mm; bots fed to 60-75 and sprinting. Zero page/console errors. Logs:
  `.qwen/live/steward-test*probe.log`, screenshots not applicable (server-side
  only; no client change).
- **Fixed demo for the owner on separate port:** copied the owner's 19:00:46
  live state to `.qwen/live/steward-live-state.json` and started fixed-code
  server **PID 20980 on http://localhost:8022** (the owner's own 8021 server
  PID 2008 was started by the owner and was left untouched per the workflow
  rule). On that copy: all furnaces were off/empty and bots hunger 19-52 at
  start; after ~2 min feeding + steward jobs, fed bots were hunger 57-73 and
  sprinting, two bravo gatherers were still working at 35-39 and next in the
  food queue, alpha had two metal furnaces burning plus an HQ batch and a
  collected output, all three bravo furnaces were smelting metal, chest stocks
  were updated from real deposits, `/jobs alpha` showed 23 created / 14 done /
  1 failed (`replan_goal_blocked`, retried), and zero client errors. At
  ~19:07 the copy had wood back to 905, metal outputs (60 each) waiting in
  bravo's three furnaces for collection, alpha HQ smelting and ammo/gunpowder
  stocks moving, with no bot below hunger 42. A short
  bounded keeper (PID 28168, `keeper8022.js`) keeps **8022** ticking for up to
  20 min and auto-exits 20 s after a real player joins; it does not chat or
  move. To apply the fix on 8021, stop the old server process and restart
  `node server.js 8021` from this worktree (latest `.dust/state.json`).
- **Unit sweep:** first full run after adding the steward was 79/80; the only
  failure was `construction_b_unit.js` (4 checks) because the steward
  activated on completed construction fixtures without a strategy group and
  moved builders during walkability checks. `teamEnabled` now requires the
  team's strategy group to be enabled/auto; rerun `node dbg/construction_b_unit.js`
  → **ALL PASS 25/25**, zero FAIL lines. A clean full sweep after that gate is
  recorded in the ledger (`lead_sweep8`).

**Known limits / honest residuals:** uzi production is HQ-ore-limited: ordinary
metal nodes give one HQ ore per full 14-hit harvest with a stone pickaxe, and
the live synced world catalog contains no rare `high_quality_metal` nodes yet;
expect the first uzi after ~10 full metal-node trips (two gatherers at a time),
with ammo/gunpowder/metal stocking up sooner. C4/raid packages are not part of
the steward (only the 4-uzi/16-ammo armament); auto scouting still happens for
bots not claimed by jobs. A full-autonomy audit after many hours was not run;
unlike the earlier unattended keeper, the fixed demo's keeper is capped at 20
min and exits on owner presence, and the room pauses when empty.

### Combat pause / cancelled-task freeze fix (owner follow-up, 2026-12-26 22:57)

**Report:** every bot appeared "paused or cancelled" in its current action.

**Live diagnosis (8022 copy at 22:57):**
- Both teams were now fully armed (alpha 4/4 uzi; bravo 3/4 + one uzi in the
  chest) and all six furnaces were off with `stopReason: out of wood` though
  the chests still held wood — the workers never got to light them.
- Client `botTasks` showed the freeze directly: alpha 2/3/4 and bravo 2/4 had
  `status: interrupted`, `reason: combat:bot-7` / `combat:p0df3a58cd7`; bot-1
  and bot-7 had `status: cancelled`, `reason: steward_timeout` after 30 s.
  Everything was stationary at hunger 0–10 (alpha 1-4, bravo 2-4), hp 100.
- Positions: alpha cluster around 600–608,278 and bravo-3 (bot-7) at 612,312 —
  horizontal distance **28–36 m**. TacticalRuntime's default `sightRange` is
  36 m but `attackRange` is 28 m. `_tryDefenseInterrupt` interrupted any
  working bot that merely *saw* a hostile inside 36 m, set `pausedWorker`, and
  `tickBot` had no approach step for an attack-order target beyond 28 m: it
  froze in reacting/holding/engaged without firing. Contacts refreshed
  `lastThreatAt` every tick, and the squad call-out relay kept even far-away
  bravo bots (at their base, 190 m away) from resuming their parked runs.
- `TeamStewardRuntime._monitor()` treated `interrupted` like a running job and
  cancelled it with `steward_timeout` once the food-job deadline passed —
  turning combat-paused tasks into `cancelled: steward_timeout` and removing
  the run that TacticalRuntime was supposed to resume.
- A fight had also occurred: human `Wanderer 4` died at the bravo base
  (`backpack p0df3a58cd7` with 30 stacks at ~417,310); bravo 2/4 were
  interrupted by `combat:p0df3a58cd7`. Armed bots auto-engage human players
  inside their weapon band (existing TacticalRuntime policy — unchanged here).

**Fixes:**

1. `server/agents/steward.js` `_monitor()`: a WorkerRunner task with status
   `interrupted` is **never timed out or cancelled by the steward**; it is a
   parked combat/defence run owned by TacticalRuntime and will be resumed or
   failed by it. Only genuinely `running` jobs keep the steward timeout.
   Done/failed/cancelled tasks still release the job normally.
2. `server/agents/tactics.js`:
   - Attack engagement now uses the real firing band with a small vertical
     tolerance: in-range hostiles are `distance <= attackRange + 2` (30 m) in
     both `_tryDefenseInterrupt` and `tickBot`; the fire branch fires at that
     same `dist <= attackRange + 2`. A 27.7 m horizontal pair on different
     floor heights (3-D distance 28.2 m) used to be interrupted under the old
     `+0.5`/exact checks yet refused a shot; they now shoot and resolve.
     Visible hostiles outside the weapon band no longer park a working bot.
   - A bot with a running or combat-paused work run ignores **squad call-out
     relay** contacts (it already keeps working unless it personally sees a
     target in band). Idle/free fighters still respond to call-outs exactly as
     before; only parked workers were being held hostage by a far spotter
     constantly refreshing the call-out.
   - If a paused worker is truly out of ammo (magazine 0 and no reserve), it
     disengages: clears target/callout/threat, returns to idle, restores its
     work tool and resumes its suspended job. A free/idle fighter's
     `out_of_ammo` combat contract is unchanged (bow/fire-discipline probes
     still pass).
   - Once a target leaves the band / combat memory expires, the existing
     reset block clears `pausedWorker` and resumes the original work run.

**Verification:**
- Targeted post-fix probes: `tactics_unit` 15/15, `tactics_callout_help_unit`
  4/4, `tactics_defense_unit` 6/6, `tactics_fire_discipline_unit` 9/9,
  `tactics_flanking_unit` 3/3, `armament_idle_unit` 8/8, all zero FAIL.
  Clean full `dbg/*_unit.js` sweep after these edits is recorded in the ledger
  (`lead_sweep9`).
- Isolated recovery test on a fresh copy of the frozen 22:57 live state
  (`.qwen/live/recovery-test-state.json`, own port 8137, new code): before the
  fix 7/8 tasks were interrupted/cancelled; after the final fix **no task is
  interrupted at t11–t35**, all eight bots hold real jobs (food, bring home,
  furnace light, collect, gather), 3–5 furnaces relight, hunger climbs from
  0–10 to 27–82, zero page/console errors. See
  `.qwen/live/recovery-probe3.log`.
- Live 8022 (our server, state `.qwen/live/steward-live-state.json`) was
  restarted with the fix as PID **12916** at 23:02:50 after backing up the
  frozen state to `.qwen/revamp/state-combat-freeze-2257.json`; keeper PID
  18084 keeps it ticking until the owner refreshes/human joins (auto-exit
  20 s). At 23:03:34 three furnaces were already on and hunger had climbed
  from 0–10 to 27–68 for the bots that had eaten; the owner needs to refresh
  **http://localhost:8022** to reconnect (active tasks are not persisted, so
  the restart itself also clears the frozen runs).
  Follow-up observation: at 23:04:52 all active tasks were `running` (none
  interrupted/cancelled), hunger had reached 30–72 with the lead bot at 0 and
  three furnaces on. By 23:06:44 **all six furnaces were on**, the last
  hungry bot was eating (hunger 9), everyone else was 46–65 and sprinting.
  With the freeze removed the two armed teams did resume their fight: alpha 1
  (bot-1) was killed, then bravo 1 (bot-5, still on pickaxe); at 23:08:46 six
  bots remained alive (alpha 2/3/4, bravo 2/3/4; hp 100/58/100 and
  16/58/100), all hunger 46–75, two furnaces on. The unattended keeper was
  then stopped (only it was connected) so the fight could not continue/whip
  the rest with nobody watching; room is paused at that saved state until
  the owner opens 8022. No respawn/ceasefire mechanic is part of this change;
  if the owner wants to watch the economy without further PvP, add a clear
  ceasefire/hold order or bot respawn as a separate follow-up.

**Not changed:** armed bots still auto-defend against any real player inside
their engagement band, including a neutral spectator — `Wanderer 4`'s backpack
remains at the bravo base (~417,310). Watch from outside ~30 m or `/noclip`
above the fight; changing human/bot hostility policy is a separate design
decision and was not touched here.

### Bot auto-respawn at sleeping bags / random beach + walk home (owner request, 2026-12-26 23:38)

Owner: bots must respawn when they die — that is why the crew places sleeping
bags; if a dead bot has no available bag it should spawn at a random point and
walk home. Implemented in `server/agents/runtime.js`, `server/room.js`,
`server/agents/construction.js`, with new probe `dbg/bot_respawn_unit.js`.

**Death -> respawn lifecycle:**

- All three lethal bot paths — gunfire `Room.fireGunFor`, melee
  `Room.applyToolHit`, and arrow hits in `resolveServerArrowHit` — now call
  `removeBot(target.id, { dropItems: true, cause: 'combat', respawn: true })`.
  Ordinary/administrative removal (`/kickbots`, rollback, etc.) does **not**
  respawn.
- `AgentRuntime.remove` keeps the existing death behavior first: every carried
  stack becomes a real physical drop at the body (`dropBotLoot`), the actor is
  removed from bots/world/tactics, its worker/action/move runs are cancelled
  and `player:leave` is broadcast. Then, only with `respawn: true`, it queues
  `{seq,id,name,teamId,color,diedAt,respawnAt,cause,death}` in
  `runtime.pendingRespawns` (default delay **5 s**, `respawnDelayMs`). The same
  stable bot id/name/team/color are retained.
- `AgentRuntime.tick(now)` calls `_processBotRespawns(now)` **before** the
  empty-runtime early return, so even if every bot died the queue still fires.
  A due entry is materialized with `runtime.spawn` using the same id/name/
  team/color: full vitals (health/hunger/water 100), alive, on ground, and a
  **fresh crew field kit** — Rock, Torch, stone axe, stone pickaxe, build plan
  (Rock in hand). Weapons, ammo, ore, berries and other carried goods are NOT
  duplicated; they remain in the death drops for looting. `bot:respawn` and
  `bot:respawned` events/records carry kind, bag uid/position/fresh kit.
- **Available owned sleeping bag -> respawn at the bag.** `_ownedBags(botId)`
  finds the dead bot's own bags; the first whose `_bagCooldownUntil <= now` is
  used. Its safe standing point comes from the existing `_bagRespawnPoint`
  (same foundation/ground rule as human bag respawn), and the existing
  server-owned **5-minute cooldown** is applied with `_startBagCooldown` (also
  affecting same-owner bags within 100 m, exactly like a human bag respawn).
  The bot reappears at its base bag without any walking.
- **No own available bag (none placed, destroyed, or all owned bags still on
  cooldown) -> random beach + walk home.** Uses the existing
  server-authoritative `_pickBeachSpawn()` (dry low-slope shoreline, clear of
  structures/nav obstacles/players, injectable RNG) and returns kind `random`.
  Then it starts a real, normal-priority WorkerRunner script
  **`Respawn · walk home`** (speed 2.9) with one `goto` step to the home safe
  point. Home target precedence: the bot's own bag standing point even while
  cooling down -> a teammate's sleeping bag (same team, including another
  pending respawn) -> the strategy group's base/home -> any real team-owned
  deployable (chest/furnace/cupboard) -> its construction placement -> its
  last death position (so a mission/fixture bot with no bag/base still has a
  real walk-home destination). It therefore physically walks across the island
  using the shared navigation/doors path; on arrival the
  steward/armament/tactics layers take over normally. No teleport home.
- **Persistence:** `AgentRuntime.exportState` now includes `respawns` and
  `nextRespawnSeq`; `restoreState` re-queues valid pending entries whose bot is
  not alive. A due timestamp in the past materializes on the first tick; a
  server restart never drops a pending respawn.
- **Complete-base crew retention fix:** `ConstructionRuntime.restoreState`
  used to filter a site's `crew`/`owner` to bots currently in `runtime.bots`.
  Because agents restore before constructions and before pending respawns
  materialize, dead-but-respawning crew were dropped from the site, their
  existing builds/deployables were no longer counted (`crewSet`), the ledger
  collapsed (e.g. 86/115 parts, 10/12 slots), and the first tick reopened a
  finished tower to rebuild pieces that already existed. `knownCrew` now also
  accepts ids in `runtime.pendingRespawns`; restored pending crew keep their
  ownership and the ledger reconciles to **115/115 parts + 12/12 slots,
  complete, reopened 0** for both towers.

**Live backfill for the two bots that died before this feature existed:**
`bot-1` ("alpha 1") and `bot-5` ("bravo 1") already had their own sleeping bags
at the alpha/bravo bases. A one-time ignored script
`.qwen/live/backfill-respawns.js` added their pending respawn entries
(identity/team from the frozen backup) to the paused live state; no new
inventories were invented. On the first tick both materialized at their own
bags: alpha 1 at (595,216) and bravo 1 at (419,311), both hunger/health 100
with the fresh crew kit; both bags received the 5-minute cooldown. Live state
then showed **8 bots, 230 builds, 24 deployables, both constructions
complete/reopened 0**; armament reopened for the unarmed returnees through the
ordinary ledger (the check captured `Arm bot-3 with uzi` running and the
steward crafting gunpowder/ammo, lighting a furnace and chopping wood while
alpha/bravo managers rebuilt readiness; returned bots are rearmed from chest
stock as it permits). Zero page/server errors.

**Verification:**

- New `node dbg/bot_respawn_unit.js` -> **ALL PASS 10/10**:
  loot/pending identity; bag respawn at same id/team with full vitals + fresh
  kit (no duplicated uzi/ammo/ore); 5-minute bag cooldown applied; all-bag-
  cooldown -> random beach + non-low-priority `Respawn · walk home` goto to
  own bag home; random point dry/inside island; no-own-bag -> team bag home;
  export/restore pending entry -> materializes at bag; plain removal never
  schedules.
- Existing targeted probes still green after the new death hook:
  `bot_team_combat_unit` 27/27, `bot_human_combat_unit` 14/14,
  `bot_friendly_fire_unit` 4/4, `tactics_unit` 15/15, `tactics_defense_unit`
  6/6, `owner_feedback_bots_unit` 24/24 (zero FAIL).
- `dbg/campaign_unit.js` F1 was updated for the new death contract: it now
  asserts the real kill/loot/removal **and** the subsequent random respawn of
  Red Sentinel (same id/name/team, full vitals, fresh crew kit, `Respawn ·
  walk home` started) instead of the old permanent-death expectation; 13/13
  PASS.
- **Mission/raid outcome with respawning defenders:** the runtime keeps
  `lastBotDeaths` (id → wall-clock death, surviving the respawn and persisted
  in export/restore). Mission snapshots now annotate each defender with
  `eliminated` (a real death at/after mission start) and `respawned`
  (`eliminated && alive`). `_tickAssault` counts a defender eliminated if it
  has a recorded death in the raid lead-up window (60 s before assault), so a
  defender who died in the prompt skirmish/assault and already came back on
  its 5 s respawn cannot keep the raid stuck in `assault` forever; its
  respawned body still fights and can kill the looter. `/mission status` now
  reports `red defenders neutralized X/N (Y alive now, auto-respawn
  included)` instead of implying the current alive count is the mission
  outcome. `mission_unit` S5/S7 and `slice_e_unit` E2c were updated to assert
  the real kill + respawn + raid completion: mission 13/13, slice_e 24/24.
  Clean full `dbg/*_unit.js` sweep including the new probe recorded in ledger
  as `lead_sweep12`.
- Live 8022 fixed-code server restarted with the backfilled state as PID
  **18816** (own server; owner's old process already gone), paused after the
  verification client closed. Opening http://localhost:8022 resumes the
  eight-bot state (alpha 1/bravo 1 just back at their bags; alpha 3 still
  awaiting arm, bravo 1 waiting to be rearmed).

### /noclip inspection protection: invisible to bots + invincible (owner request, 2026-12-27 13:21)

Owner: while in `/noclip` the human must be invisible to bots and invincible.

**Server (`server/commands.js`, `server/room.js`, bot perception runtimes):**

- `/noclip` now owns an explicit server-side human flag `player.noclip` (alongside
  `client.noclip`). Turning it ON while alive restores full health/hunger/water
  (100), clears `diedAt`/last-hit metadata, broadcasts the updated
  `player:state` (so every bot's WorldView sees the flag) and sends the normal
  `t:'noclip'` packet; the operator message says the player is invisible to
  bots and invincible. Turning it OFF clears the flag and restores normal
  visibility/vulnerability; the message says bots can see and hurt again.
  The flag is never persisted: `attachProfile` sets `p.noclip=false` for every
  fresh/reconnecting connection and `leave` clears it on the profile/client, so
  a reconnect always starts visible and vulnerable. Only humans can be
  protected (`_isNoclipProtected` requires `isBot !== true`).
- **Invincible (authoritative paths):**
  * `Room.fireGunFor`: the hit-sweep ignore predicate excludes noclip humans,
    so bot/human bullets pass straight through with no hit, no `player:hit`
    and no damage; same-team exclusion unchanged.
  * `Room.applyToolHit`: returns `{ok:false, reason:'invulnerable'}` without
    HP change or hit broadcast.
  * `Room.resolveServerArrowHit`: returns before damage/embed for a protected
    target.
  * wrong-code lock zap (`lock:authorize`) returns before the 10-damage zap;
    `player:death` is ignored while protected.
  * `playerState` owner-state sync: while `p.noclip` it ignores owner-reported
    damage/death/need drain and pins health/hunger/water to 100, alive true,
    diedAt null (so stale in-flight hit packets or zero-need packets cannot
    kill the inspector). Turning noclip off returns to the ordinary sync rules.
  * Client (`08-inventory-vitals-ui.js`, `17g-survival.js`, `17h-commands.js`):
    `damagePlayer()` returns `{ok:false, applied:0, reason:'noclip'}` for every
    source (hit/fall/zap/exposure/debug); `updateSurvival()` skips drain and
    zero-need exposure while noclip; `setNoclip(true)` fills health/hunger/water
    to 100 and syncs immediately. So the local HUD cannot die or starve while
    flying. Existing fall tracking is already reset by the noclip physics
    branch.
- **Invisible to bots (perception/combat):**
  * `WorldView.enemies()` skips non-bot players with `noclip === true`, which
    covers `hostiles()` for TacticalRuntime + DefenseRuntime; the full
    `snapshot()` player scan (and thus `nearbyPlayers`, player knowledge and
    scouting observations) skips them too.
  * `TacticalRuntime._sees` forced-threat branch skips noclip humans; `observe`
    ignores damage whose attacker is a noclip human (marks it handled so it
    never becomes a target/contact/alert even if the inspector shoots a bot).
  * `DefenseRuntime.observe` treats a noclip attacker as unseen (handled, no
    threat/threat alert/auto-arm); `tickBot`'s attacker fallback skips noclip.
  * `StrategyRuntime` player-sight loop skips noclip players (covers enemy-team
    humans too). Bots therefore do not perceive, target, shoot, call out or
    raise defense alerts for the inspector; existing targets go stale through
    the normal threat-memory expiry. Other human players still see the
    inspector; bots' respawn, missions and steward behavior are unchanged.

**Verification:**

- New `dbg/noclip_unit.js` -> **ALL PASS 10/10**: baseline bot sees ready human
  (hostiles + nearbyPlayers); `/noclip` sets flag/full vitals/broadcasts
  `player:state` + noclip packet + message; hostiles/snapshot hide the human;
  a real bot gun shot at the exact body is accepted but `hit:false` with no
  damage; authoritative melee returns `invulnerable`; hostile `player:state`
  (health 3, hunger/water 0) is ignored (stays 100/alive); toggling off makes
  the human visible again; state-sync/melee damage works again after off;
  leaving while noclip clears the flag; same-token reconnect gets
  `player.noclip=false`.
- Headless-Edge browser check on an isolated copy server (port 8137; live
  state untouched): `/noclip` typed in chat -> HUD vitals 100, survival frozen
  (simulated seconds stopped); warped to (421,307) within **4 m of bravo 1**
  at the bravo base and stood there 3.5 s -> health/hunger/water remained 100
  and unchanged, all eight bots kept ordinary Steward WORKING jobs (no combat
  tasks/alerts); `damagePlayer(999,'probe')` returned
  `{ok:false, applied:0, reason:'noclip'}` and health stayed 100; typing
  `/noclip` again restored normal hunger drain. Zero page/server errors.
  Screenshot `.qwen/live/shots/noclip-hud.png` shows the full-vitals HUD,
  "Noclip enabled ... invisible to bots and invincible", and bravo bots
  WORKING at 2-7 m.
- Clean full `dbg/*_unit.js` sweep including `noclip_unit.js`: recorded in
  ledger as `lead_sweep13` (see summary `.qwen/lead_sweep13/summary.txt`).
- Live 8022 was restarted with the latest server/client code as PID
  **24648** (own server; state preserved: 8 bots, both towers complete,
  paused until the owner opens http://localhost:8022). Owner should hard
  refresh (Ctrl+F5) to load the client-side noclip changes.

### Bot movement smoothness + server performance (owner report, 2026-12-27 13:39)

Owner: bots walk a little, turn around, walk another way, jitter constantly and
feel unfocused; movement is laggy with only 8 bots, and 50 bots per map must
eventually run without lag. "optimize the game now".

**Measured root causes (instrumented copy of the owner's live state, 8 bots,
headless client; CPU/heap/tick instrumentation in `.qwen/live/*harness.js`):**

1. **Every door open/close rebuilt the whole layered NavWorld and replanned
   every walker.** `navWorldSignature` included door open/lock state, so each
   door swing created a new `NavWorld` + obstacle/cluster caches and bumped
   `world.revision`; `_routeStillValid` rejects any gated route, so all bots
   whose route touched any door replanned from scratch (250-330 ms A* each).
   In a 34 s run there were **14 `nav:world_built` events and 35
   `nav:terrain_replanned` events**; bots reversing mid-route and global
   hitches were this storm (e.g. alpha 4: 13 direction flips >69 deg in
   13.3 s, speeds 1.2-2.75 m/s instead of ~4.8).
2. **Periodic identical obstacle-catalog re-sync**: the owner client re-sends
   ~32,634 raw static collision circles; every resend bumped `navObstacles.
   revision`, rebuilt the ~100-160 ms overlay and made all walkers replan even
   though the catalog was unchanged (hitch at t~30 s on every cycle).
3. **Completed construction sites fully reconciled every 50 ms tick**: 2
   complete towers matched every blueprint part against every owned build
   (plus stock/ledger rebuilds) — ~1.8 s CPU / 72 s even though nothing
   changed.
4. **Urgent persistence saved every ~1 s**: 70 `exportState`+`flush` calls in
   72 s, pretty-printing 1.5+ MB with synchronous fsync; ~3.4 s CPU plus IO
   stalls.
5. **Lazy cold navigation caches** built on the first walker tick after join
   (terrain grid ~0.9 s, four cluster graphs ~0.87 s, overlay ~0.1 s) froze
   the first seconds of play.

**Fixes:**

- **NavWorld geometry vs door state split (`nav-world.js`, `room.js`):**
  `navWorldGeometrySignature` covers only build/deployable membership (rebuild
  only on real geometry add/remove); `navWorldDoorSignature` covers door
  open/lock/authorization. Existing `navWorldSignature` still combines both
  for callers/tests. `NavWorld.syncDoors(room)` updates door objects in place,
  invalidates only the solid index + allowed-node cache, and bumps a new
  cheap `doorRevision`; the world instance, clusters, terrain and overlay
  stay. `_graphCache` already keys local graphs by live passable/open door
  combination, so closed/open variants are built once and reused across
  swings; contexts are reused by their door signature.
  `_replan`/initial walk state track `doorRevision`. In `TerrainWalker.
  tickBot`, a door-only change never replans a route with gates (its own gate
  state machine opens/adopts/closes doors; other bots' swings no longer move
  it); a non-gated route only replans if the closed panel actually blocks
  its remaining legs (`door_changed`). Structural geometry add/remove still
  bumps `world.revision`, rebuilds the NavWorld and behaves exactly as before.
  `getNavWorld` is resolved once per room tick (`_inTick`/`_tickNavWorld`);
  direct calls outside ticks re-check signatures so commands/tests see
  changes immediately.
- **Obstacle resync dedupe (`room.js receiveNavObstaclePart`):** an identical
  ordered circle set is now a no-op (`revision` unchanged, overlay kept,
  `nav:obstacles_unchanged` event, no walker replan); a genuinely changed
  catalog still bumps revision, rebuilds the overlay and replans as tested.
- **Complete-site fast path (`construction.js tick`):** an intact `complete`
  site is verified in O(parts) via `world.builds.get(uid)` + deployable/door
  checks (missing uid, type drift, lost lock/code, lost crew authorization or
  changed authorized list) and skips full reconcile/monitor/smelting; any
  drift falls through to the original full reconcile, so reopen/rebuild
  behavior and immediate B6 detection are unchanged.
- **Persistence (`persistence.js`):** default urgent-save debounce 500 ms ->
  2500 ms (15 s autosave and explicit shutdown/Ctrl+C flush unchanged;
  `debounceMs` overrides still honoured) and compact JSON instead of
  pretty-printed state (same parsed document, ~half the bytes).
- **Warmup:** the CLI warms the immutable terrain grid after listen (best
  effort, `server.js`); `app.js getOrCreateRoom` calls `room.
  warmNavigation()` for restored living bots before the first tick, building
  every bot's layered context + shared non-auto-door variant during join
  instead of stalling gameplay ticks. First-use open-door graph variants and
  first approach candidates can still cost tens of ms (no claim of zero).

**Before/after measurements (same class of state, 8 bots, 72 s instrumented
copy run unless noted):**

| metric | before | after |
|---|---|---|
| `room.tick` total / count / avg | 20.7 s / 977 / 21.2 ms | **6.75 s / 1209 / 5.59 ms** |
| `terrainWalker.tickBot` total | 15.17 s | **1.54 s** |
| `activities.tickBot` total | 16.79 s | **4.00 s** |
| `constructions.tick` total | 1.83 s | **0.105 s** |
| `constructions.reconcile` calls / total | 1958 / 1.80 s | **4 / 8 ms** |
| `persistence.flush` saves / total | 70 / 2.18 s | **26 / 0.715 s** |
| `room.exportState` total | 1.24 s | **0.47 s** |
| `room.getNavWorld` total | 0.30 s | **0.045 s** |
| RSS start -> end | 46 -> 1177 MB | **46 -> 605 MB** |
| max event-loop lag | 19.4 s | **5.9 s** (startup/join warmup) |

Events probe (34 s copy): **`nav:world_built` 14 -> 1**; `nav:terrain_replanned`
**35 -> 7** while the same 7 door opens + 7 closes happened with **zero**
door-caused replans; remaining replans are real plan starts / one genuine
catalog change. Spike probe: the periodic t~30 s catalog hitch and per-door
250-330 ms replans are gone; remaining slow calls are join warmup, first-use
open-door graph variants (~130-270 ms once) and occasional approach-candidate
pairs (~26 ms A* each).

**Movement on the optimized copy (headless client sampling at 5 Hz for 13 s
on our 8022 with a fresh copy of the owner's 13:58 state):** 4 of 8 bots had
**zero direction reversals >69 deg** and moved steadily at 4.45-4.85 m/s
(alpha 2, alpha 4, bravo 1, bravo 3); the other four had 1-3 reversals, each
at a real task completion / explore -> discovered-berry transition (alpha 1
finished delivery then went exploring; alpha 3 explore -> furnace job; bravo
2 rapid furnace-base jobs; bravo 4 finished food then fetched metal). No
collisions or door-induced turnarounds. Server CPU during that probe was ~26% of one core
(6.39 s over 24.4 s including launch/warm), RSS 331 MB — owner's old 8021
process had been ~51% core / 1.25 GB after 8 min. Task names were held for
the whole sample by 4 of 8 bots; the remaining churn is Steward's short
furnace/deposit jobs near a base (job stickiness/batching is a possible
follow-up, not changed here).

**Verification:**

- Updated `dbg/nav_interior_unit.js` I2: opening the door now asserts the
  *same* NavWorld instance, unchanged `revision`, `doorRevision = before+1`,
  same solids and valid open route (previous expectation of `revision+1` was
  exactly the rebuild bug); **21/21 PASS**.
- New `dbg/nav_perf_unit.js`: door open/close updates in place with no
  rebuild and cached closed/open graph variants reused; identical obstacle
  re-sync is a no-op; changed catalog still rebuilds; **ALL PASS 4/4**.
- `dbg/owner_feedback_perf_unit.js` door battery updated for in-place sync:
  same NavWorld/revision + `doorRevision+1`, and the door-signature memo still
  re-queries `findPath` with identical valid picks; **7/7 PASS**.
- `construction_b_unit` 25/25, `persistence_unit` 27/27, `nav_obstacles_unit`
  11/11, `building_tiers_unit` 38/38, `crew_unstick_unit` 6/6 all pass.
- Full clean unit sweep including the new probe recorded in ledger as
  `lead_sweep16` (`.qwen/lead_sweep16/summary.txt`; sweep15 ran before the
  `owner_feedback_perf_unit` stale-expectation update: 82 pass + that single
  test, fixed here).
- Our 8022 was restarted with this optimized build and a **fresh copy of the
  owner's 13:58 world state** as PID 21576 (state `.qwen/live/steward-live-
  state.json`; 8 bots, 234 builds, 25 deployables). The owner's 8021 server
  was NOT touched and is still running PID 6876; stop it (or restart it in
  the worktree) to run this build on 8021, or open http://localhost:8022
  instead — do not run both against different copies and expect continuity.

**Scope / honest limits:** all measurements are 8 bots; the target of **50
bots without lag is not yet validated**. Major hitch classes (per-door world
rebuild/replan storm, periodic identical catalog rebuild/replan, complete-site
reconcile every tick, ~1 s persistence stalls) are removed and per-tick work
is ~4x lighter, but per-bot worker approach planning, first-use door graph
variants, startup warmup and the 50-bot scaling still need a dedicated load
test before promising 50-bot zero-lag.

### Bot direction thrash: gather-order churn + needless replans (owner follow-up, 2026-12-27 14:33)

Owner: while watching the fresh two-team trial, a bot walked toward a tree, then
switched and walked toward base, repeatedly changing direction every half
second or so — "no reason that should happen".

**Root causes found from live high-frequency samples + instrumented copy events:**

1. **Over-sized gather claims were cancelled mid-walk.** Every crew wood trip
   starts with an `equip` step and then walks to its tree(s).
   `_reconcileGatherClaims` re-planned raw need every tick and cancelled a
   gather whenever its expected yield became larger than `remaining + one
   target`, or when need reached 0. Other crew depositing a few planks shrank
   `remaining` constantly, so a bot already walking/chopping got its run
   cancelled (`construction:order_cancelled`), turned back toward base,
   received a new right-sized order, and turned around again. The fresh live
   trial ended with **14 + 15 gather cancellations and 6 + 6 failed orders**.
2. **Every scenery-catalog change replanned every walker.** The client collision
   catalog changes whenever logs/trees are chopped or felled. `TerrainWalker`
   treated every `catalogRevision` bump as a mandatory replan; a target that
   became blocked produced `nav:terrain_failed replan_goal_blocked` →
   `worker:step_failed` → `construction:order_failed` → a new gather order
   (observed on bot-6: walked to chop → failure → restart `Gather 412 wood`
   from `equip`).
3. **Every new wall/roof piece replanned every gated walker.** `_routeStillValid`
   rejected any route with a door gate; when a roof step had a gate, each piece
   a teammate installed bumped `structureRevision` and forced a replan
   (observed 130–455 ms replans). A builder working a roof target circled it
   for ~5 s (bot-4: 48 heading changes >29°/25 s, 4 reversals) as replans kept
   switching its approach/stance.

**Fixes (master `ee7d493`):**

- `server/agents/construction.js _reconcileGatherClaims`: an over-sized trip is
  now right-sized **only while the bot is still at its start** (`task.stepType
  === 'equip'`, before any walking/harvesting). Once the bot is walking to or
  chopping/picking targets it is committed: it finishes and deposits real raw
  stock (surplus stays in the site chest and reduces later trips). Cloth/no-tool
  orders have no equip step and are never over-size-cancelled mid-walk.
  Fully-covered needs (`remain <= 0`) still cancel stale trips, so the earlier
  "assigned sleeper-bag placer forages 8 hemp plants while bag waits" bug
  remains fixed.
- `server/agents/terrain-navigation.js tickBot`: on a scenery-catalog change,
  call `_routeStillValid` first; if the remaining legs, current body and goal
  are still clear, just record the new `catalogRevision` and keep walking. Only
  an actually invalidated route replans (`obstacle_catalog_changed`). Real
  obstacles on the path/bot/goal still replan/escape (nav_obstacles 11/11).
- `_routeStillValid`: gated routes are no longer rejected outright. It verifies
  every gate door still exists/is a real door (removed gate → replan) and
  ignores those gate panels in the body/segment/goal checks because the gate
  state machine owns opening/crossing/closing them. Adding unrelated walls or
  roof pieces no longer replans gated walkers or rebuilds their approach.
  Door open/close still uses in-place `syncDoors` from the previous round.

**Test contract updates (behaviour intentionally changed):**

- `gather_reconcile_unit`: A6 physical-stock-at-cancel now snapshots chest and
  crew inventories **at the instant the cancel event fires** (inside the
  construction tick); later systems in the same game tick can move items after
  reconcile, which produced a false post-tick mismatch for one of 12 cancels.
  B3 bound for the freed bot installing its own bag relaxed 400 → 1100 ticks
  (observed **883**): letting committed wood trips finish can delay the bag
  install by a few short trips, but it is never stranded behind an 8-plant
  forage (the original 5m+ defect). Both updated with comments.
- `construction_b_unit` B3c: completed gather count bound `>=3` → `>=2` (the
  compact run now finishes in 2 gather trips instead of re-issuing right-sized
  trips; `gathers + cancelled >= 6` still holds). No material/conservation
  assertion was weakened.

**Verification:** `gather_reconcile_unit` 10/10, `construction_b_unit` 25/25,
`nav_obstacles_unit` 11/11, `nav_interior_unit` 21/21, `crew_unstick_unit`
6/6, `worker_unit` 31/31, `nav_perf_unit` 4/4, `owner_feedback_perf_unit` 7/7
all pass. Full clean sweep after the fix recorded in ledger as `sweep19`.

**Owner gunpowder yield committed (`ebeffcb`):** the primary working-tree
`shared/game-rules.js` tweak was still uncommitted (gunpowder craft `outCount`
1 → 10) and broke three yield-dependent probes when the full sweep ran in the
primary. It is now committed to master with tests aligned to the real yield:
`bill_gather` G3/I2 expect gunpowder10 in the chest; `bill_dependency` D2
expects one 10-yield batch → gunpowder5 + rifle_bullets3 + sulfur_ore80 +
charcoal1 + wood361, furnace sulfur20/charcoal31; `campaign` P3 minimum
furnace sulfur 100 → 20. Those three now pass 6/6, 3/3, 13/13.
The same yield-10 alignment was applied to `craft_bill` D2 (gunpowder10
deposited), `cross_container` B2 (gunpowder10), `production` C4/ammo raw
demands (4000 sulfur_ore / 200 batches; 20 sulfur_ore), `raid_package` R2/R4
(34-step bill, gunpowder5 + bullets3 + raw surplus, sulfur20/metal10/
charcoal31, two crafts), `showcase_commands` Q4 (gunpowder5 + sulfur_ore80 +
wood361, sulfur20/charcoal31) and `smelt_bill` B3 (gunpowder10).
`owner_feedback_bots` D4 now asserts the anti-oscillation contract: a catalog
bump during an already-open gated crossing does NOT replan a still-valid route,
while the gate still closes the door, releases its lease and arrives inside.
All aligned probes pass standalone (craft_bill 10/10, cross_container 4/4,
owner_feedback_bots 24/24, production 11/11, raid_package 5/5,
showcase_commands 11/11, smelt_bill 10/10).

**Live:** master `ee7d493` is running on 8021 as PID **15264** with the current
world state preserved (8 bots, both towers already complete: 230 builds, 24
deployables). The live trial reached completion before this fix deployed, so
the reported walk was under the old code; the fix applies from the next gather/
build/replan decisions onward. The owner's existing page reconnects
automatically (hard-refresh Ctrl+F5 if not). A new fresh trial would be needed
to watch the full gather/build phase under the fixed code.

### Verification (this round)

- **Independent 6-bot tower benchmark** (`node dbg/crew_revamp_bench.js`,
  fixed seed, far-ish resources, `/team_create 6 4` + `/teambuild 4 tower`,
  100 ms fake ticks):
  - baseline `5f5ed0a`: stuck at **16/115 parts, 1/14 slots, 0 walls/doors/
    locks/furnaces** after 10 sim min (16 foundations + chest only); two bots
    never found stone; 6 low-need pre-empts.
  - revamp auto (180 m window), round-1 commit `05879e5`: **COMPLETE 115/115
    parts, 14/14 slots at 541.3 s sim (33.8 s wall)**; earlier snapshots of the
    same code family completed at 592.5 s / 43.5 s and 623.0 s / 57.2 s.
  - after the live-trial round-2 fixes (shorter wood/cloth batches, stale-gather
    reconciliation, target cooldown, lock-demand fix, armament idle exemption):
    **COMPLETE 115/115 parts, 14/14 slots at 553.8 s sim (9.23 min) / 41.1 s
    wall** (wall measured while a live browser trial was running; the earlier
    same-code run measured 35.9 s wall). All parts 511.5 s; 217 orders started /
    207 done / 10 transient retries; **0 low-need pre-empts, 0 low-need ticks
    below 20, 0 deaths, 100 health, truly idle 0.8 %**, 21 auto berry meals /
    27 berries eaten. The new batching costs ~2 % sim time on the bench while
    removing the live 2m20s plateau, 5m22s stale cloth trip and per-bot
    6-tree/8-hemp disappearances.
    First foundation 39.0 s; all parts 503.4 s; three physical doors
    143.2/151.4/156.8 s (unlocked); all three furnaces on the **same**
    foundation tile by 128.2 s; code locks 507.5–531.8 s; all doors authorized
    541.2 s. **0 low-need pre-empts, 0 low-need bot-ticks, hunger/water
    minima 41.2+, 0 deaths, 100 health, truly idle 0.9 %**; 16 automatic berry
    meals / 20 berries eaten at idle boundaries (hungry idle bots now forage
    known bushes within ~46–52 m of the site). Orders 218 started / 208 done /
    10 transient retries; 0 open claims.
  - old 56/64 m window control: also completes but **994.5 s sim** (first
    foundation 155.5 s, first door 248.4 s) — the wider window saves ~37 % sim
    time and lands the first foundation 4× sooner.
  - JSON/logs: `.qwen/bench_runs/lead-final.json` and `revamp-auto.json`
    (worktree), `.qwen/revamp_final.log`, `.qwen/bench_runs/revamp-oldscene.json`; harness
    `dbg/crew_revamp_bench.js` (not part of the `*_unit.js` sweep).
- New/updated probes: `owner_feedback_perf_unit.js` (approach probe, 9/9 with
  `--reference`), `owner_feedback_basegen_unit.js` 11/11,
  `base_blueprints_unit.js` 50/50, `stepped_foundations_unit.js` 59/59,
  `owner_feedback_bots_unit.js` 24/24, `owner_feedback_survival_unit.js` 32/32,
  `idle_home_unit.js` 9/9, `slice_c_unit.js` 21/21, `work_crews_unit.js`
  11/11, `bootstrap_parallel_unit.js` (BP1c/BP3c allow ≤2 transient route
  retries while still requiring the complete site and zero leftover claims),
  `bot_build_parity_unit.js` 46/46, `nav_interior_unit.js` 21/21,
  `terrain_navigation_unit.js` 11/11, `worker_unit.js` 31/31,
  `stepped_construction_e2e_unit.js` 5/5, `construction_b_unit.js` 25/25,
  `campaign_unit.js` 13/13, `packed_furniture_placement_unit.js` 7/7,
  `armament_idle_unit.js` **8/8**, `gather_reconcile_unit.js` **10/10**.
- **Final full sequential `dbg/*_unit.js` sweep after all round-2 edits: 80/80
  probes exit 0, zero FAIL lines** (`.qwen/lead_sweep5/summary.txt` in the
  worktree; includes the two new probes). Re-run after the spawn-cabin removal:
  **80/80 probes exit 0, zero FAIL lines** (`.qwen/lead_sweep6/summary.txt`).
- Real **browser/Edge required suite was not run**: port 8021 and the owner's
  live server/state occupied the single shared slot throughout; no server we
  started was left running. The packed-furniture layouts were verified by
  blueprint validation + `packed_furniture_placement_unit.js` 7/7 + bench
  host-tile checks, not by a fresh screenshot.

### Known limits / follow-ups

- A complete 6-bot 115-piece tower still takes ~9.2 sim minutes on the far
  bench fixture (553.8 s after round-2 fixes); the 3-door/300-ore seed's
  5-minute real smelt plus 115 build
  actions set a floor. First foundation/door/furnace are now 0.7/2.4/2.1
  minutes; the remaining wall time is mostly late local-graph rebuilds per
  structure/door revision.
- Idle food search now reaches nearby bushes, but bots still only eat
  **carried** berries at an idle boundary; there is no automatic
  chest-withdraw-and-eat order for a crew that never foraged. Bots no longer
  lose health at zero needs, so this is cosmetic/roleplay, not a stall.
- Post-completion strategy-auto: idle armament workers now take low-priority
  auto food/haul/gather instead of standing marked DONE (the 4-minute yard
  idle from trial 1 is gone), but a worker on a real `Wait for sulfur` furnace
  wait still stands at the furnace until that smelt step finishes, and auto
  idle does not mine the metal/HQ/sulfur that blocked armament bills need.
  At the end of both trial 2 and trial 3's post-completion windows all 8 bots
  had a running task: 2 on real `Wait for sulfur` furnace waits, 1 on an
  armament return, 5 moving on auto forage/search; none DONE or standing at
  the yard idle.
- Tool Cupboard authorization is one real walk per crew member once installed;
  optional storage slots and unfinished half-wall LOD/collision work are
  unchanged.
- `nav_interior_unit` I13 regression was traced to explicit `/basegen
  townhouse` being downgraded to a stepped single-storey lodge; fixed by the
  explicit-style ordering above (not by weakening the test).
