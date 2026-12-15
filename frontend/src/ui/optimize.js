// Step 5: Optimize — LP solution, whole shares, trades, binding limits, risk.

import { covarianceMatrix, riskContributions } from '../engine/risk.js';
import { tradeListText } from '../engine/wholeShares.js';
import { state, update, solve, limitsOf, hasHoldings, marketForecast, riskFree } from '../state.js';
import { h, card, kpi, notice, pct, signedPct, money, num } from './dom.js';
import { sectorBars, riskReturnBubbles, moneyVsRisk } from './charts.js';

export function renderOptimize() {
  const limits = limitsOf();
  const { res, whole, stocks, V, snap } = solve(limits);
  const rebalancing = hasHoldings();
  const head = h(
    'header.step-head',
    h('h1', rebalancing ? 'Rebalance the portfolio' : 'Build the portfolio'),
    h('p.lede', 'A linear program picks the weights with the highest forecast return that meet every limit, then ClubFolio converts them into whole shares.')
  );

  if (res.status !== 'optimal') {
    return h(
      'div.step',
      head,
      card(
        'No portfolio meets all your limits',
        notice('error', h('ul.reasons', res.explanation.map((r) => h('li', r)))),
        h('p', 'Change the limits in ', h('button.link', { type: 'button', onclick: () => update((s) => (s.step = 'setup')) }, 'Setup'), rebalancing ? ' or the sell limit in Holdings' : '', ', or load more stocks.')
      )
    );
  }

  const w = whole || { trades: [], cash: V, spent: 0, expReturn: res.expReturn, beta: res.beta, divYield: res.divYield, weights: res.weights, warnings: [] };
  const held = w.trades.filter((t) => t.target > 0 || t.current > 0);
  const untracked = snap ? snap.rows.filter((r) => !r.tracked) : [];
  const nHeld = w.trades.filter((t) => t.target > 0).length;
  const sectors = {};
  w.trades.forEach((t) => {
    if (t.target > 0) sectors[t.sector] = (sectors[t.sector] || 0) + t.weight;
  });
  const sectorRows = Object.entries(sectors).sort((a, b) => b[1] - a[1]).map(([label, value]) => ({ label, value }));

  return h(
    'div.step',
    head,
    card(
      null,
      h(
        'div.kpis',
        kpi('Forecast return', pct(w.expReturn), `LP optimum ${pct(res.expReturn)}`),
        kpi('Portfolio beta', num(w.beta), `cap ${num(limits.maxBeta)}`),
        kpi('Dividend yield', pct(w.divYield, 2), limits.minYield > 0 ? `min ${pct(limits.minYield, 2)}` : 'of stocks held'),
        kpi('Holdings', String(nHeld), `${money(w.cash)} cash (${pct(w.cash / V)})`)
      ),
      res.nearOptimal ? notice('warn', 'Branch and bound hit its node limit: this portfolio meets every limit but may not be the very best one.') : null,
      w.warnings.length ? notice('warn', w.warnings.join(' ')) : null,
      h('p.muted.small', `Total value ${money(V)}${rebalancing ? ` (holdings ${money(snap.posValue)} + cash ${money(snap.cash)})` : ' (budget)'}. Forecast market return ${pct(marketForecast())}; cash earns ${pct(riskFree(), 2)}.`)
    ),
    rebalancing ? tradesCard(held, untracked, w, snap, V) : holdingsCard(held, V),
    card('Sectors', sectorBars(sectorRows, limits.maxSector)),
    bindingCard(res.binding),
    riskCard(stocks, w.weights),
    tradeListCard(held, untracked, w)
  );
}

function holdingsCard(rows, V) {
  return card(
    'Holdings to buy',
    h(
      'div.table-wrap',
      h(
        'table.data',
        h('thead', h('tr', h('th', 'Ticker'), h('th.hide-sm', 'Sector'), h('th.num', 'Shares'), h('th.num.hide-sm', 'Price'), h('th.num', 'Cost'), h('th.num', 'Weight'))),
        h(
          'tbody',
          rows.sort((a, b) => b.value - a.value).map((t) =>
            h('tr', h('td', h('b', t.ticker)), h('td.hide-sm', t.sector), h('td.num', t.target), h('td.num.hide-sm', money(t.price, 2)), h('td.num', money(t.value)), h('td.num', pct(t.weight)))
          )
        ),
        h('tfoot', h('tr', h('td', 'Total'), h('td.hide-sm'), h('td.num'), h('td.num.hide-sm'), h('td.num', money(rows.reduce((a, t) => a + t.value, 0))), h('td.num', pct(rows.reduce((a, t) => a + t.value, 0) / V))))
      )
    )
  );
}

