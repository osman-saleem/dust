# Dust living bots: post-navigation integration plan

> **Owner revamp note (2026-12-25, `feature/bot-work-revamp`) — authoritative
> where this plan predates it.** Low food/water and ordinary low needs no
> longer pre-empt or pause a bot's work order (the old §0/§6/§... "low
> food/water can pre-empt current work" wording is superseded). NPC bots no
> longer take zero-need health damage or die (human players still do; the
> client rule is unchanged). Food is boundary eating of carried berries plus
> normal idle work (forage/eat), and idle self-directed work is universal —
> not gated on strategy-auto/armament. Work-crew builds receive the crew field
> kit (stone axe, stone pickaxe, reusable build plan) and the aimed site's
> 180 m provisioned world-truth window; they build incrementally (foundations
> → early entrance door → rest), batch-gather nearest-first and smelt in
> parallel across all installed furnaces. Generated bases pack 2–3 furnaces on
> one foundation tile and chest+bag+cupboard on one storage tile. See
> `README.md` → "Owner revamp round (2026-12-25)" for the full design and
> evidence.

**Status:** Slice A landed on `master` (`e55804c`, 2026-12-22); its temporary commands were removed after review. Slice B, its retrofit + [`BASE_GAME_PREREQUISITES_HANDOFF.md`](../BASE_GAME_PREREQUISITES_HANDOFF.md), the harvest world-truth fix, **Slice C**, **Slice D**, and **Slice D.5 (work crews + island resource discovery)** are merged to `master` (through `e898731`). **Slice E (scouting, group beliefs/strategy, adaptive raids and home defence)** is implemented for owner trial on `feature/bot-slice-e` on top of that master; its implementation state is below. Slice F remains proposed.
**Baseline:** `f242914` (2026-12-22), after terrain/building navigation, physical bot
collision, door traversal and bot gravity landed  
**Read with:** [`README.md`](../README.md), [`server/README.md`](../server/README.md), and
[`BASE_GAME_PREREQUISITES_HANDOFF.md`](../BASE_GAME_PREREQUISITES_HANDOFF.md).

This document is the plan for turning the existing bot machinery and the working
layered navigator into agents that live in ordinary Dust rooms. Implemented
scope, commands and verification live in `README.md`, `server/README.md` and
the append-only `todo-progress.md` ledger; this file says what to build next,
in what order, and which existing pieces must not be rebuilt by accident.

## 0. The result we are working toward

The target experience is:

- a small group starts in the real world with only ordinary starter tools, an
  axe and a pickaxe; it receives no prebuilt base, stocked chest, placed furnace,
  known resource list or free construction materials;
- the group chooses a site, obtains a seeded blueprint target, and follows it
  through real material collection, crafting, hauling and construction;
- individual bots go looking for resources rather than being handed exact node
  IDs, remember what they found, claim concrete targets and keep working through
  ordinary interruptions;
- a fight, a serious health problem or low food/water can pre-empt current work;
  when it is safe, the bot resumes only what still makes sense;
- groups scout and remember other groups, decide whether a raid is worth
  preparing for, produce the real equipment, execute the raid in the actual
  world, and adapt, retreat or defend when reality differs from the plan;
- long-running worlds develop visible variety from different sites, resources,
  plans, knowledge, relationships, leaders and histories, not from a collection
  of separately authored showcase scripts.

The near-term goal is not a complete strategy-game AI. It is a coherent
foundation on which each of these behaviours can be added without creating
another parallel bot controller.

## 1. What is already in place

### Navigation is now strong enough to build on

The current navigator should be treated as a major existing asset:

- whole-island dry/slope terrain routing and sampled string-pulling;
- live scenery collision overlay for trees, nodes, logs and rocks;
- a layered `NavWorld` derived from real placed build/deployable records, not
  from blueprint metadata;
- floors, foundations, walls, stairs, furniture, closed/open doors and storey
  goals; mixed terrain/building routes and live replanning;
- authoritative door opening/closing through real actions, including locks;
- physical collision and floor support, with the same gravity falling behaviour
  as players when a supporting piece is removed;
- `/walkto`, `/navstatus` and `/navmesh` as visible in-game inspection tools.

The `/navmesh` display is a nearby view of layered lattice nodes, not a polygon
triangle mesh. That is an implementation detail, not a reason to rebuild it now.
The current representation already answers the behaviourally important questions:
where can this body stand, how does it reach another surface, what blocks it and
what changed?

### The existing bot stack supplies real building blocks

- server-owned bots with replicated pose, inventory, health, hunger/water,
  death loot and persistence of ordinary bot facts;
- an authoritative timed-action runtime with real inventory, support, placement,
  crafting, furnace, transfer, door, gun, bow and C4 rules;
- `WorldView` visibility/occlusion queries and last-seen memory;
- `WorkerRunner` as a low-level action sequence executor with cancellation,
  interruption and resume;
- a job board with priorities, dependencies, exclusive reservations and leases;
- pure recipe expansion and furnace planning;
- a BaseManager that can account for physical chest/furnace stock, make jobs,
  monitor scripts, and check real readiness;
- a seeded, validator-backed base-blueprint generator with real piece
  descriptors, dependencies, entrances, storeys and furniture slots;
- tactical aim error, reaction delay, fire discipline, cover, flinch, suppression,
  roles, formations, callouts, flanking, retreat and defensive interruption;
- mission phases, real raid readiness, death-drop invalidation, looting, return
  and deposit, plus a deterministic tools-only campaign acceptance probe.

These are the pieces to extend. Replacing them wholesale with a new architecture
would lose a lot of tested behaviour.

### Why the current autonomy is still a showcase, not a living world

The existing successes are bounded by authored setups:

- WorkerRunner and TacticalRuntime still move with the old small-arena
  `runtime.navigation`. The new `TerrainWalker` is used for explicit `/walkto`;
  it is not the common mover for gameplay controllers.
- A bot's movement is owned by a priority chain in `AgentRuntime.tick` (tactics,
  worker, old navigation, new walker, fixed route). Controllers directly tick
  navigation and make decisions around whether a timed action is busy.
- BaseManager is configured with exact resource IDs, trees, return stands,
  chests, furnaces and authored build pads. It turns a job into a complete
  action script up front from a stock snapshot.
- Tactical threat response is an opt-in fighter path. A bot doing ordinary work
  gets the useful automatic defense interrupt only when it is a registered
  fighter in the appropriate order with an active WorkerRunner run. Tactics
  supports guns and bows, not tool fighting, and its cover search uses the old
  arena mesh.
- `/basegen` produces and installs a finished, furnished, free structure. No bot
  planner consumes its target. Bot build actions cover foundations and
  ground-level walls, not the floors, upper walls, stairs and roofs required for
  the generated multi-storey bases. The ordinary craft catalogue also has no
  recipes for doors, chests or small chests, although the sandbox installer
  places them.
