// Token Radar — the model: one sealed snapshot in, one ranked board out.
//
// Radar-4. The board ranks every protocol on the snapshot's watchlist (the floor, never the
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
//   odds     = mean of the shrunk category and age-band token rates, clamped to [0.05, 0.95]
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
// values and the dashboard says so honestly. Every validation number the dashboard shows is
// computed in the run, never hand-set: slug-parity holdout A/B against the 0.25×TVL starter
// line, leave-one-out curve vs flat, time-split curve vs flat (older→newer and newer→older),
// and the odds AUC/Brier in-sample and split-half.
//
// Farm verdicts are net economics on a $1,000 deposit and a 10% drop share: gross is the odds
// times the pro-rata share of the implied value; fees are setup gas plus one weekly gas per
// week held plus claim gas, at the chain's numeric gas price; net = gross − fees; FARM needs
// net ≥ $10, THIN needs net ≥ $0, otherwise SKIP. Rank ranges are P10–P90 ranks over 24
// bootstrap resamples of the 119 peers (mulberry32, fixed seed 20261207).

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
  bootstrap_resamples: 24,
  bootstrap_seed: 20261207,
};

/** The model's version label: the dashboard names it. */
export const MODEL_VERSION = 'radar-4';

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
  verdict: Verdict;
  net_usd: number;
  net_per_hour_usd: number;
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
  verdict: Verdict;
  net_usd: number;
  net_per_hour_usd: number;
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

/**
 * The Huber-robust size curve on the peers: OLS on log10(TVL) → log10(mcap), then one
 * reweighting pass with Huber weights at cutoff × MAD scale (σ = 1.4826 × median |residual −
 * median residual|); a zero or non-finite scale keeps the OLS fit.
 */
