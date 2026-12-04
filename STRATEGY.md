# Strategy: dual-EMA trend following with a drawdown guard

## The game

The bot starts with 1 BTC of paper money and trades ETH, SOL and RAY, each
quoted in BTC, on 15-minute candles. Every trade pays a 0.3% fee, fills at the
next candle's open, and must be 20–100% of total holdings. The score is the
final BTC multiplied by one minus the worst drawdown, so a gain that comes
with a deep drawdown is worth less than the same gain held smoothly. The
final window (Dec 11–14) is recorded after entries close, so nothing here is
fitted to it: the rules below were chosen on the practice window (Dec 1–4)
and checked against adversarial replays of that window (played backwards, and
with the trend flipped halfway) to make sure a downtrend cannot hurt much.

## The idea

Alts move against BTC in multi-hour trends. The bot rides a confirmed
uptrend in one asset at a time, exits fast when the trend breaks, and sits in
BTC when nothing trends. It never chases a single candle: the momentum
baseline in the kit flips on every candle, makes 440 trades, and pays 0.23
BTC in fees for a 0.62 score. This bot makes about 9 trades in three days.

## Entry (per asset, independently)

All three conditions must hold on the asset's line:

1. **Fast EMA above slow EMA.** Fast EMA span 8 candles (2h), slow EMA span
   32 candles (8h); the fast must clear the slow by 0.4%.
2. **Short return positive.** The close is at least 0.8% above the close 8
   candles (2h) ago.
3. **Long return positive.** The close is at least 1% above the close 64
   candles (16h) ago. This is the filter that keeps the bot out of
   counter-trend bounces in a falling market: a bounce rarely lasts 16 hours.

Entries need 64 candles of history first, so the bot is flat for roughly the
first day of the window. That costs some upside in a fast-starting trend and
buys a lot of safety in a falling one.

**Size:** 35% of total holdings per entry, capped so one asset never exceeds
45% of holdings. With three assets the bot can hold at most about 70% in
alts (the BTC balance binds the third buy), so at least 30% stays in BTC at
all times.

## Exit (per asset)

The bot sells 100% of the position when any of these fires:

- the fast EMA crosses back below the slow EMA;
- the close falls 3% below the highest close since entry (trailing stop);
- the 2h return falls below −5%.

## Drawdown guard (whole portfolio)

The bot keeps its own exact ledger of its BTC balance, quantities and
pending orders (all integer pBTC math, mirroring the replay's rules), so it
always knows its own total holdings and equity peak. If equity falls 3%
below its peak, it liquidates every position at once and takes no new entries
for 12 hours (48 candles). The guard is what bounds the damage if the final
window trends the other way: on the practice window played backwards the bot
scores 0.987, and on a window whose trend flips halfway it scores 0.951 —
both far better than riding a downtrend down.

## What it does not do

- No leverage, no shorting, no martingale: a losing trade is never averaged
  down; the bot only enters flat, on a fresh confirmed trend.
- No randomness, no wall clock, no network: the same candles always produce
  the same decisions, so the two grading runs agree line for line.
- No orders on a line it cannot parse, and no order larger than the BTC
  balance minus buys already waiting to fill (with a 1% safety margin for
  fills of other assets that land before their next line is seen).

## Practice results (kit's local grader, Dec 1–4 window)

| | Score | Final BTC | Worst drawdown | Trades |
|---|---:|---:|---:|---:|
| This bot | 1.0286 | 1.0491 | 1.95% | 9 |
| Hold (never trades) | 1.0000 | 1.0000 | 0% | 0 |
| Momentum baseline | 0.6209 | 0.7880 | 21.20% | 440 |
