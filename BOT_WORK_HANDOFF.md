# Dust bot work — current handoff for the next agent

**As of:** 2026-12-21, after Phase 7 completed, the base-generation branch was integrated, navigation slice 1/1b landed, and bot hunger/water depletion became visible in `/navstatus`. The basegen merge is `dadf700` (it caught its branch up with `ca349e0`; original feature commits `26b1b12`, `b2fa24c`, `3150f18`). Navigation slice 1 feature `a82a58c` was merged as `e521fd3`; dynamic collision obstacles + bot survival slice 1b feature `f7f18ea` was merged as `138138e`; the navstatus Needs-line follow-up `4a5c6cc` was merged as `aef3671` (all pushed); this ledger/handoff update is the following docs commit (then-current `master` = `origin/master`; working tree clean at handoff time). Previous slices: Phase 7 `10e5bec` / merge `812060d`, first mission controller `b820aef` / merge `3da4508`, docs `df80014` / `f1d3de0`.
Project: `C:\Users\Osman\Documents\deepseek-harness\default-workspace\qwen4-local\test_qwen_proj`.

> **Slice C is on hold (2026-12-23).** Do not start Slice C or later bot work until
> [`BASE_GAME_PREREQUISITES_HANDOFF.md`](BASE_GAME_PREREQUISITES_HANDOFF.md) is
> implemented and verified. The owner requires ordinary base-game features first:
> operator/identity rules and name changes, rock + torch starter kit, stone tools,
> real-model inventory icons, sleeping bags and respawn, Tool Cupboard/build
> authorization, and Hammer pickup of deployables. After that, do the Slice A
> compatibility pass and Slice B retrofit: bots start with rock + torch, craft
> Stone Axe + Stone Pickaxe before bulk gathering, require a Sleeping Bag and
> Tool Cupboard to finish a base, and build a minimum 1×2 footprint (no 1×1 hut
> target/fallback). See `AGENTS.md` section 0 for the standing reuse conventions
> (rendered 3D item icons, shared radial menus, existing models/animations/
> placement/action pipelines).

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

**Plan for turning that foundation into living bots:** read
[`docs/living-bot-plan.md`](docs/living-bot-plan.md). It records what to reuse,
what needs to change and the ordered slices after navigation. In particular,
the old Phase 1–7 "done" labels below mean done to showcase/acceptance scope;
the new plan starts with making WorkerRunner, tactics and missions share the
new navigator instead of extending their arena-only movement.

**Slice A landed (2026-12-22):** `feature/bot-shared-activities` was fast-forward merged on `master` as `e55804c` (implementation `1f07195`, ledger `e55804c`; an initial `git fetch` failed in this session, so the merge was against local `origin/master` `f242914`; the final Slice A+B master was then pushed fast-forward to `origin/master` (`f242914..d702852`)). Required suite and focused probes were rerun on merged primary (163/163 required; activity_slice_unit 9/9, later 7/7; real-Edge activity_slice_browser 3/3). After review the temporary `/actdemo`, `/actstatus`, `/actstop` commands and the dedicated `activity_slice_browser.js` were removed; `activity_slice_unit` now builds the same fixture directly. Read the README "Bot Slice A" section and the Slice A ledger entry.

**Slice B first loop (2026-12-22):** `server/agents/construction.js` now turns a validated generated blueprint into a live construction ledger and real WorkerRunner/JobBoard/ActionRuntime work orders. `shared/game-rules.js` has shared `BUILD_COSTS` and new craft recipes for `door`, `chest` and `small_chest`; `ActionRuntime.build` supports foundations, lower/upper walls, floors, stairs, roofs (slab pieces) with real support/ownership/overlap/cost checks, and `place` accepts doors. A tools-only builder gathers real wood/ore, crafts the plan/chest/furnace/door, smelts metal in the real furnace, delivers physical stock to the site chest and installs every piece. Sites live in `agents.constructions`, reconcile from actual installed UIDs/stock every tick, survive mid-build export/restore, and reopen work when pieces/stock are removed. Temporary progress commands: `/builddemo [style] [seed]`, `/buildstatus [siteId]`, `/buildstop [siteId|all]` (remove after owner review; they sandbox only the generated target/tools/known scene sites, never the base or materials). Verification and honest limits are in README "Bot Slice B" and `todo-progress.md`. Slice C (discovery/survival), D (universal combat), E (adaptive raids), F (variety/hardening) remain open; `/basegen` is still only a free sandbox showcase, never the bot construction path.



