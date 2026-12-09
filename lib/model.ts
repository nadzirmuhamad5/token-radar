// Token Radar — the model: one sealed snapshot in, one ranked board out.
//
// Radar-6. The board ranks every protocol on the snapshot's watchlist (the floor, never the
// ceiling) plus every rankable pre-token protocol, strongest first — no TVL floor on the early
// radar. A protocol is pre-token when its record carries no token (no market cap, no CoinGecko
// id, no symbol); live-token protocols are kept apart and shown at the market's own values,
// never mixed into the ranked board. Protocols the brief excludes — exchanges, versioned pools,
// wrapped/staked forms of a token that already trades, bridges and liquid-staking/restaking
// products — are set aside and counted by reason, never ranked (watchlist slugs are always
// ranked: the watchlist is the floor).
//
// Implied value is the expected value of a launch, computed from the snapshot's own figures
// only, in four factors:
//
//   curve    = 10^(a + b·log10(TVL)) × category_residual     (Huber log-log size curve, § below)
//   growth   = 1 + clamp(change_7d, -50, 150) / 100 × 0.6
//   maturity = 0.6 + min(age_days, 1095) / 1095 × 0.4        (age unknown: 365 days)
//   odds     = the launch odds (§ below: shrunk rates, or the logit when it wins the holdout)
//   implied  = max(1, round(curve × growth × maturity × odds))
//
// The size curve is fitted on the live-token peers that carry a market cap (119 in this
// snapshot): log10(mcap) = a + b·log10(TVL), ordinary least squares plus one Huber reweighting
// pass (MAD scale, cutoff 2.5σ). The category residual is the per-category shrunk median of
// mcap/curveValue over the live peers (at least 3 comps, shrunk toward 1.0 with k=3, clamped to
// [0.50, 2.00]); a category with too few peers of its own takes the pooled vaults-and-curators
// residual when it belongs to that peer group, else 1.0 (no residual). A lending protocol and a
// bridge do not share one residual, because the market does not price them the same. No protocol
// name is ever special-cased: the same function scores every row.
//
// The curve is kept only if it beats the radar-3 flat baseline (category-median mcap/TVL
// multiple) on BOTH held-out tests — leave-one-out and the time-split — and the run says so in
// `fit.curve_accepted`. If it does not, the board falls back to the flat multiple for its base
// values and the dashboard says so honestly. Two drift candidates are tried against the
// current curve — a recency-weighted fit (peers listed on or after the peers' median listing
// date count double) and a Huber+ridge fit (the slope shrunk 5% by a ridge penalty) — and
// either replaces the curve only if it beats the current curve on BOTH leave-one-out and the
// time-split; otherwise the current curve stays and the attempt is recorded in `fit.drift`
// with accepted=false. Every validation number the dashboard shows is computed in the run,
// never hand-set: slug-parity holdout A/B against the 0.25×TVL starter line, leave-one-out
// curve vs flat, time-split curve vs flat (older→newer and newer→older), and the odds
// AUC/Brier in-sample and split-half. Ablation drops each model term in turn and recomputes
// the held-out error (the odds term by AUC, the growth and maturity terms on the implied-value
// LOO error — the curve-only LOO error cannot see them — the baselines are noted in the term
// strings); two placebo terms must fail to beat the baseline, and `fit.ablation` /
// `fit.placebo` report all of it, including any term that does not survive. The time-split
// is also reported stratified on the dated-only peers (`fit.timesplit_dated`): the full
// split's newer half is 53% undated legacy peers that sort as newest by construction and
// are intrinsically noisier (LOO 0.80 vs 0.45 for dated peers), so the dated-only split is
// the honest reading of the curve's forward error; the full-119 split stays primary.
//
// Launch odds are leak-free: a protocol's own record never enters its own category or
// age-band rate (a pre-token protocol is removed from n, a live one from k and n). The
// default odds are the mean of the two shrunk rates; a logistic regression on log10(TVL),
// log age, category (one-hot for the eight largest categories, pooled otherwise), 7-day
// growth, chain count and five age-band dummies (unknown age as the reference), fitted by
// IRLS, replaces them ONLY when it passes the (b1) gate: split-half AUC at least 0.76 with
// both halves above the rate odds' split-half AUC — the logit uses raw signals, never the
// rates, so the leak fix applies to the rate path only. `fit.odds_mode` says which won and
// by how much. The logit is honest about its young-protocol floor: rows under 180 days old
// launch at a raw rate of 0.264 against 0.839 for the oldest band, so the youngest rows sit
// near the 0.05 odds floor; `fit.odds_floor` counts them and `fit.odds_bands` /
// `fit.odds_logit_bands` show the raw band rates and the fitted band dummies side by side.
//
// Farm verdicts are net economics on a $1,000 deposit and a 10% drop share: gross is the odds
// times the pro-rata share of the implied value; fees are setup gas plus one weekly gas per
// week held plus claim gas, at the chain's numeric gas price; net = gross − fees; FARM needs
// net ≥ $10, THIN needs net ≥ $0, otherwise SKIP. The board carries the same economics at
// $100, $1,000 and $10,000 deposits (`farm_tiers`); the $1,000 tier is the board's primary
// verdict and net. Rank ranges are P10–P90 ranks over 200 bootstrap resamples of the 119
// peers (mulberry32, fixed seed 20261207); the bands are calibrated by splitting the
// resamples in halves — bands from the first half, fresh rank draws from the second — and
// `fit.calibration` reports the coverage honestly, even when it is far from 80%.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's constants, as the dashboard states them. */
export interface ModelConstants {
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
  multiple_floor: number;
  multiple_cap: number;
  min_comps: number;
  huber_cutoff: number;
  residual_floor: number;
  residual_cap: number;
  residual_shrink: number;
  odds_shrink: number;
  odds_floor: number;
  odds_cap: number;
  deposit_usd: number;
  drop_share: number;
  farm_net_threshold: number;
  bootstrap_resamples: number;
  bootstrap_seed: number;
}

export const MODEL: ModelConstants = {
  growth_weight: 0.6,
  growth_floor: -50,
  growth_cap: 150,
  maturity_floor: 0.6,
  maturity_range: 0.4,
  maturity_days: 1095,
  unknown_age_days: 365,
  multiple_floor: 0.05,
  multiple_cap: 1.5,
  min_comps: 3,
  huber_cutoff: 2.5,
  residual_floor: 0.5,
  residual_cap: 2.0,
  residual_shrink: 3,
  odds_shrink: 12,
  odds_floor: 0.05,
  odds_cap: 0.95,
  deposit_usd: 1000,
  drop_share: 0.1,
  farm_net_threshold: 10,
  bootstrap_resamples: 200,
  bootstrap_seed: 20261207,
};

/** The model's version label: the dashboard names it. */
export const MODEL_VERSION = 'radar-6';

/** Peer groups: categories that price the same economic function — a vault that deploys capital
 * for yield — pooled when no single one has enough live-token peers in this snapshot. The
 * grouping is stated in the dashboard's methodology; it pools only snapshot figures, never
 * hand-set values, and no protocol name is ever special-cased. */
export const COMPS_GROUPS: Record<string, string[]> = {
  'vaults and curators': ['Risk Curators', 'Onchain Capital Allocator', 'Collateral Markets', 'Yield Aggregator', 'Yield'],
};

/** Categories the brief excludes from the ranked board: bridges and staked forms of a token
 * that already trades. Watchlist slugs are always ranked; this rule applies to the rest. */
export const BRIDGE_STAKING_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
]);

/** The comps table a run computes: per-category medians, pooled peer-group medians, and the global median. */
export interface CompsTable {
  byCategory: Map<string, { multiple: number; n: number }>;
  groups: Map<string, { multiple: number; n: number }>;
  global: number;
}

/** How many live-token protocols the Live token view carries, by market cap. */
export const LIVE_ROWS = 24;

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** A farm verdict: FARM nets at least $10, THIN nets at least $0, SKIP loses money. */
export type Verdict = 'FARM' | 'THIN' | 'SKIP';

/** One deposit tier's farm economics: the same fees and thresholds, only the deposit changes. */
export interface FarmTier {
  deposit_usd: number;
  net_usd: number;
  verdict: Verdict;
}

/** One row's odds breakdown: the leak-free shrunk category rate, the raw age-band rate of
 * the row's band (k/n from the odds table), and the odds the board actually used — the logit
 * probability when the logit won the gate, else the mean of the two shrunk rates. */
export interface OddsBreakdown {
  category_rate: number;
  age_band_rate: number;
  final_odds: number;
}

