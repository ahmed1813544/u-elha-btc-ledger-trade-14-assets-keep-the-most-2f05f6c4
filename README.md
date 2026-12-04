# BTC Ledger bot — Trade 14 Assets, Keep the Most BTC

A trading bot for the [make.fun bounty](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4): it starts with 1 BTC of paper money and trades ETH, SOL and RAY against BTC on 15-minute candles, scored on the BTC it keeps times one minus its worst drawdown.

[![make.fun bounty](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/ahmed1813544/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/ahmed1813544/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

## How it works

Dual-EMA trend following per asset (see [STRATEGY.md](STRATEGY.md)): it buys
35% of holdings when the 2h EMA clears the 8h EMA and both the 2h and 16h
returns are positive, exits on an EMA cross down, a 3% trailing stop or a
−5% 2h return, and liquidates everything on a 3% equity drawdown with a
12-hour cooldown. About 9 trades per 3-day window — fees stay near 0.01 BTC
instead of the 0.23 BTC the kit's momentum baseline pays.

## Run it

`main.ts` is a single dependency-free file (Node 22+, erasable TypeScript).
It reads one JSON candle line per 15-minute step on stdin and answers each
with exactly one JSON decision line on stdout, then exits at end of input:

```sh
node main.ts
```

Practice score on the kit's Dec 1–4 window: **1.0286 BTC** (final 1.0491
BTC, worst drawdown 1.95%, 9 trades) — vs 1.0000 for hold and 0.6209 for the
momentum baseline.

## License

MIT — see [LICENSE](LICENSE).
