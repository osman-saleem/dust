# Dust — AI Agents, Living World, and Implementation Handoff

**Status (updated 2026-12-21, based on master e6daecf):** the current-state handoff is
[`BOT_WORK_HANDOFF.md`](BOT_WORK_HANDOFF.md) — read that first for exact
implemented scope, remaining Phase 5 polish limits, remaining Phase 6 caveats,
verification workflow, in-game showcase commands and the untouched Phase 7–8
roadmap. In short: Phases 1–6 are implemented (Phase 5/6 completion goal
complete), Phases 7–8 are still design only. The original 2026-12-19 design
handoff below is retained for design intent and the §6 roadmap done-when
criteria; some of its "status" text below is historical.
The original design and roadmap are kept below. **Phases 1–4 are now
implemented as the incremental slices described in the root README.** Phase 1 supplies `server/agents/runtime.js` plus Room bot APIs,
normal player replication, authoritative gun/bow targeting and attacks,
persistent bot facts, roster tags, and unit/browser probes. Phase 2 supplies
`shared/game-rules.js` and `server/agents/actions.js`: timed equip/gather/
craft, physical chest/ground transfers, supported foundation/wall/deployable
placement, code-lock authorization/doors and furnace load/operate/unload,
verified by deterministic and real-browser probes. Phase 3 supplies the exact
shared island height field plus `server/agents/navigation.js`: small-arena
polygon bake, slope-filtered directed slide links, gated doorway portals,
local dynamic wall link updates, polygon A*/funnel, clearance/steering and
Room-clock path following, verified on synthetic arena/hut/hill and on real
spawn terrain around real tree colliders. It is the handoff's small
arena/prefab slice, not full-island or dynamic multi-storey building overlay.
Phase 4 supplies `server/agents/world-view.js` and `server/agents/worker.js`:
detached timestamped nearby-entity queries, live physical contents/station/
door facts, terrain/wall/door visibility and expiring per-actor last-seen
memory, plus an interruptible explicit script runner that drives real Phase
2 actions/Phase 3 movement. A deterministic and real-browser worker completes
equip→pickaxe gather→return→real chest deposit, stops promptly on a vanished
node, and handles closed/authorized/enemy doors through linked gates. It is
the one-worker scripted slice: the procedural server-wide resource catalog is
caller-registered and jobs/priorities/BaseManager are not included. See the
root README Phase 1–4 sections for actual APIs and limits. Phases 5–8
(jobs/BaseManager, tactical squads, missions, hardening/tuning) are still
design only.
Post-roadmap sandbox conveniences now expose `/spawnbot [name]`, `/work [name]`
and `/help` in player chat (`server/commands.js`). `/spawnbot` validates the
sender's look-ray ground target and spawns an ordinary standing bot there.
`/work`, used beside a real ore boulder, registers actual nearby client-seen
scenery, builds a small local work camp + yard chest fixture and starts a real
five-hit Phase4 gather/return/deposit loop. Every WorkerRunner publishes
transient `worker:task` progress to a live BOT WORK HUD beneath the roster.
This is still an explicit sandbox worker script, not a general planner/job
board or a survival no-cost construction path.
Phase 5 work has begun with a **partial foundational slice**: `jobs.js`
implements priority/dependencies/leases and expiring exclusive reservations;
`base-manager.js` runs two-worker live-stock physical supply contracts
(gather real reserved nodes → return → deposit in one real chest, replenish
after stock is removed). It is not yet the recipe-expanding BaseManager or
full raid-package production; see root README Phase5 section for exact limits.
Phase 6 has a small-arena first slice too: opt-in `server/agents/tactics.js`
with squad call-outs, reaction-delayed/aim-error rifle or Uzi firing through
the real gun API, wall cover/retreat and incoming-damage interrupts that pause
and later resume real worker jobs. Bot C4 planting, suppression/flanking,
formations, breach orders and a tactical HUD are not implemented.
The next prerequisite increment is pure only: `production.js` expands desired
stock through real craft/furnace recipes into ordered operations/raw/fuel
needs. It is not yet connected to BaseManager job execution.
The “Dust today” and “First moves” notes below describe the state when this
handoff was originally written; re-check the current code before acting on them.

**Read these first in the new chat:** `instructions.txt`, `README.md`,
`server/README.md`, `client/README.md`, then this file.

> The recipes and quantities used in the walkthrough below are **placeholder
> examples for explaining the flow**, not live Dust balance data. Always check
> the current code and README before treating a number as real.

