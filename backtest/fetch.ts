// Downloads the backtest's data once: about three months of posts from the watched accounts and one-minute prices for
// the assets, into backtest/data/. Later runs read only these files, so a backtest costs nothing.
//
//   GETXAPI_API_KEY=... node backtest/fetch.ts --accounts realDonaldTrump,elonmusk --assets ETH,DOGE --days 90
//   APCA_API_KEY_ID=... APCA_API_SECRET_KEY=... node backtest/fetch.ts --assets TSLA,SPY --skip-posts
//   node backtest/fetch.ts --assets OIL --skip-posts --csv OIL=oil-1m.csv
//
// Sources:
// - Posts: GetXAPI's user timeline (GET /twitter/user/tweets, paged with cursor / next_cursor / has_more), read with
//   the agent's own parser (agent/src/sources/posts.ts toPost), so a post reads the same as live. $0.001 a page of
//   about 20 posts: three months of a busy account (~3,000 posts) is about $0.15.
// - Crypto (ETH, BTC, DOGE): Coinbase Exchange's public one-minute candles, no key. Pyth's own history API needs a paid
//   key since 2026; Coinbase's USD prices track Pyth's feeds closely but are not the same numbers.
// - Stocks and ETFs (TSLA, SPY): Alpaca's free market data (IEX feed, one-minute bars), with your Alpaca keys.
// - Oil (WTI): no free one-minute source; import a CSV of `unix seconds,close` with --csv OIL=path.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { type Post, type ProviderTweet, toPost } from '../agent/src/sources/posts.ts';
import type { PostsFile, PricesFile } from './lib/history.ts';

const { values } = parseArgs({
  options: {
    accounts: { type: 'string', default: 'realDonaldTrump,elonmusk' },
    assets: { type: 'string', default: 'OIL,ETH,DOGE' },
    days: { type: 'string', default: '90' },
    out: { type: 'string', default: 'backtest/data' },
    'skip-posts': { type: 'boolean', default: false },
    csv: { type: 'string', multiple: true, default: [] },
    'max-pages': { type: 'string', default: '400' },
  },
});

const ROOT = new URL('../', import.meta.url);
const outDir = new URL(`${values.out.replace(/\/$/, '')}/`, ROOT);
const to = Math.floor(Date.now() / 1000 / 60) * 60 - 15 * 60; // 15 minutes back: Alpaca's free plan needs it
const from = to - Number(values.days) * 86_400;
const iso = (seconds: number) => new Date(seconds * 1000).toISOString();
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// A GET with a few retries on rate limits and server errors
const getJson = async <T>(url: string, headers: Record<string, string> = {}): Promise<T> => {
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(url, { headers: { accept: 'application/json', 'user-agent': 'fena-backtest', ...headers } });
    if (response.ok) return (await response.json()) as T;
    if ((response.status === 429 || response.status >= 500) && attempt < 5) {
      await sleep(1000 * 2 ** attempt);
      continue;
    }
    throw new Error(`${new URL(url).host} answered ${response.status}: ${(await response.text()).slice(0, 200)}`);
  }
};

// ---------- Posts ----------
const fetchPosts = async (handle: string, apiKey: string): Promise<Post[]> => {
  const posts = new Map<string, Post>();
  let cursor: string | undefined;
  for (let page = 0; page < Number(values['max-pages']); page++) {
    const url = `https://api.getxapi.com/twitter/user/tweets?userName=${encodeURIComponent(handle)}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
    const body = await getJson<{ tweets?: (ProviderTweet & { isReply?: boolean })[]; has_more?: boolean; next_cursor?: string }>(url, {
      authorization: `Bearer ${apiKey}`,
    });
    const tweets = body.tweets ?? [];
    for (const tweet of tweets) {
      if (tweet.isReply) continue; // the agent drops replies too (-filter:replies)
      const post = toPost(tweet, handle);
      if (post && post.createdAt >= from && post.createdAt <= to) posts.set(post.id, { ...post, author: handle });
    }
    const oldest = Math.min(...tweets.flatMap((t) => toPost(t, handle)?.createdAt ?? []));
    process.stdout.write(`\r@${handle}: page ${page + 1}, ${posts.size} posts, back to ${Number.isFinite(oldest) ? iso(oldest).slice(0, 10) : '?'}   `);
    if (!body.has_more || !body.next_cursor || oldest < from) break;
    cursor = body.next_cursor;
  }
  process.stdout.write('\n');
  return [...posts.values()];
};

// ---------- Prices ----------
const COINBASE: Record<string, string> = { ETH: 'ETH-USD', BTC: 'BTC-USD', DOGE: 'DOGE-USD' };
const ALPACA: Record<string, string> = { TSLA: 'TSLA', SPY: 'SPY' };

const coinbaseBars = async (product: string): Promise<[number, string][]> => {
  const bars = new Map<number, string>();
  // 300 candles a request
  for (let start = from; start < to; start += 300 * 60) {
    const end = Math.min(to, start + 300 * 60);
    // [time, low, high, open, close, volume], newest first
    const candles = await getJson<[number, number, number, number, number, number][]>(
      `https://api.exchange.coinbase.com/products/${product}/candles?granularity=60&start=${iso(start)}&end=${iso(end)}`
    );
    for (const [time, , , , close] of candles) if (time >= from && time < to) bars.set(time, String(close));
    process.stdout.write(`\r${product}: ${bars.size} bars, ${iso(end).slice(0, 10)}   `);
    await sleep(120); // well under the public limit
  }
  process.stdout.write('\n');
  return [...bars.entries()].sort((a, b) => a[0] - b[0]);
};

