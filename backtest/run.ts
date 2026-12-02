// Runs a backtest on the data in backtest/data/ (or another folder) and writes the result for the website.
//
//   node backtest/run.ts                                  the default rule (agent/config/rule.example.json)
//   node backtest/run.ts --rule my-rule.json --title "Trump and oil, 2% threshold"
//   node backtest/run.ts --data backtest/data/synthetic   the synthetic set that tests the engine
//
// Writes backtest/results/<name>.json and adds it to backtest/results/index.json, which the website's Backtest tab
// lists. Needs Node >= 22.18 and `npm ci` in agent/ (the engine is the agent's own code).
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import type { RuleConfig } from '../agent/src/chain/setup.ts';
import { loadProfiles } from '../agent/src/profiles.ts';
import type { WatchedAccount } from '../agent/src/sources/posts.ts';
import { runBacktest } from './lib/engine.ts';
import { PriceSeries, type PricesFile, type PostsFile, readJson } from './lib/history.ts';

const ROOT = new URL('../', import.meta.url);
const { values } = parseArgs({
  options: {
    rule: { type: 'string', default: 'agent/config/rule.example.json' },
    data: { type: 'string', default: 'backtest/data' },
    title: { type: 'string' },
    name: { type: 'string' },
    from: { type: 'string' },
    to: { type: 'string' },
    'poll-delay': { type: 'string', default: '60' },
  },
});

const at = (path: string) => (/^[A-Za-z]:|^\//.test(path) ? pathToFileURL(path) : new URL(path, ROOT));
const dataDir = at(`${values.data.replace(/\/$/, '')}/`);
if (!existsSync(new URL('posts.json', dataDir))) {
  console.error(`No ${values.data}/posts.json. Download the data first: node backtest/fetch.ts (see backtest/README.md)`);
  process.exit(1);
}
const postsFile = readJson<PostsFile>(new URL('posts.json', dataDir));
const series: Record<string, PriceSeries> = {};
const priceFiles: Record<string, PricesFile> = {};
const priceDir = new URL('prices/', dataDir);
for (const file of existsSync(priceDir) ? readdirSync(priceDir).filter((f) => f.endsWith('.json')) : []) {
  const prices = readJson<PricesFile>(new URL(file, priceDir));
  priceFiles[prices.asset] = prices;
  series[prices.asset] = new PriceSeries(prices);
}

const config = readJson<RuleConfig>(at(values.rule));
const watchlist = readJson<WatchedAccount[]>(new URL('agent/config/watchlist.json', ROOT));
const seconds = (date?: string) => (date ? Math.floor(Date.parse(date) / 1000) : undefined);

const started = Date.now();
const result = await runBacktest({
  profiles: loadProfiles(),
  config,
  watchlist,
  posts: postsFile.posts,
  series,
  ...(values.from ? { from: seconds(values.from) } : {}),
  ...(values.to ? { to: seconds(values.to) } : {}),
  pollDelaySec: Number(values['poll-delay']),
});

// A run is only as real as its least real input
const synthetic = Boolean(postsFile.synthetic) || result.assets.some((asset) => priceFiles[asset]?.synthetic);
const name = (values.name ?? `${values.rule.split(/[\\/]/).pop()?.replace(/\.json$/, '')}-${values.data.split(/[\\/]/).pop()}`)
  .replace(/[^a-zA-Z0-9._-]/g, '-');
const title = values.title ?? `${name} · ${result.period.from.slice(0, 10)} to ${result.period.to.slice(0, 10)}`;
const out = {
  title,
  generatedAt: new Date().toISOString(),
  data: { dir: values.data, postsSource: postsFile.source, synthetic, prices: Object.fromEntries(result.assets.map((k) => [k, priceFiles[k]?.source])) },
  ...result,
};

const results = new URL('backtest/results/', ROOT);
mkdirSync(results, { recursive: true });
writeFileSync(new URL(`${name}.json`, results), `${JSON.stringify(out, null, 1)}\n`);
const indexUrl = new URL('index.json', results);
const index = existsSync(indexUrl) ? readJson<{ runs: { file: string; title: string }[] }>(indexUrl) : { runs: [] };
index.runs = [{ file: `${name}.json`, title: synthetic ? `${title} (synthetic data)` : title }, ...index.runs.filter((r) => r.file !== `${name}.json`)];
writeFileSync(indexUrl, `${JSON.stringify(index, null, 1)}\n`);

const s = result.summary;
const pct = (x: number) => `${x >= 0 ? '+' : ''}${x.toFixed(2)}%`;
console.log(`${title}${synthetic ? ' (SYNTHETIC DATA)' : ''}
${result.posts} posts from ${result.accounts.map((a) => `@${a}`).join(', ')} · assets ${result.assets.join(', ')}
Rule:     ${pct(s.totalReturnPct)}  (${s.startUsdc} -> ${s.endUsdc} mUSDC)
Holding:  ${pct(s.holdReturnPct)}
Trades:   ${s.trades} (${s.closedTrades} closed), win rate ${s.winRatePct}%, largest loss ${s.largestLossUsdc} mUSDC
Checks:   ${s.relevantPosts} relevant posts, ${s.priceChecksOpened} price checks opened, expired without a buy: ${JSON.stringify(s.priceChecksExpired)}
Wrote backtest/results/${name}.json in ${((Date.now() - started) / 1000).toFixed(1)} s`);
