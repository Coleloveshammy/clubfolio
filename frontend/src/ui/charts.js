// Small SVG/HTML charts. Each chart measures its container and redraws on
// resize so text stays legible at phone widths (no viewBox scaling).
// Colors come from CSS custom properties (see styles.css: --series-1/2 etc.).

import { h, pct, num, showTip, hideTip } from './dom.js';

const NS = 'http://www.w3.org/2000/svg';
function s(tag, attrs = {}, ...kids) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) el.setAttribute(k, v);
  for (const k of kids.flat()) if (k) el.append(k instanceof Node ? k : document.createTextNode(String(k)));
  return el;
}

function niceTicks(lo, hi, count = 5) {
  if (!(hi > lo)) {
    hi = lo + 1;
  }
  const span = hi - lo;
  const step0 = span / count;
  const mag = 10 ** Math.floor(Math.log10(step0));
  const err = step0 / mag;
  const step = (err >= 7.5 ? 10 : err >= 3.5 ? 5 : err >= 1.5 ? 2 : 1) * mag;
  const start = Math.ceil(lo / step - 1e-9) * step;
  const ticks = [];
  for (let v = start; v <= hi + 1e-9; v += step) ticks.push(+v.toFixed(12));
  return ticks;
}

/** Wrap a draw(width) function so it re-renders at the container's width. */
function responsive(cls, draw, height) {
  const box = h('div.chart', { class: cls, style: { minHeight: `${height}px` } });
  let last = 0;
  const ro = new ResizeObserver((entries) => {
    const w = Math.floor(entries[0].contentRect.width);
    if (w > 0 && Math.abs(w - last) > 2) {
      last = w;
      box.replaceChildren(draw(w));
    }
  });
  ro.observe(box);
  return box;
}

function axes(g, { x, y, xt, yt, W, H, m, xfmt, yfmt, xLabel, yLabel }) {
  for (const t of yt) {
    g.append(s('line', { x1: m.l, x2: W - m.r, y1: y(t), y2: y(t), class: 'grid' }));
    g.append(s('text', { x: m.l - 6, y: y(t), class: 'tick', 'text-anchor': 'end', 'dominant-baseline': 'middle' }, yfmt(t)));
  }
  for (const t of xt) {
    g.append(s('text', { x: x(t), y: H - m.b + 16, class: 'tick', 'text-anchor': 'middle' }, xfmt(t)));
  }
  g.append(s('line', { x1: m.l, x2: W - m.r, y1: H - m.b, y2: H - m.b, class: 'axis' }));
  if (xLabel) g.append(s('text', { x: (m.l + W - m.r) / 2, y: H - 4, class: 'axis-label', 'text-anchor': 'middle' }, xLabel));
  if (yLabel) g.append(s('text', { x: 12, y: m.t - 10, class: 'axis-label' }, yLabel));
}

/**
 * Scatter of a stock's monthly returns vs the market with the fitted line.
 * points: [{x, y, month}], fit: {alpha, beta} (monthly)
 */
