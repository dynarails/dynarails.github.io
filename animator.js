/* DYNARAIL Animator: files, settings, playback. Reading is in animator-core.js, drawing in animator-panels.js and animator-scene.js. */
{
  const $ = id => document.getElementById(id), C = AnimatorCore, P = AnimatorPanels, make = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
  const FILES = { out: ['*.out', 'out'], RL: ['left *.RAL', 'ral', 'RR'], RR: ['right *.RAL', 'ral', 'RL'], WL: ['left *.WHL', 'whl', 'WR'], WR: ['right *.WHL', 'whl', 'WL'], rut: ['*.rut', 'rut'] }, SYM = 'SYMMETRIC', PAIRS = [['RL', 'RR', 'rail profiles'], ['WL', 'WR', 'wheel profiles']];
  const MAIN = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7'], EXTRA = ['p8', 'p9', 'p10', 'p11'], PLOTS = ['p4', 'p5', 'p6', 'p7'], MAX_CURVES = 8, MAX_UNITS = 3;
  const PLOT_NAMES = { p4: 'Wheelset lateral position', p5: 'Wheelset yaw', p6: 'Left normal forces', p7: 'Right normal forces' };
  const fresh = () => ({ symmetric: {}, params: {}, practice: 'low', wheelset: null, offsets: {}, map: {}, on: Object.fromEntries([...MAIN.map(p => [p, true]), ...EXTRA.map(p => [p, false])]), trk: true, ws: true, glass: false, pressure: false, vectors: 'contact', arrows: 1, motion: 1, rate: 1, plots: Object.fromEntries(PLOTS.map(p => [p, { names: null, gaps: true }])) });
  /** Saved settings over the defaults; anything of the wrong kind is ignored. */
  function merged(saved) {
    const s = fresh(); if (!saved) return s;
    for (const k in s) if (saved[k] !== undefined && saved[k] !== null && typeof saved[k] === (s[k] === null ? 'number' : typeof s[k])) s[k] = k === 'on' ? { ...s.on, ...saved.on } : k === 'plots' ? Object.fromEntries(PLOTS.map(p => { const q = saved.plots[p] || {}; return [p, { names: Array.isArray(q.names) ? q.names.filter(n => typeof n === 'string') : null, gaps: q.gaps !== false }]; })) : saved[k];
    return s;
  }
  let S = merged(AnimatorStore.settings()), files = {}, temp = null, run = null, scene = null, noScene = false, row = 0, playing = false, clock = 0, last = 0, dirty = true, color = {}, stale = false, reading = 0, loadNote = '', filming = false;
  const ui = { views: {}, span: [0, 1], plots: {} }, panels = {}, seen = new Set(), emptyBox = $('empty'); let p1 = null; // the 3D panel, kept because it owns the WebGL context
  const save = () => { if (!temp && !AnimatorStore.save(S)) loadNote = 'This browser does not let the page save your choices.'; };

  // -------------------------------------------------------------- files
  const rows = {};
  for (const [key, [title, ext, other]] of Object.entries(FILES)) {
    const pick = make('input', { type: 'file', accept: `.${ext},.${ext.toUpperCase()}`, hidden: true }), button = make('button', { type: 'button', textContent: `Upload ${title}` }), field = make('input', { type: 'text', placeholder: `Upload ${title} file`, spellcheck: false, autocomplete: 'off', readOnly: !other }), state = make('p', { className: 'state' });
    field.setAttribute('aria-label', `File for ${title}`); const end = make('button', { type: 'button', className: other ? 'mirror' : 'clear', textContent: other ? 'Mirror' : 'Clear', title: other ? `Type ${SYM}: use the other side, mirrored` : 'Empty this field' });
    button.onclick = () => pick.click(); pick.onchange = () => { if (pick.files[0]) load(key, pick.files[0]); pick.value = ''; };
    end.onclick = () => { if (!files[key] && !S.symmetric[key] && other) typed(key, SYM); else empty(key); };
    field.onchange = () => typed(key, field.value); rows[key] = { field, state, end }; $('file-rows').append(make('div', { className: 'file' }, button, field, end, state, pick));
  }
  function typed(key, text) {
    const t = text.trim(); if (files[key] && t === files[key].name) return;
    if (!t) return empty(key); if (t.toUpperCase() === SYM) { if (temp) leave(false); delete files[key]; S.symmetric[key] = true; if (!temp) AnimatorStore.drop(key).catch(() => {}); save(); return changed(); }
    delete files[key]; S.symmetric[key] = false; files[key] = { name: t, error: `“${t.slice(0, 60)}” is not accepted here. Use the Upload button, or type ${SYM} to mirror the other side.` }; changed();
  }
  function empty(key) { delete files[key]; S.symmetric[key] = false; if (!temp) AnimatorStore.drop(key).catch(() => {}); save(); changed(); }
  const extension = name => (/\.([^.\\/]+)$/.exec(name) || [, ''])[1].toLowerCase();
  function readOut(file, name) { // in a worker, so that a large file does not freeze the page
    const show = p => { rows.out.state.textContent = `Reading… ${Math.round(p * 100)} %`; };
    return new Promise((ok, no) => {
      let w; const here = () => C.readOut(file, name, show).then(ok, no); try { w = new Worker('animator-worker.js'); } catch (e) { return here(); }
      w.onerror = () => { w.terminate(); here(); }; w.onmessage = e => { if (e.data.progress !== undefined) return show(e.data.progress); w.terminate(); if (e.data.error) no(new C.DataError(e.data.error)); else ok(e.data.out); }; w.postMessage({ file, name });
    });
  }
  /** Read one file into its row. keep: it came from the browser's store and need not be stored again. */
  async function load(key, file, keep) {
    if (temp && !keep) leave(false);
    const [title, ext] = FILES[key], entry = files[key] = { name: file.name, date: file.lastModified ? new Date(file.lastModified).toISOString() : null, size: file.size, blob: file, busy: true }; S.symmetric[key] = false; reading++; refresh();
    try {
      if (extension(file.name) !== ext) throw new C.DataError(`${file.name} is not a *.${ext === 'ral' || ext === 'whl' ? ext.toUpperCase() : ext} file.`);
      if (key === 'out') entry.data = C.table(await readOut(file, file.name)); else { const text = await file.text(); entry.data = key === 'rut' ? C.readRoute(text, file.name) : C.readProfile(text, file.name); }
      if (files[key] === entry && !keep && !temp) AnimatorStore.put(key, { name: file.name, blob: file, date: entry.date }).catch(() => { loadNote = `${title} is loaded, but this browser had no room to keep it for next time.`; refresh(); });
    } catch (e) { entry.error = e instanceof C.DataError ? e.message : `${file.name} could not be read (${e.message}).`; }
    entry.busy = false; reading--; if (files[key] !== entry) return; if (key === 'out' && entry.data) adopt(); save(); changed();
  }
  async function loadMany(list) { // dropped files: by extension; of two profiles, the one with a sign of "right" in its name goes right
    const other = [], pairs = { ral: [], whl: [] }, jobs = [];
    for (const f of list) { const e = extension(f.name); if (e === 'out' || e === 'rut') jobs.push([e, f]); else if (pairs[e]) pairs[e].push(f); else other.push(f.name); }
    for (const [e, a, b] of [['ral', 'RL', 'RR'], ['whl', 'WL', 'WR']]) { const isRight = f => /right|(^|[^a-z])r([^a-z]|$)|rr|rw/i.test(f.name.replace(/\.[^.]+$/, '')); const [p, q] = pairs[e]; if (p && q) { const swap = isRight(p) && !isRight(q); jobs.push([a, swap ? q : p], [b, swap ? p : q]); } else if (p) jobs.push([isRight(p) ? b : a, p]); if (pairs[e].length > 2) other.push(...pairs[e].slice(2).map(f => f.name)); }
    await Promise.all(jobs.map(j => load(...j))); if (other.length) { loadNote = `Not used: ${other.join(', ')}.`; refresh(); }
  }
  for (const type of ['dragover', 'dragleave', 'drop']) document.addEventListener(type, e => { if (![...(e.dataTransfer ? e.dataTransfer.types : [])].includes('Files')) return; e.preventDefault(); $('files').classList.toggle('over', type === 'dragover'); if (type === 'drop') { $('setup').open = true; loadMany([...e.dataTransfer.files]); } });

  // ------------------------------------------------- wheelset and columns
  const table = () => files.out && files.out.data || null;
  const proposal = () => { const out = table(); return out && S.wheelset !== null ? C.propose(out, S.wheelset) : { map: {}, notes: [] }; };
  /** Columns in use: the proposal, with the user's own choices on top. */
  function columnMap() { const out = table(), m = proposal().map; for (const id in S.map) if (S.map[id] === '') delete m[id]; else if (out && out.get(S.map[id])) m[id] = S.map[id]; return m; }
  function adopt() { const list = C.wheelsets(table()); if (!list.includes(S.wheelset)) S.wheelset = list.length ? list[0] : null; }
  const moved = (name, from, to) => { const n = name.replace(`(${from})`, `(${to})`); return table().get(n) ? n : null; };
  $('wheelset').onchange = e => {
    const from = S.wheelset, to = S.wheelset = +e.target.value;
    for (const id in S.map) if (S.map[id].endsWith(`(${from})`)) { const n = moved(S.map[id], from, to); if (n) S.map[id] = n; else delete S.map[id]; }
    for (const p of PLOTS) { const q = S.plots[p]; if (q.names) { q.names = q.names.map(n => n.startsWith('computed:') || !n.endsWith(`(${from})`) ? n : moved(n, from, to)).filter(Boolean); if (!q.names.length) q.names = null; } }
    save(); showParams(); changed(); if (run) start(true);
  };
  function chooseColumn(id, text) {
    const out = table(), it = C.itemOf[id], t = text.trim(); let c = null;
    if (!t) { if (proposal().map[id]) S.map[id] = ''; else delete S.map[id]; } // empty: leave this item out
    else {
      c = /^\d+$/.test(t) ? out.byChannel(+t) : out.get(t); if (!c) return `No column “${t.slice(0, 40)}” in ${out.name}.`;
      if (C.kindOf(c.unit) !== it.kind) return `${c.name} is not ${it.kind === 'angle' ? 'an' : 'a'} ${it.kind}, so it cannot feed this item.`;
      if (proposal().map[id] === c.name) delete S.map[id]; else S.map[id] = c.name;
    }
    save(); changed(); if (run) start(true); return '';
  }
  let listed = null;
  function showColumns() {
    const out = table(), box = $('column-list'), key = out && `${out.name}|${out.n}|${S.wheelset}|${JSON.stringify(S.map)}`; if (key === listed) return; listed = key; const at = box.scrollTop; box.replaceChildren();
    if ($('all-columns').dataset.of !== (out ? out.name + out.columns.length : '')) { $('all-columns').dataset.of = out ? out.name + out.columns.length : ''; $('all-columns').replaceChildren(...(out ? out.columns.slice(2).map(c => make('option', { value: c.name, label: `channel ${c.channel}` })) : [])); }
    if (!out || S.wheelset === null) { box.append(make('p', { className: 'hint', textContent: 'Load a *.out file first.' })); $('column-count').textContent = ''; return; }
    const map = columnMap(), lost = new Set(C.missing(map).map(i => i.id)); let group = '';
    for (const it of C.ITEMS) {
      if (it.contact && !map[it.id] && !lost.has(it.id) && it.part !== 'N') continue; // contacts the file does not have
      if (it.group !== group && it.id !== 'speed') box.append(make('h4', { textContent: group = it.group }));
      const input = make('input', { value: map[it.id] || '', placeholder: 'none' }), c = map[it.id] && out.get(map[it.id]), lab = make('label', { className: lost.has(it.id) ? 'miss' : S.map[it.id] !== undefined ? 'own' : '' }, make('span', { textContent: it.text + (c ? `, ch. ${c.channel}` : '') }), input); input.setAttribute('list', 'all-columns');
      input.onchange = () => { const bad = chooseColumn(it.id, input.value); if (bad) { input.value = map[it.id] || ''; loadNote = `${it.text}: ${bad}`; refresh(); } }; input.onfocus = () => input.select(); box.append(lab);
    }
    box.scrollTop = at; const own = Object.keys(S.map).length; $('column-count').textContent = `${Object.keys(map).length} found${lost.size ? `, ${lost.size} missing` : ''}${own ? `, ${own} changed by you` : ''}`;
  }

  // --------------------------------------------------------- parameters
  const fields = {}, offsetOf = () => S.offsets[S.wheelset] ?? null;
  for (const [key, p] of Object.entries(C.PARAMS)) {
    const input = make('input', { inputMode: 'decimal', autocomplete: 'off', placeholder: p.def === null ? 'enter in mm' : `${p.def}${p.unit ? ' ' + p.unit : ''}` }), err = make('span', { className: 'err' }); fields[key] = { input, err };
    $('param-fields').append(make('label', {}, make('span', { textContent: p.text }), input, make('span', { textContent: p.unit }), err));
    input.onchange = () => {
      const t = input.value.trim().replace(/^1\s*:\s*/, ''), v = t === '' ? null : /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(t) ? +t : NaN; err.textContent = '';
      if (v !== null && !(v >= p.min && v <= p.max) || v === 0 && key === 'gaugeHeight') { err.textContent = Number.isNaN(v) ? `${p.text}: “${t.slice(0, 20)}” is not a number. The previous value is kept.` : v < 0 ? `${p.text} cannot be negative. The previous value is kept.` : `${p.text} must be ${key === 'gaugeHeight' ? 'above 0 and at most 60' : `between ${p.min} and ${p.max}`} ${p.unit}. The previous value is kept.`; showParams(true); return; }
      if (key === 'offset') { if (v === null) delete S.offsets[S.wheelset]; else S.offsets[S.wheelset] = v; } else if (v === null) delete S.params[key]; else S.params[key] = v; save(); showParams(); changed();
    };
  }
  function showParams(keep) { for (const key in fields) { const v = key === 'offset' ? offsetOf() : S.params[key]; fields[key].input.value = v === undefined || v === null ? '' : v; if (!keep) fields[key].err.textContent = ''; } $('practice').value = S.practice; }
  const paramsNow = () => Object.fromEntries(Object.entries(C.PARAMS).map(([k, p]) => [k, (k === 'offset' ? offsetOf() : S.params[k]) ?? p.def]));
  $('practice').onchange = e => { S.practice = e.target.value; save(); changed(); if (run) start(true); };

  // ----------------------------------------------------- can it start?
  function problems() {
    const out = []; for (const key of ['out', 'rut']) if (!files[key]) out.push(`${FILES[key][0]} is not loaded.`);
    for (const [a, b, name] of PAIRS) { if (S.symmetric[a] && S.symmetric[b]) out.push(`Both ${name} say ${SYM}. Load a file for one of them.`); else if (!files[a] && !files[b]) out.push(`The ${name} are not loaded. Load both, or one and type ${SYM} for the other.`); else for (const [p, q] of [[a, b], [b, a]]) if (!files[p] && !S.symmetric[p]) out.push(`${FILES[p][0]} is not loaded. Load it, or type ${SYM} if it mirrors the other side.`); }
    if (table() && S.wheelset === null) out.push(`${files.out.name} has no wheelset with q1 to q6 and at least one wheel contact.`);
    if (table() && S.wheelset !== null) { const map = columnMap(); for (const it of C.ITEMS) if (it.rail && !map[it.id]) out.push(`${files.out.name} has no column for ${it.text}. The name must hold q${it.q} and ${it.rail}R. Open the first row in a text editor such as WordPad, or choose the column under Columns.`); }
    if (paramsNow().gaugeHeight === null) out.push('Enter the gauge point height below the rail top, in mm. It has no default.');
    return out;
  }
  const failed = () => Object.values(files).some(f => f.error), ready = () => !reading && !failed() && !problems().length;
  let startError = '';
  function refresh() {
    for (const key in rows) { const f = files[key], { field, state, end } = rows[key]; field.value = f ? f.name : S.symmetric[key] ? SYM : ''; field.classList.toggle('set', !!f); end.textContent = f || S.symmetric[key] || !FILES[key][2] ? 'Clear' : 'Mirror'; end.disabled = !f && !S.symmetric[key] && !FILES[key][2];
      state.className = `state ${f && f.error ? 'bad' : 'ok'}`; if (f && f.error) state.textContent = f.error; else if (f && f.data) state.textContent = key === 'out' ? `${f.data.columns.length} columns, ${f.data.n} rows, ${f.data.columns[1].unit === 'Ft' ? 'English' : 'SI'} units` : key === 'rut' ? `${f.data.stations.length} stations, ${f.data.stations[0][0]} to ${f.data.stations[f.data.stations.length - 1][0]} ft` : `${f.data.y.length} points`; else if (!f) state.textContent = ''; }
    const out = table(), list = out ? C.wheelsets(out) : [], sel = $('wheelset'); sel.disabled = !list.length; sel.replaceChildren(...(list.length ? list.map(n => make('option', { value: n, textContent: `Wheelset ${n}` })) : [make('option', { textContent: out ? 'No wheelset found' : 'Load a *.out file' })])); if (list.length) sel.value = S.wheelset;
    showColumns(); const any = Object.keys(files).length, p = any && !reading ? problems() : [], ul = $('problems'); ul.replaceChildren(...[startError, ...(failed() ? [] : p)].filter(Boolean).map(t => make('li', { textContent: t })), ...[loadNote].filter(Boolean).map(t => make('li', { className: 'info', textContent: t })));
    $('begin').disabled = !ready(); $('begin').textContent = run && stale ? 'Start again' : 'Start'; $('setup-line').textContent = run ? `${files.out ? files.out.name : ''}, wheelset ${run.wheelset}${stale ? '. Settings changed: press Start again.' : ''}` : '';
    for (const id of ['play-run', 'pause', 'back', 'forward', 'seek', 'jump', 'export-open']) $(id).disabled = !run || filming; $('banner').hidden = !temp; if (temp) $('banner').querySelector('p').textContent = temp.note;
  }
  function changed() { stale = !!run; startError = ''; if (run && !files.out) clearRun(); refresh(); }

  // -------------------------------------------------------------- start
  function profileOf(a, b) { return files[a] ? files[a].data : C.mirror(files[b].data); }
  function start(keepTime) {
    if (!ready()) { if (run && !problems().length) return false; if (keepTime && run) clearRun(); refresh(); return false; } let next;
    try { next = C.prepare({ out: table(), rails: { L: profileOf('RL', 'RR'), R: profileOf('RR', 'RL') }, wheels: { L: profileOf('WL', 'WR'), R: profileOf('WR', 'WL') }, route: files.rut.data, params: paramsNow(), wheelset: S.wheelset, map: columnMap(), practice: S.practice }); }
    catch (e) { startError = e instanceof C.DataError ? e.message : `The run could not be prepared (${e.message}).`; clearRun(); refresh(); return false; }
    const t = keepTime && run ? run.t[row] : null; run = next; run.notes.push(...proposal().notes); stale = false; startError = '';
    run.p0 = Math.max(1, ...run.contacts.map(c => { let m = 0; if (c.aa && c.bb) for (let i = 0; i < run.n; i++) if (c.N[i] > 0 && c.aa[i] > 0 && c.bb[i] > 0) m = Math.max(m, P.hertz({ N: c.N[i], aa: c.aa[i], bb: c.bb[i] })); return m; }));
    P.forget(); if (t === null) { ui.span = [run.t[0], run.t[run.n - 1]]; ui.views = {}; } for (const p of PLOTS) ui.plots[p] = { read: null };
    $('seek').max = run.n - 1; build(); if (scene) scene.setRun(run); peaks(); showNotes(); go(t === null ? 0 : run.rowAt(t)); clock = run.t[row]; if (t === null) { pause(); $('setup').open = false; } refresh(); return true;
  }
  function clearRun() { pause(); run = null; stale = false; row = 0; P.forget(); $('stage').replaceChildren(emptyBox); for (const k in panels) delete panels[k]; $('notes').hidden = true; $('clock').textContent = '–'; $('seek').value = 0; $('setup').open = true; }
  $('begin').onclick = () => start();

  /** Channels of a plot: the user's, or the defaults of this wheelset. */
  function namesOf(p) {
    const own = S.plots[p].names, ok = n => n.startsWith('computed:') ? run.computed.some(c => c.name === n) : !!run.out.get(n); if (own) { const kept = own.filter(ok); if (kept.length || !own.length) return kept; }
    const m = run.map; return (p === 'p4' ? [m.q2] : p === 'p5' ? [m.q6] : [1, 2, 3, 4].map(k => m[`N_${p === 'p6' ? 'L' : 'R'}${k}`])).filter(Boolean);
  }
  const uiNow = () => ({ ...S, views: ui.views, span: ui.span, plots: Object.fromEntries(PLOTS.map(p => [p, { names: namesOf(p), gaps: S.plots[p].gaps, read: ui.plots[p].read }])) });
  const titles = () => Object.fromEntries([...MAIN, ...EXTRA].map(p => [p, PLOTS.includes(p) ? S.plots[p].names ? 'Time history' : PLOT_NAMES[p] : P.TITLES[p]]));

  // ------------------------------------------------------------- panels
  const watch = new IntersectionObserver(list => { for (const e of list) { if (e.isIntersecting) seen.add(e.target.dataset.id); else seen.delete(e.target.dataset.id); } dirty = true; }), sized = new ResizeObserver(() => { place(); dirty = true; });
  sized.observe($('stage'));
  function build() {
    const box = $('stage'); emptyBox.remove(); for (const id of [...MAIN, ...EXTRA]) {
      if (!S.on[id]) { if (panels[id]) { watch.unobserve(panels[id].fig); panels[id].fig.remove(); seen.delete(id); delete panels[id]; } continue; }
      const p = panels[id] || (panels[id] = id === 'p1' ? p1 || (p1 = panel(id)) : panel(id)); if (!p.fig.isConnected) { box.append(p.fig); watch.observe(p.fig); }
    }
    place(); dirty = true;
  }
  function panel(id) {
    const canvas = make('canvas'), title = make('span'), cap = make('figcaption', {}, title), area = make('div', { className: 'draw' }, canvas), fig = make('figure', { className: 'pan' }, cap, area); fig.dataset.id = id; const p = { id, fig, title, canvas, area, g: null }; canvas.setAttribute('role', 'img'); canvas.setAttribute('aria-label', P.TITLES[id]);
    const button = (t, name, f) => { const b = make('button', { type: 'button', textContent: t, onclick: f }); b.setAttribute('aria-label', name); cap.append(b); return b; };
    if (id === 'p1') {
      const sel = make('select', { onchange: () => { scene.view.cam = sel.value; Object.assign(scene.view, { az: 0, el: 0, dist: 1 }); dirty = true; } }, ...Object.entries(AnimatorScene.CAMS).map(([value, textContent]) => make('option', { value, textContent }))); sel.setAttribute('aria-label', 'Camera'); cap.append(sel);
      const zoom = k => { scene.view.dist = Math.min(Math.max(scene.view.dist * k, 0.05), 12); dirty = true; }; button('+', 'Zoom in', () => zoom(0.8)); button('−', 'Zoom out', () => zoom(1.25)); button('Full screen', 'Full screen', full);
      p.over = make('canvas', { className: 'over' }); area.append(p.over); if (!scene && !noScene) try { scene = AnimatorScene.create(canvas); scene.setRun(run); } catch (e) { noScene = true; }
      if (noScene) { area.append(make('p', { className: 'noscript', textContent: 'The 3D view needs WebGL, which this browser has turned off. All other panels work.' })); sel.disabled = true; } else { drag(canvas, (dx, dy) => { scene.view.az -= dx * 0.35; scene.view.el += dy * 0.3; dirty = true; }); wheel(canvas, zoom); }
    } else if (['p2', 'p3', 'p8'].includes(id)) {
      const v = () => ui.views[id] || (ui.views[id] = { zoom: 1, x: 0, y: 0 }), zoom = k => { const q = v(), z = Math.min(Math.max(q.zoom / k, 0.5), 60), f = z / q.zoom; q.zoom = z; q.x *= f; q.y *= f; dirty = true; };
      button('+', 'Zoom in', () => zoom(0.7)); button('−', 'Zoom out', () => zoom(1.4)); button('Fit', 'Show the whole rail heads', () => { delete ui.views[id]; dirty = true; }); drag(canvas, (dx, dy) => { const q = v(); q.x += dx; q.y += dy; dirty = true; }); wheel(canvas, zoom);
    } else if (PLOTS.includes(id)) { fig.dataset.plot = ''; p.whole = button('Whole run', 'Show the whole run', () => zoomTime(null)); button('Channels', `Choose the channels of ${id}`, () => channels(id)); plotMouse(canvas, id); }
    return p;
  }
  function drag(el, f) { let on = null; el.onpointerdown = e => { on = [e.clientX, e.clientY]; el.setPointerCapture(e.pointerId); }; el.onpointermove = e => { if (!on) return; f(e.clientX - on[0], e.clientY - on[1]); on = [e.clientX, e.clientY]; }; el.onpointerup = el.onpointercancel = () => { on = null; }; }
  const wheel = (el, zoom) => el.addEventListener('wheel', e => { if (!e.ctrlKey && !e.metaKey && !document.fullscreenElement) return; e.preventDefault(); zoom(Math.exp(e.deltaY * 0.002)); }, { passive: false }); // plain scrolling keeps moving the page
  function plotMouse(el, id) { // click: read the values there; drag: zoom all plots to that time
    let from = null; const at = e => P.timeAt(id, e.clientX - el.getBoundingClientRect().left, ui.span);
    el.onpointerdown = e => { from = [e.clientX, at(e)]; el.setPointerCapture(e.pointerId); }; el.onpointercancel = () => { from = null; };
    el.onpointerup = e => { if (!from) return; const [x, a] = from, b = at(e); from = null; if (Math.abs(e.clientX - x) < 6) { ui.plots[id].read = b; dirty = true; } else if (a !== null && b !== null && Math.abs(b - a) > 2 * (run.t[run.n - 1] - run.t[0]) / run.n) zoomTime([Math.min(a, b), Math.max(a, b)]); };
    el.ondblclick = () => zoomTime(null);
  }
  function zoomTime(span) { ui.span = span || [run.t[0], run.t[run.n - 1]]; dirty = true; }
  function place() { if (!run) return; const box = $('stage'), b = P.layout(S.on, box.clientWidth, box.clientHeight); for (const id in b) if (panels[id]) Object.assign(panels[id].fig.style, { left: b[id].x + 'px', top: b[id].y + 'px', width: b[id].w + 'px', height: matchMedia('(max-width:760px)').matches ? '' : b[id].h + 'px' }); }
  function full() { if (document.fullscreenElement) document.exitFullscreen(); else if ($('stage').requestFullscreen) $('stage').requestFullscreen(); }
  document.addEventListener('fullscreenchange', () => { $('stage').classList.toggle('full', !!document.fullscreenElement); place(); dirty = true; });

  function colors() { const probe = make('i', { hidden: false }); document.body.append(probe); color = {}; for (const k of ['bg', 'panel', 'ink', 'soft', 'line', 'accent', 'run1', 'run2', 'run3', 'run4']) { probe.style.color = `var(--${k})`; color[k] = getComputedStyle(probe).color; } probe.style.color = 'light-dark(#c3cad0,#59636d)'; color.rail = getComputedStyle(probe).color; probe.style.color = 'light-dark(#dfe5ea,#3b444c)'; color.wheel = getComputedStyle(probe).color; probe.remove(); P.forget(); dirty = true; }
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', colors); if (document.fonts) document.fonts.ready.then(() => { P.forget(); dirty = true; });

  function surface(canvas) { const w = canvas.clientWidth, h = canvas.clientHeight, k = Math.min(devicePixelRatio || 1, 2); if (!w || !h) return null; if (canvas.width !== Math.round(w * k) || canvas.height !== Math.round(h * k)) { canvas.width = Math.round(w * k); canvas.height = Math.round(h * k); } const g = canvas.getContext('2d'); g.setTransform(k, 0, 0, k, 0, 0); g.clearRect(0, 0, w, h); return { g, w, h, k }; }
  function drawAll() {
    const frame = run.frame(row), ctx = { run, frame, color, ui: uiNow() }, names = titles(), whole = ui.span[0] === run.t[0] && ui.span[1] === run.t[run.n - 1];
    for (const id in panels) if (seen.has(id) && S.on[id]) { // panels out of sight are not drawn
      const p = panels[id], name = `${id}  ${names[id]}`; if (p.title.textContent !== name) p.title.textContent = name; if (p.whole) p.whole.hidden = whole;
      if (id === 'p1') { if (scene) { scene.resize(p.area.clientWidth, p.area.clientHeight, Math.min(devicePixelRatio || 1, 2)); scene.draw(frame, ctx.ui); } const s = surface(p.over); if (s) P.readout(s.g, s.w, s.h, ctx); } else { const s = surface(p.canvas); if (s) P.draw[id](s.g, s.w, s.h, ctx); }
    }
    $('clock').textContent = `${frame.t.toFixed(3)} s`; if (document.activeElement !== $('seek') || playing) $('seek').value = row; $('seek').setAttribute('aria-valuetext', `${frame.t.toFixed(3)} seconds`);
  }
  function tick(now) {
    if (run && !filming) {
      if (playing) { clock += Math.min((now - last) / 1000, 0.25) * S.rate; const end = run.t[run.n - 1]; if (clock >= end) { clock = end; pause(); } const i = run.rowAt(clock); if (i !== row) { row = i; dirty = true; } }
      if (dirty) { dirty = false; drawAll(); }
    }
    last = now; requestAnimationFrame(tick);
  }

  // ----------------------------------------------------------- playback
  function go(i) { if (!run) return; row = Math.min(Math.max(i, 0), run.n - 1); clock = run.t[row]; dirty = true; }
  function play() { if (!run) return; if (row >= run.n - 1) go(0); playing = true; $('play-run').classList.add('main'); } function pause() { playing = false; $('play-run').classList.remove('main'); }
  $('play-run').onclick = play; $('pause').onclick = pause; $('seek').oninput = e => { pause(); go(+e.target.value); }; $('back').onclick = () => { pause(); go(row - 1); }; $('forward').onclick = () => { pause(); go(row + 1); };
  const change = dir => { const c = run.changes, i = dir > 0 ? c.find(q => q > row) : [...c].reverse().find(q => q < row); if (i !== undefined) { pause(); go(i); } };
  document.addEventListener('keydown', e => {
    if (!run || e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open]') || /^(INPUT|SELECT|TEXTAREA|BUTTON|SUMMARY|A)$/.test(document.activeElement.tagName)) return; const step = e.shiftKey ? 10 : 1;
    if (e.key === ' ') { e.preventDefault(); if (playing) pause(); else play(); } else if (e.key === 'ArrowRight') { pause(); go(row + step); } else if (e.key === 'ArrowLeft') { pause(); go(row - step); } else if (e.key === 'n') change(1); else if (e.key === 'b') change(-1);
  });
  function peaks() {
    const best = (v, f = Math.abs) => { let m = -1, at = -1; for (let i = 0; i < run.n; i++) { const q = f(v[i]); if (q > m) { m = q; at = i; } } return m > 0 ? at : -1; }, list = [];
    const add = (t, i) => { if (i >= 0) list.push([t, i]); }; if (run.q.q2) add('largest lateral position', best(run.q.q2)); if (run.q.q6) add('largest yaw', best(run.q.q6)); add('largest cross-level roll', best(run.roll));
    for (const [s, n] of [['L', 'left'], ['R', 'right']]) { const N = new Float64Array(run.n); for (const c of run.contacts) if (c.side === s) for (let i = 0; i < run.n; i++) N[i] += c.N[i]; add(`largest normal force, ${n}`, best(N)); const lv = run.L[s].map((v, i) => run.V[s][i] > 0 ? v / run.V[s][i] : NaN); add(`largest L/V, ${n} (computed)`, best(lv)); }
    $('jump').replaceChildren(make('option', { value: '', textContent: 'choose…' }), ...(run.changes.length ? [make('option', { value: 'n', textContent: 'next change of contacts' }), make('option', { value: 'b', textContent: 'previous change of contacts' })] : []), ...list.map(([t, i]) => make('option', { value: i, textContent: t })));
  }
  $('jump').onchange = e => { const v = e.target.value; e.target.value = ''; if (v === 'n') change(1); else if (v === 'b') change(-1); else if (v !== '') { pause(); go(+v); } };

  // ------------------------------------------------------------ switches
  for (const [box, ids] of [['panel-ticks', MAIN], ['extra-ticks', EXTRA]]) for (const id of ids) { const input = make('input', { type: 'checkbox', id: `on-${id}` }); input.onchange = () => { S.on[id] = input.checked; save(); if (run) build(); }; const l = make('label', { className: 'tick' }, input, `${id} ${PLOT_NAMES[id] ? 'plot' : { p1: 'wheelset', p2: 'contacts', p3: 'patches', p8: 'wheel and rail', p9: 'values', p10: 'route', p11: 'contact path' }[id]}`); l.title = P.TITLES[id]; $(box).append(l); }
  const options = (id, list) => $(id).append(...list.map(([value, textContent]) => make('option', { value, textContent })));
  options('vectors', Object.entries(P.VECTORS)); options('arrows', [[0.5, 'half'], [1, 'normal'], [2, 'double'], [4, '4×']]); options('motion', [[1, 'true scale'], [5, '5×'], [10, '10×'], [20, '20×']]); options('rate', [[0.02, '0.02×'], [0.05, '0.05×'], [0.1, '0.1×'], [0.25, '0.25×'], [0.5, '0.5×'], [1, 'real time'], [2, '2×'], [5, '5×']]);
  for (const [id, key] of [['show-trk', 'trk'], ['show-ws', 'ws'], ['show-glass', 'glass'], ['show-pressure', 'pressure']]) $(id).onchange = e => { S[key] = e.target.checked; save(); dirty = true; };
  for (const id of ['arrows', 'motion', 'rate']) $(id).onchange = e => { S[id] = +e.target.value; save(); dirty = true; }; $('vectors').onchange = e => { S.vectors = e.target.value; save(); dirty = true; };
  function showSwitches() { for (const id of [...MAIN, ...EXTRA]) $(`on-${id}`).checked = S.on[id]; for (const [id, key] of [['show-trk', 'trk'], ['show-ws', 'ws'], ['show-glass', 'glass'], ['show-pressure', 'pressure']]) $(id).checked = S[key]; for (const id of ['arrows', 'motion', 'rate', 'vectors']) { $(id).value = S[id]; if (!$(id).value) { S[id] = fresh()[id]; $(id).value = S[id]; } } }

  // ---------------------------------------------- channels of a plot
  function channels(id) {
    const box = $('channels'), q = S.plots[id], chosen = new Set(namesOf(id)), list = $('ch-list'), all = [], note = $('ch-note'); box.querySelector('h2').textContent = `Channels of ${id}`; $('ch-search').value = ''; $('ch-gaps').checked = q.gaps; note.textContent = '';
    const unit = n => { const c = run.computed.find(d => d.name === n) || run.out.get(n); return c.unit || ''; }; list.replaceChildren();
    const group = (t, items) => { if (!items.length) return; const h = make('h3', { textContent: t }), kids = items.map(([name, label, extra]) => { const input = make('input', { type: 'checkbox', checked: chosen.has(name) }); input.onchange = () => {
      note.textContent = ''; if (input.checked) { if (chosen.size >= MAX_CURVES) { input.checked = false; note.textContent = `A plot holds at most ${MAX_CURVES} curves. Untick one first.`; return; } if (new Set([...chosen, name].map(unit)).size > MAX_UNITS) { input.checked = false; note.textContent = `A plot holds at most ${MAX_UNITS} different units. Untick a channel with another unit first.`; return; } chosen.add(name); } else chosen.delete(name);
      q.names = [...chosen]; ui.plots[id].read = ui.plots[id].read ?? null; save(); dirty = true; }; const l = make('label', {}, input, label, make('small', { textContent: extra })); l.dataset.find = `${label} ${extra}`.toLowerCase(); return l; }); all.push([h, kids]); list.append(h, ...kids); };
    const of = c => [c.name, C.label(c), `body ${c.body ?? '–'}, channel ${c.channel}`], cols = run.out.columns.slice(2); group(`Wheelset ${run.wheelset}`, cols.filter(c => c.body === run.wheelset).map(of)); group('Computed by the Animator', run.computed.map(c => [c.name, c.label, 'computed'])); group('Other bodies', cols.filter(c => c.body !== run.wheelset).map(of));
    $('ch-search').oninput = e => { const t = e.target.value.trim().toLowerCase().split(/\s+/); for (const [h, kids] of all) { let n = 0; for (const k of kids) { k.hidden = !t.every(w => k.dataset.find.includes(w)); n += !k.hidden; } h.hidden = !n; } };
    $('ch-gaps').onchange = e => { q.gaps = e.target.checked; save(); dirty = true; }; box.showModal(); $('ch-search').focus();
  }
  $('ch-search').onkeydown = e => { if (e.key === 'Enter') e.preventDefault(); };

  // -------------------------------------------------------------- checks
  function checkLines() {
    const c = run.check, si = !run.english, L = [];
    L.push([!c.failed, `Contact angle: ${c.tested} values computed from the wheel profile and the roll, compared with CntANG. ${c.failed ? `${c.failed} are off by more than ${C.TOLERANCE.contactAngle} deg` : `All agree within ${C.TOLERANCE.contactAngle} deg`} (largest difference ${c.worst.toFixed(3)} deg).`]);
    L.push([!c.sign, c.sign ? `${c.sign} contact angles have an unexpected sign.` : 'Contact angle signs: left positive, right negative, as expected.']);
    let most = 0; for (let i = 0; i < run.n; i++) most = Math.max(most, run.count(i)); L.push([true, `Contacts: up to ${most} at once, ${run.changes.length} change${run.changes.length === 1 ? '' : 's'} of contacts during the run.`]);
    L.push([true, `Geometry: W = B/2 + t = ${run.W} mm. Rail tops at y = ${run.y0.L.toFixed(2)} and ${run.y0.R.toFixed(2)} mm. Axle at rest ${run.H0.toFixed(2)} mm above the rails.`]);
    L.push([true, `Route: wheelset ${run.wheelset} runs from ${(run.dist[0] * (si ? C.FT : 1)).toFixed(1)} to ${(run.dist[run.n - 1] * (si ? C.FT : 1)).toFixed(1)} ${si ? 'm' : 'ft'}, inside the stations of ${run.route.name}.`]);
    let lo = Infinity, hi = -Infinity; for (let i = 1; i < run.n; i++) { const v = (run.dist[i] - run.dist[i - 1]) / (run.t[i] - run.t[i - 1]); if (v < lo) lo = v; if (v > hi) hi = v; } const steady = hi - lo < 0.02 * Math.abs(hi); L.push([steady, steady ? `Speed from the distance column: ${(hi * C.FT).toFixed(2)} m/s, constant.` : `Speed from the distance column varies from ${(lo * C.FT).toFixed(2)} to ${(hi * C.FT).toFixed(2)} m/s. The Animator follows the distance as written.`]);
    for (const n of run.notes) if (!n.startsWith('Contact angle')) L.push([false, n]); return L;
  }
  function showNotes() { const ul = make('ul'); for (const [ok, t] of checkLines()) ul.append(make('li', {}, make('b', { textContent: ok ? 'OK. ' : 'Look at this. ' }), t)); $('check-list').replaceChildren(ul); $('notes').hidden = false; }
  const download = (name, blob) => { const a = make('a', { href: URL.createObjectURL(blob), download: name }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); }, stem = () => `${run.out.name.replace(/\.out$/i, '')}_wheelset${run.wheelset}`;
  /** Everything needed to repeat what is on screen. */
  function record(extra) {
    const F = Object.fromEntries(Object.keys(FILES).map(k => [FILES[k][0], files[k] ? { name: files[k].name, modified: files[k].date, bytes: files[k].size } : SYM])), used = Object.fromEntries(Object.entries(run.map).map(([id, name]) => { const c = run.out.get(name); return [id, { item: C.itemOf[id].text, column: name, channel: c.channel }]; })), S1 = P.forceScale(run, S);
    return { program: 'DYNARAIL Animator (web)', version: C.VERSION, written: new Date().toISOString(), demo: temp ? temp.note : undefined, inputs: F, wheelset: run.wheelset, parameters: run.params, superelevationBuiltWith: run.practice, columns: used, scales: { forceArrows: S1.text, forceArrows3D: '8 times as long as in the rear view', motionInP1: `${S.motion}x`, geometry: 'equal on both axes' }, arrows: P.VECTORS[S.vectors], panels: Object.keys(S.on).filter(k => S.on[k]), plots: Object.fromEntries(PLOTS.map(p => [p, { channels: namesOf(p), gaps: S.plots[p].gaps }])), tolerances: { contactAngleDeg: C.TOLERANCE.contactAngle }, checks: checkLines().map(([ok, t]) => `${ok ? 'OK' : 'LOOK'}: ${t}`), libraries: { three: window.THREE ? THREE.REVISION : null, 'mp4-muxer': '5.2.2', gifenc: '1.0.3' }, browser: navigator.userAgent, ...extra };
  }
  const json = o => new Blob([JSON.stringify(o, null, 2)], { type: 'application/json' }); $('save-report').onclick = () => download(`${stem()}_checks.json`, json(record()));
  $('save-values').onclick = () => { const f = run.frame(row), out = [['column', 'channel', 'value'].join(',')]; for (const name of new Set(Object.values(run.map))) { const c = run.out.get(name); out.push([name, c.channel, run.out.values(c)[row]].join(',')); } download(`${stem()}_t=${f.t}s.csv`, new Blob([`Time(Sec),,${f.t}\n` + out.join('\n') + '\n'], { type: 'text/csv' })); };

  // -------------------------------------------------------------- export
  let stop = false; $('export-open').onclick = () => { pause(); $('ex-from').value = +ui.span[0].toFixed(4); $('ex-to').value = +ui.span[1].toFixed(4); $('ex-progress').hidden = true; exportNote(); $('export').showModal(); };
  const plan = () => { const type = $('ex-type').value, fps = +$('ex-fps').value, a = +$('ex-from').value, b = +$('ex-to').value, t0 = run.t[0], t1 = run.t[run.n - 1]; if (type === 'png') return { type, fps, times: [run.t[row]] }; if (!(a >= t0 - 1e-3 && b <= t1 + 1e-3 && b > a)) return { bad: `Choose times between ${t0} and ${t1} s, the first below the second.` }; const n = Math.floor((b - a) * fps / S.rate + 1e-6) + 1; return { type, fps, a, b, times: Array.from({ length: n }, (_, i) => a + i * S.rate / fps) }; };
  function exportNote() { const p = plan(); $('ex-go').disabled = !!p.bad; $('ex-note').textContent = p.bad || (p.type === 'png' ? `The moment t = ${p.times[0]} s.` : `${p.times.length} frames, ${(p.times.length / p.fps).toFixed(1)} s long at ${S.rate === 1 ? 'real time' : `${S.rate}× speed`}.${p.type === 'gif' && p.times.length > 200 ? ' A GIF this long becomes very large. MP4 is better, or choose fewer frames per second.' : ''}`); }
  $('ex-type').onchange = () => { $('ex-fps').value = $('ex-type').value === 'gif' ? '10' : '30'; exportNote(); }; for (const id of ['ex-fps', 'ex-from', 'ex-to']) $(id).oninput = exportNote;
  $('ex-go').onclick = async () => {
    const p = plan(); if (p.bad || filming) return; filming = true; stop = false; refresh(); $('ex-go').disabled = true; $('ex-close').textContent = 'Cancel'; $('ex-progress').hidden = p.type === 'png'; $('ex-progress').value = 0; $('ex-note').textContent = 'Writing…'; const began = performance.now(), look = { ...uiNow() };
    try {
      const names = titles(), line = `Animator ${C.VERSION}${temp ? ', demo data' : ''}${S.rate !== 1 ? `, ${S.rate}× speed` : ''}`, done = await AnimatorExport.film({ ...p, scene, on: S.on, cancelled: () => stop, step: t => { const frame = run.frame(run.rowAt(t)); return [{ run, frame, color, ui: look, titles: names, filming: true }, [`${run.out.name}, wheelset ${run.wheelset}, t = ${frame.t.toFixed(3)} s`, line]]; }, progress: v => { $('ex-progress').value = v; const left = (performance.now() - began) / v * (1 - v) / 1000; $('ex-note').textContent = `Writing… ${Math.round(v * 100)} %, about ${Math.ceil(left)} s left`; } });
      if (!done) $('ex-note').textContent = 'Cancelled.'; else { const name = `${stem()}_${p.type === 'png' ? `t=${run.t[row]}s` : `${p.a}-${p.b}s_${p.fps}fps`}`; download(`${name}.${p.type}`, done.blob); download(`${name}_record.json`, json(record({ animation: { file: `${name}.${p.type}`, type: p.type, codec: done.codec, size: `${AnimatorExport.W}x${AnimatorExport.H}`, framesPerSecond: p.type === 'png' ? undefined : p.fps, frames: p.times.length, speed: S.rate, from: p.a ?? run.t[row], to: p.b ?? run.t[row], rule: 'each frame shows the row of the file nearest in time' } }))); $('ex-note').textContent = `Saved ${name}.${p.type} (${(done.blob.size / 1e6).toFixed(1)} MB) and its record.`; }
    } catch (e) { $('ex-note').textContent = e.message || 'The animation could not be saved.'; }
    filming = false; $('ex-go').disabled = false; $('ex-close').textContent = 'Close'; dirty = true; refresh();
  };
  $('export').addEventListener('close', () => { stop = true; });

  // ------------------------------------------------------ reset and demo
  function ask(title, text, yes) { const d = $('ask'); d.querySelector('h2').textContent = title; d.querySelector('p').textContent = text; d.querySelector('button').textContent = yes; d.returnValue = ''; d.showModal(); return new Promise(r => d.addEventListener('close', () => r(d.returnValue === 'yes'), { once: true })); }
  $('reset').onclick = async () => {
    if (!await ask('Reset saved choices?', 'This empties the six file fields and clears the parameters, columns, plots and switches saved in this browser. Your own files and saved animations stay as they are.', 'Reset')) return;
    try { await AnimatorStore.clear(); } catch (e) { loadNote = 'The saved choices could not be deleted. The current ones stay in use.'; return refresh(); }
    temp = null; S = fresh(); files = {}; loadNote = startError = ''; clearRun(); showAll();
  };
  function showAll() { showParams(); showSwitches(); refresh(); }
  /** Files that are only shown, never saved over the user's own: the demo, or a run handed over by the simulator. */
  async function guest(pack, note) {
    pause(); if (run) clearRun(); temp = { note, files: pack.files }; files = {}; S = { ...fresh(), on: S.on, trk: S.trk, ws: S.ws }; S.params = { ...pack.settings.params }; S.offsets = { ...pack.settings.offsets }; loadNote = startError = ''; showAll();
    await Promise.all(pack.files.map(f => { if (f.symmetric) { S.symmetric[f.key] = true; return null; } return load(f.key, new File([f.text], f.name), true); })); if (start()) play();
  }
  /** Back to the user's own choices; with `restore`, their saved files too. */
  function leave(restore) { temp = null; files = {}; S = merged(AnimatorStore.settings()); loadNote = startError = ''; if (run) clearRun(); showAll(); if (restore) return saved(); }
  async function demo() {
    for (const id of ['demo', 'demo-2']) if ($(id)) $(id).disabled = true;
    try { const r = await fetch('animator-demo.json.gz'); if (!r.ok) throw new Error(r.status); let b = await r.arrayBuffer(); const h = new Uint8Array(b, 0, 2); if (h[0] === 0x1f && h[1] === 0x8b) b = await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer(); await guest(JSON.parse(new TextDecoder().decode(b)), 'Demo data. This run was made by this site’s own simulator, not by DYNARAIL: a coach on slightly rough track, from straight into a 300 m left curve.'); }
    catch (e) { loadNote = 'The demo run did not load. Check the connection and try again.'; refresh(); }
    for (const b of [$('demo'), emptyBox.querySelector('button')]) b.disabled = false;
  }
  $('demo').onclick = $('demo-2').onclick = demo; $('leave-demo').onclick = () => { history.replaceState(null, '', location.pathname); leave(true); };
  $('save-inputs').onclick = async () => { for (const f of temp.files) if (!f.symmetric) { download(f.name, new Blob([f.text], { type: 'application/octet-stream' })); await new Promise(r => setTimeout(r, 300)); } };
  async function saved() {
    const lost = []; let any = false; await Promise.all(Object.keys(FILES).map(async key => { if (S.symmetric[key]) return; let f; try { f = await AnimatorStore.get(key); } catch (e) { return; } if (!f) return; any = true; try { await load(key, new File([f.blob], f.name, { lastModified: f.date ? Date.parse(f.date) : Date.now() }), true); } catch (e) { lost.push(FILES[key][0]); } }));
    if (lost.length) loadNote = `These saved files can no longer be read. Upload them again: ${lost.join(', ')}.`; else if (any) loadNote = 'Your last files are loaded again.'; refresh();
  }

  colors(); showAll(); requestAnimationFrame(tick);
  (async () => {
    if (location.hash === '#demo') return demo();
    if (location.hash === '#from-simulator') { let p = null; try { p = await AnimatorStore.get('handoff'); } catch (e) { /* no storage */ } if (p) return guest(p, 'A run of this site’s simulator, not of DYNARAIL. Wheel and rail are S1002 and UIC60.'); }
    saved();
  })();
}
