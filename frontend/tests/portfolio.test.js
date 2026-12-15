import { describe, it, expect } from 'vitest';
import { optimizePortfolio, portfolioStats, limitViolations, explainInfeasible } from '../src/engine/portfolio.js';
import { holdingsSnapshot, applyProfile } from '../src/engine/holdings.js';
import { practiceData } from '../src/engine/practice.js';
import { forecastStock } from '../src/engine/regression.js';
import { defaultProfile, RISK_PRESETS } from '../src/engine/constants.js';
import { rng } from './helpers.js';

function practiceStocks(marketReturn = 0.07) {
  const { market, stocks } = practiceData();
  return stocks.map((s) => {
    const f = forecastStock(s, market, marketReturn);
    return { ...s, beta: f.beta, alpha: f.alpha, mu: f.forecast };
  });
}

const limits = { ...RISK_PRESETS.moderate, minHoldings: 0, minHoldingWeight: 0 };

function checkLimits(stocks, w, lim, tol = 1e-7) {
  const st = portfolioStats(stocks, w);
  expect(st.invested).toBeCloseTo(1 - lim.cashReserve, 7);
  w.forEach((x, i) => {
    expect(x).toBeGreaterThanOrEqual(-tol);
    expect(x).toBeLessThanOrEqual((stocks[i].allowed === false ? 0 : lim.maxStock) + tol);
  });
  for (const v of Object.values(st.sectors)) expect(v).toBeLessThanOrEqual(lim.maxSector + tol);
  expect(st.beta).toBeLessThanOrEqual(lim.maxBeta + tol);
  if (lim.minYield > 0) expect(st.divYield).toBeGreaterThanOrEqual(lim.minYield - tol);
}

describe('portfolio LP', () => {
  it('respects every limit on the practice data', () => {
    const stocks = practiceStocks();
    const r = optimizePortfolio({ stocks, limits, rf: 0.04 });
    expect(r.status).toBe('optimal');
    checkLimits(stocks, r.weights, limits);
    expect(limitViolations(stocks, r.weights, limits)).toEqual([]);
  });

  it('beats random feasible portfolios', () => {
    const stocks = practiceStocks();
    const r = optimizePortfolio({ stocks, limits: { ...limits, minYield: 0, maxBeta: 5, maxSector: 1 }, binding: false });
    const rand = rng(3);
    for (let t = 0; t < 200; t++) {
      const raw = stocks.map(() => rand());
      const sum = raw.reduce((a, v) => a + v, 0);
      const w = raw.map((v) => (v / sum) * 0.95);
      if (w.some((x) => x > limits.maxStock)) continue;
      const mu = stocks.reduce((a, s, i) => a + s.mu * w[i], 0);
      expect(mu).toBeLessThanOrEqual(r.expReturn + 1e-9);
    }
  });

  it('excluded stocks get zero weight', () => {
    const profile = { ...defaultProfile(), screens: ['tobacco', 'fossil'], avoid: ['NVLT'] };
    const stocks = applyProfile(practiceStocks(), profile);
    const r = optimizePortfolio({ stocks, limits });
    expect(r.status).toBe('optimal');
    for (const t of ['MRLT', 'PTRX', 'NVLT']) {
      const i = stocks.findIndex((s) => s.ticker === t);
      expect(stocks[i].allowed).toBe(false);
      expect(r.weights[i]).toBe(0);
    }
  });

  it('enforces "at least N holdings, each at least X%" with binaries', () => {
    const stocks = practiceStocks();
    const lim = { ...RISK_PRESETS.aggressive, minHoldings: 8, minHoldingWeight: 0.06 };
    const r = optimizePortfolio({ stocks, limits: lim });
    expect(r.status).toBe('optimal');
    const held = r.weights.filter((w) => w > 1e-7);
    expect(held.length).toBeGreaterThanOrEqual(8);
    held.forEach((w) => expect(w).toBeGreaterThanOrEqual(0.06 - 1e-7));
    // and the binaries cost something vs. the plain LP
    const plain = optimizePortfolio({ stocks, limits: { ...lim, minHoldings: 0 }, binding: false });
    expect(plain.expReturn).toBeGreaterThanOrEqual(r.expReturn - 1e-9);
  });

  it('lists binding limits with a positive gain from loosening', () => {
    const stocks = practiceStocks();
    const r = optimizePortfolio({ stocks, limits });
    expect(r.binding.length).toBeGreaterThan(0);
    const keys = r.binding.map((b) => b.key);
    expect(keys).toContain('maxStock');
    r.binding.forEach((b) => expect(b.gain).toBeGreaterThan(0));
  });

  it('explains infeasibility in plain English', () => {
    const stocks = practiceStocks();
    const few = stocks.slice(0, 3);
    const r = optimizePortfolio({ stocks: few, limits });
    expect(r.status).toBe('infeasible');
    expect(r.explanation.join(' ')).toMatch(/3 eligible stocks capped at 15.0% each you can place at most 45.0%/);

    const lowBeta = optimizePortfolio({ stocks, limits: { ...limits, maxBeta: 0.3 } });
    expect(lowBeta.status).toBe('infeasible');
    expect(lowBeta.explanation.join(' ')).toMatch(/lowest portfolio beta/);

    const highYield = optimizePortfolio({ stocks, limits: { ...limits, minYield: 0.08 } });
    expect(highYield.status).toBe('infeasible');
    expect(highYield.explanation.join(' ')).toMatch(/highest dividend yield/);

    const many = explainInfeasible(stocks, { ...limits, minHoldings: 20, minHoldingWeight: 0.05 });
    expect(many.join(' ')).toMatch(/at least 20 holdings, but only 15/);
  });
});

