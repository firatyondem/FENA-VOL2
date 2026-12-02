// ===== UI logic =====
// Everything the page does lives here. Practice mode talks to `Mock` (js/mock.js); live mode talks to the deployed
// vault through `Chain` (js/chain.js), and every value crosses over through `Units` (js/units.js).

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (n, d = 2) => Number(n).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const fmtPrice = n => fmt(n, n < 1 ? 4 : 2);
const fmtSigned = n => (n >= 0 ? "+" : "−") + fmt(Math.abs(n));
const fmtMin = m => m < 60 ? `${m} min` : `${+(m / 60).toFixed(1)} h`;
const clock = ts => new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const dateTime = ts => new Date(ts).toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const accountOf = handle => ACCOUNTS.find(a => a.handle === handle);
const shortName = handle => accountOf(handle).name.split(" ").pop();
const token = a => ASSETS[a]?.token ?? String(a ?? "?"); // an asset this page doesn't list shows by its key
const assetName = a => ASSETS[a].label.replace(/ \(.*\)/, "").toLowerCase();

// Plain-English sentence for each contract refusal
const REASONS = {
  InvalidSignature: "the signature doesn't match the data (a value was edited)",
  UnexpectedSigner: "it was signed by a key that isn't the expected Airnode",
  WrongRequestHash: "the response belongs to a different request",
  ResponseTooOld: "the response is too old",
  ResponseAlreadyUsed: "this exact response was already used",
  TooEarly: "the minimum wait isn't over yet; the check stays open",
  TriggerExpired: "the time window passed; nothing was invested",
  SpikeCapExceeded: "the price rose more than your maximum rise",
  TrendNotMet: "the price didn't rise enough",
  MarketClosed: "the market is closed",
  CooldownActive: "the pause between investments is still running",
  MaxPerTradeExceeded: "the amount is above your max per investment",
  DailyLimitReached: "your daily limit is reached",
  AssetBudgetUsedUp: "this asset's share of today's budget is used up",
  InsufficientVaultBalance: "there isn't enough mUSDC in the vault",
  RulePaused: "your rule is paused",
  NoRule: "no rule is set",
  AccountNotWatched: "this account isn't watched by your rule",
  AssetNotInRule: "this asset isn't in your rule",
  AssetNotLinkedToAccount: "this asset isn't linked to this account",
  PostAlreadyUsed: "this post already started an investment",
  PositionAlreadySold: "the position is already sold",
  ZeroAmount: "enter an amount above 0",
  // The deployed vault's custom errors (live mode)
  InsufficientBalance: "there isn't enough mUSDC for that",
  InvalidRule: "the rule breaks one of the vault's checks",
  RuleLooserThanProfile: "a value is looser than the asset's profile allows",
  AccountNotRegistered: "that account isn't registered with the vault",
  AssetNotRegistered: "that asset isn't registered with the vault",
  AssetNotAllowed: "this asset isn't in your rule",
  RuleIsPaused: "your rule is paused",
  NotAgent: "only the agent your rule names may open a price check",
  NotPositionOwner: "only the owner may sell this by hand",
  PositionNotOpen: "the position is already sold",
  TakeProfitNotReached: "the price hasn't reached your take-profit level",
  StagnationDelayNotOver: "the stagnation wait isn't over yet",
  PriceOutsideStagnationBand: "the price moved too much for a stagnation exit",
  PriceBeforeBuy: "the price was taken before the investment",
  PriceTooOld: "the price was too old, so the market may be closed",
  // The v2 vault: Pyth prices, unsigned posts, stop-loss
  InvalidPriceUpdate: "Pyth refused the price update (a value was edited, or it isn't a Pyth update at all)",
  WrongPriceFeed: "the price update is for a different asset",
  PriceAlreadyUsed: "this exact price was already used for this asset",
  PriceNotPositive: "the price isn't above zero",
  PriceTooUncertain: "Pyth's confidence band was too wide to trust the price",
  InsufficientFee: "not enough ETH was sent for Pyth's update fee",
  RefundFailed: "the vault couldn't send back the extra fee",
  PostOutsideWindow: "the post was too old (over 30 minutes) when it reached the vault",
  PriceNotFirstAfterPost: "the price wasn't the first one Pyth published after the post",
  StopLossNotReached: "the price hasn't fallen to your stop-loss line",
  OwnableInvalidOwner: "only the vault's admin may do that",
  OwnableUnauthorizedAccount: "only the vault's admin may do that",
  ReentrancyGuardReentrantCall: "the vault refused a call back into itself",
  SafeERC20FailedOperation: "a token transfer failed",
  // Outcomes in the agent's decision log
  opened: "a price check opened",
  bought: "bought",
  expired: "the price check expired without a buy",
  TweetAlreadyUsed: "this post already started a price check for this asset",
  PriceOutsideTweetWindow: "the price wasn't taken within 10 minutes after the post",
  TriggerNotOpen: "the price check is already closed",
  WaitNotOver: "the minimum wait isn't over yet; the check stays open",
  WindowClosed: "the time window passed; nothing was invested",
  WindowNotClosed: "the time window is still open",
  TrendTooWeak: "the price didn't rise enough",
  SpikeTooHigh: "the price rose more than your maximum rise",
  PerTradeLimitExceeded: "the amount is above your max per investment",
  DailyBudgetExceeded: "this asset's share of today's budget is used up",
  DexDeliveredLess: "the exchange delivered less than it promised",
  // The wallet (live mode)
  NoWallet: "no wallet found: install MetaMask, or use practice mode",
  NoSmartWallet: "passkey login isn't available on this network",
  SmartWalletLoadFailed: "the passkey login couldn't load; check your connection and try again",
  WrongNetwork: "your wallet is on another network",
  UserRejected: "you cancelled in your wallet",
  NotConnected: "connect your wallet first",
};
const reasonText = e => e.reason ? (REASONS[e.reason] || e.reason) : e.message;
// A vault error name or decision outcome in plain words, e.g. for the decision log
const outcomeText = name => REASONS[name] || String(name).replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();

// =========================================================
// Mode: practice reads Mock, live reads the last chain snapshot (see js/chain.js)
// =========================================================
const isLive = MODE === "live";
const live = { ready: false, state: null, loadedRuleFor: null, ruleSavedAt: null, blockSeenAt: 0, expiring: new Set() };
// The chain's clock, moving on from the newest block's time since the page first saw that block (anvil's clock can run
// ahead of the wall clock, and an idle anvil mines no blocks)
const chainNowLive = () => live.state ? live.state.chainNow + Math.floor((Date.now() - live.blockSeenAt) / 1000) : Math.floor(Date.now() / 1000);
const lastVerified = a => live.state?.lastPrices[a];
const verifiedAgo = a => ago(chainNowLive() - (lastVerified(a)?.time ?? chainNowLive()));
const vaultBalance = () => isLive ? (live.state?.vaultBalance ?? 0) : Mock.vault;
const hasRule = () => isLive ? !!live.state?.rule : !!Mock.rule;
const rulePaused = () => isLive ? !!live.state?.paused : Mock.paused;
const dailyLimitNow = () => isLive ? (live.state?.rule?.dailyLimit ?? 0) : (Mock.rule ? Mock.dailyCap() : 0);
const spentNow = () => isLive ? Object.values(live.state?.spentToday ?? {}).reduce((t, v) => t + v, 0) : Mock.spentToday;
const openPositionsNow = () => isLive ? (live.state?.positions ?? []).filter(p => p.isOpen) : Mock.positions.filter(p => p.open);
const waitingNow = () => isLive ? (live.state?.triggers ?? []).filter(t => t.status === "open").length
                                : Mock.triggers.filter(t => t.status === "pending").length;
const shortAddress = a => a ? `${a.slice(0, 6)}…${a.slice(-4)}` : "";
// A wallet cancel is the user's choice, not an error
const failText = err => err instanceof Cancelled ? "You cancelled in your wallet." : reasonText(err);
// The demo key signs in the page itself, so no wallet asks anything
const confirmLabel = () => Chain.walletKind === "demo" ? "Sending…" : "Confirm in your wallet…";

// Everything that ended in a result (Activity shows the latest 5, History shows all)
const results = []; // { time, ok, text }
function addResult(ok, text) {
  results.unshift({ time: Date.now(), ok, text });
  renderResults();
}

// =========================================================
// Login and registration (practice: accounts live in this browser only)
// =========================================================
let session = null;   // logged-in username
let users = {};       // username -> { hash, profile }
const COUNTRIES = ["Germany", "Austria", "Switzerland", "France", "Italy", "Spain", "Netherlands", "Belgium", "Poland", "Sweden",
  "Denmark", "Norway", "Finland", "Ireland", "Portugal", "Czechia", "United Kingdom", "United States", "Canada", "Turkey", "Other"];
const DEFAULT_SETTINGS = { presenter: false, confirmTx: true };

function readStore(key, fallback) { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } }
function writeStore(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch {} } // blocked storage: keep in memory
users = readStore("signalVault.users", {});

async function hashPassword(username, password) {
  const data = new TextEncoder().encode(username.toLowerCase() + ":" + password);
  if (crypto.subtle) {
    const digest = await crypto.subtle.digest("SHA-256", data);
    return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, "0")).join("");
  }
  let h = 0; for (const b of data) h = (h * 31 + b) >>> 0; // fallback where crypto.subtle is missing
  return "weak-" + h.toString(16);
}

function ageOf(dob) {
  const b = new Date(dob), n = new Date();
  return n.getFullYear() - b.getFullYear() - (n < new Date(n.getFullYear(), b.getMonth(), b.getDate()) ? 1 : 0);
}

function openLogin() {
  $("loginModal").classList.remove("hidden");
  document.body.classList.add("locked");
  if (isLive) {
    setTimeout(() => ($("passkeyLogin").classList.contains("hidden") ? $("connectBtn") : $("passkeyBtn")).focus(), 0);
    return;
  }
  setTimeout(() => (!$("loginForm").classList.contains("hidden") ? $("lUser") : $("rFirstName")).focus(), 0);
}
function startSession(username) {
  session = username;
  // Live mode: the wallet is the account; the local profile is optional and kept per address
  if (isLive) {
    users[session] ??= { profile: { firstName: "", lastName: "", dob: "", country: "", city: "", ...DEFAULT_SETTINGS } };
    writeStore("signalVault.users", users);
  } else {
    try { sessionStorage.setItem("signalVault.session", username); } catch {}
  }
  $("loginModal").classList.add("hidden");
  document.body.classList.remove("locked");
  applyProfile();
}

// Live mode: Connect wallet instead of the practice login
if (isLive) {
  for (const id of ["loginForm", "registerForm", "practiceNote"]) $(id).classList.add("hidden");
  document.querySelector(".modal-tabs").classList.add("hidden");
  $("walletLogin").classList.remove("hidden");
}
// Where the network offers it, a passkey (Smart Wallet) is the main login and an existing wallet the second option
function showWalletChoices() {
  const passkey = Chain.smartWalletAvailable();
  $("passkeyLogin").classList.toggle("hidden", !passkey);
  $("connectBtn").textContent = passkey ? "Connect an existing wallet" : "Connect wallet";
  $("connectBtn").classList.toggle("primary", !passkey);
  if (passkey) Chain.preloadSmartWallet().catch(() => {}); // a failure shows on the click, which retries
  // The live demo needs the agent's faucet
  $("demoLogin").classList.toggle("hidden", !demoAvailable());
  if (demoKeySaved()) $("demoBtn").textContent = "Continue the live demo";
}

// =========================================================
// Live demo (B2): a throwaway key in this browser, funded by the agent's faucet, using the real vault
// =========================================================
const DEMO_KEY = "signalVault.demoKey";
const demoAvailable = () => isLive && Boolean(NETWORKS[Chain.chainId]?.agentApi);
function demoKeySaved() {
  try {
    const key = localStorage.getItem(DEMO_KEY);
    return Chain.isPrivateKey(key) ? key : null;
  } catch { return null; }
}
const demo = { funding: false, settingUp: false, note: "" };
function renderDemoBanner() {
  const on = Chain.walletKind === "demo" && Boolean(Chain.account);
  $("demoBanner").classList.toggle("hidden", !on);
  if (!on) return;
  const s = live.state;
  // Offer the one-click setup until the account has a rule
  $("demoSetupBtn").classList.toggle("hidden", !s || Boolean(s.rule) || demo.funding);
  $("demoSetupBtn").disabled = demo.settingUp;
  $("demoStatus").textContent = demo.note;
}
function demoNote(text) { demo.note = text; renderDemoBanner(); }

$("demoBtn").onclick = async () => {
  $("connectError").textContent = "";
  await live.loading;
  if (!live.ready) { $("connectError").textContent = "The vault isn't loaded, so there's nothing to try."; return; }
  let key = demoKeySaved();
  if (!key) {
    key = Chain.newDemoKey();
    try {
      localStorage.setItem(DEMO_KEY, key);
      if (localStorage.getItem(DEMO_KEY) !== key) throw new Error("not stored");
    } catch {
      // Without storage the key, and the test money on it, would vanish on the next reload
      $("connectError").textContent = "This browser blocks site storage, so a demo account would be lost on reload. Allow storage for this site, or use practice mode.";
      return;
    }
  }
  Chain.connectDemoKey(key, onWalletAccount);
  renderDemoBanner();
  await fundDemo();
};

// The faucet: once per address per UTC day. Skipped when the account already holds ETH for gas.
async function fundDemo() {
  const address = Chain.account;
  const eth = await Chain.read.provider.getBalance(address).catch(() => null);
  if (eth !== null && eth > 0n) { demoNote(""); return; }
  demo.funding = true;
  demoNote("Getting free test money from the faucet (a few seconds)…");
  try {
    const drip = await Chain.faucet(address);
    demoNote(`The faucet sent ${fmt(Number(drip.usdc) / 10 ** Units.usdcDecimals, 0)} test mUSDC and a little test ETH for gas. Waiting for the transactions…`);
    // Wait for the money itself, not for a block event: a chain that mines only on demand (anvil) sends no new block
    const deadline = Date.now() + 90_000;
    while ((await Chain.read.usdc.balanceOf(address).catch(() => 0n)) === 0n) {
      if (Date.now() > deadline) throw new Error("the faucet's transactions haven't arrived after 90 seconds");
      await new Promise(r => setTimeout(r, 1500));
    }
    demoNote("Funded. Next: \"Set up the demo for me\" deposits the test money and saves a ready-made rule, or do it yourself in Money and Your rule.");
  } catch (err) {
    const why = err instanceof AgentError && err.status === 429 ? "this address already got its test money today, or the faucet's daily total is used up"
      : err.message;
    demoNote(`The faucet didn't send anything: ${why}. You can still look around; "Reset demo" makes a fresh account.`);
  } finally {
    demo.funding = false;
    renderDemoBanner();
    refreshLive();
  }
}

// A rule from the vault's own profiles: watch the demo account, buy ETH with the smallest move and longest window the
// vault allows (the best chance of a buy while you watch), and sell at +8%, at -5% or after 10 quiet minutes
function demoRule() {
  const a = "ETH", p = prof(a);
  return {
    assets: [a], accounts: ["EuphratY"],
    perAsset: { [a]: { trend: p.trend, spike: p.spike, minWait: p.minWait, maxWindow: p.maxWindow, takeProfit: 8,
                       stopLoss: Math.min(5, p.stopLoss), stagnationHours: 10 / 60, stagnationBand: 1, share: 100 } },
    topics: { [a]: TOPICS[a] },
    limits: { buyAmount: 50, maxPerTrade: 50, dailyLimit: 200, cooldownHours: 1 / 60 },
  };
}
$("demoSetupBtn").onclick = async () => {
  demo.settingUp = true;
  renderDemoBanner();
  try {
    const s = live.state ?? await Chain.readState(Chain.account);
    const deposit = Units.usdcToUnits(Math.min(1000, s.walletUsdc));
    if (deposit <= 0n) throw new Error("the account has no test mUSDC yet; wait for the faucet, or use \"Get 10,000 test mUSDC\" in Money");
    demoNote("Step 1 of 3: allowing the vault to take the test mUSDC…");
    if (s.allowance < deposit) await Chain.send("Approve mUSDC", "usdc", "approve", [Chain.deployment.vault, deposit]);
    demoNote("Step 2 of 3: depositing it into the vault…");
    await Chain.send("Deposit", "vault", "deposit", [deposit]);
    demoNote("Step 3 of 3: saving the demo rule…");
    const rule = demoRule(), ctx = ruleCtx();
    const errors = Units.validateRule(rule, ctx);
    if (errors.length) throw new Error(errors.join("; "));
    await Chain.send("Save rule", "vault", "setRule", Units.ruleToContract(rule, ctx));
    live.loadedRuleFor = null; // load the saved rule into the editor
    await refreshLive();
    demoNote(`Ready. The vault now waits for a post from @EuphratY about Ether. A buy needs Pyth's ETH price to rise at least ${prof("ETH").trend}% within ${fmtMin(prof("ETH").maxWindow)} after the post: follow it in Activity. Anything it buys, you can sell by hand in History.`);
    showTab("activity");
  } catch (err) {
    demoNote(`Setup stopped: ${failText(err)}`);
  } finally {
    demo.settingUp = false;
    renderDemoBanner();
  }
};

