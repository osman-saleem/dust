# Dust multiplayer server architecture

The root `server.js` is now a small entry point (about 30 lines): it wires the
modules below, starts the HTTP/WebSocket server when run as `node server.js`,
and re-exports `{ createDustServer, simulateFurnace, normalizeFurnaceState,
Room }` for probes/unit tests. No npm packages or build step are required.

## Dependency direction

```
server.js (entry/CLI)
  └─ server/app.js ........... HTTP static files + upgrade wiring + rooms Map
       ├─ server/config.js ... constants, MIME, ROOT (project root)
       └─ server/transport.js  RFC6455 frames, Client lifecycle, attachWebSocket
            ├─ server/config.js
            ├─ server/util.js
            └─ server/room.js  one shared-world room state + protocol + tick
                 ├─ server/config.js
                 ├─ server/util.js
                 ├─ server/furnace.js .... normalization + deterministic smelting
                 └─ server/combat.js ..... server-side arrow volume/sweep math
```

There are no circular dependencies. `config.js` and `util.js` are leaves.

## Module map

| File | Responsibility | Main exports |
|---|---|---|
| `server.js` | CLI port selection, process error handling/listening, public module exports. | `createDustServer`, `simulateFurnace`, `normalizeFurnaceState`, `Room` |
| `server/config.js` | All shared constants: protocol/frame/config timings, hit counts, arrow physics/hitbox constants, backpack lifetime/slots, stack/chat limits, furnace chemistry/recipes, player colors, MIME types, project ROOT. | named constants |
| `server/util.js` | Pure input validation/sanitization: numeric clamps, vec3/vec4, text/HTML/control stripping, room names, inventory stack normalization/clone, zero maps. | `clampNum`, `vec3`, `cleanText`, `normalizeStack`, `sanitizeInventory`, ... |
| `server/combat.js` | Server-authoritative projectile hit registration: standing player body/neck/head volumes, swept segment sampling, ballistic arrow advance, quaternion helpers for embedded arrows. No client hit report is trusted. | `simulateArrowOnServer`, `arrowPlayerZone`, `sweepArrowAgainstPlayers`, `unitVec3`, quaternion helpers |
| `server/furnace.js` | Normalizes/clones furnace state and deterministically advances fuel, charcoal, ore smelting, outputs, blocked states. Shared by Room ticks and exported for tests. | `simulateFurnace`, `normalizeFurnaceState`, `cloneFurnaceState`, furnace transfer helpers |
| `server/transport.js` | Minimal RFC6455 frame parser (masked client frames, text/ping/pong/close/fragmentation; uncompressed), `sendFrame`, per-socket Client lifecycle, HTTP upgrade validation and room join. Maintains guest counter; rooms Map is injected by `app.js`. | `sendFrame`, `Client`, `attachWebSocket` |
| `server/room.js` | One room: clients/chat history/world maps; join/leave/broadcast/snapshot; owner state + authoritative vitals/hits; mutation ops for trees/logs/resources/builds/deployables/furnace/door code locks (place/setCode/authorize/unlock/remove/knock)/drops/arrows/backpacks; 20 Hz tick for furnaces, projectile flight/hits, arrow cleanup, backpack expiry and clock. | `class Room` |
| `server/persistence.js` | Versioned persistent-state document (`dust-state`, version 1), forward-only migrations, schema/corruption handling, atomic temp+fsync+rename writes, debounced/periodic flush store. Default `.dust/state.json` (ignored); env `DUST_STATE_FILE`/`DUST_STATE_PATH`, `DUST_STATE_DISABLED`, `DUST_SAVE_DEBOUNCE_MS`, `DUST_SAVE_INTERVAL_MS`. Newer-version files are read-only and never overwritten. | `StatePersistence`, `createStatePersistence`, `migrateState`, `atomicWriteJson`, `resolveStatePath`, `STATE_VERSION`, `MIGRATIONS` |
| `server/app.js` | Static file GET/HEAD handler (blocks dotfiles/dbg/node_modules/Microsoft), owns rooms Map, creates HTTP server and upgrades to `transport.attachWebSocket`. Wires persistence: rooms restore lazily, last-leave stashes+flushes instead of wiping, autosave marks dirty, `server.close()` saves, `server.dustShutdown()` gracefully saves/closes. | `createDustServer`, `rooms`, `server.dustPersistence`, `dustStateFile`, `dustSave`, `dustShutdown` |

