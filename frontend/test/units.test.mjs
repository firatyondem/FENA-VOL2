// Run from the repo root: node --test "frontend/test/*.test.mjs"
// Some tests import the agent's own TypeScript (Node >= 22.18 runs it as is), so run `npm ci` in agent/ first.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const Units = require("../js/units.js");
const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const shared = path => JSON.parse(read(`../../shared/${path}`));
const agentFile = path => JSON.parse(read(`../../agent/${path}`));

const deployment = shared("deployments/31337.json");
const AGENT = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";

test("USDC amounts round-trip with 6 decimals and round down", () => {
  assert.equal(Units.usdcToUnits(2.3), 2_300_000n, "2.3 stays 2.3, not 2.2999");
  assert.equal(Units.usdcToUnits("0.1234567"), 123_456n, "floor, never up");
  assert.equal(Units.usdcToUnits(10_000), 10_000_000_000n);
  assert.equal(Units.usdcToUnits(1e-7), 0n);
  assert.equal(Units.unitsToUsdc(2_300_000n), 2.3);
  assert.equal(Units.unitsToUsdc(Units.usdcToUnits("544.999999")), 544.999999);
  assert.throws(() => Units.usdcToUnits("abc"), /not a number/);
});

test("the USDC decimals come from the token, with 6 as the fallback", () => {
  Units.setUsdcDecimals(18);
  assert.equal(Units.usdcToUnits(1), 10n ** 18n);
  Units.setUsdcDecimals("nonsense");
  assert.equal(Units.usdcDecimals, 6);
  assert.equal(Units.usdcToUnits(1), 1_000_000n);
});

test("prices have 18 decimals", () => {
  assert.equal(Units.priceFromWei(2_244_695_000_000_000_000_000n), 2244.695);
  assert.equal(Units.priceToWei("2244.695"), 2_244_695_000_000_000_000_000n);
  assert.equal(Units.priceFromWei(75_845_000_000_000_000n), 0.075845);
  assert.equal(Units.tokenFromUnits(241_545_893_719_806_763n, 18), 0.241545893719806763);
});

test("basis points and seconds", () => {
  assert.equal(Units.pctToBps(1.5), 150);
  assert.equal(Units.pctToBps(2.3), 230);
  assert.equal(Units.bpsToPct(150), 1.5);
  assert.equal(Units.minToSec(2), 120);
  assert.equal(Units.hoursToSec(1 / 60), 60);
  assert.equal(Units.hoursToSec(24), 86_400);
  assert.equal(Units.secToMin(600), 10);
  assert.equal(Units.secToHours(86_400), 24);
});

test("asset ids match what Deploy.s.sol registered", () => {
  for (const [key, id] of Object.entries(deployment.assetIds)) assert.equal(Units.assetIdOf(key), id, key);
});

test("account ids are the agent's: keccak256 of the lower-case handle", async () => {
  const { accountIdOf } = await import("../../agent/src/sources/posts.ts");
  for (const { handle } of agentFile("config/watchlist.json")) {
    assert.equal(Units.accountIdOf(handle), accountIdOf(handle), handle);
    assert.equal(Units.accountIdOf(handle.toUpperCase()), accountIdOf(handle), `${handle} in capitals`);
  }
});

test("every account the page offers is in the agent's watchlist, so Deploy.s.sol registers it", () => {
  const watchlist = agentFile("config/watchlist.json").map(a => a.handle);
  const config = read("../js/config.js");
  const offered = [...config.matchAll(/handle: "([^"]+)"/g)].map(m => m[1]);
  assert.ok(offered.length > 0);
  for (const handle of offered) assert.ok(watchlist.includes(handle), `@${handle} is offered but not watchable`);
});

test("a post's time comes from its X id, as the vault reads it", async () => {
  const { snowflakeAt } = await import("../../agent/src/sources/posts.ts");
  const at = 1_793_380_800;
  assert.equal(Units.tweetTimeMs(snowflakeAt(at, 1n)), at * 1000);
});

test("a Pyth update is a list of hex bytes, and its listed price reads with its exponent", () => {
  const fixture = shared("fixtures/pyth/eth-p1.json");
  const update = fixture.binary.data.map(hex => `0x${hex}`);
  assert.ok(Units.isPriceUpdate(update));
  assert.ok(!Units.isPriceUpdate([]), "empty");
  assert.ok(!Units.isPriceUpdate(["0x1"]), "odd length");
  assert.ok(!Units.isPriceUpdate(["504e"]), "no 0x");
  assert.ok(!Units.isPriceUpdate({ requestHash: "0x" }), "an Airnode response");
  const eth = fixture.parsed.find(p => p.id === "ff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace");
  assert.equal(Units.pythPriceValue(eth.price).toFixed(8), "2244.64595033");
  assert.throws(() => Units.pythPriceValue({ price: "0", expo: -8 }), /no price/);
});

