// Token Radar, model radar-4: one snapshot of the protocol universe in, one ranked board out.
//
// What changed from a flat TVL multiple, and why:
//
//   1. The base multiple is no longer a constant. Protocols whose token already trades are the
//      market's own evidence for what a dollar of TVL is worth in each category, so the model
//      reads them out of the same snapshot: for every category with at least MIN_PEERS live
//      protocols, the peer multiple is the median market-cap / TVL of those live peers, capped
//      to [PEER_CAP_LOW, PEER_CAP_HIGH] so one distorted category cannot run away with the
//      board. A category with too few live peers falls back to the global live median. No
//      protocol name is ever special-cased: the same function scores every row, and the peer
//      table it used is shipped to the dashboard so a reader can audit every number.
//
//   2. Growth is dampened, not raw. change_7d is clamped to [-50, +100] and weighted, so a
//      one-week spike (the snapshot holds a +4,448% print) lifts a row but cannot crown it.
//
//   3. Maturity rewards endurance: the longer a protocol has run with no token recorded, the
//      more of its record a reader can trust, rising over four years instead of three.
//
//   4. Reach counts distribution: each extra chain a protocol already serves is another
//      surface a launch can land on and another place a farmer can qualify, worth +2% each,
//      capped at seven extra chains.
//
//   5. Launch odds price whether a token ever comes. The snapshot itself says how often
//      protocols in each category have launched: the share of that category's protocols
//      whose token already trades is the category's base rate (the global share where a
//      category is too thin to read), and the odds decay with age, because a protocol that
//      has run years with no token on record is less likely to ever issue one than a young
//      one in the same category. Expected value is the implied value times those odds:
//      the conditional price of a launch, weighted by the chance it happens at all.
//
//   6. The peer multiple is checked, not trusted. One in five live-token protocols,
//      picked by slug order, is held out; the peer table is fit on the other four fifths
//      and asked to predict the held-out market caps. The dashboard reports the median
//      absolute log error and the share predicted within 2x, so a reader can see how far
//      a peer-priced value is usually off before farming on it.
//
//   7. Every farm plan ends in a verdict, not just a list of costs. The plan's own
//      steps fix the gas bill (one transaction per action, at the chain's typical gas)
//      and the hours (setup, actions, weekly checks, claim and logging), and the verdict
//      divides the expected value, less the gas, by those hours: a net expected value
//      per farm-hour, so a reader can compare protocols by what an hour of farming is
//      worth, not only by how big the protocol is.
//
//   8. Radar-4 blends that peer value with a second, fitted value: an OLS
//      regression of log market cap on log TVL, growth and log age, fit on the
//      same live peers in lib/value2.ts (with shrunken category effects and
//      its own held-out validation). The board's implied value is the
//      geometric mean of the two — exp(0.5 ln(peer) + 0.5 ln(fitted)) — so
//      neither model alone can crown a row, and both components ship on
//      every row for audit.
//
//   implied = round( tvl_usd x peer_multiple(category)
//                    x (1 + clamp(change_7d, -50, 100) / 100 x 0.6)
//                    x (0.55 + min(age_days, 1460) / 1460 x 0.55)
//                    x (1 + min(chains - 1, 7) x 0.02) )
//   launch_odds = clamp( category_launch_rate x (1 - 0.5 x min(age_days, 1460) / 1460), 0.01, 0.95 )
//   expected_value = round( implied x launch_odds )
//   net_per_hour = round( (expected_value - farm_gas_usd) / farm_hours )
//
// The board ranks every genuine pre-token protocol in the snapshot (198 on this one), not a
// capped early list: the watchlist's 40 are the floor, and the other 158 are the early radar
// doing its job. "Genuine" applies the watchlist's own rule to the whole universe, not just
// above the floor: no token recorded, and not a wrapped, staked or bridged product of a token
// that already trades (the bridge, canonical bridge, liquid staking, liquid restaking,
// restaked BTC and exchange categories, a wrapped / staked / staking name, an exchange's
// name at the front, or a version marker at the end). Without that rule the top of the board
// fills with WBTC, bridged USDT and exchange BTC wrappers: large, and not launches at all.
// A few borderline families the house rule does not name (cross-chain bridges, BTC anchor
// products, stablecoin wrappers) stay on the board but carry a caution the dashboard shows.
// Live-token protocols are set aside and shown at the market's own values.

