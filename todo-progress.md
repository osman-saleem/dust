# todo-progress ledger

Persistent ledger for todo.txt: one line per task with the git commit, the
verification command run, and its result. Updated as each task finishes.

| # | Task | Commit | Verification command | Result |
|---|------|--------|----------------------|--------|
| 1 | Dropped stacks return their full count on pickup | 32ee13a | node dbg/task1_stack.js | PASS (ALL PASS). Re-verified after the task 10 cone fix; the probe now aims at the item centre from the eye, since a level stare no longer targets ground items |
| 2 | Daytime 5 minutes, nighttime 5 minutes | 8711933 | node dbg/task2_day.js | PASS (ALL PASS) |
| 3 | 0.4 s pause before jumping again after landing | 16dd1f3 | node dbg/task3_jump.js | PASS (ALL PASS) |
| 4 | Sprint only while moving straight forward | eaa4c46 | node dbg/task4_sprint.js | PASS (ALL PASS) |
| 5 | Alt frees the head to look around while the body moves forward (±150°) | 4d2ded2 | node dbg/task5_alt.js | PASS (ALL PASS). Design choice: releasing Alt snaps the body yaw to the head yaw (task did not specify; instant snap, documented here) |
| 6 | Mid-air movement input is 1/5 of the current amount | 651f391 | node dbg/task6_air.js | PASS (ALL PASS) |
| 7 | L-stairs and U-stairs building blocks in the building wheel | 8001c5d | node dbg/task7_stairs.js | PASS (ALL PASS, 30 checks) |
| 8 | Radial menu matches building-radial-menu.webp style | dbc2b33 | node dbg/task8_radial.js | PASS (ALL PASS, 21 checks) |
| 9 | Inventory + hotbar match inventory-styling.webp style | c17a3f4 | node dbg/task9_inventory.js | PASS (ALL PASS, 13 checks) |
| 10 | Look directly at a thrown item to pick it up | d3e0a84 | node dbg/task10_pickup.js | PASS (ALL PASS, 8 checks). Root cause: pickup cone measured the item offset from the feet while comparing against the eye-origin view direction |

The table above tracks the previous todo.txt (tasks 1-10, all committed). The
user replaced todo.txt on 2026-12-15 with two new tasks; the rows below track
those.

## Current todo.txt (replaced 2026-12-15)

| # | Task | Commit | Verification command | Result |
|---|------|--------|----------------------|--------|
| 1 | L/U stairs sit on top of a support (never an edge) and look like the plank-and-rail references | 39887e6 | node dbg/task1_lu_stairs.js | PASS (ALL PASS, 39 checks). Redesign: seat = support top, top tread = seat + WALL_H; plank ladders with two side stringers per flight (old task7 geometry probe trimmed to wheel/UI regression). Bug fixed on the way: U flight-B stringer was anchored a full run length past the pad; now yaw+pi from the pad-side low end |
| 2 | Fix axe viewmodel to match correct-axe.jpeg | 187350e | node dbg/task2_axe.js | PASS (ALL PASS). Rework: head/bevel Shape coords now scale with `scale` (was a scaling bug); head reshaped to a wide bit-dipping wedge with a thin pale band defining the cutting edge; bevel is a sliver hugging the edge (its full cap used to draw over the head because viewmodel materials have depthTest off); head+bevel tilt so the bit dips lower-left like the reference |