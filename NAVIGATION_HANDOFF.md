# Dust navigation — next-agent handoff

**Last updated:** 2026-12-22  
**Repository:** `C:\Users\Osman\Documents\deepseek-harness\default-workspace\qwen4-local\test_qwen_proj`  
**Current branch/state:** `master` synced with `origin/master` after merging
`feature/nav-interior-world` (slice 2, `f7cb80f`) and the user-testing
follow-up 1 `fix/nav-seams-far-height` (`725c628`; seam bridges, connector
clearance, continuous stairs, far aimed `/walkto`) and follow-up 2
`fix/nav-multicluster-collision-navmesh` (`cc347ad`; multi-cluster A* offset,
physical bot collision, `/navmesh` nearby points, faster connector clearance),
and follow-up 3 `fix/nav-bot-gravity` (`47a84de`; shared player/bot GRAVITY,
real floor support, fall/landing and remote replication, probe I17/I18 +
real-Edge gravity flow).
Clean worktree, no agent server running. Run `git log --oneline -14` for exact
hashes.

This is the focused brief for picking up navigation work. The full historical
handoff is [`BOT_WORK_HANDOFF.md`](BOT_WORK_HANDOFF.md) §6.1; the user-facing
record is `README.md` → “Navigation slice 2 — layered building navigation …”;
`todo-progress.md` is the append-only verification ledger.

**Next, now that navigation is working:** read
[`docs/living-bot-plan.md`](docs/living-bot-plan.md). It defines the post-navigation
progression: reuse the navigator as the shared movement layer for all bot
activities, then physical blueprint construction, discovery/survival, universal
combat and adaptive raids. The advice below about navigation-only work describes
the completed navigation phase; do not keep tuning polygons ahead of integration.

**Post-navigation slices (2026-12-22):** Slice A is merged on `master` at `e55804c`; `AgentActivityRuntime` routes ordinary worker/tactical movement through this navigator. Its approach stances now also require the requested surface height and standoff ring. The temporary `/actdemo`/`/actstatus`/`/actstop` commands were removed after review. Slice B's first physical construction loop is implemented on top (see README "Bot Slice B" and `todo-progress.md`): generated blueprints are built by real bot work orders through the shared mover and authoritative actions. The old `NavigationRuntime` remains only as an explicit legacy arena/test backend via `enableNavigation`; production chat commands do not call it. Slices C–F remain open.


---

## 1. What the user wants

The user is deliberately doing **navigation first**, before more economy or
Phase 8 work. They want bots to walk properly around the real island and
**into and around bases through real doors**, respecting actual constructed
geometry and multiple storeys. Then: multi-storey stairs, automatic door
approach/open/cross/close with lock handling. Do not start Phase 8/economy.

Two earlier user corrections remain in force and must not be undone:

1. **Trees, resource nodes, logs and rocks are dynamic world actors**, not a
   hard-coded static map; they change walkability/navigation live (slice 1b).
2. **Walking bots deplete hunger and water** like real players, observable in
   `/navstatus` (slice 1b).

The user tests every slice in the real browser after `start-server.bat`.
Every slice must have an in-game command path, an honest statement of what is
approximated/unsupported, a focused probe + real-browser check, docs
(`README.md`, `server/README.md`, `BOT_WORK_HANDOFF.md`, `todo-progress.md`)
and a clean pushed `master`.

---

## 2. Current state — what already works

### Committed history (newest first, before slice 2 docs commit)

| Commit | Meaning |
|---|---|
| `776edaa` | docs: clarify navigation handoff baseline commit |
| `bea845d` | docs: add focused next-agent handoff for base-interior navigation |
| `21bc94b` | docs/ledger for navigation slice 1b |
| `aef3671` | merge of `/navstatus Needs:` follow-up `4a5c6cc` |
| `138138e` | merge of dynamic collision avoidance + bot vitals `f7f18ea` |
| `79c72e9` | docs/ledger for navigation slice 1 |
| `e521fd3` | merge of whole-island terrain navigation + `/walkto` `a82a58c` |
| `dadf700` | merge of base-generation branch (`/basegen`) |

Slice 2 was developed on `feature/nav-interior-world` and merged `--no-ff`
into `master`; see `git log --oneline --first-parent` for the merge and
following docs commit.

### In-game controls

```text
/spawnbot [name]                     real server-owned bot at aimed ground; reply has id e.g. bot-1
/basegen [style] [seed]              real base pieces/deployables on aimed ground (hut, townhouse7, ...)
/walkto                              latest bot you spawned -> aimed surface (real building floor works)
/walkto <botId>                      specific bot -> aimed surface
/walkto [botId] <x> <z> [storey]     explicit world destination; optional 0-based storey (0 = ground)
/walkto [botId] stop                 cancel in place
/navstatus [botId]                   state, surface/storey, doors, metrics, live Needs line
```

