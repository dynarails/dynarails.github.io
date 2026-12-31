/* Parameter study: vary one input over a range, simulate every value and plot a key figure. */
const RailStudy = (() => {
  const { RIDE, MODEL, VEHICLE, applies, byKey, digits, round, plain, physics, METRICS } = RailData;
  const $ = id => document.getElementById(id), { esc, withUnit } = RailPlots;

  function create({ profiles, DEFAULTS, current, load, save, describe, maxTime }) {
    const inputs = [...RIDE, ...MODEL, ...VEHICLE].filter(f => f.key !== 'seed');
    const group = (name, list) => `<optgroup label="${name}">${list.filter(f => inputs.includes(f)).map(f => `<option value="${f.key}">${withUnit(plain(f), f.unit)}</option>`).join('')}</optgroup>`;
    $('study-input').innerHTML = group('Track and ride', RIDE) + group('Wheelset and contact model', MODEL) + group('Vehicle and suspension', VEHICLE);
    $('study-metric').innerHTML = METRICS.map(m => `<option value="${m.id}">${withUnit(m.label, m.unit)}</option>`).join('');
    let study = null, workers = [], token = 0;
    const plot = RailPlots.chart($('study-plot'), { label: 'Parameter study' });
    const note = (t, bad) => { $('study-note').textContent = t; $('study-note').classList.toggle('warn', !!bad); };

    function values() {
      const f = byKey[$('study-input').value], a = parseFloat($('study-from').value), b = parseFloat($('study-to').value), n = Math.min(Math.max(parseInt($('study-count').value, 10) || 0, 2), 25);
      if (!Number.isFinite(a) || !Number.isFinite(b) || a === b) return null;
      return [...new Set(Array.from({ length: n }, (_, i) => round(f, a + (b - a) * i / (n - 1))))].sort((p, q) => p - q);
    }
    function suggest() { // a range around the current value
      const f = byKey[$('study-input').value], v = current()[f.key], w = (f.hi - f.lo) * 0.15;
      const a = round(f, Math.max(v - w, f.lo)), b = round(f, Math.min(v + w, f.hi));
      for (const [id, q] of [['study-from', a], ['study-to', b]]) Object.assign($(id), { min: f.min, max: f.max, step: 1 / f.scale, value: q.toFixed(digits(f)) });
    }

    function stop() { for (const w of workers) w.terminate(); workers = []; token++; $('study-run').textContent = 'Run study'; }
    function run() {
      if (workers.length) { stop(); draw(); return note('Study stopped.'); }
      const list = values(); if (!list || list.length < 2) return note('Enter two different limits.', true);
      const key = $('study-input').value, fixed = { ...current() };
      if (fixed.shape === 'straight' && ['radius', 'transition', 'tangent', 'cant'].includes(key)) return note(`${plain(byKey[key])} has no effect on straight track. Choose a curve first.`, true);
      if (!applies(key, fixed)) return note(`${plain(byKey[key])} has no effect in the ${fixed.model === 'vehicle' ? 'full vehicle' : 'single wheelset'} model.`, true);
      if (key === 'fallRate' && fixed.fall === 1) return note('This rate has no effect while friction is constant. Lower the friction left at high slip first.', true);
      const time = v => { const o = { ...fixed, [key]: v }; return RailSim.makeTrack({ ...o, cant: 0 }).length / o.speed; };
      if (Math.max(...list.map(time)) > maxTime(fixed)) return note(`One of these rides would take more than ${maxTime(fixed)} s. Shorten the track or raise the speed.`, true);
      study = { key, fixed, points: list.map(value => ({ value, summary: null })) };
      const mine = ++token, queue = study.points.slice(), total = queue.length; let left = total;
      $('study-run').textContent = 'Stop study'; draw(); note(`Simulating 0 of ${total}`);
      const job = p => { const o = physics({ ...fixed, [key]: p.value }); o.fs = time(p.value) > 60 ? 100 : 200; return o; };
      const got = (p, summary) => {
        if (mine !== token) return;
        p.summary = summary; p.failed = !summary; left--;
        note(left ? `Simulating ${total - left} of ${total}` : 'Study finished. Any row opens in 3D.'); if (!left) stop(); draw();
      };
      const direct = () => { // no background threads: compute between screen updates
        const p = queue.shift(); if (!p || mine !== token) return;
        setTimeout(() => { let s = null; try { s = RailSim.simulateSummary(profiles, job(p)); } catch (e) { /* listed as failed */ } got(p, s); direct(); }, 30);
      };
      const count = Math.min(total, Math.max(1, Math.min((navigator.hardwareConcurrency || 4) - 1, 6)));
      for (let i = 0; i < count; i++) {
        let w; try { w = new Worker('worker.js'); } catch (e) { direct(); break; }
        let p = null; workers.push(w);
        const next = () => { p = queue.shift(); if (p) w.postMessage({ id: 0, profiles, options: job(p), summary: true }); };
        w.onmessage = e => { const q = p; if (mine !== token) return; got(q, e.data.summary || null); if (mine === token) next(); };
        w.onerror = () => { if (p) queue.unshift(p); p = null; direct(); };
        next();
      }
    }

    const metric = () => METRICS.find(m => m.id === $('study-metric').value);
    const num = (m, s) => s && Number.isFinite(s[m.id]) ? s[m.id] * m.k : NaN;
    function draw() {
      if (!study) return;
      const cols = METRICS.filter(q => !q.vehicle || study.fixed.model === 'vehicle');
      const f = byKey[study.key], m = metric(), P = study.points, name = plain(f);
      $('study-title').textContent = `${m.label.split(',')[0]} against ${name.charAt(0).toLowerCase() + name.slice(1)}`;
      $('study-fixed').textContent = `Everything else fixed: ${describe(study.fixed, study.key)}.`;
      const stopped = P.some(p => p.summary && p.summary.stopped !== null);
      $('study-key').hidden = !stopped;
      const done = P.filter(p => p.summary), span = P[P.length - 1].value - P[0].value;
      plot.setLines([{ name: '', color: '--run1', x: Float64Array.from(done, p => p.value), y: Float64Array.from(done, p => num(m, p.summary)), dots: done.map(p => p.summary.stopped !== null) }],
        { xLabel: withUnit(name, f.unit), xRange: [P[0].value - span * 0.03, P[P.length - 1].value + span * 0.03], floor: 10 ** -m.d * 5, trim: 0, dense: true });
      $('study-table').innerHTML = `<thead><tr><th>${withUnit(name, f.unit)}</th>${cols.map(q => `<th${q === m ? ' class="on"' : ''} title="${esc(q.label)}">${withUnit(q.short, q.unit).replace('_', '')}</th>`).join('')}<th>Outcome</th><th></th></tr></thead><tbody>`
        + P.map((p, i) => `<tr><td>${p.value.toFixed(digits(f))}</td>${cols.map(q => { const v = num(q, p.summary); return `<td${q === m ? ' class="on"' : ''}>${Number.isFinite(v) ? v.toFixed(q.d).replace('-', '−').replace(/^−(0\.?0*)$/, '$1') : ''}</td>`; }).join('')}<td>${p.failed ? 'failed' : !p.summary ? 'waiting' : p.summary.stopped !== null ? `stopped at ${p.summary.stopped.toFixed(0)} m` : 'completed'}</td><td><button data-i="${i}">Open in 3D</button></td></tr>`).join('') + '</tbody>';
    }

    $('study-form').onsubmit = e => { e.preventDefault(); run(); };
    $('study-input').onchange = suggest;
    $('study-metric').onchange = draw;
    $('study-table').onclick = e => { const b = e.target.closest('button'); if (b) load({ ...study.fixed, [study.key]: study.points[b.dataset.i].value }); };
    $('study-save').onclick = () => {
      if (!study) return; const f = byKey[study.key];
      const out = [[study.key + (f.unit ? ` [${f.unit}]` : ''), ...METRICS.map(m => m.id + (m.unit ? ` [${m.unit}]` : '')), 'stopped_at [m]'].join(',')];
      for (const p of study.points) if (p.summary) out.push([p.value, ...METRICS.map(m => +num(m, p.summary).toPrecision(7)), p.summary.stopped === null ? '' : p.summary.stopped.toFixed(2)].join(','));
      save('wheelset-study.csv', new Blob([out.join('\n') + '\n'], { type: 'text/csv' }));
    };
    /** Fill in the form from elsewhere on the page. */
    function propose(key, from, to, count, metricId) {
      $('study-input').value = key; suggest(); $('study-from').value = from; $('study-to').value = to; $('study-count').value = count; $('study-metric').value = metricId; draw();
      note('Range filled in. Press Run study to simulate it.'); $('study').scrollIntoView();
    }
    const loop = () => { if (study) plot.showAt(null, byKey[study.key].unit); requestAnimationFrame(loop); }; loop();

    // open with a finished example: friction on the 100 m paper curve
    $('study-input').value = 'mu'; $('study-metric').value = 'psiEnd'; suggest(); $('study-from').value = '0.340'; $('study-to').value = '0.500';
    fetch('example-study.json').then(r => r.json()).then(points => {
      if (study) return; study = { key: 'mu', fixed: { ...DEFAULTS }, points }; draw();
      note('Example, already worked out. Set your own range and press Run study.');
    }).catch(() => note('Set a range and press Run study.'));
    return { propose };
  }
  return { create };
})();
