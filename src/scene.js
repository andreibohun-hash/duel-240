// Сцена: летняя автостанция на three.js. Знает, как показать бой, но не знает правил: положение бойцов
// на любом такте — чистая функция журнала событий ядра, поэтому повтор и перемотка бесплатны.
const VIEW = {
  FOV: 24,                // угол камеры: узкий, поле почти без искажений
  PITCH_MAX: 54, PITCH_MIN: 42,   // наклон камеры: видны бок и высота стен; на низком экране камера ложится ещё
  DEEP: 1.22,             // поле растянуто в глубину: наклон его сжимает, и на экране гекс снова ровный, а стена меньше закрывает клетку за собой
  ROW: 0.866,             // шаг рядов
  STEP_PART: 0.7,         // какую часть цены шага боец реально движется (остальное — замах)
  WALL_H: 0.84, LOW_H: 0.3,
  MAN: 1.42,              // рост фигуры относительно гекса
  SHAKE: 0.16,            // сила тряски на взрыве
  SHADOW: 1024,
};
// Правило цвета: насыщенные цвета только у бойцов, кейса и плана. Стена — тёмная сине-серая и высокая, клумба — зелёная и низкая, пол — светлый.
const PAL = {
  me: '#12b8a6', meDark: '#0b7a70', foe: '#f0402c', foeDark: '#a82417', gold: '#ffb81f', ink: '#141d21',
  floor: '#d9d3c5', grout: '#a29a8a', rim: '#19242a', ground: '#35453f', groundA: '#3f5247', groundB: '#2b3936',
  wall: '#668294', wallTop: '#b4c8d2', wallIn: '#4f6473', wallDark: '#2f3f49', wallTile: '#3c4d57', bus: '#4f86ad', busTop: '#9dbccd', glass: '#1c2b34', low: '#c4bba7', lowTile: '#8a9b66', leaf: '#5f9440', leafB: '#7db250',
  skin: '#e8b48c', gear: '#3c4448', cloth: '#6d6a54',
};

