// The portfolio model: turn a club's limits into a linear program, solve it,
// explain the answer (binding limits) or the failure (infeasibility).
//
// Variables (all fractions of total portfolio value V):
//   w_i  weight of stock i                       (always)
//   y_i  1 if stock i is held, else 0            (only with "at least N holdings")
//   s_i  amount of current holding i sold        (only when rebalancing)
//
// maximize  Σ mu_i w_i
//   budget      Σ w_i = 1 − cashReserve
//   stock cap   w_i ≤ maxStock              (w_i ≤ 0 for excluded stocks)
//   sector cap  Σ_{i∈s} w_i ≤ maxSector
//   beta cap    Σ beta_i w_i ≤ maxBeta      (cash has beta 0)
//   yield       Σ (dy_i − minYield) w_i ≥ 0 (yield of the stocks held ≥ minYield)
//   min N       w_i ≥ X·y_i,  w_i ≤ maxStock·y_i,  Σ y_i ≥ N,  y binary
//   sell limit  s_i ≥ h_i − w_i,  Σ s_i ≤ maxSell − (forced sales of untracked holdings)

import { solveLP } from './simplex.js';
import { solveMIP } from './mip.js';

const TOL = 1e-7;
const pct = (v, d = 1) => `${(v * 100).toFixed(d)}%`;

/**
 * @typedef {{ticker:string, name?:string, sector:string, price?:number, beta:number, mu:number, divYield:number, allowed?:boolean}} Stock
 * @typedef {{cashReserve:number, maxStock:number, maxSector:number, maxBeta:number, minYield:number, minHoldings?:number, minHoldingWeight?:number}} Limits
 * @typedef {{current:Object<string,number>, maxSell:number, untracked?:Object<string,number>}} Rebalance
 *   current: weight of each current holding as a fraction of V; untracked: holdings with no data (must be sold)
 */

/** Build the LP. `skip` lists constraint groups to leave out (used for diagnosis). */
export function buildModel(stocks, limits, rebal = null, { skip = new Set(), objective = null } = {}) {
  const n = stocks.length;
  const useMip = (limits.minHoldings || 0) > 0 && !skip.has('minHoldings');
  const held = rebal && !skip.has('sell') ? stocks.map((s, i) => [i, rebal.current[s.ticker] || 0]).filter(([, h]) => h > 0) : [];
  const nY = useMip ? n : 0;
  const nVars = n + nY + held.length;
  const yIdx = (i) => n + i;
  const sIdx = (k) => n + nY + k;

  const A = [];
  const b = [];
  const types = [];
  const rows = [];
  const add = (coef, t, rhs, meta) => {
    const r = new Array(nVars).fill(0);
    for (const [j, v] of coef) r[j] += v;
    A.push(r);
    types.push(t);
    b.push(rhs);
    rows.push(meta);
  };

  const invested = 1 - limits.cashReserve;
  if (!skip.has('budget')) add(stocks.map((_, i) => [i, 1]), '=', invested, { group: 'budget' });

  stocks.forEach((s, i) => {
    if (s.allowed === false) add([[i, 1]], '<=', 0, { group: 'excluded', ticker: s.ticker });
    else if (!skip.has('maxStock')) add([[i, 1]], '<=', limits.maxStock, { group: 'maxStock', ticker: s.ticker });
  });

  if (!skip.has('maxSector')) {
    const bySector = groupBySector(stocks);
    for (const [sector, idx] of bySector) {
      add(idx.map((i) => [i, 1]), '<=', limits.maxSector, { group: 'maxSector', sector });
    }
  }

  if (!skip.has('maxBeta')) add(stocks.map((s, i) => [i, s.beta]), '<=', limits.maxBeta, { group: 'maxBeta' });

  if (!skip.has('minYield') && limits.minYield > 0) {
    add(stocks.map((s, i) => [i, (s.divYield || 0) - limits.minYield]), '>=', 0, { group: 'minYield' });
  }

  const binaries = [];
  if (useMip) {
    const X = limits.minHoldingWeight || 0;
    stocks.forEach((s, i) => {
      binaries.push(yIdx(i));
      add([[i, 1], [yIdx(i), -X]], '>=', 0, { group: 'minHoldingWeight', ticker: s.ticker });
      add([[i, 1], [yIdx(i), -(s.allowed === false ? 0 : limits.maxStock)]], '<=', 0, { group: 'link', ticker: s.ticker });
    });
    add(stocks.map((_, i) => [yIdx(i), 1]), '>=', limits.minHoldings, { group: 'minHoldings' });
  }

  if (held.length) {
    held.forEach(([i, h], k) => add([[sIdx(k), 1], [i, 1]], '>=', h, { group: 'sellLink', ticker: stocks[i].ticker }));
    const forced = Object.values(rebal.untracked || {}).reduce((a, v) => a + v, 0);
    add(held.map((_, k) => [sIdx(k), 1]), '<=', rebal.maxSell - forced, { group: 'sell', forced });
  }

  const c = new Array(nVars).fill(0);
  if (objective) objective.forEach((v, i) => (c[i] = v));
  else stocks.forEach((s, i) => (c[i] = s.mu));

  return { c, A, b, types, rows, binaries, n, nVars, held, useMip, sIdx };
}

