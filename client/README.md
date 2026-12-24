# Dust browser client architecture

`main.js` at the project root is only the ES-module entry point (a single
`import './client/boot.js'`). The former ~12,000-line monolith now lives in
small, cohesive stages under `client/stages/`.

## Startup and contract

1. The browser loads `main.js` as a module.
2. `client/boot.js` imports the reusable ES libraries (`three.module.js`,
   `item-models.js`, `furnace-model.js`, `player-models.js`, `multiplayer.js`,
   `gun-models.js`, `gun-audio.js`, `operator-character.js`,
   `rock-formations.js`) and exposes their exports as globals: `THREE`,
   `DustRockFormations` (the landmark rock formation library: definitions,
   mesh builder, chunk-collider builder), `loadOperatorCharacter`,
   `OperatorCharacter`, `solveArmIK`, and the other operator exports,
   `createItemModels`, `buildFurnaceModel`, `updateFurnaceFire`,
   `FURNACE_BODY_PROFILE`, `BlockyPlayer`, `MultiplayerClient`. It awaits
   `loadGunModels()` before any stage runs, so the authored Rifle/Uzi geometry,
   PBR materials and embedded textures are available to the synchronous
   viewmodel/drop builders from the first equip. `loadOperatorCharacter()` awaits
   the rigged GLB + manifest at `assets/operator/`; the module and its
   `OperatorCharacter`/`solveArmIK` exports become globals for the later
   operator stage, with the legacy `BlockyPlayer` path retained as fallback.
   `makeGunStudioEnvironment`
   supplies their neutral reflection map; the root `gun-studio.html` is the
   transparent-icon renderer using the same loader. `gun-audio.js` exports
   `GunAudioEngine`, `gunAudioMixForDistance` and `GUN_AUDIO_CONFIG`: the
   per-shot pitched WAV playback graph and the remote distance gain/low-pass
   curve (no filter ≤100 m, real lowpass BiquadFilter beyond).
3. Boot appends the files in `CLIENT_STAGE_FILES` order as strict classic
   scripts, awaiting each `load` event. Classic scripts share the browser's
   global lexical environment, so one stage's top-level `const`/`let`/function
   declarations are directly visible to every later stage. This is intentional:
   it gives one live game instance without importing every helper through a
   huge import map. **All new client code must go into the appropriate stage
   (or a new reusable ES module explicitly imported by the stage), never back
   into `main.js`.** The first classic entries are `../shared/terrain-height.js`
   (`DustTerrain`: deterministic noise/height field used by stage01 and Node
   navigation) and `../shared/game-rules.js` (`DustRules`: item catalog/stack
   limits, recipe costs/timings, resource totals, swing timings and core gun
   specs). Node requires the same modules for authoritative bot actions and
   cover/navigation geometry.
4. Stage 17 finishes by calling the deferred `selectHotbar(0)` initializer and
   then creates/starts `MP`, the WebSocket room client, and publishes the
   `window.__island` diagnostic facade. Browser probes rely on that facade.

### Rules for editing stages

- Preserve manifest order unless you also audit initialization-time calls.
  Function declarations in a later classic script are NOT hoisted into an
  earlier script while that earlier script is executing. Therefore earlier
  top-level initialization code may only call functions/constants from its own
  or earlier stages. Runtime callbacks (animation, input, network) run after
  all stages load and may call anything.
- Shared collider/floor registration helpers live in stage 04 because stage 05
  registers resource colliders during initialization. The hotbar initializer is
  deferred to stage 17 because it calls `exitBuildMode` from stage 12.
- Keep comments with the code they explain. Add a section header to the file
  whose responsibility you are changing.
- `client/boot.js` is the only module bootstrap; the root `main.js` should stay
  tiny. Existing ES feature modules (`item-models.js`, `furnace-model.js`,
  `player-models.js`, `multiplayer.js`) remain separate reusable libraries.

## Stage map (load order)

