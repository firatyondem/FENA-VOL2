// ===== Chain: the only file that knows ethers =====
// Live mode reads the deployed vault through a plain RPC (so the page shows data before a wallet connects) and writes
// through the user's own wallet. Every write is simulated first, so a revert names its reason before the wallet opens.

const MODE = (new URLSearchParams(location.search).get("mode") || DEFAULT_MODE) === "live" ? "live" : "practice";

class Cancelled extends Error {
  constructor() { super("You cancelled in your wallet"); this.reason = "UserRejected"; }
}
class LoadError extends Error {}
// The agent's API didn't answer, or refused: says nothing about the vault
class AgentError extends Error {
  constructor(message, { status, cause } = {}) { super(message, { cause }); this.status = status; }
}

const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
const TRIGGER_STATUS = ["none", "open", "confirmed", "expired"];
const SELL_REASON = ["Manual", "TakeProfit", "Stagnation", "StopLoss"]; // IVault.SellReason, in order
// eth_call's sender for the read-only checkPrice: it is given the update fee for that one call (a state override), as
// the agent's own checkPrice does, so the tamper test needs no wallet and no ETH
const CHECKER = "0x00000000000000000000000000000000000C4ec7";
const TOKEN_ABI = ["function decimals() view returns (uint8)", "function symbol() view returns (string)"];
const LOG_CHUNK = 2000;

// A struct or tuple from ethers as a plain object or array of plain values
function plain(value) {
  if (value && typeof value.toObject === "function") {
    try {
      const obj = value.toObject();
      const keys = Object.keys(obj);
      // ethers names the one item of an unnamed list "_", so a rule with one asset would stop being a list
      if (keys.length && keys[0] !== "_") return Object.fromEntries(keys.map(key => [key, plain(obj[key])]));
    } catch { /* unnamed tuple: fall through to the array */ }
    return Array.from(value, plain);
  }
  return value;
}

