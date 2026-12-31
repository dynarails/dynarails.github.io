/* Cross-section drawings and time charts. */
const RailPlots = (() => {
  /** True-scale slice through one wheel and rail, seen from behind. */
  function section(canvas, geo, side) {
    const g = canvas.getContext('2d');
    return (st, z0, dy, dz, strips) => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2), W = canvas.clientWidth, H = canvas.clientHeight;
      if (!W) return;
      if (canvas.width !== Math.round(W * dpr)) { canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); }
      const k = W / 0.165, cy = side * (geo.y0 - 0.008), X = y => W / 2 + (y - cy) * k, Y = z => H * 0.56 + z * k;
      g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
      g.lineWidth = 1.5; g.strokeStyle = '#14181c';
      // rail
      const ru = geo.rail_u, rh = geo.rail_h;
      g.beginPath(); g.moveTo(X(side * (geo.y0 + ru[0]) + dy), H + 5);
      for (let i = 0; i < ru.length; i += 8) if (rh[i] > -0.0375) g.lineTo(X(side * (geo.y0 + ru[i]) + dy), Y(-rh[i] + dz));
      g.lineTo(X(side * (geo.y0 + ru[ru.length - 1]) + dy), H + 5); g.closePath(); g.fillStyle = '#8f9aa4'; g.fill(); g.stroke();
      // wheel
      const wu = geo.wheel_u, wr = geo.wheel_r, c = Math.cos(st.phi), s = Math.sin(st.phi), zc = z0 + st.z, n = wu.length;
      const at = (u, r) => { const a = side * (geo.a0 + u); return [X(st.y + a * c - r * s), Y(zc + a * s + r * c)]; };
      g.beginPath(); g.moveTo(...at(wu[0], 0.3));
      for (let i = 0; i < n; i += 8) g.lineTo(...at(wu[i], wr[i]));
      g.lineTo(...at(wu[n - 1], wr[n - 1])); g.lineTo(...at(wu[n - 1], 0.3)); g.closePath(); g.fillStyle = '#f6f8f9'; g.fill(); g.stroke();
      // patches
      for (const p of st.patches) {
        if (!p || !(p.N > 200) || Math.sign(p.ry) !== side) continue;
        const px = X(st.y + p.ry), py = Y(zc + p.rz), ux = Math.cos(p.delta), uy = Math.sin(p.delta), b = p.b * k;
        g.strokeStyle = g.fillStyle = '#d4102b'; g.lineCap = 'round';
        if (!strips) { g.lineWidth = 7; g.beginPath(); g.moveTo(px - ux * b, py - uy * b); g.lineTo(px + ux * b, py + uy * b); g.stroke(); }
        const F = Math.hypot(p.Fy, p.Fz), L = F / 80e3 * H * 0.36, ex = -p.Fy / F, ey = -p.Fz / F;
        g.lineWidth = 3; g.beginPath(); g.moveTo(px, py); g.lineTo(px + ex * L, py + ey * L); g.stroke();
        g.beginPath(); g.moveTo(px + ex * (L + 13), py + ey * (L + 13)); g.lineTo(px + ex * L - ey * 7, py + ey * L + ex * 7); g.lineTo(px + ex * L + ey * 7, py + ey * L - ex * 7); g.fill();
      }
      if (strips) { // the contact follows the curved surface; thickness shows the pressure
        g.fillStyle = '#d4102b'; const top = strips.reduce((m, q) => Math.max(m, q.p0), 1);
        for (const run of RailSim.stripRuns(strips)) {
          const place = (q, along, out) => [X(st.y + q.ry) + q.nz * along * k - q.ny * out, Y(zc + q.rz) - q.ny * along * k - q.nz * out]; // px outwards from the rail
          const first = run[0], last = run[run.length - 1], e = q => q.wide * RailSim.STRIP / 2, lift = q => 2 + 6 * q.p0 / top, dir = side; // strips run outwards from the flange
          g.beginPath(); g.moveTo(...place(first, -dir * e(first), 1)); for (const q of run) g.lineTo(...place(q, 0, lift(q)));
          g.lineTo(...place(last, dir * e(last), 1)); g.lineTo(...place(last, dir * e(last), -1.5)); for (const q of run.slice().reverse()) g.lineTo(...place(q, 0, -2)); g.lineTo(...place(first, -dir * e(first), -1.5)); g.fill();
        }
      }
      // 20 mm scale
      g.strokeStyle = g.fillStyle = '#14181c'; g.lineWidth = 2; const x0 = side > 0 ? W - 14 - 0.02 * k : 14; g.beginPath(); g.moveTo(x0, H - 14); g.lineTo(x0 + 0.02 * k, H - 14); g.stroke(); // away from the flange
      g.font = '500 13px Barlow, sans-serif'; g.textAlign = 'left'; g.fillText('20 mm', x0, H - 21);
    };
  }

  // light to dark, one hue: more stress is darker
  const HEAT = [[238, 242, 246], [178, 207, 240], [95, 156, 222], [32, 98, 178], [10, 42, 92]];
  const heat = v => { const q = Math.min(Math.max(v, 0), 1) * 4, i = Math.min(Math.floor(q), 3), f = q - i; return HEAT[i].map((c, k) => Math.round(c + (HEAT[i + 1][k] - c) * f)); };

  /**
   * Stress map of one contact patch, rolling to the right. `show` is 'shear', 'pressure' or 'use'.
   * draw(patch from RailSim's detail(), kalker, show) returns the figures for the caption, or null without contact.
   */
  function patchMap(canvas) {
    const g = canvas.getContext('2d');
    return (p, kalker, show) => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2), W = canvas.clientWidth, H = canvas.clientHeight; if (!W) return null;
      if (canvas.width !== Math.round(W * dpr)) { canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); }
      g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H); if (!p) return null;
      const F = RailSim.patchField(p, 40, kalker), k = Math.min((W - 190) / (2 * F.a), (H - 64) / (2 * F.b), W / 0.03), cx = W / 2 - 40, cy = H / 2; // same scale in both directions
      let tau = 0; for (const c of F.cells) tau = Math.max(tau, Math.hypot(c.px, c.py));
      const top = show === 'pressure' ? F.p0 : show === 'use' ? 1 : tau || 1;
      const value = c => show === 'pressure' ? c.p : show === 'use' ? (c.bound ? Math.hypot(c.px, c.py) / c.bound : 0) : Math.hypot(c.px, c.py);
      const trace = () => { g.beginPath(); for (const o of F.outline) { o.forEach(([x, y], i) => i ? g.lineTo(cx + x * k, cy + y * k) : g.moveTo(cx + x * k, cy + y * k)); g.closePath(); } };
      // y points to the right of the track, so it runs down the picture
      g.save(); trace(); g.clip();
      for (const c of F.cells) { g.fillStyle = `rgb(${heat(value(c) / top)})`; const w = c.dx * k, h = c.dy * k; g.fillRect(cx + c.x * k - w / 2 - 0.3, cy + c.y * k - h / 2 - 0.3, w + 0.6, h + 0.6); }
      g.restore();
      // slip zone dots and traction arrows on coarser grids
      let row = null, dots = false, arrows = false, lastDot = -1e9, lastArrow = -1e9, i = 0;
      for (const c of F.cells) {
        const y = c.y * k, w = c.dx * k; if (row !== c.y) { row = c.y; i = 0; dots = Math.abs(y - lastDot) >= 7; if (dots) lastDot = y; arrows = Math.abs(y - lastArrow) >= 25 && Math.abs(y) < F.b * k - 8; if (arrows) lastArrow = y; }
        const every = Math.max(1, Math.round(24 / w)), n = i++, X0 = cx + c.x * k, Y0 = cy + y, dark = value(c) / top > 0.45;
        if (c.slip && dots && n % Math.max(1, Math.round(7 / w)) === 0) { g.fillStyle = dark ? '#ffffffb0' : '#14181cb0'; g.fillRect(X0 - 0.9, Y0 - 0.9, 1.8, 1.8); }
        if (arrows && n % every === every >> 1 && tau) {
          const L = 26 * Math.hypot(c.px, c.py) / tau; if (L < 4) continue; const a = Math.atan2(c.py, c.px), X = X0 + L * Math.cos(a), Y = Y0 + L * Math.sin(a);
          g.strokeStyle = g.fillStyle = dark ? '#fff' : '#14181c'; g.lineWidth = 1.6; g.beginPath(); g.moveTo(X0, Y0); g.lineTo(X, Y); g.stroke();
          g.beginPath(); g.moveTo(X + 3 * Math.cos(a), Y + 3 * Math.sin(a)); g.lineTo(X - 4 * Math.cos(a - 0.6), Y - 4 * Math.sin(a - 0.6)); g.lineTo(X - 4 * Math.cos(a + 0.6), Y - 4 * Math.sin(a + 0.6)); g.fill();
        }
      }
      g.strokeStyle = '#14181c'; g.lineWidth = 1.5; trace(); g.stroke();
      // colour scale, length scale, rolling direction and the side of the flange
      const bx = W - 82, bh = H - 70; for (let i = 0; i < bh; i++) { g.fillStyle = `rgb(${heat(1 - i / bh)})`; g.fillRect(bx, 34 + i, 14, 1.5); }
      g.fillStyle = '#14181c'; g.font = '500 13px Barlow, sans-serif'; g.textAlign = 'left'; g.textBaseline = 'middle';
      const mark = v => show === 'use' ? v.toFixed(1) : (v / 1e6).toFixed(0); [0, 0.5, 1].forEach(v => g.fillText(mark(v * top), bx + 20, 34 + bh * (1 - v))); g.fillText(show === 'use' ? '|τ| / μp' : 'MPa', bx, 16);
      g.lineWidth = 2; g.beginPath(); g.moveTo(14, H - 14); g.lineTo(14 + 0.005 * k, H - 14); g.stroke(); g.fillText('5 mm', 14, H - 26);
      g.beginPath(); g.moveTo(14, 18); g.lineTo(44, 18); g.stroke(); g.beginPath(); g.moveTo(52, 18); g.lineTo(42, 13); g.lineTo(42, 23); g.fill(); g.fillText('rolling', 58, 18);
      g.textAlign = 'center'; g.fillText('flange side', cx, p.side > 0 ? 14 : H - 12);
      return { p0: F.p0, tau, slip: F.slipShare };
    };
  }

  function ticks(lo, hi, n) {
    const raw = (hi - lo) / n, p = Math.pow(10, Math.floor(Math.log10(raw))), step = [1, 2, 5, 10].find(m => m * p >= raw * 0.999) * p, out = [];
    for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + step * 1e-6; v += step) out.push(Math.abs(v) < step * 1e-6 ? 0 : v);
    if (out.length < 3 && n < 12) return ticks(lo, hi, n + 1);
    return { out, digits: Math.max(0, -Math.floor(Math.log10(step) + 1e-9)) };
  }
  const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  const fmt = v => !Number.isFinite(v) ? 'no contact' : (Math.abs(v) >= 1000 ? v.toFixed(0) : Math.abs(v) >= 100 ? v.toFixed(1) : v.toFixed(Math.abs(v) < 1 ? 3 : 2)).replace('-', '−').replace(/^−(0\.?0*)$/, '$1');
  const withUnit = (label, unit) => unit ? `${label} (${unit})` : label;

  /** [low, high] of the data without the few largest spikes. */
  function robustRange(cols, floor, zero, trim) {
    let lo = Infinity, hi = -Infinity;
    for (const c of cols) {
      const v = Float64Array.from(c.filter(Number.isFinite)).sort(); if (!v.length) continue;
      lo = Math.min(lo, v[Math.floor(v.length * trim)]); hi = Math.max(hi, v[Math.ceil(v.length * (1 - trim)) - 1]);
    }
    if (lo > hi) { lo = 0; hi = floor; }
    if (zero) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
    if (hi - lo < floor) { if (zero && lo >= 0) hi = lo + floor; else { const m = (lo + hi) / 2; lo = m - floor / 2; hi = m + floor / 2; } }
    const pad = (hi - lo) * 0.06; if (!zero || lo < 0) lo -= pad; hi += pad;
    return [lo, hi];
  }

  /**
   * Line chart. setLines([{name, color, x, y, dots}], axes) draws; axes: {xLabel, yLabel,
   * xRange, floor, zeroY, trim, square, limits: [{v, name, far}]}: `far` limits show only where the data reaches. onPick(x, pointIndex) on click or drag, onHover for the text above the plot.
   */
  function chart(host, { onPick, label }) {
    const el = document.createElement('div'); el.className = 'chart';
    el.innerHTML = '<div class="pick-row"></div><p class="tip"></p><svg role="img"></svg>';
    const svg = el.querySelector('svg'), tip = el.querySelector('.tip'); host.append(el);
    svg.setAttribute('aria-label', label);
    const M = { l: 54, r: 14, t: 10, b: 42 };
    let lines = [], axes = null, X = null, Y = null, x0 = 0, x1 = 1, hover = null, cursor = null, dot = null, W = 0;
    function draw() {
      W = svg.clientWidth; const H = svg.clientHeight; if (!W || !axes) return;
      [x0, x1] = axes.xRange || robustRange(lines.map(l => l.x), axes.xFloor || 1, false, axes.trim ?? 0);
      const limits = axes.limits || [], near = limits.filter(q => !q.far); let [y0, y1] = robustRange(lines.map(l => l.y), axes.floor, axes.zeroY, axes.trim ?? 0.002);
      if (near.length) y1 = Math.max(y1, Math.min(...near.map(q => q.v)) * 1.12);
      X = v => M.l + (W - M.l - M.r) * (v - x0) / (x1 - x0); Y = v => M.t + (H - M.t - M.b) * (y1 - v) / (y1 - y0);
      const yt = ticks(y0, y1, 4), xt = ticks(x0, x1, Math.max(3, Math.floor(W / 95)));
      let s = yt.out.map(v => `<line class="grid" x1="${M.l}" x2="${W - M.r}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${M.l - 8}" y="${Y(v) + 4}" text-anchor="end">${v.toFixed(yt.digits).replace('-', '−')}</text>`).join('');
      s += xt.out.map(v => `<text x="${X(v)}" y="${H - M.b + 18}" text-anchor="middle">${v.toFixed(xt.digits).replace('-', '−')}</text>`).join('');
      s += `<text x="${(M.l + W - M.r) / 2}" y="${H - 5}" text-anchor="middle">${esc(axes.xLabel)}</text>`;
      for (const q of limits) if (q.v > y0 && q.v < y1) s += `<line class="limit" x1="${M.l}" x2="${W - M.r}" y1="${Y(q.v)}" y2="${Y(q.v)}"/><text class="limit" x="${M.l + 6}" y="${Y(q.v) + (Y(q.v) < M.t + 16 ? 15 : -5)}">${esc(q.name)}</text>`;
      const clampY = v => Math.min(Math.max(Y(v), 2), H - M.b), clampX = v => Math.min(Math.max(X(v), M.l), W - M.r);
      for (const l of lines) {
        const n = l.x.length, step = axes.dense ? 1 : Math.max(1, Math.floor(n / (2 * W))); let d = '', pen = false;
        for (let i = 0; i < n; i += step) { if (Number.isFinite(l.y[i]) && Number.isFinite(l.x[i])) { d += (pen ? 'L' : 'M') + clampX(l.x[i]).toFixed(1) + ' ' + clampY(l.y[i]).toFixed(1); pen = true; } else pen = false; }
        s += `<path d="${d}" style="stroke:var(${l.color})"/>`;
      }
      for (const l of lines) if (l.dots) l.dots.forEach((bad, i) => {
        if (!Number.isFinite(l.y[i])) return; const cx = clampX(l.x[i]), cy = clampY(l.y[i]);
        s += bad ? `<path class="bad" d="M${cx - 6} ${cy - 6}l12 12m0 -12l-12 12"/>` : `<circle cx="${cx}" cy="${cy}" r="5.5" style="fill:var(${l.color})"/>`;
      });
      svg.innerHTML = s + `<line class="cursor" y1="${M.t}" y2="${H - M.b}" visibility="hidden"/><circle class="dot" r="6" visibility="hidden"/>`;
      cursor = svg.querySelector('.cursor'); dot = svg.querySelector('.dot');
    }
    const nearest = (l, v) => { // x is sorted
      let a = 0, b = l.x.length - 1; while (b - a > 1) { const m = (a + b) >> 1; if (l.x[m] <= v) a = m; else b = m; }
      return v - l.x[a] < l.x[b] - v ? a : b;
    };
    const toX = e => { const r = svg.getBoundingClientRect(); return x0 + Math.min(Math.max((e.clientX - r.left - M.l) / (r.width - M.l - M.r), 0), 1) * (x1 - x0); };
    svg.addEventListener('pointermove', e => { if (!X) return; hover = toX(e); if (e.buttons && onPick) onPick(hover, lines[0] && nearest(lines[0], hover)); });
    svg.addEventListener('pointerdown', e => { if (X && onPick) onPick(toX(e), lines[0] && nearest(lines[0], toX(e))); });
    svg.addEventListener('pointerleave', () => { hover = null; });
    const ro = new ResizeObserver(draw); ro.observe(svg);
    return {
      el, picks: el.querySelector('.pick-row'),
      setLines(l, a) { lines = l; axes = a; draw(); },
      /** Vertical cursor at x (or under the pointer) with the values there. */
      showAt(v, unit) {
        if (!cursor || !lines.length) { tip.textContent = ''; return; }
        const u = hover === null ? v : hover; if (u === null) { cursor.setAttribute('visibility', 'hidden'); tip.textContent = axes.hint || ''; return; }
        cursor.setAttribute('visibility', 'visible'); cursor.setAttribute('x1', X(u)); cursor.setAttribute('x2', X(u));
        const many = lines.length > 1;
        tip.textContent = `${fmt(u)} ${unit}: ` + lines.map(l => { const last = l.x[l.x.length - 1]; return (many ? l.name + ' ' : '') + (u > last + (x1 - x0) * 0.01 ? 'ended' : fmt(l.y[nearest(l, u)])); }).join(', ');
      },
      showDot(a, b) { if (!dot) return; const ok = Number.isFinite(a) && Number.isFinite(b); dot.setAttribute('visibility', ok ? 'visible' : 'hidden'); if (ok) { dot.setAttribute('cx', X(a)); dot.setAttribute('cy', Y(b)); tip.textContent = `now ${fmt(a)}, ${fmt(b)}`; } },
    };
  }

  /** One-sided amplitude spectrum of the last two thirds of a signal (trend removed, Hann window). */
  function spectrum(y, fs) {
    const v = Array.from(y).slice(Math.floor(y.length / 3)).filter(Number.isFinite), n = v.length; if (n < 32) return null;
    let sx = 0, sy = 0, sxx = 0, sxy = 0; v.forEach((q, i) => { sx += i; sy += q; sxx += i * i; sxy += i * q; });
    const k = (n * sxy - sx * sy) / (n * sxx - sx * sx), c = (sy - k * sx) / n;
    const N = 2 ** Math.ceil(Math.log2(n * 2)), re = new Float64Array(N), im = new Float64Array(N); let win = 0;
    for (let i = 0; i < n; i++) { const w = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (n - 1)); re[i] = (v[i] - c - k * i) * w; win += w; }
    for (let i = 1, j = 0; i < N; i++) { let b = N >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; } }
    for (let len = 2; len <= N; len <<= 1) for (let i = 0; i < N; i += len) for (let j = 0; j < len / 2; j++) {
      const a = -2 * Math.PI * j / len, wr = Math.cos(a), wi = Math.sin(a), p = i + j, q = p + len / 2;
      const tr = re[q] * wr - im[q] * wi, ti = re[q] * wi + im[q] * wr; re[q] = re[p] - tr; im[q] = im[p] - ti; re[p] += tr; im[p] += ti;
    }
    const m = Math.min(N / 2, Math.floor(25 / fs * N)), x = new Float64Array(m), amp = new Float64Array(m);
    for (let i = 0; i < m; i++) { x[i] = i * fs / N; amp[i] = 2 * Math.hypot(re[i], im[i]) / win; }
    return { x, y: amp };
  }
  return { section, patchMap, chart, spectrum, withUnit, esc, fmt };
})();
