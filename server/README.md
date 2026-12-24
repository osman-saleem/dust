# Dust multiplayer server architecture

The root `server.js` is now a small entry point (about 30 lines): it wires the
modules below, starts the HTTP/WebSocket server when run as `node server.js`,
and re-exports `{ createDustServer, simulateFurnace, normalizeFurnaceState,
Room }` for probes/unit tests. No npm packages or build step are required.

## Dependency direction

```
server.js (entry/CLI)
  └─ server/app.js ........... HTTP static files + upgrade wiring + rooms Map
       ├─ server/config.js ... constants, MIME, ROOT (project root)
       └─ server/transport.js  RFC6455 frames, Client lifecycle, attachWebSocket
            ├─ server/config.js
            ├─ server/util.js
            └─ server/room.js  one shared-world room state + protocol + tick
                 ├─ server/config.js
                 ├─ server/util.js
                 ├─ server/furnace.js .... normalization + deterministic smelting
                 ├─ server/combat.js ..... server-side arrow volume/sweep math
                 └─ server/agents/runtime.js  server-owned bot actors + scripted movement
                      ├─ server/agents/actions.js  authoritative timed bot actions
                      │    ├─ shared/game-rules.js  gameplay data shared with browser
                      │    └─ server/furnace.js, config.js, util.js
                      ├─ server/agents/navigation.js  polygon navmesh/path following
                      │    └─ (caller supplies heightAt; shared/terrain-height.js
                      │         provides the exact browser island sampler)
                      ├─ server/agents/world-view.js  read-only facts + perception memory
                      │    ├─ shared/terrain-height.js, shared/game-rules.js
                      │    └─ server/furnace.js, config.js, util.js
                      ├─ server/agents/worker.js  interruptible scripted action runner
                      │    └─ actions.js (real mutations), runtime/navigation (real motion)
                      └─ server/agents/demo.js  opt-in --demo-bots seeder
```

There are no circular dependencies. `config.js` and `util.js` are leaves.

## Module map

