/* Wheelset-on-track simulator for the browser.
 *
 * A JavaScript port of railsim/ (contact.py, hertz.py, creep.py, model.py,
 * track.py, irregularity.py). Same equations, same profiles, same Dormand-Prince
 * integrator and tolerances. tests/web/compare.js checks it against the Python
 * results. Track frame: x running direction, y right, z down. SI units.
 */
(function (root) {
  'use strict';

  // ------------------------------------------------------------ constants
  const G_SHEAR = 210e9 / (2 * (1 + 0.28));
  const E_STAR = 210e9 / (2 * (1 - 0.28 * 0.28));
  // wheelset and contact-model parameters, overridable per run
  const WHEELSET = { mass: 1813, Ixx: 1120, Iyy: 112, Izz: 1120, damping: 5e4, kalker: 1, grid: 12 };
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
  const KALKER = [ // a/b, C11, C22, C23 (nu = 0.25)
    [0.1, 3.31, 2.52, 0.473], [0.2, 3.37, 2.63, 0.603], [0.3, 3.44, 2.75, 0.715],
    [0.4, 3.53, 2.88, 0.823], [0.5, 3.62, 3.01, 0.929], [0.6, 3.72, 3.14, 1.03],
    [0.7, 3.81, 3.28, 1.14], [0.8, 3.91, 3.41, 1.25], [0.9, 4.01, 3.54, 1.36],
    [1, 4.12, 3.67, 1.47], [1 / 0.9, 4.22, 3.81, 1.57], [1 / 0.8, 4.36, 3.99, 1.75],
    [1 / 0.7, 4.54, 4.21, 1.98], [1 / 0.6, 4.78, 4.49, 2.27], [1 / 0.5, 5.10, 4.85, 2.68],
    [1 / 0.4, 5.57, 5.36, 3.29], [1 / 0.3, 6.34, 6.18, 4.36], [1 / 0.2, 7.78, 7.69, 6.57],
    [1 / 0.1, 11.7, 11.6, 14.6]];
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

  /** Pressure and shear stress inside one patch on an n x n grid, for drawing. Same steps as fastsim. */
  function fastsimField(a, b, nux, nuy, phi, N, mu, n, factor) {
    const lg = Math.log(a / b), G = G_SHEAR * (factor || 1);
    const c11 = interp(lg, KT[0], KT[1]), c22 = interp(lg, KT[0], KT[2]), c23 = interp(lg, KT[0], KT[3]);
    const L1 = 8 * a / (3 * c11 * G), L2 = 8 * a / (3 * c22 * G), L3 = Math.PI * a * Math.sqrt(a / b) / (4 * c23 * G);
    const pmax = 2 * N / (Math.PI * a * b), cells = []; let slipping = 0;
    for (let j = 0; j < n; j++) {
      const eta = (j + 0.5) / n * 2 - 1, y = b * eta, ay = a * Math.sqrt(1 - eta * eta), dx = 2 * ay / n, ux = nux / L1 - phi * y / L3;
      let px = 0.5 * ux * dx, py = 0.5 * (nuy / L2 + phi * (ay + 0.5 * dx) / L3) * dx;
      for (let i = 0; i < n; i++) {
        const x = ay - (i + 0.5) * dx, r = Math.max(1 - (x / a) ** 2 - eta * eta, 0), g = mu * pmax * r;
        px -= ux * dx; py -= (nuy / L2 + phi * x / L3) * dx;
        const p = Math.hypot(px, py), slip = p > g;
        if (slip) { const s = g / Math.max(p, 1e-300); px *= s; py *= s; slipping += dx; }
        // FASTSIM limits shear with a parabolic pressure; `hertz` is the true elliptic pressure
        cells.push({ x, y, dx, dy: 2 * b / n, px, py, bound: g, hertz: 0.75 * pmax * Math.sqrt(r), slip });
      }
    }
    return { cells, slipShare: slipping * 2 * b / n / (Math.PI * a * b) };
  }

  // --------------------------------------------------------------- contact
  const BINS = 4096;
  function makeGeometry(d) {
    const g = { a0: d.a0, y0: d.y0 };
    for (const k of ['wheel_u', 'wheel_r', 'wheel_slope', 'rail_u', 'rail_h', 'rail_angle'])
      g[k] = Float64Array.from(d[k]);
    g.rail_cos = g.rail_angle.map(Math.cos);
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

  const STRIDE = 8, BLOCK = 32, NEAR = 1.5e-5;
  const OVER = new Float64Array(1 << 14), RAILU = new Float64Array(1 << 14); // scan results
  /** Contact patches of one wheel (side +1 right, -1 left), largest force first. */
  function findPatches(geo, side, y, z, phi, railDy, railDz) {
    const wu = geo.wheel_u, wr = geo.wheel_r, ru = geo.rail_u, rh = geo.rail_h, ra = geo.rail_angle, rc = geo.rail_cos;
    const c = Math.cos(phi), s = Math.sin(phi), n = wu.length, m = ru.length;
    const patches = [], zc = z - railDz, yc = side * (y - railDy) - geo.y0, sc = side * s;
    const bins = geo.bins, binScale = geo.binScale;
    let uAt = 0, cosAt = 0; // rail coordinate and cos(rail angle) of the last gapAt point
    const gapAt = i => { // vertical overlap at wheel point i, > 0 where the bodies overlap
      const a = geo.a0 + wu[i], u = yc + a * c - side * wr[i] * s;
      if (u <= ru[0] || u >= ru[m - 1]) return -1;
      let j = bins[(u - ru[0]) * binScale | 0];
      while (j < m - 2 && ru[j + 1] < u) j++;
      const f = (u - ru[j]) / (ru[j + 1] - ru[j]);
      uAt = u; cosAt = rc[j] + (rc[j + 1] - rc[j]) * f;
      return rh[j] + (rh[j + 1] - rh[j]) * f + zc + a * sc + wr[i] * c;
    };
    const penAt = i => { const g = gapAt(i); return g === -1 ? -1 : g * cosAt; };
    // Coarse scan first. Between two points STRIDE apart (0.5 mm of profile) the
    // overlap can exceed its end values by curvature only: at most 0.007 mm for
    // these profiles, and 16 times that for BLOCK = 4 STRIDE. Intervals further
    // apart than NEAR (twice the bound) cannot touch and are skipped.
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
      if (near(g0, g1, 16 * NEAR)) {
        let h0 = g0;
        for (let k0 = i0; k0 < i1; k0 += STRIDE) {
          const k1 = Math.min(k0 + STRIDE, i1), h1 = k1 === i1 ? g1 : gapAt(k1);
          if (near(h0, h1, NEAR)) scan(k0, k1); else close(k0 - 1);
          h0 = h1;
        }
      } else close(i0 - 1);
      g0 = g1;
    }
    close(n - 2);
    return patches.sort((p, q) => q.N - p.N);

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
        ry: side * (geo.a0 + uw) * c - rr * s,   // contact point from the wheelset centre
        rz: side * (geo.a0 + uw) * s + rr * c,
        ny: t / len, nz: -1 / len,               // unit normal, rail -> wheel
      };
    }
  }

  function staticHeight(geo, load) {
    let touch = Infinity;
    const n = geo.wheel_u.length;
    for (let i = 0; i < n; i++) {
      const u = geo.a0 + geo.wheel_u[i] - geo.y0;
      if (u > geo.rail_u[0] && u < geo.rail_u[geo.rail_u.length - 1])
        touch = Math.min(touch, -interp(u, geo.rail_u, geo.rail_h) - geo.wheel_r[i]);
    }
    let lo = touch, hi = touch + 2e-3;
    for (let k = 0; k < 60; k++) {
      const mid = 0.5 * (lo + hi);
      let N = 0;
      for (const p of findPatches(geo, 1, 0, mid, 0, 0, 0)) N += p.N;
      if (N < load) lo = mid; else hi = mid;
    }
    return 0.5 * (lo + hi);
  }

  /** Height and roll at which an off-centre wheelset rests on its normal forces. */
  function restingPose(geo, y, load, steps) {
    const n = steps || 40;
    const net = (z, phi) => { // upward force and roll moment
      let up = 0, Mx = 0;
      for (const side of [1, -1]) for (const p of findPatches(geo, side, y, z, phi, 0, 0)) {
        up -= p.N * p.nz; Mx += p.N * (p.ry * p.nz - p.rz * p.ny);
      }
      return [up, Mx];
    };
    const zc = staticHeight(geo, load / 2);
    const settle = phi => {
      let lo = zc - 0.03, hi = zc + 0.003;
      for (let i = 0; i < n; i++) { const m = (lo + hi) / 2; if (net(m, phi)[0] < load) lo = m; else hi = m; }
      return (lo + hi) / 2;
    };
    let a = -0.02, b = 0.02;
    for (let i = 0; i < n; i++) { const m = (a + b) / 2; if (net(settle(m), m)[1] > 0) a = m; else b = m; }
    const phi = (a + b) / 2;
    return [settle(phi), phi];
  }

  // ----------------------------------------------------------------- track
  /** Curvature as a piecewise-linear function of distance (positive = left). */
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
    return {
      length: s[s.length - 1], knots: s,
      curvature: x => interp(x, s, kap),
      dcurvature: x => {
        for (let i = 1; i < s.length; i++) if (x > s[i - 1] && x < s[i]) return (kap[i] - kap[i - 1]) / (s[i] - s[i - 1]);
        return 0;
      },
    };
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
  /** ERRI B176 rail displacements [dyL, dzL, dyR, dzR] tabulated every `ds` metres. */
  function irregularityTable(level, seed, length, ds) {
    const [Aa, Av] = ERRI[level], Wc = 0.8246, Wr = 0.0206, Ws = 0.4380, half = 0.75;
    const n = 400, W0 = 2 * Math.PI / 70, dW = (2 * Math.PI / 3 - W0) / (n - 1), rnd = mulberry(seed);
    const waves = [Aa, Av, Av, Aa].map((A, q) => Array.from({ length: n }, (_, i) => {
      const w = W0 + i * dW, w2 = w * w;
      let S = A * Wc * Wc / ((w2 + Wr * Wr) * (w2 + Wc * Wc));
      if (q > 1) S *= w2 / (w2 + Ws * Ws) / (half * half); // cross level, gauge
      return [w, Math.sqrt(2 * S * dW) * (q > 1 ? half : 1), rnd() * 2 * Math.PI];
    }));
    const m = Math.ceil(length / ds) + 2, tab = new Float64Array(4 * m);
    for (let i = 0; i < m; i++) {
      const s = i * ds, fade = Math.min(s / 20, 1);
      const [al, ve, cr, ga] = waves.map(ws => { let v = 0; for (const [w, a, p] of ws) v += a * Math.cos(w * s + p); return v * fade; });
      tab.set([al - ga / 2, ve - cr / 2, al + ga / 2, ve + cr / 2], 4 * i);
    }
    return { tab, ds };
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
  const ATOL = [1e-8, 1e-9, 1e-8, 1e-8, 1e-6, 1e-6, 1e-6, 1e-6, 1e-5];
  const RTOL = 1e-6, MAX_STEP = 2e-3;

  /** Output channels per time sample; per-patch channels repeat for L1 L2 R1 R2. */
  const BASE = ['t', 's', 'y', 'z', 'phi', 'psi', 'vy', 'vpsi', 'spin', 'dyL', 'dzL', 'dyR', 'dzR'];
  const PATCH = ['N', 'delta', 'Fx', 'Fy', 'Fz', 'a', 'b', 'ry', 'rz', 'uw', 'ur', 'Tg', 'nux', 'nuy', 'sp'];
  const SLOTS = ['L1', 'L2', 'R1', 'R2'];
  const CHANNELS = BASE.concat(...SLOTS.map(k => PATCH.map(c => c + '_' + k)));

  /**
   * Run one case. o: shape, radius, tangent, transition, curve, speed [m/s], mu,
   * axleLoad [N], offset [m, initial lateral shift], irregularity
   * ('none' | 'low' | 'high'), seed, fs [output Hz]. Optional: yaw [rad, initial],
   * gaugeWidening [m, over 1435 mm], and any key of WHEELSET.
   * onChunk(Float64Array rows, info) receives rows of CHANNELS as they are computed.
   */
  const patchChannels = p => [p.N, p.delta, -p.fx, -p.fy, -p.fz, p.a, p.b, p.ry, p.rz, p.uw, p.ur, p.Tg, p.nux, p.nuy, p.sp];

  /** What every model needs: profiles, track, rail displacements, wheelset parameters. */
  function setup(profiles, o) {
    const geo = makeGeometry(profiles), track = makeTrack(o), P = { ...WHEELSET };
    for (const k in P) if (o[k] !== undefined) P[k] = o[k];
    geo.y0 += (o.gaugeWidening || 0) / 2;
    const irr = o.irregularityTable || (o.irregularity && o.irregularity !== 'none'
      ? irregularityTable(o.irregularity, o.seed || 1, track.length, 0.05) : null);
    const NONE = [0, 0, 0, 0];
    const railShift = s => {
      if (!irr || s <= 0) return NONE;
      const q = s / irr.ds, i = Math.min(Math.floor(q), irr.tab.length / 4 - 2), f = Math.min(q - i, 1);
      return [0, 1, 2, 3].map(k => irr.tab[4 * i + k] * (1 - f) + irr.tab[4 * i + 4 + k] * f);
    };
    return { geo, track, P, V: o.speed, mu: o.mu, railShift, r0: interp(0, geo.wheel_u, geo.wheel_r) };
  }

  /** One wheelset, `x0` metres along the track at t = 0, under vertical gravity `grav`. */
  function makeWheelset({ geo, track, P, V, mu, railShift }, x0, grav) {
    function contact(t, x) {
      const [y, z, phi, psi, vy, vz, vphi, vpsi, w] = x, s = V * t + x0, kap = track.curvature(s), d = railShift(s);
      const cphi = Math.cos(phi);
      const ex = -Math.sin(psi) * cphi, ey = Math.cos(psi) * cphi, ez = Math.sin(phi); // axle direction
      const Ox = vphi + w * ex, Oy = w * ey, Oz = w * ez + vpsi - V * kap;
      const out = [];
      for (const side of [1, -1]) {
        const q = side > 0 ? 2 : 0;
        for (const p of findPatches(geo, side, y, z, phi, d[q], d[q + 1])) {
          const vx = V * (1 + kap * y) + Oy * p.rz - Oz * p.ry;
          const vY = vy - Ox * p.rz, vZ = vz + Ox * p.ry;
          // contact frame: n = into the rail, ty = n x ex
          const ny = -p.ny, nz = -p.nz, ty = nz, tz = -ny;
          const nux = vx / V, nuy = (vY * ty + vZ * tz) / V, sp = (Oy * ny + Oz * nz) / V;
          p.N = Math.max(p.N + P.damping * (vY * ny + vZ * nz), 0);
          const [Fx, Fy, Mz] = fastsim(p.a, p.b, nux, nuy, sp, p.N, mu, P.grid, P.kalker);
          p.fx = Fx; p.fy = p.N * p.ny + Fy * ty; p.fz = p.N * p.nz + Fy * tz; // on the wheel
          p.my = Mz * ny; p.mz = Mz * nz;
          p.nux = nux; p.nuy = nuy; p.sp = sp;
          p.Tg = Math.abs(Fx * nux) + Math.abs(Fy * nuy) + Math.abs(Mz * sp);
          out.push(p);
        }
      }
      out.axle = [ex, ey, ez]; out.kap = kap;
      return out;
    }

    /** State derivative; F, M: suspension force and moment (they do not spin the axle). */
    function rhs(t, x, F, M) {
      const c = contact(t, x), w = x[8], s = V * t + x0;
      let Fy = 0, Fz = 0, Mx = 0, My = 0, Mz = 0;
      for (const p of c) {
        Fy += p.fy; Fz += p.fz;
        Mx += p.ry * p.fz - p.rz * p.fy;
        My += p.rz * p.fx + p.my;
        Mz += -p.ry * p.fx + p.mz;
      }
      const [ex, ey, ez] = c.axle, drive = Mx * ex + My * ey + Mz * ez;
      if (F) { Fy += F[1]; Fz += F[2]; Mx += M[0]; Mz += M[2]; }
      return [x[4], x[5], x[6], x[7],
        Fy / P.mass + V * V * c.kap, Fz / P.mass + grav,
        (Mx + P.Iyy * w * (x[7] - V * c.kap)) / P.Ixx,
        (Mz - P.Iyy * w * x[6]) / P.Izz + V * V * track.dcurvature(s),
        drive / P.Iyy];
    }

    /** Write one output row of CHANNELS at buf[o0]. */
    function record(buf, o0, t, x, z0, spin) {
      const s = V * t + x0, d = railShift(s);
      buf.fill(NaN, o0, o0 + CHANNELS.length);
      buf.set([t, s, x[0], x[1] - z0, x[2], x[3], x[4], x[7], spin, d[0], d[1], d[2], d[3]], o0);
      const cnt = { 1: 0, '-1': 0 };
      for (const p of contact(t, x)) {
        const k = cnt[p.side]++;
        if (k < 2) buf.set(patchChannels(p), o0 + BASE.length + PATCH.length * ((p.side > 0 ? 2 : 0) + k));
      }
    }
    return { contact, rhs, record };
  }

  /** Integrate x' = rhs(t, x) to T. sample(row, t, x) at row / fs; stop(x) ends the run early. */
  function integrate(rhs, x, T, { atol, rtol, fs, total, sample, stop }) {
    const D = x.length;
    let t = 0, f = rhs(0, x), row = 0, stopped = null, failed = false;
    sample(row++, 0, x);
    const rms = (v, sc) => Math.sqrt(v.reduce((q, e, i) => q + (e / sc[i]) ** 2, 0) / D);
    // initial step, as scipy's select_initial_step
    const sc0 = x.map((e, i) => atol[i] + Math.abs(e) * rtol), d0 = rms(x, sc0), d1 = rms(f, sc0);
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
          err += (e * h / (atol[i] + rtol * Math.max(Math.abs(x[i]), Math.abs(xn[i])))) ** 2;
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

  function simulate(profiles, o, onChunk) {
    const env = setup(profiles, o), { geo, track, V, r0 } = env, fs = o.fs || 200;
    const z0 = staticHeight(geo, o.axleLoad / 2), ws = makeWheelset(env, 0, o.axleLoad / env.P.mass);
    const T = track.length / V, total = Math.floor(T * fs + 1e-9) + 1, nc = CHANNELS.length, chunk = Math.max(20, Math.round(fs / 4));
    const buf = new Float64Array(chunk * nc);
    let nb = 0, spin = 0, wPrev = null;
    const flush = info => { onChunk(buf.slice(0, nb * nc), Object.assign({ total, fs, z0 }, info)); nb = 0; };
    const [zs, phis] = o.offset ? restingPose(geo, o.offset, o.axleLoad) : [z0, 0];
    const end = integrate(ws.rhs, [o.offset || 0, zs, phis, o.yaw || 0, 0, 0, 0, 0, -V / r0], T, {
      atol: ATOL, rtol: RTOL, fs, total, stop: x => Math.max(Math.abs(x[0]), Math.abs(x[3])) > DERAIL,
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
  /** Car body, two bogies, four wheelsets; port of railsim/vehicle.py (SI units). */
  const VEHICLE = {
    carMass: 32000, bogieMass: 2615, carHeight: 1.80, bogieHeight: 0.60, springHeight: 0.90,
    bogieDistance: 19, axleDistance: 2.56, primaryHalf: 1, secondaryHalf: 1,
    kpx: 31.39e6, kpy: 3.69e6, kpz: 1.22e6, cpx: 15e3, cpy: 15e3, cpz: 4e3,
    ksx: 160e3, ksy: 160e3, ksz: 430e3, csx: 500e3, csy: 32e3, csz: 20e3,
  };
  // inertias of the nominal bodies [roll, pitch, yaw]; they scale with the mass
  const CAR = [32000, 56800, 1970000, 1970000], BOGIE = [2615, 1722, 1476, 3067], G = 9.81;
  const BODIES = ['car', 'bogie1', 'bogie2'], BODY = ['y', 'z', 'phi', 'theta', 'psi', 'ay', 'az'];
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
    const z0 = staticHeight(geo, load / 2), sets = wx.map(x => makeWheelset(env, s0 + x, G));
    // a point of body i in its own track frame at rest
    const rest = (i, p) => i < 3 ? [bodies[i].x + p[0], p[1], -bodies[i].h + p[2]] : [wx[i - 3] + p[0], p[1], z0 + p[2]];
    const springs = [], link = (a, pa, b, pb, k, c, pre) => { const A = rest(a, pa), B = rest(b, pb); springs.push({ a, pa, b, pb, k, c, pre, r0: B.map((v, i) => v - A[i]) }); };
    for (const [b, sg] of [[1, 1], [2, -1]]) for (const side of [1, -1])
      link(0, [sg * ls, side * q.secondaryHalf, q.carHeight - q.springHeight], b, [0, side * q.secondaryHalf, q.bogieHeight - q.springHeight],
        [q.ksx, q.ksy, q.ksz], [q.csx, q.csy, q.csz], fSec);
    for (let w = 0; w < 4; w++) { const b = w < 2 ? 1 : 2; for (const side of [1, -1])
      link(b, [wx[w] - bodies[b].x, side * q.primaryHalf, q.bogieHeight - r0], 3 + w, [0, side * q.primaryHalf, 0], [q.kpx, q.kpy, q.kpz], [q.cpx, q.cpy, q.cpz], fPrim); }

    // centreline: grid nodes plus the exact local arc in between
    const ds = 0.25, before = -s0 + 5, line = centreline(track, before, 10, ds);
    const frame = s => {
      const i = Math.min(Math.max(Math.floor((s + before) / ds), 0), line.s.length - 1), d = s - line.s[i];
      const k0 = line.s[i] < 0 ? 0 : track.curvature(line.s[i]), k = s < 0 ? 0 : track.curvature(s);
      const H = line.H[i] - 0.5 * (k0 + k) * d, m = line.H[i] - (3 * k0 + k) * d / 8; // heading here and at mid-step
      return [line.X[i] + Math.cos(m) * d, line.Y[i] + Math.sin(m) * d, H];
    };
    const pose = (i, x) => {
      if (i < 3) { const a = 5 * i, b = 15 + a; return [bodies[i].x, x[a], x[a + 1], x[a + 2], x[a + 3], x[a + 4], x[b], x[b + 1], x[b + 2], x[b + 3], x[b + 4]]; }
      const w = 30 + 9 * (i - 3); return [wx[i - 3], x[w], x[w + 1], x[w + 2], 0, x[w + 3], x[w + 4], x[w + 5], x[w + 6], 0, x[w + 7]];
    };

    function rhs(t, x) {
      const poses = [], frames = [], F = [], M = [];
      for (let i = 0; i < 7; i++) {
        poses.push(pose(i, x)); const s = s0 + poses[i][0] + V * t;
        const fr = frame(s), k = s < 0 ? 0 : track.curvature(s); fr.push(-V * k, Math.cos(fr[2]), Math.sin(fr[2])); frames.push(fr);
        F.push([0, 0, 0]); M.push([0, 0, 0]);
      }
      // position and velocity of an attachment point on the ground plan
      const point = (i, p) => {
        const [, y, z, ph, th, ps, vy, vz, wph, wth, wps] = poses[i], [X, Y, , w, c, sn] = frames[i];
        const lx = p[0] - ps * p[1] + th * p[2], ly = y + p[1] + ps * p[0] - ph * p[2], lz = z + p[2] + ph * p[1] - th * p[0];
        const ux = V - w * ly - wps * p[1] + wth * p[2], uy = w * lx + vy + wps * p[0] - wph * p[2], uz = vz + wph * p[1] - wth * p[0];
        return [X + c * lx - sn * ly, Y + sn * lx + c * ly, lz, c * ux - sn * uy, sn * ux + c * uy, uz];
      };
      for (const e of springs) {
        const A = point(e.a, e.pa), B = point(e.b, e.pb), Ha = frames[e.a], Hb = frames[e.b], c = Ha[4], sn = Ha[5], w = Ha[3];
        const gx = B[0] - A[0], gy = B[1] - A[1], hx = B[3] - A[3], hy = B[4] - A[4];
        const rx = c * gx + sn * gy, ry = -sn * gx + c * gy, rz = B[2] - A[2];
        const vx = c * hx + sn * hy, vy = -sn * hx + c * hy, vz = B[5] - A[5];
        const fx = -(e.k[0] * (rx - e.r0[0]) + e.c[0] * vx), fy = -(e.k[1] * (ry - e.r0[1]) + e.c[1] * vy), fz = -(e.k[2] * (rz - e.r0[2]) + e.c[2] * vz) + e.pre;
        const dh = Hb[2] - Ha[2], cb = Math.cos(dh), sb = Math.sin(dh);
        add(e.a, e.pa, -fx, -fy, -fz); add(e.b, e.pb, cb * fx + sb * fy, -sb * fx + cb * fy, fz);
      }
      function add(i, p, fx, fy, fz) {
        F[i][0] += fx; F[i][1] += fy; F[i][2] += fz;
        M[i][0] += p[1] * fz - p[2] * fy; M[i][1] += p[2] * fx - p[0] * fz; M[i][2] += p[0] * fy - p[1] * fx;
      }
      const dx = new Array(66);
      for (let i = 0; i < 3; i++) {
        const b = bodies[i], s = s0 + b.x + V * t, a = 5 * i, k = s < 0 ? 0 : track.curvature(s);
        for (let j = 0; j < 5; j++) dx[a + j] = x[15 + a + j];
        dx[15 + a] = F[i][1] / b.m + V * V * k; dx[16 + a] = F[i][2] / b.m + G;
        dx[17 + a] = M[i][0] / b.I[0]; dx[18 + a] = M[i][1] / b.I[1]; dx[19 + a] = M[i][2] / b.I[2] + V * V * track.dcurvature(s);
      }
      for (let w = 0; w < 4; w++) { const a = 30 + 9 * w, d = sets[w].rhs(t, x.slice(a, a + 9), F[3 + w], M[3 + w]); for (let j = 0; j < 9; j++) dx[a + j] = d[j]; }
      return dx;
    }

    function initial() { // the whole vehicle shifted sideways by o.offset, resting on the rails
      const x = new Array(66).fill(0), off = o.offset || 0, [z, phi] = off ? restingPose(geo, off, load) : [z0, 0];
      bodies.forEach((b, i) => { x[5 * i] = off; x[5 * i + 1] = -b.h; });
      for (let w = 0; w < 4; w++) { const a = 30 + 9 * w; x[a] = off; x[a + 1] = z; x[a + 2] = phi; x[a + 8] = -V / r0; }
      return x;
    }
    return { rhs, initial, bodies, sets, wheelset: env.P, z0, load, track, V, wx, s0, r0, geo };
  }

  /** Full vehicle run. onChunk({ws: [4 row blocks of CHANNELS], body: rows of BODY_CHANNELS}, info). */
  function simulateVehicle(profiles, o, onChunk) {
    const v = makeVehicle(profiles, o), { V, z0 } = v, fs = o.fs || 200;
    const T = v.track.length / V, total = Math.floor(T * fs + 1e-9) + 1, nc = CHANNELS.length, nbody = BODY_CHANNELS.length, chunk = Math.max(20, Math.round(fs / 4));
    const ws = [0, 1, 2, 3].map(() => new Float64Array(chunk * nc)), body = new Float64Array(chunk * nbody), spin = [0, 0, 0, 0], last = [];
    let nb = 0;
    const flush = info => { onChunk({ ws: ws.map(b => b.slice(0, nb * nc)), body: body.slice(0, nb * nbody) }, Object.assign({ total, fs, z0 }, info)); nb = 0; };
    const end = integrate(v.rhs, v.initial(), T, {
      atol: new Array(66).fill(1e-6), rtol: 1e-5, fs, total,
      stop: x => [30, 39, 48, 57].some(a => Math.abs(x[a]) > 0.03),
      sample(row, t, x) {
        for (let w = 0; w < 4; w++) {
          const xs = x.slice(30 + 9 * w, 39 + 9 * w);
          if (row) spin[w] += 0.5 * (xs[8] + last[w]) / fs;
          last[w] = xs[8]; v.sets[w].record(ws[w], nb * nc, t, xs, z0, spin[w]);
        }
        const d = v.rhs(t, x);
        v.bodies.forEach((b, i) => { // accelerations in space, not relative to the curving track frame
          const s = v.s0 + b.x + V * t, a = 5 * i;
          body.set([x[a], x[a + 1] + b.h, x[a + 2], x[a + 3], x[a + 4], d[15 + a] - V * V * (s < 0 ? 0 : v.track.curvature(s)), d[16 + a]], nb * nbody + BODY.length * i);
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
    out.yqMax = Math.max(out.yqL, out.yqR); out.wear = out.wearL + out.wearR;
    out.angleMax = Math.max(Math.abs(out.angleL), Math.abs(out.angleR));
    out.stopped = info.derailed !== null ? info.derailed : info.failed ? (n - 1) / info.fs * speed : null;
    return out;
  }

  /** Key figures of a vehicle run: end means of the leading wheelset, largest values over all four. */
  function summariseVehicle(ws, body, n, info, speed) {
    const each = ws.map(rows => summarise(rows, n, info, speed)), out = { ...each[0] }, nb = BODY_CHANNELS.length, from = Math.floor(n * 0.8);
    for (const k of ['yMax', 'psiMax', 'yRms', 'yqL', 'yqR', 'yqMax', 'angleMax']) out[k] = Math.max(...each.map(e => e[k]));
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

  const api = { fastsimField, simulate, simulateVehicle, makeVehicle, simulateSummary, summariseVehicle, VEHICLE, BODIES, BODY, BODY_CHANNELS, makeWheelset, setup, restingPose, staticHeight, summarise, makeTrack, centreline, makeGeometry, findPatches, fastsim, hertz, interp, irregularityTable, CHANNELS, BASE, PATCH, SLOTS, WHEELSET };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.RailSim = api;
})(typeof self !== 'undefined' ? self : this);
