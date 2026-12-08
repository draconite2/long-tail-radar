// Unit tests for the Long Tail Radar engine — run with: node test-backtest.js
// No dependencies, no network. Exit code 0 = all pass.
var bt = require('./backtest.js');
var safety = require('./safety.js');
global.window = {};
require('./demo-data.js');
var DEMO = global.window.DEMO;

var passed = 0, failed = 0;
function check(name, cond, extra) {
  if (cond) { passed++; console.log('  ok  ' + name); }
  else { failed++; console.log('FAIL  ' + name + (extra !== undefined ? '  (' + extra + ')' : '')); }
}
function approx(a, b, tol) { return Math.abs(a - b) <= tol; }

// ---------- helpers ----------
function flatCandles(n, price, vol) {
  var out = [];
  for (var i = 0; i < n; i++) out.push([1000000 + i * 86400, price, price, price, price, vol || 1000]);
  return out;
}
function trendCandles(n, start, dailyPct, vol) {
  var out = [], p = start;
  for (var i = 0; i < n; i++) {
    out.push([1000000 + i * 86400, p, p, p, p, vol || 1000]);
    p = p * (1 + dailyPct);
  }
  return out;
}

// ---------- SMA ----------
console.log('SMA');
check('sma([1..5],3) = [null,null,2,3,4]',
  JSON.stringify(bt.sma([1, 2, 3, 4, 5], 3)) === JSON.stringify([null, null, 2, 3, 4]));

// ---------- RSI ----------
console.log('RSI');
var up = trendCandles(30, 1, 0.03);
var dn = trendCandles(30, 1, -0.03);
var rsiUp = bt.rsi(up.map(function (c) { return c[4]; }), 14);
var rsiDn = bt.rsi(dn.map(function (c) { return c[4]; }), 14);
check('RSI of steady rise > 70', rsiUp[29] > 70, 'got ' + rsiUp[29]);
check('RSI of steady fall < 30', rsiDn[29] < 30, 'got ' + rsiDn[29]);
check('RSI null before period', rsiUp[13] === null && rsiUp[14] !== null);

// ---------- Momentum (fee = 0, matches the original engine's behaviour) ----------
console.log('Momentum rule');
var upCandles = DEMO.demoCandles(7, 120, 0.001, 0.01, 0.02);
var m0 = bt.backtest(upCandles, { rule: 'momentum', feePct: 0, slowMa: 20, momLookback: 7, minMomPct: 0 });
check('uptrend: trades happen', m0.stats.numTrades >= 1, 'trades=' + m0.stats.numTrades);
check('uptrend: strategy return positive', m0.stats.totalReturn > 0, 'ret=' + m0.stats.totalReturn.toFixed(3));
check('uptrend: strategy lags buy & hold (trend lag)', m0.stats.totalReturn < m0.stats.buyHoldReturn);
check('uptrend: win rate high', m0.stats.winRate >= 0.5, 'win=' + m0.stats.winRate);
check('equity series length = candles', m0.equity.length === upCandles.length);

var flat = flatCandles(120, 1.0);
var mf = bt.backtest(flat, { rule: 'momentum', feePct: 0, slowMa: 20, momLookback: 7, minMomPct: 0 });
check('flat market: 0 trades', mf.stats.numTrades === 0, 'trades=' + mf.stats.numTrades);
check('flat market: return 0', mf.stats.totalReturn === 0);

// ---------- Fees ----------
console.log('Fees');
var mFee = bt.backtest(upCandles, { rule: 'momentum', feePct: 0.3, slowMa: 20, momLookback: 7, minMomPct: 0 });
check('fee 0.3% lowers return vs fee 0', mFee.stats.totalReturn < m0.stats.totalReturn,
  'fee0=' + m0.stats.totalReturn.toFixed(4) + ' fee0.3=' + mFee.stats.totalReturn.toFixed(4));
var expectedDrag = 0.003 * m0.stats.numTrades;
check('each trade return is exactly 0.3% lower with fees',
  m0.trades.every(function (t, i) { return approx(t.ret - mFee.trades[i].ret, 0.003, 1e-9); }));
