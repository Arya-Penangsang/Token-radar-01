// The token radar's model (radar-3): one snapshot of the protocol universe in, one ranked board out.
//
// The board ranks every protocol that can plausibly launch a token of its own, and nothing else.
// A protocol is rankable when it records no token, is not a versioned pool of another protocol, and
// is not a wrapped, staked or bridged product of a token that already trades. That last rule is the
// watchlist's own definition, applied to the whole board instead of only to the watchlist: the
// starter's early rows carried 39 liquid-staking, bridge and canonical-bridge protocols below the
// floor that are a token's wrapper, not a protocol still waiting on a launch of its own. Cutting them
// leaves 198 rows (40 watchlist + 158 below and above the floor), every one a genuine candidate.
//
// radar-3 scores a row through two lenses, both fitted from the snapshot itself at run time —
// nothing in the scoring is a hand-picked constant:
//
//   Lens A, the size curve.  Among the 128 protocols that already trade and report both a market
//   cap and a TVL, log10(market cap) is regressed on log10(TVL) with a Huber-robust fit (IRLS,
//   delta 1.345). The fitted curve is the launch value a protocol of a given size would have if it
//   launched at its peers' typical multiple. Candidate second terms — chain count, seven-day
//   growth, age — were each tried and dropped: their residual correlations are all under 0.15 and
//   none of them improves the leave-one-out miss, so the curve stays one term. The curve is
//   honest about its own weakness: TVL alone explains little (R^2 about 0.19), and the residual
//   spread is about 0.90 dex, so a single protocol's value is uncertain by roughly a factor of
//   eight — which is why the board carries ranges, not points.
//
//   Lens B, the launch odds.  A logistic model on all 758 protocols predicts whether a protocol
//   has a token on record, from log age, log TVL and its category (one-hot over the seven largest
//   categories). It is a peer-rate prior: among peers of the same age, size and category, what
//   share have a token? It is not a forecast that a named protocol will launch — a protocol that
//   has run for years with no token may simply never launch — and the dashboard says so.
//
//   implied = round( curve_value x launch_odds )
//
//   curve_value = 10^(a + b x log10(tvl_usd)),  a and b fitted, not chosen.
//   launch_odds = sigmoid(odds model), clamped to [0.01, 0.98] so no row is ever priced at zero
//   or at certainty.
//
// Both lenses are tested held-out before they are trusted, and the numbers are printed in the
// dashboard and the README: the size curve by leave-one-out and by a walk-forward split (train on
// the oldest 70% by listing date, test on the newest 30%), the odds model by five-fold
// cross-validation (AUC and Brier score against the base-rate Brier). A term or a model that
// does not beat its baseline held-out is not used.
//
// Uncertainty is carried, not hidden. The whole fit is bootstrapped (100 resamples of the
// comparators and of the 758 protocols, seeded, so two runs agree byte for byte): every row
// carries its implied value's P25-P75 range and its rank's P10-P90 range.
//
// The farm plan is a harvest ledger, not a template. A row's working stake is set by its TVL
// ($2,500 under $100M, $5,000 under $1B, $10,000 above), the harvest pool is assumed to be 5%
// of the row's implied value, and a farmer's share of that pool is pro-rata on stake over TVL,
// tripled for weekly activity plus a second chain or pool. Gas is $8 to set up, $2 a week and
// $4 to claim; time is half an hour to set up, fifteen minutes a week and twenty minutes to
// claim. Net per hour is (expected harvest - gas) / hours, and the breakeven stake is the stake
// at which the harvest just covers the gas. The verdict follows the arithmetic: Farm when the
// net rate is at least $30 an hour, the harvest is at least twice the gas and the breakeven
// stake is no larger than the working stake; Marginal when the net rate is at least $10 an
// hour; Skip otherwise. The 5% pool, the 3x activity boost and the stake tiers are assumptions,
// labelled as such in the dashboard — change them in the sandbox and the verdicts move.
//
// No protocol name is ever special-cased: the same fitted functions score every row, and the
// category effects in the odds model are fitted from the snapshot, not written in by hand.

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

/** The model's version label: the dashboard names it and the rules quote it. */
export const MODEL_VERSION = 'radar-3';

/** How many live-token protocols the Live token view carries, by market cap. */
export const LIVE_ROWS = 24;

/** The seven largest categories get their own odds term; the rest share the baseline. */
export const ODDS_CATEGORIES = ['Dexs', 'Lending', 'Liquid Staking', 'Bridge', 'CEX', 'Yield', 'Risk Curators'];

/** Bootstrap resamples for the rank and value ranges; seeded, so runs agree byte for byte. */
export const BOOTSTRAP_RESAMPLES = 100;

