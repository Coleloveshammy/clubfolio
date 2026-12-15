// Parsers for pasted/uploaded files: current holdings and Yahoo price history.

/** Split CSV text into rows of fields, honoring quotes ("a, b" and "" escapes). */
export function parseCSV(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQ = false;
  text = text.replace(/^﻿/, '');
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQ) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else inQ = false;
      } else field += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.map((r) => r.map((f) => f.trim())).filter((r) => r.some((f) => f !== ''));
}

/** "$1,234.50", "(12.00)", "+3.1%", "--" → number (or NaN). */
export function parseNumber(s) {
  if (s === undefined || s === null) return NaN;
  let t = String(s).trim();
  if (!t || t === '--' || t.toLowerCase() === 'n/a' || t.toLowerCase() === 'null') return NaN;
  let neg = false;
  if (/^\(.*\)$/.test(t)) {
    neg = true;
    t = t.slice(1, -1);
  }
  t = t.replace(/[$,%\s]/g, '').replace(/^\+/, '');
  const v = Number(t);
  if (!Number.isFinite(v)) return NaN;
  return neg ? -v : v;
}

const norm = (h) => h.toLowerCase().replace(/[^a-z]/g, '');
const TICKER_COLS = ['symbol', 'ticker', 'tickersymbol', 'security', 'stock'];
const SHARES_COLS = ['quantity', 'shares', 'qty', 'sharesheld', 'units', 'position'];
const COST_COLS = ['averagecostbasis', 'avgcostbasis', 'costpershare', 'costbasispershare', 'averagecost', 'avgcost', 'avgprice', 'averageprice', 'cost', 'purchaseprice', 'pricepaid', 'unitcost'];
const COST_TOTAL_COLS = ['costbasistotal', 'totalcostbasis', 'costbasis', 'totalcost'];
const VALUE_COLS = ['currentvalue', 'marketvalue', 'value'];
const TICKER_RE = /^[A-Z][A-Z0-9]{0,5}([.-][A-Z]{1,2})?$/;

function findCol(header, names, fuzzy = false) {
  const h = header.map(norm);
  for (const n of names) {
    const i = h.indexOf(n);
    if (i >= 0) return i;
  }
  // Headers like "Qty (Quantity)" or "Symbol/CUSIP": accept a column that contains the name.
  if (fuzzy) {
    for (const n of names) {
      const i = h.findIndex((x) => x.includes(n));
      if (i >= 0) return i;
    }
  }
  return -1;
}

/**
 * Parse current holdings from pasted text or a broker CSV.
 * Accepts lines like "AAPL 10 150.25" / "AAPL,10,150.25" (cost optional), or a
 * CSV with a header that has Symbol/Ticker and Quantity/Shares columns (e.g. a
 * Fidelity "Portfolio Positions" export). Money-market lines (SPAXX**, "Cash")
 * are counted as cash. Duplicate tickers across accounts are merged.
 * @returns {{holdings:Array<{ticker:string, shares:number, cost:number|null}>, cash:number, warnings:string[]}}
 */