test("a manual sell's expected mUSDC is the mock DEX's formula, rounded down", () => {
  // 0.25 tETH at 2244.64595033 = 561.1614875825 mUSDC, cut to 6 decimals
  const price = Units.priceToWei("2244.64595033");
  assert.equal(Units.sellQuote(250_000_000_000_000_000n, price, 18), 561_161_487n);
  // 2 units of a 2-decimal token at 0.075845: 0.0015169 mUSDC
  assert.equal(Units.sellQuote(2n, Units.priceToWei("0.075845"), 2), 1_516n);
  assert.equal(Units.sellQuote(0n, price, 18), 0n);
});

// The page's draft for agent/config/rule.example.json, in the page's units
const exampleDraft = config => {
  const cooldowns = new Set(config.assets.map(a => a.cooldownSec));
  assert.equal(cooldowns.size, 1, "the page has one cooldown for all assets");
  return {
    assets: config.assets.map(a => a.asset),
    accounts: config.accounts,
    perAsset: Object.fromEntries(config.assets.map(a => [a.asset, {
      trend: a.trendThresholdBps / 100, spike: a.spikeCapBps / 100, minWait: a.minWaitSec / 60, maxWindow: a.maxWindowSec / 60,
      takeProfit: a.takeProfitBps / 100, stopLoss: (a.stopLossBps ?? 0) / 100, stagnationHours: a.stagnationAfterSec / 3600,
      stagnationBand: a.stagnationBandBps / 100, share: a.budgetShareBps / 100,
    }])),
    topics: Object.fromEntries(config.assets.map(a => [a.asset, a.topics])),
    limits: {
      buyAmount: config.buyAmountUsdc,
      maxPerTrade: config.maxPerTradeUsdc,
      dailyLimit: config.dailyLimitUsdc,
      cooldownHours: [...cooldowns][0] / 3600,
    },
  };
};
const handles = () => agentFile("config/watchlist.json").map(a => a.handle);

test("setRule gets exactly the arguments the agent's set-rule script sends", async () => {
  const { setRuleArgs } = await import("../../agent/src/chain/setup.ts");
  const config = agentFile("config/rule.example.json");
  const watchlist = agentFile("config/watchlist.json");
  const ctx = { deployment, agent: AGENT };
  assert.deepEqual(Units.ruleToContract(exampleDraft(config), ctx), setRuleArgs(config, AGENT, watchlist));
});

test("an on-chain rule reads back into the same draft", () => {
  const config = agentFile("config/rule.example.json");
  const draft = exampleDraft(config);
  const ctx = { deployment, agent: AGENT, handles: handles() };
  const [rule, assetIds, assetRules, topics, watchedAccounts] = Units.ruleToContract(draft, ctx);
  const back = Units.contractToRule({ rule, assetIds, assetRules, topics, watchedAccounts }, ctx);
  assert.deepEqual(back.assets, draft.assets);
  assert.deepEqual(back.accounts, draft.accounts);
  assert.deepEqual(back.unknownAccounts, []);
  assert.deepEqual(back.perAsset, draft.perAsset);
  assert.deepEqual(back.topics, draft.topics);
  assert.deepEqual(back.limits, draft.limits);
});

test("an account id the page doesn't know is reported, not silently dropped", () => {
  const config = agentFile("config/rule.example.json");
  const ctx = { deployment, agent: AGENT, handles: ["elonmusk"] };
  const [rule, assetIds, assetRules, topics, watchedAccounts] = Units.ruleToContract(exampleDraft(config), ctx);
  const back = Units.contractToRule({ rule, assetIds, assetRules, topics, watchedAccounts }, ctx);
  assert.deepEqual(back.accounts, ["elonmusk"]);
  assert.deepEqual(back.unknownAccounts, [Units.accountIdOf("realDonaldTrump")]);
});

