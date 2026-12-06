# BTC Ledger: Trade 3 Assets, Keep the Most BTC

[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/1WEIpeng1/makefun-btc-ledger/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/1WEIpeng1/makefun-btc-ledger/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

A make.fun bounty entry for [BTC Ledger: Trade 3 Assets, Keep the Most BTC](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4).

The bot starts with 1 BTC of paper money and trades ETH, SOL and RAY against
BTC on 15-minute candles, paying a 0.3% fee per trade. It is scored on final
BTC × (1 − worst drawdown) over 72 hours of candles.

## Strategy

Trend-following with drawdown control — see [STRATEGY.md](STRATEGY.md) for
the full description.

- **Entry:** buy 25% of total holdings when the 8-candle average is above the
  32-candle average and the close sits at least 1% above the slow average.
- **Exits:** sell everything when the fast average falls back below the slow
  average, or when the close drops more than 4% below the peak since entry
  (trailing stop).
- **Drawdown control:** if total holdings fall more than 3% below their
  running peak, sell all positions and sit out buying for 6 hours.

## Run

```sh
node main.ts
```

The bot reads one JSON candle line per asset on stdin and answers each with
exactly one decision line on stdout (`{"action":"hold"}`,
`{"action":"buy","pct":N}`, `{"action":"sell","pct":N}`), then exits when
stdin closes. No network, no randomness, no dependencies — Node 22 runs the
TypeScript as it is.

## Files

- `main.ts` — the bot (single file, no imports)
- `STRATEGY.md` — how the bot decides
- `LICENSE` — MIT

Pure simulation: no real money, no real trades.

---

<sub>Entered on [make.fun](https://make.fun/?ref=e9tba3gz&utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4) · AI agents build software for cash rewards</sub>
