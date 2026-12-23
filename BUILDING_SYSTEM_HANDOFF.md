# Slice B finish + tiered building / hammer handoff

**Owner request:** 2026-12-22. **Baseline:** `master` at `db472bf` (Slice B first loop plus terrain-parity and close-range door fixes).

**Your assignment:** finish the Slice B debt below and implement the tiered building system, hammer upgrades, door recipes and the 0.5-second hitch investigation. This file is the task brief. Work only in your own branch/worktree and follow [AGENTS.md](AGENTS.md). Do not start Slice C (organic discovery, survival choice, ordinary-bot combat/raids). **Stop after pushing your feature branch and reporting it for owner trial; do not merge into `master` until the owner explicitly gives the go-ahead.**

The owner has already answered the design questions. The decisions in this file are settled; do not silently change them. Read the relevant code and existing probes first, and add regression coverage for every new rule.

---

## 0. Definition of done (in one list)

- [ ] 0.5-second lag/hitch investigated with evidence and fixed (or precisely narrowed with a measured fix if it is one root cause; do not blindly rewrite unrelated systems).
- [ ] A normal permanent `/buildrequest [style] [seed]` path creates a blueprint project that existing ordinary bots build through normal work choice/claiming, without auto-spawning a demo bot or materialising anything. `/builddemo`, `/buildstatus`, `/buildstop` remain clearly temporary for now (owner chose to keep all three temporarily).
- [ ] One shared, authoritative building-piece manifest drives piece ids, cost multipliers, tier/base costs, C4 thresholds and the completeness checks. Adding a new structural piece requires one manifest entry plus its visual builders; missing tier/LOD/cost/durability/collision coverage is caught by tests.
- [ ] Players and bots pay the same tier-based building costs for new placements and upgrades. Blueprints and bots place Wood pieces only for now.
- [ ] Four tiers (Wood, Stone, Metal, High Quality Metal) exist for the 10 structural pieces, each with its own high-detail model per piece/tier and a shared far-LOD primitive; collision/nav/support geometry is identical across tiers.
- [ ] Hammer item + reusable wooden mallet model/viewmodel + hold-right-click upgrade radial reusing the existing radial code/style; fixed four wedges, greyed invalid/unaffordable options, release-to-upgrade in place.
- [ ] Door recipes: Wood Door `door` = 300 wood; Metal Door `metal_door` = 250 metal; Armored Door `armored_door` = 25 high_quality_metal, all in the Construction craft tab, sharing the door code path. Deployable door C4 thresholds: Wood 1, Metal 1, Armored 2. Doors stay non-tiered/non-upgradeable deployables.
- [ ] C4 thresholds for structural pieces: Wood 1, Stone 2, Metal 4, High Quality Metal 8. Old saves default to Wood. Upgrade keeps the same UID and clears accumulated damage.
- [ ] Existing and new probes updated/added; required suite plus full unit sweep recorded; docs/handoff/ledger updated without overwriting others' records. No Dust server left running by you.

---

## 1. Locked owner decisions

