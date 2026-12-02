// The backtest engine: replays saved posts and prices through the agent's own code (TriggerEngine for both gates,
// SellKeeper for take-profit, stop-loss and stagnation, SimVault for the vault's checks and limits, the keyword filter
// for relevance) on a clock that jumps from event to event. Nothing here re-implements a rule: a change to the agent's
// gates or keeper changes the backtest too.
import type { Address } from 'viem';
import type { RuleConfig } from '../../agent/src/chain/setup.ts';
import { SimVault } from '../../agent/src/chain/sim-vault.ts';
import type { Rule } from '../../agent/src/chain/vault.ts';
import { KeywordClassifier } from '../../agent/src/classifier/keyword.ts';
import type { Classifier } from '../../agent/src/classifier/types.ts';
import { SellKeeper } from '../../agent/src/engine/keeper.ts';
import { TriggerEngine } from '../../agent/src/engine/trigger-engine.ts';
import { EventLog } from '../../agent/src/log.ts';
import { getAsset, type Profiles } from '../../agent/src/profiles.ts';
import { ScriptedPostSource } from '../../agent/src/replay.ts';
import type { Post, WatchedAccount } from '../../agent/src/sources/posts.ts';
import { HistoryPriceSource, type PriceSeries } from './history.ts';

const AGENT: Address = '0x00000000000000000000000000000000000bac7e';
const RULE_ID = 'backtest';
const USDC = 10n ** 6n;

export interface BacktestOptions {
  profiles: Profiles;
  config: RuleConfig;
  watchlist: WatchedAccount[];
  posts: Post[];
  series: Record<string, PriceSeries>;
  // Seconds; defaults to the span of the posts
  from?: number;
  to?: number;
  // How long after a post the agent reads it (its polling delay)
  pollDelaySec?: number;
  // How often the agent looks for P1 and the keeper for a sale while something is open
  stepSec?: number;
  classifier?: Classifier;
}

export interface Trade {
  positionId: string;
  asset: string;
  account: string;
  postId: string;
  postAt: number;
  entryAt: number;
  entryPrice: number;
  costUsdc: number;
  exitAt?: number;
  exitPrice?: number;
  exitReason?: string;
  proceedsUsdc?: number;
  // Open at the end: valued at the last price
  valueUsdc: number;
  pnlUsdc: number;
}

export interface BacktestResult {
  period: { from: string; to: string };
  posts: number;
  accounts: string[];
  assets: string[];
  rule: RuleConfig;
  summary: {
    startUsdc: number;
    endUsdc: number;
    totalReturnPct: number;
    // Holding: the deposit split by budget share into the assets at the first price, valued at the last
    holdReturnPct: number;
    trades: number;
    closedTrades: number;
    winRatePct: number;
    largestLossUsdc: number;
    priceChecksOpened: number;
    // Why each price check that never bought expired: the last reason its P1 failed
    priceChecksExpired: Record<string, number>;
    relevantPosts: number;
  };
  trades: Trade[];
  // [time, value in mUSDC], at most one point an hour
  equity: [number, number][];
  holdEquity: [number, number][];
}

const toNumber = (units: bigint, decimals: number) => Number(units) / 10 ** decimals;
const iso = (seconds: number) => new Date(seconds * 1000).toISOString();

// The agent's rule shape (agent/src/chain/vault.ts) for a rule config: each watched account may move the assets the
// watchlist links it to, as far as the rule allows them
export const ruleFromConfig = (config: RuleConfig, watchlist: WatchedAccount[]): Rule => {
  const assets = config.assets.map((a) => a.asset);
  const accounts: Record<string, string[]> = {};
  for (const handle of config.accounts) {
    const watched = watchlist.find((account) => account.handle === handle);
    if (!watched) throw new Error(`@${handle} is not in the watchlist`);
    accounts[handle] = watched.assets.filter((asset) => assets.includes(asset));
  }
  return {
    id: RULE_ID,
    owner: AGENT,
    agent: AGENT,
    paused: false,
    buyAmount: BigInt(Math.round(config.buyAmountUsdc * 1e6)),
    maxPerTrade: BigInt(Math.round(config.maxPerTradeUsdc * 1e6)),
    dailyLimit: BigInt(Math.round(config.dailyLimitUsdc * 1e6)),
    accounts,
    assets: config.assets.map((a) => ({
      asset: a.asset,
      budgetShareBps: a.budgetShareBps,
      trendThresholdBps: a.trendThresholdBps,
      spikeCapBps: a.spikeCapBps,
      minWaitSec: a.minWaitSec,
      maxWindowSec: a.maxWindowSec,
      cooldownSec: a.cooldownSec,
      takeProfitBps: a.takeProfitBps,
      stagnationBandBps: a.stagnationBandBps,
      stagnationAfterSec: a.stagnationAfterSec,
      stopLossBps: a.stopLossBps ?? 0,
    })),
    topics: Object.fromEntries(config.assets.map((a) => [a.asset, a.topics])),
  };
};