const alpacaBars = async (symbol: string): Promise<[number, string][]> => {
  const id = process.env.APCA_API_KEY_ID;
  const secret = process.env.APCA_API_SECRET_KEY;
  if (!id || !secret) throw new Error(`${symbol} needs Alpaca's free market data: set APCA_API_KEY_ID and APCA_API_SECRET_KEY`);
  const bars: [number, string][] = [];
  let token: string | undefined;
  do {
    const url = `https://data.alpaca.markets/v2/stocks/bars?symbols=${symbol}&timeframe=1Min&start=${iso(from)}&end=${iso(to)}&limit=10000&feed=iex&adjustment=split${token ? `&page_token=${encodeURIComponent(token)}` : ''}`;
    const body = await getJson<{ bars: Record<string, { t: string; c: number }[]>; next_page_token: string | null }>(url, {
      'APCA-API-KEY-ID': id,
      'APCA-API-SECRET-KEY': secret,
    });
    for (const bar of body.bars[symbol] ?? []) bars.push([Math.floor(Date.parse(bar.t) / 1000), String(bar.c)]);
    token = body.next_page_token ?? undefined;
    process.stdout.write(`\r${symbol}: ${bars.length} bars   `);
  } while (token);
  process.stdout.write('\n');
  return bars;
};

// `unix seconds,close` per line; a header line is skipped
const csvBars = (path: string): [number, string][] =>
  readFileSync(path, 'utf8')
    .split(/\r?\n/)
    .map((line) => line.split(','))
    .filter(([time, close]) => /^\d+$/.test(time?.trim() ?? '') && /^\d+(\.\d+)?$/.test(close?.trim() ?? ''))
    .map(([time, close]) => [Number(time), (close as string).trim()] as [number, string]);

// ---------- Main ----------
mkdirSync(new URL('prices/', outDir), { recursive: true });
const csvByAsset = Object.fromEntries(values.csv.map((pair) => pair.split('=') as [string, string]));

for (const asset of values.assets.split(',').map((a) => a.trim()).filter(Boolean)) {
  let bars: [number, string][];
  let source: string;
  if (csvByAsset[asset]) [bars, source] = [csvBars(csvByAsset[asset]), `csv:${csvByAsset[asset]}`];
  else if (COINBASE[asset]) [bars, source] = [await coinbaseBars(COINBASE[asset]), `coinbase:${COINBASE[asset]}:1m`];
  else if (ALPACA[asset]) [bars, source] = [await alpacaBars(ALPACA[asset]), `alpaca-iex:${ALPACA[asset]}:1m`];
  else {
    console.error(`${asset}: no free one-minute source; pass --csv ${asset}=file.csv (unix seconds,close)`);
    continue;
  }
  const file: PricesFile = { asset, source, intervalSec: 60, fetchedAt: new Date().toISOString(), bars };
  writeFileSync(new URL(`prices/${asset}.json`, outDir), `${JSON.stringify(file)}\n`);
  console.log(`${asset}: ${bars.length} bars from ${source}`);
}

if (!values['skip-posts']) {
  const apiKey = process.env.GETXAPI_API_KEY;
  if (!apiKey) {
    console.error('Posts need GETXAPI_API_KEY (or pass --skip-posts)');
    process.exit(1);
  }
  const posts: Post[] = [];
  for (const handle of values.accounts.split(',').map((a) => a.trim()).filter(Boolean)) posts.push(...(await fetchPosts(handle, apiKey)));
  posts.sort((a, b) => a.createdAt - b.createdAt);
  const file: PostsFile = { source: 'getxapi:user/tweets', fetchedAt: new Date().toISOString(), from: iso(from), to: iso(to), posts };
  writeFileSync(new URL('posts.json', outDir), `${JSON.stringify(file, null, 1)}\n`);
  console.log(`${posts.length} posts from ${values.accounts} written to ${values.out}/posts.json`);
}
