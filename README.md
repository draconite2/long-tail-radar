# Long Tail Radar

A Solana long-tail token screener and momentum backtester — find new tokens early,
then backtest simple momentum rules on their price history.

Built for the **Long Tail hackathon** (Solana + CoinGecko API, Superteam Earn),
**Trading & Financial Markets** track. Submissions close 15 Dec 2026, 23:59 UTC;
winners announced 22 Dec 2026.

![Screener (demo mode)](screenshots/01-screener-demo.png)
![Backtester (demo mode)](screenshots/02-backtester-demo.png)
![Safety score (demo mode)](screenshots/03-safety-detail.png)
![Cohort backtest (demo mode)](screenshots/04-cohort.png)
![Compare all rules (demo mode)](screenshots/05-compare.png)
![Safe-tokens filter (demo mode)](screenshots/06-safe-filter.png)
![Mobile card view (demo mode)](screenshots/07-mobile-card.png)

## What it does

- **Screener** — lists newly launched and trending Solana pools with price, 1h/24h
  change, 24h volume, liquidity, FDV, 24h transactions and age. Every row shows
  the DEX and pair ("Raydium · BONK/SOL"), so pools of the same token on
  different DEXs or quote tokens are distinguishable. Filter by minimum
  liquidity / volume, sort by volume, liquidity, change or age, page through results.
- **Safety score** — per-token 0–100 safety score in the screener (Check button per
  row, or "Check safety (visible)" for all rows). Built from the CoinGecko Token
  Info endpoint: honeypot flag, mint/freeze authority, GT trust score, top-10
  holder concentration, holder count and developer holding. A honeypot flag
  forces the score to 0. The detail card under the table shows the full
  breakdown; checking safety also fills in the Holders column.
- **Backtester** — pick any pool (or paste a pool address) and run one of three
  transparent rules over its OHLCV history: **Momentum** (fast/slow MA
  crossover — long when the fast MA rises above the slow MA *and* the price
  change over the lookback beats the minimum; exit when the fast MA falls
  below the slow MA; the Fast MA input actually drives the rule), **RSI mean
  reversion** (long when RSI falls below the buy level, exit when it rises
  above the sell level), or **Volume spike** (long when volume is ≥ N× the
  trailing mean volume; exit at take-profit / stop-loss, checked against each
  candle's high and low, not just its close). Trades execute at the next
  candle's close. A configurable round-trip fee (default 0.3% per completed
  trade) **plus an assumed slippage** (default 0.5%, configurable) are charged
  at exit and reflected in returns and the equity curve; both assumptions are
  shown next to every result. Timeframes: daily, hourly, **minute** (limit
  1000 ≈ 16h of minute candles, so hours-old pools are backtestable).
  Shows strategy return vs buy & hold, max drawdown, trade count, win rate,
  average trade, **Sharpe, Sortino and profit factor**, exposure (time in the
  market), price vs peak, an equity-curve chart and the full trade list.
  An optional **in-sample / out-of-sample split** (default first 70% /
  last 30%) reports the rule's result on both halves, so an overfit rule
  shows up as a big gap between the two.
- **Cohort backtest** — runs the current rule on the top N visible screener
  pools and reports the median strategy return, how many pools beat buy &
  hold, and the median win rate. See the survivorship-bias note below: the
  cohort is survivors only, so the median is optimistic by construction.
- **Compare all rules** — one click runs momentum, RSI mean reversion and
  volume-spike on the same pool and the same candles (one OHLCV request) and
  shows the three results side by side: strategy return, buy & hold, trades,
  win rate, max drawdown, Sharpe. The best return is marked ★ best (or
  "★ best (tie)" on a tie) — a marker, not a recommendation.
- **"Safe tokens only" preset** — one tap sets liquidity ≥ $10K, safety
  ≥ 60 and no honeypots, and checks safety for the visible pools so rows
  that cannot be verified get filtered out instead of shown as safe. Tap
  again to clear.
