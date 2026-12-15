import { describe, it, expect } from 'vitest';
import { solveMIP } from '../src/engine/mip.js';
import { solveLP } from '../src/engine/simplex.js';
import { rng } from './helpers.js';

describe('branch and bound', () => {
  it('solves a 0/1 knapsack', () => {
    // values 10, 13, 7, 8 ; weights 5, 7, 4, 3 ; capacity 10 -> items 0 and 2? (10+7=17, w 9) vs 1+2 (20,w11 no) vs 0+3 (18,w8) vs 1+3 (21,w10)
    const r = solveMIP({ c: [10, 13, 7, 8], A: [[5, 7, 4, 3]], b: [10], binaries: [0, 1, 2, 3] });
    expect(r.status).toBe('optimal');
    expect(r.value).toBeCloseTo(21, 8);
    expect(r.x).toEqual([0, 1, 0, 1]);
  });

  it('matches enumeration of all subsets on random "at least N holdings" problems', () => {
    const rand = rng(11);
    for (let trial = 0; trial < 60; trial++) {
      const n = 3 + Math.floor(rand() * 4); // 3..6 stocks
      const mu = Array.from({ length: n }, () => rand() * 0.2 - 0.02);
      const beta = Array.from({ length: n }, () => 0.4 + rand() * 1.2);
      const cap = 0.25 + rand() * 0.3;
      const minW = 0.05 + rand() * 0.1;
      const N = 1 + Math.floor(rand() * n);
      const maxBeta = 0.7 + rand() * 0.6;
      // vars: w (n), y (n)
      const nv = 2 * n;
      const A = [];
      const b = [];
      const types = [];
      const row = (pairs, t, rhs) => {
        const r = new Array(nv).fill(0);
        for (const [j, v] of pairs) r[j] = v;
        A.push(r);
        b.push(rhs);
        types.push(t);
      };
      row(mu.map((_, i) => [i, 1]), '=', 0.95);
      row(beta.map((bt, i) => [i, bt]), '<=', maxBeta);
      for (let i = 0; i < n; i++) {
        row([[i, 1], [n + i, -minW]], '>=', 0);
        row([[i, 1], [n + i, -cap]], '<=', 0);
      }
      row(mu.map((_, i) => [n + i, 1]), '>=', N);
      const c = [...mu, ...new Array(n).fill(0)];
      const got = solveMIP({ c, A, b, types, binaries: mu.map((_, i) => n + i) });

      // Reference: try every subset of held stocks (y fixed), solve the LP.
      let best = null;
      for (let mask = 0; mask < 1 << n; mask++) {
        const fixA = [];
        const fixB = [];
        for (let i = 0; i < n; i++) {
          const r = new Array(nv).fill(0);
          r[n + i] = 1;
          fixA.push(r);
          fixB.push((mask >> i) & 1);
        }
        const res = solveLP({ c, A: A.concat(fixA), b: b.concat(fixB), types: types.concat(fixA.map(() => '=')) });
        if (res.status === 'optimal' && (!best || res.value > best)) best = res.value;
      }
      if (best === null) expect(got.status).toBe('infeasible');
      else {
        expect(got.status).toBe('optimal');
        expect(got.value).toBeCloseTo(best, 7);
        // binaries really are 0/1 and consistent with weights
        for (let i = 0; i < n; i++) {
          expect([0, 1]).toContain(got.x[n + i]);
          if (got.x[n + i] === 0) expect(got.x[i]).toBeLessThan(1e-7);
          else expect(got.x[i]).toBeGreaterThan(minW - 1e-7);
        }
      }
    }
  });
});