| File | Responsibility | Main exports |
|---|---|---|
| `server.js` | CLI port selection, process error handling/listening, public module exports. | `createDustServer`, `simulateFurnace`, `normalizeFurnaceState`, `Room` |
| `server/config.js` | All shared constants: protocol/frame/config timings, hit counts, arrow physics/hitbox constants, backpack lifetime/slots, stack/chat limits, furnace chemistry/recipes, player colors, MIME types, project ROOT. | named constants |
| `server/util.js` | Pure input validation/sanitization: numeric clamps, vec3/vec4, text/HTML/control stripping, room names, inventory stack normalization/clone, zero maps. | `clampNum`, `vec3`, `cleanText`, `normalizeStack`, `sanitizeInventory`, ... |
| `server/combat.js` | Server-authoritative projectile hit registration: standing player body/neck/head volumes, swept segment sampling, ballistic arrow advance, quaternion helpers for embedded arrows. No client hit report is trusted. | `simulateArrowOnServer`, `arrowPlayerZone`, `sweepArrowAgainstPlayers`, `unitVec3`, quaternion helpers |
| `server/agents/runtime.js` | Phase 1 bot actors and scripted controllers attached to one Room: `world.players` entries without a Client/socket, stand/fixed-point patrol movement, `player:*` replication through the room, durable bot state, and aim helpers used by the room's bot attack APIs. Also owns the optional Phase 6 `tactics` runtime and Phase 7 `missions` runtime; `tick` advances active mission controllers after BaseManagers and before the per-bot WorkerRunner/Tactical ticking, and `restoreState` resets derived missions. Owns `runtime.terrainWalker` (`TerrainWalker`, map-scale terrain walking for /walkto); in the per-bot loop arena navigation is followed by terrainWalker.tickBot before the Phase 1 fixed-route fallback, remove cancels its walk, restore clears derived walks. `/spawnbot` stores `_extra.spawnedBy` for latest-owned-bot targeting. Follow-up 3 gravity: before controllers each living bot runs `_applyBotGravity(rec, elapsed)` (`shared/game-rules.js` `GRAVITY=25`, `BOT_GROUND_SNAP=0.6`, `BOT_BODY_RADIUS=0.25`). Grounded support follows the highest real floor/terrain within a step below (support above counts as ground but is not snapped up, so the stair walker keeps its interpolation); lost support starts `nav:gravity_fall_started`; airborne `v-=25dt; y+=vdt` with a support sweep under the 0.25 m footprint, lands on the next floor/terrain (`nav:gravity_landed`), replicates every airborne `player:state` (`onGround=false`, decreasing y); controllers and fixed routes are paused until landing, then an active walk's existing structure_changed replan runs from the new floor. `rec._vy/_fall` are transient. Bot survival: every living bot drains `hunger`/`water` each tick at `rules.SURVIVAL_RATES` normal 1/min walking-or-idle (10/min if sprint flag), clamped at 0 with no invented starvation damage, matching the owner-client rule; values ride ordinary `player:state` (walker broadcasts each moving tick) and restore from saved player data instead of resetting to 100. | `AgentRuntime`, `normalizeLoadout`, `normalizeRoute`, `normalizePosition`, `teamIdOf` |
| `server/agents/actions.js` | Phase 2 authoritative action runtime attached at `runtime.actions`: timed equip/gather/craft, physical inventory↔chest transfers, ground pickup, supported structural builds/deployable placement, lock/authorization/door state, furnace load/operate/unload. Validates range/facing/tools/space/cadence, owns bot inventory mutations, broadcasts normal client events. | `ActionRuntime`, inventory/storage helpers, geometry helpers |
| `server/agents/navigation.js` | Phase 3 small-arena/prefab navigation: bakes convex walkable/slide polygons from a height function and obstacle circles; directed portal links gated by wall/door state; polygon A*, funnel/string-pull, wall-corner rounding, deterministic local steering and Room-clock path following. Opt-in `NavigationRuntime` attached at `runtime.navigation`. This remains the small hand-bounded arena/prefab slice used by worker tests; the whole-island terrain-only graph and `/walkto` walker live separately in `server/agents/terrain-navigation.js`. | `NavigationMesh`, `NavigationRuntime`, `funnel`, `segmentIntersection`, geometry helpers |
| `server/agents/terrain-navigation.js` | Navigation slice 1: `TerrainNavigator` bakes the deterministic shared 8400 m island at 8 m spacing (1051x1051 = 1,104,601 height nodes; 372,258 walkable dry nodes with local gradient <=1.0) into typed arrays with per-node edge bitmasks. Edges require walkable endpoints, full-step rise <= slope*distance, cardinal clearance for diagonals, and quarter/half/three-quarter samples that are dry and not on a steep strip. Binary-heap octile A* uses stamped reusable typed arrays; path is string-pulled by continuous <=2 m terrain sampling into exact start -> a few natural corners -> exact goal. `getTerrainNavigator()` lazily caches one shared navigator per process (~0.9 s first bake); rejects start/goal not walkable, out_of_bounds, unreachable (no fabricated paths). `TerrainWalker(runtime)` owns transient free-bot walks: `walk(botId,goal,{speed})` validates and stores waypoint state/stats, `cancel`, `get`, `reset`; `tickBot(rec,dt)` advances real authoritative player x/z along the smoothed polyline at 3.2 m/s, sets y from sampleTerrain every tick, yaw/moving/speed and broadcasts player:state, marks arrived and records `nav:terrain_started/arrived/cancelled/failed`. Terrain-only boundary: walls/doors/floors/stairs/furniture/trees/rocks/dynamic actors are NOT modeled yet. Slice 1b dynamic collision overlay: `buildObstacleOverlay(circles,{agentRadius=0.36,padding=0.04,revision})` inflates synced circle footprints, writes real-grid typed `blockedNodes`/`blockedEdges`, and builds a sparse bucket index for exact `_pointObstacleFree` / 0.2 m-sampled `_segmentObstacleFree` tests; A* and string pulling use it. `nearestFreePoint` resolves a newly spawned solid on top of a bot to the nearest free walkable point (bounded radial fallback). `TerrainWalker` stores room catalog revision, replans live from the current position when it changes, escapes/depenetrates+records `nav:terrain_escaped_obstacle`, records `nav:terrain_replanned`, fails cleanly (`replan_goal_blocked` etc) and stops moving flags/broadcasts state; `walk()` rejects `start_blocked`/`goal_blocked` and returns obstacle metadata. Slice 2: `walk()` also passes `{botId,overlay}` to `room.getNavWorld().findPath`, stores structureAware/structureRevision/localNodes/localWaypoints/gates/gateCount/doorsOpened/doorsClosed/phase/doorWait; goals are level-aware (aimed y or optional storey); structure-aware movement interpolates real floor/tread y between waypoints (terrain-only segments still resample sampleTerrain); structure revision changes replan (reason structure_changed); drives the automatic door approach?`open_door` timed action?wait authoritative open?cross?close-behind state machine (locked/needs_code refusal, destroyed door ? replan door_changed, close-behind best effort); local overlay checks filter duplicate real furnace circles; zero-horizontal same-cell step waypoints are walked at normal speed (`p.y` advances time-based, never an instant snap). Follow-up 2 collision: tickBot runs `segmentBlocked` look-ahead once per new waypoint leg -> `_replan` reason collision_ahead; every micro-step resolves its candidate (nx,nz,ny) via `world.resolveBody` (radius 0.25) -> slide, collisionHits; colliding without progress for 350 ms -> replan reason collision_blocked (bounded: 8 total collisionReplans), after the budget fail reason collision_blocked; pending gate door panels are ignored until the authoritative open action; state adds collisionRadius/collisionHits/collisionReplans/collisionChecks/collisionBlockedMs/checkedWaypointIndex. Exports MinHeap too. | `TerrainNavigator`, `TerrainWalker`, `getTerrainNavigator`, `DIRS`, `MinHeap` |
| `server/agents/nav-world.js` | Navigation slice 2 authoritative layered local navigation. `NavWorld(room,{navigator,revision})` extracts real geometry only from `world.builds`/`world.deployables`: foundation/floor top polygons at real `d.top`, wall-top caps, stair ramp surfaces over descriptor `polys` with landing + nearest real tread tops, solid wall segment boxes with real doorway/window openings, slab bodies, stair tread solids, chest/small-chest oriented boxes, furnace circles r0.46, closed door panel boxes. Pieces cluster by bbox overlap; each cluster gets a 0.2 m lattice over its bbox + 3 m terrain apron (cell caps 90k ? `structure_too_large`) with layered per-height nodes (hut 48x47/2,230 nodes; townhouse7 93x92/12,335). Node walkable if no blocker in body band [y,y+1.7] within 0.28 m clearance; solids whose top is =0.55 m above a surface are steps (mirrors client stepAllow); closed doors are blockers unless open or operable for this bot id (no code lock, or locked+authorized; mounted-unlocked code lock = not operable) � operable gates are re-enabled for search and returned as `gates`; `autoDoors:false` refuses them. 8-neighbour adjacency |dy|=0.55 with diagonal corner checks + same-cell links; local terrain nodes connect to the global terrain grid by sampled-walkable connectors. `findPath(start,goal,{botId,overlay,autoDoors})` runs one mixed A* over [terrain grid + all cluster layers]; storey-aware goals (`goal.y` aimed-surface height �0.35 or `goal.level` = floorBase+level*3) snap to nearest same-storey surface =2.2 m, fall back across aimed candidates (`adjusted`) and report goal `{x,y,level,terrain,snapped,adjusted}`; returns waypoints with real y/terrain flags, cost/expanded/rawNodes/nodes, structureAware/structureRevision/localNodes/localWaypoints, `gates[{uid,x,z,base,yaw,nearIndex,clearIndex,stage}]`. Scenery overlay composes at query time (`_localPointFree` / `_localSegmentFree`) while skipping duplicate overlay circles of real furnace deployables (quantised centre + r0.46). `nearestFreeLocalPoint` same-level overlay-free node for escape; `doorOperableBy`; `navWorldSignature(room)` covers build/deploy ids+types + door open/lock/authorized state. No persistence (derived). Follow-up fixes (user testing): `stairHeightAt` now interpolates continuously along the tread-centre polyline (real 45� slope, landing flat) instead of nearest-tread quantisation; same-level **seam bridges** connect nodes =0.45 m/2 cells apart with |dy|=0.08 when the straight span is blocker-clear and no intermediate cell already links them (fixes rotated tower stair-top/upper-floor coverage gaps; candidate pairs with a middle-cell level link are pruned first for speed); connector spans are validated against all clusters' blockers at terrain height (`connectorClear`) so far routes cannot cut through a wall corner; vertical same-cell waypoints are kept by compression (removed only when height is unchanged). Follow-up 2 (multi-cluster + collision + navmesh): `_getContext` maps local adjacency edge targets to offset + e.to (a graph-local to broke every cluster after the first); `_solidIndex()` 1 m bucket index over all cluster solids + closed-door panels; `resolveBody(x,z,y,{radius=BOT_RADIUS 0.25, overlay, ignoreDoors})` iterative pushout; `segmentBlocked(p,q,{...})` 0.2 m lookahead; `debugSnapshot({botId,overlay,focus,radius=12})` nearby-only navmesh points (cat 0 terrain, 1..6 storey, 9 scenery-blocked; local nodes + 8 m terrain-grid nodes inside the radius); `connectorClear` now uses `_solidIndex` buckets (first ctx build on a 3-cluster world 4001 ms -> 352 ms). Follow-up 3 gravity support: `_supportIndex()` lazy 1 m buckets of every piece's walkable surfaces from `this.pieces` (all clusters, including skipped; foundations/floor tops/wall caps/stair treads/landings) + terrain; `supportAtOrBelow(x,z,maxY)` highest real surface ≤ maxY (furniture/trees/rocks are not walkable); `supportUnderBody(x,z,maxY,radius=0.25)` centre + 12 rim samples, used by the runtime; derived from live world records, rebuilt per NavWorld revision, not persisted. | `NavWorld`, `navWorldSignature`, `doorOperableBy`, `buildPieceGeometry`, `surfaceHeightAt` |
| `server/agents/world-view.js` | Phase 4 read-only authoritative queries: detached fresh nearby ore/tree/chest/furnace/door/player facts with timestamps, terrain + wall/door LOS, per-actor expiring last-seen memory, cloned actual contents/states. No writes to world. | `WorldView`, `relationOf`, `CATEGORIES` |
| `server/agents/worker.js` | Phase 4 explicit script runner: equip/gather/chopTree/goto/deposit/openDoor/plantC4/withdraw/loadFurnace/operateFurnace/unloadFurnace/waitFurnace/build/place/generic action steps on Room clock, real navigation/actions only, auto-approach/reach/tool/node checks, interruption/resume/cancel, clear results/reasons, linked real-door gate sync. `waitFurnace` only reads the Room's furnace state until the burn is off with the wanted output present (bounded timeout); it never advances or writes furnace state. `build` (foundation or wall via hostStep/hostUid+edge) and `place` (furnace/chest/small_chest on a prior build's hostStep) run the authoritative build/place actions after approach+aim; action results carry the real world uids. `chopTree` approaches/aims a real tree index and swings the authoritative tree gather action (axe), accumulating wood until the requested hits are done or the tree falls. `_approach` is occupancy-aware (penalises candidate stand points close to another body) and cancels/replans after 40 no-progress ticks (`approach_stuck`), avoiding two-worker approach deadlocks. `_tickDeposit` enforces active `chest_slots` reservations of other jobs: before any item moves it computes free slots and new slots needed for the deposit (partial same-item stacks merge) and fails the step with reason `reserved_slots` if free − needed < reserved; the owning job (job.runId === ctx.run.id) is exempt. | `WorkerRunner`, `syncDoorGates`, `normalizeSteps`, `STEP_TYPES` |
| `server/agents/jobs.js` | Phase 5 job ledger: typed records, priority/dependencies, worker leases, exclusive expiring physical-resource reservations, terminal states/stats/events. Derived in memory. `renew(jobId)` refreshes reservations for any non-terminal job (pending/ready dependency jobs keep their sources alive) and moves `leaseExpiresAt` only for claimed/running jobs. | `JobBoard` |
| `server/agents/base-manager.js` | Phase 5 physical supply contracts plus recipe-driven `bills`: live-stock deficit `gather_deliver` jobs on a planned garden/yard, real node reservations, worker dispatch through WorkerRunner, result reconciliation and removal-driven replan. An authored bill names a real CRAFT_RECIPES recipe (or FURNACE_RECIPES output), wanted output count and chest; ProductionPlanner expands it against live chest stock, then one real `craft_bill` job withdraws ingredients, runs timed crafts and/or a real furnace smelt (withdraw ore+fuel → loadFurnace → operateFurnace on → waitFurnace → unloadFurnace → deposit, plus a wood-only burn op for charcoal deficits) under a `craft_container` reservation per chest. Furnace plans use the plan/bill `furnaceUid` of an existing real furnace; smelt/burn bills hold an exclusive `furnace_use` reservation for their duration and other smelt/burn bills wait with gap `furnace_busy` (craft-only bills are unaffected). Missing raw needs with configured `sources` are covered by real `gather_deliver` subjobs into the bill chest and the bill job is created with JobBoard `deps` on those gather jobs (pending until they finish and the ore is physically deposited); uncovered raw needs stay `raw_materials_needed`. Source entries with `treeIndex`/`treeId` are tree sources for `wood` (WorldView `treeState`, `tree` reservation key `tree:<index>`, worker `chopTree` hits × TREE_WOOD_PER_HIT expected); plain `resourceId` entries remain ore/stone nodes. Bills may list candidate chests via `containerUids` (or `containerUid`): each tick the manager skips candidates held by another active bill and ranks the rest by rule — fully executable live stock first, then raw-need plans whose missing inputs are sourceable, else blocked plans (authored order ties) — then uses the winning chest as the bill's `containerUid` for that attempt (record `manager:bill_container`); all candidates busy → gap `containers_busy` with no job. Cross-container aggregation: if no single free candidate can execute the plan, the manager sums live stock across all free candidates; when that aggregate is fully executable `bill.aggregate=true` and the job carries `aggregateContainers`, the worker withdraws each ingredient from whichever candidate holds it (per-script stock snapshot, multiple withdraw steps) and deposits outputs into the primary (first free) chest. Source entries with `treeIndex`/`treeId` are tree sources for `wood`: WorldView `treeState`, `tree` reservation key `tree:<index>`, worker `chopTree` (hits × TREE_WOOD_PER_HIT expected); plain `resourceId` entries remain ore/stone nodes. `plan.builds` adds authored blueprint build orders → one `build_order` job per order: worker withdraws missing build_plan/deployable from the order's supply `containerUid`, runs WorkerRunner `build` (foundation_sq/foundation_tri) then `place` (furnace/chest/small_chest via hostStep), recorded in snapshot `buildOrders` (`status`, `gap`, `resultUid`). Explicit `gap` values: `raw_materials_needed`, `unknown_furnace`, `furnace_busy`, `no_production_route`, `bill_too_large`, `smelt_too_large`, plus build `missing_build_plan`/`item_not_in_inventory`; no multi-level subjob chain beyond raw gathers and no fine-grained slot reservations yet. `_monitor` renews every active manager job's lease/reservations (pending dependency jobs survive TTL), and expanded ops are ordered all smelts → burn → crafts so charcoal coproduct credit is physically available before gunpowder crafts. `dbg/raid_package_unit.js` covers two-worker raw-node → rifle-bullets end-to-end. Chest output-slot reservations: when a craft_bill job is created, `_billOutputSlots(uid,itemId,count)` counts NEW slots the final output needs after partial stacks of the same item, and the manager reserves that quantity as a `chest_slots` reservation on the job (key = primary chest uid) alongside `craft_container`; released with the job. Multi-level bill dependency chains: bills accept `after:[billId...]`; while any prerequisite (or unknown id) is not complete the bill stays `waiting` with gap `waiting_deps` and gapDetail.after, no job/reservation; when deps complete the next tick plans it against the same chest with all normal stock/slot/furnace rules. Phase 7 readiness: `readiness(requirements, options?)` returns a detached live-stock report `{ready, checkedAt, containers, items:[{itemId,want,have,missing}], missing}` built only from real chest slots (never reserves/moves); requirements accept `[{itemId,count}]`, `{itemId:count}` or `{items:[...]}`; containers default to union of plan target UIDs and bill `containerUid`/`containerUids`, overridable with `options.containerUids`. `addBill(raw)` accepts the same recipe/count/container/furnace/after fields while the manager is already running, appends the normalized bill to `plan.bills`, initializes its open state and records `manager:bill_added`; Phase 7 uses it after a base arms its defender so that same worker returns to a real job. | `BaseManager`, `stockAt`, `storageCount` |
| `server/agents/production.js` | Pure backward production expansion over live craft/furnace rules into dependency-ordered operations, raw demands and fuel/charcoal accounting. Planning only; its all-craft operations are consumed by BaseManager craft bills when ingredients are physically stocked, while smelt operations remain an explicit execution gap. | `ProductionPlanner`, `RAW_ITEMS` |
| `server/agents/tactics.js` | Phase 6 first slice: opt-in tactical runtime, per-squad expiring contact blackboard/orders, WorldView threat detection, reaction/aim-error firing through real Room bot gun API, wall-based cover query, retreat navigation and combat-priority WorkerRunner interrupts/resume. Tactical reloads now draw real rounds from the bot inventory reserve (partial reloads, `out_of_ammo` on empty reserve, counters reloads/roundsLoaded/dryReloads), and real damage sets a damage-sized aim flinch (`flinchDmg`, `flinchErrorScale`, `flinchUntil`) that multiplies deterministic shot error until expiry. Also host breach orders (`setSquadOrder('breach',…)`) → `plantC4` run. Squad roles (`assignRole` leader/follower/flanker; first registered auto-leads) and opt-in `setFormation(squadId,{type:'line'|'column'|'wedge',spacing})`: idle threat-free followers walk real nav paths to slots relative to leader facing; flanker takes the wide outer slot. Call-out help: an attack-order ally that only HEARS a contact walks a real nav path to a `calloutStop` (default 4 m) stand-off before lastSeen (needs own sight to fire; hold/paused/cover/retreat untouched); heardCallout clears when board contacts expire. Bow fighters: `register` accepts bow (magazine 1, ammoId arrow); `_aimAndFire` uses `runtime.aimBowAt` + deterministic error and launches real arrows via Room.botFireArrow; the 900 ms `bowReloadMs` nock consumes physical inventory arrow items through `_finishReload` and ends `out_of_ammo` on an empty quiver. Advance/search patrols: `setPatrol(squadId, points, {loop})` / `clearPatrol(squadId)`; idle threat-free attack-order members walk authored waypoints with real navigation (status searching, searchIndex, stats.searchMoves), stop at the end or loop; hold/retreat/paused/combat/callout untouched. Flanking: role `flanker` makes one real nav flank move per target to a lateral point 6 m side / 2 m short, status flanking → engaged with flankSettled, then fires from there; flankTargetId/flankGoal/flankMoves + stats.flankMoves; resets with threat memory; follower allies do not flank. Suppression: a missed gun shot passing within `suppressRadius` (2.2 m default) of another registered fighter sets its `suppressedUntil = now + suppressMs` (1400 default), counts stats.suppressions, records tactic:suppressed; while suppressed its aim error is scaled by at least `suppressErrorScale` (1.6 default). Balance tuning: `balanceSnapshot()` returns a detached copy of derived weapon shots/TTK baseline (100 hp target) + active tunables; `setTuning(patch)` changes clamped defaults for future registrations (count applied, records tactic:tuning, unknown/non-numeric ignored). Breach order wait: while an existing armed drop targets the ordered build/door and `c4EndsAt > now`, the breacher reports `breach_armed` and the tactical tick does not start another planting run; after detonation a surviving wall leads to a fresh plant on the next decision tick. Visible-threat defense orders (Phase 7): `observe()` calls `_tryDefenseInterrupt`; an `attack`-order registered fighter running an ordinary WorkerRunner run (including during a busy timed action) that personally sees a hostile via `_sees` interrupts its own run with reason `combat:<threatId>` before damage, records `tactic:defense_order` (`reason:visible_threat`, threatId, runId, stepIndex) and `tactic:worker_interrupted`, sets `defending=true`/`pausedWorker=true`/`defenseTargetId`, increments `interruptions` and stats `defenseOrders`. `hold` never triggers it and breach runs keep their own path. When the threat expires the existing resume path calls `worker.resume` on the same run, clears `defending`, records `tactic:defense_resumed` and increments stats `defenseResumes`; `stats` starts with defenseOrders0/defenseResumes0. | `TacticalRuntime`, `SquadBlackboard` |
| `server/agents/missions.js` | Phase 7 complete mission/defence controller (opt-in `runtime.missions` via `room.enableMissions`). `MissionRuntime` owns `missions` and `defenses`: `create(def)` -> `MissionController`, `createDefense(def)` -> `DefenseController`, plus snapshot/list/get accessors and reset. `MissionController` records name/campaign/team/squad, strike-package items, real source chest, objective wall/loot/defenders/loot, status, failureReason/detail, append-only history. Validated `MISSION_TRANSITIONS`: `preparing -> equipping -> [scouting ->] staging -> travel -> [breach ->] assault -> loot -> returning -> depositing -> complete` or `failed` from any live phase. `preparing` polls `BaseManager.readiness()` against actual chest slots (real production-backed package). `equipping` runs real WorkerRunner withdraw/equip scripts, verifies inventories then registers the squad in TacticalRuntime on hold; optional `objective.scout {points,target,radius,botId}` enters `scouting` where snapshots redact target ids (`targetKnown:false`) until a living squad member physically reaches within radius via real `goto` waypoints (`mission:scout_found`, reveals ids, -> staging `target_located`; exhaustion fails target_not_found). `staging`/`travel` use real `goto`; travel goes to `breach` only when a wallUid is authored, otherwise directly to `assault`. `breach` = real tactical breach order + sequential C4; `assault` = attack orders until all defender ids dead; `loot` withdraws authored real chest stacks; `returning` navigates home; `depositing` real deposits and completes only when blue chest holds loot. `_fail` terminal, cancels mission-started runs, holds survivors; reasons include squad loss, missing package, breacher/looter lost, script failure, missing loot/chest, phase_timeout. `onPhase` observer + mission:* events; detached snapshot includes redacted-scout state and live squad/defenders/loot. `DefenseController` states waiting -> arming -> armed (or failed/disbanded): waits for its manager readiness, physically withdraws/equips package with WorkerRunner, registers red defenders in TacticalRuntime at configured `order` (default hold for campaign), calls optional `onArmed` hook, then `alert({reason})` issues real `setSquadOrder(...,'attack')` and records `defense:alert`; snapshots include defender inventory/tool/order/tacticalStatus/defending/stats. | `MissionRuntime`, `MissionController`, `DefenseController`, `MISSION_PHASES`, `MISSION_TRANSITIONS`, `TERMINAL_PHASES`, `normalizeItems` |
| `server/agents/demo.js` | Opt-in `--demo-bots` preview seed: waits for the first living owner `player:state` in a bot-free room, then spawns Blue Scout and Red Runner through the ordinary `room.spawnBot` API. Default-spawn routes use sampled terrain heights; elsewhere uses a foot-elevation fallback ahead of the player. | `spawnDemoBots`, `installDemoBots`, `SPAWN_DEMO`, `nearDefaultSpawn`, `fallbackDemoDefinitions` |
| `shared/game-rules.js` | UMD (`DustRules` browser global / CommonJS export) source of truth for `GRAVITY=25` (shared by the browser player and server bot bodies), item definitions and stack limits, 11 crafting recipes with costs/yields/timeMs, resource total rewards, tool swing timings, and core firearm specs. Loaded before client stages and required by server/config.js and server/agents/actions.js. | `MAX_STACK`, `ITEMS`, `CRAFT_RECIPES`, `RESOURCE_TYPES`, `SWING_CFG`, `GUN_SPECS` |
| `shared/terrain-height.js` | UMD (`DustTerrain` global / CommonJS) exact deterministic island noises, `heightAt`, 320×320 Float32 height lattice and `sampleTerrain`. Loaded before stage01, which consumes it; Node nav tests/arena callers use the same sampler. | `heightAt`, `heightShape`, `sampleTerrain`, `mulberry32`, `makePerlin`, `fbm`, `ridged`, `smoothstep`, `mix`, `SCALE` |
| `server/furnace.js` | Normalizes/clones furnace state and deterministically advances fuel, charcoal, ore smelting, outputs, blocked states. Shared by Room ticks and exported for tests. | `simulateFurnace`, `normalizeFurnaceState`, `cloneFurnaceState`, furnace transfer helpers |
| `server/transport.js` | Minimal RFC6455 frame parser (masked client frames, text/ping/pong/close/fragmentation; uncompressed), `sendFrame`, per-socket Client lifecycle, HTTP upgrade validation and room join. Maintains guest counter; rooms Map is injected by `app.js`. | `sendFrame`, `Client`, `attachWebSocket` |
| `server/room.js` | One room: clients/chat history/world maps; join/leave/broadcast/snapshot; owner state + authoritative vitals/hits; mutation ops for trees/logs/resources/builds/deployables/furnace/door code locks (place/setCode/authorize/unlock/remove/knock)/drops/arrows/backpacks; direct `spawnBot`/`removeBot`/`botFireGun`/`botFireArrow` APIs; shared `fireGunFor`/`launchArrow` paths; 20 Hz tick for bots, furnaces, projectile flight/hits, arrow cleanup, backpack expiry and clock. Phase 7 methods: `enableMissions()`, `createMission(def)` (returns controller), `getMission(id)`, `listMissions()`, `createDefense(def)`, `getDefense(id)`, `listDefenses()` (detached snapshots/controllers). Lethal combat removal (`fireGunFor`/`resolveServerArrowHit`) calls `removeBot(id,{dropItems:true,cause:'combat'})`; `dropBotLoot(rec)` turns every real non-empty inventory stack into ordinary physical `world.drops` records (`{uid,owner,id,count,pos,quat,sleeping:false,stuck:false,arrow:false}`, unique `<botId>:death-<seq>` uids) and broadcasts `drop:add`. Administrative removal/kick does not drop loot. Map-scale terrain walking APIs: `botWalkTo(id, goal, options?)` calls terrainWalker.walk, `botStopWalk(id, reason?)` cancels in place, `botWalkState(id)` returns a detached last/current walk state. Collision feed: op `nav:obstacles` -> `receiveNavObstaclePart(c,msg)` accepts bounded validated v1 chunks (≤16 parts, ≤3000 circles each, ≤48000 total, quantized `[x*10,z*10,ceil(r*100)]`), atomically stores derived in-memory `navObstacles{revision,circles,rawCount,receivedAt,source}` (never persisted; cleared on restore), increments revision on every complete snapshot; `getTerrainObstacleOverlay()` lazily builds/caches the revision overlay via the shared TerrainNavigator. `getNavWorld()` caches a lazily rebuilt layered `NavWorld` keyed by `navWorldSignature` (build/deploy ids+types + door open/lock state), increments `_navWorldRevision`, records `nav:world_built`; cleared by `restoreState` (derived, never persisted). Follow-up 2: `tick()` re-sends a `/navmesh` client snapshot when the world/overlay revision or radius changes, or when the player moved >3.5 m from the focus of the last snapshot (400 ms throttle). | `class Room` |
| `server/commands.js` | Server-side slash-command parser for `chat:send`. `/spawnbot [name]` validates a client look-ray ground target against authoritative view direction, reach, shared terrain plus live structural tops, then calls ordinary `room.spawnBot`; `/help`; private marked Dust feedback and persisted success confirmation. Never echoes slash commands as ordinary chat. Tactical chat commands `/squad [squadId] <attack|hold|retreat>`, `/formation <squadId> <line|column|wedge> [spacing]`, `/role <botId> <leader|follower|flanker>` drive the real TacticalRuntime (orders/formation/role), reply privately, record command events, and refuse cleanly when tactics is not enabled. In-game showcase commands (normal rooms): `/tactics [rifle|bow|patrol]` enables the TacticalRuntime, builds/reuses a local real-terrain nav arena from the validated look-ray target and spawns/registers real squads (rifle: Blue leader+flanker vs Red leader+wing with rifle+64 bullets; bow: Blue Archer+Guard vs Red Scout with bow+24 arrows; patrol: Blue leader+follower with a looping 4-point patrol); `/base [quick|raid]` provisions a real foundation_sq + chest + furnace yard via build:add/deploy:add, stock, workers and a BaseManager (quick: build_plan x1 from wood20; raid: gunpowder x5 -> rifle_ammo x1 `after` chain from sulfur_ore100+wood400+metal10). Phase 7 showcase `/mission [status]`: `status` (no target needed) prints the latest mission status/phase/alive counts/wall/failure; start requires a fresh-room look-ray ground target within 44 m and dry land, rejects an existing mission or active tactical demo, provisions three real foundations + a 3 m wall on the aim point + real blue package chest (rifle2/rifle_bullets24/c4 2) + red loot chest (high_quality_metal5/metal20), spawns empty-handed blue Raid Leader/Raid Breacher and registered red Guard/Watch (rifle+64 bullets, health 90, aim error16/reaction650/retreatHealth0; blue aim3/reaction300/health150/retreatHealth0), creates the no-worker BaseManager gate and MissionController, broadcasts one Dust chat progress line per phase via `onPhase`, and records `command:mission`. Phase 7 completion `/campaign [status]` (`campaignDemoCommand`): fresh-room-only look-ray target command; rejects occupied rooms/bad targets/modes with no side effects; provisions two exactly mirrored real foundation+chest+furnace yards, six real raw ore nodes (metal/sulfur/high_quality_metal x2 each) + two real trees with unique ids, four real workers (`Blue Raider`, `Blue Quartermaster`, `Red Sentinel`, `Red Forgehand`; helpers team neutral) each holding only axe1+pickaxe1, Red chest containing only non-ingredient loot bandage3+berries12. Creates two real BaseManagers: Blue workers [Raider,Quartermaster] bills blue-uzi-bill (uzi1) + blue-ammo-bill (9mm1->9mm_bullets4) with its nodes/tree/furnace; Red [Sentinel,Forgehand] same red-uzi-bill/red-ammo-bill maxAttempts1. Creates Blue MissionController (objective uzi1+9mm_bullets4, open yard no wall, raid `Raid Red base`) whose onPhase callback broadcasts fixed campaign strings and calls defense.alert when entering assault; creates Red DefenceController arming the same produced package on hold; onArmed uses `redManager.addBill({id:'red-reserve-bill',recipeId:'build_plan',count:5})` and tells the operator. Registers records in `room._campaignDemoRecords`, records command:campaign; `/campaign status` reports Blue mission status/phase, both actual chest uzi/9mm counts, both managers' bill statuses, Red defence state + defender tool/tactical/defending state. Client `sendChat` includes campaign in the same strict look-ray target regex. Tests: campaign_unit 13/13. Navigation slice 1 commands: `/walkto [botId] [x z|stop]` (`walkToCommand`) walks a free bot from /spawnbot to the strict look-ray ground target when no coords are given, or explicit world x z; no botId chooses the latest still-alive bot this client spawned (`_extra.spawnedBy`), stop cancels in place; refuses busy WorkerRunner/action/tactical/arena-nav bots and unwalkable/out-of-world/unreachable destinations with clear private messages; success reply includes route cost/waypoint and raw-node counts, A* expanded/ms, bot id, goal, obstacle-aware/terrain-only warning (with synced catalog: "Static collision avoidance ON", circle count/revision, explicit caveat that constructed walls/doors/floors are still unmodelled) and /navstatus hint; records command:walkto. `/navstatus [botId]` (`navStatusCommand`) reports latest owned/specified bot following (goal, remaining m, waypoint index/total, planned cost/nodes/expanded/ms), arrived, cancelled or failed. `/help` lists both. `/spawnbot` now marks `_extra.spawnedBy=client.id` for own-bot selection. Client `sendChat` strict look-ray target regex includes walkto. Slice 1b: `/walkto` start/goal inside an inflated footprint -> private `start_blocked`/`goal_blocked` guidance; success state carries obstacleAware/circles/revision and overlayBuildMs; `/navstatus` walking text shows static collision avoidance count/revision vs terrain-only and live replan/escape counts; every `/navstatus` result ends with `Needs: hunger X.XX/100, water X.XX/100` read from the authoritative bot player so depletion is visible in-game; command:walkto event records obstacle metadata. Slice 2: `/walkto [botId] <x> <z> [storey]` optional 0-based storey; aimed targets pass `target.y` and validation accepts any real floor/foundation/stair-top surface at the point (`structuralSurfaceAt`), not only the topmost slab; success/failure text describes the building-aware route, storey/surface, snapped/adjusted goals, layered building navigation ON/structure revision/gates and `door_locked`/`door_needs_code`/`goal_level_missing`/`structure_too_large` reasons; `/navstatus` shows storey/surface, structure revision, local waypoint counts, opened/closed door counts and an await-door phase; `/help` updated. Client `screenToWalkSurface` (`09-viewmodel-dragdrop.js`, used by `sendChat` for /walkto only) raycasts rendered build tops and falls back to the strict height-field hit. Follow-up: aimed `/walkto` distance limit is `WALKTO_REACH = terrain.WORLD_SIZE` (was mistakenly the 120 m `/spawnbot` `SPAWN_REACH`); `/spawnbot` still 120 m. Follow-up 2: `/navmesh [on|off|toggle] [radius 4..80]` (default 12 m nearby window around the player) sends `{t:"navmesh",on:true,revision,overlayRevision,radius,botId,nodes:[x,y,z,cat...],counts,pointSize}` via `buildNavMeshMessage`/`NavWorld.debugSnapshot`; `navMeshCommand`; `/help` lists it. | `handleChatCommand`, `tacticsDemoCommand`, `baseDemoCommand`, `missionDemoCommand`, `campaignDemoCommand`, `walkToCommand`, `navStatusCommand`, `ensureShowcaseNavigation`, `groundHeightAt`, `readTarget`, `DEFAULT_SPAWN_NAME`, `SPAWN_REACH` |
| `server/persistence.js` | Versioned persistent-state document (`dust-state`, version 2), forward-only migrations, schema/corruption handling, atomic temp+fsync+rename writes, debounced/periodic flush store. Default `.dust/state.json` (ignored); env `DUST_STATE_FILE`/`DUST_STATE_PATH`, `DUST_STATE_DISABLED`, `DUST_SAVE_DEBOUNCE_MS`, `DUST_SAVE_INTERVAL_MS`. Newer-version files are read-only and never overwritten. | `StatePersistence`, `createStatePersistence`, `migrateState`, `atomicWriteJson`, `resolveStatePath`, `STATE_VERSION`, `MIGRATIONS` |
| `server/app.js` | Static file GET/HEAD handler (blocks dotfiles/dbg/node_modules/Microsoft), owns rooms Map, creates HTTP server and upgrades to `transport.attachWebSocket`. Wires persistence: rooms restore lazily, last-leave stashes+flushes instead of wiping, autosave marks dirty, `server.close()` saves, `server.dustShutdown()` gracefully saves/closes. | `createDustServer`, `rooms`, `server.dustPersistence`, `dustStateFile`, `dustSave`, `dustShutdown` |

