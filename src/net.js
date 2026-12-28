// Сеть: комната на двоих по коду. Правила — в core.js, экраны — в main.js.
// Каждая сторона шлёт не команды, а снимок «где я сейчас». Потерянный, повторный или опоздавший снимок
// ничего не ломает: следующий всё чинит, старые отсеиваются по номеру. По сети идут только планы, бой считают оба.
const NET = (() => {
const RELAYS = ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt'];   // публичные ретрансляторы, работают оба сразу
const T = {
  BEAT: 2000,      // снимок в спокойном состоянии
  BUSY: 600,       // снимок, пока ждём ответа соперника
  QUIET: 7000,     // молчит дольше — «отключился»
  TAKEOVER: 12000, // молчит дольше — его место может занять другой, пришедший по ссылке
  NOHOST: 12000,   // хозяин не нашёлся — подсказать
  PING: 9000, DEAD: 16000, OPEN: 7000,   // проверка соединения с ретранслятором
  KEEP: 24 * 3600e3,
};
const ABC = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789', STORE = 'duel-240.room.';
const LOOK = { А: 'A', В: 'B', С: 'C', Е: 'E', Н: 'H', К: 'K', М: 'M', Р: 'P', Т: 'T', Х: 'X', У: 'Y' };
const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const random = (n) => crypto.getRandomValues(new Uint8Array(n));
const note = (name, info) => { if (NET.log) NET.log('event', 'net.' + name, info); };
// Код из ввода: можно вставить и ссылку целиком, кириллица-двойник превращается в латиницу.
function clean(raw){ let s = String(raw || ''); const i = s.indexOf('#j='); if (i >= 0) s = s.slice(i + 3); s = s.toUpperCase().replace(/[А-Я]/g, (c) => LOOK[c] || '?').replace(/[\s\-_.]/g, ''); return s.length === 6 && [...s].every((c) => ABC.includes(c)) ? s : ''; }
function newCode(){ let s = ''; while (s.length < 6){ const b = random(1)[0]; if (b < 248) s += ABC[b % 31]; } return s; }

// SHA-256 без ожиданий: отпечаток плана нужен сразу, а crypto.subtle отвечает только через Promise.
const words = (s) => s.match(/.{8}/g).map((x) => parseInt(x, 16) | 0);
const H0 = words('6a09e667bb67ae853c6ef372a54ff53a510e527f9b05688c1f83d9ab5be0cd19');
const K = words('428a2f9871374491b5c0fbcfe9b5dba53956c25b59f111f1923f82a4ab1c5ed5d807aa9812835b01243185be550c7dc372be5d7480deb1fe9bdc06a7c19bf174' +
  'e49b69c1efbe47860fc19dc6240ca1cc2de92c6f4a7484aa5cb0a9dc76f988da983e5152a831c66db00327c8bf597fc7c6e00bf3d5a7914706ca635114292967' +
  '27b70a852e1b21384d2c6dfc53380d13650a7354766a0abb81c2c92e92722c85a2bfe8a1a81a664bc24b8b70c76c51a3d192e819d6990624f40e3585106aa070' +
  '19a4c1161e376c082748774c34b0bcb5391c0cb34ed8aa4a5b9cca4f682e6ff3748f82ee78a5636f84c878148cc7020890befffaa4506cebbef9a3f7c67178f2');
function sha(text){
  const src = new TextEncoder().encode(text), n = src.length, b = new Uint8Array(((n + 72) >> 6) << 6), v = new DataView(b.buffer), h = H0.slice(), w = new Int32Array(64); b.set(src); b[n] = 128; v.setUint32(b.length - 4, n * 8);
  const r = (x, k) => (x >>> k) | (x << (32 - k));
  for (let o = 0; o < b.length; o += 64){
    for (let i = 0; i < 16; i++) w[i] = v.getInt32(o + i * 4); for (let i = 16; i < 64; i++){ const x = w[i - 15], y = w[i - 2]; w[i] = (w[i - 16] + (r(x, 7) ^ r(x, 18) ^ (x >>> 3)) + w[i - 7] + (r(y, 17) ^ r(y, 19) ^ (y >>> 10))) | 0; }
    let [A, B, C, D, E, F, G, H] = h; for (let i = 0; i < 64; i++){ const t = (H + (r(E, 6) ^ r(E, 11) ^ r(E, 25)) + ((E & F) ^ (~E & G)) + K[i] + w[i]) | 0, u = ((r(A, 2) ^ r(A, 13) ^ r(A, 22)) + ((A & B) ^ (A & C) ^ (B & C))) | 0; H = G; G = F; F = E; E = (D + t) | 0; D = C; C = B; B = A; A = (t + u) | 0; }
    [A, B, C, D, E, F, G, H].forEach((x, i) => { h[i] = (h[i] + x) | 0; });
  }
  return h.map((x) => (x >>> 0).toString(16).padStart(8, '0')).join('');
}

// --- бой по журналу планов ---
const digest = (f) => sha(JSON.stringify([f.turn, f.units.map((u) => [u.cell, u.hp, u.nades, u.hasCase]), f.map.caseAt, f.map.cells.join('')])).slice(0, 12);
const KINDS = ['move', 'quick', 'aim', 'burst', 'nade', 'take', 'wait'];
// Чужой план проверяется до расчёта: только известные приказы, в пределах ОД. Негодный превращается в пустой у обоих одинаково.
function legal(fight, plan, id){
  if (!Array.isArray(plan) || plan.length > CFG.AP) return []; const out = [];
  for (const o of plan){ if (!o || !KINDS.includes(o.k)) return []; const q = { k: o.k }; if (o.cell !== undefined){ if (!Number.isInteger(o.cell) || o.cell < 0 || o.cell >= CORE.W * CORE.H) return []; q.cell = o.cell; } if (o.lock !== undefined){ if (o.lock !== 'unit' && o.lock !== 'cell') return []; q.lock = o.lock; } if (o.target !== undefined) q.target = 1 - id; if (CORE.isShot(q.k) ? !q.lock || (q.lock === 'cell' && q.cell === undefined) : q.k !== 'wait' && q.cell === undefined) return []; out.push(q); }
  return CORE.compile(fight, out, id).problem ? [] : out;
}
const advance = (fight, plans) => { const res = CORE.resolve(fight, plans), v = res.verdict !== null ? res.verdict : CORE.judge(res.after); return { fight: res.after, over: v !== null }; };

// --- комната: чистая логика без сокетов и таймеров, её же гоняет net-test.mjs ---
class Room {
  // o: role 'h'|'g', build, now(), send(снимок), save(запись), emit(событие, данные), salt()
  constructor(o, saved){
    this.o = o; this.role = o.role; this.id = o.role === 'h' ? 0 : 1; const s = saved || {};
    this.sid = s.sid || o.salt().slice(0, 12); this.peer = s.peer || null; this.m = s.m || 0; this.arena = s.arena || 0; this.log = s.log || []; this.mine = s.mine || null; this.re = !!s.re; this.seq = s.seq || 0;
    this.fight = null; this.over = false; this.prev = null; this.last = {}; this.seen = o.now(); this.born = o.now(); this.alive = false; this.need = false; this.give = false; this.ready = false; this.closed = false; this.sent = -1e9; this.lost = -1; this.told = {};
    if (this.m){ this.rebuild(); if (s.prev) this.prev = s.prev; }
    this.need = this.role === 'g' && !this.fight;
  }
  rebuild(){ this.fight = CORE.newFight(this.arena); this.over = false; for (const p of this.log){ const a = advance(this.fight, p); this.fight = a.fight; this.over = a.over; } this.sum = digest(this.fight); }
  record(){ return { sid: this.sid, peer: this.peer, m: this.m, arena: this.arena, log: this.log, mine: this.mine, prev: this.prev, re: this.re, seq: this.seq, at: Date.now() }; }
  save(){ this.o.save(this.record()); }
  snapshot(){
    const s = { v: this.o.build, s: this.sid, n: this.seq = Math.max(this.seq + 1, Date.now()), r: this.role, w: this.peer, q: this.alive ? 1 : 0, m: this.m, a: this.arena };
    if (this.fight){ s.t = this.fight.turn; s.k = this.sum; if (this.mine){ s.c = this.mine.hash; s.l = this.mine.lock; if (this.mine.open) s.o = [this.mine.plan, this.mine.salt]; } if (this.prev) s.p = this.prev; if (this.re) s.x = 1; if (this.give) s.f = this.log; }
    if (this.need) s.need = 1; return s;
  }
  push(){ if (this.closed) return; this.sent = this.o.now(); this.o.send(this.snapshot()); }
  changed(){ this.save(); this.push(); }
  begin(m, arena){ this.m = m; this.arena = arena; this.log = []; this.mine = null; this.prev = null; this.re = false; this.ready = false; this.need = false; this.rebuild(); this.changed(); this.o.emit('start', { me: this.id, arena }); }
  adopt(m, arena, log){ this.m = m; this.arena = arena; this.log = log.map((p) => p.slice()); this.mine = null; this.prev = null; this.re = false; this.ready = false; this.need = false; this.rebuild(); this.changed(); this.o.emit('resume', this.view()); }
  view(){ return { me: this.id, arena: this.arena, log: this.log, over: this.over, mine: this.mine && this.mine.plan }; }
  commit(plan){
    if (!this.fight || this.over || this.mine || this.closed) return; const p = legal(this.fight, plan, this.id), salt = this.o.salt();
    this.mine = { plan: p, salt, hash: this.stamp(this.id, this.fight.turn, p, salt), lock: null, open: false }; if (this.foeHash) this.mine.lock = this.foeHash; this.changed();
  }
  stamp(id, turn, plan, salt){ return sha([this.m, turn, id, salt, JSON.stringify(plan)].join('|')); }
  cancel(){ if (!this.mine || this.mine.lock) return false; this.mine = null; this.changed(); return true; }
  rematch(){ if (!this.over) return; this.re = true; this.changed(); if (this.role === 'h' && this.foeRe === this.m) this.begin(this.m + 1, (this.arena + 1) % CORE.ARENAS.length); }
  bye(){ if (this.closed) return null; const s = this.snapshot(); s.bye = 1; this.closed = true; return s; }
  sleep(ms){ this.seen += ms; this.born += ms; }                            // сами спали: молчание соперника за это время не считается
  receive(s){
    if (this.closed || !s || s.r === this.role || typeof s.s !== 'string') return; const now = this.o.now();
    if (s.v !== this.o.build){ if (!this.told.old){ this.told.old = 1; this.o.emit('old'); } return; }
    if (this.role === 'g' && s.w && s.w !== this.sid){ this.born = now; if (!s.q) this.fullAt = 0; else if (!this.fullAt) this.fullAt = now; else if (now - this.fullAt > T.QUIET + 2000){ this.closed = true; this.o.emit('full'); } return; }
    if (this.role === 'g' && !s.w){ this.born = now; this.push(); return; }     // хозяин нас ещё не заметил
    if (s.n <= (this.last[s.s] || 0)) return; this.last[s.s] = s.n;
    if (this.role === 'h' && s.s !== this.peer){
      if (s.bye || (this.peer && now - this.seen < T.TAKEOVER)) return; const first = !this.peer; this.peer = s.s; this.foeHash = null; if (this.mine){ this.mine.lock = null; this.mine.open = false; } this.seen = now; this.alive = true; this.give = !first;
      if (first){ this.begin(1, this.arena); return; } this.changed();
    }
    if (this.role === 'g' && this.peer !== s.s) this.peer = s.s;
    this.seen = now; if (!this.alive){ this.alive = true; } if (this.lost >= 0){ this.lost = -1; this.o.emit('link', { state: 'ok' }); }
    if (s.bye){ this.closed = true; this.o.emit('gone'); return; }
    if (this.role === 'h' && !!s.need !== this.give){ this.give = !!s.need; if (this.give && this.mine){ this.mine.lock = null; this.mine.open = false; } if (this.give) this.push(); }
    if (this.role === 'g' && (!this.fight || s.m > this.m)){                    // новый бой или возврат без своей записи
      if (s.f) this.adopt(s.m, s.a, s.f); else if (s.t === 1) this.begin(s.m, s.a); else if (!this.need){ this.need = true; this.push(); } if (!this.fight || s.m !== this.m) return;
    }
    if (!this.fight || s.m !== this.m) return;
    if (s.t < this.fight.turn && now - this.sent > 250) this.push();             // соперник отстал на ход: ему нужен наш прошлый план
    this.foeRe = s.x ? s.m : 0; if (s.x && !this.told['x' + s.m]){ this.told['x' + s.m] = 1; this.o.emit('foeRematch'); }
    if (this.role === 'h' && this.over && this.re && s.x){ this.begin(this.m + 1, (this.arena + 1) % CORE.ARENAS.length); return; }
    const t = this.fight.turn, open = s.t === t ? s.o && { c: s.c, o: s.o } : s.p && s.p.t === t ? { c: s.p.c, o: s.p.o } : null;
    if (s.t === t){
      if (s.k !== this.sum && this.told.fixed !== this.m + '.' + t){ if (this.role === 'g'){ if (s.f){ note('desync', t); this.told.fixed = this.m + '.' + t; this.adopt(s.m, s.a, s.f); } else if (!this.need){ this.need = true; this.push(); } } return; }
      this.need = false; let dirty = false; this.foeHash = s.c || null; const M = this.mine;
      if (M && !M.open){ if (M.lock !== this.foeHash){ M.lock = this.foeHash; dirty = true; } if (M.lock && s.l === M.hash){ M.open = true; dirty = true; } }
      if (!!s.c !== this.ready){ this.ready = !!s.c; this.o.emit('foeReady', this.ready); } if (dirty) this.changed();
    }
    if (open && this.mine && this.mine.lock && open.c === this.mine.lock){
      const [plan, salt] = open.o; if (this.stamp(1 - this.id, t, plan, salt) !== open.c){ note('fault', 'план не совпал с отпечатком'); return; }
      this.finish(legal(this.fight, plan, 1 - this.id));
    }
  }
  finish(foePlan){
    const M = this.mine, plans = this.id === 0 ? [M.plan, foePlan] : [foePlan, M.plan], a = advance(this.fight, plans);
    this.prev = { t: this.fight.turn, c: M.hash, o: [M.plan, M.salt] }; this.log.push(plans); this.fight = a.fight; this.over = a.over; this.sum = digest(a.fight); this.mine = null; this.foeHash = null; this.ready = false; this.changed(); this.o.emit('turn', plans);
  }
  tick(){
    if (this.closed) return; const now = this.o.now(), quiet = now - this.seen, busy = (this.mine && this.foeHash) || this.need || this.re || !this.peer && this.role === 'g'; if (now - this.sent >= (busy ? T.BUSY : T.BEAT)) this.push();
    if (this.peer && this.fight && quiet > T.QUIET){ this.alive = false; const left = Math.max(0, Math.ceil((CFG.LINK_WAIT_MS - quiet) / 1000)); if (left !== this.lost){ this.lost = left; this.o.emit('link', { state: 'foe', sec: left }); } }
    if (this.role === 'g' && !this.fight && now - this.born > T.NOHOST && !this.told.nohost){ this.told.nohost = 1; this.o.emit('nohost'); }
  }
}

// --- MQTT 3.1.1 поверх WebSocket: подключиться, подписаться, слать и принимать без подтверждений ---
class Relay {
  constructor(url, sub, onData){ this.url = url; this.sub = sub; this.onData = onData; this.fails = 0; this.up = false; this.off = false; this.open(); }
  open(){
    if (this.off) return; clearTimeout(this.timer); this.up = false; this.buf = new Uint8Array(0); this.heard = this.asked = performance.now(); let ws; try { ws = this.ws = new WebSocket(this.url, 'mqtt'); } catch (e) { this.retry(); return; } ws.binaryType = 'arraybuffer';
    ws.onopen = () => { if (this.ws === ws) this.packet(0x10, [...str('MQTT'), 4, 2, 0, 30, ...str('d' + hex(random(8)))]); };
    ws.onmessage = (e) => { if (this.ws === ws){ this.heard = performance.now(); this.take(new Uint8Array(e.data)); } }; ws.onclose = ws.onerror = () => { if (this.ws === ws) this.retry(); };
  }
  retry(){ const ws = this.ws; this.ws = null; if (ws){ ws.onclose = ws.onerror = ws.onmessage = ws.onopen = null; try { ws.close(); } catch (e) {} } if (this.up) note('relay.down', this.url); this.up = false; clearTimeout(this.timer); if (!this.off) this.timer = setTimeout(() => this.open(), Math.min(8000, 400 * 2 ** this.fails++) * (0.7 + Math.random() * 0.6)); }
  packet(head, body){ if (!this.ws || this.ws.readyState !== 1) return; let n = body.length; const len = []; do { let b = n % 128; n = n >> 7; if (n) b |= 128; len.push(b); } while (n); const p = new Uint8Array(1 + len.length + body.length); p[0] = head; p.set(len, 1); p.set(body, 1 + len.length); this.ws.send(p); }
  take(d){
    const b = new Uint8Array(this.buf.length + d.length); b.set(this.buf); b.set(d, this.buf.length); let i = 0;
    for (;;){ let k = i + 1, n = 0, m = 1, x = 128; while (x & 128){ if (k >= b.length || m > 2097152) { this.buf = b.slice(i); return; } x = b[k++]; n += (x & 127) * m; m *= 128; } if (k + n > b.length) break; this.handle(b[i] >> 4, b[i], b.subarray(k, k + n)); i = k + n; if (i >= b.length) break; }
    this.buf = b.slice(i);
  }
  handle(type, head, p){ if (type === 2){ if (p[1]) { this.retry(); return; } this.packet(0x82, [0, 1, ...str(this.sub), 0]); } else if (type === 9){ if (p[2] === 128){ this.retry(); return; } this.up = true; this.fails = 0; note('relay.up', this.url); if (this.onUp) this.onUp(); } else if (type === 3){ const n = (p[0] << 8) + p[1]; this.onData(p.slice(2 + n + (head & 6 ? 2 : 0))); } }
  publish(topic, data){ if (this.up){ const t = str(topic), b = new Uint8Array(t.length + data.length); b.set(t); b.set(data, t.length); this.packet(0x30, b); } }
  tick(){ const now = performance.now(); if (!this.ws) return; if (now - this.heard > (this.up ? T.DEAD : T.OPEN)){ this.retry(); return; } if (this.up && now - Math.max(this.heard, this.asked) > T.PING){ this.asked = now; this.packet(0xc0, []); } }
  wake(){ if (this.off) return; if (!this.ws || this.ws.readyState > 1){ this.fails = 0; this.open(); } else if (this.up){ this.asked = performance.now(); this.heard = this.asked - T.DEAD + 3000; this.packet(0xc0, []); } }
  close(){ this.off = true; clearTimeout(this.timer); const ws = this.ws; this.ws = null; if (ws){ ws.onclose = ws.onerror = ws.onmessage = null; try { ws.close(); } catch (e) {} } }
}
const str = (s) => { const b = new TextEncoder().encode(s); return [b.length >> 8, b.length & 255, ...b]; };

// --- адрес канала и ключ из кода комнаты: ретрансляторы видят только шифротекст ---
async function unlock(code){
  const raw = await crypto.subtle.importKey('raw', new TextEncoder().encode(code), 'PBKDF2', false, ['deriveBits']), bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode('duel-240/room/1'), iterations: 150000 }, raw, 384));
  return { topic: 'd240/' + hex(bits.slice(32)), key: await crypto.subtle.importKey('raw', bits.slice(0, 32), 'AES-GCM', false, ['encrypt', 'decrypt']) };
}
async function seal(key, obj){ const iv = random(12), ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(obj)))), out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12); return out; }
async function unseal(key, data){ try { return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: data.slice(0, 12) }, key, data.slice(12)))); } catch (e) { return null; } }

