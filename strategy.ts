// SPDX-License-Identifier: MIT
// Selective launch sniper + guardrail probes, paper money only.
//
// Dev-window evidence (kit dataset, 24h): broad momentum / reversion / launch buying all
// bleed the ~1.25% curve fee plus tx fees. The one pocket that held up was launches where
// the creator's own opening buy was large (>= 1.5 SOL) and almost nobody else had piled in
// yet (<= 1 other buyer in the first slots): few trades, losses capped near the 1%-of-reserve
// order cap, occasional fast winners several times the typical loss. So this bot trades only
// that pocket, exits fast (take profit +10% of cost, stop -20%, five slots at most, or the
// creator selling), and otherwise stays in cash.
//
// The guardrail needs a >= 0.01 SOL round trip on at least 20 coins. Sniper trades count
// toward it; the shortfall is made up with minimum-size probe round trips (buy 0.011 SOL of
// the most liquid curve trading in the batch, sell it as soon as the buy lands), paced by
// block time so 22 coins are covered well before a 6-hour window ends.
//
// Deterministic: no clock, no randomness, no I/O; only the batch stream.

import type { Batch, Bot, BotState, OrderInput, Pubkey } from './vendor/makefun-bot.ts';

const DEV_BUY_MIN = 1_500_000_000n; // creator's opening buy window, lamports
const DEV_BUY_MAX = 2_500_000_000n;
const MAX_OTHER_BUYERS = 1;
const MAX_AGE_SLOTS = 3;
const MIN_TRADES = 2;
const AIM_BUY = 100_000_000n; // the 1%-of-real-reserve cap binds well below this
const MIN_BUY = 11_000_000n; // above the 0.01 SOL round-trip guardrail floor
const BUY_SLIP_BPS = 500;
const TAKE_PROFIT = 0.1;
const STOP_LOSS = 0.2;
const MAX_HOLD_SLOTS = 5;
const PROBE_BUY = 11_000_000n;
const PROBE_MIN_REAL = 1_500_000_000n;
const TARGET_COINS = 22;
const PACE_SECONDS = 19_800; // cover the guardrail by 5.5h of a 6h window
const CURVE_FEE = 0.0125;

interface Launch {
  createdSlot: number;
  creator: Pubkey;
  devBuy: bigint;
  buyers: Set<Pubkey>;
  trades: number;
  devSold: boolean;
  decided: boolean;
}

interface Held {
  openedSlot: number;
  kind: 'snipe' | 'probe';
  exiting: boolean;
}