$("demoResetBtn").onclick = () => {
  if (!confirm("Delete this demo account? Its key is removed from this browser, and the test money on it can't be reached again.")) return;
  try { localStorage.removeItem(DEMO_KEY); } catch {}
  location.reload();
};

// Both login buttons: wait for the vault, then let Chain.connect ask the wallet that `pick` returns
async function login(kind, pick) {
  $("connectError").textContent = "";
  await live.loading; // a click before the vault finished loading waits for it
  if (!live.ready) { $("connectError").textContent = "The vault isn't loaded, so there's nothing to connect to."; return; }
  const buttons = [$("passkeyBtn"), $("connectBtn")];
  buttons.forEach(b => b.disabled = true);
  try {
    const wallet = await pick();
    if (wallet) await Chain.connect(onWalletAccount, wallet, kind);
  } catch (err) {
    $("connectError").textContent = failText(err);
  } finally {
    buttons.forEach(b => b.disabled = false);
  }
}
$("passkeyBtn").onclick = () => login("passkey", () => Chain.smartWallet());
$("connectBtn").onclick = () => login("injected", async () => {
  const wallet = Chain.injectedWallet();
  if (!wallet) {
    const passkey = Chain.smartWalletAvailable() ? "log in with a passkey above, " : "";
    $("connectError").innerHTML = `No wallet found. Install <a href="https://metamask.io" target="_blank" rel="noopener">MetaMask</a>, ${passkey}or ${practiceLink()}`;
  }
  return wallet;
});

document.querySelectorAll("[data-auth]").forEach(b => b.onclick = () => {
  document.querySelectorAll("[data-auth]").forEach(x => x.classList.toggle("active", x === b));
  $("loginForm").classList.toggle("hidden", b.dataset.auth !== "login");
  $("registerForm").classList.toggle("hidden", b.dataset.auth !== "register");
});

$("loginForm").onsubmit = async e => {
  e.preventDefault();
  const name = $("lUser").value.trim().toLowerCase(), user = users[name];
  if (!user || user.hash !== await hashPassword(name, $("lPass").value)) { $("loginError").textContent = "Wrong username or password."; return; }
  $("loginError").textContent = "";
  startSession(name);
};

$("registerForm").onsubmit = async e => {
  e.preventDefault();
  const name = $("rUser").value.trim().toLowerCase(), dob = $("rDob").value;
  const fail = msg => { $("registerError").textContent = msg; };
  if (!/^[a-z0-9_.-]{3,30}$/.test(name)) return fail("Username: 3–30 letters, numbers, dots, dashes or underscores.");
  if (users[name]) return fail("That username is taken.");
  if (!dob || new Date(dob) > new Date()) return fail("Enter your real date of birth.");
  if (ageOf(dob) < 18) return fail("You must be 18 or older to create an account.");
  if (!$("rCountry").value) return fail("Choose your country.");
  users[name] = {
    hash: await hashPassword(name, $("rPass").value),
    profile: { firstName: $("rFirstName").value.trim(), lastName: $("rLastName").value.trim(), dob,
               country: $("rCountry").value, city: $("rCity").value.trim(), ...DEFAULT_SETTINGS },
  };
  writeStore("signalVault.users", users);
  fail("");
  startSession(name);
};

const closeLogin = () => { $("loginModal").classList.add("hidden"); document.body.classList.remove("locked"); };
$("browseBtn").onclick = closeLogin;

// Logged out: every click on a control opens the login instead, except the tamper test, which judges run without a wallet
document.addEventListener("click", e => {
  if (session || e.target.closest("#loginModal, #tab-tamper, [data-goto='tamper'], #tab-backtest, [data-tab='backtest'], #demoBanner") || !e.target.closest("button, a, input, select, label, textarea")) return;
  e.preventDefault();
  e.stopPropagation();
  openLogin();
}, true);

// =========================================================
// Tabs
// =========================================================
function showTab(name) {
  document.querySelectorAll(".tabs .tab").forEach(t => t.classList.toggle("active", t.dataset.tab === name));
  document.querySelectorAll(".panel").forEach(p => p.classList.toggle("hidden", p.id !== "tab-" + name));
  if (name === "history") renderHistory();
  if (name === "profile") renderProfile();
  if (name === "money") renderMoney();
  if (name === "activity") renderNextStep();
  if (name === "decisions") loadDecisions();
  if (name === "costs") loadCosts();
  if (name === "backtest") loadBacktest();
  if (name === "tamper") {
    closeLogin();
    window.scrollTo({ top: $("tab-tamper").offsetTop - 20, behavior: "smooth" });
    refreshVaultActivity();
  }
}
document.querySelectorAll(".tabs .tab").forEach(t => t.onclick = () => showTab(t.dataset.tab));
document.querySelectorAll("[data-goto]").forEach(b => b.onclick = () => showTab(b.dataset.goto));

// =========================================================
// Ticker tape and summary cards
// =========================================================
// Practice prices start at a random level and drift a little every few seconds.
// Built once and only updated in place, so the scrolling tape never jumps.
for (const a of Object.keys(ASSETS)) Mock.prices[a] = +(ASSETS[a].mockPrice * (1 + (Math.random() - 0.5) * 0.06)).toPrecision(6);
const openPrices = { ...Mock.prices }; // "today's" change is measured from here
$("ticker").innerHTML = Array.from({ length: 4 }, () => Object.keys(ASSETS).map(a =>
  `<span><b>${token(a)}</b><span data-price="${a}"></span> <span data-change="${a}"></span></span>`).join("")).join(""); // repeated so the tape loops
const ago = seconds => seconds < 90 ? `${Math.max(0, Math.round(seconds))}s ago` : seconds < 5400 ? `${Math.round(seconds / 60)} min ago` : `${Math.round(seconds / 3600)} h ago`;
function renderTicker() {
  if (isLive) { // the last price the vault verified, with its age; never a made-up price
    const s = live.state;
    for (const a of Object.keys(ASSETS)) {
      const last = s?.lastPrices[a];
      document.querySelectorAll(`[data-price="${a}"]`).forEach(el => { el.textContent = last ? fmtPrice(last.price) : "–"; });
      document.querySelectorAll(`[data-change="${a}"]`).forEach(el => {
        el.className = "flat";
        el.textContent = last ? `verified ${verifiedAgo(a)}` : "no verified price yet";
      });
    }
    return;
  }
  for (const a of Object.keys(ASSETS)) {
    const ch = (Mock.prices[a] / openPrices[a] - 1) * 100;
    const cls = ch > 0.005 ? "up" : ch < -0.005 ? "down" : "flat";
    document.querySelectorAll(`[data-price="${a}"]`).forEach(el => { el.textContent = fmtPrice(Mock.prices[a]); });
    document.querySelectorAll(`[data-change="${a}"]`).forEach(el => {
      el.className = cls;
      el.textContent = `${ch > 0.005 ? "▲" : ch < -0.005 ? "▼" : "■"} ${fmt(Math.abs(ch))}%`;
    });
  }
}
if (!isLive) setInterval(() => {
  for (const a of Object.keys(ASSETS)) Mock.prices[a] = +(Mock.prices[a] * (1 + (Math.random() - 0.5) * 0.005)).toPrecision(6);
  renderTicker();
}, 3000);

function renderStats() {
  $("statVault").textContent = fmt(vaultBalance());
  const cap = dailyLimitNow(), spent = spentNow();
  $("statSpent").textContent = `${fmt(spent, 0)} / ${fmt(cap, 0)}`;
  $("spentBar").style.width = cap ? Math.min(100, spent / cap * 100) + "%" : "0%";
  const open = openPositionsNow();
  $("statPositions").textContent = open.length;
  $("statPositionAssets").textContent = open.length ? [...new Set(open.map(p => token(p.asset)))].join(" · ") : "nothing invested yet";

  // Traffic light: one plain sentence about what is happening right now
  const waiting = waitingNow();
  let dot = "ok", text = "all calm · nothing waiting";
  if (isLive && !Chain.account) { dot = "warn"; text = "connect your wallet to see your vault"; }
  else if (!hasRule()) { dot = "warn"; text = "no rule yet · nothing can be invested"; }
  else if (!vaultBalance() && !open.length) { dot = "warn"; text = "rule saved · deposit money in the Money tab"; }
  else if (rulePaused()) { dot = "bad"; text = "rule paused · nothing new will be invested"; }
  else if (waiting) { dot = "warn"; text = `${waiting} price check${waiting > 1 ? "s" : ""} waiting`; }
  $("statusDot").className = "dot " + dot;
  $("statusText").textContent = text;

  $("pauseBtn").disabled = !hasRule();
  $("pauseBtn").textContent = rulePaused() ? "Resume rule" : "Pause rule";
  renderTicker();
  renderSentence();
  renderMoney();
}

// =========================================================
// Rule builder
// =========================================================
// Each slider: a plain name, the technical term, and an explanation with a live example.
// Ranges only allow stricter values than the asset profile ("stricter, never looser").
// Live mode: the asset's limits are the vault's on-chain profile; practice mode: the spec's profile in config.js
function prof(a) {
  const p = isLive && Chain.profiles[a];
  if (!p) return { trend: ASSETS[a].trend, spike: ASSETS[a].spike, minWait: ASSETS[a].minWait, maxWindow: ASSETS[a].maxWindow,
                   stopLoss: MAX_STOP_LOSS, demo: false };
  return { trend: Units.bpsToPct(p.minThresholdBps), spike: Units.bpsToPct(p.maxSpikeCapBps), minWait: Units.secToMin(p.minWait),
           maxWindow: Units.secToMin(p.maxWindow), stopLoss: Units.bpsToPct(p.maxStopLossBps ?? MAX_STOP_LOSS * 100),
           demo: p.minWait <= 600 };
}
// The limit each value has from the asset's profile, shown next to the slider
const limitNote = (a, key) => ({
  trend: `vault limit: at least +${prof(a).trend}%`,
  spike: `vault limit: at most ${prof(a).spike}%`,
  minWait: `vault limit: at least ${fmtMin(prof(a).minWait)}`,
  maxWindow: `vault limit: at most ${fmtMin(prof(a).maxWindow)}`,
  stopLoss: `vault limit: at most ${prof(a).stopLoss}% (0 = off)`,
}[key] || "");
// A deployment with 2-minute demo waits, where minutes matter more than hours
const demoTimings = () => isLive && Object.keys(Chain.profiles).length > 0 && Object.keys(Chain.profiles).every(a => prof(a).demo);
// Example prices for the explanations: the last verified price in live mode, never a made-up one
const px = a => isLive ? (live.state?.lastPrices[a]?.price ?? 100) : Mock.prices[a];
const priceLine = a => !isLive ? `${token(a)} is at ${fmtPrice(px(a))}`
  : live.state?.lastPrices[a] ? `${token(a)} was last verified at ${fmtPrice(px(a))}` : `At an example price of ${fmtPrice(px(a))}`;
const vaultFor = () => vaultBalance();
// Selling by hand needs a fresh Pyth update, which the agent's API fetches (Hermes's key must not reach a browser)
const sellEndpointReady = () => isLive && Boolean(NETWORKS[Chain.chainId]?.agentApi);
const ASSET_SLIDERS = [
  { key: "trend", name: "Minimum price rise", term: "trend threshold", show: v => `+${v}%`,
    range: a => [prof(a).trend, prof(a).trend * 4, 0.5],
    explain: (a, v) => `After the post, the price must rise <b>at least ${v}%</b> before anything is invested. ${priceLine(a)}, so it would need to reach <b>${fmtPrice(px(a) * (1 + v / 100))}</b>. Default ${prof(a).trend}%; you can only raise it.` },
  { key: "spike", name: "Maximum price rise", term: "spike cap", show: v => `${v}%`,
    range: a => [1, prof(a).spike, 0.5],
    explain: (a, v) => `A jump of <b>more than ${v}%</b> looks like a pump or bad data, so nothing is invested. For ${token(a)}: above <b>${fmtPrice(px(a) * (1 + v / 100))}</b>, no investment. Default ${prof(a).spike}%; you can only lower it.` },
  { key: "minWait", name: "Check the price after", term: "minimum wait", show: fmtMin,
    range: a => prof(a).demo ? [prof(a).minWait, Math.max(prof(a).minWait * 6, 30), 1] : [prof(a).minWait, prof(a).minWait * 6, 5],
    explain: (a, v) => `The price is checked again <b>${fmtMin(v)}</b> after the post, so the market has time to react. Default ${fmtMin(prof(a).minWait)}; you can only make it longer.` },
  { key: "maxWindow", name: "Give up after", term: "maximum window", show: fmtMin,
    range: a => prof(a).demo ? [prof(a).minWait + 1, prof(a).maxWindow, 1] : [Math.max(60, prof(a).minWait * 2), prof(a).maxWindow, 10],
    explain: (a, v) => `If the rise hasn't happened within <b>${fmtMin(v)}</b> of the post, the signal expires and nothing is invested. Default ${fmtMin(defaultFor(a, "maxWindow"))}; you can only make it shorter than ${fmtMin(prof(a).maxWindow)}.` },
  { key: "takeProfit", name: "Sell at a gain of", term: "take profit", show: v => v ? `+${v}%` : "off", range: () => [0, 30, 0.5],
    explain: (a, v) => v ? `When an investment is up <b>${v}%</b>, anyone may sell it to lock in the gain (the agent's keeper does). Bought at ${fmtPrice(px(a))} → sold at <b>${fmtPrice(px(a) * (1 + v / 100))}</b>.`
      : "<b>Off</b>: a gain is never sold automatically; sell by hand in History." },
  { key: "stopLoss", name: "Sell at a loss of", term: "stop-loss", show: v => v ? `−${v}%` : "off",
    range: a => [0, prof(a).stopLoss, 0.5],
    explain: (a, v) => v ? `When an investment is down <b>${v}%</b>, anyone may sell it, so a loss stays small. The vault itself checks the line: bought at ${fmtPrice(px(a))} → sold at or below <b>${fmtPrice(px(a) * (1 - v / 100))}</b>.`
      : "<b>Off</b>: a falling investment is never sold automatically; only you can sell it, by hand." },
  { key: "stagnationHours", name: "Sell if nothing happens after", term: "stagnation exit", show: v => v ? (v < 1 ? `${Math.round(v * 60)} min` : `${+v.toFixed(2)} h`) : "off",
    range: () => demoTimings() ? [0, 2, 1 / 60] : [0, 72, 1],
    explain: (a, v) => v ? `If after <b>${v < 1 ? `${Math.round(v * 60)} minutes` : `${+v.toFixed(2)} hours`}</b> the price has barely moved, the investment is sold so your money isn't stuck.`
      : "<b>Off</b>: an investment that goes nowhere stays open until you sell it." },
  { key: "stagnationBand", name: "\"Barely moved\" means within", term: "stagnation band", show: v => `±${v}%`, range: () => [0.5, 5, 0.5],
    explain: (a, v) => `Within <b>±${v}%</b> of the buying price. Bought at ${fmtPrice(px(a))}: anywhere between ${fmtPrice(px(a) * (1 - v / 100))} and ${fmtPrice(px(a) * (1 + v / 100))}.` },
];
// The budget split sits in the priority list, one slider per asset, all visible together
const SHARE_SLIDER = { key: "share", name: "Share of the daily budget", term: "budget share", show: v => `${v}%`, range: () => [0, 100, 5],
  explain: (a, v) => `${token(a)} may use <b>${v}%</b> of your daily limit: up to <b>${fmt(draft.limits.dailyLimit.value * v / 100, 0)} mUSDC</b> a day.` };