Aim through a doorway at the **visible interior floor** (below the 2.1 m
header). `sendChat` for `/walkto` now uses `screenToWalkSurface()`: it
raycasts the actual rendered `BUILD.pieces` groups and takes the first
upward-facing top face (floor/foundation slab, stair tread, landing), falling
back to strict `screenToGround` on open terrain. The server `/walkto` aimed
validation accepts any real floor/foundation/stair-top surface height at the
target (`structuralSurfaceAt`), not only the topmost slab. Aimed target y
supplies the level (`goal.y`); explicit x,z with no storey is storey 0;
`goal.level` = `floorBase + level*3`.

### Implemented — slice 2 (`server/agents/nav-world.js`, new)

- `NavWorld(room,{navigator,revision})`: authoritative layered local nav from
  **real** `world.builds` / `world.deployables` only (never `baseBlueprints`
  metadata, never a template; unit I1 proves clearing metadata changes
  nothing). Works for `/basegen`, player builds and restored saves alike.
- Geometry extracted per piece/deployable:
  - **surfaces**: foundation/floor tops at real `d.top`; wall-top caps (`maxY`);
    stairs `l_stairs`/`u_stairs`/`stairs` footprint `polys` + landing + top of
    the nearest real tread (quantised ramp; 0.167 m treads cannot fall between
    0.2 m cell centres).
  - **solids**: real wall segment boxes with doorway gap (1.5 m wide, 2.1 m
    header only above) and window sill/header; foundation/floor slab bodies;
    stair tread solids (thin for L/U, solid columns for straight `stairs`);
    chest 1.50×0.84 / small_chest 1.00×0.58 oriented boxes; furnace circle
    r 0.46; closed door leaf box 1.42×0.09×2.04.
- Clusters by bbox overlap → region bbox + 3 m apron. 0.2 m lattice with
  layered nodes per cell (one per walkable height). Cap 90,000 cells/cluster
  → `structure_too_large` (not flattened). Measured: hut 48×47 cells / 2,230
  nodes; townhouse7 93×92 / 12,335 nodes.
- Walkability: no blocker in body band `[y, y+1.7]` within **0.28 m**
  clearance; solids whose top is ≤0.55 m above a surface are steps (mirrors
  client `STEP_OVER`/stepAllow); terrain under a within-step floor snaps to
  the floor top. **0.28 m is deliberately narrower than the 0.60 m human
  pushout capsule** (hut interior is a one-cell gap once furniture is
  considered; don't “fix” to 0.4/0.6 without redesigning hut furniture
  clearance).
- Adjacency: 8 neighbours with |dy| ≤ 0.55, diagonals require both corner
  levels, same-cell vertical links for ramp/tread overlap. Local terrain
  nodes connect to the global terrain grid by sampled-walkable connectors.
  `findPath` runs one mixed A* over [terrain grid + every cluster's layered
  local graph].
- Doors: closed leaf blocks unless open or **operable by this bot id** — no
  lock, or `lock.locked && lock.authorized.includes(botId)`; a mounted but
  unlocked code lock is NOT operable (`needs_code`). Operable closed doors are
  re-enabled for the search and returned as `gates` (uid/x/z/base/yaw/
  nearIndex/clearIndex/stage). `autoDoors:false` keeps them blocked.
- Goals: `goal.y` (aimed surface height ±0.35 m) or `goal.level`
  (`floorBase + level*3`, 0=ground). Exact-cell blocked/wrong-storey goals
  snap to nearest walkable surface of that storey ≤2.2 m (`snapped`);
  aimed heights that are unreachable (common: roof-height field over a hut)
  fall back to the next nearest surface at that point (`adjusted`); explicit
  storey is never silently changed. Goal output `{x,y,level,terrain,snapped,
  adjusted}`.
- Scenery overlay (slice 1b) composes at query time on local nodes/edge
  midpoints/connectors. Duplicate overlay circles that are a real furnace
  deployable (client feed reports every furnace collider as type-0; quantised
  centre + r 0.46) are skipped **on the local layer only** because the real
  furnace is already modelled as the local furniture blocker; all other
  circles keep the 0.40 m clearance.
- `Room.getNavWorld()` caches by `navWorldSignature(room)` = build/deploy
  uid+type lists + each door's open flag + lock `{locked, authorized}`. On
  change `_navWorldRevision++`, derived world rebuilt lazily; never persisted
  (`restoreState` clears it). Geometry extraction ~1–3 ms; first local graph
  ~24 ms hut / ~98 ms townhouse; first aimed-fallback hut route ~161 ms (the
  unreachable roof candidate is explored first, ~370k states) then ~1 ms;
  townhouse first plan ~103 ms / 3,313 expansions, ~7 ms next.
