# token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/nadzirmuhamad5/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/nadzirmuhamad5/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Token Radar ranks the protocols that record no token yet by what a token would be worth if their record stayed as it is — and shows how to farm each one. It reads one sealed DefiLlama snapshot (2026-11-14, 758 protocols), covers all 40 watchlist protocols plus 186 early pre-token finds below the floor, and renders a static, no-network dashboard: a sortable, filterable board, a detail view per protocol with the model's full breakdown, a live-token comparison, and the comps table the values are priced from.

The model (radar-2) prices each protocol from the snapshot's own figures: implied value = TVL × comps multiple × growth × maturity. The comps multiple is the median market-cap-to-TVL ratio of the live-token protocols in the same category, recomputed from the snapshot on every run (at least 3 comps, else the global median), clamped to 0.05–1.5. Growth is the 7-day TVL change, clamped to −50%…+150% and weighted 0.6. Maturity is the no-token age, capped at 3 years. No protocol name is ever special-cased. Farm plans are built from each protocol's own record — category, chains, TVL and age — with a capital tier, a weekly action, a hold period and a claim step.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <path-to-snapshot.json>
```

The snapshot is the sealed input the competition mounts at `/input` in the grader; locally, take it from the unpacked kit (`input/snapshot.json`). Requires Node.js 22.18 or later (standard library only, no install). The program writes `out/board.json`, `out/data.js`, `out/dashboard/`, `out/screenshots/` and `out/dossier.json`. It runs twice with identical bytes.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
