/* Everything the page can set, plot or tabulate, with symbols and units. */
const RailData = (() => {
  // ------------------------------------------------------------- settings
  // key, letter in the setup code, code scale (1/scale is the resolution), label, unit,
  // slider range, widest allowed range, default, short remark
  const field = (key, code, scale, label, unit, lo, hi, min, max, def, remark) => ({ key, code, scale, label, unit, lo, hi, min, max, def, remark });
  const RIDE = [
    field('radius', 'r', 1, 'Curve radius R', 'm', 60, 1000, 50, 10000, 100),
    field('speed', 'v', 10, 'Speed V', 'm/s', 5, 60, 1, 150, 12, v => `${(v * 3.6).toFixed(0)} km/h`),
    field('mu', 'f', 1000, 'Friction coefficient μ', '', 0.05, 0.7, 0.01, 1, 0.43, v => v < 0.2 ? 'wet or greasy' : v < 0.35 ? 'typical' : 'dry'),
    field('axleLoad', 'p', 1, 'Axle load', 'kN', 40, 250, 10, 300, 160),
    field('transition', 't', 1, 'Transition length', 'm', 10, 200, 1, 500, 100),
    field('curve', 'c', 1, 'Full curve length', 'm', 10, 1000, 10, 2000, 100),
    field('seed', 'n', 1, 'Roughness pattern no.', '', 1, 50, 1, 999, 1),
  ];
  const MODEL = [
    field('offset', 'o', 10, 'Initial lateral shift y₀', 'mm', -6, 6, -6, 6, 0),
    field('yaw', 'z', 10, 'Initial yaw ψ₀', 'mrad', -10, 10, -20, 20, 0),
    field('gauge', 'u', 10, 'Track gauge', 'mm', 1425, 1465, 1425, 1470, 1435, v => v === 1435 ? 'standard' : `${v > 1435 ? '+' : '−'}${Math.abs(v - 1435).toFixed(1)} mm`),
    field('tangent', 's', 1, 'Straight before the curve', 'm', 0, 100, 0, 500, 10),
    field('mass', 'a', 1, 'Wheelset mass m', 'kg', 800, 3000, 500, 5000, 1813),
    field('Izz', 'g', 1, 'Yaw inertia I_zz', 'kg m²', 300, 3000, 100, 9000, 1120),
    field('Ixx', 'b', 1, 'Roll inertia I_xx', 'kg m²', 300, 3000, 100, 9000, 1120),
    field('Iyy', 'j', 1, 'Spin inertia I_yy', 'kg m²', 30, 400, 20, 2000, 112),
    field('kalker', 'l', 100, 'Kalker factor', '', 0.2, 1, 0.1, 1.5, 1, v => v === 1 ? 'clean theory' : 'scales C₁₁, C₂₂, C₂₃'),
    field('damping', 'q', 1, 'Contact damping', 'kN s/m', 0, 200, 0, 500, 50),
    field('grid', 'y', 1, 'FASTSIM grid', 'cells', 6, 30, 4, 50, 12, v => `${v} × ${v} per patch`),
  ];
  // Full vehicle only. Defaults are recalled Manchester Benchmark values, not yet checked against its published table.
  const VEHICLE = [
    field('carMass', 'va', 1, 'Car body mass', 'kg', 10000, 60000, 5000, 90000, 32000),
    field('bogieMass', 'vb', 1, 'Bogie frame mass', 'kg', 1000, 6000, 500, 12000, 2615),
    field('bogieDistance', 'vs', 100, 'Bogie centre distance', 'm', 10, 20, 6, 25, 19),
    field('axleDistance', 'vl', 100, 'Bogie wheelbase', 'm', 1.8, 3, 1.5, 4, 2.56),
    field('carHeight', 'vh', 100, 'Car body mass centre height', 'm', 1.2, 2.4, 1, 3, 1.8),
    field('kpx', 'px', 100, 'Primary stiffness k_px', 'MN/m', 1, 60, 0.1, 100, 31.39),
    field('kpy', 'py', 100, 'Primary stiffness k_py', 'MN/m', 0.5, 20, 0.1, 100, 3.69),
    field('kpz', 'pz', 100, 'Primary stiffness k_pz', 'MN/m', 0.3, 5, 0.1, 20, 1.22),
    field('cpz', 'pd', 10, 'Primary damping c_pz', 'kN s/m', 0, 40, 0, 200, 4),
    field('ksx', 'sx', 1, 'Secondary stiffness k_sx', 'kN/m', 50, 600, 10, 5000, 160),
    field('ksy', 'sy', 1, 'Secondary stiffness k_sy', 'kN/m', 50, 600, 10, 5000, 160),
    field('ksz', 'sz', 1, 'Secondary stiffness k_sz', 'kN/m', 100, 1000, 50, 5000, 430),
    field('csx', 'sd', 1, 'Yaw damping c_sx', 'kN s/m', 0, 1000, 0, 3000, 500, v => v === 0 ? 'no yaw dampers' : ''),
    field('csy', 'sl', 1, 'Secondary damping c_sy', 'kN s/m', 0, 100, 0, 500, 32),
    field('csz', 'sv', 1, 'Secondary damping c_sz', 'kN s/m', 0, 100, 0, 500, 20),
  ];
  const LOOK = [field('exaggerate', 'e', 1, 'Yaw exaggeration', '×', 1, 40, 1, 60, 10, v => v === 1 ? 'true angle' : '')];
  const FIELDS = [...RIDE, ...MODEL, ...VEHICLE, ...LOOK];
  const byKey = Object.fromEntries(FIELDS.map(f => [f.key, f]));
  const digits = f => Math.round(Math.log10(f.scale));
  const round = (f, v) => Math.min(Math.max(Math.round(v * f.scale) / f.scale, f.min), f.max);
  const plain = f => f.label.replace('_', '');
  const NOT_IN_VEHICLE = ['axleLoad', 'yaw'], onlyVehicle = new Set(VEHICLE.map(f => f.key));
  /** Whether a field has an effect with these settings. */
  const applies = (key, S) => S.model === 'vehicle' ? !NOT_IN_VEHICLE.includes(key) : !onlyVehicle.has(key);
  const axleLoadOf = S => S.model === 'vehicle' ? ((S.carMass + 2 * S.bogieMass) / 4 + S.mass) * 9.81e-3 : S.axleLoad; // kN

  /** Page settings -> simulator options in SI units. */
  const physics = S => {
    const o = {
      shape: S.shape, radius: S.radius, tangent: S.tangent, transition: S.transition, curve: S.curve, speed: S.speed, mu: S.mu,
      axleLoad: S.axleLoad * 1e3, offset: S.offset / 1e3, yaw: S.yaw / 1e3, gaugeWidening: (S.gauge - 1435) / 1e3,
      mass: S.mass, Ixx: S.Ixx, Iyy: S.Iyy, Izz: S.Izz, damping: S.damping * 1e3, kalker: S.kalker, grid: S.grid, irregularity: S.irregularity, seed: S.seed,
    };
    return S.model === 'vehicle' ? { ...o, ...suspension(S) } : o;
  };
  const suspension = S => ({
    vehicle: true, ...Object.fromEntries(['carMass', 'bogieMass', 'bogieDistance', 'axleDistance', 'carHeight'].map(k => [k, S[k]])),
    ...Object.fromEntries(['kpx', 'kpy', 'kpz'].map(k => [k, S[k] * 1e6])), ...Object.fromEntries(['cpz', 'ksx', 'ksy', 'ksz', 'csx', 'csy', 'csz'].map(k => [k, S[k] * 1e3])),
  });

  // ------------------------------------------------------------ plottable
  const C = Object.fromEntries(RailSim.CHANNELS.map((c, i) => [c, i]));
  const base = (id, label, unit, key, k, floor) => ({ id, label, unit, floor, get: (R, o) => R[o + C[key]] * k });
  const QUANTITIES = [
    base('y', 'Lateral shift y', 'mm', 'y', 1e3, 1), base('psi', 'Yaw angle ψ', 'mrad', 'psi', 1e3, 1),
    base('vy', 'Lateral velocity', 'mm/s', 'vy', 1e3, 5), base('vpsi', 'Yaw rate', 'mrad/s', 'vpsi', 1e3, 5),
    base('phi', 'Roll angle φ', 'mrad', 'phi', 1e3, 0.5), base('z', 'Vertical movement z', 'mm', 'z', 1e3, 0.2),
  ];
  for (const [s, side] of [['L', 'left'], ['R', 'right']]) {
    const main = (id, label, unit, key, k, floor) => { const c = C[key + '_' + s + '1']; QUANTITIES.push({ id: id + s, label: `${label}, ${side}`, unit, floor, get: (R, o) => R[o + c] * k }); };
    const total = (id, label, unit, key, k, floor) => { const a = C[key + '_' + s + '1'], b = C[key + '_' + s + '2']; QUANTITIES.push({ id: id + s, label: `${label}, ${side}`, unit, floor, get: (R, o) => (R[o + a] + (R[o + b] || 0)) * k }); };
    const fy = C['Fy_' + s + '1'], fy2 = C['Fy_' + s + '2'], fz = C['Fz_' + s + '1'], fz2 = C['Fz_' + s + '2'];
    QUANTITIES.push({ id: 'yq' + s, label: `Derailment coefficient Y/Q, ${side}`, unit: '', floor: 0.2, get: (R, o) => { const q = R[o + fz] + (R[o + fz2] || 0); return q > 2000 ? Math.abs(R[o + fy] + (R[o + fy2] || 0)) / q : NaN; } });
    total('Q', 'Vertical force Q', 'kN', 'Fz', 1e-3, 20); total('Y', 'Lateral force Y', 'kN', 'Fy', 1e-3, 5); total('X', 'Longitudinal force X', 'kN', 'Fx', 1e-3, 2);
    main('N', 'Normal force N', 'kN', 'N', 1e-3, 20); main('ang', 'Contact angle δ', '°', 'delta', 180 / Math.PI, 5);
    const n = C['N_' + s + '1'], a = C['a_' + s + '1'], b = C['b_' + s + '1'];
    QUANTITIES.push({ id: 'p0' + s, label: `Peak Hertz pressure p₀, ${side}`, unit: 'MPa', floor: 100, get: (R, o) => 1.5e-6 * R[o + n] / (Math.PI * R[o + a] * R[o + b]) });
    main('a', 'Patch half-length a', 'mm', 'a', 1e3, 2); main('b', 'Patch half-width b', 'mm', 'b', 1e3, 2);
    main('cx', 'Longitudinal creepage ν_x', '%', 'nux', 100, 0.1); main('cy', 'Lateral creepage ν_y', '%', 'nuy', 100, 0.1); main('sp', 'Spin creepage', '1/m', 'sp', 1, 0.2);
    main('uw', 'Contact position on the wheel', 'mm', 'uw', 1e3, 5); total('Tg', 'Wear number Tγ', 'N', 'Tg', 1, 20);
  }
  // car body and bogie frames: read from the body rows, not from a wheelset's rows
  RailSim.BODIES.forEach((b, i) => {
    const name = ['Car body', 'Leading bogie', 'Trailing bogie'][i];
    for (const [c, label, unit, k, floor] of [['y', 'lateral offset from the centreline', 'mm', 1e3, 5], ['z', 'vertical displacement', 'mm', 1e3, 1], ['phi', 'roll', 'mrad', 1e3, 2], ['theta', 'pitch', 'mrad', 1e3, 0.5], ['psi', 'yaw', 'mrad', 1e3, 1], ['ay', 'lateral acceleration', 'm/s²', 1, 0.1], ['az', 'vertical acceleration', 'm/s²', 1, 0.1]]) {
      const o0 = RailSim.BODY_CHANNELS.indexOf(b + '_' + c); QUANTITIES.push({ id: b + '_' + c, body: true, label: `${name} ${label}`, unit, floor, get: (R, o) => R[o + o0] * k });
    }
  });
  const quantity = Object.fromEntries(QUANTITIES.map(q => [q.id, q]));

  // ---------------------------------------------------------- key figures
  const METRICS = [
    { id: 'psiEnd', label: 'Yaw ψ, end mean', short: 'ψ end', unit: 'mrad', k: 1e3, d: 2 },
    { id: 'yEnd', label: 'Lateral shift y, end mean', short: 'y end', unit: 'mm', k: 1e3, d: 2 },
    { id: 'psiMax', label: 'Yaw ψ, largest', short: '|ψ| max', unit: 'mrad', k: 1e3, d: 2 },
    { id: 'yMax', label: 'Lateral shift y, largest', short: '|y| max', unit: 'mm', k: 1e3, d: 2 },
    { id: 'yRms', label: 'Hunting amplitude, rms of y at the end', short: 'y rms', unit: 'mm', k: 1e3, d: 3 },
    { id: 'yqMax', label: 'Derailment coefficient Y/Q, 2 m mean, largest', short: 'Y/Q max', unit: '', k: 1, d: 3 },
    { id: 'angleMax', label: 'Contact angle, steeper wheel, end mean', short: 'δ end', unit: '°', k: 180 / Math.PI, d: 1 },
    { id: 'wear', label: 'Wear number Tγ, all wheels, end mean', short: 'Tγ end', unit: 'N', k: 1, d: 0 },
    { id: 'carYMax', label: 'Car body lateral offset from the centreline, largest', short: 'car |y| max', unit: 'mm', k: 1e3, d: 1, vehicle: true },
    { id: 'carAyMax', label: 'Car body lateral acceleration, largest', short: 'car |a_y| max', unit: 'm/s²', k: 1, d: 2, vehicle: true },
    { id: 'carAyRms', label: 'Car body lateral acceleration, rms about its mean at the end', short: 'car a_y rms', unit: 'm/s²', k: 1, d: 3, vehicle: true },
    { id: 'carAzRms', label: 'Car body vertical acceleration, rms', short: 'car a_z rms', unit: 'm/s²', k: 1, d: 3, vehicle: true },
  ];
  return { RIDE, MODEL, VEHICLE, LOOK, applies, axleLoadOf, suspension, FIELDS, byKey, digits, round, plain, physics, QUANTITIES, quantity, METRICS };
})();
