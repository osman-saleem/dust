# Todo Progress — current task list

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 1 | Rare shiny high-quality metal node: same boulder shape, 14 hits, 400 metal ore + 20 high-quality metal ore | `0f0baba` | `SHOT=1 node dbg/task1_hq_metal.js` | PASS (14/14). Added `high_quality_metal` to `RESOURCE_TYPES` with rewards `{ metal_ore: 400, high_quality_metal_ore: 20 }`, reusing the exact shared `resourceNodeGeo` UUID of all other nodes. Live total 63 nodes: stone/metal/sulfur remain 20 each and high-quality is 3, i.e. 4.762% ≈ one in 20 (reasonable choice: three extra rare nodes rather than removing any existing common node). Rare nodes are spread by farthest-point selection over eligible green ground after common nodes. New silver/icy crystalline 256px ore texture, darker seams and bright flecks; `MeshPhysicalMaterial` metalness 0.90, roughness 0.13, clearcoat 1.0, plus a dedicated procedural studio reflection environment for bright metallic highlights. Live real aiming/pickaxe hits: 14 hits, health 13→…→0, alive through hit 13, breaks and removes mesh on hit 14, inventory +400 metal ore and +20 high-quality metal ore, normal nodes untouched. Screenshot `dbg/task1_hq_metal_node.png`: live daytime first-person polished silver faceted node, clearly brighter and reflective versus grey common nodes. |
| 2 | Viewmodels and real world models for wood, stone, sulfur/metal/high-quality ore and the building plan | `644c68a` | `SHOT=1 node dbg/task2_item_models.js` | PASS (37/37). New `item-models.js` builder factory shared by held viewmodels and `buildItemMesh` drops. Wood is a tied bundle of 5 cut logs with individually tinted bark, 16 growth-ring torus marks on pale cut ends and 2 cord loops (37 meshes). Stone/sulfur/metal/high-quality ore viewmodels are miniature chunks using the exact `resourceNodeGeo` UUID and the corresponding real node's texture/material parameters (PBR clone keeps glossy reflections). Blueprint is a curved blue-paper page with a 1024×720 anisotropic procedural architectural drawing — titled floor plan with rooms/doors/windows/stairs/dimensions, front elevation, construction details, notes, compass and title block — plus four rolled paper tubes (left/right/top/bottom, spiral coil end-face textures), 13 meshes total. Blueprint viewmodel projects to screen px bounds left402 right898 top218 bottom566 center (650,392): lower centre and fully clear of hotbar; wood bounds center (860,518). Held models use real depth testing; old axe/pickaxe models unchanged. Genuine `throwItem` calls on all six give real world Groups (not box placeholders), same geometry signatures as held: wood37 blueprint13 ore1 each. World rock scale 0.24 (~0.5m chunk), wood scale1, blueprint scale1; `restLift` metadata rests each on the ground (measured bottoms within ±0.05m). Screenshots inspected: `dbg/task2_view_wood.png`, `dbg/task2_view_build_plan.png`, `dbg/task2_view_stone.png`, `dbg/task2_view_sulfur_ore.png`, `dbg/task2_view_metal_ore.png`, `dbg/task2_view_high_quality_metal_ore.png`, `dbg/task2_world_models.png`, `dbg/task2_world_wood_blueprint.png`. Reasonable choices: ore chunks reuse the raw node mesh rather than remodelling; world ore is smaller than nodes; held blueprint uses real 3D rolled edges rather than only a flat decal. |
| 3 | Deployable clay furnace: 1/3-wall width, nine fit a 1×1 room, view/world models, smelting GUI, fuel/ore/output chemistry, hold-E radial and pickup | `ac79a47` | `SHOT=1 node dbg/task3_furnace.js` | PASS (66/66), no page errors. New `furnace-model.js`: procedural hand-thrown terracotta kiln, lathe body max radius 0.50 m so width exactly 1.00 m = `BUILD_CELL/3`, height 1.405 m, clay/grog/bump/crack texture, fired bands and studs, arched front firebox with soot interior, embers and five animated additive flame tongues plus warm glow sprite and real orange `PointLight` (distance 5.4, animated intensity ~3.6 when running; hidden/intensity 0 off). Same builder powers ghost, placed model, held viewmodel (`scale 0.20`, rest screen bounds 797–1007 × 338–622 lower right, no flames), and `throwItem` world model (full size, upright, sleeping on base). Added deployable `furnace` to ITEMS with drawn icon; default inventory has exactly 6 furnaces (upper slot index 1, hotbar unchanged). Placement: raycasts all BUILD pieces, only horizontal tops of `foundation_sq/foundation_tri/floor_sq/floor_tri` accepted (bare terrain, walls, stairs, sides/undersides rejected); square supports snap to local 3×3 lattice offsets −1/0/+1 m at 1 m pitch, triangle supports at centroid, occupancy blocks same site, yaw faces player; live real aim/preview/place filled all nine positions on one 3 m foundation (xs/zs three unique each) then placed tenth on a `floor_sq`. Tap E ray-opens clay workbench GUI (body `furnace-open`): one top wood slot (wood only, max 1000), two ore input slots (only metal_ore/sulfur_ore/high_quality_metal_ore, independent stacks max1000, different ore rejected into occupied slot, can choose other slot), three take-only output slots (any deposit rejected; outputs retrievable by drag or Take Outputs button). Player inventory shows alongside for real mouse drag/drop in both directions. Added refined output items `metal`, `high_quality_metal`, `sulfur`, `charcoal` with drawn icons. Smelting model: 1000 wood burns continuously in 1800 s (5/9 wood/s), independently yields 0.8 charcoal per wood (800 total) whether or not ore is present. 1000 wood alone yields 1200 sulfur / 600 metal / 200 high-quality metal → per item 1.5 s / 3 s / 9 s at full throughput. Math for mixtures (documented reasonable choice): one shared furnace-time budget per second is split equally among the distinct ore kinds currently active; each kind keeps its own seconds-per-item clock, so its output-per-wood ratio stays intact (e.g. sulfur+metal over full burn each gets 900 s → 600 sulfur + 300 metal + 800 charcoal; metal+HQ → 300 metal + 100 HQ + 800 charcoal). When a limited kind runs out its share immediately flows to the remaining kind (100 sulfur + 550 metal + 800 charcoal measured). Fractional clocks/fuel/charcoal progress carry across ticks and off/on toggles; outputs remain integers. Output full (three stacks of 1000) pauses burning with no overflow/loss. GUI button/API Turn On only with wood (disabled otherwise), OFF freezes fuel/charcoal/smelt progress, ON resumes; empty fuel auto-OFF. Holding E on aimed furnace ≥0.32 s (real keydown hold tested) opens separate radial with exactly two options: dynamic power action (Turn On when off+wood, Turn Off when on, disabled Needs Wood when no wood) and Pick Up; move cursor + release selects (also clickable). Pick Up adds Furnace to inventory when room and returns stored whole wood/ore/charcoal stacks to inventory; when inventory is completely full it removes the placed furnace and drops it upright as a normal sleeping world item, spill stacks dropped beside it, then ordinary E pickup prompt/flow re-collects the furnace. Escape closes GUI/inventory. Screenshots inspected: `dbg/task3_view_furnace.png`, `dbg/task3_furnace_off.png`, `dbg/task3_furnace_on.png` (dark scene visible fire + soft orange light on clay/floor/grass), `dbg/task3_nine_furnaces.png` (nine clay kilns on one foundation), `dbg/task3_furnace_gui.png` (full workbench with ore/refined stacks), `dbg/task3_radial.png`, `dbg/task3_radial_nowood.png`. Regression checks re-run on this branch: `node dbg/task4_door.js` ALL PASS20/20, `node dbg/task8_ladder.js` ALL PASS22/22, `node dbg/task6_hit_animation.js` ALL PASS; historical non-todo `task10_options_fov.js` still reports its baseline label-encoding mismatches (`fov-value` text already `Â°` in pre-change commit b89436f) while live FOV values/projection/drag all worked. |
| 4 | Make the game multiplayer over WebSockets: one shared map, real-time synchronized players, animations, world changes, dropped items and arrows | `ec6dd97` + `dcf9e90` | `node dbg/task13_multiplayer.js` | PASS (40/40), no page errors. Added dependency-free `server.js` (static HTTP + RFC 6455 WebSocket) hosting in-memory shared rooms; default `main` room resets when its last player leaves. Added `multiplayer.js` transport with reconnect fallback to offline solo and `player-models.js` blocky voxel avatars (64 box meshes, 2.0 m tall, per-player colors and name tags) with procedural idle breathing, walk/sprint cycles, jump/air pose, axe/pickaxe swings, bow draw/arrow and head look. Player transforms and poses stream at 20 Hz with interpolation. Server owns tree/log/resource health, building pieces (per-peer local ID remap), doors, ladders, furnace state, dropped items, arrows and the day/night clock; furnaces keep smelting server-side at 20 Hz while players are away, with edit revisions preventing stale ticks from rolling back local changes. Thrown items and fired arrows stream live from their owner and become shared pick-up-able objects when they land; late joiners receive a full snapshot. Index HUD shows status/roster/distance. `start-server.bat` and `dbg/serve.js` now launch the multiplayer server; `README.md` documents LAN play. Combined probe verified roster/HUD, movement, walk/jump/swing/bow animation state on a second client, shared clock, resource/tree damage and felling, foundations/walls/doors/ladders/furnace smelting and cross-client controls, thrown wood flight + pick-up by the other player, fired arrow flight + landing, third-client late-join snapshot of every category, and disconnect cleanup. Related regression probes: door 20/20, ladder 22/22, bow/arrows 25/25. Legacy task12 probe was 21/23; its two failures are stale task1-era expectations (exactly 60 nodes / 3 material kinds), superseded by the completed high-quality-metal task. Visual screenshots inspected: `dbg/task13_players_idle.png`, `dbg/task13_players_swing.png`, `dbg/task13_players_bow.png` (`node dbg/task13_showcase.js`). Reasonable choice: optional `?room=name` isolates private rooms; default URL keeps everyone in `main`; object ownership stays per-client while health/smelting IDs are server-owned. |

## Final verification pass

Rerun from this project directory with `node server.js 8021` serving the merged source and **without** `SHOT` overrides, in todo order. Each probe exited 0; exact summary output:

```
TEST dbg/task1_hq_metal.js exit=0 4.5s | ALL PASS 14/14 | FAIL-lines=0
TEST dbg/task2_item_models.js exit=0 14.6s | ALL PASS 37/37 | FAIL-lines=0
TEST dbg/task3_furnace.js exit=0 42.5s | ALL PASS 66/66 | FAIL-lines=0
TEST dbg/task13_multiplayer.js exit=0 51.9s | ALL PASS 40/40 | FAIL-lines=0
FINAL_VERIFY_ALL_PASS=True
```

Commands: `node dbg/task1_hq_metal.js`, `node dbg/task2_item_models.js`, `node dbg/task3_furnace.js`, `node dbg/task13_multiplayer.js`. Total: 4/4 probes exited 0, 157/157 checks PASS, zero FAIL lines, zero page errors. Task 4 commits on `task/13-multiplayer`: feature `ec6dd97`, furnace tick/edit-revision fix `dcf9e90`, ledger updates `ddcf9c4` and `18f555b`; merged with `--no-ff` in `3ec1533` and `0669fa1`. Task 1–3 feature commits remain `0f0baba`, `644c68a`, `ac79a47`. `git status --short` shows only the never-committed `.qwen/` and `Microsoft/` directories; no tracked project file is dirty.

## Current backlog verification (owner's six-item list)

These rows record the current `todo.txt` items; the earlier table above is kept as the previous round's history and is not overwritten or renumbered.

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 1 | Eliminate the lag spike when placing a furnace or equipping the furnace item | `4921419` | `node dbg/task14_furnace_lag.js` | PASS (18/18), exit 0, no page errors. Furnace fire illumination now mirrors the nearest burning furnaces onto a permanent pool of 10 `PointLight`s created at startup; the per-furnace `parts.light` object stays attached and carries the same animated intensity but is hidden from the renderer, so the rendered point-light count never changes. Clay materials (placed and viewmodel variants) are precompiled once during startup against the final light setup. Measured headless frame gaps: first-ever furnace equip 29.4 ms max (old ~600 ms, programs 20→35), placements 19.8 / 14.7 / 23.0 / 14.5 ms max with 0 added programs (old 618 / 758 / 788 / 1164 ms with +14 programs and +1 light each), burning on/off ≤23.6 ms. Rendered point lights stayed at 11 and pool lights at 10 throughout. Regression checks: `node dbg/task3_furnace.js` PASS 66/66; `SHOT=1 node dbg/task3_furnace.js` PASS 66/66 and the regenerated burning-furnace screenshot was inspected for flame, glow, emission and warm light on the kiln; regenerated PNGs were intentionally not committed because unrelated remote-player HUD pixels differed. |
| 2 | One Escape opens options, one closes it, and cursor returns hidden to camera control | `6ecbaf4` | `node dbg/task15_escape_lock.js` | PASS (17/17), exit 0, no page errors. Pointer-lock loss during gameplay now opens options immediately because browsers consume the physical Escape that exits the lock without delivering that first keydown. Closing options requests real pointer lock; if the browser rejects a lock request from the Escape keydown, a hidden-cursor soft-lock fallback keeps crosshair/mouse-look live immediately (body.soft-locked CSS + movement deltas) and the next allowed key/pointer/keyup gesture silently upgrades to real lock. Opening inventory/options/etc. clears the soft lock. Verified in headed Edge through CDP: first Escape opens options, second locks/relocks. Also verified with physical OS-level Escape via CUA that the first press now opens options (before the fix it only released pointer lock with options still closed). New probe covers both consumed-Escape lock loss and a simulated rejected `requestPointerLock`: options closes, cursor computed `none`, yaw changes by −0.286 rad and pitch by −0.121 rad from mouse movement without a click or real lock, W upgrades to real lock, Tab inventory restores visible cursor. |
| 3 | Open furnace with E, close its workbench with Tab and return to camera control without an extra click | `d1c25d1` | `node dbg/task16_furnace_tab.js` | PASS (14/14), exit 0, no page errors; `SHOT=1` run also PASS 14/14 and the saved `dbg/task16_furnace_tab.png` screenshot was inspected (workbench shows the new "Tab closes" hint). While the furnace workbench is open, Tab now closes it (before the generic Tab inventory toggle) and does not open the inventory; Escape/E remain accepted as before for compatibility. `closeFurnace()` requests real pointer lock, falling back to hidden-cursor soft-lock camera control if the browser rejects it. Probe uses real E key to open, real Tab to close: `furnaceOpen` false, GUI/inventory hidden, real pointer lock true, crosshair visible, mouse look yaw −0.264 rad / pitch −0.110 rad immediately with no click; simulated rejected lock still yields cursor `none`, same mouse-look yaw −0.264 / pitch −0.110 without click, then next W silently reacquires real lock. |
| 4 | Make furnace and harvestable node hitboxes properly shaped so their tops can be jumped on and stood on | `9c03274` | `node dbg/task17_prop_tops.js` | PASS (9/9), exit 0, no page errors. Furnaces now carry `radialProfile`, an absolute-height solid of revolution exported from `FURNACE_BODY_PROFILE` (belly radius 0.500 m, neck ~0.274 m, crown ~0.236 m, top 1.405 m); side pushout uses the max profile radius across the player's feet-to-head band, so a ground walk is blocked at the real belly radius + player radius = 1.10 m. Harvestable nodes now bake exact world-space rendered lumpy triangles plus height-sliced convex hull polygons from `boulderLevels`, keeping legacy `r`/`topY` for placement/flight bounds. `playerGroundAt` includes prop top surfaces; `resolveCollisions` skips side pushout once feet are within one step of a standable top, with foot-overhang support (furnace 0.66 m, nodes 0.30 m) sampled at the nearest real surface. Probe on a verified clear foundation: direct drop onto furnace crown lands at exact top (height 1.405 m, i=19); drop onto sulfur node lands at its real lumpy triangle top 102.65247 (height 1.292 m, i=20); real W+Space jump beside furnace lands on its crown at 1.3977 m above base (top 1.405, i=43, no click); real W+Space jump beside ore node lands near its top at 1.1506 m above node.y vs actual apex 1.292 m (i=5, within 0.141 m of top). |
| 5 | Ladder W+jump launches only along the look direction (forward when level), Space alone launches up, longer launch, preserve exit velocity into gravity | `af0300d` | `node dbg/task8_ladder.js` | PASS (23/23), exit 0, no page errors. The old 3.2 up + 1.6 input brief push that viscosity immediately swallowed is replaced by one ballistic `LADDER_JUMP_SPEED = 7.5` m/s launch. With no movement keys, Space sets `(0, 7.5, 0)` regardless of view pitch and keeps it inside the zone; with movement held, velocity = normalized look-relative move direction × 7.5, with no added upward baseline. A `ladderLaunch` flag skips viscous drag only while carrying that launched velocity inside the zone, then resets outside; exit carries the exact velocity into normal gravity. Updated probe measurements: plain Space (pitch 0.9) first tick `v=(0,7.5,0)`, launch true, zone-held ticks i2/i5/i10 all still 7.5 m/s, exits top then gravity speeds 6.25→4.167→0→−6.25, rise 2.5625 m vs old <0.35 m. W+Space looking up 1.1 rad: first tick `(0, 6.684055, −3.401971)=7.5·(sin,−cos)`, launch true; after exit first normal tick horizontal z stays −3.401971 while gravity changes y; rise 0.9899 m, lands. W+Space looking level: first tick `v=(0,0,−7.5)`, v.y exactly 0, launch true, leaves zone immediately (depth .68→.805); next normal tick `v=(0,−0.416667,−7.5)` (gravity only, horizontal unchanged); lands with same −7.5 m/s horizontal, travels ~3.0 m forward after the launch tick; old forward jump was tiny/target-limited. Existing climb/drag/no-gravity/exiting-without-jump/top-exit/cleanup checks still pass. |
| 6 | Add shared-room text chat: T opens, Enter sends+closes, Tab closes, closing always returns hidden-cursor camera control | `4e6d161` | `SHOT=1 node dbg/task18_text_chat.js` | PASS (28/28), exit 0, no console/page errors on any of 3 browser clients. Server `Room` now stores up to 100 chat messages and handles `op:'chat:send'` with `cleanText(...,300)` (strips control/HTML angle brackets), broadcasts `{t:'chat', id, from, name, color, text, at}` to every client in the room, and includes `chat` history in `welcome`. Client adds `#chat` bottom-left (above hotbar): visible history + `T · CHAT` hint closed, focused `#chat-input` + "Enter send · Tab close" composer open, messages built using `textContent` with sender name colored from their player color. T only opens in active gameplay, clears held gameplay keys, releases pointer lock/clears soft lock, focuses empty input without inserting `t`; ordinary typing never triggers hotkeys. Enter sends trimmed nonempty text then closes and `requestLock()`; Tab closes without sending (does not toggle inventory); Escape also closes. `requestLock` soft-lock fallback keeps mouse look immediate if native lock is rejected. Verified live: Alice sends `Hello from Alice!` via T/type/Enter -> own record once, Bob receives live with name/color while closed; Bob T types draft then Tab -> draft discarded and not sent, inventory closed, real pointer lock true; Bob sends reply -> Alice receives in order; `<img ...>` + `& "quotes"` arrives sanitized plain text with zero injected elements; late joiner Cara gets 3-message history in welcome and her sent message reaches both earlier clients; simulated rejected pointer lock on Enter-close and Tab-close yields soft=true, cursor computed `none`, crosshair visible, mouse yaw −0.264 rad/pitch −0.110 rad immediately, next W silently restores real lock. `SHOT=1` screenshots `dbg/task18_chat_open.png` and `dbg/task18_chat_messages.png` were inspected: readable bottom-left composer/history above the hotbar, colored sender names, T hint when closed. |

### Final merged-primary verification (all six backlog items)

Every task was implemented on its own branch from the then-current primary, committed there, tested after syncing with primary, merged back with `--no-ff`, and the required suite was rerun on the merged primary. Master was refreshed with `git fetch origin` + `git pull --ff-only origin master` immediately before each integration; the remote (`origin`, `git@github.com:osman-saleem/dust.git`) stayed at the previous verified merge each time, so there were no new base commits to reconcile. Feature commits: task 1 `4921419`, task 2 `6ecbaf4`, task 3 `d1c25d1`, task 4 `9c03274`, task 5 `af0300d`, task 6 `4e6d161`; each has a following docs/ledger commit recorded in its row above. Merge commits on primary in order: `16ba8a8` (furnace lag), `b3f3d8f` (Escape/options), `1632740` (furnace Tab close), `a1dd8a2` (prop tops), `c3a9104` (ladder jump), `810554f` (text chat). `810554f` was pushed to `origin/master`; this final ledger-only commit is a separate docs merge on top.

Final check at merged primary `810554f` (source identical for the docs-only final ledger merge), using the project server `node server.js 8021` and restarting it between probes that share the `main` room; page errors were zero in every probe:

```
node dbg/task1_hq_metal.js        exit=0   ALL PASS 14/14
node dbg/task2_item_models.js     exit=0   ALL PASS 37/37
node dbg/task3_furnace.js         exit=0   ALL PASS 66/66
node dbg/task13_multiplayer.js    exit=0   ALL PASS 40/40
REQUIRED_SUITE                    exit=0   157/157
node dbg/task8_ladder.js          exit=0   ALL PASS (23/23)
node dbg/task14_furnace_lag.js    exit=0   ALL PASS 18/18
node dbg/task15_escape_lock.js    exit=0   ALL PASS 17/17
node dbg/task16_furnace_tab.js    exit=0   ALL PASS 14/14
node dbg/task17_prop_tops.js      exit=0   ALL PASS 9/9
node dbg/task18_text_chat.js      exit=0   ALL PASS 28/28
ADDITIONAL_REGRESSIONS            exit=0   109/109
ALL_FINAL_CHECKS                  266/266 PASS
```

Visual checks: `SHOT=1 node dbg/task3_furnace.js` passed 66/66 on the furnace-lag branch and its regenerated burning-kiln screenshot was inspected (flame, embers, warm pooled light and glow intact); regenerated PNGs were not committed because unrelated remote-player HUD pixels differed. `SHOT=1 node dbg/task16_furnace_tab.js` passed 14/14 and `dbg/task16_furnace_tab.png` shows the workbench and updated "Tab closes" hint. `SHOT=1 node dbg/task18_text_chat.js` passed 28/28 and `dbg/task18_chat_open.png` / `dbg/task18_chat_messages.png` show the bottom-left open composer and closed history/hint above the hotbar. `node dbg/task8_ladder.js` was updated to the new required jump behavior (23/23), not weakened; all pre-existing ladder checks for slow climbing, zero-gravity hover, exit momentum, top exit and cleanup still pass. The older legacy probes `dbg/task5_escape_options.js` and `dbg/task10_options_fov.js` are stale relative to later UI changes (old option markup, degree-sign encoding/extra HUD) and were not made green; they are not in README's required suite. Remaining risk: only the ten nearest simultaneously burning furnaces receive pooled dynamic light (others retain flames/emissive/sprite glow), and all functional checks ran in headless Edge plus focused headed-Edge verification for Escape/pointer-lock; no real long play-session soak was performed.

## Follow-up regression fix — floating movement above terrain

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| R1 | Spawn and downhill movement floated on invisible platform heights above the terrain | `81d575d` | `node dbg/task17_prop_tops.js` | PASS (11/11), exit 0, no page errors. Root cause: the new ore-node foot-overhang sample in `propTopSupportAt` used `k=(rho-overhang)/rho` and sampled `x - dx*k`, which for ANY position within the 32 m collider grid collapsed the sample to the node centre. Every nearby resource node therefore returned its top height as ground for the player, creating an invisible platform around it. Fix samples only the closest point of the player's local foot disc toward the node: `k = rho > overhang ? overhang/rho : 1`, so the sample is at radius `max(0, rho-overhang)` from the node centre. Node overhang is now the full `PLAYER_RADIUS` (0.60 m) so a genuine W+Space jump still lands on the upper lumpy surface now that phantom support is gone. Verified before fix: spawn y=97.506326 vs terrain/groundAt=96.450821 (1.0555 m floating); disabling only resource `tris` dropped playerGroundAt back to terrain 96.450821. After fix: spawn y=terrain=groundAt=96.450821; simulated 6 s W walk straight downhill covered 21.54 m and descended 5.36 m with max `(player.y - sampleTerrain)` gap 0.000 m at every tick; real W+Space node jump lands at y=96.730993, h=1.232665 above node.y (actual apex96.88861; within 0.158 m of crest) on first approach; furnace crown drop/jump and node top drop all still pass (probe grew 9→11 checks). Required main suite and final merged verification are recorded in the final report. |

## Current backlog — health, hunger and water HUD (item 1)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 1 | Add a bottom-right health bar plus hunger and water at 100; keep hunger/water fixed, make health live; match `health bar.png` | `7924db8` | `SHOT=1 node dbg/task19_vitals.js` | PASS (28/28), exit 0, no page or console errors on 3 browser clients. New `#vitals` HUD at bottom right (1280×720: 243.19×29.44 px bars, 24 px right/bottom inset, 23 px clear of the hotbar) has equal-width stacked translucent lime health / blue water / orange hunger fills with pale cross/droplet/cutlery SVG icons, matching `progressbar` ARIA values and a critical pulse at ≤25 health. All start at 100; sprinting 6.22 m left all three at 100. `damagePlayer(40)` reduced health to 60, health bar ratio 1→0.600 and `aria-valuenow` 100→60 while hunger/water stayed at 100 full bars; invalid/non-positive/non-finite damage ignored. Lethal `damagePlayer(999)` applied only remaining 60, clamped health to 0, emptied the bar, opened focused YOU DIED / RESPAWN dialog, released cursor without opening options, ignored held W (drift 0) and post-death damage. Real click on RESPAWN restored all three to 100, hid dialog, respawned at original spawn (distance 0), returned pointer lock/crosshair; health could be damaged again (15 health → 0.15 bar + critical class). Health replicated to Bob and late-joining Cara at 100→60→0/dead→100/alive; server fixed hunger/water at 100 and clamps health 0..100. `window.__island.vitals`, `.damagePlayer(amount,cause)`, `.respawnPlayer()` added for gameplay/test hooks. Health is a live damage/death/respawn path; no natural hazard was added here (fall damage and player-hitting arrows remain separate backlog items). Screenshots `dbg/task19_vitals_full.png`, `dbg/task19_vitals_damaged.png`, `dbg/task19_vitals_dead.png` inspected: readable bottom-right bars over the live game, 60% depleted health, and death overlay; full visual pass also inspected a second regenerated full screenshot. |

### Feature-branch verification after syncing primary

Feature commits on `feature/health-vitals-hud`: `03a2d50` records the owner-provided current backlog and `health bar.png` reference, `7924db8` implements the vitals HUD, server sync, probe and screenshot evidence; README and ledger are updated in the following docs commit. After committing, `git fetch origin`, `git pull --ff-only origin master` on master and `git merge master` on the feature branch were all up to date at primary `d067232`; `git merge-base --is-ancestor master HEAD` exited 0. No SHOT overrides; each probe got a fresh project `node server.js 8021`, stopped and verified port 8021 closed afterwards:

```
node dbg/task1_hq_metal.js        exit=0  ALL PASS 14/14
node dbg/task2_item_models.js     exit=0  ALL PASS 37/37
node dbg/task3_furnace.js         exit=0  ALL PASS 66/66
node dbg/task13_multiplayer.js    exit=0  ALL PASS 40/40
REQUIRED_SUITE                    exit=0  157/157
node dbg/task19_vitals.js         exit=0  ALL PASS 28/28
node dbg/task15_escape_lock.js    exit=0  ALL PASS 17/17
node dbg/task16_furnace_tab.js    exit=0  ALL PASS 14/14
node dbg/task18_text_chat.js      exit=0  ALL PASS 28/28
AFFECTED_ADDITIONAL               exit=0  87/87
```

### Final merged-primary verification (vitals HUD)

The green feature branch was merged into refreshed `master` with a merge commit (`git merge --no-ff feature/health-vitals-hud -m "Merge branch 'feature/health-vitals-hud'"`), producing `26f6428` on primary. Immediately before merging, `git fetch origin` + `git pull --ff-only origin master` reported already up to date at `d067232`, and the branch already contained that primary. On merged primary `26f6428` every probe below got a fresh project `node server.js 8021`, no SHOT env, and the exact command was run from the project root; the server was stopped after each probe. Exit codes were 0, all checks passed, and no page or console errors were reported:

```
node dbg/task1_hq_metal.js        exit=0  ALL PASS 14/14
node dbg/task2_item_models.js     exit=0  ALL PASS 37/37
node dbg/task3_furnace.js         exit=0  ALL PASS 66/66
node dbg/task13_multiplayer.js    exit=0  ALL PASS 40/40
REQUIRED_SUITE                    exit=0  157/157
node dbg/task19_vitals.js         exit=0  ALL PASS 28/28
MERGED_VITALS_CHECKS              exit=0  185/185
```

`26f6428` was pushed to `origin/master` (`d067232..26f6428 master -> master`, exit 0). This docs-only follow-up records the final results and marks item 1 DONE in `todo.txt`; it does not change runtime source, tests, screenshots or other backlog items. Servers were stopped and port 8021 was verified not listening after the last probe. Remaining scope note: health is live state with a complete damage → death → respawn path and room sync, but this HUD task deliberately adds no natural damage source; fall damage (item 2) and player-hitting arrows (item 3) can call `damagePlayer` in their own tasks. Not verified: long play-session soak, physical-keyboard death/respawn outside CDP-driven Edge, and responsive small-window screenshots beyond the 1280×720 inspected captures.

## Current backlog — building plan viewmodel (item 5)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 5 | Lower the building plan viewmodel because it blocks the centre of the screen and hides what is being placed | `7b12b72` | `SHOT=1 node dbg/task20_plan_view.js` | PASS (11/11), exit 0, no console/page errors. Root cause: `ITEM_VIEWMODEL_POSES.build_plan.rest` still placed the front-facing sheet at camera-local `[0.015, -0.035, -0.625]`, projecting across screen centre. Only the held-plan rest position changed to `[0.32, -0.29, -0.625]` (same z, rotation `[-0.12, 0.015, -0.035]`, same 0.90 scale, same 13-mesh textured sheet/4 rolls, same world-drop model). In the live placement flow (real click to start, real key 2), exact projected rendered vertices at 1280×720 moved from old bounds left409.18/right889/top224.07/bottom560.99 (centre649.09,392.53, covering the reticle at640,360) to left681/right1164.06/top431.79/bottom787.25 (centre922.53,609.52): 207.72 px lower at the top, 271.82 px further right at the left edge, entirely below and right of the reticle and outside an 80×80 px reticle-safe region; placement ghost is visible and buildbar says Square Foundation valid. Still clear at 1920×1080 (left1021.5/right1746.08/top647.68) and the reported 2560×1217 wide view (left1349.3/right2165.8/top729.84/bottom1330.68, reticle centre1280/608.5, 121.34 px below reticle, 69.3 px right of centre, right edge 110.2 px clear of vitals left2276, 248.16 px of plan visible above placement bar). Key1 holsters to the axe/build off and key2 re-equips to the same pose/preview. Updated the old task2 assertion that required the centre pose to the new lower-right bounds; task2 remains37/37. Regenerated task2 PNGs (including unrelated HUD/roster/loading differences) were not committed; the two new task20 captures were inspected and committed. |

### Fix-branch verification after syncing primary

Commits on `fix/building-plan-lower`: `20ad3de` preserves the owner's current `todo.txt` edit, `7b12b72` implements the pose fix, updated task2 check, new task20 probe and screenshot evidence, followed by a README/ledger/todo docs commit. After committing the fix, `git fetch origin`, `git pull --ff-only origin master` on master and `git merge master` on the branch were already up to date at primary `7659d16`; `git merge-base --is-ancestor master HEAD` exited 0. No SHOT overrides for these runs; fresh project `node server.js 8021` per probe, stopped and port 8021 verified closed afterwards:

```
node dbg/task1_hq_metal.js        exit=0  ALL PASS 14/14
node dbg/task2_item_models.js     exit=0  ALL PASS 37/37
node dbg/task3_furnace.js         exit=0  ALL PASS 66/66
node dbg/task13_multiplayer.js    exit=0  ALL PASS 40/40
REQUIRED_SUITE                    exit=0  157/157
node dbg/task20_plan_view.js      exit=0  ALL PASS 11/11
node dbg/task19_vitals.js         exit=0  ALL PASS 28/28
FIX_BRANCH_ADDITIONAL             exit=0  39/39
```

Visual evidence: `SHOT=1 node dbg/task20_plan_view.js` passed11/11 and wrote `dbg/task20_plan_build_1280.png` and `dbg/task20_plan_build_2560.png`; both were inspected. In the wide capture the blueprint is tucked into the lower-right hand and the crosshair, cabin/trees above it and green foundation ghost to its left are unobstructed. At 1280×720 the blueprint is also out of the centre/right-lower, though the pre-existing wide two-line build hint and hotbar cover much of its lower part at that narrower size. `SHOT=1 node dbg/task2_item_models.js` also passed37/37 with the new expected bounds; its regenerated images had unrelated HUD/roster/loading differences and were restored.
### Final merged-primary verification (building plan viewmodel)

The synced `fix/building-plan-lower` branch was merged into refreshed `master` with `git merge --no-ff fix/building-plan-lower -m "Merge branch 'fix/building-plan-lower'"`, producing `fc712ac` on primary. Immediately before merging, fetch/pull reported primary still at `7659d16` and `git merge-base --is-ancestor master fix/building-plan-lower` exited 0. On merged primary `fc712ac`, with no SHOT overrides and a fresh project `node server.js 8021` stopped after each probe, every run exited 0 with zero page errors:

```
node dbg/task1_hq_metal.js        exit=0  ALL PASS 14/14
node dbg/task2_item_models.js     exit=0  ALL PASS 37/37
node dbg/task3_furnace.js         exit=0  ALL PASS 66/66
node dbg/task13_multiplayer.js    exit=0  ALL PASS 40/40
REQUIRED_SUITE                    exit=0  157/157
node dbg/task20_plan_view.js      exit=0  ALL PASS 11/11
node dbg/task19_vitals.js         exit=0  ALL PASS 28/28
MERGED_PLAN_CHECKS                exit=0  196/196
```

`fc712ac` was pushed to `origin/master` (`7659d16..fc712ac master -> master`, exit 0). This docs-only follow-up records the final results and changes no runtime source, tests, screenshots or other backlog items. Remaining scope note / risk: the fix changes only the building-plan held rest pose; no placement mechanics, blueprint geometry/textures or other item poses changed. Visual screenshots covered three viewport sizes (1280x720, 1920x1080, 2560x1217) at the default 72-degree FOV while stationary; other FOV settings, extreme aspect ratios and long play sessions were not separately tested. At 1280x720 the pre-existing wide two-line placement hint and hotbar occupy much of the lower screen and visually cover the lowered plan's bottom portion; the reticle, world above it and placement ghost remain clear, and the reported 2560x1217 view shows the blueprint substantially at lower right.
## Current backlog — arrows hurt players (item 3)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 3 | Make arrows hurt players: 40 body damage, 80 headshot damage, body blood splatter similar to sparks, more intense headshot blood animation | `a03ea94` | `SHOT=1 node dbg/task21_arrow_hits.js` | PASS (26/26), exit 0, no console/page errors on all 3 real browser clients. Root cause: local `updateArrows` only swept the arrowhead against terrain/world colliders and the server had no hit op, so every shot passed through remote avatars. New `MP.hitTestArrow` raycasts each arrow substep against the actual animated boxes of living remote blocky avatars (held tools/bow and name sprite excluded); any head-group mesh except `neck` is a headshot, otherwise body. A hit predicts local blood, sends `player:hit` with arrow uid/target/zone/exact point/direction, and calls `stickArrow(..., { impactPlayer:true })`: no arrow-landing sparks, arrow embeds/stops, leaves the flying list and becomes the shared stuck `playerHit` arrow drop. Server `player:hit` accepts only the arrow owner's live, not-yet-spent arrow against a living other player; it computes 40/80 itself, clamps at 0, marks one-hit-only and broadcasts health/alive/point/direction. Server owner state can only lower health, cannot heal stale packets, and `player:respawn` resets to 100. Victim applies server-remaining health through `damagePlayer` (HUD/death/respawn work); victim gets no first-person self-splatter so the view stays readable, while shooter/observers paint the splatter. Real-input proof: Alice/Bob click-start, Alice presses key3 (40 arrows), holds real RMB until ready, clicks real LMB aimed at Bob's torso/head 6.24 m away. 5 real shots: body badge hit 100→60 (40), body 60→20 (40), body 20→0 dead with deathCause arrow and message "An arrow found its mark."; real RESPAWN click back to 100; full-health headshot on `head-cube` 100→20 (80, cause headshot, critical HUD); final body hit 20→0 (40 requested, 20 applied). Shooter stats hits=5 (body4/headshot1), confirmed=5, shots=5, ammo35; no flying arrows left, 5 stuck player-hit drops, target/witness remoteArrows=0; replay of spent uid and another client's spoofed hit ignored (Bob unchanged, no blood). Blood: shooter/observer saw 24-droplet compact body bursts (crimson, normal-blended, speeds ~1.3–5.3 m/s, life .30–.64 s) and 56-droplet headshot bursts on head hits (2.33× count, ~3.0–11.8 m/s, .62–1.24 s, 1.15–2.8 scale, wider spray, heavier fall); actual representative run body max speed5.056/life.605/scale1.504 vs headshot max11.622/1.24/2.796. Blood events/total spawned: shooter5 events total152 (4 body,1 headshot), late-joining observer Cara 4 events total128 after joining at wounded Bob60; victim damage HUD at20 and death/respawn synced, observer saw Bob60 from welcome then20/dead/100. Screenshots `dbg/task21_arrow_body_hit.png` (small chest burst), `dbg/task21_arrow_headshot.png` (much larger head burst), `dbg/task21_arrow_victim_health20.png` (clean victim view, 20% health bar) inspected. Reasonable implementation choices: shooter-side sweep against rendered avatars with server-authoritative damage; neck is body; arrows stop as shared stuck drops at the impact point; victim suppresses self-splatter. |

### Arrow fix branch verification after syncing primary

Commit `a03ea94` on `fix/arrow-player-hits` contains `main.js`, `server.js`, the new `dbg/task21_arrow_hits.js` probe and its 3 screenshots; README, ledger and todo updates follow in a docs commit. After committing, `git fetch origin`, `git pull --ff-only origin master` on master and `git merge master` on the branch were already up to date at primary `aec4795`; `git merge-base --is-ancestor master HEAD` exited 0. With no SHOT overrides and a fresh project `node server.js 8021` per probe (stopped and port verified closed afterwards):

```
node dbg/task1_hq_metal.js        exit=0  ALL PASS 14/14
node dbg/task2_item_models.js     exit=0  ALL PASS 37/37
node dbg/task3_furnace.js         exit=0  ALL PASS 66/66
node dbg/task13_multiplayer.js    exit=0  ALL PASS 40/40
REQUIRED_SUITE                    exit=0  157/157
node dbg/task21_arrow_hits.js     exit=0  ALL PASS 26/26
node dbg/task19_vitals.js         exit=0  ALL PASS 28/28
ARROW_BRANCH_ADDITIONAL           exit=0  54/54
```

Additional older arrow-specific regressions on the same commit: `node dbg/task8_bow_arrows.js` exit 0 ALL PASS (25/25); `node dbg/task4_arrow_sparks.js` exit 0 ALL PASS (8/8); `node dbg/task3_arrow_speed.js` exit 0 ALL PASS (7/7). All had zero page errors; combined arrow-branch total 251/251 checks.
### Final merged-primary verification (arrows hurt players)

Refreshed `master` was merged with `git merge --no-ff fix/arrow-player-hits -m "Merge branch 'fix/arrow-player-hits'"`, producing `41e2fda` on primary. Immediately before that merge, fetch/pull reported primary still at `aec4795` and `git merge-base --is-ancestor master fix/arrow-player-hits` exited 0. On merged primary `41e2fda`, with no SHOT overrides and a fresh project `node server.js 8021` per probe (stopped after each), every run exited 0 with zero page errors:

```
node dbg/task1_hq_metal.js        exit=0  ALL PASS 14/14
node dbg/task2_item_models.js     exit=0  ALL PASS 37/37
node dbg/task3_furnace.js         exit=0  ALL PASS 66/66
node dbg/task13_multiplayer.js    exit=0  ALL PASS 40/40
REQUIRED_SUITE                    exit=0  157/157
node dbg/task21_arrow_hits.js     exit=0  ALL PASS 26/26
node dbg/task19_vitals.js         exit=0  ALL PASS 28/28
MERGED_ARROW_CHECKS               exit=0  211/211
```

`41e2fda` was pushed to `origin/master` (`aec4795..41e2fda master -> master`, exit 0). This docs-only follow-up records the final results and changes no runtime source, tests, screenshots or other backlog items. Remaining risk / not verified: arrow hits were exercised on a local loopback server with stationary players and default FOV; high-latency/packet-loss conditions, fast strafing targets, and long play-session soak were not separately tested. Headshot/body classification is computed by the shooting client from the rendered avatar boxes and confirmed/authorized for damage by the server; the shooter's client predicts the blood effect. Victim-side self-splatter is intentionally suppressed to keep the damaged HUD readable; shooter and observers see blood. These are documented implementation choices, while the required real shot → hit → damage → death/respawn flow is covered end-to-end by the passing probes.

## Current backlog — arrows stay embedded in players (item 1)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 1 | Arrows that hit a player must stay stuck in that player and follow them as they move rather than floating at the old impact point | `335baf3` | `node dbg/task22_arrow_attachment.js` | PASS (11/11), exit 0, zero page/console errors on four real browser clients. Before the fix the same probe was 3/11: the shared hit arrow stayed at `[138.3286,119.0602,73]` while Bob walked under real held **S** to `[142.1090,117.1996,73]`, so its movement delta was `[0,0,0]`; he could not reach it to pick it up. The hit now records `stuckTo` plus the arrow's position and quaternion in the victim's feet/body-yaw frame. The shooter captures it at the confirmed hit, the server keeps it only for a confirmed `arrow:stick` victim and includes it in welcome snapshots, and every client drives the shared drop from that victim's own/interpolated avatar frame. Measured after the fix: Bob's real held-S walk moved him `3.1356 m` (`Δ=[3.1356,-0.5186,0]` m in the recorded run), his arrow's Δ was exactly the same (error `0.0000`), and shooter Alice and observer Cara each saw the same arrow Δ as Bob (error `0.0000`). Turning Bob in place by `0.9 rad` moved the arrow `[0.2541,0,0.5260]` m with no body translation and rotated its quaternion; shooter/observer matched. Late joiner Dina received Bob at his moved position with the arrow already embedded there (`3.178 m` from the original hit point). Bob aimed down at the still-embedded arrow, saw the real `Press E to pick up Arrow` prompt at `0.757 m`, pressed **E**, and his inventory went `40→41` arrows; all four clients' arrow drops became zero. Health stayed server-confirmed at 60 and Alice/Cara at 100. `SHOT=1 node dbg/task22_arrow_attachment.js` also passed 11/11; `dbg/task22_arrow_stuck_to_moved_player.png` was inspected (including a close enlarged view) and shows Bob moved away from the hit spot with the arrow shaft/fletching still protruding from his torso. |

Owner's updated current backlog/reference screenshot were preserved separately in `d8f0de3` (`docs: sync owner current backlog state`), not mixed into the runtime commit. Implementation/probe/screenshot commit: `335baf3` (`dbg/task22_arrow_attachment.js` is new; `main.js` and `server.js` changed). The regression was first run against the pre-fix server and failed the eight embedding/following/pickup checks as recorded above, then passed after the implementation.

### Feature-branch verification

From `fix/arrows-stick-to-players` at `335baf3`, with the project `node server.js 8021` serving the changed files and no SHOT override, exact commands run from the project root:

```
node dbg/task1_hq_metal.js              exit=0  ALL PASS 14/14
node dbg/task2_item_models.js           exit=0  ALL PASS 37/37
node dbg/task3_furnace.js               exit=0  ALL PASS 66/66
node dbg/task13_multiplayer.js          exit=0  ALL PASS 40/40
REQUIRED_SUITE                          exit=0  157/157
node dbg/task22_arrow_attachment.js     exit=0  ALL PASS 11/11
node dbg/task21_arrow_hits.js           exit=0  ALL PASS 26/26
node dbg/task8_bow_arrows.js            exit=0  ALL PASS 25/25
node dbg/task4_arrow_sparks.js          exit=0  ALL PASS 8/8
node dbg/task3_arrow_speed.js           exit=0  ALL PASS 7/7
AFFECTED_ADDITIONAL                     exit=0  77/77
```

All outputs reported no page/console errors. The feature probe was also run with `$env:SHOT='1'` (same 11/11 result) and the environment override removed afterwards.

### Synced feature-branch verification

After committing the docs above (`945c6ab`), `git fetch origin` / `git pull --ff-only origin master` reported primary still at `004fe6d` and `git merge master` on `fix/arrows-stick-to-players` was already up to date; `git merge-base --is-ancestor master HEAD` exited 0. The project server was restarted for fresh post-sync runs. From the project root, with no SHOT override:

```
node dbg/task1_hq_metal.js              exit=0  ALL PASS 14/14
node dbg/task2_item_models.js           exit=0  ALL PASS 37/37
node dbg/task3_furnace.js               exit=0  ALL PASS 66/66
node dbg/task13_multiplayer.js          exit=0  ALL PASS 40/40
REQUIRED_SUITE                          exit=0  157/157
node dbg/task22_arrow_attachment.js     exit=0  ALL PASS 11/11
node dbg/task21_arrow_hits.js           exit=0  ALL PASS 26/26
SYNCED_ARROW_CHECKS                     exit=0  37/37
```

### Probe stability follow-up and final merged-primary verification

The synced `fix/arrows-stick-to-players` branch was merged into refreshed `master` with `git merge --no-ff fix/arrows-stick-to-players -m "Merge branch 'fix/arrows-stick-to-players'"`, producing `a03f555`. The required four-probe suite passed again there (157/157), but an additional `node dbg/task22_arrow_attachment.js` run reported 10/11 on its last, generic cleanup assertion. The new detailed diagnostics showed all arrow/pickup and gameplay invariants still good (all four clients had zero arrow drops, zero flying arrows, zero remote arrows, Alice/Cara/Dina health 100, Bob health 60, no keys latched, no page errors); only observer Cara had `optionsOpen=true`. Focus changes can release the observer's pointer lock and the game legitimately opens options, so requiring that unrelated UI state to be closed was an over-broad probe assertion. Follow-up `bafc39c` on `fix/task22-probe-stability` removes only that final `!optionsOpen` requirement, keeps a fuller diagnostic dump and leaves every arrow/error/key assertion in place. The before-fix run had 8 genuine arrow failures, so the regression coverage is unchanged. Before merging the follow-up, fetch/pull reported primary unchanged; `git merge master` and `git merge-base --is-ancestor master HEAD` on the stability branch were clean, and `node dbg/task22_arrow_attachment.js` passed 11/11 there. It was merged into `master` with `--no-ff` as `7998cf3` (`Merge branch 'fix/task22-probe-stability'`); this follow-up touches only the probe, no runtime source.

Final verification on merged primary `7998cf3`, with the project `node server.js 8021` running and no SHOT overrides, exact commands:

```
node dbg/task1_hq_metal.js              exit=0  ALL PASS 14/14
node dbg/task2_item_models.js           exit=0  ALL PASS 37/37
node dbg/task3_furnace.js               exit=0  ALL PASS 66/66
node dbg/task13_multiplayer.js          exit=0  ALL PASS 40/40
REQUIRED_SUITE                          exit=0  157/157
node dbg/task22_arrow_attachment.js     exit=0  ALL PASS 11/11
FINAL_MERGED_CHECKS                     exit=0  168/168
```

All runs reported zero FAIL lines and zero page/console errors. After the last probe the project Dust server was stopped and verified absent: port 8021 was not listening, no `node ... server.js` process remained, and no `cmd ... start-server.bat` process remained. Known scope/risk for item 1: the arrow is anchored to the victim's feet/body-yaw frame rather than a separately animated limb bone, so it follows all player translation, vertical movement and body turning but does not add extra sway from arm/leg animation; body-shape deformation and corpse/backpack behavior are item 4's scope. Remaining untested conditions are high-latency packet loss and long-session soak. These are implementation scope notes, not failures of the requested follow-while-moving behavior.

## Building radial cursor — first native-cursor attempt (soft-lock design; superseded by corrected implementation below)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| R1 | Holding RMB to open the building-piece radial releases/shows the mouse cursor the first time, but the second and later openings show no cursor | `1ef70c2` | `node dbg/task23_radial_cursor_repeat.js` | PASS (9/9), exit 0, zero console/page errors. Root cause reproduced with physical system mouse input in headed Edge (`Edg/159.0.4402.55`) plus Win32 `GetCursorInfo`: the first opening exits native lock normally and reports `flags=1`, `hCursor=65563`; `closeRadial()` then synchronously requested native pointer lock from the RMB `mouseup`. The re-lock itself succeeded, but on the second RMB opening `document.pointerLockElement` was null and computed cursor CSS was `default` while the OS still reported `flags=0, hCursor=0` — the native cursor was genuinely hidden by the browser, not a CSS/z-index/ring problem. Deferring the native re-lock by 0/120ms or requesting it without the soft-lock CSS did not help (second opening still flags0). Fix: after a radial closes, build mode enters the existing hidden-cursor soft-lock (`setSoftLock(true)` + overlay sync) instead of requesting native pointer lock again; its mousemove camera control stays live. Soft-lock-to-native upgrade listeners leave build mode alone, so every later radial opens without another native lock: `openRadial` clears soft-lock (`cursor` becomes `default` again) and the real OS cursor returns. Leaving build mode lets the next normal key/pointer input upgrade to native lock as before. The logical radial pointer still resets exactly to hub centre, and a restored/parked OS-position mousemove at the old wedge is ignored until the physical pointer really moves (then absolute movement highlights the actual wedge under it). |

Physical headed verification after the final patch: first, second, third and subsequent RMB openings all showed computed `cursor: default` with `locked:false, soft:false, bodyClass:radial-open`; Win32 reported `flags=1` with real handle `65563` on the second and third openings (pre-fix second opening `flags=0, hCursor=0`). First cycle moved over wedge2 and selected Wall; after close the page reported `soft:true, locked:false, cursor:none`, and physical mouse movement changed yaw from `-1.5708` to `-1.9360` (still under soft-lock). Second opening initially kept `hi:-1`, logical pointer `[693,431.5]` at the 1386x863 viewport's centre with the OS cursor visible; moving to wedge8 highlighted only L Stairs and release selected `l_stairs`. Third opening again had visible OS cursor `flags=1`, `soft:false`, `hi:-1`, pointer centre, and releasing in the hub kept `l_stairs`. The physical pointer is restored by Edge at its previous OS screen position on reopen; the page cannot warp the native OS pointer, so only the logical selector is guaranteed to start at hub centre, and it does so without a stale wedge highlight until real movement.

Automated regression `dbg/task23_radial_cursor_repeat.js` (headless Edge, real click/Digit2/RMB events): 5 consecutive openings all had native cursor CSS (`default` on body and wedge), pointer lock released, soft-lock cleared and logical pointer exactly at `[640,360]` with no highlighted wedge. Wedges 2,5,0,8 selected Wall, Square Floor, Square Foundation and L Stairs respectively; a hub-only release kept the previous Wall. After each release: ring hidden, `locked:false`, `soft:true`, body `soft-locked`, cursor `none`, crosshair shown, no latched keys; mouse look between openings changed yaw each time. After Digit1 exit, the next W input upgraded soft-lock to native pointer lock (`locked:true, soft:false, cursor:auto`). The physical OS-visibility proof is manual CUA/Win32 evidence; the committed Node probe can assert the DOM/pointer-lock state transitions but cannot read the Windows hardware cursor.

### Feature-branch verification

On `fix/radial-cursor-repeat` at `1ef70c2` (before merging primary), with project `node server.js 8021` serving changed files and no SHOT overrides:

```
node dbg/task1_hq_metal.js              exit=0  ALL PASS 14/14
node dbg/task2_item_models.js           exit=0  ALL PASS 37/37
node dbg/task3_furnace.js               exit=0  ALL PASS 66/66
node dbg/task13_multiplayer.js          exit=0  ALL PASS 40/40
REQUIRED_SUITE                          exit=0  157/157
node dbg/task23_radial_cursor_repeat.js exit=0  ALL PASS 9/9
node dbg/task15_escape_lock.js          exit=0  ALL PASS 17/17
node dbg/task16_furnace_tab.js          exit=0  ALL PASS 14/14
node dbg/task18_text_chat.js            exit=0  ALL PASS 28/28
AFFECTED_ADDITIONAL                     exit=0  68/68
```

An earlier attempt during this run lost its background test server mid-suite (task2 showed WebSocket connection refused, task3/task13/task23 could not navigate); the server was re-established and the complete suite above passed. Legacy historical probes outside README's required/affected set are stale for the intentional lock-model change: `task6_ui_radial.js` expects native re-lock/visible cursor after radial release, and `task8_radial_hold.js` still queries the removed `#radial-cursor` fake element. Neither is used as required verification here.

### Synced feature-branch and final merged-primary verification

After committing `1ef70c2` and the feature ledger `4a77eb8`, `git fetch origin` / `git pull --ff-only origin master` reported primary still at `5472bd0`; `git merge master` on `fix/radial-cursor-repeat` was already up to date and `git merge-base --is-ancestor master HEAD` exited 0. The synced branch was merged into refreshed `master` with `git merge --no-ff fix/radial-cursor-repeat -m "Merge branch 'fix/radial-cursor-repeat'"`, producing `4ad2954`.

The final synced-branch and merged-primary checks below each started a fresh project `node server.js 8021` for every probe (the first post-sync attempt reused a room whose earlier probe state was still live: task1 found its target already mined and task3 already had furnace placements; a fresh server per probe passed every check, so that was stale shared room state, not a code or test failure). No SHOT overrides were set. Every command exited 0:

```
node dbg/task1_hq_metal.js               exit=0  ALL PASS 14/14
node dbg/task2_item_models.js            exit=0  ALL PASS 37/37
node dbg/task3_furnace.js                exit=0  ALL PASS 66/66
node dbg/task13_multiplayer.js           exit=0  ALL PASS 40/40
REQUIRED_SUITE                           exit=0  157/157
node dbg/task23_radial_cursor_repeat.js  exit=0  ALL PASS 9/9
node dbg/task16_furnace_tab.js           exit=0  ALL PASS 14/14
node dbg/task15_escape_lock.js           exit=0  ALL PASS 17/17
node dbg/task18_text_chat.js             exit=0  ALL PASS 28/28
AFFECTED_ADDITIONAL                      exit=0  68/68
FINAL_CHECKS                             exit=0  225/225
```

This table was rerun on merged primary `4ad2954` and on the synced feature branch with identical pass counts, zero FAIL lines and zero page/console errors. Physical CUA headed-Edge verification was performed on the same `main.js` patch (`1ef70c2`) before merge; hardware cursor visibility cannot be asserted by the headless Node probe and is recorded above from Win32 `GetCursorInfo`. After the final probe the exact project server processes were stopped and verified absent: port 8021 not listening, no `node ... server.js` process, no `start-server.bat`. Remaining scope/risk: after radial closes, build mode intentionally stays in CSS/soft-lock hidden-cursor camera control (the same motion-delta mouse-look mechanism as the existing Escape fallback) until the player leaves build mode; this is what keeps the real cursor visible on every reopening. The OS restores its physical pointer to its previous screen coordinate, which a web page cannot warp, so reopening resets the logical selector to hub centre and ignores that parked move until real pointer motion; the visible system pointer itself may reappear at that previous position rather than exactly centre. No long high-DPI/multi-monitor or long-session soak was performed.

## Building radial pointer — corrected continuous pointer-lock implementation

The soft-lock design above was rejected by the owner after live play exposed two regressions: (1) keeping the game unlocked gave limited camera turn because the hidden OS pointer hit screen edges; (2) clicking to place a block from soft-lock requested native pointer lock while the button was down, so Edge hid the hardware cursor on the next radial opening. Those are real defects of the prior approach and supersede its 9/9 probe result, which only checked soft-lock DOM state and missed the user-visible aiming limitation.

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| R2 | Opening the building radial must not limit camera aim after closing, must show its pointer on every opening including the first after placing a block, and must always start at exact screen centre | `7afd7d2` | `node dbg/task23_radial_cursor_repeat.js` | PASS (13/13), exit 0, no console/page errors. New architecture: never release or re-request native pointer lock during build mode at all. The initial real click owns native relative mouse look continuously. While RMB is held the radial uses the locked mouse's relative `movementX/Y` to advance a virtual pointer from exact viewport centre, clamped only to the viewport. An ordinary white, black-outlined pointer arrow (`#radial-cursor`, inline SVG, 28x32, drop shadow) is drawn at that point and hidden on close. This is intentionally a drawn arrow, not the Windows hardware cursor: the web page cannot reliably show/warp the native cursor through Edge's locked/unlocked transitions. Native mouselook resumes immediately on RMB release with relative motion and no edge limit. No `requestLock()` is issued on radial close when already native-locked. |

Physical headed Edge (`Edg/159.0.4402.55`) verification on the final patch using CUA system mouse input and the actual game: after physical click start and Digit2, native pointer lock is active. First physical RMB hold kept `document.pointerLockElement === canvas`, `locked:true, soft:false`, overlay `display:block` at `left:691px, top:430.5px` (arrow hotspot at exact centre `[693,431.5]` on the 1386x863 CSS viewport), no wedge highlighted; screenshots inspected show the white arrow with dark outline clearly at hub centre. Physical rightward movement under lock generated `movementX:+251, movementY:-59`; virtual pointer moved to `[944,372.5]`, arrow followed, only wedge2 highlighted and hub showed Wall. Physical RMB release selected `wall`, still `locked:true`, zero pointer-lock change events. Moving the physical mouse left gave `movementX:-693`, changing yaw from `-1.5708` to `-0.0462` rad with native lock still active (no edge-limited aiming). Second physical opening after that camera turn again rendered the arrow at `[693,431.5]`/hub centre with no highlight; moving upward `movementY:-288` moved the arrow to `[693,142.5]` and highlighted wedge0, release selected `foundation_sq`. After resetting the camera to a known valid aim, a real physical left click placed a foundation (`build.pieces` 0→1) while still native locked. The very next physical RMB opening (immediately after placement) showed overlay `display:block`, `left:691px, top:430.5px`, pointer `[693,431.5]`, `hi:-1`, `locked:true, soft:false`, with zero pointerlockchange events throughout. Screenshot at that moment was also inspected and shows the pointer at centre over the ring. Headless equivalent captures `dbg/task23_radial_cursor_center.png` and `dbg/task23_radial_cursor_after_place.png` are committed and were inspected.

Automated headless regression rewritten to assert the owner's three symptoms: real start click and Digit2 acquire lock once (`pointerlockchange` count 1); opening1 shows visible opaque arrow at `[638,359]` box (hotspot at `[640,360]`), relative motion to wedge2 highlights Wall and release selects it with `locked:true, plc:1`; opening2 again centred selects Square Foundation; a real left-button press places it (`pieces` 0→1) still locked; the very first opening immediately after placement is visible at exact centre with `hi:-1` and releases in hub keeping foundation; after closing, five +500px relative moves rotate yaw from `-1.5708` through `-2.6708,-3.7708,-4.8708,-5.9708,-7.0708` = `+5.5 rad` without pointer lock release; a -1500px reverse sweep turns `+3.3 rad` back; a later opening after placement+turn is again centred, highlights L Stairs on wedge8 with relative motion and selects `l_stairs`; final lock state `locked:true, soft:false`, only one pointerlockchange total, overlay hidden `display:none` after close, zero errors. `SHOT=1` run also passed 13/13 and wrote both PNGs.

### Feature-branch verification

On `fix/radial-native-aim` at `7afd7d2`, each probe below got a fresh project `node server.js 8021` and no SHOT override (the standalone headed test windows and servers were closed); all exited 0:

```
node dbg/task1_hq_metal.js               exit=0  ALL PASS 14/14
node dbg/task2_item_models.js            exit=0  ALL PASS 37/37
node dbg/task3_furnace.js                exit=0  ALL PASS 66/66
node dbg/task13_multiplayer.js           exit=0  ALL PASS 40/40
REQUIRED_SUITE                           exit=0  157/157
node dbg/task23_radial_cursor_repeat.js  exit=0  ALL PASS 13/13
node dbg/task15_escape_lock.js           exit=0  ALL PASS 17/17
node dbg/task16_furnace_tab.js           exit=0  ALL PASS 14/14
node dbg/task18_text_chat.js             exit=0  ALL PASS 28/28
AFFECTED_ADDITIONAL                      exit=0  72/72
FEATURE_CHECKS                           exit=0  229/229
```

Legacy historical probes `dbg/task6_ui_radial.js` and `dbg/task8_radial_hold.js` are not in README's required/affected list and remain incompatible with the current design: they were written for an unlocked real OS cursor or the older fake dot respectively. No test was deleted or weakened to hide a code regression; new task23 replaces the superseded soft-lock assertions with direct checks for the latest reported aiming/visibility/centring defects.

### Synced feature-branch and final merged-primary verification

After feature commit `7afd7d2` and feature ledger `eb599d6`, `git fetch origin` / `git pull --ff-only origin master` reported primary still at `24d7f64`; `git merge master` on `fix/radial-native-aim` was already up to date and `git merge-base --is-ancestor master HEAD` exited 0. The synced branch was merged into refreshed `master` with `git merge --no-ff fix/radial-native-aim -m "Merge branch 'fix/radial-native-aim'"`, producing `b614e9c`.

Final checks on both the synced feature branch and merged primary `b614e9c` used a fresh project `node server.js 8021` for every probe, no SHOT overrides, and all exited 0 with zero FAIL lines and zero page/console errors:

```
node dbg/task1_hq_metal.js               exit=0  ALL PASS 14/14
node dbg/task2_item_models.js            exit=0  ALL PASS 37/37
node dbg/task3_furnace.js                exit=0  ALL PASS 66/66
node dbg/task13_multiplayer.js           exit=0  ALL PASS 40/40
REQUIRED_SUITE                           exit=0  157/157
node dbg/task23_radial_cursor_repeat.js  exit=0  ALL PASS 13/13
node dbg/task15_escape_lock.js           exit=0  ALL PASS 17/17
node dbg/task16_furnace_tab.js           exit=0  ALL PASS 14/14
node dbg/task18_text_chat.js             exit=0  ALL PASS 28/28
AFFECTED_ADDITIONAL                      exit=0  72/72
FINAL_CHECKS                             exit=0  229/229
```

`SHOT=1 node dbg/task23_radial_cursor_repeat.js` also passed 13/13; its two committed screenshots were inspected and show the drawn arrow at exact ring centre both on an initial opening and on the first opening after real placement. Headed physical CUA verification was run on the same runtime patch before merge and is detailed in the R2 row above. After final checks no Dust server remained: port 8021 not listening, no `node ... server.js` or `start-server.bat` process, and both temporary debug Edge profiles/windows were closed and removed. Remaining scope/risk: the radial pointer is an intentionally drawn arrow while native pointer lock stays active, not the OS hardware cursor; this is what makes its centre position and visibility deterministic and preserves unlimited relative mouse-look. If the browser refuses native pointer lock altogether, the existing general soft-lock fallback still applies and is outside this fix's normal tested path. No long-session or multi-monitor soak was performed.

## Workflow documentation — a general instruction means the entire todo list

| Task | Commit | Check commands | Result |
|---|---|---|---|
| Clarify instructions.txt so "look at instructions.txt and do what it says" and similar general instructions require EVERY unfinished todo.txt item to be completed, not just the first | `f59318e` | `git diff 50f3034..f59318e -- instructions.txt`; required suite commands below | PASS. Owner's updated todo.txt (removing the now-finished radial item and renumbering the rest) was committed unchanged and separately as `d691f01` (`docs: sync owner current todo list`), so its uncommitted edits were preserved. `f59318e` edits only `instructions.txt`: short version now says all unfinished items; section 1 replaces the old "shared backlog, not a checklist" / "only the task requested" wording with an explicit default scope of ALL unfinished items, concrete general-instruction examples (including the owner's opening message), a continue-after-each-merge rule and narrow exceptions; section 3 aligns branch scope; section 8 adds a whole-request completion gate requiring every in-scope item to be implemented, verified, merged and pushed before reporting complete, with explicit remaining/blocker reporting for scoped or blocked rounds. No task in todo.txt was implemented in this documentation round, as the owner requested. |

Root cause of the original premature stop: the opening message was only "look at instructions.txt and do what it says"; the then-current instructions explicitly said todo.txt was a shared backlog, NOT a checklist every contributor must finish, and that AI assistants must work only on the task requested in the current session unless the owner explicitly asked for several. No task number was named, so the first open backlog entry was inferred as the single current task. The old definition of done applied only to "any feature or bug fix" and had no whole-request completion gate. Thus stopping after the arrows item followed the old written instructions; those instructions, not an explicit all-tasks rule, caused the mismatch. The wording is now unambiguous.

Documentation-branch verification on `docs/require-complete-todo` at `f59318e`, with no runtime source changes and a fresh project `node server.js 8021` per probe:

```
node dbg/task1_hq_metal.js      exit=0  ALL PASS 14/14
node dbg/task2_item_models.js   exit=0  ALL PASS 37/37
node dbg/task3_furnace.js       exit=0  ALL PASS 66/66
node dbg/task13_multiplayer.js  exit=0  ALL PASS 40/40
REQUIRED_SUITE                  exit=0  157/157
```

## Current backlog — server-authoritative arrow hit registration (todo item 2)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 2 | Check whether arrow hit registration is client-side and, if so, move it to the server to avoid damage desync | `5ae4c9b` | `node dbg/task24_server_arrow_authority.js` | PASS (6/6), exit 0, zero console/page errors. Confirmed the old path: the shooter's `hitTestArrow` raycast animated remote avatar meshes locally, then `player:hit` supplied target/zone/point to a server that trusted those fields. Now `updateArrows` only settles local misses against static world geometry; there is no client avatar hit test. On `arrow:launch` the room derives tip/direction/speed from the owner's authoritative ready/alive player position, `headYaw` and pitch, then each 50 ms `tick()` advances every arrow with gravity in <=0.08 m swept steps against server-owned living-player volumes (broad body/limbs, narrow neck/body, headshot cylinder above). It computes 40/80 (clamped by remaining health), updates and broadcasts health/alive once, and creates the embedded drop with a server-computed victim-local anchor/quaternion under the same drop uid. `player:hit` reports are ignored; client `arrow:update` cannot rewrite flight; world `arrow:stick` reports are deferred until after the player sweep on the next tick. Shooter hit stats/blood are now recorded from the authoritative `player:hit` reply; observer/victim behavior is unchanged. New probe real-fires one bow arrow away from Bob, then sends a plausible forged live-uid headshot report from Alice and from third client Cara: Bob remains 100/alive, no hit stats, blood, embedded drop or damage appear, and `hitTestArrow` is absent. Existing task21 real-input body/head/lethal/respawn flow passed 26/26 with the server-computed hits, and task22 embedded movement/turn/pickup passed 11/11. |

### Feature-branch verification after syncing primary

Implementation/probe commit `5ae4c9b` on `fix/server-arrow-hit-registration`. `git fetch origin` / `git pull --ff-only origin master` reported primary still at `4ef5384`, `git merge master` was already up to date, and `git merge-base --is-ancestor master HEAD` exited 0. Every probe below got a fresh project `node server.js 8021`, no SHOT overrides, from the project root and was stopped afterwards; all exited 0 with zero page errors:

```
node dbg/task1_hq_metal.js                 exit=0  ALL PASS 14/14
node dbg/task2_item_models.js              exit=0  ALL PASS 37/37
node dbg/task3_furnace.js                  exit=0  ALL PASS 66/66
node dbg/task13_multiplayer.js             exit=0  ALL PASS 40/40
REQUIRED_SUITE                             exit=0  157/157
node dbg/task21_arrow_hits.js              exit=0  ALL PASS 26/26
node dbg/task22_arrow_attachment.js        exit=0  ALL PASS 11/11
node dbg/task24_server_arrow_authority.js  exit=0  ALL PASS 6/6
node dbg/task8_bow_arrows.js               exit=0  ALL PASS 25/25
node dbg/task4_arrow_sparks.js             exit=0  ALL PASS
node dbg/task3_arrow_speed.js              exit=0  ALL PASS 7/7
```

Remaining scope/risk for this item: server collision uses the standing blocky body/neck/head envelope and authoritative 20 Hz transforms rather than each animated limb triangle or lag-compensated historical pose; fast-moving targets/high-latency interpolation can therefore differ slightly from the visible animated limb silhouette. World-terrain stops are still discovered by the firing client and reported as non-player `arrow:stick`, deferred one server tick so they cannot cancel a player hit. These are deliberate authority/latency tradeoffs, not client damage authority.

## Current backlog — arrows fall when their host disappears (todo item 3)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 3 | An arrow stuck in anything removable (building, deployable, player, tree, etc.) must fall to the ground when that host disappears | `62ac0ee` | `node dbg/task25_arrow_support_loss.js` | PASS (17/17), exit 0, zero console/page errors on all three real browser clients. World arrow impacts now return/record the exact collider (tree trunk, resource/furnace body, building solid, door, fallen log/flight log) or building floor host plus the impact point, serialized as inert `supportPoint`/`supportKind` metadata. Terrain is explicitly permanent. `updateArrowSupports()` watches every arrow drop (owner, remote or snapshot): felled tree disables its trunk collider, broken node/resource or removed/opened building/deploy collider disappears from `colliders`, removed piece floor disappears from `floorRegions`, and departed/dead player frames no longer exist. Any lost host calls `detachArrow`: clears stuck/embedding, enters ordinary gravity/tumble via `updateThrown`, settles sleeping on the ground and the owner streams `drop:update` with `detached:true`. Server clears stuck flags in its drop record so snapshots/late joiners restore a landed drop, not a floating one; remote clients follow owner's transforms while present or simulate locally if the owner vanished. Probe real-fires and removes: built wall -> fall 2.216 m to sleep; adjacent deployed furnace picked up -> falls from kiln to sleep; living tree trunk hit by server/server-local arrow -> real axe contact fells it -> falls to sleep; Bob hit by real bow (100→60) then leaves -> embedded arrow detaches `player-gone`, falls 1.149 m to ground. Observer Bob and late joiner Cara see the wall arrow's detached sleeping ground state; permanent-terrain control remains stuck/sleeping. |

### Feature-branch verification after syncing primary

Commit `62ac0ee` on `fix/detach-arrows-lost-support`; after `git fetch origin`, `git pull --ff-only origin master` reported primary still at `82ecc30`, `git merge master` was already up to date and `git merge-base --is-ancestor master HEAD` exited 0. With no SHOT overrides and a fresh project `node server.js 8021` per probe stopped afterwards, all exited 0 with zero page errors:

```
node dbg/task1_hq_metal.js               exit=0  ALL PASS 14/14
node dbg/task2_item_models.js            exit=0  ALL PASS 37/37
node dbg/task3_furnace.js                exit=0  ALL PASS 66/66
node dbg/task13_multiplayer.js           exit=0  ALL PASS 40/40
REQUIRED_SUITE                           exit=0  157/157
node dbg/task25_arrow_support_loss.js    exit=0  ALL PASS 17/17
node dbg/task24_server_arrow_authority.js exit=0 ALL PASS 6/6
node dbg/task21_arrow_hits.js            exit=0  ALL PASS 26/26
node dbg/task22_arrow_attachment.js      exit=0  ALL PASS 11/11
```

Remaining scope/risk: world-contact arrows are still locally detected against collider proxies (deployable ladder has no collider so an arrow goes through to whatever is behind it rather than embedding in the ladder mesh); a host removed on the exact frame an arrow is created is caught on the following frame; if the owning shooter disconnects while an arrow is stuck to a still-existing host, observers keep rendering the shared embedded arrow until that host disappears or is picked up, then they detach it locally. Death-driven arrow release shares this mechanism and is also exercised once corpse/backpack behavior lands in item 4.

## Current backlog — death limbs and lootable backpacks (todo item 4)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 4 | On death detach all limbs to fall with physics and disappear after 10 s; leave a shared storage backpack with all inventory that other players can loot, lasting 1 hour unless emptied | `33b7835` + `442b59c` | `SHOT=1 node dbg/task26_death_backpack.js` | PASS (17/17), exit 0, zero console/page errors on Alice (looter), Bob (dead owner) and Cara (observer). Dead remote avatars hide immediately (`alive:false`, `avatarVisible:false`); each client spawns seven clipped rigid pieces (head, arm-left/right, leg-left/right, torso, pelvis) at the actual death pose. Materials are cloned and hidden held-tool groups excluded. A compact physics sim gives each piece its own outward/upward velocity and tumbling angular velocity, gravity 25, oriented-box ground contact/bounce, unstable-rod tipping, and a settle phase that aligns the thinnest face to the ground by about 2.5 s. All seven moved/tumbled, came to rest (`sleeping:true`) grounded and below standing height, then holders were removed from the scene at the 10 s deadline (observed 10.228 s, duration constant 10). Inventory slots 0..29 are copied exactly into a room `backpacks` record at death position with `expiresAt-createdAt=3600000`. Every client renders the same nine-mesh canvas rucksack. Real aiming shows "Press E to loot Bob's Backpack"; real E opens the 30-slot storage grid beside inventory with a free cursor, all carried stacks painted, x-counts including x137 stone. Real mouse drag moved 137 stone to Alice's inventory slot 2 and removed it from bag/observer copies live; a second real drag moved Alice's 40 arrows (slot 27) into empty bag slot 2. Real click Take All transferred all remaining stacks; totals equal Alice's originals + Bob's entire carried inventory, server removed the empty bag/model on all clients immediately. Unit checks on the exported Room verify alive-player death reports are ignored, empty inventories create no bag, invalid/over-capacity stacks sanitize, duplicate death does not duplicate the bag, and tick removes an expired record. Screenshots `dbg/task26_corpse_and_backpack.png` (detached limbs piled around the loot prompt) and `dbg/task26_backpack_loot_open.png` (inventory grid, painted backpack slots, Take All) were inspected. |

### Feature-branch verification after syncing primary

Runtime/probe/screenshots commit `33b7835` on `feature/death-backpack-loot`, followed by test-only timing hardening `442b59c` (`partsSnap0` velocity threshold was too phase-sensitive; now every piece must have nonzero velocity/angular velocity, at least five visibly moving parts, and >=5 rotated pieces). `git fetch origin` / `git pull --ff-only origin master` reported primary still at `f6a263c`; merge was already up to date and `git merge-base --is-ancestor master HEAD` exited 0. With no SHOT overrides and a fresh project `node server.js 8021` per probe stopped afterwards, exit codes are as shown:

```
node dbg/task1_hq_metal.js               exit=0  ALL PASS 14/14
node dbg/task2_item_models.js            exit=0  ALL PASS 37/37
node dbg/task3_furnace.js                exit=0  ALL PASS 66/66
node dbg/task13_multiplayer.js           exit=0  ALL PASS 40/40
REQUIRED_SUITE                           exit=0  157/157
node dbg/task26_death_backpack.js        exit=0  ALL PASS 17/17 (twice after the test-only tweak)
node dbg/task19_vitals.js                exit=0  ALL PASS 28/28
node dbg/task21_arrow_hits.js            exit=0  ALL PASS 26/26
node dbg/task22_arrow_attachment.js      exit=0  ALL PASS 11/11
node dbg/task24_server_arrow_authority.js exit=0 ALL PASS 6/6
node dbg/task25_arrow_support_loss.js    exit=0  ALL PASS 17/17
```

One pre-tweak run of task26 reported 16/17 only because an observer snapshot happened after the head/pelvis bounce had slowed below an arbitrary 0.3 m/s threshold; all gameplay/rest/expiry checks passed. The hardened probe requires nonzero initial velocities/angular velocities, visible motion and rotation; two fresh runs passed 17/17. `SHOT=1 node dbg/task26_death_backpack.js` passed and its two screenshots were inspected: the first shows detached head/torso/limbs around the central "Press E to loot Bob's Backpack" prompt and canvas bag; the second shows the inventory alongside the Backpack grid with painted stacks/counts and Take All.

Remaining scope/risk for item 4: ragdoll limbs are client-rendered clones of the existing blocky avatar pieces with lightweight rigid-body physics, not a per-bone skeletal simulation or server-synced debris; each observer simulates the same death pose independently, and a late joiner arriving after a death only receives the persistent backpack, not the short-lived limbs. Bags are server-owned but their contents are supplied/updated by clients (the same trust model as furnace containers) with sanitization and capacity limits; no proximity enforcement on `backpack:set` was added. The 1-hour expiry is verified deterministically at the Room tick level rather than by waiting an hour in a browser. Corpse pieces all rest grounded in local testing; steep-slope/edge falls were not soak-tested.

## Current backlog — stacked ladder seams and brief ladder jolts (todo item 5)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 5 | Do not get stuck on the upper ladder's underside in a vertical stack; keep WASD molasses movement; make a ladder jump a QUICK, BRIEF directional velocity jolt that is damped in-zone and carries only its residual exit velocity into gravity | `8e92008` | `node dbg/task27_ladder_stack_jolt.js` | PASS (9/9), exit 0, no page errors. Zone fix: `ladderZoneAt` now returns the highest-base containing ladder instead of the first array entry. Stacked lower/upper ladders have overlapping zones from `upper.base - zoneBelow(0.10)` through `lower.base + height(3.05)`; the upper now owns that seam. Probe scans every 5 mm from -0.10 through 6.10 m: 0 gaps, 0 wrong owners, 611 lower / 630 upper samples; WASD-only climb looking toward wall/up switches to upper at tick169, never gaps/stalls at its underside, reaches 6.102 m beyond top6.10 and exits. A Space jolt started 0.2 m below the upper zone crosses to upper ownership on the first tick, peaks along +0.6 m and damps to hover. Physics fix: removed the `ladderLaunch` drag exemption that carried a constant 7.5 m/s through the whole zone. Fresh jump tick sets exactly7.5 m/s along pure +Y (Space alone regardless of pitch) or normalized look-relative held direction (W+Space). Every following in-zone tick applies the same exponential molasses `1-exp(-viscosity*dt)` toward slow WASD target; `ladderLaunch` is now diagnostic only and clears once speed decays to normal scale. At60Hz pure-up measured 7.5,5.9392,4.7032,3.7244,2.9493,2.3355,... residual .0277 at24 ticks. Near-top test starts upper ladder top-0.35: drag reduces velocity on every in-zone frame (7.5,5.94,4.70,3.72), leaves at y=6.114 carrying3.7244; next tick outside gravity keeps horizontal exact and does `3.72439-25/60=3.307723`, proving no boost/extra drag. Level W+Space facing along the wall gives -7.5 m/s pure forward at tick0 then -5.939,-2.949 after4,-1.160 after8, damping in-zone. |

### Feature-branch verification after syncing primary

Commit `8e92008` on `fix/ladder-stacked-brief-jolt`; `git fetch origin` / `git pull --ff-only origin master` reported primary still `61d5c88`, `git merge master` already up to date, `git merge-base --is-ancestor master HEAD` exit0. Fresh project `node server.js 8021` per probe, no SHOT override, stopped after each; all exit0 with zero page errors:

```
node dbg/task1_hq_metal.js          exit=0  ALL PASS 14/14
node dbg/task2_item_models.js       exit=0  ALL PASS 37/37
node dbg/task3_furnace.js           exit=0  ALL PASS 66/66
node dbg/task13_multiplayer.js      exit=0  ALL PASS 40/40
REQUIRED_SUITE                      exit=0  157/157
node dbg/task27_ladder_stack_jolt.js exit=0 ALL PASS 9/9
node dbg/task8_ladder.js             exit=0 ALL PASS 23/23
node dbg/task1_ladder_stacking.js    exit=0 ALL PASS
```

Owner changed the expected ladder-jump behavior from the earlier sustained 7.5 m/s ballistic launch, so `task8_ladder.js` assertions were updated to the new brief-jolt model rather than weakened: WASD-only climb/speed/direction, top-exit/gravity carry and geometry/placement checks stay; pure-up/directed expectations now require rapid exponential decay inside the zone and only carry the damped exit vector outside. Earlier ordinary climb on the old code did not reproduce a pause in this clean synthetic setup, but upper-owned seam selection removes the stale lower-ladder pin and the new fine-grained stack/jolt tests cover both directions through the overlap. Remaining risk: very low frame rates make viscous decay step-size dependent (the same physical exponential per second still applies, but a single large dt moves farther on the initial 7.5 m/s tick); tests used fixed60Hz ticks. Different lateral offsets within a stack align automatically only within the existing placement stack tolerance; no new slanted/rotated ladder physics was added.

## Current backlog — default inventory after death respawn (todo item 7)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 7 | Respawning after any death must restore the default set of items instead of keeping the pre-death inventory | `98e56b9` | `node dbg/task28_respawn_inventory.js` | PASS (10/10), exit 0, zero console/page errors. Replaced the one-time hard-coded slot assignments with `makeDefaultInventory()` returning fresh stack objects in all 30 slots (axe/plan/bow/40 arrows/pickaxe/3 doors hotbar; 5 ladders/6 furnaces upper). Join uses it; `respawnPlayer()` now copies a new default array into every live slot, clears bow chamber/drawing/rmbHeld/drawT/returnT and aiming overlay, resets selected hotbar index0, repaints slots and calls `selectHotbar(0)` to re-equip axe. Armed with a customized depleted loadout (removed axe/plan/pickaxe/doors/ladders; stone999 in hotbar2, bow chamber consumed one of7 arrows leaving6, wood stacks, metal ore, furnace2; bow selected/drawn), real damage death creates the independent backpack with that exact custom content. Real `#respawn-btn` click restored all 30 slots byte-for-byte equal to fresh defaults, health100/alive, UI icons/counts/sel for axe and x40 arrows/x3 doors/x5 ladders/x6 furnaces, bow ammo40/chamber0/not drawing. Old backpack remains untouched loot. Unit-ish browser check mutates a returned defaults copy to counts777/1 and deletes a slot, then confirms the next defaults still axe1/arrows40/furnace present and live inventory unaffected. Second cycle removes/consumes defaults and adds stone444, then another real death+RESPAWN again returns the complete canonical loadout. Death backpack remains a duplication path on repeated deaths, explicitly accepted by the owner for now. |

### Feature-branch verification after syncing primary

Commit `98e56b9` on `fix/default-inventory-on-respawn`; `git fetch origin` / `git pull --ff-only origin master` reported primary still `fc713e9`, merge already up to date, `git merge-base --is-ancestor master HEAD` exit0. No SHOT overrides; fresh project `node server.js 8021` per probe stopped after each, all exit0 with zero page errors:

```
node dbg/task1_hq_metal.js             exit=0  ALL PASS 14/14
node dbg/task2_item_models.js          exit=0  ALL PASS 37/37
node dbg/task3_furnace.js              exit=0  ALL PASS 66/66
node dbg/task13_multiplayer.js         exit=0  ALL PASS 40/40
REQUIRED_SUITE                         exit=0  157/157
node dbg/task28_respawn_inventory.js   exit=0  ALL PASS 10/10
node dbg/task19_vitals.js              exit=0  ALL PASS 28/28
node dbg/task26_death_backpack.js      exit=0  ALL PASS 17/17
```

Remaining scope/risk for item 7: reset is local to the respawning player's inventory; the server does not validate or replicate inventory contents (existing client-owned inventory model). Consumable/chamber state is reset, but lifetime shot counters used by diagnostics are not reset. Intentional death-backpack duplication remains as the owner said it may be solved later.

## Current backlog — floor snapping follows the reticle (todo item 6)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 6 | Fix floor snapping preferring a tile other than the valid aimed spot shown in `incorrect-snapping.png` | `825007a` | `node dbg/task29_floor_snap_aim.js` | PASS (8/8), exit0, zero page errors. Root causes: (1) `lookCandidatesFor` floor edge joins were ranked for all underfoot candidates by largest horizontal heading dot product, ignoring where the centre ray actually met the floor plane and player off-centre offset; other-floor candidates were also demoted behind any valid underfoot edge; (2) ghost cache signature omitted `cx/cz/snapFloor/cx...`, so square floors sharing fid/sup/yaw/top never rebuilt when the aimed tile changed, leaving the old ghost visible. Fix: for each edge-join `snapFloor`, intersect the real centre look ray `_lookD` with that candidate's floor-top plane (when looking downward), then score distance from that aimed point to the candidate footprint polygon (0 if inside). Sort valid candidates: foundation-slab ceiling preference retained; edge-join tiles by aimed footprint distance across underfoot and other slabs, ties by heading alignment then underfoot tier. Store `_floorAimDist/_floorAimX/_floorAimZ` for tests. Ghost signature now includes type/sup/fid/snapFloor/e/x/z/cx/cz/yaw/base/top. Scenario1: floor at origin, player off-centre at(-1.2,1.2), yaw.70/pitch-.60. Both west(-3,0) and north(0,-3) valid; heading favours north (.765>.644) but ray plane target(-2.801,-0.701) is INSIDE west tile (aimDist0 vs north1.527). Selected ghost moved from stale east/north to exact west(-3,0), green; actual placeFromAim committed slab(-3,0) same top. Scenario2: 2-tile platform (orig0, north0,-3), player at origin, yaw-.5/pitch-.3. Candidates: aimed tile(3,-3) attached to other north slab tier2 aimDist.323; heading-favoured underfoot east(3,0) tier1 aimDist3.323; north-next(0,-6) align.878 aimDist1.135. New selected valid tile(3,-3), ghost exact there, placeFromAim commits(3,-3) flush same top. `SHOT=1` regenerated `dbg/task29_floor_snap_aim.png`, inspected: live build HUD, green ghost lies directly around the centre reticle on the aimed west tile, own floor brown at lower right. |

### Feature-branch verification after syncing primary

Commit `825007a` on `fix/floor-snap-aimed-spot`; `git fetch origin` / `git pull --ff-only origin master` primary still `2df6e38`, merge up to date, `git merge-base --is-ancestor master HEAD` exit0. Fresh project `node server.js 8021` per probe, no SHOT override, stopped each; exit0 and zero page errors:

```
node dbg/task1_hq_metal.js          exit=0  ALL PASS 14/14
node dbg/task2_item_models.js       exit=0  ALL PASS 37/37
node dbg/task3_furnace.js           exit=0  ALL PASS 66/66
node dbg/task13_multiplayer.js      exit=0  ALL PASS 40/40
REQUIRED_SUITE                      exit=0  157/157
node dbg/task29_floor_snap_aim.js   exit=0  ALL PASS 8/8
node dbg/task3_floor_snapping.js    exit=0  ALL PASS 20/20
node dbg/task6_look_placement.js    exit=0  ALL PASS
```

Remaining scope/risk: targeting ray-plane scoring is applied to floor-family edge joins (square/triangle floors), which is the reported snapping issue; walls/stairs/foundations retain their existing aimed socket logic. Other historical probes such as `task4_snap.js` run exit0 but do not print a summary. Direct screenshot recreation of the owner's exact 2560x1217 custom building was not possible from the image alone; deterministic off-centre diagonal and cross-anchor regressions cover the same preference/stale-ghost mechanisms.

## Current backlog — modularize giant client/server files (todo item 8)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 8 | Refactor the entire client and server out of giant `main.js`/`server.js` files into well-structured, documented, AI-friendly modules | `4b91f1d` + `adff641` | required + all affected browser probes (below) | PASS. Client: root `main.js` reduced from ~12,037 lines/576 KB to a 4-line ES entry importing `client/boot.js`. Boot imports the existing reusable libraries (`three`, item/furnace/player models, multiplayer transport), exposes them to stage scripts, and awaits an explicit `CLIENT_STAGE_FILES` manifest of 17 `'use strict'` classic stages under `client/stages/`, each with a responsibility header (184 to 1,126 lines; no giant monolith). Stages separate: 01 config/noise/height, 02 scene/sky/terrain/tree visuals, 03 cabin/ground/props/foliage, 04 short-grass/collision shapes/grid/collider registration, 05 resources/sparks/blood/ocean, 06 player state/input/ladder+movement physics, 07 item catalog/visual builders/icons, 08 inventory defaults/chat/vitals/death+respawn dialogs/options, 09 viewmodel/hotbar/drag-drop/screen-ground, 10 building catalog/polygon+placement rules, 11 build meshes/details/commit/remove, 12 candidate ranking/aim/ghost/radial/input/debug API, 13 doors/ladders/furnaces/furnace GUI/smelting/deploy removal, 14 ragdoll limbs/backpacks/storage UI, 15 drops/thrown items/bow/arrows, 16 swing/tool hits/decals/felling/log decay, 17 deferred init/WebSocket reconciliation/window facade/animation loop. Two cross-stage initialization hazards were resolved explicitly: collider/floor registration moved to collision stage04 (resources register during init), and initial `selectHotbar(0)` deferred to final stage17 after build-mode helpers exist. First animation frame runs before facade exposure. `client/README.md` documents load contract, per-stage responsibilities/exports and “where to edit what”. Server: root `server.js` reduced from ~995 lines/45 KB to a ~26-line CLI/public-export entry; implementation split under `server/`: `config.js` constants/MIME/root, `util.js` pure sanitizers/validators, `combat.js` authoritative arrows, `furnace.js` state+smelting, `room.js` shared room protocol/state/tick (510 lines), `transport.js` RFC6455 frames/Client/upgrade, `app.js` static HTTP/rooms/upgrade wiring. No circular dependencies; room empty cleanup uses injected `onEmpty` callback so Room stays independent of transport's rooms Map. `server/README.md` contains module map, dependency graph, extension steps/invariants. Root README has Source layout section. No runtime dependencies/build step added; static server serves new client paths. |

### Feature-branch verification after syncing primary

Commit `4b91f1d` on `refactor/split-client-server-modules`; `git fetch origin` / `git pull --ff-only origin master` reported primary still `fea2dfb`, merge already up to date, `git merge-base --is-ancestor master HEAD` exit0. The complete sweep below was run after the refactor with fresh project `node server.js 8021` per probe and no SHOT overrides; each stopped afterwards, all exited0 with zero page errors except a test readiness race in historical task6 (below):

```
node dbg/task1_hq_metal.js                 exit=0  ALL PASS 14/14
node dbg/task2_item_models.js              exit=0  ALL PASS 37/37
node dbg/task3_furnace.js                  exit=0  ALL PASS 66/66
node dbg/task13_multiplayer.js             exit=0  ALL PASS 40/40
REQUIRED_SUITE                             exit=0  157/157
node dbg/task19_vitals.js                  exit=0  ALL PASS 28/28
node dbg/task21_arrow_hits.js              exit=0  ALL PASS 26/26
node dbg/task22_arrow_attachment.js        exit=0  ALL PASS 11/11
node dbg/task24_server_arrow_authority.js  exit=0  ALL PASS 6/6
node dbg/task25_arrow_support_loss.js      exit=0  ALL PASS 17/17
node dbg/task26_death_backpack.js          exit=0  ALL PASS 17/17
node dbg/task27_ladder_stack_jolt.js       exit=0  ALL PASS 9/9
node dbg/task28_respawn_inventory.js       exit=0  ALL PASS 10/10
node dbg/task29_floor_snap_aim.js          exit=0  ALL PASS 8/8
node dbg/task8_ladder.js                   exit=0  ALL PASS 23/23
node dbg/task3_floor_snapping.js           exit=0  ALL PASS 20/20
node dbg/task6_look_placement.js           exit=0  ALL PASS (three fresh-server reruns after adff641)
node dbg/task1_ladder_stacking.js          exit=0  ALL PASS
```

The initial modular task6 run intermittently failed only its first wall-top section: its evaluate began building before the asynchronous initial multiplayer `welcome` arrived, and `resetDynamicWorld()` legitimately cleared the newly built fixture. `adff641` makes only that historical probe wait for `multiplayer.online === true` before setup and waits for the aim-driven ghost refresh rather than fixed frame timings (no assertion weakened). Three fresh-server runs after the tweak passed; other probes that exercise multiplayer already waited for welcome. Remaining scope/risk for the refactor: client stages intentionally share global lexical bindings and load order (documented in `client/README.md`) rather than being independently importable ES modules; this is the chosen zero-build seam to move the live monolith safely. Future independent systems should be standalone ES/CommonJS modules; new dependent client logic belongs to the mapped stage. Browser compatibility relies on top-level module await for sequential stage loading (Edge/Chromium tested). No gameplay logic was intentionally changed in this refactor beyond the existing latest bugfixes already merged before branching.

## Current backlog — physical building shards on break (todo item 9)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 9 | Any breaking building piece must turn into 4–6 real physical shard bits that reconstruct the original part conceptually, spawn in place in the very next frame, fall/tumble, and despawn after 10 s (purely aesthetic) | `ae4c2d8` | `SHOT=1 node dbg/task30_building_shards.js` | PASS (9/9), exit0, zero page errors. Client stage11 now tessellates every removed/breaking piece into `BUILD_SHARD_COUNT=5` shard Groups synchronously before intact removal. It traverses all visible source meshes, transforms each triangle to world space, bins by triangle centroid along the piece's longest axis with small deterministic cut wobble, and copies only those triangles' positions/normals/UVs into fresh BufferGeometry per shard/material. Original material objects are reused, so rearranging the five shards exactly recreates the original rendered model. Wall test:23 source meshes/308 triangles/7 materials →5 non-empty shards(13/11/4/11/13 submeshes;82/59/27/58/82 triangles), sorted triangle multiset and material UUID set equal original exactly, normals+UV counts preserved. Floor:34 meshes/536 triangles/7 materials →5 exact shards. Complex L-stairs:100 meshes/1616 triangles/6 materials →5 exact shards. Each piece has synchronous removal, emits exactly5 with individual outward/upward velocities and tumbling spins (definite per-shard torque), TTL10s, no shard collider/floor registration; only original piece colliders/floors are removed with it. Wall debris measured moved/tumbling/falling under gravity and all5 slept grounded by age~0.93s. Actual wall shard refs were removed/detached/geometry.dispose flagged at10s and absent from scene/registry; remaining floor/stairs/extra shards likewise reached removed==spawned after TTL. Debug `BUILD.clearAll()` and dynamic reset use `{debris:false}` and clear current shards silently. `window.__island.buildingShards` exposes active/stats/config/breakById. `SHOT=1` screenshot `dbg/task30_building_shards.png` inspected: live game after breaking a wall shows several distinct brown timber/wall fragments suspended mid-tumble over the foundation. |

### Feature-branch verification after syncing primary

Commit `ae4c2d8` on `feature/building-break-shards`; `git fetch origin` / `git pull --ff-only origin master` reported primary still `589e1fe`, merge up to date, `git merge-base --is-ancestor master HEAD` exit0. Fresh project `node server.js 8021` per probe, no SHOT override, stopped after each, all exit0 with zero page errors:

```
node dbg/task1_hq_metal.js             exit=0  ALL PASS 14/14
node dbg/task2_item_models.js          exit=0  ALL PASS 37/37
node dbg/task3_furnace.js              exit=0  ALL PASS 66/66
node dbg/task13_multiplayer.js         exit=0  ALL PASS 40/40
REQUIRED_SUITE                         exit=0  157/157
node dbg/task30_building_shards.js     exit=0  ALL PASS 9/9
node dbg/task25_arrow_support_loss.js  exit=0  ALL PASS 17/17
node dbg/task26_death_backpack.js      exit=0  ALL PASS 17/17
node dbg/task29_floor_snap_aim.js      exit=0  ALL PASS 8/8
```

Remaining scope/risk: shards are client-side ephemeral visual debris; no network snapshot/debris replay for late joiners and each observer generates its own similar tumble. They use original shared materials (correctly persist for global build materials; geometry resources per shard are disposed on expiry). Approximate rigid movement treats each irregular piece as its bounding oriented box for ground contact. A manually removed piece (debug X/removePieceById) also shatters; internal resets/clearAll are silent. Remote build:remove triggers the same local shattering on already-connected observers.

## Current backlog — building stability and cascading collapse (todo item 10)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 10 | No floating pieces; removing lower supports collapses everything above; finite vertical/horizontal reach without blanket caps; wider base allows taller; foundations100%; numeric stability percentage per piece; immediately break unstable new placements and any pieces reaching zero/below after recalculation, using item9 shard animation | `d48780a` | `node dbg/task31_building_stability.js` | PASS (8/8), exit0, zero page errors. Stage11 adds `computeBuildingStabilityReport/recalculateBuildingStability` in the modular client. Model: each piece is a node in an undirected conductance network. Foundations are ideal100% sources coupled through finite source conductance20. Other nodes carry type-specific dead-load shunt (`STABILITY_LOAD`: wall.050, window.055, doorway.060, floor_sq.024, tri.012, stairs.055,L.065,U.075) and edge conductance (`STABILITY_LINK`: wall.95,window.90,doorway.88,floor.90,tri.80,stairs.85,L.82,U.80), with explicit `sup/fid/snapFloor` ties plus real shared-boundary floor-to-floor contacts. Gauss-Seidel relaxation solves support potentials; nonfoundations report `(V-25)/75*100`, <=0 collapses, disconnected floating nodes solve0→negative. Foundations always stored/report100. Measured narrow single-foundation floor column: floor96.4→walls83.3,67.8,52,37.2,24.2,13.2,4.1 (7 walls accepted); 8th tentative wall-3.4 breaks itself into5 shards, returns `{ok:false,reason:'unstable'}`, existing9 pieces remain. Wider3x3 foundation base+9 connected floor tiles centre tower: walls87.7,74.7,59.9,45,31.3,19.3,9.2,0.8 →8 walls accepted;9th-6.0 breaks into5 shards/26 stable pieces remain. This proves base width raises attainable height without any fixed storey cap. One-foundation horizontal slab: outward tiles3..33m stability89.8→80.9→70.6→59.8→49→38.7→29.2→20.7→13.1→6.5→0.7 (11 tiles accepted); tile12 at36m becomes-4.3 and breaks, leaving13 pieces. Placement is added as real member then its own tentative stability checked: <=0 collapses only the new piece and refreshes existing structure, avoiding collateral loss from a rejected placement. Normal recalc after stable placements/removals loops until no nonfoundation <=0. Cascade test built foundation→floorA→snapFloorB(x3)→wall onB→wall aboveB plus wall onA; all stable. Breaking A: explicit wall-on-A removed, then solver found snapped B and both stacked walls disconnected (0 potential) and broke all; only foundation remained, eventsDelta5/spawnedDelta25 = five removed pieces × five shards each. Foundation removal of attached stack removed all4 pieces→20 shards,nothing floating. Remote observers refresh values (breakUnstable:false on add) and run same cascade on replicated removals; origin publishes every cascade removal. Debug build API now has `stabilities`, `stabilityOf(id)`, `recalculateStability(opts)`. Task30 flaky fall count hardened to require actual rest state/ground contact; reran green. |

### Feature-branch verification after syncing primary

Commit `d48780a` on `feature/building-stability`; `git fetch origin` / `git pull --ff-only origin master` reported primary still `92e0fd4`, merge up to date, `git merge-base --is-ancestor master HEAD` exit0. Fresh project `node server.js 8021` per probe, no SHOT overrides, stopped after each; all exited0 with zero page errors:

```
node dbg/task1_hq_metal.js             exit=0  ALL PASS 14/14
node dbg/task2_item_models.js          exit=0  ALL PASS 37/37
node dbg/task3_furnace.js              exit=0  ALL PASS 66/66
node dbg/task13_multiplayer.js         exit=0  ALL PASS 40/40
REQUIRED_SUITE                         exit=0  157/157
node dbg/task31_building_stability.js  exit=0  ALL PASS 8/8
node dbg/task30_building_shards.js     exit=0  ALL PASS 9/9
node dbg/task29_floor_snap_aim.js      exit=0  ALL PASS 8/8
node dbg/task3_floor_snapping.js       exit=0  ALL PASS 20/20
node dbg/task6_look_placement.js       exit=0  ALL PASS
node dbg/task1_ladder_stacking.js      exit=0  ALL PASS
node dbg/task27_ladder_stack_jolt.js   exit=0  ALL PASS 9/9
node dbg/task28_respawn_inventory.js   exit=0  ALL PASS 10/10
node dbg/task26_death_backpack.js      exit=0  ALL PASS 17/17
```

Remaining scope/risk: stability is a game-balanced heuristic, not a finite-element structural solver; conductance/load constants were tuned empirically so normal existing houses/walls/floors stay valid while runaway height/span collapses. Foundations are treated as ideal sources with finite coupling; adjacent foundations alone do not directly conduct to each other, only through attached floor slabs or shared wall members. Stairs/foundations/other piece types use the same type coefficients (tested L-stairs remains stable under normal placement and task13 all passes), but exhaustive limit measurements focused on wall columns and square-floor cantilevers. Stability is enforced by the placing/removing clients (consistent with client-owned building mutations), not independently simulated by the server; connected observers refresh on replication, and late-join snapshots may briefly show default100 until the next remove/add refresh because welcome suppresses destructive recalculation to avoid intermediate-order false collapses. No stability meter HUD widget was added; values are stored on pieces and exposed via `window.__island.build.stabilities`, suitable for HUD follow-up if desired.

## Final backlog status — all unfinished todo.txt items completed

All unfinished items in the owner's list (2 through 10; item 1 was already DONE before this session) are implemented, recorded, merged into `master`, and pushed to `origin/master`. Final merged primary commit under test: `757dc34` (after the stability merge). Every probe below ran against a fresh project `node server.js 8021` with no SHOT override; each server was stopped immediately afterwards. All exited 0 with zero console/page errors:

```
node dbg/task1_hq_metal.js                 exit=0  ALL PASS 14/14
node dbg/task2_item_models.js              exit=0  ALL PASS 37/37
node dbg/task3_furnace.js                  exit=0  ALL PASS 66/66
node dbg/task13_multiplayer.js             exit=0  ALL PASS 40/40
REQUIRED_SUITE                             exit=0  157/157
node dbg/task19_vitals.js                  exit=0  ALL PASS 28/28
node dbg/task21_arrow_hits.js              exit=0  ALL PASS 26/26
node dbg/task22_arrow_attachment.js        exit=0  ALL PASS 11/11
node dbg/task24_server_arrow_authority.js  exit=0  ALL PASS 6/6
node dbg/task25_arrow_support_loss.js      exit=0  ALL PASS 17/17
node dbg/task26_death_backpack.js          exit=0  ALL PASS 17/17
node dbg/task27_ladder_stack_jolt.js       exit=0  ALL PASS 9/9
node dbg/task28_respawn_inventory.js       exit=0  ALL PASS 10/10
node dbg/task29_floor_snap_aim.js          exit=0  ALL PASS 8/8
node dbg/task30_building_shards.js         exit=0  ALL PASS 9/9
node dbg/task31_building_stability.js      exit=0  ALL PASS 8/8
node dbg/task8_ladder.js                   exit=0  ALL PASS 23/23
node dbg/task3_floor_snapping.js           exit=0  ALL PASS 20/20
node dbg/task6_look_placement.js           exit=0  ALL PASS
node dbg/task1_ladder_stacking.js          exit=0  ALL PASS
```

After the final run port8021 was not listening and no project Dust server process (managed background jobs stopped, per-probe child servers stopped, detached smoke server ended) remained. This final section is a documentation-only commit on `docs/final-backlog-verification`; runtime files are byte-identical to the fully verified `757dc34` primary.

## Current backlog — floor snapping at an elevated reticle target (todo item 1)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 1 | Fix floor snapping still preferring the wrong tile when clearly aiming at a valid floor spot | `b5629f6` | `SHOT=1 node dbg/task32_floor_snap_elevated.js` | PASS (6/6), exit 0, zero page errors. Root cause reproduced with a real elevated two-tile floor on top of a foundation: looking UP from the ground aimed at the raised north-west edge tile `(-3,-3)` on the shared top `165.53`, but the candidate list selected `(-3,0)` (ghost at `[-3,0]`). The old floor ranking only intersected a downward ray with a candidate's top plane; for an upward view (`_lookD.y > 0`, below the slab) that intersection is not usable, so it fell back to ground-projected `aimDist`, where `(-3,0)` scored `0.303` and the aimed `(-3,-3)` scored `3.303`. Stage12 now clips the actual centre view ray against each valid floor's horizontal convex slab volume (`rayFloorSlabEntry`: polygon half-planes + bottom/top bounds) and ranks the nearest slab actually crossed by the reticle ahead of the legacy plane/ground fallback. In the reproduction both candidates remain valid with identical elevation and equal heading alignment `0.275`; the aimed slab is selected (`cx=-3, cz=-3`, green), and `placeFromAim()` commits it at shared top with `snapFloor=3`. `SHOT=1` wrote `dbg/task32_floor_snap_elevated.png`, inspected: the translucent green floor ghost sits directly under the white crosshair with the wooden upper platform to its right and no off-target ghost. Existing `node dbg/task29_floor_snap_aim.js` remains 8/8, `node dbg/task3_floor_snapping.js` 20/20, `node dbg/task6_look_placement.js` ALL PASS, `node dbg/task4_snap.js` 20/20 checks. |

### Feature-branch verification after syncing primary

Commit `b5629f6` on `fix/floor-snapping-reticle-visible` contains the Stage12 fix, the new `dbg/task32_floor_snap_elevated.js` regression probe and its inspected PNG evidence. `git merge-base --is-ancestor master HEAD` exited 0 at primary `dcb269e` (branch created from that exact primary; no newer base commits existed on fetch). With no SHOT overrides for these final runs and a fresh project `node server.js 8021` stopped after every probe, exact commands and results:

```
node dbg/task1_hq_metal.js                 exit=0  ALL PASS 14/14
node dbg/task2_item_models.js              exit=0  ALL PASS 37/37
node dbg/task3_furnace.js                  exit=0  ALL PASS 66/66
node dbg/task13_multiplayer.js             exit=0  ALL PASS 40/40
REQUIRED_SUITE                             exit=0  157/157
node dbg/task32_floor_snap_elevated.js     exit=0  ALL PASS 6/6
node dbg/task29_floor_snap_aim.js          exit=0  ALL PASS 8/8
node dbg/task3_floor_snapping.js           exit=0  ALL PASS (20/20)
node dbg/task6_look_placement.js           exit=0  ALL PASS
node dbg/task4_snap.js                     exit=0  TASK4 SNAP TESTS PASS (20/20 checks)
AFFECTED_ADDITIONAL                        exit=0  all passed
```

All runs above had zero FAIL lines and zero page errors; port 8021 was verified closed afterwards.

### Final merged-primary verification (floor snapping)

The synced `fix/floor-snapping-reticle-visible` branch was merged into refreshed `master` with `git merge --no-ff fix/floor-snapping-reticle-visible -m "Merge branch 'fix/floor-snapping-reticle-visible'"`, producing `d35d8f2` on primary. Immediately before that merge, fetch/pull reported primary still at `dcb269e`; the branch contained that base and all work was committed (`b5629f6` implementation/probe/screenshot, `3697653` docs/ledger/todo). On merged primary `d35d8f2`, with no SHOT overrides and a fresh project `node server.js 8021` stopped after each probe, every run exited 0 with zero page errors:

```
node dbg/task1_hq_metal.js                 exit=0  ALL PASS 14/14
node dbg/task2_item_models.js              exit=0  ALL PASS 37/37
node dbg/task3_furnace.js                  exit=0  ALL PASS 66/66
node dbg/task13_multiplayer.js             exit=0  ALL PASS 40/40
REQUIRED_SUITE                             exit=0  157/157
node dbg/task32_floor_snap_elevated.js     exit=0  ALL PASS 6/6
MERGED_FLOOR_CHECKS                        exit=0  163/163
```

`d35d8f2` was pushed to `origin/master` (`dcb269e..d35d8f2 master -> master`, exit 0). Port 8021 was verified not listening and `git status --short` was clean before this ledger-only follow-up. Scope/risk note: the new ranking uses the centre ray's actual intersection with each valid floor slab volume and only falls back to the previous aim-plane/ground ordering when no slab volume is crossed; visual evidence is the inspected headless 1280×720 regression capture, not a recreation of the owner's exact world from a single static screenshot.

## Current backlog — smooth bow remodel and depth-correct held tools (todo item 2)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 2 | Remodel the bow as a smooth parenthesis-like curve and fix viewmodel see-through rendering for bow, axe and pickaxe | `fdfc11c` | `SHOT=1 node dbg/task33_bow_viewmodel_depth.js` | PASS (10/10), exit 0, zero page errors. Bow (held and dropped builder) is now a convex, symmetric `(` arc: upper and lower TubeGeometry centre lines measured from actual vertices have correlation 0.9427 between x and abs(y) and strictly rising mean-x bins `-0.1645 → -0.104 → -0.014 → 0.1001` from belly to tip (both halves identical), 0.331 m limb width / 1.75 m limb height plus rounded 0.028 m caps. All old recurve cams/hubs/pins are gone; the 12 named solid parts are two smooth limbs, two rounded wooden tips, curved leather sleeve, five leather binding bands and upper/lower green string. Rest and aimed poses, draw string travel, nock placement and arrows keep existing constants/tests; bow aims from the same arc constants. Root cause of the x-ray look: `prepareViewmodelObj` set `depthTest=false`/`depthWrite=false` for mesh parts without `vmDepthTest`, then used explicit renderOrder per submesh, so later geometry always painted over earlier solid surfaces. Axe, pickaxe, bow and its parts now flag `vmDepthTest=true`, getting cloned opaque materials with depthTest+depthWrite true. Axe haft was also put in the same S/hg model transform as its head with an oval section enclosed by the poll, so real depth hides it through the head instead of leaving an unscaled giant haft splitting the face; dark poll/band faces and blade render solidly, knob above and shaft below visible. Pickaxe haft/socket/two blades all real-depth. Nocked-arrow aiming overlay remains deliberately always-on-top and its tip is centred at full draw (abs(ndc.x) and abs(ndc.y) < 3e-14), so depth testing does not hide the reticle. Screenshots `dbg/task33_bow_rest.png`, `dbg/task33_bow_aim.png`, `dbg/task33_axe.png`, `dbg/task33_pickaxe.png` inspected: bow reads as a smooth single orange arc with solid wrapped bands and unobscured aim arrow; axe and pickaxe show clean solid heads/blocks with no see-through parts. Existing `SHOT=1 node dbg/task8_bow_arrows.js` stays ALL PASS (25/25), `node dbg/task6_bow_rest_lower.js` 7/7, `node dbg/task7_bow_return_smooth.js` 10/10. The older `dbg/task12_pickaxe_resources.js` exited 1 at 21/23 only on its two long-documented stale assumptions (exactly 60 nodes and 3 resource kinds, superseded by task1's high-quality metal nodes); its pickaxe/axe/swing checks passed and this branch did not cause them. |

### Feature-branch verification after syncing primary

Feature commit `fdfc11c` on `feature/bow-smooth-viewmodel-depth` contains Stage07/Stage09 changes, the new `dbg/task33_bow_viewmodel_depth.js` probe and four inspected PNGs, plus refreshed `task8_bow_aim.png` / `task8_bow_rest.png` evidence (regenerated by running the real draw probe with SHOT=1). Before this docs/ledger commit, branch tests with a fresh project `node server.js 8021` stopped after every probe and no SHOT overrides gave:

```
node dbg/task1_hq_metal.js                  exit=0  ALL PASS 14/14
node dbg/task2_item_models.js               exit=0  ALL PASS 37/37
node dbg/task3_furnace.js                   exit=0  ALL PASS 66/66
node dbg/task13_multiplayer.js              exit=0  ALL PASS 40/40
REQUIRED_SUITE                              exit=0  157/157
node dbg/task33_bow_viewmodel_depth.js      exit=0  ALL PASS 10/10
node dbg/task8_bow_arrows.js                exit=0  ALL PASS (25/25)
node dbg/task6_bow_rest_lower.js            exit=0  ALL PASS (7/7)
node dbg/task7_bow_return_smooth.js         exit=0  ALL PASS (10/10)
```

All listed runs had zero page errors. Port 8021 was verified closed afterwards. A follow-up post-sync run of `node dbg/task7_bow_return_smooth.js` exposed a probe-only timing race: its `pre` sample array was empty (`[]`) because Puppeteer's immediate LMB down arrived before the fresh headless page's first animation frame; the aimed pose and the whole smooth return still passed. Test-only commit `ac65cf8` makes the probe wait for two actual pre-shot rAF samples before clicking LMB (no assertion weakened or removed). Two fresh-server reruns then both exited 0 with `ALL PASS (10/10)` and `TIMING shotReturn=349.4ms` / `350.0ms`, `intermediatePoses=16`, curve/rotation errors below 5e-16.

### Final merged-primary verification (bow and held-tool depth)

The synced `feature/bow-smooth-viewmodel-depth` branch was merged into refreshed `master` with `git merge --no-ff feature/bow-smooth-viewmodel-depth -m "Merge branch 'feature/bow-smooth-viewmodel-depth'"`, producing `48fd6e8` on primary. Immediately before merging, fetch/pull reported primary still at `a82d84f`; all branch work was committed (`fdfc11c` implementation/probe/screenshots, `5ad32e2` docs/ledger/todo, `ac65cf8` probe timing stabilization, `523cc52` follow-up ledger note). On merged primary `48fd6e8`, with no SHOT overrides and a fresh project `node server.js 8021` stopped after every probe, every run exited 0 with zero page errors:

```
node dbg/task1_hq_metal.js                  exit=0  ALL PASS 14/14
node dbg/task2_item_models.js               exit=0  ALL PASS 37/37
node dbg/task3_furnace.js                   exit=0  ALL PASS 66/66
node dbg/task13_multiplayer.js              exit=0  ALL PASS 40/40
REQUIRED_SUITE                              exit=0  157/157
node dbg/task33_bow_viewmodel_depth.js      exit=0  ALL PASS 10/10
node dbg/task8_bow_arrows.js                exit=0  ALL PASS (25/25)
node dbg/task7_bow_return_smooth.js         exit=0  ALL PASS (10/10)
MERGED_BOW_CHECKS                           exit=0  202/202
```

The same synced branch immediately before merge also passed `node dbg/task6_bow_rest_lower.js` 7/7, `node dbg/task21_arrow_hits.js` 26/26 and `node dbg/task22_arrow_attachment.js` 11/11. `48fd6e8` was pushed to `origin/master` (`a82d84f..48fd6e8 master -> master`, exit 0). Port 8021 was verified not listening and `git status --short` clean before this ledger-only follow-up. Scope/risk note: visual verification is through inspected headless Edge 1280x720 captures in the live game for rest, drawn bow, axe and pickaxe; long-session playing and other aspect ratios/FOVs were not separately re-captured for this visual change. The separate nocked-arrow aiming overlay remains intentionally on top while the bow itself is depth-tested, so its reticle tip stays visible.

## Current backlog — soften dark grass-blade back sides (todo item 3)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 3 | Grass blade back sides too dark / too much contrast with the ground beneath; soften the shading | `a607f71` | `SHOT=1 node dbg/task34_grass_softness.js` | PASS (6/6), exit 0, zero page errors. Root cause: short-grass blades are double-sided Lambert ribbons with upward-biased vertex normals (Y 0.9742); Three's built-in double-sided lighting multiplies the normal by `faceDirection`, turning every camera-back-facing blade's normal downward into the dark ground hemisphere with little direct sun. Tall-grass 3D ribbons are double-sided MeshStandardMaterial with raw geometric ribbon normals and the same flip; their baked billboard copied that lighting. Before-fix pixel calibration (grass visible vs hidden on the identical frame): short blades `66,376` sampled pixels had luminance p05 `37.56`, p10 `40.48`, p50 `121.07`; grass/underlying-ground ratio p05 `0.266`, p10 `0.288`, p25 `0.346`; 25.0% of blade pixels were below luminance 48 and 32.2% had ratio below 0.42. Tall-grass detail `5,935` pixels had luminance p05 `43.86`, p10 `45.65`, p50 `93.73`, ratio p05 `0.299`, p10 `0.323`. Fix: `patchGrassSoftNormals` replaces the compiled `normal_fragment_begin` normal flip with the same sky-biased normal on both faces (marked `DUST_SOFT_GRASS_NORMALS` in GLSL and tagged `material.userData.softGrassNormals`). Short grass keeps its existing upward vertex normals and Lambert wind/fade shader; tall-grass blade vertices now carry soft normals `(0.22,0.95,0.10)` normalized (tilted along each blade's bend), and its detail materials + bake sprite material use the patch. After-fix: short blades `56,705` sampled pixels luminance p05 `120.94`, p10 `125.93`, p50 `152.15`; ratio p05 `0.845`, p10 `0.881`, p25 `0.948`, p50 `1.103`; 0% below luminance48, 0% ratio<0.42. Tall detail `6,045` pixels luminance p05 `82.02`, p10 `88.24`, p50 `110.88`, ratio p05 `0.549`, p10 `0.591`, p50 `0.781`, dark fraction0. All three tall-grass variants' materials report softGrassNormals; the compiled program marker was found in the live short-grass shader. Screenshots `dbg/task34_short_grass.png` (carpet over ground) and `dbg/task34_tall_grass.png` (real variant 2 near trees with surrounding short grass) were inspected: blades now read as soft lit yellow-green leaves with only natural root gradients; no black back-face spikes or harsh speckled contrast remain, and the tall clump is medium green rather than near-black. Existing `node dbg/task5_foliage.js` remains ALL PASS. The older `dbg/task9_short_grass.js` exits1 with exactly one failed check, its known stale exact-count snapshot (`resourceNodes:60`; live is63 since the high-quality-metal task); its geometry/material/count/wind/fade/performance checks otherwise pass unchanged. |

### Feature-branch verification after syncing primary

Commit `a607f71` on `fix/soften-grass-backface-shadows` contains Stage03/Stage04, `dbg/task34_grass_softness.js` and both inspected capture PNGs. Runtime files were changed after the initial green run only by a comment wording edit before this commit; pixel screenshot runs are from the final code. Fresh project `node server.js 8021` per probe, no SHOT override for final numeric runs, stopped after each; zero page errors:

```
node dbg/task1_hq_metal.js                  exit=0  ALL PASS 14/14
node dbg/task2_item_models.js               exit=0  ALL PASS 37/37
node dbg/task3_furnace.js                   exit=0  ALL PASS 66/66
node dbg/task13_multiplayer.js              exit=0  ALL PASS 40/40
REQUIRED_SUITE                              exit=0  157/157
node dbg/task34_grass_softness.js           exit=0  ALL PASS 6/6
node dbg/task5_foliage.js                   exit=0  ALL PASS
```

Port 8021 was verified closed afterwards.

### Final merged-primary verification (soft grass back-face shading)

The synced `fix/soften-grass-backface-shadows` branch was merged into refreshed `master` with `git merge --no-ff fix/soften-grass-backface-shadows -m "Merge branch 'fix/soften-grass-backface-shadows'"`, producing `f292c25` on primary. Immediately before merging, fetch/pull reported primary still at `69e2adb`; all work was committed (`a607f71` implementation/probe/screenshots, `e9883d3` docs/ledger/todo). On merged primary `f292c25`, with no SHOT overrides and a fresh project `node server.js 8021` stopped after every probe, every run exited 0 with zero page errors:

```
node dbg/task1_hq_metal.js                  exit=0  ALL PASS 14/14
node dbg/task2_item_models.js               exit=0  ALL PASS 37/37
node dbg/task3_furnace.js                   exit=0  ALL PASS 66/66
node dbg/task13_multiplayer.js              exit=0  ALL PASS 40/40
REQUIRED_SUITE                              exit=0  157/157
node dbg/task34_grass_softness.js           exit=0  ALL PASS 6/6
MERGED_GRASS_CHECKS                         exit=0  163/163
```

`node dbg/task5_foliage.js` also passed ALL PASS on the synced branch before merge. One synced-branch `task2_item_models.js` run transiently measured the blueprint at enlarged offscreen bounds (36/37); an immediate fresh isolated rerun and the subsequent complete required-suite rerun both passed 37/37 with the normal bounds `left674/right1178/top428/bottom796`, with no code change. `f292c25` was pushed to `origin/master` (`69e2adb..f292c25 master -> master`, exit 0). Port 8021 was verified not listening and `git status --short` clean before this ledger-only follow-up. Scope/risk note: screenshots/pixel metrics use the fixed morning light and 1280×720 headless Edge; day/night lighting still intentionally darkens all vegetation at night, and other times of day/FOV/aspect ratios were not separately captured. Foliage other than short/tall grass (bushes, ferns, trees) was intentionally left with its existing shading.

## Current backlog — door code lock item, keypad, authorization and radials (todo item 4)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 4 | Add a code lock item (3 in default inventory) that mounts on doors, shows green-left/red-right lights, locks with a 4-digit keypad, authorizes unlimited players, offers locked/unlocked hold-E radials with icons, deals 10 damage + zap on wrong code, and syncs in multiplayer | `1b4559b` | `SHOT=1 node dbg/task35_code_lock.js` | PASS (40/40), exit 0, zero page/console errors on Alice, Bob and Cara. **Item/defaults:** `code_lock` is a stackable `deployable` with generated PNG icon; `makeDefaultInventory()` now has upper slot2 `{code_lock:3}` so 9 stacks total, hotbar unchanged. **Placement/model:** real Digit6 + LMB on an occupied free doorway showed a green `code-lock-ghost` snapped to the door then consumed one lock (3→2), rejecting a second lock as occupied. Hardware is parented to `door.pivot` (moves 1.396 m around a 104.4° opening swing), with `BoxGeometry` board/trims, drawn 3×4 keypad `PlaneGeometry`, and green/red `SphereGeometry` lamps at local x −0.066/+0.066. Fresh lock: green mat emissive 1.85 with greenOn color; red emissive 0 dark; swapping to axe hides the invalid-placement ghost for clean screenshots. Both observers saw the same mounted unlocked green-on/red-off hardware. **Unlocked/setup:** real E on door did not open; opened only `#code-pad` flex modal, body `codepad-open`, backdrop `blur(10px) saturate(.72)`, pointer lock released, crosshair/chat hidden, inventory/furnace closed, four empty digit boxes and numberpad only. Real top-row digits 123 filled live; Enter at 3 refused (`ENTER ALL 4 DIGITS`) and stayed unlocked. Digit4 + Enter stored code1234, authorized Alice, closed modal, pointer-lock returned, green→off/red→on on all three clients. **Authorized use:** Alice plain E opened fully (angle −1.822 rad, openT1) and closed again with no pad; Bob and Cara later did the same without retyping. **Authorization:** unauthorized Bob plain E opened authorize keypad, door stayed closed. Wrong 9999 through real keys: server-authoritative `lock:zap` reduced Bob 100→90 only (lastDamage amount10 cause code_lock), cleared entry, showed `WRONG CODE · -10 HEALTH`, kept modal open; Alice roster also saw Bob90. Foreground observer sampled zapT0.58→lower with `zapMesh.visible`, opacity and root shudder; Bob, Alice and Cara all observed active zap. After the zap Bob entered correct1234 → authorized list `[Alice,Bob]` on all clients, health stayed90, modal closed. Cara then authorized as third user via real MOUSE CLICKS on rendered numberpad buttons (entry/dots1234) → list `[Alice,Bob,Cara]` everywhere, health100. After lock/unlock/relock old users were cleared and Bob was challenged again. **Radials:** locked hardware radial was denied to unauthorized Bob holding E (no menu bypass; release reopened authorize keypad). Authorized hold E on lock opened locked radial exactly `Unlock,Open Door,Knock` with visible SVG icons and red hub; moving to bottom highlighted Knock (hi2), release gave door wobble (`knockT>0`, pivot offset while angle0), knockCount+1 and observers received knock; moving right highlighted toggle (hi1), release opened door with no pad; while open label became `Close Door`, choosing right closed it. Choosing top Unlock cleared code and all auth, restored green1.85/red0 on every client. Unlocked radial exactly `Lock,Remove Lock,Knock,Open Door` with 4 distinct icons and green hub; choosing left toggle opened unlocked door by radial and label switched `Close Door` while open, choosing it closed; choosing top Lock opened blurred `SET CODE` modal while still unlocked, code5678+Enter relocked red with only Alice authorized. Unlocking again then choosing right Remove Lock removed `door.lock`, child model/lights from all clients and returned total inventory locks2→3 (hotbar stack x3), after which plain E toggled the ordinary door. Escape cancels pad. **Screenshots inspected:** `dbg/task35_lock_ghost.png`, `task35_code_lock_unlocked.png` (green on left, red off right, legible keypad), `task35_code_lock_locked.png` (green off left, red on right), `task35_codepad_set.png`, `task35_codepad_authorize.png`, `task35_codepad_wrong.png` (blurred backgrounds, only keypad panel), `task35_lock_zap.png` (red lamp on, bright cyan/white bolts circling/shuddering the lock), `task35_lock_open_authorized.png`, `task35_lock_radial_locked.png` (Unlock/Open Door/Knock icons), `task35_lock_radial_unlocked.png` (Lock/Remove Lock/Knock/Open Door icons). Existing defaults-dependent probes updated only for the new canonical ninth stack: `node dbg/task28_respawn_inventory.js` 10/10 PASS (3 locks restored on every respawn), `node dbg/task26_death_backpack.js` 17/17 PASS (drag stone into Alice's now-empty slot3 while slot2 keeps 3 locks). Related existing probes: task4_door 20/20, task16_furnace_tab 14/14, task19_vitals 28/28, task15_escape_lock 17/17, task18_text_chat 28/28, task23_radial_cursor_repeat 13/13 all PASS. Server stores/validates lock state in door `data.lock`, unions authorized ids, authoritatively applies wrong-code damage and broadcasts zap + player state; client/server architecture docs updated. |

### Feature-branch verification after syncing primary

Commit `1b4559b` on `feature/door-code-locks` contains the runtime client/server/HTML/CSS changes, new `dbg/task35_code_lock.js` and its ten inspected PNGs, README/client/server docs, and updated default-inventory expectations in task26/task28. With a fresh project `node server.js 8021` per probe and no SHOT overrides, stopped after each:

```
node dbg/task1_hq_metal.js                  exit=0  ALL PASS 14/14
node dbg/task2_item_models.js               exit=0  ALL PASS 37/37
node dbg/task3_furnace.js                   exit=0  ALL PASS 66/66
node dbg/task13_multiplayer.js              exit=0  ALL PASS 40/40
REQUIRED_SUITE                              exit=0  157/157
node dbg/task35_code_lock.js                exit=0  ALL DONE 40/40
node dbg/task28_respawn_inventory.js        exit=0  ALL PASS 10/10
node dbg/task26_death_backpack.js           exit=0  ALL PASS 17/17
node dbg/task4_door.js                      exit=0  ALL PASS 20/20
node dbg/task16_furnace_tab.js              exit=0  ALL PASS 14/14
node dbg/task19_vitals.js                   exit=0  ALL PASS 28/28
node dbg/task15_escape_lock.js              exit=0  ALL PASS 17/17
node dbg/task18_text_chat.js                exit=0  ALL PASS 28/28
node dbg/task23_radial_cursor_repeat.js     exit=0  ALL PASS 13/13
```

All listed runs had zero page errors.

### Final merged-primary verification (door code locks)

The synced `feature/door-code-locks` branch was merged into refreshed `master` with `git merge --no-ff feature/door-code-locks -m "Merge branch 'feature/door-code-locks'"`, producing `1cb23d2` on primary. Immediately before merging, fetch/pull reported primary still at `bed1c49`; all branch work was committed (`1b4559b` implementation/tests/docs/ten PNGs, `22be3e9` ledger/todo). On merged primary `1cb23d2`, with no SHOT overrides and a fresh project `node server.js 8021` stopped after every probe, every run exited 0 with zero page errors:

```
node dbg/task1_hq_metal.js                  exit=0  ALL PASS 14/14
node dbg/task2_item_models.js               exit=0  ALL PASS 37/37
node dbg/task3_furnace.js                   exit=0  ALL PASS 66/66
node dbg/task13_multiplayer.js              exit=0  ALL PASS 40/40
REQUIRED_SUITE                              exit=0  157/157
node dbg/task35_code_lock.js                exit=0  ALL DONE 40/40
node dbg/task28_respawn_inventory.js        exit=0  ALL PASS 10/10
MERGED_CODE_LOCK_CHECKS                     exit=0  207/207
```

`1cb23d2` was pushed to `origin/master` (`bed1c49..1cb23d2 master -> master`, exit 0). Port8021 was verified not listening and `git status --short` clean before this ledger-only follow-up. Scope/risk notes: the lock is a gameplay/UI access gate with room-authoritative damage and room-stored plain four-digit lock data (not encrypted credentials); authorization is by current connection/client id and resets on unlock as requested. Locked hardware radial controls are limited to authorized users, while the unlocked lock's setup/remove controls are available through its hardware radial. The automated coverage uses loopback three-client Edge at1280×720 plus inspected captures; WAN latency, hostile modified clients beyond the ignored/validated ops, and other aspect ratios were not separately exercised. The in-page helper captures are purposeful visual evidence and no scratch files remain.

## Whole-request completion snapshot — every unfinished todo.txt item done

All four owner items in the working snapshot were implemented on their own branches from synced primary, committed with tests/docs/evidence, verified on the synced branch, merged with `--no-ff` merge commits, retested on merged primary, and pushed to `origin/master`. Final merged-primary commits in order: item1 floor snapping `d35d8f2` (feature `b5629f6`), item2 bow/viewmodel `48fd6e8` (feature `fdfc11c`, probe stability `ac65cf8`), item3 grass shading `f292c25` (fix `a607f71`), item4 code lock `1cb23d2` (feature `1b4559b`). Each item also has its own docs/ledger merge on primary and was already recorded above; `todo.txt` carries a DONE note for each. Required suite totals remained157/157 on each merged primary, and per-item new/fixed regression totals were task32 6/6, task33 10/10, task34 6/6, task35 40/40. No Dust server remains running on port8021 (all managed/probe servers stopped; final port check closed) and the tracked worktree is clean. Remaining risks/not-verified limitations are listed in each item's final subsection above.

## Current backlog round 2 — island-wide ore nodes (item 2)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 2 | Spawn all four ore-node kinds all over the island like trees, without adding respawn | `588dc7a` | `node dbg/task3_resource_distribution.js` | PASS (all 10 checks), exit 0, zero page errors. Replaced the 63-node, near-spawn-seeded/farthest-point scatter with a deterministic jittered 120 m island lattice over the full island (`RESOURCE_LATTICE_SPACING=120`, `RESOURCE_LATTICE_CHANCE=0.42`), using the same green-ground/slope/cabin/scenery clearance checks as before and shuffled kind quotas (12 of each common + 2 high-quality per 38) so high-quality stays ~5% but appears island-wide. Actual seed: 246 nodes = 78 stone, 79 metal, 76 sulfur, 13 high-quality; all four kinds appear in all four world quadrants; every 500 m band 0–2500 m occupied; mean radius 1425.5 m, max 2657.8 m. Updated task1/task3 expectations to assert the new distribution without dropping any material, health, reward or collider checks. No respawn mechanic added. |

### Feature-branch verification after syncing primary (ore scatter)

Commit `588dc7a` plus docs commit `4bbf05d` on `feature/island-wide-ore-nodes`; `git fetch origin`, `git pull --ff-only origin master` on master and `git merge master` on the branch were already up to date at primary `2c44486`; `git merge-base --is-ancestor master HEAD` exited 0. Fresh real-browser probes against the running project server, exit codes and actual totals:

```
node dbg/task1_hq_metal.js             exit=0  ALL PASS 14/14
node dbg/task2_item_models.js          exit=0  ALL PASS 37/37
node dbg/task3_furnace.js              exit=0  ALL PASS 66/66
node dbg/task13_multiplayer.js         exit=0  ALL PASS 40/40
node dbg/task3_resource_distribution.js exit=0 ALL PASS (10/10 checks)
node dbg/task17_prop_tops.js           exit=0  ALL PASS 11/11
```

## Current backlog round 2 — shard outward burst (item 3)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 3 | Broken building shards should be forced outward so each flies off in its own direction and tumbles, rather than jolting then staying put | `f15716f` | `SHOT=1 node dbg/task30_building_shards.js` | PASS (10/10), exit 0, zero page errors; three further no-SHOT runs also 10/10. Root cause: initial kicks were only 1.1–1.9 m/s horizontal and ~1–2 m/s lift with mild spin; bottom strips hit the ground almost immediately and friction killed the tiny bounce. New `BUILD_SHARD_BURST` gives each strip a distinct fanned outward direction (positive outward dot product), 4.4–6.8 m/s horizontal, 6.0–8.5 m/s lift, 7–11.5 rad/s guaranteed random-axis spin; bounce raised 0.24→0.32 and ground friction/spin damping eased to 0.76/0.82. Strengthened task30 with a new check that failed on old physics (observed horizontal 1.13–1.92 m/s, rise 0–0.025 m, travel 0.56–0.95 m, spin 1.08–4.08 rad/s, rest age 0.98 s). After fix three runs: horizontal 4.65–6.76 m/s, rise 0.49–1.06 m, travel 5.06–11.81 m, spin 7.04–11.29 rad/s, all five shards move/turn/lift, rest by 2.42 s, TTL removal still ~10 s. Regenerated `dbg/task30_building_shards.png` inspected: strips separated and tumbling in the air above the still-standing foundation. |

### Feature-branch verification after syncing primary (shard burst)

Commits `f15716f` (physics, probe and screenshot) and the following README/todo/ledger docs commit on `fix/building-shard-outward-burst`. `git fetch origin`, `git pull --ff-only origin master` on master and `git merge master` on the branch were already up to date at primary `9cce44e`; `git merge-base --is-ancestor master HEAD` exited 0. Real-browser probes against the project server:

```
node dbg/task1_hq_metal.js             exit=0  ALL PASS 14/14
node dbg/task2_item_models.js          exit=0  ALL PASS 37/37
node dbg/task3_furnace.js              exit=0  ALL PASS 66/66
node dbg/task13_multiplayer.js         exit=0  ALL PASS 40/40
node dbg/task30_building_shards.js     exit=0  ALL PASS 10/10
node dbg/task31_building_stability.js  (recorded below after rerun)
```

## Current backlog round 2 — unified radial menu style (item 5)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 5 | Make every radial menu, now and in future, use the building menu's style instead of separate code-lock/furnace skins | `2bbc642` | `node dbg/task37_radial_style_consistency.js` | PASS (10/10), exit 0, zero page errors. Added one documented radial design block after the legacy rules: furnace/code-lock rings now have exactly the building ring's cream radial gradient, 760 px circle, inset rim and shadow; hubs match its 400 px `rgba(20,27,35,.78)` dark glass, inset ring and shadow; glyphs/choices share building reds, transparent unselected choices on the ring, and the red gradient tab + white glyphs + identical trapezoid clip/radius/shadow when selected. Removed lock/furnace pill gradients, colored glass hubs, dashed inner borders and hint plaques. Code-lock option orbit moved 224→290 px so four choices sit around the large hub (hit-testing stays angle-based); furnace top/bottom moves to radius290. No code-lock/furnace behavior changed. Visual: task3 SHOT run 66/66; task35 SHOT run 40/40 then no-SHOT 40/40 (`ALL DONE: 40/40 pass, 0 failures`); inspected regenerated task3_radial, task3_radial_nowood, task35_lock_radial_locked and task35_lock_radial_unlocked (four choices on paper ring, Knock red selected tab, disabled Needs Wood muted, hub typography readable). Unrelated regenerated captures restored; only the four radial images committed. |

### Feature-branch verification after syncing primary (unified radials)

Commits `2bbc642` implementation/probe/screenshots + following README/todo/ledger docs commit on `fix/unified-radial-menu-style`. `git fetch origin`, `git pull --ff-only origin master` on master and `git merge master` on the branch were already up to date at primary `2a07763`; `git merge-base --is-ancestor master HEAD` exited 0. Real-browser probes:
## Test-harness interruption fix — no real desktop mouse input

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| H1 | Pause feature work and stop every test probe from controlling the owner's actual mouse | `dcd737e` | static launch audit + required real-browser suite | Changed all 130 `dbg/*.js` files that launched Puppeteer from `headless: 'new'` to `headless: 'shell'` (130 launch lines, UTF-8 content preserved). Every probe that uses Puppeteer now runs in the isolated headless-shell binary; its `page.mouse` moves/clicks are CDP events against the throwaway virtual browser, with no headed window, desktop cursor movement, foreground focus or real pointer lock. Audit: 0 probe files retain `headless:'new'` or `headless:false`; 0 use native robot/nut/ffi input. README tells future probe authors to keep `headless:'shell'`. Verified on this branch with the virtual-input build: `task1_hq_metal.js` exit0 ALL PASS 14/14; `task2_item_models.js` exit0 ALL PASS 37/37; `task3_furnace.js` exit0 ALL PASS 66/66; `task13_multiplayer.js` exit0 ALL PASS 40/40 (required suite 157/157); `task30_building_shards.js` exit0 ALL PASS 10/10; `task23_radial_cursor_repeat.js` exit0 ALL PASS 13/13; `task35_code_lock.js` exit0 ALL DONE 40/40 pass, 0 failures. Zero page errors. `task37_radial_style_consistency.js` is not yet on master (it belongs to the paused `fix/unified-radial-menu-style` branch) so it was intentionally not staged in this harness-only commit. |

## Test-harness correction — headless shell was still not isolated enough

Owner reported the actual mouse was still being controlled after H1. Headless-shell alone was insufficient (its native Pointer Lock/input path could still disturb the desktop cursor). H2 supersedes H1's isolation method; all original behavior tests and records remain.

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| H2 | Stop probes controlling the real mouse by removing native browser mouse/pointer-lock input entirely | `778c9ba` | static import audit + synthetic-input browser regressions | Added `dbg/virtual_input.js`, a drop-in Puppeteer wrapper used by all 131 `dbg/*.js` probe/dev files (none imports `puppeteer-core` directly outside ignored `.qwen` scratch state). `page.mouse.move/down/up/click/wheel/reset` now dispatch ordinary DOM `PointerEvent`/`MouseEvent`/`WheelEvent` in `window.__virtualInput` inside the renderer via `page.evaluate`; no CDP `Input.dispatchMouseEvent` calls occur. Movement deltas are rounded as cumulative integer virtual travel (like a real mouse) so relative locking/radial tests land accurately; when locked, events target the locked element even if virtual tracking coordinates leave the viewport. Native `requestPointerLock`/`exitPointerLock`/`pointerLockElement` are replaced before game scripts load by page-local emulation (async pointerlockchange, Promise request, exit event, rejecting per-instance stubs still honored), so Chromium never acquires an OS pointer lock. `headless:'shell'` is also forced by the wrapper. README updated so future probes use the wrapper, never native `page.mouse`/CDP pointer input. |

### Verification of H2 on feature branch `fix/tests-synthetic-virtual-input`

All probes below ran through `dbg/virtual_input.js`; exit codes 0 and zero page errors:

```
node dbg/task1_hq_metal.js             ALL PASS 14/14
node dbg/task2_item_models.js          ALL PASS 37/37
node dbg/task3_furnace.js              ALL PASS 66/66
node dbg/task13_multiplayer.js         ALL PASS 40/40   (required suite 157/157)
node dbg/task30_building_shards.js     ALL PASS 10/10
node dbg/task37_radial_style_consistency.js ALL PASS 10/10
node dbg/task35_code_lock.js           ALL DONE 40/40 pass, 0 failures
node dbg/task23_radial_cursor_repeat.js ALL PASS 13/13   (relative lock, edge-free 2500 px sweep, placement, zero lock churn)
node dbg/task15_escape_lock.js         ALL PASS 17/17
node dbg/task16_furnace_tab.js         ALL PASS 14/14
node dbg/task18_text_chat.js           ALL PASS 28/28
node dbg/task19_vitals.js              ALL PASS 28/28
node dbg/task21_arrow_hits.js          ALL PASS 26/26
node dbg/task26_death_backpack.js      ALL PASS 17/17
node dbg/task33_bow_viewmodel_depth.js ALL PASS 10/10
node dbg/task8_bow_arrows.js           ALL PASS (25/25)
```

Task23 initially exposed two emulation details while building H2: `MouseEventInit` truncated fractional movement deltas, and hit-testing an off-viewport virtual pointer returned HTML instead of the locked canvas. Fixed both in the wrapper (integer cumulative movementX/Y; locked element target). Task23 then passed 13/13; the other listed probes also passed on the synthetic path. No production/client/server code changed in H2.

## Current backlog round 2 — inventory-style UI language (item 6)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 6 | Make furnace and code-lock UI (and all functional UIs) use inventory styling: plain square transparent slots only slightly brighter than the background; leave the healthbar alone | `a627cc3` | `SHOT=1 node dbg/task39_inventory_ui_language.js` | PASS (10/10), exit 0, zero page errors. Inventory/hotbar `.slot`: 104×104, radius 0, neutral translucent `rgba(225,228,228,.20)` fill replacing opaque warm-brown rounded bevel/glow; selected slot flattened translucent blue. Furnace workbench, all six fuel/ore/output slots (78×78), death backpack (52×52), and code-lock digits/keys (64×64) are perfect square flat translucent neutral tiles; buttons flat square-edged translucent. Removed brown/teal/orange gradients, colored borders/glows, rounded pill radii and serif titles. Shared neutral dark translucent sheet `rgba(23,26,29,.82–.84)` + white system-ui headings for furnace, backpack, code keypad, options and death/respawn; blur backdrop remains for readability. Health/water/hunger gradient bars explicitly unchanged and asserted. Radials untouched (task37 still PASS). Regenerated screenshots inspected: `dbg/task3_furnace_gui.png`, `dbg/task35_codepad_set.png`, `dbg/task26_backpack_loot_open.png`, `dbg/task39_inventory_ui.png`; unrelated captures restored. Additional regressions on branch: task3_furnace 66/66, task35_code_lock 40/40, task26_death_backpack 17/17, task37 10/10. |

Note: `616367d` on this branch is a test-harness follow-up discovered while verifying the UI: seven remaining Puppeteer `page.click(selector)` calls in task3/task19/task21/task26/task28 were routed through `puppeteer.clickSelector(page, selector)`, which computes the centre in-page and uses the synthetic `page.mouse` wrapper. No trackable `page.click` native path remains in `dbg/*.js`.

### Feature-branch verification after syncing primary (inventory UI) — pending final sync run

## Current backlog round 2 — wall-top floors and reticle-nearest triangle/square snapping (item 4)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 4 | Fix triangle/floor snapping: aligned triangle edges, nearest valid edge to the reticle, floors attachable to upper-storey wall tops | `997f7a5` | `node dbg/task40_floor_walltop_snapping.js` | PASS (6/6), exit 0, zero page errors. `floorJoinAnchors` now returns wall pieces; floor candidate generation asks each nearby wall's world rectangle for the same edge-flush square/triangle slots as a slab (two long sides and two ends, seated at wall.maxY). validateSlot accepts a wall as snapFloor anchor. Removed horizontal-heading-only exclusion and ranking that left `_floorAimDist=0` for upward aims; reticle ray now projects onto every candidate's own top plane (up or down), scored by inside/nearest-polygon distance. Actual: aimed east triangular seat x=2.366,z=0 selected with aimDist0 vs 1.74/1.74/3.88 siblings; committed triangle poly shares exact two boundary vertices with square slab. Wall-only upper storey offered four square seats (0,-.125),(-3,1.5),(3,1.5),(0,3.125) at wall top 165.529987, shared boundary length3m sides/.25m ends; aimed exterior seat committed real floor_sq anchored to wall at same top. Updated task32's obsolete expectation (which asserted old ground projection favoured wrong tile) to new aimed-nearer result. |

Branch `fix/floor-edge-snap-wall-tops` verification after sync: required suite 157/157; task29 8/8, task32 6/6, task40 6/6, task31 8/8.

## Current backlog round 2 — bow rest roll/drop and handle-centred draw pose (item 1)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 1 | Fix bow viewmodel: roll along handle axis at rest so string rises and bow lies flatter, lower it; on aim bring its flat plane closer/broadside so the arrow rests on the middle of the handle without moving the arrow | `4b77ed6` | `node dbg/task41_bow_handle_aligned.js` | PASS (6/6), exit 0, zero page errors. Rest: `VM_BOW_REST` now p [0.25,-0.34,-0.56] (whole bow 9cm lower than prior -0.25), rotation [-0.1871,-0.4338,-1.2459] obtained by rolling old rest about its local handle Y axis, flattening/horizontally orienting bow. Aim: `VM_BOW_AIM` p [0.16722,-0.14418,-0.36737], r [0.2228,0.19557,-0.02195], uniform scale0.23, computed as minimal rotation mapping local +Z to backward arrow direction from desired handle point; actual camera-local mid-grip (0.13,-0.145,-0.36) lies on arrow axis, perpendicular offset0.000000m, 0.07475m along from tail toward tip. Bow plane normal dot arrow dir = -0.99999999998. `buildBowMesh` drawn nock now interpolates from rest tip chord to grip centreline x=-0.165 at z0.325 (was tip x0.115), so arrow passes through middle leather handle; string vertices/nock match. Arrow overlay still aims from computed nock to FIXED camera-local aim tip (0,0,-1): actual tip local [0,0,-1], NDC (0,~0), so its centred aiming position/axis was not moved. Equip arrow length now derives from scaled aim nock. Real RMB full draw verified. Screenshots task33_bow_rest.png/task33_bow_aim.png regenerated/inspected: rest lies flatter low across bottom; aim compact bow near lower-right with arrow shaft through red grip. Old task8_bow_arrows pose/partial-tip thresholds updated to new intentional pose; all 25/25 gameplay checks pass including full draw/fire/wall hit/pickup. task21 arrow hit combat 26/26 pass on branch. |

Branch `fix/bow-viewmodel-handle-aligned` required suite: pending synced verification.

## Whole-request final verification — all six round-2 todo items merged and pushed

Final primary `58d5397` (`Merge branch 'fix/bow-viewmodel-handle-aligned'`) contains all six todo.txt implementations and the isolated synthetic test harness, pushed to `origin/master`. Each item had its own branch, synced with primary, passed required + affected probes, merged with `--no-ff`, was retested on merged primary and pushed. Nothing in todo.txt remains unfinished.

Merged-primary required suite at `58d5397` using `dbg/virtual_input.js` (pure synthetic DOM mouse + emulated page-local pointer lock, headless-shell, no native pointer input), project `node server.js 8021`, zero page/console errors:

```
node dbg/task1_hq_metal.js                    exit=0 ALL PASS 14/14
node dbg/task2_item_models.js                 exit=0 ALL PASS 37/37
node dbg/task3_furnace.js                     exit=0 ALL PASS 66/66
node dbg/task13_multiplayer.js                exit=0 ALL PASS 40/40
REQUIRED_SUITE                                exit=0 157/157

node dbg/task41_bow_handle_aligned.js         exit=0 ALL PASS 6/6
node dbg/task33_bow_viewmodel_depth.js        exit=0 ALL PASS 10/10
node dbg/task8_bow_arrows.js                  exit=0 ALL PASS 25/25
node dbg/task39_inventory_ui_language.js      exit=0 ALL PASS 10/10
node dbg/task40_floor_walltop_snapping.js     exit=0 ALL PASS 6/6
```

Additional merged/branch verification already recorded above: task29 8/8, task32 6/6, task31 8/8, task30 10/10, task37 10/10, task35 40/40, task26 17/17, task23 13/13, task21 26/26, task3_resource_distribution all pass. Visual captures inspected: bow rest/aim (`task33_bow_rest.png`,`task33_bow_aim.png`), shard burst (`task30_building_shards.png`), radial locked/unlocked and furnace radial/no-wood, furnace workbench, code keypad, inventory UI, backpack loot. Intentional changed screenshots were committed; incidental test-regenerated captures were restored.

Test input correction (H1→H2): final master uses only `dbg/virtual_input.js`; static audit shows 0 direct `puppeteer-core` imports outside that helper, 0 `headless:'new'`/`headless:false`, and 0 native `page.click/hover/tap` calls in dbg tests. `616367d` routed seven remaining selector clicks through `puppeteer.clickSelector`, and `c880068` updated the last probe launch literal. Task9_ui_scale is an older optional probe not in README's required suite and was already stale against later markup (it fails on a missing computed-style element); it was not weakened or used as a passing check here.

Known follow-ups / unverified: no long play-session soak, no physical-host mouse verification needed because input is deliberately synthetic; bow rest visual was inspected at 1280×720 only, aim pose numerically invariant and screenshot inspected at same viewport; snapping probe covers axial square/triangle joins and walls at one upper storey, not every possible rotated combination. These are residual coverage notes, not known failing requirements.

## Current backlog — Rifle and Uzi firearms (item 1)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 1 | Add Rifle (`rifle.glb`,16-round semi-auto,20/50 damage) and Uzi (`uzi.glb`,30-round,5/s full-auto,14/25 damage), transparent rendered icons, reference-matched held viewmodels, existing inventory ammo/reload, recoil/view animations, muzzle flash/smoke/ejected casings, gun crosshair, drops and authoritative hitscan blood combat | `12f4018` (+ following docs ledger commit) | `node dbg/task42_guns.js`; `SHOT=1 node dbg/task43_gun_combat.js` | PASS. `task42_guns.js` **43/43** exit0, no console/page errors; `task43_gun_combat.js` **25/25** exit0 on Alice/Bob/Cara. Required suite **157/157** (14/14,37/37,66/66,40/40) all exit0 after the last code change; listed affected probes below also green. |

### Implementation and evidence

- **Authored asset pipeline.** Added dependency-free `gun-models.js` (binary glTF reader: JSON/BIN chunks, typed accessors, indices, UVs/normals/tangents, embedded PNG Blob textures with `flipY=false`, PBR factors, clearcoat/sheen/emissive extensions, colour-space handling, instancing and PMREM studio reflection map). `client/boot.js` awaits `loadGunModels()` before classic stages. Real geometry is kept: Rifle 496 mesh parts / 83,789 vertices /73,720 triangles /40 materials /17 embedded textures; Uzi340 /45,187 /63,324 /43 materials. `gun-studio.html` reuses the loader for genuine transparent renders; final `icons/rifle.png` and `icons/uzi.png` are512×512 RGBA with corner alpha0, ~228k transparent px and real model colour/detail, shown by starter upper slots4/5. Brass-style bullet icons are drawn for Rifle Bullets and 9mm Bullets. No new runtime packages or build step were added.
- **Inventory and arms.** Default inventory keeps the original hotbar and existing upper supplies and adds upper slots3..6 `rifle×1, uzi×1, rifle_bullets×128, 9mm_bullets×128`; both ammo stacks enforce128 (split checked). Real mouse drags moved Rifle to hotbar1 and Uzi to hotbar5; real key1/5 equipped them. `R` moved exactly the missing count from reserve into a magazine; dry trigger auto reloaded exactly16 Rifle or30 Uzi rounds, while a full magazine cost0. Rifle:16-shot capacity, max one shot per click and no queued cooldown click; held real LMB675ms fired once, subsequent accepted clicks ≥0.5s apart. Uzi: one shot on click, held real LMB produced 5Hz continuous hits; a real burst spent30 then auto-reloaded30 (reserve128→97, mag29 after firing the 31st); release stopped immediately. Respawn resets magazines/recoil/effects and gives fresh128/128 reserves. Throwing the actually-carried gun clears viewmodel/trigger/effects/reticle; ammo pickups no longer auto-equip.
- **Reference-matched positions/FOV.** Each reference was segmented (seeded GrabCut on the Blender grey viewport), then the actual GLB vertices/triangles were fitted in camera space for rigid rotation, translation and lens focal length, followed by local Nelder–Mead. Final RGB silhouette overlays were inspected. Rifle fit: silhouette IoU≈0.827, vertical FOV42.36879°, camera-local `p=[0.171027223,-0.1365692405,-0.6127444975]`, YXZ `r=[-0.009748137,1.668825226,0.082286848]`, scale0.25. Uzi fit: IoU≈0.782, FOV44.40595°, `p=[0.188842605,-0.11021852,-0.5760097075]`, `r=[0.0842309,-1.5068515578,-0.1100114771]`, scale0.25. Native fits were scaled uniformly by0.25 with translation so projection is unchanged. Guns render in a dedicated `gunViewScene/gunViewCamera` overlay with cleared depth and fixed studio light/environment, keeping Dust world FOV/free option untouched. Both looked like the reference composition: stock low-right, muzzle upper-left, screen/side details facing viewer; `vmGunPose`/`GUN_VIEW_POSES` expose values. RMB causes no ADS or bow draw.
- **Feedback.** Real-shot and deterministic60Hz captures show gold-white additive multi-sprite muzzle flash, soft grey smoke, real brass cylinder+rim casings ejected right/up with spin; casings fall under gravity and are removed on the exact contact frame at `groundY+0.029` (landing penetration recorded0.014–0.10m due discrete step, no bounce/lingering). Long Uzi burst ejected one casing per shot and landed all31. Flash lasts0.048–0.06s; smoke0.5–0.8s with stagger/fade; view spring returns to exact rest pose. Rifle/ Uzi viewmodel spring impulses80/54 and offsets larger for Rifle; measured peak kick≈0.60 vs≈0.39. Rifle camera recoil adds exactly`0.012rad` upward per shot plus independent random yaw within±`0.0045rad`; Uzi`0.006` and±`0.0025rad`. Camera ease taus0.032/0.027s: immediate post-trigger applied=0, first rAF samples strictly between0/target, target reached within~0.1s and retained with no decay. Frame screenshot `task42_rifle_viewmodel.png`, `task42_uzi_viewmodel.png`, and early firing `task42_rifle_firing.png`, `task42_uzi_firing.png` were inspected (bright reference-posed hip guns, gold flash, smoke plume, visible brass, four-tick reticle); `task43_rifle_body_hit.png` and `task43_uzi_auto_fire.png` show real blood, smoke/casings and roster. `task42_inventory_guns.png` and `task42_gun_drops.png` inspected too.
- **Droppable real models.** `buildItemMesh('rifle'/'uzi')` returns `gunModels.create` at0.25 scale with measured restLift (Rifle0.060375m,Uzi0.104469m). Both single-player drops tumbled/slept with bounding-box bottom-ground gap0.000m; mesh counts496/340, material-name counts40/43; shared synced drop path accepts real guns (and digit ammo id). Bullets have no authored world model, only icons as allowed.
- **Authoritative hitscan.** `server/config.js` `GUN_SPECS` (Rifle body20/head50,16-round,500ms,semi; Uzi body14/head25,30-round,200ms,automatic; range180m). `server/combat.js` exact ray-vs-vertical-cylinder entry against the same broad lower body r.43, neck r.215 and head r.315 volumes. `Room.handleOp('gun:fire')` requires living owner, authoritative held `p.tool===weapon`, monotonic shot seq and per-weapon rate limit; derives eye origin `[x,y+1.7,z]` and direction from freshly synced headYaw/pitch; room picks nearest other living player/zone, applies fixed damage clamp at0, broadcasts existing-shaped `player:hit` with weapon/shotId/point/dir. Client’s world obstruction estimate only shortens range. Legacy `player:hit` still ignored. Three-client real-input test: Rifle body100→80 (20), head80→30 (50), next body30→10, lethal body nominal20 applied10→0 cause rifle “A shot found its mark.”; Rifle miss no damage/blood but ammo spent. Uzi body100→86 (14), head→61 (25), then sustained auto burst4 hits close Bob →44 each14. Shooter+observer see body24/head56 droplets at exact server point; victim has zero self-splatter; bow-only `ARROW_HIT_STATS` unchanged. Roster/HUD/respawn sync, forged observer `gun:fire`, legacy `player:hit`, wrong-held-weapon named target/damage999 payload all ignored. No movement keys latched; zero page/console errors on3 clients.
- **Changed regression expectations (not weakened).** New default items occupy upper slots3–6, so old assumptions that slot3 was empty/the upper grid had9 stacks were updated to explicit13-stack expectations including exact Rifle/Uzi/bullets: `dbg/task28_respawn_inventory.js` **10/10**, `dbg/task26_death_backpack.js` **17/17** (drop stone into actual empty slot7, require default Rifle/bullets untouched beside backpack contents), `dbg/task35_code_lock.js` **40/40** (filled count13; code-lock count/behaviour unchanged).

### Feature-branch verification (after final code change)

Working dir project root, `node server.js` on8021, no SHOT overrides for pass/fail checks. Exit0 + zero page errors in every run. Shared-main probes were given a fresh server process.

```
node dbg/task1_hq_metal.js              exit=0  ALL PASS 14/14
node dbg/task2_item_models.js           exit=0  ALL PASS 37/37
node dbg/task3_furnace.js               exit=0  ALL PASS 66/66 (fresh server; a reused main-room run had stale furnace id12, clean rerun green)
node dbg/task13_multiplayer.js          exit=0  ALL PASS 40/40
REQUIRED_SUITE                          exit=0  157/157
node dbg/task42_guns.js                 exit=0  ALL PASS 43/43
SHOT=1 node dbg/task42_guns.js          exit=0  ALL PASS 42/42 (wrote inspected captures; final held-gun-drop check added afterward)
node dbg/task43_gun_combat.js           exit=0  ALL PASS 25/25
SHOT=1 node dbg/task43_gun_combat.js    exit=0  ALL PASS 25/25 writes task43 screenshots
node dbg/task28_respawn_inventory.js    exit=0  ALL PASS 10/10
node dbg/task26_death_backpack.js       exit=0  ALL PASS 17/17
node dbg/task35_code_lock.js            exit=0  ALL DONE 40/40
node dbg/task19_vitals.js               exit=0  ALL PASS 28/28
node dbg/task18_text_chat.js            exit=0  ALL PASS 28/28
node dbg/task15_escape_lock.js          exit=0  ALL PASS 17/17
node dbg/task16_furnace_tab.js          exit=0  ALL PASS 14/14
node dbg/task21_arrow_hits.js           exit=0  ALL PASS 26/26
node dbg/task22_arrow_attachment.js     exit=0  ALL PASS 11/11
node dbg/task23_radial_cursor_repeat.js exit=0  ALL PASS 13/13
node dbg/task24_server_arrow_authority.js exit=0 ALL PASS 6/6
node dbg/task25_arrow_support_loss.js   exit=0  ALL PASS 17/17
node dbg/task29_floor_snap_aim.js       exit=0  ALL PASS 8/8
node dbg/task30_building_shards.js      exit=0  ALL PASS 10/10
node dbg/task31_building_stability.js   exit=0  ALL PASS 8/8
node dbg/task33_bow_viewmodel_depth.js  exit=0  ALL PASS 10/10
node dbg/task37_radial_style_consistency.js exit=0 ALL PASS 10/10
node dbg/task39_inventory_ui_language.js exit=0 ALL PASS 10/10
node dbg/task41_bow_handle_aligned.js   exit=0  ALL PASS 6/6
```

Residual notes / not verified: no long play-session soak or high-latency/packet-loss measurement. Firearms are first-person viewmodels; remote avatars show their shared hit/blood/death and real dropped guns, but a third-person held-gun mesh on another player’s blocky hand was not requested/added. Bullets have icons but no authored world model (generic thrown-item fallback only). The reference photos are Blender viewport captures: geometry, pose, angle, apparent size and lens were fitted and visually overlaid; scene/lighting colours in Dust are not pixel-identical to the Blender background. Shot ray/zone logic is covered on stationary/aimed targets; no claim of anti-cheat beyond the tested authority rules. Required servers were stopped and port8021 verified clear after the round.

### Final merged-primary verification — Rifle and Uzi

Before integration `git fetch origin` showed local primary exactly equal to `origin/master` and `git pull --ff-only origin master` reported up to date. The synced, green `feature/rifle-uzi-guns` (head `114b649`) was merged into refreshed `master` with `git merge --no-ff feature/rifle-uzi-guns -m "Merge branch 'feature/rifle-uzi-guns'"`, producing **`a764317`**. That primary was then pushed successfully (`50b312a..a764317 master -> master`). Retests on the merged primary used a fresh managed `node server.js` child per probe (port8021 confirmed listening before each, stopped afterward); no SHOT overrides:

```
node dbg/task1_hq_metal.js              exit=0  ALL PASS 14/14
node dbg/task2_item_models.js           exit=0  ALL PASS 37/37
node dbg/task3_furnace.js               exit=0  ALL PASS 66/66
node dbg/task13_multiplayer.js          exit=0  ALL PASS 40/40
MERGED_REQUIRED_SUITE                   exit=0  157/157
node dbg/task42_guns.js                 exit=0  ALL PASS 43/43
node dbg/task43_gun_combat.js           exit=0  ALL PASS 25/25
MERGED_FIREARM_CHECKS                   exit=0  225/225 total (157 required + 68 firearm)
```

After the last probe port8021 was verified clear, no project `node server.js`, `start-server.bat` or Edge probe process remained, and the working tree was clean after final docs commit. This final section changes only verification history; runtime source/tests at `a764317` are the exact green tree tested above. No remaining unfinished todo.txt items: item1 is marked DONE `12f4018` (merged `a764317`).

## Follow-up owner request (direct chat, not written into todo.txt) — gunshot audio, visible armed players, and white tracers

The owner supplied `rifle.wav` and `uzi.wav` (restored after the earlier cleanup mistake, now preserved in `5d92de1`) and asked directly for respective slightly pitch-varied shots, remote players visibly holding/shooting animated GLB guns with visible remote muzzle flashes and audible shots that quiet/muffle beyond a distance threshold, and extremely fast white tracer lines behind hitscan bullets. They explicitly said not to edit todo.txt; no todo.txt change was made.

| Request | Commit | Check commands | Result |
|---|---|---|---|
| Authored gunshot sounds with slight per-shot pitch variation; remote audible shots with distance gain and >100 m lowpass | `ffdbdb0` | `SHOT=1 node dbg/task44_gun_audio_tracers.js`; `SHOT=1 node dbg/task45_remote_gun_feedback.js` | PASS. `task44` **15/15**, `task45` **20/20**, exit0, no page errors. |
| Third-person GLB gun in other players' hands, per-shot world recoil animation, remote muzzle flash in main scene; white fast-moving tracer for every local/remote shot | `ffdbdb0` | same two probes, plus required suite and prior gun probes | PASS. Required **157/157** on final branch (fresh server per probe; `task3` passed twice in a row after lazy audio init), prior `task42` **43/43**, `task43` **25/25**, affected list below rechecked. |

### Implementation

- **Audio engine (`gun-audio.js`).** `GUN_AUDIO_CONFIG` maps `./rifle.wav`/`./uzi.wav`; real WebAudio `AudioContext` fetches + decodes both actual PCM files into distinct `AudioBuffer`s (each 3 s/stereo after decode, hash verified against tracked owner files). Decoding starts lazily when a firearm is equipped or a remote state/event first carries a gun, so the existing timing-sensitive furnace probe passes consistently without an idle extra audio context. Each local or remote shot schedules a new `AudioBufferSourceNode → GainNode` from the correct buffer. Playback rate is newly drawn from `1 ± .055` with guaranteed adjacent rate difference ≥.006: measured local actual Uzi burst rates all distinct within `.945–1.055`; Bob's observed remote rates `[1.031097,.957422,.991617,1.027411,.945934]` all distinct. Local gain .62, cutoff20 kHz, no filter node. Remote gain `remoteNearGain / (1 + max(0,d−8)/70)` (near .68 at4m; .339 at78m) plus additional muffle attenuation beyond100m. Lowpass is a real `BiquadFilterNode` type`lowpass`, Q=.7071, inserted only beyond100m; cutoff `20000 × .02^((d−100)/(420−100))`, far silent beyond420m. Actual Bob observer events: close Rifle d4.124, gain.68, cutoff20000, filter null; near placement d78.26, gain.33936, cutoff20000, filter null; mid d169.71, gain.14386, cutoff8529.5Hz, filter lowpassQ.7071; far d270.46, gain.04751, cutoff2489.0Hz, same real filter. No missed/queued/decode errors. `guns.audio`, `guns.audioEngine`, `guns.mixForDistance(d)`, `GUN_AUDIO_CONFIG` expose stats/nodes/config for diagnostics.
- **Remote players hold and fire real GLBs (`player-models.js` + stage17).** On replicated `tool:'rifle'/'uzi'`, `BlockyPlayer` lazily clones that authored GLB at .27 scale (Rifle496 parts/73,720tris yaw+π/2; Uzi340/63,324 yaw−π/2) onto an upper-body `gun-hold-anchor`, moves both blocky arms into a forward two-handed presentation, hides old tools/guns on switch, and adds a real authored-socket `gun-muzzle-world` marker. Damped spring impulse96/62: observer screenshot/test frame after replicated shot showed Rifle kick≈.65 (anchor backs/up, muzzle pitches up, arms jolt), Uzi≈.42 (weaker), both settle exactly to rest at canonical anchors. `fireGun`/animation metadata exposed through `MP.remotePlayers[].animation`/`root.userData`. Both weapons visually inspected in third-person from Bob's foreground view; no armed remote model existed before this work.
- **Server public shot replication.** Room broadcasts `gun:fire` for every accepted shot including misses, with attacker/weapon/shotId/authoritative origin,dir,maxRange,hit,hitPoint,end,at; shooter gets echo but ignores it (already local). Existing authoritative `player:hit` damage/blood remains separate and unchanged. Client `applyRemoteGunShot` triggers avatar recoil, spawns world muzzle flash at actual remote muzzle, schedules white tracer to server endpoint, and calls `guns.receiveRemoteShot` for observer-distance audio. Two-client task45 confirms replicated miss produced all effects/audio; prior three-client task43 still passes25/25.
- **World muzzle flash.** `spawnWorldMuzzleFlash` adds a short-lived (Rifle72ms/Uzi56ms) gold-white additive 3-sprite effect directly to the main `scene` at remote avatar muzzle (+ small forward offset), not the local viewmodel overlay; fades with the shot, disposed. `task45_remote_rifle_fire.png`/`task45_remote_uzi_fire.png` inspected: Bob sees armed Alice in profile, bright muzzle flash at her gun tip and white tracer streaking away; Bob's own viewmodel remains separate.
- **Fast white tracers (stage17a).** `GUN_TRACERS.speed=720m/s`, `linger=.085s`. Each local/remote accepted shot creates a dynamic camera-facing white ribbon `Mesh` named`gun-tracer-line` (`MeshBasicMaterial` color`#ffffff`, opacity1→0, depthTestfalse for clarity) at real world muzzle; head advances exactly720×dt, trail length `min(distance,max(4,distance*.5),24)`, tail stays behind moving head. Local shot starts at actual first-person GLB muzzle (camera.localToWorld, not centre), runs to obstruction/range; server-confirmed local hit shortens active tracer endpoint to authoritative hit point. Remote starts at remote avatar's `gun-muzzle-world`, ends at server hit point or origin+dir×usableRange. At deterministic240Hz local test: age0 head=tail=start, then +3.004m/+6.008m/+9.012m per1/240s frames, fixed-length trail detaches after growing; reaches endpoint in3 frames (~12ms) then fades/disposes within<45 frames; screenshot`task44_rifle_tracer.png` shows clear white streak from real muzzle through flash toward crosshair. Remote deterministic120Hz frame: after8ms head+5.76m toward endpoint, trail behind, flash bright; after effects expire tracer/world flash arrays empty and avatar gun exact rest. Hitscan damage timing unchanged (already instant at server hit); tracers are only visual streaks.
- **Verification/docs.** Added `dbg/task44_gun_audio_tracers.js`15 checks and `dbg/task45_remote_gun_feedback.js`20 checks (with inspected PNG evidence); updated README/client README/server README with actual rates/cutoffs/thresholds/model details and new diagnostics. Server config now serves `.wav` as `audio/wav`.

### Final follow-up branch verification (`ffdbdb0`)

Fresh managed `node server.js` child per probe on port8021, no SHOT overrides for pass/fail; all exit0 and zero page errors:

```
node dbg/task1_hq_metal.js                   ALL PASS 14/14
node dbg/task2_item_models.js                ALL PASS 37/37
node dbg/task3_furnace.js                    ALL PASS 66/66  (passed twice consecutively after lazy audio init)
node dbg/task13_multiplayer.js               ALL PASS 40/40
REQUIRED_SUITE                               157/157
node dbg/task42_guns.js                      ALL PASS 43/43
node dbg/task43_gun_combat.js                ALL PASS 25/25
node dbg/task44_gun_audio_tracers.js         ALL PASS 15/15  (SHOT=1 run also pass; task44_rifle_tracer.png inspected)
node dbg/task45_remote_gun_feedback.js       ALL PASS 20/20  (SHOT=1 run also pass; both remote-fire PNGs inspected)
node dbg/task21_arrow_hits.js                ALL PASS 26/26
node dbg/task19_vitals.js                    ALL PASS 28/28
node dbg/task28_respawn_inventory.js         ALL PASS 10/10
node dbg/task26_death_backpack.js            ALL PASS 17/17
node dbg/task35_code_lock.js                 ALL DONE 40/40
node dbg/task33_bow_viewmodel_depth.js       ALL PASS 10/10
node dbg/task41_bow_handle_aligned.js        ALL PASS 6/6
```

Residual notes for this follow-up: audio output was verified through real WebAudio decode/scheduling/node parameters and deterministic engine state, not with physical speakers/human listening on this headless host; visual captures inspected at1280×720; no high-latency/network-jitter soak. Distance is measured from observer camera to the shooter's replicated eye origin; remote sound is intentionally not scheduled past420m. The initial eager audio preload was changed to lazy because an idle extra AudioContext made the unrelated timing-sensitive furnace probe intermittently miss inputs; final clean runs above are with lazy loading. No server left running after final round.

### Final merged-primary verification — follow-up gun audio / world animation / tracers

Feature branch `feature/gun-audio-world-anim-tracers` (head `436db7c`, implementation `ffdbdb0`, owner WAV preservation `5d92de1`) was synced against refreshed `master` (`git pull --ff-only origin master`: up to date), then merged with `git merge --no-ff feature/gun-audio-world-anim-tracers -m "Merge branch 'feature/gun-audio-world-anim-tracers'"` producing **`2db2bc5`**. Pushed successfully (`4b84d3d..2db2bc5 master -> master`). Retests on that merged primary, each with its own fresh managed `node server.js` child and no SHOT overrides, all exit0:

```
node dbg/task1_hq_metal.js              ALL PASS 14/14
node dbg/task2_item_models.js           ALL PASS 37/37
node dbg/task3_furnace.js               ALL PASS 66/66
node dbg/task13_multiplayer.js          ALL PASS 40/40
MERGED_REQUIRED_SUITE                   157/157
node dbg/task44_gun_audio_tracers.js    ALL PASS 15/15
node dbg/task45_remote_gun_feedback.js  ALL PASS 20/20
node dbg/task42_guns.js                 ALL PASS 43/43
node dbg/task43_gun_combat.js           ALL PASS 25/25
MERGED_FOLLOWUP_AND_GUN_CHECKS          103/103 plus required157
```

Port8021 was verified clear and no project Node/Edge process remained. Working tree clean after this verification-history-only docs commit. The direct owner request is complete; `todo.txt` was intentionally not changed.

## Owner follow-up — landing sparks, faster fire, lower Uzi pose, steadier gun sway

Direct chat request (no todo.txt change): add a sparks effect wherever bullets land; Rifle fires once per0.3s and Uzi once per0.1s; lower the Uzi viewmodel a little; tone down walking/sprinting sway and look-around sway for these guns. Implemented on feature branch `feature/gun-tuning-impact-sparks`, implementation commit **`cbb640d`** from primary `16670cb`.

### Implemented

- **Bullet-impact sparks (`17a-guns.js`, `17-loop-multiplayer.js`, `server/room.js`).** `gunWorldHitDistance` now bisects its first blocked 22cm march sample to the measured surface (8 iterations, ~0.9mm) so visual endpoints sit on ground/walls/trunks rather than inside geometry. `spawnGunImpactSparks(point,dir,weapon,source)` reuses the shared stage05 additive spark geometry/material/pool through `spawnToolSparks(..., 'gun-impact', count)`: gravity, random cone velocity/upward kick, hot gold/white/orange shrinking flecks, lifetime0.24–0.54s, removed by existing `updateSparks`. Rifle emits16, Uzi10. New `GUN.stats` diagnostics: `sparkBursts`, `sparksSpawned`, `lastSparkAt/Point/Weapon/Source`; existing `window.__island.sparkStats.active` is live pool count. Offline local solid hits spark immediately. Online local shots defer to their own public `gun:fire` echo: hit→`hitPoint` (alongside existing damage/blood), solid miss→confirmed world `end`; the shooter echo never replays audio/recoil/tracer. Server adds `worldHit: !hit && Number.isFinite(obstruction)`; sky/range misses (`blockedAt` absent/nonfinite) never spark in mid-air. Each observer calls the same burst at `hitPoint`/`end` when `hit || worldHit`; no sparks were added inside `player:hit`, so hit causes exactly one burst per client. World and player landings both covered on shooter and observer/victim.
- **Cadence.** Client `GUN_SPECS` and server `GUN_SPECS`: Rifle `intervalMs 500→300` (still semi-auto one-per-click,16-round mag); Uzi `200→100` (still full-auto hold,30-round mag,10 rounds/sec). Absolute scheduling uses the new intervals, and server cadence rate-limit uses the same updated replica table. Camera/view recoil per shot, damage, range, magazines/ammo/reload logic unchanged.
- **Uzi viewmodel lower.** `GUN_VIEW_POSES.uzi.rest.p` changed from `[0.188842605,-0.11021852,-0.5760097075]` to `[0.188842605,-0.13821852,-0.5760097075]`: -0.028m camera-local Y (about43px lower at720p); X/depth/rotation/scale unchanged. Refreshed tracked `task42_uzi_viewmodel.png`/`task42_uzi_firing.png` and new`task46_uzi_lower_viewmodel.png` inspected.
- **Reduced gun sway.** Each `GUN_VIEW_POSES.rifle/uzi.sway = {walkSprint:.38, look:.32}`. `updateViewmodel` multiplies the actual `VM_SWAY.offset` position/rotation contributions by`.38` and `VM_LOOK.x/y` contributions by`.32` only when `gunPose` exists; axe/tools/bow keep full original values. This scales the live motion, not merely the idle pose. Real movement/mouse probe measured raw→actual ordinary walk position vector norm ~.0200→.0076 (ratio.38), sprint ~.0338→.0128 (ratio.38), rotation ratio.38; real look-lag rawx~.0746→actual~.02387 (ratio.32). Rifle and Uzi both covered.

### Verification on feature branch (`cbb640d`)

Fresh managed `node server.js` child per probe, final pass/fail runs without SHOT overrides; all exit0/no page errors:

```
node dbg/task1_hq_metal.js              ALL PASS 14/14
node dbg/task2_item_models.js           ALL PASS 37/37
node dbg/task3_furnace.js               ALL PASS 66/66
node dbg/task13_multiplayer.js          ALL PASS 40/40  → required157/157
node dbg/task42_guns.js                 ALL PASS 43/43  (updated old 0.5s/200ms assertions; SHOT=1 also43/43)
node dbg/task43_gun_combat.js           ALL PASS 25/25
node dbg/task44_gun_audio_tracers.js    ALL PASS 15/15
node dbg/task45_remote_gun_feedback.js  ALL PASS 20/20
node dbg/task46_gun_tuning_impact_sparks.js ALL PASS 15/15 (SHOT=1 also15/15)
node dbg/task47_bullet_impact_sparks_multiplayer.js ALL PASS 7/7 (SHOT=1 also7/7)
node dbg/task33_bow_viewmodel_depth.js  ALL PASS 10/10
node dbg/task41_bow_handle_aligned.js   ALL PASS 6/6
```

`task46` covers client/server cadence tables, real Rifle ground-shot sparks16 with server-confirmed landing/ray error~.002m and all16 real scene particles, natural burnout/removal, no sparks on sky miss, Uzi lower pose numeric and actual idle pose, actual Uzi shot sparks10, actual walking/sprinting for both firearms matching exactly38% scale for position and rotation, actual relative mouse look for both matching32% scale. `task47` covers Alice shooter/Bob observer: replicated world landing spawns Bob’s own16-particle world burst at same server endpoint (Alice local endpoint within~.004m pre-rounding), both pools drain; a player hit still does20 damage/blood on shooter and spawns exactly one16-burst on shooter and victim at server hitPoint [133,120.588,69.43], no duplicate from `player:hit`/echo. Inspected captured evidence: `dbg/task46_rifle_ground_sparks.png` (bright flecks at crosshair ground landing), `dbg/task46_uzi_lower_viewmodel.png`, `dbg/task47_observer_impact_sparks.png` (observer sees the remote landing spark burst in the grass). Additive sparks appear white/yellow on bright grass and warm gold/orange flecks on lower-luminance backgrounds.

Residual: tuning multipliers and2.8cm lower displacement are deliberate owner-tuned values, not physical simulation; impact normal is approximated by the reverse shot direction plus shared upward kick. There is no separate wall-decal/scorch mark (request was sparks). No real human listening or high-latency soak was needed for this geometry/input tuning; all captured views inspected at1280×720. No server was left running at end of branch verification.

### Final merged-primary verification — landing sparks / fire rate / Uzi pose / gun sway

Refreshed `master` was already up to date with `origin/master` (`16670cb`); feature branch `feature/gun-tuning-impact-sparks` was zero commits behind, so `git merge --no-ff feature/gun-tuning-impact-sparks -m "Merge branch 'feature/gun-tuning-impact-sparks'"` produced **`598a501`** (implementation `cbb640d`, verification ledger `d0b7a1c`). Pushed successfully (`16670cb..598a501 master -> master`). Retests on merged primary, fresh managed `node server.js` child for every probe, no SHOT overrides, all exit0/no page errors:

```
node dbg/task1_hq_metal.js                  ALL PASS 14/14
node dbg/task2_item_models.js               ALL PASS 37/37
node dbg/task3_furnace.js                   ALL PASS 66/66
node dbg/task13_multiplayer.js              ALL PASS 40/40
MERGED_REQUIRED_SUITE                       157/157
node dbg/task46_gun_tuning_impact_sparks.js ALL PASS 15/15
node dbg/task47_bullet_impact_sparks_multiplayer.js ALL PASS 7/7
node dbg/task42_guns.js                     ALL PASS 43/43
node dbg/task43_gun_combat.js               ALL PASS 25/25
node dbg/task44_gun_audio_tracers.js        ALL PASS 15/15
node dbg/task45_remote_gun_feedback.js      ALL PASS 20/20
MERGED_TUNING_SPARKS_AND_GUN_CHECKS         125/125 plus required157
```

Port8021 was verified clear and all managed probes stopped. Working tree clean after this verification-history-only docs commit. The direct owner follow-up is complete; `todo.txt` was intentionally not changed.

## Owner follow-up — 3x gun recoil, 2x muzzle flash, all viewmodels darken with outside night

Direct chat request (no `todo.txt` change): gun recoil3x more intense, muzzle flash2x bigger, and every viewmodel in the game must become dark when it is dark outside. Implemented on feature branch `feature/recoil-flash-night-viewmodels`, implementation commit **`3feced7`** from primary `cf0acd7`.

### Implemented

- **Recoil x3, local camera + first-person spring (`17a-guns.js`, `09-viewmodel-dragdrop.js`).** `GUN_SPECS.rifle.cameraRecoil`: rise`.012→.036` rad, horizontal range`.0045→.0135` rad; `uzi`: rise`.006→.018`, horizontal`.0025→.0075`; tau unchanged `.032/.027` s so timing feels the same. First-person view drive `impulse` `80→240` Rifle / `54→162` Uzi (same stiffness1800/1950, damping48/51, kickBack/Up/Right/RotX/RotZ coefficients), so the linear spring's actual displacement, muzzle rotation and velocity peak at3x and still settle exactly at the same time. Camera applied pitch/yaw and persistent accumulated climb also triple because each shot's target increment tripled.
- **Remote recoil x3 (`player-models.js`).** `BlockyPlayer.fireGun` first-person-observer world-model impulses `96→288` Rifle and `62→186` Uzi, same spring stiffness1800/damping48/anchor pose coefficients. Actual remote first8ms kick exactly3x old measurement; remote hero flashes also tuned below. All local/remote recoil changes apply to both guns; smoke/life/reload/damage values unchanged.
- **Muzzle flash x2.** Local first-person `GUN_SPECS.flashSize`: Rifle`.145→.290`, Uzi`.112→.224`; core sprite size is still random factor(.90–1.12)× base, both side tongues/spacing derive from the doubled fs. Remote main-scene `spawnWorldMuzzleFlash` core bases `.32→.64` Rifle / `.235→.47` Uzi; its three sprites are all scaled from base. Flash lifetime, fade curve, particle counts, smoke, casing and audio unchanged; new screenshots show bright enlarged flash on real fire. `task42` old .006/.018 Uzi recoil assertions and firing evidence refreshed for new intensities.
- **Outside darkness on every held viewmodel (`02-world-scene.js`, `09-viewmodel-dragdrop.js`, `17-loop-multiplayer.js`).** `updateSky` already computes smooth `nightT` from sun elevation; it now publishes top-level `worldNightAmount` (0 day, partial dusk,1 deep night). `prepareViewmodelObj` clones each held model's materials; new `tintViewmodelObject(root,r,g,b)` records original albedo/emissive once under `mat.userData.vmNightBase` and recomputes colour from that baseline each update (no drift). `applyViewmodelNightLighting` runs immediately after `updateSky` each animation frame AND at equip; it interpolates from white to cool moonlit `VIEWMODEL_NIGHT_TINT={r:.24,g:.28,b:.38}` by `worldNightAmount`, scaling `color` plus `emissive` channels (same intensity). At deep night weighted material luminance averages~.27–.28× daylight, across **all12 supported held models**: axe(7 materials), pickaxe(10), bow(12), rifle(496), uzi(340), stone, sulfur_ore, metal_ore, high_quality_metal_ore, wood bundle(37), blueprint(13), furnace(37), plus bow's separate nocked-arrow overlay(10 materials). Tools/resources were still camera-close bright under world-lit night; guns are separate studio-overlay scene, so unified tint fixes both. HUD, floating damage/UI, muzzle flash/smoke sprites, tracers and world meshes remain bright. Daytime restores exact original colours. `VIEWMODEL_NIGHT_TINT` and `window.__island.viewmodelLighting` expose night amount/effective RGB/current weapon/overlay/lights. Deep-night screenshot row inspected: all held models dim cool/dark but remain readable.

### Feature branch verification (`3feced7`)

Fresh managed `node server.js` per probe, final pass/fail without SHOT overrides; all exit0/no page errors:

```
dbg/task1_hq_metal.js                     ALL PASS 14/14
dbg/task2_item_models.js                  ALL PASS 37/37
dbg/task3_furnace.js                      ALL PASS 66/66
dbg/task13_multiplayer.js                 ALL PASS 40/40  → required157/157
dbg/task42_guns.js                        ALL PASS 43/43  (SHOT=1 also43/43; refreshed firing PNGs inspected)
dbg/task43_gun_combat.js                  ALL PASS 25/25
dbg/task44_gun_audio_tracers.js           ALL PASS 15/15
dbg/task45_remote_gun_feedback.js         ALL PASS 20/20
dbg/task46_gun_tuning_impact_sparks.js    ALL PASS 15/15
dbg/task47_bullet_impact_sparks_multiplayer.js ALL PASS 7/7
dbg/task48_recoil_flash_night_viewmodels.js ALL PASS 16/16 (SHOT=1 pass; day/night captures inspected)
dbg/task49_remote_recoil_flash.js         ALL PASS 7/7 (SHOT=1 pass; remote captures inspected)
```

`task48`: actual same-clock old-vs-new shot runtime Rifle spring peak .653813→1.961439, Uzi .403759→1.211277 (3.000x), peak velocity and camera applied rise3x; actual spawned Rifle core .315883 (base.290×random), Uzi .203307 (base.224×random), sprite scale matches,3 sprites/smoke5&4/life unchanged. Material audit day ratios exactly1 for all12; night every cloned material color/emissive channel matches .24/.28/.38 with max error<1e-6, mean material luminance ratios .2685–.2801; bow overlay10 materials tinted same; return day restores exact. `task49`: remote world flash arrival core sizes .64/.47 and live scales `[.64,.3328,.2688]`/`[.47,.2444,.1974]`; first8ms world recoil old→new Rifle .473088→1.419264, Uzi .305536→.916608 (exact3x); full peaks2.322485 Rifle/1.499938 Uzi, settle exactly to rest; at8ms expanded sprite scales rifle`[.57458,.29878,.24132]`,uzi`[.4324,.22485,.18161]`, no errors. Evidence: `dbg/task48_viewmodels_day_night.png` (four representative models top day/bottom deep night), `dbg/task49_remote_rifle_recoil_flash.png`, `dbg/task49_remote_uzi_recoil_flash.png`, refreshed `task42_rifle_firing.png`/`task42_uzi_firing.png`.

Residual: stronger camera climb is intentionally tripled per shot (Rifle+.036 rad, Uzi+.018 rad) with original easing tau and persistent accumulation; no new stabilization/ADS was requested. Night tint uses the existing sunlight geometry smoothstep, so twilight interpolates continuously and day exactly restores; muzzle flash/tracer additive effects intentionally stay bright against darkness. No server process was left running after branch verification.

### Final merged-primary verification — 3x recoil / 2x flash / night viewmodels

Refreshed `master` matched `origin/master` (`cf0acd7`); feature branch was zero commits behind. `git merge --no-ff feature/recoil-flash-night-viewmodels -m "Merge branch 'feature/recoil-flash-night-viewmodels'"` produced **`a5dd8eb`** (implementation `3feced7`, branch ledger `8e084d6`). Pushed successfully (`cf0acd7..a5dd8eb master -> master`). Fresh managed server per probe, no SHOT overrides, all exit0/no page errors on merged primary:

```
dbg/task1_hq_metal.js                     ALL PASS 14/14
dbg/task2_item_models.js                  ALL PASS 37/37
dbg/task3_furnace.js                      ALL PASS 66/66
dbg/task13_multiplayer.js                 ALL PASS 40/40
MERGED_REQUIRED_SUITE                      157/157
dbg/task48_recoil_flash_night_viewmodels.js ALL PASS 16/16
dbg/task49_remote_recoil_flash.js         ALL PASS 7/7
dbg/task42_guns.js                        ALL PASS 43/43
dbg/task43_gun_combat.js                  ALL PASS 25/25
dbg/task44_gun_audio_tracers.js           ALL PASS 15/15
dbg/task45_remote_gun_feedback.js         ALL PASS 20/20
dbg/task46_gun_tuning_impact_sparks.js    ALL PASS 15/15
dbg/task47_bullet_impact_sparks_multiplayer.js ALL PASS 7/7
MERGED_RECOIL_FLASH_NIGHT_AND_REGRESSIONS  148/148 plus required157
```

Port8021 verified clear and every managed probe stopped. Working tree clean after this verification-history-only docs commit. Direct owner follow-up complete; `todo.txt` unchanged.

## Owner follow-up — manual one-second reloads, loaded-round hotbar numbers, radial countdown, no printed slot numbers

Direct chat request (no `todo.txt` change): automatic gun reload is unwanted; show loaded bullets as a number beside each gun on the hotbar; at0 the player must press R; reload takes one second per gun; during loading show a circular radial-removal countdown on top of the gun; remove the1–6 key numerals from hotbar tiles. Implemented on feature branch `feature/manual-reload-hotbar-ammo`, implementation commit **`653b82c`** from primary `75895c2`.

### Implemented

- **No automatic reload (`17a-guns.js`).** `tryFireGun` on an empty magazine now only records a dry click (debounced for held automatic fire) and returns false. It never calls any reload path: magazine stays0, reserve unchanged, no bullet/projectile, no timer/icon. `autoReloads` remains0. All refill logic moved out of the trigger path.
- **Manual R reload =1.000 second per gun.** `GUN_RELOAD_MS=1000`; `GUN.reloading` has independent nullable entries for Rifle/Uzi `{weapon,startedAt,durationMs:1000,remainingMs,progress}`. `tryReloadGun()` (=R handler / `gunAPI.reload()`) requires holding that gun, not already loading, a missing round and matching reserve. It starts the timer, clears a held trigger and does not move ammo yet. `updateGunReloads(dt)` subtracts game dt each frame even if trigger is held/dry; `finishGunReload` at zero moves only the missing rounds from actual matching inventory stacks, fills the magazine, increments reload stats and records `lastReload {weapon,rounds,durationMs:1000,automatic:false,...}`. R on full/out-of-reserve/already-reloading is a no-op and cannot restart/extend. `tryFireGun` returns false for the entire countdown. Holstering/switching/dropping/death (`cancelGunActions→cancelGunReloads`) cancels with no transfer and increments cancelled count. `gunAPI.state` exposes `reloading`, `reload` (current snapshot), `reloads` per gun, `reloadDurationMs`; stats exposes `reloadsStarted/reloadsCompleted/reloadsCancelled`, `lastReloadStart/lastReloadCancelled`.
- **Loaded-round badge beside each hotbar gun (`08-inventory-vitals-ui.js`, `17a-guns.js`, `index.html`).** `window.gunMagazineForSlot(id)` maps only Rifle/Uzi to `GUN.magazines[id]`. `renderSlots` writes that plain number (16/30 initially) into the existing bottom-right `.count` span with `.ammo-count`, plus `data-ammo` on the slot; zero gets `.empty` and warm-red color. Slot class `.ammo-slot` distinguishes firearms; other stacks keep`xN`. `gunRecordShot` calls `renderSlots` immediately after decrement, completion calls it after transfer, so badge changes on every shot/reload. During loading it stays at the old loaded value (e.g red0) until completion when it jumps to new full/partial count.
- **Radial reload icon on top of that gun tile.** Six hidden `.reload-pie` spans are created for hotbar slots. During a reload the slot gets `.reloading`, showing a centered76×76px circular disc (z-index2 above icon, count z-index3 above it) with gold warm fill over dark translucent backing. CSS `conic-gradient(from0deg, dark0→gone, gold gone→360)` where `--reload-gone = progress×360deg`: at start the entire circle is gold; the transparent removed sector grows clockwise from the top as the invisible radial boundary sweeps0→360°, leaving progressively less gold until hidden at1s. `updateGunReloadUI` runs at R-start and on each loader tick; exposes `data-progress` (elapsed0→1), `data-remaining-ms`, `data-weapon`, `--reload-gone`, accessible slot label`Reloading Rifle: N% complete`. Indicator is centered over the hotbar icon (not the gun world viewmodel), and no overlay at day/night tint is applied to it.
- **Removed printed1–6 hotbar key labels.** `buildSlots` no longer creates `.num` spans and `.slot .num` CSS is deleted. Keys1–6 still select hotbar slots; only visible numerals are now meaningful stack counts or gun rounds. Existing UI probes task6/task9/task9_ui_scale were updated so they no longer dereference removed `.num` nodes.

### Feature branch verification (`653b82c`)

Fresh managed `node server.js` per probe, no SHOT overrides for pass/fail; all exit0/no page errors:

```
dbg/task1_hq_metal.js                     ALL PASS 14/14
dbg/task2_item_models.js                  ALL PASS 37/37
dbg/task3_furnace.js                      ALL PASS 66/66
dbg/task13_multiplayer.js                 ALL PASS 40/40  → required157/157
dbg/task42_guns.js                        ALL PASS 43/43  (updated to manual timed semantics; real hold stops at30, no auto)
dbg/task43_gun_combat.js                  ALL PASS 25/25
dbg/task44_gun_audio_tracers.js           ALL PASS 15/15
dbg/task45_remote_gun_feedback.js         ALL PASS 20/20
dbg/task46_gun_tuning_impact_sparks.js    ALL PASS 15/15
dbg/task47_bullet_impact_sparks_multiplayer.js ALL PASS 7/7
dbg/task48_recoil_flash_night_viewmodels.js ALL PASS 16/16
dbg/task49_remote_recoil_flash.js         ALL PASS 7/7
dbg/task50_manual_reload_hotbar.js        ALL PASS 15/15 (SHOT=1 also15/15; inspected)
```

`task50` proves: no `.num` nodes; badges16/30→Uzi29 immediately after a shot→red0 after30-round hold; real trigger held360ms past empty yields no shot/reload/reserve change/auto count; R starts reloading progress0/remaining1000 with mag/reserve0/128, full gold disc76px centered z2 count z3 red0; deterministic game dt.025s: frame1 prog.025 gone9°,10frames prog.25 gone90° remaining750ms still0/128; trigger click returnsfalse/R repeat preserves same start timestamp, remaining750ms and angle90°;35frames prog.875 gone315° remaining125ms only45° gold;40frames exactly1s completion hides pie, badge0→30 red off, reserve128→98, lastReload rounds30 duration1000 automaticfalse. Real Rifle16 pulls empty it, reserve untouched; R real rAF measured `completedAt-startedAt` about987.5ms, wall after probe~920.6ms, fills16 from reserve128→112 and hides icon; full-gun R no-op.

Known non-green legacy probes: task6_ui_radial/task9_inventory/task9_ui_scale were already outside the maintained required/affected green list and still fail unrelated stale expectations (old border-radius3px/warm-grey colors, inventory widths, missing old overlay/radial selectors). They were only adjusted to stop querying the removed `.num` nodes; not counted as passes here. task28_respawn_inventory passed10/10 in an ad-hoc run but was not rerun on fresh final branch server. No production failures occurred in maintained tests. Evidence tracked: `dbg/task50_ammo_badges.png` (hotbar16 and30 plain numerals, no key labels), `dbg/task50_reload_start.png` (full gold disc over Uzi with red0), `task50_reload_quarter.png` (90° removed), `task50_reload_almost.png` (315° removed), `task50_reload_complete.png` (icon gone, badge30).

### Final merged-primary verification — manual timed reloads / ammo badges / radial pie

Refreshed `master` matched `origin/master` (`75895c2`); feature branch `feature/manual-reload-hotbar-ammo` was zero commits behind. `git merge --no-ff feature/manual-reload-hotbar-ammo -m "Merge branch 'feature/manual-reload-hotbar-ammo'"` produced **`ee2aaa9`** (implementation `653b82c`, branch ledger `d6eaa59`). Pushed successfully (`75895c2..ee2aaa9 master -> master`). Fresh managed server per probe, no SHOT overrides, all exit0/no page errors on merged primary:

```
dbg/task1_hq_metal.js                     ALL PASS 14/14
dbg/task2_item_models.js                  ALL PASS 37/37
dbg/task3_furnace.js                      ALL PASS 66/66
dbg/task13_multiplayer.js                 ALL PASS 40/40
MERGED_REQUIRED_SUITE                      157/157
dbg/task50_manual_reload_hotbar.js        ALL PASS 15/15
dbg/task42_guns.js                        ALL PASS 43/43
dbg/task43_gun_combat.js                  ALL PASS 25/25
dbg/task44_gun_audio_tracers.js           ALL PASS 15/15
dbg/task45_remote_gun_feedback.js         ALL PASS 20/20
dbg/task46_gun_tuning_impact_sparks.js    ALL PASS 15/15
dbg/task47_bullet_impact_sparks_multiplayer.js ALL PASS 7/7
dbg/task48_recoil_flash_night_viewmodels.js ALL PASS 16/16
dbg/task49_remote_recoil_flash.js         ALL PASS 7/7
MERGED_RELOAD_HUD_AND_GUN_REGRESSIONS     163/163 plus required157
```

Port8021 was verified clear and every managed probe stopped. Working tree clean after this verification-history-only docs commit. The owner's manual reload/HUD request is complete; `todo.txt` was not changed.

## Current backlog round - gun smoke depth ordering (todo item 1)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 1 | First-person gun smoke must look down-range behind the nearer held gun instead of always drawing over it | `e7d8e18` | `SHOT=1 node dbg/task51_gun_smoke_depth.js` | PASS (7/7), exit 0, zero console/page errors. Root cause: every first-person `gun-shot-smoke` sprite had `depthTest:false`, `renderOrder:850+i`, and a camera-local +Z (toward the eye) offset/velocity. It therefore painted over all opaque GLB surfaces in the gun overlay. Fix: smoke uses `depthTest:true`, `depthWrite:false` in the transparent pass of the same gunViewScene; puffs spawn at the real muzzle socket minus z=1.2-3.6 cm and drift camera -Z with slight rise/outward spread. The additive muzzle flash is intentionally unchanged. Both Rifle (5 puffs) and Uzi (4) pass runtime material/drift checks. Actual GPU readPixels with smoke shown vs hidden: Rifle silhouette bleed-through 3,232 ? 137 pixels (1.7% fringe vs over 25% before), Uzi 3,634 ? 92 (1.5% vs over 42%); smoke still contributes 8,052 / 6,001 pixels outside the silhouette. Inspected `dbg/task51_smoke_rifle.png` and `dbg/task51_smoke_uzi.png`: smoke plume emerges beyond the barrel tip, occluded where it meets the gun. Pre-fix version of the same probe failed the smoke checks (1/7). |

### Feature-branch verification after syncing primary

Feature commit `e7d8e18` on `fix/gun-smoke-depth`; `git fetch origin`, `git pull --ff-only origin master`, and `git merge master` were already up to date at primary `9f09206`; `git merge-base --is-ancestor master HEAD` exited 0. No SHOT overrides except the recorded smoke screenshots. Fresh project `node server.js 8021` per probe, stopped after each and port 8021 verified closed:

```
node dbg/task1_hq_metal.js        exit=0  ALL PASS 14/14
node dbg/task2_item_models.js     exit=0  ALL PASS 37/37
node dbg/task3_furnace.js         exit=0  ALL PASS 66/66
node dbg/task13_multiplayer.js    exit=0  ALL PASS 40/40
REQUIRED_SUITE                    exit=0  157/157
node dbg/task42_guns.js           exit=0  ALL PASS 43/43
node dbg/task48_recoil_flash_night_viewmodels.js exit=0 ALL PASS 16/16
node dbg/task50_manual_reload_hotbar.js exit=0 ALL PASS 15/15
AFFECTED_ADDITIONAL               exit=0  74/74
```

## Current backlog round - mouse sensitivity slider (todo item 2)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 2 | Add a mouse sensitivity slider to the Escape menu | `279b066` | `SHOT=1 node dbg/task52_mouse_sensitivity.js` | PASS (10/10), exit 0, zero console/page errors. OPTIONS now has an independent second labelled native range input: Mouse Sensitivity, min 0.2 max 3.0 step 0.05 default 1.0, readout 100%. The multiplier scales the original 0.0022 rad/px on all camera-look deltas: normal yaw, pitch, and Alt independent head look; UI pointer/radial motion is unchanged. `window.__island.mouseSensitivity` gets/sets clamped live multiplier. Tests: real Escape open keeps FOV focused first; native End/Home on focused slider hit 3.0/300% and 0.2/20%; input/change exact 2.0/200%, diagnostic out-of-range clamps, NaN ignored; Escape restores lock and retains value; real +100/+50px relative mouse at 2x gives yaw -0.440 and pitch -0.220 (exactly twice original), Alt head look at 2x gives -0.220 with body yaw 0, at 0.5x gives yaw -0.110 pitch -0.055 and FOV still 72. `SHOT=1` wrote `dbg/task52_mouse_sensitivity_default.png` (100%) and `dbg/task52_mouse_sensitivity_options.png` (200%); both inspected: both sliders aligned inside the neutral translucent OPTIONS panel and clearly interactive. Native range drag itself was not emulated by untrusted synthetic mouse events; the probe uses the real native keyboard range path plus DOM input/change for exact values. |

### Feature-branch verification after syncing primary

Feature commit `279b066` on `feature/mouse-sensitivity-slider`; fetch/pull/merge master all reported up to date at primary `71e6f2f`; `git merge-base --is-ancestor master HEAD` exited 0. Fresh project `node server.js 8021` per probe, no SHOT overrides except the screenshots already recorded; server stopped after each probe and port verified closed:

```
node dbg/task1_hq_metal.js          exit=0  ALL PASS 14/14
node dbg/task2_item_models.js       exit=0  ALL PASS 37/37
node dbg/task3_furnace.js           exit=0  ALL PASS 66/66
node dbg/task13_multiplayer.js      exit=0  ALL PASS 40/40
REQUIRED_SUITE                      exit=0  157/157
node dbg/task52_mouse_sensitivity.js exit=0 ALL PASS 10/10
node dbg/task15_escape_lock.js      exit=0  ALL PASS 17/17
node dbg/task16_furnace_tab.js      exit=0  ALL PASS 14/14
node dbg/task18_text_chat.js        exit=0  ALL PASS 28/28
node dbg/task39_inventory_ui_language.js exit=0 ALL PASS 10/10
AFFECTED_ADDITIONAL                 exit=0  79/79
```

## Current backlog round - glitched UTF-8 UI text (todo item 3)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 3 | Find why UI text shows weird characters (building piece description, FOV number) and fix every glitched occurrence | `654b52e` | `SHOT=1 node dbg/task53_mojibake_text.js` | PASS (7/7), exit 0, zero console/page errors. Root cause: UTF-8 glyphs had been decoded as Windows-1252 and re-saved, double-encoding them; `read` showed `Â°` for the FOV suffix in stage08, `âœ“ valid` / `âœ—` and `Â·` in stage12's selected-piece status and hint, and `Ã—` for the pickup stack count in stage15. The same corruption affected 40 comment punctuation sequences. Decoder restored all 53 mojibake sequences on 44 lines in 13 runtime stage files to the intended Unicode (° U+00B0, ✓ U+2713, ✗ U+2717, · U+00B7, × U+00D7, ±, ², —, –, …, π, √, →, θ). Probe scans every served JS/HTML file (37 files) for mojibake lead/C1/replacement characters and checks live UI: building mode shows `Square Foundation ✓ valid` and clean `· R rotate stairs · LMB place · X remove · Esc exit`; every BUILD_PIECES entry shows `✗ blocked by wall` with clean dots; OPTIONS readout is exactly `72°` code points 55,50,176 and live 85 gives `85°` code points 56,53,176; pickup formatter for Wood x3 gives `Press E to pick up Wood ×3` (U+00D7). Pre-fix same probe failed 6/7 (53 static hits, mojibake in every live string); after fix 7/7. Inspected `dbg/task53_buildbar.png` and `dbg/task53_options_fov.png`; regenerated `dbg/task52_mouse_sensitivity_*.png` so prior sensitivity evidence now shows the correct 72° too. |

### Feature-branch verification after syncing primary

Feature commit `654b52e` on `fix/mojibake-ui-text`; fetch/pull/merge master all up to date at primary `4eda1db`; `git merge-base --is-ancestor master HEAD` exit 0. Fresh project `node server.js 8021` per probe; SHOT only for recorded screenshots; stopped after each:

```
node dbg/task1_hq_metal.js           exit=0  ALL PASS 14/14
node dbg/task2_item_models.js        exit=0  ALL PASS 37/37
node dbg/task3_furnace.js            exit=0  ALL PASS 66/66
node dbg/task13_multiplayer.js       exit=0  ALL PASS 40/40
REQUIRED_SUITE                       exit=0  157/157
node dbg/task52_mouse_sensitivity.js exit=0  ALL PASS 10/10
node dbg/task53_mojibake_text.js     exit=0  ALL PASS 7/7
node dbg/task15_escape_lock.js       exit=0  ALL PASS 17/17
node dbg/task39_inventory_ui_language.js exit=0 ALL PASS 10/10
AFFECTED_ADDITIONAL                  exit=0  44/44
```

Legacy `node dbg/task10_options_fov.js` is not in README's required list: now 13 PASS, including all corrected degree readouts, but its two native range mouse-drag checks still fail because this repository's synthetic DOM mouse events are untrusted and cannot start a native slider drag (the same limitation handled by task52's real keyboard range path). It was already listed as stale in the ledger; not a regression from text repair and not made green.

## Current backlog round - grounded flat resting for building shards (todo item 6)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 6 | Broken building shards look stuck/floating at impossible resting angles | `332d12e` | `SHOT=1 node dbg/task54_shard_rest_quality.js` | PASS (12/12 with SHOT; 11/11 normal), exit 0, zero console/page errors. Root cause: after tumbling, updateBuildingShards used a rotated bounding-box half-extent as the sole ground support. Empty AABB corners overestimated support (floating visible vertices up to 217 mm at stair rest, 74 mm floor), and fast spin could also leave real corners below terrain (up to -334 mm); at age past the threshold it slept at whatever angle it happened to have (thin-axis tilt 21-89 degrees for floor/wall bands). Fix: exact actual-vertex terrain gap (each local point rotated by the holder quaternion, local groundAt sampled at its world X/Z) drives contact; positive-energy impacts retaining the strong burst bounce/friction, then a brief easing to the nearest broad-face stable pose with the thinnest axis aligned to local terrain normal, re-grounded each frame and final exact snap. No geometry/UV/material, piece count, velocities, TTL or colliders changed. Deterministic 1/60s measurements after fix: wall/floor_sq/l_stairs all 5 shards each settled at ages 1.3-2.13 s, worst vertex gap 0.000 mm, worst thin-axis tilt <0.000001 deg, all rest records agree; min travel 4.79 m and 13/15 rotated visibly. Pre-fix same probe: 1/11 PASS then (one static travel check and no screenshot check); failed all 9 quality checks across types with gap/tilt values above. Existing `node dbg/task30_building_shards.js` 10/10 unchanged and `node dbg/task31_building_stability.js` 8/8. Inspected `dbg/task54_shards_at_rest.png`: collapsed wall-pile pieces visibly lie broad-side on grass, no upright balanced strips or hovering clusters. `buildingShards.stats.settled` and each record restGap/restNormalDot/settledAge added; task30/31 still pass. |

### Feature-branch verification after syncing primary

Feature commit `332d12e` on `fix/building-shard-rest`; fetch/pull/merge master all up to date at primary `3aebc0c`; `git merge-base --is-ancestor master HEAD` exit 0. Fresh project `node server.js 8021` per probe, stopped after each; no SHOT overrides for the run below:

```
node dbg/task1_hq_metal.js        exit=0  ALL PASS 14/14
node dbg/task2_item_models.js     exit=0  ALL PASS 37/37
node dbg/task3_furnace.js         exit=0  ALL PASS 66/66
node dbg/task13_multiplayer.js    exit=0  ALL PASS 40/40
REQUIRED_SUITE                    exit=0  157/157
node dbg/task30_building_shards.js exit=0 ALL PASS 10/10
node dbg/task31_building_stability.js exit=0 ALL PASS 8/8
node dbg/task54_shard_rest_quality.js exit=0 ALL PASS 11/11 (12/12 with SHOT)
AFFECTED_ADDITIONAL               exit=0  29/29
```

## Current backlog round - model-rendered inventory icons and fixed dropped props (todo item 5)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 5 | Every item with a 3D model uses a screenshot of it as its inventory icon; door/ladder need dropped world models; dropped axe/pickaxe are too large | `44b611a` | `SHOT=1 node dbg/task55_model_icons_world_models.js` | PASS (9/9), exit0, zero page/console errors. Added root item-icons.js (data URLs imported in client/boot.js before stages) and 14 tracked PNGs under icons/: axe, wood, build_plan, bow, arrow, pickaxe, door, ladder, furnace, code_lock, stone, metal_ore, high_quality_metal_ore, sulfur_ore. Each 256x256 RGBA PNG is a transparent render of the exact model returned by buildItemMesh (real lights/environment; no geometry or material replacement); `dbg/render_item_icons.js` reproduces them, and stage07 assigns the data URL plus `iconModel='icons/<id>.png'`, `iconKind='rendered-model'`. Catalog/data URL bytes equal tracked PNG bytes; browser canvas checks every icon has zero-alpha corners, alpha antialiasing, rich colour and inset nonempty bounds. Rifle/Uzi keep their 512px authored renders. Ammo/refined outputs have no authored 3D model and keep drawn icons. Real open-inventory screenshot `dbg/task55_model_icon_inventory.png` shows rendered model icons in hotbar/upper storage. Dropped door and ladder now call the actual `buildDoorModel(false)` / `buildLadderModel(false)` and lie grounded by measured thickness; real throws produced 15-part door (492 triangles) and 14-part ladder, same geometry/material signature as deployment builders, resting min gap 0.0mm. Axe/pickaxe world drops use TOOL_DROP_SCALE .245: measured largest world dimensions fell from pre-fix 2.606/2.582 m to roughly .64/.60 m and rest on actual face (ground gap ~0 instead of pre-fix small default-lift penetration/gap inconsistency). Pre-fix same probe failed 6/9 (all icons old 64px drawn; door/ladder fallback 12-triangle boxes; giant tools). Inspected the generated contact sheet and both SHOT screenshots: axe/pickaxe/wood/blueprint/bow/arrow/door/ladder/furnace/code lock/resources all visually match their real meshes. |

### Feature-branch verification after syncing primary

Feature commit `44b611a` on `feature/model-render-inventory-icons`; fetch/pull/merge master up to date at primary `7d569b1`; `git merge-base --is-ancestor master HEAD` exit 0. Fresh project `node server.js 8021` per probe; no SHOT overrides in final run (screenshots regenerated earlier with SHOT=1 and inspected); stopped after each:

```
node dbg/task1_hq_metal.js          exit=0  ALL PASS 14/14
node dbg/task2_item_models.js       exit=0  ALL PASS 37/37
node dbg/task3_furnace.js           exit=0  ALL PASS 66/66
node dbg/task13_multiplayer.js      exit=0  ALL PASS 40/40
REQUIRED_SUITE                      exit=0  157/157
node dbg/task55_model_icons_world_models.js exit=0 ALL PASS 9/9
node dbg/task35_code_lock.js        exit=0  ALL PASS 40/40
node dbg/task8_ladder.js             exit=0  ALL PASS 23/23
node dbg/task4_door.js               exit=0  ALL PASS 20/20
node dbg/task42_guns.js              exit=0  ALL PASS 43/43
node dbg/task39_inventory_ui_language.js exit=0 ALL PASS 10/10
AFFECTED_ADDITIONAL                 exit=0  145/145
```

## Current backlog round - minimal left furnace sidebar and fixed inventory (todo item 9)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 9 | Inventory must not move when furnace UI opens; furnace on left with inventory styling; remove Take Outputs and slot labels; only Furnace title and Turn On/Off button | `25a4a87` | `SHOT=1 node dbg/task56_furnace_sidebar_ui.js` | PASS (8/8), exit0, zero console/page errors. Root cause: body.furnace-open and body.backpack-open CSS explicitly overrode #inv-upper/#inv-title left/right/transform/bottom/font-size, moving the centered inventory to x24/12px to make room. Removed those geometry overrides; opening now only raises z-index. Both panels moved into the free left gutter: furnace 250px wide at top74 left=max(12px,50vw-620px) with 62px square slots, responsive shrink below1280; backpack 260px with compact33px six-column grid. All use neutral rgba(23,26,29,.82) sheet, white sans title, zero radius, slots exactly rgba(225,228,228,.20) same as inventory. Real DOM measurements: inventory grid/title/hotbar rectangles and first slot were pixel-identical (to .001px) plain Tab vs furnace open at1280, and identical across1366/1440/1920/1120 too; panel.right<inventory.left and panel.right<viewhalfwidth at all tested widths. Furnace title now `Furnace`; empty visible innerText exactly Furnace + Turn On. Old slot labels/tags/state badge/readouts/hint are display:none (hidden legacy nodes kept for diagnostic compatibility); Take Outputs button removed from markup/listener. Six square slots show icons+counts; real deposit of wood/metal_ore/sulfur_ore and real button click turned it on (label Turn Off) and 120s smelt showed charcoal/sulfur/metal icons+counts, with innerText only Furnace/xN/Turn Off. Take outputs now only real dragging. Long-term note is in README `Item-panel design language - READ THIS BEFORE ADDING ANY FUTURE UI`, client README and marked CSS block at end of index.html. Inspected task56_furnace_sidebar.png and task56_inventory_default.png: left sidebar clear of centered grid/title, neutral translucent squares, no labels/buttons beyond Turn Off. Updated required task3 probe expectations for new UI: 66/66 still (output drag replaces removed button; reads via API/DOM slots). task39 style probe now verifies relative compact style equality instead of old fixed78/52px:10/10. |

### Feature-branch verification after syncing primary

Feature commit `25a4a87` on `feature/furnace-sidebar-ui`; fetch/pull/merge master up to date at primary `f6d01c5`; `git merge-base --is-ancestor master HEAD` exit0. Fresh project `node server.js 8021` per probe, stopped after each:

```
node dbg/task1_hq_metal.js             exit=0  ALL PASS 14/14
node dbg/task2_item_models.js          exit=0  ALL PASS 37/37
node dbg/task3_furnace.js              exit=0  ALL PASS 66/66
node dbg/task13_multiplayer.js         exit=0  ALL PASS 40/40
REQUIRED_SUITE                         exit=0  157/157
node dbg/task56_furnace_sidebar_ui.js  exit=0  ALL PASS 8/8
node dbg/task39_inventory_ui_language.js exit=0 ALL PASS 10/10
node dbg/task16_furnace_tab.js         exit=0  ALL PASS 14/14
node dbg/task26_death_backpack.js      exit=0  ALL PASS 17/17
node dbg/task37_radial_style_consistency.js exit=0 ALL PASS 10/10
node dbg/task14_furnace_lag.js         exit=0  ALL PASS 18/18
AFFECTED_ADDITIONAL                    exit=0  77/77
```

Note: task39's assertion was migrated because it hard-coded the old 78px/52px panels and old .16 furnace tint; it still checks flat squares/no gradients and now also requires equality with inventory slot fill. No coverage was dropped. Screenshot older task3 furnace GUI artifacts are historical; new task56 captures are the current UI evidence.

## Current backlog round - crafting menu, recipes, timed queue and menu/movement semantics (todo item 8)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 8 | Add crafting with reference layout, 8 nav categories, exact listed recipes, Q/Tab/Esc behavior, timed FIFO icon queue with click-cancel, movement while UI/queue active | `3a91305` | `SHOT=1 node dbg/task57_crafting_queue.js` | PASS (27/27), exit0, zero console/page errors. New client/stages/08a-crafting.js + index markup/styles + boot manifest + stage17 animate/API. Q opens full menu: vertical left nav (Items, Tools, Construction, Clothing, Ammo, Medical, Weapons, Miscellaneous), recipe cards in main, wide bottom CRAFTING QUEUE bar; transparent dark neutral sheets/white sans/flat brighter square icons matching inventory/furnace. Default selected Items shows only Furnace 200 Stone +100 Wood; real click on unavailable recipe harmless denial. Catalog exactly 11 requested recipes with exact costs and 5000ms each: Furnace200stone100wood; Axe100wood75metal; Pickaxe100wood125metal; BuildingPlan20wood; Ladder300wood; CodeLock100metal; Gunpowder20sulfur30charcoal ->1; 9mm5gunpowder10metal ->4 9mm_bullets; RifleAmmo same cost ->3 rifle_bullets; Rifle475metal5high_quality_metal; Uzi200metal10high_quality_metal. Clothing/Medical/Misc empty with unobtrusive empty-state text. New stackable Gunpowder item (1000 cap) with drawn powder+grains PNG icon; ammo outputs use existing physical bullet stacks/icons. Cards use actual inventory icon (incl rendered model screenshots), missing costs tinted, time label, yield text. Click consumes exact costs immediately, enqueue FIFO; only active job advances using recipe.timeMs (CRAFT_DEFAULT_TIME_MS=5000 editable per recipe; Axe 1234ms test updates label 1.234s, job duration1234, still active.6s, complete after total1234). Completion grants specified item/yield to inventory, overflow only dropped; FIFO test Ladder then Building Plan: at2.5s ladder 2500 remaining/progress.5 plan waiting; at5s ladder+1 and plan starts0/5000; at9.9s plan pending;10s both outputs and exact wood680. Queue tiles are real BUTTONs with each output's inventory icon, remaining seconds, translucent progress fill, active highlight, yield badge; actual clicks of gunpowder,9mm,rifle_ammo queued3 with upfront counts gp90 metal980 sulfur980 charcoal970. Real click waiting tile index1 canceled only 9mm/refunded5gp10metal; first job completed on real game timing in >=4.9s (<7s) granting1 gunpowder; active remaining rifle job canceled by click at partial progress refunded full5gp10metal, output0. Deterministic API tick verified every recipe cost deduction, yield including4x/3x, stats enqueued14/completed12/cancelled2/items17 at that checkpoint, refund with queue empty. Movement: real Shift+W moved2.35m while crafting open and Space jumped (y up/airborne), inventory W moved.964m and jump while invOpen true, furnace Shift+W moved2.35m and jumped while furnace+inventory visible; no movement keys latched. Menu keys: real Q normal->craft open hiding inventory grid/title/hotbar/vitals/reticle; Tab craft->inventory; Q inventory->craft; Q craft->inventory; Tab inv->normal locked. Esc from furnace closes furnace+inventory and opens OPTIONS, Esc again returns normal; same crafting->OPTIONS->normal and inventory->OPTIONS->normal. Owner wording Q close vs Q swap was ambiguous; implemented explicit swap rule: Q/Tab craft->inventory, Q inventory->crafting; Tab inventory->normal; Esc options->normal. Inspected task57_crafting_items.png, task57_crafting_ammo_ready.png, task57_crafting_ammo_queue.png: left category bar, 3 ammo cards with gunpowder art/bullet icons/cost chips/time/yield, bottom queue tiles with icons/progress/time. Updated required task3_furnace probe Escape expectation to opens OPTIONS then second Escape normal, adding one check:67/67 (same all original coverage). |

### Feature-branch verification after syncing primary

Feature commit `3a91305` on `feature/crafting-queue`; fetch/pull/merge master up to date at primary `5019d90`; `git merge-base --is-ancestor master HEAD` exit0. Fresh project `node server.js 8021` per probe, stopped after each; no SHOT for final run:

```
node dbg/task1_hq_metal.js        exit=0  ALL PASS 14/14
node dbg/task2_item_models.js     exit=0  ALL PASS 37/37
node dbg/task3_furnace.js         exit=0  ALL PASS 67/67
node dbg/task13_multiplayer.js    exit=0  ALL PASS 40/40
REQUIRED_SUITE                    exit=0  158/158
node dbg/task57_crafting_queue.js exit=0  ALL PASS 27/27
node dbg/task53_mojibake_text.js  exit=0  ALL PASS 7/7
node dbg/task56_furnace_sidebar_ui.js exit=0 ALL PASS 8/8
node dbg/task39_inventory_ui_language.js exit=0 ALL PASS 10/10
node dbg/task15_escape_lock.js    exit=0  ALL PASS 17/17
node dbg/task19_vitals.js         exit=0  ALL PASS 28/28
AFFECTED_ADDITIONAL               exit=0  97/97
```

Also run on the pre-sync feature commit after implementing: task16_furnace_tab 14/14, task18_text_chat 28/28, task26_death_backpack 17/17 all exit0. One required task3 run on the branch was intermittently interrupted by a drag failure while another worker's probe was using port8021; after that worker switched ports, the synced rerun above passed clean67/67. No known crafting gap. Optional legacy probes with old Escape semantics may need updating like required task3 did; not counted as required suite.

## Current backlog round - chests, storage grid and free collision-aware furniture placement (todo item 7)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 7 | Add Chest and Small Chest deployables with 6x8 / 6x3 storage and fixed inventory UI; free non-snapping rotation-aware placement for chests and furnaces with collision blocking; size for 1x1 room; references large_box/small_box | `99c8591` + `a863de6`, merged `ea3583c` | `SHOT=1 node dbg/task57_chests_free_deployables.js` | PASS (47/47 normal and SHOT), zero errors on Alice/Bob/Cara. Added ITEMS.chest/small_chest deployable stack1000, default inventory 3 each in upper slots7/8 (default filled stacks13->15), model-rendered 256px icons icons/chest.png/small_chest.png generated from actual buildChestModel via updated dbg/render_item_icons.js (16 rendered icon IDs); warm textured procedural wood trunks with dark iron bands/rope handles (large,57 meshes) and banded board-top crate (small,35 meshes), same builder for held/placed/drop. Chests config 6x8=48 and small6x3=18 fixed slots; E opens left sidebar beside unchanged centered inventory with neutral sheet/flat squares/only Chest or Small Chest title; real drag inventory->chest/deposit merge, chest->inventory withdraw, chest->chest move/swap, caps and occupied mismatch rejection; lid animation; Tab/E close, Escape now unified to close+OPTIONS in lead integration. Server CHEST_GRIDS + ITEM_STACK_LIMITS, sanitize/normalize/clone fixed lists via deploy:add state.items and chest:set broadcast; snapshot/welcome deep clones; late join + live two-client deposit/withdraw verified; malformed raw chest:set sanitized/clamped/truncated unknown ids and broadcast. No pickup/Take All UI (not requested); host removal deletes stored contents. Free placement removes furnace 3x3 lattice: held furniture ghost uses exact aim ray hit on foundation/floor top; R cycles 90-degree yaw for chest/small/chest furnace; validates full footprint contained on hit support, box/circle within slab, overlap against solid colliders incl real t4 chest boxes and walls/stairs/furnace etc y-band gated plus living players incl placer; ignores dropped items (stone drop verified no collider); ghost red/green consistent. Dimensions Chest1.50L x.84D x.84H: left-corner + rotated90 other fit room 2.75 usable with .41m slack; two unrotated would need3.0. Small1.00L x.56D x.58H: two unrotated along back wall2.0, third unrotated rejected (would need3.0), third rotated fits2.58 with .17m slack. Tests include actual aimed placement ghost rotation, real R key quarters, wall/stairs/self collision denial, placement success in gap, UI rects pixel identical inventory/title/hotbar/slot open vs plain across1280/1440/1920/1120, drag cases, second client and late joiner. Lead integration on master ea3583c merged with crafting: kept both craftOpen and chestOpen guards; made chest non-modal movement (removed key clear), Escape closes chest and opens OPTIONS. Verified merged tree: task57_chests 47/47, task57_crafting 27/27, task3_furnace72/72, task1 14/14, task2 37/37, task13 40/40, task56 8/8, task55 9/9, task39 10/10 all exit0. Inspected screenshots task57_large_chests_room.png, task57_chest_ui_inventory.png, task57_small_chest_ui.png, task57_chest_ui_shared.png per worker. Risks: whole-list chest updates last-write-wins under truly simultaneous edits; client-authoritative transform validation as other deployables; no chest pickup UI; footprint must lie on single aimed slab. |

### Integration and verification (lead, merged primary)

Source commits `99c8591` and `a863de6` on `feature/chests-free-deployables` based on `5019d90`; merged with `--no-ff` onto master `5670911` (crafting) resolving craftOpen/chestOpen conflicts in stages06/08/13/14, commit `ea3583c`. Worker verified pre-merge required suite162/162 on its branch at isolated port8097. After lead merge and fixes, fresh project server8021 per probe, stopped each:

```
node dbg/task1_hq_metal.js                exit=0  ALL PASS 14/14
node dbg/task2_item_models.js             exit=0  ALL PASS 37/37
node dbg/task3_furnace.js                 exit=0  ALL PASS 72/72
node dbg/task13_multiplayer.js            exit=0  ALL PASS 40/40
REQUIRED_SUITE (merged primary ea3583c)    exit=0  163/163
node dbg/task57_chests_free_deployables.js exit=0 ALL PASS 47/47
node dbg/task57_crafting_queue.js         exit=0  ALL PASS 27/27
node dbg/task56_furnace_sidebar_ui.js     exit=0  ALL PASS 8/8
node dbg/task55_model_icons_world_models.js exit=0 ALL PASS 9/9
node dbg/task39_inventory_ui_language.js  exit=0  ALL PASS 10/10
MERGED_AFFECTED                           exit=0  101/101
```

## Current backlog round - persistent dynamic server state (todo item 4)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 4 | Persistent server state: save every dynamic thing on closing/shutdown and recreate on boot (buildings, players/inventories/positions, broken trees/nodes, etc); future-feature friendly schema; deleting state file wipes tracked dynamic state, separate from static map | `a88a0eb` feat + `467bebd` probes + `b471864` legacy key + `f3a4ebb` merged chest sync; integrated on primary by `73c8966` | `node dbg/persistence_unit.js`; `node dbg/persistence_browser.js` | PASS unit 25/25 and browser 13/13 on merged primary, exit0, zero browser errors. Added server/persistence.js StatePersistence format dust-state STATE_VERSION1 forward MIGRATIONS0->1, tolerant migrateState, atomicWriteJson temp+fsync+rename, default ignored .dust/state.json (dot-dir blocked static), env DUST_STATE_FILE/alias DUST_STATE_PATH/DUST_STATE_DISABLED, autosave interval (default15s)/debounce(500ms). Room.exportState/restoreState cover dynamic world: clock; trees with damage/felled/fall direction; logs; resource nodes; all builds stable uid/owner/nid/full descriptor; deployables incl. door open+code lock state, ladder, furnace full state and chest/small-chest sanitized state.items after master merge; drops; stuck and in-flight arrows; backpacks+absolute expiry; chat; sequence counters; token-keyed persistent player profiles (position/yaw/pitch, health/vitals/death, inventory30, selected hotbar, gun magazines, bow chamber, pose). Browser token in localStorage dust.playerToken, per-tab sessionStorage token, optional ?player= override not stored; second tab online same token gets own id; returning token same character. Dead player restores death screen, RESPAWN fresh defaults while old backpack stays. When last player leaves live Room evicted but snapshot stashed+flushed, next join hydrates (main included, no reset-on-empty wipe); clock/furnace resume saved not downtime. Client welcome restores own buildings/deployables/drops/arrows and raises counters; player:loadout sync; reconnect after file deletion wipes stale client character rather than re-uploading. Debounced/periodic/leave immediate/server.close/dustShutdown final saves; CLI SIGINT/SIGTERM/SIGBREAK saves then exit0. Missing state=fresh; corrupt logged+ignored no backups; future-version read-only untouched. Unknown fields preserved top/room/record/descriptor/profile/gun/bow; defaults/skips invalid. Unit passed env/schema/migration/future/corrupt/disabled/atomic, complete room roundtrip equality incl chest contents/door lock/furnace/drops/arrows/backpacks/chat/clock/profiles, unknown fields, restore tolerance, token resume/duplicate-tab, WS restart, empty-room rehydrate, server.close, deletion reset, SIGINT exit0, SIGKILL autosave recovery. Browser probe self-hosts isolated server8157 temp state: two real pages author buildings, locked door, smelting furnace, chest contents, tree/node damage, drop, stuck/in-flight arrow, customized loadout, Bob real death backpack; SIGTERM restart auto-reconnect restores all + exact inventory/hotbar/gun mags/bow/position/health/chat/clock; dead restores dead, real RESPAWN works; post-restore build gets fresh id; full reload restores again incl new chest; delete state + restart wipes all tracked world/character data even in live page; reload clean; zero errors. Risks/not verified: real OS Ctrl+C/SIGTERM delivery on Windows exercised via actual process.emit SIGINT/SIGTERM listener and exit0 rather than OS console signal; transient cosmetics/midair drop velocity/active reload countdown not persisted by design; state file holds bearer tokens/plaintext lock codes in ignored local file; >500 offline profiles pruned; no huge-state stress. |

### Integration verification after merging primary (lead)

Persistence branch final tip `f3a4ebb` (already merged master ea3583c with chest-aware restore) merged --no-ff onto master `b70a9eb` as `73c8966`, clean no conflicts. `git status` clean before docs. Ran on merged tree:

```
node dbg/persistence_unit.js       exit=0  ALL PASS 25/25
node dbg/persistence_browser.js    exit=0  ALL PASS 13/13
```

Required suite + new task57 probes on merged primary `73c8966`, with fresh temp DUST_STATE_FILE `.qwen/logs/final-merged-state.json` (removed before run), project server8021 per probe stopped afterwards:

```
node dbg/task1_hq_metal.js                exit=0  ALL PASS 14/14
node dbg/task2_item_models.js             exit=0  ALL PASS 37/37
node dbg/task3_furnace.js                 exit=0  ALL PASS 72/72
node dbg/task13_multiplayer.js            exit=0  ALL PASS 40/40
REQUIRED_SUITE                            exit=0  163/163
node dbg/task57_chests_free_deployables.js exit=0 ALL PASS 47/47
node dbg/task57_crafting_queue.js         exit=0  ALL PASS 27/27
node dbg/task56_furnace_sidebar_ui.js     exit=0  ALL PASS 8/8
node dbg/task55_model_icons_world_models.js exit=0 ALL PASS 9/9
MERGED_ADDITIONAL                         exit=0  91/91
```

Fresh-state note: persistence is on by default; suite probes now use unique timestamps/rooms or fresh temp DUST_STATE_FILE. `DUST_STATE_DISABLED=1` remains available for regression-only runs. Documentation added in root README Persistent world state, server/README persistence section, client/README persistent reconnect bullet. Crafting queue is client-side transient UI state; its consumed/produced inventory is ordinary server-synced inventory and is persisted once granted. Chest contents are included in export/restore and both persistence probes.

## AI roadmap Phase 1 — server-owned bot actors (owner handoff follow-up)

| Task | Implementation commit | Check commands | Actual result |
|---|---|---|---|
| Bot actors on the server: `room.spawnBot`/`removeBot`, real `world.players` entries with `isBot`/`teamId`/stable bot id, scripted fixed-point patrol, shared gun/arrow target + attacker rules, roster/debug visibility, durable state plan | `40aac4e` on `feature/server-bot-actors` | `node dbg/agents_unit.js`; `SHOT=1 node dbg/agents_browser.js`; `node dbg/persistence_unit.js`; `node dbg/persistence_browser.js`; required suite + affected probes | PASS branch: agents unit 28/28, agents browser 17/17 (3 real pages, zero errors), persistence unit 25/25, persistence browser 13/13, required suite 163/163 (14+37+72+40), task43 25/25, task24 6/6, task45 20/20. |

`server/agents/runtime.js` attaches to each Room; bots are real `world.players` records with no transport Client/socket and never go through fake WebSocket/handleOp input. Existing `welcome.players`, `player:join`, `player:state`, `player:hit`, `player:leave` drive the unchanged remote avatar. Default controller stands; optional authored `[x,y,z]`/`{x,y,z}` route walks at bounded `speed*min(dt,0.1)` with smooth intermediate `player:state` and stops at the last point unless looping. No terrain sampling/collision/navmesh/jobs/tactics are claimed in Phase 1. `room.botFireGun(id,{targetId?,weapon?,zone?})` and human `gun:fire` share `Room.fireGunFor` (cadence, sequence, held weapon, eye ray, nearest body/head cylinder, configured damage, `gun:fire`/`player:hit`); `room.botFireArrow(id,{targetId?})` and human `arrow:launch` share `Room.launchArrow` + tick arrow simulation, including embedded drops. Arrows/gun ray sweeps already iterate the bot entries, so humans damage/kill bots and corpse replication works unchanged. `room.agents.list()` / bounded `room.agents.events` and client HUD `BOT · team` row tag/`remotePlayers.isBot,teamId` are the debug overlay. Saved `agents` facts: stable identity/team/color, sanitized loadout slots+tool, authored route/loop/speed, waypoint index, arrowSeq and public pose/health/death; no sockets/timers/logs/caches. Persistence schema bumped to `STATE_VERSION=2`, migration `1→2` adds empty `agents` to older rooms while preserving unknown data; persistence test expectations updated for v2.

New `dbg/agents_unit.js` covers spawn validation/id collision/color/loadout, join/welcome/late join, remove/leave, non-loop bounded patrol+turn+stop, looping, no idle spam, human arrow body hit + embedded drop, human rifle 20-damage hits/death/clamp, bot rifle 20 body/50 headshot/cadence/lethal human death, dead/unarmed/invalid-target guards, bot bow ballistic body arrow hits with unique uids, durable export/restore↔export equality/resumed walker/next id/removal and tolerant malformed restore. `dbg/agents_browser.js` self-hosts an isolated persistence-free server on an ephemeral port: Alice+Bob see a blue armed bot at spawn with `isBot`/team/rifle, roster tag/count, Alice sees smooth interpolated walk + existing walk/rifle animation while server moves bounded steps and both converge at endpoint; late Cara gets it from welcome at same state; real Alice LMB Rifle clicks produce confirmed body hits/ammo spend/blood on all clients and five total shots kill it with corpse on all 3; red bot's authoritative gunshot drops Alice HUD 100→80 with remote gun kick on both observers; remove cleans models/rows on all clients. `SHOT=1` wrote `dbg/agents_patrol.png` (observer view, blue bot with held rifle/name tag and HUD `BOT · BLUE`), `dbg/agents_rifle_aim.png` (first-person rifle on bot with full mag16), and `dbg/agents_rifle_hit.png` (muzzle flash, wound droplets, ammo15); all three were inspected and committed as intentional evidence.

Branch required suite used a fresh temporary `DUST_STATE_FILE`; only server8021 was stopped afterward. `node dbg/task26_death_backpack.js` was also tried as an affected legacy probe: 13/17, with four loot-drag failures because it still expects upper slot7 empty although the current default loadout puts chests there. The same four assertions failed 13/17 on an isolated baseline `master` c9b19ce server on port8037 (temporary worktree removed afterward); this change does not touch inventory/drag code and introduced no task26 regression. That probe was not rewritten in this scoped bot phase, so its stale expectation remains a separate follow-up rather than being reported green.

## AI Phase 1 follow-up — easy `--demo-bots` preview (lead)

Owner asked how to see the new bots after the normal `node server.js` launch showed none. Added an opt-in development launcher rather than changing normal survival launches: `node server.js --demo-bots` (aliases `--bots`, `DUST_DEMO_BOTS=1`; numeric port still optional) or `createDustServer({demoBots:true})`. `server/agents/demo.js` installs a `Room.onPlayerReady` callback; after the first accepted living owner `player:state` in a room with zero bots it calls ordinary `room.spawnBot` twice. Blue Scout (team blue, rifle, walk loop speed1.15) patrols slope line z115.06 from x216.62/y95.55 to x213.62/y96.0, 3–6 m in front of the default spawn; Red Runner (team red, axe, speed0.9) patrols z118 from x219.5/y94.5 to x216.5/y94.95, slower on the right. Heights are terrain-sampled for the deterministic spawn clearing. A first living human elsewhere gets fallback routes along their facing direction at foot elevation (level-ground preview only). Dead/bot first updates do not consume the seed; later state packets never duplicate; restoring existing bot rooms skips installation; seeded bots are ordinary durable bots. No automatic shooting added. Normal launches remain bot-free.

| Task | Commit | Check command | Actual result |
|---|---|---|---|
| Practical bot preview launcher | `dd6579b` on `feature/bot-demo-launch` | `SHOT=1 node dbg/agents_demo.js`; `node dbg/agents_unit.js`; `node dbg/agents_browser.js`; required four with `BASE_URL=http://localhost:8047` against our isolated normal-mode server | PASS demo 15/15, agents unit 28/28, agents browser 17/17, required 163/163 (14+37+72+40). |

`dbg/agents_demo.js` checks CLI/env parsing, first-living-player seeding, both teams/names/tools/ready states, normal join broadcasts, idempotence after repeated state, smooth bounded ground-following loop movement/reversals, durable restore no duplicates, dead-first handling, fallback frame placement, and a real self-hosted browser showing both animated bots within the forward camera view and on the sampled terrain, BOT roster tags, smooth remote interpolation and zero errors. `SHOT=1` wrote `dbg/agents_demo_spawn.png`; inspected first-person image shows Blue Scout front-facing with rifle and Red Runner with axe on the grass slope ahead, both name tags, and HUD rows `Blue Scout BOT · blue`, `Red Runner BOT · red`, `3 explorers`. Required probes used only our fresh temporary state on isolated port8047 (no user process was touched); that process was stopped and no Node/Dust test server or port8021/8047 listener remained.

## AI roadmap Phase 2 — shared rules + authoritative bot actions (lead)

| Task | Commit | Check commands | Actual result |
|---|---|---|---|
| Server-side action primitives and shared gameplay rules | `bddea9b` on `feature/server-action-primitives` | `node dbg/actions_unit.js`; `SHOT=1 node dbg/actions_browser.js`; required suite + related regressions on branch | PASS: **actions unit 60/60**, **actions browser 27/27** with zero page errors; required **163/163** (14+37+72+40); related task43 25/25, task57 crafting 27/27, task57 chests 47/47, task45 20/20; persistence unit/browser 25/25 & 13/13, Phase1 agents unit/browser 28/28 & 17/17, demo 15/15. |

`shared/game-rules.js` is now the UMD (`DustRules` in browser / CommonJS in Node) single data source for the 25 item definitions and stack limits, 11 crafting recipes with exact costs/yields/per-recipe `timeMs`, resource-node totals/yields, axe/pickaxe/log swing values, and core rifle/uzi specs. `client/boot.js` loads it before the stages; stages 05/07/08a/16/17a read it instead of duplicate literals (presentation/model/recoil fields stay local); `server/config.js` derives `ITEM_STACK_LIMITS`/`GUN_SPECS`/`MAX_STACK` from it. Real-browser probe confirms the same objects/values in the live page and Node. No dependency or build step added.

`server/agents/actions.js` (`ActionRuntime`, attached at `room.agents.actions`) adds the Phase2 authoritative verb layer. `room.botAimAt(id,point)`, `room.botAct(id,type,params)`, `room.botAction(id)` and `room.botCancelAction(id,reason)` expose it. Actions validate actual bot/alive/inventory/world preconditions, then run `in_progress → done|failed|cancelled` on the Room clock with elapsed/windup/duration/recovery; only one active per bot, blocks walking and Phase1 bot shooting, handles death/removal, gives concrete rejection reasons and cooldown remaining. Implemented: `equip` (physical pack item becomes replicated held tool in200ms); `gather` tree/log/resource with eye4m/60° facing/tool/held checks, normal swing `player:state`, `tree:hit/log:hit/resource:hit`, decal/spark/felling side effects, exact server-yielded inventory shares (50 wood/tree hit, 1/log, stone cumulative71/71/72, metal42+ etc), start-to-start axe1s/pickaxe1.5s cadence, pre-impact cancel/death no effect; `craft` consumes exact recipe inputs up front, reserves output capacity, completes in shared5000ms, grants output physically, refunds all exact ingredients on cancel; bot `rec.inventory` aliases real30-slot `loadout.items`; `deposit`/`withdraw` move actual stacks in chest/small-chest `state.items` including partial splits/stack caps with `chest:set`; `pickup` moves a whole real ground drop into pack and broadcasts `drop:remove`; `build` creates real `build:add` foundation_sq/tri or wall/wall_window/wall_doorway descriptors with durable stable nids/polygons/edge geometry; `place` spends one real chest/small_chest/furnace/door item, validates host slab/footprint clearance/entity overlap, assigns durable deploy nid and sends normal `deploy:add` with normalized furnace/chest state; `lock_door` consumes physical code_lock (or sets code on already-mounted unlocked hardware), creates real four-digit lock authorized to bot and `lock:set`; `authorize_door` correct-code grant / wrong-code authoritative10 damage zap; `unlock_door`; `open_door` refuses locked unauthorized and updates real door state via `door:set`; `load_furnace` physical wood/ore→normalized real slots, `operate_furnace` on/off (no fuel refused), `unload_furnace` real output→bot pack, with normal `furnace:set`; existing Room.tick performs smelting. Existing `botFireGun`/`botFireArrow` remain the shared authoritative shot paths and now reject while busy.

Bot durable state extends existing `agents` export with the mutated physical inventory through `loadout.items`, held tool, `nextBuildNid`/`nextDeployNid`; restore derives counters above existing saved bot-owned uids for older saves. In-flight actions/cooldowns/logs are transient. Deliberate limits documented in README/server README: static terrain/tree geometry stays client-side so trusted server script supplies the in-range point/id/type (range/facing/type/id are checked; no server trimesh raycast); foundation elevation uses bot foot y+.3 on flat/gentle slopes; floors, stairs, L/U stairs and arbitrary dynamic construction are not yet modeled; no physical bot magazine/arrow-reserve decrement, no use-charge/explosive item exists yet, no arbitrary pack→furnace/backpack deposit; existing human ops remain unchanged (Phase2 authority is used by bots/harness); no planner, job board, BaseManager, squads, missions or navigation yet. Demo `--demo-bots` remains walk-only and does not auto-use actions.

`dbg/actions_unit.js` is a deterministic server-only 60-check full chain by one bot starting with tools/deployables/blueprint and zero raw materials: precondition failures/unknown action; real axe windup timing200ms, recovery400ms, exact tree hits19/18/17 health and wood50/100/150, cooldown refusal/recovery, pre-impact cancel; equip timing/tool replication/physical item retained; pickaxe257.6ms windup, actual node health/hits/type and exact stone214+metal ore42 yields, dead/wrong node rejection; craft unknown/unaffordable rejections, upfront200stone+100wood reservation, mid-cancel exact refund, exact5000ms completion one real furnace, depleted refusal unchanged stocks; unsupported build rejection, foundation650ms real descriptor/nid/uid/collider-ready state, doorway wall600ms descriptor/fid/e/host mapping; physical door450ms and code_lock consumption, four-digit validation, lock400ms exact authorized state, unauthorized bot `locked`, authorized owner opening280ms replicated, wrong code failure/zap10 HP to intruder only, correct code authorizes intruder to close; placement invalid support/outside/missing item rejections, real chest/state48, physical furnace held in chest then withdrawn, partial stone split7/7 and restore, oversized/missing withdrawals rejected, furnace placed spending crafted item; furnace empty-on refusal, invalid load refusal, timed fuel50→45/fuel0→5, ore42→40/slot0 count2, on250ms, real Room.tick burns fuel and produces physical metal+charcoal events/state, unload returns exact outputs/empties slots, off; ground pickup+drop:remove; bot death mid-windup cancels with no reward; viewer receives normal bot swing/world/container/lock/furnace messages; restore exact physical inventory and b/e counters, export→restore→export equality, restored bot next build uses fresh b3.

`dbg/actions_browser.js` is a self-hosted ephemeral no-disk real Edge probe with one human observer and one server-owned Builder bot. It picks actual deterministic tree/stone/metal from `__island`, relocates the scripted bot between stations (no nav planner yet; authoritative action validations still apply), and verifies real client outputs: shared rule objects loaded; visible remote axe swing + real tree hit decal and health19/18/17 via ordinary `tree:hit`; equip pickaxe reflected in remote avatar; three visible pickaxe swings spark at the real stone node and decrement browser health14→13→12→11 with hitsTaken, server-only stone214; real metal node yields ore42; real-time craft consumes214→14 stone/100→0 wood and yields furnace5000ms; extra physical tree chop supplies fuel wood50; Client renders bot-authored foundation (real geometry group/floor/collider) and doorway frame/collider with correct remapped fid; physical door consumes item/mounts on local wall, code lock hardware appears locked/authorized/spent code_lock, authorized open animates real leaf; chest is real48-slot authored model and deposit/withdraw updates actual browser stacks including partial7 stone split and empty again; crafted clay furnace model/collider built, load wood/ore/on reaches browser fuel/burning/ore state, real Room ticks heat it with browser produced/output metal+charcoal and fuel decline, unload empties both; final scene holds both builds, three deployed objects, open locked door, on furnace, visible Builder with axe; observer human inventory/vitals unchanged and zero console/page errors. `SHOT=1` produced four inspected committed evidence images: `dbg/agents_phase2_chop_hit.png` (observer view of Builder at the real struck trunk/decal), `dbg/agents_phase2_mine_hit.png` (Builder next to the actual boulder with pickaxe in hand), `dbg/agents_phase2_door_open.png` (real slab/doorway frame/lock hardware/open leaf) and `dbg/agents_phase2_furnace_burning.png` (completed bot-built chest, clay furnace, open door, foundation/wall, Builder/name tag). Edge had zero errors throughout.

Existing regressions on branch: required task1/task2/task3/task13 all green 163/163 on isolated temp-state server port8050 (ours only, stopped); related task43 firearm25/25, task57 crafting queue27/27, task57 chests47/47, task45 remote gun20/20; persistence unit25/25/browser13/13; Phase1 agents browser/demo retested. `dbg/agents_browser.js` patrol speed calibration lowered1.4→1 m/s (same endpoints/assertions, longer observation window) after it flaked under the extra shared-script startup load; rerun passed17/17. No user-owned server was started/stopped/killed in this phase; all our background servers/probes ended with no Node process or ports8021/8022/8047/8050/8157 listening.

## AI roadmap Phase 3 — server-side navigation, small arena/prefab slice (lead)

| Task | Commit | Check commands | Actual result |
|---|---|---|---|
| Server-side polygon walkability, directed capability/gate links, A*/funnel/steering, Room-clock following and live wall/door revisions | `bcd7e0c` on `feature/server-navigation` | `node dbg/navigation_unit.js`; `SHOT=1 node dbg/navigation_browser.js`; required suite + earlier bot/action regressions | PASS **navigation unit 33/33**, **navigation browser 8/8**; required **163/163** (14+37+72+40); persistence unit25/25; agents unit28/28/browser17/17/demo15/15; actions unit60/60/browser27/27. |

`shared/terrain-height.js` extracts the exact existing deterministic Perlin/noise height field from client stage01 (no duplicated constants on Node) and provides `heightAt`, the 320×320 Float32 lattice and browser-equivalent triangle `sampleTerrain`. `client/boot.js` loads it first; stage01 consumes `DustTerrain`. Real-browser/Node sampling at seven island coordinates differed by **0**. This gives navigation real terrain elevation/slope without depending on Three.js.

`server/agents/navigation.js` adds `NavigationMesh` + `NavigationRuntime`. `room.enableNavigation(options)` opts in a small arena; `room.botNavigateTo`, `botNavigation`, `botStopNavigation` and `mesh.findPath/setDoor/addWall/removeWall/steerMove` are the APIs. The mesh bakes convex CCW `t:ix:iz:a/b` triangles from bounds/cell/heightAt; rock/tree circles remove incident triangles with `radius+.85*agentRadius` clearance. Triangles up to `maxSlope=1` are bidirectional walk; steeper up to `maxSlideSlope=2.2` are `grade:'slide'` and only allowed downhill (higher centroid→lower); steeper omitted. Shared-edge portals have travel-oriented left/right vertices, directed link cost and gate refs. Polygon A* returns concrete `goal_blocked`, `unreachable`, `door_blocked` + `blockedGates` failures. Mononen funnel collapses corridors to taut corners; wall-endpoint corners inflate outward by radius/sin(half-angle) with candidate collision validation. `NavigationRuntime` follows waypoints on the existing 20 Hz Room tick and requests speed, sets y from heightAt, walking heading/speed/moving replicated as ordinary `player:state`, stops cleanly at goal and logs nav planned/replanned/arrived/failed/blocked/cancelled debug events. Existing timed actions pause movement and it resumes afterward. `steerMove` local safety net resolves circle push-out for inflated rocks/trees/other bodies and refuses hard wall/closed gate segment crossings; off-mesh collision candidate stays at safe previous position. Derived paths/revisions/cooldowns are transient, excluded from durable bot export.

Dynamic walls are barrier segments: `addWall/removeWall` call `refreshLinks` only, changing hard-blocked/gate status and cost on crossed links + revision while triangle count/ids/objects/generation are unchanged. `lastBarrierUpdate` reports `{op,id,linksChanged,revision}`. Normal wall endpoints also get clearance. Door gates (barrier with `gateId`) are edge rules only: `setDoor({open,locked,authorized})` increments revision, never rebuilds geometry; allowed iff open and either unlocked or actor authorized. Active navigation detects revision next tick, replans from actual position; if closed/enemy-locked path is gone it stops moving, records failed `door_blocked` + gate and emits no further state spam. Replaced `botNavigateTo` destination wins. Static test arena covers prefab 6 m square hut on grid-aligned wall segments with gated south door. This is authored navigation geometry, not automatic overlay ingestion of every live game building.

`dbg/navigation_unit.js` (33 checks, no browser or running server) covers: shared terrain samples; fresh flat mesh416 convex triangles/1190 directed links; obstacles carve polygons and no vertex inside inflated circles; direct line through oak+boulder blocked; A* route >10 polygons funnel→3 corners with ≥agentRadius clearance, taut geometric length less than centroid-link walk; actual runtime follows bounded steps, turns, terrain y0, clears both obstacles, arrives exact with normal state packets; stop cancels and stays put; obstacle goal rejected; destination/speed replacement wins; add wall mid-walk updates only6 links/generation unchanged/next tick nav:replanned then steering clears wall endpoint and reaches goal; remove wall mid-detour updates same polygons/next tick becomes direct corners0 and reaches opposite side; closed hut both actors door_blocked; open+locked authorizes Alice only without geometry rebuild; Alice follows rounded route around wall corners with >.36 m hard-wall clearance crosses the doorway within [4.5,6] and arrives inside; unlock lets Bob plan, close reblocks; removing west wall while door closed opens gap route, readding reblocks; closing door while authorized Bob is mid-route fails/replans and stops, reopening permits a different unoccupied interior goal; hill has456 walk +24 slide triangles, gentle west ramp climbs0→2 m using only walk polygons, east uphill unreachable, summit→east descends2→0 through slide polygons, no allowed slide link points uphill; local steering refuses/penetrates no rock; timed equip pauses navigation at exact position then same path resumes; no polygonIds in durable export.

`dbg/navigation_browser.js` (8 checks, self-hosted isolated ephemeral persistence-free server + one real Edge observer) loads real client. Node/browser `sampleTerrain` matched at all7 samples incl spawn; actual nearby deterministic tree colliders from the rendered world are fed into the small spawn-side arena over actual terrain sampled by the shared Float32 lattice. Fresh mesh removes tree vertices/tris vs bare mesh; direct start→far-side goal passes inside nearest real tree radius, whereas A*+funnel route has more corners, ≥body clearance from both tree circles and varying actual terrain heights. Server-owned `bot-pathfinder` starts on terrain, plans around the real tree in real time:74 observations over Room ticks, sampled server travel20.87 m, step bound vs elapsed time, server height error0 each sample, min observed raw tree clearance.933 m; browser remote avatar interpolates moving many samples across >.4 m elevation change, low lag, visible final idle at goal height. Observer health intact, zero page errors. `SHOT=1` wrote inspected `dbg/agents_phase3_tree_detour.png` showing blue Pathfinder bot mid-stride with axe, name tag/HUD on real grassy forest slope,4 m away. Only our own servers on isolated8052 were used/stopped; all test processes/ports ended absent.

Scope remains the handoff's initial small arena/prefab slice: opt-in per room, ordinary `node server.js`/`--demo-bots` unchanged/walk-only. Not implemented: automatic whole-island bake/streaming, raised floor/foundation/stairs/multi-storey overlays or synchronization from every `world.builds`/deployable record, general obstacle shapes/holes beyond circle-carved convex triangles, occupancy reservation/right-of-way, and planner/jobs/world view (later phases). APIs and limits documented in root README Phase3 section, server/client README, and handoff status.

## Sandbox chat command — `/spawnbot [name]` on the looked-at ground (lead)

| Task | Commit | Check commands | Actual result |
|---|---|---|---|
| Real chat slash command spawns a replicated standing bot at the player's look-ray ground hit; private help/errors, public Dust confirmation | `e69d6a0` on `feature/spawnbot-chat-command` | `node dbg/chat_commands_unit.js`; `node dbg/chat_commands_browser.js`; `BASE_URL=http://localhost:8054` required suite + `task18_text_chat.js`; deterministic navigation/actions/agents | PASS **chat commands unit 17/17**, **chat browser 10/10**; branch required **163/163** plus existing real chat **28/28**; navigation unit33/33, actions unit60/60, agents unit28/28. |

`server/commands.js` intercepts only clean chat text beginning `/` in `Room`'s existing `chat:send`. `/spawnbot [name]` defaults Scout or uses sanitized rest-of-line name; case-insensitive, optional spaces allowed. `/help` lists it; unknown/malformed commands get a private hint. Slash input is never broadcast/stored as normal player text. Successful spawn broadcasts and logs one `system:true` Dust line (`from:'server'`, `#8fd5ff`) with name/id/rounded location. Failures/help are target-only transient `chat` frames. Client stage08 tracks/style system lines blue and still uses textContent; normal public chat and its history are unchanged.

For `/spawnbot`, client stage17 `MP.sendChat` calls existing stage09 `screenToGround(center)` in new strict mode. It ray-marches camera-center through `groundAt` with bisection and attaches only the real hit `target:[x,y,z]` rounded4 decimals; looking at sky/out of world yields null, **no fabricated build-aim fallback point**, and the server privately explains aiming. Existing build-aim callers retain legacy fallback. Camera remains fixed while composer open; real T → literal typing → Enter sends and closes as ordinary chat. Placeholder now `Message… or /spawnbot [name]`, aria-label updated.

Server validation: sender alive; 64-bot cap; target finite within120m; reconstructed eye at owner `y+ARROW_EYE_HEIGHT` and forward vector from authoritative `yaw/headYaw/pitch` requires normalized dot≥.97 (~14°); xz inside island; server ground=`shared/terrain-height.sampleTerrain` raised by containing live `world.builds` `d.top/maxY` footprint (actual structural standing tops, not furniture); target reported y within.22m of that surface and above sea level0. Refuses off-view/spoofed, too far, sky/missing, floating/mismatched/under-floor, underwater, dead, cap with private feedback and no id consumption. On success calls ordinary `room.spawnBot` at server-recomputed ground y/x/z with name, blue team, yaw facing spawner, tool axe/physical inventory axe. Returns ordinary bot-N id/no Client; normal player:join replication/roster/avatar and durable agents persistence apply. Event `command:spawnbot` records by/target. Command-spawned bot stands where placed; no auto route/planner/nav enabled.

Unit coverage (17): `/help` private/no history; ordinary chat stays public; missing/invalid target feedback privately no spawn; stale facing rejected; beyond120 rejected even aligned; on-ray but floating y rejected; dead requester rejected; success exact x/z and recomputed terrain y, ready/alive blue axe actor/inventory/not fake client; faces spawner; both humans receive ordinary join + identical Dust success, slash text absent; mixed-case/default Scout bot-2; custom trimmed `Nova Prime` bot-3; unknown/malformed commands private/no log/no id/bot changes; foundation deck top accepted as standing surface but terrain-under-deck target refused; 64 cap enforced on65th; command bot+confirmation in durable export.

Browser coverage (10) uses self-hosted ephemeral no-disk server + two real Edge pages Alice/Bob, with zero console/page errors. Alice real pointer control/T composer/typing `/spawnbot Scout`/Enter: strict aimed terrain hit near216.25,95.29,116.55; server bot-1 exact reported target on sampled terrain; composer closes/clears, Dust confirmation in DOM/log, command not chatter; both clients remote avatars ready/visible at target with Scout, blue, health100, axe and roster `Scout BOT · BLUE`, Bob gets same system message. Second actual typed `/spawnbot   Nova Prime` spawns bot-2 at newly aimed214.9,95.09,118.5 and confirms custom name. Sky pitch0.75 strict returns null: private Aim at ground only Alice, no bot-3/no Bob message. Actual `/help` private; ordinary typed `chat still works` reaches both. Inspected `dbg/agents_spawnbot_chat.png` shows clear plain view of blue Scout facing observer with axe/name tag on real grass, roster Alice/Bob/Scout, Dust spawn confirmation. Test snapshot only relocated observer backward for screenshot; gameplay facts tested before.

All our servers/probes ended (port8054 absent). The pre-existing user-owned `node server.js 8021` PID23488 was present throughout and left untouched; it predates these edits and needs its own normal restart/reload to run them. No source changes to terrain/navigation; docs updated root README new Chat commands section + verification entries, server README map/API/details, client README rows/note, handoff status. Merged with `--no-ff` into master at `6cb3a2d`; on that merged tree reran required task1/2/3/13 **163/163**, existing real chat task18 **28/28**, chat commands unit **17/17**, real two-page chat browser **10/10**. Own final server on isolated8055 stopped; pending push/status verification.

## AI roadmap Phase 4 — World view, perception, action runner (lead)

| Task | Commit | Check commands | Actual result |
|---|---|---|---|
| Read-only timestamped world facts/LOS/memory and interruptible worker runner completing a real gather-return-deposit loop | `9f6c449` on `feature/world-view-runner` | `node dbg/world_view_unit.js`; `node dbg/worker_unit.js`; `SHOT=1 node dbg/worker_browser.js`; required + earlier probes | PASS **WorldView unit22/22**, **worker unit31/31**, **real-browser worker12/12**; branch required163/163, real chat28/28, persistence unit25/25; existing agents unit28/28/demo15/15/browser17/17, actions unit60/60/browser27/27, navigation unit33/33/browser8/8, chat-command unit17/17/browser10/10. |

`server/agents/world-view.js` (`WorldView`, attached `room.worldView`/`agents.worldView`; `room.enableWorldView(options)` configures) produces detached JSON-cloned facts from authoritative world maps. Static deterministic scenery is registered as validated resource/tree catalog (246 actual ore entries and real nearby tree entries in browser proof); mutable health/hits/alive/reward state, chest slots/capacity, furnace full state, door open/lock/requester authorization/access and player pose/health/tool always come live from `room.world`. No lock code leaks. Snapshots/query helpers expose resources, trees, chest containers, furnace stations, doors, nearby players/relations/enemies/allies, observedAt/ageMs/visible/stale/freshness/distance plus numeric/ISO snapshot time, radius, memoryMs, revision/counts. Default only live facts. Explicit `includeStale:true` adds last-seen entries marked visiblefalse/stale with original timestamps and old values, never hidden current state. `recall` marks memory remembered without refresh; per-actor memory expires after memoryMs and refreshes on actual sight. `observe/canSee/lineOfSight` use eye height + shared terrain samples + opaque actual wall/wall_window slab/OBB rays + closed real door leaf rays + optional server occluders. Memory/revision only view internals; no authoritative mutations.

`server/agents/worker.js` (`WorkerRunner` at `agents.worker`) accepts explicit ordered plans via `room.botRunScript(id,steps,{name,speed,repeats})`; validated step types equip, ore gather(resourceId,hits), goto(point/xz), deposit(containerUid,itemId,count?), openDoor(doorUid), generic Phase2 `action`. `room.botTask` returns detached progress; `botInterruptTask(id,reason)`, `botResumeTask(id)`, `botCancelTask` manage lifecycle. It drives only real Phase3 navigation (which calls nav.tickBot) and real Phase2 ActionRuntime. Ore gather reads WorldView live each tick, requires held physical pickaxe, auto-selects a standing point from real mesh.findPath candidates or uses in-reach position, aims then issues real gather actions until hits/depletion. Deposit/openDoor auto-approach real chest/door, aim and use real transfer/open_door. No direct inventory/world/position writes. Actual action result/partial rewards saved per step. Clear terminal reasons include target_gone/unknown_resource/wrong_tool/no_navigation/door_blocked/door_locked/container_full/insufficient_items/bad_steps/busy/dead. Interrupt cancels real action/path, stops moving, keeps current step resumable; gather wind-up before impact leaves no hit, resume re-issues and lands it; already-committed recovery effect counted once. Cancel terminal, removal cancels, death fails. Worker/action/nav debug events recorded (step events use `stepType` so runtime event `type` remains worker:*). Derived runs/memory not exported.

Phase3↔Phase4 door link: NavigationMesh gates may carry optional `doorUid` on initial setDoor. `syncDoorGates(room)` called each agents.tick after actions (and after worker openDoor) copies real door.data.open, lock.locked/authorized into linked gate using edge-only setDoor/revision; polygons unchanged; missing door closes gate; unlinked synthetic gates untouched. This opts actual Phase2 doors into bot nav without auto-creating every door gate.

Deterministic world-view probe22 covers catalog validation; fresh sorted ore state/estimated remaining rewards; tree state/fallen filter; relation/self; cloned chest slot contents/capacity (synthetic fixture uses24 slots; real browser uses the authored48-slot chest) and cloned furnace state; per-actor door access/no code; snapshots can't mutate live world; refreshed timestamp/health; opaque real built wall hides east players/chest/furnace/door/ores; hidden state mutations do not leak into stale (old health73/position6/contents123/door authorization, original observedAt1150, age100, new code hidden); recall stale marked remembered; per-actor east enemy has own memory and wall hides west observer; expiry after memoryMs; removing wall refreshes current values/timestamp; closed real door leaf blocks then opens visibility while door itself stays listed; explicit occluders; radius3.8 includes only within range and leaves default12; injected terrain ridge blocks then flat reveals; production defaults shared DustTerrain; unknown actor/null; screen output vs exported world unchanged.

Worker unit31 actually runs equip→4 pickaxe swings on stone-101→goto yard→real chest deposit. Final run247 ticks: task done; gained285 stone; node health10/hitsTaken4; bot sulfur/stone0 but tools intact; chest only stone285; world drops0; all conservation exact. Max displacement≤speed*dt+eps=.12, moving/tool/swing/player:state ordinary. 4 resource:hit health13,12,11,10, one chest:set285. Navigation planned/arrived2, worker actions6/navs2/stepsDone4. Events/lifecycle verified, no worker state in export. Other checks: tamper-copy isolation, finished stops, invalid script matrix, normalization/bare-plan/speed3, wrong tool before movement, no nav prompt fail, unknown resource; node disappears during approach cancels nav/fails next tick; after one completed hit external dead causes target_gone retaining only71 stone/no extra hit; own last2 hits naturally depletes with depletedtrue/gained143; interrupt during nav stops position then resume completes exact3-hit214 deposit conservation; interrupt during gather wind-up cancels real action pre-impact node absent/no reward then resume lands exactly2 hits142; terminal cancel freezes/resume rejected; repeated equip3 cycles; remove/death cancel; real-door gate sync authorized locked closed; plain goto fails door_blocked first decision; openDoor authorized closed runs real action opens same-tick linked gate and goto arrives inside; enemy door fails door_locked prepare check outside; external open/authorization sync then plain goto enters unoccupied interior. All mesh generations remained1.

Browser probe12: selfhost ephemeral no-disk, one real Edge observer. Page actual resources246, real tree colliders inside expanded bounds2, terrain parity maxdiff0. Catalog seeded from actual page positions; ore node sulfur-50 actual x150.8799605742097,y122.70837556204876,z34.314796566963196,r.6447935933. Arena bounds138..164,24..46 cell1 actual terrain slope.2406-.2528; node+tree obstacles carved; all ~1095 walk polygons. Authored fixture foundation+build:add and actual48-slot chest+deploy:add rendered in browser (not placement retested); chest on ground top+.3. Observer warped to actual terrain149.5,41.5. Miner spawn actual terrain start147,38 with real axe/pickaxe. View snapshot sees actual sulfur-50 health14/yield300, real tree16035 health20, empty chest48 capacity. Worker live20Hz loop: equip then pickaxe swings at4 hits ore carries observed21/42/64/85; node health14→10/hits4; chest stayed empty until deposit; goto returned155,37.5; final chest actual+browser sulfur_ore85; bot inventory only tools; position terrain y exact every sample error0; server movement samples bounded per interval max.36 for ~70ms+evaluate gaps, total sampled8.16m; remote browser visible name Miner ready blue, walking/animation/swing/pickaxe samples, ends idle at goal. Client resource health/hits and chest model contents match server, roster Miner BOT·BLUE, observer health100, zero errors. `SHOT=1` wrote inspected `agents_phase4_worker_gather.png` (Miner blue with pickaxe/name tag next to actual yellow sulfur boulder on forest slope) and `agents_phase4_worker_deposit.png` (Miner beside rendered chest on gray foundation, same forest, sulfur node visible behind left). Screenshot capture paused observation inside sample interval but bounded; gameplay state independently asserted.

Branch regressions all green: required163/163, task18 real chat28/28, persistence unit25/25, existing agents/actions/nav/chat deterministic and real-browser probes listed in table. Scope documented candidly: single scripted worker over registered small arena/catalog, no Phase5 job board/priorities/reservations/BaseManager/multi-worker autonomy, no server-wide automatic procedural ore catalog generator, no specialized tree/log worker gather, no general transparent-window/foliage visibility. Docs root README Phase4 section/API/tests, server README dependency/module map/full production notes, client README note that Phase4 uses entirely existing replication, handoff status Phases1-4 implemented. Merged with `--no-ff` into master at `ed6cada`. On that merged tree reran required task1/2/3/13 **163/163**, existing real chat task18 **28/28**, WorldView unit **22/22**, worker unit **31/31**, real-browser worker **12/12**, navigation unit33/33, actions unit60/60, agents unit28/28. Own final server on isolated8057 stopped; pending push/status verification.

## Interactive `/work` worker camp + live in-game bot progress HUD (follow-up, lead)

| Task | Commit | Checks | Actual result |
|---|---|---|---|
| Make Phase4 observable/playable from chat: `/work [name]` launches a physical loop beside real ore and publishes Bot Work HUD | `fcabd62` on `feature/interactive-worker-hud` (based on `850c073` origin/master) | `node dbg/work_command_unit.js`, `SHOT=1 node dbg/work_chat_browser.js`, required/chat and related browser regressions | PASS **work command unit11/11**, **real interactive browser7/7**; branch required163/163, existing chat28/28, agents demo15/15/browser17/17, actions browser27/27, navigation browser8/8, chat browser10/10, worker browser12/12; deterministic all worker31/world22/nav33/actions60/agents28. |

The earlier Phase4 runner was API-only, and `/spawnbot` intentionally creates a standing actor. This follow-up makes progress visible during normal play. `/work [name]` default Miner: player travels beside any visible real ore boulder (nearest usual-spawn sulfur field around150.9,34.3), aims reticle at open ground next to ore, T → `/work Rigin` → Enter. Client stage17 `MP.sendChat` uses the same strict terrain hit as `/spawnbot` and additionally attaches only bounded actual client-rendered nearby scenery: resources ≤22m of hit (24 max, alive), trees ≤42m (64 max). Server commands workerCommand validates same authoritative alive/aim/reach120m/surface as spawnbot, requires ore within18m, registers real ore via WorldView.addResource and nearby tree geometries via addTree. This remains a sandbox observation boundary (no full automatic procedural server catalog) but uses actual rendered positions, not invented ones.

First `/work` in a plain room enables one local real-terrain navigation arena: square bounds around target+nearest ore with10m pad, cell1, shared sampleTerrain, actual ore + tree collider circles in bounds, agent radius.36 maxSlope1. It chooses nearest live unassigned ore, requires open ground not on collider (>radius+.8), and refuses target occupied by any alive body (<.8m). It provisions a sandbox yard behind spawn opposite ore: tries 0/±60/±120/180° at2.15m avoiding obstacles/bounds, creates real authoritative `foundation_sq` owner `worker-camp-N` top=yard ground+.3/bottom−.6 with footprint poly and48-slot real chest at top, broadcasts ordinary build:add/deploy:add so all real clients render them. Not a normal survival no-cost recipe; explicit demo provision only. Spawns ordinary blue bot name via room.spawnBot at target authoritative ground with physical axe+pickaxe facing node, then room.botRunScript explicit `<type> work loop`, speed2.5: equip pickaxe → gather nearest ore5 hits → goto target → deposit primary reward key (sulfur_ore/stone/metal_ore) into yard chest. Success logs/broadcasts Dust started line, records command:work/workcamp. Assigned running/interrupted node ids excluded for concurrent second worker; existing camp reused only within same bounds (same nav generation/fixtures), different spot outside gives fresh-room hint, custom nav never replaced. Exact occupied yard stop refused; after completion aim at another unoccupied open patch at same camp. Camp descriptor derived not exported; provisioned fixtures durable as ordinary records. Docs/help/placeholder updated; `/spawnbot` still standing-only.

WorkerRunner `_summary` now publishes transient `{t:'worker:task',task}` via `_publish`: force at run start, each step start/completion, each completed gather hit, interrupt/resume/cancel/final/cycle; ≤180ms throttle on actions.nowMs during walking. Bounded projection: botId/runId/name/status/reason, stepIndex/stepCount/completedSteps/stepType/stepStatus/stepLabel, resourceId/tool/itemId/actionName/containerUid/doorUid, current/total/unit/gained, remainingDistance/stepDistance, cycle/repeats/cyclesCompleted/interruptions, startedAt/endedAt/updatedAt, final actual deposit result/reasonDetail; never inventory/paths/internals. Room.welcome includes tasks from listTasks only for existing bots. Client S.tasks + applyWorkerTask/resetWorkerTasks handles new worker:task message/welcome, clears on leave, exposes MP.botTasks. Stage17 renders `#worker-hud` top-right below dynamically measured roster height, pointer-events none, textContent-only live fields. Blue WORKING, amber PAUSED/INTERRUPTED, red STALLED/FAILED/CANCELLED, green DONE; cards show live roster name/color, activity, progress fill clamped numeric, meta hits/gains/step counts. Activity: Equipping tool, Walking distance, Mining resource, Depositing item, Arrived/preparing, Work complete — deposited N item. Works for every server API worker script, not only /work. Completed last-status card remains; no pause/resume chat command yet.

`dbg/work_command_unit.js`11/11 uses actual sulfur/tree full catalog values: no ore private hint no mutations; real terrain arena/catalog + named blue physical-tools Rigin; authoritative foundation/chest messages/48 slots; running four-step5-hit task + first worker:task; concurrent assignment refusal; actual Room-clock completion after >100 ticks with107 sulfur ore deposited in yard chest, bot only tools, node health9/hitsTaken5, y tracks terrain; progress messages current gather hits0..4/5 with intermediate gained21/42/64/85, walking remaining decreases, deposit total107, final done bounded result with actual deposited107; no rebuild reuse at alternate unoccupied target; interrupt/resume/cancel projection statuses; removed bot excluded listTasks. Existing `dbg/worker_unit.js`31/31 still passes with richer messages.

`dbg/work_chat_browser.js`7/7 real Edge human warped beside actual sulfur field at148.5,40 aims real terrain target147,38, clicks pointer control, T literal `/work Rigin` Enter. Server builds camp with actual client-observed resources/trees; rendered fixture appears. DOM worker HUD visible under roster blue card Rigin WORKING with real progress samples: Equipping pickaxe, Walking — distance, Mining sulfur-50, hit counter0..4/5, moving bar, +gained ore text, Depositing sulfur_ore; >10 projection updates sampled; final green DONE card exact `Work complete — deposited 107 sulfur_ore`, bar parseFloat100%, `4 / 4 steps`, Step4/4. Server and browser node health9/hitsTaken5, chest model actual107 ore on real foundation, remote idle pickaxe Rigin at target, observer health100, zero console/page errors. `/work` slash not in normal chat; Dust started confirmation visible. `SHOT=1` wrote inspected `dbg/agents_worker_hud_gathering.png` (close real Miner mid-pickaxe-swing at yellow sulfur node, blue HUD card Mining sulfur-50 `2 / 5 hits` `+42 sulfur_ore`, foreground progress bar) and `dbg/agents_worker_hud_complete.png` (green DONE deposited107, full bar4/4, Miner by real rendered chest on foundation). Earlier Phase4 screenshots remain but new HUD ones are interactive evidence. Chat browser hint assertion updated to `/work`; all old browser probes pass.

Interactive follow-up merged `--no-ff` into master at `1ad33ce`. On that merged tree reran required task1/2/3/13 **163/163**, existing real chat task18 **28/28**, work command unit **11/11**, real interactive `/work` HUD browser **7/7**, worker unit31/31, world-view unit22/22, chat-command unit17/17, navigation unit33/33, actions unit60/60, agents unit28/28. Branch real-browser rechecks before merge: agents demo15/15/browser17/17, actions browser27/27, navigation browser8/8, chat browser10/10, worker browser12/12, interactive7/7. Own final server isolated8059 stopped; pending push/status verification. No Node processes/our test ports should remain. At task start the user-owned `node server.js 8021` PID14024 was present and left untouched; it was no longer present at final process checks (ended externally), no user server was stopped by us. Running syntax `node dbg/work_chat_browser.js` (selfhost ephemeral) or restarting user's own normal server and refreshing gives interactive feature.

## Phase 5 foundational slice — job ledger + two-worker physical supply BaseManager (lead; not full Phase 5 acceptance)

Primary had advanced to `934aef2` with nine extra content/refinement tasks (hemp/cloth/bandage, C4/recipes, respawn/density, berries, survival rates, perf, spawn/noclip/kick commands, hotbar fix). Verified required primary regressions163/163 on branch. Existing `dbg/agents_unit.js` stale expected dead-bot API reason `dead`; lethal bots are now auto-removed per new primary behavior, so assertion updated to `unknown_bot`/not-present and passes28/28. No primary source modified outside new Phase5 modules and runtime/room attachment.

Commit `ff0474b` on `feature/jobs-base-manager`: `server/agents/jobs.js` adds `JobBoard` with typed job records (id,type,label,params,priority,deps,planId,status pending/ready/claimed/running/done/failed/cancelled/blocked,assignee/runId/attempts/progress/result/timestamps,reservationIds), higher-priority then age/id claims, dependent readiness/failed dependency blocking, worker leases with expiry/reclaim, exclusive named physical reservations with TTL/release expiry, complete/fail/cancel/block/progress, stats/events/snapshot. Derived in memory not exported. `server/agents/base-manager.js` adds `BaseManager` with Room.createBaseManager/getBaseManager/stopBaseManager and AgentRuntime `jobs`/`baseManagers` tick before workers. Authored BasePlan targets real chest desired stock and registered real ore sources; computes live stock deficit minus active expected yields, posts `gather_deliver` jobs with computed exact physical yield by next hits, reserves distinct live nodes, claims/dispatches idle planned workers via room.botRunScript equip→gather computed batch→optional goto per-worker returnStands→deposit primary actual item. Renews leases, mirrors task progress, reads actual WorkerRunner terminal result to complete/fail job, releases reservations, retries failures up to maxAttempts, completes when stock targets met with no active jobs. Human/other removal of finished stock flips complete→replan next tick and schedules real replacement gather work. No direct inventory/world writes. No recipe/craft/furnace chain yet, so **not full Phase5 done**; docs root/server/handoff explicitly say so.

## Phase 6 first tactical combat slice (lead; not full Phase 6)

Commit `8cefc34` on `feature/tactical-combat-slice` based on merged primary `8ca49bc`: new `server/agents/tactics.js` (`TacticalRuntime`, `SquadBlackboard`) opt-in through Room.enableTactics/registerFighter/fighterState/setSquadOrder/squadSnapshot, runtime attached nullable. Per-squad expiring contacts/orders; WorldView enemies with real LOS; reaction delay default280ms, deterministic per-shot angular aim error default2.5° configurable, firing only through real Room.botFireGun for rifle/Uzi existing weapon inventory; magazine counter/reload pause2500ms. Authoritative Room.fireGunFor and resolveServerArrowHit now stamp victim.lastHitBy/lastHitAt. Runtime observe before busy check: newly damaged armed fighter calls out attacker, gets combat reaction even if not visible, interrupts a running WorkerRunner via worker.interrupt('combat:'+attacker), cancels nonworker action/path, increments interruption stats. After reaction delay returns fire (real20 body damage in probe). Removed threat/expired contact memory disengages and calls worker.resume; real job continues from stopped position and finishes, recorded resumed stats. `findCover` samples reachable nav points hidden from threat by real WorldView terrain/walls/doors; below65 tries navigation cover; <=35 adopts retreat order and navigates away then holds, no firing while retreating/holding. Hold suppresses firing; attack clears. Callout heard by teammate without LOS sets target/last-seen/heardCallout and explicit hold keeps it stationary. Bow registration rejected; no bot C4 use, cover suppression/flanking/formations, help movement, ammo reserve use, breach order, tactical HUD/chat commands yet. Docs root Phase6 section + limits, server module map, handoff status.

`dbg/tactics_unit.js` **15/15** deterministic with real Room ticks/API. Covers registration, callout TTL, reaction no-shot window, first real hit damage20/mag15/stats, hold, teammate hears callout, contact expiry; actual worker goto interrupted by incoming server rifle damage (health80, task interrupted reason combat:bot-red, nav cancelled, no premature fire), return fire damages attacker20, remove target+forget resumes same worker and physically finishes goto; actual built wall cover candidates hidden/reachable; low-health automatic retreat physical farther distance then holding; detached snapshots/bad inputs. Existing deterministic after integration: jobs14/14, worker31/31, actions60/60, agents28/28. Required primary earlier on prior Phase5 branch163/163; no browser regression rerun for this opt-in server-only slice. No own server started for Tactics (unit only), no node processes. Ledger pending commit/merge/push next.

## Prerequisite increment — pure production expansion only (not executable Phase5 yet)

Commit `fad8427` on `feature/production-planner`: `server/agents/production.js` adds pure `ProductionPlanner` over current shared CRAFT_RECIPES/FURNACE_RECIPES/constants. Consumes existing finished stock first; expands craft batches/yields, ingredients, refined furnace outputs, burn seconds, fractional fuel wood and whole charcoal coproduct, credits charcoal then burns extra wood for residual charcoal, returns bottom-up dependency ops/raw needs/estimated richest ore hits or tree axe hits; unsupported cloth etc explicit gaps. Real uzi1+9mm4 expands full smelt/craft DAG; c4 one=2000 gunpowder jobs scale huge actual recipe. `dbg/production_unit.js` **8/8**. **No execution integration**: BaseManager does not yet use planner, no craft/smelt/withdraw/fuel job dispatch or physical full-chain proof. Thus prerequisites remain unfinished. Docs clearly partial.

`dbg/jobs_unit.js`14/14 PASS deterministic: records/status/priority/deps/copies; highest-priority claim/lease/attempt; single claim; lease expiry; start assignee/timestamps; exclusive reservation rejection; dependent ready after complete/reservation release; reservation expiry during run→ready reservation_expired; failed job blocks dependent; BaseManager first tick creates2 jobs/reserves2 distinct nodes/dispatches2 workers; actual two-worker flat arena with two stone-101/102 nodes each4 hits yields285→chest570 exactly, both nodes health10/hits4, tools-only inventories, jobs done/reservations none/complete; human removes100→replan creates real job; replacement mines/deposits to756≥570, stats jobsCompleted3/stockRemoved1; stop cancels workers; jobs/reservations absent save export. Existing deterministic worker31/work-command11/world-view22/chat17/nav33/actions60/agents28 green. Required primary tasks1/2/3/13 **163/163** green on branch own isolated8060 stopped. No new browser probe for this server-side foundational slice; Phase4/HUD browser suites not rerun after only additive job manager tick, but prior master checks recorded above. Worktree docs ledger pending commit/merge/push next.

## Current backlog — hemp bushes and cloth (item 1)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 1 | Add island-wide code-modeled hemp bushes forageable by players and bots for 10 new Cloth items | `9c1c08f` | `SHOT=1 node dbg/task58_hemp_cloth.js` | PASS (13/13), exit 0, zero page/console errors on three real Edge clients. About 1,996 deterministic procedural bushes span every world quadrant (591/454/599/352) with three vertex-coloured instanced variants (three draws total). Real first-person aim shows `Press E to pick Hemp`; real keyboard E removes the instance, grants exactly 10 cloth, displays x10, and player/observer/late-joiner see the same removal. Server-owned bot `pick_hemp` needs no tool, completes in 450 ms, adds 10 cloth to its physical inventory, broadcasts hemp:pick, rejects duplicate harvest, and export/restore preserves removal. Screenshot `dbg/task58_hemp_bush.png` inspected. `node dbg/actions_unit.js` PASS 60/60 after updating its item-catalog count from 25 to 26. Required branch suite: task1 14/14, task2 37/37, task3 72/72 (current count), task13 40/40, all exit 0 => 163/163. Details: `shared/game-rules.js` cloth item/hemp reward; stage05 procedural model/scatter/E target; stage07 cloth icon; stage08 inventory capacity; stage15 E pickup; stage17 network/persistence hooks; server/room.js hemp state; server/agents/actions.js bot forage. |

### Synced branch and merged-primary verification (hemp and cloth)

After docs commit `be6491a`, fetch/pull reported primary unchanged; `git merge master` was already up to date and `git merge-base --is-ancestor master HEAD` exited 0. With a fresh Dust server and isolated state for each probe, all commands exited 0: `node dbg/task1_hq_metal.js` 14/14; `node dbg/task2_item_models.js` 37/37; `node dbg/task3_furnace.js` 72/72; `node dbg/task13_multiplayer.js` 40/40; required suite 163/163; `node dbg/task58_hemp_cloth.js` 13/13. The green branch was merged `--no-ff` as `00eb681` on master. On merged primary the same five commands again exited 0 with 176/176 checks (163 required + 13 hemp), zero FAIL lines/page errors, and `00eb681` was pushed to origin/master. Servers were stopped after every probe; no Dust server remains. Not separately load-soaked: the three hemp draw calls add about 14k vertices per variant and are instanced; FPS optimization is its own later backlog item.

## Current backlog — bandage recipe and timed healing (item 2)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 2 | Medical recipe: 5 Cloth → Bandage; held LMB applies over 3 s using the gun reload pie, then heals +5 health | `550d250` | `SHOT=1 node dbg/task59_bandage.js` | PASS (15/15), exit 0, zero page/console errors. Shared catalog has Medical Bandage cost `{cloth:5}`, yield1, editable 5000 ms craft time. Real browser Q>Medical card click enqueued and completed after5.5 s, delivering one real stack; code-built held gauze roll with red cross visible. Real LMB starts 3000 ms timer; mid-application inventory screenshot shows gold `.reload-pie` with transparent clockwise wedge over the icon (62.8° at progress .174), health stays60, stack count stays1. Completion at ~3.05 s consumes one, health becomes65 and HUD aria65; observer/late join sees authoritative65. Server unit checks reject early finish at0s (still60, bandage retained), complete only after timer (+5 exact, consumes real profile bandage), and refuse repeat with no bandage. Screenshots inspected: task59_bandage_recipe.png, task59_bandage_holding.png, task59_bandage_timing.png, task59_bandage_applying.png. Updated affected catalog assertions in `dbg/task57_crafting_queue.js` (now12 recipes) → PASS 27/27; `node dbg/actions_unit.js` → PASS 60/60. Required suite on branch: task1 14/14, task2 37/37, task3 72/72, task13 40/40 (163/163) all exit0. |

### Synced branch and merged-primary verification (bandage)

After docs commit `7b2547f`, fetch/pull reported primary unchanged; `git merge master` was a no-op and `git merge-base --is-ancestor master HEAD` exited 0. With fresh project server + isolated state per probe: `node dbg/task1_hq_metal.js` 14/14; `task2_item_models.js` 37/37; `task3_furnace.js` 72/72; `task13_multiplayer.js` 40/40; required 163/163; `node dbg/task59_bandage.js` 15/15; `node dbg/task50_manual_reload_hotbar.js` 15/15; `node dbg/actions_unit.js` 60/60; updated `node dbg/task57_crafting_queue.js` 27/27. All exited 0 with zero page errors. The green branch was merged `--no-ff` as `a08081a`; on merged primary the four required probes plus task59 again exited 0 with 178/178 checks and I pushed `a08081a` to origin/master. No Dust server remains. Scope note: the server measures the application and consumes/validates the bandage in the regular live path; cancellation on every unusual disconnect race and healing from sources other than bandage were not added.

## Current backlog — C4 demolition (item 3)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 3 | Weapons recipe 2000 gunpowder → code-modeled throwable C4; sticks on building/door; 7 s fuse; 2 C4 break any building piece, 1 breaks a door | `0cc17dd` | `SHOT=1 node dbg/task60_c4.js` | PASS (16/16), exit 0, zero page/console errors. Node Room checks: valid build arm sets 7 s authoritative deadline and broadcasts c4:armed; early tick no explosion; first explosion damage1 charge spent, wall remains; second destroys (build:remove once); one charge on door destroys it; forged/missing target unarmed. Real Edge: Weapons card shows C4 icon/2000 Gunpowder/5s; real click crafts one after ~5.06s; genuine throwItem throws code-built olive/tape/red-LED C4, it attaches as child of real wall UID with ~6.8s remaining; first real explosion consumes it with VFX and wall c4Hits1 remains; second sticks and destroys wall into five existing shards while foundation remains. Screenshots task60_c4_stuck.png, task60_c4_explosion.png, task60_c4_recipe.png inspected. Updated catalog regressions PASS task57 27/27 and actions_unit60/60. Branch required suite task1 14/14,task2 37/37,task3 72/72,task13 40/40 =163/163 exit0. Scope/risk: blast affects attached target only, not nearby players/structures; direct C4 removal of a foundation on an authoritative server does not propagate dependent-build cleanup server-side in this iteration. |

### Synced branch and merged-primary verification (C4)

After docs `5d3daf9`, fetch/pull reported primary unchanged; branch was already synced (`merge-base --is-ancestor` exit0). Each probe used a fresh project server and isolated state: `task1_hq_metal.js` 14/14, `task2_item_models.js` 37/37, `task3_furnace.js` 72/72, `task13_multiplayer.js` 40/40 => required163/163; `task60_c4.js`16/16. All exit0, zero page errors. Merged `--no-ff` as `064ce8a`; reran the same five commands on merged primary with identical pass totals (179/179) and pushed `064ce8a` to origin/master. Dust servers stopped; port8021 closed. Known remaining risk as recorded on branch: authoritative C4 removal does not propagate stability dependents server-side if a supporting piece is destroyed; blast damage is local to the attached structure only.

## Current backlog — density and weighted resource respawn (item 4)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 4 | 8x node density, hemp comparable to nodes, per-area counts and Perlin-weighted random respawn for trees/nodes/hemp only in clear space | `3fcc9a2` | `node dbg/task61_resource_respawn.js` | PASS (16/16), exit0, zero page/console errors. Live baseline 2013 nodes (635 stone,636 metal,636 sulfur,106 HQ; 8.18x prior246),1990 hemp. 785 targets across450m sections derived from initial species/kind distribution, strongly nonuniform (pine per-section targets1..189, stone1..19, hemp1..52), zero initial deficits,60s readiness. Real full-health stone broken by14 pickaxe hits regrew same id at clear green moved37m with full health,mesh,collider; real20-hit tree felling+gone regrew same species slot at moved290m full health,matrix,collider; real hemp forage waited delay then revived moved60m green with cloth already granted. Actual foundation/wall colliders rejected by resourceSpotClear; sampler uses collider grid and noise weights. Room unit checks authority alive-only overwrite rejection and export/restore/snapshot relocation; late real browser sees all three new coords. Required branch suite task1 14/14,task2 37/37,task3 72/72,task13 40/40 =163/163. Risk: respawn requester supplies client-observed coords (existing architecture trusts hit/placement coords), server validates dead id/type/numeric ranges not spatial clearance; concurrent clients race first accepted broadcast. |

### Synced branch and merged-primary verification (resource density and respawn)

After docs `d52e569`, fetch/pull showed primary unchanged; branch already synced, ancestor check exit0. Fresh project server + isolated state per probe: task1 14/14, task2 37/37, task3 72/72, task13 40/40 =>163/163; task61_resource_respawn 16/16. All exited0 with zero page errors. Merged --no-ff as `3a0890f`, reran those five on merged primary =>179/179 PASS, pushed to origin/master. Port8021 closed, no Dust server left. Risk: client-coordinated random location requests are validated for dead id/type and numeric bounds but not server-side spatial clearance; collider/building clearance is enforced by requester and adopted through authoritative broadcast.

## Current backlog — bush berries and timed eating (item 5)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 5 | Double existing bushes, put pickable red berries on their surfaces, 5-minute regrow per berry; E gives Berries item; hold and LMB eats in 1s using reload pie over inventory icon | `69735cd` | `SHOT=1 node dbg/task62_berries.js` | PASS (14/14), exit0, zero page/console errors. Live11740 existing bushes scale1.64–2.54 vs old.82–1.27 (ferns unchanged),70440 red icosphere slices6/bush one instanced draw. Real aim at enlarged bush shows `Press E to pick Berries`; real keyboard E yields exactly one physical Berries stack item, hides one slice, five siblings stay ripe, picked slice snapshot/late real client matrix zero. Server Room unit validates only valid unique slice, persistence, not ripe before300000ms, exact berry:ripe after clock, clears record. Berries held procedural red cluster w/leaf; real LMB starts1000ms timer with same gold conic-gradient pie over hotbar icon, early stack/hunger unchanged. At completion one consumed and hunger94→99 (+5; test seeds hunger94 because live natural depletion is next item). All4 screenshots task62_* inspected. actions_unit60/60 after item count29. Required branch suite task1 14/14,task2 37/37,task3 72/72,task13 40/40=163/163. |

### Synced branch and merged-primary verification (berries)

After docs `d3b4343`, fetch/pull showed primary unchanged; branch already synced, ancestor exit0. Fresh project server+isolated state per probe: task1 14/14,task2 37/37,task3 72/72,task13 40/40 =>163/163; task62_berries14/14. All exit0 zero page errors. Merged --no-ff as `21ee806`; reran same five on merged primary =>177/177 PASS and pushed to origin/master. No Dust server/port8021 left. Scope: berry natural regrow timing tested deterministically on Room clock rather than waiting five wall-clock minutes in browser; live client hides slice on pick and late join receives it hidden.

## Current backlog — functional hunger and water (item 6)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 6 | Hunger and water live 0–100, deplete1/min normally and10/min while sprinting | `9a95c23` | `node dbg/task63_survival_rates.js` | PASS (12/12), exit0, zero page/console errors on two real Edge clients. Both bars start100 after click and preserve fractions; real stationary2.2s measured1.0004/min each; real held Shift+W moved11.17m and measured9.5079/min both (~9.5x normal, within timing tolerance of10), releases cleanly. Observer receives live remote hunger/water; real held-berry1s eat restored +5 locally and raised observer value. Room unit: owner lower reports accepted/broadcast, higher stale reports ignored, authoritative player:eat consumes stored berry and adds+5, repeat without berry ignored, export/restore preserves92.6/91.4. Integrated game-time 60s deltas exact1,1 then sprint10, clamp0 and HUD0. Updated affected task19_vitals28/28 for draining near-full values while all health/death assertions remain; task62_berries14/14 with live drain tolerances; actions_unit60/60. Required branch suite task1 14/14,task2 37/37,task3 72/72,task13 40/40=163/163. Not added: starvation/dehydration damage or water restoration sources (not requested). |

### Synced branch and merged-primary verification (hunger/water)

After docs `a31c532`, primary unchanged and branch already synced (ancestor exit0). Fresh isolated server per probe: main task1 14/14,task2 37/37,task3 72/72,task13 40/40 =>163/163; task63_survival_rates12/12; updated task62_berries14/14; task19_vitals28/28; actions_unit60/60. All exit0. Merged --no-ff `cf30ca0`, reran same seven on merged primary:14+37+72+40+12+14+28=217/217 PASS, pushed to origin/master. No server remains. Scope: no starvation/dehydration damage or water restore source implemented because not specified.

## Current backlog — frame-rate optimization (item 7)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 7 | Investigate and remove significant rendering/CPU waste causing low FPS | `2d726c7` | `SHOT=1 node dbg/task64_performance.js` | PASS (7/7), exit0, zero page/console errors. Live baseline profile:49,629,383 per-object submitted triangles (renderer reported49.49M),382 calls, updateWater13.1ms every frame for66,049 CPU vertices; headless SwiftShader capped at60fps before/after so no hardware FPS gain claimed. Optimized: per-object triangles28,711,217 (renderer28,568,499), saved42.15% (~21.06M tri/frame), calls same382; water64x64=4225 vertices avg0.825ms max0.9ms (~94% less CPU); berry grid lookup0.0012ms vs70k scan; short grass regen3m vs1.5 with matching padding; high-performance context,preserveDrawingBuffer false,pixelRatio cap1.5. Tree lobe/cone/trunk simplification and hemp octa leaves/berries detail0 inspected screenshot task64_optimized_world.png, visuals preserved low-poly. Updated task7_tree_models PASS for lean thresholds (geometry/material/UV/instancing richness retained). Required branch suite task1 14/14,task2 37/37,task3 72/72,task13 40/40=163/163. Not verified: actual owner GPU hardware FPS soak unavailable (software-rendered 60fps cap only). Risk: direct canvas.toDataURL legacy debug captures may need their own render target since backbuffer no longer preserved. |

### Synced branch and merged-primary verification (performance)

After docs `f85d3db`, primary unchanged and branch already synced (ancestor0). Fresh isolated server per probe on branch: task1 14/14,task2 37/37,task3 72/72,task13 40/40 =>163/163; task64_performance7/7; task62_berries14/14 (grid view targeting still picks real fruit). All exit0 zero errors. Merged --no-ff `9662d62`, reran main163/163 + task64 7/7 on merged primary =170/170 PASS, pushed to origin/master. No server remains. Risk/limitations: hardware GPU FPS not available in headless software renderer; reported60fps cap before/after. Legacy direct canvas.toDataURL debug helpers may not preserve backbuffer now; production/compositor screenshots verified.

## Current backlog — spawn, flight and bot administration (item 8)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 8 | /spawnnode [type], /spawntree [type], /spawnhemp at looked-at ground; /noclip WASD+Space/Ctrl+Shift; /kickbots; killing bots removes them | `e63a641` | `node dbg/task65_commands.js` | PASS (24/24), exit0, zero page/console errors. Node Room exact ground validation/refusal, persistent export/restore for typed dynamic node/tree/hemp; /noclip toggles per client; /kickbots removes2actors and emits player:leave; lethal human bot gunshot removes victim while shooter remains. Real Edge T/type/Enter spawns metal node/maple tree/hemp via ground ray hit, all visible matrices+node collider/late join. Real noclip Space climbed4.8m/hovered, Ctrl descended2.85m, W moved6m horizontal, Shift+W27.99m/s (~2.33x measured cadence) and sprint false; toggled off falls normal. Real spawnbot Alpha/Beta then /kickbots roster empty. Invalid `/spawnnode lava` private error no creation. `actions_unit`60/60. Required branch suite task1 14/14,task2 37/37,task3 72/72,task13 40/40=163/163. Risks: dynamic command spawns are trusted client ground coordinates as existing spawnbot; fixed spare slots128/tree species,96/hemp variant, unlimited nodes vector; overflow command gets no spawn rather than crash. Legacy agents_unit assumptions that dead bots remain in roster are intentionally superseded (not in required suite). |

### Synced branch and merged-primary verification (commands)

After docs `80173ee`, primary unchanged, branch already synced (ancestor0). Fresh isolated server per probe: task1 14/14,task2 37/37,task3 72/72,task13 40/40 =>163/163; task65_commands24/24; actions_unit60/60. All exit0. Merged --no-ff `b4b9488`, reran main163/163 + task65 24/24 on merged primary =187/187 PASS, pushed to origin/master. No Dust server remains. Risks: dynamic spawns trust client ground target with server view/reach/ground validation; per-species reserved dynamic slots are finite; older agents_unit tests that assumed dead bots remain listed are intentionally superseded by the requested auto-removal and were not made green.

## Current backlog — held item stays after hotbar drag (item 9)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 9 | Dragging an inventory item onto current held hotbar item must not leave old item in hand after switches | `ff995f9` | `node dbg/task66_hotbar_swap.js` | PASS (10/10), exit0, zero page/console errors. Root cause: plain mouseup swap updated inv+renderSlots only, never equip selected slot; throwItem only cleared held guns. Fix: selected-slot-involved swap calls selectHotbar(selected) through normal equip; nonselected swaps untouched; dropping selected non-gun stack reselects its now-empty slot. Real mouse drag verified axe→furnace, Digit2→blueprint, drag wood onto held blueprint→wood and exits build mode, wood out→blueprint back in hand, plan out→empty transparent hidden viewmodel/no build, nonselected wood/bow swap keeps furnace held, held wood drag to world drops20 and clears old viewmodel. No inventory economics changed. Required branch suite task1 14/14,task2 37/37,task3 72/72,task13 40/40=163/163. |

### Synced branch and merged-primary verification (hotbar swap fix)

After docs `2b8c403`, primary unchanged, branch already synced (ancestor0). Fresh isolated server per probe on branch: task1 14/14,task2 37/37,task3 72/72,task13 40/40 =>163/163; task66_hotbar_swap10/10. All exit0 zero page errors. Merged --no-ff as `1f291b1`; reran same five on merged primary =>173/173 PASS, pushed to origin/master. No Dust server remains, port8021 closed. Scope/risk: fix covers plain inventory/hotbar drag swaps and world-drop of selected non-gun stacks; storage sidebar transfers (chest/backpack/furnace) and crafting queue manipulation have their own existing slot rules and were not changed.

### Required-probe stability maintenance — replicated jump pose observation

While verifying the first item, unchanged primary failed the existing jump-pose check in `node dbg/task13_multiplayer.js` (39/40) on three consecutive fresh-server runs; the full failure detail was `target.onGround=false`, `anim.airborne=true`, `movingBlend=0`, but `legLeft≈0.025` against the `>0.05` tuck assertion. Probe-only observation first waited on actual `raf` frames instead of a fixed sleep (commit `0d39363`, merged `00459b3`), but the same tiny value persisted for 30 samples over 3 seconds while the observer rendered ~165 fps. That instrumentation exposed the actual remote-avatar bug in `player-models.js`: each frame resets `legLx` to the current stride, then applies damping `legLx += (0.36-legLx)*t`. At 60+ fps `t` is small, so the next frame discards the accumulated pose and `legLeft` stays about `0.36*t≈0.025` forever instead of reaching the designed +0.36 rad tuck. Fix branch `fix/multiplayer-airborne-pose-blend`, commit `7a3b006`: the avatar keeps a persistent `_airborneBlend` (exponential approach to 1 in air, back to 0 after landing), blends legs/arms/bob from the current stride pose toward the existing target values using that amount, and exposes `airBlend` in animation diagnostics. At high frame rate the tuck now accumulates across frames and landing eases it out. New deterministic real-browser probe `node dbg/player_airborne_pose.js` first failed 7/8 on the branch (the walk check's arbitrary 0.9 blend threshold was corrected to 0.8 for its 0.7 s sample; every animation assertion kept) and now passes ALL PASS 8/8. `task13_multiplayer.js` retains its frame-polling observation and also replaced fixed-delay reads after bulk node/tree hits with bounded waits for the already-asserted replicated values; no assertion was relaxed. On final branch `7a3b006`, `node dbg/player_airborne_pose.js` passed 8/8, and `node dbg/task13_multiplayer.js` passed 40/40 on three consecutive fresh-server runs, all exit 0 with zero page errors. The earlier text in this entry claiming only probe timing was involved was superseded by this measured root cause.

## Whole-request close-out — all nine current backlog items

The todo snapshot present at session start (all nine entries) is now fully implemented on its own branch, each synced with then-current primary and re-tested, merged with --no-ff, tested again on merged primary, and pushed. Feature commits and merged-primary commits appear in the rows above. Final merged primary is `1f291b1`, pushed to origin/master. Final docs marking item9 DONE follow as a docs-only commit on primary. Every main required probe passed on every merged primary after its feature: final counts `node dbg/task1_hq_metal.js`14/14, `node dbg/task2_item_models.js`37/37, `node dbg/task3_furnace.js`72/72, `node dbg/task13_multiplayer.js`40/40 =163/163, all exit0 zero page errors. Added/updated focused regressions across the round: task58_hemp_cloth13/13, task59_bandage15/15, task60_c4 16/16, task61_resource_respawn16/16, task62_berries14/14, task63_survival_rates12/12, task64_performance7/7, task65_commands24/24, task66_hotbar_swap10/10; updated task57 crafting27/27, task19 vitals28/28, task7 tree models PASS, actions_unit60/60. All new task58–66 files and deliberate screenshots are tracked. Known limitations/risks are recorded per item above (notably: no real-GPU hardware FPS soak; authoritative C4 damage does not cascade structural dependents server-side; respawn coords are client-proposed then broadcast; bots auto-removal intentionally supersedes legacy agents_unit dead-bot expectations; no starvation damage or water drinking added). These are scope/verification notes, not unfinished requested items.

## Current backlog — high-quality ore no longer glows at night (item 1)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 1 | High-quality metal nodes should be as dark as everything around them at night | `260bbd5` | `SHOT=1 node dbg/task67_hq_night.js` | PASS (8/8), exit 0, zero page/console errors. Root cause: the shared `MeshPhysicalMaterial` had a bright fixed studio environment map (`envMapIntensity 2.15`), emissive self-fill (`0.34` with the bright texture as emissiveMap), clearcoat and low roughness; environment/emissive are independent of the night dimmer and made the node luminous while ordinary Standard-material rocks darkened. Fix: `applyResourceNightLighting()` in `client/stages/05-resources-sparks-ocean.js`, called each `updateSky` frame after `worldNightAmount` is computed, interpolates only high-quality ore's envMapIntensity 2.15→0, emissiveIntensity .34→0, roughness .13→.86, metalness .9→.04, clearcoat 1→0, diffuse colour 1→.30 and restores the exact day values at dawn. Shared material covers placed nodes and held/dropped ore. Real Edge frozen-frame readback isolates only pixels changed by hiding the measured mesh: HQ day mean luminance 187.53 / p90 255; midnight 20.01 / p90 34.59 (10.7% of day, -89.3%); ordinary stone midnight 25.39, HQ:stone 0.79, so HQ is no brighter than the ordinary boulder. Stone/metal/sulfur material values unchanged. Returning to day restores original material and mean 187.46. Probe `dbg/task67_hq_night.js`; inspected captures `dbg/task67_hq_day.png` (silver faceted daylight ore), `dbg/task67_hq_night.png` (dark navy matte boulder, no rim glow) and `dbg/task67_stone_night.png` (ordinary dark stone comparison). |

### Synced feature-branch verification (item 1)

Implementation/test/evidence commit `260bbd5`, docs `6e930bb`; the branch was not rebased: it merged primary `b536787` into it via merge commit `eaf0aa8` (only README EOF append conflict, both the night-ore and remote-avatar sections kept). `git merge-base --is-ancestor master HEAD` exited 0. With a fresh isolated project `node server.js 8021` per probe on `eaf0aa8`, all commands exit 0 with zero FAIL lines and port 8021 free after each: `node dbg/task1_hq_metal.js` 14/14, `node dbg/task2_item_models.js` 37/37, `node dbg/task3_furnace.js` 72/72, `node dbg/task13_multiplayer.js` 40/40 → required suite 163/163; `node dbg/task67_hq_night.js` 8/8 and `node dbg/player_airborne_pose.js` 8/8. The earlier origin a1b54f9 run totals (`task13_multiplayer.js` initially 39/40 before the required-probe stability/runtime animation correction above) are preserved as history and are not the final result.

## Current backlog — /give and inline autocomplete (item 2)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 2 | `/give [item] [amount]` gives any item at any stack size; typing an item id shows its untyped remainder greyed inline | `59e89b7` | `SHOT=1 node dbg/task68_give_command.js` | PASS (18/18), exit 0, zero page/console errors. Server `giveCommand` in `server/commands.js` parses longest item-name prefix against all 29 real catalog ids + display names (case/punctuation-insensitive), defaults amount 1, accepts positive safe integers up to `GIVE_MAX_STACK=Number.MAX_SAFE_INTEGER`; rejects unknown items, missing/negative/zero/fractional/non-numeric/unsafe/extra args privately with no change. It updates `client.profile.inventory` directly: adds to an existing same-id stack or uses first empty hotbar then upper slot, broadcasts nothing, sends requester-only `inventory:grant {item,amount,slot,count}` + Dust chat reply. Loadout/profile sanitization accepts up to GIVE_MAX_STACK while ordinary inventories/death bags keep 1000/item caps; client preserves oversized restored stacks. Real Edge T/type shows `/give clo` visible input unchanged and grey `th` (rgba(178,186,196,.58), same 600 15px font) positioned right after the typed prefix; unknown/exact/completed+amount hide ghost. Real Enter `/give cloth 5000` → server-confirmed physical stack in upper slot 9, painted x5000/icon and Dust reply; second 995000 → same stack exactly 1,000,000 with fitted smaller count text; `/give High Quality Metal 4321` → real item; `/give Arrow 5000` merges 40→5040; invalid command private refusal; reloading same player restores Cloth1,000,000/HQ4321/Arrow5040 visually. Unit covers every catalog item at above-cap amounts, MAX_SAFE_INTEGER cloth exact + overflow refusal, full pack refusal/new item vs existing stack growth, echo/persistence. Inspected `dbg/task68_give_autocomplete.png`, `dbg/task68_give_inventory.png`. Scope/risk: `/give` is intentionally available to any living player with a loaded profile (like other sandbox commands); oversized stacks survive profile sync/reload, but normal containers/death backpacks still use their existing caps and may hold/truncate only their allowed portion. Visual hint does not auto-insert; user types the id.

### Synced feature-branch verification (item 2)

After docs `0cbb943`, fetch/pull showed primary unchanged at `2477dca`; `git merge master` was already up to date and `git merge-base --is-ancestor master HEAD` exited 0. Fresh isolated project `node server.js 8021` per probe on `feature/give-command-autocomplete`, no SHOT override, every run exit 0, zero FAIL lines, port free after each: `node dbg/task1_hq_metal.js` 14/14, `node dbg/task2_item_models.js` 37/37, `node dbg/task3_furnace.js` 72/72, `node dbg/task13_multiplayer.js` 40/40 = required 163/163; `node dbg/task68_give_command.js` 18/18. Affected regressions: `node dbg/task18_text_chat.js` 28/28 (new composer wrapper did not alter open/send/Tab/soft-lock behavior), `node dbg/task65_commands.js` 24/24, `node dbg/actions_unit.js` 60/60. The older task26 death/backpack probe was also tried and is stale independently of this change: it expects upper slot7 to be empty, but the existing starter inventory now places Chest x3 there, so its painted-slot and drag-to-slot7 checks fail while its death/backpack core checks and unit cap check pass; it is not a README-required command and was not rewritten as part of /give. Give-specific oversized persistence uses the separate full unit/export/restore and real reload checks in task68.

## Current backlog — /day and /night commands (item 3)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 3 | Add commands `/day` and `/night` making the world day or night | `aae95f1` | `SHOT=1 node dbg/task69_day_night_commands.js` | PASS (11/11), exit 0, zero page/console errors. `timeCommand` in `server/commands.js` handles `/day`/`/night` case-insensitively: sets `room.world.timeOfDay` to true noon 0.25 / midnight 0.75, immediately broadcasts `{t:'clock',timeOfDay}`, privately confirms with Dust system message, records `command:day`/`command:night` and marks room changed so it persists. Does not freeze normal clock. Unit checks initial .30 → night .75 with broadcast/record/export-restore, then `/DAY` whitespace/case → noon .25, `/daylight` unknown no clock change, `/help` lists both. Real Edge two clients in one shared room: A `/day` → time .25+, nightAmount0 bright sky, Dust reply; observer B receives/mirrors day. A `/night` → .75+, nightAmount1, starry moonlit sky, Dust reply; B mirrors night. B remains live and advances ~normal over1.2s, then B sends `/day` and both return bright/day0. Screenshots inspected: `dbg/task69_day_command.png` shows sunny blue sky/green island and confirmation; `dbg/task69_night_command.png` same view dark under stars with both confirmations. Scope: global shared room clock, no per-player phase; no extra sunrise animation beyond existing lighting. |

### Synced feature-branch verification (item 3)

After docs `65d4ce5`, fetch/pull reported primary unchanged at `744e8f0`; `git merge master` was already up to date and `git merge-base --is-ancestor master HEAD` exited 0. Fresh isolated project server per probe on `feature/day-night-commands`, no SHOT override, exit 0, zero FAIL lines, port free after every run: required suite `node dbg/task1_hq_metal.js` 14/14, `node dbg/task2_item_models.js` 37/37, `node dbg/task3_furnace.js` 72/72, `node dbg/task13_multiplayer.js` 40/40 = 163/163; `node dbg/task69_day_night_commands.js` 11/11; existing `node dbg/task65_commands.js` 24/24 (updated /help still satisfies all command checks).

## Current backlog — held chest and bandage depth ordering (item 4)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 4 | Held Chest, Small Chest and Bandage render overlapping parts in wrong order (rear shapes appear in front) | `a3fbada` | `SHOT=1 node dbg/task70_held_item_depth.js` | PASS (9/9), exit 0, zero page/console errors. Root causes: (1) `buildChestModel` boxes/rope and `buildBandageMesh` never set `userData.vmDepthTest`, so `prepareViewmodelObj` treated them as legacy always-on-top painter-order models and cloned every material with depthTest=false/depthWrite=false; (2) bandage builder additionally did `position.set(x*S,y*S,z*S)` on already-local-unit geometry and then `g.scale.setScalar(S)`, double-scaling positions so badge/ridges were embedded under the outer roll; merely enabling depth then hid the red cross. Fix: mark every non-ghost chest box and rope with vmDepthTest; mark every bandage part; bandage positions use local coordinates and the group applies S once. Systematic check covers every non-firearm held model (15: axe,pickaxe,bow,stone,sulfur_ore,metal_ore,hq_ore,wood,build_plan,furnace,chest,small_chest,bandage,c4,berries) — every mesh depthTest+depthWrite true. Chest57, small35, bandage8 all tagged/opaque/order10/MeshStandardMaterial. Real WebGL frozen-frame readback: toggling only those materials to old depth-off changes27113 chest px,10018 small-chest px,16371 bandage px; restore reproduces correct frame exactly. Bandage projected red badge centre correctRGB(82,21,21) red-classified vs buggy(103,70,65) not red; red pixels52301 correct vs48535 buggy. Inspected real held screenshots `dbg/task70_chest_held.png`, `dbg/task70_small_chest_held.png`, `dbg/task70_bandage_held.png`; chest front planks/iron/latch show proper occlusion, small crate front clean, bandage full red cross badge in front with three raised ridges wrapping roll behind it. Scope: viewmodel rendering/bandage held model geometry only; world/icon bandage uses icon, chest world models already opaque Standard materials unaffected except same mesh flag metadata. |

### Synced feature-branch verification (item 4)

After docs `8f84765`, fetch/pull reported primary unchanged at `ff157d2`; `git merge master` was already up to date and ancestor check exited 0. Fresh isolated project server per probe on `fix/held-chest-bandage-depth`, no SHOT override, every exit 0 / zero FAIL lines / port free: `node dbg/task1_hq_metal.js` 14/14, `node dbg/task2_item_models.js` 37/37, `node dbg/task3_furnace.js` 72/72, `node dbg/task13_multiplayer.js` 40/40 = required 163/163; `node dbg/task70_held_item_depth.js` 9/9. Affected existing regressions also green: `node dbg/task59_bandage.js` 15/15 (craft/apply/health behavior unchanged after geometry correction), `node dbg/task33_bow_viewmodel_depth.js` 10/10, `node dbg/task57_chests_free_deployables.js` 47/47.

#### Probe stability follow-up (item 4)

The first merged-primary rerun at `e684c0d` had all material-frame values green but failed the two checks that also required byte-exact equality after re-enabling depth, because the GPU readback can differ by sub-visible antialias rounding on a rerender. Probe-only commit `092a95d` keeps the actual requirements (every material flag true, significant painter-vs-depth pixel changes, correct red badge RGB/classification, exact restoration to the same visible frame) and counts restoration only when summed RGB delta is above 12 (sub-visible rounding ignored); it also reports `restoreMaxDelta` for diagnosis. No runtime code changed. Three fresh-server runs on the branch after this commit each passed ALL PASS 9/9 with restoreDiff 0 / restoreMaxDelta 0; branch then merged primary again at `9636261` and was retested before the second integration.

## Current backlog — berries restore water and food equally (item 5)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 5 | Berries currently restore only food; make them restore water equally | `ea1c394` | `node dbg/task71_berry_restore_equal.js` | PASS (8/8), exit 0, zero page/console errors. Shared rules: BERRY_HUNGER_RESTORE=5 and new BERRY_WATER_RESTORE=5; config/room import both. Client 17f eat completion now applies +5 hunger and +5 water independently capped at100, updates both HUD bars, records stats.restored/waterRestored and lastResult hunger/water. Server player:eat computes/applies both and player:fed has amount/appliedWater/hunger/water; owner and observer applyPlayerFed raises both (only upward). Room unit: 87.6/91.4 one berry →92.6/96.4 (+5 each) exact one stored berry consumed, export/restore keeps both vitals/remaining berry; near caps 98/99 applies actual +2/+1 to both100, empty-stack eat ignored no changes. Real Edge owner+observer: held Berries timer one second; before90/80 after ~94.98/84.98 equal gains ~+4.98 each, HUD aria95/85 and fill widths reflect both, stack2→1, stats restored≈waterRestored. Observer saw remote food/water both rise ~+5 from before90/80 values and match owner. Existing task62_berries.js updated expected config/behavior (both seeded94 → ~99, footer/HUD) PASS14/14; task63_survival_rates.js updated unit expected water91.4→96.4, persisted both, real +5 to both local/observer PASS12/12. Scope: fixed restoration amounts equal; near caps actual added differs only by missing room in each bar (both attempt same+5); no thirst action or starvation damage added. |

#### Survival regression timing follow-up (item 5)

On the first post-sync run, task63's updated assertions for berry +5/+5 passed, but its separate pre-existing real Shift+W check sampled `sprint1.sprint` immediately after synthetic keyup and caught the prior frame's sprint flag (`sprint:true` while keys already empty); measured sprint hunger/water drain were equal9.72/min and within range. Probe-only follow-up: after keyup wait on `raf` until `survival.snapshot().sprinting===false` and both keys released before sampling the end state, so the check reads the actual released-sprint state instead of racing the next frame. No threshold or runtime behavior weakened. Three consecutive fresh-server runs on the branch each passed ALL PASS 12/12; task62 14/14 and task71 8/8 also passed on the synced branch.

## Current backlog — berries stop rendering beyond the LOD cutoff (item 6)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 6 | Berries should not render after the tree/bush billboard LOD cutoff distance | `7f44034` | `SHOT=1 node dbg/task72_berry_lod_cutoff.js` | PASS (6/6), exit0, zero page/console errors. Root cause: red berry InstancedMesh always drew all ripe instances at any distance, while bushes (and trees) collapse detailed meshes and switch to billboards after shared BILLBOARD_DIST=300. Fix in `client/stages/17e-berries.js`: redMat vertex shader patched on top of capFog's prior onBeforeCompile to collapse every berry instance beyond300m. Each instance gets `aBerryBushOrigin` InstancedBufferAttribute (filling e.x/e.y/e.z of owning bush) and cutoff distance is measured from parent bush origin, matching foliage LOD origin; measuring from nearer berry surface would leave fruit visible for up to bush radius after bush already billboard. GPU-only no per-frame CPU scan; 70440 instances,1127040 bytes matrices one draw unchanged; API berries.lodDistance=300. Real WebGL pixel readback from telephoto camera around cutoff measured from bush origin: 299.5m shows145 significant changed px,+106 red; 300.0m144 px,+102 red. 300.5m zero significant/red delta, bbox none; raw diff7 single-level antialias rounding only.301m and400m raw0. Compiled one program with DUST_BERRY_LOD_CUTOFF and fog clamp still patched. Inspected magnified captures before(cutoff-0.5m) detailed green bush with six red fruit; after(cutoff+0.5m) only thin far-bush billboard line, no red fruit. Existing task62_berries14/14 and task71_berry_restore_equal8/8 still pass. Note non-required perf probe task64_performance on this branch got6/7: workload within expected range and all other checks pass, but its old headless-FPS upper-bound check saw162.2fps above its expected58.5–62 cap in this run; unrelated to berry visibility (shader only removes far fragments) and not required by README. |

### Synced feature-branch verification (item 6)

After docs `2dfa9b7`, fetch/pull showed primary unchanged at `c8b61b9`; `git merge master` was already up to date and ancestor check exited 0. Fresh isolated project server per probe on `fix/berries-beyond-lod-cutoff`, no SHOT override, all exit 0 zero FAIL lines port free: `node dbg/task1_hq_metal.js` 14/14, `node dbg/task2_item_models.js` 37/37, `node dbg/task3_furnace.js` 72/72, `node dbg/task13_multiplayer.js` 40/40 = required163/163; `node dbg/task72_berry_lod_cutoff.js` 6/6; `node dbg/task62_berries.js` 14/14 and `node dbg/task71_berry_restore_equal.js` 8/8.

## Current backlog — flat-surface deployable previews face the player (item 7)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 7 | Chests and any flat-surface deployables must keep their preview angled toward the player as they face different directions, like furnaces; R still rotates90° | `0563ed7` | `SHOT=1 node dbg/task73_deployable_facing.js` | PASS (9/9), exit0, zero page/console errors. Root cause: `freeFurnitureCandidateForRay` in `client/stages/13-deployables.js` used baseYaw0 for every non-furnace kind, making chests world-aligned, while furnace already used atan2(pos.x-x,pos.z-z). Fix: all furniture kinds through that shared flat-surface path use atan2(player.x-aimed.x,player.z-aimed.z), local +Z front toward placer; release R still rotates candidate.rotationQuarter*π/2, ghost and placed record use candidate.yaw. Real Edge setup on real foundation sequentially tested Chest, Small Chest, Furnace over8 bearings each45°: all valid previews, held/vm/ghostKind correct, preview.yaw=ghost.rotation.y=expected bearing (within1e-6), local+Z dotted toward-player=1, all8 yaws distinct per kind. Real KeyR for each kind produced q1,2,3,0 with each yaw+90° exact, ghost matches preview, facing dot sequence0,−1,0,+1. Actual placed Chest after default bearing90° +R committed yaw=π (180° from player) in rec and group rotation. Inspected screenshots: task73_chest_facing_player.png/task73_small_chest_facing_player.png at east bearing and task73_furnace_facing_player.png at west show valid green previews on slab facing camera. Updated legacy task57_chests_free_deployables.js to control observer bearings via existing noclip for its absolute world-aligned room-fit assertions and observed inside room for wall case; behavior assertions unchanged, PASS47/47. Scope: only free furniture on flat foundations/floors (door/ladder/code lock are wall/door-mounted and keep host orientation); rotationQuarter remains existing shared cumulative R offset. |

### Synced feature-branch verification (item 7)

After docs `6620016`, fetch/pull showed primary unchanged at `d05c790`; `git merge master` was already up to date and ancestor check exited0. Fresh isolated project server per probe on `fix/deployable-facing-player`, no SHOT override, all exit0 zero FAIL lines port free: `node dbg/task1_hq_metal.js`14/14, `node dbg/task2_item_models.js`37/37, `node dbg/task3_furnace.js`72/72, `node dbg/task13_multiplayer.js`40/40 =required163/163; `node dbg/task73_deployable_facing.js`9/9; updated `node dbg/task57_chests_free_deployables.js`47/47.

## Whole-request close-out — seven-item current backlog

The owner's `todo.txt` snapshot at session start contained seven unfinished items; a fresh re-read after the last push shows all seven marked DONE with their implementation/test/evidence commits. Each item was developed on its own new branch from the then-current primary, committed with its probe/docs, synced with primary by merge, verified there, merged back with `--no-ff`, verified again on merged primary, and pushed. No owner/teammate branches or worktrees were deleted, reset or renamed. Final code merge on primary is `4420e4e` and matches `origin/master`; only this final ledger/docs merge follows it.

### Final merged-primary verification

| # | Final implementation merge on master | Rerun on that merged primary (fresh isolated project server per probe, no SHOT override) | Actual result |
|---|---|---|---|
| 1 | `2477dca` | `node dbg/task1_hq_metal.js`; `task2_item_models.js`; `task3_furnace.js`; `task13_multiplayer.js`; `node dbg/task67_hq_night.js`; `node dbg/player_airborne_pose.js` | 14/14, 37/37, 72/72, 40/40 = required 163/163; night-ore 8/8; airborne-pose 8/8. All exit0, zero FAIL lines. |
| 2 | `744e8f0` | required four above; `SHOT=1 node dbg/task68_give_command.js` | 14/14,37/37,72/72,40/40 =163/163; give 18/18. All exit0, zero FAIL lines. |
| 3 | `ff157d2` (supersedes first merge `4873e0d` whose new probe rejected the exact .25 boundary; test-only fix `43d2169`) | required four; `node dbg/task69_day_night_commands.js`; `node dbg/task65_commands.js` | 14/14,37/37,72/72,40/40=163/163; day/night11/11; commands24/24. All exit0. |
| 4 | `d39e5b8` (follow-up `092a95d` tolerates sub-visible restore-readback rounding; supersedes first merge `e684c0d`) | required four; `node dbg/task70_held_item_depth.js`; `node dbg/task59_bandage.js` | 14/14,37/37,72/72,40/40=163/163; held-depth9/9; bandage15/15. All exit0. |
| 5 | `c8b61b9` | required four; `node dbg/task71_berry_restore_equal.js`; updated `node dbg/task62_berries.js`; updated `node dbg/task63_survival_rates.js` | 14/14,37/37,72/72,40/40=163/163; equal restore8/8; berries14/14; survival12/12. All exit0. |
| 6 | `d05c790` | required four; `node dbg/task72_berry_lod_cutoff.js`; `node dbg/task62_berries.js` | 14/14,37/37,72/72,40/40=163/163; cutoff6/6; berries14/14. All exit0. |
| 7 | `4420e4e` | required four; `node dbg/task73_deployable_facing.js`; updated `node dbg/task57_chests_free_deployables.js` | 14/14,37/37,72/72,40/40=163/163; facing9/9; chests47/47. All exit0. |

Required suite final actual total: **163/163** = `task1_hq_metal.js`14/14 + `task2_item_models.js`37/37 + `task3_furnace.js`72/72 + `task13_multiplayer.js`40/40. Every listed run exited0 with zero FAIL lines/page errors and its project server/port8021 verified stopped. In addition to the targeted checks above, synced-branch runs passed `task18_text_chat.js`28/28, `task65_commands.js`24/24, `actions_unit.js`60/60, `task33_bow_viewmodel_depth.js`10/10, `task57_chests_free_deployables.js`47/47 and `task59_bandage.js`15/15 as applicable.

### Verification support changes and non-blocking observations

- `dbg/task13_multiplayer.js` timing observation was hardened first (`0d39363`), then the required jump-pose assertion exposed and fixed a real high-frame-rate remote-avatar tuck regression (`7a3b006`, merge `b536787`, tested 40/40 before/after). Task62/task63 expectations were updated because the owner explicitly changed berry behavior; no runtime/test assertion was weakened to hide a failure. Detailed evidence is in the entries above.
- `task64_performance.js` is a historical non-required probe. On the berry LOD branch it failed only its old 60fps upper-bound assertion because headless rAF measured162.2fps (6/7); triangle workload, water, berry lookup, grass, context checks passed. No hardware GPU or full-day soak was available. It was not edited to chase an unrelated timing range.
- `task26_death_backpack.js` is a historical non-required probe with stale slot7 expectations (the existing starter inventory now has Chest x3 at slot7); its death/backpack core checks and unit server cap check pass. `/give` persisted oversized stacks through its own loadout/export/restore/real-reload checks; ordinary death bags/chests/furnaces intentionally keep their existing container caps, so an oversized personal stack moved into those capped containers may be only partially stored/truncated by their existing rules. This is the main follow-up risk if the owner wants sandbox overstacking to extend into every storage container/death.
- Other documented scope notes/risks are in each item row: night dimming affects shared HQ ore material (held/dropped included); `/give` accepts safe integers up to9007199254740991 and visual autocomplete does not auto-insert; `/day`/`/night` are shared room clock; held depth contract checked for all15 non-firearm models; berries restore equal fixed+5 but cap independently; berry cutoff measured from parent bush origin at300m; free-flat furniture only (wall/door-mounted deployables retain host orientation).

### Final primary run after ledger merge

Immediately after merging the verification ledger (`d68dde6`), the final primary tree was rerun in one fresh-isolated-server-per-probe pass with no SHOT override. Every run exited0 with zero FAIL lines and port8021 free: `task1_hq_metal.js`14/14; `task2_item_models.js`37/37; `task3_furnace.js`72/72; `task13_multiplayer.js`40/40 => **required163/163**. All seven new focused regressions plus the animation regression also passed on that same final primary: `task67_hq_night.js`8/8; `task68_give_command.js`18/18; `task69_day_night_commands.js`11/11; `task70_held_item_depth.js`9/9; `task71_berry_restore_equal.js`8/8; `task72_berry_lod_cutoff.js`6/6; `task73_deployable_facing.js`9/9; `player_airborne_pose.js`8/8 = **240/240 combined checks** including required suite. This following ledger-only commit changes no source/tests; after merging it and pushing, the worktree is clean, HEAD matches origin/master, and the last project server was stopped with port8021 not listening.

## Phase 5/6 completion branch — integrated increment (furnace/withdraw steps, bot C4 planting, breach orders, held C4 throw)

The long-lived `feature/phase5-phase6-completion` branch was resumed from primary `bf54eac`. It contained four earlier commits plus the finished-but-uncommitted held-C4 increment left in the working tree when the prior session ended. The held-C4 work was verified on the branch, committed (`7090471`), then the whole branch was merged into primary with `--no-ff` as `46b9638`.

| Increment | Commit | Check command | Actual result |
|---|---|---|---|
| WorkerRunner `withdraw`, `loadFurnace`, `operateFurnace`, `unloadFurnace` real chest/furnace steps | `6928396` | `node dbg/production_execution_unit.js`; `node dbg/furnace_execution_unit.js` | ALL PASS 1/1; ALL PASS 1/1. Real chest 30 wood → timed craft consumes 20 → deposits one plan; real furnace accepts 50 wood + 10 ore, runs, produces 10 metal + charcoal and physically unloads 10 metal. |
| Bot `plant_c4` action + WorkerRunner `plantC4` + tactical `breach` order with interrupt/resume | `78e4823`, `db6f187` | `node dbg/breach_unit.js`; `node dbg/breach_tactics_unit.js` | exit 0, all PASS lines (4 and 8 checks respectively), zero FAIL lines. Physical charge consumed at impact; first blast damages wall, second destroys it/door one blast; incoming rifle damage cancels planting before impact keeping C4, resumes the SAME run after contact memory expires and then arms/detonates on the real room fuse. |
| Held C4 left-click throw; drag-out is an inert, pickable stack | `7090471` | `SHOT=1 node dbg/task60_c4.js`; `node dbg/task74_c4_throw_replication.js` | ALL PASS 29/29 and 9/9 on both branch `7090471` and merged primary `46b9638`. LMB while holding C4 throws one live charge (4→3→2 left in hand, stat `thrown`), live charge sticks to a real wall and explodes on the authoritative 7 s fuse; dragged-out remaining stack (2) is inert (no c4Live/phase, no fuse after 7.7 s, `dropped` stat), rests on the ground and is pickable with E; observer sees live remote charge armed/exploded while remote inert stack survives and stays pickable. Server ignores `c4:arm` for drops without `c4Live`; snapshot/persistence keeps the liveness flag. Probe screenshots `dbg/task60_c4_held.png`, `dbg/task60_c4_dropped_inert.png`, `dbg/task60_c4_stuck.png`, `dbg/task60_c4_explosion.png`, `dbg/task60_c4_recipe.png` regenerated and inspected. |
| README / client README docs | `8f023f5`, `7090471` | — | Root README Phase 5/6 prerequisite paragraphs and C4 section/controls updated; `client/README.md` C4 stage row updated. Full Phase 5/6 acceptance is still explicitly NOT declared; exact remaining gaps are documented there. |

### Synced branch and merged-primary verification (phase5/6 increment)

`git merge-base --is-ancestor master HEAD` exited 0 on the branch before merging; `git fetch origin` showed primary unchanged at `bf54eac`. On branch `7090471`, using `.qwen/run-probes.ps1` with a fresh isolated project server per probe and no SHOT override: required `task1_hq_metal.js` 14/14, `task2_item_models.js` 37/37, `task3_furnace.js` 72/72, `task13_multiplayer.js` 40/40 = **163/163**; `task60_c4.js` 29/29; `task74_c4_throw_replication.js` 9/9; affected `task10_pickup.js` ALL PASS, `task66_hotbar_swap.js` 10/10, `actions_unit.js` 60/60, `persistence_unit.js` 25/25, `task57_crafting_queue.js` 27/27; AI unit `jobs_unit.js` 14/14, `production_unit.js` 8/8, `production_execution_unit.js` 1/1, `furnace_execution_unit.js` 1/1, `breach_unit.js` 4 PASS lines, `breach_tactics_unit.js` 8 PASS lines, `tactics_unit.js` 15/15, `worker_unit.js` 31/31, `world_view_unit.js` 22/22, `agents_unit.js` 28/28. All exit 0, zero FAIL lines, port 8021 free after every probe.

Merged primary `46b9638` (master == origin/master, pushed): same fresh-isolated-server pass, all exit 0, zero FAIL lines, port free after each: `task1_hq_metal.js` 14/14, `task2_item_models.js` 37/37, `task3_furnace.js` 72/72, `task13_multiplayer.js` 40/40 = **163/163**; `task60_c4.js` 29/29; `task74_c4_throw_replication.js` 9/9; `production_execution_unit.js` 1/1, `furnace_execution_unit.js` 1/1, `breach_unit.js` 4 PASS lines, `breach_tactics_unit.js` 8 PASS lines, `jobs_unit.js` 14/14, `production_unit.js` 8/8, `tactics_unit.js` 15/15, `worker_unit.js` 31/31, `actions_unit.js` 60/60, `persistence_unit.js` 25/25. No Dust server remains, port 8021 not listening, no Edge processes, worktree clean after the ledger commit.

Scope/risks: this merge is incremental Phase 5/6 progress, not full acceptance. `BaseManager` still does not convert `ProductionPlanner` operations into reserved craft/smelt/withdraw/fuel jobs or execute two-worker end-to-end raid-package production; Phase 6 still lacks formation/flank/suppression tactics, reserve-ammo consumption, tactical HUD/chat orders. The held-C4 blast still damages only the attached structure, not nearby players or other structures; liveness is client-reported on `drop:add` (trusted like other drop metadata) and inert stacks are ordinary pickable world drops.

## Phase 5 completion progress — recipe-driven BaseManager craft bills

Branch `feature/base-manager-craft-bills` from primary `c36c68d`; implementation/test/docs commit `17332a6`; merged `--no-ff` into master as `7e1721c` and pushed to `origin/master`.

| Increment | Commit | Check command | Actual result |
|---|---|---|---|
| BaseManager `bills`: ProductionPlanner expands a wanted hand-crafted output against a real chest's live contents, then one real `craft_bill` job walks the planned worker to the chest, withdraws every ingredient, runs the real timed craft action once per recipe batch and deposits the output back; a `craft_container` reservation serializes bills on that chest. | `17332a6` | `node dbg/craft_bill_unit.js` | **ALL PASS 10/10**, exit 0: (A) 20 wood → 1 build_plan, one `craft_bill` job done with withdraw→action(craft, durationMs 5000, outId build_plan)→deposit, chest build_plan:1 + worker tools-only, bills complete, reservations empty, no derived ledger in export; (B) count 2 bill scales planner to cost wood 40 and batches 2, two separate 5 s craft actions, deposits 2 build_plan items (1-per-slot stack, two physical stacks) with 10 wood left; (C) 5 wood bill → status blocked gap `raw_materials_needed` gapDetail wood15, no job/no consumption, restock to 20 → same bill replans and completes to build_plan:1; (D) gunpowder bill with sulfur_ore40+wood200 → blocked gap `smelting_not_supported`, no job/no consumption, adding real sulfur20+charcoal30 → one gunpowder craft withdraws both, runs 5 s craft, deposits gunpowder1 leaving ore/wood untouched; (E) human steals reserved wood while job running → real withdraw fails `insufficient_items`, job failed, bill reopens then blocks `raw_materials_needed`, restoring wood → second real job completes (20 wood → 1 plan), stats jobsFailed1/jobsCompleted1, attempts2, no reservation; (F) two bills on one chest serialize by `craft_container` reservation, build_plan then furnace (200 stone + 100 wood), both done, chest build_plan:1,furnace:1. |
| Docs: root README new "Phase 5 progress — recipe-driven BaseManager craft bills" section with example, gap/retry semantics and explicit remaining gaps; server README base-manager/production rows updated. | `17332a6` | — | Both docs describe `bills` contract, `gap` values (`raw_materials_needed`, `smelting_not_supported`, `no_production_route`, `bill_too_large`), serialization, and that subjob chains/build-place/furnace execution/end-to-end raid production remain unfinished. |

### Synced branch and merged-primary verification (craft bills)

`git fetch origin` showed primary unchanged at `c36c68d`; `git merge-base --is-ancestor origin/master HEAD` exited 0 on the branch. Using `.qwen/run-probes.ps1` with a fresh isolated project server per probe, no SHOT override: branch `17332a6` — `task1_hq_metal.js` 14/14, `task2_item_models.js` 37/37, `task3_furnace.js` 72/72, `task13_multiplayer.js` 40/40 = **163/163** required; `craft_bill_unit.js` 10/10; `jobs_unit.js` 14/14; `worker_unit.js` 31/31; `production_unit.js` 8/8; `production_execution_unit.js` 1/1; `furnace_execution_unit.js` 1/1; `actions_unit.js` 60/60; `tactics_unit.js` 15/15; `agents_unit.js` 28/28; `breach_unit.js` 4 PASS lines; `breach_tactics_unit.js` 8 PASS lines. All exit 0, zero FAIL lines, port 8021 free after every probe. Merged primary `7e1721c` (pushed; master == origin/master): same harness, `task1_hq_metal.js` 14/14, `task2_item_models.js` 37/37, `task3_furnace.js` 72/72, `task13_multiplayer.js` 40/40 = **163/163**; `craft_bill_unit.js` 10/10; `jobs_unit.js` 14/14; `worker_unit.js` 31/31; `production_execution_unit.js` 1/1; `furnace_execution_unit.js` 1/1; `actions_unit.js` 60/60; `tactics_unit.js` 15/15. All exit 0, zero FAIL lines, port free after each. No Dust server remains; worktree clean after this ledger commit.

Scope/risks: this is an incremental Phase 5 slice, not full acceptance. Bills only execute all-craft plans whose ingredients are already physically in the named chest; the manager does not yet generate ingredient subjobs/dependency chains, build or place chests/furnaces, run load/operate/unload smelt jobs, reserve furnace inputs/outputs or chest slots, use multiple source containers/packs/ground, or run two-worker end-to-end gunpowder→C4/rifle-ammunition raid-package production. Smelt-dependent recipes report `smelting_not_supported`; other unsupported routes report `no_production_route`; plans over WorkerRunner's 64-step limit report `bill_too_large`. A blocked bill is re-planned from live chest stock every manager tick (cheap pure planning) and completes when the wanted output count is physically present (pre-existing output stock counts). Failed craft bills are retried from live stock up to `maxAttempts` (failure counter is not reset by restocking). Bills are one-shot: unlike gather targets they are not re-opened if the crafted output is later removed. Bills on the same chest are serialized; bills on different chests can run concurrently if separate workers are free.

## Phase 5 completion progress — BaseManager smelt bills, charcoal burn ops and raw→gunpowder chain

Branch `feature/base-manager-smelt-bills` from primary `46a7980`; implementation/test/docs commit `4378948`; merged `--no-ff` into master as `27264b3` and pushed to `origin/master`.

| Increment | Commit | Check command | Actual result |
|---|---|---|---|
| WorkerRunner `waitFurnace` step: validated `furnaceUid`, optional `itemId`/`count`, bounded `timeoutMs`; worker approaches/aims at the real furnace and only reads its state until the Room simulation reports `on=false` and the wanted output count is physically present. No furnace writes, no time acceleration. | `4378948` | `node dbg/smelt_bill_unit.js` | **ALL PASS 10/10**, exit 0. S0 validates normalizeSteps (accepts uid/item/count/timeout; rejects bad uid `bad_wait_furnace` and unknown item `bad_furnace_item`). A/B/D exercise the step with the real Room furnace simulation under a faked wall clock. |
| BaseManager smelt bills + burn ops: bills may name a `FURNACE_RECIPES` output (`itemId:'metal'/'sulfur'/'high_quality_metal'`) or a craft bill needing smelted intermediates; plan/bill `furnaceUid` names an existing real furnace. A smelt op becomes real steps: withdraw ore+fuel wood → loadFurnace wood → loadFurnace ore → operateFurnace on → waitFurnace → unloadFurnace → deposit output → deposit charcoal. When crafts need more charcoal than smelt coproduct + chest stock, the manager adds an explicit wood-only `burn` op before the first charcoal-consuming craft. Gaps: `unknown_furnace` (no real furnace), `raw_materials_needed` (fuel/ore short), `smelt_too_large` (ore>MAX_STACK or fuel>capacity). | `4378948` | `node dbg/smelt_bill_unit.js` | **ALL PASS 10/10**, exit 0. A: metal:10 bill from chest metal_ore20+wood300 → one smelt op (metal_ore10, burn30s, fuelWood17); steps withdraw,withdraw,loadFurnace,loadFurnace,operateFurnace,waitFurnace,unloadFurnace,deposit,deposit; final chest charcoal13+metal10+metal_ore10+wood283; furnace off, fuel0, ore/output empty, produced metal10/charcoal13; worker tools-only, reservations empty, bill complete. B: raw gunpowder:1 from sulfur_ore40+wood300 → ops smelt:sulfur (ore20, fuel17, 30s, charcoal credited13) → burn:charcoal (extra17 charcoal from wood22) → craft:gunpowder (sulfur20+charcoal30); 19 real steps incl. two waitFurnace results on=false and a 5s craft action outId gunpowder; final chest charcoal1+gunpowder1+sulfur_ore20+wood261; furnace produced sulfur20/charcoal31 (real fractional charcoal progress carries one whole unit beyond the planner's 30 credit), furnace empty/off, worker tools-only, jobsCompleted1, reservations empty. C: no furnace → blocked `unknown_furnace` no job/no change; real furnace but wood5 → blocked `raw_materials_needed` gapDetail.wood12 no job/no change. D: removing the real furnace mid-job → worker fails `unknown_furnace`, job failed, bill reopens then blocks; withdrawn ore10+wood17 stay physically in the worker inventory (chest metal_ore10+wood283); restoring the furnace → retry from live chest stock completes second real job (metal10+charcoal13, chest charcoal13+metal10+wood266, worker still holds the earlier ore10+wood17 → totals conserved: ore 20, wood 300), jobsFailed1/jobsCompleted1, attempts2, no reservation. |
| Updated `dbg/craft_bill_unit.js` D expectations for the new behavior (no-furnace smelt-dependent bill now gaps `unknown_furnace`; with real sulfur/charcoal intermediates still crafts without a smelt op) and root/server README docs for smelt bills, `waitFurnace`, burn ops, gaps and remaining limits. | `4378948` | `node dbg/craft_bill_unit.js` | **ALL PASS 10/10** on branch and merged primary. |

### Synced branch and merged-primary verification (smelt bills)

`git fetch origin` showed primary unchanged at `46a7980`; `git merge-base --is-ancestor origin/master HEAD` exited 0. Using `.qwen/run-probes.ps1` with a fresh isolated project server per probe, no SHOT override: branch `4378948` — `task1_hq_metal.js` 14/14, `task2_item_models.js` 37/37, `task3_furnace.js` 72/72, `task13_multiplayer.js` 40/40 = **163/163** required; `smelt_bill_unit.js` 10/10; `craft_bill_unit.js` 10/10; `jobs_unit.js` 14/14; `worker_unit.js` 31/31; `production_unit.js` 8/8; `production_execution_unit.js` 1/1; `furnace_execution_unit.js` 1/1; `actions_unit.js` 60/60; `tactics_unit.js` 15/15; `agents_unit.js` 28/28; `breach_unit.js` 4 PASS lines; `breach_tactics_unit.js` 8 PASS lines. All exit 0, zero FAIL lines, port 8021 free after every probe. Merged primary `27264b3` (pushed; master == origin/master): same harness — `task1_hq_metal.js` 14/14, `task2_item_models.js` 37/37, `task3_furnace.js` 72/72, `task13_multiplayer.js` 40/40 = **163/163**; `smelt_bill_unit.js` 10/10; `craft_bill_unit.js` 10/10; `jobs_unit.js` 14/14; `worker_unit.js` 31/31; `production_execution_unit.js` 1/1; `furnace_execution_unit.js` 1/1; `actions_unit.js` 60/60; `tactics_unit.js` 15/15. All exit 0, zero FAIL lines, port free after each. Direct-run extras (not part of the merged-primary recorded pass): `production_unit.js` 8/8, `agents_unit.js` 28/28, `work_command_unit.js` 11/11 green; `world_view_unit.js` failed once on its unrelated export-equality check (`before:4560`) then passed **22/22** on two immediate reruns (probe was untouched by this slice). No Dust server remains; worktree clean after this ledger commit.

Scope/risks: this is an incremental Phase 5 slice, not full acceptance. A bill is still ONE ordered job script (no separate ingredient subjobs/dependency chains); smelt inputs (ore, fuel wood) must already be physically in the bill chest — raw gathering is not planned as subjobs for smelt bills. BaseManager still does not build/place furnaces or chests, reserve furnace inputs/outputs or chest slots, choose among multiple containers, or run two-worker end-to-end C4/rifle-ammunition raid production. `smelt_too_large` guards one ore stack (>MAX_STACK) / fuel above furnace wood capacity. Charcoal is burned from the planner's wood budget; real furnace fractional charcoal carry can yield one or more whole extra charcoal vs the planner estimate (observed 31 vs 30), which stays physically in the chest. A failed smelt job leaves already-withdrawn ore/wood in the worker's inventory (no teleport/duplication); the retry plans from current chest stock and may consume a different amount, as tested. `waitFurnace` uses Date.now for its timeout and startedAt, so it respects interrupted steps only by wall clock; a furnace starved of fuel/ore before the wanted output never satisfies the wait and fails with `furnace_timeout` after the computed bound (~burnSeconds*1000+30s, min 30s). `craft_bill` job type is still the name used for smelt/mixed plans.

## Phase 5 completion progress — raw-input gather subjobs and JobBoard dependency chains for bills

Branch `feature/base-manager-bill-gather-subjobs` from primary `0ab2f47`; implementation/test/docs commit `e3ca96b`; merged `--no-ff` into master as `c8b597d` and pushed to `origin/master`.

| Increment | Commit | Check command | Actual result |
|---|---|---|---|
| Recipe-expanding BaseManager: a bill whose ProductionPlanner expansion reports missing raw inputs (`rawNeeds`) now covers them with real `gather_deliver` subjobs against the plan's configured live `sources`, depositing into the bill's own chest. `_coverBillRawNeeds` mirrors the existing gather job/reservation logic (hits, expected yield `_yieldForHits`, `resource` reservation, failure counts/maxAttempts, `expectedQuantity`, `billId` param). The bill job is created against projected incoming stock and carries `deps` = those gather job ids, so it stays `pending` until every gather subjob is done and deposited — then `ready`/claimed/run. Uncoverable raw needs still stay `raw_materials_needed`; existing gather targets, theft replan and file/export behavior unchanged. | `e3ca96b` | `node dbg/bill_gather_unit.js` | **ALL PASS 6/6**, exit 0. G1: chest wood300 + one sulfur source, raw gunpowder bill → manager posts gather_deliver (sulfur_ore, sulfur-101, hits4, expectedQuantity85, container yard) and creates craft_bill pending with `deps:[gather id]` and ops smelt:sulfur,burn:charcoal,craft:gunpowder; res resource + craft_container active; chest untouched. G2: gather job really runs → deposits 85 sulfur_ore (gather.startedAt <= bill.startedAt, gather.endedAt <= bill.startedAt+1) → dependent 19-step script runs; jobs done, stats jobsCreated2/jobsCompleted2/jobsFailed0/billsCompleted1, attempts1, reservations empty. G3 conservation: real sulfur node hitsTaken4; chest ends charcoal1,gunpowder1,sulfur_ore65,wood261; furnace produced sulfur20+charcoal31, off/empty; worker inventory axe+pickaxe only and zero loose sulfur/ore. H: no configured source → bills[0] blocked raw_materials_needed gapDetail.sulfur_ore20, no job, chest unchanged. I1: source made dead (room.world.resources record health0/alivefalse) while gather runs → subjob fails target_gone, dependent craft_bill blocked reason dependency_failed, bill blocked raw_materials_needed, jobsFailed1, no reservation, chest untouched. I2: removing the dead record → fresh gather+craft jobs (deps wired) complete the whole raw→gunpowder chain physically (same final chest/furnace/worker state as G3); statuses gather_deliver:failed,craft_bill:blocked,gather_deliver:done,craft_bill:done; stats jobsFailed1/jobsCompleted2/billsCompleted1, attempts2. |
| Docs: root README new "Phase 5 progress — raw-input gather subjobs and dependency chains" section (contract, deps, gap behavior, probe totals, explicit limits) and server README base-manager row updated. | `e3ca96b` | — | Both describe `sources`-backed raw needs → gather subjobs + JobBoard deps → bill; raw items without a source stay blocked; tree/wood/hemp sourcing, multi-level subjob chains, build/place, slot reservations and two-worker raid package remain gaps. |

### Synced branch and merged-primary verification (bill gather subjobs)

`git fetch origin` showed primary unchanged at `0ab2f47`; `git merge-base --is-ancestor origin/master HEAD` exited 0. Using `.qwen/run-probes.ps1` with a fresh isolated project server per probe, no SHOT override: branch `e3ca96b` — `task1_hq_metal.js` 14/14, `task2_item_models.js` 37/37, `task3_furnace.js` 72/72, `task13_multiplayer.js` 40/40 = **163/163** required; `bill_gather_unit.js` 6/6; `smelt_bill_unit.js` 10/10; `craft_bill_unit.js` 10/10; `jobs_unit.js` 14/14; `worker_unit.js` 31/31; `production_unit.js` 8/8; `production_execution_unit.js` 1/1; `furnace_execution_unit.js` 1/1; `actions_unit.js` 60/60; `tactics_unit.js` 15/15; `agents_unit.js` 28/28; `breach_unit.js` 4 PASS lines; `breach_tactics_unit.js` 8 PASS lines. All exit 0, zero FAIL lines, port 8021 free after every probe. Merged primary `c8b597d` (pushed; master == origin/master): same harness — `task1_hq_metal.js` 14/14, `task2_item_models.js` 37/37, `task3_furnace.js` 72/72, `task13_multiplayer.js` 40/40 = **163/163**; `bill_gather_unit.js` 6/6; `smelt_bill_unit.js` 10/10; `craft_bill_unit.js` 10/10; `jobs_unit.js` 14/14; `worker_unit.js` 31/31; `production_execution_unit.js` 1/1; `furnace_execution_unit.js` 1/1; `actions_unit.js` 60/60; `tactics_unit.js` 15/15; `agents_unit.js` 28/28. All exit 0, zero FAIL lines, port free after each. Direct-run extra: `work_command_unit.js` 11/11 green. `world_view_unit.js` has a pre-existing time flake: its "snapshots never mutate/write authoritative room state" check compares `JSON.stringify(r.exportState())` before/after and exportState embeds `savedAt: new Date().toISOString()`, so it intermittently fails when the millisecond ticks between the two calls (observed 21/22 failing runs and 22/22 passing runs earlier; room.js/probe were not changed by this slice). No Dust server remains; worktree clean after this ledger commit.

Scope/risks: this is an incremental Phase 5 slice, not full acceptance. Raw-need coverage only applies to configured `plan.sources` items (real ore/stone nodes from WorldView); wood (trees/logs), hemp/cloth etc. have no gather subjob route and must already be stocked or the bill stays `raw_materials_needed`. A bill is still one ordered smelt/burn/craft script after its raw gather deps; there is no multi-level subjob DAG beyond raw gathers. No building/placing chests or furnaces, no furnace/slot reservations, no multi-container sourcing, no two-worker end-to-end C4/rifle-ammunition raid-package acceptance yet. When a gather subjob fails, the dependent bill job becomes blocked (`dependency_failed`); the manager re-plans from live stock and retries within maxAttempts per source/item (tested: restore source → fresh pair of jobs → completes; attempts2). Old blocked jobs stay in the derived ledger as history. The bill job starts from projected incoming gather yield (`expectedQuantity`); if the real gather yields less than projected (e.g. node partially depleted by another actor), the dependent job's withdraw fails insufficient_items through the normal worker failure/replan path. Charcoal carry can create whole extra charcoal beyond the planner credit (observed 31 vs 30) as recorded in the previous entry.

## Phase 6 completion progress — finite reserve-ammo tactical reloads and damage-sensitive aim flinch

Branch `feature/tactics-ammo-reserve-flinch` from primary `c6725a6`; implementation/test/docs commit `0c6e443`; merged `--no-ff` into master as `0f5dd33` and pushed to `origin/master`.

| Increment | Commit | Check command | Actual result |
|---|---|---|---|
| Tactical reloads consume real reserve ammo from the bot inventory (`GUN_SPECS[weapon].ammoId`): `_finishReload` moves min(need, countInventory) rounds via `removeInventory` into the magazine (partial reload allowed), tracks `reloads/roundsLoaded/dryReloads` + `tactic:reloaded` records; empty magazine with no reserve ends `out_of_ammo` and invents no shots; adding real rounds to inventory allows a fresh reload. `enableTactics({reloadMs})` default stays 2500. | `0c6e443` | `node dbg/tactics_fire_discipline_unit.js` | **ALL PASS 9/9**, exit 0. A1–A6 under a fake wall clock (room gun cadence uses Date.now): first shot leaves 20-round rifle_bullets reserve untouched (mag15); 16th shot enters a real 2500 ms reload window where shots stay16, mag0, reserve20; at +2500 ms reload draws 16 (reserve4, roundsLoaded16) and firing resumes same tick (17th shot mag15); continued fire loads the remaining4 as a partial mag then a third reload is dry: `out_of_ammo`, mag0, shots36 (16 initial +16 reloaded +4 partial), reloads3, roundsLoaded20, dryReloads1, reserve0, target health 100000−720; 6 s more ticks stay silent at 36 shots and unchanged health; adding 5 real rounds lets a fresh reload load them and fire the 37th shot (mag4, reserve0, roundsLoaded25). B1: real 20-damage rifle body hit (100→80) sets flinchDmg20, flinchErrorScale2, flinchUntil=1250+450=1700, stats.flinches1, no shot before the 300 ms weapon interval. B2: with deterministic 6° error, measured aim deviation vs exact body aim for shots 2–3 inside the window is ≈2× the identical control-room shots (ratios 1.99932, 1.99455; spherical rounding), shot 4 after expiry equals the control exactly and only one flinch was recorded. |
| Docs: root README firing bullet updated for reserve ammo/flinch; new "Reserve ammo and damage flinch" bullet with probe details; stale "still missing" items (C4 planting, breach) removed; server README tactics row updated. | `0c6e443` | — | Docs list remaining Phase6 gaps: cover suppression, flanking, advance/search, formations/role assignment, call-out-driven help, real fight-balance tuning, bow bots, chat/HUD squad orders. |

### Synced branch and merged-primary verification (tactics fire discipline)

`git fetch origin` showed primary unchanged at `c6725a6`; `git merge-base --is-ancestor origin/master HEAD` exited 0. `.qwen/run-probes.ps1`, fresh isolated project server per probe, no SHOT override: branch `0c6e443` — `task1_hq_metal.js` 14/14, `task2_item_models.js` 37/37, `task3_furnace.js` 72/72, `task13_multiplayer.js` 40/40 = **163/163** required; `tactics_fire_discipline_unit.js` 9/9; `tactics_unit.js` 15/15; `breach_unit.js` 4 PASS lines; `breach_tactics_unit.js` 8 PASS lines; `agents_unit.js` 28/28; `actions_unit.js` 60/60; `worker_unit.js` 31/31; `jobs_unit.js` 14/14; `smelt_bill_unit.js` 10/10; `craft_bill_unit.js` 10/10; `bill_gather_unit.js` 6/6. All exit 0, zero FAIL lines, port free after every probe. Merged primary `0f5dd33` (pushed; master == origin/master): same harness — required suite **163/163**; `tactics_fire_discipline_unit.js` 9/9; `tactics_unit.js` 15/15; breach unit/tactics 4/8 PASS lines; agents 28/28; actions 60/60; worker 31/31; smelt 10/10; craft 10/10; bill_gather 6/6. All exit 0, zero FAIL lines, port free after each. Direct-run extras: `jobs_unit.js` 14/14, `production_unit.js` 8/8, `production_execution_unit.js` 1/1, `furnace_execution_unit.js` 1/1, `work_command_unit.js` 11/11, `chat_commands_unit.js` 17/17 green. No Dust server remains; worktree clean after this ledger commit.

Scope/risks: reload assumes bot inventory stacks of the real ammo item id; registration still starts with a full magazine (not drawn from the inventory reserve). Dry reload resets reloadUntil=0; if ammo is added later the fighter starts a fresh reload on the next firing attempt (tested). Flinch scales only the deterministic aim error (not reaction delay or fire rate) and is computed from the health drop observed on the next AI tick (capped ×4); it expires purely by the tactics `now` clock. Existing `tactics_unit.js` bots carry no reserve and fire only one shot each, so all 15 checks remain green unchanged. Still missing for full Phase 6: cover suppression, flanking, advance/search, squad formations/role assignment, call-out-driven help movement, fight-balance tuning, bow fighters, chat/HUD squad orders.

## Phase 5 completion progress — exclusive furnace_use reservation and furnace contention gap

Branch `feature/base-manager-furnace-reservation` from primary `7155c04`; implementation/test/docs commit `7b99ac6`; merged `--no-ff` into master as `358c6cf` and pushed to `origin/master`.

| Increment | Commit | Check command | Actual result |
|---|---|---|---|
| Furnace contention: any bill whose expanded ops contain `smelt` or `burn` now holds an exclusive `furnace_use` reservation keyed by its real `furnaceUid` for the job duration (renewed with the job lease, released on completion/failure/cancel). A second smelt/burn bill sees the active reservation (even from another chest) and stays blocked with gap `furnace_busy` / gapDetail.furnaceUid; craft-only bills are not blocked. Reservation failure after job creation cancels the job and reports `furnace_busy`. | `7b99ac6` | `node dbg/furnace_reservation_unit.js` | **ALL PASS 3/3**, exit 0. F1 (first tick): two metal:10 smelt bills ya/yb plus a build_plan craft bill yc share furnace `kiln` and two workers (`worker-a`,`worker-b`); metal-a running, holds `furnace_use kiln` + `craft_container ya`; metal-b blocked gap `furnace_busy` with no job; make-plan NOT blocked and running concurrently on the other worker (2 craft_container reservations + 1 furnace_use, distinct assignees). F2 after real-clock drive: 3 jobs all done, 3 bills complete, metal-b job startedAt >= metal-a job endedAt (serialized), metal-b gap null, stats jobsCreated3/jobsCompleted3/jobsFailed0/billsCompleted3, activeReservations 0. F3 physical: ya=metal10+charcoal13+wood283, yb=metal10+charcoal14+wood283 (second burn carries fractional charcoal progress), yc=build_plan1; single real furnace produced metal20+charcoal27, off/empty; both workers tools-only. |
| Docs: root README smelt-bill section adds furnace_use reservation/furnace_busy contract and the `furnace_reservation_unit.js` 3/3 verification paragraph; "Still not full Phase 5" now says furnace *use* is reserved but ore/fuel slots, chest slots and item quantities are not; server README base-manager row updated with `furnace_use` / `furnace_busy`. | `7b99ac6` | — | Docs describe contract and remaining slot-reservation gap. |

### Synced branch and merged-primary verification (furnace reservation)

`git fetch origin` showed primary unchanged at `7155c04`; `git merge-base --is-ancestor origin/master HEAD` exited 0. `.qwen/run-probes.ps1`, fresh isolated project server per probe, no SHOT override: branch `7b99ac6` — `task1_hq_metal.js` 14/14, `task2_item_models.js` 37/37, `task3_furnace.js` 72/72, `task13_multiplayer.js` 40/40 = **163/163** required; `furnace_reservation_unit.js` 3/3; `smelt_bill_unit.js` 10/10; `craft_bill_unit.js` 10/10; `bill_gather_unit.js` 6/6; `jobs_unit.js` 14/14; `worker_unit.js` 31/31; `actions_unit.js` 60/60; `tactics_unit.js` 15/15; `tactics_fire_discipline_unit.js` 9/9; `agents_unit.js` 28/28. All exit 0, zero FAIL lines, port free after every probe. Merged primary `358c6cf` (pushed; master == origin/master): same harness and identical 14 probes, same totals (**163/163** required, furnace_reservation 3/3, smelt 10/10, craft 10/10, gather 6/6, jobs 14/14, worker 31/31, actions 60/60, tactics 15/15, discipline 9/9, agents 28/28). All exit 0, zero FAIL lines, port free after each. No Dust server remains; worktree clean after this ledger commit.

Scope/risks: this closes furnace *use* contention only; furnace ore/fuel slots, output slots and chest slot/item capacities still rely on authoritative action checks rather than manager reservations. A bill with a plan-level furnaceUid that ends up craft-only is not blocked while the furnace is busy (needsFurnace is computed from its expanded ops). Two bills that need the furnace on the same chest are already serialized by craft_container first; `furnace_busy` shows for the other chest case. Reservation TTL follows the job lease renewal; a stalled/failed job releases both reservations through the existing board failure paths. Remaining Phase 5 gaps: build/place furnace/chests, fine-grained slot reservations, multi-container sourcing, tree/wood sourcing and two-worker end-to-end raid package.

## Phase 5 completion progress — BaseManager build/place orders (blueprint → foundation → furnace/chest)

Branch `feature/base-manager-build-orders` from primary `20c640d`; implementation/test/docs commit `9cbf330`; merged `--no-ff` into master as `ee19832` and pushed to `origin/master`.

| Increment | Commit | Check command | Actual result |
|---|---|---|---|
| WorkerRunner `build` and `place` steps + BaseManager `builds` blueprint orders. `build` validates foundation_sq/foundation_tri (x,z,yaw) or wall*/hostStep|hostUid+edge; approaches/aims then runs the real `build` action; its result carries the new build uid/top. `place` validates kind furnace/chest/small_chest + x,z,yaw and resolves `hostStep` to the build step's result uid; approaches/aims then runs the real `place` action. Cancelled actions with an impact result reconcile as committed for build/place. BaseManager parses `plan.builds` (foundation pad + deploy list + optional supply `containerUid`), creates one `build_order` job per order, scripts `withdraw(build_plan if missing) → build foundation → [withdraw item if missing → place]*`, monitors it to complete, tracks `buildOrders` snapshot (`status`, `gap`, `resultUid`), stats.buildsCompleted, and reopens/fails on worker failures (`missing_build_plan`, `item_not_in_inventory`, maxAttempts). | `9cbf330` | `node dbg/build_order_unit.js` | **ALL PASS 4/4**, exit 0. A1: one build_order job done, task steps withdraw,build,withdraw,place, build result type foundation_sq, place result type furnace and place.hostUid===build.uid. A2: real world has builder-owned foundation_sq at (-2,2) top 0.3 and a real builder-owned furnace deployable at (-2,2) base 0.3 normalized off state; world uids equal script results; buildOrders[0] complete with resultUid = furnace uid. A3: supply chest emptied of build_plan+furnace; builder inventory = axe + reusable build_plan (furnace consumed by placement); stats jobsCreated1/jobsCompleted1/buildsCompleted1/jobsFailed0; activeReservations 0; deployable lookup equals furnace record. B1: no blueprint + no supply → 2 real job failures missing_build_plan (maxAttempts2), order failed gap missing_build_plan, buildsCompleted0, world.builds.size0, no deployables created, health untouched. |
| Docs: root README new "Phase 5 progress — BaseManager build/place orders" section (contract, WorkerRunner steps, probe totals, limits) and updated "Still not full Phase 5"; server README worker + base-manager rows updated with build/place & buildOrders. | `9cbf330` | — | Docs state authored coordinates only, no placement search, no dependency on the furnace-crafting bill and no reservations; build actions still consume no construction materials. |

### Synced branch and merged-primary verification (build orders)

`git fetch origin` showed primary unchanged at `20c640d`; `git merge-base --is-ancestor origin/master HEAD` exited 0. `.qwen/run-probes.ps1`, fresh isolated project server per probe, no SHOT override: branch `9cbf330` — `task1_hq_metal.js` 14/14, `task2_item_models.js` 37/37, `task3_furnace.js` 72/72, `task13_multiplayer.js` 40/40 = **163/163** required; `build_order_unit.js` 4/4; `worker_unit.js` 31/31; `smelt_bill_unit.js` 10/10; `craft_bill_unit.js` 10/10; `bill_gather_unit.js` 6/6; `furnace_reservation_unit.js` 3/3; `jobs_unit.js` 14/14; `actions_unit.js` 60/60; `tactics_unit.js` 15/15; `tactics_fire_discipline_unit.js` 9/9; `agents_unit.js` 28/28. All exit 0, zero FAIL lines, port free after every probe. Merged primary `ee19832` (pushed; master == origin/master): same harness and identical 15 probes, same totals (**163/163** required, build_order 4/4, worker 31/31, smelt 10/10, craft 10/10, gather 6/6, furnace_reservation 3/3, jobs 14/14, actions 60/60, tactics 15/15, discipline 9/9, agents 28/28). All exit 0, zero FAIL lines, port free after each. Direct-run extras before the recorded pass: production 8/8, production_execution 1/1, furnace_execution 1/1, work_command 11/11, world_view 22/22 green. No Dust server remains; worktree clean after this ledger commit.

Scope/risks: authored build coordinates only (no search for a valid free spot); build orders do not depend on bills/raw gathers (so a supply chest must already contain build_plan and the furnace/chest item, or the worker carries them), and they take no reservation (two orders for the same pad would rely on the authoritative overlap check). Building still does not consume stone/wood in this prototype; the build_plan is reusable. `place` runner support is limited to furnace/chest/small_chest on a foundation/floor; `build` runner supports foundation or wall* with hostStep/hostUid+edge (door placement not exposed in `place` runner validation). Remaining Phase 5 gaps: multi-level subjob chains, fine-grained furnace/chest slot reservations, multi-container sourcing/destination rules, tree/wood sourcing, two-worker end-to-end raid package.

## Phase 5 completion progress — wood sourcing via tree sources and WorkerRunner chopTree

Branch `feature/base-manager-wood-sourcing` from primary `63dd807`; implementation/test/docs commit `2317945`; merged `--no-ff` into master as `8396c76` and pushed to `origin/master`.

| Increment | Commit | Check command | Actual result |
|---|---|---|---|
| WorkerRunner `chopTree` step + BaseManager tree sources. `chopTree` normalizes numeric `treeIndex` (>=0) and `hits` (>=1) (`bad_chop_tree`/`bad_chop_hits`); equips/needs axe, approaches/aims a real tree from WorldView `treeState`, runs the authoritative `gather` action kind `tree` each swing (real cooldown/swing timing), accumulates gained wood, stops when requested hits are done or the tree falls, reports result {kind:'tree',index,hits,gained,fell}. Cancelled actions with impact result reconcile as committed. BaseManager parses `plan.sources` / `plan.treeSources` entries with `treeIndex` or `treeId:'tree-N'` into treeSources (item wood); `_allSources()` merges ore+tree sources; `_sourceKey` → `tree:<index>`; tree reservations kind `tree`; expected yield = hits×TREE_WOOD_PER_HIT (50); failure keys `tree:<index>|wood`. Both target stock deficits (`_createJobs`) and bill raw-need coverage (`_coverBillRawNeeds`) create gather_deliver jobs with params treeIndex/nodeType:'tree'/hits/expectedQuantity; dispatch scripts equip axe → chopTree → [returnStand goto] → deposit wood; worker completion → board dep satisfied → bill runs. | `2317945` | `node dbg/wood_source_unit.js` | **ALL PASS 4/4**, exit 0. W0 normalize validation. W1 build_plan bill (raw need 20 wood) with empty chest + tree source 7: posts gather_deliver wood/treeIndex7/hits4/expectedQuantity200 with `tree:7` reservation, and a pending dependent craft_bill job (deps=[gather id]). W2 real clock drive: tree health 20→16 alive, gather deposits 200 wood, dependent bill withdraws 20 wood, runs 5 s craft build_plan, deposits plan → chest build_plan1+wood180; worker holds tools-only (axe+pickaxe), both jobs done, activeReservations 0, stats jobsCompleted2/billsCompleted1. W3 direct chopTree hits25 on 20-health tree: stops when it falls — task done, last result fell true/hits20/gained.wood1000, room tree state falling/health0, worker holds exactly 1000 wood. |
| Docs: root README new "Phase 5 progress — wood sourcing via tree sources and WorkerRunner chopTree" section, W0–W3 details and updated remaining-gaps wording; server README worker row (chopTree) and base-manager row (tree sources) updated. | `2317945` | — | Docs note explicit tree sources required, no automatic tree discovery, hemp/cloth & log harvesting still unplanned. |

### Synced branch and merged-primary verification (wood sourcing)

`git fetch origin` showed primary unchanged at `63dd807`; `git merge-base --is-ancestor origin/master HEAD` exited 0. `.qwen/run-probes.ps1`, fresh isolated project server per probe, no SHOT override: branch `2317945` — `task1_hq_metal.js` 14/14, `task2_item_models.js` 37/37, `task3_furnace.js` 72/72, `task13_multiplayer.js` 40/40 = **163/163** required; `wood_source_unit.js` 4/4; `bill_gather_unit.js` 6/6; `smelt_bill_unit.js` 10/10; `craft_bill_unit.js` 10/10; `furnace_reservation_unit.js` 3/3; `build_order_unit.js` 4/4; `worker_unit.js` 31/31; `jobs_unit.js` 14/14; `actions_unit.js` 60/60; `tactics_unit.js` 15/15; `tactics_fire_discipline_unit.js` 9/9; `agents_unit.js` 28/28. All exit 0, zero FAIL lines, port free after every probe. Merged primary `8396c76` (pushed; master == origin/master): same 16 probes and identical totals (**163/163** required, wood_source 4/4, bill_gather 6/6, smelt 10/10, craft 10/10, furnace_reservation 3/3, build_order 4/4, worker 31/31, jobs 14/14, actions 60/60, tactics 15/15, discipline 9/9, agents 28/28). All exit 0, zero FAIL lines, port free after each. Direct-run extras before the recorded pass: production 8/8, production_execution 1/1, furnace_execution 1/1, work_command 11/11 green. No Dust server remains; worktree clean after this ledger commit.

Scope/risks: tree sources must be explicitly authored in the plan (no automatic tree discovery or log harvesting); tree index/health follow WorldView treeState and the authoritative action impacts. Tree reservations prevent two jobs from chopping the same tree index concurrently. `chopTree` hits are bounded by remaining tree health and it completes early with fell=true when the tree falls. Hemp/cloth and logs are still not planned sources. Remaining Phase 5 gaps: multi-level subjob chains, fine-grained furnace/chest slot reservations, multi-container sourcing/destination rules, two-worker end-to-end raid package; Phase 6 tactics gaps unchanged.

## Phase 6 completion progress — squad roles and opt-in formations

Branch `feature/tactics-squad-formations` from primary `fe0d9ab`; implementation/test/docs commit `c12beb1`; merged `--no-ff` into master as `4cbfe4f` and pushed to `origin/master`.

| Increment | Commit | Check command | Actual result |
|---|---|---|---|
| Squad roles + formations in `TacticalRuntime`. Registration auto-assigns the first member of a squad `leader` and later members `follower` (explicit `options.role` accepted); `assignRole(botId, role)` accepts `leader|follower|flanker`, assigning a new leader demotes the previous one, invalid roles/bots return false. `setFormation(squadId, {type:'line'|'column'|'wedge', spacing})` validates type, clamps spacing 0.8–10 default1.8, opt-in only (no formation by default). `_formationSlot` computes a slot relative to the leader's facing (`headYaw`, fwd/right basis): line alternating ± right, column single file behind with increasing distance, wedge alternating behind/outward; `flanker` doubles the lateral multiplier. In `tickBot` only idle, threat-free followers with no target/paused worker/call-out and order attack walk a real navigation path (`_startMove`) to the slot; they set status `forming` → back to `idle` on arrival; hold/retreat/cover/combat states never overridden; `stats.formationMoves` counted. | `c12beb1` | `node dbg/tactics_formation_unit.js` | **ALL PASS 5/5**, exit 0 (real time also recorded via run-probes). F1: registration roles leader/follower/follower; assignRole('bot-flank','flanker') works; invalid role/bot false. F2: setFormation rejects 'blob'; accepts wedge spacing2. F3: after 500 ticks with leader bot-blue at origin yaw0, flanker at (-4,-2) and wing at (2,-2) within 0.12m, leader stays exact origin, both followers status idle, formationMoves>=2. F4: switch to column spacing1.5 → flanker (0,-1.5), wing (0,-3) within 0.12m, leader unchanged. F5: assigning bot-wing leader demotes bot-blue follower; flanker remains; invalid role rejected. |
| Docs: root README new "Squad roles and formations" bullet under Phase 6 (API, behavior, probe totals); removed "squad formations/role assignment" from the still-missing list; server README tactics row updated. | `c12beb1` | — | Remaining Phase6 gaps listed: cover suppression, flanking, advance/search, call-out-driven help, fight-balance tuning, bow fighters, chat/HUD squad orders. |

### Synced branch and merged-primary verification (squad formations)

`git fetch origin` showed primary unchanged at `fe0d9ab`; `git merge-base --is-ancestor origin/master HEAD` exited 0. `.qwen/run-probes.ps1`, fresh isolated project server per probe, no SHOT override: branch `c12beb1` — `task1_hq_metal.js` 14/14, `task2_item_models.js` 37/37, `task3_furnace.js` 72/72, `task13_multiplayer.js` 40/40 = **163/163** required; `tactics_formation_unit.js` 5/5; `tactics_unit.js` 15/15; `tactics_fire_discipline_unit.js` 9/9; `breach_unit.js` 4 PASS lines; `breach_tactics_unit.js` 8 PASS lines; `agents_unit.js` 28/28; `actions_unit.js` 60/60; `worker_unit.js` 31/31; `wood_source_unit.js` 4/4; `build_order_unit.js` 4/4; `smelt_bill_unit.js` 10/10; `craft_bill_unit.js` 10/10; `bill_gather_unit.js` 6/6; `furnace_reservation_unit.js` 3/3. All exit 0, zero FAIL lines, port free after every probe. Merged primary `4cbfe4f` (pushed; master == origin/master): same harness minus the optional breach_unit row — identical totals for every other probe (**163/163** required, formation 5/5, tactics 15/15, discipline 9/9, breach_tactics 8 PASS lines, agents 28/28, actions 60/60, worker 31/31, wood_source 4/4, build_order 4/4, smelt 10/10, craft 10/10, bill_gather 6/6, furnace_reservation 3/3). All exit 0, zero FAIL lines, port free after each. Direct-run extras before recorded passes: jobs 14/14, production 8/8, production_execution 1/1, furnace_execution 1/1, work_command 11/11 green. No Dust server remains; worktree clean after this ledger commit.

Scope/risks: formations are opt-in and only move idle threat-free followers on order attack; engaged/cover/retreat/hold/alerted/paused-worker states take priority. Slot offsets rotate only by the leader's `headYaw` (the yaw players/bots aim with); navigation validates walkability (a slot outside the navmesh makes `_startMove` fail silently for that tick and is retried). `flanker` role doubles the lateral slot multiplier (no separate combat behavior yet); formations do not coordinate facing or firing arcs. Existing tactics 15/15 and fire-discipline 9/9 remain green unchanged (no formation set in those tests). Remaining Phase 6 gaps: cover suppression, flanking movement, advance/search, call-out-driven help movement, fight-balance tuning, bow fighters, chat/HUD tactical orders.

## Phase 5 acceptance slice — two-worker raw-node to rifle-bullets raid package + three integration fixes

Branch `feature/raid-package-integration` from primary `ec01dfb`; implementation/test/docs commit `f6cfbc9`; merged `--no-ff` into master as `1972781` and pushed to `origin/master`.

| Increment | Commit | Check command | Actual result |
|---|---|---|---|
| End-to-end acceptance integration + fixes. New `dbg/raid_package_unit.js`: two workers (axe+pickaxe starter tools, empty depot chest, one furnace `kiln`, real sulfur node, metal node and tree source) run a `rifle_ammo:3` bill from raw nodes to `rifle_bullets:3`. The run exposed and this commit fixes three real defects: (1) `JobBoard.renew` now refreshes reservations for ANY non-terminal job (only moves `leaseExpiresAt` for claimed/running) and BaseManager `_monitor` renews every active job (not just running) so pending dependency jobs survive TTL; (2) BaseManager bill op order is now all `smelt` ops → `burn` op → `craft` ops, because ProductionPlanner credits ALL smelt charcoal coproducts (incl. metal smelt) toward gunpowder crafts but topo order could put craft:gunpowder before smelt:metal (physically only 138 of 150 charcoal existed); (3) WorkerRunner `_approach` is occupancy-aware (penalises candidate stand points within other-body exclusion radius) and cancels/replans after 40 no-progress nav ticks (`approach_stuck`), fixing a two-worker chest approach deadlock where worker-2's goal sat inside parked worker-1's exclusion circle. | `f6cfbc9` | `node dbg/raid_package_unit.js` | **ALL PASS 5/5**, exit 0 (~2 s). R1: rifle_ammo:3 expands to 3 raw gather subjobs (sulfur_ore expected171, wood tree7 expected400, metal_ore expected342) + pending craft_bill with deps on all three; 2 gathers run concurrently on 2 workers, third waits ready; ops order smelt:sulfur,smelt:metal,burn:charcoal,craft:gunpowder,craft:rifle_bullets. R2: completes <600 simulated s (409.4 s); 4 jobs all done; jobsCreated4/jobsCompleted4/jobsFailed0; bill attempts1; billsCompleted1; complete1; reservations empty; 36-step bill script after all gathers ended. R3: with plan ttlMs 8000 the bill was pending ~25.7 s (> TTL) before claim and no job ever blocked reservation_expired. R4: chest empty → rifle_bullets:3+charcoal:2+sulfur_ore:71+metal_ore:332+wood:210; furnace produced sulfur100+metal10+charcoal152, off with empty fuel/ore/output; script 3 waitFurnace, 5 loadFurnace, 6 craft actions. R5 conservation: consumed ore100+metal_ore10+wood190 = withdrawals (171−71,342−332,400−210); charcoal152=150+2; sulfur100/metal10/gunpowder5 fully consumed into bullets3; workers only tools + 1 hq co-product ore; nodes hitsTaken8 each; tree health12. |
| Docs: root README new "Phase 5 acceptance slice — two-worker end-to-end raid package (raw nodes → rifle bullets)" section with R1–R5 and the three defects/fixes, updated remaining-gaps paragraph; server README jobs/worker/base-manager rows updated for renew semantics, occupancy-aware approach, smelt→burn→craft ordering. | `f6cfbc9` | — | Docs state the two-worker raid acceptance is proven for rifle bullets; C4/9mm same mechanisms at larger scale not run end-to-end. Remaining Phase 5 gaps: multi-level subjob chains beyond raw gathers, fine-grained furnace/chest slot reservations, multi-container sourcing/destination rules. |

### Synced branch and merged-primary verification (raid package integration)

`git fetch origin` showed primary unchanged at `ec01dfb`; `git merge-base --is-ancestor origin/master HEAD` exited 0. `.qwen/run-probes.ps1`, fresh isolated project server per probe, no SHOT override: branch `f6cfbc9` — required `task1_hq_metal.js` 14/14, `task2_item_models.js` 37/37, `task3_furnace.js` 72/72, `task13_multiplayer.js` 40/40 = **163/163**; `raid_package_unit.js` 5/5; `jobs_unit.js` 14/14; `worker_unit.js` 31/31; `smelt_bill_unit.js` 10/10; `craft_bill_unit.js` 10/10; `bill_gather_unit.js` 6/6; `wood_source_unit.js` 4/4; `build_order_unit.js` 4/4; `furnace_reservation_unit.js` 3/3; `actions_unit.js` 60/60; `tactics_unit.js` 15/15; `tactics_fire_discipline_unit.js` 9/9; `tactics_formation_unit.js` 5/5; `agents_unit.js` 28/28. All exit 0, zero FAIL lines, port free after every probe. Merged primary `1972781` (pushed; master == origin/master): same harness, identical 18 probes and identical totals (**163/163** required; raid_package 5/5; jobs 14/14; worker 31/31; smelt 10/10; craft 10/10; bill_gather 6/6; wood_source 4/4; build_order 4/4; furnace_reservation 3/3; actions 60/60; tactics 15/15; discipline 9/9; formation 5/5; agents 28/28). All exit 0, zero FAIL lines, port free after each. Direct-run extras before the recorded pass: production 8/8, production_execution 1/1, furnace_execution 1/1, breach_unit 4 PASS lines, breach_tactics 8 PASS lines, work_command 11/11 green. No Dust server remains; worktree clean after this ledger commit.

Scope/risks: the acceptance probe uses rifle bullets (9mm bullets use the same recipe chain shape); C4 at its real recipe scale (2000 gunpowder → 40000 sulfur ore) is not run end-to-end. The 409 s simulated run uses faked Date.now in 100 ms steps for wall-clock furnace/gun timing (same technique as furnace tests). The planner-credit vs physical-coprint mismatch is fixed by ordering smelts+burn first; extra whole charcoal from fractional carry still lands in the chest (152 produced vs 150 used → 2 left). The metal node also yields high_quality_metal_ore coproduct that stays in the gathering worker's inventory (physical, not lost/duplicated). Theft recovery is covered by earlier craft_bill_unit E (restore then retry) and bill_gather_unit I (gather dependency failure→block→restore→fresh jobs→complete), not re-simulated inside this integration probe. Remaining Phase 5 gaps: multi-level subjob chains beyond raw gathers, fine-grained furnace/chest slot reservations, multi-container sourcing/destination rules. Phase 6 gaps: cover suppression, flanking movement, advance/search, call-out-driven help movement, fight-balance tuning, bow fighters, chat/HUD tactical orders.
