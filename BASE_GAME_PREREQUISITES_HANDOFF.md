# Dust base-game prerequisites handoff

**Owner request:** 2026-12-23. **Baseline:** `master` at `4a2f33e` (Slice A and Slice B complete).
**Why this exists:** the owner wants more of the base game finished before adding the remaining bot
features. **Do not start Slice C (perception/discovery/survival/work choice) or later bot slices until
this handoff is implemented and verified.** These are normal player-facing base-game features, not bot
features. Existing bot/probe coverage must keep passing.

This file is the task brief. Follow [`AGENTS.md`](AGENTS.md) for the branch/worktree/test workflow and
its default reuse rules. Do not silently substitute simpler placeholders for the existing visual or
interaction conventions described here.

## 0. Reuse the established systems by default

The owner should not have to repeat these expectations:

- **Inventory icons:** every inventory item must use a transparent-background render/screenshot of that
  item's real 3D model. Use the existing gun icons and `dbg/render_item_icons.js` pipeline as the reference
  for framing, lighting, transparent alpha, padding and output format. No inventory item may remain a flat
  procedural/canvas drawing. Audit the whole item catalog; keep the rendered-model entries that already
  exist, and add models/renders for every remaining item (including the new items below). Register them
  through the existing icon manifest so the hotbar, crafting UI, chest drop UI, etc. all update together.
- **Radial menus:** any new radial must reuse the existing radial DOM/CSS/helpers and the same cream ring,
  dark glass hub, red picture glyphs, selected styling, hold/release/cancel behavior as the furnace,
  code-lock, build and upgrade radials. Use existing animation/input/accessibility conventions; only the
  wedge labels/actions/disabled state should be new. Do not draw a separate skin or invent a second
  hold/release state machine.
- **Tools/items/deployables:** extend the existing shared item/recipe tables, item-model builders,
  viewmodel equip/animations, action validation, collision/placement, replication, persistence and
  ownership paths. New stone tools should reuse the existing axe/pickaxe silhouettes and animations with a
  stone material treatment and wooden handles. New deployables should reuse the existing furniture
  placement/render/network/save paths. Search for the canonical helper before copying logic.
- **Commands/UI:** reuse the existing chat-command validation, private system replies, help formatting
  and operator gate. Put the rename control in the existing Escape menu rather than creating a competing
  menu stack.

If the owner explicitly asks for a different pattern, that instruction wins. Otherwise use the existing
pattern automatically.

## 1. Player identity, naming, operators and starter inventory

### 1.1 Stable player identity / `ME`

- The first tab opened in the owner's browser uses the persistent browser profile/token already stored in
  `localStorage`. It is the owner's stable `"ME"` player identity; reopening the first tab or restarting
  the server resumes the same player ID/token and operator state.
- Extra tabs opened while that profile is in use are **new players** with distinct player IDs/tokens
  (the current token-collision flow in `multiplayer.js`/`Room.attachProfile` is the starting point).
- A display-name change must never change the player ID, token, ownership, operators, sleeping-bag
  ownership, or any other record keyed by player identity.

### 1.2 Operators and regular players

- Add a persisted operator flag/list keyed by player ID/token. Names are display-only.
- Default auto-grant: a connection whose remote address is the server host's own local address
  (loopback or a local interface address, normalizing IPv4-mapped addresses) is an operator. Other
  remote addresses are regular players until an operator grants them. An explicit grant/revoke must be
  authoritative and not be undone by reconnect/default logic.
- This address-based default applies to any new profile from the host, including extra host tabs; tab
  order or being the first tab alone never grants/removes operator status.
- **Any operator can grant or revoke any player.** Provide a straightforward operator-management surface
  (for example `/operator list`, `/operator grant <playerId>`, `/operator revoke <playerId>` or an
  equivalent panel styled like the existing UI). IDs must be stable; show names alongside them for
  readability. Persist this state with the room.