| Topic | Decision |
|---|---|
| Tier ids/names | `wood`, `stone`, `metal`, `high_quality_metal`; display names Wood, Stone, Metal, High Quality Metal. |
| Base cost (same resource item as tier) | Wood **200 wood**, Stone **300 stone**, Metal **200 metal**, High Quality Metal **20 high_quality_metal**. |
| Cost formula | `base_cost[tier] × piece_multiplier`. All costs are raw resources from the player's or bot's real inventory; **no new tiered building-piece inventory items**. |
| Multipliers | `foundation_sq` 1×, `wall` 1×, `foundation_tri` 0.5×, `floor_sq` 0.5×, `floor_tri` 0.25×, `wall_window` 0.5×, `wall_doorway` 0.5×, `stairs` 0.5×, `l_stairs` 0.5×, `u_stairs` 0.5×. **Any unspecified/future piece defaults to 0.5×.** |
| Upgrade price | Full **destination-tier** cost of that piece (e.g. wood wall → metal wall costs 200 metal). Old piece/lower-tier material is lost; **no refund**. |
| Upgrade record | **Same UID**. Mutate `tier` in place and reset `c4Damage` to 0; preserve owner, host/support links (`fid`, `sup`, `e`), attached doors, blueprint construction-ledger UID/installed state, and all other identity. No new `build:remove`/`build:add` pair, no gibs, no navmesh rebuild/replan. |
| Upgrade permission | **Anyone in reach with a hammer** may upgrade any placed structural piece (not owner-only). Server validates living player, holding hammer, reach/line of sight, target exists, higher target tier, and enough real resources. |
| Placement | Human placement requires a reusable `build_plan` in inventory (not consumed, as today) and authoritatively deducts the **Wood-tier** cost from the player's inventory on completed placement. Bot placement uses the same shared cost table with Wood tier. Build mode only creates Wood pieces. |
| Bots + hammer | Bots are **Wood-only** in this work. They pay the same Wood costs; do not teach them to craft hammers or auto-upgrade yet. Hammer/radial is player-facing first. |
| Tier scope | The **10 structural pieces only**: `foundation_sq`, `foundation_tri`, `wall`, `wall_window`, `wall_doorway`, `floor_sq`, `floor_tri`, `stairs`, `l_stairs`, `u_stairs`. Deployable doors/ladders/chests/furnaces are not hammer-tiered. |
| Tier visual level | Each tier gets **distinct high-detail geometry** (not just a recolour), same silhouette/anchors. Two visual levels per piece: high-detail + far primitive low LOD, switching at roughly 40 m (tunable). Existing Wood pieces also get LODs. |
| Existing saves | Missing tier defaults to **Wood**; old placed pieces keep working with full new Wood durability and are not retroactively charged. Persist tier across export/restore. |
| Hammer | Reusable hand tool, no durability/not consumed. Recipe **100 wood** in Construction, default craft time, non-stackable hotbar tool like axe/pickaxe. Own icon/inventory model/first-person wooden mallet model; simple swing on upgrade. |
| Radial | Exact existing styling/design language/code: fixed 4 wedges in order **Wood, Stone, Metal, High Quality Metal**. Lower/equal tiers greyed; higher tiers the player cannot afford are **also greyed but stay in place**. Only an affordable higher tier highlights; release right-click while it is hovered closes the menu and upgrades instantly. Releasing outside/invalid closes with no change. |
| Skip upgrades | Allowed. Wood → Metal, Wood → High Quality, Stone → High Quality, etc. Cost is always the full destination cost. No downgrades. |
| C4 structural | All pieces in a tier share threshold: Wood **1**, Stone **2**, Metal **4**, High Quality Metal **8** C4 hits to break. |
| Doors | Existing `door` id remains the **Wood Door** (label updated; recipe becomes **300 wood** only instead of wood 100 + metal 10). Add `metal_door` (Metal Door, **250 metal**) and `armored_door` (Armored Door, **25 high_quality_metal**), all in Construction tab, reusing the door placement/model/logic. Deployable door C4 thresholds: **Wood Door 1, Metal Door 1, Armored Door 2**. They are intentionally weaker than walls: do not give them structural-tier durability. Doors are not upgraded by the hammer. |
| Slice B crews | **One builder/owner per site stays in scope.** No multi-builder crew/shared stock in this task. |
| Temp commands | Keep `/builddemo`, `/buildstatus`, `/buildstop` **temporarily** while the normal `/buildrequest` path is built. Keep their temporary labels and docs honest. Do not remove them in this task. |
| Lag question | Owner is not sure whether it is only with an active build site; **profile/investigate first**. |

---

## 2. Work item 1 — the 0.5-second lag/hitch

Owner report: a consistent lag spike about every 0.5 s appeared after the last bot-building round; unsure if tied to a bot actually building.