export function huberFit(peers: SnapshotProtocol[], model: ModelConstants = MODEL): { a: number; b: number } {
  const xs = peers.map((p) => Math.log10(p.tvl_usd));
  const ys = peers.map((p) => Math.log10(p.mcap_usd!));
  const first = ols(xs, ys);
  const residuals = xs.map((x, i) => ys[i]! - (first.a + first.b * x));
  const med = median(residuals) ?? 0;
  const mad = median(residuals.map((r) => Math.abs(r - med))) ?? 0;
  const sigma = 1.4826 * mad;
  if (!Number.isFinite(sigma) || sigma <= 0) return first;
  const cutoff = model.huber_cutoff * sigma;
  const weights = residuals.map((r) => {
    const ar = Math.abs(r);
    return ar <= cutoff ? 1 : cutoff / ar;
  });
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
 * A protocol's launch odds from the odds tables: the mean of its shrunk category rate and its
 * shrunk age-band rate, each shrunk toward the global token rate, clamped to [odds_floor,
 * odds_cap]. A category or band absent from the tables contributes the prior alone.
 */
export function oddsFor(
  category: string | null,
  age: number | null,
  tables: { by_category: OddsTableEntry[]; by_age: OddsAgeEntry[]; global_rate: number },
  model: ModelConstants = MODEL,
): number {
  const prior = tables.global_rate;
  const cat = tables.by_category.find((e) => e.category === (category ?? 'Unknown'));
  const catRate = shrunkRate(cat?.k ?? 0, cat?.n ?? 0, prior, model.odds_shrink);
  const band = ageBand(age);
  const ageEntry = tables.by_age.find((e) => e.band === band);
  const ageRate = shrunkRate(ageEntry?.k ?? 0, ageEntry?.n ?? 0, prior, model.odds_shrink);
  const odds = (catRate + ageRate) / 2;
  return Math.min(model.odds_cap, Math.max(model.odds_floor, odds));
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

/** A row's farm economics: pro-rata drop value minus gas, on a $1,000 deposit and a 10% drop share. */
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

export function farmEconomics(p: SnapshotProtocol, age: number | null, odds: number, implied: number, model: ModelConstants = MODEL): FarmEconomics {
  const gasPerTx = gasNumeric(chainOf(p));
  const holdDays = holdDaysFor(age);
  const weeks = Math.ceil(holdDays / 7);
  const totalFees = gasPerTx * (1 + weeks + 1);
  const gross = odds * (model.deposit_usd / p.tvl_usd) * model.drop_share * implied;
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
    verdict: row.verdict,
    net_usd: row.net_usd,
    net_per_hour_usd: row.net_per_hour_usd,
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

/**
 * Score the chosen protocols under one base-value function: curve_value is the fitted curve
 * (or, on fallback, the flat multiple), implied is curve × growth × maturity × odds.
 */
function scoreRows(
  chosen: SnapshotProtocol[],
  snapshot: Snapshot,
  tables: { by_category: OddsTableEntry[]; by_age: OddsAgeEntry[]; global_rate: number },
  baseValue: (p: SnapshotProtocol) => { value: number; a: number; b: number; residual: number; residualN: number; residualScope: string },
  model: ModelConstants,
): ScoredRow[] {
  return chosen.map((p) => {
    const age = ageDays(snapshot.as_of, p.listed_at);
    const base = baseValue(p);
    const { growthPct, growthMult } = growthOf(p.change_7d, model);
    const maturityMult = maturityOf(age, model);
    const odds = oddsFor(p.category, age, tables, model);
    const implied = Math.max(1, Math.round(base.value * growthMult * maturityMult * odds));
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
      odds,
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

  // --- the fitted curve and its flat baseline, on the same peers ---
  const fit = huberFit(peers, model);
  const residuals = residualTable(peers, fit.a, fit.b, model);
  const flatTable = compsTableForPeers(peers, model);

  // --- validation (a): slug-parity holdout, curve vs the 0.25×TVL starter line ---
  const bySlugSorted = [...peers].sort((x, y) => (x.slug < y.slug ? -1 : x.slug > y.slug ? 1 : 0));
  const halfA = bySlugSorted.filter((_, i) => i % 2 === 0);
  const halfB = bySlugSorted.filter((_, i) => i % 2 === 1);
  const holdout = (train: SnapshotProtocol[], test: SnapshotProtocol[]): { fitErr: number; starterErr: number } => {
    const f = huberFit(train, model);
    const r = residualTable(train, f.a, f.b, model);
    return {
      fitErr: medianAbsLogErr(test, (p) => curvePredict(p, f.a, f.b, r)),
      starterErr: medianAbsLogErr(test, starterPredict),
    };
  };
  const holdoutA = holdout(halfA, halfB);
  const holdoutB = holdout(halfB, halfA);

  // --- validation (b): leave-one-out over the peers, curve vs flat ---
  const looFitErrs: number[] = [];
  const looFlatErrs: number[] = [];
  for (let i = 0; i < peers.length; i++) {
    const train = peers.filter((_, j) => j !== i);
    const left = peers[i]!;
    const f = huberFit(train, model);
    const r = residualTable(train, f.a, f.b, model);
    const flat = compsTableForPeers(train, model);
    looFitErrs.push(Math.abs(Math.log10(left.mcap_usd!) - Math.log10(curvePredict(left, f.a, f.b, r))));
    looFlatErrs.push(Math.abs(Math.log10(left.mcap_usd!) - Math.log10(flatPredict(left, flat))));
  }
  const looFit = median(looFitErrs) ?? 0;
  const looFlat = median(looFlatErrs) ?? 0;

  // --- validation (c): time-split, older half trains and newer tests, then the reverse ---
  // Peers with no listed date sort last, as the newest; the split is at the half mark.
  const byDate = [...peers].sort((x, y) => {
    const dx = x.listed_at ?? '9999-99-99';
    const dy = y.listed_at ?? '9999-99-99';
    return dx < dy ? -1 : dx > dy ? 1 : x.slug < y.slug ? -1 : x.slug > y.slug ? 1 : 0;
  });
  const mid = Math.floor(byDate.length / 2);
  const older = byDate.slice(0, mid);
  const newer = byDate.slice(mid);
  const timeSplit = (train: SnapshotProtocol[], test: SnapshotProtocol[]): { fitErr: number; flatErr: number } => {
    const f = huberFit(train, model);
    const r = residualTable(train, f.a, f.b, model);
    const flat = compsTableForPeers(train, model);
    return {
      fitErr: medianAbsLogErr(test, (p) => curvePredict(p, f.a, f.b, r)),
      flatErr: medianAbsLogErr(test, (p) => flatPredict(p, flat)),
    };
  };
  const forward = timeSplit(older, newer);
  const reverse = timeSplit(newer, older);
  const timesplitFit = (forward.fitErr + reverse.fitErr) / 2;
  const timesplitFlat = (forward.flatErr + reverse.flatErr) / 2;

  // --- in-sample fit numbers ---
  const inSampleMedianAbsLogErr = medianAbsLogErr(peers, (p) => curvePredict(p, fit.a, fit.b, residuals));
  const starterMedianAbsLogErr = medianAbsLogErr(peers, starterPredict);

  // --- odds validation: TVL alone as a predictor, then the odds, in-sample and split-half ---
  const allSorted = [...snapshot.protocols].sort((x, y) => (x.slug < y.slug ? -1 : x.slug > y.slug ? 1 : 0));
  const tokenLabels = allSorted.map((p) => (isPreToken(p) ? 0 : 1));
  const aucTvl = aucAndBrier(
    allSorted.map((p) => p.tvl_usd),
    tokenLabels,
  ).auc;
  const oddsScores = allSorted.map((p) => oddsFor(p.category, ageDays(snapshot.as_of, p.listed_at), tables, model));
  const oddsInSample = aucAndBrier(oddsScores, tokenLabels);
  const oddsHalfA = allSorted.filter((_, i) => i % 2 === 0);
  const oddsHalfB = allSorted.filter((_, i) => i % 2 === 1);
  const oddsHoldout = (train: SnapshotProtocol[], test: SnapshotProtocol[]): { auc: number; brier: number } => {
    const t = oddsTablesFor(train, snapshot.as_of);
    const scores = test.map((p) => oddsFor(p.category, ageDays(snapshot.as_of, p.listed_at), t, model));
    return aucAndBrier(scores, test.map((p) => (isPreToken(p) ? 0 : 1)));
  };
  const oddsHoldoutA = oddsHoldout(oddsHalfA, oddsHalfB);
  const oddsHoldoutB = oddsHoldout(oddsHalfB, oddsHalfA);

  const curveAccepted = looFit < looFlat && timesplitFit < timesplitFlat;

  const fitReport: FitReport = {
    peers: peers.length,
    a: fit.a,
    b: fit.b,
    median_abs_log_err: inSampleMedianAbsLogErr,
    loo_fit: looFit,
    loo_flat: looFlat,
    timesplit_fit: timesplitFit,
    timesplit_flat: timesplitFlat,
    timesplit_forward_fit: forward.fitErr,
    timesplit_forward_flat: forward.flatErr,
    timesplit_reverse_fit: reverse.fitErr,
    timesplit_reverse_flat: reverse.flatErr,
    holdout_a_fit: holdoutA.fitErr,
    holdout_a_starter: holdoutA.starterErr,
    holdout_b_fit: holdoutB.fitErr,
    holdout_b_starter: holdoutB.starterErr,
    starter_median_abs_log_err: starterMedianAbsLogErr,
    auc_tvl_token: aucTvl,
    global_token_rate: tables.global_rate,
    odds_auc: oddsInSample.auc,
    odds_brier: oddsInSample.brier,
    odds_auc_holdout: (oddsHoldoutA.auc + oddsHoldoutB.auc) / 2,
    odds_brier_holdout: (oddsHoldoutA.brier + oddsHoldoutB.brier) / 2,
    odds_auc_holdout_a: oddsHoldoutA.auc,
    odds_brier_holdout_a: oddsHoldoutA.brier,
    odds_auc_holdout_b: oddsHoldoutB.auc,
    odds_brier_holdout_b: oddsHoldoutB.brier,
    curve_accepted: curveAccepted,
  };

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
  const scored = scoreRows([...chosen.values()], snapshot, tables, baseValue, model);
  const ranked = rankScored(scored);

  // --- bootstrap rank ranges: 24 resamples of the peers, refit, re-rank ---
  const rng = mulberry32(model.bootstrap_seed);
  const rankSamples = new Map<string, number[]>();
  for (const s of ranked) rankSamples.set(s.p.slug, []);
  for (let r = 0; r < model.bootstrap_resamples; r++) {
    const resampled: SnapshotProtocol[] = [];
    for (let i = 0; i < peers.length; i++) resampled.push(peers[Math.floor(rng() * peers.length)]!);
    let resampledScored: ScoredRow[];
    if (curveAccepted) {
      const rf = huberFit(resampled, model);
      const rr = residualTable(resampled, rf.a, rf.b, model);
      const rb = (p: SnapshotProtocol): { value: number; a: number; b: number; residual: number; residualN: number; residualScope: string } => {
        const res = residualFor(p.category, rr);
        return { value: curveRaw(rf.a, rf.b, p.tvl_usd) * res.residual, a: rf.a, b: rf.b, residual: res.residual, residualN: res.n, residualScope: res.scope };
      };
      resampledScored = scoreRows([...chosen.values()], snapshot, tables, rb, model);
    } else {
      const rflat = compsTableForPeers(resampled, model);
      const rb = (p: SnapshotProtocol): { value: number; a: number; b: number; residual: number; residualN: number; residualScope: string } => {
        const c = compsFor(p.category, rflat);
        return { value: p.tvl_usd * c.multiple, a: fit.a, b: fit.b, residual: 1, residualN: c.n, residualScope: c.scope };
      };
      resampledScored = scoreRows([...chosen.values()], snapshot, tables, rb, model);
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

  const board: BoardRow[] = ranked.map((s, i) => {
    const econ = farmEconomics(s.p, s.age, s.odds, s.implied, model);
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
      verdict: econ.verdict,
      net_usd: econ.net,
      net_per_hour_usd: econ.netPerHour,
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
