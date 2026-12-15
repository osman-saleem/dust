# todo-progress ledger

Persistent ledger for todo.txt: one line per task with the git commit, the
verification command run, and its result. Updated as each task finishes.

Rewritten for the current todo.txt task list (3 tasks); the rows below that
referenced the older list were wiped per instructions.txt.

| # | Task | Commit | Verification command | Result |
|---|------|--------|----------------------|--------|
| 1 | Releasing Alt eases the head back to the pre-Alt viewing direction over ~0.2 s (fast, not instant) | dd00315 | node dbg/task1_altsnap.js | PASS (ALL PASS, 9 checks). Keydown cancels any in-flight tween; keyup starts a 0.2 s smoothstep tween of headYaw back to the body yaw (body yaw is never modified, so it is the return target); mouse look and blur cancel the tween; re-pressing Alt mid-tween freezes the head and a later release still settles back |
| 2 | L/U stairs: square-foundation/floor-only placement, centred snap, R 90° rotation, reference-accurate steps | pending | node dbg/task2_stairs.js | pending |
| 3 | Walking speed at 70% of current (sprint unchanged) | pending | node dbg/task3_walkspeed.js | pending |