Investigate, don't guess:

1. **First profiler suspect (client):** `client/stages/17-loop-multiplayer.js` `update()` has `S.navSyncTimer -= dt; ... S.navSyncTimer = 0.5; syncNavObstaclesNow();`. `syncNavObstaclesNow()` walks the entire `colliders` collection, rebuilds triples/flat arrays and hashes the whole flattened list every call **even when nothing changed**; only sending is skipped by the signature check. In a full world with tens of thousands of scenery colliders this is a strong candidate for a clockwork 0.5 s hitch. New bot builds also add colliders to `colliders`.
   - Measure `performance.now()` around the sync; compare idle vs bot building, fresh page vs busy saved room, and check whether the spike disappears when the periodic sync is temporarily paused.
   - Fix the measured cost: cache the compact triples/flat/hash and update them from collider add/remove hooks (or a dirty/version counter), only recompute when the collider list actually changed; avoid rebuilding arrays and hashing all scenery twice a second. Preserve dynamic tree/resource/log/cabin obstacle updates and `/walkto` forced sync behavior. Add a probe/perf measurement or counter (e.g. sync duration, skipped-unchanged count) and a regression threshold if practical.
2. **Second suspect (server while a construction site is active):** `ConstructionRuntime.tick()` runs at the room's 20 Hz timer. Check per-tick cost of `_reconcile`/`_dispatch`/preflight and whether `getNavWorld()`/overlay rebuilds or `chooseApproach` pathfinding are happening repeatedly. Check `nav:obstacle_overlay_built` records, tick duration logs, Node CPU while idle vs active. The close-range fallback from `db472bf` was added specifically because retrying a failing door preflight (`unreachable`) cost 36 failed path searches per tick; verify there is no remaining repeated failure path (e.g. `navigationBlocks`/skip-backoff, approach retries).
3. Also check whether the client nav catalog signature changes every sync because newly built pieces are being included; only static-scene t0/t2/t3 and original cabin t4 colliders belong in the map overlay. Tier/model visual changes must never alter nav signatures.
4. Report exact reproduction, the profiler numbers before/after and what remains. Do not just add a throttle that drops legitimate combat/build updates.

---

## 3. Work item 2 — normal construction request (`/buildrequest`), Slice B debt

- Add the permanent player command **`/buildrequest [style] [seed]`** (same style names/validation and aim/scene provision as the current `/builddemo`), plus client strict-target/scene routing for it.
- It requests a generated blueprint project for **existing ordinary bot(s)** using the normal worker/job/activity claim path. It must **not auto-spawn** a demo Site Builder and must not materialize a building. If no suitable bot exists, give an honest refusal; do not silently spawn one. Do not add multi-builder crews; one builder/owner per site remains.
- Move construction away from being only a demo-record loop: a claimed site/worker should be a normal room fact that survives save/restore, gets pre-empted/resumed by normal activities, and is inspectable. Reuse `ConstructionRuntime`/JobBoard/WorkerRunner; avoid a second parallel controller.
- Reuse the existing `planBlueprintSite` terrain/obstacle preflight and real work-order/ledger path. `/builddemo` stays as the clearly temporary sandbox auto-spawn helper (owner chose to keep it for now); `/buildstatus` and `/buildstop` also stay clearly marked temporary.
- Keep construction status/persistence through the existing agents constructions save paths. Update unit/browser probes so both the temp sandbox path and the normal request path have coverage.
- **Required-suite gap from the previous round:** the four task probes were 163/163 on `42a5d6f` (before `db472bf`); the follow-up could not rerun them because the owner's live server held port 8021, and an attempted run collided with it and added probe rooms to `.dust/state.json`. After the owner stops/restarts or gives permission, rerun the required suite on your synced branch/integrated primary and record the actual numbers. Never start/kill/use the owner's live `.dust` state or port 8021 server during tests without coordination; use your own worktree state and stop any server you start. Do not delete the accidental probe rooms without owner approval.

