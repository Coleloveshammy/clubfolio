// Step 2: Holdings (optional) — current positions, new cash, sell limit, snapshot.

import { state, update, parsedHoldings, snapshot, hasHoldings } from '../state.js';
import { h, card, field, slider, kpi, notice, pct, signedPct, money, num, readFile } from './dom.js';

const EXAMPLE = `AAPL 12 145.20
MSFT 6 310
KO 40 58.10
XOM 15 92.50`;

export function renderHoldings() {
  const parsed = parsedHoldings();
  const any = hasHoldings();

  const textarea = h('textarea', {
    rows: 7,
    spellcheck: false,
    placeholder: `One position per line: ticker, shares, cost per share\n${EXAMPLE}\n\nOr upload a broker CSV with Symbol and Quantity columns.`,
    value: state.holdings.text,
    onchange: (e) => update((s) => (s.holdings.text = e.target.value)),
  });
  const upload = h('input', {
    type: 'file',
    accept: '.csv,.txt,text/csv,text/plain',
    class: 'visually-hidden',
    id: 'holdings-file',
    onchange: async (e) => {
      const f = e.target.files[0];
      if (f) {
        const text = await readFile(f);
        update((s) => (s.holdings.text = text));
      }
    },
  });

  return h(
    'div.step',
    h('header.step-head', h('h1', 'Current holdings'), h('p.lede', 'Optional. If the club already owns stocks, ClubFolio rebalances them instead of starting from cash, and shows buy and sell trades.')),
    card(
      'Positions',
      field('Paste positions', textarea),
      h(
        'div.row-actions',
        h('label.btn.ghost', { for: 'holdings-file' }, 'Upload CSV'),
        upload,
        h('button.btn.ghost', { type: 'button', onclick: () => update((s) => (s.holdings.text = EXAMPLE)) }, 'Use example'),
        any ? h('button.btn.ghost', { type: 'button', onclick: () => update((s) => (s.holdings.text = '')) }, 'Clear') : null
      ),
      parsed.warnings.length ? notice('warn', h('strong', 'Some lines were skipped. '), parsed.warnings.slice(0, 5).join(' '), parsed.warnings.length > 5 ? ` (+${parsed.warnings.length - 5} more)` : '') : null,
      parsed.cash > 0 ? notice('info', `Found ${money(parsed.cash, 2)} of cash or money-market funds in the file; it counts as cash.`) : null,
      h(
        'div.grid2',
        field('New cash to add', h('div.money-input', h('span', '$'), h('input', { type: 'number', min: 0, step: 100, inputmode: 'decimal', value: state.holdings.newCash, onchange: (e) => update((s) => (s.holdings.newCash = Math.max(0, +e.target.value || 0))) }))),
        slider({ label: 'Max % of the portfolio to sell', min: 0, max: 1, step: 0.01, value: state.holdings.maxSell, fmt: (v) => pct(v, 0), onInput: (v) => update((s) => (s.holdings.maxSell = v)), hint: 'Limits turnover (and taxes) when rebalancing.' })
      )
    ),
    any ? renderSnapshot() : card(null, h('p.muted', 'No holdings entered: the club starts from the budget in step 1. You can skip this step.'))
  );
}

function renderSnapshot() {
  const snap = snapshot();
  const untracked = snap.rows.filter((r) => !r.tracked);
  return card(
    'Snapshot',
    h(
      'div.kpis',
      kpi('Value', money(snap.total), `${money(snap.posValue)} stocks + ${money(snap.cash)} cash`),
      kpi('Beta', num(snap.beta), 'vs the market (1.0)'),
      kpi('Forecast return', pct(snap.expReturn), 'next 12 months'),
      kpi('Gain / loss', snap.gainPct === null ? '–' : money(snap.gain), snap.gainPct === null ? 'add cost per share to see it' : signedPct(snap.gainPct), snap.gain >= 0 ? 'good' : 'bad')
    ),
    h('div.tags', snap.violations.length ? [h('span.tags-title', 'Breaks your limits:'), ...snap.violations.map((v) => h('span.tag.warn', v.text))] : h('span.tag.ok', '✓ Within every limit')),
    untracked.length
      ? notice('info', `No market data for ${untracked.map((r) => r.ticker).join(', ')} in the current stock list. ${state.data.source === 'practice' ? 'Practice data uses fictional companies; switch to Live market in step 3 to price real tickers.' : 'They are valued at cost and would be sold when rebalancing.'}`)
      : null,
    h(
      'div.table-wrap',
      h(
        'table.data',
        h('thead', h('tr', h('th', 'Ticker'), h('th.num', 'Shares'), h('th.num.hide-sm', 'Cost'), h('th.num', 'Price'), h('th.num', 'Value'), h('th.num', 'Gain'), h('th.num.hide-sm', 'Weight'))),
        h(
          'tbody',
          snap.rows.map((r) =>
            h(
              'tr',
              h('td', h('b', r.ticker), r.tracked ? null : h('span.muted.small', ' (no data)')),
              h('td.num', num(r.shares, r.shares % 1 ? 3 : 0)),
              h('td.num.hide-sm', r.cost === null ? '–' : money(r.cost, 2)),
              h('td.num', money(r.price, 2)),
              h('td.num', money(r.value)),
              h('td.num', { class: r.gain === null ? null : r.gain >= 0 ? 'pos' : 'neg' }, r.gainPct === null ? '–' : signedPct(r.gainPct)),
              h('td.num.hide-sm', pct(r.value / snap.total))
            )
          )
        )
      )
    )
  );
}