- `TerrainWalker` (same file `terrain-navigation.js`): passes `{botId,
  overlay}` to NavWorld.findPath; state/return gain `structureAware`,
  `structureRevision`, `localNodes`, `localWaypoints`, `gates`, `gateCount`,
  `doorsOpened`, `doorsClosed`, `phase`, `doorWait`. Structure-aware movement
  linearly interpolates real y between waypoints (terrain-flagged segments
  still resample `sampleTerrain`); arrival sets exact goal x/z and surface y.
  Structure revision changes replan from the real current position
  (`nav:terrain_replanned` reason `structure_changed`). Scenery-catalog
  replan/escape logic still runs (structure-aware escape test uses
  local-filtered overlay; nearest same-level local node preferred).
- **Door state machine** (uses existing authoritative `open_door` timed action
  in `server/agents/actions.js` — reach 4 m, facing, lock authorization,
  `needs_code`; 280+280 ms): walk to near-side waypoint (`nearIndex`) → stop,
  face door → start `open_door {uid,open:true}` → wait for action done and
  require real `door.data.open === true` → cross → at `clearIndex` (≥0.55 m
  beyond plane) stop, face door → `open_door {uid,open:false}` courtesy →
  continue. Airlock = two gates in order. Door destroyed during action →
  `nav:door_failed door_gone`, rebuild from reality, replan `door_changed` and
  arrive through the now door-less opening. External close/lock mid-walk
  changes the signature → same structure revision replan. A door someone else
  already opened is simply passable (not closed by the bot). Close-behind
  refusal never fails the walk (`nav:door_close_skipped`). Events:
  `nav:door_open_started/opened/close_started/closed/failed/gone`.
- Commands/client: `/walkto [botId] <x> <z> [storey]`; aimed form passes
  `target.y`; replies add building-aware route cost/waypoints/local counts,
  `Layered building navigation ON: structure revision R, N local grid nodes,
  M floor/stair waypoints ...; K closed doors on the route ...`, and clear
  `door_locked`, `door_needs_code`, `goal_level_missing`,
  `structure_too_large` messages. `/navstatus` adds storey/surface/snapped/
  adjusted, structure revision, local waypoint counts, gates, opened/closed
  counts, `phase=await_door` kind/uid. Terrain-only wording preserved when a
  room has no usable structures. `client/stages/09-viewmodel-dragdrop.js`
  `screenToWalkSurface`; `client/stages/17-loop-multiplayer.js` sendChat uses
  it for `/walkto` only. `server/commands.js` `structuralSurfaceAt`.
- Probes: `node dbg/nav_interior_unit.js` **ALL PASS 13/13** (I1–I12 incl.
  I5b); `node dbg/nav_interior_browser.js` real Edge **LIVE_BROWSER_OK true**
  (hut flow + townhouse storey-1 flow, zero page errors). Existing
  `terrain_navigation_unit` 11/11, `nav_obstacles_unit` 11/11,
  `nav_obstacles_browser.js` LIVE_BROWSER_OK true, `base_blueprints_unit`
  36/36 remain green.

### Follow-up fixes after first user testing (2026-12-22 — `fix/nav-seams-far-height`)

User feedback: a very tall build made `/walkto` bots appear to “fly up”; a far-away
building (bot spawned near spawn) could not be walked to. Root causes found and
fixed (all on top of slice 2; no API removal):

- **Rotated stair seam bridges.** A −45° `/basegen tower` (seed `tower1`) has the
  stair-top and its upper-floor exit tile separated by a 0.2–0.4 m seam with no
  lattice cell centre on a surface between them; the strict neighbour/diagonal
  rules left stair-top nodes disconnected → storey 1/2 were `unreachable`.
  `buildLocalGraph` now adds same-level bridges between nodes ≤0.45 m / 2 cells
  apart with `|dy| ≤ 0.08` when the straight span is blocker-clear by
  0.9×CLEAR and no intermediate cell already links them (normal routes/corners
  untouched; those pairs are pruned before clearance sampling for speed).
  Fuzz: tower seeds `tower1,t2,t3,t4` + auto tower `a1` reach every storey.
  Probe I11 walks tower1 outside → storey 2 (base+6) via the real staircases.