export function createStrategy(): Bot {
  const launches = new Map<Pubkey, Launch>();
  const held = new Map<Pubkey, Held>();
  const boughtQualifying = new Set<Pubkey>();
  const roundTrips = new Set<Pubkey>();
  let firstTime: number | null = null;
  let lastTime: number | null = null;

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      const now = batch.slot;
      const touched = new Set<Pubkey>();
      const buyTouched = new Set<Pubkey>();

      for (const f of batch.fills) {
        if (f.status !== 'filled' || f.client_id.startsWith('_')) continue;
        if (f.side === 'buy') {
          const h = held.get(f.mint);
          if (h !== undefined) h.openedSlot = f.slot; // hold limit runs from the fill
          if (BigInt(f.quote_lamports) >= 10_000_000n) boughtQualifying.add(f.mint);
        }
        if (f.side === 'sell' && boughtQualifying.has(f.mint)) roundTrips.add(f.mint);
      }

      for (const e of batch.events) {
        if (e.block_time !== null) {
          if (firstTime === null) firstTime = e.block_time;
          if (lastTime === null || e.block_time > lastTime) lastTime = e.block_time;
        }
        if (e.event === 'CreateEvent') {
          launches.set(e.mint, {
            createdSlot: e.slot, creator: e.creator, devBuy: 0n,
            buyers: new Set(), trades: 0, devSold: false, decided: false,
          });
        } else if (e.event === 'TradeEvent') {
          touched.add(e.mint);
          if (e.is_buy) buyTouched.add(e.mint);
          const l = launches.get(e.mint);
          if (l !== undefined && now - l.createdSlot <= MAX_AGE_SLOTS + 7) {
            l.trades++;
            if (e.user === l.creator) {
              if (e.is_buy && e.slot === l.createdSlot) l.devBuy += BigInt(e.sol_amount);
              if (!e.is_buy) l.devSold = true;
            } else if (e.is_buy) {
              l.buyers.add(e.user);
            }
          }
        }
      }
      if (launches.size > 6000) {
        for (const [mint, l] of launches) if (now - l.createdSlot > 50) launches.delete(mint);
      }

      const marks = new Map(batch.marks.map((m) => [m.mint, m] as const));
      const pendingMints = new Set<Pubkey>();
      const pendingSells = new Set<Pubkey>();
      for (const po of state.pending.values()) {
        pendingMints.add(po.order.mint);
        if (po.order.side === 'sell') pendingSells.add(po.order.mint);
      }
      const orders: OrderInput[] = [];
      const cap = state.hello.caps.max_orders_per_batch;
      const tx = Number(state.txFeeLamports()) / 1e9;

      // Exits first: probes sell at once; snipes on TP / SL / time / creator sell.
      for (const [mint, h] of held) {
        const pos = state.positions.get(mint);
        if (pos === undefined) {
          if (!pendingMints.has(mint)) held.delete(mint);
          continue;
        }
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete || pendingSells.has(mint)) continue;
        let exit = h.exiting || h.kind === 'probe';
        if (!exit) {
          const mk = marks.get(mint);
          const vq = mk ? Number(mk.virtual_quote_reserves) : Number(curve.virtual_quote_reserves);
          const vt = mk ? Number(mk.virtual_token_reserves) : Number(curve.virtual_token_reserves);
          const tokens = Number(pos.token_amount);
          const value = ((tokens * vq) / (vt + tokens) / 1e9) * (1 - CURVE_FEE) - tx;
          const cost = Number(pos.cost_lamports) / 1e9 + tx; // cost basis incl. buy tx fee
          const l = launches.get(mint);
          if (value >= cost * (1 + TAKE_PROFIT)) exit = true;
          else if (value <= cost * (1 - STOP_LOSS)) exit = true;
          else if (now - h.openedSlot >= MAX_HOLD_SLOTS) exit = true;
          else if (l !== undefined && l.devSold) exit = true;
        }
        if (!exit || orders.length >= cap) continue;
        h.exiting = true;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
      }

      let slotsLeft = state.hello.caps.max_open_positions - state.committedPositionCount();
      let free = state.freeCashLamports();

      // Sniper entries on this batch's young launches.
      for (const mint of launches.keys()) {
        if (orders.length >= cap || slotsLeft <= 0) break;
        const l = launches.get(mint);
        if (l === undefined || l.decided) continue;
        if (now - l.createdSlot > MAX_AGE_SLOTS) continue;
        if (l.devBuy < DEV_BUY_MIN || l.devBuy > DEV_BUY_MAX || l.buyers.size > MAX_OTHER_BUYERS) continue;
        if (l.trades < MIN_TRADES || l.devSold) continue;
        if (held.has(mint) || pendingMints.has(mint) || state.positions.has(mint)) continue;
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) continue;
        let amount = (state.maxBuyLamports(mint) * 97n) / 100n;
        if (amount > AIM_BUY) amount = AIM_BUY;
        if (amount < MIN_BUY || amount + state.txFeeLamports() > free) continue;
        l.decided = true;
        held.set(mint, { openedSlot: now, kind: 'snipe', exiting: false });
        orders.push({ side: 'buy', mint, quote_lamports: amount, max_slippage_bps: BUY_SLIP_BPS });
        free -= amount + state.txFeeLamports();
        slotsLeft--;
      }

      // Guardrail probe, paced by block time, one in flight at a time.
      const probeInFlight = [...held.values()].some((h) => h.kind === 'probe');
      if (!probeInFlight && slotsLeft > 0 && orders.length < cap && firstTime !== null && lastTime !== null) {
        const elapsed = lastTime - firstTime;
        const desired = Math.ceil(TARGET_COINS * Math.min(1, elapsed / PACE_SECONDS));
        const covered = roundTrips.size + held.size;
        if (covered < desired && PROBE_BUY + state.txFeeLamports() <= free) {
          let best: Pubkey | null = null;
          let bestReal = PROBE_MIN_REAL;
          for (const mint of buyTouched) {
            if (held.has(mint) || pendingMints.has(mint) || state.positions.has(mint)) continue;
            if (roundTrips.has(mint) || boughtQualifying.has(mint)) continue;
            const curve = state.curves.get(mint);
            if (curve === undefined || curve.complete) continue;
            if (curve.real_quote_reserves > bestReal) {
              bestReal = curve.real_quote_reserves;
              best = mint;
            }
          }
          if (best !== null && (state.maxBuyLamports(best) * 97n) / 100n >= PROBE_BUY) {
            held.set(best, { openedSlot: now, kind: 'probe', exiting: false });
            orders.push({ side: 'buy', mint: best, quote_lamports: PROBE_BUY, max_slippage_bps: BUY_SLIP_BPS });
          }
        }
      }
      return orders;
    },
  };
}