- **Regular players cannot run any slash command at all, including `/help`.** Reject server-side before
  any side effect, with a clear private message. Normal chat is still allowed for everyone.
- Existing probes and the owner's real browser workflow must keep working. Test fixtures that exercise
  commands can explicitly make their client an operator rather than bypassing the production gate.

### 1.3 Character rename in the Escape menu

- Add a text field + apply/confirm control in the existing Escape/options menu showing the current
  character name. Submit through a server-authoritative op with trim/length validation consistent with
  existing names; broadcast the updated display name to everyone. Duplicate display names are allowed
  unless current code already enforces uniqueness.
- The rename updates only the display name. Verify ID/token/operator/ownership stay unchanged across
  rename, reconnect, and save/restore.

### 1.4 New starter inventory and legacy migration

- A fresh character and every death respawn start with **exactly one rock and one torch, and nothing
  else**. No starter axe, pickaxe, hammer, build plan, clothes-on-character, or other items unless the
  existing respawn rules already exclude clothing (clothes are separate equipment, not inventory).
- **Reset all existing characters' inventories** as a one-time migration on this release: clear every
  saved profile's inventory (online and offline), set it to one rock + one torch, and reset selection
  to the rock slot. Do not wipe inventories again on later restarts.
- Define the starter kit in one shared place so client default creation, server migration, fresh-join
  welcome/sync, death respawn and tests cannot drift.

## 2. New starter tools and icon work

### 2.1 Rock

- New item `rock` (display **Rock**), Tools crafting category, recipe **10 stone**.
- Starting tool, held like a tool, reusable with no durability/fuel. It can swing at **trees, logs and
  all resource nodes** (stone/metal/sulfur/HQM ore, etc.); it cannot replace an axe/pickaxe for crafting
  or other tool-specific actions outside gathering.
- Gathering yield is **50% of the current metal-tool baseline** (`axe` for trees/logs, `pickaxe` for
  nodes), and its swing is slower. Use **1.4× the matching metal-tool swing interval** for the rock
  (current axe 1.0 s/pickaxe 1.5 s => rock 1.4 s/2.1 s). Keep one shared rule table for yield and timing.
- The total harvested from a fully depleted tree/node must be 50% of the metal-tool total. Scale per-hit
  rewards consistently, keep hit/depletion semantics coherent, and use deterministic integer accounting
  so there are no lost or rounded-up resources. Apply the same half-yield rule to logs (accumulate or use
  a deterministic rounding schedule over repeated hits; do not silently round half a log up).
- The rock's 3D viewmodel/world mesh should visibly read as a rough stone; it uses the existing tool
  equip/swing/release pipeline and has a transparent real-model inventory icon.

### 2.2 Torch

- New item `torch` (display **Torch**), Tools crafting category, recipe **10 wood + 5 cloth**.
- Holding/equipping a torch always starts **off**. Right-click while it is the active held item toggles
  on/off and can be repeated freely (no fuel/burnout). Switching to another hotbar item or otherwise
  unequipping/putting away the torch turns it off; pulling it out again requires another right-click.
- When lit, it lights the nearby world with a warm dynamic light. Use a **12 m radius** as the default
  tuning value (no need to change the time-of-day system). Reproduce the lit state on the local client
  and on remote observers; keep performance sane and avoid duplicate lights when switching.
- Add its held/world model (wooden handle plus cloth/ember head), its existing-style viewmodel/equip
  path, and its transparent real-model inventory icon. Its right-click must not conflict with building,
  hammer upgrade or other active-item controls.

### 2.3 Stone axe and stone pickaxe

- Add `stone_axe` (**Stone Axe**) and `stone_pickaxe` (**Stone Pickaxe**), both Tools recipes:
  **200 wood + 100 stone each**.
- They are functionally the stone-tier equivalents of the existing axe and pickaxe: stone axe chops
  trees/logs; stone pickaxe mines resource nodes.
