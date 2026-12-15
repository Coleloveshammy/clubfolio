import { describe, it, expect } from 'vitest';
import { buildSharePayload, encodeShare, decodeShare, validateSharePayload, holdingsToText } from '../src/engine/share.js';
import { parseHoldings } from '../src/engine/parsers.js';
import { defaultProfile, DEFAULT_SCENARIOS } from '../src/engine/constants.js';

function appState(over = {}) {
  return {
    step: 'optimize',
    profile: { ...defaultProfile(), clubName: 'Riverside Investment Club', goal: 'income', screens: ['tobacco'], consider: ['COST'], maxStock: 0.2, minHoldings: 8 },
    holdings: { text: '', newCash: 2000, maxSell: 0.35 },
    data: { source: 'live', stocks: [{ ticker: 'AAPL' }, { ticker: 'KO' }, { ticker: 'BRK-B' }] },
    method: 'ar1',
    scenarios: structuredClone(DEFAULT_SCENARIOS),
    liveCount: 25,
    ...over,
  };
}

describe('share links', () => {
  it('round-trips a full setup through the URL string', async () => {
    const fidelity = 'Symbol,Quantity,Average Cost Basis,Current Value\nSPAXX**,,,"$1,500.00"\nAAPL,20,$150.00,$6000\nKO,60,$60.00,$5640\n';
    const st = appState({ holdings: { text: fidelity, newCash: 2000, maxSell: 0.35 } });
    st.scenarios.bear.market = -0.3;
    const str = await encodeShare(buildSharePayload(st, parseHoldings(fidelity)));
    expect(str.startsWith('z.')).toBe(true);
    expect(str).toMatch(/^[A-Za-z0-9._-]+$/); // URL-safe
    expect(str.length).toBeLessThan(1200);
    const back = await decodeShare(str);
    expect(back.profile.clubName).toBe('Riverside Investment Club');
    expect(back.profile.goal).toBe('income');
    expect(back.profile.screens).toEqual(['tobacco']);
    expect(back.profile.maxStock).toBe(0.2);
    expect(back.profile.minHoldings).toBe(8);
    expect(back.step).toBe('optimize');
    expect(back.method).toBe('ar1');
    expect(back.liveCount).toBe(25);
    expect(back.scenarios.bear.market).toBe(-0.3);
    expect(back.data).toEqual({ src: 'live', tickers: ['AAPL', 'KO', 'BRK-B'] });
    expect(back.holdings.newCash).toBe(2000);
    expect(back.holdings.maxSell).toBe(0.35);
    // Holdings come back as the same positions and cash.
    const parsed = parseHoldings(back.holdings.text);
    expect(parsed.holdings).toEqual([
      { ticker: 'AAPL', shares: 20, cost: 150 },
      { ticker: 'KO', shares: 60, cost: 60 },
    ]);
    expect(parsed.cash).toBe(1500);
  });

  it('works without compression support (plain fallback)', async () => {
    const payload = buildSharePayload(appState({ data: { source: 'practice' } }), { holdings: [], cash: 0 });
    const plain = `j.${btoa(JSON.stringify(payload)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
    const back = await decodeShare(plain);
    expect(back.data).toEqual({ src: 'practice' });
  });

  it('holdings without cost or cash', () => {
    expect(holdingsToText([{ ticker: 'KO', shares: 3, cost: null }], 0)).toBe('KO 3');
  });

  it('never trusts a tampered link', () => {
    const evil = validateSharePayload({
      v: 1,
      p: { clubName: 'x'.repeat(500), goal: 'yolo', sectors: ['Technology', '<script>'], screens: ['tobacco', 'bogus'], avoid: ['AAPL', 'not a ticker', 42], maxStock: 7, maxBeta: -3, budget: 'lots', minHoldings: 1e9 },
      h: { t: 123, c: -50, s: 9 },
      sc: { bear: { market: -50, prob: 'x' } },
      m: 'magic',
      n: 1e6,
      st: 'admin',
      d: { src: 'live', t: ['MSFT', '../etc', 'A'.repeat(20)] },
    });
    expect(evil.profile.clubName.length).toBe(80);
    expect(evil.profile.goal).toBe('balanced');
    expect(evil.profile.sectors).toEqual(['Technology']);
    expect(evil.profile.screens).toEqual(['tobacco']);
    expect(evil.profile.avoid).toEqual(['AAPL']);
    expect(evil.profile.maxStock).toBe(1);
    expect(evil.profile.maxBeta).toBe(0);
    expect(evil.profile.budget).toBe(defaultProfile().budget);
    expect(evil.profile.minHoldings).toBe(60);
    expect(evil.holdings).toEqual({ text: '', newCash: 0, maxSell: 1 });
    expect(evil.scenarios.bear.market).toBe(-0.95);
    expect(evil.scenarios.bear.prob).toBe(DEFAULT_SCENARIOS.bear.prob);
    expect(evil.method).toBe('capm');
    expect(evil.liveCount).toBe(40);
    expect(evil.step).toBe('setup');
    expect(evil.data).toEqual({ src: 'live', tickers: ['MSFT'] });
  });

  it('gives a readable error for damaged links', async () => {
    const good = await encodeShare(buildSharePayload(appState(), { holdings: [], cash: 0 }));
    await expect(decodeShare(good.slice(0, 20))).rejects.toThrow(/damaged or incomplete/);
    await expect(decodeShare('nonsense')).rejects.toThrow(/damaged or incomplete/);
    await expect(decodeShare(`j.${btoa(JSON.stringify({ v: 99 }))}`)).rejects.toThrow(/version/);
  });
});