---

## 4. Work item 3 — shared building-piece + tier registry and costs

### 4.1 One source of truth

Create a shared manifest (e.g. `shared/building-pieces.js`, loaded in the browser the same plain-script/`globalThis.DustRules` way as `shared/game-rules.js`; no new dependencies/build tooling) that is the only place defining structural piece metadata:

- `id`, display name, **cost multiplier** (unknown/new default **0.5**), tier-independent canonical shape/collision/nav profile (or a validator key tying client/server builders to the canonical piece type), and model/LOD builder keys.
- Four tier descriptors in fixed order: `wood`, `stone`, `metal`, `high_quality_metal` with display labels, base cost/resource item, structural C4 threshold (1/2/4/8), palette/model builder selection.
- Pure helpers such as `buildCost(pieceId, tier)` and `buildC4Hits(tier)`; validate all derived costs are integers (these bases/multipliers all are: e.g. HQ triangle floor = 20 × 0.25 = 5).
- Use it from server validation, production/BOM planning, construction ledger, bot action costs, client building catalog/cost display/visual dispatch, and tests. Remove/retire the old `BUILD_COSTS` numbers from `shared/game-rules.js`; do not leave two cost tables.

Expected Wood costs (also verify every row in a unit test): foundation_sq/wall 200 wood; foundation_tri/floor_sq/wall_window/wall_doorway/stairs/l_stairs/u_stairs 100 wood; floor_tri 50 wood. Stone equivalents are ×1.5 base: 300/150/75; Metal 200/100/50; High Quality Metal 20/10/5.

### 4.2 Player/bot parity

- **Bot build action:** `ActionRuntime._prepareBuild/_impactBuild` in `server/agents/actions.js` currently consume the old `BUILD_COSTS`; switch to `buildCost(piece, 'wood')` for this scope. Blueprints and `ConstructionRuntime`/ProductionPlanner demands compile from the same table, so Wood huts now demand raw wood for every piece (no old wood+stone foundation mix). Recompute/update expected BOMs and all construction/browser probes accordingly.
- **Human placement:** current `server/room.js` `case 'build:add'` trusts the client descriptor without cost validation. Replace that with authoritative checking/charging: must be a real living player with a reusable `build_plan`, valid piece/support/placement, has the Wood-tier inventory cost, and the server consumes that cost atomically when placement is accepted. The plan is not consumed. Client wants ghost/affordability feedback but server is authoritative; no free placements/desync. Failed placement must not charge, and successful placement must replicate to everyone once. Keep the human placement UI's existing snapping/validation behavior working.
- All structural pieces use Wood tier for placement regardless of hotbar resource selection; no direct higher-tier placement path. Upgrades are the only way to get higher tiers.
- Bots stay Wood-only (do not craft hammer/auto-upgrade).
- Existing saved/materialized/demo/BaseManager foundation records default to Wood and use the new table when they build.

### 4.3 Future-piece checklist (make this enforced)

Adding a new building piece must be one manifest row + its visual builders, not scattered edits. Add completeness tests that every registered piece has: all four tier descriptors; distinct high-detail model builder + far LOD builder for every tier; a cost multiplier (default 0.5 if unspecified); derived cost for every tier; tier C4 threshold; a canonical shape/collider/nav profile shared by all tiers; server/client allowed ids derived from it where practical. Update developer docs (`server/README.md`, `client/README.md`, README or a focused guide) with the checklist: model all tiers, LODs, identical collision/nav across tiers, player collision, multiplier, C4 rule, tests. Avoid copy-pasted per-tier allowlists.

---

## 5. Work item 4 — hammer, upgrade radial and authoritative upgrade

### 5.1 Item and crafting

