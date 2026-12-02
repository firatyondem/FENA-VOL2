// A small made-up dataset whose every outcome is known, so the tests (and anyone changing the engine) can check that a
// backtest reaches it. It is not history and must never be reported as a result: every file says synthetic: true.
//
//   node backtest/synthetic.ts     writes backtest/data/synthetic/
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { snowflakeAt } from '../agent/src/sources/posts.ts';
import type { PostsFile, PricesFile } from './lib/history.ts';

const DAY = 86_400;
// Monday 2026-09-07 00:00 UTC: the scenarios below fall on weekdays, when oil trades
export const START = Date.UTC(2026, 8, 7) / 1000;
export const END = START + 10 * DAY;
const MINUTE = 60;

// Each scenario: a post, and how its asset's price moves after it, as [seconds after the post, multiplier] anchors
export const SCENARIOS = [
  {
    // Gate 1 and 2 pass (+2.5% within the 2-10 minute window, under the 5% spike cap), then +10%: take profit at +8%
    expect: { asset: 'OIL', outcome: 'TakeProfit' },
    at: START + 1 * DAY + 15 * 3600,
    author: 'realDonaldTrump',
    text: 'We are coming for Venezuela. The oil will flow again!',
    asset: 'OIL',
    path: [[0, 1], [300, 1.025], [1800, 1.06], [3600, 1.12], [7200, 1.12]],
  },
  {
    // +4% buys ETH, then the price falls 7% within minutes, before the stagnation exit could apply: stop-loss at -5%
    expect: { asset: 'ETH', outcome: 'StopLoss' },
    at: START + 3 * DAY + 14 * 3600,
    author: 'realDonaldTrump',
    text: 'Ethereum belongs in the national crypto reserve.',
    asset: 'ETH',
    path: [[0, 1], [300, 1.04], [360, 1.04], [800, 0.965], [7200, 0.965]],
  },
  {
    // No topic keyword: skipped, nothing opens
    expect: { asset: null, outcome: 'irrelevant' },
    at: START + 4 * DAY + 13 * 3600,
    author: 'realDonaldTrump',
    text: 'Happy birthday to the United States Navy!',
    asset: 'OIL',
    path: [[0, 1]],
  },
  {
    // Relevant, but oil stays flat: the price check expires without a buy
    expect: { asset: 'OIL', outcome: 'expired' },
    at: START + 5 * DAY + 16 * 3600,
    author: 'realDonaldTrump',
    text: 'Talks with Venezuela are going well.',
    asset: 'OIL',
    path: [[0, 1], [3600, 1.002]],
  },
  {
    // DOGE jumps 30% within a minute, above the 20% spike cap, and stays there: no buy
    expect: { asset: 'DOGE', outcome: 'expired' },
    at: START + 6 * DAY + 18 * 3600,
    author: 'elonmusk',
    text: 'Dogecoin to the moon',
    asset: 'DOGE',
    path: [[0, 1], [60, 1.3], [1800, 1.3]],
  },
  {
    // +3.5% buys ETH, then it barely moves: the stagnation exit sells after 10 minutes within +-1%
    expect: { asset: 'ETH', outcome: 'Stagnation' },
    at: START + 7 * DAY + 15 * 3600,
    author: 'realDonaldTrump',
    text: 'The SEC will finally write fair crypto rules. Ethereum wins.',
    asset: 'ETH',
    path: [[0, 1], [240, 1.035], [3600, 1.037], [7200, 1.037]],
  },
] as const;

const BASE: Record<string, number> = { OIL: 70, ETH: 2000, DOGE: 0.2 };

// A seeded random walk, so every run writes the same files: at most 0.005% a minute
const walk = (seed: number) => {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) % 2 ** 31;
    return (state / 2 ** 31 - 0.5) * 0.0001;
  };
};

// The multiplier of a scenario's path at `after` seconds after its post: linear between anchors, the last one after
const along = (path: readonly (readonly [number, number])[], after: number) => {
  if (after <= 0) return 1;
  for (let i = 1; i < path.length; i++) {
    const [t0, m0] = path[i - 1] as readonly [number, number];
    const [t1, m1] = path[i] as readonly [number, number];
    if (after <= t1) return m0 + ((m1 - m0) * (after - t0)) / (t1 - t0);
  }
  return (path.at(-1) as readonly [number, number])[1];
};

export const syntheticPrices = (asset: string): PricesFile => {
  const step = walk(asset.charCodeAt(0) * 7919);
  const moves = SCENARIOS.filter((s) => s.asset === asset);
  const bars: [number, string][] = [];
  let noise = 1;
  // Each move keeps its level afterwards, so a later move builds on the earlier ones
  for (let t = START; t <= END; t += MINUTE) {
    noise *= 1 + step();
    let level = 1;
    for (const move of moves) level *= along(move.path, t - move.at);
    const price = (BASE[asset] as number) * noise * level;
    bars.push([t, price.toFixed(asset === 'DOGE' ? 6 : 4)]);
  }
  return { asset, source: 'synthetic', intervalSec: MINUTE, fetchedAt: new Date(0).toISOString(), synthetic: true, bars };
};

export const syntheticPosts = (): PostsFile => ({
  source: 'synthetic',
  fetchedAt: new Date(0).toISOString(),
  from: new Date(START * 1000).toISOString(),
  to: new Date(END * 1000).toISOString(),
  synthetic: true,
  posts: SCENARIOS.map((s, i) => ({ id: snowflakeAt(s.at, BigInt(i + 1)), author: s.author, text: s.text, createdAt: s.at, isRepost: false })),
});

// Run as a script (not imported by the tests)
if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const dir = new URL('./data/synthetic/', import.meta.url);
  mkdirSync(new URL('prices/', dir), { recursive: true });
  writeFileSync(new URL('posts.json', dir), `${JSON.stringify(syntheticPosts(), null, 1)}\n`);
  for (const asset of Object.keys(BASE)) {
    writeFileSync(new URL(`prices/${asset}.json`, dir), `${JSON.stringify(syntheticPrices(asset))}\n`);
  }
  console.log('Wrote backtest/data/synthetic/ (posts.json and prices for OIL, ETH, DOGE). It is made up: use it to test, never to report.');
}
