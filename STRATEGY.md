# Strategy

## Goal

The score is final BTC × (1 − worst drawdown). That makes drawdown as
expensive as lost BTC: a bot that gains 5% but suffers a 5% drawdown scores
about the same as a bot that simply holds. So this bot trades for trend
gains while defending the equity peak aggressively.

## Signals

One decision per candle line, per asset (ETH, SOL, RAY), on 15-minute candles
quoted in BTC. All prices are compared as exact integers (BigInt); no floats
ever touch a price.

### Warm-up

An asset is not traded until 32 of its closes have been seen (8 hours), so
both averages below are defined.

### Entry — buy 25% of total holdings

All of these must hold:

1. The fast average (mean of the last 8 closes, 2 h) is above the slow
   average (mean of the last 32 closes, 8 h).
2. The close is at least 1% above the slow average — momentum confirmation,
   so a flat crossover does not trigger a buy.
3. This candle did not close down more than 2% from its open — no buying
   into a sharp drop.
4. No cooldown is running for the asset (8 steps after any sell) and no
   portfolio-wide buying pause is running.
5. The BTC balance can afford the buy. The bot tracks its own ledger (see
   below) and sizes the buy down if needed; if the affordable size would be
   under the 20% minimum, it holds instead.

One position per asset at a time; no pyramiding.

### Exits — sell 100%

Whichever comes first:

- **Trend gone:** the fast average falls back below the slow average.
- **Trailing stop:** the close drops more than 4% below the highest close
  seen since entry.

After any sell, that asset rests 8 steps (2 h) before it may be bought
again, so a whipsaw does not re-enter on the same noise.

### Portfolio circuit breaker

The bot tracks total holdings E (BTC balance plus every position at its
latest close) and its running peak. If E falls more than 3% below the peak,
it sells every position and stops buying for 24 steps (6 h). The peak is
what the score is measured against, so defending it matters more than
catching the next bounce.

## Ledger

The bot mirrors the replay engine in exact integers:

- A buy or sell decided on a line fills at the next candle's open, with the
  0.3% fee. The fill is applied when the asset's next line arrives (its close
  time exactly one step later); if the next step has no candle for the asset,
  the order is treated as rejected and nothing changes.
- Total holdings E = BTC balance + Σ position value at latest close, with
  value(q, p) = floor(q × p / 10¹²).
- Buy spend = floor(E × pct / 100), quantity =
  floor(floor(spend × 9970 / 10000) × 10¹² / open). Sell proceeds =
  floor(value(qty, open) × 9970 / 10000).

## Robustness

- Deterministic: no randomness, no clock, no network, no state beyond the
  lines seen — the two grading runs answer every line identically.
- A line that is not JSON, has an unknown asset, a bad price string, a
  non-"0" volume, a repeated or backwards timestamp, or a high/low that does
  not bracket its open and close is answered with a hold and leaves all
  state untouched.
- The bot reads lines until stdin closes, answers exactly one line per line
  in, and exits. It writes nothing to stderr.