const SCENE = (() => {
  const T = window.THREE, V3 = T.Vector3;
  let gl, scene, cam, sun, arenaGroup = null, me = 0, rect = { x: 0, y: 0, w: 390, h: 500 }, size = { w: 390, h: 844 }, dpr = 1;
  let baseD = 30, offY = 0, shake = 0, zoom = 1, zoomTo = 1, focus = null, clock = 0, reduced = false;
  const men = [], root = {};

  // --- координаты: зритель всегда внизу, для гостя поле повёрнуто на 180° ---
  const sideOf = () => (me === 1 ? -1 : 1);
  function place(c, y){ const s = sideOf(); return new V3((CORE.hx(c) / 2 - 4) * s, y || 0, (CORE.rowOf(c) - 6) * VIEW.ROW * VIEW.DEEP * s); }
  function cellAt(x, z){
    let best = -1, d = 0.36;
    for (let c = 0; c < CORE.W * CORE.H; c++){ if (CORE.isVoid(c)) continue; const p = place(c), q = (p.x - x) ** 2 + ((p.z - z) / VIEW.DEEP) ** 2; if (q < d){ d = q; best = c; } }
    return best;
  }

  // --- геометрия из простых деталей с цветом в вершинах и лёгким затемнением книзу ---
  const lib = new Map();
  function prim(g, bevel){
    const key = g + (bevel || ''); if (lib.has(key)) return lib.get(key);
    let geo;
    if (g === 'box') geo = new T.BoxGeometry(1, 1, 1);
    else if (g === 'cyl') geo = new T.CylinderGeometry(0.5, 0.5, 1, 10);
    else if (g === 'cone') geo = new T.CylinderGeometry(0.28, 0.5, 1, 8);
    else if (g === 'ball') geo = new T.IcosahedronGeometry(0.5, 1);
    else if (g === 'hex' || g === 'cap') geo = new T.CylinderGeometry(g === 'cap' ? 0.44 : 0.5, 0.5, 1, 6);
    geo = geo.index ? geo.toNonIndexed() : geo; if (g === 'hex' || g === 'cap') geo.computeVertexNormals(); lib.set(key, geo); return geo;
  }
  // Коробка с фаской: на рёбрах ловится свет, модели не выглядят кубиками.
  function chamfer(w, h, d, b){
    b = Math.min(b, w / 3, h / 3, d / 3);
    const s = new T.Shape(); s.moveTo(-w / 2 + b, -h / 2 + b); s.lineTo(w / 2 - b, -h / 2 + b); s.lineTo(w / 2 - b, h / 2 - b); s.lineTo(-w / 2 + b, h / 2 - b); s.closePath();
    const g = new T.ExtrudeGeometry(s, { depth: d - 2 * b, bevelEnabled: true, bevelThickness: b, bevelSize: b, bevelSegments: 1, steps: 1 });
    g.translate(0, 0, -(d - 2 * b) / 2); return g.index ? g.toNonIndexed() : g;
  }
  function build(parts, ao){
    const pos = [], nor = [], col = [], m = new T.Matrix4(), q = new T.Quaternion(), e = new T.Euler(), c = new T.Color(), v = new V3(), n = new V3(), nm = new T.Matrix3();
    for (const p of parts){
      const s = p.s || [1, 1, 1], src = p.g === 'chip' ? chamfer(s[0], s[1], s[2], p.b || 0.03) : prim(p.g);
      e.set(...(p.r || [0, 0, 0])); q.setFromEuler(e);
      m.compose(new V3(...(p.p || [0, 0, 0])), q, p.g === 'chip' ? new V3(1, 1, 1) : new V3(...s)); nm.getNormalMatrix(m); c.set(p.c);
      const a = src.attributes.position, b = src.attributes.normal;
      for (let i = 0; i < a.count; i++){
        v.fromBufferAttribute(a, i).applyMatrix4(m); n.fromBufferAttribute(b, i).applyMatrix3(nm).normalize();
        pos.push(v.x, v.y, v.z); nor.push(n.x, n.y, n.z);
        const k = ao ? 0.66 + 0.34 * Math.min(1, Math.max(0, v.y / ao)) : 1; col.push(c.r * k, c.g * k, c.b * k);
      }
    }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new T.Float32BufferAttribute(nor, 3)); g.setAttribute('color', new T.Float32BufferAttribute(col, 3));
    return g;
  }
  // Оболочка для чернильного контура бойцов: нормали усреднены по совпадающим вершинам.
  function hull(geo, th){
    const p = geo.attributes.position, n = geo.attributes.normal, map = new Map(), key = (i) => [p.getX(i), p.getY(i), p.getZ(i)].map(x => Math.round(x * 500)).join();
    for (let i = 0; i < p.count; i++){ const k = key(i), v = map.get(k) || new V3(); v.x += n.getX(i); v.y += n.getY(i); v.z += n.getZ(i); map.set(k, v); }
    for (const v of map.values()) v.normalize();
    const out = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++){ const v = map.get(key(i)); out[i * 3] = p.getX(i) + v.x * th; out[i * 3 + 1] = p.getY(i) + v.y * th; out[i * 3 + 2] = p.getZ(i) + v.z * th; }
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(out, 3)); return g;
  }
  const mat = {};
  function materials(){
    mat.prop = new T.MeshLambertMaterial({ vertexColors: true });
    mat.ink = new T.MeshBasicMaterial({ color: PAL.ink, side: T.BackSide });
    mat.xme = new T.MeshBasicMaterial({ color: '#7fe9dc', depthFunc: T.GreaterDepth, depthWrite: false }); mat.xfoe = new T.MeshBasicMaterial({ color: '#ff9a8a', depthFunc: T.GreaterDepth, depthWrite: false });
    mat.glow = new T.MeshBasicMaterial({ color: '#ffffff', transparent: true, blending: T.AdditiveBlending, depthWrite: false, toneMapped: false });
  }
  function canvasTex(w, h, draw){
    const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
    const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 4; return t;
  }

  // --- земля: сам пол и есть сетка. Одна плитка — одна клетка, вокруг тёмный край по форме поля ---
  const LAND = { w: 17, h: 24, px: 88 };
  function hexPath(g, x, y, r, k){ g.beginPath(); for (let i = 0; i < 6; i++){ const a = Math.PI / 3 * i + Math.PI / 6; g[i ? 'lineTo' : 'moveTo'](x + r * Math.cos(a), y + r * Math.sin(a) * (k || 1)); } g.closePath(); }
  function drawLand(g, w, h, fight, rnd){
    const P = LAND.px, X = (x) => (x + LAND.w / 2) * P, Z = (z) => (z + LAND.h / 2) * P, R = 0.5774 * P, tone = new T.Color();
    g.fillStyle = PAL.ground; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 150; i++){ const x = rnd() * w, y = rnd() * h, r = 40 + rnd() * 150, f = g.createRadialGradient(x, y, 0, x, y, r); f.addColorStop(0, rnd() < 0.5 ? PAL.groundA : PAL.groundB); f.addColorStop(1, 'rgba(0,0,0,0)'); g.globalAlpha = 0.5; g.fillStyle = f; g.fillRect(x - r, y - r, 2 * r, 2 * r); } g.globalAlpha = 1;
    const cells = []; for (let c = 0; c < CORE.W * CORE.H; c++) if (!CORE.isVoid(c)) cells.push([c, X(place(c).x), Z(place(c).z)]);
    for (const [k, c] of [[1.3, PAL.rim], [1.1, PAL.grout]]) for (const q of cells){ hexPath(g, q[1], q[2], R * k, VIEW.DEEP); g.fillStyle = c; g.fill(); }
    for (const [c, x, y] of cells){
      const t = fight.map.cells[c]; tone.set(t === CORE.WALL ? PAL.wallTile : t === CORE.LOW ? PAL.lowTile : PAL.floor).multiplyScalar(1 + (rnd() - 0.5) * 0.05);
      hexPath(g, x, y, R * 0.955, VIEW.DEEP); g.fillStyle = tone.getStyle(); g.fill();
      if (t === CORE.FLOOR){ hexPath(g, x, y - 1, R * 0.9, VIEW.DEEP); g.strokeStyle = 'rgba(255,255,255,.4)'; g.lineWidth = 2.5; g.stroke(); }
    }
  }

  // --- предметы: стены закрывают огонь (высокие), низкие блоки видны насквозь ---
  const HEX = 1.07, HEXZ = HEX * VIEW.DEEP;            // предмет занимает клетку целиком: видно, что она закрыта
  const PROP = {
    // стены: выше пояса бойца, светлый верх и тёмный бок — объём виден сразу
    wall: () => [
      ...[[0.14, 0], [0.42, -0.03], [0.7, 0]].map(([y, d]) => ({ g: 'hex', s: [HEX + d, 0.25, HEXZ + d], p: [0, y, 0], c: PAL.wall })), ...[0.28, 0.56].map(y => ({ g: 'hex', s: [HEX - 0.09, 0.05, HEXZ - 0.11], p: [0, y, 0], c: PAL.wallDark })),
      { g: 'cap', s: [HEX + 0.02, 0.07, HEXZ + 0.02], p: [0, 0.86, 0], c: PAL.wallTop }, { g: 'hex', s: [0.7, 0.02, 0.7 * VIEW.DEEP], p: [0, 0.896, 0], c: PAL.wallIn }],
    bus: () => [
      ...[-0.62, 0.62].flatMap(x => [0.44, -0.44].map(z => ({ g: 'cyl', s: [0.32, 0.1, 0.32], p: [x, 0.16, z], r: [Math.PI / 2, 0, 0], c: '#1b2226' }))), { g: 'box', s: [1.8, 0.12, 0.8], p: [0, 0.12, 0], c: PAL.wallDark },
      { g: 'chip', s: [1.94, 0.4, 0.96], p: [0, 0.36, 0], c: PAL.bus, b: 0.06 }, { g: 'chip', s: [1.86, 0.32, 0.9], p: [0, 0.66, 0], c: PAL.glass, b: 0.05 }, { g: 'chip', s: [1.92, 0.1, 0.96], p: [0, 0.85, 0], c: PAL.busTop, b: 0.04 },
      ...[-0.93, -0.47, 0, 0.47, 0.93].map(x => ({ g: 'box', s: [0.07, 0.3, 0.92], p: [x * 0.98, 0.66, 0], c: PAL.bus })), { g: 'box', s: [1.95, 0.06, 0.975], p: [0, 0.4, 0], c: PAL.busTop }, ...[-0.5, 0.5].map(x => ({ g: 'chip', s: [0.4, 0.07, 0.4], p: [x, 0.92, 0], c: PAL.bus, b: 0.02 })),
      ...[-0.8, 0.8].map(x => ({ g: 'box', s: [0.14, 0.08, 0.02], p: [x, 0.27, 0.485], c: '#ffe9a8' }))],
    box: () => [
      { g: 'chip', s: [1.92, 0.76, 0.98], p: [0, 0.4, 0], c: PAL.wall, b: 0.03 }, { g: 'chip', s: [1.95, 0.08, 1.0], p: [0, 0.82, 0], c: PAL.wallTop, b: 0.02 }, { g: 'box', s: [1.95, 0.08, 1.0], p: [0, 0.05, 0], c: PAL.wallDark }, { g: 'box', s: [1.8, 0.02, 0.86], p: [0, 0.865, 0], c: PAL.wallIn }, ...[-0.6, -0.2, 0.2, 0.6].map(x => ({ g: 'box', s: [0.06, 0.03, 0.86], p: [x, 0.875, 0], c: PAL.wallTop })),
      ...[-0.8, -0.6, -0.4, -0.2, 0, 0.2, 0.4, 0.6, 0.8].map(x => ({ g: 'box', s: [0.08, 0.6, 0.03], p: [x, 0.43, 0.495], c: PAL.wallDark }))],
    // клумба: низкая и зелёная — не пройти, но пули летят поверх
    bed: (r) => [{ g: 'cap', s: [HEX, 0.2, HEXZ], p: [0, 0.1, 0], c: PAL.low }, { g: 'hex', s: [0.8, 0.03, 0.8 * VIEW.DEEP], p: [0, 0.2, 0], c: '#54452f' },
      ...[0, 1, 2, 3, 4, 5].map(i => ({ g: 'ball', s: [0.36, 0.2, 0.36], p: [Math.cos(i * 1.047 + r) * 0.23, 0.24, Math.sin(i * 1.047 + r) * 0.28], c: i % 2 ? PAL.leaf : PAL.leafB })), { g: 'ball', s: [0.38, 0.26, 0.38], p: [0, 0.27, 0], c: PAL.leaf },
      ...[0.4, 2.3, 4.4].map(a => ({ g: 'ball', s: [0.09, 0.07, 0.09], p: [Math.cos(a + r * 5) * 0.2, 0.36, Math.sin(a + r * 5) * 0.2], c: '#f4efe2' }))],
  };
  function tree(x, z, k, c){ return [{ g: 'cyl', s: [0.16 * k, 1.0 * k, 0.16 * k], p: [x, 0.5 * k, z], c: '#4d4034' }, { g: 'ball', s: [1.25 * k, 1.1 * k, 1.25 * k], p: [x, 1.35 * k, z], c }, { g: 'ball', s: [0.9 * k, 0.85 * k, 0.9 * k], p: [x + 0.3 * k, 1.85 * k, z - 0.1], c: '#55734a' }, { g: 'ball', s: [0.7 * k, 0.6 * k, 0.7 * k], p: [x - 0.42 * k, 1.15 * k, z + 0.25 * k], c: '#37503a' }]; }
  function place3(parts, at, turn, out){                // детали предмета → детали мира
    const cs = Math.cos(turn), sn = Math.sin(turn);
    for (const p of parts){
      const [x, y, z] = p.p, r = p.r || [0, 0, 0];
      // Поворот вокруг Y слева от собственного поворота детали.
      const q = new T.Quaternion().setFromAxisAngle(new V3(0, 1, 0), turn).multiply(new T.Quaternion().setFromEuler(new T.Euler(...r))), e = new T.Euler().setFromQuaternion(q);
      out.push({ ...p, p: [at.x + x * cs + z * sn, y, at.z - x * sn + z * cs], r: [e.x, e.y, e.z] });
    }
  }
  function buildArena(fight){
    if (arenaGroup){ scene.remove(arenaGroup); arenaGroup.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material && o.material.map) o.material.map.dispose(); }); }
    arenaGroup = new T.Group(); scene.add(arenaGroup);
    const rnd = CORE.mulberry32(77 + fight.map.arena * 13), parts = [], solid = [], cells = fight.map.cells, used = new Set();
    const land = new T.Mesh(new T.PlaneGeometry(LAND.w, LAND.h), new T.MeshLambertMaterial({ map: canvasTex(LAND.w * LAND.px, LAND.h * LAND.px, (g, w, h) => drawLand(g, w, h, fight, rnd)) }));
    land.rotation.x = -Math.PI / 2; land.receiveShadow = true; arenaGroup.add(land);
    for (let c = 0; c < CORE.W * CORE.H; c++){
      if (CORE.isVoid(c) || used.has(c)) continue; const t = cells[c], p = place(c), r = rnd();
      if (t === CORE.WALL){
        if (CORE.colOf(c) + 1 < CORE.W && !CORE.isVoid(c + 1) && cells[c + 1] === CORE.WALL){
          used.add(c + 1); const mid = p.clone().add(place(c + 1)).multiplyScalar(0.5);
          place3(((CORE.rowOf(c) + fight.map.arena) & 1) ? PROP.bus() : PROP.box(), mid, 0, solid);
        } else place3(PROP.wall(), p, 0, solid);
      } else if (t === CORE.LOW) place3(PROP.bed(r), p, 0, solid);
    }
    parts.push(...solid);
    // окружение: приглушённые деревья по краям, чтобы не спорили с полем
    for (const [x, z, k] of [[-5.6, -7.6, 1.2], [5.7, -7.9, 1.3], [-2.4, -8.6, 1.1], [2.6, -8.9, 1.2], [-5.7, 7.7, 1.1], [5.6, 8.0, 1.2], [-2.2, 8.8, 1.1], [2.9, 9.2, 1.2], [0.2, -9.8, 1.3], [0.3, 10.2, 1.2]]) parts.push(...tree(x, z * 1.3, k, rnd() < 0.5 ? '#46603f' : '#3d563b'));
    const props = new T.Mesh(build(parts, 0.55), mat.prop); props.castShadow = props.receiveShadow = true; arenaGroup.add(props); arenaGroup.add(new T.Mesh(hull(build(solid), 0.022), mat.ink));
    // выходы
    root.exits = [0, 1].map(id => {
      const own = id === me, g = new T.Group(), p = place(fight.map.exits[id]); g.position.copy(p); arenaGroup.add(g);
      const tex = canvasTex(256, 256, (x) => { x.translate(128, 128); hexPath(x, 0, 0, 118); x.fillStyle = own ? 'rgba(31,196,178,.42)' : 'rgba(238,75,56,.36)'; x.fill(); x.lineWidth = 13; x.strokeStyle = own ? PAL.me : PAL.foe; x.stroke(); x.fillStyle = '#fff'; if (!own) x.rotate(Math.PI); for (let i = 0; i < 2; i++){ x.beginPath(); x.moveTo(-44, -34 + i * 46); x.lineTo(0, 8 + i * 46); x.lineTo(44, -34 + i * 46); x.lineTo(44, -8 + i * 46); x.lineTo(0, 34 + i * 46); x.lineTo(-44, -8 + i * 46); x.closePath(); x.fill(); } });
      const m = new T.Mesh(new T.PlaneGeometry(1.12, 1.12), new T.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false })); m.rotation.x = -Math.PI / 2; m.position.y = 0.028; m.scale.y = VIEW.DEEP; m.renderOrder = 3; g.add(m); return g;
    });
  }

  // --- бойцы ---
  // Свой — бирюзовая куртка, кепка и рюкзак; чужой — красная куртка, капюшон и противогаз. Различаются и без цвета.
  function makeMan(own){
    const A = own ? PAL.me : PAL.foe, D = own ? PAL.meDark : PAL.foeDark, G = PAL.gear, g = new T.Group(), body = new T.Group(); g.add(body);
    const add = (parent, parts, x, y, z) => { const geo = build(parts), h = new T.Group(), m = new T.Mesh(geo, new T.MeshLambertMaterial({ vertexColors: true, emissive: '#000000' })), o = new T.Mesh(hull(geo, 0.016), mat.ink); m.castShadow = true; m.renderOrder = o.renderOrder = 2; const back = new T.Mesh(geo, own ? mat.xme : mat.xfoe); back.renderOrder = 1; h.add(m, o, back); h.position.set(x || 0, y || 0, z || 0); parent.add(h); h.userData.mesh = m; return h; };
    const leg = (s) => add(body, [{ g: 'chip', s: [0.15, 0.3, 0.17], p: [0, -0.15, 0], c: PAL.cloth, b: 0.03 }, { g: 'chip', s: [0.14, 0.05, 0.19], p: [0, -0.2, 0.01], c: G, b: 0.02 }, { g: 'chip', s: [0.16, 0.14, 0.25], p: [0, -0.36, 0.03], c: '#40352b', b: 0.04 }], s * 0.1, 0.44, 0);
    const torso = add(body, [{ g: 'chip', s: [0.4, 0.38, 0.27], p: [0, 0.19, 0], c: A, b: 0.06 }, { g: 'chip', s: [0.42, 0.08, 0.29], p: [0, 0.02, 0], c: '#40352b', b: 0.02 }, { g: 'chip', s: [0.34, 0.24, 0.08], p: [0, 0.2, 0.13], c: G, b: 0.025 }, ...[-0.1, 0, 0.1].map(x => ({ g: 'chip', s: [0.08, 0.11, 0.06], p: [x, 0.13, 0.18], c: '#59645e', b: 0.015 })),
      ...(own ? [{ g: 'chip', s: [0.32, 0.34, 0.17], p: [0, 0.22, -0.2], c: '#d9a441', b: 0.05 }, { g: 'chip', s: [0.34, 0.1, 0.12], p: [0, 0.43, -0.19], c: '#8c6a2c', b: 0.04 }] : [{ g: 'cyl', s: [0.13, 0.36, 0.13], p: [-0.09, 0.2, -0.19], c: '#5f6b66' }, { g: 'cyl', s: [0.13, 0.36, 0.13], p: [0.09, 0.2, -0.19], c: '#5f6b66' }])], 0, 0.44, 0);
    const head = add(torso, own ? [{ g: 'ball', s: [0.32, 0.31, 0.31], p: [0, 0.13, 0], c: PAL.skin }, { g: 'chip', s: [0.35, 0.13, 0.35], p: [0, 0.25, -0.01], c: A, b: 0.05 }, { g: 'chip', s: [0.3, 0.035, 0.18], p: [0, 0.2, 0.22], c: D, b: 0.012 }, { g: 'box', s: [0.035, 0.05, 0.02], p: [-0.065, 0.12, 0.152], c: '#20262a' }, { g: 'box', s: [0.035, 0.05, 0.02], p: [0.065, 0.12, 0.152], c: '#20262a' }, { g: 'chip', s: [0.34, 0.05, 0.05], p: [0, 0.14, -0.12], c: G, b: 0.015 }]
      : [{ g: 'ball', s: [0.38, 0.37, 0.37], p: [0, 0.15, -0.02], c: A }, { g: 'chip', s: [0.1, 0.05, 0.34], p: [0, 0.325, -0.03], c: D, b: 0.015 }, { g: 'chip', s: [0.27, 0.24, 0.1], p: [0, 0.12, 0.13], c: '#2f3638', b: 0.04 }, { g: 'cyl', s: [0.11, 0.04, 0.11], p: [-0.07, 0.17, 0.185], r: [Math.PI / 2, 0, 0], c: '#ffd257' }, { g: 'cyl', s: [0.11, 0.04, 0.11], p: [0.07, 0.17, 0.185], r: [Math.PI / 2, 0, 0], c: '#ffd257' }, { g: 'cyl', s: [0.12, 0.13, 0.12], p: [0, 0.04, 0.2], r: [Math.PI / 2, 0, 0], c: '#6f7a74' }], 0, 0.38, 0);
    const arms = new T.Group(); arms.position.set(0, 0.29, 0.02); torso.add(arms);
    add(arms, [{ g: 'chip', s: [0.12, 0.12, 0.3], p: [-0.2, -0.03, 0.12], r: [0, 0.35, 0], c: A, b: 0.03 }, { g: 'chip', s: [0.12, 0.12, 0.3], p: [0.21, -0.04, 0.08], r: [0, -0.3, 0], c: A, b: 0.03 }, { g: 'chip', s: [0.11, 0.11, 0.12], p: [-0.11, -0.03, 0.31], c: '#40352b', b: 0.03 }, { g: 'chip', s: [0.11, 0.11, 0.12], p: [0.13, -0.05, 0.24], c: '#40352b', b: 0.03 }]);
    const gun = add(arms, [{ g: 'chip', s: [0.07, 0.1, 0.42], p: [0, 0, 0.14], c: '#30363a', b: 0.015 }, { g: 'box', s: [0.036, 0.036, 0.3], p: [0, 0.02, 0.48], c: '#22272a' }, { g: 'chip', s: [0.06, 0.12, 0.2], p: [0, -0.03, -0.14], c: '#a0622f', b: 0.02 }, { g: 'chip', s: [0.05, 0.17, 0.08], p: [0, -0.12, 0.14], r: [0.25, 0, 0], c: '#23282b', b: 0.012 }, { g: 'chip', s: [0.05, 0.05, 0.13], p: [0, 0.075, 0.12], c: '#4c555a', b: 0.012 }, { g: 'chip', s: [0.075, 0.05, 0.14], p: [0, 0.01, 0.34], c: '#a0622f', b: 0.015 }], 0.05, 0.03, 0.16);
    const pack = add(torso, [{ g: 'chip', s: [0.42, 0.3, 0.14], p: [0, 0, 0], c: PAL.gold, b: 0.03 }, { g: 'box', s: [0.44, 0.05, 0.15], p: [0, 0.03, 0], c: '#8c6a2c' }, { g: 'box', s: [0.1, 0.09, 0.16], p: [0, 0.02, 0], c: '#fff3b8' }], 0, 0.2, -0.38); pack.visible = false;
    const muzzle = new T.Object3D(); muzzle.position.set(0, 0.02, 0.66); gun.add(muzzle);
    g.scale.setScalar(VIEW.MAN);
    const ring = new T.Group(), flat = (geo, c, o, y) => { const m = new T.Mesh(geo.rotateX(-Math.PI / 2).scale(1, 1, VIEW.DEEP), new T.MeshBasicMaterial({ color: c, transparent: true, opacity: o, depthWrite: false, toneMapped: false })); m.position.y = y; m.renderOrder = 4; ring.add(m); };
    flat(new T.CircleGeometry(0.54, 6, Math.PI / 6), A, 0.85, 0); flat(new T.RingGeometry(0.47, 0.55, 6, 1, Math.PI / 6), '#ffffff', 1, 0.004); scene.add(ring);
    scene.add(g);
    const meshes = []; g.traverse(o => { if (o.isMesh && o.material.emissive) meshes.push(o.material); });
    return { g, body, torso, head, arms, gun, muzzle, pack, legs: [leg(-1), leg(1)], ring, meshes, own, kick: 0, flash: 0, yaw: 0, yawTo: null, down: 0, lean: 0, cell: -1 };
  }
  // Поза на текущем кадре: ходьба, прицел, отдача, вспышка от попадания, падение.
  function poseMan(m, p, dt){
    m.g.position.set(p.x, p.y || 0, p.z);
    if (p.yaw !== undefined){ let d = p.yaw - m.yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); m.yaw += d * Math.min(1, dt * 16); } m.g.rotation.y = m.yaw;
    m.kick = Math.max(0, m.kick - dt * 7); m.flash = Math.max(0, m.flash - dt * 5); m.lean = Math.max(0, m.lean - dt * 4);
    const w = p.walk || 0, ph = p.phase || 0, breathe = Math.sin(clock * 2.2 + (m.own ? 0 : 1.7)) * 0.012, aim = p.aim || 0;
    m.legs[0].rotation.x = Math.sin(ph) * 0.95 * w; m.legs[1].rotation.x = -Math.sin(ph) * 0.95 * w;
    m.body.position.y = Math.abs(Math.sin(ph)) * 0.075 * w + breathe;
    m.torso.rotation.set(0.16 * w - 0.32 * m.lean + 0.05 * aim, Math.sin(ph) * 0.12 * w + 0.16 * aim, 0);
    m.arms.rotation.x = (1 - aim) * 0.62 - m.kick * 0.32 - (p.toss || 0) * 1.6; m.arms.position.z = 0.02 - m.kick * 0.11; m.arms.position.y = 0.29 + aim * 0.05;
    m.head.rotation.set(-0.05 * aim, -0.12 * aim, 0.1 * aim);
    if (p.down){ m.down = Math.min(1, m.down + dt * 2.6); } else m.down = 0;
    const k = 1 - Math.pow(1 - m.down, 3); m.body.rotation.x = -k * 1.5; m.body.position.y += k * 0.1; if (k) m.arms.rotation.x -= k * 0.9;
    for (const x of m.meshes) x.emissive.setRGB(m.flash * 0.95, m.flash * 0.8, m.flash * 0.7);
    m.ring.position.set(p.x, 0.03, p.z); m.ring.visible = !p.down; m.ring.scale.setScalar(1 + Math.sin(clock * 3) * 0.02);
  }

  // --- эффекты ---
  const N = 260, bits = []; let bitMesh, glowTex, softTex; const soft = [], beams = [], rings = [], marks = []; let nade = null;
  const dummy = new T.Object3D(), tint = new T.Color();
  function effects(){
    bitMesh = new T.InstancedMesh(new T.BoxGeometry(1, 1, 1), new T.MeshLambertMaterial({}), N); bitMesh.frustumCulled = false; bitMesh.castShadow = false;
    for (let i = 0; i < N; i++){ bits.push({ life: 0 }); dummy.scale.setScalar(0); dummy.updateMatrix(); bitMesh.setMatrixAt(i, dummy.matrix); bitMesh.setColorAt(i, tint.set('#fff')); } scene.add(bitMesh);
    const radial = (stops) => canvasTex(64, 64, (g) => { const f = g.createRadialGradient(32, 32, 0, 32, 32, 32); stops.forEach(([a, c]) => f.addColorStop(a, c)); g.fillStyle = f; g.fillRect(0, 0, 64, 64); });
    glowTex = radial([[0, 'rgba(255,255,255,1)'], [0.25, 'rgba(255,220,130,.9)'], [1, 'rgba(255,130,20,0)']]); softTex = radial([[0, 'rgba(255,255,255,.85)'], [0.6, 'rgba(255,255,255,.35)'], [1, 'rgba(255,255,255,0)']]);
    for (let i = 0; i < 46; i++){ const s = new T.Sprite(new T.SpriteMaterial({ map: i < 16 ? glowTex : softTex, transparent: true, depthWrite: false, blending: i < 16 ? T.AdditiveBlending : T.NormalBlending, toneMapped: false })); s.visible = false; s.userData = { life: 0, glow: i < 16 }; scene.add(s); soft.push(s); }
    for (let i = 0; i < 10; i++){ const m = new T.Mesh(new T.BoxGeometry(1, 1, 1), mat.glow.clone()); m.visible = false; m.userData = { life: 0 }; scene.add(m); beams.push(m); }
    for (let i = 0; i < 6; i++){ const m = new T.Mesh(new T.RingGeometry(0.82, 1, 40), mat.glow.clone()); m.rotation.x = -Math.PI / 2; m.visible = false; m.userData = { life: 0 }; scene.add(m); rings.push(m); }
    for (let i = 0; i < 10; i++){ const m = new T.Mesh(new T.PlaneGeometry(1, 1), new T.MeshBasicMaterial({ map: softTex, color: '#1c1712', transparent: true, depthWrite: false, opacity: 0.6 })); m.rotation.x = -Math.PI / 2; m.visible = false; scene.add(m); marks.push(m); }
    nade = new T.Mesh(build([{ g: 'ball', s: [0.16, 0.19, 0.16], p: [0, 0, 0], c: '#4d6b3a' }, { g: 'box', s: [0.05, 0.08, 0.05], p: [0, 0.11, 0], c: '#c9c1b1' }]), mat.prop); nade.visible = false; nade.castShadow = true; scene.add(nade);
  }
  let seedFx = CORE.mulberry32(3); const R = (a, b) => a + (b - a) * seedFx();
  let bitAt = 0, markAt = 0;
  function chips(p, n, colors, o){ o = o || {}; if (reduced) n = Math.ceil(n / 3); for (let i = 0; i < n; i++){ const b = bits[bitAt++ % N], a = R(0, 6.28), v = R(0.4, 1) * (o.v || 2.4); b.life = b.max = R(0.45, 1) * (o.life || 0.8); b.p = p.clone(); b.v = new V3(Math.cos(a) * v + (o.dir ? o.dir.x * 2.2 : 0), R(0.8, 2.4) * (o.up || 1), Math.sin(a) * v + (o.dir ? o.dir.z * 2.2 : 0)); b.s = R(0.03, 0.09) * (o.s || 1); b.r = R(-9, 9); b.c = colors[Math.floor(R(0, colors.length - 0.01))]; b.long = o.long || 1; bitMesh.setColorAt((bitAt - 1) % N, tint.set(b.c)); } bitMesh.instanceColor.needsUpdate = true; }
  function puff(p, o){ const s = soft.find(x => x.userData.life <= 0 && x.userData.glow === !!o.glow); if (!s) return; const u = s.userData; u.life = u.max = o.d; u.a = o.a === undefined ? 1 : o.a; u.s0 = o.s; u.s1 = o.to || o.s; u.v = o.v || null; s.material.color.set(o.c || '#ffffff'); s.position.copy(p); s.material.rotation = R(0, 6); s.visible = true; s.material.opacity = u.a; s.scale.setScalar(o.s); }
  function beam(a, b, o){ const m = beams.find(x => x.userData.life <= 0); if (!m) return; const d = b.clone().sub(a), len = d.length(); m.position.copy(a).addScaledVector(d, 0.5); m.lookAt(b); m.scale.set(o.w, o.w, len); m.material.color.set(o.c); m.userData.life = m.userData.max = o.d; m.userData.w = o.w; m.visible = true; }
  function ring(p, o){ const m = rings.find(x => x.userData.life <= 0); if (!m) return; m.position.set(p.x, 0.05, p.z); m.userData = { life: o.d, max: o.d, s: o.s }; m.material.color.set(o.c); m.visible = true; }
  function scorch(p, s){ const m = marks[markAt++ % marks.length]; m.position.set(p.x, 0.014 + (markAt % 10) * 0.0006, p.z); m.scale.setScalar(s); m.rotation.z = R(0, 6); m.visible = true; }
  function stepFx(dt){
    for (let i = 0; i < N; i++){ const b = bits[i]; if (b.life <= 0) continue; b.life -= dt; b.v.y -= 9.5 * dt; b.p.addScaledVector(b.v, dt); if (b.p.y < 0.03){ b.p.y = 0.03; b.v.y *= -0.35; b.v.x *= 0.6; b.v.z *= 0.6; } dummy.position.copy(b.p); dummy.rotation.set(b.r * b.life, b.r * 0.7 * b.life, b.r); const k = b.life <= 0 ? 0 : b.s * Math.min(1, b.life / b.max * 2.5); dummy.scale.set(k, k, k * b.long); dummy.updateMatrix(); bitMesh.setMatrixAt(i, dummy.matrix); bitMesh.instanceMatrix.needsUpdate = true; }
    for (const s of soft){ const u = s.userData; if (u.life <= 0) continue; u.life -= dt; const k = Math.max(0, u.life / u.max); s.material.opacity = u.a * k; s.scale.setScalar(u.s0 + (u.s1 - u.s0) * (1 - k * k)); if (u.v) s.position.addScaledVector(u.v, dt); if (u.life <= 0) s.visible = false; }
    for (const m of beams){ const u = m.userData; if (u.life <= 0) continue; u.life -= dt; const k = Math.max(0, u.life / u.max); m.scale.x = m.scale.y = u.w * k; m.material.opacity = k; if (u.life <= 0) m.visible = false; }
    for (const m of rings){ const u = m.userData; if (u.life <= 0) continue; u.life -= dt; const k = Math.max(0, u.life / u.max); m.scale.setScalar(0.2 + u.s * (1 - k * k)); m.material.opacity = k * 0.9; if (u.life <= 0) m.visible = false; }
    shake = Math.max(0, shake - dt * (0.25 + shake * 5));
  }

  // --- кейс ---
  function makeCase(){
    const g = new T.Group(), box = new T.Mesh(build([{ g: 'chip', s: [0.54, 0.34, 0.24], p: [0, 0.2, 0], c: PAL.gold, b: 0.04 }, { g: 'box', s: [0.56, 0.05, 0.25], p: [0, 0.24, 0], c: '#8c6a2c' }, { g: 'box', s: [0.12, 0.1, 0.27], p: [0, 0.23, 0], c: '#fff3b8' }, { g: 'box', s: [0.2, 0.04, 0.06], p: [0, 0.41, 0], c: '#5b4520' }]), mat.prop); box.castShadow = true; g.add(box);
    const pad = new T.Mesh(new T.RingGeometry(0.4, 0.54, 6, 1, Math.PI / 6).rotateX(-Math.PI / 2).scale(1, 1, VIEW.DEEP), new T.MeshBasicMaterial({ color: PAL.gold, transparent: true, depthWrite: false, toneMapped: false })); pad.position.y = 0.02; pad.renderOrder = 3; g.add(pad); box.scale.setScalar(1.25);
    root.case = { g, box, pad, cell: -1 }; scene.add(g);
  }
  function setCase(cell){ root.case.cell = cell; root.case.g.visible = cell >= 0; if (cell >= 0) root.case.g.position.copy(place(cell)); }

  // --- подсветка плана ---
  const plan = {};
  function makePlan(){
    const hex = (r, r0) => { const g = r0 ? new T.RingGeometry(r0, r, 6, 1, Math.PI / 6) : new T.CircleGeometry(r, 6, Math.PI / 6); g.rotateX(-Math.PI / 2).scale(1, 1, VIEW.DEEP); return g; };
    const inst = (g, c, o, n) => { const m = new T.InstancedMesh(g, new T.MeshBasicMaterial({ color: c, transparent: true, opacity: o, depthWrite: false, toneMapped: false }), n); m.count = 0; m.frustumCulled = false; m.renderOrder = 2; scene.add(m); return m; };
    plan.walk = inst(hex(0.53), '#12b8a6', 0.62, 117); plan.risk = inst(hex(0.53), '#12b8a6', 0.26, 117); plan.dots = inst(hex(0.1), '#ffffff', 0.95, 117); plan.eyes = inst(hex(0.13), '#f0402c', 1, 117); plan.sight = inst(hex(0.53), '#ffb11f', 0.5, 117); plan.edge = inst(new T.PlaneGeometry(1, 0.085).rotateX(-Math.PI / 2), '#ffb11f', 1, 400);
    plan.blast = inst(hex(0.54), '#ff4a2e', 0.42, 7); plan.path = inst(new T.PlaneGeometry(1, 0.15).rotateX(-Math.PI / 2), '#0a6f65', 1, 40); plan.node = inst(hex(0.15), '#0a6f65', 1, 40); plan.shade = inst(new T.PlaneGeometry(1, 0.2).rotateX(-Math.PI / 2), '#2a1400', 0.75, 20); plan.fire = inst(new T.PlaneGeometry(1, 0.11).rotateX(-Math.PI / 2), '#ffb11f', 1, 260); plan.mark = inst(hex(0.56, 0.42), '#ff9d00', 1, 24);
    plan.hover = new T.Mesh(hex(0.55, 0.47), new T.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.85, depthWrite: false })); plan.hover.visible = false; plan.hover.renderOrder = 3; scene.add(plan.hover);
    plan.ghost = makeMan(true); plan.ghost.g.traverse(o => { if (o.isMesh){ o.castShadow = false; if (o.material === mat.ink || o.material === mat.xme) o.visible = false; else { o.material = o.material.clone(); o.material.transparent = true; o.material.opacity = 0.5; } } }); plan.ghost.meshes = []; plan.ghost.g.visible = plan.ghost.ring.visible = false;
  }
  const M4 = new T.Matrix4();
  function fill(m, cells, y){ m.count = cells.length; cells.forEach((c, i) => { const p = place(c); m.setMatrixAt(i, M4.makeTranslation(p.x, y, p.z)); }); m.instanceMatrix.needsUpdate = true; }
  function strip(m, i, a, b, y, w){ const d = b.clone().sub(a); dummy.position.set((a.x + b.x) / 2, y, (a.z + b.z) / 2); dummy.rotation.set(0, Math.atan2(-d.z, d.x), 0); dummy.scale.set(Math.hypot(d.x, d.z), 1, w || 1); dummy.updateMatrix(); m.setMatrixAt(i, dummy.matrix); }
  function clearPlan(){ for (const k of ['shade', 'walk', 'risk', 'dots', 'eyes', 'sight', 'edge', 'blast', 'path', 'node', 'fire', 'mark']) plan[k].count = 0; plan.ghost.g.visible = plan.ghost.ring.visible = false; plan.hover.visible = false; }
  // o: { items, ghostCell, startCell, foeCell, reach, sight, range: {cell, r}, tool }
  function showPlan(o){
    clearPlan(); const lift = 0.03;
    if (o.reach){ const risk = o.reach.filter(c => o.seen.has(c)), safe = o.reach.filter(c => !o.seen.has(c)); fill(plan.walk, safe, 0.016); fill(plan.risk, risk, 0.016); fill(plan.dots, safe, 0.024); fill(plan.eyes, risk, 0.024); }
    if (o.sight) fill(plan.sight, o.sight, 0.018);
    if (o.range){                                        // граница дальности: рёбра между «достаю» и «не достаю»
      let n = 0; const R0 = 0.5;
      for (let c = 0; c < CORE.W * CORE.H; c++){ if (CORE.isVoid(c) || CORE.dist(o.range.cell, c) > o.range.r) continue; const p = place(c);
        for (const nb of CORE.neighbors(c)){ if (CORE.isVoid(nb) || CORE.dist(o.range.cell, nb) <= o.range.r) continue; const q = place(nb), D = VIEW.DEEP, dx = q.x - p.x, dz = (q.z - p.z) / D, e = (k) => new V3(p.x + dx * R0 - dz * 0.3 * k, 0, p.z + (dz * R0 + dx * 0.3 * k) * D); if (n < 400) strip(plan.edge, n++, e(1), e(-1), 0.028); } }
      plan.edge.count = n; plan.edge.instanceMatrix.needsUpdate = true;
    }
    let s = 0, f = 0, mk = 0, sh = 0; const nodes = [];
    for (const it of o.items || []){
      const a = place(it.from);
      if (it.o.k === 'move'){ const b = place(it.o.cell); strip(plan.path, s++, a, b, lift); nodes.push(it.o.cell); }
      else if (CORE.isShot(it.o.k) || it.o.k === 'nade'){
        const fixed = it.o.lock === 'cell' || it.o.k === 'nade', to = fixed ? it.o.cell : o.foeCell, b = place(to), d = b.clone().sub(a), len = Math.hypot(d.x, d.z), n = Math.floor(len / 0.3); if (sh < 20) strip(plan.shade, sh++, a, b, 0.031);
        for (let i = 1; i < n; i++){ const p0 = a.clone().addScaledVector(d, i / n), p1 = a.clone().addScaledVector(d, (i + 0.55) / n); if (f < 260) strip(plan.fire, f++, p0, p1, 0.034 + mk * 0.001); }
        if (mk < 24){ const p = place(to); plan.mark.setMatrixAt(mk++, M4.makeTranslation(p.x, 0.036, p.z)); }
        if (it.o.k === 'nade') fill(plan.blast, [to, ...CORE.neighbors(to)].filter(c => !CORE.isVoid(c)), 0.022);
      }
    }
    plan.path.count = s; plan.path.instanceMatrix.needsUpdate = true; plan.shade.count = sh; plan.shade.instanceMatrix.needsUpdate = true; plan.fire.count = f; plan.fire.instanceMatrix.needsUpdate = true; plan.mark.count = mk; plan.mark.instanceMatrix.needsUpdate = true; fill(plan.node, nodes, 0.032);
    if (o.ghostCell !== o.startCell){ const p = place(o.ghostCell), q = place(o.foeCell); plan.ghost.g.visible = plan.ghost.ring.visible = true; plan.ghost.yaw = Math.atan2(q.x - p.x, q.z - p.z); poseMan(plan.ghost, { x: p.x, z: p.z, aim: 0.6 }, 0.016); plan.ghost.ring.visible = true; }
  }
  function hover(c){ plan.hover.visible = c >= 0; if (c >= 0){ const p = place(c); plan.hover.position.set(p.x, 0.04, p.z); } }

  // --- камера: поле целиком помещается в свободный прямоугольник между верхней и нижней панелями ---
  let pitch = VIEW.PITCH_MAX; function aimCam(d){ const a = pitch * Math.PI / 180; cam.position.set(0, Math.sin(a) * d, Math.cos(a) * d); cam.lookAt(0, 0, 0); cam.updateMatrixWorld(); }
  function bounds(){
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; const v = new V3();
    for (const [x, y, z] of [[-4.6, 0, 5.85 * VIEW.DEEP], [4.6, 0, 5.85 * VIEW.DEEP], [-4.6, 0, -5.85 * VIEW.DEEP], [4.6, 0, -5.85 * VIEW.DEEP]]){ v.set(x, y, z).project(cam); const px = (v.x + 1) / 2 * size.w, py = (1 - v.y) / 2 * size.h; x0 = Math.min(x0, px); x1 = Math.max(x1, px); y0 = Math.min(y0, py); y1 = Math.max(y1, py); }
    return { x0, x1, y0, y1 };
  }
  function layout(w, h, r){
    size = { w, h }; rect = r; dpr = Math.min(window.devicePixelRatio || 1, 2); gl.setPixelRatio(dpr); gl.setSize(w, h, false);
    cam.aspect = w / h; cam.clearViewOffset(); cam.updateProjectionMatrix();
    for (pitch = VIEW.PITCH_MAX; ; pitch -= 2){                            // сначала круче; не влезло по высоте — положить камеру, а не уменьшать клетки
      let lo = 12, hi = 90; for (let i = 0; i < 20; i++){ const d = (lo + hi) / 2; aimCam(d); const b = bounds(); if (b.x1 - b.x0 > r.w - 6) lo = d; else hi = d; }
      baseD = hi; aimCam(hi); const b = bounds(); if (b.y1 - b.y0 <= r.h) break; if (pitch > VIEW.PITCH_MIN) continue;
      for (lo = hi, hi = 120; hi - lo > 0.05;){ const d = (lo + hi) / 2; aimCam(d); const q = bounds(); if (q.y1 - q.y0 > r.h) lo = d; else hi = d; } baseD = hi; break;
    } aimCam(baseD); const b = bounds(); offY = (b.y0 + b.y1) / 2 - (r.y + r.h / 2);
    cam.setViewOffset(w, h, 0, offY, w, h); cam.updateProjectionMatrix();
  }
  const pv = new V3();
  function screen(p){ pv.copy(p).project(cam); return { x: (pv.x + 1) / 2 * size.w, y: (1 - pv.y) / 2 * size.h }; }
  const ray = new T.Raycaster(), ground = new T.Plane(new V3(0, 1, 0), 0), hitP = new V3();
  function pick(x, y){ ray.setFromCamera({ x: x / size.w * 2 - 1, y: 1 - y / size.h * 2 }, cam); return ray.ray.intersectPlane(ground, hitP) ? cellAt(hitP.x, hitP.z) : -1; }

  // --- проигрывание хода ---
  let show = null;                 // { fight, items:[2], ev, res, tick, next, dead }
  function track(fight, items, res){ show = { fight, items, ev: res.events, res, tick: 0, next: 0, carry: fight.units.map(u => u.hasCase), hp: fight.units.map(u => u.hp), down: [false, false] }; clearPlan(); setCase(fight.map.caseAt); }
  function manAt(id, tick){                               // чистая функция такта
    const u = show.fight.units[id], pre = CFG.COST.move; let cell = u.cell, p = place(cell), walk = 0, phase = 0, yaw, aim = 0, toss = 0, moved = -99;
    for (const e of show.ev){
      if (e.u !== id) continue;
      if (e.k === 'move' || (e.k === 'block' && /Столкновение|Место занято|Путь перекрыт/.test(e.text))){
        const s = e.t - pre * VIEW.STEP_PART; if (tick < s) break;
        const a = place(e.from), b = place(e.to), k = Math.min(1, (tick - s) / (e.t - s)), ez = k * k * (3 - 2 * k); yaw = Math.atan2(b.x - a.x, b.z - a.z);
        if (e.k === 'move'){ p = a.clone().lerp(b, ez); if (k < 1){ walk = Math.sin(Math.PI * Math.min(1, k * 1.05)); phase = k * Math.PI * 2; } cell = e.to; moved = e.t; }
        else { const back = tick > e.t ? Math.min(1, (tick - e.t) / 3) : 0; p = a.clone().lerp(b, 0.42 * ez * (1 - back)); if (back < 1){ walk = 1 - back; phase = k * 6; } moved = e.t + 3; }
      }
    }
    for (const it of show.items[id]){
      const o = it.o; if (tick < it.start || (!CORE.isShot(o.k) && o.k !== 'nade')) continue; const end = it.start + it.cost, after = tick - end;
      if (after > 3) continue; const foe = 1 - id, t = o.lock === 'cell' || o.k === 'nade' ? place(o.cell) : manCell(foe, tick); yaw = Math.atan2(t.x - p.x, t.z - p.z);
      if (o.k === 'nade') toss = after < 0 ? Math.min(1, (tick - it.start) / it.cost * 1.4) : 0; else aim = Math.min(1, (tick - it.start) / 3) * (after > 0 ? 1 - after / 3 : 1);
    }
    return { x: p.x, z: p.z, walk, phase, yaw, aim, toss, cell };
  }
  function manCell(id, tick){ let p = place(show.fight.units[id].cell); for (const e of show.ev) if (e.u === id && e.k === 'move'){ const s = e.t - CFG.COST.move * VIEW.STEP_PART; if (tick < s) break; const k = Math.min(1, (tick - s) / (e.t - s)); p = place(e.from).lerp(place(e.to), k * k * (3 - 2 * k)); } return p; }
  const muz = new V3();
  // Событие ядра → картинка. Возвращает удар по времени: { stop } — задержка кадра в мс.
  function impact(e){
    const m = men[e.u]; let out = null;
    if (e.k === 'move'){ const p = place(e.to); puff(p.setY(0.08), { s: 0.25, to: 0.6, d: 0.35, a: 0.35, c: '#cbbfa6' }); }
    else if (e.k === 'shot'){
      m.kick = 1; m.muzzle.getWorldPosition(muz); const wall = show.ev.find(x => x.t === e.t && x.u === e.u && x.k === 'block'), hit = show.ev.find(x => x.t === e.t && x.u === e.u && x.k === 'hit');
      const t = hit ? men[hit.target].g.position.clone().setY(0.68) : place(e.to).setY(wall ? 0.45 : 0.12), d = t.clone().sub(muz).normalize(); if (wall) t.addScaledVector(d, -0.42);
      beam(muz, t, { w: e.text === 'aim' ? 0.075 : 0.05, d: e.text === 'aim' ? 0.24 : 0.15, c: '#ffe9a8' }); puff(muz.clone(), { glow: true, s: e.text === 'aim' ? 1.05 : 0.75, to: 0.3, d: 0.1 }); puff(muz.clone(), { s: 0.18, to: 0.6, d: 0.5, a: 0.4, c: '#e8e2d6', v: d.clone().multiplyScalar(0.5).setY(0.4) });
      const side = new V3(d.z, 0, -d.x); const b = bits[bitAt % N]; chips(muz.clone().addScaledVector(d, -0.45), 1, ['#ffcf3f'], { v: 0.4, s: 0.8, long: 2.2, dir: side.multiplyScalar(0.5), up: 1.2, life: 0.9 });
      if (wall){ chips(t, 14, ['#d8d0bf', '#a69c89', '#8d8372'], { v: 1.6, dir: d.clone().multiplyScalar(-0.5) }); puff(t, { s: 0.3, to: 0.95, d: 0.5, a: 0.6, c: '#d8cfbd' }); }
      else if (!hit){ chips(t.clone().setY(0.05), 7, ['#cbbfa6', '#8d8372'], { v: 0.9, up: 1.2 }); puff(t, { s: 0.2, to: 0.6, d: 0.4, a: 0.5, c: '#d8cfbd' }); }
      shake = Math.max(shake, e.text === 'aim' ? 0.05 : 0.03);
    }
    else if (e.k === 'hit'){
      const v = men[e.target], p = v.g.position.clone().setY(0.7), d = p.clone().sub(place(e.from)).setY(0); if (d.lengthSq() < 0.01) d.set(0, 0, 1); d.normalize(); v.flash = 1; v.lean = 1;
      chips(p, e.amount >= 35 ? 20 : 11, ['#ff5a3c', '#ffb12e', '#fff0c8', v.own ? PAL.me : PAL.foe], { v: 2, dir: d, s: 0.9 }); puff(p, { glow: true, s: 0.9, to: 0.4, d: 0.14 }); ring(p, { s: 0.8, d: 0.25, c: '#fff0c8' });
      shake = Math.max(shake, 0.04 + e.amount * 0.0016); out = { stop: e.amount >= 35 ? 90 : 45 }; show.hp[e.target] = Math.max(0, show.hp[e.target] - e.amount);
    }
    else if (e.k === 'blast'){
      const p = place(e.to); puff(p.clone().setY(0.4), { glow: true, s: 3.6, to: 1.2, d: 0.28 }); puff(p.clone().setY(0.3), { glow: true, s: 1.4, to: 3, d: 0.4, c: '#ffb060' }); ring(p, { s: 1.9, d: 0.42, c: '#fff0c8' }); ring(p, { s: 1.4, d: 0.6, c: '#ff9a3c' });
      for (let i = 0; i < 7; i++) puff(p.clone().add(new V3(R(-0.5, 0.5), R(0.2, 0.7), R(-0.5, 0.5))), { s: R(0.5, 0.9), to: R(1.4, 2.2), d: R(0.8, 1.6), a: 0.6, c: i % 2 ? '#6e665b' : '#a59b8b', v: new V3(R(-0.3, 0.3), R(0.4, 1), R(-0.3, 0.3)) });
      chips(p.clone().setY(0.2), 34, ['#5b5348', '#a69c89', '#d8d0bf', '#ff9a3c'], { v: 3.6, up: 2.1, s: 1.3, life: 1.2 }); scorch(p, 2.2); shake = Math.max(shake, VIEW.SHAKE); out = { stop: 110 };
    }
    else if (e.k === 'take'){ show.carry[e.u] = true; setCase(-1); const p = place(e.to); ring(p, { s: 1.1, d: 0.5, c: PAL.gold }); chips(p.setY(0.4), 14, [PAL.gold, '#fff3b8'], { v: 1.3, up: 1.5 }); }
    else if (e.k === 'block' && e.text === 'Столкновение'){ const p = place(e.from).lerp(place(e.to), 0.5).setY(0.6); puff(p, { s: 0.3, to: 0.8, d: 0.3, a: 0.7 }); shake = Math.max(shake, 0.05); }
    else if (e.k === 'down'){ show.down[e.target] = true; const p = men[e.target].g.position.clone(); if (show.carry[e.target]){ show.carry[e.target] = false; setCase(e.to); } puff(p.clone().setY(0.1), { s: 0.6, to: 1.7, d: 0.8, a: 0.5, c: '#cbbfa6' }); ring(p, { s: 1.7, d: 0.6, c: '#ffffff' }); out = { stop: 160, kill: true }; }
    return out;
  }
  // Граната в полёте: последние 9 тактов броска.
  function flyNade(tick){
    nade.visible = false; for (let id = 0; id < 2; id++) for (const it of show.items[id]){ if (it.o.k !== 'nade') continue; const end = it.start + it.cost, k = (tick - (end - 9)) / 9; if (k < 0 || k >= 1 || show.down[id] || !show.ev.some(e => e.k === 'nade' && e.u === id && e.t === end)) continue; const a = place(it.from, 0.9), b = place(it.o.cell, 0.1); nade.position.copy(a.lerp(b, k)); nade.position.y += Math.sin(Math.PI * k) * 1.5; nade.rotation.set(k * 14, k * 9, 0); nade.visible = true; }
  }
  // Луч прицеливания: тонкая линия, крепнет к моменту выстрела, упирается в стену там же, где пуля.
  const sightLines = []; function makeSights(){ for (let i = 0; i < 2; i++){ const m = new T.Mesh(new T.BoxGeometry(1, 1, 1), new T.MeshBasicMaterial({ color: i === 0 ? '#7ff5e6' : '#ff8a70', transparent: true, opacity: 0.6, depthWrite: false, toneMapped: false })); m.visible = false; scene.add(m); sightLines.push(m); } }
  function drawSights(tick){
    for (let id = 0; id < 2; id++){ const line = sightLines[id]; line.visible = false; line.material.color.set(id === me ? '#7ff5e6' : '#ff8a70'); if (!show || show.down[id]) continue;
      const it = show.items[id].find(x => CORE.isShot(x.o.k) && tick > x.start && tick < x.start + x.cost); if (!it) continue;
      const foe = 1 - id, cellOf = (q) => { let c = show.fight.units[q].cell; for (const e of show.ev) if (e.k === 'move' && e.u === q && e.t <= tick) c = e.to; return c; }, from = cellOf(id), to = it.o.lock === 'cell' ? it.o.cell : cellOf(foe), wall = CORE.firstCover(show.fight.map.cells, from, to, false, false);
      men[id].muzzle.getWorldPosition(muz); const t = it.o.lock === 'cell' ? place(to, 0.1) : manCell(foe, tick).setY(0.68); if (wall >= 0){ const w = place(wall, 0.6), d = w.clone().sub(muz); t.copy(muz).addScaledVector(d, Math.max(0, 1 - 0.45 / d.length())); }
      const d = t.clone().sub(muz), k = (tick - it.start) / it.cost; line.position.copy(muz).addScaledVector(d, 0.5); line.lookAt(t); const w = 0.012 + 0.022 * k; line.scale.set(w, w, d.length()); line.material.opacity = 0.25 + 0.6 * k; line.visible = true; }
  }

  // --- кадр ---
  let idleFight = null;
  function setFight(fight, viewer){
    const turned = viewer !== me; me = viewer; const fresh = !idleFight || idleFight.map.arena !== fight.map.arena || turned || !arenaGroup; idleFight = fight; show = null; if (fresh){ buildArena(fight); for (const m of marks) m.visible = false; }
    if (men.length === 0 || turned || !men[me] || !men[me].own){ for (const m of men){ scene.remove(m.g); scene.remove(m.ring); } men.length = 0; men[me] = makeMan(true); men[1 - me] = makeMan(false); }
    for (let id = 0; id < 2; id++){ men[id].down = 0; if (fresh){ const a = place(fight.units[id].cell), b = place(fight.units[1 - id].cell); men[id].yaw = Math.atan2(b.x - a.x, b.z - a.z); } }
    setCase(fight.map.caseAt); clearPlan();
  }
  function frame(now, dt, tick){
    clock = now / 1000; stepFx(dt); zoom += (zoomTo - zoom) * Math.min(1, dt * 4);
    if (show){ for (let id = 0; id < 2; id++){ const p = manAt(id, tick); if (show.down[id]){ p.down = true; p.walk = 0; } if (p.yaw === undefined){ const q = manCell(1 - id, tick); p.yaw = Math.atan2(q.x - p.x, q.z - p.z); } poseMan(men[id], p, dt); men[id].pack.visible = show.carry[id]; } flyNade(tick); drawSights(tick); }
    else if (idleFight){ for (let id = 0; id < 2; id++){ const u = idleFight.units[id], p = place(u.cell), q = place(idleFight.units[1 - id].cell); poseMan(men[id], { x: p.x, z: p.z, yaw: Math.atan2(q.x - p.x, q.z - p.z), aim: 0.15, down: !CORE.alive(u) }, dt); men[id].pack.visible = u.hasCase; } nade.visible = false; for (const s of sightLines) s.visible = false; }
    const C = root.case; if (C.g.visible){ C.box.position.y = 0.05 + Math.sin(clock * 2.4) * 0.035; C.box.rotation.y = Math.sin(clock * 0.9) * 0.3; C.pad.scale.setScalar(1 + Math.sin(clock * 3.1) * 0.06); }
    for (const x of root.exits || []) x.children[0].scale.setScalar(1 + Math.sin(clock * 2.6) * 0.03);
    if (plan.mark.count) plan.mark.material.opacity = 0.75 + Math.sin(clock * 6) * 0.25; if (plan.ghost.g.visible) plan.ghost.g.position.y = Math.sin(clock * 3) * 0.02;
    aimCam(baseD * zoom); if (focus){ cam.position.x += focus.x * (1 - zoom) * 2.2; cam.position.z += focus.z * (1 - zoom) * 1.6; }
    if (shake > 0.001 && !reduced){ cam.position.x += Math.sin(now * 0.071) * shake; cam.position.y += Math.sin(now * 0.093 + 2) * shake; }
    gl.render(scene, cam);
  }
  function init(canvas){
    gl = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' }); gl.outputColorSpace = T.SRGBColorSpace; gl.toneMapping = T.NeutralToneMapping; gl.toneMappingExposure = 1.06; gl.shadowMap.enabled = true; gl.shadowMap.type = T.PCFShadowMap;
    scene = new T.Scene(); scene.background = new T.Color(PAL.ground); cam = new T.PerspectiveCamera(VIEW.FOV, 0.5, 1, 160); reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    scene.add(new T.HemisphereLight('#e8f4ff', '#a8926a', 2.0)); sun = new T.DirectionalLight('#ffe9c4', 2.7); sun.position.set(-7.5, 12, 1.2); sun.castShadow = true; sun.shadow.mapSize.set(VIEW.SHADOW, VIEW.SHADOW); const S = sun.shadow.camera; S.left = -8; S.right = 8; S.top = 11; S.bottom = -11; S.near = 2; S.far = 34; sun.shadow.bias = -0.0012; sun.shadow.normalBias = 0.03; sun.shadow.radius = 3; scene.add(sun);
    materials(); makeCase(); effects(); makeSights(); makePlan();
  }
  return { init, layout, setFight, showPlan, clearPlan, hover, pick, screen, place, track, frame, impact, get men(){ return men; }, get show(){ return show; }, get info(){ return gl.info.render; },
    head: (id) => men[id] ? men[id].g.position.clone().setY(men[id].down ? 0.5 : 1.7) : new V3(), chest: (id) => men[id].g.position.clone().setY(0.6),
    zoomTo(z, p){ zoomTo = z; if (p !== undefined) focus = p; }, warm(){ gl.compile(scene, cam); }, shaking: () => shake };
})();