// B3: why changing a rule failed in the hackathon version. The page stored "max per investment" and "max per day" as a
// percent of the vault balance and turned them into amounts at each save. After a buy the balance falls, the same
// percent gives a smaller amount, and the amount per investment ends up above it: the page refused to save any change.
test("a saved rule stays editable after a buy lowers the vault balance", () => {
  const config = agentFile("config/rule.example.json"); // buys 500 with a 500 max: exactly 5% of 10,000
  const ctx = { deployment, agent: AGENT, handles: handles(), profiles: {} };
  const [rule, assetIds, assetRules, topics, watchedAccounts] = Units.ruleToContract(exampleDraft(config), ctx);
  const afterBuy = { ...ctx, vaultBalance: config.depositUsdc - config.buyAmountUsdc };
  const reloaded = Units.contractToRule({ rule, assetIds, assetRules, topics, watchedAccounts }, afterBuy);
  reloaded.perAsset.ETH.stopLoss = 4; // the change the user wanted to make
  assert.deepEqual(Units.validateRule(reloaded, afterBuy), []);
  assert.equal(Units.ruleToContract(reloaded, afterBuy)[0].maxPerTrade, 500_000_000n, "the max per investment didn't move");
  // The old check would have said: 5% of 9,500 is 475, below the 500 per investment
  assert.match(Units.ruleAdvice(reloaded, afterBuy).join(" | "), /max per investment is above 5% of your vault \(475\.00 mUSDC\)/);
});

test("the checks setRule makes run before the wallet opens", () => {
  const config = agentFile("config/rule.example.json");
  const ctx = {
    deployment, agent: AGENT, watchable: handles(),
    profiles: { ETH: { minThresholdBps: 300, maxSpikeCapBps: 1200, minWait: 120, maxWindow: 14400, maxStopLossBps: 2000 } },
  };
  const valid = exampleDraft(config);
  assert.deepEqual(Units.validateRule(valid, ctx), []);
  const broken = change => {
    const draft = structuredClone(valid);
    change(draft);
    return Units.validateRule(draft, ctx).join(" | ");
  };
  assert.match(broken(d => { d.perAsset.OIL.share = 60; }), /add up to 110%/);
  assert.equal(broken(d => { d.perAsset.OIL.share = 40; }), "", "shares below 100% are fine, as in the vault");
  assert.match(broken(d => { d.limits.buyAmount = 501; }), /above your max per investment/);
  assert.match(broken(d => { d.limits.dailyLimit = 400; }), /daily limit is below one investment/);
  assert.match(broken(d => { d.perAsset.OIL.trend = 6; }), /OIL: the minimum rise is above the maximum rise/);
  assert.equal(broken(d => { d.perAsset.OIL.trend = 5; }), "", "an equal minimum and maximum rise is fine, as in the vault");
  assert.match(broken(d => { d.perAsset.OIL.minWait = 11; }), /OIL: "check the price after" is after "give up after"/);
  assert.match(broken(d => { d.perAsset.ETH.spike = 15; }), /ETH is looser than its profile allows: maximum rise above 12%/);
  assert.match(broken(d => { d.perAsset.ETH.trend = 2; d.perAsset.ETH.minWait = 1; }), /minimum rise below 3%, wait shorter than 2 min/);
  assert.match(broken(d => { d.perAsset.ETH.stopLoss = 25; }), /ETH is looser than its profile allows: stop-loss above 20%/);
  assert.match(broken(d => { d.perAsset.OIL.stopLoss = 100; }), /OIL: the stop-loss must be between 0 and 100%/);
  assert.match(broken(d => { d.assets.push("OIL"); }), /an asset is in the rule twice/);
  assert.match(broken(d => { d.accounts.push("elonmusk"); }), /an account is watched twice/);
  assert.match(broken(d => { d.accounts.push("nobody"); }), /@nobody is not a watchable account/);
  assert.match(Units.validateRule(valid, { ...ctx, agent: "" }).join(" | "), /no agent address/);
  assert.deepEqual(Units.validateRule(valid, { ...ctx, vaultBalance: 0 }), [], "an empty vault is advice, not an error");
  assert.match(Units.ruleAdvice(valid, { vaultBalance: 0 }).join(" | "), /vault is empty/);
});

test("every error the vault can answer has a plain-English sentence on the page", () => {
  const abi = shared("deployments/abi/Vault.json");
  const app = read("../js/app.js");
  const reasons = app.slice(app.indexOf("const REASONS = {"), app.indexOf("};", app.indexOf("const REASONS = {")));
  const missing = abi.filter(item => item.type === "error").map(item => item.name)
    .filter(name => !new RegExp(`\\b${name}:`).test(reasons));
  assert.deepEqual(missing, []);
});

test("every decision outcome in the fixtures has a plain-English sentence on the page", () => {
  const app = read("../js/app.js");
  const reasons = app.slice(app.indexOf("const REASONS = {"), app.indexOf("};", app.indexOf("const REASONS = {")));
  const outcomes = new Set(JSON.parse(read("../fixtures/decisions.json")).decisions.flatMap(d => d.assets.map(a => a.outcome)));
  for (const outcome of outcomes) assert.match(reasons, new RegExp(`\\b${outcome}:`), outcome);
});