// Limits are amounts in mUSDC, exactly as the vault stores them, so a saved rule reads back as it was and stays valid
// when the balance moves. The usual share of the balance (5% per investment, 20% a day) is advice next to the slider.
const pctOfVault = v => vaultFor() ? ` (${fmt(v / vaultFor() * 100, 1)}% of your vault)` : "";
const amountRange = (usual, floor) => () => [10, Math.max(floor, Math.ceil(vaultFor() * usual / 10) * 10), 10];
const LIMIT_SLIDERS = [
  { key: "buyAmount", name: "Amount per investment", term: "trade size", show: v => `${v} mUSDC`, range: () => [10, 1000, 10],
    explain: (_, v) => `How much is invested <b>each time</b> both checks pass: <b>${v} mUSDC</b>${pctOfVault(v)}.` },
  { key: "maxPerTrade", name: "Max per investment", term: "max per trade", show: v => `${v} mUSDC`, range: amountRange(0.05, 1000),
    explain: (_, v) => `No single investment can be bigger than <b>${v} mUSDC</b>${pctOfVault(v)}. We suggest at most 5% of your vault${vaultFor() ? ` (${fmt(vaultFor() * 0.05, 0)} mUSDC)` : ""}.` },
  { key: "dailyLimit", name: "Max per day", term: "daily limit", show: v => `${v} mUSDC`, range: amountRange(0.2, 2000),
    explain: (_, v) => `All investments together can't exceed <b>${v} mUSDC</b> per UTC day${pctOfVault(v)}. We suggest at most 20% of your vault${vaultFor() ? ` (${fmt(vaultFor() * 0.2, 0)} mUSDC)` : ""}.` },
  { key: "cooldownHours", name: "Pause between investments", term: "cooldown", show: v => v < 1 ? `${Math.round(v * 60)} min` : `${+v.toFixed(2)} h`,
    range: () => demoTimings() ? [0, 2, 1 / 60] : [24, 72, 1],
    explain: (_, v) => demoTimings()
      ? `After an investment in an asset, the vault waits <b>${Math.round(v * 60)} minutes</b> before it buys that asset again. This deployment uses demo timings, so minutes instead of hours.`
      : `After an investment, the vault waits <b>${v} hours</b> before the next one. Default 24 h; you can only make it longer.` },
];
const SLIDER_BY_KEY = Object.fromEntries([...ASSET_SLIDERS, SHARE_SLIDER, ...LIMIT_SLIDERS].map(s => [s.key, s]));

// The rule being edited. Every value remembers whether the user confirmed it.
const draft = { assets: [], accounts: [], current: null, perAsset: {}, limits: {} };

function defaultFor(asset, key) {
  if (key === "share") {
    const base = Math.floor(100 / draft.assets.length / 5) * 5;
    return base + (asset === draft.assets[0] ? 100 - base * draft.assets.length : 0);
  }
  if (key === "stopLoss") return Math.min(SELL_DEFAULTS.stopLoss, prof(asset).stopLoss);
  // Demo deployments sell a stagnant position after 10 minutes, as shared/asset-profiles.json's demoOverrides do
  if (key === "stagnationHours" && prof(asset).demo) return 10 / 60;
  if (key in SELL_DEFAULTS) return SELL_DEFAULTS[key];
  // Demo deployments: the spec's stage timings, 2 min -> 10 min, within the profile
  if (key === "maxWindow" && prof(asset).demo) return Math.min(prof(asset).maxWindow, DEMO_TIMING.maxWindow);
  return prof(asset)[key];
}
// New rules start from the usual share of the vault: 5% per investment, 20% a day (rounded to 10 mUSDC)
function limitDefault(key) {
  const balance = vaultFor(), round10 = x => Math.max(10, Math.floor(x / 10) * 10);
  if (key === "buyAmount") return balance ? Math.min(50, round10(balance * LIMIT_DEFAULTS.maxPerTradePct / 100)) : 50;
  if (key === "maxPerTrade") return balance ? round10(balance * LIMIT_DEFAULTS.maxPerTradePct / 100) : 500;
  if (key === "dailyLimit") return balance ? round10(balance * LIMIT_DEFAULTS.dailyPct / 100) : 2000;
  if (key === "cooldownHours" && demoTimings()) return 1 / 60;
  return LIMIT_DEFAULTS[key];
}
for (const s of LIMIT_SLIDERS) draft.limits[s.key] = { value: limitDefault(s.key), confirmed: false };

// A value outside the slider's usual range (such as one read back from the chain) widens the range instead of being
// clamped: a clamp would silently change a saved rule on the next save. The vault's checks still catch a value the
// profile doesn't allow, in validateRule.
function sliderHtml(scope, s, entry, asset) {
  let [min, max, step] = s.range(asset);
  const v = Number(entry.value);
  if (v < min) min = v;
  if (v > max) max = v;
  const p = max > min ? (v - min) / (max - min) * 100 : 100;
  const note = asset && scope !== "limits" ? limitNote(asset, s.key) : "";
  return `<div class="slider ${entry.confirmed ? "" : "unconfirmed"}" data-scope="${scope}" data-key="${s.key}">
    <div class="slider-top"><div><div class="label">${s.name}</div><div class="term">${s.term}${note ? ` · <span class="limit-note">${note}</span>` : ""}</div></div>
      <span class="value">${s.show(v)}</span>
      <button class="tick" title="confirm this value" aria-label="confirm ${s.name}">✓</button></div>
    <input type="range" min="${min}" max="${max}" step="any" data-step="${step}" value="${v}" style="--p:${p}%" aria-label="${s.name}">
    <div class="slider-explain">${s.explain(asset, v)}</div></div>`;
}

const unconfirmedCount = a => [...ASSET_SLIDERS.map(s => draft.perAsset[a][s.key]), draft.perAsset[a].share].filter(e => !e.confirmed).length;
const assetConfirmed = a => unconfirmedCount(a) === 0;

// Priority = the order of draft.assets: when a post fits several assets, the first one is served first
function renderPriority() {
  if (!draft.assets.length) { $("priorityList").innerHTML = '<p class="muted small">Pick assets above to set their order and budget.</p>'; return; }
  $("priorityList").innerHTML = draft.assets.map((a, i) => `<div class="prio-row">
      <div class="prio-head"><span class="rank">${i + 1}</span><span class="mono" style="font-weight:600">${token(a)}</span>
        <span class="muted small">${ASSETS[a].label}</span>
        <span class="prio-move"><button class="btn small" data-move="${a}" data-dir="-1" ${i ? "" : "disabled"} aria-label="move ${token(a)} up">↑</button>
        <button class="btn small" data-move="${a}" data-dir="1" ${i < draft.assets.length - 1 ? "" : "disabled"} aria-label="move ${token(a)} down">↓</button></span></div>
      ${sliderHtml(a, SHARE_SLIDER, draft.perAsset[a].share, a)}</div>`).join("") + '<div class="prio-total" id="shareTotal"></div>';
}
$("priorityList").oninput = onSliderInput;
$("priorityList").onclick = e => {
  const mv = e.target.closest("[data-move]");
  if (!mv) return onTick(e);
  const i = draft.assets.indexOf(mv.dataset.move), j = i + Number(mv.dataset.dir);
  [draft.assets[i], draft.assets[j]] = [draft.assets[j], draft.assets[i]];
  renderPriority();
  renderConditions();
  validateRule();
};

// Live mode offers only what the vault allows: assets with a profile, accounts it lets rules watch
const offeredAssets = () => isLive && live.ready ? Object.keys(ASSETS).filter(k => Chain.profiles[k]) : Object.keys(ASSETS);
const watchableHere = handle => !isLive || !live.ready || Chain.watchable.includes(handle);
function renderRuleBuilder() {
  $("accountPicker").innerHTML = ACCOUNTS.map(acc => {
    const overlap = acc.assets.filter(a => draft.assets.includes(a));
    const never = draft.assets.length && !overlap.length ? "<div class=\"never\">none of this person's assets are in your rule, so their posts can't start anything</div>" : "";
    const blocked = watchableHere(acc.handle) ? "" : "<div class=\"never\">this vault doesn't let rules watch this account</div>";
    return `<label><div><div class="name">${acc.name}</div>
      <div class="meta">@${acc.handle} · ${acc.role} · moves ${acc.assets.map(token).join(", ")}</div>${never}${blocked}</div>
      <input type="checkbox" value="${acc.handle}" ${draft.accounts.includes(acc.handle) ? "checked" : ""} ${blocked && !draft.accounts.includes(acc.handle) ? "disabled" : ""} aria-label="watch ${acc.name}"></label>`;
  }).join("");
  $("assetPicker").innerHTML = offeredAssets().map(k =>
    `<label title="${ASSETS[k].label}"><input type="checkbox" value="${k}" ${draft.assets.includes(k) ? "checked" : ""}>${token(k)}</label>`).join("");
  renderPriority();
  renderConditions();
  renderLimits();
  validateRule();
}
function renderLimits() {
  $("limits").innerHTML = LIMIT_SLIDERS.map(s => sliderHtml("limits", s, draft.limits[s.key])).join("");
}

function renderConditions() {
  const a = draft.current;
  if (!a) { $("conditions").innerHTML = '<p class="muted">Pick at least one asset in step 2 to set when the vault may invest in it.</p>'; return; }
  const switcher = draft.assets.length > 1 ? `<div class="asset-switch">${draft.assets.map(x =>
    `<button class="btn small ${x === a ? "primary" : ""} ${assetConfirmed(x) ? "" : "todo"}" data-asset="${x}">${token(x)} ${assetConfirmed(x) ? "✓" : "!"}</button>`).join("")}</div>` : "";
  $("conditions").innerHTML = `${switcher}
    <p class="muted small" style="margin-top:0">Settings for <b style="color:var(--text)">${ASSETS[a].label}</b> (${token(a)}) · trading hours ${ASSETS[a].hours}</p>
    <div class="sliders">${ASSET_SLIDERS.map(s => sliderHtml(a, s, draft.perAsset[a][s.key], a)).join("")}</div>`;
}

$("assetPicker").onchange = () => {
  const checked = [...$("assetPicker").querySelectorAll("input:checked")].map(i => i.value);
  draft.assets = [...draft.assets.filter(a => checked.includes(a)), ...checked.filter(a => !draft.assets.includes(a))];
  for (const a of draft.assets) {
    if (!draft.perAsset[a]) {
      draft.perAsset[a] = {};
      for (const s of ASSET_SLIDERS) if (s.key !== "share") draft.perAsset[a][s.key] = { value: defaultFor(a, s.key), confirmed: false };
    }
  }
  for (const a of draft.assets) draft.perAsset[a].share = { value: defaultFor(a, "share"), confirmed: false }; // reset the split
  if (!draft.assets.includes(draft.current)) draft.current = draft.assets[0] || null;
  renderRuleBuilder();
};
$("accountPicker").onchange = () => {
  draft.accounts = [...$("accountPicker").querySelectorAll("input:checked")].map(i => i.value);
  validateRule();
};

function entryFor(box) {
  const { scope, key } = box.dataset;
  return scope === "limits" ? draft.limits[key] : draft.perAsset[scope][key];
}

// Moving a slider or typing counts as confirming; the tick confirms the value as it is
function onSliderInput(e) {
  const box = e.target.closest(".slider");
  if (!box) return;
  const entry = entryFor(box);
  if (e.target.type === "range") {
    const s = SLIDER_BY_KEY[box.dataset.key], scope = box.dataset.scope;
    // step="any" keeps an off-grid saved value as it is until the user moves the slider; then it snaps to the step
    const step = Number(e.target.dataset.step) || 1, base = s.range(scope === "limits" ? null : scope)[0];
    const snapped = base + Math.round((Number(e.target.value) - base) / step) * step;
    entry.value = Math.min(+e.target.max, Math.max(+e.target.min, Number(snapped.toFixed(6))));
    box.querySelector(".value").textContent = s.show(entry.value);
    box.querySelector(".slider-explain").innerHTML = s.explain(scope === "limits" ? null : scope, entry.value);
    const min = +e.target.min, max = +e.target.max;
    e.target.style.setProperty("--p", (max > min ? (entry.value - min) / (max - min) * 100 : 100) + "%");
  }
  entry.confirmed = true;
  box.classList.remove("unconfirmed");
  validateRule();
}
function onTick(e) {
  const sw = e.target.closest(".asset-switch button");
  if (sw) { draft.current = sw.dataset.asset; renderConditions(); return; }
  if (!e.target.classList.contains("tick")) return;
  const box = e.target.closest(".slider"), entry = entryFor(box);
  entry.confirmed = !entry.confirmed;
  box.classList.toggle("unconfirmed", !entry.confirmed);
  validateRule();
}
for (const id of ["conditions", "limits"]) { $(id).oninput = onSliderInput; $(id).onclick = onTick; }
$("assetTodo").onclick = e => {
  const b = e.target.closest("[data-fill]");
  if (!b) return;
  draft.current = b.dataset.fill;
  renderConditions();
  validateRule();
  $("conditions").scrollIntoView({ behavior: "smooth", block: "start" });
};

// The draft as plain numbers in the page's units, for js/units.js
function plainDraft() {
  return {
    assets: [...draft.assets], accounts: [...draft.accounts],
    perAsset: Object.fromEntries(draft.assets.map(a => [a, Object.fromEntries([...ASSET_SLIDERS, SHARE_SLIDER].map(s => [s.key, draft.perAsset[a][s.key].value]))])),
    // The AI judges meaning itself; the topic list per asset is only a hint for it
    topics: Object.fromEntries(draft.assets.map(a => [a, draft.topics?.[a] ?? TOPICS[a] ?? []])),
    limits: Object.fromEntries(LIMIT_SLIDERS.map(s => [s.key, draft.limits[s.key].value])),
  };
}
const ruleCtx = () => ({ deployment: Chain.deployment, vaultBalance: vaultBalance(), agent: NETWORKS[Chain.chainId]?.agent,
                         profiles: Chain.profiles, watchable: Chain.watchable, handles: ACCOUNTS.map(a => a.handle) });

// The page asks no more than the vault does: equal minimum and maximum rise, and shares below 100%, are allowed, so a
// rule saved by any other tool (the agent's set-rule script, say) can always be opened and saved again
function validateRule() {
  const errors = [];
  let total = 0, confirmed = 0, shareSum = 0;
  const count = e => { total++; if (e.confirmed) confirmed++; };
  for (const a of draft.assets) {
    ASSET_SLIDERS.forEach(s => count(draft.perAsset[a][s.key]));
    count(draft.perAsset[a].share);
    const p = draft.perAsset[a];
    shareSum += p.share.value;
    if (p.minWait.value > p.maxWindow.value) errors.push(`${token(a)}: "check the price after" is after "give up after"`);
    if (p.trend.value > p.spike.value) errors.push(`${token(a)}: the minimum rise is above the maximum rise`);
  }
  shareSum = Math.round(shareSum * 100) / 100;
  LIMIT_SLIDERS.forEach(s => count(draft.limits[s.key]));
  if (!draft.accounts.length) errors.push("pick at least one person to watch");
  if (!draft.assets.length) errors.push("pick at least one asset");
  if (draft.assets.length && shareSum > 100) errors.push(`budget shares add up to ${shareSum}%, at most 100%`);
  const l = draft.limits;
  if (l.buyAmount.value > l.maxPerTrade.value) errors.push(`the amount per investment is above your max per investment (${fmt(l.maxPerTrade.value)} mUSDC)`);
  if (isLive) {
    if (!Chain.account) errors.push("log in first");
    else if (draft.assets.length && draft.accounts.length) {
      // The vault's own setRule checks, so a refusal shows here and not in the wallet
      for (const e of Units.validateRule(plainDraft(), ruleCtx())) if (!errors.includes(e)) errors.push(e);
    }
  }
  const advice = draft.assets.length ? Units.ruleAdvice(plainDraft(), { vaultBalance: vaultBalance() }) : [];
  if (draft.assets.length && shareSum < 100) advice.push(`${fmt(100 - shareSum, 0)}% of the daily limit is given to no asset, so it stays unused`);
  if (draft.loadWarning) advice.unshift(draft.loadWarning);
  $("ruleAdvice").textContent = advice.length ? `Note: ${advice.join(" · ")}.` : "";
  renderRuleImpact();

  // Name every asset that still has unconfirmed values, so none gets forgotten
  const todo = draft.assets.filter(a => !assetConfirmed(a));
  if (todo.length) errors.push(`confirm the values for ${todo.map(token).join(", ")}`);
  $("assetTodo").classList.toggle("hidden", !todo.length || draft.assets.length < 2);
  $("assetTodo").innerHTML = `Still to confirm: ${todo.map(a => `<b>${token(a)}</b> (${unconfirmedCount(a)} value${unconfirmedCount(a) > 1 ? "s" : ""})`).join(", ")}. Every asset has its own settings.<br>` +
    todo.map(a => `<button class="btn small" data-fill="${a}">Fill in ${token(a)} →</button>`).join("");
  document.querySelectorAll(".asset-switch button").forEach(b => {
    const done = assetConfirmed(b.dataset.asset);
    b.textContent = `${token(b.dataset.asset)} ${done ? "✓" : "!"}`;
    b.classList.toggle("todo", !done);
  });

  if ($("shareTotal")) $("shareTotal").innerHTML = `total <b class="mono ${shareSum === 100 ? "gain" : shareSum < 100 ? "" : "loss"}">${shareSum}%</b> of the daily limit ${shareSum === 100 ? "✓" : shareSum < 100 ? "· the rest stays unused" : "· at most 100%"}`;
  $("confirmCount").textContent = `${confirmed} of ${total} values confirmed.`;
  $("ruleErrors").textContent = errors.join(" · ");
  $("saveRuleBtn").disabled = errors.length > 0 || confirmed < total;
  renderSentence();
}