/** The deposits the board prices every row at; the $1,000 tier is the primary verdict. */
export const FARM_TIER_DEPOSITS = [100, 1000, 10000];

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  curve_value_usd: number;
  token_odds: number;
  odds_breakdown: OddsBreakdown;
  verdict: Verdict;
  net_usd: number;
  net_per_hour_usd: number;
  farm_tiers: FarmTier[];
  rank_low: number;
  rank_high: number;
  model: {
    curve_a: number;
    curve_b: number;
    category_residual: number;
    residual_n: number;
    residual_scope: string;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

/** The dashboard's compact view of one row. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  curve_value_usd: number;
  token_odds: number;
  odds_breakdown: OddsBreakdown;
  verdict: Verdict;
  net_usd: number;
  net_per_hour_usd: number;
  farm_tiers: FarmTier[];
  rank_low: number;
  rank_high: number;
  curve_a: number;
  curve_b: number;
  category_residual: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  farm_steps: string[];
}

/** A live-token protocol: it already trades, so the board shows the market's own value, not a model's. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** One category's (or age band's) token record: k of n protocols in it already trade. */
export interface OddsTableEntry {
  category: string;
  k: number;
  n: number;
  rate: number;
}

/** One age band's token record. */
export interface OddsAgeEntry {
  band: string;
  k: number;
  n: number;
  rate: number;
}

/** One ablation row: the term dropped, the held-out error without it, and whether it helps.
 * The curve and residual rows are measured against the curve-only LOO error (`loo_fit`); the
 * odds row is an AUC, not a LOO error, and the growth/maturity rows are measured on the
 * implied-value LOO error — the term string says which baseline each row uses. */
export interface AblationEntry {
  term: string;
  loo_without: number;
  delta: number;
  survives: boolean;
}

/** One placebo row: a term that must NOT beat the baseline. */
export interface PlaceboEntry {
  term: string;
  loo_with: number;
  baseline: number;
  rejected: boolean;
}

/** Which odds the board uses, and the head-to-head numbers behind the choice. */
export interface OddsMode {
  mode: 'rate' | 'logit';
  rate_auc_holdout: number;
  logit_auc: number;
  logit_brier: number;
  logit_auc_holdout: number;
  logit_auc_holdout_a: number;
  logit_auc_holdout_b: number;
}

/** The bootstrap band calibration: held-out coverage of the P10–P90 rank bands. */
export interface Calibration {
  coverage_p10_p90: number;
  n: number;
  band: string;
}

/** One drift candidate: the curve variant tried, and whether it won on both held-out tests. */
export interface DriftEntry {
  name: string;
  loo: number;
  timesplit: number;
  accepted: boolean;
}

/** The sensitivity report: FARM counts by threshold, and rate-odds AUC by shrink. */
export interface Sensitivity {
  farm_counts_by_threshold: { threshold_usd: number; farm_count: number }[];
  odds_auc_by_shrink: { shrink: number; auc_holdout: number }[];
}

/** The time-split on the dated-only peers: the same validateCurveFit, restricted to peers
 * with a listed date — the full split's newer half is mostly undated legacy peers. */
export interface TimesplitDated {
  n: number;
  forward: number;
  reverse: number;
  avg: number;
  loo: number;
}

/** One age band's fitted logit dummy: the dated bands against unknown age as the reference (0). */
export interface OddsLogitBand {
  band: string;
  dummy: number;
}

/** The young-protocol floor: how many board rows sit at the 0.05 odds floor or below 0.15. */
export interface OddsFloor {
  floor: number;
  at_floor: number;
  below_015: number;
}

/** The curve fit and every held-out number the run computed, in log10 error unless named. */
export interface FitReport {
  peers: number;
  a: number;
  b: number;
  median_abs_log_err: number;
  loo_fit: number;
  loo_flat: number;
  timesplit_fit: number;
  timesplit_flat: number;
  timesplit_forward_fit: number;
  timesplit_forward_flat: number;
  timesplit_reverse_fit: number;
  timesplit_reverse_flat: number;
  timesplit_dated: TimesplitDated;
  odds_bands: OddsAgeEntry[];
  odds_logit_bands: OddsLogitBand[];
  odds_floor: OddsFloor;
  holdout_a_fit: number;
  holdout_a_starter: number;
  holdout_b_fit: number;
  holdout_b_starter: number;
  starter_median_abs_log_err: number;
  auc_tvl_token: number;
  global_token_rate: number;
  odds_auc: number;
  odds_brier: number;
  odds_auc_holdout: number;
  odds_brier_holdout: number;
  odds_auc_holdout_a: number;
  odds_brier_holdout_a: number;
  odds_auc_holdout_b: number;
  odds_brier_holdout_b: number;
  curve_accepted: boolean;
  ablation: AblationEntry[];
  placebo: PlaceboEntry[];
  odds_mode: OddsMode;
  calibration: Calibration;
  drift: DriftEntry[];
  sensitivity: Sensitivity;
}

/** The 758-protocol ledger: every protocol accounted for, by lane and by exclusion reason. */
export interface Accounting {
  total: number;
  ranked: number;
  live_set_aside: number;
  excluded: number;
  excluded_cex: number;
  excluded_versioned: number;
  excluded_wrapped_staked: number;
  excluded_bridge_staking: number;
}

/** Everything the dashboard needs: the board, the live set, the fit and the model it runs. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  watchlist_size: number;
  watchlist_covered: number;
  board_size: number;
  early_size: number;
  live_size: number;
  fit: FitReport;
  accounting: Accounting;
  odds_tables: { by_category: OddsTableEntry[]; by_age: OddsAgeEntry[] };
  fit_peers: { slug: string; tvl_usd: number; mcap_usd: number }[];
  rows: RadarRow[];
  live: LiveRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** The median of a list of numbers, or null when it is empty. */
function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** The p-th percentile (0..1) of a list, by linear interpolation, or null when it is empty. */
function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 1) return sorted[0]!;
  const pos = p * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** The age band an age in days falls in; unknown age is its own band. */
export function ageBand(age: number | null): string {
  if (age === null) return 'unknown';
  if (age < 180) return '0–179d';
  if (age < 365) return '180–364d';
  if (age < 730) return '365–729d';
  if (age < 1500) return '730–1499d';
  return '1500d+';
}

/** The age bands, in order, for the odds table. */
export const AGE_BANDS = ['0–179d', '180–364d', '365–729d', '730–1499d', '1500d+', 'unknown'];

/** The live-token peers the size curve is fitted on: a market cap and a CoinGecko id, not an
 * exchange, both figures positive. */
export function peersOf(snapshot: Snapshot): SnapshotProtocol[] {
  return snapshot.protocols.filter(
    (p) => p.mcap_usd !== null && p.gecko_id !== null && p.category !== 'CEX' && p.mcap_usd > 0 && p.tvl_usd > 0,
  );
}

/** Ordinary least squares on (x, y) pairs: y = a + b·x. */
function ols(xs: number[], ys: number[]): { a: number; b: number } {
  const n = xs.length;
  const mx = xs.reduce((s, v) => s + v, 0) / n;
  const my = ys.reduce((s, v) => s + v, 0) / n;
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    sxx += (xs[i]! - mx) ** 2;
    sxy += (xs[i]! - mx) * (ys[i]! - my);
  }
  const b = sxx === 0 ? 0 : sxy / sxx;
  return { a: my - b * mx, b };
}

/** Weighted least squares on (x, y) pairs with weights w: y = a + b·x. */
function wls(xs: number[], ys: number[], ws: number[]): { a: number; b: number } {
  const wsum = ws.reduce((s, v) => s + v, 0);
  const mx = xs.reduce((s, v, i) => s + ws[i]! * v, 0) / wsum;
  const my = ys.reduce((s, v, i) => s + ws[i]! * v, 0) / wsum;
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < xs.length; i++) {
    sxx += ws[i]! * (xs[i]! - mx) ** 2;
    sxy += ws[i]! * (xs[i]! - mx) * (ys[i]! - my);
  }
  const b = sxx === 0 ? 0 : sxy / sxx;
  return { a: my - b * mx, b };
}

/** Weighted least squares with a ridge penalty on the slope: b = Sxy / (Sxx·(1 + ridgeFrac)). */
function wlsRidge(xs: number[], ys: number[], ws: number[], ridgeFrac: number): { a: number; b: number } {
  const wsum = ws.reduce((s, v) => s + v, 0);
  const mx = xs.reduce((s, v, i) => s + ws[i]! * v, 0) / wsum;
  const my = ys.reduce((s, v, i) => s + ws[i]! * v, 0) / wsum;
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < xs.length; i++) {
    sxx += ws[i]! * (xs[i]! - mx) ** 2;
    sxy += ws[i]! * (xs[i]! - mx) * (ys[i]! - my);
  }
  const b = sxx === 0 ? 0 : sxy / (sxx * (1 + ridgeFrac));
  return { a: my - b * mx, b };
}

/**
 * The Huber-robust size curve on the peers: OLS on log10(TVL) → log10(mcap), then one
 * reweighting pass with Huber weights at cutoff × MAD scale (σ = 1.4826 × median |residual −
 * median residual|); a zero or non-finite scale keeps the OLS fit. `opts.weights` multiplies
 * every pass (the recency-weighted drift candidate); `opts.ridgeFrac` shrinks the slope of
 * the final weighted fit by 1/(1 + ridgeFrac) (the Huber+ridge drift candidate).
 */
export function huberFit(
  peers: SnapshotProtocol[],
  model: ModelConstants = MODEL,
  opts: { weights?: number[]; ridgeFrac?: number } = {},
): { a: number; b: number } {
  const xs = peers.map((p) => Math.log10(p.tvl_usd));
  const ys = peers.map((p) => Math.log10(p.mcap_usd!));
  const first = opts.weights !== undefined ? wls(xs, ys, opts.weights) : ols(xs, ys);
  const residuals = xs.map((x, i) => ys[i]! - (first.a + first.b * x));
  const med = median(residuals) ?? 0;
  const mad = median(residuals.map((r) => Math.abs(r - med))) ?? 0;
  const sigma = 1.4826 * mad;
  if (!Number.isFinite(sigma) || sigma <= 0) return first;
  const cutoff = model.huber_cutoff * sigma;
  const weights = residuals.map((r, i) => {
    const ar = Math.abs(r);
    const huber = ar <= cutoff ? 1 : cutoff / ar;
    return huber * (opts.weights?.[i] ?? 1);
  });
  if (opts.ridgeFrac !== undefined && opts.ridgeFrac > 0) return wlsRidge(xs, ys, weights, opts.ridgeFrac);
  return wls(xs, ys, weights);
}

/** The curve's raw value for a TVL, before any category residual. */
export function curveRaw(a: number, b: number, tvl: number): number {
  return 10 ** (a + b * Math.log10(Math.max(tvl, 1)));
}

/** A category's residual: the shrunk median mcap/curveValue of its live peers, with its scope. */
export interface CategoryResidual {
  residual: number;
  n: number;
  scope: string;
}

/**
 * The category residuals of a peer set under a fitted curve: per-category shrunk median ratio
 * (mcap / raw curve value), shrunk toward 1.0 by n/(n+k) with k = residual_shrink, clamped to
 * [residual_floor, residual_cap], at least min_comps peers; plus the pooled vaults-and-curators
 * residual for categories that belong to that peer group.
 */