| Stage | Responsibility | Key exports / debug surface |
|---|---|---|
| `stages/01-foundation.js` | Runtime flags (`MP`, remote-apply guard), config constants, seeded Perlin noise, island height field. | `THREE` is global from boot; `withRemoteApply`, `noise*`, `heightAt`, movement constants. |
| `stages/02-world-scene.js` | Renderer/camera/scene, lighting/fog, sky day-night cycle, terrain mesh, ground detail textures, tree geometry/textures/meshes. | `scene`, `camera`, `renderer`, `updateSky`, `makeBarkTexture`, `makeLeafTexture`, species/tree geometry. |
| `stages/03-cabin-ground-foliage.js` | Cabin model/colliders, terrain/ground samples, solid prop-top helpers, foliage scatter and grass variants. | `cabin`, `groundAt`, `playerGroundAt`, `propSurfaceAt`, `foliageAPI`. |
| `stages/04-collision-world.js` | Short-grass carpet, collision footprints/hulls, fallen wood, cell-bucketed collision grid, shared add/remove collider + floor registration. Its live `colliders` array is read by the multiplayer stage as the authoritative scene-side source for `/walkto` dynamic obstacle sync (types 0/2/3 plus original cabin type-4 identities captured at welcome). | `cells`, `addCollider`, `removeCollider`, `addFloor`, `removeFloor`, `resolvePolygon`, `pushOutBox`. |
| `stages/05-resources-sparks-ocean.js` | Harvestable ore nodes/models/distribution, tool sparks, blood droplets/update, ocean mesh/waves. | `resourceNodes`, `RESOURCE_TYPES`, `spawnToolSparks`, `spawnBloodSplatter`, `water`, `updateWater`. |
| `stages/05a-rock-formations.js` | Landmark rock formations runtime glue: owns the fog-capped flat-shaded `rockFormationMaterial`, empty-at-boot `rockFormationRecords`, `spawnRockFormation(id,x,z,{yaw,scale,y,sink})` (seats on terrain, adds the mesh + one t:3 collider per convex chunk through `addCollider`, tags `navExclude` pebbles), `removeRockFormation`/`clearRockFormations`, and the `rockFormationsAPI` debug/placement handle. Loaded after collision + resources, before player physics. | `rockFormationsAPI` → `window.__island.rockFormations` (`spawn`, `remove`, `clear`, `list`, `count`, `defs`, `ids`, `info`, `navCircles`, `seatHeight`), `rockFormationRecords` (read by building-placement conflicts), `rockFormationMaterial`. Nothing is spawned by this stage at startup. |
| `stages/06-player-input-physics.js` | Player position/velocity/vitals variables, pointer-lock/mouse/keyboard, ladder-zone math and `updatePlayer`. | `pos`, `vel`, `keys`, `BUILD` state shell, `updatePlayer`, `ladderZoneAt`, `damagePlayer` inputs. |
| `stages/07-items-visuals-icons.js` | Item catalog/stacks, tool/bow/resource/deployable mesh builders, generated PNG icon URLs; Rifle/Uzi catalog entries, 128-stack reserve ammo, rendered transparent `icons/*.png` URLs, brass bullet icons and gun studio lighting. | `ITEMS`, `MAX_STACK`, `buildAxeMesh`, `buildBowMesh`, `buildArrowMesh`, icon URL helpers, `GUN_STUDIO_ENV`. |
| `stages/08-inventory-vitals-ui.js` | Spawn-default inventory factory, inventory grid state, chat, vitals HUD, damage/death/respawn dialog, Escape options and Q/Tab/Escape menu routing. `craftOpen` is declared here so earlier input code can reference it. Chat lines preserve server `system:true` feedback styling and normal text uses textContent. | `inv`, `makeDefaultInventory`, `renderVitals`, `enterDeath`, `respawnPlayer`, chat helpers. |
| `stages/08a-crafting.js` | Crafting catalog (`CRAFT_CATEGORIES`, `CRAFT_RECIPES`, per-recipe `timeMs`, default5000), UI DOM render, exact ingredient consumption, FIFO timed queue, completion/overflow delivery, click cancellation/refunds, `updateCrafting(dt)`, `craftAPI` exposed at `__island.crafting`. | `CRAFT_RECIPES`, `CRAFT_CATEGORIES`, `craftEnqueue`, `craftCancel`, `updateCrafting`, `openCrafting`, `closeCrafting`, `craftAPI`. |
| `stages/09-viewmodel-dragdrop.js` | Held-item viewmodel pose/sway/swing-aware rendering, weapon equip/hotbar selection, inventory drag/drop, screen-to-ground ray march (default build fallback, `{strict:true}` null sky result for chat commands); `GUN_VIEW_POSES` fitted photo poses, separate fixed-lens `gunViewScene`/`gunViewCamera` overlay pass, studio fill, camera-local gun effects group and spring-driven view recoil offsets. | `vmGroup`, `GUN_VIEW_POSES`, `gunViewCamera`, `gunViewScene`, `gunFxGroup`, `equipViewmodel`, `selectHotbar`, `startDrag`, `screenToGround`. |
| `stages/10-building-placement.js` | Building piece catalog/materials, polygon/edge geometry helpers and `computePlacement` for foundations/walls/floors/stairs. | `BUILD_PIECES`, build materials, `foundationPoly`, `polyEdges`, `computePlacement`. |
| `stages/11-building-visuals-commit.js` | Builds piece meshes/details/colliders/floors from descriptors; commits/removes pieces; solves foundation-rooted stability percentages and cascading collapse; shatters removed pieces into physical exact-triangle shard meshes and updates/cleans them. | `buildPieceInto`, `describeBuildPiece`, `commitSlot`, `removePiece`, `computeBuildingStabilityReport`, `recalculateBuildingStability`, `spawnBuildingShards`, `updateBuildingShards`, `buildingShardsAPI`. |
| `stages/12-building-aim-ui.js` | Candidate generation/ranking, gaze-only aim candidates, ground aim, ghost preview cache, radial menu, build HUD/input/debug API. | `candidatesFor`, `lookCandidatesFor`, `updateGhost`, `buildAPI` (`window.__island.build`). |
| `stages/13-deployables.js` | Doors, ladders, clay-furnace placements/models, furnace simulation/UI/drag-drop/hold-E radial, door-mounted code-lock model/lights/keypad modal/hold-E radial/knock/zap, deployment removal and deploy API. | `DEPLOY`, `deployAPI` (`window.__island.deploy`), `deployAPI.codeLock`, `placeDoor`, `placeLadder`, `placeFurnace`, `placeCodeLock`, `applyCodeLockState`, `openCodePad`, `openCodeLockRadial`, `removeDeployable`, `tryPlaceDeployable`. |
| `stages/14-death-backpack.js` | Detached physical ragdoll limbs, shared lootable canvas backpack model/storage UI/drag-drop, debug APIs. | `corpseLimbs`, `spawnCorpseFromAvatar`, `updateCorpses`, `backpacks`, `openBackpack`, `backpackAPI`, `corpseAPI`. |
| `stages/15-drops-thrown-bow.js` | Dropped-item pickup target/prompt, thrown-item physics, bow draw/fire state and arrow flight/stick logic; real GLB world models/ground-contact lift for dropped guns and clearing a firearm when the carried one is thrown. | `dropped`, `buildItemMesh`, `updateThrown`, `updatePickupUI`, `BOW`, `flyingArrows`, `updateArrows`, `tryFireBow`. |
| `stages/16-tools-chopping.js` | Swing timers/poses/tool impacts, procedural chop-mark decals, tree felling and log decay animations. | `updateSwing`, `chopHit`, `pickaxeHit`, `startFell`, `updateFallingTrees`, `updateFallingLogs`. |
| `stages/17a-guns.js` | Firearm gameplay: Rifle semi-auto 16 / Uzi automatic 30 magazines, 128-stack inventory reserve consumption/manual one-second timed reload/dry click (no auto-reload), trigger/cooldown, eased accumulating camera recoil, view recoil spring, muzzle flash/smoke sprites, world brass casing physics and vanish-on-ground, hitscan fire request/obstruction cap, diagnostics API. | `GUN_SPECS`, `GUN`, `GUN_FX`, `gunAPI` (`window.__island.guns`), `startGunTrigger`, `tryFireGun`, `reloadGun`, `updateGun`, `updateGunEffects`. |
| `stages/17b-medical.js` | Held Bandage application: real 3 s LMB timer, +5 health only at completion, consumes one physical stack, and drives the existing gold clockwise-clear `.reload-pie` over its hotbar inventory icon. Loaded after guns and before the loop. | `BANDAGE`, `tryApplyBandage`, `cancelBandage`, `updateBandage`, `bandageAPI` (`__island.bandage`). |
| `stages/17c-explosives.js` | C4 charges: procedural charge model, held-left-click throw (`throwC4FromHand`, one live `c4Live` charge per click from the selected stack), sticky contact against tagged building/door colliders, parent-follow attachment, blinking 7 s fuse, explosion VFX and offline 2-hit building/1-hit door demolition. A C4 dragged out of inventory uses stage15's ordinary inert drop (no live flag/phase, pickable). Loaded immediately after medical, before the network loop. | `buildC4Mesh`, `throwC4FromHand`, `c4ContactTarget`, `armC4`, `updateC4Charges`, `c4ApplyArmed`, `c4ApplyExploded`, `c4API` (`__island.c4`, with `charges`, `inert`, `throwHeld`). |
| `stages/17d-respawn.js` | Per-section resource stewardship: counts initial trees/ore kinds/hemp into 450 m targets, waits 60 s on dead records, samples Perlin-weighted green/collider-clear replacements and applies authoritative respawn broadcasts or offline local regrowth. | `respawnAPI` (`__island.respawn`), `updateRespawn`, `respawnApplyTree/Node/Hemp`, `respawnNetworkApply`. |
| `stages/17e-berries.js` | Red fruit slices on existing 2× bushes, one instanced berry mesh, view targeting/E pickup, picked-slice hide/ripe matrix changes, room broadcast/snapshot/offline regrowth hooks. | `berryBushes`, `berrySlices`, `berryAPI` (`__island.berries`), `findBerryUnderView`, `tryPickupBerry`, `applyBerryPickMessage`, `applyBerryRipeMessage`. |
| `stages/17f-berry-eating.js` | Held Berries: real LMB one-second timer using the gold reload pie over its hotbar icon, consume one at completion and restore up to +5 hunger, cancel on holster/death. | `BERRY_EAT`, `tryEatBerries`, `updateBerryEating`, `berryFoodAPI` (`__island.berriesFood`). |
| `stages/17g-survival.js` | Live hunger and water over active game time: both drain at1/min normally and10/min while genuinely sprinting, fractional state with HUD tenth rounding, clamp0 and no drain while dead. | `updateSurvival`, `survivalAPI` (`__island.survival`), `SURVIVAL_RATES`. |
| `stages/17h-commands.js` | Chat administration effects: dynamic resource/tree/hemp materialization into reserved instanced slots plus persistent state/respawn registration; per-player noclip collision-free horizontal/vertical flight. | `commandAPI` (`__island.commands`), `setNoclip`, `updateNoclipMovement`, `findTreeByNetIndex`, `applyCommandResourceSpawn/TreeSpawn/HempSpawn`, `clearCommandSpawnedWorld`. |
| `stages/17b-operator.js` | Item-tooling and legacy operator layer loaded before the loop. Live remote players use `BlockyPlayer` in `player-models.js`, not this rig. First-person held-item animation (`opUpdateViewmodelAnimation`: additive `p/r/s` `viewOffset` keys + keyed movable parts; bow arrow follows edits; no first-person hands or arms). Pose Editor support: live stock keyframes for Axe/Pickaxe swing, Bow draw/release and equip raise (`opStockViewKeyframes`/`opAnimTimeline`), stock-anchored deltas and scale editing, real deletion of stock/custom keys via per-clip tombstones + absolute playback fallback (`OP_DELETED_STOCK`), **live BlockyPlayer world-prop tuning**: `OP_BLOCKY_CFG` for axe/pickaxe/bow/rifle/uzi (off/rot/scale relative to built-in held group), Blocky procedural clip phases (`worldAnimClips`, `worldAnimTimeline`), additive `OP_ANIM.world...worldOffset` + `globalThis.DustWorldItemTuning.resolve` consumed by `BlockyPlayer._applyHeldTuning`, `worldCfg` export, dedicated `opTunerWorld(cam)` real-Blocky preview with free orbit/pan/WASD/E camera. Operator-rig masters `opBuildHeldMaster` / `operatorBuildFpModel` for 29 non-clothing holdables remain internal first-person item assets. | `OP_EQUIP_STATE`, `operatorEquipmentSnapshot`, `applyOperatorEquipment`, `resetOperatorEquipment`, `operatorCreateAvatar`, `updateOperatorLocal`, `opCurrentCarryAction`, `operatorPublicAPI`, `opStockViewPose`, `opAnimTimeline`, `opAnimSeedStock`, `opBlockySetCfg`, `opBlockyTuningResolve`, `opWorldAnimTimeline`, `opWorldAnimSeedStock`, `opBlockyResetItem`, `opTunerWorld`, `DustWorldItemTuning`. |
| `stages/17-loop-multiplayer.js` | Deferred hotbar init, WebSocket room client/reconciliation/publish hooks, `window.__island` facade and `animate` loop; gun request publisher, authoritative gun/blood hit result adoption, overlay render pass after the world. Server-owned bot players use the same remote-avatar path and receive a `BOT · team` HUD roster tag from `isBot`/`teamId` (exposed on `remotePlayers`). Navigation slice 1b: automatic dynamic collision-catalog feed (`syncNavObstaclesNow`, triggered shortly after welcome, checked twice a second against a compact signature, and forced before `/walkto`); serializes live rendered colliders as conservative bounding circles, chunks `nav:obstacles` ops (≤3000 per part), exposes `stats.navSync`/`navSyncCount`; reset signature on each welcome. | `createGameMultiplayer`, `MP`, `publishGunFire`, `animate`, `window.__island` (including `guns`, `GUN_VIEW_POSES`, `vmGunPose`, `bandage`, `hemp`, `operator`). |

