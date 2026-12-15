// App state, persistence, and the derived numbers every step shares.

import { defaultProfile, DEFAULT_SCENARIOS, RISK_PRESETS } from './engine/constants.js';
import { practiceData } from './engine/practice.js';
import { forecastStock } from './engine/regression.js';
import { applyProfile, holdingsSnapshot } from './engine/holdings.js';
import { parseHoldings } from './engine/parsers.js';
import { optimizePortfolio } from './engine/portfolio.js';
import { toWholeShares } from './engine/wholeShares.js';

const KEY = 'clubfolio:v1';

export const STEPS = [
  { id: 'setup', label: 'Setup' },
  { id: 'holdings', label: 'Holdings' },
  { id: 'stocks', label: 'Stocks' },
  { id: 'forecast', label: 'Forecast' },
  { id: 'optimize', label: 'Optimize' },
  { id: 'decide', label: 'Decide' },
];

function fresh() {
  return {
    step: 'setup',
    profile: defaultProfile(),
    holdings: { text: '', newCash: 0, maxSell: 0.2 },
    data: practiceData(),
    method: 'capm',
    scenarios: structuredClone(DEFAULT_SCENARIOS),
    liveCount: 20,
    selectedTicker: null,
  };
}

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return fresh();
    const saved = JSON.parse(raw);
    const base = fresh();
    return {
      ...base,
      ...saved,
      profile: { ...base.profile, ...saved.profile },
      holdings: { ...base.holdings, ...saved.holdings },
      scenarios: { ...base.scenarios, ...saved.scenarios },
      data: saved.data && saved.data.stocks?.length ? saved.data : base.data,
    };
  } catch {
    return fresh();
  }
}

export const state = load();

const listeners = new Set();
export const subscribe = (fn) => listeners.add(fn);

let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* storage full or blocked: the app still works */
  }
}
// Don't lose the last change if the tab closes inside the save delay.
if (typeof window !== 'undefined') window.addEventListener('pagehide', save);

/** Apply a change, invalidate derived values, persist and re-render. */
export function update(fn, { render = true } = {}) {
  fn(state);
  cache.clear();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, 150);
  if (render) listeners.forEach((l) => l());
}

export function resetAll() {
  localStorage.removeItem(KEY);
  Object.assign(state, fresh());
  cache.clear();
  listeners.forEach((l) => l());
}

export function applyPreset(name) {
  update((s) => {
    s.profile.risk = name;
    if (RISK_PRESETS[name]) Object.assign(s.profile, RISK_PRESETS[name]);
  });
}

// ---------- derived values (memoized until the next update) ----------
const cache = new Map();
const memo = (key, fn) => {
  if (!cache.has(key)) cache.set(key, fn());
  return cache.get(key);
};

export const marketForecast = () => state.scenarios[state.profile.outlook]?.market ?? 0.07;
export const riskFree = () => state.data.rf ?? 0.04;

export const limitsOf = (p = state.profile) => ({
  cashReserve: p.cashReserve,
  maxStock: p.maxStock,
  maxSector: p.maxSector,
  maxBeta: p.maxBeta,
  minYield: p.minYield,
  minHoldings: p.minHoldings || 0,
  minHoldingWeight: p.minHoldingWeight || 0,
});

/** Every loaded stock with its regression fit and forecast. */
export const forecasts = () =>
  memo('forecasts', () => {
    const { market, stocks } = state.data;
    const m = marketForecast();
    const out = [];
    for (const s of stocks) {
      try {
        const f = forecastStock(s, market, m, state.method);
        out.push({ ...s, ...f, mu: f.forecast });
      } catch {
        /* too little history: skip */
      }
    }
    return out;
  });

/** Stocks ready for the optimizer, with the profile's exclusions applied. */
export const modelStocks = () => memo('model', () => applyProfile(forecasts(), state.profile));

export const parsedHoldings = () => memo('parsed', () => parseHoldings(state.holdings.text || ''));

export const hasHoldings = () => parsedHoldings().holdings.length > 0;

export const snapshot = () =>
  memo('snapshot', () => {
    const p = parsedHoldings();
    return holdingsSnapshot(p.holdings, modelStocks(), limitsOf(), { newCash: +state.holdings.newCash || 0, existingCash: p.cash, rf: riskFree() });
  });

/** Total value being invested: holdings + cash when rebalancing, else the budget. */
export const totalValue = () => (hasHoldings() ? snapshot().total : +state.profile.budget || 0);

export const rebalInput = (maxSell = state.holdings.maxSell) => {
  if (!hasHoldings()) return null;
  const snap = snapshot();
  return { current: snap.current, untracked: snap.untracked, maxSell };
};

/** The optimized portfolio plus its whole-share version. */
export function solve(limits = limitsOf(), { binding = true } = {}) {
  const key = `solve:${JSON.stringify(limits)}:${binding}`;
  return memo(key, () => {
    const stocks = modelStocks();
    const rebal = rebalInput();
    const rf = riskFree();
    const res = optimizePortfolio({ stocks, limits, rebal, rf, binding });
    if (res.status !== 'optimal') return { res, stocks };
    const snap = hasHoldings() ? snapshot() : null;
    const V = totalValue();
    const untrackedValue = snap ? snap.rows.filter((r) => !r.tracked).reduce((a, r) => a + r.value, 0) : 0;
    const whole = V > 0
      ? toWholeShares({
          stocks,
          weights: res.weights,
          totalValue: V,
          limits,
          currentShares: snap ? snap.currentShares : {},
          maxSell: rebal ? rebal.maxSell : null,
          untrackedValue,
          rf,
        })
      : null;
    return { res, whole, stocks, V, snap };
  });
}
