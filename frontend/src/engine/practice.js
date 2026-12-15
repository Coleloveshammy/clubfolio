// Practice data: 15 fictional stocks with simulated monthly returns.
// Deterministic (seeded) so classes see the same numbers every time.
// Returns follow the market model r = a + b·m + e with known a and b,
// which makes it a good check that the regression recovers them.

const COMPANIES = [
  // ticker, name, sector, beta, alpha (annual), resid sd (monthly), price, div yield, market cap, screens
  ['NVLT', 'Novalight Semiconductors', 'Technology', 1.45, 0.04, 0.07, 182.4, 0.002, 310e9, []],
  ['CLDW', 'Cloudwise Software', 'Technology', 1.2, 0.02, 0.06, 96.1, 0.0, 48e9, []],
  ['STRM', 'Streamhouse Media', 'Communication', 1.1, -0.01, 0.065, 41.75, 0.0, 22e9, []],
  ['MDCR', 'Medicore Health', 'Health Care', 0.7, 0.015, 0.045, 128.3, 0.018, 95e9, []],
  ['GNVX', 'Genovix Biotech', 'Health Care', 1.25, 0.0, 0.09, 63.2, 0.0, 7.5e9, []],
  ['FRBK', 'First Riverbank', 'Financials', 1.05, 0.005, 0.05, 54.6, 0.034, 31e9, []],
  ['SHLD', 'Shieldcap Insurance', 'Financials', 0.75, 0.01, 0.04, 88.9, 0.026, 18e9, []],
  ['TRKR', 'Trekker Outdoor', 'Consumer Discretionary', 1.3, 0.01, 0.07, 72.15, 0.008, 9e9, []],
  ['LKST', 'Lakeside Casinos', 'Consumer Discretionary', 1.5, -0.02, 0.08, 38.4, 0.015, 6e9, ['gambling']],
  ['GRNL', 'Greenleaf Foods', 'Consumer Staples', 0.55, 0.01, 0.035, 61.8, 0.031, 40e9, []],
  ['HRVB', 'Harvest Brewing', 'Consumer Staples', 0.65, 0.0, 0.04, 47.2, 0.029, 25e9, ['alcohol']],
  ['MRLT', 'Meridian Leaf', 'Consumer Staples', 0.5, 0.02, 0.04, 52.9, 0.065, 70e9, ['tobacco']],
  ['AXDF', 'Axiom Defense', 'Industrials & Materials', 0.85, 0.02, 0.045, 214.6, 0.021, 120e9, ['weapons']],
  ['PTRX', 'Petrex Energy', 'Energy', 1.0, 0.01, 0.075, 109.5, 0.041, 210e9, ['fossil']],
  ['BRKU', 'Brookline Utilities', 'Utilities', 0.4, 0.005, 0.03, 66.3, 0.039, 36e9, []],
];

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normal(rand) {
  const u = Math.max(rand(), 1e-12);
  const v = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/** @returns {{market:Array<{month:string,ret:number}>, stocks:any[], rf:number}} */
export function practiceData(seed = 2024) {
  const rand = mulberry32(seed);
  const months = [];
  for (let y = 2021; y <= 2025; y++) for (let m = 1; m <= 12; m++) months.push(`${y}-${String(m).padStart(2, '0')}`);
  const market = months.map((month) => ({ month, ret: 0.0075 + 0.045 * normal(rand) }));
  const stocks = COMPANIES.map(([ticker, name, sector, beta, alpha, sd, price, divYield, marketCap, screens]) => ({
    ticker,
    name,
    sector,
    price,
    divYield,
    marketCap,
    screens,
    trueBeta: beta,
    trueAlpha: alpha,
    returns: market.map(({ month, ret }) => ({ month, ret: alpha / 12 + beta * ret + sd * normal(rand) })),
  }));
  return { market, stocks, rf: 0.04, source: 'practice' };
}

export const PRACTICE_TICKERS = COMPANIES.map((c) => c[0]);