check('equity drag is positive and bounded by fee x trades x peak equity',
  (m0.stats.totalReturn - mFee.stats.totalReturn) > 0 &&
  (m0.stats.totalReturn - mFee.stats.totalReturn) <= 0.003 * m0.stats.numTrades * (1 + m0.stats.buyHoldReturn + 0.5),
  'drag=' + (m0.stats.totalReturn - mFee.stats.totalReturn).toFixed(4) + ' trades=' + m0.stats.numTrades);
check('fee is recorded on trades', mFee.trades.every(function (t) { return t.feePct === 0.3; }));

// ---------- RSI rule ----------
console.log('RSI rule');
var vShape = trendCandles(25, 1, -0.04).concat(trendCandles(25, 1 * Math.pow(0.96, 25), 0.04));
var rsiRes = bt.backtest(vShape, { rule: 'rsi', feePct: 0, rsiPeriod: 14, rsiBuy: 30, rsiSell: 70 });
check('V-shape: RSI rule trades at least once', rsiRes.stats.numTrades >= 1, 'trades=' + rsiRes.stats.numTrades);
check('V-shape: RSI trade is profitable (bought the dip)', rsiRes.trades.length && rsiRes.trades[0].ret > 0,
  'first ret=' + (rsiRes.trades[0] ? rsiRes.trades[0].ret.toFixed(3) : 'none'));
var rsiFlat = bt.backtest(flat, { rule: 'rsi', feePct: 0, rsiPeriod: 14, rsiBuy: 30, rsiSell: 70 });
check('flat market: RSI rule 0 trades', rsiFlat.stats.numTrades === 0);

// ---------- Volume-spike rule ----------
console.log('Volume-spike rule');
var spike = flatCandles(30, 1.0, 1000);
// one 5x volume candle, then a +30% rally over 10 candles
spike.push([1000000 + 30 * 86400, 1.0, 1.0, 1.0, 1.0, 5000]);
var p = 1.0;
for (var k = 0; k < 10; k++) {
  p = p * 1.03;
  spike.push([1000000 + (31 + k) * 86400, p / 1.03, p, p / 1.03, p, 1000]);
}
for (var m = 0; m < 20; m++) {
  spike.push([1000000 + (41 + m) * 86400, p, p, p, p, 1000]);
}
var vs = bt.backtest(spike, { rule: 'volspike', feePct: 0, spikeLookback: 10, spikeMult: 4, takeProfitPct: 25, stopLossPct: 15 });
check('spike: entry triggers', vs.stats.numTrades >= 1, 'trades=' + vs.stats.numTrades);
check('spike: take-profit exits near +25%', vs.trades.length && approx(vs.trades[0].ret, 0.25, 0.06),
  'ret=' + (vs.trades[0] ? vs.trades[0].ret.toFixed(3) : 'none'));
var vsFee = bt.backtest(spike, { rule: 'volspike', feePct: 0.3, spikeLookback: 10, spikeMult: 4, takeProfitPct: 25, stopLossPct: 15 });
check('spike: fee reduces the trade return', vsFee.trades.length && vsFee.trades[0].ret < vs.trades[0].ret);
var vsFlat = bt.backtest(flat, { rule: 'volspike', feePct: 0, spikeLookback: 10, spikeMult: 4 });
check('flat market, flat volume: spike rule 0 trades', vsFlat.stats.numTrades === 0);

