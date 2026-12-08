// Pure safety scorer for CoinGecko Token Info data — no DOM, no network.
// Works in the browser and in Node.
// Input: the `attributes` object of GET /onchain/networks/{network}/tokens/{address}/info
// (CoinGecko Onchain API / GeckoTerminal). Verified live shape (BONK, 3 Dec 2026):
//   gt_score (number 0-100), is_honeypot ("yes"|"no"|"unknown"),
//   mint_authority / freeze_authority ("yes"|"no"),
//   holders: { count, distribution_percentage: { top_10, "11_20", "21_40", rest } },
//   developer_holding_percentage (numeric string), gt_verified (bool).
// Output: { score 0-100, grade, risk, honeypot, gtScore, holdersCount, top10Pct,
//           mintAuthority, freezeAuthority, devHoldingPct, gtVerified, signals[] }
// Signals carry their points so the UI can show the breakdown.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LTRSafety = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function toNum(v) {
    if (v === null || v === undefined || v === '') return null;
    var n = parseFloat(v);
    return isNaN(n) ? null : n;
  }

  // Normalise a "yes" / "no" / "unknown" field (string or boolean) to
  // 'yes' | 'no' | 'unknown'.
  function tri(v) {
    if (v === true || v === 'yes' || v === 'Yes' || v === 'YES') return 'yes';
    if (v === false || v === 'no' || v === 'No' || v === 'NO') return 'no';
    return 'unknown';
  }

  function gradeFor(score, honeypot) {
    if (honeypot === 'yes') return { grade: 'Honeypot', risk: 'critical', css: 'crit' };
    if (score >= 80) return { grade: 'Low risk', risk: 'low', css: 'good' };
    if (score >= 60) return { grade: 'Moderate risk', risk: 'moderate', css: 'warn' };
    if (score >= 40) return { grade: 'Elevated risk', risk: 'elevated', css: 'warn' };
    return { grade: 'High risk', risk: 'high', css: 'bad' };
  }

  // One plain-language sentence (or two) explaining WHY the token scored
  // that way, derived from the per-signal breakdown already computed. Shown
  // under the score in the UI so a non-technical reader does not have to
  // decode the weights table.
  function buildSummary(signals, honeypot) {
    if (honeypot === 'yes') return 'Flagged as a honeypot — selling may be impossible. Do not buy.';
    var byKey = {};
    signals.forEach(function (s) { byKey[s.key] = s; });
    // Note: signal `status` is 'good' | 'warn' | 'bad' | 'unknown' — the
    // raw yes/no/unknown values live in the scorer, not here.
    var good = [], bad = [], unknown = [];
    if (byKey.honeypot && byKey.honeypot.status === 'good') good.push('not a honeypot');
    if (byKey.mint && byKey.mint.status === 'good') good.push('mint authority is disabled');
    else if (byKey.mint && byKey.mint.status === 'bad') bad.push('mint authority is still active — supply can be inflated');
    if (byKey.freeze && byKey.freeze.status === 'good') good.push('freeze authority is disabled');
    else if (byKey.freeze && byKey.freeze.status === 'bad') bad.push('freeze authority is still active — holdings can be frozen');
    if (byKey.gtscore && byKey.gtscore.status === 'good') good.push('trust score is high');
    else if (byKey.gtscore && byKey.gtscore.status === 'bad') bad.push('trust score is very low');
    if (byKey.holders && byKey.holders.status === 'good') good.push('many holders');
    else if (byKey.holders && byKey.holders.status === 'bad') bad.push('very few holders');
    if (byKey.top10 && (byKey.top10.status === 'bad' || byKey.top10.status === 'warn')) bad.push('top 10 holders own a large share');
    if (byKey.dev && byKey.dev.status === 'bad') bad.push('developer holds a large share');
    else if (byKey.dev && byKey.dev.status === 'warn') bad.push('developer holds a sizeable share');
    if (byKey.honeypot && byKey.honeypot.status === 'unknown') unknown.push('honeypot status is unknown');
    if (byKey.mint && byKey.mint.status === 'unknown') unknown.push('mint authority is unknown');
    if (byKey.freeze && byKey.freeze.status === 'unknown') unknown.push('freeze authority is unknown');
    if (byKey.gtscore && byKey.gtscore.status === 'unknown') unknown.push('no trust score published');
    if (byKey.holders && byKey.holders.status === 'unknown') unknown.push('holder count not published');
    if (byKey.top10 && byKey.top10.status === 'unknown') unknown.push('holder distribution not published');
    if (byKey.dev && byKey.dev.status === 'unknown') unknown.push('developer holding not published');
    if (!good.length && !bad.length) return 'Almost nothing is published for this token — the score is low because nothing is verified.';
    var parts = [];
    if (good.length) parts.push('Good: ' + good.join(', ') + '.');
    if (bad.length) parts.push('Watch out: ' + bad.join(', ') + '.');
    if (unknown.length) parts.push('Unknown: ' + unknown.join(', ') + '.');
    return parts.join(' ');
  }

  // Weights sum to 100. Developer holding is an adjustment on top.
  function scoreSafety(attrs) {
    attrs = attrs || {};
    var signals = [];
    var score = 0;

    // 1. Honeypot — 25 pts. A honeypot is an automatic fail.
    var honeypot = tri(attrs.is_honeypot);
    var hpPts = honeypot === 'no' ? 25 : honeypot === 'unknown' ? 10 : 0;
    score += hpPts;
    signals.push({
      key: 'honeypot', label: 'Honeypot check',
      status: honeypot === 'no' ? 'good' : honeypot === 'yes' ? 'bad' : 'unknown',
      detail: honeypot === 'no' ? 'Not a honeypot — sells are not blocked'
        : honeypot === 'yes' ? 'Flagged as a honeypot — selling may be impossible'
        : 'Honeypot status unknown for this token',
      points: hpPts, max: 25
    });

    // 2. Mint authority — 20 pts. If the dev can still mint, supply is uncapped.
    var mint = tri(attrs.mint_authority);
    var mintPts = mint === 'no' ? 20 : mint === 'unknown' ? 8 : 0;
    score += mintPts;
    signals.push({
      key: 'mint', label: 'Mint authority',
      status: mint === 'no' ? 'good' : mint === 'yes' ? 'bad' : 'unknown',
      detail: mint === 'no' ? 'Mint authority disabled — supply cannot be inflated'
        : mint === 'yes' ? 'Mint authority still active — new tokens can be minted'
        : 'Mint authority status unknown',
      points: mintPts, max: 20
    });

    // 3. Freeze authority — 15 pts. A live freeze authority can lock holders out.
    var freeze = tri(attrs.freeze_authority);
    var frzPts = freeze === 'no' ? 15 : freeze === 'unknown' ? 6 : 0;
    score += frzPts;
    signals.push({
      key: 'freeze', label: 'Freeze authority',
      status: freeze === 'no' ? 'good' : freeze === 'yes' ? 'bad' : 'unknown',
      detail: freeze === 'no' ? 'Freeze authority disabled — holdings cannot be frozen'
        : freeze === 'yes' ? 'Freeze authority still active — accounts can be frozen'
        : 'Freeze authority status unknown',
      points: frzPts, max: 15
    });

    // 4. GT trust score — 20 pts, scaled from CoinGecko's 0-100 gt_score.
    var gt = toNum(attrs.gt_score);
    var gtPts = gt === null ? 8 : Math.round(gt / 100 * 20);
    score += gtPts;
    signals.push({
      key: 'gtscore', label: 'GeckoTerminal trust score',
      status: gt === null ? 'unknown' : gt >= 60 ? 'good' : gt >= 30 ? 'warn' : 'bad',
      detail: gt === null ? 'No GT score published for this token'
        : 'GT score ' + gt.toFixed(1) + ' / 100 (liquidity, volume, age, community)',
      points: gtPts, max: 20
    });

    // 5. Top-10 holder concentration — 10 pts.
    var holders = attrs.holders || {};
    var dist = holders.distribution_percentage || {};
    var top10 = toNum(dist.top_10);
    var topPts = top10 === null ? 4 : top10 < 20 ? 10 : top10 < 40 ? 6 : top10 < 60 ? 3 : 0;
    score += topPts;
    signals.push({
      key: 'top10', label: 'Top-10 holder concentration',
      status: top10 === null ? 'unknown' : top10 < 20 ? 'good' : top10 < 40 ? 'warn' : 'bad',
      detail: top10 === null ? 'Holder distribution not published'
        : 'Top 10 holders own ' + top10.toFixed(1) + '% of supply' +
          (top10 >= 60 ? ' — a few wallets can crash the price' : ''),
      points: topPts, max: 10
    });

    // 6. Holder count — 10 pts.
    var count = toNum(holders.count);
    var cntPts = count === null ? 4 : count >= 10000 ? 10 : count >= 1000 ? 7 : count >= 100 ? 4 : 2;
    score += cntPts;
    signals.push({
      key: 'holders', label: 'Holder count',
      status: count === null ? 'unknown' : count >= 1000 ? 'good' : count >= 100 ? 'warn' : 'bad',
      detail: count === null ? 'Holder count not published'
        : count.toLocaleString('en-US') + ' holders',
      points: cntPts, max: 10
    });

    // 7. Developer holding — adjustment, not a scored component.
    var dev = toNum(attrs.developer_holding_percentage);
    var devAdj = 0;
    if (dev !== null) devAdj = dev > 20 ? -10 : dev > 10 ? -5 : 0;
    score += devAdj;
    signals.push({
      key: 'dev', label: 'Developer holding',
      status: dev === null ? 'unknown' : dev > 20 ? 'bad' : dev > 10 ? 'warn' : 'good',
      detail: dev === null ? 'Developer holding not published'
        : 'Developer holds ' + dev.toFixed(1) + '% of supply' +
          (dev > 20 ? ' — large dev bag, dump risk' : dev > 10 ? ' — sizeable dev bag' : ''),
      points: devAdj, max: 0
    });

    if (honeypot === 'yes') score = 0; // honeypot is an automatic fail
    score = Math.max(0, Math.min(100, Math.round(score)));
    var g = gradeFor(score, honeypot);

    return {
      score: score,
      grade: g.grade,
      risk: g.risk,
      css: g.css,
      summary: buildSummary(signals, honeypot),
      honeypot: honeypot,
      gtScore: gt,
      holdersCount: count,
      top10Pct: top10,
      mintAuthority: mint,
      freezeAuthority: freeze,
      devHoldingPct: dev,
      gtVerified: !!attrs.gt_verified,
      signals: signals
    };
  }

  return { scoreSafety: scoreSafety, gradeFor: gradeFor, tri: tri };
});