## Adding protocol behavior

1. Add any limit/constant to `server/config.js`.
2. Add pure validation/simulation to the relevant helper (`combat.js`,
   `furnace.js`, `util.js`) so it can be unit-tested and reused.
3. Add the `op` case in `Room.handleOp` (or player-state logic) in `room.js`.
   Broadcast/replay state needed by late joiners through `Room.snapshot()` and
   `welcome`.
4. Add the matching client publisher/handler in
   `client/stages/17-loop-multiplayer.js` (or the owning client stage).
5. Extend a real browser probe under `dbg/` and record results in
   `todo-progress.md`.

## Invariants / gotchas

- Server authoritative: arrow launch derives from owner room state; tick sweeps
  server player volumes and alone decides player damage/embedded drops.
  Legacy `player:hit` ops are ignored. Non-player world stops are deferred to
  the next tick and cannot cancel a player hit.
- Trap-door/owner state: health can only be lowered by owner state, never healed
  except explicit `player:respawn`; hunger/water fixed100.
- Door code locks live in the door deployable's replicated `data.lock` (`locked`,
  four-digit `code`, unique authorized client-id list, mount `side`). The room
  validates `lock:code`/`lock:authorize`, unions successful authorizations,
  clears code+authorizations on unlock, and alone applies the 10 damage for a
  wrong code (`lock:zap`) with an authoritative `player:state` broadcast.
- Backpacks: dead-only creation, fresh uid per death, max30 sanitized stacks,
  removed on empty `backpack:set` or `expiresAt` in tick (3,600,000 ms).
- `transport.Client` calls `room.leave` on close; when the last client leaves,
  `Room` clears its timer and invokes its injected `onEmpty(room)` callback so
  the transport/app layer removes it from the rooms Map without Room importing
  transport state.
- `createDustServer` returns a plain Node server with `.dustRooms` for tests.
  The root server exits with a clear message on EADDRINUSE.

## Firearm server notes

- `server/config.js` exports `GUN_SPECS`: Rifle magazine16, 300 ms spacing,
  semi-automatic, body20/headshot50; Uzi magazine30, 100 ms spacing, automatic,
  body14/headshot25. Both use an authoritative 180 m range.
- `server/combat.js` adds exact ray/cylinder entry math
  (`rayCylinderEntry`, `rayGunHitPlayer`, `sweepGunRayAgainstPlayers`) using the
  same broad lower body, narrow neck and separate upper head volumes as arrows.
- `Room.handleOp` handles `gun:fire`. Only the fire request and sequence are
  accepted: the owner must be alive, the authoritative `tool` must equal the
  requested gun, the sequence must increase and the weapon cadence is
  rate-limited. The room derives its own eye ray from the owner's just-synced
  position, `headYaw` and `pitch`, picks the nearest living other player and
  zone itself, applies the configured fixed damage (clamped at zero) and
  broadcasts `player:hit` with `weapon`, `shotId`, `point` and `dir`. Named
  targets/zones/damage in a client payload are ignored. A client world-contact
  estimate (`blockedAt`) may only cap the ray's range, never invent a hit or add
  damage. Gun hits reuse the arrow blood-event shape; the bow-only
  `ARROW_HIT_STATS` are not touched.
- `sanitizeInventory` / `cleanDrop` accept digits in item ids so `9mm_bullets`
  survives death backpacks, looting and throwing. Ammunition still uses the
  generic MAX_STACK inventory sanitizer bound; the stricter 128 per UI stack is
  enforced by the client `ITEMS` catalog.
