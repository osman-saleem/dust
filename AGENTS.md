# Dust — agent entry point and owner-trial workflow

Read this file first, then `instructions.txt` for repository hygiene/testing details and the specific handoff file the owner names. A handoff file is your **entire assignment**. For handoff-driven work, the owner-trial rules below override `instructions.txt`'s "finish all of todo.txt" and "automatically merge into master and publish" defaults.

## The short version

**Work on your own branch in your own worktree, commit and verify there, push the feature branch, then STOP and report it for owner trial. Do not merge into `master` or push `master` until the owner explicitly says go ahead.**

## 0. Reuse the established patterns without being asked

The owner expects new work to reuse existing code, visuals, controls and state paths by default. Search
for the nearest current implementation and extend its shared helper/table/pipeline instead of building
a parallel version or a simpler placeholder. This applies to new items, tools, deployables, menus,
commands, interactions, serialization and probes.

- **Inventory icons:** a new or changed inventory item must use a transparent-background render of its
  actual 3D model, generated through the existing icon pipeline (use the gun icons and
  `dbg/render_item_icons.js` as the reference). Never add a flat drawn placeholder. If the item lacks a
  3D model, build the model and render its icon.
- **Radial menus:** reuse the existing radial DOM/CSS/helpers and the same ring, hub, materials, glyphs,
  wedge states, selection, hold/release/cancel and accessibility behavior. Only the options/labels are
  new. Do not draw a new radial skin or invent a second hold/release state machine.
- **Tools, items and deployables:** reuse the shared item/recipe tables, existing model builders,
  viewmodel/equip/swing animations, authoritative action validation, placement/collision, ownership,
  replication, persistence, spawning/respawn and drop paths. New tools should use the existing matching
  silhouettes/animations unless the owner explicitly asks for a different design; new deployables use
  the existing furniture placement/network/save conventions.
- **Commands and UI:** reuse existing validation, private system replies, help formatting, operator
  access checks and Escape-menu/modal/radial patterns. Put new controls in the existing menus rather
  than adding a competing menu stack.
- Copy only where a shared helper cannot be extended. Keep one source of truth for rules, costs, timing,
  yields, icon registration and interaction behavior. If an explicit owner instruction differs from an
  existing pattern, follow the owner's instruction and document the difference.

## 1. Claiming work — one branch + one worktree per task

- The primary checkout (the repository root) belongs to the owner. Do not edit, stage, commit, switch branches, merge, pull or stash there.
- Start each task from the latest primary in a worktree under the ignored `.qwen/worktrees/` directory:

```powershell
git status --short          # primary should be clean; if not, report, do not clean it yourself
git fetch origin
git worktree add ".qwen/worktrees/<slug>" -b "<type>/<slug>" origin/master
cd ".qwen/worktrees/<slug>"
```

- Use short lowercase names: `feature/building-tiers`, `fix/nav-sync-hitch`, `docs/...`, `chore/...`. One branch = one coherent handoff/bug/feature.
- Never touch another branch or worktree. If the path/branch already exists, choose another slug or ask; do not reset, delete or reuse it.
- Install test-only dependencies inside your worktree if missing (`cd dbg; npm ci; cd ..`); `node_modules/` and `.qwen/` are ignored and must never be committed. Do not add runtime dependencies without the owner.
- Scratch files, logs, screenshots and state go under `.qwen/`; only deliberate evidence belongs in tracked paths. Commit small coherent changes with clear messages; stage specific files and inspect `git diff --staged`.

## 2. Testing without stomping on other agents

