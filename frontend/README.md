# Frontend: Signal Vault

The user interface for the vault: connect, set a rule, deposit and withdraw, watch posts go through both checks, see the investment history, and run the tamper test (footer link "For judges").

## Run it

No build step. Serve the **repo root**, because live mode reads `../shared/deployments/`:

```bash
python -m http.server 8000
```

Then open http://localhost:8000/frontend/. (`npx --yes serve -l 8000 .` works too, but needs a download; Python's
server needs nothing.)

The libraries are vendored, with version and source in each file's first line, so the page needs no CDN: ethers v6
(`vendor/ethers.umd.min.js`), and Coinbase's wallet SDK (`vendor/coinbase-wallet-sdk.mjs` with its Buffer polyfill
`vendor/node-buffer.mjs`), which loads only in live mode on a network with `smartWallet: true` in `js/config.js`.

## Two modes

| | Practice (default) | Live (`?mode=live`) |
| --- | --- | --- |
| Vault | `js/mock.js` in the browser, same checks | the deployed `Vault`, through your wallet |
| Money | play mUSDC | mUSDC, a free test token (button "Get 10,000 test mUSDC") |
| Posts and prices | example posts you play yourself | the agent's posts and Pyth prices, read from the vault's events |
| Login | username and password, stored in the browser | a passkey (Coinbase Smart Wallet, Base Sepolia only), your own wallet, or the live demo's throwaway key |

`?chain=84532` picks Base Sepolia instead of the local chain. Both defaults sit in the "Live mode" section of
`js/config.js` (`DEFAULT_MODE`, `DEFAULT_CHAIN_ID`), with each network's RPC, agent wallet and agent API (`agentApi`)
in `NETWORKS`. On a page served from localhost, `?agent=<url>` points it at another agent.

Live mode needs the v2 vault (Pyth prices): a deployment file without a `pyth` address is the hackathon's Airnode vault,
and the page says so instead of starting.

What live mode shows:

- **Your rule** opens the rule saved on-chain with every value pre-filled, and saves changes with `setRule`. Each
  field shows the vault's limit for it (from the asset's on-chain profile), every problem the vault would refuse is
  caught before the wallet opens, and before saving the page says what the change does to open price checks (judged
  under the new rule) and open positions (they keep the exits they were bought with). Limits are amounts in mUSDC, as
  the vault stores them; 5% and 20% of the vault are advice, not checks. Only accounts the vault lets rules watch
  (`isWatchableAccount`) and assets it has a profile for are offered. "Pause rule" / "Resume rule" use `setPaused`.
- **Live demo** (login dialog): a throwaway key in this browser, funded by the agent's `POST /api/demo/faucet`, signs
  in the page itself, so a visitor needs no wallet. "Set up the demo for me" deposits and saves a rule built from the
  vault's profiles; "Reset demo" deletes the key.