- `/campaign` is real production and fighting, but in a provisioned arena. The
  campaign manager knows its sources and facilities and the mission knows its
  target. `/mission` uses a pre-stocked strike package and a walled arena.
- Bots drain hunger and water but cannot eat, do not suffer starvation effects,
  and are not made less capable by low needs. Only human-fed `player:eat`
  handling applies berry effects today.
- Managers, missions and activities are cleared on restore; only the bot's
  ordinary persisted facts survive. Restoring a saved room does not resume its
  bot economy or plans.

The gap is therefore not another pathfinder or a bigger mission state machine.
It is an integration and decision layer that connects real plans, actions and
perception to one body moving through the new world.

## 2. Design rules for all following slices

1. **One body, one movement owner, one current activity.** Normal gameplay
   controllers request movement and actions; they do not each run a navigator.
2. **Plans are intentions, not frozen scripts.** Store what the bot is trying to
   achieve and its committed resources. Derive the next step from current world
   state. Revalidate before resuming after an interruption.
3. **Navigation reasons from real geometry.** Blueprint data may describe what a
   group intends to build. Only actual builds, deployables, doors, scenery and
   terrain determine where a body can go.
4. **Items and facilities remain physical.** Withdraw, carry, consume, place and
   deposit through the ordinary game rules. An index is a derived query over
   real containers, not a second stockpile.
5. **Agents have limited knowledge.** A manager may know its group's records and
   a bot may know what it has perceived, been told or remembers. Neither gets a
   free index of all resources, enemy layouts or unseen dangers.
6. **Urgent behaviour pre-empts; it does not corrupt work.** Interrupt before an
   irreversible action where the game rules allow it. Finish or resolve committed
   timed actions correctly. Resume the same intention only after checking its
   target, materials, destination, health and threat situation.
7. **Start with explicit state machines, hierarchical tasks and utility
   choices.** No GOAP/HTN framework, neural model or runtime LLM is needed for
   the near-term goal. Use seeded randomness for reproducible variation.
8. **Every slice is playable.** Each one needs an ordinary in-game way to start
   and inspect it, a focused deterministic probe, a real-browser check where the
   player sees it, honest limits, docs and the established test discipline.
9. **Durability is designed in from the start.** New intents, reservations and
   knowledge must be serializable or explicitly derived/rebuilt. Derived paths
   and navigator geometry are never saved.

## 3. Target architecture

```text
faction strategy and relationships
    -> base site / blueprint target / production demands / raid or defence intent
        -> JobBoard demands, physical reservations and construction ledger
            -> individual bot activities and priority arbiter
                -> authoritative actions + shared movement service
                    -> terrain, actual structures, doors, bodies and inventory
```

Supporting views:

- **World truth** is the Room's actual maps and game rules.
- **Faction knowledge** is what that group has learned: known sites, resource
  sightings, scouting reports, commitments and relationships.
- **Individual knowledge** adds what this bot personally saw, did and remembers.
- **Derived planning data** (stock indexes, reachable work positions, paths,
  navigation worlds) is recomputed from those sources and can be discarded.

### Body and actions

`AgentRuntime` continues to own the authoritative bot record, gravity,
replication, death and the action runtime. A bot can have only one normal
activity. The current `actions.isBusy` gate remains an action-level fact, not
the whole AI scheduler.

The activity arbiter decides whether a bot should continue, suspend or replace
its current activity. The selected activity proposes either a move request or an
authoritative timed action. A short, genuine emergency can pre-empt at the next
safe point; the old activity remains on a stack only when it is resumable.

### Shared movement service

Extract the useful walking and door mechanics around `TerrainWalker` into one
service used by every gameplay controller. Its interface is behavioural, not
world coordinates only:

- move to a named destination or surface, at a requested speed/urgency;
- approach an interactable using a reachable standing position on the correct
  surface and storey;
- report progress, arrival and actionable failure reasons;
- cancel or redirect without leaving stale movement ownership behind;
- replan from the body's real position after geometry, doors or the obstacle
  catalogue change;
- request and release door passage under a short-lived lease, with caller-owned
  policy for normal close-behind versus urgent leave-open.

The service may return the current route for UI/debugging. Callers never choose
standing rings from an ancient mesh or tick route following themselves.

### Activities and interruption

An activity is a durable statement such as "harvest wood from this tree until
I have a load", "make and deliver one foundation's materials", "build this wall
from this side" or "return this item to the base". It owns semantic progress and
references to physical targets/reservations. Its temporary move/action plan is
replaceable.

Activities provide a check for whether resuming is still valid. For example:

- after combat, the same tree may be gone, so reacquire another or return to
  the job board; if it still exists, the bot's remaining carry capacity is
  unchanged and its reservation is still live, resume without replaying the
  already-completed withdrawal;
- a build activity waits or selects another side if someone built the next piece
  first; it checks its delivered materials and the current site rather than
  replaying the old wall placement;
- eating or treating a wound is an urgent activity. After it ends, the bot
  returns to the interrupted intention only if it still has a valid job claim and
  the need is actually improved.

Pre-emption uses hysteresis and a commitment cost, not a fresh full decision
every tick. Otherwise a bot would oscillate between nearly equal goals or stop
every swing to reconsider.

### Jobs and managers

Keep the demand/claim/reservation model, but separate three things that are
currently mixed:

1. **What the group wants** (storage targets, construction, raid preparation).
2. **Concrete work offered to a bot** (a reachable tree to harvest, a required
   delivery, a build operation that is currently possible).
3. **How one bot executes its claimed work** (semantic activity and replaceable
   movement/action steps).

BaseManager should stop being the owner of every coordinate and precomputed
withdrawal sequence. It becomes the group's construction/production ledger:
what has actually been delivered, installed and consumed, and which demands are
therefore ready. Workers find and claim eligible work; individual activities
resolve targets, delivery stops and approaches against the live world.

## 4. Reuse, change, and do not rebuild

