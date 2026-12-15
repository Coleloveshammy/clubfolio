// Risk measures: covariance, risk contributions, security market line.

import { mean } from './regression.js';

/**
 * Annualized covariance matrix for stocks with monthly return series.
 * Uses the sample covariance over months all stocks share when there are at
 * least `minMonths` of them; otherwise falls back to the single-index model
 * Σ = β βᵀ σ_m² + diag(σ_e²), which only needs each stock's own regression.
 */
export function covarianceMatrix(stocks, market, { minMonths = 24 } = {}) {
  const n = stocks.length;
  const maps = stocks.map((s) => new Map((s.returns || []).map((r) => [r.month, r.ret])));
  let common = (market || []).map((r) => r.month).filter((m) => maps.every((mp) => Number.isFinite(mp.get(m))));
  if (n && common.length >= minMonths) {
    const series = maps.map((mp) => common.map((m) => mp.get(m)));
    const means = series.map(mean);
    const T = common.length;
    const S = Array.from({ length: n }, () => new Array(n).fill(0));
    for (let i = 0; i < n; i++) {
      for (let j = i; j < n; j++) {
        let acc = 0;
        for (let t = 0; t < T; t++) acc += (series[i][t] - means[i]) * (series[j][t] - means[j]);
        S[i][j] = S[j][i] = (acc / (T - 1)) * 12;
      }
    }
    return { matrix: S, method: 'sample', months: T };
  }
  const mk = (market || []).map((r) => r.ret);
  const varM = mk.length > 1 ? (mk.reduce((a, v) => a + (v - mean(mk)) ** 2, 0) / (mk.length - 1)) * 12 : 0.15 ** 2;
  const S = stocks.map((si, i) =>
    stocks.map((sj, j) => si.beta * sj.beta * varM + (i === j ? ((si.residSd ?? 0.06) ** 2) * 12 : 0))
  );
  return { matrix: S, method: 'single-index', months: common.length };
}

/** Portfolio variance wᵀΣw and each stock's share of it: w_i (Σw)_i / wᵀΣw. */
export function riskContributions(weights, S) {
  const n = weights.length;
  const Sw = new Array(n).fill(0);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) Sw[i] += S[i][j] * weights[j];
  const variance = weights.reduce((a, w, i) => a + w * Sw[i], 0);
  const invested = weights.reduce((a, w) => a + w, 0);
  const contrib = weights.map((w, i) => (variance > 0 ? (w * Sw[i]) / variance : 0));
  const money = weights.map((w) => (invested > 0 ? w / invested : 0));
  return { variance, vol: Math.sqrt(Math.max(0, variance)), contrib, money };
}

/** Security market line: expected return for a given beta. */
export const smlReturn = (beta, rf, marketReturn) => rf + beta * (marketReturn - rf);
