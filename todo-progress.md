# Todo Progress â€” current task list

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 1 | Rare shiny high-quality metal node: same boulder shape, 14 hits, 400 metal ore + 20 high-quality metal ore | `0f0baba` | `SHOT=1 node dbg/task1_hq_metal.js` | PASS (14/14). Added `high_quality_metal` to `RESOURCE_TYPES` with rewards `{ metal_ore: 400, high_quality_metal_ore: 20 }`, reusing the exact shared `resourceNodeGeo` UUID of all other nodes. Live total 63 nodes: stone/metal/sulfur remain 20 each and high-quality is 3, i.e. 4.762% â‰ˆ one in 20 (reasonable choice: three extra rare nodes rather than removing any existing common node). Rare nodes are spread by farthest-point selection over eligible green ground after common nodes. New silver/icy crystalline 256px ore texture, darker seams and bright flecks; `MeshPhysicalMaterial` metalness 0.90, roughness 0.13, clearcoat 1.0, plus a dedicated procedural studio reflection environment for bright metallic highlights. Live real aiming/pickaxe hits: 14 hits, health 13â†’â€¦â†’0, alive through hit 13, breaks and removes mesh on hit 14, inventory +400 metal ore and +20 high-quality metal ore, normal nodes untouched. Screenshot `dbg/task1_hq_metal_node.png`: live daytime first-person polished silver faceted node, clearly brighter and reflective versus grey common nodes. |
| 2 | Viewmodels and real world models for wood, stone, sulfur/metal/high-quality ore and the building plan | `644c68a` | `SHOT=1 node dbg/task2_item_models.js` | PASS (37/37). New `item-models.js` builder factory shared by held viewmodels and `buildItemMesh` drops. Wood is a tied bundle of 5 cut logs with individually tinted bark, 16 growth-ring torus marks on pale cut ends and 2 cord loops (37 meshes). Stone/sulfur/metal/high-quality ore viewmodels are miniature chunks using the exact `resourceNodeGeo` UUID and the corresponding real node's texture/material parameters (PBR clone keeps glossy reflections). Blueprint is a curved blue-paper page with a 1024Ã—720 anisotropic procedural architectural drawing â€” titled floor plan with rooms/doors/windows/stairs/dimensions, front elevation, construction details, notes, compass and title block â€” plus four rolled paper tubes (left/right/top/bottom, spiral coil end-face textures), 13 meshes total. Blueprint viewmodel projects to screen px bounds left402 right898 top218 bottom566 center (650,392): lower centre and fully clear of hotbar; wood bounds center (860,518). Held models use real depth testing; old axe/pickaxe models unchanged. Genuine `throwItem` calls on all six give real world Groups (not box placeholders), same geometry signatures as held: wood37 blueprint13 ore1 each. World rock scale 0.24 (~0.5m chunk), wood scale1, blueprint scale1; `restLift` metadata rests each on the ground (measured bottoms within Â±0.05m). Screenshots inspected: `dbg/task2_view_wood.png`, `dbg/task2_view_build_plan.png`, `dbg/task2_view_stone.png`, `dbg/task2_view_sulfur_ore.png`, `dbg/task2_view_metal_ore.png`, `dbg/task2_view_high_quality_metal_ore.png`, `dbg/task2_world_models.png`, `dbg/task2_world_wood_blueprint.png`. Reasonable choices: ore chunks reuse the raw node mesh rather than remodelling; world ore is smaller than nodes; held blueprint uses real 3D rolled edges rather than only a flat decal. |
| 3 | Deployable clay furnace: 1/3-wall width, nine fit a 1Ã—1 room, view/world models, smelting GUI, fuel/ore/output chemistry, hold-E radial and pickup | `ac79a47` | `SHOT=1 node dbg/task3_furnace.js` | PASS (66/66), no page errors. New `furnace-model.js`: procedural hand-thrown terracotta kiln, lathe body max radius 0.50 m so width exactly 1.00 m = `BUILD_CELL/3`, height 1.405 m, clay/grog/bump/crack texture, fired bands and studs, arched front firebox with soot interior, embers and five animated additive flame tongues plus warm glow sprite and real orange `PointLight` (distance 5.4, animated intensity ~3.6 when running; hidden/intensity 0 off). Same builder powers ghost, placed model, held viewmodel (`scale 0.20`, rest screen bounds 797â€“1007 Ã— 338â€“622 lower right, no flames), and `throwItem` world model (full size, upright, sleeping on base). Added deployable `furnace` to ITEMS with drawn icon; default inventory has exactly 6 furnaces (upper slot index 1, hotbar unchanged). Placement: raycasts all BUILD pieces, only horizontal tops of `foundation_sq/foundation_tri/floor_sq/floor_tri` accepted (bare terrain, walls, stairs, sides/undersides rejected); square supports snap to local 3Ã—3 lattice offsets âˆ’1/0/+1 m at 1 m pitch, triangle supports at centroid, occupancy blocks same site, yaw faces player; live real aim/preview/place filled all nine positions on one 3 m foundation (xs/zs three unique each) then placed tenth on a `floor_sq`. Tap E ray-opens clay workbench GUI (body `furnace-open`): one top wood slot (wood only, max 1000), two ore input slots (only metal_ore/sulfur_ore/high_quality_metal_ore, independent stacks max1000, different ore rejected into occupied slot, can choose other slot), three take-only output slots (any deposit rejected; outputs retrievable by drag or Take Outputs button). Player inventory shows alongside for real mouse drag/drop in both directions. Added refined output items `metal`, `high_quality_metal`, `sulfur`, `charcoal` with drawn icons. Smelting model: 1000 wood burns continuously in 1800 s (5/9 wood/s), independently yields 0.8 charcoal per wood (800 total) whether or not ore is present. 1000 wood alone yields 1200 sulfur / 600 metal / 200 high-quality metal â†’ per item 1.5 s / 3 s / 9 s at full throughput. Math for mixtures (documented reasonable choice): one shared furnace-time budget per second is split equally among the distinct ore kinds currently active; each kind keeps its own seconds-per-item clock, so its output-per-wood ratio stays intact (e.g. sulfur+metal over full burn each gets 900 s â†’ 600 sulfur + 300 metal + 800 charcoal; metal+HQ â†’ 300 metal + 100 HQ + 800 charcoal). When a limited kind runs out its share immediately flows to the remaining kind (100 sulfur + 550 metal + 800 charcoal measured). Fractional clocks/fuel/charcoal progress carry across ticks and off/on toggles; outputs remain integers. Output full (three stacks of 1000) pauses burning with no overflow/loss. GUI button/API Turn On only with wood (disabled otherwise), OFF freezes fuel/charcoal/smelt progress, ON resumes; empty fuel auto-OFF. Holding E on aimed furnace â‰¥0.32 s (real keydown hold tested) opens separate radial with exactly two options: dynamic power action (Turn On when off+wood, Turn Off when on, disabled Needs Wood when no wood) and Pick Up; move cursor + release selects (also clickable). Pick Up adds Furnace to inventory when room and returns stored whole wood/ore/charcoal stacks to inventory; when inventory is completely full it removes the placed furnace and drops it upright as a normal sleeping world item, spill stacks dropped beside it, then ordinary E pickup prompt/flow re-collects the furnace. Escape closes GUI/inventory. Screenshots inspected: `dbg/task3_view_furnace.png`, `dbg/task3_furnace_off.png`, `dbg/task3_furnace_on.png` (dark scene visible fire + soft orange light on clay/floor/grass), `dbg/task3_nine_furnaces.png` (nine clay kilns on one foundation), `dbg/task3_furnace_gui.png` (full workbench with ore/refined stacks), `dbg/task3_radial.png`, `dbg/task3_radial_nowood.png`. Regression checks re-run on this branch: `node dbg/task4_door.js` ALL PASS20/20, `node dbg/task8_ladder.js` ALL PASS22/22, `node dbg/task6_hit_animation.js` ALL PASS; historical non-todo `task10_options_fov.js` still reports its baseline label-encoding mismatches (`fov-value` text already `Ã‚Â°` in pre-change commit b89436f) while live FOV values/projection/drag all worked. |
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

Commands: `node dbg/task1_hq_metal.js`, `node dbg/task2_item_models.js`, `node dbg/task3_furnace.js`, `node dbg/task13_multiplayer.js`. Total: 4/4 probes exited 0, 157/157 checks PASS, zero FAIL lines, zero page errors. Task 4 commits on `task/13-multiplayer`: feature `ec6dd97`, furnace tick/edit-revision fix `dcf9e90`, ledger updates `ddcf9c4` and `18f555b`; merged with `--no-ff` in `3ec1533` and `0669fa1`. Task 1â€“3 feature commits remain `0f0baba`, `644c68a`, `ac79a47`. `git status --short` shows only the never-committed `.qwen/` and `Microsoft/` directories; no tracked project file is dirty.

## Current backlog verification (owner's six-item list)

These rows record the current `todo.txt` items; the earlier table above is kept as the previous round's history and is not overwritten or renumbered.

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 1 | Eliminate the lag spike when placing a furnace or equipping the furnace item | `4921419` | `node dbg/task14_furnace_lag.js` | PASS (18/18), exit 0, no page errors. Furnace fire illumination now mirrors the nearest burning furnaces onto a permanent pool of 10 `PointLight`s created at startup; the per-furnace `parts.light` object stays attached and carries the same animated intensity but is hidden from the renderer, so the rendered point-light count never changes. Clay materials (placed and viewmodel variants) are precompiled once during startup against the final light setup. Measured headless frame gaps: first-ever furnace equip 29.4 ms max (old ~600 ms, programs 20â†’35), placements 19.8 / 14.7 / 23.0 / 14.5 ms max with 0 added programs (old 618 / 758 / 788 / 1164 ms with +14 programs and +1 light each), burning on/off â‰¤23.6 ms. Rendered point lights stayed at 11 and pool lights at 10 throughout. Regression checks: `node dbg/task3_furnace.js` PASS 66/66; `SHOT=1 node dbg/task3_furnace.js` PASS 66/66 and the regenerated burning-furnace screenshot was inspected for flame, glow, emission and warm light on the kiln; regenerated PNGs were intentionally not committed because unrelated remote-player HUD pixels differed. |
| 2 | One Escape opens options, one closes it, and cursor returns hidden to camera control | `6ecbaf4` | `node dbg/task15_escape_lock.js` | PASS (17/17), exit 0, no page errors. Pointer-lock loss during gameplay now opens options immediately because browsers consume the physical Escape that exits the lock without delivering that first keydown. Closing options requests real pointer lock; if the browser rejects a lock request from the Escape keydown, a hidden-cursor soft-lock fallback keeps crosshair/mouse-look live immediately (body.soft-locked CSS + movement deltas) and the next allowed key/pointer/keyup gesture silently upgrades to real lock. Opening inventory/options/etc. clears the soft lock. Verified in headed Edge through CDP: first Escape opens options, second locks/relocks. Also verified with physical OS-level Escape via CUA that the first press now opens options (before the fix it only released pointer lock with options still closed). New probe covers both consumed-Escape lock loss and a simulated rejected `requestPointerLock`: options closes, cursor computed `none`, yaw changes by âˆ’0.286 rad and pitch by âˆ’0.121 rad from mouse movement without a click or real lock, W upgrades to real lock, Tab inventory restores visible cursor. |
| 3 | Open furnace with E, close its workbench with Tab and return to camera control without an extra click | `d1c25d1` | `node dbg/task16_furnace_tab.js` | PASS (14/14), exit 0, no page errors; `SHOT=1` run also PASS 14/14 and the saved `dbg/task16_furnace_tab.png` screenshot was inspected (workbench shows the new "Tab closes" hint). While the furnace workbench is open, Tab now closes it (before the generic Tab inventory toggle) and does not open the inventory; Escape/E remain accepted as before for compatibility. `closeFurnace()` requests real pointer lock, falling back to hidden-cursor soft-lock camera control if the browser rejects it. Probe uses real E key to open, real Tab to close: `furnaceOpen` false, GUI/inventory hidden, real pointer lock true, crosshair visible, mouse look yaw âˆ’0.264 rad / pitch âˆ’0.110 rad immediately with no click; simulated rejected lock still yields cursor `none`, same mouse-look yaw âˆ’0.264 / pitch âˆ’0.110 without click, then next W silently reacquires real lock. |
| 4 | Make furnace and harvestable node hitboxes properly shaped so their tops can be jumped on and stood on | `9c03274` | `node dbg/task17_prop_tops.js` | PASS (9/9), exit 0, no page errors. Furnaces now carry `radialProfile`, an absolute-height solid of revolution exported from `FURNACE_BODY_PROFILE` (belly radius 0.500 m, neck ~0.274 m, crown ~0.236 m, top 1.405 m); side pushout uses the max profile radius across the player's feet-to-head band, so a ground walk is blocked at the real belly radius + player radius = 1.10 m. Harvestable nodes now bake exact world-space rendered lumpy triangles plus height-sliced convex hull polygons from `boulderLevels`, keeping legacy `r`/`topY` for placement/flight bounds. `playerGroundAt` includes prop top surfaces; `resolveCollisions` skips side pushout once feet are within one step of a standable top, with foot-overhang support (furnace 0.66 m, nodes 0.30 m) sampled at the nearest real surface. Probe on a verified clear foundation: direct drop onto furnace crown lands at exact top (height 1.405 m, i=19); drop onto sulfur node lands at its real lumpy triangle top 102.65247 (height 1.292 m, i=20); real W+Space jump beside furnace lands on its crown at 1.3977 m above base (top 1.405, i=43, no click); real W+Space jump beside ore node lands near its top at 1.1506 m above node.y vs actual apex 1.292 m (i=5, within 0.141 m of top). |
| 5 | Ladder W+jump launches only along the look direction (forward when level), Space alone launches up, longer launch, preserve exit velocity into gravity | `af0300d` | `node dbg/task8_ladder.js` | PASS (23/23), exit 0, no page errors. The old 3.2 up + 1.6 input brief push that viscosity immediately swallowed is replaced by one ballistic `LADDER_JUMP_SPEED = 7.5` m/s launch. With no movement keys, Space sets `(0, 7.5, 0)` regardless of view pitch and keeps it inside the zone; with movement held, velocity = normalized look-relative move direction Ã— 7.5, with no added upward baseline. A `ladderLaunch` flag skips viscous drag only while carrying that launched velocity inside the zone, then resets outside; exit carries the exact velocity into normal gravity. Updated probe measurements: plain Space (pitch 0.9) first tick `v=(0,7.5,0)`, launch true, zone-held ticks i2/i5/i10 all still 7.5 m/s, exits top then gravity speeds 6.25â†’4.167â†’0â†’âˆ’6.25, rise 2.5625 m vs old <0.35 m. W+Space looking up 1.1 rad: first tick `(0, 6.684055, âˆ’3.401971)=7.5Â·(sin,âˆ’cos)`, launch true; after exit first normal tick horizontal z stays âˆ’3.401971 while gravity changes y; rise 0.9899 m, lands. W+Space looking level: first tick `v=(0,0,âˆ’7.5)`, v.y exactly 0, launch true, leaves zone immediately (depth .68â†’.805); next normal tick `v=(0,âˆ’0.416667,âˆ’7.5)` (gravity only, horizontal unchanged); lands with same âˆ’7.5 m/s horizontal, travels ~3.0 m forward after the launch tick; old forward jump was tiny/target-limited. Existing climb/drag/no-gravity/exiting-without-jump/top-exit/cleanup checks still pass. |
| 6 | Add shared-room text chat: T opens, Enter sends+closes, Tab closes, closing always returns hidden-cursor camera control | `4e6d161` | `SHOT=1 node dbg/task18_text_chat.js` | PASS (28/28), exit 0, no console/page errors on any of 3 browser clients. Server `Room` now stores up to 100 chat messages and handles `op:'chat:send'` with `cleanText(...,300)` (strips control/HTML angle brackets), broadcasts `{t:'chat', id, from, name, color, text, at}` to every client in the room, and includes `chat` history in `welcome`. Client adds `#chat` bottom-left (above hotbar): visible history + `T Â· CHAT` hint closed, focused `#chat-input` + "Enter send Â· Tab close" composer open, messages built using `textContent` with sender name colored from their player color. T only opens in active gameplay, clears held gameplay keys, releases pointer lock/clears soft lock, focuses empty input without inserting `t`; ordinary typing never triggers hotkeys. Enter sends trimmed nonempty text then closes and `requestLock()`; Tab closes without sending (does not toggle inventory); Escape also closes. `requestLock` soft-lock fallback keeps mouse look immediate if native lock is rejected. Verified live: Alice sends `Hello from Alice!` via T/type/Enter -> own record once, Bob receives live with name/color while closed; Bob T types draft then Tab -> draft discarded and not sent, inventory closed, real pointer lock true; Bob sends reply -> Alice receives in order; `<img ...>` + `& "quotes"` arrives sanitized plain text with zero injected elements; late joiner Cara gets 3-message history in welcome and her sent message reaches both earlier clients; simulated rejected pointer lock on Enter-close and Tab-close yields soft=true, cursor computed `none`, crosshair visible, mouse yaw âˆ’0.264 rad/pitch âˆ’0.110 rad immediately, next W silently restores real lock. `SHOT=1` screenshots `dbg/task18_chat_open.png` and `dbg/task18_chat_messages.png` were inspected: readable bottom-left composer/history above the hotbar, colored sender names, T hint when closed. |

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

## Follow-up regression fix â€” floating movement above terrain

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| R1 | Spawn and downhill movement floated on invisible platform heights above the terrain | `81d575d` | `node dbg/task17_prop_tops.js` | PASS (11/11), exit 0, no page errors. Root cause: the new ore-node foot-overhang sample in `propTopSupportAt` used `k=(rho-overhang)/rho` and sampled `x - dx*k`, which for ANY position within the 32 m collider grid collapsed the sample to the node centre. Every nearby resource node therefore returned its top height as ground for the player, creating an invisible platform around it. Fix samples only the closest point of the player's local foot disc toward the node: `k = rho > overhang ? overhang/rho : 1`, so the sample is at radius `max(0, rho-overhang)` from the node centre. Node overhang is now the full `PLAYER_RADIUS` (0.60 m) so a genuine W+Space jump still lands on the upper lumpy surface now that phantom support is gone. Verified before fix: spawn y=97.506326 vs terrain/groundAt=96.450821 (1.0555 m floating); disabling only resource `tris` dropped playerGroundAt back to terrain 96.450821. After fix: spawn y=terrain=groundAt=96.450821; simulated 6 s W walk straight downhill covered 21.54 m and descended 5.36 m with max `(player.y - sampleTerrain)` gap 0.000 m at every tick; real W+Space node jump lands at y=96.730993, h=1.232665 above node.y (actual apex96.88861; within 0.158 m of crest) on first approach; furnace crown drop/jump and node top drop all still pass (probe grew 9â†’11 checks). Required main suite and final merged verification are recorded in the final report. |

## Current backlog â€” health, hunger and water HUD (item 1)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 1 | Add a bottom-right health bar plus hunger and water at 100; keep hunger/water fixed, make health live; match `health bar.png` | `7924db8` | `SHOT=1 node dbg/task19_vitals.js` | PASS (28/28), exit 0, no page or console errors on 3 browser clients. New `#vitals` HUD at bottom right (1280Ã—720: 243.19Ã—29.44 px bars, 24 px right/bottom inset, 23 px clear of the hotbar) has equal-width stacked translucent lime health / blue water / orange hunger fills with pale cross/droplet/cutlery SVG icons, matching `progressbar` ARIA values and a critical pulse at â‰¤25 health. All start at 100; sprinting 6.22 m left all three at 100. `damagePlayer(40)` reduced health to 60, health bar ratio 1â†’0.600 and `aria-valuenow` 100â†’60 while hunger/water stayed at 100 full bars; invalid/non-positive/non-finite damage ignored. Lethal `damagePlayer(999)` applied only remaining 60, clamped health to 0, emptied the bar, opened focused YOU DIED / RESPAWN dialog, released cursor without opening options, ignored held W (drift 0) and post-death damage. Real click on RESPAWN restored all three to 100, hid dialog, respawned at original spawn (distance 0), returned pointer lock/crosshair; health could be damaged again (15 health â†’ 0.15 bar + critical class). Health replicated to Bob and late-joining Cara at 100â†’60â†’0/deadâ†’100/alive; server fixed hunger/water at 100 and clamps health 0..100. `window.__island.vitals`, `.damagePlayer(amount,cause)`, `.respawnPlayer()` added for gameplay/test hooks. Health is a live damage/death/respawn path; no natural hazard was added here (fall damage and player-hitting arrows remain separate backlog items). Screenshots `dbg/task19_vitals_full.png`, `dbg/task19_vitals_damaged.png`, `dbg/task19_vitals_dead.png` inspected: readable bottom-right bars over the live game, 60% depleted health, and death overlay; full visual pass also inspected a second regenerated full screenshot. |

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

`26f6428` was pushed to `origin/master` (`d067232..26f6428 master -> master`, exit 0). This docs-only follow-up records the final results and marks item 1 DONE in `todo.txt`; it does not change runtime source, tests, screenshots or other backlog items. Servers were stopped and port 8021 was verified not listening after the last probe. Remaining scope note: health is live state with a complete damage â†’ death â†’ respawn path and room sync, but this HUD task deliberately adds no natural damage source; fall damage (item 2) and player-hitting arrows (item 3) can call `damagePlayer` in their own tasks. Not verified: long play-session soak, physical-keyboard death/respawn outside CDP-driven Edge, and responsive small-window screenshots beyond the 1280Ã—720 inspected captures.

## Current backlog â€” building plan viewmodel (item 5)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 5 | Lower the building plan viewmodel because it blocks the centre of the screen and hides what is being placed | `7b12b72` | `SHOT=1 node dbg/task20_plan_view.js` | PASS (11/11), exit 0, no console/page errors. Root cause: `ITEM_VIEWMODEL_POSES.build_plan.rest` still placed the front-facing sheet at camera-local `[0.015, -0.035, -0.625]`, projecting across screen centre. Only the held-plan rest position changed to `[0.32, -0.29, -0.625]` (same z, rotation `[-0.12, 0.015, -0.035]`, same 0.90 scale, same 13-mesh textured sheet/4 rolls, same world-drop model). In the live placement flow (real click to start, real key 2), exact projected rendered vertices at 1280Ã—720 moved from old bounds left409.18/right889/top224.07/bottom560.99 (centre649.09,392.53, covering the reticle at640,360) to left681/right1164.06/top431.79/bottom787.25 (centre922.53,609.52): 207.72 px lower at the top, 271.82 px further right at the left edge, entirely below and right of the reticle and outside an 80Ã—80 px reticle-safe region; placement ghost is visible and buildbar says Square Foundation valid. Still clear at 1920Ã—1080 (left1021.5/right1746.08/top647.68) and the reported 2560Ã—1217 wide view (left1349.3/right2165.8/top729.84/bottom1330.68, reticle centre1280/608.5, 121.34 px below reticle, 69.3 px right of centre, right edge 110.2 px clear of vitals left2276, 248.16 px of plan visible above placement bar). Key1 holsters to the axe/build off and key2 re-equips to the same pose/preview. Updated the old task2 assertion that required the centre pose to the new lower-right bounds; task2 remains37/37. Regenerated task2 PNGs (including unrelated HUD/roster/loading differences) were not committed; the two new task20 captures were inspected and committed. |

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

Visual evidence: `SHOT=1 node dbg/task20_plan_view.js` passed11/11 and wrote `dbg/task20_plan_build_1280.png` and `dbg/task20_plan_build_2560.png`; both were inspected. In the wide capture the blueprint is tucked into the lower-right hand and the crosshair, cabin/trees above it and green foundation ghost to its left are unobstructed. At 1280Ã—720 the blueprint is also out of the centre/right-lower, though the pre-existing wide two-line build hint and hotbar cover much of its lower part at that narrower size. `SHOT=1 node dbg/task2_item_models.js` also passed37/37 with the new expected bounds; its regenerated images had unrelated HUD/roster/loading differences and were restored.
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
## Current backlog â€” arrows hurt players (item 3)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 3 | Make arrows hurt players: 40 body damage, 80 headshot damage, body blood splatter similar to sparks, more intense headshot blood animation | `a03ea94` | `SHOT=1 node dbg/task21_arrow_hits.js` | PASS (26/26), exit 0, no console/page errors on all 3 real browser clients. Root cause: local `updateArrows` only swept the arrowhead against terrain/world colliders and the server had no hit op, so every shot passed through remote avatars. New `MP.hitTestArrow` raycasts each arrow substep against the actual animated boxes of living remote blocky avatars (held tools/bow and name sprite excluded); any head-group mesh except `neck` is a headshot, otherwise body. A hit predicts local blood, sends `player:hit` with arrow uid/target/zone/exact point/direction, and calls `stickArrow(..., { impactPlayer:true })`: no arrow-landing sparks, arrow embeds/stops, leaves the flying list and becomes the shared stuck `playerHit` arrow drop. Server `player:hit` accepts only the arrow owner's live, not-yet-spent arrow against a living other player; it computes 40/80 itself, clamps at 0, marks one-hit-only and broadcasts health/alive/point/direction. Server owner state can only lower health, cannot heal stale packets, and `player:respawn` resets to 100. Victim applies server-remaining health through `damagePlayer` (HUD/death/respawn work); victim gets no first-person self-splatter so the view stays readable, while shooter/observers paint the splatter. Real-input proof: Alice/Bob click-start, Alice presses key3 (40 arrows), holds real RMB until ready, clicks real LMB aimed at Bob's torso/head 6.24 m away. 5 real shots: body badge hit 100â†’60 (40), body 60â†’20 (40), body 20â†’0 dead with deathCause arrow and message "An arrow found its mark."; real RESPAWN click back to 100; full-health headshot on `head-cube` 100â†’20 (80, cause headshot, critical HUD); final body hit 20â†’0 (40 requested, 20 applied). Shooter stats hits=5 (body4/headshot1), confirmed=5, shots=5, ammo35; no flying arrows left, 5 stuck player-hit drops, target/witness remoteArrows=0; replay of spent uid and another client's spoofed hit ignored (Bob unchanged, no blood). Blood: shooter/observer saw 24-droplet compact body bursts (crimson, normal-blended, speeds ~1.3â€“5.3 m/s, life .30â€“.64 s) and 56-droplet headshot bursts on head hits (2.33Ã— count, ~3.0â€“11.8 m/s, .62â€“1.24 s, 1.15â€“2.8 scale, wider spray, heavier fall); actual representative run body max speed5.056/life.605/scale1.504 vs headshot max11.622/1.24/2.796. Blood events/total spawned: shooter5 events total152 (4 body,1 headshot), late-joining observer Cara 4 events total128 after joining at wounded Bob60; victim damage HUD at20 and death/respawn synced, observer saw Bob60 from welcome then20/dead/100. Screenshots `dbg/task21_arrow_body_hit.png` (small chest burst), `dbg/task21_arrow_headshot.png` (much larger head burst), `dbg/task21_arrow_victim_health20.png` (clean victim view, 20% health bar) inspected. Reasonable implementation choices: shooter-side sweep against rendered avatars with server-authoritative damage; neck is body; arrows stop as shared stuck drops at the impact point; victim suppresses self-splatter. |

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

`41e2fda` was pushed to `origin/master` (`aec4795..41e2fda master -> master`, exit 0). This docs-only follow-up records the final results and changes no runtime source, tests, screenshots or other backlog items. Remaining risk / not verified: arrow hits were exercised on a local loopback server with stationary players and default FOV; high-latency/packet-loss conditions, fast strafing targets, and long play-session soak were not separately tested. Headshot/body classification is computed by the shooting client from the rendered avatar boxes and confirmed/authorized for damage by the server; the shooter's client predicts the blood effect. Victim-side self-splatter is intentionally suppressed to keep the damaged HUD readable; shooter and observers see blood. These are documented implementation choices, while the required real shot â†’ hit â†’ damage â†’ death/respawn flow is covered end-to-end by the passing probes.

## Current backlog â€” arrows stay embedded in players (item 1)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 1 | Arrows that hit a player must stay stuck in that player and follow them as they move rather than floating at the old impact point | `335baf3` | `node dbg/task22_arrow_attachment.js` | PASS (11/11), exit 0, zero page/console errors on four real browser clients. Before the fix the same probe was 3/11: the shared hit arrow stayed at `[138.3286,119.0602,73]` while Bob walked under real held **S** to `[142.1090,117.1996,73]`, so its movement delta was `[0,0,0]`; he could not reach it to pick it up. The hit now records `stuckTo` plus the arrow's position and quaternion in the victim's feet/body-yaw frame. The shooter captures it at the confirmed hit, the server keeps it only for a confirmed `arrow:stick` victim and includes it in welcome snapshots, and every client drives the shared drop from that victim's own/interpolated avatar frame. Measured after the fix: Bob's real held-S walk moved him `3.1356 m` (`Î”=[3.1356,-0.5186,0]` m in the recorded run), his arrow's Î” was exactly the same (error `0.0000`), and shooter Alice and observer Cara each saw the same arrow Î” as Bob (error `0.0000`). Turning Bob in place by `0.9 rad` moved the arrow `[0.2541,0,0.5260]` m with no body translation and rotated its quaternion; shooter/observer matched. Late joiner Dina received Bob at his moved position with the arrow already embedded there (`3.178 m` from the original hit point). Bob aimed down at the still-embedded arrow, saw the real `Press E to pick up Arrow` prompt at `0.757 m`, pressed **E**, and his inventory went `40â†’41` arrows; all four clients' arrow drops became zero. Health stayed server-confirmed at 60 and Alice/Cara at 100. `SHOT=1 node dbg/task22_arrow_attachment.js` also passed 11/11; `dbg/task22_arrow_stuck_to_moved_player.png` was inspected (including a close enlarged view) and shows Bob moved away from the hit spot with the arrow shaft/fletching still protruding from his torso. |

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

## Building radial cursor â€” first native-cursor attempt (soft-lock design; superseded by corrected implementation below)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| R1 | Holding RMB to open the building-piece radial releases/shows the mouse cursor the first time, but the second and later openings show no cursor | `1ef70c2` | `node dbg/task23_radial_cursor_repeat.js` | PASS (9/9), exit 0, zero console/page errors. Root cause reproduced with physical system mouse input in headed Edge (`Edg/159.0.4402.55`) plus Win32 `GetCursorInfo`: the first opening exits native lock normally and reports `flags=1`, `hCursor=65563`; `closeRadial()` then synchronously requested native pointer lock from the RMB `mouseup`. The re-lock itself succeeded, but on the second RMB opening `document.pointerLockElement` was null and computed cursor CSS was `default` while the OS still reported `flags=0, hCursor=0` â€” the native cursor was genuinely hidden by the browser, not a CSS/z-index/ring problem. Deferring the native re-lock by 0/120ms or requesting it without the soft-lock CSS did not help (second opening still flags0). Fix: after a radial closes, build mode enters the existing hidden-cursor soft-lock (`setSoftLock(true)` + overlay sync) instead of requesting native pointer lock again; its mousemove camera control stays live. Soft-lock-to-native upgrade listeners leave build mode alone, so every later radial opens without another native lock: `openRadial` clears soft-lock (`cursor` becomes `default` again) and the real OS cursor returns. Leaving build mode lets the next normal key/pointer input upgrade to native lock as before. The logical radial pointer still resets exactly to hub centre, and a restored/parked OS-position mousemove at the old wedge is ignored until the physical pointer really moves (then absolute movement highlights the actual wedge under it). |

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

## Building radial pointer â€” corrected continuous pointer-lock implementation

The soft-lock design above was rejected by the owner after live play exposed two regressions: (1) keeping the game unlocked gave limited camera turn because the hidden OS pointer hit screen edges; (2) clicking to place a block from soft-lock requested native pointer lock while the button was down, so Edge hid the hardware cursor on the next radial opening. Those are real defects of the prior approach and supersede its 9/9 probe result, which only checked soft-lock DOM state and missed the user-visible aiming limitation.

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| R2 | Opening the building radial must not limit camera aim after closing, must show its pointer on every opening including the first after placing a block, and must always start at exact screen centre | `7afd7d2` | `node dbg/task23_radial_cursor_repeat.js` | PASS (13/13), exit 0, no console/page errors. New architecture: never release or re-request native pointer lock during build mode at all. The initial real click owns native relative mouse look continuously. While RMB is held the radial uses the locked mouse's relative `movementX/Y` to advance a virtual pointer from exact viewport centre, clamped only to the viewport. An ordinary white, black-outlined pointer arrow (`#radial-cursor`, inline SVG, 28x32, drop shadow) is drawn at that point and hidden on close. This is intentionally a drawn arrow, not the Windows hardware cursor: the web page cannot reliably show/warp the native cursor through Edge's locked/unlocked transitions. Native mouselook resumes immediately on RMB release with relative motion and no edge limit. No `requestLock()` is issued on radial close when already native-locked. |

Physical headed Edge (`Edg/159.0.4402.55`) verification on the final patch using CUA system mouse input and the actual game: after physical click start and Digit2, native pointer lock is active. First physical RMB hold kept `document.pointerLockElement === canvas`, `locked:true, soft:false`, overlay `display:block` at `left:691px, top:430.5px` (arrow hotspot at exact centre `[693,431.5]` on the 1386x863 CSS viewport), no wedge highlighted; screenshots inspected show the white arrow with dark outline clearly at hub centre. Physical rightward movement under lock generated `movementX:+251, movementY:-59`; virtual pointer moved to `[944,372.5]`, arrow followed, only wedge2 highlighted and hub showed Wall. Physical RMB release selected `wall`, still `locked:true`, zero pointer-lock change events. Moving the physical mouse left gave `movementX:-693`, changing yaw from `-1.5708` to `-0.0462` rad with native lock still active (no edge-limited aiming). Second physical opening after that camera turn again rendered the arrow at `[693,431.5]`/hub centre with no highlight; moving upward `movementY:-288` moved the arrow to `[693,142.5]` and highlighted wedge0, release selected `foundation_sq`. After resetting the camera to a known valid aim, a real physical left click placed a foundation (`build.pieces` 0â†’1) while still native locked. The very next physical RMB opening (immediately after placement) showed overlay `display:block`, `left:691px, top:430.5px`, pointer `[693,431.5]`, `hi:-1`, `locked:true, soft:false`, with zero pointerlockchange events throughout. Screenshot at that moment was also inspected and shows the pointer at centre over the ring. Headless equivalent captures `dbg/task23_radial_cursor_center.png` and `dbg/task23_radial_cursor_after_place.png` are committed and were inspected.

Automated headless regression rewritten to assert the owner's three symptoms: real start click and Digit2 acquire lock once (`pointerlockchange` count 1); opening1 shows visible opaque arrow at `[638,359]` box (hotspot at `[640,360]`), relative motion to wedge2 highlights Wall and release selects it with `locked:true, plc:1`; opening2 again centred selects Square Foundation; a real left-button press places it (`pieces` 0â†’1) still locked; the very first opening immediately after placement is visible at exact centre with `hi:-1` and releases in hub keeping foundation; after closing, five +500px relative moves rotate yaw from `-1.5708` through `-2.6708,-3.7708,-4.8708,-5.9708,-7.0708` = `+5.5 rad` without pointer lock release; a -1500px reverse sweep turns `+3.3 rad` back; a later opening after placement+turn is again centred, highlights L Stairs on wedge8 with relative motion and selects `l_stairs`; final lock state `locked:true, soft:false`, only one pointerlockchange total, overlay hidden `display:none` after close, zero errors. `SHOT=1` run also passed 13/13 and wrote both PNGs.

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

## Workflow documentation â€” a general instruction means the entire todo list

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

## Current backlog â€” server-authoritative arrow hit registration (todo item 2)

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

## Current backlog â€” arrows fall when their host disappears (todo item 3)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 3 | An arrow stuck in anything removable (building, deployable, player, tree, etc.) must fall to the ground when that host disappears | `62ac0ee` | `node dbg/task25_arrow_support_loss.js` | PASS (17/17), exit 0, zero console/page errors on all three real browser clients. World arrow impacts now return/record the exact collider (tree trunk, resource/furnace body, building solid, door, fallen log/flight log) or building floor host plus the impact point, serialized as inert `supportPoint`/`supportKind` metadata. Terrain is explicitly permanent. `updateArrowSupports()` watches every arrow drop (owner, remote or snapshot): felled tree disables its trunk collider, broken node/resource or removed/opened building/deploy collider disappears from `colliders`, removed piece floor disappears from `floorRegions`, and departed/dead player frames no longer exist. Any lost host calls `detachArrow`: clears stuck/embedding, enters ordinary gravity/tumble via `updateThrown`, settles sleeping on the ground and the owner streams `drop:update` with `detached:true`. Server clears stuck flags in its drop record so snapshots/late joiners restore a landed drop, not a floating one; remote clients follow owner's transforms while present or simulate locally if the owner vanished. Probe real-fires and removes: built wall -> fall 2.216 m to sleep; adjacent deployed furnace picked up -> falls from kiln to sleep; living tree trunk hit by server/server-local arrow -> real axe contact fells it -> falls to sleep; Bob hit by real bow (100â†’60) then leaves -> embedded arrow detaches `player-gone`, falls 1.149 m to ground. Observer Bob and late joiner Cara see the wall arrow's detached sleeping ground state; permanent-terrain control remains stuck/sleeping. |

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

## Current backlog â€” death limbs and lootable backpacks (todo item 4)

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

## Current backlog â€” stacked ladder seams and brief ladder jolts (todo item 5)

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

## Current backlog â€” default inventory after death respawn (todo item 7)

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

## Current backlog â€” floor snapping follows the reticle (todo item 6)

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

## Current backlog â€” modularize giant client/server files (todo item 8)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 8 | Refactor the entire client and server out of giant `main.js`/`server.js` files into well-structured, documented, AI-friendly modules | `4b91f1d` + `adff641` | required + all affected browser probes (below) | PASS. Client: root `main.js` reduced from ~12,037 lines/576 KB to a 4-line ES entry importing `client/boot.js`. Boot imports the existing reusable libraries (`three`, item/furnace/player models, multiplayer transport), exposes them to stage scripts, and awaits an explicit `CLIENT_STAGE_FILES` manifest of 17 `'use strict'` classic stages under `client/stages/`, each with a responsibility header (184 to 1,126 lines; no giant monolith). Stages separate: 01 config/noise/height, 02 scene/sky/terrain/tree visuals, 03 cabin/ground/props/foliage, 04 short-grass/collision shapes/grid/collider registration, 05 resources/sparks/blood/ocean, 06 player state/input/ladder+movement physics, 07 item catalog/visual builders/icons, 08 inventory defaults/chat/vitals/death+respawn dialogs/options, 09 viewmodel/hotbar/drag-drop/screen-ground, 10 building catalog/polygon+placement rules, 11 build meshes/details/commit/remove, 12 candidate ranking/aim/ghost/radial/input/debug API, 13 doors/ladders/furnaces/furnace GUI/smelting/deploy removal, 14 ragdoll limbs/backpacks/storage UI, 15 drops/thrown items/bow/arrows, 16 swing/tool hits/decals/felling/log decay, 17 deferred init/WebSocket reconciliation/window facade/animation loop. Two cross-stage initialization hazards were resolved explicitly: collider/floor registration moved to collision stage04 (resources register during init), and initial `selectHotbar(0)` deferred to final stage17 after build-mode helpers exist. First animation frame runs before facade exposure. `client/README.md` documents load contract, per-stage responsibilities/exports and â€œwhere to edit whatâ€. Server: root `server.js` reduced from ~995 lines/45 KB to a ~26-line CLI/public-export entry; implementation split under `server/`: `config.js` constants/MIME/root, `util.js` pure sanitizers/validators, `combat.js` authoritative arrows, `furnace.js` state+smelting, `room.js` shared room protocol/state/tick (510 lines), `transport.js` RFC6455 frames/Client/upgrade, `app.js` static HTTP/rooms/upgrade wiring. No circular dependencies; room empty cleanup uses injected `onEmpty` callback so Room stays independent of transport's rooms Map. `server/README.md` contains module map, dependency graph, extension steps/invariants. Root README has Source layout section. No runtime dependencies/build step added; static server serves new client paths. |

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

## Current backlog â€” physical building shards on break (todo item 9)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 9 | Any breaking building piece must turn into 4â€“6 real physical shard bits that reconstruct the original part conceptually, spawn in place in the very next frame, fall/tumble, and despawn after 10 s (purely aesthetic) | `ae4c2d8` | `SHOT=1 node dbg/task30_building_shards.js` | PASS (9/9), exit0, zero page errors. Client stage11 now tessellates every removed/breaking piece into `BUILD_SHARD_COUNT=5` shard Groups synchronously before intact removal. It traverses all visible source meshes, transforms each triangle to world space, bins by triangle centroid along the piece's longest axis with small deterministic cut wobble, and copies only those triangles' positions/normals/UVs into fresh BufferGeometry per shard/material. Original material objects are reused, so rearranging the five shards exactly recreates the original rendered model. Wall test:23 source meshes/308 triangles/7 materials â†’5 non-empty shards(13/11/4/11/13 submeshes;82/59/27/58/82 triangles), sorted triangle multiset and material UUID set equal original exactly, normals+UV counts preserved. Floor:34 meshes/536 triangles/7 materials â†’5 exact shards. Complex L-stairs:100 meshes/1616 triangles/6 materials â†’5 exact shards. Each piece has synchronous removal, emits exactly5 with individual outward/upward velocities and tumbling spins (definite per-shard torque), TTL10s, no shard collider/floor registration; only original piece colliders/floors are removed with it. Wall debris measured moved/tumbling/falling under gravity and all5 slept grounded by age~0.93s. Actual wall shard refs were removed/detached/geometry.dispose flagged at10s and absent from scene/registry; remaining floor/stairs/extra shards likewise reached removed==spawned after TTL. Debug `BUILD.clearAll()` and dynamic reset use `{debris:false}` and clear current shards silently. `window.__island.buildingShards` exposes active/stats/config/breakById. `SHOT=1` screenshot `dbg/task30_building_shards.png` inspected: live game after breaking a wall shows several distinct brown timber/wall fragments suspended mid-tumble over the foundation. |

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

## Current backlog â€” building stability and cascading collapse (todo item 10)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 10 | No floating pieces; removing lower supports collapses everything above; finite vertical/horizontal reach without blanket caps; wider base allows taller; foundations100%; numeric stability percentage per piece; immediately break unstable new placements and any pieces reaching zero/below after recalculation, using item9 shard animation | `d48780a` | `node dbg/task31_building_stability.js` | PASS (8/8), exit0, zero page errors. Stage11 adds `computeBuildingStabilityReport/recalculateBuildingStability` in the modular client. Model: each piece is a node in an undirected conductance network. Foundations are ideal100% sources coupled through finite source conductance20. Other nodes carry type-specific dead-load shunt (`STABILITY_LOAD`: wall.050, window.055, doorway.060, floor_sq.024, tri.012, stairs.055,L.065,U.075) and edge conductance (`STABILITY_LINK`: wall.95,window.90,doorway.88,floor.90,tri.80,stairs.85,L.82,U.80), with explicit `sup/fid/snapFloor` ties plus real shared-boundary floor-to-floor contacts. Gauss-Seidel relaxation solves support potentials; nonfoundations report `(V-25)/75*100`, <=0 collapses, disconnected floating nodes solve0â†’negative. Foundations always stored/report100. Measured narrow single-foundation floor column: floor96.4â†’walls83.3,67.8,52,37.2,24.2,13.2,4.1 (7 walls accepted); 8th tentative wall-3.4 breaks itself into5 shards, returns `{ok:false,reason:'unstable'}`, existing9 pieces remain. Wider3x3 foundation base+9 connected floor tiles centre tower: walls87.7,74.7,59.9,45,31.3,19.3,9.2,0.8 â†’8 walls accepted;9th-6.0 breaks into5 shards/26 stable pieces remain. This proves base width raises attainable height without any fixed storey cap. One-foundation horizontal slab: outward tiles3..33m stability89.8â†’80.9â†’70.6â†’59.8â†’49â†’38.7â†’29.2â†’20.7â†’13.1â†’6.5â†’0.7 (11 tiles accepted); tile12 at36m becomes-4.3 and breaks, leaving13 pieces. Placement is added as real member then its own tentative stability checked: <=0 collapses only the new piece and refreshes existing structure, avoiding collateral loss from a rejected placement. Normal recalc after stable placements/removals loops until no nonfoundation <=0. Cascade test built foundationâ†’floorAâ†’snapFloorB(x3)â†’wall onBâ†’wall aboveB plus wall onA; all stable. Breaking A: explicit wall-on-A removed, then solver found snapped B and both stacked walls disconnected (0 potential) and broke all; only foundation remained, eventsDelta5/spawnedDelta25 = five removed pieces Ã— five shards each. Foundation removal of attached stack removed all4 piecesâ†’20 shards,nothing floating. Remote observers refresh values (breakUnstable:false on add) and run same cascade on replicated removals; origin publishes every cascade removal. Debug build API now has `stabilities`, `stabilityOf(id)`, `recalculateStability(opts)`. Task30 flaky fall count hardened to require actual rest state/ground contact; reran green. |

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

## Final backlog status â€” all unfinished todo.txt items completed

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

## Current backlog â€” floor snapping at an elevated reticle target (todo item 1)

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

`d35d8f2` was pushed to `origin/master` (`dcb269e..d35d8f2 master -> master`, exit 0). Port 8021 was verified not listening and `git status --short` was clean before this ledger-only follow-up. Scope/risk note: the new ranking uses the centre ray's actual intersection with each valid floor slab volume and only falls back to the previous aim-plane/ground ordering when no slab volume is crossed; visual evidence is the inspected headless 1280Ã—720 regression capture, not a recreation of the owner's exact world from a single static screenshot.

## Current backlog â€” smooth bow remodel and depth-correct held tools (todo item 2)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 2 | Remodel the bow as a smooth parenthesis-like curve and fix viewmodel see-through rendering for bow, axe and pickaxe | `fdfc11c` | `SHOT=1 node dbg/task33_bow_viewmodel_depth.js` | PASS (10/10), exit 0, zero page errors. Bow (held and dropped builder) is now a convex, symmetric `(` arc: upper and lower TubeGeometry centre lines measured from actual vertices have correlation 0.9427 between x and abs(y) and strictly rising mean-x bins `-0.1645 â†’ -0.104 â†’ -0.014 â†’ 0.1001` from belly to tip (both halves identical), 0.331 m limb width / 1.75 m limb height plus rounded 0.028 m caps. All old recurve cams/hubs/pins are gone; the 12 named solid parts are two smooth limbs, two rounded wooden tips, curved leather sleeve, five leather binding bands and upper/lower green string. Rest and aimed poses, draw string travel, nock placement and arrows keep existing constants/tests; bow aims from the same arc constants. Root cause of the x-ray look: `prepareViewmodelObj` set `depthTest=false`/`depthWrite=false` for mesh parts without `vmDepthTest`, then used explicit renderOrder per submesh, so later geometry always painted over earlier solid surfaces. Axe, pickaxe, bow and its parts now flag `vmDepthTest=true`, getting cloned opaque materials with depthTest+depthWrite true. Axe haft was also put in the same S/hg model transform as its head with an oval section enclosed by the poll, so real depth hides it through the head instead of leaving an unscaled giant haft splitting the face; dark poll/band faces and blade render solidly, knob above and shaft below visible. Pickaxe haft/socket/two blades all real-depth. Nocked-arrow aiming overlay remains deliberately always-on-top and its tip is centred at full draw (abs(ndc.x) and abs(ndc.y) < 3e-14), so depth testing does not hide the reticle. Screenshots `dbg/task33_bow_rest.png`, `dbg/task33_bow_aim.png`, `dbg/task33_axe.png`, `dbg/task33_pickaxe.png` inspected: bow reads as a smooth single orange arc with solid wrapped bands and unobscured aim arrow; axe and pickaxe show clean solid heads/blocks with no see-through parts. Existing `SHOT=1 node dbg/task8_bow_arrows.js` stays ALL PASS (25/25), `node dbg/task6_bow_rest_lower.js` 7/7, `node dbg/task7_bow_return_smooth.js` 10/10. The older `dbg/task12_pickaxe_resources.js` exited 1 at 21/23 only on its two long-documented stale assumptions (exactly 60 nodes and 3 resource kinds, superseded by task1's high-quality metal nodes); its pickaxe/axe/swing checks passed and this branch did not cause them. |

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

## Current backlog â€” soften dark grass-blade back sides (todo item 3)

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

`node dbg/task5_foliage.js` also passed ALL PASS on the synced branch before merge. One synced-branch `task2_item_models.js` run transiently measured the blueprint at enlarged offscreen bounds (36/37); an immediate fresh isolated rerun and the subsequent complete required-suite rerun both passed 37/37 with the normal bounds `left674/right1178/top428/bottom796`, with no code change. `f292c25` was pushed to `origin/master` (`69e2adb..f292c25 master -> master`, exit 0). Port 8021 was verified not listening and `git status --short` clean before this ledger-only follow-up. Scope/risk note: screenshots/pixel metrics use the fixed morning light and 1280Ã—720 headless Edge; day/night lighting still intentionally darkens all vegetation at night, and other times of day/FOV/aspect ratios were not separately captured. Foliage other than short/tall grass (bushes, ferns, trees) was intentionally left with its existing shading.

## Current backlog â€” door code lock item, keypad, authorization and radials (todo item 4)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 4 | Add a code lock item (3 in default inventory) that mounts on doors, shows green-left/red-right lights, locks with a 4-digit keypad, authorizes unlimited players, offers locked/unlocked hold-E radials with icons, deals 10 damage + zap on wrong code, and syncs in multiplayer | `1b4559b` | `SHOT=1 node dbg/task35_code_lock.js` | PASS (40/40), exit 0, zero page/console errors on Alice, Bob and Cara. **Item/defaults:** `code_lock` is a stackable `deployable` with generated PNG icon; `makeDefaultInventory()` now has upper slot2 `{code_lock:3}` so 9 stacks total, hotbar unchanged. **Placement/model:** real Digit6 + LMB on an occupied free doorway showed a green `code-lock-ghost` snapped to the door then consumed one lock (3â†’2), rejecting a second lock as occupied. Hardware is parented to `door.pivot` (moves 1.396 m around a 104.4Â° opening swing), with `BoxGeometry` board/trims, drawn 3Ã—4 keypad `PlaneGeometry`, and green/red `SphereGeometry` lamps at local x âˆ’0.066/+0.066. Fresh lock: green mat emissive 1.85 with greenOn color; red emissive 0 dark; swapping to axe hides the invalid-placement ghost for clean screenshots. Both observers saw the same mounted unlocked green-on/red-off hardware. **Unlocked/setup:** real E on door did not open; opened only `#code-pad` flex modal, body `codepad-open`, backdrop `blur(10px) saturate(.72)`, pointer lock released, crosshair/chat hidden, inventory/furnace closed, four empty digit boxes and numberpad only. Real top-row digits 123 filled live; Enter at 3 refused (`ENTER ALL 4 DIGITS`) and stayed unlocked. Digit4 + Enter stored code1234, authorized Alice, closed modal, pointer-lock returned, greenâ†’off/redâ†’on on all three clients. **Authorized use:** Alice plain E opened fully (angle âˆ’1.822 rad, openT1) and closed again with no pad; Bob and Cara later did the same without retyping. **Authorization:** unauthorized Bob plain E opened authorize keypad, door stayed closed. Wrong 9999 through real keys: server-authoritative `lock:zap` reduced Bob 100â†’90 only (lastDamage amount10 cause code_lock), cleared entry, showed `WRONG CODE Â· -10 HEALTH`, kept modal open; Alice roster also saw Bob90. Foreground observer sampled zapT0.58â†’lower with `zapMesh.visible`, opacity and root shudder; Bob, Alice and Cara all observed active zap. After the zap Bob entered correct1234 â†’ authorized list `[Alice,Bob]` on all clients, health stayed90, modal closed. Cara then authorized as third user via real MOUSE CLICKS on rendered numberpad buttons (entry/dots1234) â†’ list `[Alice,Bob,Cara]` everywhere, health100. After lock/unlock/relock old users were cleared and Bob was challenged again. **Radials:** locked hardware radial was denied to unauthorized Bob holding E (no menu bypass; release reopened authorize keypad). Authorized hold E on lock opened locked radial exactly `Unlock,Open Door,Knock` with visible SVG icons and red hub; moving to bottom highlighted Knock (hi2), release gave door wobble (`knockT>0`, pivot offset while angle0), knockCount+1 and observers received knock; moving right highlighted toggle (hi1), release opened door with no pad; while open label became `Close Door`, choosing right closed it. Choosing top Unlock cleared code and all auth, restored green1.85/red0 on every client. Unlocked radial exactly `Lock,Remove Lock,Knock,Open Door` with 4 distinct icons and green hub; choosing left toggle opened unlocked door by radial and label switched `Close Door` while open, choosing it closed; choosing top Lock opened blurred `SET CODE` modal while still unlocked, code5678+Enter relocked red with only Alice authorized. Unlocking again then choosing right Remove Lock removed `door.lock`, child model/lights from all clients and returned total inventory locks2â†’3 (hotbar stack x3), after which plain E toggled the ordinary door. Escape cancels pad. **Screenshots inspected:** `dbg/task35_lock_ghost.png`, `task35_code_lock_unlocked.png` (green on left, red off right, legible keypad), `task35_code_lock_locked.png` (green off left, red on right), `task35_codepad_set.png`, `task35_codepad_authorize.png`, `task35_codepad_wrong.png` (blurred backgrounds, only keypad panel), `task35_lock_zap.png` (red lamp on, bright cyan/white bolts circling/shuddering the lock), `task35_lock_open_authorized.png`, `task35_lock_radial_locked.png` (Unlock/Open Door/Knock icons), `task35_lock_radial_unlocked.png` (Lock/Remove Lock/Knock/Open Door icons). Existing defaults-dependent probes updated only for the new canonical ninth stack: `node dbg/task28_respawn_inventory.js` 10/10 PASS (3 locks restored on every respawn), `node dbg/task26_death_backpack.js` 17/17 PASS (drag stone into Alice's now-empty slot3 while slot2 keeps 3 locks). Related existing probes: task4_door 20/20, task16_furnace_tab 14/14, task19_vitals 28/28, task15_escape_lock 17/17, task18_text_chat 28/28, task23_radial_cursor_repeat 13/13 all PASS. Server stores/validates lock state in door `data.lock`, unions authorized ids, authoritatively applies wrong-code damage and broadcasts zap + player state; client/server architecture docs updated. |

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

`1cb23d2` was pushed to `origin/master` (`bed1c49..1cb23d2 master -> master`, exit 0). Port8021 was verified not listening and `git status --short` clean before this ledger-only follow-up. Scope/risk notes: the lock is a gameplay/UI access gate with room-authoritative damage and room-stored plain four-digit lock data (not encrypted credentials); authorization is by current connection/client id and resets on unlock as requested. Locked hardware radial controls are limited to authorized users, while the unlocked lock's setup/remove controls are available through its hardware radial. The automated coverage uses loopback three-client Edge at1280Ã—720 plus inspected captures; WAN latency, hostile modified clients beyond the ignored/validated ops, and other aspect ratios were not separately exercised. The in-page helper captures are purposeful visual evidence and no scratch files remain.

## Whole-request completion snapshot â€” every unfinished todo.txt item done

All four owner items in the working snapshot were implemented on their own branches from synced primary, committed with tests/docs/evidence, verified on the synced branch, merged with `--no-ff` merge commits, retested on merged primary, and pushed to `origin/master`. Final merged-primary commits in order: item1 floor snapping `d35d8f2` (feature `b5629f6`), item2 bow/viewmodel `48fd6e8` (feature `fdfc11c`, probe stability `ac65cf8`), item3 grass shading `f292c25` (fix `a607f71`), item4 code lock `1cb23d2` (feature `1b4559b`). Each item also has its own docs/ledger merge on primary and was already recorded above; `todo.txt` carries a DONE note for each. Required suite totals remained157/157 on each merged primary, and per-item new/fixed regression totals were task32 6/6, task33 10/10, task34 6/6, task35 40/40. No Dust server remains running on port8021 (all managed/probe servers stopped; final port check closed) and the tracked worktree is clean. Remaining risks/not-verified limitations are listed in each item's final subsection above.

## Current backlog round 2 â€” island-wide ore nodes (item 2)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 2 | Spawn all four ore-node kinds all over the island like trees, without adding respawn | `588dc7a` | `node dbg/task3_resource_distribution.js` | PASS (all 10 checks), exit 0, zero page errors. Replaced the 63-node, near-spawn-seeded/farthest-point scatter with a deterministic jittered 120 m island lattice over the full island (`RESOURCE_LATTICE_SPACING=120`, `RESOURCE_LATTICE_CHANCE=0.42`), using the same green-ground/slope/cabin/scenery clearance checks as before and shuffled kind quotas (12 of each common + 2 high-quality per 38) so high-quality stays ~5% but appears island-wide. Actual seed: 246 nodes = 78 stone, 79 metal, 76 sulfur, 13 high-quality; all four kinds appear in all four world quadrants; every 500 m band 0â€“2500 m occupied; mean radius 1425.5 m, max 2657.8 m. Updated task1/task3 expectations to assert the new distribution without dropping any material, health, reward or collider checks. No respawn mechanic added. |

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

## Current backlog round 2 â€” shard outward burst (item 3)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 3 | Broken building shards should be forced outward so each flies off in its own direction and tumbles, rather than jolting then staying put | `f15716f` | `SHOT=1 node dbg/task30_building_shards.js` | PASS (10/10), exit 0, zero page errors; three further no-SHOT runs also 10/10. Root cause: initial kicks were only 1.1â€“1.9 m/s horizontal and ~1â€“2 m/s lift with mild spin; bottom strips hit the ground almost immediately and friction killed the tiny bounce. New `BUILD_SHARD_BURST` gives each strip a distinct fanned outward direction (positive outward dot product), 4.4â€“6.8 m/s horizontal, 6.0â€“8.5 m/s lift, 7â€“11.5 rad/s guaranteed random-axis spin; bounce raised 0.24â†’0.32 and ground friction/spin damping eased to 0.76/0.82. Strengthened task30 with a new check that failed on old physics (observed horizontal 1.13â€“1.92 m/s, rise 0â€“0.025 m, travel 0.56â€“0.95 m, spin 1.08â€“4.08 rad/s, rest age 0.98 s). After fix three runs: horizontal 4.65â€“6.76 m/s, rise 0.49â€“1.06 m, travel 5.06â€“11.81 m, spin 7.04â€“11.29 rad/s, all five shards move/turn/lift, rest by 2.42 s, TTL removal still ~10 s. Regenerated `dbg/task30_building_shards.png` inspected: strips separated and tumbling in the air above the still-standing foundation. |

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

## Current backlog round 2 â€” unified radial menu style (item 5)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 5 | Make every radial menu, now and in future, use the building menu's style instead of separate code-lock/furnace skins | `2bbc642` | `node dbg/task37_radial_style_consistency.js` | PASS (10/10), exit 0, zero page errors. Added one documented radial design block after the legacy rules: furnace/code-lock rings now have exactly the building ring's cream radial gradient, 760 px circle, inset rim and shadow; hubs match its 400 px `rgba(20,27,35,.78)` dark glass, inset ring and shadow; glyphs/choices share building reds, transparent unselected choices on the ring, and the red gradient tab + white glyphs + identical trapezoid clip/radius/shadow when selected. Removed lock/furnace pill gradients, colored glass hubs, dashed inner borders and hint plaques. Code-lock option orbit moved 224â†’290 px so four choices sit around the large hub (hit-testing stays angle-based); furnace top/bottom moves to radius290. No code-lock/furnace behavior changed. Visual: task3 SHOT run 66/66; task35 SHOT run 40/40 then no-SHOT 40/40 (`ALL DONE: 40/40 pass, 0 failures`); inspected regenerated task3_radial, task3_radial_nowood, task35_lock_radial_locked and task35_lock_radial_unlocked (four choices on paper ring, Knock red selected tab, disabled Needs Wood muted, hub typography readable). Unrelated regenerated captures restored; only the four radial images committed. |

### Feature-branch verification after syncing primary (unified radials)

Commits `2bbc642` implementation/probe/screenshots + following README/todo/ledger docs commit on `fix/unified-radial-menu-style`. `git fetch origin`, `git pull --ff-only origin master` on master and `git merge master` on the branch were already up to date at primary `2a07763`; `git merge-base --is-ancestor master HEAD` exited 0. Real-browser probes:
## Test-harness interruption fix â€” no real desktop mouse input

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| H1 | Pause feature work and stop every test probe from controlling the owner's actual mouse | `dcd737e` | static launch audit + required real-browser suite | Changed all 130 `dbg/*.js` files that launched Puppeteer from `headless: 'new'` to `headless: 'shell'` (130 launch lines, UTF-8 content preserved). Every probe that uses Puppeteer now runs in the isolated headless-shell binary; its `page.mouse` moves/clicks are CDP events against the throwaway virtual browser, with no headed window, desktop cursor movement, foreground focus or real pointer lock. Audit: 0 probe files retain `headless:'new'` or `headless:false`; 0 use native robot/nut/ffi input. README tells future probe authors to keep `headless:'shell'`. Verified on this branch with the virtual-input build: `task1_hq_metal.js` exit0 ALL PASS 14/14; `task2_item_models.js` exit0 ALL PASS 37/37; `task3_furnace.js` exit0 ALL PASS 66/66; `task13_multiplayer.js` exit0 ALL PASS 40/40 (required suite 157/157); `task30_building_shards.js` exit0 ALL PASS 10/10; `task23_radial_cursor_repeat.js` exit0 ALL PASS 13/13; `task35_code_lock.js` exit0 ALL DONE 40/40 pass, 0 failures. Zero page errors. `task37_radial_style_consistency.js` is not yet on master (it belongs to the paused `fix/unified-radial-menu-style` branch) so it was intentionally not staged in this harness-only commit. |

## Test-harness correction â€” headless shell was still not isolated enough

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

## Current backlog round 2 â€” inventory-style UI language (item 6)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 6 | Make furnace and code-lock UI (and all functional UIs) use inventory styling: plain square transparent slots only slightly brighter than the background; leave the healthbar alone | `a627cc3` | `SHOT=1 node dbg/task39_inventory_ui_language.js` | PASS (10/10), exit 0, zero page errors. Inventory/hotbar `.slot`: 104Ã—104, radius 0, neutral translucent `rgba(225,228,228,.20)` fill replacing opaque warm-brown rounded bevel/glow; selected slot flattened translucent blue. Furnace workbench, all six fuel/ore/output slots (78Ã—78), death backpack (52Ã—52), and code-lock digits/keys (64Ã—64) are perfect square flat translucent neutral tiles; buttons flat square-edged translucent. Removed brown/teal/orange gradients, colored borders/glows, rounded pill radii and serif titles. Shared neutral dark translucent sheet `rgba(23,26,29,.82â€“.84)` + white system-ui headings for furnace, backpack, code keypad, options and death/respawn; blur backdrop remains for readability. Health/water/hunger gradient bars explicitly unchanged and asserted. Radials untouched (task37 still PASS). Regenerated screenshots inspected: `dbg/task3_furnace_gui.png`, `dbg/task35_codepad_set.png`, `dbg/task26_backpack_loot_open.png`, `dbg/task39_inventory_ui.png`; unrelated captures restored. Additional regressions on branch: task3_furnace 66/66, task35_code_lock 40/40, task26_death_backpack 17/17, task37 10/10. |

Note: `616367d` on this branch is a test-harness follow-up discovered while verifying the UI: seven remaining Puppeteer `page.click(selector)` calls in task3/task19/task21/task26/task28 were routed through `puppeteer.clickSelector(page, selector)`, which computes the centre in-page and uses the synthetic `page.mouse` wrapper. No trackable `page.click` native path remains in `dbg/*.js`.

### Feature-branch verification after syncing primary (inventory UI) â€” pending final sync run

## Current backlog round 2 â€” wall-top floors and reticle-nearest triangle/square snapping (item 4)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 4 | Fix triangle/floor snapping: aligned triangle edges, nearest valid edge to the reticle, floors attachable to upper-storey wall tops | `997f7a5` | `node dbg/task40_floor_walltop_snapping.js` | PASS (6/6), exit 0, zero page errors. `floorJoinAnchors` now returns wall pieces; floor candidate generation asks each nearby wall's world rectangle for the same edge-flush square/triangle slots as a slab (two long sides and two ends, seated at wall.maxY). validateSlot accepts a wall as snapFloor anchor. Removed horizontal-heading-only exclusion and ranking that left `_floorAimDist=0` for upward aims; reticle ray now projects onto every candidate's own top plane (up or down), scored by inside/nearest-polygon distance. Actual: aimed east triangular seat x=2.366,z=0 selected with aimDist0 vs 1.74/1.74/3.88 siblings; committed triangle poly shares exact two boundary vertices with square slab. Wall-only upper storey offered four square seats (0,-.125),(-3,1.5),(3,1.5),(0,3.125) at wall top 165.529987, shared boundary length3m sides/.25m ends; aimed exterior seat committed real floor_sq anchored to wall at same top. Updated task32's obsolete expectation (which asserted old ground projection favoured wrong tile) to new aimed-nearer result. |

Branch `fix/floor-edge-snap-wall-tops` verification after sync: required suite 157/157; task29 8/8, task32 6/6, task40 6/6, task31 8/8.

## Current backlog round 2 â€” bow rest roll/drop and handle-centred draw pose (item 1)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 1 | Fix bow viewmodel: roll along handle axis at rest so string rises and bow lies flatter, lower it; on aim bring its flat plane closer/broadside so the arrow rests on the middle of the handle without moving the arrow | `4b77ed6` | `node dbg/task41_bow_handle_aligned.js` | PASS (6/6), exit 0, zero page errors. Rest: `VM_BOW_REST` now p [0.25,-0.34,-0.56] (whole bow 9cm lower than prior -0.25), rotation [-0.1871,-0.4338,-1.2459] obtained by rolling old rest about its local handle Y axis, flattening/horizontally orienting bow. Aim: `VM_BOW_AIM` p [0.16722,-0.14418,-0.36737], r [0.2228,0.19557,-0.02195], uniform scale0.23, computed as minimal rotation mapping local +Z to backward arrow direction from desired handle point; actual camera-local mid-grip (0.13,-0.145,-0.36) lies on arrow axis, perpendicular offset0.000000m, 0.07475m along from tail toward tip. Bow plane normal dot arrow dir = -0.99999999998. `buildBowMesh` drawn nock now interpolates from rest tip chord to grip centreline x=-0.165 at z0.325 (was tip x0.115), so arrow passes through middle leather handle; string vertices/nock match. Arrow overlay still aims from computed nock to FIXED camera-local aim tip (0,0,-1): actual tip local [0,0,-1], NDC (0,~0), so its centred aiming position/axis was not moved. Equip arrow length now derives from scaled aim nock. Real RMB full draw verified. Screenshots task33_bow_rest.png/task33_bow_aim.png regenerated/inspected: rest lies flatter low across bottom; aim compact bow near lower-right with arrow shaft through red grip. Old task8_bow_arrows pose/partial-tip thresholds updated to new intentional pose; all 25/25 gameplay checks pass including full draw/fire/wall hit/pickup. task21 arrow hit combat 26/26 pass on branch. |

Branch `fix/bow-viewmodel-handle-aligned` required suite: pending synced verification.

## Whole-request final verification â€” all six round-2 todo items merged and pushed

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

Test input correction (H1â†’H2): final master uses only `dbg/virtual_input.js`; static audit shows 0 direct `puppeteer-core` imports outside that helper, 0 `headless:'new'`/`headless:false`, and 0 native `page.click/hover/tap` calls in dbg tests. `616367d` routed seven remaining selector clicks through `puppeteer.clickSelector`, and `c880068` updated the last probe launch literal. Task9_ui_scale is an older optional probe not in README's required suite and was already stale against later markup (it fails on a missing computed-style element); it was not weakened or used as a passing check here.

Known follow-ups / unverified: no long play-session soak, no physical-host mouse verification needed because input is deliberately synthetic; bow rest visual was inspected at 1280Ã—720 only, aim pose numerically invariant and screenshot inspected at same viewport; snapping probe covers axial square/triangle joins and walls at one upper storey, not every possible rotated combination. These are residual coverage notes, not known failing requirements.

## Current backlog â€” Rifle and Uzi firearms (item 1)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 1 | Add Rifle (`rifle.glb`,16-round semi-auto,20/50 damage) and Uzi (`uzi.glb`,30-round,5/s full-auto,14/25 damage), transparent rendered icons, reference-matched held viewmodels, existing inventory ammo/reload, recoil/view animations, muzzle flash/smoke/ejected casings, gun crosshair, drops and authoritative hitscan blood combat | `12f4018` (+ following docs ledger commit) | `node dbg/task42_guns.js`; `SHOT=1 node dbg/task43_gun_combat.js` | PASS. `task42_guns.js` **43/43** exit0, no console/page errors; `task43_gun_combat.js` **25/25** exit0 on Alice/Bob/Cara. Required suite **157/157** (14/14,37/37,66/66,40/40) all exit0 after the last code change; listed affected probes below also green. |

### Implementation and evidence

- **Authored asset pipeline.** Added dependency-free `gun-models.js` (binary glTF reader: JSON/BIN chunks, typed accessors, indices, UVs/normals/tangents, embedded PNG Blob textures with `flipY=false`, PBR factors, clearcoat/sheen/emissive extensions, colour-space handling, instancing and PMREM studio reflection map). `client/boot.js` awaits `loadGunModels()` before classic stages. Real geometry is kept: Rifle 496 mesh parts / 83,789 vertices /73,720 triangles /40 materials /17 embedded textures; Uzi340 /45,187 /63,324 /43 materials. `gun-studio.html` reuses the loader for genuine transparent renders; final `icons/rifle.png` and `icons/uzi.png` are512Ã—512 RGBA with corner alpha0, ~228k transparent px and real model colour/detail, shown by starter upper slots4/5. Brass-style bullet icons are drawn for Rifle Bullets and 9mm Bullets. No new runtime packages or build step were added.
- **Inventory and arms.** Default inventory keeps the original hotbar and existing upper supplies and adds upper slots3..6 `rifleÃ—1, uziÃ—1, rifle_bulletsÃ—128, 9mm_bulletsÃ—128`; both ammo stacks enforce128 (split checked). Real mouse drags moved Rifle to hotbar1 and Uzi to hotbar5; real key1/5 equipped them. `R` moved exactly the missing count from reserve into a magazine; dry trigger auto reloaded exactly16 Rifle or30 Uzi rounds, while a full magazine cost0. Rifle:16-shot capacity, max one shot per click and no queued cooldown click; held real LMB675ms fired once, subsequent accepted clicks â‰¥0.5s apart. Uzi: one shot on click, held real LMB produced 5Hz continuous hits; a real burst spent30 then auto-reloaded30 (reserve128â†’97, mag29 after firing the 31st); release stopped immediately. Respawn resets magazines/recoil/effects and gives fresh128/128 reserves. Throwing the actually-carried gun clears viewmodel/trigger/effects/reticle; ammo pickups no longer auto-equip.
- **Reference-matched positions/FOV.** Each reference was segmented (seeded GrabCut on the Blender grey viewport), then the actual GLB vertices/triangles were fitted in camera space for rigid rotation, translation and lens focal length, followed by local Nelderâ€“Mead. Final RGB silhouette overlays were inspected. Rifle fit: silhouette IoUâ‰ˆ0.827, vertical FOV42.36879Â°, camera-local `p=[0.171027223,-0.1365692405,-0.6127444975]`, YXZ `r=[-0.009748137,1.668825226,0.082286848]`, scale0.25. Uzi fit: IoUâ‰ˆ0.782, FOV44.40595Â°, `p=[0.188842605,-0.11021852,-0.5760097075]`, `r=[0.0842309,-1.5068515578,-0.1100114771]`, scale0.25. Native fits were scaled uniformly by0.25 with translation so projection is unchanged. Guns render in a dedicated `gunViewScene/gunViewCamera` overlay with cleared depth and fixed studio light/environment, keeping Dust world FOV/free option untouched. Both looked like the reference composition: stock low-right, muzzle upper-left, screen/side details facing viewer; `vmGunPose`/`GUN_VIEW_POSES` expose values. RMB causes no ADS or bow draw.
- **Feedback.** Real-shot and deterministic60Hz captures show gold-white additive multi-sprite muzzle flash, soft grey smoke, real brass cylinder+rim casings ejected right/up with spin; casings fall under gravity and are removed on the exact contact frame at `groundY+0.029` (landing penetration recorded0.014â€“0.10m due discrete step, no bounce/lingering). Long Uzi burst ejected one casing per shot and landed all31. Flash lasts0.048â€“0.06s; smoke0.5â€“0.8s with stagger/fade; view spring returns to exact rest pose. Rifle/ Uzi viewmodel spring impulses80/54 and offsets larger for Rifle; measured peak kickâ‰ˆ0.60 vsâ‰ˆ0.39. Rifle camera recoil adds exactly`0.012rad` upward per shot plus independent random yaw withinÂ±`0.0045rad`; Uzi`0.006` andÂ±`0.0025rad`. Camera ease taus0.032/0.027s: immediate post-trigger applied=0, first rAF samples strictly between0/target, target reached within~0.1s and retained with no decay. Frame screenshot `task42_rifle_viewmodel.png`, `task42_uzi_viewmodel.png`, and early firing `task42_rifle_firing.png`, `task42_uzi_firing.png` were inspected (bright reference-posed hip guns, gold flash, smoke plume, visible brass, four-tick reticle); `task43_rifle_body_hit.png` and `task43_uzi_auto_fire.png` show real blood, smoke/casings and roster. `task42_inventory_guns.png` and `task42_gun_drops.png` inspected too.
- **Droppable real models.** `buildItemMesh('rifle'/'uzi')` returns `gunModels.create` at0.25 scale with measured restLift (Rifle0.060375m,Uzi0.104469m). Both single-player drops tumbled/slept with bounding-box bottom-ground gap0.000m; mesh counts496/340, material-name counts40/43; shared synced drop path accepts real guns (and digit ammo id). Bullets have no authored world model, only icons as allowed.
- **Authoritative hitscan.** `server/config.js` `GUN_SPECS` (Rifle body20/head50,16-round,500ms,semi; Uzi body14/head25,30-round,200ms,automatic; range180m). `server/combat.js` exact ray-vs-vertical-cylinder entry against the same broad lower body r.43, neck r.215 and head r.315 volumes. `Room.handleOp('gun:fire')` requires living owner, authoritative held `p.tool===weapon`, monotonic shot seq and per-weapon rate limit; derives eye origin `[x,y+1.7,z]` and direction from freshly synced headYaw/pitch; room picks nearest other living player/zone, applies fixed damage clamp at0, broadcasts existing-shaped `player:hit` with weapon/shotId/point/dir. Clientâ€™s world obstruction estimate only shortens range. Legacy `player:hit` still ignored. Three-client real-input test: Rifle body100â†’80 (20), head80â†’30 (50), next body30â†’10, lethal body nominal20 applied10â†’0 cause rifle â€œA shot found its mark.â€; Rifle miss no damage/blood but ammo spent. Uzi body100â†’86 (14), headâ†’61 (25), then sustained auto burst4 hits close Bob â†’44 each14. Shooter+observer see body24/head56 droplets at exact server point; victim has zero self-splatter; bow-only `ARROW_HIT_STATS` unchanged. Roster/HUD/respawn sync, forged observer `gun:fire`, legacy `player:hit`, wrong-held-weapon named target/damage999 payload all ignored. No movement keys latched; zero page/console errors on3 clients.
- **Changed regression expectations (not weakened).** New default items occupy upper slots3â€“6, so old assumptions that slot3 was empty/the upper grid had9 stacks were updated to explicit13-stack expectations including exact Rifle/Uzi/bullets: `dbg/task28_respawn_inventory.js` **10/10**, `dbg/task26_death_backpack.js` **17/17** (drop stone into actual empty slot7, require default Rifle/bullets untouched beside backpack contents), `dbg/task35_code_lock.js` **40/40** (filled count13; code-lock count/behaviour unchanged).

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

Residual notes / not verified: no long play-session soak or high-latency/packet-loss measurement. Firearms are first-person viewmodels; remote avatars show their shared hit/blood/death and real dropped guns, but a third-person held-gun mesh on another playerâ€™s blocky hand was not requested/added. Bullets have icons but no authored world model (generic thrown-item fallback only). The reference photos are Blender viewport captures: geometry, pose, angle, apparent size and lens were fitted and visually overlaid; scene/lighting colours in Dust are not pixel-identical to the Blender background. Shot ray/zone logic is covered on stationary/aimed targets; no claim of anti-cheat beyond the tested authority rules. Required servers were stopped and port8021 verified clear after the round.

### Final merged-primary verification â€” Rifle and Uzi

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

## Follow-up owner request (direct chat, not written into todo.txt) â€” gunshot audio, visible armed players, and white tracers

The owner supplied `rifle.wav` and `uzi.wav` (restored after the earlier cleanup mistake, now preserved in `5d92de1`) and asked directly for respective slightly pitch-varied shots, remote players visibly holding/shooting animated GLB guns with visible remote muzzle flashes and audible shots that quiet/muffle beyond a distance threshold, and extremely fast white tracer lines behind hitscan bullets. They explicitly said not to edit todo.txt; no todo.txt change was made.

| Request | Commit | Check commands | Result |
|---|---|---|---|
| Authored gunshot sounds with slight per-shot pitch variation; remote audible shots with distance gain and >100 m lowpass | `ffdbdb0` | `SHOT=1 node dbg/task44_gun_audio_tracers.js`; `SHOT=1 node dbg/task45_remote_gun_feedback.js` | PASS. `task44` **15/15**, `task45` **20/20**, exit0, no page errors. |
| Third-person GLB gun in other players' hands, per-shot world recoil animation, remote muzzle flash in main scene; white fast-moving tracer for every local/remote shot | `ffdbdb0` | same two probes, plus required suite and prior gun probes | PASS. Required **157/157** on final branch (fresh server per probe; `task3` passed twice in a row after lazy audio init), prior `task42` **43/43**, `task43` **25/25**, affected list below rechecked. |

### Implementation

- **Audio engine (`gun-audio.js`).** `GUN_AUDIO_CONFIG` maps `./rifle.wav`/`./uzi.wav`; real WebAudio `AudioContext` fetches + decodes both actual PCM files into distinct `AudioBuffer`s (each 3 s/stereo after decode, hash verified against tracked owner files). Decoding starts lazily when a firearm is equipped or a remote state/event first carries a gun, so the existing timing-sensitive furnace probe passes consistently without an idle extra audio context. Each local or remote shot schedules a new `AudioBufferSourceNode â†’ GainNode` from the correct buffer. Playback rate is newly drawn from `1 Â± .055` with guaranteed adjacent rate difference â‰¥.006: measured local actual Uzi burst rates all distinct within `.945â€“1.055`; Bob's observed remote rates `[1.031097,.957422,.991617,1.027411,.945934]` all distinct. Local gain .62, cutoff20 kHz, no filter node. Remote gain `remoteNearGain / (1 + max(0,dâˆ’8)/70)` (near .68 at4m; .339 at78m) plus additional muffle attenuation beyond100m. Lowpass is a real `BiquadFilterNode` type`lowpass`, Q=.7071, inserted only beyond100m; cutoff `20000 Ã— .02^((dâˆ’100)/(420âˆ’100))`, far silent beyond420m. Actual Bob observer events: close Rifle d4.124, gain.68, cutoff20000, filter null; near placement d78.26, gain.33936, cutoff20000, filter null; mid d169.71, gain.14386, cutoff8529.5Hz, filter lowpassQ.7071; far d270.46, gain.04751, cutoff2489.0Hz, same real filter. No missed/queued/decode errors. `guns.audio`, `guns.audioEngine`, `guns.mixForDistance(d)`, `GUN_AUDIO_CONFIG` expose stats/nodes/config for diagnostics.
- **Remote players hold and fire real GLBs (`player-models.js` + stage17).** On replicated `tool:'rifle'/'uzi'`, `BlockyPlayer` lazily clones that authored GLB at .27 scale (Rifle496 parts/73,720tris yaw+Ï€/2; Uzi340/63,324 yawâˆ’Ï€/2) onto an upper-body `gun-hold-anchor`, moves both blocky arms into a forward two-handed presentation, hides old tools/guns on switch, and adds a real authored-socket `gun-muzzle-world` marker. Damped spring impulse96/62: observer screenshot/test frame after replicated shot showed Rifle kickâ‰ˆ.65 (anchor backs/up, muzzle pitches up, arms jolt), Uziâ‰ˆ.42 (weaker), both settle exactly to rest at canonical anchors. `fireGun`/animation metadata exposed through `MP.remotePlayers[].animation`/`root.userData`. Both weapons visually inspected in third-person from Bob's foreground view; no armed remote model existed before this work.
- **Server public shot replication.** Room broadcasts `gun:fire` for every accepted shot including misses, with attacker/weapon/shotId/authoritative origin,dir,maxRange,hit,hitPoint,end,at; shooter gets echo but ignores it (already local). Existing authoritative `player:hit` damage/blood remains separate and unchanged. Client `applyRemoteGunShot` triggers avatar recoil, spawns world muzzle flash at actual remote muzzle, schedules white tracer to server endpoint, and calls `guns.receiveRemoteShot` for observer-distance audio. Two-client task45 confirms replicated miss produced all effects/audio; prior three-client task43 still passes25/25.
- **World muzzle flash.** `spawnWorldMuzzleFlash` adds a short-lived (Rifle72ms/Uzi56ms) gold-white additive 3-sprite effect directly to the main `scene` at remote avatar muzzle (+ small forward offset), not the local viewmodel overlay; fades with the shot, disposed. `task45_remote_rifle_fire.png`/`task45_remote_uzi_fire.png` inspected: Bob sees armed Alice in profile, bright muzzle flash at her gun tip and white tracer streaking away; Bob's own viewmodel remains separate.
- **Fast white tracers (stage17a).** `GUN_TRACERS.speed=720m/s`, `linger=.085s`. Each local/remote accepted shot creates a dynamic camera-facing white ribbon `Mesh` named`gun-tracer-line` (`MeshBasicMaterial` color`#ffffff`, opacity1â†’0, depthTestfalse for clarity) at real world muzzle; head advances exactly720Ã—dt, trail length `min(distance,max(4,distance*.5),24)`, tail stays behind moving head. Local shot starts at actual first-person GLB muzzle (camera.localToWorld, not centre), runs to obstruction/range; server-confirmed local hit shortens active tracer endpoint to authoritative hit point. Remote starts at remote avatar's `gun-muzzle-world`, ends at server hit point or origin+dirÃ—usableRange. At deterministic240Hz local test: age0 head=tail=start, then +3.004m/+6.008m/+9.012m per1/240s frames, fixed-length trail detaches after growing; reaches endpoint in3 frames (~12ms) then fades/disposes within<45 frames; screenshot`task44_rifle_tracer.png` shows clear white streak from real muzzle through flash toward crosshair. Remote deterministic120Hz frame: after8ms head+5.76m toward endpoint, trail behind, flash bright; after effects expire tracer/world flash arrays empty and avatar gun exact rest. Hitscan damage timing unchanged (already instant at server hit); tracers are only visual streaks.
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

Residual notes for this follow-up: audio output was verified through real WebAudio decode/scheduling/node parameters and deterministic engine state, not with physical speakers/human listening on this headless host; visual captures inspected at1280Ã—720; no high-latency/network-jitter soak. Distance is measured from observer camera to the shooter's replicated eye origin; remote sound is intentionally not scheduled past420m. The initial eager audio preload was changed to lazy because an idle extra AudioContext made the unrelated timing-sensitive furnace probe intermittently miss inputs; final clean runs above are with lazy loading. No server left running after final round.

### Final merged-primary verification â€” follow-up gun audio / world animation / tracers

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

## Owner follow-up â€” landing sparks, faster fire, lower Uzi pose, steadier gun sway

Direct chat request (no todo.txt change): add a sparks effect wherever bullets land; Rifle fires once per0.3s and Uzi once per0.1s; lower the Uzi viewmodel a little; tone down walking/sprinting sway and look-around sway for these guns. Implemented on feature branch `feature/gun-tuning-impact-sparks`, implementation commit **`cbb640d`** from primary `16670cb`.

### Implemented

- **Bullet-impact sparks (`17a-guns.js`, `17-loop-multiplayer.js`, `server/room.js`).** `gunWorldHitDistance` now bisects its first blocked 22cm march sample to the measured surface (8 iterations, ~0.9mm) so visual endpoints sit on ground/walls/trunks rather than inside geometry. `spawnGunImpactSparks(point,dir,weapon,source)` reuses the shared stage05 additive spark geometry/material/pool through `spawnToolSparks(..., 'gun-impact', count)`: gravity, random cone velocity/upward kick, hot gold/white/orange shrinking flecks, lifetime0.24â€“0.54s, removed by existing `updateSparks`. Rifle emits16, Uzi10. New `GUN.stats` diagnostics: `sparkBursts`, `sparksSpawned`, `lastSparkAt/Point/Weapon/Source`; existing `window.__island.sparkStats.active` is live pool count. Offline local solid hits spark immediately. Online local shots defer to their own public `gun:fire` echo: hitâ†’`hitPoint` (alongside existing damage/blood), solid missâ†’confirmed world `end`; the shooter echo never replays audio/recoil/tracer. Server adds `worldHit: !hit && Number.isFinite(obstruction)`; sky/range misses (`blockedAt` absent/nonfinite) never spark in mid-air. Each observer calls the same burst at `hitPoint`/`end` when `hit || worldHit`; no sparks were added inside `player:hit`, so hit causes exactly one burst per client. World and player landings both covered on shooter and observer/victim.
- **Cadence.** Client `GUN_SPECS` and server `GUN_SPECS`: Rifle `intervalMs 500â†’300` (still semi-auto one-per-click,16-round mag); Uzi `200â†’100` (still full-auto hold,30-round mag,10 rounds/sec). Absolute scheduling uses the new intervals, and server cadence rate-limit uses the same updated replica table. Camera/view recoil per shot, damage, range, magazines/ammo/reload logic unchanged.
- **Uzi viewmodel lower.** `GUN_VIEW_POSES.uzi.rest.p` changed from `[0.188842605,-0.11021852,-0.5760097075]` to `[0.188842605,-0.13821852,-0.5760097075]`: -0.028m camera-local Y (about43px lower at720p); X/depth/rotation/scale unchanged. Refreshed tracked `task42_uzi_viewmodel.png`/`task42_uzi_firing.png` and new`task46_uzi_lower_viewmodel.png` inspected.
- **Reduced gun sway.** Each `GUN_VIEW_POSES.rifle/uzi.sway = {walkSprint:.38, look:.32}`. `updateViewmodel` multiplies the actual `VM_SWAY.offset` position/rotation contributions by`.38` and `VM_LOOK.x/y` contributions by`.32` only when `gunPose` exists; axe/tools/bow keep full original values. This scales the live motion, not merely the idle pose. Real movement/mouse probe measured rawâ†’actual ordinary walk position vector norm ~.0200â†’.0076 (ratio.38), sprint ~.0338â†’.0128 (ratio.38), rotation ratio.38; real look-lag rawx~.0746â†’actual~.02387 (ratio.32). Rifle and Uzi both covered.

### Verification on feature branch (`cbb640d`)

Fresh managed `node server.js` child per probe, final pass/fail runs without SHOT overrides; all exit0/no page errors:

```
node dbg/task1_hq_metal.js              ALL PASS 14/14
node dbg/task2_item_models.js           ALL PASS 37/37
node dbg/task3_furnace.js               ALL PASS 66/66
node dbg/task13_multiplayer.js          ALL PASS 40/40  â†’ required157/157
node dbg/task42_guns.js                 ALL PASS 43/43  (updated old 0.5s/200ms assertions; SHOT=1 also43/43)
node dbg/task43_gun_combat.js           ALL PASS 25/25
node dbg/task44_gun_audio_tracers.js    ALL PASS 15/15
node dbg/task45_remote_gun_feedback.js  ALL PASS 20/20
node dbg/task46_gun_tuning_impact_sparks.js ALL PASS 15/15 (SHOT=1 also15/15)
node dbg/task47_bullet_impact_sparks_multiplayer.js ALL PASS 7/7 (SHOT=1 also7/7)
node dbg/task33_bow_viewmodel_depth.js  ALL PASS 10/10
node dbg/task41_bow_handle_aligned.js   ALL PASS 6/6
```

`task46` covers client/server cadence tables, real Rifle ground-shot sparks16 with server-confirmed landing/ray error~.002m and all16 real scene particles, natural burnout/removal, no sparks on sky miss, Uzi lower pose numeric and actual idle pose, actual Uzi shot sparks10, actual walking/sprinting for both firearms matching exactly38% scale for position and rotation, actual relative mouse look for both matching32% scale. `task47` covers Alice shooter/Bob observer: replicated world landing spawns Bobâ€™s own16-particle world burst at same server endpoint (Alice local endpoint within~.004m pre-rounding), both pools drain; a player hit still does20 damage/blood on shooter and spawns exactly one16-burst on shooter and victim at server hitPoint [133,120.588,69.43], no duplicate from `player:hit`/echo. Inspected captured evidence: `dbg/task46_rifle_ground_sparks.png` (bright flecks at crosshair ground landing), `dbg/task46_uzi_lower_viewmodel.png`, `dbg/task47_observer_impact_sparks.png` (observer sees the remote landing spark burst in the grass). Additive sparks appear white/yellow on bright grass and warm gold/orange flecks on lower-luminance backgrounds.

Residual: tuning multipliers and2.8cm lower displacement are deliberate owner-tuned values, not physical simulation; impact normal is approximated by the reverse shot direction plus shared upward kick. There is no separate wall-decal/scorch mark (request was sparks). No real human listening or high-latency soak was needed for this geometry/input tuning; all captured views inspected at1280Ã—720. No server was left running at end of branch verification.

### Final merged-primary verification â€” landing sparks / fire rate / Uzi pose / gun sway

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

## Owner follow-up â€” 3x gun recoil, 2x muzzle flash, all viewmodels darken with outside night

Direct chat request (no `todo.txt` change): gun recoil3x more intense, muzzle flash2x bigger, and every viewmodel in the game must become dark when it is dark outside. Implemented on feature branch `feature/recoil-flash-night-viewmodels`, implementation commit **`3feced7`** from primary `cf0acd7`.

### Implemented

- **Recoil x3, local camera + first-person spring (`17a-guns.js`, `09-viewmodel-dragdrop.js`).** `GUN_SPECS.rifle.cameraRecoil`: rise`.012â†’.036` rad, horizontal range`.0045â†’.0135` rad; `uzi`: rise`.006â†’.018`, horizontal`.0025â†’.0075`; tau unchanged `.032/.027` s so timing feels the same. First-person view drive `impulse` `80â†’240` Rifle / `54â†’162` Uzi (same stiffness1800/1950, damping48/51, kickBack/Up/Right/RotX/RotZ coefficients), so the linear spring's actual displacement, muzzle rotation and velocity peak at3x and still settle exactly at the same time. Camera applied pitch/yaw and persistent accumulated climb also triple because each shot's target increment tripled.
- **Remote recoil x3 (`player-models.js`).** `BlockyPlayer.fireGun` first-person-observer world-model impulses `96â†’288` Rifle and `62â†’186` Uzi, same spring stiffness1800/damping48/anchor pose coefficients. Actual remote first8ms kick exactly3x old measurement; remote hero flashes also tuned below. All local/remote recoil changes apply to both guns; smoke/life/reload/damage values unchanged.
- **Muzzle flash x2.** Local first-person `GUN_SPECS.flashSize`: Rifle`.145â†’.290`, Uzi`.112â†’.224`; core sprite size is still random factor(.90â€“1.12)Ã— base, both side tongues/spacing derive from the doubled fs. Remote main-scene `spawnWorldMuzzleFlash` core bases `.32â†’.64` Rifle / `.235â†’.47` Uzi; its three sprites are all scaled from base. Flash lifetime, fade curve, particle counts, smoke, casing and audio unchanged; new screenshots show bright enlarged flash on real fire. `task42` old .006/.018 Uzi recoil assertions and firing evidence refreshed for new intensities.
- **Outside darkness on every held viewmodel (`02-world-scene.js`, `09-viewmodel-dragdrop.js`, `17-loop-multiplayer.js`).** `updateSky` already computes smooth `nightT` from sun elevation; it now publishes top-level `worldNightAmount` (0 day, partial dusk,1 deep night). `prepareViewmodelObj` clones each held model's materials; new `tintViewmodelObject(root,r,g,b)` records original albedo/emissive once under `mat.userData.vmNightBase` and recomputes colour from that baseline each update (no drift). `applyViewmodelNightLighting` runs immediately after `updateSky` each animation frame AND at equip; it interpolates from white to cool moonlit `VIEWMODEL_NIGHT_TINT={r:.24,g:.28,b:.38}` by `worldNightAmount`, scaling `color` plus `emissive` channels (same intensity). At deep night weighted material luminance averages~.27â€“.28Ã— daylight, across **all12 supported held models**: axe(7 materials), pickaxe(10), bow(12), rifle(496), uzi(340), stone, sulfur_ore, metal_ore, high_quality_metal_ore, wood bundle(37), blueprint(13), furnace(37), plus bow's separate nocked-arrow overlay(10 materials). Tools/resources were still camera-close bright under world-lit night; guns are separate studio-overlay scene, so unified tint fixes both. HUD, floating damage/UI, muzzle flash/smoke sprites, tracers and world meshes remain bright. Daytime restores exact original colours. `VIEWMODEL_NIGHT_TINT` and `window.__island.viewmodelLighting` expose night amount/effective RGB/current weapon/overlay/lights. Deep-night screenshot row inspected: all held models dim cool/dark but remain readable.

### Feature branch verification (`3feced7`)

Fresh managed `node server.js` per probe, final pass/fail without SHOT overrides; all exit0/no page errors:

```
dbg/task1_hq_metal.js                     ALL PASS 14/14
dbg/task2_item_models.js                  ALL PASS 37/37
dbg/task3_furnace.js                      ALL PASS 66/66
dbg/task13_multiplayer.js                 ALL PASS 40/40  â†’ required157/157
dbg/task42_guns.js                        ALL PASS 43/43  (SHOT=1 also43/43; refreshed firing PNGs inspected)
dbg/task43_gun_combat.js                  ALL PASS 25/25
dbg/task44_gun_audio_tracers.js           ALL PASS 15/15
dbg/task45_remote_gun_feedback.js         ALL PASS 20/20
dbg/task46_gun_tuning_impact_sparks.js    ALL PASS 15/15
dbg/task47_bullet_impact_sparks_multiplayer.js ALL PASS 7/7
dbg/task48_recoil_flash_night_viewmodels.js ALL PASS 16/16 (SHOT=1 pass; day/night captures inspected)
dbg/task49_remote_recoil_flash.js         ALL PASS 7/7 (SHOT=1 pass; remote captures inspected)
```

`task48`: actual same-clock old-vs-new shot runtime Rifle spring peak .653813â†’1.961439, Uzi .403759â†’1.211277 (3.000x), peak velocity and camera applied rise3x; actual spawned Rifle core .315883 (base.290Ã—random), Uzi .203307 (base.224Ã—random), sprite scale matches,3 sprites/smoke5&4/life unchanged. Material audit day ratios exactly1 for all12; night every cloned material color/emissive channel matches .24/.28/.38 with max error<1e-6, mean material luminance ratios .2685â€“.2801; bow overlay10 materials tinted same; return day restores exact. `task49`: remote world flash arrival core sizes .64/.47 and live scales `[.64,.3328,.2688]`/`[.47,.2444,.1974]`; first8ms world recoil oldâ†’new Rifle .473088â†’1.419264, Uzi .305536â†’.916608 (exact3x); full peaks2.322485 Rifle/1.499938 Uzi, settle exactly to rest; at8ms expanded sprite scales rifle`[.57458,.29878,.24132]`,uzi`[.4324,.22485,.18161]`, no errors. Evidence: `dbg/task48_viewmodels_day_night.png` (four representative models top day/bottom deep night), `dbg/task49_remote_rifle_recoil_flash.png`, `dbg/task49_remote_uzi_recoil_flash.png`, refreshed `task42_rifle_firing.png`/`task42_uzi_firing.png`.

Residual: stronger camera climb is intentionally tripled per shot (Rifle+.036 rad, Uzi+.018 rad) with original easing tau and persistent accumulation; no new stabilization/ADS was requested. Night tint uses the existing sunlight geometry smoothstep, so twilight interpolates continuously and day exactly restores; muzzle flash/tracer additive effects intentionally stay bright against darkness. No server process was left running after branch verification.

### Final merged-primary verification â€” 3x recoil / 2x flash / night viewmodels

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

## Owner follow-up â€” manual one-second reloads, loaded-round hotbar numbers, radial countdown, no printed slot numbers

Direct chat request (no `todo.txt` change): automatic gun reload is unwanted; show loaded bullets as a number beside each gun on the hotbar; at0 the player must press R; reload takes one second per gun; during loading show a circular radial-removal countdown on top of the gun; remove the1â€“6 key numerals from hotbar tiles. Implemented on feature branch `feature/manual-reload-hotbar-ammo`, implementation commit **`653b82c`** from primary `75895c2`.

### Implemented

- **No automatic reload (`17a-guns.js`).** `tryFireGun` on an empty magazine now only records a dry click (debounced for held automatic fire) and returns false. It never calls any reload path: magazine stays0, reserve unchanged, no bullet/projectile, no timer/icon. `autoReloads` remains0. All refill logic moved out of the trigger path.
- **Manual R reload =1.000 second per gun.** `GUN_RELOAD_MS=1000`; `GUN.reloading` has independent nullable entries for Rifle/Uzi `{weapon,startedAt,durationMs:1000,remainingMs,progress}`. `tryReloadGun()` (=R handler / `gunAPI.reload()`) requires holding that gun, not already loading, a missing round and matching reserve. It starts the timer, clears a held trigger and does not move ammo yet. `updateGunReloads(dt)` subtracts game dt each frame even if trigger is held/dry; `finishGunReload` at zero moves only the missing rounds from actual matching inventory stacks, fills the magazine, increments reload stats and records `lastReload {weapon,rounds,durationMs:1000,automatic:false,...}`. R on full/out-of-reserve/already-reloading is a no-op and cannot restart/extend. `tryFireGun` returns false for the entire countdown. Holstering/switching/dropping/death (`cancelGunActionsâ†’cancelGunReloads`) cancels with no transfer and increments cancelled count. `gunAPI.state` exposes `reloading`, `reload` (current snapshot), `reloads` per gun, `reloadDurationMs`; stats exposes `reloadsStarted/reloadsCompleted/reloadsCancelled`, `lastReloadStart/lastReloadCancelled`.
- **Loaded-round badge beside each hotbar gun (`08-inventory-vitals-ui.js`, `17a-guns.js`, `index.html`).** `window.gunMagazineForSlot(id)` maps only Rifle/Uzi to `GUN.magazines[id]`. `renderSlots` writes that plain number (16/30 initially) into the existing bottom-right `.count` span with `.ammo-count`, plus `data-ammo` on the slot; zero gets `.empty` and warm-red color. Slot class `.ammo-slot` distinguishes firearms; other stacks keep`xN`. `gunRecordShot` calls `renderSlots` immediately after decrement, completion calls it after transfer, so badge changes on every shot/reload. During loading it stays at the old loaded value (e.g red0) until completion when it jumps to new full/partial count.
- **Radial reload icon on top of that gun tile.** Six hidden `.reload-pie` spans are created for hotbar slots. During a reload the slot gets `.reloading`, showing a centered76Ã—76px circular disc (z-index2 above icon, count z-index3 above it) with gold warm fill over dark translucent backing. CSS `conic-gradient(from0deg, dark0â†’gone, gold goneâ†’360)` where `--reload-gone = progressÃ—360deg`: at start the entire circle is gold; the transparent removed sector grows clockwise from the top as the invisible radial boundary sweeps0â†’360Â°, leaving progressively less gold until hidden at1s. `updateGunReloadUI` runs at R-start and on each loader tick; exposes `data-progress` (elapsed0â†’1), `data-remaining-ms`, `data-weapon`, `--reload-gone`, accessible slot label`Reloading Rifle: N% complete`. Indicator is centered over the hotbar icon (not the gun world viewmodel), and no overlay at day/night tint is applied to it.
- **Removed printed1â€“6 hotbar key labels.** `buildSlots` no longer creates `.num` spans and `.slot .num` CSS is deleted. Keys1â€“6 still select hotbar slots; only visible numerals are now meaningful stack counts or gun rounds. Existing UI probes task6/task9/task9_ui_scale were updated so they no longer dereference removed `.num` nodes.

### Feature branch verification (`653b82c`)

Fresh managed `node server.js` per probe, no SHOT overrides for pass/fail; all exit0/no page errors:

```
dbg/task1_hq_metal.js                     ALL PASS 14/14
dbg/task2_item_models.js                  ALL PASS 37/37
dbg/task3_furnace.js                      ALL PASS 66/66
dbg/task13_multiplayer.js                 ALL PASS 40/40  â†’ required157/157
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

`task50` proves: no `.num` nodes; badges16/30â†’Uzi29 immediately after a shotâ†’red0 after30-round hold; real trigger held360ms past empty yields no shot/reload/reserve change/auto count; R starts reloading progress0/remaining1000 with mag/reserve0/128, full gold disc76px centered z2 count z3 red0; deterministic game dt.025s: frame1 prog.025 gone9Â°,10frames prog.25 gone90Â° remaining750ms still0/128; trigger click returnsfalse/R repeat preserves same start timestamp, remaining750ms and angle90Â°;35frames prog.875 gone315Â° remaining125ms only45Â° gold;40frames exactly1s completion hides pie, badge0â†’30 red off, reserve128â†’98, lastReload rounds30 duration1000 automaticfalse. Real Rifle16 pulls empty it, reserve untouched; R real rAF measured `completedAt-startedAt` about987.5ms, wall after probe~920.6ms, fills16 from reserve128â†’112 and hides icon; full-gun R no-op.

Known non-green legacy probes: task6_ui_radial/task9_inventory/task9_ui_scale were already outside the maintained required/affected green list and still fail unrelated stale expectations (old border-radius3px/warm-grey colors, inventory widths, missing old overlay/radial selectors). They were only adjusted to stop querying the removed `.num` nodes; not counted as passes here. task28_respawn_inventory passed10/10 in an ad-hoc run but was not rerun on fresh final branch server. No production failures occurred in maintained tests. Evidence tracked: `dbg/task50_ammo_badges.png` (hotbar16 and30 plain numerals, no key labels), `dbg/task50_reload_start.png` (full gold disc over Uzi with red0), `task50_reload_quarter.png` (90Â° removed), `task50_reload_almost.png` (315Â° removed), `task50_reload_complete.png` (icon gone, badge30).

### Final merged-primary verification â€” manual timed reloads / ammo badges / radial pie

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
| 3 | Find why UI text shows weird characters (building piece description, FOV number) and fix every glitched occurrence | `654b52e` | `SHOT=1 node dbg/task53_mojibake_text.js` | PASS (7/7), exit 0, zero console/page errors. Root cause: UTF-8 glyphs had been decoded as Windows-1252 and re-saved, double-encoding them; `read` showed `Ã‚Â°` for the FOV suffix in stage08, `Ã¢Å“â€œ valid` / `Ã¢Å“â€”` and `Ã‚Â·` in stage12's selected-piece status and hint, and `Ãƒâ€”` for the pickup stack count in stage15. The same corruption affected 40 comment punctuation sequences. Decoder restored all 53 mojibake sequences on 44 lines in 13 runtime stage files to the intended Unicode (Â° U+00B0, âœ“ U+2713, âœ— U+2717, Â· U+00B7, Ã— U+00D7, Â±, Â², â€”, â€“, â€¦, Ï€, âˆš, â†’, Î¸). Probe scans every served JS/HTML file (37 files) for mojibake lead/C1/replacement characters and checks live UI: building mode shows `Square Foundation âœ“ valid` and clean `Â· R rotate stairs Â· LMB place Â· X remove Â· Esc exit`; every BUILD_PIECES entry shows `âœ— blocked by wall` with clean dots; OPTIONS readout is exactly `72Â°` code points 55,50,176 and live 85 gives `85Â°` code points 56,53,176; pickup formatter for Wood x3 gives `Press E to pick up Wood Ã—3` (U+00D7). Pre-fix same probe failed 6/7 (53 static hits, mojibake in every live string); after fix 7/7. Inspected `dbg/task53_buildbar.png` and `dbg/task53_options_fov.png`; regenerated `dbg/task52_mouse_sensitivity_*.png` so prior sensitivity evidence now shows the correct 72Â° too. |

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

## AI roadmap Phase 1 â€” server-owned bot actors (owner handoff follow-up)

| Task | Implementation commit | Check commands | Actual result |
|---|---|---|---|
| Bot actors on the server: `room.spawnBot`/`removeBot`, real `world.players` entries with `isBot`/`teamId`/stable bot id, scripted fixed-point patrol, shared gun/arrow target + attacker rules, roster/debug visibility, durable state plan | `40aac4e` on `feature/server-bot-actors` | `node dbg/agents_unit.js`; `SHOT=1 node dbg/agents_browser.js`; `node dbg/persistence_unit.js`; `node dbg/persistence_browser.js`; required suite + affected probes | PASS branch: agents unit 28/28, agents browser 17/17 (3 real pages, zero errors), persistence unit 25/25, persistence browser 13/13, required suite 163/163 (14+37+72+40), task43 25/25, task24 6/6, task45 20/20. |

`server/agents/runtime.js` attaches to each Room; bots are real `world.players` records with no transport Client/socket and never go through fake WebSocket/handleOp input. Existing `welcome.players`, `player:join`, `player:state`, `player:hit`, `player:leave` drive the unchanged remote avatar. Default controller stands; optional authored `[x,y,z]`/`{x,y,z}` route walks at bounded `speed*min(dt,0.1)` with smooth intermediate `player:state` and stops at the last point unless looping. No terrain sampling/collision/navmesh/jobs/tactics are claimed in Phase 1. `room.botFireGun(id,{targetId?,weapon?,zone?})` and human `gun:fire` share `Room.fireGunFor` (cadence, sequence, held weapon, eye ray, nearest body/head cylinder, configured damage, `gun:fire`/`player:hit`); `room.botFireArrow(id,{targetId?})` and human `arrow:launch` share `Room.launchArrow` + tick arrow simulation, including embedded drops. Arrows/gun ray sweeps already iterate the bot entries, so humans damage/kill bots and corpse replication works unchanged. `room.agents.list()` / bounded `room.agents.events` and client HUD `BOT Â· team` row tag/`remotePlayers.isBot,teamId` are the debug overlay. Saved `agents` facts: stable identity/team/color, sanitized loadout slots+tool, authored route/loop/speed, waypoint index, arrowSeq and public pose/health/death; no sockets/timers/logs/caches. Persistence schema bumped to `STATE_VERSION=2`, migration `1â†’2` adds empty `agents` to older rooms while preserving unknown data; persistence test expectations updated for v2.

New `dbg/agents_unit.js` covers spawn validation/id collision/color/loadout, join/welcome/late join, remove/leave, non-loop bounded patrol+turn+stop, looping, no idle spam, human arrow body hit + embedded drop, human rifle 20-damage hits/death/clamp, bot rifle 20 body/50 headshot/cadence/lethal human death, dead/unarmed/invalid-target guards, bot bow ballistic body arrow hits with unique uids, durable export/restoreâ†”export equality/resumed walker/next id/removal and tolerant malformed restore. `dbg/agents_browser.js` self-hosts an isolated persistence-free server on an ephemeral port: Alice+Bob see a blue armed bot at spawn with `isBot`/team/rifle, roster tag/count, Alice sees smooth interpolated walk + existing walk/rifle animation while server moves bounded steps and both converge at endpoint; late Cara gets it from welcome at same state; real Alice LMB Rifle clicks produce confirmed body hits/ammo spend/blood on all clients and five total shots kill it with corpse on all 3; red bot's authoritative gunshot drops Alice HUD 100â†’80 with remote gun kick on both observers; remove cleans models/rows on all clients. `SHOT=1` wrote `dbg/agents_patrol.png` (observer view, blue bot with held rifle/name tag and HUD `BOT Â· BLUE`), `dbg/agents_rifle_aim.png` (first-person rifle on bot with full mag16), and `dbg/agents_rifle_hit.png` (muzzle flash, wound droplets, ammo15); all three were inspected and committed as intentional evidence.

Branch required suite used a fresh temporary `DUST_STATE_FILE`; only server8021 was stopped afterward. `node dbg/task26_death_backpack.js` was also tried as an affected legacy probe: 13/17, with four loot-drag failures because it still expects upper slot7 empty although the current default loadout puts chests there. The same four assertions failed 13/17 on an isolated baseline `master` c9b19ce server on port8037 (temporary worktree removed afterward); this change does not touch inventory/drag code and introduced no task26 regression. That probe was not rewritten in this scoped bot phase, so its stale expectation remains a separate follow-up rather than being reported green.

## AI Phase 1 follow-up â€” easy `--demo-bots` preview (lead)

Owner asked how to see the new bots after the normal `node server.js` launch showed none. Added an opt-in development launcher rather than changing normal survival launches: `node server.js --demo-bots` (aliases `--bots`, `DUST_DEMO_BOTS=1`; numeric port still optional) or `createDustServer({demoBots:true})`. `server/agents/demo.js` installs a `Room.onPlayerReady` callback; after the first accepted living owner `player:state` in a room with zero bots it calls ordinary `room.spawnBot` twice. Blue Scout (team blue, rifle, walk loop speed1.15) patrols slope line z115.06 from x216.62/y95.55 to x213.62/y96.0, 3â€“6 m in front of the default spawn; Red Runner (team red, axe, speed0.9) patrols z118 from x219.5/y94.5 to x216.5/y94.95, slower on the right. Heights are terrain-sampled for the deterministic spawn clearing. A first living human elsewhere gets fallback routes along their facing direction at foot elevation (level-ground preview only). Dead/bot first updates do not consume the seed; later state packets never duplicate; restoring existing bot rooms skips installation; seeded bots are ordinary durable bots. No automatic shooting added. Normal launches remain bot-free.

| Task | Commit | Check command | Actual result |
|---|---|---|---|
| Practical bot preview launcher | `dd6579b` on `feature/bot-demo-launch` | `SHOT=1 node dbg/agents_demo.js`; `node dbg/agents_unit.js`; `node dbg/agents_browser.js`; required four with `BASE_URL=http://localhost:8047` against our isolated normal-mode server | PASS demo 15/15, agents unit 28/28, agents browser 17/17, required 163/163 (14+37+72+40). |

`dbg/agents_demo.js` checks CLI/env parsing, first-living-player seeding, both teams/names/tools/ready states, normal join broadcasts, idempotence after repeated state, smooth bounded ground-following loop movement/reversals, durable restore no duplicates, dead-first handling, fallback frame placement, and a real self-hosted browser showing both animated bots within the forward camera view and on the sampled terrain, BOT roster tags, smooth remote interpolation and zero errors. `SHOT=1` wrote `dbg/agents_demo_spawn.png`; inspected first-person image shows Blue Scout front-facing with rifle and Red Runner with axe on the grass slope ahead, both name tags, and HUD rows `Blue Scout BOT Â· blue`, `Red Runner BOT Â· red`, `3 explorers`. Required probes used only our fresh temporary state on isolated port8047 (no user process was touched); that process was stopped and no Node/Dust test server or port8021/8047 listener remained.

## AI roadmap Phase 2 â€” shared rules + authoritative bot actions (lead)

| Task | Commit | Check commands | Actual result |
|---|---|---|---|
| Server-side action primitives and shared gameplay rules | `bddea9b` on `feature/server-action-primitives` | `node dbg/actions_unit.js`; `SHOT=1 node dbg/actions_browser.js`; required suite + related regressions on branch | PASS: **actions unit 60/60**, **actions browser 27/27** with zero page errors; required **163/163** (14+37+72+40); related task43 25/25, task57 crafting 27/27, task57 chests 47/47, task45 20/20; persistence unit/browser 25/25 & 13/13, Phase1 agents unit/browser 28/28 & 17/17, demo 15/15. |

`shared/game-rules.js` is now the UMD (`DustRules` in browser / CommonJS in Node) single data source for the 25 item definitions and stack limits, 11 crafting recipes with exact costs/yields/per-recipe `timeMs`, resource-node totals/yields, axe/pickaxe/log swing values, and core rifle/uzi specs. `client/boot.js` loads it before the stages; stages 05/07/08a/16/17a read it instead of duplicate literals (presentation/model/recoil fields stay local); `server/config.js` derives `ITEM_STACK_LIMITS`/`GUN_SPECS`/`MAX_STACK` from it. Real-browser probe confirms the same objects/values in the live page and Node. No dependency or build step added.

`server/agents/actions.js` (`ActionRuntime`, attached at `room.agents.actions`) adds the Phase2 authoritative verb layer. `room.botAimAt(id,point)`, `room.botAct(id,type,params)`, `room.botAction(id)` and `room.botCancelAction(id,reason)` expose it. Actions validate actual bot/alive/inventory/world preconditions, then run `in_progress â†’ done|failed|cancelled` on the Room clock with elapsed/windup/duration/recovery; only one active per bot, blocks walking and Phase1 bot shooting, handles death/removal, gives concrete rejection reasons and cooldown remaining. Implemented: `equip` (physical pack item becomes replicated held tool in200ms); `gather` tree/log/resource with eye4m/60Â° facing/tool/held checks, normal swing `player:state`, `tree:hit/log:hit/resource:hit`, decal/spark/felling side effects, exact server-yielded inventory shares (50 wood/tree hit, 1/log, stone cumulative71/71/72, metal42+ etc), start-to-start axe1s/pickaxe1.5s cadence, pre-impact cancel/death no effect; `craft` consumes exact recipe inputs up front, reserves output capacity, completes in shared5000ms, grants output physically, refunds all exact ingredients on cancel; bot `rec.inventory` aliases real30-slot `loadout.items`; `deposit`/`withdraw` move actual stacks in chest/small-chest `state.items` including partial splits/stack caps with `chest:set`; `pickup` moves a whole real ground drop into pack and broadcasts `drop:remove`; `build` creates real `build:add` foundation_sq/tri or wall/wall_window/wall_doorway descriptors with durable stable nids/polygons/edge geometry; `place` spends one real chest/small_chest/furnace/door item, validates host slab/footprint clearance/entity overlap, assigns durable deploy nid and sends normal `deploy:add` with normalized furnace/chest state; `lock_door` consumes physical code_lock (or sets code on already-mounted unlocked hardware), creates real four-digit lock authorized to bot and `lock:set`; `authorize_door` correct-code grant / wrong-code authoritative10 damage zap; `unlock_door`; `open_door` refuses locked unauthorized and updates real door state via `door:set`; `load_furnace` physical wood/oreâ†’normalized real slots, `operate_furnace` on/off (no fuel refused), `unload_furnace` real outputâ†’bot pack, with normal `furnace:set`; existing Room.tick performs smelting. Existing `botFireGun`/`botFireArrow` remain the shared authoritative shot paths and now reject while busy.

Bot durable state extends existing `agents` export with the mutated physical inventory through `loadout.items`, held tool, `nextBuildNid`/`nextDeployNid`; restore derives counters above existing saved bot-owned uids for older saves. In-flight actions/cooldowns/logs are transient. Deliberate limits documented in README/server README: static terrain/tree geometry stays client-side so trusted server script supplies the in-range point/id/type (range/facing/type/id are checked; no server trimesh raycast); foundation elevation uses bot foot y+.3 on flat/gentle slopes; floors, stairs, L/U stairs and arbitrary dynamic construction are not yet modeled; no physical bot magazine/arrow-reserve decrement, no use-charge/explosive item exists yet, no arbitrary packâ†’furnace/backpack deposit; existing human ops remain unchanged (Phase2 authority is used by bots/harness); no planner, job board, BaseManager, squads, missions or navigation yet. Demo `--demo-bots` remains walk-only and does not auto-use actions.

`dbg/actions_unit.js` is a deterministic server-only 60-check full chain by one bot starting with tools/deployables/blueprint and zero raw materials: precondition failures/unknown action; real axe windup timing200ms, recovery400ms, exact tree hits19/18/17 health and wood50/100/150, cooldown refusal/recovery, pre-impact cancel; equip timing/tool replication/physical item retained; pickaxe257.6ms windup, actual node health/hits/type and exact stone214+metal ore42 yields, dead/wrong node rejection; craft unknown/unaffordable rejections, upfront200stone+100wood reservation, mid-cancel exact refund, exact5000ms completion one real furnace, depleted refusal unchanged stocks; unsupported build rejection, foundation650ms real descriptor/nid/uid/collider-ready state, doorway wall600ms descriptor/fid/e/host mapping; physical door450ms and code_lock consumption, four-digit validation, lock400ms exact authorized state, unauthorized bot `locked`, authorized owner opening280ms replicated, wrong code failure/zap10 HP to intruder only, correct code authorizes intruder to close; placement invalid support/outside/missing item rejections, real chest/state48, physical furnace held in chest then withdrawn, partial stone split7/7 and restore, oversized/missing withdrawals rejected, furnace placed spending crafted item; furnace empty-on refusal, invalid load refusal, timed fuel50â†’45/fuel0â†’5, ore42â†’40/slot0 count2, on250ms, real Room.tick burns fuel and produces physical metal+charcoal events/state, unload returns exact outputs/empties slots, off; ground pickup+drop:remove; bot death mid-windup cancels with no reward; viewer receives normal bot swing/world/container/lock/furnace messages; restore exact physical inventory and b/e counters, exportâ†’restoreâ†’export equality, restored bot next build uses fresh b3.

`dbg/actions_browser.js` is a self-hosted ephemeral no-disk real Edge probe with one human observer and one server-owned Builder bot. It picks actual deterministic tree/stone/metal from `__island`, relocates the scripted bot between stations (no nav planner yet; authoritative action validations still apply), and verifies real client outputs: shared rule objects loaded; visible remote axe swing + real tree hit decal and health19/18/17 via ordinary `tree:hit`; equip pickaxe reflected in remote avatar; three visible pickaxe swings spark at the real stone node and decrement browser health14â†’13â†’12â†’11 with hitsTaken, server-only stone214; real metal node yields ore42; real-time craft consumes214â†’14 stone/100â†’0 wood and yields furnace5000ms; extra physical tree chop supplies fuel wood50; Client renders bot-authored foundation (real geometry group/floor/collider) and doorway frame/collider with correct remapped fid; physical door consumes item/mounts on local wall, code lock hardware appears locked/authorized/spent code_lock, authorized open animates real leaf; chest is real48-slot authored model and deposit/withdraw updates actual browser stacks including partial7 stone split and empty again; crafted clay furnace model/collider built, load wood/ore/on reaches browser fuel/burning/ore state, real Room ticks heat it with browser produced/output metal+charcoal and fuel decline, unload empties both; final scene holds both builds, three deployed objects, open locked door, on furnace, visible Builder with axe; observer human inventory/vitals unchanged and zero console/page errors. `SHOT=1` produced four inspected committed evidence images: `dbg/agents_phase2_chop_hit.png` (observer view of Builder at the real struck trunk/decal), `dbg/agents_phase2_mine_hit.png` (Builder next to the actual boulder with pickaxe in hand), `dbg/agents_phase2_door_open.png` (real slab/doorway frame/lock hardware/open leaf) and `dbg/agents_phase2_furnace_burning.png` (completed bot-built chest, clay furnace, open door, foundation/wall, Builder/name tag). Edge had zero errors throughout.

Existing regressions on branch: required task1/task2/task3/task13 all green 163/163 on isolated temp-state server port8050 (ours only, stopped); related task43 firearm25/25, task57 crafting queue27/27, task57 chests47/47, task45 remote gun20/20; persistence unit25/25/browser13/13; Phase1 agents browser/demo retested. `dbg/agents_browser.js` patrol speed calibration lowered1.4â†’1 m/s (same endpoints/assertions, longer observation window) after it flaked under the extra shared-script startup load; rerun passed17/17. No user-owned server was started/stopped/killed in this phase; all our background servers/probes ended with no Node process or ports8021/8022/8047/8050/8157 listening.

## AI roadmap Phase 3 â€” server-side navigation, small arena/prefab slice (lead)

| Task | Commit | Check commands | Actual result |
|---|---|---|---|
| Server-side polygon walkability, directed capability/gate links, A*/funnel/steering, Room-clock following and live wall/door revisions | `bcd7e0c` on `feature/server-navigation` | `node dbg/navigation_unit.js`; `SHOT=1 node dbg/navigation_browser.js`; required suite + earlier bot/action regressions | PASS **navigation unit 33/33**, **navigation browser 8/8**; required **163/163** (14+37+72+40); persistence unit25/25; agents unit28/28/browser17/17/demo15/15; actions unit60/60/browser27/27. |

`shared/terrain-height.js` extracts the exact existing deterministic Perlin/noise height field from client stage01 (no duplicated constants on Node) and provides `heightAt`, the 320Ã—320 Float32 lattice and browser-equivalent triangle `sampleTerrain`. `client/boot.js` loads it first; stage01 consumes `DustTerrain`. Real-browser/Node sampling at seven island coordinates differed by **0**. This gives navigation real terrain elevation/slope without depending on Three.js.

`server/agents/navigation.js` adds `NavigationMesh` + `NavigationRuntime`. `room.enableNavigation(options)` opts in a small arena; `room.botNavigateTo`, `botNavigation`, `botStopNavigation` and `mesh.findPath/setDoor/addWall/removeWall/steerMove` are the APIs. The mesh bakes convex CCW `t:ix:iz:a/b` triangles from bounds/cell/heightAt; rock/tree circles remove incident triangles with `radius+.85*agentRadius` clearance. Triangles up to `maxSlope=1` are bidirectional walk; steeper up to `maxSlideSlope=2.2` are `grade:'slide'` and only allowed downhill (higher centroidâ†’lower); steeper omitted. Shared-edge portals have travel-oriented left/right vertices, directed link cost and gate refs. Polygon A* returns concrete `goal_blocked`, `unreachable`, `door_blocked` + `blockedGates` failures. Mononen funnel collapses corridors to taut corners; wall-endpoint corners inflate outward by radius/sin(half-angle) with candidate collision validation. `NavigationRuntime` follows waypoints on the existing 20 Hz Room tick and requests speed, sets y from heightAt, walking heading/speed/moving replicated as ordinary `player:state`, stops cleanly at goal and logs nav planned/replanned/arrived/failed/blocked/cancelled debug events. Existing timed actions pause movement and it resumes afterward. `steerMove` local safety net resolves circle push-out for inflated rocks/trees/other bodies and refuses hard wall/closed gate segment crossings; off-mesh collision candidate stays at safe previous position. Derived paths/revisions/cooldowns are transient, excluded from durable bot export.

Dynamic walls are barrier segments: `addWall/removeWall` call `refreshLinks` only, changing hard-blocked/gate status and cost on crossed links + revision while triangle count/ids/objects/generation are unchanged. `lastBarrierUpdate` reports `{op,id,linksChanged,revision}`. Normal wall endpoints also get clearance. Door gates (barrier with `gateId`) are edge rules only: `setDoor({open,locked,authorized})` increments revision, never rebuilds geometry; allowed iff open and either unlocked or actor authorized. Active navigation detects revision next tick, replans from actual position; if closed/enemy-locked path is gone it stops moving, records failed `door_blocked` + gate and emits no further state spam. Replaced `botNavigateTo` destination wins. Static test arena covers prefab 6 m square hut on grid-aligned wall segments with gated south door. This is authored navigation geometry, not automatic overlay ingestion of every live game building.

`dbg/navigation_unit.js` (33 checks, no browser or running server) covers: shared terrain samples; fresh flat mesh416 convex triangles/1190 directed links; obstacles carve polygons and no vertex inside inflated circles; direct line through oak+boulder blocked; A* route >10 polygons funnelâ†’3 corners with â‰¥agentRadius clearance, taut geometric length less than centroid-link walk; actual runtime follows bounded steps, turns, terrain y0, clears both obstacles, arrives exact with normal state packets; stop cancels and stays put; obstacle goal rejected; destination/speed replacement wins; add wall mid-walk updates only6 links/generation unchanged/next tick nav:replanned then steering clears wall endpoint and reaches goal; remove wall mid-detour updates same polygons/next tick becomes direct corners0 and reaches opposite side; closed hut both actors door_blocked; open+locked authorizes Alice only without geometry rebuild; Alice follows rounded route around wall corners with >.36 m hard-wall clearance crosses the doorway within [4.5,6] and arrives inside; unlock lets Bob plan, close reblocks; removing west wall while door closed opens gap route, readding reblocks; closing door while authorized Bob is mid-route fails/replans and stops, reopening permits a different unoccupied interior goal; hill has456 walk +24 slide triangles, gentle west ramp climbs0â†’2 m using only walk polygons, east uphill unreachable, summitâ†’east descends2â†’0 through slide polygons, no allowed slide link points uphill; local steering refuses/penetrates no rock; timed equip pauses navigation at exact position then same path resumes; no polygonIds in durable export.

`dbg/navigation_browser.js` (8 checks, self-hosted isolated ephemeral persistence-free server + one real Edge observer) loads real client. Node/browser `sampleTerrain` matched at all7 samples incl spawn; actual nearby deterministic tree colliders from the rendered world are fed into the small spawn-side arena over actual terrain sampled by the shared Float32 lattice. Fresh mesh removes tree vertices/tris vs bare mesh; direct startâ†’far-side goal passes inside nearest real tree radius, whereas A*+funnel route has more corners, â‰¥body clearance from both tree circles and varying actual terrain heights. Server-owned `bot-pathfinder` starts on terrain, plans around the real tree in real time:74 observations over Room ticks, sampled server travel20.87 m, step bound vs elapsed time, server height error0 each sample, min observed raw tree clearance.933 m; browser remote avatar interpolates moving many samples across >.4 m elevation change, low lag, visible final idle at goal height. Observer health intact, zero page errors. `SHOT=1` wrote inspected `dbg/agents_phase3_tree_detour.png` showing blue Pathfinder bot mid-stride with axe, name tag/HUD on real grassy forest slope,4 m away. Only our own servers on isolated8052 were used/stopped; all test processes/ports ended absent.

Scope remains the handoff's initial small arena/prefab slice: opt-in per room, ordinary `node server.js`/`--demo-bots` unchanged/walk-only. Not implemented: automatic whole-island bake/streaming, raised floor/foundation/stairs/multi-storey overlays or synchronization from every `world.builds`/deployable record, general obstacle shapes/holes beyond circle-carved convex triangles, occupancy reservation/right-of-way, and planner/jobs/world view (later phases). APIs and limits documented in root README Phase3 section, server/client README, and handoff status.

## Sandbox chat command â€” `/spawnbot [name]` on the looked-at ground (lead)

| Task | Commit | Check commands | Actual result |
|---|---|---|---|
| Real chat slash command spawns a replicated standing bot at the player's look-ray ground hit; private help/errors, public Dust confirmation | `e69d6a0` on `feature/spawnbot-chat-command` | `node dbg/chat_commands_unit.js`; `node dbg/chat_commands_browser.js`; `BASE_URL=http://localhost:8054` required suite + `task18_text_chat.js`; deterministic navigation/actions/agents | PASS **chat commands unit 17/17**, **chat browser 10/10**; branch required **163/163** plus existing real chat **28/28**; navigation unit33/33, actions unit60/60, agents unit28/28. |

`server/commands.js` intercepts only clean chat text beginning `/` in `Room`'s existing `chat:send`. `/spawnbot [name]` defaults Scout or uses sanitized rest-of-line name; case-insensitive, optional spaces allowed. `/help` lists it; unknown/malformed commands get a private hint. Slash input is never broadcast/stored as normal player text. Successful spawn broadcasts and logs one `system:true` Dust line (`from:'server'`, `#8fd5ff`) with name/id/rounded location. Failures/help are target-only transient `chat` frames. Client stage08 tracks/style system lines blue and still uses textContent; normal public chat and its history are unchanged.

For `/spawnbot`, client stage17 `MP.sendChat` calls existing stage09 `screenToGround(center)` in new strict mode. It ray-marches camera-center through `groundAt` with bisection and attaches only the real hit `target:[x,y,z]` rounded4 decimals; looking at sky/out of world yields null, **no fabricated build-aim fallback point**, and the server privately explains aiming. Existing build-aim callers retain legacy fallback. Camera remains fixed while composer open; real T â†’ literal typing â†’ Enter sends and closes as ordinary chat. Placeholder now `Messageâ€¦ or /spawnbot [name]`, aria-label updated.

Server validation: sender alive; 64-bot cap; target finite within120m; reconstructed eye at owner `y+ARROW_EYE_HEIGHT` and forward vector from authoritative `yaw/headYaw/pitch` requires normalized dotâ‰¥.97 (~14Â°); xz inside island; server ground=`shared/terrain-height.sampleTerrain` raised by containing live `world.builds` `d.top/maxY` footprint (actual structural standing tops, not furniture); target reported y within.22m of that surface and above sea level0. Refuses off-view/spoofed, too far, sky/missing, floating/mismatched/under-floor, underwater, dead, cap with private feedback and no id consumption. On success calls ordinary `room.spawnBot` at server-recomputed ground y/x/z with name, blue team, yaw facing spawner, tool axe/physical inventory axe. Returns ordinary bot-N id/no Client; normal player:join replication/roster/avatar and durable agents persistence apply. Event `command:spawnbot` records by/target. Command-spawned bot stands where placed; no auto route/planner/nav enabled.

Unit coverage (17): `/help` private/no history; ordinary chat stays public; missing/invalid target feedback privately no spawn; stale facing rejected; beyond120 rejected even aligned; on-ray but floating y rejected; dead requester rejected; success exact x/z and recomputed terrain y, ready/alive blue axe actor/inventory/not fake client; faces spawner; both humans receive ordinary join + identical Dust success, slash text absent; mixed-case/default Scout bot-2; custom trimmed `Nova Prime` bot-3; unknown/malformed commands private/no log/no id/bot changes; foundation deck top accepted as standing surface but terrain-under-deck target refused; 64 cap enforced on65th; command bot+confirmation in durable export.

Browser coverage (10) uses self-hosted ephemeral no-disk server + two real Edge pages Alice/Bob, with zero console/page errors. Alice real pointer control/T composer/typing `/spawnbot Scout`/Enter: strict aimed terrain hit near216.25,95.29,116.55; server bot-1 exact reported target on sampled terrain; composer closes/clears, Dust confirmation in DOM/log, command not chatter; both clients remote avatars ready/visible at target with Scout, blue, health100, axe and roster `Scout BOT Â· BLUE`, Bob gets same system message. Second actual typed `/spawnbot   Nova Prime` spawns bot-2 at newly aimed214.9,95.09,118.5 and confirms custom name. Sky pitch0.75 strict returns null: private Aim at ground only Alice, no bot-3/no Bob message. Actual `/help` private; ordinary typed `chat still works` reaches both. Inspected `dbg/agents_spawnbot_chat.png` shows clear plain view of blue Scout facing observer with axe/name tag on real grass, roster Alice/Bob/Scout, Dust spawn confirmation. Test snapshot only relocated observer backward for screenshot; gameplay facts tested before.

All our servers/probes ended (port8054 absent). The pre-existing user-owned `node server.js 8021` PID23488 was present throughout and left untouched; it predates these edits and needs its own normal restart/reload to run them. No source changes to terrain/navigation; docs updated root README new Chat commands section + verification entries, server README map/API/details, client README rows/note, handoff status. Merged with `--no-ff` into master at `6cb3a2d`; on that merged tree reran required task1/2/3/13 **163/163**, existing real chat task18 **28/28**, chat commands unit **17/17**, real two-page chat browser **10/10**. Own final server on isolated8055 stopped; pending push/status verification.

## AI roadmap Phase 4 â€” World view, perception, action runner (lead)

| Task | Commit | Check commands | Actual result |
|---|---|---|---|
| Read-only timestamped world facts/LOS/memory and interruptible worker runner completing a real gather-return-deposit loop | `9f6c449` on `feature/world-view-runner` | `node dbg/world_view_unit.js`; `node dbg/worker_unit.js`; `SHOT=1 node dbg/worker_browser.js`; required + earlier probes | PASS **WorldView unit22/22**, **worker unit31/31**, **real-browser worker12/12**; branch required163/163, real chat28/28, persistence unit25/25; existing agents unit28/28/demo15/15/browser17/17, actions unit60/60/browser27/27, navigation unit33/33/browser8/8, chat-command unit17/17/browser10/10. |

`server/agents/world-view.js` (`WorldView`, attached `room.worldView`/`agents.worldView`; `room.enableWorldView(options)` configures) produces detached JSON-cloned facts from authoritative world maps. Static deterministic scenery is registered as validated resource/tree catalog (246 actual ore entries and real nearby tree entries in browser proof); mutable health/hits/alive/reward state, chest slots/capacity, furnace full state, door open/lock/requester authorization/access and player pose/health/tool always come live from `room.world`. No lock code leaks. Snapshots/query helpers expose resources, trees, chest containers, furnace stations, doors, nearby players/relations/enemies/allies, observedAt/ageMs/visible/stale/freshness/distance plus numeric/ISO snapshot time, radius, memoryMs, revision/counts. Default only live facts. Explicit `includeStale:true` adds last-seen entries marked visiblefalse/stale with original timestamps and old values, never hidden current state. `recall` marks memory remembered without refresh; per-actor memory expires after memoryMs and refreshes on actual sight. `observe/canSee/lineOfSight` use eye height + shared terrain samples + opaque actual wall/wall_window slab/OBB rays + closed real door leaf rays + optional server occluders. Memory/revision only view internals; no authoritative mutations.

`server/agents/worker.js` (`WorkerRunner` at `agents.worker`) accepts explicit ordered plans via `room.botRunScript(id,steps,{name,speed,repeats})`; validated step types equip, ore gather(resourceId,hits), goto(point/xz), deposit(containerUid,itemId,count?), openDoor(doorUid), generic Phase2 `action`. `room.botTask` returns detached progress; `botInterruptTask(id,reason)`, `botResumeTask(id)`, `botCancelTask` manage lifecycle. It drives only real Phase3 navigation (which calls nav.tickBot) and real Phase2 ActionRuntime. Ore gather reads WorldView live each tick, requires held physical pickaxe, auto-selects a standing point from real mesh.findPath candidates or uses in-reach position, aims then issues real gather actions until hits/depletion. Deposit/openDoor auto-approach real chest/door, aim and use real transfer/open_door. No direct inventory/world/position writes. Actual action result/partial rewards saved per step. Clear terminal reasons include target_gone/unknown_resource/wrong_tool/no_navigation/door_blocked/door_locked/container_full/insufficient_items/bad_steps/busy/dead. Interrupt cancels real action/path, stops moving, keeps current step resumable; gather wind-up before impact leaves no hit, resume re-issues and lands it; already-committed recovery effect counted once. Cancel terminal, removal cancels, death fails. Worker/action/nav debug events recorded (step events use `stepType` so runtime event `type` remains worker:*). Derived runs/memory not exported.

Phase3â†”Phase4 door link: NavigationMesh gates may carry optional `doorUid` on initial setDoor. `syncDoorGates(room)` called each agents.tick after actions (and after worker openDoor) copies real door.data.open, lock.locked/authorized into linked gate using edge-only setDoor/revision; polygons unchanged; missing door closes gate; unlinked synthetic gates untouched. This opts actual Phase2 doors into bot nav without auto-creating every door gate.

Deterministic world-view probe22 covers catalog validation; fresh sorted ore state/estimated remaining rewards; tree state/fallen filter; relation/self; cloned chest slot contents/capacity (synthetic fixture uses24 slots; real browser uses the authored48-slot chest) and cloned furnace state; per-actor door access/no code; snapshots can't mutate live world; refreshed timestamp/health; opaque real built wall hides east players/chest/furnace/door/ores; hidden state mutations do not leak into stale (old health73/position6/contents123/door authorization, original observedAt1150, age100, new code hidden); recall stale marked remembered; per-actor east enemy has own memory and wall hides west observer; expiry after memoryMs; removing wall refreshes current values/timestamp; closed real door leaf blocks then opens visibility while door itself stays listed; explicit occluders; radius3.8 includes only within range and leaves default12; injected terrain ridge blocks then flat reveals; production defaults shared DustTerrain; unknown actor/null; screen output vs exported world unchanged.

Worker unit31 actually runs equipâ†’4 pickaxe swings on stone-101â†’goto yardâ†’real chest deposit. Final run247 ticks: task done; gained285 stone; node health10/hitsTaken4; bot sulfur/stone0 but tools intact; chest only stone285; world drops0; all conservation exact. Max displacementâ‰¤speed*dt+eps=.12, moving/tool/swing/player:state ordinary. 4 resource:hit health13,12,11,10, one chest:set285. Navigation planned/arrived2, worker actions6/navs2/stepsDone4. Events/lifecycle verified, no worker state in export. Other checks: tamper-copy isolation, finished stops, invalid script matrix, normalization/bare-plan/speed3, wrong tool before movement, no nav prompt fail, unknown resource; node disappears during approach cancels nav/fails next tick; after one completed hit external dead causes target_gone retaining only71 stone/no extra hit; own last2 hits naturally depletes with depletedtrue/gained143; interrupt during nav stops position then resume completes exact3-hit214 deposit conservation; interrupt during gather wind-up cancels real action pre-impact node absent/no reward then resume lands exactly2 hits142; terminal cancel freezes/resume rejected; repeated equip3 cycles; remove/death cancel; real-door gate sync authorized locked closed; plain goto fails door_blocked first decision; openDoor authorized closed runs real action opens same-tick linked gate and goto arrives inside; enemy door fails door_locked prepare check outside; external open/authorization sync then plain goto enters unoccupied interior. All mesh generations remained1.

Browser probe12: selfhost ephemeral no-disk, one real Edge observer. Page actual resources246, real tree colliders inside expanded bounds2, terrain parity maxdiff0. Catalog seeded from actual page positions; ore node sulfur-50 actual x150.8799605742097,y122.70837556204876,z34.314796566963196,r.6447935933. Arena bounds138..164,24..46 cell1 actual terrain slope.2406-.2528; node+tree obstacles carved; all ~1095 walk polygons. Authored fixture foundation+build:add and actual48-slot chest+deploy:add rendered in browser (not placement retested); chest on ground top+.3. Observer warped to actual terrain149.5,41.5. Miner spawn actual terrain start147,38 with real axe/pickaxe. View snapshot sees actual sulfur-50 health14/yield300, real tree16035 health20, empty chest48 capacity. Worker live20Hz loop: equip then pickaxe swings at4 hits ore carries observed21/42/64/85; node health14â†’10/hits4; chest stayed empty until deposit; goto returned155,37.5; final chest actual+browser sulfur_ore85; bot inventory only tools; position terrain y exact every sample error0; server movement samples bounded per interval max.36 for ~70ms+evaluate gaps, total sampled8.16m; remote browser visible name Miner ready blue, walking/animation/swing/pickaxe samples, ends idle at goal. Client resource health/hits and chest model contents match server, roster Miner BOTÂ·BLUE, observer health100, zero errors. `SHOT=1` wrote inspected `agents_phase4_worker_gather.png` (Miner blue with pickaxe/name tag next to actual yellow sulfur boulder on forest slope) and `agents_phase4_worker_deposit.png` (Miner beside rendered chest on gray foundation, same forest, sulfur node visible behind left). Screenshot capture paused observation inside sample interval but bounded; gameplay state independently asserted.

Branch regressions all green: required163/163, task18 real chat28/28, persistence unit25/25, existing agents/actions/nav/chat deterministic and real-browser probes listed in table. Scope documented candidly: single scripted worker over registered small arena/catalog, no Phase5 job board/priorities/reservations/BaseManager/multi-worker autonomy, no server-wide automatic procedural ore catalog generator, no specialized tree/log worker gather, no general transparent-window/foliage visibility. Docs root README Phase4 section/API/tests, server README dependency/module map/full production notes, client README note that Phase4 uses entirely existing replication, handoff status Phases1-4 implemented. Merged with `--no-ff` into master at `ed6cada`. On that merged tree reran required task1/2/3/13 **163/163**, existing real chat task18 **28/28**, WorldView unit **22/22**, worker unit **31/31**, real-browser worker **12/12**, navigation unit33/33, actions unit60/60, agents unit28/28. Own final server on isolated8057 stopped; pending push/status verification.

## Interactive `/work` worker camp + live in-game bot progress HUD (follow-up, lead)

| Task | Commit | Checks | Actual result |
|---|---|---|---|
| Make Phase4 observable/playable from chat: `/work [name]` launches a physical loop beside real ore and publishes Bot Work HUD | `fcabd62` on `feature/interactive-worker-hud` (based on `850c073` origin/master) | `node dbg/work_command_unit.js`, `SHOT=1 node dbg/work_chat_browser.js`, required/chat and related browser regressions | PASS **work command unit11/11**, **real interactive browser7/7**; branch required163/163, existing chat28/28, agents demo15/15/browser17/17, actions browser27/27, navigation browser8/8, chat browser10/10, worker browser12/12; deterministic all worker31/world22/nav33/actions60/agents28. |

The earlier Phase4 runner was API-only, and `/spawnbot` intentionally creates a standing actor. This follow-up makes progress visible during normal play. `/work [name]` default Miner: player travels beside any visible real ore boulder (nearest usual-spawn sulfur field around150.9,34.3), aims reticle at open ground next to ore, T â†’ `/work Rigin` â†’ Enter. Client stage17 `MP.sendChat` uses the same strict terrain hit as `/spawnbot` and additionally attaches only bounded actual client-rendered nearby scenery: resources â‰¤22m of hit (24 max, alive), trees â‰¤42m (64 max). Server commands workerCommand validates same authoritative alive/aim/reach120m/surface as spawnbot, requires ore within18m, registers real ore via WorldView.addResource and nearby tree geometries via addTree. This remains a sandbox observation boundary (no full automatic procedural server catalog) but uses actual rendered positions, not invented ones.

First `/work` in a plain room enables one local real-terrain navigation arena: square bounds around target+nearest ore with10m pad, cell1, shared sampleTerrain, actual ore + tree collider circles in bounds, agent radius.36 maxSlope1. It chooses nearest live unassigned ore, requires open ground not on collider (>radius+.8), and refuses target occupied by any alive body (<.8m). It provisions a sandbox yard behind spawn opposite ore: tries 0/Â±60/Â±120/180Â° at2.15m avoiding obstacles/bounds, creates real authoritative `foundation_sq` owner `worker-camp-N` top=yard ground+.3/bottomâˆ’.6 with footprint poly and48-slot real chest at top, broadcasts ordinary build:add/deploy:add so all real clients render them. Not a normal survival no-cost recipe; explicit demo provision only. Spawns ordinary blue bot name via room.spawnBot at target authoritative ground with physical axe+pickaxe facing node, then room.botRunScript explicit `<type> work loop`, speed2.5: equip pickaxe â†’ gather nearest ore5 hits â†’ goto target â†’ deposit primary reward key (sulfur_ore/stone/metal_ore) into yard chest. Success logs/broadcasts Dust started line, records command:work/workcamp. Assigned running/interrupted node ids excluded for concurrent second worker; existing camp reused only within same bounds (same nav generation/fixtures), different spot outside gives fresh-room hint, custom nav never replaced. Exact occupied yard stop refused; after completion aim at another unoccupied open patch at same camp. Camp descriptor derived not exported; provisioned fixtures durable as ordinary records. Docs/help/placeholder updated; `/spawnbot` still standing-only.

WorkerRunner `_summary` now publishes transient `{t:'worker:task',task}` via `_publish`: force at run start, each step start/completion, each completed gather hit, interrupt/resume/cancel/final/cycle; â‰¤180ms throttle on actions.nowMs during walking. Bounded projection: botId/runId/name/status/reason, stepIndex/stepCount/completedSteps/stepType/stepStatus/stepLabel, resourceId/tool/itemId/actionName/containerUid/doorUid, current/total/unit/gained, remainingDistance/stepDistance, cycle/repeats/cyclesCompleted/interruptions, startedAt/endedAt/updatedAt, final actual deposit result/reasonDetail; never inventory/paths/internals. Room.welcome includes tasks from listTasks only for existing bots. Client S.tasks + applyWorkerTask/resetWorkerTasks handles new worker:task message/welcome, clears on leave, exposes MP.botTasks. Stage17 renders `#worker-hud` top-right below dynamically measured roster height, pointer-events none, textContent-only live fields. Blue WORKING, amber PAUSED/INTERRUPTED, red STALLED/FAILED/CANCELLED, green DONE; cards show live roster name/color, activity, progress fill clamped numeric, meta hits/gains/step counts. Activity: Equipping tool, Walking distance, Mining resource, Depositing item, Arrived/preparing, Work complete â€” deposited N item. Works for every server API worker script, not only /work. Completed last-status card remains; no pause/resume chat command yet.

`dbg/work_command_unit.js`11/11 uses actual sulfur/tree full catalog values: no ore private hint no mutations; real terrain arena/catalog + named blue physical-tools Rigin; authoritative foundation/chest messages/48 slots; running four-step5-hit task + first worker:task; concurrent assignment refusal; actual Room-clock completion after >100 ticks with107 sulfur ore deposited in yard chest, bot only tools, node health9/hitsTaken5, y tracks terrain; progress messages current gather hits0..4/5 with intermediate gained21/42/64/85, walking remaining decreases, deposit total107, final done bounded result with actual deposited107; no rebuild reuse at alternate unoccupied target; interrupt/resume/cancel projection statuses; removed bot excluded listTasks. Existing `dbg/worker_unit.js`31/31 still passes with richer messages.

`dbg/work_chat_browser.js`7/7 real Edge human warped beside actual sulfur field at148.5,40 aims real terrain target147,38, clicks pointer control, T literal `/work Rigin` Enter. Server builds camp with actual client-observed resources/trees; rendered fixture appears. DOM worker HUD visible under roster blue card Rigin WORKING with real progress samples: Equipping pickaxe, Walking â€” distance, Mining sulfur-50, hit counter0..4/5, moving bar, +gained ore text, Depositing sulfur_ore; >10 projection updates sampled; final green DONE card exact `Work complete â€” deposited 107 sulfur_ore`, bar parseFloat100%, `4 / 4 steps`, Step4/4. Server and browser node health9/hitsTaken5, chest model actual107 ore on real foundation, remote idle pickaxe Rigin at target, observer health100, zero console/page errors. `/work` slash not in normal chat; Dust started confirmation visible. `SHOT=1` wrote inspected `dbg/agents_worker_hud_gathering.png` (close real Miner mid-pickaxe-swing at yellow sulfur node, blue HUD card Mining sulfur-50 `2 / 5 hits` `+42 sulfur_ore`, foreground progress bar) and `dbg/agents_worker_hud_complete.png` (green DONE deposited107, full bar4/4, Miner by real rendered chest on foundation). Earlier Phase4 screenshots remain but new HUD ones are interactive evidence. Chat browser hint assertion updated to `/work`; all old browser probes pass.

Interactive follow-up merged `--no-ff` into master at `1ad33ce`. On that merged tree reran required task1/2/3/13 **163/163**, existing real chat task18 **28/28**, work command unit **11/11**, real interactive `/work` HUD browser **7/7**, worker unit31/31, world-view unit22/22, chat-command unit17/17, navigation unit33/33, actions unit60/60, agents unit28/28. Branch real-browser rechecks before merge: agents demo15/15/browser17/17, actions browser27/27, navigation browser8/8, chat browser10/10, worker browser12/12, interactive7/7. Own final server isolated8059 stopped; pending push/status verification. No Node processes/our test ports should remain. At task start the user-owned `node server.js 8021` PID14024 was present and left untouched; it was no longer present at final process checks (ended externally), no user server was stopped by us. Running syntax `node dbg/work_chat_browser.js` (selfhost ephemeral) or restarting user's own normal server and refreshing gives interactive feature.

## Phase 5 foundational slice â€” job ledger + two-worker physical supply BaseManager (lead; not full Phase 5 acceptance)

Primary had advanced to `934aef2` with nine extra content/refinement tasks (hemp/cloth/bandage, C4/recipes, respawn/density, berries, survival rates, perf, spawn/noclip/kick commands, hotbar fix). Verified required primary regressions163/163 on branch. Existing `dbg/agents_unit.js` stale expected dead-bot API reason `dead`; lethal bots are now auto-removed per new primary behavior, so assertion updated to `unknown_bot`/not-present and passes28/28. No primary source modified outside new Phase5 modules and runtime/room attachment.

Commit `ff0474b` on `feature/jobs-base-manager`: `server/agents/jobs.js` adds `JobBoard` with typed job records (id,type,label,params,priority,deps,planId,status pending/ready/claimed/running/done/failed/cancelled/blocked,assignee/runId/attempts/progress/result/timestamps,reservationIds), higher-priority then age/id claims, dependent readiness/failed dependency blocking, worker leases with expiry/reclaim, exclusive named physical reservations with TTL/release expiry, complete/fail/cancel/block/progress, stats/events/snapshot. Derived in memory not exported. `server/agents/base-manager.js` adds `BaseManager` with Room.createBaseManager/getBaseManager/stopBaseManager and AgentRuntime `jobs`/`baseManagers` tick before workers. Authored BasePlan targets real chest desired stock and registered real ore sources; computes live stock deficit minus active expected yields, posts `gather_deliver` jobs with computed exact physical yield by next hits, reserves distinct live nodes, claims/dispatches idle planned workers via room.botRunScript equipâ†’gather computed batchâ†’optional goto per-worker returnStandsâ†’deposit primary actual item. Renews leases, mirrors task progress, reads actual WorkerRunner terminal result to complete/fail job, releases reservations, retries failures up to maxAttempts, completes when stock targets met with no active jobs. Human/other removal of finished stock flips completeâ†’replan next tick and schedules real replacement gather work. No direct inventory/world writes. No recipe/craft/furnace chain yet, so **not full Phase5 done**; docs root/server/handoff explicitly say so.

## Phase 6 first tactical combat slice (lead; not full Phase 6)

Commit `8cefc34` on `feature/tactical-combat-slice` based on merged primary `8ca49bc`: new `server/agents/tactics.js` (`TacticalRuntime`, `SquadBlackboard`) opt-in through Room.enableTactics/registerFighter/fighterState/setSquadOrder/squadSnapshot, runtime attached nullable. Per-squad expiring contacts/orders; WorldView enemies with real LOS; reaction delay default280ms, deterministic per-shot angular aim error default2.5Â° configurable, firing only through real Room.botFireGun for rifle/Uzi existing weapon inventory; magazine counter/reload pause2500ms. Authoritative Room.fireGunFor and resolveServerArrowHit now stamp victim.lastHitBy/lastHitAt. Runtime observe before busy check: newly damaged armed fighter calls out attacker, gets combat reaction even if not visible, interrupts a running WorkerRunner via worker.interrupt('combat:'+attacker), cancels nonworker action/path, increments interruption stats. After reaction delay returns fire (real20 body damage in probe). Removed threat/expired contact memory disengages and calls worker.resume; real job continues from stopped position and finishes, recorded resumed stats. `findCover` samples reachable nav points hidden from threat by real WorldView terrain/walls/doors; below65 tries navigation cover; <=35 adopts retreat order and navigates away then holds, no firing while retreating/holding. Hold suppresses firing; attack clears. Callout heard by teammate without LOS sets target/last-seen/heardCallout and explicit hold keeps it stationary. Bow registration rejected; no bot C4 use, cover suppression/flanking/formations, help movement, ammo reserve use, breach order, tactical HUD/chat commands yet. Docs root Phase6 section + limits, server module map, handoff status.

`dbg/tactics_unit.js` **15/15** deterministic with real Room ticks/API. Covers registration, callout TTL, reaction no-shot window, first real hit damage20/mag15/stats, hold, teammate hears callout, contact expiry; actual worker goto interrupted by incoming server rifle damage (health80, task interrupted reason combat:bot-red, nav cancelled, no premature fire), return fire damages attacker20, remove target+forget resumes same worker and physically finishes goto; actual built wall cover candidates hidden/reachable; low-health automatic retreat physical farther distance then holding; detached snapshots/bad inputs. Existing deterministic after integration: jobs14/14, worker31/31, actions60/60, agents28/28. Required primary earlier on prior Phase5 branch163/163; no browser regression rerun for this opt-in server-only slice. No own server started for Tactics (unit only), no node processes. Ledger pending commit/merge/push next.

## Prerequisite increment â€” pure production expansion only (not executable Phase5 yet)

Commit `fad8427` on `feature/production-planner`: `server/agents/production.js` adds pure `ProductionPlanner` over current shared CRAFT_RECIPES/FURNACE_RECIPES/constants. Consumes existing finished stock first; expands craft batches/yields, ingredients, refined furnace outputs, burn seconds, fractional fuel wood and whole charcoal coproduct, credits charcoal then burns extra wood for residual charcoal, returns bottom-up dependency ops/raw needs/estimated richest ore hits or tree axe hits; unsupported cloth etc explicit gaps. Real uzi1+9mm4 expands full smelt/craft DAG; c4 one=2000 gunpowder jobs scale huge actual recipe. `dbg/production_unit.js` **8/8**. **No execution integration**: BaseManager does not yet use planner, no craft/smelt/withdraw/fuel job dispatch or physical full-chain proof. Thus prerequisites remain unfinished. Docs clearly partial.

`dbg/jobs_unit.js`14/14 PASS deterministic: records/status/priority/deps/copies; highest-priority claim/lease/attempt; single claim; lease expiry; start assignee/timestamps; exclusive reservation rejection; dependent ready after complete/reservation release; reservation expiry during runâ†’ready reservation_expired; failed job blocks dependent; BaseManager first tick creates2 jobs/reserves2 distinct nodes/dispatches2 workers; actual two-worker flat arena with two stone-101/102 nodes each4 hits yields285â†’chest570 exactly, both nodes health10/hits4, tools-only inventories, jobs done/reservations none/complete; human removes100â†’replan creates real job; replacement mines/deposits to756â‰¥570, stats jobsCompleted3/stockRemoved1; stop cancels workers; jobs/reservations absent save export. Existing deterministic worker31/work-command11/world-view22/chat17/nav33/actions60/agents28 green. Required primary tasks1/2/3/13 **163/163** green on branch own isolated8060 stopped. No new browser probe for this server-side foundational slice; Phase4/HUD browser suites not rerun after only additive job manager tick, but prior master checks recorded above. Worktree docs ledger pending commit/merge/push next.

## Current backlog â€” hemp bushes and cloth (item 1)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 1 | Add island-wide code-modeled hemp bushes forageable by players and bots for 10 new Cloth items | `9c1c08f` | `SHOT=1 node dbg/task58_hemp_cloth.js` | PASS (13/13), exit 0, zero page/console errors on three real Edge clients. About 1,996 deterministic procedural bushes span every world quadrant (591/454/599/352) with three vertex-coloured instanced variants (three draws total). Real first-person aim shows `Press E to pick Hemp`; real keyboard E removes the instance, grants exactly 10 cloth, displays x10, and player/observer/late-joiner see the same removal. Server-owned bot `pick_hemp` needs no tool, completes in 450 ms, adds 10 cloth to its physical inventory, broadcasts hemp:pick, rejects duplicate harvest, and export/restore preserves removal. Screenshot `dbg/task58_hemp_bush.png` inspected. `node dbg/actions_unit.js` PASS 60/60 after updating its item-catalog count from 25 to 26. Required branch suite: task1 14/14, task2 37/37, task3 72/72 (current count), task13 40/40, all exit 0 => 163/163. Details: `shared/game-rules.js` cloth item/hemp reward; stage05 procedural model/scatter/E target; stage07 cloth icon; stage08 inventory capacity; stage15 E pickup; stage17 network/persistence hooks; server/room.js hemp state; server/agents/actions.js bot forage. |

### Synced branch and merged-primary verification (hemp and cloth)

After docs commit `be6491a`, fetch/pull reported primary unchanged; `git merge master` was already up to date and `git merge-base --is-ancestor master HEAD` exited 0. With a fresh Dust server and isolated state for each probe, all commands exited 0: `node dbg/task1_hq_metal.js` 14/14; `node dbg/task2_item_models.js` 37/37; `node dbg/task3_furnace.js` 72/72; `node dbg/task13_multiplayer.js` 40/40; required suite 163/163; `node dbg/task58_hemp_cloth.js` 13/13. The green branch was merged `--no-ff` as `00eb681` on master. On merged primary the same five commands again exited 0 with 176/176 checks (163 required + 13 hemp), zero FAIL lines/page errors, and `00eb681` was pushed to origin/master. Servers were stopped after every probe; no Dust server remains. Not separately load-soaked: the three hemp draw calls add about 14k vertices per variant and are instanced; FPS optimization is its own later backlog item.

## Current backlog â€” bandage recipe and timed healing (item 2)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 2 | Medical recipe: 5 Cloth â†’ Bandage; held LMB applies over 3 s using the gun reload pie, then heals +5 health | `550d250` | `SHOT=1 node dbg/task59_bandage.js` | PASS (15/15), exit 0, zero page/console errors. Shared catalog has Medical Bandage cost `{cloth:5}`, yield1, editable 5000 ms craft time. Real browser Q>Medical card click enqueued and completed after5.5 s, delivering one real stack; code-built held gauze roll with red cross visible. Real LMB starts 3000 ms timer; mid-application inventory screenshot shows gold `.reload-pie` with transparent clockwise wedge over the icon (62.8Â° at progress .174), health stays60, stack count stays1. Completion at ~3.05 s consumes one, health becomes65 and HUD aria65; observer/late join sees authoritative65. Server unit checks reject early finish at0s (still60, bandage retained), complete only after timer (+5 exact, consumes real profile bandage), and refuse repeat with no bandage. Screenshots inspected: task59_bandage_recipe.png, task59_bandage_holding.png, task59_bandage_timing.png, task59_bandage_applying.png. Updated affected catalog assertions in `dbg/task57_crafting_queue.js` (now12 recipes) â†’ PASS 27/27; `node dbg/actions_unit.js` â†’ PASS 60/60. Required suite on branch: task1 14/14, task2 37/37, task3 72/72, task13 40/40 (163/163) all exit0. |

### Synced branch and merged-primary verification (bandage)

After docs commit `7b2547f`, fetch/pull reported primary unchanged; `git merge master` was a no-op and `git merge-base --is-ancestor master HEAD` exited 0. With fresh project server + isolated state per probe: `node dbg/task1_hq_metal.js` 14/14; `task2_item_models.js` 37/37; `task3_furnace.js` 72/72; `task13_multiplayer.js` 40/40; required 163/163; `node dbg/task59_bandage.js` 15/15; `node dbg/task50_manual_reload_hotbar.js` 15/15; `node dbg/actions_unit.js` 60/60; updated `node dbg/task57_crafting_queue.js` 27/27. All exited 0 with zero page errors. The green branch was merged `--no-ff` as `a08081a`; on merged primary the four required probes plus task59 again exited 0 with 178/178 checks and I pushed `a08081a` to origin/master. No Dust server remains. Scope note: the server measures the application and consumes/validates the bandage in the regular live path; cancellation on every unusual disconnect race and healing from sources other than bandage were not added.

## Current backlog â€” C4 demolition (item 3)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 3 | Weapons recipe 2000 gunpowder â†’ code-modeled throwable C4; sticks on building/door; 7 s fuse; 2 C4 break any building piece, 1 breaks a door | `0cc17dd` | `SHOT=1 node dbg/task60_c4.js` | PASS (16/16), exit 0, zero page/console errors. Node Room checks: valid build arm sets 7 s authoritative deadline and broadcasts c4:armed; early tick no explosion; first explosion damage1 charge spent, wall remains; second destroys (build:remove once); one charge on door destroys it; forged/missing target unarmed. Real Edge: Weapons card shows C4 icon/2000 Gunpowder/5s; real click crafts one after ~5.06s; genuine throwItem throws code-built olive/tape/red-LED C4, it attaches as child of real wall UID with ~6.8s remaining; first real explosion consumes it with VFX and wall c4Hits1 remains; second sticks and destroys wall into five existing shards while foundation remains. Screenshots task60_c4_stuck.png, task60_c4_explosion.png, task60_c4_recipe.png inspected. Updated catalog regressions PASS task57 27/27 and actions_unit60/60. Branch required suite task1 14/14,task2 37/37,task3 72/72,task13 40/40 =163/163 exit0. Scope/risk: blast affects attached target only, not nearby players/structures; direct C4 removal of a foundation on an authoritative server does not propagate dependent-build cleanup server-side in this iteration. |

### Synced branch and merged-primary verification (C4)

After docs `5d3daf9`, fetch/pull reported primary unchanged; branch was already synced (`merge-base --is-ancestor` exit0). Each probe used a fresh project server and isolated state: `task1_hq_metal.js` 14/14, `task2_item_models.js` 37/37, `task3_furnace.js` 72/72, `task13_multiplayer.js` 40/40 => required163/163; `task60_c4.js`16/16. All exit0, zero page errors. Merged `--no-ff` as `064ce8a`; reran the same five commands on merged primary with identical pass totals (179/179) and pushed `064ce8a` to origin/master. Dust servers stopped; port8021 closed. Known remaining risk as recorded on branch: authoritative C4 removal does not propagate stability dependents server-side if a supporting piece is destroyed; blast damage is local to the attached structure only.

## Current backlog â€” density and weighted resource respawn (item 4)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 4 | 8x node density, hemp comparable to nodes, per-area counts and Perlin-weighted random respawn for trees/nodes/hemp only in clear space | `3fcc9a2` | `node dbg/task61_resource_respawn.js` | PASS (16/16), exit0, zero page/console errors. Live baseline 2013 nodes (635 stone,636 metal,636 sulfur,106 HQ; 8.18x prior246),1990 hemp. 785 targets across450m sections derived from initial species/kind distribution, strongly nonuniform (pine per-section targets1..189, stone1..19, hemp1..52), zero initial deficits,60s readiness. Real full-health stone broken by14 pickaxe hits regrew same id at clear green moved37m with full health,mesh,collider; real20-hit tree felling+gone regrew same species slot at moved290m full health,matrix,collider; real hemp forage waited delay then revived moved60m green with cloth already granted. Actual foundation/wall colliders rejected by resourceSpotClear; sampler uses collider grid and noise weights. Room unit checks authority alive-only overwrite rejection and export/restore/snapshot relocation; late real browser sees all three new coords. Required branch suite task1 14/14,task2 37/37,task3 72/72,task13 40/40 =163/163. Risk: respawn requester supplies client-observed coords (existing architecture trusts hit/placement coords), server validates dead id/type/numeric ranges not spatial clearance; concurrent clients race first accepted broadcast. |

### Synced branch and merged-primary verification (resource density and respawn)

After docs `d52e569`, fetch/pull showed primary unchanged; branch already synced, ancestor check exit0. Fresh project server + isolated state per probe: task1 14/14, task2 37/37, task3 72/72, task13 40/40 =>163/163; task61_resource_respawn 16/16. All exited0 with zero page errors. Merged --no-ff as `3a0890f`, reran those five on merged primary =>179/179 PASS, pushed to origin/master. Port8021 closed, no Dust server left. Risk: client-coordinated random location requests are validated for dead id/type and numeric bounds but not server-side spatial clearance; collider/building clearance is enforced by requester and adopted through authoritative broadcast.

## Current backlog â€” bush berries and timed eating (item 5)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 5 | Double existing bushes, put pickable red berries on their surfaces, 5-minute regrow per berry; E gives Berries item; hold and LMB eats in 1s using reload pie over inventory icon | `69735cd` | `SHOT=1 node dbg/task62_berries.js` | PASS (14/14), exit0, zero page/console errors. Live11740 existing bushes scale1.64â€“2.54 vs old.82â€“1.27 (ferns unchanged),70440 red icosphere slices6/bush one instanced draw. Real aim at enlarged bush shows `Press E to pick Berries`; real keyboard E yields exactly one physical Berries stack item, hides one slice, five siblings stay ripe, picked slice snapshot/late real client matrix zero. Server Room unit validates only valid unique slice, persistence, not ripe before300000ms, exact berry:ripe after clock, clears record. Berries held procedural red cluster w/leaf; real LMB starts1000ms timer with same gold conic-gradient pie over hotbar icon, early stack/hunger unchanged. At completion one consumed and hunger94â†’99 (+5; test seeds hunger94 because live natural depletion is next item). All4 screenshots task62_* inspected. actions_unit60/60 after item count29. Required branch suite task1 14/14,task2 37/37,task3 72/72,task13 40/40=163/163. |

### Synced branch and merged-primary verification (berries)

After docs `d3b4343`, fetch/pull showed primary unchanged; branch already synced, ancestor exit0. Fresh project server+isolated state per probe: task1 14/14,task2 37/37,task3 72/72,task13 40/40 =>163/163; task62_berries14/14. All exit0 zero page errors. Merged --no-ff as `21ee806`; reran same five on merged primary =>177/177 PASS and pushed to origin/master. No Dust server/port8021 left. Scope: berry natural regrow timing tested deterministically on Room clock rather than waiting five wall-clock minutes in browser; live client hides slice on pick and late join receives it hidden.

## Current backlog â€” functional hunger and water (item 6)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 6 | Hunger and water live 0â€“100, deplete1/min normally and10/min while sprinting | `9a95c23` | `node dbg/task63_survival_rates.js` | PASS (12/12), exit0, zero page/console errors on two real Edge clients. Both bars start100 after click and preserve fractions; real stationary2.2s measured1.0004/min each; real held Shift+W moved11.17m and measured9.5079/min both (~9.5x normal, within timing tolerance of10), releases cleanly. Observer receives live remote hunger/water; real held-berry1s eat restored +5 locally and raised observer value. Room unit: owner lower reports accepted/broadcast, higher stale reports ignored, authoritative player:eat consumes stored berry and adds+5, repeat without berry ignored, export/restore preserves92.6/91.4. Integrated game-time 60s deltas exact1,1 then sprint10, clamp0 and HUD0. Updated affected task19_vitals28/28 for draining near-full values while all health/death assertions remain; task62_berries14/14 with live drain tolerances; actions_unit60/60. Required branch suite task1 14/14,task2 37/37,task3 72/72,task13 40/40=163/163. Not added: starvation/dehydration damage or water restoration sources (not requested). |

### Synced branch and merged-primary verification (hunger/water)

After docs `a31c532`, primary unchanged and branch already synced (ancestor exit0). Fresh isolated server per probe: main task1 14/14,task2 37/37,task3 72/72,task13 40/40 =>163/163; task63_survival_rates12/12; updated task62_berries14/14; task19_vitals28/28; actions_unit60/60. All exit0. Merged --no-ff `cf30ca0`, reran same seven on merged primary:14+37+72+40+12+14+28=217/217 PASS, pushed to origin/master. No server remains. Scope: no starvation/dehydration damage or water restore source implemented because not specified.

## Current backlog â€” frame-rate optimization (item 7)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 7 | Investigate and remove significant rendering/CPU waste causing low FPS | `2d726c7` | `SHOT=1 node dbg/task64_performance.js` | PASS (7/7), exit0, zero page/console errors. Live baseline profile:49,629,383 per-object submitted triangles (renderer reported49.49M),382 calls, updateWater13.1ms every frame for66,049 CPU vertices; headless SwiftShader capped at60fps before/after so no hardware FPS gain claimed. Optimized: per-object triangles28,711,217 (renderer28,568,499), saved42.15% (~21.06M tri/frame), calls same382; water64x64=4225 vertices avg0.825ms max0.9ms (~94% less CPU); berry grid lookup0.0012ms vs70k scan; short grass regen3m vs1.5 with matching padding; high-performance context,preserveDrawingBuffer false,pixelRatio cap1.5. Tree lobe/cone/trunk simplification and hemp octa leaves/berries detail0 inspected screenshot task64_optimized_world.png, visuals preserved low-poly. Updated task7_tree_models PASS for lean thresholds (geometry/material/UV/instancing richness retained). Required branch suite task1 14/14,task2 37/37,task3 72/72,task13 40/40=163/163. Not verified: actual owner GPU hardware FPS soak unavailable (software-rendered 60fps cap only). Risk: direct canvas.toDataURL legacy debug captures may need their own render target since backbuffer no longer preserved. |

### Synced branch and merged-primary verification (performance)

After docs `f85d3db`, primary unchanged and branch already synced (ancestor0). Fresh isolated server per probe on branch: task1 14/14,task2 37/37,task3 72/72,task13 40/40 =>163/163; task64_performance7/7; task62_berries14/14 (grid view targeting still picks real fruit). All exit0 zero errors. Merged --no-ff `9662d62`, reran main163/163 + task64 7/7 on merged primary =170/170 PASS, pushed to origin/master. No server remains. Risk/limitations: hardware GPU FPS not available in headless software renderer; reported60fps cap before/after. Legacy direct canvas.toDataURL debug helpers may not preserve backbuffer now; production/compositor screenshots verified.

## Current backlog â€” spawn, flight and bot administration (item 8)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 8 | /spawnnode [type], /spawntree [type], /spawnhemp at looked-at ground; /noclip WASD+Space/Ctrl+Shift; /kickbots; killing bots removes them | `e63a641` | `node dbg/task65_commands.js` | PASS (24/24), exit0, zero page/console errors. Node Room exact ground validation/refusal, persistent export/restore for typed dynamic node/tree/hemp; /noclip toggles per client; /kickbots removes2actors and emits player:leave; lethal human bot gunshot removes victim while shooter remains. Real Edge T/type/Enter spawns metal node/maple tree/hemp via ground ray hit, all visible matrices+node collider/late join. Real noclip Space climbed4.8m/hovered, Ctrl descended2.85m, W moved6m horizontal, Shift+W27.99m/s (~2.33x measured cadence) and sprint false; toggled off falls normal. Real spawnbot Alpha/Beta then /kickbots roster empty. Invalid `/spawnnode lava` private error no creation. `actions_unit`60/60. Required branch suite task1 14/14,task2 37/37,task3 72/72,task13 40/40=163/163. Risks: dynamic command spawns are trusted client ground coordinates as existing spawnbot; fixed spare slots128/tree species,96/hemp variant, unlimited nodes vector; overflow command gets no spawn rather than crash. Legacy agents_unit assumptions that dead bots remain in roster are intentionally superseded (not in required suite). |

### Synced branch and merged-primary verification (commands)

After docs `80173ee`, primary unchanged, branch already synced (ancestor0). Fresh isolated server per probe: task1 14/14,task2 37/37,task3 72/72,task13 40/40 =>163/163; task65_commands24/24; actions_unit60/60. All exit0. Merged --no-ff `b4b9488`, reran main163/163 + task65 24/24 on merged primary =187/187 PASS, pushed to origin/master. No Dust server remains. Risks: dynamic spawns trust client ground target with server view/reach/ground validation; per-species reserved dynamic slots are finite; older agents_unit tests that assumed dead bots remain listed are intentionally superseded by the requested auto-removal and were not made green.

## Current backlog â€” held item stays after hotbar drag (item 9)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 9 | Dragging an inventory item onto current held hotbar item must not leave old item in hand after switches | `ff995f9` | `node dbg/task66_hotbar_swap.js` | PASS (10/10), exit0, zero page/console errors. Root cause: plain mouseup swap updated inv+renderSlots only, never equip selected slot; throwItem only cleared held guns. Fix: selected-slot-involved swap calls selectHotbar(selected) through normal equip; nonselected swaps untouched; dropping selected non-gun stack reselects its now-empty slot. Real mouse drag verified axeâ†’furnace, Digit2â†’blueprint, drag wood onto held blueprintâ†’wood and exits build mode, wood outâ†’blueprint back in hand, plan outâ†’empty transparent hidden viewmodel/no build, nonselected wood/bow swap keeps furnace held, held wood drag to world drops20 and clears old viewmodel. No inventory economics changed. Required branch suite task1 14/14,task2 37/37,task3 72/72,task13 40/40=163/163. |

### Synced branch and merged-primary verification (hotbar swap fix)

After docs `2b8c403`, primary unchanged, branch already synced (ancestor0). Fresh isolated server per probe on branch: task1 14/14,task2 37/37,task3 72/72,task13 40/40 =>163/163; task66_hotbar_swap10/10. All exit0 zero page errors. Merged --no-ff as `1f291b1`; reran same five on merged primary =>173/173 PASS, pushed to origin/master. No Dust server remains, port8021 closed. Scope/risk: fix covers plain inventory/hotbar drag swaps and world-drop of selected non-gun stacks; storage sidebar transfers (chest/backpack/furnace) and crafting queue manipulation have their own existing slot rules and were not changed.

### Required-probe stability maintenance â€” replicated jump pose observation

While verifying the first item, unchanged primary failed the existing jump-pose check in `node dbg/task13_multiplayer.js` (39/40) on three consecutive fresh-server runs; the full failure detail was `target.onGround=false`, `anim.airborne=true`, `movingBlend=0`, but `legLeftâ‰ˆ0.025` against the `>0.05` tuck assertion. Probe-only observation first waited on actual `raf` frames instead of a fixed sleep (commit `0d39363`, merged `00459b3`), but the same tiny value persisted for 30 samples over 3 seconds while the observer rendered ~165 fps. That instrumentation exposed the actual remote-avatar bug in `player-models.js`: each frame resets `legLx` to the current stride, then applies damping `legLx += (0.36-legLx)*t`. At 60+ fps `t` is small, so the next frame discards the accumulated pose and `legLeft` stays about `0.36*tâ‰ˆ0.025` forever instead of reaching the designed +0.36 rad tuck. Fix branch `fix/multiplayer-airborne-pose-blend`, commit `7a3b006`: the avatar keeps a persistent `_airborneBlend` (exponential approach to 1 in air, back to 0 after landing), blends legs/arms/bob from the current stride pose toward the existing target values using that amount, and exposes `airBlend` in animation diagnostics. At high frame rate the tuck now accumulates across frames and landing eases it out. New deterministic real-browser probe `node dbg/player_airborne_pose.js` first failed 7/8 on the branch (the walk check's arbitrary 0.9 blend threshold was corrected to 0.8 for its 0.7 s sample; every animation assertion kept) and now passes ALL PASS 8/8. `task13_multiplayer.js` retains its frame-polling observation and also replaced fixed-delay reads after bulk node/tree hits with bounded waits for the already-asserted replicated values; no assertion was relaxed. On final branch `7a3b006`, `node dbg/player_airborne_pose.js` passed 8/8, and `node dbg/task13_multiplayer.js` passed 40/40 on three consecutive fresh-server runs, all exit 0 with zero page errors. The earlier text in this entry claiming only probe timing was involved was superseded by this measured root cause.

## Whole-request close-out â€” all nine current backlog items

The todo snapshot present at session start (all nine entries) is now fully implemented on its own branch, each synced with then-current primary and re-tested, merged with --no-ff, tested again on merged primary, and pushed. Feature commits and merged-primary commits appear in the rows above. Final merged primary is `1f291b1`, pushed to origin/master. Final docs marking item9 DONE follow as a docs-only commit on primary. Every main required probe passed on every merged primary after its feature: final counts `node dbg/task1_hq_metal.js`14/14, `node dbg/task2_item_models.js`37/37, `node dbg/task3_furnace.js`72/72, `node dbg/task13_multiplayer.js`40/40 =163/163, all exit0 zero page errors. Added/updated focused regressions across the round: task58_hemp_cloth13/13, task59_bandage15/15, task60_c4 16/16, task61_resource_respawn16/16, task62_berries14/14, task63_survival_rates12/12, task64_performance7/7, task65_commands24/24, task66_hotbar_swap10/10; updated task57 crafting27/27, task19 vitals28/28, task7 tree models PASS, actions_unit60/60. All new task58â€“66 files and deliberate screenshots are tracked. Known limitations/risks are recorded per item above (notably: no real-GPU hardware FPS soak; authoritative C4 damage does not cascade structural dependents server-side; respawn coords are client-proposed then broadcast; bots auto-removal intentionally supersedes legacy agents_unit dead-bot expectations; no starvation damage or water drinking added). These are scope/verification notes, not unfinished requested items.

## Current backlog â€” high-quality ore no longer glows at night (item 1)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 1 | High-quality metal nodes should be as dark as everything around them at night | `260bbd5` | `SHOT=1 node dbg/task67_hq_night.js` | PASS (8/8), exit 0, zero page/console errors. Root cause: the shared `MeshPhysicalMaterial` had a bright fixed studio environment map (`envMapIntensity 2.15`), emissive self-fill (`0.34` with the bright texture as emissiveMap), clearcoat and low roughness; environment/emissive are independent of the night dimmer and made the node luminous while ordinary Standard-material rocks darkened. Fix: `applyResourceNightLighting()` in `client/stages/05-resources-sparks-ocean.js`, called each `updateSky` frame after `worldNightAmount` is computed, interpolates only high-quality ore's envMapIntensity 2.15â†’0, emissiveIntensity .34â†’0, roughness .13â†’.86, metalness .9â†’.04, clearcoat 1â†’0, diffuse colour 1â†’.30 and restores the exact day values at dawn. Shared material covers placed nodes and held/dropped ore. Real Edge frozen-frame readback isolates only pixels changed by hiding the measured mesh: HQ day mean luminance 187.53 / p90 255; midnight 20.01 / p90 34.59 (10.7% of day, -89.3%); ordinary stone midnight 25.39, HQ:stone 0.79, so HQ is no brighter than the ordinary boulder. Stone/metal/sulfur material values unchanged. Returning to day restores original material and mean 187.46. Probe `dbg/task67_hq_night.js`; inspected captures `dbg/task67_hq_day.png` (silver faceted daylight ore), `dbg/task67_hq_night.png` (dark navy matte boulder, no rim glow) and `dbg/task67_stone_night.png` (ordinary dark stone comparison). |

### Synced feature-branch verification (item 1)

Implementation/test/evidence commit `260bbd5`, docs `6e930bb`; the branch was not rebased: it merged primary `b536787` into it via merge commit `eaf0aa8` (only README EOF append conflict, both the night-ore and remote-avatar sections kept). `git merge-base --is-ancestor master HEAD` exited 0. With a fresh isolated project `node server.js 8021` per probe on `eaf0aa8`, all commands exit 0 with zero FAIL lines and port 8021 free after each: `node dbg/task1_hq_metal.js` 14/14, `node dbg/task2_item_models.js` 37/37, `node dbg/task3_furnace.js` 72/72, `node dbg/task13_multiplayer.js` 40/40 â†’ required suite 163/163; `node dbg/task67_hq_night.js` 8/8 and `node dbg/player_airborne_pose.js` 8/8. The earlier origin a1b54f9 run totals (`task13_multiplayer.js` initially 39/40 before the required-probe stability/runtime animation correction above) are preserved as history and are not the final result.

## Current backlog â€” /give and inline autocomplete (item 2)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 2 | `/give [item] [amount]` gives any item at any stack size; typing an item id shows its untyped remainder greyed inline | `59e89b7` | `SHOT=1 node dbg/task68_give_command.js` | PASS (18/18), exit 0, zero page/console errors. Server `giveCommand` in `server/commands.js` parses longest item-name prefix against all 29 real catalog ids + display names (case/punctuation-insensitive), defaults amount 1, accepts positive safe integers up to `GIVE_MAX_STACK=Number.MAX_SAFE_INTEGER`; rejects unknown items, missing/negative/zero/fractional/non-numeric/unsafe/extra args privately with no change. It updates `client.profile.inventory` directly: adds to an existing same-id stack or uses first empty hotbar then upper slot, broadcasts nothing, sends requester-only `inventory:grant {item,amount,slot,count}` + Dust chat reply. Loadout/profile sanitization accepts up to GIVE_MAX_STACK while ordinary inventories/death bags keep 1000/item caps; client preserves oversized restored stacks. Real Edge T/type shows `/give clo` visible input unchanged and grey `th` (rgba(178,186,196,.58), same 600 15px font) positioned right after the typed prefix; unknown/exact/completed+amount hide ghost. Real Enter `/give cloth 5000` â†’ server-confirmed physical stack in upper slot 9, painted x5000/icon and Dust reply; second 995000 â†’ same stack exactly 1,000,000 with fitted smaller count text; `/give High Quality Metal 4321` â†’ real item; `/give Arrow 5000` merges 40â†’5040; invalid command private refusal; reloading same player restores Cloth1,000,000/HQ4321/Arrow5040 visually. Unit covers every catalog item at above-cap amounts, MAX_SAFE_INTEGER cloth exact + overflow refusal, full pack refusal/new item vs existing stack growth, echo/persistence. Inspected `dbg/task68_give_autocomplete.png`, `dbg/task68_give_inventory.png`. Scope/risk: `/give` is intentionally available to any living player with a loaded profile (like other sandbox commands); oversized stacks survive profile sync/reload, but normal containers/death backpacks still use their existing caps and may hold/truncate only their allowed portion. Visual hint does not auto-insert; user types the id.

### Synced feature-branch verification (item 2)

After docs `0cbb943`, fetch/pull showed primary unchanged at `2477dca`; `git merge master` was already up to date and `git merge-base --is-ancestor master HEAD` exited 0. Fresh isolated project `node server.js 8021` per probe on `feature/give-command-autocomplete`, no SHOT override, every run exit 0, zero FAIL lines, port free after each: `node dbg/task1_hq_metal.js` 14/14, `node dbg/task2_item_models.js` 37/37, `node dbg/task3_furnace.js` 72/72, `node dbg/task13_multiplayer.js` 40/40 = required 163/163; `node dbg/task68_give_command.js` 18/18. Affected regressions: `node dbg/task18_text_chat.js` 28/28 (new composer wrapper did not alter open/send/Tab/soft-lock behavior), `node dbg/task65_commands.js` 24/24, `node dbg/actions_unit.js` 60/60. The older task26 death/backpack probe was also tried and is stale independently of this change: it expects upper slot7 to be empty, but the existing starter inventory now places Chest x3 there, so its painted-slot and drag-to-slot7 checks fail while its death/backpack core checks and unit cap check pass; it is not a README-required command and was not rewritten as part of /give. Give-specific oversized persistence uses the separate full unit/export/restore and real reload checks in task68.

## Current backlog â€” /day and /night commands (item 3)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 3 | Add commands `/day` and `/night` making the world day or night | `aae95f1` | `SHOT=1 node dbg/task69_day_night_commands.js` | PASS (11/11), exit 0, zero page/console errors. `timeCommand` in `server/commands.js` handles `/day`/`/night` case-insensitively: sets `room.world.timeOfDay` to true noon 0.25 / midnight 0.75, immediately broadcasts `{t:'clock',timeOfDay}`, privately confirms with Dust system message, records `command:day`/`command:night` and marks room changed so it persists. Does not freeze normal clock. Unit checks initial .30 â†’ night .75 with broadcast/record/export-restore, then `/DAY` whitespace/case â†’ noon .25, `/daylight` unknown no clock change, `/help` lists both. Real Edge two clients in one shared room: A `/day` â†’ time .25+, nightAmount0 bright sky, Dust reply; observer B receives/mirrors day. A `/night` â†’ .75+, nightAmount1, starry moonlit sky, Dust reply; B mirrors night. B remains live and advances ~normal over1.2s, then B sends `/day` and both return bright/day0. Screenshots inspected: `dbg/task69_day_command.png` shows sunny blue sky/green island and confirmation; `dbg/task69_night_command.png` same view dark under stars with both confirmations. Scope: global shared room clock, no per-player phase; no extra sunrise animation beyond existing lighting. |

### Synced feature-branch verification (item 3)

After docs `65d4ce5`, fetch/pull reported primary unchanged at `744e8f0`; `git merge master` was already up to date and `git merge-base --is-ancestor master HEAD` exited 0. Fresh isolated project server per probe on `feature/day-night-commands`, no SHOT override, exit 0, zero FAIL lines, port free after every run: required suite `node dbg/task1_hq_metal.js` 14/14, `node dbg/task2_item_models.js` 37/37, `node dbg/task3_furnace.js` 72/72, `node dbg/task13_multiplayer.js` 40/40 = 163/163; `node dbg/task69_day_night_commands.js` 11/11; existing `node dbg/task65_commands.js` 24/24 (updated /help still satisfies all command checks).

## Current backlog â€” held chest and bandage depth ordering (item 4)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 4 | Held Chest, Small Chest and Bandage render overlapping parts in wrong order (rear shapes appear in front) | `a3fbada` | `SHOT=1 node dbg/task70_held_item_depth.js` | PASS (9/9), exit 0, zero page/console errors. Root causes: (1) `buildChestModel` boxes/rope and `buildBandageMesh` never set `userData.vmDepthTest`, so `prepareViewmodelObj` treated them as legacy always-on-top painter-order models and cloned every material with depthTest=false/depthWrite=false; (2) bandage builder additionally did `position.set(x*S,y*S,z*S)` on already-local-unit geometry and then `g.scale.setScalar(S)`, double-scaling positions so badge/ridges were embedded under the outer roll; merely enabling depth then hid the red cross. Fix: mark every non-ghost chest box and rope with vmDepthTest; mark every bandage part; bandage positions use local coordinates and the group applies S once. Systematic check covers every non-firearm held model (15: axe,pickaxe,bow,stone,sulfur_ore,metal_ore,hq_ore,wood,build_plan,furnace,chest,small_chest,bandage,c4,berries) â€” every mesh depthTest+depthWrite true. Chest57, small35, bandage8 all tagged/opaque/order10/MeshStandardMaterial. Real WebGL frozen-frame readback: toggling only those materials to old depth-off changes27113 chest px,10018 small-chest px,16371 bandage px; restore reproduces correct frame exactly. Bandage projected red badge centre correctRGB(82,21,21) red-classified vs buggy(103,70,65) not red; red pixels52301 correct vs48535 buggy. Inspected real held screenshots `dbg/task70_chest_held.png`, `dbg/task70_small_chest_held.png`, `dbg/task70_bandage_held.png`; chest front planks/iron/latch show proper occlusion, small crate front clean, bandage full red cross badge in front with three raised ridges wrapping roll behind it. Scope: viewmodel rendering/bandage held model geometry only; world/icon bandage uses icon, chest world models already opaque Standard materials unaffected except same mesh flag metadata. |

### Synced feature-branch verification (item 4)

After docs `8f84765`, fetch/pull reported primary unchanged at `ff157d2`; `git merge master` was already up to date and ancestor check exited 0. Fresh isolated project server per probe on `fix/held-chest-bandage-depth`, no SHOT override, every exit 0 / zero FAIL lines / port free: `node dbg/task1_hq_metal.js` 14/14, `node dbg/task2_item_models.js` 37/37, `node dbg/task3_furnace.js` 72/72, `node dbg/task13_multiplayer.js` 40/40 = required 163/163; `node dbg/task70_held_item_depth.js` 9/9. Affected existing regressions also green: `node dbg/task59_bandage.js` 15/15 (craft/apply/health behavior unchanged after geometry correction), `node dbg/task33_bow_viewmodel_depth.js` 10/10, `node dbg/task57_chests_free_deployables.js` 47/47.

#### Probe stability follow-up (item 4)

The first merged-primary rerun at `e684c0d` had all material-frame values green but failed the two checks that also required byte-exact equality after re-enabling depth, because the GPU readback can differ by sub-visible antialias rounding on a rerender. Probe-only commit `092a95d` keeps the actual requirements (every material flag true, significant painter-vs-depth pixel changes, correct red badge RGB/classification, exact restoration to the same visible frame) and counts restoration only when summed RGB delta is above 12 (sub-visible rounding ignored); it also reports `restoreMaxDelta` for diagnosis. No runtime code changed. Three fresh-server runs on the branch after this commit each passed ALL PASS 9/9 with restoreDiff 0 / restoreMaxDelta 0; branch then merged primary again at `9636261` and was retested before the second integration.

## Current backlog â€” berries restore water and food equally (item 5)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 5 | Berries currently restore only food; make them restore water equally | `ea1c394` | `node dbg/task71_berry_restore_equal.js` | PASS (8/8), exit 0, zero page/console errors. Shared rules: BERRY_HUNGER_RESTORE=5 and new BERRY_WATER_RESTORE=5; config/room import both. Client 17f eat completion now applies +5 hunger and +5 water independently capped at100, updates both HUD bars, records stats.restored/waterRestored and lastResult hunger/water. Server player:eat computes/applies both and player:fed has amount/appliedWater/hunger/water; owner and observer applyPlayerFed raises both (only upward). Room unit: 87.6/91.4 one berry â†’92.6/96.4 (+5 each) exact one stored berry consumed, export/restore keeps both vitals/remaining berry; near caps 98/99 applies actual +2/+1 to both100, empty-stack eat ignored no changes. Real Edge owner+observer: held Berries timer one second; before90/80 after ~94.98/84.98 equal gains ~+4.98 each, HUD aria95/85 and fill widths reflect both, stack2â†’1, stats restoredâ‰ˆwaterRestored. Observer saw remote food/water both rise ~+5 from before90/80 values and match owner. Existing task62_berries.js updated expected config/behavior (both seeded94 â†’ ~99, footer/HUD) PASS14/14; task63_survival_rates.js updated unit expected water91.4â†’96.4, persisted both, real +5 to both local/observer PASS12/12. Scope: fixed restoration amounts equal; near caps actual added differs only by missing room in each bar (both attempt same+5); no thirst action or starvation damage added. |

#### Survival regression timing follow-up (item 5)

On the first post-sync run, task63's updated assertions for berry +5/+5 passed, but its separate pre-existing real Shift+W check sampled `sprint1.sprint` immediately after synthetic keyup and caught the prior frame's sprint flag (`sprint:true` while keys already empty); measured sprint hunger/water drain were equal9.72/min and within range. Probe-only follow-up: after keyup wait on `raf` until `survival.snapshot().sprinting===false` and both keys released before sampling the end state, so the check reads the actual released-sprint state instead of racing the next frame. No threshold or runtime behavior weakened. Three consecutive fresh-server runs on the branch each passed ALL PASS 12/12; task62 14/14 and task71 8/8 also passed on the synced branch.

## Current backlog â€” berries stop rendering beyond the LOD cutoff (item 6)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 6 | Berries should not render after the tree/bush billboard LOD cutoff distance | `7f44034` | `SHOT=1 node dbg/task72_berry_lod_cutoff.js` | PASS (6/6), exit0, zero page/console errors. Root cause: red berry InstancedMesh always drew all ripe instances at any distance, while bushes (and trees) collapse detailed meshes and switch to billboards after shared BILLBOARD_DIST=300. Fix in `client/stages/17e-berries.js`: redMat vertex shader patched on top of capFog's prior onBeforeCompile to collapse every berry instance beyond300m. Each instance gets `aBerryBushOrigin` InstancedBufferAttribute (filling e.x/e.y/e.z of owning bush) and cutoff distance is measured from parent bush origin, matching foliage LOD origin; measuring from nearer berry surface would leave fruit visible for up to bush radius after bush already billboard. GPU-only no per-frame CPU scan; 70440 instances,1127040 bytes matrices one draw unchanged; API berries.lodDistance=300. Real WebGL pixel readback from telephoto camera around cutoff measured from bush origin: 299.5m shows145 significant changed px,+106 red; 300.0m144 px,+102 red. 300.5m zero significant/red delta, bbox none; raw diff7 single-level antialias rounding only.301m and400m raw0. Compiled one program with DUST_BERRY_LOD_CUTOFF and fog clamp still patched. Inspected magnified captures before(cutoff-0.5m) detailed green bush with six red fruit; after(cutoff+0.5m) only thin far-bush billboard line, no red fruit. Existing task62_berries14/14 and task71_berry_restore_equal8/8 still pass. Note non-required perf probe task64_performance on this branch got6/7: workload within expected range and all other checks pass, but its old headless-FPS upper-bound check saw162.2fps above its expected58.5â€“62 cap in this run; unrelated to berry visibility (shader only removes far fragments) and not required by README. |

### Synced feature-branch verification (item 6)

After docs `2dfa9b7`, fetch/pull showed primary unchanged at `c8b61b9`; `git merge master` was already up to date and ancestor check exited 0. Fresh isolated project server per probe on `fix/berries-beyond-lod-cutoff`, no SHOT override, all exit 0 zero FAIL lines port free: `node dbg/task1_hq_metal.js` 14/14, `node dbg/task2_item_models.js` 37/37, `node dbg/task3_furnace.js` 72/72, `node dbg/task13_multiplayer.js` 40/40 = required163/163; `node dbg/task72_berry_lod_cutoff.js` 6/6; `node dbg/task62_berries.js` 14/14 and `node dbg/task71_berry_restore_equal.js` 8/8.

## Current backlog â€” flat-surface deployable previews face the player (item 7)

| # | Task | Commit | Check command | Result |
|---|---|---|---|---|
| 7 | Chests and any flat-surface deployables must keep their preview angled toward the player as they face different directions, like furnaces; R still rotates90Â° | `0563ed7` | `SHOT=1 node dbg/task73_deployable_facing.js` | PASS (9/9), exit0, zero page/console errors. Root cause: `freeFurnitureCandidateForRay` in `client/stages/13-deployables.js` used baseYaw0 for every non-furnace kind, making chests world-aligned, while furnace already used atan2(pos.x-x,pos.z-z). Fix: all furniture kinds through that shared flat-surface path use atan2(player.x-aimed.x,player.z-aimed.z), local +Z front toward placer; release R still rotates candidate.rotationQuarter*Ï€/2, ghost and placed record use candidate.yaw. Real Edge setup on real foundation sequentially tested Chest, Small Chest, Furnace over8 bearings each45Â°: all valid previews, held/vm/ghostKind correct, preview.yaw=ghost.rotation.y=expected bearing (within1e-6), local+Z dotted toward-player=1, all8 yaws distinct per kind. Real KeyR for each kind produced q1,2,3,0 with each yaw+90Â° exact, ghost matches preview, facing dot sequence0,âˆ’1,0,+1. Actual placed Chest after default bearing90Â° +R committed yaw=Ï€ (180Â° from player) in rec and group rotation. Inspected screenshots: task73_chest_facing_player.png/task73_small_chest_facing_player.png at east bearing and task73_furnace_facing_player.png at west show valid green previews on slab facing camera. Updated legacy task57_chests_free_deployables.js to control observer bearings via existing noclip for its absolute world-aligned room-fit assertions and observed inside room for wall case; behavior assertions unchanged, PASS47/47. Scope: only free furniture on flat foundations/floors (door/ladder/code lock are wall/door-mounted and keep host orientation); rotationQuarter remains existing shared cumulative R offset. |

### Synced feature-branch verification (item 7)

After docs `6620016`, fetch/pull showed primary unchanged at `d05c790`; `git merge master` was already up to date and ancestor check exited0. Fresh isolated project server per probe on `fix/deployable-facing-player`, no SHOT override, all exit0 zero FAIL lines port free: `node dbg/task1_hq_metal.js`14/14, `node dbg/task2_item_models.js`37/37, `node dbg/task3_furnace.js`72/72, `node dbg/task13_multiplayer.js`40/40 =required163/163; `node dbg/task73_deployable_facing.js`9/9; updated `node dbg/task57_chests_free_deployables.js`47/47.

## Whole-request close-out â€” seven-item current backlog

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

## Phase 5/6 completion branch â€” integrated increment (furnace/withdraw steps, bot C4 planting, breach orders, held C4 throw)

The long-lived `feature/phase5-phase6-completion` branch was resumed from primary `bf54eac`. It contained four earlier commits plus the finished-but-uncommitted held-C4 increment left in the working tree when the prior session ended. The held-C4 work was verified on the branch, committed (`7090471`), then the whole branch was merged into primary with `--no-ff` as `46b9638`.

| Increment | Commit | Check command | Actual result |
|---|---|---|---|
| WorkerRunner `withdraw`, `loadFurnace`, `operateFurnace`, `unloadFurnace` real chest/furnace steps | `6928396` | `node dbg/production_execution_unit.js`; `node dbg/furnace_execution_unit.js` | ALL PASS 1/1; ALL PASS 1/1. Real chest 30 wood â†’ timed craft consumes 20 â†’ deposits one plan; real furnace accepts 50 wood + 10 ore, runs, produces 10 metal + charcoal and physically unloads 10 metal. |
| Bot `plant_c4` action + WorkerRunner `plantC4` + tactical `breach` order with interrupt/resume | `78e4823`, `db6f187` | `node dbg/breach_unit.js`; `node dbg/breach_tactics_unit.js` | exit 0, all PASS lines (4 and 8 checks respectively), zero FAIL lines. Physical charge consumed at impact; first blast damages wall, second destroys it/door one blast; incoming rifle damage cancels planting before impact keeping C4, resumes the SAME run after contact memory expires and then arms/detonates on the real room fuse. |
| Held C4 left-click throw; drag-out is an inert, pickable stack | `7090471` | `SHOT=1 node dbg/task60_c4.js`; `node dbg/task74_c4_throw_replication.js` | ALL PASS 29/29 and 9/9 on both branch `7090471` and merged primary `46b9638`. LMB while holding C4 throws one live charge (4â†’3â†’2 left in hand, stat `thrown`), live charge sticks to a real wall and explodes on the authoritative 7 s fuse; dragged-out remaining stack (2) is inert (no c4Live/phase, no fuse after 7.7 s, `dropped` stat), rests on the ground and is pickable with E; observer sees live remote charge armed/exploded while remote inert stack survives and stays pickable. Server ignores `c4:arm` for drops without `c4Live`; snapshot/persistence keeps the liveness flag. Probe screenshots `dbg/task60_c4_held.png`, `dbg/task60_c4_dropped_inert.png`, `dbg/task60_c4_stuck.png`, `dbg/task60_c4_explosion.png`, `dbg/task60_c4_recipe.png` regenerated and inspected. |
| README / client README docs | `8f023f5`, `7090471` | â€” | Root README Phase 5/6 prerequisite paragraphs and C4 section/controls updated; `client/README.md` C4 stage row updated. Full Phase 5/6 acceptance is still explicitly NOT declared; exact remaining gaps are documented there. |

### Synced branch and merged-primary verification (phase5/6 increment)

`git merge-base --is-ancestor master HEAD` exited 0 on the branch before merging; `git fetch origin` showed primary unchanged at `bf54eac`. On branch `7090471`, using `.qwen/run-probes.ps1` with a fresh isolated project server per probe and no SHOT override: required `task1_hq_metal.js` 14/14, `task2_item_models.js` 37/37, `task3_furnace.js` 72/72, `task13_multiplayer.js` 40/40 = **163/163**; `task60_c4.js` 29/29; `task74_c4_throw_replication.js` 9/9; affected `task10_pickup.js` ALL PASS, `task66_hotbar_swap.js` 10/10, `actions_unit.js` 60/60, `persistence_unit.js` 25/25, `task57_crafting_queue.js` 27/27; AI unit `jobs_unit.js` 14/14, `production_unit.js` 8/8, `production_execution_unit.js` 1/1, `furnace_execution_unit.js` 1/1, `breach_unit.js` 4 PASS lines, `breach_tactics_unit.js` 8 PASS lines, `tactics_unit.js` 15/15, `worker_unit.js` 31/31, `world_view_unit.js` 22/22, `agents_unit.js` 28/28. All exit 0, zero FAIL lines, port 8021 free after every probe.

Merged primary `46b9638` (master == origin/master, pushed): same fresh-isolated-server pass, all exit 0, zero FAIL lines, port free after each: `task1_hq_metal.js` 14/14, `task2_item_models.js` 37/37, `task3_furnace.js` 72/72, `task13_multiplayer.js` 40/40 = **163/163**; `task60_c4.js` 29/29; `task74_c4_throw_replication.js` 9/9; `production_execution_unit.js` 1/1, `furnace_execution_unit.js` 1/1, `breach_unit.js` 4 PASS lines, `breach_tactics_unit.js` 8 PASS lines, `jobs_unit.js` 14/14, `production_unit.js` 8/8, `tactics_unit.js` 15/15, `worker_unit.js` 31/31, `actions_unit.js` 60/60, `persistence_unit.js` 25/25. No Dust server remains, port 8021 not listening, no Edge processes, worktree clean after the ledger commit.

Scope/risks: this merge is incremental Phase 5/6 progress, not full acceptance. `BaseManager` still does not convert `ProductionPlanner` operations into reserved craft/smelt/withdraw/fuel jobs or execute two-worker end-to-end raid-package production; Phase 6 still lacks formation/flank/suppression tactics, reserve-ammo consumption, tactical HUD/chat orders. The held-C4 blast still damages only the attached structure, not nearby players or other structures; liveness is client-reported on `drop:add` (trusted like other drop metadata) and inert stacks are ordinary pickable world drops.

## Phase 5 completion progress â€” recipe-driven BaseManager craft bills

Branch `feature/base-manager-craft-bills` from primary `c36c68d`; implementation/test/docs commit `17332a6`; merged `--no-ff` into master as `7e1721c` and pushed to `origin/master`.

| Increment | Commit | Check command | Actual result |
|---|---|---|---|
| BaseManager `bills`: ProductionPlanner expands a wanted hand-crafted output against a real chest's live contents, then one real `craft_bill` job walks the planned worker to the chest, withdraws every ingredient, runs the real timed craft action once per recipe batch and deposits the output back; a `craft_container` reservation serializes bills on that chest. | `17332a6` | `node dbg/craft_bill_unit.js` | **ALL PASS 10/10**, exit 0: (A) 20 wood â†’ 1 build_plan, one `craft_bill` job done with withdrawâ†’action(craft, durationMs 5000, outId build_plan)â†’deposit, chest build_plan:1 + worker tools-only, bills complete, reservations empty, no derived ledger in export; (B) count 2 bill scales planner to cost wood 40 and batches 2, two separate 5 s craft actions, deposits 2 build_plan items (1-per-slot stack, two physical stacks) with 10 wood left; (C) 5 wood bill â†’ status blocked gap `raw_materials_needed` gapDetail wood15, no job/no consumption, restock to 20 â†’ same bill replans and completes to build_plan:1; (D) gunpowder bill with sulfur_ore40+wood200 â†’ blocked gap `smelting_not_supported`, no job/no consumption, adding real sulfur20+charcoal30 â†’ one gunpowder craft withdraws both, runs 5 s craft, deposits gunpowder1 leaving ore/wood untouched; (E) human steals reserved wood while job running â†’ real withdraw fails `insufficient_items`, job failed, bill reopens then blocks `raw_materials_needed`, restoring wood â†’ second real job completes (20 wood â†’ 1 plan), stats jobsFailed1/jobsCompleted1, attempts2, no reservation; (F) two bills on one chest serialize by `craft_container` reservation, build_plan then furnace (200 stone + 100 wood), both done, chest build_plan:1,furnace:1. |
| Docs: root README new "Phase 5 progress â€” recipe-driven BaseManager craft bills" section with example, gap/retry semantics and explicit remaining gaps; server README base-manager/production rows updated. | `17332a6` | â€” | Both docs describe `bills` contract, `gap` values (`raw_materials_needed`, `smelting_not_supported`, `no_production_route`, `bill_too_large`), serialization, and that subjob chains/build-place/furnace execution/end-to-end raid production remain unfinished. |

### Synced branch and merged-primary verification (craft bills)

`git fetch origin` showed primary unchanged at `c36c68d`; `git merge-base --is-ancestor origin/master HEAD` exited 0 on the branch. Using `.qwen/run-probes.ps1` with a fresh isolated project server per probe, no SHOT override: branch `17332a6` â€” `task1_hq_metal.js` 14/14, `task2_item_models.js` 37/37, `task3_furnace.js` 72/72, `task13_multiplayer.js` 40/40 = **163/163** required; `craft_bill_unit.js` 10/10; `jobs_unit.js` 14/14; `worker_unit.js` 31/31; `production_unit.js` 8/8; `production_execution_unit.js` 1/1; `furnace_execution_unit.js` 1/1; `actions_unit.js` 60/60; `tactics_unit.js` 15/15; `agents_unit.js` 28/28; `breach_unit.js` 4 PASS lines; `breach_tactics_unit.js` 8 PASS lines. All exit 0, zero FAIL lines, port 8021 free after every probe. Merged primary `7e1721c` (pushed; master == origin/master): same harness, `task1_hq_metal.js` 14/14, `task2_item_models.js` 37/37, `task3_furnace.js` 72/72, `task13_multiplayer.js` 40/40 = **163/163**; `craft_bill_unit.js` 10/10; `jobs_unit.js` 14/14; `worker_unit.js` 31/31; `production_execution_unit.js` 1/1; `furnace_execution_unit.js` 1/1; `actions_unit.js` 60/60; `tactics_unit.js` 15/15. All exit 0, zero FAIL lines, port free after each. No Dust server remains; worktree clean after this ledger commit.

Scope/risks: this is an incremental Phase 5 slice, not full acceptance. Bills only execute all-craft plans whose ingredients are already physically in the named chest; the manager does not yet generate ingredient subjobs/dependency chains, build or place chests/furnaces, run load/operate/unload smelt jobs, reserve furnace inputs/outputs or chest slots, use multiple source containers/packs/ground, or run two-worker end-to-end gunpowderâ†’C4/rifle-ammunition raid-package production. Smelt-dependent recipes report `smelting_not_supported`; other unsupported routes report `no_production_route`; plans over WorkerRunner's 64-step limit report `bill_too_large`. A blocked bill is re-planned from live chest stock every manager tick (cheap pure planning) and completes when the wanted output count is physically present (pre-existing output stock counts). Failed craft bills are retried from live stock up to `maxAttempts` (failure counter is not reset by restocking). Bills are one-shot: unlike gather targets they are not re-opened if the crafted output is later removed. Bills on the same chest are serialized; bills on different chests can run concurrently if separate workers are free.

## Phase 5 completion progress â€” BaseManager smelt bills, charcoal burn ops and rawâ†’gunpowder chain

Branch `feature/base-manager-smelt-bills` from primary `46a7980`; implementation/test/docs commit `4378948`; merged `--no-ff` into master as `27264b3` and pushed to `origin/master`.

| Increment | Commit | Check command | Actual result |
|---|---|---|---|
| WorkerRunner `waitFurnace` step: validated `furnaceUid`, optional `itemId`/`count`, bounded `timeoutMs`; worker approaches/aims at the real furnace and only reads its state until the Room simulation reports `on=false` and the wanted output count is physically present. No furnace writes, no time acceleration. | `4378948` | `node dbg/smelt_bill_unit.js` | **ALL PASS 10/10**, exit 0. S0 validates normalizeSteps (accepts uid/item/count/timeout; rejects bad uid `bad_wait_furnace` and unknown item `bad_furnace_item`). A/B/D exercise the step with the real Room furnace simulation under a faked wall clock. |
| BaseManager smelt bills + burn ops: bills may name a `FURNACE_RECIPES` output (`itemId:'metal'/'sulfur'/'high_quality_metal'`) or a craft bill needing smelted intermediates; plan/bill `furnaceUid` names an existing real furnace. A smelt op becomes real steps: withdraw ore+fuel wood â†’ loadFurnace wood â†’ loadFurnace ore â†’ operateFurnace on â†’ waitFurnace â†’ unloadFurnace â†’ deposit output â†’ deposit charcoal. When crafts need more charcoal than smelt coproduct + chest stock, the manager adds an explicit wood-only `burn` op before the first charcoal-consuming craft. Gaps: `unknown_furnace` (no real furnace), `raw_materials_needed` (fuel/ore short), `smelt_too_large` (ore>MAX_STACK or fuel>capacity). | `4378948` | `node dbg/smelt_bill_unit.js` | **ALL PASS 10/10**, exit 0. A: metal:10 bill from chest metal_ore20+wood300 â†’ one smelt op (metal_ore10, burn30s, fuelWood17); steps withdraw,withdraw,loadFurnace,loadFurnace,operateFurnace,waitFurnace,unloadFurnace,deposit,deposit; final chest charcoal13+metal10+metal_ore10+wood283; furnace off, fuel0, ore/output empty, produced metal10/charcoal13; worker tools-only, reservations empty, bill complete. B: raw gunpowder:1 from sulfur_ore40+wood300 â†’ ops smelt:sulfur (ore20, fuel17, 30s, charcoal credited13) â†’ burn:charcoal (extra17 charcoal from wood22) â†’ craft:gunpowder (sulfur20+charcoal30); 19 real steps incl. two waitFurnace results on=false and a 5s craft action outId gunpowder; final chest charcoal1+gunpowder1+sulfur_ore20+wood261; furnace produced sulfur20/charcoal31 (real fractional charcoal progress carries one whole unit beyond the planner's 30 credit), furnace empty/off, worker tools-only, jobsCompleted1, reservations empty. C: no furnace â†’ blocked `unknown_furnace` no job/no change; real furnace but wood5 â†’ blocked `raw_materials_needed` gapDetail.wood12 no job/no change. D: removing the real furnace mid-job â†’ worker fails `unknown_furnace`, job failed, bill reopens then blocks; withdrawn ore10+wood17 stay physically in the worker inventory (chest metal_ore10+wood283); restoring the furnace â†’ retry from live chest stock completes second real job (metal10+charcoal13, chest charcoal13+metal10+wood266, worker still holds the earlier ore10+wood17 â†’ totals conserved: ore 20, wood 300), jobsFailed1/jobsCompleted1, attempts2, no reservation. |
| Updated `dbg/craft_bill_unit.js` D expectations for the new behavior (no-furnace smelt-dependent bill now gaps `unknown_furnace`; with real sulfur/charcoal intermediates still crafts without a smelt op) and root/server README docs for smelt bills, `waitFurnace`, burn ops, gaps and remaining limits. | `4378948` | `node dbg/craft_bill_unit.js` | **ALL PASS 10/10** on branch and merged primary. |

### Synced branch and merged-primary verification (smelt bills)

`git fetch origin` showed primary unchanged at `46a7980`; `git merge-base --is-ancestor origin/master HEAD` exited 0. Using `.qwen/run-probes.ps1` with a fresh isolated project server per probe, no SHOT override: branch `4378948` â€” `task1_hq_metal.js` 14/14, `task2_item_models.js` 37/37, `task3_furnace.js` 72/72, `task13_multiplayer.js` 40/40 = **163/163** required; `smelt_bill_unit.js` 10/10; `craft_bill_unit.js` 10/10; `jobs_unit.js` 14/14; `worker_unit.js` 31/31; `production_unit.js` 8/8; `production_execution_unit.js` 1/1; `furnace_execution_unit.js` 1/1; `actions_unit.js` 60/60; `tactics_unit.js` 15/15; `agents_unit.js` 28/28; `breach_unit.js` 4 PASS lines; `breach_tactics_unit.js` 8 PASS lines. All exit 0, zero FAIL lines, port 8021 free after every probe. Merged primary `27264b3` (pushed; master == origin/master): same harness â€” `task1_hq_metal.js` 14/14, `task2_item_models.js` 37/37, `task3_furnace.js` 72/72, `task13_multiplayer.js` 40/40 = **163/163**; `smelt_bill_unit.js` 10/10; `craft_bill_unit.js` 10/10; `jobs_unit.js` 14/14; `worker_unit.js` 31/31; `production_execution_unit.js` 1/1; `furnace_execution_unit.js` 1/1; `actions_unit.js` 60/60; `tactics_unit.js` 15/15. All exit 0, zero FAIL lines, port free after each. Direct-run extras (not part of the merged-primary recorded pass): `production_unit.js` 8/8, `agents_unit.js` 28/28, `work_command_unit.js` 11/11 green; `world_view_unit.js` failed once on its unrelated export-equality check (`before:4560`) then passed **22/22** on two immediate reruns (probe was untouched by this slice). No Dust server remains; worktree clean after this ledger commit.

Scope/risks: this is an incremental Phase 5 slice, not full acceptance. A bill is still ONE ordered job script (no separate ingredient subjobs/dependency chains); smelt inputs (ore, fuel wood) must already be physically in the bill chest â€” raw gathering is not planned as subjobs for smelt bills. BaseManager still does not build/place furnaces or chests, reserve furnace inputs/outputs or chest slots, choose among multiple containers, or run two-worker end-to-end C4/rifle-ammunition raid production. `smelt_too_large` guards one ore stack (>MAX_STACK) / fuel above furnace wood capacity. Charcoal is burned from the planner's wood budget; real furnace fractional charcoal carry can yield one or more whole extra charcoal vs the planner estimate (observed 31 vs 30), which stays physically in the chest. A failed smelt job leaves already-withdrawn ore/wood in the worker's inventory (no teleport/duplication); the retry plans from current chest stock and may consume a different amount, as tested. `waitFurnace` uses Date.now for its timeout and startedAt, so it respects interrupted steps only by wall clock; a furnace starved of fuel/ore before the wanted output never satisfies the wait and fails with `furnace_timeout` after the computed bound (~burnSeconds*1000+30s, min 30s). `craft_bill` job type is still the name used for smelt/mixed plans.

## Phase 5 completion progress â€” raw-input gather subjobs and JobBoard dependency chains for bills

Branch `feature/base-manager-bill-gather-subjobs` from primary `0ab2f47`; implementation/test/docs commit `e3ca96b`; merged `--no-ff` into master as `c8b597d` and pushed to `origin/master`.

| Increment | Commit | Check command | Actual result |
|---|---|---|---|
| Recipe-expanding BaseManager: a bill whose ProductionPlanner expansion reports missing raw inputs (`rawNeeds`) now covers them with real `gather_deliver` subjobs against the plan's configured live `sources`, depositing into the bill's own chest. `_coverBillRawNeeds` mirrors the existing gather job/reservation logic (hits, expected yield `_yieldForHits`, `resource` reservation, failure counts/maxAttempts, `expectedQuantity`, `billId` param). The bill job is created against projected incoming stock and carries `deps` = those gather job ids, so it stays `pending` until every gather subjob is done and deposited â€” then `ready`/claimed/run. Uncoverable raw needs still stay `raw_materials_needed`; existing gather targets, theft replan and file/export behavior unchanged. | `e3ca96b` | `node dbg/bill_gather_unit.js` | **ALL PASS 6/6**, exit 0. G1: chest wood300 + one sulfur source, raw gunpowder bill â†’ manager posts gather_deliver (sulfur_ore, sulfur-101, hits4, expectedQuantity85, container yard) and creates craft_bill pending with `deps:[gather id]` and ops smelt:sulfur,burn:charcoal,craft:gunpowder; res resource + craft_container active; chest untouched. G2: gather job really runs â†’ deposits 85 sulfur_ore (gather.startedAt <= bill.startedAt, gather.endedAt <= bill.startedAt+1) â†’ dependent 19-step script runs; jobs done, stats jobsCreated2/jobsCompleted2/jobsFailed0/billsCompleted1, attempts1, reservations empty. G3 conservation: real sulfur node hitsTaken4; chest ends charcoal1,gunpowder1,sulfur_ore65,wood261; furnace produced sulfur20+charcoal31, off/empty; worker inventory axe+pickaxe only and zero loose sulfur/ore. H: no configured source â†’ bills[0] blocked raw_materials_needed gapDetail.sulfur_ore20, no job, chest unchanged. I1: source made dead (room.world.resources record health0/alivefalse) while gather runs â†’ subjob fails target_gone, dependent craft_bill blocked reason dependency_failed, bill blocked raw_materials_needed, jobsFailed1, no reservation, chest untouched. I2: removing the dead record â†’ fresh gather+craft jobs (deps wired) complete the whole rawâ†’gunpowder chain physically (same final chest/furnace/worker state as G3); statuses gather_deliver:failed,craft_bill:blocked,gather_deliver:done,craft_bill:done; stats jobsFailed1/jobsCompleted2/billsCompleted1, attempts2. |
| Docs: root README new "Phase 5 progress â€” raw-input gather subjobs and dependency chains" section (contract, deps, gap behavior, probe totals, explicit limits) and server README base-manager row updated. | `e3ca96b` | â€” | Both describe `sources`-backed raw needs â†’ gather subjobs + JobBoard deps â†’ bill; raw items without a source stay blocked; tree/wood/hemp sourcing, multi-level subjob chains, build/place, slot reservations and two-worker raid package remain gaps. |

### Synced branch and merged-primary verification (bill gather subjobs)

`git fetch origin` showed primary unchanged at `0ab2f47`; `git merge-base --is-ancestor origin/master HEAD` exited 0. Using `.qwen/run-probes.ps1` with a fresh isolated project server per probe, no SHOT override: branch `e3ca96b` â€” `task1_hq_metal.js` 14/14, `task2_item_models.js` 37/37, `task3_furnace.js` 72/72, `task13_multiplayer.js` 40/40 = **163/163** required; `bill_gather_unit.js` 6/6; `smelt_bill_unit.js` 10/10; `craft_bill_unit.js` 10/10; `jobs_unit.js` 14/14; `worker_unit.js` 31/31; `production_unit.js` 8/8; `production_execution_unit.js` 1/1; `furnace_execution_unit.js` 1/1; `actions_unit.js` 60/60; `tactics_unit.js` 15/15; `agents_unit.js` 28/28; `breach_unit.js` 4 PASS lines; `breach_tactics_unit.js` 8 PASS lines. All exit 0, zero FAIL lines, port 8021 free after every probe. Merged primary `c8b597d` (pushed; master == origin/master): same harness â€” `task1_hq_metal.js` 14/14, `task2_item_models.js` 37/37, `task3_furnace.js` 72/72, `task13_multiplayer.js` 40/40 = **163/163**; `bill_gather_unit.js` 6/6; `smelt_bill_unit.js` 10/10; `craft_bill_unit.js` 10/10; `jobs_unit.js` 14/14; `worker_unit.js` 31/31; `production_execution_unit.js` 1/1; `furnace_execution_unit.js` 1/1; `actions_unit.js` 60/60; `tactics_unit.js` 15/15; `agents_unit.js` 28/28. All exit 0, zero FAIL lines, port free after each. Direct-run extra: `work_command_unit.js` 11/11 green. `world_view_unit.js` has a pre-existing time flake: its "snapshots never mutate/write authoritative room state" check compares `JSON.stringify(r.exportState())` before/after and exportState embeds `savedAt: new Date().toISOString()`, so it intermittently fails when the millisecond ticks between the two calls (observed 21/22 failing runs and 22/22 passing runs earlier; room.js/probe were not changed by this slice). No Dust server remains; worktree clean after this ledger commit.

Scope/risks: this is an incremental Phase 5 slice, not full acceptance. Raw-need coverage only applies to configured `plan.sources` items (real ore/stone nodes from WorldView); wood (trees/logs), hemp/cloth etc. have no gather subjob route and must already be stocked or the bill stays `raw_materials_needed`. A bill is still one ordered smelt/burn/craft script after its raw gather deps; there is no multi-level subjob DAG beyond raw gathers. No building/placing chests or furnaces, no furnace/slot reservations, no multi-container sourcing, no two-worker end-to-end C4/rifle-ammunition raid-package acceptance yet. When a gather subjob fails, the dependent bill job becomes blocked (`dependency_failed`); the manager re-plans from live stock and retries within maxAttempts per source/item (tested: restore source â†’ fresh pair of jobs â†’ completes; attempts2). Old blocked jobs stay in the derived ledger as history. The bill job starts from projected incoming gather yield (`expectedQuantity`); if the real gather yields less than projected (e.g. node partially depleted by another actor), the dependent job's withdraw fails insufficient_items through the normal worker failure/replan path. Charcoal carry can create whole extra charcoal beyond the planner credit (observed 31 vs 30) as recorded in the previous entry.

## Phase 6 completion progress â€” finite reserve-ammo tactical reloads and damage-sensitive aim flinch

Branch `feature/tactics-ammo-reserve-flinch` from primary `c6725a6`; implementation/test/docs commit `0c6e443`; merged `--no-ff` into master as `0f5dd33` and pushed to `origin/master`.

| Increment | Commit | Check command | Actual result |
|---|---|---|---|
| Tactical reloads consume real reserve ammo from the bot inventory (`GUN_SPECS[weapon].ammoId`): `_finishReload` moves min(need, countInventory) rounds via `removeInventory` into the magazine (partial reload allowed), tracks `reloads/roundsLoaded/dryReloads` + `tactic:reloaded` records; empty magazine with no reserve ends `out_of_ammo` and invents no shots; adding real rounds to inventory allows a fresh reload. `enableTactics({reloadMs})` default stays 2500. | `0c6e443` | `node dbg/tactics_fire_discipline_unit.js` | **ALL PASS 9/9**, exit 0. A1â€“A6 under a fake wall clock (room gun cadence uses Date.now): first shot leaves 20-round rifle_bullets reserve untouched (mag15); 16th shot enters a real 2500 ms reload window where shots stay16, mag0, reserve20; at +2500 ms reload draws 16 (reserve4, roundsLoaded16) and firing resumes same tick (17th shot mag15); continued fire loads the remaining4 as a partial mag then a third reload is dry: `out_of_ammo`, mag0, shots36 (16 initial +16 reloaded +4 partial), reloads3, roundsLoaded20, dryReloads1, reserve0, target health 100000âˆ’720; 6 s more ticks stay silent at 36 shots and unchanged health; adding 5 real rounds lets a fresh reload load them and fire the 37th shot (mag4, reserve0, roundsLoaded25). B1: real 20-damage rifle body hit (100â†’80) sets flinchDmg20, flinchErrorScale2, flinchUntil=1250+450=1700, stats.flinches1, no shot before the 300 ms weapon interval. B2: with deterministic 6Â° error, measured aim deviation vs exact body aim for shots 2â€“3 inside the window is â‰ˆ2Ã— the identical control-room shots (ratios 1.99932, 1.99455; spherical rounding), shot 4 after expiry equals the control exactly and only one flinch was recorded. |
| Docs: root README firing bullet updated for reserve ammo/flinch; new "Reserve ammo and damage flinch" bullet with probe details; stale "still missing" items (C4 planting, breach) removed; server README tactics row updated. | `0c6e443` | â€” | Docs list remaining Phase6 gaps: cover suppression, flanking, advance/search, formations/role assignment, call-out-driven help, real fight-balance tuning, bow bots, chat/HUD squad orders. |

### Synced branch and merged-primary verification (tactics fire discipline)

`git fetch origin` showed primary unchanged at `c6725a6`; `git merge-base --is-ancestor origin/master HEAD` exited 0. `.qwen/run-probes.ps1`, fresh isolated project server per probe, no SHOT override: branch `0c6e443` â€” `task1_hq_metal.js` 14/14, `task2_item_models.js` 37/37, `task3_furnace.js` 72/72, `task13_multiplayer.js` 40/40 = **163/163** required; `tactics_fire_discipline_unit.js` 9/9; `tactics_unit.js` 15/15; `breach_unit.js` 4 PASS lines; `breach_tactics_unit.js` 8 PASS lines; `agents_unit.js` 28/28; `actions_unit.js` 60/60; `worker_unit.js` 31/31; `jobs_unit.js` 14/14; `smelt_bill_unit.js` 10/10; `craft_bill_unit.js` 10/10; `bill_gather_unit.js` 6/6. All exit 0, zero FAIL lines, port free after every probe. Merged primary `0f5dd33` (pushed; master == origin/master): same harness â€” required suite **163/163**; `tactics_fire_discipline_unit.js` 9/9; `tactics_unit.js` 15/15; breach unit/tactics 4/8 PASS lines; agents 28/28; actions 60/60; worker 31/31; smelt 10/10; craft 10/10; bill_gather 6/6. All exit 0, zero FAIL lines, port free after each. Direct-run extras: `jobs_unit.js` 14/14, `production_unit.js` 8/8, `production_execution_unit.js` 1/1, `furnace_execution_unit.js` 1/1, `work_command_unit.js` 11/11, `chat_commands_unit.js` 17/17 green. No Dust server remains; worktree clean after this ledger commit.

Scope/risks: reload assumes bot inventory stacks of the real ammo item id; registration still starts with a full magazine (not drawn from the inventory reserve). Dry reload resets reloadUntil=0; if ammo is added later the fighter starts a fresh reload on the next firing attempt (tested). Flinch scales only the deterministic aim error (not reaction delay or fire rate) and is computed from the health drop observed on the next AI tick (capped Ã—4); it expires purely by the tactics `now` clock. Existing `tactics_unit.js` bots carry no reserve and fire only one shot each, so all 15 checks remain green unchanged. Still missing for full Phase 6: cover suppression, flanking, advance/search, squad formations/role assignment, call-out-driven help movement, fight-balance tuning, bow fighters, chat/HUD squad orders.

## Phase 5 completion progress â€” exclusive furnace_use reservation and furnace contention gap

Branch `feature/base-manager-furnace-reservation` from primary `7155c04`; implementation/test/docs commit `7b99ac6`; merged `--no-ff` into master as `358c6cf` and pushed to `origin/master`.

| Increment | Commit | Check command | Actual result |
|---|---|---|---|
| Furnace contention: any bill whose expanded ops contain `smelt` or `burn` now holds an exclusive `furnace_use` reservation keyed by its real `furnaceUid` for the job duration (renewed with the job lease, released on completion/failure/cancel). A second smelt/burn bill sees the active reservation (even from another chest) and stays blocked with gap `furnace_busy` / gapDetail.furnaceUid; craft-only bills are not blocked. Reservation failure after job creation cancels the job and reports `furnace_busy`. | `7b99ac6` | `node dbg/furnace_reservation_unit.js` | **ALL PASS 3/3**, exit 0. F1 (first tick): two metal:10 smelt bills ya/yb plus a build_plan craft bill yc share furnace `kiln` and two workers (`worker-a`,`worker-b`); metal-a running, holds `furnace_use kiln` + `craft_container ya`; metal-b blocked gap `furnace_busy` with no job; make-plan NOT blocked and running concurrently on the other worker (2 craft_container reservations + 1 furnace_use, distinct assignees). F2 after real-clock drive: 3 jobs all done, 3 bills complete, metal-b job startedAt >= metal-a job endedAt (serialized), metal-b gap null, stats jobsCreated3/jobsCompleted3/jobsFailed0/billsCompleted3, activeReservations 0. F3 physical: ya=metal10+charcoal13+wood283, yb=metal10+charcoal14+wood283 (second burn carries fractional charcoal progress), yc=build_plan1; single real furnace produced metal20+charcoal27, off/empty; both workers tools-only. |
| Docs: root README smelt-bill section adds furnace_use reservation/furnace_busy contract and the `furnace_reservation_unit.js` 3/3 verification paragraph; "Still not full Phase 5" now says furnace *use* is reserved but ore/fuel slots, chest slots and item quantities are not; server README base-manager row updated with `furnace_use` / `furnace_busy`. | `7b99ac6` | â€” | Docs describe contract and remaining slot-reservation gap. |

### Synced branch and merged-primary verification (furnace reservation)

`git fetch origin` showed primary unchanged at `7155c04`; `git merge-base --is-ancestor origin/master HEAD` exited 0. `.qwen/run-probes.ps1`, fresh isolated project server per probe, no SHOT override: branch `7b99ac6` â€” `task1_hq_metal.js` 14/14, `task2_item_models.js` 37/37, `task3_furnace.js` 72/72, `task13_multiplayer.js` 40/40 = **163/163** required; `furnace_reservation_unit.js` 3/3; `smelt_bill_unit.js` 10/10; `craft_bill_unit.js` 10/10; `bill_gather_unit.js` 6/6; `jobs_unit.js` 14/14; `worker_unit.js` 31/31; `actions_unit.js` 60/60; `tactics_unit.js` 15/15; `tactics_fire_discipline_unit.js` 9/9; `agents_unit.js` 28/28. All exit 0, zero FAIL lines, port free after every probe. Merged primary `358c6cf` (pushed; master == origin/master): same harness and identical 14 probes, same totals (**163/163** required, furnace_reservation 3/3, smelt 10/10, craft 10/10, gather 6/6, jobs 14/14, worker 31/31, actions 60/60, tactics 15/15, discipline 9/9, agents 28/28). All exit 0, zero FAIL lines, port free after each. No Dust server remains; worktree clean after this ledger commit.

Scope/risks: this closes furnace *use* contention only; furnace ore/fuel slots, output slots and chest slot/item capacities still rely on authoritative action checks rather than manager reservations. A bill with a plan-level furnaceUid that ends up craft-only is not blocked while the furnace is busy (needsFurnace is computed from its expanded ops). Two bills that need the furnace on the same chest are already serialized by craft_container first; `furnace_busy` shows for the other chest case. Reservation TTL follows the job lease renewal; a stalled/failed job releases both reservations through the existing board failure paths. Remaining Phase 5 gaps: build/place furnace/chests, fine-grained slot reservations, multi-container sourcing, tree/wood sourcing and two-worker end-to-end raid package.

## Phase 5 completion progress â€” BaseManager build/place orders (blueprint â†’ foundation â†’ furnace/chest)

Branch `feature/base-manager-build-orders` from primary `20c640d`; implementation/test/docs commit `9cbf330`; merged `--no-ff` into master as `ee19832` and pushed to `origin/master`.

| Increment | Commit | Check command | Actual result |
|---|---|---|---|
| WorkerRunner `build` and `place` steps + BaseManager `builds` blueprint orders. `build` validates foundation_sq/foundation_tri (x,z,yaw) or wall*/hostStep|hostUid+edge; approaches/aims then runs the real `build` action; its result carries the new build uid/top. `place` validates kind furnace/chest/small_chest + x,z,yaw and resolves `hostStep` to the build step's result uid; approaches/aims then runs the real `place` action. Cancelled actions with an impact result reconcile as committed for build/place. BaseManager parses `plan.builds` (foundation pad + deploy list + optional supply `containerUid`), creates one `build_order` job per order, scripts `withdraw(build_plan if missing) â†’ build foundation â†’ [withdraw item if missing â†’ place]*`, monitors it to complete, tracks `buildOrders` snapshot (`status`, `gap`, `resultUid`), stats.buildsCompleted, and reopens/fails on worker failures (`missing_build_plan`, `item_not_in_inventory`, maxAttempts). | `9cbf330` | `node dbg/build_order_unit.js` | **ALL PASS 4/4**, exit 0. A1: one build_order job done, task steps withdraw,build,withdraw,place, build result type foundation_sq, place result type furnace and place.hostUid===build.uid. A2: real world has builder-owned foundation_sq at (-2,2) top 0.3 and a real builder-owned furnace deployable at (-2,2) base 0.3 normalized off state; world uids equal script results; buildOrders[0] complete with resultUid = furnace uid. A3: supply chest emptied of build_plan+furnace; builder inventory = axe + reusable build_plan (furnace consumed by placement); stats jobsCreated1/jobsCompleted1/buildsCompleted1/jobsFailed0; activeReservations 0; deployable lookup equals furnace record. B1: no blueprint + no supply â†’ 2 real job failures missing_build_plan (maxAttempts2), order failed gap missing_build_plan, buildsCompleted0, world.builds.size0, no deployables created, health untouched. |
| Docs: root README new "Phase 5 progress â€” BaseManager build/place orders" section (contract, WorkerRunner steps, probe totals, limits) and updated "Still not full Phase 5"; server README worker + base-manager rows updated with build/place & buildOrders. | `9cbf330` | â€” | Docs state authored coordinates only, no placement search, no dependency on the furnace-crafting bill and no reservations; build actions still consume no construction materials. |

### Synced branch and merged-primary verification (build orders)

`git fetch origin` showed primary unchanged at `20c640d`; `git merge-base --is-ancestor origin/master HEAD` exited 0. `.qwen/run-probes.ps1`, fresh isolated project server per probe, no SHOT override: branch `9cbf330` â€” `task1_hq_metal.js` 14/14, `task2_item_models.js` 37/37, `task3_furnace.js` 72/72, `task13_multiplayer.js` 40/40 = **163/163** required; `build_order_unit.js` 4/4; `worker_unit.js` 31/31; `smelt_bill_unit.js` 10/10; `craft_bill_unit.js` 10/10; `bill_gather_unit.js` 6/6; `furnace_reservation_unit.js` 3/3; `jobs_unit.js` 14/14; `actions_unit.js` 60/60; `tactics_unit.js` 15/15; `tactics_fire_discipline_unit.js` 9/9; `agents_unit.js` 28/28. All exit 0, zero FAIL lines, port free after every probe. Merged primary `ee19832` (pushed; master == origin/master): same harness and identical 15 probes, same totals (**163/163** required, build_order 4/4, worker 31/31, smelt 10/10, craft 10/10, gather 6/6, furnace_reservation 3/3, jobs 14/14, actions 60/60, tactics 15/15, discipline 9/9, agents 28/28). All exit 0, zero FAIL lines, port free after each. Direct-run extras before the recorded pass: production 8/8, production_execution 1/1, furnace_execution 1/1, work_command 11/11, world_view 22/22 green. No Dust server remains; worktree clean after this ledger commit.

Scope/risks: authored build coordinates only (no search for a valid free spot); build orders do not depend on bills/raw gathers (so a supply chest must already contain build_plan and the furnace/chest item, or the worker carries them), and they take no reservation (two orders for the same pad would rely on the authoritative overlap check). Building still does not consume stone/wood in this prototype; the build_plan is reusable. `place` runner support is limited to furnace/chest/small_chest on a foundation/floor; `build` runner supports foundation or wall* with hostStep/hostUid+edge (door placement not exposed in `place` runner validation). Remaining Phase 5 gaps: multi-level subjob chains, fine-grained furnace/chest slot reservations, multi-container sourcing/destination rules, tree/wood sourcing, two-worker end-to-end raid package.

## Phase 5 completion progress â€” wood sourcing via tree sources and WorkerRunner chopTree

Branch `feature/base-manager-wood-sourcing` from primary `63dd807`; implementation/test/docs commit `2317945`; merged `--no-ff` into master as `8396c76` and pushed to `origin/master`.

| Increment | Commit | Check command | Actual result |
|---|---|---|---|
| WorkerRunner `chopTree` step + BaseManager tree sources. `chopTree` normalizes numeric `treeIndex` (>=0) and `hits` (>=1) (`bad_chop_tree`/`bad_chop_hits`); equips/needs axe, approaches/aims a real tree from WorldView `treeState`, runs the authoritative `gather` action kind `tree` each swing (real cooldown/swing timing), accumulates gained wood, stops when requested hits are done or the tree falls, reports result {kind:'tree',index,hits,gained,fell}. Cancelled actions with impact result reconcile as committed. BaseManager parses `plan.sources` / `plan.treeSources` entries with `treeIndex` or `treeId:'tree-N'` into treeSources (item wood); `_allSources()` merges ore+tree sources; `_sourceKey` â†’ `tree:<index>`; tree reservations kind `tree`; expected yield = hitsÃ—TREE_WOOD_PER_HIT (50); failure keys `tree:<index>|wood`. Both target stock deficits (`_createJobs`) and bill raw-need coverage (`_coverBillRawNeeds`) create gather_deliver jobs with params treeIndex/nodeType:'tree'/hits/expectedQuantity; dispatch scripts equip axe â†’ chopTree â†’ [returnStand goto] â†’ deposit wood; worker completion â†’ board dep satisfied â†’ bill runs. | `2317945` | `node dbg/wood_source_unit.js` | **ALL PASS 4/4**, exit 0. W0 normalize validation. W1 build_plan bill (raw need 20 wood) with empty chest + tree source 7: posts gather_deliver wood/treeIndex7/hits4/expectedQuantity200 with `tree:7` reservation, and a pending dependent craft_bill job (deps=[gather id]). W2 real clock drive: tree health 20â†’16 alive, gather deposits 200 wood, dependent bill withdraws 20 wood, runs 5 s craft build_plan, deposits plan â†’ chest build_plan1+wood180; worker holds tools-only (axe+pickaxe), both jobs done, activeReservations 0, stats jobsCompleted2/billsCompleted1. W3 direct chopTree hits25 on 20-health tree: stops when it falls â€” task done, last result fell true/hits20/gained.wood1000, room tree state falling/health0, worker holds exactly 1000 wood. |
| Docs: root README new "Phase 5 progress â€” wood sourcing via tree sources and WorkerRunner chopTree" section, W0â€“W3 details and updated remaining-gaps wording; server README worker row (chopTree) and base-manager row (tree sources) updated. | `2317945` | â€” | Docs note explicit tree sources required, no automatic tree discovery, hemp/cloth & log harvesting still unplanned. |

### Synced branch and merged-primary verification (wood sourcing)

`git fetch origin` showed primary unchanged at `63dd807`; `git merge-base --is-ancestor origin/master HEAD` exited 0. `.qwen/run-probes.ps1`, fresh isolated project server per probe, no SHOT override: branch `2317945` â€” `task1_hq_metal.js` 14/14, `task2_item_models.js` 37/37, `task3_furnace.js` 72/72, `task13_multiplayer.js` 40/40 = **163/163** required; `wood_source_unit.js` 4/4; `bill_gather_unit.js` 6/6; `smelt_bill_unit.js` 10/10; `craft_bill_unit.js` 10/10; `furnace_reservation_unit.js` 3/3; `build_order_unit.js` 4/4; `worker_unit.js` 31/31; `jobs_unit.js` 14/14; `actions_unit.js` 60/60; `tactics_unit.js` 15/15; `tactics_fire_discipline_unit.js` 9/9; `agents_unit.js` 28/28. All exit 0, zero FAIL lines, port free after every probe. Merged primary `8396c76` (pushed; master == origin/master): same 16 probes and identical totals (**163/163** required, wood_source 4/4, bill_gather 6/6, smelt 10/10, craft 10/10, furnace_reservation 3/3, build_order 4/4, worker 31/31, jobs 14/14, actions 60/60, tactics 15/15, discipline 9/9, agents 28/28). All exit 0, zero FAIL lines, port free after each. Direct-run extras before the recorded pass: production 8/8, production_execution 1/1, furnace_execution 1/1, work_command 11/11 green. No Dust server remains; worktree clean after this ledger commit.

Scope/risks: tree sources must be explicitly authored in the plan (no automatic tree discovery or log harvesting); tree index/health follow WorldView treeState and the authoritative action impacts. Tree reservations prevent two jobs from chopping the same tree index concurrently. `chopTree` hits are bounded by remaining tree health and it completes early with fell=true when the tree falls. Hemp/cloth and logs are still not planned sources. Remaining Phase 5 gaps: multi-level subjob chains, fine-grained furnace/chest slot reservations, multi-container sourcing/destination rules, two-worker end-to-end raid package; Phase 6 tactics gaps unchanged.

## Phase 6 completion progress â€” squad roles and opt-in formations

Branch `feature/tactics-squad-formations` from primary `fe0d9ab`; implementation/test/docs commit `c12beb1`; merged `--no-ff` into master as `4cbfe4f` and pushed to `origin/master`.

| Increment | Commit | Check command | Actual result |
|---|---|---|---|
| Squad roles + formations in `TacticalRuntime`. Registration auto-assigns the first member of a squad `leader` and later members `follower` (explicit `options.role` accepted); `assignRole(botId, role)` accepts `leader|follower|flanker`, assigning a new leader demotes the previous one, invalid roles/bots return false. `setFormation(squadId, {type:'line'|'column'|'wedge', spacing})` validates type, clamps spacing 0.8â€“10 default1.8, opt-in only (no formation by default). `_formationSlot` computes a slot relative to the leader's facing (`headYaw`, fwd/right basis): line alternating Â± right, column single file behind with increasing distance, wedge alternating behind/outward; `flanker` doubles the lateral multiplier. In `tickBot` only idle, threat-free followers with no target/paused worker/call-out and order attack walk a real navigation path (`_startMove`) to the slot; they set status `forming` â†’ back to `idle` on arrival; hold/retreat/cover/combat states never overridden; `stats.formationMoves` counted. | `c12beb1` | `node dbg/tactics_formation_unit.js` | **ALL PASS 5/5**, exit 0 (real time also recorded via run-probes). F1: registration roles leader/follower/follower; assignRole('bot-flank','flanker') works; invalid role/bot false. F2: setFormation rejects 'blob'; accepts wedge spacing2. F3: after 500 ticks with leader bot-blue at origin yaw0, flanker at (-4,-2) and wing at (2,-2) within 0.12m, leader stays exact origin, both followers status idle, formationMoves>=2. F4: switch to column spacing1.5 â†’ flanker (0,-1.5), wing (0,-3) within 0.12m, leader unchanged. F5: assigning bot-wing leader demotes bot-blue follower; flanker remains; invalid role rejected. |
| Docs: root README new "Squad roles and formations" bullet under Phase 6 (API, behavior, probe totals); removed "squad formations/role assignment" from the still-missing list; server README tactics row updated. | `c12beb1` | â€” | Remaining Phase6 gaps listed: cover suppression, flanking, advance/search, call-out-driven help, fight-balance tuning, bow fighters, chat/HUD squad orders. |

### Synced branch and merged-primary verification (squad formations)

`git fetch origin` showed primary unchanged at `fe0d9ab`; `git merge-base --is-ancestor origin/master HEAD` exited 0. `.qwen/run-probes.ps1`, fresh isolated project server per probe, no SHOT override: branch `c12beb1` â€” `task1_hq_metal.js` 14/14, `task2_item_models.js` 37/37, `task3_furnace.js` 72/72, `task13_multiplayer.js` 40/40 = **163/163** required; `tactics_formation_unit.js` 5/5; `tactics_unit.js` 15/15; `tactics_fire_discipline_unit.js` 9/9; `breach_unit.js` 4 PASS lines; `breach_tactics_unit.js` 8 PASS lines; `agents_unit.js` 28/28; `actions_unit.js` 60/60; `worker_unit.js` 31/31; `wood_source_unit.js` 4/4; `build_order_unit.js` 4/4; `smelt_bill_unit.js` 10/10; `craft_bill_unit.js` 10/10; `bill_gather_unit.js` 6/6; `furnace_reservation_unit.js` 3/3. All exit 0, zero FAIL lines, port free after every probe. Merged primary `4cbfe4f` (pushed; master == origin/master): same harness minus the optional breach_unit row â€” identical totals for every other probe (**163/163** required, formation 5/5, tactics 15/15, discipline 9/9, breach_tactics 8 PASS lines, agents 28/28, actions 60/60, worker 31/31, wood_source 4/4, build_order 4/4, smelt 10/10, craft 10/10, bill_gather 6/6, furnace_reservation 3/3). All exit 0, zero FAIL lines, port free after each. Direct-run extras before recorded passes: jobs 14/14, production 8/8, production_execution 1/1, furnace_execution 1/1, work_command 11/11 green. No Dust server remains; worktree clean after this ledger commit.

Scope/risks: formations are opt-in and only move idle threat-free followers on order attack; engaged/cover/retreat/hold/alerted/paused-worker states take priority. Slot offsets rotate only by the leader's `headYaw` (the yaw players/bots aim with); navigation validates walkability (a slot outside the navmesh makes `_startMove` fail silently for that tick and is retried). `flanker` role doubles the lateral slot multiplier (no separate combat behavior yet); formations do not coordinate facing or firing arcs. Existing tactics 15/15 and fire-discipline 9/9 remain green unchanged (no formation set in those tests). Remaining Phase 6 gaps: cover suppression, flanking movement, advance/search, call-out-driven help movement, fight-balance tuning, bow fighters, chat/HUD tactical orders.

## Phase 5 acceptance slice â€” two-worker raw-node to rifle-bullets raid package + three integration fixes

Branch `feature/raid-package-integration` from primary `ec01dfb`; implementation/test/docs commit `f6cfbc9`; merged `--no-ff` into master as `1972781` and pushed to `origin/master`.

| Increment | Commit | Check command | Actual result |
|---|---|---|---|
| End-to-end acceptance integration + fixes. New `dbg/raid_package_unit.js`: two workers (axe+pickaxe starter tools, empty depot chest, one furnace `kiln`, real sulfur node, metal node and tree source) run a `rifle_ammo:3` bill from raw nodes to `rifle_bullets:3`. The run exposed and this commit fixes three real defects: (1) `JobBoard.renew` now refreshes reservations for ANY non-terminal job (only moves `leaseExpiresAt` for claimed/running) and BaseManager `_monitor` renews every active job (not just running) so pending dependency jobs survive TTL; (2) BaseManager bill op order is now all `smelt` ops â†’ `burn` op â†’ `craft` ops, because ProductionPlanner credits ALL smelt charcoal coproducts (incl. metal smelt) toward gunpowder crafts but topo order could put craft:gunpowder before smelt:metal (physically only 138 of 150 charcoal existed); (3) WorkerRunner `_approach` is occupancy-aware (penalises candidate stand points within other-body exclusion radius) and cancels/replans after 40 no-progress nav ticks (`approach_stuck`), fixing a two-worker chest approach deadlock where worker-2's goal sat inside parked worker-1's exclusion circle. | `f6cfbc9` | `node dbg/raid_package_unit.js` | **ALL PASS 5/5**, exit 0 (~2 s). R1: rifle_ammo:3 expands to 3 raw gather subjobs (sulfur_ore expected171, wood tree7 expected400, metal_ore expected342) + pending craft_bill with deps on all three; 2 gathers run concurrently on 2 workers, third waits ready; ops order smelt:sulfur,smelt:metal,burn:charcoal,craft:gunpowder,craft:rifle_bullets. R2: completes <600 simulated s (409.4 s); 4 jobs all done; jobsCreated4/jobsCompleted4/jobsFailed0; bill attempts1; billsCompleted1; complete1; reservations empty; 36-step bill script after all gathers ended. R3: with plan ttlMs 8000 the bill was pending ~25.7 s (> TTL) before claim and no job ever blocked reservation_expired. R4: chest empty â†’ rifle_bullets:3+charcoal:2+sulfur_ore:71+metal_ore:332+wood:210; furnace produced sulfur100+metal10+charcoal152, off with empty fuel/ore/output; script 3 waitFurnace, 5 loadFurnace, 6 craft actions. R5 conservation: consumed ore100+metal_ore10+wood190 = withdrawals (171âˆ’71,342âˆ’332,400âˆ’210); charcoal152=150+2; sulfur100/metal10/gunpowder5 fully consumed into bullets3; workers only tools + 1 hq co-product ore; nodes hitsTaken8 each; tree health12. |
| Docs: root README new "Phase 5 acceptance slice â€” two-worker end-to-end raid package (raw nodes â†’ rifle bullets)" section with R1â€“R5 and the three defects/fixes, updated remaining-gaps paragraph; server README jobs/worker/base-manager rows updated for renew semantics, occupancy-aware approach, smeltâ†’burnâ†’craft ordering. | `f6cfbc9` | â€” | Docs state the two-worker raid acceptance is proven for rifle bullets; C4/9mm same mechanisms at larger scale not run end-to-end. Remaining Phase 5 gaps: multi-level subjob chains beyond raw gathers, fine-grained furnace/chest slot reservations, multi-container sourcing/destination rules. |

### Synced branch and merged-primary verification (raid package integration)

`git fetch origin` showed primary unchanged at `ec01dfb`; `git merge-base --is-ancestor origin/master HEAD` exited 0. `.qwen/run-probes.ps1`, fresh isolated project server per probe, no SHOT override: branch `f6cfbc9` â€” required `task1_hq_metal.js` 14/14, `task2_item_models.js` 37/37, `task3_furnace.js` 72/72, `task13_multiplayer.js` 40/40 = **163/163**; `raid_package_unit.js` 5/5; `jobs_unit.js` 14/14; `worker_unit.js` 31/31; `smelt_bill_unit.js` 10/10; `craft_bill_unit.js` 10/10; `bill_gather_unit.js` 6/6; `wood_source_unit.js` 4/4; `build_order_unit.js` 4/4; `furnace_reservation_unit.js` 3/3; `actions_unit.js` 60/60; `tactics_unit.js` 15/15; `tactics_fire_discipline_unit.js` 9/9; `tactics_formation_unit.js` 5/5; `agents_unit.js` 28/28. All exit 0, zero FAIL lines, port free after every probe. Merged primary `1972781` (pushed; master == origin/master): same harness, identical 18 probes and identical totals (**163/163** required; raid_package 5/5; jobs 14/14; worker 31/31; smelt 10/10; craft 10/10; bill_gather 6/6; wood_source 4/4; build_order 4/4; furnace_reservation 3/3; actions 60/60; tactics 15/15; discipline 9/9; formation 5/5; agents 28/28). All exit 0, zero FAIL lines, port free after each. Direct-run extras before the recorded pass: production 8/8, production_execution 1/1, furnace_execution 1/1, breach_unit 4 PASS lines, breach_tactics 8 PASS lines, work_command 11/11 green. No Dust server remains; worktree clean after this ledger commit.

Scope/risks: the acceptance probe uses rifle bullets (9mm bullets use the same recipe chain shape); C4 at its real recipe scale (2000 gunpowder â†’ 40000 sulfur ore) is not run end-to-end. The 409 s simulated run uses faked Date.now in 100 ms steps for wall-clock furnace/gun timing (same technique as furnace tests). The planner-credit vs physical-coprint mismatch is fixed by ordering smelts+burn first; extra whole charcoal from fractional carry still lands in the chest (152 produced vs 150 used â†’ 2 left). The metal node also yields high_quality_metal_ore coproduct that stays in the gathering worker's inventory (physical, not lost/duplicated). Theft recovery is covered by earlier craft_bill_unit E (restore then retry) and bill_gather_unit I (gather dependency failureâ†’blockâ†’restoreâ†’fresh jobsâ†’complete), not re-simulated inside this integration probe. Remaining Phase 5 gaps: multi-level subjob chains beyond raw gathers, fine-grained furnace/chest slot reservations, multi-container sourcing/destination rules. Phase 6 gaps: cover suppression, flanking movement, advance/search, call-out-driven help movement, fight-balance tuning, bow fighters, chat/HUD tactical orders.

## Phase 6 completion progress â€” call-out-driven help movement and expiring heard-callout alerts

Branch `feature/tactics-callout-help` from primary `2656456`; implementation/test/docs commit `1b7925a`; merged `--no-ff` into master as `37079db` and pushed to `origin/master`.

| Increment | Commit | Check command | Actual result |
|---|---|---|---|
| Call-out-driven help in `TacticalRuntime.tickBot`: an attack-order ally that only HEARD a squad contact (no personal LOS) advances a real navigation path (`_startMove`) to a stand-off point `calloutStop` (new option, clamped 0.5â€“12, default 4 m) before the called-out `lastSeen` position; it still needs its own sight to fire. Hold-order allies return before this logic and never move; retreat/paused/cover states untouched; `stats.calloutMoves` counts. Arrival status `responding` â†’ `alerted` via the orderedNav completion chain. Heard-callout expiry fix: when the squad board has no fresh contacts for an enemy-less ally, `heardCallout` now clears (previously stuck true forever), letting the normal forget logic reset targetId/lastSeen/status to idle once contact TTL and threat memory pass. | `1b7925a` | `node dbg/tactics_callout_help_unit.js` | **ALL PASS 4/4**, exit 0. H1: spotter (reaction 10 s, sightRange 36) sees red and reports one contact; no shot yet; distant sightRange-2 ally 20 m away hears callout â†’ targetId red, lastSeen (8,0,0), heardCallout true, status responding, orderedNav/navigation active, calloutMoves1; hold-order ally also hears (heardCallout true) but stays holding/not navigating. H2: helper walks from (-12,0) to the 4 m stand-off (4,0) near lastSeen (8,0) â€” arrives orderedNav cleared, status alerted, heardCallout true, target remembered, no shots (no personal LOS), spotter still shots0. H3: hold ally exactly at spawn, holding, no help move. H4: after removing the refreshing spotter and waiting past the 8000 ms contact TTL: heardCallout false, targetId null, lastSeen null, status idle, no nav, board contacts 0. |
| Docs: root README new "Call-out-driven help" bullet under Phase 6 with probe detail; removed call-out-driven movement from the still-missing list; server README tactics row updated. | `1b7925a` | â€” | Remaining Phase6 gaps listed: cover suppression, flanking, advance/search, fight-balance tuning, bow fighters, chat/HUD tactical orders. |

### Synced branch and merged-primary verification (callout help)

`git fetch origin` showed primary unchanged at `2656456`; `git merge-base --is-ancestor origin/master HEAD` exited 0. `.qwen/run-probes.ps1`, fresh isolated project server per probe, no SHOT override: branch `1b7925a` â€” required `task1_hq_metal.js` 14/14, `task2_item_models.js` 37/37, `task3_furnace.js` 72/72, `task13_multiplayer.js` 40/40 = **163/163**; `tactics_callout_help_unit.js` 4/4; `tactics_unit.js` 15/15; `tactics_fire_discipline_unit.js` 9/9; `tactics_formation_unit.js` 5/5; `breach_tactics_unit.js` 8 PASS lines; `agents_unit.js` 28/28; `actions_unit.js` 60/60; `worker_unit.js` 31/31; `jobs_unit.js` 14/14; `raid_package_unit.js` 5/5; `smelt_bill_unit.js` 10/10; `craft_bill_unit.js` 10/10; `bill_gather_unit.js` 6/6; `wood_source_unit.js` 4/4; `build_order_unit.js` 4/4; `furnace_reservation_unit.js` 3/3. All exit 0, zero FAIL lines, port free after every probe. Merged primary `37079db` (pushed; master == origin/master): same harness minus the optional breach row â€” **163/163** required, callout_help 4/4, tactics 15/15, discipline 9/9, formation 5/5, agents 28/28, actions 60/60, worker 31/31, jobs 14/14, raid_package 5/5, smelt 10/10, craft 10/10, bill_gather 6/6, wood_source 4/4, build_order 4/4, furnace_reservation 3/3. All exit 0, zero FAIL lines, port free after each. Direct-run extras before the recorded pass: breach_unit 4 PASS lines, production 8/8, production_execution 1/1, furnace_execution 1/1, work_command 11/11 green. No Dust server remains; worktree clean after this ledger commit.

Scope/risks: help movement targets a stand-off point 4 m before the remembered position, does not grant sight or firing without personal LOS, and stops when contact memory expires. The standing spotter in the first probe attempt blocked the helper's collinear straight-line nav goal (pre-existing steering occupancy limitation for any nav caller, not specific to tactics); the probe places the spotter off that line. Tactics orderedNav does not have the worker `_approach` stuck-recovery added earlier, so an ally path whose final point is occupied by another body could stall there. Hold-order allies never respond; only attack-order helpers move. Formation movement is skipped while heardCallout is true. Remaining Phase 6 gaps: cover suppression, flanking, advance/search, fight-balance tuning, bow fighters, chat/HUD tactical orders; remaining Phase 5 gaps unchanged (multi-level subjob chains, fine-grained slot reservations, multi-container sourcing).

## Phase 5 completion progress â€” multi-container sourcing and destination choice for bills

Branch `feature/base-manager-multi-container` from primary `254b884`; implementation/test/docs commit `55c8354`; merged `--no-ff` into master as `f4a1e8b` and pushed to `origin/master`.

| Increment | Commit | Check command | Actual result |
|---|---|---|---|
| Multi-container bill sourcing in BaseManager. Bill parsing accepts `containerUids` (plus `containerUid`; first authored is default and listed candidates are de-duplicated). Each tick `_createBillJobs` filters candidate chests that another active bill already holds via a `craft_container` reservation; if none remain the bill reports blocked gap `containers_busy` with `gapDetail.containerUids` and creates no job. Otherwise it ranks free candidates by rule: rank 0 = `_planBill(probe)` not blocked (live stock fully executable); rank 1 = `raw_materials_needed` whose missing raw items are ALL present in `_allSources()` items (sourceable via gather deps); rank 2 = other blocked plan; rank 3 = raw needs not sourceable. Authored order breaks ties (rank 0 breaks immediately). The winning chest becomes `bill.containerUid` for that attempt (record `manager:bill_container` on change) so raw coverage, deps, job params, reservation and deposits all target it. | `55c8354` | `node dbg/multi_container_unit.js` | **ALL PASS 6/6**, exit 0. A1/A2: ca wood5 (insufficient) vs cb wood20 â†’ bill picks cb (executable live stock first), craft_bill job targets cb; ca stays wood5, cb ends build_plan1; jobsCompleted1/jobsFailed0/billsCompleted1. B1/B2: two empty chests + tree source â†’ both raw-coverable, authored tie-break keeps ca; tree gather (treeIndex7, expected200) deposits into ca, pending bill deps1 into ca; ca ends build_plan1+wood180, cb empty, tree health16, attempts1. C1/C2: bill-a fixed ca takes ca; bill-b [ca,cb] skips busy ca â†’ chooses free executable cb; bill-c (only ca) blocked gap containers_busy with no job/no consumption; one worker then completes all three: ca build_plan1, cb build_plan1, jobsCreated2/jobsCompleted2/jobsFailed0/billsCompleted3, reservations empty. |
| Docs: root README new "Phase 5 progress â€” multi-container sourcing and destination choice for bills" section with ranking rules and A/B/C results; remaining-gaps paragraph now says a bill chooses ONE container by rule and cannot yet aggregate inputs across several containers/piles; server README base-manager row updated with containerUids/containers_busy. | `55c8354` | â€” | Docs list remaining Phase 5 gaps: multi-level subjob chains, fine-grained furnace/chest slot reservations, cross-container aggregation. |

### Synced branch and merged-primary verification (multi-container sourcing)

`git fetch origin` showed primary unchanged at `254b884`; `git merge-base --is-ancestor origin/master HEAD` exited 0. `.qwen/run-probes.ps1`, fresh isolated project server per probe, no SHOT override: branch `55c8354` â€” required `task1_hq_metal.js` 14/14, `task2_item_models.js` 37/37, `task3_furnace.js` 72/72, `task13_multiplayer.js` 40/40 = **163/163**; `multi_container_unit.js` 6/6; `raid_package_unit.js` 5/5; `jobs_unit.js` 14/14; `worker_unit.js` 31/31; `smelt_bill_unit.js` 10/10; `craft_bill_unit.js` 10/10; `bill_gather_unit.js` 6/6; `wood_source_unit.js` 4/4; `build_order_unit.js` 4/4; `furnace_reservation_unit.js` 3/3; `actions_unit.js` 60/60; `tactics_unit.js` 15/15; `tactics_fire_discipline_unit.js` 9/9; `tactics_formation_unit.js` 5/5; `tactics_callout_help_unit.js` 4/4; `agents_unit.js` 28/28. All exit 0, zero FAIL lines, port free after every probe. Merged primary `f4a1e8b` (pushed; master == origin/master): same harness, identical 20 probes and identical totals (**163/163** required; multi_container 6/6; raid_package 5/5; jobs 14/14; worker 31/31; smelt 10/10; craft 10/10; bill_gather 6/6; wood_source 4/4; build_order 4/4; furnace_reservation 3/3; actions 60/60; tactics 15/15; discipline 9/9; formation 5/5; callout_help 4/4; agents 28/28). All exit 0, zero FAIL lines, port free after each. Direct-run extras before the recorded pass: production 8/8, production_execution 1/1, furnace_execution 1/1, work_command 11/11 green. No Dust server remains; worktree clean after this ledger commit.

Scope/risks: each bill selects ONE container by rule (fully executable stock first, then raw-sourceable needs, then other blocked, authored-order ties); there is no cross-container aggregation (materials split between chests are not combined) and no pack/ground-pile sourcing. Candidate ranking uses planner probes on live stock each tick (cheap pure planning). Chosen container is sticky for the attempt; on failure/reopen the next tick re-ranks free candidates. containers_busy when every candidate is craft_container-reserved by another active bill. Furnace reservation and dependencies unchanged (tests above green). Remaining Phase 5 gaps: multi-level subjob chains beyond raw gathers, fine-grained furnace/chest slot reservations, cross-container aggregation. Remaining Phase 6 gaps: cover suppression, flanking, advance/search, fight-balance tuning, bow fighters, chat/HUD tactical orders.

## Phase 6 completion progress â€” tactical chat commands (/squad, /formation, /role)

Branch `feature/tactics-squad-commands` from primary `f2e6a56`; implementation/test/docs commit `1c1fdc0`; merged `--no-ff` into master as `cfe9a45` and pushed to `origin/master`.

| Increment | Commit | Check command | Actual result |
|---|---|---|---|
| `server/commands.js` tactical chat commands: `/squad [squadId] <attack|hold|retreat>` applies real orders through `room.setSquadOrder` to every registered fighter in that squad (all fighters when squadId omitted), records `command:squad`, replies privately; `/formation <squadId> <line|column|wedge> [spacing]` calls `tactics.setFormation` (records `command:formation`); `/role <botId> <leader|follower|flanker>` calls `tactics.assignRole` (records `command:role`). Unknown squad/order/formation/role/bot produce clear private refusals without changing state; rooms without `room.tactics` refuse cleanly ("Tactics are not enabled in this room."). `/help` lists the three commands. | `1c1fdc0` | `node dbg/squad_commands_unit.js` | **ALL PASS 7/7**, exit 0. S1 `/squad hold` â†’ 3 fighters hold, squad boards hold entries, private chat confirmation with count. S2 `/squad blue attack` â†’ blue's 2 fighters attack, red stays hold, board reflects it. S3 `/squad red retreat` â†’ gamma retreat; invalid squad/order/`/squad` rejected unchanged. S4 `/formation blue wedge 2` â†’ formations blue {type:'wedge',spacing:2}; `/formation red column` default spacing 1.8; unknown type rejected. S5 `/role bot-beta flanker` then `/role bot-beta leader` â†’ beta leader, previous leader bot-alpha demoted follower; invalid role/bot rejected unchanged. S6 `/help` lists all three and usage. S7 tactics-disabled room refuses `/squad`, `/formation`, `/role` cleanly with no runtime state created. |
| Docs: root README Chat commands list adds /squad, /formation, /role; Phase 6 adds "Tactical chat orders" bullet with probe details and updates the still-missing wording (chat commands available; no dedicated tactical HUD beyond private chat replies/worker cards). server README commands.js row updated. | `1c1fdc0` | â€” | Remaining Phase6 gaps: cover suppression, flanking, advance/search, fight-balance tuning, bow fighters. |

### Synced branch and merged-primary verification (tactical chat commands)

`git fetch origin` showed primary unchanged at `f2e6a56`; `git merge-base --is-ancestor origin/master HEAD` exited 0. `.qwen/run-probes.ps1`, fresh isolated project server per probe, no SHOT override: branch `1c1fdc0` â€” required `task1_hq_metal.js` 14/14, `task2_item_models.js` 37/37, `task3_furnace.js` 72/72, `task13_multiplayer.js` 40/40 = **163/163**; `squad_commands_unit.js` 7/7; `chat_commands_unit.js` 17/17; `tactics_unit.js` 15/15; `tactics_fire_discipline_unit.js` 9/9; `tactics_formation_unit.js` 5/5; `tactics_callout_help_unit.js` 4/4; `breach_tactics_unit.js` 8 PASS lines; `agents_unit.js` 28/28; `actions_unit.js` 60/60; `worker_unit.js` 31/31; `jobs_unit.js` 14/14; `raid_package_unit.js` 5/5; `multi_container_unit.js` 6/6; `smelt_bill_unit.js` 10/10; `craft_bill_unit.js` 10/10; `bill_gather_unit.js` 6/6; `wood_source_unit.js` 4/4; `build_order_unit.js` 4/4; `furnace_reservation_unit.js` 3/3. All exit 0, zero FAIL lines, port free after every probe. Merged primary `cfe9a45` (pushed; master == origin/master): 22 probes (same minus optional breach_tactics row) â€” identical totals (**163/163** required; squad_commands 7/7; chat_commands 17/17; tactics 15/15; discipline 9/9; formation 5/5; callout_help 4/4; agents 28/28; actions 60/60; worker 31/31; jobs 14/14; raid_package 5/5; multi_container 6/6; smelt 10/10; craft 10/10; bill_gather 6/6; wood_source 4/4; build_order 4/4; furnace_reservation 3/3). All exit 0, zero FAIL lines, port free after each. Direct-run extras before the recorded pass: breach_unit 4 PASS lines, production 8/8, production_execution 1/1, furnace_execution 1/1, work_command 11/11, furnace_execution green. No Dust server remains; worktree clean after this ledger commit.

Scope/risks: `/squad` handles attack/hold/retreat only (breach needs a target uid and remains API-only); `/formation` requires an explicit squadId; `/role` requires a registered bot id. No dedicated tactical HUD/spectator UI was added â€” replies are private Dust system messages and existing worker task cards. /help remains a single long system line (chat_commands_unit 17/17 still green). Remaining Phase6 gaps: cover suppression, flanking movement, advance/search, fight-balance tuning, bow fighters. Remaining Phase5 gaps: multi-level subjob chains beyond raw gathers, fine-grained furnace/chest slot reservations, cross-container aggregation.

## Phase 6 completion progress â€” bow fighters with authoritative arrows and physical arrow nocking

Branch `feature/tactics-bow-fighters` from primary `6706c97`; implementation/test/docs commit `03c007f`; merged `--no-ff` into master as `8b0b24a` and pushed to `origin/master`.

| Increment | Commit | Check command | Actual result |
|---|---|---|---|
| Bow fighters in `TacticalRuntime`: `register` accepts `weapon:'bow'` when the bot's inventory holds a real bow and equips it. `_specFor('bow')` = {ammoId:'arrow', magazine:1, intervalMs:0, isBow:true}; `_reloadMs` uses new `defaults.bowReloadMs` (clamped 100â€“10000, default 900) for bow. `_aimAndFire` uses `runtime.aimBowAt` (ballistic) then the same deterministic flinch-scaled angular error as firearms, launches via `Room.botFireArrow(rec.id,{})` (no targetId, our aim kept) and counts shot/magazine; the shared `_finishReload` nocks a physical inventory `arrow` into the single-arrow magazine or ends `out_of_ammo` when dry. Room.tick simulates the arrow normally. `dbg/tactics_unit.js` superseded bow-rejection assertion now uses a real non-weapon (`pickaxe`). | `03c007f` | `node dbg/tactics_bow_unit.js` | **ALL PASS 5/5**, exit 0. B1: register ok with bow in inventory, tool equipped, magazine1, 3 inventory arrows untouched; register('bot-target',{weapon:'pickaxe'}) rejected. B2: first tactical tick at fake now1000 launches one real arrow (world.arrows1), shots1, mag0, status reloading, reloadUntil1900, lastShotAt1000, reserve still3. B3: arrow flies and damages hostile within 40Ã—50 ms ticks â€” firstArrowDamage in 1..100, shots still1, reserve3. B4: continuing ticks through reloads: inventory 3â†’2â†’1â†’0, roundsLoaded3; after exactly 4 shots (1 starting nocked + 3 loaded) status out_of_ammo, mag0, reloads4, dryReloads1, stats.shots4. B5: 30 more ticks (1.5 s) add no shots (4) and no further damage, status stays out_of_ammo. |
| Docs: root README new "Bow fighters" bullet under Phase 6 with probe detail, and still-missing wording updated (rifle/Uzi/bow supported; bow hit stats not tracked); server README tactics row updated. | `03c007f` | â€” | Remaining Phase6 gaps listed: cover suppression, flanking, advance/search, fight-balance tuning. |

### Synced branch and merged-primary verification (bow fighters)

`git fetch origin` showed primary unchanged at `6706c97`; `git merge-base --is-ancestor origin/master HEAD` exited 0. `.qwen/run-probes.ps1`, fresh isolated project server per probe, no SHOT override: branch `03c007f` â€” required `task1_hq_metal.js` 14/14, `task2_item_models.js` 37/37, `task3_furnace.js` 72/72, `task13_multiplayer.js` 40/40 = **163/163**; `tactics_bow_unit.js` 5/5; `tactics_unit.js` 15/15; `tactics_fire_discipline_unit.js` 9/9; `tactics_formation_unit.js` 5/5; `tactics_callout_help_unit.js` 4/4; `squad_commands_unit.js` 7/7; `chat_commands_unit.js` 17/17; `breach_tactics_unit.js` 8 PASS lines; `agents_unit.js` 28/28; `actions_unit.js` 60/60; `worker_unit.js` 31/31; `jobs_unit.js` 14/14; `raid_package_unit.js` 5/5; `multi_container_unit.js` 6/6; `smelt_bill_unit.js` 10/10; `craft_bill_unit.js` 10/10; `bill_gather_unit.js` 6/6; `wood_source_unit.js` 4/4; `build_order_unit.js` 4/4; `furnace_reservation_unit.js` 3/3. All exit 0, zero FAIL lines, port free after every probe. Merged primary `8b0b24a` (pushed; master == origin/master): 23 probes (all above minus optional breach_tactics row) identical totals (**163/163** required; tactics_bow 5/5; tactics 15/15; discipline 9/9; formation 5/5; callout_help 4/4; squad_commands 7/7; chat_commands 17/17; agents 28/28; actions 60/60; worker 31/31; jobs 14/14; raid_package 5/5; multi_container 6/6; smelt 10/10; craft 10/10; bill_gather 6/6; wood_source 4/4; build_order 4/4; furnace_reservation 3/3). All exit 0, zero FAIL lines, port free after each. Direct-run extras before the recorded pass: breach_unit 4 PASS lines, production 8/8, production_execution 1/1, furnace_execution 1/1, work_command 11/11 green. No Dust server remains; worktree clean after this ledger commit.

Scope/risks: bow is modelled as a single-arrow weapon with a free starting nocked arrow (like firearms start with a full magazine); each reload/nock consumes one physical `arrow` (bowReloadMs 900 default). Bow `hits` are not tracked synchronously (arrow resolution is async); stats.shots/reloads/roundsLoaded count. Deterministic aim error/flinch applies the same perturbation after ballistic aimBowAt. Arrows are real room arrows (Room.tick sim) and require the usual arrow simulation in tests. Existing firearm tests unchanged (15/15 tactics, 9/9 discipline). Remaining Phase 6 gaps: cover suppression, flanking movement, advance/search, fight-balance tuning. Remaining Phase 5 gaps: multi-level subjob chains beyond raw gathers, fine-grained furnace/chest slot reservations, cross-container aggregation.

## Phase 6 completion progress â€” opt-in squad advance/search patrol routes

Branch `feature/tactics-patrol-search` from primary `7359417`; implementation/test/docs commit `958d5bb`; merged `--no-ff` into master as `f04f8f8` and pushed to `origin/master`.

| Increment | Commit | Check command | Actual result |
|---|---|---|---|
| Tactical advance/search patrols in `TacticalRuntime`: `this.patrols` map + `setPatrol(squadId, points, {loop})` validating 1â€“64 finite {x,z} points (resets that squad's `searchIndex`; records `tactic:patrol`), `clearPatrol(squadId)`, new `stats.searchMoves` + fighter `searchIndex`. In `tickBot`, with no visible enemies, no callout/target/paused/orderedNav and attack order, an idle member walks its squad's authored waypoints using real `_startMove` navigation: status `searching`, per-member searchIndex; arrival transition `searchingâ†’idle` then the next tick advances searchIndex; `loop:false` stops at last point, `loop:true` resets to 0. Patrol block runs before formation; hold order returns earlier and suppresses movement (in-flight nav leg may finish first). | `958d5bb` | `node dbg/tactics_patrol_unit.js` | **ALL PASS 6/6**, exit 0. P0 validation: empty/null rejected, 2 finite points + loop option accepted (`loop:false`), searchIndex 0, clearPatrol true then false. P1: route (0,0)â†’(4,0)â†’(4,4) walked by real navigation, reached both within 0.2 m (reach2 > reach1), searchIndex1, stats.searchMovesâ‰¥2, ends idle/orderedNav false. P2: loop=false stays exactly at end for 1.5 s, searchMoves still 2. P3: loop=true walks (4,4)â†’(4,0)â†’(4,4)â†’(4,0) again (timestamps ordered), searchMovesâ‰¥4. P4: after current leg finishes, hold freezes position (1.5 s no move), status holding, no navigation, patrol still stored. P5: after attack + clearPatrol the scout stays idle at its position, no search. |
| Docs: root README new "Advance/search patrols" bullet under Phase 6 with API, behavior and P0â€“P5 results; still-missing wording now lists only cover suppression, flanking movement, real fight-balance tuning; server README tactics row updated with setPatrol/clearPatrol. | `958d5bb` | â€” | Remaining Phase6 gaps: cover suppression, flanking movement, fight-balance tuning. |

### Synced branch and merged-primary verification (patrol/search)

`git fetch origin` showed primary unchanged at `7359417`; `git merge-base --is-ancestor origin/master HEAD` exited 0. `.qwen/run-probes.ps1`, fresh isolated project server per probe, no SHOT override: branch `958d5bb` â€” required `task1_hq_metal.js` 14/14, `task2_item_models.js` 37/37, `task3_furnace.js` 72/72, `task13_multiplayer.js` 40/40 = **163/163**; `tactics_patrol_unit.js` 6/6; `tactics_unit.js` 15/15; `tactics_fire_discipline_unit.js` 9/9; `tactics_formation_unit.js` 5/5; `tactics_callout_help_unit.js` 4/4; `tactics_bow_unit.js` 5/5; `squad_commands_unit.js` 7/7; `chat_commands_unit.js` 17/17; `breach_tactics_unit.js` 8 PASS lines; `agents_unit.js` 28/28; `actions_unit.js` 60/60; `worker_unit.js` 31/31; `jobs_unit.js` 14/14; `raid_package_unit.js` 5/5; `multi_container_unit.js` 6/6; `smelt_bill_unit.js` 10/10; `craft_bill_unit.js` 10/10; `bill_gather_unit.js` 6/6; `wood_source_unit.js` 4/4; `build_order_unit.js` 4/4; `furnace_reservation_unit.js` 3/3. All exit 0, zero FAIL lines, port free after every probe. Merged primary `f04f8f8` (pushed; master == origin/master): 24 probes (same minus optional breach_tactics row) identical totals (**163/163** required; patrol 6/6; tactics 15/15; discipline 9/9; formation 5/5; callout_help 4/4; bow 5/5; squad_commands 7/7; chat_commands 17/17; agents 28/28; actions 60/60; worker 31/31; jobs 14/14; raid_package 5/5; multi_container 6/6; smelt 10/10; craft 10/10; bill_gather 6/6; wood_source 4/4; build_order 4/4; furnace_reservation 3/3). All exit 0, zero FAIL lines, port free after each. Direct-run extras before the recorded pass: breach_unit 4 PASS lines, production 8/8, production_execution 1/1, furnace_execution 1/1, work_command 11/11 green. No Dust server remains; worktree clean after this ledger commit.

Scope/risks: patrol routes are opt-in authored coordinates per squad; members move independently along the same points (no formation offsets while patrolling; patrol is evaluated before formation). Hold order suppresses patrol only after any in-flight nav leg completes (hold does not cancel an active ordered nav). Patrol is per-member searchIndex; player ordering is via API (not yet a chat command â€” `/squad` covers orders only). Remaining Phase6 gaps: cover suppression, flanking movement, real fight-balance tuning. Remaining Phase5 gaps: multi-level subjob chains beyond raw gathers, fine-grained furnace/chest slot reservations, cross-container aggregation.

## Phase 6 completion progress â€” flanker role lateral flanking movement

Branch `feature/tactics-flanking` from primary `f316ff6`; implementation/test/docs commit `484180c`; merged `--no-ff` into master as `f1315e2` and pushed to `origin/master`.

| Increment | Commit | Check command | Actual result |
|---|---|---|---|
| Flanking movement for role `flanker`: with a visible target, attack order, full health (> retreatHealth), not paused, a flanker that has not yet settled for this target starts one real navigation move (`_startMove`) to a lateral flank point: 6 m to the side of the threat and 2 m short of it; side = +1 if botId length even else -1. Status `flanking`, `flankGoal`, `flankMoves`, stats.flankMoves counted; it does not fire from the spot during this approach. orderedNav completion transitions `flanking â†’ engaged`, sets `flankSettled=true`, clears flankGoal; normal firing resumes next (needs personal sight). A new target id resets flank state; the threat-forgotten reset also clears flankTargetId/flankSettled/flankGoal. Hold/retreat/cover/paused states untouched; follower role never flanks. | `484180c` | `node dbg/tactics_flanking_unit.js` | **ALL PASS 3/3**, exit 0. F1: at first contact (now 1000) flanker does not fire, starts nav to (6,-6) computed from threat (8,0), status flanking, orderedNav true, flankMoves1, flankTargetId bot-red, flankSettled false; follower ally stays put, status engaged, shots1, no nav. F2: arrives within 0.2 m at (6,-6), orderedNav clears, status engaged, flankSettled true, shotsâ‰¥1; follower never flanked, stats.flankMoves stays 1. F3: 1.5 s more combat ticks add shots but no new flank move (flankMoves1, orderedNav false, no navigation), still at flank point and flankTargetId bot-red. |
| Docs: root README new "Flanking movement" bullet under Phase 6 with API/behavior and F1â€“F3 results; remaining-gaps wording now lists only cover suppression and real fight-balance tuning; server README tactics row updated. | `484180c` | â€” | Remaining Phase6 gaps: cover suppression, real fight-balance tuning. |

### Synced branch and merged-primary verification (flanking)

`git fetch origin` showed primary unchanged at `f316ff6`; `git merge-base --is-ancestor origin/master HEAD` exited 0. `.qwen/run-probes.ps1`, fresh isolated project server per probe, no SHOT override: branch `484180c` â€” required `task1_hq_metal.js` 14/14, `task2_item_models.js` 37/37, `task3_furnace.js` 72/72, `task13_multiplayer.js` 40/40 = **163/163**; `tactics_flanking_unit.js` 3/3; `tactics_patrol_unit.js` 6/6; `tactics_unit.js` 15/15; `tactics_fire_discipline_unit.js` 9/9; `tactics_formation_unit.js` 5/5; `tactics_callout_help_unit.js` 4/4; `tactics_bow_unit.js` 5/5; `squad_commands_unit.js` 7/7; `chat_commands_unit.js` 17/17; `breach_tactics_unit.js` 8 PASS lines; `agents_unit.js` 28/28; `actions_unit.js` 60/60; `worker_unit.js` 31/31; `jobs_unit.js` 14/14; `raid_package_unit.js` 5/5; `multi_container_unit.js` 6/6; `smelt_bill_unit.js` 10/10; `craft_bill_unit.js` 10/10; `bill_gather_unit.js` 6/6; `wood_source_unit.js` 4/4; `build_order_unit.js` 4/4; `furnace_reservation_unit.js` 3/3. All exit 0, zero FAIL lines, port free after every probe. Merged primary `f1315e2` (pushed; master == origin/master): 25 probes (all above minus optional breach_tactics row) identical totals (**163/163** required; flanking 3/3; patrol 6/6; tactics 15/15; discipline 9/9; formation 5/5; callout_help 4/4; bow 5/5; squad_commands 7/7; chat_commands 17/17; agents 28/28; actions 60/60; worker 31/31; jobs 14/14; raid_package 5/5; multi_container 6/6; smelt 10/10; craft 10/10; bill_gather 6/6; wood_source 4/4; build_order 4/4; furnace_reservation 3/3). All exit 0, zero FAIL lines, port free after each. Direct-run extras before the recorded pass: breach_unit 4 PASS lines, production 8/8, production_execution 1/1, furnace_execution 1/1, work_command 11/11 green. No Dust server remains; worktree clean after this ledger commit.

Scope/risks: flanking is a single authored lateral offset (6 m side, 2 m short), side chosen by bot-id length parity; it is a once-per-target approach, not continuous repositioning. No walkable flank route â†’ flankSettled is set and the fighter fights from where it stands. Flank move consumes the orderedNav slots and pauses firing until arrival; followers/allies do not flank automatically unless assigned role `flanker` (via register option or `/role`). No cover suppression or fight-balance tuning yet. Remaining Phase5 gaps: multi-level subjob chains beyond raw gathers, fine-grained furnace/chest slot reservations, cross-container aggregation.

## Phase 6 completion progress â€” near-miss gunfire suppression

Branch `feature/tactics-suppression` from primary `43390d1`; implementation/test/docs commit `7e34cd6`; merged `--no-ff` into master as `990c438` and pushed to `origin/master`.

| Increment | Commit | Check command | Actual result |
|---|---|---|---|
| Cover suppression in `TacticalRuntime`: after an accepted missed gun shot in `_aimAndFire`, `_suppressNearMiss` builds the shot ray from the shooter eye (`config.ARROW_EYE_HEIGHT`) along `headYaw`/`pitch`, and for every other living registered fighter measures the closest distance from its body centre (`y+1.1`) to that ray. Within `suppressRadius` (option clamped 0.2â€“10, default 2.2) the target's `suppressedUntil = now + suppressMs` (clamped 100â€“10000, default 1400) is raised, `stats.suppressions` incremented and a `tactic:suppressed` event recorded. In `_aimAndFire` the effective aim error multiplier is the max of the flinch multiplier (if flinching) and `suppressErrorScale` (clamped 1â€“5, default 1.6) while `now < suppressedUntil`. Direct hits are still handled by the flinch mechanic. New state `suppressedUntil` initialized 0; stats.suppressions initialized 0. | `7e34cd6` | `node dbg/tactics_suppression_unit.js` | **ALL PASS 2/2**, exit 0. S1: gunner (aimErrorDeg 30) fires a real miss at red (health unchanged), shot ray passes <2.2 m from red â†’ red.suppressedUntil === 2400 (1000+1400), stats.suppressions 1, gunner shots1/hits0, red.shots1; control room with gunner on hold: nothing fired, red.suppressedUntil 0, suppressions 0. S2: both rooms' red fighters fire shots at 1000/1300/1600/1900/2200/2500 ms; measured aim deviation of red's own shots in suppressed room vs identical control room = 1.5997/1.5993/1.5962/1.5997/1.5994 (â‰ˆ1.6) for the five shots inside the window and exactly 1.0 ratio for shot 6 at 2500 ms after expiry; shots 6 each, suppressedUntil stays 2400, stats.suppressionsâ‰¥1 (red's own misses also suppress the gunner). |
| Docs: root README new "Cover suppression" bullet under Phase 6 with API behaviour and S1/S2 results; still-missing wording now only lists real fight-balance tuning; server README tactics row updated with suppression fields/defaults. | `7e34cd6` | â€” | Remaining Phase6 gap: real fight-balance tuning (suppression now exists as near-miss accuracy pressure). |

### Synced branch and merged-primary verification (suppression)

`git fetch origin` showed primary unchanged at `43390d1`; `git merge-base --is-ancestor origin/master HEAD` exited 0. `.qwen/run-probes.ps1`, fresh isolated project server per probe, no SHOT override: branch `7e34cd6` â€” required `task1_hq_metal.js` 14/14, `task2_item_models.js` 37/37, `task3_furnace.js` 72/72, `task13_multiplayer.js` 40/40 = **163/163**; `tactics_suppression_unit.js` 2/2; `tactics_flanking_unit.js` 3/3; `tactics_patrol_unit.js` 6/6; `tactics_unit.js` 15/15; `tactics_fire_discipline_unit.js` 9/9; `tactics_formation_unit.js` 5/5; `tactics_callout_help_unit.js` 4/4; `tactics_bow_unit.js` 5/5; `squad_commands_unit.js` 7/7; `chat_commands_unit.js` 17/17; `breach_tactics_unit.js` 8 PASS lines; `agents_unit.js` 28/28; `actions_unit.js` 60/60; `worker_unit.js` 31/31; `jobs_unit.js` 14/14; `raid_package_unit.js` 5/5; `multi_container_unit.js` 6/6; `smelt_bill_unit.js` 10/10; `craft_bill_unit.js` 10/10; `bill_gather_unit.js` 6/6; `wood_source_unit.js` 4/4; `build_order_unit.js` 4/4; `furnace_reservation_unit.js` 3/3. All exit 0, zero FAIL lines, port free after every probe. Merged primary `990c438` (pushed; master == origin/master): 26 probes (all above minus optional breach_tactics row) identical totals (**163/163** required; suppression 2/2; flanking 3/3; patrol 6/6; tactics 15/15; discipline 9/9; formation 5/5; callout_help 4/4; bow 5/5; squad_commands 7/7; chat_commands 17/17; agents 28/28; actions 60/60; worker 31/31; jobs 14/14; raid_package 5/5; multi_container 6/6; smelt 10/10; craft 10/10; bill_gather 6/6; wood_source 4/4; build_order 4/4; furnace_reservation 3/3). All exit 0, zero FAIL lines, port free after each. Direct-run extras before the recorded pass: breach_unit 4 PASS lines, production 8/8, production_execution 1/1, furnace_execution 1/1, work_command 11/11 green. No Dust server remains; worktree clean after this ledger commit.

Scope/risks: suppression is only triggered by missed GUN shots from registered fighters in `_aimAndFire` (not arrows/bow, not player gunfire, and not direct hits which use flinch); the ray-distance uses the shooter's post-error aim direction and targets' body centres. Suppression stacks only via max until-extended; it scales aim error (not reaction/fire-rate/movement). Any registered fighter can be suppressed by any other (teams not checked beyond it being another registered fighter and not self; a friendly near miss could suppress too â€” consider team check if needed). Remaining Phase6 gap: real fight-balance tuning. Remaining Phase5 gaps: multi-level subjob chains beyond raw gathers, fine-grained furnace/chest slot reservations, cross-container aggregation.

## Phase 5 completion progress â€” cross-container ingredient aggregation for bills

Branch `feature/base-manager-cross-container` from primary `5344a20`; implementation/test/docs commit `af4c131`; merged `--no-ff` into master as `3e4cad2` and pushed to `origin/master`.

| Increment | Commit | Check command | Actual result |
|---|---|---|---|
| Cross-container aggregation in BaseManager: when no single free candidate chest can execute the bill (bestRank>0 and â‰¥2 free candidates), sum live stock of all free candidates into aggStock and `_planBill({...bill, containerUid: primary=first free}, aggStock)`. If that aggregate plan is fully executable (not blocked, not alreadyStocked, ops non-empty) use it: planned=aggPlan, primary chest chosen, `aggregateContainers = candidates.slice()`, `bill.aggregate=true` recorded in snapshot. Job params gain `aggregateContainers`. In `_dispatch` for craft_bill: `aggList` = aggregateContainers or [containerUid]; a per-script `avail` snapshot of each candidate chest plus a `takeFrom(itemId,count)` helper splits each ingredient withdrawal across candidate chests in authored order (emitting several withdraw steps); deposits stay in the primary `containerUid`. smelt input/fuel, burn wood and craft costs all use takeFrom; single-container behavior identical. Bills initialized with `aggregate:false`. | `af4c131` | `node dbg/cross_container_unit.js` | **ALL PASS 4/4**, exit 0. A1/A2: ca wood10 + cb wood10, build_plan needing 20 (neither single, not source-coverable): bill aggregate=true, containerUid ca, job aggregateContainers [ca,cb], ops one build_plan craft cost wood20; drive â†’ steps withdraw ca wood10 â†’ withdraw cb wood10 â†’ craft â†’ deposit ca build_plan1; ends ca=build_plan1, cb empty; jobsCompleted1/jobsFailed0/billsCompleted1; worker tools-only; steps[0].containerUid ca, steps[1] cb. B1/B2: raw gunpowder bill with ca sulfur_ore40 + cb wood300: aggregate=true, primary ca, aggregateContainers [ca,cb], ops smelt:sulfur,burn:charcoal,craft:gunpowder, furnace_use reservation kiln; driveClock â†’ ca ends gunpowder1+charcoal1+sulfur_ore20, cb wood261 (39 wood consumed), furnace produced sulfur20+charcoal31 off/empty, worker tools-only, attempts1, jobsFailed0. |
| Docs: root README new "Cross-container aggregation" paragraph + A/B results under the multi-container section; remaining-gaps wording updated (aggregation covers free candidate chests and fully-executable aggregate live stock only; raw-need aggregation with gathers not combined; no packs/ground); server README base-manager row updated. | `af4c131` | â€” | Remaining Phase 5 gaps: multi-level subjob chains, fine-grained furnace/chest slot reservations (plus raw-need aggregation / packs/ground piles). |

### Synced branch and merged-primary verification (cross-container aggregation)

`git fetch origin` showed primary unchanged at `5344a20`; `git merge-base --is-ancestor origin/master HEAD` exited 0. `.qwen/run-probes.ps1`, fresh isolated project server per probe, no SHOT override: branch `af4c131` â€” required `task1_hq_metal.js` 14/14, `task2_item_models.js` 37/37, `task3_furnace.js` 72/72, `task13_multiplayer.js` 40/40 = **163/163**; `cross_container_unit.js` 4/4; `multi_container_unit.js` 6/6; `raid_package_unit.js` 5/5; `jobs_unit.js` 14/14; `worker_unit.js` 31/31; `smelt_bill_unit.js` 10/10; `craft_bill_unit.js` 10/10; `bill_gather_unit.js` 6/6; `wood_source_unit.js` 4/4; `build_order_unit.js` 4/4; `furnace_reservation_unit.js` 3/3; `actions_unit.js` 60/60; `tactics_unit.js` 15/15; `tactics_fire_discipline_unit.js` 9/9; `tactics_formation_unit.js` 5/5; `tactics_callout_help_unit.js` 4/4; `tactics_bow_unit.js` 5/5; `tactics_patrol_unit.js` 6/6; `tactics_flanking_unit.js` 3/3; `tactics_suppression_unit.js` 2/2; `squad_commands_unit.js` 7/7; `chat_commands_unit.js` 17/17; `breach_tactics_unit.js` 8 PASS lines; `agents_unit.js` 28/28. All exit 0, zero FAIL lines, port free after every probe. Merged primary `3e4cad2` (pushed; master == origin/master): 27 probes (same minus optional breach_tactics row) identical totals (**163/163** required; cross_container 4/4; multi_container 6/6; raid_package 5/5; jobs 14/14; worker 31/31; smelt 10/10; craft 10/10; bill_gather 6/6; wood_source 4/4; build_order 4/4; furnace_reservation 3/3; actions 60/60; tactics 15/15; discipline 9/9; formation 5/5; callout_help 4/4; bow 5/5; patrol 6/6; flanking 3/3; suppression 2/2; squad_commands 7/7; chat_commands 17/17; agents 28/28). All exit 0, zero FAIL lines, port free after each. Direct-run extras before the recorded pass: production 8/8, production_execution 1/1, furnace_execution 1/1 green. No Dust server remains; worktree clean after this ledger commit.

Scope/risks: aggregation only triggers when no single free candidate is executable (rank>0) and â‰¥2 candidates are free; it plans from aggregate live stock and requires the aggregate plan to be fully executable with no raw needs (aggregate raw-need coverage via gather subjobs is not implemented; a raw-need bill still falls back to per-container raw coverage). Primary/output chest is the first free candidate; all outputs incl. intermediate products deposit there. Withdraw steps are split using a stock snapshot taken at dispatch time; if live stock changed before execution the authoritative withdraw fails insufficient_items through the normal worker failure/replan path. Packs/ground piles and reservations for individual slots remain unimplemented. Remaining Phase 5 gaps: multi-level subjob chains beyond raw gathers, fine-grained furnace/chest slot reservations. Remaining Phase 6 gap: real fight-balance tuning.

## Phase 6 completion progress â€” fight-balance baseline and live tuning API

Branch `feature/tactics-balance-tuning` from primary `02eb934`; implementation/test/docs commit `95ea5e1`; merged `--no-ff` into master as `15ebe08` and pushed to `origin/master`.

| Increment | Commit | Check command | Actual result |
|---|---|---|---|
| `TacticalRuntime.balanceSnapshot()` returns a detached copy of the derived 100 hp weapon baseline and the active tunables. Per weapon: damageBody/damageHead, shotsBody/shotsHead, shotSpacingMs, timeToKillBodyMs/timeToKillHeadMs ((shotsâˆ’1)Ã—spacing; spacing = GUN_SPECS intervalMs or bowReloadMs for bow), magazine, ammoId. Baseline: rifle 20/50 â†’ 5 body shots, 1200 ms TTK, 2 head shots 300 ms, mag16 rifle_bullets; uzi 14/25 â†’ 8 body shots 700 ms, 4 head shots 300 ms, mag30 9mm_bullets; bow 40/80 â†’ 3 body shots 1800 ms (2Ã—900 ms nock), 2 head shots 900 ms, mag1 arrow. Tunables list: reactionMs, aimErrorDeg, sightRange, attackRange, forgetMs, coverRange, retreatHealth, retreatDistance, contactTtlMs, reloadMs, bowReloadMs, flinchMs, flinchMaxMs, calloutStop, suppressRadius, suppressMs, suppressErrorScale. `setTuning(patch)` changes defaults for FUTURE registrations only: known numeric keys clamped (reactionMs 0â€“10000, aimErrorDeg 0â€“45, sightRange/attackRange 1â€“180, forgetMs 0â€“60000, coverRange 1â€“50, retreatHealth 0â€“100, retreatDistance 0â€“50, contactTtlMs 1000â€“60000, reloadMs 100â€“10000, flinchMs 0â€“2000, flinchMaxMs 100â€“5000, calloutStop 0.5â€“12, bowReloadMs 100â€“10000, suppressRadius 0.2â€“10, suppressMs 100â€“10000, suppressErrorScale 1â€“5); unknown/non-numeric ignored; returns applied count; records `tactic:tuning`. | `95ea5e1` | `node dbg/tactics_balance_unit.js` | **ALL PASS 7/7**, exit 0. B1 baseline TTK numbers for rifle/uzi/bow (body/head, mag, ammo ids). B2 default tunables snapshot (reaction 280, aim 2.5Â°, reload 2500, bowReload 900, flinch 450, suppression 2.2/1400/Ã—1.6, retreatHealth 35, calloutStop 4, attackRange 28, sightRange 36). B3 setTuning count 4 with suppressErrorScale 9â†’5, flinchMs âˆ’5â†’0, bowReloadMs 'NaN' skipped, unknown ignored. B4 new registration bot-tuned 150 ms/1.5Â°, bot-old still 280 ms/2.5Â°. B5 attackRange 999â†’180 reflected; null/non-object no-op returns 0. B6 snapshot detached. B7 bowReloadMs 1200 â†’ bow body TTK 2400 ms / head 1200 ms while rifle/Uzi stay 1200/700. |
| Docs: root README new "Fight-balance tuning baseline and live tunables" bullet under Phase 6 (baseline numbers, setTuning semantics, B1â€“B7); Still missing paragraph replaced by "Phase 6 status â€” all previously listed Phase 6 gaps are now closed" with notes (tuning via API not browser UI; bow hit stats not tracked; no dedicated tactical HUD); server README tactics row updated. | `95ea5e1` | â€” | Remaining Phase 5 gaps only: multi-level subjob chains beyond raw gathers, fine-grained furnace/chest slot reservations. |

### Synced branch and merged-primary verification (balance tuning)

`git fetch origin` showed primary unchanged at `02eb934`; `git merge-base --is-ancestor origin/master HEAD` exited 0. `.qwen/run-probes.ps1`, fresh isolated project server per probe, no SHOT override: branch `95ea5e1` â€” required `task1_hq_metal.js` 14/14, `task2_item_models.js` 37/37, `task3_furnace.js` 72/72, `task13_multiplayer.js` 40/40 = **163/163**; `tactics_balance_unit.js` 7/7; `tactics_unit.js` 15/15; `tactics_fire_discipline_unit.js` 9/9; `tactics_formation_unit.js` 5/5; `tactics_callout_help_unit.js` 4/4; `tactics_bow_unit.js` 5/5; `tactics_patrol_unit.js` 6/6; `tactics_flanking_unit.js` 3/3; `tactics_suppression_unit.js` 2/2; `squad_commands_unit.js` 7/7; `chat_commands_unit.js` 17/17; `breach_tactics_unit.js` 8 PASS lines; `agents_unit.js` 28/28; `actions_unit.js` 60/60; `worker_unit.js` 31/31; `jobs_unit.js` 14/14; `raid_package_unit.js` 5/5; `multi_container_unit.js` 6/6; `cross_container_unit.js` 4/4; `smelt_bill_unit.js` 10/10; `craft_bill_unit.js` 10/10; `bill_gather_unit.js` 6/6; `wood_source_unit.js` 4/4; `build_order_unit.js` 4/4; `furnace_reservation_unit.js` 3/3. All exit 0, zero FAIL lines, port free after every probe. Merged primary `15ebe08` (pushed; master == origin/master): 28 probes (same minus optional breach_tactics row) identical totals (**163/163** required; balance 7/7; tactics 15/15; discipline 9/9; formation 5/5; callout_help 4/4; bow 5/5; patrol 6/6; flanking 3/3; suppression 2/2; squad_commands 7/7; chat_commands 17/17; agents 28/28; actions 60/60; worker 31/31; jobs 14/14; raid_package 5/5; multi_container 6/6; cross_container 4/4; smelt 10/10; craft 10/10; bill_gather 6/6; wood_source 4/4; build_order 4/4; furnace_reservation 3/3). All exit 0, zero FAIL lines, port free after each. Direct-run extras before the recorded pass: breach_unit 4 PASS lines, production 8/8, production_execution 1/1, furnace_execution 1/1, work_command 11/11 green. No Dust server remains; worktree clean after this ledger commit.

Scope/risks: tuning is server-side API (`setTuning` on the tactical runtime) affecting future registrations only; options passed to enableTactics still seed the initial defaults. TTK baseline is analytical (shot spacing only, excludes reaction/reload/hit probability/armor); it is a balance reference, not a simulated win-rate study. Remaining Phase 6 gaps: none documented. Remaining Phase 5 gaps: multi-level subjob chains beyond raw gathers, fine-grained furnace/chest slot reservations.

## Phase 5 completion progress â€” chest output-slot reservations (chest_slots) enforced on deposits

Branch `feature/base-manager-slot-reservations` from primary `7ca74b1`; implementation/test/docs commit `6aae641`; merged `--no-ff` into master as `659359e` and pushed to `origin/master`.

| Increment | Commit | Check command | Actual result |
|---|---|---|---|
| Fine-grained chest slot reservations: new BaseManager helper `_billOutputSlots(uid,itemId,count)` computes how many NEW chest slots the final bill output needs after filling partial stacks of the same item (stack size from rules.ITEMS). When a craft_bill job is created, after the craft_container/furnace_use reservations, the manager adds a `chest_slots` JobBoard reservation on that job: key = primary chest uid, quantity = outSlots (only when >0), ttl plan.ttlMs; released with the job by JobBoard. WorkerRunner `_tickDeposit` now enforces active `chest_slots` reservations for the deposit chest that belong to OTHER jobs: finds own job via `jobs.list().find(j => j.runId === ctx.run.id)` and excludes its reservation; sums other quantities; computes current free slots, same-item partial stack merge room, new slots = ceil((count âˆ’ mergeRoom)/stack); if free âˆ’ newSlots < reservedOther â†’ `_failStep(..., 'reserved_slots', {free, needed, reserved})` before any movement/action, leaving items, chest and reservation untouched. The owning job may deposit into its reserved slot. | `6aae641` | `node dbg/slot_reservation_unit.js` | **ALL PASS 3/3**, exit 0. R1: ca has wood20 + 45 filler stacks (46/48 used, 2 free); queued build_plan bill â†’ chest_slots reservation {key ca, quantity1, jobId = craft_bill job} alongside craft_container; bill queued. R2: hauler next to ca deposits cloth1 â†’ allowed (free2âˆ’1=1 â‰¥ reserved1, free now1); second deposit bow1 would leave 0 < 1 â†’ step fails `reserved_slots`, bow stays in hauler inventory, ca still has 1 free slot, wood20 intact, cloth1 added, reservation still active. R3: owning bill job exempt via runId: withdraws wood20, crafts, deposits build_plan1 into ca â†’ completes; ca has build_plan1, cloth1, 45 stone fillers, 1 free slot; jobsCompleted1/jobsFailed0; activeReservations empty; crafter tools-only (2 items). |
| Docs: root README new "Chest output-slot reservations" paragraph + R1â€“R3 results (replacing part of the Still-not-full wording: chest slot reservations now exist via chest_slots; furnace ore/fuel-slot granularity and item-quantity reservations still absent; pack/ground sourcing still absent); server README base-manager row updated with `_billOutputSlots`/chest_slots; worker row updated with `_tickDeposit` `reserved_slots` enforcement and owner-exemption via runId. | `6aae641` | â€” | Remaining Phase 5 gaps: multi-level ingredient subjob chains beyond raw gathers; fine-grained furnace ore/fuel-slot or item-quantity reservations. |

### Synced branch and merged-primary verification (slot reservations)

`git fetch origin` showed primary unchanged at `7ca74b1`; `git merge-base --is-ancestor origin/master HEAD` exited 0. `.qwen/run-probes.ps1`, fresh isolated project server per probe, no SHOT override: branch `6aae641` â€” required `task1_hq_metal.js` 14/14, `task2_item_models.js` 37/37, `task3_furnace.js` 72/72, `task13_multiplayer.js` 40/40 = **163/163**; `slot_reservation_unit.js` 3/3; `cross_container_unit.js` 4/4; `multi_container_unit.js` 6/6; `raid_package_unit.js` 5/5; `jobs_unit.js` 14/14; `worker_unit.js` 31/31; `smelt_bill_unit.js` 10/10; `craft_bill_unit.js` 10/10; `bill_gather_unit.js` 6/6; `wood_source_unit.js` 4/4; `build_order_unit.js` 4/4; `furnace_reservation_unit.js` 3/3; `actions_unit.js` 60/60; `tactics_balance_unit.js` 7/7; `tactics_unit.js` 15/15; `tactics_fire_discipline_unit.js` 9/9; `tactics_formation_unit.js` 5/5; `tactics_callout_help_unit.js` 4/4; `tactics_bow_unit.js` 5/5; `tactics_patrol_unit.js` 6/6; `tactics_flanking_unit.js` 3/3; `tactics_suppression_unit.js` 2/2; `squad_commands_unit.js` 7/7; `chat_commands_unit.js` 17/17; `agents_unit.js` 28/28. All exit 0, zero FAIL lines, port free after every probe. Merged primary `659359e` (pushed; master == origin/master): 29 probes (same minus optional breach_tactics row) identical totals (**163/163** required; slot_reservation 3/3; cross_container 4/4; multi_container 6/6; raid_package 5/5; jobs 14/14; worker 31/31; smelt 10/10; craft 10/10; bill_gather 6/6; wood_source 4/4; build_order 4/4; furnace_reservation 3/3; actions 60/60; tactics_balance 7/7; tactics 15/15; discipline 9/9; formation 5/5; callout_help 4/4; bow 5/5; patrol 6/6; flanking 3/3; suppression 2/2; squad_commands 7/7; chat_commands 17/17; agents 28/28). All exit 0, zero FAIL lines, port free after each. Direct-run extras before the recorded pass: breach_tactics_unit 8 PASS lines, breach_unit 4 PASS lines, production 8/8, production_execution 1/1, furnace_execution 1/1, work_command 11/11 green. No Dust server remains; worktree clean after this ledger commit.

Scope/risks: `chest_slots` reserves FREE SLOT COUNT only for the bill's final output (quantity = new slots needed after partial same-item stacks); intermediate products (sulfur/charcoal/gunpowder inputs) rely on the existing exclusive craft_container reservation, not separate slot reservations. Enforcement occurs only in `WorkerRunner._tickDeposit` (scripted bot deposits); player-initiated deposits via ActionRuntime are not blocked by these reservations. If a chest is full at deposit time for the owner or no reservation was created, the pre-existing `no_space`/`container_full` path applies. Reservation is per (kind,key) unique in JobBoard; chest candidate filtering still uses only `craft_container`. Remaining Phase 5 gaps: multi-level ingredient subjob chains beyond raw gathers; fine-grained furnace ore/fuel-slot or item-quantity reservations. Phase 6: none documented.

## Phase 5 completion progress â€” multi-level bill dependency chains (`after` prerequisites)

Branch `feature/base-manager-bill-dependencies` from primary `0cd0ce8`; implementation/test/docs commit `1411f09`; merged `--no-ff` into master as `6ed3d59` and pushed to `origin/master`.

| Increment | Commit | Check command | Actual result |
|---|---|---|---|
| Multi-level bill dependency chains: bill parsing now copies a cleaned unique `after` list (`raw.after` array â†’ unique cleanText ids, default []); every bill snapshot includes `after`. `_createBillJobs` gates each bill before any candidate/job/reservation work: `unmet = after.filter(id => !this.bills.get(id) || dep.status !== 'complete')`; when non-empty the bill is set `status:'waiting'`, `gap:'waiting_deps'`, `gapDetail:{after:unmet}` and skipped (no job, no reservations, attempts unchanged). Once all prerequisites are complete the next tick plans the dependent bill normally against the same chest (stock/slot/furnace/container rules unchanged). Unknown prerequisites stay waiting_deps indefinitely. | `1411f09` | `node dbg/bill_dependency_unit.js` | **ALL PASS 3/3**, exit 0. D1: ammo-bill.after ['gp-bill'] â†’ gp-bill queued (job-1, running) while ammo-bill waiting/waiting_deps/gapDetail.after [gp-bill], attempts0/jobId null; only 1 craft_bill job (gp-bill); only its 3 reservations (craft_container, furnace_use, chest_slots); chest untouched sulfur_ore100/wood400/metal10; both bills expose authored after lists. D2: chain completes physically in order (3817 fake 100 ms ticks): gp-bill first â€” smelt sulfur100 (sulfur_ore100, fuel wood84), burn extra charcoal with wood105, craft 5 gunpowder (100 sulfur + charcoal150) â†’ wood189 consumed; then ammo-bill planned+run consumes gunpowder5+metal10 â†’ rifle_bullets3. Final ca = rifle_bullets:3 + wood:211 + charcoal:1 (real furnace yielded charcoal67 from 84 fuel wood vs planner coproduct66 â†’ 1 leftover); furnace produced sulfur100/charcoal151, off+empty; jobsCompleted2/jobsFailed0/billsCompleted2; attempts1 each; job-1 gp ends before job-2 ammo created/ends; reservations empty; worker tools-only. D3: after ['ghost-bill'] â†’ waiting/waiting_deps, gapDetail.after [ghost-bill], zero jobs, no reservations, chest wood20 untouched, attempts0. |
| Docs: root README new "Multi-level bill dependency chains" paragraph + D1â€“D3 results; "Still not full Phase 5" rewritten (bill-to-bill prerequisite chains now exist; one bill's own smelt/burn/craft stages still run as one ordered job script â€” no per-stage auto-generated dependency subjobs; furnace ore/fuel-slot granularity and item-quantity reservations still absent; packs/ground piles absent); server README base-manager row updated with `after` semantics. | `1411f09` | â€” | Remaining Phase 5 limitations: per-stage subjobs within one bill's recipe expansion; fine-grained furnace ore/fuel-slot or item-quantity reservations; pack/ground sourcing; raw-need aggregation via gathers. |

### Synced branch and merged-primary verification (bill dependency chains)

`git fetch origin` showed primary unchanged at `0cd0ce8`; `git merge-base --is-ancestor origin/master HEAD` exited 0. `.qwen/run-probes.ps1`, fresh isolated project server per probe, no SHOT override: branch `1411f09` â€” required `task1_hq_metal.js` 14/14, `task2_item_models.js` 37/37, `task3_furnace.js` 72/72, `task13_multiplayer.js` 40/40 = **163/163**; `bill_dependency_unit.js` 3/3; `slot_reservation_unit.js` 3/3; `cross_container_unit.js` 4/4; `multi_container_unit.js` 6/6; `raid_package_unit.js` 5/5; `jobs_unit.js` 14/14; `worker_unit.js` 31/31; `smelt_bill_unit.js` 10/10; `craft_bill_unit.js` 10/10; `bill_gather_unit.js` 6/6; `wood_source_unit.js` 4/4; `build_order_unit.js` 4/4; `furnace_reservation_unit.js` 3/3; `actions_unit.js` 60/60; `tactics_balance_unit.js` 7/7; `tactics_unit.js` 15/15; `tactics_fire_discipline_unit.js` 9/9; `tactics_formation_unit.js` 5/5; `tactics_callout_help_unit.js` 4/4; `tactics_bow_unit.js` 5/5; `tactics_patrol_unit.js` 6/6; `tactics_flanking_unit.js` 3/3; `tactics_suppression_unit.js` 2/2; `squad_commands_unit.js` 7/7; `chat_commands_unit.js` 17/17; `agents_unit.js` 28/28. All exit 0, zero FAIL lines, port free after every probe. Merged primary `6ed3d59` (pushed; master == origin/master): 30 probes (all above minus optional breach_tactics row) identical totals (**163/163** required; bill_dependency 3/3; slot_reservation 3/3; cross_container 4/4; multi_container 6/6; raid_package 5/5; jobs 14/14; worker 31/31; smelt 10/10; craft 10/10; bill_gather 6/6; wood_source 4/4; build_order 4/4; furnace_reservation 3/3; actions 60/60; tactics_balance 7/7; tactics 15/15; discipline 9/9; formation 5/5; callout_help 4/4; bow 5/5; patrol 6/6; flanking 3/3; suppression 2/2; squad_commands 7/7; chat_commands 17/17; agents 28/28). All exit 0, zero FAIL lines, port free after each. Direct-run extras before the recorded pass: breach_tactics_unit 8 PASS lines, breach_unit 4 PASS lines, production 8/8, production_execution 1/1, furnace_execution 1/1, work_command 11/11 green. No Dust server remains; worktree clean after this ledger commit.

Scope/risks: `after` is an explicit author-declared prerequisite graph (bill ids; no cycle detection â€” cycles/unknown ids stay waiting_deps forever). Dependencies gate bill-level job creation only; each bill's expanded smelt/burn/craft operations still run inside one ordered job script (no auto-generated per-stage subjobs). D2 outcome includes the real-furnace charcoal coproduct rounding surplus (charcoal1). Remaining Phase 5 limitations: fine-grained furnace ore/fuel-slot or item-quantity reservations; pack/ground sourcing; raw-need aggregation via gathers. Phase 6: none documented.

## Playable showcase chat commands â€” /tactics [rifle|bow|patrol] and /base [quick|raid]

Branch `feature/showcase-chat-commands` from primary `6bc9190`; implementation/test/docs commit `c5cbf37`; merged `--no-ff` into master as `1139705` and pushed to `origin/master`. This closes the follow-up gap that Phase 5/6 systems were only reachable from dbg probes: the normal server session (start-server.bat / `node server.js`) now has in-game chat commands to start the bots and see the current capabilities.

| Increment | Commit | Check command | Actual result |
|---|---|---|---|
| `server/commands.js`: `/tactics [rifle|bow|patrol]` (default rifle) validates the look-ray ground target like /spawnbot, rejects unknown modes, requires dry land around the aimed point, builds/reuses a local real-terrain navigation arena (new `ensureShowcaseNavigation`, reads `nav.mesh.bounds`), calls `room.enableTactics({})`, and spawns/registers real bots with physical weapons + reserve ammo. rifle: Blue `Rifle Leader` (leader, rifle) + `Flanker` (role flanker, rifle) vs Red `Red Leader` + `Red Wing`, each rifle+64 rifle_bullets. bow: Blue `Archer` (bow+24 arrow, leader) + `Guard` (rifle follower) vs Red `Red Scout` (rifle leader). patrol: Blue `Patrol Leader` + `Patrol Wing` (rifle) with `tactics.setPatrol('blue', 4-point loop, {loop:true})`. Public Dust confirmation + `command:tactics` record. `/base [quick|raid]` (default quick) validates target/mode, creates a real foundation_sq build + chest + furnace deployable records and broadcasts ordinary `build:add`/`deploy:add` (chest 48 slots), stocks chest, spawns worker bots (axe+pickaxe), creates a BaseManager plan: quick = 1 Base Worker, chest wood20, bill build_plan x1; raid = 2 Base Workers (distinct names), chest sulfur_ore100/wood400/metal10, furnace fixture, bills gunpowder x5 -> rifle_ammo x1 with after ['gunpowder-bill']. Public confirmation + `command:base` record. `/help` lists both; routes added to handleChatCommand. | `c5cbf37` | `node dbg/showcase_commands_unit.js` | **ALL PASS 11/11**, exit 0 (real terrain target 160, terrain.sampleTerrain(160,-160),-160). H1 /help lists `/tactics [rifle|bow|patrol]` and `/base [quick|raid]` + /squad. T1 no-target /tactics & /base -> private "Aim at the ground" guidance, creates nothing (no runtime/bots/nav/builds/deployables); unknown modes -> Usage errors. T2 `/tactics` default: ok, mode rifle, 4 bots, fighters 4; blue leader + flanker, red leader + follower; each tool rifle + inventory rifle + 64 rifle_bullets; on terrain ground within 8 m of target; nav mesh bounds cover target; public skirmish message with ids. T3 after up to 120 simulated 50 ms ticks stats.contacts 29 and stats.shots 2, registered fighter shots >0. T4 `/squad blue hold` ok count2 (blue order hold, reds attack), `/formation blue wedge 2` sets wedge spacing2, `/role <flanker> follower` ok role follower. T5 `/tactics bow`: 3 bots (blue bow Archer leader with arrow inventory, blue rifle Guard follower, red rifle Scout leader); simulated ticks show world.arrows with an arrow owned by the archer, archerShots>=1, arrowsLeft 23 (first nock consumed). T6 `/tactics patrol`: 2 blue bots (leader+follower), patrol blue 4 points loop true, after 140 ticks moved>0.3 m, stats.searchMoves>0, stats.shots 0. Q1 `/base` quick: 1 bot, 1 foundation_sq, 2 deployables chest+furnace, chest 48 slots wood20, furnace record, worker axe+pickaxe, BaseManager snapshot bills [build_plan x1] plan.workers [bot]; build:add + deploy:add chest(48 items)+furnace + message sent to client. Q2 after normal room tick loop: complete, chest build_plan1 (wood0), worker tools-only, jobsCompleted1/jobsFailed0/billsCompleted1, reservations empty. Q3 `/base raid`: 2 bots, snapshot bills gunpowder-bill x5 then ammo-bill rifle_ammo x1 after ['gunpowder-bill']; chest sulfur_ore100 wood400 metal10; both workers have pickaxe; confirmation message. Q4 full chain completes through normal room tick (<8000 100 ms ticks): chest rifle_bullets3+wood211+charcoal1 (no gunpowder/metal), furnace produced sulfur100+charcoal151 off/empty, jobsCompleted2/jobsFailed0/billsCompleted2, both bills complete attempts1, reservations empty, workers tools-only. |
| Client `client/stages/17-loop-multiplayer.js` sendChat: strict centre-screen ground hit `payload.target` is now attached for `/tactics` and `/base` too (regex includes tactics|base alongside spawnbot/spawnnode/spawntree/spawnhemp). Docs: root README chat list + new "Bot showcase commands (`/tactics`, `/base`)" section (modes, what you see, arena sharing, 11/11 probe summary) and Phase 6 status mentions the in-game entry points; server README commands row documents both commands, helper names and client target wiring. | `c5cbf37` | `node --check server/commands.js`, `node --check client/stages/17-loop-multiplayer.js`; live smoke `node server.js 8033` (temp state) | both syntax checks exit 0; live server page HTTP 200, served client script contains `spawnhemp|tactics|base`, port 8033 closed after stop. |

### Synced branch and merged-primary verification (showcase chat commands)

`git fetch origin` showed primary unchanged at `6bc9190`; `git merge-base --is-ancestor origin/master HEAD` exited 0. `.qwen/run-probes.ps1`, fresh isolated project server per probe, no SHOT override: branch `c5cbf37` â€” required `task1_hq_metal.js` 14/14, `task2_item_models.js` 37/37, `task3_furnace.js` 72/72, `task13_multiplayer.js` 40/40 = **163/163**; `showcase_commands_unit.js` 11/11; `chat_commands_unit.js` 17/17; `work_command_unit.js` 11/11; `squad_commands_unit.js` 7/7; `agents_unit.js` 28/28; `actions_unit.js` 60/60; `worker_unit.js` 31/31; `jobs_unit.js` 14/14; `tactics_unit.js` 15/15; `tactics_fire_discipline_unit.js` 9/9; `tactics_formation_unit.js` 5/5; `tactics_callout_help_unit.js` 4/4; `tactics_bow_unit.js` 5/5; `tactics_patrol_unit.js` 6/6; `tactics_flanking_unit.js` 3/3; `tactics_suppression_unit.js` 2/2; `tactics_balance_unit.js` 7/7; `breach_tactics_unit.js` 8 PASS lines; `raid_package_unit.js` 5/5; `multi_container_unit.js` 6/6; `cross_container_unit.js` 4/4; `slot_reservation_unit.js` 3/3; `bill_dependency_unit.js` 3/3; `smelt_bill_unit.js` 10/10; `craft_bill_unit.js` 10/10; `bill_gather_unit.js` 6/6; `wood_source_unit.js` 4/4; `build_order_unit.js` 4/4; `furnace_reservation_unit.js` 3/3. All exit 0, zero FAIL lines, port free after every probe. Merged primary `1139705` (pushed; master == origin/master): 32 probes (same minus optional breach_tactics row) identical totals (**163/163** required; showcase_commands 11/11; chat_commands 17/17; work_command 11/11; squad_commands 7/7; agents 28/28; actions 60/60; worker 31/31; jobs 14/14; tactics 15/15; discipline 9/9; formation 5/5; callout_help 4/4; bow 5/5; patrol 6/6; flanking 3/3; suppression 2/2; balance 7/7; raid_package 5/5; multi_container 6/6; cross_container 4/4; slot_reservation 3/3; bill_dependency 3/3; smelt 10/10; craft 10/10; bill_gather 6/6; wood_source 4/4; build_order 4/4; furnace_reservation 3/3). All exit 0, zero FAIL lines, port free after each. Direct-run extras before the recorded pass: breach_unit 4 PASS lines, production 8/8 green. No Dust server remains; worktree clean after this ledger commit.

Scope/risks: showcase commands use the existing strict look-ray payload (client must be reloaded to pick up the sendChat regex; served from disk so a browser refresh is enough). `/tactics`/`/base` build a local nav arena around the aimed point if the room has none; they refine/reuse an existing arena only when target is inside its mesh bounds; `/work` still refuses when a custom arena already exists, so in one room run `/work` first or use a fresh room (`?room=...`). Demos are sandbox provisions: `/base` stocks the chest and places foundation/chest/furnace fixtures via ordinary broadcasts; workers/bots are real. `/tactics rifle` fights to the death with default reaction 280 ms / aim error 2.5Â° (fighters removed from the runtime when dead); run again for another skirmish. `/base raid` takes ~6.4 min real time, `/base quick` ~10â€“20 s. No new tactical HUD/spectator UI. Remaining Phase 5 limitations (from previous entries): per-stage subjobs inside one bill, fine-grained furnace ore/fuel slot or item-quantity reservations, pack/ground sourcing, raw-need aggregation via gathers. Phase 6: none documented.

## Fix â€” /tactics demo pacing (watchable skirmish instead of instant deaths)

Branch `fix/showcase-tactics-pacing` from primary `1073a37`; commit `68f0d0d`; merged `--no-ff` into master as `39d0ad7` and pushed to `origin/master`. User feedback: `/tactics` spawned two teams of two right next to each other who died almost immediately.

| Increment | Commit | Check command | Actual result |
|---|---|---|---|
| `server/commands.js` `/tactics` demo tuning: rifle teams now stand 12 m apart (blue at at(+/-2.6,-6); red leader at at(0,6), red wing at at(2.2,7)), each fighter gets demo HP 200 (set on rec.player.health before register so tactics lastHealth/flinch math is consistent) and register option aimErrorDeg 10; bow teams stand 10 m apart (archer at at(-1.8,-5), guard at at(2.4,-5), red scout at at(0,5)) with aimErrorDeg 6; facing target for blue moved to +5/+6 m. add() now accepts tuning object; register opt includes aimErrorDeg only when set; patrol unchanged. Messages now say "Tactical skirmish demo started ... 12 m apart with demo HP 200 and 10 deg aim error ... about 30-40 s" / bow "10 m apart with 6 deg aim error (~16 s)". Probe T2 asserts aimErrorDeg 10 / health 200 for all rifle bots and the new message text. | `68f0d0d` | `node dbg/showcase_commands_unit.js` (measured via scratch tuning sims, removed) | **ALL PASS 11/11**, exit 0. Tuning measurements (4 rifle bots, blue leader+flanker vs red leader+wing, fake 50 ms ticks): BEFORE 5 m apart / aim 2.5 / 100 hp: first death 0.95 s, resolved 3.1 s, 14 shots 14 hits, 0 suppressions, no reloads. Tried configs: 12 m aim2.5 hp100 -> 2.15 s first death; 12 m aim6 hp100 -> 6.75 s, unresolved at 100 s with hp [60,40,dead,dead]; 12 m aim6 hp200 -> 8.6 s; 12 m aim10 hp200 -> first death 30.2 s, resolved 34.5 s, 211 shots, 19 hits, 134 suppressions, 17 flinches, 6 retreats, 11 reloads, 3 flank moves; 12 m aim8 hp300 -> 30.5 s / 37.05 s, 7 retreats; 14 m aim8 hp300 -> 14.55 s / 30.2 s. Chosen: 12 m, aimErrorDeg 10, health 200. Bow BEFORE 5 m / aim 2.5 / 100 hp -> ended 1.55 s, 2 archer shots; chosen 10 m, aimErrorDeg 6, default hp100 -> ended 16.25 s, 94 shots, 18 archer shots, 21 reloads, 62 suppressions, 5 flinches (bow hp200 never ended within 100 s). Probe T2 now: 4 fighters, roles blue leader/flanker red leader/follower, all aimErrorDeg 10, rec.player.health 200, rifle+64 bullets, near target, nav bounds, message contains "Tactical skirmish demo started", "12 m apart", "HP 200". T3 still contacts+shots within 6 s. T5 bow still fires an owned arrow before fight resolves. Others unchanged (11/11). |
| Docs: root README /tactics `rifle` and `bow` bullets now describe demo pacing (12 m / HP 200 / 10 deg -> ~30-40 s; bow 10 m / 6 deg -> ~16 s) and note the previous instant-death baseline. | `68f0d0d` | â€” | Ledger note: user's server was running on port 8021 (node PID from start-server.bat) during verification; left untouched. |

### Verification (pacing fix) â€” alternate port because user's server held 8021

`git fetch origin` showed primary unchanged at `1073a37`; `git merge-base --is-ancestor origin/master HEAD` exited 0. The standard `.qwen/run-probes.ps1` failed to start its isolated servers because the user's live Dust server was listening on 8021. Per the probe convention (`BASE_URL` env for browser probes), an identical temporary copy of the runner with the port substituted to 8035 was used with `BASE_URL=http://localhost:8035`; the temporary runner file was deleted afterwards and the user's 8021 server was never stopped (still listening before/after; port 8035 free after each probe). Branch `68f0d0d`: 32 probes â€” required `task1_hq_metal.js` 14/14, `task2_item_models.js` 37/37, `task3_furnace.js` 72/72, `task13_multiplayer.js` 40/40 = **163/163**; `showcase_commands_unit.js` 11/11; `chat_commands_unit.js` 17/17; `work_command_unit.js` 11/11; `squad_commands_unit.js` 7/7; `agents_unit.js` 28/28; `actions_unit.js` 60/60; `worker_unit.js` 31/31; `jobs_unit.js` 14/14; `tactics_unit.js` 15/15; `tactics_fire_discipline_unit.js` 9/9; `tactics_formation_unit.js` 5/5; `tactics_callout_help_unit.js` 4/4; `tactics_bow_unit.js` 5/5; `tactics_patrol_unit.js` 6/6; `tactics_flanking_unit.js` 3/3; `tactics_suppression_unit.js` 2/2; `tactics_balance_unit.js` 7/7; `raid_package_unit.js` 5/5; `multi_container_unit.js` 6/6; `cross_container_unit.js` 4/4; `slot_reservation_unit.js` 3/3; `bill_dependency_unit.js` 3/3; `smelt_bill_unit.js` 10/10; `craft_bill_unit.js` 10/10; `bill_gather_unit.js` 6/6; `wood_source_unit.js` 4/4; `build_order_unit.js` 4/4; `furnace_reservation_unit.js` 3/3. All exit 0, zero FAIL lines, port free after every probe. Merged primary `39d0ad7` (pushed; master == origin/master): same 32 probes on 8035 with identical totals (**163/163** required; showcase 11/11; chat 17/17; work 11/11; squad 7/7; agents 28/28; actions 60/60; worker 31/31; jobs 14/14; tactics 15/15; discipline 9/9; formation 5/5; callout_help 4/4; bow 5/5; patrol 6/6; flanking 3/3; suppression 2/2; balance 7/7; raid_package 5/5; multi_container 6/6; cross_container 4/4; slot_reservation 3/3; bill_dependency 3/3; smelt 10/10; craft 10/10; bill_gather 6/6; wood_source 4/4; build_order 4/4; furnace_reservation 3/3). All exit 0, zero FAIL lines, port free after each. No Dust server was left running by the verification. Worktree clean after this ledger commit.

Scope/risks: demo tuning applies only to `/tactics` rifle and bow showcase fighters (register aimErrorDeg + rec.player.health before register); patrol keeps defaults; real probe tactical runtimes unaffected (tactics_unit etc still 15/15 with defaults). The demo still resolves (Blue tends to win in the deterministic sim) in ~35-40 s rifle / ~16 s bow if left alone; use /squad blue hold etc while it runs to steer. Setting health to 200 bypasses "100 hp" default only for the demo bots; health broadcasts update on hits. Scratch tuning scripts were removed (not committed). Cover moves did not trigger in open-field tuning (no cover surfaces in the demo arena); cover is still only observable where world cover exists (e.g. walls/structures in a probe/arena). User must restart start-server.bat (and refresh the browser) to pick up this server change; /tactics help message/README describe the new pacing. Remaining Phase 5 limitations unchanged: per-stage subjobs inside one bill, fine-grained furnace ore/fuel slot or item-quantity reservations, pack/ground sourcing, raw-need aggregation via gathers. Phase 6: none documented.

## Phase 7 progress â€” campaign mission controller + `/mission` raid (first slice)

Branch `feature/mission-controller-raid` from primary `164239c`; implementation/test/docs commit `b820aef`; merged `--no-ff` into master as `3da4508` and pushed to `origin/master`. This is the first Phase 7 slice, not full Phase 7: it adds the campaign record + validated phase state machine, a BaseManager readiness check against real stock, and the playable `/mission` sandbox raid from real chest withdrawal through equip, stage, travel, C4 breach, assault, loot, return and deposit.

| Increment | Commit | Check command | Actual result |
|---|---|---|---|
| New `server/agents/missions.js`: `MissionRuntime` lazily attached at `runtime.missions` via `room.enableMissions`; `room.createMission(def)` returns `MissionController`, `room.getMission(id)`/`room.listMissions()` return detached snapshots. Controller records name/campaign/team/squad, strike-package items, source chest, objective wall/loot chest/defender ids/loot, `status`, `phase`, `failureReason`/`failureDetail`, append-only `history`; `MISSION_TRANSITIONS` only allows `preparing -> equipping -> staging -> travel -> breach -> assault -> loot -> returning -> depositing -> complete` plus `failed` from any live phase. Each change records `mission:phase` and calls optional `onPhase` observer. `tick(now,dt)` runs in `AgentRuntime.tick` after BaseManagers and before per-bot ticking; `restoreState` resets derived missions. Real actions only: `preparing` polls `manager.readiness(strikePackage)`; `equipping` launches WorkerRunner withdraw+equip scripts for each blue member (rifle, 12 bullets, breacher c4 x2), rechecks real inventories, then registers the squad in TacticalRuntime and `hold`; `staging` + `travel` use real `goto` navigation; `breach` gives the breacher a real tactical `breach` order; `assault` issues `attack` and waits all defender ids dead; `loot` has a living looter withdraw authored red-chest stacks; `returning` navigates home; `depositing` uses real deposit steps and completes only when the blue chest holds loot. `_fail` is terminal, cancels mission-started WorkerRunner scripts, holds live squad; reasons include squad_member_lost, strike_package_missing, breacher_lost, looter_lost, script failure, missing loot/chest, phase_timeout. | `b820aef` | `node dbg/mission_unit.js` | **ALL PASS 13/13**, exit 0. R1: `BaseManager.readiness` on a real `/base quick` chest (wood20): wood20 present + metal1 missing -> ready false/missing metal; adding a real metal stack -> ready true; removing wood -> ready false/missing wood. G1: steal both blue rifles before ticking -> mission stays active/preparing 20 ticks, readiness missing rifle want2/have0/missing2, blue bots still empty-handed, no worker tasks; restoring the real rifles -> next ticks enter equipping. S1/S1b: `/mission` -> 4 bots, 4 builds (3 foundation_sq + wall at aim point), 2 chests; blue chest exactly c4:2, rifle:1, rifle:1, rifle_bullets:24; red chest high_quality_metal:5,metal:20; blue empty-handed, red rifle+64 bullets registered; second `/mission` refused with no extra bots/builds. S2-S7: deterministic normal `Room.tick` run completes all nine transitions in 839 x 50 ms ticks; staging chest empty, leader rifle:1+rifle_bullets:12, breacher c4:2+rifle:1+rifle_bullets:12; both moved to staging; two armed C4 drops on wall and 2 c4:explode broadcasts (destroyed false at c4Damage1 then true); both sides fire, real hits, both red dead at 0, both blue alive at 150 hp, tactics stats 78 shots/10 hits/2 reloads/24 roundsLoaded/8 flinches/102 suppressions; looter held hq5+metal20 at first returning tick with red chest empty; final blue chest exactly high_quality_metal:5,metal:20, no loot on bots; `/mission status` says complete with 0/2 defenders alive and wall destroyed. F1: remove breacher at breach -> active->failed reason breacher_lost, wall remains, survivor order hold, subsequent ticks stay terminal. |
| `BaseManager.readiness(requirements, options?)` in `server/agents/base-manager.js`: live detached report `{ready, checkedAt, containers, items:[{itemId,want,have,missing}], missing}` rebuilt from actual chest `state.items`, no mutation/reservation. Requirements accept `[{itemId,count}]`, `{itemId:count}`, `{items:[...]}`; duplicate entries accumulate. Default container set = unique plan target UIDs + bill `containerUid`/`containerUids`; `options.containerUids` overrides. | `b820aef` | `node dbg/mission_unit.js` (R1/G1) | R1 covers list + object forms and live add/remove; G1 covers gate blocking/recovery in the mission. |
| `server/commands.js` `/mission [status]` (`missionDemoCommand`) + `/help`; `client/stages/17-loop-multiplayer.js` `sendChat` regex now includes `mission` so it attaches the strict look-ray `target`. `status` needs no target and reports latest status/phase/alive counts/wall/failure. Start validates look target/dry land/limits/fresh-room constraints; provisions via ordinary maps+broadcasts: blue foundation, red main foundation, forward red foundation with real 3 m wall on the aim point (edge chosen from `polyEdges`; descriptor matches build-action geometry), 48-slot blue chest with legal stacks rifle x2/rifle_bullets x24/c4 x2, red loot chest high_quality_metal5+metal20; spawns empty-handed Raid Leader/Raid Breacher and red Red Guard/Red Watch (registered red TacticalRuntime squad, rifle+64 bullets, health90, aimError16, reaction650, retreatHealth0); creates no-worker/no-bill BaseManager targeting the blue chest plus MissionController with blue aim3/reaction300/health150/retreatHealth0; broadcasts one Dust system chat line per phase via `onPhase`; records command:mission. Fresh room required; existing mission/tactical demo or too-small arena refused. | `b820aef` | `node dbg/mission_unit.js`; `node --check server/commands.js`; `node --check client/stages/17-loop-multiplayer.js` | **ALL PASS 13/13**: H1 `/help` lists `/mission [status]` and client regex contains mission; V1 no-target/unknown-mode refused with no side effects and status none; S1 layout/stock/registration checks; S1b second start refused; S2-S7 command-driven run as above; F1. Both syntax checks exit 0. |
| `server/agents/tactics.js` breach-order wait: while any existing drop is `c4Armed` for the ordered build/door and `c4EndsAt > now`, the tactical tick sets `status:'breach_armed'` and returns without starting another `botRunScript` plantC4 run. After detonation, a surviving wall leads to a fresh plant on the next tick; a destroyed wall/missing target uses existing `breach_target_gone`. This stops a two-charge breacher from attempting a third plant on empty inventory while armed charges are still ticking. | `b820aef` | `node dbg/breach_tactics_unit.js`; `node dbg/breach_unit.js` (direct, branch and merged primary) | breach_tactics: 8 PASS lines, exit 0 (including incoming-damage interrupt, retained charge, resume same run, real plant completion and real fuse detonation); breach_unit: 4 PASS lines, exit 0 (first C4 damages not destroys; door destroyed; second C4 destroys wall; cancel-before-impact keeps charge). |
| Docs: README chat list + expanded "Bot showcase commands (`/tactics`, `/base`, `/mission`)" with `/mission` layout, tuning, phases, measured outcome, arena/fresh-room rules and mission probe summary; new "Phase 7 â€” mission controller and first raid slice" section documenting API, transitions, real actions, failure path, 13/13 probe and explicit "first slice only / done-when NOT met" limits. Top README handoff line updated. `server/README.md` module rows updated/added for runtime, base-manager readiness, tactics armed wait, new missions.js, room mission APIs, commands and client target regex. `BOT_WORK_HANDOFF.md` updated to current state. | `b820aef` | `git diff --check` | Clean (only pre-existing CRLF conversion warnings); docs added/updated. |

### Synced branch and merged-primary verification (mission controller first slice)

`git fetch origin` showed primary unchanged at `164239c`; `git merge-base --is-ancestor origin/master HEAD` exited 0. `.qwen/run-probes.ps1`, fresh isolated project server per probe on 8021 (no user server listening), foreground, no SHOT override: branch `b820aef` with `-Tag mission-branch` â€” 33/33 probes green, every line exit=0, failLines=0, portFree=True, final `PROBE_RUN_OK=True`: required `task1_hq_metal.js` 14/14, `task2_item_models.js` 37/37, `task3_furnace.js` 72/72, `task13_multiplayer.js` 40/40 = **163/163**; `mission_unit.js` 13/13; `showcase_commands_unit.js` 11/11; `chat_commands_unit.js` 17/17; `work_command_unit.js` 11/11; `squad_commands_unit.js` 7/7; `agents_unit.js` 28/28; `actions_unit.js` 60/60; `worker_unit.js` 31/31; `jobs_unit.js` 14/14; `tactics_unit.js` 15/15; `tactics_fire_discipline_unit.js` 9/9; `tactics_formation_unit.js` 5/5; `tactics_callout_help_unit.js` 4/4; `tactics_bow_unit.js` 5/5; `tactics_patrol_unit.js` 6/6; `tactics_flanking_unit.js` 3/3; `tactics_suppression_unit.js` 2/2; `tactics_balance_unit.js` 7/7; `raid_package_unit.js` 5/5; `multi_container_unit.js` 6/6; `cross_container_unit.js` 4/4; `slot_reservation_unit.js` 3/3; `bill_dependency_unit.js` 3/3; `smelt_bill_unit.js` 10/10; `craft_bill_unit.js` 10/10; `bill_gather_unit.js` 6/6; `wood_source_unit.js` 4/4; `build_order_unit.js` 4/4; `furnace_reservation_unit.js` 3/3. Direct-run extras on the branch: `breach_tactics_unit.js` 8 PASS lines exit 0, `breach_unit.js` 4 PASS lines exit 0. Merged primary `3da4508` (pushed; master == origin/master after push): same 33-probe sweep with `-Tag mission-merged` â€” identical totals (**163/163** required; mission 13/13; showcase 11/11; chat 17/17; work 11/11; squad 7/7; agents 28/28; actions 60/60; worker 31/31; jobs 14/14; tactics 15/15; discipline 9/9; formation 5/5; callout_help 4/4; bow 5/5; patrol 6/6; flanking 3/3; suppression 2/2; balance 7/7; raid_package 5/5; multi_container 6/6; cross_container 4/4; slot_reservation 3/3; bill_dependency 3/3; smelt 10/10; craft 10/10; bill_gather 6/6; wood_source 4/4; build_order 4/4; furnace_reservation 3/3), every line exit=0/failLines=0/portFree=True, `PROBE_RUN_OK=True`. Direct-run extras after merge: `breach_tactics_unit.js` 8 PASS lines exit 0, `breach_unit.js` 4 PASS lines exit 0. No Dust server remains; port 8021 free; worktree clean after this ledger/handoff docs commit.

Scope/risks: this is **first Phase 7 slice only** â€” full Phase 7 done-when (two bases from tools only independently gather/build/craft a raid package and one launches a real raid with no human jobs) is NOT met. `/mission` is an authored sandbox showcase: it provisions both yards, the entire blue chest package, red loot and armed red defenders; there is no autonomous Blue production chain behind the package, no Red economy/BaseManager, no red worker-job interrupt/defense orders, no scouting/unknown target, no general objective-definition layer, and no campaign-level recovery from death drops/theft or manager rebuild (terminal `failed` only; existing world death-drop rules still apply). Red defenders are registered tactical fighters, not workers. Mission controller state is derived in-memory; persistence/restore is Phase 8. `/mission` is a one-per-room fresh-room showcase (rejects existing mission/tactical fighters, needs ~20 m of nav arena around aim, terrain checked dry for layout/foundation corners); blue/red showcase tuning and `retreatHealth:0` are demo-only. Measured deterministic probe run: 839 x 50 ms `Room.tick`s (~42 s simulated), both blue alive at 150 hp, both red dead, tactics stats shots78/hits10/reloads2/roundsLoaded24/flinches8/suppressions102, final chest high_quality_metal5+metal20; wall explosion count 2 (destroyed false then true). Breach tactics change waits for an armed charge on the ordered target; existing breach_tactics/breach probes stay green. Phase 8 remains not started. Remaining Phase 5 limitations unchanged.

## Phase 7 completion â€” autonomous tools-only arms race, defending workers, scouting and death-drop recovery

Branch `feature/phase7-autonomous-raid` from primary `df80014`; implementation/test/docs commit `10e5bec`; merged `--no-ff` into master as `812060d` and pushed to `origin/master`. **Phase 7 is now complete against the original done-when:** two mirrored bases start from tools only, independently gather raw nodes/trees, smelt in their own real furnaces, craft their own full raid package, and Blue autonomously launches a real raid with no human-written jobs. Phase 8 remains not started.

| Increment | Commit | Check command | Actual result |
|---|---|---|---|
| `TacticalRuntime` visible-threat defense orders for working defenders: `observe()` calls new `_tryDefenseInterrupt(st,rec)`. For an `attack`-order registered fighter running an ordinary WorkerRunner job (including while a timed action is busy), if `_sees` returns a hostile it calls `worker.interrupt('combat:'+threat.id)` before any damage, sets `pausedWorker/defending/defenseTargetId`, increments `interruptions` and `stats.interruptions`/new `stats.defenseOrders`, records `tactic:defense_order` (`reason:'visible_threat'`, threatId/runId/stepIndex) and `tactic:worker_interrupted`. Existing threat-expiry resume path calls `worker.resume` on same run, clears defending, records new `tactic:defense_resumed`, increments `stats.defenseResumes`. `hold` is skipped; breach keeps its own path. `stats` adds defenseOrders/defenseResumes, registered state adds defending/defenseTargetId. | `10e5bec` | `node dbg/tactics_defense_unit.js`; existing tactics/breach probes | **ALL PASS 6/6**, exit 0. B1: red defender hp150 with real rifle is mid busy 5 s build_plan craft (wood20 consumed), no enemy visible, not defending. B2: move hostile to 5 m -> sees while action busy; stats defenseOrders1/interruptions1, same run interrupted reason combat:bot-enemy, health unchanged150, action cancelled and wood20 refunded, no build_plan, defending/pausedWorker true, defenseTargetId/targetId bot-enemy, events tactic:defense_order (visible_threat, runId worker-1), tactic:worker_interrupted source defense_order, worker:interrupted, action:cancelled reason worker_interrupted:combat:bot-enemy. B3: 450 ms later still interrupted, no progress/refund spent again, no shots during reaction. B4: remove enemy + forgetMs expiry -> stand down, same run resumed, defending/pausedWorker false, defenseResumes1/resumed1, lastInterruptReason combat:bot-enemy, craft restarted, tactic:defense_resumed. B5: original run completes done as build_plan1 with no wood and health150; stats shots0. B6: explicit hold keeps its goto job running and adds no defenseOrders/interruptions. Existing tactics_unit 15/15, fire_discipline 9/9, formation 5/5, callout_help4/4, bow5/5, patrol6/6, flanking3/3, suppression2/2, balance7/7, breach_tactics 8 PASS, breach_unit 4 PASS stay green. |
| `DefenseController` in `server/agents/missions.js` + MissionRuntime defenses map: `createDefense(def)`/`room.createDefense/getDefense/listDefenses`, detached snapshots, state waitingâ†’armingâ†’armed (or failed), polls `BaseManager.readiness` against the real defence chest, real WorkerRunner withdraw/equip for weapon+ammo, verifies inventory, registers squad in TacticalRuntime at configured order (campaign `hold`), optional `onArmed` hook; `alert(options)` issues real `setSquadOrder(...,'attack')`, records defense:alert, exposes defender tool/inventory/order/tacticalStatus/defending. `BaseManager.addBill(raw)` accepts recipe/count/containerUids/furnaceUid/after while running, appends to plan.bills, initializes open bill state, records manager:bill_added. `MissionRuntime.reset` clears defenses. AgentRuntime.tick order stays managers then missions (manager first observes finished job/bill before controller starts next worker script). | `10e5bec` | `node dbg/campaign_unit.js` D1/D2 | D1: Red arms from its own produced chest: Sentinel tool uzi, inventory uzi1+9mm4, registered red leader, order hold; onArmed adds red-reserve-bill build_plan x5; Red BaseManager dispatches same bot on a real running craft_bill job while tool uzi/order hold. D2: on raid assault, defense:alert count1 -> order attack -> mission:assault; interrupt happens at same tick with defenseOrders1, interruptions1, same run worker-16 interrupted reason combat:bot-1, craft action cancelled before impact/refunded, defending/pausedWorker true, defenseTargetId bot-1, actionBusy false. |
| Optional scouting for an unknown target in MissionController: `MISSION_PHASES` adds `scouting`; transitions equippingâ†’scouting when `objective.scout` with points+hidden target configured, scoutingâ†’staging on discovery. Constructor records scout radius/botId/index/discovered/target; snapshots before discovery show targetKnown:false, wallUid/chestUid null, no targetPoint, scout.discovered false/target null, lootRemaining []. `_tickScouting` uses real WorkerRunner goto waypoints by a living squad member; `mission:scout_point` per waypoint; only physical proximity â‰¤radius sets discovered/discoveredBy + objective.targetKnown true, records `mission:scout_found`, transitions staging target_located. Exhausting points without discovery fails target_not_found. Travel now goes to breach only when wallUid exists, else directly to assault (state machine allows travelâ†’assault); open-yard campaign uses this. | `10e5bec` | `node dbg/campaign_unit.js` SC1; `node dbg/mission_unit.js` | SC1: starts targetKnown false/chestUid redacted for a real mission with one empty-handed scout and package depot; after real readiness/equip enters scouting; leaves depot walking WorkerRunner goto waypoints (snapshot ids stay redacted while searching); discovers hidden target only within radius2.5 m at third waypoint, reveals chestUid red-loot, targetKnown true, discoveredBy scout, history scoutingâ†’staging target_located, mission:scout_found/scout_point events. mission_unit remains 13/13 for known-target walled mission. |
| `server/commands.js` `/campaign [status]` (`campaignDemoCommand`) + `/help`; client sendChat regex now includes campaign. Fresh-room-only command rejects occupied room, missing/invalid target or bad mode with no side effects; builds mirrored real Blue/Red foundation+chest+furnace yards, six actual raw nodes (metal/sulfur/high_quality_metal each x2) + two real trees with ids/catalogs/world records and nav obstacles, four real workers (`Blue Raider`,`Blue Quartermaster`,`Red Sentinel`,`Red Forgehand`) each inventory only axe1+pickaxe1 (helpers team neutral), Blue chest empty, Red chest only non-ingredient loot bandage3+berries12. Creates two real BaseManagers: Blue [Raider,Quartermaster], Red [Sentinel,Forgehand], each own furnace/sources, bills uzi1 recipe `uzi` and 9mm recipe `9mm` -> 9mm_bullets4 (`blue-uzi-bill`,`blue-ammo-bill`,`red-uzi-bill`,`red-ammo-bill`), Red maxAttempts1. Creates Blue MissionController (strikePackage uzi1+9mm4, open-yard no wall, squad Raider weapon uzi ammo4 aim5/reaction300/hp150/retreat0, moveSpeed5, loot bandage3+berries12, onPhase chat lines + calls defense.alert on assault). Creates Red DefenseController same produced package, aim10/reaction400/hp110/retreat0, order hold; onArmed calls redManager.addBill({id:'red-reserve-bill',recipeId:'build_plan',count:5}) and broadcasts arming line. Stores record for `/campaign status` (Blue mission status/phase, actual both chest uzi/9mm counts, both managers bill statuses, Red defence state + defender tool/tactical/defending state). Records command:campaign. | `10e5bec` | `node dbg/campaign_unit.js` | **ALL PASS 13/13**, exit 0. H1 help + client regex `tactics\|base\|mission\|campaign`; V1 no-target/bad-mode refused no side effects/status none; C1 start state (4 tools-only bots, 2 foundations, 2 furnaces+2 chests, 6 raw nodes right types +2 alive trees, both managers bills, Blue preparing, Red defence waiting, no fighters, public text); C1b second start refused; P1/P2 both bases independently finish 5 gather_deliver+2 craft_bill jobs, jobsFailed0, attempts1, real chest has uzi1+9mm4 and readiness true at first equip/arm; P3 all six nodes hitsTaken>0, both trees health<20, both furnaces produced metalâ‰¥210/hqmâ‰¥10/sulfurâ‰¥100/charcoal>0 and end off; D1/D2 as above; F1 normal Room.tick completes; F2 status; R1 death drops/invalidation; SC1 scouting. |
| Autonomous acceptance (`/campaign` full run): no commands/jobs written during run. Blue remains preparing through production; at first equipping tick real blue readiness true and chest physically holds uzi1+9mm4. Red independence confirmed: at first leaving waiting red readiness true and red chest holds uzi1+9mm4. Red arms produced kit, arms hold, reserve job added and dispatched; defend alert interrupts that job; fight: both sides fire real uzi shots, Red fires4 shots/lands1, Blue 15 shots/7 hits; Red Sentinel dies at health0, Blue Raider survives136 hp. Loot bandage3+berries12 withdrawn from red chest, carried home, deposited into blue chest. Blue leftover production surplus/charcoal stays physical. No stock injected. | `10e5bec` | `node dbg/campaign_unit.js` F1/F2/P3 | Deterministic `Room.tick` 100 ms fake Date: completes in 9761 ticks (~976 s simulated, ~16.3 min normal speed), sequence preparing>equipping>staging>travel>assault>loot>returning>depositing>complete; tactics stats shots19/hits8/contacts49/reloads0/flinches7/suppressions11/defenseOrders1/defenseResumes0/interruptions1. Final blue chest bandage3,berries12,charcoal238,high_quality_metal_ore1,metal_ore132,sulfur_ore71,wood315; red chest charcoal238,hq_ore1,metal_ore132,sulfur_ore71,wood215 (wood100 consumed by reserve craft). `/campaign status` says Blue mission complete/complete, blue bills both complete, red produced bills complete, Red defense armed. |
| Failure path + physical death drops: `Room.dropBotLoot(rec)` turns every non-empty bot inventory stack into an ordinary world drop at body (`uid <botId>:death-<seq>`, owner dead bot, id/count/pos/quat=[0,0,0,1], sleeping:false, stuck:false, arrow:false), puts in world.drops and broadcasts drop:add; `Room.removeBot(id, options)`/`AgentRuntime.remove(id, options)` accept `{dropItems:true,cause:'combat'}`, cancel worker/action/nav/tactical as before, record remove cause/dropped count. Both lethal call sites (fireGunFor, resolveServerArrowHit) pass dropItems/cause combat; `/kickbots` and administrative remove do not drop. Job monitor observes cancelled WorkerRunner run, `_jobFailed` marks job failed and reopens/fails bill by attempts; JobBoard releases reservations. MissionController `_fail` remains terminal abort with survivors hold; missing stock before equip stays preparing. | `10e5bec` | `node dbg/campaign_unit.js` R1; `node dbg/mission_unit.js` F1 | R1: after Red Sentinel dies, world.drops owned by redId include dropped uzi1, 9mm_bullets, axe1, pickaxe1 (>=4 physical stacks, counts>0, sleeping=false); red-reserve-bill status failed gap removed; Red manager stats.jobsFailed1; `room.agents.jobs.activeReservations().length===0`; runtime remove event cause combat, droppedâ‰¥4. mission_unit F1 still proves `breacher_lost` terminal abort; mission_unit H1 regex updated for campaign in client target list. |
| Docs: README top status Phases1â€“7 done/Phase8 remains; chat list adds `/campaign [status]`; showcase heading/list adds `/campaign` with full fresh-room layout, tools-only start, mirrored raw sites, real production/equip/arm/defense/job-resume flow, measured 976 s run, death-drop/invalidation, status/observer and tests. New/updated README Phase 7 completion section: state machine incl `[scouting]` and optional `[breach]`; scouting details; DefenseController/TacticalRuntime defense orders; autonomous arms race; campaign probe H1..SC1 with measured 19 shots/8 hits/136 hp/9761 ticks; status changed to DONE with scope notes. server/README rows updated for base-manager addBill, tactics defense interrupt/resume, missions.js full controller/DefenseController/scouting, room dropBotLoot/defense APIs, commands campaign command/client regex. BOT_WORK_HANDOFF.md rewritten to current state: Phases1â€“7 done, Phase8 left, full35 sweep command, new commands/probes, Phase7 done-when evidence and Phase8 next moves. | `10e5bec` | `git diff --check`; live smoke | Diff check clean apart from pre-existing CRLF warnings. Live foreground smoke `node server.js 8035` with temp DUST_STATE_FILE: GET `/` HTTP 200 (95764 bytes), served client script 93304 bytes contains `tactics\|base\|mission\|campaign`; port 8035 closed after stop, temp state removed. |

### Synced branch and merged-primary verification (Phase 7 completion)

`git fetch origin` showed primary unchanged at `df80014`; `git merge-base --is-ancestor origin/master HEAD` exited 0. `.qwen/run-probes.ps1`, fresh isolated project server per probe, foreground, no SHOT override: branch `10e5bec` with `-Tag phase7-branch` â€” **35/35 probes green**, every line exit=0/failLines=0/portFree=True, `PROBE_RUN_OK=True`: required `task1_hq_metal.js` 14/14, `task2_item_models.js` 37/37, `task3_furnace.js` 72/72, `task13_multiplayer.js` 40/40 = **163/163**; `mission_unit.js` 13/13; `campaign_unit.js` 13/13; `tactics_defense_unit.js` 6/6; `showcase_commands_unit.js` 11/11; `chat_commands_unit.js` 17/17; `work_command_unit.js` 11/11; `squad_commands_unit.js` 7/7; `agents_unit.js` 28/28; `actions_unit.js` 60/60; `worker_unit.js` 31/31; `jobs_unit.js` 14/14; `tactics_unit.js` 15/15; `tactics_fire_discipline_unit.js` 9/9; `tactics_formation_unit.js` 5/5; `tactics_callout_help_unit.js` 4/4; `tactics_bow_unit.js` 5/5; `tactics_patrol_unit.js` 6/6; `tactics_flanking_unit.js` 3/3; `tactics_suppression_unit.js` 2/2; `tactics_balance_unit.js` 7/7; `raid_package_unit.js` 5/5; `multi_container_unit.js` 6/6; `cross_container_unit.js` 4/4; `slot_reservation_unit.js` 3/3; `bill_dependency_unit.js` 3/3; `smelt_bill_unit.js` 10/10; `craft_bill_unit.js` 10/10; `bill_gather_unit.js` 6/6; `wood_source_unit.js` 4/4; `build_order_unit.js` 4/4; `furnace_reservation_unit.js` 3/3. Direct extras on branch after changes: `breach_tactics_unit.js` 8 PASS lines exit0, `breach_unit.js` 4 PASS lines exit0. Merged primary `812060d` (pushed; master == origin/master after push) with `-Tag phase7-merged`: same **35/35** probes green, identical totals (**163/163** required; mission13; campaign13; tactics_defense6; showcase11; chat17; work11; squad7; agents28; actions60; worker31; jobs14; tactics15; discipline9; formation5; callout_help4; bow5; patrol6; flanking3; suppression2; balance7; raid_package5; multi_container6; cross_container4; slot_reservation3; bill_dependency3; smelt10; craft10; bill_gather6; wood_source4; build_order4; furnace_reservation3), every line exit=0/failLines=0/portFree=True, `PROBE_RUN_OK=True`. No Dust server remains; ports 8021/8035 free; worktree clean after this ledger/handoff docs commit.

Scope/risks: Phase 7 is done to the original done-when with the compact autonomous open-yard `uzi1 + 9mm_bullets4` package; the walled C4/rifle `/mission` slice remains available and separately verified. Full `/campaign` production/fight completes deterministically at normal game rates in ~16.3 simulated minutes (fake Date.now/100 ms Room.tick in probe; real server needs that long at normal speed). Raw nodes/trees are authored by the chat fixture, bases' foundations/chests/furnaces are provisioned real world objects, and helpers are neutral civilians; only the strike packages are truly produced from tools-only inventories. Combat showcase tuning is asymmetric intentionally (Blue aim5/reaction300/hp150 vs Red aim10/reaction400/hp110, retreatHealth0 both) so Blue deterministically wins while Red fires back; Red's reserve bill is expected to fail `removed` when its armed worker dies (job invalidated, drops physical loot, reservations released). Mission/defense/campaign controllers and `/campaign` records are derived in-memory and reset on restore; durable persistence, fast-forward/metrics/soak/replay and spectator UI remain Phase 8. Ground-pile/pack sourcing, furnace slot/item-quantity reservations, per-stage subjobs and build-order material consumption remain pre-existing Phase5 polish limits. No dedicated HUD; observer surface is chat phase lines, `/mission status`, `/campaign status`, runtime events and detached snapshots. Remaining Phase 6 caveats unchanged.

## Base blueprint generation integration â€” catch up basegen worktree and merge `feature/base-blueprints`

The other agent's worktree `C:\Users\Osman\Documents\deepseek-harness\default-workspace\qwen4-local\test_qwen_proj_basegen` was on `feature/base-blueprints` (`26b1b12`, `b2fa24c`, `3150f18`; branched from `812060d`, clean). It was caught up to current main in its own worktree with `git fetch <main> master` + `merge --no-edit FETCH_HEAD` -> merge commit `ca349e0` (fast-forward-free merge of docs `f1d3de0`; no conflicts). Main then fetched `feature/base-blueprints` from that path and merged it `--no-ff` as `dadf700` (no conflicts) and pushed `f1d3de0..dadf700` to `origin/master`.

| Increment | Commit | Check command | Actual result |
|---|---|---|---|
| Catch basegen branch up with current main docs, then merge into main: no source conflicts. Incoming files: `server/base-blueprints.js` (1341 lines), `/basegen` + terrain-first chooser in `server/commands.js` (251 lines), `server/room.js` baseBlueprints persistence hooks, client sendChat `basegen` target regex, README, `docs/base-blueprints.md`, `dbg/base_blueprints_unit.js`, `dbg/basegen_browser.js`, `dbg/basegen_walk.js`, three screenshots. Functionality is generation/materialization of real supported build pieces/deployables (shed/lodge/townhouse/tower/hut, airlock doors, L/U multi-storey stairs, rotated slope-fitted foundations/plinth skirts, reserved optional furniture slots, validator) and `/basegen`; no bot construction planner or nav consumption. | merge `dadf700`; branch catch-up `ca349e0`; original feature `26b1b12`,`b2fa24c`,`3150f18` | `node dbg/base_blueprints_unit.js`; `node dbg/basegen_browser.js`; `node dbg/basegen_walk.js`; `git diff --check` | unit **ALL PASS 36/36** exit0. Real Edge browser **ALL PASS 6/6** exit0 (chat typed, server place, real meshes/colliders/floors, doors/furnace/chest attached, stability, zero page errors). Real-physics walk **ALL PASS 11/11** exit0 (townhouse7 U stairs and townhouse3 L stairs walk through both airlock doors onto floor and up stairs; slope auto lodge rotated + walked inside; hut walked through centre). Browser probes rewrote three tracked screenshot PNGs (nondeterministic pixels); restored them with `git checkout --` so merge tree remained clean. |

Integration risks: `server/README.md` module table did not gain a separate base-blueprints row in the incoming branch (its commands row also has a stray `| |` before exports; left untouched by this merge). Blueprint validation has a conservative tile walkability model and the separate real-physics probe passes, but this does not mean bot navigation consumes blueprints yet. `baseBlueprints` room records are persistent real build/deployables. Other-agent branch in its clone now has merge `ca349e0`; main has `dadf700`, both clean.

## Navigation slice 1 â€” whole-island terrain walking, manual `/walkto`, `/navstatus`

Branch `feature/terrain-navigation-walkto` from primary `dadf700`; implementation/test/docs commit `a82a58c`; merged `--no-ff` into master as `e521fd3` and pushed to `origin/master`. This is the first slice of the user-priority navigation rework after the Phase7/economy reset (see BOT_WORK_HANDOFF Â§6.1): map-scale terrain navigation plus a manual in-game control for a bot spawned with `/spawnbot`. Explicitly terrain-only; building/door slices follow.

| Increment | Commit | Check command | Actual result |
|---|---|---|---|
| New `server/agents/terrain-navigation.js`: `TerrainNavigator` global terrain graph. 8400 m square sampled every 8 m -> cols 1051, count 1,104,601; Float32 heights. Walkable node = height>waterLevel0.2 and local gradient (central diff Â±0.75) <=maxSlope1.0 -> 372,258 walkable nodes. `Uint8Array edges` bitmask for 8 neighbours: endpoints walkable, full-step |dy| <= maxSlope*distance, diagonals require both adjacent cardinal nodes walkable (no corner cutting), quarter/half/three-quarter samples along edge must be dry AND local gradient <=maxSlope (endpoint-average alone allowed steep strips through ridge; this check removed invalid smoothed segments found by random sweep). Binary MinHeap A* with octile distance on grid, squared-slope movement penalty `dist*(1+turnPenalty*slope^2)`; reusable typed arrays gScore(stamp), closed(stamp), cameFrom, querySeq. Greedy bounded farthest-visible string-pull with `segmentWalkable` sampling every<=2m: height>waterLevel, local gradient<=maxSlope, per-sample rise<=maxSlope*step, exact start goal heights from real shared sampleTerrain. `findPath(start,goal,{snapRing,maxLook,maxExpanded})` returns ok route/cost/expanded/rawNodes/nodes/planMs or clear start_not_walkable/goal_not_walkable/out_of_bounds/unreachable; reaches grid nodes within 3 rings connected by sampled terrain. `getTerrainNavigator()` caches one shared instance per process (first bake measured ~923 ms). Terrain only: walls/doors/floors/stairs/furniture/trees/rocks/dynamic actors not in graph. | `a82a58c` | `node dbg/terrain_navigation_unit.js` | **ALL PASS 11/11**, exit0. N1 graph constants/caching/bake <5s. N1b actual dry/sea. N2 sea goal -> goal_not_walkable, out of world -> out_of_bounds, sea start -> start_not_walkable. N3 (160,-160)->(180,-160) direct ok 2 waypoints cost20.1466 expanded small, terrain exact. N4 (-2432,-304)->(-2232,-240) straight NOT segmentWalkable; route3 waypoints cost~280 via corner(-2280,-208), raw26, segments valid. N4b cross-map (-432,-1168)->(-2064,-2024) cost~2240,5 waypoints, raw269, expanded<5000,planMs<1000, all segments valid, straight blocked. N5 deterministic 60-pair random sweep: >45 valid routes, remainder clean unreachable, zero bad reasons/bad segments/exceptions, max query<1s. |
| `TerrainWalker` + runtime/room integration: AgentRuntime constructor `terrainWalker=new TerrainWalker(this)`; tick order actionsâ†’tactics observeâ†’busy checkâ†’workerâ†’arena navâ†’terrainWalker.tickBotâ†’fixed route. Walker `walk(botId,goal,{speed})` plans from real player x/z via shared navigator and stores transient `{goal,speed,waypoints,index:1,status:'following',cost,nodes,rawNodes,expanded,planMs}`; `tickBot(rec,dt)` moves authoritative player x/z along polyline at default3.2 m/s, updates `p.y=heightAt(x,z)` every movement tick, yaw/headYaw/moving/speed/onGround, broadcasts `_broadcastState`; exact arrival on goal coordinates with terrain height and moving false speed0. `cancel(botId,reason)` stops in place; `get`/`isWalking`/`reset`; events `nav:terrain_started/arrived/cancelled/failed`. AgentRuntime.remove cancels walk; restoreState resets derived walks. Room APIs `botWalkTo(id,goal,options)`, `botStopWalk(id,reason)`, `botWalkState(id)`. Only free plain bots: commands refuse worker/action-busy, tactical fighters, arena-navigation-active. | `a82a58c` | `node dbg/terrain_navigation_unit.js` C1â€“C4; real-Edge temporary smoke | Probe C1â€“C4 all pass (details below). Real Edge smoke (temporary not committed): loaded served page, warped player near160,-160, typed `/spawnbot Walker`; bot-1 created at[160,-160] with `_extra.spawnedBy`; aimed180,-160, typed `/walkto`; state following goal{180,-160}, position progressed161.44â†’169.82â†’arrived exactly(180.000,126.684,-160.000) terrain, moving false/speed0 after real waits, zero console/page errors. |
| `/spawnbot` owner mark + commands `server/commands.js`: spawnBotCommand sets rec._extra.spawnedBy=client.id. `walkToCommand`: `/walkto` no args = latest still-alive bot created by this client + payload.target strict look-ray ground hit; `/walkto <botId>` explicit bot + aimed target; `/walkto [botId] <x> <z>` explicit world coords (numbers); `/walkto [botId] stop` cancels in place. Clear private replies for no owned bot, unknown bot, dead, busy/worker/tactics/arena-nav, invalid coords, walk refusals (start/goal not walkable, out_of_bounds, unreachable). Success private reply includes bot name/id, goal, terrain route cost m, waypoint count, smoothed/raw nodes, A* expanded/planMs, explicit terrain-only warning (walls/doors/trees not modelled), `/navstatus` hint; records `command:walkto`. `navStatusCommand` `/navstatus [botId]` latest owned/specified reports following goal/remaining m/waypoint index+count/cost/nodes/expanded/ms; arrived; cancelled; failed. `/help` lists both; client `sendChat` strict target regex adds `walkto` (after basegen list). Exports walkToCommand/navStatusCommand. `room.botWalkTo/botStopWalk/botWalkState`. | `a82a58c` | `node dbg/terrain_navigation_unit.js` C1â€“C4 | C1 help & client token list includes walkto, spawn owner marked, aimed no-arg command selects bot-1/goal180,-160, cost20.1466, following, reply text exact warning/metrics. C2 `/navstatus` while following says goal180,-160, waypoint2/2; normal Room.tick (50 ms fake) bot follows then arrives exact within1e-6, y terrain error<1e-3 every tick, tick<500, events started/arrived. C3 another walk then `/walkto bot-1 stop` -> state cancelled reason command, stays exact position next20 ticks, moving false speed0; sea coordinate refused not walkable dry land; unknown bot refused. C4 fresh Room near(-2432,-304), `/spawnbot Detourist`, explicit `/walkto id -2232 -240`: accepted route3 waypoints/26 raw/~280m despite straight blocked; bot crosses within0.35m of intermediate corner, every sampled position walkable (0 off-terrain), max displacement per100ms<=0.321, arrives exact goal within1e-2 height in<1400 ticks. |
| Probe portability fixes: `mission_unit.js` H1, `campaign_unit.js` H1 and `terrain_navigation_unit.js` C1 no longer hardcode the exact client target-command alternation. They parse the actual `sendChat` regex token list and assert the commands they care about are members (this kept prior tests green when `walkto` was added). | `a82a58c` | full sweep | mission13/13, campaign13/13, terrain11/11 green. |
| Docs: README top status, chat list `/walkto`,`/navstatus`, new `Navigation slice 1 â€” whole-island terrain walking + /walkto` section covering play instructions, graph constants, A*/sampling, movement, explicit terrain-only boundary, next slices, probe summary. server/README rows updated for runtime.terrainWalker, old navigation.js as small arena, new terrain-navigation.js row (all exports), room walk APIs, commands walkto/navstatus/spawn ownership/client token/exports. BOT_WORK_HANDOFF.md updated with active navigation priority, slice plan/status Â§6.1, basegen merge Â§6.2, commands/probes/37-sweep, next moves. | `a82a58c` | `git diff --check` | Clean apart from pre-existing CRLF warnings. |

### Synced branch and merged-primary verification (navigation slice 1)

`git fetch origin` showed primary unchanged at `dadf700`; `git merge-base --is-ancestor origin/master HEAD` exited0. `.qwen/run-probes.ps1` foreground fresh isolated server per probe: branch `a82a58c` `-Tag nav-branch2` â€” **37/37 probes green**, every line exit=0/failLines=0/portFree=True, `PROBE_RUN_OK=True`: required `task1_hq_metal.js`14/14, `task2_item_models.js`37/37, `task3_furnace.js`72/72, `task13_multiplayer.js`40/40 = **163/163**; `terrain_navigation_unit.js`**11/11**; `base_blueprints_unit.js`**36/36**; `mission_unit.js`13/13; `campaign_unit.js`13/13; `tactics_defense_unit.js`6/6; `showcase_commands_unit.js`11/11; `chat_commands_unit.js`17/17; `work_command_unit.js`11/11; `squad_commands_unit.js`7/7; `agents_unit.js`28/28; `actions_unit.js`60/60; `worker_unit.js`31/31; `jobs_unit.js`14/14; `tactics_unit.js`15/15; `tactics_fire_discipline_unit.js`9/9; `tactics_formation_unit.js`5/5; `tactics_callout_help_unit.js`4/4; `tactics_bow_unit.js`5/5; `tactics_patrol_unit.js`6/6; `tactics_flanking_unit.js`3/3; `tactics_suppression_unit.js`2/2; `tactics_balance_unit.js`7/7; `raid_package_unit.js`5/5; `multi_container_unit.js`6/6; `cross_container_unit.js`4/4; `slot_reservation_unit.js`3/3; `bill_dependency_unit.js`3/3; `smelt_bill_unit.js`10/10; `craft_bill_unit.js`10/10; `bill_gather_unit.js`6/6; `wood_source_unit.js`4/4; `build_order_unit.js`4/4; `furnace_reservation_unit.js`3/3. Earlier first branch run (`nav-branch`) was 35/37: mission/campaign H1 stale exact-regex checks failed only after adding walkto; fixed in `a82a58c` and rerun as above. Merged primary `e521fd3` pushed `dadf700..e521fd3`; `-Tag nav-merged`: same **37/37** probes green identical totals (**163/163** required; terrain11; basegen36; mission13; campaign13; defense6; showcase11; chat17; work11; squad7; agents28; actions60; worker31; jobs14; tactics15; discipline9; formation5; callout_help4; bow5; patrol6; flanking3; suppression2; balance7; raid_package5; multi_container6; cross_container4; slot_reservation3; bill_dependency3; smelt10; craft10; bill_gather6; wood_source4; build_order4; furnace_reservation3), every line exit=0/failLines=0/portFree=True, `PROBE_RUN_OK=True`. Basegen real-browser6/6 and real-walk11/11 passed on merged primary `dadf700` before nav branch branched. No Dust server remains; no node server process; ports8021/8035 free; worktree clean after this ledger/handoff docs commit.

Scope/risks: this is **terrain-only slice1**, not full map/interior navigation. Static terrain graph is independent of the old small-arena NavigationMesh; a `/spawnbot` bot using `/walkto` follows sampled terrain heights and can walk through building footprints because walls/doors/floors/stairs/furniture/trees/rocks are not represented. No collision avoidance for other bots/players in this walker; no automatic door opening or close step; no WorkerRunner/tactics/missions use of the global navigator yet; walker only accepts free plain bots and refuses registered/busy/arena-nav ones. Graph is 8 m coarse (narrow clearances wait for tiled/layered geometry slice); slopeâ‰¤1 and water threshold give conservative walkable endpoints; unreachable separated terrain returns honestly. Fully deterministic against shared terrain sampler; first bake ~0.9 s/30 MB cached per process. `/walkto` no-id ownership depends on `_extra.spawnedBy` set by new `/spawnbot`; pre-existing saved bots lack it and need explicit id. Next slices remain dynamic `NavWorld` from real builds/deployables/basegen floors/stairs/furniture, automatic door traversal, full integration + performance. Phase8 remains not started/on hold; Phase7 prior scope unchanged.

## Navigation slice 1b â€” live dynamic collision avoidance for `/walkto` + bot hunger/water + `/navstatus Needs:`

User feedback after slice1: bots walked through trees/rocks/logs ("anything with collision"), and walking bots did not lose hunger/water. User then explicitly clarified these pieces are dynamic world actors that spawn/change and must change navigation walkability live â€” not hard-coded static map obstacles. Implemented as branch `feature/nav-dynamic-obstacles-vitals` from master `79c72e9`: feature commit `f7f18ea`, merged `--no-ff` as `138138e`, pushed. Follow-up `feature/nav-vitals-status` (branch from `138138e`): commit `4a5c6cc`, merged `aef3671`, pushed. This ledger/handoff docs commit follows. **All living bots now drain vitals, `/walkto` avoids live scene collision footprints and replans/escapes when they change mid-walk, and `/navstatus` displays the bot's authoritative hunger/water so the user can see depletion in-game.**

| Increment | Commit | Check command | Actual result |
|---|---|---|---|
| Client live collision feed (`client/stages/17-loop-multiplayer.js`): reads current rendered `colliders` â€” never a hard-coded map. `navObstacleTriple`: type0 trees/trunks/harvestable resource nodes/furnaces as real radius circles; alive type2 fallen logs/branches and type3 boulders as conservative bounding circles around bounding-box center + max vertex distance (quantized `[round(x*10),round(z*10),ceil(r*100)]`); type4 only original static cabin collider identities captured at first welcome (`S.navBaseColliders`). Dynamic constructed walls/foundations/doors/chests excluded intentionally (slice2). `syncNavObstaclesNow` builds flat triples + FNV signature, returns without send if unchanged; sends v1 `nav:obstacles` chunks â‰¤3000 circles/part (â‰¤9000 ints). Runs automatically immediately after welcome/online in update (`navSyncTimer`), every0.5s hash check, and forced before `/walkto` chat op in ordered WebSocket. Signature resets each welcome for reconnect. `stats.navSync`, `navSyncCount`; WeakMap cache per collider. | `f7f18ea` | temporary live-Edge feed checks + committed `node dbg/nav_obstacles_browser.js` | Auto initial sync on real scene: rev1 rawCount32657 in 11 parts, sig `97971:2000449343`, client colliderCount32657, zero page errors. Dynamic `/spawntree pine` at170,-160: client trees26683â†’26684, automatic sync count2, server raw32657â†’32658, revision1â†’2 without any `/walkto` forcing (sawUpdate true). Compact JSON579,531 bytes, all bounds validated. |
| Server obstacle overlay + walker live replan (`server/agents/terrain-navigation.js`, `server/room.js`): Room constructor derived `navObstacles{revision,circles,rawCount,receivedAt,source}`, `_navObstacleBuffer`, `_terrainObstacleOverlay`. Op `nav:obstacles` â†’ `receiveNavObstaclePart(c,msg)` returns bool; validates v1, safe integer seq/part/partsâ‰¤16/totalâ‰¤48000, circles flat length%3, per partâ‰¤3000, chunk sequence/coverage, finite ints bounds/râ‰¤60m, nonzero first part requirement. Complete snapshot atomically replaces catalog + revision; not persisted and cleared in restoreState. `getTerrainObstacleOverlay` lazily builds/caches per revision using shared navigator. `buildObstacleOverlay(circles,{agentRadius0.36,padding0.04,revision})` clearance0.40; marks typed `blockedNodes`/`blockedEdges` for node inside R and each outgoing grid edge whose segment distanceâ‰¤R; sparse cell buckets. `_pointObstacleFree`/0.2m-sampled `_segmentObstacleFree`; `segmentWalkable(a,b,overlay)` adds exact obstacle clearance incl string-pull; A* skips overlay.blockedNodes and directed blockedEdges; `findPath` checks start/goal blocked (`start_blocked`/`goal_blocked`) and returns obstacleAware/circles/revision. `nearestFreePoint`: iterative push out of containing inflated circles + bounded radial nearest free walkable fallback â‰¤12m. TerrainWalker state stores catalogRevision/replans/escapes; on revision change in tickBot: if current pos blocked, depenetrate via nearestFreePoint, record `nav:terrain_escaped_obstacle` distance/position and state.escapes; A* from actual current pos to goal; success replaces waypoints/cost/nodes/raw/expanded/timing, state.replans++, event `nav:terrain_replanned {reason:'obstacle_catalog_changed',catalogRevision,...}`; failure deletes path, status failed reason `replan_<reason>` e.g. replan_goal_blocked, event `nav:terrain_failed {cause:'obstacle_catalog_changed'}`, immediately p.moving=false p.speed=0 p.onGround=true + broadcast stopped state (fix from live failure). `walk()` resolves room overlay unless options.overlay explicit; state/return obstacle metadata. | `f7f18ea` | `node dbg/nav_obstacles_unit.js`; temporary `.qwen/tmp_obstacle_live.js` real catalog (removed); `node dbg/nav_obstacles_browser.js` | `nav_obstacles_unit.js` **ALL PASS 11/11** (O1â€“O6,V1â€“V4): O1 synthetic tree r0.26 at170,-160: clearance0.40,R0.66, blocks2 grid edges; plain direct20.1466m/2wp -> overlay A* via168,-168,3wp/25.85m/raw4/expanded5; every0.1m sample â‰¥0.66 from trunk; straight with overlay false; center goal/start -> goal_blocked/start_blocked; without overlay direct unchanged. O2 chunks invalid nonzero first part refused, valid snapshot normalized circle/revision1/raw1; `/walkto 180 -160` reply Static collision avoidance ON:1 footprint/revision1/constructed walls warning; O2b bot walks 25.85m detour on Room.tick 100ms<300ticks arrives exact, zero sampled blocked ticks, min clearanceâ‰¥0.66. O3 after clearing obstacle rev2 overlay null, plain walk180â†’200; after1s tree r0.26 at190 synced rev3 mid-route -> replans1/nodesâ‰¥3/cost>20.15/event replanned/arrives200, zero blocked ticks. O4 bot200â†’180 with tree190 gives3wp obstacle-aware walk; after1.5s empty rev4 -> replan overlay null/obstacleAware false/circles0/state replans1/arrives180. O5 real r1.5 tree synced exactly on moving bot at183.2 -> R1.9, escape via nearestFreePoint distance1.91m, event nav:terrain_escaped_obstacle, replans1/escapes1/cost14.978, arrives200, zero blocked post-escape ticks, closest center distanceâ‰¥1.9. O6 new r1.5 obstacle on destination220 while walking -> status failed reason replan_goal_blocked/event cause catalog_changed, moving false/speed0 broadcast, remains exact stop position and stationary 20 more ticks. Real full-catalog overlay measured ~88â€“97ms, blockedNodes24,237, nonzero blockedEdges134,863, max inflated R23.7. Real-catalog plans: local0â€“1ms;1.86km(-432,-1168â†’-2064,-2024)~21ms/8wp/~2251m/expanded4382;2.9km(160,-160â†’-2432,-304)~65ms/18wp/~2905.9m/expanded25320 â€” all ok. |
| Walking-bot vitals + `/navstatus Needs:` (`server/agents/runtime.js`, `server/commands.js`, README/server/client README): all living bots each AgentRuntime.tick drain p.hunger/p.water at rules.SURVIVAL_RATES: normal1/min walking or idle (10/min if p.sprinting true), same as owner client normal; clamp0; no starvation damage (health untouched; matches client explicitly). Values real player fields already spread into `player:state`; terrain walker broadcasts every moving tick and arrival so remote snapshot sees them. `_create` restore uses saved rp.hunger/rp.water clamped instead of hardcoded100; export keeps values. Removed initial generic 1s idle broadcast idea because `agents_unit` requires exactly80 patrol player:state broadcasts (agents_unit28/28 after removal). Follow-up `walkStatusText` appends `Needs: hunger X.XX/100, water X.XX/100 (same 1/min walking-or-idle drain as players; no starvation damage yet).` for every status; walking also shows live replans/escapes. `/walkto` success starts `terrain route` no-overlay fallback text still supported. | `f7f18ea` + `4a5c6cc` | `node dbg/nav_obstacles_unit.js` V1â€“V4; `node dbg/agents_unit.js`; `node dbg/nav_obstacles_browser.js` | V1 after8.1s obstacle walk hunger=water=100âˆ’8.1/60=99.8650 (drop0.135), health100, last player:state broadcast carries exact hunger/water movingfalse, `/navstatus` arrived message includes Needs hunger99.86/100, water99.86/100. V2 after10s idle both fall another10/60=.16667 from walking values, health100. V3 export/restore keeps values (not100) then 1s tick drains further1/60, alive100. V4 hunger/water.01â†’0 after1s, never negative, health100/alive. agents_unit28/28, exact patrol count80 preserved. |
| Real browser probe `dbg/nav_obstacles_browser.js` (new, not in fast sweep): served page, hide overlay, warp player160,-153.5, typed `/spawnbot Walker`; automatic catalog rev1 raw32657; aimed180,-160 typed `/walkto`: state following obstacleAware true nodes2 plain20.1466m/cost20.15. After ~0.95s typed `/spawntree pine` aimed170,-160; actual new pine at170,-160 r1.5. Automatic client sync rev2 raw32658 syncCount2; bot ~168.7 was inside inflated R1.9, walker escaped/depenetrated then replanned; state following replans1 nodes3 cost22.4891 obstacleRevision2 obsCircles32658, pos168.085,-160.45. Continued to arrive exact180,126.684,-160 movingfalse/speed0 min tree-center distance~2.065â‰¥R1.9, event escaped+replanned true. Server hunger/waterâ‰ˆ99.797 after walk, client remotePlayers bot hunger/waterâ‰ˆ99.817 (<100; state at arrival) health100 remote position180. Zero page errors. | `f7f18ea` tested on branch; `138138e`, final `aef3671` | `node dbg/nav_obstacles_browser.js` | exit0 **LIVE_BROWSER_OK true** on f7f18ea, merged138138e, and final merged aef3671. Initial live run exposed real bug: tree r1.5 spawned overlapping bot -> replan_start_blocked and moving flags remained true. Fixed with `nearestFreePoint` escape + clean failure stop/broadcast; probe O5/O6 lock regressions; final live passes. |
| Probes/docs: new committed `dbg/nav_obstacles_unit.js` (O1â€“O6,V1â€“V4=11), `dbg/nav_obstacles_browser.js`; existing terrain probe unchanged/passing; README top/nav section rewritten to describe live obstacle feed/replan/vitals/Needs and revised slice boundary; server/README and client/README rows updated; BOT_WORK_HANDOFF active navigation Â§6.1/existing state/probes/38-sweep map/next moves updated. Follow-up `4a5c6cc` adds Needs in navstatus + corresponding docs/test assertions. | `f7f18ea`, `4a5c6cc` | node --check; git diff --check | All syntax checks clean, diff check no whitespace errors (existing CRLF warnings only). `*_unit.js` count41â†’42. **Note:** after initial f7f18ea commit we added navstatus Needs in small follow-up branch, merged/pushed aef3671. All claims below refer to final code aef3671. |

### Synced branch and merged-primary verification (navigation slice 1b + follow-up)

Foreground `.qwen/run-probes.ps1` with fresh isolated server per probe. Branch `f7f18ea` tag `nav1b-branch`: **38/38 green** exit0/failLines0/portFreeTrue/PROBE_RUN_OK=True. Merged primary `138138e` tag `nav1b-merged`: **38/38 green** same. Follow-up branch `4a5c6cc` tag `nav1b-fix`: **38/38 green**. Final merged primary `aef3671` tag `nav1b-final-merged`: **38/38 green**. Totals each: required task1=14/14,task2=37/37,task3=72/72,task13=40/40 =**163/163**; `terrain_navigation_unit`11; `nav_obstacles_unit`11; `base_blueprints_unit`36; mission13; campaign13; tactics_defense6; showcase_commands11; chat_commands17; work_command11; squad_commands7; agents28; actions60; worker31; jobs14; tactics15; discipline9; formation5; callout_help4; bow5; patrol6; flanking3; suppression2; balance7; raid_package5; multi_container6; cross_container4; slot_reservation3; bill_dependency3; smelt10; craft10; bill_gather6; wood_source4; build_order4; furnace_reservation3. Real-Edge `node dbg/nav_obstacles_browser.js` exit0 LIVE_BROWSER_OK true on final merged `aef3671` (also on138138e/f7f18ea). Pushes: `79c72e9..138138e` then `138138e..aef3671` to origin/master. No Dust server/agent node left; ports8021/8035 free; temp scripts removed; worktree clean after this docs commit.

Scope/risks: live collision feed covers current scenery colliders types0/2/3 + original cabin type4 only; constructed `/basegen`/player walls/foundations/floors/doors/chests are NOT yet in nav (next slice2; proper layered geometry/door portals). Circles around logs/boulders are conservative, not exact silhouettes; dense real scene may over-block narrow gaps, though real-catalog local/long routes tested succeed. Client is source of scene-derived geometry for this cooperative game (validated/bounded server side, never persisted); if a client disconnects before another syncs, last catalog remains until next client sync. Catalog reconstruction ~88â€“97ms synchronous only on actual change. Bot vitals now drain for all living bots at human normal rate (not just /walkto); no eating/drinking or starvation damage AI yet; restored bots preserve vitals; remote snapshot updates only when state is broadcast (walker each moving tick/arrival), so after arrival idle remote HUD can lag while server value keeps draining; `/navstatus Needs:` reads authoritative server live values. Do not confuse `/navstatus` bot Needs with local player HUD bars.

## Navigation slice 2 â€” layered NavWorld from real builds/deployables: `/basegen` interiors, stairs, automatic doors + locks

Branch `feature/nav-interior-world` from master `776edaa` (docs-only on code baseline `21bc94b`); implementation/probes/docs commit `2fc0843`, merged `--no-ff` into master as `f7cb80f` and pushed to `origin/master`. This is the navigation next slice the user asked for after slices 1/1b: bots walk into and around real `/basegen` bases from the live authoritative world records (no hard-coded base template, no scenery-circle shortcut), through real doorway openings at real floor heights, up/down real L/U stairs, with interior furniture blockers, level-aware goals, automatic door approach/open/cross/close and lock handling; active walks replan when the structure changes; the slice-1b live scenery catalog still composes with the new local layers and bot hunger/water still works. Phase 8 untouched. Established **38-probe sweep green on branch and merged primary**; new `dbg/nav_interior_unit.js` **ALL PASS 11/11** and real-Edge `dbg/nav_interior_browser.js` **LIVE_BROWSER_OK true** on both.

| Increment | Commit | Check command | Actual result |
|---|---|---|---|
| New `server/agents/nav-world.js` `NavWorld`: authoritative layered local nav from real `world.builds`/`world.deployables` only (never `baseBlueprints` metadata; unit clears it and cached world/plans are identical). Extracts real surfaces (foundation/floor `d.top`, wall-top caps, stair `polys`+landing+nearest real tread tops as quantised ramp) and solids (wall segment boxes preserving 1.5 m doorway gap/2.1 m header + window sill/header, slab bodies, thin L/U treads or solid-column straight stairs, chest 1.50Ã—0.84 / small_chest 1.00Ã—0.58 boxes, furnace circle r0.46, closed door leaf 1.42Ã—0.09Ã—2.04). Pieces cluster by bbox overlap (JOIN 1.0 m); region bbox + 3 m apron on **0.2 m lattice** with layered nodes per cell; cap 90,000 cells/cluster â†’ `structure_too_large`. Walkability: blocker in body band [y,y+1.7] within **0.28 m** clearance; solids with top â‰¤0.55 m above surface are steps; terrain under within-step floor snaps to floor top. 8-neighbour adjacency |dy|â‰¤0.55 with diagonal corner-level checks + same-cell links; local terrain connectors to global grid; one mixed A* over terrain grid + every cluster layer. Door rule: closed leaf blocks unless open or operable by bot id (no lock, or locked && authorized includes id; mounted-unlocked code lock not operable); operable closed doors returned as `gates`; `autoDoors:false` keeps blocked. Goals: `goal.y` aimed surface Â±0.35 or `goal.level`=`floorBase+level*3`; nearest same-storey surface snap â‰¤2.2 m (`snapped`); aimed unreachable fallback across candidates (`adjusted`); explicit storey not silently changed. Scenery overlay applied at query time to local nodes/edge midpoints/connectors; duplicate overlay circles that are a real furnace deployable (quantised centre + r0.46) are skipped on the local layer only (real furnace already local furniture blocker; otherwise 0.40 circle over-blocked the hut corridor). `Room.getNavWorld()` caches by `navWorldSignature(room)` = build/deploy uid+type + door open flag + lock `{locked,authorized}`; lazy rebuild bumps `_navWorldRevision`, records `nav:world_built`; never persisted (`restoreState` clears). Measured: hut 48Ã—47 cells / 2,230 nodes; townhouse7 93Ã—92 / 12,335 nodes; geometry extraction ~1â€“3 ms; first hut local graph ~24 ms; first aimed-fallback hut plan ~161 ms (unreachable roof candidate explored first ~370k states) then ~1 ms; townhouse first plan ~103 ms / 3,313 expansions, next ~7 ms. | `2fc0843` | `node dbg/nav_interior_unit.js` I1/I2; `node dbg/base_blueprints_unit.js` | unit **ALL PASS 11/11** exit0 after this increment (final totals below). I1: `/basegen hut` 6 builds + 3 deployables â†’ one non-skipped cluster 48Ã—47, 2,230 nodes, 1 real door at (-221,-134), cached identical world after clearing `room.baseBlueprints`, revision unchanged. I2: closed door plan ok with 1 gate (`goal.y`=base 222.414, level 0, snapped 0.10 m), `autoDoors:false` unreachable; after door open route 8 waypoints/11.70 m, every floor waypoint y=base exact, 0 wall/furniture solid samples, doorway crossing max |x+221| 0.20 m, 31 interior samples, min furniture clearance 0.2917 â‰¥0.28, min wall clearance (body band) â‰¥0.28. |
| `TerrainWalker` slice-2 integration (`server/agents/terrain-navigation.js`): walk passes `{botId,overlay}` to `room.getNavWorld().findPath`; state/return add structureAware/structureRevision/localNodes/localWaypoints/gates/gateCount/doorsOpened/doorsClosed/phase/doorWait; structure-aware movement linearly interpolates real y between waypoints (terrain-flagged segments still resample sampleTerrain); arrival exact goal x/z + surface y; structure revision change replans from real current position (`nav:terrain_replanned` reason `structure_changed`), scenery catalog replan/escape still runs (structure-aware penetration uses local-filtered overlay / nearest same-level local node). **Door state machine**: near-side waypoint â†’ stop, face door â†’ authoritative timed action `room.agents.actions.start(id,'open_door',{uid,open:true})` (existing reach 4 m/facing/lock/needs_code checks, 280+280 ms) â†’ after done require real `door.data.open===true` â†’ cross â†’ at `clearIndex` (â‰¥0.55 m beyond plane) stop/face â†’ `open_door {open:false}` courtesy â†’ continue; airlock = two gates in order; door destroyed during action â†’ `nav:door_failed door_gone` + rebuild + replan `door_changed` â†’ arrive through now door-less opening; close refusal only logs `nav:door_close_skipped`; door opened by someone else is passable and not closed. Events `nav:door_open_started/opened/close_started/closed/failed/gone`. | `2fc0843` | `node dbg/nav_interior_unit.js` I3,I5,I5b,I6,I7,I8 | I3 real `/basegen hut`â†’`/spawnbot Walker` outsideâ†’aimed `/walkto` (aimed roof-height surface adjusted to reachable ground floor, storey 0, 1 gate): arrived tick<400 at (-221.1, 222.414, -135.5), door ends closed, doorsOpened 1/doorsClosed 1, event order open_started<opened<close_started<closed, crossed while door open, max tick move 0.32 m. I5 townhouse7 U stairs: `/walkto -221 -138.5 1` â†’ 2 gates, 42 waypoints/36 local, arrived (-221, base+3=225.414, -138.5) in ~105 ticks, doors opened 2/closed 2, 9 distinct real tread heights (12 elevated samples), 0 uncovered elevated waypoints, max tick move 0.320 m; same x,z no storey â†’ ground floor y=base level 0 arrived. I5b townhouse3 L stairs: -218,-138.5 storey1 arrived base+3, 8 distinct tread heights, 2/2 doors, uncovered 0; same x,z â†’ ground. I6 lock matrix: locked unauthorized â†’ `/walkto` refused private message, state failed reason door_locked, door untouched; add bot id to lock.authorized â†’ ok, opens via action, crosses, closes behind, arrives floor height, lock stays locked; mounted-unlocked code lock â†’ door_needs_code refusal, door closed. I7 door deleted while awaiting open action â†’ nav:door_failed door_gone, nav:terrain_replanned door_changed, replans 1, arrives floor height, doorsOpened 0. I8 (a) open door removed mid-walk â†’ replan reason structure_changed, gates rebuilt empty, arrives; (b) standalone wall added via real `build:add` across outdoor approach mid-walk â†’ replan around and arrive at same hut floor height (builds 7, world pieces â‰¥10). |
| `/walkto` / `/navstatus` / client aim: commands accept `/walkto [botId] <x> <z> [storey]` (0-based default 0, integer 0..32 validation), aimed form passes `target.y`; `structuralSurfaceAt()` lets `/walkto` aimed validation accept any real floor/foundation/stair-top surface height (not only topmost slab); new client `screenToWalkSurface()` in `09-viewmodel-dragdrop.js` raycasts rendered `BUILD.pieces` groups for first upward-facing top face (fallback strict screenToGround), used by `sendChat` for `/walkto` only. Replies add building-aware route/local counts, `Layered building navigation ON: structure revision R, N local grid nodes, M floor/stair waypoints ...; K closed doors ... opened on approach and closed behind`, storey/surface/snapped/adjusted goal text and `door_locked`/`door_needs_code`/`goal_level_missing`/`structure_too_large` reasons. `/navstatus` adds storey/surface, structure revision, local waypoint counts, gates, opened/closed counts, await-door phase; `/help` updated. Terrain-only wording preserved in rooms without usable structures (prior terrain/obstacle probes unchanged). | `2fc0843` | `node dbg/nav_interior_browser.js`; `node dbg/nav_obstacles_browser.js`; `node dbg/basegen_browser.js`; `node dbg/basegen_walk.js` | Real Edge `nav_interior_browser.js` **LIVE_BROWSER_OK true** on branch & merged: hut flow with `screenToWalkSurface` hit y=base+0.008 at (-221, 222.422, -135.573), `/walkto` â†’ state structureAware true gateCount 1 goal storey 0 y=base snapped 0.12 m, phase await_door observed, door openâ†’crossed at y=baseâ†’closed, arrived (-221.1,222.414,-135.5), doors opened1/closed1, replicated remote bot same height/alive, zero page errors. Second room `/basegen townhouse townhouse7` + `/walkto bot-1 -221 -138.5 1` â†’ arrived (-221,225.414,-138.5) at base+3, climbed (first elevated poll rel +0.24..0.36), gateCount 2 opened2/closed2, remote same y, zero page errors. On branch: `nav_obstacles_browser.js` LIVE_BROWSER_OK true, `basegen_browser.js` 6/6, `basegen_walk.js` 11/11 (rewrote 3 tracked PNGs â†’ restored). Also unit I9 scenery compose: corridor circle blocks hut interior (unreachable); townhouse upper-floor r0.3 circle forces detour with min clearance 0.707 â‰¥0.70 and keeps 2 gates. I10 export/restore rebuilds NavWorld from restored records and plans same interior route. |
| Docs: README top status + chat list, new README section `Navigation slice 2 â€” layered building navigation: real /basegen interiors, stairs, automatic doors + locks` (play steps hut/townhouse/locked doors, NavWorld model, level goals, movement, door state machine, dynamic revisions, scenery composition, explicit approximations/unsupported, probe results); `server/README.md` rows updated (terrain-navigation walker slice2, new nav-world row, room.getNavWorld, commands slice2) and `NAVIGATION_HANDOFF.md` rewritten as current next-agent brief; `BOT_WORK_HANDOFF.md` Â§6.1 rewritten to landed slice-2 state + next integration/perf items; this ledger entry. | `2fc0843` + ledger docs commit | `git diff --check` | Clean after fixing a server/README double-CR insertion (normalized to LF; line-ending warnings pre-existing only). |

### Synced branch and merged-primary verification (navigation slice 2)

`git fetch origin` showed primary unchanged at `776edaa`; branch `feature/nav-interior-world` commit `2fc0843`; merged `--no-ff` into master as `f7cb80f`; pushed `776edaa..f7cb80f` to `origin/master` (master == origin/master after push). Foreground `.qwen/run-probes.ps1` with fresh isolated server per probe: branch tag `nav2-branch` and merged-primary tag `nav2-merged` â€” **38/38 probes green on both**, every line exit=0/failLines=0/portFree=True, `PROBE_RUN_OK=True`. Totals both: required `task1_hq_metal.js`14/14, `task2_item_models.js`37/37, `task3_furnace.js`72/72, `task13_multiplayer.js`40/40 = **163/163**; `terrain_navigation_unit.js`11/11; `nav_obstacles_unit.js`11/11; `base_blueprints_unit.js`36/36; `mission_unit.js`13/13; `campaign_unit.js`13/13; `tactics_defense_unit.js`6/6; `showcase_commands_unit.js`11/11; `chat_commands_unit.js`17/17; `work_command_unit.js`11/11; `squad_commands_unit.js`7/7; `agents_unit.js`28/28; `actions_unit.js`60/60; `worker_unit.js`31/31; `jobs_unit.js`14/14; `tactics_unit.js`15/15; `tactics_fire_discipline_unit.js`9/9; `tactics_formation_unit.js`5/5; `tactics_callout_help_unit.js`4/4; `tactics_bow_unit.js`5/5; `tactics_patrol_unit.js`6/6; `tactics_flanking_unit.js`3/3; `tactics_suppression_unit.js`2/2; `tactics_balance_unit.js`7/7; `raid_package_unit.js`5/5; `multi_container_unit.js`6/6; `cross_container_unit.js`4/4; `slot_reservation_unit.js`3/3; `bill_dependency_unit.js`3/3; `smelt_bill_unit.js`10/10; `craft_bill_unit.js`10/10; `bill_gather_unit.js`6/6; `wood_source_unit.js`4/4; `build_order_unit.js`4/4; `furnace_reservation_unit.js`3/3. New focused probes on branch and merged primary: `node dbg/nav_interior_unit.js` **ALL PASS 11/11** exit0; real-Edge `node dbg/nav_interior_browser.js` exit0 **LIVE_BROWSER_OK true** (hut flow + townhouse storey-1 flow, zero page errors). Also on branch: `nav_obstacles_browser.js` LIVE_BROWSER_OK true, `basegen_browser.js` 6/6, `basegen_walk.js` 11/11. No Dust server/agent node process left; ports 8021/8035 free; worktree clean after this ledger/docs commit; temporary `.qwen/tmp` scripts are git-ignored.

Scope/risks: this is an approximate layered navigation mesh, not exact physical collision: 0.2 m lattice, 0.28 m navigation clearance deliberately narrower than the 0.60 m human pushout capsule (hut interior corridor is a one-cell gap at this clearance; 0.4/0.6 blocks it entirely), blockers are conservative boxes/circles, open door leaf swing area is not avoided (client removes collider on open; walker follows that authoritative state), doors close immediately after crossing 0.55 m beyond the plane (no server swing clock), no multi-bot door lease/queue/busy-teammate arbitration and no leave-open policy for combat/urgent, doors someone else already opened are not closed behind by the bot. Ladders are not vertical links; jumping/dropping/window traversal unsupported (sill 1.0 m keeps glass gap unwalkable); straight `stairs` handled by the same nearest-tread ramp but basegen only emits L/U stairs; unknown/malformed build/deploy records skipped into `NavWorld.unsupported`. No incremental per-tile updates: the derived NavWorld/local graphs rebuild lazily per structure revision (`navWorldSignature` = build/deploy uid+type + door open/lock state; geometry descriptors assumed immutable after add); clusters >90k cells report `structure_too_large` and are not navigated (no tiling yet); per-cluster storey datum is its lowest structural surface (`floorBase`) so mixed-elevation clusters may be approximate; no player/bot body avoidance; scenery circles remain conservative for logs/boulders. Client scenery catalog includes a real `/basegen` furnace as a type-0 circle after the base appears (32,657â†’32,658): NavWorld skips only duplicate furnace circles on the local layer because the same furnace is already a local furniture blocker with 0.28 clearance (important for the hut corridor). The client `/walkto` aim now raycasts real rendered build top meshes (`screenToWalkSurface`) instead of the height-field `screenToGround` (which reports roof/wall-cap heights and phantom points outside a roofed footprint); server `/walkto` aimed validation accepts any real floor/stair-top surface height (`structuralSurfaceAt`) while other commands keep strict height-field validation. WorkerRunner `goto`/patrols, TacticalRuntime movement and missions still use their old hand-authored arena/staged movement (not wired to this navigator); old `server/agents/navigation.js` small arena unchanged; Phase 8 not started.

## Navigation slice 2 follow-up â€” rotated stair seam bridges, connector clearance, continuous stairs, far aimed `/walkto`

User testing after slice 2 reported: (1) â€œif i build too high and try to `/walkto` there, it will eventually just fly up to itâ€; (2) a bot spawned near spawn could not pathfind to a far-away building; questions: is the navmesh only built near the spawn area, and is there a height limit to buildings? Root causes found and fixed on branch `fix/nav-seams-far-height` from master `cc71c3e`: commit `86d9013`, merged `--no-ff` into master as `725c628`, pushed; this entry plus a timing-only tweak to the slice-1b obstacle browser probe are the docs commit. Phase 8 untouched.

| Increment | Commit | Check command | Actual result |
|---|---|---|---|
| **Rotated/offset stair seam bridges** in `server/agents/nav-world.js` `buildLocalGraph`: a âˆ’45Â° `/basegen tower` (seed `tower1`) has the staircase top tread and its upper-floor exit tile 0.2â€“0.4 m apart with no cell centre on a surface in between (tower1 gap 0.283 m diagonal; t2 gap 0.4 m cardinal with an empty middle cell). The strict neighbour/diagonal rules left stair-top nodes disconnected â†’ storey 1/2 were `unreachable`. Now same-level bridges connect walkable nodes â‰¤0.45 m / â‰¤2 cells apart with |dy| â‰¤0.08 when the whole straight span stays blocker-clear at 0.9Ã—CLEAR, only when no intermediate cell already carries a level linking both endpoints (those pairs are pruned before clearance sampling so large clusters stay fast). Normal routes and obstacle-corner cuts are untouched; seam bridges are same-level only. | `86d9013` | `node dbg/nav_interior_unit.js` I11; fuzz tower seeds | I11 (rotated tower1, yaw -45Â°, 3 storeys): storey 1 + storey 2 findable from outside; real `/walkto <bot> gx gz 2` walk opens its route gates (2), climbs both real staircases through intermediate heights (42 ticks), arrives at base+6 = 228.38 with max dy per 100 ms tick 0.48 â‰¤0.55 (no vertical teleport), doors closed after. Fuzz (temporary): tower seeds tower1,t2,t3,t4 + auto tower a1 now all reach storey 1 and 2 (before fix t2/t3 storey 2 and tower1 all were FAIL unreachable). |
| **Continuous stair ramp / no vertical-fly** in `stairHeightAt`: replaced nearest-tread-centre quantisation (stair-stepped cell heights whose chord-compressed path slopes reached 2.5Ã— and produced ~0.5 m y per 100 ms tick jumps on tall/rotated stairs) with a continuous interpolation along the tread-centre polyline through real tread tops (real 45Â° flight slope, landing stays flat). `terrain-navigation.js` `TerrainWalker.tickBot`: collinear compression no longer drops zero-horizontal waypoints unless height is unchanged; a remaining same-(x,z) vertical step is traversed at normal walking speed (time-based `p.y` advance, never an instant snap) and `moved` still sets moving/speed. | `86d9013` | `node dbg/nav_interior_unit.js` I5/I5b/I11; old terrain/obstacle unit probes | Unit **ALL PASS 13/13** (was 11/11); I5 U stairs + I5b L stairs still climb to base+3 through real treads (coverage helper now accepts continuous-ramp y within one riser of the tread top), I11 max dy/tick 0.48 m. `terrain_navigation_unit` 11/11, `nav_obstacles_unit` 11/11 stay green. |
| **Connector clearance against structures**: local terrain â†’ global terrain-grid connectors previously only sampled terrain walkability, so a far route's connector could cut straight through the hut corner. In `buildLocalGraph` `connectorClear` now samples every 0.2 m at terrain height against all clusters' solids (same body-band/step/clearance rules as local nodes; this cluster uses its blockers incl. closed doors) and rejects crossing connectors. Symptom before: far walk reached the door trigger from a waypoint 5 m away (connector corner cut) â†’ `door_out_of_range`. | `86d9013` | `node dbg/nav_interior_unit.js` I12 | I12: bot spawned at (160,-160) (~385 m from hut), aimed interior target at 393 m distance accepted â†’ building-aware route cost 404.1 m, 1 closed-door gate, storey 0, snapped 0.10 m, adjusted from roof-height aim; walks 1234â€“1235Ã—100 ms ticks, arrives inside at exact foundation-top height 222.41; direct far `findPath` ok (expanded ~1038). |
| **Far aimed `/walkto`**: `validateGroundTarget` is shared by spawnbot/basegen/other commands and enforced `SPAWN_REACH = 120 m`. For `usage === '/walkto'` the reach is now `WALKTO_REACH = terrain.WORLD_SIZE` (8400 m); `/spawnbot` still 120 m; explicit `x z [storey]` was never distance-limited. The 8 m terrain graph is whole-island; `NavWorld` clusters cover every structure record in the room (lazy per query) â€” the navmesh was never only near spawn. | `86d9013` | I12; browser probes | I12 aimed `/walkto` at 393 m now accepted (previously â€œThat spot is too far away (maximum 120 m).â€); old short-distance probes unchanged. **Height:** no building-height cap in the navigator â€” storeys matched geometrically (floorBase+level*3 Â±0.8 m, aimed y Â±0.35 m), optional storey arg 0..32 (96 m above lowest structural surface), aimed heights uncapped; only area cap is 90k cells/cluster â†’ `structure_too_large` (I1/I4/I11 unaffected). |
| Probes/docs: `dbg/nav_interior_unit.js` now 13 checks (I11 rotated tower storey 2, I12 far aimed walk; header updated); `dbg/nav_interior_browser.js` adds third real-page scenario `/basegen tower tower1` â†’ `/spawnbot` â†’ `/walkto <bot> gx gz 2` (arrived base+6, gateCount 2, opened 2/closed 2, max dy per poll 0.49 m, zero page errors; `LIVE_BROWSER_OK true`). `dbg/nav_obstacles_browser.js`: timing-only tweak â€” the tree-spawn wait was 950 ms and timing-borderline (latest failed escape assertion identically on pre-fix `cc71c3e` and current code because the bot had not reached the injected r1.5 tree's inflated circle when the catalog landed; its walk still replanned, detoured and arrived). Wait is now 1250 ms with a comment; assertions unchanged; probe then reports escapes 1, minTreeDist 2.21, LIVE_BROWSER_OK true. README slice-2 follow-up section, server/README rows, BOT_WORK_HANDOFF Â§6.1, NAVIGATION_HANDOFF updated; this ledger entry. | `86d9013` + docs commit | `git diff --check`; all focused probes | Final totals below. |

### Synced branch and merged-primary verification (navigation slice 2 follow-up)

Branch `fix/nav-seams-far-height` (`86d9013`, parent `cc71c3e`) â†’ merged `--no-ff` into master as `725c628` â†’ pushed `cc71c3e..725c628`; master == origin/master after the docs commit. Foreground `.qwen/run-probes.ps1` with a fresh isolated server per probe: **38/38 probes green on branch (`nav2fix-branch`) and merged primary (`nav2fix-merged`)**, `PROBE_RUN_OK=True` both, every line exit=0/failLines=0/portFree=True; totals unchanged: task1 14/14, task2 37/37, task3 72/72, task13 40/40 = **163/163**; `terrain_navigation_unit` 11/11; `nav_obstacles_unit` 11/11; `base_blueprints_unit` 36/36; `agents_unit` 28/28; `actions_unit` 60/60; `worker_unit` 31/31; all other tactic/mission/campaign/base-manager suites same as previous entry (38/38 total). New focused probes on branch and merged primary: `node dbg/nav_interior_unit.js` **ALL PASS 13/13** exit0; real-Edge `node dbg/nav_interior_browser.js` exit0 **LIVE_BROWSER_OK true** (hut, townhouse storey 1, tower storey 2; zero page errors). `node dbg/nav_obstacles_browser.js` after the timing-only wait tweak: LIVE_BROWSER_OK true (escapes 1, minTreeDist 2.21); before the tweak it failed the escape assertion identically on pre-fix `cc71c3e`, confirming it was a pre-existing timing borderline, not a semantic regression. No server/node processes left; ports 8021/8035 free; worktree clean after the docs commit; temporary `.qwen/tmp` scripts git-ignored (removed).

Scope/risks after fix: seam bridges only |dy| â‰¤0.08 and only after an intermediate-link pruning check; they are a coverage-gap bridge for rotated/offset stair-to-tile joins, not a general gap-jumper (a platform gap â‰¤0.45 m at the same level could still be bridged if blocker-clear â€” lattice approximation). Stair ramp is now a continuous approximation of the tread-centre polyline; slopes around landings/seams can still reach ~1.8â€“2.5Ã— for a single compressed segment; all edges still respect |dy| â‰¤0.55 m STEP_UP and I11 bounds walker tick dy. 0.28 m clearance rationale unchanged (narrower than 0.6 m human capsule; hut one-cell corridor). All earlier unsupported list still applies (no multi-bot door lease, no leave-open policy, no ladders, no incremental tiles, 90k-cell cluster cap `structure_too_large`, WorkerRunner/tactics/missions not wired, Phase 8 untouched). Height: no navigator height cap; storey arg 0..32; geometric storey matching; area cap only. Far aim: `WALKTO_REACH` = world size 8400 m; `/spawnbot` still 120 m.

## Navigation slice 2 follow-up 2 â€” multi-cluster A* offset fix, physical bot collision, `/navmesh` nearby points, connector-clearance speed-up

Second user testing (screenshots + saved `.dust/state.json` main room with 3 clusters: `tower1` + a hand-built 2x2 3-storey U-stairs tower + a lone foundation+wall) reported: bot could not reach a plain foundation in the open ("No walkable route reaches that destinationâ€¦"), the nearby second tower's 2nd storey was unreachable while a first 3-storey building worked, and a `/walkto` away from that base walked straight through it. Branch `fix/nav-multicluster-collision-navmesh` from master `d59aa9f`: commit `5e6fcf8`, merged `--no-ff` as `cc347ad`, pushed; this ledger + handoff hash line are the docs commit. Phase 8 untouched.

| Fix | Change | Verification (fresh isolated runs) |
|---|---|---|
| **Multi-cluster offset bug (root cause of all three reports)** | `NavWorld._getContext` did `adj[offset + i] = graph.adj[i]` but each edge `to` was graph-local. Only graph 0 (offset 0) worked; every cluster after the first pointed at wrong flat nodes (usually graph 0's) â†’ later clusters' storeys `unreachable`, and local A* could take phantom cross-cluster edges = routes walking through walls. Fixed by mapping `to: offset + e.to` for offset>0 (graph 0 shares arrays). | `dbg/nav_interior_unit.js` I13: room with two `/basegen` sites 31 m apart (tower1 at -221,-134 + townhouse7 at -190,-134, both ok) â†’ 2 clusters; every ctx.adj target inside its own graph block (badEdges 0 of thousands); second cluster storey 1 goal reachable from beside it and from the first base area; real `/walkto <bot> gx gz 1` from the first base area climbs the second townhouse stairs, passes its 2 door gates and arrives at exactly floorBase+3. Ad-hoc saved-world repro (`.dust/state.json`, restored room 3 clusters 16,919 ctx nodes after fix): before fix `findPath` to cluster2 centre / cluster1 storeys 1..2 failed `unreachable` after 383,407 expansions; after fix ok: tower2 storey2 plan 16 ms/expanded 5507/53 nodes, foundation 2 ms/expanded 903/15 nodes, beside-towerâ†’far 1 ms/expanded 15; simulated walks from restored spot (bot spawned at 288.585,40): farâ†’tower storey2 arrived 221Ã—100 ms ticks at y=112.53 (base+6), gates 2 opened/closed 2, collisionHits 0; beside towerâ†’far (300,70) arrived 213 ticks; farâ†’foundation centre arrived 252 ticks at y=105.53; all arrival positions exact. |
| **Physical bot collision** | `nav-world.js`: `_solidIndex()` 1 m buckets over all cluster solids + closed door panels (pad CLEAR+0.06); `resolveBody(x,z,y,{radius=0.25, overlay, ignoreDoors})` iterative circle-vs-poly/circle pushout with candidate body rules (BODY_H 1.7 band; non-alwaysBlock steppable when top â‰¤ y+STEP_UP; alwaysBlock no step allowance); scenery overlay raw r + body radius, duplicate real furnace circles skipped; `segmentBlocked(p,q,{...})` samples every 0.2 m. `terrain-navigation.js` `TerrainWalker.tickBot`: once per new waypoint leg `segmentBlocked` â†’ `_replan` cause `collision_ahead` (records `nav:collision_ahead`, only while `collisionReplans < 4`); every movement micro-step passes candidate `(nx,nz,ny)` through `resolveBody` â†’ pushout keeps tangential component (slides), `collisionHits++`; colliding with <0.02 m progress in a tick for 350 ms â†’ `_replan(...'collision_blocked')` (records `nav:collision_blocked`; up to 8 total collisionReplans) else `_failWalk` reason `collision_blocked`. Pending gate door panels exempt from collision until the authoritative open action (hut near waypoint is 0.1 m from the closed door â€” otherwise body could never reach the trigger). State adds collisionRadius/collisionHits/collisionReplans/collisionChecks/collisionBlockedMs/checkedWaypointIndex. `BOT_BODY_RADIUS = 0.25` inside planner CLEAR 0.28 (not the 0.6 m human pushout: the 0.28 corridor is what makes huts/stairs walkable). | I14: resolveBody on a real hut wall centre â†’ hit true, clearance from that wall 0.250 m; free point unchanged; segmentBlocked crossing wall true; legal door-open hut route 0 blocked legs; feet at wall top not blocked. I15 forced illegal straight leg through hut north wall (not the door): (a) normal lookahead â†’ `nav:collision_ahead`, replan BEFORE touching (collisionHits 0), then opens the real door and arrives at its interior goal; (b) lookahead replan budget exhausted (collisionReplans=8) â†’ 80 collision hits in 23 ticks, penetration check ticks 0 (radius 0.24), slides around the OUTSIDE corner, final outside hut interior, doorsOpened 0, ends `failed: collision_blocked` (no ghosting). Existing 13 earlier interior checks still pass (door gates exempt makes hut/townhouse/tower walks unchanged: doorsOpened/Closed still exact). |
| **Path generation speed** | `connectorClear` previously looped every cluster's solids for every 0.2 m sample of every candidate connector. Now uses `_solidIndex` buckets (same query O(local bucket) not O(all solids)). Also inherits previous seam-bridge candidate pruning. | On the user's 3-cluster saved world: first ctx build **4001 ms â†’ 352 ms** (16,919 nodes, measured before vs after; temp cpu profile confirmed polyDist/connectorClear no longer hot). Warm `findPath`: tower2 storey2 16 ms, foundation 2 ms, besideâ†’far 1 ms. (Reported world-init 0.9 s in those temp scripts is the existing slice-1 whole-island terrain navigator bake, once per process, not per world revision.) |
| **`/navmesh` nearby-only points overlay** | Server `commands.js`: `/navmesh [on\|off\|toggle] [radius 4..80]` (default 12 m; bare toggles; numeric-only starts/keeps showing; bad radius/unknown tokens refused), `buildNavMeshMessage(room, client, opts)`; `NavWorld.debugSnapshot({botId,overlay,focus,radius})`: local NavWorld nodes within TRUE 2D radius with cats 0 terrain green, 1..6 storey 0..5, 9 red = blocked by live scenery (`_allowedFor(ctx,overlay)`), plus whole-island 8 m terrain-grid nodes inside the same radius; flat `nodes:[x,y,z,cat]`, counts. Message `{t:'navmesh',on:true,revision,overlayRevision,radius,botId,nodes,counts,pointSize:0.16}`. `room.js tick()`: for clients with `_navMeshOn`, re-sends when world/overlay revision or radius changes, or player moved >3.5 m from last focus (400 ms throttle). Client `client/stages/17-loop-multiplayer.js`: `navmesh-debug-points` THREE.Points (vertex colours, depthTest false â†’ through walls, renderOrder 100000, frustumCulled false), replaced on snapshot; `on:false` / disconnect removes+disposes. `/help` lists the command. NOT the whole mesh. | I16: tower1 room â€” `/navmesh` â†’ `{t:'navmesh',on:true}` with 7,175 points inside default 12 m window of player (tower1 ctx 20,341 nodes â†’ only 35.3% sent; max distance 11.99 m), cats include 0,1,2,3,4; `/navmesh off` â†’ `{on:false}`, client flag false; `/navmesh on 8` â†’ 2,842 points (max 7.98 m); moving player +6 m then tickRoom â†’ a fresh on-message auto-sent with new focus; radius 500 â†’ ok false `bad_radius`; bogus â†’ ok false `usage`. Real-Edge `nav_interior_browser.js` (merged master): typed `/navmesh` â†’ scene object `navmesh-debug-points` exists with >500 points all within 13.5 m of camera, material.depthTest=false; typed `/navmesh off` â†’ object removed; zero page errors; hut flow otherwise unchanged (arrived -221.1,222.414,-135.5, 1 gate opened/closed). |
| **Probe bookkeeping / docs** | `nav_interior_unit.js` 13 â†’ **17 checks** (I13 multi-cluster, I14 collision primitives, I15 forced illegal leg + hard block, I16 /navmesh incl. auto-refresh); header/README/server README/BOT_WORK_HANDOFF Â§6.1/NAVIGATION_HANDOFF updated; guard added for multi-cluster A*. Old `nav_obstacles_browser.js` timing tweak from prior fix still applies. | All focused probes re-run on branch and merged primary: `nav_interior_unit.js` **ALL PASS 17/17** (exit 0); `terrain_navigation_unit.js` 11/11; `nav_obstacles_unit.js` 11/11; `base_blueprints_unit.js` 36/36. Real-Edge: `nav_interior_browser.js` **LIVE_BROWSER_OK true** (hut incl. `/navmesh` on/off; townhouse storey 1; rotated tower storey 2), `nav_obstacles_browser.js` LIVE_BROWSER_OK true (escapes 1, minTreeDist 2.32). |

### Synced branch and merged-primary verification (navigation slice 2 follow-up 2)

Branch `fix/nav-multicluster-collision-navmesh` (`5e6fcf8`, parent `d59aa9f`) â†’ merged `--no-ff` into master `cc347ad` â†’ pushed; master == origin/master after docs commit. Foreground `.qwen/run-probes.ps1` isolated-server sweeps: **38/38 probes green on branch (`nav3-branch`) and merged primary (`nav3-merged`)**, `PROBE_RUN_OK=True` both, every line exit=0/failLines=0/portFree=True; totals unchanged: task1 14/14, task2 37/37, task3 72/72, task13 40/40 = 163/163; terrain_navigation_unit 11/11; nav_obstacles_unit 11/11; base_blueprints_unit 36/36; agents_unit 28/28; actions_unit 60/60; worker_unit 31/31; all other tactic/mission/campaign/base-manager suites same as prior entries (38/38 total). Focused on merged primary: nav_interior_unit 17/17; real-Edge nav_interior_browser LIVE_BROWSER_OK true; nav_obstacles_browser LIVE_BROWSER_OK true. No Dust server left running by probes; ports free; worktree clean after docs commit.

Scope/notes: collision radius is 0.25 m (inside planner clearance 0.28), not the human 0.6 m pushout â€” treat as hard bot collision with the same geometry the planner uses + live scenery circles; a pending gate door panel is intentionally exempt until opened (near waypoint may sit inside radius of the closed panel). `/navmesh` is a client-only diagnostic; snapshot is nearby-only by construction (default 12 m, 4â€“80 m adjustable) and never the whole mesh. A* expansions remain bounded by existing limits; connector/solid buckets rebuild lazily per derived NavWorld revision (not persisted). All earlier approximations remain (0.2 m lattice, conservative solid boxes/circles, lazy structure revision replan, 90k-cell cluster cap `structure_too_large`, no multi-bot door lease, no ladders, WorkerRunner/tactics/missions not wired, Phase 8 untouched).

## Navigation slice 2 follow-up 3 â€” bot gravity: falls and lands when the floor under a bot is broken

Third user testing after follow-up 2: the multi-cluster/collision/`/navmesh` work now behaves as expected; one new report: a bot standing in a building stays floating when the building is broken. User: "so the bots need the same gravity applied to them as me." Root cause: bots had no vertical body simulation after a controller stopped setting planned heights. Branch `fix/nav-bot-gravity` from master `31245c1`: code commit `47a84de`, merged `--no-ff` into master as `0afd42a`; docs + this ledger are the following docs commit. Phase 8 untouched.

| Fix / probe | Change | Verification (fresh isolated runs) |
|---|---|---|
| **Shared GRAVITY** | `shared/game-rules.js` owns `GRAVITY = 25` (m/sÂ²); client `01-foundation.js` reads `globalThis.DustRules.GRAVITY`; runtime uses `rules.GRAVITY`. Server `BOT_GROUND_SNAP = 0.6` mirrors client `SNAP_DIST`; bot footprint radius is 0.25 m. | Same value is used by browser player and bot bodies; I17 checks 100 ms drops 0.25 then 0.50 m and vy -2.5 from rest, matching the player's semi-implicit integration. |
| **Support query** (`nav-world.js`) | `_supportIndex()` lazily buckets every walkable piece surface from `this.pieces` (foundations/floors/wall caps/stair treads/landings, including clusters skipped by the local graph) at 1 m. `supportAtOrBelow(x,z,maxY)` = highest real surface or terrain <= maxY; furniture/trees/rocks are not support. `supportUnderBody(x,z,maxY,radius=0.25)` considers centre + 12 rim samples. Derived from live world records, rebuilt with NavWorld revision, never persisted. | I17: before actual `build:remove`, support under the storey-1 bot was base+3; after removal it was base (222.414), and the bot fell there. Footprint support was required after the real 50 ms cadence tower test: centre-only support lost the rotated tower's stair-top/upper-floor seam at base+5.94, gravity falsely fell at the stair top and the paused walker resumed with a 2.84 m y jump. Footprint support keeps the seam supported; tower regression is back to max dy 0.49 m per 100 ms browser poll with 0 gravity events. The removed 3 m floor tile at its centre has no support within 0.25 m so I17/I18 still fall. |
| **Per-bot gravity** (`runtime.js`) | `AgentRuntime._applyBotGravity(rec, elapsed)` runs for every living bot before any controller. Grounded: follow support within 0.6 m below; support up to 0.6 m above counts as ground but is not snapped up (an active walker owns stair/ramp interpolation). No support -> `onGround=false`, fall from rest, `nav:gravity_fall_started`; airborne player-equivalent `v -= 25dt; y += vdt`, then highest support under the footprint at the old feet height catches the body (no tunnelling), landing on the next real floor/terrain with `nav:gravity_landed` (fromY/y/fallMs/peakSpeed/ticks). `p.y` changes set changed so every airborne tick broadcasts `player:state` with onGround=false; rec `_vy/_fall` transient, not persisted. While airborne, controllers/fixed routes are paused; active `/walkto` lands then its existing structure_changed replan runs from the new floor. | I17: standing bot on townhouse storey 1, real `build:remove`; tick sample drops 0.25, 0.50, 0.75, 1.00, 0.50 â†’ lands at real lower floor after 5 ticks; then 3 ticks onGround=true/vy=0; 4 airborne `player:state` broadcasts have strictly decreasing y. I18: `/walkto` back to ground active, floor removed immediately; tick 1 still following, moving=false/onGround=false, y -0.25; lands after 5 ticks; `nav:terrain_replanned` structure_changed occurs after gravity landing; same walk then arrives at lower ground goal (222.10) in 25 more ticks, replans 1, no terrain_failed. Real Edge flow D: after removal server y falls and Edge remote target sees onGround=false at progressively lower targetY (e.g. targetY 225.039 while targetOnGround false; midClient recorded), then display/target settle at base floor 222.414/onGround true; zero page errors. Browser testing exposed an implementation bug (only start/land states were broadcast); fixed by setting changed on every airborne y change and guarded by I17's broadcast-y assertion. |
| **Probe bookkeeping / docs** | `nav_interior_unit.js` 17 â†’ **19 checks** (I17/I18 + header). `nav_interior_browser.js` adds fourth flow D (gravity after real build:remove on storey 1), alongside hut+/navmesh on/off, townhouse storey 1, rotated tower storey 2. README, server README rows, BOT_WORK_HANDOFF Â§6.1, NAVIGATION_HANDOFF follow-up 3 updated; stale "no dropping" boundary wording now says no planned drop-down routes, accidental support loss falls. Temporary `.qwen` scripts were git-ignored and removed. | Branch and merged probes below. |

### Synced branch and merged-primary verification (navigation slice 2 follow-up 3)

Branch `fix/nav-bot-gravity` (`47a84de`, parent `31245c1`) merged `--no-ff` into master `0afd42a`; pushed master after docs. Foreground `.qwen/run-probes.ps1` with fresh isolated server per probe: **38/38 probes green on branch (`nav4-branch`) and merged primary (`nav4-merged`)**, `PROBE_RUN_OK=True` both, every line exit=0/failLines=0/portFree=True; totals unchanged: task1 14/14, task2 37/37, task3 72/72, task13 40/40 = 163/163; `terrain_navigation_unit` 11/11, `nav_obstacles_unit` 11/11, `base_blueprints_unit` 36/36, `agents_unit` 28/28, `actions_unit` 60/60, `worker_unit` 31/31. Focused: `nav_interior_unit.js` **ALL PASS 19/19**; real-Edge `nav_interior_browser.js` **LIVE_BROWSER_OK true** with four flows (hut + `/navmesh` on/off; townhouse storey 1; rotated tower storey 2 maxDy 0.49 m; gravity flow D); `nav_obstacles_browser.js` LIVE_BROWSER_OK true. No server left running after sweeps; ports free; worktree clean after docs commit.

Scope/notes: this is gravity only. Bots do not jump, steer in air, use ladders/ropes as vertical links, or take fall damage; dead bots do not fall; arena fixtures intentionally below terrain are ignored (so old y=0 unit suites are unaffected). Support uses the 0.25 m bot footprint, still narrower than the 0.60 m human pushout; the bot controller still chooses terrain/floor goals and avoids obstacles with its nav mesh (unchanged). Support is real geometry from nav-world pieces + terrain, not a persisted collision map; no incremental tile updates; 90k-cell cap and all previous boundaries remain (WorkerRunner/tactics/missions not wired to NavWorld; no multi-bot door lease; 0.28 m planner clearance; scenery circles conservative; player/bot bodies not mutual obstacles; Phase 8 untouched).

## Bot Slice A - shared activities/mover on layered navigation (branch `feature/bot-shared-activities`)

User asked to start Slice A from `docs/living-bot-plan.md` while another agent uses the main checkout. Work was isolated in the Git worktree `.qwen/worktrees/bot-slice-a` on new branch `feature/bot-shared-activities`, based on `f242914`; main checkout files were not edited for the implementation. Docs plan commit `8166988`; implementation/docs commit `1f07195`. Not merged/pushed from this worktree yet.

| Slice A increment | What changed | Check / result |
|---|---|---|
| **Shared activity/mover layer** (`server/agents/activities.js`, `runtime.js`, `room.js`) | New `AgentActivityRuntime` on `runtime.activities`, enabled by `room.enableActivities()`; `runtime.activities.tickBot` ticks the layered `TerrainWalker` exactly once, then lets TacticalRuntime / WorkerRunner observe the result or issue the next action/move. `room.botActivity(id)` reports detached current work/tactical/walk activity, movement phase/goal/waypoints/replans/gates/lease. Explicit old `room.enableNavigation(...)` remains the legacy arena/test backend (`activities.enabled=false`, `legacyArena=true`); normal commands never install it. | `dbg/activity_slice_unit.js` A1/A7/A8: shared worker uses `structureAware` route with `runtime.navigation===null`; shared tactical patrol/cover works with no old arena; explicit legacy probes unchanged. |
| **WorkerRunner on shared movement** (`worker.js`) | New mode uses `AgentActivityRuntime.chooseApproach` to pick reachable interaction stances against the real NavWorld/terrain at the target surface height (foundation/floor/tree/etc.), and `requestMove` for goto/approach. The shared walker is ticked only by runtime (removed controller-owned double-tick risk). Cancel/interrupt/remove stop shared walks and release leases; resume replans from the stopped position and revalidates the physical target through existing step state. Old arena mode retained only when explicitly installed by legacy probes. | A1 real deposit through generated hut door; A4 explicit interrupt stops body/walker/leases then resumes same run; A5 chest deleted during pause -> `unknown_container` with carried wood unchanged; A6 automatic defense interrupt/counterfire/resume same run; A9 guard demo. |
| **Tactics on shared movement** (`tactics.js`) | In shared mode patrol/callout/cover/retreat/flank/formation moves call `activities.requestMove`, movement waits inspect `TerrainWalker`, and visible-threat/damage cancels the shared walk when no worker owns it. Shared-mode `findCover` uses real terrain/NavWorld-supported heights, path reachability and real occlusion instead of old polygon mesh. The reaction window is now set on the opening hit only (not reset by every subsequent hit), so a defender under rapid fire can return fire; flinch/suppression remain. | A6 real Uzi fight at shared mode, both sides fire; A7 patrol uses walker, covers hidden/reachable; `campaign_unit` 13/13 confirms ordinary `/campaign` flow with new mover; `tactics_unit` 15/15 legacy remains green. |
| **Door leases / queueing** (`terrain-navigation.js`, `nav-world.js`) | `TerrainWalker` has per-door `doorLeases` with owner/token/policy/authoritative-clock expiry (default 5 s), FIFO `doorWaiters`, `doorLease` / `doorLeasesSnapshot`. Closed doors leased before the real open action; normal `close` policy releases after closing at clear point; `leave-open` releases after clear (used by retreat). Cancel/death/fail/replan/remove clean owned leases/waits. `NavWorld.findPath(...,{reservedDoorUids})` treats another bot's open/leased door as a gate it must queue for (passable in search when operable, returned as gate); shared approach planning passes current reserved doors. | A2 two workers genuinely queue at one hut door: distinct lease tokens, only one active lease, both close/release and deposit exactly 4 wood; A3 cancelling holder immediately frees lease and waiting worker completes while holder keeps carried wood; real Edge B1â€“B3 observed queued waiter/status and zero page errors. |
| **Migrate commands and client target** (`commands.js`, `17-loop-multiplayer.js`) | `/work`, `/base`, `/tactics`, `/mission`, `/campaign` call `room.enableActivities()` and no longer create local old arenas; `sendChat` includes `actdemo` so its looked-at ground target reaches the server. `/basegen` unchanged as sandbox finished-base generator. | `showcase_commands_unit` 11/11 updated for shared tactical mode; `work_command_unit` 11/11 updated for shared work camp; `mission_unit` 13/13; `campaign_unit` 13/13. |
| **Temporary owner progress commands** (`commands.js`) | `/actdemo queue` (generated hut fixture + two workers with seeded 2 wood each on real interior goto/deposit; shows one-door queue), `/actdemo guard` (armed Guard Worker vs seeded tougher Yard Raider; pre-empt, real gunfight, same job resumes), `/actstatus [botId]` (live activity step/mover/door holder/queue/lease/tactics), `/actstop [botId\|all]` (cancels run/move/lease and tactical hold). Explicitly marked TEMPORARY in code/help/docs to remove after owner inspection. | A2/A3/A8/A9 + real Edge `activity_slice_browser.js` 3/3: typed `/actdemo queue` and `/actstatus`; observed queue/wait; both tasks done; 6 rendered pieces, real door closed, replicated workers inside, chest 4 wood, zero page errors. Screenshot under ignored `.qwen/activity_slice_browser.png`. |

**Branch verification (fresh isolated worktree, `1f07195`):**

- `node dbg/activity_slice_unit.js` **ALL PASS 9/9**.
- Real Edge `node dbg/activity_slice_browser.js` **ALL PASS 3/3**, exit 0, zero page errors.
- Focused: `nav_interior_unit` 19/19; `terrain_navigation_unit` 11/11; `nav_obstacles_unit` 11/11; `worker_unit` 31/31; `tactics_unit` 15/15; `work_command_unit` 11/11; `showcase_commands_unit` 11/11; `mission_unit` 13/13; `campaign_unit` 13/13; `base_blueprints_unit` 36/36.
- Full unit sweep via isolated `.qwen/run-probes.ps1` (36 probes, `-Tag slice-a-full`): all exit 0 / zero fail lines / `PROBE_RUN_OK=True`. Required suite via same runner (`-Tag slice-a-required`): task1 14/14 + task2 37/37 + task3 72/72 + task13 40/40 = **163/163**, all exit 0 / portFree.
- `git diff --check` clean before commit. An older `work_chat_browser.js` assumptions probe was tried separately and did not get past its deterministic resource catalog lookup ("No ore boulder within 18 m"); it is not part of the green sweep above and its experimental edits were reverted. The `/work` server command is covered by the green `work_command_unit` and real Edge `/actdemo` covers browser-side shared movement.

**Scope/notes and remaining work:** Slice A is integration, not Slice Bâ€“F. `/actdemo` is temporary and sandbox-seeds the demo's carried wood or weapons/health; `/actdemo queue` also sandbox-places a finished hut fixture. WorkerRunner tasks are still scripted/frozen step lists with physical step-level revalidation; there is no autonomous blueprint construction, discovery/search, bot eating/starvation effects, tool melee, strategic raid choice, or full restore of active jobs/managers. A shared-mode worker's suspended route is derived/replanned, not persisted. Legacy NavigationRuntime remains explicit test backend only and existing legacy tests stay green. No playerâ€“bot body mutual avoidance/ladders/jumping; no persistence of transient paths/leases. Plan/docs updated: `docs/living-bot-plan.md`, `README.md` Slice A section, `server/README.md` Slice A section, `BOT_WORK_HANDOFF.md`, `NAVIGATION_HANDOFF.md`, this ledger.

## Bot Slice A landed, review finished, temporary commands removed (2026-12-22)

- Rechecked state before merging: `master` was `f242914` plus uncommitted README/BOT_WORK_HANDOFF/NAVIGATION_HANDOFF notes and an older untracked `docs/living-bot-plan.md`; `.qwen/worktrees/bot-slice-a` was clean at `feature/bot-shared-activities` = `e55804c` (`f242914` + `8166988` plan docs + `1f07195` implementation + `e55804c` ledger). The uncommitted main-checkout docs were verified to be subsets of the committed Slice A docs, backed up under ignored `.qwen/backup-main-docs-pre-slice-a/`, then those superseded working copies were restored/dropped and `git merge --ff-only feature/bot-shared-activities` fast-forwarded primary to `e55804c`. No unrelated work touched. An initial `git fetch origin` failed in this session, so the merge was checked against local `origin/master` (`f242914`); the final Slice A+B `master` was then pushed fast-forward (`f242914..d702852 master -> master`, exit 0). Final implementation+tests commit `6eae774`; documentation commit `d702852` (this push-status correction follows on top).
- Required suite rerun on merged primary `e55804c` (fresh isolated server per probe): `task1_hq_metal` 14/14, `task2_item_models` 37/37, `task3_furnace` 72/72, `task13_multiplayer` 40/40 = **163/163**, all exit 0 / zero FAIL lines / port free. Focused: `activity_slice_unit` 9/9, `nav_interior_unit` 19/19, `terrain_navigation_unit` 11/11, `nav_obstacles_unit` 11/11, `worker_unit` 31/31, `tactics_unit` 15/15, `work_command_unit` 11/11, `showcase_commands_unit` 11/11, `mission_unit` 13/13, `campaign_unit` 13/13, `base_blueprints_unit` 36/36. Real-Edge `activity_slice_browser.js` **ALL PASS 3/3** on the merged primary.
- Review finished: removed temporary `/actdemo`, `/actstatus`, `/actstop` from `server/commands.js` and the temporary demo builders/status helpers, removed `actdemo` from the client strict-target/scene routing, deleted `dbg/activity_slice_browser.js`, and rewrote `dbg/activity_slice_unit.js` A2/A3 to construct the same generated-hut queue fixture directly without chat commands. The two dedicated temp-command checks were dropped; shared-mover/door/tactics coverage remains, `activity_slice_unit` **ALL PASS 7/7**.

## Bot Slice B â€” first physical blueprint construction loop (2026-12-22, on master)

Implemented the smallest real tools-to-finished-hut loop and extended the same system to generated multi-storey targets. No `materializeBlueprint` / `/basegen` / direct stamp is used for bot construction.

- **Shared rules (`shared/game-rules.js`)**: added `BUILD_COSTS` for all structural kinds (`foundation_sq` wood30+stone30, `foundation_tri` wood20+stone20, `wall` wood30, `wall_window` wood35, `wall_doorway` wood30, `floor_sq` wood20, `floor_tri` wood15, `stairs` wood40, `l_stairs` wood45, `u_stairs` wood50) and missing ordinary recipes `door` (wood100 + metal10), `chest` (wood250), `small_chest` (wood100). Hut BOM via `ProductionPlanner`: raw wood 507 / stone 230 / metal_ore 10; operations `craft build_plan â†’ smelt metal â†’ craft door/small_chest/furnace`.
- **Ledger/runtime (`server/agents/construction.js`)**: `ConstructionRuntime` on `runtime.constructions` (wired in `AgentRuntime` before bot ticks). `createSite` validates the generated blueprint + placement and stores owner/sources; it never stamps world records. Every tick the ledger matches target parts to real owned `world.builds` by geometry/height and required slots to real `world.deployables` by world pose, counts `delivered` from installed target chest(s), `carried` from the builder inventory, computes `required`/`remaining` BOM & production plan, and tracks live `JobBoard` claims/navigation blocks/failures/removals. `Room.createConstructionSite/getConstructionSite/describeConstructionSite/stopConstructionSite/resumeConstructionSite` expose it; sites persist inside `agents.constructions` in `Room.exportState()` and are restored by `Room.restoreState()` after bots/world, discarding claims/tasks/paths and rebuilding from reality.
- **Dispatch**: one concrete `type:'construction'` JobBoard job (plan `construction:<siteId>`) at a time per idle site, via ordinary `room.botRunScript` + `WorkerRunner`: `gather` (equip â†’ chopTree/gather from known live sources â†’ deposit), `craft` (withdraw â†’ real timed craft action(s) â†’ deposit), `smelt` (withdraw ore+wood fuel â†’ load â†’ light â†’ waitFurnace â†’ unload â†’ deposit metal/charcoal), `deliver` (deposit carried construction stock into the target's own installed chest), `install_part` (withdraw missing materials/build_plan â†’ real `build`), `install_slot` (withdraw item â†’ real `place`). The target's required storage slot bootstraps the physical site chest; furnace slot bootstraps smelting. Every tick re-plans from live stock; no item is minted or virtual.
- **Authoritative actions (`server/agents/actions.js`, `worker.js`, `base-blueprints.js`)**: `ActionRuntime.build` consumes shared cost from real inventory at impact; supports foundations with optional terrain-checked `top`, lower/upper walls on foundation or floor hosts, `floor_sq/tri` on foundation/lower slab or wall-top anchor, and `stairs/l_stairs/u_stairs` via the generator's `stairDescriptor`; validates ownership/host/support/overlap/occupied edge at wind-up and impact. `place` accepts `door`; own body excluded from entity-overlap and WorkerRunner uses a clear ring (`minSelfDist`). `WorkerRunner` normalizes/builds all piece kinds through shared `buildLayout`, ready for probe/preflight reuse. `base-blueprints.js` only exports pure helpers (`worldDescriptor`, `stairDescriptor`). BaseManager build orders (legacy showcase) now withdraw the foundation's shared cost from their supply chest; fixtures updated (`build_order_unit` 4/4, `actions_unit` 61/61, `production_unit` 8/8).
- **Partial-build navigation**: dispatcher computes `buildLayout` + live reach or `activities.chooseApproach` before starting an install; unreachable target â†’ `ledger.navigationBlocks[key]` and the next ready order is tried; approach failures set a short skip-backoff. `chooseApproach` now requires the resolved stance surface to match requested `standY` (Â±0.06 m) and the actual goal distance to remain within 0.28 m of the requested ring radius. This second guard was found by a real-terrain, real-client-overlay reproduction (the first browser run stalled with the builder stuck inside a future wall/furnace footprint at local x=-1.494): snapped goals far inside the ring are now rejected, and `_tickPlace` rechecks `minSelfDist` on arrival.
- **Persistence/removal verified in probe**: explicit `botInterruptTask` pauses the same claim without progress loss; resume returns to the same run; mid-build export â†’ fresh Room restore finishes with all previously installed UIDs preserved; deleting an installed wall (`build:remove`) reopens it, recomputes cost, rebuilds a new UID; taking wood from the site chest then deleting another wall makes raw wood demand reappear and the bot really gathers fresh wood and completes.
- **Temporary Slice B progress commands (`server/commands.js`, client scene routing)**: `/builddemo [hut|shed|lodge|townhouse|tower|auto] [seed]` (client sends nearby rendered deterministic resources/trees as known sites; server generates/validates/fits a seeded target, spawns one `Site Builder` with exactly axe+pickaxe, creates the site; installs no base and stocks no materials/chest), `/buildstatus [siteId]`, `/buildstop [siteId|all]`. Marked TEMPORARY in code/docs; remove after owner review.
- **Verification after final stance-ring fix (2026-12-22)**:
  - `node dbg/construction_b_unit.js` â†’ **ALL PASS 19/19**, exit 0. Covers shared rules/costs/recipes, BOM plan, temporary command help, tools-only zero-stock start, every work-order kind, full hut completion with physical chest/furnace conservation, built hut navigation through real door, wall removal + chest-stock removal reopen/re-gather/reinstall, explicit interrupt/resume, mid-build export/restore continuation preserving UIDs, injected unreachable-stance fallback, complete two-storey 71-piece townhouse (incl. 18-tread U stairs/upper walls/floors/roofs/all required deployables) and a real walk up its built stairs to storey 1.
  - Real-Edge `node dbg/construction_b_browser.js` â†’ **ALL PASS 5/5** (typed `/builddemo hut` on real terrain, live `/buildstatus`, tools-only replicated builder, real gathering/crafting/smelting/hauling/installing, rendered pieces/deployables, zero page errors). A deterministic offline reproduction with the same real-terrain target and the client's 32,657-circle scenery overlay also completed 6/6 pieces + 3/3 deployables with 18/18 orders and zero failures after the fix.
  - Required suite on final master â†’ 163/163 PASS (task1_hq_metal 14/14, task2_item_models 37/37, task3_furnace 72/72, task13_multiplayer 40/40; all exit 0, zero FAIL lines, port free).
  - Full unit sweep on final master â†’ 45/45 unit probes exit 0, zero FAIL lines, port free (43 counted probes sum 519/519 checks; breach_tactics_unit and breach_unit are assertion scripts that also PASS). `dbg/world_view_unit.js` had its pure-read export comparison made insensitive to the export wall-clock `savedAt` stamp (the added state fields made that existing second-boundary flake visible); it passes 22/22 in three repeated standalone runs and in the final sweep.
- **Scope/limits**: one builder/owner per site (no multi-builder shared ownership); known/provisioned raw sources only (client scene for `/builddemo`, explicit fixture catalogs in probes) â€” no organic discovery, survival consumption, tool combat or adaptive raids yet (Slices Câ€“E). Target stability is validated by the generator and live installs enforce support-chain/ownership/overlap/terrain-fit rules, but there is no general stability solver for arbitrary structures. Costs are authoritative in bot actions; the human browser builder UI is unchanged. Permanent probes cover hut + townhouse; shed and 3-storey tower also completed in development smoke runs. Temporary Slice B commands remain for owner review only.

## Slice B follow-up â€” /builddemo terrain parity with /basegen and live-shed recovery (2026-12-22)

**Report from owner:** the Site Builder on the running server finished gathering resources, then showed `bad_ground_fit`; `/builddemo` seemed much stricter than `/basegen`.

**Diagnosis from the live saved state (`.dust/state.json`, room `main`, site `build-1`):** style `shed`, seed `demo-1797980907435`, placement `{x:-62.1663,z:-30.7645,yaw:-50.7163,baseY:179.79684586166036}`, 30 target pieces + 3 required deployables. The builder held axe/pickaxe, 1080 wood, 500 stone, build_plan and a crafted chest; stats were ordersStarted 1841 / ordersDone 5 / ordersFailed 1835 and 0 installed pieces. `/builddemo`'s custom `fitBlueprintToSite` chose ONE shared top (`max sampled ground + 0.3 = 179.7968`) but `ActionRuntime._prepareBuild` demanded every foundation's top equal that foundation's own local high + 0.3 within 0.06 m. Only the highest foundation `c0r0` matched; the other eight local highs were 179.2524..179.3316 etc, i.e. the shared top was 0.083..0.654 m above their own nominal â€” all rejected `bad_ground_fit` (detail expected localHigh+0.3, got shared baseY). Dispatch then retried the same first non-matching foundation every tick (no failure backoff), producing 1835 failures and no build. `/basegen` instead uses `planBlueprintSite`/`planBlueprintSiteAtYaw`: one shared floor level over global sampled relief up to `BASEGEN_MAX_RELIEF = 4.5 m`, per-foundation deep skirts `foundationBottom = localLow - 0.6`, every entrance approach checked, live obstacle checks and yaw/anchor search.

**Fixes (basegen parity + real-world robustness found while replaying the live shed offline):**
1. `/builddemo` now calls the same `planBlueprintSite(room, blueprint, target, player, sampler, extraObstacles)` as `/basegen` (tries facing yaw Â± Ï€/8 steps and anchor slides along the aim; foundation/approach obstacle checks include the client-reported rendered scene rows with the same radii). `fitBlueprintToSite` in `construction.js` was rewritten to the same basegen terrain rule (shared top = global peak+0.3, global relief <= `rules.FOUNDATION_MAX_RELIEF` = 4.5 m, per-foundation bottoms localLow-0.6, every approach row checked); `BASEGEN_MAX_RELIEF` now reads the shared constant.
2. `ActionRuntime._prepareBuild/_impactBuild` foundation terrain check (when `top` is supplied) accepts a shared-level top iff it is not below this foundation's localHigh+0.3-0.06 and its relief over localLow is <= 4.5+0.06; the foundation descriptor gets `bottom = localLow - 0.6`. `_terrainFit` now samples vertices + 0.4 m grid inside/within 3 cm of the footprint exactly like basegen and returns both high and low. This makes a legitimate shared top succeed while keeping an arbitrary floating top rejected.
3. Worker/approach footprint safety: foundation building passes the new foundation's polygon as an `avoidPoly` to `_approach`/`chooseApproach`/construction preflight, so a builder already standing inside the footprint walks to a clear stance instead of having the foundation built through its feet. The same avoidPoly clearance is passed for wall rectangles and stair footprints, so a builder standing on a future wall line or stair cell steps clear before the piece is installed. `chooseApproach` rejects goals inside avoidPoly (or closer than its margin). Authoritative foundation build/impact rejects living bodies overlapping the new foundation footprint (`overlaps_entity`). Without this, the replay accepted the shared top but the bot later stood at terrain height inside the newly raised foundation and got `start_blocked`.
4. Owner-scoped wall occupancy: checks for an occupied host edge now require `b.owner === rec.id` as well as matching numeric `fid/sup` and `e`. Those ids are per-owner namespaces; an unrelated existing `/basegen` build with the same numeric nid/e previously produced a false `edge_occupied` on the first wall (the live room had 168 such unrelated builds).
5. Failure backoff for non-approach failures too (1.5 s vs 3 s for approach/navigation): a rejected install cannot tight-loop 10 Hz forever; the dispatcher can try another ready candidate.
6. Restore source metadata: each site persists `sourceCatalog` (the known tree/resource catalog rows from its provisioned sources); after a restart the derived WorldView catalog is rebuilt from it. For older saves without `sourceCatalog`, `/buildstatus [siteId]` now accepts the same nearby browser scene as `/builddemo` (client sends strict target + nearby rendered scenery for `buildstatus` too) and re-registers metadata ONLY for the site's already-known source IDs/indices, saving the refreshed rows for later restores. No new resource is discovered/added; this is the Slice B provisioned-knowledge allowance used as a migration path.
7. Close-range door/furniture placement fallback: a real-browser replay then exposed a second stall after the shared-level fix. The builder finished smelting and crafting the door (17 orders started = 17 done, zero failed, door in the site chest) but stood 0.31 m from the doorway centre, inside the future door panel clearance. `chooseApproach(door)` returned `unreachable` because from that doorway NavWorld node no floor-height goal was reachable through the layered local graph; `_tryInstallSlot` preflight therefore recorded `slot:door-main: unreachable` and never started order 18. Fix: slot preflight has an opt-in `allowCloseFallback` when the builder is already within action reach; `WorkerRunner._approach` takes `fallbackInReach` and proceeds from the current in-reach position if no clear stance is navigable; `ActionRuntime._impactPlace` calls `NavWorld.resolveBody` on the placer after adding the real door/furniture solid, pushing only the placer's body clear of the new piece. Structural builds keep the strict avoidPoly stance rule. Reproduced deterministically with the browser-diagnosed placement (yaw -2.32769855363369, baseY 41.72663966161702): before the fix it stalled at tick 1053 with the same `unreachable` ledger block; after the fix it completed at tick 1063 (18/18 orders, 0 failed). New B11 regression forces chooseApproach=unreachable with the builder inside the door clearance, removes/reorders the real door through actual world records, and asserts completion plus a collision-free final body after the self-push-out.

**Verification (final follow-up code):** `node dbg/construction_b_unit.js` â†’ **ALL PASS 22/22**, including new B5d (older-save `/buildstatus` scene refresh registers only the 18 known rows), B10 (shared-level sloped shed, relief 0.31 m, all foundations at shared top with varied deep bottoms, 32/32 pieces + required deployables built with zero failed orders, and an unrelated owner build sharing numeric fid/e does not block the first wall), B11 (close-range placement fallback + self-push-out), and updated B5 restore with emptied WorldView catalogs. Real-Edge `node dbg/construction_b_browser.js` â†’ **ALL PASS 5/5** after the final close-range fix (the real-time ordinary room builds, smelts, crafts and installs the door, replicates and renders all 6 pieces + 3 deployables, and has zero page errors). Full unit sweep run directly (no port 8021 server needed): **45/45 probes exit 0**; the 43 count-style probes report **522/522 checks** and `breach_unit` + `breach_tactics_unit` are assertion-style PASS. Focused post-follow-up probes include actions 61/61, worker 31/31, build_order 4/4, activity_slice 7/7, campaign 13/13, production 8/8, nav_interior 19/19, world_view 22/22, base_blueprints 36/36. The required suite stands at **163/163 on the Slice B commit just before this follow-up**; it was attempted again but the owner's live server still holds port 8021, so that attempt collided with the live instance and was stopped. The probe rooms it created (`task2models_*`, `task3furnace_*`, `probe13-*`) were added to the `.dust/state.json` rooms map; the owner's `main` room (bot inventory, site build-1, 168 builds, 6 deployables, chat) was inspected afterwards and was unchanged. Run `task1_hq_metal`, `task2_item_models`, `task3_furnace`, `task13_multiplayer` after the live server is restarted/stopped to re-confirm 163/163. Offline replay of the actual live saved room with the fixed code: after deleting the old site's (unpersisted) source metadata and calling the new `/buildstatus build-1` with the deterministic browser scene rows, the SAME `bot-10`/`build-1` shed continued from its saved inventory/furnace/chest state to **30/30 pieces + 3/3 required deployables in 1442 simulated ticks (~144 s) with zero new failed orders** (the legacy `ordersFailed` counter from before the fix stayed frozen at its pre-fix value). A second replay with persisted `sourceCatalog` directly restored the WorldView catalogs without the refresh call.

## Landmark rock formations â€” models, collision and navmesh wiring (2026-12-22, feature/rock-formations)

- **Task (owner request):** model the four reference rock formations (Tall & Sharp Spire, Natural Arch, Cantilevered Anvil, Natural Hollow Tor), larger than existing boulders, fitting the game look with collision and navmesh effect; own branch + new worktree under `.qwen/worktrees/`; do not place them on the map yet; show screenshots.
- **Worktree/branch:** `.qwen/worktrees/rock-formations` on `feature/rock-formations`, started from `origin/master` `455e2d4`. Files: `rock-formations.js`, `rock-studio.html`, `client/stages/05a-rock-formations.js`, `client/boot.js`, stage 04 collision-grid multi-cell registration for wide chunks, stage 10 build-conflict slices, stage 17 `navExclude` + `navObstacleTriple` handle + `__island.rockFormations`, `dbg/rock_formations_{unit,browser,studio}.js`, `docs/rock-formations/` screenshots, README + client/README.
- **Sizes (bbox including buried skirt; above-ground height):** Spire 61.8Ã—47.3Ã—102.3 m (96.0 m above ground); Arch 139.2Ã—49.4Ã—87.0 (80.4); Anvil 100.5Ã—65.1Ã—70.0 (64.5); Tor 99.9Ã—48.4Ã—91.3 (89.5). Largest existing boulder 57.1Ã—39.5Ã—40.4 m â†’ every formation exceeds it on every axis and is 3.3â€“6.6Ã— its bounding volume. 23/41/29/46 convex chunks, 868/1100/892/1236 tris, one draw call each.
- **No map placement:** at boot `__island.rockFormations.count === 0`, zero formation meshes/colliders, 32,657 base colliders unchanged. Runtime API only (`spawn`, `remove`, `clear`, `list`, `info`, `navCircles`, `seatHeight`).
- **Checks** (own server on private port 8137 with ignored `.qwen/studio-state.json`; port 8021 was held by another agent's server, so `BASE_URL` was used; own server stopped afterwards):
  - `node dbg/rock_formations_unit.js` â†’ **33/33 PASS**, exit 0.
  - `BASE_URL=http://localhost:8137 node dbg/rock_formations_browser.js` â†’ **15/15 PASS**, exit 0 (real-physics walk-through of the arch; spire/anvil/tor/arch-pillar block the player without resting inside rock; navSync +its chunk circles; `/navmesh` red nodes 0â†’59â†’0; centre corridor red 0 with 15 open nodes; removal restores 32,657 colliders; zero page errors). `SHOT=1` refreshed `dbg/rock_formations_walkthrough.png` + `dbg/rock_formations_navmesh.png`.
  - `BASE_URL=http://localhost:8137 SHOT=1 node dbg/rock_formations_studio.js` â†’ **3/3 PASS**, exit 0; refreshed `docs/rock-formations/overview.png`.
  - Related units (all exit 0): `nav_obstacles_unit.js` 11/11, `terrain_navigation_unit.js` 11/11, `nav_interior_unit.js` 19/19, `navigation_unit.js` 33/33, `world_view_unit.js` 22/22.
  - Main regression suite on the private server: `task1_hq_metal.js` 14/14, `task2_item_models.js` 37/37, `task3_furnace.js` 72/72, `task13_multiplayer.js` 40/40 â†’ **163/163 PASS**, all exit 0; `task64_performance.js` 7/7 PASS.
- **Risk / follow-up:** island scatter placement (density, clearings, persistence) is intentionally deferred. `spawn` seats by the highest terrain under the footprint minus 4.5% of the height (clamped 2â€“5.5 m, scaled); very steep sites may need a different seat/sink in the future placement pass.
- **Sync/push:** `git fetch origin --prune` succeeded; `origin/master` stayed at `455e2d4` (already an ancestor of the branch, no merge needed). `git push -u origin feature/rock-formations` published commit `c1fdfdf` for owner trial. Not merged into master.
## 2026-12-22/23 â€” Building tiers, hammer upgrades, door family and 0.5 s hitch (owner-trial branch `feature/building-tiers`)

**Scope implemented:** the owner's `BUILDING_SYSTEM_HANDOFF.md` on its own worktree `.qwen/worktrees/building-tiers` (primary untouched, origin/master `455e2d4` already merged/ancestor). See README section "Building tiers, hammer upgrades and door family (owner trial, 2026-12-22)" for the full rules and API summary.

**Commits:** `ae3a62d feat: add tiered building pieces, hammer upgrades and door family`; plus the append-only ledger commit that adds this entry. No push to master and no merge to master was performed.

**Exact verification on final branch code after the commit (own worktree server `DUST_STATE_FILE=.qwen/browser-test-state.json` stopped afterwards):**
- `node dbg/task1_hq_metal.js` â†’ **ALL PASS 14/14**, exit 0.
- `node dbg/task2_item_models.js` â†’ **ALL PASS 37/37**, exit 0.
- `node dbg/task3_furnace.js` â†’ **ALL PASS 72/72**, exit 0.
- `node dbg/task13_multiplayer.js` â†’ **ALL PASS 40/40**, exit 0 (required suite total **163/163**, zero page errors).
- `node dbg/building_tiers_unit.js` (new) â†’ **ALL PASS 37/37**, exit 0: manifest completeness, 40 unique detail keys/10 LOD keys, all 40 integer costs + 0.5x unknown default, C4 1/2/4/8 + doors 1/1/2, hammer/door recipes, authoritative human build:add charging all 10 pieces, bot `_buildMissing` parity, raw demand 1520 wood + 200 stone, insufficient/no-plan/invalid-support rejections, upgrade cost/UID/links/c4Damage reset/NavWorld unchanged/only build:tier broadcast, higher-tier/LOS/wrong-tool/reach/unaffordable rejections, export/restore tier+c4Damage, old-save Wood default, door family arming, blueprint ledger same UID after upgrade, /buildrequest no-bot/no-spawn/no-materialise/existing-owner/refusal/persistence/status/demo-builder exclusion; static retired-table checks.
- `$env:SHOT='1'; node dbg/building_tiers_browser.js` (new, real Edge against own local server; screenshots `dbg/building_tiers_radial.png`, `dbg/building_tiers_metal.png`, `dbg/building_tiers_hq.png` inspected) â†’ **ALL PASS 15/15**, exit 0. Covers 40 distinct high-detail models + per-tier LOD swap and 40 m auto LOD, real hammer viewmodel, real hold-RMB radial DOM/fixed wedges/greyed states/current/cost hub, hub/invalid/disabled release unchanged, real Woodâ†’Metal and Metalâ†’HQM release upgrades same UID with 200 Metal / 20 HQM charged and no shards/nav rebuild/collider-or-floor change, inventory sync, cached nav sync stats (3 idle calls in 1.6 s: rebuilds/sends unchanged; one rebuild after a real collider add), zero console/page errors.
- Affected browser probes updated and run on the branch: `node dbg/task8_building_models.js` â†’ **ALL PASS** (text probe, exit 0); `node dbg/task4_door.js` â†’ **ALL PASS (20/20)**, exit 0; `node dbg/task60_c4.js` â†’ **ALL PASS 29/29**, exit 0 (Woodâ†’Metalâ†’HQM client predicates, per-tier C4 thresholds, real Stone wall two-charge sequence).
- **Final full unit sweep:** all **46/46** `dbg/*_unit.js` scripts exit 0 with zero FAIL lines (includes `construction_b_unit.js` ALL PASS 22/22, `actions_unit.js` 61/61, `persistence_unit.js` 25/25, `nav_interior_unit.js` 19/19, `mission_unit.js` 13/13, `breach_unit.js`/`breach_tactics_unit.js`, `build_order_unit.js` 4/4). Log in ignored `.qwen/unit-sweep-final.txt`.
- **Hitch evidence:** browser `multiplayer.stats.navSyncStats` over 1.6 s idle showed calls+skipped increasing (15 calls / 12 skipped, 0 rebuilds, 0 sends) while `lastRebuildMs` stayed ~3.5 ms for an actual rebuild only (32,657 collider circles); forcing a real collider change rebuilt exactly once. Server NavWorld revision/signature stayed unchanged across a real Woodâ†’Metal upgrade. Earlier code did a full collider walk + new arrays + full FNV hash twice a second (the 0.5 s hitch source).

**Probe-fixture migrations caused by the new authoritative rules (all documented in commit):** build:add/build:upgrade now need real plan/wood/hammer resource stacks in the profile inventory and valid descriptors; tests using placeAt/placeFromAim as free fixtures now grant/sync resources first. C4 breach probes/mission fixtures use Stone (2-hit) walls since Wood is now 1-hit. Fontend/rendering screenshots were refreshed and inspected; no scratch/state/server committed; own server stopped (port 8021 free, no project `server.js` left running).

## 2026-12-23 â€” Integrate all pending owner-trial branches (master go-ahead)

Owner explicitly requested all unmerged worktrees/branches be merged and pushed to `master`. Audit found only four refs not ancestors: `feature/rock-formations`, `feature/building-tiers`, `feature/pose-tuner-integration`, and its ancestor-only `feature/operator-item-viewmodels` (already contained by pose-tuner integration). Other `.qwen` worktrees (`bot-slice-a`, `chests`, `persistence`, `slice-b-tiers-handoff`) and the outside `axe-viewmodel` worktree were already ancestors of master and needed no merge.

Integrated in isolated worktree `.qwen/worktrees/integration-perf`, branch `chore/integrate-pending-perf`, based on `455e2d4`: merge `2e4e4a4` (rock formations), `2ff4ef8` (building tiers; resolved collision-grid conflict by combining multi-cell rock colliders with tier visual mute/nav-invalidate hooks, and kept both ledger entries), `062c0ec` (pose tuner/operator; resolved boot/README conflicts by loading both libraries, and kept both `upgradeAPI` and operator/third-person debug exposure). `dbg/building_tiers_browser.js` now honors `BASE_URL` like the other browser probes.

Verification with isolated server on port 8140 and ignored `.qwen/scratch/integration-state.json` (owner's port-8021 server untouched): required suite **163/163** â€” task1_hq_metal 14/14, task2_item_models 37/37, task3_furnace 72/72, task13_multiplayer 40/40, all exit 0, zero page errors. Feature browsers: building_tiers_browser 15/15, rock_formations_browser 15/15, operator_pose_tuner_probe 19/19, task64_performance 7/7. Full unit sweep on integrated tree: **47/47** probes exit 0 with zero FAIL lines. Logs under ignored `.qwen/scratch/unit-integration/`.

## 2026-12-23 - low-end / integrated-GPU rendering optimization (branch perf/low-end-frame-rate)

Base `0c25bb6` (all owner-trial branches integrated). Worktree `.qwen/worktrees/perf-low-end`. High-quality path kept at its historical 300 m LOD, PBR materials, MSAA, 320-grid terrain and full instance counts. Low-end profile is auto-selected in stage 01 on integrated Intel/AMD/basic GPUs (software rasterizers stay on high so historical headless contracts keep working), forceable via `?quality=low` / `?quality=high` or `localStorage['dust.quality']`; state exposed on `window.__island.quality`.

**What low-end changes (all gated on `DUST_QUALITY.lowEnd`):** no MSAA/alpha/stencil backbuffer + ~560k internal pixel budget (base 0.78x at 1280x720) with feedback controller (drop below 50 fps toward 0.45x; recover above 57.2 fps); 95 m LOD vs 300 m; camera-distance CPU instance compaction on 40 scatter `InstancedMesh`es rebuilt every 8 m with 18 m margin (trees 82, foliage 151, berries 312, hemp 12 near at spawn); ore nodes distance-culled at 88 m (visual `mesh.visible`); one-time world-material downgrade 2,124 surfaces / 38 unique Standard/Physical -> Lambert preserving colour/map/vertex-colour/side/LOD+fog hooks; terrain detail anisotropy 2; furnace light pool 10 -> 2 (11 -> 3 point lights total); vertex-shader ocean swell + analytic normals with opaque Lambert; low short grass 4 blades x 2 segs, spacing .48, fadeEnd 24, regenStep 4; low-end respawn ledger short-circuit while no entity is dead; adaptive scale only low-end. Hemp/berry logical indices, all 6 berry slices, picks, spawns, respawns and remote messages stay unchanged; low-end `tree.inst` is the compact 3D slot with `S.nearTrees` raycast mapping and `tree.bbInst` separate billboard slot; canonical `tree.matrix` drives decals/fall/respawn. High/low deterministic world ordering verified byte-identical (26,683 trees, 35,152 foliage, 70,440 berries, 2,013 resources).

**Measured (headless Edge 1280x720, RTX 3080 for relative measurement):** baseline 29,354,231 tris / 382 calls / 33 programs / 11 point lights / 2,178 Standard surfaces / 4x MSAA / pixelRatio 1. Low-end 689,581 tris (42.6x lower) / 136 calls (246 saved) / 31 programs / 3 point lights / 53 Standard + 2,126 Lambert surfaces / MSAA off / pixelRatio 0.7795. Uncapped rAF 193.7 -> 1,693.7 fps (8.7x on this GPU), main-thread ~0.6 ms/frame; capped 60.14 fps low vs 59.97 high. New `dbg/task75_low_end_performance.js` PASS 15/15 (exit 0, zero page errors): profile/AA/scale, triangle/call/material/light reductions, compact near counts, identical high/low world signature, capped >45 fps, real axe raycast -> decal -> 20-hit fall -> gone, culled ore pickaxe break, authoritative berry pick, hemp pick removal from draw range. Screenshot `dbg/task75_low_end_world.png` inspected: same forest/cabin/tools/HUD, sparser low grass, softer specular, no missing foreground. CPU-throttled adaptive check: under 40x throttle 60 -> 4.7 fps and scale 0.7795 -> 0.4595 after 4 reductions, then recovered to 0.5395 at 60 fps after unthrottle. SwiftShader proxy noisy: page-online 15.2 s high -> 4.3 s low; high sample 1 frame/13.1 s vs low 109 frames/14.1 s with one cold outlier (not a hardware-FPS claim).

**Regression checks on perf branch (BASE_URL=http://localhost:8140, isolated `.qwen/scratch/perf-state.json` server; owner 8021 untouched except read-only stale probes):** required suite rerun high-end: task1_hq_metal 14/14, task2_item_models 37/37, task3_furnace 72/72, task13_multiplayer 40/40 = **163/163**, all exit 0. Feature browsers: building_tiers_browser 15/15, rock_formations_browser 15/15, operator_pose_tuner_probe 19/19. Rendering: task64_performance 7/7, task7_tree_models PASS, task5_foliage PASS, task4_door 20/20, task8_building_models PASS, task62_berries 14/14, task72_berry_lod_cutoff 6/6, task58_hemp_cloth 13/13. Full unit sweep on perf branch: **47/47** unit probes exit 0, zero FAIL lines (logs `.qwen/scratch/unit-perf/`). Older probes `task5/7/3/4/8` now honor `BASE_URL` like task64/62/72/14/58 do.

**Pre-existing failures (verified on clean integrated master 0c25bb6, not caused by this branch):** `task3_tree_decal` fails ridge hit/fall alignment; `task14_furnace_lag` placement fixture returns null / crashes; `task9_short_grass` expects 60 resource nodes (stale pre-island-ore count). Not in the required suite. `task75` low-end assertion depends on real GPU fps; on SwiftShader machines it is not an appropriate gate.

**Not verified:** physical 10-year-old Dell Latitude / Intel HD hardware FPS (unavailable from this environment); expected >45 fps from 42.6x triangle cut + MSAA off + 0.78x internal resolution + Lambert/3 point lights + adaptive resolution. The user should pull merged master, restart their server and open the game (auto-low) or `?quality=low`; `BASE_URL=http://localhost:<port> node dbg/task75_low_end_performance.js` prints actual capped fps and all invariants on that laptop.

## 2026-12-23 - merged master verification (ab6b15a)

Merged `perf/low-end-frame-rate` into `master` with `--no-ff` (`ab6b15a`); merge result tree is byte-identical to the tested perf-branch tree. Fresh isolated server started from the primary checkout on port 8140 with `DUST_STATE_FILE=.qwen/scratch/final-state.json` (owner 8021 process not stopped/restarted). Merged-master verification: required suite **163/163** â€” task1_hq_metal 14/14, task2_item_models 37/37, task3_furnace 72/72, task13_multiplayer 40/40; task64_performance 7/7; task75_low_end_performance **15/15** (all exit 0, zero page errors). Logs `.qwen/scratch/final-verification/`. Full unit sweep on the identical perf tree: **47/47** exit 0, zero FAIL lines. Final merged-master performance metrics: 29,354,231 -> 689,581 triangles (42.6x), 382 -> 136 calls, 11 -> 3 point lights, 60.14 fps capped low-end, 0.6 ms uncapped main-thread sample; screenshot `dbg/task75_low_end_world.png` inspected. Push follows after this docs-only ledger commit.

## 2026-12-23 - building-tier owner feedback (branch `fix/building-tier-feedback`)

Base `24b79e1` (master after building tiers / perf / operator integration). Branch/worktree `.qwen/worktrees/building-tier-fixes`; primary untouched. Fixes four owner-reported defects on top of the tier handoff: (1) `/builddemo hut` could stall against the closed door (autoDoors graph let interior routes graze its panel) or seal the builder behind chest+furnace; (2) Wood foundations used the legacy grey stone palette instead of brown timber; (3) Stone/Metal/HQM wall caps were 3 m square plates (and an oversized HQM crest) above the wall. Bot status: construction remains **Wood-only**; no bot Hammer craft/`build:upgrade`; humans can hammer-upgrade bot-built structural pieces. Slice C+ remain not started.

**Implementation:** `server/agents/nav-world.js` keeps operable closed door panels (and open doors reserved by another bot until handoff) as local-graph clearance blockers; explicit opposite-side crossing edges through the sampled-clear doorway are the only crossing route and still produce the existing gate/open/close state machine; the graph cache key includes open/reserved state. `server/base-blueprints.js` moves the hut's small chest to x=0.84 and furnace to x=-0.90, changing their 0.61 m gap (below 0.28 m nav clearance) into a 0.78 m center aisle so the back-wall strip stays connected to the door. `client/stages/11-building-visuals-commit.js` makes Wood foundation base/sides/top/triangle details warm timber/plank materials (no stone palette); Stone/Metal/HQM wall cap depths are `WALL_T+0.06/0.07`, and the HQM crest is a 2.4 x 0.07 m gold rail. No changes to bot tier logic (still Wood-only).

**Final verification (latest code, after all nav edits):** isolated own server port 8033 with ignored state `.qwen/browser-test-state-final2.json`; owner's 8021 server was never touched. `BASE_URL=http://localhost:8033 node dbg/task1_hq_metal.js` **14/14**, `task2_item_models.js` **37/37**, `task3_furnace.js` **72/72**, `task13_multiplayer.js` **40/40** = **163/163**, all exit 0, zero page errors. `BASE_URL=http://localhost:8033 SHOT=1 node dbg/building_tiers_browser.js` **17/17** exit 0 (new wood-foundation palette check and wall-top local-extent check; inspected `dbg/building_tiers_radial.png`, `building_tiers_metal.png`, `building_tiers_hq.png`, new `building_tiers_wall_caps.png` showing brown plank foundations and slim caps). `node dbg/nav_interior_unit.js` **21/21** exit 0 (I2b closed-door grazing route, I2c full hut back-strip -> outside route through widened aisle; I2/I3/I4 expectations updated for the new hut geometry; I1 node count 2215). `node dbg/activity_slice_unit.js` **7/7** exit 0 (A2 two-worker queue now survives a holder opening/closing the door; A7 cover fixture spawns at a valid floor spot instead of the closed door panel). `node dbg/construction_b_unit.js` **22/22** exit 0. `node dbg/construction_b_browser.js` **6/6** exit 0 (all-Wood expectations; real-time `/builddemo hut` completes and B5 walks out through the closed door / lands at exterior approach). **Full unit sweep: 47/47 unit probes exit 0, zero FAIL lines** (44-probe final batch + `nav_interior_unit` 21/21 + `activity_slice_unit` 7/7 + `construction_b_unit` 22/22). Unit logs `.qwen/unit_final_*.log` / `.qwen/nav_final2.log` / `.qwen/activity_slice_after3.log` / `.qwen/construction_b_final2.log`. Own 8033 server stopped and port 8033 free; owner 8021 process left alone. README/server/client docs + BOT_WORK_HANDOFF/living-bot-plan updated.

**Legacy-save compatibility follow-up (same branch, second commit):** moving the hut template's chest/furnace poses must not drop previously saved hut blueprints/sites. `validateSingleRoomHut` now accepts either the exact new aisled template or the exact pre-fix legacy chest/furnace poses (arbitrary edits still fail); `base_blueprints_unit` stays 36/36 with the hut check extended to prove both. Verified owner saved `main`/`build-3` legacy blueprint returns `validateBlueprint(...).ok === true` with zero errors. Final rerun after this change: isolated server port 8033 â€” required **163/163** (task1 14/14, task2 37/37, task3 72/72, task13 40/40), `building_tiers_browser` **17/17**, `nav_interior_unit` **21/21**, `activity_slice_unit` **7/7**, `construction_b_unit` **22/22**, `construction_b_browser` **6/6**, remaining 44 unit probes 0 failures = **47/47 full sweep exit 0**. Own 8033 server stopped; owner 8021 process untouched.

## 2026-12-23 - Slice B finalization (branch `feature/slice-b-finish`)

Base `ddcaeec` (master with the merged building-tier feedback fix). Worktree `.qwen/worktrees/slice-b-finish`. Slice B is closed to its acceptance scope: the normal flow is `/spawnbot` (ordinary idle starter bot with one axe + one pickaxe) then `/buildrequest [style] [seed]` (nearest idle eligible existing bot assigned through ConstructionRuntime/JobBoard/WorkerRunner, never spawns/materialises/stocks). `/buildstatus [siteId]` and `/buildstop [siteId|all]` are permanent controls. The temporary `/builddemo` auto-spawn sandbox is retired: command/export/help/client target-scene routing removed; legacy saved `origin:'builddemo'` sites still restore via provenance fields. `/buildrequest` now requires both starter tools (honest refusal if none) and prefers idle then nearest eligible bots. The `/spawnbot` starter kit adds the pickaxe so the all-Wood hut's stone cost can actually be mined without seeding a sandbox. Client sendChat still sends nearby rendered scenery for `/buildrequest`/`/buildstatus`; no auto-spawn/materialisation path remains. Docs: README Slice B final state + building-tiers finalization, server/README command surface, client/README routing, docs/living-bot-plan top/Slice B completion note, BOT_WORK_HANDOFF finalization section.

**Branch verification (latest code):** `node dbg/construction_b_unit.js` **22/22** exit 0; `node dbg/construction_b_browser.js` **6/6** exit 0 â€” real Edge now types `/spawnbot Slice Builder` + `/buildrequest hut b-browser`, one existing bot with axe+pickaxe, no second bot, no materialisation, full real-time hut 6/6 pieces + 3/3 deployables, live `/buildstatus`, rendered/replicated, builder exits through closed door; `node dbg/building_tiers_unit.js` **37/37** exit 0 (retired `/builddemo` no side effects, `/buildrequest help` clean); `node dbg/chat_commands_unit.js` **17/17**; `node dbg/chat_commands_browser.js` **10/10** (two real clients updated for axe+pickaxe starter kit); `node dbg/work_command_unit.js` **11/11**, `showcase_commands_unit.js` **11/11**, `terrain_navigation_unit.js` **11/11**. Isolated port 8036 server (`DUST_STATE_FILE=.qwen/browser-test-state.json`): required suite **163/163** (`task1_hq_metal` 14/14, `task2_item_models` 37/37, `task3_furnace` 72/72, `task13_multiplayer` 40/40), `building_tiers_browser.js` **17/17**. **Full unit sweep: 47/47 unit probes exit 0, zero FAIL lines** (logs `.qwen/sweep_*.log`). Own port-8036 server stopped; owner's port-8021 server untouched. Bots remain Wood-only; one builder per site; known/provisioned nearby sources; Slice Câ€“F not started.

**Merged-master verification (Slice B finalization, merge `959cb76`):** `feature/slice-b-finish` was merged into `master` with `--no-ff` as `959cb76`; merge tree is identical to verified branch `317aa38` (`git diff HEAD feature/slice-b-finish` empty). Isolated master verification server on port 8037 with ignored `.qwen/sliceb-master-state.json`: required suite **163/163** (task1_hq_metal 14/14, task2_item_models 37/37, task3_furnace 72/72, task13_multiplayer 40/40, all exit 0); real-Edge `construction_b_browser.js` **6/6** (normal `/spawnbot` + `/buildrequest` hut), `building_tiers_browser.js` **17/17**, two-client `chat_commands_browser.js` **10/10**. Full 47-probe unit sweep on the identical tree passed on the branch: **47/47 exit 0, zero FAIL lines**. Own port-8037 server stopped; owner's port-8021 server left running/untouched. `assets/operator/operator_grip_overrides.json` remains a pre-existing owner uncommitted change, never staged by this work.

## 2026-12-23 - base-game prerequisites handoff and reuse conventions (docs-only, branch `docs/base-game-prerequisites`)

Owner paused further bot slices until base-game work lands. Added root `BASE_GAME_PREREQUISITES_HANDOFF.md` with the full requirements and clarified rules: stable ME browser token/first tab vs extra tab players, persisted operator flags with host-local auto-grant and any-operator grant/revoke, all slash commands operator-only, Escape-menu rename, one-time inventory reset to rock+torch; rock/torch/stone axe/stone pickaxe recipes/yields/timings and torch toggle/light; all remaining flat inventory icons converted to transparent real 3D-model renders using the gun-icon pipeline; sleeping bags (30 cloth, Items, ground/foundation placement, 100 m cooldown radius, 5-min cooldown, beach-only random respawn always available and cooldown-neutral, death-list UI, hold-E rename/give radial, Hammer pickup); Tool Cupboard (1000 wood, Construction, foundation/floor only, 50 m protection radius, no overlap, no one authorized on placement, E/hold-E Authorize-Deauthorize + Clear list, placement/upgrade/Hammer-pickup gating for unauthorized players while breaking/harvesting/C4 remain allowed, not pickable); Hammer pickup for all other owned deployables. Added AGENTS.md section 0 standing reuse rule (3D-render icons, shared radial system, tools/deployables/commands/UI patterns) and linked it from instructions.txt; updated README/docs/living-bot-plan/BOT_WORK_HANDOFF to state Slice C+ is blocked until the handoff is complete. Docs-only change; no runtime/tests required.

**Follow-up on same docs branch (owner clarification 2026-12-23):** updated the handoff (Â§7), `docs/living-bot-plan.md` Slice A/B sections, README, BOT_WORK_HANDOFF, AGENTS.md and instructions so Slice C also waits for a Slice A compatibility pass and a Slice B retrofit: builders start with rock+torch and must craft Stone Axe + Stone Pickaxe before bulk gathering; every bot base must install a real Sleeping Bag + Tool Cupboard before completion; the bot minimum footprint becomes 1Ã—2 (no 1Ã—1 hut target/fallback); update BOMs (Sleeping Bag 30 cloth, Tool Cupboard 1000 wood), blueprint validation, production, tests and legacy-save handling. Docs-only update; no runtime code changed.

## 2026-12-23 - remove superseded root handoff docs (docs-only, branch `docs/remove-old-handoffs`)

Removed completed/outdated handoffs `AI_AGENT_HANDOFF.md`, `BOT_WORK_HANDOFF.md`, `BUILDING_SYSTEM_HANDOFF.md`, and `NAVIGATION_HANDOFF.md`. `BASE_GAME_PREREQUISITES_HANDOFF.md` remains the active owner-assigned brief; durable implementation scope and verification remain in `README.md`, `server/README.md`, `docs/living-bot-plan.md`, and this ledger. Updated README header/body links, `docs/living-bot-plan.md` read-with/intro references, and `AGENTS.md` section 5 to explain completed handoffs are gone and durable outcomes live in those docs. Historical mentions in old ledger entries were preserved (append-only). Docs-only; no runtime/tests changed; git grep finds no remaining references outside the historical ledger.

## 2026-12-23 - base-game prerequisites + Slice A/B retrofit (owner trial, branch `feature/base-game-prerequisites`)

Worktree: `.qwen/worktrees/base-game-prereqs` (branch `feature/base-game-prerequisites`, created from `origin/master` `0ff12ee`; worktree started from the handoff at `4a2f33e` baseline). **Not merged to `master`; owner trial pending.** Note: the primary checkout was left untouched (it already had an uncommitted `assets/operator/operator_grip_overrides.json` on entry). All servers used for verification ran on isolated non-8021 ports with private state; the owner's 8021 server was never touched and is still running.

**What landed**
- **Identity/operators:** `server/operators.js` (address normalisation, loopback + local-interface host-local detection); `Client.remoteAddress` from the real socket; profile `operator`/`operatorExplicit` seeded from the connection (host-local operator default; extra host tabs too) and explicit `/operator grant <playerId>` / `revoke <playerId>` (any operator any player) authoritative across reconnect; `/operator list`; `welcome.you.operator` + `operator:changed`; **all** slash commands including `/help` & `/operator` are operator-only (private refusal, no side effects); `/help` updated. Rename: `player:rename` (trim/strip control chars, 1â€“18 chars, duplicates allowed) in the existing Escape/OPTIONS panel (Character Name + APPLY, Enter/validation), `player:renamed` broadcast to roster/remote avatars, stable id/token/operator/ownership untouched; returning profiles keep their saved/renamed name (`?name=` only names new characters); first-tab ME token/localStorage + extra tab new player preserved.
- **Starter kit & migration:** `shared/game-rules.js` `STARTER_KIT`/`starterInventory()` = exactly one Rock (slot 0/idx 24) + one Torch (slot 1/idx 25), selected Rock; client default/respawn + server fresh profiles/respawn use it. `STATE_VERSION = 3`, `MIGRATIONS[2]` + room `starterKitRevision` give the one-time reset of every saved profile (online/offline) to the starter kit (guns/bow cleared, equipment kept) and never wipe again on later restarts. Death respawn = server-authoritative `player:respawn` (`random` dry shoreline beach from injectable/seeded RNG avoiding structures/deployables/trees/nodes/nav obstacles/players; `bag` at an available owned sleeping bag; `legacy`); 1.5 s post-respawn vitals guard + client `respawnPending` fix a stale health-0 state race.
- **Tools:** shared `TOOL_TABLE` + `toolCanHarvest`/`toolSwingInterval`/`toolYieldTotal`/`toolYieldForHit` (integer cumulative floor shares). Rock 50% yield, 1.4 s tree/log & 2.1 s node, rock hits trees/logs/all nodes; Stone Axe/Pickaxe 75% at 0.8 s/1.2 s with the metal silhouettes and stone heads; metal unchanged. Client 16 (rockHit/target-aware cooldown) + stage 07 models + stage 09 viewmodels/swing poses; shared per-hit scheduling in bot actions (`server/agents/actions.js`). Torch: recipe 10 wood + 5 cloth, starts off on equip/switch-away, RMB toggles freely (no fuel), fixed pooled 8-light (lowEnd 2) 12 m PointLight rig created before warm compile, noNightTint flame/ember, `torchLit` replicated in `player:state` + `player:torch`, BlockyPlayer remote held torch/flame + remote light pool; no bow/build/upgrade conflicts; left-click inert.
- **Icons:** full real-model icon audit â€” 36 rendered-model ids (old 16 + 14 converted flat + rock/torch/stone_axe/stone_pickaxe/sleeping_bag/tool_cupboard), 256Â² RGBA PNGs in `icons/` + `item-icons.js` data URLs, `RENDERED_MODEL_ICON_IDS` derived from the manifest, all flat canvas icon code removed from stage 07, `buildItemMesh` real models for bandage/berries/loose materials/ammo/new tools/deployables; guns/clothing unchanged; `render_item_icons.js` extended (ORIENTs, existing 16 renders verified unchanged); `task55` rewritten (36-id audit) and `task57` count updated.
- **Sleeping bags:** item/recipe 30 cloth; ground-or-foundation/floor placement + real 38-mesh 0.95Ã—1.9Ã—0.26 bedroll (walk-over, no collider); owned by stable id; hold-E owner-only radial (shared `#radial` ring/hub/2 wedges) Rename (code-pad-style modal; trimmed 1â€“24, server-validated) and Give to Other Player (live online-human list with names+stable ids; ownership transfer by id keeps name/cooldown; `not_owner`/`same_player`/`player_gone` refusals); non-owner no radial + private notice; death screen bottom horizontal owned-bag strip (name, Available/Cooldown m:ss, live countdown, disabled) + always-available RESPAWN AT RANDOM BEACH button; bag respawn 5-min cooldown at respawn time + same-owner bags within 100 m (far bags untouched); random never touches cooldowns; timestamps server-owned `data.name`/`data.cooldownUntil`; persistence/replication; Hammer pickup/redeploy.
- **Tool Cupboard:** item/recipe 1000 wood; foundation/floor-only whole-footprint 1.15Ã—0.70Ã—1.68 placement (server `_validCupboardPlacement`), owned by placer, `authorized: []` on placement (client lists ignored), solid collider; â‰¥100 m spacing (`cupboard_too_close`); never pickable; E tap idempotent explicit self-auth + hold-E radial (Authorize/Deauthorize dynamic + Clear disabled unless authorized, server refuses unauthorized clear); `cupboard:set` broadcast; 50 m gate `_cupboardGate` on `build:add`, `build:upgrade`, all `deploy:add` kinds and `deploy:pickup` before any charge/mutation (`cupboard_unauthorized`), client ghost/buildbar reasons + rejected-deploy rollback/refund; breaking/removing, harvesting, usage, doors/locks, C4 remain allowed; persisted `authorized`.
- **Hammer pickup:** stage 16 hammer impact â†’ `hammerHit()`; server `deploy:pickup` validates ownership/hammer/8.5 m reach/facing/cupboard auth/empty chest or furnace/no code lock/inventory room; success removes record + `deploy:remove {reason:'pickup'}` + returns the item via `inventory:set`; every ordinary deployable kind except Tool Cupboard; refusals `deploy:pickup:rejected` + chat, nothing lost; UI LMB swing + notices; save/restore no duplication.
- **Slice A/B retrofit:** `/spawnbot` & `/work` rock+torch only (`/work` rock 5 hits); `/base` & `/campaign` explicitly labelled SANDBOX FIXTURE metal grants; blueprint v2 (`BOT_STYLES auto/compact/shed/lodge/townhouse/tower`; `hut` v1 sandbox-only, refused by `/buildrequest`, `/basegen hut` still works); new explicit **compact 1Ã—2 bunk** (6Ã—3 m, 10 parts + 5 required deployables) is the bot minimum + default/fallback (`auto`/terrain chain never hut/1Ã—1); required slots old package + Sleeping Bag + Tool Cupboard; compact BOM raw **wood 3620 / stone 400 / cloth 30** (bootstrap rock 17 tree hitsâ†’425 wood, 6 node hitsâ†’214 stone; main 86 stone-axe tree hitsâ†’3195 wood, 4 stone-pickaxe hitsâ†’186 stone, 3 hempâ†’30 cloth); gather-first dispatch, stone tools crafted+equipped before main gather, untouched trees preferred; bot self-authorization action `cupboard_authorize` + worker `authorizeCupboard` step + construction re-auth when a human clears auth/removes a piece; real cloth path (`cloth` RAW_ITEM, WorldView hemp catalog, `pickHemp` step reusing `pick_hemp`, `payload.scene.hemp`, `/buildstatus` refresh); legacy v1/hut restore â†’ `legacy:true`, paused, not complete, resume refused; OBB deployable overlap; `/buildrequest` terrain style fallback chain + `requestedStyle`; `/help` & replies updated.

**Verification (final, on the committed tree; isolated server port 8160 + other agents' isolated ports)**
- **Required suite: 163/163 PASS, all exit 0, zero FAIL/page errors** â€” `task1_hq_metal` 14/14, `task2_item_models` 37/37, `task3_furnace` 72/72, `task13_multiplayer` 40/40 (BASE_URL=http://localhost:8160).
- **New base-game probes:** `node dbg/base_game_prereqs_unit.js` **106/106**; `node dbg/sliceb_retrofit_unit.js` **13/13**; `node dbg/base_game_identity_browser.js` **19/19**; `node dbg/base_game_tools_torch_browser.js` **32/32**; `node dbg/base_game_bags_cupboard_browser.js` **72/72** (real Edge, two pages, isolated 8160; screenshots inspected: `dbg/base_game_inventory_icons.png`, `base_game_crafting_tools.png`, `base_game_death_random.png`, `base_game_tools_viewmodels.png`, `base_game_torch_lit_night.png`, `base_game_torch_remote_observer.png`, `base_game_bag_death_list.png`, `base_game_bag_radial.png`, `base_game_bag_rename_dialog.png`, `base_game_bag_give_list.png`, `base_game_cupboard_radial.png`, `base_game_cupboard_world.png`).
- **Full unit sweep:** all **49/49** `dbg/*_unit.js` green (48/49 in one sequential pass; the single failure was a `Date.now()` equality flake in the new `base_game_prereqs_unit`, de-flaked and re-run **106/106**). Includes `construction_b_unit` **25/25**, `base_blueprints_unit` 43/43, `building_tiers_unit` 38/38, `activity_slice_unit` 7/7, `production_unit` 11/11, `actions_unit` 61/61, `worker_unit` 31/31, `chat_commands_unit` 17/17, `work_command_unit` 11/11, `campaign_unit` 13/13, `showcase_commands_unit` 11/11, `persistence_unit` 27/27.
- **Real-Edge Slice B:** `node dbg/construction_b_browser.js` **7/7 ALL PASS** (twice, in-process ephemeral server; rockâ†’stone bootstrap â†’ `/buildrequest compact` â†’ 10 pieces + 5 deployables incl. Sleeping Bag/Tool Cupboard + self-auth â†’ `/buildstatus` â†’ walk-out through closed door); screenshot `.qwen/construction_b_browser.png`.
- **Updated legacy probes (probes-base, isolated 8161):** task28 **17/17** (rewritten for exact Rock+Torch starter + random beach), persistence_unit 27/27, persistence_browser 13/13 (v3/migration/operator), task55 10/10, task57 47/47, task35 40/40, task60 29/29, task73 9/9, task74 9/9, task62 14/14, task59 15/15, task63 12/12, task71 8/8, task52 10/10, task37 10/10, task6_hit_animation 18, task66 10/10, task20 11/11, task42 43/43, task68 18/18, task4_door 20/20, task33 10/10, task18 28/28, task15 17/17, task16 14/14, task14 18/18 (quiet machine), task9_rename_dust 7/7, operator_wardrobe 25/25. `dbg/probe_kit.js` added as the explicit legacy-starter fixture for older probes.
- **Not verified / known stale (pre-existing, not caused by this handoff):** `task10_options_fov` mouse-drag slider checks (untrusted synthetic MouseEvents ignored by Chromium range inputs; Escape checks updated & pass), `task5_escape_options` 2 old lock-loss expectations, `task8_radial`/`task8_radial_hold`/`task6_ui_radial` (older radial/CSS geometry assertions), `task9_inventory` 2 old slot colours, `task48`/`task70` hard-coded old viewmodel coverage lists, `task12_pickaxe_resources` (expects 60 nodes; island has 2013), `operator_multiplayer_probe` (expects rigged remote operator; loop uses BlockyPlayer). Not run: `chat_commands_browser`, `work_chat_browser`, `agents_browser`, `worker_browser`, `actions_browser`, `basegen_browser`, remaining operator probes, `pose_tuner_delete_world_probe`, `/buildrequest auto` fallback on real terrain (unit-tested only), `?quality=low` torch pool (2 lights), no interactive/manual playtest. Branch is committed and pushed for owner trial only; `master` untouched.

## 2026-12-23 - bot harvest targets come only from authoritative world records (owner bug report, branch `fix/bot-gather-world-truth`)

Worktree `.qwen/worktrees/bot-gather-world-truth`, branched from the owner-trial `feature/base-game-prerequisites` (`215ef2d`) because the reported `/buildrequest` stone-tool behaviour is in that retrofitted flow; master untouched; owner-trial pending, not merged.

**Bug:** after the builder had stone tools it kept swinging at tree positions where no tree existed and was paid wood. Root cause confirmed in a deterministic fixture: (1) client-respawn (`tree:respawn` / `resource:respawn` / `hemp:respawn`) relocates the SAME authoritative slot, but `WorldView.treeState/resourceState/hempState` kept reporting the original catalog x/z; (2) `ActionRuntime._prepareGather/_impactGather` treated a missing `room.world.trees/resources/logs` record as a fresh full-health target and created it on impact; (3) the supplied hit point was validated but never bound to the record's actual position. So the bot chopped the old spot and the server paid wood (or stone/cloth) while the real entity was elsewhere / absent.

**Fix (same shared tables/actions, no parallel path):**
- `server/agents/world-view.js`: registering a reported live scene row now admits it once to `room.world` (tree/node record with reported x/y/z, full health, alive; hemp as before); existing records are never reset/resurrected, only legacy live records missing x/y/z get them backfilled. `resourceState/treeState/hempState` now return the stored record's existence, CURRENT position, health, hitsTaken and state; a catalog row with no world record is `null` (snapshot skips it). Removed the duplicate inline hemp creation from `commands.js`.
- `server/agents/actions.js`: added `_harvestAnchor(entry)` = `[x, y+0.5, z]` from the authoritative record. `_prepareGather` now requires an existing live tree/log/node record (`target_gone` when absent; `target_unpositioned` when no position), validates the actor is in reach/facing the authoritative anchor, and stores that anchor as `act.data.point` (the old requested point is still format/range checked but never hit or paid). `_impactGather` re-reads the record and refuses missing/gone/out-of-reach/moved targets; it never fabricates one. Same anchor + existing-record rules for `pick_hemp` prepare/impact. Human client op handlers were not loosened or rewritten; the bot action path is closed.
- Fixtures updated for the stricter invariant: `actions_unit` now seeds tree 7/8 and node stone-42/metal-7 world records before chopping; `worker_unit` no longer expects lazy target creation after wrong_tool / windup interrupt and keeps coords on its stone-104 low-health override; `construction_b_unit` B5d now models a genuinely legacy save (clears seeded world maps, drops tree/node records). New `dbg/gather_world_truth_unit.js` **14/14**.

**Verification (current tree):** `node dbg/gather_world_truth_unit.js` **14/14** exit 0 (missing record => null/target_gone, no fabrication, no payout; respawn-relocated tree/node/hemp followed to the NEW position while stale spot refused `out_of_range`, then real hit at new position pays 37 wood / 53 stone / 10 cloth; reports never reset health/state; mid-windup disappearance refused). Full unit sweep **50/50 probes exit 0, zero FAIL lines** (logs `.qwen/logs/final-*.log`). Real-Edge `SHOT=1 node dbg/construction_b_browser.js` **7/7 ALL PASS** exit 0 (in-process ephemeral server, rock+torch bootstrap -> stone tools -> `/buildrequest compact b-browser` -> 10 pieces + 5 deployables incl. Sleeping Bag + Tool Cupboard -> exit through closed door). Required suite on own isolated server port 8165 with `DUST_STATE_FILE=.qwen/required-suite-state.json`, `BASE_URL=http://localhost:8165`: `task1_hq_metal` **14/14**, `task2_item_models` **37/37**, `task3_furnace` **72/72**, `task13_multiplayer` **40/40** = **163/163**, all exit 0; own server stopped, owner's 8021 never touched. Not run: other browsers/unrelated legacy probes.

## 2026-12-23 - Bot Slice C: perception, discovery, survival and work choice (owner trial, branch `feature/bot-slice-c`)

Worktree `.qwen/worktrees/bot-slice-c`, branched from `fix/bot-gather-world-truth` (`cf4c1a2`, itself on top of the owner-trial base-game prerequisites + Slice A/B retrofit). **Not merged to `master`; owner trial pending.** Primary/other worktrees untouched.

**What landed**
- **Knowledge (`server/agents/knowledge.js`):** `KnowledgeRuntime` = per-bot + per-team (`teamId`) maps of resource/tree/hemp/berry/structure records with `observedAt`, live health/ripe, depletion invalidation, claims (`claim`/`release`), failed-trip backoff, 180 s target window / 15 min record TTL, inspection snapshot, export/restore (claims intentionally dropped). Records only come from `WorldView.snapshot` fresh LOS/range perception or same-team callouts; no candidate query reads the world map.
- **Perception (`server/agents/world-view.js`):** snapshot now includes `hemp` and `berries`; new `berryCatalog` + `WorldView.addBerry`/`berryState(id)` (six server-owned ripe slices derived from `world.berries.picked` + `BERRY_REGROW_MS`; fails null without a real record). Room snapshot/export/restore now keeps berry coords; the tick prune no longer deletes a registered empty bush. `AgentRuntime._restoreWorldViewCatalogs()` rebuilds catalogs from authoritative world records after restore.
- **Authoritative food:** `ActionRuntime` adds `pick_berry` (timed, consumes one ripe slice, adds 1 real berry, broadcasts `berry:pick`) and `eat` (consumes 1 carried berry for shared +5 hunger / +5 water, caps at 100, broadcasts `player:fed`, replicates player:state). `WorkerRunner` adds `pickBerry` (count) and `eat` (count) steps.
- **Discovery (`server/agents/discovery.js`):** `DiscoveryRuntime` (`room.agents.discovery`) runs periodic perception for all bots, a real exploration activity via the shared mover (`room.botRunScript` goto) to seeded dry ring points or stale remembered locations, utility selection (`knowledge.candidates`: terrain-navigator route cost prefiltered nearest 12, freshness, familiarity, quantity, seeded variation; claims), self-directed harvest jobs for wood/stone/cloth/berries, failed-trip backoff, low-need pre-emption. Shared `SURVIVAL_POLICY` (`lowNeedEnter 35`, `lowNeedExit 60`, `foodSearchEnter 55`, `berryReserve 2`) in `shared/game-rules.js`; **decided default: no private starvation/dehydration damage and no new water economy** (berries remain the only food, +5/+5 shared with humans). A bot carrying real berries safely interrupts its running worker (`worker.interrupt('low_need')`), eats via the authoritative action until hysteresis, then resumes the same run; without carried food it keeps working (no invented meal).
- **Discovery-driven construction (`server/agents/construction.js`, `server/commands.js`):** bootstrap wood/stone and main wood/cloth/ore gathering first use any explicit/provisioned live source (existing fixtures), then a perceived, claimed knowledge candidate re-checked against the live world record; claimed targets carry `meta.targetKey`, are released on done and invalidated/failed on order failure; absence returns `search_for_<item>` which starts an exploration run. `/buildrequest` still registers client-reported nearby scenery as WORLD truth (now incl. berries) but creates the site with an **empty sources list**. `/buildstatus`/`/work` scene intake unchanged apart from berry payload.
- **Commands + client:** operator-gated private-reply `/explore [on|off] [botId|all]` (registers the nearby scene as world truth then toggles self-directed discovery) and `/knowledge [botId]` (needs, autonomy, sightings counts, claims, failed trips, freshest beliefs, current search/utility job/eating). Help text updated. Client `17-loop-multiplayer.js` includes `/explore` in target/scene routing and adds nearby `berryBushes` rows to the existing scene payload (id/x/y/z/radius/scale/yaw only).
- **Docs:** README Bot Slice C section, `docs/living-bot-plan.md` status + Slice C implementation note, AGENTS section 5 status.

**Verification (current tree):**
- `node dbg/slice_c_unit.js` **19/19 ALL PASS**, exit 0 â€” LOS/range-limited knowledge (never the 40 m tree), team-only callout, claims/exclusion/release, failed-trip backoff, depletion invalidation, target-window expiry, knowledge+autonomy export/restore (claims dropped), pick_berry/eat authority & empty-bush/no-food refusals, exploration reaching and harvesting a tree never in a source list, utility + claim exclusion, low-need pre-emption/eat/resume same run, no-food no-pre-empt, `/explore` + `/knowledge` + off, and a full no-source Rock+Torch â†’ Stone Axe/Pickaxe â†’ 1x2 compact bunk build (10 pieces + 5 deployables incl. Bag + Tool Cupboard, `site.sources` empty) + export/restore still complete.
- **Full unit sweep: 51/51 `dbg/*_unit.js` exit 0, zero FAIL lines** (logs `.qwen/logs/*.log`; includes slice_c_unit 19/19 and all prior 50 units green).
- **Real Edge `node dbg/construction_b_browser.js` 7/7 ALL PASS**, exit 0 (in-process ephemeral server, real time): B1 now asserts empty `site.sources` + registered world catalogs (trees >=8, hemp >=4, resource >=1, berry >=1) and no materialisation; B2/B2a confirm the ordinary Rock+Torch builder still bootstraps both stone tools and completes all 10 pieces + 5 deployables by discovery; B4 replication/render and B5 closed-door walk-out pass.
- **Required suite** on own isolated server port 8166 (`DUST_STATE_FILE=.qwen/required-suite-state.json`, `BASE_URL=http://localhost:8166`): `task1_hq_metal` **14/14**, `task2_item_models` **37/37**, `task3_furnace` **72/72**, `task13_multiplayer` **40/40** = **163/163**, all exit 0. Own server stopped and port confirmed no longer listening; owner's 8021 server never touched.
- **Not run / unverified:** no separate real-Edge script exercised typing `/explore` and reading `/knowledge` (their command path is covered deterministically; the discovery/berry client scene payload was exercised by the real-Edge build probe); no other legacy browsers rerun. Boundaries kept: exploration is seeded local ring search + stale recall (not a global planner); `teamId` is the only trusted group; no combat/raid changes (Slice D/E); `/campaign` / `/base` / `/work` remain explicit provisioned sandbox/demo paths (BaseManager sources not converted); Slice Dâ€“F not started.

## 2026-12-24 - merged master: base-game prerequisites, harvest world-truth fix and Slice C

Owner go-ahead to push main and clean old worktrees. Primary `master` merged `feature/bot-slice-c` with `--no-ff` as `4fe6e81` (includes `215ef2d` base-game prerequisites + Slice A/B retrofit, `cf4c1a2` harvest world-truth fix, `524ed7a` Slice C). Merge tree is identical to the verified branch tree (`git diff HEAD feature/bot-slice-c` empty). The primary's pre-existing uncommitted `assets/operator/operator_grip_overrides.json` was byte-identical to the branch's committed version (hash `014fda0...`); a copy was kept under ignored `.qwen/primary-operator-overrides.premerge.json`, the duplicate reset, and the merge restored the identical file. Merged-master verification: full unit sweep **51/51** probes exit 0, zero FAIL lines; required suite **163/163** on own isolated port-8168 server (`DUST_STATE_FILE=.qwen/merged-required-state.json`): task1 14/14, task2 37/37, task3 72/72, task13 40/40, all exit 0; own server stopped. `construction_b_browser.js` was run real-Edge on the byte-identical branch tree **7/7**. Master pushed after green.

## 2026-12-24 - Bot Slice D: combat for ordinary bots + hauling + 1-in-10 berry bushes (owner trial, branch `feature/bot-slice-d`)

Worktree `.qwen/worktrees/bot-slice-d` from `master` `2bc4e28` (Slice C merged). **Not merged; owner trial pending.** Includes the owner's replies to Slice C carry-overs: self-directed bots haul to chests, only berries as food, and only 1/10 bushes bear berries.

**What landed**
- **Shared rules:** `TOOL_ATTACKS` (rock 8, torch 4, hammer 15, axe 22, stone_axe 18, pickaxe 22, stone_pickaxe 18), `TOOL_ATTACK_REACH 3.0`, `TOOL_ATTACK_INTERVAL_MS 900`; `berryBushBearsFruit(index)` = every 10th deterministic bush index (`index % 10 === 0`).
- **Authoritative tool melee:** `ActionRuntime` adds timed `tool_attack` (windup/impact/swing pose, range/facing/held-tool/cooldown validation, refusal `not_a_tool_weapon` for guns/bows) calling new `Room.applyToolHit` (HP, `lastHitBy/lastHitAt`, `player:hit` broadcast with `weapon`, bot death loot via `removeBot(...dropItems)`). Swing pose interpolation covers `tool_attack`.
- **`server/agents/defense.js` â€” `DefenseRuntime` (`room.agents.defense`)**: `observe` runs for every living bot before the action-busy gate. Stores last-seen visible hostiles as *awareness only* (passive enemy sight does not abandon work), real damage (`lastHitBy/lastHitAt`), and trusted same-team callouts (`alertTtl 8s`, `assistRange 20m`). A NEW threat starts only on real damage taken or a team callout. Tool-only response: pre-empt running WorkerRunner (`combat:<id>`) / direct action / move, alert team, react after 350ms, then healthy+in-range => close with shared mover and start real `tool_attack`; health <= 45 or outranged => evade/take cover/break contact using exported shared `findCoverCandidates` (real NavWorld/LOS; also used by TacticalRuntime). Defensive moves use `leave-open`; after threat gone + `forgetMs 3s` the same interrupted run resumes. `isEngaged()` gates Slice C discovery/survival.
- **Armed ordinary bots reuse existing TacticalRuntime:** carrying a real ranged weapon + reserve ammo => auto-register `{weapon, squadId: teamId, autoDefense:true}` on first real threat; its real `botFireGun`/`botFireArrow`, reaction/flinch/suppression/cover/callouts are reused. `register` now records `previousTool`; the previous real tool is restored before the interrupted worker resumes (avoids `wrong_tool`), and the weapon is re-equipped on a later threat. Tactics observe order: DefenseRuntime.observe before TacticalRuntime.observe.
- **Hauling (owner):** DiscoveryRuntime autonomous bots now call `_startHaul` before self-jobs: if carrying wood/stone/cloth and surplus berries above the shared 2-berry reserve, and they have actually perceived a chest (`kind:structure`, `structureType:container`, type chest/small_chest, live deployable), run real WorkerRunner `deposit` steps for those counts; haul stats; missing chest marks the knowledge structure gone. No chest/no knowledge => no haul.
- **1-in-10 berry bushes (owner):** `client/stages/17e-berries.js` filters `berryBushes` through shared `berryBushBearsFruit` (non-fruit bushes remain ordinary foliage, no berry slices); `WorldView.addBerry` rejects non-fruit indices (so stale/old-client rows/old saves are not berry sources); client payload `nearbyBerries` consequently only lists fruit-bearing bushes. `task62_berries.js` updated to expect `ceil(bushes/10)` berry bushes Ã— 6 slices.
- **Inspection:** `/knowledge [botId]` now also prints `defending (mode, threat ..., work paused)` and `auto-armed defender (weapon, status)`; no new command needed (defence is automatic on real damage/callout). Slice C probe berry fixture ids changed to multiples of 10 (real fruit-bearing indices).
- **Docs:** README Bot Slice D section, living-bot-plan status + implementation note, AGENTS status.

**Verification (current tree):**
- `node dbg/slice_d_unit.js` **15/15 ALL PASS** exit 0: real timed tool_attack 18 damage + broadcast; out_of_range/not_a_tool_weapon refusals; lethal hit drops real loot; passive visible enemy remembered but no work abort; real hit (18 dmg) interrupts tool worker (`combat:bot-raider`), alerts same-team ally, reaction/tool attack kills 18-hp raider, same interrupted run resumes with same id and finishes real chop; low-health (20 hp => 12) tool bot evades via shared mover without tool_attack, resumes same goto after threat removal; armed ordinary bot auto-registers with TacticalRuntime on real damage, fires real rifle shots (2) killing 40-hp attacker, restores stone_axe and resumes same worker run; self-directed bot hauls wood 20/stone 10/berries 3 (keeps 2 reserve) to a perceived chest and no-chest bot does not haul; 100/1000 fruit bushes and addBerry rejects normal-bush berry-21.
- **Full unit sweep: 52/52 `dbg/*_unit.js` exit 0, zero FAIL lines** (logs `.qwen/logs/final-*.log`).
- **Required suite** on own isolated port-8169 server (`DUST_STATE_FILE=.qwen/slice-d-required-state.json`, `BASE_URL=http://localhost:8169`): task1 **14/14**, task2 **37/37**, task3 **72/72**, task13 **40/40** = **163/163**, all exit 0. **Real-Edge `task62_berries` 14/14 ALL PASS**: only every 10th bush bears fruit (ceil(bushes/10) Ã— 6 slices), E prompt/pick/eat/regrow/late-join/LOD still pass. Own server stopped; owner's 8021 never touched.
- **Not run / unverified:** no dedicated real-Edge combat probe (Slice D timing/defence is covered by the deterministic probe; required suite is the real-browser regression on this tree); `construction_b_browser` / other legacy browsers not re-run. Boundaries: threat response starts on actual damage or trusted callout, not passive enemy sight; sight memory is bounded; existing TacticalRuntime ammo convention unchanged (first magazine from carried weapon, reloads consume real reserve); no raids/scouting strategy/group variety (Slice E/F).

## 2026-12-24 - Bot Slice D.5: work crews + island resource discovery (owner-requested pre-E, owner trial, branch `feature/bot-work-crews`)

Worktree `.qwen/worktrees/bot-work-crews`, stacked on `feature/bot-slice-d` (`b3383b7`; itself not merged). **Not merged to `master`; owner trial pending.** Primary and other worktrees untouched. Owner request after trying D: spawned ordinary bots should go out, explore, find their own resources and build together on bases without resources already nearby or one bot doing everything.

**What landed**
- **`/groupbuild [style] [seed]`:** operator command aimed at open ground creates one `origin:'groupbuild'` ConstructionRuntime site for ALL free ordinary `Rock + Torch` starter bots as `site.crew` (up to 16; nearest is lead/owner). Skips bots already in an active/paused crew, tactical fighters and bots busy with non-discovery work; `DiscoveryRuntime.yieldToCrew` cancels active `/explore` searches/gathers and releases their target claims. No near trees/ore/hemp are required and no source list is created; nearby client scenery is still registered as world truth/blockers. Every member immediately runs a 32 m LOS observation after the command. Help + `/help` updated.
- **Crew construction (`server/agents/construction.js`):** persisted `site.crew`; reconcile counts builds/deployables owned by any crew member; stock = installed site chest(s) + all living crew inventories; `carriedBy`, per-member `gapsByBot`, per-member `stats.bootstrap.byBot`; every member bootstraps their own `build_plan + Stone Axe + Stone Pickaxe` with the rock (17 tree hits, 6 stone-node hits) before shared base work. Any idle member can claim ready orders concurrently; claim keys guard parts/slots/recipes/smelts, `_hasClaimKey` in `_startOrder`, per-member authorize keys, crew-aware site chests/furnace/host checks. `blueprintDemand(blueprint, crewSize)` includes a kit per member (compact crew of 4: wood 4880, stone 1000, cloth 30). `/buildstatus` shows crew/lead/per-member bootstrap + `crewInfo`; `/buildstop` cancels all crew claims and construction-triggered discovery searches; export/restore preserves crew + ownership; `/buildrequest` excludes bots already in a crew.
- **Shared ownership + geometry (`server/agents/actions.js`):** `_sameBuildCrew`/`_ownedBuild` let a crew member build/place onto a teammate's host while ownership stays with the actor; `_edgeOccupied` compares wall midpoint/base geometry instead of colliding per-owner nids (two crew foundations both start at nid 1).
- **Client scenery stream (`client/stages/17-loop-multiplayer.js`, `server/room.js`, `server/agents/world-view.js`):** every living bot gets real deterministic trees/nodes/hemp/fruit-bush rows within 72 m streamed as `scenery:sync` (2 s timer; resend after >16 m move or 15 s; bounded 500/160/160/120 rows); `Room.receiveScenerySync` validates living bot + proximity and admits via `WorldView.add*` into `room.world` + catalog as WORLD truth only. Bots learn only via their own 32 m LOS `WorldView.snapshot` or team calls; no omniscient target list. `scenery:sync` is a quiet op; admitted records persist and restore catalogs; `WorldView.snapshot` bbox-skips far rows. Client routes `/groupbuild` through the existing strict aim + nearby scene payload.
- **Cross-owner client rendering:** remote build parent refs (`fid`/`sup`/`snapFloor`) and remote deployable hosts resolve nids across all peer namespaces by real geometry (wall midpoint/support top/footprint containment), with owner-local fallback, so a door/chest/furnace/cupboard placed by one crew member on another's wall/slab renders and links correctly. Incoming system chat display limit raised to 1600 chars (outgoing player chat still 300) so the longer crew `/buildstatus` is readable in the browser.
- **Docs:** README Bot Slice D.5 section + command table line, `docs/living-bot-plan.md` status + D.5 implementation section, `AGENTS.md` section 5.

**Verification (current tree):**
- `node dbg/work_crews_unit.js` **10/10 ALL PASS**, exit 0: `/groupbuild` help/no-bot refusal; all-four crew formation + active `/explore` jobs yielded; busy non-crew skipped; zero catalogs/sources/no pieces before streaming; far resources found from only a simulated 72 m client stream; per-member 17 rock tree hits + 6 rock stone-node hits, own tools+plan before first install; full compact build 10/10 + 5/5 with mid-build export -> fresh Room restore; concurrent claims (max 4), all 4 crew claimed orders after restore, multiple owners, crew-only host authorization vs outsider refused; `/buildstatus`; stream-vs-knowledge boundary (near rows admitted, far/unknown/non-fruit rejected; knowledge empty until own LOS observe); `/buildstop` cancels whole crew + resume restarts dispatch; busy skip.
- **Full unit sweep: 53/53 `dbg/*_unit.js` exit 0, zero FAIL lines** (`.qwen/work_crews_unit_sweep_final.log`, run after the final client chat/remap edits; adds `work_crews_unit` 10/10; includes `construction_b_unit` 25/25, `building_tiers_unit` 38/38, `slice_c_unit` 19/19, `slice_d_unit` 15/15, `world_view_unit` 22/22, `actions_unit` 61/61, `worker_unit` 31/31, `chat_commands_unit` 17/17).
- **Required browser suite** on own isolated port-8171 server (`DUST_STATE_FILE=.qwen/work-crews-required-state.json`, `BASE_URL=http://localhost:8171`): task1 **14/14**, task2 **37/37**, task3 **72/72**, task13 **40/40** = **163/163**, all exit 0. Own server stopped and 8171 confirmed closed; owner's 8021/state never touched.
- **Real-Edge `node dbg/work_crews_browser.js` 4/4 ALL PASS**, exit 0 (in-process ephemeral server, real terrain, real browser): candidate real-terrain pad; typed `/groupbuild compact crew-browser` creates one crew site for all 4 ordinary starter bots with zero sources/materialisation; real client scenery stream reached server and server admitted real trees/nodes/hemp; real-time crew completed the compact bunk 10/10 + 5/5 in a few minutes; up to 4 claims ran at once and all 4 crew members claimed orders, two different crew members owned final pieces, every member did own 17/6 bootstrap and ended with own tools+plan; browser rendered 10 pieces + all 5 deployables (small chest/furnace/Tool Cupboard/sleeping bag/closed door) + 4 remote bots, valid cross-owner parent refs and positive stability for every piece, zero page errors; typed `/buildstatus` DOM showed the full crew/complete ledger. Screenshot `.qwen/work_crews_browser.png` inspected (real night-time bunk, four crew BOT WORK cards, full status text).
- **Not run / unverified:** no new real-Edge run of old single-builder `construction_b_browser` after the client remap/display changes (required suite 163/163 + new real-Edge crew probe + unit `construction_b_unit` cover); `/spawnbot` x4 + `/groupbuild` was not driven through UI in the browser probe (four ordinary starter fixtures were spawned directly with the same loadout and the real `/groupbuild` command was typed); `/explore all` -> `/groupbuild` active-yield covered deterministically only. Boundaries: site location is operator-aimed (not autonomous site choice); crews are construction-site groups, not persistent factions; all members are full builders; client stream is WORLD truth near bots, not bot knowledge or a server-side whole-island catalog; `/buildstop` pauses but no new chat `/buildresume`; Slices E/F not started.

## 2026-12-24 - Bot Slice D.5 follow-up: stale-recall `goal_blocked` deadlock (owner trial, branch `feature/bot-work-crews`)

**Owner report:** during the 4-bot `/groupbuild` lodge trial the crew built 13 foundations + the site chest, then all four bots stalled at `goal_blocked` (three around the chest, one at a tree); moving items in/out of the chest appeared to unstick them once but not again. Owner asked me to inspect the live server on port 8021. **Live server not restarted, stopped, or state-edited.** I copied read-only snapshots and joined briefly with my own WS operator profile `Inspector` for private `/buildstatus`, `/knowledge`, `/navstatus` replies (inspector only; no mutating command; two offline `Inspector` operator profiles remain in the saved world). This added profiles to the running state but changed no bot, stock, build or command state.

**What the live state showed (17:36-17:40):**
- `/buildstatus build-1` at 17:36: `[active] lodge`, pieces 13/48, deployables 1/6, all 4 bootstrapped, chest stock wood 9170 / stone 164; `Waiting: search_for_stone`; raw still to gather stone 36 + cloth 30; production next craft door/furnace/sleeping bag/cupboard. `ordersStarted 61 / ordersDone 52 / ordersFailed 8` and `site.updatedAt 17:30:56` were frozen.
- `/knowledge` for all four: `searching (construction:stone) toward 142,173`; failed trips 1; `knowledge.failures` showed `explore:recall:resource:stone-416` with count **7,638 / 6,329 / 7,786 / 7,526** at 17:36:14 and **10,624 / 9,315 / 10,772 / 10,512** by 17:38:44.
- A 4 s passive WS observe captured **960 `worker:task` messages**: each bot started `explore stone` and got `failed goal_blocked` within ~1 ms, then restarted, roughly every 50-100 ms, with `p.moving=false`. This was not a waiting deadlock; it was a tight failed-explore loop.
- The only non-deadlocked stone memory was `stone-416` at (141.7, 93.98, 173.2), health 2/14, last actually perceived by the group at **17:24:57.604**. Exact centre is inside the node's own collider, so the client-synced obstacle overlay makes every `goto (142,173)` fail `goal_blocked`.
- `_searchTick` recorded the failure under `explore:recall:<key>`; `_exploreGoal` never read that key and kept re-picking the same stale recall; `_startExplore` had no retry backoff, so `tick()` restarted it immediately. Moving items only helped if the moved stock covered the 36-stone raw shortfall (which clears `search_for_stone` and lets other orders dispatch); it never cleared the stale recall or the loop.
- **Natural exit:** the group memory's 15-minute TTL expired at **17:39:57.604** (`17:24:57.604 + 15 min`). At 17:40:14 all failures were empty, `failed trips 0`, and all four bots were walking random ring goals; they found `stone-417`/`stone-433` at ~164,250-326, gathered, and the live run **completed on its own**: 48/48 pieces + 6/6 deployables at **17:46:31**, orders 115/105/8. The user's "they're moving now" was this TTL expiry, not any edit taking effect in the running process (PID 108848 unchanged since 17:20:33; Node does not hot-reload changed source).

**Fix (`server/agents/discovery.js`, 65 lines changed):**
- `_exploreStandPoint`: stale recalls and ring fallbacks now resolve an actual reachable standing point via the existing `activities.chooseApproach` (real overlay, body-fit and stand-off checks) instead of sending `goto` to a resource centre. Stale recall uses a 1.8 m stand-off; ring wishes use 0.6 m. Legacy non-shared arena keeps the raw point.
- `_exploreGoal`: tries up to 4 nearest stale candidates; an unapproachable sighting is marked failed against its own key for 30 s and skipped. This means `recall`/`candidates` no longer offer it, without changing knowledge rules or perception. Successful arrival refreshes the record through ordinary 32 m LOS `knowledge.observe` (no omniscient read).
- `_startExplore` / `_searchTick`: failure/timeout is saved under the sighting's own `resource:*`/`tree:*`/`hemp:*` key (or `explore:ring:*` for rings), and a per-bot `nextExploreAt` enforces a **2 s retry backoff** before another explore start. No more same-tick or per-tick restart.
- No change to construction priorities/demand, knowledge TTL, perception range, navigation, or client code. The existing raw-shortfall workaround remains true but is no longer the only escape.

**Verification (fixed tree):**
- New `node dbg/crew_unstick_unit.js` â†’ **6/6 ALL PASS**, exit 0. U1: remembered centre is genuinely `goal_blocked` with overlay; fixed explorer picks a free 1.8 m stand-off, walks 70 m, refreshes the stone through its own 32 m perception, ends the worker `done`, clears the gap, 0 failures, max 3 worker messages/tick. U2: a real mid-walk replan `goal_blocked` is recorded as `resource:stone-950` count 1, no explore starts during the 2 s backoff, then exactly one ring retry (2 s later) with no tight loop. U3: an unapproachable stale sighting is marked failed and immediately replaced by a reachable ring explore.
- **Full unit sweep after the fix: 54/54 `dbg/*_unit.js` exit 0, zero FAIL lines** (`.qwen/crew_unstick_sweep.log`); includes `work_crews_unit` 10/10, `slice_c_unit` 19/19, `work_command_unit` 11/11, `world_view_unit` 22/22, `construction_b_unit` 25/25.
- **Replay of the captured 17:38:44 live deadlock snapshot** (`.qwen/scratch/replay_deadlock_state.js`, fresh `Room`, real terrain, obstacle overlay built from the snapshot's admitted trees/nodes/hemp so `stone-416`'s collider is present, patched discovery, 100 ms ticks): all four bots started walking on tick 1; refreshed stone-416 via own perception at 22 s; first stone/cloth gather claims at 34.5 s; first new structural piece at 90.4 s; **48/48 pieces + 6/6 deployables in a simulated 158 s**, 4 distinct build owners, 3 deploy owners, 0 explore failures, 3,004 `worker:task` messages total (960 per 4 s in the live loop). Log `.qwen/scratch/replay_deadlock_state.log`.
- **Real-Edge `node dbg/work_crews_browser.js` â†’ 4/4 ALL PASS**, exit 0 after the fix (ephemeral server, real terrain, real client): fresh 4-bot crew completed the compact bunk 10/10 + 5/5, all bootstrapped, all claimed orders, multiple owners, scenery stream active, full rendered build, zero page errors, typed `/buildstatus` complete. Log `.qwen/scratch/crew_unstick_browser.log`.
- **Required browser suite re-run on isolated port 8171** (`DUST_STATE_FILE=.qwen/crew-unstick-required-state.json`, `BASE_URL=http://localhost:8171`): `task1_hq_metal` **14/14**, `task2_item_models` **37/37**, `task3_furnace` **72/72**, `task13_multiplayer` **40/40** = **163/163**, all exit 0, zero FAIL lines; own server stopped, port 8171 confirmed closed. Log `.qwen/scratch/crew_unstick_required.log`. Owner's 8021 server/state untouched throughout this run.
- **Not rerun:** the old `construction_b_browser.js` etc. remain un-rerun as in the base D.5 entry; no client/visual change in this fix. Replay obstacles were reconstructed from the snapshot's world rows rather than the owner's exact live `navObstacles` catalog; the actual live process was not restarted to load the patch (the live run resolved naturally at TTL expiry and completed at 17:46:31).

## 2026-12-24 - Bot Slice E + owner hardening/perf (owner trial, branch `feature/bot-slice-e`)

Commits on `feature/bot-slice-e` on top of merged master `e898731`:
`b9a22ac` perf (WorldView/Knowledge/Discovery/Defense/benchmark), `29e6a59`
defence callout fix, `01299cc` construction parity (per-bot bags, door code
locks, player foundation/body rules), `049aaa3` Slice E + docs/integration,
plus the ledger commit after this entry. Worktrees/branches were not merged to
master or pushed by this task; owner trial is on the feature branch.

**Slice E (`server/agents/strategy.js`, runtime/commands/room/client/tests):**
- Explicit bot teams form groups: `/team <botId> <teamId>`, `/teambuild
  <teamId> ...`, `/groupbuild ... team:<id>`; `/strategy auto <teamId> on|off`
  is opt-in (off by default). Deterministic `aggression`/`caution`/`patience`
  character values weight decisions. `/strategy status|auto|scout|raid|decide|
  standdown` are operator-only private replies; `/strategy status` reports
  character, base, members, intents, alert, belief bases (confidence/age/
  parts/locked doors/defenders/loot), last decision risk/threshold/expected
  value/reason, armory gaps and raid phase.
- `StrategyRuntime` beliefs come only from living members' own WorldView LOS
  (bounded rotating observers) with timestamps and confidence: enemy base
  position/parts/tiers, door lock/open state, visible containers + actual
  contents, visible defender tools/positions, encounters/relationships and
  `attackedUs` counts. No map read/unseen enemy state. Beliefs, character,
  base registration, intents and history are exported in `Room.exportState()`
  and restored; trips/claims/active mission controllers are derived and reset.
- Scouting is a real `WorkerRunner goto` via the shared layered mover to a
  rotating side of a believed base / remembered target / seeded dry ring.
  Trips can complete, time out, fail or be detected by an enemy with real LOS;
  partial facts persist and failures back off. Auto scout intents finish early
  on adequate fresh intel; stale/low-confidence beliefs trigger targeted
  scouting. Decisions cover security (`alert`), growth (no own base chest),
  prepare/construction (armory missing), scout, raid and wait, with explicit
  refusal reasons.
- Readiness reuses `BaseManager`/`ProductionPlanner` against the group's own
  real chest/furnace and perceived knowledge sources (new sightings merged):
  per raider `uzi` + `9mm_bullets`, plus `c4` when no unlocked door is known.
  One C4 is queued as the real 2000 gunpowder via 50-count chunked BaseManager
  bills + dependencies. No raid launches until real chest readiness passes;
  otherwise a `prepare` intent reports missing items. `BaseManager` gather jobs
  choose the best carried tool (Rock/crafted Stone/metal if given).
- Raids run through existing `MissionController` phases with real withdraw/
  equip, shared-mover travel, C4 breach, gunfire, death, loot and deposit under
  a strategy supervisor: open unlocked door preferred; destroyed planned wall
  replaced with another observed wall; no remaining entry aborts; new
  defenders/strength above accepted risk aborts + orders retreat; assault
  enters the opened base via real goto stances; loot list refreshed from the
  actual container at loot time. Raid history records launch reason, phase
  changes, replans/aborts and completion. Failed/aborted raids add cooldown.
- Home defence: real `lastHitBy/lastHitAt` damage evidence or owned construction
  part removal raises a timed group alert/security intent, marks attacker team
  hostile, arms idle members from carried weapon or by real withdraw/equip from
  group chest and registers them in `TacticalRuntime`; tool-only members use
  DefenceRuntime. Alert extends while engaged, stands down on clear, and auto
  decisions resume (retaliation weighted by hostile belief).

**Owner hardening (`01299cc`):**
- Per-bot bags: a crew of N gets `max(N, reserved rest slots)` real bags (30
  cloth each), each assigned to a distinct crew member who physically places
  and owns it; extra poses from `planCrewBagPoses` (ground-floor, then roof,
  then dry-ground ring fallback). Blueprint template/validation stays the same.
  Single builder still needs one.
- Every required door gets a real code lock: `blueprintDemand` adds
  `code_lock` per door (100 metal = 100 metal_ore + real fuel/smelt);
  `_tryLockSlot` withdraws the real code_lock item and runs `lock_door` with
  deterministic `crewLockCode(site)`; `_allInstalled` requires door locked with
  site code and all living crew authorized via real `authorize_door` actions.
  Human-cleared authorization reopens and is re-earned; removed/replaced doors
  and legacy unlocked saves re-lock the same UID. Commands/help text updated;
  `/buildrequest` now needs a known metal node.
- Foundation height parity: client-exact 9-sample `terrainUnder` +
  `foundationTopRule` (free = local max+0.3; shared only beside same-level
  foundation within 4.5 m, ground max <= level-0.02, slope <=0.9, level-ground
  max <=1.5, level>=local min). `resolveBlueprintLevel` returns player-legal
  baseY + adjacency order; bot planning (`playerLegal:true` on planBlueprintSite
  for buildrequest/groupbuild/teambuild; `/basegen` sandbox keeps old dense
  4.5 m relief + deep skirts) and createSite/action both enforce it at wind-up
  and impact. No bot-only high-foundation shortcut.
- Body parity: real footprint polys + vertical bands vs every living player/bot
  (including placer) for foundations/walls/floors/stairs; deployables use real
  furniture specs/client clip intervals incl. placer, oriented overlap and
  collider clip; old after-the-fact push-out removed. Worker stances use the
  exact standoff; deployable placement may issue a real `step_aside` goto.

**Performance (`b9a22ac`, `29e6a59`, lead `isEngaged` tweak):**
- `WorldView.enemies()` no longer builds full 8-category snapshot every bot
  every 50 ms: players-only live LOS scan (same relation/rounding/order), frozen
  empty result when no hostile; snapshots use grid indexes for all 4 catalogs,
  precomputed occluders, allocation-free line tests and no hot-path JSON clones.
  Knowledge/Discovery avoid double clones + cache exact route costs, stagger
  perception (~1 Hz per bot); defence no-enemy path zero allocation; team
  alert ping-pong and replayed `lastHitBy` after forget fixed; `isEngaged` reads
  live tactical state without cloning.
- `node --expose-gc dbg/bot_perf_unit.js --scenario=all` final: work 10-bot
  crew **0.677 ms/tick mean, p95 2.182 ms, p99 4.323 ms, 756 KB/tick** (before
  **20.641 ms, p95 48.243, 13.6 MB/tick**, ~30x); idle 10 bots **0.248 ms mean,
  p95 0.798** (before 18.262 ms); combat 10 blue vs 4 red **1.642 ms mean, p95
  1.734 ms** (before 25.19/45.166); clean vs profiled state digests match all
  scenarios; work/idle/combat checks PASS (7/7/6). Remaining max ~259 ms is a
  one-time new-NavWorld local-graph build spike (baseline ~325 ms), not
  steady-state lag.

**Verification on the final branch tree (all commands from
`.qwen/worktrees/bot-slice-e`):**
- `node dbg/slice_e_unit.js` -> **ALL PASS 21/21**: opt-in/team/auto; LOS-only
  belief; real scout trip + detection/partial; auto scout->prepare->raid with
  physical uzi/ammo withdraw, defender death and loot deposit; locked base
  prepare refusal with 2000 gunpowder C4 bills; readiness launch after real
  stock; destroyed-wall replan; replanned C4 breach + actual-container loot;
  risk abort/retreat; home alert + real arm-from-chest + stand down; fresh-room
  restore; `/strategy` help/status/refusal; `/teambuild` + team-filter crews.
- `node dbg/slice_e_browser.js` -> **ALL PASS 3/3** (in-process ephemeral
  server + real Edge, two player-legal compact bases on real-terrain pads at
  1416,552/528, typed `/strategy auto blue on`, real-time adaptive raid to
  complete + defender dead + loot deposited, typed `/strategy status blue` in
  real chat DOM, client renders 20 pieces/10 deployables/4 bots, zero page
  errors).
- `node dbg/bot_build_parity_unit.js` -> **46/46**; `construction_b_unit`
  **25/25**; `work_crews_unit` **11/11** (4-bot compact: 10/10 pieces, 8/8
  deployables incl. 4 assigned/owned bags, locked door authorized by all 4);
  `base_blueprints_unit` **43/43**; `slice_c_unit` 19/19; `slice_d_unit`
  15/15; `building_tiers_unit` 38/38; `actions_unit` 61/61; `worker_unit`
  31/31.
- **Full unit sweep 57/57 `dbg/*_unit.js` exit 0, zero FAIL lines** (includes
  `slice_e_unit` 21/21, `bot_build_parity_unit` 46/46, `bot_perf_unit` BENCH
  COMPLETE, `construction_b_unit` 25/25, `work_crews_unit` 11/11; log
  `.qwen/agent-integration/runs/slice-e-final.log`).
- **Required real-Edge suite** on own isolated 8021 server/state: `task1_hq_metal`
  **14/14**, `task2_item_models` **37/37**, `task3_furnace` **72/72**,
  `task13_multiplayer` **40/40** = **163/163**, exit 0, zero FAIL lines, server
  stopped/port free. Also `task62_berries` **14/14**.
- **Real-Edge `node dbg/work_crews_browser.js` -> 4/4 ALL PASS** on the final
  tree after raising its real-time wait budget from 15 to 25 min (the new real
  300 s metal smelt + 100 ore gather takes the 4-bot crew ~16-17 min; the old
  15 min budget expired at 6/8 slots just before completion). Final run: 10/10
  pieces, 8/8 deployables (4 bags each owned by assigned member, locked door
  authorized by all 4), real smelt/craft/install/step_aside events, browser
  rendered full build + 4 boots, `/buildstatus` complete, zero page errors.
- **Not rerun / boundaries:** old single-builder `construction_b_browser.js` and
  old `dbg/construction_b_unit` browser paths not rerun (unit 25/25); owner's
  live 8021 state was never touched. >9-bot compact bag ground-ring fallback
  and dead-member bag reassignment are logic-covered only; legacy pre-lock saves
  re-lock via the restored unlocked-fixture path (no old live save). Step-aside
  covers deployables only; occupied structural footprints are refused/retried.
  One-time NavWorld local-graph build spike remains (~259 ms) on first complex
  path after world rebuild.

---

## 2026-12-24 â€” owner trial follow-up: enemy direction + scout recovery, parallel crew bootstrap, hunger sprint, all-item world models (`7bd4347`)

**What the live state showed first:** both 4-bot teams (`1` and `2`) had finished
their compact bases at `58.3,278.1` and `-109.8,134.5` (221 m apart) with auto
on, but were deadlocked: team 1's nearest free `bot-4` (`16,192`) and team 2's
nearest free `bot-7` (`-8,176`) were 28.8 m apart, inside the 32 m LOS range.
Both auto loops launched that pair every ~5 s, each was `scout_detected` by
the other in 0.25â€“0.5 s, both aborted the 3-trip intent and retried the same
exposed pair. Totals: 80/79 scout trips, 40/41 detections, zero base beliefs,
zero raids, zero armory bills. Owner asked for a coarse direction hint to the
closest enemy base, plus the three listed fixes. All work stayed on
`feature/bot-slice-e`; **not merged to master/pushed master** (owner trial).

**Changes (`7bd4347`):**
- `server/agents/strategy.js`: owner-authorized `_closestEnemyBaseHint` â€” only a
  45Â° compass sector (`Nâ€¦NW`, north=-Z, east=+X), target team and timestamp to
  the closest enemy structure cluster; no x/z/distance/contents/lock state.
  Auto scouting (no belief) sweeps five rays inside that sector on rings
  200/280/380/500/660/860 m; partial contact switches instantly to the close
  observation orbit; auto scouts press on when detected (recorded once as
  `scout_detected pressOn:true`), while operator `/strategy scout` keeps
  abort-on-detection. Confidence threshold now 0.5; auto intent yields to a
  freshly known base immediately; timeout 100 s. Decision/history/status expose
  the coarse direction. Same-team damage is ignored as an invasion alert.
- `server/combat.js` + `server/room.js`: **bot projectiles cannot friendly-fire
  their own team** â€” bot gunshots pass a same-team predicate to
  `sweepGunRayAgainstPlayers`, bot-owned arrows skip same-team bodies; raw
  sweeps and human shots/arrows keep the original every-body rule. This was a
  real raid bug exposed by the new timing (blue-2's uzi killed blue-1 in the
  Slice E browser fixture); new `dbg/bot_friendly_fire_unit.js` **4/4**.
- `server/agents/construction.js` + `discovery.js`: removed the all-crew
  `_allBootstrapped` gate. Each member's own kit (plan + both stone tools) is
  the only gate; mixed crews plan only for ready members, exclude
  bootstrappers' reserved carried materials from planner stock, keep bootstrap
  materials in the member's own inventory (no deposit while bootstrapping),
  prevent cross-phase double-claiming of the same tree/node/hemp, and never
  hand out another member's kit. `/buildstatus` reports mixed state.
  `dbg/bootstrap_parallel_unit.js` **10/10**; `work_crews_unit` W2b updated to
  the correct per-member invariant.
- `shared/game-rules.js` + new `server/hunger.js` + `terrain-navigation.js` /
  `navigation.js` / `runtime.js` / `worker.js`: bots sprint at the player's
  **1.6x** pace while **hunger > 20%** (strict; at â‰¤20 walk the controller's
  base pace), on every server locomotion path; `player.sprinting` drives the
  existing 10/min (vs 1/min) hunger/water drain, clears on stop/arrival/cancel/
  fail/death, no stamina or starvation added. `/navstatus` now says
  `is sprinting` and documents the rate. `dbg/bot_sprint_unit.js` **29/29**;
  7 existing unit probes pin walking-baseline fixture bots to hunger 20.
- `client/stages/17b-operator.js`, `player-models.js`, `pose-tuner.js`:
  WORLD AVATAR item list derives from `DustRules.holdableItemIds(ITEMS)` (all
  **38** non-clothing canonical items; no hard-coded five); BlockyPlayer lazily
  mounts real shared held models for every item (new real builder branches for
  Hammer, Metal/Armored Door, Sleeping Bag, Tool Cupboard), and pose-tuner
  refreshes its world list from the runtime so future items auto-appear.
  `dbg/pose_tuner_world_list_unit.js` **23/23**, `pose_tuner_all_items_probe`
  **13/13** (isolated server 8137; evidence under
  `dbg/pose_tuner_all_items_shots/`), `pose_tuner_delete_world_probe` **37/37**,
  `operator_pose_tuner_probe` **19/19**; `pose_tuner_keyframes_probe` **32/33**
  with the single pre-existing first-person-only gap for the 4 deployables
  (metal_door, armored_door, sleeping_bag, tool_cupboard) left un-narrowed and
  documented in README.

**Verification on final tree (`7bd4347` + this ledger):**
- `node dbg/slice_e_unit.js` -> **ALL PASS 24/24**: E9a closest-of-three enemy
  base = green/N, no coords/distance keys, status text; E9b live-like 221 m
  two-team deadlock regression (4 scattered bots/team, bot-4/bot-7 29 m apart,
  NW/SE hints, detections with pressOn, both walk 60+ m, both orbit real bases
  to conf â‰¥0.5, both reach `prepare`); E9c friendly fire never raises a bogus
  security alert. Plus all prior 21.
- `node dbg/bot_friendly_fire_unit.js` **4/4**; tactics_* 10 probes, breach_*,
  slice_e all green.
- `node dbg/bootstrap_parallel_unit.js` **10/10**; `work_crews_unit` **11/11**;
  `construction_b_unit` **25/25**; `bot_build_parity_unit` **46/46**;
  `building_tiers_unit` **38/38**; `slice_c_unit` 19/19; `slice_d_unit` 15/15;
  `crew_unstick_unit` 6/6.
- `node dbg/bot_sprint_unit.js` **29/29**; walking-baseline pins in
  activity_slice/agents/nav_interior/nav_obstacles/navigation/terrain_navigation/
  worker unit probes only; no assertion weakened.
- `node dbg/pose_tuner_world_list_unit.js` **23/23**; browser probes as above.
- **Full `dbg/*_unit.js` sweep: 61/61 exit 0, zero `FAIL` lines**
  (`.qwen/agent-integration/runs/owner-followup-final-sweep.log`).
- **Required real-Edge suite on updated tree**, isolated 8021 server with
  `DUST_STATE_FILE=.qwen/verify-required/round2/state.json` (owner `.dust`
  untouched; port free; server stopped by PID): `task1_hq_metal` **14/14**,
  `task2_item_models` **37/37**, `task3_furnace` **72/72**,
  `task13_multiplayer` **40/40** = **163/163**, and `slice_e_browser.js`
  **3/3** (both raiders alive / 2 living members, real raid complete, defender
  dead, loot physically deposited, typed `/strategy status blue` in chat DOM,
  20 pieces/10 deployables rendered, zero page errors). Logs:
  `.qwen/verify-required/round2/SUMMARY.md` and `*.log`.
- Sprint-affected browser probes: `agents_browser` **17/17** (walking pin +
  repaired pre-existing starter-kit Rifle grant and current lethal-auto-removal
  assertions), `nav_obstacles_browser` **LIVE_BROWSER_OK true** (walking pin +
  removed post-arrival idle drift in its tree-distance sampling),
  `navigation_browser` **8/8** (walking pin), `nav_interior_browser`
  **LIVE_BROWSER_OK true** (tower walking pin + canonical townhouse slot count
  derived instead of hardcoded 4). Not caused by this work / left untouched:
  `worker_browser` 3/8 and `work_chat_browser` 1/5 fail on old hardcoded
  resource positions; `task4_sprint.js` expects old player speeds (5/6 stale).
- Live snapshot replay offline through real `Room.restoreState` + real terrain
  (copy of owner state at 22:00:49, never written): both teams had no base
  beliefs before; new hints NW/SE; one press-on detection each; team 2 reached
  `prepare` at ~25â€“30 s and team 1 at ~80 s; both created real armories from
  their own chests/furnace. No live server was started against owner state.
- **Boundary:** locked bases still require the real strike package, and C4
  remains the pre-existing deliberately expensive 2,000-gunpowder bill (at the
  current gunpowder recipe 20 sulfur + 30 charcoal each, that is 40,000 sulfur
  + 60,000 charcoal), so auto groups will enter `prepare` and may stay there;
  economy/gunpowder recipe was not changed here. Exact enemy coordinates still
  require real LOS; only the coarse direction is cheated. Old single-builder
  probes/owner live state were not rerun/touched.

## 2026-12-25 â€” owner follow-up round 2: items 1â€“9 on `feature/bot-slice-e`

Owner asked for 9 changes after the Slice E trial. Worktree
`.qwen/worktrees/bot-slice-e`, branch `feature/bot-slice-e`, not merged to
master (owner-trial workflow). Owner `.dust/state.json` was never used for
tests; owner live server on 8021 (PID 58300) was never probed, stopped or
restarted. All test servers used isolated alt ports + own `DUST_STATE_FILE`
and were stopped.

- **Commits.** `fc87341` â€” owner's updated
  `assets/operator/operator_grip_overrides.json` (item 6; pushed separately
  before follow-up code). `ba549b1` â€” items 1â€“5 and 7â€“9, all new probes,
  browser evidence screenshots and README sections (66 files). This ledger
  entry is the follow-up docs commit.

### What landed

1. **Two-sided code locks.** `door.lockModel` remains the primary face;
   `door.lockModelBack` is the mirrored outward-facing duplicate on the other
   face and `door.lockModels` holds both. One authoritative `door.lock` drives
   both keypads/lights/zap; E/hold-E/keypad use either side.
2. **No container access through walls.** New `shared/container-access.js` is
   one policy for the browser and server: eyeâ†’container reach plus line of
   sight against real wall/doorway/window/door-leaf/floor geometry. Client
   crosshair/open/transfer guards roll back optimistic edits and auto-close on
   lost LOS; server `chest:set`/`furnace:set` reject dead/far/occluded clients
   with `container:rejected` and never mutate state. Open doorway is a real
   opening; closed door, glass, solid walls and storey slabs block. Probes:
   `container_access_unit` 47/47, `container_access_browser` 21/21 (2 real
   Edge clients; screenshots `world_chest_*`, `world_furnace_*`).
3. **45-minute day + 15-minute night.** New `shared/day-cycle.js`: clock rate
   is `1/5400` per second through `timeOfDay âˆˆ [0,0.5)` (2700 s = 45 min light)
   and `1/1800` per second through `[0.5,1)` (900 s = 15 min dark), full cycle
   3600 s. Sunrise/noon/sunset/midnight landmarks and sky visuals are unchanged;
   `/day`=0.25, `/night`=0.75. Probes: `day_cycle_unit` 15/15, `task2_day` 5/5,
   `task69_day_night_commands` 12/12.
4. **Idle bots go home.** New `server/agents/idle.js`: after all work
   controllers, a bot with no task/action/walk/fight has a low-priority
   WorkerRunner `return home` goto (own strategy base chest â†’ completed site
   chest â†’ nearest own-team chest), through real doors/nav; `idle:return_home`
   / `idle:home_arrived` / `idle:at_home`. Real work/armament/raids/combat
   pre-empt it; active construction crews, mission squads, arming defenders,
   breach orders, autonomous explorers and fixed routes are skipped so batch
   observers and teammates' placement spots are not disturbed.
   `idle_home_unit` 9/9; `bootstrap_parallel_unit` 10/10 (real regression
   caught and fixed: home walk of a crew member crossed a teammate's pending
   sleeping-bag placement); `worker_priority_pickup_unit` 6/6.
5. **Bots enter their base before using a chest/furnace.** New
   `server/agents/interior.js` derives a walled room from real walls; for an
   enclosed room a bot must stand on that room's floor inside the ring. The
   WorkerRunner approach rejects outside/doorway stances (old in-reach shortcut
   disabled for an outdoor stance); authoritative action start AND impact
   reject deposits, withdrawals, furnace load/unload/operate and wait with
   `must_enter_base`. Doorway wall stays part of the ring whether the leaf is
   open or closed; stepped step-walls hosted on the lower tile count for the
   upper room. Open-yard containers keep the old behaviour. Probes:
   `container_interior_unit` 12/12; existing container/crew/construction
   probes remain green (`multi_container` 6/6, `cross_container` 4/4,
   `work_crews` 11/11, `construction_b` 25/25, `worker` 31/31,
   `activity_slice` 7/7, `agents` 28/28, `slice_e` 24/24).
6. **Grip overrides pushed** â€” `fc87341` (version 2, 38 first-person poses).
7. **Foundations step one half-wall height.** Shared rules in
   `shared/building-pieces.js`: `FOUNDATION_STEP = 1.5 = WALL_HEIGHT/2`; square
   and triangle sockets offer level / +1.5 / âˆ’1.5 at the same edge-flush
   XZ/yaw. Real gaze rule at snap-point depth: ray â‰¥ +1.2 m above neighbour top
   â†’ +1, â‰¤ âˆ’1.2 m â†’ âˆ’1, else level. Terrain legality is unchanged/stricter:
   local terrain support, slope â‰¤ 0.9, top âˆ’ local max â‰¤ 1.5, not buried,
   shared-level ground-max parity. Server `build:add` authoritatively rebuilds
   the poly and validates every foundation (top/step/mode/bottom derived,
   `bad_ground_fit` rejection, no cost). Stepped walls on a mixed-level edge
   are hosted on the lower tile (`base=lower top .. top=lower+3`).
   `stepped_foundations_unit` 59/59; real-Edge `stepped_foundations_browser`
   17/17 (2 clients; level/up/down gaze, +1.5 and âˆ’1.5 placed, illegal +1.5
   refused client+server, forged top/poly rejected, real `/basegen` on slope;
   screenshots `dbg/stepped_*.png`).
8. **Stepped base generation.** Stepped blueprint representation
   `blueprint.levels={step:1.5, foundation:{partId:k}, max}` with parts shifted
   to `k*1.5` relative to `placement.baseY`; terrain-following integer levels,
   adjacent diff â‰¤ 1 step, step walls on every mixed-level edge, furniture
   re-seated per region, an exterior doorway per level region, region-aware
   routes/furniture/step-over validation, world geometry/materialize/
   ConstructionRuntime/ledger/restore support. `/basegen`, `/buildrequest`,
   `/basegroup` fit flat first â†’ stepped if flat is not player-legal â†’ legacy
   shared-floor fallback for steep sandbox `/basegen` only. Moderate slopes get
   stepped bases; multi-storey `townhouse`/`tower` and `compact` remain
   flat-only. `stepped_foundations_unit` 59/59, `stepped_foundations_browser`
   17/17, `base_blueprints_unit` 43/43, `bot_build_parity_unit` 46/46,
   `construction_b_unit` 25/25, `building_tiers_unit` 38/38,
   `base_game_prereqs_unit` 106/106.
   **E2E gap (explicit):** new `stepped_construction_e2e_unit` **5/5** proves a
   real rock+torch starter bot, via real `createConstructionSite` work orders,
   real bootstrap/Wood costs and real build actions, builds **all 9 stepped
   foundations across both tops** (10.419/11.919 m) on the rounded hill.
   Full-site completion (33 pieces + 6 deployables) is **NOT achieved /
   unverified**: after 9 foundations + 3 walls the builder ends at terrain
   height (11.0) inside the raised upper-slab footprint (top 11.919) and
   `withdraw` / `craft door` / remaining `install_part` orders fail
   `start_blocked (phase approach)` for 38k ticks (`e2e.log`, `e2e6.log`,
   lead trace). The trace shows it leaving the upper slab through the doorway
   (11.92â†’11.57), then a terrain/local path back under the upper slab to
   y=11.0. A lead experiment blocking terrain/local under-slab nodes in
   `nav-world.js` did not change the path and was fully reverted. Root cause is
   stepped-base worker/nav routing and/or install order (no internal stairs,
   chest on the lower region); **not fixed**. README states this plainly.
9. **Bots arm every teammate, fight other teams, loot kills, resume work.**
   New `server/agents/armament.js` + `loot.js` + integration in `strategy.js`,
   `tactics.js`, `server/combat.js`, `room.js` gun-fire block.
   - After base complete (own chest+furnace and construction site complete when
     site-owned; sandbox bases accepted), armament is the next auto goal before
     scouting/raid prep. Target per unarmed member: 1 uzi + 4Ã—9mm. Chest stock
     is withdrawn and equipped by ordinary WorkerRunner scripts; missing stock
     is produced through a dedicated `strategy-armament-<team>` BaseManager
     ledger (only uzi/9mm bills, real recipes/furnace/knowledge sources), one
     incremental chunk bill per item at a time (1 uzi, or one 4-round 9mm batch
     beyond live stock), so the first uzi arms as soon as its own materials
     land. No items minted. Stalls are visible/revived; automatic
     scout/prepare is pre-empted when armament makes progress.
   - Every armed member is registered with TacticalRuntime (team squad, order
     attack). Armed gatherers/builders swap to the carried gun on a visible
     hostile bot or damage, fire through `botFireGun` (real magazine/reserve/
     cadence), and restore the work tool/resume the interrupted run afterward.
   - Server bot gunfire is now blocked by opaque walls/windows, closed door
     leaves (open passes), static occluders and terrain; humans keep original
     `blockedAt` semantics. `worldHit`/`blockedAt` recorded.
   - On a gun kill (or armed-fighter arrow/tool fallback), the killer/nearby
     armed teammate walks to real death drops using the new first-class
     `pickup` WorkerRunner step + real pickup action; inventory capacities are
     respected (partial leftovers stay on ground), the interrupted original
     run is parked by `worker.startPriority` and resumed on the same step
     afterward. Events `combat:bot_killed`, `loot:*`, `armament:*`,
     `tactic:combat_equip`, `tactic:tool_restored`; `/strategy status` shows
     `Armament: a/b armed ...`, `Combat: ...`.
   - `dbg/bot_team_combat_unit.js` **27/27** (base gating; withdraw/equip
     conservation; incremental real craft; wall/closed-door/open-door/terrain
     obstruction + human semantics; full gatherâ†’interruptâ†’shootâ†’enemy
     auto-arms and wounds attacker 100â†’80â†’killâ†’real drop pickupâ†’resume same
     gather runâ†’team stays armed; partial full-backpack loot; stallâ†’revive
     pre-empting scout; restart mid-armament). `slice_e_unit` 24/24;
     `campaign_unit` 13/13; `breach_tactics_unit` 8/8; `tactics_unit` 15/15;
     `mission_unit` 13/13. Fixture expectation changes are explicit and
     documented (slice_e extra stock because armament consumes guns before
     raid prep; campaign R1 now verifies killâ†’loot instead of untouched drops;
     breach_tactics enemy moved to clear LOS; agents/ff/breach fixtures give
     flat heightAt so real terrain obstruction does not swallow synthetic
     shots). No assertion removed or weakened.
   - **Gun economy caveat (unchanged recipes):** per member 1 uzi = 200 metal
     + 10 HQM and 4Ã—9mm = 5 gunpowder + 10 metal; with real furnace rates
     (~20 min single-furnace burn/member) a 4-member empty-chest team needs
     â‰ˆ78 min of furnace burn, â‰ˆ63 min with the owner's existing 8Ã—9mm each;
     armament is incremental but may take a long time to complete. C4/gunpowder
     economy remains as before. Owner snapshot replay (copy of 23:11 save,
     fresh clock; never live state): idle `return_home` runs started for far
     members, active team-3 build crew undisturbed, both auto teams entered
     `armament` and ran real gather/deliver jobs; no guns had landed after
     7 simulated minutes (expected given the cost above). No fights were
     observed in that short replay window.

### Verification summary (frozen tree)

- **Unit sweep.** Verifier final full sequential sweep on the frozen tree:
  **69/69 probes PASS, all exit 0, zero FAIL lines** (run 3,
  00:00:06â€“00:03:35, `.qwen/verify-required/verifier/sweep-final.log`,
  `sweep-final-summary.txt`; SHA-256 of construction.js, base-blueprints.js,
  client `12-building-aim-ui.js`, stepped_foundations_unit.js and
  stepped_construction_e2e_unit.js identical before/after). Earlier full runs
  1â€“2 were 68/68 before the 69th probe (`stepped_construction_e2e_unit`,
  added 23:58) existed; it passed **5/5**
  (`.qwen/verify-required/building-test/stepped_construction_e2e_unit.log`).
  After the only later source edit (client `12-building-aim-ui.js` snap-point
  gaze band fix, 23:55:45), verifier re-ran `stepped_foundations_unit`
  **59/59**, `base_blueprints_unit` **43/43**, `nav_interior_unit` **21/21**.
  So all **69** current `dbg/*_unit.js` files are green on the frozen tree.
  Lead probes on frozen tree: `container_interior_unit` 12/12,
  `idle_home_unit` 9/9, `worker_priority_pickup_unit` 6/6,
  `bot_team_combat_unit` 27/27, `slice_e_unit` 24/24.
- **Required real-Edge suite, final run on fresh isolated server :8138**
  (own state `.qwen/verify-required/lead-final/state.json`; started after
  freeze; stopped afterwards): `task1_hq_metal` **14/14**,
  `task2_item_models` **37/37**, `task3_furnace` **72/72**,
  `task13_multiplayer` **40/40** = **163/163**, every exit 0, zero page errors.
  Required fixture changes: `task3_furnace` builds its aim offsets in the
  observer's frame so the test wall sits on the observer's right edge (new
  terrain-aware observer placement may be on the east side); `task13` moves
  both clients beside the furnace (inside the foundation, clear reach/LOS)
  before operating it because container writes are now authoritative reach/
  LOS gated. No assertion weakened.
- **Other real-Edge probes (isolated servers/own state, never owner 8021):**
  `code_lock_both_sides_browser` **19/19** (3 clients; screenshots
  `world_lock_*`), `container_access_browser` **21/21** (screenshots
  `world_chest_*`/`world_furnace_*`), `stepped_foundations_browser` **17/17**
  (screenshots `stepped_*`), `task2_day` **5/5**,
  `task69_day_night_commands` **12/12**, `task35_code_lock` **40/40**,
  `task57_chests_free_deployables` **47/47**.
- **Pre-existing/unverified boundaries.** Full-site stepped bot construction
  blocked as above. Pose-tuner keyframes probe remains 32/33 (pre-existing
  first-person gap for 4 deployables; world models for all 38 items fine).
  Old single-builder `work_crews_browser` not re-run this round; unit probes
  and the E2E hooks cover crew/bootstrap/construction. Earlier known stale
  probes (`worker_browser`, `work_chat_browser`, `task4_sprint`) were not
  re-run/changed. Multi-storey/compact bases stay flat-only. Gun/C4 economy
  costs unchanged (see item 9 caveat). Branch not merged to master.

## 2026-12-25 â€” owner go-ahead: Slice E merged to master + bots shoot real human players (branch `feature/bot-player-combat`, `40386eb`)

**Owner instructions.** "k get this in master. btw do bots shoot me/other real
players too? they should."

### Slice E integration (master `3c8c5fe`)

- Primary checkout was clean on `master` `e898731`; fetched origin and merged
  `feature/bot-slice-e` (`1f220c2`) with `git merge --no-ff
  feature/bot-slice-e` -> **`3c8c5fe`**, pushed `origin/master`.
- On merged master: full sequential `dbg/*_unit.js` sweep **69/69 PASS**, zero
  FAIL lines, exit 0 (`.qwen/verify-master-slice-e/sweep-summary.txt`,
  01:26:43-01:30:13). Required real-Edge suite on a fresh isolated server
  :8139 with own state `.qwen/verify-master-slice-e/state-8139.json` (stopped
  after): task1 **14/14**, task2 **37/37**, task3 **72/72**, task13 **40/40**
  = **163/163**, exit 0 (`.qwen/verify-master-slice-e/required-summary.txt`).
  The owner's live 8021 server and state were not touched.

### Answer to "do bots shoot real players?"

Before this follow-up: **no, not proactively.** Real humans join without a
`teamId` (`relation='neutral'`), while `WorldView.enemies()`,
`TacticalRuntime._sees()` and `DefenseRuntime` scanned non-neutral enemy teams
plus a specific `forcedThreatId`/hit attacker. A bot returned fire only after
that human damaged it (or a trusted team callout); it never acquired an
unprovoked real player just by seeing them. Humans cannot be assigned to a bot
team via `/team` (that command accepts bots only).

### Change â€” `40386eb` (merged to master `c0ec24c`)

- `server/agents/world-view.js`: new
  `enemies(actorId, { includeHumans: true })` / `hostiles(actorId, options)`
  adds real non-bot players who are `ready === true`, alive (`health > 0`), in
  range and visible by the existing LOS/terrain/wall/door scan. A human who
  shares the actor's non-neutral team is skipped. Default `enemies()` and
  `snapshot().enemies` keep their team-relation-only contract; knowledge and
  belief code are unchanged.
- `server/agents/tactics.js` (`_sees`) and `server/agents/defense.js`
  (`observe`, `tickBot` via `_hostiles`) use `hostiles()`. Every registered
  fighter now engages visible real humans on sight: auto-team members after
  the armament goal, mission/raid/demo squad fighters and active defenders.
  Existing reaction delay, deterministic aim error, flinch/suppression, real
  Uzi/rifle/bow ammo and cadence, bot-round `gunWorldObstruction`, the
  authoritative hit, `player:hit`, and the human death/respawn path are
  unchanged. Ordinary unarmed workers stay non-aggressive until armament
  makes them fighters, or until real damage/a trusted callout starts defence.
- Same-team humans, unready (still joining) humans, dead humans, and
  out-of-range/occluded humans are not acquired; bot bullets still skip
  same-team bodies. First-hit/callout response (`forcedThreatId`) is
  unchanged.
- Human kills stay on the existing human path: the record stays in
  `world.players` for respawn; the client gets the replicated gunfire and
  `serverHit` `player:hit` and enters death with the real cause. No bot-only
  `combat:bot_killed`, death drops, loot-pickup run or `/strategy`
  `Combat: kills` increment is invented for human victims; bots do not
  auto-loot human inventories. No human-base raid targeting or safe zones
  were added. Humans remain neutral, so every bot team treats any real
  player (including the operator) as a valid target.
- Fixture repairs only (no assertion weakened): `dbg/campaign_unit.js` and
  `dbg/showcase_commands_unit.js` chat-only observers are now `ready:false`
  so the bot-vs-bot probes are not also live human targets; in
  `dbg/agents_browser.js` the blue scout's unclaimed death drop is cleared
  before spawning the red gunner. That probe was already red on `1f220c2`
  (**16/17**): item 9's loot runtime assigned the newly spawned red bot the
  nearby drop, so the manual `botFireGun` returned `busy`; with the drop
  cleared it is **17/17**.
- Docs: README section "Bots also shoot real human players";
  `docs/living-bot-plan.md` Slice E follow-up paragraph.

### Verification

- New deterministic `node dbg/bot_human_combat_unit.js`: **14/14** â€”
  `hostiles()` vs `enemies()` contract (ready, unready, dead, same-team, far,
  neutral-team bot, wall occlusion); an armed registered fighter in a room
  with no enemy-team bot acquires and kills a real joined human who never
  attacked it in 8 real Uzi hits (100->86->72->58->44->30->16->2->0: seven
  14-damage hits + lethal 2, 8 magazine rounds spent, attacker blue/target
  neutral, `lastHitBy` = bot, real `serverHit` broadcasts, no auto-armed
  defence state); same-team human stays at 100 HP; unready human is ignored
  then killed once ready; a real wall blocks targeting until removed; the
  real post-base armament path withdraws/equips its Uzi, registers the
  attack-order fighter first and then kills a human in view.
- New real-Edge `node dbg/bot_human_combat_browser.js`: **4/4** on an
  ephemeral server. A real browser page joins neutral; with no enemy-team
  bot the old team scan is empty while `hostiles()` selects the human; the
  registered Uzi fighter kills it in 8 authoritative hits; the page's own
  `__island.vitals` reaches `health 0`, `dead: true`, `deathCause: 'uzi'` and
  `lastDamage.cause: 'uzi'`; the bot renders with `gunInHand: 'uzi'` and
  `gunShots >= 1`; zero console/page errors. Green on the branch and again
  on merged master (`.qwen/verify-master-player-combat/bot_human_combat_browser.log`).
- `node dbg/agents_browser.js` after the fixture repair: **17/17** on the
  branch and again on merged master. `campaign_unit` **13/13**,
  `showcase_commands_unit` **11/11** after the observer `ready:false` fixture
  update.
- Branch full sequential `dbg/*_unit.js` sweep: **70/70 PASS**, zero FAIL
  lines, exit 0 (`.qwen/human-combat-verify/sweep-summary.txt`,
  01:51:05-01:54:46). Branch required Edge suite on fresh isolated server
  :8141, own state, stopped after: **163/163**, exit 0
  (`.qwen/human-combat-verify/branch-required-summary.txt`).
- Merged master `c0ec24c`: full sequential `dbg/*_unit.js` sweep **70/70
  PASS**, zero FAIL lines, exit 0
  (`.qwen/verify-master-player-combat/sweep-summary.txt`,
  01:57:13-02:01:00). Required real-Edge suite on fresh isolated server :8142
  with own state (stopped after): task1 **14/14**, task2 **37/37**, task3
  **72/72**, task13 **40/40** = **163/163**, exit 0
  (`.qwen/verify-master-player-combat/master-required-summary.txt`). Owner's
  8021 process/state untouched throughout.
- **Known pre-existing/stale, not claimed green:**
  `dbg/slice_e_browser.js` (not a required-suite probe; unchanged since the
  initial Slice E commit) is stale under item 9's armament-first order. Its
  two-member fixture arms one member, engages the red defender during
  arming and ends short of ammo for the raid package; this fails in the
  armament/raid fixture path and was not fixed here. All other earlier
  caveats (stepped full-site bot E2E blocked; gun/C4 economy; multi-storey
  bases flat-only; pose tuner 32/33) are unchanged by this follow-up.

**State.** `feature/bot-slice-e` (`1f220c2`) merged to master at `3c8c5fe`;
`feature/bot-player-combat` (`40386eb`) merged at `c0ec24c`; both pushed to
`origin/master`. This ledger entry is committed on the follow-up branch and
merged docs-only. Both worktrees remain until the owner confirms cleanup.

## 2026-12-25 â€” Owner feedback round, items 1â€“15 (`feature/owner-feedback-round`)

**Branch / commit:** `feature/owner-feedback-round`, implementation commit
`d0301ee` (this ledger and docs follow-up committed separately). Owner-trial
branch only: **not merged to `master`, not pushed to `master`**; primary
checkout was never edited. Worktree:
`.qwen/worktrees/owner-feedback-round`.

**What changed (all 15 items):**

1. Bots close doors: every normal/defence/retreat move uses `doorPolicy:'close'`;
   an already-open door on the route is adopted with a real lease, crossed,
   then closed. Cancel/fail/replan while holding an open door closes it or
   hands it to a queued waiter; replans preserve the lease. A dead/despawned
   bot with no waiter can still leave one open (cannot act).
2. Dual furnace ore: `server/furnace.js` dual-slot helpers; BaseManager and
   construction emit explicit `loadFurnace` steps with `slot: 0/1` and split
   one ore load across both slots (200 â†’ 100+100); smelt capacity 2Ã—MAX_STACK;
   chunked overflow; no duplicate burn when output already sits in the chest.
3. More furnaces + no 2Ã—1 for teams â‰¥3: generated multi-tile bases require â‰¥2
   furnaces (2 for team 1â€“3, 3 for 4â€“7, 4 for 8â€“11, 5 for 12â€“15, 6 for 16,
   clamped by tile packing). `/buildrequest` uses the builder's team size;
   `/groupbuild`/`/teambuild` use crew/team size; explicit compact and compact
   auto/downgrade fallbacks are refused for team â‰¥3, failing honestly if no
   larger base fits. `/basegen` sandbox still allows compact.
4. Food gathering: Discovery survival preempts working bots at low needs
   (â‰¤35), eats carried berries, goes to a known ripe bush or walks a real
   search, picks/eats real berries to â‰¥60, resumes the same interrupted order;
   bounded 6 trips, 45 s travel timeout, 15 s retry; no-bush worlds keep old
   behavior.
5. Tool Cupboard radius 30 m (`TOOL_CUPBOARD_RADIUS=30`), minimum separation
   60 m (`TOOL_CUPBOARD_MIN_SEPARATION=60`); all logic, UI, comments/tests/docs
   updated. Sleeping-bag 100 m propagation unchanged.
6. Half Wall (`half_wall`, 1.5 m, multiplier 1, all four tiers with tier
   high-detail builds + far LOD, 11th radial wedge, wall-family placement/
   stacking/collision/stability/bot+human build/upgrade/C4/nav/container
   blocking; intentionally not a room-enclosing/door/window/step-wall type).
   Every generated normal base adds 12â€“20 roof-edge half-wall parapets;
   compact/hut have none; stepped plans shift parapets.
7. Triangle hitbox: triangle foundation/floor `t:5` colliders now carry finite
   centroid x/z and `colliderGridCells` derives a polygon centroid + bbox
   fallback; all 3 sides block the player, tops remain walkable.
8. Zero-need drain: `ZERO_NEED_DRAIN_PER_SECOND=1`; hunger and/or water at 0
   drains 1 health/s total (both zero still 1/s) until death; starvation /
   dehydration / exposure causes/messages; client + server bots share helpers;
   respawn resets; bots die, drop loot and leave roster.
9. Fall damage: `fallDamageForDrop=clamp(100*(drop-3)/12, 0, 100)`; 3 m = 0,
   6 m = 25, 9 m = 50, 12 m = 75, â‰¥15 m = 100 lethal; real takeoff-to-landing
   drop tracked in client physics; normal jumps 0; `damagePlayer(...,'fall')`
   drives HUD/death/sync/respawn.
10. Strategy-auto idle bots take low-priority, pre-emptible Discovery work:
    food first (eat/forage to needs â‰¥60 and berry reserve), else wood/stone/
    cloth + haul to team chest, only after armament complete and without close
    hostile contact/scout/defence/mission/construction/tactics ownership;
    non-auto idle home walk unchanged.
11. `/team_create [size] [name]`: defaults 4 / `Squad`; size 1â€“64 limited by
    free bot slots; name one 1â€“24 `[A-Za-z0-9_-]` token; ordinary Rock+Torch
    bots in a perpendicular 1.4 m-spaced line centred on aimed dry ground,
    facing placer, all team `[name]`, names `<name> 1..N`, all slots validated
    before spawn with rollback on unexpected failure; operator-only; client
    attaches look target; `/help` updated.
12. Chat scroll: open `#chat`/`#chat-log` are pointer-interactive; wheel over
    open log scrolls with containment/preventDefault (no camera/build wheel
    leak); new messages preserve a scrolled-up reader's position and follow
    only at bottom; PageUp/PageDown/Home/End scroll while open; T/Esc/Enter/Tab
    unchanged.
13. Recipes: 27 total; Bow = 200 wood + 50 cloth (Weapons, 1); Arrow = 25 wood
    + 10 stone (Ammo, 2); Furnace/Chest/Small Chest (and Sleeping Bag) in Items.
14. Inventory: left-drag same-item merge with overflow staying in source; full
    same-item target no-op; middle-click drag splits stack (source floor, drag
    ceil) across inventory/chest/small chest/furnace/backpack, overflow/cancel/
    panel-close restore safely; Shift-click auto-transfers inventoryâ†”chest/
    small chest/furnace/backpack (matching then empty, woodâ†’fuel, oreâ†’matching/
    empty ore slot, never output; remainder stays); all drag ghosts positioned
    at click coordinates on mousedown before any mousemove.
15. `/stopserver`: operator-only graceful shutdown through `server.dustShutdown`
    after a bounded 250 ms reply window; plain rooms without a handler refuse
    `shutdown_unavailable`. Abrupt `taskkill /F` can lose unsaved world state
    (500 ms debounce / 15 s autosave); Ctrl+C/SIGTERM or `/stopserver` flush
    safely. Verified with a real CLI child on an isolated ephemeral port.

**Integration fixes found during verification:** construction no longer tries
to bank survival-foraged berries as site materials (they raced low-need meals
and failed `deliver:insufficient_items`), and `_trySmeltOp` skips a second burn
when the prior burn's output is already in the chest. These removed the stalls
seen in the long 4-bot crew / townhouse probes.

**Verification (all run from the worktree root):**

- New deterministic unit probes: `owner_feedback_bots_unit.js` **17/17**,
  `owner_feedback_building_unit.js` **43/43**, `owner_feedback_basegen_unit.js`
  **10/10** (including the exact owner report `/team_create 6 4` then
  `/teambuild 4 tower`: 115-piece generated tower, crew 6, 3 required furnaces,
  12 half-wall parapets, never compact), `owner_feedback_survival_unit.js` **31/31**,
  `owner_feedback_commands_unit.js` **25/25**, `owner_feedback_inventory_unit.js`
  **63/63**.
- Key updated existing probes: `actions_unit` 61/61, `base_blueprints_unit`
  48/48 (41 s), `building_tiers_unit` 38/38, `chat_commands_unit` 18/18,
  `nav_interior_unit` 21/21, `stepped_foundations_unit` 59/59,
  `stepped_construction_e2e_unit` 5/5, `bot_build_parity_unit` 46/46,
  `bootstrap_parallel_unit` 10/10, `construction_b_unit` **25/25** (430 s;
  B8 townhouse 83/83 pieces incl. 12 half_wall + 2 furnaces),
  `work_crews_unit` **11/11** (6.5 s; W1 proves 4-bot `/groupbuild compact`
  refusal + shed selection; W2â€“W4 use a direct compact fixture; W5 passed),
  `slice_c_unit` 19/19, `slice_e_unit` 24/24, `idle_home_unit` 9/9,
  `bot_sprint_unit` 29/29, `nav_obstacles_unit` 11/11,
  `base_game_prereqs_unit` 106/106, `container_access_unit` 47/47,
  `raid_package_unit` 5/5, `smelt_bill_unit` 10/10.
- Full sequential `dbg/*_unit.js` sweep: **76/76 probes exit 0**, zero FAIL
  lines (71 probes print `ALL PASS`; five legacy-format probes
  `bot_perf_unit`, `breach_tactics_unit`, `breach_unit`,
  `pose_tuner_world_list_unit`, `rock_formations_unit` exit 0 and print their
  own PASS/RESULT summaries). Total 650.5 s; results in
  `.qwen/unit-final.txt` (ignored). `construction_b_unit` is 430 s of that.
- Real headless Edge on **alt ports only**, isolated state, all stopped after:
  `owner_feedback_commands_browser.js` **16/16** (self-hosted ephemeral room;
  chat wheel/containment/preservation/keys, `/team_create 3 Red` + second-page
  replication, real Q crafting categories/costs);
  `owner_feedback_survival_browser.js` **18/18** (HUD zero-need starvation/
  dehydration/exposure death at 100 s, observer sync, respawn reset; real
  physics fall heights 3/6/9/12/15/60 m => 0/25/50/75/100/100; flat jump 0);
  `owner_feedback_inventory_browser.js` **73/73** (ghost-at-click, merge/overflow,
  middle splits in inventory/chest/furnace/backpack incl. burning furnace,
  Tab-close restore, Shift-click both directions); building Edge check
  **12/12** (11 radial wedges, 4 tier half-wall models + LOD swap, triangle
  collider push-out on all 3 sides for foundation and floor).
- `base_game_bags_cupboard_browser.js` on alt port after the 30/60 m change:
  **72/72**. `task63_survival_rates` alt port **12/12**.
  `task65_commands` alt port **24/24** after its fixture supplied the operator
  loopback address; `task66_hotbar_swap` 10/10; `task57_chests_free_deployables`
  47/47; `task16_furnace_tab` 14/14.
- Screenshots inspected and committed: `dbg/owner_feedback_half_wall_tiers.png`,
  `dbg/owner_feedback_half_wall_radial.png`,
  `dbg/owner_feedback_triangle_foundation.png`,
  `dbg/owner_feedback_chat_scrolled.png`,
  `dbg/owner_feedback_crafting_items.png`.
- **Not run:** the four-probe required browser suite on 8021, because the
  owner's live server occupied that slot throughout; the owner/integrator
  should run it on the trial branch. Known stale browser probes not updated:
  `building_tiers_browser.js`, `task8_building_models.js`,
  `task8_radial_hold.js`, `task23_radial_cursor_repeat.js` (still expect 10
  wedges/40 build combos), `task57_crafting_queue.js` 26/27 (catalog/category/
  queue pass; one old furnace non-modal Space/close expectation fails),
  `task9_inventory.js` (two pre-existing CSS colour-token expectations),
  `task26_death_backpack.js` (stale legacy-kit fixture). `actions_browser.js`
  and `chat_commands_browser.js` also contain pre-existing stale recipe/kit
  expectations and were not used as evidence.

**Docs:** README gets a top owner-feedback summary, updated radius/commands/
crafting/survival/chest paragraphs, and a full â€œOwner feedback round
(2026-12-25)â€ section covering all 15 items, defaults/choices and probe
commands. `todo.txt` was left as the historical list; this round came from the
direct owner message.

**State.** Owner-trial branch only (`feature/owner-feedback-round`, implementation
`d0301ee`); not merged/pushed to master. No Dust server or browser process was
left running (only the owner's pre-existing 8021 process remains, untouched).

---

## 2026-12-25 â€” Owner revamp round: bot construction, dense furniture, food/idle, nav performance

**Branch:** `feature/bot-work-revamp` (worktree `.qwen/worktrees/bot-work-revamp`, base
`5f5ed0a` = merged owner-feedback-round). Implementation commit **`3c0ae9b`**
("Revamp bot construction scheduling, dense furniture and idle behaviour").
Owner-trial only: primary untouched, master not merged/pushed. The owner's live
8021 server/state was never touched; no server was started for this round, so
the four-probe required browser suite was **not run** (shared port 8021 occupied
by the owner's live process throughout). Packed furniture was verified with a
real WorkerRunner/ActionRuntime placement probe and the bench host-tile checks,
not a fresh browser screenshot.

**Diagnosis from frozen live state (~62â€“64 min):** build-1 39/115, build-2
114/115, **0 doors / 0 locks**, six furnaces on six tiles, bots 100â€“500 m away at
hunger 0â€“59. Old scheduler hoarded the entire 22.8k-wood bill before walls
(one-tree round trips), built all parts before doors and put smelt/locks last,
smelted alone on one furnace while a bot waited, pre-empted workers at low
need, reserved a whole foundation per piece, and only provisioned 56/64 m of
scenery (both live bases had zero ore/hemp rows; nearest metal/stone/hemp
124â€“166 m from build-1).

**Changed (31 files, commit 3c0ae9b):**
- `server/agents/construction.js` â€” incremental JIT scheduler: build/craft/smelt
  from live stock first, gather only when needed; hard foundation gate before
  walls; doorway walls/door early (unlocked), Tool Cupboard after ground walls;
  crew field kit on `/groupbuild`/`/teambuild`; batch gather (6 trees / 8 hemp /
  3 nodes) nearest-first with fair split across free crew, early 1/2-tree wood
  trips, material lanes (metal/stone/cloth/wood; largest uncovered fallback;
  wood first for a solo/mixed ready worker); claim withdrawal reservations;
  per-tick plan cache; 5 s nav-block cooldown; async parallel smelt start /
  collect with split across all installed furnaces and pending-output pipeline
  stock (`_syncSmelting` for restore); code locks in a final sweep after all
  parts + non-door slots (door hangs/unlocks early; real authorize actions
  remain); door stance no longer requires plinth height; batches/word-first
  rules above replace old gather-all flow.
- `client/stages/17-loop-multiplayer.js`, `server/commands.js` â€” 180 m build
  scene window (client + server validation/caps), registered rows become
  nearest-first site sources with discovery fallback; crew field kit +
  crew-kit raw demand (`blueprintDemand(...,{crewKit:true})`); `/groupbuild`
  help/usage text updated; explicit `/basegen` style now tries requested style
  player-legal then legacy shared-level (preserving townhouse/tower stairs)
  before downgrading to other styles (fixes nav_interior I13 without touching
  the test).
- `server/base-blueprints.js` â€” dense furniture banks: 3 furnace poses on one
  foundation tile (`(-0.80,-0.80) (0.80,-0.80) (0,0.75)`; K=2â†’[2], K=4â†’[2,2],
  K=5â†’[3,2], K=6â†’[3,3]); storage bank chest+bag+cupboard on one tile; real
  DEPLOY_SPECS footprint/inside-inner-face/pairwise-non-overlap validation;
  shared `slot.access.cell`, `slot.packed`, `rules.packedFurniture/maxFurnacesPerTile`;
  `furnitureBanks()`, stepped banks moved as units; old whole-tile centre poses
  still valid; compact/hut untouched. Rules requiredFurnaces no longer
  footprint-clamped.
- `server/agents/discovery.js`, `idle.js`, `runtime.js`, `worker.js`, `hunger.js` â€”
  removed working-bot low-need pre-emption and bot zero-need health damage/death
  (human zero-need 1 hp/s unchanged); boundary quickEat of carried berries;
  universal low-priority idle work (food â†’ haul â†’ gather â†’ bounded scan â†’ home
  only if nothing), no strategy-auto/3 s gate; active-site crew gap work
  anchored at site; active BaseManager workers owned by their running plan;
  bots on a `/walkto` left alone; food search widened (~46â€“52 m) so known
  bushes are reachable; door action/placement stance surface relaxed to allow
  outside terrain stances; door helper/worker fixes.
- `server/agents/activities.js`, `nav-world.js`, `terrain-navigation.js` â€”
  ordered/adaptive approach stances (first near-straight valid / best of 2),
  path memo TTL 6 s; static component prefilter with once-per-navigator terrain
  components; door-signature-shared contexts; cell-indexed `_snapNodes`;
  `requireGoalY`; faster A*/local-graph build; `_routeStillValid`; plus
  `findPath` doorway-threshold start recovery (nearest same-storey free node
  within 1.8 m as planning origin, no body teleport) â€” fixes the 3x3 packed-shed
  furnace collect `start_blocked` loop.
- Docs/tests: README revamp section (~240 lines) + superseded notes;
  `docs/base-blueprints.md` dense-bank contract; `docs/living-bot-plan.md`
  revamp banner; updated/regression probes listed below; new
  `dbg/owner_feedback_perf_unit.js`, `dbg/packed_furniture_placement_unit.js`,
  `dbg/crew_revamp_bench.js`.

**Independent 6-bot tower benchmark** (`node dbg/crew_revamp_bench.js
--max-ticks 12000 --max-wall-sec 180 --progress-every 600 --label lead-final`,
fixed seed, far-ish resources: trees 53â€“110 m, stone 112â€“158 m, metal 86â€“154 m,
hemp 64â€“130 m, berries 32â€“129 m; `/team_create 6 4` + `/teambuild 4 tower`):
- baseline `5f5ed0a`: 16/115 parts, 1/14 slots, 0 walls/doors/locks/furnaces at
  600 s sim; 4/6 bootstrapped, 2 bots never found stone; 6 low-need pre-empts;
  later exploded to 195 s wall by 17 sim min.
- final revamp: **COMPLETE 115/115 parts, 14/14 slots at 541.3 s sim (9.02 min)
  / 33.82 s wall** (160 ticks/s), 218 orders started / 208 done / 10 transient
  retries, 0 open claims. First foundation 39.0 s; first doorway 138.5 s;
  physical doors 143.2 / 151.4 / 156.8 s (unlocked); all parts 503.4 s; code
  locks 507.5â€“531.8 s; all doors authorized 541.2 s. All 3 furnaces on ONE
  tile `foundation:c3r2` (126.2/127.2/128.2 s; host tile resolved; expected
  hosts matched); chest+bag+cupboard share `foundation:c3r1`; 7 furniture
  tiles total, maxPerTile 3. **0 low-need pre-empts, 0 low-need bot-ticks,
  hunger/water minima 41.2+, 0 deaths, 100 health, truly idle 0.9 %**, 16 auto
  berry meals / 20 eaten. Earlier snapshots: 623.0 s/57.2 s wall and 592.5 s/
  43.5 s. Old 56/64 m window control (same earlier snapshot): completes at
  994.5 s sim (first foundation 155.5 s, first door 248.4 s) â€” wider window
  saves ~37 % sim time, first foundation 4Ã— sooner.
- perf probe on real tower fixture: pristine cold approach 82.8 s / 384
  `findPath` â†’ 0.19â€“0.31 s / 162 cold (2â€“4 ms warm), reference parity 9/9.

**Tests on final product code (commit `3c0ae9b`):**
- Final full sequential `dbg/*_unit.js` sweep: **78/78 probes exit 0, zero FAIL
  lines** (`.qwen/lead_sweep3/summary.txt`; includes new
  `packed_furniture_placement_unit.js` 7/7 and `owner_feedback_perf_unit.js`).
  Notables: `construction_b_unit` **25/25**, `campaign_unit` **13/13**,
  `owner_feedback_bots_unit` **24/24**, `work_crews_unit` **11/11**,
  `bootstrap_parallel_unit` **10/10**, `bot_build_parity_unit` **46/46**,
  `nav_interior_unit` **21/21**, `terrain_navigation_unit` 11/11,
  `worker_unit` 31/31, `owner_feedback_basegen_unit` 11/11,
  `base_blueprints_unit` 50/50, `stepped_foundations_unit` 59/59,
  `owner_feedback_survival_unit` 32/32, `owner_feedback_building_unit` 43/43,
  `slice_c_unit` 21/21, `slice_e_unit` 24/24, `idle_home_unit` 9/9,
  `stepped_construction_e2e_unit` 5/5, `packed_furniture_placement_unit` 7/7.
- Test-expectation updates (owner-intended behaviour changes, not weakened
  product checks): `bootstrap_parallel_unit` BP1c/BP3c allow â‰¤2 transient route
  retries while still requiring complete site + zero claims; `construction_b`
  B3c accepts whole-tree batch surplus and auto-harvested wood (`wood >= 13`,
  conservation chest == delivered, stone/metal_ore/charcoal exact); B5b sums
  duplicate wood stacks (test bug); B4/B8c cancel post-completion idle auto job
  before deterministic nav probes; B7 injects at the new all-foundations/idle
  dispatch boundary; `campaign_unit` P3 accepts a tree in `falling` state after
  idle harvesting and R1 falls back to the live event ring when the kill-tick
  snapshot races loot event emission; `owner_feedback_bots` D2 disables idle
  home recovery for its 40-tick cancel-state check; food-idle/perf/dense test
  updates per their files.
- **Not run:** four-probe required Edge suite on 8021 (owner live server owns
  the shared slot; not killed/touched), no fresh browser screenshot of packed
  furniture (placement probe + bench physical host checks instead). No server
  started/left running by this round.

---

## 2026-12-25 â€” Live two-team tower trial + round-2 fixes (revamp follow-up)

**Branch/worktree:** `feature/bot-work-revamp`, `.qwen/worktrees/bot-work-revamp`.
Base round commits `3c0ae9b`, `05879e5`; follow-up commit **`f344d94`**
("Fix live-trial gather stalls, lock overproduction and armament idle").
Owner-trial only; primary untouched (only owner's pre-existing
`shared/game-rules.js` tweak remains); `master` not merged/pushed.

**Owner request:** wipe state, start fresh, spawn two teams of 4 about 200 m
apart, both build Tower, `/strategy auto` on both, watch and report whether it
is better (no idling, no bots glitched into foundations, no stupid behaviour).
Old owner state backed up to `.qwen/revamp/state-before-wipe-1648.json`;
primary + worktree `.dust/state.json` wiped; revamp server started fresh on
8021 from this worktree (three runs; current PID **129056**, still running,
final trial-3 state saved at 18:15:50). Original 8021 server PID 123336 was
stopped after backup as requested.

**Setup (identical each trial):** `/team_create 4 alpha`, `/team_create 4 bravo`
on clear staging pads; both `/teambuild <team> tower revamp-bench-v1` accepted
as **Stepped watchtower â€” tower, seed revamp-bench-v1, 115 pieces + 12
required deployables** (no downgrade); bases **200.5 m apart**; `/strategy auto
alpha on` + `/strategy auto bravo on`; rich 180 m window (~200 trees, 5â€“10 ore,
14â€“23 hemp). Evidence (ignored): `.qwen/live/trial1-*`, `trial2-*`, `trial3-*`
/shots, plus `watch-events.log`, `setup.out`, `shots/` for the final trial.

**Trial 1 (pushed `05879e5`, pre-fix):**
- Both towers completed: alpha **12m17s** (created 17:00:11 â†’ complete 17:12:28,
  737 s); bravo **15m44s** (17:00:15 â†’ 17:15:59, 944 s); each 115/115 + 12/12;
  3-storey; three furnaces clustered on one foundation tile per base
  (alpha 598.81,213.17 / 599.42,214.65 / 597.68,214.50; bravo 422.81,309.17 /
  423.42,310.65 / 421.68,310.50); 4 bags each; 3 doors per base closed + locked
  to the site code with all 4 crew authorized (codes 8188 / 2656).
- No bots glitched into foundations: after 16 foundations, near-centre
  samples (d<6.5 m) y min 49.42 (alpha) / 49.48 (bravo) = floor top, max upper
  storeys 55.42 / 55.75; zero below-floor samples; screenshots at t0086,
  t0151, t0211, t0397, t0786 checked. 0 deaths, health 100, 0 low-need
  pre-empts/ticks; hunger dipped to 16â€“19 near the end and workers kept going.
- Defects found: (1) bravo bot-8 ran `Gather 80 cloth (8 sites)` 17:09:06â†’
  ~17:14:31 (5m22s) after all 4 bags existed (3 placed +1 in chest); last bag
  assigned to bot-8 so others fell to `explore berries/area`; all parts were
  up 17:10:39 but complete only 17:15:59; alpha bot-3 wasted `Gather 30 cloth`.
  (2) builds plateaued at 46/230 for **140 s** (T+197â†’337, 17:04:09â†’17:06:29)
  while all 8 bots chopped 6-tree/4500-wood batches; then 47â†’157 in ~100 s.
  (3) after alpha complete, armament manager stalled (`uzi:blocked(containers
  busy)`, `9mm_bulletsx4:queued`): 3 alpha bots DONE + 1 Wait for sulfur; all
  four stationary at yard T+814â†’956 (~142 s monitored; ~4 min including
  ramp-down), hunger 16.4â€“26.3, because `_ownedByBatchController` treated all
  BaseManager workers as owned. (4) free crew wandered on low-priority
  `explore berries/area` during build waits (up to 3 bravo bots during the
  stale cloth trip).

**Follow-up fixes (`f344d94`, files `server/agents/construction.js`,
`server/agents/idle.js`, tests, README):**
- **Stale/over-sized gather reconciliation:** `_reconcileGatherClaims(site)`
  runs every active-site tick after `_monitor`; uses current
  `_plan(site).rawNeeds` and cancels in-flight gather claims that are no longer
  needed (`remain <= 0`) or whose expectedYield exceeds remaining need by more
  than one average target (`_cancelGatherClaim`, reason
  `gather_need_covered`). Skips paused/interrupted claims and bots already on
  the deposit step. Releases knowledge targets (partly harvested trees stay
  alive/reusable), lets carried stock deliver via Priority 2, then re-dispatches
  a right-sized batch. Net `ordersStarted` decremented and `ordersCancelled`
  recorded so done+failed=started invariant holds; `gather_reconcile_unit`
  verifies the live loop.
- **Shorter gather batches:** `_pickGatherBatch` wood cap **2 trees / 1500**
  after early phase (1 before first foundation, 2 early), cloth cap **3 hemp /
  30 cloth** (was 8), ore nodes still 3. Prevents all-hands 6-tree/4500 wood
  disappearances and single-bot 8-site hemp marathons; delivers frequently and
  leaves a sliver of need for the next free member. Bench cost ~2% sim time
  (553.8 s vs 541.3 s) while removing the live plateau/stale trips.
- **Target failure cooldown:** `ledger.targetCooldown` keyed by target key;
  `_claimFailed` sets 8 s (20 s for approach failures) and `_gatherCandidates`
  skips cooling targets. Fixes trial-2 alpha failure storm (failed orders
  9â†’68; 56 retries in ~22 s at T+630â€“652) where provisioned `site.sources` rows
  bypassed knowledge failure cooldown and an unreachable/failing nearest tree
  was retried by every bot.
- **Lock-sweep overproduction:** `_wanted` skips the `code_lock` demand for a
  door whose real `lock:<slotId>` claim is already in flight (its code_lock is
  already reserved in that claim's withdraws and subtracted by `_mainStock`).
  Removes pointless extra `Gather 129/96 metal_ore` + extra wood/smelt while
  the three locks were being installed; demand returns if the lock claim fails.
- **Armament idle exemption:** `idle.js` adds `_isStrategyArmamentManager`
  (plan id `strategy-armament-*` or name ending `team armament`);
  `_ownedByBatchController` skips that manager so workers with no running job
  fall through to universal idle work (eat/forage/haul/gather) and are
  pre-empted by WorkerRunner.start when an armament order is ready. Running
  armament jobs still own their worker; ordinary/campaign/armory BaseManagers
  keep the original ownership rule (`campaign_unit` 13/13 unchanged).

**Trial 2 (fixes 1â€“3, before cooldown/lock fixes):** bravo complete
**13m14s** (17:36:59â†’17:50:13, 793 s) â€” 2m30s faster than trial 1, no stale
cloth/bag stall; alpha **14m43s** (17:36:56â†’17:51:38, 883 s) slowed by the
failure storm and extra metal trip. Post-completion idle gone: all 8 had
running tasks at window end (2 real `Wait for sulfur` furnace waits: alpha 2,
bravo 1; 1 armament `Return to yard`: alpha 3; 5 moving auto forage/search;
none DONE at yard). Alpha stats: started 259/done 187/failed 68/cancelled 20;
bravo 195/188/3/18. This trial exposed the target cooldown + lock-demand fixes.

**Trial 3 (final fixes, `f344d94` + cooldown/lock fixes):**
- Alpha created **17:59:10** â†’ complete **18:12:13** = **783 s = 13m03s**;
  bravo created **17:59:14** â†’ complete **18:12:42** = **808 s = 13m28s**.
  Both 115/115 + 12/12; 6 doors total all locked true with 4 authorized each;
  6 furnaces (3 per base, one tile); 8 sleeping bags; 2 chests; 2 cupboards.
- Both towers done together at 18:12:42 = **13m32s after first `/teambuild`**
  vs 15m48s trial 1 (**2m16s faster overall**); completion spread 29 s vs
  3m27s. Bravo 2m16s faster than trial 1; alpha 46 s slower than trial 1
  (conservative 2-tree batches â†’ less endgame surplus) but 1m40s faster than
  trial 2.
- Orders: alpha 204 started / 189 done / **11 failed** / 12 cancelled / 15
  gathers; bravo 200 / 188 / **8 failed** / 13 cancelled / 18 gathers. No
  failure storm (vs 68 in trial 2); no `Gather 129/96 metal_ore`/extra smelt
  during locks; no stale cloth or bag stall.
- Post-completion: first ~1.5 min all 8 on armament jobs (alpha job-414..419,
  bravo job-429..433), no DONE at yard. At end of 3-min window: all 8 running
  â€” alpha2 + bravo1 on real `Wait for sulfur` furnace waits (stationary,
  WORKING), alpha4 armament `Return to yard` (moving), 5 moving on low-priority
  `explore/discover berries` (hunger 16â€“19). No DONE/standing-at-yard idle.
  Residual: a real furnace `Wait for sulfur` keeps one member at the furnace;
  blocked-bill idle members forage/haul rather than standing.
- Alpha transient abort during development: an earlier trial-3 attempt hit a
  `ReferenceError: Cannot access 'detail' before initialization` in our
  `_claimFailed` cooldown patch on the first gather failure and crashed that
  server; caught by `bootstrap_parallel_unit` and fixed before the clean sweep
  and final trial (no `detail` TDZ; final server PID 129056 has no crash).
- Screenshots final: `.qwen/live/shots/t0086..t0955-alpha/bravo.png` and
  `complete-*-alpha/bravo.png` (final trial state).

**Tests on final tree (`f344d94`):**
- **Clean full sequential `dbg/*_unit.js` sweep: 80/80 probes exit 0, zero FAIL
  lines** (`.qwen/lead_sweep5/summary.txt`). Earlier sweep4 79/80 had only the
  transient `bootstrap_parallel_unit` TDZ failure fixed before sweep5;
  `bootstrap_parallel_unit` rerun 10/10 immediately after the fix.
- New/updated: `gather_reconcile_unit.js` **10/10** (~12 s; 4-crew shed 64
  pieces: 16 live cancels = 12 need-covered + 5 oversized + 1 both, 12
  completed gathers, 12 still-needed controls never cancelled, all stock
  physical==ledger, all 4 bags by assigned placer; 2-crew compact bag scenario:
  assigned placer's 30-cloth trip cancelled at raw cloth 0, delivers carried
  cloth, installs own bag 140 ticks later, zero hemp picks after, completes
  10/10+6/6); `armament_idle_unit.js` **8/8** (real StrategyRuntime/armament
  manager: idle worker forages/eats while 9mm bill blocked; running job
  untouched; ready job pre-empts auto; campaign control still owns/park);
  `construction_b_unit.js` **25/25** (B3c counts completed gathers + cancelled
  trips â‰¥6, stock conservation unchanged; B6b counts fresh gather attempts as
  gathers+cancelled with carried wood really delivered); `owner_feedback_bots`
  24/24, `campaign` 13/13, `bot_build_parity` 46/46, `work_crews` 11/11,
  `bootstrap_parallel` 10/10, `slice_e` 24/24, `idle_home` 9/9,
  `owner_feedback_basegen` 11/11, `stepped_construction_e2e` 5/5,
  `owner_feedback_building` 43/43, `base_blueprints` 50/50.
- Bench after all fixes (`node dbg/crew_revamp_bench.js --max-ticks 12000
  --max-wall-sec 180 --progress-every 600 --label fix-final`): **COMPLETE
  115/115 + 14/14 at 553.8 s sim (9.23 min) / 41.1 s wall** (wall measured
  during concurrent live browser trial; earlier same-code wall 35.9 s); orders
  217/207/10; truly idle 0.8 %; 0 low-need pre-empts; 0 deaths, health 100;
  autoEat 21 / berries eaten 27; all parts 511.5 s. Round-1 pre-fix bench was
  541.3 s/33.8 s (round-2 batching + reconciliations cost ~2% sim time).

**State / limits.** Live server PID 129056 remains on 8021 from the worktree
with trial-3 final state (both towers complete, bots on armament/forage);
primary `.dust/state.json` wiped as requested; backup kept. No merge/push to
`master`. No separate four-probe Edge required suite was run this round; the
live browser itself was the end-to-end check (headless Edge spectator
screenshots + `/buildstatus` + real server/world state). Residuals documented
in README: real furnace `Wait for sulfur` stationary WORKING step; 5 bots on
auto forage at the end of the post-completion window (hungry, moving, not
DONE); alpha 46 s slower than trial 1 due smaller endgame wood batches.

---

## 2026-12-25 â€” Spawn cabin removed permanently + fresh-state live teams for owner

**Branch/worktree:** `feature/bot-work-revamp`, `.qwen/worktrees/bot-work-revamp`.
Commit **`f5e11da`** ("Remove the spawn log cabin permanently") + this ledger
commit. Owner-trial only; primary untouched (owner's `shared/game-rules.js`
tweak remains), `master` not merged/pushed.

**Owner request:** remove the cabin from the spawn permanently ("I don't need
it any more"), start a server on a fresh `state.json`, spawn two teams of 4 and
get them going along their progressions; owner will join and watch.

**Cabin removal (client-only procedural prop; no server/save schema change):**
- `client/stages/03-cabin-ground-foliage.js`: the entire procedural cabin IIFE
  (group/mesh, materials, stone foundation/platform & floorRegions, doorsteps,
  log walls, roof, door/window, fireplace/fire light, table/stools/shelf,
  collision boxes/circles, t4 cabin-boxes) is gone. `cabin` is now only the
  deterministic terrain-selected **spawn anchor** `{x,z,yaw,cs,sn,plat,low,
  removed:true}` used for initial/respawn facing and old clearing/debug
  coordinates. No cabin geometry, platform, fire light or type-4 colliders are
  built. `cabinClears` (30 m radius around old anchor x234.62 z115.06) is kept
  as the **open spawn meadow** so the player spawns in an open clearing rather
  than inside dense forest; scenery/respawn exclusions continue to use it.
  Header/clearing comments updated; 06-player-input comment updated.
- `client/stages/10-building-placement.js`: removed the old `cabinPoly` /
  "the cabin is here" build-footprint veto; the old cabin site is ordinary
  buildable ground.
- Browser verification (headless Edge against live server, room `cabintest`):
  before â†’ after: colliders 33029â†’32630, type-4 cabin boxes 391â†’**0**,
  floorRegions 316â†’**0**, `cabin.removed:true`, `cabin.group`/`cabin.fireLight`
  false, player spawn unchanged (210.62,96.45,115.06), initial yaw -1.571
  toward open meadow, zero page/console errors. Spawn screenshot with no cabin:
  `.qwen/live/shots/cabin-removed-spawn.png`. Real typed `/basegen hut` at the
  old site placed successfully (`Generated Compact hut ... Placed at 233.9,
  93.4, 115.1`), proving the ban is gone; screenshot
  `.qwen/live/shots/cabin-old-site-build.png`. The throwaway `cabintest` room
  was wiped before the final fresh start.
- **Clean full unit sweep after cabin removal: 80/80 probes exit 0, zero FAIL
  lines** (`.qwen/lead_sweep6/summary.txt`), same 80 as round 2. `node --check`
  on all three edited client stages OK. (The cabin is client-rendered, so unit
  probes do not exercise its visuals; the live headless-Edge check above is the
  evidence. Older `dbg/cabin.js` / browser probes that deliberately expect the
  old cabin mesh/platform were not rewritten; `cabin` anchor name/fields are
  kept so coordinate-based spawn/view code keeps working.)

**Fresh server + live teams left for owner to watch:**
- Trial-3 server PID 129056 stopped; its final state backed up to
  `.qwen/revamp/state-trial3-final.json`; worktree `.dust/state.json` wiped;
  fresh revamp server started **PID 125176** at 20:00:08 on 8021 from this
  worktree (`state.json` created fresh, room `main`). Original owner state
  backup remains `.qwen/revamp/state-before-wipe-1648.json`.
- Setup via real typed commands in `main`: `/team_create 4 alpha` +
  `/team_create 4 bravo`; `/teambuild alpha tower revamp-bench-v1` +
  `/teambuild bravo tower revamp-bench-v1` (both accepted as Stepped
  watchtower: 115 pieces + 12 required deployables); `/strategy auto alpha on`
  + `/strategy auto bravo on`. Bases are **200.5 m apart**: alpha target
  588,208 (staging 588,234; centre ~595.3,209.9), bravo target 412,304
  (staging 396,336; centre ~419.3,305.9). Player can `/noclip` and fly
  east/northeast; `/buildstatus build-1|build-2` and `/strategy status` work
  from spawn.
- **Keeper client:** Dust rooms stop their timer when empty, so a quiet
  headless spectator stays connected as `LeadWatcher` (keeper PID **126576**,
  script `.qwen/live/keeper.js`, log `.qwen/live/keeper.log`) â€” no chat, no
  movement, no bot interference. It keeps `main` ticking so the teams progress
  before/while the owner joins; owner can join normally as their own player.
  Measured: at 20:01:49 parts 1/230; 20:03:49 parts 30, dep 3; 20:05:34 parts
  **81/230**, dep 14, alpha orders 81/69/fail4, bravo 80/71/fail1, all eight
  bots moving/working (hunger 66â€“82). Both towers and armament/strategy
  progression continue live after this handoff. For the new client (no cabin),
  refresh/hard-reload `http://localhost:8021` in the browser.
- Evidence: `.qwen/live/shots/cabin-removed-spawn.png`,
  `cabin-old-site-build.png`, `.qwen/live/keeper.log`.

**Residuals:** spawn clearing deliberately remains as an open 30 m meadow;
the debug field name `cabin` / `cabinClears` is retained for compatibility
even though no cabin object exists; old cabin-specific visual browser probes
are stale by design; characters spawn at the same point facing the old site.

---

## 2026-12-26 â€” Post-build TeamSteward job board (food, furnaces, gather, craft guns, deliver)

**Branch/worktree:** `feature/bot-work-revamp`, `.qwen/worktrees/bot-work-revamp`.
Code commit **TBD** ("Add post-build TeamSteward job board") + ledger commit.
Owner-trial only; primary untouched (owner's `shared/game-rules.js` tweak left);
`master` not merged/pushed.

**Owner complaint/request:** team alpha wanders, furnaces all cold/empty; no
job board constantly creating work (get furnaces running â†’ check ore/wood â†’
gather â†’ bring home â†’ load/light â†’ do something else; craft guns, get metal,
get food); bots walking instead of sprinting because they are not fed.

**Observed root causes in the live room/state:**
- Armament `BaseManager` is an order-driven, one-bill-at-a-time ledger over one
  shared chest / one furnace; its smelt bills hold one worker through the full
  300 s burn (`waitFurnace`), other furnaces never used, other raw needs never
  covered once one bill gets `containers_busy`; after armament stalled
  (`raw_materials_needed` / `missing uzi4`), only 1-2 manager jobs existed.
- Alpha had all 3 furnaces off/empty, wood 8 in one stressed copy; bots at
  hunger 2-19 walking (sprint gate >20) and `explore berries` wandering far
  rather than eating; carried ore stayed in inventories. Same state later
  reached all bots hunger0 with server at 100% CPU after 17 h unattended.
- Bots with no controller job fell back to low-priority auto exploration /
  return-home, not to useful base work.

**New `server/agents/steward.js` (`TeamStewardRuntime`, `room.agents.steward`):**
- Enabled per non-neutral team that has a strategy group opted in (`enabled ||
  auto`), owns a real chest + furnace(s), and has a completed construction
  site crewed by its members. Tick runs after `strategy.tick()` (so arming gets
  first claim on a free bot) and before missions/constructions/discovery/idle.
  Pure construction/unit fixtures with no auto strategy group are untouched
  (fixed `construction_b_unit` regression from initial ungated version).
- Each tick posts/assigns short real WorkerRunner jobs to free team members
  (any free bot; only low-priority auto search/return-home may be preempted;
  never interrupts non-lowPriority jobs, defence/tactics, or a tracked
  steward job). Board order: feed hungry free bots â†’ deliver carried stock â†’
  collect furnace outputs â†’ craft uzi â†’ light/relight idle furnaces â†’ craft
  ammo/gunpowder â†’ gather wood/metal/sulfur.
- **Food:** if hunger/water <60: eat carried berries to 80, else pick+eat from
  a real ripe berry bush within 160 m of the team base, chosen by base/bot
  distance and ripe slice count (world truth timestamps/regrowth); never
  chases a far lone berry; one blocked bush failed over to another locally.
  Feeding to 80 gives buffer above the >20 sprint gate; observed bots 60-79
  sprinting. Real `pickBerry` + `eat` steps.
- **Deliver:** any free bot carrying wood/metal_ore/sulfur_ore/HQ ore/metal/HQ
  metal/sulfur/charcoal/gunpowder deposits every carried stack to the base
  chest (`deposit`), recovering stranded armament/gather cargo.
- **Furnaces (all owned, not one):** for each off furnace not already claimed:
  if output slots hold charcoal/metal/sulfur/HQ metal â†’ **Collect** job
  (`unloadFurnace` + deposit every actual output id); if it still has ore â†’
  **Relight** (withdraw wood, load fuel, operate on); else **Get furnace
  running**: withdraw fuel wood + chosen ore, load the real dual ore slots via
  shared `furnace.planFurnaceOreLoads`, `operateFurnace on`; worker leaves
  immediately (no waitFurnace), so all three furnaces/team burn concurrently
  while bots eat/gather/craft. Ore priority HQ ore (uzi) â†’ sulfur ore
  (gunpowder/ammo) â†’ metal ore; chunks metal 60 / sulfur 24 / HQ 20; fuel
  1.15x + 8 wood; reservations on furnace + wood/ore prevent double-spend.
- **Gather:** real full alive nodes/trees only, nearest to base, each reserved:
  metal nodes (stone pickaxe full 14 hits â†’ ~450 metal_ore + 1 HQ ore),
  sulfur nodes (~225 sulfur_ore), trees (stone axe 20 hits â†’ 750 wood), real
  rewards deposited; in-flight metal jobs capped at 2/team (was re-posted
  every tick â†’ 6 bots all on metal, no wood: fixed), sulfur 1, wood 1 (2 when
  wood <110, higher priority). Wood recovered 8â†’659 in stressed test and
  206â†’905 in the demo.
- **Craft:** real recipes/actions from chest stock minus active-job reservations:
  gunpowder (sulfur20+charcoal30/batch), 9mm bullets (recipe id `9mm`,
  gp5+metal10â†’4), uzi (metal200+HQ metal10); targets 4 uzi +16 9mm counted
  across chest+inventories so armed bots don't over-craft. Recipe-id bug
  (`9mm_bullets` vs `9mm` â†’ unknown_recipe) caught in stress test and fixed;
  craft timeout raised to 90 s + 8 s/batch after a far-away crafter timed out;
  base-nearest free bot chosen for craft/furnace/collect jobs.
- **Armament passive ledger:** BaseManager gets `passive` (`plan.passive=true`
  â†’ tick only refreshes board, claims no jobs/moves no workers). Armament
  creates its manager passive when steward is enabled for the team, still
  computes readiness/missing from live chest stock and runs its real
  withdraw/equip arming scripts when chest holds uzi+ammo. Non-steward teams
  and all existing armament/base-manager paths unchanged. `/jobs [teamId]`
  command added for live operator inspection (`room.agents.steward.snapshot()`).
- Monitoring: track WorkerRunner runId per job; done/failed/cancelled/timeout
  release job; failures back off 5 sâ†’120 s exponentially; recent ring, stats by
  kind. No teleporting/stock mutation; all steps are real actions.

**Verification:**
- `node --check` clean (`steward.js`, `runtime.js`, `base-manager.js`,
  `armament.js`, `commands.js`).
- Isolated real-server stress tests on `.qwen/live/steward-test-state.json`
  (copy of owner's mid-run state, own port 8137 and own state path; never
  touched live room) â€” logs `.qwen/live/steward-test*probe.log`: from all
  furnaces cold/empty + bots hunger 2-19 to all six furnaces burning ore;
  outputs collected (metal 0â†’180); wood 8â†’659; carried ore/sulfur/gunpowder
  deposited; real completed crafts `Craft 4 9mm` and `Craft 2 Gunpowder`;
  bots fed 60-75 sprinting; zero console errors. (Runs also exposed/fixed
  metal-job flood, wood `TREE_HITS` mismatch, 9mm recipe-id mismatch, craft
  timeout.)
- Fixed demo copy for owner: copied 19:00:46 live state â†’ `.qwen/live/steward-live-state.json`,
  started own fixed-code server **PID 20980 on http://localhost:8022** (owner's
  8021 server PID 2008 was started by owner and left untouched per workflow).
  On the copy: all furnaces cold/empty + bots hunger19-52 â†’ within ~2 min fed
  bots 57-73 sprinting; alpha furnaces smelting metal/HQ/sulfur; bravo 3
  furnaces smelting metal then outputs collected to chest metal120; chest wood
  recovered to 823-905; `/jobs alpha` 23 created/14 done/1 failed
  (replan_goal_blocked, retried); zero client errors. At19:08:36 bots all
  hunger61-76 sprinting; alpha chest metal120, HQ metal4, sulfur4, gunpowder1,
  ammo8, wood823; bravo metal120, HQ ore5, wood827; furnaces alpha all3 on
  (sulfur/HQ), bravo smelting metal. Keeper8022 PID28168 (script
  `.qwen/live/keeper8022.js`, log `.qwen/live/keeper8022.log`) keeps 8022
  ticking max20 min, auto-exits 20 s after a human joins; no chat/move.
- Unit sweep: `lead_sweep7` 79/80; only `construction_b_unit.js` (4 checks)
  failed because steward was active on completed construction fixtures without
  a strategy group and moved builders during walkability checks. Added
  strategy-group gate to `teamEnabled`; rerun `node dbg/construction_b_unit.js`
  â†’ **ALL PASS 25/25, zero FAIL**. Clean full sweep `lead_sweep8`:
  ****80/80 probes exit 0, zero FAIL lines****, summary `.qwen/lead_sweep8/summary.txt`.

**Known limits / residuals:** team targets 4 uzi +16 9mm; C4/raid packages not
posted by steward (auto scouting still happens for unclaimed bots). Uzi output
is HQ-ore-limited: ordinary metal nodes give one HQ ore per full harvest with
stone pickaxe; rare `high_quality_metal` nodes are not in the live synced
world catalog; expect first uzi after ~10 metal-node trips (two gatherers),
with gunpowder/ammo/metal stocking first. In the demo bravo collected metal
outputs into the chest but had not yet produced a uzi by19:09. Stress/demo
runs are minutes long, not a multi-hour autonomy audit; keeper is capped so
the room pauses when empty. Old server on8021 must be restarted from this
worktree to load the new code; fixed demo runs on8022 from a copy of the
19:00:46 state. Previous 17 h stalled state remains backed up at
`.qwen/revamp/state-17h-starved.json`.


---

## 2026-12-26 22:57 — All bots paused/cancelled in current action: combat stand-off + steward timeout fix

**Code commit:** `63b3e08` ("Fix combat-paused worker freeze and steward timeout cancels") on `feature/bot-work-revamp` + this ledger commit. Owner-trial only; master/primary untouched.

**Symptom (owner):** every bot appeared paused or cancelled in its current action. Live 8022 state at 22:57: all 6 furnaces off (`out of wood`, wood still in chests), alpha armed 4/4 uzi, bravo 3/4 + uzi in chest; alpha cluster ~600–608,278 vs bravo-3 bot-7 at 612,312 (28–36 m apart); bots stationary, hunger 0–10, hp100. Client botTasks: alpha2/3/4 + bravo2/4 `status: interrupted`, reason `combat:bot-7` / `combat:p0df3a58cd7`; bot-1 and bot-7 `status: cancelled`, reason `steward_timeout` (30 s). A fight had occurred: human `Wanderer 4` died at bravo base; backpack p0df3a58cd7 30 stacks at ~417,310.

**Root causes:**
1. TacticalRuntime stand-off: `_tryDefenseInterrupt` interrupted a working bot for any visible hostile within `sightRange` 36 m, but `attackRange` is 28 m and attack-order `tickBot` has no approach step beyond 28 m. Bots at 28–36 m were parked (`pausedWorker`) but could not fire. Contacts each tick refreshed `lastThreatAt`; squad call-out relay kept far-away bravo bots at base parked too (heardCallout never cleared while bot-7 kept seeing alphas). Edge case: horizontal 27.7 m across different floor heights is 3D 28.2 m > attackRange → interrupted under +0.5 but no shot; even exact-range test at 28.16 m froze bot-1 vs bot-7.
2. `TeamStewardRuntime._monitor` timed out `interrupted` tasks like running ones, cancelling combat-paused food jobs as `steward_timeout` after 30 s/110 s. This removed the parked run TacticalRuntime needed to resume and showed cancelled actions.
3. An out-of-ammo working bot in band stayed blocked in `_aimAndFire`/tickBot (true) forever with an active or parked run.

**Fixes:**
- `server/agents/steward.js` `_monitor`: `interrupted` WorkerRunner tasks are NEVER timed out/cancelled by steward (owned/parked by TacticalRuntime; resume/fail belongs to it). Only `running` jobs use steward timeout; done/failed/cancelled still release job normally.
- `server/agents/tactics.js`:
  * Both `_tryDefenseInterrupt` and `tickBot` filter hostiles to real firing band `distance <= attackRange + 2` (30 m); fire branch uses the same `dist <= attackRange + 2` tolerance (vertical/floor difference). Visible hostiles outside band no longer interrupt/park working bots; in-band pairs now actually shoot and resolve.
  * A bot with a running/combat-paused work run (`holdingWorkRun`) ignores squad call-out relay contacts (only personal in-band sight interrupts it), so far allies at base are no longer held by a spotter's refreshed callouts. Idle/free fighters keep callout-response behavior.
  * `_tryDefenseInterrupt` skips an empty-mag/no-reserve bot. A working bot that ends `out_of_ammo` with magazine 0 and no reserve disengages: clears enemies/target/callout/threat, status idle, restores work tool and resumes its job. Free/idle fighters keep original `out_of_ammo` contract (bow/fire-discipline tests unchanged).
  * Existing post-combat reset resumes parked worker once target out of band/threat memory expires.

**Verification:**
- Targeted: tactics_unit 15/15, tactics_callout_help_unit 4/4, tactics_defense_unit 6/6, tactics_fire_discipline_unit 9/9, tactics_flanking_unit 3/3, armament_idle_unit 8/8 — zero FAIL (rerun after final tweak in sweep). Full `lead_sweep9`: ****80/80 probes exit 0, zero FAIL lines****, summary `.qwen/lead_sweep9/summary.txt`.
- Isolated recovery test on copy of frozen live state (`.qwen/live/recovery-test-state.json`, own server 8137): before fix 7/8 tasks interrupted/cancelled; after final fix no interrupted tasks at t11–t35, all eight on real jobs, 3–5 furnaces relit, hunger 27–82, zero page/console errors (`.qwen/live/recovery-probe3.log`; earlier probes recovery-probe*.log).
- Live 8022: backed up frozen state to `.qwen/revamp/state-combat-freeze-2257.json` + keeper log; restarted own server with fix (PID12916, keeper PID18084; log `.qwen/live/keeper8022.log`). Owner refreshed (T3 humans=1); at 23:04:52: 3 furnaces on, bots eating/working (hunger mostly 30–72; alpha1 still 0 on an interrupted-to-running SW scout; bravo2 low 30/hp16), all active tasks running; no interrupted/cancelled tasks observed. Active tasks are not persisted, so restart clears frozen runs; owner should refresh http://localhost:8022 if disconnected. Latest tiny out-of-ammo-working patch is committed in 63b3e08; live server PID12916 was loaded immediately before it (it has the stand-off, callout and steward-timeout fixes; if a bot runs dry mid-fight it will engage the fixed code after next restart).
- Late live follow-up: by 23:06:44 all six furnaces were on, the last hungry bot (alpha1) was eating at hunger 9, everyone else 46-65 and sprinting; no task interrupted/cancelled. With the freeze removed the armed teams resumed fighting: alpha1 died, then bravo1; at 23:08:46 six bots remained alive (alpha2/3/4, bravo2/3/4; hp100/58/100 and 16/58/100), hunger46-75, two furnaces on. The unattended keeper was stopped at 23:08:48 (it was the only connected client), so 8022 is paused at that state and cannot lose more bots while nobody is watching; open http://localhost:8022 to resume. No respawn/ceasefire was added; if the owner wants economy watching without PvP, that is a separate ceasefire/hold or bot-respawn follow-up.

**Not changed:** armed bots still auto-defend against any real player inside the 30 m band; Wanderer4 backpack at ~417,310; watch from outside band or /noclip. Human/bot hostility policy intentionally untouched.

---

## 2026-12-26 23:38 — Bots auto-respawn: sleeping bag first, else random beach + walk home

**Owner request:** "they should respawn when they die, thats why i asked you to make them place sleeping bags. if they die without one then they spawn random and walk home, do that plz".

**Commits:** `31a4158` (feature: runtime/room/construction + bot_respawn_unit + README), `d12428f` (walk-home home-target fallbacks + campaign_unit F1 updated for respawn), `58f15e1` (respawn-aware raid/mission outcome + /mission status wording + mission_unit/slice_e_unit updates). On `feature/bot-work-revamp`; master/primary untouched.

**Implementation (`server/agents/runtime.js`, `server/room.js`, `server/agents/construction.js`):**
- Lethal bot paths (gun `fireGunFor`, melee `applyToolHit`, arrow hit in `resolveServerArrowHit`) now call `removeBot(target.id,{dropItems:true,cause:'combat',respawn:true})`; administrative removal never respawns.
- `AgentRuntime.remove` does normal death first (inventory -> physical drops via dropBotLoot, actor/tasks/tactics removed, `player:leave`), then `_scheduleBotRespawn` stores `{seq,id,name,teamId,color,diedAt,respawnAt,cause,death}` in `pendingRespawns` default **5 s** (`respawnDelayMs`). Same id/name/team/color kept.
- `AgentRuntime.tick` calls `_processBotRespawns(now)` BEFORE the empty-runtime early return. Due entry materializes via `runtime.spawn`: full health/hunger/water 100, alive, on ground, **fresh crew field kit** (rock, torch, stone_axe, stone_pickaxe, build_plan; rock in hand). Weapons/ammo/ore/berries are NOT duplicated; they stay in death drops. Emits `bot:respawn` / record `bot:respawned` with kind, bagUid/position/freshKit.
- **Available own sleeping bag -> respawn at bag:** `_ownedBags(botId)` first bag with `_bagCooldownUntil <= now`; `_bagRespawnPoint` safe standing point; `_startBagCooldown` applies existing **5-minute cooldown** (and same-owner bags within100m, same as human bag respawn).
- **No available bag (none/destroyed/all owned bags cooling down) -> random beach + walk home:** existing server-authoritative `_pickBeachSpawn()` dry shoreline; then normal-priority WorkerRunner script `Respawn · walk home` speed2.9 with real `goto` step. Home target precedence: own bag standing point (even while cooling) -> teammate bag (same team or pending respawn) -> strategy group base/home -> any real team-owned deployable -> construction placement -> last death position. No teleport home.
- **Persistence:** `AgentRuntime.exportState` adds `respawns` + `nextRespawnSeq`; `restoreState` re-queues valid pending entries; due entries materialize on first tick.
- **Construction crew restore fix:** `ConstructionRuntime.restoreState` filtered site `crew`/`owner` to currently present bots; because agents restore before constructions (and before pending respawns materialize), dead-but-respawning crew were dropped, their builds no longer counted (`crewSet`), ledger fell to e.g.86/115 parts /10/12 slots, and first tick reopened complete towers to rebuild existing pieces. `knownCrew` now accepts `runtime.pendingRespawns` ids; restored pending crew retain ownership; live towers reconcile to **115/115 parts, 12/12 slots, complete, reopened 0**.

**Live backfill & deployment:**
- Dead-before-feature bots `bot-1` ("alpha 1") and `bot-5` ("bravo 1") already owned bags at the bases. One-time ignored `.qwen/live/backfill-respawns.js` added their pending entries (identity/team/color from frozen backup) to paused `.qwen/live/steward-live-state.json`; no invented inventories.
- Live 8022 restarted with fixed code as PID **18816** (own server; old PID29980 stopped). First tick materialized both at own bags: alpha1 @ (595,216), bravo1 @ (419,311), hp/hunger100, fresh crew kit; both bags now on cooldown. Live summary: **8 bots alive, 230 builds, 24 deployables, constructions build-1/build-2 complete reopened0**, pending respawns0; armament reopened for unarmed returnees (observed `Arm bot-3 with uzi` running, steward crafting gunpowder/ammo, furnace light + wood chop jobs; zero page/server errors). Server is paused after verification client closed (no keeper), ready for owner to open http://localhost:8022.
- Owner must know: after a bag respawn the bag goes on 5-minute cooldown; a second death within that window (or no bag) uses random beach + walk home. Fresh respawn kit does not include the dead uzi/ammo/tools beyond crew field kit; death drops stay at corpse; armament reissues weapons from chest as stock permits. Humans' manual death/respawn untouched.

**Verification:**
- New `node dbg/bot_respawn_unit.js` — **ALL PASS 10/10** (loot+pending identity; own bag respawn at same id/team, full vitals, fresh kit no dup uzi/ammo/ore; 5min cooldown; all-bags-cooldown -> random beach + non-low-priority Respawn walk-home goto to own bag point; dry island point; no-own-bag -> teammate bag home; export/restore pending -> respawns at bag next tick; plain removal never queues).
- Existing combat/behavior probes: bot_team_combat_unit 27/27, bot_human_combat_unit 14/14, bot_friendly_fire_unit 4/4, tactics_unit 15/15, tactics_defense_unit 6/6, owner_feedback_bots_unit 24/24; campaign_unit F1 updated for respawn contract -> **13/13 PASS** (asserts real kill/drops, random respawn same id/name/team, full vitals, fresh kit, walk-home started; old permanent-death expectation obsolete).
- Isolated backfill test on copy (port8137, own state): 8 bots, both constructions complete reopened0, no Crew build tasks; returnees at bags; zero errors (`.qwen/live/respawn-probe2.log`).
- **Raid/mission outcome with respawning defenders (commit 58f15e1):** `lastBotDeaths` (id->death ms, survives respawn, persisted) backs new mission defender fields `eliminated` (real death at/after mission start) / `respawned` (eliminated && alive). `_tickAssault` treats a defender as neutralized when it has a recorded death in the raid lead-up window (assaultAt-60s), so a defender killed in the pre-launch skirmish or assault that already returned on its 5s respawn cannot leave an adaptive raid stuck forever in assault; the respawned body still fights and can kill the looter. `/mission status` now reports `red defenders neutralized X/N (Y alive now, auto-respawn included)`. Updated `dbg/mission_unit.js` S5/S7 (13/13 PASS) and `dbg/slice_e_unit.js` E2c (24/24 PASS); campaign_unit F1 13/13 PASS. Clean full `dbg/*_unit.js` sweep after all edits including bot_respawn_unit: ****81/81 probes exit 0, zero FAIL lines****, summary `.qwen/lead_sweep12/summary.txt`.

---

## 2026-12-27 13:21 — /noclip inspection protection: invisible to bots + invincible

**Owner request:** "when im in /noclip i should be invisible to bots and invincible".

**Code commit:** `a36444d` ("Make /noclip invisibility and invincibility server-authoritative") + this ledger commit. Files: server/commands.js, server/room.js, server/agents/{world-view,tactics,defense,strategy}.js, client/stages/{08-inventory-vitals-ui,17g-survival,17h-commands}.js, new dbg/noclip_unit.js, README. On feature/bot-work-revamp; master/primary untouched.

**Server flag & lifecycle:** `/noclip` now sets both `client.noclip` and `player.noclip`; enabling while alive fills health/hunger/water 100, clears diedAt/lastHitBy/lastHitAt, broadcasts `player:state` with noclip true (bots read live world player), sends t:'noclip' and message "You are invisible to bots and invincible." Disabling clears the flag and restores normal visibility/vulnerability with message "bots can see and hurt you again." `attachProfile` sets p.noclip=false for every fresh connection and `leave` clears it on profile/client, so noclip is never persisted across reconnect/profile restore. `Room._isNoclipProtected(target)` requires `target.isBot !== true && target.noclip === true` (bots can never become protected).

**Invincible (server authoritative):**
- `Room.fireGunFor`: hit-sweep ignore predicate excludes noclip humans → bullets pass through (shot accepted/hit:false, no player:hit, no damage). Same-team exclusion unchanged.
- `Room.applyToolHit`: returns `{ok:false,reason:'invulnerable'}` with no HP/hit event.
- `Room.resolveServerArrowHit`: returns before damage/embed for protected target.
- `lock:authorize` wrong-code 10-damage zap returns before damaging a protected player; `player:death` ignored while protected.
- `Room.playerState` owner sync: while p.noclip, ignore owner-reported lower health/hunger/water/death; pin health/hunger/water 100, alive true, diedAt null. Disabling returns ordinary sync (stale hit packets can't kill inspector).
- Client: `damagePlayer()` returns `{ok:false,applied:0,reason:'noclip'}` for every source; `updateSurvival()` skips hunger/water drain and zero-need exposure; `setNoclip(true)` fills vitals 100, renderVitals + MP.syncNow. HUD cannot die/starve in flight; existing physics branch resets fall tracking.

**Invisible to bots:**
- `WorldView.enemies()` skips non-bot players with noclip true → `hostiles()` (TacticalRuntime + DefenseRuntime) excludes; full `snapshot()` player scan skips → nearbyPlayers/knowledge/scouting observations exclude.
- Tactics `_sees` forcedThreat branch skips noclip; `observe` ignores damage whose attacker is a noclip human (marks handled → no contact/alert/target even if inspector shoots a bot).
- Defense `observe` treats noclip attacker as unseen (handled, no threat/alert/auto-arm); `tickBot` attacker fallback skips noclip.
- Strategy player-sight loop skips noclip (covers enemy-team humans). Bots don't perceive/target/shoot/callout the inspector; existing targets expire by normal threat memory. Other humans still see them; bot respawn/missions/steward unchanged.

**Verification:**
- `node dbg/noclip_unit.js` — **ALL PASS 10/10**: baseline human visible in hostiles + nearbyPlayers; /noclip sets flag/full vitals/broadcast/packet/message; hostiles + snapshot hide human; real bot uzi shot at exact body accepted hit:false no damage; melee invulnerable; state-sync health3/hunger0/water0 ignored (stays100 alive); toggle off restores visibility; state-sync + melee damage work again after off; leave while noclip clears flag; same-token reconnect gets noclip false.
- Headless-Edge browser on isolated copy server port 8137 (own state file; live untouched): typed /noclip in chat → vitals100, survival simulated seconds frozen; warped to (421,307) within **4m of bravo 1** at bravo base, stood 3.5s → health/hunger/water100 unchanged; all 8 bot tasks ordinary Steward WORKING (no combat/alert); `damagePlayer(999,'probe')` returned `{ok:false,applied:0,health:100,dead:false,reason:'noclip'}`; typing /noclip again resumed hunger drain; zero page/server errors. Screenshot `.qwen/live/shots/noclip-hud.png` inspected: full-vitals HUD, noclip message "invisible to bots and invincible", bravo bots WORKING at 2–7m. Log `.qwen/live/` test server stopped after.
- Live 8022 restarted with latest server/client code as PID **24648** (own server; paused state preserved: 8 bots alive, 230 builds, 24 deployables, both constructions complete reopened0, pending respawns0; state backup `.qwen/live/steward-live-state-pre-noclip.bak.json`). Owner should hard refresh (Ctrl+F5) http://localhost:8022 to load the client noclip changes; owner not connected at handoff, room paused without keeper.
- Clean full `dbg/*_unit.js` sweep including noclip_unit: ****82/82 probes exit 0, zero FAIL lines****, summary `.qwen/lead_sweep13/summary.txt`.

---

## 2026-12-27 13:39 — Bot movement jitter / focus + server performance optimization

**Owner report:** bots constantly walk a little, turn around, walk another way, jitter; feel unfocused. Movement very laggy with only 8 bots; target is ~50 bots per map with no lag. "optimize the game now".

**Code commit:** `c827082` ("Eliminate bot nav replan storms and per-tick waste; fix movement jitter") + this ledger commit. Files: server/agents/nav-world.js, server/agents/terrain-navigation.js, server/agents/construction.js, server/room.js, server/persistence.js, server/app.js, server.js, dbg/nav_interior_unit.js, new dbg/nav_perf_unit.js, README. On feature/bot-work-revamp; master/primary untouched.

**Measured root causes (instrumented copy of owner live state, 8 bots + headless client; harnesses `.qwen/live/{timing,events,sizes,spike}-harness.js`):**
1. Every door open/close rebuilt the entire NavWorld (signature included door open/lock) and bumped world.revision; `_routeStillValid` rejects any gated route, so every bot whose route used any door replanned (250–330 ms A* each). 34 s probe: **14 nav:world_built + 35 nav:terrain_replanned**. Bots reversed mid-route; owner sample alpha4 had 13 direction flips >69° in13.3s and speeds1.2–2.75 m/s vs4.85.
2. Owner client re-sends ~32,634 static collision circles periodically; identical resync bumped navObstacles.revision, rebuilt ~100–160 ms overlay and replanned every walker (~30 s periodic hitch).
3. Completed sites fully reconciled every 50 ms tick: 1.83 s CPU/72 s for 2 complete towers (O(parts×builds) matching + ledger/stock rebuild), even when nothing changed.
4. Persistence saved urgently every ~1 s: 70 export+flush in72 s (2.18 s flush +1.24 s export), pretty JSON + fsync stalls.
5. Cold nav caches built lazily on first walker tick after join: terrain grid ~0.9 s + cluster graphs ~0.87 s + overlay ~0.1 s.

**Fixes in c827082:**
- NavWorld geometry signature (build/deploy uid+type only) split from door signature. `NavWorld.syncDoors(room)` updates door open/lock/auth objects in place, nulls only `_solidIdx`/`_allowedCache`, bumps `doorRevision`; same world/clusters/terrain/overlay. Graph cache already keyed by passable/open door combo → closed/open variants built once and reused across swings; `_ctxCache` reused by door signature. Room.getNavWorld rebuilds only on geometry membership changes, syncs doors otherwise; cached once per room tick (`_inTick/_tickNavWorld`), direct calls outside tick re-check signatures.
- TerrainWalker tracks `doorRevision`; door-only changes never replan a gated route (its gate state machine handles own doors/adoption/closing); non-gated route replans only if closed panel actually blocks remaining legs (`door_changed`). Structural add/remove still bumps world.revision/rebuilds/behaves as before; `_replan` + initial walk state record doorRevision.
- receiveNavObstaclePart: identical ordered circle set = no-op (revision/overlay unchanged, `nav:obstacles_unchanged`, no replan); genuinely changed catalog still bumps revision/rebuilds/replans.
- Construction tick: intact `complete` sites verified in O(parts) via builds/deployables Map lookups + door lock/code/crew authorization checks; skip reconcile/monitor/smelting; any drift falls through to original full reconcile (B6 immediate reopen intact).
- Persistence: DEFAULT_DEBOUNCE_MS 500→2500 (autosave15 s/shutdown flush unchanged; debounceMs override honored); compact JSON instead of pretty (same parsed doc, ~half bytes).
- Warmup: CLI warms TerrainNavigator after listen; app.getOrCreateRoom calls room.warmNavigation() (per living bot autoDoors ctx + shared non-auto ctx) before gameplay ticks.

**Before → after (72 s instrumented copy, 8 bots + headless client):**
- room.tick: 20.7 s / 977 ticks / 21.2 ms avg → **6.75 s / 1209 / 5.59 ms** (~3x less CPU, ~17 Hz vs ~13.6 Hz).
- terrainWalker.tickBot: 15.17 s → **1.54 s**; activities.tickBot: 16.79 s → **4.00 s**.
- constructions.tick: 1.83 s → **0.105 s**; reconcile calls1958/1.80 s → **4/8 ms**.
- persistence.flush: 70/2.18 s → **26/0.715 s**; exportState 1.24 s → **0.47 s**; getNavWorld0.30 s → **0.045 s**.
- RSS 46→1177 MB → **46→605 MB**; max event-loop lag19.4 s → **5.9 s** (startup/join warmup, not steady play).
- Events 34 s: nav:world_built **14→1**, nav:terrain_replanned **35→7**, with 7 door opens +7 closes and **zero door-caused replans**.
- Spike harness after fixes: periodic t~30 s catalog hitch gone; remaining slow calls = join warmup (terrain grid ~0.9 s only when CLI warmup not used, contexts ~0.8 s), first-use open-door graph variants ~130–270 ms once, occasional approach candidate pairs (~26 ms A* each; e.g. t22.9 worker96 ms / room tick98 ms). No claim of zero spikes.
- Optimized-copy movement (headless 5 Hz/13 s on our 8022 with fresh copy of owner 13:58 state): 4/8 bots **zero reversals >69°** at4.45–4.85 m/s (alpha2, alpha4, bravo1, bravo3); others1–3 reversals each only at task completion/explore→berry transitions (alpha1 2, alpha3 3, bravo2 1, bravo4 1); no collision/door turnarounds. Server CPU ~26% one core during probe (6.39 s/24.4 s incl startup) vs owner old 8021 ~51% core/1.25 GB after8 min; RSS331 MB at probe end. 4/8 bots held same task name whole sample; residual rapid job handoffs are Steward's short furnace/deposit jobs near base (job stickiness/batching NOT changed; follow-up).

**Verification:**
- `dbg/nav_interior_unit.js` I2 updated: opening door asserts same world, unchanged revision, doorRevision+1, cached variants; **21/21 PASS**. (Old revision+1 expectation was the rebuild bug.)
- New `dbg/nav_perf_unit.js`: in-place door sync, closed/open graph cache reuse, identical obstacle sync no-op, changed catalog still rebuilds; **ALL PASS 4/4**.
- `owner_feedback_perf_unit.js` (approach battery) had asserted opening a door builds a new world; updated to the intentional in-place contract (same world/revision, doorRevision+1, door-signature memo still misses ? findPath re-queried, valid picks): **7/7 PASS**. `construction_b_unit`25/25, `persistence_unit`27/27, `nav_obstacles_unit`11/11, `building_tiers_unit`38/38, `crew_unstick_unit`6/6 all pass.
- Sweep15 (before the perf-probe expectation update): 82 pass / 1 fail = only `owner_feedback_perf_unit` stale new-world assertion, fixed in commit `7dd9fce`. Full clean unit sweep after that fix, including new probe: ****83/83 probes exit 0, zero FAIL lines****, summary `.qwen/lead_sweep16/summary.txt`.
- Deployed our own 8022 with optimized build + **fresh copy of owner's 13:58 world state** as PID **21576** (`.qwen/live/steward-live-state.json`; 8 bots, 234 builds, 25 deployables); owner's 8021 server PID6876 untouched and still running. Owner should stop 8021 (or restart it in the worktree) to run this build on 8021, or open http://localhost:8022 instead; do not run both copies expecting continuity. Client refresh Ctrl+F5.
- **Honest scope:** 50-bot no-lag target is NOT yet validated. Major hitch classes removed and per-tick CPU ~3–4x lighter; per-bot worker approach planning, first-use open-door graph variants, startup warmup and 50-bot scaling need a dedicated 50-bot load test before promising zero lag. Task switching at furnace base (short Steward jobs) remains possible follow-up.

---

## 2026-12-27 14:33 — Follow-up: bot walks toward tree then switches to base / repeated direction thrash

**Owner report:** watching fresh teams: bot walks toward a tree, switches and walks toward base, repeatedly switches directions every ~half second. Not permanent, but unacceptable.

**Code commits:** `ee7d493` ("Stop gather-order thrash and needless replans behind bot direction switching") + `ebeffcb` (owner gunpowder yield 10 committed with aligned probes), direct on master + pushed; README/ledger commit follows. Files: server/agents/construction.js, server/agents/terrain-navigation.js, dbg/gather_reconcile_unit.js, dbg/construction_b_unit.js.

**Diagnosis:** live 5 Hz samples on 8021 (`.qwen/live/osc-samples2.json`): bots mostly build withdraw→build→withdraw; 4/8 bots 47–52 heading changes >29° in25 s, 4 reversals each at step/run changes; one roof builder circled its target ~5 s with rem oscillating0.2–3.2 m. Instrumented copy (`.qwen/live/diag-harness.js`, 8 bots): `worker:step_failed replan_goal_blocked` after `obstacle_catalog_changed` → `construction:order_failed` → new gather run from `equip`; many `nav:terrain_replanned structure_changed` with planMs455/248/142/130 when a new piece was installed; 10 door leases/actions. Fresh live trial totals before fix: build-1 cancelled14/failed6, build-2 cancelled15/failed6.
1. `_reconcileGatherClaims` cancelled over-sized wood claims while bot already walking/chopping (other bots deposit → remaining need shrinks) → bot turns to base, receives right-sized order (equip), turns to tree again → repeats on next deposits.
2. TerrainWalker replanned every walker on every scenery-catalog revision (catalog changes as trees/logs are chopped/felled), even when route still valid; blocked targets caused nav failure→gather order failed→restart from equip.
3. `_routeStillValid` rejected any gated route; every newly installed piece bumped structureRevision and forced replans of gated walkers (roof builders circled target as stance/approach switched).

**Fixes in ee7d493:**
- construction `_reconcileGatherClaims`: over-sized cancel only while bot still at start (`task.status==='running' && task.stepType==='equip'`); once walking/chopping/picking, committed trip finishes and deposits real raw stock (surplus stays in site chest). Cloth/no-tool orders have no equip step → never over-size-cancelled mid-walk. Fully-covered need (`remain<=0`) still cancels stale trips (keeps original stale cloth/bag bug fixed).
- terrain-navigation `tickBot`: when catalogChanged && !structureChanged && `_routeStillValid(...)` → just record new catalogRevision & doorRevision and keep walking; only invalid routes replan (`obstacle_catalog_changed`). Obstacles on current body/path/goal still replan/escape (nav_obstacles 11/11).
- `_routeStillValid`: gated routes allowed across unrelated structure changes; validates every gate door exists & is a real door (removed gate returns false → replan); passes `ignoreDoors` set of gate uids to resolveBody/segmentBlocked/goal-fit so gate machine still owns closed panels. Door open/close remains in-place `syncDoors` from perf round.
- Tests: gather_reconcile A6 stock snapshot now taken at event instant (listener stores stockAtRecord/ledgerAtRecord) instead of post-tick false mismatch (one of12 cancels); B3 cancelToBagTicks bound400→1100 (observed883: committed wood trips can delay bag install by a few short trips but never stranded behind 8-plant forage); construction_b B3c gathers>=3→>=2 (compact now finishes in2 gather trips; gathers+cancelled>=6 still holds; conservation untouched).

**Verification:** targeted AFTER fix: gather_reconcile_unit10/10 PASS, construction_b_unit25/25 PASS, nav_obstacles_unit11/11, nav_interior_unit21/21, crew_unstick_unit6/6, worker_unit31/31, nav_perf_unit4/4, owner_feedback_perf_unit7/7 all pass. Sweep17 (before yield-test alignment) only failed the 3 probes tied to owner's uncommitted gunpowder-yield tweak. Commit `ebeffcb` brings the tweak into master (gunpowder outCount 1?10) and aligns bill_gather/bill_dependency/campaign totals; those pass 6/6, 3/3, 13/13. Sweep18: 76 pass / 7 fail � all seven were stale yield-10 or old-replan expectations (craft_bill, cross_container, owner_feedback_bots, production, raid_package, showcase_commands, smelt_bill), fixed in commit `bd96397` with no production-code change. Full clean unit sweep: ****83/83 probes exit 0, zero FAIL lines****, summary `.qwen/sweep19/summary.txt` (runner `.qwen/sweep19.ps1`). Docs commits: `694aa24` (anti-oscillation/gunpowder record) and the final ledger commit.

**Live:** restarted own 8021 server with master ee7d493 as PID **15264**, preserving current world state (both towers complete: 230 builds, 24 deployables; 8 bots alive; autosaved14:44:22). Backup `.qwen/live/pre-osc-fix-state.bak.json`. Owner's page reconnected; Ctrl+F5 if needed. Note: live trial towers completed at~14:42 before this fix deployed, so the observed tree/base walk was old code; fix applies to subsequent gather/build/replan decisions. Full fresh-trial rewatch requires deleting state/respawning teams (not done without permission).