**Slice B terrain-parity follow-up (2026-12-22):** a live `/builddemo shed` exposed `bad_ground_fit`; fixed by making `/builddemo` use the same `planBlueprintSite` terrain/obstacle preflight as `/basegen` (4.5 m shared-top relief, deep per-foundation skirts), accepting that shared top authoritatively, avoiding building a foundation/wall/stair through the builder, owner-scoping wall edge ids, backing off failed orders, and persisting/refreshing the known-source catalog for restores. A second real-browser stall after crafting the door was fixed with an in-reach close-range placement fallback when chooseApproach reports unreachable, followed by an authoritative self-push-out (`NavWorld.resolveBody`) from the new door/furniture solid. `construction_b_unit` is now 22/22, the real-Edge Slice B probe is 5/5 after the final fix, and the full unit sweep is 45/45 exit 0; `todo-progress.md` has the live-shed diagnosis, offline recovery evidence and the required-suite port-collision note.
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

## 6.1 Navigation — ACTIVE WORK (slices 1, 1b, 2 landed; integration/perf next)

The user paused feature/economy work and explicitly wants navigation solved
first: a bot must walk properly across the map and in/out of real buildings,
opening/closing real doors and using real stairs. **Phase 8 is on hold until
navigation is good.**

**Agreed slice plan**

1. **DONE — slice 1: map-scale terrain graph + manual in-game `/walkto`**
   (`server/agents/terrain-navigation.js` `TerrainNavigator`/`TerrainWalker`;
   `/spawnbot`, `/walkto`, `/navstatus`).
2. **DONE — slice 1b: live dynamic scenery collision avoidance + walking-bot
   hunger/water** (client `nav:obstacles` catalog → per-room overlay; live
   replans/escapes; `Needs:` in `/navstatus`). Not redone in slice 2.
3. **DONE — slice 2: layered building navigation from real world records.**
   `server/agents/nav-world.js` `NavWorld` reads the live authoritative
   `world.builds` / `world.deployables` only (no base template, no
   `baseBlueprints` metadata dependency) and builds a 0.2 m layered local
   graph per structure cluster: real foundation/floor tops, wall caps, 18
   real stair treads + landing as a quantised ramp, solid walls with real
   doorway/window openings, chest/furnace footprints, closed door panels.
   Level-aware goals, real-height movement on floors/treads, automatic door
   approach → authoritative `open_door` action → cross → close-behind with
   lock authorization/refusal, airlock sequences, structure-revision live
   replans and scenery-overlay composition. `/walkto` gained an optional
   0-based storey argument and aimed-surface level selection; the client
   `/walkto` aim raycasts real rendered build-top meshes (`screenToWalkSurface`)
   and the server accepts any real floor/stair-top height at the target.
4. **NEXT: integration + performance** — WorkerRunner `goto`, patrols,
   tactical movement and missions should use the same map/base navigator;
   remove the old hand-authored arena/gate assumptions; multi-bot door
   lease/queue + busy/teammate handling; leave-open policy for combat/urgent
   states; incremental (per-tile) local graph updates instead of a lazy
   rebuild per structure revision; hierarchical/lazy tiles, caching, dynamic
   actor avoidance separate from the passability mesh; then tune LOD.

**What exists now (must not overclaim):**

- **Terrain graph & scenery overlay.** Unchanged slice 1/1b: world 8400 m
  square → 1051×1051 samples at 8 m; 372,258 dry walkable nodes; slope ≤1.0;
  binary-heap octile A*; string-pulled ≤2 m sampled routes; shared cached
  navigator (~0.9 s bake). Client live catalog from rendered scenery
  colliders (32,657 footprints); `buildObstacleOverlay(circles,{agentRadius
  0.36,padding 0.04})` inflation 0.40 m into per-room typed blocked nodes /
  directed edges + sparse buckets; live replans on catalog revision;
  `nearestFreePoint` escapes; hunger/water drain each `AgentRuntime.tick`
  (1/min normal walking-or-idle, 10/min sprinting; clamp 0; no starvation
  damage); `/navstatus Needs:`. All still passing (`terrain_navigation_unit`
  11/11, `nav_obstacles_unit` 11/11, real-Edge nav_obstacles_browser
  LIVE_BROWSER_OK true).
