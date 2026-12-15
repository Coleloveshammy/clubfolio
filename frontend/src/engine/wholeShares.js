// Convert optimal weights into whole shares without breaking any limit.
//
// 1. Target shares t_i = w_i·V / price_i. Round toward the current position
//    (round down when buying, round up when selling) so rounding never adds trades.
// 2. Trim: while a limit is broken, remove one share from the stock that best
//    fixes it (preferring shares the club would be buying, not ones it owns).
// 3. Fill: spend leftover cash on the best-forecast stock that still fits every
//    limit (and beats cash, i.e. forecast > r_f), as many shares as fit, then the next.

const EPS = 1e-9;

/**
 * @param {object} p
 * @param {Array<{ticker:string, price:number, sector:string, beta:number, mu:number, divYield:number, allowed?:boolean}>} p.stocks
 * @param {number[]} p.weights          optimal weights (fractions of totalValue)
 * @param {number} p.totalValue         V: value of current holdings + cash available
 * @param {object} p.limits             {cashReserve, maxStock, maxSector, maxBeta, minYield}
 * @param {Object<string,number>} [p.currentShares]
 * @param {number} [p.maxSell]          fraction of V that may be sold (rebalancing)
 * @param {number} [p.untrackedValue]   value of holdings with no data that must be sold
 * @param {number} [p.rf]
 */