const Chain = {
  mode: MODE,
  chainId: Number(new URLSearchParams(location.search).get("chain") || DEFAULT_CHAIN_ID),
  network: null,
  deployment: null,
  read: {},            // { provider, vault, usdc } over the network's RPC
  account: null,       // the connected wallet address
  signer: null,
  wallet: null,        // the connected wallet's EIP-1193 provider (an injected wallet such as MetaMask, or a Smart Wallet)
  walletKind: null,    // "passkey" (Smart Wallet), "injected" or "demo" (a throwaway key in this browser)
  tokenDecimals: {},   // asset key -> decimals of its mock token
  profiles: {},        // asset key -> on-chain AssetProfile (limits for the rule editor)
  assetOfId: {},       // asset id (lowercase) -> key
  handleOfAccount: {}, // account id, keccak256 of the lower-case handle (lowercase hex) -> X handle
  watchable: [],       // the handles of config.js's ACCOUNTS that the vault lets rules watch
  exitsCache: new Map(), // position id -> the exits it was bought with (getPositionExits; they never change)
  logs: [],            // every vault event since the deployment, parsed, oldest first
  scannedTo: null,
  blockTimes: new Map(),
  onTransaction: null, // ({ label, hash, url, stage }) for toasts

  explorerTx(hash) { return this.network?.explorer ? `${this.network.explorer}/tx/${hash}` : null; },

  // Fetches the deployment and ABIs, and reads what never changes: decimals, asset profiles and watchable accounts
  async load() {
    this.network = NETWORKS[this.chainId];
    if (!this.network) throw new LoadError(`No network ${this.chainId} in config.js.`);
    const fetchJson = async path => {
      const response = await fetch(path, { cache: "no-store" });
      if (!response.ok) throw new LoadError(`Missing ${path.replace("../", "")}. Deploy first, or switch to practice mode.`);
      return response.json();
    };
    const [deployment, vaultAbi, usdcAbi] = await Promise.all([
      fetchJson(`../shared/deployments/${this.chainId}.json`),
      fetchJson("../shared/deployments/abi/Vault.json"),
      fetchJson("../shared/deployments/abi/MockUSDC.json"),
    ]);
    // Deploy.s.sol writes the Pyth address since v2; a file without one belongs to the hackathon's Airnode vault, whose
    // functions this page no longer speaks
    if (!deployment.pyth) {
      throw new LoadError(`The vault on ${this.network.name} is still the hackathon's Airnode vault. This page needs the v2 (Pyth) vault: deploy it with contracts/script/Deploy.s.sol.`);
    }
    this.deployment = deployment;
    this.abis = { vault: vaultAbi, usdc: usdcAbi };
    const provider = new ethers.JsonRpcProvider(this.network.rpc, this.chainId, { staticNetwork: true });
    this.read = {
      provider,
      vault: new ethers.Contract(deployment.vault, vaultAbi, provider),
      usdc: new ethers.Contract(deployment.usdc, usdcAbi, provider),
    };
    this.assetOfId = Object.fromEntries(Object.entries(deployment.assetIds).map(([k, id]) => [id.toLowerCase(), k]));
    this.handleOfAccount = Object.fromEntries(ACCOUNTS.map(a => [Units.accountIdOf(a.handle).toLowerCase(), a.handle]));

    try {
      await provider.getBlockNumber();
    } catch {
      throw new LoadError(`Can't reach ${this.network.name} at ${this.network.rpc}.`);
    }
    const decimals = await this.read.usdc.decimals().catch(() => 6);
    Units.setUsdcDecimals(decimals);
    // Only assets the page can show (config.js ASSETS); the deployment may hold more
    const keys = Object.keys(deployment.assets).filter(key => ASSETS[key]);
    await Promise.all(keys.map(async key => {
      const token = new ethers.Contract(deployment.assets[key], TOKEN_ABI, provider);
      this.tokenDecimals[key] = Number(await token.decimals().catch(() => 18));
      const profile = plain(await this.read.vault.getAssetProfile(deployment.assetIds[key]));
      if (!profile.token || profile.token === ZERO_ADDRESS) return; // not registered on this vault
      this.profiles[key] = {
        token: profile.token, priceId: profile.priceId,
        minThresholdBps: Number(profile.minThresholdBps), maxSpikeCapBps: Number(profile.maxSpikeCapBps),
        minWait: Number(profile.minWait), maxWindow: Number(profile.maxWindow), maxPriceAge: Number(profile.maxPriceAge),
        maxConfBps: Number(profile.maxConfBps), maxStopLossBps: Number(profile.maxStopLossBps),
      };
    }));
    const watchable = await Promise.all(ACCOUNTS.map(a => this.read.vault.isWatchableAccount(Units.accountIdOf(a.handle)).catch(() => false)));
    this.watchable = ACCOUNTS.filter((_, i) => watchable[i]).map(a => a.handle);
  },

  async switchNetwork(wallet) {
    const chainId = "0x" + this.chainId.toString(16);
    try {
      await wallet.request({ method: "wallet_switchEthereumChain", params: [{ chainId }] });
    } catch (error) {
      if (error.code !== 4902) throw this.decodeError(error);
      await wallet.request({
        method: "wallet_addEthereumChain",
        params: [{
          chainId, chainName: this.network.name, rpcUrls: [this.network.rpc],
          nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
          blockExplorerUrls: this.network.explorer ? [this.network.explorer] : undefined,
        }],
      });
    }
  },

  // The wallet as an ethers provider, checking for receipts as often as the page polls (ethers' default is 4 s)
  walletProvider() {
    const provider = new ethers.BrowserProvider(this.wallet);
    provider.pollingInterval = this.network.pollMs;
    return provider;
  },

  // The browser's own wallet (MetaMask or another extension), or null
  injectedWallet() { return window.ethereum || null; },

  // Coinbase Smart Wallet: an account behind a passkey (Face ID, fingerprint), with no extension and no seed phrase.
  // Only on networks that set smartWallet in config.js. The SDK (vendor/, ~160 kB) loads on first use, so the page
  // stays light for visitors who never log in; preloadSmartWallet starts that early, so the wallet's popup still
  // opens straight on the click.
  smartWalletAvailable() { return Boolean(this.network?.smartWallet); },
  preloadSmartWallet() {
    if (!this.smartWalletAvailable()) return Promise.resolve(null);
    this.smartWalletLoading ??= import(new URL("vendor/coinbase-wallet-sdk.mjs", document.baseURI).href)
      .then(({ createCoinbaseWalletSDK }) => createCoinbaseWalletSDK({
        appName: APP_NAME,
        appChainIds: [this.chainId],
        preference: { options: "smartWalletOnly" },
      }).getProvider())
      .catch(error => { this.smartWalletLoading = null; throw error; }); // a failed download may be retried
    return this.smartWalletLoading;
  },
  async smartWallet() {
    if (!this.smartWalletAvailable()) throw new Revert("NoSmartWallet");
    try {
      return await this.preloadSmartWallet();
    } catch {
      throw new Revert("SmartWalletLoadFailed");
    }
  },

  // Asks `wallet` (an EIP-1193 provider) for an account on this network. onAccount runs again whenever the user
  // switches accounts.
  async connect(onAccount, wallet = this.injectedWallet(), kind = "injected") {
    if (!wallet) throw new Revert("NoWallet");
    try {
      await wallet.request({ method: "eth_requestAccounts" });
      if (Number(await wallet.request({ method: "eth_chainId" })) !== this.chainId) await this.switchNetwork(wallet);
    } catch (error) {
      throw this.decodeError(error);
    }
    this.wallet = wallet;
    this.walletKind = kind;
    this.signer = await this.walletProvider().getSigner();
    this.account = ethers.getAddress(await this.signer.getAddress());
    if (!wallet.fenaListening && wallet.on) {
      wallet.fenaListening = true;
      wallet.on("accountsChanged", async accounts => {
        if (this.wallet !== wallet) return; // the user has since connected another wallet
        if (!accounts.length) { this.account = this.signer = null; onAccount(null); return; }
        this.signer = await this.walletProvider().getSigner();
        this.account = ethers.getAddress(accounts[0]);
        onAccount(this.account);
      });
      wallet.on("chainChanged", () => { if (this.wallet === wallet) location.reload(); });
    }
    onAccount(this.account);
    return this.account;
  },

  // The live demo: a throwaway key that lives only in this browser, signing locally over the page's own RPC. No wallet
  // opens, so nothing to cancel; the NonceManager keeps quick successive sends (approve, then deposit) in order.
  connectDemoKey(privateKey, onAccount) {
    const key = new ethers.Wallet(privateKey, this.read.provider);
    this.wallet = null;
    this.walletKind = "demo";
    this.signer = new ethers.NonceManager(key);
    this.account = ethers.getAddress(key.address);
    onAccount(this.account);
    return this.account;
  },
  newDemoKey() { return ethers.Wallet.createRandom().privateKey; },
  isPrivateKey(key) { return typeof key === "string" && /^0x[0-9a-fA-F]{64}$/.test(key); },

  // A wallet or contract error as Cancelled, a Revert named after the contract's custom error, or the error itself
  decodeError(error) {
    if (error instanceof Revert || error instanceof Cancelled) return error;
    const codes = [error?.code, error?.info?.error?.code, error?.error?.code];
    if (codes.includes("ACTION_REJECTED") || codes.includes(4001)) return new Cancelled();
    if (error?.revert?.name) return new Revert(error.revert.name);
    const data = error?.data ?? error?.info?.error?.data ?? error?.error?.data;
    for (const contract of [this.read.vault, this.read.usdc]) {
      try {
        const parsed = contract?.interface.parseError(typeof data === "string" ? data : data?.data);
        if (parsed) return new Revert(parsed.name);
      } catch { /* not this contract's error */ }
    }
    return error;
  },

  // Simulates, sends from the wallet and waits for one confirmation. target is "vault" or "usdc"; overrides may carry
  // a `value` for the payable functions that take a Pyth update.
  async send(label, target, method, args, overrides = {}) {
    if (!this.signer) throw new Revert("NotConnected");
    const contract = this.read[target];
    try {
      await contract.getFunction(method).staticCall(...args, { ...overrides, from: this.account });
    } catch (error) {
      throw this.decodeError(error);
    }
    let tx;
    try {
      tx = await contract.connect(this.signer).getFunction(method)(...args, overrides);
    } catch (error) {
      throw this.decodeError(error);
    }
    this.onTransaction?.({ label, hash: tx.hash, url: this.explorerTx(tx.hash), stage: "pending" });
    try {
      const receipt = await tx.wait(1);
      this.onTransaction?.({ label, hash: tx.hash, url: this.explorerTx(tx.hash), stage: "done" });
      return receipt;
    } catch (error) {
      this.onTransaction?.({ label, hash: tx.hash, url: this.explorerTx(tx.hash), stage: "failed" });
      throw this.decodeError(error);
    }
  },

  // The wei Pyth charges for an update (per price inside it, not per bytes entry), as the vault reports it
  async updateFee(updates) {
    try {
      return BigInt(await this.read.vault.updateFee(updates));
    } catch (error) {
      throw this.decodeError(error);
    }
  },

  // Asks the deployed vault to run its price checks on a Pyth update: no wallet, no gas, nothing moves. It runs as an
  // eth_call from CHECKER, which a state override gives the fee for this call only. Resolves with the price it read and
  // when Pyth published it, or throws a Revert named after the vault's error.
  async checkPrice(asset, updates) {
    const assetId = this.deployment.assetIds[asset];
    const fee = await this.updateFee(updates);
    const vault = this.read.vault;
    const data = vault.interface.encodeFunctionData("checkPrice", [assetId, updates]);
    const call = { from: CHECKER, to: this.deployment.vault, data, value: ethers.toQuantity(fee) };
    let raw;
    try {
      raw = await this.read.provider.send("eth_call", [call, "latest", { [CHECKER]: { balance: ethers.toQuantity(fee + 10n ** 18n) } }]);
    } catch (error) {
      const decoded = this.decodeError(error);
      if (decoded instanceof Revert || !this.account) throw decoded;
      // An RPC without state overrides: ask again from the connected wallet, which pays nothing for an eth_call
      try {
        raw = await this.read.provider.call({ ...call, from: this.account, value: fee });
      } catch (retryError) {
        throw this.decodeError(retryError);
      }
    }
    const [price, publishTime] = vault.interface.decodeFunctionResult("checkPrice", raw);
    return { price: Units.priceFromWei(price), priceWei: BigInt(price), priceTime: Number(publishTime), fee };
  },

  // ---------- The agent's HTTP API (agent/src/console/server.ts) ----------
  agentUrl(path) {
    const base = this.network?.agentApi;
    if (!base) throw new AgentError("this network has no agent API configured");
    return `${base}${path}`;
  },
  // JSON from the agent, with a time limit; a missing agent or a refusal throws an AgentError with its message
  async agentJson(path, init = {}, timeoutMs = 10000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response;
    try {
      response = await fetch(this.agentUrl(path), { ...init, signal: controller.signal, cache: "no-store" });
    } catch (error) {
      throw new AgentError(error.name === "AbortError" ? "the agent didn't answer in time" : "the agent can't be reached", { cause: error });
    } finally {
      clearTimeout(timer);
    }
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new AgentError(body.error || `the agent answered ${response.status}`, { status: response.status });
    return body;
  },

  // A fresh Pyth update for `asset`, fetched by the agent (Hermes needs an API key, which must not reach a browser)
  async fetchPriceUpdate(asset) {
    const body = await this.agentJson(`/api/price-update?asset=${encodeURIComponent(asset)}`);
    if (!Units.isPriceUpdate(body.updates)) throw new AgentError("the agent's price update isn't a list of hex bytes");
    return { updates: body.updates, prices: body.prices || [] };
  },
  // The tamper test's cases for `asset`: a real fresh update, then forgeries of it, each with the vault's expected answer
  async tamperSet(asset) {
    const body = await this.agentJson(`/api/tamper-set?asset=${encodeURIComponent(asset)}`, {}, 20000);
    if (!Array.isArray(body.cases)) throw new AgentError("the agent's tamper set has no cases");
    return body.cases.filter(c => Units.isPriceUpdate(c.update));
  },
  health() { return this.agentJson("/api/health", {}, 5000); },
  costs(user, days = 7) { return this.agentJson(`/api/costs?user=${encodeURIComponent(user)}&days=${days}`); },
  decisions(user, limit = 50) { return this.agentJson(`/api/decisions?user=${encodeURIComponent(user)}&limit=${limit}`); },
  faucet(address) {
    return this.agentJson("/api/demo/faucet", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ address }),
    }, 60000);
  },

  // Two readers can poll at once, so they share one scan: the same log must not be stored twice
  scanLogs() {
    this.scanning ??= this.scanNewLogs().finally(() => { this.scanning = null; });
    return this.scanning;
  },

  // Reads every vault event since the deployment, in chunks the RPC accepts, and only new blocks after that
  async scanNewLogs() {
    const provider = this.read.provider, vault = this.read.vault;
    const latest = await provider.getBlockNumber();
    let from = this.scannedTo === null ? Number(this.deployment.scanFromBlock ?? this.deployment.deployedAtBlock ?? 0) : this.scannedTo + 1;
    let chunk = this.network.logChunk ?? LOG_CHUNK;
    while (from <= latest) {
      const to = Math.min(latest, from + chunk - 1);
      let raw;
      try {
        raw = await provider.getLogs({ address: this.deployment.vault, fromBlock: from, toBlock: to });
      } catch (error) {
        if (chunk > 1) { chunk = Math.max(1, Math.floor(chunk / 2)); continue; } // "block range too large"
        throw error;
      }
      for (const log of raw) {
        let parsed;
        try { parsed = vault.interface.parseLog(log); } catch { continue; }
        if (!parsed) continue;
        this.logs.push({ name: parsed.name, args: plain(parsed.args), blockNumber: log.blockNumber, txHash: log.transactionHash });
      }
      this.scannedTo = to;
      from = to + 1;
    }
    return latest;
  },

  async blockTime(blockNumber) {
    if (!this.blockTimes.has(blockNumber)) {
      const block = await this.read.provider.getBlock(blockNumber);
      this.blockTimes.set(blockNumber, Number(block.timestamp));
    }
    return this.blockTimes.get(blockNumber);
  },

  // One snapshot of everything the page shows for `user`, read from the chain
  async readState(user) {
    const v = this.read.vault, u = this.read.usdc;
    const latestBlock = await this.scanLogs();
    // Every read at the block the event scan reached, so a position never shows as sold before its sale's event does
    const at = { blockTag: latestBlock };
    const logs = this.logs.filter(l => l.blockNumber <= latestBlock); // a concurrent scan may have gone further
    const [walletUsdc, allowance, vaultBalance, paused, ruleTuple, triggerCount, positionCount, block, walletEth] = await Promise.all([
      u.balanceOf(user, at), u.allowance(user, this.deployment.vault, at), v.balanceOf(user, at), v.isPaused(user, at), v.getRule(user, at),
      v.triggerCount(at), v.positionCount(at), this.read.provider.getBlock(latestBlock), this.read.provider.getBalance(user, latestBlock),
    ]);
    const [ruleRaw, assetIds, watchedAccounts] = [plain(ruleTuple[0]), [...ruleTuple[1]], [...ruleTuple[2]]];
    const hasRule = ruleRaw.agent && ruleRaw.agent !== ZERO_ADDRESS;
    const keyOf = id => this.assetOfId[String(id).toLowerCase()];
    const mine = (address) => String(address).toLowerCase() === user.toLowerCase();

    const [assetRuleTuples, spent, triggerRaws, positionRaws] = await Promise.all([
      Promise.all(assetIds.map(id => v.getAssetRule(user, id, at))),
      Promise.all(assetIds.map(id => v.spentToday(user, id, at))),
      Promise.all(Array.from({ length: Number(triggerCount) }, (_, i) => v.getTrigger(i + 1, at))),
      Promise.all(Array.from({ length: Number(positionCount) }, (_, i) => v.getPosition(i + 1, at))),
    ]);

    // Topics live only in the user's latest RuleSet event
    const ruleSet = logs.filter(l => l.name === "RuleSet" && mine(l.args.user)).at(-1);
    const topicsByAsset = {};
    if (ruleSet) {
      ruleSet.args.assetIds.forEach((id, i) => {
        const key = keyOf(id);
        if (key) topicsByAsset[key] = String(ruleSet.args.assetTopics[i] || "").split(",").map(t => t.trim()).filter(Boolean);
      });
    }

    const opened = new Map(), confirmed = new Map(), expired = new Map(), sold = new Map(), lastPrices = {};
    const notePrice = (key, price, time) => {
      if (!key) return;
      if (!lastPrices[key] || time >= lastPrices[key].time) lastPrices[key] = { price: Units.priceFromWei(price), time };
    };
    for (const log of logs) {
      const a = log.args;
      if (log.name === "TriggerOpened") {
        opened.set(String(a.triggerId), { ...a, txHash: log.txHash });
        notePrice(keyOf(a.assetId), a.p0, Number(a.t0));
      } else if (log.name === "TriggerConfirmed") {
        confirmed.set(String(a.triggerId), { ...a, txHash: log.txHash });
      } else if (log.name === "TriggerExpired") {
        expired.set(String(a.triggerId), { txHash: log.txHash, blockNumber: log.blockNumber });
      } else if (log.name === "PositionSold") {
        sold.set(String(a.positionId), { ...a, txHash: log.txHash, blockNumber: log.blockNumber });
      }
    }
    // Confirmations carry no asset, so they take it from their trigger
    const triggerAsset = new Map(triggerRaws.map((t, i) => [String(i + 1), keyOf(plain(t).assetId)]));
    for (const [id, c] of confirmed) notePrice(triggerAsset.get(id), c.p1, Number(c.t1));
    for (const s of sold.values()) {
      const position = positionRaws[Number(s.positionId) - 1];
      if (position) notePrice(keyOf(plain(position).assetId), s.price, await this.blockTime(s.blockNumber));
    }

    const assetRules = {}, spentToday = {}, onchainAssetRules = [];
    assetIds.forEach((id, i) => {
      const r = plain(assetRuleTuples[i][1]);
      const normalized = Object.fromEntries(Object.entries(r).map(([k, val]) => [k, Number(val)]));
      onchainAssetRules.push(normalized);
      const key = keyOf(id);
      if (key) { assetRules[key] = normalized; spentToday[key] = Units.unitsToUsdc(spent[i]); }
    });

    const triggers = [];
    for (const [i, raw] of triggerRaws.entries()) {
      const t = plain(raw), id = String(i + 1);
      if (!mine(t.user)) continue;
      const key = keyOf(t.assetId), rule = assetRules[key] || {};
      const o = opened.get(id), c = confirmed.get(id), e = expired.get(id);
      triggers.push({
        id, asset: key, account: this.handleOfAccount[String(t.account).toLowerCase()] || null,
        tweetId: String(t.tweetId), postTime: Units.tweetTimeMs(t.tweetId),
        p0: Units.priceFromWei(t.p0), t0: Number(t.t0), status: TRIGGER_STATUS[Number(t.status)] || "none",
        opensAt: Number(t.t0) + (rule.minWait || 0), closesAt: Number(t.t0) + (rule.maxWindow || 0),
        thresholdBps: rule.thresholdBps, spikeCapBps: rule.spikeCapBps,
        p1: c ? Units.priceFromWei(c.p1) : null, t1: c ? Number(c.t1) : null,
        positionId: c ? String(c.positionId) : null,
        quoteIn: c ? Units.unitsToUsdc(c.quoteIn) : null,
        assetOut: c ? Units.tokenFromUnits(c.assetOut, this.tokenDecimals[key] ?? 18) : null,
        openTx: o?.txHash, confirmTx: c?.txHash, expireTx: e?.txHash,
        expiredAt: e ? await this.blockTime(e.blockNumber) : null,
      });
    }

    const triggerOfPosition = new Map(triggers.filter(t => t.positionId).map(t => [t.positionId, t]));
    // The exits each position was bought with: fixed at the buy, so read once per position
    const myIds = positionRaws.map((raw, i) => [plain(raw), String(i + 1)]).filter(([p]) => mine(p.user)).map(([, id]) => id);
    await Promise.all(myIds.filter(id => !this.exitsCache.has(id)).map(async id => {
      const e = plain(await v.getPositionExits(BigInt(id)));
      this.exitsCache.set(id, {
        takeProfitBps: Number(e.takeProfitBps), stopLossBps: Number(e.stopLossBps),
        stagnationBandBps: Number(e.stagnationBandBps), stagnationDelay: Number(e.stagnationDelay),
      });
    }));
    const positions = [];
    for (const [i, raw] of positionRaws.entries()) {
      const p = plain(raw), id = String(i + 1);
      if (!mine(p.user)) continue;
      const key = keyOf(p.assetId), s = sold.get(id), decimals = this.tokenDecimals[key] ?? 18;
      positions.push({
        id, asset: key, amount: Units.tokenFromUnits(p.amount, decimals), amountUnits: BigInt(p.amount),
        cost: Units.unitsToUsdc(p.cost), entryPrice: Units.priceFromWei(p.entryPrice), entryPriceWei: BigInt(p.entryPrice),
        openedAt: Number(p.openedAt), isOpen: Boolean(p.isOpen), trigger: triggerOfPosition.get(id) || null,
        exits: this.exitsCache.get(id) || null,
        exit: s ? Units.priceFromWei(s.price) : null, proceeds: s ? Units.unitsToUsdc(s.quoteOut) : null,
        sellReason: s ? SELL_REASON[Number(s.reason)] : null, soldAt: s ? await this.blockTime(s.blockNumber) : null,
        sellTx: s?.txHash,
      });
    }

    const toUsdc = n => Units.unitsToUsdc(n);
    return {
      user, chainNow: Number(block.timestamp), blockNumber: latestBlock,
      walletUsdc: toUsdc(walletUsdc), walletEth: Number(ethers.formatEther(walletEth)), allowance: BigInt(allowance),
      vaultBalance: toUsdc(vaultBalance), vaultBalanceUnits: BigInt(vaultBalance), paused,
      rule: hasRule ? {
        agent: ruleRaw.agent, buyAmount: toUsdc(ruleRaw.buyAmount), maxPerTrade: toUsdc(ruleRaw.maxPerTrade),
        dailyLimit: toUsdc(ruleRaw.dailyLimit), assets: assetIds.map(keyOf).filter(Boolean),
        watched: watchedAccounts.map(h => this.handleOfAccount[String(h).toLowerCase()]).filter(Boolean),
      } : null,
      onchainRule: hasRule ? {
        rule: ruleRaw, assetIds, assetRules: onchainAssetRules, watchedAccounts,
        topics: assetIds.map(id => (topicsByAsset[keyOf(id)] || []).join(", ")),
      } : null,
      assetRules, topics: topicsByAsset, spentToday, triggers, positions, lastPrices,
    };
  },

  // Calls refresh every pollMs while the tab is visible
  startPolling(refresh) {
    this.stopPolling();
    this.timer = setInterval(() => { if (!document.hidden) refresh(); }, this.network.pollMs);
  },
  stopPolling() { if (this.timer) clearInterval(this.timer); this.timer = null; },
};