export function regressionScatter({ points, fit, ticker }) {
  const H = 300;
  return responsive('scatter', (W) => {
    const m = { l: 48, r: 14, t: 26, b: 40 };
    const xs = points.map((p) => p.x);
    const ys = points.map((p) => p.y);
    const xlo = Math.min(...xs, 0);
    const xhi = Math.max(...xs, 0);
    const ylo = Math.min(...ys, 0);
    const yhi = Math.max(...ys, 0);
    const padX = (xhi - xlo) * 0.06 || 0.01;
    const padY = (yhi - ylo) * 0.06 || 0.01;
    const x = (v) => m.l + ((v - (xlo - padX)) / (xhi - xlo + 2 * padX)) * (W - m.l - m.r);
    const y = (v) => H - m.b - ((v - (ylo - padY)) / (yhi - ylo + 2 * padY)) * (H - m.t - m.b);
    const svg = s('svg', { width: W, height: H, role: 'img', 'aria-label': `${ticker} monthly returns against the market, with regression line` });
    axes(svg, {
      x, y, W, H, m,
      xt: niceTicks(xlo, xhi, W < 420 ? 4 : 6),
      yt: niceTicks(ylo, yhi, 5),
      xfmt: (v) => pct(v, 0), yfmt: (v) => pct(v, 0),
      xLabel: 'Market (SPY) monthly return', yLabel: `${ticker} monthly return`,
    });
    svg.append(s('line', { x1: x(0), x2: x(0), y1: m.t, y2: H - m.b, class: 'zero' }));
    const x0 = xlo - padX;
    const x1 = xhi + padX;
    svg.append(s('line', { x1: x(x0), y1: y(fit.alpha + fit.beta * x0), x2: x(x1), y2: y(fit.alpha + fit.beta * x1), class: 'fit-line' }));
    for (const p of points) {
      const c = s('circle', { cx: x(p.x), cy: y(p.y), r: 4, class: 'dot s1' });
      const hit = s('circle', { cx: x(p.x), cy: y(p.y), r: 10, class: 'hit' });
      const tip = `<b>${p.month}</b><br>Market ${pct(p.x, 1)}<br>${ticker} ${pct(p.y, 1)}`;
      hit.addEventListener('pointerenter', (e) => {
        c.classList.add('on');
        showTip(e, tip);
      });
      hit.addEventListener('pointermove', (e) => showTip(e, tip));
      hit.addEventListener('pointerleave', () => {
        c.classList.remove('on');
        hideTip();
      });
      svg.append(c, hit);
    }
    // Direct label on the line.
    const lx = x1 - (x1 - x0) * 0.02;
    svg.append(s('text', { x: x(lx), y: y(fit.alpha + fit.beta * lx) - 8, class: 'line-label', 'text-anchor': 'end' }, `β = ${num(fit.beta)}`));
    return svg;
  }, H);
}

/**
 * Risk (beta) vs forecast return. Held stocks are filled blue bubbles sized by
 * weight; others are small hollow gray dots. The security market line is drawn.
 */
export function riskReturnBubbles({ points, rf, marketReturn }) {
  const H = 320;
  return responsive('bubbles', (W) => {
    const m = { l: 52, r: 20, t: 26, b: 40 };
    const bx = points.map((p) => p.beta);
    const by = points.map((p) => p.mu);
    const span0 = Math.max(1.6, ...bx) - Math.min(0, ...bx);
    const xlo = Math.min(0, ...bx) - span0 * 0.04; // room so bubbles near beta 0 clear the y labels
    const xhi = Math.max(1.6, ...bx);
    const ylo = Math.min(rf, ...by, rf + xlo * (marketReturn - rf));
    const yhi = Math.max(...by, rf + xhi * (marketReturn - rf));
    const padY = (yhi - ylo) * 0.08 || 0.01;
    const x = (v) => m.l + ((v - xlo) / (xhi - xlo + 0.1)) * (W - m.l - m.r);
    const y = (v) => H - m.b - ((v - (ylo - padY)) / (yhi - ylo + 2 * padY)) * (H - m.t - m.b);
    const svg = s('svg', { width: W, height: H, role: 'img', 'aria-label': 'Beta versus forecast return for each stock, with the security market line' });
    axes(svg, {
      x, y, W, H, m,
      xt: niceTicks(xlo, xhi, W < 420 ? 4 : 6),
      yt: niceTicks(ylo - padY, yhi + padY, 5),
      xfmt: (v) => num(v, 1), yfmt: (v) => pct(v, 0),
      xLabel: 'Beta (market risk)', yLabel: 'Forecast annual return',
    });
    const sml = (b) => rf + b * (marketReturn - rf);
    svg.append(s('line', { x1: x(xlo), y1: y(sml(xlo)), x2: x(xhi), y2: y(sml(xhi)), class: 'sml' }));
    svg.append(s('text', { x: x(xhi) - 4, y: y(sml(xhi)) + (marketReturn > rf ? 16 : -8), class: 'line-label', 'text-anchor': 'end' }, 'Security market line'));
    const maxW = Math.max(...points.map((p) => p.weight), 0.01);
    const sorted = [...points].sort((a, b) => b.weight - a.weight);
    // Label the biggest holdings, skipping any label that would collide with one already placed.
    const placed = [];
    const labeled = new Set();
    for (const p of sorted.filter((q) => q.weight > 0).slice(0, W < 420 ? 4 : 8)) {
      const r = 5 + 16 * Math.sqrt(p.weight / maxW);
      const box = { x: x(p.beta) - 22, y: y(p.mu) - r - 18, w: 44, h: 16 };
      if (placed.every((b) => box.x + box.w < b.x || b.x + b.w < box.x || box.y + box.h < b.y || b.y + b.h < box.y)) {
        placed.push(box);
        labeled.add(p.ticker);
      }
    }
    for (const p of sorted) {
      const held = p.weight > 1e-6;
      const r = held ? 5 + 16 * Math.sqrt(p.weight / maxW) : 4;
      const c = s('circle', { cx: x(p.beta), cy: y(p.mu), r, class: held ? 'bubble s1' : 'dot-muted' });
      const tip = `<b>${p.ticker}</b> ${p.name ? `· ${p.name}` : ''}<br>Beta ${num(p.beta)} · Forecast ${pct(p.mu)}<br>${held ? `Weight ${pct(p.weight)}` : 'Not held'}<br>${p.mu >= sml(p.beta) ? 'Above' : 'Below'} the SML by ${pct(Math.abs(p.mu - sml(p.beta)))}`;
      const hit = s('circle', { cx: x(p.beta), cy: y(p.mu), r: Math.max(r, 10), class: 'hit' });
      hit.addEventListener('pointerenter', (e) => {
        c.classList.add('on');
        showTip(e, tip);
      });
      hit.addEventListener('pointermove', (e) => showTip(e, tip));
      hit.addEventListener('pointerleave', () => {
        c.classList.remove('on');
        hideTip();
      });
      svg.append(c);
      if (labeled.has(p.ticker)) svg.append(s('text', { x: x(p.beta), y: y(p.mu) - r - 4, class: 'pt-label', 'text-anchor': 'middle' }, p.ticker));
      svg.append(hit);
    }
    return svg;
  }, H);
}

