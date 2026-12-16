# todo-progress ledger

Persistent ledger for todo.txt: one line per task with the git commit, the
verification command run, and its result. Updated as each task finishes.

Rewritten for the current todo.txt task list (3 tasks); the rows below that
referenced the older list were wiped per instructions.txt.

| # | Task | Commit | Verification command | Result |
|---|------|--------|----------------------|--------|
| 1 | Releasing Alt eases the head back to the pre-Alt viewing direction over ~0.2 s (fast, not instant) | dd00315 | node dbg/task1_altsnap.js | PASS (ALL PASS, 9 checks). Keydown cancels any in-flight tween; keyup starts a 0.2 s smoothstep tween of headYaw back to the body yaw (body yaw is never modified, so it is the return target); mouse look and blur cancel the tween; re-pressing Alt mid-tween freezes the head and a later release still settles back |
| 2 | L/U stairs: square-foundation/floor-only placement, centred snap, R 90° rotation, reference-accurate steps | 57d7b6a | node dbg/task2_stairs.js | PASS (ALL PASS, 37 checks). Triangular tile and bare ground offer no slot; hand-made slot on a triangular top refused; centred snap copies the support yaw; 18 risers of WALL_H/18, uniform edges, last tread at seat+WALL_H, footprint inside the 3 m tile; mesh census 18 rungs + 4 stringers + 1 landing; R cycles stairRot over a support and falls through to the wheel off it; stacked floor (topmost surface) and free floor_sq both seat the stairs; both pieces walk flight A, across the landing, up flight B to seat+WALL_H; removing the support cascades the stairs. dbg/shot_l.png and dbg/shot_u.png (build mode exited for the shots) match the reference composition: thin ladder rungs, side stringers, landing slab. Ambiguity note: "exactly the same as the reference" was read as the same step count and tile-relative size (18 risers, 9 per flight, WALL_H tall); the reference photos are from another game, so composition (rungs/stringers/landing) and walkability were the visual target |
| 3 | Walking speed at 70% of current (sprint unchanged) | pending | node dbg/task3_walkspeed.js | pending |