// The whole rule in one sentence (updates live while editing)
function renderSentence() {
  if (!draft.assets.length || !draft.accounts.length) {
    $("ruleSentence").textContent = "Pick who to watch and what to invest in, and your rule appears here in one sentence.";
    return;
  }
  const names = draft.accounts.map(shortName);
  const who = names.length > 1 ? names.slice(0, -1).join(", ") + " or " + names.at(-1) : names[0];
  const ranges = draft.assets.map(a => {
    const p = draft.perAsset[a];
    return `${token(a)} +${p.trend.value}% to +${p.spike.value}% between ${fmtMin(p.minWait.value)} and ${fmtMin(p.maxWindow.value)} after the post`;
  }).join("; ");
  const l = draft.limits;
  const order = draft.assets.length > 1 ? ` If a post fits several assets, they're served in this order: ${draft.assets.map(token).join(" → ")}.` : "";
  const exits = draft.assets.map(a => {
    const p = draft.perAsset[a], parts = [];
    if (p.takeProfit.value) parts.push(`at +${p.takeProfit.value}%`);
    if (p.stopLoss.value) parts.push(`at −${p.stopLoss.value}%`);
    return parts.length ? `${token(a)} ${parts.join(" or ")}` : null;
  }).filter(Boolean);
  const sells = exits.length ? ` It sells ${exits.join("; ")}.` : "";
  $("ruleSentence").innerHTML = `When <em>${esc(who)}</em> posts something the AI links to one of your assets and Pyth's price then rises (${esc(ranges)}), the vault invests <em>${fmt(l.buyAmount.value, 0)} mUSDC</em>, at most <em>${fmt(l.maxPerTrade.value, 0)} mUSDC</em> per investment and <em>${fmt(l.dailyLimit.value, 0)} mUSDC</em> a day.${esc(sells)}${esc(order)} Nothing else can move your money.`;
}

// Before saving over a rule: what the change does to open price checks and open positions (IVault.setRule)
function renderRuleImpact() {
  const s = isLive ? live.state : null;
  const openChecks = isLive ? (s?.triggers ?? []).filter(t => t.status === "open") : Mock.triggers.filter(t => t.status === "pending");
  const openPositions = openPositionsNow();
  if (!hasRule() || (!openChecks.length && !openPositions.length)) { $("ruleImpact").innerHTML = ""; return; }
  const dropped = openChecks.filter(t => !draft.assets.includes(t.asset)).map(t => token(t.asset));
  const lines = [];
  if (openChecks.length) {
    const many = openChecks.length > 1;
    lines.push(`<b>${openChecks.length} open price check${many ? "s" : ""}</b> ${many ? "keep their" : "keeps its"} first price and ${many ? "are" : "is"} judged under the new rule from the next check on: the new minimum and maximum rise, wait and window apply.` +
      (dropped.length ? ` ${[...new Set(dropped)].join(", ")} ${dropped.length > 1 ? "are" : "is"} no longer in your rule, so ${dropped.length > 1 ? "those checks" : "that check"} can't buy and will expire.` : ""));
  }
  if (openPositions.length) {
    lines.push(`<b>${openPositions.length} open position${openPositions.length > 1 ? "s keep" : " keeps"}</b> the take-profit, stop-loss and stagnation exit ${openPositions.length > 1 ? "they were" : "it was"} bought with. The new values apply to future buys only.`);
  }
  $("ruleImpact").innerHTML = `<b>If you save this change:</b><ul>${lines.map(l => `<li>${l}</li>`).join("")}</ul>`;
}

// Runs a wallet action with the button showing what is happening; restores it afterwards
async function busy(button, label, action, onError) {
  const text = button.textContent;
  button.disabled = true;
  button.textContent = label;
  try {
    await action();
  } catch (err) {
    onError(err);
  } finally {
    button.disabled = false;
    if (button.textContent === label) button.textContent = text;
  }
}

async function saveRuleLive() {
  const plain = plainDraft(), ctx = ruleCtx();
  const errors = Units.validateRule(plain, ctx);
  if (errors.length) { $("ruleErrors").textContent = errors.join(" · "); return; }
  await busy($("saveRuleBtn"), confirmLabel(), async () => {
    await Chain.send("Save rule", "vault", "setRule", Units.ruleToContract(plain, ctx));
    live.loadedRuleFor = Chain.account; // the saved rule is what the editor shows
    $("saveRuleBtn").textContent = "Saved ✓ · save changes";
    await refreshLive();
  }, err => { $("ruleErrors").textContent = failText(err); });
}

$("saveRuleBtn").onclick = () => {
  if (isLive) return saveRuleLive();
  if (!ask("Save this rule on-chain?")) return;
  const perAsset = {};
  // With the budget share: Mock checks each asset's share of the daily limit
  for (const a of draft.assets) perAsset[a] = Object.fromEntries([...ASSET_SLIDERS, SHARE_SLIDER].map(s => [s.key, draft.perAsset[a][s.key].value]));
  Mock.setRule({ // practice; live mode saves through saveRuleLive()
    assets: [...draft.assets],
    accounts: [...draft.accounts],
    // The AI judges meaning itself; it only gets the standard topic list per asset as a hint
    topics: Object.fromEntries(draft.assets.map(a => [a, TOPICS[a]])),
    perAsset,
    ...Object.fromEntries(LIMIT_SLIDERS.map(s => [s.key, draft.limits[s.key].value])),
  });
  $("saveRuleBtn").textContent = "Saved ✓ · save changes";
  renderStats();
};
$("pauseBtn").onclick = async () => {
  if (!isLive) { Mock.setPaused(!Mock.paused); renderStats(); return; }
  const pausing = !rulePaused();
  await busy($("pauseBtn"), confirmLabel(), async () => {
    await Chain.send(pausing ? "Pause rule" : "Resume rule", "vault", "setPaused", [pausing]);
    await refreshLive();
  }, err => { $("ruleErrors").textContent = failText(err); });
};

// =========================================================
// Money: deposit and withdraw, kept apart
// =========================================================
const budgetBar = (a, spent, cap) => `<div style="margin-bottom:12px"><span class="mono">${token(a)}</span> · ${fmt(spent, 0)} of ${fmt(cap, 0)} mUSDC used today
      <div class="bar" style="margin-top:6px"><div style="width:${cap ? Math.min(100, spent / cap * 100) : 0}%"></div></div></div>`;
function renderMoney() {
  $("vaultAvail").textContent = fmt(vaultBalance());
  if (isLive) {
    const s = live.state;
    $("walletUsdc").textContent = s ? fmt(s.walletUsdc) : "–";
    if (!s?.rule) { $("budgetBars").innerHTML = "Save a rule to see how much each asset may still use today."; return; }
    // The vault's budget per asset: the daily limit times the asset's share
    $("budgetBars").innerHTML = s.rule.assets.map(a =>
      budgetBar(a, s.spentToday[a] || 0, s.rule.dailyLimit * (s.assetRules[a]?.budgetShareBps ?? 0) / 10000)).join("");
    return;
  }
  const r = Mock.rule;
  if (!r) return;
  $("budgetBars").innerHTML = r.assets.map(a => {
    return budgetBar(a, Mock.spentByAsset[a] || 0, Mock.dailyCap() * r.perAsset[a].share / 100);
  }).join("");
}
// Live: a deposit needs the vault's allowance first (exactly the amount, never unlimited), so two wallet prompts
async function moneyActionLive(kind, exactUnits) {
  const input = $(kind + "Input"), error = $(kind + "Error"), status = $(kind + "Status");
  error.textContent = status.textContent = "";
  let units;
  try { units = exactUnits ?? Units.usdcToUnits(input.value.trim() || "0"); } catch { error.textContent = "Enter an amount in mUSDC."; return; }
  if (units <= 0n) { error.textContent = `${reasonText({ reason: "ZeroAmount" })}.`; return; }
  const shown = `${fmt(Units.unitsToUsdc(units))} mUSDC`;
  await busy($(kind + "Btn"), confirmLabel(), async () => {
    if (kind === "deposit") {
      const twoSteps = live.state.allowance < units;
      if (twoSteps) {
        status.textContent = `Step 1 of 2: allow the vault to take ${shown} from your wallet.`;
        await Chain.send("Approve mUSDC", "usdc", "approve", [Chain.deployment.vault, units]);
      }
      status.textContent = twoSteps ? `Step 2 of 2: deposit ${shown}.` : `Depositing ${shown}.`;
      await Chain.send("Deposit", "vault", "deposit", [units]);
      activityHint = null;
    } else {
      status.textContent = `Withdrawing ${shown}.`;
      await Chain.send("Withdraw", "vault", "withdraw", [units]);
    }
    input.value = "";
    status.textContent = `${kind === "deposit" ? "Deposited" : "Withdrew"} ${shown} ✓`;
    await refreshLive();
  }, err => { status.textContent = ""; error.textContent = failText(err); });
}

function moneyAction(kind) {
  if (isLive) return moneyActionLive(kind);
  const input = $(kind + "Input"), error = $(kind + "Error"), amount = Number(input.value);
  error.textContent = "";
  if (amount > 0 && !ask(`${kind === "deposit" ? "Deposit" : "Withdraw"} ${fmt(amount)} mUSDC?`)) return;
  try {
    kind === "deposit" ? Mock.deposit(amount) : Mock.withdraw(amount); // practice; live mode uses moneyActionLive()
    input.value = "";
    if (kind === "deposit") activityHint = null;
  } catch (err) { error.textContent = reasonText(err); }
  renderStats();
  renderLimits();
  validateRule();
}
$("depositBtn").onclick = () => moneyAction("deposit");
// MockUSDC's mint is public on purpose: it is the testnet faucet
$("faucetBtn").onclick = () => busy($("faucetBtn"), confirmLabel(), async () => {
  $("depositError").textContent = "";
  await Chain.send("Get test mUSDC", "usdc", "mint", [Chain.account, Units.usdcToUnits(10000)]);
  await refreshLive();
}, err => { $("depositError").textContent = failText(err); });
$("withdrawBtn").onclick = () => moneyAction("withdraw");
$("withdrawAllBtn").onclick = () => {
  if (!vaultBalance()) { $("withdrawError").textContent = "The vault is already empty."; return; }
  if (isLive) return moneyActionLive("withdraw", live.state.vaultBalanceUnits); // the exact balance, not a rounded number
  $("withdrawInput").value = Mock.vault;
  moneyAction("withdraw");
};

// =========================================================
// Activity
// =========================================================
const postCards = [];
let activityHint = null; // { text } or { reason, asset } from the last post or price check
let pipelineState = { step: 0, outcome: null }; // how far the newest post got

function renderPipeline() {
  const steps = ["post seen", "relevant?", "check 1 passed", "price checked", "check 2"];
  $("pipeline").innerHTML = steps.map((s, i) => {
    let cls = i < pipelineState.step ? "on" : "";
    if (i === pipelineState.step - 1 && pipelineState.outcome) cls = pipelineState.outcome;
    return `<span class="${cls}">${s}</span>`;
  }).join("<i>→</i>");
}

function addPost(post, label, cls, reason) {
  postCards.unshift(`<div class="item"><div class="meta">${clock(Date.now())} · @${esc(post.handle)}</div>
    <div>“${esc(post.text)}”</div>
    <div class="row"><span class="badge ${cls}">${esc(label)}</span></div>
    ${reason ? `<div class="reason">AI: ${esc(reason)}</div>` : ""}</div>`);
  $("feedPosts").innerHTML = postCards.join("");
}

function renderTriggers() {
  if (!Mock.triggers.length) return;
  const cls = { pending: "warn", executed: "ok", rejected: "bad", expired: "info" };
  const words = { pending: "waiting for the price", executed: "invested", rejected: "blocked", expired: "expired" };
  $("feedTriggers").innerHTML = Mock.triggers.slice().reverse().map(t => {
    const p = t.range;
    const buttons = t.status !== "pending" ? "" : `<div class="row">
      <button class="btn small primary" data-trig="${t.id}" data-elapsed="${p.minWait + 1}">Check price now</button>
      <button class="btn small" data-trig="${t.id}" data-elapsed="${p.minWait / 2}">Too early</button>
      <button class="btn small" data-trig="${t.id}" data-elapsed="${p.maxWindow + 1}">Let it expire</button></div>`;
    return `<div class="item"><div class="meta">@${esc(t.handle)} · ${token(t.asset)}</div>
      <div class="mono">${fmtPrice(t.p0)}${t.p1 ? ` → ${fmtPrice(t.p1)} <span class="${t.p1 >= t.p0 ? "up" : "down"}">(${fmtSigned((t.p1 / t.p0 - 1) * 100)}%)</span>` : ""}</div>
      <div class="reason">needs +${p.trend}% to +${p.spike}% between ${fmtMin(p.minWait)} and ${fmtMin(p.maxWindow)}</div>
      <div class="row"><span class="badge ${cls[t.status]}">${words[t.status]}</span></div>${buttons}</div>`;
  }).join("");
}

function renderResults() {
  const last = results.slice(0, 5);
  $("feedResults").innerHTML = last.length ? last.map(r => `<div class="item"><div class="meta">${clock(r.time)}</div>
    <span class="badge ${r.ok ? "ok" : "bad"}">${r.ok ? "done" : "blocked"}</span> ${esc(r.text)}</div>`).join("")
    : '<p class="muted small">Nothing yet.</p>';
}

$("feedTriggers").onclick = e => {
  if (isLive) { // anyone may expire a price check whose window has closed
    const id = e.target.closest("[data-expire]")?.dataset.expire;
    if (!id || live.expiring.has(id)) return;
    live.expiring.add(id);
    activityHint = null;
    renderLiveActivity();
    Chain.send("Expire price check", "vault", "expireTrigger", [BigInt(id)])
      .then(refreshLive, err => { activityHint = { text: `Couldn't expire price check ${id}: ${failText(err)}` }; })
      .finally(() => { live.expiring.delete(id); renderLiveActivity(); });
    return;
  }
  const id = +e.target.dataset.trig;
  if (!id) return;
  try {
    const { trigger: t, position: pos } = Mock.confirmTrigger(id, Number(e.target.dataset.elapsed));
    addResult(true, `Invested ${fmt(pos.cost)} mUSDC in ${fmt(pos.qty, 4)} ${token(t.asset)} at the verified price ${fmtPrice(t.p1)}.`);
    pipelineState = { step: 5, outcome: "okay" };
    activityHint = { text: `Both checks passed: the vault invested ${fmt(pos.cost)} mUSDC in ${token(t.asset)}. You'll find it in History.` };
  } catch (err) {
    if (err.reason === "TooEarly") activityHint = { text: "Too early: the price may only be checked after the wait in your rule. The check stays open." };
    else {
      addResult(false, `Blocked: ${reasonText(err)}.`);
      pipelineState = { step: 5, outcome: "fail" };
      activityHint = { reason: err.reason, asset: Mock.triggers.find(x => x.id === id).asset };
    }
  }
  renderTriggers(); renderPipeline(); renderStats(); renderNextStep();
};

// The agent's steps: watched account? relevant? allowed asset? then open a price check.
function handlePost(post) {
  const r = Mock.rule;
  pipelineState = { step: 1, outcome: null };
  const ignore = label => { addPost(post, "ignored: " + label, "info", post.ai.reason); activityHint = { text: `That post was ignored: ${label}. That's normal; most posts don't fit a rule.` }; renderPipeline(); renderNextStep(); };
  if (!r) return ignore("no rule saved yet");
  if (!r.accounts.includes(post.handle)) return ignore(`you don't watch ${accountOf(post.handle).name}`);
  pipelineState.step = 2;
  pipelineState.outcome = "fail";
  if (!post.ai.relevant) return ignore("it isn't about any of your assets");
  if (!r.assets.includes(post.ai.asset) || !accountOf(post.handle).assets.includes(post.ai.asset))
    return ignore(`${token(post.ai.asset)} isn't in your rule for ${shortName(post.handle)}`);
  pipelineState.outcome = null;
  pipelineState.step = 3;
  try {
    const t = Mock.openTrigger(post, post.ai.asset);
    t.range = { ...r.perAsset[t.asset] }; // the rule as it was when this check opened
    addPost(post, `relevant → price check opened (${token(t.asset)})`, "ok", `${post.ai.reason} · confidence ${post.ai.confidence}`);
    pipelineState.step = 4;
    activityHint = null;
    renderTriggers();
  } catch (err) {
    pipelineState.outcome = "fail";
    addPost(post, "relevant, but check 1 refused", "bad", post.ai.reason);
    addResult(false, `Blocked at check 1: ${reasonText(err)}.`);
    activityHint = { reason: err.reason, asset: post.ai.asset };
  }
  renderPipeline(); renderStats(); renderNextStep();
}

const newPostId = () => "18" + Date.now() + Math.floor(Math.random() * 1000);
const playExample = () => handlePost({ ...DEMO_POSTS[Mock.nextPost++ % DEMO_POSTS.length], id: newPostId() });

// One box that always says what happened and what to do next
const until = seconds => seconds <= 0 ? "now" : seconds < 120 ? `in ${seconds}s` : `in ${fmtMin(Math.round(seconds / 60))}`;