// ---------- Safety scorer ----------
console.log('Safety scorer');
var pools = DEMO.pools;
function safetyOf(sym) {
  var pool = pools.filter(function (x) { return x.symbol === sym; })[0];
  return safety.scoreSafety(pool.safety);
}
var ducky = safetyOf('DUCKY');
check('DUCKY (honeypot) scores 0', ducky.score === 0, 'score=' + ducky.score);
check('DUCKY grade is Honeypot', ducky.grade === 'Honeypot');
var hodl = safetyOf('HODL');
check('HODL (clean) is Low risk', hodl.grade === 'Low risk' && hodl.score >= 80, 'score=' + hodl.score);
var mooncat = safetyOf('MOONCAT');
check('MOONCAT (clean) scores >= 90', mooncat.score >= 90, 'score=' + mooncat.score);
var wagmi = safetyOf('WAGMI');
check('WAGMI (all unknown) lands mid-range', wagmi.score >= 30 && wagmi.score <= 60, 'score=' + wagmi.score);
var pepe = safetyOf('PEPE2');
check('PEPE2 (mixed) is Elevated risk', pepe.grade === 'Elevated risk', 'score=' + pepe.score + ' grade=' + pepe.grade);
var pumpkin = safetyOf('PUMPKIN');
check('PUMPKIN (risky) is High risk', pumpkin.grade === 'High risk', 'score=' + pumpkin.score + ' grade=' + pumpkin.grade);

// Live BONK shape (verified 3 Dec 2026 via GeckoTerminal, no key)
var bonk = safety.scoreSafety({
  gt_score: 62.367142857142866, is_honeypot: 'unknown', mint_authority: 'no',
  freeze_authority: 'no',
  holders: { count: 1021279, distribution_percentage: { top_10: '40.5678', '11_20': '9.8109', '21_40': '11.7017', rest: '37.9196' } },
  developer_holding_percentage: '0.0', gt_verified: true
});
check('BONK live shape scores 65-75 (Moderate)', bonk.score >= 65 && bonk.score <= 75 && bonk.grade === 'Moderate risk',
  'score=' + bonk.score + ' grade=' + bonk.grade);
check('BONK holders count parsed', bonk.holdersCount === 1021279);
check('mint authority costs 20 pts', (function () {
  var clean = safety.scoreSafety({ gt_score: 80, is_honeypot: 'no', mint_authority: 'no', freeze_authority: 'no', holders: { count: 5000, distribution_percentage: { top_10: '10' } }, developer_holding_percentage: '0' });
  var minty = safety.scoreSafety({ gt_score: 80, is_honeypot: 'no', mint_authority: 'yes', freeze_authority: 'no', holders: { count: 5000, distribution_percentage: { top_10: '10' } }, developer_holding_percentage: '0' });
  return clean.score - minty.score === 20;
})());
check('missing data does not crash', safety.scoreSafety({}).score >= 0 && safety.scoreSafety(null).score >= 0);

// ---------- Momentum fast/slow crossover (fix 1) ----------
console.log('Momentum fast/slow crossover');
function choppyCandles() { // rise 40d, sharp 15d drop, rise 40d — fast MA must react
  var out = [], p = 1.0, t = 1000000;
  function push(days, pct) { for (var i = 0; i < days; i++) { out.push([t, p, p, p, p, 1000]); p *= (1 + pct); t += 86400; } }
  push(40, 0.02); push(15, -0.03); push(40, 0.02);
  return out;
}
var choppy = choppyCandles();
var mFast7 = bt.backtest(choppy, { rule: 'momentum', feePct: 0, slowMa: 20, fastMa: 7, momLookback: 7, minMomPct: 0 });
var mFast15 = bt.backtest(choppy, { rule: 'momentum', feePct: 0, slowMa: 20, fastMa: 15, momLookback: 7, minMomPct: 0 });
check('changing fastMa changes the result', mFast7.stats.numTrades !== mFast15.stats.numTrades || Math.abs(mFast7.stats.totalReturn - mFast15.stats.totalReturn) > 1e-9,
  'fast7 trades=' + mFast7.stats.numTrades + ' ret=' + mFast7.stats.totalReturn.toFixed(3) + ' fast15 trades=' + mFast15.stats.numTrades + ' ret=' + mFast15.stats.totalReturn.toFixed(3));
check('choppy series: both fast settings trade (exit the drop, re-enter the recovery)', mFast7.stats.numTrades >= 2 && mFast15.stats.numTrades >= 2,
  'fast7=' + mFast7.stats.numTrades + ' fast15=' + mFast15.stats.numTrades);
