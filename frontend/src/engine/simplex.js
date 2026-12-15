// Two-phase simplex for small dense linear programs.
//
//   maximize (or minimize)  c · x
//   subject to              A[i] · x  (<= | >= | =)  b[i]
//                           x >= 0
//
// Phase 1 minimizes the sum of artificial variables to find a feasible basis;
// phase 2 optimizes the real objective from there. Bland's rule (lowest index
// enters, lowest basic index leaves on ties) prevents cycling. Problems in this
// app have at most a few hundred columns, so a dense tableau is fast enough.

const EPS = 1e-9;

/**
 * @param {object} lp
 * @param {number[]} lp.c           objective coefficients (length n)
 * @param {number[][]} lp.A         constraint rows (each length n)
 * @param {number[]} lp.b           right-hand sides
 * @param {string[]} [lp.types]     '<=', '>=' or '=' per row (default '<=')
 * @param {boolean} [lp.maximize]   default true
 * @param {number} [lp.maxIter]
 * @returns {{status:'optimal'|'infeasible'|'unbounded'|'iteration_limit', x?:number[], value?:number, slack?:number[]}}
 */
export function solveLP({ c, A, b, types, maximize = true, maxIter = 20000 }) {
  const n = c.length;
  const m = A.length;
  types = types || A.map(() => '<=');

  // Normalize so every right-hand side is non-negative.
  const rows = [];
  for (let i = 0; i < m; i++) {
    let row = A[i].slice();
    let rhs = b[i];
    let t = types[i];
    if (row.length !== n) throw new Error(`Row ${i} has ${row.length} coefficients, expected ${n}`);
    if (rhs < 0) {
      row = row.map((v) => -v);
      rhs = -rhs;
      t = t === '<=' ? '>=' : t === '>=' ? '<=' : '=';
    }
    rows.push({ row, rhs, t });
  }

  // Column layout: [original n] [slack/surplus] [artificial]
  const nSlack = rows.filter((r) => r.t !== '=').length;
  const nArt = rows.filter((r) => r.t !== '<=').length;
  const nCols = n + nSlack + nArt;
  const artStart = n + nSlack;

  const T = []; // tableau rows (length nCols + 1, last = rhs)
  const basis = [];
  let s = n;
  let a = artStart;
  for (const { row, rhs, t } of rows) {
    const r = new Float64Array(nCols + 1);
    for (let j = 0; j < n; j++) r[j] = row[j];
    r[nCols] = rhs;
    if (t === '<=') {
      r[s] = 1;
      basis.push(s++);
    } else if (t === '>=') {
      r[s++] = -1;
      r[a] = 1;
      basis.push(a++);
    } else {
      r[a] = 1;
      basis.push(a++);
    }
    T.push(r);
  }

  let iter = 0;

  // Run simplex minimizing cost·x over the active columns, given reduced costs d.
  function run(d, allowed) {
    for (;;) {
      if (++iter > maxIter) return 'iteration_limit';
      let enter = -1;
      for (let j = 0; j < nCols; j++) {
        if (allowed[j] && d[j] < -EPS) {
          enter = j;
          break;
        }
      }
      if (enter < 0) return 'optimal';
      let leave = -1;
      let best = Infinity;
      for (let i = 0; i < T.length; i++) {
        const aij = T[i][enter];
        if (aij > EPS) {
          const ratio = T[i][nCols] / aij;
          if (ratio < best - EPS || (Math.abs(ratio - best) <= EPS && basis[i] < basis[leave])) {
            best = ratio;
            leave = i;
          }
        }
      }
      if (leave < 0) return 'unbounded';
      pivot(leave, enter, d);
    }
  }

  function pivot(pr, pc, d) {
    const prow = T[pr];
    const pv = prow[pc];
    for (let j = 0; j <= nCols; j++) prow[j] /= pv;
    for (let i = 0; i < T.length; i++) {
      if (i === pr) continue;
      const f = T[i][pc];
      if (Math.abs(f) > 0) {
        const r = T[i];
        for (let j = 0; j <= nCols; j++) r[j] -= f * prow[j];
      }
    }
    if (d) {
      const f = d[pc];
      if (Math.abs(f) > 0) for (let j = 0; j <= nCols; j++) d[j] -= f * prow[j];
    }
    basis[pr] = pc;
  }

  // ---- Phase 1 ----
  const allowAll = new Array(nCols).fill(true);
  if (nArt > 0) {
    const d = new Float64Array(nCols + 1); // last entry = -objective
    for (let j = artStart; j < nCols; j++) d[j] = 1;
    for (let i = 0; i < T.length; i++) {
      if (basis[i] >= artStart) for (let j = 0; j <= nCols; j++) d[j] -= T[i][j];
    }
    const st = run(d, allowAll);
    if (st === 'iteration_limit') return { status: st };
    const infeas = -d[nCols];
    if (infeas > 1e-7 * Math.max(1, ...rows.map((r) => Math.abs(r.rhs)))) return { status: 'infeasible' };
    // Drive remaining artificials out of the basis (they sit at zero).
    for (let i = T.length - 1; i >= 0; i--) {
      if (basis[i] < artStart) continue;
      let pc = -1;
      for (let j = 0; j < artStart; j++) {
        if (Math.abs(T[i][j]) > 1e-7) {
          pc = j;
          break;
        }
      }
      if (pc >= 0) pivot(i, pc, null);
      else {
        // Redundant constraint: remove the row.
        T.splice(i, 1);
        basis.splice(i, 1);
      }
    }
  }

  // ---- Phase 2 ----
  const sign = maximize ? -1 : 1; // internally minimize sign*c
  const cost = new Float64Array(nCols + 1);
  for (let j = 0; j < n; j++) cost[j] = sign * c[j];
  const d = cost.slice();
  for (let i = 0; i < T.length; i++) {
    const cb = cost[basis[i]];
    if (cb !== 0) for (let j = 0; j <= nCols; j++) d[j] -= cb * T[i][j];
  }
  const allowed = allowAll.map((_, j) => j < artStart);
  const st = run(d, allowed);
  if (st !== 'optimal') return { status: st };

  const x = new Array(n).fill(0);
  for (let i = 0; i < T.length; i++) if (basis[i] < n) x[basis[i]] = T[i][nCols];
  for (let j = 0; j < n; j++) if (Math.abs(x[j]) < 1e-12) x[j] = 0;
  const value = c.reduce((acc, cj, j) => acc + cj * x[j], 0);
  // Slack of each original constraint (always >= 0 when satisfied).
  const slack = A.map((row, i) => {
    const lhs = row.reduce((acc, v, j) => acc + v * x[j], 0);
    const t = types[i];
    return t === '<=' ? b[i] - lhs : t === '>=' ? lhs - b[i] : Math.abs(lhs - b[i]);
  });
  return { status: 'optimal', x, value, slack };
}

/** Check that x satisfies the LP's constraints within a tolerance. */
export function isFeasible({ A, b, types }, x, tol = 1e-7) {
  if (x.some((v) => v < -tol)) return false;
  return A.every((row, i) => {
    const lhs = row.reduce((acc, v, j) => acc + v * x[j], 0);
    const t = (types && types[i]) || '<=';
    if (t === '<=') return lhs <= b[i] + tol;
    if (t === '>=') return lhs >= b[i] - tol;
    return Math.abs(lhs - b[i]) <= tol;
  });
}