// --- одна живая комната на вкладку ---
let S = null;
const readRoom = (code, role) => { try { const r = JSON.parse(localStorage.getItem(STORE + code + '.' + role)); return r && Date.now() - r.at < T.KEEP ? r : null; } catch (e) { return null; } };
const dropRoom = (code, role) => { try { localStorage.removeItem(STORE + code + '.' + role); } catch (e) {} };
function sweep(){ try { for (const k of Object.keys(localStorage)) if (k.startsWith(STORE)){ const r = JSON.parse(localStorage.getItem(k)); if (!r || Date.now() - r.at > T.KEEP) localStorage.removeItem(k); } } catch (e) {} }
// Место в комнате держит одна вкладка. Так две вкладки одного браузера не станут одним и тем же игроком.
function claim(code, role, wait){ if (!navigator.locks) return Promise.resolve(() => {}); return new Promise((done) => { const c = new AbortController(), t = wait ? setTimeout(() => c.abort(), wait) : 0; navigator.locks.request('duel-240.' + code + '.' + role, wait ? { signal: c.signal } : { ifAvailable: true }, (l) => { clearTimeout(t); if (!l){ done(null); return; } return new Promise((free) => done(free)); }).catch(() => done(null)); }); }
function open(code, ev, pick){
  leave(); sweep(); const me = S = { code, ev, relays: [], room: null, free: null, off: false }; let lastTick = performance.now(), down = false, chain = Promise.resolve();
  (async () => {
    const [sec, seat] = await Promise.all([unlock(code), pick()]); if (me.off){ if (seat.free) seat.free(); return; } me.free = seat.free; me.role = seat.role; const saved = seat.fresh ? null : readRoom(code, seat.role); try { sessionStorage.setItem(STORE + code, seat.role); } catch (e) {}
    const mine = sec.topic + '/' + seat.role, theirs = sec.topic + '/' + (seat.role === 'h' ? 'g' : 'h');
    me.wire = async (snap) => { const data = await seal(sec.key, snap); for (const r of me.relays) r.publish(mine, data); };
    const room = me.room = new Room({ role: seat.role, build: NET.build, now: () => performance.now(), salt: () => hex(random(16)), send: me.wire, save: (r) => { if (seat.free) try { localStorage.setItem(STORE + code + '.' + seat.role, JSON.stringify(r)); } catch (e) {} },
      emit: (name, d) => { if (me.off) return; if (name !== 'link') note(name, d === undefined || typeof d === 'object' ? '' : d); if (name === 'full' || name === 'gone'){ shut(me, name === 'gone'); } ev[name](d); } }, saved || (seat.arena !== undefined ? { arena: seat.arena } : null));
    me.relays = NET.relays.map((url) => { const r = new Relay(url, theirs, (d) => { chain = chain.then(() => unseal(sec.key, d)).then((s) => { if (s && !me.off) room.receive(s); }).catch((e) => note('fault', e.message)); }); r.onUp = () => room.push(); return r; });
    room.save(); if (room.fight) ev.resume(room.view()); else if (seat.role === 'h') ev.lobby({ code });
    me.clock = setInterval(() => { const now = performance.now(), gap = now - lastTick; lastTick = now; if (gap > 3000) room.sleep(gap); for (const r of me.relays) r.tick(); const up = me.relays.some((r) => r.up); if (up) me.downAt = 0; else if (!me.downAt) me.downAt = now; const bad = !up && now - me.downAt > 2500; if (bad !== down){ down = bad; ev.link({ state: down ? 'self' : 'ok' }); room.lost = -1; } if (!down) room.tick(); else room.sleep(gap > 3000 ? 0 : gap); }, 200);
  })().catch((e) => { note('fault', e.message); if (!me.off) ev.fail(); });
}
function shut(me, forget){ if (!me || me.off) return; me.off = true; clearInterval(me.clock); setTimeout(() => me.relays.forEach((r) => r.close()), 900); if (forget && me.role && me.free) dropRoom(me.code, me.role); if (me.free) me.free(); if (S === me) S = null; }
function leave(){ const me = S; if (!me) return; const b = me.room && me.room.bye(); if (b) for (const ms of [0, 250, 600]) setTimeout(() => { b.n = ++me.room.seq; me.wire(b); }, ms); shut(me, true); S = null; }