export const runBacktest = async (options: BacktestOptions): Promise<BacktestResult> => {
  const { profiles, config, watchlist, series } = options;
  const rule = ruleFromConfig(config, watchlist);
  for (const asset of rule.assets) {
    if (!series[asset.asset]) throw new Error(`No saved prices for ${asset.asset}; run backtest/fetch.ts for it`);
  }
  const posts = [...options.posts].sort((a, b) => a.createdAt - b.createdAt);
  // By default from the first post to the end of the saved prices, so the last post's trade can play out
  const from = options.from ?? posts[0]?.createdAt ?? 0;
  const pricesEnd = Math.min(...rule.assets.map((a) => (series[a.asset] as PriceSeries).last ?? 0));
  const to = options.to ?? Math.max(posts.at(-1)?.createdAt ?? from, pricesEnd);
  const inPeriod = posts.filter((post) => post.createdAt >= from && post.createdAt <= to && rule.accounts[post.author]);
  // The agent can't read a post before the bar after it closed, and polls at most this often
  const interval = Math.max(...rule.assets.map((a) => (series[a.asset] as PriceSeries).times[1]! - (series[a.asset] as PriceSeries).times[0]!));
  const pollDelaySec = Math.max(options.pollDelaySec ?? 60, Number.isFinite(interval) ? interval : 60);
  const stepSec = options.stepSec ?? 60;

  const clock = { now: from };
  const now = () => clock.now;
  const deposit = BigInt(Math.round(config.depositUsdc * 1e6));
  const vault = new SimVault({ profiles, rules: [rule], deposits: { [RULE_ID]: deposit }, caller: AGENT, now });
  const prices = new HistoryPriceSource(profiles, series, now);
  const log = new EventLog({ capacity: 1000, now: () => clock.now * 1000 });
  const engine = new TriggerEngine({
    profiles,
    vault,
    classifier: options.classifier ?? new KeywordClassifier(),
    posts: new ScriptedPostSource(inPeriod, now),
    prices,
    log,
    now,
    p1IntervalSec: stepSec,
  });
  const keeper = new SellKeeper({ profiles, vault, log, now, prices });
  const accounts = watchlist.filter((account) => rule.accounts[account.handle]);

  // What happened, from the agent's own event log
  const opened = new Map<string, { account: string; postId: string }>();
  const bought = new Map<string, { at: number; triggerId: string }>();
  const sold = new Map<string, { at: number; kind: string; usdcOut: string }>();
  const lastMiss = new Map<string, string>();
  const expiredBy: Record<string, number> = {};
  let relevantPosts = 0;
  log.subscribe((event) => {
    if (event.kind === 'trigger.opened') opened.set(event.triggerId, { account: event.account, postId: event.postId });
    else if (event.kind === 'trigger.bought') bought.set(event.positionId, { at: clock.now, triggerId: event.triggerId });
    else if (event.kind === 'position.sold') sold.set(event.positionId, { at: clock.now, kind: event.sellKind, usdcOut: event.usdcOut });
    else if (event.kind === 'trigger.checked' && event.verdict !== 'submitting') lastMiss.set(event.triggerId, event.verdict);
    else if (event.kind === 'trigger.expired') {
      const why = lastMiss.get(event.triggerId) ?? 'no fresh price inside the window';
      expiredBy[why] = (expiredBy[why] ?? 0) + 1;
    }
    else if (event.kind === 'post.classified' && event.results.some((r) => r.relevant)) relevantPosts++;
  });

  const decimalsOf = (asset: string) => getAsset(profiles, asset).token.decimals;
  const value = async () => {
    let total = vault.balanceOf(RULE_ID);
    for (const position of await vault.listPositions()) {
      if (!position.open) continue;
      const price = prices.priceAt(position.asset, clock.now) ?? 0n;
      // amount * price(8 decimals) in mUSDC (6 decimals)
      total += (position.amount * price * USDC) / (10n ** BigInt(decimalsOf(position.asset)) * 10n ** 8n);
    }
    return toNumber(total, 6);
  };
  const equity: [number, number][] = [];
  const record = async (force = false) => {
    const last = equity.at(-1);
    if (force || !last || clock.now - last[0] >= 3600) equity.push([clock.now, await value()]);
  };

  // The clock: to each post (plus the polling delay), then in steps while a price check or a position is open
  const pollTimes = [...new Set(inPeriod.map((post) => post.createdAt + pollDelaySec))].sort((a, b) => a - b);
  let nextPoll = 0;
  await record(true);
  while (clock.now <= to + 1) {
    let polled = false;
    while (nextPoll < pollTimes.length && (pollTimes[nextPoll] as number) <= clock.now) {
      nextPoll++;
      polled = true;
    }
    if (polled) for (const account of accounts) await engine.pollAccount(account);
    await engine.checkPending();
    await keeper.tick();
    await record();
    const busy = engine.pendingTriggers().length > 0 || (await vault.listPositions()).some((p) => p.open);
    const upcoming = pollTimes[nextPoll] ?? Number.POSITIVE_INFINITY;
    const next = busy ? Math.min(clock.now + stepSec, upcoming) : upcoming;
    if (!Number.isFinite(next)) {
      if (busy) clock.now += stepSec;
      else break;
    } else clock.now = Math.max(next, clock.now + 1);
    if (clock.now > to + 1 && busy) {
      // Past the end with something still open: stop here and value it at the last price
      clock.now = to;
      break;
    }
  }
  clock.now = Math.min(Math.max(clock.now, from), to);
  await record(true);

  // Holding instead: the deposit split by budget share at the first price of the period, valued at each equity point
  const holdAt = (time: number) => {
    let total = 0;
    let shares = 0;
    for (const a of rule.assets) {
      const start = prices.priceAt(a.asset, from) ?? (series[a.asset] as PriceSeries).prices[0];
      const end = prices.priceAt(a.asset, time) ?? start;
      if (!start || !end) continue;
      total += config.depositUsdc * (a.budgetShareBps / 10_000) * (Number(end) / Number(start));
      shares += a.budgetShareBps;
    }
    return total + config.depositUsdc * (1 - shares / 10_000);
  };
  // The clock skips quiet stretches, when nothing is open and the value can't move, so fill an hourly grid with the last
  // recorded value: the chart then shows the whole period, and holding (which does move) is sampled at every hour
  const grid: [number, number][] = [];
  let k = 0;
  for (let time = from; time <= to; time += 3600) {
    while (k + 1 < equity.length && (equity[k + 1] as [number, number])[0] <= time) k++;
    grid.push([time, (equity[k] as [number, number])[1]]);
  }
  const last = equity.at(-1);
  if (last && grid.at(-1)?.[0] !== last[0]) grid.push(last);
  equity.splice(0, equity.length, ...grid);
  const holdEquity = equity.map(([time]) => [time, holdAt(time)] as [number, number]);

  const trades: Trade[] = [];
  for (const position of await vault.listPositions()) {
    const buy = bought.get(position.id);
    const trigger = buy ? opened.get(buy.triggerId) : undefined;
    const triggerRecord = buy ? vault.listTriggers().find((t) => t.id === buy.triggerId) : undefined;
    const decimals = decimalsOf(position.asset);
    const entryPrice = toNumber(position.entryPrice, 18);
    const amount = toNumber(position.amount, decimals);
    const cost = amount * entryPrice;
    const sale = sold.get(position.id);
    const lastPrice = toNumber(prices.priceAt(position.asset, clock.now) ?? 0n, 8);
    const valueUsdc = sale ? Number(sale.usdcOut) : amount * lastPrice;
    trades.push({
      positionId: position.id,
      asset: position.asset,
      account: trigger?.account ?? '?',
      postId: trigger?.postId ?? '',
      postAt: triggerRecord ? Number((BigInt(triggerRecord.postId) >> 22n) + 1288834974657n) / 1000 : position.entryTime,
      entryAt: position.entryTime,
      entryPrice,
      costUsdc: Math.round(cost * 1e6) / 1e6,
      ...(sale ? { exitAt: sale.at, exitPrice: Number(sale.usdcOut) / amount, exitReason: kindToReason(sale.kind), proceedsUsdc: Number(sale.usdcOut) } : {}),
      valueUsdc: Math.round(valueUsdc * 1e6) / 1e6,
      pnlUsdc: Math.round((valueUsdc - cost) * 1e6) / 1e6,
    });
  }

  const startUsdc = config.depositUsdc;
  const endUsdc = equity.at(-1)?.[1] ?? startUsdc;
  const closed = trades.filter((t) => t.exitAt !== undefined);
  const losses = trades.map((t) => t.pnlUsdc).filter((pnl) => pnl < 0);
  const holdEnd = holdEquity.at(-1)?.[1] ?? startUsdc;
  return {
    period: { from: iso(from), to: iso(to) },
    posts: inPeriod.length,
    accounts: accounts.map((account) => account.handle),
    assets: rule.assets.map((a) => a.asset),
    rule: config,
    summary: {
      startUsdc,
      endUsdc: Math.round(endUsdc * 100) / 100,
      totalReturnPct: Math.round(((endUsdc - startUsdc) / startUsdc) * 1e4) / 100,
      holdReturnPct: Math.round(((holdEnd - startUsdc) / startUsdc) * 1e4) / 100,
      trades: trades.length,
      closedTrades: closed.length,
      winRatePct: trades.length ? Math.round((trades.filter((t) => t.pnlUsdc > 0).length / trades.length) * 1e4) / 100 : 0,
      largestLossUsdc: losses.length ? Math.round(-Math.min(...losses) * 100) / 100 : 0,
      priceChecksOpened: opened.size,
      priceChecksExpired: expiredBy,
      relevantPosts,
    },
    trades,
    equity,
    holdEquity,
  };
};

// The keeper's sell kinds as the vault's SellReason names, which the website labels
const kindToReason = (kind: string) =>
  ({ 'take-profit': 'TakeProfit', 'stop-loss': 'StopLoss', stagnation: 'Stagnation', manual: 'Manual' })[kind] ?? kind;
