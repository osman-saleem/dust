# Base blueprints and `/basegen`

`/basegen` generates a finished-base **target** and places it as ordinary building pieces and deployables on the ground you are looking at. The generator and blueprint data are server-side; no bot planner or bot building action is involved.

## Play

Aim at dry open ground, press **T**, then:

```text
/basegen                         random style and seed
/basegen townhouse               that style, random seed
/basegen townhouse alpine-7      that style and seed (the same pair makes the same blueprint)
/basegen alpine-7                one token that is not a style is treated as a seed with auto style
/basegen help                    command help and the style list
```

Styles are `auto`, `shed`, `lodge`, `townhouse`, `tower`, `hut`.

- `shed`: simple one-storey rectangle, usually one outside door; sometimes a small airlock.
- `lodge`: one-storey rectangle, L shape or T shape, with an airlock and often extra entrances or windows.
- `townhouse`: two storeys with a smaller upper floor and roof terraces.
- `tower`: three stepped storeys with two staircases.
- `hut`: the forced single-room fallback described below. It works on sloped ground where joined foundations cannot share a floor level.

### Terrain-first selection

The ground is inspected **before** a layout is chosen.

1. For `auto`, seeded `shed`/`lodge`/`townhouse`/`tower` layouts are tried at the aimed site. A normal layout no longer requires flat ground. Its foundations share one finished-floor height (the highest sampled ground under its footprint + 0.3 m), but each foundation gets its own stone skirt down to that tile's lowest sampled ground - 0.6 m. On a hill the downhill cells therefore become tall retaining plinths. The allowed rise range across the whole shared floor is 4.5 m. Ground touching each doorway is checked separately: the first 0.4 m outside must be within the game's 0.55 m step-over; farther uphill ground may naturally rise above the floor.
2. Normal layouts may rotate independently of the player. Facing the player is always tried first; if that puts the only doors on a downhill side, the generator searches 16 orientations around the aimed anchor, keeps the uphill-facing door reachable, and picks the one with the easiest entry. If the full footprint would spawn through the requester, the anchor slides farther along the aim direction, away from the player, at 0/1.5/3/4.5/6 m increments; the nearest offset that works is used and the reply says `anchor moved N m along your aim to keep the base off you`. This is what lets a full rotated townhouse or lodge fit on the sloping hillside instead of collapsing to one tile.
3. For an explicitly requested normal style, that style is tried first, then simpler normal styles as preferences. If no shared-floor layout fits the slope/space within the above limits, the generator falls back to a **terrain-fitted `hut`**: one real square foundation at the aimed entrance, at its own local height. Its top is the highest sampled ground under the rotated 3x3 footprint + the normal 0.3 m rise; its stone skirt continues down to the lowest sampled ground - 0.6 m.
4. The hut tries its door in many directions. It keeps the player-facing direction if the ground there gives a walkable step-up; otherwise it turns toward the uphill side so the doorway opens onto ground within the game's 0.55 m step-over. The hut is always the same six-piece sealed one-room structure, with real roof, doorway, door, furnace and small chest. Its two furniture pieces share the single tile but use separate clear footprints: the small chest (1.0 x 0.58 m) sits inside the right half of the back wall, furnace in the back-left corner, leaving a clear central walking line from the door and a standing/use area in front of both.
5. Only then is the rest of that chosen blueprint generated/materialized. If even one hut foundation cannot be fitted on dry land inside the island with a reachable doorway, `/basegen` refuses privately and changes nothing. Live obstacles and world limits are also checked before any write.

Requested normal styles are therefore preferences, not guarantees on tight terrain. The success reply reports the actual style (`Compact hut`, seed, etc.); the installation record also has `requestedStyle` and `terrainFit` in the command event (`shared-level`, `shared-level-downgraded`, or `single-foundation-hut`).

