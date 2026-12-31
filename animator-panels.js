/* DYNARAIL Animator: every panel except the 3D view, drawn on a 2D canvas.
 * draw[id](g, w, h, ctx) draws panel `id` into w x h; ctx = {run, frame, ui, color}. The page and the export use the same functions. */
const AnimatorPanels = (() => {
  const C = AnimatorCore, FONT = 'Barlow, system-ui, sans-serif', DASH = [[], [7, 4], [2, 3], [10, 3, 2, 3], [14, 4], [4, 2], [1, 2], [9, 3, 2, 3, 2, 3]];
  const TITLES = { p1: 'Wheelset on track', p2: 'Contacts, rear view', p3: 'Contact patches, top view', p4: 'Plot 4', p5: 'Plot 5', p6: 'Plot 6', p7: 'Plot 7', p8: 'Wheel and rail outlines', p9: 'Contact values', p10: 'Route', p11: 'Contact path on the rails' };
  const kColor = (color, k) => color['run' + k], num = (v, d) => Number.isFinite(v) ? v.toFixed(d).replace(/^-(0\.?0*)$/, '$1').replace('-', '−') : '–';
  const big = v => Number.isFinite(v) ? Math.round(v).toLocaleString('en-US').replace(/,/g, '\u202f').replace('-', '−') : '–';
  const inUnit = (v, u) => v / C.UNITS[u][1];
  /** Round to 1, 2 or 5 times a power of ten. */
  const nice = v => { const p = 10 ** Math.floor(Math.log10(v)), m = v / p; return p * (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10); };
  function text(g, t, x, y, o = {}) { g.font = `${o.weight || 500} ${o.size || 13}px ${FONT}`; g.fillStyle = o.color; g.textAlign = o.align || 'left'; g.textBaseline = o.base || 'alphabetic'; if (o.halo) { g.strokeStyle = o.halo; g.lineWidth = 4; g.lineJoin = 'round'; g.setLineDash([]); g.strokeText(t, x, y); } g.fillText(t, x, y); }
  function arrow(g, x0, y0, x1, y1, color, width = 2.5) {
    const L = Math.hypot(x1 - x0, y1 - y0); if (L < 2) return; const a = Math.atan2(y1 - y0, x1 - x0), h = Math.min(11, L * 0.6); g.setLineDash([]);
    g.strokeStyle = g.fillStyle = color; g.lineWidth = width; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1 - Math.cos(a) * h * 0.8, y1 - Math.sin(a) * h * 0.8); g.stroke();
    g.beginPath(); g.moveTo(x1, y1); g.lineTo(x1 - h * Math.cos(a - 0.4), y1 - h * Math.sin(a - 0.4)); g.lineTo(x1 - h * Math.cos(a + 0.4), y1 - h * Math.sin(a + 0.4)); g.fill();
  }
  /** Marker of contact k: circle, square, triangle, diamond. */
  function mark(g, k, x, y, r, color, rim) {
    g.beginPath(); if (k === 1) g.arc(x, y, r, 0, 7); else { const n = k === 3 ? 3 : 4, a0 = k === 2 ? Math.PI / 4 : -Math.PI / 2, q = r * 1.25; for (let i = 0; i < n; i++) g[i ? 'lineTo' : 'moveTo'](x + q * Math.cos(a0 + 2 * Math.PI * i / n), y + q * Math.sin(a0 + 2 * Math.PI * i / n)); g.closePath(); }
    g.setLineDash([]); g.fillStyle = color; g.fill(); g.strokeStyle = rim; g.lineWidth = 1.5; g.stroke();
  }

  // -------------------------------------------------- p2, p3, p8: both rails
  /** Millimetres of drawing per newton, one value for all contacts, wheels and panels. The largest normal force of the run gets about 40 mm. */
  const forceScale = (run, ui) => { const u = run.units.force, per = nice(inUnit(run.maxN || 1, u) / 40 / (ui.arrows || 1)); return { mm: v => inUnit(v, u) / per, per, text: `Force arrows: 1 mm = ${per >= 1 ? big(per) : per} ${u === 'N' ? 'N' : 'lb'}` }; };
  /** Two views side by side with one scale. f(side, X, Y, scale, box): X, Y map y (left) and the second axis (up) to pixels. */
  function pair(g, w, h, ctx, id, span, f) {
    const { run, ui, color } = ctx, top = 22, foot = 20, W = w / 2, H = h - top - foot, view = ui.views[id] || { zoom: 1, x: 0, y: 0 };
    let k = Infinity; for (const s of ['L', 'R']) k = Math.min(k, W / (span[s].hi - span[s].lo), H / (span.top - span.bottom)); k *= view.zoom;
    ['L', 'R'].forEach((s, j) => {
      const cx = W * (j + 0.5) + view.x * (view.mirror && j ? -1 : 1), my = run.y0[s] + (span[s].lo + span[s].hi) / 2, mz = (span.top + span.bottom) / 2;
      g.save(); g.beginPath(); g.rect(W * j, top, W, H); g.clip(); f(s, y => cx - (y - my) * k, z => top + H / 2 + view.y - (z - mz) * k, k, { x: W * j, y: top, w: W, h: H }); g.restore();
      text(g, s === 'L' ? 'Left rail' : 'Right rail', W * j + 10, 15, { color: color.ink, weight: 600 });
    });
    g.strokeStyle = color.line; g.lineWidth = 1; g.setLineDash([]); g.beginPath(); g.moveTo(W, 6); g.lineTo(W, h - foot); g.stroke();
    const bar = nice(60 / k), px = bar * k; g.strokeStyle = color.soft; g.lineWidth = 2; g.beginPath(); g.moveTo(10, h - 7); g.lineTo(10 + px, h - 7); g.stroke(); text(g, `${bar} mm`, 16 + px, h - 4, { color: color.soft, size: 12 }); return 16 + px + 50;
  }
  const crossSpan = run => { const o = { top: 50, bottom: -40 }; for (const s of ['L', 'R']) { const r = run.section[s].rail; o[s] = { lo: r.lo - 26, hi: r.hi + 26 }; } return o; };
  function outline(g, X, Y, place, p) { g.beginPath(); for (let i = 0; i < p.y.length; i++) { const [a, b] = place(p.y[i], p.z[i]); g[i ? 'lineTo' : 'moveTo'](X(a), Y(b)); } }
  function railShape(g, X, Y, ctx, s) {
    const { run, frame, color } = ctx, r = run.section[s].rail, y0 = run.y0[s];
    g.setLineDash([]); outline(g, X, Y, frame.rail[s].place, r); g.fillStyle = color.rail; g.fill(); g.strokeStyle = color.ink; g.lineWidth = 1.6; g.stroke();
    if (Math.hypot(frame.rail[s].y - y0, frame.rail[s].z) > 0.05) { g.setLineDash([3, 4]); outline(g, X, Y, (a, b) => [y0 + a, b], r); g.strokeStyle = color.soft; g.lineWidth = 1; g.stroke(); }
  }
  function drawForces(g, X, Y, k, ctx, o, S) {
    const F = C.forces(o), [, y, z] = o.point, c = kColor(ctx.color, o.k); if (!F) return;
    const put = ([a, b], col, wide) => arrow(g, X(y), Y(z), X(y + S.mm(a)), Y(z + S.mm(b)), col, wide), kind = ctx.ui.vectors;
    if (kind === 'contact') { put(F.creep, c, 2); put(F.normal, c, 3); } else if (kind === 'track') { put([F.total[0], 0], c, 2); put([0, F.total[1]], c, 3); } else if (kind === 'total') put(F.total, c, 3);
  }
  const VECTORS = { contact: 'Normal and lateral creep force', track: 'Lateral and vertical force', total: 'Resultant', none: 'No arrows' };

  function cross(g, w, h, ctx, id, wheels) {
    const { run, frame, color, ui } = ctx, S = forceScale(run, ui);
    const x = pair(g, w, h, ctx, id, crossSpan(run), (s, X, Y, k, box) => {
      railShape(g, X, Y, ctx, s); const here = frame.active.filter(o => o.side === s);
      if (wheels && frame.ws) {
        const sg = s === 'L' ? 1 : -1, wheel = run.section[s].wheel, place = (a, b) => { const p = C.turn(frame.ws.R, [0, sg * run.W + a, b]); return [p[1] + frame.ws.at[1], p[2] + frame.ws.at[2]]; };
        g.setLineDash([]); outline(g, X, Y, place, wheel); const [a, b] = place(wheel.y[wheel.y.length - 1], wheel.z[wheel.y.length - 1]), [c, d] = place(wheel.y[0], wheel.z[0]);
        g.strokeStyle = color.ink; g.lineWidth = 1.6; g.stroke(); g.lineTo(X(a), Y(b + 200)); g.lineTo(X(c), Y(d + 200)); g.closePath(); g.globalAlpha = 0.45; g.fillStyle = color.wheel; g.fill(); g.globalAlpha = 1;
      }
      const seen = here.filter(o => o.point);
      seen.forEach(o => drawForces(g, X, Y, k, ctx, o, S)); [...seen].reverse().forEach(o => mark(g, o.k, X(o.point[1]), Y(o.point[2]), 5, kColor(color, o.k), color.panel));
      here.forEach((o, i) => { const y = box.y + box.h - 8 - 17 * (here.length - 1 - i), t = `c${o.k}  ${big(inUnit(o.N, run.units.force))} ${run.units.force}  ${Number.isFinite(o.signed) ? num(o.signed / C.DEG, 1) + '°' : Number.isFinite(o.ang) ? num(o.ang / C.DEG, 1) + '°, sign unknown' : ''}`; mark(g, o.k, box.x + 15, y - 4, 4, kColor(color, o.k), color.panel); text(g, t, box.x + 25, y, { color: color.ink, halo: color.panel }); });
      if (!here.length) text(g, 'No contact', box.x + 10, box.y + box.h - 8, { color: color.soft });
    });
    if (ui.vectors !== 'none') text(g, S.text, w - 8, h - 4, { color: color.soft, size: 12, align: 'right' }); return x;
  }

  function patches(g, w, h, ctx) {
    const { run, frame, color, ui } = ctx, span = { top: 1, bottom: -1 }; let reach = 12;
    for (const s of ['L', 'R']) { const r = run.section[s].rail; span[s] = { lo: r.lo - 4, hi: r.hi + 4 }; }
    reach = run.patchReach || (run.patchReach = Math.max(12, ...run.contacts.map(c => { let m = 0; for (let i = 0; i < run.n; i++) if (c.N[i] > 0) m = Math.max(m, Math.abs(c.xs ? c.xs[i] : 0) + (c.aa ? c.aa[i] : 0)); return m; })) * 1.15);
    span.top = reach; span.bottom = -reach; const per = nice(inUnit(run.maxN || 1, run.units.force) / 60 / (ui.arrows || 1));
    pair(g, w, h, ctx, 'p3', span, (s, X, Y, k, box) => {
      const r = run.section[s].rail, R = frame.rail[s], a = X(R.place(r.lo, 0)[0]), b = X(R.place(r.hi, 0)[0]);
      const sh = g.createLinearGradient(a, 0, b, 0); [[0, 0.16], [0.18, 0], [0.82, 0], [1, 0.16]].forEach(([q, v]) => sh.addColorStop(q, `rgba(0,0,0,${v})`));
      g.fillStyle = color.rail; g.fillRect(b, box.y, a - b, box.h); g.fillStyle = sh; g.fillRect(b, box.y, a - b, box.h);
      g.strokeStyle = color.ink; g.lineWidth = 1.4; g.setLineDash([]); g.beginPath(); for (const x of [a, b]) { g.moveTo(x, box.y); g.lineTo(x, box.y + box.h); } g.stroke();
      const top = X(R.place(0, 0)[0]); g.strokeStyle = color.soft; g.lineWidth = 1; g.setLineDash([8, 5]); g.beginPath(); g.moveTo(top, box.y); g.lineTo(top, box.y + box.h); g.stroke(); // rail top
      g.setLineDash([3, 4]); g.beginPath(); g.moveTo(box.x, Y(0)); g.lineTo(box.x + box.w, Y(0)); g.stroke(); // cross-section plane of the wheelset
      const here = frame.active.filter(o => o.side === s && o.point);
      for (const o of here) {
        const x = X(o.point[1]), y = Y(o.xs || 0), c = kColor(color, o.k), rx = o.bb * k, ry = o.aa * k;
        if (rx > 0 && ry > 0) {
          g.beginPath(); g.ellipse(x, y, rx, ry, 0, 0, 7); g.setLineDash([]);
          if (ui.pressure) { // Hertz: the pressure falls from the centre to the rim as an ellipse
            g.save(); g.clip(); g.translate(x, y); g.scale(rx, ry); const q = g.createRadialGradient(0, 0, 0, 0, 0, 1); for (let i = 0; i <= 8; i++) q.addColorStop(i / 8, heat(Math.sqrt(1 - (i / 8) ** 2) * hertz(o) / run.p0)); g.globalAlpha = 0.85; g.fillStyle = q; g.fillRect(-1, -1, 2, 2); g.restore(); g.beginPath(); g.ellipse(x, y, rx, ry, 0, 0, 7);
          } else { g.globalAlpha = 0.42; g.fillStyle = c; g.fill(); g.globalAlpha = 1; }
          g.strokeStyle = c; g.lineWidth = 2.2; g.stroke();
        }
        if (ui.vectors !== 'none' && Number.isFinite(o.FX) && Number.isFinite(o.FY)) { const f = v => inUnit(v, run.units.force) / per * k; arrow(g, x, y, x - f(o.FY), y - f(o.FX), color.ink, 1.8); }
        mark(g, o.k, x, y, 3, c, color.panel);
      }
      here.forEach((o, i) => { const y = box.y + box.h - 8 - 17 * (here.length - 1 - i); mark(g, o.k, box.x + 15, y - 4, 4, kColor(color, o.k), color.panel); text(g, `c${o.k}  ${num(2 * o.aa, 1)} × ${num(2 * o.bb, 1)} mm${w > 560 ? `, shift ${num(o.xs, 1)} mm` : ''}${ui.pressure ? `, ${num(hertz(o), 0)} MPa` : ''}`, box.x + 25, y, { color: color.ink, halo: color.panel }); });
      if (!here.length) text(g, 'No contact', box.x + 10, box.y + box.h - 8, { color: color.soft });
    });
    text(g, ui.vectors !== 'none' ? `${w > 420 ? 'Creep force: ' : ''}1 mm = ${per >= 1 ? big(per) : per} ${run.units.force}. Forward is up.` : 'Forward is up.', w - 8, h - 4, { color: color.soft, size: 12, align: 'right' });
  }
  const hertz = o => 1.5 * o.N / (Math.PI * o.aa * o.bb); // peak pressure of an elliptical patch [MPa = N/mm2]
  const STOPS = [[0, [38, 70, 160]], [0.3, [38, 160, 190]], [0.55, [120, 200, 90]], [0.78, [250, 205, 60]], [1, [215, 40, 40]]];
  function heat(v) { v = Math.min(Math.max(v, 0), 1); let i = 1; while (STOPS[i][0] < v) i++; const [a, p] = STOPS[i - 1], [b, q] = STOPS[i], f = (v - a) / (b - a); return `rgb(${p.map((c, j) => Math.round(c + f * (q[j] - c)))})`; }

  // --------------------------------------------------------- p4 to p7: plots
  const ticks = (lo, hi, n) => { const s = nice((hi - lo) / n), o = []; for (let v = Math.ceil(lo / s - 1e-9) * s; v <= hi + s * 1e-9; v += s) o.push(Math.abs(v) < s * 1e-6 ? 0 : v); return [o, Math.max(0, -Math.floor(Math.log10(s) + 1e-9))]; };
  function curvesOf(run, plot) {
    return plot.names.map(name => { const own = run.computed.find(c => c.name === name), c = own || run.out.get(name); return c ? { name, unit: c.unit || '', label: own ? own.label : C.label(c), v: C.plotValues(run, name, plot.gaps) } : null; }).filter(Boolean);
  }
  const AXIS = ['run1', 'run2', 'run3'];
  function layoutPlot(g, w, h, run, plot, span) {
    const curves = curvesOf(run, plot), units = [...new Set(curves.map(c => c.unit))], a = run.rowAt(span[0]), b = run.rowAt(span[1]);
    g.font = `500 12px ${FONT}`; let x = 10, rows = curves.length ? 1 : 0; const legend = curves.map(c => { const wide = 26 + g.measureText(c.label).width + 14; if (x + wide > w && x > 10) { x = 10; rows++; } const at = { x, row: rows - 1 }; x += wide; return at; });
    const axes = units.map((u, j) => {
      let lo = Infinity, hi = -Infinity; for (const c of curves) if (c.unit === u) for (let i = a; i <= b; i++) { const v = c.v[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
      if (!(lo <= hi)) { lo = 0; hi = 1; } const m = (hi - lo) || Math.abs(hi) || 1; lo -= 0.07 * m; hi += 0.07 * m; return { u, lo, hi, color: AXIS[j] };
    });
    const box = { l: 58, r: w - 12 - (axes.length > 1 ? 44 : 0) - (axes.length > 2 ? 52 : 0), t: 6 + 17 * rows + (axes.length ? 14 : 0), b: h - 34 };
    axes.forEach(q => { q.y = v => box.b - (v - q.lo) / (q.hi - q.lo) * (box.b - box.t); });
    return { curves, axes, box, legend, a, b, x: t => box.l + (t - span[0]) / (span[1] - span[0] || 1) * (box.r - box.l) };
  }
  function drawCurves(g, w, h, L, run, span, color) {
    const { curves, axes, box } = L; g.setLineDash([]);
    const [tt, td] = ticks(span[0], span[1], Math.max(3, (box.r - box.l) / 80)); g.strokeStyle = color.line; g.lineWidth = 1;
    for (const t of tt) { const x = L.x(t); g.beginPath(); g.moveTo(x, box.t); g.lineTo(x, box.b); g.stroke(); text(g, t.toFixed(td), x, box.b + 15, { color: color.soft, size: 12, align: 'center' }); }
    text(g, 'Time (Sec)', (box.l + box.r) / 2, h - 5, { color: color.soft, size: 12, align: 'center' });
    axes.forEach((q, j) => {
      const x = j === 0 ? box.l : box.r + (j === 2 ? 50 : 0), side = j ? 1 : -1, c = color[q.color], [ys, d] = ticks(q.lo, q.hi, Math.max(2, (box.b - box.t) / 34));
      if (!j) { g.strokeStyle = color.line; for (const v of ys) { g.beginPath(); g.moveTo(box.l, q.y(v)); g.lineTo(box.r, q.y(v)); g.stroke(); } }
      g.strokeStyle = c; g.lineWidth = 1.5; g.beginPath(); g.moveTo(x, box.t); g.lineTo(x, box.b); g.stroke(); const large = Math.max(Math.abs(q.lo), Math.abs(q.hi)) >= 1e5, wee = Math.max(Math.abs(q.lo), Math.abs(q.hi)) < 1e-2;
      for (const v of ys) text(g, wee ? v.toExponential(0) : large ? `${+(v / 1e3).toFixed(1)}k` : v.toFixed(d).replace('-', '−'), x + side * 5, q.y(v), { color: c, size: 12, align: j ? 'left' : 'right', base: 'middle' });
      if (q.u) text(g, q.u, x + side * 5, box.t - 5, { color: c, size: 12, weight: 600, align: j ? 'left' : 'right' });
    });
    g.save(); g.beginPath(); g.rect(box.l, box.t - 2, box.r - box.l, box.b - box.t + 4); g.clip(); const seen = {};
    curves.forEach((c, m) => {
      const q = axes.find(z => z.u === c.unit), style = seen[c.unit] = (seen[c.unit] || 0) + 1; c.dash = DASH[(style - 1) % DASH.length]; c.color = color[q.color];
      g.strokeStyle = c.color; g.lineWidth = 1.7; g.lineJoin = 'round'; g.setLineDash(c.dash); g.beginPath();
      // more rows than pixels: the first, lowest, highest and last value of each pixel column are drawn, so no peak is lost
      let pen = false, col = null, first, lo, hi, end; const flush = () => { if (col === null) return; g[pen ? 'lineTo' : 'moveTo'](col, q.y(first)); if (hi !== lo) { g.lineTo(col, q.y(lo)); g.lineTo(col, q.y(hi)); g.lineTo(col, q.y(end)); } else g.lineTo(col + 0.01, q.y(end)); pen = true; col = null; };
      const dense = (L.b - L.a) > 2 * (box.r - box.l);
      for (let i = Math.max(0, L.a - 1); i <= Math.min(run.n - 1, L.b + 1); i++) {
        const v = c.v[i]; if (!Number.isFinite(v)) { flush(); pen = false; continue; } const x = dense ? Math.round(L.x(run.t[i])) : L.x(run.t[i]);
        if (!dense) { const alone = !pen && !Number.isFinite(c.v[i + 1]); g[pen ? 'lineTo' : 'moveTo'](x, q.y(v)); if (alone) g.lineTo(x + 1.5, q.y(v)); pen = true; continue; }
        if (x !== col) { flush(); col = x; first = lo = hi = end = v; } else { if (v < lo) lo = v; if (v > hi) hi = v; end = v; }
      }
      flush(); g.stroke(); const at = L.legend[m]; at.c = c;
    });
    g.restore();
    L.legend.forEach(({ x, row, c }) => { const y = 15 + 17 * row; g.setLineDash(c.dash); g.strokeStyle = c.color; g.lineWidth = 2; g.beginPath(); g.moveTo(x, y - 4); g.lineTo(x + 20, y - 4); g.stroke(); text(g, c.label, x + 26, y, { color: color.ink, size: 12 }); });
    g.setLineDash([]);
  }
  const store = new Map();
  function plot(g, w, h, ctx, id) {
    const { run, frame, ui, color } = ctx, p = ui.plots[id], span = ui.span, scale = g.getTransform().a;
    const key = JSON.stringify([w, h, scale, p.names, p.gaps, span, color.ink]), slot = `${id}${ctx.filming ? 'film' : ''}`; let s = store.get(slot);
    if (!s || s.key !== key || s.run !== run) { // the curves do not change from frame to frame
      const c = document.createElement('canvas'); c.width = Math.ceil(w * scale); c.height = Math.ceil(h * scale); const q = c.getContext('2d'); q.scale(scale, scale); const L = layoutPlot(q, w, h, run, p, span); drawCurves(q, w, h, L, run, span, color); store.set(slot, s = { key, run, c, L });
    }
    g.drawImage(s.c, 0, 0, w, h); const { box, curves, axes } = s.L;
    if (!curves.length) { text(g, 'No channel chosen', w / 2, h / 2, { color: color.soft, align: 'center' }); return; }
    const x = s.L.x(frame.t);
    if (x >= box.l - 0.5 && x <= box.r + 0.5) { g.strokeStyle = color.accent; g.lineWidth = 2; g.setLineDash([]); g.beginPath(); g.moveTo(x, box.t); g.lineTo(x, box.b); g.stroke(); for (const c of curves) { const v = c.v[frame.i]; if (Number.isFinite(v)) { g.beginPath(); g.arc(x, axes.find(q => q.u === c.unit).y(v), 3.2, 0, 7); g.fillStyle = c.color; g.fill(); } } }
    if (p.read !== undefined && p.read !== null) { // clicked point
      const i = run.rowAt(p.read), px = s.L.x(run.t[i]); if (px >= box.l - 0.5 && px <= box.r + 0.5) {
        g.strokeStyle = color.ink; g.lineWidth = 1; g.setLineDash([4, 3]); g.beginPath(); g.moveTo(px, box.t); g.lineTo(px, box.b); g.stroke(); g.setLineDash([]);
        const lines = [`t = ${run.t[i]} Sec`, ...curves.map(c => `${c.label}: ${Number.isFinite(c.v[i]) ? +c.v[i].toPrecision(7) : 'no contact'}`)]; g.font = `500 12px ${FONT}`; const wide = Math.max(...lines.map(l => g.measureText(l).width)) + 16, tall = lines.length * 16 + 10, bx = px + 8 + wide > w ? Math.max(2, px - 8 - wide) : px + 8, by = Math.min(box.t + 4, h - tall - 2);
        g.fillStyle = color.panel; g.strokeStyle = color.ink; g.beginPath(); g.rect(bx, by, wide, tall); g.fill(); g.stroke(); lines.forEach((l, j) => text(g, l, bx + 8, by + 17 + 16 * j, { color: j ? curves[j - 1].color : color.ink, size: 12, weight: 600 }));
      }
    }
  }
  /** Time under a pixel of a plot, or null outside its axes. */
  const timeAt = (id, x, span) => { const s = store.get(id); if (!s) return null; const { l, r } = s.L.box; return x < l - 4 || x > r + 4 ? null : span[0] + Math.min(Math.max((x - l) / (r - l), 0), 1) * (span[1] - span[0]); };

  // ---------------------------------------------------- p9: contact values
  function values(g, w, h, ctx) {
    const { run, frame, color } = ctx, u = run.units.force, head = ['Contact', `Nc (${u})`, `FXc (${u})`, `FYc (${u})`, 'angle (deg)', 'xSHFT (mm)', 'PtchSHFT (deg)', 'AA (mm)', 'BB (mm)', 's wheel (mm)', 's rail (mm)'];
    const f = v => big(inUnit(v, u)), rows = frame.active.map(o => [o, `${o.side === 'L' ? 'Left' : 'Right'} c${o.k}`, f(o.N), f(o.FX), f(o.FY), num((Number.isFinite(o.signed) ? o.signed : o.ang) / C.DEG, 2), num(o.xs, 2), num(o.ps / C.DEG, 3), num(o.aa, 2), num(o.bb, 2), num(o.sw, 2), num(o.sr, 2)]);
    const flip = w < 1060, n = flip ? 8 : head.length, size = 12.5; // narrow: one column per contact
    if (flip) { const lab = 104, cw = Math.max(60, (w - lab - 10) / Math.max(rows.length, 1)), rh = Math.min(21, (h - 46) / head.length); head.forEach((t, i) => text(g, i ? t : '', 10, 18 + rh * i, { color: color.soft, size })); rows.forEach((r, j) => { const x = lab + cw * (j + 1); mark(g, r[0].k, x - 50, 14, 4, kColor(color, r[0].k), color.panel); r.slice(1).forEach((t, i) => text(g, t, x, 18 + rh * i, { color: color.ink, size, align: 'right', weight: i ? 500 : 600 })); }); }
    else { const cw = (w - 20) / n; head.forEach((t, i) => text(g, t, i ? 10 + cw * (i + 1) : 10, 20, { color: color.soft, size, align: i ? 'right' : 'left' })); rows.forEach((r, j) => { const y = 44 + 22 * j; g.strokeStyle = color.line; g.lineWidth = 1; g.setLineDash([]); g.beginPath(); g.moveTo(10, y - 16); g.lineTo(w - 10, y - 16); g.stroke(); mark(g, r[0].k, 15, y - 4, 4, kColor(color, r[0].k), color.panel); r.slice(1).forEach((t, i) => text(g, t, i ? 10 + cw * (i + 1) : 26, y, { color: color.ink, size, align: i ? 'right' : 'left' })); }); }
    const lv = ['L', 'R'].map(s => { const v = run.V[s][frame.i], l = run.L[s][frame.i]; return `${s === 'L' ? 'left' : 'right'} ${v > 0 ? num(Math.abs(l) / v, 3) : '–'}`; }); text(g, `|L/V| computed: ${lv.join(', ')}`, 10, h - 8, { color: color.ink, weight: 600, size: 13 });
  }

  // ------------------------------------------------------------ p10: route
  function route(g, w, h, ctx) {
    const { run, frame, color } = ctx, { line } = run, len = run.units.len, m = 240, k0 = Math.max(line.first, 0) === line.first ? line.first : line.first;
    const pts = run.map3 || (run.map3 = Array.from({ length: m + 1 }, (_, i) => { const d = k0 + (line.last - k0) * i / m; return { d, ...line.at(d) }; }));
    const hp = h * 0.5, xs = pts.map(p => p.x), ys = pts.map(p => p.y), [a, b, c, d] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)], k = Math.min((w - 30) / (b - a || 1), (hp - 44) / (d - c || 1)), X = p => (w - (b - a) * k) / 2 + (p.x - a) * k, Y = p => 22 + (hp - 34) / 2 + ((c + d) / 2 - p.y) * k;
    text(g, 'Plan view of the centreline', 10, 15, { color: color.soft, size: 12 }); g.setLineDash([]); g.strokeStyle = color.ink; g.lineWidth = 3; g.beginPath(); pts.forEach((p, i) => g[i ? 'lineTo' : 'moveTo'](X(p), Y(p))); g.stroke(); mark(g, 1, X(frame.trk), Y(frame.trk), 6, color.accent, color.panel);
    const l = 52, r = w - 52, t = hp + 20, e = h - 34, x = q => l + (q - line.first) / (line.last - line.first) * (r - l), S = run.route.stations, hasGrade = S.some(s => s[3]);
    [['degree of curve', S.map(s => s[1]), 'run1', 0], [`superelevation (${len})`, S.map(s => len === 'in' ? s[2] : s[2] * C.IN), 'run2', 1], ...(hasGrade ? [['grade (%)', S.map(s => s[3]), 'run3', 2]] : [])].forEach(([name, v, col, j]) => {
      const top = Math.max(1e-6, ...v.map(Math.abs)) * 1.1, y = q => (t + e) / 2 - q / top * (e - t) / 2, c1 = color[col]; g.strokeStyle = c1; g.lineWidth = 2; g.setLineDash(j ? [6, 4] : []); g.beginPath(); v.forEach((q, i) => g[i ? 'lineTo' : 'moveTo'](x(S[i][0]), y(q))); g.stroke();
      if (j < 2) for (const q of [-1, 0, 1]) text(g, num(q * top / 1.1, 1), j ? r + 5 : l - 5, y(q * top / 1.1), { color: c1, size: 12, align: j ? 'left' : 'right', base: 'middle' }); text(g, name, [l, r, (l + r) / 2][j], t - 8, { color: c1, size: 12, weight: 600, align: ['left', 'right', 'center'][j] });
    });
    g.setLineDash([]); const [tt, td] = ticks(line.first, line.last, w / 90); tt.forEach(q => text(g, q.toFixed(td), x(q), e + 15, { color: color.soft, size: 12, align: 'center' })); text(g, 'Distance (Ft)', (l + r) / 2, h - 5, { color: color.soft, size: 12, align: 'center' });
    g.strokeStyle = color.accent; g.lineWidth = 2; g.beginPath(); g.moveTo(x(frame.dist), t); g.lineTo(x(frame.dist), e); g.stroke();
  }

  // ----------------------------------------------------- p11: contact path
  function path(g, w, h, ctx) {
    const { run, frame, ui, color } = ctx, span = ui.span, hh = h - 34; const X = t => 52 + (t - span[0]) / (span[1] - span[0] || 1) * (w - 64); g.setLineDash([]);
    ['L', 'R'].forEach((s, j) => {
      const r = run.section[s].rail, t = hh / 2 * j + 20, b = hh / 2 * (j + 1) - 6, Y = q => t + (r.hi - q) / (r.hi - r.lo) * (b - t); g.fillStyle = color.rail; g.globalAlpha = 0.35; g.fillRect(52, t, w - 64, b - t); g.globalAlpha = 1;
      text(g, `${s === 'L' ? 'Left' : 'Right'} rail, s (mm)${w > 520 ? ', wider where the normal force is larger' : ''}`, 52, t - 6, { color: color.soft, size: 12 }); ticks(r.lo, r.hi, 4)[0].forEach(v => text(g, num(v, 0), 46, Y(v), { color: color.soft, size: 12, align: 'right', base: 'middle' }));
      const a = run.rowAt(span[0]), e = run.rowAt(span[1]), step = Math.max(1, Math.floor((e - a) / (w * 2)));
      for (const c of run.contacts) if (c.side === s && c.sr) { g.fillStyle = kColor(color, c.k); for (let i = a; i <= e; i += step) if (c.N[i] > 0) { const d = 1.2 + 4 * c.N[i] / run.maxN; g.fillRect(X(run.t[i]) - 0.8, Y(c.sr[i]) - d / 2, 1.6, d); } }
      for (const o of frame.active) if (o.side === s) mark(g, o.k, X(frame.t), Y(o.sr), 5, kColor(color, o.k), color.panel);
    });
    ticks(span[0], span[1], w / 90)[0].forEach(q => text(g, String(+q.toFixed(4)), X(q), hh + 13, { color: color.soft, size: 12, align: 'center' })); text(g, 'Time (Sec)', w / 2, h - 5, { color: color.soft, size: 12, align: 'center' });
    const x = X(frame.t); if (x >= 52 && x <= w - 12) { g.strokeStyle = color.accent; g.lineWidth = 1.5; g.beginPath(); g.moveTo(x, 16); g.lineTo(x, hh - 4); g.stroke(); }
  }

  /** Time, distance and track data over the 3D view. */
  function readout(g, w, h, ctx) {
    const { run, frame, ui } = ctx, si = !run.english, T = frame.trk, rows = [['Time', `${frame.t.toFixed(3)} Sec`], [`Distance, wheelset ${run.wheelset}`, si ? `${num(frame.dist * C.FT, 2)} M` : `${num(frame.dist, 2)} Ft`]];
    if (frame.speed !== null) rows.push(['Forward speed', `${num(frame.speed, 2)} ${frame.speedUnit}`]);
    rows.push(['Superelevation', si ? `${num(T.se, 1)} mm` : `${num(T.se / C.IN, 2)} in`], ['Curvature', T.degree ? `${num(Math.abs(T.degree), 2)}° ${T.degree > 0 ? 'left' : 'right'}` : 'tangent']); if (T.grade) rows.push(['Grade', `${num(T.grade, 2)} %`]);
    rows.push(['Cross-level roll', `${num(frame.roll / C.DEG, 3)}°`]);
    if (ui.motion > 1) rows.push(['Motion exaggerated', `${ui.motion}×`]);
    g.font = `500 13px ${FONT}`; const a = Math.max(...rows.map(r => g.measureText(r[0]).width)), b = Math.max(...rows.map(r => g.measureText(r[1]).width)), W = a + b + 34; g.fillStyle = 'rgba(20,24,28,.78)'; g.beginPath(); g.roundRect(8, 8, W, rows.length * 17 + 12, 5); g.fill();
    rows.forEach(([p, q], i) => { text(g, p, 18, 27 + 17 * i, { color: '#d3d9de' }); text(g, q, W - 2, 27 + 17 * i, { color: '#fff', weight: 600, align: 'right' }); });
  }

  const draw = { p2: (g, w, h, c) => cross(g, w, h, c, 'p2', false), p3: patches, p8: (g, w, h, c) => cross(g, w, h, c, 'p8', true), p9: values, p10: route, p11: path };
  for (const id of ['p4', 'p5', 'p6', 'p7']) draw[id] = (g, w, h, c) => plot(g, w, h, c, id);

  /** Places the panels that are on in W x H: 3D and drawings above, plots below; whatever is on fills the space. */
  function layout(on, W, H, gap = 8) {
    const out = {}, plots = ['p4', 'p5', 'p6', 'p7'].filter(p => on[p]), views = ['p2', 'p3', 'p8', 'p9', 'p10', 'p11'].filter(p => on[p]), top = on.p1 || views.length;
    const grid = (ids, x, y, w, h, cols) => { const rows = Math.ceil(ids.length / cols); ids.forEach((id, i) => { const r = Math.floor(i / cols), n = Math.min(cols, ids.length - r * cols), cw = (w - gap * (n - 1)) / n, rh = (h - gap * (rows - 1)) / rows; out[id] = { x: x + (i % cols) * (cw + gap), y: y + r * (rh + gap), w: cw, h: rh }; }); };
    const ht = !plots.length ? H : top ? Math.round(H * (views.length > 4 ? 0.7 : 0.63)) - gap : 0;
    if (top) { const wide = !views.length ? W : on.p1 ? Math.round(W * (views.length > 2 ? 0.34 : 0.46)) : -gap; if (on.p1) out.p1 = { x: 0, y: 0, w: wide, h: ht }; if (views.length) grid(views, wide + gap, 0, W - wide - gap, ht, Math.ceil(views.length / (views.length > 1 ? 2 : 1))); }
    if (plots.length) grid(plots, 0, top ? ht + gap : 0, W, top ? H - ht - gap : H, top ? plots.length : Math.min(2, plots.length)); return out;
  }
  return { draw, readout, layout, TITLES, VECTORS, timeAt, curvesOf, forceScale, text, hertz, FONT, forget: () => store.clear() };
})();
