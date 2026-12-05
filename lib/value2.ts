// Token Radar, value2-1: a fitted peer value, learned from the live-token protocols.
//
// The peer-median model (radar-3) prices a pre-token protocol from the median
// market-cap / TVL of its category. This module asks a different question of the
// same snapshot: across every live-token protocol, how does market cap actually
// move with TVL, with seven-day growth, and with age? The answer is a small
// ordinary-least-squares regression in log space, fit at run time from the
// snapshot itself — no hand-picked coefficients, no protocol name ever
// special-cased, and the same function scores every row.
//
//   ln(mcap_usd) ~ 1 + ln(tvl_usd) + growthTerm + ln(1 + ageDays)
//
// where growthTerm = clamp(change_7d ?? 0, -90, 300) / 100. The wider growth
// clamp than the peer model's is deliberate: the regression sees the live
// protocols' real prints (including the snapshot's large spikes) and learns
// how much a week of growth is actually worth in log market cap, instead of
// having that weight imposed on it.
//
// After the base fit, each category keeps a shrunken mean residual as its
// category effect: shrunk by n / (n + 8) so a category with two live peers
// barely moves the line, and clamped to [-0.7, +0.7] in log space so no single
// category can run away with the board. A category with no live peers gets 0.
//
// The fit is checked the same way the peer model is checked, but on its own
// terms: live peers are sorted by slug, every fifth one (index % 5 == 4) is
// held out, the base model (no category effects) is fit on the rest, and the
// held-out market caps are predicted and compared in log space. The result
// ships in the dashboard data beside the peer model's own validation, so a
// reader can see both errors before trusting either number.
//
// Everything here is pure and deterministic: no Date reads, no randomness.
// The same snapshot always fits the same coefficients.

import { ageDays, isPreToken } from './model.ts';
import type { Snapshot, SnapshotProtocol } from './model.ts';

/** The fitted model this module produces, as shipped to the dashboard. */
export interface ValueFit {
  version: 'value2-1';
  n: number;
  as_of: string;
  coefficients: {
    intercept: number;
    log_tvl: number;
    growth: number;
    log_age: number;
  };
  category_effects: Record<string, number>;
  baseline: {
    mean_growth_term: number;
    mean_log_age: number;
  };
  validation: {
    n_train: number;
    n_holdout: number;
    median_abs_log_error: number;
    share_within_2x: number;
  };
}

/** A protocol-like row the fitted model can price: the snapshot fields plus an optional precomputed age. */
export type FittableProtocol = SnapshotProtocol & { age_days?: number | null };

const UNKNOWN_AGE_DAYS = 365;
const RIDGE = 1e-9;
const CATEGORY_SHRINK_K = 8;
const CATEGORY_EFFECT_LOW = -0.7;
const CATEGORY_EFFECT_HIGH = 0.7;

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
const round6 = (n: number): number => Math.round(n * 1e6) / 1e6;
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

/** The median of a non-empty list of numbers. */
function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/**
 * The live peers: the same set the rest of the model treats as live and
 * token-launched. A protocol is pre-token when it records no market cap, no
 * gecko id and no symbol (isPreToken); the live set is its complement, further
 * required to carry a positive market cap and a positive TVL so both logs
 * exist. This mirrors liveRows' reliance on isPreToken and the peer table's
 * own filter, which skips any live protocol whose market-cap / TVL ratio is
 * not finite and positive (the snapshot carries live prints of 0 and -1,
 * whose logs would poison the fit).
 */
export function livePeers(snapshot: Snapshot): SnapshotProtocol[] {
  return snapshot.protocols.filter(
    (p) => !isPreToken(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0,
  );
}

/** The age in days a protocol is scored with: its own age, or one year when unknown. */
function ageFor(p: FittableProtocol, asOf: string): number {
  if (p.age_days !== undefined) return p.age_days ?? UNKNOWN_AGE_DAYS;
  return ageDays(asOf, p.listed_at) ?? UNKNOWN_AGE_DAYS;
}

/** The growth regressor: seven-day change, clamped wide and scaled to a fraction. */
function growthTermOf(p: SnapshotProtocol): number {
  const raw = typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : 0;
  return clamp(raw, -90, 300) / 100;
}

/** The log-age regressor: ln(1 + age in days), with the unknown-age convention above. */
function logAgeOf(p: FittableProtocol, asOf: string): number {
  return Math.log(1 + Math.max(0, ageFor(p, asOf)));
}

/** One design row: [1, ln(tvl), growthTerm, ln(1 + age)]. */
function designRow(p: FittableProtocol, asOf: string): [number, number, number, number] {
  return [1, Math.log(Math.max(p.tvl_usd, 1)), growthTermOf(p), logAgeOf(p, asOf)];
}

/**
 * Solve a small dense linear system by Gaussian elimination with partial
 * pivoting. Returns the zero vector when a pivot is effectively zero, which
 * the caller's ridge term makes unreachable in practice.
 */
function solveLinear(matrix: number[][], rhs: number[]): number[] {
  const n = rhs.length;
  const a = matrix.map((row, i) => [...row, rhs[i]!]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(a[r]![col]!) > Math.abs(a[pivot]![col]!)) pivot = r;
    }
    if (Math.abs(a[pivot]![col]!) < 1e-12) continue;
    if (pivot !== col) {
      const tmp = a[col]!;
      a[col] = a[pivot]!;
      a[pivot] = tmp;
    }
    const pivotValue = a[col]![col]!;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = a[r]![col]! / pivotValue;
      if (factor === 0) continue;
      for (let c = col; c <= n; c++) a[r]![c] = a[r]![c]! - factor * a[col]![c]!;
    }
  }
  return rhs.map((_, i) => {
    const diag = a[i]![i]!;
    return Math.abs(diag) < 1e-12 ? 0 : a[i]![n]! / diag;
  });
}