The aimed point is the **outside threshold of the main entrance** for every style at zero slide. On a flat site the base faces you and extends away. On a slope a normal base or hut may turn toward uphill; if requested it may also slide along the aim away from you and the reply reports the actual placement and distance moved. Success is one system chat line with the chosen style/seed/part counts. Everything is real owned world state, replicated with ordinary `build:add`/`deploy:add` messages, persisted and usable by players. Generated doors, furnaces and chests are installed by the command for free; this is a sandbox/spawning tool and does not charge materials.

## Blueprint data

`server/base-blueprints.js` exports `generateBlueprint({ style, seed })`, `generateHutBlueprint(seed)`, `fitSingleRoomHutToTerrain(target, { preferYaw, sampler, seed })`, `validateBlueprint(blueprint)`, `materializeBlueprint(blueprint, placement)`, `worldGeometry`, `installedSummary`, `availableSlots` and `restoreInstall`. `server/commands.js` exports the terrain-first chooser `selectTerrainBlueprint`.

The returned value is JSON data with `schema: 'dust.base-blueprint'` and `version: 1`. It is in a local grid frame: +X right, +Z out of the main entrance, Y=0 at the finished ground-floor walking surface. Local transforms use metres.

- `seed`, `style`, `shape`, `title`, `storeys`, `footprint`, `bounds`, `grid`: how the target was chosen and its extent.
- `parts`: real supported game pieces in dependency order. Every part has a stable `id`, `nid` (1-based index, also the local numeric reference used by the real descriptors), `type`, `role`, `storey`, grid cell/edge metadata, `support` and `d`. `d` is the ordinary descriptor consumed by the game's renderer, colliders, floors and stability calculation. Walls carry `fid` (foundation host) or `sup` (floor host), floors carry `fid` or `snapFloor`, stairs carry `sup`, and all these numeric references point at an earlier part. Nothing in a generated blueprint uses a piece type outside the real catalog. Stairs also record `entryCell` (the adjacent lower tile they are entered from) and `exitCell` (the adjacent upper floor tile reached from the top tread).
- `slots`: all deployables allowed by the target. Each has `id`, `category`, `required`, `initial` (`installed` or `empty`), `accepts`, `pose` (`hostPartId`, local `x/z/base/yaw`), and a reserved `footprint.radius` equal to the largest accepted deployable. Furniture also has `access: { storey, cell }`.
  - **Required** slots are installed by the command: every `wall_doorway` has exactly one closed, unlocked required door; there is at least one required furnace (ground floor) and one required chest. On an airlock base this includes both entrance doors.
  - **Optional** slots start empty. Storage spots accept `chest` or `small_chest`; utility spots accept `furnace` only on the ground floor. A resident can put a compatible deployable at the slot's pose later. `availableSlots(install, world)` lists optional spots not yet matched by a real deployable in the room.
- `entrances`: the main entrance (`kind: 'airlock'` with distinct `outerSlotId`, `innerSlotId` and `chamber`, or `kind: 'door'`) plus any extra outside `door` entrances. A base can have more than one entrance.
- `spaces`: named functional areas by storey and grid cell (`airlock`, `stairwell`, `workshop`, `storage`, `living`). They are semantic labels for future planners, not extra collision objects.
- `expansionPorts`: reserved potential outside attachment edges (storey, inside/outside grid cells, wall part id, width). They are metadata for a future `expandbase`, not placed rooms. No room generator or command is added here.
- **Terrain-fitted hut variant:** `layout: 'single-room-hut'`, `style: 'hut'`, one foundation + four walls (one doorway) + one roof slab = 6 parts. Three required slots: door, small chest, furnace. The storage and utility slots share `(0,0)` but have distinct local poses: small chest box at `(0.72,-1.04)`, furnace circle at `(-0.85,-0.85)`. `rules.entryStanceLocal` records the clear reachable stance `(0,0.3)` straight inside the doorway. It has no optional slot because its 3x3 m interior has no spare tile reservation. Its local blueprint stores the standard foundation depth; `materializeBlueprint` accepts `foundationBottoms` and stamps a per-foundation world skirt depth (used both for the hut and for tall normal layout skirts on slopes).

