# Dust bot work — current handoff for the next agent

**As of:** 2026-12-21, after Phase 7 completed. Feature commit `10e5bec` was merged into `master` as `812060d` (pushed); this ledger/handoff update is the following docs commit (then-current `master` = `origin/master`; working tree clean at handoff time). Previous slices: first mission controller `b820aef` / merge `3da4508`, docs `df80014`; previous handoff `164239c`.
Project: `C:\Users\Osman\Documents\deepseek-harness\default-workspace\qwen4-local\test_qwen_proj`.

This file is the **current-state** handoff. The older design document
[`AI_AGENT_HANDOFF.md`](AI_AGENT_HANDOFF.md) still holds the original design,
roadmap and done-when criteria (see its §6 Roadmap); its top status lines were
stale and now point here. `README.md` and `server/README.md` are the docs of
record for every implemented slice; `todo-progress.md` is the append-only
ledger with the commit, probe and result of every slice.

---

## 1. Short answer: where are we?

**Roadmap: Phases 1–7 are implemented and probe-verified. Phase 8 (hardening +
tuning lab) is NOT started. So only Phase 8 remains.**

| Phase | State | One-line scope |
|---|---|---|
| 1 Bot actors | done | server bots, replication, targets, persistence |
| 2 Actions/rules | done | authoritative gather/craft/transfer/build/furnace/gun/bow actions |
| 3 Navigation | done | navmesh/polygon A*/steering, small-arena slice |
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

The user's workflow requirement (important): after each phase/slice they run
`start-server.bat`, join `http://localhost:8021/`, and check the bots in the
real game. **Every slice therefore also needs an in-game chat command that
starts the bots and demonstrates the new capability.** Existing playable
commands: `/tactics`, `/base`, `/mission`, `/campaign`. A slice that only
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
| **Phase 7 mission/defense (new)** | `mission_unit.js` 13/13 (walled C4 `/mission` slice), `campaign_unit.js` 13/13 (autonomous `/campaign` acceptance + scouting + death-drop/recovery checks), `tactics_defense_unit.js` 6/6 (visible-threat defense order, craft interrupt/refund, same-run resume, hold respected) |
| In-game commands | `showcase_commands_unit.js` 11/11, `chat_commands_unit.js` 17/17, `work_command_unit.js` 11/11, `squad_commands_unit.js` 7/7 |
| Core runtime | `agents_unit.js` 28, `actions_unit.js` 60, `worker_unit.js` 31, `jobs_unit.js` 14 |
| Phase 5 production | `raid_package_unit.js` 5, `multi_container_unit.js` 6, `cross_container_unit.js` 4, `slot_reservation_unit.js` 3, `bill_dependency_unit.js` 3, `smelt_bill_unit.js` 10, `craft_bill_unit.js` 10, `bill_gather_unit.js` 6, `wood_source_unit.js` 4, `build_order_unit.js` 4, `furnace_reservation_unit.js` 3 |
| Phase 5/planner older | `production_unit.js` 8, `production_execution_unit.js` 1, `furnace_execution_unit.js` 1 |
| Phase 6 tactics | `tactics_unit.js` 15, `tactics_fire_discipline_unit.js` 9, `tactics_formation_unit.js` 5, `tactics_callout_help_unit.js` 4, `tactics_bow_unit.js` 5, `tactics_patrol_unit.js` 6, `tactics_flanking_unit.js` 3, `tactics_suppression_unit.js` 2, `tactics_balance_unit.js` 7 |
| Breach (PASS lines, not a single n/n) | `breach_unit.js` 4 PASS lines, `breach_tactics_unit.js` 8 PASS lines (both rerun green after Phase 7 changes) |
| Older (not in the per-round sweep) | `navigation_unit.js`, `persistence_unit.js`, `world_view_unit.js` — `world_view_unit.js` has a known pre-existing flake (export-equality includes `savedAt: new Date().toISOString()`); it passed 22/22 in some runs |

The full sweep used for the Phase 7 completion (35 probes, all green on branch
and merged primary; run it again before declaring a slice done):