- `gun:fire` is also broadcast to every client (including the shooter echo;
  the shooter ignores remote feedback from it and only uses it to confirm
  local landing sparks) after the cadence/sequence checks and before any
  `player:hit`. Clean misses therefore generate the same replicated event as
  hits. Public fields are `attacker`, `weapon`, `shotId`, authoritative eye
  `origin`, unit `dir`, `maxRange`, `end` (hit point when a player is hit,
  otherwise origin + dir × usable range), `hit`, `hitPoint`, `worldHit` and
  `at`. `worldHit` is true only for a miss stopped by finite measured world
  geometry; range/sky misses are false. Target
  health, zone and damage are still only changed/sent for a real ray hit.
  Observers use this event for the remote avatar's world recoil, muzzle flash,
  WAV playback/distance filtering, white tracer and world-landing sparks at
  `hitPoint`/`end` when `hit || worldHit`; late joiners only need
  the existing `tool` field in player state to see a gun held.
- The supplied `rifle.wav` and `uzi.wav` are ordinary static files
  (`MIME['.wav'] = 'audio/wav'`), tracked at the project root and fetched by the
  client audio engine; the server performs no audio processing. Audio
  distance calculation is done by each observer from its camera position to
  the authoritative shot origin broadcast in `gun:fire`.

## Verification

Start `node server.js` (default8021) and run probes from root `README.md`.
`require('./server.js')` also gives `Room` for deterministic non-network tick
tests (see `dbg/task26_death_backpack.js` backpack expiry checks).

## Persistent dynamic state (todo item 4)

- **Document/lifecycle.** `StatePersistence` loads `.dust/state.json` (or the
  configured path) into `{format:'dust-state',version:1,savedAt,rooms}`. The
  static map is not stored. `Room.exportState()` collects every dynamic
  collection: clock, trees/logs/resources damage/felled state, builds,
  deployables (door lock/open, ladder data, furnace state, chest/small-chest
  `state.items`), drops, stuck/in-flight arrows, backpacks (absolute expiry),
  chat and token-keyed profiles. `Room.restoreState()` accepts the saved shape
  tolerantly, fills defaults, skips malformed entries and preserves unknown
  fields; chest state uses `normalizeChestState`/`cloneChestState`.
- **Profiles.** `?player=<opaque token>` selects an identity. New tokens get a
  profile; returning tokens resume id/name/color/pose/vitals/inventory/
  selected hotbar/gun magazines/bow chamber. Online duplicates get a fresh
  token/id. Dead profiles restore as dead with empty inventory; respawn
  defaults overwrite the saved loadout. Profile cap 500/room, oldest offline
  pruned. The room no longer wipes `main` on empty: it stashes and flushes the
  snapshot, then hydrates on next join (same process or after restart).
- **Durability/options.** Mutations call `onChange` -> mark dirty; debounce
  save default500ms, periodic default15000ms, urgent leave immediate flush.
  Atomic `atomicWriteJson` writes a same-directory temp+fsync+rename.
  `server.close()` flushes synchronously before closing clients; CLI SIGINT/
  SIGTERM/SIGBREAK call `dustShutdown()` and exit0 after final flush.
  `DUST_STATE_DISABLED=1` disables disk state. `createDustServer({stateFile,
  autosaveMs,debounceMs,persistence:false|store})` supports isolated tests.
- **Deleting/corruption/future files.** Missing file => fresh; corrupt file
  ignored (logged) then replaced on next save, no backup resurrection. State
  deletion followed by restart wipes all dynamic data and the auto-
  reconnecting client wipes its old local character rather than re-uploading.
  A newer `STATE_VERSION` is never overwritten; server runs memory-only.
  To add future dynamic state: bump `STATE_VERSION`, add next `MIGRATIONS`
  step and extend `Room.exportState/restoreState` with defaults/unknown-field
  preservation. The file contains bearer tokens and plaintext lock codes;
  `.dust/` is git-ignored and a dot-directory blocked from static serving.
- **Verification probes.** `node dbg/persistence_unit.js` 25/25 (pure/WS/CLI
  crash tests in temp dirs); `node dbg/persistence_browser.js` 13/13 (spawns
  its own isolated server port8157 + temporary state file, real browser
  restart/reload/deletion tests). Both passed on merged primary with chests
  and crafting present. Required regression probes should use a fresh temp
  `DUST_STATE_FILE` per suite run (or `DUST_STATE_DISABLED=1` for
  regression-only runs).
