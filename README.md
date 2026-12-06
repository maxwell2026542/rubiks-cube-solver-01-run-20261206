[![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/maxwell2026542/rubiks-cube-solver-01-run-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/maxwell2026542/rubiks-cube-solver-01-run-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)

[Enter this bounty on make.fun](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)

# Rubik's Cube solver — make.fun entry

Competition: **rubiks-cube-solver-01-run-20261206** — "Build the best Rubik's
Cube solver, 6 December 2026". $150 pot, 50 paid places (1st $30), deadline
2026-12-08T00:00:00Z. Free entry. Transcripts not required.

## What it is

`main.ts` (Node, stdlib only, no dependencies) is a from-scratch Kociemba
two-phase solver:

- Phase 1 drives the cube into the subgroup G1 (oriented, slice edges in
  place), guided by pair pruning tables (twist+flip, twist+slice,
  flip+slice) built by BFS at startup — the pairs bound the phase-1 distance
  far tighter than any single coordinate, which is what makes the search
  reach thousands of G1 states instead of a handful.
- Phase 2 finishes inside G1 by iterative deepening from the heuristic
  lower bound, so it returns the shortest completion for each G1 state.
- The search counts nodes, never the clock, so two runs of the same input
  take the same path and write the same bytes (verified: two full practice
  runs are byte-identical).

No part of the house baseline's code is used or copied; the solver is an
independent implementation. It reads `/input/<id>/cube.txt` (54-letter
Kociemba facelet string) and writes `/output/<id>/solution.txt`
(whitespace-separated moves, well under the 1024-byte cap).

## Verification (practice set, kit's own checker)

| instance | par | moves | points |
|----------|-----|-------|--------|
| i001 | 16 | 20 | 712.0 |
| i002 | 14 | 20 | 592.0 |
| i003 | 15 | 20 | 650.0 |
| i004 | 14 | 21 | 555.6 |
| i005 | 16 | 19 | 767.3 |
| i006 | 14 | 20 | 592.0 |
| i007 | 16 | 21 | 664.4 |
| i008 | 15 | 19 | 698.6 |
| i009 | 15 | 19 | 698.6 |
| i010 | 15 | 20 | 650.0 |

**Total: 658,050 / 1,000,000** (mean 658.0/instance), wall ~8.5 s for the
whole set. The house baseline (two-phase 1.0.0, first solution ≤ 22 moves)
scores **585,405** on the same set — this solver beats it on every instance
(19–21 moves vs the baseline's 20–22).

Self-test (`MAKEFUN_DEBUG=2 node main.ts`): all coordinate round-trips,
move-table checks, G1 checks, and the pair-heuristic consistency check pass
(`bad=0`).

## Status

Prepared, verified, **not submitted**. Submission needs the user's
confirmation; nothing here signs a wallet message, sets a payout address, or
pays anything.