### Slice A shared activities/mover (landed on master `e55804c`)

`server/agents/activities.js` exports `AgentActivityRuntime` on `runtime.activities`. Ordinary gameplay commands call `room.enableActivities()`, which sets `activities.enabled` and clears `runtime.legacyArena`; calling legacy `room.enableNavigation(...)` explicitly later disables shared mode and installs `runtime.navigation` for old arena probes only. In shared mode `AgentRuntime.tick` ticks `runtime.activities.tickBot` once: the layered `TerrainWalker` advances first, then tactics/worker controllers observe its result or submit the next move/action. WorkerRunner and tactics never tick a walker themselves in shared mode.

`AgentActivityRuntime.chooseApproach` searches ring stances with the real NavWorld/terrain at the target's intended standing height (floors/foundations/terrain), rejects goals whose resolved surface height differs from the requested `standY` by more than 0.06 m, and requires the resolved goal to stay within 0.28 m of the requested standoff ring. That prevents a snapped goal from putting a worker on terrain 0.3 m under a floor or inside furniture/wall it is about to place. `WorkerRunner` shared mode uses `requestMove`, waits on the shared walker, cancels owned movement/leases on interrupt/cancel/remove, and replans from the stopped body on resume. Tactics patrol/callout/cover/retreat/flank/formation movement also goes through the shared mover; cover search uses real layers.