- **`server/agents/nav-world.js` `NavWorld` (new, slice 2).** Constructed
  from `room.world.builds`/`deployables` values only; `room.baseBlueprints`
  metadata is not read (unit I1 clears it and the cached world/plans are
  unchanged). It extracts:
  - surfaces: foundation/floor tops at real `d.top`; wall-top caps; stairs
    (`l_stairs`/`u_stairs`/`stairs`) footprint `polys` + landing + nearest
    real tread top as a quantised ramp (treads 0.167 m deep can fall between
    0.2 m cell centres — the ramp never loses them); etc.
  - solids: real wall segment boxes with doorway gap (1.5×2.1 m, header only
    above 2.1) and window sill/header; foundation/floor slab bodies; stair
    treads (thin L/U, solid columns for straight `stairs`); chest
    1.50×0.84 and small_chest 1.00×0.58 oriented boxes; furnace circle r
    0.46; closed door leaf box 1.42×0.09×2.04.
  - clustering by bbox overlap (JOIN 1.0 m) → region bbox + 3 m apron; cap
    90,000 cells/cluster → `structure_too_large` (reported, not flattened).
    0.2 m lattice with layered columns (one node per walkable height).
    Hut: 48×47 cells / 2,230 nodes. townhouse7: 93×92 / 12,335 nodes.
  - walkability: no blocker in body band [y, y+1.7] within **0.28 m**
    clearance; solids whose top is ≤0.55 m above the surface are steps (client
    `STEP_OVER`/stepAllow), terrain under a within-step floor snaps to the
    floor top. **0.28 m is deliberately narrower than the 0.60 m human
    pushout capsule** — the hut interior is a one-cell-wide gap once furniture
    is considered; do not "fix" it to 0.4/0.6 without redesigning hut
    furniture clearance.
  - adjacency: 8 neighbours |dy| ≤ 0.55 (diagonals need both corner levels),
    same-cell vertical links; local terrain nodes connect to the global
    terrain grid via sampled-walkable connectors; one mixed A* over terrain
    grid + every cluster's local graph.
  - doors: closed panel blocks unless open or operable by this bot id — no
    lock, or lock.locked && lock.authorized includes bot id; a mounted but
    unlocked code lock is NOT operable (`needs_code`). Operable closed doors
    are re-enabled for the search and returned as `gates`; `autoDoors:false`
    leaves them blocked. Door destroyed during an action → replan.
  - goals: `goal.y` (aimed real surface height, ±0.35 m) or explicit
    `goal.level` = `floorBase + level*3` (0 = ground storey). Exact-cell
    blocked/wrong-storey goals snap to the nearest walkable surface of that
    storey ≤2.2 m (reported `snapped`); aimed heights that are unreachable
    (common: client roof-height field) fall back to the next nearest surface
    at that point (`adjusted`); explicit storey is never silently changed.
    `goalOut = {x,y,level,terrain,snapped,adjusted}`.
  - scenery composition: slice-1b overlay is applied at query time to local
    nodes/edge midpoints/connector segments. Duplicate overlay circles that
    are just the real furnace deployable (client feed reports every furnace
    collider as type-0 circle; catalog quantises centre to 0.1 m and r to
    0.46) are skipped on the local layer only (the real furnace is already a
    local furniture blocker); all other circles keep the 0.40 m clearance.
  - revision/caching: `Room.getNavWorld()` caches by `navWorldSignature(room)`
    = build/deploy uid+type lists + each door's open flag + lock
    `{locked, authorized}`. On change `_navWorldRevision++`, derived NavWorld
    rebuilt lazily (geometry only: ~1–3 ms; first local graph ~24 ms hut /
    ~98 ms townhouse7; first aimed-fallback hut plan ~161 ms incl. 370k-state
    unreachable roof exploration, then ~1 ms; townhouse first plan ~103 ms /
    3,313 expansions, ~7 ms next). Never persisted; `restoreState` clears it.
- **`TerrainWalker` slice 2 additions.** `walk()` passes
  `{botId,overlay}` to `NavWorld.findPath`; state/return gain
  `structureAware, structureRevision, localNodes, localWaypoints, gates,
  gateCount, doorsOpened, doorsClosed, phase, doorWait`. Movement on
  structure-aware paths linearly interpolates y between waypoints' real
  heights (terrain-flagged segments still resample `sampleTerrain` every
  tick); arrival sets exact goal x/z and its surface y. Structure revision
  changes replan from the real current position (`nav:terrain_replanned`
  reason `structure_changed`). The existing scenery-catalog replan and escape
  logic still runs (escape penetration test for structure-aware walks uses
  the local-filtered overlay; nearest free same-level local node preferred).
  Door state machine: near-side waypoint (`nearIndex`) → stop, face door →
  `room.agents.actions.start(botId,'open_door',{uid,open:true})` (the existing
  authoritative timed action with reach 4 m, facing, lock authorization and
  needs_code checks) → after done require `door.data.open === true` → cross
  → at `clearIndex` (≥0.55 m beyond the plane) stop, face door →
  `open_door {open:false}` courtesy → continue. Records
  `nav:door_open_started/opened/close_started/closed/failed/gone` and
  `nav:door_close_skipped`. Airlock = two gates in order. Doors opened by
  someone else are passable and not closed by the bot. Close-behind failure
  never fails the walk. Events: `nav:terrain_started/arrived/replanned/
  failed/cancelled/escaped_obstacle`, `nav:world_built`, `nav:door_*`.
