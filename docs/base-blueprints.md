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

1. For `auto`, a few seeded `shed`/`lodge`/`townhouse`/`tower` layouts are tried at the aimed site using the normal shared-floor-level placement rules. For an explicitly requested normal style, that style is tried first, then simpler normal styles as preferences. Flat or gently varied ground still gets these larger varied bases.
2. If no joined multi-tile layout fits the terrain, the generator falls back to a **terrain-fitted `hut`**: one real square foundation at the aimed entrance, at its own local height. Its top is the highest sampled ground under the rotated 3x3 footprint + the normal 0.3 m rise; its stone skirt continues down to the lowest sampled ground - 0.6 m, so it becomes a low retaining plinth on a slope instead of refusing the slope.
3. The hut tries its door in many directions. It keeps the player-facing direction if the ground there gives a walkable step-up; otherwise it turns toward the uphill side so the doorway opens onto ground within the game's 0.55 m step-over. The hut is always the same six-piece sealed one-room structure, with real roof, doorway, door, furnace and chest. Its two furniture pieces share the single tile but use separate clear footprints: chest lengthwise along the left wall, furnace in the back-right corner, leaving a walkable strip from the door to a reachable stance.
4. Only then is the rest of that chosen blueprint generated/materialized. If even one hut foundation cannot be fitted on dry land inside the island with a reachable doorway, `/basegen` refuses privately and changes nothing. Live obstacles and world limits are also checked before any write.

Requested normal styles are therefore preferences, not guarantees on tight terrain. The success reply reports the actual style (`Compact hut`, seed, etc.); the installation record also has `requestedStyle` and `terrainFit` in the command event (`shared-level`, `shared-level-downgraded`, or `single-foundation-hut`).

The aimed point is the **outside threshold of the main entrance** for every style. On a flat site the base faces you and extends away. On a slope a hut may turn to face uphill; its foundation still starts at the aimed doorway. Success is one system chat line with the chosen style/seed/part counts. Everything is real owned world state, replicated with ordinary `build:add`/`deploy:add` messages, persisted and usable by players. Generated doors, furnaces and chests are installed by the command for free; this is a sandbox/spawning tool and does not charge materials.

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
- **Terrain-fitted hut variant:** `layout: 'single-room-hut'`, `style: 'hut'`, one foundation + four walls (one doorway) + one roof slab = 6 parts. Three required slots: door, chest, furnace. The storage and utility slots share `(0,0)` but have distinct local poses: rotated chest box at `(-0.94,-0.6)`, furnace circle at `(0.9,-0.9)`. `rules.entryStanceLocal` records the reachable stance `(0.12,0.35)` inside the doorway lane. It has no optional slot because its 3x3 m interior is full. Its local blueprint stores the standard foundation depth; `fitSingleRoomHutToTerrain` returns world `foundationBottoms` that `materializeBlueprint` stamps as a deeper plinth for that particular slope.

`materializeBlueprint` turns the target into plain build/deployable records. It does not touch a room. `server/commands.js` validates the site first, then installs all returned records atomically. `room.baseBlueprints` holds an installation record: blueprint, world origin/rotated yaw/base elevation, filled `slotId -> deployable uid` map, open optional slot ids, and build/deployable uids. It is included in `exportState()` and restored by `restoreState()`.

## What “valid” means here

`validateBlueprint` is separate from generation and checks the target rather than trusting its labels. Generation only returns candidates that pass it; tests also corrupt valid blueprints and assert rejection.

- **Real supported geometry.** Foundation/wall/floor descriptors, positions, facing, heights and supports match the client building geometry. Stairs use the client's L/U layout: 18 treads over 3 m, a mid-height landing, footprint inside its support tile, supported by the lower foundation/floor. Multi-storey bases leave a real open stairwell in the upper floor: no slab is placed above the staircase's arrival tile (this is necessary; a slab there blocks the climbing body at the mid-height landing in the actual game physics). The stairwell is surrounded by real upper floor slabs, and climbing exits onto the adjacent upper tile (`exitCell`) rather than onto its own seat tile. Every upper wall sits on its upper floor slab; upper slabs attach to the nearest real wall top; every part is structurally stable under the client's resistor-network stability rules (no piece at zero or less).
- **Sealed storeys and real doors.** Every exterior edge is a wall or doorway; interior partitions cannot leave an accidental opening. Every doorway has a required door; every door has a doorway. Exterior doors open from reachable ground inside. An airlock's two doors are distinct required doors around a ground-floor chamber.
- **Walkability, conservatively.** Every lower-storey tile is covered by a floor or roof except a deliberate open stairwell. Ordinary floor tiles are nodes at their storey (stairwell holes are not nodes); a staircase is a vertical link from its reachable lower-entry neighbour to its adjacent upper exit tile, which must be a real floor slab. Solid walls close edges; doorway edges are passable with the doors open. All free interior nodes must be one connected component and every exterior entrance must open into it. This tile model is deliberately stricter than continuous geometry. The real client physics walk is tested separately as described below.
- **Furniture cannot take the last route.** One deployable uses one reserved tile at its centre and the whole tile is treated as occupied in the route check. Generated candidates are checked with required furniture installed, then each optional spot is added only if the layout still passes with it filled. Passing with all optionals filled implies any subset is safe because removing reserved furniture only frees tiles. Every required and optional spot needs an open reachable adjacent tile on its own storey even when all optional spots are filled. Furniture never goes in the airlock, on a staircase or its entry/landing, or in an extra entrance tile. `validateBlueprint` also rejects an optional spot dropped into the airlock: the outer doorway would no longer open onto reachable floor.
- **World placement is a separate preflight.** `planBlueprintSite` checks real terrain relief and each doorway's step-up (at most 0.54 m, under the game's 0.55 m step-over), dry land, bounds and live obstacles. It uses real foundation footprint polygons and entrance approach samples. The base datum is local terrain peak + the normal 0.3 m foundation rise.
- **Hut validation.** The hut is validated against its one supported template (real piece descriptors, supports, geometry, stability and slots). Its two furniture pieces are checked with actual collision footprints (rotated chest box 1.5 x 0.84 and furnace circle r=.46): they must not intersect one another; the stance must lie inside the door's centre range for a 0.6 m body and clear both. `fitSingleRoomHutToTerrain` only chooses dry in-bounds foundations whose near-door approach is at most 0.545 m below the floor. Farther uphill hillside may rise above floor height; only the doorway meeting ground controls entry, and the real physics probe confirms walking down that hillside through the door onto the floor.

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

The browser probes use the flat dry location around world x=-221, z=-134 and fitting seeds `townhouse7` (U stairs) and `townhouse3` (L stairs). The terrain-first probe uses the naturally sloping spawn hillside at world x=216.25, z=116.55; asking for `/basegen tower steep-test` there selects the compact hut, turns its door uphill, and the real player walks through it onto the terraced floor. A broad sample of dry island locations fitted the hut in all 700 sampled spots.
