# todo-progress ledger

Current todo.txt run (9 tasks). One row per task; updated as each task is verified and committed.

| # | Task | Commit | Verification command | Result |
|---|------|--------|----------------------|--------|
| 1 | Keep sprint momentum through jumps; limited WASD air influence | 2c3bd6e | node dbg/task1_sprint_jump.js | PASS (9 checks). Reasonable choice: air input is a small steering acceleration (capped at the old AIR_MOVE fraction of input speed) layered on carried momentum, never drag toward a low air target. Sprint jump with W+Shift held kept 10.991 m/s at 140/300 ms; no-input kept 10.992; W from rest reached 0.910; A in flight added 0.91 sideways; grounded sprint unchanged. Existing dbg/task4_sprint.js (6) and dbg/task6_air.js (5) also PASS |
| 2 | Enforce Alt-head yaw limit against fast mouse movement | pending | pending | pending |
| 3 | Smaller tree-hit decal that wraps onto the trunk surface | pending | pending | pending |
| 4 | Remove invisible barrier at top of U/L stairs joining a floor | pending | pending | pending |
| 5 | Ceiling head collision and solid stair collision matching the visual shape | pending | pending | pending |
| 6 | Look-based placement: nearest visible aimed candidate, no U-cycling | pending | pending | pending |
| 7 | Consistent smooth landing/sliding on rocks, logs and terrain | pending | pending | pending |
| 8 | Hold-RMB building radial with release selection, centered cursor, R rotates stairs | pending | pending | pending |
| 9 | Double all UI except the escape menu | pending | pending | pending |
