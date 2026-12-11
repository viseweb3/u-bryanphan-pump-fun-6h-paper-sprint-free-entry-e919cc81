// SPDX-License-Identifier: MIT
// Paper-trading bot for make.fun's pumpfun-replay (agent-fun/replay/v2). No real funds.
import { runBot } from './vendor/makefun-bot.ts';
import { createStrategy } from './strategy.ts';

await runBot(createStrategy());