`TerrainWalker` owns per-door leases (owner/token/policy/expiry), FIFO waiters, reserved-door planning and snapshot helpers. See the Slice A README section for the full door/interrupt behaviour. Temporary Slice A `/actdemo`, `/actstatus`, `/actstop` commands were removed after review, along with `dbg/activity_slice_browser.js` and the `actdemo` client routing; `dbg/activity_slice_unit.js` now builds its sandbox hut fixture directly and passes 7/7. The old legacy arena probes remain green and are not a production path.

### Slice B blueprint construction (first physical tools-to-hut loop)

`server/agents/construction.js` exports `ConstructionRuntime`, `fitBlueprintToSite`, `blueprintDemand` and `pointInPoly`. `AgentRuntime.constructions` ticks before bots: for each site it reconciles the ledger against real `world.builds` (owned, exact geometry/height), required deployable slots against real `world.deployables` poses, delivered stock from installed target chests and carried stock from the builder inventory; it then monitors claimed JobBoard jobs and dispatches at most one `type:'construction'`, `planId:'construction:<siteId>'` job through the ordinary WorkerRunner. Work-order kinds: `bootstrap_wood`, `bootstrap_stone`, `bootstrap_craft`, `authorize_cupboard`, `gather`, `craft`, `smelt`, `deliver`, `install_part`, `install_slot`. Dispatch is re-derived each tick from live stock and `ProductionPlanner`, so a reverted/restored/empty state simply reopens the next needed order. Raw gathering happens before any wall/slab is built (only foundations/chest/furnace may exist), so a builder never has to leave a sealed shell; the Tool Cupboard is placed before the bag/door and the builder self-authorizes before any later placement inside its 50 m radius. `room.createConstructionSite/getConstructionSite/describeConstructionSite/stopConstructionSite/resumeConstructionSite` are the room API; sites persist inside `agents.constructions` in `Room.exportState()` and are rebuilt on restore without claims/tasks/paths. `createSite` only accepts v2 bot-eligible blueprints (`validateBotBlueprint`: >= 2 ground tiles, required Sleeping Bag + Tool Cupboard, not the sandbox 1x1 hut). Sites restored from v1/hut saves are `legacy:true`, paused, never dispatched/completed, and `resume` refuses with `legacy_site`.

`shared/game-rules.js` is the one shared source: `BUILD_COSTS` covers every structural kind and `CRAFT_RECIPES` adds `door` (wood 100 + metal 10), `chest` (wood 250) and `small_chest` (wood 100). `ActionRuntime._prepareBuild/_impactBuild` was extended for foundations with optional terrain-checked base height, ground and upper walls (foundation/floor hosts), `floor_sq/tri` (foundation/lower slab or wall-top anchor) and `stairs/l_stairs/u_stairs` (via `base-blueprints.stairDescriptor`, the same 18-tread layout as the generator/client/nav mesh). It consumes the shared cost from physical inventory at impact and revalidates ownership, host existence/type, support, overlaps/occupied edge at both wind-up and impact. `place` now also accepts `door`; the placer's own body is excluded from the entity-overlap check and WorkerRunner walks to a clear ring (`minSelfDist`) when too close to the placement point. `base-blueprints.js` only gained read-only exports (`worldDescriptor`, `stairDescriptor`); `materializeBlueprint` is never called by construction.

`WorkerRunner` `build` steps cover all piece kinds and share `buildLayout(step, host, player)` with the construction preflight. The human placement UI uses the shared manifest/costs through `build:add`/`build:upgrade`; bots remain Wood-only. `server/commands.js` exposes the permanent Slice B surface: `/spawnbot` creates an ordinary idle bot with the standard starter kit (one axe + one pickaxe); `/buildrequest [style] [seed]` assigns the nearest idle existing bot with those tools a generated, terrain-fitted blueprint through normal work orders and never spawns/materialises/stocks; `/buildstatus [siteId]` and `/buildstop [siteId|all]` are permanent inspection/control commands. The client sends strict target + nearby rendered scenery for `/buildrequest`/`/buildstatus` (known raw sites only; no base or materials are stocked). The temporary `/builddemo` auto-spawn sandbox was retired after owner review: it is no longer handled (Unknown command) and `/help` no longer lists it; legacy saved sites with `origin:'builddemo'` still restore. Sources are provisioned client scenery or explicit probe fixture catalogs, not organic discovery. One builder/owner per site; no multi-builder ownership or general stability solver.

**Follow-up (2026-12-22):** `/builddemo` now uses `planBlueprintSite` exactly like `/basegen` (the shared `FOUNDATION_MAX_RELIEF` 4.5 m rule, per-foundation deep skirts, entrance checks, live scene obstacles passed as extra obstacle circles, yaw/anchor search). `ActionRuntime` foundation build accepts the shared top with that relief and sets `bottom = localLow - 0.6`; workers avoid standing in a new foundation, wall or stair footprint and bodies block foundations; wall-edge checks are owner-scoped; failed orders back off. Close-range door/furniture placement has an opt-in in-reach fallback when no clear stance is navigable, and `_impactPlace` pushes the placer out of the new solid with `NavWorld.resolveBody`. Sites persist `sourceCatalog`; `/buildstatus` re-registers only known source rows from the nearby client scene for older saves. `construction_b_unit` 22/22 (adds legacy-refresh B5d, slope/foreign-owner B10, close-range fallback B11); real-Edge `construction_b_browser.js` 5/5; full unit sweep 45/45 exit 0. Required suite was 163/163 before the follow-up and was not rerun after it because the owner's live server held port 8021 (focused affected probes green); see README and the follow-up entry in `todo-progress.md`.

Probes (post-retrofit): `node dbg/construction_b_unit.js` (ALL PASS 25/25); real-Edge `node dbg/construction_b_browser.js` (ALL PASS 7/7, ~5 min real time); new `node dbg/sliceb_retrofit_unit.js` (13/13); `base_blueprints_unit` 43/43; `building_tiers_unit` 38/38; full unit sweep 48/48 (excluding the long construction_b_unit). See README for commands, costs, verification and boundaries.

**Retrofit (2026-12-23, `BASE_GAME_PREREQUISITES_HANDOFF.md` §7).** Slice B now runs on the real base-game starter economy and required package:

- **Ordinary builder kit.** `/spawnbot` creates an ordinary idle bot carrying ONLY the shared starter kit (Rock + Torch; hotbar slots 0/1); `/work` spawns the same kit and mines with the Rock (5 hits, 50% yield); `/buildrequest` requires an existing living bot with Rock + Torch and never grants tools. `/base` and `/campaign` remain production/arms-race showcases but are explicitly labelled **SANDBOX FIXTURE** in their replies and `/help`: they grant their workers free metal axe + pickaxe and are not the construction economy path. `/tactics`/`/mission` are unchanged.
- **Rock -> stone-tool bootstrap.** Before any main material each builder gathers 420 wood with the Rock (17 tree hits at 25/hit = 425) and 200 stone with the Rock (6 stone-node hits = 214), crafts `build_plan` (20 wood), then crafts and equips BOTH Stone Axe and Stone Pickaxe (200 wood + 100 stone each; the plan is crafted before the tools). Only then does the normal planner gather with the stone tools (75% yield): 86 stone-axe tree hits (3195 wood), 4 stone-pickaxe node hits (186 stone) and 3 wild-hemp forages (30 cloth = 3 x 10) for the compact BOM. `site.stats.bootstrap` records rockTreeHits/rockStoneHits/toolsCrafted/toolsEquipped/completedAt; the bootstrap orders are `bootstrap_wood`, `bootstrap_stone`, `bootstrap_craft`. No free axe/pickaxe or metal tool is involved.
- **Tool tiers in the action layer.** `ActionRuntime` gathering uses `shared/game-rules.js` `toolCanHarvest` / `toolSwingInterval` / `toolYieldForHit` (rock 50%, stone 75%, metal 100%; rock 1.4 s tree/log and 2.1 s node; stone axe 0.8 s; stone pickaxe 1.2 s; integer cumulative per-hit schedule; logs 10 / 7 / 5). Wrong-class tools are refused (`wrong_tool`) before any swing/cooldown. `WorkerRunner` has new `pickHemp` and `authorizeCupboard` steps; `gather`/`chopTree` select by the shared eligibility table instead of hard-coded axe/pickaxe.
- **Required package and real cloth.** Every bot blueprint is v2: required slots are the old door(s) + furnace + chest PLUS `sleeping_bag` and `tool_cupboard` (ground-floor foundation/floor host); `blueprintDemand` includes 30 cloth, 1000 wood for the cupboard, both stone tools and `bootstrap`/`harvest` breakdowns (compact BOM: wood 3620, stone 400, cloth 30). Cloth comes from real wild-hemp bushes: the client `/buildrequest`/`/buildstatus` scene now carries `hemp:[{id,x,y,z,radius,scale,yaw,variant}]` (<=64 m, capped 48); the server registers them in `WorldView.hempCatalog` + `world.hemp`, `/buildstatus` refreshes known rows, and `_tryGather` emits `pickHemp` orders. Missing known hemp refuses `/buildrequest` honestly.
- **1x2 bot minimum.** New `compact` style (`compact-bunk-1x2`, 6 m x 3 m: two foundations, 6 perimeter walls incl. the doorway wall, 2 roof slabs, required door, small chest, furnace, Sleeping Bag, Tool Cupboard; explicit poses like the hut with collision/approach/BFS walkability validation). `BOT_STYLES = ['auto','compact','shed','lodge','townhouse','tower']`; `STYLES` keeps `hut` but it is v1 sandbox-only: `/basegen hut` still works, `/buildrequest hut` is refused, and `auto`/downgrade chains fall back to `compact`, never hut. `/buildrequest` defaults to `auto`; `/buildrequest help` lists the bot styles. Generated `shed`/`lodge` (incl. T-shaped lodge; now d>=4) /townhouse/tower carry the two new required slots; the generator's required furniture uses a backtracking tile search and its log says the actual reason. `materializeBlueprint` stamps `authorized: []` on a Tool Cupboard and server-owned name/cooldown on a Sleeping Bag.
- **Tool Cupboard gate + bot self-auth.** Bot `_prepareBuild`/`_impactBuild` and `_preparePlace`/`_impactPlace` call `room._cupboardGate(rec.id, x, z)` (same covering-50 m rule as human ops, no owner bypass). A covering cupboard with the actor not authorized rejects `cupboard_unauthorized`. New action `cupboard_authorize {uid}` is the bot E-equivalent: reach/facing checked, idempotently appends the bot's stable id to `rec.authorized`, broadcasts `cupboard:set {uid, authorized, by: botId}` (same shape as the human `cupboard:set-self` op). `ConstructionRuntime._authDispatch` runs an `authorize_cupboard` order at top priority whenever a covering cupboard exists for the site and the owner is not on the list (after install, after restore, or after a human clears the list). Tool Cupboard placement repeats the human rules (foundation/floor footprint containment, 100 m spacing); Sleeping Bag accepts a foundation/floor host or bare ground; deployable overlap is now an oriented-footprint (OBB) SAT test using shared `DEPLOYABLE_DIMS` so side-by-side bag/cupboard poses are valid.
- **Legacy save honesty.** `BLUEPRINT_VERSION = 2`; v1 blueprints (old generated bases and the 1x1 hut) remain readable by `validateBlueprint` for inspection/restore, but `isBotEligibleBlueprint`/`validateBotBlueprint` reject them. `construction.restoreState` marks such old sites `legacy:true` / `status:'legacy'` / `paused:true`, never completes or dispatches them, `/buildstatus` prints `[LEGACY] ... NOT complete ... resume is refused`, and `resume` returns `legacy_site`.
- **Tests.** `construction_b_unit` covers rock+torch starter, exact bootstrap evidence, 1x1 target refusal, real 10-piece + 5-slot completion (incl. Tool Cupboard + Sleeping Bag + self-auth), BOM totals, hemp/cloth, legacy saves; `sliceb_retrofit_unit` covers tool tiers/logs and the gate/auth/placement rules; `base_blueprints_unit` covers compact/v2/legacy eligibility and `/basegen compact`/hut; `building_tiers_unit`, `activity_slice_unit`, `production_unit`, `actions_unit`, `worker_unit`, `chat_commands_unit`, `work_command_unit`, `showcase_commands_unit`, `campaign_unit` updated for the starter kit/commands. Real-Edge `construction_b_browser.js` runs typed `/spawnbot` -> `/buildrequest compact` to the full package and the walk-out check.