```powershell
.\.qwen\run-probes.ps1 -Probes 'dbg/task1_hq_metal.js','dbg/task2_item_models.js','dbg/task3_furnace.js','dbg/task13_multiplayer.js','dbg/mission_unit.js','dbg/campaign_unit.js','dbg/tactics_defense_unit.js','dbg/showcase_commands_unit.js','dbg/chat_commands_unit.js','dbg/work_command_unit.js','dbg/squad_commands_unit.js','dbg/agents_unit.js','dbg/actions_unit.js','dbg/worker_unit.js','dbg/jobs_unit.js','dbg/tactics_unit.js','dbg/tactics_fire_discipline_unit.js','dbg/tactics_formation_unit.js','dbg/tactics_callout_help_unit.js','dbg/tactics_bow_unit.js','dbg/tactics_patrol_unit.js','dbg/tactics_flanking_unit.js','dbg/tactics_suppression_unit.js','dbg/tactics_balance_unit.js','dbg/raid_package_unit.js','dbg/multi_container_unit.js','dbg/cross_container_unit.js','dbg/slot_reservation_unit.js','dbg/bill_dependency_unit.js','dbg/smelt_bill_unit.js','dbg/craft_bill_unit.js','dbg/bill_gather_unit.js','dbg/wood_source_unit.js','dbg/build_order_unit.js','dbg/furnace_reservation_unit.js' -Tag 'full'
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
  `missions` tick → bots; `tactics` observe/tickBot), WorldView; `remove(id,
  {dropItems,cause})`; `restoreState` resets derived missions/defenses.
- `server/agents/actions.js` — authoritative timed actions (gather, craft,
  transfer/deposit/withdraw, build/place, furnace, bow/gun, plantC4...).
- `shared/game-rules.js` — items, 13 CRAFT_RECIPES, GUN_SPECS, yields.
- `server/config.js` — stack sizes, chest grids, furnace constants, damage.
- `server/agents/navigation.js` — navmesh/pathfinding (`nav.mesh.bounds`).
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
  `spawnBot`, **`removeBot(id, options)`**, **`dropBotLoot(rec)`**, etc.
- `server/commands.js` — all slash commands incl. `tacticsDemoCommand`,
  `baseDemoCommand`, `missionDemoCommand`, **`campaignDemoCommand`**.
- `server/furnace.js` — deterministic furnace normalize/clone/simulate.
- `client/stages/17-loop-multiplayer.js` — `sendChat` strict look-ray target
  regex includes `mission|campaign`.
- `dbg/` — 39 `*_unit.js` probes (new Phase7: mission_unit 13, campaign_unit
  13, tactics_defense_unit 6) + `task*` browser/required suites + screenshots.
  `.qwen/run-probes.ps1`.
- `todo-progress.md` — append-only ledger; last entry covers Phase 7
  completion (`10e5bec`, merge `812060d`) with full verification totals.
- `BOT_WORK_HANDOFF.md` — this file. `AI_AGENT_HANDOFF.md` — original design +
  roadmap (older status text only; use this handoff).

## 9. Suggested first moves for the next agent

1. `git status`, `git log --oneline -8`, skim the last ledger entry and README
   `Phase 7 — mission controller and autonomous first raid (done)` / `Phase 7
   status — DONE` section.
2. Re-run the full 35-probe sweep (or at least `campaign_unit.js`,
   `tactics_defense_unit.js`, `mission_unit.js` + required suite) from clean
   master. Remember the port-8021/user-server rule §2. Confirm required
   163/163 and new totals 13/13, 6/6, 13/13.
3. Phase 8 is next (user said "keep going until phase 7 is done"; Phase 7 is
   now done — ask/confirm before starting a new phase if needed). Natural first
   Phase 8 slice: durable persistence/rebuild for Phase 7 campaign facts +
   deterministic fast-forward/event-log/metrics harness for the autonomous
   arms race (record time-to-first-raid, jobs completed/failed, causes of
   death, resource totals; seeded soak/replay), then spectator/debug UI and
   performance/LOD.
4. Keep the user's workflow: every slice needs a visible in-game entry point
   (`start-server.bat`, join, type command), focused probe, docs, branch →
   merge → full sweep on branch and merged primary → push → ledger, clean
   worktree/no agent server. `/campaign` full run is ~16 min; `/campaign
   status` is the live observer surface. `/mission` stays the instant (~42 s)
   walled-C4 showcase.