- **Commands / client.** `/walkto [botId] <x> <z> [storey]` (storey integer
  0..32, default 0), aimed form passes `payload.target.y` (the aimed real
  surface height). Client `screenToWalkSurface()` raycasts `BUILD.pieces`
  rendered groups for the first upward-facing top face and falls back to
  strict `screenToGround`; `/walkto` only. Server `structuralSurfaceAt()`
  lets `/walkto` aimed validation accept any real floor/foundation/stair-top
  surface at that (x,z) (not only the topmost slab). Replies: building-aware
  route cost/waypoints/local counts/A* expanded; `Layered building navigation
  ON: structure revision R, N local grid nodes, M floor/stair waypoints ...;
  K closed doors on the route will be opened on approach and closed behind`;
  scenery note when catalog synced; explicit `door_locked`,
  `door_needs_code`, `goal_level_missing`, `structure_too_large`,
  `goal_blocked` messages. `/navstatus` adds storey/surface/snapped/adjusted,
  structure revision, local waypoints, gates, opened/closed counts and the
  `phase=await_door` kind/uid. `/help` updated. Existing terrain-only wording
  is preserved when the room has no usable structures (prior tests unchanged).
- **Probes (slice 2).** `node dbg/nav_interior_unit.js` — ALL PASS 13/13
  (I1–I10 incl. I5b): real-record NavWorld/cache; hut geometry/clearances/
  doorway-only entry/floor height; full `/basegen hut`→`/spawnbot`→aimed
  `/walkto` auto door open/cross/close at exact foundation top; explicit
  storey parsing/snapping; townhouse7 U + townhouse3 L stairs upper floor
  base+3 with both airlock doors and every elevated waypoint on a real
  slab/tread/landing, then same x,z → ground; lock matrix; door destroyed
  mid-action → rebuilt/replanned arrival; mid-walk door removal and mid-walk
  wall addition replans; scenery overlay blocks hut corridor / forces upper
  floor detour ≥R; export/restore rebuild. `node dbg/nav_interior_browser.js`
  — real Edge LIVE_BROWSER_OK true: typed `/basegen hut navhut`, aimed
  `/spawnbot Walker`, aimed at visible interior floor via screenToWalkSurface
  (hit y=base+0.008), typed `/walkto`: structureAware, 1 gate, storey 0,
  snapped 0.12 m, phase await_door observed, door open→crossed at base→closed,
  arrived (-221.1, 222.414, -135.5), replicated remote bot at same height;
  second room `/basegen townhouse townhouse7` + `/walkto bot-1 -221 -138.5 1`
  → arrived (-221, 225.414, -138.5) (climb observed at +0.36 m), 2 gates
  opened/closed, zero page errors.