## Where to make common changes

- Gameplay-cost/yield data shared with the server: edit
  `shared/game-rules.js`, not a duplicate literal. Presentation and effect-only
  fields (icons, Three materials, view recoil, etc.) stay in their client stage.
- Terrain shape/noise shared with server navigation: edit
  `shared/terrain-height.js`; stage01 only consumes `DustTerrain`, and Node's
  navigation browser probe checks the rendered/client samples agree.
- Chat slash commands: stage17 `MP.sendChat` attaches the strict centre-screen
  ground hit for `/spawnbot` and `/work`. For `/work` it also attaches bounded
  `scene.resources`/`scene.trees` rows from the actual client-rendered
  deterministic nearby scenery; server validates/uses them only to establish
  the sandbox work camp. Stage08 renders blue `system:true` Dust replies.
  Server parsing/validation lives in `server/commands.js`.
- Phase 4 bot work still uses ordinary replication for physical effects:
  pickaxe `equip` updates bot `tool`; `gather` sends normal `resource:hit` and
  swing poses; navigation sends `player:state`; `deposit` sends `chest:set`.
  Live HUD-only progress is a new transient `worker:task` message handled in
  stage17 `S.tasks`/`MP.botTasks`; it is not persisted or part of player
  inventory. Stage17 renders `#worker-hud` (index styles) with textContent-only
  dynamic activity/counts and progress fill. Room welcome includes current
  task projections; leave removes them. World effects remain ordinary world
  messages and the browser proof never drives the bot.