function postCardLive(post) {
  const said = agentPosts.get(post.tweetId);
  return `<div class="item"><div class="meta">${clock(post.postTime)} · @${esc(post.account || "?")} · <a href="${postUrl(post.tweetId)}" target="_blank" rel="noopener">view post ↗</a></div>
    ${said?.text ? `<div>“${esc(said.text)}”</div>` : ""}
    <div class="row">${post.checks.map(t => `<span class="badge ok">relevant → ${token(t.asset)} · P0 ${fmtPrice(t.p0)}</span>`).join(" ")}</div>
    ${post.checks.map(t => said?.verdicts?.find(v => v.asset === t.asset)).filter(Boolean).map(v => `<div class="reason">AI: ${esc(v.reason)} · confidence ${v.confidence}</div>`).join("")}</div>`;
}

function triggerCardLive(t) {
  const now = chainNowLive(), range = `needs +${Units.bpsToPct(t.thresholdBps)}% to +${Units.bpsToPct(t.spikeCapBps)}%`;
  let state, badge, button = "";
  if (t.status === "confirmed") {
    state = `${fmtPrice(t.p0)} → ${fmtPrice(t.p1)} <span class="${t.p1 >= t.p0 ? "up" : "down"}">(${fmtSigned((t.p1 / t.p0 - 1) * 100)}%)</span>`;
    badge = '<span class="badge ok">invested</span>';
  } else if (t.status === "expired") {
    state = `${fmtPrice(t.p0)} · no confirming price in time`;
    badge = '<span class="badge info">expired</span>';
  } else if (now > t.closesAt) {
    state = `${fmtPrice(t.p0)} · the window closed at ${clock(t.closesAt * 1000)}`;
    badge = '<span class="badge info">window closed</span>';
    button = live.expiring.has(t.id) ? `<div class="row"><button class="btn small" disabled>${confirmLabel()}</button></div>`
      : `<div class="row"><button class="btn small" data-expire="${esc(t.id)}">Close it (expire)</button></div>`;
  } else {
    state = `${fmtPrice(t.p0)} · ${now < t.opensAt ? `price checked from ${clock(t.opensAt * 1000)} (${until(t.opensAt - now)})` : "window open"}, until ${clock(t.closesAt * 1000)} (${until(t.closesAt - now)})`;
    badge = '<span class="badge warn">waiting for the price</span>';
  }
  return `<div class="item"><div class="meta">check ${esc(t.id)} · @${esc(t.account || "?")} · ${token(t.asset)}</div>
    <div class="mono">${state}</div><div class="reason">${range}</div><div class="row">${badge}</div>${button}</div>`;
}

function renderLiveActivity() {
  const s = live.state;
  if (!s) return;
  const triggers = s.triggers.slice().sort((a, b) => b.t0 - a.t0 || Number(b.id) - Number(a.id));
  const posts = new Map(); // one card per post, with every asset it opened a price check for
  for (const t of triggers) {
    const key = `${t.account}:${t.tweetId}`;
    if (!posts.has(key)) posts.set(key, { ...t, checks: [] });
    posts.get(key).checks.push(t);
  }
  $("feedPosts").innerHTML = posts.size ? [...posts.values()].map(postCardLive).join("")
    : '<p class="muted small">No post has opened a price check yet. The agent reads every new post from the accounts you watch.</p>';
  $("feedTriggers").innerHTML = triggers.length ? triggers.map(triggerCardLive).join("") : '<p class="muted small">Nothing yet.</p>';

  const items = [];
  for (const t of triggers) {
    if (t.status === "confirmed") items.push({ time: t.t1, ok: true, text: `Invested ${fmt(t.quoteIn)} mUSDC in ${fmt(t.assetOut, 4)} ${token(t.asset)} at the verified price ${fmtPrice(t.p1)}.` });
    if (t.status === "expired") items.push({ time: t.expiredAt ?? t.closesAt, ok: false, text: `The ${token(t.asset)} price check expired; nothing was invested.` });
  }
  for (const p of s.positions) if (!p.isOpen && p.soldAt) {
    items.push({ time: p.soldAt, ok: true, text: `Sold ${fmt(p.amount, 4)} ${token(p.asset)} at ${fmtPrice(p.exit)} for ${fmt(p.proceeds)} mUSDC (${SELL_WORDS[p.sellReason]}).` });
  }
  items.sort((a, b) => b.time - a.time);
  $("feedResults").innerHTML = items.length ? items.slice(0, 5).map(r => `<div class="item"><div class="meta">${clock(r.time * 1000)}</div>
    <span class="badge ${r.ok ? "ok" : "info"}">${r.ok ? "done" : "expired"}</span> ${esc(r.text)}</div>`).join("") : '<p class="muted small">Nothing yet.</p>';

  const newest = triggers[0];
  pipelineState = !newest ? { step: 0, outcome: null }
    : newest.status === "confirmed" ? { step: 5, outcome: "okay" }
    : newest.status === "expired" ? { step: 5, outcome: "fail" } : { step: 4, outcome: null };
  renderPipeline();
  renderNextStep();
}

function renderNextStepLive() {
  const s = live.state, network = NETWORKS[Chain.chainId];
  const wireDesk = network?.agentApi ? `<a class="btn" href="${esc(network.agentApi)}" target="_blank" rel="noopener">Open the agent's Wire Desk</a>` : "";
  const open = (s?.triggers ?? []).filter(t => t.status === "open").sort((a, b) => b.t0 - a.t0)[0];
  let text, buttons = wireDesk;
  if (!Chain.account) {
    text = "<b>Log in</b> to see your vault, your rule and what the agent did for you.";
    buttons = `<button class="btn primary" data-next="connect">Log in</button>`;
  } else if (!s?.rule) {
    text = "<b>First, save your rule</b> in the Your rule tab. Without a rule the vault invests in nothing.";
    buttons = `<button class="btn primary" data-next="rule">Go to Your rule</button>`;
  } else if (!s.vaultBalance && !s.positions.some(p => p.isOpen)) {
    text = "<b>Next, deposit money</b> in the Money tab. The vault can only invest what you put in.";
    buttons = `<button class="btn primary" data-next="money">Go to Money</button>`;
  } else if (s.paused) {
    text = "<b>Your rule is paused.</b> The agent's posts can't open price checks and nothing new is invested until you resume it.";
    buttons = `<button class="btn primary" data-next="rule">Go to Your rule</button>`;
  } else if (activityHint?.text) {
    text = esc(activityHint.text);
  } else if (open) {
    const now = chainNowLive();
    text = `<b>Check 1 passed</b> for ${token(open.asset)} after @${esc(open.account || "?")}'s post. <b>Next:</b> the agent brings a signed price, and the vault invests only if it rose +${Units.bpsToPct(open.thresholdBps)}% to +${Units.bpsToPct(open.spikeCapBps)}% ` +
      (now < open.opensAt ? `from ${clock(open.opensAt * 1000)} (${until(open.opensAt - now)})` : "now") + `, until ${clock(open.closesAt * 1000)}.`;
  } else {
    const watched = s.rule.watched.map(h => "@" + h).join(", ");
    text = `<b>Waiting for posts</b> from ${esc(watched)}. The agent reads each new one; when it's about one of your assets, a price check opens here.`;
  }
  $("nextStep").innerHTML = `<div class="step-text">${text}</div><div class="buttons">${buttons}</div>`;
}

// The agent's explanation log: its reading of each post, shown beside the post. Optional, and quiet when the agent's
// console can't be reached.
const agentPosts = new Map(); // tweet id -> { text, verdicts }
function followAgentConsole() {
  const base = NETWORKS[Chain.chainId]?.agentApi;
  if (!base || typeof EventSource === "undefined") return;
  const take = event => {
    if (event.kind === "post.seen") agentPosts.set(event.postId, { ...agentPosts.get(event.postId), text: event.text });
    if (event.kind === "post.classified") agentPosts.set(event.postId, { ...agentPosts.get(event.postId), verdicts: event.results });
  };
  fetch(`${base}/api/state`).then(r => r.json()).then(state => {
    live.priceUpdates = state.priceUpdates === true;
    state.events.forEach(take);
    renderLiveFeeds();
    let opened = false;
    const stream = new EventSource(`${base}/api/stream?since=${state.events.at(-1)?.seq ?? 0}`);
    stream.addEventListener("open", () => { opened = true; });
    stream.addEventListener("agent-event", message => { take(JSON.parse(message.data)); renderLiveFeeds(); });
    stream.addEventListener("error", () => { if (!opened) stream.close(); });
  }).catch(() => { /* no agent console: the posts show without the AI's reasons */ });
}

function renderNextStep() {
  if (isLive) return renderNextStepLive();
  const pending = Mock.triggers.filter(t => t.status === "pending").at(-1);
  const play = (primary = true) => `<button class="btn ${primary ? "primary" : ""}" data-next="play">Play an example post</button>`;
  let text, buttons;
  if (!Mock.rule) {
    text = "<b>First, save your rule</b> in the Your rule tab. Without a rule every post is ignored.";
    buttons = `<button class="btn primary" data-next="rule">Go to Your rule</button>`;
  } else if (!Mock.vault && !Mock.positions.some(p => p.open)) {
    text = "<b>Next, deposit money</b> in the Money tab. The vault can only invest what you put in.";
    buttons = `<button class="btn primary" data-next="money">Go to Money</button>`;
  } else if (pending) {
    text = `<b>Check 1 passed</b> for ${token(pending.asset)} after @${esc(pending.handle)}'s post. <b>Next:</b> the contract checks whether the signed price rose by +${pending.range.trend}% to +${pending.range.spike}%.`;
    buttons = `<button class="btn primary" data-next="check" data-trig="${pending.id}" data-elapsed="${pending.range.minWait + 1}">Check the price now</button>${play(false)}`;
  } else if (activityHint?.reason === "MarketClosed") {
    text = `<b>The ${token(activityHint.asset)} market is closed right now</b> (it only trades ${ASSETS[activityHint.asset].hours}), so check 1 was refused. Tick <b>pretend markets are open</b> above and play another post.`;
    buttons = play();
  } else if (activityHint?.reason === "CooldownActive") {
    text = `<b>Blocked by your pause between investments</b> (${Mock.rule.cooldownHours} h). That's your safety limit working: only one investment per pause.`;
    buttons = play();
  } else if (activityHint?.reason) {
    text = `<b>Blocked:</b> ${esc(reasonText({ reason: activityHint.reason }))}. No money moved. Play another post to try again.`;
    buttons = play();
  } else if (activityHint) {
    text = esc(activityHint.text);
    buttons = play();
  } else {
    text = "<b>Start here:</b> play an example post and follow it through both checks.";
    buttons = play();
  }
  $("nextStep").innerHTML = `<div class="step-text">${text}</div><div class="buttons">${buttons}</div>`;
}
$("nextStep").onclick = e => {
  const b = e.target.closest("[data-next]");
  if (!b) return;
  if (b.dataset.next === "connect") openLogin();
  else if (b.dataset.next === "play") playExample();
  else if (b.dataset.next === "check") $("feedTriggers").onclick({ target: b });
  else showTab(b.dataset.next);
};
$("forceOpen").onchange = e => { Mock.forceMarketOpen = e.target.checked; activityHint = null; renderNextStep(); };
Mock.forceMarketOpen = $("forceOpen").checked; // on by default in practice mode, so weekend demos don't stall

// =========================================================
// History
// =========================================================
// Live: the chain's positions in the shape this tab draws. An open position is valued at the last price the vault
// verified for its asset, labelled with its time; the page never makes a price up.
const SELL_WORDS = { Manual: "sold by hand", TakeProfit: "take profit", Stagnation: "stagnation exit", StopLoss: "stop-loss" };
const livePositionView = p => ({
  id: Number(p.id), asset: p.asset, qty: p.amount, entry: p.entryPrice, cost: p.cost, open: p.isOpen,
  openedAt: p.openedAt * 1000, exit: p.exit, proceeds: p.proceeds, soldAt: p.soldAt ? p.soldAt * 1000 : null,
  sellReason: p.sellReason ? SELL_WORDS[p.sellReason] : null, live: p,
  trigger: p.trigger ? { handle: p.trigger.account, tweetId: p.trigger.tweetId, t0: p.trigger.postTime, p0: p.trigger.p0,
                         elapsedMin: (p.trigger.t1 - p.trigger.t0) / 60, range: { trend: Units.bpsToPct(p.trigger.thresholdBps),
                         spike: Units.bpsToPct(p.trigger.spikeCapBps) } } : null,
});
const positionsNow = () => isLive ? (live.state?.positions ?? []).map(livePositionView) : Mock.positions;
const currentPrice = p => p.open ? (isLive ? (lastVerified(p.asset)?.price ?? p.entry) : Mock.prices[p.asset]) : p.exit;
const gainOf = p => (p.open ? p.qty * currentPrice(p) : p.proceeds) - p.cost;
const postUrl = id => `https://x.com/i/status/${encodeURIComponent(id)}`;
let openDetail = null;

function ringSvg(gains, losses) {
  const total = gains + losses, r = 40, c = 2 * Math.PI * r, g = total ? gains / total * c : 0;
  return `<svg width="104" height="104" viewBox="0 0 104 104" role="img" aria-label="${gains} gains, ${losses} losses">
    <circle cx="52" cy="52" r="${r}" fill="none" stroke="${total ? "var(--bad)" : "var(--border)"}" stroke-width="11"/>
    <circle cx="52" cy="52" r="${r}" fill="none" stroke="var(--ok)" stroke-width="11" stroke-dasharray="${g} ${c}" transform="rotate(-90 52 52)"/>
  </svg>`;
}

function renderGlance() {
  const all = positionsNow(), closed = all.filter(p => !p.open), enough = closed.length >= 3;
  const gains = closed.filter(p => gainOf(p) >= 0).length;
  const invested = all.reduce((t, p) => t + p.cost, 0), result = all.reduce((t, p) => t + gainOf(p), 0);
  const sorted = closed.slice().sort((a, b) => gainOf(b) - gainOf(a)), best = sorted[0], worst = sorted.at(-1);
  const byAsset = {};
  for (const p of all) byAsset[p.asset] = (byAsset[p.asset] || 0) + gainOf(p);
  const maxAbs = Math.max(1, ...Object.values(byAsset).map(Math.abs));
  const bars = Object.entries(byAsset).map(([a, v]) => {
    const w = Math.abs(v) / maxAbs * 50;
    return `<div class="asset-bar"><span>${token(a)}</span><div class="track"><div class="fill" style="${v >= 0 ? `left:50%;width:${w}%;background:var(--ok)` : `right:50%;width:${w}%;background:var(--bad)`}"></div></div>
      <span class="${v >= 0 ? "gain" : "loss"}" style="text-align:right">${fmtSigned(v)}</span></div>`;
  }).join("") || '<span class="muted small">No investments yet.</span>';
  const link = p => p ? `<button class="link small mono" data-open="${p.id}">${token(p.asset)} <span class="${gainOf(p) >= 0 ? "gain" : "loss"}">${fmtSigned(gainOf(p))}</span></button>` : "–";

  $("glance").innerHTML = `
    <div class="card"><div class="eyebrow">gain / loss ratio</div>
      <div class="ring-wrap" style="margin-top:12px">${ringSvg(enough ? gains : 0, enough ? closed.length - gains : 0)}
        <div>${enough ? `<div class="kpi">${gains} of ${closed.length}</div><div class="muted small">ended with a gain</div>`
                      : '<div>Not enough history yet</div><div class="muted small">shown after 3 closed investments</div>'}</div></div></div>
    <div class="card"><div class="eyebrow">total result</div>
      <div class="kpi ${result >= 0 ? "gain" : "loss"}" style="margin-top:8px">${fmtSigned(result)}</div>
      <div class="muted small mono">mUSDC${enough && invested ? ` · ${fmtSigned(result / invested * 100)}%` : ""}</div>
      <div class="eyebrow" style="margin-top:18px">invested so far</div><div class="kpi" style="margin-top:6px">${fmt(invested)}</div><div class="muted small mono">mUSDC</div></div>
    <div class="card"><div class="eyebrow">best and worst</div>
      <div style="margin:8px 0 16px">best ${link(best)} · worst ${link(best === worst ? null : worst)}</div>
      <div class="eyebrow">result by asset</div><div class="asset-bars" style="margin:10px 0 16px">${bars}</div>
      <div class="eyebrow">${isLive ? "price checks that expired" : "blocked by the contract"} <b class="mono" style="color:var(--text);font-size:1rem;margin-left:6px">${isLive ? (live.state?.triggers ?? []).filter(t => t.status === "expired").length : results.filter(r => !r.ok).length}</b></div></div>`;
}