- **Money**: deposit (approve, then deposit: two wallet prompts), withdraw, wallet and vault balances, today's budget.
- **Activity**: each post that opened a price check (time from its X id, link to the post, the AI's reason when the
  agent's console is reachable), each price check with its window on the chain's clock, and the latest results. A
  check whose window closed gets a "Close it (expire)" button; anyone may expire one.
- **History**: every position with cost, entry, exit, proceeds and why it was sold, plus the transactions as proof. An
  open position is valued at the last price the vault verified, with its age; the page never makes up a price. Each
  position lists the exits it was bought with (`getPositionExits`). "Sell now" gets a fresh Pyth update from the
  agent's `GET /api/price-update` (Hermes needs an API key, which must not reach a browser), has the vault's
  `checkPrice` verify it, shows the price and the exact mUSDC back, and on a second click sells with
  `sell(id, Manual, update)` and Pyth's fee (`updateFee`). A quote older than two minutes is fetched again first.
  Stop-loss sales have their own label.
- **Decisions** and **Costs** read the agent's `GET /api/decisions` and `GET /api/costs` for the logged-in address.
  Without the agent (and in practice mode) they show `fixtures/` with the same shapes, labelled as sample data.
- **Backtest** shows the runs published in `../backtest/results/` (see `backtest/README.md`). Anyone may open it.
- **Tamper test** asks the deployed vault's read-only `checkPrice`, as an `eth_call` from an address that a state
  override gives the fee: no wallet, no gas, no open price check, and nothing can move. The agent's
  `GET /api/tamper-set` brings a real fresh Pyth update and its forgeries (edited price, an hour old, another asset);
  each result shows the vault's answer next to the one the agent expected. A pasted update (a JSON list of hex strings)
  goes straight to the vault. In practice mode the tab stays a browser simulation and says so.
- **Live on the vault**, on the same tab, lists every rule, price check, buy and sale from the chain with its
  transaction, for anyone. Add `#judges` to the URL to open this tab directly.

Every transaction is simulated first, so a refusal shows the vault's reason (for example "the price was too old")
before the wallet asks for anything.

## Rehearse live mode on anvil

Five terminals, all from the repo root. Only anvil's public test keys appear here: they are known to everyone, so
never send real funds to them.

**1. Chain**

```bash
anvil
```

**2. Deploy**: on anvil the deploy script installs `LocalPyth`, which takes unsigned updates, so the stage driver can
set any price:

```bash
cd contracts && npm ci && PRIVATE_KEY=0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80 forge script script/Deploy.s.sol --rpc-url http://127.0.0.1:8545 --broadcast
```

This rewrites `shared/deployments/31337.json`, now with the `pyth` address and `"localPyth": true`.

**3. Page**

```bash
python -m http.server 8000
```

Open http://localhost:8000/frontend/?mode=live and click Connect wallet. MetaMask offers to add the Anvil network
(chain id 31337, RPC http://127.0.0.1:8545). Import anvil's account 2 as a test account with its public key
`0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a` (address
`0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC`). After anvil restarts, clear MetaMask's activity for that account
(Settings, Advanced, Clear activity tab data) so its nonce starts over.

In the page: Money, "Get 10,000 test mUSDC", deposit; then Your rule: pick ETH, watch @realDonaldTrump, confirm the
values and save. The rule names anvil's account 1 as the agent, which is the stage driver's wallet.

**4. Play the agent** with the stage driver; every step shows up in the page within two seconds:

```bash
cd agent && npm run local-stage -- open --user 0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC --asset ETH
```

| Then | Shows |
| --- | --- |
| `npm run local-stage -- confirm --trigger 1 --move 0.5` | refused with `TrendTooWeak`; the price check stays open |
| `npm run local-stage -- confirm --trigger 1 --move 3.5` | bought: Activity says invested, History has the position |
| `npm run local-stage -- sell --position 1 --move 9 --reason takeprofit` | sold at take profit, with the proceeds |
| `open` again, then `expire --trigger 2` | expired; or wait for the window and click "Close it (expire)" |

The driver moves anvil's clock instead of waiting. A fall needs the `=` form: `--move=-2`.

**5. Prices** for "Sell now" in History:

```bash
cd agent && npm run local-stage -- serve-prices --move 2
```

It answers `/api/price-update` on port 4173 like the agent does in live mode, with the asset's newest on-chain price
moved by `--move`, as a LocalPyth update. The agent's API uses the same port, so run one or the other. The AI's reasons in
Activity come from a live agent (`AGENT_MODE=live npm start` with `agent/.env` set for anvil); posts from the stage
driver never went through it, so they show without one.

## Go live on Base Sepolia

After the deploy and `set-rule` in `agent/README.md`:

1. Put the agent's wallet address in `NETWORKS[84532].agent` and its URL (Fly.io: `https://fena-agent.fly.dev`) in
   `NETWORKS[84532].agentApi` in `js/config.js`.
2. Add the website's origin (e.g. `https://<owner>.github.io`) to the agent's `CONSOLE_ALLOWED_ORIGINS`, or the
   browser refuses every API answer: no prices for "Sell now", no tamper set, no faucet, no decisions, no costs.
3. Open `?mode=live&chain=84532`, or set `DEFAULT_MODE = "live"` and `DEFAULT_CHAIN_ID = 84532` for the demo.

Users need a little Base Sepolia ETH for gas; the live demo's faucet sends some, and mUSDC also comes from the "Get
10,000 test mUSDC" button.

## Tests

From the repo root, after `npm install` in `agent/` (the tests compare against the agent's own code):

```bash
node --test "frontend/test/*.test.mjs"
```

They cover every conversion in `js/units.js`: USDC and price decimals, basis points, times, asset and account ids
(against the agent's own `accountIdOf`), a post's time from its id, Pyth updates and prices, a manual sell's expected
mUSDC, and `setRule`'s arguments, which must equal what the agent's `set-rule` script sends. One test keeps the B3 bug
fixed (a saved rule must stay editable after a buy lowers the balance), and two check that every vault error and
decision outcome has a plain-English sentence.

## Files

| File | Holds |
| --- | --- |
| `index.html` | Page layout: login, tabs, footer |
| `css/style.css` | Colours and layout |
| `js/config.js` | Asset profiles, watched accounts, topics, limits, mode and networks |
| `js/mock.js` | Practice contract and agent |
| `js/units.js` | Every conversion between the page and the contracts |
| `js/chain.js` | Live mode: deployment, wallet, transactions, the vault's state from its events |
| `js/app.js` | Everything the page does, in both modes |
| `vendor/ethers.umd.min.js` | ethers v6, vendored |
| `vendor/coinbase-wallet-sdk.mjs` | Coinbase's wallet SDK for passkey login, vendored (with `node-buffer.mjs`) |
| `fixtures/` | The agent API's shapes, for Decisions and Costs without an agent |
| `test/units.test.mjs` | Unit tests for `js/units.js` |
