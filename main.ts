// Hourly SOL/USDC paper-trading bot for the agent-fun/bars-replay/v1 harness.
//
// Strategy: cross-sectional, volatility-adjusted momentum rotation over the whole
// listed universe (SOL included), long-only, paper money only.
//
//   - History: every close seen, warm-up bars included. The first decision waits
//     for 6 tradable bars so the short momentum leg has something to measure;
//     after that the book is rebalanced every 12 bars (12h on this harness).
//   - Score per symbol: the average of its 12-bar and 36-bar returns (shorter
//     lookbacks while history is still growing), divided by the standard
//     deviation of its last 24 hourly log returns — return per unit of chop,
//     so a quiet climber outranks a violent one with the same raw gain.
//   - Eligibility: close above its EMA(21) and a positive 12-bar return. The
//     top 3 eligible symbols are held at up to the harness weight cap each,
//     scaled down toward 65% of the cap for names more volatile than the
//     median pick, so the choppiest name never carries the largest risk; the rest
//     of the book stays in cash, which is what beats buy-and-hold in a falling
//     tape. If nothing is eligible, the 2 strongest symbols by score are held
//     at half size instead of going fully flat, keeping some upside if the
//     tape turns and keeping the trade count above the guardrail minimum.
//   - Risk exit between rebalances: a position worth 4.5% less than its cost
//     is sold at the next open and blacklisted until the next rebalance, so a
//     broken name cannot be re-bought on the following bar.
//   - Execution: orders decided on a close fill at the next open. A sell's
//     proceeds cannot fund a buy in the same reply, so rotation is two-phase
//     by construction: every bar re-issues sells for held names outside the
//     target book and buys for target names not yet held (sized from cash on
//     hand), which also retries any order the market refused. Slippage is
//     capped at 150 bps past the deciding close; a gap beyond that simply
//     defers the trade a bar instead of filling at a distressed price.
//   - Deterministic: no clock, no environment, no randomness; ties break by
//     symbol name. Only node: builtins, via the vendored protocol shim.

import { BPS, runBars, type BuyInput, type OrderInput, type SellInput } from './vendor/makefun-bars.ts';

const FIRST_DECISION_BAR = 6;
const REBALANCE_EVERY = 12;
const MAX_POSITIONS = 3;
const FALLBACK_POSITIONS = 2;
const FALLBACK_WEIGHT_BPS = 1250;
const STOP_LOSS_BPS = 450;
const MAX_SLIPPAGE_BPS = 150;

const closes = new Map<string, number[]>();
/** Target book: symbol -> target weight in bps of equity. */
let target = new Map<string, number>();
/** Symbols stopped out since the last rebalance: not re-bought until it. */
const blacklisted = new Set<string>();

function ret(c: number[], lookback: number): number {
  const lb = Math.min(lookback, c.length - 1);
  if (lb < 1) return 0;
  return c[c.length - 1] / c[c.length - 1 - lb] - 1;
}

function ema(c: number[], span: number): number {
  const k = 2 / (Math.min(span, c.length) + 1);
  let v = c[0];
  for (let i = 1; i < c.length; i++) v += k * (c[i] - v);
  return v;
}

function volatility(c: number[]): number {
  const from = Math.max(1, c.length - 24);
  const rets: number[] = [];
  for (let i = from; i < c.length; i++) rets.push(Math.log(c[i] / c[i - 1]));
  if (rets.length < 2) return 0.01;
  const mean = rets.reduce((a, x) => a + x, 0) / rets.length;
  const varSum = rets.reduce((a, x) => a + (x - mean) * (x - mean), 0);
  return Math.sqrt(varSum / rets.length);
}

function score(c: number[]): number {
  const momentum = 0.5 * ret(c, 12) + 0.5 * ret(c, 36);
  return momentum / (volatility(c) * Math.sqrt(12) + 1e-9);
}

function rebalance(symbols: string[], weightCapBps: number): void {
  blacklisted.clear();
  const scored = symbols
    .filter((s) => (closes.get(s)?.length ?? 0) >= 3)
    .map((s) => {
      const c = closes.get(s)!;
      return {
        symbol: s,
        score: score(c),
        vol: volatility(c),
        eligible: c[c.length - 1] > ema(c, 21) && ret(c, 12) > 0,
      };
    })
    .sort((a, b) => b.score - a.score || (a.symbol < b.symbol ? -1 : 1));
  const eligible = scored.filter((x) => x.eligible).slice(0, MAX_POSITIONS);
  const picks = eligible.length > 0 ? eligible : scored.slice(0, FALLBACK_POSITIONS);
  const baseBps = eligible.length > 0 ? weightCapBps : Math.min(FALLBACK_WEIGHT_BPS, weightCapBps);
  // Volatility-aware sizing: names choppier than the median pick are scaled
  // down (floor 65% of base), calmer names keep the full base weight.
  const vols = picks.map((x) => x.vol).sort((a, b) => a - b);
  const medianVol = vols.length === 0 ? 0 : vols[Math.floor(vols.length / 2)];
  target = new Map();
  for (const x of picks) {
    const factor = medianVol > 0 && x.vol > medianVol ? Math.max(0.65, medianVol / x.vol) : 1;
    target.set(x.symbol, Math.floor(baseBps * factor));
  }
}

await runBars({
  onBatch(state, batch) {
    for (const bar of batch.bars) {
      const scale = state.symbols.get(bar.symbol)?.price_scale ?? 0;
      const price = Number(bar.c) / 10 ** scale;
      const list = closes.get(bar.symbol) ?? [];
      list.push(price);
      closes.set(bar.symbol, list);
    }
    if (state.warmingUp) return [];
    const t = state.seq - state.warmupBars;
    if (t < FIRST_DECISION_BAR) return [];

    const { caps, fees } = state.hello;
    if ((t - FIRST_DECISION_BAR) % REBALANCE_EVERY === 0) {
      rebalance(state.hello.symbols.map((s) => s.symbol), caps.max_weight_bps);
    }

    // Stop-loss: drop broken positions from the target book until next rebalance.
    for (const [symbol, held] of state.positions) {
      const value = state.value(symbol, held.qty);
      if (value * BPS < held.cost * (BPS - BigInt(STOP_LOSS_BPS))) {
        target.delete(symbol);
        blacklisted.add(symbol);
      }
    }

    const sells: SellInput[] = [];
    for (const [symbol, held] of state.positions) {
      if (!target.has(symbol)) {
        sells.push({ side: 'sell', symbol, qty: held.qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
      }
    }

    const buys: BuyInput[] = [];
    const wanted = [...target.entries()].filter(
      ([symbol]) => !state.positions.has(symbol) && !blacklisted.has(symbol),
    );
    let cash = state.cash;
    for (const [symbol, weightBps] of wanted) {
      if (state.positions.size - sells.length + buys.length >= caps.max_open_positions) break;
      let notional = (BigInt(weightBps) * state.equity) / BPS;
      const room = state.weightRoom(symbol);
      if (notional > room) notional = room;
      // Split scarce cash evenly across the names still to buy.
      const share = cash / BigInt(wanted.length - buys.length);
      if (notional > share) notional = share;
      if (notional < BigInt(fees.min_notional_quote_units)) continue;
      buys.push({ side: 'buy', symbol, notional_quote_units: notional, max_slippage_bps: MAX_SLIPPAGE_BPS });
      cash -= notional;
    }

    const orders: OrderInput[] = [...sells, ...buys];
    return orders.slice(0, caps.max_orders_per_bar);
  },
});