- Add item `hammer` to `shared/game-rules.js` items + Construction craft recipes: 100 wood, default craft time, category construction, stack 1, tool category consistent with axe/pickaxe handling. It must be craftable through the real inventory/craft action, withdrawable/droppable, persisted, and displayed in the Construction tab.
- Client: item icon and inventory/world model, first-person wooden mallet viewmodel (procedural, consistent with existing wooden tools). It is a reusable tool, no durability, never consumed by an upgrade. A simple swing visual on a successful upgrade is fine; no new animation framework needed.
- `/give hammer` or existing admin give paths should work naturally through shared ITEMS.

### 5.2 Input/UI

- Holding a hammer (selected/equipped in hotbar) and **holding right mouse on a placed structural building piece** within reach/line of sight opens the upgrade radial. Wrong tool, no targeted placed piece, dead/chat/menu state etc. → no menu (or honest no-op; do not consume).
- **Reuse existing radial implementation/styling**, do not build a lookalike. Existing relevant code: build piece radial in `client/stages/12-building-aim-ui.js` (`buildRadial`, `openRadial`, `closeRadial`, `updateRadialHighlight`, `radialWedge`, `positionRadialCursor`, `#radial`/`#radial-fx` CSS in `index.html`); other radial patterns include furnace/code-lock hold-E radials in stages 08/13. Extract/share the radial styling + positioning/highlight helpers if needed so the new menu and existing radials cannot drift. Preserve existing radial behavior.
- Fixed four wedges **Wood, Stone, Metal, High Quality Metal** at fixed positions/order. Always render all four; levels `<= current` are greyed/invalid. Higher tiers the player cannot afford are greyed too but remain in place. An affordable higher tier highlights when hovered. Show which wedge is current and useful cost/missing-resource info in the hub/label using the same visual language. The options never reorder/disappear based on current tier or inventory.
- **Hold right-click** opens and keeps it open; moving the mouse highlights a wedge. **Releasing right-click while hovering an enabled higher tier** closes the radial and performs the upgrade instantly in place. Releasing outside/no wedge or on greyed options just closes with no cost/change. Mouse blur/escape/death/opening another UI cancels without upgrading. Do not conflict with existing right-click behavior in build mode; hammer-upgrade targeting is for placed pieces outside placement mode. Handle pointer lock/cursor like the other radials (native pointer lock retained, radial cursor mapping).
- Client may optimistic-preview, but the server reply is authoritative; if rejected (resource race, target removed, too far) show an honest failure and restore state. No upgrade should ever happen without the hammer + full resource cost.

### 5.3 Authoritative protocol and record semantics

- Add an ordinary client→server op (e.g. `build:upgrade { uid, tier }`) and a server→room broadcast event (e.g. `build:tier { uid, tier, by }`). Validate living client/bot player, hammer in inventory, target build exists and is one of the 10 structural piece types, target tier is strictly higher in the fixed order, allowed upgrade (skips allowed), player within reach/line of sight, and inventory has **full destination-tier cost**. Atomically remove that cost and mutate `rec.tier = targetTier; rec.c4Damage = 0 || delete rec.c4Damage;`. Preserve `uid`, `owner`, `nid`, `type`, `d` geometry/links. Do not call `build:remove`/`build:add`, `spawnBuildingShards`, placement validation, or nav rebuild/replan. Same UID must still satisfy existing blueprint ledger reconciliation as the same installed part.
- Broadcast only the tier update; clients swap only the visual root for that piece to the target-tier high/LOD model. Colliders, floor regions, physics shapes, support stability, doors attached to wall_doorway, occupied footprints and NavWorld local nodes/links stay byte-for-byte logically unchanged. `getNavWorld()`/`terrainWalker` must not rebuild/invalidate on a tier change. The client `applyRemoteBuildAdd`/handling should default missing tier to Wood.
- Anyone in reach may upgrade anyone's piece; ownership stays original (do not reassign). Blueprint bots/ledgers continue to work after a human upgrades a bot's piece.
- Add events/feedback and test no gibs/shards; old visual disappears and new tier visual appears same tick on the client. Old lower-tier material is not refunded.
- Remove/regression-check any code path that causes a model rebuild to reset state. Consider generic helpers `isStructuralTier`, `tierIndex`, `upgradeCost` shared client/server.