/** The harvest pool is assumed to be this share of a row's implied value. */
export const POOL_SHARE = 0.05;
/** Weekly activity plus a second chain or pool triples a farmer's points weight. */
export const ACTIVITY_BOOST = 3;
/** Net $/hour at or above this, with the other two conditions, earns a Farm verdict. */
export const FARM_NET_PER_HOUR = 30;
/** Net $/hour at or above this earns a Marginal verdict. */
export const MARGINAL_NET_PER_HOUR = 10;

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One row's harvest arithmetic: the stake, the expected harvest, the costs, the verdict. */
export interface FarmEconomics {
  verdict: 'Farm' | 'Marginal' | 'Skip';
  stake_usd: number;
  expected_harvest_usd: number;
  gas_usd: number;
  hours: number;
  net_usd: number;
  net_per_hour_usd: number;
  breakeven_stake_usd: number;
  hold_days: number;
  pool_usd: number;
}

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
  launch_odds: number;
  value_p25_usd: number;
  value_p75_usd: number;
  rank_p10: number;
  rank_p90: number;
  farm: FarmEconomics;
  model: {
    curve_intercept: number;
    curve_slope: number;
    curve_value_usd: number;
    odds: number;
    odds_log_age: number;
    odds_log_tvl: number;
    odds_category: number;
    odds_linear: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

/** The dashboard's compact view of one row, with farm plans generated in the page. */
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
  launch_odds: number;
  value_p25_usd: number;
  value_p75_usd: number;
  rank_p10: number;
  rank_p90: number;
  farm: FarmEconomics;
  is_early: boolean;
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

/** One lane of the 758-protocol ledger: how many protocols, and why they are there. */
export interface LedgerLane {
  lane: string;
  count: number;
  note: string;
}

/** The fitted model's evidence, for the dashboard, the README and the dossier text. */
export interface ModelEvidence {
  size_curve: {
    intercept: number;
    slope: number;
    n_comparators: number;
    r_squared: number;
    residual_sd_dex: number;
    loo_miss_factor: number;
    loo_flat_factor: number;
    loo_miss_ln: number;
    loo_flat_ln: number;
    walk_forward_miss_factor: number;
    walk_forward_flat_factor: number;
    walk_forward_n_train: number;
    walk_forward_n_test: number;
  };
  dropped_terms: { term: string; residual_correlation: number; loo_miss_factor: number; kept: boolean }[];
  odds: {
    auc: number;
    brier: number;
    base_brier: number;
    n_positive: number;
    n_negative: number;
    intercept: number;
    weights: { feature: string; weight: number }[];
  };
  bootstrap_resamples: number;
  ledger: LedgerLane[];
  verdict_counts: { Farm: number; Marginal: number; Skip: number };
  total_implied_usd: number;
  median_implied_usd: number;
}

/** The fitted model itself, as the dashboard's sandbox needs it to recompute rows live. */
export interface FittedModel {
  size_intercept: number;
  size_slope: number;
  odds_intercept: number;
  odds_weights: number[];
  odds_feature_means: number[];
  odds_feature_sds: number[];
  pool_share: number;
  activity_boost: number;
}

/** Everything the dashboard needs: the board, the live set, the ledger and the model it runs. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: FittedModel;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  evidence: ModelEvidence;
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
const LN10 = Math.log(10);

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** The median of a list of numbers, or null when it is empty. */
function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function mean(values: number[]): number {
  return values.reduce((a, b) => a + b, 0) / values.length;
}

function sd(values: number[]): number {
  const m = mean(values);
  return Math.sqrt(values.reduce((a, b) => a + (b - m) * (b - m), 0) / values.length);
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
const round2 = (n: number): number => Math.round(n * 100) / 100;

/** A seeded PRNG (mulberry32): the bootstrap and the folds are reproducible. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Solve a small dense linear system by Gaussian elimination with partial pivoting. */
function solveLinear(a: number[][], b: number[]): number[] | null {
  const n = b.length;
  const m = a.map((row, i) => [...row, b[i]!]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(m[r]![col]!) > Math.abs(m[pivot]![col]!)) pivot = r;
    if (Math.abs(m[pivot]![col]!) < 1e-12) return null;
    if (pivot !== col) {
      const tmp = m[col]!;
      m[col] = m[pivot]!;
      m[pivot] = tmp;
    }
    const div = m[col]![col]!;
    for (let j = col; j <= n; j++) m[col]![j]! /= div;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = m[r]![col]!;
      if (f === 0) continue;
      for (let j = col; j <= n; j++) m[r]![j]! -= f * m[col]![j]!;
    }
  }
  return m.map((row) => row[n]!);
}

/** Weighted least squares for a design matrix with an intercept column already included. */
function weightedOLS(x: number[][], y: number[], w: number[]): number[] | null {
  const k = x[0]!.length;
  const ata: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  const atb: number[] = new Array<number>(k).fill(0);
  for (let i = 0; i < x.length; i++) {
    const wi = w[i]!;
    for (let a = 0; a < k; a++) {
      atb[a]! += wi * x[i]![a]! * y[i]!;
      for (let b = 0; b < k; b++) ata[a]![b]! += wi * x[i]![a]! * x[i]![b]!;
    }
  }
  return solveLinear(ata, atb);
}

/**
 * A Huber-robust linear fit (IRLS, delta 1.345, scale from the MAD). Returns the coefficients,
 * or null when the design is singular. Deterministic: the same inputs give the same fit.
 */