- Each yields **75% of the current metal axe/pickaxe total**, and per-swing yield is 75% of the metal
  baseline for the same number of hits/depletion. Per-swing interval is faster: **0.8× the matching
  metal-tool interval** (stone axe 0.8 s, stone pickaxe 1.2 s using the current values). Keep all three
  tiers in one shared tool table instead of duplicating yield/timing branches.
- Models should deliberately resemble the existing axe/pickaxe shapes and use their existing swing
  animations, but with visibly stone heads and wood handles. They need held and world models plus
  transparent real-model screenshots as inventory icons.
- Existing metal `axe`/`pickaxe` remain the 100% baseline and retain their current behavior.

### 2.4 Icon audit/regeneration

- Replace **every** remaining flat/procedural inventory icon with a transparent background 3D-model
  render. Existing rendered entries are already correct and stay untouched. At minimum this includes the
  new rock/torch/stone tools, the hammer, the metal/armored doors, and any consumable/refined material/
  ordnance/etc. that currently still uses a drawn icon—if an item has no 3D model yet, add a real model
  and render it rather than keeping a flat placeholder.
- Use the gun inventory icons as the visual reference (transparent alpha, centered, readable at slot
  size). Generate PNGs through the existing render/icon pipeline so the data-URL/slot contract remains
  intact. No inventory/crafting/chest item icon should be a flat picture when this handoff is complete.

## 3. Sleeping bags

### 3.1 Item and placement

- Craftable item **Sleeping Bag**, **30 cloth**, crafting category **Items**.
- Deployable placeable on suitable ground **or** on foundations/floors; placed bags are owned by the
  placer. Use the ordinary deployable placement, collision, ownership, replication and save/restore path.
- Sleeping bags can be picked up and redeployed with the Hammer, like other deployables (see §4.3).

### 3.2 Respawn rules

- On death, the death screen shows a horizontal list across the bottom of **all sleeping bags owned by
  that player** (and only that player), with each bag's name, availability, and a live countdown for
  bags on cooldown. A button to the right of the list respawns at a random beach location.
- Random beach respawn is available on every death, even when bags are available, and is the only option
  if the player owns no available bags. Random respawn **never changes bag cooldowns**.
- Random beach respawn must choose a valid dry walkable point near the island shoreline/beach, not an
  arbitrary interior point or the water. Use server-authoritative randomness (seeded/injectable in
  probes), avoid existing solid obstacles, and make sure the resulting position is safe.
- Choosing an available sleeping bag respawns the player at that bag (valid safe placement on/adjacent
  to its host surface). It starts a **5-minute cooldown at the respawn time** on that bag.
- Each sleeping bag has a **100 m radius**. Starting a bag's cooldown also puts every other bag owned by
  the same player whose position is within 100 m of the used bag on the same 5-minute cooldown. Bags
  outside that radius stay available. Only owned bags participate; ownership changes alter which bags
  are in the same owner's set going forward.
- Server records own cooldown expiry timestamps; the death list and countdowns are projections of that
  authoritative state. Expired bags become selectable again without reconnecting. Do not use a timer
  that only ticks while the death screen is open.
- Bags on cooldown are still listed with their name and remaining countdown, clearly disabled.
- If a bag is given to another player, it belongs to the recipient from then on; the original owner no
  longer sees or uses it. Existing bag identity/cooldown state stays with the physical bag; resolving
  ownership is by stable player ID, not display name.

### 3.3 Hold-E radial on a sleeping bag

- Holding E on a placed sleeping bag that belongs to you opens a radial menu with exactly two options:
  **Rename** and **Give to Other Player**.
- It must reuse the existing radial ring/hub/materials/glyphs/selection and hold/release/cancel behavior;
  only the options and labels are new. Non-owners get no radial (or an honest rejection) and can never
  rename/give someone else's bag.
- **Rename:** opens a simple name-entry field/dialog in the existing UI style, validates length/text
  server-side, persists the new bag name, and broadcasts it to clients/death lists.
