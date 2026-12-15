// Tiny DOM helpers and number formatting shared by the step modules.

/**
 * h('div.card#id', {onclick, class, ...attrs}, ...children)
 * Children may be strings, numbers, nodes, arrays, or null/false (skipped).
 */
export function h(tag, attrs, ...children) {
  if (attrs === null || typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs)) {
    children.unshift(attrs);
    attrs = {};
  }
  const [name, ...rest] = tag.split(/(?=[.#])/);
  const el = document.createElement(name || 'div');
  for (const r of rest) {
    if (r[0] === '.') el.classList.add(r.slice(1));
    else el.id = r.slice(1);
  }
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className += (el.className ? ' ' : '') + v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'value') el.value = v; // property, so <textarea> and <select> get it too
    else if (k in el && k !== 'list' && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export const pct = (v, d = 1) => (Number.isFinite(v) ? `${(v * 100).toFixed(d)}%` : '–');
export const signedPct = (v, d = 1) => (Number.isFinite(v) ? `${v >= 0 ? '+' : '−'}${Math.abs(v * 100).toFixed(d)}%` : '–');
export const num = (v, d = 2) => (Number.isFinite(v) ? v.toFixed(d) : '–');
export const money = (v, d = 0) =>
  Number.isFinite(v) ? `${v < 0 ? '−' : ''}$${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })}` : '–';
export const compactMoney = (v) => {
  if (!Number.isFinite(v)) return '–';
  const a = Math.abs(v);
  if (a >= 1e12) return `$${(v / 1e12).toFixed(1)}T`;
  if (a >= 1e9) return `$${(v / 1e9).toFixed(0)}B`;
  if (a >= 1e6) return `$${(v / 1e6).toFixed(0)}M`;
  return money(v);
};

let uid = 0;
/** Reset at each render so the same control keeps the same id (lets focus be restored). */
export const resetIds = () => (uid = 0);
export const nextId = (p = 'f') => `${p}${++uid}`;

/** A labeled control row. */
export function field(label, control, hint) {
  // Label the real form control even when it sits inside a wrapper (e.g. the "$" money input).
  const target = control.matches('input,select,textarea') ? control : control.querySelector('input,select,textarea') || control;
  const id = target.id || (target.id = nextId());
  return h('div.field', h('label', { for: id }, label), control, hint ? h('p.hint', hint) : null);
}

/** Segmented single-choice control (radio group). */
export function segmented(name, options, value, onChange, { label } = {}) {
  return h(
    'div.seg',
    { role: 'radiogroup', 'aria-label': label || name },
    options.map((o) => {
      const id = nextId('seg');
      return [
        h('input', { type: 'radio', name, id, value: o.id, checked: o.id === value, onchange: () => onChange(o.id) }),
        h('label', { for: id }, o.label),
      ];
    })
  );
}

/** Slider with a live value readout. `fmt` formats the value for display. */
export function slider({ label, min, max, step, value, fmt, onInput, hint }) {
  const id = nextId('rng');
  const out = h('output', { for: id }, fmt(value));
  const input = h('input', {
    type: 'range',
    id,
    min,
    max,
    step,
    value,
    oninput: (e) => {
      out.textContent = fmt(+e.target.value);
    },
    onchange: (e) => onInput(+e.target.value),
  });
  return h('div.field.slider', h('div.slider-head', h('label', { for: id }, label), out), input, hint ? h('p.hint', hint) : null);
}

export function chip(label, checked, onChange) {
  const id = nextId('chk');
  return h('span.chip', h('input', { type: 'checkbox', id, checked, onchange: (e) => onChange(e.target.checked) }), h('label', { for: id }, label));
}

export function kpi(label, value, sub, tone) {
  return h('div.kpi', { class: tone ? `tone-${tone}` : null }, h('div.kpi-label', label), h('div.kpi-value', value), sub ? h('div.kpi-sub', sub) : null);
}

export function notice(kind, ...children) {
  return h(`div.notice.${kind}`, { role: kind === 'error' ? 'alert' : null }, ...children);
}

export function card(title, ...children) {
  return h('section.card', title ? h('h2', title) : null, ...children);
}

/** Shared hover tooltip (positioned near the pointer, clamped to the viewport). */
const tip = () => document.getElementById('tooltip');
export function showTip(evt, html) {
  const t = tip();
  if (!t) return;
  t.innerHTML = html;
  t.hidden = false;
  const pad = 12;
  const r = t.getBoundingClientRect();
  let x = evt.clientX + pad;
  let y = evt.clientY + pad;
  if (x + r.width > window.innerWidth - 8) x = evt.clientX - r.width - pad;
  if (y + r.height > window.innerHeight - 8) y = evt.clientY - r.height - pad;
  t.style.left = `${Math.max(8, x)}px`;
  t.style.top = `${Math.max(8, y)}px`;
}
export function hideTip() {
  const t = tip();
  if (t) t.hidden = true;
}

/** Read a File as text. */
export const readFile = (file) =>
  new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(r.error);
    r.readAsText(file);
  });
