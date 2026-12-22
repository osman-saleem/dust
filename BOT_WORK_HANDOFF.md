# Dust bot work — current handoff for the next agent

**As of:** 2026-12-21, after the first Phase 7 slice: feature commit `b820aef`, merged into `master` as `3da4508` (pushed). This handoff/ledger update is the following docs commit (then-current `master` = `origin/master`; working tree clean at handoff time). The previous handoff snapshot was `e6daecf` / docs `164239c`.
Project: `C:\Users\Osman\Documents\deepseek-harness\default-workspace\qwen4-local\test_qwen_proj`.

This file is the **current-state** handoff. The older design document
[`AI_AGENT_HANDOFF.md`](AI_AGENT_HANDOFF.md) still holds the original design,
roadmap and done-when criteria (see its §6 Roadmap); its top status lines were
stale and now point here. `README.md` and `server/README.md` are the docs of
record for every implemented slice; `todo-progress.md` is the append-only
ledger with the commit, probe and result of every slice.

---

## 1. Short answer: where are we?

**Roadmap: Phases 1–6 are implemented. Phase 7 is IN PROGRESS: its first
mission-controller slice is implemented and verified, but the full Phase 7
done-when is NOT met yet. Phase 8 is NOT started.** So the remaining work is
the rest of Phase 7 plus Phase 8.

| Phase | State | One-line scope |
|---|---|---|
| 1 Bot actors | done | server bots, replication, targets, persistence |
| 2 Actions/rules | done | authoritative gather/craft/transfer/build/furnace/gun/bow actions |
| 3 Navigation | done | navmesh/polygon A*/steering, small-arena slice |
| 4 World view + WorkerRunner | done | perception, script runner, interrupt/resume |
| 5 JobBoard / BaseManager / production | **done to acceptance scope** | bills, recipes, smelt/craft, build orders, gathers, reservations, multi-container, raid package. See §4 for remaining polish limits. |
| 6 Tactical combat | **done to documented gaps closed** | perception, orders, roles, formations, suppression, flanking, callouts, flinch, bow, patrols, chat commands. See §5 for caveats. |
| 7 Mission controller + first real raid | **in progress — first slice landed** | campaign state/readiness + `/mission` sandbox raid through equip→…→deposit; both-factions-from-tools-only, autonomous defense and recovery still open. See §6. |
| 8 Hardening + tuning lab | **not started** | persistence/resume, perf/LOD, seeded sim/metrics, soak/replay, spectator UI. See §7. |

Latest verified slice (2026-12-21): `dbg/mission_unit.js` **13/13** and the
**33-probe full sweep green** (including the required suite **163/163**) on
branch `b820aef` and again on merged primary `3da4508`. The previous Phase 5/6
completion goal remains complete; its two follow-ups (showcase commands
`c5cbf37`, `/tactics` pacing `68f0d0d`) are still on master.

The user's workflow requirement (important): after each phase/slice they run
`start-server.bat`, join `http://localhost:8021/`, and check the bots in the
real game. **Every slice therefore also needs an in-game chat command that
starts the bots and demonstrates the new capability** (like `/spawnbot`,
`/work`, and the newer `/tactics` and `/base`). A slice that only exists in
`dbg/` probes is considered incomplete by the user.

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

