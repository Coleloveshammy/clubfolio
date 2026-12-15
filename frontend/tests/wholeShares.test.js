import { describe, it, expect } from 'vitest';
import { toWholeShares, tradeListText } from '../src/engine/wholeShares.js';
import { optimizePortfolio } from '../src/engine/portfolio.js';
import { practiceData } from '../src/engine/practice.js';
import { forecastStock } from '../src/engine/regression.js';
import { RISK_PRESETS } from '../src/engine/constants.js';
import { rng } from './helpers.js';

const { market, stocks: raw } = practiceData();
const stocks = raw.map((s) => {
  const f = forecastStock(s, market, 0.07);
  return { ...s, beta: f.beta, alpha: f.alpha, mu: f.forecast };
});

function assertWithinLimits(res, V, lim) {
  const tol = 1e-6 * V;
  expect(res.spent).toBeLessThanOrEqual((1 - lim.cashReserve) * V + tol);
  const sectors = {};
  let beta = 0;
  let y = 0;
  res.trades.forEach((t, i) => {
    expect(Number.isInteger(t.target)).toBe(true);
    expect(t.target).toBeGreaterThanOrEqual(0);
    expect(t.value).toBeLessThanOrEqual(lim.maxStock * V + tol);
    sectors[t.sector] = (sectors[t.sector] || 0) + t.value;
    beta += stocks[i].beta * t.value;
    y += stocks[i].divYield * t.value;
  });
  for (const v of Object.values(sectors)) expect(v).toBeLessThanOrEqual(lim.maxSector * V + tol);
  expect(beta).toBeLessThanOrEqual(lim.maxBeta * V + tol);
  if (lim.minYield > 0 && res.spent > 0) expect(y).toBeGreaterThanOrEqual(lim.minYield * res.spent - tol);
}

describe('whole-share rounding', () => {
  it('never breaks a limit across 150 random budgets and presets', () => {
    const rand = rng(42);
    const presets = Object.values(RISK_PRESETS);
    for (let t = 0; t < 150; t++) {
      const lim = { ...presets[t % 3], minHoldings: t % 2 ? 6 : 0, minHoldingWeight: 0.03 };
      const V = Math.round(500 + rand() * 50000);
      const opt = optimizePortfolio({ stocks, limits: lim, binding: false });
      expect(opt.status).toBe('optimal');
      const res = toWholeShares({ stocks, weights: opt.weights, totalValue: V, limits: lim });
      assertWithinLimits(res, V, lim);
      expect(res.warnings.filter((w) => /Could not meet/.test(w))).toEqual([]);
    }
  });

  it('spends leftover cash when it fits', () => {
    const lim = { ...RISK_PRESETS.aggressive };
    const opt = optimizePortfolio({ stocks, limits: lim, binding: false });
    const V = 25000;
    const res = toWholeShares({ stocks, weights: opt.weights, totalValue: V, limits: lim });
    // With $25k and share prices under $250, leftover above the reserve is less than the cheapest share that still fits.
    const reserve = lim.cashReserve * V;
    expect(res.cash - reserve).toBeLessThan(250);
    expect(res.cash).toBeGreaterThanOrEqual(reserve - 1e-6);
  });

  it('explains a stock skipped because one share costs more than its target', () => {
    const lim = { cashReserve: 0, maxStock: 1, maxSector: 1, maxBeta: 5, minYield: 0 };
    const pricey = { ...stocks[0], price: 5000 };
    const res = toWholeShares({ stocks: [pricey, stocks[1]], weights: [0.5, 0.5], totalValue: 2000, limits: { ...lim, maxStock: 0.5 } });
    expect(res.shares[0]).toBe(0);
    expect(res.warnings.join(' ')).toMatch(/costs \$5000.00 a share/);
    expect(res.warnings.join(' ')).toMatch(/stays uninvested/);
  });

  it('warns when whole shares cannot keep "at least N holdings"', () => {
    const lim = { ...RISK_PRESETS.aggressive, minHoldings: 10, minHoldingWeight: 0.05 };
    const opt = optimizePortfolio({ stocks, limits: lim, binding: false });
    expect(opt.weights.filter((w) => w > 1e-7).length).toBeGreaterThanOrEqual(10);
    const res = toWholeShares({ stocks, weights: opt.weights, totalValue: 600, limits: lim }); // one $214 AXDF share would be 36%, over the 25% cap
    expect(res.warnings.join(' ')).toMatch(/you asked for at least 10/);
    const big = toWholeShares({ stocks, weights: opt.weights, totalValue: 200000, limits: lim });
    expect(big.warnings.join(' ')).not.toMatch(/you asked for/);
  });

  it('rounds toward current shares when rebalancing', () => {
    const lim = { ...RISK_PRESETS.moderate };
    const i = stocks.findIndex((s) => s.ticker === 'BRKU');
    const V = 20000;
    const weights = stocks.map(() => 0);
    weights[i] = (10.6 * stocks[i].price) / V; // target 10.6 shares
    const down = toWholeShares({ stocks: [stocks[i]], weights: [weights[i]], totalValue: V, limits: { ...lim, maxStock: 1, maxSector: 1, maxBeta: 5, minYield: 0 }, currentShares: { BRKU: 20 }, rf: 1 });
    expect(down.shares[0]).toBe(11); // selling: round up, sell less
    const up = toWholeShares({ stocks: [stocks[i]], weights: [weights[i]], totalValue: V, limits: { ...lim, maxStock: 1, maxSector: 1, maxBeta: 5, minYield: 0 }, currentShares: { BRKU: 2 }, rf: 1 });
    expect(up.shares[0]).toBe(10); // buying: round down, buy less
  });

  it('formats a copyable trade list', () => {
    const txt = tradeListText(
      [
        { ticker: 'AAA', delta: 3, price: 10, tradeValue: 30 },
        { ticker: 'BBB', delta: -2, price: 50, tradeValue: -100 },
        { ticker: 'CCC', delta: 0, price: 5, tradeValue: 0 },
      ],
      { clubName: 'Test Club', cash: 70 }
    );
    expect(txt).toContain('Test Club');
    expect(txt.indexOf('SELL 2 BBB')).toBeLessThan(txt.indexOf('BUY 3 AAA'));
    expect(txt).not.toContain('CCC');
  });
});