- Movement/ladders/vitals: stage 06 (render HUD in 08; network state in 17).
- Graphics quality / low-end profile: `DUST_QUALITY` is detected in stage 01
  before the renderer exists (`?quality=low|high`, `localStorage['dust.quality']`,
  or automatic integrated-GPU detection); `window.__island.quality` exposes
  the active mode, render scale and LOD counters. Stage 02 owns renderer
  creation, MSAA/DPR and the shared LOD distance; stage 03 owns the camera-
  distance tree/foliage compaction (`updateLowEndTreeFoliageLOD`), stage 05
  owns shader-ocean, hemp/berry/resource culling and low-end detail, stage 04
  owns low short-grass geometry/fade, stage 13 limits the furnace light pool,
  stage 17e compacts berries (`updateLowEndBerryLOD`) and stage 17-loop calls
  the per-frame LOD/adaptation hooks plus one-time `applyLowEndMaterialDowngrade`.
  The high-quality path is unchanged; keep new low-end-only work behind
  `DUST_QUALITY.lowEnd` so the 300 m / full-PBR probes stay valid.
- Escape options/mouse look: stage06 holds `MOUSE_LOOK_BASE=0.0022`,
  `MOUSE_SENSITIVITY {min:.2,max:3,step:.05,default:1}` and live
  `mouseSensitivity`; its mousemove handler multiplies normal yaw/pitch and
  Alt free-look deltas. Stage08 `applyMouseSensitivity` drives the
  `#mouse-sensitivity-slider` / `#mouse-sensitivity-value` percentage readout
  and clamping; `__island.mouseSensitivity` exposes it to probes. Option widget
  markup/styling is in root `index.html` beside the FOV slider.
- Landmark rock formations: model geometry, palettes, chunk collision slices
  and `buildRockFormationColliders` live in the root `rock-formations.js`
  (preview at `/rock-studio.html`); client placement/mesh/collider wiring is
  `rockFormationsAPI` in stage 05a; `navObstacleTriple` in stage 17 adds each
  collider's reachable-level circles to the live navmesh feed (and skips
  `navExclude` pebbles). Large chunks register in every collision grid cell
  they touch via `gridHalfX/gridHalfZ` in stage 04. The map placement pass is
  intentionally not wired yet — call `spawn` from wherever formations should be
  scattered.
- Crafting: stage08 is the only owner of `let craftOpen`; stage08a adds catalog,
  rendering and timed queue. `animate` in stage17 calls `updateCrafting(dt)`
  before render. Q normal→crafting; Q from inventory→crafting; Q/Tab from
  crafting→inventory; Tab inventory→normal. Esc from inventory/crafting/
  furnace/backpack/keypad closes it then calls `openOptions()`; options close
  requests pointer lock (normal). Inventory/crafting/furnace are non-modal for
  movement in stage06: keydown excludes only modal dialogs/death/radials, the
  ground fwd/strafe and Space jump gates no longer exclude invOpen/furnaceOpen,
  and `openFurnace` no longer clears keys. Stage07 holds the new `gunpowder`
  item + drawn icon; stage17 exposes `__island.crafting`. Probe:
  `dbg/task57_crafting_queue.js`.
