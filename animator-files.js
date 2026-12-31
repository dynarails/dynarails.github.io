/* Writes a run of this site's simulator as the six files the Animator reads: *.out, *.rut, *.RAL and *.WHL.
 *
 * The simulator has y right and z down; the files have y left and z up. Forces act on the wheel, in the frame of each
 * contact. The simulator does not record the spin moment, so the file has no MSPNc columns.
 */
(function (root) {
  'use strict';
  const FT = 0.3048, IN = 0.0254, LBF = 4.4482216152605, DEG = Math.PI / 180;
  const START = 100; // ft, station of the leading wheelset at time 0
  const RADIUS = 5729.58; // ft, radius of a one-degree curve
  /** A number as Fortran writes it. */
  const sci = (v, d) => { const [m, e] = (v === 0 ? 0 : v).toExponential(d).split('e'); return `${m}E${e[0]}${e.slice(1).padStart(2, '0')}`; };

  /**
   * sim: RailSim; o: the options of the run; ws: its rows per wheelset; n: number of rows; profiles: profiles.json.
   * pick: wheelset numbers to write (default all); english: units of the *.out file; every: write each m-th row.
   * Returns [{key, name, text}] for the keys out, rut, RL, RR, WL, WR, where RR and WR are the word SYMMETRIC.
   */
  function fromRun({ sim, o, ws, n, profiles, pick, english = false, every = 1, digits = 9, name = 'simulator-run' }) {
    const nc = sim.CHANNELS.length, at = Object.fromEntries(sim.CHANNELS.map((c, i) => [c, i]));
    const len = english ? 'in' : 'mm', L = 1 / (english ? IN : 1e-3), force = english ? 'lb' : 'N', F = english ? 1 / LBF : 1;
    pick = pick || ws.map((_, i) => i + 1);
    const wu = profiles.wheel_u, slope = profiles.wheel_slope, index = wu.map((_, i) => i);
    /**
     * A strip patch covers a range of slopes and reports the mean position and the direction of the total force. As contact
     * point the file gets the point of the patch where the wheel surface is square to that force.
     */
    const contactPoint = (mean, half, want) => {
      const from = sim.interp(mean - half, wu, index) | 0, to = Math.ceil(sim.interp(mean + half, wu, index)); let best = mean, off = Infinity;
      for (let i = from; i <= to; i++) { const d = Math.abs(Math.atan(-slope[i]) - want) + 0.05 * Math.abs(wu[i] - mean); if (d < off) { off = d; best = wu[i]; } }
      return best;
    };
    const cols = [], add = (label, id, get) => cols.push({ label, id, get }), SIDES = [['L', 1], ['R', -1]];
    add('Time(Sec)', null, i => ws[0][i * nc]); add(english ? 'Dist(Ft)' : 'Dist(M)', null, i => (o.speed * ws[0][i * nc] + START * FT) / (english ? FT : 1));
    for (const w of pick) {
      const R = ws[w - 1], g = (c, k) => i => R[i * nc + at[c]] * k;
      [[`q1_${len}`, g('x', L)], [`q2_${len}`, g('y', -L)], [`q3_${len}`, g('z', -L)], ['q4_deg', g('phi', 1 / DEG)], ['q5_deg', g('spin', -1 / DEG)], ['q6_mrd', g('psi', -1e3)]].forEach(([c, f], j) => add(`${c}(${w})`, 100 * w + j + 1, f));
      SIDES.forEach(([s, sg], j) => {
        /** The k-th contact by load, so that c1 always carries most. */
        const slot = (i, k) => { const a = R[i * nc + at[`N_${s}1`]] || 0, b = R[i * nc + at[`N_${s}2`]] || 0, order = b > a ? [2, 1] : [1, 2], v = [a, b][order[k - 1] - 1]; return v > 0 ? s + order[k - 1] : null; };
        /** Longitudinal shift [m] from the vertical plane through the yawed axle; the simulator counts from the wheelset centre. */
        const shift = (p, i) => p('rx') - sg * (profiles.a0 + p('uw')) * Math.sin(R[i * nc + at.psi]);
        for (const k of [1, 2]) {
          let used = false; for (let i = 0; i < n && !used; i += every) used = !!slot(i, k); if (!used) continue;
          const c = f => i => { const q = slot(i, k); return q ? f(p => R[i * nc + at[`${p}_${q}`]], i) : 0; }, side = (p, i) => sg * contactPoint(p('uw'), p('b'), sg * (p('delta') - R[i * nc + at.phi]));
          [[`Nc${k}${s}W_${force}`, c(p => p('N') * F)], [`FXc${k}${s}W_${force}`, c(p => -p('Fx') * F)], [`FYc${k}${s}W_${force}`, c(p => (p('Fy') * Math.cos(p('delta')) + p('Fz') * Math.sin(p('delta'))) * F)],
            [`CntANGc${k}${s}_deg`, c(p => Math.abs(p('delta')) / DEG)], [`xSHFTc${k}${s}W_mm`, c((p, i) => shift(p, i) * 1e3)], [`PtchSHFTc${k}${s}W_deg`, c((p, i) => Math.asin(-shift(p, i) / p('rz')) / DEG)],
            [`AAc${k}${s}_mm`, c(p => p('a') * 1e3)], [`BBc${k}${s}_mm`, c(p => p('b') * 1e3)], [`sC${k}${s}W_mm`, c((p, i) => side(p, i) * 1e3)], [`sC${k}${s}R_mm`, c((p, i) => (sg * (p('ur') - p('uw')) + side(p, i)) * 1e3)],
          ].forEach(([q, f], m) => add(`${q}(${w})`, 1000 * w + 40 * j + 20 * (k - 1) + m + 1, f));
        }
      });
    }
    // rails: the simulator's rails are uneven, so each wheelset sees its own displacement and gets its own pair of rail bodies
    pick.forEach((w, m) => { const g = c => i => -ws[w - 1][i * nc + at[c]] * L; [['q2_LR', 8, 'dyL'], ['q3_LR', 8, 'dzL'], ['q2_RR', 9, 'dyR'], ['q3_RR', 9, 'dzR']].forEach(([q, b, c], j) => add(`${q}_${len}(${b + 2 * m})`, 9001 + 10 * m + j, g(c))); });
    const wide = cols.map(c => Math.max(digits + 8, c.label.length + 1)), row = cells => cells.map((t, i) => t.padStart(wide[i])).join('');
    const text = [row(cols.map(c => c.label)), row(cols.map(c => c.id === null ? '' : String(c.id)))];
    for (let i = 0; i < n; i += every) text.push(row(cols.map(c => sci(c.get(i), digits))));

    // route: the same knots, moved to whole feet
    const track = sim.makeTrack(o), stations = [[0, 0, 0]];
    for (const s of track.knots) stations.push([Math.round(s / FT) + START, track.curvature(s) * FT * RADIUS, -Math.sin(track.cant(s)) * 1.5 / IN]);
    const end = stations[stations.length - 1]; stations.push([end[0] + 200, end[1], end[2]]);
    const route = stations.filter((q, i) => !i || q[0] > stations[i - 1][0]);
    const mu = (o.mu || 0).toFixed(3).padStart(8), rut = ['! Written by the simulator of dynarails.github.io', '\\ROUTE_DESCRIPTION', `"${name}"`, '\\TRACK_DESIGN', `! segments, smoothing arcs`, `${route.length - 1} 0`, '\\ROUTE',
      '! dist(ft)  curvature(deg)  superelev(in)  grade(%)   friction: crown L, gage L, gage R, crown R', ...route.map(([d, k, e]) => `${String(d).padStart(8)} ${k.toFixed(6).padStart(14)} ${e.toFixed(5).padStart(13)} ${'0.000'.padStart(9)} ${mu}${mu}${mu}${mu}`)].join('\n') + '\n';
    const outline = (u, z, step) => { const p = []; for (let i = 0; i < u.length; i += step) p.push([u[i], z[i]]); const e = u.length - 1; if ((u.length - 1) % step) p.push([u[e], z[e]]); return `${p.length}\n` + p.map(([a, b]) => `${sci(a * 1e3, 10)}  ${sci(b * 1e3, 10)}`).join('\n') + '\n'; };
    return [
      { key: 'out', name: `${name}.out`, text: text.join('\n') + '\n' }, { key: 'rut', name: `${name}.rut`, text: rut },
      { key: 'RL', name: 'UIC60-left.RAL', text: outline(profiles.rail_u, profiles.rail_h, 4) }, { key: 'WL', name: 'S1002-left.WHL', text: outline(wu, profiles.wheel_r.map(r => -r), 4) },
      { key: 'RR', symmetric: true }, { key: 'WR', symmetric: true },
    ];
  }
  /** What to enter in the Animator for such a run: parameters and the offset [ft] of each wheelset. */
  function settings(sim, o, count) {
    const v = { ...sim.VEHICLE, ...o }, a = v.axleDistance / FT, b = v.bogieDistance / FT;
    return { params: { gauge: 1435 + (o.gaugeWidening || 0) * 1e3, B: 1360, cant: 40, t: 70, gaugeHeight: 14 }, offsets: count > 1 ? { 1: 0, 2: a, 3: b, 4: a + b } : { 1: 0 } };
  }

  const api = { fromRun, settings, START };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.AnimatorFiles = api;
})(typeof self !== 'undefined' ? self : this);