| Existing asset | Reuse | Change or boundary |
|---|---|---|
| `NavWorld`, terrain navigator, live scenery overlay, `resolveBody`, support/gravity | All pathfinding, layered surfaces, collision, terrain and building changes | Keep as the geometry/motion engine. Add/retain small queries for usable work stances and step-level reachability. Do not teach it blueprint semantics. |
| `TerrainWalker` path following and door state machine | Route advancement, replanning, physical collision, door action sequence, height handling | Extract behind the shared mover; remove exclusive ownership by `/walkto`. Add leases/queueing, policy and clean interruption. Do not keep a second worker door machine. |
| `/navmesh`, `/walkto`, `/navstatus` | Invaluable direct tests and debug views | Keep working across refactors. Add activity/job/decision visibility for autonomous slices rather than replacing the overlay. |
| `AgentRuntime` body, action clock, replication, death/drop, vitals, gravity | Keep authoritative body and lifecycle | Replace the controller priority ladder with one activity/mover per bot. Widen threat/needs observation to ordinary bots. Add real bot consumption and consequences. |
| `ActionRuntime` | All existing timed-action lifecycle, range, reach, inventory and permission enforcement | Add missing build pieces, consuming, tool melee if adopted, and any missing recipe rules. Do not let planners mutate the world directly. |
| `WorldView` LOS/occlusion, resource snapshots and memory | Per-bot observation primitives and evidence for callouts | Build a separate knowledge/exploration layer above it. Caller registration is not world discovery. Remembered sightings must expire or be invalidated; unseen world state is not knowledge. |
| `JobBoard` | Priorities, dependencies, leases, concrete reservations and worker claims | Let claims refer to live targets/work sites and release them cleanly on interruption, death and target loss. Add construction/resource claim kinds where needed. |
| `ProductionPlanner` + shared rules | Recursive recipe expansion, raw/fuel/intermediate needs, deterministic plans | Extend the real item/recipe catalog where blueprints require items that cannot currently be produced. Keep one shared source for humans and bots. |
| `BaseManager` stock/readiness/monitoring pattern | Physical stock accounting, shortage detection, jobs, retry policy, readiness | Replace authored source/target lists and frozen whole-job scripts with a live production and construction ledger. |
| Base blueprint generator/validator | Seeded style/layout variety, real part descriptors and supports, slopes, entrances, storeys, final validation | Use `generate*`/`validateBlueprint` as the target. Bots must not use `materializeBlueprint`/`/basegen` as a construction shortcut. Add a builder-facing projection of the target if needed. |
| Tactics | Perception, contact memory/callouts, aim error/reaction, fire discipline, cover scoring, roles, suppression, flanking, retreat, defense interrupts | Remove opt-in fighter wiring and old-nav cover/movement assumptions. Make threat response available to any bot; use the shared mover/arbiter. Add suitable early unarmed/tool responses. |
| Missions and campaign orchestration | Phase patterns, physical equipping, readiness gates, staging/travel/breach/assault/loot/return, defense transition, failure checks, deterministic acceptance setup | Keep the arena runs as regression harnesses while the new planner is built. The real campaign layer must choose targets and adapt plans from beliefs; do not extend the authored world coordinates into the general solution. |
| `/campaign`, `/mission`, `/work`, `/tactics` probes and `/basegen` probes | Regression evidence and small test fixtures | Once gameplay is migrated, assert that workers/tactics/missions use the common mover. Keep legacy navigation tests as isolated regression coverage, not a parallel production path. |

## 5. Ordered work plan

The order is deliberate. Construction before general search is useful because
construction gives the first bot group a durable purpose; resource search can
then replace BaseManager's configured source lists. Raids come after ordinary
bots can perceive, react, eat and defend.

### Slice A — Shared movement and activities (implemented on this branch)

> **Post-prerequisite compatibility pass (required before Slice C):** after
> [`BASE_GAME_PREREQUISITES_HANDOFF.md`](../BASE_GAME_PREREQUISITES_HANDOFF.md) lands, ordinary bots
> start with only the rock + torch starter kit. The shared mover/activity architecture stays, but
> `/work`, `/base`, `/campaign`, `/tactics`, `/spawnbot`, showcase scripts and probes must stop
> assuming a free axe/pickaxe at spawn. Update fixtures/onboarding to the new starter kit, exercise
> the new tool classes through the authoritative action path, and add the operator command gate to
> shared regression setups. Do not build Slice C on pre-prerequisite worker assumptions.

**Implementation state (2026-12-22):** first working slice on
`feature/bot-shared-activities`. Keep the claims bounded:

- `server/agents/activities.js` (`AgentActivityRuntime`) is the opt-in shared
  activity/mover layer. `room.enableActivities()` turns it on. In this mode the
  runtime advances `TerrainWalker` once, then lets tactical/worker controllers
  observe the result; WorkerRunner and TacticalRuntime no longer tick a mover
  themselves or start the old arena `runtime.navigation`.
- `WorkerRunner` in shared mode chooses reach-interaction stances through the
  real terrain/NavWorld planner, starts movement through the shared service, and
  keeps the same run id through interrupt/resume. Cancel/interrupt/remove release
  movement and door leases. Old arena tests opt into the legacy backend by
  calling `room.enableNavigation(...)` directly; production chat commands no
  longer do.
- `Tactics` uses the shared mover for patrols, call-out help, cover moves,
  retreats, flanking and formations in shared mode; its new cover search uses
  actual layered/terrain reachability and terrain/structure heights. Fire,
  reload, reactions, roles and squad logic are unchanged. The reaction window is
  now set on the opening hit rather than reset to the end by every subsequent
  hit, so a defender under automatic fire can eventually return fire.
- Workers, `/work`, `/base`, `/tactics`, `/mission` and `/campaign` run with the
  shared layer on ordinary rooms. Missions/major scripts move through the same
  worker `goto`/approach path. Existing arena-only unit fixtures remain
  intentionally on the old backend.
- Door access has a per-door lease with owner/token, FIFO wait list and 5 s
  authoritative-clock timeout. Closed doors are leased before the real open
  action; the holder crosses and (by default) closes before release. A
  `leave-open` policy is used by retreating tactical movement. Cancellation,
  death, replanning, failure and removal clean up owned movement/leases. A door
  currently opened/leased by another bot is treated as unavailable to the
  planner in a way that still returns a gate, so other bots genuinely queue
  instead of walking through the courtesy-open door out of turn.
- `room.botActivity(id)` / `/actstatus` expose the current work/tactical/walk
  activity, step, movement phase, gate wait/holder and lease. The temporary
  user-facing commands are documented below.

Temporary Slice A chat commands (remove after the owner has inspected this
slice in-game): `/actdemo queue` creates a generated hut fixture at the aimed
ground and starts two shared-mode workers carrying a seeded 2 wood each on a
real walk to the inside chest and deposit; `/actdemo guard` spawns an armed
worker and a tougher intruder to show the real visible-threat interrupt,
gunfight and resume; `/actstatus [botId]` prints live activity/mover/door/tactics
detail; `/actstop [botId|all]` cancels worker activity, movement and any
tactical order for that temporary bot. They are explicitly sandbox showcases,
not final gathering/building/combat systems.

Verification for this implementation: `dbg/activity_slice_unit.js` 9/9;
real-Edge `dbg/activity_slice_browser.js` 3/3; the 36-probe sweep (including
new Slice A, worker/action/job/base/tactics/mission/nav) passed; required suite
163/163. Details, commit hash and remaining boundaries are in `todo-progress.md`
and the README Slice A section.

**Goal:** every ordinary gameplay movement is made by the new navigator through
one per-bot activity, with interruption and door coordination that can survive
real use.

Work:

1. Introduce the single movement service and per-bot activity/mover ownership.
   Convert WorkerRunner `goto`/`_approach`, patrols and existing tactical/mission
   movement away from `runtime.navigation`; retain an adapter only for isolated
   old-arena tests if necessary.
2. Move reachable-interaction selection to the new world:
   choose a navigable standing position with correct surface/storey, reach and
   physical clearance. Paths remain derived and replaceable.
3. Make the controller/action boundary explicit. Controllers submit moves and
   actions; replanning, cancellation and telemetry come back as results. Stop
   multiple systems from ticking a walker or cancelling each other's state.
4. Implement per-door leases/timeouts, queue or alternate-route behaviour, and a
   leave-open/close-behind policy supplied by the current activity. Release a
   lease on cancellation/death; a bot that intentionally leaves a door open for
   an emergency must not be contradicted by a delayed courtesy close.
5. Generalize the existing worker defense interrupt onto the new mover: stop the
   current activity safely, let combat/evasion run, then revalidate and resume or
   reacquire. Do not yet promise universal combat decisions or tool fighting.
6. Define the minimal durable activity representation and restore path. A saved
   bot may restore a job/activity reference, but never a saved route or geometry.

**Visible acceptance:** in a generated multi-storey base, two tool-carrying
workers walk through its real airlock and stairs, perform an ordinary
gather/deposit or haul loop, queue instead of jamming at the doors, and are
interrupted by a threat. The interrupted job resumes without duplicating items
or replaying completed steps; if its target was removed, it reacquires work.
The existing `/campaign` run must execute its ordinary movement through the new
mover.

**Do not include yet:** blueprint construction, target selection, universal
combat, or new exploration/resource search.

### Slice B — Blueprint to physical construction

**Goal:** a tool-only group can choose a real site and build a generated base
target through actual game processes, not sandbox installation.

Work:

1. Keep blueprint generation/validation as a pure target. Introduce a
   construction ledger for a claimed blueprint instance: target parts/slots,
   actual installed record UIDs, delivered materials, reservations, completed
   optional work and failures. Final validator success is necessary but not
   sufficient for each intermediate construction state.
2. Extend authoritative bot building rules to all pieces the target requires:
   foundations, lower and upper walls, floors, stairs, roofs, doors and required
   deployables, with real support/stability, ownership and placement checks.
   Where the real game should require materials, define and use those shared
   costs instead of granting them in the bot path. Fill legitimate production
   gaps (currently doors, chests and small chests have no ordinary server craft
   recipe).
3. Compile demands from target BOMs through the existing recipe planner, then
   physical collection/crafting/delivery to job sites. Do not mint a finished
   chest, furnace or building piece in the planner.
4. Replace BaseManager build pads with live construction work: reserve a needed
   installable part/material and a reachable stance in the current partial
   structure. Choose another side/order when the next piece cannot be reached.
   Rework or rebuild intermediate access routes when necessary; never trap a
   worker inside a shell.
5. Choose a valid site from several candidates using seeded preference,
   terrain/door access, room to build, and (later) known resource access and
   danger. A group without suitable knowledge may have to search. Provision a
   test site for a fixture if needed, but do not preinstall its building.
6. Make partially built targets durable and resumable. After restore, reconcile
   planned part -> actual owned UID using real world records. Orphaned deliveries
   and removed pieces must reopen work rather than being counted from blueprint
   metadata.

**Visible acceptance (post-prerequisite revision):** begin a fresh ordinary room
instance with builders holding only a rock and torch and no stocked buildings.
Using the rock's reduced yield, they gather enough to craft both a Stone Axe and
Stone Pickaxe before bulk-gathering the base supplies, then choose/accept a
seeded target. A bot base must have a footprint of at least **1×2 tiles**
(6 m × 3 m); the old 1×1 hut is never selected or used as a bot fallback. Every
bot base is complete only when its required package—including a real Sleeping
Bag and Tool Cupboard—is physically installed and owned. Complete at least a
1×2 compact base followed by a multi-storey target on valid ground. Stop/restart
midway and finish the same ledger from real world state. A human removing a
delivered or installed piece produces an intelligible recomputation.

**Do not include yet:** free blueprint materialisation as the normal bot path,
base expansion, or fully general architecture/design selection.

**Pre-prerequisite completion note (2026-12-23):** Slice B was finished against
the original axe+pickaxe acceptance. `/spawnbot` issued the standard starter kit axe+pickaxe; `/buildrequest
[style] [seed]` is the single permanent construction path and never
spawns/materialises; `/buildstatus` and `/buildstop` are normal controls.
`/builddemo` (the temporary auto-spawn sandbox) is retired. Hut and two-storey
townhouse flows, real mid-build export/restore, physical stock/removal
recomputation, and the normal starter-bot real-browser flow are covered by
`construction_b_unit`, `construction_b_browser`, and `building_tiers_unit`.
The base-game prerequisites now supersede that scope.

**Post-prerequisite Slice B retrofit (owner direction, 2026-12-23):** before
Slice C starts, reopen Slice B for the new base-game rules. Update `/spawnbot`
and every builder fixture to the rock+torch starter; make the production plan
craft Stone Axe and Stone Pickaxe first (using the rock at 50% yield), then
bulk-gather with stone tools (75%) for the base. Add a required Sleeping Bag
and Tool Cupboard slot to every bot blueprint and completion ledger, including
the real cloth/hemp and 1000-wood costs in demand/BOM/probes. Remove the 1×1
hut from bot request styles and terrain fallback; enforce a minimum **1×2**
footprint (add a compact 1×2 template for tight sites if needed), while
`/basegen` may retain the old hut only as explicitly sandbox-only. Update
`construction_b_unit`/`construction_b_browser`, blueprint and building-tier
probes to prove the stone-tool bootstrap, 1×2 rejection, and full old+new
required package in a real-Edge flow. Legacy saved targets must be versioned
or reopened, not silently counted complete under the new requirement. The full
retrofit checklist is in `BASE_GAME_PREREQUISITES_HANDOFF.md` §7.

Boundaries kept deliberately: one builder/owner per site; known/provisioned
nearby sources (organic discovery is Slice C); Wood-only for bots; no general
stability solver beyond blueprint validation; `/basegen` remains a free sandbox
separate from bot construction.

Do not begin Slice C from this state: the owner requires the base-game work in
[`BASE_GAME_PREREQUISITES_HANDOFF.md`](../BASE_GAME_PREREQUISITES_HANDOFF.md)
first, followed by the Slice A compatibility pass and this Slice B retrofit.

### Slice C — Perception, discovery, survival and work choice

> **HOLD (2026-12-23): do not start this slice yet.** The owner has paused further bot
> features until the base-game prerequisites in
> [`BASE_GAME_PREREQUISITES_HANDOFF.md`](../BASE_GAME_PREREQUISITES_HANDOFF.md) are
> implemented and verified. That handoff covers stable player identity/operators/renaming,
> the rock/torch starter kit and stone tools, real-model inventory icons, sleeping bags
> and respawn rules, Tool Cupboard build authorization, and Hammer pickup of deployables.
> After that handoff is green, also complete the Slice A compatibility pass and the
> Slice B retrofit above before actually starting this slice.