`materializeBlueprint` turns the target into plain build/deployable records. It does not touch a room. `server/commands.js` validates the site first, then installs all returned records atomically. `room.baseBlueprints` holds an installation record: blueprint, world origin/rotated yaw/base elevation, filled `slotId -> deployable uid` map, open optional slot ids, and build/deployable uids. It is included in `exportState()` and restored by `restoreState()`.

## What “valid” means here

`validateBlueprint` is separate from generation and checks the target rather than trusting its labels. Generation only returns candidates that pass it; tests also corrupt valid blueprints and assert rejection.

- **Real supported geometry.** Foundation/wall/floor descriptors, positions, facing, heights and supports match the client building geometry. Stairs use the client's L/U layout: 18 treads over 3 m, a mid-height landing, footprint inside its support tile, supported by the lower foundation/floor. Multi-storey bases leave a real open stairwell in the upper floor: no slab is placed above the staircase's arrival tile (this is necessary; a slab there blocks the climbing body at the mid-height landing in the actual game physics). The stairwell is surrounded by real upper floor slabs, and climbing exits onto the adjacent upper tile (`exitCell`) rather than onto its own seat tile. Every upper wall sits on its upper floor slab; upper slabs attach to the nearest real wall top; every part is structurally stable under the client's resistor-network stability rules (no piece at zero or less).
- **Sealed storeys and real doors.** Every exterior edge is a wall or doorway; interior partitions cannot leave an accidental opening. Every doorway has a required door; every door has a doorway. Exterior doors open from reachable ground inside. An airlock's two doors are distinct required doors around a ground-floor chamber.
- **Walkability, conservatively.** Every lower-storey tile is covered by a floor or roof except a deliberate open stairwell. Ordinary floor tiles are nodes at their storey (stairwell holes are not nodes); a staircase is a vertical link from its reachable lower-entry neighbour to its adjacent upper exit tile, which must be a real floor slab. Solid walls close edges; doorway edges are passable with the doors open. All free interior nodes must be one connected component and every exterior entrance must open into it. This tile model is deliberately stricter than continuous geometry. The real client physics walk is tested separately as described below.
- **Furniture cannot take the last route.** One deployable uses one reserved tile at its centre and the whole tile is treated as occupied in the route check. Generated candidates are checked with required furniture installed, then each optional spot is added only if the layout still passes with it filled. Passing with all optionals filled implies any subset is safe because removing reserved furniture only frees tiles. Every required and optional spot needs an open reachable adjacent tile on its own storey even when all optional spots are filled. Furniture never goes in the airlock, on a staircase or its entry/landing, or in an extra entrance tile. `validateBlueprint` also rejects an optional spot dropped into the airlock: the outer doorway would no longer open onto reachable floor.
- **World placement is a separate preflight.** `planBlueprintSite` tries the player-facing yaw then 16 orientations around the anchor (and nearby away-from-player anchor offsets if needed). For each it checks dry land, bounds, shared-floor height range up to 4.5 m, the near-door step at every entrance (rise at most 0.54 m, buried threshold rejected), and live obstacles. Each foundation's recorded world bottom is its own lowest sampled terrain - 0.6 m. The shared datum is local terrain peak + the normal 0.3 m foundation rise. The chosen result includes rotated yaw, possibly shifted placement x/z and per-foundation `foundationBottoms`; the command reports the actual origin and any shift.
- **Hut validation.** The hut is validated against its one supported template (real piece descriptors, supports, geometry, stability and slots). Its two furniture pieces are checked with actual collision footprints (small-chest box 1.0 x 0.58 m and furnace circle r=.46): they must not intersect one another; the stance must lie inside the door's centre range for a 0.6 m body and clear both. The earlier full-size chest could not fit: even against a wall its collision face plus the player's radius reached outside the doorway. The small chest stays inside the wall with margin, and the real physics probe walks straight through the door centre onto the floor. `fitSingleRoomHutToTerrain` only chooses dry in-bounds foundations whose near-door approach is at most 0.545 m below the floor; farther uphill hillside may rise above floor height.

