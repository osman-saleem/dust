# Dust bot work — current handoff for the next agent

**As of:** 2026-12-21, after Phase 7 completed, the base-generation branch was integrated, navigation slice 1/1b landed, and bot hunger/water depletion became visible in `/navstatus`. The basegen merge is `dadf700` (it caught its branch up with `ca349e0`; original feature commits `26b1b12`, `b2fa24c`, `3150f18`). Navigation slice 1 feature `a82a58c` was merged as `e521fd3`; dynamic collision obstacles + bot survival slice 1b feature `f7f18ea` was merged as `138138e`; the navstatus Needs-line follow-up `4a5c6cc` was merged as `aef3671` (all pushed); this ledger/handoff update is the following docs commit (then-current `master` = `origin/master`; working tree clean at handoff time). Previous slices: Phase 7 `10e5bec` / merge `812060d`, first mission controller `b820aef` / merge `3da4508`, docs `df80014` / `f1d3de0`.
Project: `C:\Users\Osman\Documents\deepseek-harness\default-workspace\qwen4-local\test_qwen_proj`.

This file is the **current-state** handoff. The older design document
[`AI_AGENT_HANDOFF.md`](AI_AGENT_HANDOFF.md) still holds the original design,
roadmap and done-when criteria (see its §6 Roadmap); its top status lines were
stale and now point here. `README.md` and `server/README.md` are the docs of
record for every implemented slice; `todo-progress.md` is the append-only
ledger with the commit, probe and result of every slice.

**Starting a new chat to continue navigation?** Read
[`NAVIGATION_HANDOFF.md`](NAVIGATION_HANDOFF.md) first: it is the focused
next-agent brief for walking in constructed bases, current verification
commands, scope boundaries and gotchas. Use this file for full historical
context.

---

## 1. Short answer: where are we?

**Roadmap: Phases 1–7 are implemented and probe-verified. Phase 8 (hardening +
tuning lab) is NOT started. So only Phase 8 remains.**

| Phase | State | One-line scope |
|---|---|---|
| 1 Bot actors | done | server bots, replication, targets, persistence |
| 2 Actions/rules | done | authoritative gather/craft/transfer/build/furnace/gun/bow actions |
| 3 Navigation | **in progress — slice 1 + 1b landed** | old polygon A*/steering small-arena slice still exists; new whole-island terrain graph + `/walkto` walking now avoids LIVE dynamic tree/node/log/rock/cabin collision footprints and replans when they change; all living bots drain hunger/water, visible in `/navstatus`. Constructed buildings/floors/doors and dynamic-mesh integration are still to do. See §6.1. |
| 4 World view + WorkerRunner | done | perception, script runner, interrupt/resume |
| 5 JobBoard / BaseManager / production | **done to acceptance scope** | bills, recipes, smelt/craft, build orders, gathers, reservations, multi-container, raid package. See §4 for polish limits. |
| 6 Tactical combat | **done** | perception, orders, roles, formations, suppression, flanking, callouts, flinch, bow, patrols, chat commands; plus Phase 7 defense orders for working defenders. See §5. |
| 7 Mission controller + first real raid | **done** | campaign state/readiness, walled `/mission` C4 sandbox, then autonomous tools-only `/campaign`; optional scouting, defending workers interrupt/resume jobs, death drops/invalidation, mirrored two-base acceptance run. See §6. |
| 8 Hardening + tuning lab | **not started** | persistence/resume, perf/LOD, seeded sim/metrics, soak/replay, spectator UI. See §7. |

**Phase 7 done-when is met by `dbg/campaign_unit.js`:** two mirrored bases
starting from tools only independently gather raw nodes/trees, smelt and craft
their own raid package, and one launches a real raid with no human writing
jobs. In `812060d`: `campaign_unit.js` **13/13**, `tactics_defense_unit.js`
**6/6**, `mission_unit.js` **13/13**, full **35-probe sweep green** on branch
`10e5bec` and merged primary `812060d`, required suite **163/163**.

