import { describe, it, expect } from 'vitest';
import { solveLP, isFeasible } from '../src/engine/simplex.js';
import { rng, bruteForceLP } from './helpers.js';

describe('two-phase simplex', () => {
  it('solves the textbook example (Wyndor glass)', () => {
    const r = solveLP({ c: [3, 5], A: [[1, 0], [0, 2], [3, 2]], b: [4, 12, 18] });
    expect(r.status).toBe('optimal');
    expect(r.value).toBeCloseTo(36, 8);
    expect(r.x[0]).toBeCloseTo(2, 8);
    expect(r.x[1]).toBeCloseTo(6, 8);
  });

  it('handles >= and = rows (phase 1 needed)', () => {
    // min 2x + 3y  s.t. x + y >= 4, x - y = 1, x <= 10
    const r = solveLP({ c: [2, 3], A: [[1, 1], [1, -1], [1, 0]], b: [4, 1, 10], types: ['>=', '=', '<='], maximize: false });
    expect(r.status).toBe('optimal');
    expect(r.x[0]).toBeCloseTo(2.5, 8);
    expect(r.x[1]).toBeCloseTo(1.5, 8);
    expect(r.value).toBeCloseTo(9.5, 8);
  });

  it('handles negative right-hand sides', () => {
    // -x - y <= -2  is  x + y >= 2 ; min x + 2y -> x = 2
    const r = solveLP({ c: [1, 2], A: [[-1, -1]], b: [-2], maximize: false });
    expect(r.status).toBe('optimal');
    expect(r.value).toBeCloseTo(2, 8);
  });

  it('reports infeasible problems', () => {
    const r = solveLP({ c: [1, 1], A: [[1, 1], [1, 1]], b: [1, 2], types: ['<=', '>='] });
    expect(r.status).toBe('infeasible');
  });

  it('reports unbounded problems', () => {
    const r = solveLP({ c: [1, 0], A: [[0, 1]], b: [3] });
    expect(r.status).toBe('unbounded');
  });

  it('copes with redundant equality rows and degeneracy', () => {
    const r = solveLP({
      c: [1, 1, 1],
      A: [[1, 1, 1], [2, 2, 2], [1, 0, 0], [0, 1, 0]],
      b: [1, 2, 0.5, 0.5],
      types: ['=', '=', '<=', '<='],
    });
    expect(r.status).toBe('optimal');
    expect(r.value).toBeCloseTo(1, 8);
  });

  it('matches brute-force vertex enumeration on 300 random small LPs', () => {
    const rand = rng(7);
    let infeasible = 0;
    for (let trial = 0; trial < 300; trial++) {
      const n = 2 + Math.floor(rand() * 3); // 2..4 variables
      const m = 1 + Math.floor(rand() * 4);
      const A = [];
      const b = [];
      const types = [];
      for (let i = 0; i < m; i++) {
        A.push(Array.from({ length: n }, () => Math.round((rand() * 10 - 3) * 10) / 10));
        b.push(Math.round(rand() * 20 - 4));
        types.push(rand() < 0.6 ? '<=' : rand() < 0.75 ? '>=' : '=');
      }
      // Box keeps it bounded.
      for (let j = 0; j < n; j++) {
        const r = new Array(n).fill(0);
        r[j] = 1;
        A.push(r);
        b.push(10);
        types.push('<=');
      }
      const c = Array.from({ length: n }, () => Math.round((rand() * 10 - 4) * 10) / 10);
      const maximize = rand() < 0.5;
      const lp = { c, A, b, types, maximize };
      const ref = bruteForceLP(lp);
      const got = solveLP(lp);
      expect(got.status).toBe(ref.status);
      if (ref.status === 'optimal') {
        expect(got.value).toBeCloseTo(ref.value, 6);
        expect(isFeasible(lp, got.x, 1e-6)).toBe(true);
      } else infeasible++;
    }
    expect(infeasible).toBeGreaterThan(0); // the sample did exercise infeasible cases
  });
});
