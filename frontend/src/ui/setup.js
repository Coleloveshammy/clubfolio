// Step 1: Setup — the club profile and limits.

import { SECTORS, VALUE_SCREENS, SIZE_OPTIONS, HORIZONS } from '../engine/constants.js';
import { parseTickers } from '../engine/parsers.js';
import { state, update, applyPreset } from '../state.js';
import { h, card, field, segmented, slider, chip, pct, num } from './dom.js';

export function renderSetup() {
  const p = state.profile;
  const set = (k, v, opts) => update((s) => (s.profile[k] = v), opts);
  const setLimit = (k, v) =>
    update((s) => {
      s.profile[k] = v;
      s.profile.risk = 'custom';
    });

  const tickersInput = (key, placeholder) =>
    h('input', {
      type: 'text',
      value: (p[key] || []).join(', '),
      placeholder,
      autocapitalize: 'characters',
      spellcheck: false,
      onchange: (e) => set(key, parseTickers(e.target.value)),
    });

  return h(
    'div.step',
    h('header.step-head', h('h1', 'Set up your club'), h('p.lede', 'Tell ClubFolio what the club wants. The risk preset fills in the limits below; move any slider to make your own.')),
    card(
      'Club',
      h(
        'div.grid2',
        field('Club name', h('input', { type: 'text', value: p.clubName, placeholder: 'e.g. Riverside Investment Club', onchange: (e) => set('clubName', e.target.value.trim()) })),
        field('Budget to invest', h('div.money-input', h('span', '$'), h('input', { type: 'number', min: 0, step: 100, inputmode: 'decimal', value: p.budget, onchange: (e) => set('budget', Math.max(0, +e.target.value || 0)) })), 'Ignored when you enter current holdings in step 2: then the portfolio value plus new cash is used.')
      ),
      h('div.field', h('span.label', 'Goal'), segmented('goal', [{ id: 'growth', label: 'Growth' }, { id: 'balanced', label: 'Balanced' }, { id: 'income', label: 'Income' }], p.goal, (v) => set('goal', v), { label: 'Goal' })),
      h(
        'div.grid2',
        field('Time horizon', h('select', { onchange: (e) => set('horizon', e.target.value) }, HORIZONS.map((o) => h('option', { value: o.id, selected: o.id === p.horizon }, o.label))), p.horizon === 'short' ? 'With less than a year, consider a bigger cash reserve: stocks can fall a lot in a few months.' : null),
        field('Company size', h('select', { onchange: (e) => set('size', e.target.value) }, SIZE_OPTIONS.map((o) => h('option', { value: o.id, selected: o.id === p.size }, o.label))), 'Used by Live market screening.')
      )
    ),
    card(
      'What the club will own',
      h('div.field', h('span.label', 'Allowed sectors'), h('div.chips', SECTORS.map((sec) => chip(sec, p.sectors.includes(sec), (on) => set('sectors', on ? SECTORS.filter((x) => x === sec || p.sectors.includes(x)) : p.sectors.filter((x) => x !== sec))))),
        h('div.mini-actions', h('button.link', { type: 'button', onclick: () => set('sectors', SECTORS.slice()) }, 'All'), h('button.link', { type: 'button', onclick: () => set('sectors', []) }, 'None'))),
      h('div.field', h('span.label', 'Values screens: exclude'), h('div.chips', VALUE_SCREENS.map((v) => chip(v.label, p.screens.includes(v.id), (on) => set('screens', on ? [...p.screens, v.id] : p.screens.filter((x) => x !== v.id)))))),
      h('div.grid2', field('Tickers to avoid', tickersInput('avoid', 'e.g. TSLA, META')), field('Tickers to consider', tickersInput('consider', 'e.g. AAPL, COST'), 'Always included when screening live stocks.'))
    ),
    card(
      'Risk and limits',
      h('div.field', h('span.label', 'Risk preset'), segmented('risk', [{ id: 'conservative', label: 'Conservative' }, { id: 'moderate', label: 'Moderate' }, { id: 'aggressive', label: 'Aggressive' }, { id: 'custom', label: 'Custom' }], p.risk, (v) => (v === 'custom' ? set('risk', 'custom') : applyPreset(v)), { label: 'Risk preset' })),
      h('div.field', h('span.label', 'Market outlook'), segmented('outlook', [{ id: 'bear', label: `Bear (${pct(state.scenarios.bear.market, 0)})` }, { id: 'base', label: `Base (${pct(state.scenarios.base.market, 0)})` }, { id: 'bull', label: `Bull (${pct(state.scenarios.bull.market, 0)})` }], p.outlook, (v) => set('outlook', v), { label: 'Market outlook' }), h('p.hint', 'The market return the forecasts assume for the next year. Edit the numbers in step 6.')),
      h(
        'div.grid2.sliders',
        slider({ label: 'Cash reserve', min: 0, max: 0.5, step: 0.01, value: p.cashReserve, fmt: (v) => pct(v, 0), onInput: (v) => setLimit('cashReserve', v) }),
        slider({ label: 'Max % per stock', min: 0.02, max: 1, step: 0.01, value: p.maxStock, fmt: (v) => pct(v, 0), onInput: (v) => setLimit('maxStock', v) }),
        slider({ label: 'Max % per sector', min: 0.05, max: 1, step: 0.01, value: p.maxSector, fmt: (v) => pct(v, 0), onInput: (v) => setLimit('maxSector', v) }),
        slider({ label: 'Max portfolio beta', min: 0.2, max: 2, step: 0.05, value: p.maxBeta, fmt: (v) => num(v, 2), onInput: (v) => setLimit('maxBeta', v), hint: 'Beta 1.0 moves like the market; cash counts as 0.' }),
        slider({ label: 'Min dividend yield', min: 0, max: 0.06, step: 0.0025, value: p.minYield, fmt: (v) => pct(v, 2), onInput: (v) => setLimit('minYield', v), hint: 'Average yield of the stocks held.' })
      ),
      h(
        'details.advanced',
        { open: p.minHoldings > 0 },
        h('summary', 'Advanced: minimum number of holdings'),
        h('p.hint', 'Forces diversification. Uses 0/1 variables solved by branch and bound, so it can take a moment with many stocks.'),
        h(
          'div.grid2.sliders',
          slider({ label: 'At least N holdings (0 = off)', min: 0, max: 30, step: 1, value: p.minHoldings, fmt: (v) => (v ? String(v) : 'Off'), onInput: (v) => set('minHoldings', v) }),
          slider({ label: 'Each holding at least', min: 0, max: 0.1, step: 0.005, value: p.minHoldingWeight, fmt: (v) => pct(v, 1), onInput: (v) => set('minHoldingWeight', v) })
        )
      )
    )
  );
}
