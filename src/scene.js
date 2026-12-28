// Сцена: летняя автостанция на three.js. Знает, как показать бой, но не знает правил: положение бойцов
// на любом такте — чистая функция журнала событий ядра, поэтому повтор и перемотка бесплатны.
const VIEW = {
  FOV: 24,                // угол камеры: узкий, поле почти без искажений
  TURN: 30,               // поле повёрнуто к зрителю углом, градусы: ты слева внизу, соперник справа вверху
  PITCH_MAX: 52, PITCH_MIN: 42,   // наклон камеры: видны бок и высота стен; на низком экране камера ложится ещё
  DEEP: 1.2,              // поле растянуто в глубину: наклон его сжимает, и на экране гекс снова ровный, а стена меньше закрывает клетку за собой
  ROW: 0.866,             // шаг рядов
  WALL_H: 0.84, LOW_H: 0.3,
  MAN: 1.42,              // рост фигуры относительно гекса
  SHAKE: 0.16,            // сила тряски на взрыве
  SHADOW: 1024,
};
// Правило цвета: насыщенные цвета только у бойцов и плана. Стена — тёмная сине-серая и высокая, клумба — зелёная и низкая, пол — светлый.
const PAL = {
  me: '#12b8a6', meDark: '#0b7a70', foe: '#f0402c', foeDark: '#a82417', gold: '#ffb81f', ink: '#141d21',
  floor: '#d9d3c5', grout: '#a29a8a', rim: '#19242a', ground: '#3f524b', groundA: '#4b6152', groundB: '#34463f', slab: '#5b6a68',
  wall: '#668294', wallTop: '#b4c8d2', wallIn: '#4f6473', wallDark: '#2f3f49', wallTile: '#3c4d57', bus: '#4f86ad', busTop: '#9dbccd', glass: '#1c2b34', low: '#c4bba7', lowTile: '#8a9b66', leaf: '#5f9440', leafB: '#7db250',
  skin: '#e8b48c', gear: '#3c4448', cloth: '#6d6a54',
};