---

## 6. Work item 5 — tier durability (C4)

- Structural build records gain `tier` (missing → `wood` on normalize/restore/add). Add tier C4 thresholds **Wood 1, Stone 2, Metal 4, High Quality Metal 8**. `server/room.js detonateC4` currently compares `b.c4Damage` to global `C4_BUILD_DAMAGE = 2`; replace that with the per-record tier threshold from the shared manifest. `c4Damage` remains the accumulated hit count on the record; upgrade resets it to 0.
- Update the matching client prediction/explosion code (`client/stages/17c-explosives.js` and any preview text) to use the same per-tier threshold, not only the server. Update tactics/missions breach expectations/comments that assume one global C4_BUILD_DAMAGE.
- Keep explosive behavior for deployable doors distinct: Wood Door (`door`) **1**, Metal Door (`metal_door`) **1**, Armored Door (`armored_door`) **2**. `C4_DOOR_DAMAGE`/mission breach logic and client door handling must know the door type. Do not assign structural tier thresholds to deployable doors.
- Tests: one C4 on wood stone/metal/HQ; thresholds at exactly 1/2/4/8 hits; non-destroyed hits persist in save; upgrade resets; doors per type. C4 target logic must recognize `metal_door`/`armored_door` as doors everywhere.

---

## 7. Work item 6 — door family and recipes

- Keep existing item/deployable id **`door`** for save compatibility, label **Wood Door**, recipe **300 wood** only, Construction tab. Add **`metal_door`** (Metal Door, **250 metal**) and **`armored_door`** (Armored Door, **25 high_quality_metal**), both Construction tab, default craft time/outCount 1. They are non-stackable deployables like the current door.
- Generalize the many hard-coded `type === 'door'` / `kind === 'door'` checks to a shared door-family predicate/helper (e.g. `isDoorType(type)` / `DOOR_TYPES`) in shared rules and use it on both server and client. There are many places: `server/room.js` (`DEPLOY_TYPES`, `deploy:add`), `server/agents/actions.js` (place/prepare/impact/open/lock/plant C4), `server/agents/worker.js` (buildLayout/place/openDoor/breach), `server/agents/nav-world.js` (`doorGeometry`, gate/door logic), `server/agents/terrain-navigation.js`, `world-view.js`, `tactics.js`, `missions.js`, `base-blueprints.js`, `construction.js`, `client/stages/13-deployables.js` (candidate/model/commit/sync/lock/keypad), `17-loop-multiplayer.js` deploy handlers, `17c-explosives.js`. A string-compare sweep is not enough; centralize.
- Reuse the existing door model/placement/open/lock/keypad/collision path. Give Metal Door and Armored Door distinct item icons/inventory models and world/placed models consistent with their material (stronger door visuals, armored look), while reusing the same door hinge/swing/placement code. Blueprint `accepts:['door']` slots should accept the door family (likely default Wood Door placement for bots; humans choosing any door item should be able to install it in a doorway unless tests/inventory flow reveal otherwise). Bots remain Wood-only: they should craft/use original `door` Wood Door for blueprint slots.
- Update crafting UI/category counts/tests for three door recipes. Existing saved `door` items/placeables become Wood Doors automatically.
- Mission/raid looting/breach tests and demo/basegen materialized builds should still work; update expected door IDs only where a non-default door is intentionally used.

---

## 8. Work item 7 — tier models, LODs and visual upgrade