function groupBySector(stocks) {
  const m = new Map();
  stocks.forEach((s, i) => {
    if (s.allowed === false) return;
    if (!m.has(s.sector)) m.set(s.sector, []);
    m.get(s.sector).push(i);
  });
  return m;
}

function solveModel(model, maximize = true) {
  const { c, A, b, types, binaries } = model;
  if (binaries.length) return solveMIP({ c, A, b, types, maximize, binaries });
  return solveLP({ c, A, b, types, maximize });
}

const ok = (st) => st === 'optimal' || st === 'node_limit_feasible';

/** Portfolio statistics for a weight vector. */
export function portfolioStats(stocks, weights, rf = 0) {
  const invested = weights.reduce((a, v) => a + v, 0);
  const cash = Math.max(0, 1 - invested);
  const mu = stocks.reduce((a, s, i) => a + s.mu * weights[i], 0) + cash * rf;
  const beta = stocks.reduce((a, s, i) => a + s.beta * weights[i], 0);
  const divYield = invested > 0 ? stocks.reduce((a, s, i) => a + (s.divYield || 0) * weights[i], 0) / invested : 0;
  const sectors = {};
  stocks.forEach((s, i) => {
    if (weights[i] > 1e-9) sectors[s.sector] = (sectors[s.sector] || 0) + weights[i];
  });
  const holdings = weights.filter((w) => w > 1e-6).length;
  return { invested, cash, expReturn: mu, beta, divYield, sectors, holdings };
}

/**
 * Solve the club's portfolio problem.
 * @param {{stocks:Stock[], limits:Limits, rebal?:Rebalance, rf?:number, binding?:boolean}} input
 */
export function optimizePortfolio({ stocks, limits, rebal = null, rf = 0, binding = true }) {
  if (!stocks.length) {
    return { status: 'infeasible', explanation: ['There are no stocks to choose from yet. Load stocks in step 3.'] };
  }
  const model = buildModel(stocks, limits, rebal);
  const res = solveModel(model);
  if (!ok(res.status)) {
    if (res.status === 'unbounded') return { status: 'unbounded', explanation: ['The problem is unbounded, which should not happen. Check the inputs for missing values.'] };
    return { status: 'infeasible', explanation: explainInfeasible(stocks, limits, rebal) };
  }
  const weights = res.x.slice(0, stocks.length).map((w) => (w < 1e-9 ? 0 : w));
  const stats = portfolioStats(stocks, weights, rf);
  const sold = model.held.reduce((a, _, k) => a + res.x[model.sIdx(k)], 0);
  const forced = rebal ? Object.values(rebal.untracked || {}).reduce((a, v) => a + v, 0) : 0;
  const out = {
    status: 'optimal',
    nearOptimal: res.status === 'node_limit_feasible',
    weights,
    ...stats,
    sold: rebal ? sold + forced : 0,
    nodes: res.nodes,
  };
  if (binding) out.binding = bindingLimits({ stocks, limits, rebal, rf, base: out, weights });
  return out;
}

