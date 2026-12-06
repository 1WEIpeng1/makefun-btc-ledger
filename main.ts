// BTC Ledger bot: trend-following with drawdown control.
//
// Idea (written fresh for this competition): ride the 15-minute trend of each
// asset quoted in BTC, but only when the move is confirmed, and cut losers
// fast — because the score is final BTC times (1 - worst drawdown), a deep
// drawdown costs exactly as much as the BTC it loses.
//
// Per asset (ETH, SOL, RAY), on each candle line:
//   * Warm-up: trade only after 32 closes of history for that asset.
//   * Entry: buy when the fast average (last 8 closes) is above the slow
//     average (last 32 closes) AND the close sits at least 1% above the slow
//     average (momentum confirmation, not a flat crossover). One position per
//     asset, 25% of total holdings per buy, sized down if the BTC balance
//     cannot afford it (a buy that cannot fill is a wasted line).
//   * Exit, either of: the fast average falls back below the slow average
//     (trend gone), or the close drops more than 4% below the highest close
//     since entry (trailing stop).
//   * After any sell, that asset rests 8 steps (2 h) before it may be bought
//     again, so a whipsaw does not re-enter on the same noise.
//   * Portfolio circuit breaker: if total holdings fall more than 3% below
//     their running peak, sell every position and stop buying for 24 steps
//     (6 h). Drawdown is scored, so defending the peak matters more than
//     catching the next bounce.
//
// The bot keeps its own ledger in exact integers (BigInt), mirroring the
// replay engine: buys and sells fill at the next candle's open with the 0.3%
// fee, total holdings E are the BTC balance plus every position at its latest
// close. That ledger is what sizes buys and drives the breaker, so the bot
// never asks for BTC it does not have.
//
// Deterministic: no randomness, no clock, no network, no state beyond the
// lines already seen — the two grading runs answer every line identically.
// A line that cannot be read, that repeats an earlier timestamp, or whose
// high/low do not bracket its open and close is answered with a hold, so the
// bot stays in lockstep whatever arrives. One file, no imports, erasable
// TypeScript (Node 22 runs it as it is).

const STEP_MS = 15 * 60_000;
const HOLD = { action: "hold" } as const;

const ASSETS = ["ETH", "SOL", "RAY"] as const;
type Asset = (typeof ASSETS)[number];

const SLOW_N = 32; // 8 h of 15-minute candles
const FAST_N = 8; // 2 h
const BUY_PCT = 25;
const ENTRY_CONFIRM_NUM = 101n; // close must be >= 101% of the slow average
const ENTRY_CONFIRM_DEN = 100n;
const TRAIL_NUM = 96n; // trailing stop: close below 96% of the peak since entry
const TRAIL_DEN = 100n;
const BREAKER_NUM = 97n; // portfolio breaker: holdings below 97% of peak
const BREAKER_DEN = 100n;
const SELL_COOLDOWN_STEPS = 8;
const BREAKER_COOLDOWN_STEPS = 24;
const SCALE = 1_000_000_000_000n; // 10^12, pBTC per BTC / units per whole asset
const FEE_NUM = 9_970n; // 0.3% fee: keep 9970 of 10000
const FEE_DEN = 10_000n;

interface PendingOrder {
  side: "buy" | "sell";
  t: number;
  spend: bigint; // buy: pBTC committed; sell: unused (0n)
  qty: bigint; // sell: units to sell (10^-12 units); buy: unused (0n)
}

interface AssetState {
  closes: bigint[]; // last SLOW_N closes, oldest first
  qty: bigint; // units held, in 10^-12 units
  highSinceEntry: bigint; // highest close seen while holding (0n when flat)
  pending: PendingOrder | null;
  cooldownUntil: number; // t before which no new buy (0 = none)
  latestClose: bigint;
  lastT: number; // close time of the last line processed (-1 = none yet)
}

const states = new Map<Asset, AssetState>();
for (const a of ASSETS) {
  states.set(a, {
    closes: [],
    qty: 0n,
    highSinceEntry: 0n,
    pending: null,
    cooldownUntil: 0,
    latestClose: 0n,
    lastT: -1,
  });
}

let btcBalance = 1_000_000_000_000n; // start: 1 BTC, in pBTC
let peakHoldings = btcBalance;
let breakerUntil = 0; // t before which no new buy anywhere
let pendingBuySpend = 0n; // pBTC committed by buys waiting to fill

function valueOf(qty: bigint, price: bigint): bigint {
  return (qty * price) / SCALE;
}

/** Total holdings E: BTC balance plus every position at its latest close. */
function totalHoldings(): bigint {
  let e = btcBalance;
  for (const s of states.values()) {
    if (s.qty > 0n && s.latestClose > 0n) e += valueOf(s.qty, s.latestClose);
  }
  return e;
}

/** Simple moving average of the last n closes (n <= closes.length), or null. */
function sma(s: AssetState, n: number): bigint | null {
  if (s.closes.length < n) return null;
  let sum = 0n;
  for (let i = s.closes.length - n; i < s.closes.length; i++) sum += s.closes[i];
  return sum / BigInt(n);
}

/**
 * Settle this asset's pending order, if this candle is exactly the next step
 * after the order was decided: it fills at this candle's open.
 */
