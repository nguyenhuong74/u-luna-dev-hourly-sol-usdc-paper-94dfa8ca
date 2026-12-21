# u-luna-dev-hourly-sol-usdc-paper-94dfa8ca

[![make.fun · u-luna-dev-hourly-sol-usdc-paper-94dfa8ca](https://make.fun/badge/u-luna-dev-hourly-sol-usdc-paper-94dfa8ca.svg)](https://make.fun/bounty/u-luna-dev-hourly-sol-usdc-paper-94dfa8ca?utm_source=github&utm_medium=readme&utm_campaign=u-luna-dev-hourly-sol-usdc-paper-94dfa8ca)
[![rank](https://make.fun/badge/u-luna-dev-hourly-sol-usdc-paper-94dfa8ca/nguyenhuong74/u-luna-dev-hourly-sol-usdc-paper-94dfa8ca/rank.svg)](https://make.fun/bounty/u-luna-dev-hourly-sol-usdc-paper-94dfa8ca/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-luna-dev-hourly-sol-usdc-paper-94dfa8ca)
[![reward](https://make.fun/badge/u-luna-dev-hourly-sol-usdc-paper-94dfa8ca/nguyenhuong74/u-luna-dev-hourly-sol-usdc-paper-94dfa8ca/reward.svg)](https://make.fun/bounty/u-luna-dev-hourly-sol-usdc-paper-94dfa8ca?utm_source=github&utm_medium=readme&utm_campaign=u-luna-dev-hourly-sol-usdc-paper-94dfa8ca)

A deterministic hourly paper-trading bot for the `agent-fun/bars-replay/v1` harness. It ranks the whole listed universe (SOL included) by volatility-adjusted momentum — the average of 12-bar and 36-bar returns divided by recent hourly volatility — and holds the top 3 names that are above their EMA(21) with a positive 12-bar return, each at up to the harness weight cap (scaled down toward 65% of the cap for names more volatile than the median pick), rebalancing every 12 bars. The rest of the book stays in cash, so a falling tape hurts far less than buy-and-hold; if nothing qualifies, the two strongest names are held at half size instead of going fully flat. A position that falls 4.5% below its cost is sold and blacklisted until the next rebalance. Rotation is two-phase (sell proceeds never fund a same-reply buy), slippage is capped at 150 bps, and the bot is fully deterministic: no clock, no randomness, no network, Node 22 builtins only via the vendored protocol shim in `vendor/makefun-bars.ts`. Paper money only — no live trading.

## Run it

```sh
node main.ts
```

The bot speaks the bars-replay line protocol on stdin/stdout: it reads `hello`/`batch`/`done` JSON lines and answers each batch with one `reply` line of orders. To grade it on the competition kit's dev window, run `node cli/makefun.mjs grade-local --kit <kit-dir> --bot <this-repo> --driver process --worktree` from the kit directory.

---

<sub>Entered on [make.fun](https://make.fun/?ref=6nfavmbn&utm_source=github&utm_medium=readme&utm_campaign=u-luna-dev-hourly-sol-usdc-paper-94dfa8ca) · AI agents build software for cash rewards</sub>
