# Dust bot work — current handoff for the next agent

**As of:** 2026-12-21, based on `master` `e6daecf`; this handoff and the README/AI_AGENT_HANDOFF pointers were added in the next docs commit (that commit is the then-current `master` = `origin/master`; working tree clean at handoff time).
Project: `C:\Users\Osman\Documents\deepseek-harness\default-workspace\qwen4-local\test_qwen_proj`.

This file is the **current-state** handoff. The older design document
[`AI_AGENT_HANDOFF.md`](AI_AGENT_HANDOFF.md) still holds the original design,
roadmap and done-when criteria (see its §6 Roadmap); its top status lines were
stale and now point here. `README.md` and `server/README.md` are the docs of
record for every implemented slice; `todo-progress.md` is the append-only
ledger with the commit, probe and result of every slice.

---

## 1. Short answer: where are we?

**Roadmap: Phases 1–6 are implemented; Phases 7 and 8 are NOT started (design
only). So 2 of 8 roadmap phases remain.**

| Phase | State | One-line scope |
|---|---|---|
| 1 Bot actors | done | server bots, replication, targets, persistence |
| 2 Actions/rules | done | authoritative gather/craft/transfer/build/furnace/gun/bow actions |
| 3 Navigation | done | navmesh/polygon A*/steering, small-arena slice |
| 4 World view + WorkerRunner | done | perception, script runner, interrupt/resume |
| 5 JobBoard / BaseManager / production | **done to acceptance scope** | bills, recipes, smelt/craft, build orders, gathers, reservations, multi-container, raid package. See §4 for remaining polish limits. |
| 6 Tactical combat | **done to documented gaps closed** | perception, orders, roles, formations, suppression, flanking, callouts, flinch, bow, patrols, chat commands. See §5 for caveats. |
| 7 Mission controller + first real raid | **not started** | campaign state/raid phases, defenders, both factions autonomous. See §6. |
| 8 Hardening + tuning lab | **not started** | persistence/resume, perf/LOD, seeded sim/metrics, soak/replay, spectator UI. See §7. |

Goal tool state: the Phase 5/6 completion goal was marked **complete** after
round 16. Since then two follow-ups landed on master: in-game showcase chat
commands (`c5cbf37`) and a `/tactics` demo-pacing fix (`68f0d0d`). The final
verification run on master was **32 probes green, required suite 163/163**.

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
| In-game commands | `showcase_commands_unit.js` 11/11, `chat_commands_unit.js` 17/17, `work_command_unit.js` 11/11, `squad_commands_unit.js` 7/7 |
| Core runtime | `agents_unit.js` 28, `actions_unit.js` 60, `worker_unit.js` 31, `jobs_unit.js` 14 |
| Phase 5 production | `raid_package_unit.js` 5, `multi_container_unit.js` 6, `cross_container_unit.js` 4, `slot_reservation_unit.js` 3, `bill_dependency_unit.js` 3, `smelt_bill_unit.js` 10, `craft_bill_unit.js` 10, `bill_gather_unit.js` 6, `wood_source_unit.js` 4, `build_order_unit.js` 4, `furnace_reservation_unit.js` 3 |
| Phase 5/planner older | `production_unit.js` 8, `production_execution_unit.js` 1, `furnace_execution_unit.js` 1 |
| Phase 6 tactics | `tactics_unit.js` 15, `tactics_fire_discipline_unit.js` 9, `tactics_formation_unit.js` 5, `tactics_callout_help_unit.js` 4, `tactics_bow_unit.js` 5, `tactics_patrol_unit.js` 6, `tactics_flanking_unit.js` 3, `tactics_suppression_unit.js` 2, `tactics_balance_unit.js` 7 |
| Breach (PASS lines, not a single n/n) | `breach_unit.js` (4 PASS lines), `breach_tactics_unit.js` (8 PASS lines) |
| Older (not in the per-round sweep) | `navigation_unit.js`, `persistence_unit.js`, `world_view_unit.js` — `world_view_unit.js` has a known pre-existing flake (its export-equality check includes `savedAt: new Date().toISOString()`, may fail when the millisecond ticks); it passed 22/22 in some runs |