---

## 1. The game and the decisions behind this work

Dust is the browser survival/building prototype being used as a testbed for a
larger eventual Godot game. The larger vision is a co-op PvE open-world survival
sandbox set after a global nuclear/AI catastrophe: a remote off-grid survivor
uses a local AI machine to relearn farming, power, crafting, medicine, and
eventually automation while living through radiation fronts, ash winters,
scavenging, and threats from other groups and old-world machines.

Long-term design decisions reached in the conversation:

- **Do not launch as Rust-scale PvP.** Large public PvP servers would require
  anti-cheat, moderation, live operations, and networking work that a solo
  developer cannot afford alongside this AI vision. The first game is a small
  co-op PvE sandbox, ideally player-hosted/community-hosted for 2–8 players.
  PvP could only be a separate later mode, not a launch dependency.
- **A single persistent world is preferred over wipes.** A group's run can end
  (base destroyed, survivors scattered) inside the same continuing world; old
  bases become ruins and history accumulates. Earlier discussion of seasonal
  wipes was superseded by the owner's preference for no wipes.
- **The AI warbands are the replacement for Rust's player ecosystem.** The
  design goal is to preserve the "there is always a bigger fish" feeling and
  avoid endgame boredom: AI factions should have real bases, economies,
  relationships, memories, and ambitions; they should fight each other as well
  as the player; success should make a group a visible target; power should
  carry upkeep and overextension. The player should be able to scout and raid
  AI bases, not only defend waves.
- **Physicality matters.** There must be no abstract "base stockpile" that
  items live in. Items exist in actual chest slots, furnace inputs/outputs,
  workers' inventories, or on the ground. Any index over containers is a
  read-only derived catalog used by the planner; the physical containers remain
  the source of truth. A player raiding an AI base should find real items in
  the boxes and furnaces.
- **Start small in Dust, then grow.** The desired workflow is to get the
  browser prototype to a playable survival/raiding state, then add two AI
  squads, watch them, debug them, and tune them over time. The roadmap below is
  deliberately incremental.

The earlier "tower defense with quiet preparation" framing is compatible with
this: preparation/gathering/building fills quiet time, while raids and weather
test the preparation. It is not a wave-defense-only game.

---

## 2. Architecture: the layers

The central rule: **workers are dumb, the job list is mechanical, and only a
few authored rules at the top know the goal.**

```text
Campaign / faction brain
    -> BaseManager (plans, recipes, desired stock, bills, blueprints)
        -> job board with dependencies, priorities, reservations
            -> workers claim jobs and run action primitives
                -> serverside validated game rules and physical world state

Squad mission controller (once a raid is ready)
    -> shared squad blackboard + squad orders
        -> each fighter's finite tactical action menu / interrupt stack
```

### 2.1 Campaign and factions

A campaign objective lives outside the worker job list. For the first
experiment both sides can have the authored campaign `Raid enemy base`.
Later this can be selected by utility scoring from faction needs, relations,
and opportunities.

The campaign does not hand workers abstract orders like "raid the enemy." It
states a desired end state or a required package (for example: know the target
location, have a strike package, have a breach method, have a living squad)
and the lower layers work out prerequisites.

A unit of "always bigger fish" dynamics, if pursued later:

- Factions own real bases and squads, have limited information, and pursue
  their own goals.
- Factions compete with each other, not only with the player. Weaker groups get
  squeezed; overextended winners leave openings.
- Memory matters: named leaders/squads remember who raided them, what defenses
  they saw, and which fights they lost. Grudges and adaptation should be
  grounded in events and limited intel.
- Faction choices can be utility-scored (expected gain × confidence × greed −
  expected loss × caution − retaliation risk − opportunity cost), with
  different weights/doctrines per faction.

This strategic-layer design was discussed as the long-term direction. It is not
required for the first two-squad prototype beyond the authored `Raid` campaign.

### 2.2 BaseManager / quartermaster

This is a deterministic rule engine, not an agent with a personality. It may be
called the BaseManager or quartermaster in code.

Inputs:

- **BasePlan / blueprint:** authored requirements such as "furnace at anchor F;
  chests at C1 and C2" and the order/priority of base development.
- **Bills / desired stock:** for example "keep 1 rifle and 40 rounds available,"
  "smelt ore," or "craft gunpowder below threshold."
- **Campaign request:** for example the raid package `2 rifles, 24 rounds,
  2 breach charges`.