- **Follow-up fixes (2026-12-22, after first user testing — branch `fix/nav-seams-far-height`).**
  - **Rotated/offset stair seam bridges.** A −45° `/basegen tower` (seed tower1) has the staircase top tread and its upper-floor exit tile 0.2–0.4 m apart with no lattice cell centre on a surface in between (tower1/t2); the strict neighbour/diagonal rules left the staircase top disconnected → upper storeys were `unreachable`. `buildLocalGraph` now adds **same-level seam bridges** for nodes ≤0.45 m / 2 cells apart with |dy| ≤0.08 when the straight span is clear of every blocker by 0.9×CLEAR and no intermediate cell already links them (normal routes/obstacle corners untouched; intermediate-link candidates are pruned first for speed). Fuzz: tower seeds tower1,t2,t3,t4 + auto tower a1 now reach every storey. Probe I11 walks tower1 outside → storey 2 (base+6) through the real staircases.
  - **Continuous stair ramp (no more “flying up”).** `stairHeightAt` now interpolates along the tread-centre polyline through real tread tops (true 45° slope, landing flat) instead of nearest-tread quantisation, whose compressed chord slopes reached 2.5× and y jumped ~0.5 m per 100 ms tick on tall/rotated stairs. Zero-horizontal same-cell steps are no longer collapsed by compression; when present they move y at walking speed (time-based, never an instant snap). I11 checks max dy per 100 ms tick ≤0.55 m while climbing.
  - **Connector validation.** Local terrain → global terrain-grid connectors now sample every cluster's blockers at terrain height (`connectorClear`); previously a far route's connector could cut through the hut corner (symptom: `door_out_of_range` at the door from a waypoint 5 m away). I12: bot spawned at (160,-160) walks the ~404 m route into the hut and arrives inside at foundation-top height.
  - **Far aimed `/walkto`.** Aimed `/walkto` had reused `validateGroundTarget`'s `SPAWN_REACH` 120 m (meant for `/spawnbot`). `/walkto` now uses `WALKTO_REACH = terrain.WORLD_SIZE` (8400 m); `/spawnbot` still caps at 120 m; explicit `x z [storey]` was never distance-limited. The 8 m terrain graph is whole-island and NavWorld clusters are built from every structure record in the room — not “only near spawn”. The only far blockers were this command limit plus the connector cut-through bug.
  - **Height.** No building-height cap in the navigator: storeys matched geometrically (floorBase + level*3 ±0.8; aimed y ±0.35), optional storey arg 0..32 (96 m), aimed heights uncapped. Only size cap is area: 90k cells/cluster → `structure_too_large`.
  - **Probes after follow-up:** `node dbg/nav_interior_unit.js` **ALL PASS 13/13** (I11 rotated tower storey 2; I12 far aimed walk from (160,-160)); real-Edge `node dbg/nav_interior_browser.js` **LIVE_BROWSER_OK true** with three flows — hut, townhouse storey 1, and rotated tower1 storey 2 (arrived at base+6, gateCount 2, opened 2/closed 2, max dy per poll 0.49 m, zero page errors). Established 38-probe sweep green on branch and merged primary (see `todo-progress.md`).
- **Follow-up 2 (2026-12-22, after second user testing — multi-cluster A*, physical bot collision, `/navmesh`).**
  - **Multi-cluster offset bug = root cause of all three screenshot reports.** `NavWorld._getContext` did `adj[offset + i] = graph.adj[i]` while each edge's `to` was graph-local. Only graph 0 (offset 0) worked; every cluster after the first pointed at wrong flat nodes → later clusters' storeys `unreachable` and local A* could take phantom cross-cluster edges (a `/walkto` route through walls). Fixed: `to: offset + e.to` for offset > 0 (graph 0 shares arrays). Probe I13 = two `/basegen` sites: all ctx.adj targets in-block; second cluster storey 1 reachable from beside + from the first base; real `/walkto` arrives at base+3 through its 2 gates. User's saved 3-cluster `.dust/state.json` reproduced: tower 2 storey 1/2 and open foundation (cluster 2) now plan/arrive; before fix they exhausted ~383k states and failed. Add more than one cluster to any A* regression in future.
  - **Physical collision** (`nav-world.js` `_solidIndex/resolveBody/segmentBlocked`, `terrain-navigation.js` tickBot). 1 m solid buckets (cluster solids + closed door panels; pad CLEAR+.06); `resolveBody(x,z,y,{radius:0.25,overlay,ignoreDoors})` iterative circle-vs-poly/circle pushout with candidate body rules; scenery overlay at raw r+radius (furnace duplicates skipped); `segmentBlocked` at 0.2 m. tickBot: per-new-leg lookahead → `_replan` cause `collision_ahead` (`nav:collision_ahead`, bounded by `collisionReplans<4`); each movement micro-step passes its candidate (nx,nz,ny) through resolveBody → slide + `collisionHits++`; colliding with <0.02 m progress/tick for 350 ms → `_replan(...'collision_blocked')` (`nav:collision_blocked`, ≤8 total collisionReplans) else fail `collision_blocked`. Pending gate door panels ignored until authoritative open (hut near waypoint 0.1 m from closed door = deadlock otherwise). State adds collisionRadius/collisionHits/collisionReplans/collisionChecks/collisionBlockedMs/checkedWaypointIndex. BOT_BODY_RADIUS 0.25 (< CLEAR 0.28; not the human 0.6 m pushout — the 0.28 corridor is what makes hut/stairs walkable). I14 primitives: wall-centre body pushed to 0.25 m, free point unchanged, crossing `segmentBlocked`, legal door-open route 0 blocked legs. I15 forced illegal straight leg through north wall: (a) lookahead → replan before touching (collisionHits 0), arrives through real door; (b) lookahead budget exhausted → 80 hits in 23 ticks, 0 penetration ticks (r−0.01 check), slides around OUTSIDE corner, never inside, opens no door, fails collision_blocked.
  - **Performance:** `connectorClear` now uses `_solidIndex` buckets instead of scanning all clusters' solids per sample: first ctx build on user's 3-cluster world **4001 ms → 352 ms** (16,919 nodes); warm findPath 1–16 ms (expanded 15–5,507). 0.9 s world init in that script = existing slice-1 terrain bake once per process.
  - **`/navmesh [on|off|toggle] [radius 4..80]`** (default 12 m nearby window). `NavWorld.debugSnapshot` → local nodes within true radius with cats 0 terrain green, 1..6 storey 0..5, 9 red=blocked by live scenery (`_allowedFor`), plus 8 m terrain-grid nodes inside radius. Message `{t:'navmesh',on:true,revision,overlayRevision,radius,botId,nodes:[x,y,z,cat…],counts,pointSize:0.16}`. Client 17-loop-multiplayer: `navmesh-debug-points` THREE.Points, depthTest false, renderOrder 100000; removed/disposed on on:false/disconnect. Room.tick resends on world/overlay revision or radius change or player moved >3.5 m from focus (400 ms throttle). Tower1 12 m = 7,175 of 20,341 ctx nodes (35.3%, max 11.99 m) — NOT the whole mesh; radius 8 → 2,842 (max 7.98 m). I16 covers toggle/radius/bounds/categories/invalid args/auto-refresh; real-Edge typed `/navmesh` → scene object count>500 far≤13.5 depthTest false; `/navmesh off` removed; zero page errors.
  - **Probes now:** `nav_interior_unit.js` **ALL PASS 17/17** (I13–I16 new); real-Edge `nav_interior_browser.js` LIVE_BROWSER_OK true (hut incl. navmesh toggle, townhouse storey 1, tower storey 2); `terrain_navigation_unit` 11/11; `nav_obstacles_unit` 11/11; `base_blueprints_unit` 36/36; full 38-probe sweep green on branch and merged primary (see ledger).