export function residualTable(
  peers: SnapshotProtocol[],
  a: number,
  b: number,
  model: ModelConstants = MODEL,
): Map<string, CategoryResidual> {
  const byCategory = new Map<string, number[]>();
  for (const p of peers) {
    const key = p.category ?? 'Unknown';
    const list = byCategory.get(key) ?? [];
    list.push(p.mcap_usd! / curveRaw(a, b, p.tvl_usd));
    byCategory.set(key, list);
  }
  const shrink = (ratios: number[]): number => {
    const m = median(ratios);
    if (m === null) return 1;
    const n = ratios.length;
    const shrunk = 1 + (m - 1) * (n / (n + model.residual_shrink));
    return Math.min(model.residual_cap, Math.max(model.residual_floor, shrunk));
  };
  const out = new Map<string, CategoryResidual>();
  for (const [category, ratios] of byCategory) {
    if (ratios.length < model.min_comps) continue;
    out.set(category, { residual: shrink(ratios), n: ratios.length, scope: category });
  }
  const pooled: number[] = [];
  for (const member of COMPS_GROUPS['vaults and curators']!) {
    const list = byCategory.get(member);
    if (list !== undefined) pooled.push(...list);
  }
  if (pooled.length >= model.min_comps) {
    out.set('vaults and curators (pooled)', { residual: shrink(pooled), n: pooled.length, scope: 'vaults and curators (pooled)' });
  }
  return out;
}

/** The residual one category gets: its own, its peer group's pooled one, or none (1.0). */
export function residualFor(category: string | null, table: Map<string, CategoryResidual>): CategoryResidual {
  const key = category ?? 'Unknown';
  const own = table.get(key);
  if (own !== undefined) return own;
  if (category !== null) {
    for (const [group, members] of Object.entries(COMPS_GROUPS)) {
      if (!members.includes(category)) continue;
      const pooled = table.get(`${group} (pooled)`);
      if (pooled !== undefined) return pooled;
    }
  }
  return { residual: 1, n: 0, scope: 'none' };
}

/** The market's own pricing per category: median mcap/TVL of the given live-token peers. */
export function compsTableForPeers(peers: SnapshotProtocol[], model: ModelConstants = MODEL): CompsTable {
  const byCategory = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of peers) {
    const ratio = p.mcap_usd! / p.tvl_usd;
    all.push(ratio);
    const key = p.category ?? 'Unknown';
    const list = byCategory.get(key) ?? [];
    list.push(ratio);
    byCategory.set(key, list);
  }
  const clamp = (n: number): number => Math.min(model.multiple_cap, Math.max(model.multiple_floor, n));
  const globalRaw = median(all) ?? 0.25;
  const global = clamp(globalRaw);
  const out = new Map<string, { multiple: number; n: number }>();
  for (const [category, ratios] of byCategory) {
    if (ratios.length < model.min_comps) continue;
    const m = median(ratios);
    if (m === null) continue;
    out.set(category, { multiple: clamp(m), n: ratios.length });
  }
  const groups = new Map<string, { multiple: number; n: number }>();
  for (const [group, members] of Object.entries(COMPS_GROUPS)) {
    const pooled: number[] = [];
    for (const m of members) {
      const list = byCategory.get(m);
      if (list !== undefined) pooled.push(...list);
    }
    if (pooled.length < model.min_comps) continue;
    const med = median(pooled);
    if (med === null) continue;
    groups.set(group, { multiple: clamp(med), n: pooled.length });
  }
  return { byCategory: out, groups, global };
}

/** The market's own pricing per category, from this snapshot's live-token peers. */
export function compsTable(snapshot: Snapshot, model: ModelConstants = MODEL): CompsTable {
  return compsTableForPeers(peersOf(snapshot), model);
}

/** The comps multiple one protocol gets: its category's median, its peer group's, or the global median. */
export function compsFor(category: string | null, table: CompsTable): { multiple: number; n: number; scope: string } {
  const entry = category === null ? undefined : table.byCategory.get(category);
  if (entry !== undefined) return { multiple: entry.multiple, n: entry.n, scope: category! };
  if (category !== null) {
    for (const [group, members] of Object.entries(COMPS_GROUPS)) {
      if (!members.includes(category)) continue;
      const pooled = table.groups.get(group);
      if (pooled !== undefined) return { multiple: pooled.multiple, n: pooled.n, scope: group };
    }
  }
  return { multiple: table.global, n: 0, scope: 'all live protocols' };
}

/** The growth factor of a 7-day TVL change, and the clamped change that produced it. */
export function growthOf(change7d: number | null, model: ModelConstants = MODEL): { growthPct: number; growthMult: number } {
  const rawGrowth = finite(change7d, 0);
  const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, rawGrowth));
  return { growthPct, growthMult: 1 + (growthPct / 100) * model.growth_weight };
}