- **Continuous stair ramp (the “flying up” appearance).** `stairHeightAt` now
  interpolates along the tread-centre polyline through real tread tops (true
  45° slope, flat landing) instead of nearest-tread quantisation, whose
  compressed chord slopes reached 2.5× (≈0.5 m y per 100 ms tick). Zero-
  horizontal same-cell steps are no longer collapsed by compression; when
  present they move y at walking speed (time-based, never an instant snap).
  I11 checks max dy per 100 ms tick ≤0.55 m while climbing.
- **Connectors validated against structures.** Local terrain → global terrain
  grid connectors previously only sampled terrain; a far route could use a
  connector cutting through the hut corner (symptom: far walk failed at the
  door with `door_out_of_range` from a “near” waypoint 5 m away). Connectors
  now sample every cluster's blockers at terrain height (`connectorClear`).
  I12: bot at `(160,-160)` walks the ~404 m route into the hut and arrives at
  foundation-top height.
- **Far aimed `/walkto`.** Aimed `/walkto` reused `/spawnbot`'s
  `SPAWN_REACH = 120 m`. `/walkto` now uses `WALKTO_REACH =
  terrain.WORLD_SIZE` (8400 m); `/spawnbot` still 120 m. Explicit
  `x z [storey]` was never distance-limited. The 8 m terrain graph is
  whole-island and NavWorld clusters are built from every structure record in
  the room — **not** “only near spawn”. The only far blockers were the
  command limit plus the connector bug.
- **Height limits.** None in the navigator for building height: storeys are
  matched geometrically (floorBase + level*3 ±0.8 m; aimed y ±0.35 m), the
  optional storey arg accepts 0..32 (96 m), aimed heights uncapped. Only size
  cap is area: >90k cells/cluster → `structure_too_large`.
- **Probes now:** `node dbg/nav_interior_unit.js` **ALL PASS 13/13** (I11
  tower, I12 far aimed walk); real-Edge `node dbg/nav_interior_browser.js`
  **LIVE_BROWSER_OK true** with three flows (hut, townhouse storey 1, rotated
  tower1 storey 2 → arrived base+6, gateCount 2, opened 2/closed 2, max dy per
  poll 0.49 m, zero page errors). Established 38-probe sweep green on branch
  and merged primary.


### Follow-up 2 after second user testing (2026-12-22 — multi-cluster A*, physical collision, `/navmesh`)

User report: a bot could not reach a plain foundation in the open (“No walkable route…”); a nearby second 2×2 3-storey U-stairs tower was unreachable at storey 2 although the first 3-storey building worked; and a `/walkto` away from that base walked straight through it. **One root cause for all three:** `NavWorld._getContext` copied `adj[offset + i] = graph.adj[i]` but the edge target `to` stayed **graph-local**. Only graph offset 0 worked; every cluster after the first pointed at wrong flat nodes (phantom cross-cluster edges) → later clusters' storeys unreachable, and local A* could take routes that cut through walls. Fixed by mapping `to: offset + e.to` for offset > 0 (graph 0 may share its arrays). Regression I13 uses two `/basegen` sites: every ctx.adj target is in its own graph block; the second cluster's storey 1 is reachable from beside it and from the first base; a real `/walkto` from the first base area climbs its stairs, passes its door gates and arrives at base+3. Also reproduced on the user's saved 3-cluster world (restored `.dust/state.json`: tower 2 storey 1/2 and the foundation centre now plan ok; simulated walks arrive at 112.53 / 105.53 — before the fix these goals exhausted ~383k states and failed `unreachable`).