describe('rebalancing', () => {
  const stocks = practiceStocks();
  const held = [
    { ticker: 'BRKU', shares: 60, cost: 50 },
    { ticker: 'GRNL', shares: 50, cost: 55 },
    { ticker: 'MRLT', shares: 40, cost: 40 },
  ];

  it('never sells more than the sell limit', () => {
    for (const maxSell of [0, 0.05, 0.1, 0.2, 0.5]) {
      const snap = holdingsSnapshot(held, stocks, limits, { newCash: 2000 });
      const lim = { ...limits, maxStock: 0.4, maxSector: 0.6 };
      const r = optimizePortfolio({ stocks, limits: lim, rebal: { current: snap.current, maxSell, untracked: snap.untracked } });
      if (r.status !== 'optimal') continue;
      const sold = stocks.reduce((a, s, i) => a + Math.max(0, (snap.current[s.ticker] || 0) - r.weights[i]), 0);
      expect(sold).toBeLessThanOrEqual(maxSell + 1e-7);
      expect(r.sold).toBeCloseTo(sold, 6);
    }
  });

  it('a tighter sell limit never improves the forecast', () => {
    const snap = holdingsSnapshot(held, stocks, limits, { newCash: 2000 });
    const lim = { ...limits, maxStock: 0.4, maxSector: 0.6 };
    let prev = -Infinity;
    for (const maxSell of [0, 0.1, 0.2, 0.4, 1]) {
      const r = optimizePortfolio({ stocks, limits: lim, rebal: { current: snap.current, maxSell, untracked: snap.untracked }, binding: false });
      expect(r.status).toBe('optimal');
      expect(r.expReturn).toBeGreaterThanOrEqual(prev - 1e-9);
      prev = r.expReturn;
    }
  });

  it('explains when excluded holdings exceed the sell limit', () => {
    const profiled = applyProfile(stocks, { ...defaultProfile(), screens: ['tobacco'] });
    const snap = holdingsSnapshot(held, profiled, limits, { newCash: 0 });
    const r = optimizePortfolio({ stocks: profiled, limits: { ...limits, maxStock: 0.6, maxSector: 0.8 }, rebal: { current: snap.current, maxSell: 0.05, untracked: snap.untracked } });
    expect(r.status).toBe('infeasible');
    expect(r.explanation.join(' ')).toMatch(/MRLT.*sell limit/);
  });

  it('snapshot flags every broken limit', () => {
    const snap = holdingsSnapshot(held, stocks, limits, { newCash: 0 });
    const keys = snap.violations.map((v) => v.key);
    expect(keys).toContain('maxStock'); // three stocks at ~33% each
    expect(keys).toContain('maxSector'); // two staples
    expect(keys).toContain('cashReserve'); // fully invested
    expect(snap.total).toBeCloseTo(60 * 66.3 + 50 * 61.8 + 40 * 52.9, 6);
  });
});