**Goal:** bots find and choose their own work from limited knowledge, and
survival needs motivate believable interruption rather than cosmetic stats.

Work:

1. Add per-bot and per-group knowledge records for resource sightings, last-seen
   time, estimated depletion/claims, familiar structures and failed trips. Feed
   them from actual perception and trusted group callouts/memory, never by giving
   a worker the world resource map.
2. Add search/exploration as a normal activity: choose a reachable promising
   direction or remembered location, route there, look around, update knowledge
   and claim concrete targets. Replace configured BaseManager resource/tree
   registry with live discovery, claims and reacquisition after depletion.
3. Let ordinary bots choose among available jobs by utility (need, role, distance
   using current navigation, familiarity, commitment and some seeded variation)
   rather than accepting only one authored manager order.
4. Add authoritative bot consuming and shared low-need effects. A bot should
   plan reserves, acquire/carry real food or water, interrupt work before a
   critical level, consume, and resume with hysteresis. Berry hunger/water
   handling is the current available item; decide shared starvation/dehydration
   consequences and any additional water behaviour before promising more.

**Visible acceptance:** with resources not listed in the manager setup, a bot
leaves its base, discovers and harvests an actual useful target, remembers it,
reacquires when another bot takes it, and feeds itself from real inventory when
its need drops. The observer can see what the bot believes versus what is
physically present.

**Implementation state (owner trial, 2026-12-23, branch `feature/bot-slice-c`):**
`server/agents/knowledge.js` adds per-bot and per-team knowledge records
(resource/tree/hemp/berry/structure sightings, `observedAt`, depletion
invalidation, claims, failed-trip backoff, target-window expiry and durable
save/restore); nothing is read from the world catalog except through
`WorldView.snapshot` LOS/perception. `server/agents/discovery.js` drives
periodic perception, a real exploration activity (shared `goto` worker step to
seeded dry ring points or stale remembered locations), utility ranking by
terrain-route cost / freshness / familiarity / seeded variation, and low-need
pre-emption. `ActionRuntime` adds authoritative `pick_berry` and `eat`:
berries come from real bushes (`WorldView.berryState` derived from the saved
pick timestamps), and eating consumes one carried berry for the same shared
+5/+5 as a human. Shared `SURVIVAL_POLICY` is `lowNeedEnter 35`,
`lowNeedExit 60`, `foodSearchEnter 55`; there is deliberately no new private
starvation damage or water economy (berries remain the only food). A bot with
carried berries pre-empts its active worker run safely, eats until hysteresis,
then resumes the same run; without carried food it keeps working rather than
abandoning work for a guess.

`/buildrequest` now registers the client-reported nearby scenery as WORLD
truth only and creates the site with an **empty source list**; the builder
bootstraps and gathers from knowledge-chosen claimed targets, and a
`search_for_<item>` gap starts exploration. `/explore [on|off] [botId|all]`
starts/stops self-directed work (registering the nearby scene as world truth
first) and `/knowledge [botId]` prints the bot's needs, beliefs, claims,
failures, current search/utility job and autonomy state. Boundaries kept:
local rings/stale recall rather than a global planner; `teamId` is the trusted
callout group; no combat changes (Slice D); `/work` remains an explicit
sandbox provisioned command; the client still supplies nearby deterministic
scenery rows to be admitted to `room.world` — the server does not synthesize an
island-wide resource map.

### Slice D — Combat for ordinary bots

**Goal:** every bot, not only an assigned fighter in a tactical demo, can notice,
communicate and respond appropriately to violence.

Work:

1. Run threat/health perception for all living bots through the shared body
   pipeline. Store last-seen enemies, damage source, group alerts and an
   appropriate threat level; no omniscient target list.
2. Route the existing tactical action menu through the per-bot arbiter and shared
   mover. Replace old-mesh cover checks with the new navigator and actual world
   occlusion. Reuse firing/reaction/flinch/suppression behaviour.
3. Add early-game choices for a bot with only tools: evade, break contact, seek
   cover, call for help, or fight if a real tool attack exists. Generic gun/bow
   fighting should equip actual carried weapons and use produced ammunition.
   Do not assume an axe-only worker can use the existing firearm fighter path.
4. Coordinate work pre-emption and door policy with combat. After a genuine
   emergency, return to work only after revalidation. Let defenders who were
   already fighting/assigned remain under their squad order rather than being
   pulled back into a stale task.

**Visible acceptance:** a bot doing construction or gathering is attacked by a
real player or enemy. It interrupts plausibly, uses the available means to
survive/counter, calls nearby allies, and resumes useful work or reacquires a
job after the threat clears. Works across a generated doorway/stairs, not only
in an open arena.

**Implementation state (owner trial, 2026-12-24, branch `feature/bot-slice-d`):**
`server/agents/defense.js` adds `DefenseRuntime` (`room.agents.defense`),
observed before the action-busy gate for every living bot. Every bot stores
last-seen visible hostiles but is not auto-aggressive: a new threat comes from
real damage taken (`lastHitBy/lastHitAt`) or a trusted same-team callout
(`alertTtlMs 8s`, `assistRange 20m`). Tool-only defenders pre-empt a running
WorkerRunner run (`worker.interrupt('combat:<id>')`) or a direct action, record
the threat/callout, then: evade/seek cover via the shared `findCoverCandidates`
when health <= 45 or outranged, or close within tool reach and start the new
authoritative `tool_attack` ActionRuntime action. That action uses
`shared/game-rules.js` `TOOL_ATTACKS` (rock 8, torch 4, hammer 15, axe/pickaxe
22, stone axe/pickaxe 18) and calls `Room.applyToolHit`, which owns HP,
`lastHitBy`, the `player:hit` broadcast, bot death loot and real range/facing /
held-tool / cooldown validation. After the threat is gone and contact memory
expires (`forgetMs 3s`) the same interrupted run is resumed; the worker
revalidates its target normally. `findCoverCandidates` is now a shared function
used by both TacticalRuntime and defense.

Bots that actually carry a usable ranged weapon + reserve ammo are
auto-registered through the existing `TacticalRuntime.register(...,
{autoDefense:true})` on first real threat: they use its real `botFireGun` /
`botFireArrow`, reaction/flinch/suppression/cover/callout behaviour. Their
previous real tool is stored and restored before the interrupted work run
re-enters `_tickChopTree` (so it does not fail `wrong_tool`); the weapon is
re-equipped on a later threat. Registering a bot as an ordinary `/tactics`
fighter remains unchanged.

