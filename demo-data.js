// Demo data so the app works with no API key and no network.
// Values are illustrative samples in the shape of the CoinGecko Onchain API
// (GeckoTerminal) responses. Nothing here is real market data.
window.DEMO = (function () {
  var pools = [
    { name: "MOONCAT / SOL", symbol: "MOONCAT", dex: "Raydium", pair: "MOONCAT/SOL", price: 0.0004123, ch1h: 12.4, ch24h: 148.2, vol24: 284500, liq: 96400, fdv: 412300, txns: 1842, ageH: 5, pool: "DemoPairA1111111111111111111111111111111", token: "DemoMoonCatMint11111111111111111111111111" },
    { name: "PEPE2 / SOL", symbol: "PEPE2", dex: "PumpSwap", pair: "PEPE2/SOL", price: 0.00000871, ch1h: -4.1, ch24h: 86.5, vol24: 193200, liq: 61200, fdv: 87100, txns: 1204, ageH: 9, pool: "DemoPairB1111111111111111111111111111111", token: "DemoPepe2Mint111111111111111111111111111" },
    { name: "SOLARA / SOL", symbol: "SOLARA", dex: "Orca", pair: "SOLARA/SOL", price: 0.0214, ch1h: 3.2, ch24h: 41.7, vol24: 152800, liq: 121500, fdv: 214000, txns: 966, ageH: 14, pool: "DemoPairC1111111111111111111111111111111", token: "DemoSolaraMint11111111111111111111111111" },
    { name: "DUCKY / SOL", symbol: "DUCKY", dex: "Pump.fun", pair: "DUCKY/SOL", price: 0.0000931, ch1h: -9.8, ch24h: -22.3, vol24: 98400, liq: 44800, fdv: 93100, txns: 743, ageH: 21, pool: "DemoPairD1111111111111111111111111111111", token: "DemoDuckyMint111111111111111111111111111" },
    { name: "GIGGLE / SOL", symbol: "GIGGLE", dex: "Meteora", pair: "GIGGLE/SOL", price: 0.00187, ch1h: 1.1, ch24h: 18.9, vol24: 76400, liq: 88900, fdv: 187000, txns: 512, ageH: 30, pool: "DemoPairE1111111111111111111111111111111", token: "DemoGiggleMint11111111111111111111111111" },
    { name: "WAGMI / SOL", symbol: "WAGMI", dex: "Raydium CLMM", pair: "WAGMI/SOL", price: 0.000551, ch1h: 6.7, ch24h: 63.4, vol24: 61100, liq: 31200, fdv: 55100, txns: 488, ageH: 44, pool: "DemoPairF1111111111111111111111111111111", token: "DemoWagmiMint111111111111111111111111111" },
    { name: "HODL / SOL", symbol: "HODL", dex: "Orca", pair: "HODL/SOL", price: 0.00412, ch1h: -1.4, ch24h: -8.6, vol24: 42300, liq: 156000, fdv: 412000, txns: 301, ageH: 52, pool: "DemoPairG1111111111111111111111111111111", token: "DemoHodlMint1111111111111111111111111111" },
    { name: "PUMPKIN / SOL", symbol: "PUMPKIN", dex: "Pump.fun", pair: "PUMPKIN/SOL", price: 0.000021, ch1h: 22.5, ch24h: 210.0, vol24: 35800, liq: 18900, fdv: 21000, txns: 267, ageH: 3, pool: "DemoPairH1111111111111111111111111111111", token: "DemoPumpkinMint1111111111111111111111111" }
  ];

  // Sample Token Info safety data, in the shape of the CoinGecko Onchain API
  // GET /networks/solana/tokens/{address}/info `attributes` object.
  // Deliberately varied so every risk grade shows up in demo mode.
  var demoSafety = {
    MOONCAT: { gt_score: 78.4, is_honeypot: "no", mint_authority: "no", freeze_authority: "no", holders: { count: 12400, distribution_percentage: { top_10: "18.2", "11_20": "9.1", "21_40": "12.4", rest: "60.3" } }, developer_holding_percentage: "0.5", gt_verified: true },
    PEPE2: { gt_score: 61.2, is_honeypot: "unknown", mint_authority: "no", freeze_authority: "yes", holders: { count: 8300, distribution_percentage: { top_10: "34.0", "11_20": "11.2", "21_40": "10.8", rest: "44.0" } }, developer_holding_percentage: "4.0", gt_verified: false },
    SOLARA: { gt_score: 84.1, is_honeypot: "no", mint_authority: "no", freeze_authority: "no", holders: { count: 21000, distribution_percentage: { top_10: "12.0", "11_20": "8.4", "21_40": "9.9", rest: "69.7" } }, developer_holding_percentage: "0.0", gt_verified: true },
    DUCKY: { gt_score: 12.6, is_honeypot: "yes", mint_authority: "yes", freeze_authority: "yes", holders: { count: 320, distribution_percentage: { top_10: "71.3", "11_20": "8.2", "21_40": "6.1", rest: "14.4" } }, developer_holding_percentage: "28.0", gt_verified: false },
    GIGGLE: { gt_score: 66.0, is_honeypot: "no", mint_authority: "yes", freeze_authority: "no", holders: { count: 5400, distribution_percentage: { top_10: "26.5", "11_20": "10.0", "21_40": "11.5", rest: "52.0" } }, developer_holding_percentage: "1.2", gt_verified: false },
    WAGMI: { gt_score: null, is_honeypot: "unknown", mint_authority: "unknown", freeze_authority: "unknown", holders: { count: null, distribution_percentage: {} }, developer_holding_percentage: null, gt_verified: false },
    HODL: { gt_score: 88.3, is_honeypot: "no", mint_authority: "no", freeze_authority: "no", holders: { count: 95000, distribution_percentage: { top_10: "9.4", "11_20": "6.2", "21_40": "8.8", rest: "75.6" } }, developer_holding_percentage: "0.0", gt_verified: true },
    PUMPKIN: { gt_score: 33.7, is_honeypot: "unknown", mint_authority: "yes", freeze_authority: "yes", holders: { count: 410, distribution_percentage: { top_10: "58.2", "11_20": "9.6", "21_40": "7.4", rest: "24.8" } }, developer_holding_percentage: "15.0", gt_verified: false }
  };

  // Enrich demo pools with buy/sell split + createdAt (derived from ageH).
  pools.forEach(function (p) {
    p.buys = Math.round(p.txns * 0.6);
    p.sells = p.txns - p.buys;
    p.createdAt = new Date(Date.now() - p.ageH * 3600000).toISOString();
    p.safety = demoSafety[p.symbol] || null;
  });
  function seededRandom(seed) {
    var s = seed;
    return function () {
      s = (s * 1664525 + 1013904223) % 4294967296;
      return s / 4294967296;
    };
  }

  // Generate daily candles: [timestamp, open, high, low, close, volume]
  function demoCandles(seed, count, startPrice, drift, vol) {
    var rnd = seededRandom(seed);
    var candles = [];
    var price = startPrice;
    var day = 86400;
    var now = Math.floor(Date.now() / 1000);
    var start = now - count * day;
    for (var i = 0; i < count; i++) {
      var open = price;
      var shock = (rnd() - 0.5) * 2 * vol + drift;
      var close = Math.max(open * (1 + shock), open * 0.5);
      var high = Math.max(open, close) * (1 + rnd() * vol * 0.5);
      var low = Math.min(open, close) * (1 - rnd() * vol * 0.5);
      var volume = Math.round(20000 + rnd() * 180000);
      candles.push([start + i * day, open, high, low, close, volume]);
      price = close;
    }
    return candles;
  }

  return { pools: pools, demoCandles: demoCandles };
})();
