// Step 6: Decide — compare portfolios across bear / base / bull markets.

import { SCENARIOS, STYLE_BETAS } from '../engine/constants.js';
import { payoffTable, decisionSummary } from '../engine/decision.js';
import { state, update, solve, limitsOf, hasHoldings, snapshot, modelStocks, riskFree } from '../state.js';
import { h, card, pct, num, notice } from './dom.js';

const STYLES = [
  { id: 'aggressive', label: 'Aggressive' },
  { id: 'balanced', label: 'Balanced' },
  { id: 'defensive', label: 'Defensive' },
];

export function renderDecide() {
  const base = limitsOf();
  const stocks = modelStocks();
  const ports = [];
  const failed = [];
  for (const st of STYLES) {
    const { res, whole } = solve({ ...base, maxBeta: STYLE_BETAS[st.id] }, { binding: false });
    if (res.status === 'optimal') ports.push({ id: st.id, label: st.label, note: `beta cap ${num(STYLE_BETAS[st.id], 1)}`, stocks, weights: whole ? whole.weights : res.weights });
    else failed.push(`${st.label} (beta cap ${num(STYLE_BETAS[st.id], 1)})`);
  }
  const mine = solve(base, { binding: false });
  if (mine.res.status === 'optimal') ports.push({ id: 'optimized', label: 'Your optimized', note: `step 5, beta cap ${num(base.maxBeta)}`, stocks, weights: mine.whole ? mine.whole.weights : mine.res.weights });
  if (hasHoldings()) ports.push({ id: 'current', label: 'Current holdings', note: 'no trades', stocks, weights: snapshot().weights });

  const rf = riskFree();
  const table = ports.length ? payoffTable(ports, state.scenarios, rf) : null;
  const win = (id, rule) => table && table.winners[rule] === id;
  const probOk = table && Math.abs(table.probSum - 1) < 1e-6;

  const scenarioInput = (k, field, scale) =>
    h('input.small-num', {
      type: 'number',
      step: field === 'prob' ? 5 : 1,
      min: field === 'prob' ? 0 : -90,
      max: field === 'prob' ? 100 : 200,
      value: +(state.scenarios[k][field] * scale).toFixed(1),
      'aria-label': `${state.scenarios[k].label} ${field === 'prob' ? 'probability' : 'market return'} (%)`,
      onchange: (e) => update((s) => (s.scenarios[k][field] = (+e.target.value || 0) / scale)),
    });

  return h(
    'div.step',
    h('header.step-head', h('h1', 'Decide'), h('p.lede', 'Three portfolios that differ only in their beta cap, plus yours, tested against a bear, base and bull market. Edit the market returns and probabilities to match the club’s view.')),
    card(
      'Market scenarios',
      h(
        'div.scenario-grid',
        SCENARIOS.map((k) =>
          h('div.scenario', h('span.scenario-name', state.scenarios[k].label), h('label', 'Market return ', scenarioInput(k, 'market', 100), ' %'), h('label', 'Probability ', scenarioInput(k, 'prob', 100), ' %'))
        )
      ),
      probOk ? null : notice('warn', `Probabilities add up to ${pct(table ? table.probSum : 0, 0)}; ClubFolio rescales them to 100% for the EMV.`)
    ),
    failed.length ? notice('warn', `No portfolio meets your other limits for: ${failed.join(', ')}.`) : null,
    table
      ? card(
          'Payoff table',
          h('p.muted.small', 'Forecast one-year return in each scenario: Σ weight × (alpha + beta × market return), plus cash at the risk-free rate. Winners are highlighted.'),
          h(
            'div.table-wrap',
            h(
              'table.data.payoff',
              h(
                'thead',
                h('tr', h('th', 'Portfolio'), SCENARIOS.map((k) => h('th.num', state.scenarios[k].label, h('span.th-sub', pct(state.scenarios[k].market, 0)))), h('th.num', 'EMV'), h('th.num.hide-sm', 'Maximax'), h('th.num.hide-sm', 'Maximin'))
              ),
              h(
                'tbody',
                table.rows.map((r) => {
                  const p = ports.find((x) => x.id === r.id);
                  return h(
                    'tr',
                    { class: r.id === 'current' || r.id === 'optimized' ? 'extra' : null },
                    h('th', { scope: 'row' }, r.label, h('span.muted.small.block', p.note)),
                    SCENARIOS.map((k) => h('td.num', { class: r.payoffs[k] < 0 ? 'neg' : null }, pct(r.payoffs[k]))),
                    h('td.num', { class: win(r.id, 'emv') ? 'win' : null }, pct(r.emv), win(r.id, 'emv') ? h('span.win-mark', { 'aria-label': 'best EMV' }, ' ★') : null),
                    h('td.num.hide-sm', { class: win(r.id, 'maximax') ? 'win' : null }, pct(r.best), win(r.id, 'maximax') ? h('span.win-mark', ' ★') : null),
                    h('td.num.hide-sm', { class: win(r.id, 'maximin') ? 'win' : null }, pct(r.worst), win(r.id, 'maximin') ? h('span.win-mark', ' ★') : null)
                  );
                })
              )
            )
          ),
          h(
            'ul.rules',
            h('li', h('b', 'EMV'), ' (expected monetary value): probability-weighted average. Winner: ', h('b', label(table, 'emv')), '.'),
            h('li', h('b', 'Maximax'), ': best result in the best case (optimist). Winner: ', h('b', label(table, 'maximax')), '.'),
            h('li', h('b', 'Maximin'), ': best result in the worst case (pessimist). Winner: ', h('b', label(table, 'maximin')), '.')
          ),
          sameNote(ports),
          h('p.summary', decisionSummary(table))
        )
      : card(null, notice('error', 'No portfolio could be built with these limits. Go back to Optimize to see why.'))
  );
}

/** Point out portfolios that came out identical (another limit binds before the beta cap). */
function sameNote(ports) {
  const styles = ports.filter((p) => STYLES.some((s) => s.id === p.id));
  const pairs = [];
  for (let i = 0; i < styles.length; i++)
    for (let j = i + 1; j < styles.length; j++)
      if (styles[i].weights.every((w, k) => Math.abs(w - styles[j].weights[k]) < 1e-9)) pairs.push(`${styles[i].label} and ${styles[j].label}`);
  if (!pairs.length) return null;
  return h('p.hint', `${pairs.join('; ')} came out the same: your other limits (per stock, per sector, yield) bind before the beta cap does, so raising the cap changes nothing.`);
}

const label = (t, rule) => t.rows.find((r) => r.id === t.winners[rule])?.label || '–';
