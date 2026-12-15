// Client for the ClubFolio FastAPI backend.

const BASE = (import.meta.env && import.meta.env.VITE_API_BASE) || '';

async function call(path, opts = {}) {
  let res;
  try {
    res = await fetch(`${BASE}${path}`, opts);
  } catch {
    throw new Error('Could not reach the ClubFolio server. Is the backend running? (see README: uvicorn app.main:app --port 8000)');
  }
  let body = null;
  try {
    body = await res.json();
  } catch {
    /* not JSON */
  }
  if (!res.ok) {
    const msg = body && (body.detail || body.message);
    throw new Error(typeof msg === 'string' ? msg : `Server error ${res.status} on ${path}`);
  }
  return body;
}

const q = (tickers) => encodeURIComponent(tickers.join(','));

export const api = {
  screen: (body) => call('/api/screen', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  history: (tickers) => call(`/api/history?tickers=${q(tickers)}`),
  quote: (tickers) => call(`/api/quote?tickers=${q(tickers)}`),
  riskfree: () => call('/api/riskfree'),
};

/**
 * Full live-market load: screen → history → quotes → risk-free.
 * Returns data in the same shape as practiceData() plus `dropped` and `notes`.
 */
export async function loadLiveMarket(profile, ownedTickers, n, onProgress = () => {}) {
  onProgress('Screening the S&P 500 for your club (the first run of the day downloads 5 years of prices and can take about a minute)…');
  const scr = await api.screen({
    sectors: profile.sectors,
    screens: profile.screens,
    avoid: profile.avoid,
    consider: profile.consider,
    owned: ownedTickers,
    goal: profile.goal,
    size: profile.size,
    n,
  });
  const tickers = scr.candidates.map((c) => c.ticker);
  if (!tickers.length) throw new Error('No stocks matched your filters. Allow more sectors or relax the values screens.');
  return loadLiveTickers(tickers, onProgress, { candidates: scr.candidates, notes: scr.notes || [] });
}

/**
 * Load an exact list of tickers (no screening): history → quotes → risk-free.
 * Used after screening, and to rebuild a shared setup with the same stocks.
 */
export async function loadLiveTickers(tickers, onProgress = () => {}, { candidates = [], notes = [] } = {}) {
  onProgress(`Downloading monthly returns for ${tickers.length} stocks and SPY…`);
  const hist = await api.history(tickers);
  onProgress('Fetching latest prices and dividend yields…');
  const kept = Object.keys(hist.series);
  const [quotes, rf] = await Promise.all([
    kept.length ? api.quote(kept) : Promise.resolve({ quotes: {}, dropped: [] }),
    api.riskfree().catch(() => ({ rf: null })),
  ]);
  const months = hist.months;
  const market = months.map((month, i) => ({ month, ret: hist.market.returns[i] }));
  const info = Object.fromEntries(candidates.map((c) => [c.ticker, c]));
  const dropped = [...hist.dropped, ...quotes.dropped];
  const stocks = [];
  for (const t of kept) {
    const qt = quotes.quotes[t];
    if (!qt) continue;
    const c = info[t] || {};
    const sector = c.sector || qt.sector;
    if (!sector) {
      dropped.push({ ticker: t, reason: 'Unknown sector.' });
      continue;
    }
    stocks.push({
      ticker: t,
      name: c.name || qt.name || t,
      sector,
      subIndustry: c.subIndustry || qt.subIndustry || '',
      screens: c.screens || qt.screens || [],
      price: qt.price,
      divYield: qt.divYield || 0,
      marketCap: qt.marketCap,
      reason: c.reason || '',
      returns: months.map((month, i) => ({ month, ret: hist.series[t][i] })).filter((r) => r.ret !== null),
    });
  }
  if (!stocks.length) throw new Error('None of the stocks could be loaded from Yahoo Finance.');
  return {
    source: 'live',
    market,
    stocks,
    rf: rf.rf ?? 0.04,
    rfSource: rf.rf != null ? rf.source : 'default 4% (T-bill rate unavailable)',
    asOf: hist.asOf,
    dropped,
    notes,
  };
}
