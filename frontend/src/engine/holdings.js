// Club profile filters and the current-holdings snapshot.

import { limitViolations } from './portfolio.js';

/**
 * Mark which stocks the optimizer may buy. Stocks stay in the list (allowed=false)
 * so owned-but-excluded positions can be sold under the sell limit.
 */
export function applyProfile(stocks, profile) {
  const avoid = new Set(profile.avoid || []);
  const sectors = new Set(profile.sectors || []);
  const screens = new Set(profile.screens || []);
  return stocks.map((s) => {
    let reason = null;
    if (avoid.has(s.ticker)) reason = 'on your avoid list';
    else if (!sectors.has(s.sector)) reason = `${s.sector} is not an allowed sector`;
    else if ((s.screens || []).some((x) => screens.has(x))) reason = `fails your ${s.screens.filter((x) => screens.has(x)).join(', ')} screen`;
    return { ...s, allowed: !reason, excludedReason: reason };
  });
}

/**
 * Value the club's current positions.
 * @param {Array<{ticker:string, shares:number, cost:number|null}>} holdings
 * @param {Array} stocks       stocks with price, beta, mu, sector, divYield, allowed
 * @param {object} limits
 * @param {number} newCash     cash being added
 * @param {number} existingCash cash already in the account
 */
export function holdingsSnapshot(holdings, stocks, limits, { newCash = 0, existingCash = 0, rf = 0 } = {}) {
  const byTicker = new Map(stocks.map((s) => [s.ticker, s]));
  const rows = holdings.map((h) => {
    const s = byTicker.get(h.ticker);
    const price = s?.price ?? h.cost ?? 0;
    const value = h.shares * price;
    const costTotal = h.cost !== null && h.cost !== undefined ? h.cost * h.shares : null;
    return {
      ...h,
      tracked: !!s && s.price > 0,
      price,
      value,
      gain: costTotal !== null ? value - costTotal : null,
      gainPct: costTotal ? value / costTotal - 1 : null,
      beta: s?.beta,
      mu: s?.mu,
      sector: s?.sector,
    };
  });
  const posValue = rows.reduce((a, r) => a + r.value, 0);
  const cash = existingCash + newCash;
  const total = posValue + cash;
  const weights = stocks.map((s) => {
    const r = rows.find((x) => x.ticker === s.ticker);
    return r && total > 0 ? r.value / total : 0;
  });
  const tracked = rows.filter((r) => r.tracked);
  const beta = total > 0 ? tracked.reduce((a, r) => a + (r.beta || 0) * r.value, 0) / total : 0;
  const expReturn = total > 0 ? tracked.reduce((a, r) => a + (r.mu || 0) * r.value, 0) / total + (cash / total) * rf : 0;
  const gainRows = rows.filter((r) => r.gain !== null);
  const gain = gainRows.reduce((a, r) => a + r.gain, 0);
  const costBasis = gainRows.reduce((a, r) => a + r.cost * r.shares, 0);
  const violations = total > 0 ? limitViolations(stocks, weights, limits) : [];
  for (const r of rows) if (!r.tracked) violations.push({ key: 'nodata', text: `${r.ticker} has no price data` });
  const current = {};
  const untracked = {};
  for (const r of rows) {
    if (total <= 0) continue;
    if (r.tracked) current[r.ticker] = r.value / total;
    else untracked[r.ticker] = r.value / total;
  }
  const currentShares = Object.fromEntries(rows.map((r) => [r.ticker, r.shares]));
  return { rows, posValue, cash, total, beta, expReturn, gain, gainPct: costBasis > 0 ? gain / costBasis : null, violations, current, untracked, currentShares, weights };
}