// How much each limit can be loosened in one step for the "what if" re-solve.
export const LOOSEN = {
  cashReserve: { label: 'Cash reserve', step: (v) => Math.max(0, v - 0.05), fmt: pct },
  maxStock: { label: 'Max per stock', step: (v) => Math.min(1, v + 0.05), fmt: pct },
  maxSector: { label: 'Max per sector', step: (v) => Math.min(1, v + 0.05), fmt: pct },
  maxBeta: { label: 'Max portfolio beta', step: (v) => v + 0.1, fmt: (v) => v.toFixed(2) },
  minYield: { label: 'Min dividend yield', step: (v) => Math.max(0, v - 0.005), fmt: (v) => pct(v, 1) },
  minHoldings: { label: 'At least N holdings', step: (v) => Math.max(0, v - 1), fmt: (v) => String(v) },
  minHoldingWeight: { label: 'Each holding at least', step: (v) => Math.max(0, v - 0.01), fmt: pct },
  maxSell: { label: 'Max % to sell', step: (v) => Math.min(1, v + 0.05), fmt: pct },
};

/** Which limits hold the answer back, and how much loosening each one would gain. */
export function bindingLimits({ stocks, limits, rebal, rf, base, weights }) {
  const out = [];
  const tight = (v, cap) => Math.abs(v - cap) < 1e-6;
  const notes = {
    cashReserve: limits.cashReserve > 0 ? `${pct(base.cash)} held in cash` : null,
    maxStock: (() => {
      const at = stocks.filter((s, i) => s.allowed !== false && tight(weights[i], limits.maxStock)).map((s) => s.ticker);
      return at.length ? `At the cap: ${at.join(', ')}` : null;
    })(),
    maxSector: (() => {
      const at = Object.entries(base.sectors).filter(([, w]) => tight(w, limits.maxSector)).map(([s]) => s);
      return at.length ? `At the cap: ${at.join(', ')}` : null;
    })(),
    maxBeta: tight(base.beta, limits.maxBeta) ? `Portfolio beta is ${base.beta.toFixed(2)}` : null,
    minYield: limits.minYield > 0 && tight(base.divYield, limits.minYield) ? `Yield is exactly ${pct(base.divYield, 2)}` : null,
    minHoldings: limits.minHoldings > 0 ? `${base.holdings} holdings` : null,
    minHoldingWeight: limits.minHoldings > 0 && limits.minHoldingWeight > 0 ? `Smallest holding ${pct(Math.min(...weights.filter((w) => w > 1e-6)))}` : null,
    maxSell: rebal ? `${pct(base.sold)} sold` : null,
  };
  for (const key of Object.keys(LOOSEN)) {
    if (key === 'maxSell' && !rebal) continue;
    if ((key === 'minHoldings' || key === 'minHoldingWeight') && !(limits.minHoldings > 0)) continue;
    if (key === 'minYield' && !(limits.minYield > 0)) continue;
    const cur = key === 'maxSell' ? rebal.maxSell : limits[key];
    const next = LOOSEN[key].step(cur);
    if (next === cur) continue;
    let res;
    if (key === 'maxSell') res = optimizePortfolio({ stocks, limits, rebal: { ...rebal, maxSell: next }, rf, binding: false });
    else res = optimizePortfolio({ stocks, limits: { ...limits, [key]: next }, rebal, rf, binding: false });
    if (res.status !== 'optimal') continue;
    const gain = res.expReturn - base.expReturn;
    if (gain > 1e-6) {
      out.push({ key, label: LOOSEN[key].label, current: LOOSEN[key].fmt(cur), loosened: LOOSEN[key].fmt(next), gain, note: notes[key] || '' });
    }
  }
  out.sort((a, b) => b.gain - a.gain);
  return out;
}