const SCENE = (() => {
  const T = window.THREE, V3 = T.Vector3;
  let gl, scene, cam, sun, arenaGroup = null, me = 0, rect = { x: 0, y: 0, w: 390, h: 500 }, size = { w: 390, h: 844 }, dpr = 1;
  let shake = 0, zoom = 1, zoomTo = 1, focus = null, clock = 0, reduced = false;
  const men = [], root = {};

  // --- координаты: клетка → место на полу. Поле повёрнуто на TURN и растянуто в глубину; гость видит его ещё и с другой стороны ---
  const sideOf = () => (me === 1 ? -1 : 1), turnY = () => -VIEW.TURN * Math.PI / 180;
  const gridAt = (c) => [CORE.hx(c) / 2 - 4, (CORE.rowOf(c) - 6) * VIEW.ROW];
  function place(c, y){ const s = sideOf(), [gx, gz] = gridAt(c), a = -turnY(), cs = Math.cos(a) * s, sn = Math.sin(a) * s; return new V3(gx * cs - gz * sn, y || 0, (gx * sn + gz * cs) * VIEW.DEEP); }
  const gridMatrix = () => new T.Matrix4().makeScale(1, 1, VIEW.DEEP).multiply(new T.Matrix4().makeRotationY(turnY() + (sideOf() < 0 ? Math.PI : 0)));
  const hexGeo = (r, r0) => { const g = r0 ? new T.RingGeometry(r0, r, 6, 1, Math.PI / 6) : new T.CircleGeometry(r, 6, Math.PI / 6); return g.rotateX(-Math.PI / 2).rotateY(turnY()).scale(1, 1, VIEW.DEEP); };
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
  function build(parts, ao, world){
    const pos = [], nor = [], col = [], m = new T.Matrix4(), q = new T.Quaternion(), e = new T.Euler(), c = new T.Color(), v = new V3(), n = new V3(), nm = new T.Matrix3();
    for (const p of parts){
      const s = p.s || [1, 1, 1], src = p.g === 'chip' ? chamfer(s[0], s[1], s[2], p.b || 0.03) : prim(p.g);
      e.set(...(p.r || [0, 0, 0])); q.setFromEuler(e);
      m.compose(new V3(...(p.p || [0, 0, 0])), q, p.g === 'chip' ? new V3(1, 1, 1) : new V3(...s)); if (world) m.premultiply(world); nm.getNormalMatrix(m); c.set(p.c);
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
  function hexPath(g, x, y, r, k){ g.beginPath(); for (let i = 0; i < 6; i++){ const a = Math.PI / 3 * i + Math.PI / 6 - turnY(); g[i ? 'lineTo' : 'moveTo'](x + r * Math.cos(a), y + r * Math.sin(a) * (k || 1)); } g.closePath(); }
  function drawLand(g, w, h, fight, rnd){
    const P = LAND.px, X = (x) => (x + LAND.w / 2) * P, Z = (z) => (z + LAND.h / 2) * P, R = 0.5774 * P, tone = new T.Color();
    g.fillStyle = PAL.ground; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 150; i++){ const x = rnd() * w, y = rnd() * h, r = 40 + rnd() * 150, f = g.createRadialGradient(x, y, 0, x, y, r); f.addColorStop(0, rnd() < 0.5 ? PAL.groundA : PAL.groundB); f.addColorStop(1, 'rgba(0,0,0,0)'); g.globalAlpha = 0.5; g.fillStyle = f; g.fillRect(x - r, y - r, 2 * r, 2 * r); } g.globalAlpha = 1;
    // асфальтовый двор вокруг поля и разметка: линии идут вдоль повёрнутой арены
    g.save(); g.translate(w / 2, h / 2); g.scale(1, VIEW.DEEP); g.rotate(-turnY()); const U = P; g.fillStyle = PAL.slab; g.beginPath(); g.roundRect(-5.3 * U, -6.7 * U, 10.6 * U, 13.4 * U, 0.7 * U); g.fill(); g.strokeStyle = '#7d8c88'; g.lineWidth = 0.13 * U; g.stroke();
    g.strokeStyle = 'rgba(20,30,34,.22)'; g.lineWidth = 3; for (let y = -5.36; y < 6.6; y += 1.34){ g.beginPath(); g.moveTo(-5.2 * U, y * U); g.lineTo(5.2 * U, y * U); g.stroke(); } for (const x of [-2.65, 0, 2.65]){ g.beginPath(); g.moveTo(x * U, -6.6 * U); g.lineTo(x * U, 6.6 * U); g.stroke(); }
    g.strokeStyle = 'rgba(240,226,180,.5)'; g.lineWidth = 0.09 * U; g.setLineDash([0.6 * U, 0.45 * U]); for (const x of [-4.75, 4.75]){ g.beginPath(); g.moveTo(x * U, -6.2 * U); g.lineTo(x * U, 6.2 * U); g.stroke(); } g.restore();
    const cells = []; for (let c = 0; c < CORE.W * CORE.H; c++) if (!CORE.isVoid(c)) cells.push([c, X(place(c).x), Z(place(c).z)]);
    for (const [k, c] of [[1.3, PAL.rim], [1.1, PAL.grout]]) for (const q of cells){ hexPath(g, q[1], q[2], R * k, VIEW.DEEP); g.fillStyle = c; g.fill(); }
    for (const [c, x, y] of cells){
      const t = fight.map.cells[c]; tone.set(t === CORE.WALL ? PAL.wallTile : t === CORE.LOW ? PAL.lowTile : PAL.floor).multiplyScalar(1 + (rnd() - 0.5) * 0.05);
      hexPath(g, x, y, R * 0.955, VIEW.DEEP); g.fillStyle = tone.getStyle(); g.fill();
      if (t === CORE.FLOOR){ hexPath(g, x, y - 1, R * 0.9, VIEW.DEEP); g.strokeStyle = 'rgba(255,255,255,.4)'; g.lineWidth = 2.5; g.stroke(); }
    }
  }

  // --- предметы: стены закрывают огонь (высокие), низкие блоки видны насквозь ---
  const HEX = 1.07;                                    // предмет занимает клетку целиком: видно, что она закрыта
  const PROP = {
    // стены: выше пояса бойца, светлый верх и тёмный бок — объём виден сразу
    wall: () => [
      ...[[0.14, 0], [0.42, -0.03], [0.7, 0]].map(([y, d]) => ({ g: 'hex', s: [HEX + d, 0.25, HEX + d], p: [0, y, 0], c: PAL.wall })), ...[0.28, 0.56].map(y => ({ g: 'hex', s: [HEX - 0.09, 0.05, HEX - 0.09], p: [0, y, 0], c: PAL.wallDark })),
      { g: 'cap', s: [HEX + 0.02, 0.07, HEX + 0.02], p: [0, 0.86, 0], c: PAL.wallTop }, { g: 'hex', s: [0.7, 0.02, 0.7], p: [0, 0.896, 0], c: PAL.wallIn }],
    bus: () => [
      ...[-0.62, 0.62].flatMap(x => [0.44, -0.44].map(z => ({ g: 'cyl', s: [0.32, 0.1, 0.32], p: [x, 0.16, z], r: [Math.PI / 2, 0, 0], c: '#1b2226' }))), { g: 'box', s: [1.8, 0.12, 0.8], p: [0, 0.12, 0], c: PAL.wallDark },
      { g: 'chip', s: [1.94, 0.4, 0.96], p: [0, 0.36, 0], c: PAL.bus, b: 0.06 }, { g: 'chip', s: [1.86, 0.32, 0.9], p: [0, 0.66, 0], c: PAL.glass, b: 0.05 }, { g: 'chip', s: [1.92, 0.1, 0.96], p: [0, 0.85, 0], c: PAL.busTop, b: 0.04 },
      ...[-0.93, -0.47, 0, 0.47, 0.93].map(x => ({ g: 'box', s: [0.07, 0.3, 0.92], p: [x * 0.98, 0.66, 0], c: PAL.bus })), { g: 'box', s: [1.95, 0.06, 0.975], p: [0, 0.4, 0], c: PAL.busTop }, ...[-0.5, 0.5].map(x => ({ g: 'chip', s: [0.4, 0.07, 0.4], p: [x, 0.92, 0], c: PAL.bus, b: 0.02 })),
      ...[-0.8, 0.8].map(x => ({ g: 'box', s: [0.14, 0.08, 0.02], p: [x, 0.27, 0.485], c: '#ffe9a8' }))],
    box: () => [
      { g: 'chip', s: [1.92, 0.76, 0.98], p: [0, 0.4, 0], c: PAL.wall, b: 0.03 }, { g: 'chip', s: [1.95, 0.08, 1.0], p: [0, 0.82, 0], c: PAL.wallTop, b: 0.02 }, { g: 'box', s: [1.95, 0.08, 1.0], p: [0, 0.05, 0], c: PAL.wallDark }, { g: 'box', s: [1.8, 0.02, 0.86], p: [0, 0.865, 0], c: PAL.wallIn }, ...[-0.6, -0.2, 0.2, 0.6].map(x => ({ g: 'box', s: [0.06, 0.03, 0.86], p: [x, 0.875, 0], c: PAL.wallTop })),
      ...[-0.8, -0.6, -0.4, -0.2, 0, 0.2, 0.4, 0.6, 0.8].map(x => ({ g: 'box', s: [0.08, 0.6, 0.03], p: [x, 0.43, 0.495], c: PAL.wallDark }))],
    bench: () => [{ g: 'chip', s: [0.34, 0.07, 1.5], p: [0, 0.27, 0], c: '#8b6a45', b: 0.02 }, ...[-0.55, 0.55].map(z => ({ g: 'box', s: [0.28, 0.26, 0.1], p: [0, 0.13, z], c: '#4b555a' }))],
    lamp: () => [{ g: 'cyl', s: [0.3, 0.12, 0.3], p: [0, 0.06, 0], c: '#4b555a' }, { g: 'cyl', s: [0.09, 1.5, 0.09], p: [0, 0.8, 0], c: '#3c464b' }, { g: 'ball', s: [0.3, 0.26, 0.3], p: [0, 1.6, 0], c: '#fff0c4' }],
    // клумба: низкая и зелёная — не пройти, но пули летят поверх
    bed: (r) => [{ g: 'cap', s: [HEX, 0.2, HEX], p: [0, 0.1, 0], c: PAL.low }, { g: 'hex', s: [0.8, 0.03, 0.8], p: [0, 0.2, 0], c: '#54452f' },
      ...[0, 1, 2, 3, 4, 5].map(i => ({ g: 'ball', s: [0.36, 0.2, 0.36], p: [Math.cos(i * 1.047 + r) * 0.23, 0.24, Math.sin(i * 1.047 + r) * 0.28], c: i % 2 ? PAL.leaf : PAL.leafB })), { g: 'ball', s: [0.38, 0.26, 0.38], p: [0, 0.27, 0], c: PAL.leaf },
      ...[0.4, 2.3, 4.4].map(a => ({ g: 'ball', s: [0.09, 0.07, 0.09], p: [Math.cos(a + r * 5) * 0.2, 0.36, Math.sin(a + r * 5) * 0.2], c: '#f4efe2' }))],
  };
  function tree(x, z, k, c){ return [{ g: 'cyl', s: [0.16 * k, 1.0 * k, 0.16 * k], p: [x, 0.5 * k, z], c: '#4d4034' }, { g: 'ball', s: [1.25 * k, 1.1 * k, 1.25 * k], p: [x, 1.35 * k, z], c }, { g: 'ball', s: [0.9 * k, 0.85 * k, 0.9 * k], p: [x + 0.3 * k, 1.85 * k, z - 0.1], c: '#55734a' }, { g: 'ball', s: [0.7 * k, 0.6 * k, 0.7 * k], p: [x - 0.42 * k, 1.15 * k, z + 0.25 * k], c: '#37503a' }]; }
  const shift = (parts, x, z) => parts.map(p => ({ ...p, p: [p.p[0] + x, p.p[1], p.p[2] + z] }));
  function buildArena(fight){
    if (arenaGroup){ scene.remove(arenaGroup); arenaGroup.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material && o.material.map) o.material.map.dispose(); }); }
    arenaGroup = new T.Group(); scene.add(arenaGroup);
    const rnd = CORE.mulberry32(77 + fight.map.arena * 13), parts = [], solid = [], cells = fight.map.cells, used = new Set();
    const land = new T.Mesh(new T.PlaneGeometry(LAND.w, LAND.h), new T.MeshLambertMaterial({ map: canvasTex(LAND.w * LAND.px, LAND.h * LAND.px, (g, w, h) => drawLand(g, w, h, fight, rnd)) }));
    land.rotation.x = -Math.PI / 2; land.receiveShadow = true; arenaGroup.add(land);
    for (let c = 0; c < CORE.W * CORE.H; c++){
      if (CORE.isVoid(c) || used.has(c)) continue; const t = cells[c], [x, z] = gridAt(c), r = rnd();
      if (t === CORE.WALL){
        if (CORE.colOf(c) + 1 < CORE.W && !CORE.isVoid(c + 1) && cells[c + 1] === CORE.WALL){ used.add(c + 1); solid.push(...shift(((CORE.rowOf(c) + fight.map.arena) & 1) ? PROP.bus() : PROP.box(), x + 0.5, z)); }
        else solid.push(...shift(PROP.wall(), x, z));
      } else if (t === CORE.LOW) solid.push(...shift(PROP.bed(r), x, z));
    }
    // окружение: приглушённые деревья за двором, у срезанных углов — скамьи и фонари вдоль поля
    for (const [x, z, k] of [[-5.4, -4.4, 1.25], [-4.4, -8.2, 1.3], [-6.3, -7.0, 1.2], [6.4, -9.4, 1.3], [5.6, 5.2, 1.25], [4.5, 8.6, 1.3], [6.4, 7.6, 1.1], [-6.0, 9.4, 1.2]]) parts.push(...tree(x, z, k, rnd() < 0.5 ? '#4c6a45' : '#42603f'));
    for (const [x, z] of [[-4.1, 3.6], [4.1, -3.6]]) solid.push(...shift(PROP.bench(), x, z)); for (const [x, z] of [[-4.0, 1.2], [4.0, -1.2], [-3.3, 5.0], [3.3, -5.0]]) solid.push(...shift(PROP.lamp(), x, z));
    for (const geo of [build(parts, 0.55), build(solid, 0.55, gridMatrix())]){ const m = new T.Mesh(geo, mat.prop); m.castShadow = m.receiveShadow = true; arenaGroup.add(m); } arenaGroup.add(new T.Mesh(hull(build(solid, 0, gridMatrix()), 0.022), mat.ink));
  }

  // --- бойцы ---
  // Свой — бирюзовая куртка, кепка и рюкзак; чужой — красная куртка, капюшон и противогаз. Различаются и без цвета.
  function makeMan(own){
    const A = own ? PAL.me : PAL.foe, D = own ? PAL.meDark : PAL.foeDark, G = PAL.gear, g = new T.Group(), body = new T.Group(); g.add(body);
    const add = (parent, parts, x, y, z) => { const geo = build(parts), h = new T.Group(), m = new T.Mesh(geo, new T.MeshLambertMaterial({ vertexColors: true, emissive: '#000000' })), o = new T.Mesh(hull(geo, 0.016), mat.ink); m.castShadow = true; m.renderOrder = o.renderOrder = 2; const back = new T.Mesh(geo, own ? mat.xme : mat.xfoe); back.renderOrder = 1; h.add(m, o, back); h.position.set(x || 0, y || 0, z || 0); parent.add(h); h.userData.mesh = m; return h; };
    // Нога из бедра и голени: бег сгибает колени, прицел ставит на одно колено.
    const leg = (s) => { const hip = add(body, [{ g: 'chip', s: [0.16, 0.25, 0.18], p: [0, -0.1, 0], c: PAL.cloth, b: 0.03 }], s * 0.1, 0.44, 0), knee = add(hip, [{ g: 'chip', s: [0.14, 0.2, 0.16], p: [0, -0.08, 0], c: PAL.cloth, b: 0.03 }, { g: 'chip', s: [0.15, 0.07, 0.17], p: [0, 0, 0.015], c: G, b: 0.02 }, { g: 'chip', s: [0.16, 0.13, 0.26], p: [0, -0.17, 0.03], c: '#40352b', b: 0.04 }], 0, -0.21, 0); return { hip, knee }; };
    const torso = add(body, [{ g: 'chip', s: [0.4, 0.38, 0.27], p: [0, 0.19, 0], c: A, b: 0.06 }, { g: 'chip', s: [0.42, 0.08, 0.29], p: [0, 0.02, 0], c: '#40352b', b: 0.02 }, { g: 'chip', s: [0.34, 0.24, 0.08], p: [0, 0.2, 0.13], c: G, b: 0.025 }, ...[-0.1, 0, 0.1].map(x => ({ g: 'chip', s: [0.08, 0.11, 0.06], p: [x, 0.13, 0.18], c: '#59645e', b: 0.015 })),
      ...(own ? [{ g: 'chip', s: [0.32, 0.34, 0.17], p: [0, 0.22, -0.2], c: '#d9a441', b: 0.05 }, { g: 'chip', s: [0.34, 0.1, 0.12], p: [0, 0.43, -0.19], c: '#8c6a2c', b: 0.04 }] : [{ g: 'cyl', s: [0.13, 0.36, 0.13], p: [-0.09, 0.2, -0.19], c: '#5f6b66' }, { g: 'cyl', s: [0.13, 0.36, 0.13], p: [0.09, 0.2, -0.19], c: '#5f6b66' }])], 0, 0.44, 0);
    const head = add(torso, own ? [{ g: 'ball', s: [0.32, 0.31, 0.31], p: [0, 0.13, 0], c: PAL.skin }, { g: 'chip', s: [0.35, 0.13, 0.35], p: [0, 0.25, -0.01], c: A, b: 0.05 }, { g: 'chip', s: [0.3, 0.035, 0.18], p: [0, 0.2, 0.22], c: D, b: 0.012 }, { g: 'box', s: [0.035, 0.05, 0.02], p: [-0.065, 0.12, 0.152], c: '#20262a' }, { g: 'box', s: [0.035, 0.05, 0.02], p: [0.065, 0.12, 0.152], c: '#20262a' }, { g: 'chip', s: [0.34, 0.05, 0.05], p: [0, 0.14, -0.12], c: G, b: 0.015 }]
      : [{ g: 'ball', s: [0.38, 0.37, 0.37], p: [0, 0.15, -0.02], c: A }, { g: 'chip', s: [0.1, 0.05, 0.34], p: [0, 0.325, -0.03], c: D, b: 0.015 }, { g: 'chip', s: [0.27, 0.24, 0.1], p: [0, 0.12, 0.13], c: '#2f3638', b: 0.04 }, { g: 'cyl', s: [0.11, 0.04, 0.11], p: [-0.07, 0.17, 0.185], r: [Math.PI / 2, 0, 0], c: '#ffd257' }, { g: 'cyl', s: [0.11, 0.04, 0.11], p: [0.07, 0.17, 0.185], r: [Math.PI / 2, 0, 0], c: '#ffd257' }, { g: 'cyl', s: [0.12, 0.13, 0.12], p: [0, 0.04, 0.2], r: [Math.PI / 2, 0, 0], c: '#6f7a74' }], 0, 0.38, 0);
    const arms = new T.Group(); arms.position.set(0, 0.29, 0.02); torso.add(arms);
    add(arms, [{ g: 'chip', s: [0.12, 0.12, 0.3], p: [0.21, -0.04, 0.08], r: [0, -0.3, 0], c: A, b: 0.03 }, { g: 'chip', s: [0.11, 0.11, 0.12], p: [0.13, -0.05, 0.24], c: '#40352b', b: 0.03 }]);
    const left = add(torso, [{ g: 'chip', s: [0.12, 0.12, 0.3], p: [0, -0.03, 0.1], r: [0, 0.35, 0], c: A, b: 0.03 }, { g: 'chip', s: [0.11, 0.11, 0.12], p: [0.09, -0.03, 0.29], c: '#40352b', b: 0.03 }], -0.2, 0.29, 0.02);
    const held = new T.Mesh(build([{ g: 'ball', s: [0.17, 0.2, 0.17], p: [0, 0, 0], c: '#4d6b3a' }, { g: 'box', s: [0.05, 0.08, 0.05], p: [0, 0.12, 0], c: '#c9c1b1' }]), mat.prop); held.position.set(0.09, -0.03, 0.4); held.visible = false; held.renderOrder = 2; left.add(held);
    const gun = add(arms, [{ g: 'chip', s: [0.07, 0.1, 0.42], p: [0, 0, 0.14], c: '#30363a', b: 0.015 }, { g: 'box', s: [0.036, 0.036, 0.3], p: [0, 0.02, 0.48], c: '#22272a' }, { g: 'chip', s: [0.06, 0.12, 0.2], p: [0, -0.03, -0.14], c: '#a0622f', b: 0.02 }, { g: 'chip', s: [0.05, 0.17, 0.08], p: [0, -0.12, 0.14], r: [0.25, 0, 0], c: '#23282b', b: 0.012 }, { g: 'chip', s: [0.05, 0.05, 0.13], p: [0, 0.075, 0.12], c: '#4c555a', b: 0.012 }, { g: 'chip', s: [0.075, 0.05, 0.14], p: [0, 0.01, 0.34], c: '#a0622f', b: 0.015 }], 0.05, 0.03, 0.16);
    const muzzle = new T.Object3D(); muzzle.position.set(0, 0.02, 0.66); gun.add(muzzle);
    g.scale.setScalar(VIEW.MAN);
    const ring = new T.Group(), flat = (geo, c, o, y) => { const m = new T.Mesh(geo, new T.MeshBasicMaterial({ color: c, transparent: true, opacity: o, depthWrite: false, toneMapped: false })); m.position.y = y; m.renderOrder = 4; ring.add(m); };
    flat(hexGeo(0.54), A, 0.85, 0); flat(hexGeo(0.55, 0.47), '#ffffff', 1, 0.004); scene.add(ring);
    scene.add(g);
    const meshes = []; g.traverse(o => { if (o.isMesh && o.material.emissive && o.material !== mat.prop) meshes.push(o.material); });
    return { g, body, torso, head, arms, left, held, gun, muzzle, legs: [leg(-1), leg(1)], ring, meshes, own, kick: 0, flash: 0, yaw: 0, down: 0, lean: 0, push: new V3(0, 0, -1), aim: 0, kneel: 0, hipfire: 0, off: new V3() };
  }
  // Поза на текущем кадре. p: место, поворот, бег (walk, phase), прицел (aim и чем стреляет), бросок (toss 0…1 замах, 1…2 рывок), падение.
  const axis = new V3(), tilt = new T.Quaternion(), near = (a, b, dt, v) => a + (b - a) * Math.min(1, dt * v);
  function poseMan(m, p, dt){
    m.off.multiplyScalar(Math.max(0, 1 - dt * 14)); m.g.position.set(p.x + m.off.x, p.y || 0, p.z + m.off.z);
    if (p.yaw !== undefined){ let d = p.yaw - m.yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); m.yaw += d * Math.min(1, dt * 15); } m.g.rotation.y = m.yaw;
    m.kick = Math.max(0, m.kick - dt * 6.5); m.flash = Math.max(0, m.flash - dt * 5); m.lean = Math.max(0, m.lean - dt * 3.4);
    const w = p.walk || 0, ph = p.phase || 0, toss = p.toss || 0, how = p.how;
    m.aim = near(m.aim, w > 0.1 ? 0 : p.aim || 0, dt, 14); m.kneel = near(m.kneel, how === 'aim' && w < 0.1 ? p.aim || 0 : 0, dt, 12); m.hipfire = near(m.hipfire, how === 'quick' ? 1 : 0, dt, 14);
    const a = m.aim, kn = m.kneel, still = 1 - w, breathe = Math.sin(clock * 2.2 + (m.own ? 0 : 1.7)) * 0.012 * still, brace = still * (1 - kn) * Math.max(a, toss > 0 ? 1 : 0.35), kick = m.kick * m.kick;
    // ноги: бег, упор стоя, колено
    const L = m.legs, sw = Math.sin(ph), run = (i, s) => { L[i].hip.rotation.x = -sw * s * 0.95 * w + (i ? 0.34 : -0.4) * brace + (i ? 0.12 : -1.5) * kn; L[i].knee.rotation.x = Math.max(0, Math.cos(ph) * -s) * 1.35 * w + 0.22 * w + (i ? 0.1 : 0.3) * brace + (i ? 1.42 : 1.5) * kn; L[i].hip.rotation.z = (i ? 1 : -1) * 0.1 * brace; };
    run(0, 1); run(1, -1);
    m.body.position.set(0, Math.abs(Math.cos(ph)) * 0.085 * w + breathe - 0.2 * kn - 0.035 * brace, 0);
    // корпус: наклон в бег, отдача, замах
    const wind = toss <= 1 ? toss : 1 - (toss - 1) * 2.2;
    m.torso.rotation.set(0.3 * w + 0.07 * a * (1 - kn) - 0.12 * kick + 0.2 * (toss > 1 ? toss - 1 : -toss * 0.6), sw * 0.16 * w + 0.2 * a - 0.75 * (toss ? wind : 0), 0);
    m.arms.rotation.set((1 - a) * (0.62 - 0.3 * w) - kick * 0.3 + 0.35 * (toss ? 1 : 0), 0.45 * w, 0); m.arms.position.set(0, 0.29 + a * 0.06 - 0.13 * m.hipfire * a + sw * 0.02 * w, 0.02 - kick * 0.13);
    if (toss){ m.left.rotation.set(toss <= 1 ? -0.4 - 2.3 * toss : -2.7 + 2.9 * Math.min(1, (toss - 1) * 1.6), toss <= 1 ? 0 : 0.35, 0); m.left.position.set(-0.2, 0.31, 0.02); } else { m.left.rotation.copy(m.arms.rotation); m.left.position.copy(m.arms.position); m.left.position.x -= 0.2; }
    m.held.visible = toss > 0 && toss < 1.35;
    m.head.rotation.set(-0.16 * w - 0.05 * a, -0.14 * a - sw * 0.1 * w + 0.6 * (toss ? wind : 0), 0.12 * a * (1 - m.hipfire));
    // удар и падение: корпус уходит туда, куда толкнула пуля
    m.down = p.down ? Math.min(1, m.down + dt * 2.1) : 0; const f = m.down, fall = f < 0.72 ? (f / 0.72) ** 2 : 1 - Math.sin((f - 0.72) / 0.28 * Math.PI) * 0.07;
    const c = Math.cos(m.yaw), n = Math.sin(m.yaw), lx = m.push.x * c - m.push.z * n, lz = m.push.x * n + m.push.z * c; axis.set(lz, 0, -lx).normalize(); m.body.quaternion.copy(tilt.setFromAxisAngle(axis, fall * 1.5 + (1 - f) * 0.42 * m.lean * m.lean));
    if (f){ m.body.position.y += fall * 0.12; m.arms.rotation.x -= fall * 0.8; m.left.rotation.x -= fall * 1.6; L[0].knee.rotation.x += fall * 0.7; L[0].hip.rotation.x -= fall * 0.5; } if (m.lean) m.g.position.addScaledVector(m.push, 0.16 * m.lean * (1 - f));
    for (const x of m.meshes) x.emissive.setRGB(m.flash * 0.95, m.flash * 0.8, m.flash * 0.7);
    m.ring.position.set(p.x + m.off.x, 0.03, p.z + m.off.z); m.ring.visible = !p.down; m.ring.scale.setScalar(1 + Math.sin(clock * 3) * 0.02);
  }

  // --- эффекты ---
  const N = 260, bits = []; let bitMesh, glowTex, softTex, lamp; const soft = [], beams = [], rings = [], marks = []; let nade = null;
  const dummy = new T.Object3D(), tint = new T.Color();
  function effects(){
    lamp = new T.PointLight('#ffd49a', 0, 6, 1.4); lamp.userData.k = 0; scene.add(lamp);
    bitMesh = new T.InstancedMesh(new T.BoxGeometry(1, 1, 1), new T.MeshLambertMaterial({}), N); bitMesh.frustumCulled = false; bitMesh.castShadow = false;
    for (let i = 0; i < N; i++){ bits.push({ life: 0 }); dummy.scale.setScalar(0); dummy.updateMatrix(); bitMesh.setMatrixAt(i, dummy.matrix); bitMesh.setColorAt(i, tint.set('#fff')); } scene.add(bitMesh);
    const radial = (stops) => canvasTex(64, 64, (g) => { const f = g.createRadialGradient(32, 32, 0, 32, 32, 32); stops.forEach(([a, c]) => f.addColorStop(a, c)); g.fillStyle = f; g.fillRect(0, 0, 64, 64); });
    glowTex = radial([[0, 'rgba(255,255,255,1)'], [0.25, 'rgba(255,220,130,.9)'], [1, 'rgba(255,130,20,0)']]); softTex = radial([[0, 'rgba(255,255,255,.85)'], [0.6, 'rgba(255,255,255,.35)'], [1, 'rgba(255,255,255,0)']]);
    for (let i = 0; i < 46; i++){ const s = new T.Sprite(new T.SpriteMaterial({ map: i < 16 ? glowTex : softTex, transparent: true, depthWrite: false, blending: i < 16 ? T.AdditiveBlending : T.NormalBlending, toneMapped: false })); s.visible = false; s.userData = { life: 0, glow: i < 16 }; scene.add(s); soft.push(s); }
    for (let i = 0; i < 10; i++){ const m = new T.Mesh(new T.BoxGeometry(1, 1, 1), mat.glow.clone()); m.visible = false; m.userData = { life: 0 }; scene.add(m); beams.push(m); }
    for (let i = 0; i < 6; i++){ const m = new T.Mesh(new T.RingGeometry(0.82, 1, 40), mat.glow.clone()); m.rotation.x = -Math.PI / 2; m.visible = false; m.userData = { life: 0 }; scene.add(m); rings.push(m); }
    for (let i = 0; i < 10; i++){ const m = new T.Mesh(new T.PlaneGeometry(1, 1), new T.MeshBasicMaterial({ map: softTex, color: '#1c1712', transparent: true, depthWrite: false, opacity: 0.6 })); m.rotation.x = -Math.PI / 2; m.visible = false; scene.add(m); marks.push(m); }
    nade = new T.Mesh(build([{ g: 'ball', s: [0.16, 0.19, 0.16], p: [0, 0, 0], c: '#4d6b3a' }, { g: 'box', s: [0.05, 0.08, 0.05], p: [0, 0.11, 0], c: '#c9c1b1' }]), mat.prop); nade.visible = false; nade.castShadow = true; nade.renderOrder = 2; scene.add(nade);
  }
  let seedFx = CORE.mulberry32(3); const R = (a, b) => a + (b - a) * seedFx();
  let bitAt = 0, markAt = 0;
  function chips(p, n, colors, o){ o = o || {}; if (reduced) n = Math.ceil(n / 3); for (let i = 0; i < n; i++){ const b = bits[bitAt++ % N], a = R(0, 6.28), v = R(0.4, 1) * (o.v || 2.4); b.life = b.max = R(0.45, 1) * (o.life || 0.8); b.p = p.clone(); b.v = new V3(Math.cos(a) * v + (o.dir ? o.dir.x * 2.2 : 0), R(0.8, 2.4) * (o.up || 1), Math.sin(a) * v + (o.dir ? o.dir.z * 2.2 : 0)); b.s = R(0.03, 0.09) * (o.s || 1); b.r = R(-9, 9); b.c = colors[Math.floor(R(0, colors.length - 0.01))]; b.long = o.long || 1; bitMesh.setColorAt((bitAt - 1) % N, tint.set(b.c)); } bitMesh.instanceColor.needsUpdate = true; }
  function puff(p, o){ const s = soft.find(x => x.userData.life <= 0 && x.userData.glow === !!o.glow); if (!s) return; const u = s.userData; u.life = u.max = o.d; u.a = o.a === undefined ? 1 : o.a; u.s0 = o.s; u.s1 = o.to || o.s; u.v = o.v || null; s.material.color.set(o.c || '#ffffff'); s.position.copy(p); s.material.rotation = R(0, 6); s.visible = true; s.material.opacity = u.a; s.scale.setScalar(o.s); }
  function beam(a, b, o){ const m = beams.find(x => x.userData.life <= 0); if (!m) return; m.userData = { life: o.d, max: o.d, w: o.w, a: a.clone(), b: b.clone(), o: o.o || 1 }; m.material.color.set(o.c); m.position.copy(a); m.lookAt(b); m.scale.set(o.w, o.w, 0.01); m.visible = true; }
  function flare(p, power, c){ lamp.position.copy(p); lamp.userData.k = power; lamp.color.set(c || '#ffd49a'); }
  function ring(p, o){ const m = rings.find(x => x.userData.life <= 0); if (!m) return; m.position.set(p.x, 0.05, p.z); m.userData = { life: o.d, max: o.d, s: o.s }; m.material.color.set(o.c); m.visible = true; }
  function scorch(p, s){ const m = marks[markAt++ % marks.length]; m.position.set(p.x, 0.014 + (markAt % 10) * 0.0006, p.z); m.scale.setScalar(s); m.rotation.z = R(0, 6); m.visible = true; }
  function stepFx(dt){
    for (let i = 0; i < N; i++){ const b = bits[i]; if (b.life <= 0) continue; b.life -= dt; b.v.y -= 9.5 * dt; b.p.addScaledVector(b.v, dt); if (b.p.y < 0.03){ b.p.y = 0.03; b.v.y *= -0.35; b.v.x *= 0.6; b.v.z *= 0.6; } dummy.position.copy(b.p); dummy.rotation.set(b.r * b.life, b.r * 0.7 * b.life, b.r); const k = b.life <= 0 ? 0 : b.s * Math.min(1, b.life / b.max * 2.5); dummy.scale.set(k, k, k * b.long); dummy.updateMatrix(); bitMesh.setMatrixAt(i, dummy.matrix); bitMesh.instanceMatrix.needsUpdate = true; }
    for (const s of soft){ const u = s.userData; if (u.life <= 0) continue; u.life -= dt; const k = Math.max(0, u.life / u.max); s.material.opacity = u.a * k; s.scale.setScalar(u.s0 + (u.s1 - u.s0) * (1 - k * k)); if (u.v) s.position.addScaledVector(u.v, dt); if (u.life <= 0) s.visible = false; }
    for (const m of beams){ const u = m.userData; if (u.life <= 0) continue; u.life -= dt; const k = 1 - Math.max(0, u.life / u.max), head = Math.min(1, k / 0.42), tail = Math.max(0, (k - 0.2) / 0.8); m.position.copy(u.a).lerp(u.b, (head + tail) / 2); m.scale.set(u.w * (1 - 0.5 * k), u.w * (1 - 0.5 * k), Math.max(0.01, u.a.distanceTo(u.b) * (head - tail))); m.material.opacity = u.o * (1 - k * k * 0.6); if (u.life <= 0) m.visible = false; }
    lamp.userData.k = Math.max(0, lamp.userData.k - dt * (lamp.userData.k * 9 + 2)); lamp.intensity = lamp.userData.k;
    for (const m of rings){ const u = m.userData; if (u.life <= 0) continue; u.life -= dt; const k = Math.max(0, u.life / u.max); m.scale.setScalar(0.2 + u.s * (1 - k * k)); m.material.opacity = k * 0.9; if (u.life <= 0) m.visible = false; }
    shake = Math.max(0, shake - dt * (0.25 + shake * 5));
  }

  // --- подсветка плана ---
  const plan = {};
  function makePlan(){
    const hex = hexGeo;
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
    rehearse(o); stance = o.tool || null;
    if (o.ghostCell !== o.startCell){ const p = place(o.startCell), q = place(o.foeCell); plan.ghost.g.visible = plan.ghost.ring.visible = true; plan.ghost.yaw = Math.atan2(q.x - p.x, q.z - p.z); poseMan(plan.ghost, { x: p.x, z: p.z }, 0.016); }
  }
  // --- репетиция: только что поставленное действие сразу играется на поле. Соперник в ней стоит на месте ---
  let act = null, stance = null, hoverCell = -1, heard = null;
  function rehearse(o){
    const items = o.items || [], keys = items.map(i => i.start + JSON.stringify([i.o.k, i.o.cell, i.o.lock])), old = act; if (!items.length){ if (old) slide(me, manAt(me, old.tick, old), place(o.startCell)); act = null; return; }
    let same = 0; while (old && same < keys.length && keys[same] === old.keys[same]) same++; if (old && same === keys.length && same === old.keys.length) return;
    const f = CORE.copyFight(idleFight); for (const u of f.units) u.hp = 9999; const mine = items.map(i => i.o), res = CORE.resolve(f, me === 0 ? [mine, []] : [[], mine]), last = items[items.length - 1], keep = same ? items[same - 1].start + items[same - 1].cost : 0;
    act = { fight: f, items: me === 0 ? [items, []] : [[], items], ev: res.events, keys, tick: old ? Math.min(old.tick, keep) : 0, next: 0, end: last.start + last.cost + 0.01, down: [false, false] }; while (act.next < act.ev.length && act.ev[act.next].t <= act.tick) act.next++;
    if (old){ const a = manAt(me, old.tick, old), b = manAt(me, act.tick, act); if (Math.hypot(a.x - b.x, a.z - b.z) > 0.05) slide(me, a, b); }
  }
  function slide(id, from, to){ men[id].off.set(from.x - to.x, 0, from.z - to.z); }
  function stepAct(dt){                                    // длинный план играется быстрее: ждать показ не нужно
    if (!act || act.tick >= act.end) return; const shot = act.items[me].some(i => CORE.isShot(i.o.k) && act.tick >= i.start && act.tick < i.start + i.cost - 4); act.tick = Math.min(act.end, act.tick + dt * Math.max(20, (act.end - act.tick) / 1.1) * (shot ? 1.5 : 1));
    while (act.next < act.ev.length && act.ev[act.next].t <= act.tick){ const e = act.ev[act.next++]; if (e.u !== me || e.k === 'wait') continue; impact(e, act, true); if (heard) heard(e); }
  }
  function hover(c){ hoverCell = c; plan.hover.visible = c >= 0; if (c >= 0){ const p = place(c); plan.hover.position.set(p.x, 0.04, p.z); } }

  // --- камера: в план видно всё поле, в розыгрыше она подъезжает к месту боя ---
  // p — наклон, o — сдвиг кадра по вертикали: панель в бою ниже, и поле плавно занимает её место.
  let pitch = VIEW.PITCH_MAX, whole = { x: 0, z: 0, d: 30, p: 50, o: 0 }, want = null, punch = 0; const view = { x: 0, z: 0, d: 30, p: 50, o: 0 };
  function aimCam(v){ const a = v.p * Math.PI / 180; if (cam.view === null || cam.view.offsetY !== v.o || cam.view.fullWidth !== size.w || cam.view.fullHeight !== size.h) cam.setViewOffset(size.w, size.h, 0, v.o, size.w, size.h); cam.position.set(v.x, Math.sin(a) * v.d, v.z + Math.cos(a) * v.d); cam.lookAt(v.x, 0, v.z); }
  // Точка и расстояние, с которых все точки помещаются в свободный прямоугольник между панелями.
  function fit(points, pad){
    const a = pitch * Math.PI / 180, sn = Math.sin(a), cs = Math.cos(a), t = Math.tan(VIEW.FOV * Math.PI / 360), kx = t * size.w / size.h * (rect.w - (pad || 0) * 2) / size.w, ky = t * (rect.h - (pad || 0)) / size.h, v = { x: 0, z: 0, d: 30, p: pitch, o: size.h / 2 - (rect.y + rect.h / 2) };
    for (let n = 0; n < 24; n++){
      let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9, d = 0;
      for (const p of points){ const dx = p.x - v.x, dz = p.z - v.z, up = p.y * cs - dz * sn, front = p.y * sn + dz * cs, w = v.d - front; x0 = Math.min(x0, dx / w); x1 = Math.max(x1, dx / w); y0 = Math.min(y0, up / w); y1 = Math.max(y1, up / w); d = Math.max(d, front + Math.abs(dx) / kx, front + Math.abs(up) / ky); }
      v.x += (x0 + x1) / 2 * v.d; v.z -= (y0 + y1) / 2 * v.d / sn; v.d = d; v.tall = (y1 - y0) / ky > (x1 - x0) / kx;
    }
    return v;
  }
  const edges = () => { const out = []; for (let c = 0; c < CORE.W * CORE.H; c++) if (!CORE.isVoid(c)){ const p = place(c); for (const [x, y, z] of [[-0.62, 0, 0], [0.62, 0, 0], [0, 0, 0.75], [0, 0.95, -0.5]]) out.push(new V3(p.x + x, y, p.z + z)); } return out; };
  function layout(w, h, r){
    const snap = size.w !== w || size.h !== h || !gl.domElement.width || view.first !== false; view.first = false; size = { w, h }; rect = r; if (snap){ dpr = Math.min(window.devicePixelRatio || 1, 2); gl.setPixelRatio(dpr); gl.setSize(w, h, false); cam.aspect = w / h; }
    for (pitch = VIEW.PITCH_MAX; ; pitch -= 2){ whole = fit(edges(), 3); if (!whole.tall || pitch <= VIEW.PITCH_MIN) break; }    // не влезло по высоте — сначала положить камеру, потом уже отъезжать
    if (show) frameTurn(); if (snap){ Object.assign(view, want || whole); aimCam(view); cam.updateProjectionMatrix(); cam.updateMatrixWorld(); }
  }
  // Кадр хода: оба бойца на всём пути и всё, куда они стреляют.
  function frameTurn(){
    const pts = [], add = (c, y) => { const p = place(c); for (const x of [-0.9, 0.9]) pts.push(new V3(p.x + x, 0, p.z + 0.8), new V3(p.x + x, y, p.z)); };
    for (const u of show.fight.units) add(u.cell, 2.5); for (const e of show.ev) if (e.k !== 'wait') add(e.to, e.k === 'move' ? 2.5 : 1); const v = fit(pts, 14); v.d = Math.max(v.d, whole.d * 0.62); want = v;
  }
  const pv = new V3();
  function screen(p){ pv.copy(p).project(cam); return { x: (pv.x + 1) / 2 * size.w, y: (1 - pv.y) / 2 * size.h }; }
  const ray = new T.Raycaster(), ground = new T.Plane(new V3(0, 1, 0), 0), hitP = new V3();
  function pick(x, y){ ray.setFromCamera({ x: x / size.w * 2 - 1, y: 1 - y / size.h * 2 }, cam); return ray.ray.intersectPlane(ground, hitP) ? cellAt(hitP.x, hitP.z) : -1; }

  // --- проигрывание хода ---
  let show = null;                 // { fight, items:[2], ev, res, down }
  function track(fight, items, res){
    const was = act && men[me] ? men[me].g.position.clone() : null; show = { fight, items, ev: res.events, res, down: [false, false] }; clearPlan(); act = stance = null; frameTurn();
    if (was) slide(me, was, place(fight.units[me].cell));   // со своего конца плана боец отбегает на старт
  }
  // Ход одного бойца по клеткам: шаги подряд сливаются в ровный бег, разгон — на первом, торможение — на последнем.
  const isBump = (e) => e.k === 'block' && /Столкновение|Место занято|Путь перекрыт/.test(e.text);
  function stride(S, id, tick){
    const steps = S.ev.filter(e => e.u === id && (e.k === 'move' || isBump(e))), D = CFG.COST.move, r = { p: place(S.fight.units[id].cell), cell: S.fight.units[id].cell, walk: 0, phase: 0, yaw: undefined };
    for (let i = 0; i < steps.length; i++){
      const e = steps[i], k = Math.min(1, (tick - (e.t - D)) / D); if (k < 0) break; const a = place(e.from), b = place(e.to), prev = i && steps[i - 1].t === e.t - D, next = steps[i + 1] && steps[i + 1].t === e.t + D && e.k === 'move'; r.yaw = k < 1 || (isBump(e) && tick < e.t + 3) ? Math.atan2(b.x - a.x, b.z - a.z) : undefined;
      if (e.k === 'move'){ const q = prev && next ? k : prev ? k + k * k - k * k * k : next ? 2 * k * k - k * k * k : k * k * (3 - 2 * k); r.p = a.lerp(b, q); r.phase = (i + q) * Math.PI * 2; r.walk = k >= 1 ? 0 : Math.min(1, prev ? 1 : k * 4, next ? 1 : (1 - k) * 4); if (k >= 1) r.cell = e.to; }
      else { const back = tick > e.t ? Math.min(1, (tick - e.t) / 3) : 0; r.p = a.lerp(b, 0.42 * k * k * (3 - 2 * k) * (1 - back)); r.walk = 1 - back; r.phase = (i + k) * 6; }
    }
    return r;
  }
  function manAt(id, tick, S){                            // чистая функция такта
    S = S || show; const r = stride(S, id, tick), out = { x: r.p.x, z: r.p.z, walk: r.walk, phase: r.phase, yaw: r.yaw, aim: 0, how: null, toss: 0, cell: r.cell };
    for (const it of S.items[id]){
      const o = it.o; if (tick < it.start || (!CORE.isShot(o.k) && o.k !== 'nade')) continue; const end = it.start + it.cost, after = tick - end; if (after > 3) continue;
      const t = o.lock === 'cell' || o.k === 'nade' ? place(o.cell) : manCell(1 - id, tick, S); out.yaw = Math.atan2(t.x - r.p.x, t.z - r.p.z);
      if (o.k === 'nade'){ const go = end - FLY; out.toss = tick < go ? Math.max(0.01, Math.min(1, (tick - it.start) / (go - it.start) * 1.25)) : after < 0 ? Math.min(2, 1 + (tick - go) / 5) : 0; }
      else { out.how = o.k; out.aim = Math.min(1, (tick - it.start) / 2) * (after > 0 ? 1 - after / 3 : 1); }
    }
    return out;
  }
  const FLY = 9;                                           // сколько тактов летит граната
  const manCell = (id, tick, S) => stride(S || show, id, tick).p;
  const muz = new V3();
  // Событие ядра → картинка. soft — репетиция плана: без тряски, ран и гари. Возвращает удар по времени: { stop } — задержка кадра в мс.
  function impact(e, S, soft){
    S = S || show; const m = men[e.u]; let out = null;
    if (e.k === 'move'){ const p = place(e.to), q = place(e.from); puff(p.clone().lerp(q, 0.25).setY(0.08), { s: 0.25, to: 0.7, d: 0.4, a: 0.4, c: '#cbbfa6' }); if (!soft) chips(p.setY(0.05), 3, ['#cbbfa6', '#8d8372'], { v: 0.7, up: 0.7, s: 0.6, life: 0.4 }); }
    else if (e.k === 'shot'){
      const aimed = e.text === 'aim', mate = (k) => S.ev.find(x => x.t === e.t && x.u === e.u && x.k === k); m.kick = aimed ? 1.15 : e.text === 'burst' ? 0.8 : 0.95; m.muzzle.getWorldPosition(muz); const wall = mate('block'), hit = mate('hit');
      const t = hit ? men[hit.target].g.position.clone().setY(0.85) : place(e.to).setY(wall ? 0.6 : 0.12), d = t.clone().sub(muz).normalize(); if (wall) t.addScaledVector(d, -0.45);
      beam(muz, t, { w: aimed ? 0.1 : 0.07, d: aimed ? 0.26 : 0.18, c: aimed ? '#fff0b8' : '#ffd27a' }); puff(muz.clone().addScaledVector(d, 0.1), { glow: true, s: aimed ? 1.35 : 0.95, to: 0.3, d: 0.11 }); for (let i = 0; i < (aimed ? 3 : 1); i++) puff(muz.clone(), { s: 0.18, to: R(0.5, 0.9), d: R(0.4, 0.8), a: 0.45, c: '#e8e2d6', v: d.clone().multiplyScalar(R(0.4, 1.4)).setY(R(0.2, 0.6)) }); flare(muz, aimed ? 5 : 3);
      const side = new V3(-d.z, 0, d.x); chips(muz.clone().addScaledVector(d, -0.6), 1, ['#ffcf3f'], { v: 0.4, s: 0.9, long: 2.2, dir: side.multiplyScalar(0.6), up: 1.3, life: 1 });
      if (wall){ chips(t, 16, ['#d8d0bf', '#b4c8d2', '#8d8372'], { v: 1.7, dir: d.clone().multiplyScalar(-0.6) }); chips(t, 4, ['#ffd27a'], { v: 2.6, s: 0.5, long: 2, life: 0.35 }); puff(t, { s: 0.3, to: 1.05, d: 0.55, a: 0.65, c: '#d8cfbd' }); }
      else if (!hit){ chips(t.clone().setY(0.05), 8, ['#cbbfa6', '#8d8372'], { v: 0.9, up: 1.3 }); puff(t, { s: 0.2, to: 0.75, d: 0.45, a: 0.55, c: '#d8cfbd' }); }
      if (!soft){ shake = Math.max(shake, aimed ? 0.06 : 0.035); punch = Math.max(punch, 0.02); }
    }
    else if (e.k === 'hit'){
      const v = men[e.target], p = v.g.position.clone().setY(0.85); if (soft){ ring(p, { s: 0.7, d: 0.3, c: '#ffd27a' }); puff(p, { glow: true, s: 0.6, to: 0.3, d: 0.14 }); return null; }
      const d = p.clone().sub(place(e.from)).setY(0); if (d.lengthSq() < 0.01) d.set(0, 0, 1); d.normalize(); v.flash = 1; v.lean = e.amount >= 35 ? 1.15 : 0.8; v.push.copy(d);
      chips(p, e.amount >= 35 ? 24 : 12, ['#ff5a3c', '#ffb12e', '#fff0c8', v.own ? PAL.me : PAL.foe], { v: 2.1, dir: d, s: 1 }); puff(p, { glow: true, s: 1.1, to: 0.4, d: 0.15 }); ring(p, { s: 0.9, d: 0.26, c: '#fff0c8' });
      shake = Math.max(shake, 0.04 + e.amount * 0.0018); punch = Math.max(punch, 0.03 + e.amount * 0.0011); out = { stop: e.amount >= 35 ? 95 : 50 };
    }
    else if (e.k === 'blast'){
      const p = place(e.to); flare(p.clone().setY(0.9), soft ? 4 : 14, '#ffb060'); if (soft){ puff(p.clone().setY(0.3), { glow: true, s: 1.6, to: 0.6, d: 0.25 }); ring(p, { s: 1.6, d: 0.45, c: '#ffb060' }); for (let i = 0; i < 3; i++) puff(p.clone().add(new V3(R(-0.4, 0.4), 0.3, R(-0.4, 0.4))), { s: 0.4, to: 1.2, d: 0.6, a: 0.4, c: '#a59b8b' }); return null; }
      puff(p.clone().setY(0.4), { glow: true, s: 3.9, to: 1.2, d: 0.28 }); puff(p.clone().setY(0.3), { glow: true, s: 1.4, to: 3.2, d: 0.42, c: '#ffb060' }); ring(p, { s: 2, d: 0.42, c: '#fff0c8' }); ring(p, { s: 1.4, d: 0.6, c: '#ff9a3c' });
      for (let i = 0; i < 9; i++) puff(p.clone().add(new V3(R(-0.6, 0.6), R(0.2, 0.8), R(-0.6, 0.6))), { s: R(0.5, 0.9), to: R(1.4, 2.4), d: R(0.8, 1.7), a: 0.6, c: i % 2 ? '#6e665b' : '#a59b8b', v: new V3(R(-0.4, 0.4), R(0.5, 1.2), R(-0.4, 0.4)) });
      chips(p.clone().setY(0.2), 40, ['#5b5348', '#a69c89', '#d8d0bf', '#ff9a3c'], { v: 3.8, up: 2.3, s: 1.3, life: 1.2 }); scorch(p, 2.2); shake = Math.max(shake, VIEW.SHAKE); punch = 0.09; out = { stop: 110 };
    }
    else if (isBump(e)){ const p = place(e.from).lerp(place(e.to), 0.5).setY(0.7); puff(p, { s: 0.3, to: 0.9, d: 0.3, a: 0.7 }); chips(p, 6, ['#fff0c8', '#cbbfa6'], { v: 1.4, s: 0.7, life: 0.5 }); if (!soft) shake = Math.max(shake, 0.05); }
    else if (e.k === 'down'){ show.down[e.target] = true; const p = men[e.target].g.position.clone(), d = p.clone().sub(place(e.from)).setY(0); if (d.lengthSq() > 0.01) men[e.target].push.copy(d.normalize()); puff(p.clone().setY(0.1), { s: 0.6, to: 1.9, d: 0.9, a: 0.5, c: '#cbbfa6' }); ring(p, { s: 1.8, d: 0.6, c: '#ffffff' }); out = { stop: 170, kill: true }; }
    return out;
  }
  // Граната в полёте: последние FLY тактов броска.
  function flyNade(tick, S){
    nade.visible = false; for (let id = 0; id < 2; id++) for (const it of S.items[id]){ if (it.o.k !== 'nade') continue; const end = it.start + it.cost, k = (tick - (end - FLY)) / FLY; if (k < 0 || k >= 1 || S.down[id] || !S.ev.some(e => e.k === 'nade' && e.u === id && e.t === end)) continue; const a = place(it.from, 1.35), b = place(it.o.cell, 0.1); nade.position.copy(a.lerp(b, k)); nade.position.y += Math.sin(Math.PI * k) * 1.7; nade.rotation.set(k * 14, k * 9, 0); nade.visible = true; if (R(0, 1) < 0.35) puff(nade.position.clone(), { s: 0.12, to: 0.3, d: 0.35, a: 0.4, c: '#e8e2d6' }); }
  }
  // Луч прицеливания: тонкая линия, крепнет к моменту выстрела, упирается в стену там же, где пуля.
  const sightLines = []; function makeSights(){ for (let i = 0; i < 2; i++){ const m = new T.Mesh(new T.BoxGeometry(1, 1, 1), new T.MeshBasicMaterial({ transparent: true, opacity: 0.6, depthWrite: false, toneMapped: false })); m.visible = false; scene.add(m); sightLines.push(m); } }
  function sight(id, from, cell, spot, k){
    const line = sightLines[id], wall = CORE.firstCover(idleFight.map.cells, from, cell, false, false); men[id].muzzle.getWorldPosition(muz); const t = spot; if (wall >= 0){ const w = place(wall, 0.7), d = w.sub(muz); t.copy(muz).addScaledVector(d, Math.max(0, 1 - 0.45 / d.length())); }
    const d = t.clone().sub(muz), w = 0.014 + 0.026 * k; line.position.copy(muz).addScaledVector(d, 0.5); line.lookAt(t); line.scale.set(w, w, d.length()); line.material.color.set(id === me ? '#7ff5e6' : '#ff8a70'); line.material.opacity = 0.25 + 0.6 * k; line.visible = true;
  }
  function drawSights(tick, S){
    for (let id = 0; id < 2; id++){ sightLines[id].visible = false; if (S.down[id]) continue; const it = S.items[id].find(x => CORE.isShot(x.o.k) && tick > x.start && tick < x.start + x.cost); if (!it) continue;
      const foe = 1 - id, fixed = it.o.lock === 'cell'; sight(id, stride(S, id, tick).cell, fixed ? it.o.cell : stride(S, foe, tick).cell, fixed ? place(it.o.cell, 0.1) : manCell(foe, tick, S).setY(0.85), (tick - it.start) / it.cost); }
  }

  // --- кадр ---
  let idleFight = null;
  const face = (a, b) => Math.atan2(b.x - a.x, b.z - a.z);
  function setFight(fight, viewer){
    const turned = viewer !== me; me = viewer; const fresh = !idleFight || idleFight.map.arena !== fight.map.arena || turned || !arenaGroup; idleFight = fight; show = act = stance = null; want = null; if (fresh){ buildArena(fight); for (const m of marks) m.visible = false; }
    if (men.length === 0 || turned || !men[me] || !men[me].own){ for (const m of men){ scene.remove(m.g); scene.remove(m.ring); } men.length = 0; men[me] = makeMan(true); men[1 - me] = makeMan(false); }
    for (let id = 0; id < 2; id++){ men[id].down = men[id].lean = 0; men[id].off.set(0, 0, 0); if (fresh) men[id].yaw = face(place(fight.units[id].cell), place(fight.units[1 - id].cell)); }
    clearPlan();
  }
  function frame(now, dt, tick){
    clock = now / 1000; stepFx(dt); zoom += (zoomTo - zoom) * Math.min(1, dt * 4);
    if (show){ for (let id = 0; id < 2; id++){ const p = manAt(id, tick); if (show.down[id]){ p.down = true; p.walk = p.toss = 0; } if (p.yaw === undefined) p.yaw = face(p, manCell(1 - id, tick)); poseMan(men[id], p, dt); } flyNade(tick, show); drawSights(tick, show); }
    else if (idleFight){
      stepAct(dt); for (const s of sightLines) s.visible = false; nade.visible = false; const busy = act && act.tick < act.end;
      for (let id = 0; id < 2; id++){
        const u = idleFight.units[id], q = place(idleFight.units[1 - id].cell); let p = id === me && act ? manAt(me, act.tick, act) : { ...place(u.cell), cell: u.cell }; p.down = !CORE.alive(u);
        // Режим выбран: боец уже целится туда, куда смотрит палец.
        if (id === me && stance && !busy){ const to = hoverCell >= 0 && hoverCell !== p.cell ? hoverCell : idleFight.units[1 - me].cell, t = place(to, to === idleFight.units[1 - me].cell ? 0.85 : 0.1); p = { x: p.x, z: p.z, cell: p.cell, yaw: face(p, t), aim: 1, how: stance, toss: stance === 'nade' ? 0.8 : 0 }; if (stance !== 'nade' && men[me].aim > 0.8) sight(me, p.cell, to, t, 0.35 + 0.15 * Math.sin(clock * 5)); }
        if (p.yaw === undefined || (id === me && act && !busy && !stance)) p.yaw = face(p, id === me ? q : men[me].g.position); poseMan(men[id], p, dt);
      }
      if (busy){ flyNade(act.tick, act); drawSights(act.tick, act); }
    }
    if (plan.mark.count) plan.mark.material.opacity = 0.75 + Math.sin(clock * 6) * 0.25;
    const to = want || whole, real = Math.min(1, Math.max(0, now - (view.at || now)) / 1000), k = 1 - Math.exp(-real * (want ? 3.6 : 10)); view.at = now;   // по часам, а не по кадрам: на слабом телефоне поле замирает так же быстро
    punch = Math.max(0, punch - dt * (0.1 + punch * 7)); for (const n of ['x', 'z', 'd', 'p', 'o']) view[n] += (to[n] - view[n]) * k;
    const v = { ...view, d: view.d * zoom * (reduced ? 1 : 1 - punch) }; if (focus){ const f = Math.min(0.55, (1 - zoom) * 3); v.x += (focus.x - v.x) * f; v.z += (focus.z - v.z) * f; } aimCam(v);
    if (shake > 0.001 && !reduced){ cam.position.x += Math.sin(now * 0.071) * shake; cam.position.y += Math.sin(now * 0.093 + 2) * shake; }
    gl.render(scene, cam);
  }
  function init(canvas){
    gl = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' }); gl.outputColorSpace = T.SRGBColorSpace; gl.toneMapping = T.NeutralToneMapping; gl.toneMappingExposure = 1.06; gl.shadowMap.enabled = true; gl.shadowMap.type = T.PCFShadowMap;
    scene = new T.Scene(); scene.background = new T.Color(PAL.ground); cam = new T.PerspectiveCamera(VIEW.FOV, 0.5, 1, 160); reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    scene.add(new T.HemisphereLight('#e8f4ff', '#a8926a', 2.0)); sun = new T.DirectionalLight('#ffe9c4', 2.7); sun.position.set(-7.5, 12, 1.2); sun.castShadow = true; sun.shadow.mapSize.set(VIEW.SHADOW, VIEW.SHADOW); const S = sun.shadow.camera; S.left = -8; S.right = 8; S.top = 11; S.bottom = -11; S.near = 2; S.far = 34; sun.shadow.bias = -0.0012; sun.shadow.normalBias = 0.03; sun.shadow.radius = 3; scene.add(sun);
    materials(); effects(); makeSights(); makePlan();
  }
  return { init, layout, setFight, showPlan, clearPlan, hover, pick, screen, place, track, frame, impact, get men(){ return men; }, get show(){ return show; }, get info(){ return gl.info.render; },
    head: (id) => men[id] ? men[id].g.position.clone().setY(men[id].down ? 0.5 : 1.75 - men[id].kneel * 0.25) : new V3(), chest: (id) => men[id].g.position.clone().setY(0.6),
    rebuild(){ const f = idleFight; idleFight = null; for (const m of men){ scene.remove(m.g); scene.remove(m.ring); } men.length = 0; for (const k in plan) scene.remove(k === 'ghost' ? plan.ghost.g : plan[k]); makePlan(); setFight(f, me); },
    settle(){ if (act){ act.tick = act.end; act.next = act.ev.length; men[me].off.set(0, 0, 0); } }, again(){ if (act){ const a = manAt(me, act.tick, act); act.tick = act.next = 0; slide(me, a, manAt(me, 0, act)); } }, get busy(){ return !!act && act.tick < act.end; }, get actTick(){ return act && act.tick < act.end ? act.tick : -1; }, expect(){ return act ? act.ev.reduce((s, e) => s + (e.k === 'hit' && e.target === 1 - me ? e.amount : 0), 0) : 0; }, onAct(f){ heard = f; },
    zoomTo(z, p){ zoomTo = z; if (p !== undefined) focus = p; }, warm(){ gl.compile(scene, cam); }, shaking: () => shake };
})();