- Chests/free placement: stage13 owns `buildChestModel`, chest/small-chest
  models, free furniture ray validation, R quarter-turn rotation and the chest
  sidebar/grid/drag transfers. `chestOpen` lives in stage08 with all modal
  guards; chest is another non-modal workbench (movement allowed) and Escape
  closes it then calls `openOptions()`. Stage09 handles inventory->chest,
  chest->inventory and chest->chest drops; stage15 builds the upright dropped
  model; stage17 handles `deploy:add` chest state and `chest:set`; server
  sanitizes the fixed 48/18 lists. Probe:
  `dbg/task57_chests_free_deployables.js`.
- Item-panel UI language (required reading before future menus): root README
  "Item-panel design language" plus the marked CSS block at the end of
  `index.html`. Inventory geometry is immutable; all secondary panels go in
  the left sidebar with compact square `rgba(225,228,228,.20)` slots, neutral
  translucent sheet, white sans-serif heading and only essential controls.
  Stage13 furnace UI keeps its hidden legacy readout nodes for compatible
  diagnostics but visibly renders only `Furnace`, six icon/count slots and
  `#furnace-toggle`; there is no `#furnace-take` button. `openFurnace` adds
  `furnace-open` class only for z-index, never inventory positioning.
- Add/edit an item or inventory icon: stage 07 (`ITEMS`, builder helpers).
- Model-rendered icons: `dbg/render_item_icons.js` builds each real world model
  via `buildItemMesh`, renders in its own transparent studio and writes
  `icons/<id>.png` plus root `item-icons.js` (`ITEM_RENDERED_ICON_URLS` data
  URLs). `client/boot.js` imports it before stage07, which assigns the images
  to the fourteen `RENDERED_MODEL_ICON_IDS` and tags `iconModel`/`iconKind`.
  Re-run the script with the server up after changing a model or its pose
  (studio orientation map `ORIENT` only presents the existing mesh).
- Dropped item models: stage15 `buildItemMesh` uses `TOOL_DROP_SCALE=.245`
  for axe/pickaxe and measured `restLift` (box.max.z for the +PI/2 lying
  rotation) and `buildDroppedDeployable` reuses stage13
  `buildDoorModel(false)`/`buildLadderModel(false).root` for door/ladder
  drops. Probe: `dbg/task55_model_icons_world_models.js`.
- Death, ragdoll limbs, backpacks: stage 14 (respawn defaults in 08).
- Building rules/snapping/stability: stage 10 for placement rules, stage 12 for
  aimed ranking/ghost and stability debug queries, stage 11 for visuals/commit,
  stability graph solver/collapse and break-shard debris.
- Furnace/ladder/door/code-lock deployment, furnace UI, code-lock keypad/radial/lights: stage 13 (default inventory in stage 08, item icon in stage 07, network handlers/publishers in stage 17 and `server/room.js`).
- Arrows/throwing/pickups: stage 15; swing/tool hits/felling: stage 16.
- Building shard rest physics: stage11 `buildingShardGroundGap` transforms every
  local mesh vertex by the current rigid quaternion and compares its world Y to
  terrain at its actual X/Z. After burst bounces, `beginShardSettle` selects
  `buildingShardFlatTarget` (smallest local bounding extent = thin axis aligned
  with the local terrain normal, keeping the nearer hemisphere) and
  `updateBuildingShards` eases to it over `BUILD_SHARD_SETTLE_TAU`, re-seats
  the real support vertex each frame, then sleeps flat. Do not revive the old
  rotated-AABB `extentY` rest test. Diagnostics: `stats.settled`, rec fields
  `support`, `thinAxis`, `settling`, `restGap`, `restNormalDot`,
  `settledAge`; probe `dbg/task54_shard_rest_quality.js`.
- Firearms/models: `gun-models.js` (GLB parser/cloner/studio env), stage 07
  catalog/icons, stage 09 held overlay poses, stage 15 world drops and stage
  17a gameplay; network handlers are in stage 17 and `server/room.js`.
- Gun audio: `gun-audio.js` owns `GunAudioEngine` (WAV decode, per-shot pitch
  rates, local/remote node graph, gain/lowpass curve, event diagnostics).
  Stage 17a calls it for local shots and `receiveRemoteShot` handles replicated
  shots; stage 17's `applyRemoteGunShot` supplies observer distance and the
  attacker id.
- Other players holding/firing guns: `player-models.js` `BlockyPlayer` lazily
  builds `remote-held-rifle` / `remote-held-uzi` GLBs under `gunAnchor`, poses
  both arms for them, exposes the authored `gun-muzzle-world` marker, and owns
  the damped `fireGun` spring plus `root.userData.animation.gunKick/gunShots`.
- Tracers and world flashes: stage 17a `spawnGunTracer` / `updateGunTracers`
  (white camera-facing ribbon at 720 m/s with fading tail) and
  `spawnWorldMuzzleFlash` (main-scene sprites for remote shots); stage 17 calls
  `gunAPI.receiveRemoteShot` for `gun:fire` observers and updates tracers after
  the multiplayer update every frame.
- Impact sparks and tuning: stage 17a `gunWorldHitDistance` bisects the first
  blocked march sample to the real surface; `spawnGunImpactSparks` reuses the
  stage 05 additive spark pool (`gun-impact`, Rifle16/Uzi10 particles) and is
  invoked on offline local impacts, on the local `gun:fire` echo for online
  landings/hitPoints, and for observers with `worldHit` in stage 17. Firearm
  cadence lives in both `GUN_SPECS` tables (Rifle300ms semi-auto, Uzi100ms
  automatic). `GUN_VIEW_POSES.uzi.rest.p[1]` is `-0.13821852` (lowered2.8cm);
  each gun pose's `sway.walkSprint`/`.sway.look` (`0.38`/`0.32`) scales the
  actual `VM_SWAY` and `VM_LOOK` offsets in `updateViewmodel`, while other
  held tools/bows remain at the original full sway. `guns.stats.spark*`,
  `guns.stats.lastSparkPoint`, `window.__island.sparkStats.active` and
  `GUN_VIEW_POSES[id].sway` are the live diagnostics.
