# Backtest: would this rule have made money?

The backtest replays saved posts and prices through **the agent's own code**: `TriggerEngine` (both gates, from
`agent/src/engine/gates.ts`), `SellKeeper` (take-profit, stop-loss and stagnation, from `keeper.ts`) and `SimVault` (the
vault's checks, limits, cooldown and daily budget). It is not a copy: a change to the agent's rules changes the backtest
too. Relevance comes from the agent's keyword filter, so a run costs nothing and gives the same answer every time.

## 1. Get the data once

```bash
cd agent && npm ci && cd ..
GETXAPI_API_KEY=... node backtest/fetch.ts --accounts realDonaldTrump,elonmusk --assets ETH,DOGE --days 90
APCA_API_KEY_ID=... APCA_API_SECRET_KEY=... node backtest/fetch.ts --assets TSLA,SPY --skip-posts
node backtest/fetch.ts --assets OIL --skip-posts --csv OIL=wti-1m.csv
```

| Data | Source | Cost |
| --- | --- | --- |
| Posts | GetXAPI user timeline, read with the agent's own post parser | $0.001 a page of ~20 posts: ~$0.15 for 3 months of a busy account |
| ETH, BTC, DOGE | Coinbase Exchange public one-minute candles | free, no key |
| TSLA, SPY | Alpaca free market data (IEX feed), one-minute bars | free, needs an Alpaca account |
| OIL (WTI) | your own CSV of `unix seconds,close` | no free one-minute source found |

Pyth's own price history now needs a paid key, so the prices are Coinbase's and Alpaca's, not Pyth's. They track the
same markets closely, but a real run would see slightly different numbers; IEX is one exchange's share of stock trading.

## 2. Run

```bash
node backtest/run.ts                                           # agent/config/rule.example.json on backtest/data
node backtest/run.ts --rule my-rule.json --title "My rule"     # your own rule, same format as the agent's set-rule
node backtest/run.ts --from 2026-09-01 --to 2026-12-01
```

Each run prints a summary and writes `backtest/results/<name>.json`, listed in `backtest/results/index.json`. The
website's **Backtest** tab shows every listed run: total return against simply holding the assets, win rate, largest
loss, the value over time and every simulated trade with entry, exit and reason.

## How it simulates

- The clock jumps to each post plus a polling delay (60 s by default, `--poll-delay`), then steps a minute at a time
  while a price check or a position is open, and jumps again when nothing is.
- A one-minute bar's close counts as published when the bar ends, so the engine never sees a price before it existed.
- P0 is the first price after the post; a post read more than 30 minutes late is refused, as the vault refuses it.
- A market without fresh prices (stocks at night, oil at the weekend) can't confirm a buy or sell, because the vault
  refuses a price older than 5 minutes. Positions wait for the open, as they would live.
- Holding is the deposit split by the rule's budget shares into the assets at the first price, valued at each point.

## Limits to keep in mind

- **Keyword relevance, not the AI.** Live, a post goes through the keyword filter and then Claude; the backtest uses the
  keywords alone, so it may count posts the AI would drop and miss ones it would keep. Cached AI verdicts could be fed in
  through the `classifier` option of `runBacktest`.
- **Fills at the bar's close.** The mock DEX fills at the vault's price, so there's no slippage live either; a real
  exchange would cost more.
- **No gas or fees.** About $0.36 a day per watched account (Person A's estimate) isn't subtracted from the result.
- **The page shows runs, it doesn't make them.** The engine is TypeScript that imports the agent; running it in the
  browser needs a build step, which the team agreed to avoid. Runs are made here and published as JSON.

## Synthetic data

`node backtest/synthetic.ts` writes `backtest/data/synthetic/`: six made-up posts whose outcomes are known (take profit,
stop-loss, stagnation exit, an expired check, a spike refusal, an irrelevant post). `backtest/test/engine.test.ts`
checks the engine reaches each one. Every synthetic file says `synthetic: true`, and the website labels such runs.
Never report a synthetic run as a result.

```bash
node --test "backtest/test/*.test.ts"
```
