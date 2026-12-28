/* ЯДРО */
// Правила дуэли: перенос боя «Минус 240» 0.4.0 (C#, Combat/*.cs) без графики, сети и случайности.
// Те же строки исполняют игра, тесты, симулятор и сверка с C# (tools/parity). Все величины целые,
// поэтому два телефона по одинаковым планам получают одинаковый ход.
const CFG = {
  AP: 40,             // очков действия на ход у каждого; одно очко = один такт розыгрыша
  TICKS: 40,          // длина хода в тактах (в исходнике 10 × 4)
  HP: 100,            // здоровье бойца
  RANGE: 9,           // дальность карабина в гексах, включительно
  DAMAGE: 40,         // базовый урон карабина; прицельный наносит его целиком
  QUICK_RATE: 70,     // быстрый выстрел, % от базового урона
  RUN_RATE: 50,       // быстрый на бегу, %
  BURST_RATE: 36,     // первая пуля очереди, %; каждая следующая на BURST_DROP меньше
  BURST_DROP: 4,
  BURST_MIN: 16,      // меньше этого процента урон пули не падает
  BURST: 3,           // пуль в обычной очереди
  NADES: 1,           // гранат на бой
  NADE_RANGE: 5,      // дальность броска
  NADE_CENTER: 60,    // урон в центре взрыва
  NADE_NEAR: 35,      // урон на соседних гексах
  MAX_TURNS: 12,      // после этого хода победу решает здоровье
  COST: { move: 8, run: 5, quick: 12, aim: 20, burst: 16, nade: 20, take: 12, wait: 1, toggleRun: 1, crouch: 2 },
                      // take в исходнике 4: быстрее любого выстрела, рывок к кейсу нечем было наказать
  TURN_MS: 45000,     // время на план
  FIRST_MS: 90000,    // время на план первого хода
  TICK_MS: 135,       // длительность такта на экране
  REPLAY_RATE: 0.55,  // скорость повтора
  LINK_WAIT_MS: 60000 // через сколько молчания предложить выйти из комнаты
};

const FLOOR = 0, WALL = 1, LOW = 2;

// Арены: нижняя половина и средний ряд глазами хоста, верх достраивается поворотом на 180°.
// . пол, # высокая стена, = низкий блок, $ кейс, @ старт, E выход. Чётные ряды по 9 гексов, нечётные по 8.
const ARENAS = [
  { name: 'Седьмая платформа', rows: [
    '#...$...#',
    '..#..#..',
    '.=.....=.',
    '.#.##...',
    '......=..',
    '..#...#.',
    'E.=.@....'] },
  { name: 'Диспетчерская', rows: [
    '..#.$.#..',
    '.......#',
    '..##.....',
    '=....##.',
    '...#.....',
    '.#...=..',
    '....@.#.E'] },
  { name: 'Ремзона', rows: [
    '.=..$..=.',
    '.##..##.',
    '.........',
    '#..##..=',
    '..=....#.',
    '....#...',
    '.E..@..=.'] },
];
const W = 9, H = 13;