export function toWholeShares({ stocks, weights, totalValue: V, limits, currentShares = {}, maxSell = null, untrackedValue = 0, rf = 0 }) {
  const n = stocks.length;
  const cur = stocks.map((s) => Math.max(0, Math.round(currentShares[s.ticker] || 0)));
  const k = stocks.map((s, i) => {
    if (s.allowed === false || !(s.price > 0)) return 0;
    const t = (weights[i] * V) / s.price;
    return t >= cur[i] ? Math.max(cur[i], Math.floor(t + EPS)) : Math.min(cur[i], Math.ceil(t - EPS));
  });

  const value = (i) => k[i] * stocks[i].price;
  const state = () => {
    let spent = 0;
    let betaSum = 0;
    let yieldSum = 0;
    let sold = untrackedValue;
    const sectors = {};
    for (let i = 0; i < n; i++) {
      const v = value(i);
      spent += v;
      betaSum += stocks[i].beta * v;
      yieldSum += (stocks[i].divYield || 0) * v;
      sectors[stocks[i].sector] = (sectors[stocks[i].sector] || 0) + v;
      if (k[i] < cur[i]) sold += (cur[i] - k[i]) * stocks[i].price;
    }
    return { spent, betaSum, yieldSum, sectors, sold };
  };
  const budget = (1 - limits.cashReserve) * V;
  const tolV = 1e-9 * Math.max(1, V);

  function violation(st) {
    if (st.spent > budget + tolV) return { type: 'budget' };
    for (let i = 0; i < n; i++) if (value(i) > limits.maxStock * V + tolV) return { type: 'stock', i };
    for (const [sec, v] of Object.entries(st.sectors)) if (v > limits.maxSector * V + tolV) return { type: 'sector', sec };
    if (st.betaSum > limits.maxBeta * V + tolV) return { type: 'beta' };
    if (limits.minYield > 0 && st.spent > 0 && st.yieldSum < limits.minYield * st.spent - tolV) return { type: 'yield' };
    return null;
  }

  // Order candidate stocks to give up a share: buy-side shares first, then by a score.
  const pick = (filter, score) => {
    let best = -1;
    let bestKey = null;
    for (let i = 0; i < n; i++) {
      if (k[i] <= 0 || !filter(i)) continue;
      const key = [k[i] > cur[i] ? 0 : 1, score(i)];
      if (best < 0 || key[0] < bestKey[0] || (key[0] === bestKey[0] && key[1] < bestKey[1])) {
        best = i;
        bestKey = key;
      }
    }
    return best;
  };

  let guard = 0;
  for (;;) {
    const st = state();
    const v = violation(st);
    if (!v) break;
    if (++guard > 1e6) break;
    let i = -1;
    if (v.type === 'stock') i = v.i;
    else if (v.type === 'budget') i = pick(() => true, (j) => stocks[j].mu);
    else if (v.type === 'sector') i = pick((j) => stocks[j].sector === v.sec, (j) => stocks[j].mu);
    else if (v.type === 'beta') i = pick((j) => stocks[j].beta > 0, (j) => -stocks[j].beta);
    else if (v.type === 'yield') i = pick((j) => (stocks[j].divYield || 0) < limits.minYield, (j) => stocks[j].divYield || 0);
    if (i < 0) break;
    k[i] -= 1;
  }

  // Would buying `add` more shares of stock i keep every limit?
  function fits(i, add) {
    const s = stocks[i];
    const st = state();
    const dv = add * s.price;
    const spent = st.spent + dv;
    if (spent > budget + tolV) return false;
    if (value(i) + dv > limits.maxStock * V + tolV) return false;
    if ((st.sectors[s.sector] || 0) + dv > limits.maxSector * V + tolV) return false;
    if (st.betaSum + s.beta * dv > limits.maxBeta * V + tolV) return false;
    if (limits.minYield > 0 && st.yieldSum + (s.divYield || 0) * dv < limits.minYield * spent - tolV) return false;
    return true;
  }

  const order = stocks
    .map((s, i) => i)
    .filter((i) => stocks[i].allowed !== false && stocks[i].price > 0 && stocks[i].mu > rf)
    .sort((a, b) => stocks[b].mu - stocks[a].mu);
  for (let pass = 0; pass < 5; pass++) {
    let bought = false;
    for (const i of order) {
      if (!fits(i, 1)) continue;
      // Largest number of extra shares that fits (every limit is linear in shares).
      let lo = 1;
      let hi = Math.max(1, Math.floor((budget - state().spent) / stocks[i].price));
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        if (fits(i, mid)) lo = mid;
        else hi = mid - 1;
      }
      k[i] += lo;
      bought = true;
    }
    if (!bought) break;
  }

  const st = state();
  const warnings = [];
  const finalViolation = violation(st);
  if (finalViolation) warnings.push(`Could not meet the ${finalViolation.type} limit with whole shares.`);
  if (maxSell !== null && st.sold > maxSell * V + tolV) {
    warnings.push(`Whole-share rounding sells ${((st.sold / V) * 100).toFixed(2)}% of the portfolio, slightly over the ${(maxSell * 100).toFixed(1)}% sell limit.`);
  }

  const trades = stocks.map((s, i) => ({
    ticker: s.ticker,
    name: s.name,
    sector: s.sector,
    price: s.price,
    current: cur[i],
    target: k[i],
    delta: k[i] - cur[i],
    value: k[i] * s.price,
    weight: (k[i] * s.price) / V,
    tradeValue: (k[i] - cur[i]) * s.price,
  }));
  return {
    shares: k.slice(),
    trades,
    spent: st.spent,
    cash: V - st.spent,
    weights: trades.map((t) => t.weight),
    sold: st.sold,
    beta: st.betaSum / V,
    divYield: st.spent > 0 ? st.yieldSum / st.spent : 0,
    expReturn: stocks.reduce((a, s, i) => a + (s.mu * value(i)) / V, 0) + ((V - st.spent) / V) * rf,
    warnings,
  };
}

/** Plain-text trade list a treasurer can paste into an email or broker ticket. */
export function tradeListText(trades, { clubName = '', cash = 0 } = {}) {
  const lines = [];
  if (clubName) lines.push(`${clubName}: trade list`);
  const sells = trades.filter((t) => t.delta < 0);
  const buys = trades.filter((t) => t.delta > 0);
  for (const t of sells) lines.push(`SELL ${-t.delta} ${t.ticker} @ ~$${t.price.toFixed(2)} (≈ $${(-t.tradeValue).toFixed(2)})`);
  for (const t of buys) lines.push(`BUY ${t.delta} ${t.ticker} @ ~$${t.price.toFixed(2)} (≈ $${t.tradeValue.toFixed(2)})`);
  if (!sells.length && !buys.length) lines.push('No trades needed.');
  lines.push(`Cash left after trades: ≈ $${cash.toFixed(2)}`);
  lines.push('Prices are estimates; use limit orders. Not investment advice.');
  return lines.join('\n');
}