/** Plain-English reasons a problem has no solution. */
export function explainInfeasible(stocks, limits, rebal = null) {
  const reasons = [];
  const invested = 1 - limits.cashReserve;
  const allowed = stocks.filter((s) => s.allowed !== false);
  const N = limits.minHoldings || 0;
  const X = limits.minHoldingWeight || 0;

  if (!allowed.length) {
    reasons.push('No stocks are left after your sector, values and avoid filters. Allow more sectors or load more stocks.');
    return reasons;
  }
  const capCapacity = allowed.length * limits.maxStock;
  if (capCapacity < invested - TOL) {
    reasons.push(
      `You need to invest ${pct(invested)} of the portfolio (everything except the ${pct(limits.cashReserve)} cash reserve), ` +
        `but with ${allowed.length} eligible stock${allowed.length === 1 ? '' : 's'} capped at ${pct(limits.maxStock)} each you can place at most ${pct(capCapacity)}. ` +
        `Add stocks, raise the max per stock, or keep more cash.`
    );
  }
  const sectors = groupBySector(stocks);
  let secCapacity = 0;
  for (const [, idx] of sectors) secCapacity += Math.min(limits.maxSector, idx.length * limits.maxStock);
  if (capCapacity >= invested - TOL && secCapacity < invested - TOL) {
    reasons.push(
      `Your stocks come from ${sectors.size} sector${sectors.size === 1 ? '' : 's'}. With at most ${pct(limits.maxSector)} per sector ` +
        `(and ${pct(limits.maxStock)} per stock) you can invest only ${pct(secCapacity)}, short of the ${pct(invested)} you need to invest. ` +
        `Allow more sectors, raise the sector limit, or keep more cash.`
    );
  }
  if (N > 0) {
    if (N > allowed.length) reasons.push(`You asked for at least ${N} holdings, but only ${allowed.length} stocks are eligible.`);
    if (X > limits.maxStock + TOL) reasons.push(`Each holding must be at least ${pct(X)}, which is more than the ${pct(limits.maxStock)} max per stock.`);
    if (N * X > invested + TOL) reasons.push(`${N} holdings at ${pct(X)} each need ${pct(N * X)}, but you only invest ${pct(invested)}.`);
  }
  if (rebal) {
    const forced = Object.values(rebal.untracked || {}).reduce((a, v) => a + v, 0);
    const excludedHeld = stocks.filter((s) => s.allowed === false && (rebal.current[s.ticker] || 0) > 0);
    const mustSell = forced + excludedHeld.reduce((a, s) => a + rebal.current[s.ticker], 0);
    if (mustSell > rebal.maxSell + TOL) {
      const names = excludedHeld.map((s) => s.ticker).concat(Object.keys(rebal.untracked || {}));
      reasons.push(
        `You own ${names.join(', ')}, which your filters exclude or which have no data, so ${names.length === 1 ? 'it has' : 'they have'} to be sold: ` +
          `that is ${pct(mustSell)} of the portfolio, more than your ${pct(rebal.maxSell)} sell limit. Raise the sell limit or relax the filters.`
      );
    }
  }
  if (reasons.length) return reasons;

  // Range checks that need an LP: what's the best each limit could possibly be?
  const extreme = (skipKey, coefOf, maximize) => {
    const model = buildModel(stocks, limits, rebal, { skip: new Set([skipKey]), objective: stocks.map(coefOf) });
    const r = solveModel(model, maximize);
    return ok(r.status) ? r.value : null;
  };
  const minBeta = extreme('maxBeta', (s) => s.beta, false);
  if (minBeta !== null && minBeta > limits.maxBeta + TOL) {
    reasons.push(
      `The lowest portfolio beta these stocks can reach under your other limits is ${minBeta.toFixed(2)}, above your cap of ${limits.maxBeta.toFixed(2)}. ` +
        `Raise the beta cap, keep more cash (cash has a beta of 0), or add lower-beta stocks.`
    );
  }
  if (limits.minYield > 0) {
    const maxY = extreme('minYield', (s) => s.divYield || 0, true);
    if (maxY !== null && maxY < limits.minYield * invested - TOL) {
      reasons.push(
        `The highest dividend yield your stocks can reach under your other limits is ${pct(maxY / invested, 2)}, below your minimum of ${pct(limits.minYield, 2)}. ` +
          `Lower the yield minimum or add more dividend payers.`
      );
    }
  }
  if (rebal) {
    // Minimize selling: same model with the sell limit lifted, objective = total sold.
    const withSell = buildModel(stocks, limits, { ...rebal, maxSell: 1e6 });
    const obj = new Array(withSell.nVars).fill(0);
    withSell.held.forEach((_, k) => (obj[withSell.sIdx(k)] = 1));
    withSell.c = obj;
    const r = solveModel(withSell, false);
    if (ok(r.status)) {
      const forced = Object.values(rebal.untracked || {}).reduce((a, v) => a + v, 0);
      const need = r.value + forced;
      if (need > rebal.maxSell + TOL) {
        reasons.push(
          `To meet your other limits the club has to sell at least ${pct(need)} of the portfolio, but the sell limit is ${pct(rebal.maxSell)}. ` +
            `Raise the sell limit, add new cash, or loosen the limits your current holdings break.`
        );
      }
    }
  }
  if (reasons.length) return reasons;

  // Last resort: find a single limit whose removal fixes it.
  const groups = ['maxBeta', 'minYield', 'maxSector', 'minHoldings', 'sell'];
  const fixes = groups.filter((g) => {
    const m = buildModel(stocks, limits, rebal, { skip: new Set([g]) });
    return ok(solveModel(m).status);
  });
  const names = { maxBeta: 'beta cap', minYield: 'minimum dividend yield', maxSector: 'sector limit', minHoldings: 'minimum number of holdings', sell: 'sell limit' };
  if (fixes.length) {
    reasons.push(`Your limits work one at a time but not all together. Loosening the ${fixes.map((g) => names[g]).join(' or the ')} would make a portfolio possible.`);
  } else {
    reasons.push('Several limits conflict at once. Try the moderate risk preset, then tighten one limit at a time to see which one breaks it.');
  }
  return reasons;
}