- **Physical collision** (`server/agents/nav-world.js` + `terrain-navigation.js`). `_solidIndex()`: lazy 1 m buckets over all cluster solids + closed-door panels (pad CLEAR+0.06). `resolveBody(x,z,y,{radius=0.25, overlay, ignoreDoors})`: iterative circle-vs-poly/circle pushout using the graph candidate rules (BODY_H 1.7 band, STEP_UP 0.55 for non-alwaysBlock, none for alwaysBlock furniture/door/furnace); scenery overlay circles at raw r + body radius (duplicate real-furnace circles skipped as in local nav); `segmentBlocked(p,q,{...})` samples every 0.2 m. `tickBot`: once per new waypoint leg `segmentBlocked` → `_replan` cause `collision_ahead` (records `nav:collision_ahead`, capped via `collisionReplans < 4`); every movement micro-step passes its candidate `(nx,nz,ny)` through `resolveBody` → pushout keeps tangential motion (slide), `collisionHits++`. Colliding with <0.02 m progress in a tick for 350 ms → `_replan(...'collision_blocked')` (`nav:collision_blocked`; up to 8 total collisionReplans) else fail reason `collision_blocked`. A pending gate's door panel is ignored until the authoritative open action runs (the hut near waypoint is 0.1 m from the closed door — otherwise deadlock). State adds collisionRadius, collisionHits, collisionReplans, collisionChecks, collisionBlockedMs, checkedWaypointIndex. `BOT_BODY_RADIUS = 0.25` sits inside CLEAR 0.28 (deliberately not the 0.6 m player pushout: the 0.28 corridor is what makes huts/stairwells walkable), but the blocking is hard collision, not cosmetic.
- **Performance.** `connectorClear` used to scan every cluster's solids per 0.2 m sample of every candidate connector. It now uses `_solidIndex` buckets: first ctx build on the user's 3-cluster world **4001 ms → 352 ms** (16,919 nodes); warm `findPath` 1–16 ms (expanded 15–5,507). The ~0.9 s world-init measured in that script is the existing slice-1 whole-island terrain bake, once per process.
- **`/navmesh` overlay.** `/navmesh [on|off|toggle] [radius 4..80]`, default **12 m nearby window** around the player. `NavWorld.debugSnapshot({botId,overlay,focus,radius})` → local NavWorld nodes inside the true radius, categories 0 terrain green, 1..6 storey 0..5, 9 red = blocked by live scenery (`_allowedFor`), plus 8 m terrain-grid nodes inside the radius. Message `{t:'navmesh',on:true,revision,overlayRevision,radius,botId,nodes:[x,y,z,cat…],counts,pointSize:0.16}`. Client `17-loop-multiplayer.js`: `navmesh-debug-points` THREE.Points (vertexColors, depthTest false, renderOrder 100000), removed/disposed on `on:false` or disconnect. `Room.tick` resends when world/overlay revision or radius changes, or the player moved >3.5 m from the last focus (400 ms throttle). Tower1 default 12 m = 7,175 of 20,341 ctx nodes (35.3 %, max distance 11.99 m) — not the whole mesh; `/navmesh on 8` → 2,842 points (max 7.98 m). I16 tests toggle/radius/bounds/categories/invalid args/auto-refresh; real-Edge typed `/navmesh` → scene object count >500, far ≤13.5 m, depthTest false; `/navmesh off` → removed; zero page errors.
- **Probes now:** `node dbg/nav_interior_unit.js` **ALL PASS 17/17** (I13 multi-cluster; I14 collision primitives; I15 forced illegal route: (a) look-ahead replan → arrives via real door with collisionHits 0, (b) lookahead budget exhausted → 80 hits/23 ticks, 0 penetration ticks, slides around the OUTSIDE corner, never inside, opens no door, failed collision_blocked; I16 `/navmesh`); real-Edge `node dbg/nav_interior_browser.js` **LIVE_BROWSER_OK true** (hut incl. `/navmesh` toggle, townhouse storey 1, rotated tower storey 2); `terrain_navigation_unit` 11/11, `nav_obstacles_unit` 11/11, `base_blueprints_unit` 36/36. Full 38-probe sweep green on branch and merged primary.

### Follow-up 3 after user testing (2026-12-22 — bot gravity / falling after a floor is broken)

User report: “if a bot is standing in a building and i break it, he stays floating in the air. so the bots need the same gravity applied to them as me.” There was no vertical body simulation for bots; a walker set planned heights while moving and idle bots simply kept the old y.

