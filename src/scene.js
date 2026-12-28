// Сцена: летняя автостанция на three.js. Знает, как показать бой, но не знает правил: положение бойцов
// на любом такте — чистая функция журнала событий ядра, поэтому повтор и перемотка бесплатны.
const VIEW = {
  FOV: 26,                // угол камеры: узкий, поле почти без искажений
  PITCH: 57,              // наклон камеры над землёй, градусов
  ROW: 0.866,             // шаг рядов
  STEP_PART: 0.7,         // какую часть цены шага боец реально движется (остальное — замах)
  WALL_H: 0.92, LOW_H: 0.4,
  MAN: 1.32,              // рост фигуры относительно гекса
  SHAKE: 0.16,            // сила тряски на взрыве
  SHADOW: 1024,
};
const PAL = {
  me: '#1fc4b2', meDark: '#0f7f77', foe: '#ee4b38', foeDark: '#9c2a20', gold: '#ffc23d', ink: '#1b2529',
  asphalt: '#a59c8b', slab: '#b9b0a0', grass: '#87994a', rust: '#a8583a', skin: '#e8b48c', gear: '#3c4448', cloth: '#6d6a54',
};

const SCENE = (() => {
  const T = window.THREE, V3 = T.Vector3;
  let gl, scene, cam, sun, arenaGroup = null, me = 0, rect = { x: 0, y: 0, w: 390, h: 500 }, size = { w: 390, h: 844 }, dpr = 1;
  let baseD = 30, offY = 0, shake = 0, zoom = 1, zoomTo = 1, focus = null, clock = 0, reduced = false;
  const men = [], root = {};

  // --- координаты: зритель всегда внизу, для гостя поле повёрнуто на 180° ---
  const sideOf = () => (me === 1 ? -1 : 1);
  function place(c, y){ const s = sideOf(); return new V3((CORE.hx(c) / 2 - 4) * s, y || 0, (CORE.rowOf(c) - 6) * VIEW.ROW * s); }
  function cellAt(x, z){
    let best = -1, d = 0.36;
    for (let c = 0; c < CORE.W * CORE.H; c++){ if (CORE.isVoid(c)) continue; const p = place(c), q = (p.x - x) ** 2 + (p.z - z) ** 2; if (q < d){ d = q; best = c; } }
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
    else if (g === 'tyre') geo = new T.TorusGeometry(0.34, 0.16, 6, 12);
    geo = geo.index ? geo.toNonIndexed() : geo; lib.set(key, geo); return geo;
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
    mat.glow = new T.MeshBasicMaterial({ color: '#ffffff', transparent: true, blending: T.AdditiveBlending, depthWrite: false, toneMapped: false });
  }
  function canvasTex(w, h, draw){
    const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
    const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 4; return t;
  }

  // --- земля: одна нарисованная картинка с гексами, разметкой, трещинами и травой ---
  const LAND = { w: 17, h: 24, px: 88 };
  function hexPath(g, x, y, r){ g.beginPath(); for (let i = 0; i < 6; i++){ const a = Math.PI / 3 * i + Math.PI / 6; g[i ? 'lineTo' : 'moveTo'](x + r * Math.cos(a), y + r * Math.sin(a)); } g.closePath(); }
  function drawLand(g, w, h, fight, rnd){
    const P = LAND.px, X = (x) => (x + LAND.w / 2) * P, Z = (z) => (z + LAND.h / 2) * P, spot = (x, y, r, c, a) => { const f = g.createRadialGradient(x, y, 0, x, y, r); f.addColorStop(0, c); f.addColorStop(1, 'rgba(0,0,0,0)'); g.globalAlpha = a; g.fillStyle = f; g.fillRect(x - r, y - r, 2 * r, 2 * r); g.globalAlpha = 1; };
    g.fillStyle = PAL.grass; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 260; i++) spot(rnd() * w, rnd() * h, 30 + rnd() * 120, rnd() < 0.5 ? '#6f8440' : '#a9b45c', 0.3);
    g.lineWidth = 2; for (let i = 0; i < 2600; i++){ const x = rnd() * w, y = rnd() * h; g.strokeStyle = rnd() < 0.5 ? 'rgba(74,96,40,.5)' : 'rgba(196,204,112,.45)'; g.beginPath(); g.moveTo(x, y); g.lineTo(x + (rnd() - 0.5) * 6, y - 5 - rnd() * 9); g.stroke(); }
    // платформа
    const x0 = X(-5.05), x1 = X(5.05), z0 = Z(-6.1), z1 = Z(6.1);
    g.fillStyle = '#5c5648'; g.fillRect(x0 - 12, z0 - 12, x1 - x0 + 24, z1 - z0 + 30);
    g.fillStyle = PAL.slab; g.fillRect(x0, z0, x1 - x0, z1 - z0);
    g.save(); g.beginPath(); g.rect(x0, z0, x1 - x0, z1 - z0); g.clip();
    const tones = ['#c2b9a7', '#b3aa99', '#aba292', '#bcb29d'];
    for (let r = 0; r < 7; r++) for (let q = 0; q < 6; q++){ g.fillStyle = tones[Math.floor(rnd() * 4)]; g.globalAlpha = 0.55; g.fillRect(x0 + q * (x1 - x0) / 6, z0 + r * (z1 - z0) / 7, (x1 - x0) / 6, (z1 - z0) / 7); } g.globalAlpha = 1;
    for (let i = 0; i < 60; i++) spot(x0 + rnd() * (x1 - x0), z0 + rnd() * (z1 - z0), 40 + rnd() * 130, rnd() < 0.6 ? '#7d7464' : '#d8cdb6', 0.32);
    g.strokeStyle = 'rgba(70,62,50,.45)'; g.lineWidth = 3;
    for (let q = 1; q < 6; q++){ const x = x0 + q * (x1 - x0) / 6; g.beginPath(); g.moveTo(x, z0); g.lineTo(x, z1); g.stroke(); }
    for (let r = 1; r < 7; r++){ const y = z0 + r * (z1 - z0) / 7; g.beginPath(); g.moveTo(x0, y); g.lineTo(x1, y); g.stroke(); }
    // стёртая разметка посадочных мест
    g.strokeStyle = 'rgba(244,214,96,.62)'; g.lineWidth = 9; g.setLineDash([54, 22]);
    for (const x of [-2.6, 2.6]){ g.beginPath(); g.moveTo(X(x - 1), Z(-5.8)); g.lineTo(X(x + 1), Z(5.8)); g.stroke(); } g.setLineDash([]);
    g.strokeStyle = 'rgba(248,244,232,.55)'; g.lineWidth = 12; g.beginPath(); g.moveTo(x0, Z(0)); g.lineTo(X(-1.4), Z(0)); g.moveTo(X(1.4), Z(0)); g.lineTo(x1, Z(0)); g.stroke();
    g.fillStyle = 'rgba(248,244,232,.4)'; g.font = `700 ${Math.round(P * 1.15)}px Oswald, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(String(7 + fight.map.arena), X(-3.3), Z(2.6)); g.save(); g.translate(X(3.3), Z(-2.6)); g.rotate(Math.PI); g.fillText(String(7 + fight.map.arena), 0, 0); g.restore();
    for (let i = 0; i < 5; i++){ const x = X(-4 + rnd() * 8), y = Z(-5 + rnd() * 10); spot(x, y, 34 + rnd() * 34, '#2c2a2c', 0.5); }
    for (let i = 0; i < 16; i++){ let x = x0 + rnd() * (x1 - x0), y = z0 + rnd() * (z1 - z0), a = rnd() * 6.3; g.strokeStyle = 'rgba(58,50,40,.55)'; g.lineWidth = 2.4; g.beginPath(); g.moveTo(x, y); for (let k = 0; k < 9; k++){ a += (rnd() - 0.5) * 1.3; x += Math.cos(a) * 20; y += Math.sin(a) * 20; g.lineTo(x, y); if (rnd() < 0.22){ g.fillStyle = '#7f9445'; g.fillRect(x - 3, y - 6, 5, 9); } } g.stroke(); }
    g.restore();
    // гексы
    for (let c = 0; c < CORE.W * CORE.H; c++){
      if (CORE.isVoid(c)) continue; const p = place(c), t = fight.map.cells[c], R = 0.5774 * P;
      hexPath(g, X(p.x), Z(p.z), R * 0.93);
      if (t !== CORE.FLOOR){ g.fillStyle = 'rgba(60,50,38,.34)'; g.fill(); }
      g.strokeStyle = 'rgba(52,44,34,.3)'; g.lineWidth = 3.5; g.stroke();
      hexPath(g, X(p.x), Z(p.z) + 1.5, R * 0.9); g.strokeStyle = 'rgba(255,250,236,.24)'; g.lineWidth = 1.6; g.stroke();
    }
  }

  // --- предметы: стены закрывают огонь (высокие), низкие блоки видны насквозь ---
  const PROP = {
    blocks: (r) => [
      { g: 'chip', s: [0.92, 0.46, 0.62], p: [0, 0.23, 0], c: '#c9c1b1', b: 0.035 }, { g: 'chip', s: [0.84, 0.42, 0.56], p: [0.03 - r * 0.06, 0.68, 0.02], r: [0, (r - 0.5) * 0.22, 0], c: '#d8d0bf', b: 0.035 },
      { g: 'box', s: [0.16, 0.05, 0.05], p: [-0.2, 0.915, 0], c: '#6b5a48' }, { g: 'box', s: [0.16, 0.05, 0.05], p: [0.24, 0.915, 0], c: '#6b5a48' }, { g: 'box', s: [0.6, 0.1, 0.02], p: [0, 0.2, 0.315], c: '#a69c89' }, { g: 'box', s: [0.3, 0.07, 0.3], p: [-0.28, 0.47, 0.2], c: '#7d8f45' }],
    trafo: () => [
      { g: 'chip', s: [0.88, 0.8, 0.62], p: [0, 0.46, 0], c: '#5e8a7c', b: 0.04 }, { g: 'chip', s: [0.98, 0.08, 0.72], p: [0, 0.9, 0], c: '#47685e', b: 0.02 }, { g: 'box', s: [0.94, 0.1, 0.66], p: [0, 0.05, 0], c: '#494540' },
      ...[-0.3, -0.1, 0.1, 0.3].map(x => ({ g: 'box', s: [0.05, 0.56, 0.06], p: [x, 0.46, 0.33], c: '#4b7266' })), { g: 'box', s: [0.24, 0.2, 0.02], p: [0.2, 0.6, 0.37], c: '#ffcf3f' }, { g: 'box', s: [0.05, 0.14, 0.03], p: [0.2, 0.6, 0.38], r: [0, 0, 0.35], c: '#2a2a2a' }],
    tyres: (r) => [0.14, 0.4, 0.66].map((y, i) => ({ g: 'tyre', s: [1.0 - i * 0.05, 1.0 - i * 0.05, 0.92], p: [(r - 0.5) * 0.1 * i, y, 0.02 * i], r: [Math.PI / 2, 0, 0], c: i === 1 ? '#e9e4d8' : '#33363a' })).concat([{ g: 'cyl', s: [0.6, 0.72, 0.6], p: [0, 0.38, 0], c: '#26282b' }, { g: 'cyl', s: [0.5, 0.04, 0.5], p: [0, 0.76, 0], c: '#6f8440' }, { g: 'ball', s: [0.34, 0.3, 0.34], p: [0.03, 0.86, 0], c: '#d65f8f' }, { g: 'ball', s: [0.24, 0.2, 0.24], p: [-0.14, 0.84, 0.08], c: '#8fae4c' }]),
    kiosk: () => [
      { g: 'chip', s: [1.84, 0.84, 0.66], p: [0, 0.44, 0], c: '#4f9db3', b: 0.04 }, { g: 'chip', s: [1.98, 0.1, 0.84], p: [0, 0.91, 0.03], c: '#e8e2d2', b: 0.02 }, { g: 'box', s: [1.86, 0.1, 0.68], p: [0, 0.05, 0], c: '#36555f' },
      { g: 'box', s: [1.0, 0.34, 0.03], p: [-0.3, 0.55, 0.335], c: '#1f3a44' }, { g: 'box', s: [1.06, 0.05, 0.16], p: [-0.3, 0.35, 0.38], c: '#e8e2d2' }, { g: 'box', s: [0.36, 0.62, 0.03], p: [0.64, 0.4, 0.335], c: '#3a7d92' },
      ...[0, 1, 2, 3, 4, 5].map(i => ({ g: 'box', s: [0.19, 0.03, 0.26], p: [-0.775 + i * 0.19, 0.8, 0.44], r: [0.42, 0, 0], c: i % 2 ? '#f3efe4' : '#e2553f' })), { g: 'box', s: [0.7, 0.16, 0.05], p: [0.2, 1.0, 0.3], c: '#ffcf3f' }],
    bus: () => [
      { g: 'chip', s: [1.9, 0.52, 0.68], p: [0, 0.42, 0], c: '#e08a2e', b: 0.07 }, { g: 'chip', s: [1.82, 0.34, 0.62], p: [0, 0.78, 0], c: '#f1e7d2', b: 0.07 }, { g: 'box', s: [1.86, 0.08, 0.7], p: [0, 0.5, 0], c: '#f1e7d2' },
      ...[-0.62, -0.2, 0.22, 0.62].map(x => ({ g: 'box', s: [0.32, 0.22, 0.02], p: [x, 0.77, 0.315], c: '#27424c' })), { g: 'box', s: [0.02, 0.24, 0.46], p: [0.915, 0.76, 0], c: '#27424c' }, { g: 'box', s: [0.5, 0.06, 0.3], p: [-0.2, 0.97, 0], c: '#c9bfa9' },
      ...[-0.58, 0.58].map(x => ({ g: 'cyl', s: [0.3, 0.74, 0.3], p: [x, 0.17, 0], r: [Math.PI / 2, 0, 0], c: '#2c2e31' })), { g: 'box', s: [0.42, 0.26, 0.02], p: [0.5, 0.36, 0.345], c: '#a8583a' }, { g: 'box', s: [0.03, 0.09, 0.12], p: [0.955, 0.38, 0.2], c: '#fff3b8' }, { g: 'box', s: [0.03, 0.09, 0.12], p: [0.955, 0.38, -0.2], c: '#fff3b8' }],
    barrier: () => [
      { g: 'chip', s: [0.94, 0.16, 0.36], p: [0, 0.08, 0], c: '#cfc7b7', b: 0.03 }, { g: 'chip', s: [0.92, 0.28, 0.2], p: [0, 0.27, 0], c: '#ece5d6', b: 0.03 }, ...[-0.33, 0, 0.33].map(x => ({ g: 'box', s: [0.15, 0.16, 0.215], p: [x, 0.28, 0], r: [0, 0, -0.45], c: '#e2553f' }))],
    bags: () => [-0.28, 0.02, 0.31].map((x, i) => ({ g: 'chip', s: [0.33, 0.17, 0.4], p: [x, 0.085, i === 1 ? 0.02 : -0.02], r: [0, i * 0.12, 0], c: ['#c3ab78', '#b79f6d', '#cab383'][i], b: 0.06 })).concat([-0.14, 0.18].map((x, i) => ({ g: 'chip', s: [0.33, 0.16, 0.38], p: [x, 0.24, 0], r: [0, 0.1 - i * 0.2, 0], c: i ? '#b79f6d' : '#cfb98a', b: 0.06 }))),
    bench: () => [{ g: 'chip', s: [0.94, 0.06, 0.34], p: [0, 0.25, 0], c: '#c98544', b: 0.015 }, { g: 'chip', s: [0.94, 0.16, 0.05], p: [0, 0.38, -0.15], c: '#d9954f', b: 0.015 }, ...[-0.34, 0.34].map(x => ({ g: 'chip', s: [0.1, 0.24, 0.32], p: [x, 0.12, 0], c: '#b9b1a1', b: 0.02 }))],
  };
  function tree(x, z, k, c){ return [{ g: 'cyl', s: [0.16 * k, 1.0 * k, 0.16 * k], p: [x, 0.5 * k, z], c: '#7a5b40' }, { g: 'ball', s: [1.25 * k, 1.1 * k, 1.25 * k], p: [x, 1.35 * k, z], c }, { g: 'ball', s: [0.9 * k, 0.85 * k, 0.9 * k], p: [x + 0.3 * k, 1.85 * k, z - 0.1], c: '#9db34f' }, { g: 'ball', s: [0.7 * k, 0.6 * k, 0.7 * k], p: [x - 0.42 * k, 1.15 * k, z + 0.25 * k], c: '#6f8a3c' }]; }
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
    const rnd = CORE.mulberry32(77 + fight.map.arena * 13), parts = [], cells = fight.map.cells, used = new Set();
    const land = new T.Mesh(new T.PlaneGeometry(LAND.w, LAND.h), new T.MeshLambertMaterial({ map: canvasTex(LAND.w * LAND.px, LAND.h * LAND.px, (g, w, h) => drawLand(g, w, h, fight, rnd)) }));
    land.rotation.x = -Math.PI / 2; land.receiveShadow = true; arenaGroup.add(land);
    const back = me === 1 ? Math.PI : 0;                // лицевой стороной к зрителю
    for (let c = 0; c < CORE.W * CORE.H; c++){
      if (CORE.isVoid(c) || used.has(c)) continue; const t = cells[c], p = place(c), r = rnd();
      if (t === CORE.WALL){
        if (CORE.colOf(c) + 1 < CORE.W && !CORE.isVoid(c + 1) && cells[c + 1] === CORE.WALL){
          used.add(c + 1); const mid = p.clone().add(place(c + 1)).multiplyScalar(0.5);
          place3(((CORE.rowOf(c) + fight.map.arena) & 1) ? PROP.bus() : PROP.kiosk(), mid, back === 0 ? 0 : 0, parts);
        } else place3([PROP.blocks, PROP.trafo, PROP.tyres][Math.floor(r * 2.99)](rnd()), p, (rnd() - 0.5) * 0.25, parts);
      } else if (t === CORE.LOW) place3([PROP.barrier, PROP.barrier, PROP.bags, PROP.bench][Math.floor(r * 3.99)](), p, (rnd() - 0.5) * 0.3, parts);
    }
    // окружение: деревья, остановка, столбы — вне поля
    for (const [x, z, k] of [[-6.1, -5.2, 1.25], [6.3, -6.6, 1.4], [-6.6, 0.8, 1.1], [6.5, 2.4, 1.2], [-5.9, 6.6, 1.0], [6.2, 7.3, 1.15], [-3.4, -8.6, 1.3], [3.7, -9.2, 1.2], [0.4, -9.8, 1.4], [-6.8, -9, 1.5]]) parts.push(...tree(x, z, k, rnd() < 0.5 ? '#86a044' : '#7b9640'));
    const stop = [{ g: 'chip', s: [3.4, 0.14, 0.95], p: [0, 1.25, 0], c: '#e2553f', b: 0.03 }, { g: 'box', s: [3.2, 1.2, 0.08], p: [0, 0.6, -0.38], c: '#d9cfb9' }, { g: 'box', s: [0.09, 1.2, 0.8], p: [-1.55, 0.6, 0], c: '#4f9db3' }, { g: 'box', s: [0.09, 1.2, 0.8], p: [1.55, 0.6, 0], c: '#4f9db3' }, { g: 'chip', s: [2.4, 0.08, 0.32], p: [0, 0.34, -0.15], c: '#c98544', b: 0.02 }, ...[0, 1, 2, 3, 4].map(i => ({ g: 'box', s: [0.3, 0.3, 0.02], p: [-1 + i * 0.5, 0.82, -0.33], r: [0, 0, 0.78], c: i % 2 ? '#ffcf3f' : '#4f9db3' }))];
    place3(stop, new V3(-1.2, 0, -7.0), 0, parts);
    for (const [x, z] of [[-5.35, -3.4], [5.35, 3.4]]) parts.push({ g: 'cyl', s: [0.1, 2.7, 0.1], p: [x, 1.35, z], c: '#8b8f8c' }, { g: 'box', s: [0.6, 0.07, 0.14], p: [x + (x < 0 ? 0.25 : -0.25), 2.68, z], c: '#8b8f8c' }, { g: 'ball', s: [0.2, 0.12, 0.2], p: [x + (x < 0 ? 0.48 : -0.48), 2.62, z], c: '#fff0b5' });
    for (let i = 0; i < 26; i++){ const left = rnd() < 0.5 ? -1 : 1, x = left * (5.25 + rnd() * 1.6), z = -7 + rnd() * 14, k = 0.12 + rnd() * 0.22; parts.push({ g: 'ball', s: [k * 1.4, k, k * 1.4], p: [x, k * 0.35, z], c: rnd() < 0.7 ? '#7f9a40' : '#b9ae98' }); }
    const props = new T.Mesh(build(parts, 0.55), mat.prop); props.castShadow = props.receiveShadow = true; arenaGroup.add(props);
    // выходы
    root.exits = [0, 1].map(id => {
      const own = id === me, g = new T.Group(), p = place(fight.map.exits[id]); g.position.copy(p); arenaGroup.add(g);
      const tex = canvasTex(256, 256, (x) => { x.translate(128, 128); hexPath(x, 0, 0, 118); x.fillStyle = own ? 'rgba(31,196,178,.42)' : 'rgba(238,75,56,.36)'; x.fill(); x.lineWidth = 13; x.strokeStyle = own ? PAL.me : PAL.foe; x.stroke(); x.fillStyle = '#fff'; if (!own) x.rotate(Math.PI); for (let i = 0; i < 2; i++){ x.beginPath(); x.moveTo(-44, -34 + i * 46); x.lineTo(0, 8 + i * 46); x.lineTo(44, -34 + i * 46); x.lineTo(44, -8 + i * 46); x.lineTo(0, 34 + i * 46); x.lineTo(-44, -8 + i * 46); x.closePath(); x.fill(); } });
      const m = new T.Mesh(new T.PlaneGeometry(1.12, 1.12), new T.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false })); m.rotation.x = -Math.PI / 2; m.position.y = 0.012; g.add(m); return g;
    });
  }

  // --- бойцы ---
  // Свой — бирюзовая куртка, кепка и рюкзак; чужой — красная куртка, капюшон и противогаз. Различаются и без цвета.
  function makeMan(own){
    const A = own ? PAL.me : PAL.foe, D = own ? PAL.meDark : PAL.foeDark, G = PAL.gear, g = new T.Group(), body = new T.Group(); g.add(body);
    const add = (parent, parts, x, y, z) => { const geo = build(parts), h = new T.Group(), m = new T.Mesh(geo, new T.MeshLambertMaterial({ vertexColors: true, emissive: '#000000' })), o = new T.Mesh(hull(geo, 0.016), mat.ink); m.castShadow = true; h.add(m, o); h.position.set(x || 0, y || 0, z || 0); parent.add(h); h.userData.mesh = m; return h; };
    const leg = (s) => add(body, [{ g: 'chip', s: [0.15, 0.3, 0.17], p: [0, -0.15, 0], c: PAL.cloth, b: 0.03 }, { g: 'chip', s: [0.14, 0.05, 0.19], p: [0, -0.2, 0.01], c: G, b: 0.02 }, { g: 'chip', s: [0.16, 0.14, 0.25], p: [0, -0.36, 0.03], c: '#40352b', b: 0.04 }], s * 0.1, 0.44, 0);
    const torso = add(body, [{ g: 'chip', s: [0.4, 0.38, 0.27], p: [0, 0.19, 0], c: A, b: 0.06 }, { g: 'chip', s: [0.42, 0.08, 0.29], p: [0, 0.02, 0], c: '#40352b', b: 0.02 }, { g: 'chip', s: [0.34, 0.24, 0.08], p: [0, 0.2, 0.13], c: G, b: 0.025 }, ...[-0.1, 0, 0.1].map(x => ({ g: 'chip', s: [0.08, 0.11, 0.06], p: [x, 0.13, 0.18], c: '#59645e', b: 0.015 })),
      ...(own ? [{ g: 'chip', s: [0.32, 0.34, 0.17], p: [0, 0.22, -0.2], c: '#d9a441', b: 0.05 }, { g: 'chip', s: [0.34, 0.1, 0.12], p: [0, 0.43, -0.19], c: '#8c6a2c', b: 0.04 }] : [{ g: 'cyl', s: [0.13, 0.36, 0.13], p: [-0.09, 0.2, -0.19], c: '#5f6b66' }, { g: 'cyl', s: [0.13, 0.36, 0.13], p: [0.09, 0.2, -0.19], c: '#5f6b66' }])], 0, 0.44, 0);
    const head = add(torso, own ? [{ g: 'ball', s: [0.32, 0.31, 0.31], p: [0, 0.13, 0], c: PAL.skin }, { g: 'chip', s: [0.35, 0.13, 0.35], p: [0, 0.25, -0.01], c: A, b: 0.05 }, { g: 'chip', s: [0.3, 0.035, 0.18], p: [0, 0.2, 0.22], c: D, b: 0.012 }, { g: 'box', s: [0.035, 0.05, 0.02], p: [-0.065, 0.12, 0.152], c: '#20262a' }, { g: 'box', s: [0.035, 0.05, 0.02], p: [0.065, 0.12, 0.152], c: '#20262a' }, { g: 'chip', s: [0.34, 0.05, 0.05], p: [0, 0.14, -0.12], c: G, b: 0.015 }]
      : [{ g: 'ball', s: [0.36, 0.36, 0.35], p: [0, 0.15, -0.02], c: D }, { g: 'chip', s: [0.27, 0.24, 0.1], p: [0, 0.12, 0.13], c: '#2f3638', b: 0.04 }, { g: 'cyl', s: [0.11, 0.04, 0.11], p: [-0.07, 0.17, 0.185], r: [Math.PI / 2, 0, 0], c: '#ffd257' }, { g: 'cyl', s: [0.11, 0.04, 0.11], p: [0.07, 0.17, 0.185], r: [Math.PI / 2, 0, 0], c: '#ffd257' }, { g: 'cyl', s: [0.12, 0.13, 0.12], p: [0, 0.04, 0.2], r: [Math.PI / 2, 0, 0], c: '#6f7a74' }], 0, 0.38, 0);
    const arms = new T.Group(); arms.position.set(0, 0.29, 0.02); torso.add(arms);
    add(arms, [{ g: 'chip', s: [0.12, 0.12, 0.3], p: [-0.2, -0.03, 0.12], r: [0, 0.35, 0], c: A, b: 0.03 }, { g: 'chip', s: [0.12, 0.12, 0.3], p: [0.21, -0.04, 0.08], r: [0, -0.3, 0], c: A, b: 0.03 }, { g: 'chip', s: [0.11, 0.11, 0.12], p: [-0.11, -0.03, 0.31], c: '#40352b', b: 0.03 }, { g: 'chip', s: [0.11, 0.11, 0.12], p: [0.13, -0.05, 0.24], c: '#40352b', b: 0.03 }]);
    const gun = add(arms, [{ g: 'chip', s: [0.07, 0.1, 0.42], p: [0, 0, 0.14], c: '#30363a', b: 0.015 }, { g: 'box', s: [0.036, 0.036, 0.3], p: [0, 0.02, 0.48], c: '#22272a' }, { g: 'chip', s: [0.06, 0.12, 0.2], p: [0, -0.03, -0.14], c: '#a0622f', b: 0.02 }, { g: 'chip', s: [0.05, 0.17, 0.08], p: [0, -0.12, 0.14], r: [0.25, 0, 0], c: '#23282b', b: 0.012 }, { g: 'chip', s: [0.05, 0.05, 0.13], p: [0, 0.075, 0.12], c: '#4c555a', b: 0.012 }, { g: 'chip', s: [0.075, 0.05, 0.14], p: [0, 0.01, 0.34], c: '#a0622f', b: 0.015 }], 0.05, 0.03, 0.16);
    const pack = add(torso, [{ g: 'chip', s: [0.42, 0.3, 0.14], p: [0, 0, 0], c: PAL.gold, b: 0.03 }, { g: 'box', s: [0.44, 0.05, 0.15], p: [0, 0.03, 0], c: '#8c6a2c' }, { g: 'box', s: [0.1, 0.09, 0.16], p: [0, 0.02, 0], c: '#fff3b8' }], 0, 0.2, -0.38); pack.visible = false;
    const muzzle = new T.Object3D(); muzzle.position.set(0, 0.02, 0.66); gun.add(muzzle);
    g.scale.setScalar(VIEW.MAN);
    const ring = new T.Mesh(new T.RingGeometry(own ? 0.4 : 0.36, 0.47, own ? 6 : 3, 1, Math.PI / 6), new T.MeshBasicMaterial({ color: A, transparent: true, opacity: 0.95, depthWrite: false }));
    if (!own){ ring.geometry.dispose(); ring.geometry = new T.RingGeometry(0.38, 0.47, 6, 1, Math.PI / 6); }
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.02; scene.add(ring);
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
    m.ring.position.set(p.x, 0.02, p.z); m.ring.visible = !p.down; m.ring.scale.setScalar(1 + Math.sin(clock * 3) * 0.02);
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
    const ray = new T.Mesh(new T.CylinderGeometry(0.3, 0.36, 2.6, 18, 1, true), new T.MeshBasicMaterial({ transparent: true, blending: T.AdditiveBlending, depthWrite: false, side: T.DoubleSide, toneMapped: false, map: canvasTex(8, 64, (x) => { const f = x.createLinearGradient(0, 0, 0, 64); f.addColorStop(0, 'rgba(255,190,60,0)'); f.addColorStop(1, 'rgba(255,196,72,.55)'); x.fillStyle = f; x.fillRect(0, 0, 8, 64); }) })); ray.position.y = 1.3; g.add(ray);
    root.case = { g, box, ray, cell: -1 }; scene.add(g);
  }
  function setCase(cell){ root.case.cell = cell; root.case.g.visible = cell >= 0; if (cell >= 0) root.case.g.position.copy(place(cell)); }

  // --- подсветка плана ---
  const plan = {};
  function makePlan(){
    const hex = (r, r0) => { const g = r0 ? new T.RingGeometry(r0, r, 6, 1, Math.PI / 6) : new T.CircleGeometry(r, 6, Math.PI / 6); g.rotateX(-Math.PI / 2); return g; };
    const inst = (g, c, o, n) => { const m = new T.InstancedMesh(g, new T.MeshBasicMaterial({ color: c, transparent: true, opacity: o, depthWrite: false, toneMapped: false }), n); m.count = 0; m.frustumCulled = false; m.renderOrder = 2; scene.add(m); return m; };
    plan.walk = inst(hex(0.5), PAL.me, 0.27, 117); plan.dots = inst(hex(0.09), '#e6fffb', 0.95, 117); plan.sight = inst(hex(0.52), '#ffc23d', 0.3, 117); plan.edge = inst(new T.PlaneGeometry(0.6, 0.085).rotateX(-Math.PI / 2), '#ffb11f', 1, 400);
    plan.blast = inst(hex(0.54), '#ff4a2e', 0.42, 7); plan.path = inst(new T.PlaneGeometry(1, 0.15).rotateX(-Math.PI / 2), '#eafffb', 0.98, 40); plan.node = inst(hex(0.12), '#eafffb', 1, 40); plan.shade = inst(new T.PlaneGeometry(1, 0.2).rotateX(-Math.PI / 2), '#2a1400', 0.42, 20); plan.fire = inst(new T.PlaneGeometry(1, 0.1).rotateX(-Math.PI / 2), '#ffa10a', 1, 260); plan.mark = inst(hex(0.55, 0.44), '#ffb11f', 1, 24);
    plan.hover = new T.Mesh(hex(0.55, 0.47), new T.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.85, depthWrite: false })); plan.hover.visible = false; plan.hover.renderOrder = 3; scene.add(plan.hover);
    plan.ghost = makeMan(true); plan.ghost.g.traverse(o => { if (o.isMesh){ o.castShadow = false; if (o.material === mat.ink) o.visible = false; else { o.material = o.material.clone(); o.material.transparent = true; o.material.opacity = 0.5; } } }); plan.ghost.meshes = []; plan.ghost.g.visible = plan.ghost.ring.visible = false;
  }
  const M4 = new T.Matrix4();
  function fill(m, cells, y){ m.count = cells.length; cells.forEach((c, i) => { const p = place(c); m.setMatrixAt(i, M4.makeTranslation(p.x, y, p.z)); }); m.instanceMatrix.needsUpdate = true; }
  function strip(m, i, a, b, y, w){ const d = b.clone().sub(a); dummy.position.set((a.x + b.x) / 2, y, (a.z + b.z) / 2); dummy.rotation.set(0, Math.atan2(-d.z, d.x), 0); dummy.scale.set(Math.hypot(d.x, d.z), 1, w || 1); dummy.updateMatrix(); m.setMatrixAt(i, dummy.matrix); }
  function clearPlan(){ for (const k of ['shade', 'walk', 'dots', 'sight', 'edge', 'blast', 'path', 'node', 'fire', 'mark']) plan[k].count = 0; plan.ghost.g.visible = plan.ghost.ring.visible = false; plan.hover.visible = false; }
  // o: { items, ghostCell, startCell, foeCell, reach, sight, range: {cell, r}, tool }
  function showPlan(o){
    clearPlan(); const lift = 0.03;
    if (o.reach){ fill(plan.walk, o.reach, 0.016); fill(plan.dots, o.reach, 0.024); }
    if (o.sight) fill(plan.sight, o.sight, 0.018);
    if (o.range){                                        // граница дальности: рёбра между «достаю» и «не достаю»
      let n = 0; const R0 = 0.5;
      for (let c = 0; c < CORE.W * CORE.H; c++){ if (CORE.isVoid(c) || CORE.dist(o.range.cell, c) > o.range.r) continue; const p = place(c);
        for (const nb of CORE.neighbors(c)){ if (CORE.isVoid(nb) || CORE.dist(o.range.cell, nb) <= o.range.r) continue; const q = place(nb), dx = q.x - p.x, dz = q.z - p.z; dummy.position.set(p.x + dx * R0, 0.028, p.z + dz * R0); dummy.rotation.set(0, Math.atan2(-dz, dx) + Math.PI / 2, 0); dummy.scale.setScalar(1); dummy.updateMatrix(); if (n < 400) plan.edge.setMatrixAt(n++, dummy.matrix); } }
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
  function aimCam(d){ const a = VIEW.PITCH * Math.PI / 180; cam.position.set(0, Math.sin(a) * d, Math.cos(a) * d); cam.lookAt(0, 0, 0); cam.updateMatrixWorld(); }
  function bounds(){
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; const v = new V3();
    for (const [x, y, z] of [[-4.62, 0, 5.75], [4.62, 0, 5.75], [-4.62, 0, -5.7], [4.62, 0, -5.7], [0, 1.25, -5.2]]){ v.set(x, y, z).project(cam); const px = (v.x + 1) / 2 * size.w, py = (1 - v.y) / 2 * size.h; x0 = Math.min(x0, px); x1 = Math.max(x1, px); y0 = Math.min(y0, py); y1 = Math.max(y1, py); }
    return { x0, x1, y0, y1 };
  }
  function layout(w, h, r){
    size = { w, h }; rect = r; dpr = Math.min(window.devicePixelRatio || 1, 2); gl.setPixelRatio(dpr); gl.setSize(w, h, false);
    cam.aspect = w / h; cam.clearViewOffset(); cam.updateProjectionMatrix();
    let lo = 12, hi = 90; for (let i = 0; i < 22; i++){ const d = (lo + hi) / 2; aimCam(d); const b = bounds(); if (b.x1 - b.x0 > r.w - 6 || b.y1 - b.y0 > r.h - 6) lo = d; else hi = d; }
    baseD = hi; aimCam(baseD); const b = bounds(); offY = (b.y0 + b.y1) / 2 - (r.y + r.h / 2);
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
      const t = hit ? men[hit.target].g.position.clone().setY(0.68) : place(e.to).setY(wall ? 0.6 : 0.12), d = t.clone().sub(muz).normalize(); if (wall) t.addScaledVector(d, -0.42);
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
    const C = root.case; if (C.g.visible){ C.box.position.y = 0.05 + Math.sin(clock * 2.4) * 0.035; C.box.rotation.y = Math.sin(clock * 0.9) * 0.3; C.ray.material.opacity = 0.75 + Math.sin(clock * 3.1) * 0.2; }
    for (const x of root.exits || []) x.children[0].scale.setScalar(1 + Math.sin(clock * 2.6) * 0.03);
    if (plan.mark.count) plan.mark.material.opacity = 0.75 + Math.sin(clock * 6) * 0.25; if (plan.ghost.g.visible) plan.ghost.g.position.y = Math.sin(clock * 3) * 0.02;
    aimCam(baseD * zoom); if (focus){ cam.position.x += focus.x * (1 - zoom) * 2.2; cam.position.z += focus.z * (1 - zoom) * 1.6; }
    if (shake > 0.001 && !reduced){ cam.position.x += Math.sin(now * 0.071) * shake; cam.position.y += Math.sin(now * 0.093 + 2) * shake; }
    gl.render(scene, cam);
  }
  function init(canvas){
    gl = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' }); gl.outputColorSpace = T.SRGBColorSpace; gl.toneMapping = T.NeutralToneMapping; gl.toneMappingExposure = 1.06; gl.shadowMap.enabled = true; gl.shadowMap.type = T.PCFShadowMap;
    scene = new T.Scene(); scene.background = new T.Color('#8a9b50'); cam = new T.PerspectiveCamera(VIEW.FOV, 0.5, 1, 160); reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    scene.add(new T.HemisphereLight('#e8f4ff', '#a8926a', 2.0)); sun = new T.DirectionalLight('#ffe9c4', 2.7); sun.position.set(-7, 13, 4.5); sun.castShadow = true; sun.shadow.mapSize.set(VIEW.SHADOW, VIEW.SHADOW); const S = sun.shadow.camera; S.left = -8; S.right = 8; S.top = 9.5; S.bottom = -9.5; S.near = 2; S.far = 34; sun.shadow.bias = -0.0012; sun.shadow.normalBias = 0.03; sun.shadow.radius = 3; scene.add(sun);
    materials(); makeCase(); effects(); makeSights(); makePlan();
  }
  return { init, layout, setFight, showPlan, clearPlan, hover, pick, screen, place, track, frame, impact, get men(){ return men; }, get show(){ return show; }, get info(){ return gl.info.render; },
    head: (id) => men[id] ? men[id].g.position.clone().setY(men[id].down ? 0.5 : 1.72) : new V3(), chest: (id) => men[id].g.position.clone().setY(0.6),
    zoomTo(z, p){ zoomTo = z; if (p !== undefined) focus = p; }, warm(){ gl.compile(scene, cam); }, shaking: () => shake };
})();