function storyOfLive(p) {
  const t = p.trigger, said = t && agentPosts.get(t.tweetId);
  let s = "";
  if (t) {
    const who = t.handle ? `@${esc(t.handle)}` : "a watched account", move = (p.entry / t.p0 - 1) * 100;
    s = `On ${dateTime(t.t0)}, ${who} posted${said?.text ? ` “${esc(said.text)}”` : ""} (<a href="${postUrl(t.tweetId)}" target="_blank" rel="noopener">view post</a>). ` +
      `The AI linked it to ${assetName(p.asset)}, and the vault took the signed price ${fmtPrice(t.p0)}. ` +
      `${fmtMin(Math.round(t.elapsedMin))} later the signed price was ${fmtPrice(p.entry)} (${fmtSigned(move)}%), inside your +${t.range.trend}% to +${t.range.spike}% range, so `;
  }
  s += `the vault invested ${fmt(p.cost)} mUSDC in ${fmt(p.qty, 4)} ${token(p.asset)}.`;
  if (!p.open) s += ` It was sold (${esc(p.sellReason)}) at ${fmtPrice(p.exit)} for ${fmt(p.proceeds)} mUSDC: ${gainOf(p) >= 0 ? "a gain" : "a loss"} of ${fmt(Math.abs(gainOf(p)))} mUSDC.`;
  else s += ` Its value uses the last price the vault verified, ${fmtPrice(currentPrice(p))} (${verifiedAgo(p.asset)}).`;
  return s;
}

const txLink = (label, hash) => {
  if (!hash) return "";
  const url = Chain.explorerTx(hash);
  return `<div>${label}: ${url ? `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(hash)}</a>` : esc(hash)}</div>`;
};
// Selling by hand in two steps: get a fresh Pyth update, let the vault check it and show its price and the mUSDC it
// pays, then sell with that update and Pyth's fee. The state lives outside the table, which redraws on every poll.
const selling = { positionId: null, stage: null, quote: null, error: "" };
// A quote older than this is fetched again before selling: the vault refuses a price older than the profile's
// maxPriceAge (5 minutes), and the wallet may sit open for a while
const QUOTE_MAX_AGE_SEC = 120;
const exitsLine = p => {
  const e = p.live?.exits;
  if (!e) return "";
  const parts = [];
  if (e.takeProfitBps) parts.push(`take profit at +${Units.bpsToPct(e.takeProfitBps)}% (${fmtPrice(p.entry * (1 + e.takeProfitBps / 10000))})`);
  if (e.stopLossBps) parts.push(`stop-loss at −${Units.bpsToPct(e.stopLossBps)}% (${fmtPrice(p.entry * (1 - e.stopLossBps / 10000))})`);
  if (e.stagnationDelay) parts.push(`stagnation exit after ${fmtMin(Math.round(e.stagnationDelay / 60))} within ±${Units.bpsToPct(e.stagnationBandBps)}%`);
  return parts.length ? `<p class="muted small">Exits it was bought with (a later rule change doesn't move them): ${parts.join(" · ")}. Anyone may sell at these, so the agent's keeper does.</p>`
    : '<p class="muted small">It was bought with no automatic exits: only you can sell it.</p>';
};
function sellControlsLive(p) {
  if (!p.open) return "";
  if (!sellEndpointReady()) {
    return `${exitsLine(p)}<div class="buttons" style="margin-top:14px"><button class="btn small" disabled>Sell now</button></div>
      <p class="muted small">Selling by hand needs a fresh Pyth price, which this page gets from the agent's API, and this network has none configured.</p>`;
  }
  const s = selling.positionId === p.id ? selling : {};
  if (s.stage === "quoted" || s.stage === "sending") {
    const q = s.quote, sending = s.stage === "sending" ? "disabled" : "";
    return `${exitsLine(p)}<div class="sell-quote">The vault checked Pyth's price <b class="mono">${fmtPrice(q.price)}</b>, published ${clock(q.priceTime * 1000)}:
      you get <b>${fmt(q.proceeds)} mUSDC</b> back, ${fmtSigned(q.proceeds - p.cost)} on what you invested. Pyth's fee: ${q.fee} wei of ETH (anything extra comes back).
      <div class="buttons" style="margin-top:10px"><button class="btn small primary" data-sell-confirm="${p.id}" ${sending}>${sending ? confirmLabel() : "Sell at this price"}</button>
      <button class="btn small" data-sell-cancel="${p.id}" ${sending}>Cancel</button></div></div>`;
  }
  const fetching = s.stage === "fetching";
  return `${exitsLine(p)}<div class="buttons" style="margin-top:14px"><button class="btn small primary" data-sell="${p.id}" ${fetching ? "disabled" : ""}>${fetching ? "Getting a fresh price…" : "Sell now"}</button></div>
    ${s.error ? `<div class="error">${esc(s.error)}</div>` : ""}`;
}

// A fresh Pyth update for the position's asset, checked by the vault itself: its price and what the DEX pays for it
async function sellQuote(p) {
  const { updates } = await Chain.fetchPriceUpdate(p.asset);
  const checked = await Chain.checkPrice(p.asset, updates);
  const units = Units.sellQuote(p.live.amountUnits, checked.priceWei, Chain.tokenDecimals[p.asset] ?? 18);
  return { updates, ...checked, proceeds: Units.unitsToUsdc(units), fetchedAt: Date.now() };
}

const sellFailText = err => err instanceof AgentError ? `Couldn't get a fresh price from the agent: ${err.message}.`
  : err instanceof Revert && err.reason === "PriceTooOld" ? `The vault refused the price: ${reasonText(err)}. A stock or oil position can only be sold while its market is open.`
  : `Sell refused: ${failText(err)}`;

async function quoteSell(id) {
  const p = positionsNow().find(x => x.id === id);
  if (!p) return;
  Object.assign(selling, { positionId: id, stage: "fetching", quote: null, error: "" });
  renderInvestments();
  try {
    selling.quote = await sellQuote(p);
    selling.stage = "quoted";
  } catch (err) {
    Object.assign(selling, { stage: null, error: sellFailText(err) });
  }
  renderInvestments();
}

async function confirmSell(id) {
  const p = positionsNow().find(x => x.id === id);
  selling.stage = "sending";
  renderInvestments();
  try {
    // A quote that sat on screen may have gone stale for the vault: fetch a new one rather than send a refusal
    if ((Date.now() - selling.quote.fetchedAt) / 1000 > QUOTE_MAX_AGE_SEC) selling.quote = await sellQuote(p);
    const q = selling.quote;
    await Chain.send("Sell", "vault", "sell", [BigInt(id), SELL_REASON.indexOf("Manual"), q.updates], { value: q.fee });
    Object.assign(selling, { positionId: null, stage: null, quote: null, error: "" });
    await refreshLive();
  } catch (err) {
    Object.assign(selling, { stage: null, quote: null, error: sellFailText(err) });
  }
  renderInvestments();
}

function detailHtmlLive(p) {
  const t = p.live.trigger, profile = Chain.profiles[p.asset] || {};
  const sell = sellControlsLive(p);
  return `<tr class="detail"><td colspan="9">
    <p class="story">${storyOfLive(p)}</p>
    <ul class="steps">
      ${t ? `<li>${clock(t.postTime)} · post ${esc(t.tweetId)} from @${esc(t.account || "?")} opened price check ${esc(t.id)}</li>
      <li>Pyth price ${fmtPrice(t.p0)}, published ${clock(t.t0 * 1000)}: the first after the post</li>
      <li>Pyth price ${fmtPrice(p.entry)} checked by the vault: signatures, feed, freshness, confidence, range and limits all passed</li>` : ""}
      <li>${clock(p.openedAt)} · swapped ${fmt(p.cost)} mUSDC for ${fmt(p.qty, 4)} ${token(p.asset)}</li>
      ${p.open ? "" : `<li>${clock(p.soldAt)} · ${esc(p.sellReason)} at ${fmtPrice(p.exit)}</li>`}
    </ul>
    <div class="proof">proof · Pyth feed ${esc(profile.priceId || "?")}
      ${txLink("price check opened", t?.openTx)}${txLink("bought", t?.confirmTx)}${txLink("sold", p.live.sellTx)}</div>
    ${sell}
  </td></tr>`;
}

function storyOf(p) {
  if (isLive) return storyOfLive(p);
  const t = p.trigger, acc = accountOf(t.handle), rule = t.range, move = (p.entry / t.p0 - 1) * 100;
  let s = `On ${dateTime(t.t0)}, ${acc.name} posted “${esc(t.text)}”. Your rule links ${shortName(t.handle)} to ${assetName(p.asset)}. ` +
    `The signed price was ${fmtPrice(t.p0)}. ${fmtMin(Math.round(t.elapsedMin))} later it was ${fmtPrice(p.entry)} (${fmtSigned(move)}%), inside your +${rule.trend}% to +${rule.spike}% range, ` +
    `so the vault invested ${fmt(p.cost)} mUSDC in ${fmt(p.qty, 4)} ${token(p.asset)}.`;
  if (!p.open) s += ` It was sold at ${fmtPrice(p.exit)} for ${fmt(p.proceeds)} mUSDC: ${gainOf(p) >= 0 ? "a gain" : "a loss"} of ${fmt(Math.abs(gainOf(p)))} mUSDC.`;
  return s;
}

function detailHtml(p) {
  if (isLive) return detailHtmlLive(p);
  const t = p.trigger;
  return `<tr class="detail"><td colspan="9">
    <p class="story">${storyOf(p)}</p>
    <ul class="steps">
      <li>${clock(t.t0)} · post from @${esc(t.handle)} judged relevant by the AI</li>
      <li>price check opened with the signed price ${fmtPrice(t.p0)}</li>
      <li>signed price ${fmtPrice(p.entry)} checked by the contract: signer, request, freshness, range and limits all passed</li>
      <li>${clock(p.openedAt)} · swapped ${fmt(p.cost)} mUSDC for ${fmt(p.qty, 4)} ${token(p.asset)}</li>
      ${p.open ? "" : `<li>${clock(p.soldAt)} · sold at ${fmtPrice(p.exit)}</li>`}
    </ul>
    <div class="proof">proof · signer ${EXPECTED_AIRNODE} · request nodary/${p.asset}-USD · transaction link appears here once the contract is live</div>
    ${p.open ? `<div class="buttons" style="margin-top:14px"><button class="btn small primary" data-sell="${p.id}">Sell now at a fresh signed price</button></div>` : ""}
  </td></tr>`;
}

// Who started an investment: the post's account and its text (live: from the agent's log, else a link to the post)
function startedBy(p) {
  const t = p.trigger;
  if (!t) return '<span class="muted">unknown post</span>';
  if (!isLive) return `@${esc(t.handle)} · “${esc(t.text.slice(0, 40))}${t.text.length > 40 ? "…" : ""}”`;
  const text = agentPosts.get(t.tweetId)?.text;
  return `@${esc(t.handle || "?")} · ${text ? `“${esc(text.slice(0, 40))}${text.length > 40 ? "…" : ""}”` : `<a href="${postUrl(t.tweetId)}" target="_blank" rel="noopener">post ↗</a>`}`;
}

function renderInvestments() {
  const fa = $("fAsset").value, fo = $("fOutcome").value, fs = $("fStatus").value;
  const all = positionsNow();
  const used = [...new Set(all.map(p => p.asset))];
  if ($("fAsset").options.length - 1 !== used.length)
    $("fAsset").innerHTML = '<option value="">every asset</option>' + used.map(a => `<option value="${a}" ${a === fa ? "selected" : ""}>${token(a)}</option>`).join("");
  if (!all.length) { $("investments").innerHTML = '<p class="muted">Nothing invested yet. Every investment the vault makes appears here.</p>'; return; }
  const rows = all.slice().reverse().filter(p =>
    (!fa || p.asset === fa) && (!fo || (fo === "gain") === (gainOf(p) >= 0)) && (!fs || (fs === "open") === p.open));
  if (!rows.length) { $("investments").innerHTML = '<p class="muted">No investment matches these filters.</p>'; return; }
  const body = rows.map(p => {
    const g = gainOf(p), pct = g / p.cost * 100;
    return `<tr class="inv" data-row="${p.id}"><td>${dateTime(p.openedAt)}</td><td class="mono">${token(p.asset)}</td>
      <td>${startedBy(p)}</td>
      <td class="num mono">${fmt(p.cost)}</td><td class="num mono">${fmtPrice(p.entry)}</td>
      <td class="num mono">${fmtPrice(currentPrice(p))}${p.open ? (isLive ? ` <span class="muted small">verified ${verifiedAgo(p.asset)}</span>` : " now") : ""}</td>
      <td class="num mono ${g >= 0 ? "gain" : "loss"}">${fmtSigned(g)} (${fmtSigned(pct)}%)</td>
      <td><span class="badge ${p.open ? "info" : g >= 0 ? "ok" : "bad"}">${p.open ? "still open" : g >= 0 ? "gain" : "loss"}</span></td>
      <td>${p.open ? "open" : p.sellReason}</td></tr>` + (openDetail === p.id ? detailHtml(p) : "");
  }).join("");
  const invested = rows.reduce((t, p) => t + p.cost, 0), result = rows.reduce((t, p) => t + gainOf(p), 0);
  $("investments").innerHTML = `<div class="table-wrap"><table>
    <tr><th>date</th><th>asset</th><th>started by</th><th class="num">invested</th><th class="num">bought at</th><th class="num">now / sold at</th><th class="num">gain / loss</th><th>outcome</th><th>status</th></tr>
    ${body}
    <tr class="totals"><td colspan="3">total (${rows.length})</td><td class="num mono">${fmt(invested)}</td><td></td><td></td>
      <td class="num mono ${result >= 0 ? "gain" : "loss"}">${fmtSigned(result)}</td><td></td><td></td></tr>
  </table></div><p class="muted small">Click a row for the whole story and the proof. Amounts in mUSDC.</p>`;
}

function renderBlocked() {
  if (isLive) { // a reverted call leaves no record on-chain; expired checks do
    const expired = (live.state?.triggers ?? []).filter(t => t.status === "expired").sort((a, b) => (b.expiredAt ?? 0) - (a.expiredAt ?? 0));
    $("blockedList").innerHTML = (expired.length ? expired.map(t => `<div class="item"><div class="meta">${t.expiredAt ? clock(t.expiredAt * 1000) : ""}</div>
      Price check ${esc(t.id)} for ${token(t.asset)} expired: the signed price didn't confirm +${Units.bpsToPct(t.thresholdBps)}% in time. Nothing was invested.</div>`).join("")
      : '<p class="muted small">No price check has expired.</p>') +
      `<p class="muted small">Refused transactions leave no record on-chain; the agent's <a href="${esc(NETWORKS[Chain.chainId]?.agentApi || "#")}" target="_blank" rel="noopener">Wire Desk</a> lists every refusal with its reason.</p>`;
    return;
  }
  const blocked = results.filter(r => !r.ok);
  $("blockedList").innerHTML = blocked.length ? blocked.map(r => `<div class="item"><div class="meta">${clock(r.time)}</div>${esc(r.text)}</div>`).join("")
    : '<p class="muted small">Nothing blocked yet.</p>';
}
function renderHistory() { renderGlance(); renderInvestments(); renderBlocked(); }

for (const id of ["fAsset", "fOutcome", "fStatus"]) $(id).onchange = renderInvestments;
$("tab-history").onclick = e => {
  const sell = e.target.closest("[data-sell]"), open = e.target.closest("[data-open]"), row = e.target.closest("tr.inv");
  if (isLive && (sell || e.target.closest("[data-sell-confirm], [data-sell-cancel]"))) {
    const step = e.target.closest("[data-sell-confirm], [data-sell-cancel]");
    if (sell) quoteSell(+sell.dataset.sell);
    else if (step.dataset.sellConfirm) confirmSell(+step.dataset.sellConfirm);
    else { Object.assign(selling, { positionId: null, stage: null, quote: null, error: "" }); renderInvestments(); }
    return;
  }
  if (sell) {
    if (!ask("Sell this investment at a fresh signed price?")) return;
    try {
      const p = Mock.sell(+sell.dataset.sell);
      addResult(true, `Sold ${fmt(p.qty, 4)} ${token(p.asset)} at ${fmtPrice(p.exit)} for ${fmt(p.proceeds)} mUSDC.`);
    } catch (err) { addResult(false, `Sell blocked: ${reasonText(err)}.`); }
    renderStats(); renderHistory();
  } else if (open) { openDetail = +open.dataset.open; renderInvestments(); $("investments").scrollIntoView({ behavior: "smooth" }); }
  else if (row) { openDetail = openDetail === +row.dataset.row ? null : +row.dataset.row; renderInvestments(); }
};