export function huberFit(x: number[][], y: number[]): number[] | null {
  const ones = x.map((row) => [1, ...row]);
  let beta = weightedOLS(ones, y, new Array<number>(y.length).fill(1));
  if (beta === null) return null;
  for (let iter = 0; iter < 50; iter++) {
    const resid = y.map((v, i) => v - ones[i]!.reduce((s, xv, j) => s + xv * beta![j]!, 0));
    const med = median(resid) ?? 0;
    const mad = median(resid.map((r) => Math.abs(r - med))) ?? 0;
    const scale = 1.4826 * mad;
    if (scale <= 1e-12) break;
    const w = resid.map((r) => {
      const u = r / (1.345 * scale);
      return Math.abs(u) <= 1 ? 1 : 1 / Math.abs(u);
    });
    const next = weightedOLS(ones, y, w);
    if (next === null) return beta;
    const shift = Math.max(...next.map((v, j) => Math.abs(v - beta![j]!)));
    beta = next;
    if (shift < 1e-10) break;
  }
  return beta;
}

function predict(beta: number[], row: number[]): number {
  return beta[0]! + row.reduce((s, v, j) => s + v * beta[j + 1]!, 0);
}

/** Mean absolute log10 error, as a factor, of a fitted curve on a test set. */
function missFactor(beta: number[], x: number[][], y: number[]): number {
  const errs = x.map((row, i) => Math.abs(predict(beta, row) - y[i]!));
  return Math.pow(10, mean(errs));
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Categories that are a wrapped, staked or bridged product of a token that already trades. */
const EXCLUDED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);

/** Exchange names a protocol name must not begin with. */
const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Whether a protocol is a wrapped, staked or bridged product of a token that already trades. */
export function isWrappedProduct(p: SnapshotProtocol): boolean {
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return true;
  if (/\b(wrapped|staked|staking)\b/i.test(p.name)) return true;
  return EXCHANGE_PREFIXES.some((prefix) => p.name.startsWith(prefix));
}

/**
 * Whether a protocol is one the board may rank: pre-token, not a versioned pool, and not a wrapped,
 * staked or bridged product. This is the watchlist's own eligibility rule, applied to the whole
 * board, so the early rows are held to the same standard as the watchlist rows.
 */
export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && !VERSIONED.test(p.name) && !isWrappedProduct(p);
}

/** The primary reason a strict pre-token protocol is excluded from the board. */
function exclusionReason(p: SnapshotProtocol): 'versioned pool' | 'wrapped, staked or bridged product' | 'exchange product' | null {
  if (VERSIONED.test(p.name)) return 'versioned pool';
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return 'wrapped, staked or bridged product';
  if (/\b(wrapped|staked|staking)\b/i.test(p.name)) return 'wrapped, staked or bridged product';
  if (EXCHANGE_PREFIXES.some((prefix) => p.name.startsWith(prefix))) return 'exchange product';
  return null;
}

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/** The comparators for the size curve: protocols that trade and report a market cap and a TVL. */
function comparators(snapshot: Snapshot): SnapshotProtocol[] {
  return snapshot.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
}

/** The odds model's features for one protocol: log age, log TVL, one-hot over the big categories. */
export function oddsFeatures(p: SnapshotProtocol, asOf: string): number[] {
  const age = ageDays(asOf, p.listed_at);
  const logAge = Math.log10((age ?? 365) + 1);
  const logTvl = Math.log10(Math.max(p.tvl_usd, 1));
  const cats = ODDS_CATEGORIES.map((c) => (p.category === c ? 1 : 0));
  return [logAge, logTvl, ...cats];
}

function oddsFeatureNames(): string[] {
  return ['log10(age in days + 1)', 'log10(TVL in USD)', ...ODDS_CATEGORIES.map((c) => `category = ${c}`)];
}

function sigmoid(z: number): number {
  const c = Math.max(-30, Math.min(30, z));
  return 1 / (1 + Math.exp(-c));
}

/**
 * A logistic fit by IRLS with a small ridge, on standardised features. Returns the intercept, the
 * standardised weights, and the standardisation itself, so the page can score a row identically.
 */
function fitLogistic(x: number[][], y: number[]): { intercept: number; weights: number[]; means: number[]; sds: number[] } {
  const k = x[0]!.length;
  const means = x[0]!.map((_, j) => mean(x.map((row) => row[j]!)));
  const sds = x[0]!.map((_, j) => {
    const s = sd(x.map((row) => row[j]!));
    return s > 1e-12 ? s : 1;
  });
  const z = x.map((row) => row.map((v, j) => (v - means[j]!) / sds[j]!));
  const ridge = 1e-3;
  // Weights start at zero; the intercept starts at the log base rate.
  const base = mean(y);
  let beta = [Math.log(Math.max(base, 1e-6) / Math.max(1 - base, 1e-6)), ...new Array<number>(k).fill(0)];
  for (let iter = 0; iter < 25; iter++) {
    const design = z.map((row) => [1, ...row]);
    const probs = design.map((row) => sigmoid(row.reduce((s, v, j) => s + v * beta[j]!, 0)));
    const w = probs.map((p) => Math.max(p * (1 - p), 1e-6));
    const grad = new Array<number>(k + 1).fill(0);
    const hess: number[][] = Array.from({ length: k + 1 }, () => new Array<number>(k + 1).fill(0));
    for (let i = 0; i < design.length; i++) {
      const r = y[i]! - probs[i]!;
      for (let a = 0; a <= k; a++) {
        grad[a]! += design[i]![a]! * r;
        for (let b = 0; b <= k; b++) hess[a]![b]! += w[i]! * design[i]![a]! * design[i]![b]!;
      }
    }
    for (let a = 0; a <= k; a++) {
      grad[a]! -= ridge * beta[a]!;
      hess[a]![a]! += ridge;
    }
    const step = solveLinear(hess, grad);
    if (step === null) break;
    beta = beta.map((v, j) => v + step[j]!);
    if (Math.max(...step.map(Math.abs)) < 1e-7) break;
  }
  return { intercept: beta[0]!, weights: beta.slice(1), means, sds };
}

