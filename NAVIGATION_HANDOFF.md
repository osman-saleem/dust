# Dust navigation — next-agent handoff

**Last updated:** 2026-12-21  
**Repository:** `C:\Users\Osman\Documents\deepseek-harness\default-workspace\qwen4-local\test_qwen_proj`  
**Current branch/state:** `master` synced with `origin/master` (this handoff is
a docs-only commit on top of code baseline `21bc94b`), clean worktree, no
agent server running.

This is the focused brief for picking up navigation work. The full historical
handoff is [`BOT_WORK_HANDOFF.md`](BOT_WORK_HANDOFF.md) (read §6.1 at minimum).
`README.md` → “Navigation slice 1 …” is the user-facing documentation of
record; `todo-progress.md` is the append-only verification ledger.

---

## 1. What the user wants

The user is deliberately doing **navigation first**, before more economy or
Phase 8 work. They want bots to walk properly around the real island and,
next, **walk into and around bases through real doors**, respecting actual
constructed geometry and multiple storeys.

Two recent user corrections are critical:

1. **Trees, resource nodes, logs and rocks are dynamic world actors**, not a
   hard-coded static map. They can spawn, be chopped, disappear/respawn and
   must change walkability/navigation live.
2. **Walking bots must deplete hunger and water** like real players. The user
   also wants to be able to observe it in-game.

Both were implemented in navigation “slice 1b”. The next job is **constructed
bases/interiors**, not repeating the scenery work.

The user tests every slice in the real browser after `start-server.bat`.
Every slice must have:

- an in-game command path they can try themselves;
- an honest statement of what is and is not modelled yet;
- a focused probe + real-browser check where practical;
- docs (`README.md`, `server/README.md`, `BOT_WORK_HANDOFF.md`,
  `todo-progress.md`) and a clean pushed `master`.

---

## 2. Current state — what already works

### Committed history (newest first)

| Commit | Meaning |
|---|---|
| `21bc94b` | docs/ledger for navigation slice 1b |
| `aef3671` | merge of `/navstatus Needs:` follow-up `4a5c6cc` |
| `138138e` | merge of dynamic collision avoidance + bot vitals `f7f18ea` |
| `79c72e9` | docs/ledger for navigation slice 1 |
| `e521fd3` | merge of whole-island terrain navigation + `/walkto` `a82a58c` |
| `dadf700` | merge of base-generation branch (`/basegen`) |

All are pushed to `origin/master`.

### In-game controls

With the Dust server running and the page refreshed:

```text
/spawnbot [name]                 real server-owned bot at aimed ground; reply includes id e.g. bot-1
/walkto                          latest bot you spawned -> ground you are aiming at
/walkto <botId>                  specific bot -> aimed ground
/walkto [botId] <x> <z>          explicit world destination
/walkto [botId] stop             cancel in place
/navstatus [botId]               walk state, metrics, obstacle info, live Needs line
```

The normal browser automatically sends its current collision catalog. With a
catalog synced, `/walkto` success starts with:

```text
Static collision avoidance ON: <N> synced collision footprints ... revision <R>
```

It still explicitly warns that constructed walls/doors/floors are not yet
modelled. A raw headless command call with no client catalog falls back to the
older `Terrain-only slice...` message.

### Implemented in `server/agents/terrain-navigation.js`

- `TerrainNavigator`: deterministic whole-island 8 m graph
  - 8400 m square -> 1051×1051 = 1,104,601 samples.
  - 372,258 dry nodes (water > 0.2 m, local gradient <= 1.0) with edge masks.
  - Binary-heap octile A* with reusable typed arrays; string-pull with
    continuous terrain sampling <= 2 m.
  - Shared cached instance via `getTerrainNavigator()`; first bake ~0.9 s.
- Slice 1b obstacle overlay:
  - `buildObstacleOverlay(circles, { agentRadius: 0.36, padding: 0.04, revision })`
    inflates conservative XZ circles and writes per-room `blockedNodes` /
    `blockedEdges` plus a sparse cell index.
  - A* skips blocked nodes/directed edges; string-pulling checks clearance
    every 0.2 m as well as terrain.
  - `nearestFreePoint` resolves a solid newly covering the bot to the nearest
    free walkable point (bounded radial fallback <= 12 m).