- **Give to Other Player:** opens a list of the players currently on the server (names + stable IDs);
  clicking/selecting one transfers the bag ownership server-side and updates both players' views. The
  giver must own the bag at the time of confirmation. Include honest errors for a player leaving/gone.

## 4. Tool Cupboard and build authorization

### 4.1 Item, crafting and placement

- New craftable item **Tool Cupboard** (`tool_cupboard`), Construction category, recipe **1000 wood**.
- Deployable only on a foundation or floor (not bare ground). Its real footprint is slightly larger than
  the small chest and its height is three times the small chest; use collision/visual sizes around
  **1.15 m × 0.70 m footprint × 1.68 m tall** and keep the actual geometry/collision consistent.
- Use the normal deployable path; it is born owned by the placer, but **no one is authorized on it when
  placed**. Authorization is a separate list from ownership.
- The Tool Cupboard **cannot be picked up** with the Hammer (the only deployable excluded).
- No two Tool Cupboards may overlap. Treat each as a 50 m-radius protection circle and reject a new
  placement whose 50 m circle intersects an existing one (centres closer than 100 m, or footprints
  overlapping). Enforce server-side with an honest build rejection.

### 4.2 Authorization and build gate

- **Authorization list:** players authorize themselves by using E on the Tool Cupboard. Any player may
  authorize themselves if not listed; there is no owner-only approval. Authorized status is by stable
  player ID and persists.
- **Hold-E radial:** hold E on the cupboard to open a radial using the existing radial design/interaction
  system. It has two fixed slots:
  1. a label/action that shows **Authorize** when the interacting player is not authorized, and
     **Deauthorize** when they are authorized (same wedge/slot, toggles that player);
  2. **Clear authorization list**, usable by any currently authorized player (unauthorized players
     cannot clear it; they get a private refusal if selected).
  Keep the same cancel/invalid-release rules as other radials. Make sure self-authorization via E and
  the dynamic radial action cannot disagree or double-toggle.
- **Protection radius: 50 m.** If a placement target or Hammer pickup is inside any Tool Cupboard's
  radius, the acting player must be authorized to that covering cupboard. If overlapping cupboards are
  impossible by §4.1, there is only one covering cupboard at a location; enforce "authorized to the
  covering cupboard" on the server, not just in the client.
- **Blocked actions:** reject all new placement/build actions in a protected radius from unauthorized
  players — structural `build:add`, structural upgrades (`build:upgrade`), and all deployable placements
  (doors, furniture, sleeping bags, ladders, etc.), plus Hammer pickup of deployables. The check must
  happen server-side from the actual placement/pickup position with no charge/debris/removal on refusal
  and a clear client rejection message.
- **Allowed actions inside an unauthorized radius:** breaking/removing structures/deployables, damaging
  nodes/trees, C4 throws/detonations and all ordinary destruction remain allowed. Do not block combat,
  harvesting, opening doors/chests, or reading/using facilities merely because a cupboard covers them.
- Authorized status is checked by stable player ID; changing display name never changes it. Tool
  Cupboard ownership itself does not auto-authorize the owner.

### 4.3 Hammer pickup of deployables

- Held Hammer aimed at an owned placed deployable can pick it up/redeploy it. Exclude Tool Cupboard
  (never pickable). Use the existing Hammer/radial interaction conventions and server-authoritative
  validation (ownership, range/facing, authorization in a cupboard radius, no overlapping placement).
- On successful pickup remove the real deployable record/collider/render object and return its item to
  the owner through the ordinary inventory path; redeploying consumes that item normally. Preserve
  no-duplication and save/restore invariants.
- Do not lose/duplicate stored/burning contents. Refuse pickup with a clear message while a container
  has items/output/fuel (or explicitly transfer them atomically if that is already the established
  container rule); do not silently drop them. Preserve door locks/attachments through the same ordinary
  item/drop rules.
- A pickup, like placement, is blocked inside an unauthorized Tool Cupboard radius. Sleeping bags are
  ordinary pickable deployables; Tool Cupboard is not.