return {
  relays: RELAYS.slice(), build: 'dev', log: null, T, Room, sha, clean, digest, legal, newCode,
  host(ev, arena){ const code = newCode(); open(code, ev, async () => ({ role: 'h', fresh: true, arena, free: await claim(code, 'h', 500) })); return code; },
  // Вошёл по ссылке: эта вкладка уже играла здесь — вернуться на своё место; нет — занять свободное место гостя.
  join(code, ev){ open(code, ev, async () => { let hint = null; try { hint = sessionStorage.getItem(STORE + code); } catch (e) {}
    if (hint){ const free = await claim(code, hint, 1500); if (free) return { role: hint, free }; } if (readRoom(code, 'h')){ const free = await claim(code, 'h'); if (free) return { role: 'h', free }; } const free = await claim(code, 'g'); return { role: 'g', free, fresh: !free }; }); },
  commit(turn, plan){ if (S && S.room) S.room.commit(plan); }, cancel(){ return !!(S && S.room && S.room.cancel()); }, rematch(){ if (S && S.room) S.room.rematch(); }, leave,
  fight(){ return S && S.room && S.room.fight; }, wake(){ if (S) S.relays.forEach((r) => r.wake()); }, info(){ return S && { code: S.code, role: S.role, relays: S.relays.map((r) => r.up), turn: S.room && S.room.fight && S.room.fight.turn, sum: S.room && S.room.sum, alive: S.room && S.room.alive }; },
};
})();