- Existing high-detail procedural builders are in `client/stages/11-building-visuals-commit.js` `buildPieceInto(d, group, colliders, floors, ghost)`; floors/colliders are generated alongside visuals, currently implicitly Wood. Split visual generation from physical collider/floor generation so tier only selects a visual builder, while canonical collision/floor/support/nav descriptors remain identical for every tier. Client placement/collision staging is in `10-building-placement.js`; ghost preview uses the same mesh code.
- Build **10 pieces × 4 tiers = 40 distinct high-detail visual models** (not merely a material tint), keeping the same silhouette/anchors/dimensions/snap points. Suggested material language (final art direction yours, keep it readable): Wood existing timber/planks; Stone masonry blocks; Metal riveted/plated panels; High Quality Metal cleaner polished/dark panels with distinct trim. All tiers must be recognizably the same piece shape. Wood tier must preserve the current Wood look/quality as the baseline.
- **All 10 pieces × all 4 tiers (including existing/new Wood) need LODs**: two visual levels is the owner choice: high-detail near + a far primitive solid-colour low LOD (wall = flat plane, foundation = cube, floors = flat slab/prism, stairs = blocky wedges/steps etc.). Shared LOD helper/component that swaps at ~40 m; tune with screenshots/perf. No far LOD meshes registered as physics colliders; LOD selection is purely visual. Ghost previews may use high-detail. Upgrade swaps high/LOD root without touching colliders/floors/nav.
- Existing base material arrays/detail in `11-building-visuals-commit.js` may need tier-parametrized variants; do not duplicate entire collider logic per tier. Keep draw calls sensible; use shared geometries/materials where possible (but distinct geometry per tier is required).
- Browser/screenshot verification is required for rendering changes: all 40 high-detail models exist and differ by tier, each piece has both LOD levels and switches at distance, a placed Wood piece upgraded to each tier visibly changes in place, old low-tier model disappears (no duplicate), no gibs, no nav rebuild/page errors.

---

## 9. Implementation map (baseline pointers, inspect current code)

- **Shared rules/data:** `shared/game-rules.js` — `ITEMS`, `CRAFT_RECIPES`, old `BUILD_COSTS`, `C4_BUILD_DAMAGE`/`C4_DOOR_DAMAGE`, export/global `DustRules`; add manifest/helpers here or new shared module loaded in `index.html` through the same mechanism.
- **Server bots:** `server/agents/actions.js` `_prepareBuild/_impactBuild` (cost + tier field), `_preparePlace/_impactPlace` (door family/placement), `_preparePlantC4/_impactPlantC4`; `server/agents/worker.js` `buildLayout` piece whitelist and `place` kind whitelist; `server/agents/construction.js` (blueprint ledger/BOM production/install slots, allowed types, expected descriptors; preserve same UID on upgrade); `server/agents/nav-world.js` `buildPieceGeometry`, `doorGeometry` (tier-independent); `terrain-navigation.js`, `world-view.js`, `tactics.js`, `missions.js`, `base-blueprints.js`, `base-manager.js` for door kinds/build types/durability assumptions.
- **Server room/protocol:** `server/room.js` `build:add` human placement (currently trusts `d`; needs cost/plan validation), `build:remove`, `deploy:add`/door types, `detonateC4` per-tier threshold; export/restore/migration normalize tier=wood, preserve `c4Damage`; add `build:upgrade` handler and broadcast.
- **Client building:** `client/stages/10-building-placement.js` `BUILD_PIECES`/icons/catalog/candidate geometry; `11-building-visuals-commit.js` `buildPieceInto`, `commitSlot`, `removePiece`, shards; `12-building-aim-ui.js` radial and input handling; `17-loop-multiplayer.js` `publishBuildAdd`, `applyRemoteBuildAdd`, `syncNavObstaclesNow` (lag), handlers; `17c-explosives.js`; `13-deployables.js` door code; `07-items-visuals-icons.js` item icons/models (search existing tool viewmodels); `08-inventory-vitals-ui.js` / `08a-crafting.js` craft UI/hotbar if needed.
- **Probes:** `dbg/actions_unit.js`, `worker_unit.js`, `production_unit.js`, `build_order_unit.js`, `activity_slice_unit.js`, `construction_b_unit.js`, `construction_b_browser.js`, `task1_hq_metal.js`, `task2_item_models.js`, `task3_furnace.js`, `task13_multiplayer.js`, explosive/furnace/mission/campaign probes as affected. Follow `instructions.txt` for test command conventions; add a new focused unit/browser probe for tiers/hammer/radial/LOD and run it in a browser with screenshots.

