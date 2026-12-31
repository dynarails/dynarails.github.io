/* Linear stability and wheel/rail geometry, built on sim.js. */
(function (root) {
  'use strict';
  const Sim = typeof require !== 'undefined' && typeof module !== 'undefined' ? require('./sim.js') : root.RailSim;

  /** Eigenvalues [re, im] of a real square matrix (array of rows): balance, Hessenberg, shifted QR. */
  function eigenvalues(M) {
    const n = M.length, A = M.map(r => Float64Array.from(r));
    for (let done = false; !done;) { // balance rows and columns by powers of two
      done = true;
      for (let i = 0; i < n; i++) {
        let c = 0, r = 0; for (let j = 0; j < n; j++) if (j !== i) { c += Math.abs(A[j][i]); r += Math.abs(A[i][j]); }
        if (!c || !r) continue;
        let f = 1; const s = c + r; while (c < r / 2) { f *= 2; c *= 4; } while (c > r * 2) { f /= 2; c /= 4; }
        if ((c + r) / f < 0.95 * s) { done = false; for (let j = 0; j < n; j++) A[i][j] /= f; for (let j = 0; j < n; j++) A[j][i] *= f; }
      }
    }
    for (let m = 1; m < n - 1; m++) { // Hessenberg form by elimination with pivoting
      let p = m; for (let j = m; j < n; j++) if (Math.abs(A[j][m - 1]) > Math.abs(A[p][m - 1])) p = j;
      if (p !== m) { [A[p], A[m]] = [A[m], A[p]]; for (let j = 0; j < n; j++) [A[j][p], A[j][m]] = [A[j][m], A[j][p]]; }
      if (!A[m][m - 1]) continue;
      for (let i = m + 1; i < n; i++) {
        const y = A[i][m - 1] / A[m][m - 1]; if (!y) continue;
        for (let j = m - 1; j < n; j++) A[i][j] -= y * A[m][j];
        for (let j = 0; j < n; j++) A[j][m] += y * A[j][i];
      }
    }
    for (let i = 2; i < n; i++) for (let j = 0; j < i - 1; j++) A[i][j] = 0;
    let norm = 0; for (let i = 0; i < n; i++) for (let j = Math.max(i - 1, 0); j < n; j++) norm += Math.abs(A[i][j]);
    const out = []; let hi = n - 1, shift = 0, its = 0;
    while (hi >= 0) {
      let l = hi;
      for (; l > 0; l--) { let s = Math.abs(A[l - 1][l - 1]) + Math.abs(A[l][l]); if (!s) s = norm; if (Math.abs(A[l][l - 1]) < 2.3e-16 * s) { A[l][l - 1] = 0; break; } }
      let x = A[hi][hi];
      if (l === hi) { out.push([x + shift, 0]); hi--; its = 0; continue; }
      let y = A[hi - 1][hi - 1], w = A[hi][hi - 1] * A[hi - 1][hi];
      if (l === hi - 1) {
        const p = 0.5 * (y - x), q = p * p + w, z = Math.sqrt(Math.abs(q)); x += shift;
        if (q >= 0) { const s = p + (p >= 0 ? z : -z); out.push([x + s, 0], [s ? x - w / s : x + s, 0]); } else out.push([x + p, z], [x + p, -z]);
        hi -= 2; its = 0; continue;
      }
      if (its === 60) throw new Error('eigenvalue iteration did not converge');
      if (its === 10 || its === 20 || its === 40) { // exceptional shift
        shift += x; for (let i = 0; i <= hi; i++) A[i][i] -= x;
        const s = Math.abs(A[hi][hi - 1]) + Math.abs(A[hi - 1][hi - 2]); x = y = 0.75 * s; w = -0.4375 * s * s;
      }
      its++;
      let m = hi - 2, p, q, r, z;
      for (; m >= l; m--) {
        z = A[m][m]; r = x - z; let s = y - z;
        p = (r * s - w) / A[m + 1][m] + A[m][m + 1]; q = A[m + 1][m + 1] - z - r - s; r = A[m + 2][m + 1];
        s = Math.abs(p) + Math.abs(q) + Math.abs(r); p /= s; q /= s; r /= s;
        if (m === l) break;
        if (Math.abs(A[m][m - 1]) * (Math.abs(q) + Math.abs(r)) < 2.3e-16 * Math.abs(p) * (Math.abs(A[m - 1][m - 1]) + Math.abs(z) + Math.abs(A[m + 1][m + 1]))) break;
      }
      for (let i = m + 2; i <= hi; i++) { A[i][i - 2] = 0; if (i > m + 2) A[i][i - 3] = 0; }
      for (let k = m; k < hi; k++) { // double QR step
        const last = k === hi - 1;
        if (k !== m) { p = A[k][k - 1]; q = A[k + 1][k - 1]; r = last ? 0 : A[k + 2][k - 1]; x = Math.abs(p) + Math.abs(q) + Math.abs(r); if (!x) continue; p /= x; q /= x; r /= x; }
        const s = (p >= 0 ? 1 : -1) * Math.sqrt(p * p + q * q + r * r); if (!s) continue;
        if (k === m) { if (l !== m) A[k][k - 1] = -A[k][k - 1]; } else A[k][k - 1] = -s * x;
        p += s; x = p / s; y = q / s; z = r / s; q /= p; r /= p;
        for (let j = k; j <= hi; j++) { let v = A[k][j] + q * A[k + 1][j]; if (!last) { v += r * A[k + 2][j]; A[k + 2][j] -= v * z; } A[k + 1][j] -= v * y; A[k][j] -= v * x; }
        const top = Math.min(hi, k + 3);
        for (let i = l; i <= top; i++) { let v = x * A[i][k] + y * A[i][k + 1]; if (!last) { v += z * A[i][k + 2]; A[i][k + 2] -= v * r; } A[i][k + 1] -= v * q; A[i][k] -= v; }
      }
    }
    return out;
  }

  /** State matrix of the vehicle running centred on straight, smooth track at speed V. */
  function linearise(profiles, o, V) {
    const v = Sim.makeVehicle(profiles, { ...o, speed: V, shape: 'straight', tangent: 0, curve: 100, offset: 0, irregularity: 'none', irregularityTable: null });
    const x = v.initial(), n = x.length;
    for (let k = 0; k < 4; k++) { // free rolling: no spin acceleration
      const f = v.rhs(0, x), y = x.slice(), d = 1e-4 * V; for (let w = 0; w < 4; w++) y[Sim.wsAt(w) + 8] += d;
      const g = v.rhs(0, y); for (let w = 0; w < 4; w++) { const i = Sim.wsAt(w) + 8; x[i] -= f[i] * d / (g[i] - f[i]); }
    }
    const A = Array.from({ length: n }, () => new Float64Array(n));
    for (let j = 0; j < n; j++) {
      const c = j < Sim.WS0 || j >= Sim.STATES ? -1 : (j - Sim.WS0) % 9, h = c === 1 || c === 2 ? 1e-6 : 1e-5 * (c >= 4 ? 10 : 1), a = x.slice(), b = x.slice(); a[j] += h; b[j] -= h;
      const p = v.rhs(0, a), q = v.rhs(0, b); for (let i = 0; i < n; i++) A[i][j] = (p[i] - q[i]) / (2 * h);
    }
    return { A, v };
  }

  /** Oscillating modes below 40 Hz, least damped first. `shapes` adds what moves, by kinetic energy. */
  function modesAt(profiles, o, V, shapes) {
    const { A, v } = linearise(profiles, o, V);
    const modes = eigenvalues(A).filter(e => e[1] > 0.6).map(([re, im]) => ({ f: im / (2 * Math.PI), damping: -re / Math.hypot(re, im), growth: re }))
      .filter(m => m.f < 40).sort((p, q) => p.damping - q.damping);
    if (shapes) for (const m of modes.slice(0, shapes)) m.parts = energyShares(v, eigenvector(A, m.growth, 2 * Math.PI * m.f));
    return modes;
  }

  /** Complex eigenvector [re, im] of A for the eigenvalue re + i im, by inverse iteration. */
  function eigenvector(A, re, im) {
    const n = A.length, sr = re * (1 + 1e-7) + 1e-9, B = A.map((r, i) => { const q = new Float64Array(2 * n); for (let j = 0; j < n; j++) q[2 * j] = r[j]; q[2 * i] -= sr; q[2 * i + 1] -= im; return q; });
    const swap = [];
    for (let k = 0; k < n; k++) { // LU with row pivoting, factors stored in place
      let p = k; for (let i = k; i < n; i++) if (Math.hypot(B[i][2 * k], B[i][2 * k + 1]) > Math.hypot(B[p][2 * k], B[p][2 * k + 1])) p = i;
      swap.push(p); [B[k], B[p]] = [B[p], B[k]];
      const a = B[k][2 * k], b = B[k][2 * k + 1], d = a * a + b * b || 1e-300;
      for (let i = k + 1; i < n; i++) {
        const c = B[i][2 * k], e = B[i][2 * k + 1], fr = (c * a + e * b) / d, fi = (e * a - c * b) / d; B[i][2 * k] = fr; B[i][2 * k + 1] = fi;
        if (fr || fi) for (let j = k + 1; j < n; j++) { const u = B[k][2 * j], w = B[k][2 * j + 1]; B[i][2 * j] -= fr * u - fi * w; B[i][2 * j + 1] -= fr * w + fi * u; }
      }
    }
    let x = Array.from({ length: n }, (_, i) => [1 + (i * 7 % 5) / 5, (i * 3 % 7) / 7]);
    for (let it = 0; it < 3; it++) {
      // rows were swapped together with their stored factors, so apply every swap before substituting
      for (let k = 0; k < n; k++) [x[k], x[swap[k]]] = [x[swap[k]], x[k]];
      for (let i = 0; i < n; i++) for (let j = 0; j < i; j++) { const u = B[i][2 * j], w = B[i][2 * j + 1]; x[i] = [x[i][0] - u * x[j][0] + w * x[j][1], x[i][1] - u * x[j][1] - w * x[j][0]]; }
      for (let i = n - 1; i >= 0; i--) {
        let [a, b] = x[i]; for (let j = i + 1; j < n; j++) { const u = B[i][2 * j], w = B[i][2 * j + 1]; a -= u * x[j][0] - w * x[j][1]; b -= u * x[j][1] + w * x[j][0]; }
        const u = B[i][2 * i], w = B[i][2 * i + 1], d = u * u + w * w || 1e-300; x[i] = [(a * u + b * w) / d, (b * u - a * w) / d];
      }
      const s = Math.max(...x.map(q => Math.hypot(q[0], q[1]))); x = x.map(q => [q[0] / s, q[1] / s]);
    }
    return x;
  }

  /** Kinetic energy of a mode by body and direction, largest first: [[name, share], ...]. */
  function energyShares(v, x) {
    const sum = {}, add = (name, i, m) => { sum[name] = (sum[name] || 0) + m * (x[i][0] ** 2 + x[i][1] ** 2); };
    v.bodies.forEach((b, i) => ['longitudinal', 'lateral', 'bounce', 'roll', 'pitch', 'yaw'].forEach((d, j) => add((i ? 'bogie ' : 'car body ') + d, 18 + 6 * i + j, j < 3 ? b.m : b.I[j - 3])));
    const P = v.wheelset; for (let w = 0; w < 4; w++) { [['lateral', P.mass], ['bounce', P.mass], ['roll', P.Ixx], ['yaw', P.Izz]].forEach(([d, m], j) => add('wheelset ' + d, Sim.wsAt(w) + 4 + j, m)); add('wheelset longitudinal', v.roll + 2 * w + 1, P.mass); }
    const all = Object.values(sum).reduce((a, b) => a + b, 0);
    return Object.entries(sum).map(([k, e]) => [k, e / all]).sort((a, b) => b[1] - a[1]);
  }

  /** The least-damped mode that moves the vehicle sideways. On straight track these modes are separate from bounce, pitch and longitudinal ones. */
  function lateralMode(profiles, o, V) {
    const { A, v } = linearise(profiles, o, V), sideways = /lateral|roll|yaw/;
    const list = eigenvalues(A).filter(e => e[1] > 0.6 && e[1] < 250).map(([re, im]) => ({ V, f: im / (2 * Math.PI), damping: -re / Math.hypot(re, im), growth: re })).sort((p, q) => p.damping - q.damping);
    return list.find(m => energyShares(v, eigenvector(A, m.growth, 2 * Math.PI * m.f)).reduce((s, [name, e]) => s + (sideways.test(name) ? e : 0), 0) > 0.5);
  }

  /** Least-damped lateral mode at each speed and the speed where it stops being damped (null if none in range). */
  function stability(profiles, o, speeds) {
    const points = speeds.map(V => lateralMode(profiles, o, V)), i = points.findIndex((p, k) => k && points[k - 1].damping > 0 && p.damping <= 0);
    let critical = null;
    if (i > 0) {
      let lo = points[i - 1].V, hi = points[i].V, mode = points[i];
      while (hi - lo > 0.05) { const m = (lo + hi) / 2, r = lateralMode(profiles, o, m); if (r.damping > 0) lo = m; else { hi = m; mode = r; } }
      critical = { V: (lo + hi) / 2, f: mode.f };
    }
    return { points, critical, unstableFromStart: points[0].damping <= 0 };
  }

  /** Rolling-radius difference and equivalent conicity (harmonic linearisation) of the profiles. */
  function conicity(profiles, gaugeWidening, axleLoad, contact = 'strips') {
    const geo = Sim.makeGeometry(profiles), W = geo.strips, S = Sim.stripState; geo.y0 += gaugeWidening / 2;
    const roll = (side, s, z, phi) => { // rolling radius at the middle of the load
      if (contact !== 'strips') { const p = Sim.findPatches(geo, side, s, z, phi, 0, 0, 0)[0]; return p ? Sim.interp(p.uw, geo.wheel_u, geo.wheel_r) : NaN; }
      let sum = 0, load = 0; const n = Sim.stripLoads(geo, side, s, z, phi, 0, 0, 0, geo.guess[side]);
      for (let k = 0; k < n; k++) { const q = S.load[k] * S.wide[k]; load += q; sum += q * W.r[S.pos[k]]; } return sum / load;
    };
    let y = [], dr = [];
    for (let i = 0; i <= 60; i++) { // out to where the flange takes over and the other wheel lifts
      const s = i * 0.25e-3, [z, phi] = Sim.restingPose(geo, s, axleLoad, contact), d = roll(1, s, z, phi) - roll(-1, s, z, phi); if (!Number.isFinite(d)) break;
      y.push(s); dr.push(d);
    }
    const mirror = (v, sign) => v.slice(1).reverse().map(q => sign * q).concat(v); // the track is symmetric
    y = mirror(y, -1); dr = mirror(dr, -1);
    // the right wheel rolls on a larger radius when the wheelset sits to the right
    const lambda = amp => { let q = 0; const n = 200; for (let k = 0; k < n; k++) { const s = Math.sin(2 * Math.PI * (k + 0.5) / n); q += Sim.interp(amp * s, y, dr) * s; } return q / (n * amp); };
    const amps = []; for (let a = 1; a < (y.length + 1) / 2; a++) amps.push(a * 0.25e-3);
    return { y, dr, amps, lambda: amps.map(lambda), lambda3: amps.length > 11 ? lambda(3e-3) : NaN };
  }

  /** Wavelength of the free sinusoidal motion of a wheelset with conicity l (Klingel). */
  const klingel = l => 2 * Math.PI * Math.sqrt(0.75 * 0.46 / l);

  const api = { klingel, eigenvalues, modesAt, lateralMode, stability, conicity };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.RailAnalysis = api;
})(typeof self !== 'undefined' ? self : this);