- **Recipes, stations, tools:** from shared game data.
- **Physical world queries:** counts only from real containers, furnace
  buffers, worker packs, and ground piles.

It expands the gap between desired and actual state backward through recipes.
The mental model is:

```text
ensure(item, qty):
    if actual accessible stock already covers qty: done
    if a known recipe makes item:
        expand all missing ingredients (and station/tool requirements) recursively
        queue the craft once inputs can be reserved
    else if a known source yields item:
        queue gathering / collection
    else:
        queue discovery/scouting or fail
```

This expands into a DAG of jobs. Only currently actionable jobs are offered to
workers as READY; dependents stay BLOCKED until real materials are in place.
As deposits/events change the world, jobs unblock. It should not flood the
board with every downstream job immediately.

**Who decides a chest is needed?** The designer does, through the starter
BasePlan or a storage rule such as "if loose stacks exceed N, ensure a chest."
The raid dependency graph by itself normally does not require a chest, so if
nobody authors storage, no chest job appears. That is acceptable and explicit.

### 2.3 Job board, reservations, and workers

A job is a concrete record, not a vague intention. Example fields:

```text
{ id, type, item/recipe, qty, target, priority,
  status: BLOCKED | READY | CLAIMED | IN_PROGRESS | DONE | FAILED,
  dependsOn: [...], claimedBy, reservations: [...], attempts }
```

Core rules:

- Workers claim only READY jobs they are eligible for; they do not understand
  the campaign or the full production chain.