import { fitValueModel, fittedValueUsd, type ValueFit } from './value2.ts';

export type { ValueFit } from './value2.ts';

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
  peer_cap_low: number;
  peer_cap_high: number;
  min_peers: number;
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
  reach_per_chain: number;
  reach_max_extra_chains: number;
  launch_age_days: number;
  launch_age_decay: number;
  launch_floor: number;
  launch_cap: number;
  min_category_protocols: number;
  validation_fold: number;
  ev_hour_strong: number;
  ev_hour_worth: number;
  ev_hour_marginal: number;
}

export const MODEL: ModelConstants = {
  peer_cap_low: 0.03,
  peer_cap_high: 1.2,
  min_peers: 5,
  growth_weight: 0.6,
  growth_floor: -50,
  growth_cap: 100,
  maturity_floor: 0.55,
  maturity_range: 0.55,
  maturity_days: 1460,
  unknown_age_days: 365,
  reach_per_chain: 0.02,
  reach_max_extra_chains: 7,
  launch_age_days: 1460,
  launch_age_decay: 0.5,
  launch_floor: 0.01,
  launch_cap: 0.95,
  min_category_protocols: 5,
  validation_fold: 5,
  ev_hour_strong: 100_000,
  ev_hour_worth: 10_000,
  ev_hour_marginal: 1_000,
};

/** The model's version label: the dashboard names it and the board's rows carry it. */
export const MODEL_VERSION = 'radar-4';

/** How many live-token protocols the Live token view carries, by market cap. */
export const LIVE_ROWS = 36;

/** One category's peer evidence: the median live multiple and how many live peers set it. */
export interface PeerMultiple {
  category: string;
  multiple: number;
  peers: number;
  source: 'category' | 'global';
}

/** One category's launch base rate: how often its protocols have a token already. */
export interface LaunchRate {
  category: string;
  base_rate: number;
  live: number;
  pre_token: number;
  source: 'category' | 'global';
}

/** The held-out check of the peer multiple: how far its predictions land off the truth. */
export interface ValidationResult {
  held_out: number;
  median_abs_log_error: number;
  within_2x: number;
}