check('fastMa >= slowMa is clamped, no crash, trades still happen', (function () {
  var r = bt.backtest(upCandles, { rule: 'momentum', feePct: 0, slowMa: 20, fastMa: 25, momLookback: 7, minMomPct: 0 });
  return r.stats.numTrades >= 1;
})());
check('flat market: crossover never triggers', bt.backtest(flat, { rule: 'momentum', feePct: 0, slowMa: 20, fastMa: 7, momLookback: 7, minMomPct: 0 }).stats.numTrades === 0);

// ---------- Slippage (fix 3) ----------
console.log('Slippage');
var mSlip = bt.backtest(upCandles, { rule: 'momentum', feePct: 0.3, slippagePct: 0.5, slowMa: 20, fastMa: 7, momLookback: 7, minMomPct: 0 });
check('fee 0.3% + slippage 0.5% lowers each trade return by exactly 0.8% vs no cost',
  m0.trades.length === mSlip.trades.length && m0.trades.every(function (t, i) { return approx(t.ret - mSlip.trades[i].ret, 0.008, 1e-9); }));
check('costPct recorded as fee + slippage', mSlip.costPct === 0.8 && mSlip.slippagePct === 0.5 && mSlip.feePct === 0.3);
check('slippage defaults to 0 (old fee tests unaffected)', mFee.slippagePct === 0 && mFee.costPct === 0.3);

// ---------- Volume-spike high/low exits ----------
console.log('Volume-spike high/low exits');
var spikeHL = flatCandles(30, 1.0, 1000);
spikeHL.push([1000000 + 30 * 86400, 1.0, 1.0, 1.0, 1.0, 5000]); // trigger candle
// Entry executes at the close of candle 31 (1.10). Its high (1.40) is above
// the +25% take-profit (1.375) even though its close (1.10) is not.
spikeHL.push([1000000 + 31 * 86400, 1.0, 1.40, 0.99, 1.10, 1000]);
for (var h = 0; h < 20; h++) spikeHL.push([1000000 + (32 + h) * 86400, 1.10, 1.10, 1.10, 1.10, 1000]);
var vsHL = bt.backtest(spikeHL, { rule: 'volspike', feePct: 0, spikeLookback: 10, spikeMult: 4, takeProfitPct: 25, stopLossPct: 15 });
check('intraday high above TP exits the trade at the next close', vsHL.stats.numTrades === 1 && vsHL.trades[0].exitIdx === 32,
  'trades=' + vsHL.stats.numTrades + ' exitIdx=' + (vsHL.trades[0] ? vsHL.trades[0].exitIdx : 'none'));
// Same setup, but the low dips below the -15% stop-loss while the close stays up.
var spikeSL = flatCandles(30, 1.0, 1000);
spikeSL.push([1000000 + 30 * 86400, 1.0, 1.0, 1.0, 1.0, 5000]);
spikeSL.push([1000000 + 31 * 86400, 1.0, 1.12, 0.80, 1.05, 1000]);
for (var s2 = 0; s2 < 20; s2++) spikeSL.push([1000000 + (32 + s2) * 86400, 1.05, 1.05, 1.05, 1.05, 1000]);
var vsSL = bt.backtest(spikeSL, { rule: 'volspike', feePct: 0, spikeLookback: 10, spikeMult: 4, takeProfitPct: 25, stopLossPct: 15 });
check('intraday low below SL exits the trade at the next close', vsSL.stats.numTrades === 1 && vsSL.trades[0].exitIdx === 32,
  'trades=' + vsSL.stats.numTrades + ' exitIdx=' + (vsSL.trades[0] ? vsSL.trades[0].exitIdx : 'none'));