The blueprint checker is not a replacement for the planned automatic dynamic navigation mesh. It records conservative clearance and valid routes now; a navigation/runtime builder can consume the real placed records. The current server navigation module remains its existing small-arena Phase 3 system.

## Extension points

- Add a new game piece by adding its real descriptor builder to the part emitters and its geometry/dependency checks to validation. Generator shapes only choose from that catalog.
- Add a deployable by extending its real type/radius in `FURNITURE_RADIUS`, the allowed `accepts` list for a slot category, and the ordinary materialized record state. Placement reserves the largest accepted radius, so a slot never needs regeneration when a compatible type is filled later.
- Add a layout family in `makeShell`/`buildCandidate`: return floor-tile sets and let the existing walls, slabs, stair search, furniture invariant and validator handle the rest. `auto` weights are in `FAMILY_WEIGHTS`.
- A future `expandbase` can use the saved installation record and `expansionPorts`, add rooms outside reserved edges and add slots, then re-run `validateBlueprint` on the new version. Existing part/slot ids and installed uids can stay stable. Expansion generation itself is intentionally not implemented in this branch.

## Verification

```powershell
node dbg/base_blueprints_unit.js    # generator, tamper/validator, materialization, chat, persistence
node dbg/basegen_browser.js         # real Edge page types the chat command; renders meshes/colliders; screenshot
node dbg/basegen_walk.js            # real physics: airlock -> L/U stairs -> upper floor, plus natural slope -> hut doorway -> floor
```

The browser probes use the flat dry location around world x=-221, z=-134 and fitting seeds `townhouse7` (U stairs) and `townhouse3` (L stairs). The terrain-first probes use the naturally sloping spawn hillside at world x=216.25, z=116.55. `/basegen auto slope-big` there selects a rotated 40-piece rectangular lodge with deep terrain-following plinths, shifts its anchor 6 m along the aim so the footprint stays off the requester, and the real player walks uphill through its rotated airlock onto the finished floor. `/basegen hut steep-hut` separately exercises the compact fallback with the corrected interior small chest/furnace layout. A broad sample of dry island locations fitted the hut in all 700 sampled spots; the normal rotated terrace search is tried first, so that fallback is no longer the normal outcome on slopes.

## 2026-12-23 base-game prerequisites retrofit (branch `feature/base-game-prerequisites`)

- `BLUEPRINT_VERSION` is now **2** for bot targets; old v1 blueprints (including the 1×1 `hut`) still load for inspection but restore as `legacy: true` (paused, never reported complete, resume refused). `/basegen hut` keeps materialising its sandbox 1×1 target; `/buildrequest hut` is refused.
- New style **`compact`** — the bot minimum and `/buildrequest`/`auto` fallback: an explicit 6 m × 3 m **1×2** “Compact bunk” (2 foundations in a row, perimeter walls with a doorway, 2 roof slabs, 5 required slots: door, small chest, furnace, **sleeping_bag**, **tool_cupboard**). `BOT_STYLES = ['auto','compact','shed','lodge','townhouse','tower']`; `auto` never selects `hut`; `isBotEligibleBlueprint` requires v2, ≥2 tiles/≥1×2, and both new required slots. Whole-tile generation for the larger styles now also emits required `sleeping_bag` (any storey) and `tool_cupboard` (ground floor) slots; `required` stats/summary include `sleepingBags`/`toolCupboards`.
- Required package: old door/chest/furnace package **plus** Sleeping Bag (30 cloth from hemp) and Tool Cupboard (1000 wood, foundation/floor only). `materializeBlueprint` builds both for `/basegen` (sleeping bag stores `data.name`/`data.cooldownUntil`; cupboard stores `authorized: []`). `blueprintDemand` includes Stone Axe + Stone Pickaxe bootstrap (400 wood + 200 stone), a rock-only bootstrap harvest estimate and a real cloth/hemp path. Compact 1×2: raw **wood 3620 / stone 400 / cloth 30**; bootstrap 17 rock tree hits (425 wood) + 6 rock stone-node hits (214 stone); main gather 86 stone-axe tree hits (3195 wood), 4 stone-pickaxe node hits (186 stone), 3 hemp plants (30 cloth). Builders self-authorize on the cupboard they install (ActionRuntime `cupboard_authorize`/WorkerRunner `authorizeCupboard`) so later orders pass the 50 m gate; clearing authorization or removing a piece reopens work and is recovered.
- `/basegen` verification: `node dbg/base_blueprints_unit.js` (43). `/buildrequest` verification: `node dbg/construction_b_unit.js` + real-Edge `dbg/construction_b_browser.js`. See README “Base-game prerequisites” and “Slice A/B retrofit”.