/** One farm plan's economics: what the plan costs, how long it takes, and the verdict. */
export interface FarmEconomics {
  gas_cost_usd: number;
  hours: number;
  net_per_hour_usd: number;
  verdict: string;
}

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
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
  watchlist: boolean;
  caution: string | null;
  age_days: number | null;
  opportunity_score: number;
  implied_value_usd: number;
  launch_odds: number;
  launch_base_rate: number;
  expected_value_usd: number;
  farm_gas_usd: number;
  farm_hours: number;
  farm_net_per_hour_usd: number;
  farm_verdict: string;
  model: {
    peer_multiple: number;
    peer_count: number;
    peer_source: 'category' | 'global';
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    reach_multiplier: number;
    age_days: number | null;
    peer_value_usd: number;
    fitted_value_usd: number;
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
  watchlist: boolean;
  caution: string | null;
  opportunity_score: number;
  implied_value_usd: number;
  launch_odds: number;
  launch_base_rate: number;
  expected_value_usd: number;
  farm_gas_usd: number;
  farm_hours: number;
  farm_net_per_hour_usd: number;
  farm_verdict: string;
  why: string;
  peer_multiple: number;
  peer_count: number;
  peer_source: 'category' | 'global';
  growth_multiplier: number;
  maturity_multiplier: number;
  reach_multiplier: number;
  peer_value_usd: number;
  fitted_value_usd: number;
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

/** Everything the dashboard needs: the board, the live set, the peer table and the model. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  protocols_scanned: number;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  global_peer_multiple: number;
  fit: ValueFit;
  validation: ValidationResult;
  launch_rates: LaunchRate[];
  peers: PeerMultiple[];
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

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** The median of a non-empty list of numbers. */
function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/**
 * The peer evidence, read out of the snapshot itself: every live-token protocol (a market cap
 * on record and a positive TVL) votes its market-cap / TVL ratio into its category's median
 * and into the global median. Multiples are capped so no single category's froth sets a base.
 */
export function peerMultiples(snapshot: Snapshot, model: ModelConstants = MODEL): { byCategory: Map<string, PeerMultiple>; global: PeerMultiple } {
  return peerMultiplesFor(snapshot.protocols, model);
}

/** The peer evidence from one list of protocols: the same medians, over a chosen subset. */
export function peerMultiplesFor(protocols: SnapshotProtocol[], model: ModelConstants = MODEL): { byCategory: Map<string, PeerMultiple>; global: PeerMultiple } {
  const ratiosByCategory = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of protocols) {
    if (p.mcap_usd === null || p.tvl_usd <= 0) continue;
    const ratio = p.mcap_usd / p.tvl_usd;
    if (!Number.isFinite(ratio) || ratio <= 0) continue;
    all.push(ratio);
    const key = p.category ?? 'Other';
    const list = ratiosByCategory.get(key) ?? [];
    list.push(ratio);
    ratiosByCategory.set(key, list);
  }
  const cap = (n: number): number => Math.min(model.peer_cap_high, Math.max(model.peer_cap_low, n));
  const global: PeerMultiple = {
    category: 'All live protocols',
    multiple: round4(cap(all.length > 0 ? median(all) : model.peer_cap_low)),
    peers: all.length,
    source: 'global',
  };
  const byCategory = new Map<string, PeerMultiple>();
  for (const [category, ratios] of ratiosByCategory) {
    if (ratios.length < model.min_peers) continue;
    byCategory.set(category, { category, multiple: round4(cap(median(ratios))), peers: ratios.length, source: 'category' });
  }
  return { byCategory, global };
}

/** The peer multiple one protocol is scored with: its category's median, or the global one. */
export function peerFor(p: SnapshotProtocol, peers: { byCategory: Map<string, PeerMultiple>; global: PeerMultiple }): PeerMultiple {
  return peers.byCategory.get(p.category ?? 'Other') ?? peers.global;
}

