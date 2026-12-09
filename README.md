# token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/nadzirmuhamad5/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/nadzirmuhamad5/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Token Radar ranks the protocols that record no token yet by what a token would be worth if their record stayed as it is — and shows how to farm each one. It reads one sealed DefiLlama snapshot (2026-11-14, 758 protocols), covers all 40 watchlist protocols plus 158 early pre-token finds, and renders a static, no-network dashboard: a sortable, filterable board, a detail view per protocol with the model's full breakdown, a live-token comparison, and the ledger that accounts for all 758 protocols.

The model (radar-4) prices each protocol from the snapshot's own figures, as an expected value: implied value = curve × growth × maturity × odds. The curve is a Huber-robust log-log size fit on the 119 live-token peers, log10(mcap) = 3.260 + 0.488·log10(TVL), times a per-category shrunk median residual (at least 3 comps, clamped ×0.50–×2.00; categories with too few peers take the pooled vaults-and-curators residual, else 1.0). Growth is the 7-day TVL change, clamped to −50%…+150% and weighted 0.6. Maturity is the no-token age, capped at 3 years. Odds are the mean of the protocol's shrunk category token rate and its shrunk age-band token rate (each shrunk toward the 54.9% global token rate with shrink 12), clamped to 0.05–0.95. No protocol name is ever special-cased. The board ranks 198 rows with a total implied value of $668,873,818; the top row is Polymarket International at $16,463,604. The fitted curve reprices the giants down hard against the old flat multiple — Steakhouse Financial, $391.1M under radar-3, is $11.0M here ($45.2M curve value × odds 0.31).

The exclusion rule keeps the board to what the brief asks for: exchanges, versioned pools, wrapped/staked forms of a token that already trades, and bridges / liquid-staking / liquid-restaking / restaked-BTC products are set aside, never ranked (watchlist slugs are always ranked). Of the 758 protocols, 198 are ranked, 416 live-token protocols are set aside, and 144 are excluded by reason: 42 CEX, 11 versioned, 20 wrapped/staked, 71 bridge-staking.

Every validation number is computed in the run, never hand-set. The curve beats the radar-3 flat category-median baseline on both held-out tests, so it is kept (`fit.curve_accepted: true`; had it lost either test, the board would fall back to the flat multiple and say so): leave-one-out median |log error| 0.504 vs 0.745 flat; time-split 0.525 vs 0.624 flat (older→newer 0.655 vs 0.760, newer→older 0.394 vs 0.487). Slug-parity holdout: 0.554 vs the 0.25×TVL starter line's 0.699 on half A, 0.458 vs 0.675 on half B; in-sample median |log error| 0.475 vs the starter's 0.696. Launch odds predict token presence with AUC 0.784 in-sample (Brier 0.204) and 0.746 on the split-half holdout (Brier 0.214; halves 0.733 / 0.758). TVL alone barely predicts a token (AUC 0.525), so it is not used for odds. Rank ranges are P10–P90 ranks over 24 bootstrap resamples of the 119 peers (seed 20261207); one row's band does not contain its rank — Circle Gateway at #18 with a 19–74 band, because its #18 rests on a category residual clamped at ×2.00 that usually comes in lower under resampling.

Farm plans are costed per row with a verdict: on a $1,000 deposit and a 10% drop share, gross is the odds times the pro-rata share of the implied value; fees are setup gas plus one weekly gas per week held plus claim gas at the chain's numeric gas price (Ethereum $10, Solana $0.01, BSC $0.60, L2s $0.50, Polygon $0.05, default $1.25). Net is gross minus fees; FARM needs net ≥ $10, THIN needs net ≥ $0, otherwise SKIP. The board verdicts 11 FARM, 49 THIN and 138 SKIP — the biggest rows usually verdict SKIP, because a $1,000 share of a giant is worth less than the gas to farm it. Each plan has 8 steps: the 6 action steps plus a total-fees step and a verdict step that states the net, the net per hour and the thresholds.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <path-to-snapshot.json>
```

The snapshot is the sealed input the competition mounts at `/input` in the grader; locally, take it from the unpacked kit (`input/snapshot.json`). Requires Node.js 22.18 or later (standard library only, no install). The program writes `out/board.json`, `out/data.js`, `out/dashboard/`, `out/screenshots/` and `out/dossier.json`. It runs twice with identical bytes.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
