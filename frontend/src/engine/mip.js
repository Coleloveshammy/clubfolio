// Branch and bound for LPs where some variables must be 0 or 1.
//
// Each node solves the LP relaxation (binaries relaxed to 0 <= y <= 1). If the
// relaxation is worse than the best whole solution found so far, the node is
// pruned. Otherwise we branch on the most fractional binary: one child fixes
// it to 0, the other to 1. Depth-first, exploring the "1" branch first, which
// tends to find a feasible portfolio quickly.

import { solveLP } from './simplex.js';

const INT_TOL = 1e-6;

/**
 * @param {object} p  same fields as solveLP plus:
 * @param {number[]} p.binaries   indices of 0/1 variables
 * @param {number} [p.nodeLimit]
 * @returns {{status:string, x?:number[], value?:number, nodes:number}}
 */
export function solveMIP({ c, A, b, types, maximize = true, binaries = [], nodeLimit = 4000 }) {
  const n = c.length;
  types = types || A.map(() => '<=');
  const unit = (j) => {
    const r = new Array(n).fill(0);
    r[j] = 1;
    return r;
  };
  // y <= 1 for every binary.
  const baseA = A.concat(binaries.map(unit));
  const baseB = b.concat(binaries.map(() => 1));
  const baseT = types.concat(binaries.map(() => '<='));

  const better = (a, bb) => (maximize ? a > bb + 1e-9 : a < bb - 1e-9);
  let best = null;
  let nodes = 0;
  let hitLimit = false;
  const stack = [{ fixes: [] }]; // fixes: [index, 0|1]

  while (stack.length) {
    if (nodes >= nodeLimit) {
      hitLimit = true;
      break;
    }
    const { fixes } = stack.pop();
    nodes++;
    const A2 = baseA.concat(fixes.map(([j]) => unit(j)));
    const b2 = baseB.concat(fixes.map(([, v]) => v));
    const t2 = baseT.concat(fixes.map(() => '='));
    const res = solveLP({ c, A: A2, b: b2, types: t2, maximize });
    if (res.status === 'unbounded') return { status: 'unbounded', nodes };
    if (res.status !== 'optimal') continue;
    if (best && !better(res.value, best.value)) continue; // bound

    let branchVar = -1;
    let worst = INT_TOL;
    for (const j of binaries) {
      const f = Math.abs(res.x[j] - Math.round(res.x[j]));
      if (f > worst) {
        worst = f;
        branchVar = j;
      }
    }
    if (branchVar < 0) {
      const x = res.x.slice();
      for (const j of binaries) x[j] = Math.round(x[j]);
      best = { x, value: res.value };
      continue;
    }
    stack.push({ fixes: fixes.concat([[branchVar, 0]]) });
    stack.push({ fixes: fixes.concat([[branchVar, 1]]) });
  }

  if (!best) return { status: hitLimit ? 'node_limit' : 'infeasible', nodes };
  return { status: hitLimit ? 'node_limit_feasible' : 'optimal', x: best.x, value: best.value, nodes };
}