**Current user priority is navigation, not Phase 8.** They need a bot to walk
properly around the map and eventually in/out of buildings through real doors.
The agreed staged plan is: slice 1 whole-island terrain walking + a manual
in-game test control (landed), slice 1b live dynamic trees/nodes/logs/rocks
collision avoidance + walking-bot hunger/water (landed; the user explicitly
corrected that these pieces are dynamic and spawn/respawn/are chopped, so the
overlay must update live), slice 2 sync real constructed builds/deployables/
floors/doorways into layered navigation, slice 3 doors (approach → open →
cross → close, locked/authorized, interruption/replan), slice 4 move
WorkerRunner/tactics/missions fully onto it and tune performance. The latest
verification (`aef3671`) is `terrain_navigation_unit.js` **11/11**,
`nav_obstacles_unit.js` **11/11**, `base_blueprints_unit.js` **36/36**, full
**38-probe sweep green** on branch `4a5c6cc` and final merged primary
`aef3671`, required suite **163/163**; real-Edge
`nav_obstacles_browser.js` **LIVE_BROWSER_OK true / exit0** on final merged
master. (Slice 1b feature branch `f7f18ea`/merge `138138e` was also swept
38/38 on both branch and merged primary; basegen
real-browser `basegen_browser.js` **6/6** and `basegen_walk.js` **11/11** also
passed on the integration merge `dadf700`; a temporary real-Edge smoke typed
`/spawnbot Walker` then `/walkto` and watched the bot walk from (160,-160) to
(180,-160) and arrive on terrain with zero page errors.

The user's workflow requirement (important): after each phase/slice they run
`start-server.bat`, join `http://localhost:8021/`, and check the bots in the
real game. **Every slice therefore also needs an in-game chat command that
starts the bots and demonstrates the new capability.** Existing playable
commands: `/tactics`, `/base`, `/mission`, `/campaign`, `/basegen`, `/walkto`,
`/navstatus`. A slice that only
exists in `dbg/` probes is considered incomplete by the user.

---

## 2. How to verify (read before running tests)

Working from the project root in PowerShell.

### Required suite (must stay 163/163)

```powershell
.\.qwen\run-probes.ps1 -Probes 'dbg/task1_hq_metal.js','dbg/task2_item_models.js','dbg/task3_furnace.js','dbg/task13_multiplayer.js' -Tag 'required'
# task1_hq_metal 14/14, task2_item_models 37/37, task3_furnace 72/72, task13_multiplayer 40/40 = 163/163
```

`run-probes.ps1` starts a fresh isolated `node server.js` on **port 8021**
per probe (temporary state under `.qwen/probe-runs/`), runs the probe, then
stops that server and checks the port is free. Logs are under
`.qwen/probe-runs/<Tag>-<probe>.log`.

### IMPORTANT: the user may be running the game server on 8021

If the user is manually checking the game (`start-server.bat` / `node server.js`),
port 8021 is occupied and `run-probes.ps1` reports `SERVER_START_FAILED ...
Port 8021 is already in use` for every probe. **Do NOT kill their server.**
Run an equivalent temporary copy of the runner on another port instead:

```powershell
# make temp copy of runner with port substituted (do not commit it), then:
$src = Get-Content .qwen/run-probes.ps1 -Raw
Set-Content .qwen/run-probes-8035.ps1 ($src -replace '8021','8035') -Encoding utf8
$env:BASE_URL = 'http://localhost:8035'   # browser probes read BASE_URL (default :8021)
& .qwen/run-probes-8035.ps1 -Probes 'dbg/showcase_commands_unit.js' -Tag 'tmp'
Remove-Item .qwen/run-probes-8035.ps1
```

Do not leave temp runner files or servers behind. If every probe in a tool
background-job sweep reports `SERVER_START_FAILED` although the server log says
it is running, rerun the sweep in a foreground shell; the recorded Phase 7
sweeps were foreground and passed.

### Focused probes (direct `node dbg/<name>.js`, exit 0 + `ALL PASS n/n`)

| Area | Probes |
|---|---|
| **Navigation slice 1** | `terrain_navigation_unit.js` 11/11 — whole-island terrain graph, A*/string-pull routes, `/spawnbot`→aimed `/walkto`, `/navstatus`, stop, real detour walking on Room.tick. |
| **Navigation slice 1b (newest)** | `nav_obstacles_unit.js` 11/11 — inflated circle overlay/A*/string-pull avoid tree, goal/start blocked refusals, chunk feed validated, obstacle-following walk, dynamic tree spawn/removal mid-walk replans, r1.5 tree on top of bot -> bounded depenetration escape + replan, blocked-goal clean stop, walking/idle hunger+water drain/clamp/broadcast/restore and `/navstatus Needs:` values. `nav_obstacles_browser.js` (real Edge, not in fast sweep): LIVE_BROWSER_OK true/exit0 on final merged master — automatic catalog sync 32,657 footprints, typed `/spawntree pine` mid-walk increments to 32,658/revision2, bot escapes/replans/arrives, vitals replicated, zero page errors. |
| **Base blueprints (merged from other branch)** | `base_blueprints_unit.js` 36/36; real-browser `basegen_browser.js` 6/6 and real-physics `basegen_walk.js` 11/11 passed on merge `dadf700`. Docs: `docs/base-blueprints.md`; command `/basegen [style] [seed]`. |
| **Phase 7 mission/defense (new)** | `mission_unit.js` 13/13 (walled C4 `/mission` slice), `campaign_unit.js` 13/13 (autonomous `/campaign` acceptance + scouting + death-drop/recovery checks), `tactics_defense_unit.js` 6/6 (visible-threat defense order, craft interrupt/refund, same-run resume, hold respected) |
| In-game commands | `showcase_commands_unit.js` 11/11, `chat_commands_unit.js` 17/17, `work_command_unit.js` 11/11, `squad_commands_unit.js` 7/7 |
| Core runtime | `agents_unit.js` 28, `actions_unit.js` 60, `worker_unit.js` 31, `jobs_unit.js` 14 |
| Phase 5 production | `raid_package_unit.js` 5, `multi_container_unit.js` 6, `cross_container_unit.js` 4, `slot_reservation_unit.js` 3, `bill_dependency_unit.js` 3, `smelt_bill_unit.js` 10, `craft_bill_unit.js` 10, `bill_gather_unit.js` 6, `wood_source_unit.js` 4, `build_order_unit.js` 4, `furnace_reservation_unit.js` 3 |
| Phase 5/planner older | `production_unit.js` 8, `production_execution_unit.js` 1, `furnace_execution_unit.js` 1 |
| Phase 6 tactics | `tactics_unit.js` 15, `tactics_fire_discipline_unit.js` 9, `tactics_formation_unit.js` 5, `tactics_callout_help_unit.js` 4, `tactics_bow_unit.js` 5, `tactics_patrol_unit.js` 6, `tactics_flanking_unit.js` 3, `tactics_suppression_unit.js` 2, `tactics_balance_unit.js` 7 |
| Breach (PASS lines, not a single n/n) | `breach_unit.js` 4 PASS lines, `breach_tactics_unit.js` 8 PASS lines (both rerun green after Phase 7 changes) |
| Older (not in the per-round sweep) | `navigation_unit.js`, `persistence_unit.js`, `world_view_unit.js` — `world_view_unit.js` has a known pre-existing flake (export-equality includes `savedAt: new Date().toISOString()`); it passed 22/22 in some runs |

The full sweep used for navigation slice 1b (38 probes, all green on branch
and merged primary; run it again before declaring a slice done):

```powershell
.\.qwen\run-probes.ps1 -Probes 'dbg/task1_hq_metal.js','dbg/task2_item_models.js','dbg/task3_furnace.js','dbg/task13_multiplayer.js','dbg/terrain_navigation_unit.js','dbg/nav_obstacles_unit.js','dbg/base_blueprints_unit.js','dbg/mission_unit.js','dbg/campaign_unit.js','dbg/tactics_defense_unit.js','dbg/showcase_commands_unit.js','dbg/chat_commands_unit.js','dbg/work_command_unit.js','dbg/squad_commands_unit.js','dbg/agents_unit.js','dbg/actions_unit.js','dbg/worker_unit.js','dbg/jobs_unit.js','dbg/tactics_unit.js','dbg/tactics_fire_discipline_unit.js','dbg/tactics_formation_unit.js','dbg/tactics_callout_help_unit.js','dbg/tactics_bow_unit.js','dbg/tactics_patrol_unit.js','dbg/tactics_flanking_unit.js','dbg/tactics_suppression_unit.js','dbg/tactics_balance_unit.js','dbg/raid_package_unit.js','dbg/multi_container_unit.js','dbg/cross_container_unit.js','dbg/slot_reservation_unit.js','dbg/bill_dependency_unit.js','dbg/smelt_bill_unit.js','dbg/craft_bill_unit.js','dbg/bill_gather_unit.js','dbg/wood_source_unit.js','dbg/build_order_unit.js','dbg/furnace_reservation_unit.js' -Tag 'full'
```

### Per-slice workflow the user requires (followed for every slice so far)

1. Branch from `master` (`git switch -c feature/<slice>`), implement + focused
   probe `dbg/<slice>_unit.js` + docs.
2. `git diff --check`, commit on the branch.
3. `git fetch origin`; confirm `git merge-base --is-ancestor origin/master HEAD`.
4. Run focused probe(s) + required suite (or full sweep) via `.qwen/run-probes.ps1`
   with a new `-Tag`; all exit 0 / zero FAIL lines / port free.
5. `git switch master`; `git pull --ff-only`; `git merge --no-ff feature/<slice> -m "Merge branch 'feature/<slice>'"`.
6. Re-run the same probes on merged primary with another `-Tag`.
7. `git push origin master`; append a ledger section to `todo-progress.md`
   (table: increment, commit, check command, actual result; then synced-branch
   + merged-primary verification paragraph; then scope/risks); commit
   `docs: record <slice> verification`; push.
8. Leave worktree clean and no Dust server from the agent running. If the user's
   own server is on 8021 leave it alone (see above).

Git on Windows prints harmless `NativeCommandError` / CRLF warnings and `git switch`
chatter; ignore. `git diff --check` before commits. `todo-progress.md` is large
(append via an edit anchored on the unique last sentence of the previous entry).
README has some pre-existing mojibake in old sections; edits so far used ASCII
anchors around it.

---

## 3. Playable in-game entry points (what the user runs)

`start-server.bat` (or `node server.js`) then open **http://localhost:8021/**.
After pulling a change that touches `client/` **refresh the browser** (Ctrl+F5);
after a server change **restart the .bat**. Press **T**, type a slash command,
Enter. The strict centre-screen ground hit is sent as `payload.target` by
`client/stages/17-loop-multiplayer.js` `sendChat()` for `/spawnbot`,
`/spawnnode`, `/spawntree`, `/spawnhemp`, `/work`, `/tactics`, `/base`,
`/mission`, `/campaign`.

| Command | What it starts |
|---|---|
| `/tactics` (default rifle) | TacticalRuntime skirmish: Blue Rifle Leader + Flanker vs Red Leader + Wing, rifle + 64 bullets each, 12 m apart, demo HP 200 / aim error 10 deg, ~30–40 s. `/squad`, `/formation`, `/role` steer it. |
| `/tactics bow` | Blue Archer (bow + 24 arrows) + rifle Guard vs Red Scout, 10 m / 6 deg, ~16 s. |
| `/tactics patrol` | Blue leader + follower walk a looping 4-point real-nav patrol; no opponents until `/tactics rifle`. |
| `/base` (quick) | Real yard + chest wood20 + furnace; one worker crafts build_plan1 (~10–20 s). |
| `/base raid` | Two workers, chest sulfur_ore100/wood400/metal10 + furnace; gunpowder x5 → rifle_ammo x1 chain, final rifle_bullets3 + wood211 + charcoal1 (~6.4 min). |
| `/mission [status]` | Phase 7 walled-C4 sandbox raid; fresh room. Real blue chest (rifle2, rifle_bullets24, c4 2), empty-handed Raid Leader + Breacher, Red wall + 2 armed defenders + loot chest. `preparing → equipping → staging → travel → breach → assault → loot → returning → depositing → complete` (~42 s). Two C4: first damages wall, second destroys. Final blue chest hq_metal5+metal20. `status` prints live phase. |
| **`/campaign [status]`** | **Phase 7 completion: complete autonomous tools-only arms race; completely fresh room only** (no bots/builds/deployables/nav/mission). Mirrored Blue/Red foundations with real chest+furnace; per base raw metal/sulfur/high-quality nodes + real tree. `Blue Raider`, `Blue Quartermaster`, `Red Sentinel`, `Red Forgehand` each start with **only axe1+pickaxe1**; chests have zero produced items (Red has only non-ingredient loot bandage3+berries12). Two real BaseManagers independently gather raw nodes/trees → smelt metal210+hqm10+sulfur100+charcoal → craft `uzi1 + 9mm_bullets4` in their own real furnace/chest. Blue MissionController stays `preparing` until actual blue readiness passes, withdraws/equips and raids an **open yard** (no wall, so travel→assault). Red DefenceController withdraws/equips its own produced package on `hold`, its `onArmed` adds a real `build_plan` x5 reserve bill via `BaseManager.addBill`, and Red BaseManager sends that same armed bot back to work. On Blue's `assault` the defend alert switches Red to `attack`; seeing Blue while its craft action is busy interrupts/refunds the SAME WorkerRunner run (`defenseOrders1`, `interruptions1`), Red fires back. Blue wins (136 hp), Red Sentinel dies dropping its whole inventory as physical world drops, loot bandage3+berries12 is withdrawn from the red chest and deposited in blue chest. Measured deterministic 9761 x100 ms ~= 976 s simulated (~16.3 min at normal speed). `/campaign status` prints mission phase, actual chest uzi/9mm counts, both managers' bills, Red defence state and defender tool/tactical/defending status. |
| `/squad`, `/formation`, `/role` | Work on a tactics-enabled room (i.e. after `/tactics`). |
| `/help` | Lists every command incl. the above. |

Slash commands are handled in `server/commands.js` `handleChatCommand` (route →
`tacticsDemoCommand` / `baseDemoCommand` / `missionDemoCommand` /
`campaignDemoCommand`). Other commands: `/spawnbot [name]`, `/work [name]`,
`/spawnnode`, `/spawntree`, `/spawnhemp`, `/give`, `/day`, `/night`, `/noclip`,
`/kickbots`.

Arena sharing gotcha: `/tactics` & `/base` reuse an existing nav arena only if
the aimed point is inside it; `/mission` needs its two-base layout inside an
arena of about 20 m around the aim point. `/campaign` requires a completely
fresh room and builds its own ~44 m arena with real ore/tree obstacles. `/work`
also needs no custom arena yet. `/tactics`/`/base`/`/mission` provision sandbox
fixtures/stock through ordinary world maps + broadcasts; bots/workers/furnace/
wall are real. `/campaign` provisions only real base fixtures + raw world
resources; every produced item is actually gathered/smelted/crafted by bots.

Recent showcase docs: README Chat commands → "Bot showcase commands (`/tactics`,
`/base`, `/mission`, `/campaign`)" and the `Phase 7 — mission controller and
autonomous first raid (done)` section; server README rows for commands,
base-manager, tactics, missions.js and room.

---

## 4. Phase 5 — implemented vs. remaining polish limits

Implemented and probe-verified (details in README ~line 1899+ and ledger):
`JobBoard` jobs/priorities/deps/leases/exclusive reservations; pure
`ProductionPlanner`; BaseManager bills (recipeId/count/containerUid(s)/
furnaceUid/after chains), smelt/burn/craft real execution, raw-need gather
subjobs from configured ore nodes and tree sources, build orders (foundation +
place furnace/chest/small_chest), reservations (craft_container, furnace_use,
chest_slots enforced by WorkerRunner deposit, resource/tree), multi-container
candidate ranking, cross-container aggregation for free executable stock, and
two-worker raw→rifle-bullets acceptance. **New in Phase 7:** `BaseManager.
readiness()` and runtime `addBill(raw)`.

**Still not full Phase 5 (do not claim done):** one bill's own smelt/burn/craft
stages are still one ordered script (no auto per-stage subjob deps); no
fine-grained furnace ore/fuel-slot or item-quantity reservations; no pack or
ground-pile sourcing and no raw-need aggregate with gather subjobs; build
orders use authored coords, don't consume build materials and can't depend on a
bill that crafts furnace; raw subjobs only configured ore/stone + explicit
trees (no hemp/log plan, no auto tree discovery); a smelt op limited to one ore
stack / furnace fuel cap (`smelt_too_large`); C4/9mm package not run end-to-end
(Phase 7's autonomous package is uzi + 9mm_bullets4, which does run end-to-end).

---

## 5. Phase 6 — implemented and caveats (plus Phase 7 defense extension)

All Phase 6 gaps documented earlier were closed: perception/callouts, reaction/
aim error, attack/hold/retreat/breach orders, cover, low-health retreat,
interrupt/resume, reserve-ammo reloads, flinch, roles/formations, callout help,
patrols, flankers, suppression, bows, balance baseline/setTuning, `/tactics`
and chat commands. Caveats unchanged: no dedicated HUD/spectator UI; bow hit
stats absent; suppression only missed registered gun shots and no team check;
flank is one authored lateral point; patrol independent per member; tuning API
not simulated win-rate; cover only where real surfaces exist.

**Phase 7 additions in `server/agents/tactics.js`:** breach order waits while an
armed charge on its target is ticking (`breach_armed`; replants next tick if
wall survived; fixed a two-charge third-plant bug). Visible-threat defense
orders: `observe()` → `_tryDefenseInterrupt`; attack-order registered worker
running any ordinary WorkerRunner job (even during a busy timed action) that
personally sees an enemy interrupts its own run with `combat:<threat>`,
records `tactic:defense_order`/`tactic:worker_interrupted`, sets
`defending/pausedWorker/defenseTargetId`, increments interruptions and stats
`defenseOrders`. After `forgetMs` with no fresh threat, existing resume path
calls `worker.resume` on the SAME run, clears defending, records
`tactic:defense_resumed`, increments `defenseResumes`. Hold never triggers it.
`stats` includes `defenseOrders`, `defenseResumes`.

---

## 6. Phase 7 — DONE (what landed, done-when, scope notes)

Original done-when (AI_AGENT_HANDOFF §6): two bases starting from tools only
independently gather, build, craft a raid package, and one launches a real raid
with no human writing jobs. **Met by `/campaign` + `campaign_unit.js`.**

**First slice `b820aef` / merge `3da4508`:** `server/agents/missions.js`
(`MissionRuntime`, `MissionController`, validated `MISSION_TRANSITIONS`,
real-stock `BaseManager.readiness`, real phase actions); `/mission [status]`
walled C4 two-base sandbox; client look-ray target regex; breach `breach_armed`
wait; `mission_unit.js` 13/13.

**Completion slice `10e5bec` / merge `812060d`:**
- **Production-backed readiness:** MissionController `preparing` polls real
  `readiness()` indefinitely; with `BaseManager` bills it proves the package
  was actually gathered/smelted/crafted (no timed "preparing" shortcut).
- **`/campaign [status]`** in `commands.js`: full autonomous tools-only run as
  described in §3. Exact mirrored starts: Blue/Red foundations mirrored,
  red chest/furnace point-reflections; workers each only axe+pickaxe; helpers
  are neutral civilians; Red chest has only non-ingredient loot. Raw nodes/trees
  are real `world.resources`/`world.trees` + `worldView` entries with
  `resource:spawn`/`tree:spawn`, unique ids, real nav obstacles.
- **Optional scouting:** `MissionController` `scouting` phase for unknown
  targets (`objective.scout {points,target,radius,botId}`). Snapshot redacts
  target ids (`targetKnown:false`, chest/wall null, scout target null) until a
  living squad member physically walks real WorkerRunner `goto` waypoints to
  within radius; then `mission:scout_found`, target ids revealed, transition
  scouting→staging `target_located`. Exhausting points fails
  `target_not_found`. Known-target missions never enter scouting. SC1 passes.
  (An optional `[scouting ->]` edge is in `MISSION_TRANSITIONS`; open-yard
  campaign skips `breach` via travel→assault when no wallUid.)
- **Defending working squad:** `DefenseController` (`MissionRuntime.defenses`,
  `room.createDefense/getDefense/listDefenses`) waits for real package
  readiness → physically withdraw/equip via WorkerRunner → registers red
  defender in TacticalRuntime at configured order (campaign `hold`) → onArmed
  hook. `DefenseController.alert({reason})` switches to `attack` and records
  `defense:alert`. TacticalRuntime visible-threat interrupt/resume as §5.
  `BaseManager.addBill(raw)` appends a running bill; campaign's onArmed adds
  `red-reserve-bill` build_plan x5 and the Red BaseManager dispatches the same
  armed bot. On assault alert it is interrupted mid-craft before any damage;
  craft is refunded; if enemy remains it fights; if threat clears same run
  resumes and completes (focused probe B1–B6 with a real 5 s build_plan craft).
- **Failure paths:** `Room.dropBotLoot(rec)` via lethal `removeBot(id,{
  dropItems:true,cause:'combat'})`: every real inventory stack becomes ordinary
  physical `world.drops` (`drop:add`, unique `<botId>:death-<seq>` uid) at body.
  Administrative remove/kick does not drop. Dead worker's cancelled job flows
  through BaseManager monitor → job/bill failed/reopened, reservations release
  (campaign `red-reserve-bill` ends `failed(removed)`, jobsFailed1, zero active
  reservations). Mission `_fail` terminal records reason/detail, cancels its
  own scripts, puts survivors `hold`; wiped squad abort is tested by mission F1
  (`breacher_lost`) and `squad_wiped` path exists. Missing stock before equip
  keeps waiting/rechecks instead of failing; theft/insufficient at equip fails
  `strike_package_missing`.
- **Observer hooks:** `onPhase` callback, runtime events `mission:*`,
  `defense:*`, `tactic:defense_order/resumed`, `worker:interrupted/resumed`,
  detached `room.getMission/listMissions/getDefense/listDefenses`, and chat
  `/mission status` / `/campaign status`. No dedicated spectator window (Phase 8).
- **Probes:** `campaign_unit.js` 13/13 (H1,V1,C1,C1b,P1,P2,P3,D1,D2,F1,F2,R1,
  SC1); measured autonomous run: 9761 x 100 ms ticks (~976 s simulated, ~16.3
  min), both bases complete 5 gather_deliver + 2 craft_bill jobs,
  jobsFailed0, bills attempts1 before readiness; both furnaces produce
  metal210/hqm10/sulfur100/charcoal; all six ore nodes harvested, both trees
  chopped (health<20). Fight: 19 shots / 8 hits (Blue 15 shots 7 hits; Red 4
  shots 1 hit), Blue survives at 136 hp, Red Sentinel dies; 7 flinches,
  11 suppressions, defenseOrders1, interruptions1; Red reserve bill fails
  removed; death drops include dead Red's uzi1 + 9mm + axe + pickaxe; final
  blue chest has bandage3+berries12 plus production surplus; red chest empty
  of loot. `tactics_defense_unit.js` 6/6 B1–B6. `mission_unit.js` 13/13 still
  walled-C4 sandbox. `breach_tactics_unit.js` 8 PASS lines, `breach_unit.js`
  4 PASS lines.

**Scope notes (not unmet roadmap gates):** the compact autonomous campaign uses
an open-yard `uzi:1 + 9mm_bullets:4` package (no wall/C4 — `/mission` still
proves breach+C4); full normal-speed run ~16 min (deterministic probes use
fake Date.now and 100 ms `Room.tick`); helpers are neutral; combat tuning is
showcase-asymmetric (Blue aim5/reaction300/hp150, Red aim10/reaction400/hp110)
so Blue deterministically wins while Red fires back; the authored arms race is
one scenario, not a general campaign editor; no dedicated spectator UI.
Missions/defenses are derived in-memory and reset on restore; durable
campaign/base/bot persistence is Phase 8.

---

## 6.1 Navigation — ACTIVE WORK (slice 1 + 1b landed; constructed structures/doors next)

The user has paused feature/economy work and explicitly wants navigation
solved first: a bot must walk properly across the map and, in later slices,
in/out of real buildings opening/closing doors when required. **Phase 8 is on
hold until navigation is good.**

**Agreed slice plan**

1. **DONE — slice 1: map-scale terrain graph + manual in-game test control**;
   **DONE — slice 1b: live dynamic scenery collision avoidance + walking-bot
   hunger/water.** `TerrainNavigator` / `TerrainWalker` live in
   `server/agents/terrain-navigation.js`; `/spawnbot` bot commanded with
   `/walkto`, inspected with `/navstatus`.
2. **NEXT: real constructed structures in navigation** — a `NavWorld` adapter
   deriving walkable/blocking geometry from authoritative `world.builds` and
   `world.deployables`: foundation/floor tops (raised surfaces), walls as
   blockers, doorway openings, stairs/vertical links, chests/other building
   furniture footprints, and door portals. Build the mesh from actual records
   (including `/basegen` installations), update affected tiles on place/
   remove/destroy, and replan active paths. **Do not conflate this with the
   scenery feed below**: slice 1b handles live trees/resource nodes/logs/
   boulders/cabin, not constructed bases.
3. **Doors** — attach each real door deployable to its real wall_doorway
   portal; closed/locked/authorized state gates traversal. Auto interaction:
   approach near-side standing point → face → open via real action → wait for
   authoritative replication/clearance → cross to far-side point fully clear
   of swing → optionally close behind. Needs a real `closeDoor`/generic
   `useDoor` WorkerRunner primitive (current only `openDoor` which always
   opens). Handle locked/unauthorized refusal, door busy/teammate lease,
   interruption/replan if closed/destroyed mid-pass, combat/urgent leave-open.
4. **Integration + performance** — WorkerRunner `goto`, patrols, tactical
   movement and missions use the same navigator; remove hand-authored arena/
   gate assumptions; hierarchical/lazy tiles, caching, dynamic actor avoidance
   separate from passability mesh. Only then tune LOD.

**What exists now (must not overclaim):**

- **Terrain graph.** `TerrainNavigator` bakes a static whole-island 8 m grid
  (8400 m square → 1051×1051 = 1,104,601 samples; 372,258 walkable dry nodes
  above water>0.2 with local gradient ≤1.0; edge bitmask). Edges check slope/
  distance, cardinal clearance for diagonals, quarter/half/three-quarter
  samples for water + steep strips. Binary-heap A* with octile heuristic/
  squared-slope penalty uses reusable typed arrays (~30 MB once per process).
  Terrain string-pull samples every ≤2 m; exact start/corners/exact goal.
  `getTerrainNavigator()` lazily caches one instance; first bake ~0.9 s, local
  terrain queries 0–1 ms.
- **LIVE dynamic scenery obstacles (slice 1b).** The user explicitly reminded
  that trees/nodes/logs etc are dynamic pieces, not hard-coded map data:
  they spawn/respawn/are chopped and must change the walkable navigable
  places. Do not replace this with a static baked obstacle list.
  - Client stage `17-loop-multiplayer.js` reads the live rendered `colliders`
    array. `navObstacleTriple(c)` includes type-0 tree trunks/harvestable
    resource nodes/furnaces as real radius circles, alive type-2 fallen logs/
    branches and type-3 boulders as conservative bounding circles computed
    from all their real XZ footprint vertices, and type-4 only for original
    static cabin collider identities captured at first welcome. Dynamic
    constructed walls/doors/foundations/chests are intentionally NOT in this
    feed yet.
  - `syncNavObstaclesNow()` runs automatically shortly after welcome, every
    0.5 s from the multiplayer update against a FNV signature of quantized
    triples, and forces a final freshness check right before `/walkto` sends
    its chat op. Only a real collider add/remove/change causes resend. It
    sends `nav:obstacles` v1 chunks (≤3000 circles each; 32,657 real static
    footprints → 11 parts, quantized flat triples `[round(x*10), round(z*10),
    ceil(r*100)]`, compact JSON ~580 KB total). `stats.navSync` exposes last
    sync {seq,total,parts,sig,at}, `navSyncCount`; signature resets on welcome.
  - `Room.handleOp 'nav:obstacles' → receiveNavObstaclePart` validates types/
    bounds/sequence/part coverage, accumulates, and atomically installs
    derived in-memory `navObstacles {revision,circles,rawCount,receivedAt,
    source}`; increments revision on each complete snapshot. It is never
    persisted; `restoreState` clears it. Live real catalog: 32,657 footprints
    = 26,683 trees + 2,013 resource nodes/etc. type0 plus 2 more type0, 2,336
    type2 logs/branches, 1,598 boulders, 25 cabin boxes.
  - `TerrainNavigator.buildObstacleOverlay(circles,{agentRadius:0.36,padding:
    0.04,revision})` inflates each by clearance 0.40 m (real generated trees
    have trunk radii up to ~1.5 m, not just 0.26 m), marks typed per-room
    `blockedNodes`/`blockedEdges`, and builds a sparse cell bucket index.
    A* rejects blocked nodes/directed edges; `segmentWalkable`/string-pull
    also requires exact points/0.2 m-sampled segments be `_pointObstacleFree`
    in addition to terrain checks. Overlay cache is per revision via
    `Room.getTerrainObstacleOverlay()`; real full-catalog overlay build
    measured ~88–97 ms, 24,237 blocked grid nodes / ~134,863 nonzero edge
    masks. Real catalog plans: local 0–1 ms; 1.86 km route ~21 ms/8 waypoints/
    ~2.25 km; 2.9 km route ~65 ms/18 waypoints. Circles over-approximate logs/
    boulders rather than exact silhouettes, so some clearances are
    conservative. If no client catalog was ever synced (raw headless command
    probes) `/walkto` honestly falls back to terrain-only text.
  - **Live replanning.** `TerrainWalker` records room catalog revision. On
    next `Room.tick` after any revision change it rebuilds/uses the overlay
    and calls A* from the bot's actual current position to the same goal.
    Success updates waypoints/cost/nodes/timing, increments `state.replans`,
    records `nav:terrain_replanned` {reason:'obstacle_catalog_changed',
    catalogRevision,...}. If the new piece overlaps the bot, `nearestFreePoint`
    resolves penetration (iterative push out of inflated circles; radial
    nearest walkable-free fallback bounded ≤12 m), records
    `nav:terrain_escaped_obstacle` distance and increments `state.escapes`,
    then plans from the resolved position. If goal became blocked/fails,
    state becomes failed with `replan_goal_blocked` etc, event
    `nav:terrain_failed {cause:'obstacle_catalog_changed'}`, and the walker
    immediately clears moving/speed and broadcasts stopped state — never
    keeps sliding into the new obstacle. Clearing obstacles sends an empty
    catalog, clears overlay cache and replans direct. `/walkto` also refuses
    start/goal inside a footprint (`start_blocked`/`goal_blocked`) with clear
    guidance. `/navstatus` shows obstacle-aware count/rev, replans/escapes.
- **Bot hunger/water (slice 1b).** `AgentRuntime.tick` drains hunger/water
  for EVERY living bot on authoritative Room time at `rules.SURVIVAL_RATES`
  normal 1 point/minute walking or idle (10/min if sprinting flag), clamped
  at 0; no starvation/dehydration damage is invented, matching owner-client
  semantics. Values are real bot player fields, broadcast in ordinary
  `player:state` (terrain walker broadcasts every moving tick, so remote
  snapshots visibly lower while walking), and restored from saved player
  values instead of resetting to 100. `/navstatus` appends `Needs: hunger
  X.XX/100, water X.XX/100` for the authoritative bot so the user can watch
  depletion in-game; HUD bars remain the local human's vitals. Measured ~8.1 s
  obstacle-detour walk drained both by ~0.135, health stayed100; continues
  idling; persistence round-trip verified. `agents_unit` still expects
  exactly80 patrol player:state broadcasts and passes; do not add generic
  periodic idle broadcasts for all bots without adjusting that contract.
- **`/walkto [botId] [x z|stop]` / `/navstatus [botId]`.** No explicit target
  uses strict look-ray `payload.target`; no botId picks latest still-alive
  bot this client spawned (`_extra.spawnedBy`); explicit x z reaches remote
  coordinates; stop cancels. Replies report route/cost/nodes/A* metrics;
  with live catalog success starts `Static collision avoidance ON: N synced
  collision footprints ... revision R` and still warns constructed walls/
  doors/floors + other dynamic structures not modelled. Without catalog the
  old `Terrain-only slice...` warning is used. Both commands listed in
  `/help`; client strict-target regex includes walkto. Only free plain bots
  accepted; WorkerRunner/action-busy/tactical-fighter/arena-nav-active are
  refused as before.
- **Explicitly NOT yet:** constructed walls/doors/foundations/floors/stairs/
  chests and true multi-level/door portal navigation; dynamic building
  colliders are excluded from the scenery feed (cabin only original static
  type4). No exact log/boulder shapes; no bot-vs-bot collision avoidance or
  door open state machine in this walker. Old `navigation.js` remains small
  hand-bounded arena for existing probes/tactics. A `/walkto` bot still
  cannot enter `/basegen` through its real door or climb stairs; it may not
  path around newly placed player walls/chests until slice2.

**How the user will test it:** restart Dust server (`start-server.bat`;
Ctrl+C old process first; optionally delete `.dust/state.json` while stopped
for fresh world), hard-refresh browser, `/spawnbot Scout` aimed at open ground
(reply shows `bot-1`), aim at destination and `/walkto` (or `/walkto bot-1
<x> <z>` far). Reply should say `Static collision avoidance ON: 32657 synced
collision footprints ... revision 1` (count may shift as pieces change).
While walking run `/navstatus` (or `/navstatus bot-1`) repeatedly: watch
`Needs:` hunger/water fall, and see state/waypoints/obstacle count. To verify
dynamic changes, aim a `/spawntree pine` at the road ahead while it walks;
within ~0.5–1 s the bot should replan (status shows `Live obstacle replans: 1`
and maybe escapes) and continue around the r1.5 trunk. If the tree appears on
top of the bot it backs out to the nearest free point before replanning; if
the destination becomes a trunk, it reports failed `replan_goal_blocked` and
stops. `/walkto bot-1 stop` cancels. For contrast with prior behavior, aim
directly at a tree: reply says destination is inside a solid static obstacle
footprint. Use open terrain for visual tests; constructed interiors/doors
remain next slices. A long scenic terrain+obstacle route: `(160,-160) →
(-2432,-304)` real catalog ~2.9 km/18 waypoints/~15 min at3.2m/s (plan65 ms).
Do not run this expecting delivered built-base interiors yet.

## 6.2 Base blueprint generation — merged from the other agent

The other agent's `feature/base-blueprints` in
`C:\Users\Osman\Documents\deepseek-harness\default-workspace\qwen4-local\test_qwen_proj_basegen`
was caught up to main (`ca349e0` merges master; no conflicts), fetched into the
main repo and merged to master as `dadf700` (pushed). Original feature commits
`26b1b12`, `b2fa24c`, `3150f18`. New `server/base-blueprints.js`,
`server/commands.js /basegen [style] [seed]`, docs/base-blueprints.md, probes:
unit36/36, real-browser6/6, real physics walk11/11 on the merged primary.
`/basegen` materialises real replicated/persisted build+deployable records:
foundations/walls/floors/roofs/stairs, real closed doors/furnace/chest,
multi-storey L/U stairs, rotated slope-fitted larger bases, hut fallback,
blueprint schema + validator + reserved slots. It is generation only; **no bot
building planner consumes it yet, and current nav ignores those structures**.
Next nav `NavWorld` should read actual placed build/deployable records; there
is no need to couple the generator itself to navigation.

---

## 7. What Phase 8 still needs (NOT started)

From `AI_AGENT_HANDOFF.md` §6 "Phase 8 — Hardening and tuning lab":

- Persist durable bot/faction/base/campaign facts; rebuild derived job board,
  reservations, nav, paths and mission/defense controllers on restore. Bump
  state schema/migrations. (Current missions/defenses/campaign command records
  are in-memory only; `restoreState` clears them.)
- Performance: AI tick decoupled/time-sliced, staggered pathfinding, AI LOD for
  distant squads; avoid per-frame A* per bot. The 16-min tools-only campaign is
  deterministic normal-speed; fast-forward/time-scale not implemented.
- Deterministic seeded simulation, fast-forward, event logs, metrics
  (time-to-first-raid, jobs completed/failed, deadlocks, causes of death,
  resource totals), automated headless soak tests and replay. (`campaign_unit`
  is a deterministic headless acceptance run, not a seeded soak harness.)
- Spectator/debug UI for tuning (currently chat/status/events/snapshots only).

---

## 8. Where things live (quick map)

- `server/agents/runtime.js` — AgentRuntime, bots, tick loop (`baseManagers` →
  `missions` tick → bots; `tactics` observe/tickBot; after worker/arena nav,
  `terrainWalker.tickBot` for `/walkto` before fixed route), WorldView;
  `remove(id,{dropItems,cause})`; `restoreState` resets derived missions/
  defenses/terrain walks. Also drains hunger/water for every living bot each
  tick (`rules.SURVIVAL_RATES`, normal1/min, clamp0, no starvation damage);
  restores bot vitals from saved player data. Do not add generic periodic idle
  broadcasts without updating `agents_unit`'s exactly80 patrol-state contract.
- `server/agents/actions.js` — authoritative timed actions (gather, craft,
  transfer/deposit/withdraw, build/place, furnace, bow/gun, plantC4...).
- `shared/game-rules.js` — items, 13 CRAFT_RECIPES, GUN_SPECS, yields.
- `server/config.js` — stack sizes, chest grids, furnace constants, damage.
- `server/agents/navigation.js` — OLD hand-bounded arena navmesh (worker tests
  and local tactics); has addWall/setDoor/gate portal concepts but not
  automatically driven by world builds/doors, and no global map.
- `server/agents/terrain-navigation.js` — ACTIVE slice1/1b `TerrainNavigator`
  (8 m whole-island graph, A*, sampled string-pull, `buildObstacleOverlay`,
  `nearestFreePoint`, `_pointObstacleFree`/`_segmentObstacleFree`,
  `segmentWalkable(...,overlay)`) and `TerrainWalker` (real Room-clock
  movement for `/walkto`; stores catalogRevision, live replans on obstacle
  revision change, escapes depenetration, clean stop on replan failure).
  **Scenery obstacles only**; no constructed walls/doors/floors or vertical
  layers yet. This is the active development area.
- `server/base-blueprints.js` + `docs/base-blueprints.md` — merged other-agent
  blueprint generator/validator/materializer and `/basegen`; real placement
  records only, no bot construction planner/nav consumption yet.
- `server/agents/world-view.js` — perception/visibility/occluders.
- `server/agents/worker.js` — WorkerRunner steps, `_tickDeposit` chest_slots,
  interrupt/resume/cancel; real craft action refund on interrupt.
- `server/agents/jobs.js` — JobBoard reservations/deps/leases.
- `server/agents/production.js` — pure ProductionPlanner.
- `server/agents/base-manager.js` — BaseManager bills, builds, sources,
  reservations, `_dispatch`, `_monitor`, `_jobFailed`, **`readiness()`**,
  **`addBill(raw)`**.
- `server/agents/tactics.js` — TacticalRuntime, SquadBlackboard, breach_armed
  wait, **visible-threat defense orders/interrupt/resume**.
- `server/agents/missions.js` — MissionRuntime/MissionController,
  DefenseController, phases/transitions incl. optional scouting, real action
  orchestration, `_fail`, snapshots.
- `server/room.js` — Room + APIs: `enableTactics`, `registerFighter`,
  `setSquadOrder`, `squadSnapshot`, `enableMissions`, `createMission`,
  `getMission`, `listMissions`, `createDefense`, `getDefense`, `listDefenses`,
  `enableNavigation`, `createBaseManager`, `getBaseManager`, `botRunScript`,
  `spawnBot`, `removeBot(id, options)`, `dropBotLoot(rec)`, **`botWalkTo`**,
  **`botStopWalk`**, **`botWalkState`**, **`receiveNavObstaclePart`** (op
  `nav:obstacles` chunk accumulator/validator), **`getTerrainObstacleOverlay`**
  (per-revision lazy overlay cache), derived `navObstacles` catalog, etc.
- `server/commands.js` — all slash commands incl. `tacticsDemoCommand`,
  `baseDemoCommand`, `missionDemoCommand`, `campaignDemoCommand`,
  `basegenCommand`, **`walkToCommand`** (obstacle-aware replies/refusals),
  **`navStatusCommand`** (`walkStatusText` includes static avoidance/replans
  and the live `Needs: hunger/water` line).
- `server/furnace.js` — deterministic furnace normalize/clone/simulate.
- `client/stages/17-loop-multiplayer.js` — `sendChat` strict look-ray target
  regex includes `...|mission|campaign|walkto`. Slice1b live collision feed:
  `navObstacleTriple`, `syncNavObstaclesNow` (automatic shortly after welcome,
  0.5 s signature check in update, forced before `/walkto`), chunks v1
  `nav:obstacles`; captures original cabin type4 collider identities
  (`navBaseColliders`) at first welcome and resets `navSyncSig` each welcome;
  `stats.navSync`/`navSyncCount`. `04-collision-world.js` exposes the live
  `colliders` array it reads; add/removeCollider there remains the canonical
  mutation path.
- `dbg/` — 42 `*_unit.js` probes (newest `nav_obstacles_unit.js` 11/11 and
  `terrain_navigation_unit.js` 11/11; plus base_blueprints_unit36, Phase7
  mission13/campaign13/defense6) + `task*` browser/required suites + basegen
  browser/walk probes + **`nav_obstacles_browser.js`** real-Edge live dynamic
  tree spawn/replan/vitals probe + screenshots. `.qwen/run-probes.ps1`.
- `todo-progress.md` — append-only ledger; last entries cover basegen merge
  (`dadf700`), navigation slice1 (`a82a58c`/`e521fd3`) and now navigation
  slice1b dynamic obstacles+vitals (`f7f18ea`/`138138e`, fix `4a5c6cc`/
  `aef3671`) with full38-probe totals and real-browser verification.
- `BOT_WORK_HANDOFF.md` — this file. `AI_AGENT_HANDOFF.md` — original design +
  roadmap (older status text only; use this handoff).

## 9. Suggested first moves for the next agent

1. `git status`, `git log --oneline -12`, skim the last ledger entry and README
   `Navigation slice 1 — whole-island terrain walking, dynamic collision
   avoidance, bot vitals + /walkto` (plus §6.1 above). Confirm `aef3671` is on
   master and basegen `dadf700` still is.
2. Run `node dbg/terrain_navigation_unit.js`, `node dbg/nav_obstacles_unit.js`
   (both11/11) and `node dbg/nav_obstacles_browser.js` (real Edge, exit0/
   LIVE_BROWSER_OK true); re-run the full38-probe sweep from clean master.
   Remember port8021/user-server rule §2; confirm required163/163, terrain11,
   nav_obstacles11, basegen36 and other totals. The user will manually test
   `/spawnbot`, `/walkto`, `/spawntree` mid-walk, `/navstatus` Needs values.
   In normal browser with a synced catalog the reply must say Static collision
   avoidance ON; only no-catalog raw probes fall back to terrain-only.
3. Continue the navigation plan in §6.1 — do NOT jump to Phase8/economy.
   Next technical slice: **real constructed `NavWorld` structures** (NOT
   more scenery catalog tweaks; trees/nodes/logs/rocks already update live).
   Start by reading
   real descriptors in `world.builds` (`foundation_sq/tri`: `d.poly`, `d.top`,
   `d.bottom`; `wall/wall_window/wall_doorway`: `d.mid/base/top/yaw/poly/fid/
   edge`; floors/roofs/stairs as produced by base-blueprints.js) and
   `world.deployables` (`door` data x/z/base/yaw/halfWidth/open/lock; chest/
   furnace footprints). Decide a tiled/layered representation that can be
   incrementally rebaked; the current 8 m static terrain graph cannot
   represent narrow doorway clearance or multi-storey floors as-is. Write a
   geometry-in/navigation-out unit fixture first (wall blocks path, opening
   lets through, removed wall reopens, foundation/floor height correct,
   `/basegen hut/townhouse` uses actual records) before changing `/walkto`
   movement. Then doors + action state machine, then integrate workers/tactics.
4. Keep user's workflow: every slice needs visible in-game entry point
   (`start-server.bat`, join, type command), focused probe, docs, branch→merge→
   full sweep branch+merged→push→ledger, clean worktree/no agent server.
   For nav testing user spawns with `/spawnbot`, aims, types `/walkto` or
   `/walkto <botId> <x> <z>`, watches `/navstatus`.
