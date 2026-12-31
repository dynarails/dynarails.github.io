/* Stability section: vehicle modes against speed, critical speed, and the rolling geometry of the profiles. */
const RailStability = (() => {
  const $ = id => document.getElementById(id), { suspension, axleLoadOf } = RailData;

  function create({ profiles, current, proposeStudy }) {
    const chart = (label, title) => { const c = RailPlots.chart($('stab-grid'), { label }); c.picks.innerHTML = `<h3>${title}</h3>`; return c; };
    const damping = chart('Damping ratio of the least-damped lateral mode against speed', 'Least-damped lateral mode, damping ratio (%)');
    const frequency = chart('Frequency of the least-damped lateral mode against speed', 'Least-damped lateral mode, frequency (Hz)');
    const rolling = chart('Rolling radius difference against lateral shift', 'Rolling radius difference Δr, right minus left (mm)');
    const conicity = chart('Equivalent conicity against amplitude', 'Equivalent conicity λ');
    const units = new Map([[damping, 'm/s'], [frequency, 'm/s'], [rolling, 'mm'], [conicity, 'mm']]);
    let worker = null, basis = null, busy = false, critical = null, token = 0;
    const note = t => { $('stab-note').textContent = t; };
    const options = S => ({ ...suspension({ ...S, model: 'vehicle' }), mu: S.mu, mass: S.mass, Ixx: S.Ixx, Iyy: S.Iyy, Izz: S.Izz, kalker: S.kalker, damping: S.damping * 1e3, grid: S.grid, contact: S.contact, fall: S.fall, fallRate: S.fallRate, gaugeWidening: (S.gauge - 1435) / 1e3 });
    const top = S => Math.max(150, S.speed); // highest speed examined

    /** Call a function of analysis.js in the background, or here if there are no background threads. */
    function ask(name, args) {
      const direct = () => new Promise((ok, no) => setTimeout(() => { try { ok(RailAnalysis[name](profiles, ...args)); } catch (e) { no(e); } }, 30));
      if (worker === false) return direct();
      return new Promise((ok, no) => {
        try {
          worker = worker || new Worker('worker.js');
          worker.onmessage = e => e.data.error ? no(new Error(e.data.error)) : ok(e.data.result);
          worker.onerror = () => { worker = false; direct().then(ok, no); };
          worker.postMessage({ id: 0, profiles, analysis: name, args });
        } catch (e) { worker = false; direct().then(ok, no); }
      });
    }

    async function run() {
      if (busy) return; busy = true;
      const S = { ...current() }, o = options(S), mine = ++token; basis = JSON.stringify([o, S.speed]);
      $('stab-run').disabled = true; note('Working out the modes…');
      try {
        const speeds = []; for (let v = 10; v <= top(S) + 0.1; v += 7) speeds.push(v);
        const r = await ask('stability', [o, speeds]), modes = await ask('modesAt', [o, S.speed, 12]), g = await ask('conicity', [o.gaugeWidening, axleLoadOf({ ...S, model: 'vehicle' }) * 1e3, S.contact]);
        if (mine === token) { critical = r.critical; show(S, r, modes, g); note(''); }
      } catch (e) { basis = null; note('The analysis stopped with an error: ' + e.message); }
      busy = false; $('stab-run').disabled = false; refresh();
    }

    function show(S, r, modes, g) {
      const x = Float64Array.from(r.points, p => p.V), line = (a, y, dots) => [{ name: '', color: '--run1', x: a, y: Float64Array.from(y), dots }];
      const speedAxis = { xLabel: 'Speed V (m/s)', xRange: [x[0] - 3, x[x.length - 1] + 3], trim: 0, dense: true, zeroY: true };
      const unstable = r.points.map(p => p.damping <= 0);
      damping.setLines(line(x, r.points.map(p => p.damping * 100), unstable), { ...speedAxis, floor: 5, hint: unstable.some(Boolean) ? 'A cross marks an unstable speed (negative damping).' : '' });
      frequency.setLines(line(x, r.points.map(p => p.f), unstable), { ...speedAxis, floor: 2, hint: 'A jump means that another mode has become the least damped.' });
      const mm = v => Float64Array.from(v, q => q * 1e3);
      rolling.setLines(line(mm(g.y), mm(g.dr)), { xLabel: 'Lateral shift y (mm)', xRange: [g.y[0] * 1e3, -g.y[0] * 1e3], floor: 0.5, trim: 0, dense: true, zeroY: true });
      conicity.setLines(line(mm(g.amps), g.lambda), { xLabel: 'Amplitude of the lateral motion (mm)', xRange: [0, -g.y[0] * 1e3], floor: 0.05, trim: 0, dense: true, zeroY: true });
      const crit = r.unstableFromStart ? 'below 10 m/s' : critical ? `${critical.V.toFixed(1)} m/s (${(critical.V * 3.6).toFixed(0)} km/h)` : `above ${top(S)} m/s`;
      tables(S.speed, [crit, critical ? critical.f.toFixed(2) + ' Hz' : '–', Number.isFinite(g.lambda3) ? g.lambda3.toFixed(3) : '–', Number.isFinite(g.lambda3) ? RailAnalysis.klingel(g.lambda3).toFixed(1) + ' m' : '–'],
        modes.slice(0, ROWS).map(m => { const q = m.parts.filter((p, i) => !i || p[1] >= 0.1).slice(0, 3).map(p => `${p[0]} ${Math.round(p[1] * 100)}%`).join(', '); return [q.charAt(0).toUpperCase() + q.slice(1), m.f.toFixed(2), (m.damping * 100).toFixed(1).replace('-', '−'), m.growth.toFixed(2).replace('-', '−')]; }));
    }
    const ROWS = 12;
    function tables(speed, key, modes) {
      $('stab-key').innerHTML = ['Linear critical speed', 'Hunting frequency there', 'Equivalent conicity at 3 mm', 'Klingel wavelength at 3 mm'].map((a, i) => `<div><dt>${a}</dt><dd>${key[i]}</dd></div>`).join('');
      $('mode-title').textContent = `Modes at ${speed} m/s, least damped first`;
      $('modes').innerHTML = '<thead><tr><th>Moves most (share of kinetic energy)</th><th>Frequency (Hz)</th><th>Damping ratio (%)</th><th>Growth rate (1/s)</th></tr></thead><tbody>' + modes.map(m => `<tr>${m.map(c => `<td>${c}</td>`).join('')}</tr>`).join('') + '</tbody>';
    }
    tables(current().speed, Array(4).fill('–'), Array(ROWS).fill(Array(4).fill('–'))); // full size from the start, so that nothing below moves when the numbers arrive

    /** Say so when the settings have moved on from what is shown. */
    function refresh() {
      if (busy || !basis) return;
      const S = current(); note(JSON.stringify([options(S), S.speed]) === basis ? 'Matches the current settings.' : 'The settings have changed since this was worked out.');
    }
    $('stab-run').onclick = run;
    $('stab-study').onclick = () => { const v = critical ? critical.V : 100; proposeStudy(Math.max(5, Math.round(v * 0.55)), Math.min(150, Math.round(v * 1.1))); };
    new IntersectionObserver((e, self) => { if (e.some(q => q.isIntersecting)) { self.disconnect(); run(); } }, { rootMargin: '300px' }).observe($('stability'));
    const loop = () => { for (const [c, u] of units) c.showAt(null, u); requestAnimationFrame(loop); }; loop();
    return { refresh };
  }
  return { create };
})();