- A worker's loop: `idle -> claim job -> reserve -> path to source -> take ->
  carry -> deliver/operate -> complete`. One job at a time to start.
- **Reservation** marks a specific physical stack or slot for a job. The item
  stays where it is until a worker moves it. Reservations have an expiry or are
  released on worker death/failure/cancellation.
- Destination selection is a rule (nearest container with room, optional
  filters), not an agent's judgment call.
- If the world changes, jobs invalidate and the manager recalculates. If a
  human steals reserved sulfur, the worker finds a shortage and the job
  fails/replans.
- A blocked station, full container, missing tool, or unreachable target must
  produce a clean failure state, not a stuck worker.

Job types for the first implementation:

`GATHER` (node → worker), `HAUL` (source container/site → destination),
`CRAFT` (consume ingredients per recipe), `PLACE` / `BUILD` (at an anchor),
`OPERATE_FURNACE` / `LOAD` / `UNLOAD`, `EQUIP`. Later: `SCOUT`, `ATTACK`,
`BREACH`, `LOOT`, `DEFEND`, which belong more to squad mission control.

### 2.4 Physical storage and the derived catalog

There is no shared stockpile object that owns items.

Example actual state:

```text
Chest #12: wood 80, sulfur_ore 120
Furnace #3: input sulfur_ore 20; fuel charcoal 8; output sulfur 4; burning
Worker W1: carrying wood 30
```

The BaseManager may maintain an in-memory index (item → stacks/locations) for
speed, but it must be derivable from the containers and invalidated/updated
whenever the real slots change. Players reading chest UIs see the true
contents. A worker's personal inventory is real and droppable on death.
Handing items from one worker to another requires a real drop/pickup or a
transfer action.

### 2.5 Squad, combat, and interrupts

Once the BaseManager says the strike package is physically present, the
campaign enters ASSAULT and the squad mission controller takes over.

A squad has a **blackboard**, which is simply a shared key/value record with
timestamps. It is not a mind or a chat protocol. Example:

```text
alert: combat
lastSeenEnemy: { position, seenAtTick, count }
b1: { state: underFire, health: 45 }
b2: { state: overwatch }
plan: { step: BreachWall, target: wall_R1, status: paused }
```

Fighters write what they perceive/need; other behaviors read it. Entries go
stale with time. "Call out" means writing an entry such as an enemy position.

Each fighter has a finite menu of authored tactical actions: `ShootAt`,
`MoveToCover`, `Reload`, `Hold`, `Retreat`, `CallOut`, `HelpTeammate`,
`UseGrenade`, `PlantCharge`, `FleeBlastRadius`, etc. A small utility
function/state machine picks among them using conditions such as health,
incoming fire, ammo, range, cover availability, and orders. This is classic
hand-authored game AI; no neural model is needed.

**Interrupt example (planting a charge):**

1. B1's mission step is `PlantCharge(wall R1)`: equip → hold to place → arm →
   get clear.
2. Taking damage/suppression triggers a higher-priority combat reaction.
   Before the fuse is armed, planting is cancelled, the charge is kept, and B1
   takes cover/returns fire/calls out as scored.
3. B1's state is written to the blackboard; B2 reacts (suppress, flank, smoke,
   etc. depending on what is implemented).
4. When the threat is resolved, the mission step is resumed from the stack only
   if preconditions still hold (alive, has charge, wall still exists, mission
   not aborted).
5. Once the fuse is armed, `FleeBlastRadius` has higher priority than fighting.
   A charge armed before death still explodes; a charge not armed is just lost
   loot.
6. If the breacher dies, the squad controller reassigns the breach or aborts.

**Cover** is an authored geometric query, not an emergent concept: examine
nearby nav positions, check a blocking obstacle against the threat direction,
check reachability/time, crouch/head clearance, a firing position, blast
safety, occupancy, and score. First version can use pre-marked cover nodes or
a few raycasts; no general intelligence required.

**GOAP / HTN / classifiers / LLMs (conclusions from the conversation):**

- GOAP (Goal-Oriented Action Planning): actions with preconditions, effects,
  costs; a planner chains them toward a goal. Flexible but requires careful
  action modelling; overkill for worker tasks.
- HTN (Hierarchical Task Network): designer-authored recipes of tasks →
  subtasks, chosen by conditions. Controllable and a good fit for squad
  missions. First choice if a planner is needed at all.
- Start with simple state machines, utility scoring, and a static mission
  sequence. Don't start with GOAP.
- A small classifier could later choose among labeled tactical actions from
  numeric features, but it only replaces the scoring function. It needs
  training data/labels, is harder to debug, and doesn't solve cover, nav,
  blackboards, or animation. Runtime cost isn't the bottleneck. Not for v1.
- LLMs are not the runtime brain for agents. If ever added, use them only for
  language flavor (radio chatter, demands, dossiers) generated from simulation
  facts, not for combat/economy decisions.

---

## 3. Worked example: from two empty shelters to a raid

This is the causal order of the job system. The numbers below are intentionally
small placeholders (Dust's furnace on master is actually 200 stone + 100 wood,
for example, and the current recipe list has no explosive or charcoal recipe).

Placeholder recipes used only for the example:

```text
Furnace: 30 stone + 10 wood
Chest: 8 wood
Charcoal: furnace + 40 wood -> 20 charcoal
Metal: furnace + 48 ore -> 24 metal
Sulfur: furnace + 20 ore -> 20 sulfur
Gunpowder: 2 sulfur + 2 charcoal -> 1
BreachCharge: 2 gunpowder + 1 metal -> 1
Rifle: 8 metal + 2 wood -> 1
Ammo: 1 gunpowder + 1 metal -> 4 rounds
Raid requirement: 2 rifles, 24 rounds, 2 breach charges
```

Setup: Blue and Red each start in a 2×2 shelter with one axe and one pickaxe
per worker and no other items. Known resource nodes exist. Blue has workers
B1/B2.

### T+0 — first jobs come from the BasePlan, not the raid

Campaign state: `Raid Red base` (intent only). BasePlan: furnace at F, chests at
C1/C2. No furnace exists yet, so the manager expands the furnace recipe:

```text
#1 GATHER wood ×10 for furnace construction site
#2 GATHER stone ×30 for furnace construction site
#3 BUILD furnace at F   [blocked by #1 and #2]
```

B1 claims #1, B2 claims #2. Materials go physically into the construction
site’s slots. No chest or raid job exists yet.

### Furnace built → chest jobs appear

When both requirements are physically delivered, #3 becomes READY and a worker
builds it. The BasePlan next requires two chests; available real wood is short,
so the manager posts:

```text
#4 GATHER wood ×16
#5 CRAFT chest ×1     [needs 8 wood]
#6 PLACE chest at C1  [needs #5]
#7 CRAFT chest ×1
#8 PLACE chest at C2
#9 HAUL leftover materials -> first chest with room
```

Workers gather the wood, craft actual chests, carry and place them. Leftovers
are hauled from packs/ground piles into the real chests. The manager's index
now reflects actual chest contents.

### Strike package expansion

The manager checks real stock and expands the raid package backward:

- 2 rifles → 16 metal + 4 wood
- 24 rounds → 6 gunpowder + 6 metal
- 2 charges → 4 gunpowder + 2 metal
- total 10 gunpowder → 20 sulfur + 20 charcoal → 40 more wood
- total 24 metal → 48 ore; total 20 sulfur → 20 sulfur ore
- raw needs: 44 wood, 48 metal ore, 20 sulfur ore (ignoring furnace fuel)

The READY front of the job list is only what can be done now:

```text
READY
GATHER sulfur ore ×20   (B1, pickaxe)
GATHER metal ore ×48    (B2, pickaxe)
GATHER wood ×44         (queued)
```

Blocked production jobs exist as dependencies (or are generated once materials
arrive):

```text
BURN charcoal ×20       <- 40 wood at furnace
SMELT sulfur ×20        <- 20 sulfur ore at furnace
SMELT metal ×24         <- 48 metal ore at furnace
CRAFT gunpowder ×10     <- 20 sulfur + 20 charcoal
CRAFT rifle ×2          <- 16 metal + 4 wood
CRAFT ammo ×24          <- 6 gunpowder + 6 metal
CRAFT breach charge ×2  <- 4 gunpowder + 2 metal
```

As ore/wood arrive, haul/load/run/unload furnace jobs appear; each output is
placed in a real container. Once intermediates exist, craft jobs become READY.
Workers withdraw reserved ingredients, craft, and deposit actual results.
Failure, death, or theft invalidates reservations/jobs and the manager adjusts.

### Raid package complete → mission layer

Actual chests now contain 2 rifles, 24 rounds, 2 charges. The campaign moves to
ASSAULT. The BaseManager's role recedes; the squad mission controller issues:

```text
EQUIP rifle (B1, B2)
WITHDRAW 12 rounds each
WITHDRAW breach charges (assigned to breacher)
ASSEMBLE at staging point
MOVE to Red base
BREACH wall/door with charge
ENGAGE defenders
LOOT target containers
RETURN and deposit into Blue chests
```

Red runs the same kind of timeline in parallel. If Blue arrives first, Red may
still be building its first chests; Red's manager then generates defensive jobs.
If a defender shoots the breacher before the charge is armed, the interrupt
described in §2.5 happens. Loot and deaths are physical; there is no reset when
a side loses.

If the target location is not known, a scouting step occurs earlier. That
scouting behavior is not designed yet beyond "get info / return."

---

## 4. Navigation design (decisions from the conversation)

The owner prefers **navigation mesh over a visible uniform grid** for more
organic movement. The agreed shape:

- A navmesh is a graph of walkable polygons. Edges are **directed** and can
  carry a cost and a required action.
- Slopes are filtered by actual agent capability. Gentle route up = normal
  links; too-steep face = no uphill link; a slide/drop from the top can be a
  one-way link only if the movement controller really supports it. One-way
  doors, locked doors, breach-required links, and jump links are the same idea.
- Do **not** assume natural reachability from "surface exists." Connectivity
  and clearance define reachability.
- Terrain navmesh can be baked/generate once and remains static.
- Building pieces contribute their own small navigation surfaces and portals:
  floors/foundations, stairs/ramps, door portals. A gap is not special because
  it is a doorway: a destroyed wall is just a gap where the boundary clearance
  check suddenly passes. Test width, standing surface on both sides, height
  clearance, step-up height, and—if enabled—jump/drop requirements. Doors gate
  the portal by state/permission; ordinary holes simply create a link.
- Avoid mutating/deleting the terrain navmesh. Use an **overlay/mask**: a
  foundation masks the terrain underneath while it exists; when the foundation
  disappears, the terrain region is usable again.
- Door open/closed/permission changes should only update edge rules, not
  rebuild geometry. Piece placement/removal updates local polygons/links.
- Multi-level spaces, headroom, overlapping floors, partial holes, rubble, and
  arbitrary player-built rooms are the difficult edge cases. Start with:
  single-storey huts, whole-piece destruction, a few tested prefabs, and a
  simple doorway/hole check. Add a fully dynamic tile/region rebuild later.
- Using small internal nav tiles or polygon chunks is fine; it does not mean
  bots walk in a grid. Use polygon pathfinding + funnel/string-pulling and local
  steering/collision to get smooth routes.

Suggested first nav test map: one hill with gentle route up, steep face, and a
one-way slide/drop; rocks/trees; a prebuilt hut with one room and one door in
three states (open, locked-friendly, locked-enemy); then blow out a wall and
confirm a portal is discovered. Later add stairs/multiple layers and dynamic
walls.

---

## 5. Dust today (as observed during the conversation) and the gaps

At the time of writing, `master` was `aa471e2`; the working checkout was on
`feature/operator-item-viewmodels` with rigged-operator work. Re-check git state
in the new chat.

What Dust already has and can be reused:

- Three.js browser client and a dependency-free Node HTTP/WebSocket server.
- Shared rooms with 20 Hz replication; server-owned world state: players,
  trees/logs/resources, builds, deployables, furnace state, drops, arrows,
  backpacks, chat, persistent profiles.
- Health/death/respawn, lootable backpacks, building pieces and stability,
  doors/code locks, furnaces, chests, timed crafting queue, guns with
  server-side hit registration, and persistent world state (`.dust/state.json`).
- Server tick in `Room.tick()`, room snapshot/restore, `handleOp` message switch.

Gaps relevant to starting AI work:

- **No bot/agent entity at all.** Players join via WebSockets; `Room` stores
  human clients and player profiles.
- **No server-side nav/collision model for agents.** Terrain and collision are
  client-side/deterministic; the server currently trusts each human client’s
  own movement state (`player:state`). You must build a walkable model before
  pathfinding.
- **Not all gameplay rules are server-owned or callable by a bot.** The
  crafting recipe catalog and timed queue live in client stage
  `client/stages/08a-crafting.js`; resource yield math for pickaxes is calculated
  client-side, while the server updates node hits and broadcasts. The bot cannot
  use DOM/cursor in a browser. Extract/share recipe data and create server-side
  action functions that both bots and, ideally, validated human messages use.
- **Missing recipes/content mentioned in the plan:** no explosive/breach-charge
  recipe and no charcoal recipe on master at the time; some raw materials may
  be gathered directly rather than smelted. The owner plans to add the missing
  items/recipes and finish the survival/raiding loop (hunger, etc.) before the
  AI experiment. The README at the time listed hunger/water as fixed at 100.
- **Bots will need bot-owned inventory/loadout** and server-side operations for
  gathering, crafting, opening doors, using furnaces/chests, firing, and dying.

Do not treat the above as a code audit; verify current files before editing.

---

## 6. Roadmap

Build in this order. Each phase ends with something runnable.

### Phase 1 — Bot actors on the server

- Add `room.spawnBot({name, teamId, position, loadout})` / `removeBot`.
- Reuse `world.players` and existing `player:join` / `player:state`
  replication so normal clients render bots with the existing avatar path.
- Add `isBot`, `teamId`, stable bot id; start with a scripted controller that
  can stand and walk between fixed points.
- Make bots valid targets/attackers under the server gun/arrow damage rules.
- Add debug logging/overlay; plan how bots appear in snapshots, roster, and
  persistence.

**Done when:** two humans join, see the bot at the right position, watch it
move smoothly, and can shoot it; a late joiner and the second client see the
same state. Not a faked WebSocket client.

### Phase 2 — Server-side action primitives and shared rules

- Extract recipe/cost/item rules needed by bots into data the Node server can
  read; avoid maintaining a second diverging copy from the client UI.
- Add an authoritative action layer for: gather/hit resource, pick up/deposit/
  withdraw, craft, place/build, open/close/lock a door, load/operate/unload
  furnace, equip, fire, use a charge.
- Every action is a small state machine with preconditions, range/facing/
  line-of-sight, wind-up/impact timing, cooldown, effects, cancellation.
- Bots call these semantic actions; they do not emit mouse/keyboard events and
  do not call `setHealth`/`addItem` directly. The swing animation and impact
  effects are outputs of the same action at the same timestamps clients see for
  a human.
- A scripted harness drives one bot through a sequence without any planner.

**Done when:** a scripted bot chops wood/mines stone, deposits into a chest,
withdraws material, crafts an item, places a chest, builds a furnace, opens an
authorized door, and fires a gun—with real physical effects visible to human
clients.

### Phase 3 — Navigation (server-side geometry)

- Build a walkability model from the deterministic terrain/building data.
  Start with a small flat test arena and one-storey prefab hut; not the whole
  island.
- Polygon navmesh preferred; directed links with cost/action requirements
  (slope, step-up, locked door, breach, drop/slide later).
- Doors and openings: clearance test at boundaries, portals between interior
  surfaces and terrain; walls block; doors gate links.
- Terrain static; building surfaces overlay/mask terrain. Plan local updates
  for changed pieces; full arbitrary dynamic interiors can wait.
- A* over polygon graph + funnel/string-pull + local steering and collision.
- Recompute/cancel paths when walls, doors, targets, or occupancy change.

**Done when:** a bot walks an outdoor route around rocks/trees, refuses an
unwalkable steep slope, enters a hut through an open/authorized door, fails at
an enemy-locked door, and can route after a wall is removed or added.

### Phase 4 — World view, perception, action runner

- Read-only `world-view` queries: nearby resource nodes, containers and actual
  contents, stations, doors, players/enemies with visibility-limited
  information, timestamps.
- A worker action runner that can be interrupted and returns clear success/
  failure reasons.

**Done when:** one bot completes a scripted gather → return → deposit loop
reliably and does not hang if a door starts closed or a node disappears.

### Phase 5 — Job board, BaseManager, physical storage

- Job records, statuses, dependencies, priorities, reservations with expiry.
- BaseManager from authored BasePlan/desired stock/bills/recipes.
- Two-worker loop; real chests/furnace/ground/pack locations; destination
  selection by rule; blocked/complete invalidation.
- Build up in this order: gather → build furnace → craft/place chests → haul/
  store → run one furnace batch → one full intermediate chain (e.g. sulfur ore
  → sulfur → gunpowder) → full raid package.

**Done when:** with a fixed blueprint and starter tools, two bots go from raw
nodes to a finished strike package, every item physically locatable, with no
duplication or deadlock. If a human steals reserved material mid-job, the
system recovers.

### Phase 6 — Tactical combat layer

- Fighter action menu, cover query, line-of-sight/threat perception, firing
  with human-like reaction delay/aim error, damage interrupts, reload, take
  cover, retreat, call-out via blackboard.
- Priority stack: high-priority combat interrupts suspend a mission action;
  when the stack empties, resume only if preconditions still hold.
- Squad blackboard and minimal orders (attack/hold/retreat/breach). Basic squad
  coordination; no need for GOAP/HTN in v1.
- Can be prototyped in a small arena in parallel with Phase 5, then integrated.

**Done when:** B1 starts planting a charge, gets shot, breaks off to cover,
returns fire or retreats, and resumes or aborts plausibly; B2 reacts to the
blackboard entry; a human can have a real fight against a small squad.

### Phase 7 — Mission controller and the first real raid

- Campaign state `Raid Red base` with strike-package requirement.
- BaseManager readiness check against actual stock.
- Mission phases: equip from real chests → staging → travel → breach → assault →
  loot → withdraw/return; scouting if target location is unknown.
- Defending squad interrupts jobs and receives defense orders.
- Failure paths: deaths drop physical items, invalidate jobs/reservations;
  manager rebuilds or campaign aborts.
- Run both factions autonomously in one test room with mirrored starting
  conditions; observer/spectator hook.

**Done when:** two bases starting from tools only independently gather, build,
craft a raid package, and one launches a real raid with no human writing jobs.

### Phase 8 — Hardening and tuning lab

- Persist durable bot/faction/base/campaign facts; rebuild derived job board,
  reservations, nav, and paths on restore. Bump state schema/migrations.
- Performance: AI tick decoupled/time-sliced, staggered pathfinding,
  AI LOD for distant squads; avoid per-frame A* for every bot.
- Deterministic seeded simulation, fast-forward, event logs, metrics
  (time-to-first-raid, jobs completed/failed, deadlocks, causes of death,
  resource totals), automated headless soak tests and replay.
- Spectator/debug UI for tuning.

Then, only after the full loop works: more faction behavior, scouting
uncertainty, diplomacy/tribute, more squad tactics, richer base plans, and
larger-world scaling. Long-term, offscreen faction economy can be abstracted
for performance, while observable containers still contain real items.

---

## 7. Suggested code layout for Dust

Keep AI out of the large `server/room.js` as much as possible; follow the
existing server module conventions (CommonJS, no circular dependencies, pure
helpers exported for tests where practical).

```text
server/
  agents/
    runtime.js          # attached to Room.tick; owns bot controllers
    world-view.js       # read-only queries over real room.world/state
    navigation.js       # nav surfaces/links, updates, A*, path following
    actions.js          # primitive action executors + interruption
    jobs.js             # job records, reservations, lifecycle/event log
    base-manager.js     # BasePlan, bills, recipes -> jobs
    combat.js           # cover queries, tactical scoring, interrupts
    squad.js            # blackboard, orders, member state
    missions.js         # raid/campaign state machines
    plans/
      starter-base.js
      raid-package.js
  shared/ (or data/)
    recipes.js / items.js  # data used by server AI and client UI