// ---------- Risk metrics (fix 7) ----------
console.log('Risk metrics');
var rmUp = bt.riskMetrics([1, 1.1, 1.2, 1.3], [], 365, 0.5);
check('rising equity: Sharpe > 0', rmUp.sharpe > 0, 'sharpe=' + rmUp.sharpe.toFixed(2));
check('rising equity: Sortino > Sharpe (no downside candles)', rmUp.sortino > rmUp.sharpe);
check('flat equity: Sharpe 0, Sortino 0', (function () {
  var r = bt.riskMetrics([1, 1, 1, 1], [], 365, 0);
  return r.sharpe === 0 && r.sortino === 0;
})());
check('profit factor 6 on known trades', (function () {
  var r = bt.riskMetrics([1, 1.1, 1.05, 1.25], [{ ret: 0.1 }, { ret: -0.05 }, { ret: 0.2 }], 365, 1);
  return approx(r.profitFactor, 6, 1e-9);
})());
check('profit factor null with no trades', bt.riskMetrics([1, 1.05], [], 365, 0).profitFactor === null);
check('profit factor Infinity with wins only', bt.riskMetrics([1, 1.1], [{ ret: 0.1 }], 365, 1).profitFactor === Infinity);
check('exposure passed through', rmUp.exposure === 0.5);
check('periodsPerYear by timeframe', bt.periodsPerYear('minute') === 525600 && bt.periodsPerYear('hour') === 8760 && bt.periodsPerYear('day') === 365);
check('backtest stats carry Sharpe/Sortino/PF/exposure/priceVsPeak', (function () {
  var s = m0.stats;
  return typeof s.sharpe === 'number' && typeof s.sortino === 'number' &&
    (s.profitFactor === null || typeof s.profitFactor === 'number') &&
    s.exposure > 0 && s.exposure <= 1 && s.priceVsPeak <= 0 && s.priceVsPeak > -1;
})());
check('flat market exposure is 0', mf.stats.exposure === 0);

// ---------- In-sample / out-of-sample split (fix 7) ----------
console.log('In-sample / out-of-sample split');
var mSplit = bt.backtest(upCandles, { rule: 'momentum', feePct: 0, slowMa: 20, fastMa: 7, momLookback: 7, minMomPct: 0, splitPct: 70 });
check('split 70: in-sample 84 candles, out-of-sample 36', mSplit.inSample && mSplit.inSample.candles === 84 && mSplit.outSample && mSplit.outSample.candles === 36,
  'is=' + (mSplit.inSample && mSplit.inSample.candles) + ' oos=' + (mSplit.outSample && mSplit.outSample.candles));
check('split: trades partition exactly across the cut', mSplit.inSample.numTrades + mSplit.outSample.numTrades === mSplit.stats.numTrades,
  'is=' + mSplit.inSample.numTrades + ' oos=' + mSplit.outSample.numTrades + ' total=' + mSplit.stats.numTrades);
check('split: both segments report Sharpe', typeof mSplit.inSample.sharpe === 'number' && typeof mSplit.outSample.sharpe === 'number');
check('no splitPct: inSample/outSample are null', m0.inSample === null && m0.outSample === null);
check('splitPct out of range is ignored', (function () {
  var r = bt.backtest(upCandles, { rule: 'momentum', feePct: 0, slowMa: 20, fastMa: 7, splitPct: 95 });
  return r.inSample === null && r.outSample === null;
})());

// ---------- Plain-language safety summary ----------
console.log('Safety summary (plain-language explanation)');
check('DUCKY summary flags the honeypot', ducky.summary && ducky.summary.toLowerCase().indexOf('honeypot') !== -1, ducky.summary);
check('HODL summary says mint authority is disabled', hodl.summary.indexOf('mint authority is disabled') !== -1, hodl.summary);
check('WAGMI summary says almost nothing is published', wagmi.summary.indexOf('Almost nothing is published') !== -1, wagmi.summary);
check('BONK summary notes the unknown honeypot status', bonk.summary.indexOf('honeypot status is unknown') !== -1, bonk.summary);
check('PUMPKIN summary warns about active mint authority', pumpkin.summary.indexOf('mint authority is still active') !== -1, pumpkin.summary);
check('every demo pool gets a non-empty summary', pools.every(function (p) {
  var s = safety.scoreSafety(p.safety).summary;
  return s && s.length > 20;
}));
check('empty input still gets a summary, no crash', (function () {
  var s = safety.scoreSafety({}).summary;
  return s && s.indexOf('Almost nothing is published') !== -1;
})());

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
