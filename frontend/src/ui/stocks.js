// Step 3: Stocks — Live market (backend), Upload my own (Yahoo CSVs), Practice data.

import { SECTORS } from '../engine/constants.js';
import { practiceData } from '../engine/practice.js';
import { parseYahooCSV } from '../engine/parsers.js';
import { pricesToReturns } from '../engine/regression.js';
import { loadLiveMarket } from '../api.js';
import { state, update, parsedHoldings, modelStocks } from '../state.js';
import { h, card, notice, pct, money, compactMoney, readFile, slider } from './dom.js';

const SOURCES = [
  { id: 'live', label: 'Live market', desc: 'Screen S&P 500 stocks for your club and download 5 years of real prices (needs the ClubFolio server).' },
  { id: 'upload', label: 'Upload my own', desc: 'Use Yahoo Finance history CSVs: one for the market (SPY or ^GSPC) and one per stock.' },
  { id: 'practice', label: 'Practice data', desc: '15 fictional companies with simulated returns. Works offline; good for learning.' },
];

let view = null; // which source panel is open (defaults to the loaded source)
let busy = null; // progress text while loading live data
let error = null;
let uploads = { market: null, stocks: [] };

export function renderStocks() {
  view = view || state.data.source;
  const d = state.data;
  return h(
    'div.step',
    h('header.step-head', h('h1', 'Choose stocks'), h('p.lede', 'Pick where the candidate stocks come from. Everything after this step uses the stocks loaded here.')),
    h(
      'div.source-cards',
      { role: 'tablist', 'aria-label': 'Stock source' },
      SOURCES.map((s) =>
        h(
          'button.source',
          { type: 'button', role: 'tab', 'aria-selected': String(view === s.id), class: view === s.id ? 'active' : null, onclick: () => { view = s.id; error = null; update(() => {}); } },
          h('span.source-title', s.label, d.source === s.id ? h('span.badge.ok', 'loaded') : null),
          h('span.source-desc', s.desc)
        )
      )
    ),
    view === 'live' ? livePanel() : view === 'upload' ? uploadPanel() : practicePanel(),
    loadedTable()
  );
}

function livePanel() {
  const owned = parsedHoldings().holdings.map((x) => x.ticker);
  return card(
    'Live market',
    h('p', 'ClubFolio screens the S&P 500 using your setup: allowed sectors, values screens, company size and goal. It always includes your tickers to consider', owned.length ? ` and the ${owned.length} stocks the club owns` : '', ', drops tickers to avoid, and spreads picks across sectors with a mix of betas.'),
    slider({ label: 'Number of candidate stocks', min: 8, max: 40, step: 1, value: state.liveCount, fmt: String, onInput: (v) => update((s) => (s.liveCount = v)) }),
    h(
      'div.row-actions',
      h('button.btn.primary', { type: 'button', disabled: !!busy, onclick: runLive }, busy ? 'Loading…' : state.data.source === 'live' ? 'Screen again' : 'Find stocks')
    ),
    busy ? h('p.progress', { role: 'status' }, h('span.spinner', { 'aria-hidden': 'true' }), busy) : null,
    error ? notice('error', h('strong', 'Could not load live data. '), error) : null,
    state.data.source === 'live'
      ? h(
          'div',
          h('p.muted.small', `Prices as of ${state.data.asOf} (delayed). Risk-free rate ${pct(state.data.rf, 2)} from ${state.data.rfSource}.`),
          state.data.notes?.length ? notice('info', state.data.notes.join(' ')) : null,
          state.data.dropped?.length ? notice('warn', h('strong', 'Dropped for missing data: '), state.data.dropped.map((x) => `${x.ticker} (${x.reason})`).join('; ')) : null
        )
      : null
  );
}

async function runLive() {
  error = null;
  busy = 'Starting…';
  update(() => {});
  try {
    const owned = parsedHoldings().holdings.map((x) => x.ticker);
    const data = await loadLiveMarket(state.profile, owned, state.liveCount, (msg) => {
      busy = msg;
      update(() => {});
    });
    busy = null;
    update((s) => {
      s.data = data;
      s.selectedTicker = null;
    });
  } catch (e) {
    busy = null;
    error = e.message;
    update(() => {});
  }
}

function practicePanel() {
  return card(
    'Practice data',
    h('p', 'Fifteen fictional companies across nine sectors, with 60 months of simulated returns. Each is generated from a known alpha and beta, so you can see how close the regression gets. A few fail values screens (tobacco, weapons, fossil fuels, gambling, alcohol), so you can try those too.'),
    h('div.row-actions', h('button.btn.primary', { type: 'button', onclick: () => update((s) => { s.data = practiceData(); s.selectedTicker = null; }) }, state.data.source === 'practice' ? 'Reload practice data' : 'Use practice data'))
  );
}

