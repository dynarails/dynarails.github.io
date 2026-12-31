/* DYNARAIL Animator: reads the six input files, prepares one wheelset for drawing and checks it.
 * No page code here, so tests/animator/core.js can run it in Node.
 *
 * Frames: track frame {trk} with x forward, y left, z up. Lengths in mm, angles in rad, forces in N once a column
 * has gone through base(). Values are never smoothed, resampled or filled in.
 */
(function (root) {
  'use strict';
  const VERSION = '1.0.0';
  // every conversion factor and tolerance, once
  const FT = 0.3048, IN = 25.4, MRD = 1e-3, DEG = Math.PI / 180, LBF = 4.4482216152605, FT_PER_DEGREE = 5729.58;
  const TOLERANCE = { contactAngle: 0.25 }; // deg, computed against CntANG
  /** Known units: kind, and factor to the unit used inside. */
  const UNITS = {
    Sec: ['time', 1], M: ['length', 1000], Ft: ['length', FT * 1000], mm: ['length', 1], in: ['length', IN], deg: ['angle', DEG], mrd: ['angle', MRD],
    N: ['force', 1], lb: ['force', LBF], Nm: ['moment', 1], lbft: ['moment', LBF * FT], mps: ['speed', 1], rps: ['spin', 1], 'm/s^2': ['acceleration', 1], '1/m': ['curvature', 1],
  };
  const SPELLINGS = { mr: 'mrd', ft: 'Ft', sec: 'Sec' }; // older or other spellings
  const unitOf = text => text in UNITS ? text : SPELLINGS[text] || null;
  const kindOf = unit => unit ? UNITS[unit][0] : null;
  const base = (v, unit) => v * UNITS[unit][1];

  class DataError extends Error { constructor(m) { super(m); this.name = 'DataError'; } }
  const fail = m => { throw new DataError(m); };
  const EDITOR = 'Open the file in a text editor such as WordPad to check it.';

  // ------------------------------------------------------------- numbers
  const PLAIN = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i, NO_LETTER = /^([+-]?(?:\d+\.?\d*|\.\d+))([+-]\d+)$/;
  /** A Fortran real as a double, with E, D or Q as the exponent letter or none; NaN if it is not a number. */
  function real(text) {
    if (PLAIN.test(text)) return +text;
    const t = text.replace(/[dq]/i, 'e'); if (PLAIN.test(t)) return +t;
    const m = NO_LETTER.exec(text); return m ? +(m[1] + 'e' + m[2]) : NaN;
  }
  const isInteger = t => /^[+-]?\d+$/.test(t);
  const words = line => { const t = line.trim(); return t ? t.split(/\s+/) : []; };

  // ----------------------------------------------------------- *.out file
  /** LEDGER_UNIT(BODY) -> its parts. The unit counts only if it is a known one. */
  function parseName(name) {
    const m = /^(.*)\(([^()]*)\)$/.exec(name); let ledger = m ? m[1] : name, unit = null, body = null;
    if (m && isInteger(m[2])) body = +m[2]; else if (m) { unit = unitOf(m[2]); if (!unit) ledger = name; }
    if (!unit) { const k = ledger.lastIndexOf('_'); if (k > 0) { unit = unitOf(ledger.slice(k + 1)); if (unit) ledger = ledger.slice(0, k); } }
    const rail = unit ? null : /^(.+)_(mm|in)_?(LR|RR)$/.exec(ledger); if (rail) { ledger = `${rail[1]}_${rail[3]}`; unit = rail[2]; } // q2_mm_LR(8)
    return { name, ledger, unit, body };
  }

  async function* linesOf(source, onBytes) {
    if (typeof source === 'string') { yield* source.split(/\r\n|\n|\r/); return; }
    const reader = source.stream().getReader(), decoder = new TextDecoder('latin1'); let rest = '', seen = 0;
    for (;;) {
      const { done, value } = await reader.read(); if (done) break;
      seen += value.length; if (onBytes) onBytes(seen);
      const parts = (rest + decoder.decode(value, { stream: true })).split('\n'); rest = parts.pop();
      for (const p of parts) yield p;
    }
    if (rest) yield rest;
  }

  const ROWS = 256; // rows per block
  /** Read and check a *.out file. Returns plain data {name, columns, n, blocks}; wrap it with table(). */
  async function readOut(source, name, onProgress) {
    let row = 0, columns = null, N = 0, n = 0, block = null, blank = false, tLast = -Infinity; const blocks = [], size = source.size || 1;
    for await (const line of linesOf(source, onProgress && (b => onProgress(b / size)))) {
      const w = words(row ? line : line.replace(/^(\uFEFF|\u00ef\u00bb\u00bf)/, ''));
      if (!w.length) { if (row) blank = true; else fail(`${name}: row 1 is empty. Row 1 must hold the column names.`); continue; }
      if (blank) fail(`${name}: row ${row + 1} is empty but more rows follow it. ${EDITOR}`);
      row++;
      if (row === 1) {
        columns = w.map((t, index) => ({ ...parseName(t), index, channel: null })); N = columns.length;
        const legend = columns.length > 2 && /^time$/i.test(columns[0].ledger) && /^dist/i.test(columns[1].ledger);
        if (isInteger(w[0]) || !legend) fail(`${name}: row 1 is not the legend row. It must start with Time(Sec) and Dist(M) or Dist(Ft), followed by names such as q2_mm(1). If there are channel description rows above it, remove them and load the file again.`);
        if (kindOf(columns[1].unit) !== 'length') fail(`${name}: row 1, column 2 is ${w[1]}. Its unit must be M or Ft.`);
        if (!columns.some(c => c.body !== null)) fail(`${name}: row 1 has no column name of the form LEDGER_UNIT(BODY), for example q2_mm(1).`);
      } else if (row === 2) {
        if (w.length !== N - 2) fail(`${name}: row 2 (channel numbers) should hold ${N - 2} values, two fewer than the ${N} names in row 1, but holds ${w.length}. ${EDITOR}`);
        w.forEach((t, i) => { if (!isInteger(t)) fail(`${name}: row 2 must hold whole channel numbers, but value ${i + 1} is “${t.slice(0, 30)}”. ${EDITOR}`); columns[i + 2].channel = +t; });
      } else {
        if (w.length !== N) fail(`${name}: row ${row} should hold ${N} values, one per name in row 1, but holds ${w.length}. ${EDITOR}`);
        const r = n % ROWS; if (!r) blocks.push(block = new Float64Array(ROWS * N));
        for (let c = 0; c < N; c++) { const v = real(w[c]); if (!Number.isFinite(v)) fail(`${name}: row ${row}, column ${c + 1} (${columns[c].name}) holds “${w[c].slice(0, 40)}”, which is not a number. ${EDITOR}`); block[r * N + c] = v; }
        if (block[r * N] < tLast) fail(`${name}: the time goes backwards in row ${row}.`); tLast = block[r * N];
        n++;
      }
    }
    if (row < 2) fail(`${name}: the file ends before row 2 (channel numbers).`);
    if (n < 2) fail(`${name}: the file holds ${n} data row${n === 1 ? '' : 's'}. At least two are needed.`);
    return { name, columns, n, blocks };
  }

  /** Column access for the result of readOut(). */
  function table({ name, columns, n, blocks }) {
    const N = columns.length, cache = new Map(), byName = new Map();
    for (const c of columns) if (!byName.has(c.name)) byName.set(c.name, c);
    return {
      name, columns, n,
      get: text => byName.get(text) || (text === text.replace('_mr(', '_mrd(') ? byName.get(text.replace('_mrd(', '_mr(')) : null) || null,
      byChannel: k => columns.find(c => c.channel === k) || null,
      /** The values of a column exactly as in the file. */
      values(c) {
        let v = cache.get(c.index); if (v) return v;
        v = new Float64Array(n); for (let i = 0; i < n; i++) v[i] = blocks[i >> 8][(i & 255) * N + c.index];
        cache.set(c.index, v); return v;
      },
    };
  }
  const label = c => c.unit ? `${c.ledger} (${c.unit})` : c.ledger;

  const CONTACT = /c([1-4])(L|R)(W|R)?$/i; // Nc1LW, CntANGc2R, sC1LR
  /** The contact a column belongs to: {side, k, normal}, or null. */
  function contactOf(c) { const m = CONTACT.exec(c.ledger); return m && c.body !== null ? { side: m[2].toUpperCase(), k: +m[1], normal: /^Nc[1-4][LR]W$/i.test(c.ledger) } : null; }

  /** Body numbers that have q1 to q6 and at least one wheel contact column, ascending. */
  function wheelsets(out) {
    const seen = new Map();
    for (const c of out.columns) if (c.body !== null) {
      const s = seen.get(c.body) || seen.set(c.body, { q: new Set(), contact: false }).get(c.body), q = /^q([1-6])$/i.exec(c.ledger);
      if (q) s.q.add(q[1]); if (contactOf(c)) s.contact = true;
    }
    return [...seen].filter(([, s]) => s.q.size === 6 && s.contact).map(([b]) => b).sort((a, b) => a - b);
  }

  // ------------------------------------------- which column feeds what
  const SIDES = { L: 'left', R: 'right' };
  const ITEMS = [
    ['q1', 'Longitudinal position q1', 'length'], ['q2', 'Lateral position q2', 'length'], ['q3', 'Vertical position q3', 'length'],
    ['q4', 'Roll q4', 'angle'], ['q5', 'Pitch (wheel spin) q5', 'angle'], ['q6', 'Yaw q6', 'angle'],
  ].map(([id, text, kind]) => ({ id, text, kind, group: 'Wheelset', ledger: id, needed: true }));
  for (const s of ['L', 'R']) ITEMS.push(
    { id: 'y' + s, text: `y${s}R, ${SIDES[s]} rail lateral`, kind: 'length', group: 'Rails', rail: s, q: '2', needed: true },
    { id: 'z' + s, text: `z${s}R, ${SIDES[s]} rail vertical`, kind: 'length', group: 'Rails', rail: s, q: '3', needed: true });
  const PARTS = [['N', 'Normal force', 'force', (k, s) => `Nc${k}${s}W`], ['FX', 'Longitudinal creep force', 'force', (k, s) => `FXc${k}${s}W`], ['FY', 'Lateral creep force', 'force', (k, s) => `FYc${k}${s}W`],
    ['ang', 'Contact angle', 'angle', (k, s) => `CntANGc${k}${s}`], ['xs', 'Longitudinal shift', 'length', (k, s) => `xSHFTc${k}${s}W`], ['ps', 'Pitch shift', 'angle', (k, s) => `PtchSHFTc${k}${s}W`],
    ['aa', 'Patch semi-axis along the rail', 'length', (k, s) => `AAc${k}${s}`], ['bb', 'Patch semi-axis across the rail', 'length', (k, s) => `BBc${k}${s}`],
    ['sw', 'Position on the wheel', 'length', (k, s) => `sC${k}${s}W`], ['sr', 'Position on the rail', 'length', (k, s) => `sC${k}${s}R`]];
  for (const s of ['L', 'R']) for (let k = 1; k < 5; k++) for (const [p, text, kind, f] of PARTS)
    ITEMS.push({ id: `${p}_${s}${k}`, text: `c${k} ${text}`, kind, group: s === 'L' ? 'Left wheel contacts' : 'Right wheel contacts', ledger: f(k, s), contact: { side: s, k }, part: p });
  ITEMS.push({ id: 'speed', text: 'Forward speed (shown if present)', kind: 'speed', group: 'Wheelset', optional: true });
  const itemOf = Object.fromEntries(ITEMS.map(i => [i.id, i]));

  const railTag = (s, q) => new RegExp(`^(?:q${q}|${q === '2' ? 'y' : 'z'})_?${s}R$|^${s}R_?(?:q${q}|${q === '2' ? 'y' : 'z'})$`, 'i');
  /** Proposal {item id: column name} for wheelset n, and remarks. */
  function propose(out, n) {
    const map = {}, notes = [], rails = [];
    for (const it of ITEMS) {
      let hits;
      if (it.rail) { const re = railTag(it.rail, it.q); hits = out.columns.filter(c => c.body !== null && re.test(c.ledger) && kindOf(c.unit) === it.kind); }
      else if (it.id === 'speed') hits = out.columns.filter(c => kindOf(c.unit) === 'speed' && /^(v|vx|vel|speed|fwd|forward|vfwd|q1d|q1dot)/i.test(c.ledger));
      else { const want = it.ledger.toLowerCase(); hits = out.columns.filter(c => c.body === n && c.ledger.toLowerCase() === want && kindOf(c.unit) === it.kind); }
      let best = hits[0];
      if (it.rail && hits.length > 1) { // one pair of rail bodies per wheelset: the first pair belongs to the first wheelset, and so on
        const all = wheelsets(out); if (hits.length === all.length) best = [...hits].sort((a, b) => a.body - b.body)[all.indexOf(n)];
        rails.push(best.name);
      }
      if (best) map[it.id] = best.name;
    }
    if (rails.length) notes.push(`The file has more than one pair of rail bodies. For wheelset ${n} these are used: ${rails.join(', ')}. Change them under Columns if they are not the rails under this wheelset.`);
    return { map, notes };
  }
  /** Items without a column that something needs. A contact counts as present when it has a normal force. */
  const missing = map => ITEMS.filter(it => !map[it.id] && (it.needed || (it.contact && it.part !== 'N' && map[`N_${it.contact.side}${it.contact.k}`]) || it.id === 'N_L1' || it.id === 'N_R1'));

  // ------------------------------------------------------------ profiles
  /** A *.RAL or *.WHL file: a count, then that many rows of y and z in mm. */
  function readProfile(text, name) {
    const lines = text.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/); while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    const head = words(lines[0] || '');
    if (head.length !== 1 || !isInteger(head[0]) || +head[0] < 2) fail(`${name}: the first line must be one whole number, the count of the lines that follow. It is “${(lines[0] || '').trim().slice(0, 40)}”.`);
    const n = +head[0]; if (lines.length - 1 !== n) fail(`${name}: the first line announces ${n} points, but ${lines.length - 1} lines follow.`);
    const y = new Float64Array(n), z = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const w = words(lines[i + 1]), a = real(w[0] || ''), b = real(w[1] || '');
      if (!Number.isFinite(a) || !Number.isFinite(b)) fail(`${name}: line ${i + 2} must hold two numbers, y and z in mm. It is “${lines[i + 1].trim().slice(0, 50)}”.`);
      y[i] = a; z[i] = b;
    }
    return { name, y, z };
  }
  const mirror = p => ({ name: `${p.name}, mirrored`, y: p.y.map(v => -v), z: p.z });

  /** Look-up on an outline. top: the surface is the highest point at y (rail); otherwise the lowest (wheel, axle at z = 0). */
  function surface(p, top) {
    const { y, z } = p, n = y.length, dir = y[n - 1] >= y[0] ? 1 : -1, seg = new Float64Array(n - 1), len = new Float64Array(n - 1), node = new Float64Array(n);
    for (let i = 0; i < n - 1; i++) { const a = dir * (y[i + 1] - y[i]), b = dir * (z[i + 1] - z[i]); seg[i] = Math.atan2(b, a); len[i] = Math.hypot(a, b); }
    for (let i = 0; i < n; i++) { // slope at a point: of its two neighbours, the shorter one counts more
      const l = i ? len[i - 1] : 0, r = i < n - 1 ? len[i] : 0; node[i] = !l ? seg[i] : !r ? seg[i - 1] : (seg[i - 1] * r + seg[i] * l) / (l + r);
    }
    return {
      /** {z, angle} at y, or null beside the outline. */
      at(q) {
        let best = null;
        for (let i = 0; i < n - 1; i++) {
          const a = y[i], b = y[i + 1]; if ((q < a && q < b) || (q > a && q > b)) continue;
          const f = a === b ? (top === z[i] > z[i + 1] ? 0 : 1) : (q - a) / (b - a), h = z[i] + f * (z[i + 1] - z[i]);
          if (!best || (top ? h > best.z : h < best.z)) { best = { z: h, angle: node[i] + f * (node[i + 1] - node[i]) }; }
        }
        return best;
      },
      y, z, lo: Math.min(...y), hi: Math.max(...y), bottom: Math.min(...z), topZ: Math.max(...z),
    };
  }

  /** y of the gauge point: where the gauge side of the rail is `h` mm below the profile origin (the rail top). */
  function gaugePoint(p, side, h) {
    const sg = side === 'L' ? -1 : 1; let best = null; // the gauge side of the left rail points right
    for (let i = 0; i < p.y.length - 1; i++) {
      const a = p.z[i] + h, b = p.z[i + 1] + h; if ((a > 0 && b > 0) || (a < 0 && b < 0) || a === b) continue;
      const y = p.y[i] + a / (a - b) * (p.y[i + 1] - p.y[i]); if (sg * y > 0 && (best === null || sg * y > sg * best)) best = y;
    }
    if (best === null) fail(`${p.name}: the ${SIDES[side]} rail has no point ${h} mm below its top on the gauge side. Check the gauge point height and the profile.`);
    return best;
  }

  // ----------------------------------------------------------- *.rut file
  /** Route: stations with distance [ft], degree of curve, superelevation [in], grade [%] and four friction values. */
  function readRoute(text, name) {
    let section = ''; const stations = [], sections = []; let title = '', design = [], deviations = 0;
    text.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/).forEach((raw, i) => {
      const line = raw.trim(); if (!line || line[0] === '!') return;
      if (line[0] === '\\') { section = line.slice(1).split(/[\s!]/)[0].toUpperCase(); sections.push(section); return; }
      const w = line.replace(/!.*$/, '').replace(/,/g, ' ').trim().split(/\s+/);
      if (section === 'ROUTE_DESCRIPTION') title = title || line.replace(/^["']|["']$/g, '');
      else if (section === 'TRACK_DESIGN') design = design.concat(w.map(real).filter(Number.isFinite));
      else if (/^ANALYTICAL|^RAIL_DEVIATION/.test(section)) deviations++;
      else if (section === 'ROUTE') {
        const v = w.map(real);
        if (v.length < 8 || v.slice(0, 8).some(q => !Number.isFinite(q))) fail(`${name}: line ${i + 1} of the station table is incomplete. A station needs eight numbers: distance, curvature, superelevation, grade and four friction values.`);
        if (!Number.isInteger(v[0])) fail(`${name}: line ${i + 1}: the station distance ${w[0]} must be a whole number of feet.`);
        if (stations.length && v[0] <= stations[stations.length - 1][0]) fail(`${name}: line ${i + 1}: the station distances must increase, but ${w[0]} follows ${stations[stations.length - 1][0]}.`);
        stations.push(v.slice(0, 8));
      }
    });
    if (!sections.includes('ROUTE')) fail(`${name}: the \\ROUTE section is missing.`);
    if (stations.length < 2) fail(`${name}: the \\ROUTE section needs at least two stations.`);
    return { name, title, design, sections, deviations, stations };
  }

  /** The designed centreline as a space curve, and the orientation of {trk} along it. Distances in feet, results in m and rad. */
  function centreline(route, railDistance, practice) {
    const S = route.stations, n = S.length, first = S[0][0], last = S[n - 1][0], kap = d => d / FT_PER_DEGREE / FT; // degree of curve -> 1/m
    let hint = 0;
    const find = ft => { let i = hint; if (ft < S[i][0] || ft > S[i + 1][0]) { let a = 0, b = n - 1; while (b - a > 1) { const m = (a + b) >> 1; if (S[m][0] <= ft) a = m; else b = m; } i = a; } hint = i; return i; };
    /** Curvature [1/m], superelevation [mm], grade [%] at a distance, linear between the stations. Level and straight beyond the ends. */
    const design = ft => {
      const q = Math.min(Math.max(ft, first), last), i = find(q), f = (q - S[i][0]) / (S[i + 1][0] - S[i][0]), mix = k => S[i][k] + f * (S[i + 1][k] - S[i][k]), out = ft < first || ft > last;
      return { degree: out ? 0 : mix(1), kappa: out ? 0 : kap(mix(1)), se: mix(2) * IN, grade: mix(3) };
    };
    // heading is exact (curvature is linear); position by Simpson's rule on a fine grid
    const step = Math.max(0.25 / FT, (last - first) / 4e5), m = Math.max(2, Math.ceil((last - first) / step) + 1), h = (last - first) / (m - 1), X = new Float64Array(m), Y = new Float64Array(m), Z = new Float64Array(m);
    const pitch = g => Math.atan(g / 100);
    const cum = [0]; for (let i = 1; i < n; i++) cum.push(cum[i - 1] + (S[i][0] - S[i - 1][0]) * FT * (kap(S[i][1]) + kap(S[i - 1][1])) / 2);
    const headingAt = ft => { const q = Math.min(Math.max(ft, first), last), i = find(q), d = (q - S[i][0]) * FT, k0 = kap(S[i][1]); return cum[i] + d * (k0 + design(q).kappa) / 2; };
    const tangent = ft => { const a = headingAt(ft), p = pitch(design(ft).grade), c = Math.cos(p); return [c * Math.cos(a), c * Math.sin(a), Math.sin(p)]; };
    for (let i = 1, a = tangent(first); i < m; i++) {
      const ft = first + i * h, b = tangent(ft - h / 2), c = tangent(ft), k = h * FT / 6;
      X[i] = X[i - 1] + k * (a[0] + 4 * b[0] + c[0]); Y[i] = Y[i - 1] + k * (a[1] + 4 * b[1] + c[1]); Z[i] = Z[i - 1] + k * (a[2] + 4 * b[2] + c[2]); a = c;
    }
    /** Place and angles of {trk} at a distance. z includes the lift of the centreline when the low rail stays at ground level. */
    const at = ft => {
      const d = design(ft), q = Math.min(Math.max(ft, first), last), u = (q - first) / h, i = Math.min(Math.floor(u), m - 2), f = u - i, more = (ft - q) * FT, psi = headingAt(ft), p = pitch(d.grade);
      return {
        x: X[i] + f * (X[i + 1] - X[i]) + more * Math.cos(p) * Math.cos(psi), y: Y[i] + f * (Y[i + 1] - Y[i]) + more * Math.cos(p) * Math.sin(psi), z: Z[i] + f * (Z[i + 1] - Z[i]) + more * Math.sin(p),
        lift: practice === 'centre' ? 0 : Math.abs(d.se) / 2000, roll: Math.asin(Math.max(-1, Math.min(1, d.se / railDistance))), pitch: p, heading: psi, ...d,
      };
    };
    return { first, last, design, at };
  }

  // ------------------------------------------------------------ rotation
  /** The one rotation matrix: roll about x, pitch about y, yaw about z, in the order z, y, x. Rows of a 3x3 matrix. */
  function rotation(phi, theta, psi) {
    const a = Math.cos(psi), b = Math.sin(psi), c = Math.cos(theta), d = Math.sin(theta), e = Math.cos(phi), f = Math.sin(phi);
    return [a * c, a * d * f - b * e, a * d * e + b * f, b * c, b * d * f + a * e, b * d * e - a * f, -d, c * f, c * e];
  }
  const turn = (R, [x, y, z]) => [R[0] * x + R[1] * y + R[2] * z, R[3] * x + R[4] * y + R[5] * z, R[6] * x + R[7] * y + R[8] * z];

  // ------------------------------------------------- one wheelset, ready
  const PARAMS = {
    gauge: { text: 'Track gauge', unit: 'mm', def: 1435, min: 300, max: 3000 },
    B: { text: 'Back-to-back distance B', unit: 'mm', def: 1360, min: 200, max: 2900 },
    cant: { text: 'Rail inclination 1 :', unit: '', def: 40, min: 5, max: 1000 },
    t: { text: 'Profile origin to back face t', unit: 'mm', def: 70, min: 0, max: 200 },
    gaugeHeight: { text: 'Gauge point height below rail top', unit: 'mm', def: null, min: 0, max: 60 },
    offset: { text: 'Offset behind the leading wheelset', unit: 'ft', def: 0, min: 0, max: 1e6 },
  };

  /**
   * Everything the panels need for one wheelset.
   * in: {out, rails: {L, R}, wheels: {L, R}, route, params, wheelset, map, practice}
   */
  function prepare({ out, rails, wheels, route, params, wheelset, map, practice }) {
    const col = id => { const c = map[id] && out.get(map[id]); if (!c) return null; if (kindOf(c.unit) !== itemOf[id].kind) fail(`${itemOf[id].text}: column ${c.name} is not ${itemOf[id].kind === 'angle' ? 'an' : 'a'} ${itemOf[id].kind}.`); return c; };
    const take = id => { const c = col(id); if (!c) return null; const v = out.values(c), k = UNITS[c.unit][1]; return k === 1 ? v : v.map(q => q * k); };
    const n = out.n, notes = [];
    for (const it of ITEMS) if (it.needed && it.rail && !col(it.id)) fail(`${out.name}: no column for ${it.text}. Its name must hold q${it.q} and ${it.rail}R, for example q${it.q}_${it.rail}R_mm(8). Open the first row of the file in a text editor such as WordPad, or choose the column under Columns.`);
    const t = out.values(out.columns[0]), file2 = out.columns[1], d2 = out.values(file2), toFt = UNITS[file2.unit][1] / (FT * 1000);
    const q = Object.fromEntries(['q1', 'q2', 'q3', 'q4', 'q5', 'q6'].map(id => [id, take(id)]));
    const lost = Object.keys(q).filter(k => !q[k]); if (lost.length) notes.push(`No column for ${lost.join(', ')}: the wheelset is not drawn.`);
    const r = { yL: take('yL'), zL: take('zL'), yR: take('yR'), zR: take('zR') };

    // rails: profile origin at the top of the rail, gauge measured between the gauge points
    const railS = { L: surface(rails.L, true), R: surface(rails.R, true) }, wheelS = { L: surface(wheels.L, false), R: surface(wheels.R, false) };
    const gp = { L: gaugePoint(rails.L, 'L', params.gaugeHeight), R: gaugePoint(rails.R, 'R', params.gaugeHeight) };
    const y0 = { L: params.gauge / 2 - gp.L, R: -params.gauge / 2 - gp.R }, W = params.B / 2 + params.t;
    // The file holds no height of the axle at rest. The profiles give it: the height at which the centred wheelset touches the rails.
    let H0 = -Infinity;
    for (const [s, sg] of [['L', 1], ['R', -1]]) for (let i = 0; i < wheelS[s].y.length; i++) { const p = railS[s].at(sg * W + wheelS[s].y[i] - y0[s]); if (p) H0 = Math.max(H0, p.z - wheelS[s].z[i]); }
    if (!Number.isFinite(H0)) fail('The wheels do not stand above the rails with these profiles. Check gauge, back-to-back distance B and distance t, and that left and right are not swapped.');

    // place along the track
    const line = centreline(route, y0.L - y0.R, practice), dist = new Float64Array(n);
    for (let i = 0; i < n; i++) dist[i] = d2[i] * toFt - params.offset;
    for (let i = 0; i < n; i++) if (dist[i] < line.first - 1e-9 || dist[i] > line.last + 1e-9) fail(`Wheelset ${wheelset} is at ${dist[i].toFixed(1)} ft at t = ${t[i]} s, outside the stations of ${route.name} (${line.first} to ${line.last} ft). Check the offset and the route file.`);

    const roll = new Float64Array(n); // cross level, from the two rails
    for (let i = 0; i < n; i++) roll[i] = Math.atan2(r.zL[i] - r.zR[i], y0.L + r.yL[i] - y0.R - r.yR[i]);

    const contacts = [], check = { tested: 0, failed: 0, worst: 0, first: -1, sign: 0, firstSign: -1, beside: 0, frames: n };
    for (const side of ['L', 'R']) for (let k = 1; k < 5; k++) {
      const N = take(`N_${side}${k}`); if (!N) continue;
      const c = { side, k, id: side + k, N, names: {} }, absent = [];
      for (const [p] of PARTS) { c.names[p] = map[`${p}_${side}${k}`] || null; if (p !== 'N') { c[p] = take(`${p}_${side}${k}`); if (!c[p]) absent.push(itemOf[`${p}_${side}${k}`].ledger); } }
      const used = N.some(v => v > 0);
      if (absent.length && used) notes.push(`Contact c${k} ${SIDES[side]}: no column for ${absent.join(', ')}, so that part is not drawn.`);
      // signed contact angle: size from the file, sign from the wheel slope and the roll
      c.signed = new Float64Array(n).fill(NaN); c.calc = new Float64Array(n).fill(NaN);
      if (c.ang && c.sw && q.q4) for (let i = 0; i < n; i++) if (N[i] > 0) {
        const p = wheelS[side].at(c.sw[i]); if (!p) { check.beside++; continue; }
        const a = c.calc[i] = p.angle + q.q4[i], off = Math.abs(Math.abs(a) - c.ang[i]) / DEG; check.tested++;
        if (off > check.worst) check.worst = off;
        if (off <= TOLERANCE.contactAngle) { c.signed[i] = Math.sign(a) * c.ang[i]; if (a * (side === 'L' ? 1 : -1) < 0) { check.sign++; if (check.firstSign < 0) check.firstSign = i; } }
        else { check.failed++; if (check.first < 0 || i < check.first) check.first = i; }
      }
      contacts.push(c);
    }
    const count = i => contacts.reduce((m, c) => m + (c.N[i] > 0), 0);
    const changes = []; for (let i = 1; i < n; i++) if (contacts.some(c => (c.N[i] > 0) !== (c.N[i - 1] > 0))) changes.push(i);

    // computed channels for the plots; absent or unknown contacts give a gap
    const sum = (side, f) => { const v = new Float64Array(n); for (let i = 0; i < n; i++) { let s = 0, on = false; for (const c of contacts) if (c.side === side && c.N[i] > 0) { on = true; s += c.FY ? f(c.N[i], c.FY[i], c.signed[i]) : NaN; } v[i] = on ? s : NaN; } return v; };
    const V = {}, L = {}; for (const s of ['L', 'R']) { L[s] = sum(s, (N, F, a) => F * Math.cos(a) - N * Math.sin(a)); V[s] = sum(s, (N, F, a) => N * Math.cos(a) + F * Math.sin(a)); }
    const english = file2.unit === 'Ft', force = english ? 'lb' : 'N', len = english ? 'in' : 'mm', out1 = (v, u) => v.map(x => x / UNITS[u][1]);
    const computed = [];
    for (const s of ['L', 'R']) computed.push(
      { name: `computed:L${s}`, label: `Lateral force on the ${SIDES[s]} wheel, computed (${force})`, unit: force, values: () => out1(L[s], force) }, { name: `computed:V${s}`, label: `Vertical force on the ${SIDES[s]} wheel, computed (${force})`, unit: force, values: () => out1(V[s], force) },
      { name: `computed:LV${s}`, label: `|L/V| ${SIDES[s]} wheel, computed`, unit: null, values: () => L[s].map((v, i) => V[s][i] > 0 ? Math.abs(v) / V[s][i] : NaN) });
    const along = f => () => { const v = new Float64Array(n); for (let i = 0; i < n; i++) v[i] = f(line.design(dist[i])); return v; };
    computed.push({ name: 'computed:roll', label: 'Cross-level roll rollTrk, computed (deg)', unit: 'deg', values: () => roll.map(v => v / DEG) },
      { name: 'computed:se', label: `Superelevation from the route (${len})`, unit: len, values: along(d => d.se / UNITS[len][1]) }, { name: 'computed:kappa', label: 'Curvature from the route (1/m)', unit: '1/m', values: along(d => d.kappa) });

    const speedCol = col('speed'), speed = speedCol ? out.values(speedCol) : null;
    /** Row whose time is nearest to t. */
    const rowAt = time => { let a = 0, b = n - 1; while (b - a > 1) { const m = (a + b) >> 1; if (t[m] <= time) a = m; else b = m; } return time - t[a] <= t[b] - time ? a : b; };

    const section = { L: { rail: railS.L, wheel: wheelS.L }, R: { rail: railS.R, wheel: wheelS.R } };
    /** All that is drawn in frame i, in {trk}, mm. */
    function frame(i) {
      const cr = Math.cos(roll[i]), sr = Math.sin(roll[i]), rail = {};
      for (const s of ['L', 'R']) { const y = y0[s] + r['y' + s][i], z = r['z' + s][i]; rail[s] = { y, z, place: (a, b) => [y + a * cr - b * sr, z + a * sr + b * cr] }; }
      const f = { i, t: t[i], dist: dist[i], trk: line.at(dist[i]), roll: roll[i], rail, speed: speed ? speed[i] : null, speedUnit: speedCol && speedCol.unit, active: [], ws: null };
      if (!lost.length) { const R = rotation(q.q4[i], 0, q.q6[i]); f.ws = { at: [q.q1[i], q.q2[i], H0 + q.q3[i]], R, spin: q.q5[i], roll: q.q4[i], yaw: q.q6[i] }; }
      for (const c of contacts) if (c.N[i] > 0) {
        const o = { side: c.side, k: c.k, id: c.id, N: c.N[i], FX: c.FX ? c.FX[i] : NaN, FY: c.FY ? c.FY[i] : NaN, ang: c.ang ? c.ang[i] : NaN, signed: c.signed[i], calc: c.calc[i], xs: c.xs ? c.xs[i] : NaN, ps: c.ps ? c.ps[i] : NaN,
          aa: c.aa ? c.aa[i] : NaN, bb: c.bb ? c.bb[i] : NaN, sw: c.sw ? c.sw[i] : NaN, sr: c.sr ? c.sr[i] : NaN, point: null, wheelPoint: null };
        const p = section[c.side].rail.at(o.sr); if (p) { const [y, z] = rail[c.side].place(o.sr, p.z); o.point = [(q.q1 ? q.q1[i] : 0) + (o.xs || 0), y, z]; o.slope = p.angle + roll[i]; }
        const w = section[c.side].wheel.at(o.sw); if (w && f.ws) { // the wheel point, turned about the axle by the pitch shift
          const a = turn(rotation(0, o.ps || 0, 0), [0, (c.side === 'L' ? W : -W) + o.sw, w.z]), b = turn(f.ws.R, a); o.wheelPoint = b.map((v, j) => v + f.ws.at[j]);
        }
        f.active.push(o);
      }
      return f;
    }
    /** Forces on the wheel in the cross section [y, z] for a contact of a frame, or null when its angle has no trusted sign. */
    const maxN = contacts.reduce((m, c) => { for (const v of c.N) if (v > m) m = v; return m; }, 0);
    if (check.failed) notes.push(`Contact angle check: ${check.failed} of ${check.tested} values differ from CntANG by more than ${TOLERANCE.contactAngle} deg (largest ${check.worst.toFixed(2)} deg, first at t = ${t[check.first]} s). Force arrows are left out there.`);
    if (check.sign) notes.push(`Contact angle sign: ${check.sign} values have the opposite sign to the one expected (left positive, right negative), first at t = ${t[check.firstSign]} s.`);
    if (check.beside) notes.push(`${check.beside} contact positions lie beside the wheel profile.`);
    const beside = contacts.reduce((m, c) => { if (c.sr) for (let i = 0; i < n; i++) if (c.N[i] > 0 && !(c.sr[i] >= railS[c.side].lo && c.sr[i] <= railS[c.side].hi)) m++; return m; }, 0);
    if (beside) notes.push(`${beside} contact positions lie beside the rail profile and are not drawn.`);
    return { out, wheelset, params, map, route, practice, n, t, dist, q, r, y0, gp, W, H0, line, roll, section, rails, wheels, contacts, check, changes, count, computed, frame, rowAt, maxN, notes, english, units: { force, len }, L, V };
  }
  /** Contact forces on the wheel, turned by the signed contact angle: normal and lateral creep force as [y, z]. */
  function forces(o) {
    if (!Number.isFinite(o.signed)) return null; const c = Math.cos(o.signed), s = Math.sin(o.signed), F = Number.isFinite(o.FY) ? o.FY : 0;
    return { normal: [-o.N * s, o.N * c], creep: [F * c, F * s], total: [F * c - o.N * s, o.N * c + F * s] };
  }

  /** Values of a column for a plot; with gaps, NaN while the contact it belongs to is absent. The normal force stays whole. */
  function plotValues(run, name, gaps) {
    const own = run.computed.find(c => c.name === name); if (own) return own.cache || (own.cache = own.values());
    const c = run.out.get(name), v = run.out.values(c), o = gaps ? contactOf(c) : null; if (!o || o.normal) return v;
    const force = run.out.columns.find(d => { const p = contactOf(d); return p && p.normal && p.side === o.side && p.k === o.k && d.body === c.body; }); if (!force) return v;
    const N = run.out.values(force); return v.map((q, i) => N[i] > 0 ? q : NaN);
  }

  const api = { VERSION, FT, IN, DEG, MRD, LBF, TOLERANCE, UNITS, DataError, real, parseName, kindOf, base, readOut, table, label, contactOf, wheelsets, ITEMS, itemOf, PARTS, propose, missing, readProfile, mirror, surface, gaugePoint, readRoute, centreline, rotation, turn, PARAMS, prepare, forces, plotValues };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.AnimatorCore = api;
})(typeof self !== 'undefined' ? self : this);
