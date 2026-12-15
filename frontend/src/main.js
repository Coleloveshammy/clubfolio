import './styles.css';
import { state, update, subscribe, STEPS, resetAll } from './state.js';
import { h, resetIds } from './ui/dom.js';
import { renderSetup } from './ui/setup.js';
import { renderHoldings } from './ui/holdings.js';
import { renderStocks } from './ui/stocks.js';
import { renderForecast } from './ui/forecast.js';
import { renderOptimize } from './ui/optimize.js';
import { renderDecide } from './ui/decide.js';
import { openShareDialog, loadSharedLinkIfAny, renderShareBanner } from './ui/share.js';

const RENDER = { setup: renderSetup, holdings: renderHoldings, stocks: renderStocks, forecast: renderForecast, optimize: renderOptimize, decide: renderDecide };
const main = document.getElementById('main');
const nav = document.getElementById('steps');

function go(id) {
  update((s) => (s.step = id));
  window.scrollTo({ top: 0 });
  main.focus({ preventScroll: true });
}

function renderNav() {
  const i = STEPS.findIndex((s) => s.id === state.step);
  nav.replaceChildren(
    h(
      'ol',
      STEPS.map((s, k) =>
        h(
          'li',
          h('button', { type: 'button', class: s.id === state.step ? 'current' : k < i ? 'done' : null, 'aria-current': s.id === state.step ? 'step' : null, onclick: () => go(s.id) }, h('span.num', String(k + 1)), h('span.lbl', s.label))
        )
      )
    )
  );
  const label = document.getElementById('club-label');
  label.textContent = state.profile.clubName || 'Portfolio builder for investment clubs';
}

let firstPaint = true;
function render() {
  const active = document.activeElement;
  const focusId = active && main.contains(active) ? active.id : null;
  resetIds();
  renderNav();
  const i = STEPS.findIndex((s) => s.id === state.step);
  let body;
  try {
    body = RENDER[state.step]();
  } catch (e) {
    console.error(e);
    body = h('div.step', h('div.notice.error', h('strong', 'Something went wrong. '), e.message, ' ', h('button.link', { type: 'button', onclick: resetAll }, 'Reset ClubFolio')));
  }
  const prev = STEPS[i - 1];
  const next = STEPS[i + 1];
  body.append(
    h(
      'div.step-nav',
      prev ? h('button.btn.ghost', { type: 'button', onclick: () => go(prev.id) }, `← ${prev.label}`) : h('button.link.reset', { type: 'button', onclick: () => confirm('Clear everything and start over?') && resetAll() }, 'Start over'),
      next ? h('button.btn.primary', { type: 'button', onclick: () => go(next.id) }, `Next: ${next.label} →`) : null
    )
  );
  const banner = renderShareBanner();
  if (banner) body.prepend(banner);
  main.replaceChildren(body);
  if (focusId) document.getElementById(focusId)?.focus({ preventScroll: true });
  if (firstPaint) firstPaint = false;
}

// Theme: follow the OS unless the user picks one.
const THEME_KEY = 'clubfolio:theme';
function applyTheme(t) {
  if (t) document.documentElement.dataset.theme = t;
  else delete document.documentElement.dataset.theme;
}
applyTheme(localStorage.getItem(THEME_KEY));
document.getElementById('theme-btn').addEventListener('click', () => {
  const dark = document.documentElement.dataset.theme
    ? document.documentElement.dataset.theme === 'dark'
    : matchMedia('(prefers-color-scheme: dark)').matches;
  const t = dark ? 'light' : 'dark';
  localStorage.setItem(THEME_KEY, t);
  applyTheme(t);
});

document.getElementById('share-btn').addEventListener('click', () => openShareDialog().catch((e) => alert(`Could not make a share link: ${e.message}`)));

subscribe(render);
render();
loadSharedLinkIfAny();
window.addEventListener('hashchange', () => loadSharedLinkIfAny());