Owner decisions folded in here: self-directed (`/explore`) bots now haul
harvested wood/stone/cloth and surplus berries (keeping the shared 2-berry
reserve) to a chest they have actually perceived, using the ordinary
WorkerRunner `deposit` path; and `berryBushBearsFruit(index)` makes only every
10th deterministic bush bear berries (client renders normal foliage only for
the other nine, `WorldView.addBerry` rejects non-fruit indices). `/knowledge`
now also prints `defending (...)` / `auto-armed defender (...)` state.

### Slice D.5 — Work crews and island resource discovery (owner-requested pre-E addition)

**Why:** before E (scouting/raids), spawned ordinary bots must be able to work
as a group on a base, go out across the island to find their own resources and
build together, without resources being placed beside the site or one bot doing
everything alone. This is a direct owner request after the Slice D trial.

**Goal:** spawn several ordinary bots, point at open ground and issue one crew
build; the crew starts from `Rock + Torch`, finds food/resources/wood/stone/
hemp where they really are, bootstraps, and physically builds one real base
together.

**Implementation state (owner trial, 2026-12-24, branch `feature/bot-work-crews`, stacked on `feature/bot-slice-d`):**

- **`/groupbuild [style] [seed]`** creates one ConstructionRuntime site with
  `origin:'groupbuild'` and a persisted `crew` (up to 16 free ordinary
  `Rock + Torch` bots; nearest to the aimed site is the lead/owner). Bots
  already in another active/paused crew, tactical fighters and bots busy with
  another worker/action are skipped; active `/explore` searches/gathers are
  yielded. Unlike `/buildrequest`, the site requires **no tree, ore or hemp
  nearby** and never gets a source list; the aimed nearby scene is still
  registered as world truth/blockers.
- **True crew construction.** All living crew members reconcile from the same
  site: builds/deployables owned by any crew member count; stock is installed
  site chests plus all living crew inventories. Every member first bootstraps
  their own `build_plan + Stone Axe + Stone Pickaxe` with the rock (17 rock
  tree hits and 6 rock stone-node hits each), then any idle member can claim
  ready work orders concurrently. Per-key claims guard parts/slots/recipes and
  knowledge claims guard raw targets. `ActionRuntime` allows a crew member to
  build/place onto another member's host while ownership remains with the actor
  (edge occupancy is compared by real world geometry, not colliding per-owner
  nids); client replication also resolves cross-owner build parent refs and
  deployable hosts by real geometry so every crew-owned piece renders/links
  correctly. Each member self-authorizes at the Tool Cupboard. `/buildstatus`
  lists the crew, lead, per-member bootstrap and carried stock; `/buildstop`
  cancels all crew claims and any construction-triggered discovery search;
  resume re-dispatches. Export/restore preserves the crew and ownership.
- **Client scenery stream as world truth.** The browser now sends
  `scenery:sync` for every living bot: real deterministic trees, resource
  nodes, hemp and fruit-bearing berries within 72 m (2 s timer; resend after a
  16 m move or 15 s; bounded rows). `Room.receiveScenerySync` validates the
  living bot and proximity, then admits rows through `WorldView.add*` into
  `room.world` + its catalog as WORLD truth only. Bots still learn only from
  their own 32 m LOS `WorldView.snapshot` observations or trusted team callouts;
  perception range and knowledge rules are unchanged. A crew can therefore
  start on a resource-free pad, walk outward, discover real resources and
  bootstrap; no omniscient map is handed to bots.
- **Owner-trial deadlock fix (2026-12-24 evening): stale recall no longer aims
  inside the remembered node.** A crew waiting on `search_for_stone` recalled
  a stale stone sighting and sent `goto` to its exact centre; with the live
  obstacle overlay that centre is inside the node's own collider, so navigation
  answered `goal_blocked`. The failed-trip entry used a key the recall path
  never read, and the explore was restarted on the next tick (~25 failed
  starts/second/bot) until the 15-minute record TTL expired. Discovery now
  chooses a reachable stand-off around the stale point through the shared
  `activities.chooseApproach`, refreshes the record through ordinary 32 m LOS
  perception, records failure against the sighting's own key, backs off 2 s
  before another explore start, and validates ring-fallback goals through the
  same approach planner. The captured live deadlock state replays to a complete
  48/48 + 6/6 base in a simulated 158 s under the fix; see the D.5 fix note in
  `README.md` and `dbg/crew_unstick_unit.js`.
- **Boundaries.** `/buildrequest` remains the single-builder path. The site
  location is still chosen by the operator's aim (not autonomous site
  selection), crews are construction groups on a site (not persistent factions
  or settlement AI), all members are full builders (no separate jobs/classes),
  and the stream only gives the server physical world truth around bots — no
  client means only previously admitted/persisted truth exists. Scouting,
  strategy, raids, group variety and home defence remain Slice E/F.

**Verification:** `node dbg/work_crews_unit.js` **10/10**, full unit sweep
**54/54** exit 0 zero FAIL lines (adds `dbg/crew_unstick_unit.js` **6/6** for
the stale-recall deadlock fix), real-Edge `node dbg/work_crews_browser.js`
**4/4**, required browser suite **163/163** on an own isolated server. The
captured 17:38:44 deadlock snapshot replays to a complete 48/48 + 6/6 base in a
simulated 158 s. Details and exact commands are in `README.md` and the
append-only `todo-progress.md` entry.

### Slice E — Scouting, raid decisions and adaptive raids

**Goal:** raids come from a group's assessment and preparation, not from an
authored target and pre-stocked package.

Work:

1. Add a group belief about other groups: base location evidence, entrances or
   defences actually observed, approximate stock/strength, past encounters and
   relationships with confidence/timestamps. Scouting is an activity that can
   fail, be detected, return partial facts and update this belief.
2. Add a strategy layer that chooses among security, growth, construction and
   raid intentions using expected value, readiness, risk, confidence and group
   character. A raid request expresses the target outcome and acceptable risk;
   it does not pre-write every movement.
3. Build real raid packages from needs (weapons/ammo/breach tools/tools) with the
   production ledger. Current C4 demonstrations are pre-stocked; the ordinary
   economy must make any required breach package before a plan can rely on it.
   A decision to raid without it must choose a different entry or wait.
4. Reuse the mission phase patterns under a new plan executor: assemble/equip,
   travel by the shared mover, choose entry/breach from live geometry and carried
   tools, fight/defend, loot only actual containers, return and deposit. Replan
   on destroyed walls/doors, losses, changed defenders or an unreachable plan;
   abort/retreat when the risk exceeds what the group accepted.
5. Connect home defence and retaliation to the same beliefs, alerts and
   activities. A group that sees its base attacked should respond according to
   available defenders and commitments, not a one-off mission-only flag.

**Visible acceptance:** two ordinary starting groups in one real room can,
without scripts naming targets or sources, scout, prepare and attack an enemy
base, or choose not to when unready. Their observers can identify why the raid
started, which facts it relied on and why it changed or aborted. Existing
`/campaign` and `/mission` remain regression fixtures, not the only proof.

