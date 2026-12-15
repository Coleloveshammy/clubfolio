// Step 4: Forecast — regression table and scatter of each stock vs the market.

import { state, update, forecasts, marketForecast, riskFree } from '../state.js';
import { h, card, segmented, pct, num, kpi } from './dom.js';
import { regressionScatter } from './charts.js';

const METHODS = [
  { id: 'capm', label: 'Regression' },
  { id: 'mean', label: 'Historical mean' },
  { id: 'ar1', label: 'AR(1)' },
];

export function renderForecast() {
  const rows = forecasts();
  const m = marketForecast();
  const selected = rows.find((r) => r.ticker === state.selectedTicker) || rows[0];
  const months = rows[0]?.n || 0;
  const advanced = state.method !== 'capm' || state.showAdvanced;

  return h(
    'div.step',
    h(
      'header.step-head',
      h('h1', 'Forecast returns'),
      h('p.lede', 'Each stock’s monthly returns are regressed on the market’s. Beta measures how much the stock moves with the market; alpha is the return left over. ', h('b', 'Expected return = alpha + beta × forecast market return.'))
    ),
    card(
      null,
      h(
        'div.kpis',
        kpi('Market forecast', pct(m), `${state.scenarios[state.profile.outlook].label} outlook (step 1)`),
        kpi('Risk-free rate', pct(riskFree(), 2), state.data.source === 'live' ? '3-month T-bill' : 'assumed'),
        kpi('History', `${months} months`, 'monthly returns')
      ),
      h(
        'details.advanced',
        { open: advanced, ontoggle: (e) => (state.showAdvanced = e.target.open) },
        h('summary', 'Advanced: forecast method'),
        segmented('method', METHODS, state.method, (v) => update((s) => (s.method = v)), { label: 'Forecast method' }),
        h('p.hint', state.method === 'mean' ? 'Historical mean: the average monthly return × 12. Ignores your market outlook.' : state.method === 'ar1' ? 'AR(1): fits r(t) = c + φ·r(t−1) and rolls it forward 12 months. Momentum (φ > 0) or reversal (φ < 0) shows up here; usually weak.' : 'Regression (market model): alpha + beta × your market forecast. Alpha is annualized (monthly × 12).')
      )
    ),
    card(
      'Forecast table',
      h('p.muted.small', 'Click a stock to see its scatter plot. R² is the share of the stock’s ups and downs explained by the market; low R² means a noisy estimate.'),
      h(
        'div.table-wrap',
        h(
          'table.data.clickable',
          h('thead', h('tr', h('th', 'Ticker'), h('th.num', 'Alpha'), h('th.num', 'Beta'), h('th.num', 'R²'), advanced ? [h('th.num.hide-sm', 'Hist. mean'), h('th.num.hide-sm', 'AR(1)')] : null, h('th.num', 'Forecast'))),
          h(
            'tbody',
            rows.map((r) =>
              h(
                'tr',
                {
                  class: r.ticker === selected?.ticker ? 'selected' : null,
                  tabindex: 0,
                  'aria-selected': String(r.ticker === selected?.ticker),
                  onclick: () => update((s) => (s.selectedTicker = r.ticker)),
                  onkeydown: (e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), update((s) => (s.selectedTicker = r.ticker))),
                },
                h('td', h('b', r.ticker), h('span.muted.small.hide-sm', ` ${r.sector}`)),
                h('td.num', { class: r.alpha >= 0 ? 'pos' : 'neg' }, pct(r.alpha)),
                h('td.num', num(r.beta)),
                h('td.num', num(r.r2)),
                advanced ? [h('td.num.hide-sm', pct(r.hist)), h('td.num.hide-sm', pct(r.ar1))] : null,
                h('td.num', h('b', pct(r.forecast)))
              )
            )
          )
        )
      )
    ),
    selected ? scatterCard(selected, m) : null
  );
}

function scatterCard(r, m) {
  const pts = r.scatter.x.map((x, i) => ({ x, y: r.scatter.y[i], month: r.scatter.months[i] }));
  const ci = 1.96 * r.seBeta;
  return card(
    `${r.ticker} vs the market`,
    h('p.muted', r.name && r.name !== r.ticker ? `${r.name} · ${r.sector}` : r.sector),
    regressionScatter({ points: pts, fit: { alpha: r.scatter.alphaMonthly, beta: r.beta }, ticker: r.ticker }),
    h(
      'dl.facts',
      h('div', h('dt', 'Beta'), h('dd', `${num(r.beta)} (95% range ${num(r.beta - ci)} to ${num(r.beta + ci)})`)),
      h('div', h('dt', 'Alpha'), h('dd', `${pct(r.alpha)} a year (${pct(r.scatter.alphaMonthly, 2)} a month)`)),
      h('div', h('dt', 'R²'), h('dd', `${num(r.r2)}: the market explains ${pct(r.r2, 0)} of the variation`)),
      h('div', h('dt', 'Forecast'), h('dd', `${pct(r.alpha)} + ${num(r.beta)} × ${pct(m)} = ${pct(r.capm)}`)),
      r.trueBeta !== undefined ? h('div', h('dt', 'True values'), h('dd', `Simulated with beta ${num(r.trueBeta)} and alpha ${pct(r.trueAlpha)}`)) : null
    )
  );
}
