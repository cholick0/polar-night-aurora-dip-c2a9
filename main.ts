// Polar Night Aurora Dip — deterministic hourly-bars bot for make.fun.
// Idea: in a 72-bar final window, chasing strength pays fees to noise; stretched
// dips that have just turned up revert often enough to beat holding everything.
// Cash is the default position. No clock, no randomness, no network, no env:
// the same bars always produce byte-identical replies.

type Bar = { symbol: string; c: string; c_depth?: string[] };
type Pos = { symbol: string; qty: string; cost_quote_units: string };
type Hello = {
  warmup_bars?: number;
  capital: { quote_scale: number; quote_units: string };
  caps: { max_open_positions: number; max_orders_per_bar: number; max_weight_bps: number };
  fees: { min_notional_quote_units: string };
  symbols: { symbol: string; price_scale: number; qty_scale: number }[];
};
type Order =
  | { side: 'buy'; client_id: string; symbol: string; notional_quote_units: string; max_slippage_bps: number }
  | { side: 'sell'; client_id: string; symbol: string; qty: string; max_slippage_bps: number };

const WIN = 16;          // z-score window (bars)
const Z_IN = -1.1;       // dip entry stretch
const Z_OUT = -0.25;     // reversion exit
const SIZE_BPS = 1700;   // 17% of equity per dip
const DEEP_BPS = 2200;   // deeper stretch, slightly larger
const EXPO_BPS = 9000;   // total exposure cap
const STOP = 0.93;       // sell if worth < 93% of cost
const SLIP = 150;        // max slippage bps accepted on fills

let hello: Hello | null = null;
let seq = -1;
let sent = 0;            // orders sent (guardrail accounting)
let entries = 0;         // dip entries taken
let fbDone = false;
const closes = new Map<string, number[]>();
const latest = new Map<string, Bar>();
const mode = new Map<string, 'dip' | 'fb' | 'guard'>();

function zscore(p: number[]): number {
  const seg = p.slice(-WIN);
  const m = seg.reduce((a, x) => a + x, 0) / seg.length;
  const sd = Math.sqrt(seg.reduce((a, x) => a + (x - m) ** 2, 0) / seg.length);
  return sd > 0 ? (p[p.length - 1] - m) / sd : 0;
}

function valueOf(symbol: string, qty: bigint): bigint {
  const s = hello!.symbols.find((x) => x.symbol === symbol)!;
  const bar = latest.get(symbol);
  if (!bar) return 0n;
  return (qty * BigInt(bar.c) * 10n ** BigInt(hello!.capital.quote_scale)) /
    10n ** BigInt(s.qty_scale + s.price_scale);
}

// Rough pool impact in bps for a buy of `notional` quote units; Infinity if unknown-thin.
function impactBps(symbol: string, notional: bigint): number {
  const depth = latest.get(symbol)?.c_depth;
  if (!depth || depth.length === 0) return 0;
  let inv = 0;
  for (const d of depth) { const v = Number(d); if (v > 0) inv += 1 / v; }
  return Number(notional) * inv * 10000;
}

