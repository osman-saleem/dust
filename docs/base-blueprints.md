# Base blueprints and `/basegen`

`/basegen` generates a finished-base **target** and places it as ordinary building pieces and deployables on the ground you are looking at. The generator and blueprint data are server-side; no bot planner or bot building action is involved.

## Play

Aim at open, fairly flat, dry ground, press **T**, then:

```text
/basegen                         random style and seed
/basegen townhouse               that style, random seed
/basegen townhouse alpine-7      that style and seed (the same pair makes the same blueprint)
/basegen alpine-7                one token that is not a style is treated as a seed with auto style
/basegen help                    command help and the style list
```

Styles are `auto`, `shed`, `lodge`, `townhouse`, `tower`.

- `shed`: simple one-storey rectangle, usually one outside door; sometimes a small airlock.
- `lodge`: one-storey rectangle, L shape or T shape, with an airlock and often extra entrances or windows.
- `townhouse`: two storeys with a smaller upper floor and roof terraces.
- `tower`: three stepped storeys with two staircases.

The aimed point is the **outside threshold of the main entrance**. The base faces you and extends away from you. `auto` chooses a weighted style from the seed. All shapes, room contents and slot choices come from that seeded generator.

The command checks the complete site before changing the world: valid ground view from the server, dry land, every ground-foundation footprint, terrain height range, each entrance's landing step, island bounds, existing players/bots/trees/nodes/drops/deployables/buildings, and the world piece limits. Failure is reported privately and leaves no half-built base. Success is one system chat line with style, seed, storey/entrance/part counts and open spot ids. Everything is real owned world state, replicated with ordinary `build:add`/`deploy:add` messages, persisted and usable by players. Generated doors, furnaces and chests are installed by the command for free; the command is a sandbox/spawning tool and does not charge materials.

## Blueprint data

`server/base-blueprints.js` exports `generateBlueprint({ style, seed })`, `validateBlueprint(blueprint)`, `materializeBlueprint(blueprint, placement)`, `worldGeometry`, `installedSummary`, `availableSlots` and `restoreInstall`.

The returned value is JSON data with `schema: 'dust.base-blueprint'` and `version: 1`. It is in a local grid frame: +X right, +Z out of the main entrance, Y=0 at the finished ground-floor walking surface. Local transforms use metres.

- `seed`, `style`, `shape`, `title`, `storeys`, `footprint`, `bounds`, `grid`: how the target was chosen and its extent.
- `parts`: real supported game pieces in dependency order. Every part has a stable `id`, `nid` (1-based index, also the local numeric reference used by the real descriptors), `type`, `role`, `storey`, grid cell/edge metadata, `support` and `d`. `d` is the ordinary descriptor consumed by the game's renderer, colliders, floors and stability calculation. Walls carry `fid` (foundation host) or `sup` (floor host), floors carry `fid` or `snapFloor`, stairs carry `sup`, and all these numeric references point at an earlier part. Nothing in a generated blueprint uses a piece type outside the real catalog. Stairs also record `entryCell` (the adjacent lower tile they are entered from) and `exitCell` (the adjacent upper floor tile reached from the top tread).
- `slots`: all deployables allowed by the target. Each has `id`, `category`, `required`, `initial` (`installed` or `empty`), `accepts`, `pose` (`hostPartId`, local `x/z/base/yaw`), and a reserved `footprint.radius` equal to the largest accepted deployable. Furniture also has `access: { storey, cell }`.
  - **Required** slots are installed by the command: every `wall_doorway` has exactly one closed, unlocked required door; there is at least one required furnace (ground floor) and one required chest. On an airlock base this includes both entrance doors.
  - **Optional** slots start empty. Storage spots accept `chest` or `small_chest`; utility spots accept `furnace` only on the ground floor. A resident can put a compatible deployable at the slot's pose later. `availableSlots(install, world)` lists optional spots not yet matched by a real deployable in the room.