## Dense furniture banks (owner revamp 2026-12-25)

The earlier per-tile-centre reservation described above is still accepted for
old saves and the compact/hut exact templates, but generated normal bases now
pack furniture on shared tiles:

- `slot.pose` is the exact final tile-local pose; `slot.access.cell` is the ONE
  tile the piece is installed on, and several slots may share that access cell.
  Shared slots carry `slot.packed: true`; `slot.footprint.radius` is kept for
  compatibility. The scheduler still groups/installs by `slot.id` and exact
  pose; `_tryInstallSlot` and the real `place` action are unchanged.
- Furnace bank poses (tile centre origin, inner wall face ±1.375 m):
  `(-0.80,-0.80)`, `(0.80,-0.80)`, `(0,0.75)`. K required furnaces are
  distributed `[2]` for K=2, `[3]` for K=3, `[2,2]` for K=4, `[3,2]` for K=5,
  `[3,3]` for K=6 — one bank tile for K≤3, two for K=4..6. `rules.requiredFurnaces`
  is the crew-scaled desired count (2/3/4/5/6 for crews 1–3/4–7/8–11/12–15/16),
  no longer clamped by whole-tile capacity. Optional leftover furnace positions
  are added on the same bank tile before whole-tile optional storage spots.
- Storage bank (one tile): chest `(0.945,0,yaw π/2)`, sleeping bag
  `(-0.89,0,yaw 0)`, Tool Cupboard `(0.055,0,yaw π/2)`; slot order chest → bag
  → cupboard. Crew-scaled extra bags still use `planCrewBagPoses` (now with more
  free tiles).
- Validation: a pose need not be the tile centre, but its host must be the
  access tile, every accepted type's real `DEPLOY_SPECS` footprint must lie
  inside the inner faces (±1.375 m), and furniture slots on one storey must not
  overlap (2 cm margin). Conservative route blocking still treats each access
  tile as occupied once and requires an adjacent reachable free tile per slot.
  Whole-tile centre poses remain valid for backward compatibility.
- Stepped blueprints: `arrangeSteppedFurniture` moves packed banks as units so
  relative poses survive `/basegen` slope planning.
- Exports: `FURNACE_BANK_MAX`, `INNER_HALF`, `FURNACE_BANK_POSES`,
  `STORAGE_BANK_POSES`, `furnaceBankCounts`, `furnitureBanks(bp)`,
  `furnitureRealShapes`, `shapeInsideTile`, `furnitureShapesOverlap`.
  `maxWholeTileFurniture` stays exported as a legacy capacity helper only.
- Evidence: `dbg/base_blueprints_unit.js` (50/50), `owner_feedback_basegen_unit.js`
  (11/11; 6-bot tower/4-bot shed put all 3 required furnaces on ONE ground tile
  and chest+bag+cupboard on ONE storage tile), `stepped_foundations_unit.js`
  (59/59), real WorkerRunner/ActionRuntime packed placement probe (7/7 layouts
  including 3 furnaces on one tile with only one free neighbour and tower
  crew16 6 furnaces across two tiles). Bench host-tile check confirmed all 3
  tower furnaces on `foundation:c3r2` and storage+bag+cupboard on `foundation:c3r1`.