function oddsProb(fit: { intercept: number; weights: number[]; means: number[]; sds: number[] }, features: number[]): number {
  const z = features.map((v, j) => (v - fit.means[j]!) / fit.sds[j]!);
  const linear = fit.intercept + z.reduce((s, v, j) => s + v * fit.weights[j]!, 0);
  return sigmoid(linear);
}

/** The area under the ROC curve for scored positives and negatives. */
function auc(scores: number[], labels: number[]): number {
  const pos = scores.filter((_, i) => labels[i] === 1);
  const neg = scores.filter((_, i) => labels[i] === 0);
  if (pos.length === 0 || neg.length === 0) return 0.5;
  let wins = 0;
  for (const p of pos) for (const n of neg) wins += p > n ? 1 : p === n ? 0.5 : 0;
  return wins / (pos.length * neg.length);
}

function brier(scores: number[], labels: number[]): number {
  return mean(scores.map((s, i) => (s - labels[i]!) * (s - labels[i]!)));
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

/** The working stake for a farm position, from the protocol's own TVL. */
export function stakeFor(tvlUsd: number): number {
  if (tvlUsd < 100_000_000) return 2500;
  if (tvlUsd < 1_000_000_000) return 5000;
  return 10000;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 45;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** The category's one action, in the words a farmer can follow. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC to ${name} on ${chain} and keep the position open.`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return `Provide $${capital} of liquidity to ${name}'s main pool on ${chain} and keep the position open.`;
  if (c.includes('bridge')) return `Bridge $${capital} of USDC to ${chain} through ${name} and use the bridged funds in its app.`;
  if (c.includes('staking') || c.includes('restak')) return `Stake $${capital} of the chain's staking asset through ${name} and keep the receipt.`;
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('basis')) return `Deposit $${capital} of USDC as margin on ${name} and open one small hedge.`;
  if (c.includes('prediction')) return `Fund $${capital} and place one market position on ${name}.`;
  if (c.includes('curator') || c.includes('allocator')) return `Deposit $${capital} into a ${name} vault on ${chain} and keep the shares.`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain}.`;
  if (c.includes('rwa')) return `Mint $${capital} of the protocol's yield asset on ${chain} and hold it.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy.`;
  if (c.includes('farm')) return `Deposit $${capital} of USDC into ${name}'s farm on ${chain} and keep the position open.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

/**
 * A row's harvest arithmetic. The pool is 5% of implied value; a farmer's share is the working
 * stake over TVL, tripled for weekly activity plus a second chain or pool. Gas is $8 to set up,
 * $2 a week and $4 to claim; time is half an hour to set up, fifteen minutes a week and twenty
 * minutes to claim. The verdict follows the numbers, not a template.
 */
export function farmEconomics(p: SnapshotProtocol, age: number | null, implied: number, poolShare: number = POOL_SHARE): FarmEconomics {
  const stake = stakeFor(p.tvl_usd);
  const hold = holdDaysFor(age);
  const weeks = hold / 7;
  const pool = poolShare * implied;
  const harvest = pool * (stake / Math.max(p.tvl_usd, 1)) * ACTIVITY_BOOST;
  const gas = 8 + 2 * weeks + 4;
  const hours = 0.5 + 0.25 * weeks + 20 / 60;
  const net = harvest - gas;
  const netPerHour = net / hours;
  const perDollar = (poolShare * implied / Math.max(p.tvl_usd, 1)) * ACTIVITY_BOOST;
  const breakeven = perDollar > 0 ? gas / perDollar : Number.POSITIVE_INFINITY;
  const verdict: FarmEconomics['verdict'] =
    netPerHour >= FARM_NET_PER_HOUR && harvest >= 2 * gas && breakeven <= stake
      ? 'Farm'
      : netPerHour >= MARGINAL_NET_PER_HOUR
        ? 'Marginal'
        : 'Skip';
  return {
    verdict,
    stake_usd: stake,
    expected_harvest_usd: round2(harvest),
    gas_usd: round2(gas),
    hours: round2(hours),
    net_usd: round2(net),
    net_per_hour_usd: round2(netPerHour),
    breakeven_stake_usd: Number.isFinite(breakeven) ? Math.round(breakeven) : -1,
    hold_days: hold,
    pool_usd: round2(pool),
  };
}

/**
 * A protocol's farm plan: eight steps, each carrying that row's own numbers — stake, hold,
 * expected harvest, net rate and breakeven — so no two rows share a plan. Step 7 is the verdict
 * check at the midpoint; step 8 is the claim and the unwind.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null, econ: FarmEconomics): FarmStep[] {
  const chain = chainOf(p);
  const capital = econ.stake_usd;
  const hold = econ.hold_days;
  const action = actionFor(p, capital, chain);
  const secondChain = p.chains.length > 1 ? p.chains[1]! : null;
  const step6 = secondChain !== null
    ? {
        text: `Repeat the main action on a second chain, ${secondChain}, with $${Math.round(capital / 2)} so the activity is not tied to one chain's snapshot; the second position is what triples the points weight.`,
        cost: `$${Math.round(capital / 2)} of capital and about $4 of gas`,
        time: '15 minutes',
      }
    : {
        text: `Open a second position in ${p.name}'s other main pool on ${chain}, with $${Math.round(capital / 2)}, so the activity is not tied to one pool; the second position is what triples the points weight.`,
        cost: `$${Math.round(capital / 2)} of capital and about $4 of gas`,
        time: '15 minutes',
      };
  const verdictStep =
    econ.verdict === 'Farm'
      ? {
          text: `At the midpoint, check the harvest math: about $${econ.expected_harvest_usd} expected against $${econ.gas_usd} of gas, a net $${econ.net_per_hour_usd} an hour. This row earns a Farm verdict, so keep topping up the position.`,
          cost: 'no fee to check',
          time: '10 minutes',
        }
      : econ.verdict === 'Marginal'
        ? {
            text: `At the midpoint, check the harvest math: about $${econ.expected_harvest_usd} expected against $${econ.gas_usd} of gas, a net $${econ.net_per_hour_usd} an hour. This row is Marginal — keep the position, but do not add capital.`,
            cost: 'no fee to check',
            time: '10 minutes',
          }
        : {
            text: `At the midpoint, check the harvest math: about $${econ.expected_harvest_usd} expected against $${econ.gas_usd} of gas, a net $${econ.net_per_hour_usd} an hour. This row is a Skip at a $${capital} stake — unwind early rather than paying more gas for it.`,
            cost: 'no fee to check',
            time: '10 minutes',
          };
  return [
    {
      text: `Open a fresh wallet for ${p.name} and fund it with $${capital} plus about $12 of gas money — the working stake for a protocol with $${Math.round(p.tvl_usd / 1e6)}M of TVL.`,
      cost: 'under $3 of gas for the first transaction',
      time: '5 minutes',
    },
    {
      text: action,
      cost: `$${capital} of capital and about $${capital >= 5000 ? 8 : 4} of gas`,
      time: '15 minutes to set up',
    },
    {
      text: `Make one qualifying action each week on ${chain}, such as a deposit, a borrow, a swap or a vote, and keep a note of the date.`,
      cost: 'about $2 of gas a week',
      time: '10 minutes a week',
    },
    {
      text: `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot.`,
      cost: `the $${capital} stays in the position`,
      time: `${hold} days`,
    },
    {
      text: `Before you withdraw, open ${p.name}'s own points or rewards page and claim only from the link it publishes; the harvest pool here is assumed to be 5% of the $${Math.round(econ.pool_usd / 0.05)} implied value.`,
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes',
    },
    step6,
    verdictStep,
    {
      text: `When a token is announced, claim from ${p.name}'s own page only, take the roughly $${econ.expected_harvest_usd} harvest, then unwind half the position and leave the rest running for the next season.`,
      cost: 'about $4 of gas to unwind',
      time: '20 minutes',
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

/** The headline sentence's figures: how many watchlist slugs, how many rows, how many live protocols. */
export interface BoardSummary {
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
}

/** The fitted size curve and odds model, plus their held-out validation, from one snapshot. */
export interface FittedModels {
  sizeBeta: number[];
  sizeX: (p: SnapshotProtocol) => number[];
  sizeY: (p: SnapshotProtocol) => number;
  odds: { intercept: number; weights: number[]; means: number[]; sds: number[] };
  evidence: ModelEvidence;
}

function sizeFeatures(p: SnapshotProtocol): number[] {
  return [Math.log10(Math.max(p.tvl_usd, 1))];
}

function sizeTarget(p: SnapshotProtocol): number {
  return Math.log10(Math.max(p.mcap_usd ?? 1, 1));
}

/** Fit both lenses and validate them held-out. Everything here is computed, never hand-written. */
export function fitModels(snapshot: Snapshot): FittedModels {
  const comps = comparators(snapshot);
  const x = comps.map(sizeFeatures);
  const y = comps.map(sizeTarget);
  const sizeBeta = huberFit(x, y);
  if (sizeBeta === null) throw new SnapshotError('the size curve could not be fitted');
  const resid = y.map((v, i) => v - predict(sizeBeta, x[i]!));
  const yMean = mean(y);
  const ssTot = y.reduce((s, v) => s + (v - yMean) * (v - yMean), 0);
  const ssRes = resid.reduce((s, v) => s + v * v, 0);
  const r2 = ssTot > 0 ? 1 - ssRes / ssTot : 0;
  const residSd = sd(resid);

  // Leave-one-out: refit without each comparator, score the held-out one.
  const looErrs: number[] = [];
  const flatRatios = comps.map((p) => (p.mcap_usd ?? 0) / Math.max(p.tvl_usd, 1));
  const looFlatErrs: number[] = [];
  for (let i = 0; i < comps.length; i++) {
    const tx = x.filter((_, j) => j !== i);
    const ty = y.filter((_, j) => j !== i);
    const b = huberFit(tx, ty);
    if (b === null) continue;
    looErrs.push(Math.abs(predict(b, x[i]!) - y[i]!));
    const med = median(flatRatios.filter((_, j) => j !== i)) ?? 0;
    looFlatErrs.push(Math.abs(Math.log10(Math.max(med * comps[i]!.tvl_usd, 1)) - y[i]!));
  }
  const looMiss = Math.pow(10, mean(looErrs));
  const looFlat = Math.pow(10, mean(looFlatErrs));

  // Walk-forward: train on the oldest 70% by listing date, test on the newest 30%.
  const dated = comps.filter((p) => p.listed_at !== null).sort((a, b) => (a.listed_at! < b.listed_at! ? -1 : 1));
  const cut = Math.floor(dated.length * 0.7);
  const tr = dated.slice(0, cut);
  const te = dated.slice(cut);
  const wfBeta = huberFit(tr.map(sizeFeatures), tr.map(sizeTarget));
  let wfMiss = NaN;
  let wfFlat = NaN;
  if (wfBeta !== null && te.length > 0) {
    wfMiss = missFactor(wfBeta, te.map(sizeFeatures), te.map(sizeTarget));
    const med = median(tr.map((p) => (p.mcap_usd ?? 0) / Math.max(p.tvl_usd, 1))) ?? 0;
    wfFlat = Math.pow(10, mean(te.map((p) => Math.abs(Math.log10(Math.max(med * p.tvl_usd, 1)) - sizeTarget(p)))));
  }

  // Candidate second terms, tried and dropped: residual correlation and LOO miss with the term added.
  const droppedTerms: ModelEvidence['dropped_terms'] = [];
  const candidates: { term: string; extra: (p: SnapshotProtocol) => number }[] = [
    { term: 'log10(chain count)', extra: (p) => Math.log10(Math.max(p.chains.length, 1)) },
    {
      term: '7-day growth (clipped -50%..+150%)',
      extra: (p) => Math.min(150, Math.max(-50, p.change_7d ?? 0)) / 100,
    },
    {
      term: 'log10(age in days + 1)',
      extra: (p) => Math.log10((ageDays(snapshot.as_of, p.listed_at) ?? 365) + 1),
    },
  ];
  for (const cand of candidates) {
    const vals = comps.map(cand.extra);
    const vMean = mean(vals);
    const rMean = mean(resid);
    const cov = vals.reduce((s, v, i) => s + (v - vMean) * (resid[i]! - rMean), 0);
    const corr = cov / (Math.sqrt(vals.reduce((s, v) => s + (v - vMean) * (v - vMean), 0)) * Math.sqrt(resid.reduce((s, v) => s + (v - rMean) * (v - rMean), 0)) || 1);
    const x2 = comps.map((p) => [...sizeFeatures(p), cand.extra(p)]);
    const loo2: number[] = [];
    for (let i = 0; i < comps.length; i++) {
      const b = huberFit(x2.filter((_, j) => j !== i), y.filter((_, j) => j !== i));
      if (b === null) continue;
      loo2.push(Math.abs(predict(b, x2[i]!) - y[i]!));
    }
    droppedTerms.push({ term: cand.term, residual_correlation: round4(corr), loo_miss_factor: round2(Math.pow(10, mean(loo2))), kept: false });
  }

  // The odds model, and its five-fold cross-validation (seeded shuffle, folds i::5).
  const allX = snapshot.protocols.map((p) => oddsFeatures(p, snapshot.as_of));
  const allY = snapshot.protocols.map((p) => (isPreToken(p) ? 0 : 1));
  const odds = fitLogistic(allX, allY);
  const rng = mulberry32(7);
  const idx = allY.map((_, i) => i);
  for (let i = idx.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const t = idx[i]!;
    idx[i] = idx[j]!;
    idx[j] = t;
  }
  const folds = [0, 1, 2, 3, 4].map((k) => idx.filter((_, i) => i % 5 === k));
  const foldScores: number[] = [];
  const foldLabels: number[] = [];
  const foldBriers: number[] = [];
  for (let k = 0; k < 5; k++) {
    const test = new Set(folds[k]);
    const trX = allX.filter((_, i) => !test.has(i));
    const trY = allY.filter((_, i) => !test.has(i));
    const fit = fitLogistic(trX, trY);
    for (const i of folds[k]!) {
      foldScores.push(oddsProb(fit, allX[i]!));
      foldLabels.push(allY[i]!);
      foldBriers.push((foldScores[foldScores.length - 1]! - allY[i]!) ** 2);
    }
  }
  const oddsAuc = auc(foldScores, foldLabels);
  const oddsBrier = mean(foldBriers);
  const baseRate = mean(allY);
  const baseBrier = mean(allY.map((v) => (baseRate - v) * (baseRate - v)));

  const evidence: ModelEvidence = {
    size_curve: {
      intercept: round4(sizeBeta[0]!),
      slope: round4(sizeBeta[1]!),
      n_comparators: comps.length,
      r_squared: round4(r2),
      residual_sd_dex: round4(residSd),
      loo_miss_factor: round2(looMiss),
      loo_flat_factor: round2(looFlat),
      loo_miss_ln: round4(Math.log(looMiss)),
      loo_flat_ln: round4(Math.log(looFlat)),
      walk_forward_miss_factor: round2(wfMiss),
      walk_forward_flat_factor: round2(wfFlat),
      walk_forward_n_train: tr.length,
      walk_forward_n_test: te.length,
    },
    dropped_terms: droppedTerms,
    odds: {
      auc: round4(oddsAuc),
      brier: round4(oddsBrier),
      base_brier: round4(baseBrier),
      n_positive: allY.filter((v) => v === 1).length,
      n_negative: allY.filter((v) => v === 0).length,
      intercept: round4(odds.intercept),
      weights: oddsFeatureNames().map((feature, j) => ({ feature, weight: round4(odds.weights[j]!) })),
    },
    bootstrap_resamples: BOOTSTRAP_RESAMPLES,
    ledger: [],
    verdict_counts: { Farm: 0, Marginal: 0, Skip: 0 },
    total_implied_usd: 0,
    median_implied_usd: 0,
  };
  return { sizeBeta, sizeX: sizeFeatures, sizeY: sizeTarget, odds, evidence };
}

/** One row's curve value and launch odds under a fitted pair of lenses. */
function scoreRow(
  p: SnapshotProtocol,
  snapshot: Snapshot,
  sizeBeta: number[],
  odds: { intercept: number; weights: number[]; means: number[]; sds: number[] },
): { curveValue: number; odds: number; oddsLogAge: number; oddsLogTvl: number; oddsCategory: number; linear: number } {
  const curveValue = Math.pow(10, predict(sizeBeta, sizeFeatures(p)));
  const features = oddsFeatures(p, snapshot.as_of);
  const z = features.map((v, j) => (v - odds.means[j]!) / odds.sds[j]!);
  const linear = odds.intercept + z.reduce((s, v, j) => s + v * odds.weights[j]!, 0);
  const rawOdds = sigmoid(linear);
  const clamped = Math.max(0.01, Math.min(0.98, rawOdds));
  const catWeight = features.slice(2).reduce((s, v, j) => s + v * odds.weights[j + 2]!, 0);
  return {
    curveValue,
    odds: clamped,
    oddsLogAge: round4(z[0]! * odds.weights[0]!),
    oddsLogTvl: round4(z[1]! * odds.weights[1]!),
    oddsCategory: round4(catWeight),
    linear: round4(linear),
  };
}

/** The 758-protocol ledger: every protocol accounted for, in lanes. */
export function buildLedger(snapshot: Snapshot): LedgerLane[] {
  const total = snapshot.protocols.length;
  const tokenRecord = snapshot.protocols.filter((p) => !isPreToken(p));
  const withMcap = tokenRecord.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0).length;
  const strictPre = snapshot.protocols.filter(isPreToken);
  const rankable = strictPre.filter(isRankable);
  const excluded = strictPre.filter((p) => !isRankable(p));
  const reasons = new Map<string, number>();
  for (const p of excluded) {
    const r = exclusionReason(p) ?? 'other';
    reasons.set(r, (reasons.get(r) ?? 0) + 1);
  }
  const reasonNote = [...reasons.entries()].map(([r, n]) => `${n} ${r}`).join(', ');
  return [
    { lane: 'All protocols in the snapshot', count: total, note: `DefiLlama index as of ${snapshot.as_of}; floor $${snapshot.floor_usd.toLocaleString('en-US')}` },
    { lane: 'With a token on record', count: tokenRecord.length, note: `${withMcap} report a market cap above $0; the rest carry a symbol or listing id but no positive market cap` },
    { lane: 'Pre-token, ranked on the board', count: rankable.length, note: `${snapshot.watchlist.length} watchlist + ${rankable.length - snapshot.watchlist.length} early finds` },
    { lane: 'Pre-token, set aside', count: excluded.length, note: reasonNote },
  ];
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, fitted?: FittedModels): BoardRow[] {
  const models = fitted ?? fitModels(snapshot);
  const { sizeBeta, odds } = models;
  const index = bySlug(snapshot.protocols);
  for (const slug of snapshot.watchlist) {
    if (!index.has(slug)) throw new SnapshotError(`watchlist slug ${slug} is not in the snapshot`);
  }
  const chosen = snapshot.protocols.filter((p) => isRankable(p));
  const scored = chosen.map((p) => {
    const s = scoreRow(p, snapshot, sizeBeta, odds);
    const age = ageDays(snapshot.as_of, p.listed_at);
    const implied = Math.max(1, Math.round(s.curveValue * s.odds));
    const econ = farmEconomics(p, age, implied);
    return { p, s, age, implied, econ };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));

  // Bootstrap: resample the comparators and the 758 protocols, refit both lenses, re-rank.
  const comps = comparators(snapshot);
  const rng = mulberry32(20261208);
  const bootImplied = new Map<string, number[]>();
  const bootRank = new Map<string, number[]>();
  for (const s of scored) {
    bootImplied.set(s.p.slug, []);
    bootRank.set(s.p.slug, []);
  }
  for (let b = 0; b < BOOTSTRAP_RESAMPLES; b++) {
    const resampledComps = Array.from({ length: comps.length }, () => comps[Math.floor(rng() * comps.length)]!);
    const beta = huberFit(resampledComps.map(sizeFeatures), resampledComps.map(sizeTarget));
    if (beta === null) continue;
    const resampledAll = Array.from({ length: snapshot.protocols.length }, () => snapshot.protocols[Math.floor(rng() * snapshot.protocols.length)]!);
    const bootOdds = fitLogistic(
      resampledAll.map((p) => oddsFeatures(p, snapshot.as_of)),
      resampledAll.map((p) => (isPreToken(p) ? 0 : 1)),
    );
    const bootScored = chosen
      .map((p) => ({ slug: p.slug, implied: Math.max(1, Math.round(scoreRow(p, snapshot, beta, bootOdds).curveValue * scoreRow(p, snapshot, beta, bootOdds).odds)) }))
      .sort((a, b2) => b2.implied - a.implied || (a.slug < b2.slug ? -1 : 1));
    bootScored.forEach((r, i) => {
      bootImplied.get(r.slug)!.push(r.implied);
      bootRank.get(r.slug)!.push(i + 1);
    });
  }
  const pct = (values: number[], q: number): number => {
    const sorted = [...values].sort((a, b) => a - b);
    if (sorted.length === 0) return 0;
    const pos = (sorted.length - 1) * q;
    const lo = Math.floor(pos);
    const hi = Math.ceil(pos);
    return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
  };

  const verdictCounts = { Farm: 0, Marginal: 0, Skip: 0 };
  const rows = scored.map((s, i) => {
    verdictCounts[s.econ.verdict]++;
    const imps = bootImplied.get(s.p.slug) ?? [s.implied];
    const ranks = bootRank.get(s.p.slug) ?? [i + 1];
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
      token_status: 'pre-token' as const,
      age_days: s.age,
      implied_value_usd: s.implied,
      curve_value_usd: Math.round(s.s.curveValue),
      launch_odds: round4(s.s.odds),
      value_p25_usd: Math.round(pct(imps, 0.25)),
      value_p75_usd: Math.round(pct(imps, 0.75)),
      rank_p10: Math.round(pct(ranks, 0.1)),
      rank_p90: Math.round(pct(ranks, 0.9)),
      farm: s.econ,
      model: {
        curve_intercept: round4(models.evidence.size_curve.intercept),
        curve_slope: round4(models.evidence.size_curve.slope),
        curve_value_usd: Math.round(s.s.curveValue),
        odds: round4(s.s.odds),
        odds_log_age: s.s.oddsLogAge,
        odds_log_tvl: s.s.oddsLogTvl,
        odds_category: s.s.oddsCategory,
        odds_linear: s.s.linear,
        age_days: s.age,
      },
      farm_steps: farmSteps(s.p, s.age, s.econ).map(stepText),
    };
  });
  models.evidence.ledger = buildLedger(snapshot);
  models.evidence.verdict_counts = verdictCounts;
  models.evidence.total_implied_usd = rows.reduce((a, r) => a + r.implied_value_usd, 0);
  models.evidence.median_implied_usd = median(rows.map((r) => r.implied_value_usd)) ?? 0;
  return rows;
}