**Implementation state (owner trial, 2026-12-24, branch `feature/bot-slice-e`):**
`server/agents/strategy.js` adds `StrategyRuntime` (`room.agents.strategy`). A
group is a non-neutral bot `teamId`; `/team`, `/teambuild` and
`/groupbuild ... team:<id>` let two ordinary groups exist in one room, and
`/strategy auto <teamId> on|off` opts a group into automatic decisions
(off by default). Deterministic `aggression`/`caution`/`patience` character
values weight risk/value decisions. `StrategyRuntime` samples only living
members' own `WorldView` line-of-sight (rotating a bounded observer subset)
to merge timestamps/confidence for enemy base positions, visible structure
types/tiers, door lock/open state, visible container contents, defender tools
and positions. Exact base locations, parts, lock states and container contents
still come only from a living member's own line of sight; that knowledge is
shared only with the same team. **Owner-authorized exception (2026-12-24):**
every group also knows the general direction to the closest enemy base — a
coarse 45-degree compass sector derived from enemy-owned world structures,
never coordinates, distance or contents. Auto scouting uses that sector to
sweep outward until a real member sees the base. Beliefs, character, own base,
intents and history persist through `Room.exportState()`; active trips,
workers and mission controllers are derived and reset on restore.

Scouting is a real shared-mover `WorkerRunner goto` trip to a rotating side of
a believed base / remembered target / the hinted compass sector / a seeded
dry ring, observing en route and on arrival. When no belief exists, auto scouts
try rings outward along five rays inside the hinted sector; partial contact
ends the outbound sweep and switches to a close observation orbit around the
seen parts. Automatic scouts **press on when detected** (the detection is
still recorded and visible in history/status) instead of cancelling the trip
and retrying the same exposed pair forever; operator-ordered scouts keep the
abort-on-detection rule. Trips still complete, fail or time out with real
partial facts and backoff. A fresh adequate belief (confidence at least 0.5)
ends an automatic scout intent immediately; stale/low-confidence beliefs
trigger targeted scouting. Every decision records kind, target, risk,
threshold, expected value, confidence and refusal reasons; scouting decisions
also record the coarse compass direction and target team.

Readiness uses the existing `BaseManager`/`ProductionPlanner` ledger against
the group's own real chest/furnace and perceived sources: `uzi` + `9mm_bullets`
per raider, plus `c4` (real 2000 gunpowder queued as chunked bills) when no
unlocked door is known. No raid launches until `manager.readiness(package)`
passes on real chest slots; otherwise a `prepare` intent reports the missing
items. `BaseManager` gather jobs now pick the best tool a worker actually
carries (Rock or crafted Stone tools), not a sandbox-granted metal tool.

Raids run through the existing `MissionController` phases with real
withdrawals, navigation, C4, gunfire, death and deposits under a strategy
supervisor: fresh beliefs choose an open door or breach wall, a destroyed
planned wall is replaced from other observed walls, no remaining entry aborts,
new defenders/strength above the accepted risk aborts/retreats, the assault
uses the shared mover to enter the opened base, and the loot list is
refreshed from the actual container at looting time. Home defence raises a
timed `security` alert from real damage evidence or owned-part removal, marks
the attacker team hostile, arms idle members from carried weapons or by real
withdrawal from the group's own chest, registers them in `TacticalRuntime`,
and stands down when the threat is gone. Bot projectiles never friendly-fire
their own team (bot gunshots and bot-owned arrows skip same-team bodies at hit
resolution; human friendly fire is unchanged), and same-team damage is ignored
as an enemy home-invasion signal (it never raises the alert or marks our own
team hostile). `/strategy status` reports beliefs, the coarse enemy direction,
intents, decisions, armory gaps and raid phase; `/strategy scout|raid|decide|
standdown` are operator-only controls. Boundaries: no global planner/LLM,
group home site still operator-aimed, C4 is deliberately expensive, exact
enemy base coordinates still require real LOS (only the coarse direction is
granted), and persistent factions/traits/richer history remain Slice F.

**Owner follow-up (2026-12-25, `feature/bot-player-combat`):** armed
`TacticalRuntime` fighters and active defenders also engage real human players.
Humans join neutral and were therefore outside the original team-only enemy
scan; `WorldView.hostiles()` now adds visible, alive, ready humans (same-team
humans excluded), while `enemies()` keeps its team-relation-only contract.
Ordinary unarmed workers still do not attack on sight. Reaction/aim error,
real ammo, bot gun obstruction and the human death/respawn path are unchanged;
a killed human creates no bot-only death drops, loot pickup job or strategy
kill count. See README "Bots also shoot real human players" for verification
and boundaries.

### Slice F — Organic variety and living-world hardening

**Goal:** make differences between groups and individuals persistent,
observable and debuggable without making the simulation arbitrary or opaque.

Work:

- seeded group/leader traits influencing blueprint style, site taste, risk
  threshold, exploration vs consolidation, scheduling, stock reserves, response
  to insult or attack, and collective decision weights;
- individual differences in job preference, pace, caution, memory, skills or
  roles only where the underlying activity system supports them; values change
  choices, not hard-coded behaviour scripts;
- history: remembered raids, victories, losses, betrayals, abandoned bases and
  recovered items that affect later relationships and plans;
- deterministic seeded simulation, event/decision logs, time budget metrics for
  planning/ticking, deadlock/stuck detection, replay and long soak runs across
  seed samples; report variety (site/style/job ordering/conflict outcomes) as
  well as success rate;
- durable persistence/migrations for groups, intents, ledgers, claims and
  knowledge, with safe rebuild after restore; time-sliced/staggered planning,
  caching and LOD only where measurements justify them;
- spectator/debug views for current activity, why it was selected, blockers,
  knowledge and recent pre-emptions. Chat commands first; the browser HUD can
  follow.

Durability is not postponed entirely to this slice: every earlier slice must
define how the state it introduces survives save/restore. Slice F supplies the
general migration, soak and tuning lab around it.

## 6. Concrete starting checklist for Slice A

- Write down the current callers of `runtime.navigation`, `botNavigateTo` and
  direct `TerrainWalker` ticking. Classify each as gameplay movement, a fixture
  or a remove-me compatibility path.
- Specify the move/activity results and ownership invariant in a focused unit
  probe before replacing WorkerRunner approach code. One bot with two active
  movement commands must be impossible, not resolved by tick order.
- Preserve NavWorld's real-geometry and clearance invariants. Do not widen the
  measured 0.28 m local clearance or replace the 0.25 m bot body with the human
  capsule as part of a refactor.
- Build the door lease as an explicit short-lived claim with expiry, owner,
  direction/purpose, close/leave-open policy and release; test lock failures,
  destroyed doors, a bot dying mid-pass, and an emergency interrupt while open.