export function parseHoldings(text) {
  const warnings = [];
  const out = new Map();
  let cash = 0;
  const addPos = (ticker, shares, cost) => {
    const prev = out.get(ticker);
    if (!prev) out.set(ticker, { ticker, shares, cost: Number.isFinite(cost) ? cost : null });
    else {
      const total = prev.shares + shares;
      const pc = prev.cost;
      const cc = Number.isFinite(cost) ? cost : null;
      prev.cost = pc !== null && cc !== null && total > 0 ? (pc * prev.shares + cc * shares) / total : pc ?? cc;
      prev.shares = total;
    }
  };

  const lines = text.replace(/^﻿/, '').split(/\r?\n/);
  // Find a header row anywhere in the first lines (some brokers add a preamble).
  const rows = parseCSV(text);
  let headerIdx = -1;
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    if (findCol(rows[i], TICKER_COLS, true) >= 0 && findCol(rows[i], SHARES_COLS, true) >= 0) {
      headerIdx = i;
      break;
    }
  }

  if (headerIdx >= 0) {
    const header = rows[headerIdx];
    const iT = findCol(header, TICKER_COLS, true);
    const iS = findCol(header, SHARES_COLS, true);
    const iC = findCol(header, COST_COLS);
    const iCT = findCol(header, COST_TOTAL_COLS);
    const iV = findCol(header, VALUE_COLS);
    for (const r of rows.slice(headerIdx + 1)) {
      if (r.length < 2) continue; // footer disclaimers
      let sym = (r[iT] || '').toUpperCase().replace(/\s+/g, '');
      if (!sym) continue;
      if (sym.endsWith('**') || sym === 'CASH' || /MONEYMARKET|CORE/.test(sym)) {
        const v = parseNumber(r[iV]);
        cash += Number.isFinite(v) ? v : parseNumber(r[iS]) || 0;
        continue;
      }
      if (/PENDING/.test(sym)) {
        warnings.push('Skipped a "Pending activity" line.');
        continue;
      }
      const shares = parseNumber(r[iS]);
      if (!TICKER_RE.test(sym)) {
        warnings.push(`Skipped "${r[iT]}": not a stock ticker.`);
        continue;
      }
      if (!Number.isFinite(shares) || shares <= 0) {
        warnings.push(`Skipped ${sym}: no share quantity.`);
        continue;
      }
      let cost = iC >= 0 ? parseNumber(r[iC]) : NaN;
      if (!Number.isFinite(cost) && iCT >= 0) {
        const tot = parseNumber(r[iCT]);
        if (Number.isFinite(tot)) cost = tot / shares;
      }
      addPos(sym, shares, cost);
    }
  } else {
    for (const raw of lines) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const parts = line.split(/[\s,;\t]+/).filter(Boolean);
      const sym = (parts[0] || '').toUpperCase();
      if (sym === 'CASH') {
        const v = parseNumber(parts[1]);
        if (Number.isFinite(v)) cash += v;
        continue;
      }
      const shares = parseNumber(parts[1]);
      if (!TICKER_RE.test(sym) || !Number.isFinite(shares) || shares <= 0) {
        warnings.push(`Could not read line: "${line}"`);
        continue;
      }
      addPos(sym, shares, parseNumber(parts[2]));
    }
  }
  return { holdings: [...out.values()], cash, warnings };
}

/** Normalize many date formats to YYYY-MM-DD (returns null if unreadable). */
export function parseDate(s) {
  const t = String(s).trim();
  let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (m) {
    const y = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${y}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  }
  const d = new Date(t);
  if (!Number.isNaN(d.getTime())) return d.toISOString().slice(0, 10);
  return null;
}

/**
 * Parse a Yahoo Finance history CSV (Date, Open, High, Low, Close, Adj Close, Volume),
 * daily, weekly or monthly. Rows with "null" prices and dividend/split rows are skipped.
 * Returns the last adjusted close of each calendar month, ascending.
 * @returns {{points:Array<{month:string, close:number}>, lastClose:number, rows:number}}
 */
export function parseYahooCSV(text) {
  const rows = parseCSV(text);
  if (!rows.length) throw new Error('The file is empty.');
  const header = rows[0].map(norm);
  const iD = header.indexOf('date');
  let iC = header.indexOf('adjclose');
  if (iC < 0) iC = header.indexOf('close');
  if (iD < 0 || iC < 0) throw new Error('Expected Yahoo columns "Date" and "Adj Close" (or "Close").');
  const byMonth = new Map();
  let lastClose = NaN;
  let used = 0;
  const parsed = [];
  for (const r of rows.slice(1)) {
    const date = parseDate(r[iD] || '');
    const close = parseNumber(r[iC]);
    if (!date || !Number.isFinite(close) || close <= 0) continue;
    parsed.push({ date, close });
  }
  parsed.sort((a, b) => (a.date < b.date ? -1 : 1));
  for (const { date, close } of parsed) {
    byMonth.set(date.slice(0, 7), close);
    lastClose = close;
    used++;
  }
  if (byMonth.size < 3) throw new Error('Need at least 3 months of prices.');
  const points = [...byMonth.entries()].map(([month, close]) => ({ month, close }));
  return { points, lastClose, rows: used };
}

/** Parse a comma/space-separated ticker list. */
export const parseTickers = (s) =>
  [...new Set(String(s || '').toUpperCase().split(/[\s,;]+/).map((t) => t.trim()).filter((t) => TICKER_RE.test(t)))];