- **Shared gravity.** `shared/game-rules.js` exports `GRAVITY = 25`; `client/stages/01-foundation.js` uses `globalThis.DustRules.GRAVITY`; `server/agents/runtime.js` uses `rules.GRAVITY`. One value, same semi-implicit integration as the player (`v -= GRAVITY*dt; y += v*dt`), with `BOT_GROUND_SNAP=0.6` mirroring client `SNAP_DIST` and `BOT_BODY_RADIUS=0.25`.
- **Support query.** `NavWorld._supportIndex()` lazily buckets all piece surfaces from `this.pieces` (all foundations/floor tops/wall caps/stair treads/landing; importantly not `cluster.surfaces`, because skipped clusters still have real pieces) in 1 m cells. `supportAtOrBelow(x,z,maxY)` returns the highest such surface or terrain ≤ maxY; furniture/trees/rocks are not walkable. `supportUnderBody(x,z,maxY,radius=0.25)` takes centre + 12 rim samples, i.e. support under the bot's real circular footprint. It is derived from live world records (same revision as navigation) and never persisted.
- **Per-bot vertical body.** `AgentRuntime._applyBotGravity(rec, elapsed)` runs for every living bot at the start of its loop iteration, before any controller. Grounded: a support within 0.6 m below is followed; support up to 0.6 m above still counts as ground, but is NOT snapped up here — the active walker owns stair/ramp interpolation. No support in that band → `onGround=false`, fall starts at rest, record `nav:gravity_fall_started`. Airborne: integrate gravity, query support under the footprint at the old feet height; if the next y reaches/crosses it, land on that real surface (`nav:gravity_landed` records fromY/y/fallMs/peakSpeed/ticks), set vy 0/onGround true; otherwise move down, increment fall ticks and broadcast. Every airborne y change sets `changed`, so `player:state` is sent each fall tick. `_vy`/`_fall` are transient and not saved. While `!p.onGround`, runtime pauses all controllers/routes after gravity (still ticks global actions/managers) and resumes when landed. A walk active at removal therefore lands, then its existing `structure_changed` replan runs from the new floor; scripted/tactics/worker bots also fall when their support disappears.
- **Why `supportUnderBody`, not point support.** During a production 50 ms tick test of rotated `tower1`, the centre-only ground query at the stair-top → upper-floor seam returned only storey 0 while the bot was walking at base+5.94; the seam bridge is real but no polygon covers the centre for a few cm. Gravity wrongly began a fall at the stair top (paused walker, 2.84 m y jump when it resumed on the upper slab). With the 0.25 m footprint's rim samples the seam still supports the foot, tower flow stays at max dy ≤0.55 per tick (browser poll 0.49 m), and removing the whole 3 m floor tile under the standing bot still drops it to the next floor because no remaining support is within 0.25 m of the centre.
- **Probes.** `nav_interior_unit.js` now **19/19**: I17 standing bot, real `build:remove` of its storey-1 floor → support upper → base; tick 1 drop 0.25 m/vy −2.5 at 100 ms, tick 2 drop 0.50 m, lands at real base floor after 5 ticks (drops 0.25,0.50,0.75,1.00,0.50), then 3 ticks onGround/vy 0; 4 airborne player:state broadcasts have successively lower y (this check would have caught the replication bug that the browser found). I18 active `/walkto` to ground after upper arrival, floor removed: first tick still following, moving=false, onGround=false, y −0.25; lands after 5 ticks; structure_changed replan event is AFTER landing; same walk arrives at lower ground goal in 25 more ticks, replans 1, no failure. `nav_interior_browser.js` now four flows: existing hut incl. `/navmesh` on/off, townhouse storey 1, rotated tower storey 2 all pass, plus D = townhouse storey1 → real build:remove → server falls → Edge remote target sees onGround=false with progressively lower targetY (midClient e.g. targetY=225.039, onGround=false while server is dropping) → display/target at lower base floor 222.414/onGround=true; zero page errors, `LIVE_BROWSER_OK true`.
- **Verification.** Branch `fix/nav-bot-gravity` `47a84de` (parent `31245c1`) → merged `--no-ff` into master; full 38-probe sweep on branch `nav4-branch` green; focused on branch: `nav_interior_unit` 19/19; real Edge nav_interior + nav_obstacles browser `LIVE_BROWSER_OK true`. Docs (README, server README, handoff, ledger) then merged-primary sweep `nav4-merged` (see ledger). No server left running; ports free.
- **Boundary.** Gravity only. Bots still do not jump, steer in air, use ladders/ropes, or take fall damage; dead bots do not fall; fixtures intentionally placed below the terrain height are ignored (never dragged further down). Bot support/collision footprint is 0.25 m, not the human's 0.6 m. All earlier navigation boundaries unchanged (WorkerRunner/tactics/missions still not wired to NavWorld; no multi-bot door lease; 90k-cell cap; no incremental tiles; scenery circles conservative; player/bot bodies not mutual obstacles).


### Slice 1 / 1b summary (still valid, don't redo)

- `TerrainNavigator` whole-island 8 m graph (1051² = 1,104,601 samples,
  372,258 dry nodes, slope ≤1.0, binary-heap octile A*, ≤2 m sampled
  string-pull); cached shared instance ~0.9 s bake.
- Client live scenery catalog (rendered `colliders`; currently 32,657
  footprints) → `nav:obstacles` chunks → room `navObstacles{revision,circles}`
  → `buildObstacleOverlay(circles,{agentRadius .36,padding .04})` (clearance
  0.40 m) typed blocked nodes/edges + buckets. Live replans on catalog
  revision; `nearestFreePoint` depenetration escape. Scenery circles are
  conservative; logs/boulders over-approximate their silhouette.
- Bots drain hunger/water on every `AgentRuntime.tick` (1/min normal, 10/min
  sprinting; clamp 0; no starvation damage); restored from save; `/navstatus`
  `Needs:` line is authoritative bot vitals. `agents_unit` expects exactly 80
  patrol `player:state` broadcasts — don't add generic periodic idle
  broadcasts.

---

## 3. Explicit current boundary / don't overclaim