// =========================================================
// Tamper test (for judges, reached from the footer)
// =========================================================
const HIGHLIGHT = { edited: "price", stale: "timestamp", wrongRequest: "requestHash", wrongSigner: "signature" };
let firstTamper = true;
function showResponse(r, kind) {
  // A real response holds its price inside the signed data
  const field = isLive && kind === "edited" ? "data" : HIGHLIGHT[kind];
  $("tamperJson").innerHTML = esc(JSON.stringify(r, null, 2)).split("\n").map(l =>
    field && l.includes(`&quot;${field}&quot;`) ? `<span class="edited">${l}</span>` : l).join("\n");
}
function addTamperResult(html) {
  if (firstTamper) { $("tamperResults").innerHTML = ""; firstTamper = false; }
  $("tamperResults").insertAdjacentHTML("afterbegin", `<div class="item"><div class="meta">${clock(Date.now())}</div>${html}</div>`);
}
function submitResponse(r, label) {
  try {
    const price = Mock.verify(r); // the practice model; live mode asks the vault instead
    addTamperResult(`<span class="badge ok">accepted</span> ${esc(label)}: the verified ETH/USD price ${fmtPrice(price)} was used.`);
  } catch (err) {
    addTamperResult(`<span class="badge bad">blocked</span> ${esc(label)}: ${esc(reasonText(err))}.`);
  }
}
// Only a revert is the vault saying no; anything else, such as an RPC that didn't answer, says nothing about the response
async function checkOnVault(updates, label, asset, expected) {
  const vs = got => expected && expected !== got ? ` <span class="badge warn">expected ${esc(expected)}</span>` : "";
  try {
    const { price, priceTime } = await Chain.checkPrice(asset, updates);
    addTamperResult(`<span class="badge ok">accepted</span> ${esc(label)}: the vault verified ${esc(asset)} at ${fmtPrice(price)}, published ${clock(priceTime * 1000)}. Nothing moved.${vs("accepted")}`);
  } catch (err) {
    if (err instanceof Revert) addTamperResult(`<span class="badge bad">blocked</span> ${esc(label)}: ${esc(reasonText(err))}. The vault answered <code>${esc(err.reason)}</code>.${vs(err.reason)}`);
    else addTamperResult(`<span class="badge">not checked</span> ${esc(label)}: this never got a verdict from the vault (${esc(err.shortMessage || err.message)}).`);
  }
}
// Practice: the browser model's forgeries
document.querySelectorAll("#tamperButtons .btn").forEach(btn => btn.onclick = () => {
  const kind = btn.dataset.kind;
  const r = Mock.tamper(kind);
  showResponse(r, kind);
  submitResponse(r, btn.textContent);
});

// Live: the agent's tamper set (a real fresh Pyth update and forgeries of it), each sent to the vault's checkPrice.
// The verdict is the vault's own; the agent's "expected" answer is shown next to it, so a mismatch is visible.
let tamperCases = [];
const shortHex = hex => hex.length > 74 ? `${hex.slice(0, 40)}…${hex.slice(-30)} (${(hex.length - 2) / 2} bytes)` : hex;
function showUpdate(update) {
  $("tamperJson").textContent = JSON.stringify(update.map(shortHex), null, 2);
}
async function runTamperCase(c) {
  showUpdate(c.update);
  const label = `${c.name}${c.how ? ` (${c.how})` : ""}`;
  await checkOnVault(c.update, label, "ETH", c.expected); // every case of the set is checked as an ETH price
}
$("loadTamperBtn").onclick = () => busy($("loadTamperBtn"), "Asking the agent…", async () => {
  await live.loading;
  if (!live.ready) throw new Error("the vault isn't loaded");
  $("tamperStatus").textContent = "";
  tamperCases = await Chain.tamperSet("ETH");
  $("liveTamperButtons").innerHTML = tamperCases.map((c, i) =>
    `<button class="btn ${c.expected === "accepted" ? "primary" : ""}" data-case="${i}">${esc(c.name)}</button>`).join("") +
    '<button class="btn" id="runAllTamperBtn">Run all</button>';
  $("tamperStatus").textContent = `ETH update fetched ${clock(Date.now())}. Pyth prices go stale for the vault after a few minutes; reload the page for a fresh set.`;
}, err => { $("tamperStatus").textContent = `Couldn't get the tamper set: ${err.message}.`; });
$("liveTamperButtons").addEventListener("click", async e => {
  const one = e.target.closest("[data-case]");
  if (one) return runTamperCase(tamperCases[+one.dataset.case]);
  if (e.target.id === "runAllTamperBtn") for (const c of tamperCases) await runTamperCase(c);
});

$("judgeSubmitBtn").onclick = () => {
  let r;
  try { r = JSON.parse($("judgeJson").value); } catch { return alert("That isn't valid JSON."); }
  if (isLive) {
    if (!Units.isPriceUpdate(r)) return alert('A Pyth update is a JSON list of hex strings, like ["0x504e4155…"].');
    showUpdate(r);
    return checkOnVault(r, "pasted update", $("judgeAsset").value);
  }
  if (typeof r.signature !== "string") return alert("The response needs a signature field.");
  showResponse(r);
  submitResponse(r, "pasted response");
};

// =========================================================
// Profile
// =========================================================
const profile = () => session ? users[session].profile : { ...DEFAULT_SETTINGS };
const saveUsers = () => writeStore("signalVault.users", users);
const ask = msg => isLive || !profile().confirmTx || confirm(msg);
const shownName = () => profile().firstName || (isLive ? shortAddress(Chain.account) : session) || "";
const initials = () => (((profile().firstName || session || "?")[0] || "") + ((profile().lastName || "")[0] || "")).toUpperCase();

function applyProfile() {
  document.body.classList.toggle("presenter", !!profile().presenter);
  $("avatarSmall").textContent = $("avatarBig").textContent = session ? initials() : "?";
  $("profileChipName").textContent = session ? shownName() : "log in";
  if (!$("tab-profile").classList.contains("hidden")) renderProfile();
}

function renderProfile() {
  if (!session) return;
  const p = profile();
  $("profileTitle").textContent = isLive && !p.firstName ? "Your account" : `Hi ${shownName()}`;
  $("profileAddress").textContent = isLive ? NETWORKS[Chain.chainId]?.name ?? "" : `@${session}`;
  // Only the details the user filled in; with none, one line and an "Add details" button instead of rows of "not set"
  const rows = [["first name", p.firstName], ["last name", p.lastName], ...(isLive ? [] : [["username", "@" + session]]),
    ["date of birth", p.dob ? `${new Date(p.dob).toLocaleDateString()} (${ageOf(p.dob)})` : ""], ["country", p.country], ["city", p.city]]
    .filter(([, v]) => v);
  $("detailsView").innerHTML = rows.length ? rows.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join("")
    : '<p class="muted" style="margin:0;grid-column:1/-1">No details yet. They\'re optional: add your name and the page greets you with it.</p>';
  $("editDetailsBtn").textContent = rows.length ? "Edit" : "Add details";
  $("presenterToggle").checked = p.presenter;
  $("confirmToggle").checked = p.confirmTx;
  renderWalletCard();
}

// Live mode: which wallet, its address (copy, explorer link) and its balances, refreshed with every chain read
const ETH_FAUCET_URL = "https://portal.cdp.coinbase.com/products/faucet";
function renderWalletCard() {
  $("walletCard").classList.toggle("hidden", !isLive || !Chain.account);
  if (!isLive || !Chain.account) return;
  const network = NETWORKS[Chain.chainId], s = live.state;
  $("walletKind").textContent = { passkey: "Passkey · Coinbase Smart Wallet", demo: "Demo key · this browser only" }[Chain.walletKind] || "Browser wallet";
  $("walletAddress").textContent = Chain.account;
  const explorer = $("walletExplorer");
  explorer.classList.toggle("hidden", !network?.explorer);
  if (network?.explorer) { explorer.href = `${network.explorer}/address/${Chain.account}`; explorer.textContent = "View on BaseScan ↗"; }
  const rows = s ? [["test ETH (for gas)", fmt(s.walletEth, 5)], ["mUSDC in your wallet", fmt(s.walletUsdc)], ["mUSDC in the vault", fmt(s.vaultBalance)]]
                 : [["balances", "loading…"]];
  $("walletBalances").innerHTML = rows.map(([k, v]) => `<dt>${k}</dt><dd class="num">${v}</dd>`).join("");
  $("walletHint").innerHTML = s && s.walletEth === 0
    ? `You have no test ETH, which every transaction needs for gas. Get some for free from a <a href="${ETH_FAUCET_URL}" target="_blank" rel="noopener">Base Sepolia faucet</a> (paste the address above), then get mUSDC in the Money tab.`
    : "Test network: ETH and mUSDC here have no real value.";
}
$("copyAddressBtn").onclick = async () => {
  try {
    await navigator.clipboard.writeText(Chain.account);
    $("copyAddressBtn").textContent = "Copied";
  } catch {
    $("copyAddressBtn").textContent = "Copy failed: select it by hand";
  }
  setTimeout(() => { $("copyAddressBtn").textContent = "Copy"; }, 1500);
};

$("fCountry").innerHTML = $("rCountry").innerHTML = '<option value="">choose…</option>' + COUNTRIES.map(c => `<option>${c}</option>`).join("");
$("profileChip").onclick = () => showTab("profile");
$("editDetailsBtn").onclick = () => {
  const p = profile();
  $("fFirstName").value = p.firstName; $("fLastName").value = p.lastName;
  $("fDob").value = p.dob; $("fCountry").value = p.country; $("fCity").value = p.city;
  $("detailsError").textContent = "";
  $("detailsView").classList.add("hidden"); $("detailsForm").classList.remove("hidden"); $("editDetailsBtn").classList.add("hidden");
};
function closeDetailsForm() {
  $("detailsView").classList.remove("hidden"); $("detailsForm").classList.add("hidden"); $("editDetailsBtn").classList.remove("hidden");
}
$("cancelDetailsBtn").onclick = closeDetailsForm;
$("detailsForm").onsubmit = e => {
  e.preventDefault();
  const dob = $("fDob").value;
  if (!dob || new Date(dob) > new Date() || ageOf(dob) > 120) { $("detailsError").textContent = "That date of birth doesn't look right."; return; }
  if (ageOf(dob) < 18) { $("detailsError").textContent = "You must be 18 or older to use the vault."; return; }
  Object.assign(profile(), { firstName: $("fFirstName").value.trim(), lastName: $("fLastName").value.trim(),
    dob, country: $("fCountry").value, city: $("fCity").value.trim() });
  saveUsers(); applyProfile(); closeDetailsForm(); renderProfile();
};
$("presenterToggle").onchange = e => { profile().presenter = e.target.checked; saveUsers(); applyProfile(); };
$("confirmToggle").onchange = e => { profile().confirmTx = e.target.checked; saveUsers(); };
// Dates: the year may only have 4 digits; anything longer or impossible is cleared.
// Checked when leaving the field, because while typing the year passes through 0001, 0019, …
for (const id of ["rDob", "fDob"]) {
  $(id).max = new Date().toISOString().slice(0, 10); // no birthdays in the future
  $(id).addEventListener("blur", e => {
    const year = e.target.value.split("-")[0];
    if (year && (year.length > 4 || Number(year) < 1900 || Number(year) > new Date().getFullYear())) e.target.value = "";
  });
}
$("logoutBtn").onclick = () => {
  try { sessionStorage.removeItem("signalVault.session"); } catch {}
  location.reload(); // live mode: the page forgets the wallet until you connect again
};
$("deleteBtn").onclick = () => {
  if (!confirm("Delete your account and details from this browser? On-chain history stays.")) return;
  delete users[session];
  saveUsers();
  $("logoutBtn").onclick();
};

// =========================================================
// Live mode: the deployed vault instead of Mock
// =========================================================
function showBanner(html) {
  $("liveBanner").innerHTML = html;
  $("liveBanner").classList.toggle("hidden", !html);
}
const practiceLink = () => {
  const url = new URL(location.href);
  url.searchParams.set("mode", "practice");
  return `<a class="btn small" href="${esc(url.toString())}">Switch to practice mode</a>`;
};

function renderModeChip() {
  const network = NETWORKS[Chain.chainId];
  if (MODE === "practice") {
    $("modeText").textContent = "practice mode";
    $("modeDot").className = "dot warn";
    $("modeChip").title = "Practice money and a practice contract in this browser";
    return;
  }
  $("modeText").textContent = `live · ${network ? network.name : "chain " + Chain.chainId}`;
  $("modeDot").className = "dot " + (live.ready ? "ok" : "bad");
  $("modeChip").title = live.ready ? `Reading the vault at ${Chain.deployment.vault}` : "Not connected to the vault";
}

// One toast per transaction, updated from pending to done or failed
Chain.onTransaction = ({ label, hash, url, stage }) => {
  let el = document.querySelector(`.toast[data-hash="${hash}"]`);
  if (!el) {
    el = document.createElement("div");
    el.className = "toast";
    el.dataset.hash = hash;
    $("toasts").prepend(el);
  }
  const words = { pending: "waiting for the block", done: "confirmed ✓", failed: "reverted" };
  el.className = "toast " + stage;
  el.innerHTML = `<b>${esc(label)}</b> · ${words[stage]}<div class="mono">${url ? `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(hash)}</a>` : esc(hash)}</div>`;
  if (stage !== "pending") setTimeout(() => el.remove(), 8000);
};

// A rule saved on-chain fills the editor once per account, with every value marked as confirmed
// The saved rule, exactly as the vault holds it, into the editor: every value pre-filled and confirmed
function loadRuleIntoDraft(state) {
  const r = Units.contractToRule(state.onchainRule, ruleCtx());
  draft.assets = r.assets.filter(a => ASSETS[a]);
  draft.accounts = r.accounts.filter(h => accountOf(h));
  draft.topics = r.topics;
  draft.perAsset = {};
  for (const a of draft.assets) {
    draft.perAsset[a] = {};
    for (const s of [...ASSET_SLIDERS, SHARE_SLIDER]) draft.perAsset[a][s.key] = { value: r.perAsset[a][s.key], confirmed: true };
  }
  for (const s of LIMIT_SLIDERS) draft.limits[s.key] = { value: r.limits[s.key], confirmed: true };
  draft.current = draft.assets[0] || null;
  renderRuleBuilder();
  $("saveRuleBtn").textContent = "Saved ✓ · save changes";
  // Parts of the saved rule this page can't show would be dropped by a save: say so instead of hiding it
  const lost = [...r.unknownAccounts.map(() => "an account this page doesn't list"), ...r.assets.filter(a => !ASSETS[a])];
  draft.loadWarning = lost.length ? `your saved rule also has ${lost.join(", ")}; saving from this page removes ${lost.length > 1 ? "them" : "it"}` : null;
  validateRule();
}

// One read at a time. A caller that asks while one runs (say, right after its own transaction) gets one more read after
// it, so `await refreshLive()` always reflects what happened before the call.
let refreshing = null, refreshQueued = null;
function refreshLive() {
  if (!live.ready || !Chain.account) return Promise.resolve();
  if (!refreshing) {
    refreshing = readLiveState().finally(() => { refreshing = null; });
    return refreshing;
  }
  refreshQueued ??= refreshing.then(() => { refreshQueued = null; return refreshLive(); });
  return refreshQueued;
}
async function readLiveState() {
  const account = Chain.account;
  try {
    const previous = live.state?.blockNumber;
    const state = await Chain.readState(account);
    if (Chain.account !== account) return; // the user switched accounts meanwhile: this read is someone else's
    live.state = state;
    if (live.state.blockNumber !== previous) live.blockSeenAt = Date.now();
    showBanner("");
  } catch (err) {
    showBanner(`<b>Can't read the vault right now.</b> ${esc(err.shortMessage || err.message)} The page tries again on its own.`);
    return;
  }
  if (live.loadedRuleFor !== Chain.account) {
    live.loadedRuleFor = Chain.account;
    if (live.state.onchainRule) loadRuleIntoDraft(live.state);
  }
  renderStats();
  validateRule();
  renderLiveFeeds();
  renderDemoBanner();
  if (!$("tab-profile").classList.contains("hidden")) renderWalletCard();
}

function renderLiveFeeds() {
  if (!live.state) return;
  renderLiveActivity();
  if (!$("tab-history").classList.contains("hidden")) renderHistory();
}