- **Follow-up 3 (2026-12-22, after third user testing — bot gravity / falling removed floors).** User: a bot standing in a building stays floating after the building is broken; bots need the same gravity as the player. `shared/game-rules.js` now owns `GRAVITY=25`; client stage 01 and `AgentRuntime` both read it. `NavWorld._supportIndex/supportAtOrBelow/supportUnderBody`: lazy 1 m buckets over every piece's real walkable surfaces (not cluster.surfaces — skipped clusters still have pieces) + terrain; footprint = centre + 12 rim samples at 0.25 m. `AgentRuntime._applyBotGravity(rec,elapsed)` runs for every living bot before controllers: grounded follows support within 0.6 m below; support up to 0.6 m above counts as ground but is not snapped up (walker owns stair interpolation); no support in band → fall from rest (`nav:gravity_fall_started`), semi-implicit `v-=25dt; y+=vdt`, sweep highest support under the old feet → land on next floor/terrain (`nav:gravity_landed` fromY/y/fallMs/peakSpeed/ticks) or move down; `player:state` is sent each airborne change. While `!p.onGround`, controllers/fixed routes are paused, then resume after landing; active `/walkto` lands first and its existing `structure_changed` replan runs from the lower floor. `rec._vy/_fall` transient, not persisted. Footprint support exists because centre-only support incorrectly fell at the rotated tower's stair-top→floor seam (2.84 m y jump); rim supports the seam, a removed 3 m tile at its centre still falls. Probes: `nav_interior_unit` **19/19**, I17 (standing townhouse bot, real `build:remove`: tick drops 0.25 then 0.50 m at 100 ms; 5 ticks land at base; 4 airborne state broadcasts strictly decreasing y; stays put), I18 (active walk to ground, floor removed: tick1 paused still following, lands at 5, replan event after landing, arrives lower goal in 25 more ticks, no failure). Real-Edge `nav_interior_browser.js` **LIVE_BROWSER_OK true** with 4 flows; flow D removes floor under upper-floor bot, Edge target sees onGround=false with decreasing targetY then display/target at base 222.414. Full 38-probe sweep green on branch and merged primary (`nav4-branch`/`nav4-merged`); commit `47a84de`, merged into master. Boundary: gravity only — no jump, air control, ladder vertical simulation or fall damage; dead bots and below-terrain fixtures don't fall; 0.25 m bot footprint still narrower than player 0.6 m.
- **Explicit approximations / not yet (slice 2).** 0.2 m lattice + 0.28 m
  navigation clearance < 0.6 m human capsule (see above); blockers are
  conservative boxes/circles; open door leaf swing area is not avoided (client
  removes the collider immediately on open and the walker follows that
  authoritative state); doors close immediately after the 0.55 m clear point
  (no server swing clock); no multi-bot door lease/queue — a second bot sees
  the real open/closed state and opens for itself; no leave-open policy for
  combat/urgent; a door someone else already opened is not closed behind; no
  walkable ladders; window glass gap stays unwalkable (sill 1.0 m); no
  jumping and no planned drop-down routes (accidental support loss now falls
  under follow-up 3 gravity); no incremental per-tile updates (whole local graph rebuilt
  lazily per revision, cheap now); >90k-cell cluster unsupported
  (`structure_too_large`); malformed/unknown build/deploy pieces are skipped
  and counted in `NavWorld.unsupported`; straight `stairs` handled but basegen
  emits only L/U; per-cluster storey datum is its lowest structural surface
  (`floorBase`), mixed-elevation clusters may be approximate; no player/bot
  body avoidance; scenery circles still conservative circles for logs/
  boulders; WorkerRunner/tactics/missions still on their old arena/staged
  movement (not wired to NavWorld yet); Phase 8 untouched.