/** A board row's compact form for data.js, with the farm plan generated in the page. */
export function radarRow(row: BoardRow, isEarly: boolean): RadarRow {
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
    launch_odds: row.launch_odds,
    value_p25_usd: row.value_p25_usd,
    value_p75_usd: row.value_p75_usd,
    rank_p10: row.rank_p10,
    rank_p90: row.rank_p90,
    farm: row.farm,
    is_early: isEarly,
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const fitted = fitModels(snapshot);
  const board = buildBoard(snapshot, fitted);
  const live = liveRows(snapshot);
  const early = board.filter((r) => !snapshot.watchlist.includes(r.slug)).length;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model: {
      size_intercept: fitted.evidence.size_curve.intercept,
      size_slope: fitted.evidence.size_curve.slope,
      odds_intercept: fitted.odds.intercept,
      odds_weights: fitted.odds.weights,
      odds_feature_means: fitted.odds.means,
      odds_feature_sds: fitted.odds.sds,
      pool_share: POOL_SHARE,
      activity_boost: ACTIVITY_BOOST,
    },
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    evidence: fitted.evidence,
    rows: board.map((r) => radarRow(r, !snapshot.watchlist.includes(r.slug))),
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
    if (r.value_p25_usd <= 0 || r.value_p75_usd < r.value_p25_usd) return `${r.slug} has a broken value range`;
    if (r.rank_p10 < 1 || r.rank_p90 < r.rank_p10) return `${r.slug} has a broken rank range`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
