# Long Tail Radar — Demo video script (max 3 min) + submission answers

Prepared 8 Dec 2026. Deadline: submit by **15 Dec 2026 23:59 UTC = 16 Dec 06:59 WIB**
(Track: Trading & Financial Markets, Superteam Earn). Judging: Usefulness,
CoinGecko data at work, Execution, Solana integration, Design and demo
(CoinGecko email, Brian Lee, 8 Dec 2026).

Live preview (verified up 8 Dec 17:47 WIB): https://long-tail-radar.draconite2.workers.dev
Repo + Pages still needed from Yusron first (separate pending step: create public
repo `long-tail-radar` on GitHub from his phone, then Jett uploads the files).

## How to record (no terminal, no editing skill needed)

1. Open the live preview link on the phone/tablet. Tap **Demo mode** first —
   it runs on sample data, so no API key is needed and nothing depends on the
   network during recording.
2. Screen-record while following the script below. Narration in English
   (judges read English); if speaking is awkward, record silent and add the
   same lines as on-screen captions / YouTube subtitles.
3. Keep it under 3:00. Upload to YouTube as **Unlisted**, paste that link in
   the Superteam Earn submit form.

## Script (timed, ~2:45 total)

**0:00–0:20 — The problem (screener on screen)**
"New Solana tokens launch every minute. DexScreener shows you what's moving —
but it never tells you whether a simple strategy would have worked on that
token before you put money in. Long Tail Radar is a free web app: find the
token, then test the strategy on it, before you spend anything. No login,
no wallet, no payment."

**0:20–0:55 — Screener**
"Here's the screener: newly launched and trending Solana pools, with price,
1h and 24h change, volume, liquidity, FDV and age. Every row shows the DEX
and pair, so the same token on different pools stays distinguishable. I can
filter by liquidity and volume, sort, and search by name — type BONK, pick a
pool. It auto-refreshes every 60 seconds and marks new pools with a NEW badge."

**0:55–1:25 — Safety score**
"Before touching a token, check safety. One tap scores it 0 to 100 from the
CoinGecko Token Info endpoint: honeypot flag, mint and freeze authority, trust
score, top-10 holder concentration, holder count and developer holding. A
honeypot forces the score to zero. It explains itself in plain language —
'Good: mint authority is disabled' — and the 'Safe tokens only' preset filters
to liquidity over $10K, safety over 60, no honeypots."

**1:25–2:10 — Backtester**
"Now the part other screeners don't have. Pick any pool and backtest three
transparent rules on its real price history: momentum, RSI mean reversion,
and volume spike. You see strategy return versus buy and hold, max drawdown,
win rate, Sharpe, Sortino and profit factor — with a 0.3% fee and 0.5%
slippage charged, so the numbers are honest. There's an in-sample /
out-of-sample split, so an overfit rule shows up as a gap between the two
halves. Minute candles go down to pools only hours old."

**2:10–2:35 — Cohort + compare**
"Run the same rule across the top 5 pools at once — the cohort backtest — or
compare all three rules side by side on the same candles. The app warns you
the cohort is survivors only, so the median is optimistic by construction."

**2:35–2:45 — Close (mobile card view if on phone)**
"Long Tail Radar: don't just find the token — test the strategy first. Free,
no login, data by CoinGecko API."

## Submission short answers (paste-ready drafts for the form)

**How did you use CoinGecko?**
"All market data comes from the CoinGecko Onchain API (GeckoTerminal):
new/trending Solana pools, OHLCV candles, and the Token Info endpoint for
the safety score (honeypot flag, mint/freeze authority, GT trust score,
holder concentration). Live data needs no key; an optional Analyst/Pro key
is stored only in the browser's localStorage and unlocks higher limits and
SOL market context. 'Data by CoinGecko API' attribution is shown in the app."

**How did you use Solana?**
"The whole product is Solana onchain data: it screens Solana pools (Raydium
and other Solana DEXs), backtests momentum/RSI/volume rules on Solana token
price history, and scores Solana token safety. No wallet connection — it is
a read-only research tool, free with no login, so anyone can use it without
holding SOL or signing anything."

**One-line description (if the form asks):**
"A Solana long-tail token screener and backtester using CoinGecko API
onchain data to find new tokens early and backtest momentum strategies."

## Honest limits (do NOT claim otherwise in the video or form)

- Solana integration is onchain *data*, not a wallet, program, payment,
  Action or Blink. The CoinGecko email lists onchain data as a valid form
  of Solana integration — say "Solana onchain data via CoinGecko", not more.
- Do NOT add a "PQ-safe" / quantum badge — post-quantum research (4 Dec)
  found it almost irrelevant for this app.
- Backtests on tiny new pools are noisy; past performance does not predict
  future results (the app says this itself).

## Submit checklist

- [ ] Public GitHub repo `long-tail-radar` created (Yusron, from phone)
- [ ] Files uploaded + Pages enabled (Jett, after repo exists)
- [ ] Demo video recorded from this script, uploaded Unlisted to YouTube
- [ ] Submit on Superteam Earn (Trading track) before 16 Dec 06:59 WIB:
      live link + repo link + video link + the two short answers above