function mulberry32(seed){
  let a = seed >>> 0;
  return function(){
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// --- гексы: odd-r, острый верх, индекс = ряд × ширина + колонка (как в C#) ---
const rowOf = (c) => Math.floor(c / W), colOf = (c) => c % W;
const inside = (c) => Number.isInteger(c) && c >= 0 && c < W * H;
const isVoid = (c) => (rowOf(c) & 1) === 1 && colOf(c) === W - 1;   // правый гекс нечётного ряда: пары по симметрии у него нет
const hx = (c) => 2 * colOf(c) + (rowOf(c) & 1);                     // удвоенная горизонталь: центры гексов в целых числах
function mirrorCell(c){
  if (!inside(c) || isVoid(c)) return -1;
  const r = rowOf(c);
  return (H - 1 - r) * W + (r & 1 ? W - 2 : W - 1) - colOf(c);
}
function dist(a, b){
  if (!inside(a) || !inside(b)) return 9999;
  const ar = rowOf(a), br = rowOf(b);
  const dq = colOf(a) - (ar >> 1) - (colOf(b) - (br >> 1)), dr = ar - br;
  return Math.max(Math.abs(dq + dr), Math.abs(dq), Math.abs(dr));
}
const NEAR = [];
for (let c = 0; c < W * H; c++){
  const list = [], row = rowOf(c), col = colOf(c), right = col + (row & 1);
  for (let r = Math.max(0, row - 1); r <= Math.min(row + 1, H - 1); r++){
    if (r === row){ if (col > 0) list.push(c - 1); if (col + 1 < W) list.push(c + 1); }
    else { const p = r * W + right; if (right > 0) list.push(p - 1); if (right < W) list.push(p); }
  }
  NEAR.push(list);
}
const neighbors = (c) => (inside(c) ? NEAR[c] : []);

// Преграда на луче между центрами. Касание вершины не считается, проход вдоль грани закрытого гекса — считается.
function clip(start, delta, radius, seg){
  if (delta === 0) return Math.abs(start) <= radius;
  if (delta < 0){ start = -start; delta = -delta; }
  seg[0] = Math.max(seg[0], (-radius - start) / delta);
  seg[1] = Math.min(seg[1], (radius - start) / delta);
  return seg[0] < seg[1];
}
const opaque = (t, crouched) => t === WALL || (crouched && t === LOW);
const seg = [0, 1];
function firstCover(cells, from, to, crouched, skipEnd){
  const x = hx(from), y = rowOf(from), dx = hx(to) - x, dy = rowOf(to) - y;
  const left = Math.max(0, Math.min(colOf(from), colOf(to)) - 1), right = Math.min(W - 1, Math.max(colOf(from), colOf(to)) + 1);
  let cover = -1, nearest = 1;
  for (let r = Math.min(y, y + dy); r <= Math.max(y, y + dy); r++)
    for (let k = left; k <= right; k++){
      const c = r * W + k;
      if (c === from || (skipEnd && c === to)) continue;
      if (!opaque(cells[c], crouched)) continue;
      const u = x - hx(c), v = 3 * (y - r);
      seg[0] = 0; seg[1] = 1;
      if (clip(u, dx, 1, seg) && clip(u + v, dx + 3 * dy, 2, seg) && clip(u - v, dx - 3 * dy, 2, seg) && seg[0] < nearest){
        nearest = seg[0]; cover = c;
      }
    }
  return cover;
}
const clear = (map, a, b, crouched) =>
  inside(a) && inside(b) && !opaque(map.cells[a], crouched) && firstCover(map.cells, a, b, !!crouched, false) < 0;

// --- бой ---
function buildMap(index){
  const A = ARENAS[((index % ARENAS.length) + ARENAS.length) % ARENAS.length];
  const cells = new Array(W * H).fill(LOW);         // закрытые гексы — LOW: пройти нельзя, огню не мешают
  const map = { arena: ARENAS.indexOf(A), name: A.name, cells, caseAt: -1, exits: [-1, -1], starts: [-1, -1] };
  A.rows.forEach((line, k) => {
    const r = 6 + k;
    for (let q = 0; q < line.length; q++){
      const c = r * W + q, t = line[q], m = mirrorCell(c);
      cells[c] = cells[m] = t === '#' ? WALL : t === '=' ? LOW : FLOOR;
      if (t === '$') map.caseAt = c;
      if (t === '@') map.starts = [c, m];
      if (t === 'E') map.exits = [c, m];
    }
  });
  return map;
}
function newFight(arena){
  const map = buildMap(arena || 0);
  const unit = (id) => ({ id, cell: map.starts[id], hp: CFG.HP, nades: CFG.NADES, hasCase: false, crouched: false, running: false });
  return { map, units: [unit(0), unit(1)], turn: 1 };
}
const copyMap = (m) => ({ ...m, cells: m.cells.slice() });
const copyFight = (f) => ({ map: copyMap(f.map), units: f.units.map(u => ({ ...u })), turn: f.turn });
const alive = (u) => u.hp > 0;
const isShot = (k) => k === 'quick' || k === 'aim' || k === 'burst';
const rounds = (o) => (o.k === 'burst' ? o.n || CFG.BURST : 1);
const walkable = (t) => t === FLOOR;

function cost(map, u, o){
  const C = CFG.COST;
  switch (o.k){
    case 'move': return inside(o.cell) && walkable(map.cells[o.cell]) ? (u.running ? C.run : C.move) : 0;
    case 'wait': return C.wait;
    case 'run': return C.toggleRun;
    case 'crouch': return C.crouch;
    case 'aim': return u.running ? 0 : C.aim;
    case 'burst': return u.running || rounds(o) < 2 || rounds(o) > 6 ? 0 : C.burst + (rounds(o) - CFG.BURST) * 4;
    case 'quick': return C.quick;
    case 'nade': return C.nade;
    case 'take': return C.take;
  }
  return 0;
}
// Причина отказа или пустая строка. Знает только видимое на начало хода, планов соперника не касается.
function check(fight, map, u, o, price){
  const foe = fight.units[1 - u.id];
  if (o.cell !== undefined && inside(o.cell) && isVoid(o.cell)) return 'За краем поля';
  if (o.k === 'move'){
    if (dist(u.cell, o.cell) !== 1) return 'Выбери соседнюю клетку';
    if (!price) return 'Здесь не пройти';
    return alive(foe) && foe.cell === o.cell ? 'Место занято' : '';
  }
  if (!price) return u.running ? 'Сначала остановись' : 'Режим недоступен';
  if (isShot(o.k)){
    const cell = o.lock === 'cell' ? o.cell : alive(foe) ? foe.cell : -1;
    if (!inside(cell) || cell === u.cell) return o.lock === 'cell' ? 'Выбери клетку для выстрела' : 'Соперник повержен';
    return dist(u.cell, cell) > CFG.RANGE ? 'Слишком далеко: карабин бьёт на ' + CFG.RANGE : '';
  }
  if (o.k === 'nade') return checkNade(map, u, o.cell);
  if (o.k === 'take') return checkTake(map, u, o.cell);
  return '';
}
function checkNade(map, u, to){
  if (u.nades <= 0) return 'Гранат больше нет';
  if (!inside(to) || map.cells[to] === WALL) return 'Сюда гранату не бросить';
  if (dist(u.cell, to) > CFG.NADE_RANGE) return 'Слишком далеко: граната летит на ' + CFG.NADE_RANGE;
  return firstCover(map.cells, u.cell, to, false, true) < 0 ? '' : 'На пути гранаты стена';
}
function checkTake(map, u, cell){
  if (dist(u.cell, cell) > 1) return 'Подойди к кейсу вплотную';
  return map.caseAt === cell && !u.hasCase ? '' : 'Кейса здесь нет';
}

// Проход по плану без соперника: призрак, расход и расписание приказов по тактам.
function compile(fight, plan, id){
  const ghost = { ...fight.units[id] };
  let map = fight.map, spent = 0, problem = '';
  const items = [];
  if (!alive(ghost)) return { ghost, spent, problem: 'Боец недоступен', items, map };
  for (const o of plan || []){
    const price = cost(map, ghost, o);
    problem = check(fight, map, ghost, o, price);
    if (!problem && price > CFG.AP - spent) problem = 'Не хватает ' + (price - (CFG.AP - spent)) + ' ОД';
    if (problem) break;
    items.push({ o, start: spent, cost: price, count: rounds(o), from: ghost.cell });
    spent += price;
    if (o.k === 'move') ghost.cell = o.cell;
    else if (o.k === 'nade') ghost.nades--;
    else if (o.k === 'take'){ map = copyMap(map); map.caseAt = -1; ghost.hasCase = true; }
    else if (o.k === 'run'){ ghost.crouched = false; ghost.running = !ghost.running; }
    else if (o.k === 'crouch'){ ghost.running = false; ghost.crouched = !ghost.crouched; }
  }
  return { ghost, spent, problem, items, map };
}

const percent = (value, rate) => Math.floor((value * rate + 50) / 100);
function shotRate(u, o, index){
  if (o.k === 'aim') return 100;
  if (o.k === 'quick') return u.running ? CFG.RUN_RATE : CFG.QUICK_RATE;
  return Math.max(CFG.BURST_MIN, CFG.BURST_RATE - CFG.BURST_DROP * index);
}

// Розыгрыш хода. plans[0] — хост, plans[1] — гость. Аргументы не меняются.
// Порядок внутри такта: движение, предметы и стойка, выстрелы и броски, общий урон, исход.
function resolve(fight, plans){
  const after = copyFight(fight), events = [], units = after.units, map = after.map;
  after.turn++;
  const line = [];
  for (let id = 0; id < 2; id++){
    for (const it of compile(fight, plans[id], id).items){
      let fired = 0;
      for (let k = 1; k <= it.cost; k++){
        const due = Math.floor(it.count * k / it.cost);
        if (due === fired) continue;
        const t = it.start + k;
        (line[t] = line[t] || []).push({ u: units[id], o: it.o, first: fired, count: due - fired, blocked: null });
        fired = due;
      }
    }
  }
  const stopped = [false, false];
  let hits = [], verdict = null, t = 1;
  const log = (u, k, to, text, target, amount, from) => {
    const e = { t, u: u.id, k, from: from === undefined ? u.cell : from, to, target: target ? target.id : -1, amount: amount || 0, text };
    events.push(e); return e;
  };
  const hurt = (u, target, amount, text, from) =>
    hits.push({ t, u: u.id, k: 'hit', from, to: target.cell, target: target.id, amount, text });

  for (; t <= CFG.TICKS; t++){
    const acts = line[t];
    if (acts){
      // 1. Движение: заявки обоих сверяются с одним и тем же снимком.
      const claims = [];
      for (const s of acts){
        if (!alive(s.u)) continue;
        if (s.o.k !== 'move'){ stopped[s.u.id] = false; continue; }
        if (stopped[s.u.id]) continue;
        if (dist(s.u.cell, s.o.cell) !== 1 || !walkable(map.cells[s.o.cell])) s.blocked = 'Путь перекрыт';
        else claims.push(s);
      }
      for (const s of claims) for (const other of claims) if (other !== s && other.o.cell === s.o.cell) s.blocked = 'Столкновение';
      for (const s of claims){
        const occupant = units.find(u => alive(u) && u.cell === s.o.cell);
        if (!occupant) continue;
        const next = claims.find(c => c.u === occupant);
        // Занявший гекс уходит в этот же такт — можно войти следом. Обмен местами запрещён.
        if (!next || next.blocked !== null || next.o.cell === s.u.cell) s.blocked = 'Место занято';
      }
      for (const s of acts){
        if (!alive(s.u) || s.o.k !== 'move' || stopped[s.u.id]) continue;
        if (s.blocked !== null){ stopped[s.u.id] = true; log(s.u, 'block', s.o.cell, s.blocked); }
        else { log(s.u, 'move', s.o.cell, s.u.running ? 'Бег' : 'Шаг'); s.u.cell = s.o.cell; }
      }
      // 2. Предметы и стойка. Одновременный захват кейса не достаётся никому.
      const takes = acts.filter(s => alive(s.u) && s.o.k === 'take');
      for (const s of takes) s.blocked = checkTake(map, s.u, s.o.cell);
      if (takes.length === 2 && takes[0].blocked === '' && takes[1].blocked === '' && takes[0].o.cell === takes[1].o.cell)
        takes[0].blocked = takes[1].blocked = 'Оба потянулись за кейсом';
      for (const s of acts){
        const u = s.u, k = s.o.k;
        if (!alive(u)) continue;
        if (k === 'take'){
          if (s.blocked){ log(u, 'block', s.o.cell, s.blocked); continue; }
          log(u, 'take', s.o.cell, 'Кейс подобран', null, 1); map.caseAt = -1; u.hasCase = true;
        } else if (k === 'wait') log(u, 'wait', u.cell, 'Ожидание');
        else if (k === 'run'){
          if (u.crouched) log(u, 'crouch', u.cell, 'Встал');
          u.crouched = false; u.running = !u.running;
          log(u, 'run', u.cell, u.running ? 'Бег' : 'Остановился', null, u.running ? 1 : 0);
        } else if (k === 'crouch'){
          if (u.running) log(u, 'run', u.cell, 'Остановился');
          u.running = false; u.crouched = !u.crouched;
          log(u, 'crouch', u.cell, u.crouched ? 'Присел' : 'Встал', null, u.crouched ? 1 : 0);
        }
      }
      // 3. Огонь. Урон копится и применяется после всех выстрелов такта.
      for (const s of acts){
        if (!alive(s.u)) continue;
        if (isShot(s.o.k)) for (let i = 0; i < s.count; i++) shoot(s.u, s.o, s.first + i);
        else if (s.o.k === 'nade') blast(s.u, s.o.cell);
      }
      if (hits.length){
        for (const h of hits){ units[h.target].hp = Math.max(0, units[h.target].hp - h.amount); events.push(h); }
        for (const u of units){
          if (alive(u)) continue;
          const h = hits.find(x => x.target === u.id);
          if (!h) continue;
          let text = 'Боец повержен';
          if (u.hasCase){ u.hasCase = false; map.caseAt = u.cell; text = 'Боец выронил кейс'; }
          log(units[h.u], 'down', u.cell, text, u, 0, h.from);
        }
        hits = [];
      }
    }
    verdict = outcome(after);
    if (verdict !== null) break;
  }
  return { after, events, verdict, duration: Math.min(t, CFG.TICKS) };

  function shoot(u, o, index){
    const foe = units[1 - u.id], fixed = o.lock === 'cell';
    const target = fixed ? (alive(foe) && foe.cell === o.cell ? foe : null) : foe;
    const to = fixed ? o.cell : foe.cell, range = dist(u.cell, to);
    const cover = firstCover(map.cells, u.cell, to, target ? target.crouched : false, false);
    log(u, 'shot', cover >= 0 ? cover : to, o.k, target, 1);
    if (range === 0 || range > CFG.RANGE){ log(u, 'miss', to, 'Цель вне дальности оружия', target); return; }
    if (cover >= 0){ log(u, 'block', cover, map.cells[cover] === LOW ? 'Цель присела за укрытием' : 'Пуля ушла в стену', target); return; }
    if (!target || !alive(target)){ log(u, 'miss', to, target ? 'Цель уже повержена' : 'Цели в клетке нет', target); return; }
    hurt(u, target, percent(CFG.DAMAGE, shotRate(u, o, index)), o.k, u.cell);
  }
  function blast(u, center){
    const problem = checkNade(map, u, center);
    if (problem){ log(u, 'block', center, problem); return; }
    u.nades--;
    log(u, 'nade', center, 'Бросок гранаты');
    log(u, 'blast', center, 'Взрыв', null, 0, center);
    for (const other of units)
      if (alive(other) && dist(center, other.cell) <= 1) hurt(u, other, other.cell === center ? CFG.NADE_CENTER : CFG.NADE_NEAR, 'nade', center);
  }
}
// null — бой идёт, 0 или 1 — победитель, 'draw' — оба погибли.
function outcome(f){
  const [a, b] = f.units;
  for (const u of f.units) if (alive(u) && u.hasCase && u.cell === f.map.exits[u.id]) return u.id;
  if (!alive(a)) return alive(b) ? 1 : 'draw';
  return alive(b) ? null : 0;
}
// Исход с учётом предела ходов (в исходнике предела нет).
function judge(fight){
  const v = outcome(fight);
  if (v !== null || fight.turn <= CFG.MAX_TURNS) return v;
  const d = fight.units[0].hp - fight.units[1].hp;
  return d > 0 ? 0 : d < 0 ? 1 : 'draw';
}

// --- пути ---
const FAR = 9999;
// Расстояния в шагах от клетки до всех остальных, blockCell — занятый гекс.
function flood(cells, from, blockCell){
  const d = new Array(W * H).fill(FAR); d[from] = 0;
  const q = [from];
  for (let i = 0; i < q.length; i++) for (const n of NEAR[q[i]])
    if (d[n] === FAR && walkable(cells[n]) && n !== blockCell){ d[n] = d[q[i]] + 1; q.push(n); }
  return d;
}
// Кратчайший путь; среди равных — ближайший к прямой, чтобы не петлял.
function path(fight, id, from, to){
  const foe = fight.units[1 - id], block = alive(foe) ? foe.cell : -1;
  if (!inside(to) || !walkable(fight.map.cells[to]) || to === block || to === from) return [];
  const d = flood(fight.map.cells, to, block);
  if (d[from] === FAR) return [];
  const ax = hx(from), ay = rowOf(from) * 1.732, bx = hx(to) - ax, by = rowOf(to) * 1.732 - ay;
  const out = []; let at = from;
  while (at !== to){
    let best = -1, off = Infinity;
    for (const n of NEAR[at]){
      if (d[n] !== d[at] - 1) continue;
      const o = Math.abs((hx(n) - ax) * by - (rowOf(n) * 1.732 - ay) * bx);
      if (o < off - 1e-9){ off = o; best = n; }
    }
    out.push(best); at = best;
  }
  return out;
}

// --- итог хода словами: почему попал, почему промазал ---
function explain(fight, res, me){
  const foe = 1 - me, ev = res.events, out = [];
  const lastMove = (id, t) => { let m = null; for (const e of ev) if (e.k === 'move' && e.u === id && e.t <= t) m = e; return m; };
  const cellAt = (id, t) => { const m = lastMove(id, t); return m ? m.to : fight.units[id].cell; };
  const visits = (id, cell) => { const e = ev.find(x => x.k === 'move' && x.u === id && x.to === cell); return e ? e.t : fight.units[id].cell === cell ? 0 : -1; };
  const sum = (id) => ev.reduce((s, e) => s + (e.k === 'hit' && e.target === id ? e.amount : 0), 0);
  const bump = ev.find(e => e.k === 'block' && e.text === 'Столкновение' && e.u === me);
  if (bump) out.push({ tone: 'warn', text: `Столкнулись на такте ${bump.t}: оба остались на местах.` });
  const tug = ev.find(e => e.k === 'block' && e.text === 'Оба потянулись за кейсом');
  if (tug) out.push({ tone: 'warn', text: 'Оба потянулись за кейсом, он остался лежать.' });
  const took = ev.find(e => e.k === 'take');
  if (took) out.push(took.u === me ? { tone: 'good', text: 'Кейс у тебя. Неси к своему выходу.' } : { tone: 'bad', text: 'Кейс у него. Не дай донести до выхода.' });

  const wide = ev.find(e => e.u === me && (e.k === 'miss' || (e.k === 'block' && e.text === 'Пуля ушла в стену')));
  if (wide){
    const m = lastMove(foe, wide.t);
    if (wide.k === 'block') out.push({ tone: 'warn', text: m ? `Он ушёл за стену на такте ${m.t}, твой выстрел был на ${wide.t}.` : `Выстрел на такте ${wide.t} попал в стену.` });
    else if (wide.text === 'Цели в клетке нет'){
      const v = visits(foe, wide.to);
      out.push({ tone: 'warn', text: v < 0 ? 'Ты стрелял на упреждение, но он туда не пошёл.' : v > wide.t ? `Рано: он зашёл в клетку на такте ${v}, выстрел был на ${wide.t}.` : `Поздно: он ушёл из клетки до такта ${wide.t}.` });
    } else if (wide.text === 'Цель вне дальности оружия') out.push({ tone: 'warn', text: `К такту ${wide.t} он отошёл дальше ${CFG.RANGE} клеток.` });
  }
  const mine = sum(foe), his = sum(me), got = ev.find(e => e.k === 'hit' && e.target === me);
  if (mine){
    const h = ev.find(e => e.k === 'hit' && e.target === foe && e.u === me);
    if (h) out.push({ tone: 'good', text: h.text === 'nade' ? `Граната достала его: −${mine}.` : `Попал на такте ${h.t}: −${mine}.` });
  }
  if (got){
    const m = lastMove(me, got.t);
    if (got.u === me) out.push({ tone: 'bad', text: `Тебя задело своей гранатой: −${his}.` });
    else if (got.text === 'nade') out.push({ tone: 'bad', text: `Его граната достала тебя: −${his}.` });
    else out.push({ tone: 'bad', text: m && !clear(fight.map, got.from, m.from) ? `Ты вышел из укрытия на такте ${m.t}, он попал на ${got.t}: −${his}.` : `Он попал на такте ${got.t}: −${his}.` });
  }
  if (!out.length) out.push({ tone: 'calm', text: cellAt(foe, 40) === fight.units[foe].cell && cellAt(me, 40) === fight.units[me].cell ? 'Оба выжидали.' : 'Без попаданий. Сменили позиции.' });
  return out;
}

// --- бот ---
// Не видит план игрока: на входе только бой. Строит правдоподобные планы за обоих, отбирает сильные
// планы соперника и выбирает свой, который лучше других отвечает на них в среднем.
const STYLES = {
  runner:  { name: 'Курьер',  goal: 4.5, hurt: 1.0, lead: 0.2 },   // рвётся к кейсу
  hunter:  { name: 'Стрелок', goal: 1.6, hurt: 1.25, lead: 0.2 },  // держит дистанцию и бьёт
  trapper: { name: 'Ловец',   goal: 2.6, hurt: 1.1, lead: 0.42 },   // простреливает проходы на упреждение
};
const SKILLS = [
  { name: 'Лёгкий',  mine: 20, his: 10, keep: 3,  noise: 34, spread: 14 },
  { name: 'Обычный', mine: 130, his: 60, keep: 12, noise: 5, spread: 7 },
  { name: 'Злой',    mine: 320, his: 130, keep: 26, noise: 1, spread: 4 },
];
function fields(fight){
  const cells = fight.map.cells, goal = fight.map.caseAt;
  return { toCase: goal >= 0 ? flood(cells, goal, -1) : null, toExit: [flood(cells, fight.map.exits[0], -1), flood(cells, fight.map.exits[1], -1)] };
}
function scoreFor(f, id, F, S){
  const v = judge(f), me = f.units[id], foe = f.units[1 - id];
  if (v === id) return 1000;
  if (v === 1 - id) return -1000;
  if (v === 'draw') return -120;
  let s = (me.hp - foe.hp) * S.hurt + me.nades * 8 - foe.nades * 8;
  const carry = (d) => 34 + Math.max(0, 12 - d) * 7;
  if (me.hasCase) s += carry(F.toExit[id][me.cell]);
  else if (foe.hasCase) s -= carry(F.toExit[1 - id][foe.cell]) + Math.min(14, dist(me.cell, f.map.exits[1 - id])) * 2;
  else {
    const to = F.toCase && f.map.caseAt >= 0 ? F.toCase : null;
    const mine = to ? to[me.cell] : dist(me.cell, f.map.caseAt), his = to ? to[foe.cell] : dist(foe.cell, f.map.caseAt);
    s += (Math.min(his, 12) - Math.min(mine, 12)) * S.goal;
  }
  return s;
}
// Случайный, но осмысленный план: подойти, выстрелить (по бойцу или в клетку), уйти; взять кейс; нести к выходу.
function draftPlan(fight, id, rnd, F, S){
  const me = fight.units[id], foe = fight.units[1 - id], map = fight.map, plan = [];
  let at = me.cell, left = CFG.AP, carrying = me.hasCase, nades = me.nades;
  const pick = (list) => list[Math.floor(rnd() * list.length)];
  const add = (o, price) => { if (price > left) return false; plan.push(o); left -= price; return true; };
  const walk = (to, limit) => {
    let n = 0;
    for (const c of path(fight, id, at, to)){ if (n >= limit || !add({ k: 'move', cell: c }, CFG.COST.move)) break; at = c; n++; }
    return n;
  };
  const near = (from, r) => { const d = flood(map.cells, from, foe.cell), l = []; for (let c = 0; c < d.length; c++) if (d[c] <= r) l.push(c); return l; };
  const guess = () => {                      // куда соперник, скорее всего, наступит
    const goal = foe.hasCase ? map.exits[1 - id] : map.caseAt >= 0 ? map.caseAt : at;
    const way = path(fight, 1 - id, foe.cell, goal);
    if (way.length && rnd() < 0.6) return way[Math.min(way.length - 1, Math.floor(rnd() * 4))];
    return rnd() < 0.4 ? foe.cell : pick(NEAR[foe.cell].filter(c => walkable(map.cells[c]) && !isVoid(c)).concat(foe.cell));
  };
  const fire = () => {
    const r = rnd();
    if (nades > 0 && r < 0.12){
      const to = rnd() < 0.5 ? foe.cell : guess();
      if (checkNade(map, { ...me, cell: at, nades }, to) === '' && dist(at, to) > 1 && add({ k: 'nade', cell: to }, CFG.COST.nade)){ nades--; return; }
    }
    const k = r < 0.5 ? 'aim' : r < 0.75 ? 'burst' : 'quick';
    const lead = rnd() < S.lead, to = lead ? guess() : foe.cell;
    if (to === at || dist(at, to) > CFG.RANGE) return;
    if (lead) add({ k, cell: to, lock: 'cell' }, CFG.COST[k]); else add({ k, target: 1 - id, lock: 'unit' }, CFG.COST[k]);
  };
  const mode = rnd();
  if (carrying && mode < 0.7){ if (rnd() < 0.3) fire(); walk(map.exits[id], 9); if (rnd() < 0.5) fire(); }
  else if (!carrying && map.caseAt >= 0 && mode < 0.4){
    const goal = map.caseAt, spots = NEAR[goal].filter(c => walkable(map.cells[c]) && c !== foe.cell).concat(goal);
    if (rnd() < 0.25) fire();
    if (dist(at, goal) > 1) walk(pick(spots), 9);
    if (dist(at, goal) <= 1 && add({ k: 'take', cell: goal }, CFG.COST.take)){ carrying = true; walk(map.exits[id], 9); }
    else fire();
  } else {
    const home = at;
    if (rnd() < 0.35) for (let n = Math.floor(rnd() * 3) * 4; n > 0; n--) add({ k: 'wait' }, 1);
    if (rnd() < 0.75) walk(pick(near(at, 1 + Math.floor(rnd() * 3))), 3);
    fire();
    if (rnd() < 0.65) walk(rnd() < 0.5 && home !== at ? home : pick(near(at, 2)), 3); else fire();
    if (left >= CFG.COST.quick && rnd() < 0.5) fire();
  }
  return plan;
}
function botPlan(fight, id, opt){
  const S = STYLES[(opt && opt.style) || 'hunter'], K = SKILLS[opt && opt.skill !== undefined ? opt.skill : 1];
  const rnd = mulberry32(((opt && opt.seed) || 1) * 7919 + fight.turn * 104729 + id * 31);
  const F = fields(fight), foe = 1 - id;
  const play = (mine, his) => resolve(fight, id === 0 ? [mine, his] : [his, mine]).after;
  const mine = [[]], his = [[]];
  while (mine.length < K.mine) mine.push(draftPlan(fight, id, rnd, F, S));
  while (his.length < K.his) his.push(draftPlan(fight, foe, rnd, F, STYLES.hunter));
  // Сильные планы соперника: лучшие против горстки моих.
  const probe = mine.slice(1, 7);
  const threats = his.map(p => ({ p, v: probe.reduce((s, m) => s + scoreFor(play(m, p), foe, F, STYLES.hunter), 0) }))
    .sort((a, b) => b.v - a.v).slice(0, K.keep).map(x => x.p);
  const rated = mine.map(m => {
    let v = 0, worst = Infinity;
    for (const p of threats){ const s = scoreFor(play(m, p), id, F, S); v += s; worst = Math.min(worst, s); }
    return { m, v: v / threats.length * 0.85 + worst * 0.15 + (rnd() - 0.5) * 2 * K.noise };
  }).sort((x, y) => y.v - x.v);
  // Среди почти равных планов — случайный: предсказуемого бота легко поймать на упреждении.
  const good = rated.filter(x => x.v >= rated[0].v - K.spread);
  const best = good[Math.floor(rnd() * good.length)].m;
  return compile(fight, best, id).items.map(it => it.o);
}

const CORE = { CFG, ARENAS, W, H, FLOOR, WALL, LOW, STYLES, SKILLS, mulberry32, rowOf, colOf, hx, inside, isVoid, mirrorCell, dist, neighbors,
  firstCover, clear, newFight, copyFight, alive, isShot, rounds, walkable, cost, check, checkNade, checkTake, compile, resolve, outcome, judge, flood, path, explain, draftPlan, fields, botPlan };
/* КОНЕЦ ЯДРА */