- `TerrainWalker`:
  - Moves the real authoritative bot player at 3.2 m/s on `Room.tick`, setting
    `y` from terrain every tick, broadcasting ordinary `player:state`.
  - Tracks `catalogRevision`; on a new revision it rebuilds/uses the overlay
    and replans live from the current position to the same goal.
  - Records `nav:terrain_started/arrived/cancelled/failed/replanned/escaped_obstacle`.
  - If a new piece overlaps the bot: depenetrates/escapes then replans.
  - If goal becomes blocked: fails with `replan_goal_blocked` and immediately
    stops `moving`/`speed`, broadcasts stopped state.
  - Refuses `start_blocked` / `goal_blocked` endpoints.

### Live scenery collision feed

Files: `client/stages/17-loop-multiplayer.js`, `server/room.js` op
`nav:obstacles`.

- Client reads the live rendered `colliders` array; **not a hard-coded list**.
- `navObstacleTriple(c)` includes:
  - type 0: trees/trunks, harvestable resource nodes, furnace circles;
  - type 2: alive fallen logs/branches -> conservative bounding circle from
    real footprint vertices;
  - type 3: boulders -> conservative bounding circle from all level vertices;
  - type 4: only original static cabin collider identities captured at first
    welcome.
- Dynamic constructed walls/foundations/doors/chests are **intentionally not
  included** in this client feed yet.
- `syncNavObstaclesNow()` runs shortly after welcome, every 0.5 s against an
  FNV signature, and before `/walkto`; only real changes resend.
- Messages are v1 `nav:obstacles` chunks, <=3000 circles each, quantized
  `[round(x*10), round(z*10), ceil(r*100)]`.
- Real scene measured: **32,657 footprints**, 11 parts, ~580 KB compact JSON;
  ~88–97 ms to build the inflated overlay; local plans ~0–1 ms, 1.86 km route
  ~21 ms, 2.9 km route ~65 ms.
- `Room.receiveNavObstaclePart` validates/bounds chunks and atomically sets
  derived in-memory `navObstacles { revision, circles, rawCount, receivedAt,
  source }`. It is never persisted; restore clears it.
- Client exposes `__island.multiplayer.stats.navSync` and `navSyncCount`.

### Bot hunger/water

File: `server/agents/runtime.js`, plus `server/commands.js`.

- Every living bot drains `hunger` and `water` each `AgentRuntime.tick`:
  normal 1 point/minute walking-or-idle; 10/minute only if `p.sprinting`.
- Clamp at 0; **no starvation/dehydration damage invented**, matching the
  existing owner-client rule. Health stays unchanged.
- Values are real bot player fields, broadcast in `player:state` when the
  terrain walker moves/arrives, and restored from saved data instead of reset
  to 100.
- `/navstatus` prints:

  ```text
  Needs: hunger 99.86/100, water 99.86/100 (same 1/min walking-or-idle drain as players; no starvation damage yet).
  ```

  This is how the user watches depletion in-game; the HUD vitals bars are the
  local human’s, not the bot’s.
- Note: `agents_unit.js` asserts exactly **80** patrol `player:state`
  broadcasts. Do not add generic periodic idle broadcasts for every bot
  without addressing that existing contract.

### Existing base generation (already merged; source of real geometry)

- `server/base-blueprints.js`, `docs/base-blueprints.md`, `/basegen [style] [seed]`.
- Real placed pieces go through ordinary `world.builds` / `world.deployables`
  and persist.
- Styles: `shed`, `lodge`, `townhouse`, `tower`, `hut` fallback; real doors/
  airlocks, straight/L/U stairs, floors, foundations, walls, roofs, chests,
  furnaces, reserved furniture slots, rotated/slope-fitted placements.
- Blueprint validator already models storeys/grid tiles/stairwells/entrances/
  reserved furniture for generation. Treat that as useful reference metadata/
  fixtures, not the runtime movement graph.
- Basegen probes passing on its merge `dadf700`:
  `base_blueprints_unit.js` 36/36, `basegen_browser.js` 6/6,
  `basegen_walk.js` 11/11. No bot construction planner uses basegen yet.

---

## 3. Explicit current boundary / don’t overclaim

A `/walkto` bot currently:

- follows real terrain and avoids live tree/node/log/boulder/cabin circles;
- updates when those scenery pieces spawn/remove mid-walk;
- drains hunger/water and can be inspected with `/navstatus`.

A `/walkto` bot currently **cannot**:

- enter a `/basegen` base through its real door; cannot climb its stairs;
- see constructed walls, doors, foundations, floors, chests or other dynamic
  building/deployable colliders in its overlay (only a type-0 furnace-like
  circle might incidentally be in the scenery feed);