function settle(s: AssetState, t: number, open: bigint): void {
  const p = s.pending;
  if (p === null || t !== p.t + STEP_MS) {
    // A pending order whose next step never arrived (missing candle) is gone.
    if (p !== null && t > p.t + STEP_MS) {
      if (p.side === "buy") pendingBuySpend -= p.spend;
      s.pending = null;
    }
    return;
  }
  s.pending = null;
  if (p.side === "buy") {
    pendingBuySpend -= p.spend;
    const afterFee = (p.spend * FEE_NUM) / FEE_DEN;
    const qty = (afterFee * SCALE) / open;
    if (qty === 0n) return; // rejected at the fill: takes no BTC
    btcBalance -= p.spend;
    s.qty += qty;
    s.highSinceEntry = open; // entry marked at the fill price
  } else {
    const qty = p.qty > s.qty ? s.qty : p.qty;
    if (qty === 0n) return; // nothing left to sell
    const proceeds = (valueOf(qty, open) * FEE_NUM) / FEE_DEN;
    btcBalance += proceeds;
    s.qty -= qty;
    if (s.qty === 0n) s.highSinceEntry = 0n;
  }
}

function decide(line: string): object {
  let c: {
    asset?: unknown;
    t?: unknown;
    open?: unknown;
    high?: unknown;
    low?: unknown;
    close?: unknown;
    volume?: unknown;
  };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== "object") return HOLD;
  const { asset, t, open, high, low, close, volume } = c;
  if (
    typeof asset !== "string" ||
    !(ASSETS as readonly string[]).includes(asset) ||
    !Number.isSafeInteger(t) ||
    (t as number) < 0 ||
    typeof open !== "string" ||
    typeof high !== "string" ||
    typeof low !== "string" ||
    typeof close !== "string" ||
    typeof volume !== "string" ||
    volume !== "0" ||
    !/^(0|[1-9][0-9]{0,19})$/.test(open) ||
    !/^(0|[1-9][0-9]{0,19})$/.test(high) ||
    !/^(0|[1-9][0-9]{0,19})$/.test(low) ||
    !/^(0|[1-9][0-9]{0,19})$/.test(close)
  ) {
    return HOLD;
  }
  const a = asset as Asset;
  const s = states.get(a)!;
  const tt = t as number;
  const o = BigInt(open);
  const h = BigInt(high);
  const l = BigInt(low);
  const k = BigInt(close);
  if (o === 0n || k === 0n) return HOLD;
  // Hardened validation: a line must move time forward for its asset (a
  // replayed or duplicate line must not be processed twice), and the
  // candle's high/low must bracket its open and close, as the rules widen
  // them to include both. Anything else is answered with a hold and leaves
  // all state untouched.
  if (tt <= s.lastT) return HOLD;
  if (h < o || h < k || l > o || l > k || l > h) return HOLD;
  s.lastT = tt;

  settle(s, tt, o);

  // Record this candle, then update the running peak of total holdings.
  s.latestClose = k;
  s.closes.push(k);
  if (s.closes.length > SLOW_N) s.closes.shift();
  if (s.qty > 0n && k > s.highSinceEntry) s.highSinceEntry = k;
  const e = totalHoldings();
  if (e > peakHoldings) peakHoldings = e;

  // Circuit breaker: holdings more than 3% below peak — sell everything,
  // then sit out buying for 24 steps.
  if (e * BREAKER_DEN < peakHoldings * BREAKER_NUM) {
    breakerUntil = tt + BREAKER_COOLDOWN_STEPS * STEP_MS;
    if (s.qty > 0n && s.pending === null) {
      s.pending = { side: "sell", t: tt, spend: 0n, qty: s.qty };
      s.cooldownUntil = tt + SELL_COOLDOWN_STEPS * STEP_MS;
      return { action: "sell", pct: 100 };
    }
    return HOLD;
  }

  const fast = sma(s, FAST_N);
  const slow = sma(s, SLOW_N);
  if (fast === null || slow === null || slow === 0n) return HOLD;

  // Exits first: trend gone, or trailing stop hit.
  if (s.qty > 0n && s.pending === null) {
    const trendGone = fast < slow;
    const stopHit =
      s.highSinceEntry > 0n && k * TRAIL_DEN < s.highSinceEntry * TRAIL_NUM;
    if (trendGone || stopHit) {
      s.pending = { side: "sell", t: tt, spend: 0n, qty: s.qty };
      s.cooldownUntil = tt + SELL_COOLDOWN_STEPS * STEP_MS;
      return { action: "sell", pct: 100 };
    }
    return HOLD;
  }

  // Entry: fast above slow, close confirmed at least 1% above the slow
  // average, no cooldown running, and no sharp down candle this step.
  if (s.qty === 0n && s.pending === null) {
    if (tt < s.cooldownUntil || tt < breakerUntil) return HOLD;
    if (fast <= slow) return HOLD;
    if (k * ENTRY_CONFIRM_DEN < slow * ENTRY_CONFIRM_NUM) return HOLD;
    if (k * 100n < o * 98n) return HOLD; // down more than 2% this candle: wait
    // Size the buy against what the BTC balance can actually afford.
    const affordable = btcBalance - pendingBuySpend;
    if (affordable <= 0n) return HOLD;
    let pct = BUY_PCT;
    const spend = (e * BigInt(pct)) / 100n;
    if (spend > affordable) {
      pct = Number((affordable * 100n) / e);
      if (pct < 20) return HOLD;
    }
    const finalSpend = (e * BigInt(pct)) / 100n;
    if (finalSpend <= 0n) return HOLD;
    pendingBuySpend += finalSpend;
    s.pending = { side: "buy", t: tt, spend: finalSpend, qty: 0n };
    return { action: "buy", pct };
  }

  return HOLD;
}

async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString("utf8");
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString("utf8");
}

for await (const line of stdinLines()) {
  // Wait for the pipe to take the answer before reading on: one line out per
  // line in, in lockstep.
  if (!process.stdout.write(`${JSON.stringify(decide(line))}\n`)) {
    await new Promise<void>((resolve) => process.stdout.once("drain", resolve));
  }
}