**How the user will test it (in the real browser):** restart Dust server
(`start-server.bat`; Ctrl+C old process first; optionally delete
`.dust/state.json` while stopped, or use a fresh room), hard-refresh browser.
Aim at dry flat ground and `/basegen hut`; aim at open ground a few metres
outside and `/spawnbot Walker`; now aim the crosshair at the visible floor
just inside the doorway (below the 2.1 m header) and type `/walkto`. Expect
the reply to say `building-aware route`, `Layered building navigation ON:
structure revision ...`, `1 closed door ... opened on approach and closed
behind`, the bot walks to the door, opens it via the timed action, steps onto
the floor at its real height, closes the door behind and stops inside;
`/navstatus` shows storey 0/surface 222.41, structure revision, local
waypoints and `opened 1, closed 1`. On the flat site also try `/basegen
townhouse townhouse7`, `/spawnbot Walker` outside, then `/walkto bot-1 -221
-138.5 1` — it should enter through both airlock doors, climb the U stairs and
arrive upstairs at `baseY+3`; `/walkto bot-1 -221 -138.5` without the storey
goes to the ground floor instead. Lock a real door: unauthorized → refusal
`door_locked`; put the bot id in `lock.authorized` → it opens and crosses as
authorized. `/walkto bot-1 x z 1` on a hut reports no route to its roof
storey. If a base is huge (>90k-cell cluster) expect `structure_too_large`.
Constructed walls/doors/floors/stairs/chests/furnace are modelled now; trees/
logs/boulders remain conservative circles; worker/tactics bots still do not
use this. A `/walkto` bot still does not jump, use ladders, or coordinate
with other bots at a door.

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

## Slice B follow-up — building tiers / hammer / door family / 0.5 s hitch (owner trial, 2026-12-22)

Branch `feature/building-tiers` (worktree `.qwen/worktrees/building-tiers`) implements the owner's `BUILDING_SYSTEM_HANDOFF.md`: the shared authoritative manifest `shared/building-pieces.js` now drives piece ids/multipliers, four tiers (Wood/Stone/Metal/HQM) and costs, structural C4 thresholds 1/2/4/8, door-family predicate/thresholds (Wood Door/Metal Door/Armored Door 1/1/2) and visual builder keys. Human `build:add`/`build:upgrade` are authoritative server ops charging real profile-inventory raw resources (hammer required for upgrades, same UID, damage reset, no shards/nav rebuild); bots use the same cost table through `ActionRuntime`/`ProductionPlanner` (hut raw need is now 1520 wood + 200 stone, no smelt). Hammer is a reusable 100-wood Construction item with viewmodel; hold-RMB radial reuses the existing wheel for fixed four-tier upgrades. Forty high-detail piece/tier models plus tier-coloured shared per-piece LODs were added; colliders/nav are identical across tiers. Door recipes: `door`=Wood Door 300 wood, `metal_door`=250 metal, `armored_door`=25 HQM, all sharing the door code path and door-family predicates. `/buildrequest [style] [seed]` is the permanent request path: it shares `/builddemo` preflight but assigns an EXISTING ordinary bot via the normal ConstructionRuntime/JobBoard/WorkerRunner ledger with no spawn/materialisation; `/builddemo`, `/buildstatus`, `/buildstop` remain temporary. The 0.5 s hitch root cause was the client nav obstacle sync rebuilding/hashing the whole scenery catalog every 0.5 s; it now caches flat triples/signature, rebuilds only on collider add/remove dirty flag or forced `/walkto`, and tier swaps never touch nav. Full details, evidence and exact probe totals are in `README.md` ("Building tiers..."), `client/README.md`, `server/README.md` and the appended `todo-progress.md` entry.

