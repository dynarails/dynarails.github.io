/* Controls, playback and export. Physics runs in worker.js, drawing in scene.js and plots.js. */
{
  const $ = id => document.getElementById(id);

  // ---------------------------------------------------------- settings
  const SHAPES = { straight: 'Straight', left: 'Left', right: 'Right', s: 'S-curve' };
  const IRR = ['none', 'low', 'high'];
  const CAMS = { chase: 'Follow', front: 'Front', side: 'Side', left: 'Left contact', right: 'Right contact', above: 'Above', far: 'Far', vehicle: 'Whole vehicle' };
  const MODELS = { wheelset: 'Wheelset', vehicle: 'Full vehicle' }, SHELLS = { solid: 'Solid', glass: 'See-through', hidden: 'Hidden' };
  const SKY = { day: 'Day', dusk: 'Dusk', night: 'Night' };
  const PAINTS = [['Blue', '#2f66b3'], ['Red', '#b3122a'], ['Green', '#2c7a4b'], ['Yellow', '#e3b021'], ['Black', '#23272b'], ['Bare steel', '#a3abb2']];
  const RATES = [[0.1, 'Slow, 0.1×'], [0.25, 'Slow, 0.25×'], [0.5, 'Half speed'], [1, 'Real time'], [2, 'Double speed']];
  const CONTACTS = { strips: 'Elastic strips, any shape', ellipse: 'Hertz, one ellipse per patch' };
  const { RIDE, MODEL, VEHICLE, LOOK, applies, axleLoadOf, nadal, trackShift, cantDeficiency, FIELDS, byKey, digits, round, plain, physics, QUANTITIES, quantity, METRICS } = RailData;
  const DEFAULTS = { model: 'wheelset', contact: 'strips', shell: 'glass', shape: 'left', irregularity: 'none', cam: 'chase', sky: 'day', paint: 0, rate: 1, forces: true, patches: true, scenery: true,
    ...Object.fromEntries(FIELDS.map(f => [f.key, f.def])) };
  const PRESETS = [
    ['Tight curve', { }],
    ['Gentler curve', { radius: 150, mu: 0.225, curve: 50 }],
    ['Weaving on straight track', { shape: 'straight', speed: 30, mu: 0.3, offset: 5, curve: 290, cam: 'front', exaggerate: 15, paint: 1 }],
    ['S-curve', { shape: 's', radius: 200, speed: 15, mu: 0.3, transition: 50, curve: 30, cam: 'far', paint: 3 }],
    ['Greasy rails', { radius: 200, mu: 0.15, transition: 60, curve: 50, exaggerate: 5, sky: 'dusk', paint: 2 }],
    ['Rough track', { shape: 'left', radius: 300, speed: 20, mu: 0.3, transition: 60, curve: 130, irregularity: 'high', cam: 'side', paint: 5 }],
    ['Vehicle in a canted curve', { model: 'vehicle', radius: 300, speed: 20, mu: 0.4, tangent: 25, transition: 60, curve: 120, cant: 100, cam: 'vehicle', exaggerate: 1 }],
    ['Vehicle hunting', { model: 'vehicle', shape: 'straight', speed: 90, mu: 0.4, offset: 5, tangent: 0, curve: 900, cam: 'vehicle', exaggerate: 1, paint: 1 }],
  ];
  const RIDE_KEYS = ['model', 'contact', 'shape', 'irregularity', ...[...RIDE, ...MODEL, ...VEHICLE].map(f => f.key)];
  const maxTime = o => o.model === 'vehicle' ? 40 : 120; // s of simulated riding
  const RIDE_TIME = 10; // s, the shortest ride the page makes unless a shorter one is asked for
  const DURATION = { key: 'duration', scale: 10, label: 'Ride duration', unit: 's', lo: 5, hi: 40, min: 1, max: 120, remark: () => 'sets the length above' };
  let S = { ...DEFAULTS };

  // The setup code doubles as the page's #name, so it may hold only letters, digits and hyphens.
  function encode(o) {
    const part = [o.shape];
    for (const f of FIELDS) { // model parameters only when they differ from the defaults, to keep codes short
      const v = Math.round(o[f.key] * f.scale); if ((RIDE.includes(f) && f.key !== 'cant') || LOOK.includes(f) || o[f.key] !== f.def) part.push(f.code + (v < 0 ? 'm' : '') + Math.abs(v));
    }
    part.push('i' + IRR.indexOf(o.irregularity), 'k' + Object.keys(CAMS).indexOf(o.cam), 'd' + Object.keys(SKY).indexOf(o.sky), 'w' + o.paint,
      'x' + RATES.findIndex(r => r[0] === o.rate), 'h' + (+o.forces + 2 * o.patches + 4 * o.scenery));
    if (o.contact === 'ellipse') part.push('ce1'); if (o.model === 'vehicle') part.push('vv1'); if (o.shell !== 'glass') part.push('vc' + Object.keys(SHELLS).indexOf(o.shell));
    return part.join('-');
  }
  function decode(text) {
    const part = String(text).trim().replace(/^.*#/, '').toLowerCase().split('-');
    if (!Object.hasOwn(SHAPES, part[0])) return null;
    const o = { ...DEFAULTS, shape: part[0] }, pick = (list, i, old) => list[i] === undefined ? old : list[i];
    for (const p of part.slice(1)) {
      const m = /^([a-z]{1,2}?)(m?)(\d{1,6})$/.exec(p); if (!m) return null;
      const v = +m[3], f = FIELDS.find(q => q.code === m[1]);
      if (f) o[f.key] = round(f, (m[2] ? -v : v) / f.scale);
      else if (m[1] === 'vv') o.model = v ? 'vehicle' : 'wheelset';
      else if (m[1] === 'ce') o.contact = v ? 'ellipse' : 'strips';
      else if (m[1] === 'vc') o.shell = pick(Object.keys(SHELLS), v, 'glass');
      else if (m[1] === 'i') o.irregularity = pick(IRR, v, 'none');
      else if (m[1] === 'k') o.cam = pick(Object.keys(CAMS), v, 'chase');
      else if (m[1] === 'd') o.sky = pick(Object.keys(SKY), v, 'day');
      else if (m[1] === 'w') o.paint = PAINTS[v] ? v : 0;
      else if (m[1] === 'x') o.rate = RATES[v] ? RATES[v][0] : 1;
      else if (m[1] === 'h') { o.forces = !!(v & 1); o.patches = !!(v & 2); o.scenery = !!(v & 4); }
    }
    return o;
  }

  // ------------------------------------------------------------- build UI
  const sketch = o => {
    if (o.model === 'vehicle') return '<svg viewBox="0 0 34 34" aria-hidden="true"><path d="M3 8H31V21H3Z"/><path d="M7 27h.1M12 27h.1M22 27h.1M27 27h.1" stroke-width="5"/></svg>';
    const d = { straight: 'M17 31V3', left: 'M24 31V22Q24 8 7 5', right: 'M10 31V22Q10 8 27 5', s: 'M9 31V25C9 15 25 19 25 9V3' }[o.shape];
    return `<svg viewBox="0 0 34 34" aria-hidden="true"><path d="${d}"${o.irregularity === 'none' ? '' : ' stroke-dasharray="1 5"'}/></svg>`;
  };
  $('presets').innerHTML = PRESETS.map(([name, p], i) => `<button data-i="${i}">${sketch({ ...DEFAULTS, ...p })}<span>${name}</span></button>`).join('');
  const seg = (id, name, items) => $(id).insertAdjacentHTML('beforeend', '<div>' + Object.entries(items).map(([k, t]) => `<label><input type="radio" name="${name}" id="${name}-${k}" value="${k}"><span>${t}</span></label>`).join('') + '</div>');
  seg('model-kind', 'model', MODELS); seg('shell', 'shell', SHELLS); seg('shape', 'shape', SHAPES); seg('sky', 'sky', SKY);
  $('paint').insertAdjacentHTML('beforeend', '<div>' + PAINTS.map(([n, c], i) => `<label title="${n}"><input type="radio" name="paint" id="paint-${i}" value="${i}" aria-label="${n}"><span style="background:${c}"></span></label>`).join('') + '</div>');
  const fieldHtml = f => {
    const step = 1 / f.scale, name = f.label.replace(/_(\w+)/, '<sub>$1</sub>');
    return `<div class="field" id="f-${f.key}"><label for="${f.key}">${name}</label><span class="num"><input type="number" id="${f.key}" min="${f.min}" max="${f.max}" step="${step}" inputmode="decimal"><i>${f.unit}</i></span>`
      + `<input type="range" id="${f.key}-slide" aria-label="${plain(f)}" min="${f.lo}" max="${f.hi}" step="${step}"><small id="${f.key}-note"></small></div>`;
  };
  $('ride-fields').innerHTML = RIDE.map(f => fieldHtml(f) + (f.key === 'curve' ? fieldHtml(DURATION) : '')).join(''); $('model-fields').innerHTML = MODEL.map(fieldHtml).join(''); $('vehicle-fields').innerHTML = VEHICLE.map(fieldHtml).join(''); $('look-fields').innerHTML = LOOK.map(fieldHtml).join('');
  $('contact-model').innerHTML = Object.entries(CONTACTS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('');
  $('cams').innerHTML = Object.entries(CAMS).map(([k, t]) => `<button data-cam="${k}">${t}</button>`).join('');
  $('playback-rate').innerHTML = RATES.map(([v, t]) => `<option value="${v}">${t}</option>`).join('');

  let ran = null; // the ride settings of the animation on screen
  const sameRide = (a, b) => RIDE_KEYS.every(k => a[k] === b[k] || (!applies(k, a) && !applies(k, b) && a.model === b.model));
  function showSettings() {
    for (const f of [...FIELDS, DURATION]) {
      const box = $(f.key), value = f === DURATION ? durationOf(S) : S[f.key], v = value.toFixed(digits(f));
      if (document.activeElement !== box) box.value = v;
      $(f.key + '-slide').value = v; $(f.key + '-note').textContent = f.remark ? f.remark(value) : '';
    }
    const veh = S.model === 'vehicle';
    $('model-' + S.model).checked = $('shell-' + S.shell).checked = $('shape-' + S.shape).checked = $('sky-' + S.sky).checked = $('paint-' + S.paint).checked = true;
    $('irregularity').value = S.irregularity; $('contact-model').value = S.contact; $('playback-rate').value = S.rate;
    for (const k of ['forces', 'patches', 'scenery']) $('show-' + k).checked = S[k];
    $('suspension').hidden = $('shell').hidden = !veh; $('f-axleLoad').hidden = $('f-yaw').hidden = veh;
    $('cams').querySelector('[data-cam=vehicle]').hidden = !veh;
    $('f-radius').hidden = $('f-transition').hidden = S.shape === 'straight';
    $('f-tangent').hidden = S.shape === 'straight'; $('f-cant').hidden = S.shape === 'straight' || !veh; $('f-fallRate').hidden = S.fall === 1;
    $('f-curve').firstChild.textContent = S.shape === 'straight' ? 'Track length' : 'Full curve length';
    const altered = VEHICLE.filter(f => S[f.key] !== f.def).length; $('vehicle-count').textContent = altered ? `${altered} changed` : 'benchmark vehicle';
    const changed = MODEL.filter(f => S[f.key] !== f.def).length + (S.contact !== DEFAULTS.contact); $('model-count').textContent = changed ? `${changed} changed` : 'default values'; $('f-seed').hidden = S.irregularity === 'none';
    for (const b of $('cams').children) b.setAttribute('aria-pressed', b.dataset.cam === S.cam);
    [...$('presets').children].forEach((b, i) => b.setAttribute('aria-pressed', sameRide(S, { ...DEFAULTS, ...PRESETS[i][1] })));
    const track = trackOf(S), acc = S.shape === 'straight' ? 0 : S.speed ** 2 / S.radius;
    const lack = cantDeficiency(S);
    $('derived').innerHTML = [['Lateral acceleration V²/R', acc.toFixed(2) + ' m/s²'], ...(veh && acc ? [[lack < 0 ? 'Cant excess' : 'Cant deficiency', Math.abs(lack).toFixed(0) + ' mm']] : []), ['Static wheel load', (axleLoadOf(S) / 2).toFixed(1) + ' kN'], ['Wheel spin V/r₀', (S.speed / 0.46).toFixed(1) + ' rad/s'],
      ['Nadal limit of Y/Q', nadal(S.mu).toFixed(2)], ...(veh ? [['Prud’homme limit of ΣY', trackShift(S).toFixed(0) + ' kN']] : []), ['Track and duration', `${track.length.toFixed(0)} m, ${(track.length / S.speed).toFixed(1)} s`]].map(([a, b]) => `<dt>${a}</dt><dd>${b}</dd>`).join('');
    $('run-note').textContent = ran && !sameRide(S, ran) ? 'Settings changed. Press to simulate them.' : '';
    if (document.activeElement !== $('code')) $('code').value = encode(S);
    if (stability) stability.refresh();
  }
  const trackOf = o => RailSim.makeTrack({ ...o, cant: 0 }), // only its length is used
    durationOf = o => trackOf(o).length / o.speed;
  /** The full curve (or straight) length that makes the ride last T seconds. */
  function lengthFor(o, T) {
    const parts = o.shape === 's' ? 2 : 1; // an S-curve has two full curves
    return round(byKey.curve, Math.ceil(o.curve + (T * o.speed - trackOf(o).length) / parts - 1e-6));
  }
  const atLeast = (o, T) => { if (durationOf(o) < T - 1e-6) o.curve = lengthFor(o, T); return o; };
  function remember() {
    const code = encode(S);
    try { localStorage.setItem('wheelset-setup', code); } catch (e) { /* private mode */ }
    if (location.hash.slice(1) !== code) { own = code; location.replace('#' + code); }
  }
  let own = null, saveTimer = 0;
  const later = () => { clearTimeout(saveTimer); saveTimer = setTimeout(remember, 400); };
  let autoTimer = 0;
  function change(patch) {
    const before = Math.min(durationOf(S), RIDE_TIME); Object.assign(S, patch);
    if (!('curve' in patch) && ['speed', 'shape', 'transition', 'tangent'].some(k => k in patch)) atLeast(S, before); // going faster must not cut the ride short
    applyLook(); showSettings(); later();
    clearTimeout(autoTimer);
    if ($('auto').checked && scene && ran && !sameRide(S, ran)) autoTimer = setTimeout(start, 500);
  }

  // ---------------------------------------------------------- simulation
  const NC = RailSim.CHANNELS.length, COL = Object.fromEntries(RailSim.CHANNELS.map((c, i) => [c, i])), PB = RailSim.BASE.length, PN = RailSim.PATCH.length, NB = RailSim.BODY_CHANNELS.length, NQ = RailSim.BODY.length;
  const rowsOf = run => run.ws[Math.min(axle, run.ws.length - 1)]; // the wheelset shown in the charts and drawings
  const runs = []; // finished and running rides, oldest first
  const COLORS = ['--run1', '--run2', '--run3', '--run4'], MAX_RUNS = 10;
  let runNo = 0, gauge0 = 0, geo = null, profiles = null, scene = null, sections = null, maps = null, stability = null, axle = 0, worker = null, runId = 0, D = null;
  const status = (t, bad) => { $('status').textContent = t; $('status').classList.toggle('bad', !!bad); };

  const showTrack = (track, irr) => { // also the vehicle's dimensions and the list of wheelsets
    const v = RailSim.VEHICLE;
    scene.setVehicle(S.model === 'vehicle' ? { ...v, bogieDistance: S.bogieDistance, axleDistance: S.axleDistance, carHeight: S.carHeight } : null); scene.setTrack(track, irr);
    if (S.model !== 'vehicle') axle = 0; $('axle').value = $('axle-2').value = axle; $('axle-pick').hidden = $('axle-pick-2').hidden = S.model !== 'vehicle';
  };

  function start() {
    clearTimeout(autoTimer);
    const T0 = trackOf(S).length / S.speed;
    if (T0 > maxTime(S)) return status(`That ride would take ${T0.toFixed(0)} s. Shorten the track or go faster to stay under ${maxTime(S)} s.`, true);
    if (rec) stopRecording(true);
    if (worker) { worker.terminate(); worker = null; }
    if (D && !D.done) dropRun(D);
    ran = { ...S };
    ready = null; offerVideo();
    const o = physics(S), track = RailSim.makeTrack(o), T = track.length / S.speed;
    o.fs = T > 60 ? 100 : 200;
    if (S.irregularity !== 'none') o.irregularityTable = RailSim.irregularityTable(S.irregularity, S.seed, track.length, 0.05);
    geo.y0 = gauge0 + o.gaugeWidening / 2;
    showTrack(track, o.irregularityTable);
    const size = Math.floor(T * o.fs) + 2, veh = !!o.vehicle;
    D = { ws: Array.from({ length: veh ? 4 : 1 }, () => new Float64Array(size * NC)), body: veh ? new Float64Array(size * NB) : null, n: 0, began: performance.now(), fs: o.fs, z0: 0, T, length: track.length, done: false, S: { ...S }, track, table: o.irregularityTable || null, sets: null, no: ++runNo, color: null, summary: null, info: null };
    addRun(D);
    time = 0; playing = !stillness; lastChart = 0; showPlay();
    status('Working out the ride…');
    const id = ++runId;
    const receive = m => {
      if (m.id !== id) return;
      if (m.error) return status('The simulation stopped with an error: ' + m.error, true);
      m.ws.forEach((q, i) => D.ws[i].set(q, D.n * NC)); if (m.body) D.body.set(m.body, D.n * NB); D.n += m.ws[0].length / NC; D.z0 = m.info.z0;
      if (m.info.done) finish(m.info);
      else status(`Working out the ride, ${Math.round(100 * D.n / m.info.total)}%`);
    };
    // Without a working background thread, compute on the page itself (it freezes for a few seconds).
    const direct = () => {
      if (D.n || id !== runId) return;
      worker = null;
      setTimeout(() => {
        try {
          if (o.vehicle) RailSim.simulateVehicle(profiles, o, (q, info) => receive({ id, ...q, info })); else RailSim.simulate(profiles, o, (rows, info) => receive({ id, ws: [rows], info }));
        } catch (err) { receive({ id, error: String(err.message || err) }); }
      }, 60);
    };
    try {
      worker = new Worker('worker.js');
      worker.onerror = direct; worker.onmessage = e => receive(e.data);
      worker.postMessage({ id, profiles, options: o });
    } catch (err) { direct(); }
    showSettings(); remember();
  }

  function finish(info) {
    D.done = true; ready = null; offerVideo(); if (worker) worker.terminate(); worker = null;
    D.info = info; D.summary = D.body ? RailSim.summariseVehicle(D.ws, D.body, D.n, info, D.S.speed) : RailSim.summarise(D.ws[0], D.n, info, D.S.speed);
    const { yMax: y, psiMax: psi } = D.summary;
    const nums = `up to ${(y * 1e3).toFixed(2)} mm lateral shift, ${(psi * 1e3).toFixed(2)} mrad yaw and Y/Q ${D.summary.yqMax.toFixed(2)}`;
    if (info.derailed !== null && D.body) {
      status(`A wheelset shifted by more than 30 mm and the run stopped at ${info.derailed.toFixed(1)} m.`, true); $('result').textContent = `A wheelset left the track after ${info.derailed.toFixed(1)} m`;
    } else if (info.derailed !== null) {
      const slid = psi > 0.039;
      status(slid ? `Yaw instability: ψ passed 40 mrad and the run stopped at ${info.derailed.toFixed(1)} m.` : `The lateral shift passed 40 mm and the run stopped at ${info.derailed.toFixed(1)} m.`, true);
      $('result').textContent = slid ? `Unstable: yaw ran away after ${info.derailed.toFixed(1)} m` : `The wheelset left the track after ${info.derailed.toFixed(1)} m`;
    } else if (info.failed) { status('The simulation could not get past this point. Try a milder setup.', true); $('result').textContent = 'The run stopped early'; }
    else if (D.S.shape === 'straight' && D.S.irregularity === 'none' && D.summary.yRms > 1e-3) { status(''); $('result').textContent = `Sustained hunting: y still oscillates by ${(D.summary.yRms * 1e3).toFixed(2)} mm rms at the end`; }
    else { status(''); $('result').textContent = (D.body ? 'All four wheelsets stayed on course, with ' : 'The wheelset stayed on course, with ') + nums; }
    showRuns(); drawCharts();
  }

  // ------------------------------------------------------------ playback
  const stillness = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let time = 0, playing = !stillness, lastFrame = 0, lastChart = 0, near = false;
  const endTime = () => D && D.n ? (D.n - 1) / D.fs : 0;
  const span = () => D.done ? endTime() || 1 : D.T;
  const icon = p => `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="${p ? 'M4 2h4v16H4zM12 2h4v16h-4z' : 'M4 1.5v17L18 10z'}"/></svg>`;
  function showPlay() { $('play').innerHTML = icon(playing); $('play').setAttribute('aria-label', playing ? 'Pause' : 'Play'); }
  function seek(t) { time = Math.min(Math.max(t, 0), endTime()); }
  function togglePlay() { playing = !playing; if (playing && D && D.done && time >= endTime() - 0.01) time = 0; showPlay(); }

  const states = [0, 1, 2, 3].map(() => ({ patches: [] })), bodies = Object.fromEntries(RailSim.BODIES.map(b => [b, {}]));
  let st = states[0], axles = [st]; // st: the wheelset shown, axles: all of them
  function stateAt(t) {
    const q = Math.min(t * D.fs, D.n - 1), i = Math.floor(q), j = Math.min(i + 1, D.n - 1), f = q - i;
    axles = states.slice(0, D.ws.length); axles.forEach((s, k) => wheelsetAt(s, D.ws[k], i, j, f)); st = axles[Math.min(axle, axles.length - 1)];
    if (!D.body) return;
    const lead = axles[0].s, half = D.S.bogieDistance / 2, mid = lead - half - D.S.axleDistance / 2, B = D.body;
    RailSim.BODIES.forEach((b, k) => {
      bodies[b].s = mid + [0, half, -half][k];
      RailSim.BODY.forEach((c, m) => { const u = B[i * NB + k * NQ + m], v = B[j * NB + k * NQ + m]; bodies[b][c] = u + (v - u) * f; });
    });
  }
  function wheelsetAt(st, R, i, j, f) {
    const a = i * NC, b = j * NC, mix = c => R[a + c] + (R[b + c] - R[a + c]) * f;
    for (const k of ['s', 'y', 'z', 'phi', 'psi', 'spin', 'dyL', 'dzL', 'dyR', 'dzR']) st[k] = mix(COL[k]);
    for (let s = 0; s < 4; s++) {
      const p0 = PB + s * PN, p = {}, both = Number.isFinite(R[b + p0]);
      if (!Number.isFinite(R[a + p0])) { st.patches[s] = null; continue; }
      RailSim.PATCH.forEach((k, c) => { p[k] = both ? mix(p0 + c) : R[a + p0 + c]; });
      st.patches[s] = p;
    }
    st.i = i;
  }

  let seen = { key: '', list: [] };
  /** Contact patches of the wheelset shown at the current sample, with their strips and, for `steps` > 0, the stresses. */
  function contactNow(steps) {
    const key = [D.no, axle, st.i, steps].join(); if (seen.key === key) return seen.list;
    D.sets ||= RailSim.wheelsets(profiles, { ...physics(D.S), irregularityTable: D.table });
    seen = { key, list: D.sets[Math.min(axle, D.sets.length - 1)].detail(rowsOf(D), st.i * NC, D.z0, steps) }; return seen.list;
  }
  const stripsOf = (list, side) => D.S.contact === 'strips' ? list.filter(p => !side || p.side === side).flatMap(p => p.strips) : null;

  function applyLook() {
    if (!scene) return;
    if (applyLook.sky !== S.sky) scene.setSky(applyLook.sky = S.sky);
    scene.setPaint(PAINTS[S.paint][1]);
    if (applyLook.shell !== S.shell) scene.setShell(applyLook.shell = S.shell);
    if (applyLook.cam !== S.cam) { scene.setView(applyLook.cam = S.cam); near = S.cam === 'left' || S.cam === 'right'; }
  }
  const load = side => st.patches.filter(p => p && Math.sign(p.ry) === side).reduce((q, p) => ({ Fy: q.Fy + p.Fy, Fz: q.Fz + p.Fz, best: !q.best || p.N > q.best.N ? p : q.best }), { Fy: 0, Fz: 0, best: null });
  const signed = (v, d) => (Math.abs(v) < 0.5 * 10 ** -d ? 0 : v).toFixed(d).replace('-', '−');
  const lines = () => [...(D.body ? [['Wheelset', String(axle + 1)]] : []), ['Distance', st.s.toFixed(0) + ' m'], ['Lateral y', signed(st.y * 1e3, 2) + ' mm'], ['Yaw ψ', signed(st.psi * 1e3, 2) + ' mrad'],
    ['Q left', (load(-1).Fz / 1e3).toFixed(1) + ' kN'], ['Q right', (load(1).Fz / 1e3).toFixed(1) + ' kN'], ...(D.body ? [['Car body y', signed(bodies.car.y * 1e3, 1) + ' mm'], ['Car body roll', signed(bodies.car.phi * 1e3, 1) + ' mrad'], ['Car body ay', signed(bodies.car.ay, 2) + ' m/s²']] : [])];

  function drawFrame() {
    stateAt(time);
    scene.render(axles, axles.indexOf(st), D.body ? bodies : null, D.z0, { exaggerate: S.exaggerate, forces: S.forces, patches: S.patches, scenery: S.scenery, near, strips: near ? stripsOf(contactNow(0)) : null });
  }
  function drawSide() {
    $('readout').innerHTML = lines().map(([a, b]) => `<span>${a}</span><b>${b}</b>`).join('');
    const now = contactNow(0);
    for (const [i, id, name, side, dy, dz] of [[0, 'cap-L', 'Left wheel', -1, st.dyL, st.dzL], [1, 'cap-R', 'Right wheel', 1, st.dyR, st.dzR]]) {
      const p = load(side).best, strips = stripsOf(now, side); sections[i](st, D.z0, dy, dz, strips);
      const main = now.find(q => q.side === side), turn = strips && main && main.strips.map(q => Math.abs(Math.atan2(q.ny, q.nz)) * 180 / Math.PI), lo = turn && Math.min(...turn), hi = turn && Math.max(...turn);
      $(id).textContent = p ? `${name}: N = ${(p.N / 1e3).toFixed(1)} kN, patch ${(2e3 * p.a).toFixed(1)} × ${(2e3 * p.b).toFixed(1)} mm, angle ${turn && hi - lo > 4 ? `${lo.toFixed(0)}° to ${hi.toFixed(0)}°` : Math.abs(p.delta * 180 / Math.PI).toFixed(1) + '°'}, peak pressure ${(p.p0 / 1e6).toFixed(0)} MPa` : `${name}: lifted off the rail`;
    }
    drawPatches(); chartCursors();
    if (document.activeElement !== $('seek') || playing) $('seek').value = 1000 * time / span();
    $('clock').textContent = `${time.toFixed(1)} of ${span().toFixed(1)} s`;
  }

  let lastPatches = '';
  function drawPatches() { // costs a few ms, so only when the moment, the size or the choice has changed
    const show = $('patch-show').value, r = $('patch-L').getBoundingClientRect(), key = [D.no, axle, show, time.toFixed(playing ? 1 : 3), D.n > 1, r.width, r.height].join();
    if (key === lastPatches || r.bottom < 0 || r.top > innerHeight + 200) return; lastPatches = key;
    const list = contactNow(40);
    for (const [i, side] of [['L', -1], ['R', 1]]) {
      const [p, second] = list.filter(v => v.side === side), q = maps[i](p, D.S.kalker, show);
      $('pcap-' + i).textContent = !q ? 'No contact' : `${side < 0 ? 'Left' : 'Right'} wheel: p₀ = ${(q.p0 / 1e6).toFixed(0)} MPa, |τ| up to ${(q.tau / 1e6).toFixed(0)} MPa, ${(100 * q.slip).toFixed(0)}% of the patch slipping, creepage νx ${signed(p.nux * 100, 2)}%, νy ${signed(p.nuy * 100, 2)}%, spin ${signed(p.sp, 2)} 1/m`
        + (D.S.fall < 1 ? `, friction ${p.mu.toFixed(2)}` : '') + (second ? `. A second patch carries ${(second.N / 1e3).toFixed(1)} kN.` : '');
    }
  }

  let inSight = true; // frames that nobody sees would pile up on a slow graphics card, and freeze the page
  new IntersectionObserver(e => { inSight = e[e.length - 1].isIntersecting; }).observe($('view'));
  function tick(now) {
    requestAnimationFrame(tick);
    const dt = Math.min((now - lastFrame) / 1000, 0.1); lastFrame = now;
    if (!D || !D.n || window.__still) return;
    // start once the simulation will stay ahead of the playback
    const got = D.n / D.fs, left = (D.T - got) * (now - D.began) / 1000 / got, wait = !D.done && (got < 0.4 || (left > (D.T - time) / S.rate && time < 0.01));
    if (playing && !wait) {
      time += dt * (rec ? rec.rate : S.rate);
      if (time >= endTime()) {
        time = endTime();
        if (D.done && rec) stopRecording();
        else if (D.done && now - (tick.ended ||= now) > 1200) { time = 0; tick.ended = 0; }
      } else tick.ended = 0;
    }
    const box = $('view'), w = box.clientWidth, h = box.clientHeight;
    if (!rec && (tick.w !== w || tick.h !== h) && w) { scene.resize(tick.w = w, tick.h = h); }
    if (rec || inSight) drawFrame(); else stateAt(time);
    if (rec) { compose(rec.ctx, rec.canvas); const left = `Recording, ${Math.max(0, Math.ceil((endTime() - time) / rec.rate))} s left. Keep this tab open.`; if (left !== rec.said) $('download-note').textContent = rec.said = left; }
    drawSide();
    if (!D.done && now - lastChart > 500) { lastChart = now; drawCharts(); }
  }

  // ----------------------------------------------------------------- runs
  const shown = () => runs.filter(q => q.color);
  function give(run) { // a free colour, or the one of the oldest run on the charts
    if (run.color) return;
    let free = COLORS.find(c => !runs.some(q => q.color === c));
    if (!free) { const old = shown().find(q => q !== D); free = old.color; old.color = null; }
    run.color = free;
  }
  function dropRun(run) { const i = runs.indexOf(run); if (i >= 0) runs.splice(i, 1); }
  function addRun(run) {
    runs.push(run); give(run);
    if (runs.length > MAX_RUNS) dropRun(runs.find(q => q !== run && !q.color) || runs[0]);
    showRuns();
  }
  const setting = (o, k) => k === 'model' ? MODELS[o.model].toLowerCase() : k === 'contact' ? { strips: 'strips', ellipse: 'Hertz ellipse' }[o.contact] : k === 'shape' ? SHAPES[o.shape] : k === 'irregularity' ? { none: 'smooth', low: 'light roughness', high: 'rough' }[o[k]] : o[k].toFixed(digits(byKey[k])).replace('-', '−') + (byKey[k].unit ? ' ' + byKey[k].unit : '');
  function varying() { // radius, speed and friction, plus whatever differs between the listed runs
    const keys = ['radius', 'speed', 'mu'], all = RIDE_KEYS.filter(k => keys.includes(k) || runs.some(q => q.S[k] !== runs[0].S[k])).filter(k => runs.some(q => applies(k, q.S)));
    return all.filter(k => k !== 'radius' || runs.some(q => q.S.shape !== 'straight')).filter(k => k !== 'seed' || runs.some(q => q.S.irregularity !== 'none'));
  }
  const heading = k => k === 'model' ? 'Model' : k === 'contact' ? 'Contact' : k === 'shape' ? 'Track' : k === 'irregularity' ? 'Surface' : plain(byKey[k]);
  const metric = (m, s) => s && Number.isFinite(s[m.id]) ? signed(s[m.id] * m.k, m.d) : '';
  const outcome = q => !q.done ? 'running' : q.summary.stopped !== null ? `stopped at ${q.summary.stopped.toFixed(0)} m` : 'completed';
  function showRuns() {
    const keys = varying(), cols = METRICS.filter(m => !m.vehicle || runs.some(q => q.S.model === 'vehicle'));
    $('runs').innerHTML = `<thead><tr><th>Show</th><th>Run</th><th></th><th>Outcome</th>${keys.map(k => `<th>${heading(k)}</th>`).join('')}${cols.map(m => `<th title="${m.label}">${RailPlots.withUnit(m.short, m.unit).replace('_', '')}</th>`).join('')}</tr></thead><tbody>`
      + runs.map(q => `<tr data-no="${q.no}"${q === D ? ' class="now"' : ''}><td><label class="tick"><input type="checkbox" id="run-${q.no}"${q.color ? ' checked' : ''}${q === D ? ' disabled' : ''} aria-label="Show run ${q.no} in the charts"><i style="background:var(${q.color || '--line'})"></i></label></td><td>${q.no}</td><td>${q === D ? 'playing' : '<button class="play-run">Play</button>'}</td><td>${outcome(q)}</td>`
        + keys.map(k => `<td>${!applies(k, q.S) || (k === 'radius' && q.S.shape === 'straight') ? '–' : setting(q.S, k)}</td>`).join('') + cols.map(m => `<td>${metric(m, q.summary)}</td>`).join('') + '</tr>').reverse().join('') + '</tbody>';
  }
  $('runs').onchange = e => { const q = runs.find(v => 'run-' + v.no === e.target.id); if (!q) return; if (e.target.checked) give(q); else q.color = null; showRuns(); drawCharts(); };
  $('runs').onclick = e => { const b = e.target.closest('.play-run'); if (b) playRun(runs.find(q => q.no === +b.closest('tr').dataset.no)); };
  $('clear-runs').onclick = () => { for (const q of runs.slice()) if (q !== D) dropRun(q); showRuns(); drawCharts(); };
  function playRun(q) { // put a finished run back on screen without simulating again
    if (worker) { worker.terminate(); worker = null; dropRun(D); }
    if (rec) stopRecording(true);
    runId++; D = q; give(q); S = { ...S, ...Object.fromEntries(RIDE_KEYS.map(k => [k, q.S[k]])) }; ran = { ...S };
    geo.y0 = gauge0 + physics(S).gaugeWidening / 2; showTrack(D.track, D.table);
    time = 0; playing = !stillness; showPlay(); showSettings(); remember(); finish(q.info);
  }

  // -------------------------------------------------------------- charts
  const seekFrom = t => { playing = false; showPlay(); seek(t); };
  const groupOf = q => q.body ? q.label.replace(/ (lateral|vertical|roll|pitch|yaw).*/, '') : q.label.endsWith(', left') ? 'Left wheel' : q.label.endsWith(', right') ? 'Right wheel' : 'Wheelset';
  const GROUPS = [...new Set(QUANTITIES.map(groupOf))];
  const options = pick => GROUPS.map(g => `<optgroup label="${g}">` + QUANTITIES.filter(q => groupOf(q) === g).map(q => `<option value="${q.id}"${q.id === pick ? ' selected' : ''}>${RailPlots.withUnit(q.label, q.unit).replace(/_(\w)/, '$1')}</option>`).join('') + '</optgroup>').join('');
  const valueAt = (run, q, i) => !q.body ? q.get(rowsOf(run), i * NC) : run.body ? q.get(run.body, i * NB) : NaN;
  const column = (run, id) => Float64Array.from({ length: run.n }, (_, i) => valueAt(run, quantity[id], i));
  const timeCharts = ['y', 'psi', 'yqL', 'yqR', 'angR', 'TgR'].map((id, i) => {
    const c = RailPlots.chart($('chart-grid'), { label: 'Chart over the ride', onPick: v => seekFrom($('x-axis').value === 's' ? v / D.S.speed : v) });
    c.picks.innerHTML = `<select id="chart-${i}" aria-label="Quantity in chart ${i + 1}">${options(id)}</select>`;
    c.pick = $('chart-' + i); c.pick.onchange = drawCharts; return c;
  });
  const phase = RailPlots.chart($('extra-grid'), { label: 'Phase plot' });
  phase.picks.innerHTML = `<h3>Phase plot</h3><select id="phase-y" aria-label="Vertical axis">${options('vy')}</select><span>against</span><select id="phase-x" aria-label="Horizontal axis">${options('y')}</select>`;
  const freq = RailPlots.chart($('extra-grid'), { label: 'Frequency spectrum' });
  freq.picks.innerHTML = `<h3>Frequency spectrum</h3><select id="freq-q" aria-label="Quantity in the spectrum">${options('y')}</select>`;
  $('axle').innerHTML = $('axle-2').innerHTML = ['1, leading', '2', '3', '4, trailing'].map((n, i) => `<option value="${i}">${n}</option>`).join('');
  $('axle').onchange = $('axle-2').onchange = e => { axle = +e.target.value; $('axle').value = $('axle-2').value = axle; drawCharts(); };
  $('patch-show').onchange = () => { lastPatches = ''; };
  for (const id of ['phase-x', 'phase-y', 'freq-q', 'x-axis']) $(id).onchange = drawCharts;
  function drawCharts() {
    const list = shown().filter(q => q.n > 1).sort((a, b) => (b === D) - (a === D)), dist = $('x-axis').value === 's'; // the playing run first
    const line = (q, x, y) => ({ name: 'run ' + q.no, color: q.color, x, y });
    const end = Math.max(...list.map(q => (q.done ? (q.n - 1) / q.fs : q.T) * (dist ? q.S.speed : 1)), 0.1);
    const xs = list.map(q => Float64Array.from({ length: q.n }, (_, i) => i / q.fs * (dist ? q.S.speed : 1)));
    for (const c of timeCharts) {
      const q = quantity[c.pick.value];
      c.setLines(list.map((r, i) => line(r, xs[i], column(r, q.id))), { xLabel: dist ? 'Distance s (m)' : 'Time t (s)', xRange: [0, end], floor: q.floor, zeroY: !/^(Q|N|uw|p0|mu)/.test(q.id), limits: q.limits ? q.limits(D.S) : [] });
    }
    const a = quantity[$('phase-x').value], b = quantity[$('phase-y').value], name = q => RailPlots.withUnit(q.label, q.unit).replace('_', '');
    phase.setLines(list.map(r => line(r, column(r, a.id), column(r, b.id))), { xLabel: name(a), xFloor: a.floor, floor: b.floor, trim: 0.002 });
    const f = quantity[$('freq-q').value], sp = list.filter(r => r.done).map(r => { const v = RailPlots.spectrum(column(r, f.id), r.fs); return v && line(r, v.x, v.y); }).filter(Boolean);
    freq.setLines(sp, { xLabel: 'Frequency (Hz), last two thirds of the ride', xRange: [0, 25], floor: f.floor / 1e4, zeroY: true, trim: 0, dense: true, hint: 'Amplitude. Point at a peak to read its frequency.' });
  }
  function chartCursors() {
    const dist = $('x-axis').value === 's';
    for (const c of timeCharts) c.showAt(dist ? time * D.S.speed : time, dist ? 'm' : 's');
    freq.showAt(null, 'Hz');
    phase.showDot(valueAt(D, quantity[$('phase-x').value], st.i), valueAt(D, quantity[$('phase-y').value], st.i));
  }

  // -------------------------------------------------------- save and share
  const note = t => { $('share-note').textContent = t; };
  const inClaude = !!(window.claude && window.claude.use);
  async function save(filename, blob) {
    if (inClaude) {
      const dl = await window.claude.use('downloads');
      if (!dl) { note('Saving files is not available in this view.'); return false; }
      try { await dl.save({ filename, data: blob }); note('Saved ' + filename); return true; } catch (e) { note('The file was not saved.'); return false; }
    }
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000); note('Saved ' + filename); return true;
  }

  /** What produced the animation on screen: the ride that was simulated and the way it is shown. */
  function provenance(video) {
    const o = { ...S, ...Object.fromEntries(RIDE_KEYS.map(k => [k, D.S[k]])) }, veh = o.model === 'vehicle', straight = o.shape === 'straight', date = new Date();
    const two = v => String(v).padStart(2, '0'), stamp = [date.getFullYear(), two(date.getMonth() + 1), two(date.getDate())], clock = [two(date.getHours()), two(date.getMinutes()), two(date.getSeconds())];
    const used = FIELDS.filter(f => applies(f.key, o) && !(straight && ['radius', 'transition', 'cant'].includes(f.key)) && !(f.key === 'fallRate' && o.fall === 1) && !(f.key === 'seed' && o.irregularity === 'none'));
    const fields = used.map(f => ({ key: f.key, value: o[f.key].toFixed(digits(f)), unit: f.unit, always: (RIDE.includes(f) && !(f.key === 'cant' && !o.cant)) || f.key === 'tangent' || f.key === 'exaggerate', changed: o[f.key] !== f.def }));
    const surface = { none: 'smooth', low: 'light-roughness', high: 'rough' }[o.irregularity], hertz = o.contact === 'ellipse' ? ['hertz'] : [];
    const name = RailMetadata.fileName([o.model, straight ? 'straight' : o.shape === 's' ? 's-curve' : o.shape, surface, ...hertz], fields, [`${CAMS[o.cam].toLowerCase().replace(' ', '-')}-view`, ...(video && filmRate() < 0.995 ? [`speed=${filmRate().toFixed(2)}x`] : []), stamp.join('') + '-' + clock.join('')]);
    const label = f => f.key === 'curve' && straight ? 'Track length' : f.key === 'tangent' && straight ? 'Extra straight length' : plain(f);
    const results = METRICS.filter(m => Number.isFinite(D.summary[m.id])).map(m => `${m.label}: ${metric(m, D.summary)}${m.unit ? ' ' + m.unit : ''}`);
    const text = ['Made with Rail wheelset animator', `Created: ${stamp.join('-')} ${clock.join(':')}`, RailMetadata.CODE + encode(o), '',
      `Model: ${MODELS[o.model]}`, `Track: ${SHAPES[o.shape]}`, `Surface: ${{ none: 'smooth', low: 'ERRI B176 low', high: 'ERRI B176 high' }[o.irregularity]}`,
      'Profiles: S1002 wheel, UIC60 rail 1:40', `Contact: ${{ strips: 'elastic strips (non-Hertzian) with FASTSIM', ellipse: 'Hertz ellipse with FASTSIM' }[o.contact]}`, ...used.map(f => `${label(f)}: ${o[f.key].toFixed(digits(f))}${f.unit ? ' ' + f.unit : ''}`),
      ...(veh ? [`Axle load (derived): ${axleLoadOf(o).toFixed(1)} kN`, `Cant deficiency (derived): ${cantDeficiency(o).toFixed(0)} mm`, 'Vehicle data: Manchester Benchmark vehicle 1 unless changed; some mounting heights identified from its published modes'] : []), '',
      `Ride duration: ${endTime().toFixed(2)} s`, `Camera at the start: ${CAMS[o.cam]}`, `Playback speed: ${+filmRate().toFixed(3)}x`, ...(veh ? [`Wheelset in the readout: ${axle + 1}`] : []), '', `Outcome: ${outcome(D)}`, ...results].join('\n');
    return { name, text };
  }
  function compose(g, c) { // the 3D frame with its readout, for pictures and video
    g.drawImage($('view'), 0, 0, c.width, c.height);
    g.fillStyle = '#14181cc9'; const L = lines(); g.fillRect(20, 20, 288, 23 + 29 * L.length); g.fillStyle = '#fff'; g.textBaseline = 'middle';
    L.forEach(([a, b], i) => { g.font = '500 20px Barlow, sans-serif'; g.textAlign = 'left'; g.fillText(a, 38, 46 + 29 * i); g.font = '600 20px Barlow, sans-serif'; g.textAlign = 'right'; g.fillText(b, 290, 46 + 29 * i); });
    const cap = `${S.shape === 'straight' ? 'Straight track' : ran.radius + ' m curve'}, ${ran.speed} m/s, μ ${ran.mu.toFixed(3)}` + (ran.model === 'vehicle' && ran.cant && S.shape !== 'straight' ? `, cant ${ran.cant} mm` : '') + (S.exaggerate > 1 ? `, yaw shown ${S.exaggerate}×` : '') + (rec && rec.rate < 0.995 ? `, ${rec.rate.toFixed(2)}× speed` : '');
    g.textAlign = 'left'; g.font = '500 18px Barlow, sans-serif'; const w = g.measureText(cap).width;
    g.fillStyle = '#14181cc9'; g.fillRect(20, c.height - 52, w + 32, 34); g.fillStyle = '#fff'; g.fillText(cap, 36, c.height - 34);
  }
  function frameCanvas() { const canvas = document.createElement('canvas'); canvas.width = 1280; canvas.height = 720; return { canvas, ctx: canvas.getContext('2d') }; }

  let rec = null, ready = null;
  // a run that stopped early is filmed in slow motion, so that its video still lasts RIDE_TIME
  const filmRate = () => D.summary.stopped !== null ? Math.min(S.rate, endTime() / RIDE_TIME) : S.rate;
  function startRecording() {
    if (!D || !D.done) return note('Wait until the ride is worked out, then record.');
    const type = window.MediaRecorder && ['video/mp4;codecs=avc1.42E01F', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find(t => MediaRecorder.isTypeSupported(t));
    if (!type || !HTMLCanvasElement.prototype.captureStream) return note('This browser cannot record video. Try Chrome, Edge or Safari.');
    const f = frameCanvas(), chunks = [], made = provenance(true), m = new MediaRecorder(f.canvas.captureStream(30), { mimeType: type, videoBitsPerSecond: 8e6 });
    m.ondataavailable = e => e.data.size && chunks.push(e.data);
    rec = { ...f, m, cancelled: false, rate: filmRate() };
    const mine = rec;
    m.onstop = async () => {
      if (mine.cancelled) return note('Recording cancelled.');
      const bytes = new Uint8Array(await new Blob(chunks).arrayBuffer()); if (mine.cancelled) return;
      const file = RailMetadata.tagVideo(bytes, made.name, made.text), ext = type.includes('mp4') ? '.mp4' : '.webm';
      ready = { name: made.name + ext, blob: new Blob([file.bytes], { type: type.split(';')[0] }) }; offerVideo(); saveVideo();
      if (!file.tagged) $('share-note').textContent += ' The full list of settings could not be stored inside this video.';
    };
    scene.resize(1280, 720); time = 0; playing = true; tick.ended = 0; showPlay(); m.start(500);
    offerVideo(); note(`Recording takes ${Math.ceil(endTime() / rec.rate)} seconds. Keep this tab open.`);
  }
  function stopRecording(cancel) {
    const r = rec; if (!r) return;
    rec = null; r.cancelled = !!cancel; tick.w = 0; playing = false; showPlay(); offerVideo(); r.m.stop();
  }
  async function saveVideo() { // the file stays available if the viewer declines
    const r = ready; if (!r || r.busy) return;
    r.busy = true; const ok = await save(r.name, r.blob); r.busy = false;
    if (ready === r) { if (ok) ready = null; offerVideo(ok ? 'Saved. The file name and the file hold the settings.' : 'Press to save the finished video.'); }
  }
  /** Bring both video buttons in line with what they will do next. */
  function offerVideo(text) {
    const done = !!(D && D.done), label = rec ? 'Cancel' : ready ? 'Save video' : 'Download video';
    $('download').hidden = !done; for (const id of ['download-video', 'save-video']) { $(id).textContent = label; $(id).disabled = !done; }
    $('download-note').textContent = rec ? '' : text || (ready ? 'Preparing the file…' : 'Your animation is ready.');
  }
  $('save-video').onclick = $('download-video').onclick = () => { if (rec) stopRecording(true); else if (ready) saveVideo(); else startRecording(); };
  $('save-image').onclick = () => {
    if (!D || !D.n || rec) return;
    if (!D.done) return note('Wait until the ride is worked out, then save.');
    const { name } = provenance(), f = frameCanvas(); scene.resize(1280, 720); drawFrame(); compose(f.ctx, f.canvas); tick.w = 0;
    f.canvas.toBlob(b => save(name + '.png', b), 'image/png');
  };
  $('save-data').onclick = () => {
    if (!D || !D.done) return note('Wait until the ride is worked out, then save.');
    const names = D.body ? [...D.ws.flatMap((_, w) => RailSim.CHANNELS.map(c => `ws${w + 1}_${c}`)), ...RailSim.BODY_CHANNELS] : RailSim.CHANNELS, out = [names.join(',')];
    const row = i => [...D.ws.map(R => R.subarray(i * NC, (i + 1) * NC)), ...(D.body ? [D.body.subarray(i * NB, (i + 1) * NB)] : [])].flatMap(v => Array.from(v));
    for (let i = 0; i < D.n; i++) out.push(Array.from(row(i), v => Number.isFinite(v) ? +v.toPrecision(7) : '').join(','));
    save(provenance().name + '.csv', new Blob([out.join('\n') + '\n'], { type: 'text/csv' }));
  };
  $('open-animator').onclick = async () => { // the run as DYNARAIL files, handed over in this browser
    if (!D || !D.done) return note('Wait until the ride is worked out, then open it.');
    note('Writing the files…'); await new Promise(r => setTimeout(r, 30));
    try {
      const o = physics(D.S), pack = { files: AnimatorFiles.fromRun({ sim: RailSim, o, ws: D.ws, n: D.n, profiles, digits: 6, every: Math.max(1, Math.round(D.fs / 100)) }), settings: AnimatorFiles.settings(RailSim, o, D.ws.length) };
      await AnimatorStore.put('handoff', pack); location.href = 'animator.html#from-simulator';
    } catch (e) { note('The run could not be handed over: ' + (e.message || e)); }
  };
  $('copy').onclick = async () => {
    const text = inClaude ? encode(S) : location.href.replace(/#.*/, '') + '#' + encode(S);
    try { await navigator.clipboard.writeText(text); note(inClaude ? 'Code copied.' : 'Link copied.'); } catch (e) { $('code').select(); note('Press Ctrl+C to copy the selected code.'); }
  };
  function loadCode(text) {
    const o = decode(text); if (!o) return note('That code is not complete. Copy it again and retry.');
    openSetup(o); note('Setup loaded.');
  }
  function openSetup(o) { S = o; applyLook(); for (const q of runs) if (q.done) q.color = null; start(); } // a new subject: start with clean charts
  $('load-video').onclick = () => $('video-file').click();
  $('video-file').onchange = async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    const code = RailMetadata.codeIn(new Uint8Array(await f.arrayBuffer())); if (code) loadCode(code); else note('That video holds no settings from this site.');
  };
  $('load').onclick = () => loadCode($('code').value);
  $('code').onkeydown = e => { if (e.key === 'Enter') loadCode($('code').value); };

  // -------------------------------------------------------------- events
  $('presets').onclick = e => { const b = e.target.closest('button'); if (b && scene) { openSetup({ ...DEFAULTS, ...PRESETS[b.dataset.i][1] }); } };
  for (const f of FIELDS) {
    const box = $(f.key);
    $(f.key + '-slide').oninput = e => change({ [f.key]: round(f, +e.target.value) });
    box.onchange = () => { const v = parseFloat(box.value); if (Number.isFinite(v)) change({ [f.key]: round(f, v) }); box.value = S[f.key].toFixed(digits(f)); };
  }
  $('vehicle-reset').onclick = () => change(Object.fromEntries(VEHICLE.map(f => [f.key, f.def])));
  $('duration-slide').oninput = e => change({ curve: lengthFor(S, +e.target.value) });
  $('duration').onchange = e => { const v = parseFloat(e.target.value); if (v > 0) change({ curve: lengthFor(S, v) }); e.target.value = durationOf(S).toFixed(1); };
  $('model-reset').onclick = () => change({ contact: DEFAULTS.contact, ...Object.fromEntries(MODEL.map(f => [f.key, f.def])) });
  $('save-runs').onclick = () => {
    const keys = RIDE_KEYS, rows = [['run', ...keys, ...METRICS.map(m => m.id + (m.unit ? ` [${m.unit}]` : '')), 'outcome'].join(',')];
    for (const q of runs) if (q.done) rows.push([q.no, ...keys.map(k => q.S[k]), ...METRICS.map(m => metric(m, q.summary).replace('−', '-')), outcome(q)].join(','));
    save('wheelset-runs.csv', new Blob([rows.join('\n') + '\n'], { type: 'text/csv' }));
  };
  $('model-kind').onchange = e => { // the whole vehicle needs a wider view, at its true yaw angles
    const veh = e.target.value === 'vehicle'; change({ model: e.target.value, cam: veh ? 'vehicle' : S.cam === 'vehicle' ? 'chase' : S.cam, exaggerate: veh ? 1 : 10 });
  };
  $('shell').onchange = e => change({ shell: e.target.value });
  $('shape').onchange = e => change({ shape: e.target.value });
  $('sky').onchange = e => change({ sky: e.target.value });
  $('paint').onchange = e => change({ paint: +e.target.value });
  $('irregularity').onchange = e => change({ irregularity: e.target.value });
  $('contact-model').onchange = e => change({ contact: e.target.value });
  $('playback-rate').onchange = e => change({ rate: +e.target.value });
  for (const k of ['forces', 'patches', 'scenery']) $('show-' + k).onchange = e => change({ [k]: e.target.checked });
  $('ride').onsubmit = e => { e.preventDefault(); if (scene) { start(); if (innerWidth <= 900) $('stage').scrollIntoView({ behavior: stillness ? 'auto' : 'smooth' }); } };
  $('look').onsubmit = e => e.preventDefault();
  $('cams').onclick = e => { const c = e.target.dataset.cam; if (c) { applyLook.cam = null; change({ cam: c }); } };
  $('play').onclick = togglePlay;
  $('seek').oninput = e => seekFrom(e.target.value / 1000 * span());
  $('zoom-in').onclick = () => scene.zoom(0.8); $('zoom-out').onclick = () => scene.zoom(1.25);
  const view = $('view'), touch = new Map(); let pinch = 0;
  view.onpointerdown = e => { touch.set(e.pointerId, [e.clientX, e.clientY]); view.setPointerCapture(e.pointerId); };
  view.onpointermove = e => {
    const p = touch.get(e.pointerId); if (!p || !scene) return;
    if (touch.size === 1) scene.orbit((e.clientX - p[0]) * 0.35, (e.clientY - p[1]) * 0.25);
    touch.set(e.pointerId, [e.clientX, e.clientY]);
    if (touch.size === 2) { const [a, b] = [...touch.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch) scene.zoom(pinch / d); pinch = d; }
  };
  view.onpointerup = view.onpointercancel = e => { touch.delete(e.pointerId); pinch = 0; };
  view.addEventListener('wheel', e => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); scene.zoom(Math.exp(e.deltaY * 0.01)); } }, { passive: false });
  view.onkeydown = e => {
    const k = { ArrowLeft: [-5, 0], ArrowRight: [5, 0], ArrowUp: [0, 4], ArrowDown: [0, -4] }[e.key];
    if (k) { e.preventDefault(); scene.orbit(...k); } else if (e.key === ' ') { e.preventDefault(); togglePlay(); }
  };
  addEventListener('hashchange', () => { const h = location.hash.slice(1); if (h && h !== own && scene) { const o = decode(h); if (o) openSetup(o); } });

  // ---------------------------------------------------------------- boot
  let saved = null; try { saved = localStorage.getItem('wheelset-setup'); } catch (e) { /* private mode */ }
  saved = saved && decode(saved); S = decode(location.hash) || (saved && atLeast(saved, RIDE_TIME)) || S; // links keep their exact length
  const section = document.getElementById(location.hash.slice(1)); // a link to a part of the page, such as #checks
  showSettings(); showPlay();
  (async () => {
    try {
      const r = await fetch('profiles.json'); if (!r.ok) throw new Error(r.status);
      profiles = await r.json();
    } catch (e) { return status('The wheel and rail profiles did not load. Reload the page to try again.', true); }
    geo = RailSim.makeGeometry(profiles); gauge0 = geo.y0;
    if (!window.THREE) return status('The 3D library did not load. Check your connection and reload.', true);
    try { scene = RailScene.create($('view'), geo); } catch (e) { return status('This browser cannot show 3D graphics. Turn on hardware acceleration or try another browser.', true); }
    sections = [RailPlots.section($('sec-L'), geo, -1), RailPlots.section($('sec-R'), geo, 1)]; maps = { L: RailPlots.patchMap($('patch-L')), R: RailPlots.patchMap($('patch-R')) };
    applyLook(); start(); requestAnimationFrame(tick);
    const study = RailStudy.create({ profiles, DEFAULTS, current: () => S, load: v => { const cam = S.cam; openSetup({ ...v, cam }); $('stage').scrollIntoView({ behavior: stillness ? 'auto' : 'smooth' }); }, save, maxTime, describe: (o, varied) => ['radius', 'speed', 'mu', 'axleLoad'].filter(k => k !== varied && applies(k, o)).filter(k => k !== 'radius' || o.shape !== 'straight').map(k => `${plain(byKey[k]).split(' ').pop().replace('load', 'axle load')} ${setting(o, k)}`).join(', ') });
    stability = RailStability.create({ profiles, current: () => S, proposeStudy: (a, b) => { // 700 m of straight track, started 5 mm off centre, as in the Manchester Benchmarks
      change({ model: 'vehicle', cam: 'vehicle', exaggerate: 1, shape: 'straight', tangent: 0, curve: 700, offset: 5, irregularity: 'none' }); study.propose('speed', a, b, 8, 'yRms');
    } });
    if (section) section.scrollIntoView({ behavior: 'instant' }); // what lies above it has only just been drawn
  })();
}
