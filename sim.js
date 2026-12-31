/* Wheelset-on-track simulator for the browser.
 *
 * Track frame: x running direction, y right, z down. SI units. On canted track the bodies move in a level frame, and
 * the contact is worked out in the frame that is rolled with the rails. Two contact models: elastic strips (strips.js,
 * the default) and one Hertz ellipse per patch. Creep forces: Kalker's FASTSIM. Integrator: Dormand-Prince 5(4).
 */
(function (root) {
  'use strict';
  const Strips = typeof require !== 'undefined' ? require('./strips.js') : root.RailStrips;

  // ------------------------------------------------------------ constants
  const G_SHEAR = 210e9 / (2 * (1 + 0.28));
  const E_STAR = 210e9 / (2 * (1 - 0.28 * 0.28));
  // wheelset and contact-model parameters, overridable per run
  // fall, fallRate: friction at high slip as a share of mu, and how fast it gets there [s/m] (Polach 2005)
  // contact: 'strips' (elastic strips, not necessarily an ellipse) or 'ellipse' (Hertz)
  const WHEELSET = { mass: 1813, Ixx: 1120, Iyy: 112, Izz: 1120, damping: 5e4, kalker: 1, grid: 20, fall: 1, fallRate: 0.6, contact: 'strips' };
  const RAIL_SPACING = 1.5; // distance between the wheel/rail contacts, over which cant is measured
  const DERAIL = 0.04; // lateral shift [m] or yaw [rad] at which a run stops

  // piecewise-linear interpolation, clamped at the ends (as numpy.interp)
  function interp(x, xs, ys) {
    let lo = 0, hi = xs.length - 1;
    if (x <= xs[0]) return ys[0];
    if (x >= xs[hi]) return ys[hi];
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (xs[m] <= x) lo = m; else hi = m; }
    return ys[lo] + (ys[hi] - ys[lo]) * (x - xs[lo]) / (xs[hi] - xs[lo]);
  }

  // ---------------------------------------------------------------- Hertz
  function ellipKE(m) { // complete elliptic integrals by the AGM
    let a = 1, b = Math.sqrt(1 - m), c = Math.sqrt(m), sum = m / 2, p = 1;
    while (Math.abs(c) > 1e-16) {
      const an = (a + b) / 2;
      c = (a - b) / 2; b = Math.sqrt(a * b); a = an;
      sum += p * c * c; p *= 2;
      if (p > 1e9) break;
    }
    const K = Math.PI / (2 * a);
    return [K, K * (1 - sum)];
  }
  const HZ = (() => {
    const n = 400, rows = [];
    for (let i = 0; i < n; i++) {
      const k = i === n - 1 ? 1 - 1e-6 : Math.pow(10, -4 + 4 * i / (n - 1));
      const m = 1 - k * k, [K, E] = ellipKE(m);
      const ratio = (E / (k * k) - K) / (K - E);
      rows.push([Math.log(1 / ratio), k, 3 * (K - E) / (2 * Math.PI * m), K]);
    }
    rows.sort((p, q) => p[0] - q[0]);
    return [0, 1, 2, 3].map(j => Float64Array.from(rows, r => r[j]));
  })();
  /** Normal force and semi-axes for gap h = A x^2 + B y^2 at approach d. */
  function hertz(A, B, d) {
    const s = Math.min(A, B), g = Math.max(A, B);
    const lr = Math.log(Math.min(Math.max(s / g, Math.exp(HZ[0][0])), 1));
    const k = interp(lr, HZ[0], HZ[1]), q1 = interp(lr, HZ[0], HZ[2]), q2 = interp(lr, HZ[0], HZ[3]);
    const c1 = q1 / (E_STAR * s);
    const D = 3 * q2 / (2 * Math.PI * E_STAR * Math.cbrt(c1));
    const N = Math.pow(d / D, 1.5), major = Math.cbrt(c1 * N), minor = k * major;
    return A <= B ? [N, major, minor] : [N, minor, major];
  }

  // ------------------------------------------------------ Kalker + FASTSIM
  const KALKER = [ // a/b, C11, C22, C23 for nu = 0.28, interpolated between Kalker's values for 0, 0.25 and 0.5
    [0.1, 3.456, 2.521, 0.498], [0.2, 3.508, 2.634, 0.623], [0.3, 3.572, 2.758, 0.732],
    [0.4, 3.656, 2.892, 0.839], [0.5, 3.740, 3.026, 0.944], [0.6, 3.839, 3.160, 1.045],
    [0.7, 3.926, 3.303, 1.156], [0.8, 4.025, 3.438, 1.266], [0.9, 4.123, 3.572, 1.377],
    [1, 4.231, 3.705, 1.488], [1 / 0.9, 4.330, 3.849, 1.610], [1 / 0.8, 4.469, 4.035, 1.772],
    [1 / 0.7, 4.648, 4.262, 1.975], [1 / 0.6, 4.887, 4.560, 2.260], [1 / 0.5, 5.206, 4.972, 2.657],
    [1 / 0.4, 5.676, 5.570, 3.290], [1 / 0.3, 6.448, 6.518, 4.394], [1 / 0.2, 7.893, 8.313, 6.763],
    [1 / 0.1, 11.833, 13.126, 14.955]];
  const KT = [0, 1, 2, 3].map(j => Float64Array.from(KALKER, r => j ? r[j] : Math.log(r[0])));

  /** Creep forces [Fx, Fy, Mz] on the wheel, contact frame. */
  function fastsim(a, b, nux, nuy, phi, N, mu, n, factor) {
    const lg = Math.log(a / b), G = G_SHEAR * (factor || 1); // scaling G scales all three Kalker coefficients
    const c11 = interp(lg, KT[0], KT[1]), c22 = interp(lg, KT[0], KT[2]), c23 = interp(lg, KT[0], KT[3]);
    const L1 = 8 * a / (3 * c11 * G), L2 = 8 * a / (3 * c22 * G);
    const L3 = Math.PI * a * Math.sqrt(a / b) / (4 * c23 * G);
    const pmax = 2 * N / (Math.PI * a * b), dy = 2 * b / n;
    let Fx = 0, Fy = 0, Mz = 0;
    for (let j = 0; j < n; j++) {
      const eta = (j + 0.5) / n * 2 - 1, y = b * eta;
      const ay = a * Math.sqrt(1 - eta * eta), dx = 2 * ay / n, dA = dx * dy;
      const ux = nux / L1 - phi * y / L3;
      let px = 0.5 * ux * dx, py = 0.5 * (nuy / L2 + phi * (ay + 0.5 * dx) / L3) * dx;
      for (let i = 0; i < n; i++) {
        const x = ay - (i + 0.5) * dx, xa = x / a;
        px -= ux * dx;
        py -= (nuy / L2 + phi * x / L3) * dx;
        const g = mu * pmax * Math.max(1 - xa * xa - eta * eta, 0);
        const p2 = px * px + py * py;
        if (p2 > g * g) { const s = g / Math.max(Math.sqrt(p2), 1e-300); px *= s; py *= s; }
        Fx += px * dA; Fy += py * dA; Mz += (x * py - y * px) * dA;
      }
    }
    return [Fx, Fy, Mz];
  }

  // --------------------------------------------------------------- contact
  const BINS = 4096;
  function makeGeometry(d) {
    const g = { a0: d.a0, y0: d.y0 };
    for (const k of ['wheel_u', 'wheel_r', 'wheel_slope', 'rail_u', 'rail_h', 'rail_angle'])
      g[k] = Float64Array.from(d[k]);
    g.rail_cos = g.rail_angle.map(Math.cos);
    g.strips = wheelStrips(g); g.guess = { 1: Strips.memory(g.strips.n), '-1': Strips.memory(g.strips.n) };
    // lookup: uniform bins over the rail width -> index of the grid cell at the bin start
    const u = g.rail_u, m = u.length;
    g.binScale = BINS / (u[m - 1] - u[0]);
    g.bins = new Int32Array(BINS + 1);
    for (let b = 0, j = 0; b <= BINS; b++) {
      while (j < m - 2 && u[j + 1] < u[0] + b / g.binScale) j++;
      g.bins[b] = j;
    }
    return g;
  }

  const STRIDE = 8, BLOCK = 32;
  const OVER = new Float64Array(1 << 14), RAILU = new Float64Array(1 << 14); // scan results
  /**
   * Contact patches of one wheel (side +1 right, -1 left), largest force first. A yawed
   * wheel meets a sloping rail face ahead of or behind the axle, so for each point of the
   * wheel profile the point of its circle that comes closest to the rail is used.
   */
  function findPatches(geo, side, y, z, phi, railDy, railDz, psi) {
    const wu = geo.wheel_u, wr = geo.wheel_r, ru = geo.rail_u, rh = geo.rail_h, ra = geo.rail_angle, rc = geo.rail_cos;
    const c = Math.cos(phi), s = Math.sin(phi), n = wu.length, m = ru.length;
    const patches = [], zc = z - railDz, yc = side * (y - railDy) - geo.y0, sc = side * s;
    const ws = geo.wheel_slope, sp = Math.sin(psi), cp = Math.cos(psi), tp = sp / cp, tol1 = 1.5e-5 + 0.12 * psi * psi;
    const bins = geo.bins, binScale = geo.binScale;
    let uAt = 0, cosAt = 0; // rail coordinate and cos(rail angle) of the last gapAt point
    const gapAt = i => { // vertical overlap at wheel point i, > 0 where the bodies overlap
      // st: sine of the angle around the wheel from its lowest point to the point nearest the rail
      const a = geo.a0 + wu[i], st = -side * ws[i] * tp, ct = Math.sqrt(Math.max(1 - st * st, 0));
      const u = yc + a * c * cp + side * wr[i] * (st * sp - ct * cp * s);
      if (u <= ru[0] || u >= ru[m - 1]) return -1;
      let j = bins[(u - ru[0]) * binScale | 0];
      while (j < m - 2 && ru[j + 1] < u) j++;
      const f = (u - ru[j]) / (ru[j + 1] - ru[j]);
      uAt = u; cosAt = rc[j] + (rc[j + 1] - rc[j]) * f;
      return rh[j] + (rh[j + 1] - rh[j]) * f + zc + a * sc + wr[i] * ct * c;
    };
    const penAt = i => { const g = gapAt(i); return g === -1 ? -1 : g * cosAt; };
    // Coarse scan first. Between two points STRIDE apart (0.5 mm of profile) the
    // overlap can exceed its end values by curvature only: at most 0.007 mm for
    // these profiles, and 16 times that for BLOCK = 4 STRIDE. Intervals further
    // apart than tol1 (twice the bound, more for a yawed wheel) cannot touch.
    let start = -1;
    const close = i => { if (start >= 0) { patches.push(patchFrom(start, i)); start = -1; } };
    const scan = (i0, i1) => {
      for (let i = i0; i < i1; i++) {
        const g = gapAt(i);
        if (g > 0) { if (start < 0) start = i; OVER[i] = g * cosAt; RAILU[i] = uAt; } else close(i - 1);
      }
    };
    const near = (ga, gb, tol) => ga > -tol || gb > -tol || (ga === -1) !== (gb === -1);
    let g0 = gapAt(0);
    for (let i0 = 0; i0 < n - 1; i0 += BLOCK) {
      const i1 = Math.min(i0 + BLOCK, n - 1), g1 = gapAt(i1);
      if (near(g0, g1, 16 * tol1)) {
        let h0 = g0;
        for (let k0 = i0; k0 < i1; k0 += STRIDE) {
          const k1 = Math.min(k0 + STRIDE, i1), h1 = k1 === i1 ? g1 : gapAt(k1);
          if (near(h0, h1, tol1)) scan(k0, k1); else close(k0 - 1);
          h0 = h1;
        }
      } else close(i0 - 1);
      g0 = g1;
    }
    close(n - 2);
    return patches.sort((p, q) => q.N - p.N);

    /** Contact point from the wheelset centre, for the unit normal (0, ny, nz). */
    function at(uw, rr, ny, nz) {
      const a = side * (geo.a0 + uw), th = Math.atan((ny * sp) / (nz * c - ny * cp * s)), st = Math.sin(th), ct = Math.cos(th);
      return { rx: -a * sp * c + rr * (st * cp + ct * sp * s), ry: a * cp * c + rr * (st * sp - ct * cp * s), rz: a * s + rr * ct * c };
    }

    function patchFrom(i0, i1) {
      let sum = 0, uw = 0, ur = 0, dmax = 0, p0 = 0, p1 = 0;
      for (let i = i0; i <= i1; i++) {
        const p = OVER[i]; // along the rail normal
        if (i === i0) p0 = p;
        if (i === i1) p1 = p;
        sum += p; uw += p * wu[i]; ur += p * RAILU[i];
        if (p > dmax) dmax = p;
      }
      uw /= sum; ur /= sum;
      let lo = wu[i0], hi = wu[i1];
      if (i0 > 0) lo -= (wu[i0] - wu[i0 - 1]) * p0 / (p0 - penAt(i0 - 1));
      if (i1 < n - 1) hi += (wu[i1 + 1] - wu[i1]) * p1 / (p1 - penAt(i1 + 1));
      const sl = interp(uw, wu, geo.wheel_slope);
      const width = Math.max((hi - lo) * Math.sqrt(1 + sl * sl), 1e-5);
      const B = dmax / (0.25 * width * width), rr = interp(uw, wu, wr), gr = interp(ur, ru, ra);
      const [N, a, b] = hertz(0.5 * Math.cos(gr) / rr, B, dmax);
      const t = -side * Math.tan(gr), len = Math.hypot(1, t);
      return {
        side, N, a, b, uw, ur, delta: Math.atan(t),
        ...at(uw, rr, t / len, -1 / len),
        ny: t / len, nz: -1 / len,               // unit normal, rail -> wheel
      };
    }
  }

  // ------------------------------------------- non-Hertzian contact: strips
  const STRIP = 4e-4;    // spacing of the points of the wheel profile, along the surface [m]
  const TREAD = -0.024;  // on the tread, from here to the field side, strips are three points wide instead of one
  const LOCAL = 4;       // points to either side over which the local curvature is taken
  const REACH = 8e-3;    // distance over which strips count as one patch for the creep law [m]
  const JOIN = 3;        // contact zones up to this many points (1.2 mm) apart are reported as one patch
  const FIT = (() => { // least-squares parabola through 2 LOCAL + 1 points: weights that return -1/2 times its second derivative
    const w = [], M = [0, 0, 0]; for (let k = -LOCAL; k <= LOCAL; k++) { const v = 1 - (k / (LOCAL + 1)) ** 2; w.push(v); M[0] += v; M[1] += v * k * k; M[2] += v * k ** 4; }
    return Float64Array.from(w, (v, i) => -v * ((i - LOCAL) ** 2 - M[1] / M[0]) / (M[2] - M[1] ** 2 / M[0]) / STRIP ** 2);
  })();
  const NEAR = Float64Array.from({ length: 4096 }, (_, d) => Math.exp(-0.5 * (d * STRIP / REACH) ** 2));
  const LAW = Float64Array.from({ length: 321 }, (_, i) => { const [, a, b] = hertz(1, Math.exp((i - 160) / 20), 1e-5); return Strips.shape(Math.log(a / b)); }); // a^2 E* A / q over log(B / A)
  // over log(a / b): flexibilities L1, L2, L3 of the simplified theory for a patch of unit half length
  const [FL1, FL2, FL3] = [1, 2, 3].map(j => Float64Array.from({ length: 201 }, (_, i) => { const l = (i - 100) / 40, k = interp(l, KT[0], KT[j]) * G_SHEAR; return j < 3 ? 8 / (3 * k) : Math.PI * Math.exp(l / 2) / (4 * k); }));

  function wheelStrips(g) { // points of the wheel profile at equal distances along its surface
    const u = g.wheel_u, r = g.wheel_r, sl = g.wheel_slope, n = u.length, arc = new Float64Array(n);
    for (let i = 1; i < n; i++) arc[i] = arc[i - 1] + Math.hypot(u[i] - u[i - 1], r[i] - r[i - 1]);
    const m = Math.floor(arc[n - 1] / STRIP) + 1, out = { n: m, u: new Float64Array(m), r: new Float64Array(m), slope: new Float64Array(m), wide: new Int8Array(m) };
    for (let k = 0, i = 0; k < m; k++) {
      while (i < n - 2 && arc[i + 1] < k * STRIP) i++;
      const h = u[i + 1] - u[i], f = (k * STRIP - arc[i]) / (arc[i + 1] - arc[i]), e = 1 - f; // cubic, with the slopes of the profile
      out.u[k] = u[i] + f * h; out.slope[k] = sl[i] * e + sl[i + 1] * f;
      out.r[k] = e * e * ((1 + 2 * f) * r[i] + f * h * sl[i]) + f * f * ((1 + 2 * e) * r[i + 1] - e * h * sl[i + 1]);
    }
    let k = 0; while (out.u[k] < TREAD) out.wide[k++] = 1;
    for (k++; k < m; k += 3) out.wide[k] = 3; // 0: a point without a strip of its own
    return out;
  }

  const SN = 1024, sg = new Float64Array(SN), sc_ = new Float64Array(SN), ss = new Float64Array(SN), su = new Float64Array(SN), st_ = new Float64Array(SN), sct = new Float64Array(SN), known = new Int32Array(SN);
  const pos = new Int32Array(200), gap = new Float64Array(200), law = new Float64Array(200), load = new Float64Array(200), half = new Float64Array(200), cosN = new Float64Array(200), sinN = new Float64Array(200), wide = new Int8Array(200);
  const [RX, RY, RZ, NY, NZ, SX, SY, SP] = Array.from({ length: 8 }, () => new Float64Array(200)); // per loaded strip
  let stamp = 0;
  /**
   * The strips of one wheel that carry load. Returns how many there are and leaves in the arrays above: pos: strip of the
   * wheel profile, wide: its width in points, load: line load [N/m], half: half length [m]. `memory` holds the
   * loads of the last call as a first guess.
   */
  function stripLoads(geo, side, y, z, phi, railDy, railDz, psi, memory) {
    const W = geo.strips, wu = W.u, wr = W.r, ws = W.slope, n = W.n, ru = geo.rail_u, rh = geo.rail_h, ra = geo.rail_angle, m = ru.length;
    const c = Math.cos(phi), s = Math.sin(phi), zc = z - railDz, yc = side * (y - railDy) - geo.y0, sc = side * s;
    const sp = Math.sin(psi), cp = Math.cos(psi), tp = sp / cp, tol = 1.6e-4 + 1.92 * psi * psi, bins = geo.bins, scale = geo.binScale;
    stamp++;
    const at = i => { // vertical overlap at strip i; also stores the overlap along the normal and the rail's angle there
      const a = geo.a0 + wu[i], st = -side * ws[i] * tp, ct = Math.sqrt(Math.max(1 - st * st, 0)), u = yc + a * c * cp + side * wr[i] * (st * sp - ct * cp * s);
      known[i] = stamp; st_[i] = st; sct[i] = ct; su[i] = u;
      if (u <= ru[0] || u >= ru[m - 1]) { sg[i] = -1; return -1; }
      let j = bins[(u - ru[0]) * scale | 0]; while (j < m - 2 && ru[j + 1] < u) j++;
      const f = (u - ru[j]) / (ru[j + 1] - ru[j]), g = rh[j] + (rh[j + 1] - rh[j]) * f + zc + a * sc + wr[i] * ct * c, angle = ra[j] + (ra[j + 1] - ra[j]) * f;
      sc_[i] = Math.cos(angle); ss[i] = Math.sin(angle); sg[i] = g * sc_[i]; return g;
    };
    let count = 0, g0 = at(0), done = -1;
    for (let i0 = 0; i0 < n - 1; i0 += 4) { // 1.6 mm apart, the overlap can exceed its end values by less than `tol`
      const i1 = Math.min(i0 + 4, n - 1), g1 = at(i1);
      if (g0 > -tol || g1 > -tol) for (let i = Math.max(i0, done + 1); i <= i1; i++) { if (known[i] !== stamp) at(i); done = i; if (sg[i] > 0 && W.wide[i]) pos[count++] = i; }
      g0 = g1;
    }
    for (let k = 0; k < count; k++) {
      const i = pos[k]; let B = 0;
      for (let d = -LOCAL; d <= LOCAL; d++) { const j = Math.min(Math.max(i + d, 0), n - 1); if (known[j] !== stamp) at(j); B += FIT[d + LOCAL] * sg[j]; }
      const A = 0.5 * sc_[i] / wr[i], l = Math.min(Math.max(Math.log(Math.max(B / A, 1e-9)) * 20 + 160, 0), 319.999), e = l | 0;
      wide[k] = W.wide[i]; gap[k] = sg[i]; cosN[k] = sc_[i]; sinN[k] = ss[i]; law[k] = (LAW[e] + (LAW[e + 1] - LAW[e]) * (l - e)) / (E_STAR * A);
    }
    if (!count) { memory.load.fill(0); return 0; }
    Strips.solve(count, pos, wide, STRIP, gap, law, cosN, sinN, E_STAR, memory, load, half);
    let kept = 0;
    for (let k = 0; k < count; k++) if (load[k] > 0) { pos[kept] = pos[k]; wide[kept] = wide[k]; load[kept] = load[k]; half[kept++] = half[k]; }
    return kept;
  }

  /**
   * Creep forces and spin moment [Fx, Fy, Mz] on strip k of n, per metre of width: FASTSIM along the strip, with its own
   * creepages SX, SY and spin SP. cell(x, dx, px, py, bound, slipping) sees the shear stress of every step.
   */
  function creep(k, n, mu, kalker, steps, cell) {
    // an ellipse like the patch around this strip (half length `long`, half width `broad`), and the mean creepages there
    let sum = 0, aa = 0, mx = 0, my = 0, ms = 0, t1 = 0, t2 = 0;
    for (let j = 0; j < n; j++) {
      const d = pos[j] - pos[k], w = load[j] * wide[j] * NEAR[d < 0 ? -d : d];
      sum += w; aa += w * half[j] * half[j]; mx += w * SX[j]; my += w * SY[j]; ms += w * SP[j]; t1 += w * d; t2 += w * (d * d + wide[j] * wide[j] / 12);
    }
    const long = Math.sqrt(1.25 * aa / sum), broad = STRIP * Math.sqrt(5 * (t2 / sum - (t1 / sum) ** 2));
    const l = Math.min(Math.max(Math.log(long / broad) * 40 + 100, 0), 199.999), e = l | 0, f = l - e, stiff = T => kalker / ((T[e] + (T[e + 1] - T[e]) * f) * long);
    const k1 = stiff(FL1), k2 = stiff(FL2), k3 = stiff(FL3), X = Math.abs(mx), Y = Math.abs(my), Z = Math.abs(ms) * Math.sqrt(long * broad);
    // Kalker's three stiffnesses give the right forces at small creepage, one common value the right direction when all of
    // the patch slides: the mean of the two is closest to the full solution
    const one = (X * k1 + Y * k2 + Z * k3) / (X + Y + Z + 1e-30), sx = SX[k], q = mx / sum;
    const ux = 0.5 * (q * k1 + (sx - q) * k3 + sx * one), uy = 0.5 * SY[k] * (k2 + one), us = 0.5 * SP[k] * (k3 + one), a = half[k], top = 0.75 * mu * load[k] / a, dx = 2 * a / steps;
    let px = 0.5 * ux * dx, py = 0.5 * (uy + us * (a + 0.5 * dx)) * dx, Fx = 0, Fy = 0, Mz = 0;
    for (let i = 0; i < steps; i++) {
      const x = a - (i + 0.5) * dx, g = top * (1 - (x / a) ** 2), p2 = (px -= ux * dx) * px + (py -= (uy + us * x) * dx) * py, slip = p2 > g * g;
      if (slip) { const w = g / Math.sqrt(p2); px *= w; py *= w; }
      Fx += px; Fy += py; Mz += x * py;
      if (cell) cell(x, dx, px, py, g, slip);
    }
    return [Fx * dx, Fy * dx, Mz * dx];
  }

  /** Upward force and roll moment of the frictionless contact forces on one wheel. */
  function lift(geo, model, side, y, z, phi) {
    let up = 0, Mx = 0;
    if (model === 'strips') {
      const n = stripLoads(geo, side, y, z, phi, 0, 0, 0, geo.guess[side]), W = geo.strips, c = Math.cos(phi), s = Math.sin(phi);
      for (let k = 0; k < n; k++) {
        const i = pos[k], N = load[k] * wide[k] * STRIP, a = side * (geo.a0 + W.u[i]), ry = a * c - W.r[i] * s, rz = a * s + W.r[i] * c;
        up += N * sc_[i]; Mx += N * (rz * side * ss[i] - ry * sc_[i]);
      }
    } else for (const p of findPatches(geo, side, y, z, phi, 0, 0, 0)) { up -= p.N * p.nz; Mx += p.N * (p.ry * p.nz - p.rz * p.ny); }
    return [up, Mx];
  }

  /** Height at which a centred wheelset rests on the rails with `load` newtons per wheel. */
  function staticHeight(geo, load, model) {
    let touch = Infinity;
    const n = geo.wheel_u.length;
    for (let i = 0; i < n; i++) {
      const u = geo.a0 + geo.wheel_u[i] - geo.y0;
      if (u > geo.rail_u[0] && u < geo.rail_u[geo.rail_u.length - 1])
        touch = Math.min(touch, -interp(u, geo.rail_u, geo.rail_h) - geo.wheel_r[i]);
    }
    let lo = touch, hi = touch + 1e-3;
    for (let k = 0; k < 45; k++) { const mid = 0.5 * (lo + hi); if (lift(geo, model, 1, 0, mid, 0)[0] < load) lo = mid; else hi = mid; }
    return 0.5 * (lo + hi);
  }

  /** Height and roll at which a wheelset shifted sideways by y rests on its normal forces. */
  function restingPose(geo, y, load, model) {
    const net = (z, phi) => { const r = lift(geo, model, 1, y, z, phi), l = lift(geo, model, -1, y, z, phi); return [r[0] + l[0], r[1] + l[1]]; };
    let zc = staticHeight(geo, load / 2, model);
    const settle = phi => {
      let lo = zc - 2e-4, hi = zc + 2e-4, step = 4e-4;
      while (net(lo, phi)[0] > load) { hi = lo; lo -= step; step *= 2; }
      while (net(hi, phi)[0] < load) { lo = hi; hi += step; step *= 2; }
      while (hi - lo > 1e-10) { const m = (lo + hi) / 2; if (net(m, phi)[0] < load) lo = m; else hi = m; }
      return zc = (lo + hi) / 2;
    };
    let a = -0.02, b = 0.02;
    while (b - a > 1e-9) { const m = (a + b) / 2; if (net(settle(m), m)[1] > 0) a = m; else b = m; }
    const phi = (a + b) / 2;
    return [settle(phi), phi];
  }

  /** Groups of strips that lie side by side. */
  function stripRuns(strips) {
    const out = []; let last = null;
    for (const s of strips) { if (!last || s.i - last.i > (s.wide + last.wide) / 2 + 0.1) out.push([]); out[out.length - 1].push(last = s); }
    return out;
  }

  /**
   * Stresses in one patch from detail(), for drawing: cells {x, y, dx, dy, px, py, bound, p, slip}, outline [polygons], half
   * length a, half width b, share of the area that slips. y runs to the right along the surface, from the middle of the patch.
   */
  function patchField(p, n, kalker) {
    const cells = [], outline = []; let slipping = 0, area = 0;
    if (p.strips) { // drawn finer than the strips, by interpolation between them
      const mid = (p.from + p.to) / 2;
      for (const g of stripRuns(p.strips)) {
        const m = g.length - 1, e0 = g[0].i - g[0].wide / 2, e1 = g[m].i + g[m].wide / 2, rows = Math.ceil((e1 - e0) * 2), dy = (e1 - e0) / rows * STRIP, right = [];
        for (let r = 0, j = 0; r < rows; r++) {
          const at = e0 + (r + 0.5) * (e1 - e0) / rows; while (j < m - 1 && g[j + 1].i <= at) j++;
          const A = g[j], B = g[Math.min(j + 1, m)], f = B === A ? 0 : Math.min(Math.max((at - A.i) / (B.i - A.i), 0), 1), y = p.side * (at - mid) * STRIP;
          // towards its two ends a patch closes like an ellipse
          const e = Math.sqrt(Math.min((at - e0) / (g[0].i - e0), (e1 - at) / (e1 - g[m].i), 1)), mix = (u, v) => e * (u + (v - u) * f), a = mix(A.a, B.a), top = mix(A.p0, B.p0);
          right.push([a, y]);
          A.cells.forEach((c, i) => {
            const d = B.cells[i], x = c[0] / A.a * a, dx = c[1] / A.a * a, slip = (f < 0.5 ? c : d)[5];
            cells.push({ x, y, dx, dy, px: mix(c[2], d[2]), py: mix(c[3], d[3]), bound: mix(c[4], d[4]), p: top * Math.sqrt(Math.max(1 - (x / a) ** 2, 0)), slip }); area += dx * dy; if (slip) slipping += dx * dy;
          });
        }
        outline.push([[0, p.side * (e0 - mid) * STRIP], ...right, [0, p.side * (e1 - mid) * STRIP], ...right.reverse().map(([x, y]) => [-x, y])]);
      }
    } else {
      const { a, b } = p, mu = p.mu, lg = Math.log(a / b), G = G_SHEAR * (kalker || 1), pmax = 2 * p.N / (Math.PI * a * b);
      const c11 = interp(lg, KT[0], KT[1]), c22 = interp(lg, KT[0], KT[2]), c23 = interp(lg, KT[0], KT[3]);
      const L1 = 8 * a / (3 * c11 * G), L2 = 8 * a / (3 * c22 * G), L3 = Math.PI * a * Math.sqrt(a / b) / (4 * c23 * G);
      for (let j = 0; j < n; j++) { // the steps of fastsim
        const eta = (j + 0.5) / n * 2 - 1, y = b * eta, ay = a * Math.sqrt(1 - eta * eta), dx = 2 * ay / n, dy = 2 * b / n, ux = p.nux / L1 - p.sp * y / L3;
        let px = 0.5 * ux * dx, py = 0.5 * (p.nuy / L2 + p.sp * (ay + 0.5 * dx) / L3) * dx;
        for (let i = 0; i < n; i++) {
          const x = ay - (i + 0.5) * dx, r = Math.max(1 - (x / a) ** 2 - eta * eta, 0), bound = mu * pmax * r;
          px -= ux * dx; py -= (p.nuy / L2 + p.sp * x / L3) * dx;
          const s = Math.hypot(px, py), slip = s > bound; if (slip) { const f = bound / Math.max(s, 1e-300); px *= f; py *= f; slipping += dx * dy; } area += dx * dy;
          cells.push({ x, y, dx, dy, px, py, bound, p: 0.75 * pmax * Math.sqrt(r), slip }); // the bound is parabolic, the true pressure elliptic
        }
      }
      outline.push(Array.from({ length: 60 }, (_, i) => [a * Math.cos(i * Math.PI / 30), b * Math.sin(i * Math.PI / 30)]));
    }
    return { cells, outline, a: p.a, b: p.b, p0: p.p0, slipShare: area ? slipping / area : 0 };
  }

  // ----------------------------------------------------------------- track
  /** Curvature (positive = left) and cant as piecewise-linear functions of distance. o.cant [m] raises the outer rail. */
  function makeTrack(o) {
    const k = 1 / o.radius, T = o.transition, C = o.curve;
    const pts = [[0, 0]];
    const add = (len, kap) => pts.push([pts[pts.length - 1][0] + len, kap]);
    if (o.shape === 'straight') add(o.tangent + C, 0);
    else {
      const sg = o.shape === 'right' ? -1 : 1;
      add(o.tangent, 0); add(T, sg * k); add(C, sg * k);
      if (o.shape === 's') { add(2 * T, -sg * k); add(C, -sg * k); }
    }
    const s = pts.map(p => p[0]), kap = pts.map(p => p[1]);
    const curvature = x => interp(x, s, kap), dcurvature = x => {
      for (let i = 1; i < s.length; i++) if (x > s[i - 1] && x < s[i]) return (kap[i] - kap[i - 1]) / (s[i] - s[i - 1]);
      return 0;
    };
    const roll = o.cant ? -Math.asin(o.cant / RAIL_SPACING) / k : 0; // the cant ramp follows the curvature
    return { length: s[s.length - 1], knots: s, curvature, dcurvature, cant: roll ? x => roll * curvature(x) : () => 0, dcant: roll ? x => roll * dcurvature(x) : () => 0 };
  }

  /** Plan-view centreline: x forward, y right, heading; extended straight at both ends. */
  function centreline(track, before, after, ds) {
    const n = Math.ceil((before + track.length + after) / ds) + 1;
    const s = new Float64Array(n), X = new Float64Array(n), Y = new Float64Array(n), H = new Float64Array(n);
    s[0] = X[0] = -before;
    const kap = x => x < 0 ? 0 : track.curvature(x);
    for (let i = 1; i < n; i++) {
      s[i] = -before + i * ds;
      H[i] = H[i - 1] - 0.5 * (kap(s[i]) + kap(s[i - 1])) * ds;
      X[i] = X[i - 1] + 0.5 * (Math.cos(H[i]) + Math.cos(H[i - 1])) * ds;
      Y[i] = Y[i - 1] + 0.5 * (Math.sin(H[i]) + Math.sin(H[i - 1])) * ds;
    }
    return { s, X, Y, H, at: x => [interp(x, s, X), interp(x, s, Y), interp(x, s, H)] };
  }

  // -------------------------------------------------------- irregularities
  const ERRI = { low: [2.119e-7, 4.032e-7], high: [6.125e-7, 1.080e-6] };
  function mulberry(a) {
    return () => {
      a = a + 0x6D2B79F5 | 0;
      let t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  /**
   * ERRI B176 rail displacements [dyL, dzL, dyR, dzR] and their slopes along the track, tabulated every `ds` metres.
   * Alignment and vertical profile move both rails together. Cross level is the angle (zL - zR) / 1.5 m, so it moves
   * each rail by 0.75 m times that angle, in opposite directions; a gauge change is shared by the two rails.
   */
  function irregularityTable(level, seed, length, ds) {
    const [Aa, Av] = ERRI[level], Wc = 0.8246, Wr = 0.0206, Ws = 0.4380, half = RAIL_SPACING / 2;
    const n = 400, W0 = 2 * Math.PI / 70, dW = (2 * Math.PI / 3 - W0) / (n - 1), rnd = mulberry(seed);
    const waves = [Aa, Av, Av, Aa].map((A, q) => Array.from({ length: n }, (_, i) => {
      const w = W0 + i * dW, w2 = w * w;
      let S = A * Wc * Wc / ((w2 + Wr * Wr) * (w2 + Wc * Wc));
      if (q > 1) S *= w2 / (w2 + Ws * Ws) / (half * half); // cross level, gauge
      return [w, Math.sqrt(2 * S * dW) * (q > 1 ? half : 1), rnd() * 2 * Math.PI];
    }));
    const m = Math.ceil(length / ds) + 2, tab = new Float64Array(4 * m), slope = new Float64Array(4 * m);
    const rails = ([al, ve, cr, ga]) => [al - ga / 2, ve - cr, al + ga / 2, ve + cr];
    for (let i = 0; i < m; i++) {
      const s = i * ds, fade = Math.min(s / 20, 1), df = s < 20 ? 1 / 20 : 0, v = [], dv = [];
      for (const ws of waves) { let a = 0, d = 0; for (const [w, A, p] of ws) { a += A * Math.cos(w * s + p); d -= A * w * Math.sin(w * s + p); } v.push(a * fade); dv.push(d * fade + a * df); }
      tab.set(rails(v), 4 * i); slope.set(rails(dv), 4 * i);
    }
    return { tab, slope, ds };
  }

  // ------------------------------------------------------------ simulation
  // Dormand-Prince 5(4) with the step control and dense output of scipy's RK45
  const DC = [0, 1 / 5, 3 / 10, 4 / 5, 8 / 9, 1];
  const DA = [[], [1 / 5], [3 / 40, 9 / 40], [44 / 45, -56 / 15, 32 / 9],
    [19372 / 6561, -25360 / 2187, 64448 / 6561, -212 / 729],
    [9017 / 3168, -355 / 33, 46732 / 5247, 49 / 176, -5103 / 18656]];
  const DB = [35 / 384, 0, 500 / 1113, 125 / 192, -2187 / 6784, 11 / 84];
  const DE = [-71 / 57600, 0, 71 / 16695, -71 / 1920, 17253 / 339200, -22 / 525, 1 / 40];
  const DP = [
    [1, -8048581381 / 2820520608, 8663915743 / 2820520608, -12715105075 / 11282082432],
    [0, 0, 0, 0],
    [0, 131558114200 / 32700410799, -68118460800 / 10900136933, 87487479700 / 32700410799],
    [0, -1754552775 / 470086768, 14199869525 / 1410260304, -10690763975 / 1880347072],
    [0, 127303824393 / 49829197408, -318862633887 / 49829197408, 701980252875 / 199316789632],
    [0, -282668133 / 205662961, 2019193451 / 616988883, -1453857185 / 822651844],
    [0, 40617522 / 29380423, -110615467 / 29380423, 69997945 / 29380423]];
  const ATOL = [1e-8, 1e-9, 1e-8, 1e-8, 1e-6, 1e-6, 1e-6, 1e-6, 1e-6];
  const RTOL = 1e-6, MAX_STEP = 1e-3; // longer steps let the wheel ring on the elastic contact (about 190 Hz)

  /** Output channels per time sample; per-patch channels repeat for L1 L2 R1 R2. */
  const BASE = ['t', 's', 'y', 'z', 'phi', 'psi', 'vy', 'vz', 'vphi', 'vpsi', 'w', 'spin', 'dyL', 'dzL', 'dyR', 'dzR', 'x']; // x: along the track, relative to steady motion
  const PATCH = ['N', 'delta', 'Fx', 'Fy', 'Fz', 'a', 'b', 'ry', 'rz', 'uw', 'ur', 'Tg', 'nux', 'nuy', 'sp', 'rx', 'mu', 'p0'];
  const SLOTS = ['L1', 'L2', 'R1', 'R2'];
  const MEANS = ['uw', 'ur', 'rx', 'ry', 'rz', 'nux', 'nuy', 'sp', 'mu']; // of a strip patch, weighted with the load
  const CHANNELS = BASE.concat(...SLOTS.map(k => PATCH.map(c => c + '_' + k)));

  /**
   * Run one case. o: shape, radius, tangent, transition, curve, speed [m/s], mu,
   * axleLoad [N], offset [m, initial lateral shift], irregularity
   * ('none' | 'low' | 'high'), seed, fs [output Hz]. Optional: yaw [rad, initial],
   * gaugeWidening [m, over 1435 mm], and any key of WHEELSET.
   * onChunk(Float64Array rows, info) receives rows of CHANNELS as they are computed.
   */
  const patchChannels = p => [p.N, p.delta, -p.fx, -p.fy, -p.fz, p.a, p.b, p.ry, p.rz, p.uw, p.ur, p.Tg, p.nux, p.nuy, p.sp, p.rx, p.mu, p.p0];

  /** What every model needs: profiles, track, rail displacements, wheelset parameters. */
  function setup(profiles, o) {
    const geo = makeGeometry(profiles), track = makeTrack(o), P = { ...WHEELSET };
    for (const k in P) if (o[k] !== undefined) P[k] = o[k];
    geo.y0 += (o.gaugeWidening || 0) / 2;
    const irr = o.irregularityTable || (o.irregularity && o.irregularity !== 'none'
      ? irregularityTable(o.irregularity, o.seed || 1, track.length, 0.05) : null);
    const NONE = [0, 0, 0, 0, 0, 0, 0, 0];
    /** Rail displacements [dyL, dzL, dyR, dzR] and their slopes d/ds at s: cubic between the tabulated points. */
    const railShift = s => {
      if (!irr || s <= 0) return NONE;
      const h = irr.ds, q = s / h, i = Math.min(Math.floor(q), irr.tab.length / 4 - 2), f = Math.min(q - i, 1), g = 1 - f, out = new Array(8);
      for (let k = 0; k < 4; k++) {
        const a = irr.tab[4 * i + k], b = irr.tab[4 * i + 4 + k], u = h * irr.slope[4 * i + k], v = h * irr.slope[4 * i + 4 + k];
        out[k] = g * g * ((1 + 2 * f) * a + f * u) + f * f * ((1 + 2 * g) * b - g * v);
        out[4 + k] = (6 * f * g * (b - a) + g * (1 - 3 * f) * u + f * (1 - 3 * g) * v) / h;
      }
      return out;
    };
    return { geo, track, P, V: o.speed, mu: o.mu, railShift, r0: interp(0, geo.wheel_u, geo.wheel_r) };
  }

  /** One wheelset, `x0` metres along the track at t = 0, under vertical gravity `grav`. State in the level frame. */
  function makeWheelset({ geo, track, P, V, mu, railShift, r0 }, x0, grav) {
    /**
     * Contact patches with the forces on the wheelset, in the frame that is rolled with the rails.
     * ahead: speed of the wheelset along the track beyond V; watch: see detail().
     */
    function contact(t, x, ahead = 0, watch) {
      const [yl, zl, phil, psil, vyl, vzl, vphi, vpsi, w] = x, s = V * t + x0, kap = track.curvature(s), d = railShift(s);
      const cant = track.cant(s), ramp = track.dcant(s) * RAIL_SPACING / 2, c = Math.cos(cant), sn = Math.sin(cant), cphi = Math.cos(phil);
      const ex = -Math.sin(psil) * cphi, el = Math.cos(psil) * cphi, ed = Math.sin(phil); // axle direction, level frame
      const Ox = vphi + w * ex, Ol = w * el, Od = w * ed + vpsi - V * kap, along = V * (1 + kap * yl) + ahead;
      const y = yl * c + zl * sn, z = zl * c - yl * sn, vy = vyl * c + vzl * sn, vz = vzl * c - vyl * sn;
      const ey = el * c + ed * sn, ez = ed * c - el * sn, Oy = Ol * c + Od * sn, Oz = Od * c - Ol * sn;
      const phi = cant ? Math.asin(ez) : phil, psi = cant ? Math.atan2(-ex, ey) : psil;
      const out = [];
      for (const side of [1, -1]) {
        const q = side > 0 ? 2 : 0, ay = d[q + 4], az = d[q + 5] + side * ramp; // direction of this rail: (1, ay, az)
        if (P.contact === 'strips') { stripPatches(out, side, [y, z, phi, psi - ay], d[q], d[q + 1], [along, vy, vz], [Ox, Oy, Oz], ay, az, watch); continue; }
        for (const p of findPatches(geo, side, y, z, phi, d[q], d[q + 1], psi - ay)) {
          p.rx -= az * p.rz; // on a rail that climbs, a wheel touches ahead of its lowest point
          const vx = along + Oy * p.rz - Oz * p.ry;
          const vY = vy - Ox * p.rz + Oz * p.rx, vZ = vz + Ox * p.ry - Oy * p.rx;
          // contact frame: n = into the rail, ty = n x ex
          const ny = -p.ny, nz = -p.nz, ty = nz, tz = -ny;
          const nux = vx / V, nuy = (vY * ty + vZ * tz) / V, sp = (Oy * ny + Oz * nz) / V;
          p.N = Math.max(p.N + P.damping * (vY * ny + vZ * nz), 0);
          p.mu = P.fall < 1 ? mu * (P.fall + (1 - P.fall) * Math.exp(-P.fallRate * V * Math.hypot(nux, nuy))) : mu;
          const [Fx, Fy, Mz] = fastsim(p.a, p.b, nux, nuy, sp, p.N, p.mu, P.grid, P.kalker);
          p.p0 = 1.5 * p.N / (Math.PI * p.a * p.b);
          p.fy = p.N * p.ny + Fy * ty; p.fz = p.N * p.nz + Fy * tz; p.fx = Fx - p.fy * ay - p.fz * az; // on the wheel
          p.my = Mz * ny; p.mz = Mz * nz;
          p.nux = nux; p.nuy = nuy; p.sp = sp;
          p.Tg = Math.abs(Fx * nux) + Math.abs(Fy * nuy) + Math.abs(Mz * sp);
          out.push(p);
        }
      }
      return { patches: out, axle: [ex, ey, ez], kap, c, sn, pose: [y, z, phi, psi, vy, vz] };
    }

    const memory = { 1: Strips.memory(geo.strips.n), '-1': Strips.memory(geo.strips.n) };
    /** Contact of one wheel by strips: every strip has its own normal, creepages, spin and shear stress. */
    function stripPatches(out, side, [y, z, phi, psi], dy, dz, v, O, ay, az, watch) {
      const n = stripLoads(geo, side, y, z, phi, dy, dz, psi, memory[side]), W = geo.strips, steps = P.grid;
      const c = Math.cos(phi), s = Math.sin(phi), sp = Math.sin(psi), cp = Math.cos(psi), unit = P.wheelLoad;
      for (let k = 0; k < n; k++) { // place, normal and sliding velocity of each strip
        const i = pos[k], a = side * (geo.a0 + W.u[i]), st = st_[i], ct = sct[i], w = W.r[i];
        const ry = RY[k] = a * cp * c + w * (st * sp - ct * cp * s), rz = RZ[k] = a * s + w * ct * c, rx = RX[k] = -a * sp * c + w * (st * cp + ct * sp * s) - az * rz;
        const ny = NY[k] = side * ss[i], nz = NZ[k] = sc_[i]; // into the rail
        const vx = v[0] + O[1] * rz - O[2] * ry, vY = v[1] - O[0] * rz + O[2] * rx, vZ = v[2] + O[0] * ry - O[1] * rx;
        SX[k] = vx / V; SY[k] = (vY * nz - vZ * ny) / V; SP[k] = (O[1] * ny + O[2] * nz) / V;
        load[k] = Math.max(load[k] * (1 + P.damping / unit * (vY * ny + vZ * nz)), 0); // damping in proportion to the load
      }
      const zones = []; let zone = null; // strips side by side, or nearly
      for (let k = 0; k < n; k++) {
        const q = load[k]; if (!q) continue;
        const i = pos[k], w = wide[k], a = half[k], width = w * STRIP;
        if (!zone || i - w / 2 - zone.to > JOIN) zones.push(zone = { side, from: i - w / 2, to: 0, a: 0, p0: 0, N: 0, Tg: 0, uw: 0, ur: 0, rx: 0, ry: 0, rz: 0, nux: 0, nuy: 0, sp: 0, mu: 0, fx: 0, fy: 0, fz: 0, mx: 0, my: 0, mz: 0, ny: 0, nz: 0, strips: watch ? [] : null });
        const mu_ = P.fall < 1 ? mu * (P.fall + (1 - P.fall) * Math.exp(-P.fallRate * V * Math.hypot(SX[k], SY[k]))) : mu;
        const cells = watch && watch.steps ? [] : null;
        let [Fx, Fy, Mz] = creep(k, n, mu_, P.kalker, cells ? watch.steps : steps, cells && ((x, dx, px, py, bound, slip) => cells.push([x, dx, px, py, bound, slip]))); Fx *= width; Fy *= width; Mz *= width;
        const N = q * width, ny = NY[k], nz = NZ[k];
        const fy = -N * ny + Fy * nz, fz = -N * nz - Fy * ny, fx = Fx - fy * ay - fz * az;
        zone.fx += fx; zone.fy += fy; zone.fz += fz; zone.ny -= N * ny; zone.nz -= N * nz;
        zone.mx += RY[k] * fz - RZ[k] * fy; zone.my += RZ[k] * fx - RX[k] * fz + Mz * ny; zone.mz += RX[k] * fy - RY[k] * fx + Mz * nz;
        zone.N += N; zone.to = i + w / 2; zone.Tg += Math.abs(Fx * SX[k]) + Math.abs(Fy * SY[k]) + Math.abs(Mz * SP[k]);
        if (a > zone.a) zone.a = a; if (2 * q / (Math.PI * a) > zone.p0) zone.p0 = 2 * q / (Math.PI * a);
        zone.uw += N * W.u[i]; zone.ur += N * su[i]; zone.rx += N * RX[k]; zone.ry += N * RY[k]; zone.rz += N * RZ[k];
        zone.nux += N * SX[k]; zone.nuy += N * SY[k]; zone.sp += N * SP[k]; zone.mu += N * mu_;
        if (watch) zone.strips.push({ i, wide: w, a, p0: 2 * q / (Math.PI * a), rx: RX[k], ry: RY[k], rz: RZ[k], ny, nz, cells });
      }
      while (zones.length > 2) { // the output has room for two patches per wheel: join the two that are closest
        let j = 1; for (let i = 2; i < zones.length; i++) if (zones[i].from - zones[i - 1].to < zones[j].from - zones[j - 1].to) j = i;
        const [q] = zones.splice(j, 1), p = zones[j - 1]; p.to = q.to; p.a = Math.max(p.a, q.a); p.p0 = Math.max(p.p0, q.p0); if (watch) p.strips.push(...q.strips);
        for (const k of ['N', 'Tg', 'fx', 'fy', 'fz', 'mx', 'my', 'mz', 'ny', 'nz', ...MEANS]) p[k] += q[k];
      }
      for (const p of zones) { // resultants of each patch, about the wheelset centre
        for (const k of MEANS) p[k] /= p.N;
        p.my -= p.rz * p.fx - p.rx * p.fz; p.mz -= p.rx * p.fy - p.ry * p.fx; p.mx -= p.ry * p.fz - p.rz * p.fy; // moments about its centre
        p.b = (p.to - p.from) / 2 * STRIP; p.N = Math.hypot(p.ny, p.nz); p.ny /= p.N; p.nz /= p.N; p.delta = Math.atan(-p.ny / p.nz);
      }
      if (zones.length > 1 && zones[1].N > zones[0].N) zones.reverse(); // largest first
      out.push(...zones);
    }

    /**
     * State derivative. F, M: suspension force and moment, level frame (they do not spin the axle). A single wheelset is held
     * at constant speed. In the vehicle each one rolls freely, `ahead` of V, and its acceleration along the track comes last.
     */
    function rhs(t, x, F, M, ahead = 0) {
      const { patches, axle: [ex, ey, ez], kap, c, sn } = contact(t, x, ahead), w = x[8], s = V * t + x0;
      let fx = 0, fy = 0, fz = 0, Mx = 0, my = 0, mz = 0;
      for (const p of patches) {
        fx += p.fx; fy += p.fy; fz += p.fz;
        Mx += p.ry * p.fz - p.rz * p.fy + (p.mx || 0);
        my += p.rz * p.fx - p.rx * p.fz + p.my;
        mz += p.rx * p.fy - p.ry * p.fx + p.mz;
      }
      const drive = Mx * ex + my * ey + mz * ez;
      let Fy = fy * c - fz * sn, Fz = fz * c + fy * sn, Mz = mz * c + my * sn; // back to the level frame
      if (F) { fx += F[0]; Fy += F[1]; Fz += F[2]; Mx += M[0]; Mz += M[2]; }
      const d = [x[4], x[5], x[6], x[7],
        Fy / P.mass + V * V * kap, Fz / P.mass + grav,
        (Mx + P.Iyy * w * (x[7] - V * kap)) / P.Ixx,
        (Mz - P.Iyy * w * x[6]) / P.Izz + V * V * track.dcurvature(s),
        drive / P.Iyy];
      if (F) d.push(fx / P.mass);
      return d;
    }

    /** Write one output row of CHANNELS at buf[o0]; positions and forces relative to the plane of the rails. */
    function record(buf, o0, t, x, z0, spin, along = 0) {
      const s = V * t + x0, d = railShift(s), { patches, pose: [y, z, phi, psi, vy, vz] } = contact(t, x, 0);
      buf.fill(NaN, o0, o0 + CHANNELS.length);
      buf.set([t, s, y, z - z0, phi, psi, vy, vz, x[6], x[7], x[8], spin, d[0], d[1], d[2], d[3], along], o0);
      const cnt = { 1: 0, '-1': 0 };
      for (const p of patches) {
        const k = cnt[p.side]++;
        if (k < 2) buf.set(patchChannels(p), o0 + BASE.length + PATCH.length * ((p.side > 0 ? 2 : 0) + k));
      }
    }
    /**
     * The contact patches behind the recorded row at buf[o0], for drawings. With the strip model each has `strips`: {i: point
     * of the wheel profile, wide, a, p0, rx, ry, rz, ny, nz} and, for `steps` > 0, cells [x, dx, px, py, bound, slipping].
     */
    function detail(buf, o0, z0, steps) {
      const [t, s, y, z1, phi, psi, vy, vz, vphi, vpsi, w] = buf.subarray(o0, o0 + BASE.length), z = z1 + z0, cant = track.cant(s), c = Math.cos(cant), sn = Math.sin(cant);
      const ey = Math.cos(psi) * Math.cos(phi), ez = Math.sin(phi); // from the plane of the rails back to the level frame
      const x = [y * c - z * sn, z * c + y * sn, cant ? Math.asin(ez * c + ey * sn) : phi, cant ? Math.atan2(Math.sin(psi) * Math.cos(phi), ey * c - ez * sn) : psi, vy * c - vz * sn, vz * c + vy * sn, vphi, vpsi, w];
      return contact(t, x, 0, { steps }).patches;
    }
    /** State x with the spin at which the wheelset rolls freely, without a moment about its axle. */
    function rolling(x) {
      const at = w => [...x.slice(0, 8), w]; let fast = -1.1 * V / r0, slow = -0.9 * V / r0;
      for (let k = 0; k < 40; k++) { const w = (fast + slow) / 2; if (rhs(0, at(w))[8] > 0) fast = w; else slow = w; }
      return at((fast + slow) / 2);
    }
    return { contact, rhs, record, detail, rolling };
  }

  /**
   * Integrate x' = rhs(t, x) to T. sample(row, t, x) at row / fs; stop(x) ends the run early. The relative tolerance applies
   * to the distance from `base`: a micrometre matters in a height of half a metre, because it changes the wheel load.
   */
  function integrate(rhs, x, T, { atol, rtol, base, fs, total, sample, stop }) {
    const D = x.length, size = (e, i) => Math.abs(e - base[i]);
    let t = 0, f = rhs(0, x), row = 0, stopped = null, failed = false;
    sample(row++, 0, x);
    const rms = (v, sc) => Math.sqrt(v.reduce((q, e, i) => q + (e / sc[i]) ** 2, 0) / D);
    // initial step, as scipy's select_initial_step
    const sc0 = x.map((e, i) => atol[i] + size(e, i) * rtol), d0 = rms(x.map(size), sc0), d1 = rms(f, sc0);
    const h0 = Math.min(d0 < 1e-5 || d1 < 1e-5 ? 1e-6 : 0.01 * d0 / d1, T);
    const f1 = rhs(h0, x.map((e, i) => e + h0 * f[i]));
    const d2 = rms(f1.map((e, i) => e - f[i]), sc0) / h0;
    let h = Math.min(100 * h0, Math.max(d1, d2) <= 1e-15 ? Math.max(1e-6, h0 * 1e-3) : Math.pow(0.01 / Math.max(d1, d2), 0.2), T, MAX_STEP);
    const K = new Array(7);
    while (t < T && stopped === null) {
      h = Math.min(h, MAX_STEP);
      let rejected = false, xn, tn, fac = 1;
      for (;;) {
        if (h < 1e-11 || !Number.isFinite(h)) { failed = true; break; }
        tn = Math.min(t + h, T); h = tn - t;
        K[0] = f;
        for (let s = 1; s < 6; s++) {
          const xs = x.slice();
          for (let j = 0; j < s; j++) { const c = h * DA[s][j]; for (let i = 0; i < D; i++) xs[i] += c * K[j][i]; }
          K[s] = rhs(t + DC[s] * h, xs);
        }
        xn = x.slice();
        for (let j = 0; j < 6; j++) for (let i = 0; i < D; i++) xn[i] += h * DB[j] * K[j][i];
        K[6] = rhs(tn, xn);
        let err = 0;
        for (let i = 0; i < D; i++) {
          let e = 0;
          for (let j = 0; j < 7; j++) e += DE[j] * K[j][i];
          err += (e * h / (atol[i] + rtol * Math.max(size(x[i], i), size(xn[i], i)))) ** 2;
        }
        err = Math.sqrt(err / D);
        if (err < 1) {
          fac = err === 0 ? 10 : Math.min(10, 0.9 * Math.pow(err, -0.2));
          if (rejected) fac = Math.min(1, fac);
          break;
        }
        h *= err === err ? Math.max(0.2, 0.9 * Math.pow(err, -0.2)) : 0.2;
        rejected = true;
      }
      if (failed) break;
      while (row < total && row / fs <= tn + 1e-12) {
        const th = (row / fs - t) / h, xs = x.slice();
        for (let j = 0; j < 7; j++) {
          const q = DP[j], c = h * th * (q[0] + th * (q[1] + th * (q[2] + th * q[3])));
          for (let i = 0; i < D; i++) xs[i] += c * K[j][i];
        }
        sample(row, row / fs, xs); row++;
      }
      t = tn; x = xn; f = K[6]; h *= fac;
      if (stop(x)) stopped = t;
    }
    return { stopped, failed };
  }

  /** Setup and wheelset objects of a case with one wheelset; its axle load comes from extra gravity, as in the paper. */
  function makeSingle(profiles, o) { const env = setup(profiles, o); env.P.wheelLoad = o.axleLoad / 2; return { env, sets: [makeWheelset(env, 0, o.axleLoad / env.P.mass)] }; }
  /** The wheelsets of a case, whose detail() gives the contact patches behind a recorded row. */
  const wheelsets = (profiles, o) => (o.vehicle ? makeVehicle : makeSingle)(profiles, o).sets;

  function simulate(profiles, o, onChunk) {
    const { env, sets: [ws] } = makeSingle(profiles, o), { geo, track, V } = env, fs = o.fs || 200, z0 = staticHeight(geo, o.axleLoad / 2, env.P.contact);
    const T = track.length / V, total = Math.floor(T * fs + 1e-9) + 1, nc = CHANNELS.length, chunk = Math.max(20, Math.round(fs / 4));
    const buf = new Float64Array(chunk * nc);
    let nb = 0, spin = 0, wPrev = null;
    const flush = info => { onChunk(buf.slice(0, nb * nc), Object.assign({ total, fs, z0 }, info)); nb = 0; };
    const [zs, phis] = o.offset ? restingPose(geo, o.offset, o.axleLoad, env.P.contact) : [z0, 0];
    const start = ws.rolling([o.offset || 0, zs, phis, o.yaw || 0, 0, 0, 0, 0, 0]);
    const end = integrate(ws.rhs, start, T, {
      atol: ATOL, rtol: RTOL, base: [0, start[1], 0, 0, 0, 0, 0, 0, start[8]], fs, total, stop: x => Math.max(Math.abs(x[0]), Math.abs(x[3])) > DERAIL,
      sample(row, t, x) {
        if (wPrev !== null) spin += 0.5 * (x[8] + wPrev) / fs;
        wPrev = x[8];
        ws.record(buf, nb * nc, t, x, z0, spin);
        if (++nb === chunk) flush({ done: false });
      },
    });
    flush({ done: true, derailed: end.stopped === null ? null : V * end.stopped, failed: end.failed });
  }

  // --------------------------------------------------------- full vehicle
  /**
   * Car body, two bogie frames and four wheelsets (SI units). Stiffness and damping are per
   * side: one spring and one damper of each kind on each side. Every damper is a dashpot in series with a spring (its
   * rubber mounts), the last three "Series" values. The car body runs at constant speed. Bogies and wheelsets have all six
   * directions of motion, so every wheelset rolls freely.
   */
  const VEHICLE = {
    carMass: 32000, bogieMass: 2615, carHeight: 1.80, bogieHeight: 0.60, bogieDistance: 19, axleDistance: 2.56,
    kpx: 31.391e6, kpy: 3.884e6, kpz: 1.22e6, cpx: 15e3, cpy: 2e3, cpz: 4e3,
    ksx: 160e3, ksy: 160e3, ksz: 430e3, springBend: 10.5e3, rollBar: 940e3, rod: 5e6, rodDamping: 25e3,
    csx: 0, csy: 32e3, csz: 20e3, primarySeries: 1e6, secondarySeries: 6e6, yawSeries: 10e6, bumpGap: 0.025, bumpStiffness: 400e3,
    // heights above the rail and half distances between left and right; those of the dampers, rods and springs' heights
    // are not in the open sources and were identified from the published natural frequencies and damping ratios
    primaryHeight: 0.47, springHeight: 1.18, damperHeight: 0.69, bumpHeight: 0.69, rodHeight: 0.60,
    primaryHalf: 1, primaryDamperHalf: 1.13, secondaryHalf: 1, secondaryDamperHalf: 1.26, yawDamperHalf: 1.4,
  };
  // inertias of the nominal bodies [roll, pitch, yaw]; they scale with the mass
  const CAR = [32000, 56800, 1970000, 1970000], BOGIE = [2615, 1722, 1476, 3067], G = 9.81;
  const BODIES = ['car', 'bogie1', 'bogie2'], BODY = ['y', 'z', 'phi', 'theta', 'psi', 'ay', 'az'];
  // state: [x, y, z, roll, pitch, yaw] of the three bodies, their rates, 9 numbers per wheelset, travel of the dashpots, and
  // distance and speed of each wheelset along the track, relative to a point that moves at constant speed
  const WS0 = 36, wsAt = w => WS0 + 9 * w, STATES = WS0 + 36;
  const BODY_CHANNELS = [].concat(...BODIES.map(b => BODY.map(c => b + '_' + c)));

  function makeVehicle(profiles, o) {
    const env = setup(profiles, o), { geo, track, V, r0 } = env, q = { ...VEHICLE };
    for (const k in q) if (o[k] !== undefined) q[k] = o[k];
    const ls = q.bogieDistance / 2, la = q.axleDistance / 2, s0 = -(ls + la); // leading wheelset starts at 0
    const scale = (I, m) => I.slice(1).map(v => v * m / I[0]);
    const bodies = [
      { m: q.carMass, I: scale(CAR, q.carMass), x: 0, h: q.carHeight },
      { m: q.bogieMass, I: scale(BOGIE, q.bogieMass), x: ls, h: q.bogieHeight },
      { m: q.bogieMass, I: scale(BOGIE, q.bogieMass), x: -ls, h: q.bogieHeight }];
    const wx = [ls + la, ls - la, -ls + la, -ls - la];
    const fSec = q.carMass * G / 4, fPrim = (q.bogieMass * G + 2 * fSec) / 4, load = env.P.mass * G + 2 * fPrim; // per axle
    env.P.wheelLoad = load / 2;
    const z0 = staticHeight(geo, load / 2, env.P.contact), sets = wx.map(x => makeWheelset(env, s0 + x, G));
    /*
     * Suspension elements between body a (upper) and b (lower). Each acts at one point in space, halfway between its two
     * ends, so that its forces on the two bodies cancel in force and in moment; k, c: per direction of body a.
     */
    const NONE = [0, 0, 0], links = [], tall = i => i < 3 ? bodies[i].h : -z0;
    let extra = 0;
    /** Element at `half` metres to one side; e: {k, c, pre, bend, turn, gap, stop} or a damper {dir, c1, k1}. */
    const link = (a, xa, b, xb, side, half, height, e) => links.push({ a, b, pa: [xa, side * half, tall(a) - height], pb: [xb, side * half, tall(b) - height], k: NONE, c: NONE, pre: 0, bend: 0, turn: 0, ...e, state: e.c1 > 0 ? STATES + extra++ : -1 });
    const damper = (dir, c1, k1) => ({ dir, c1, k1 });
    for (const [b, sg] of [[1, 1], [2, -1]]) {
      const between = (side, half, height, e) => link(0, sg * ls, b, 0, side, half, height, e);
      for (const side of [1, -1]) {
        between(side, q.secondaryHalf, q.springHeight, { k: [q.ksx, q.ksy, q.ksz], pre: fSec, bend: q.springBend });
        between(side, q.secondaryDamperHalf, q.damperHeight, damper(2, q.csz, q.secondarySeries));
        between(side, 0, q.damperHeight, damper(1, q.csy, q.secondarySeries));
        between(side, q.yawDamperHalf, q.rodHeight, damper(0, q.csx, q.yawSeries));
      }
      between(0, 0, q.rodHeight, { k: [q.rod, 0, 0], c: [q.rodDamping, 0, 0], turn: q.rollBar }); // traction rod and anti-roll bar
      between(0, 0, q.bumpHeight, { gap: q.bumpGap, stop: q.bumpStiffness });
    }
    for (let w = 0; w < 4; w++) {
      const b = w < 2 ? 1 : 2, x = wx[w] - bodies[b].x;
      for (const side of [1, -1]) {
        link(b, x, 3 + w, 0, side, q.primaryHalf, q.primaryHeight, { k: [q.kpx, q.kpy, q.kpz], c: [q.cpx, q.cpy, 0], pre: fPrim });
        link(b, x, 3 + w, 0, side, q.primaryDamperHalf, q.primaryHeight, damper(2, q.cpz, q.primarySeries));
      }
    }

    // centreline: grid nodes plus the exact local arc in between
    const ds = 0.25, before = -s0 + 5, line = centreline(track, before, 10, ds);
    const frame = s => {
      const i = Math.min(Math.max(Math.floor((s + before) / ds), 0), line.s.length - 1), d = s - line.s[i];
      const k0 = line.s[i] < 0 ? 0 : track.curvature(line.s[i]), k = s < 0 ? 0 : track.curvature(s);
      const H = line.H[i] - 0.5 * (k0 + k) * d, m = line.H[i] - (3 * k0 + k) * d / 8; // heading here and at mid-step
      return [line.X[i] + Math.cos(m) * d, line.Y[i] + Math.sin(m) * d, H, -V * k, Math.cos(H), Math.sin(H)];
    };
    const roll = STATES + extra, N = roll + 8, at = i => i < 3 ? bodies[i].x : wx[i - 3];
    const pose = (i, x) => { // [x, y, z, roll, pitch, yaw, and their rates]
      if (i < 3) return [...x.slice(6 * i, 6 * i + 6), ...x.slice(18 + 6 * i, 24 + 6 * i)];
      const w = wsAt(i - 3), a = roll + 2 * (i - 3); return [x[a], x[w], x[w + 1], x[w + 2], 0, x[w + 3], x[a + 1], x[w + 4], x[w + 5], x[w + 6], 0, x[w + 7]];
    };

    function rhs(t, x) {
      const B = [], F = [], M = [], dx = new Array(N);
      for (let i = 0; i < 7; i++) {
        const p = pose(i, x), fr = frame(s0 + at(i) + V * t);
        B.push({ p, fr, c: Math.cos(p[3]), s: Math.sin(p[3]), wz: p[11] + fr[3] }); F.push([0, 0, 0]); M.push([0, 0, 0]);
      }
      /** An attachment point: its arm from the mass centre in the body's own track frame, and its place and velocity on the ground plan. */
      const point = (b, p) => { // finite roll, then small pitch and yaw
        const { p: [x0, y, z, , th, ps, vx, vy, vz, wx, wy], fr: [X, Y, , turn, c, sn], wz } = b, ry = p[1] * b.c - p[2] * b.s, rz = p[1] * b.s + p[2] * b.c;
        const ax = p[0] - ps * ry + th * rz, ay = ry + ps * p[0], az = rz - th * p[0], px = x0 + ax, py = y + ay;
        const ux = V + vx - turn * y - wz * ay + wy * az, uy = vy + turn * x0 + wz * ax - wx * az, uz = vz + wx * ay - wy * ax;
        return [X + c * px - sn * py, Y + sn * px + c * py, z + az, c * ux - sn * uy, sn * ux + c * uy, uz];
      };
      /** The components of a vector of body b's track frame along the body's own axes, and back. */
      const into = ({ c, s, p: [, , , , th, ps] }, [vx, vy, vz]) => { const a = vx + ps * vy - th * vz, b = vy - ps * vx, d = vz + th * vx; return [a, b * c + d * s, d * c - b * s]; };
      const from = ({ c, s, p: [, , , , th, ps] }, [vx, vy, vz]) => { const b = vy * c - vz * s, d = vy * s + vz * c; return [vx - ps * b + th * d, b + ps * vx, d - th * vx]; };
      for (const e of links) {
        const a = B[e.a], b = B[e.b], A = point(a, e.pa), Q = point(b, e.pb), [, , , , c, sn] = a.fr;
        const gx = Q[0] - A[0], gy = Q[1] - A[1], hx = Q[3] - A[3], hy = Q[4] - A[4];
        const d = [c * gx + sn * gy, c * gy - sn * gx, Q[2] - A[2]], [, , , , , , , , , wx, wy] = a.p, wz = a.wz;
        // rate of the offset as seen by body a: turning together does not stretch anything
        const v = [c * hx + sn * hy - (wy * d[2] - wz * d[1]), c * hy - sn * hx - (wz * d[0] - wx * d[2]), Q[5] - A[5] - (wx * d[1] - wy * d[0])];
        const u = into(a, d), r = into(a, v), f = [0, 0, e.pre];
        for (let k = 0; k < 3; k++) f[k] -= e.k[k] * u[k] + e.c[k] * r[k];
        if (e.stop && Math.abs(u[1]) > e.gap) f[1] -= e.stop * (u[1] - Math.sign(u[1]) * e.gap);
        if (e.state >= 0) { const fd = e.k1 * (u[e.dir] - x[e.state]); f[e.dir] -= fd; dx[e.state] = fd / e.c1; } // x[e.state]: travel of the dashpot
        const [fx, fy, fz] = from(a, f); // on b, in a's track frame
        const dh = b.fr[2] - a.fr[2], cb = Math.cos(dh), sb = Math.sin(dh), arm = (body, P, sg) => { // from the mass centre to the middle of the element
          const [X, Y, , , ch, sh] = body.fr, mx = (A[0] + Q[0]) / 2 - X, my = (A[1] + Q[1]) / 2 - Y; return [ch * mx + sh * my - body.p[0], ch * my - sh * mx - body.p[1], (A[2] + Q[2]) / 2 - body.p[2]];
        };
        add(e.a, arm(a), -fx, -fy, -fz); add(e.b, arm(b), cb * fx + sb * fy, cb * fy - sb * fx, fz);
        if (e.bend || e.turn) { // couples from the bending of the spring and from the anti-roll bar
          const mx = -(e.bend + e.turn) * (b.p[3] - a.p[3]), my = -e.bend * (b.p[4] - a.p[4]);
          M[e.a][0] -= mx; M[e.a][1] -= my; M[e.b][0] += mx; M[e.b][1] += my;
        }
      }
      function add(i, p, fx, fy, fz) {
        F[i][0] += fx; F[i][1] += fy; F[i][2] += fz;
        M[i][0] += p[1] * fz - p[2] * fy; M[i][1] += p[2] * fx - p[0] * fz; M[i][2] += p[0] * fy - p[1] * fx;
      }
      for (let i = 0; i < 3; i++) {
        const b = bodies[i], s = s0 + b.x + V * t, a = 6 * i, r = 18 + a, k = s < 0 ? 0 : track.curvature(s), { c, s: sn } = B[i];
        const my = (M[i][1] * c + M[i][2] * sn) / b.I[1], mz = (M[i][2] * c - M[i][1] * sn) / b.I[2]; // about the body's own axes
        for (let j = 0; j < 6; j++) dx[a + j] = x[r + j];
        dx[r] = F[i][0] / b.m; dx[r + 1] = F[i][1] / b.m + V * V * k; dx[r + 2] = F[i][2] / b.m + G;
        dx[r + 3] = M[i][0] / b.I[0]; dx[r + 4] = my * c - mz * sn; dx[r + 5] = my * sn + mz * c + V * V * (s < 0 ? 0 : track.dcurvature(s));
      }
      dx[0] = dx[18] = 0; // the car body is held at constant speed, as by its couplers
      for (let w = 0; w < 4; w++) {
        const a = wsAt(w), b = roll + 2 * w, d = sets[w].rhs(t, x.slice(a, a + 9), F[3 + w], M[3 + w], x[b + 1]);
        for (let j = 0; j < 9; j++) dx[a + j] = d[j];
        dx[b] = x[b + 1]; dx[b + 1] = d[9];
      }
      return dx;
    }

    function initial() { // the whole vehicle shifted sideways by o.offset, resting on the rails
      const x = new Array(N).fill(0), off = o.offset || 0, [z, phi] = off ? restingPose(geo, off, load, env.P.contact) : [z0, 0];
      bodies.forEach((b, i) => { x[6 * i + 1] = off; x[6 * i + 2] = -b.h; });
      const start = sets[0].rolling([off, z, phi, 0, 0, 0, 0, 0, 0]);
      for (let w = 0; w < 4; w++) start.forEach((v, k) => { x[wsAt(w) + k] = v; });
      return x;
    }
    return { rhs, initial, frame, bodies, sets, wheelset: env.P, z0, load, track, V, wx, s0, r0, geo, roll };
  }

  /** Full vehicle run. onChunk({ws: [4 row blocks of CHANNELS], body: rows of BODY_CHANNELS}, info). */
  function simulateVehicle(profiles, o, onChunk) {
    const v = makeVehicle(profiles, o), { V, z0 } = v, fs = o.fs || 200;
    const T = v.track.length / V, total = Math.floor(T * fs + 1e-9) + 1, nc = CHANNELS.length, nbody = BODY_CHANNELS.length, chunk = Math.max(20, Math.round(fs / 4));
    const ws = [0, 1, 2, 3].map(() => new Float64Array(chunk * nc)), body = new Float64Array(chunk * nbody), spin = [0, 0, 0, 0], last = [];
    let nb = 0;
    const flush = info => { onChunk({ ws: ws.map(b => b.slice(0, nb * nc)), body: body.slice(0, nb * nbody) }, Object.assign({ total, fs, z0 }, info)); nb = 0; };
    const x0 = v.initial(), base = new Array(x0.length).fill(0), centre = w => v.s0 + v.wx[w];
    const shift = (x, w, t) => { const a = wsAt(w), c = v.track.cant(centre(w) + V * t); return x[a] * Math.cos(c) + x[a + 1] * Math.sin(c); }; // along the plane of the rails
    v.bodies.forEach((b, i) => { base[6 * i + 2] = -b.h; });
    for (let w = 0; w < 4; w++) for (const k of [1, 8]) base[wsAt(w) + k] = x0[wsAt(w) + k]; // height and spin
    let now = 0; const rhs = (t, x) => { now = t; return v.rhs(t, x); };
    const end = integrate(rhs, x0, T, {
      atol: new Array(x0.length).fill(1e-6), rtol: 1e-5, base, fs, total,
      stop: x => [0, 1, 2, 3].some(w => Math.abs(shift(x, w, now)) > 0.03),
      sample(row, t, x) {
        for (let w = 0; w < 4; w++) {
          const xs = x.slice(wsAt(w), wsAt(w) + 9); xs[8] += x[v.roll + 2 * w + 1] / v.r0; // spin that gives the same slip at speed V
          if (row) spin[w] += 0.5 * (xs[8] + last[w]) / fs;
          last[w] = xs[8]; v.sets[w].record(ws[w], nb * nc, t, xs, z0, spin[w], x[v.roll + 2 * w]);
        }
        const d = v.rhs(t, x);
        v.bodies.forEach((b, i) => { // position relative to the plane of the rails; acceleration as a sensor fixed to the body measures it
          const s = v.s0 + b.x + V * t, a = 6 * i, r = 18 + a, cant = v.track.cant(s), c = Math.cos(cant), sn = Math.sin(cant), cb = Math.cos(x[a + 3]), sb = Math.sin(x[a + 3]);
          const fy = d[r + 1] - V * V * (s < 0 ? 0 : v.track.curvature(s)), fz = d[r + 2] - G;
          body.set([x[a + 1] * c + x[a + 2] * sn, x[a + 2] * c - x[a + 1] * sn + b.h, x[a + 3] - cant, x[a + 4], x[a + 5], fy * cb + fz * sb, fz * cb - fy * sb + G], nb * nbody + BODY.length * i);
        });
        if (++nb === chunk) flush({ done: false });
      },
    });
    flush({ done: true, derailed: end.stopped === null ? null : V * end.stopped, failed: end.failed });
  }

  /**
   * Key figures of a finished run. "End" values are means over the last fifth of
   * the ride. Y/Q uses a 2 m sliding mean, the usual way to judge it.
   */
  function summarise(rows, n, info, speed) {
    const nc = CHANNELS.length, ix = c => CHANNELS.indexOf(c), from = Math.floor(n * 0.8), out = {};
    const end = f => { let s = 0, m = 0; for (let i = from; i < n; i++) { const v = f(i * nc); if (Number.isFinite(v)) { s += v; m++; } } return m ? s / m : NaN; };
    const at = c => { const k = ix(c); return o => rows[o + k]; };
    const both = (c, side) => { const a = ix(c + '_' + side + '1'), b = ix(c + '_' + side + '2'); return o => (rows[o + a] || 0) + (rows[o + b] || 0); };
    const y = at('y'), psi = at('psi');
    out.yEnd = end(y); out.psiEnd = end(psi); out.yMax = 0; out.psiMax = 0;
    for (let i = 0; i < n; i++) { out.yMax = Math.max(out.yMax, Math.abs(y(i * nc))); out.psiMax = Math.max(out.psiMax, Math.abs(psi(i * nc))); }
    // size of the remaining oscillation (rms about the mean)
    out.yRms = Math.sqrt(end(o => (y(o) - out.yEnd) ** 2));
    const win = Math.max(1, Math.round(2 / speed * info.fs));
    for (const side of ['L', 'R']) {
      const Y = both('Fy', side), Q = both('Fz', side), T = both('Tg', side);
      let sum = 0, best = 0; const q = [];
      for (let i = 0; i < n; i++) {
        const o = i * nc, v = Q(o) > 2000 ? Math.abs(Y(o)) / Q(o) : 0;
        q.push(v); sum += v; if (i >= win) sum -= q[i - win];
        if (i >= win - 1) best = Math.max(best, sum / win);
      }
      out['yq' + side] = best; out['angle' + side] = end(at('delta_' + side + '1')); out['wear' + side] = end(T);
    }
    out.yqMax = Math.max(out.yqL, out.yqR); out.wear = out.wearL + out.wearR; out.sumYMax = 0;
    const left = both('Fy', 'L'), right = both('Fy', 'R'), sums = []; let run = 0;
    for (let i = 0; i < n; i++) { const o = i * nc, v = left(o) + right(o); sums.push(v); run += v; if (i >= win) run -= sums[i - win]; if (i >= win - 1) out.sumYMax = Math.max(out.sumYMax, Math.abs(run) / win); }
    out.angleMax = Math.max(Math.abs(out.angleL), Math.abs(out.angleR));
    out.stopped = info.derailed !== null ? info.derailed : info.failed ? (n - 1) / info.fs * speed : null;
    return out;
  }

  /** Key figures of a vehicle run: end means of the leading wheelset, largest values over all four. */
  function summariseVehicle(ws, body, n, info, speed) {
    const each = ws.map(rows => summarise(rows, n, info, speed)), out = { ...each[0] }, nb = BODY_CHANNELS.length, from = Math.floor(n * 0.8);
    for (const k of ['yMax', 'psiMax', 'yRms', 'yqL', 'yqR', 'yqMax', 'sumYMax', 'angleMax']) out[k] = Math.max(...each.map(e => e[k]));
    out.wear = each.reduce((a, e) => a + e.wear, 0);
    const col = c => { const k = BODY_CHANNELS.indexOf(c); return i => body[i * nb + k]; };
    const ay = col('car_ay'), az = col('car_az'), y = col('car_y'); let mean = 0, sq = 0, vert = 0; out.carAyMax = out.carYMax = 0;
    for (let i = 0; i < n; i++) { out.carAyMax = Math.max(out.carAyMax, Math.abs(ay(i))); out.carYMax = Math.max(out.carYMax, Math.abs(y(i))); vert += az(i) ** 2 / n; }
    for (let i = from; i < n; i++) mean += ay(i) / (n - from);
    for (let i = from; i < n; i++) sq += (ay(i) - mean) ** 2 / (n - from);
    out.carAyRms = Math.sqrt(sq); out.carAzRms = Math.sqrt(vert);
    return out;
  }

  /** Run a case (one wheelset, or the vehicle with `o.vehicle`) and return only its key figures. */
  function simulateSummary(profiles, o) {
    const join = parts => { const all = new Float64Array(parts.reduce((s, r) => s + r.length, 0)); let k = 0; for (const r of parts) { all.set(r, k); k += r.length; } return all; };
    let last = null;
    if (o.vehicle) {
      const ws = [[], [], [], []], body = [];
      simulateVehicle(profiles, o, (r, info) => { r.ws.forEach((q, i) => ws[i].push(q)); body.push(r.body); last = info; });
      const rows = ws.map(join); return summariseVehicle(rows, join(body), rows[0].length / CHANNELS.length, last, o.speed);
    }
    const parts = [];
    simulate(profiles, o, (r, info) => { parts.push(r); last = info; });
    const rows = join(parts); return summarise(rows, rows.length / CHANNELS.length, last, o.speed);
  }

  const api = { stripLoads, creep, stripState: { SX, SY, SP, pos, wide, load, half, sg, sc: sc_, ss, su, st: st_, ct: sct }, STRIP, WS0, STATES, wsAt, integrate, patchField, stripRuns, wheelsets, simulate, simulateVehicle, makeVehicle, simulateSummary, summariseVehicle, VEHICLE, BODIES, BODY, BODY_CHANNELS, makeWheelset, setup, restingPose, staticHeight, summarise, makeTrack, centreline, makeGeometry, findPatches, fastsim, hertz, interp, irregularityTable, CHANNELS, BASE, PATCH, SLOTS, WHEELSET };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.RailSim = api;
})(typeof self !== 'undefined' ? self : this);