- Intense recoil / larger flash: `GUN_SPECS` cameraRecoil is now Rifle
  rise`.036` / horizontal`.0135`, Uzi`.018` / `.0075` (3x previous), with
  original tau. First-person `GUN_VIEW_POSES[*].view.impulse` is240 Rifle /
  162 Uzi (3x80/54), same spring stiffness/damping/pose coefficients;
  `BlockyPlayer.fireGun` remote impulses are288/186 (3x96/62). Local
  `GUN_SPECS.flashSize` is.290/.224 and remote world `spawnWorldMuzzleFlash`
  core base is.64/.47 (all exactly2x); tongue sizes/spacing derive from those
  bases, while flash life/count/opacity and smoke/casings remain unchanged.
- First-person smoke ordering: stage17a `spawnGunMuzzleFx` gives the smoke
  sprites `depthTest:true`, `depthWrite:false` (transparent pass,
  `renderOrder` 850+i) in the same `gunViewScene` as the opaque GLB so the
  nearer gun occludes them. They spawn 1.2–3.6cm down-range of the real muzzle
  socket (`z: -…`) and drift further along camera −Z with a gentle upward/outward
  spread; the additive flash remains on top. `guns.smokePuffs` reports the
  material flags; `dbg/task51_gun_smoke_depth.js` checks both the drift vectors
  and real GPU pixel occlusion for Rifle and Uzi.
- Outside darkness on all held models: `02-world-scene.js` publishes
  `worldNightAmount` from sky `nightT`; stage09
  `tintViewmodelObject`/`applyViewmodelNightLighting` stores each cloned
  material's original `color`/`emissive` in `userData.vmNightBase` and scales
  it each frame toward `VIEWMODEL_NIGHT_TINT = {r:.24,g:.28,b:.38}` at deep
  night. Called after `updateSky` in `animate` and after equip. Covers every
  `prepareViewmodelObj` model (tools, bow + overlay, resource chunks, wood,
  blueprint, furnace) and both studio-overlay guns; HUD/sprites/tracers are
  not tinted. `window.__island.viewmodelLighting` reports the live amount,
  effective RGB, current weapon, studio flag and world lights.
- Hotbar ammunition badges / timed reloads: stage 08 `buildSlots` no longer
  creates the old1–6 `.num` labels; `renderSlots` asks
  `window.gunMagazineForSlot(id)` (installed by stage17a) for each hotbar
  firearm and writes the plain loaded-round number to `.count.ammo-count`
  (`empty` class for red0). Every shot/completion calls `renderSlots`.
  Stage17a `GUN.reloading` holds nullable per-gun entries `{weapon, startedAt,
  durationMs:1000, remainingMs, progress}`; `GUN_RELOAD_MS=1000`.
  `tryReloadGun()` (R or `gunAPI.reload()`) only starts a timer when holding a
  gun, not full and matching reserve exists. `updateGunReloads(dt)` subtracts
  game-dt each `updateGun`; firing is blocked while an entry exists and dry
  firing never calls a reload. `finishGunReload` transfers real reserve rounds
  at completion. `cancelGunActions` cancels via `cancelGunReloads`;
  `updateGunReloadUI` toggles `.slot.reloading .reload-pie` and sets
  `--reload-gone = progress×360deg` (conic-gradient gold remaining wedge starts
  at full360° and is removed clockwise over1s), plus dataset/aria values.
  `guns.state.reloading/reload/reloads` and stats started/completed/cancelled
  diagnostics are live. Updated `dbg/task42_guns.js` and UI tests assert the
  new manual semantics; `dbg/task50_manual_reload_hotbar.js` is dedicated.
- Server messages and debug API additions: stage 17 plus `server/room.js`.
- Persistent reconnect/profile: `multiplayer.js` stores the server-issued
  opaque token in localStorage `dust.playerToken` and per-tab sessionStorage
  `dust.playerToken.session`, sends it as `?player=` on reconnects and adopts
  `welcome.you.token`. Stage17 on welcome applies the restored own snapshot
  records and raises local build/deploy/sequence counters past them; it
  restores character position/vitals/inventory/hotbar/guns/bow or clears
  stale local state when the server has no `restored` profile (e.g. deleted
  state file). It streams `player:loadout` on change and after welcome, and
  preserves existing reconnect/late-join behavior for other players. Detailed
  server schema/lifecycle is in root README "Persistent world state" and
  `server/README.md`.

## Verification

No build step is required. Run the game server (`node server.js`) and load the
page; probes under `dbg/` exercise the real browser client. At minimum run the
required suite from root `README.md` after changing stages. `window.__island`
exposes `scene`, `camera`, `renderer`, `inventory`, `build`, `deploy`,
`backpacks`, `corpses`, `multiplayer`, vitals and tooling helpers for probes.

## 2026-12-22 building tiers client notes (feature/building-tiers)

