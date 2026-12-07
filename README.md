# Rubik's Cube Solver

[![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/wszc180/rubiks-cube-solver/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/wszc180/rubiks-cube-solver/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)

A 3x3x3 Rubik's Cube solver written from scratch for the [make.fun bounty](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206) "Build the best Rubik's Cube solver". One run of `main.ts` (Node 22) solves all 10 instances of a set in well under the 60-second wall budget, deterministically.

## How it works

A Kociemba two-phase solver, implemented from scratch in this repository:

- **Phase 1** drives the cube into subgroup H (all edges oriented, all corners oriented, E-slice edges in the E slice) with an IDA* search over the twist (2187), flip (2048) and slice (495) coordinates, guided by three pairwise pruning tables built at start-up by breadth-first search.
- **Phase 2** solves inside H using only U/D quarter turns and R/L/F/B half turns, over corner permutation (40320), edge permutation (40320) and slice permutation (24), guided by two combined pruning tables.
- **Leaf pool**: phase-1 states in H are collected per depth (capped, budget-aware) and reused across improvement attempts, so the search tries many phase-1 leaves with cheap phase-2 probes instead of re-walking the phase-1 tree.
- **Inverse-cube second attempt**: when the first result is 21 moves or longer, the solver also solves the inverse cube with the remaining node budget and keeps the shorter of the two (the inverted solution solves the original cube).
- **Deterministic by construction**: search effort is bounded by fixed node counts only — no wall clock, no randomness, no network, no files outside `/input` and `/output`. Two runs produce byte-identical `solution.txt` files.

## Practice set results

Measured locally on the kit's practice set (10 cubes, par 14–16), scored with the kit's own checker:

| instance | moves | points |
|----------|-------|--------|
| i001 | 21 | 664,399 |
| i002 | 20 | 592,000 |
| i003 | 21 | 608,163 |
| i004 | 20 | 592,000 |
| i005 | 19 | 767,313 |
| i006 | 21 | 555,556 |
| i007 | 22 | 623,140 |
| i008 | 19 | 698,615 |
| i009 | 20 | 650,000 |
| i010 | 16 | 903,125 |

Total **665,431 / 1,000,000** (average 19.9 moves), against the house baseline two-phase 1.0.0's 585,405 on the same set. Whole run takes about 11 seconds.

## Run

```sh
node main.ts
```

It reads `/input/<id>/cube.txt` and writes `/output/<id>/solution.txt` for every instance id (or `MAKEFUN_INPUT_DIR` / `MAKEFUN_OUTPUT_DIR` when set). No dependencies, no build step.

## Licence

MIT — see [LICENSE](LICENSE).