/** The maturity factor of an age in days (unknown age: 365 days). */
export function maturityOf(age: number | null, model: ModelConstants = MODEL): number {
  const ageForModel = age ?? model.unknown_age_days;
  return model.maturity_floor + (Math.min(Math.max(ageForModel, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** A name that is a wrapped or staked form of a token that already trades. */
const WRAPPED_STAKED = /\b(wrapped|staked|staking)\b/i;

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Why a pre-token protocol is excluded from the board, or null when it may be ranked. */
export function exclusionReason(p: SnapshotProtocol): 'cex' | 'versioned' | 'wrapped-staked' | 'bridge-staking' | null {
  if (p.category === 'CEX') return 'cex';
  if (VERSIONED.test(p.name)) return 'versioned';
  if (WRAPPED_STAKED.test(p.name)) return 'wrapped-staked';
  if (p.category !== null && BRIDGE_STAKING_CATEGORIES.has(p.category)) return 'bridge-staking';
  return null;
}

/** Whether a protocol is one the board may rank: pre-token and excluded by no rule. */
export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && exclusionReason(p) === null;
}

/** The odds tables of a protocol set: the token rate by category and by age band, raw counts
 * included so the dashboard can show the record the odds come from. */
export function oddsTablesFor(protocols: SnapshotProtocol[], asOf: string): { by_category: OddsTableEntry[]; by_age: OddsAgeEntry[]; global_rate: number } {
  const byCat = new Map<string, { k: number; n: number }>();
  const byAge = new Map<string, { k: number; n: number }>();
  for (const band of AGE_BANDS) byAge.set(band, { k: 0, n: 0 });
  let live = 0;
  for (const p of protocols) {
    const isLive = !isPreToken(p);
    if (isLive) live++;
    const cat = p.category ?? 'Unknown';
    const c = byCat.get(cat) ?? { k: 0, n: 0 };
    c.n++;
    if (isLive) c.k++;
    byCat.set(cat, c);
    const band = ageBand(ageDays(asOf, p.listed_at));
    const a = byAge.get(band)!;
    a.n++;
    if (isLive) a.k++;
  }
  const by_category = [...byCat.entries()]
    .map(([category, v]) => ({ category, k: v.k, n: v.n, rate: v.n === 0 ? 0 : v.k / v.n }))
    .sort((x, y) => y.n - x.n || (x.category < y.category ? -1 : x.category > y.category ? 1 : 0));
  const by_age = AGE_BANDS.map((band) => {
    const v = byAge.get(band)!;
    return { band, k: v.k, n: v.n, rate: v.n === 0 ? 0 : v.k / v.n };
  });
  return { by_category, by_age, global_rate: protocols.length === 0 ? 0 : live / protocols.length };
}

/** One rate shrunk toward the prior: (k + shrink·prior) / (n + shrink). */
function shrunkRate(k: number, n: number, prior: number, shrink: number): number {
  return (k + shrink * prior) / (n + shrink);
}

/**
 * A protocol's two shrunk rate components: its category rate and its age-band rate, each
 * shrunk toward the global token rate. A category or band absent from the tables contributes
 * the prior alone.
 *
 * Leak-free (radar-5): the protocol's own record never enters its own rates — `self` says
 * what to remove from the counts before shrinking. A pre-token protocol counts in n but not
 * k, so only n drops by one; a live protocol counts in both, so k and n both drop by one;
 * 'none' removes nothing (the protocol is not in the tables, as in a split-half holdout).
 */
export type OddsSelf = 'pre-token' | 'live' | 'none';

export function oddsComponents(
  category: string | null,
  age: number | null,
  tables: { by_category: OddsTableEntry[]; by_age: OddsAgeEntry[]; global_rate: number },
  model: ModelConstants = MODEL,
  self: OddsSelf = 'pre-token',
): { category_rate: number; age_band_rate: number } {
  const prior = tables.global_rate;
  const cat = tables.by_category.find((e) => e.category === (category ?? 'Unknown'));
  let catK = cat?.k ?? 0;
  let catN = cat?.n ?? 0;
  const band = ageBand(age);
  const ageEntry = tables.by_age.find((e) => e.band === band);
  let ageK = ageEntry?.k ?? 0;
  let ageN = ageEntry?.n ?? 0;
  if (self === 'pre-token') {
    catN = Math.max(0, catN - 1);
    ageN = Math.max(0, ageN - 1);
  } else if (self === 'live') {
    catK = Math.max(0, catK - 1);
    catN = Math.max(0, catN - 1);
    ageK = Math.max(0, ageK - 1);
    ageN = Math.max(0, ageN - 1);
  }
  return {
    category_rate: shrunkRate(catK, catN, prior, model.odds_shrink),
    age_band_rate: shrunkRate(ageK, ageN, prior, model.odds_shrink),
  };
}

/**
 * A protocol's launch odds from the odds tables: the mean of its shrunk category rate and its
 * shrunk age-band rate, clamped to [odds_floor, odds_cap].
 */
export function oddsFor(
  category: string | null,
  age: number | null,
  tables: { by_category: OddsTableEntry[]; by_age: OddsAgeEntry[]; global_rate: number },
  model: ModelConstants = MODEL,
  self: OddsSelf = 'pre-token',
): number {
  const { category_rate, age_band_rate } = oddsComponents(category, age, tables, model, self);
  const odds = (category_rate + age_band_rate) / 2;
  return Math.min(model.odds_cap, Math.max(model.odds_floor, odds));
}

/**
 * One row's odds breakdown: the leak-free shrunk category rate, the raw age-band rate of
 * the row's band (k/n from the odds table, the band's record as published), and the odds
 * the board actually used. When the logit won the gate the final odds is the logit
 * probability, so it differs from the mean of the two rates — that difference is the point:
 * the detail view shows why the odds are what they are.
 */
export function oddsBreakdown(
  category: string | null,
  age: number | null,
  tables: { by_category: OddsTableEntry[]; by_age: OddsAgeEntry[]; global_rate: number },
  finalOdds: number,
  model: ModelConstants = MODEL,
): OddsBreakdown {
  const { category_rate } = oddsComponents(category, age, tables, model, 'pre-token');
  const ageEntry = tables.by_age.find((e) => e.band === ageBand(age));
  return {
    category_rate,
    age_band_rate: ageEntry === undefined ? tables.global_rate : ageEntry.rate,
    final_odds: finalOdds,
  };
}

/** The median |log10 error| of predicted market caps against the peers' actual ones. */
function medianAbsLogErr(peers: SnapshotProtocol[], predict: (p: SnapshotProtocol) => number): number {
  const errs: number[] = [];
  for (const p of peers) {
    const pred = predict(p);
    if (pred > 0 && p.mcap_usd! > 0) errs.push(Math.abs(Math.log10(p.mcap_usd!) - Math.log10(pred)));
  }
  return median(errs) ?? 0;
}

/** The curve's prediction for a peer under a fit and residual table. */
function curvePredict(p: SnapshotProtocol, a: number, b: number, residuals: Map<string, CategoryResidual>): number {
  return curveRaw(a, b, p.tvl_usd) * residualFor(p.category, residuals).residual;
}

/** The flat baseline's prediction for a peer under a comps table: TVL × category-median multiple. */
function flatPredict(p: SnapshotProtocol, table: CompsTable): number {
  return p.tvl_usd * compsFor(p.category, table).multiple;
}

/** The starter line's prediction: 0.25 × TVL. */
function starterPredict(p: SnapshotProtocol): number {
  return 0.25 * p.tvl_usd;
}

/**
 * The AUC of scores predicting a binary label (Mann-Whitney, ties averaged), and the Brier
 * score of the same scores as probabilities. TVL alone as a score is the auc_tvl_token check.
 */
export function aucAndBrier(scores: number[], labels: number[]): { auc: number; brier: number } {
  const n = scores.length;
  const order = scores.map((s, i) => ({ s, y: labels[i]! })).sort((x, y) => x.s - y.s);
  const ranks = new Array<number>(n);
  let i = 0;
  while (i < n) {
    let j = i;
    while (j + 1 < n && order[j + 1]!.s === order[i]!.s) j++;
    const avgRank = (i + 1 + (j + 1)) / 2;
    for (let k = i; k <= j; k++) ranks[k] = avgRank;
    i = j + 1;
  }
  let posRankSum = 0;
  let nPos = 0;
  let nNeg = 0;
  let brierSum = 0;
  for (let k = 0; k < n; k++) {
    const y = order[k]!.y;
    if (y === 1) {
      posRankSum += ranks[k]!;
      nPos++;
    } else {
      nNeg++;
    }
    brierSum += (order[k]!.s - y) ** 2;
  }
  const auc = nPos === 0 || nNeg === 0 ? 0.5 : (posRankSum - (nPos * (nPos + 1)) / 2) / (nPos * nNeg);
  return { auc, brier: n === 0 ? 0 : brierSum / n };
}

/** The logit odds model: logistic regression for token presence, fitted by IRLS. */
export interface LogitModel {
  beta: number[];
  categories: string[];
  ageBands: string[];
  means: number[];
  stds: number[];
}

/** How many of the largest categories the logit one-hots; the rest pool into the reference. */
const LOGIT_TOP_CATEGORIES = 8;

/** Solve A·x = b by Gaussian elimination with partial pivoting (small, dense, deterministic). */
function solveLinear(aIn: number[][], bIn: number[]): number[] {
  const n = bIn.length;
  const a = aIn.map((row) => [...row]);
  const b = [...bIn];
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(a[r]![col]) > Math.abs(a[pivot]![col])) pivot = r;
    if (pivot !== col) {
      [a[col], a[pivot]] = [a[pivot]!, a[col]!];
      [b[col], b[pivot]] = [b[pivot]!, b[col]!];
    }
    const diag = a[col]![col];
    if (diag === 0) continue;
    for (let r = col + 1; r < n; r++) {
      const factor = a[r]![col] / diag;
      if (factor === 0) continue;
      for (let c = col; c < n; c++) a[r]![c] -= factor * a[col]![c];
      b[r]! -= factor * b[col]!;
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let sum = b[r]!;
    for (let c = r + 1; c < n; c++) sum -= a[r]![c] * x[c]!;
    x[r] = a[r]![r] === 0 ? 0 : sum / a[r]![r];
  }
  return x;
}

/**
 * The logit's raw signals for one protocol: log10(TVL), log10(age in days + 1, unknown age
 * 365 days), the clamped 7-day growth as a fraction, and the chain count. Raw signals only —
 * never the category or age-band rates, so the leak fix of the rate path does not apply here.
 */
function logitRawSignals(p: SnapshotProtocol, asOf: string, model: ModelConstants = MODEL): number[] {
  const age = ageDays(asOf, p.listed_at) ?? model.unknown_age_days;
  return [
    Math.log10(Math.max(p.tvl_usd, 1)),
    Math.log10(age + 1),
    growthOf(p.change_7d, model).growthPct / 100,
    p.chains.length,
  ];
}

/** The largest categories of a protocol set, by count then name, for the logit's one-hots. */
function topCategories(protocols: SnapshotProtocol[]): string[] {
  const counts = new Map<string, number>();
  for (const p of protocols) {
    const key = p.category ?? 'Unknown';
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0))
    .slice(0, LOGIT_TOP_CATEGORIES)
    .map(([category]) => category);
}

/** The age bands the logit dummies: the five dated bands; unknown age is the reference. */
const LOGIT_AGE_BANDS = AGE_BANDS.slice(0, 5);

/** One protocol's logit design row: intercept, four standardised signals, category one-hots,
 * and five age-band dummies (unknown age is the reference, all five zero). This is the one
 * design-row function: fit and predict both go through it, so they cannot diverge. The
 * dummies are what let the logit express the step in the token rate — 0.383 in the
 * 365–729d band against 0.642 at 730–1499d and 0.788 for unknown age — that a single
 * log-age term cannot. */
function logitDesignRow(p: SnapshotProtocol, asOf: string, m: LogitModel, model: ModelConstants = MODEL): number[] {
  const raw = logitRawSignals(p, asOf, model);
  const row: number[] = [1];
  for (let i = 0; i < raw.length; i++) row.push((raw[i]! - m.means[i]!) / m.stds[i]!);
  for (const category of m.categories) row.push((p.category ?? 'Unknown') === category ? 1 : 0);
  const band = ageBand(ageDays(asOf, p.listed_at));
  for (const ageBandName of m.ageBands) row.push(band === ageBandName ? 1 : 0);
  return row;
}

/** The fitted age-band dummies of a logit, in band order, with unknown age as the 0 reference. */
export function logitAgeDummies(m: LogitModel): OddsLogitBand[] {
  const out: OddsLogitBand[] = [];
  const dummyBase = 1 + 4 + m.categories.length;
  for (let j = 0; j < m.ageBands.length; j++) out.push({ band: m.ageBands[j]!, dummy: m.beta[dummyBase + j] ?? 0 });
  out.push({ band: 'unknown', dummy: 0 });
  return out;
}

/**
 * Fit the logit odds by IRLS: 50 fixed iterations from β = (logit(prior), 0, …), a 1e-4 ridge
 * on every slope (never the intercept), no randomness anywhere. Deterministic by construction.
 * The design row is intercept + 4 standardised signals + 8 category one-hots + 5 age-band
 * dummies (unknown age as the reference), via the one `logitDesignRow` fit and predict share.
 */
export function fitLogit(train: SnapshotProtocol[], asOf: string, model: ModelConstants = MODEL): LogitModel {
  const categories = topCategories(train);
  const raw = train.map((p) => logitRawSignals(p, asOf, model));
  const means: number[] = [];
  const stds: number[] = [];
  for (let j = 0; j < 4; j++) {
    const col = raw.map((r) => r[j]!);
    const mean = col.reduce((s, v) => s + v, 0) / col.length;
    const variance = col.reduce((s, v) => s + (v - mean) ** 2, 0) / col.length;
    means.push(mean);
    const sd = Math.sqrt(variance);
    stds.push(sd > 0 && Number.isFinite(sd) ? sd : 1);
  }
  const m: LogitModel = { beta: [], categories, ageBands: [...LOGIT_AGE_BANDS], means, stds };
  const labels = train.map((p) => (isPreToken(p) ? 0 : 1));
  const prior = labels.reduce<number>((s, v) => s + v, 0) / labels.length;
  const rows = train.map((p) => logitDesignRow(p, asOf, m, model));
  const d = rows[0]!.length;
  let beta = new Array<number>(d).fill(0);
  beta[0] = Math.log(Math.max(prior, 1e-6) / Math.max(1 - prior, 1e-6));
  const ridge = 1e-4;
  for (let it = 0; it < 50; it++) {
    const a: number[][] = Array.from({ length: d }, () => new Array<number>(d).fill(0));
    const c = new Array<number>(d).fill(0);
    for (let i = 0; i < rows.length; i++) {
      const xi = rows[i]!;
      const eta = xi.reduce((s, v, j) => s + v * beta[j]!, 0);
      let prob = 1 / (1 + Math.exp(-eta));
      prob = Math.min(1 - 1e-6, Math.max(1e-6, prob));
      const w = Math.max(prob * (1 - prob), 1e-6);
      const z = eta + (labels[i]! - prob) / w;
      for (let j = 0; j < d; j++) {
        c[j]! += w * z * xi[j]!;
        for (let k = 0; k < d; k++) a[j]![k]! += w * xi[j]! * xi[k]!;
      }
    }
    for (let j = 1; j < d; j++) a[j]![j]! += ridge;
    beta = solveLinear(a, c);
  }
  m.beta = beta;
  return m;
}

/** One protocol's logit odds: the fitted probability, clamped to the model's odds bounds. */
export function logitOdds(m: LogitModel, p: SnapshotProtocol, asOf: string, model: ModelConstants = MODEL): number {
  const row = logitDesignRow(p, asOf, m, model);
  const eta = row.reduce((s, v, j) => s + v * m.beta[j]!, 0);
  const prob = 1 / (1 + Math.exp(-eta));
  return Math.min(model.odds_cap, Math.max(model.odds_floor, prob));
}

/** A deterministic PRNG (mulberry32) for the bootstrap: the same seed, the same resamples. */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/** One scored row before ranking: the factors the board sorts on. */
interface ScoredRow {
  p: SnapshotProtocol;
  age: number | null;
  curveValue: number;
  curveA: number;
  curveB: number;
  residual: number;
  residualN: number;
  residualScope: string;
  growthPct: number;
  growthMult: number;
  maturityMult: number;
  odds: number;
  implied: number;
}

/** Rank scored rows: expected value desc, curve value desc, then slug. */
function rankScored(rows: ScoredRow[]): ScoredRow[] {
  return [...rows].sort(
    (a, b) => b.implied - a.implied || b.curveValue - a.curveValue || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0),
  );
}

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** A rough gas tier for one transaction on a chain, as an estimate. */
function gasFor(chain: string): string {
  const c = chain.toLowerCase();
  if (c === 'ethereum') return 'about $5 to $15 of gas';
  if (c === 'solana') return 'about $0.01 of gas';
  if (c === 'bsc' || c === 'binance') return 'about $0.20 to $1 of gas';
  if (c === 'arbitrum' || c === 'optimism' || c === 'base' || c === 'zksync era' || c === 'linea' || c === 'blast' || c === 'mode') return 'under $1 of gas';
  if (c === 'polygon') return 'under $0.10 of gas';
  return 'about $0.50 to $2 of gas';
}