- `client/boot.js` loads `../shared/building-pieces.js` after `shared/game-rules.js` (it also merges the manifest helpers into `globalThis.DustRules`).
- `client/stages/10-building-placement.js` destructures the manifest helpers and builds `BUILD_PIECES` directly from `PIECES`; adds stone/metal/HQM material palettes and per-tier LOD materials. `client/stages/11-building-visuals-commit.js` keeps canonical Wood visual builders (and canonical physics for every tier via the original `buildPieceInto` path) and adds `buildStoneHighVisual`/`buildMetalHighVisual`/`buildHqHighVisual` (geometry-distinct per piece/tier), `buildLodPrimitive` (layer 1; camera enables layer 1; 40 m auto swap in `updateBuildingLOD`), `attachBuildVisualMeta`, `setPieceLod`, `rebuildPieceTierVisual` (in-place group children swap; same collider/floor objects). `build:add` remote application reads `msg.tier||d.tier` defaulting to Wood; `describeBuildPiece` exposes `tier/visualKey/hasLod/lodMeshes/lodVisible/lodActive/highVisible`. Stage 17 adds `applyRemoteBuildTier`, `inventory:set` (`applyInventorySet`), `build:rejected` (`applyBuildRejected`, removes optimistic piece with no debris/cost), `build:upgrade:rejected` feedback, `publishBuildUpgrade`.
- `client/stages/12-building-aim-ui.js`: `radialWedge(count=10)`; `placeFromAim` pre-checks/deducts Wood cost offline, online leaves authoritative charge to server; build bar shows Wood cost/affordability; new hammer upgrade radial reuses `#radial/#radialfx/#radial-cursor`, builds 4 fixed tier wedges, hub copy, CSS `.wedge.tier.disabled/.current` in index.html; opens on real RMB while holding hammer aimed at a placed structural piece, releases via real RMB-up; cancels on hub/greyed/invalid, Escape, left click, wheel, blur, death/UI/state changes. `window.__island.upgrade` exposes probe helpers (openRadial, hoverTier, quote, wedges, hub, release, cancel, targetAtCrosshair). Stage 07 adds `buildHammerMesh`, hammer/metal_door/armored_door procedural icons; stage 09 equips the hammer viewmodel; stage 13/14/15/17/17c use `isDoorType` and select per-door models/candidate type; `buildDoorModel(ghost, kind)` keeps Wood unchanged and adds distinct Metal/Armored geometry/materials; stage 16 adds a simple hammer swing; stage 17c uses `buildC4Hits(tier)`/`doorC4Hits(type)` (c4 API: `buildHitsByTier`, `doorHitsByType`).
- Lag fix: stage 17 nav sync cache (`navDirty`, `navCatalogSig`, `navCircles`, `navFlat`, `navStats` exposed as `multiplayer.stats.navSyncStats`); stage 04 `addCollider`/`removeCollider` call `window.__dustNavColliderChanged()` (cheap dirty flag), plus `mutePhysicsRegistration` guard used by wood visual-only tier rebuilds. Stage 06 virtual radial cursor also recognizes `window.__dustUpgradeOpen`; pointer-lock Esc guard includes it. Stage 07/09/15/16 include hammer; task probes updated in dbg (see README section added for this feature).

## 2026-12-23 Slice B command finalization

- `client/stages/17-loop-multiplayer.js` strict look-ray/scene routing now covers `/spawnbot`, `/buildrequest` and `/buildstatus`; the retired `/builddemo` token was removed. `/buildrequest` and `/buildstatus` still send the nearby deterministic rendered scenery as the provisioned known-source catalog (56 m resource / 64 m tree radius, bounded rows) alongside the strict aimed target; `/work` keeps its smaller 22/42 m scene window. Chat and `/help` feedback is server-authored; no client-side auto-spawn or materialisation path exists.
- Owner-feedback 2026-12-23: Wood foundation visuals in `stages/11-building-visuals-commit.js` now use the timber/plank palette (brown base slab, alternating wood trim, plank top with brass nails, timber triangle inlays) instead of the old grey stone materials; all other wood pieces stay unchanged. Stone/Metal/HQM wall top caps now use the real wall thickness instead of a 3 m square plate, and the HQM crest is a narrow gold rail. The `building_tiers_browser` probe checks the palette and top-mesh local extents and saves `dbg/building_tiers_wall_caps.png` in SHOT mode. Hut furniture positions in `server/base-blueprints.js` are widened to x=0.84 (small chest) and x=-0.90 (furnace), clearing a real 0.78 m center aisle.

## 2026-12-23 base-game prerequisites + Slice A/B retrofit (branch `feature/base-game-prerequisites`)

