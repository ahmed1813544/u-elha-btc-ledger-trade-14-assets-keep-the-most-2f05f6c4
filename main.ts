// BTC Ledger bot: dual-EMA trend following on ETH / SOL / RAY quoted in BTC.
//
// Idea: alts vs BTC trend for hours at a time on 15-minute candles. The bot rides a
// confirmed uptrend in one asset at a time (bounded size, never all-in), exits fast
// when the trend breaks or a trailing stop is hit, and sits in BTC when nothing
// trends. A hard equity drawdown guard liquidates everything and imposes a
// cooldown, so a reversal in the unseen final window can only cost a few percent.
//
// The protocol (agent-fun/btc-ledger/v1): one JSON candle line in per asset per
// 15-minute step, one JSON decision line out before the next line arrives.
//   in:  {"asset":"ETH","t":<close ms>,"open":"…","high":"…","low":"…","close":"…","volume":"0"}
//   out: {"action":"hold"} | {"action":"buy","pct":N} | {"action":"sell","pct":N} (N whole 20..100)
// Prices are decimal integer strings in pBTC per whole unit. An order decided on a
// line fills at that asset's next candle open, with a 0.3% fee. The bot keeps its
// own exact ledger (BigInt pBTC) of balance, quantities and pending orders, so it
// sizes every trade from its own total holdings E and never asks for BTC it does
// not have. All indicator math is deterministic: same candles, same decisions.
//
// Laid out like an entrant's repository: the grader runs `node /bot/main.ts` with
// this directory mounted at /bot. One file, no import, erasable TypeScript
// (node 22 runs it as it is). Lines are split on "\n" alone; every line read is
// answered, a line it cannot read with a hold, and it exits at end of input.

const STEP_MS = 15 * 60_000;
const PBTC = 10n ** 12n;
const START_PBTC = PBTC;
const FEE_BPS = 30n;

// --- Strategy parameters (tuned on the practice window, kept robust) ---
const FAST_SPAN = 8; // fast EMA span, in candles (2h)
const SLOW_SPAN = 32; // slow EMA span, in candles (8h)
const ENTRY_GAP = 0.004; // fast EMA must clear slow EMA by this much to enter
const RET_WIN = 8; // return window, in candles (2h)
const ENTRY_RET = 0.008; // 2h return must exceed +0.8% to enter
const EXIT_RET = -0.05; // 2h return below -5% exits
const LONG_WIN = 64; // long return window, in candles (16h)
const LONG_RET_MIN = 0.01; // 16h return must exceed +1% to enter (trend filter)
const BUY_PCT = 35; // buy size, percent of total holdings
const MAX_ASSET_PCT = 45; // cap on one asset's position value, percent of holdings
const TRAIL_PCT = 0.03; // trailing stop: exit 3% below the peak close since entry
const GUARD_PCT = 0.03; // equity drawdown guard: liquidate all at -3% from peak
const COOLDOWN_STEPS = 48; // no new entries for 12h after the guard trips
const WARMUP = 12; // candles of history needed before the first entry

const HOLD = { action: 'hold' } as const;

const value = (qty: bigint, price: bigint): bigint => (qty * price) / PBTC;
const afterFee = (x: bigint): bigint => (x * (10000n - FEE_BPS)) / 10000n;

interface Pending {
  side: 'buy' | 'sell';
  t: number;
  amount: bigint; // buy: spend in pBTC; sell: quantity in 1e-12 units
}

interface AssetView {
  closes: number[]; // recent closes as floats (ratios only; exact ints stay in the ledger)
  emaFast: number;
  emaSlow: number;
  qty: bigint; // units held, in 1e-12
  pending: Pending | null;
  peakSinceEntry: number; // highest close seen while holding, for the trailing stop
}

const views = new Map<string, AssetView>();
const latest = new Map<string, bigint>(); // latest close per asset, pBTC
let btc = START_PBTC; // simulated BTC balance, pBTC
let t0: number | null = null;
let step = 0;
let equityPeak = START_PBTC;
let cooldownUntil = -1;

function viewOf(asset: string): AssetView {
  let v = views.get(asset);
  if (v === undefined) {
    v = { closes: [], emaFast: 0, emaSlow: 0, qty: 0n, pending: null, peakSinceEntry: 0 };
    views.set(asset, v);
  }
  return v;
}

/** Total holdings E: BTC balance plus every position at its latest close, no fee. */
function equity(): bigint {
  let e = btc;
  for (const [a, q] of views) {
    if (q.qty > 0n) e += value(q.qty, latest.get(a) ?? 0n);
  }
  return e;
}

/** Spend of buys still waiting to fill, across all assets. */
function waitingBuys(): bigint {
  let s = 0n;
  for (const v of views.values()) if (v.pending !== null && v.pending.side === 'buy') s += v.pending.amount;
  return s;
}