- `entrances`: the main entrance (`kind: 'airlock'` with distinct `outerSlotId`, `innerSlotId` and `chamber`, or `kind: 'door'`) plus any extra outside `door` entrances. A base can have more than one entrance.
- `spaces`: named functional areas by storey and grid cell (`airlock`, `stairwell`, `workshop`, `storage`, `living`). They are semantic labels for future planners, not extra collision objects.
- `expansionPorts`: reserved potential outside attachment edges (storey, inside/outside grid cells, wall part id, width). They are metadata for a future `expandbase`, not placed rooms. No room generator or command is added here.

`materializeBlueprint` turns the target into plain build/deployable records. It does not touch a room. `server/commands.js` validates the site first, then installs all returned records atomically. `room.baseBlueprints` holds an installation record: blueprint, world origin/rotated yaw/base elevation, filled `slotId -> deployable uid` map, open optional slot ids, and build/deployable uids. It is included in `exportState()` and restored by `restoreState()`.

## What “valid” means here

`validateBlueprint` is separate from generation and checks the target rather than trusting its labels. Generation only returns candidates that pass it; tests also corrupt valid blueprints and assert rejection.

- **Real supported geometry.** Foundation/wall/floor descriptors, positions, facing, heights and supports match the client building geometry. Stairs use the client's L/U layout: 18 treads over 3 m, a mid-height landing, footprint inside its support tile, supported by the lower foundation/floor. Multi-storey bases leave a real open stairwell in the upper floor: no slab is placed above the staircase's arrival tile (this is necessary; a slab there blocks the climbing body at the mid-height landing in the actual game physics). The stairwell is surrounded by real upper floor slabs, and climbing exits onto the adjacent upper tile (`exitCell`) rather than onto its own seat tile. Every upper wall sits on its upper floor slab; upper slabs attach to the nearest real wall top; every part is structurally stable under the client's resistor-network stability rules (no piece at zero or less).
- **Sealed storeys and real doors.** Every exterior edge is a wall or doorway; interior partitions cannot leave an accidental opening. Every doorway has a required door; every door has a doorway. Exterior doors open from reachable ground inside. An airlock's two doors are distinct required doors around a ground-floor chamber.
- **Walkability, conservatively.** Every lower-storey tile is covered by a floor or roof except a deliberate open stairwell. Ordinary floor tiles are nodes at their storey (stairwell holes are not nodes); a staircase is a vertical link from its reachable lower-entry neighbour to its adjacent upper exit tile, which must be a real floor slab. Solid walls close edges; doorway edges are passable with the doors open. All free interior nodes must be one connected component and every exterior entrance must open into it. This tile model is deliberately stricter than continuous geometry. The real client physics walk is tested separately as described below.
- **Furniture cannot take the last route.** One deployable uses one reserved tile at its centre and the whole tile is treated as occupied in the route check. Generated candidates are checked with required furniture installed, then each optional spot is added only if the layout still passes with it filled. Passing with all optionals filled implies any subset is safe because removing reserved furniture only frees tiles. Every required and optional spot needs an open reachable adjacent tile on its own storey even when all optional spots are filled. Furniture never goes in the airlock, on a staircase or its entry/landing, or in an extra entrance tile. `validateBlueprint` also rejects an optional spot dropped into the airlock: the outer doorway would no longer open onto reachable floor.
- **World placement is a separate preflight.** `planBlueprintSite` checks real terrain relief and each doorway's step-up (at most 0.54 m, under the game's 0.55 m step-over), dry land, bounds and live obstacles. It uses real foundation footprint polygons and entrance approach samples. The base datum is local terrain peak + the normal 0.3 m foundation rise.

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
node dbg/basegen_walk.js            # real physics: outside -> airlock -> foundation -> L stairs -> U stairs -> upper floor
```

The browser probes use the flat dry location around world x=-221, z=-134 and fitting seeds `townhouse7` (U stairs) and `townhouse3` (L stairs). Other locations/seeds may correctly refuse a large two-storey footprint when an approach is too steep or uneven.
