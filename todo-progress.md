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