// Everything every user's agent did on the vault, newest first, for anyone: it reads the chain, with no wallet and no agent
async function vaultStory() {
  const assets = new Map(), lines = [];
  const counts = { checks: 0, buys: 0, sales: 0 };
  for (const { name, args: a, blockNumber, txHash } of Chain.logs) {
    let html = null;
    if (name === "RuleSet") {
      html = `<span class="badge info">rule</span> ${esc(shortAddress(a.user))} saved a rule that names the agent ${esc(shortAddress(a.rule.agent))}.`;
    } else if (name === "TriggerOpened") {
      const key = Chain.assetOfId[String(a.assetId).toLowerCase()];
      assets.set(String(a.triggerId), key);
      counts.checks++;
      html = `<span class="badge info">price check</span> Check ${esc(a.triggerId)} opened for ${esc(token(key))}: <a href="https://x.com/i/status/${esc(a.tweetId)}" target="_blank" rel="noopener">a post</a> and the first Pyth price after it, ${fmtPrice(Units.priceFromWei(a.p0))}.`;
    } else if (name === "TriggerConfirmed") {
      counts.buys++;
      html = `<span class="badge ok">bought</span> Check ${esc(a.triggerId)} passed: the vault bought ${esc(token(assets.get(String(a.triggerId))))} at the Pyth price ${fmtPrice(Units.priceFromWei(a.p1))} for ${fmtPrice(Units.unitsToUsdc(a.quoteIn))} mUSDC.`;
    } else if (name === "TriggerExpired") {
      html = `<span class="badge warn">expired</span> Check ${esc(a.triggerId)} closed: Pyth's price never confirmed the move, so nothing was bought.`;
    } else if (name === "PositionSold") {
      counts.sales++;
      html = `<span class="badge ok">sold</span> Position ${esc(a.positionId)} sold (${esc(SELL_WORDS[SELL_REASON[Number(a.reason)]] || SELL_REASON[Number(a.reason)])}) at the Pyth price ${fmtPrice(Units.priceFromWei(a.price))} for ${fmtPrice(Units.unitsToUsdc(a.quoteOut))} mUSDC.`;
    }
    if (html) lines.push({ html, blockNumber, txHash });
  }
  const recent = lines.slice(-30).reverse();
  const items = await Promise.all(recent.map(async ({ html, blockNumber, txHash }) => {
    const url = Chain.explorerTx(txHash);
    const proof = url ? ` <a class="small" href="${esc(url)}" target="_blank" rel="noopener">transaction</a>` : "";
    return `<div class="item"><div class="meta">${clock(await Chain.blockTime(blockNumber) * 1000)}</div>${html}${proof}</div>`;
  }));
  return { counts, items };
}
let vaultActivityShown = "", readingVault = false;
async function refreshVaultActivity() {
  if (!isLive || readingVault || $("tab-tamper").classList.contains("hidden")) return;
  readingVault = true;
  try {
    await live.loading;
    if (!live.ready) return;
    await Chain.scanLogs();
    const { counts, items } = await vaultStory();
    $("vaultCounts").textContent = `${counts.checks} price checks · ${counts.buys} buys · ${counts.sales} sales`;
    const html = items.join("") || '<p class="muted small">Nothing yet. A price check appears here as soon as a watched account posts something that matters.</p>';
    if (html !== vaultActivityShown) $("vaultActivity").innerHTML = vaultActivityShown = html;
  } catch (err) {
    $("vaultCounts").textContent = `Can't read the chain right now (${err.shortMessage || err.message}). The page tries again on its own.`;
  } finally {
    readingVault = false;
  }
}

function onWalletAccount(address) {
  live.state = null;
  live.loadedRuleFor = null;
  if (!address) {
    session = null;
    Chain.stopPolling();
    applyProfile();
    renderStats();
    openLogin();
    return;
  }
  $("connectError").textContent = "";
  startSession(address.toLowerCase());
  renderModeChip();
  refreshLive();
  Chain.startPolling(refreshLive);
}

async function startLive() {
  document.querySelectorAll(".live-only").forEach(el => el.classList.remove("hidden"));
  document.querySelectorAll(".practice-only").forEach(el => el.classList.add("hidden"));
  $("judgeJson").placeholder = '["0x504e41550100000003b801000000040d00…"]';
  renderModeChip();
  // Settles to null or the load error, so the Connect button can wait on it without throwing
  live.loading = Chain.load().then(() => null, err => err);
  const failed = await live.loading;
  if (failed) {
    showBanner(`<b>Live mode can't start.</b> ${esc(failed.message)} ${practiceLink()}`);
    return;
  }
  live.ready = true;
  renderModeChip();
  showWalletChoices();
  // The sliders' limits and defaults now come from the vault's asset profiles
  for (const s of LIMIT_SLIDERS) if (!draft.limits[s.key].confirmed) draft.limits[s.key].value = limitDefault(s.key);
  renderRuleBuilder();
  renderStats();
  followAgentConsole();
  setInterval(() => { if (!document.hidden) refreshVaultActivity(); }, NETWORKS[Chain.chainId].pollMs);
}

// =========================================================
// The agent's records: decisions (B6) and costs (B5). Live mode reads the agent's API for the logged-in user; when it
// can't be reached, and in practice mode, the page shows the fixture files with exactly the API's shapes, and says so.
// =========================================================
async function agentRecord(apiCall, fixture) {
  if (isLive && Chain.account && NETWORKS[Chain.chainId]?.agentApi) {
    try {
      return { body: await apiCall(Chain.account), sample: false };
    } catch (err) {
      const body = await fetch(`fixtures/${fixture}`, { cache: "no-store" }).then(r => r.json());
      return { body, sample: true, why: `the agent's API didn't answer (${err.message})` };
    }
  }
  const body = await fetch(`fixtures/${fixture}`, { cache: "no-store" }).then(r => r.json());
  return { body, sample: true, why: isLive ? "log in to see your own" : "practice mode" };
}
const sampleNote = r => r.sample
  ? `<span class="badge warn">sample data</span> These are example records with the agent's real format, shown because ${esc(r.why)}.`
  : `Live from the agent's API, ${clock(Date.now())}.`;

// ---------- Decisions (B6) ----------
let decisionData = null;
async function loadDecisions() {
  try {
    decisionData = await agentRecord(user => Chain.decisions(user, 100), "decisions.json");
  } catch (err) {
    $("decisionList").innerHTML = `<p class="error">Couldn't load the decision log: ${esc(err.message)}</p>`;
    return;
  }
  renderDecisions();
}
const VERDICT = {
  relevant: ["ok", "relevant"], "not-relevant": ["info", "not relevant"], "skipped-by-filter": ["info", "skipped by the filter"],
  pending: ["warn", "still being judged"],
};
const outcomeBadge = o => o === "bought" ? "ok" : o === "opened" ? "info" : o === "expired" ? "warn" : "bad";
function decisionHtml(d) {
  const [cls, word] = VERDICT[d.verdict] || ["info", d.verdict];
  const assets = (d.assets || []).map(a => {
    const url = a.txHash && Chain.explorerTx ? Chain.explorerTx(a.txHash) : null;
    const gate = a.gate === 2 ? "check 2 (buy)" : "check 1 (price check)";
    return `<div><span class="badge ${outcomeBadge(a.outcome)}">${esc(token(a.assetId))} · ${esc(gate)}</span> ${esc(outcomeText(a.outcome))}${url ? ` · <a href="${esc(url)}" target="_blank" rel="noopener">transaction</a>` : a.txHash ? ` · <span class="mono small">${esc(a.txHash.slice(0, 12))}…</span>` : ""}</div>`;
  }).join("");
  return `<div class="item decision"><div class="meta">${dateTime(d.createdAt * 1000)} · @${esc(d.account)} · <a href="${postUrl(d.tweetId)}" target="_blank" rel="noopener">view post ↗</a></div>
    <div>“${esc(d.text)}”</div>
    <div class="row"><span class="badge ${cls}">${esc(word)}</span> <span class="muted small">${esc(d.classifier || "")}</span></div>
    ${d.reason ? `<div class="reason">${d.verdict === "skipped-by-filter" ? "Filter" : "AI"}: ${esc(d.reason)}</div>` : ""}
    ${assets ? `<div class="assets">${assets}</div>` : ""}</div>`;
}
function renderDecisions() {
  if (!decisionData) return;
  const all = decisionData.body.decisions || [];
  const shown = all.filter(d => (!$("decRelevant").checked || d.verdict === "relevant")
    && (!$("decTrades").checked || (d.assets || []).some(a => a.outcome === "bought")));
  $("decSource").innerHTML = sampleNote(decisionData);
  $("decisionList").innerHTML = shown.length ? shown.map(decisionHtml).join("")
    : `<p class="muted small">${all.length ? "No post matches these filters." : "The agent hasn't seen a post from the accounts you watch yet."}</p>`;
}
for (const id of ["decRelevant", "decTrades"]) $(id).onchange = renderDecisions;

// ---------- Costs (B5) ----------
const COST_KINDS = [["post-fetch", "posts"], ["ai-call", "AI"], ["price-update-fee", "price updates"], ["gas", "gas"]];
const usd = n => n < 0.01 && n > 0 ? `$${n.toFixed(4)}` : `$${fmt(n)}`;
// One day's cost per kind, summed over its sources
const kindTotals = day => Object.fromEntries(COST_KINDS.map(([kind]) =>
  [kind, Object.values(day.bySource || {}).filter(s => s.kind === kind).reduce((t, s) => t + Number(s.usd), 0)]));
async function loadCosts() {
  let r;
  try {
    r = await agentRecord(user => Chain.costs(user, 7), "costs.json");
  } catch (err) {
    $("costTable").innerHTML = `<p class="error">Couldn't load the costs: ${esc(err.message)}</p>`;
    return;
  }
  const days = (r.body.days || []).slice().sort((a, b) => a.date.localeCompare(b.date));
  const today = new Date().toISOString().slice(0, 10);
  const todayRow = days.find(d => d.date === today) ?? days.at(-1);
  const week = days.reduce((t, d) => t + Number(d.totalUsd), 0);
  // The month at the average of the days on record, not today's alone: one busy day shouldn't set the forecast
  const perDay = days.length ? week / days.length : 0;
  $("costSource").innerHTML = sampleNote(r);
  $("costKpis").innerHTML = [
    [todayRow?.date === today ? "today" : `latest day (${todayRow?.date ?? "–"})`, usd(Number(todayRow?.totalUsd ?? 0))],
    [`last ${days.length} days`, usd(week)],
    ["projected per month", usd(perDay * 30)],
    ["posts read, last 7 days", fmt(days.reduce((t, d) => t + Number(d.posts), 0), 0)],
  ].map(([k, v]) => `<div class="card"><div class="eyebrow">${esc(k)}</div><div class="kpi" style="margin-top:8px">${v}</div></div>`).join("");
  $("costChart").innerHTML = costChartSvg(days);
  $("costTable").innerHTML = days.length ? `<table><tr><th>day</th>${COST_KINDS.map(([, w]) => `<th class="num">${w}</th>`).join("")}<th class="num">total</th><th class="num">posts</th><th class="num">AI calls</th></tr>
    ${days.slice().reverse().map(d => { const k = kindTotals(d); return `<tr><td>${esc(d.date)}</td>${COST_KINDS.map(([kind]) => `<td class="num mono">${usd(k[kind])}</td>`).join("")}
      <td class="num mono"><b>${usd(Number(d.totalUsd))}</b></td><td class="num mono">${fmt(d.posts, 0)}</td><td class="num mono">${fmt(d.aiCalls, 0)}</td></tr>`; }).join("")}</table>`
    : '<p class="muted small">No costs recorded yet.</p>';
}
// Stacked bars, one per day, one colour per kind of cost
function costChartSvg(days) {
  if (!days.length) return "";
  const W = 640, H = 180, pad = 28, colors = ["var(--accent, #4c8dff)", "var(--ok)", "var(--warn)", "var(--bad)"];
  const max = Math.max(...days.map(d => Number(d.totalUsd)), 1e-9);
  const bw = (W - pad * 2) / days.length;
  const bars = days.map((d, i) => {
    const k = kindTotals(d);
    let y = H - pad;
    const parts = COST_KINDS.map(([kind], j) => {
      const h = k[kind] / max * (H - pad * 2);
      y -= h;
      return h > 0 ? `<rect x="${pad + i * bw + 4}" y="${y}" width="${bw - 8}" height="${h}" fill="${colors[j]}"><title>${esc(d.date)} · ${COST_KINDS[j][1]}: ${usd(k[kind])}</title></rect>` : "";
    }).join("");
    return parts + `<text x="${pad + i * bw + bw / 2}" y="${H - 8}" text-anchor="middle">${esc(d.date.slice(5))}</text>`;
  }).join("");
  const legend = COST_KINDS.map(([, w], j) => `<span style="color:${colors[j]}">■</span> ${w}`).join(" &nbsp; ");
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="cost per day">${bars}<text x="${pad}" y="14">${usd(max)}</text></svg><p class="small muted">${legend}</p>`;
}

// ---------- Backtest (B7) ----------
// Runs come from the command line (backtest/run.ts) as JSON in backtest/results/, listed in index.json
let backtestIndex = null;
async function loadBacktest() {
  try {
    backtestIndex ??= await fetch("../backtest/results/index.json", { cache: "no-store" }).then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); });
  } catch {
    $("btSource").innerHTML = "No backtest results are published yet. Run <code>node backtest/run.ts</code> (see backtest/README.md).";
    return;
  }
  const runs = backtestIndex.runs || [];
  if ($("btRun").options.length !== runs.length) $("btRun").innerHTML = runs.map((r, i) => `<option value="${i}">${esc(r.title)}</option>`).join("");
  if (runs.length) showBacktest(runs[+$("btRun").value || 0]);
}
$("btRun").onchange = () => loadBacktest();
async function showBacktest(entry) {
  let run;
  try {
    run = await fetch(`../backtest/results/${encodeURIComponent(entry.file)}`, { cache: "no-store" }).then(r => r.json());
  } catch (err) {
    $("btSource").textContent = `Couldn't load ${entry.file}: ${err.message}`;
    return;
  }
  const s = run.summary;
  $("btSource").innerHTML = `${run.data?.synthetic ? '<span class="badge warn">synthetic data</span> This run uses made-up posts and prices to test the engine, not real history. ' : ""}` +
    `${esc(run.period.from)} to ${esc(run.period.to)} · ${run.posts} posts from ${run.accounts.map(a => "@" + esc(a)).join(", ")} · assets ${run.assets.map(esc).join(", ")}. Made ${esc(run.generatedAt)}.`;
  const pct = x => `${x >= 0 ? "+" : "−"}${fmt(Math.abs(x))}%`;
  $("btKpis").innerHTML = [
    ["total return", pct(s.totalReturnPct), s.totalReturnPct >= 0],
    ["holding instead", pct(s.holdReturnPct), s.holdReturnPct >= 0],
    ["trades", fmt(s.trades, 0)],
    ["win rate", s.trades ? `${fmt(s.winRatePct, 0)}%` : "–"],
    ["largest loss", s.largestLossUsdc ? `${fmt(s.largestLossUsdc)} mUSDC` : "–"],
  ].map(([k, v, good]) => `<div class="card"><div class="eyebrow">${k}</div><div class="kpi ${good === undefined ? "" : good ? "gain" : "loss"}" style="margin-top:8px">${v}</div></div>`).join("");
  $("btChart").innerHTML = equitySvg(run.equity || [], run.holdEquity || []);
  $("btTrades").innerHTML = run.trades.length ? `<table><tr><th>post</th><th>asset</th><th>bought</th><th class="num">entry</th><th>sold</th><th class="num">exit</th><th>why</th><th class="num">result</th></tr>
    ${run.trades.map(t => `<tr><td>@${esc(t.account)} · ${dateTime(t.postAt * 1000)}</td><td class="mono">${esc(token(t.asset))}</td><td>${dateTime(t.entryAt * 1000)}</td>
      <td class="num mono">${fmtPrice(t.entryPrice)}</td><td>${t.exitAt ? dateTime(t.exitAt * 1000) : "still open"}</td><td class="num mono">${t.exitPrice ? fmtPrice(t.exitPrice) : "–"}</td>
      <td>${esc(t.exitReason ? SELL_WORDS[t.exitReason] || t.exitReason : "open at the end")}</td><td class="num mono ${t.pnlUsdc >= 0 ? "gain" : "loss"}">${fmtSigned(t.pnlUsdc)}</td></tr>`).join("")}</table>`
    : '<p class="muted small">The rule never bought in this period.</p>';
}
// The strategy's value over time against holding the same money in the asset
function equitySvg(equity, hold) {
  if (equity.length < 2) return "";
  const W = 640, H = 200, pad = 30, all = [...equity, ...hold];
  const t0 = Math.min(...all.map(p => p[0])), t1 = Math.max(...all.map(p => p[0]));
  const lo = Math.min(...all.map(p => p[1])), hi = Math.max(...all.map(p => p[1]));
  const x = t => pad + (t - t0) / Math.max(1, t1 - t0) * (W - pad * 2);
  const y = v => H - pad - (v - lo) / Math.max(1e-9, hi - lo) * (H - pad * 2);
  const path = pts => pts.map((p, i) => `${i ? "L" : "M"}${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join("");
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="value of the rule over time against holding">
    <path d="${path(hold)}" fill="none" stroke="var(--muted)" stroke-dasharray="4 4"/><path d="${path(equity)}" fill="none" stroke="var(--ok)" stroke-width="2"/>
    <text x="${pad}" y="14">${fmt(hi, 0)} mUSDC</text><text x="${pad}" y="${H - 8}">${fmt(lo, 0)}</text></svg>
    <p class="small muted"><span style="color:var(--ok)">—</span> the rule &nbsp; <span>- -</span> holding the asset</p>`;
}

// =========================================================
// Start: stay logged in for this tab, otherwise show the login straight away
// =========================================================
renderRuleBuilder();
renderPipeline();
renderStats();
renderNextStep();
if (isLive) {
  openLogin(); // Nothing connects until the visitor clicks Connect wallet
  startLive();
} else {
  renderModeChip();
  let remembered = null;
  try { remembered = sessionStorage.getItem("signalVault.session"); } catch {}
  if (remembered && users[remembered]) startSession(remembered);
  else openLogin();
}
// The link we give judges opens their page directly
if (location.hash === "#judges") showTab("tamper");