(Verified this way for the pacing fix on 2026-12-21: all 32 probes passed on
8035 while the user's 8021 server stayed untouched/listening.) The probes and
the runner use the same server-side checks either way. Do not leave temp
runner files or servers behind.

### Focused probes (direct `node dbg/<name>.js`, exit 0 + `ALL PASS n/n`)

| Area | Probes |
|---|---|
| Phase 7 mission controller | `mission_unit.js` 13/13 (readiness gate, all real raid phases, `/mission` validation/status, `breacher_lost` failure) |
| In-game commands | `showcase_commands_unit.js` 11/11, `chat_commands_unit.js` 17/17, `work_command_unit.js` 11/11, `squad_commands_unit.js` 7/7 |
| Core runtime | `agents_unit.js` 28, `actions_unit.js` 60, `worker_unit.js` 31, `jobs_unit.js` 14 |
| Phase 5 production | `raid_package_unit.js` 5, `multi_container_unit.js` 6, `cross_container_unit.js` 4, `slot_reservation_unit.js` 3, `bill_dependency_unit.js` 3, `smelt_bill_unit.js` 10, `craft_bill_unit.js` 10, `bill_gather_unit.js` 6, `wood_source_unit.js` 4, `build_order_unit.js` 4, `furnace_reservation_unit.js` 3 |
| Phase 5/planner older | `production_unit.js` 8, `production_execution_unit.js` 1, `furnace_execution_unit.js` 1 |
| Phase 6 tactics | `tactics_unit.js` 15, `tactics_fire_discipline_unit.js` 9, `tactics_formation_unit.js` 5, `tactics_callout_help_unit.js` 4, `tactics_bow_unit.js` 5, `tactics_patrol_unit.js` 6, `tactics_flanking_unit.js` 3, `tactics_suppression_unit.js` 2, `tactics_balance_unit.js` 7 |
| Breach (PASS lines, not a single n/n) | `breach_unit.js` (4 PASS lines), `breach_tactics_unit.js` (8 PASS lines) |
| Older (not in the per-round sweep) | `navigation_unit.js`, `persistence_unit.js`, `world_view_unit.js` — `world_view_unit.js` has a known pre-existing flake (its export-equality check includes `savedAt: new Date().toISOString()`, may fail when the millisecond ticks); it passed 22/22 in some runs |

The full sweep used in recent rounds (33 probes, all green on branch and
merged primary; run it again before declaring a slice done):

```powershell
.\.qwen\run-probes.ps1 -Probes 'dbg/task1_hq_metal.js','dbg/task2_item_models.js','dbg/task3_furnace.js','dbg/task13_multiplayer.js','dbg/mission_unit.js','dbg/showcase_commands_unit.js','dbg/chat_commands_unit.js','dbg/work_command_unit.js','dbg/squad_commands_unit.js','dbg/agents_unit.js','dbg/actions_unit.js','dbg/worker_unit.js','dbg/jobs_unit.js','dbg/tactics_unit.js','dbg/tactics_fire_discipline_unit.js','dbg/tactics_formation_unit.js','dbg/tactics_callout_help_unit.js','dbg/tactics_bow_unit.js','dbg/tactics_patrol_unit.js','dbg/tactics_flanking_unit.js','dbg/tactics_suppression_unit.js','dbg/tactics_balance_unit.js','dbg/raid_package_unit.js','dbg/multi_container_unit.js','dbg/cross_container_unit.js','dbg/slot_reservation_unit.js','dbg/bill_dependency_unit.js','dbg/smelt_bill_unit.js','dbg/craft_bill_unit.js','dbg/bill_gather_unit.js','dbg/wood_source_unit.js','dbg/build_order_unit.js','dbg/furnace_reservation_unit.js' -Tag 'full'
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

Git on Windows prints harmless `NativeCommandError` noise for `git switch`
("Switched to branch ...") — ignore. `git diff --check` before commits.
`todo-progress.md` is large (append via an edit anchored on the unique last
sentence of the previous entry). README has some pre-existing mojibake in old
sections; edits so far used ASCII anchors around it.

---

## 3. Playable in-game entry points (what the user runs)

`start-server.bat` (or `node server.js`) then open **http://localhost:8021/**.
After pulling a change that touches `client/` **refresh the browser** (Ctrl+F5);
after a server change **restart the .bat**. Press **T**, type a slash command,
Enter. The strict centre-screen ground hit is sent as `payload.target` by
`client/stages/17-loop-multiplayer.js` `sendChat()` for `/spawnbot`,
`/spawnnode`, `/spawntree`, `/spawnhemp`, `/work`, `/tactics`, `/base`,
`/mission`.

| Command | What it starts |
|---|---|
| `/tactics` (default rifle) | Enables the real TacticalRuntime, builds/reuses local real-terrain nav arena, spawns 4 real registered fighters: Blue `Rifle Leader` (leader) + `Flanker` (role flanker) vs Red `Red Leader` + `Red Wing`, all with rifle + 64 `rifle_bullets`, 12 m apart, demo HP 200, aim error 10 deg. Watchable ~30–40 s skirmish (first death ~30 s). Follow-ups: `/squad blue hold|attack|retreat`, `/formation blue wedge 2`, `/role <botId> flanker`. |
| `/tactics bow` | Blue `Archer` (bow + 24 arrows, leader) + `Guard` (rifle follower) vs Red `Red Scout` (rifle leader), 10 m apart, 6 deg aim error, ~16 s. |
| `/tactics patrol` | Blue `Patrol Leader` + `Patrol Wing` walking a looping 4-point patrol with real navigation (no opponents until `/tactics rifle`). |
| `/base` (default quick) | Real yard where you look: foundation_sq + 48-slot chest (wood20) + furnace deployable via normal broadcasts, 1 `Base Worker`, bill build_plan x1; worker withdraws wood → 5 s craft → deposits build_plan1 (~10–20 s). |
| `/base raid` | 2 `Base Worker`s, chest sulfur_ore100/wood400/metal10, furnace; bills `gunpowder-bill` x5 → `ammo-bill` (rifle_ammo x1) with `after: ['gunpowder-bill']`; real smelt/burn/craft then rifle_bullets3. Takes ~6.4 min real time; final chest rifle_bullets3 + wood211 + charcoal1. |
| `/mission` / `/mission status` | Phase 7 first-slice showcase; use a fresh room (`?room=...`). At the look point: real blue yard + chest holding the authored strike package (rifle x2, rifle_bullets x24, c4 x2); Blue `Raid Leader` + `Raid Breacher` start empty-handed; Red `Red Guard` + `Red Watch` (registered red TacticalRuntime squad) defend a real 3 m wall with red loot chest (high_quality_metal5 + metal20). Real BaseManager readiness gates `preparing`; then bots physically withdraw/equip → stage → travel → plant two real C4 (first only damages wall, second destroys) → assault with real gunfire → loot → return → deposit into blue chest → complete (~42 s deterministic tick time). Chat broadcasts a line per phase; `status` prints live phase/alive/wall/failure. Full raid is a provisioned sandbox (not both factions from tools only). |
| `/squad`, `/formation`, `/role` | Work on a tactics-enabled room (i.e. after `/tactics`). |
| `/help` | Lists every command incl. the above. |

Slash commands are handled in `server/commands.js` `handleChatCommand` (route →
`tacticsDemoCommand` / `baseDemoCommand` / `missionDemoCommand`). Other existing commands: `/spawnbot
[name]`, `/work [name]`, `/spawnnode`, `/spawntree`, `/spawnhemp`, `/give`,
`/day`, `/night`, `/noclip`, `/kickbots`.

Arena sharing gotcha: `/tactics` & `/base` reuse an existing nav arena only if
the aimed point is inside it (`ensureShowcaseNavigation`, reads
`nav.mesh.bounds`). `/mission` additionally needs the whole two-base layout
(about 20 m around the aim point) inside the arena, refuses an existing
mission/tactical demo or too-small arena, and is intended for a fresh room.
`/work` itself refuses if any custom arena exists, so in one room run `/work`
first, or use a fresh room (`?room=name`). `/tactics` / `/base` / `/mission`
provision sandbox fixtures/stock through ordinary world maps + broadcasts;
bots/workers/furnace/wall are real. The tuned `/tactics` HP/aim error are
applied only to those demo bots (set before register; `register` accepts
`aimErrorDeg`). `/mission` likewise uses showcase-only fighter tuning
(blue hp150/aim3/reaction300; red hp90/aim16/reaction650; both
`retreatHealth: 0`); the mission package numbers are its own authored spec.

Recent showcase docs: README "Chat commands" → "Bot showcase commands
(`/tactics`, `/base`, `/mission`)", the Phase 6 status bullet and the
`Phase 7 — mission controller and first raid slice` section; server README
module rows for commands, base-manager, tactics, room and `missions.js`.

---

## 4. Phase 5 — implemented vs. remaining limits

Implemented and probe-verified (details in README ~line 1899–2400 and
`todo-progress.md`):

- `JobBoard` (jobs, priorities, deps, leases, exclusive reservations).
- Pure `ProductionPlanner` recipe expansion (craft/furnace/smelt/fuel/charcoal
  coproduct) — `server/agents/production.js`.
- BaseManager bills (`plan.bills`: recipeId, count, containerUid/containerUids,
  furnaceUid, `after: [billIds]`), stock replenish, failures/re-plan,
  `manager:bill_*` records, `stats`.
- Real bill execution via WorkerRunner `craft_bill` scripts: withdraw → load
  furnace fuel/ore → operate → waitFurnace → unload → deposit; real timed
  craft; smelt (sulfur/metal) + burn charcoal; charcoal coproduct credit;
  `smelt_too_large` guard.
- Raw-need gather subjobs with JobBoard deps: ore/stone nodes (`sources`),
  tree/wood sources (`treeSources`/`sources` with treeIndex) via `chopTree`.
- Build orders (`plan.builds`): authored foundation/wall/deploy blueprints →
  `build` + `place` WorkerRunner steps (build actions do NOT consume materials;
  no auto-placement; no dependency on bill that crafts furnace).
- Reservations: `craft_container` (whole chest excl.), `furnace_use` (whole
  furnace excl.), `chest_slots` (output slot reservation enforced in
  `_tickDeposit` with `reserved_slots`; owner job exempt via runId), resource/
  tree reservations, TTL renew.
- Multi-container sourcing: `containerUids` candidate ranking (executable stock
  > sourceable raw needs > blocked; authored order ties; `containers_busy` gap).
- Cross-container aggregation (if no single free candidate executable): sum
  free candidates stock, per-script split withdrawals (`aggregateContainers`),
  primary = first free candidate, outputs deposit there. Only when aggregate
  plan is fully executable with no raw needs.
- Two-worker end-to-end raid package proven for **rifle bullets** (raw nodes +
  tree → real furnace → gunpowder → rifle_ammo → bullets) with physical
  conservation and theft recovery (`raid_package_unit.js` 5/5). C4/9mm same
  mechanisms at larger scale but not run end-to-end.
- In-game `/base [quick|raid]` showcase.

**Still not full Phase 5 (README "Still not full Phase 5" paragraph; do not
claim these are done):**

- One bill's own smelt/burn/craft stages still run as ONE ordered job script —
  no auto-generated per-stage dependency subjobs (bill-level `after` chains do
  exist).
- No fine-grained furnace ore/fuel-slot reservations or item-quantity
  reservations (furnace held exclusively via `furnace_use`; chest output slots
  now `chest_slots` only).
- No pack / ground-pile sourcing; cross-container aggregation only covers free
  candidate chests, only fully-executable aggregate live stock (raw-need
  aggregation with gather subjobs is not combined).
- Build orders: authored coordinates only, no dependency on the bill that
  crafts the furnace, no reservations, build actions do not consume materials.
- Raw subjobs: only configured ore/stone nodes + explicit tree sources; no
  hemp/cloth/log harvesting plan, no automatic tree discovery.
- A smelt op is limited to one ore stack (<= MAX_STACK ore, <= furnace fuel cap
  wood); larger plans report `smelt_too_large`.
- C4/9mm raid package not run end-to-end (rifle bullets is).

Key files: `server/agents/jobs.js`, `production.js`, `base-manager.js`,
`worker.js`, `actions.js`; `server/furnace.js`; `server/commands.js` base demo.

---

## 5. Phase 6 — implemented vs. caveats

All previously listed Phase 6 gaps were closed and documented (README Phase 6
sections ~2395–2625):

- `TacticalRuntime` (`server/agents/tactics.js`): perception via WorldView,
  squad blackboard contacts/call-outs + expiry, reaction delay/aim error,
  attack/hold/retreat/breach orders, cover query & take cover, low-health
  retreat, incoming-damage interrupt/resume of worker jobs, `breach` order +
  plant C4.
- Reserve-ammo reloads (rifle/uzi), dry reload → `out_of_ammo`, flinch scales
  aim error; `stats` counters.
- Roles (leader/follower/flanker), opt-in formations (line/column/wedge),
  `/squad [squadId] <attack|hold|retreat>`, `/formation`, `/role` chat commands.
- Call-out-driven help movement (`calloutStop`), advance/search patrols
  (`setPatrol`/`clearPatrol`, `searchIndex`, `searchMoves`).
- Flanker role: one real nav flank approach per target (6 m side / 2 m short),
  then fires; `flankMoves`, resets with threat memory.
- Suppression: missed gun shot passing within `suppressRadius` 2.2 m of another
  registered fighter sets `suppressedUntil = now + suppressMs` (1400), its aim
  error scales by at least `suppressErrorScale` 1.6; `stats.suppressions`.
- Bow fighters: register accepts `bow` (mag 1, ammoId arrow), `aimBowAt` +
  real `botFireArrow`, 900 ms `bowReloadMs` nock consumes physical inventory
  `arrow`; ends `out_of_ammo` when dry.
- Balance: `balanceSnapshot()` (TTK baseline per weapon for 100 hp) and
  `setTuning(patch)` (clamped defaults for FUTURE registrations; returns count;
  records `tactic:tuning`).
- In-game `/tactics [rifle|bow|patrol]` + pacing tune (see §3).
- Breach-order armed wait (Phase 7 small tactics fix): while an existing armed
  drop targets the ordered build/door and its fuse is still counting down,
  `tickBot` reports `breach_armed` and does not start another `plantC4` run.
  After detonation the next tick starts a fresh plant if the wall survived
  (`C4_BUILD_DAMAGE` 2). Existing `breach_tactics_unit.js` stays 8/8.

Caveats / limits to keep in mind:

- No dedicated tactical HUD/spectator UI (chat replies + worker cards only).
- Bow hit statistics are not tracked (shot/nock counters only).
- Suppression is triggered only by missed GUN shots from registered fighters
  (`_aimAndFire`), not arrows/player fire/hits; it scales aim error only (not
  reaction/fire rate/movement); team/friendly check is NOT done (any other
  registered fighter can be suppressed). Direct hits use flinch, not
  suppression.
- Flanking is one authored lateral point per target, not continuous
  repositioning; no walkable route → fights from where it stands.
- Patrol route is per-squad authored waypoints; members move independently
  along the same points; hold doesn't cancel an in-flight nav leg.
- Balance "tuning" is an API + analytical TTK baseline, not a simulated
  win-rate study.
- Cover only triggers where real world cover surfaces exist (open-field
  `/tactics` shows no cover moves).
- Tactical demo pacing: `/tactics` rifle now 12 m apart, demo HP 200, aim
  error 10° (probe asserts); bow 10 m / 6°; patrol unchanged. Before tune:
  first death 0.95 s / resolved 3.1 s; after: first death ~30.2 s / resolved
  ~34.5 s. These are showcase-only tweaks.
- Deterministic simulation; test fixtures use faked `Date.now` and
  `room.agents.tick(fake, dt)`/`room.tick()` loops.

Key files: `server/agents/tactics.js`, `server/room.js` (tactics hooks),
`server/commands.js` (squad/tactics commands), `server/agents/missions.js`
(mission controller), `dbg/tactics_*.js`, `dbg/showcase_commands_unit.js`.

---

## 6. Phase 7 — IN PROGRESS (first slice landed, full phase NOT done)

Original done-when (from `AI_AGENT_HANDOFF.md` §6 "Phase 7 — Mission controller
and the first real raid"): two bases starting from tools only independently
gather, build, craft a raid package, and one launches a real raid with no
human writing jobs.

**Landed in `b820aef` (merge `3da4508`, verified 33/33 probes):**

- `server/agents/missions.js`: `MissionRuntime` + `MissionController`, lazily
  enabled at `runtime.missions` / `room.enableMissions()`. `room.createMission
  (def)` returns the controller; `room.getMission(id)` and
  `room.listMissions()` return detached snapshots. Campaign record carries
  name/campaign/team/squad, strike-package items, real source chest, objective
  wall/loot chest/defender ids/loot, status, `failureReason`/`failureDetail`,
  `phase`, append-only `history`, and `onPhase` observer callback.
- `MISSION_TRANSITIONS` validates
  `preparing -> equipping -> staging -> travel -> breach -> assault -> loot ->
  returning -> depositing -> complete`, with `failed` reachable from every live
  phase. `runtime.record('mission:phase'...)`, `mission:created`,
  `mission:equipped`, `mission:breach_order`, `mission:assault`,
  `mission:objective_secured`, `mission:looted`, `mission:complete`,
  `mission:failed` events exist for observers.
- `BaseManager.readiness(requirements, options?)` in `base-manager.js`: live
  detached report `{ready, checkedAt, containers, items:[{itemId,want,have,
  missing}], missing}` from actual chest slots; accepts `[{itemId,count}]`,
  `{itemId:count}` or `{items:[...]}`; default containers = unique plan target
  UIDs + bill `containerUid`/`containerUids`; override with
  `options.containerUids`. No reservations/mutations.
- All requested mission phases are exercised by `/mission` with real bots:
  `preparing` polls readiness; `equipping` uses WorkerRunner withdrawals/equip
  steps and registers the squad only after real inventory verification;
  `staging`/`travel` use real `goto` navigation; `breach` gives the breacher a
  real tactical breach order and plants two real C4 sequentially (first
  explosion `c4Damage 1`, wall survives; second destroys it);
  `assault` issues attack orders; `loot` withdraws from the real red chest;
  `returning` navigates home; `depositing` uses real deposit steps and
  `complete` requires the blue chest to hold the loot.
- Failure path: `_fail` sets terminal `failed`, reason/detail, cancels only
  mission-started WorkerRunner scripts, holds living squad members. Covered:
  squad member lost, missing package at equip time, breacher lost (F1),
  looter lost, failed scripts, missing loot/chest, phase timeout. Missing real
  stock in `preparing` just keeps waiting and rechecks.
- `/mission [status]` in-game command + strict look-ray target regex (client
  `sendChat`), `/help` entry, README/server README docs, `dbg/mission_unit.js`
  13/13. `/mission` provisions three real foundations, a real wall on the aim
  point, blue package chest (rifle2, rifle_bullets24, c4 2), red loot chest
  (high_quality_metal5, metal20), empty-handed blue Raid Leader/Raid Breacher
  and registered red Red Guard/Red Watch (rifle+64 bullets, hp90/aim16/
  reaction650). Blue uses hp150/aim3/reaction300; both sides
  `retreatHealth: 0` for the showcase. Normal tick run: 839 x 50 ms (~42 s
  simulated), both blue alive at 150 hp, red both dead, tactics stats 78
  shots / 10 hits, final blue chest exactly high_quality_metal5 + metal20;
  red chest empty; exactly 2 `c4:explode` broadcasts (destroyed false then
  true).

**Still NOT done for full Phase 7:**

- Both factions starting from tools only and independently gathering,
  building and crafting their own strike packages. Current `/mission`
  provisions both yards, the full blue strike package, red loot and armed red
  defenders; there is no autonomous Red economy/base build or campaign-driven
  production plan behind the mission yet. Blue's chest package is consumed,
  not produced.
- A general campaign/mission authoring layer beyond this one raid scenario;
  only `Raid Red base` / single wall + loot chest is modeled. There is no
  alternate objective/mission type and no dynamic target selection.
- Scouting / unknown target location (showcase gives the controller the wall
  and loot chest UIDs).
- Defending squad interrupting its own WorkerRunner jobs and receiving
  defense orders. Red defenders are registered TacticalRuntime fighters with
  real guns already on attack; they are not BaseManager workers whose jobs
  get interrupted.
- Recovery beyond terminal failure: existing world rules drop dead bots'
  physical items, but campaign-level item recovery/theft handling, manager
  rebuild or abort-and-replan is NOT implemented. F1 failing on breacher loss
  is the documented failure slice.
- A dedicated observer/spectator UI. Available now: chat phase lines,
  `/mission status`, `room.getMission/listMissions` snapshots, `onPhase`
  callback and the runtime event log (bounded at 200 events; mission history
  in snapshots is not evicted).
- Missions are derived in-memory state only; persistence/restore rebuild is
  Phase 8 work.

Next natural slice options: replace the authored blue stock with a real
production plan that fills/consumes the package from raw materials, then make
Red's base/defenders economic and interruptible; or add failure-drop recovery
and a second mission scenario. Keep `/mission` as the playable demo and extend
it (or add a new command/mode) so the user can still watch the new slice.

## 7. What Phase 8 still needs (NOT started)

From `AI_AGENT_HANDOFF.md` §6 "Phase 8 — Hardening and tuning lab":

- Persist durable bot/faction/base/campaign facts; rebuild derived job board,
  reservations, nav, paths on restore. Bump state schema/migrations.
- Performance: AI tick decoupled/time-sliced, staggered pathfinding, AI LOD for
  distant squads; avoid per-frame A* per bot.
- Deterministic seeded simulation, fast-forward, event logs, metrics
  (time-to-first-raid, jobs completed/failed, deadlocks, causes of death,
  resource totals), automated headless soak tests and replay.
- Spectator/debug UI for tuning.

---

## 8. Where things live (quick map)

- `server/agents/runtime.js` — AgentRuntime, bot records, tick loop
  (`baseManagers` + `tactics` + optional `missions` integrated), WorldView
  instance. `restoreState` resets derived missions.
- `server/agents/actions.js` — authoritative timed actions (gather, craft,
  transfer/deposit/withdraw, build/place, furnace, bow/gun, plantC4...).
- `shared/game-rules.js` — items, recipes (`CRAFT_RECIPES`), GUN_SPECS, etc.
- `server/config.js` — stack sizes, chest grids, furnace constants, damage.
- `server/agents/navigation.js` — navmesh/pathfinding (`nav.mesh.bounds`).
- `server/agents/world-view.js` — perception/visibility queries.
- `server/agents/worker.js` — WorkerRunner steps (`STEP_TYPES`: gather,
  chopTree, withdraw, deposit, loadFurnace, operateFurnace, unloadFurnace,
  waitFurnace, craft action, build, place, etc), `_tickDeposit` (chest_slots).
- `server/agents/jobs.js` — JobBoard (`reserve`, `activeReservations`,
  `renew`, deps, leases).
- `server/agents/production.js` — pure ProductionPlanner.
- `server/agents/base-manager.js` — BaseManager: bills, builds, sources,
  aggregations, reservations, `_dispatch`, `_monitor`, `_jobFailed`,
  `readiness(requirements, options?)` (Phase 7 live-stock gate).
- `server/agents/tactics.js` — TacticalRuntime, SquadBlackboard; breach order
  now waits (`breach_armed`) while an armed charge for the target is ticking.
- `server/agents/missions.js` — MissionRuntime/MissionController, validated
  mission phase state machine, real-stock ready → equip/stage/travel/breach/
  assault/loot/return/deposit orchestration; `onPhase`, snapshots, failure
  cleanup. New in Phase 7 first slice.
- `server/room.js` — Room + APIs: `enableTactics`, `registerFighter`,
  `fighterState`, `setSquadOrder`, `squadSnapshot`, `enableMissions`,
  `createMission`, `getMission`, `listMissions`, `enableNavigation`,
  `createBaseManager`, `getBaseManager`, `botRunScript`, `spawnBot`, etc.
- `server/commands.js` — all slash commands (`handleChatCommand`), including
  showcase `tacticsDemoCommand` / `baseDemoCommand` / `missionDemoCommand`.
- `server/furnace.js` — furnace state/normalize/clone/simulation.
- `client/stages/17-loop-multiplayer.js` — `sendChat` (strict look-ray `target`
  for `/tactics`, `/base` and `/mission` too).
- `dbg/` — 37 `*_unit.js` probes (new `mission_unit.js` 13/13) + `task*`
  browser/required suites +
  `agents_demo_spawn.png` etc. `run-probes.ps1` under `.qwen/`.
- `todo-progress.md` — ledger of every slice (commit hashes, probe totals,
  verification on branch and merged primary, scope/risks). The last entry is
  `Phase 7 progress — campaign mission controller + /mission raid (first
  slice)` with branch `b820aef`, merge `3da4508`, 33-probe sweep results and
  scope/risks.
- `BOT_WORK_HANDOFF.md` — this file. `AI_AGENT_HANDOFF.md` — original design
  doc + roadmap.

## 9. Suggested first moves for the next agent

1. `git status`, `git log --oneline -8`, skim the last entry of
   `todo-progress.md` and the README "Phase 7 — mission controller and first
   raid slice" / "Phase 7 status — first slice only" paragraphs.
2. Re-run the full 33-probe sweep (or at least `mission_unit.js` + required
   suite) from a clean master to confirm current baseline. Remember the
   port-8021/user-server rule in §2. If using the tool's background job mode
   and every probe reports SERVER_START_FAILED, rerun in foreground (the
   runner's listener polling behaved differently inside a background pwsh
   call); the recorded sweeps were foreground.
3. Pick the next Phase 7 slice from the "Still NOT done" list in §6. Natural
   candidates: (a) make Blue's strike package produced by a real BaseManager
   plan from raw materials instead of pre-stocked, keeping the readiness gate
   — this moves toward both factions from tools only; (b) make Red a real
   worker base whose defenders interrupt jobs for defense orders; (c) add
   death-drop/theft recovery and abort/replan. Each needs its own focused
   probe, in-game visibility (extend `/mission` or add a mode/command),
   docs, branch → merge → verify → ledger flow.
4. Keep the user's workflow in mind: after each slice they want to start the
   server from `start-server.bat`, join, type a chat command, and see the new
   bot capability. Update `/help`, README and verify the client payload path
   when adding a command. `/mission` needs a fresh room (`?room=...`) because
   it refuses an existing mission/tactical demo or a too-small nav arena.
