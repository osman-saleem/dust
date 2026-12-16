# todo-progress ledger

Current todo.txt run (12 tasks). One row per task; updated as each task is verified and committed. The prior run's ledger was wiped for this new list.

| # | Task | Commit | Verification command | Result |
|---|------|--------|----------------------|--------|
| 1 | Sway held item while moving; faster when sprinting | a9af752 | `SHOT=1 node dbg/task1_held_sway.js` | PASS (14/14). Added a smoothed, camera-local locomotion sway to every held viewmodel: walking cadence 8.4 rad/s (~1.34 Hz) with x/y/z translation peaks 0.018/0.014/0.004 m and pitch/yaw/roll 0.012/0.006/0.028 rad; sprinting cadence 13.6 rad/s (~2.16 Hz) with stronger peaks 0.030/0.024/0.007 m and 0.020/0.010/0.046 rad. Measured walk rate 8.399 rad/s and sprint 13.536 rad/s (1.61x faster), walk x range 0.0354 m vs sprint 0.0595 m, and actual camera-child group ranges match. Strafe also sways; blend reaches zero and the axe returns exactly to its default pose after stopping. Screenshots `dbg/task1_sway_walk.png` and `dbg/task1_sway_sprint.png` inspected. Reasonable choice: locomotion bobs the viewmodel around its normal rest pose while grounded; a short ease-out fades it back to default when stopping. |