function decide(line: string): object {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== 'object') return HOLD;
  const { asset, t, open, close } = c;
  if (
    typeof asset !== 'string' ||
    !Number.isSafeInteger(t) ||
    typeof open !== 'string' ||
    typeof close !== 'string' ||
    !/^[0-9]{1,20}$/.test(open) ||
    !/^[0-9]{1,20}$/.test(close)
  ) {
    return HOLD;
  }
  const tNum = t as number;
  const o = BigInt(open);
  const k = BigInt(close);
  if (t0 === null) t0 = tNum;
  step = Math.round((tNum - t0) / STEP_MS);
  const v = viewOf(asset);
  const closeF = Number(close);

  // The order decided on this asset's previous line filled at this candle's open
  // only when this is the very next step; a later line means it was rejected.
  if (v.pending !== null) {
    if (tNum === v.pending.t + STEP_MS) {
      if (v.pending.side === 'buy') {
        const q = (afterFee(v.pending.amount) * PBTC) / o;
        if (q > 0n) {
          btc -= v.pending.amount;
          v.qty += q;
          v.peakSinceEntry = closeF;
        }
      } else {
        const gross = value(v.pending.amount, o);
        btc += afterFee(gross);
        v.qty -= v.pending.amount;
        v.peakSinceEntry = 0;
      }
    }
    v.pending = null;
  }

  latest.set(asset, k);
  v.closes.push(closeF);
  if (v.closes.length > 160) v.closes.shift();
  const aF = 2 / (FAST_SPAN + 1);
  const aS = 2 / (SLOW_SPAN + 1);
  if (v.closes.length === 1) {
    v.emaFast = closeF;
    v.emaSlow = closeF;
  } else {
    v.emaFast += aF * (closeF - v.emaFast);
    v.emaSlow += aS * (closeF - v.emaSlow);
  }

  const e = equity();
  if (e > equityPeak) equityPeak = e;

  // Equity drawdown guard: liquidate this asset and stop entering for a while.
  if (e < (equityPeak * BigInt(Math.round((1 - GUARD_PCT) * 1e6))) / 1000000n) {
    equityPeak = e; // reset so the guard does not re-trip on the same drawdown
    cooldownUntil = step + COOLDOWN_STEPS;
    if (v.qty > 0n && v.pending === null) {
      const want = e; // sell 100%: the whole position
      const q = (want * PBTC) / k;
      const sellQty = q >= v.qty ? v.qty : q;
      if (sellQty > 0n) {
        v.pending = { side: 'sell', t: tNum, amount: sellQty };
        return { action: 'sell', pct: 100 };
      }
    }
    return HOLD;
  }

  const retWin =
    v.closes.length > RET_WIN ? (closeF - v.closes[v.closes.length - 1 - RET_WIN]) / v.closes[v.closes.length - 1 - RET_WIN] : 0;
  const retLong =
    v.closes.length > LONG_WIN ? (closeF - v.closes[v.closes.length - 1 - LONG_WIN]) / v.closes[v.closes.length - 1 - LONG_WIN] : 0;

  if (v.qty > 0n) {
    // Holding: trail the peak and exit on trend break, trailing stop, or reversal.
    // Price falling below the slow EMA is the fastest reversal signal: the fast
    // EMA can take many candles to cross the slow one after a top.
    if (closeF > v.peakSinceEntry) v.peakSinceEntry = closeF;
    const broke = v.emaFast < v.emaSlow;
    const stopped = closeF < v.peakSinceEntry * (1 - TRAIL_PCT);
    const reversed = retWin < EXIT_RET;
    if ((broke || stopped || reversed) && v.pending === null) {
      const q = (e * PBTC) / k; // sell 100% of holdings: the whole position
      const sellQty = q >= v.qty ? v.qty : q;
      if (sellQty > 0n) {
        v.pending = { side: 'sell', t: tNum, amount: sellQty };
        return { action: 'sell', pct: 100 };
      }
    }
    return HOLD;
  }

  // Flat: enter only on a confirmed uptrend, after warm-up and outside cooldown.
  if (v.pending !== null) return HOLD;
  if (step < WARMUP || step < cooldownUntil) return HOLD;
  if (v.closes.length <= LONG_WIN) return HOLD; // need a full long window before judging the trend
  const trending = v.emaFast > v.emaSlow * (1 + ENTRY_GAP);
  if (!trending || retWin < ENTRY_RET || retLong < LONG_RET_MIN) return HOLD;

  // Size the buy: BUY_PCT of holdings, capped so one asset never exceeds
  // MAX_ASSET_PCT of holdings, and never more BTC than the balance holds after
  // buys already waiting to fill (with a 1% safety margin for fills of other
  // assets that land before their next line is seen).
  let spend = (e * BigInt(BUY_PCT)) / 100n;
  const cap = (e * BigInt(MAX_ASSET_PCT)) / 100n;
  if (spend > cap) spend = cap;
  const avail = btc - waitingBuys() - e / 100n;
  if (spend > avail) spend = avail;
  if (spend <= 0n) return HOLD;
  const pct = Number((spend * 100n) / e);
  if (pct < 20 || pct > 100) return HOLD;
  v.pending = { side: 'buy', t: tNum, amount: (e * BigInt(pct)) / 100n };
  return { action: 'buy', pct };
}

async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

for await (const line of stdinLines()) {
  if (!process.stdout.write(`${JSON.stringify(decide(line))}\n`)) {
    await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
  }
}