/** Horizontal bars for sector weights with a tick at the sector cap. */
export function sectorBars(rows, cap) {
  const max = Math.max(cap * 1.15, ...rows.map((r) => r.value), 0.05);
  return h(
    'div.hbars',
    { role: 'list', 'aria-label': 'Sector weights with the sector cap marked' },
    rows.map((r) =>
      h(
        'div.hbar',
        { role: 'listitem', title: `${r.label}: ${pct(r.value)} (cap ${pct(cap)})` },
        h('span.hbar-label', r.label),
        h(
          'span.hbar-track',
          h('span.hbar-fill', { class: r.value > cap + 1e-6 ? 'over' : r.value >= cap - 1e-6 ? 'at' : null, style: { width: `${(r.value / max) * 100}%` } }),
          h('span.hbar-cap', { style: { left: `${(cap / max) * 100}%` }, 'aria-hidden': 'true' })
        ),
        h('span.hbar-value', pct(r.value), r.value >= cap - 1e-6 && r.value > 0 ? h('span.badge', 'at cap') : null)
      )
    ),
    h('p.chart-key', h('span.key-cap'), `Cap: ${pct(cap)} per sector`)
  );
}

/** Paired bars: share of money vs share of risk for each holding. */
export function moneyVsRisk(rows) {
  const max = Math.max(...rows.flatMap((r) => [r.money, r.risk]), 0.01);
  return h(
    'div.pairbars',
    h('div.legend', h('span.lg.s1', 'Share of money'), h('span.lg.s2', 'Share of risk')),
    rows.map((r) =>
      h(
        'div.pair',
        { title: `${r.label}: ${pct(r.money)} of the money, ${pct(r.risk)} of the risk` },
        h('span.pair-label', r.label),
        h(
          'span.pair-bars',
          h('span.pb.s1', { style: { width: `${(Math.max(0, r.money) / max) * 100}%` } }),
          h('span.pb.s2', { style: { width: `${(Math.max(0, r.risk) / max) * 100}%` } })
        ),
        h('span.pair-vals', `${pct(r.money, 0)} / ${pct(r.risk, 0)}`)
      )
    )
  );
}