Slice 2 is a big step but still a structured approximation. A `/walkto` bot
now:

- walks real terrain, avoids live scenery circles and replans as they change;
- enters and exits `/basegen` huts/townhouses through real door openings at
  real floor heights, climbs real L/U stairs to upper storeys, avoids chests/
  furnaces/walls, follows a real storey goal;
- opens closed operable doors through the authoritative timed action, crosses
  while the door is open, closes behind; refuses locked-unauthorized and
  code-locked doors; airlock gates in sequence; destroyed door → replan.

Still **not** supported / approximated:

- 0.2 m lattice, 0.28 m navigation clearance (narrower than the 0.6 m human
  capsule); blockers are conservative boxes/circles; open door swing area not
  avoided (client removes collider at open); doors close right after the
  0.55 m clear point (no server swing clock);
- **no multi-bot door lease/queue**, no busy/teammate arbitration; a second
  bot just sees the real open/closed state (uses open door, or opens for
  itself when it arrives); no leave-open policy for combat/urgent; no
  closing of doors someone else already opened;
- no ladders as vertical links, no jumping or planned drop-down routes (accidental support loss now falls), no window traversal
  (glass gap unwalkable because sill is 1.0 m); straight `stairs` handled by
  geometry but basegen only emits L/U; unknown/malformed pieces skipped and
  counted in `NavWorld.unsupported`;
- no incremental per-tile updates: whole local graph rebuilt lazily per
  structure revision (cheap now); clusters > 90k cells are reported
  `structure_too_large` and not navigated; per-cluster storey datum is its
  lowest structural surface (`floorBase`) — mixed-elevation clusters may be
  approximate;
- no player/bot body avoidance; no exact log/boulder shapes;
- WorkerRunner `goto`/patrols, TacticalRuntime movement and missions still
  use their old hand-authored arena/staged free-bot movement — they are NOT
  wired to this map/base navigator yet; the old `server/agents/navigation.js`
  small arena remains as-is.
- Phase 8 not started.

---

## 4. Next job