**Owner-feedback fixes (2026-12-23, owner-trial branch `fix/building-tier-feedback`, worktree `.qwen/worktrees/building-tier-fixes`):** `/builddemo hut` no longer leaves the builder unable to finish/move out: every closed operable door panel is still a local-graph clearance blocker, with explicit crossing edges through the doorway that alone trigger a gate/open. Interior `autoDoors` paths can no longer graze a closed panel and enter a collision/replan loop while approaching the furnace. The hut's small chest/furnace move outward to x=0.84/-0.90, turning their old 0.61 m gap (below the 0.28 m nav clearance) into a 0.78 m traversable aisle so the back-wall strip is no longer sealed. Wood foundations now use the warm timber palette instead of grey stone materials; Stone/Metal/HQM wall top caps span wall thickness instead of a 3 m plate (HQM crest rail is narrow). Bots remain **Wood-only**: construction costs `buildCost(type,'wood')`, no bot Hammer crafting or `build:upgrade`; humans can upgrade bot-built pieces via the hammer radial. Slice C+ remain not started. Coverage: `nav_interior_unit` 21/21 with I2b/I2c, `building_tiers_browser` 17/17 with palette/cap-extent checks, `construction_b_browser` updated to all-Wood expectations + interior escape walk; exact results are in `todo-progress.md`.

## Slice B finalization (2026-12-23, branch `feature/slice-b-finish`)

Slice B is complete to the plan's acceptance scope. `/spawnbot` now spawns an ordinary idle bot carrying the standard starter kit: one axe + one pickaxe (needed because the all-Wood hut still costs stone, and the old `/spawnbot` gave axe only). Aim at open ground near trees and matching ore, then `/buildrequest [hut|shed|lodge|townhouse|tower|auto] [seed]` assigns the nearest idle existing bot (with both tools, not already owning an active/paused site) through the normal ConstructionRuntime/JobBoard/WorkerRunner path. It never spawns a bot, materialises a piece or stocks materials. `/buildstatus [siteId]` and `/buildstop [siteId|all]` are permanent controls. The temporary `/builddemo` auto-spawn sandbox is retired (Unknown command, no auto-spawn path; `/help` and client target/scene routing removed); legacy saved `origin:'builddemo'` sites still restore through `temporary`/`origin` provenance.

**Verification:** `construction_b_unit.js` **22/22** (B2 now checks request/status/stop help, no TEMPORARY/builddemo, retired builddemo unknown, bad buildstatus refused; B9 permanent controls); `construction_b_browser.js` **6/6** now types `/spawnbot Slice Builder` then `/buildrequest hut b-browser` in real Edge — one existing bot with axe+pickaxe, no second bot, zero materialisation, real hut to 6/6 pieces + 3/3 deployables, live `/buildstatus`, renders/replicates, then walks out; `building_tiers_unit.js` **37/37** (retired `/builddemo` no side effects, `/buildrequest help` clean); `chat_commands_unit.js` **17/17** and real two-client `chat_commands_browser.js` **10/10** updated for the starter axe+pickaxe kit. Required suite **163/163** (14/14, 37/37, 72/72, 40/40) and `building_tiers_browser.js` **17/17** on isolated port 8036; full unit sweep **47/47 exit 0** on branch. Merged into `master` with `--no-ff` as `959cb76`; merged-master verification (identical tree) required **163/163**, normal-flow `construction_b_browser` **6/6**, `building_tiers_browser` **17/17**, `chat_commands_browser` **10/10**. Exact commands/log references are in `todo-progress.md` and README. Bots remain Wood-only; one builder/owner per site; sources are known/provisioned client scenery (organic discovery is Slice C); Slice C-F remain not started.