## 5. Verification expectations

Each feature needs deterministic unit probes plus real-browser (Edge) inspection for visuals and input;
use the existing test harness and isolated state on a non-8021 port. At minimum cover:

- **Identity/operators/names:** first persistent profile resumes ME/operator after reload/restart; extra
  tabs get fresh IDs; host-local auto-operator vs remote regular; any operator grants/revokes; regular
  slash commands all rejected/no side effects; rename updates display names everywhere but IDs/tokens/
  operators/ownership do not change.
- **Starter kit and migration:** fresh join + death respawn = exactly rock + torch; one-time reset of
  existing profile inventories including offline profiles; later restarts do not re-wipe.
- **Tools:** rock/stone axe/pickaxe totals and per-swing amounts vs metal baselines (50%/75%, integer
  accounting, logs), swing timings (slower rock, faster stone), tree/log/node eligibility, no missing
  tool animations; torch starts off on each equip, RMB toggles on/off repeatedly, switching away turns
  it off, real warm light affects local and remote rendering.
- **Icons:** audit every item icon; no flat procedural fallback remains; new/changed and previously flat
  icons are transparent-background 3D-model renders; screenshots inspect actual inventory/crafting
  slots, not just URLs/files.
- **Sleeping bags:** crafting/placement on ground and foundations/floors, ownership by ID, death-list
  horizontal UI with names/countdowns/disabled states, random beach respawn always available and only
  dry shoreline safe positions, 5-min cooldown and 100 m propagation, no effect from random respawn,
  persistence/restart, hold-E radial rename + give list, ownership transfer removes it from giver/list
  and adds it for recipient, non-owner refusals, Hammer pickup/redeploy.
- **Tool Cupboard:** recipe/placement/only foundations-or-floors, dimensions/collision, no-overlap
  rejection, 50 m radius, none authorized on placement, E/self authorization, dynamic authorize/
  deauthorize slot, authorized clear list, unauthorized clear refused, gating of build:add/build:upgrade/
  all deployables/Hammer pickup, allowed destruction/C4/harvest/use, re-login identity persistence.
- **Hammer pickup:** every ordinary deployable except Tool Cupboard; owned-only/physical-state-based
  removal, item return/redeploy, contents/locks safe, blocked in unauthorized cupboard radius, save/
  restore leaves no duplicate or stranded records.
- Required suite (currently 163/163), construction/activity/nav probes, likely affected browser probes,
  and full `dbg/*_unit.js` sweep. Add focused probes; update docs/README and the append-only
  `todo-progress.md` ledger with exact results.

## 6. Explicitly out of scope / non-goals

- No Slice C bots (perception/knowledge/search/survival arbitration) or later bot slices in this
  handoff. The base game features above are prerequisites; bots do not automatically use sleeping bags,
  tool cupboards, operators or new tools unless separately specified later.
- Do not redesign unrelated UI, add new dependencies, or replace the existing radial/icon/viewmodel
  systems. Extend them so future features inherit the same conventions.
- Do not remove `/basegen`, `/buildrequest`, `/buildstatus`, `/buildstop`, `/spawnbot` or existing
  operator/bot test workflows; update expected test fixtures where the new command gate or starter kit
  intentionally changes behavior.

## 7. Required Slice A/B revision after these base-game changes land

The owner confirmed (2026-12-23) that Slice A and Slice B must be brought forward before
Slice C starts. Slice B's earlier completion was for the pre-prerequisite game (axe +
pickaxe starter kit, no sleeping bag/Tool Cupboard requirement, 1x1 hut allowed). After
this handoff lands, do the following retrofit and get it green before resuming Slice C.

### Slice A compatibility pass