## Adding protocol behavior

1. Add any limit/constant to `server/config.js`.
2. Add pure validation/simulation to the relevant helper (`combat.js`,
   `furnace.js`, `util.js`) so it can be unit-tested and reused.
3. Add the `op` case in `Room.handleOp` (or player-state logic) in `room.js`.
   Broadcast/replay state needed by late joiners through `Room.snapshot()` and
   `welcome`.
4. Add the matching client publisher/handler in
   `client/stages/17-loop-multiplayer.js` (or the owning client stage).
5. Extend a real browser probe under `dbg/` and record results in
   `todo-progress.md`.

## Invariants / gotchas

- Server authoritative: arrow launch derives from owner room state; tick sweeps
  server player volumes and alone decides player damage/embedded drops.
  Legacy `player:hit` ops are ignored. Non-player world stops are deferred to
  the next tick and cannot cancel a player hit.
- Trap-door/owner state: health and hunger/water can only be lowered by owner
  state, never healed except explicit room actions (`player:respawn` reset,
  `player:eat` fixed +5 hunger for a real stored berry); hunger/water persist.
- Door code locks live in the door deployable's replicated `data.lock` (`locked`,
  four-digit `code`, unique authorized client-id list, mount `side`). The room
  validates `lock:code`/`lock:authorize`, unions successful authorizations,
  clears code+authorizations on unlock, and alone applies the 10 damage for a
  wrong code (`lock:zap`) with an authoritative `player:state` broadcast.
- Backpacks: dead-only creation, fresh uid per death, max30 sanitized stacks,
  removed on empty `backpack:set` or `expiresAt` in tick (3,600,000 ms).
- `transport.Client` calls `room.leave` on close; when the last client leaves,
  `Room` clears its timer and invokes its injected `onEmpty(room)` callback so
  the transport/app layer removes it from the rooms Map without Room importing
  transport state.
- `createDustServer` returns a plain Node server with `.dustRooms` for tests.
  The root server exits with a clear message on EADDRINUSE.

## Server-owned bot actors (AI roadmap Phase 1)

- **Identity/replication.** `Room.spawnBot({id?,name,teamId,position,loadout,route?,color?,yaw?,pitch?})`
  registers one `world.players` entry with `isBot:true`, `botId`/`id` (stable),
  `teamId`, and normal public pose/vitals/held `tool`. It is **not** added to
  `clients` and never calls `handleOp`; `room.removeBot(id)` deletes only bot
  entries. Spawn/removal broadcast the ordinary `player:join` / `player:leave`.
  `welcome.players` includes current bots (ready immediately); `snapshot()`
  remains the environment/world-object snapshot as before. `AgentRuntime.tick`
  is called by `Room.tick` and emits only normal `player:state` while a living
  bot moves (or stops); clients need no special avatar path. The roster adds a
  `BOT · team` tag from `isBot`/`teamId`.
- **Scripted movement.** No route = stand at spawn. A route is up to 64 authored
  `[x,y,z]`/`{x,y,z}` fixed points with optional `loop` (default true for
  multi-point routes) and `speed` (default2.4, max12). A tick advances at most
  `speed*min(dt,0.1)`, turns toward the current point, interpolates `y` and
  stops at the last point when non-loop. This intentionally has no terrain
  sampling, collision, doors or nav graph: Phase 1 only walks authored flat
  lanes. Phase 3 navigation replaces/augments this controller.
- **Authoritative combat.** Bots are ordinary targets in `sweepArrowAgainstPlayers`,
  `simulateArrowOnServer`, and `sweepGunRayAgainstPlayers`; human arrows/guns
  can damage/kill them and a bot hit with an arrow owns a real embedded drop.
  Human `gun:fire` and `room.botFireGun(id,{targetId?,weapon?,zone?})` both call
  `fireGunFor(actor,msg)`: one cadence/sequence check, eye ray, target/zone/damage
  decision and `gun:fire`/`player:hit` broadcast. Human `arrow:launch` and
  `room.botFireArrow(id,{targetId?})` both call `launchArrow`, then share the
  Room tick's ballistic/contact simulation. `targetId` only aims at a living
  opponent before firing; bad/missing targets, wrong held tool, dead attackers
  and cadence rejection return clean failures. `room.agents.events` logs recent
  bot spawn/remove/fire/launch activity for debugging.
- **Durable facts.** `Room.exportState().agents` is
  `{nextBotSeq,bots:[...]}`: per-bot stable identity/name/team/color, sanitized
  physical loadout slots and tool, authored route/loop/speed, waypoint index,
  arrow sequence and public player pose/health/death state. No client/socket,
  timer, event log or derived controller cache is stored. Restore validates
  each field, skips bad records and resumes a living walker. `STATE_VERSION`
  is now2: migration `1→2` adds the empty `agents` roster to legacy rooms and
  preserves all existing/unknown data.
- **Verification.** `node dbg/agents_unit.js` (28/28, self-contained) and
  `node dbg/agents_browser.js` (17/17, self-hosted ephemeral server + three
  real Edge pages). Phase1 does not yet add gathering/crafting actions, world
  views, jobs, BaseManager, squads, perception or missions.
- **See them without code.** `node server.js --demo-bots` (also `--bots`,
  `DUST_DEMO_BOTS=1`, or `createDustServer({demoBots:true})`) attaches
  `installDemoBots(room)` to each newly created/restored room. `Room` exposes
  an optional `onPlayerReady(player)` hook called after accepted authoritative
  owner state; the demo callback ignores dead/bot updates, seeds only once
  while `room.agents.bots.size === 0`, and spawns `demo-blue-scout` (blue
  rifle patrol, 3–6 m ahead) and `demo-red-runner` (red axe patrol, slower on
  the right) at the fixed default-spawn lane with ground-fit y values. Any
  first living human elsewhere gets both along their facing direction at
  foot elevation (level-ground fallback, not general navigation). Seeded bots
  are ordinary persistent bots; existing bot rooms are never augmented.
  `node dbg/agents_demo.js` checks this launcher plus its browser rendering
  (15/15). Normal launches remain bot-free.

## Authoritative bot actions (AI roadmap Phase 2)

- **Ownership/direction.** `shared/game-rules.js` is the only copy of item stack limits,
  recipe costs/yields/times, resource total yields, axe/pickaxe swing timing
  and core gun specs. `server/config.js` derives item limits/gun specs from it;
  client stages read `globalThis.DustRules`. The browser/UI presentation stays
  client-side. `ActionRuntime` is the only layer that moves a bot's inventory
  or changes a container/furnace/build for an action, and every effect uses
  existing Room validation/broadcast shapes. Bots still do not have a planner;
  a server script calls `room.botAct(id,type,params)` and polls
  `room.botAction(id)`.
- **Timing/cancellation.** Room→AgentRuntime tick feeds elapsed dt to
  `actions.tick`; each active action has `elapsedMs`, `windupMs`,
  `durationMs`, status/result/reason. Impact is applied once at windup; recovery
  completes at duration. One active action per bot; busy blocks movement and
  bot firing. `room.botCancelAction` before/after impact is clean; craft
  refunds only unconsumed/uncompleted inputs. Death/removal cancels and clears
  swing pose. Cooldowns are start-to-start (axe1 s, pickaxe1.5 s). Rejections:
  `unknown_action/bot`, `dead`, `busy`, `wrong_tool`, `missing_tool`,
  `out_of_range`, `not_facing`, `cooldown`, `bad_target_index`,
  `unknown_resource_type`, `bad_resource_id`, `target_gone`, `no_space`,
  `missing_ingredients`, `unknown_recipe`, `unknown_container`,
  `insufficient_items`, `bad_count/slot`, `slot_occupied`, `unknown_drop`,
  `drop_changed`, `missing_build_plan`, `unsupported_piece`, `invalid_support`,
  `unknown_host`, `bad_edge`, `edge_occupied`, `outside_support`,
  `overhangs_support`, `overlaps_deployable`, `overlaps_entity`, `no_fuel`,
  `not_furnace_fuel_or_ore`, `no_ore_slot`, `no_lock`, `not_locked`,
  `already_locked`, `bad_code`, `wrong_code`, `needs_code`, `locked`.
- **Implemented primitives.**
  - `equip {tool}` → physical pack item becomes held tool after200 ms;
    compatible with Phase1 `botFireGun`/`botFireArrow`.
  - `gather {kind,index|id,nodeType?,point,normal?}` → actual swing animation
    and the normal `tree:hit/log:hit/resource:hit` events; server adds exact
    physical yield into bot inventory. Tree/log/shared resource math. Static
    scenery geometry remains client-side: the trusted server script supplies
    the in-world hit point/id/type; eye reach4 m and horizontal facing60° are
    checked, but there is no server terrain/trimesh raycast yet.
  - `craft {recipe}` → shared recipe cost consumed early, real output granted
    at duration (5000 ms now), cancellation refunds exact inputs.
  - `deposit/withdraw {uid,itemId,count?,slot?}` → real chest/small-chest grid
    items only, actual stack split/merge, `chest:set`; `pickup {uid}` takes one
    whole ground drop and broadcasts `drop:remove`.
  - `build {piece:'foundation_sq'|'foundation_tri',x,z,yaw}` or wall/window/
    doorway `{piece,hostUid,edge}` → real `build:add` descriptors matching the
    existing client builder, numeric `nextBuildNid` stable across restore.
    `place {type:'chest'|'small_chest'|'furnace'|'door',hostUid,x?,z?,yaw?}` →
    consumes the item, validates host slab, footprint/clearance/entities,
    reserves unique deploy nid and emits `deploy:add` with normalized state.
    Foundation elevation uses the bot's authoritative foot y +0.3 on flat/gentle
    slopes; floor/stairs geometry placement is not implemented yet.
  - `lock_door {uid,code,side?}`, `authorize_door {uid,code}`,
    `unlock_door {uid}`, `open_door {uid,open?}` → real code-lock hardware
    consuming `code_lock`, authorization list, wrong-code zap, lock gating and
    replicated door/lock state.
  - `load_furnace {uid,itemId,count?,slot?}`, `operate_furnace {uid,on}`,
    `unload_furnace {uid,itemId?,count?}` → move physical fuel/ore/output
    stacks between pack and normalized furnace state, emit `furnace:set`; the
    normal room tick performs chemistry. Taking/putting arbitrary items into a
    furnace or depositing directly into death backpacks is not in this phase.
  - Fire/arrow remain Phase1 shared authoritative `fireGunFor`/`launchArrow`
    paths; physical bot magazines/reserve-arrow consumption and breach charges
    are not implemented (the game has no explosive item).
- **Physical inventory/durability.** Bot `rec.inventory` aliases its 30-slot
  `loadout.items`; every yield/cost/refund/withdraw/deposit/pickup changes
  those real stacks and is exported through `loadout.items` in the existing
  `agents` state. `nextBuildNid`,`nextDeployNid` are durable; restored rooms
  scan existing bot-owned uids to avoid reuse with older saves. Active actions
  and cooldowns are deliberately ephemeral. No socket/fake op or direct
  `setHealth/addItem` shortcut is introduced.
- **Probes.** `node dbg/actions_unit.js` 60/60 deterministic full chain;
  `SHOT=1 node dbg/actions_browser.js` 27/27 real Edge observer/test. The
  browser probe picks actual deterministic tree/stone/metal instances from
  the client, runs real-time actions (harness relocates the bot between
  stations because navigation is Phase3), checks rendered decals/swing/sparks,
  built geometry, chest rows, lock model and heated furnace output, all with
  zero browser errors. Only the self-hosted ephemeral server is used.

## Server-side navigation (AI roadmap Phase 3, small arena/prefab slice)

- **Terrain/shared data.** `shared/terrain-height.js` is the original deterministic noise and
  island height formula now shared by the browser stage01 and Node. It also
  builds the same 320×320 Float32 height lattice + triangle interpolation.
  Browser probe checks exact parity at multiple positions, including the known
  spawn (`96.45082128691251`) and distant terrain. No Node dependency on Three.
- **Opt-in runtime/API.** `room.enableNavigation(options)` creates
  `NavigationRuntime` at `room.navigation` / `room.agents.navigation` and bakes
  `NavigationMesh` from `{bounds,cell,heightAt,obstacles,maxSlope,maxSlideSlope,
  agentRadius,gates,barriers}`. `room.botNavigateTo(id,goal,{speed})`,
  `room.botNavigation(id)`, `room.botStopNavigation(id,reason)` are wrappers;
  `mesh.findPath(start,goal,{actorId})`, `mesh.setDoor`, `mesh.addWall`,
  `mesh.removeWall`, `mesh.steerMove` are available to server scripts/tests.
  `AgentRuntime.tick` calls `navigation.tickBot(rec,dt)` after actions/busy
  checks; active navigation supersedes the Phase1 fixed route while it runs
  (a fixed route can resume after arrival). Action pause is respected. Navigation
  events (`nav:planned/replanned/arrived/failed/blocked/cancelled`) join the
  bounded `room.agents.events` log. Nothing derived is exported by Room save.
