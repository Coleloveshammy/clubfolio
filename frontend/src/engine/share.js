// Share links: pack a club's setup into the URL so someone else can open it.
// Nothing is stored on a server: the whole setup lives in the link (#share=...).
//
// What's included: the Setup step, holdings (as "TICKER shares cost" lines),
// new cash, sell limit, scenarios, forecast method, the step to open, and which
// stocks were loaded (practice data, or the list of live tickers to re-download).
// Uploaded CSV data is too big for a link and is not included.
//
// A link can come from anyone, so decoding never trusts it: every field is
// checked against the allowed values and numbers are clamped to sane ranges.

import { SECTORS, VALUE_SCREENS, SIZE_OPTIONS, HORIZONS, SCENARIOS, defaultProfile, DEFAULT_SCENARIOS } from './constants.js';

const VERSION = 1;
const STEP_IDS = ['setup', 'holdings', 'stocks', 'forecast', 'optimize', 'decide'];
const TICKER_RE = /^[A-Z][A-Z0-9]{0,5}([.-][A-Z]{1,2})?$/;
const MAX_TICKERS = 60;
const MAX_HOLDINGS = 200;

/** Holdings as compact text the holdings parser reads back exactly. */
export function holdingsToText(holdings, cash = 0) {
  const lines = holdings.map((h) => [h.ticker, +h.shares.toFixed(6), h.cost === null || h.cost === undefined ? '' : +h.cost.toFixed(4)].join(' ').trim());
  if (cash > 0) lines.push(`CASH ${+cash.toFixed(2)}`);
  return lines.join('\n');
}

/** Build the share payload from app state. `parsed` is parseHoldings() of the holdings text. */
export function buildSharePayload(state, parsed) {
  const d = state.data || {};
  const data =
    d.source === 'live' ? { src: 'live', t: (d.stocks || []).map((s) => s.ticker).slice(0, MAX_TICKERS) } : d.source === 'upload' ? { src: 'upload' } : { src: 'practice' };
  return {
    v: VERSION,
    p: state.profile,
    h: { t: holdingsToText(parsed.holdings.slice(0, MAX_HOLDINGS), parsed.cash), c: +state.holdings.newCash || 0, s: state.holdings.maxSell },
    sc: Object.fromEntries(SCENARIOS.map((k) => [k, { market: state.scenarios[k].market, prob: state.scenarios[k].prob }])),
    m: state.method,
    n: state.liveCount,
    st: state.step,
    d: data,
  };
}

// ---------- validation ----------
const num = (v, lo, hi, fallback) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback);
const oneOf = (v, allowed, fallback) => (allowed.includes(v) ? v : fallback);
const tickers = (v) => (Array.isArray(v) ? [...new Set(v.filter((t) => typeof t === 'string' && TICKER_RE.test(t)))].slice(0, MAX_TICKERS) : []);

function cleanProfile(p) {
  const d = defaultProfile();
  if (!p || typeof p !== 'object') return d;
  return {
    clubName: typeof p.clubName === 'string' ? p.clubName.slice(0, 80) : d.clubName,
    goal: oneOf(p.goal, ['growth', 'balanced', 'income'], d.goal),
    risk: oneOf(p.risk, ['conservative', 'moderate', 'aggressive', 'custom'], d.risk),
    horizon: oneOf(p.horizon, HORIZONS.map((h) => h.id), d.horizon),
    size: oneOf(p.size, SIZE_OPTIONS.map((s) => s.id), d.size),
    sectors: Array.isArray(p.sectors) ? SECTORS.filter((s) => p.sectors.includes(s)) : d.sectors,
    screens: Array.isArray(p.screens) ? VALUE_SCREENS.map((s) => s.id).filter((s) => p.screens.includes(s)) : d.screens,
    avoid: tickers(p.avoid),
    consider: tickers(p.consider),
    budget: num(p.budget, 0, 1e9, d.budget),
    outlook: oneOf(p.outlook, SCENARIOS, d.outlook),
    cashReserve: num(p.cashReserve, 0, 1, d.cashReserve),
    maxStock: num(p.maxStock, 0, 1, d.maxStock),
    maxSector: num(p.maxSector, 0, 1, d.maxSector),
    maxBeta: num(p.maxBeta, 0, 5, d.maxBeta),
    minYield: num(p.minYield, 0, 1, d.minYield),
    minHoldings: Math.round(num(p.minHoldings, 0, 60, d.minHoldings)),
    minHoldingWeight: num(p.minHoldingWeight, 0, 1, d.minHoldingWeight),
  };
}

/** Turn an untrusted decoded object into a safe payload (throws if it isn't one). */
export function validateSharePayload(x) {
  if (!x || typeof x !== 'object' || x.v !== VERSION) throw new Error('This share link is not from this version of the app.');
  const h = x.h && typeof x.h === 'object' ? x.h : {};
  const sc = {};
  for (const k of SCENARIOS) {
    const s = x.sc && x.sc[k];
    sc[k] = { ...DEFAULT_SCENARIOS[k], market: num(s && s.market, -0.95, 3, DEFAULT_SCENARIOS[k].market), prob: num(s && s.prob, 0, 1, DEFAULT_SCENARIOS[k].prob) };
  }
  const src = x.d && oneOf(x.d.src, ['practice', 'live', 'upload'], 'practice');
  return {
    profile: cleanProfile(x.p),
    holdings: {
      text: typeof h.t === 'string' ? h.t.slice(0, 20000) : '',
      newCash: num(h.c, 0, 1e9, 0),
      maxSell: num(h.s, 0, 1, 0.2),
    },
    scenarios: sc,
    method: oneOf(x.m, ['capm', 'mean', 'ar1'], 'capm'),
    liveCount: Math.round(num(x.n, 8, 40, 20)),
    step: oneOf(x.st, STEP_IDS, 'setup'),
    data: src === 'live' ? { src, tickers: tickers(x.d.t) } : { src: src || 'practice' },
  };
}

// ---------- encoding ----------
const toB64url = (bytes) => {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const fromB64url = (s) => {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};
const hasStreams = () => typeof CompressionStream === 'function' && typeof DecompressionStream === 'function';

async function pipe(bytes, stream) {
  const out = new Response(new Blob([bytes]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}

/** Payload → URL-safe string ("z." = compressed, "j." = plain JSON for old browsers). */
export async function encodeShare(payload) {
  const json = new TextEncoder().encode(JSON.stringify(payload));
  if (hasStreams()) return `z.${toB64url(await pipe(json, new CompressionStream('deflate-raw')))}`;
  return `j.${toB64url(json)}`;
}

/** URL-safe string → validated payload. Throws a readable error if the link is damaged. */
export async function decodeShare(str) {
  try {
    const [kind, body] = [str.slice(0, 2), str.slice(2)];
    if (body.length > 60000) throw new Error('too long');
    let bytes = fromB64url(body);
    if (kind === 'z.') {
      if (!hasStreams()) throw new Error('This browser cannot open compressed share links.');
      bytes = await pipe(bytes, new DecompressionStream('deflate-raw'));
      if (bytes.length > 200000) throw new Error('too long');
    } else if (kind !== 'j.') throw new Error('unknown format');
    return validateSharePayload(JSON.parse(new TextDecoder().decode(bytes)));
  } catch (e) {
    if (/version|browser/.test(e.message)) throw e;
    throw new Error('This share link is damaged or incomplete. Ask for the link again (copy the whole thing).');
  }
}
