// Saved history for the backtest: posts and price bars as backtest/fetch.ts writes them to backtest/data/, and a Pyth
// price source that serves them to the agent's own engine as if they were live.
import { readFileSync } from 'node:fs';
import type { Hex } from 'viem';
import { getAsset, type Profiles } from '../../agent/src/profiles.ts';
import { encodeLocalUpdate, readUpdate } from '../../agent/src/pyth/accumulator.ts';
import type { PriceUpdate } from '../../agent/src/pyth/hermes.ts';
import type { PriceSource } from '../../agent/src/pyth/price-source.ts';
import type { Post } from '../../agent/src/sources/posts.ts';

// backtest/data/posts.json
export interface PostsFile {
  source: string;
  fetchedAt: string;
  from: string;
  to: string;
  synthetic?: boolean;
  posts: Post[];
}

// backtest/data/prices/<ASSET>.json: bars as [open time in seconds, close price in USD as a decimal string]. A bar's
// close is known only when the bar ends, so the backtest publishes it at `time + intervalSec`: no peeking ahead.
export interface PricesFile {
  asset: string;
  source: string;
  intervalSec: number;
  fetchedAt: string;
  synthetic?: boolean;
  bars: [time: number, close: string][];
}

export const readJson = <T>(path: URL): T => JSON.parse(readFileSync(path, 'utf8')) as T;

// A decimal string as Pyth's integer with expo -8 (most Pyth feeds): '2070.5' -> 207050000000n
export const toPyth8 = (text: string): bigint => {
  if (!/^\d+(\.\d+)?$/.test(text)) throw new Error(`"${text}" is not a price`);
  const [whole = '0', fraction = ''] = text.split('.');
  return BigInt(whole) * 10n ** 8n + BigInt((fraction + '00000000').slice(0, 8));
};

// One asset's published prices, oldest first: [publish time, price with 8 decimals]
export class PriceSeries {
  readonly times: number[];
  readonly prices: bigint[];

  constructor(file: PricesFile) {
    const sorted = [...file.bars].sort((a, b) => a[0] - b[0]);
    this.times = sorted.map(([time]) => time + file.intervalSec);
    this.prices = sorted.map(([, close]) => toPyth8(close));
    for (let i = 1; i < this.times.length; i++) {
      if (this.times[i] === this.times[i - 1]) throw new Error(`${file.asset}: two bars at ${this.times[i]}`);
    }
  }

  get first() {
    return this.times[0];
  }

  get last() {
    return this.times.at(-1);
  }

  // Index of the last price published at or before `time`, or -1
  atOrBefore(time: number): number {
    let lo = 0;
    let hi = this.times.length - 1;
    let found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if ((this.times[mid] as number) <= time) {
        found = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    return found;
  }

  // Index of the first price published at or after `time`, or -1
  atOrAfter(time: number): number {
    const before = this.atOrBefore(time);
    if (before >= 0 && this.times[before] === time) return before;
    return before + 1 < this.times.length ? before + 1 : -1;
  }
}

// The saved prices as LocalPyth updates, the format SimVault reads (the deployed vault checks Pyth's signatures; a
// backtest has none to check). latest() is the newest price published by now, so a closed market's price goes stale
// and the vault refuses it as PriceTooOld, as it would live.
export class HistoryPriceSource implements PriceSource {
  private readonly profiles: Profiles;
  private readonly series: Record<string, PriceSeries>;
  private readonly now: () => number;
  private readonly confBps: bigint;

  constructor(profiles: Profiles, series: Record<string, PriceSeries>, now: () => number, confBps = 5n) {
    this.profiles = profiles;
    this.series = series;
    this.now = now;
    this.confBps = confBps;
  }

  private update(asset: string, index: number): PriceUpdate {
    const series = this.series[asset];
    if (!series || index < 0) throw new Error(`No ${asset} price at ${this.now()}`);
    const price = series.prices[index] as bigint;
    const update: Hex = encodeLocalUpdate({
      id: getAsset(this.profiles, asset).pyth.priceId,
      price,
      conf: (price * this.confBps) / 10_000n,
      expo: -8,
      publishTime: series.times[index] as number,
      prevPublishTime: index > 0 ? (series.times[index - 1] as number) : (series.times[index] as number) - 1,
    });
    return { updates: [update], prices: readUpdate(update) };
  }

  async latest(asset: string): Promise<PriceUpdate> {
    return this.update(asset, this.series[asset]?.atOrBefore(this.now()) ?? -1);
  }

  // The first price at or after `time`, but never one that isn't published yet
  async firstAt(asset: string, time: number): Promise<PriceUpdate> {
    const series = this.series[asset];
    const index = series?.atOrAfter(time) ?? -1;
    if (index < 0 || (series?.times[index] as number) > this.now()) throw new Error(`No ${asset} price after ${time} yet`);
    return this.update(asset, index);
  }

  // The plain price at `time` (8 decimals), for valuing open positions; undefined before the first bar
  priceAt(asset: string, time: number): bigint | undefined {
    const series = this.series[asset];
    const index = series?.atOrBefore(time) ?? -1;
    return index >= 0 ? series?.prices[index] : undefined;
  }
}
