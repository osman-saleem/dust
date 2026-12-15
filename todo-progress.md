# todo-progress ledger

Persistent ledger for todo.txt: one line per task with the git commit, the
verification command run, and its result. Updated as each task finishes.

| # | Task | Commit | Verification command | Result |
|---|------|--------|----------------------|--------|
| 1 | L/U stairs sit on top of a support (never a foundation edge) and look like the plank-and-rail references | 39887e6 | node dbg/task1_lu_stairs.js | PASS (ALL PASS, 39 checks). Redesign: seat = support top, top tread = seat + WALL_H; plank ladders with two side stringers per flight; fixed U flight-B stringer anchoring bug (yaw+pi from the pad-side low end) |
| 2 | Fix axe viewmodel to match correct-axe.jpeg | 187350e | node dbg/task2_axe.js | PASS (ALL PASS). Rework: head/bevel Shape coords now scale with `scale`; head reshaped to a wide bit-dipping wedge with a thin pale band defining the cutting edge; bevel is a sliver hugging the edge (viewmodel materials have depthTest off, so its full cap used to draw over the head); head+bevel tilt so the bit dips lower-left like the reference |