/** One transaction's gas in dollars on a chain: the numeric price the farm economics use. */
export function gasNumeric(chain: string): number {
  const c = chain.toLowerCase();
  if (c === 'ethereum') return 10;
  if (c === 'solana') return 0.01;
  if (c === 'bsc' || c === 'binance') return 0.6;
  if (c === 'arbitrum' || c === 'optimism' || c === 'base' || c === 'zksync era' || c === 'linea' || c === 'blast' || c === 'mode') return 0.5;
  if (c === 'polygon') return 0.05;
  return 1.25;
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
export function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** The category's one action, in the words a farmer can follow. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Lend $${capital} of USDC into ${name} on ${chain} and leave the deposit earning.`;
  if (c.includes('dex') || c.includes('leveraged farm')) return `Add $${capital} of liquidity to ${name}'s deepest pool on ${chain} and hold the LP position.`;
  if (c.includes('yield') || c.includes('vault') || c.includes('curator') || c.includes('allocator')) return `Deposit $${capital} into a ${name} vault on ${chain} and hold the shares.`;
  if (c.includes('bridge')) return `Bridge $${capital} of USDC to ${chain} through ${name}, then put the bridged funds to work in its app.`;
  if (c.includes('staking') || c.includes('restak')) return `Stake $${capital} of the chain's native asset through ${name} and keep the receipt token.`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Deposit $${capital} of USDC as margin on ${name} and open one small hedged position.`;
  if (c.includes('prediction')) return `Fund $${capital} and take one position in a market on ${name}.`;
  if (c.includes('rwa')) return `Mint $${capital} of ${name}'s yield-bearing asset on ${chain} and hold it.`;
  if (c.includes('stable')) return `Mint or hold $${capital} of the stable asset through ${name} on ${chain}.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy active.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

/** The week's one qualifying action, specific to the category. */
function weeklyFor(p: SnapshotProtocol): string {
  const c = (p.category ?? '').toLowerCase();
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return 'borrow a small amount against the deposit once';
  if (c.includes('dex') || c.includes('leveraged farm')) return 'swap a small amount through the pool';
  if (c.includes('yield') || c.includes('vault') || c.includes('curator') || c.includes('allocator')) return 'move a small amount between two vaults';
  if (c.includes('bridge')) return 'bridge a small amount back';
  if (c.includes('staking') || c.includes('restak')) return 'restake a small amount of the rewards';
  if (c.includes('perpetual') || c.includes('derivative')) return 'close and reopen one small hedged position';
  if (c.includes('prediction')) return 'settle one small position';
  if (c.includes('rwa')) return 'claim a small amount of the yield';
  if (c.includes('stable')) return 'swap a small amount of the stable asset';
  if (c.includes('insurance')) return 'check the policy and renew it if it lapses';
  return 'do a deposit, a borrow, a swap or a vote';
}

/** A dollar amount as text: $12.34, or -$3.21 when negative. */
function money(n: number, decimals = 2): string {
  const v = Math.abs(n).toFixed(decimals);
  return n < 0 ? `-$${v}` : `$${v}`;
}

/** A row's farm economics: pro-rata drop value minus gas, on a deposit (default $1,000) and a 10% drop share. */
export interface FarmEconomics {
  holdDays: number;
  weeks: number;
  gasPerTx: number;
  totalFees: number;
  gross: number;
  net: number;
  netPerHour: number;
  verdict: Verdict;
}

export function farmEconomics(p: SnapshotProtocol, age: number | null, odds: number, implied: number, model: ModelConstants = MODEL, depositUsd: number = model.deposit_usd): FarmEconomics {
  const gasPerTx = gasNumeric(chainOf(p));
  const holdDays = holdDaysFor(age);
  const weeks = Math.ceil(holdDays / 7);
  const totalFees = gasPerTx * (1 + weeks + 1);
  const gross = odds * (depositUsd / p.tvl_usd) * model.drop_share * implied;
  const net = gross - totalFees;
  const netPerHour = net / (holdDays * 24 + 1);
  const verdict: Verdict = net >= model.farm_net_threshold ? 'FARM' : net >= 0 ? 'THIN' : 'SKIP';
  return {
    holdDays,
    weeks,
    gasPerTx,
    totalFees: Math.round(totalFees * 100) / 100,
    gross: Math.round(gross * 100) / 100,
    net: Math.round(net * 100) / 100,
    netPerHour: Math.round(netPerHour * 10000) / 10000,
    verdict,
  };
}

/**
 * A protocol's farm plan: eight steps, each an action with a cost and a time. The plan is derived
 * from the protocol's own record (category, chains, TVL, age) and its own farm economics, never
 * from a hand-written list of names. The last two steps state the total fees and the verdict.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null, econ: FarmEconomics): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = econ.holdDays;
  const gas = gasFor(chain);
  const action = actionFor(p, capital, chain);
  const weekly = weeklyFor(p);
  return [
    {
      text: `Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.`,
      cost: `${gas} for the first transaction`,
      time: '5 minutes',
    },
    {
      text: action,
      cost: `$${capital} of capital and ${gas}`,
      time: '15 minutes to set up',
    },
    {
      text: `Do one qualifying action each week: ${weekly}.`,
      cost: `about $2 of gas a week on ${chain}`,
      time: '10 minutes a week',
    },
    {
      text: `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot.`,
      cost: `the $${capital} stays in the position`,
      time: `${hold} days`,
    },
    {
      text: `Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes.`,
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes',
    },
    {
      text: `Write the wallet, the dates and every transaction hash in a farm log so you can repeat the position or unwind it.`,
      cost: 'nothing but the log',
      time: '5 minutes',
    },
    {
      text: `Total fees for this plan are ${money(econ.totalFees)}: ${money(econ.gasPerTx)} to set up, ${econ.weeks} weekly actions at ${money(econ.gasPerTx)} each and ${money(econ.gasPerTx)} to claim, all on ${chain}.`,
      cost: `${money(econ.totalFees)} in total fees`,
      time: `${hold} days`,
    },
    {
      text: `Verdict: ${econ.verdict} — expected net ${money(econ.net)} (${money(econ.netPerHour, 4)} per hour) after fees; FARM needs net of at least $10, THIN needs net of at least $0, otherwise SKIP.`,
      cost: `expected net ${money(econ.net)}`,
      time: `${hold} days`,
    },
  ];
}

/** The live-token protocols, by market cap, for the dashboard's Live token view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

/** A board row's compact form for data.js. */
export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    curve_value_usd: row.curve_value_usd,
    token_odds: row.token_odds,
    odds_breakdown: row.odds_breakdown,
    verdict: row.verdict,
    net_usd: row.net_usd,
    net_per_hour_usd: row.net_per_hour_usd,
    farm_tiers: row.farm_tiers,
    rank_low: row.rank_low,
    rank_high: row.rank_high,
    curve_a: row.model.curve_a,
    curve_b: row.model.curve_b,
    category_residual: row.model.category_residual,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    farm_steps: row.farm_steps,
  };
}

/** A curve fit function: peers in, (a, b) out. The current Huber fit and the drift candidates. */
export type CurveFitFn = (train: SnapshotProtocol[]) => { a: number; b: number };

/** The full curve validation for one fit function: holdout, LOO and time-split, curve vs flat. */
export interface CurveValidation {
  a: number;
  b: number;
  median_abs_log_err: number;
  loo_fit: number;
  loo_flat: number;
  timesplit_fit: number;
  timesplit_flat: number;
  timesplit_forward_fit: number;
  timesplit_forward_flat: number;
  timesplit_reverse_fit: number;
  timesplit_reverse_flat: number;
  holdout_a_fit: number;
  holdout_a_starter: number;
  holdout_b_fit: number;
  holdout_b_starter: number;
  starter_median_abs_log_err: number;
}

/**
 * The whole curve validation for one fit function, on the same peers: slug-parity holdout
 * against the 0.25×TVL starter line, leave-one-out curve vs flat, and the time-split
 * (older→newer and newer→older) curve vs flat. The current Huber fit must reproduce the
 * radar-4 numbers exactly through this helper.
 */
export function validateCurveFit(fitFn: CurveFitFn, peers: SnapshotProtocol[], model: ModelConstants = MODEL): CurveValidation {
  const full = fitFn(peers);
  const residuals = residualTable(peers, full.a, full.b, model);
  const inSampleMedianAbsLogErr = medianAbsLogErr(peers, (p) => curvePredict(p, full.a, full.b, residuals));
  const starterMedianAbsLogErr = medianAbsLogErr(peers, starterPredict);

  // Slug-parity holdout: fit on half, median |log err| on the other half, vs the starter line.
  const bySlugSorted = [...peers].sort((x, y) => (x.slug < y.slug ? -1 : x.slug > y.slug ? 1 : 0));
  const halfA = bySlugSorted.filter((_, i) => i % 2 === 0);
  const halfB = bySlugSorted.filter((_, i) => i % 2 === 1);
  const holdout = (train: SnapshotProtocol[], test: SnapshotProtocol[]): { fitErr: number; starterErr: number } => {
    const f = fitFn(train);
    const r = residualTable(train, f.a, f.b, model);
    return {
      fitErr: medianAbsLogErr(test, (p) => curvePredict(p, f.a, f.b, r)),
      starterErr: medianAbsLogErr(test, starterPredict),
    };
  };
  const holdoutA = holdout(halfA, halfB);
  const holdoutB = holdout(halfB, halfA);

  // Leave-one-out over the peers, curve vs flat.
  const looFitErrs: number[] = [];
  const looFlatErrs: number[] = [];
  for (let i = 0; i < peers.length; i++) {
    const train = peers.filter((_, j) => j !== i);
    const left = peers[i]!;
    const f = fitFn(train);
    const r = residualTable(train, f.a, f.b, model);
    const flat = compsTableForPeers(train, model);
    looFitErrs.push(Math.abs(Math.log10(left.mcap_usd!) - Math.log10(curvePredict(left, f.a, f.b, r))));
    looFlatErrs.push(Math.abs(Math.log10(left.mcap_usd!) - Math.log10(flatPredict(left, flat))));
  }
  const looFit = median(looFitErrs) ?? 0;
  const looFlat = median(looFlatErrs) ?? 0;

  // Time-split: older half trains and newer tests, then the reverse. Peers with no listed
  // date sort last, as the newest; the split is at the half mark.
  const byDate = [...peers].sort((x, y) => {
    const dx = x.listed_at ?? '9999-99-99';
    const dy = y.listed_at ?? '9999-99-99';
    return dx < dy ? -1 : dx > dy ? 1 : x.slug < y.slug ? -1 : x.slug > y.slug ? 1 : 0;
  });
  const mid = Math.floor(byDate.length / 2);
  const older = byDate.slice(0, mid);
  const newer = byDate.slice(mid);
  const timeSplit = (train: SnapshotProtocol[], test: SnapshotProtocol[]): { fitErr: number; flatErr: number } => {
    const f = fitFn(train);
    const r = residualTable(train, f.a, f.b, model);
    const flat = compsTableForPeers(train, model);
    return {
      fitErr: medianAbsLogErr(test, (p) => curvePredict(p, f.a, f.b, r)),
      flatErr: medianAbsLogErr(test, (p) => flatPredict(p, flat)),
    };
  };
  const forward = timeSplit(older, newer);
  const reverse = timeSplit(newer, older);
  return {
    a: full.a,
    b: full.b,
    median_abs_log_err: inSampleMedianAbsLogErr,
    loo_fit: looFit,
    loo_flat: looFlat,
    timesplit_fit: (forward.fitErr + reverse.fitErr) / 2,
    timesplit_flat: (forward.flatErr + reverse.flatErr) / 2,
    timesplit_forward_fit: forward.fitErr,
    timesplit_forward_flat: forward.flatErr,
    timesplit_reverse_fit: reverse.fitErr,
    timesplit_reverse_flat: reverse.flatErr,
    holdout_a_fit: holdoutA.fitErr,
    holdout_a_starter: holdoutA.starterErr,
    holdout_b_fit: holdoutB.fitErr,
    holdout_b_starter: holdoutB.starterErr,
    starter_median_abs_log_err: starterMedianAbsLogErr,
  };
}

/**
 * Recency weights for the drift candidate: a peer listed on or after the peers' median
 * listing date counts double; older peers count once; undated peers count double (they sort
 * as the newest in the time-split, so the weight agrees with the split). One defensible
 * form, stated here: the newer half ×2.
 */
export function recencyWeightsFor(peers: SnapshotProtocol[]): Map<string, number> {
  const dates = peers
    .map((p) => p.listed_at)
    .filter((d): d is string => d !== null)
    .sort();
  const medianDate = dates.length === 0 ? '9999-99-99' : dates[Math.floor(dates.length / 2)]!;
  const out = new Map<string, number>();
  for (const p of peers) out.set(p.slug, p.listed_at === null || p.listed_at >= medianDate ? 2 : 1);
  return out;
}

/**
 * Score the chosen protocols under one base-value function: curve_value is the fitted curve
 * (or, on fallback, the flat multiple), implied is curve × growth × maturity × odds.
 */
function scoreRows(
  chosen: SnapshotProtocol[],
  snapshot: Snapshot,
  odds: (p: SnapshotProtocol, age: number | null) => number,
  baseValue: (p: SnapshotProtocol) => { value: number; a: number; b: number; residual: number; residualN: number; residualScope: string },
  model: ModelConstants,
): ScoredRow[] {
  return chosen.map((p) => {
    const age = ageDays(snapshot.as_of, p.listed_at);
    const base = baseValue(p);
    const { growthPct, growthMult } = growthOf(p.change_7d, model);
    const maturityMult = maturityOf(age, model);
    const oddsValue = odds(p, age);
    const implied = Math.max(1, Math.round(base.value * growthMult * maturityMult * oddsValue));
    return {
      p,
      age,
      curveValue: base.value,
      curveA: base.a,
      curveB: base.b,
      residual: base.residual,
      residualN: base.residualN,
      residualScope: base.residualScope,
      growthPct,
      growthMult,
      maturityMult,
      odds: oddsValue,
      implied,
    };
  });
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const { board } = buildRadar(snapshot, model);
  return board;
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const peers = peersOf(snapshot);
  const tables = oddsTablesFor(snapshot.protocols, snapshot.as_of);

  // --- the fitted curve, its drift candidates, and the flat baseline, on the same peers ---
  const currentFit: CurveFitFn = (train) => huberFit(train, model);
  const currentValidation = validateCurveFit(currentFit, peers, model);
  // Stratified time-split: the same validateCurveFit on the dated-only peers. The full
  // split's newer half is 53% undated legacy peers that sort as newest and are intrinsically
  // noisier; this is the honest reading of the curve's forward error, reported alongside —
  // never instead of — the full-119 split.
  const datedPeers = peers.filter((p) => p.listed_at !== null);
  const datedValidation = validateCurveFit(currentFit, datedPeers, model);
  const timesplitDated: TimesplitDated = {
    n: datedPeers.length,
    forward: datedValidation.timesplit_forward_fit,
    reverse: datedValidation.timesplit_reverse_fit,
    avg: datedValidation.timesplit_fit,
    loo: datedValidation.loo_fit,
  };
  const recencyWeights = recencyWeightsFor(peers);
  const recencyFit: CurveFitFn = (train) => huberFit(train, model, { weights: train.map((p) => recencyWeights.get(p.slug) ?? 1) });
  const ridgeFit: CurveFitFn = (train) => huberFit(train, model, { ridgeFrac: 0.05 });
  const driftCandidates: { name: string; fitFn: CurveFitFn; validation: CurveValidation }[] = [
    { name: 'recency-weighted', fitFn: recencyFit, validation: validateCurveFit(recencyFit, peers, model) },
    { name: 'Huber+ridge', fitFn: ridgeFit, validation: validateCurveFit(ridgeFit, peers, model) },
  ];
  // A candidate replaces the curve only if it beats the current curve on BOTH leave-one-out
  // and the time-split; if several win, the lowest LOO wins. Otherwise the current curve stays.
  const driftWinners = driftCandidates
    .filter((c) => c.validation.loo_fit < currentValidation.loo_fit && c.validation.timesplit_fit < currentValidation.timesplit_fit)
    .sort((x, y) => x.validation.loo_fit - y.validation.loo_fit || x.validation.timesplit_fit - y.validation.timesplit_fit);
  const chosenCandidate = driftWinners.length > 0 ? driftWinners[0]! : null;
  const chosenFit = chosenCandidate === null ? currentFit : chosenCandidate.fitFn;
  const chosenValidation = chosenCandidate === null ? currentValidation : chosenCandidate.validation;
  const drift: DriftEntry[] = driftCandidates.map((c) => ({
    name: c.name,
    loo: c.validation.loo_fit,
    timesplit: c.validation.timesplit_fit,
    accepted: c.validation.loo_fit < currentValidation.loo_fit && c.validation.timesplit_fit < currentValidation.timesplit_fit,
  }));
  const fit = { a: chosenValidation.a, b: chosenValidation.b };
  const residuals = residualTable(peers, fit.a, fit.b, model);
  const flatTable = compsTableForPeers(peers, model);
  const curveAccepted = chosenValidation.loo_fit < chosenValidation.loo_flat && chosenValidation.timesplit_fit < chosenValidation.timesplit_flat;
  const looFit = chosenValidation.loo_fit;
  const looFlat = chosenValidation.loo_flat;

  // --- odds validation: TVL alone, then the leak-free rate odds, then the logit ---
  const allSorted = [...snapshot.protocols].sort((x, y) => (x.slug < y.slug ? -1 : x.slug > y.slug ? 1 : 0));
  const tokenLabels = allSorted.map((p) => (isPreToken(p) ? 0 : 1));
  const aucTvl = aucAndBrier(
    allSorted.map((p) => p.tvl_usd),
    tokenLabels,
  ).auc;
  const rateScores = allSorted.map((p) =>
    oddsFor(p.category, ageDays(snapshot.as_of, p.listed_at), tables, model, isPreToken(p) ? 'pre-token' : 'live'),
  );
  const rateInSample = aucAndBrier(rateScores, tokenLabels);
  const oddsHalfA = allSorted.filter((_, i) => i % 2 === 0);
  const oddsHalfB = allSorted.filter((_, i) => i % 2 === 1);
  const rateHoldout = (train: SnapshotProtocol[], test: SnapshotProtocol[], shrink: number): { auc: number; brier: number } => {
    const t = oddsTablesFor(train, snapshot.as_of);
    const m = { ...model, odds_shrink: shrink };
    const scores = test.map((p) => oddsFor(p.category, ageDays(snapshot.as_of, p.listed_at), t, m, 'none'));
    return aucAndBrier(scores, test.map((p) => (isPreToken(p) ? 0 : 1)));
  };
  const rateHoldoutA = rateHoldout(oddsHalfA, oddsHalfB, model.odds_shrink);
  const rateHoldoutB = rateHoldout(oddsHalfB, oddsHalfA, model.odds_shrink);
  const rateHoldoutMean = (rateHoldoutA.auc + rateHoldoutB.auc) / 2;
  const rateBrierHoldoutMean = (rateHoldoutA.brier + rateHoldoutB.brier) / 2;
  const logitFull = fitLogit(allSorted, snapshot.as_of, model);
  const logitScores = allSorted.map((p) => logitOdds(logitFull, p, snapshot.as_of, model));
  const logitInSample = aucAndBrier(logitScores, tokenLabels);
  const logitHoldout = (train: SnapshotProtocol[], test: SnapshotProtocol[]): { auc: number; brier: number } => {
    const m = fitLogit(train, snapshot.as_of, model);
    const scores = test.map((p) => logitOdds(m, p, snapshot.as_of, model));
    return aucAndBrier(scores, test.map((p) => (isPreToken(p) ? 0 : 1)));
  };
  const logitHoldoutA = logitHoldout(oddsHalfA, oddsHalfB);
  const logitHoldoutB = logitHoldout(oddsHalfB, oddsHalfA);
  const logitHoldoutMean = (logitHoldoutA.auc + logitHoldoutB.auc) / 2;
  // The (b1) gate: the logit ships ONLY when its split-half AUC is at least 0.76 with BOTH
  // halves above the rate odds' split-half AUC. A mean win alone is not enough — the radar-5
  // logit lost the gate on 0.7226 < 0.7456 and the board kept the rate odds; the same rule
  // applies here, and the methodology says which won.
  const logitGatePassed =
    logitHoldoutMean >= 0.76 && logitHoldoutA.auc > rateHoldoutMean && logitHoldoutB.auc > rateHoldoutMean;
  const oddsMode: OddsMode = {
    mode: logitGatePassed ? 'logit' : 'rate',
    rate_auc_holdout: rateHoldoutMean,
    logit_auc: logitInSample.auc,
    logit_brier: logitInSample.brier,
    logit_auc_holdout: logitHoldoutMean,
    logit_auc_holdout_a: logitHoldoutA.auc,
    logit_auc_holdout_b: logitHoldoutB.auc,
  };
  // The odds_* fields of the fit report describe the odds the board actually uses.
  const oddsAuc = oddsMode.mode === 'logit' ? logitInSample.auc : rateInSample.auc;
  const oddsBrier = oddsMode.mode === 'logit' ? logitInSample.brier : rateInSample.brier;
  const oddsHoldoutMean = oddsMode.mode === 'logit' ? logitHoldoutMean : rateHoldoutMean;
  const oddsBrierHoldoutMean = oddsMode.mode === 'logit' ? (logitHoldoutA.brier + logitHoldoutB.brier) / 2 : rateBrierHoldoutMean;
  const oddsHoldoutA = oddsMode.mode === 'logit' ? logitHoldoutA : rateHoldoutA;
  const oddsHoldoutB = oddsMode.mode === 'logit' ? logitHoldoutB : rateHoldoutB;
  const oddsFn = (p: SnapshotProtocol, age: number | null): number =>
    oddsMode.mode === 'logit' ? logitOdds(logitFull, p, snapshot.as_of, model) : oddsFor(p.category, age, tables, model, 'pre-token');
  const oddsAucByShrink = [6, 12, 24].map((shrink) => {
    const a = rateHoldout(oddsHalfA, oddsHalfB, shrink);
    const b = rateHoldout(oddsHalfB, oddsHalfA, shrink);
    return { shrink, auc_holdout: (a.auc + b.auc) / 2 };
  });

  // --- ablation: drop each model term in turn, recompute the held-out error ---
  // The curve and residual rows are LOO errors of the mcap prediction against `loo_fit`.
  // Growth and maturity do not enter the mcap prediction, so their rows are LOO errors of
  // the full implied value (curve × growth × maturity × leak-free rate odds) against the
  // same implied value with the term forced to 1 — the baseline is that full implied LOO
  // error, noted in the term string. The odds row is an AUC, not a LOO error.
  const looImpliedFullErrs: number[] = [];
  const looImpliedNoGrowthErrs: number[] = [];
  const looImpliedNoMaturityErrs: number[] = [];
  const looNoResidualErrs: number[] = [];
  for (let i = 0; i < peers.length; i++) {
    const train = peers.filter((_, j) => j !== i);
    const left = peers[i]!;
    const f = chosenFit(train);
    const r = residualTable(train, f.a, f.b, model);
    const age = ageDays(snapshot.as_of, left.listed_at);
    const odds = oddsFor(left.category, age, tables, model, 'live');
    const { growthMult } = growthOf(left.change_7d, model);
    const maturityMult = maturityOf(age, model);
    const logMcap = Math.log10(left.mcap_usd!);
    const curve = curvePredict(left, f.a, f.b, r);
    const raw = curveRaw(f.a, f.b, left.tvl_usd);
    looImpliedFullErrs.push(Math.abs(logMcap - Math.log10(curve * growthMult * maturityMult * odds)));
    looImpliedNoGrowthErrs.push(Math.abs(logMcap - Math.log10(curve * maturityMult * odds)));
    looImpliedNoMaturityErrs.push(Math.abs(logMcap - Math.log10(curve * growthMult * odds)));
    looNoResidualErrs.push(Math.abs(logMcap - Math.log10(raw)));
  }
  const looImpliedBaseline = median(looImpliedFullErrs) ?? 0;
  const looNoGrowth = median(looImpliedNoGrowthErrs) ?? 0;
  const looNoMaturity = median(looImpliedNoMaturityErrs) ?? 0;
  const looNoResidual = median(looNoResidualErrs) ?? 0;
  const ablation: AblationEntry[] = [
    { term: 'curve', loo_without: looFlat, delta: looFlat - looFit, survives: looFlat > looFit },
    { term: 'category residual', loo_without: looNoResidual, delta: looNoResidual - looFit, survives: looNoResidual > looFit },
    { term: 'growth (implied-value LOO)', loo_without: looNoGrowth, delta: looNoGrowth - looImpliedBaseline, survives: looNoGrowth > looImpliedBaseline },
    { term: 'maturity (implied-value LOO)', loo_without: looNoMaturity, delta: looNoMaturity - looImpliedBaseline, survives: looNoMaturity > looImpliedBaseline },
    { term: 'odds (AUC, not LOO)', loo_without: 0.5, delta: oddsAuc - 0.5, survives: oddsAuc > 0.5 },
  ];

  // --- placebos: a noise feature and shuffled odds must NOT beat the baseline ---
  const placeboRng = mulberry32(model.bootstrap_seed);
  const placeboMult = new Map<string, number>();
  for (const p of [...peers].sort((x, y) => (x.slug < y.slug ? -1 : x.slug > y.slug ? 1 : 0))) {
    placeboMult.set(p.slug, 1 + (placeboRng() - 0.5) * 0.6);
  }
  const placeboErrs: number[] = [];
  for (let i = 0; i < peers.length; i++) {
    const train = peers.filter((_, j) => j !== i);
    const left = peers[i]!;
    const f = chosenFit(train);
    const r = residualTable(train, f.a, f.b, model);
    placeboErrs.push(Math.abs(Math.log10(left.mcap_usd!) - Math.log10(curvePredict(left, f.a, f.b, r) * placeboMult.get(left.slug)!)));
  }
  const placeboNoiseLoo = median(placeboErrs) ?? 0;
  const shuffledScores = rateScores.map((_, i) => rateScores[(i + 1) % rateScores.length]!);
  const shuffledAuc = aucAndBrier(shuffledScores, tokenLabels).auc;
  const placebo: PlaceboEntry[] = [
    { term: 'random feature (noise multiplier)', loo_with: placeboNoiseLoo, baseline: looFit, rejected: placeboNoiseLoo >= looFit },
    { term: 'shuffled odds (AUC, rate odds)', loo_with: shuffledAuc, baseline: rateInSample.auc, rejected: shuffledAuc <= rateInSample.auc },
  ];

  // The fit report is assembled after the board: the sensitivity's farm counts need it.

  // --- the board: the watchlist always, plus every rankable pre-token protocol ---
  const index = bySlug(snapshot.protocols);
  const chosen = new Map<string, SnapshotProtocol>();
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  const accounting: Accounting = {
    total: snapshot.protocols.length,
    ranked: 0,
    live_set_aside: 0,
    excluded: 0,
    excluded_cex: 0,
    excluded_versioned: 0,
    excluded_wrapped_staked: 0,
    excluded_bridge_staking: 0,
  };
  for (const p of snapshot.protocols) {
    if (chosen.has(p.slug)) continue;
    if (!isPreToken(p)) {
      accounting.live_set_aside++;
      continue;
    }
    const reason = exclusionReason(p);
    if (reason === null) {
      chosen.set(p.slug, p);
    } else {
      accounting.excluded++;
      if (reason === 'cex') accounting.excluded_cex++;
      else if (reason === 'versioned') accounting.excluded_versioned++;
      else if (reason === 'wrapped-staked') accounting.excluded_wrapped_staked++;
      else accounting.excluded_bridge_staking++;
    }
  }
  accounting.ranked = chosen.size;

  // --- scoring: the fitted curve, or the flat multiple when the curve lost the held-out tests ---
  const curveBase = (p: SnapshotProtocol): { value: number; a: number; b: number; residual: number; residualN: number; residualScope: string } => {
    const r = residualFor(p.category, residuals);
    return { value: curveRaw(fit.a, fit.b, p.tvl_usd) * r.residual, a: fit.a, b: fit.b, residual: r.residual, residualN: r.n, residualScope: r.scope };
  };
  const flatBase = (p: SnapshotProtocol): { value: number; a: number; b: number; residual: number; residualN: number; residualScope: string } => {
    const c = compsFor(p.category, flatTable);
    return { value: p.tvl_usd * c.multiple, a: fit.a, b: fit.b, residual: 1, residualN: c.n, residualScope: c.scope };
  };
  const baseValue = curveAccepted ? curveBase : flatBase;
  const scored = scoreRows([...chosen.values()], snapshot, oddsFn, baseValue, model);
  const ranked = rankScored(scored);

  // --- bootstrap rank ranges: 200 resamples of the peers, refit, re-rank ---
  const rng = mulberry32(model.bootstrap_seed);
  const rankSamples = new Map<string, number[]>();
  for (const s of ranked) rankSamples.set(s.p.slug, []);
  for (let r = 0; r < model.bootstrap_resamples; r++) {
    const resampled: SnapshotProtocol[] = [];
    for (let i = 0; i < peers.length; i++) resampled.push(peers[Math.floor(rng() * peers.length)]!);
    let resampledScored: ScoredRow[];
    if (curveAccepted) {
      const rf = chosenFit(resampled);
      const rr = residualTable(resampled, rf.a, rf.b, model);
      const rb = (p: SnapshotProtocol): { value: number; a: number; b: number; residual: number; residualN: number; residualScope: string } => {
        const res = residualFor(p.category, rr);
        return { value: curveRaw(rf.a, rf.b, p.tvl_usd) * res.residual, a: rf.a, b: rf.b, residual: res.residual, residualN: res.n, residualScope: res.scope };
      };
      resampledScored = scoreRows([...chosen.values()], snapshot, oddsFn, rb, model);
    } else {
      const rflat = compsTableForPeers(resampled, model);
      const rb = (p: SnapshotProtocol): { value: number; a: number; b: number; residual: number; residualN: number; residualScope: string } => {
        const c = compsFor(p.category, rflat);
        return { value: p.tvl_usd * c.multiple, a: fit.a, b: fit.b, residual: 1, residualN: c.n, residualScope: c.scope };
      };
      resampledScored = scoreRows([...chosen.values()], snapshot, oddsFn, rb, model);
    }
    rankScored(resampledScored).forEach((s, i) => {
      rankSamples.get(s.p.slug)!.push(i + 1);
    });
  }
  const rankRange = (slug: string): { low: number; high: number } => {
    const samples = rankSamples.get(slug) ?? [];
    const low = percentile(samples, 0.1);
    const high = percentile(samples, 0.9);
    const n = ranked.length;
    return {
      low: Math.min(n, Math.max(1, Math.round(low ?? 1))),
      high: Math.min(n, Math.max(1, Math.round(high ?? n))),
    };
  };

  // --- calibration: bands from the first half of the resamples, fresh draws from the second ---
  // Each row's P10–P90 band comes from its first 100 resample ranks; the check counts how
  // many of its last 100 resample ranks fall inside that band. A calibrated band holds ~80%.
  const calibrationHalf = Math.floor(model.bootstrap_resamples / 2);
  let calibrationCovered = 0;
  let calibrationTotal = 0;
  for (const s of ranked) {
    const samples = rankSamples.get(s.p.slug) ?? [];
    const low = percentile(samples.slice(0, calibrationHalf), 0.1);
    const high = percentile(samples.slice(0, calibrationHalf), 0.9);
    if (low === null || high === null) continue;
    for (const rank of samples.slice(calibrationHalf)) {
      calibrationTotal++;
      if (rank >= low && rank <= high) calibrationCovered++;
    }
  }
  const calibration: Calibration = {
    coverage_p10_p90: calibrationTotal === 0 ? 0 : calibrationCovered / calibrationTotal,
    n: ranked.length,
    band: 'P10–P90',
  };

  const board: BoardRow[] = ranked.map((s, i) => {
    const econByDeposit = new Map<number, FarmEconomics>();
    const farmTiers: FarmTier[] = FARM_TIER_DEPOSITS.map((deposit) => {
      const e = farmEconomics(s.p, s.age, s.odds, s.implied, model, deposit);
      econByDeposit.set(deposit, e);
      return { deposit_usd: deposit, net_usd: e.net, verdict: e.verdict };
    });
    const econ = econByDeposit.get(model.deposit_usd)!;
    const range = rankRange(s.p.slug);
    return {
      rank: i + 1,
      slug: s.p.slug,
      name: s.p.name,
      category: s.p.category,
      chains: s.p.chains,
      tvl_usd: s.p.tvl_usd,
      change_7d: s.p.change_7d,
      mcap_usd: s.p.mcap_usd,
      listed_at: s.p.listed_at,
      gecko_id: s.p.gecko_id,
      symbol: s.p.symbol,
      token_status: 'pre-token',
      age_days: s.age,
      implied_value_usd: s.implied,
      curve_value_usd: s.curveValue,
      token_odds: s.odds,
      odds_breakdown: oddsBreakdown(s.p.category, s.age, tables, s.odds, model),
      verdict: econ.verdict,
      net_usd: econ.net,
      net_per_hour_usd: econ.netPerHour,
      farm_tiers: farmTiers,
      rank_low: range.low,
      rank_high: range.high,
      model: {
        curve_a: s.curveA,
        curve_b: s.curveB,
        category_residual: s.residual,
        residual_n: s.residualN,
        residual_scope: s.residualScope,
        growth_pct: s.growthPct,
        growth_multiplier: s.growthMult,
        maturity_multiplier: s.maturityMult,
        age_days: s.age,
      },
      farm_steps: farmSteps(s.p, s.age, econ).map(stepText),
    };
  });

  // --- the fit report: every validation number the dashboard shows, computed in this run ---
  const sensitivity: Sensitivity = {
    farm_counts_by_threshold: [5, 10, 20].map((threshold) => ({
      threshold_usd: threshold,
      farm_count: board.filter((r) => r.net_usd >= threshold).length,
    })),
    odds_auc_by_shrink: oddsAucByShrink,
  };
  // The young-protocol floor over the 198 board rows: the logit pushes the youngest rows to
  // the 0.05 floor, so the count is disclosed, not hidden.
  const oddsFloor: OddsFloor = {
    floor: model.odds_floor,
    at_floor: board.filter((r) => r.token_odds <= model.odds_floor).length,
    below_015: board.filter((r) => r.token_odds < 0.15).length,
  };
  const fitReport: FitReport = {
    peers: peers.length,
    a: chosenValidation.a,
    b: chosenValidation.b,
    median_abs_log_err: chosenValidation.median_abs_log_err,
    loo_fit: chosenValidation.loo_fit,
    loo_flat: chosenValidation.loo_flat,
    timesplit_fit: chosenValidation.timesplit_fit,
    timesplit_flat: chosenValidation.timesplit_flat,
    timesplit_forward_fit: chosenValidation.timesplit_forward_fit,
    timesplit_forward_flat: chosenValidation.timesplit_forward_flat,
    timesplit_reverse_fit: chosenValidation.timesplit_reverse_fit,
    timesplit_reverse_flat: chosenValidation.timesplit_reverse_flat,
    timesplit_dated: timesplitDated,
    odds_bands: tables.by_age,
    odds_logit_bands: logitAgeDummies(logitFull),
    odds_floor: oddsFloor,
    holdout_a_fit: chosenValidation.holdout_a_fit,
    holdout_a_starter: chosenValidation.holdout_a_starter,
    holdout_b_fit: chosenValidation.holdout_b_fit,
    holdout_b_starter: chosenValidation.holdout_b_starter,
    starter_median_abs_log_err: chosenValidation.starter_median_abs_log_err,
    auc_tvl_token: aucTvl,
    global_token_rate: tables.global_rate,
    odds_auc: oddsAuc,
    odds_brier: oddsBrier,
    odds_auc_holdout: oddsHoldoutMean,
    odds_brier_holdout: oddsBrierHoldoutMean,
    odds_auc_holdout_a: oddsHoldoutA.auc,
    odds_brier_holdout_a: oddsHoldoutA.brier,
    odds_auc_holdout_b: oddsHoldoutB.auc,
    odds_brier_holdout_b: oddsHoldoutB.brier,
    curve_accepted: curveAccepted,
    ablation,
    placebo,
    odds_mode: oddsMode,
    calibration,
    drift,
    sensitivity,
  };

  const live = liveRows(snapshot);
  const covered = board.filter((r) => snapshot.watchlist.includes(r.slug)).length;
  const early = board.length - covered;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    watchlist_covered: covered,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    fit: fitReport,
    accounting,
    odds_tables: { by_category: tables.by_category, by_age: tables.by_age },
    fit_peers: peers.map((p) => ({ slug: p.slug, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd! })),
    rows: board.map(radarRow),
    live,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}