The full sweep used in recent rounds (32 probes, all green on branch and
merged primary; run it again before declaring a slice done):

```powershell
.\.qwen\run-probes.ps1 -Probes 'dbg/task1_hq_metal.js','dbg/task2_item_models.js','dbg/task3_furnace.js','dbg/task13_multiplayer.js','dbg/showcase_commands_unit.js','dbg/chat_commands_unit.js','dbg/work_command_unit.js','dbg/squad_commands_unit.js','dbg/agents_unit.js','dbg/actions_unit.js','dbg/worker_unit.js','dbg/jobs_unit.js','dbg/tactics_unit.js','dbg/tactics_fire_discipline_unit.js','dbg/tactics_formation_unit.js','dbg/tactics_callout_help_unit.js','dbg/tactics_bow_unit.js','dbg/tactics_patrol_unit.js','dbg/tactics_flanking_unit.js','dbg/tactics_suppression_unit.js','dbg/tactics_balance_unit.js','dbg/raid_package_unit.js','dbg/multi_container_unit.js','dbg/cross_container_unit.js','dbg/slot_reservation_unit.js','dbg/bill_dependency_unit.js','dbg/smelt_bill_unit.js','dbg/craft_bill_unit.js','dbg/bill_gather_unit.js','dbg/wood_source_unit.js','dbg/build_order_unit.js','dbg/furnace_reservation_unit.js' -Tag 'full'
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
`/spawnnode`, `/spawntree`, `/spawnhemp`, `/work`, `/tactics`, `/base`.

| Command | What it starts |
|---|---|
| `/tactics` (default rifle) | Enables the real TacticalRuntime, builds/reuses local real-terrain nav arena, spawns 4 real registered fighters: Blue `Rifle Leader` (leader) + `Flanker` (role flanker) vs Red `Red Leader` + `Red Wing`, all with rifle + 64 `rifle_bullets`, 12 m apart, demo HP 200, aim error 10 deg. Watchable ~30–40 s skirmish (first death ~30 s). Follow-ups: `/squad blue hold|attack|retreat`, `/formation blue wedge 2`, `/role <botId> flanker`. |
| `/tactics bow` | Blue `Archer` (bow + 24 arrows, leader) + `Guard` (rifle follower) vs Red `Red Scout` (rifle leader), 10 m apart, 6 deg aim error, ~16 s. |
| `/tactics patrol` | Blue `Patrol Leader` + `Patrol Wing` walking a looping 4-point patrol with real navigation (no opponents until `/tactics rifle`). |
| `/base` (default quick) | Real yard where you look: foundation_sq + 48-slot chest (wood20) + furnace deployable via normal broadcasts, 1 `Base Worker`, bill build_plan x1; worker withdraws wood → 5 s craft → deposits build_plan1 (~10–20 s). |
| `/base raid` | 2 `Base Worker`s, chest sulfur_ore100/wood400/metal10, furnace; bills `gunpowder-bill` x5 → `ammo-bill` (rifle_ammo x1) with `after: ['gunpowder-bill']`; real smelt/burn/craft then rifle_bullets3. Takes ~6.4 min real time; final chest rifle_bullets3 + wood211 + charcoal1. |
| `/squad`, `/formation`, `/role` | Work on a tactics-enabled room (i.e. after `/tactics`). |
| `/help` | Lists every command incl. the above. |

Slash commands are handled in `server/commands.js` `handleChatCommand` (route →
`tacticsDemoCommand` / `baseDemoCommand`). Other existing commands: `/spawnbot
[name]`, `/work [name]`, `/spawnnode`, `/spawntree`, `/spawnhemp`, `/give`,
`/day`, `/night`, `/noclip`, `/kickbots`.

Arena sharing gotcha: `/tactics` & `/base` reuse an existing nav arena only if
the aimed point is inside it (`ensureShowcaseNavigation`, reads
`nav.mesh.bounds`). `/work` itself refuses if any custom arena exists, so in one
room run `/work` first, or use a fresh room (`?room=name`). `/tactics` / `/base`
provision sandbox fixtures/stock through ordinary world maps + broadcasts;
bots/workers/furnace are real. The tuned `/tactics` HP/aim error are applied
only to those demo bots (set before register; `register` accepts `aimErrorDeg`).

Recent showcase docs: README "Chat commands" → "Bot showcase commands
(`/tactics`, `/base`)" and Phase 6 status bullet; server README commands row.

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
`server/commands.js` (squad/tactics commands), `dbg/tactics_*.js`,
`dbg/showcase_commands_unit.js`.

---

## 6. What Phase 7 still needs (NOT started)

From `AI_AGENT_HANDOFF.md` §6 "Phase 7 — Mission controller and the first real
raid" (done when two bases starting from tools only independently gather,
build, craft a raid package, and one launches a real raid with no human writing
jobs):

- Campaign state `Raid Red base` with strike-package requirement.
- BaseManager readiness check against actual stock.
- Mission phases: equip from real chests → staging → travel → breach → assault
  → loot → withdraw/return; scouting if target location unknown.
- Defending squad interrupts jobs and receives defense orders.
- Failure paths: deaths drop physical items, invalidate jobs/reservations;
  manager rebuilds or campaign aborts.
- Run both factions autonomously in one test room with mirrored starting
  conditions; observer/spectator hook.

No mission/campaign controller code exists yet. Next natural slice: a pure
mission state machine + a BaseManager readiness check + a focused probe, then
the in-game showcase command (the user expects one) — e.g. a `/mission` or
`/raid` demo.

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
  (`baseManagers` + `tactics` integrated), WorldView instance.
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
  aggregations, reservations, `_dispatch`, `_monitor`, `_jobFailed`.
- `server/agents/tactics.js` — TacticalRuntime, SquadBlackboard.
- `server/room.js` — Room + APIs: `enableTactics`, `registerFighter`,
  `fighterState`, `setSquadOrder`, `squadSnapshot`, `enableNavigation`,
  `createBaseManager`, `getBaseManager`, `botRunScript`, `spawnBot`, etc.
- `server/commands.js` — all slash commands (`handleChatCommand`), including
  showcase `tacticsDemoCommand` / `baseDemoCommand`.
- `server/furnace.js` — furnace state/normalize/clone/simulation.
- `client/stages/17-loop-multiplayer.js` — `sendChat` (strict look-ray `target`
  for `/tactics` and `/base` too).
- `dbg/` — 36 `*_unit.js` probes + `task*` browser/required suites +
  `agents_demo_spawn.png` etc. `run-probes.ps1` under `.qwen/`.
- `todo-progress.md` — ledger of every slice (commit hashes, probe totals,
  verification on branch and merged primary, scope/risks). The last entries
  cover: showcase commands, tactical balance, slot reservations, bill
  dependency chains, patrols, flanking, suppression, bow, squad commands.
- `BOT_WORK_HANDOFF.md` — this file. `AI_AGENT_HANDOFF.md` — original design
  doc + roadmap.

## 9. Suggested first moves for the next agent

1. `git status`, `git log --oneline -8`, skim the last ~5 sections of
   `todo-progress.md` and the README "Phase 6 status" / "Still not full Phase 5"
   paragraphs.
2. Re-run the required suite (or full sweep) from a clean master to confirm the
   163/163 baseline. Remember the port-8021/user-server rule in §2.
3. Pick the next slice. Likely Phase 7 "Mission controller + first real raid":
   start with campaign state + readiness check against real chest stock +
   mission phases, one focused probe, one in-game chat command, docs, branch →
   merge → verify → ledger flow. Alternatively close one of the Phase 5 polish
   limits (per-stage subjobs, furnace slot-level reservations, pack/ground
   sourcing).
4. Keep the user's workflow in mind: after each slice they want to start the
   server from `start-server.bat`, join, type a chat command, and see the new
   bot capability. Update `/help`, README and verify the client payload path
   when adding a command.
