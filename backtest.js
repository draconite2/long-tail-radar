// Pure backtest engine — no DOM, no network. Works in the browser and in Node.
// Candles: [[timestamp, open, high, low, close, volume], ...] oldest first.
// Rules (params.rule):
//   'momentum' — long when the fast MA is above the slow MA AND the price
//                 change over the momentum lookback beats the minimum;
//                 exit to cash when the fast MA falls below the slow MA.
//                 (fastMa must be < slowMa; if not, it is clamped to slowMa-1.)
//   'rsi'      — mean reversion: long when RSI(period) < buy level (default 30),
//                 exit to cash when RSI > sell level (default 70).
//   'volspike' — breakout: long when volume >= spikeMult x the trailing mean
//                 volume (lookback buckets, trigger bucket excluded from the
//                 mean); exit at take-profit / stop-loss, checked against the
//                 candle's high (TP) and low (SL) — not just the close.
// Signals are computed on candle i-1 and executed at the close of candle i.
// Starting capital is normalised to 1.0.
// Costs: params.feePct (round-trip fee %) and params.slippagePct (assumed
// slippage %) are charged together, once per completed trade, at exit, and
// are reflected in both the equity curve and the reported per-trade return.
// Risk metrics (Sharpe/Sortino/profit factor/exposure) are computed from the
// equity series and the trade list. An optional in-sample/out-of-sample
// split (params.splitPct, e.g. 70) reports both segments separately so
// parameters cannot be silently overfit on the full history.
// Survivorship note: the engine tests whatever candles it is given. Candles
// come from pools the screener lists (pools that exist now) or from an
// address the user pastes — including dead pools. A single-pool result is
// one survivor's story, not evidence about the rule. See README.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LTRBacktest = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Simple moving average of closes, aligned to the last candle of each window.
  // Returns an array the same length as closes, with null before the window is full.
  function sma(closes, period) {
    var out = new Array(closes.length).fill(null);
    var sum = 0;
    for (var i = 0; i < closes.length; i++) {
      sum += closes[i];
      if (i >= period) sum -= closes[i - period];
      if (i >= period - 1) out[i] = sum / period;
    }
    return out;
  }

  // Wilder's RSI (0-100), aligned to closes, null before the first value.
  function rsi(closes, period) {
    var out = new Array(closes.length).fill(null);
    if (closes.length <= period) return out;
    var gain = 0, loss = 0, i;
    for (i = 1; i <= period; i++) {
      var d = closes[i] - closes[i - 1];
      if (d > 0) gain += d; else loss -= d;
    }
    var avgGain = gain / period, avgLoss = loss / period;
    out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
    for (var j = period + 1; j < closes.length; j++) {
      var dj = closes[j] - closes[j - 1];
      var g = dj > 0 ? dj : 0, l = dj < 0 ? -dj : 0;
      avgGain = (avgGain * (period - 1) + g) / period;
      avgLoss = (avgLoss * (period - 1) + l) / period;
      out[j] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
    }
    return out;
  }

  function mean(arr, from, to) { // mean of arr[from..to] inclusive
    var s = 0, n = 0;
    for (var i = from; i <= to; i++) { s += arr[i]; n++; }
    return n ? s / n : 0;
  }

  // Periods per year for annualising Sharpe/Sortino (crypto trades 24/7).
  function periodsPerYear(timeframe) {
    if (timeframe === 'minute') return 365 * 24 * 60;
    if (timeframe === 'hour') return 365 * 24;
    return 365; // 'day' (default)
  }

  // Risk metrics from an equity series (normalised, first element 1.0) and a
  // trade list. Returns Sharpe/Sortino annualised, profit factor and the
  // exposure fraction passed in (fraction of candles spent in the market).
  // Sharpe/Sortino are 0 when the series is flat; Sortino is Infinity when
  // there is positive mean return and no downside candle; profit factor is
  // null when there are no trades, Infinity when there are wins and no losses.
  function riskMetrics(equity, trades, ppy, exposure) {
    var rets = [];
    for (var i = 1; i < equity.length; i++) rets.push(equity[i] / equity[i - 1] - 1);
    var n = rets.length, m = 0, j;
    for (j = 0; j < n; j++) m += rets[j];
    m = n ? m / n : 0;
    var variance = 0;
    for (j = 0; j < n; j++) variance += (rets[j] - m) * (rets[j] - m);
    variance = n ? variance / n : 0;
    var std = Math.sqrt(variance);
    var downside = 0;
    for (j = 0; j < n; j++) { var d = Math.min(rets[j], 0); downside += d * d; }
    downside = n ? Math.sqrt(downside / n) : 0;
    var ann = Math.sqrt(ppy || 365);
    var sharpe = std === 0 ? 0 : (m / std) * ann;
    var sortino = downside === 0 ? (m > 0 ? Infinity : 0) : (m / downside) * ann;
    var grossWin = 0, grossLoss = 0;
    trades.forEach(function (t) { if (t.ret > 0) grossWin += t.ret; else grossLoss += -t.ret; });
    var profitFactor = trades.length === 0 ? null
      : grossLoss === 0 ? (grossWin > 0 ? Infinity : null)
      : grossWin / grossLoss;
    return { sharpe: sharpe, sortino: sortino, profitFactor: profitFactor, exposure: exposure || 0 };
  }

  // Stats for one contiguous segment: equity slice (first element 1.0),
  // trades whose exit candle falls in the segment, and the position held
  // during each candle of the segment (1 = in market, 0 = cash).
  function segmentStats(equity, trades, positions, ppy) {
    var totalReturn = equity.length ? equity[equity.length - 1] / equity[0] - 1 : 0;
    var peak = equity[0] || 1, maxDd = 0;
    for (var i = 0; i < equity.length; i++) {
      if (equity[i] > peak) peak = equity[i];
      var dd = equity[i] / peak - 1;
      if (dd < maxDd) maxDd = dd;
    }
    var wins = trades.filter(function (t) { return t.ret > 0; }).length;
    var rm = riskMetrics(equity, trades, ppy, 0);
    var exposure = positions && positions.length
      ? positions.reduce(function (a, p) { return a + p; }, 0) / positions.length
      : 0;
    return {
      // Candle count comes from the positions slice: the out-of-sample equity
      // slice carries one extra leading point (the normalised starting value).
      candles: positions && positions.length ? positions.length : Math.max(0, equity.length - 1),
      totalReturn: totalReturn,
      maxDrawdown: maxDd,
      numTrades: trades.length,
      winRate: trades.length ? wins / trades.length : 0,
      sharpe: rm.sharpe,
      sortino: rm.sortino,
      profitFactor: rm.profitFactor,
      exposure: exposure
    };
  }

  function backtest(candles, params) {
    params = params || {};
    var rule = params.rule || 'momentum';
    var feePct = params.feePct || 0;
    var slipPct = params.slippagePct || 0;
    var cost = (feePct + slipPct) / 100; // total round-trip cost, charged at exit
    var timeframe = params.timeframe || 'day';
    var ppy = periodsPerYear(timeframe);
    var closes = candles.map(function (c) { return c[4]; });
    var highs = candles.map(function (c) { return c[2]; });
    var lows = candles.map(function (c) { return c[3]; });
    var volumes = candles.map(function (c) { return c[5] || 0; });
    var n = closes.length;

    // Per-rule parameters (defaults in the UI).
    var slowPeriod = params.slowMa || 20;
    var fastPeriod = params.fastMa || 7;
    if (fastPeriod >= slowPeriod) fastPeriod = Math.max(2, slowPeriod - 1);
    var lookback = params.momLookback || 7;
    var minMom = (params.minMomPct || 0) / 100;
    var rsiPeriod = params.rsiPeriod || 14;
    var rsiBuy = params.rsiBuy === undefined ? 30 : params.rsiBuy;
    var rsiSell = params.rsiSell === undefined ? 70 : params.rsiSell;
    var spikeLookback = params.spikeLookback || 10;
    var spikeMult = params.spikeMult || 4;
    var tp = (params.takeProfitPct === undefined ? 25 : params.takeProfitPct) / 100;
    var sl = (params.stopLossPct === undefined ? 15 : params.stopLossPct) / 100;

    var slow = rule === 'momentum' ? sma(closes, slowPeriod) : null;
    var fast = rule === 'momentum' ? sma(closes, fastPeriod) : null;
    var rsiArr = rule === 'rsi' ? rsi(closes, rsiPeriod) : null;
    var startIdx = rule === 'momentum' ? Math.max(slowPeriod - 1, lookback)
      : rule === 'rsi' ? rsiPeriod
      : spikeLookback; // volspike needs `spikeLookback` prior volumes

    var equity = [1.0];
    var bh = [1.0];
    var positions = [0]; // position held during candle i (0 = cash, 1 = long)
    var position = 0; // 0 = cash, 1 = long
    var trades = [];
    var openTrade = null;

    // Desired position after the signal computed on candle `prev`.
    function decide(prev) {
      if (prev < startIdx) return position;
      if (rule === 'momentum') {
        if (slow[prev] === null || fast[prev] === null) return position;
        var mom = closes[prev] / closes[prev - lookback] - 1;
        if (fast[prev] > slow[prev] && mom >= minMom) return 1;
        if (fast[prev] < slow[prev]) return 0;
        return position;
      }
      if (rule === 'rsi') {
        var r = rsiArr[prev];
        if (r === null) return position;
        if (position === 0 && r < rsiBuy) return 1;
        if (position === 1 && r > rsiSell) return 0;
        return position;
      }
      // volspike — exits checked against the candle's high (TP) and low (SL),
      // so an intraday spike that closes back down still counts as an exit.
      if (position === 0) {
        var base = mean(volumes, prev - spikeLookback, prev - 1);
        if (base > 0 && volumes[prev] >= spikeMult * base) return 1;
        return 0;
      }
      if (openTrade) {
        if (highs[prev] >= openTrade.entryPrice * (1 + tp)) return 0;
        if (lows[prev] <= openTrade.entryPrice * (1 - sl)) return 0;
      }
      return 1;
    }

    function closeTrade(idx, price) {
      openTrade.exitIdx = idx;
      openTrade.exitPrice = price;
      openTrade.exitTs = candles[idx][0];
      openTrade.ret = price / openTrade.entryPrice - 1 - cost;
      openTrade.feePct = feePct;
      openTrade.slippagePct = slipPct;
      trades.push(openTrade);
      openTrade = null;
    }

    for (var i = 1; i < n; i++) {
      var prev = i - 1;
      var prevPos = position;
      var sig = decide(prev);
      var closedNow = false;
      if (sig !== position) {
        if (sig === 1) {
          openTrade = { entryIdx: i, entryPrice: closes[i], entryTs: candles[i][0] };
        } else if (openTrade) {
          closeTrade(i, closes[i]);
          closedNow = true;
        }
        position = sig;
      }
      positions.push(prevPos);
      // The candle's return accrues to the position held during it (prevPos);
      // the round-trip cost (fee + slippage) is charged once, at exit.
      var prevEq = equity[equity.length - 1];
      var mult = prevPos === 1 ? closes[i] / closes[i - 1] : 1;
      if (closedNow) mult *= (1 - cost);
      equity.push(prevEq * mult);
      bh.push(closes[i] / closes[0]);
    }
    if (openTrade) {
      closeTrade(n - 1, closes[n - 1]);
      // Cost on the forced final exit.
      equity[equity.length - 1] *= (1 - cost);
    }

    var totalReturn = equity[equity.length - 1] - 1;
    var bhReturn = bh[bh.length - 1] - 1;
    var peak = equity[0];
    var maxDd = 0;
    for (var j = 0; j < equity.length; j++) {
      if (equity[j] > peak) peak = equity[j];
      var dd = equity[j] / peak - 1;
      if (dd < maxDd) maxDd = dd;
    }
    var wins = trades.filter(function (t) { return t.ret > 0; }).length;
    var avgTrade = trades.length
      ? trades.reduce(function (a, t) { return a + t.ret; }, 0) / trades.length
      : 0;
    var maxClose = Math.max.apply(null, closes);
    var priceVsPeak = closes[n - 1] / maxClose - 1;
    var rm = riskMetrics(equity, trades, ppy, positions.reduce(function (a, p) { return a + p; }, 0) / n);

    // In-sample / out-of-sample split. Trades are attributed by exit candle:
    // a trade that exits in the out-of-sample window counts there (its entry
    // may be in-sample — the split is a reporting cut, not a trade filter).
    var inSample = null, outSample = null;
    var splitPct = params.splitPct || 0;
    if (splitPct >= 10 && splitPct <= 90) {
      var k = Math.floor(n * splitPct / 100);
      if (k >= 10 && n - k >= 5) {
        var isTrades = trades.filter(function (t) { return t.exitIdx < k; });
        var oosTrades = trades.filter(function (t) { return t.exitIdx >= k; });
        var oosEquity = equity.slice(k - 1).map(function (v) { return v / equity[k - 1]; });
        inSample = segmentStats(equity.slice(0, k), isTrades, positions.slice(0, k), ppy);
        inSample.splitPct = splitPct;
        outSample = segmentStats(oosEquity, oosTrades, positions.slice(k), ppy);
        outSample.splitPct = 100 - splitPct;
      }
    }

    return {
      rule: rule,
      feePct: feePct,
      slippagePct: slipPct,
      costPct: feePct + slipPct,
      timeframe: timeframe,
      periodsPerYear: ppy,
      equity: equity,
      buyHold: bh,
      trades: trades,
      inSample: inSample,
      outSample: outSample,
      stats: {
        candles: n,
        totalReturn: totalReturn,
        buyHoldReturn: bhReturn,
        maxDrawdown: maxDd,
        numTrades: trades.length,
        winRate: trades.length ? wins / trades.length : 0,
        avgTradeReturn: avgTrade,
        sharpe: rm.sharpe,
        sortino: rm.sortino,
        profitFactor: rm.profitFactor,
        exposure: rm.exposure,
        priceVsPeak: priceVsPeak
      }
    };
  }

  return { sma: sma, rsi: rsi, backtest: backtest, riskMetrics: riskMetrics, segmentStats: segmentStats, periodsPerYear: periodsPerYear };
});