- choose between ground-floor and upper-floor destinations at the same `(x,z)`;
- perform automatic door approach/open/cross/close or lock/authorization;
- carry WorkerRunner/tactics/missions on this map-scale navigator.

The old `server/agents/navigation.js` is still a small hand-bounded arena
navmesh for older worker/tactics probes. Do not present it as map/base
navigation. The old Phase 3 mesh’s door-gate concepts are not automatically
fed by real world builds/doors for global walking.

---

## 4. Next job — let bots walk in real bases

Adding more scenery circles is not enough for interiors. Recommended plan:

### Milestone A (first visible win): enter a hut with open doorway(s)

1. **Build `NavWorld` from real world records** (server-side authoritative,
   not another hard-coded template):
   - `world.builds`: foundation/floor pieces and tops/polygons; wall types and
     doorway gaps; stair pieces and directions; storeys/levels.
   - `world.deployables`: doors (position/host doorway/open/lock/authorized),
     chests, furnaces; reservation/furniture footprints.
   - `room.baseBlueprints`: useful storey/entrance/slot metadata.
   - Look at client building stages `11-building-visuals-commit.js`,
     `13-deployables.js`, `18-*`/stage ordering as the geometry reference;
     server blueprint code has matching descriptors.
2. **Layered local navigation** around each placed base:
   - global 8 m terrain graph remains outdoors;
   - fine local tiles/navmesh near the base for floor polygons, walls and
     door openings. 8 m grid cannot represent doorways/walls/multi-storey
     overlap.
   - nodes for ground and upper levels with their real surface height;
   - portals: terrain -> doorway threshold -> interior; stairs bottom -> top;
   - blockers: solid walls, closed doors, chests/furnaces/other furniture;
   - floor-edge safety so bots only change level via stairs.
3. **Level-aware goals/walking**:
   - `TerrainWalker` currently overwrites `y` from terrain every tick. It must
     follow the chosen floor surface and interpolate along real stair treads.
   - goal must carry a level/storey (aimed surface can supply it; explicit
     `/walkto x z` needs a rule or optional storey argument).
   - active paths replan when the local structure revision changes.
4. **First test:** `/spawnbot` outside; `/walkto` to a point inside a
   `/basegen hut`. It must route to the actual doorway, enter at the real
   foundation/floor top height, avoid the chest/furnace, and stop inside.
   Then prove the same on `shed`/`townhouse` with real stairs.

### Milestone B: closed doors and multi-storey

- Air locks: both real doors must open/cross/close in sequence.
- Straight/L/U stairs: real 18-tread 3 m run, landing, upper floor; no
  stairwell holes or wall cutting.
- Door interaction state machine: approach near-side point -> face/open via
  real room action -> wait for authoritative open/clearance -> cross to a
  point clear of swing -> optionally close behind.
- Locked/unauthorized refusal; busy/teammate lease; door closes/destroyed
  mid-pass -> stop/replan; combat/urgent leave-open policy.
- Existing worker primitive `openDoor` opens but needs a proper close/use-door
  path; `room.js` currently has `door:set` with `{open}` broadcast. Build the
  bot interaction on real authoritative state, not a teleport/instant cross.

### Milestone C: dynamic updates and integration

- On build/place/remove/destroy/door state change: update only affected
  local tiles; increment a structure revision; active bots replan.
- Compose with existing scenery obstacles (e.g., a tree/rock overlapping an
  interior cell must block that level).
- Then move WorkerRunner `goto`, patrols, tactical movement and missions onto
  the same navigator. Performance/LOD follows only after correctness.

---

## 5. How to verify current baseline (before changing anything)

Run from the repo root. Keep user’s own server on 8021 alone; probes use
isolated servers. Run sweeps foreground (`.qwen/run-probes.ps1` background
jobs have previously misreported server startup).

```powershell
node --check server/agents/terrain-navigation.js
node dbg/terrain_navigation_unit.js        # ALL PASS 11/11
node dbg/nav_obstacles_unit.js             # ALL PASS 11/11
node dbg/nav_obstacles_browser.js          # real Edge; exit 0, LIVE_BROWSER_OK true
```

Full 38-probe sweep command and totals are in
[`BOT_WORK_HANDOFF.md`](BOT_WORK_HANDOFF.md) §2 and the last
[`todo-progress.md`](todo-progress.md) entry. Baseline on `21bc94b`:

- full 38/38 green on branch and merged primary;
- required suite: task1 14/14, task2 37/37, task3 72/72, task13 40/40 =
  **163/163**;
- `terrain_navigation_unit` 11/11, `nav_obstacles_unit` 11/11,
  `base_blueprints_unit` 36/36;
- real-Edge `nav_obstacles_browser.js`: **LIVE_BROWSER_OK true**, zero page
  errors.

Baseline live behavior from the browser probe: `/spawnbot Walker` + `/walkto`
from `(160,-160)` to `(180,-160)` with automatic catalog 32,657 footprints;
typing `/spawntree pine` aimed `(170,-160)` mid-walk updated catalog to
32,658/revision 2, escaped 1.91 m from the newly overlapping r1.5 trunk,
replanned once to 3 waypoints/22.49 m, arrived exactly, hunger/water fell
below 100 on server and replicated bot snapshot with zero page errors.

---

## 6. Working rules and practical gotchas

- **Branch from current `master`**, e.g.
  `git switch -c feature/nav-interior-world`.
- Commit implementation + docs on branch, run focused probes and full sweep
  foreground, merge `--no-ff` into `master`, re-run sweep on merged primary,
  push, then append `todo-progress.md` + update `BOT_WORK_HANDOFF.md` docs
  commit and push again. Leave worktree clean and no agent server running.
- User has their own Dust server sometimes. Do not kill their unrelated
  process; use isolated random ports in probes. Ports 8021/8035 should be free
  at handoff.
- Restart/hard-refresh browser after client-stage changes; the browser may
  cache old client modules.
- `.dust/state.json` is the persisted dynamic room state. Reset only while the
  server is stopped; deleting it while running is unsafe because in-memory
  dirty state can flush it back. If `DUST_STATE_FILE` is set, delete that file.
  A fresh room is often easier than wiping the user's main world.
- User strongly values **in-game testability**: a command the user can type
  and see in the browser, not just a headless probe.
- Be **explicit about approximations and gaps**. Logs/boulders are conservative
  circles. The client is the source of live scene collision geometry for
  cooperative play; server validates/bounds it. Constructed geometry should be
  derived from authoritative world records, not trusted ad-hoc client shape
  claims or hard-coded base layouts.
- Keep prior APIs/tests intact. Existing terrain-only probe expects the
  no-catalog fallback wording; live browser replies include the collision-
  aware wording. Existing `/walkto` only accepts free plain `/spawnbot` bots;
  tactical/worker/arena-nav active bots remain refused.
- Existing test contract: `nav_obstacles_unit` uses synthetic circles around
  `(160..220,-160)`; `terrain_navigation_unit` uses `(160,-160)`,
  `(-2432,-304)->(-2232,-240)`, and cross-map `(-432,-1168)->(-2064,-2024)`.
  Keep those fixtures valid when extending.
- Existing blueprint browser/physics probes use flat dry site around
  `(-221,-134)` and naturally sloping spawn area. Read `docs/base-blueprints.md`
  and `dbg/basegen_walk.js` before picking a site.
- Do not accidentally include transient test files, screenshots rewritten by
  probes, or `.dust/` state in commits. `git diff --check`; restore tracked
  PNGs with `git checkout --` if a browser probe rewrote them.

---

## 7. Suggested first moves for the new agent

1. Read this file, then `BOT_WORK_HANDOFF.md` §6.1/§6.2, README “Navigation
   slice 1…” and the last two ledger entries.
2. Run the three focused checks above from clean `master`. Confirm
   `git status --short --branch` is clean and HEAD is `21bc94b` or a later
   docs-only commit.
3. Inspect a real generated base without guessing: run `/basegen hut` (or use
   a probe with `baseBlueprints.install`/Room command on a fresh room),
   dump the actual `world.builds`/`world.deployables` records and compare
   with client `floorRegions`/colliders and docs. Write a small fixture dump
   before designing tiles.
4. Design `NavWorld`/local layered graph for the hut first, implement, add a
   focused `dbg/nav_interior_unit.js` (or similarly named) + a real-browser
   command flow `/basegen hut` -> `/spawnbot` -> `/walkto interior`, then
   expand to multi-storey and door state machine as separate verified
   increments.
5. Do not start Phase 8/economy, and do not redo the already-working live
   scenery sync/vitals. The user will judge the next slice by whether a bot
   can visibly enter a real base and behave sensibly inside it.