```

Dependency direction:

```text
missions -> base-manager -> jobs -> actions -> navigation
                  |            |         |
                  v            v         v
                world-view <- actual Room world state
```

- `navigation.js` knows geometry, links, clearance, path following.
- `jobs.js` knows item/station/location/dependencies/reservations only.
- `actions.js` is the only layer that mutates game state, via validated
  server-side operations.
- `base-manager.js` never teleports items or edits chests directly.
- `combat.js` reads world-view/perception and writes to the blackboard; its
  action results still go through the action layer.
- `runtime.js` ticks AI from the room tick, at a lower decision rate than the
  20 Hz physics/replication where appropriate.

Persist durable facts (bots, inventories, containers, blueprints, campaign
phase). Do not persist derived job boards, reservations, nav, or paths;
reconstruct them on load.

---

## 8. Rules to avoid, and open questions

Avoid:

- Implementing bots as fake WebSocket clients calling `handleOp` from a hidden
  browser.
- A separate abstract base inventory that owns items instead of real
  containers.
- A central intelligence that makes every worker micro-decision; workers act on
  jobs, rules decide.
- Starting with GOAP, classifiers, or LLMs; start with FSM/utility/hand-tuned
  rules.
- Trying full-island multi-level dynamic navmesh before a prefab hut and a few
  links work.
- Building economy and combat simultaneously in the same prototype; iterate
  one full physical chain first.
- Shipping the full embodied economy before proving it is fun. Offscreen
  abstraction is a legitimate later performance tool, but user-visible items
  must remain real.

Open questions / not yet designed:

- Lore of AI enemies: rival survivor groups with local AI, rogue old-world
  automation, or a mix. This was left open.
- Full faction strategic AI, diplomacy, scouting uncertainty, and how memory/
  nemesis is represented.
- Offline progression and attacks in a no-wipe persistent world.
- Exact combat features: suppression, flanking, downed teammates, squad roles,
  abort thresholds, friendly fire, aim error.
- Whether stairs/ladders/multi-level buildings need dynamic navmesh in the
  first raid-capable version.
- How scouting reveals enemy bases and defenses, and how a squad decides a raid
  is too costly.
- Full dynamic construction-aware interior navmesh vs prefab interiors first.
- Later PvP: user would like something like Unturned-scale (~50 players) but
  recognized the operations/anti-cheat burden. Keep out of the initial scope.

---

## 9. Glossary

- **Job / task:** a concrete unit of work on the board (gather 20 ore, haul 10
  wood, craft a chest). Workers claim jobs.
- **BaseManager / quartermaster:** deterministic planner that turns plans,
  bills, blueprints, and recipes into jobs and reservations.
- **Reservation:** a temporary claim on specific real items/slots for a job;
  the items stay in place until a worker moves them.
- **BasePlan / blueprint:** authored requirement list for what a base should
  contain and in what order; the source of jobs like "build a chest."
- **Blackboard:** shared key/value state (with timestamps) for a squad, e.g.
  last-seen enemy position and current plan step.
- **Utility AI:** scoring a finite list of actions from current state and
  picking the highest-scoring one.
- **GOAP:** Goal-Oriented Action Planning: actions with preconditions/effects/
  costs; planner searches an action sequence for a goal.
- **HTN:** Hierarchical Task Network: authored recipes decompose high-level
  tasks into subtasks selected by conditions.
- **Navmesh:** polygon representation of walkable space; with directed,
  annotated links it forms the path planner's graph. Pathfinding returns a
  route; local movement/collision still steers the character.
- **Funnel/string-pulling:** turns a polygon path into a tight, natural corner
  path rather than polygon-center zigzags.
- **AI LOD:** running full tactical simulation only near players; abstracting
  or slowing far-away agents.

---

## 10. First moves in the new chat

1. Check `git status`, current branch, and that the working tree is clean.
2. Read the current README and server docs; verify the gaps listed in §5 are
   still accurate (especially recipe location, hunger/water, explosives).
3. Finish the survival prerequisites you want before bots (hunger, raid loop,
   missing resources/recipes). Keep them separate from the bot work.
4. Start with **Phase 1**: a server-owned bot actor that is visible, walks a
   scripted route, can be shot, and is replicated to every client.
5. Do not start with combat, the BaseManager, or the whole island. Build the
   smallest end-to-end slice in the roadmap and add a probe/test for each
   phase.
