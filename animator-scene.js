/* DYNARAIL Animator, panel p1: the wheelset on the rails in 3D (three.js).
 *
 * Drawn in metres in a level frame that stands under {trk} and heads along the track: x forward, y left, z up. The rails
 * follow the designed centreline; both are shifted by the current displacement of their rail body and turned by rollTrk. */
const AnimatorScene = (() => {
  const C = AnimatorCore, MM = 1e-3, CAMS = { track: '3D', rear: 'Rear', side: 'Side', top: 'Top', left: 'Left contact', right: 'Right contact' };
  const matrix = (R, t = [0, 0, 0]) => new THREE.Matrix4().set(R[0], R[1], R[2], t[0], R[3], R[4], R[5], t[1], R[6], R[7], R[8], t[2], 0, 0, 0, 1);
  const multiply = (A, B) => { const o = []; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) o.push(A[3 * i] * B[j] + A[3 * i + 1] * B[3 + j] + A[3 * i + 2] * B[6 + j]); return o; };

  function create(canvas) {
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false }); renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap; renderer.toneMapping = THREE.ACESFilmicToneMapping;
    const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(32, 1, 0.02, 900); camera.up.set(0, 0, 1); scene.background = new THREE.Color('#c9d8e4'); scene.fog = new THREE.Fog('#c9d8e4', 25, 170);
    const sun = new THREE.DirectionalLight('#fff4e2', 2.6); sun.position.set(-4, 5, 9); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); Object.assign(sun.shadow.camera, { left: -4, right: 4, top: 4, bottom: -4, near: 1, far: 30 }); sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.01; scene.add(sun, sun.target, new THREE.HemisphereLight('#eaf3ff', '#8b8272', 1.7));
    { // surroundings for the steel to reflect
      const env = new THREE.Scene(), g = document.createElement('canvas'); g.width = 4; g.height = 128; const q = g.getContext('2d'), f = q.createLinearGradient(0, 0, 0, 128); f.addColorStop(0, '#dfeaf3'); f.addColorStop(0.5, '#f4f7f9'); f.addColorStop(0.53, '#79746b'); f.addColorStop(1, '#4e4a44'); q.fillStyle = f; q.fillRect(0, 0, 4, 128);
      const t = new THREE.CanvasTexture(g); t.colorSpace = THREE.SRGBColorSpace; const ball = new THREE.Mesh(new THREE.SphereGeometry(10, 24, 16), new THREE.MeshBasicMaterial({ map: t, side: THREE.BackSide })); ball.rotation.x = Math.PI / 2; env.add(ball); const p = new THREE.PMREMGenerator(renderer); scene.environment = p.fromScene(env, 0.02).texture;
    }
    const steel = new THREE.MeshStandardMaterial({ color: '#b9c1c8', metalness: 0.8, roughness: 0.33, side: THREE.DoubleSide }), body = new THREE.MeshStandardMaterial({ color: '#7d8993', metalness: 0.55, roughness: 0.5, side: THREE.DoubleSide }), paint = new THREE.MeshStandardMaterial({ color: '#f2f2ec', roughness: 0.6, side: THREE.DoubleSide });
    const railMat = new THREE.MeshStandardMaterial({ color: '#a5a09a', metalness: 0.6, roughness: 0.42, side: THREE.DoubleSide }), wood = new THREE.MeshStandardMaterial({ color: '#b9b4aa', roughness: 0.9 });
    const stone = (() => { // ballast
      const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d'); g.fillStyle = '#978f84'; g.fillRect(0, 0, 256, 256); let s = 7; const r = () => (s = s * 16807 % 2147483647) / 2147483647;
      for (let i = 0; i < 1500; i++) { const v = 90 + r() * 110 | 0; g.fillStyle = `rgb(${v},${v - 6},${v - 14})`; g.beginPath(); g.ellipse(r() * 256, r() * 256, 3 + r() * 5, 2 + r() * 4, r() * 3, 0, 7); g.fill(); }
      const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return new THREE.MeshStandardMaterial({ map: t, roughness: 1, side: THREE.DoubleSide });
    })();

    // stations ahead of and behind the wheelset, close together near it [m]
    const near = []; for (let x = -2; x < 2.01; x += 0.25) near.push(x); const U = [-60, -45, -32, -24, -18, -13, -10, -7.5, -5.5, -4, -3, ...near, 3]; for (let x = 4; x < 160; x += Math.max(1, x * 0.09)) U.push(x);
    const strip = (n, mat, uv) => { const m = U.length, g = new THREE.BufferGeometry(), idx = []; for (let i = 0; i < m - 1; i++) for (let j = 0; j < n - 1; j++) { const a = i * n + j; idx.push(a, a + n, a + 1, a + 1, a + n, a + n + 1); } for (const k of ['position', 'normal']) g.setAttribute(k, new THREE.BufferAttribute(new Float32Array(3 * n * m), 3).setUsage(THREE.DynamicDrawUsage)); if (uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(2 * n * m), 2)); g.setIndex(idx); const q = new THREE.Mesh(g, mat); q.frustumCulled = false; q.receiveShadow = true; scene.add(q); return q; };
    const BED = [[-2.6, -0.62], [-1.75, -0.225], [1.75, -0.225], [2.6, -0.62]], bed = strip(4, stone, true), field = strip(2, new THREE.MeshStandardMaterial({ color: '#8d9a72', roughness: 1, side: THREE.DoubleSide }));
    const TIES = 170, PITCH = 0.6, ties = new THREE.InstancedMesh(new THREE.BoxGeometry(0.24, 2.5, 0.2), wood, TIES); ties.frustumCulled = false; ties.castShadow = ties.receiveShadow = true; scene.add(ties);
    let rails = null, set = null, wheels = null, run = null, sections = null;

    // ---------------------------------------------------------- axes, contacts
    const gray = '#6d7680';
    function triad(names) {
      const g = new THREE.Group(), L = 0.5; g.matrixAutoUpdate = false; const line = new THREE.LineBasicMaterial({ color: gray, depthTest: false, transparent: true }), tip = new THREE.MeshBasicMaterial({ color: gray, depthTest: false, transparent: true });
      [[1, 0, 0], [0, 1, 0], [0, 0, 1]].forEach((d, i) => {
        const v = new THREE.Vector3(...d), l = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), v.clone().multiplyScalar(L)]), line); l.renderOrder = 20; g.add(l);
        const c = new THREE.Mesh(new THREE.ConeGeometry(0.012, 0.05, 10), tip); c.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), v); c.position.copy(v).multiplyScalar(L - 0.02); c.renderOrder = 20; g.add(c);
        const k = document.createElement('canvas'); k.width = 160; k.height = 64; const q = k.getContext('2d'); q.font = `600 40px ${AnimatorPanels.FONT}`; q.textAlign = 'center'; q.textBaseline = 'middle'; q.lineWidth = 8; q.lineJoin = 'round'; q.strokeStyle = 'rgba(255,255,255,.85)'; const [a, b] = names[i].split('_'), put = f => { q.font = `600 42px ${AnimatorPanels.FONT}`; q[f](a, 50, 28); q.font = `600 28px ${AnimatorPanels.FONT}`; q[f](b, 88, 40); }; put('strokeText'); q.fillStyle = '#4d565f'; put('fillText');
        const t = new THREE.CanvasTexture(k); t.colorSpace = THREE.SRGBColorSpace; const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false, transparent: true, sizeAttenuation: false, toneMapped: false })); s.scale.set(0.085, 0.034, 1); s.position.copy(v).multiplyScalar(L + 0.05); s.renderOrder = 21; g.add(s);
      });
      scene.add(g); return g;
    }
    const trkAxes = triad(['x_trk', 'y_trk', 'z_trk']), wsAxes = triad(['x_WS', 'y_WS', 'z_WS']);
    const COLORS = ['#257de0', '#f47230', '#00b894', '#6a4ce2'], spots = {};
    for (const s of ['L', 'R']) for (let k = 1; k < 5; k++) {
      const g = new THREE.Group(), color = COLORS[k - 1], flat = new THREE.MeshBasicMaterial({ color, toneMapped: false, depthTest: false, transparent: true, opacity: 0.65, side: THREE.DoubleSide }), full = new THREE.MeshBasicMaterial({ color, toneMapped: false, depthTest: false, transparent: true });
      const patch = new THREE.Mesh(new THREE.CircleGeometry(1, 40), flat); patch.renderOrder = 10; patch.matrixAutoUpdate = false;
      const c = document.createElement('canvas'); c.width = c.height = 64; const q = c.getContext('2d'); q.fillStyle = color; q.strokeStyle = '#fff'; q.lineWidth = 6; q.beginPath(); if (k === 1) q.arc(32, 32, 22, 0, 7); else { const n = k === 3 ? 3 : 4, a0 = k === 2 ? Math.PI / 4 : -Math.PI / 2; for (let i = 0; i < n; i++) q.lineTo(32 + 27 * Math.cos(a0 + 2 * Math.PI * i / n), 32 + 27 * Math.sin(a0 + 2 * Math.PI * i / n)); q.closePath(); } q.fill(); q.stroke();
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; const dot = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false, transparent: true, sizeAttenuation: false, toneMapped: false })); dot.scale.set(0.016, 0.016, 1); dot.renderOrder = 12;
      const arrows = [0, 1].map(() => { const a = new THREE.Group(), r = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 1, 10), full), h = new THREE.Mesh(new THREE.ConeGeometry(0.018, 0.05, 14), full); r.renderOrder = h.renderOrder = 11; a.add(r, h); a.userData = { r, h }; g.add(a); return a; });
      g.add(patch, dot); g.visible = false; scene.add(g); spots[s + k] = { g, patch, dot, arrows };
    }
    function point(a, from, v) { const L = v.length(); a.visible = L > 1e-3; if (!a.visible) return; const { r, h } = a.userData; a.position.copy(from); a.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), v.clone().normalize()); const n = Math.max(L - 0.05, 1e-3); r.scale.y = n; r.position.y = n / 2; h.position.y = Math.max(L - 0.025, 0.02); }

    // ------------------------------------------------------ geometry of a run
    function section3(p, s) { // outline of the file, thinned for drawing, closed by a plain web and foot where the file stops at the head
      const n = p.y.length, step = Math.max(1, Math.floor(n / 90)), q = []; for (let i = 0; i < n; i += step) q.push([p.y[i] * MM, p.z[i] * MM]); if ((n - 1) % step) q.push([p.y[n - 1] * MM, p.z[n - 1] * MM]);
      if (q[0][0] > q[q.length - 1][0]) q.reverse(); const b = p.bottom * MM;
      if (b > -0.09) { while (q.length > 3 && Math.abs(q[q.length - 1][0] - q[q.length - 2][0]) < 0.004 && q[q.length - 1][1] > q[q.length - 2][1] + 0.01) q.pop(); const [l] = q[0], [r] = q[q.length - 1], m = (l + r) / 2, t = 0.0085; q.push([r, b - 0.006], [m + t, b - 0.02], [m + t, -0.145], [m + 0.07, -0.162], [m + 0.07, -0.172], [m - 0.07, -0.172], [m - 0.07, -0.162], [m - t, -0.145], [m - t, b - 0.02], [l, b - 0.006], [l, q[0][1]]); }
      return q;
    }
    /** Each edge gets its own two points, so that corners stay sharp; the running surface is smooth. */
    function edges(q) { const o = []; for (let i = 0; i < q.length - 1; i++) { const dy = q[i + 1][0] - q[i][0], dz = q[i + 1][1] - q[i][1], L = Math.hypot(dy, dz) || 1; o.push([q[i], [-dz / L, dy / L]], [q[i + 1], [-dz / L, dy / L]]); } for (let i = 1; i < o.length - 1; i += 2) { const a = o[i][1], b = o[i + 1][1]; if (a[0] * b[0] + a[1] * b[1] > 0.9) { const m = [a[0] + b[0], a[1] + b[1]], L = Math.hypot(...m); o[i][1] = o[i + 1][1] = [m[0] / L, m[1] / L]; } } return o; }
    const drop = o => { if (o) { scene.remove(o); o.traverse(q => { if (q.geometry) q.geometry.dispose(); }); } };
    function setRun(r) {
      run = r; if (rails) { drop(rails.L); drop(rails.R); } sections = {}; rails = {};
      for (const s of ['L', 'R']) { sections[s] = edges(section3(run.section[s].rail, s)); rails[s] = strip(sections[s].length, railMat); rails[s].castShadow = true; }
      drop(set); set = new THREE.Group(); set.matrixAutoUpdate = false; wheels = new THREE.Group(); wheels.matrixAutoUpdate = false; set.add(wheels); scene.add(set);
      const lathe = (pts, mat) => { const g = new THREE.LatheGeometry(pts.map(([y, r]) => new THREE.Vector2(r, y)), 96), m = new THREE.Mesh(g, mat); m.castShadow = m.receiveShadow = true; wheels.add(m); }; // turns about y, the axle
      for (const s of ['L', 'R']) {
        const w = run.section[s].wheel, sg = s === 'L' ? 1 : -1, c = sg * run.W * MM, n = w.y.length, step = Math.max(1, Math.floor(n / 110)), q = []; for (let i = 0; i < n; i += step) q.push([c + w.y[i] * MM, -w.z[i] * MM]); q.push([c + w.y[n - 1] * MM, -w.z[n - 1] * MM]);
        if ((q[0][0] - q[q.length - 1][0]) * sg > 0) q.reverse(); // from the back face to the front face
        const R = -(w.at(0) || { z: w.bottom }).z * MM, a = q[0][0], b = q[q.length - 1][0], rim = R * 0.86, m = (a + b) / 2, h = sg * 0.012; lathe(q, steel);
        lathe([q[0], [a, rim], [a + sg * 0.02, rim - 0.012], [m - h, rim - 0.04], [m - 2.2 * h, R * 0.55], [m - 1.2 * h, 0.17], [a - sg * 0.012, 0.13], [a - sg * 0.012, 0.09]], body);
        lathe([q[q.length - 1], [b, rim], [b - sg * 0.02, rim - 0.012], [m + h, rim - 0.04], [m - 0.2 * h, R * 0.55], [m + 0.8 * h, 0.17], [b + sg * 0.01, 0.13], [b + sg * 0.01, 0.09]], body);
        for (let k = 0; k < 4; k++) for (const x of [a - sg * 0.0008, b + sg * 0.0008]) { const g = new THREE.PlaneGeometry(0.035, (R - rim) * 0.7), p = new THREE.Mesh(g, paint); const e = new THREE.Group(); p.rotation.x = Math.PI / 2; p.position.set(0, x, (R + rim) / 2 - 0.004); e.add(p); e.rotation.y = k * Math.PI / 2 + 0.4; p.rotation.set(Math.PI / 2, 0, 0); wheels.add(e); } // marks that show the spin
      }
      const half = run.W * MM + 0.2; lathe([[-half, 0.0001], [-half, 0.062], [-run.W * MM - 0.06, 0.065], [-run.W * MM - 0.05, 0.09], [-run.W * MM + 0.12, 0.09], [-run.W * MM + 0.16, 0.08], [run.W * MM - 0.16, 0.08], [run.W * MM - 0.12, 0.09], [run.W * MM + 0.05, 0.09], [run.W * MM + 0.06, 0.065], [half, 0.062], [half, 0.0001]], body);
    }

    // ----------------------------------------------------------------- frame
    const view = { cam: 'track', az: 0, el: 0, dist: 1 }; let W = 0, H = 0;
    function resize(w, h, ratio) { if (w === W && h === H && ratio === renderer.getPixelRatio()) return; W = w; H = h; renderer.setPixelRatio(ratio); renderer.setSize(w, h, false); camera.aspect = w / h; }
    function draw(f, ui) {
      if (!run) return; const line = run.line, o = f.trk, turnBack = C.rotation(0, 0, -o.heading), gain = ui.motion || 1;
      /** {trk} at u metres ahead, in the drawing frame: rotation and origin. */
      const at = u => { const q = u ? line.at(f.dist + u / C.FT) : o, [x, y, z] = C.turn(turnBack, [q.x - o.x, q.y - o.y, q.z - o.z]); return { R: C.rotation(q.roll, -q.pitch, q.heading - o.heading), t: [x, y, z + q.lift], s: f.dist * C.FT + u }; };
      const frames = U.map(at), here = at(0), T = (F, p) => { const v = C.turn(F.R, p); return [v[0] + F.t[0], v[1] + F.t[1], v[2] + F.t[2]]; };
      // the current rail displacement holds at the wheelset; the same shift is drawn along the whole rail
      const roll = f.roll * gain, cr = Math.cos(roll), sr = Math.sin(roll), railAt = {};
      for (const s of ['L', 'R']) {
        const y0 = run.y0[s] + (f.rail[s].y - run.y0[s]) * gain, z0 = f.rail[s].z * gain, sec = sections[s], P = rails[s].geometry.attributes.position, N = rails[s].geometry.attributes.normal; railAt[s] = { y0, z0 };
        const pts = sec.map(([[y, z], [ny, nz]]) => [0, y0 * MM + y * cr - z * sr, z0 * MM + y * sr + z * cr, ny * cr - nz * sr, ny * sr + nz * cr]); let i = 0;
        for (const F of frames) for (const p of pts) { const R = F.R, y = p[1], z = p[2]; P.array[i] = R[1] * y + R[2] * z + F.t[0]; N.array[i++] = R[1] * p[3] + R[2] * p[4]; P.array[i] = R[4] * y + R[5] * z + F.t[1]; N.array[i++] = R[4] * p[3] + R[5] * p[4]; P.array[i] = R[7] * y + R[8] * z + F.t[2]; N.array[i++] = R[7] * p[3] + R[8] * p[4]; }
        P.needsUpdate = N.needsUpdate = true;
      }
      for (const [mesh, sec] of [[bed, BED], [field, [[-90, -0.62], [90, -0.62]]]]) { const P = mesh.geometry.attributes.position, N = mesh.geometry.attributes.normal, V = mesh.geometry.attributes.uv; frames.forEach((F, i) => sec.forEach(([y, z], j) => { const level = z < -0.5 ? { R: C.rotation(0, 0, line.at(f.dist + U[i] / C.FT).heading - o.heading), t: [F.t[0], F.t[1], F.t[2] - line.at(f.dist + U[i] / C.FT).lift] } : F, p = T(level, [0, y, z]), k = i * sec.length + j; P.setXYZ(k, ...p); N.setXYZ(k, 0, 0, 1); if (V) V.setXY(k, F.s % 1000 / 1.2, y / 1.2); })); P.needsUpdate = N.needsUpdate = true; if (V) V.needsUpdate = true; }
      const first = Math.ceil((f.dist * C.FT - 20) / PITCH); for (let i = 0; i < TIES; i++) { const F = at((first + i) * PITCH - f.dist * C.FT); ties.setMatrixAt(i, matrix(F.R, T(F, [0, 0, -0.272]))); } ties.instanceMatrix.needsUpdate = true;
      trkAxes.visible = ui.trk; trkAxes.matrix.copy(matrix(here.R, here.t)); trkAxes.matrixWorldNeedsUpdate = true;
      const ws = f.ws; set.visible = !!ws; wsAxes.visible = ui.ws && !!ws;
      if (ws) {
        const R = gain === 1 ? ws.R : C.rotation(ws.roll * gain, 0, ws.yaw * gain), full = multiply(here.R, R), p = T(here, [ws.at[0] * gain * MM, ws.at[1] * gain * MM, (run.H0 + (ws.at[2] - run.H0) * gain) * MM]);
        set.matrix.copy(matrix(full, p)); set.matrixWorldNeedsUpdate = true; wheels.matrix.copy(matrix(C.rotation(0, ws.spin, 0))); wsAxes.matrix.copy(set.matrix); wsAxes.matrixWorldNeedsUpdate = true;
      }
      for (const m of [steel, body]) { const v = ui.glass ? 0.28 : 1; if (m.opacity !== v) { m.opacity = v; m.transparent = v < 1; m.depthWrite = v === 1; m.needsUpdate = true; } }
      for (const k in spots) spots[k].g.visible = false;
      const S = AnimatorPanels.forceScale(run, ui), long = v => S.mm(v) * 0.008; // 3D arrows: 8 times as long as in the rear view
      for (const c of f.active) if (c.point) {
        const q = spots[c.id], [x, y, z] = c.point, rl = railAt[c.side], y1 = rl.y0 + (y - f.rail[c.side].y), z1 = rl.z0 + (z - f.rail[c.side].z), p = new THREE.Vector3(...T(here, [x * MM, y1 * MM, z1 * MM])); q.g.visible = true; q.dot.position.copy(p);
        q.patch.visible = c.aa > 0 && c.bb > 0; if (q.patch.visible) q.patch.matrix.copy(matrix(multiply(here.R, C.rotation(c.slope, 0, 0)), p.toArray())).scale(new THREE.Vector3(c.aa * MM, c.bb * MM, 1)), q.patch.matrixWorldNeedsUpdate = true;
        const F = C.forces(c), dir = v => new THREE.Vector3(...C.turn(here.R, v)), on = F && ui.vectors !== 'none'; q.arrows.forEach(a => { a.visible = false; });
        if (on) { const fx = Number.isFinite(c.FX) ? c.FX : 0; point(q.arrows[0], p, dir([0, long(F.normal[0]), long(F.normal[1])])); point(q.arrows[1], p, dir([long(fx), long(F.creep[0]), long(F.creep[1])])); }
      }
      aim(f, here, T); renderer.render(scene, camera);
    }
    function aim(f, here, T) {
      const R = run.H0 * MM, one = side => { const c = f.active.find(q => q.side === side && q.point), y = c ? c.point[1] : run.y0[side]; return T(here, [0, y * MM, 0]); }, lift = here.t[2];
      const [target, az, el, dist] = { track: [[0.2, 0, lift + R * 0.55], 205, 17, 5.2], rear: [[0, 0, lift + R * 0.6], 180, 2, 4.6], side: [[0, 0, lift + R * 0.6], 90, 4, 4.2], top: [[0, 0, lift], 180, 88, 5.4], left: [one('L'), 200, 10, 0.75], right: [one('R'), 160, 10, 0.75] }[view.cam];
      const a = (az + view.az) * C.DEG, e = Math.min(Math.max(el + view.el, 1), 89.5) * C.DEG, d = dist * view.dist * (camera.aspect < 1.35 ? 1.35 / camera.aspect : 1); const [tx, ty, tz] = target;
      camera.position.set(tx + d * Math.cos(e) * Math.cos(a), ty + d * Math.cos(e) * Math.sin(a), tz + d * Math.sin(e)); camera.lookAt(tx, ty, tz); camera.near = Math.min(0.05, d / 20); camera.updateProjectionMatrix(); sun.position.set(tx - 4, ty + 5, 9); sun.target.position.set(tx, ty, 0);
    }
    return { setRun, draw, resize, view, canvas };
  }
  return { create, CAMS };
})();
