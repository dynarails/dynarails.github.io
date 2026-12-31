/* Interactive figures of the tutorial: one wheelset at rest or rolling steadily, with the simulator's own contact model. */
(async () => {
  const $ = id => document.getElementById(id), LOAD = 160e3, V = 12, R0 = 0.46;
  const get = f => fetch(f).then(r => r.json());
  const minus = s => String(s).replace('-', '−'), when = (el, fn) => el.addEventListener('input', fn);

  // charts with results that were computed beforehand (scripts/export_learn_data.js)
  get('learn-data.json').then(data => {
    const draw = (id, label, lines, axes, unit) => {
      const c = RailPlots.chart($(id), { label }), show = () => requestAnimationFrame(() => c.showAt(null, unit));
      c.setLines(lines, { floor: 1, zeroY: true, trim: 0, dense: true, hint: 'Move the pointer over the chart to read values.', ...axes }); show();
      for (const e of ['pointermove', 'pointerleave']) c.el.addEventListener(e, show);
    };
    draw('chart-yaw', 'Yaw angle against distance for two friction coefficients', [{ name: 'μ = 0.43', color: '--run1', ...data.yaw[0] }, { name: 'μ = 0.39', color: '--run2', ...data.yaw[1] }], { xLabel: 'Distance (m)', xRange: [0, 200] }, 'm');
    draw('chart-hunting', 'Lateral shift of the leading wheelset against time', [{ name: '75 m/s', color: '--run1', ...data.hunting[0] }, { name: '90 m/s', color: '--run2', ...data.hunting[1] }, { name: '90 m/s with yaw dampers', color: '--run3', ...data.hunting[2] }], { xLabel: 'Time (s)', xRange: [0, 3] }, 's');
  });

  const profiles = await get('profiles.json'), geo = RailSim.makeGeometry(profiles), z0 = RailSim.staticHeight(geo, LOAD / 2, 'strips');
  const wheelset = mu => RailSim.wheelsets(profiles, { shape: 'straight', radius: 1e9, tangent: 0, transition: 1, curve: 100, speed: V, mu, axleLoad: LOAD, damping: 0 })[0];
  const total = (list, f) => list.reduce((s, p) => s + f(p), 0);

  // lesson 1: push the wheelset sideways
  const free = wheelset(1e-3), sections = [RailPlots.section($('push-L'), geo, -1), RailPlots.section($('push-R'), geo, 1)];
  function push() {
    const y = $('push').value / 1e3, [z, phi] = RailSim.restingPose(geo, y, LOAD, 'strips'), list = free.contact(0, [y, z, phi, 0, 0, 0, 0, 0, -V / R0], 0, { steps: 0 }).patches;
    const pose = { y, z: z - z0, phi, patches: list.map(p => ({ ...p, Fy: -p.fy, Fz: -p.fz })) };
    const r = [-1, 1].map((side, i) => {
      const own = list.filter(p => p.side === side); sections[i](pose, z0, 0, 0, own.flatMap(p => p.strips));
      return total(own, p => p.N * RailSim.interp(p.uw, geo.wheel_u, geo.wheel_r)) / total(own, p => p.N);
    });
    const d = r[1] - r[0], radius = R0 * 1.5 / Math.abs(d);
    $('push-value').textContent = `${minus((y * 1e3).toFixed(1))} mm`;
    $('push-out').textContent = `The left wheel rolls on a radius of ${(r[0] * 1e3).toFixed(1)} mm, the right wheel on ${(r[1] * 1e3).toFixed(1)} mm. `
      + (radius > 5000 ? 'Both are the same, so the wheelset rolls straight on.' : `Left to itself, the wheelset would turn ${d > 0 ? 'left' : 'right'}, as if on a curve of about ${radius < 200 ? Math.round(radius / 5) * 5 : Math.round(radius / 10) * 10} m radius.`);
  }
  when($('push'), push);

  // lesson 3: let a rolling wheel slide a little to the side
  const map = RailPlots.patchMap($('slip-map')), curve = RailPlots.chart($('slip-chart'), { label: 'Friction force per wheel against sideways slip' });
  const sliding = (ws, slip, steps) => ws.contact(0, [0, z0, 0, 0, slip * V, 0, 0, 0, -V / R0], 0, { steps }).patches;
  const force = list => total(list, p => p.fy * p.nz - p.fz * p.ny) / 2; // along the surface, mean of both wheels, whose spin forces cancel
  function slide() {
    const slip = $('slip').value / 100, mu = +$('slip-mu').value, ws = wheelset(mu), now = sliding(ws, slip, 40), F = Math.abs(force(now)), top = mu * total(now, p => p.N) / 2, x = [], y = [];
    for (let i = 0; i <= 50; i++) { x.push(i / 50); y.push(Math.abs(force(sliding(ws, i / 5000, 0))) / 1e3); }
    curve.setLines([{ name: '', color: '--run1', x, y }], { xLabel: 'Sideways slip (%)', xRange: [0, 1], floor: 10, zeroY: true, trim: 0, dense: true, limits: [{ v: top / 1e3, name: `limit μN = ${(top / 1e3).toFixed(0)} kN` }] });
    const share = map(now.find(p => p.side > 0), 1, 'use').slip; curve.showDot(slip * 100, F / 1e3);
    curve.el.querySelector('.tip').textContent = 'Friction force per wheel (kN)';
    $('slip-value').textContent = `${(slip * 100).toFixed(2)}%`; $('slip-mu-value').textContent = mu.toFixed(2);
    $('slip-out').textContent = `Friction force ${(F / 1e3).toFixed(1)} kN per wheel, ${Math.round(100 * F / top)}% of the limit. ${Math.round(100 * share)}% of the contact patch slides.` + (slip ? '' : ' It slides although the wheel only rolls, because a cone-shaped wheel also twists a little on the rail.');
  }
  when($('slip'), slide); when($('slip-mu'), slide);

  const both = () => { push(); slide(); }; both();
  let width = innerWidth; addEventListener('resize', () => { if (innerWidth !== width) { width = innerWidth; both(); } });
  if (document.fonts) document.fonts.ready.then(both);
  document.body.classList.add('live');
})();
