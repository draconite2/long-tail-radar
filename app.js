// Long Tail Radar — Solana token screener + momentum backtester.
// Data: CoinGecko Onchain API (GeckoTerminal, free, no key) for pools + OHLCV.
// Optional CoinGecko API key (Analyst/Pro) for CoinGecko REST market context.
(function () {
  'use strict';

  var GT_BASE = 'https://api.geckoterminal.com/api/v2';
  var CG_FREE = 'https://api.coingecko.com/api/v3';
  var CG_PRO = 'https://pro-api.coingecko.com/api/v3';
  var KEY_STORE = 'ltr_api_key';
  var MIN_GAP_MS = 2100; // free GeckoTerminal limit is 30 calls/min, so a
  // request may go out at most every 2s (2.1s leaves margin). The old 1.2s
  // gap allowed 50/min and tripped HTTP 429.
  var lastCallAt = 0;
  var pendingCohort = false; // deep-link (?cohort=1) consumed after first load
  var pendingCompare = false; // deep-link (?compare=1) consumed after first load
  var pendingSafePreset = false; // deep-link (?safefilter=1) consumed after first load

  // User-friendliness state (all client-side, no backend).
  var WATCH_STORE = 'ltr_watchlist';
  var watchlist = {}; // pool address -> true, persisted in localStorage
  try { JSON.parse(localStorage.getItem(WATCH_STORE) || '[]').forEach(function (a) { watchlist[a] = true; }); } catch (e) {}
  var safeOnly = false; // "Safe tokens only" preset is on
  var watchOnly = false; // show only starred pools
  var searchQuery = null; // active pool-name search (null = list mode)
  var autoRefresh = true; // screener auto-refreshes every 60s (pausable)
  var autoSecs = 60;
  var autoTimer = null;
  var prevPoolAddrs = null; // pool addresses from the previous refresh (null on first load)
  var newPoolAddrs = {}; // pool address -> true, first seen in the latest refresh

  var mode = 'demo'; // 'demo' | 'live'
  var apiKey = localStorage.getItem(KEY_STORE) || '';
  var pools = []; // normalised screener rows
  var page = 1;
  var selectedPool = null;
  var safetyCache = {}; // token mint -> LTRSafety result
  var pendingSafety = null; // deep-link (?safety=...) consumed after first render

  // ---------- helpers ----------
  function $(id) { return document.getElementById(id); }
  function fmtUsd(v) {
    if (v === null || v === undefined || isNaN(v)) return '—';
    if (v >= 1e6) return '$' + (v / 1e6).toFixed(2) + 'M';
    if (v >= 1e3) return '$' + (v / 1e3).toFixed(1) + 'K';
    if (v >= 1) return '$' + v.toFixed(2);
    if (v >= 0.01) return '$' + v.toFixed(4);
    return '$' + v.toPrecision(2);
  }
  function fmtPct(v) {
    if (v === null || v === undefined || isNaN(v)) return '—';
    return (v >= 0 ? '+' : '') + v.toFixed(1) + '%';
  }
  function pctClass(v) { return v === null || v === undefined || isNaN(v) ? '' : (v >= 0 ? 'pos' : 'neg'); }
  function fmtAge(iso) {
    if (!iso) return '—';
    var h = (Date.now() - new Date(iso).getTime()) / 3600000;
    if (h < 1) return Math.max(1, Math.round(h * 60)) + 'm';
    if (h < 48) return Math.round(h) + 'h';
    return Math.round(h / 24) + 'd';
  }
  function fmtDate(ts) { return new Date(ts * 1000).toISOString().slice(0, 10); }
  function shortAddr(a) { return a ? a.slice(0, 6) + '…' + a.slice(-4) : '—'; }

  // DEX display names: GeckoTerminal pool responses carry only the dex id
  // (relationships.dex.data.id, e.g. "raydium-clmm") — the `included`
  // array is empty, so display names come from this map, with a generic
  // prettifier for any dex id not listed here.
  var DEX_NAMES = {
    'raydium': 'Raydium', 'raydium-clmm': 'Raydium CLMM',
    'raydium-launchlab': 'Raydium LaunchLab', 'orca': 'Orca',
    'meteora': 'Meteora', 'meteora-dbc': 'Meteora DBC',
    'meteora-damm-v2': 'Meteora DAMM v2', 'pump-fun': 'Pump.fun',
    'pumpswap': 'PumpSwap', 'jupiter': 'Jupiter', 'lifinity': 'Lifinity',
    'saber': 'Saber', 'aldrin': 'Aldrin', 'zerofi': 'ZeroFi'
  };
  var DEX_ACRONYMS = { clmm: 'CLMM', dlmm: 'DLMM', amm: 'AMM', damm: 'DAMM', dbc: 'DBC' };
  function prettyDex(id) {
    if (!id) return '';
    if (DEX_NAMES[id]) return DEX_NAMES[id];
    return String(id).split(/[-_]/).map(function (w) {
      if (/^v\d+$/i.test(w)) return w.toLowerCase();
      var low = w.toLowerCase();
      if (DEX_ACRONYMS[low]) return DEX_ACRONYMS[low];
      return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
    }).join(' ');
  }
  // One-line "DEX · PAIR" label for a pool, e.g. "Raydium · BONK/SOL".
  // Missing data degrades gracefully — never "undefined".
  function poolLabel(r) {
    if (!r) return '—';
    var pair = r.pair || r.name || '';
    if (r.dex && pair) return r.dex + ' · ' + pair;
    return pair || r.dex || '—';
  }
  function setStatus(msg, isErr) {
    var el = $('statusLine');
    el.textContent = msg;
    el.classList.toggle('err', !!isErr);
  }

  // Space requests to respect free-tier rate limits.
  function throttledFetch(url, headers) {
    var now = Date.now();
    var wait = Math.max(0, MIN_GAP_MS - (now - lastCallAt));
    return new Promise(function (resolve) { setTimeout(resolve, wait); }).then(function () {
      lastCallAt = Date.now();
      return fetch(url, { headers: headers || {} });
    });
  }

  // Retry transient HTTP 429s with exponential backoff (honours Retry-After
  // when the API sends one). Returns the final Response — callers still
  // check r.ok, so a 401/404 is NOT retried. Only 429 is retried.
  function fetchWithRetry(url, headers, attempt) {
    attempt = attempt || 0;
    return throttledFetch(url, headers).then(function (r) {
      if (r.status !== 429 || attempt >= 3) return r;
      var ra = parseInt(r.headers.get('Retry-After') || '', 10);
      var waitMs = !isNaN(ra) && ra > 0 ? ra * 1000 : Math.pow(2, attempt + 1) * 1000;
      setStatus('Rate limited (HTTP 429) — retrying in ' + Math.round(waitMs / 1000) + 's…', true);
      return new Promise(function (resolve) { setTimeout(resolve, waitMs); })
        .then(function () { return fetchWithRetry(url, headers, attempt + 1); });
    });
  }

  // ---------- CoinGecko REST (SOL market context) ----------
  function cgHeaders() {
    return apiKey ? { 'x-cg-pro-api-key': apiKey } : {};
  }
  function loadSolPrice() {
    if (mode !== 'live') {
      $('solPrice').textContent = '—';
      $('solChange').textContent = '—';
      return;
    }
    var base = apiKey ? CG_PRO : CG_FREE;
    var url = base + '/simple/price?ids=solana&vs_currencies=usd&include_24hr_change=true';
    fetchWithRetry(url, cgHeaders())
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (d) {
        var s = d.solana;
        $('solPrice').textContent = '$' + s.usd.toLocaleString();
        var ch = $('solChange');
        ch.textContent = fmtPct(s.usd_24h_change);
        ch.className = pctClass(s.usd_24h_change);
      })
      .catch(function () {
        // Fall back to the free endpoint once if the Pro call failed with a key.
        if (apiKey) {
          fetchWithRetry(CG_FREE + '/simple/price?ids=solana&vs_currencies=usd&include_24hr_change=true')
            .then(function (r) { return r.json(); })
            .then(function (d) {
              $('solPrice').textContent = '$' + d.solana.usd.toLocaleString();
              $('solChange').textContent = fmtPct(d.solana.usd_24h_change);
            })
            .catch(function () { $('solPrice').textContent = 'unavailable'; });
        } else {
          $('solPrice').textContent = 'unavailable';
        }
      });
  }

  // ---------- Screener ----------
  function normalisePool(p) {
    var a = p.attributes || {};
    var rel = (p.relationships && p.relationships.base_token && p.relationships.base_token.data) || {};
    var dexRel = (p.relationships && p.relationships.dex && p.relationships.dex.data) || {};
    var parts = (a.name || '').split(' / ');
    return {
      pool: a.address || p.id || '',
      token: (rel.id || '').replace('solana_', ''),
      name: a.name || 'Unknown',
      symbol: parts[0] || '???',
      // DEX + pair, e.g. dex "Raydium", pair "BONK/SOL". The pair is the
      // pool name with the spaces dropped; the dex id comes from
      // relationships.dex (the `included` array is empty on these
      // endpoints, so there is no display name to read — see prettyDex).
      dex: prettyDex(dexRel.id),
      pair: parts.length > 1 ? (parts[0] || '???') + '/' + parts[1].trim() : (a.name || ''),
      price: parseFloat(a.base_token_price_usd) || null,
      ch1h: a.price_change_percentage ? parseFloat(a.price_change_percentage.h1) : null,
      ch24h: a.price_change_percentage ? parseFloat(a.price_change_percentage.h24) : null,
      vol24: a.volume_usd ? parseFloat(a.volume_usd.h24) : null,
      liq: parseFloat(a.reserve_in_usd) || null,
      fdv: parseFloat(a.fdv_usd) || (a.market_cap_usd ? parseFloat(a.market_cap_usd) : null),
      txns: a.transactions && a.transactions.h24 ? (a.transactions.h24.buys + a.transactions.h24.sells) : null,
      buys: a.transactions && a.transactions.h24 ? a.transactions.h24.buys : null,
      sells: a.transactions && a.transactions.h24 ? a.transactions.h24.sells : null,
      createdAt: a.pool_created_at || null
    };
  }

  function poolsUrl(listName, pageNum, usePro) {
    if (usePro) return CG_PRO + '/onchain/networks/solana/' + listName + '?page=' + pageNum;
    return GT_BASE + '/networks/solana/' + listName + '?page=' + pageNum;
  }

  function fetchPools(listName, pageNum) {
    // With a saved key, the Pro Onchain endpoint gives 500 calls/min instead
    // of the free 30/min; without a key (or if Pro fails) use the free
    // GeckoTerminal endpoint. Same response shape on both.
    var primary = apiKey ? poolsUrl(listName, pageNum, true) : poolsUrl(listName, pageNum, false);
    var headers = apiKey ? cgHeaders() : {};
    return fetchWithRetry(primary, headers).then(function (r) {
      if (!r.ok) throw new Error('CoinGecko Onchain API HTTP ' + r.status);
      return r.json();
    }).then(function (d) { return (d.data || []).map(normalisePool); })
    .catch(function (e) {
      if (!apiKey) throw e;
      return fetchWithRetry(poolsUrl(listName, pageNum, false)).then(function (r) {
        if (!r.ok) throw new Error('CoinGecko Onchain API HTTP ' + r.status);
        return r.json();
      }).then(function (d) { return (d.data || []).map(normalisePool); });
    });
  }

  function applyFilters(rows) {
    var minLiq = parseFloat($('minLiq').value) || 0;
    var minVol = parseFloat($('minVol').value) || 0;
    var sort = $('sortSelect').value;
    var out = rows.filter(function (r) {
      if (watchOnly && !watchlist[r.pool]) return false;
      if (safeOnly) {
        // Rows with a known-bad score (or a failed check) are hidden; rows
        // not yet checked stay visible until their check lands — the preset
        // triggers a check-all, so they get judged within seconds.
        if (r.safetyResult && (r.safetyResult.score < 60 || r.safetyResult.honeypot === 'yes')) return false;
        if (r.safetyFailed) return false;
      }
      return (r.liq === null || r.liq >= minLiq) && (r.vol24 === null || r.vol24 >= minVol);
    });
    var key = { volume: 'vol24', liquidity: 'liq', change24: 'ch24h' }[sort];
    if (sort === 'age') {
      out.sort(function (a, b) { return new Date(b.createdAt || 0) - new Date(a.createdAt || 0); });
    } else {
      out.sort(function (a, b) { return (b[key] === null ? -Infinity : b[key]) - (a[key] === null ? -Infinity : a[key]); });
    }
    return out;
  }

  function renderScreener() {
    var rows = applyFilters(pools);
    var body = $('screenBody');
    if (!rows.length) {
      var msg = 'No pools match the filters. Try lowering the minimums.';
      if (watchOnly) msg = 'Your watchlist is empty — tap ☆ on a token to star it, then it will show up here.';
      else if (safeOnly) msg = 'No pools pass the safe filter (safety ≥ 60, liquidity ≥ $10K, no honeypots). Try the full list, or wait for newer pools.';
      else if (searchQuery) msg = 'No pools match "' + esc(searchQuery) + '". Try another name or symbol.';
      body.innerHTML = '<tr><td colspan="12" class="muted">' + msg + '</td></tr>';
      return;
    }
    body.innerHTML = rows.map(function (r, i) {
      return '<tr>' +
        '<td class="token-cell" data-label=""><span class="token-head"><button class="star" data-star="' + esc(r.pool) + '" title="' + (watchlist[r.pool] ? 'Remove from watchlist' : 'Add to watchlist') + '">' + (watchlist[r.pool] ? '★' : '☆') + '</button><b>' + esc(r.symbol) + '</b>' + (newPoolAddrs[r.pool] ? ' <span class="new-badge">NEW</span>' : '') + '</span><span class="pool-dex">' + esc(poolLabel(r)) + '</span><span class="pool-addr muted small">' + shortAddr(r.pool) + '</span></td>' +
        '<td class="num" data-label="Price">' + fmtUsd(r.price) + '</td>' +
        '<td class="num ' + pctClass(r.ch1h) + '" data-label="1h %">' + fmtPct(r.ch1h) + '</td>' +
        '<td class="num ' + pctClass(r.ch24h) + '" data-label="24h %">' + fmtPct(r.ch24h) + '</td>' +
        '<td class="num" data-label="24h volume">' + fmtUsd(r.vol24) + '</td>' +
        '<td class="num" data-label="Liquidity">' + fmtUsd(r.liq) + '</td>' +
        '<td class="num" data-label="FDV">' + fmtUsd(r.fdv) + '</td>' +
        '<td class="num" data-label="Txns 24h" title="' + (r.buys == null ? 'Buys/sells unavailable' : r.buys + ' buys / ' + r.sells + ' sells') + '">' + (r.txns === null ? '—' : r.txns.toLocaleString()) + '</td>' +
        '<td data-label="Age">' + fmtAge(r.createdAt) + '</td>' +
        '<td class="num" data-label="Holders" title="Holder count from Token Info — fill in by checking safety">' + (r.holdersCount ? r.holdersCount.toLocaleString('en-US') : '—') + '</td>' +
        '<td class="safety-cell" data-label="Safety">' + safetyCellHtml(r, i) + '</td>' +
        '<td data-label=""><button class="btn" data-bt="' + i + '">Backtest</button></td>' +
        '</tr>';
    }).join('');
    body.querySelectorAll('[data-bt]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var r = rows[parseInt(btn.getAttribute('data-bt'), 10)];
        selectPool(r);
      });
    });
    body.querySelectorAll('[data-safety-check]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var r = rows[parseInt(btn.getAttribute('data-safety-check'), 10)];
        checkSafety(r);
      });
    });
    body.querySelectorAll('[data-star]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        toggleWatch(btn.getAttribute('data-star'));
      });
    });
  }

  function safetyCellHtml(r, i) {
    if (r.safetyResult) {
      var s = r.safetyResult;
      return '<span class="safety-badge ' + s.css + '" title="Score ' + s.score + '/100: ' + s.grade + ' — see the detail card below the table">' + s.score + ' · ' + esc(s.grade) + '</span>' +
        '<div class="safety-why">' + esc(s.summary || '') + '</div>';
    }
    if (r.safetyFailed) {
      return '<span class="muted small" title="Safety check failed — very new tokens may not have Token Info yet">—</span>';
    }
    return '<button class="btn" data-safety-check="' + i + '">Check</button>';
  }

  // ---------- Token safety (CoinGecko Onchain API: Token Info) ----------
  function tokenInfoUrl(mint, usePro) {
    if (usePro) return CG_PRO + '/onchain/networks/solana/tokens/' + mint + '/info';
    return GT_BASE + '/networks/solana/tokens/' + mint + '/info';
  }

  function fetchTokenInfo(mint) {
    // With a saved key, prefer the CoinGecko Pro Onchain endpoint; otherwise
    // use the free GeckoTerminal endpoint (same response shape). Fall back to
    // the other base on failure. Note: the CoinGecko FREE tier
    // (api.coingecko.com) does NOT serve this endpoint (HTTP 401) — it needs
    // an Analyst/Pro key, which is why the app never calls it without a key.
    var primary = apiKey ? tokenInfoUrl(mint, true) : tokenInfoUrl(mint, false);
    var secondary = apiKey ? tokenInfoUrl(mint, false) : null;
    var headers = apiKey ? cgHeaders() : {};
    return fetchWithRetry(primary, headers).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (d) { return d.data.attributes; })
    .catch(function (e) {
      if (!secondary) throw e;
      return fetchWithRetry(secondary).then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      }).then(function (d) { return d.data.attributes; });
    });
  }

  function checkSafety(row) {
    var mint = row.token;
    if (!mint) {
      setStatus('No token address for this row — safety check unavailable.', true);
      return Promise.resolve(null);
    }
    if (safetyCache[mint]) { applySafetyResult(row, safetyCache[mint]); return Promise.resolve(safetyCache[mint]); }
    if (mode === 'demo') {
      if (!row.safety) {
        row.safetyFailed = true;
        renderScreener();
        setStatus('No sample safety data for ' + row.symbol + ' in demo mode.');
        return Promise.resolve(null);
      }
      var res = window.LTRSafety.scoreSafety(row.safety);
      safetyCache[mint] = res;
      applySafetyResult(row, res);
      return Promise.resolve(res);
    }
    setStatus('Checking safety for ' + row.symbol + '…');
    return fetchTokenInfo(mint).then(function (attrs) {
      var r = window.LTRSafety.scoreSafety(attrs);
      safetyCache[mint] = r;
      applySafetyResult(row, r);
      setStatus('Safety checked for ' + row.symbol + ' — score ' + r.score + '/100 (' + r.grade + ').');
      return r;
    }).catch(function (e) {
      row.safetyFailed = true;
      renderScreener();
      setStatus('Safety check failed for ' + row.symbol + ' (' + e.message + '). Very new tokens may not have Token Info yet; try again later or use Demo mode for samples.', true);
      return null;
    });
  }

  function applySafetyResult(row, res) {
    row.safetyResult = res;
    row.holdersCount = res.holdersCount;
    renderScreener();
    showSafetyDetail(row, res);
  }

  function showSafetyDetail(row, res) {
    $('safetyCard').classList.remove('hidden');
    $('safetyTitle').textContent = row.symbol + ' — safety score';
    $('safetyScore').textContent = res.score + ' / 100';
    var g = $('safetyGrade');
    g.textContent = res.grade;
    g.className = 'safety-badge ' + res.css;
    var meta = [];
    if (res.gtScore !== null) meta.push('GT score ' + res.gtScore.toFixed(1));
    if (res.holdersCount !== null) meta.push(res.holdersCount.toLocaleString('en-US') + ' holders');
    meta.push(res.gtVerified ? 'GT verified' : 'not GT verified');
    meta.push('Token: ' + shortAddr(row.token));
    $('safetyMeta').textContent = meta.join(' · ');
    $('safetySummary').textContent = res.summary || '';
    $('safetySignals').innerHTML = res.signals.map(function (s) {
      var pts = s.max ? s.points + ' / ' + s.max + ' pts' : (s.points ? s.points + ' pts' : '—');
      return '<li><span class="sig-dot ' + s.status + '"></span><div><b>' + esc(s.label) + '</b> <span class="muted">' + pts + '</span><div class="muted small">' + esc(s.detail) + '</div></div></li>';
    }).join('') +
    '<li><span class="sig-dot info"></span><div><b>How to read this</b><div class="muted small">Weights: honeypot 25, mint authority 20, freeze authority 15, GT score 20, top-10 concentration 10, holder count 10; a large developer holding subtracts up to 10. A honeypot flag forces the score to 0. See README for the endpoint and fields.</div></div></li>';
  }

  function checkAllSafety() {
    var rows = applyFilters(pools);
    if (!rows.length) { setStatus('Nothing to check — no pools listed.', true); return; }
    setStatus('Checking safety for ' + rows.length + ' visible pools (one request at a time, ~2.1s apart)…');
    var chain = Promise.resolve();
    rows.forEach(function (r) {
      chain = chain.then(function () { return checkSafety(r); });
    });
    chain.then(function () { setStatus('Safety checks done for ' + rows.length + ' pools.'); });
  }

  function runSafetyDeepLink(p) {
    var rows = applyFilters(pools);
    if (!rows.length) return;
    if (p === 'all') { checkAllSafety(); return; }
    var idx = parseInt(p, 10);
    var row = !isNaN(idx) ? rows[idx] : rows.filter(function (r) { return r.symbol.toLowerCase() === p.toLowerCase(); })[0];
    if (row) checkSafety(row);
  }

  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  // ---------- Watchlist (starred pools, persisted in localStorage) ----------
  function saveWatchlist() { try { localStorage.setItem(WATCH_STORE, JSON.stringify(Object.keys(watchlist))); } catch (e) {} }
  function toggleWatch(poolAddr) {
    if (watchlist[poolAddr]) delete watchlist[poolAddr]; else watchlist[poolAddr] = true;
    saveWatchlist();
    updateWatchBtn();
    renderScreener();
  }
  function updateWatchBtn() {
    var n = Object.keys(watchlist).length;
    $('watchBtn').textContent = (watchOnly ? '★ ' : '☆ ') + 'Watchlist' + (n ? ' (' + n + ')' : '');
    $('watchBtn').classList.toggle('active', watchOnly);
  }

  // ---------- "Safe tokens only" preset ----------
  // One tap: liquidity ≥ $10K, safety ≥ 60, no honeypots — and it checks
  // safety for the visible pools, so rows that cannot be verified get
  // filtered out instead of shown as safe. Tap again to clear.
  function setSafePreset(on) {
    safeOnly = on;
    var btn = $('safePresetBtn');
    btn.classList.toggle('active', on);
    btn.textContent = on ? '✓ Safe filter on — click to clear' : 'Safe tokens only';
    if (on) {
      $('minLiq').value = 10000;
      renderScreener();
      setStatus('Safe filter on: liquidity ≥ $10K, safety ≥ 60, no honeypots. Checking safety for the visible pools…');
      checkAllSafety();
    } else {
      $('minLiq').value = 0;
      renderScreener();
      setStatus('Safe filter cleared.');
    }
  }

  // ---------- Pool search by name / symbol ----------
  // GeckoTerminal search endpoint — same pool shape (with relationships) as
  // the list endpoints, so normalisePool and the safety check work unchanged.
  function fetchSearch(query) {
    var url = GT_BASE + '/search/pools?query=' + encodeURIComponent(query) + '&page=1';
    return fetchWithRetry(url).then(function (r) {
      if (!r.ok) throw new Error('CoinGecko search API HTTP ' + r.status);
      return r.json();
    }).then(function (d) { return (d.data || []).map(normalisePool); });
  }
  function runSearch() {
    var q = $('searchInput').value.trim();
    if (!q) { setStatus('Type a token name or symbol first (e.g. BONK).', true); return; }
    searchQuery = q;
    $('clearSearchBtn').classList.remove('hidden');
    refreshScreener(true);
  }
  function clearSearch() {
    searchQuery = null;
    $('searchInput').value = '';
    $('clearSearchBtn').classList.add('hidden');
    refreshScreener(true);
  }

  // ---------- Auto-refresh + NEW badge ----------
  function resetAutoCountdown() { autoSecs = 60; updateAutoCountdown(); }
  function updateAutoCountdown() { var el = $('autoCountdown'); if (el) el.textContent = autoRefresh ? autoSecs : 'paused'; }
  function startAutoRefresh() {
    if (autoTimer) return;
    autoTimer = setInterval(function () {
      if (!autoRefresh) return;
      autoSecs--;
      if (autoSecs <= 0) { resetAutoCountdown(); refreshScreener(true); }
      else updateAutoCountdown();
    }, 1000);
  }
  // Pools in the latest load that were not in the previous load get a NEW
  // badge. On the very first load everything is "new", so no badges.
  function trackNewPools() {
    var cur = {};
    pools.forEach(function (p) { cur[p.pool] = true; });
    var next = {};
    if (prevPoolAddrs) {
      pools.forEach(function (p) { if (!prevPoolAddrs[p.pool]) next[p.pool] = true; });
    }
    newPoolAddrs = next;
    prevPoolAddrs = cur;
  }

  // Shared tail of every pool load: NEW-badge bookkeeping, render, status,
  // and any pending deep-link action (?safety=, ?cohort=1, ?compare=1,
  // ?safefilter=1).
  function finishPoolLoad(statusMsg) {
    trackNewPools();
    renderScreener();
    setStatus(statusMsg);
    if (pendingSafety) { var p = pendingSafety; pendingSafety = null; runSafetyDeepLink(p); }
    if (pendingCohort) { pendingCohort = false; runCohort(); }
    if (pendingCompare) { pendingCompare = false; if (pools.length && !$('poolAddr').value) $('poolAddr').value = pools[0].pool; compareAllRules(); }
    if (pendingSafePreset) { pendingSafePreset = false; setSafePreset(true); }
  }

  function refreshScreener(reset) {
    if (reset) { page = 1; pools = []; }
    resetAutoCountdown();
    if (searchQuery) {
      if (mode === 'demo') {
        var q = searchQuery.toLowerCase();
        pools = window.DEMO.pools.filter(function (p) {
          return p.symbol.toLowerCase().indexOf(q) !== -1 || p.name.toLowerCase().indexOf(q) !== -1;
        }).slice();
        finishPoolLoad('Demo search "' + searchQuery + '" — ' + pools.length + ' sample pools.');
        return;
      }
      setStatus('Searching pools for "' + searchQuery + '"…');
      fetchSearch(searchQuery)
        .then(function (rows) {
          pools = rows;
          finishPoolLoad('Search "' + searchQuery + '" — ' + pools.length + ' pools from GeckoTerminal.');
        })
        .catch(function (e) {
          setStatus('Search failed (' + e.message + '). Press Refresh to retry.', true);
          if (!pools.length) {
            $('screenBody').innerHTML = '<tr><td colspan="12" class="muted">Search unavailable (' + esc(e.message) + '). Press Refresh to retry — no demo data was substituted.</td></tr>';
          }
        });
      return;
    }
    if (mode === 'demo') {
      pools = window.DEMO.pools.slice();
      finishPoolLoad('Demo mode — ' + pools.length + ' sample pools. Switch to Live to query the CoinGecko Onchain API.');
      return;
    }
    var listName = $('listSelect').value;
    setStatus('Loading ' + listName.replace('_', ' ') + ' from CoinGecko Onchain API…');
    fetchPools(listName, page)
      .then(function (rows) {
        pools = reset ? rows : pools.concat(rows);
        finishPoolLoad('Live — ' + pools.length + ' pools from CoinGecko Onchain API (' + listName.replace('_', ' ') + ', page ' + page + ').');
      })
      .catch(function (e) {
        // A failed live request NEVER flips the app into Demo mode: the last
        // good data (if any) stays on screen, the LIVE badge stays, and the
        // user retries with Refresh. Silently substituting sample data for a
        // transient 429 made live failures look like the app just stopped
        // being live.
        setStatus('Live request failed (' + e.message + '). Your last data is still shown — press Refresh to retry.', true);
        if (!pools.length) {
          $('screenBody').innerHTML = '<tr><td colspan="12" class="muted">Live data unavailable (' + esc(e.message) + '). Press Refresh to retry — no demo data was substituted.</td></tr>';
        }
      });
  }

  // ---------- Backtester ----------
  function selectPool(r) {
    selectedPool = r;
    $('poolAddr').value = r.pool;
    switchTab('backtest');
    runBacktest();
  }

  function ohlcvUrl(poolAddr, timeframe, limit, usePro) {
    if (usePro) return CG_PRO + '/onchain/networks/solana/pools/' + poolAddr + '/ohlcv/' + timeframe + '?aggregate=1&limit=' + limit;
    return GT_BASE + '/networks/solana/pools/' + poolAddr + '/ohlcv/' + timeframe + '?aggregate=1&limit=' + limit;
  }

  function fetchOhlcv(poolAddr, timeframe, limit) {
    // With a saved key, OHLCV goes through the Pro Onchain endpoint (500
    // calls/min); without a key — or if Pro fails — the free GeckoTerminal
    // endpoint (30/min). Same response shape on both.
    var primary = apiKey ? ohlcvUrl(poolAddr, timeframe, limit, true) : ohlcvUrl(poolAddr, timeframe, limit, false);
    var headers = apiKey ? cgHeaders() : {};
    return fetchWithRetry(primary, headers).then(function (r) {
      if (!r.ok) throw new Error('CoinGecko Onchain API HTTP ' + r.status);
      return r.json();
    }).then(function (d) { return d.data.attributes.ohlcv_list; })
    .catch(function (e) {
      if (!apiKey) throw e;
      return fetchWithRetry(ohlcvUrl(poolAddr, timeframe, limit, false)).then(function (r) {
        if (!r.ok) throw new Error('CoinGecko Onchain API HTTP ' + r.status);
        return r.json();
      }).then(function (d) { return d.data.attributes.ohlcv_list; });
    });
  }

  // All backtest parameters, read from the UI in one place (shared by the
  // single-pool run and the cohort run).
  function collectParams() {
    var rule = $('ruleSelect').value;
    var params = {
      rule: rule,
      timeframe: $('tfSelect').value,
      feePct: Math.min(5, Math.max(0, parseFloat($('feeInput').value) || 0)),
      slippagePct: Math.min(10, Math.max(0, parseFloat($('slipInput').value) || 0)),
      slowMa: parseInt($('slowMa').value, 10) || 20,
      fastMa: parseInt($('fastMa').value, 10) || 7,
      momLookback: parseInt($('momLookback').value, 10) || 7,
      minMomPct: parseFloat($('minMom').value) || 0,
      rsiPeriod: parseInt($('rsiPeriod').value, 10) || 14,
      rsiBuy: parseInt($('rsiBuy').value, 10),
      rsiSell: parseInt($('rsiSell').value, 10),
      spikeLookback: parseInt($('spikeLookback').value, 10) || 10,
      spikeMult: parseFloat($('spikeMult').value) || 4,
      takeProfitPct: parseFloat($('takeProfit').value) || 25,
      stopLossPct: parseFloat($('stopLoss').value) || 15,
      splitPct: 0
    };
    if (isNaN(params.rsiBuy)) params.rsiBuy = 30;
    if (isNaN(params.rsiSell)) params.rsiSell = 70;
    if ($('splitCheck').checked) params.splitPct = Math.min(90, Math.max(50, parseInt($('splitInput').value, 10) || 70));
    return params;
  }

  function minCandlesFor(params) {
    return params.rule === 'momentum' ? params.slowMa + params.momLookback + 2
      : params.rule === 'rsi' ? params.rsiPeriod + 2
      : params.spikeLookback + 3;
  }

  function poolAgeMinutes(row) {
    if (!row || !row.createdAt) return null;
    return Math.max(0, Math.round((Date.now() - new Date(row.createdAt).getTime()) / 60000));
  }

  // Candles for one pool: generated samples in demo mode, live OHLCV otherwise.
  function getCandlesFor(poolAddr, params, limit) {
    if (mode === 'demo') {
      var seed = 0;
      for (var i = 0; i < poolAddr.length; i++) seed = (seed * 31 + poolAddr.charCodeAt(i)) % 100000;
      return Promise.resolve(window.DEMO.demoCandles(seed || 42, limit, 0.001, 0.001, 0.06));
    }
    return fetchOhlcv(poolAddr, params.timeframe, limit);
  }

  function isPoolAddress(v) {
    return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(v || '');
  }

  function runBacktest() {
    var poolAddr = $('poolAddr').value.trim();
    var limit = Math.min(1000, Math.max(30, parseInt($('limitInput').value, 10) || 120));
    var params = collectParams();
    if (!poolAddr) { setStatus('Paste a pool address first (or pick a token in the Screener).', true); return; }
    if (!isPoolAddress(poolAddr)) {
      setStatus('That looks like a token name, not a pool address — pick a token in the Screener (Backtest button) or paste the pool address (base58, 32–44 characters).', true);
      return;
    }
    var minCandles = minCandlesFor(params);
    if (mode === 'demo') {
      getCandlesFor(poolAddr, params, limit).then(function (candles) {
        showBacktest(candles, params, 'Demo candles — ' + (selectedPool ? poolLabel(selectedPool) : shortAddr(poolAddr)));
        setStatus('Demo backtest — generated sample candles. Switch to Live for real OHLCV from the CoinGecko Onchain API.');
      });
      return;
    }
    setStatus('Fetching OHLCV for ' + shortAddr(poolAddr) + '…');
    getCandlesFor(poolAddr, params, limit)
      .then(function (candles) {
        if (!candles || candles.length < minCandles) {
          var age = poolAgeMinutes(selectedPool);
          var tip = params.timeframe !== 'minute'
            ? ' Try Minute candles — this pool is only ' + (age === null ? 'recent' : age < 60 ? age + ' minutes' : Math.round(age / 60) + ' hours') + ' old and has almost no ' + params.timeframe + ' history.'
            : '';
          setStatus('Not enough candles (' + (candles ? candles.length : 0) + ') — this pool is too new for this rule (needs ~' + minCandles + ').' + tip + ' Try shorter parameters or an older pool.', true);
          return;
        }
        showBacktest(candles, params, (selectedPool ? poolLabel(selectedPool) : shortAddr(poolAddr)) + ' — ' + params.timeframe + ' candles');
        setStatus('Live backtest — ' + candles.length + ' ' + params.timeframe + ' candles from the CoinGecko Onchain API.');
      })
      .catch(function (e) {
        setStatus('OHLCV request failed (' + e.message + '). Try again or switch to Demo mode.', true);
      });
  }

  // Compare all rules: run momentum, RSI and volume-spike on the SAME
  // candles with the SAME fee/slippage, and show the three results side by
  // side. Candles are fetched once, so the comparison is apples-to-apples
  // and costs one OHLCV request instead of three.
  function compareAllRules() {
    var poolAddr = $('poolAddr').value.trim();
    var limit = Math.min(1000, Math.max(30, parseInt($('limitInput').value, 10) || 120));
    var params = collectParams();
    if (!poolAddr) { setStatus('Paste a pool address first (or pick a token in the Screener).', true); return; }
    if (!isPoolAddress(poolAddr)) {
      setStatus('That looks like a token name, not a pool address — pick a token in the Screener (Backtest button) or paste the pool address (base58, 32–44 characters).', true);
      return;
    }
    switchTab('backtest');
    $('compareResults').classList.remove('hidden');
    $('compareBody').innerHTML = '<tr><td colspan="7" class="muted">Running all three rules…</td></tr>';
    $('compareSummary').textContent = '';
    setStatus('Comparing all three rules on ' + shortAddr(poolAddr) + '…');
    getCandlesFor(poolAddr, params, limit).then(function (candles) {
      if (!candles || !candles.length) {
        $('compareBody').innerHTML = '<tr><td colspan="7" class="muted">No candles for this pool. Try Minute candles or an older pool.</td></tr>';
        setStatus('Comparison failed — no candles returned.', true);
        return;
      }
      var rows = ['momentum', 'rsi', 'volspike'].map(function (rule) {
        var p = {};
        for (var k in params) p[k] = params[k];
        p.rule = rule;
        p.splitPct = 0; // the comparison is a single-run table, not a split report
        var need = minCandlesFor(p);
        if (candles.length < need) return { rule: rule, skipped: true, need: need };
        return { rule: rule, res: window.LTRBacktest.backtest(candles, p) };
      });
      renderCompare(rows, candles.length, params);
      setStatus('Comparison done — ' + (selectedPool ? selectedPool.symbol : shortAddr(poolAddr)) + ', ' + candles.length + ' ' + params.timeframe + ' candles, fee ' + params.feePct + '% + slippage ' + params.slippagePct + '%.');
    }).catch(function (e) {
      $('compareBody').innerHTML = '<tr><td colspan="7" class="muted">OHLCV request failed (' + esc(e.message) + '). Try again or switch to Demo mode.</td></tr>';
      setStatus('OHLCV request failed (' + e.message + '). Try again or switch to Demo mode.', true);
    });
  }

  function renderCompare(rows, candleCount, params) {
    var best = null, bestCount = 0;
    rows.forEach(function (r) { if (r.res && (best === null || r.res.stats.totalReturn > best)) best = r.res.stats.totalReturn; });
    rows.forEach(function (r) { if (r.res && r.res.stats.totalReturn === best) bestCount++; });
    var bestLabel = bestCount > 1 ? ' ★ best (tie)' : ' ★ best';
    $('compareBody').innerHTML = rows.map(function (r) {
      if (r.skipped) {
        return '<tr><td><b>' + RULE_LABELS[r.rule] + '</b></td><td colspan="6" class="muted">Not enough candles for this rule (needs ~' + r.need + ', got ' + candleCount + '). Try shorter parameters or more candles.</td></tr>';
      }
      var s = r.res.stats;
      var isBest = s.totalReturn === best;
      return '<tr><td><b>' + RULE_LABELS[r.rule] + (isBest ? bestLabel : '') + '</b></td>' +
        '<td class="num ' + (s.totalReturn >= 0 ? 'pos' : 'neg') + '">' + fmtPct(s.totalReturn * 100) + '</td>' +
        '<td class="num ' + (s.buyHoldReturn >= 0 ? 'pos' : 'neg') + '">' + fmtPct(s.buyHoldReturn * 100) + '</td>' +
        '<td class="num">' + s.numTrades + '</td>' +
        '<td class="num">' + (s.numTrades ? (s.winRate * 100).toFixed(0) + '%' : '—') + '</td>' +
        '<td class="num ' + (s.maxDrawdown < 0 ? 'neg' : '') + '">' + fmtPct(s.maxDrawdown * 100) + '</td>' +
        '<td class="num">' + fmtNum(s.sharpe) + '</td></tr>';
    }).join('');
    var ran = rows.filter(function (r) { return r.res; }).length;
    $('compareSummary').textContent = ran + ' of 3 rules ran on ' + candleCount + ' ' + params.timeframe + ' candles · fee ' + params.feePct + '% + slippage ' + params.slippagePct + '% per trade · buy & hold is the same for all three.';
  }

  // Cohort backtest: run the current rule on the top N visible screener
  // pools and summarise. The cohort is drawn from the pools listed right
  // now — pools that already rugged or delisted are NOT in it, so the
  // result is optimistic by construction (survivorship bias, disclosed in
  // the UI and README). One pool at a time, throttled like any other call.
  function runCohort() {
    var rows = applyFilters(pools);
    if (!rows.length) { setStatus('Nothing to test — no pools listed. Load the screener first.', true); return; }
    var n = Math.min(10, Math.max(1, parseInt($('cohortN').value, 10) || 5));
    var top = rows.slice(0, n);
    var limit = Math.min(1000, Math.max(30, parseInt($('limitInput').value, 10) || 120));
    var params = collectParams();
    var minCandles = minCandlesFor(params);
    var results = [], skipped = 0;
    $('cohortResults').classList.remove('hidden');
    $('cohortBody').innerHTML = '<tr><td colspan="6" class="muted">Running…</td></tr>';
    $('cohortSummary').textContent = '';
    var chain = Promise.resolve();
    top.forEach(function (row, idx) {
      chain = chain.then(function () {
        setStatus('Cohort: testing ' + row.symbol + ' (' + (idx + 1) + '/' + top.length + ')…');
        return getCandlesFor(row.pool, params, limit).then(function (candles) {
          if (!candles || candles.length < minCandles) { skipped++; return; }
          var res = window.LTRBacktest.backtest(candles, params);
          results.push({ symbol: row.symbol, res: res });
        }).catch(function () { skipped++; });
      });
    });
    chain.then(function () {
      if (!results.length) {
        $('cohortBody').innerHTML = '<tr><td colspan="6" class="muted">No pool had enough candles for this rule. Try Minute candles or an older list (trending pools).</td></tr>';
        setStatus('Cohort: no usable pools (' + skipped + ' skipped).', true);
        return;
      }
      var rets = results.map(function (r) { return r.res.stats.totalReturn; }).sort(function (a, b) { return a - b; });
      var median = rets[Math.floor(rets.length / 2)];
      var beat = results.filter(function (r) { return r.res.stats.totalReturn > r.res.stats.buyHoldReturn; }).length;
      var winRates = results.map(function (r) { return r.res.stats.winRate; }).sort(function (a, b) { return a - b; });
      $('cohortSummary').innerHTML =
        '<b>' + results.length + ' pools tested' + (skipped ? ' (' + skipped + ' skipped — too few candles)' : '') + '.</b> ' +
        'Median strategy return <b>' + fmtPct(median * 100) + '</b> · ' +
        beat + '/' + results.length + ' pools beat buy &amp; hold · ' +
        'median win rate ' + (winRates[Math.floor(winRates.length / 2)] * 100).toFixed(0) + '%.';
      $('cohortBody').innerHTML = results.map(function (r) {
        var s = r.res.stats;
        return '<tr><td><b>' + esc(r.symbol) + '</b></td>' +
          '<td class="num ' + (s.totalReturn >= 0 ? 'pos' : 'neg') + '">' + fmtPct(s.totalReturn * 100) + '</td>' +
          '<td class="num ' + (s.buyHoldReturn >= 0 ? 'pos' : 'neg') + '">' + fmtPct(s.buyHoldReturn * 100) + '</td>' +
          '<td class="num">' + s.numTrades + '</td>' +
          '<td class="num">' + (s.numTrades ? (s.winRate * 100).toFixed(0) + '%' : '—') + '</td>' +
          '<td class="num">' + fmtNum(s.sharpe) + '</td></tr>';
      }).join('');
      setStatus('Cohort done — ' + results.length + ' pools, median return ' + fmtPct(median * 100) + '. Remember: these are survivors only, so the cohort is optimistic.');
    });
  }

  function fmtNum(v) {
    if (v === null || v === undefined || isNaN(v)) return '—';
    if (!isFinite(v)) return '∞';
    return v.toFixed(2);
  }

  var RULE_LABELS = { momentum: 'Momentum', rsi: 'RSI mean reversion', volspike: 'Volume spike' };
  var RULE_HINTS = {
    momentum: 'Momentum rule: go long when the fast MA rises above the slow MA <em>and</em> the price change over the momentum lookback is above the minimum; exit (cash) when the fast MA falls below the slow MA. Trades execute at the next candle\'s close. Starting capital is normalised to 1.0. The round-trip fee plus the assumed slippage are charged once per completed trade, at exit.',
    rsi: 'RSI rule: go long when the RSI (Wilder\'s smoothing) falls below the buy level (oversold) and exit to cash when it rises above the sell level (overbought). Trades execute at the next candle\'s close. Starting capital is normalised to 1.0. The round-trip fee is charged once per completed trade, at exit.',
    volspike: 'Volume-spike rule: go long when a candle\'s volume is at least the spike multiple of the trailing mean volume (the trigger candle itself is excluded from the mean). Exit at the take-profit or stop-loss, checked on each candle\'s close. Trades execute at the next candle\'s close. Starting capital is normalised to 1.0. The round-trip fee is charged once per completed trade, at exit.'
  };

  function updateRuleUI() {
    var rule = $('ruleSelect').value;
    $('params-momentum').classList.toggle('hidden', rule !== 'momentum');
    $('params-rsi').classList.toggle('hidden', rule !== 'rsi');
    $('params-volspike').classList.toggle('hidden', rule !== 'volspike');
    $('ruleHint').innerHTML = RULE_HINTS[rule];
  }

  function showBacktest(candles, params, title) {
    var res = window.LTRBacktest.backtest(candles, params);
    var s = res.stats;
    $('btEmpty').classList.add('hidden');
    $('btResults').classList.remove('hidden');
    $('demoBadge').classList.toggle('hidden', mode !== 'demo');
    $('chartTitle').textContent = title + ' — ' + (RULE_LABELS[res.rule] || res.rule) + ' equity curve vs buy & hold (normalised to 1.0)';
    var stat = function (k, v, cls) {
      return '<div class="stat"><div class="k">' + k + '</div><div class="v ' + (cls || '') + '">' + v + '</div></div>';
    };
    // Fee and slippage are shown side by side with every result, per the
    // track's ask: "fees and slippage assumptions shown next to every result".
    $('statsGrid').innerHTML =
      stat('Strategy', RULE_LABELS[res.rule] || res.rule) +
      stat('Fee / trade', (res.feePct || 0) + '%') +
      stat('Slippage / trade', (res.slippagePct || 0) + '%') +
      stat('Strategy return', fmtPct(s.totalReturn * 100), s.totalReturn >= 0 ? 'pos' : 'neg') +
      stat('Buy & hold', fmtPct(s.buyHoldReturn * 100), s.buyHoldReturn >= 0 ? 'pos' : 'neg') +
      stat('Max drawdown', fmtPct(s.maxDrawdown * 100), s.maxDrawdown < 0 ? 'neg' : '') +
      stat('Trades', s.numTrades) +
      stat('Win rate', s.numTrades ? (s.winRate * 100).toFixed(0) + '%' : '—') +
      stat('Avg trade', s.numTrades ? fmtPct(s.avgTradeReturn * 100) : '—', s.numTrades && s.avgTradeReturn >= 0 ? 'pos' : (s.numTrades ? 'neg' : '')) +
      stat('Sharpe', fmtNum(s.sharpe), s.sharpe > 0 ? 'pos' : (s.sharpe < 0 ? 'neg' : '')) +
      stat('Sortino', fmtNum(s.sortino), s.sortino > 0 ? 'pos' : (s.sortino < 0 ? 'neg' : '')) +
      stat('Profit factor', s.profitFactor === null ? '—' : fmtNum(s.profitFactor)) +
      stat('Exposure', (s.exposure * 100).toFixed(0) + '% in market') +
      stat('Price vs peak', fmtPct(s.priceVsPeak * 100), s.priceVsPeak < -0.2 ? 'neg' : '') +
      stat('Candles', s.candles);
    var tb = $('tradesBody');
    tb.innerHTML = res.trades.length ? res.trades.map(function (t) {
      return '<tr><td>' + fmtDate(t.entryTs) + '</td><td>' + fmtDate(t.exitTs) + '</td>' +
        '<td class="num">' + fmtUsd(t.entryPrice) + '</td><td class="num">' + fmtUsd(t.exitPrice) + '</td>' +
        '<td class="num ' + (t.ret >= 0 ? 'pos' : 'neg') + '">' + fmtPct(t.ret * 100) + '</td></tr>';
    }).join('') : '<tr><td colspan="5" class="muted">No trades — the rule never triggered on this history. Loosen the filters or try another pool.</td></tr>';
    // In-sample / out-of-sample validation, when the split is enabled.
    var splitEl = $('splitResults');
    if (res.inSample && res.outSample) {
      var seg = function (label, segRes) {
        return '<div class="card"><h3>' + label + '</h3><div class="stats-grid">' +
          stat('Return', fmtPct(segRes.totalReturn * 100), segRes.totalReturn >= 0 ? 'pos' : 'neg') +
          stat('Trades', segRes.numTrades) +
          stat('Sharpe', fmtNum(segRes.sharpe)) +
          stat('Max drawdown', fmtPct(segRes.maxDrawdown * 100), segRes.maxDrawdown < 0 ? 'neg' : '') +
          '</div></div>';
      };
      splitEl.innerHTML = seg('In-sample — first ' + res.inSample.splitPct + '% of candles', res.inSample) +
        seg('Out-of-sample — last ' + res.outSample.splitPct + '% of candles', res.outSample) +
        '<p class="hint">Parameters were tuned on the full history in your head, not by the app — but the split still shows whether the rule held up on data it was not "trained" on. If out-of-sample is much worse than in-sample, the parameters are overfit.</p>';
      splitEl.classList.remove('hidden');
    } else {
      splitEl.classList.add('hidden');
      splitEl.innerHTML = '';
    }
    drawChart(res.equity, res.buyHold);
  }

  function drawChart(equity, bh) {
    var cv = $('chart');
    var ctx = cv.getContext('2d');
    var W = cv.width, H = cv.height, pad = 44;
    ctx.clearRect(0, 0, W, H);
    var all = equity.concat(bh);
    var max = Math.max.apply(null, all);
    var min = Math.min.apply(null, all);
    if (max === min) { max += 0.1; min -= 0.1; }
    var x = function (i, n) { return pad + (i / (n - 1)) * (W - pad - 12); };
    var y = function (v) { return H - pad - ((v - min) / (max - min)) * (H - pad - 20); };
    // gridlines + labels
    ctx.strokeStyle = '#2d333b'; ctx.fillStyle = '#8b949e'; ctx.font = '11px sans-serif';
    ctx.lineWidth = 1;
    for (var g = 0; g <= 4; g++) {
      var v = min + (max - min) * g / 4;
      var gy = y(v);
      ctx.beginPath(); ctx.moveTo(pad, gy); ctx.lineTo(W - 12, gy); ctx.stroke();
      ctx.fillText(v.toFixed(2) + 'x', 6, gy + 4);
    }
    var line = function (series, color) {
      ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.beginPath();
      series.forEach(function (v, i) { if (i === 0) ctx.moveTo(x(i, series.length), y(v)); else ctx.lineTo(x(i, series.length), y(v)); });
      ctx.stroke();
    };
    line(bh, '#8b949e');
    line(equity, '#2f81f7');
  }

  // ---------- tabs / mode / key ----------
  function switchTab(name) {
    document.querySelectorAll('.tab').forEach(function (t) { t.classList.toggle('active', t.dataset.tab === name); });
    $('tab-screener').classList.toggle('hidden', name !== 'screener');
    $('tab-backtest').classList.toggle('hidden', name !== 'backtest');
  }

  function updateModeUI() {
    var badge = $('modeBadge');
    badge.textContent = mode === 'live' ? 'LIVE DATA' : 'DEMO MODE';
    badge.classList.toggle('live', mode === 'live');
    $('modeBtn').textContent = mode === 'live' ? 'Switch to Demo data' : 'Switch to Live data';
    if (apiKey) $('apiKey').value = apiKey;
  }

  function init() {
    document.querySelectorAll('.tab').forEach(function (t) {
      t.addEventListener('click', function () { switchTab(t.dataset.tab); });
    });
    $('refreshBtn').addEventListener('click', function () { refreshScreener(true); });
    $('moreBtn').addEventListener('click', function () {
      if (mode === 'demo') { setStatus('Demo mode has a fixed sample list — switch to Live to page through real pools.'); return; }
      page += 1;
      refreshScreener(false);
    });
    ['minLiq', 'minVol', 'sortSelect', 'listSelect'].forEach(function (id) {
      $(id).addEventListener('change', function () {
        if (id === 'listSelect') refreshScreener(true); else renderScreener();
      });
    });
    $('runBtn').addEventListener('click', runBacktest);
    $('compareBtn').addEventListener('click', compareAllRules);
    $('cohortBtn').addEventListener('click', runCohort);
    $('ruleSelect').addEventListener('change', updateRuleUI);
    $('safetyAllBtn').addEventListener('click', checkAllSafety);
    $('safePresetBtn').addEventListener('click', function () { setSafePreset(!safeOnly); });
    $('watchBtn').addEventListener('click', function () {
      watchOnly = !watchOnly;
      updateWatchBtn();
      renderScreener();
      if (watchOnly) setStatus('Watchlist only — ' + Object.keys(watchlist).length + ' starred pool(s). Tap ☆ on any token to add or remove it.');
    });
    $('searchBtn').addEventListener('click', runSearch);
    $('clearSearchBtn').addEventListener('click', clearSearch);
    $('searchInput').addEventListener('keydown', function (e) { if (e.key === 'Enter') runSearch(); });
    $('autoToggleBtn').addEventListener('click', function () {
      autoRefresh = !autoRefresh;
      $('autoToggleBtn').textContent = autoRefresh ? 'Pause' : 'Resume';
      if (autoRefresh) resetAutoCountdown();
      updateAutoCountdown();
    });
    $('modeBtn').addEventListener('click', function () {
      mode = mode === 'live' ? 'demo' : 'live';
      updateModeUI();
      refreshScreener(true);
      loadSolPrice();
    });
    $('saveKeyBtn').addEventListener('click', function () {
      var v = $('apiKey').value.trim();
      if (!v) { setStatus('Paste your CoinGecko API key first.', true); return; }
      apiKey = v;
      localStorage.setItem(KEY_STORE, v);
      setStatus('Key saved in this browser only. It is never sent anywhere except as an x-cg-pro-api-key header to CoinGecko.');
      loadSolPrice();
    });
    $('clearKeyBtn').addEventListener('click', function () {
      apiKey = '';
      localStorage.removeItem(KEY_STORE);
      $('apiKey').value = '';
      setStatus('Key cleared from this browser.');
      loadSolPrice();
    });
    var qs = new URLSearchParams(location.search);
    if (qs.get('live') === '1') mode = 'live';
    if (apiKey) $('apiKey').value = apiKey;
    updateModeUI();
    updateRuleUI();
    var ruleQ = qs.get('rule');
    if (ruleQ && ['momentum', 'rsi', 'volspike'].indexOf(ruleQ) !== -1) {
      $('ruleSelect').value = ruleQ;
      updateRuleUI();
    }
    if (qs.get('safety')) pendingSafety = qs.get('safety');
    if (qs.get('cohort') === '1') pendingCohort = true;
    if (qs.get('compare') === '1') pendingCompare = true;
    if (qs.get('safefilter') === '1') pendingSafePreset = true;
    if (qs.get('search')) {
      searchQuery = qs.get('search');
      $('searchInput').value = searchQuery;
      $('clearSearchBtn').classList.remove('hidden');
    }
    updateWatchBtn();
    updateAutoCountdown();
    startAutoRefresh();
    refreshScreener(true);
    loadSolPrice();
    // Deep links: ?tab=backtest&autobacktest=1 opens the backtester and runs
    // a backtest on the first pool (handy for previews and screenshots).
    // ?safety=all | <index> | <symbol> checks safety for the matching row(s).
    // ?tab=backtest&cohort=1 runs the cohort backtest on the visible pools.
    // ?tab=backtest&compare=1 runs the compare-all-rules table on the first
    // pool. ?safefilter=1 turns the safe-tokens preset on. ?search=BONK
    // searches pools by name/symbol.
    if (qs.get('tab')) switchTab(qs.get('tab'));
    if (qs.get('autobacktest') && pools.length) selectPool(pools[0]);
    if (pendingSafety && mode === 'demo') {
      var sp = pendingSafety; pendingSafety = null; runSafetyDeepLink(sp);
    }
    if (pendingCohort && mode === 'demo') {
      pendingCohort = false; runCohort();
    }
  }

  // Test hooks (used by the /tmp verification harness; harmless in prod).
  window.LTRTest = { normalisePool: normalisePool, prettyDex: prettyDex, poolLabel: poolLabel };

  document.addEventListener('DOMContentLoaded', init);
})();