- **Mesh/directed capabilities.** Small internal lattice triangles are CCW convex
  polygons (`t:ix:iz:a/b`) with an exact plane and height sampling. Static
  obstacle circles (authored rocks/trees, optional height band fields) remove
  incident triangles using `radius+0.85*agentRadius`, including vertices, to
  keep funnel corners outside the obstacle. Triangles over `maxSlope` up to
  `maxSlideSlope` get `grade:'slide'`; walk links are bidirectional, slide
  links only allowed toward lower centroid height. Beyond slide limit omitted.
  Each shared edge creates two directed links with left/right portal vertices
  from CCW winding and geometric cost (slide factor1.12, gate surcharge.08).
- **Search/funnel/steering.** `findPath` snaps start/goal into triangles
  (`startSnap>=cell`, `goalSnap=.3` default), picks nearest centroid among
  containing boundary triangles, runs geometric A*, returns `goal_blocked`,
  `no_start_polygon`, `unreachable`, or `door_blocked` with `blockedGates`
  (diagnosed by relaxing gates only), then Mononen funnel. Collinear/repeated
  corners collapse. Wall-corner waypoints within barrier clearance inflate
  outward by radius/sin(half-angle); candidates that would cross a hard/closed
  barrier are discarded. Path state holds goal/speed/waypoints/index/revision,
  not serialized. Following uses `Room` dt (bounded in AgentRuntime), speed,
  `heightAt` every step, `player:state`; arrival exact goal/stop. Local circle
  push-out includes static obstacles and alive bodies (vertical band2.1m);
  proposed segment hitting a hard wall/closed gate refuses, pushed-off-mesh
  occupancy stops for replan. No occupancy reservation/priority solver yet.
- **Dynamic barriers/gates.** Wall segments have zero-width line plus clearance
  band for centroid-link crossing; `refreshLinks` changes only status/cost and
  bumps revision. `lastBarrierUpdate={op,id,linksChanged,revision}`. Baked
  polygons/generation/refcounts never rebuilt by door/wall state changes.
  Door segments with `gateId` gate only proper crossings: allowed iff `open`
  and either unlocked or `authorized` contains actor id. `setDoor` permission
  changes bump revision only. Active navigation on old revision replans on
  next tick from actual position; failure stops moving and records
  `nav:blocked`. `addWall/removeWall` limit changes to local links; restore is
  supported. This prefab wall/gate layer is authored nav geometry, not a
  general automatic overlay of every live `world.builds` piece.
- **Verification.** `node dbg/navigation_unit.js` 33/33, no browser/server;
  `node dbg/navigation_browser.js` 8/8 self-hosted real Edge on real nearby
  terrain/tree colliders; SHOT writes the inspected bot mid-stride image. See
  root README Phase3 section for the acceptance matrix and scope limits:
  single-level arena/prefab only, no whole-island auto-bake or floor/stair
  dynamic overlays yet; no planner/jobs/world-view yet.

## Chat commands (`/spawnbot`, `/work`, `/help`)