- Run unit probes directly in your worktree: `node dbg/<name>_unit.js`. They need no shared server.
- Browser/required probes expect `http://localhost:8021`; port 8021 and the owner's saved state are shared, scarce resources. **Never kill a server you did not start and never run probes against the owner's live `.dust/state.json`.**
- Use your own worktree's default `.dust/` or an explicit ignored state path (for example `$env:DUST_STATE_FILE = '.qwen/test-state.json'`) when you start your own server. Stop every server you start before handing back.
- Only one agent may own the port-8021 browser test slot at a time. Before starting one, check that the port is free (`netstat -ano | findstr :8021`); if it is occupied, do not steal it — run deterministic/unit checks, report the browser/required suite as not run, and leave it for the owner/integrator. If you need a server on another port, that is fine for manual checks, but the tracked probes hard-code 8021.
- Required checks and screenshots rules are in `instructions.txt` §5. A visual/model/UI change needs real browser screenshots inspected, not only numeric checks. If the required suite was not run for a concrete environment reason, say so and why; do not call it passing.
- After your green run, record exact commands/results in your handback message (and in your own `todo-progress.md` entry only if your task requires it; never rewrite another person's entries).

## 3. Sync before review — merge, never rebase

Once your task is implemented and committed:

```powershell
git fetch origin
git merge origin/master        # from your feature branch; resolve conflicts here
git merge-base --is-ancestor origin/master HEAD
# rerun affected tests / full unit sweep / browser checks you can run
git push -u origin "<type>/<slug>"
```

- Merging primary into your branch keeps history intact and needs no force-push. If `origin/master` moved after your tests, repeat the sync and tests.
- If someone else's merged change conflicts with yours, resolve on **your branch**, preserving both sides' intent; rerun tests; never resolve by discarding their change wholesale. If unsure, ask the owner.
- Do not rebase, amend or force-push a shared/pushed branch. Add commits instead.
- Then **STOP**. Do not merge to `master`, do not push `master`. Report: branch name, worktree path, commit(s), what changed, exact test commands/results, anything unverified, how the owner can try it (server/worktree path), and any risk or follow-up.

## 4. After the owner says go ahead — serialized integration

Only integrate after an explicit owner go-ahead. Integrate one approved branch at a time (the owner gives the go-ahead to one agent, or names one integrator). That keeps unrelated feature branches and worktrees untouched until their turn.

```powershell
# in the feature worktree, with the branch already pushed
git fetch origin
git merge origin/master          # pick up anything merged since review
# resolve + rerun tests if this merge changed anything
git push origin "<type>/<slug>"

# in the primary checkout only, when master is clean
git switch master
git pull --ff-only origin master
git merge --no-ff "<type>/<slug>" -m "Merge branch '<type>/<slug>'"
# rerun the required suite + affected checks on the merged master
git push origin master
```

- Use a merge commit, not squash/rebase. Never leave `master` red. If `git push` is rejected because primary moved, fetch and merge `origin/master` into `master` with a merge commit, resolve, rerun tests, push again; never force-push.
- Branches developed in parallel from the same old primary are fine: they stay independent; each one syncs itself and reruns its tests before review; the second to integrate resolves any conflicts on its own branch. The owner's other worktrees/branches are never edited by merging another branch.
- Only after the merged primary is green may `master` be pushed. After the owner confirms cleanup, the agent may remove only its own fully merged branch/worktree; never remove someone else's.
- For urgent hotfixes the owner may explicitly authorize a different path in writing; this file's default is branch → owner trial → explicit go-ahead → merge → green master → push.

## 5. Where the current work briefs live

- Root `*_HANDOFF.md`: owner-assigned task briefs (read the one named by the owner completely; it is your scope). Completed/outdated handoffs were removed on 2026-12-23; their durable outcomes live in `README.md`, `docs/living-bot-plan.md`, and `todo-progress.md`.
- `BASE_GAME_PREREQUISITES_HANDOFF.md`: blocking base-game work (identity/operators, starter tools and real-model icons, sleeping bags, Tool Cupboard/build authorization, Hammer pickup) plus the required Slice A/B retrofit. **Finish this, then update Slice A/B for the new rock+torch starter, stone-tool bootstrap, Sleeping Bag + Tool Cupboard base requirement and 1×2 bot minimum before starting Slice C or later bot slices.**
- `docs/living-bot-plan.md`: long-term slices (Slice A landed, Slice B pre-prerequisite baseline complete; Slice A compatibility pass + Slice B retrofit and then Slice C+ are blocked pending the handoff above).
- `instructions.txt`: general contributor/agent hygiene, test commands, definition of done (except where an owner-trial handoff explicitly overrides the automatic-merge/todo.txt defaults as above).
- `todo-progress.md`: append-only verification ledger; never overwrite another person's record.