/**
 * Fit the base OLS model (no category effects) on one list of live peers:
 * the normal equations (X^T X + ridge I) beta = X^T y, solved directly.
 * With no peers at all the coefficients are all zero.
 */
function fitBase(peers: SnapshotProtocol[], asOf: string): [number, number, number, number] {
  const size = 4;
  const xtx: number[][] = Array.from({ length: size }, () => new Array<number>(size).fill(0));
  const xty: number[] = new Array<number>(size).fill(0);
  for (const p of peers) {
    const x = designRow(p, asOf);
    const y = Math.log(p.mcap_usd!);
    for (let i = 0; i < size; i++) {
      xty[i] = xty[i]! + x[i]! * y;
      for (let j = 0; j < size; j++) xtx[i]![j] = xtx[i]![j]! + x[i]! * x[j]!;
    }
  }
  for (let i = 0; i < size; i++) xtx[i]![i] = xtx[i]![i]! + RIDGE;
  const beta = solveLinear(xtx, xty);
  return [beta[0] ?? 0, beta[1] ?? 0, beta[2] ?? 0, beta[3] ?? 0];
}

/** A base model's prediction in log space, before any category effect. */
function baseLogValue(p: FittableProtocol, asOf: string, beta: readonly number[]): number {
  const x = designRow(p, asOf);
  return beta[0]! * x[0]! + beta[1]! * x[1]! + beta[2]! * x[2]! + beta[3]! * x[3]!;
}

/**
 * Fit the full value2 model on a snapshot: the base regression on every live
 * peer, the shrunken per-category residual effects, the live-peer baselines
 * the dashboard's peer size curve is drawn at, and the deterministic
 * held-out validation of the base model.
 */
export function fitValueModel(snapshot: Snapshot): ValueFit {
  const asOf = snapshot.as_of;
  const peers = livePeers(snapshot);
  const beta = fitBase(peers, asOf);
  const coefficients = {
    intercept: round6(beta[0]!),
    log_tvl: round6(beta[1]!),
    growth: round6(beta[2]!),
    log_age: round6(beta[3]!),
  };
  const roundedBeta = [coefficients.intercept, coefficients.log_tvl, coefficients.growth, coefficients.log_age];

  // Category effects: each category's mean residual under the base fit,
  // shrunk by n / (n + 8) and clamped, so thin categories barely move the line.
  const residualsByCategory = new Map<string, number[]>();
  for (const p of peers) {
    const key = p.category ?? 'Other';
    const residual = Math.log(p.mcap_usd!) - baseLogValue(p, asOf, roundedBeta);
    const list = residualsByCategory.get(key) ?? [];
    list.push(residual);
    residualsByCategory.set(key, list);
  }
  const categoryEffects: Record<string, number> = {};
  for (const [category, residuals] of residualsByCategory) {
    const mean = residuals.reduce((sum, v) => sum + v, 0) / residuals.length;
    const shrunk = mean * (residuals.length / (residuals.length + CATEGORY_SHRINK_K));
    categoryEffects[category] = round6(clamp(shrunk, CATEGORY_EFFECT_LOW, CATEGORY_EFFECT_HIGH));
  }

  // Baselines over the live peers: the average growth and log-age the
  // dashboard holds fixed when it draws the fitted peer size curve.
  let growthSum = 0;
  let logAgeSum = 0;
  for (const p of peers) {
    growthSum += growthTermOf(p);
    logAgeSum += logAgeOf(p, asOf);
  }
  const baseline = {
    mean_growth_term: peers.length > 0 ? round6(growthSum / peers.length) : 0,
    mean_log_age: peers.length > 0 ? round6(logAgeSum / peers.length) : 0,
  };

  // Deterministic held-out validation: slug order, every fifth peer held out,
  // the base model fit on the rest and asked to predict the held-out caps.
  const sorted = [...peers].sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  const holdout = sorted.filter((_, i) => i % 5 === 4);
  const train = sorted.filter((_, i) => i % 5 !== 4);
  const trainBeta = fitBase(train, asOf);
  const errors: number[] = [];
  let within = 0;
  for (const p of holdout) {
    const predicted = Math.exp(baseLogValue(p, asOf, trainBeta));
    const actual = p.mcap_usd!;
    if (!(predicted > 0) || !(actual > 0)) continue;
    const ratio = actual / predicted;
    errors.push(Math.abs(Math.log(ratio)));
    if (ratio >= 0.5 && ratio <= 2) within += 1;
  }
  const validation = {
    n_train: train.length,
    n_holdout: errors.length,
    median_abs_log_error: errors.length > 0 ? round4(median(errors)) : 0,
    share_within_2x: errors.length > 0 ? round4(within / errors.length) : 0,
  };

  return {
    version: 'value2-1',
    n: peers.length,
    as_of: asOf,
    coefficients,
    category_effects: categoryEffects,
    baseline,
    validation,
  };
}

/**
 * The fitted log value of one protocol: the base regression at the
 * protocol's own TVL, growth and age, plus its category's shrunken effect
 * (0 for a category with no live peers).
 */
export function fittedLogValue(p: FittableProtocol, fit: ValueFit): number {
  const beta = [fit.coefficients.intercept, fit.coefficients.log_tvl, fit.coefficients.growth, fit.coefficients.log_age];
  const effect = fit.category_effects[p.category ?? 'Other'] ?? 0;
  return baseLogValue(p, fit.as_of, beta) + effect;
}

/** The fitted value in dollars: the exponential of the fitted log value. */
export function fittedValueUsd(p: FittableProtocol, fit: ValueFit): number {
  return Math.exp(fittedLogValue(p, fit));
}