- **Starter kit / icons:** `client/stages/08-inventory-vitals-ui.js` `makeDefaultInventory()` returns `DustRules.starterInventory()` (one Rock at hotbar 0, one Torch at hotbar 1; selection 0). `07-items-visuals-icons.js` has the new tool/deployable builders (`buildAxeMesh(scale,'stone')`, `buildPickaxeMesh(scale,'stone')`, bare-cobble `buildRockToolMesh`, wood+cloth `buildTorchMesh` with `userData.torch={flame,ember}`/`noNightTint`, shared `buildLooseItemMesh`) and derives `RENDERED_MODEL_ICON_IDS = Object.keys(ITEM_RENDERED_ICON_URLS)` (36 rendered model icons; all flat canvas icon code removed). `15-drops-thrown-bow.js buildItemMesh` returns real models for every tool/item/deployable (bandage, berries, loose materials, ammo, rock/torch/stone tools, sleeping bag, tool cupboard). `17b-operator.js opBuildLooseHeldModel` delegates to the shared builder.
- **Tools/torch:** `16-tools-chopping.js` is driven by `DustRules.TOOL_TABLE` helpers (`toolCanHarvest`, `toolSwingInterval`, `toolYieldForHit`): axe/stone_axe→trees+logs, pickaxe/stone_pickaxe→nodes, rock→all three (1.4 s tree/log; node hit restates cooldown to 2.1 s from swing start); `SWING_ANIM` aliases stone_axe/stone_pickaxe to the metal poses and rock to the axe arc; `rockHit` picks the nearer tree/log/node. `__island.rockHit`, `swingCfg` (all tools) and `rules` are exposed. `09-viewmodel-dragdrop.js` equips the new tools (rock scale 0.11, torch 0.187, stone variants), owns `torchLit`/`toggleTorch()`/`setTorchLit()`/`setTorchLitState()`/`updateTorchLights(dt)` and the fixed 8-light (lowEnd 2) 12 m `torch-light-pool-*` PointLight pool (created before stage 13's warm compile; slot 0 local, rest nearest lit remotes from `MP.remotePlayers[].torchLit`/`avatar.getTorchTipWorld()`); flame/ember materials are `noNightTint` and keep depth ordering. `08` RMB branch: `vmId==='torch'` → `toggleTorch()`, else bow draw as before. `player-models.js` BlockyPlayer holds rock/stone_axe/stone_pickaxe/torch (flame follows `state.torchLit`, off when switching away) and generalises swing family; `operator-character.js` DEFAULT_CARRY maps the new tools to `tool`. `17-loop` streams `torchLit` in `player:state`, copies it in `cloneViewState`/`updateRemotePlayers`, handles `player:torch` (`applyPlayerTorch`), and calls `updateTorchLights(dt)` from `animate`.
- **Identity/operators/rename:** `17-loop` `applyWelcome` records `S.operator = you.operator`, `MP.operator` getter; `MP.rename(name)` → `player:rename`; `applyPlayerRenamed` updates own/remote names (roster + avatar), `player:rename:rejected` → `#character-name-status` via `applyRenameRejected`. `08` adds the Escape-options Character Name field (`#character-name-input/#character-name-apply/#character-name-status`, Enter applies, empty disables APPLY, 1–18 validation) and `renameUIAPI`; `client.name` follows the renamed name for reconnects. `?name=` no longer overrides a returning profile.
- **Death / respawn / sleeping bags:** `08` adds the horizontal `#death-bags` strip (`.death-bag` buttons with `.bag-name`/`.bag-state`, disabled cooldown styling, live `Cooldown m:ss` via `updateDeathBags(dt)`), `#death-notice`, and `respawnRandomBeach()` / `respawnAtBag(uid)` → `MP.requestPlayerRespawn(kind,bagUid)`; `applyServerRespawn(msg)` adopts the server-chosen beach/bag position; `respawnPlayer(spawn)`/`applyRespawnLocal(spawn)` remain the synchronous local reset used by offline/direct calls; `applyRespawnRejected` shows `#death-notice`. `applyDeathBagUpdate`/`setDeathBags` project `bags:state`/`bag:update`; `__island.deathUI` exposes the list/notice/elements. `enterDeath`/`applyRespawnLocal` reset `#death-bags`; `force`/state stay server-authoritative. `MP.requestPlayerRespawn` sets `S.respawnPending` so death-state packets stop streaming while the respawn op is in flight.
- **Deployables (13/14/12/10):** `13-deployables.js` adds `buildSleepingBagModel` (0.95×1.9×0.26 olive bedroll) and `buildToolCupboardModel` (1.15×0.70×1.68 plank cabinet, solid `t:4` box collider), `SLEEPING_BAG_SPEC`/`TOOL_CUPBOARD_SPEC`, `placeSleepingBag`/`placeToolCupboard` + `placeSleepingBagReplica`/`placeToolCupboardReplica`, ground-or-slab sleeping-bag candidate (`sleepingBagGroundCandidateAt`: dry terrain, slope, footprint support, collider/player/resource clearance) and slab-only cupboard candidate (whole footprint inside foundation/floor, 100 m spacing, covering-cupboard authorization), `ensureDeployGhost`/`deployCandidateFor`/`tryPlaceDeployable`/`removeDeployable` wiring, client pre-checks `coverCupboardReason`/`cupboardSpacingConflict` for all deployables and stage 10 `validateSlot` for structural ghosts. Hold-E radials reuse `#radial/#radialfx/#radial-cursor` via stage 12's `buildActionRadial/paintActionRadial/showActionRadial/hideActionRadial` and the shared `radialWedge(2)` highlight: sleeping bag = exactly `Rename` + `Give to Other Player` (owner only; non-owners get a private notice, no wheel); cupboard = dynamic `Authorize`/`Deauthorize` + `Clear authorization list` (disabled unless authorized); 0.32 s hold, tap-E self-auth for cupboards, Esc/blur/record-removed cancel, wedge click/E-release select. Bag dialog reuses `#bag-dialog` (`.codepad-panel` styling): rename (prefilled input, Enter/APPLY, server validation notice) and give (online human list with names + stable ids; click transfers; honest `player_gone`/`not_owner` notices). `hammerHit()` (called from stage 16's hammer impact) raycasts owned deployables, refuses Tool Cupboard/contents/locks/unauthorized/full inventory with notices, sends `MP.publishDeployPickup(rec)`. `17-loop` handles `bag:update`/`bag:rejected`/`cupboard:set`/`cupboard:rejected`/`deploy:rejected` (unsets optimistic record + returns the item + feedback)/`deploy:pickup:rejected` (feedback), and `applyRemoteDeployAdd` accepts host-less sleeping_bag replicas + copies `authorized`. Debug: `__island.bags`, `__island.cupboards`, `__island.pickup`, `__island.deployExtras`; `deploy.bagConfig`/`cupboardConfig`/`sleepingBags`/`toolCupboards`.
- **Slice A/B client payload:** `17-loop sendChat()` now includes `payload.scene.hemp` (`{id,x,y,z,radius,scale,yaw,variant}`) for `/buildrequest`/`/buildstatus`, alongside the existing resources/trees. No client-side command help/autocomplete hard-codes `hut` or `/buildrequest` styles (help is server-authored); `/help` is operator-only.
- **Probes:** `dbg/base_game_identity_browser.js` (19 checks: starter, operators, ME/reload/extra tab, Escape rename UI + broadcast/validation/URL, random-beach respawn, full 36-icon catalog audit + real crafting/inventory slots/screenshots), `dbg/base_game_tools_torch_browser.js`, `dbg/base_game_bags_cupboard_browser.js`, `dbg/base_game_prereqs_unit.js` (106 server checks), `dbg/probe_kit.js` (legacy-kit test fixture for older probes). All 47+ unit probes and the 163-check required suite are green on an isolated non-8021 server.
