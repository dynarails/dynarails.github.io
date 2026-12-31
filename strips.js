/* Elastic contact of a wheel and a rail that need not be an ellipse, by strips along the rolling direction.
 *
 * Every strip has its own normal. Along x the pressure in a strip is semi-elliptic; its half length a follows from its
 * line load q by the law that Hertz theory gives for the local curvatures. Across the strips nothing is assumed: the
 * line loads are those for which the elastic displacement of a half-space (Boussinesq) equals the overlap of the
 * undeformed shapes where they touch, and exceeds it where they do not. An elliptic Hertz contact is an exact solution.
 */
(function (root) {
  'use strict';
  const PI = Math.PI, TOL = 3e-6; // largest error of the displacement, as a share of the largest overlap

  function ellipKE(m) { // complete elliptic integrals by the AGM
    let a = 1, b = Math.sqrt(1 - m), c = Math.sqrt(m), sum = m / 2, p = 1;
    while (Math.abs(c) > 1e-16 && p < 1e9) { const an = (a + b) / 2; c = (a - b) / 2; b = Math.sqrt(a * b); a = an; sum += p * c * c; p *= 2; }
    const K = PI / (2 * a); return [K, K * (1 - sum)];
  }

  /*
   * A line load q of half length a, spread over a width w, moves the surface beside its middle by
   * q (P(r2 / a) - P(r1 / a)) / (pi E*), where r1 and r2 are the distances to its two edges. Q is the derivative of that with
   * respect to q when a grows with the square root of q. Both are tabulated over the square root of their argument.
   */
  const TOP = 20, STEP = 0.0025, P = new Float64Array(TOP / STEP + 2), Q = new Float64Array(TOP / STEP + 2);
  (() => {
    const f = r => { const k2 = 1 / (1 + r * r), [K, E] = ellipKE(k2); return r > 300 ? 1 / r : 4 / PI * (K - E) / Math.sqrt(k2); };
    const g = [-0.9061798459386640, -0.5384693101056831, 0, 0.5384693101056831, 0.9061798459386640];
    const w = [0.2369268850561891, 0.4786286704993665, 0.5688888888888889, 0.4786286704993665, 0.2369268850561891];
    for (let i = 1; i < P.length; i++) { // Gauss-Legendre in s = sqrt(r), where the integrand 2 s f(s^2) is smooth
      let sum = 0; for (let k = 0; k < 5; k++) { const s = (i - 0.5 + 0.5 * g[k]) * STEP; sum += w[k] * s * f(s * s); }
      P[i] = P[i - 1] + sum * STEP; const r = (i * STEP) ** 2; Q[i] = P[i] - 0.5 * r * f(r);
    }
  })();

  /** a^2 E* A / q in a Hertz ellipse with half length a (rolling direction) and half width b, tabulated over log(a / b). */
  const SHAPE = Float64Array.from({ length: 401 }, (_, i) => {
    const r = Math.exp((i - 200) / 40); if (i === 200) return 0.5;
    if (r > 1) { const e2 = 1 - 1 / (r * r), [K, E] = ellipKE(e2); return 2 / PI * (K - E) / (r * e2); }
    const e2 = 1 - r * r, [K, E] = ellipKE(e2); return 2 / PI * r * r / e2 * (E / (r * r) - K);
  });
  const shape = logRatio => { const s = Math.min(Math.max(logRatio * 40 + 200, 0), 399.999), i = s | 0; return SHAPE[i] + (SHAPE[i + 1] - SHAPE[i]) * (s - i); };

  const MAX = 200, ROOT = Float64Array.from({ length: 4096 }, (_, i) => Math.sqrt(i / 2));
  const x = new Float64Array(MAX), u = new Float64Array(MAX), act = new Int32Array(MAX), q = new Float64Array(MAX), D = new Float64Array(MAX);
  /** What a wheel remembers between two calls: the line load of each of its strips and the last matrix, factorised. */
  const memory = strips => ({ load: new Float64Array(strips), A: new Float64Array(MAX * MAX), m: 0, act: new Int32Array(MAX) });

  /** D[i]: how much strip j (width w units of ds, half length a) moves each of the strips from..to, by table T; ascending pos. */
  function column(T, j, from, to, pos, w, scale) {
    const at = 2 * pos[j]; let last = -1, value = 0; // edges in half units; neighbouring strips often share one
    for (let i = from; i < to; i++) {
      const d = Math.abs(2 * pos[i] - at); if (!d) { const s = Math.min(ROOT[w] * scale, T.length - 2), k = s | 0; D[i] = 2 * (T[k] + (T[k + 1] - T[k]) * (s - k)); continue; }
      let s = Math.min(ROOT[d + w] * scale, T.length - 2), k = s | 0; const far = i < j && d + w === last ? value : T[k] + (T[k + 1] - T[k]) * (s - k);
      let near; if (i > j && d - w === last) near = value; else { s = Math.min(ROOT[d - w] * scale, T.length - 2); k = s | 0; near = T[k] + (T[k + 1] - T[k]) * (s - k); }
      D[i] = far - near; if (i < j) { last = d - w; value = near; } else { last = d + w; value = far; }
    }
  }

  /**
   * n strips in contact range; strip i lies at pos[i] * ds (whole numbers, ascending) and is wide[i] * ds wide (odd numbers).
   * gap: overlap of the undeformed shapes there, along the normal, > 0 [m]; c: a^2 / q; cs, sn: cosine and sine of the contact
   * angle. Two bodies of the same material move apart along the normal of the loaded strip only, so a strip whose normal is
   * turned by an angle feels the cosine of that angle.
   * load [N/m] receives the line loads and a [m] the half lengths. Starts from what `mem` remembers. Returns the number of steps.
   */
  function solve(n, pos, wide, ds, gap, c, cs, sn, eStar, mem, load, a) {
    const k0 = 1 / (PI * eStar), A = mem.A; let top = 0, some = false, before = Infinity, step = 1;
    for (let i = 0; i < n; i++) { q[i] = mem.load[pos[i]]; top = Math.max(top, gap[i]); if (q[i] > 0) some = true; }
    // first guess: as in Hertz contact, half of the largest overlap is taken up under the unloaded edge
    if (!some) for (let i = 0; i < n; i++) q[i] = Math.max(gap[i] - 0.5 * top, 0) * eStar * 0.7;
    for (; step <= 80; step++) {
      let m = 0, same = true; for (let j = 0; j < n; j++) if (q[j] > 0) { if (mem.act[m] !== pos[j]) same = false; act[m++] = j; }
      const ready = same && m === mem.m; // the factorised matrix belongs to these strips
      u.fill(0, 0, n);
      for (let l = 0; l < m; l++) {
        const j = act[l], hc = k0 * q[j] * cs[j], hs = k0 * q[j] * sn[j]; a[j] = Math.sqrt(c[j] * q[j]);
        column(P, j, 0, n, pos, wide[j], Math.sqrt(ds / a[j]) / STEP);
        for (let i = 0; i < n; i++) u[i] += D[i] * (hc * cs[i] + hs * sn[i]);
      }
      let worst = 0, grow = false;
      for (let i = 0; i < n; i++) { const e = gap[i] - u[i]; if (q[i] > 0) worst = Math.max(worst, Math.abs(e)); else if (e > TOL * top) { grow = true; q[i] = -e; } }
      if (!grow && worst < TOL * top) break;
      if (!ready || worst > 0.25 * before) { // a new matrix, factorised; without one the last one serves again
        for (let l = 0; l < m; l++) {
          const j = act[l]; column(Q, j, act[0], act[m - 1] + 1, pos, wide[j], Math.sqrt(ds / a[j]) / STEP);
          for (let r = 0; r < m; r++) { const i = act[r]; A[r * MAX + l] = k0 * D[i] * (cs[i] * cs[j] + sn[i] * sn[j]); }
        }
        for (let l = 0; l < m; l++) {
          const d = 1 / A[l * MAX + l]; mem.act[l] = pos[act[l]];
          for (let i = l + 1; i < m; i++) { const o = i * MAX, p = l * MAX, f = A[o + l] *= d; for (let j = l + 1; j < m; j++) A[o + j] -= f * A[p + j]; }
        }
        mem.m = m; before = Infinity;
      } else before = worst;
      for (let l = 0; l < m; l++) x[l] = gap[act[l]] - u[act[l]];
      for (let i = 1; i < m; i++) { let s = x[i]; const o = i * MAX; for (let l = 0; l < i; l++) s -= A[o + l] * x[l]; x[i] = s; }
      for (let i = m - 1; i >= 0; i--) { let s = x[i]; const o = i * MAX; for (let l = i + 1; l < m; l++) s -= A[o + l] * x[l]; x[i] = s / A[o + i]; }
      for (let l = 0; l < m; l++) { const j = act[l], v = q[j] + x[l]; q[j] = v > 0.05 * q[j] ? v : v < 0 && q[j] < 1e-3 * top * eStar ? 0 : 0.05 * q[j]; }
      if (grow) for (let i = 0; i < n; i++) if (q[i] < 0) q[i] *= -0.3 * eStar; // strips that would still overlap come into contact
    }
    mem.load.fill(0); for (let i = 0; i < n; i++) { load[i] = q[i]; if (q[i] > 0) mem.load[pos[i]] = q[i]; }
    return step;
  }

  const api = { solve, memory, shape, ellipKE };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.RailStrips = api;
})(typeof self !== 'undefined' ? self : this);