function uploadPanel() {
  const marketInput = h('input', { type: 'file', accept: '.csv', id: 'up-market', class: 'visually-hidden', onchange: (e) => addFiles(e.target.files, true) });
  const stockInput = h('input', { type: 'file', accept: '.csv', multiple: true, id: 'up-stocks', class: 'visually-hidden', onchange: (e) => addFiles(e.target.files, false) });
  const ready = uploads.market && uploads.stocks.length >= 2;
  return card(
    'Upload my own',
    h('ol.steps-list',
      h('li', 'On finance.yahoo.com open a ticker, choose ', h('b', 'Historical Data'), ', set the frequency to ', h('b', 'Monthly'), ' and a range of 3–5 years, and download the CSV.'),
      h('li', 'Do this for the market (SPY or ^GSPC) and for each stock. The file name becomes the ticker (AAPL.csv → AAPL).'),
      h('li', 'Set each stock’s sector and dividend yield below, then load.')),
    h(
      'div.row-actions',
      h('label.btn.ghost', { for: 'up-market' }, uploads.market ? `Market: ${uploads.market.ticker} ✓` : 'Market CSV'),
      marketInput,
      h('label.btn.ghost', { for: 'up-stocks' }, 'Add stock CSVs'),
      stockInput
    ),
    error ? notice('error', error) : null,
    uploads.stocks.length
      ? h(
          'div.table-wrap',
          h(
            'table.data.compact',
            h('thead', h('tr', h('th', 'Ticker'), h('th', 'Sector'), h('th.num', 'Yield %'), h('th.num.hide-sm', 'Months'), h('th', ''))),
            h(
              'tbody',
              uploads.stocks.map((s, i) =>
                h(
                  'tr',
                  h('td', h('b', s.ticker)),
                  h('td', h('select', { 'aria-label': `${s.ticker} sector`, onchange: (e) => (s.sector = e.target.value) }, SECTORS.map((x) => h('option', { selected: x === s.sector }, x)))),
                  h('td.num', h('input.small-num', { type: 'number', min: 0, max: 20, step: 0.1, value: +(s.divYield * 100).toFixed(2), 'aria-label': `${s.ticker} dividend yield`, onchange: (e) => (s.divYield = Math.max(0, +e.target.value || 0) / 100) })),
                  h('td.num.hide-sm', s.points.length),
                  h('td', h('button.link', { type: 'button', onclick: () => { uploads.stocks.splice(i, 1); update(() => {}); } }, 'Remove'))
                )
              )
            )
          )
        )
      : null,
    h('div.row-actions', h('button.btn.primary', { type: 'button', disabled: !ready, onclick: useUploads }, 'Load these stocks'), ready ? null : h('span.muted.small', 'Need the market file and at least 2 stocks.'))
  );
}

async function addFiles(files, isMarket) {
  error = null;
  const errs = [];
  for (const f of files) {
    try {
      const parsed = parseYahooCSV(await readFile(f));
      const ticker = f.name.replace(/\.csv$/i, '').replace(/\s*\(\d+\)$/, '').toUpperCase();
      const item = { ticker, points: parsed.points, price: parsed.lastClose, sector: SECTORS[0], divYield: 0 };
      if (isMarket) uploads.market = item;
      else {
        uploads.stocks = uploads.stocks.filter((s) => s.ticker !== ticker);
        uploads.stocks.push(item);
      }
    } catch (e) {
      errs.push(`${f.name}: ${e.message}`);
    }
  }
  if (errs.length) error = errs.join(' ');
  update(() => {});
}

function useUploads() {
  const market = pricesToReturns(uploads.market.points);
  const stocks = uploads.stocks.map((s) => ({ ticker: s.ticker, name: s.ticker, sector: s.sector, price: s.price, divYield: s.divYield, screens: [], returns: pricesToReturns(s.points) }));
  update((st) => {
    st.data = { source: 'upload', market, stocks, rf: st.data.rf ?? 0.04, rfSource: 'default', asOf: uploads.market.points.at(-1).month };
    st.selectedTicker = null;
  });
}

function loadedTable() {
  const stocks = modelStocks();
  const raw = state.data.stocks;
  const excluded = stocks.filter((s) => s.allowed === false);
  return card(
    `Loaded: ${raw.length} stocks (${SOURCES.find((s) => s.id === state.data.source)?.label})`,
    excluded.length ? h('p.muted.small', `${excluded.length} excluded by your setup and will not be bought.`) : null,
    h(
      'div.table-wrap',
      h(
        'table.data',
        h('thead', h('tr', h('th', 'Ticker'), h('th.hide-sm', 'Name'), h('th', 'Sector'), h('th.num', 'Price'), h('th.num', 'Yield'), h('th.num.hide-sm', 'Mkt cap'), h('th.hide-sm', 'Status'))),
        h(
          'tbody',
          stocks.map((s) =>
            h(
              'tr',
              { class: s.allowed === false ? 'dim' : null },
              h('td', h('b', s.ticker), s.allowed === false ? h('span.only-sm.muted.small', ' excluded') : null),
              h('td.hide-sm', s.name),
              h('td', s.sector),
              h('td.num', money(s.price, 2)),
              h('td.num', pct(s.divYield, 1)),
              h('td.num.hide-sm', compactMoney(s.marketCap)),
              h('td.hide-sm', s.allowed === false ? h('span.tag.warn', `Excluded: ${s.excludedReason}`) : s.reason ? h('span.muted.small', s.reason) : h('span.tag.ok', 'Eligible'))
            )
          )
        )
      )
    )
  );
}
