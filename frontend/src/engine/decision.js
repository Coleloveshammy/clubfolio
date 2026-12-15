// Decision analysis under market scenarios: payoff table, EMV, maximax, maximin.

import { SCENARIOS } from './constants.js';

/**
 * Forecast return of a portfolio if the market returns m:
 *   Σ w_i (alpha_i + beta_i·m) + cash·rf
 * @param {{stocks:Array<{alpha:number,beta:number}>, weights:number[]}} p
 */
export function scenarioReturn({ stocks, weights }, m, rf = 0) {
  let r = 0;
  let invested = 0;
  stocks.forEach((s, i) => {
    r += weights[i] * ((s.alpha || 0) + s.beta * m);
    invested += weights[i];
  });
  return r + Math.max(0, 1 - invested) * rf;
}

/**
 * @param {Array<{id:string,label:string,stocks:any[],weights:number[]}>} portfolios
 * @param {Object<string,{market:number,prob:number}>} scenarios
 */
export function payoffTable(portfolios, scenarios, rf = 0) {
  const probSum = SCENARIOS.reduce((a, k) => a + (scenarios[k].prob || 0), 0);
  const rows = portfolios.map((p) => {
    const payoffs = {};
    for (const k of SCENARIOS) payoffs[k] = scenarioReturn(p, scenarios[k].market, rf);
    const vals = SCENARIOS.map((k) => payoffs[k]);
    const emv = probSum > 0 ? SCENARIOS.reduce((a, k) => a + (scenarios[k].prob / probSum) * payoffs[k], 0) : NaN;
    return { id: p.id, label: p.label, payoffs, emv, best: Math.max(...vals), worst: Math.min(...vals), candidate: p.candidate !== false };
  });
  const cands = rows.filter((r) => r.candidate);
  const argmax = (key) => cands.reduce((best, r) => (best === null || r[key] > best[key] + 1e-12 ? r : best), null);
  const winners = {
    emv: argmax('emv')?.id,
    maximax: argmax('best')?.id,
    maximin: argmax('worst')?.id,
  };
  return { rows, winners, probSum };
}

export function decisionSummary({ rows, winners }) {
  const name = (id) => rows.find((r) => r.id === id)?.label.toLowerCase();
  const { emv, maximax, maximin } = winners;
  if (!emv) return '';
  if (emv === maximax && emv === maximin) {
    return `The ${name(emv)} portfolio wins on every rule: the best expected return, the best upside and the best worst case.`;
  }
  const parts = [`On expected value the ${name(emv)} portfolio is best`];
  if (maximax !== emv) parts.push(`an optimist (maximax) would pick ${name(maximax)}`);
  if (maximin !== emv) parts.push(`a cautious club (maximin) would pick ${name(maximin)}`);
  return parts.length === 3 ? `${parts[0]}, ${parts[1]}, and ${parts[2]}.` : `${parts[0]}, while ${parts[1]}.`;
}
