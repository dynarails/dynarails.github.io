/* 3D scene: track, scenery, wheelsets and vehicle, drawn with three.js.
 * World axes: x forward at the start, y up, z right. A track-frame point
 * (x forward, y right, z down) maps to (x, -z, y), which is a pure rotation. */
const RailScene = (() => {
  const RAIL_H = 0.172, AHEAD = 260;
  const SKIES = {
    day:   { top: '#4f93cf', low: '#dcebf5', fog: '#cfe0ec', sun: '#fff6e6', sunI: 3.0, amb: 1.5, ground: '#86a05a', dir: [-0.5, 0.9, -0.55] },
    dusk:  { top: '#39406f', low: '#f3a36b', fog: '#d99a78', sun: '#ffb27a', sunI: 2.8, amb: 2.0, ground: '#93a062', dir: [0.75, 0.32, -0.6] },
    night: { top: '#070b18', low: '#1f2c47', fog: '#141d30', sun: '#a9c3ff', sunI: 1.5, amb: 0.5, ground: '#27331f', dir: [-0.4, 0.9, 0.4] },
  };
  const rand = seed => () => { seed = seed * 16807 % 2147483647; return seed / 2147483647; };

  function speckle(base, spread, seed, n) { // tiling noise texture for ballast and grass
    const c = document.createElement('canvas'); c.width = c.height = 256;
    const g = c.getContext('2d'), r = rand(seed);
    g.fillStyle = base; g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < n; i++) {
      const v = r() < 0.5 ? 0 : 255;
      g.fillStyle = `rgba(${v},${v},${v},${r() * spread})`;
      const s = 1.5 + r() * 5;
      g.beginPath(); g.ellipse(r() * 256, r() * 256, s, s * 0.7, r() * 3, 0, 7); g.fill();
    }
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
    return t;
  }

  /** Surface through stations x section points; section entries are {y, h, ny, nh, c}. Stations are [X, Y, heading, s, cant]; `level` points do not roll with the cant. */
  function sweep(stations, section, shift, uv) {
    const n = section.length, m = stations.length;
    const pos = new Float32Array(3 * n * m), nor = new Float32Array(3 * n * m), col = new Float32Array(3 * n * m), tex = new Float32Array(2 * n * m), idx = [];
    stations.forEach(([X, Y, H, s, roll], i) => {
      const cH = Math.cos(H), sH = Math.sin(H), [dy, dz] = shift ? shift(s) : [0, 0], cr = Math.cos(roll), sr = Math.sin(roll);
      section.forEach((p, j) => {
        const k = 3 * (i * n + j), c = p.level ? 1 : cr, r = p.level ? 0 : sr, y = (p.y + dy) * c + (p.h - dz) * r, ny = p.ny * c + p.nh * r;
        pos.set([X - sH * y, (p.h - dz) * c - (p.y + dy) * r, Y + cH * y], k);
        nor.set([-sH * ny, p.nh * c - p.ny * r, cH * ny], k);
        col.set(p.c || [1, 1, 1], k);
        tex.set([s * uv, p.v !== undefined ? p.v : p.y * uv], 2 * (i * n + j));
        if (i < m - 1 && j < n - 1 && !p.cut) {
          const a = i * n + j;
          // wind each face so that its front matches the section normal
          const q = section[j + 1], up = (q.y - p.y) * p.nh - (q.h - p.h) * p.ny > 0;
          if (up) idx.push(a, a + 1, a + n, a + 1, a + n + 1, a + n); else idx.push(a, a + n, a + 1, a + 1, a + n, a + n + 1);
        }
      });
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(tex, 2));
    g.setIndex(idx);
    return g;
  }

  /** Section from straight pieces: each piece gets its own flat normal. */
  function flatSection(pts, color) {
    const out = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const [y0, h0, l0] = pts[i], [y1, h1, l1] = pts[i + 1], L = Math.hypot(y1 - y0, h1 - h0) || 1;
      const ny = -(h1 - h0) / L, nh = (y1 - y0) / L;
      out.push({ y: y0, h: h0, ny, nh, c: color, level: l0 }, { y: y1, h: h1, ny, nh, c: color, level: l1, cut: true });
    }
    return out;
  }

  function railSection(geo, side) {
    const u = geo.rail_u, h = geo.rail_h, ang = geo.rail_angle, head = [];
    const lin = hex => new THREE.Color(hex).toArray();
    const shine = lin('#dfe4e8'), rust = lin('#6b4c3a');
    for (let i = 0; i < u.length; i += 30) if (h[i] > -0.0375) {
      const t = Math.min(Math.max((h[i] + 0.012) / 0.005, 0), 1); // running surface is polished
      head.push({ y: u[i], h: h[i], ny: -Math.sin(ang[i]), nh: Math.cos(ang[i]), c: rust.map((v, k) => v + (shine[k] - v) * t) });
    }
    head[head.length - 1].cut = true;
    const a = head[0], b = head[head.length - 1], m = (a.y + b.y) / 2, w = 0.00825, f = 0.075, H = RAIL_H;
    const low = flatSection([[b.y, b.h], [b.y, -0.043], [m + w, -0.052], [m + w, -H + 0.03], [m + f, -H + 0.0115], [m + f, -H], [m - f, -H],
      [m - f, -H + 0.0115], [m - w, -H + 0.03], [m - w, -0.052], [a.y, -0.043], [a.y, a.h]], rust);
    return head.concat(low).map(p => ({ ...p, y: side * (geo.y0 + p.y), ny: side * p.ny }));
  }

  function create(canvas, geo) {
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(38, 1, 0.03, 1500);
    scene.fog = new THREE.Fog('#fff', 60, 420);
    const hemi = new THREE.HemisphereLight('#fff', '#8a8468', 1), sun = new THREE.DirectionalLight('#fff', 1);
    sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -5, right: 5, top: 5, bottom: -5, near: 1, far: 80 });
    sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.01;
    const lamp = new THREE.PointLight('#fff1d6', 0, 14, 1.6); // work light, night only
    scene.add(hemi, sun, sun.target, lamp);

    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: { top: { value: new THREE.Color() }, low: { value: new THREE.Color() } },
      vertexShader: 'varying vec3 p;void main(){p=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader: 'varying vec3 p;uniform vec3 top;uniform vec3 low;void main(){float h=clamp(normalize(p).y*2.2,0.,1.);gl_FragColor=vec4(mix(low,top,pow(h,.65)),1.);\n#include <colorspace_fragment>\n}',
    });
    const dome = new THREE.Mesh(new THREE.SphereGeometry(900, 24, 16), skyMat); scene.add(dome);

    const steel = new THREE.MeshStandardMaterial({ color: '#c3c9ce', metalness: 0.75, roughness: 0.32 });
    const dark = new THREE.MeshStandardMaterial({ color: '#4b5258', metalness: 0.5, roughness: 0.5 });
    const paint = new THREE.MeshStandardMaterial({ color: '#2f66b3', metalness: 0.15, roughness: 0.42 });
    const white = new THREE.MeshStandardMaterial({ color: '#f5f5f0', roughness: 0.6 });
    const railMat = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.45, roughness: 0.42 });
    // soft surroundings for the metal to reflect
    const env = new THREE.Scene(), envSky = new THREE.Mesh(new THREE.SphereGeometry(10, 24, 16), skyMat.clone());
    env.add(envSky);
    const floor = new THREE.Mesh(new THREE.CircleGeometry(10, 24), new THREE.MeshBasicMaterial({ color: '#6d685c' }));
    floor.rotation.x = -Math.PI / 2; floor.position.y = -0.6; env.add(floor);
    const pmrem = new THREE.PMREMGenerator(renderer);
    let envMap = null;

    // ------------------------------------------------------- wheelset
    const set = new THREE.Group(); set.rotation.order = 'YXZ'; // yaw, then roll, then spin
    const carrier = new THREE.Group(); carrier.rotation.order = 'YXZ'; carrier.add(set); scene.add(carrier); // follows the centreline and the cant
    const lathe = (pts, side, mat) => { // pts: [axial from the tape circle, radius]
      const v = pts.map(([a, r]) => new THREE.Vector2(r, side * (geo.a0 + a)));
      if (side < 0) v.reverse();
      const g = new THREE.LatheGeometry(v, 128); g.rotateX(Math.PI / 2);
      const m = new THREE.Mesh(g, mat); m.castShadow = m.receiveShadow = true; set.add(m);
    };
    mirrorSafe(steel); mirrorSafe(paint); mirrorSafe(dark);
    function mirrorSafe(m) { m.side = THREE.DoubleSide; }
    const wu = geo.wheel_u, wr = geo.wheel_r, last = wu.length - 1;
    const tread = []; for (let i = 0; i <= last; i += 12) tread.push([wu[i], wr[i]]);
    tread.push([wu[last], wr[last]]);
    const inA = wu[0], outA = wu[last];
    for (const side of [1, -1]) {
      lathe(tread, side, steel);
      lathe([[outA, wr[last]], [outA, 0.395]], side, paint);
      lathe([[outA, 0.395], [outA - 0.02, 0.385], [0.012, 0.37], [-0.002, 0.33], [-0.012, 0.25], [-0.004, 0.17], [0.03, 0.125], [0.055, 0.115]], side, paint);
      lathe([[0.055, 0.115], [0.055, 0.08]], side, dark);
      lathe([[inA, wr[0]], [inA, 0.395]], side, paint);
      lathe([[inA, 0.395], [inA + 0.02, 0.385], [-0.022, 0.37], [-0.034, 0.33], [-0.042, 0.25], [-0.036, 0.17], [-0.07, 0.125], [-0.1, 0.115], [-0.1, 0.08]], side, paint);
      for (let k = 0; k < 4; k++) { // painted marks across the rim make the spin visible
        const m = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.028, 0.003), white);
        const holder = new THREE.Group(); holder.rotation.z = k * Math.PI / 2;
        m.position.set(0.424, 0, side * (geo.a0 + outA + 0.001)); holder.add(m); set.add(holder);
        const n = m.clone(); n.position.z = side * (geo.a0 + inA - 0.001); holder.add(n);
      }
    }
    lathe([[-geo.a0, 0.08], [-0.13, 0.08], [-0.1, 0.09], [0.02, 0.09]], 1, dark);
    lathe([[-geo.a0, 0.08], [-0.13, 0.08], [-0.1, 0.09], [0.02, 0.09]], -1, dark);
    for (const side of [1, -1]) lathe([[0.02, 0.075], [0.1, 0.075], [0.1, 0.065], [0.22, 0.065], [0.22, 0.001]], side, steel);

    // ------------------------------------------- vehicle: car body, bogies, springs
    const frameMat = new THREE.MeshStandardMaterial({ color: '#5d666e', metalness: 0.35, roughness: 0.55 });
    const coilMat = new THREE.MeshStandardMaterial({ color: '#e0a526', metalness: 0.3, roughness: 0.45 });
    const rubber = new THREE.MeshStandardMaterial({ color: '#25292d', roughness: 0.85 });
    const shell = new THREE.MeshStandardMaterial({ color: '#2f66b3', metalness: 0.1, roughness: 0.5, side: THREE.DoubleSide });
    const trim = new THREE.MeshStandardMaterial({ color: '#e9ecee', roughness: 0.6 }), pane = new THREE.MeshStandardMaterial({ color: '#1b232b', metalness: 0.3, roughness: 0.2 });
    const vehicle = new THREE.Group(); vehicle.visible = false; scene.add(vehicle);
    const box = (to, mat, size, at) => { const m = new THREE.Mesh(new THREE.BoxGeometry(...size), mat); m.position.set(...at); m.castShadow = m.receiveShadow = true; to.add(m); return m; };
    const body = () => { const g = new THREE.Group(); g.rotation.order = 'YXZ'; vehicle.add(g); return g; };
    const coil = (() => { // one spring of unit height
      const path = new THREE.CatmullRomCurve3(Array.from({ length: 81 }, (_, i) => new THREE.Vector3(0.085 * Math.cos(i * Math.PI / 8), i / 80, 0.085 * Math.sin(i * Math.PI / 8))));
      return new THREE.TubeGeometry(path, 200, 0.015, 7);
    })();
    const rod = new THREE.CylinderGeometry(1, 1, 1, 20).translate(0, 0.5, 0);
    let car = null, bogies = [], boxes = [], struts = [], layout = null, shellMode = 'glass';

    /** Build the vehicle for these dimensions (null: single wheelset). */
    function setVehicle(d) {
      layout = d; vehicle.visible = !!d;
      const old = new Set(); vehicle.traverse(o => o.geometry && o.geometry !== coil && o.geometry !== rod && old.add(o.geometry)); old.forEach(g => g.dispose());
      vehicle.clear(); struts = []; if (!d) return;
      car = body(); bogies = [body(), body()]; boxes = [0, 1, 2, 3].map(body);
      const L = d.bogieDistance + 5.4, h = v => v - d.carHeight; // heights above the rail -> relative to the mass centre
      const c = new THREE.Shape(), w = 1.4, lo = h(1.16), hi = h(3.75), q = 0.42;
      c.moveTo(-w + 0.08, lo); c.lineTo(w - 0.08, lo); c.quadraticCurveTo(w, lo, w, lo + 0.1); c.lineTo(w, hi - q); c.quadraticCurveTo(w, hi, w - 0.75, hi); c.lineTo(-w + 0.75, hi); c.quadraticCurveTo(-w, hi, -w, hi - q); c.lineTo(-w, lo + 0.1); c.quadraticCurveTo(-w, lo, -w + 0.08, lo);
      const hull = new THREE.Mesh(new THREE.ExtrudeGeometry(c, { depth: L, bevelEnabled: false, curveSegments: 8 }).translate(0, 0, -L / 2).rotateY(Math.PI / 2), shell); hull.castShadow = hull.receiveShadow = true; car.add(hull);
      for (const side of [1, -1]) {
        box(car, trim, [L, 0.1, 0.012], [0, h(1.78), side * (w + 0.003)]);
        const n = Math.floor((L - 5) / 1.75); for (let i = 0; i < n; i++) box(car, pane, [1.35, 0.8, 0.012], [(i - (n - 1) / 2) * 1.75, h(2.5), side * (w + 0.003)]);
        for (const e of [1, -1]) box(car, pane, [0.95, 1.95, 0.01], [e * (L / 2 - 1.35), h(2.2), side * (w + 0.002)]);
      }
      for (const e of [1, -1]) box(car, pane, [0.012, 0.85, 1.9], [e * (L / 2 + 0.003), h(2.65), 0]);
      bogies.forEach((g, b) => {
        const e = b ? -1 : 1, up = v => v - d.bogieHeight, ph = d.primaryHalf;
        for (const side of [1, -1]) {
          box(g, frameMat, [d.axleDistance + 0.4, 0.13, 0.16], [0, up(0.88), side * ph]); box(g, frameMat, [1.0, 0.24, 0.16], [0, up(0.74), side * ph]);
          struts.push({ a: g, b: car, mesh: strut(rod, rubber, 0.24), p: [0, up(0.945), side * d.secondaryHalf], q: [e * d.bogieDistance / 2, h(1.17), side * d.secondaryHalf] });
          struts.push({ a: g, b: car, mesh: strut(rod, steel, 0.035), p: [-0.45, up(0.74), side * (ph + 0.16)], q: [e * d.bogieDistance / 2 + 0.55, h(1.1), side * (ph + 0.16)] });
          for (const f of [1, -1]) struts.push({ a: boxes[2 * b + (f > 0 ? 0 : 1)], b: g, mesh: strut(coil, coilMat, 1), p: [0, 0.12, side * ph], q: [f * d.axleDistance / 2, up(0.82), side * ph] });
        }
        for (const x of [-0.17, 0.17]) box(g, frameMat, [0.16, 0.16, 2 * ph], [x, up(0.8), 0]);
      });
      boxes.forEach(g => { for (const side of [1, -1]) box(g, dark, [0.26, 0.24, 0.2], [0, 0, side * d.primaryHalf]); });
    }
    function strut(geometry, mat, radius) { const m = new THREE.Mesh(geometry, mat); m.castShadow = true; m.userData.r = radius; vehicle.add(m); return m; }
    function setShell(mode) {
      shellMode = mode; const see = mode === 'glass';
      for (const m of [shell, trim, pane]) { m.transparent = see; m.opacity = see ? 0.32 : 1; m.depthWrite = !see; m.needsUpdate = true; }
    }
    const pa = new THREE.Vector3(), pb = new THREE.Vector3();
    function placeBody(g, s, y, h, phi, theta, psi) {
      const [X, Y, H] = line.at(s), [r, u, roll] = tilt(s, y, h); g.position.set(X - Math.sin(H) * r, u, Y + Math.cos(H) * r); g.rotation.set(phi + roll, -H - psi, theta); g.updateMatrixWorld();
    }
    function moveVehicle(axles, B, z0) { // B: {car, bogie1, bogie2} with {s, y, z, phi, theta, psi}
      placeBody(car, B.car.s, B.car.y, layout.carHeight - B.car.z, B.car.phi, B.car.theta, B.car.psi); car.visible = shellMode !== 'hidden';
      [B.bogie1, B.bogie2].forEach((b, i) => placeBody(bogies[i], b.s, b.y, layout.bogieHeight - b.z, b.phi, b.theta, b.psi));
      axles.forEach((q, i) => placeBody(boxes[i], q.s, q.y, -(z0 + q.z), q.phi, 0, q.psi));
      for (const e of struts) {
        e.a.localToWorld(pa.set(...e.p)); e.b.localToWorld(pb.set(...e.q)).sub(pa); const L = pb.length(), k = e.mesh.userData.r;
        e.mesh.position.copy(pa); e.mesh.quaternion.setFromUnitVectors(yAxis, pb.divideScalar(L)); e.mesh.scale.set(k, L, k);
      }
    }

    // ---------------------------------------- forces, patches, contact trail
    const hot = new THREE.MeshBasicMaterial({ color: '#e3122e', depthTest: false, transparent: true, fog: false, toneMapped: false });
    const patchMat = hot.clone(); patchMat.opacity = 0.85; patchMat.side = THREE.DoubleSide;
    let glass = false;
    const makeSlots = carrier => [0, 1, 2, 3].map(() => {
      const arrow = new THREE.Group();
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 1, 12), hot); shaft.position.y = 0.5;
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.032, 0.085, 20), hot);
      arrow.add(shaft, tip);
      const patch = new THREE.Mesh(new THREE.CircleGeometry(1, 40), patchMat);
      arrow.renderOrder = patch.renderOrder = shaft.renderOrder = tip.renderOrder = 10;
      carrier.add(arrow, patch);
      return { arrow, shaft, tip, patch };
    });
    // true footprint in the close-ups: one quadrilateral per strip, lying on the curved surface
    const foot = new THREE.Mesh(new THREE.BufferGeometry(), patchMat), footAt = new Float32Array(400 * 12), quads = [];
    for (let i = 0; i < 400; i++) quads.push(4 * i, 4 * i + 1, 4 * i + 2, 4 * i + 2, 4 * i + 1, 4 * i + 3);
    foot.geometry.setAttribute('position', new THREE.BufferAttribute(footAt, 3)); foot.geometry.setIndex(quads);
    foot.frustumCulled = false; foot.renderOrder = 10; foot.visible = false; carrier.add(foot);
    function placeFoot(strips, y, zc) {
      strips.slice(0, 400).forEach((s, i) => {
        const w = s.wide * RailSim.STRIP / 2, r = y + s.ry, u = -(zc + s.rz), dr = s.nz * w, du = s.ny * w; // across the strip, along the surface
        footAt.set([s.rx - s.a, u - du, r - dr, s.rx + s.a, u - du, r - dr, s.rx - s.a, u + du, r + dr, s.rx + s.a, u + du, r + dr], 12 * i);
      });
      foot.geometry.attributes.position.needsUpdate = true; foot.geometry.setDrawRange(0, 6 * Math.min(strips.length, 400));
    }
    const units = [{ carrier, set, slots: makeSlots(carrier) }]; // one per wheelset; the others share the first one's shapes
    for (let i = 1; i < 4; i++) { const c = new THREE.Group(), s = set.clone(); c.add(s); c.visible = false; scene.add(c); units.push({ carrier: c, set: s, slots: makeSlots(c) }); }

    // ----------------------------------------------------------- track
    const world = new THREE.Group(), scenery = new THREE.Group(); scene.add(world, scenery);
    const ballastTex = speckle('#97918a', 0.2, 11, 3200), grassTex = speckle('#ffffff', 0.10, 5, 1500);
    const ballastMat = new THREE.MeshStandardMaterial({ map: ballastTex, roughness: 1, envMapIntensity: 0.25 });
    const grassMat = new THREE.MeshStandardMaterial({ map: grassTex, roughness: 1, envMapIntensity: 0.25 });
    let line = null, wire = null, cant = () => 0;
    /** A point y to the right and h above the plane of the rails -> [right, up, roll] on canted track. */
    const tilt = (s, y, h) => { const a = cant(s), c = Math.cos(a), n = Math.sin(a); return [y * c + h * n, h * c - y * n, a]; };
    const clear = g => { g.children.slice().forEach(o => { g.remove(o); o.geometry.dispose(); }); };

    /** Rebuild the track. Trees keep clear of the wide cameras, so call setVehicle first. */
    function setTrack(track, irr) {
      const clear2 = (layout ? 40 : 12) ** 2;
      clear(world); clear(scenery);
      line = RailSim.centreline(track, 60, AHEAD, 0.25); cant = track.cant;
      const st = []; for (let i = 0; i < line.s.length; i += 2) st.push([line.X[i], line.Y[i], line.H[i], line.s[i], cant(line.s[i])]);
      const shift = q => s => {
        if (!irr || s < 0) return [0, 0];
        const i = Math.min(Math.round(s / irr.ds), irr.tab.length / 4 - 1);
        return [irr.tab[4 * i + q], irr.tab[4 * i + q + 1]];
      };
      const add = (g, mat, o = {}) => { const m = new THREE.Mesh(g, mat); m.receiveShadow = true; m.castShadow = !!o.cast; m.frustumCulled = false; (o.to || world).add(m); return m; };
      add(sweep(st, railSection(geo, 1), shift(2), 1), railMat, { cast: true });
      add(sweep(st, railSection(geo, -1), shift(0), 1), railMat, { cast: true });
      const B = -RAIL_H - 0.05;
      add(sweep(st, flatSection([[-2.9, B - 0.5, true], [-1.65, B], [1.65, B], [2.9, B - 0.5, true]]), null, 0.7), ballastMat);
      const mid = line.at(track.length / 2), size = 2400;
      const ground = add(new THREE.PlaneGeometry(size, size).rotateX(-Math.PI / 2), grassMat);
      ground.position.set(mid[0], B - 0.46, mid[1]); grassTex.repeat.set(size / 9, size / 9);

      const dummy = new THREE.Object3D(); dummy.rotation.order = 'YXZ';
      const instanced = (g, mat, places, to, cast) => { // sleepers and clips, in `world`, roll with the cant
        const m = new THREE.InstancedMesh(g, mat, places.length);
        places.forEach(([s, y, h, ry, k], i) => {
          const [X, Y, H] = line.at(s), [r, u, roll] = to === world ? tilt(s, y, h) : [y, h, 0];
          dummy.position.set(X - Math.sin(H) * r, u, Y + Math.cos(H) * r);
          dummy.rotation.set(roll, -H + (ry || 0), 0); dummy.scale.setScalar(k || 1); dummy.updateMatrix(); m.setMatrixAt(i, dummy.matrix);
        });
        m.castShadow = cast; m.receiveShadow = true; m.frustumCulled = false; to.add(m);
      };
      const concrete = new THREE.MeshStandardMaterial({ color: '#c4bfb3', roughness: 0.95, envMapIntensity: 0.25 });
      const clipMat = new THREE.MeshStandardMaterial({ color: '#4b5258', metalness: 0.4, roughness: 0.6 });
      const s0 = line.s[0], s1 = line.s[line.s.length - 1], ties = [], clips = [];
      for (let s = Math.ceil(s0 / 0.6) * 0.6; s < s1; s += 0.6) {
        ties.push([s, 0, -RAIL_H - 0.1]);
        for (const r of [1, -1]) for (const d of [-0.1, 0.1]) clips.push([s, r * geo.y0 + d, -RAIL_H + 0.015]);
      }
      instanced(new THREE.BoxGeometry(0.26, 0.2, 2.6), concrete, ties, world, true);
      instanced(new THREE.BoxGeometry(0.11, 0.035, 0.05), clipMat, clips, world, false);

      const r = rand(77), trunks = [], crowns = [], bushes = [], masts = [], arms = [];
      const X = line.X, Y = line.Y, g0 = B - 0.46;
      for (let i = 0; i < 900; i++) {
        const s = s0 + r() * (s1 - s0), y = (r() < 0.5 ? -1 : 1) * ((layout ? 41 : 14) + r() * r() * 110), k = 0.75 + r() * 0.8;
        const [cx, cy, H] = line.at(s), px = cx - Math.sin(H) * y, py = cy + Math.cos(H) * y;
        let ok = true;
        for (let j = 0; j < X.length && ok; j += 12) ok = (X[j] - px) ** 2 + (Y[j] - py) ** 2 > clear2;
        if (!ok) continue;
        if (i % 3) { trunks.push([s, y, g0 + 0.8 * k, 0, k]); crowns.push([s, y, g0 + 4.2 * k, r() * 3, k]); } else bushes.push([s, y, g0 + 0.4 * k, r() * 3, k]);
      }
      const pine = new THREE.MeshStandardMaterial({ color: '#3f6b3a', roughness: 1, flatShading: true });
      const leaf = new THREE.MeshStandardMaterial({ color: '#5d8443', roughness: 1, flatShading: true });
      const bark = new THREE.MeshStandardMaterial({ color: '#5b4636', roughness: 1 });
      instanced(new THREE.CylinderGeometry(0.16, 0.22, 1.8, 7), bark, trunks, scenery, false);
      instanced(new THREE.ConeGeometry(1.7, 5.4, 9, 3), pine, crowns, scenery, false);
      instanced(new THREE.IcosahedronGeometry(1, 1).scale(1.2, 0.8, 1), leaf, bushes, scenery, false);
      for (let s = s0 + 10; s < s1; s += 40) { masts.push([s, 3.6, g0 + 3.6]); arms.push([s, 1.9, 5.5]); }
      const galv = new THREE.MeshStandardMaterial({ color: '#848d94', metalness: 0.4, roughness: 0.6 });
      instanced(new THREE.BoxGeometry(0.2, 7.2, 0.2), galv, masts, scenery, false);
      instanced(new THREE.BoxGeometry(0.07, 0.07, 3.5), galv, arms, scenery, false);
      add(sweep(st, flatSection([[-0.012, 5.1], [0.012, 5.1]]).concat(flatSection([[-0.012, 6.1], [0.012, 6.1]])), null, 1), new THREE.MeshBasicMaterial({ color: '#30363b', side: THREE.DoubleSide }), { to: scenery }).name = 'wire';
      wire = scenery.getObjectByName('wire');
    }

    // ------------------------------------------------------------- camera
    const VIEWS = { // azimuth from straight behind [deg, + = from the left], elevation, distance, target [x, y, h]
      chase: [34, 17, 4.6, [0.3, 0, 0.3]], front: [158, 12, 4.4, [0, 0, 0.3]], side: [90, 6, 4.2, [0, 0, 0.35]],
      left: [-38, 21, 0.55, [0, -0.735, 0.025]], right: [38, 21, 0.55, [0, 0.735, 0.025]], above: [0, 88, 5.5, [0.6, 0, 0]], far: [55, 13, 17, [3, 0, 0.6]],
      vehicle: [60, 8, 31, [0, 0, 1.4]],
    };
    const cam = { az: 0, el: 0, dist: 1, target: [0, 0, 0] };
    function setView(name) { const v = VIEWS[name]; cam.name = name; cam.az = v[0]; cam.el = v[1]; cam.dist = v[2]; cam.target = v[3]; }
    function orbit(dAz, dEl) { cam.az += dAz; cam.el = Math.min(Math.max(cam.el + dEl, 1), 89); }
    function zoom(f) { cam.dist = Math.min(Math.max(cam.dist * f, 0.2), 60); }

    let sky = SKIES.day;
    function setSky(name) {
      sky = SKIES[name];
      for (const m of [skyMat, envSky.material]) { m.uniforms.top.value.set(sky.top); m.uniforms.low.value.set(sky.low); }
      scene.fog.color.set(sky.fog); hemi.color.set(sky.low); hemi.intensity = sky.amb; sun.color.set(sky.sun); sun.intensity = sky.sunI;
      grassMat.color.set(sky.ground); lamp.intensity = name === 'night' ? 30 : 0;
      floor.material.color.set(name === 'night' ? '#15161a' : '#6d685c');
      if (envMap) envMap.dispose();
      envMap = pmrem.fromScene(env, 0.02); scene.environment = envMap.texture;
    }

    // -------------------------------------------------------------- frame
    const yAxis = new THREE.Vector3(0, 1, 0), zAxis = new THREE.Vector3(0, 0, 1), dir = new THREE.Vector3(), eye = new THREE.Vector3(), look = new THREE.Vector3();
    /** axles: states {s, y, z, phi, psi, spin, patches: [{N, Fx, Fy, Fz, a, b, rx, ry, rz, delta}]}, `focus` the one to follow; bodies: see moveVehicle; opt.strips: strips of the focus from RailSim's detail(). */
    function render(axles, focus, bodies, z0, opt) {
      if (!line) return;
      units.forEach((u, i) => { u.carrier.visible = i < axles.length; if (i < axles.length) placeWheelset(u, axles[i], z0, opt, opt.near && opt.strips && i === focus); });
      foot.visible = !!(opt.near && opt.strips && opt.patches);
      if (foot.visible) { units[focus].carrier.add(foot); placeFoot(opt.strips, axles[focus].y, z0 + axles[focus].z); }
      vehicle.visible = !!(layout && bodies && !opt.near); if (vehicle.visible) moveVehicle(axles, bodies, z0);
      const whole = cam.name === 'vehicle' && bodies, [X, Y, H] = line.at(whole ? bodies.car.s : axles[focus].s);
      const reach = layout && ['vehicle', 'far', 'side'].includes(cam.name) ? 16 : 5, sc = sun.shadow.camera;
      if (sc.right !== reach) { Object.assign(sc, { left: -reach, right: reach, top: reach, bottom: -reach }); sc.updateProjectionMatrix(); }
      scenery.visible = opt.scenery;
      wire.visible = cam.el < 45; // it would hang right in front of a camera looking down
      if (glass !== !!opt.near) { // see-through wheels show the contact patch in the close-ups
        glass = !!opt.near;
        for (const m of [steel, paint, dark, white]) { m.transparent = glass; m.opacity = glass ? 0.38 : 1; m.depthWrite = !glass; m.needsUpdate = true; }
      }
      const az = -H + Math.PI - cam.az * Math.PI / 180, el = cam.el * Math.PI / 180, wide = Math.max(1, 1.25 / camera.aspect);
      const [tx, y0, h0] = cam.target, [ty, th] = tilt(whole ? bodies.car.s : axles[focus].s, y0, h0), cH = Math.cos(H), sH = Math.sin(H);
      look.set(X + cH * tx - sH * ty, th, Y + sH * tx + cH * ty);
      eye.set(Math.cos(az) * Math.cos(el), Math.sin(el), -Math.sin(az) * Math.cos(el)).multiplyScalar(cam.dist * wide).add(look);
      eye.y = Math.max(eye.y, -0.1);
      camera.position.copy(eye); camera.lookAt(look);
      if (cam.el > 80) { camera.up.set(cH, 0, sH); camera.lookAt(look); camera.up.set(0, 1, 0); }
      dome.position.copy(eye);
      sun.target.position.set(X, 0, Y); sun.position.set(X + sky.dir[0] * 30, sky.dir[1] * 30, Y + sky.dir[2] * 30);
      lamp.position.set(X - cH * 1.6 + sH * 1.6, 2.4, Y - sH * 1.6 - cH * 1.6);
      renderer.render(scene, camera);
    }
    function placeWheelset({ carrier, set, slots }, st, z0, opt, footprint) {
      const [X, Y, H] = line.at(st.s);
      carrier.position.set(X, 0, Y); carrier.rotation.set(cant(st.s), -H, 0);
      const zc = z0 + st.z;
      set.position.set(0, -zc, st.y);
      set.rotation.set(st.phi, -st.psi * opt.exaggerate, st.spin);
      slots.forEach((q, i) => {
        const p = st.patches[i], on = !!p && p.N > 200;
        q.arrow.visible = on && opt.forces; q.patch.visible = on && opt.patches && !footprint;
        if (!on) return;
        const k = opt.near ? 0.18 : cam.name === 'vehicle' ? 2 : 1, h = -(zc + p.rz), lat = st.y + p.ry;
        dir.set(-p.Fx, p.Fz, -p.Fy); // force on the wheel, down -> up
        const L = Math.max(dir.length() / 80e3 * 0.5 * k, 0.02), t = 0.085 * k;
        q.arrow.position.set(p.rx, h, lat); q.arrow.quaternion.setFromUnitVectors(yAxis, dir.normalize());
        q.shaft.scale.set(k, L, k); q.shaft.position.y = L / 2; q.tip.scale.setScalar(k); q.tip.position.y = L + t / 2;
        const m = opt.near ? 1 : 4; // true size in the close-ups, 4x elsewhere
        dir.set(0, Math.cos(p.delta), Math.sin(p.delta));
        q.patch.position.set(p.rx, h, lat); q.patch.quaternion.setFromUnitVectors(zAxis, dir); q.patch.scale.set(p.a * m, p.b * m, 1);
      });
    }
    function resize(w, h) { renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); }
    setSky('day'); setView('chase'); setShell('glass');
    return { setTrack, setSky, setView, orbit, zoom, render, resize, setVehicle, setShell, setPaint: c => { paint.color.set(c); shell.color.set(c); } };
  }
  return { create };
})();