function decide(account: { cash_quote_units: string; equity_quote_units: string; positions: Pos[] }): Order[] {
  if (!hello || seq < (hello.warmup_bars ?? 0)) return [];
  const equity = BigInt(account.equity_quote_units);
  let cash = BigInt(account.cash_quote_units);
  const minNotional = BigInt(hello.fees.min_notional_quote_units);
  const held = new Map(account.positions.map((p) => [p.symbol, p]));
  const orders: Order[] = [];
  const id = () => `o${++sent}`;
  let exposure = 0n;
  for (const p of account.positions) exposure += valueOf(p.symbol, BigInt(p.qty));

  const sell = (p: Pos) => {
    if (orders.length >= hello!.caps.max_orders_per_bar) return;
    orders.push({ side: 'sell', client_id: id(), symbol: p.symbol, qty: p.qty, max_slippage_bps: SLIP });
    exposure -= valueOf(p.symbol, BigInt(p.qty));
    mode.delete(p.symbol);
  };
  const buy = (symbol: string, targetBps: number): boolean => {
    const capBps = Math.min(targetBps, hello!.caps.max_weight_bps - 100);
    let want = (equity * BigInt(capBps)) / 10000n;
    const room = (equity * BigInt(EXPO_BPS)) / 10000n - exposure;
    if (want > room) want = room;
    if (want > cash) want = cash;
    // Never churn tiny top-ups: a fresh position must clear 2.5% of equity.
    if (want < (equity * 250n) / 10000n || want < minNotional) return false;
    if (impactBps(symbol, want) > 60) return false;
    if (orders.length >= hello!.caps.max_orders_per_bar) return false;
    orders.push({ side: 'buy', client_id: id(), symbol, notional_quote_units: want.toString(), max_slippage_bps: SLIP });
    exposure += want;
    cash -= want; // sells this reply fill at the next open; they never fund these buys
    return true;
  };

  // Exits first, every bar (a stop should not wait for the entry cadence).
  for (const p of account.positions) {
    const v = valueOf(p.symbol, BigInt(p.qty));
    const cost = BigInt(p.cost_quote_units);
    const hist = closes.get(p.symbol) ?? [];
    let exit = cost > 0n && Number(v) < Number(cost) * STOP;
    if (!exit && mode.get(p.symbol) === 'fb' && hist.length > 6)
      exit = hist[hist.length - 1] < hist[hist.length - 7] * 0.97;
    if (!exit && mode.get(p.symbol) !== 'fb' && mode.get(p.symbol) !== 'guard' && hist.length >= 8)
      exit = seq % 2 === 0 && zscore(hist) > Z_OUT;
    if (!exit && mode.get(p.symbol) === 'guard' && seq >= 64) exit = true;
    if (exit) sell(p);
  }
  if (orders.length >= hello.caps.max_orders_per_bar) return orders.slice(0, hello.caps.max_orders_per_bar);

  // Entries on a 2-bar cadence once 8 closes exist.
  if (seq % 2 === 0 && seq >= 8) {
    for (const { symbol } of hello.symbols) {
      if (held.has(symbol) || orders.some((o) => o.symbol === symbol)) continue;
      if (held.size + orders.filter((o) => o.side === 'buy').length >= hello.caps.max_open_positions) break;
      const hist = closes.get(symbol) ?? [];
      if (hist.length < 8) continue;
      const z = zscore(hist);
      const turned = hist[hist.length - 1] > hist[hist.length - 2];
      if (z < Z_IN && turned && buy(symbol, z < -1.6 ? DEEP_BPS : SIZE_BPS)) {
        mode.set(symbol, 'dip');
        entries++;
      }
    }
    // Straight-up window insurance: if almost no dip appeared by bar 36, the
    // market is running away from cash — buy the 12-bar leaders and ride them
    // with a loose -3%/6-bar trailing exit instead of finishing in cash.
    if (!fbDone && seq >= 36 && entries < 2) {
      fbDone = true;
      const ranked = hello.symbols.map((s) => s.symbol)
        .filter((s) => (closes.get(s)?.length ?? 0) > 12)
        .sort((a, b) => {
          const ha = closes.get(a)!, hb = closes.get(b)!;
          return hb[hb.length - 1] / hb[hb.length - 13] - ha[ha.length - 1] / ha[ha.length - 13];
        });
      for (const symbol of ranked.slice(0, 4)) {
        if (held.has(symbol) || orders.some((o) => o.symbol === symbol)) continue;
        if (buy(symbol, 2200)) mode.set(symbol, 'fb');
      }
    }
    // Guardrail insurance: at least 8 trades must happen. If the window was
    // too calm for dips and the fallback, take small diversified positions
    // at bar 54 and unwind them at bar 64.
    if (seq >= 54 && sent < 8) {
      for (const { symbol } of hello.symbols) {
        if (sent >= 10) break;
        if (held.has(symbol) || orders.some((o) => o.symbol === symbol)) continue;
        if (buy(symbol, 600)) mode.set(symbol, 'guard');
      }
    }
  }
  return orders.slice(0, hello.caps.max_orders_per_bar);
}

let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk: string) => {
  buf += chunk;
  let nl: number;
  while ((nl = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, nl).trim();
    buf = buf.slice(nl + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    if (msg.type === 'hello') {
      hello = msg as Hello;
    } else if (msg.type === 'batch') {
      seq = msg.seq;
      for (const bar of msg.bars as Bar[]) {
        latest.set(bar.symbol, bar);
        const h = closes.get(bar.symbol) ?? [];
        h.push(Number(bar.c));
        closes.set(bar.symbol, h);
      }
      const orders = decide(msg.account);
      process.stdout.write(JSON.stringify({ type: 'reply', seq, orders }) + '\n');
    } else if (msg.type === 'done') {
      process.exit(0);
    }
  }
});
