// Test helpers: seeded RNG and a brute-force LP solver by vertex enumeration.

export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function solveSquare(M, v) {
  const n = M.length;
  const A = M.map((r, i) => [...r, v[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    if (Math.abs(A[p][c]) < 1e-10) return null;
    [A[c], A[p]] = [A[p], A[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = A[r][c] / A[c][c];
      for (let k = c; k <= n; k++) A[r][k] -= f * A[c][k];
    }
  }
  return A.map((r, i) => r[n] / r[i]);
}

function* combos(arr, k, start = 0, pre = []) {
  if (pre.length === k) {
    yield pre;
    return;
  }
  for (let i = start; i < arr.length; i++) yield* combos(arr, k, i + 1, [...pre, arr[i]]);
}

/** Maximize c·x over a bounded polytope by checking every vertex. */
export function bruteForceLP({ c, A, b, types, maximize = true }) {
  const n = c.length;
  const rows = A.map((r, i) => ({ r, b: b[i], t: types?.[i] || '<=' }));
  for (let j = 0; j < n; j++) {
    const r = new Array(n).fill(0);
    r[j] = 1;
    rows.push({ r, b: 0, t: '>=' });
  }
  const feasible = (x) =>
    rows.every(({ r, b: bb, t }) => {
      const lhs = r.reduce((a, v, j) => a + v * x[j], 0);
      return t === '<=' ? lhs <= bb + 1e-7 : t === '>=' ? lhs >= bb - 1e-7 : Math.abs(lhs - bb) < 1e-7;
    });
  let best = null;
  const eqIdx = rows.map((r, i) => i).filter((i) => rows[i].t === '=');
  for (const set of combos(rows.map((_, i) => i), n)) {
    if (!eqIdx.every((e) => set.includes(e))) continue;
    const x = solveSquare(set.map((i) => rows[i].r), set.map((i) => rows[i].b));
    if (!x || !feasible(x)) continue;
    const val = c.reduce((a, v, j) => a + v * x[j], 0);
    if (!best || (maximize ? val > best.value : val < best.value)) best = { x, value: val };
  }
  return best ? { status: 'optimal', ...best } : { status: 'infeasible' };
}
