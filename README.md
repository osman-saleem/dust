# Dust

Dust is a Three.js island survival and building game. It now runs as a shared
multiplayer world over WebSockets.

## Play

1. Install Node.js 18 or newer (no npm packages are needed).
2. Double-click `start-server.bat`, or run:

   ```powershell
   node server.js
   ```

3. Open <http://localhost:8021/>. To play with someone on the same network,
   give them `http://<your-computer's-LAN-IP>:8021/` and allow Node through
   the firewall if Windows asks.

Everyone who opens the same server URL joins the shared `main` room and sees
the same island, players, buildings, deployables, dropped items, arrows,
tree/resource damage, furnace progress and day/night clock. The top-right HUD
shows connection state and who is nearby.

Optional URL parameters:

- `?name=YourName` chooses a display name (otherwise a guest name is assigned).
- `?room=other-room` creates a separate shared world for testing or groups.

Multiplayer is automatic when the page is served by `server.js`. If the
WebSocket cannot be reached (for example, a plain static file server), the HUD
shows **Offline · solo** and the single-player game remains playable.

## Multiplayer model

- `server.js` is a dependency-free Node HTTP + RFC 6455 WebSocket server. It
  serves the game and hosts in-memory shared rooms. A room resets when its
  last player leaves.
- Player transforms and animation poses stream at 20 Hz and are interpolated
  on other clients. Every remote explorer is a blocky voxel character with
  idle, walk/sprint, jump, axe/pickaxe swing and bow-draw animations.
- World state is server-owned: tree/log/resource damage, building pieces,
  doors, ladders, furnace contents and smelting, dropped objects and fired
  arrows. Furnaces keep smelting on the server while players are away.
- Thrown/fired objects are simulated by the player who launched them and
  their positions stream in real time; they become shared pick-up-able world
  objects once they land. Late joiners receive a complete snapshot.
- Static world generation and scenery stay deterministic and client-side, so
  only changes need to travel over the network.
- Every shared room has plain-text chat: `chat:send` messages are broadcast to
  all clients in that room and the latest history is included in a late
  joiner's welcome snapshot. Names/colors travel with each message; input is
  length-limited, stripped of control/HTML angle brackets and rendered with
  `textContent`.

## Controls

**WASD** move, **Shift** sprint, **Space** jump, **mouse** look, **LMB**
use/swing/fire, **RMB** aim bow, **Tab** inventory, **1–6** hotbar, **E**
interact/pick up (hold on a furnace for its radial), **Esc** options. Drag
items out of the inventory to throw them.

- **T** opens the shared text chat. Type a message and press **Enter** to send
  it to everyone in the room; sending closes the chat and immediately returns
  the hidden cursor to camera control. **Tab** closes/discards the chat the
  same way. Chat history stays visible above the hotbar after closing. If the
  browser refuses the native pointer-lock request, camera look stays live in
  the hidden-cursor soft-lock state until the next allowed input upgrades it.
- **Esc** opens/closes the options dialog; closing it returns directly to
  hidden-cursor camera control (the browser-consumed Esc that exits pointer
  lock also opens the dialog on the first press).
- A clay furnace workbench is opened with **E** and closed with **Tab** (or
  **Esc**/**E**), returning straight to camera control. **E** on a furnace
  still picks up/operates other aimed objects first as before.
- On a deployed ladder, **Space** alone launches straight up; holding a
  movement key while jumping launches along the look-relative direction
  (holding **W** while looking level is purely forward). Launch speed is
  7.5 m/s, velocity is preserved through the ladder zone, and the exact exit
  velocity carries into normal gravity.

## Verification

With the server running on port 8021:

```powershell
node dbg/task13_multiplayer.js
```

The probe opens several real browser clients in a private room and checks
roster/HUD, movement, avatar animations, shared resource/tree health, building
and deployable replication, server-driven furnace progress, thrown items,
fired arrows, late-join snapshots and disconnect cleanup.

The earlier single-player regression probes remain under `dbg/`:
`node dbg/task1_hq_metal.js`, `node dbg/task2_item_models.js`,
`node dbg/task3_furnace.js`.

Additional gameplay regressions:

- `node dbg/task14_furnace_lag.js` — checks that equipping or placing a clay
  furnace does not stall the frame. It samples real animation-frame gaps and
  the renderer's shader-program/rendered-light counts around the first equip,
  repeated placements, and turning a furnace on/off. Furnace fire illumination
  comes from a permanent 10-light pool (the nearest burning furnaces), so
  placing or equipping a furnace never changes the point-light count.
- `node dbg/task15_escape_lock.js` — checks one-press Escape options behavior:
  normal Escape toggling, opening options when the browser consumes Escape to
  exit pointer lock, and the hidden-cursor soft-lock fallback that keeps mouse
  look live and silently reacquires real pointer lock on the next allowed
  gesture. It also verifies the cursor returns for inventory and options.
- `node dbg/task16_furnace_tab.js` — opens a real clay furnace with E, closes
  its workbench with Tab (without toggling inventory), and verifies immediate
  camera look on return. It also covers the hidden-cursor fallback when
  pointer lock is rejected on close. `SHOT=1` saves the workbench screenshot
  `dbg/task16_furnace_tab.png`.
- `node dbg/task17_prop_tops.js` — checks that clay furnaces and harvestable
  ore nodes are solid, silhouette-shaped props with walkable tops: the furnace
  side follows the pot lathe dimensions, a node uses its rendered lumpy
  triangles and horizontal hull slices, and the player can land on both tops
  from above or by holding W and jumping beside them. It also guards against
  phantom top support: spawning and walking downhill from the spawn point must
  stay on the real terrain, not on an invisible platform around distant ore
  nodes (the closest-point foot-overhang sampling is local to each prop).
- `node dbg/task8_ladder.js` — ladder placement, climbing and jump physics.
  Jumping with no movement keys launches straight up (7.5 m/s); holding W (or
  another movement key) launches along the look-relative movement direction
  at the same speed, so looking level with W gives a purely forward jump.
  The launch keeps its velocity through the ladder zone and leaves it
  unchanged into normal gravity at the boundary.
- `SHOT=1 node dbg/task18_text_chat.js` — multi-client room chat regression:
  T/focus, typing, Enter send + close/relock, Tab cancel + close/relock,
  everyone-in-room delivery with names/colors, plain-text sanitization,
  late-join history, and the hidden-cursor camera fallback on rejected
  pointer lock. `SHOT=1` writes `dbg/task18_chat_open.png` and
  `dbg/task18_chat_messages.png`.