- **Plain-language safety explanation** — under every safety score, one or
  two short sentences say why it scored that way ("Good: mint authority is
  disabled, freeze authority is disabled. Unknown: honeypot status is
  unknown."), derived from the per-signal breakdown. The full sentence is
  also in the safety detail card.
- **Watchlist** — tap ☆ on any token to star it; starred pools persist in
  `localStorage` across reloads, and the ☆ Watchlist button filters the
  screener to starred pools only (with a count in the label).
- **Search by name** — type a token name or symbol (e.g. BONK) and the app
  searches pools via the GeckoTerminal search endpoint, so you never have
  to paste a pool address by hand. In demo mode the search filters the
  sample pools.
- **Auto-refresh + NEW badge** — the screener refreshes every 60s with a
  visible countdown (pausable), and pools that were not in the previous
  refresh get a NEW badge.
- **Mobile card view** — on narrow screens (≤720px) the wide screener table
  becomes one card per token with labelled rows, so the app is usable on a
  phone without horizontal scrolling.
- **Demo mode** — works with no key and no network: 8 sample pools (with varied
  sample safety data, from clean to honeypot) and generated candles, so the app
  is reviewable anywhere. Demo backtests are labelled "Demo data —
  illustrative only" so they are never mistaken for real results.
- **Live mode** — queries the CoinGecko Onchain API directly from the browser.
  Requests are spaced **2.1s apart** (free tier: 30 calls/min); HTTP 429
  responses are retried with backoff (honouring `Retry-After`). A failed live
  request **never** silently switches the app to Demo mode — it shows the
  error, keeps the last good data, and lets you press Refresh to retry.
  When a key is saved, screener and OHLCV calls go through the **CoinGecko
  Pro Onchain endpoint** (500 calls/min) and fall back to the free endpoints
  if Pro fails; without a key everything uses the free endpoints.

## Setup

No build step, no backend, no dependencies. It is a static site.

```bash
# Local preview
python3 -m http.server 8000
# open http://localhost:8000/
```

Or open `index.html` directly in a browser (live API calls work from `file://`
too, since the APIs allow cross-origin requests).

### API key (optional)

The app works without a key. If you have a CoinGecko API key (e.g. the free
Analyst key from the hackathon), paste it in the key field in the app and press
**Save key**. It is stored only in your browser's `localStorage` and is sent
only as an `x-cg-pro-api-key` header to CoinGecko. It is never committed —
see `.env.example` (placeholder only; a static site has no server to read it).

```bash
cp .env.example .env   # then fill in your key if you keep one locally
```

### Deploy (GitHub Pages)

1. Create a public repo (e.g. `long-tail-radar`) and push this folder.
2. Repo → Settings → Pages → Source: **Deploy from a branch**, branch `main`, folder `/ (root)`.
3. Your app is live at `https://<username>.github.io/long-tail-radar/`.

### Deploy (Cloudflare Workers preview)

The preview at https://long-tail-radar.draconite2.workers.dev is a static
Worker serving the same six files (with a strict CSP header). Redeploy with:

```bash
./deploy-preview.sh   # runs the tests, rebuilds the bundle, uploads, verifies 200s
```

The bundle generator is `build-bundle.mjs` (writes `dist/worker.mjs`); the
upload uses the Cloudflare helper in
`~/workspace/custom-connectors/custom.cloudflare/bin/cf.py`. API-uploaded
workers have `workers.dev` disabled by default — if the preview ever 404s,
re-enable it with `cf.py subdomain-enable <account_id> long-tail-radar`.

## How CoinGecko API is used

All market data comes from CoinGecko:

- **Screener** — CoinGecko Onchain API (GeckoTerminal):
  `GET /networks/solana/new_pools` and `/networks/solana/trending_pools`
  (price, price-change %, 24h volume, liquidity/reserve, FDV, 24h transactions,
  pool creation time). Free tier, no key required, 30 calls/min — requests are
  spaced **2.1s** apart to stay under the limit, and HTTP 429 is retried with
  backoff. With a saved key the same paths are called on the Pro Onchain
  endpoint (`pro-api.coingecko.com/api/v3/onchain/...`, 500 calls/min),
  falling back to the free endpoint on failure.
- **Backtester** — CoinGecko Onchain API:
  `GET /networks/solana/pools/{address}/ohlcv/{day|hour|minute}?aggregate=1&limit=N`.
  Minute candles are served by the free tier too (verified live 4 Dec 2026:
  10 minute candles for BONK/SOL; only `aggregate=1` is accepted, `aggregate=5`
  returns HTTP 400). With a saved key, OHLCV goes through the Pro Onchain
  endpoint and falls back to the free endpoint on failure.
- **Market context strip** — CoinGecko REST API:
  `GET /simple/price?ids=solana` for the SOL price and 24h change. Without a
  key this uses the free `api.coingecko.com` endpoint; with a saved key it
  uses `pro-api.coingecko.com` with the `x-cg-pro-api-key` header and falls
  back to the free endpoint on failure.
- **Safety score** — CoinGecko Onchain API, Token Info endpoint:
  `GET /onchain/networks/solana/tokens/{token_address}/info`.
  Fields used: `gt_score` (0–100 trust score), `is_honeypot`
  (`"yes"`/`"no"`/`"unknown"`), `mint_authority` / `freeze_authority`
  (`"yes"`/`"no"`), `holders.count`, `holders.distribution_percentage.top_10`,
  `developer_holding_percentage`, `gt_verified`.
  Scoring weights (total 100): honeypot 25, mint authority 20, freeze
  authority 15, GT score 20 (scaled), top-10 concentration 10, holder count
  10; a developer holding above 10% subtracts 5, above 20% subtracts 10.
  A honeypot flag forces the score to 0. Grades: ≥80 Low risk, 60–79 Moderate,
  40–59 Elevated, <40 High risk. Implementation: `safety.js`
  (`scoreSafety`), unit-tested in `test-backtest.js`, including the live
  response shape of BONK fetched 3 Dec 2026 (gt_score 62.4, honeypot
  "unknown", mint/freeze "no", 1,021,279 holders, top-10 40.6% → score 70,
  Moderate risk).
  Endpoint access, verified live 3 Dec 2026: the **free GeckoTerminal**
  endpoint (`api.geckoterminal.com/api/v2/.../info`) serves Token Info with
  no key. The same path on the **CoinGecko free tier**
  (`api.coingecko.com/api/v3/onchain/...`) returns **HTTP 401** — it needs an
  Analyst/Pro key. So the app calls the Pro Onchain endpoint
  (`pro-api.coingecko.com/api/v3/onchain/...`, with the
  `x-cg-pro-api-key` header) when a key is saved, and the free GeckoTerminal
  endpoint otherwise, falling back to the other base on failure. The separate
  `top_holders` endpoint returns HTTP 401 on the free tier (paid feature) and
  is not used; holder distribution comes from inside Token Info instead.
- **Search** — GeckoTerminal search endpoint:
  `GET /search/pools?query={name}&page=1`. Returns the same pool shape
  (including the base-token relationship) as the list endpoints, so the
  screener rendering and the safety check work unchanged on search results.
  Verified live 4 Dec 2026 via curl (BONK pools returned); the free
  endpoint needs no key.
- **Attribution** — "Data by CoinGecko API" is shown in the header, under the
  screener table, under the backtest chart, in the safety card and in the
  footer, per the CoinGecko attribution guide.

No API key is ever committed to this repo. No key is bundled in the app.

## How Solana is used

Every asset in the app is a **Solana** pool/token: the screener lists pools from
the `solana` network only, prices are quoted against SOL (or USD via the
SOL/USD rate), and backtests run on Solana pool OHLCV. The app is read-only —
it never asks for a wallet connection, signature or transaction; it only reads
public Solana onchain data through the CoinGecko Onchain API.

## What was built since 1 Dec 2026

Everything in this repo is new for the hackathon (built 3 Dec 2026): the
screener, the backtester and its chart, the demo mode, the optional-key flow,
the safety score (added 3 Dec 2026), the RSI and volume-spike rules and the
fee model (added 3 Dec 2026), and this README. It continues the author's
earlier `token-radar-01` idea (a Solana token screener) with a working
backtester and safety scoring added. On 4 Dec 2026 the seven must-fix
weaknesses from `~/workspace/long-tail-research/weaknesses-20261204.md` were
fixed: the Fast MA input now drives a fast/slow crossover in the momentum
rule; a cohort backtest mode with an honest survivorship-bias disclosure;
a slippage model (default 0.5%) shown next to every result; rate-limit
handling fixed to 2.1s spacing with 429 retry and no silent switch to Demo
mode; OHLCV and screener routed through the Pro endpoint when a key is
saved; minute candles; and Sharpe / Sortino / profit factor plus an
in-sample / out-of-sample split. Tests grew from 33 to 57 checks. On
4 Dec 2026 the user-friendliness round landed: the "Safe tokens only"
preset, compare-all-rules, the plain-language safety explanation, the
watchlist, pool search by name, auto-refresh with a NEW badge, and the
mobile card view. Tests grew to 64 checks.

## Known limits

- **Survivorship bias — disclosed, not hidden.** A backtest on one pool is
  one survivor's story: pools that rugged, were delisted, or died never
  appear in the screener, so both single-pool and cohort results are
  optimistic. The cohort mode says so in the UI. To test a dead pool, paste
  its pool address directly — CoinGecko keeps its OHLCV history.
- **Safety data needs Token Info to exist.** Very new tokens may return HTTP
  404 from the Token Info endpoint (no info indexed yet) — the app shows "—"
  and explains why. Some fields come back `"unknown"` or null for young
  tokens; the scorer gives partial credit for unknowns instead of guessing.
  The separate `top_holders` list is a paid Onchain API feature (HTTP 401 on
  the free tier); holder concentration in the score comes from the
  distribution inside Token Info.
- **Holder counts fill in on safety check.** The Holders column shows "—"
  until a token's safety is checked, which fetches its holder count from
  Token Info.
- **Very new pools have little history.** A pool younger than the rule's
  warm-up period cannot be backtested on daily/hourly candles — the app says
  so and suggests minute candles (limit 1000 ≈ 16h of history) instead of
  inventing data. A pool only minutes old has almost no candles at any
  timeframe.
- **Fees and slippage are a simple model.** The round-trip fee (default 0.3%)
  plus assumed slippage (default 0.5%) are charged once per completed trade
  at exit; they do not model spread or price impact, which on tiny new pools
  can dwarf both. Both assumptions are shown next to every result.
- **Free-tier rate limits.** Live mode spaces requests 2.1s apart and retries
  HTTP 429 with backoff, but paging fast or checking safety on many rows can
  still hit the 30 calls/min GeckoTerminal limit; the app then shows the
  error and keeps the last good data — it never silently substitutes demo
  data. With a saved key, Pro endpoints allow 500 calls/min.
- **Backtests on tiny new pools are noisy.** Thin liquidity, huge spreads and
  short histories mean past performance says little about the future.
  Sharpe / Sortino are annualised on a 24/7 crypto calendar (365 days for
  daily candles); with fewer than ~10 trades they are unstable, and the
  in-sample / out-of-sample split is a sanity check, not proof — parameters
  were chosen by the user, not by the app.
  Not financial advice.

## Files

- `index.html` — page structure
- `style.css` — styling (no framework)
- `app.js` — screener + safety checks + API calls + UI (uses `backtest.js` and `safety.js`)
- `backtest.js` — pure backtest engine: momentum, RSI mean-reversion and
  volume-spike rules + fee model (also runnable in Node:
  `node -e "const bt=require('./backtest.js'); ..."`)
- `safety.js` — pure Token Info safety scorer 0–100 (also runnable in Node)
- `test-backtest.js` — unit tests for the engine, the new rules, fees,
  slippage, fast/slow crossover, risk metrics and the in-sample/out-of-sample
  split, and the safety scorer (including its plain-language summary):
  `node test-backtest.js` (64 checks, no network)
- `demo-data.js` — sample pools (with sample safety data) + deterministic demo candles
- `build-bundle.mjs` — builds the Cloudflare Worker bundle (`dist/worker.mjs`)
- `deploy-preview.sh` — test + build + upload + verify the Workers preview
- `screenshots/` — app screenshots

Deep links: `?live=1` starts in Live mode; `?tab=backtest&autobacktest=1`
opens the backtester and runs a backtest on the first pool;
`?tab=backtest&cohort=1` runs the cohort backtest on the visible pools;
`?tab=backtest&compare=1` runs the compare-all-rules table on the first
pool; `?rule=rsi` (or `momentum`, `volspike`) pre-selects a strategy;
`safety=all` checks safety for all visible rows, `?safety=3` or
`?safety=DUCKY` checks one row (handy for previews and screenshots);
`?safefilter=1` turns the safe-tokens preset on; `?search=BONK` searches
pools by name/symbol.
