// Run from the repo root: node --test "backtest/test/*.test.ts" (Node >= 22.18, after `npm ci` in agent/)
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { RuleConfig } from '../../agent/src/chain/setup.ts';
import { loadProfiles } from '../../agent/src/profiles.ts';
import type { WatchedAccount } from '../../agent/src/sources/posts.ts';
import { ruleFromConfig, runBacktest } from '../lib/engine.ts';
import { PriceSeries, toPyth8 } from '../lib/history.ts';
import { END, SCENARIOS, START, syntheticPosts, syntheticPrices } from '../synthetic.ts';

const json = <T>(path: string): T => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8')) as T;
const config = json<RuleConfig>('../../agent/config/rule.example.json');
const watchlist = json<WatchedAccount[]>('../../agent/config/watchlist.json');
const series = () => Object.fromEntries(['OIL', 'ETH', 'DOGE'].map((asset) => [asset, new PriceSeries(syntheticPrices(asset))]));

test('prices read as Pyth integers with 8 decimals, and a bar is published when it closes', () => {
  assert.equal(toPyth8('2070.5'), 207_050_000_000n);
  assert.equal(toPyth8('0.21'), 21_000_000n);
  assert.throws(() => toPyth8('-1'), /not a price/);
  const s = new PriceSeries({ asset: 'ETH', source: 't', intervalSec: 60, fetchedAt: '', bars: [[120, '2'], [0, '1'], [60, '1.5']] });
  assert.deepEqual(s.times, [60, 120, 180], 'sorted, at the bar close');
  assert.equal(s.atOrBefore(59), -1);
  assert.equal(s.atOrBefore(60), 0);
  assert.equal(s.atOrBefore(179), 1);
  assert.equal(s.atOrAfter(61), 1);
  assert.equal(s.atOrAfter(181), -1);
});

test('the rule config becomes the agent rule the live agent would use', () => {
  const rule = ruleFromConfig(config, watchlist);
  assert.deepEqual(rule.accounts, { realDonaldTrump: ['OIL', 'ETH'], elonmusk: ['DOGE'] });
  assert.equal(rule.buyAmount, 500_000_000n);
  assert.equal(rule.assets.find((a) => a.asset === 'ETH')?.stopLossBps, 500);
  assert.throws(() => ruleFromConfig({ ...config, accounts: ['nobody'] }, watchlist), /not in the watchlist/);
});

test('the synthetic scenarios end as designed, through the agent\'s own gates and keeper', async () => {
  const result = await runBacktest({ profiles: loadProfiles(), config, watchlist, posts: syntheticPosts().posts, series: series(), from: START, to: END });
  const bought = SCENARIOS.filter((s) => ['TakeProfit', 'StopLoss', 'Stagnation'].includes(s.expect.outcome));
  assert.equal(result.posts, SCENARIOS.length);
  assert.deepEqual(
    result.trades.map((t) => [t.asset, t.exitReason]),
    bought.map((s) => [s.expect.asset, s.expect.outcome]),
    JSON.stringify(result.trades, null, 1)
  );
  const [oil, ethStop, ethFlat] = result.trades;
  assert.ok(oil && oil.pnlUsdc > 0.07 * oil.costUsdc, 'take profit at +8% or more');
  assert.ok(ethStop && ethStop.pnlUsdc <= -0.05 * ethStop.costUsdc, 'stop-loss at -5% or worse');
  assert.ok(ethFlat && Math.abs(ethFlat.pnlUsdc) <= 0.011 * ethFlat.costUsdc, 'stagnation within +-1%');
  assert.ok(result.trades.every((t) => t.entryAt - t.postAt >= 120 && t.entryAt - t.postAt <= 600), 'bought inside the 2-10 minute window');
  // Five relevant posts opened five price checks (the Navy post opened none); two expired without a buy
  assert.equal(result.summary.relevantPosts, 5);
  assert.equal(result.summary.priceChecksOpened, 5);
  assert.equal(result.summary.trades, 3);
  assert.equal(result.summary.closedTrades, 3);
  // The vault's balance moved by exactly the trades' results
  const pnl = result.trades.reduce((t, x) => t + x.pnlUsdc, 0);
  assert.ok(Math.abs(result.summary.endUsdc - (config.depositUsdc + pnl)) < 0.05, `${result.summary.endUsdc} vs ${config.depositUsdc + pnl}`);
  assert.ok(result.equity.length > 10 && result.holdEquity.length === result.equity.length);
});

test('without a period it runs to the end of the prices, so the last post still trades, and says why checks expired', async () => {
  const result = await runBacktest({ profiles: loadProfiles(), config, watchlist, posts: syntheticPosts().posts, series: series() });
  assert.equal(result.trades.length, 3, 'the last post (ETH, stagnation) is read and plays out');
  assert.deepEqual(result.summary.priceChecksExpired, {
    'the price did not rise enough': 1,
    'the rise is above the spike cap, a possible trap or bad data': 1,
  });
});

test('a post the agent reads more than 30 minutes late is too old for the vault, so nothing opens', async () => {
  const result = await runBacktest({
    profiles: loadProfiles(), config, watchlist, posts: syntheticPosts().posts, series: series(), from: START, to: END, pollDelaySec: 1900,
  });
  assert.equal(result.summary.priceChecksOpened, 0);
  assert.equal(result.trades.length, 0);
  assert.equal(result.summary.totalReturnPct, 0);
});

test('missing prices for an asset of the rule stop the run with a clear message', async () => {
  const { DOGE: _, ...withoutDoge } = series();
  await assert.rejects(
    runBacktest({ profiles: loadProfiles(), config, watchlist, posts: syntheticPosts().posts, series: withoutDoge, from: START, to: END }),
    /No saved prices for DOGE/
  );
});