The next slices (user's agreed plan, see BOT_WORK_HANDOFF §6.1):

1. **Integration** — WorkerRunner `goto`, patrols, tactical movement and
   missions should use the same map/base navigator (probably start by letting
   WorkerRunner movement steps defer to a shared route planner / using
   TerrainWalker-style traversal); remove old hand-authored arena/gate
   assumptions where they are superseded. Keep prior probes green: WorkerRunner/
   tactics/missions unit probes exercise the old arena assumptions.
2. **Multi-bot door arbitration / policy** — per-door lease with a timeout,
   busy/teammate handling (wait/replan), leave-open for combat/urgent.
3. **Dynamic/performance** — incremental local tiles on build/place/remove/
   destroy/door change (currently lazily rebuilt whole graph per revision),
   caching per bot/identity, hierarchical/lazy tiles, dynamic actor avoidance
   separate from passability mesh, LOD; then tune.
4. Smaller quality items: string-pull the terrain-only stretches of mixed
   routes (currently collinear-compressed grid A*; valid but angular); match
   more geometry exactness (door swing, window glass); support clusters over
   the cell cap (tiling/splitting); test straight `stairs`; optional door
   close-behind policy flags.

---

## 5. How to verify current baseline (before changing anything)

Run from the repo root. Keep the user's own server on 8021 alone; probes use
isolated random-ported servers. Run sweeps foreground (`.qwen/run-probes.ps1`
background jobs have previously misreported server startup).

```powershell
node --check server/agents/nav-world.js
node --check server/agents/terrain-navigation.js
node dbg/terrain_navigation_unit.js        # ALL PASS 11/11
node dbg/nav_obstacles_unit.js             # ALL PASS 11/11
node dbg/nav_interior_unit.js              # ALL PASS 19/19  (slice 2 + follow-ups 1,2,3)
node dbg/base_blueprints_unit.js           # ALL PASS 36/36
node dbg/nav_obstacles_browser.js          # real Edge; exit 0, LIVE_BROWSER_OK true
node dbg/nav_interior_browser.js           # real Edge; exit 0, LIVE_BROWSER_OK true (4 flows incl. gravity)
```

Full sweep: the established **38-probe** list from the last ledger entry
(`.qwen/run-probes.ps1 -Probes <list> -Tag <tag>`, foreground, fresh isolated
server per probe; see `todo-progress.md` last entries for the names and
totals). Baseline before slice 2 was 38/38; slice 2 keeps those green and adds
`nav_interior_unit.js` (so a next sweep may be run with 39 probes including
it). Required suite baseline: task1 14/14, task2 37/37, task3 72/72, task13
40/40 = 163/163. Browser probes (basegen_browser, basegen_walk,
nav_obstacles_browser, nav_interior_browser) are run separately, not in the
fast sweep.

---

## 6. Working rules and practical gotchas

- Branch from current `master`, e.g. `git switch -c feature/nav-...`.
  Commit implementation + docs on the branch, run focused probes and the
  full sweep foreground, merge `--no-ff` into `master`, re-run the sweep on
  merged primary, push, then append `todo-progress.md` + update handoff/docs
  commit and push again. Leave a clean worktree and no agent server running.
- User has their own Dust server sometimes. Do not kill their unrelated
  process; use isolated random ports in probes. Ports 8021/8035 should be
  free at handoff.
- Restart/hard-refresh browser after client-stage changes; the browser may
  cache old client modules. `.dust/state.json` is the persisted dynamic room
  state — reset only while the server is stopped (or use a fresh room/state
  file). `DUST_STATE_FILE` overrides.
- User strongly values **in-game testability** and honesty about
  approximations.
- Client `/walkto` aim uses `screenToWalkSurface()` (real rendered build
  tops) — NOT `screenToGround`'s height field, which sees the roof/wall-cap
  top at the first `(x,z)` column and used to report a phantom point outside
  the hut. Server `/walkto` aimed validation uses `structuralSurfaceAt()` for
  any real surface level. Don't break the other commands' strict height-field
  target validation (spawnbot/basegen/etc. unchanged).
- `room.getNavWorld()` signature is build/deploy uid+type + door open/lock
  state. Geometry descriptors are treated as immutable after `build:add`
  (add/remove changes uid lists). If you add in-place geometry edits, extend
  `navWorldSignature` or invalidate `_navWorld`.
- The client scenery catalog includes **the real furnace deployable** as a
  type-0 circle after `/basegen` (32,657 → 32,658). `NavWorld` skips exactly
  those duplicate furnace circles on the local layer (match quantised centre +
  r 0.46) because the furnace is already a local furniture blocker with 0.28
  clearance — don't remove that filter or the hut corridor is over-blocked by
  the 0.40 m circle clearance.
- The 0.28 m clearance is intentional and measured: the hut interior corridor
  goes from ~64 reachable cells at ≤0.25 m to ~9 at 0.27 m on the 0.25 lattice
  (and equivalent thresholds on 0.2 m). Don't widen carelessly.
- Door action: use the existing `room.agents.actions.start(id,'open_door',
  {uid,open})`; it already enforces reach/facing/locks/needs_code and
  broadcasts `door:set`. The runtime skips `terrainWalker.tickBot` while
  actions are busy — `_handleDoorWait` runs on the next free tick and
  reconciles with real `door.data.open`. After own door open/close actions
  the walker syncs `state.structureRevision = room.getNavWorld().revision`
  to avoid replanning on its own door action.
- Existing test contract: `nav_obstacles_unit` uses synthetic circles around
  `(160..220,-160)`; `terrain_navigation_unit` uses `(160,-160)`,
  `(-2432,-304)->(-2232,-240)`, cross-map `(-432,-1168)->(-2064,-2024)`.
  Keep those fixtures valid (no builds in those rooms ⇒ `world.findPath`
  delegates to the old terrain planner verbatim).
- Blueprint browser/physics probes use flat dry site around `(-221,-134)`;
  natural sloping spawn area is `(216.25,116.55)`.
- Do not commit transient files/screenshots rewritten by probes or `.dust/`.
  `git diff --check`; restore tracked PNGs with `git checkout --` if a
  browser probe rewrote them. `.qwen/` is git-ignored for temp scripts.
- `node dbg/nav_interior_browser.js` creates two rooms (`navint_hut_*`,
  `navint_town_*`) with persistence disabled and two pages; it types real
  chat commands and aims via `__island`. It is a good template for browser
  checks of further slices.

---

## 7. Suggested first moves for the new agent

1. Read this file, `BOT_WORK_HANDOFF.md` §6.1, README “Navigation slice 2 …”
   and the last ledger entry.
2. Run the focused baseline checks in §5 from clean synced `master`.
3. Decide the next slice with the user's priorities in mind: WorkerRunner/
   tactics/missions integration is the largest remaining agreed item; multi-bot
   door lease and incremental updates are the known slice-2 gaps.
4. Inspect `server/agents/nav-world.js`, `TerrainWalker` in
   `server/agents/terrain-navigation.js`, `dbg/nav_interior_unit.js` and
   `dbg/nav_interior_browser.js` before changing anything.
5. Do not start Phase 8/economy. Do not redo the working live scenery sync or
   bot hunger/water. Be explicit about approximations in docs and replies.