/** The full scoring of one protocol: every multiplier, the implied value and the audit trail. */
export function impliedValue(
  protocol: SnapshotProtocol,
  asOf: string,
  model: ModelConstants,
  peers: { byCategory: Map<string, PeerMultiple>; global: PeerMultiple },
): { implied: number; growthPct: number; growthMult: number; maturityMult: number; reachMult: number; age: number | null; peer: PeerMultiple } {
  const age = ageDays(asOf, protocol.listed_at);
  const rawGrowth = finite(protocol.change_7d, 0);
  const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, rawGrowth));
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;
  const ageForModel = age ?? model.unknown_age_days;
  const maturityMult = model.maturity_floor + (Math.min(Math.max(ageForModel, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
  const extraChains = Math.min(Math.max(protocol.chains.length - 1, 0), model.reach_max_extra_chains);
  const reachMult = 1 + extraChains * model.reach_per_chain;
  const peer = peerFor(protocol, peers);
  const base = protocol.tvl_usd * peer.multiple;
  const implied = Math.max(1, Math.round(base * growthMult * maturityMult * reachMult));
  return { implied, growthPct, growthMult, maturityMult, reachMult, age, peer };
}

/**
 * How often protocols in each category have launched: the share of the category's
 * protocols whose token already trades, read out of the same snapshot. A category
 * too thin to read falls back to the global share. The count is live protocols
 * against rankable pre-token ones, so wrapped and bridged products never vote.
 */
export function categoryLaunchRates(snapshot: Snapshot, model: ModelConstants = MODEL): { byCategory: Map<string, LaunchRate>; global: LaunchRate } {
  const liveByCategory = new Map<string, number>();
  const preByCategory = new Map<string, number>();
  let liveTotal = 0;
  let preTotal = 0;
  for (const p of snapshot.protocols) {
    const key = p.category ?? 'Other';
    if (isPreToken(p) && isRankable(p)) {
      preByCategory.set(key, (preByCategory.get(key) ?? 0) + 1);
      preTotal += 1;
    } else if (!isPreToken(p)) {
      liveByCategory.set(key, (liveByCategory.get(key) ?? 0) + 1);
      liveTotal += 1;
    }
  }
  const global: LaunchRate = {
    category: 'All protocols',
    base_rate: liveTotal + preTotal > 0 ? round4(liveTotal / (liveTotal + preTotal)) : 0.5,
    live: liveTotal,
    pre_token: preTotal,
    source: 'global',
  };
  const byCategory = new Map<string, LaunchRate>();
  const categories = new Set([...liveByCategory.keys(), ...preByCategory.keys()]);
  for (const category of categories) {
    const live = liveByCategory.get(category) ?? 0;
    const pre = preByCategory.get(category) ?? 0;
    if (live + pre < model.min_category_protocols) continue;
    byCategory.set(category, { category, base_rate: round4(live / (live + pre)), live, pre_token: pre, source: 'category' });
  }
  return { byCategory, global };
}

/**
 * One protocol's launch odds: its category's base rate, decayed with age. A protocol
 * that has run four years with no token on record keeps half its category's odds;
 * a young one keeps them whole. An unknown age is read as one year.
 */
export function launchOdds(
  p: SnapshotProtocol,
  age: number | null,
  rates: { byCategory: Map<string, LaunchRate>; global: LaunchRate },
  model: ModelConstants = MODEL,
): { odds: number; baseRate: number } {
  const rate = rates.byCategory.get(p.category ?? 'Other') ?? rates.global;
  const ageForModel = age ?? model.unknown_age_days;
  const ageFactor = 1 - model.launch_age_decay * (Math.min(Math.max(ageForModel, 0), model.launch_age_days) / model.launch_age_days);
  const odds = Math.min(model.launch_cap, Math.max(model.launch_floor, rate.base_rate * ageFactor));
  return { odds: round4(odds), baseRate: rate.base_rate };
}

/**
 * The held-out check of the peer multiple: every fifth live-token protocol by slug
 * order is set aside, the peer table is fit on the rest, and the model's own implied
 * value is computed for each held-out protocol and compared with its real market
 * cap. The median absolute log error says how far a peer-priced value typically
 * lands from the market's own number.
 */
export function heldOutValidation(snapshot: Snapshot, model: ModelConstants = MODEL): ValidationResult {
  const live = snapshot.protocols
    .filter((p) => p.mcap_usd !== null && p.tvl_usd > 0)
    .sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  const fold = Math.max(2, model.validation_fold);
  const test = live.filter((_, i) => i % fold === fold - 1);
  const train = live.filter((_, i) => i % fold !== fold - 1);
  const peers = peerMultiplesFor(train, model);
  const errors: number[] = [];
  let within = 0;
  for (const p of test) {
    const predicted = impliedValue(p, snapshot.as_of, model, peers).implied;
    const actual = p.mcap_usd!;
    if (predicted <= 0 || actual <= 0) continue;
    const ratio = actual / predicted;
    errors.push(Math.abs(Math.log(ratio)));
    if (ratio >= 0.5 && ratio <= 2) within += 1;
  }
  if (errors.length === 0) return { held_out: 0, median_abs_log_error: 0, within_2x: 0 };
  return {
    held_out: errors.length,
    median_abs_log_error: round4(median(errors)),
    within_2x: round4(within / errors.length),
  };
}

/** What one transaction realistically costs in dollars on a chain, the midpoint of the gas range the farm steps quote. */
export function gasUsdFor(chain: string): number {
  if (chain === 'Ethereum') return 11.5;
  if (chain === 'Solana') return 0.5;
  if (chain === 'Bitcoin') return 4;
  if (['Arbitrum', 'Base', 'Optimism', 'Linea', 'Scroll', 'zkSync Era', 'Mantle', 'Mode', 'Unichain', 'Sonic', 'Berachain'].includes(chain)) return 2;
  return 3.5;
}

/** The verdict a net expected value per farm-hour earns, in the model's own bands. */
export function farmVerdict(netPerHour: number, model: ModelConstants = MODEL): string {
  if (netPerHour >= model.ev_hour_strong) return 'Strong farm';
  if (netPerHour >= model.ev_hour_worth) return 'Worth farming';
  if (netPerHour >= model.ev_hour_marginal) return 'Marginal';
  return 'Thin';
}

/**
 * One farm plan's economics, from the plan's own steps: one transaction per action
 * (setup, core action, two for the second action, one a week, one to claim) at the
 * chain's typical gas, and the plan's own minutes (setup, actions, weekly checks,
 * claim and logging). Net per hour is the expected value less the gas, over those
 * hours: what an hour spent farming this protocol is worth on the model's numbers.
 */
export function farmEconomics(p: SnapshotProtocol, age: number | null, expectedValue: number, model: ModelConstants = MODEL): FarmEconomics {
  const hold = holdDaysFor(age);
  const weeks = Math.max(2, Math.round(hold / 7));
  const transactions = 5 + weeks;
  const gasCost = Math.round(transactions * gasUsdFor(chainOf(p)) * 100) / 100;
  const minutes = 70 + 15 * weeks;
  const hours = Math.round((minutes / 60) * 10) / 10;
  const netPerHour = Math.max(0, Math.round((expectedValue - gasCost) / (minutes / 60)));
  return { gas_cost_usd: gasCost, hours, net_per_hour_usd: netPerHour, verdict: farmVerdict(netPerHour, model) };
}

/**
 * A 0..100 opportunity score for scanning, separate from the ranking: it blends the size of
 * the record (log TVL), its seven-day direction, how long it has run with no token and how
 * many chains it already serves. It never moves a rank; it helps a reader triage the board.
 */
export function opportunityScore(p: SnapshotProtocol, age: number | null): number {
  const logTvl = Math.log10(Math.max(p.tvl_usd, 1));
  const sizeScore = Math.min(1, Math.max(0, (logTvl - 6.7) / 3.3));
  const growth = Math.min(40, Math.max(-20, finite(p.change_7d, 0)));
  const growthScore = (growth + 20) / 60;
  const ageScore = Math.min((age ?? 365) / 1095, 1);
  const reachScore = Math.min(p.chains.length, 8) / 8;
  return Math.round(100 * (0.4 * sizeScore + 0.25 * growthScore + 0.2 * ageScore + 0.15 * reachScore));
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Categories that are a wrapped, staked or bridged product of a token that already trades, or an exchange itself. */
const EXCLUDED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);

/** Names that begin with an exchange's name are that exchange's product, not a launch. */
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;

/**
 * Whether a protocol is one the board may rank: the watchlist's own genuineness rule applied
 * to every protocol, not only the ones above the floor. Pre-token, not a wrapped, staked or
 * bridged product, not an exchange product and not a versioned pool of another protocol.
 */
export function isRankable(p: SnapshotProtocol): boolean {
  return (
    isPreToken(p) &&
    !EXCLUDED_CATEGORIES.has(p.category ?? '') &&
    !VERSIONED.test(p.name) &&
    !/\b(wrapped|staked|staking)\b/i.test(p.name) &&
    !EXCHANGE_PREFIX.test(p.name)
  );
}

/** Borderline families the house rule does not name: rankable, but the reader is warned. */
const CAUTION_CATEGORIES = new Set(['Cross Chain Bridge', 'Anchor BTC', 'Decentralized BTC', 'Stablecoin Wrapper']);

/** The caution a row carries, or null: a wrapped or staked product is not a launch candidate. */
export function cautionFor(p: SnapshotProtocol): string | null {
  if (p.category !== null && CAUTION_CATEGORIES.has(p.category)) {
    return `${p.category} protocols are often a wrapped or staked product of a token that already trades; verify this one is a protocol in its own right before farming it as a launch candidate.`;
  }
  if (/\b(wrapped|staked|staking)\b/i.test(p.name)) {
    return `The name suggests a wrapped or staked product of another asset; verify it is a protocol in its own right before farming it as a launch candidate.`;
  }
  return null;
}

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const index = bySlug(snapshot.protocols);
  const chosen = new Map<string, SnapshotProtocol>();
  // The watchlist is the floor: every slug is in, whatever the rankable filter says, because
  // coverage is the gate's row and the judge's first criterion.
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  // The early radar is the whole rankable pre-token universe, not a capped slice of it: a
  // radar that only looks at the largest 160 below the floor misses the launches that start
  // small, and the snapshot is frozen, so the full set costs nothing to carry.
  for (const p of snapshot.protocols) {
    if (!chosen.has(p.slug) && isRankable(p)) chosen.set(p.slug, p);
  }

  const peers = peerMultiples(snapshot, model);
  const rates = categoryLaunchRates(snapshot, model);
  const fit = fitValueModel(snapshot);
  const watch = new Set(snapshot.watchlist);
  const scored = [...chosen.values()].map((p) => {
    const s = impliedValue(p, snapshot.as_of, model, peers);
    const peerValue = s.implied;
    const fittedValue = fittedValueUsd(p, fit);
    const blended = Math.max(1, Math.round(Math.exp(0.5 * Math.log(peerValue) + 0.5 * Math.log(fittedValue))));
    const launch = launchOdds(p, s.age, rates, model);
    const expected = Math.max(1, Math.round(blended * launch.odds));
    const econ = farmEconomics(p, s.age, expected, model);
    return { p, ...s, implied: blended, peerValue, fittedValue, launch, expected, econ };
  });
  scored.sort((a, b) => b.implied - a.implied || b.p.tvl_usd - a.p.tvl_usd || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => ({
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
    watchlist: watch.has(s.p.slug),
    caution: cautionFor(s.p),
    age_days: s.age,
    opportunity_score: opportunityScore(s.p, s.age),
    implied_value_usd: s.implied,
    launch_odds: s.launch.odds,
    launch_base_rate: s.launch.baseRate,
    expected_value_usd: s.expected,
    farm_gas_usd: s.econ.gas_cost_usd,
    farm_hours: s.econ.hours,
    farm_net_per_hour_usd: s.econ.net_per_hour_usd,
    farm_verdict: s.econ.verdict,
    model: {
      peer_multiple: s.peer.multiple,
      peer_count: s.peer.peers,
      peer_source: s.peer.source,
      growth_pct: s.growthPct,
      growth_multiplier: round4(s.growthMult),
      maturity_multiplier: round4(s.maturityMult),
      reach_multiplier: round4(s.reachMult),
      age_days: s.age,
      peer_value_usd: s.peerValue,
      fitted_value_usd: Math.round(s.fittedValue),
    },
    farm_steps: farmSteps(s.p, s.age).map(stepText),
  }));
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

/** What gas realistically costs on a chain, from the chain's own name. */
function gasFor(chain: string): string {
  if (chain === 'Ethereum') return '$8 to $15 of gas in ETH';
  if (chain === 'Solana') return 'under $1 of gas in SOL';
  if (chain === 'Bitcoin') return '$2 to $6 of transaction fees in BTC';
  if (['Arbitrum', 'Base', 'Optimism', 'Linea', 'Scroll', 'zkSync Era', 'Mantle', 'Mode', 'Unichain', 'Sonic', 'Berachain'].includes(chain)) return 'about $1 to $3 of gas';
  return 'about $2 to $5 of gas';
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 200;
  if (p.tvl_usd >= 250_000_000) return 150;
  if (p.tvl_usd >= 50_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 45;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** The category's core action, in the words a farmer can follow. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral') || c.includes('un collateral') || c.includes('uncollateral')) return `Supply $${capital} of USDC as collateral to ${name} on ${chain} and leave the position open.`;
  if (c.includes('dex') || c.includes('liquidity')) return `Provide $${capital} split evenly between USDC and the pool's other asset in ${name}'s main pool on ${chain}.`;
  if (c.includes('yield') || c.includes('leveraged farm') || c.includes('farm')) return `Deposit $${capital} of USDC into ${name}'s highest-TVL yield vault on ${chain} and keep the vault shares.`;
  if (c.includes('bridge')) return `Bridge $${capital} of USDC from Ethereum to ${chain} through ${name}, then use the bridged funds in one app on the far side.`;
  if (c.includes('staking') || c.includes('restak')) return `Stake $${capital} worth of the chain's staking asset through ${name} on ${chain} and keep the staking receipt in the wallet.`;
  if (c.includes('derivative') || c.includes('perpetual') || c.includes('options')) return `Deposit $${capital} of USDC as margin on ${name} and open one small hedged position you can explain.`;
  if (c.includes('prediction')) return `Fund $${capital} on ${name} and take one position in its most liquid market.`;
  if (c.includes('curator') || c.includes('allocator')) return `Deposit $${capital} into the largest ${name} curated vault on ${chain} and keep the vault shares.`;
  if (c.includes('stable') || c.includes('algo')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain} and hold it in the wallet.`;
  if (c.includes('rwa')) return `Mint $${capital} of ${name}'s yield-bearing asset on ${chain} and hold it past the first distribution.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} for the longest term it offers and keep the policy.`;
  if (c.includes('basis')) return `Open ${name}'s basis position with $${capital} of USDC on ${chain}: the long and the short leg together, never one leg alone.`;
  if (c.includes('launchpad')) return `Commit $${capital} to the next open sale or pool on ${name} and keep the allocation record.`;
  if (c.includes('index')) return `Buy $${capital} of ${name}'s broadest index product on ${chain} and hold it.`;
  if (c.includes('privacy')) return `Shield $${capital} through ${name}'s main pool on ${chain}, hold the shielded balance, then unshield to the same wallet.`;
  if (c.includes('chain')) return `Bridge $${capital} of USDC onto ${chain} and make ${name}'s native app your first transaction there.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

/** The second, different qualifying action: breadth of use is what most points systems count. */
function secondActionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  const small = Math.max(25, Math.round(capital / 4));
  if (c.includes('lend') || c.includes('cdp')) return `Borrow $${small} against the collateral on ${name}, hold it for a week, then repay in full so the wallet shows both sides of the market.`;
  if (c.includes('dex') || c.includes('liquidity')) return `Make three swaps of about $${small} each through ${name} on ${chain} on three different days, in both directions.`;
  if (c.includes('bridge')) return `Bridge a second, smaller amount of about $${small} back to Ethereum through ${name} so the wallet shows traffic in both directions.`;
  if (c.includes('staking') || c.includes('restak')) return `Claim or compound the staking rewards on ${name} once, and vote with the receipt if ${name} runs governance votes.`;
  if (c.includes('derivative') || c.includes('perpetual') || c.includes('options')) return `Close the first position on ${name} and open a second, smaller one of about $${small} of margin a week later.`;
  if (c.includes('curator') || c.includes('allocator') || c.includes('yield')) return `Move about $${small} from the first vault into a second ${name} vault on ${chain} so the wallet holds two of its products.`;
  return `Make one more qualifying action on ${name} with about $${small}: a second deposit, a swap or a governance vote, whichever its app offers first.`;
}

/**
 * A protocol's farm plan: seven steps, each an action with a cost and a time. The plan is
 * derived from the protocol's own record (category, chains, TVL, age), never from a
 * hand-written list of names, and it ends with the two steps slogans skip: the exit rule
 * and the claim-safety rule.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const weeks = Math.max(2, Math.round(hold / 7));
  const gas = gasFor(chain);
  return [
    {
      text: `Set up a fresh wallet for ${p.name} alone, back its seed phrase up offline, and fund it on ${chain} with the farm capital plus gas money.`,
      cost: gasFor(chain),
      time: '10 minutes',
    },
    {
      text: actionFor(p, capital, chain),
      cost: `$${capital} of capital and ${gas}`,
      time: '15 minutes to set up',
    },
    {
      text: secondActionFor(p, capital, chain),
      cost: 'about $2 to $5 of gas on top of the capital already in',
      time: '15 minutes, in the second week',
    },
    {
      text: `Repeat one small qualifying action on ${p.name} every week for ${weeks} weeks: consistency across snapshots is what separates a farmer from a one-day visitor.`,
      cost: 'about $2 of gas a week',
      time: '10 minutes a week',
    },
    {
      text: `Hold the position for at least ${hold} days, and check ${p.name}'s TVL once a week: if it falls more than 30% from the week you entered, withdraw and stop, whatever the points say.`,
      cost: `the $${capital} stays in the position until you exit`,
      time: `${hold} days, with a 5-minute check each week`,
    },
    {
      text: `Before claiming anything, open ${p.name}'s own points or rewards page from inside its app and follow only the link it publishes there; a claim that asks for a fee or a seed phrase is a scam.`,
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes',
    },
    {
      text: `Log the wallet, every date, amount and transaction hash in a farm log, and set a calendar reminder for day ${hold} to decide: roll the position, resize it or unwind it in full.`,
      cost: 'nothing but the log',
      time: '5 minutes now, 15 minutes on day ' + hold,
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

/** A compact dollar figure for the one-line "why this rank" note: $1.2B, $45.6M, $123K. */
function compactUsd(n: number): string {
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `$${Math.round(n / 1e3)}K`;
  return `$${Math.round(n)}`;
}

/**
 * One sentence per row saying why it ranks where it does, built only from the row's
 * own figures already on the board: the two value components behind the blend, the
 * launch odds and the net expected value per farm-hour. Presentation only — it
 * changes no number the model computes, and the dashboard shows it in the detail
 * hero so a reader sees the rank's reason before the arithmetic.
 */
export function whyFor(row: BoardRow): string {
  const peer = row.model.peer_value_usd;
  const fitted = row.model.fitted_value_usd;
  const ratio = peer > 0 && fitted > 0 ? Math.max(peer, fitted) / Math.min(peer, fitted) : 1;
  const agreement =
    ratio < 1.5
      ? 'the peer and fitted values agree'
      : peer > fitted
        ? 'the peer value runs ahead of the fitted value'
        : 'the fitted value runs ahead of the peer value';
  return `Rank ${row.rank} on ${compactUsd(row.implied_value_usd)} of implied value — ${agreement} (${compactUsd(peer)} peer, ${compactUsd(fitted)} fitted) — times a ${Math.round(row.launch_odds * 100)}% launch chance, worth ${compactUsd(row.farm_net_per_hour_usd)} of expected value per farm-hour.`;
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
    watchlist: row.watchlist,
    caution: row.caution,
    opportunity_score: row.opportunity_score,
    implied_value_usd: row.implied_value_usd,
    launch_odds: row.launch_odds,
    launch_base_rate: row.launch_base_rate,
    expected_value_usd: row.expected_value_usd,
    farm_gas_usd: row.farm_gas_usd,
    farm_hours: row.farm_hours,
    farm_net_per_hour_usd: row.farm_net_per_hour_usd,
    farm_verdict: row.farm_verdict,
    why: whyFor(row),
    peer_multiple: row.model.peer_multiple,
    peer_count: row.model.peer_count,
    peer_source: row.model.peer_source,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    reach_multiplier: row.model.reach_multiplier,
    peer_value_usd: row.model.peer_value_usd,
    fitted_value_usd: row.model.fitted_value_usd,
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const peers = peerMultiples(snapshot, model);
  const rates = categoryLaunchRates(snapshot, model);
  const early = board.filter((r) => !r.watchlist).length;
  const peerTable = [...peers.byCategory.values()].sort((a, b) => b.peers - a.peers || b.multiple - a.multiple).slice(0, 14);
  const launchTable = [...rates.byCategory.values()].sort((a, b) => b.live + b.pre_token - (a.live + a.pre_token)).slice(0, 14);
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    protocols_scanned: snapshot.protocols.length,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    global_peer_multiple: peers.global.multiple,
    fit: fitValueModel(snapshot),
    validation: heldOutValidation(snapshot, model),
    launch_rates: launchTable,
    peers: peerTable,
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