- **Transport/client.** `chat:send` remains the single op. In
  `client/stages/17-loop-multiplayer.js`, `MP.sendChat(text)` detects a leading
  `/spawnbot` ignoring case and runs `screenToGround(centerX,centerY,{strict:true})`
  (stage09's existing ray march/bisection) to get a real look-ray hit. It adds
  `target:[x,y,z]` rounded to four decimals to the op only for `/spawnbot`.
  `strict` returns null for sky/out-of-world instead of the legacy build-aim
  fallback, so no target is sent and the server replies with an aiming hint.
  `/work` uses the same strict hit and also attaches `scene:{resources:[...],
  trees:[...]}`: at most24 actual live client-rendered nearby ore rows within
  22 m of the hit and64 actual trees within42 m. These are bounded
  deterministic scenery observations for the local sandbox camp; no inventory
  or arbitrary server state is sent.
  `sendChatMessage` still closes chat with Enter; normal non-slash messages
  are byte-for-byte ordinary text. `addChatMessage` records `system:true` and
  gives those lines a blue-tinted style; system history round-trips through
  chatLog/welcome. Input placeholder advertises `/work [name]`.
- **Routing/parsing.** `Room` requires `server/commands.js`. On non-empty
  chat text starting with `/`, `handleChatCommand(this,c,text,msg)` runs and
  returns without ordinary chat log/broadcast. Command names are
  case-insensitive; whitespace separates optional rest-of-line argument.
  `/spawnbot` defaults name to Scout or uses `cleanText(args,18,'Scout')`;
  `/help` tells only requester. Unknown/malformed commands get a private
  `/work` defaults name to Miner or uses cleanText rest-of-line; `/help` lists
  all three. Unknown/malformed commands get a private `Unknown command... Try
  /help.`. No other command is implemented.
- **Target/elevation validation.** Payload `target` accepts `[x,y,z]` or
  `{x,y,z}` finite values. Server reconstructs eye=`player +1.7` and look
  vector from authoritative `headYaw`,`pitch`; normalized direction dot must be
  ≥0.97 (within ~14°), distance≤`SPAWN_REACH=120 m`. `groundHeightAt(room,x,z)`
  takes `shared/terrain-height.sampleTerrain` then raises it to any containing
  live `world.builds` piece's `d.top`/`maxY`. Target reported y must be within
  `GROUND_TOLERANCE=0.22 m` of that standing surface and >water level0. This
  rejects floating points/inside slabs/sky. It is not a general visible-mesh
  raycast: trees/walls don't stop the client ray; a build's authored walkable
  top is accepted as floor. Underwater, dead senders, stale off-view and the
  existing64-bot limit get private reasons; no `nextBotSeq` increment on
  rejected commands.
- **Spawn/feedback/durability.** Success calls `room.spawnBot({name,teamId:'blue',
  position:[target.x,groundY,target.z], yaw facing sender, loadout:{tool:'rock', items: starterInventory()}})`
  (the ordinary Rock + Torch starter kit only — no free axe/pickaxe)
  through ordinary authoritative actor path (id bot-N, no Client). It records
  `command:spawnbot` in agents.events and broadcasts one chat-shaped system
  record `{from:'server',name:'Dust',color:'#8fd5ff',system:true,text:'Spawned
  ...'}`; the confirmation alone is appended to bounded chatLog. Other
  players' clients see the normal player:join and avatar/roster. Spawned bots
  are standing, persistent like any spawnBot actor and have no auto planner
  route. Slash commands are operator-only (`/operator list|grant|revoke`;
  host-local connections auto-grant, explicit grants persist; the reply is a
  private system message). `/work` below is the other world-mutating
  sandbox command.
- **Probes.** `node dbg/chat_commands_unit.js` 17/17; two-page real
  `SHOT=1 node dbg/chat_commands_browser.js` 10/10. See root README for cases
  and inspected screenshot. Isolate probes from user servers (self-host/no disk
  in browser test; unit uses in-memory Room).
- **`/work [name]` demo camp.** `workerCommand` validates the same target/view/
  reach/surface, requires an ore node within`WORK_ORE_RADIUS=18 m`, registers
  valid ore rows in `worldView.addResource` and nearby tree rows via
  `addTree`. With no existing `room._workerCamp` and no custom navigation, it
  computes square bounds around target+nearest ore with10m pad and calls
  `room.enableNavigation({bounds,cell:1,heightAt:terrain.sampleTerrain,
  obstacles:real ore rows+nearby real tree circles,agentRadius:.36,maxSlope:1,
  maxSlideSlope:1.8})`. It chooses a clear yard2.15m from spawn opposite the
  ore (rotating if colliding), creates a real owner `worker-camp-N` foundation
  descriptor top=yardTerrain+.3/bottom-.6 and real48-slot chest at its top,
  puts both in authoritative maps and broadcasts normal `build:add`/
  `deploy:add`. This is a provisioned sandbox fixture, not a crafted cost-free
  survival rule outside this command. Both real browser clients render it.
  It then spawns ordinary blue bot via `spawnBot` at target terrain with the
  Rock + Torch starter kit and calls `botRunScript` with name`<type> work loop`, speed2.5,
  steps equip rock→gather nearest unassigned live ore for`WORK_HITS=5` rock
  hits (50% yield; e.g. sulfur 53 ore instead of the metal pickaxe's 107)→
  goto target→deposit primary reward (first reward key from DustRules) into
  the yard chest. Success confirms publicly/logs Dust system line and records
  `command:work`; typed slash never enters normal chat. Only camp node IDs
  assigned to running/interrupted workers are excluded for later `/work`.
  Reuse in same bounds at another unoccupied open patch keeps same nav runtime/
  generation and same chest/foundation; the exact occupied yard stop is refused
  privately. Different location returns a fresh-room hint; a custom existing
  navigation arena is not replaced. `/work` never modifies a previously
  supplied `spawnbot` actor. Camp runtime descriptor is not persisted; the
  provisioned world fixtures are ordinary durable records if the room saves.
- **Interactive HUD client.** `WorkerRunner._summary` is the bounded progress
  projection and `_publish` broadcasts `{t:'worker:task',task}` on every forced
  transition or≤180ms action-clock throttle during moving; values include
  current step/type/tool/id/hits/gains/distance/count/cycle and final result,
  never full runner internals. Room.welcome includes `tasks:listTasks()` for
  live bots. Client S.tasks handles `worker:task`, resets from welcome, clears
  on player:leave and exposes `MP.botTasks`. `renderWorkerHud` updates
  `#worker-hud` below multiplayer roster: blue WORKING, amber PAUSED, green
  DONE, red STALLED/CANCELLED cards with name/swatch, activity text, progress
  fill, hits/gains/meta; `textContent` only for dynamic data. It is populated
  for any worker run, including script API calls. `/work` specific behavior is
  only provision/spawn/plan. Probes: `node dbg/work_command_unit.js`11/11;
  `SHOT=1 node dbg/work_chat_browser.js`7/7 real browser. Screenshots inspected
  `agents_worker_hud_gathering.png`/`agents_worker_hud_complete.png`.

## World view, perception and worker action runner (AI roadmap Phase 4)

- **Attachment/API.** Every `AgentRuntime` constructs `worldView` (also assigned
  `room.worldView`) and `worker` (`room.agents.worker`). `room.enableWorldView(
  options)` configures the one view and returns it; `room.botRunScript`,
  `botTask`, `botInterruptTask`, `botResumeTask`, `botCancelTask` are thin
  wrappers around the runner. Nothing needs enabling for a read-only default
  view, and no transport/client op was added. Worker is an explicit script
  executor, not a planner/job board. Every transition broadcasts a transient
  `worker:task` HUD projection as described above.
- **WorldView facts.** `server/agents/world-view.js` keeps validated static
  catalog Maps (`addResource`, `addResources`, `addTree`, `addTrees`) separate
  from live authoritative maps. `resourceState(id)` projects world.resources
  health/hitsTaken/alive over full `RESOURCE_NODE_HITS`, type/rewards from
  shared rules; `treeState(index)` projects world.trees health/state over
  CHOP_HITS. Catalog raw health/alive is never trusted as dynamic truth.
  `snapshot(actorId,{radius,includeStale,...})` clones fresh
  `resources/trees/containers/stations/doors/players/enemies/allies` with
  distance, `observedAt`, `ageMs`, visible/stale/freshness, plus numeric/ISO
  time, radius/memoryMs/revision/counts. Category helpers refresh through the
  same snapshot. Returning plain JSON-cloned values means no caller can mutate
  an inventory slot, furnace nested state or other world record.
- **Containers/stations/doors.** Real chests/small_chests from
  world.deployables become `containers` with occupied slot/id/count tuples,
  used/capacity and last update revision (not a copy of the live array).
  Furnaces become `stations` with `furnace.cloneFurnaceState`; doors expose
  open, locked, requester-specific authorized/access without code or lock
  internals. Checks/fuel are not treated as standing surface here.
- **LOS/memory.** `observe(actorId,{x,y,z},range[,{ignoreOccluder}])` computes
  distance from observer eye `y+ARROW_EYE_HEIGHT` to target and
  `_lineBlock`: sample `heightAt` along the 3D ray (<=180 samples, 0.65m);
  opaque real built wall/wall_window rectangles in local XZ slab + vertical
  band; closed real door leaf rectangles along yaw; optional server
  `occluders:[{id,a:[x,z],b:[x,z],minY,maxY}]`; doorway walls themselves are
  skipped because the actual leaf supplies occlusion. A door may see itself
  without being hidden by its own leaf. `lineOfSight` max-range convenience;
  `canSee` boolean. Fresh hits update per-actor memory keyed entity;
  `snapshot includeStale:true` adds only not-currently-fresh remembered copies
  with prior timestamps/ages/values and visiblefalse/stale; `recall` never
  refreshes and marks remembered. Expired age>memoryMs pruned; `forget/resetMemory`.
  Terrain and occlusion are deterministic; no randomness.
- **Runner states.** `WorkerRunner.start` validates a 1..64-step script
  (`goto`, `equip`, `gather`, `deposit`, `openDoor`, generic `action` for the
  Phase2 primitive allowlist). Options speed/name/repeats1..1000. Run row:
  id `worker-N`, botId/name,status,reason,stepIndex,cycle,repeats,
  cyclesCompleted,speed,startedAt/endedAt,interruptions/canResume/result and
  per-step status/start/end/attempts/reason/result. `get()` is a deep copy;
  active/transient state never included in `agents.exportState()`.
  `AgentRuntime.tick`: actions.tick first; syncDoorGates; dead bots get a
  worker tick to fail dead; action-busy bots pause; else worker.tickBot owns
  its bot while running/interrupted and calls nav.tickBot itself for movement.
  Finished runner stops owning so a fixed route/default behavior can resume.
- **Execution.** `equip` starts real `equip` action. Ore `gather` resolves
  catalog + live state each tick (so external disappearance aborts at once),
  requires real held pickaxe and inventory, picks a reachable real standing
  position via mesh.findPath among rings around the node (already-in-reach may
  skip nav), aims via room.botAimAt, then uses real `gather kind:'resource'`
  actions; world clock cooldown waits, never synthetic timeout. Natural last
  hit completes depleted; preexisting dead→target_gone. Result exact gained.
  `deposit`/`openDoor` likewise auto-approach using real Phase2 reaches, aim
  and start real transfer/open_door. `goto` uses Room navigation. Generic
  `action` starts the named Phase2 primitive with caller params. No direct
  inventory, world-map, position or furnace writes exist in worker.js.
  `container_full` mapping for deposit no_space; wrong tool/no navigation/
  unknown resource/target gone/locked/out of range etc terminal with details.
- **Interrupt/resume.** `interrupt(id,reason,{resume})` records interruption,
  cancels worker-owned ActionRuntime action and NavigationRuntime path,
  broadcasts idle pose, keeps ctx/current step. Before impact cancel fully
  refunds/keeps craft or simply doesn't hit; if gather was in recovery after
  impact it records the actual gained result once in ctx.gatherDone; deposit/
  openDoor/equip/generic committed impact result saved as ctx.committed for
  resume. Resume flips running with lastInterruptReason; approach/nav continues
  from actual pose. `cancel` terminal; AgentRuntime.remove cancels reason
  removed; death in tick fails dead. Stats/events `worker:started`,
  `worker:step_started/done/failed`, `interrupted/resumed/completed/failed/
  cancelled/cycle_done`. Event data uses `stepType` so it cannot overwrite the
  runtime event `type`. `reset()` in AgentRuntime.restore clears memory/active
  runs while catalog config remains.
- **Door linkage.** NavigationMesh gates now retain optional `doorUid` on
  initial setDoor. `syncDoorGates(room)` (called each AgentRuntime.tick after
  actions, and after runner openDoor completion) matches actual
  world.deployables door records and calls mesh.setDoor with actual open,
  locked, authorized. Missing/non-door closes linked gate. Edge revision only;
  no geometry rebuild. Unlinked synthetic gates are untouched. This is explicit
  opt-in integration, not auto-created navigation from every Phase2 door.
- **Tests.** `node dbg/world_view_unit.js` 22/22; `node dbg/worker_unit.js`
  31/31; `SHOT=1 node dbg/worker_browser.js` 12/12 with two inspected images.
  Scope limits are in root README Phase4 section: script runner only, single
  worker, no Phase5 job/priority/reservation or BaseManager, no server-wide
  procedural resource catalog generator, no specialized tree/log worker step,
  no general transparent-window/foliage LOS.

## Firearm server notes

- `server/config.js` exports `GUN_SPECS`: Rifle magazine16, 300 ms spacing,
  semi-automatic, body20/headshot50; Uzi magazine30, 100 ms spacing, automatic,
  body14/headshot25. Both use an authoritative 180 m range.
- `server/combat.js` adds exact ray/cylinder entry math
  (`rayCylinderEntry`, `rayGunHitPlayer`, `sweepGunRayAgainstPlayers`) using the
  same broad lower body, narrow neck and separate upper head volumes as arrows.
- `Room.handleOp` handles `gun:fire`. Only the fire request and sequence are
  accepted: the owner must be alive, the authoritative `tool` must equal the
  requested gun, the sequence must increase and the weapon cadence is
  rate-limited. The room derives its own eye ray from the owner's just-synced
  position, `headYaw` and `pitch`, picks the nearest living other player and
  zone itself, applies the configured fixed damage (clamped at zero) and
  broadcasts `player:hit` with `weapon`, `shotId`, `point` and `dir`. Named
  targets/zones/damage in a client payload are ignored. A client world-contact
  estimate (`blockedAt`) may only cap the ray's range, never invent a hit or add
  damage. Gun hits reuse the arrow blood-event shape; the bow-only
  `ARROW_HIT_STATS` are not touched.
- `sanitizeInventory` / `cleanDrop` accept digits in item ids so `9mm_bullets`
  survives death backpacks, looting and throwing. Ammunition still uses the
  generic MAX_STACK inventory sanitizer bound; the stricter 128 per UI stack is
  enforced by the client `ITEMS` catalog.
- `gun:fire` is also broadcast to every client (including the shooter echo;
  the shooter ignores remote feedback from it and only uses it to confirm
  local landing sparks) after the cadence/sequence checks and before any
  `player:hit`. Clean misses therefore generate the same replicated event as
  hits. Public fields are `attacker`, `weapon`, `shotId`, authoritative eye
  `origin`, unit `dir`, `maxRange`, `end` (hit point when a player is hit,
  otherwise origin + dir × usable range), `hit`, `hitPoint`, `worldHit` and
  `at`. `worldHit` is true only for a miss stopped by finite measured world
  geometry; range/sky misses are false. Target
  health, zone and damage are still only changed/sent for a real ray hit.
  Observers use this event for the remote avatar's world recoil, muzzle flash,
  WAV playback/distance filtering, white tracer and world-landing sparks at
  `hitPoint`/`end` when `hit || worldHit`; late joiners only need
  the existing `tool` field in player state to see a gun held.
- The supplied `rifle.wav` and `uzi.wav` are ordinary static files
  (`MIME['.wav'] = 'audio/wav'`), tracked at the project root and fetched by the
  client audio engine; the server performs no audio processing. Audio
  distance calculation is done by each observer from its camera position to
  the authoritative shot origin broadcast in `gun:fire`.

## Verification

Start `node server.js` (default8021) and run probes from root `README.md`.
`require('./server.js')` also gives `Room` for deterministic non-network tick
tests (see `dbg/task26_death_backpack.js` backpack expiry checks).

## Persistent dynamic state (todo item 4)

- **Document/lifecycle.** `StatePersistence` loads `.dust/state.json` (or the
  configured path) into `{format:'dust-state',version:2,savedAt,rooms}`. The
  static map is not stored. `Room.exportState()` collects every dynamic
  collection: clock, trees/logs/resources damage/felled state, builds,
  deployables (door lock/open, ladder data, furnace state, chest/small-chest
  `state.items`), drops, stuck/in-flight arrows, backpacks (absolute expiry),
  chat, token-keyed profiles and the durable `agents` bot roster (version2).
  `Room.restoreState()` accepts the saved shape
  tolerantly, fills defaults, skips malformed entries and preserves unknown
  fields; chest state uses `normalizeChestState`/`cloneChestState`.
- **Profiles.** `?player=<opaque token>` selects an identity. New tokens get a
  profile; returning tokens resume id/name/color/pose/vitals/inventory/
  selected hotbar/gun magazines/bow chamber. Online duplicates get a fresh
  token/id. Dead profiles restore as dead with empty inventory; respawn
  defaults overwrite the saved loadout. Profile cap 500/room, oldest offline
  pruned. The room no longer wipes `main` on empty: it stashes and flushes the
  snapshot, then hydrates on next join (same process or after restart).
- **Durability/options.** Mutations call `onChange` -> mark dirty; debounce
  save default500ms, periodic default15000ms, urgent leave immediate flush.
  Atomic `atomicWriteJson` writes a same-directory temp+fsync+rename.
  `server.close()` flushes synchronously before closing clients; CLI SIGINT/
  SIGTERM/SIGBREAK call `dustShutdown()` and exit0 after final flush.
  `DUST_STATE_DISABLED=1` disables disk state. `createDustServer({stateFile,
  autosaveMs,debounceMs,persistence:false|store})` supports isolated tests.
- **Deleting/corruption/future files.** Missing file => fresh; corrupt file
  ignored (logged) then replaced on next save, no backup resurrection. State
  deletion followed by restart wipes all dynamic data and the auto-
  reconnecting client wipes its old local character rather than re-uploading.
  A newer `STATE_VERSION` is never overwritten; server runs memory-only.
  To add future dynamic state: bump `STATE_VERSION`, add next `MIGRATIONS`
  step and extend `Room.exportState/restoreState` with defaults/unknown-field
  preservation. The file contains bearer tokens and plaintext lock codes;
  `.dust/` is git-ignored and a dot-directory blocked from static serving.
- **Verification probes.** `node dbg/persistence_unit.js` 25/25 (pure/WS/CLI
  crash tests in temp dirs); `node dbg/persistence_browser.js` 13/13 (spawns
  its own isolated server port8157 + temporary state file, real browser
  restart/reload/deletion tests). Both passed on merged primary with chests
  and crafting present. Required regression probes should use a fresh temp
  `DUST_STATE_FILE` per suite run (or `DUST_STATE_DISABLED=1` for
  regression-only runs).

## 2026-12-22 building tiers / hammer upgrade changes (feature/building-tiers)

`shared/building-pieces.js` is now required by `server/room.js`, `server/commands.js`, `server/base-blueprints.js`, and `server/agents/{actions,construction,worker,base-manager,nav-world,terrain-navigation,world-view,tactics}.js`; it is the authoritative manifest for piece ids/multipliers, tier base costs/C4 thresholds and door-family predicates. `shared/game-rules.js` dropped `BUILD_COSTS`, `C4_BUILD_DAMAGE` and `C4_DOOR_DAMAGE`; `server/config.js` no longer re-exports the global C4 constants.

- `handleOp('build:add')`: validates manifest piece, placement/support shape, reusable build_plan in `c.profile.inventory`, and the Wood-tier cost; atomically deducts raw resources and sends the owner `inventory:set` (reason build:add, uid, cost) with the broadcast `build:add` including `tier:'wood'`. Rejections send `{t:'build:rejected',op,uid,nid,reason}`. Existing unit/browser probes that used build:add as free fixtures were updated to grant/sync real resources and send valid descriptors.
- `handleOp('build:upgrade')`: validates structural manifest piece, higher tier, Hammer in inventory, reach (8+0.5), AABB line of sight against other builds, full destination cost; mutates the same record (`tier`, `c4Damage=0`), broadcasts `{t:'build:tier',uid,tier,by}`, sends owner `inventory:set` reason build:upgrade, or `{t:'build:upgrade:rejected',uid,tier,reason}`. `navWorldSignature` is tier-independent; NavWorld instance/revision unchanged. Export/restore normalizes missing `tier` to `wood`, preserves c4Damage.
- `detonateC4` uses `buildC4Hits(b.tier)` for structural accumulation in `c4Damage`, and `doorC4Hits(d.type)` + per-door `c4Damage` for deployable doors. `c4:arm`, `door:set`, locks, deploy:add/restore and all server door predicates use `isDoorType`/`DOOR_TYPES`.
- `base-blueprints.js` derives PIECE_TYPES from the manifest; materialized records get `tier:'wood'`. `agent/actions.js` costs `_buildMissing`/impact via `pieces.buildCost(piece,'wood')`, bot build records carry tier wood; construction ledger door slots accept any door family (bots still craft/install `door`), sites gain persisted `origin`/`temporary`/`requestedBy`.
- `/buildrequest [style] [seed]` is the permanent construction request (`prepareBlueprintCommand` / `buildRequestCommand`): it refuses early if no living existing bot with axe+pickaxe is free (no spawn/equip), prefers an idle bot then nearest, creates a non-temporary `origin:'buildrequest'` site through ConstructionRuntime/JobBoard/WorkerRunner, and never materialises or stocks anything. `/buildstatus`/`/buildstop` are permanent controls; `/buildstatus` prefers `_lastConstructionSiteId` then the latest site. Client `sendChat` strict target/scene routing covers `/buildrequest` and `/buildstatus`. Temporary `/builddemo` auto-spawn is retired; legacy saved sites still restore.
- Nav/worker robustness fixes surfaced by the all-Wood ordering: door gates that leave the doorway and turn parallel to the door plane get a synthetic clear waypoint CLOSE_MARGIN along the path (when the goal is farther than 3 m) so the walker closes the door it opened instead of leaving it open; `activities.chooseApproach` now rejects planned goal stances where `world.resolveBody` reports a body collision (e.g. grazing a closed door), choosing the next ring/angle; `terrain-navigation` records diagnostic x/y/z/gate/index fields on `nav:door_close_skipped`. These are covered by construction_b_unit B4/B7/B8 (townhouse may record up to 5 recovered approach retries but all 71 pieces complete with every order accounted for).
- Owner-feedback 2026-12-23: `buildLocalGraph` now keeps operable closed door panels as clearance blockers and adds explicit opposite-side crossing edges through the real doorway (sampled clear of wall/furniture blockers). Open doors reserved by another bot are treated the same way until handoff, and the graph cache key includes open/reserved state, so a door opened/closed by a holder cannot leave a queued waiter on a stale clearance pose. Only crossing edges trigger the existing gate/open-close path; ordinary interior routes can no longer use nodes that graze the panel. `generateHutBlueprint` moves the small chest to x=0.84 and furnace to x=-0.90: the old 0.61 m gap failed the 0.28 m nav clearance and sealed the back strip, while the new 0.78 m center aisle keeps the 1x1 hut one connected room after both pieces are placed. `validateSingleRoomHut` accepts the exact legacy poses too, so pre-fix saved hut blueprints and construction sites still validate/restore. This fixes the hut furnace-placement collision/replan loop and sealed-pocket trap (`nav_interior_unit` I2b/I2c, `activity_slice_unit` A2 two-worker queue, real `construction_b_browser` B5 walk-out).

## 2026-12-23 base-game prerequisites + Slice A/B retrofit (branch `feature/base-game-prerequisites`)

### Identity, operators, rename

- `server/operators.js` (new, pure) — `normalizeAddress` (IPv4-mapped IPv6 / zone ids), `isLoopbackAddress`, `localHostAddresses()` (loopback + `os.networkInterfaces()`), `isHostLocalAddress(remote, addresses?)`. `transport.attachWebSocket` captures the real socket `remoteAddress` into `Client.remoteAddress`; missing/empty addresses are **not** host-local.
- `Room.attachProfile` derives the operator default from the connection address for every profile without an explicit decision: new host-local profiles (first tab, extra host tabs) get `operator:true`, remote players `operator:false`. `profile.operatorExplicit=true` (set by `/operator grant|revoke` via `Room.setOperator`) is authoritative and survives reconnect/default logic. Profile fields `operator` / `operatorExplicit` persist (export/restore); `welcome.you.operator`; `operator:changed` broadcast. `Room.isOperator(ref)`, `Room.operatorList()`.
- `server/commands.js`: `handleChatCommand` gates **every** slash command (after the leading `/`, before parsing/any side effect) on `room.isOperator(client)` — regular players receive a private system “Operators only…” chat line (not logged in `chatLog`). New `/operator list | grant <playerId> | revoke <playerId>` (any operator may grant/revoke any player; stable IDs shown with names). Help updated.
- Ops: `player:rename {name}` → trims/strips control chars, 1–18 chars, duplicate names allowed; updates `profile.player.name`/`client.name`, broadcasts `{t:'player:renamed', id, name}`; rejection `{t:'player:rename:rejected', reason, message}`. A returning profile no longer lets `?name=` override its saved/renamed name (`?name=` names new characters only).
- `player:torch {lit}`: validated against `p.tool==='torch'` + an authoritative torch in the profile inventory; sets `p.torchLit`, broadcasts `{t:'player:torch', id, lit}`. `player:state` also carries/validates `torchLit` (forced off whenever the held tool is not `torch`, dead, or after respawn).

### Starter kit, respawn and state migration

- `shared/game-rules.js` exports `STARTER_KIT`, `STARTER_KIT_REVISION` (1), `STARTER_HOTBAR_START` (24) and `starterInventory()` (6×5 kit: Rock at 24, Torch at 25, rest null). Fresh server profiles are seeded with it (`selected:0`); `player:respawn` resets to it; client `makeDefaultInventory()` is that helper.
- `server/persistence.js`: `STATE_VERSION = 3`; `MIGRATIONS[2]` is the one-time legacy starter reset (every saved profile online/offline → starter, selected 0, guns/bow null; room gets `starterKitRevision`) — later starts at v3 never wipe inventories. `Room.restoreState` also applies the once-only reset when a room export lacks/under-runs `starterKitRevision` (so direct `Room` restore and old dumps behave) and keeps profiles’ equipment/builds/agents.
- `player:respawn {kind:'random'|'bag'|'legacy', bagUid?}`:
  - `random` — `Room._pickBeachSpawn()` (injectable `room.respawnRandom`; default `Math.random`): random azimuth from the real waterline + inland jitter, then a deterministic sweep fallback. Dry (`height ≥0.45`, ≤6 m), slope ≤0.45, open water within 160 m seaward, clear of builds/deployables/trees/nodes/`navObstacles.circles`/players. Never touches bag cooldowns.
  - `bag` — owned, available sleeping bag only (`unknown_bag`/`not_owner`/`cooldown` refusals); respawns at `_bagRespawnPoint` (safe point on/adjacent to the host surface, same ground level for ground bags) and `_startBagCooldown` sets `cooldownUntil = now + 5 min` on the used bag + every same-owner bag within 100 m.
  - `legacy` (no kind, older clients/direct APIs) — resets vitals/inventory at the existing position.
  All success paths reset vitals, profile inventory to starter, selected 0, guns/bow/equipment, broadcast `player:state`, send `{t:'player:respawned', id, kind, bagUid, x,y,z,yaw}` and `bags:state`; refusals `{t:'player:respawn:rejected', kind, bagUid, reason, message}` + `bags:state`. A 1.5 s `client.respawnGuardUntil` makes `player:state` ignore owner-reported vitals right after respawn so an in-flight health-0 packet cannot re-kill the fresh character.
- Death transition (`playerState` alive→dead) and `join` for a dead profile send `{t:'bags:state', bags:[{uid,name,cooldownUntil,remainingMs,available,x,z,base}], now}`; `bag:update` broadcasts name/owner/cooldown changes.

### Sleeping bags / Tool Cupboard / Hammer pickup

- `DEPLOY_TYPES` now includes `sleeping_bag` and `tool_cupboard`. `deploy:add` validates finite x/z, scopes cupboard data to `{hostNid,x,z,base,yaw,supportType}` (sets `base` from the matched slab), rejects bare-ground/mis-based cupboards (`not_on_foundation`), cupboards closer than 100 m (`cupboard_too_close`), and **all** deployable placements from an unauthorized player inside a covering cupboard (`cupboard_unauthorized`). Legacy non-new deployable shapes keep their prior tolerance; new failures send `{t:'deploy:rejected', op:'deploy:add', uid, nid, type, reason}`. Cupboard records carry a server-owned `authorized: []` (client-sent lists are ignored; broadcasts/snapshots include it).
- Sleeping bag records store server-owned `data.name` (default “Sleeping Bag”, max 24 chars) and `data.cooldownUntil`; `rec.owner` is always the placer's stable id. `bag:rename {uid,name}` (owner only; trimmed 1–24) → `bag:update`; `bag:give {uid,to}` (owner at confirmation, target must be online human; `same_player`/`player_gone`/`not_owner` refusals) → `bag:update {owner, previousOwner, ...}` + private notices. `cupboard:set-self {uid, authorized:boolean}` is an explicit idempotent desired-state op (id set membership, not a blind toggle); `cupboard:clear {uid}` requires the actor currently in `authorized` (else `cupboard:rejected {reason:'not_authorized'}` + private message); both broadcast `{t:'cupboard:set', uid, authorized, by}`.
- `Room._coveringCupboards(x,z)` / `_cupboardGate(playerId,x,z)` / `_cupboardAuthorized` implement the 50 m radius (`TOOL_CUPBOARD_RADIUS`), `_validCupboardPlacement` the whole-footprint foundation/floor containment check (`DEPLOYABLE_DIMS.tool_cupboard` 1.15×0.70×1.68), `_cupboardSpacingConflict` the 100 m centre rule. Gates fire (before any charge/mutation) on `build:add` (descriptor centre), `build:upgrade` (piece centre), `deploy:add` (x/z), and `deploy:pickup` (deployable x/z). `build:remove`, `deploy:remove`, harvest hits, container/lock/door ops, `drop:add`, `c4:arm` remain ungated.
- `deploy:pickup {uid}` (new, Hammer pickup): alive, known record, not `tool_cupboard` (`not_pickable`), `rec.owner===c.id` (`not_owner`), Hammer in authoritative profile inventory (`missing_hammer`), distance ≤ 8.5 m (`too_far`), generous yaw facing (`not_facing`), cupboard gate, chest items / furnace fuel+ore+output+on (`container_has_contents`), door code lock (`remove_code_lock_first`), inventory room (`inventory_full`). Success: delete record → broadcast `deploy:remove {uid, by, reason:'pickup'}` → `_grantInventory` the item → `inventory:set {reason:'deploy:pickup', uid, item}`. Refusals send `{t:'deploy:pickup:rejected', op, uid, reason}` + private chat; nothing is removed or consumed.
- `snapshot()` includes cupboard `authorized`; `exportState`/`restoreState` handle the new deployable types explicitly (cupboard authorized sanitised/deduped; bag name/cooldown sanitised; unknown non-chest types no longer fall into the chest normaliser). Old saves without `authorized` restore to `[]`.
- `server/agents/actions.js` enforces `room._cupboardGate(botId, x, z)` in bot structural build/place impacts and adds a `cupboard_authorize` action (reach/facing; idempotent add + `cupboard:set` broadcast); `worker.js` adds an `authorizeCupboard` step; `construction.js` dispatches a `cupboard_authorize` order whenever a covering cupboard exists and its owner is not authorized. `nav-world.js` treats the cupboard as a solid box (sleeping bag is non-blocking).
- Verification: `node dbg/base_game_prereqs_unit.js` (106 checks) covers operators/addresses/gate/rename/starter/migration/v3, tool table integer schedules, cupboard placement/auth/overlap/gates/pickup contents/locks/persistence, sleeping-bag placement/cooldown+100 m/beach+seeded RNG/random untouched/rename/give/persistence and Hammer pickup. Browser probes: `dbg/base_game_identity_browser.js` (19), `dbg/base_game_tools_torch_browser.js`, `dbg/base_game_bags_cupboard_browser.js`. `dbg/persistence_unit.js` / `persistence_browser.js` updated for v3.

### Slice A/B retrofit

- `server/base-blueprints.js`: `BLUEPRINT_VERSION = 2`, `BOT_STYLES = ['auto','compact','shed','lodge','townhouse','tower']`; `hut` is legacy v1 + `sandboxOnly` (still generated/materialised by `/basegen`, refused by `/buildrequest`, never bot-eligible). New `compact` 1×2 (6×3 m “Compact bunk”) explicit template: 2 foundations, walls + doorway, 2 roof slabs, required door + small chest + furnace + sleeping bag + tool cupboard (5 required slots, tiles 2). `generateBlueprint({style:'auto'})` never picks hut; `isBotEligibleBlueprint` requires v2, ≥1×2 footprint/≥2 tiles, both new required slots. `validateBlueprint` accepts v1/v2 (legacy permissive); `materializeBlueprint` handles the new types for `/basegen`; required-slot stats/summary include `sleepingBags`/`toolCupboards`.
- `server/agents/construction.js`: `blueprintDemand(blueprint)` now includes the two tool bootstrap crafts and cloth/hemp accounting (`bootstrap`, `harvest`); compact 1×2 raw demand = wood 3620 / stone 400 / cloth 30 (bootstrap rock: 17 tree hits → 425 wood, 6 stone-node hits → 214 stone; main: 86 stone-axe tree hits → 3195 wood, 4 stone-pickaxe hits → 186 stone, 3 hemp plants → 30 cloth). `_dispatch` runs a rock-only bootstrap (gather → craft Stone Axe + Stone Pickaxe → equip) before bulk gathering; `_tryGather` chooses the best owned tool for the target class and computes hits/rewards from the shared tool table; `_tryInstallSlot` supports sleeping_bag/tool_cupboard and dispatches the cupboard self-authorization order; `KEEP_CARRIED` keeps rock/torch/stone tools/hammer/build_plan; completed package requires both new installed slots. `restoreState` marks v1/non-eligible sites `legacy:true` (paused, not complete, resume refused; `/buildstatus` says legacy). `blueprintDemand`/planner remain the single cost source for `/buildrequest` and tests.
- `server/agents/production.js` (+ world-view/worker/construction/commands): `cloth` is a RAW_ITEM with a real hemp path — WorldView `addHemp`/`hempState`, WorkerRunner `pickHemp` step reusing ActionRuntime `pick_hemp` (10 cloth per bush), Construction `sources.hemp`, `/buildrequest` + `/buildstatus` accept client `payload.scene.hemp` rows (`{id,x,y,z,scale,yaw}`), client 17-loop sends nearby live hemp bushes. `/buildstatus` scene refresh re-registers known hemp ids for older saves.
- `server/commands.js`: `/spawnbot` and `/work` spawn ordinary Rock+Torch starter bots (`/work` uses rock mining; 5 rock hits). `/base` and `/campaign` are explicitly labelled SANDBOX FIXTURES granting free metal axe+pickaxe (not the construction economy path). `/buildrequest` defaults to `auto`, accepts `compact|shed|lodge|townhouse|tower|auto`, refuses `hut` with an honest sandbox explanation, requires a living bot carrying the rock+torch starter kit, and reports bootstrap raw demand + known hemp sources. `BUILD_USAGE` and `/help` updated.
- Verification: `node dbg/construction_b_unit.js` (compact 1×2 BOM/bootstrap/ordering/completion/legacy), `dbg/base_blueprints_unit.js` (43), `dbg/building_tiers_unit.js` (37), `dbg/activity_slice_unit.js` (7), `dbg/chat_commands_unit.js`, `dbg/work_command_unit.js`, `dbg/showcase_commands_unit.js`, `dbg/campaign_unit.js`, `dbg/production_unit.js`, `dbg/actions_unit.js`, `dbg/worker_unit.js`; real-Edge `dbg/construction_b_browser.js`; full `dbg/*_unit.js` sweep and required suite (task1 14/14, task2 37/37, task3 72/72, task13 40/40 = 163/163).
