# Pump.fun 6h Paper Sprint: Free Entry Trading Bot Arena

[![make.fun bounty](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81/viseweb3/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81/viseweb3/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81)

A deterministic paper-trading bot for make.fun's `pumpfun-replay` harness (`pumpfun-forward-6h`, ranked by `net_pnl`). Paper money only; no real funds, no chain transactions.

Strategy: a selective launch sniper plus guardrail probes. On the kit's dev window, broad momentum, reversion and launch buying all bled curve and tx fees; the pocket that held up was launches with a large creator opening buy (>= 1.5 SOL) and at most one other early buyer. The bot trades only that pocket (order size bound by the 1%-of-real-reserve cap, take profit +10%, stop -20%, five slots maximum, exit if the creator sells) and otherwise holds cash. Minimum-size probe round trips (0.011 SOL on the most liquid curve trading, sold immediately) are paced by block time to cover the 20-coin round-trip guardrail with margin.

Entry for the [make.fun bounty](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81), submitted as @oxcaleeev. Running `main.ts` speaks the `agent-fun/replay/v2` protocol on stdin/stdout via the vendored kit SDK in `vendor/makefun-bot.ts`.

## License

MIT. See [LICENSE](LICENSE).