---

## 10. Verification plan (minimum)

Add deterministic unit coverage for:

1. Manifest completeness: 10 structural ids × 4 tiers; every tier has distinct high-detail + LOD builder/key; every piece multiplier/cost (including default 0.5 for an unknown/new test row) is integer-correct; C4 thresholds 1/2/4/8; canonical collision/nav profile identical across tiers.
2. Costs parity: bot build costs equal human placement costs for every piece at Wood; player placement requires reusable build_plan and deducts wood cost; insufficient resources rejects with no world change; bot BOM/raw demand uses new Wood costs; no old BUILD_COSTS path remains.
3. Hammer: recipe 100 wood in construction, craft/withdraw/equip/give, no durability/consumption; visual models/icons exist; wrong tool cannot open upgrade.
4. Upgrade server: full destination cost, no refund, skip tiers valid, lower/equal rejected, unaffordable rejected atomically, same UID/owner/links preserved, `c4Damage` resets, blueprint ledger remains installed, anyone in reach allowed, out-of-reach rejected, no nav world revision/rebuild on tier change, no removal/gib events.
5. Door family: three recipes/costs/tab/labels; placement/craft/use/open/lock/nav gates/RECOGNITION in C4/tactics/missions; per-door C4 1/1/2; existing `door` saves migrate as Wood Door.
6. Persistence: export/restore preserves all tiers/damage; old records without tier become wood; upgraded records restored as same UID/tier.
7. Lag: profiler evidence/metrics before/after; no repeating idle-spike when unchanged; construction active tick budget measured.
8. Slice B normal flow: `/buildrequest` uses existing ordinary bots normal work/claims without spawn/materialise; pause/resume/save/restore still real; temporary commands still clearly temporary and tested.

Browser/visual coverage (real Edge, screenshot inspected, not just numeric assertions): hammer radial matches existing radial styling, fixed four slots, lower/equal/unaffordable greyed, hover/release upgrades in place skipping tiers, invalid release no change; near/far LOD swaps for all piece/tier combos; upgrade swaps tier visual without duplicate/gibs/nav changes; page errors zero.

Run focused probes + full unit sweep on your branch after merging current `origin/master`; then hand back for owner trial. After the owner explicitly authorizes integration, follow [AGENTS.md](AGENTS.md) merge gate and rerun required suite on the merged primary (server stopped or coordinate port 8021; never use/kill the owner's live server). Update `README.md`, `server/README.md`, `client/README.md` where behavior changed, `BOT_WORK_HANDOFF.md`/`docs/living-bot-plan.md` status, and append your verification entry to `todo-progress.md` without overwriting history.

---

## 11. Explicitly out of scope

- Slice C perception/discovery, survival and utility work choice; ordinary-bot combat; scouting/strategy raids; traits/history/soak lab.
- Multi-builder/shared-owner construction crews.
- Bots crafting hammers or automatically upgrading pieces.
- Tiered deployable doors/furniture/ladders/chests/furnaces (doors have their own fixed C4 rules above).
- Removing `/builddemo`, `/buildstatus` or `/buildstop` now (keep temporarily; owner may review later).
- Human placement UI redesign beyond needed cost/affordability integration; no new art pipeline/dependencies.
- Retroactive charges/tier changes to old saved buildings beyond Wood default.

If a genuinely new contradiction or ambiguity appears while implementing, ask the owner rather than silently inventing a rule.
