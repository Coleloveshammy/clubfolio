import { describe, it, expect } from 'vitest';
import { ols, marketModel, ar1Forecast, historicalMeanForecast, pricesToReturns, forecastStock } from '../src/engine/regression.js';
import { practiceData } from '../src/engine/practice.js';

describe('regression', () => {
  it('recovers an exact line', () => {
    const x = [0.01, -0.02, 0.03, 0.005, -0.01];
    const y = x.map((v) => 0.002 + 1.3 * v);
    const f = ols(x, y);
    expect(f.alpha).toBeCloseTo(0.002, 10);
    expect(f.beta).toBeCloseTo(1.3, 10);
    expect(f.r2).toBeCloseTo(1, 10);
  });

  it('recovers the simulated betas of the practice stocks', () => {
    const { market, stocks } = practiceData();
    for (const s of stocks) {
      const mm = marketModel(s.returns, market);
      expect(mm.n).toBe(60);
      // 60 months of noise: estimates within ~3 standard errors of the truth.
      expect(Math.abs(mm.beta - s.trueBeta)).toBeLessThan(3 * mm.seBeta + 1e-9);
      expect(mm.r2).toBeGreaterThan(0);
      expect(mm.r2).toBeLessThan(1);
    }
  });

  it('expected return = alpha + beta × forecast market return', () => {
    const { market, stocks } = practiceData();
    const f = forecastStock(stocks[0], market, 0.08);
    expect(f.capm).toBeCloseTo(f.alpha + f.beta * 0.08, 12);
    expect(f.forecast).toBe(f.capm);
    expect(forecastStock(stocks[0], market, 0.08, 'mean').forecast).toBe(f.hist);
    expect(forecastStock(stocks[0], market, 0.08, 'ar1').forecast).toBe(f.ar1);
  });

  it('aligns by month and ignores months the market lacks', () => {
    const market = [{ month: '2024-01', ret: 0.01 }, { month: '2024-02', ret: 0.02 }, { month: '2024-03', ret: -0.01 }, { month: '2024-04', ret: 0.0 }];
    const stock = [{ month: '2023-12', ret: 0.5 }, { month: '2024-01', ret: 0.02 }, { month: '2024-02', ret: 0.04 }, { month: '2024-03', ret: -0.02 }, { month: '2024-04', ret: 0 }];
    const mm = marketModel(stock, market);
    expect(mm.n).toBe(4);
    expect(mm.beta).toBeCloseTo(2, 10);
  });

  it('historical mean and AR(1) forecasts', () => {
    expect(historicalMeanForecast([0.01, 0.02, 0.0])).toBeCloseTo(0.12, 12);
    // Alternating series: strongly negative autocorrelation.
    const alt = Array.from({ length: 40 }, (_, i) => (i % 2 ? 0.03 : -0.01));
    const ar = ar1Forecast(alt);
    expect(ar.phi).toBeLessThan(-0.9);
    // Mean of the series is 1%/month, so 12-month forecast should be near 12%.
    expect(ar.forecast).toBeGreaterThan(0.08);
    expect(ar.forecast).toBeLessThan(0.16);
  });

  it('turns prices into monthly returns', () => {
    const r = pricesToReturns([{ month: '2024-01', close: 100 }, { month: '2024-02', close: 110 }, { month: '2024-03', close: 99 }]);
    expect(r.map((x) => x.month)).toEqual(['2024-02', '2024-03']);
    expect(r[0].ret).toBeCloseTo(0.1, 12);
    expect(r[1].ret).toBeCloseTo(-0.1, 12);
  });
});