- Exercise at least two generated building clusters and multiple storeys. Test
  real removals/additions while a worker travels; replanning must come from the
  shared mover and job state must reflect the new world.
- Convert WorkerRunner approach/goto first, prove the ordinary work loop and
  interrupted resume, then convert tactics/missions/patrols. Delete or quarantine
  the old gameplay path rather than silently keeping both.
- Add an in-game demonstration/status extension that makes the new shared
  movement, queueing and interruption observable; update handoffs and the
  progress ledger with actual verification results.

## 7. Open gameplay decisions, with sensible defaults

These are game-design choices, not reasons to delay the integration work:

- **Starting provisions:** default to axe + pickaxe and no food, materials,
  tools, base or stock beyond what the ordinary world offers. Fixtures used by
  deterministic probes may provision inputs, but the user-facing living-world
  path must not.
- **Site selection:** default to choosing from a seeded ranked list of valid
  sites, based on terrain access, build room, local resources and faction taste.
  Add strategy-aware site choice only once knowledge and needs systems exist.
- **Survival consequences:** hunger/water drain already exists. Decide the
  shared thresholds/effects for humans and bots together before adding
  starvation damage or reduced work speed; do not give bots a private economy.
- **Water:** berries currently affect both values. If that is not a sufficient
  long-term water mechanic, add the shared source/consumption rule before
  requiring complex water logistics.
- **Tool fighting:** evasion and retreat are useful without it. If bots should
  defend themselves with tools, add real tool attacks through the authoritative
  action layer; do not let an AI compute imaginary melee damage.
- **Respawn and group continuity:** decide what a living group retains after a
  member dies. Real items must drop; knowledge/relationships may persist if that
  is the intended identity model. Do not restore lost physical inventory for
  convenience.
- **Blueprint economics:** set real material and tool requirements for all
  constructed pieces through shared game rules. The generated target should be
  expensive in real play; the sandbox `/basegen` command can remain a deliberate
  free placement tool distinct from bot construction.

## Status note (2026-12-22 owner-trial follow-up)

The building-piece/tier/hammer/door handoff is implemented on owner-trial branch `feature/building-tiers`; see the README section "Building tiers, hammer upgrades and door family (owner trial, 2026-12-22)" and the appended `todo-progress.md` entry for exact behavior, cost tables, C4 thresholds and verification. Blueprint construction now prices every structural piece and upgrade through `shared/building-pieces.js` (Wood only for blueprints/bots; humans pay for new placements and hammer upgrades; all-Wood hut raw demand 1520 wood + 200 stone). Slice C organic discovery / survival choice / ordinary-bot combat and raids remain out of scope and untouched.

## Status note (2026-12-23 owner feedback)

Bots still cannot use the new Stone/Metal/HQM tiers: blueprint construction is Wood-only, no bot crafts a Hammer, and no bot action issues `build:upgrade`; a human can still hammer-upgrade any finished structural piece, including bot-built ones. Slice B is now complete: `/spawnbot` creates the ordinary idle starter bot with axe+pickaxe, `/buildrequest` assigns it a seeded blueprint through the normal ledger with no spawn/materialisation, `/buildstatus` and `/buildstop` are permanent controls, and `/builddemo` is retired. Slice C organic discovery/survival choice, Slice D universal combat, Slice E adaptive raids and Slice F variety/hardening remain not started. The owner-feedback fixes are merged on `master` (`ddcaeec`): closed/reserved doors remain clearance blockers with explicit gated crossing edges, the hut chest/furnace shift out to leave a traversable 0.78 m aisle, Wood foundations use warm timber materials, and Stone/Metal/HQM wall caps are slim.

## Status note (2026-12-23 base-game gate before Slice C)

Slice C and later bot slices are on hold. Do not start them until the owner-assigned
[`BASE_GAME_PREREQUISITES_HANDOFF.md`](../BASE_GAME_PREREQUISITES_HANDOFF.md) is complete:
stable player identity/operators/name changes, rock + torch starter kit, stone tools,
real-model inventory icons, sleeping bags/respawn rules, Tool Cupboard/build authorization,
and Hammer pickup. The handoff includes the owner's clarified rules (100 m sleeping-bag
radius / 50 m Tool Cupboard radius, cooldowns, authorization UI, operator defaults,
starter-tool yields/timings, torch behavior, one-time inventory reset, and icon scope).
AGENTS.md section 0 records the owner's standing expectation to reuse existing code,
models, icon pipeline, radial menus, controls and test patterns by default.

After the base-game handoff is verified, complete the Slice A compatibility pass and
the Slice B retrofit before starting Slice C: bots start with rock + torch and must
craft Stone Axe + Stone Pickaxe before bulk-gathering base materials; every bot base
requires a real Sleeping Bag + Tool Cupboard and has a minimum 1×2 footprint (the 1×1
hut is no longer bot-eligible). See the Slice B section above and
`BASE_GAME_PREREQUISITES_HANDOFF.md` §7.

## 2026-12-23 base-game prerequisites landed on branch `feature/base-game-prerequisites` (owner trial)

The base-game prerequisites handoff is implemented on the feature branch: Rock + Torch starter kit (one-time v2→v3 migration), Rock/Torch/Stone Axe/Stone Pickaxe with the shared tool tier table, full real-model icon audit, Sleeping Bags (death list, 5-min cooldown + 100 m propagation, server beach respawn, hold-E rename/give, Hammer pickup), Tool Cupboard build authorization (50 m gate, E/radial auth, 100 m spacing, never pickable), Hammer pickup of other owned deployables, host-local operator gate + `/operator`, Escape-menu rename and persistent ME identity.

**Slice A compatibility pass / Slice B retrofit:** ordinary `/spawnbot` and `/work` bots now hold only Rock + Torch (no free tools). Bots bootstrap with the rock (50% yield), craft and equip Stone Axe + Stone Pickaxe (200 wood + 100 stone each) before bulk gathering, then gather at 75% stone yield; `/buildrequest` accepts `/buildrequest [compact|shed|lodge|townhouse|tower|auto] [seed]`, defaults to `auto`, refuses the 1×1 `hut` (sandbox-only `/basegen hut`), uses blueprint v2 and a minimum 1×2 footprint with the new `compact` 1×2 bunk as the default/fallback. Completion requires a physically installed, owned Sleeping Bag + Tool Cupboard in addition to the old package; the builder self-authorizes on its cupboard through the shared authoritative action path. Cloth comes from a real hemp path (`payload.scene.hemp` → WorldView → WorkerRunner `pickHemp`/`pick_hemp`). Legacy v1 sites restore as `legacy` (paused, not complete, resume refused). `/base` and `/campaign` remain explicitly labelled sandbox fixtures granting metal tools.

Slice C+ (perception/discovery/survival/work choice) is still not started and must now be planned on top of these retrofitted Slice A/B assumptions.
