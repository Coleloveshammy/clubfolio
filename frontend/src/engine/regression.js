// Return statistics and forecasts. All inputs are monthly simple returns
// (0.01 = 1%); forecasts are annual.

export const mean = (xs) => xs.reduce((a, v) => a + v, 0) / xs.length;

export function variance(xs, sample = true) {
  const m = mean(xs);
  return xs.reduce((a, v) => a + (v - m) ** 2, 0) / (xs.length - (sample ? 1 : 0));
}

export const stdev = (xs) => Math.sqrt(variance(xs));

/**
 * Ordinary least squares y = alpha + beta·x.
 * @returns {{alpha:number, beta:number, r2:number, n:number, residSd:number, seBeta:number}}
 */
export function ols(x, y) {
  const n = Math.min(x.length, y.length);
  if (n < 3) throw new Error('Need at least 3 observations for a regression');
  const mx = mean(x.slice(0, n));
  const my = mean(y.slice(0, n));
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    sxx += (x[i] - mx) ** 2;
    sxy += (x[i] - mx) * (y[i] - my);
    syy += (y[i] - my) ** 2;
  }
  const beta = sxx > 0 ? sxy / sxx : 0;
  const alpha = my - beta * mx;
  let sse = 0;
  for (let i = 0; i < n; i++) sse += (y[i] - alpha - beta * x[i]) ** 2;
  const r2 = syy > 0 ? 1 - sse / syy : 0;
  const residSd = Math.sqrt(sse / Math.max(1, n - 2));
  const seBeta = sxx > 0 ? residSd / Math.sqrt(sxx) : NaN;
  return { alpha, beta, r2, n, residSd, seBeta };
}

/**
 * Pair a stock's returns with the market's for the months both have.
 * @param {{month:string, ret:number}[]} stock
 * @param {{month:string, ret:number}[]} market
 */
export function alignReturns(stock, market) {
  const mk = new Map(market.map((r) => [r.month, r.ret]));
  const months = [];
  const x = [];
  const y = [];
  for (const r of stock) {
    if (mk.has(r.month) && Number.isFinite(r.ret) && Number.isFinite(mk.get(r.month))) {
      months.push(r.month);
      x.push(mk.get(r.month));
      y.push(r.ret);
    }
  }
  return { months, x, y };
}

/**
 * Regression of a stock on the market, with annualized alpha.
 * Expected annual return = alpha·12 + beta × forecast market return.
 */
export function marketModel(stock, market) {
  const { months, x, y } = alignReturns(stock, market);
  const fit = ols(x, y);
  return { ...fit, alphaAnnual: fit.alpha * 12, months, x, y };
}

export const capmForecast = (alphaAnnual, beta, marketReturn) => alphaAnnual + beta * marketReturn;

/** Annualized historical mean (monthly mean × 12). */
export const historicalMeanForecast = (rets) => mean(rets) * 12;

/**
 * AR(1): r_t = c + φ·r_{t-1} + e. Forecast the next 12 months by iterating
 * the fitted equation from the latest return and summing.
 */
export function ar1Forecast(rets) {
  if (rets.length < 4) return { c: 0, phi: 0, forecast: historicalMeanForecast(rets) };
  const fit = ols(rets.slice(0, -1), rets.slice(1));
  const c = fit.alpha;
  // Keep the forecast stable when the estimate is explosive.
  const phi = Math.max(-0.95, Math.min(0.95, fit.beta));
  let r = rets[rets.length - 1];
  let total = 0;
  for (let k = 0; k < 12; k++) {
    r = c + phi * r;
    total += r;
  }
  return { c, phi, forecast: total };
}

/** Monthly returns from an ascending list of {month, close}. */
export function pricesToReturns(points) {
  const out = [];
  for (let i = 1; i < points.length; i++) {
    const p0 = points[i - 1].close;
    const p1 = points[i].close;
    if (p0 > 0 && Number.isFinite(p1)) out.push({ month: points[i].month, ret: p1 / p0 - 1 });
  }
  return out;
}

/** Fit every forecast method for one stock. */
export function forecastStock(stock, market, marketReturn, method = 'capm') {
  const mm = marketModel(stock.returns, market);
  const rets = stock.returns.map((r) => r.ret);
  const hist = historicalMeanForecast(rets);
  const ar = ar1Forecast(rets);
  const capm = capmForecast(mm.alphaAnnual, mm.beta, marketReturn);
  const forecast = method === 'mean' ? hist : method === 'ar1' ? ar.forecast : capm;
  return {
    alpha: mm.alphaAnnual,
    beta: mm.beta,
    r2: mm.r2,
    n: mm.n,
    seBeta: mm.seBeta,
    residSd: mm.residSd,
    capm,
    hist,
    ar1: ar.forecast,
    phi: ar.phi,
    forecast,
    scatter: { x: mm.x, y: mm.y, months: mm.months, alphaMonthly: mm.alpha },
  };
}