/** Which of the club's limits does a given set of weights break? */
export function limitViolations(stocks, weights, limits, tol = 1e-6) {
  const st = portfolioStats(stocks, weights);
  const v = [];
  stocks.forEach((s, i) => {
    if (s.allowed === false && weights[i] > tol) v.push({ key: 'excluded', text: `${s.ticker} is excluded by your filters` });
    else if (weights[i] > limits.maxStock + tol) v.push({ key: 'maxStock', text: `${s.ticker} is ${pct(weights[i])} (max ${pct(limits.maxStock)})` });
  });
  for (const [sec, w] of Object.entries(st.sectors)) {
    if (w > limits.maxSector + tol) v.push({ key: 'maxSector', text: `${sec} is ${pct(w)} (max ${pct(limits.maxSector)})` });
  }
  if (st.beta > limits.maxBeta + tol) v.push({ key: 'maxBeta', text: `Beta ${st.beta.toFixed(2)} (max ${limits.maxBeta.toFixed(2)})` });
  if (limits.minYield > 0 && st.invested > 0 && st.divYield < limits.minYield - tol) v.push({ key: 'minYield', text: `Yield ${pct(st.divYield, 2)} (min ${pct(limits.minYield, 2)})` });
  if (st.cash < limits.cashReserve - tol) v.push({ key: 'cashReserve', text: `Cash ${pct(st.cash)} (reserve ${pct(limits.cashReserve)})` });
  return v;
}