function tradesCard(rows, untracked, w, snap, V) {
  const sold = w.sold / V;
  return card(
    'Trades',
    h('p.muted.small', `Selling ${pct(sold)} of the portfolio (limit ${pct(state.holdings.maxSell, 0)}).`),
    h(
      'div.table-wrap',
      h(
        'table.data',
        h('thead', h('tr', h('th', 'Ticker'), h('th.num', 'Now'), h('th.num', 'Target'), h('th', 'Trade'), h('th.num', 'Amount'), h('th.num.hide-sm', 'Weight'))),
        h(
          'tbody',
          rows
            .sort((a, b) => a.delta - b.delta)
            .map((t) =>
              h(
                'tr',
                h('td', h('b', t.ticker)),
                h('td.num', t.current),
                h('td.num', t.target),
                h('td', t.delta > 0 ? h('span.tag.buy', `Buy ${t.delta}`) : t.delta < 0 ? h('span.tag.sell', `Sell ${-t.delta}`) : h('span.muted', 'Hold')),
                h('td.num', t.delta ? money(Math.abs(t.tradeValue)) : '–'),
                h('td.num.hide-sm', pct(t.weight))
              )
            ),
          untracked.map((r) => h('tr', h('td', h('b', r.ticker)), h('td.num', r.shares), h('td.num', 0), h('td', h('span.tag.sell', `Sell ${r.shares}`)), h('td.num', money(r.value)), h('td.num.hide-sm', pct(0))))
        )
      )
    ),
    untracked.length ? notice('info', `${untracked.map((r) => r.ticker).join(', ')} ${untracked.length > 1 ? 'have' : 'has'} no market data, so the plan sells ${untracked.length > 1 ? 'them' : 'it'} (valued at cost).`) : null
  );
}

function bindingCard(binding) {
  if (!binding || !binding.length) {
    return card('What limits the return?', h('p.muted', 'No single limit is holding the forecast back: loosening any of them by one step gains nothing.'));
  }
  return card(
    'What limits the return?',
    h('p.muted.small', 'These limits are binding. Each row re-solves the problem with that one limit loosened by a step and shows the forecast return gained.'),
    h(
      'div.table-wrap',
      h(
        'table.data',
        h('thead', h('tr', h('th', 'Limit'), h('th.num', 'Now'), h('th.num', 'Loosened'), h('th.num', 'Gain'), h('th.hide-sm', 'Why'))),
        h(
          'tbody',
          binding.map((b) => h('tr', h('td', b.label), h('td.num', b.current), h('td.num', b.loosened), h('td.num.pos', signedPct(b.gain, 2)), h('td.hide-sm.muted.small', b.note)))
        )
      )
    ),
    h('p.hint', 'Loosening a limit raises the forecast but usually also raises risk. That trade-off is the club’s call.')
  );
}

function riskCard(stocks, weights) {
  const idx = stocks.map((_, i) => i).filter((i) => weights[i] > 1e-6);
  const heldStocks = idx.map((i) => stocks[i]);
  const hw = idx.map((i) => weights[i]);
  const cov = covarianceMatrix(heldStocks, state.data.market);
  const rc = riskContributions(hw, cov.matrix);
  const rows = heldStocks.map((s, k) => ({ label: s.ticker, money: rc.money[k], risk: rc.contrib[k] })).sort((a, b) => b.risk - a.risk);
  const points = stocks.filter((s) => s.allowed !== false).map((s) => ({ ticker: s.ticker, name: s.name, beta: s.beta, mu: s.mu, weight: weights[stocks.indexOf(s)] || 0 }));
  return card(
    'Risk',
    h('p.muted.small', `Estimated volatility ${pct(rc.vol)} a year (${cov.method === 'sample' ? `sample covariance over ${cov.months} shared months` : 'single-index model'}).`),
    h('h3', 'Risk vs forecast return'),
    h('p.hint', 'Filled bubbles are held, sized by weight. Stocks above the security market line forecast more return than their beta alone would justify.'),
    riskReturnBubbles({ points, rf: riskFree(), marketReturn: marketForecast() }),
    h('h3', 'Share of money vs share of risk'),
    h('p.hint', 'Risk share uses covariance contributions: w·(Σw) ÷ portfolio variance. A stock whose risk share is far above its money share drives the swings.'),
    moneyVsRisk(rows)
  );
}

function tradeListCard(held, untracked, w) {
  const trades = [...held, ...untracked.map((r) => ({ ticker: r.ticker, delta: -r.shares, price: r.price, tradeValue: -r.value }))];
  const text = tradeListText(trades, { clubName: state.profile.clubName, cash: w.cash });
  const status = h('span.muted.small', { role: 'status' });
  return card(
    'Trade list',
    h('textarea.mono', { rows: Math.min(14, text.split('\n').length + 1), readonly: true, value: text, 'aria-label': 'Trade list' }),
    h(
      'div.row-actions',
      h('button.btn.primary', {
        type: 'button',
        onclick: async () => {
          try {
            await navigator.clipboard.writeText(text);
            status.textContent = 'Copied.';
          } catch {
            status.textContent = 'Select the text and copy it manually.';
          }
        },
      }, 'Copy trade list'),
      status
    )
  );
}