- The shared movement/activity architecture stays. Update its fixtures, workers and
  onboarding paths so ordinary bots start with the **new rock + torch starter kit**, not a
  free axe/pickaxe. `/work`, `/base`, `/campaign`, `/tactics`, `/spawnbot`, showcase
  scripts and probes must stop assuming free iron tools at spawn; any deliberately
  sandboxed fixture that grants extra tools must say so and must not be the construction
  economy path.
- Add the operator/regular-player gate to the shared command/activity regression setup
  (first persistent profile/operator behavior as needed) so Slice C work is not built on
  bypass-prone test clients.
- Recheck worker/action selection with the new item types: rock can hit trees, logs and
  nodes at the reduced rate; stone/metal tools are separate items; torch right-click state
  and the new deployables must pass through the shared authoritative action path. Do not
  add a second mover or controller.

### Slice B construction retrofit

- **Starter/progression:** ordinary builders spawned for `/buildrequest` start with only
  rock + torch. Before accumulating the full base material stock they must gather enough
  with the rock (50% yield), then craft and equip both **Stone Axe** (200 wood + 100 stone)
  and **Stone Pickaxe** (200 wood + 100 stone), and use those stone tools (75% yield) for
  the main gathering. Metal tools/furnaces may come later through the ordinary recipe
  chain; no free axe/pickaxe grant may remain on the normal path.
- **Completion package:** every bot blueprint is complete only when the existing required
  package plus a **Sleeping Bag** and a **Tool Cupboard** are physically installed and
  owned by the builder. Both are now required target slots; an unbuilt/missing one
  reopens the ledger like any other target piece. Tool Cupboard placement must satisfy
  its foundation/floor-only rule and fit within the cell/footprint rules; Sleeping Bag
  accepts ground/foundation/floor per its placement rules. The old target is not
  considered complete under the new package.
- **Minimum footprint:** a bot base must be at least **2×1 tiles (1×2 / 6 m × 3 m)**.
  The old 1×1 single-foundation `hut` is no longer eligible as a bot target or terrain
  fallback. Remove `/buildrequest hut` from the bot style choices or remap it to a new
  >=1×2 compact target, and make `/buildrequest auto` / terrain retries refuse to fall
  back below 1×2. Keep `/basegen`'s old sandbox hut only if clearly sandbox-only; it must
  never be accepted as a bot blueprint. Add a compact 1×2 template if needed so tight
  sites still have a legitimate bot minimum with room for the required items.
- **Costs/BOM/planner:** update blueprint required-slot generation, validation,
  `ProductionPlanner`, demands, raw needs, target inventory costs and construction
  probes for the new mandatory items (Sleeping Bag 30 cloth; Tool Cupboard 1000 wood).
  Ensure the cloth supply path is real (hemp/cloth or a known source in the Slice B
  provisioned-source fixture), and that the added Tool Cupboard/Sleeping Bag change the
  hut/BOM expected totals and completion checks. Update construction UI/help/docs so
  the bot target and sandbox commands are honest about the new package/minimum size.
- **Legacy saves:** do not silently mark pre-retrofit saved sites complete under the new
  requirements. Version or reconcile old blueprints explicitly: either reopen them to
  add the new mandatory slots or keep them as clearly legacy completed targets. New
  generated sites must always include both new required slots.
- **Tests/browser:** update `construction_b_unit.js`, `construction_b_browser.js`,
  `building_tiers_unit.js`, `base_blueprints_unit.js`, `activity_slice_unit.js` and
  related required-suite fixtures for the new starter kit, 1×2 minimum, required
  Sleeping Bag/Tool Cupboard, stone-tool bootstrap and operator command gate. Add
  deterministic coverage that a rock+torch builder crafts both stone tools before bulk
  base gathering, that a 1×1 target is rejected/never selected for bots, and that the
  real-Edge `/spawnbot` → `/buildrequest` flow ends with all old + new required items
  installed (including a placeable Tool Cupboard and Sleeping Bag) before completion.
- Only after this retrofit is green may Slice C begin; its discovery/survival plan then
  uses the new tools, sleeping bags and protected building rules rather than bypassing
  them.
