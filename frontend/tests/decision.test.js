import { describe, it, expect } from 'vitest';
import { payoffTable, decisionSummary, scenarioReturn } from '../src/engine/decision.js';
import { DEFAULT_SCENARIOS } from '../src/engine/constants.js';

const mk = (id, beta, alpha = 0) => ({ id, label: id[0].toUpperCase() + id.slice(1), stocks: [{ alpha, beta }], weights: [1] });

describe('decision table', () => {
  it('computes payoffs, EMV, maximax and maximin', () => {
    const ports = [mk('aggressive', 1.4), mk('balanced', 1.0), mk('defensive', 0.6, 0.01)];
    const t = payoffTable(ports, DEFAULT_SCENARIOS);
    const agg = t.rows[0];
    expect(agg.payoffs.bear).toBeCloseTo(-0.21, 12);
    expect(agg.payoffs.bull).toBeCloseTo(0.28, 12);
    expect(agg.emv).toBeCloseTo(0.25 * -0.21 + 0.5 * 0.098 + 0.25 * 0.28, 12);
    expect(t.winners.maximax).toBe('aggressive');
    expect(t.winners.maximin).toBe('defensive');
    expect(decisionSummary(t)).toMatch(/cautious club \(maximin\) would pick defensive/);
  });

  it('cash earns the risk-free rate', () => {
    expect(scenarioReturn({ stocks: [{ alpha: 0, beta: 1 }], weights: [0.5] }, 0.1, 0.04)).toBeCloseTo(0.07, 12);
  });

  it('non-candidate rows are shown but cannot win', () => {
    const ports = [mk('balanced', 1.0), { ...mk('current', 2.0), candidate: false }];
    const t = payoffTable(ports, DEFAULT_SCENARIOS);
    expect(t.winners.maximax).toBe('balanced');
  });

  it('normalizes probabilities that do not sum to 1', () => {
    const sc = { bear: { market: -0.1, prob: 1 }, base: { market: 0, prob: 1 }, bull: { market: 0.1, prob: 2 } };
    const t = payoffTable([mk('a', 1)], sc);
    expect(t.rows[0].emv).toBeCloseTo((-0.1 + 0 + 0.2) / 4, 12);
    expect(t.probSum).toBe(4);
  });
});
