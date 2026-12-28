// Игра: экраны, планирование, таймер, розыгрыш, ввод. Правила — в core.js, картинка — в scene.js, сеть — в net.js.
(() => {
const NAME = 'duel-240', SAVE_KEY = NAME + '.v1', $ = (id) => document.getElementById(id), T0 = performance.now();
let skew = 0; const now = () => performance.now() + skew;            // skew двигает DUEL_240.drive()
function log(kind, name, info){ console.log('[game] ' + JSON.stringify({ t: +((now() - T0) / 1000).toFixed(3), kind, name, info: info === undefined ? '' : String(info) })); }
const load = () => { try { return JSON.parse(localStorage.getItem(SAVE_KEY)) || {}; } catch (e) { return {}; } };
const G = {
  save: Object.assign({ muted: false, skill: 1, arena: 0, played: 0, wins: 0 }, load()),
  phase: 'menu', screen: 'menu', mode: 'bot', me: 0, fight: null, plan: [], tool: null, foePlan: null, foeName: 'Бот', deadline: 0,
  last: null, play: null, hp: [CFG.HP, CFG.HP], stats: null, hover: -1, texts: [], bundle: 0, bot: null, seed: 1, hint: 0,
};
const save = () => { try { localStorage.setItem(SAVE_KEY, JSON.stringify(G.save)); } catch (e) {} };
const buzz = (p) => { try { if (navigator.vibrate && !G.save.muted) navigator.vibrate(p); } catch (e) {} };
const snd = (n) => { SND.play(n); log('sound', n); };
const icon = (n, c) => `<svg${c ? ` class="${c}"` : ''}><use href="#i-${n}"/></svg>`;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const foe = () => 1 - G.me;
const myName = () => 'Ты';

// --- экраны ---
const HOW = `
  <div class="how"><svg viewBox="0 0 64 52"><path d="M4 40h22m0 0-7-6m7 6-7 6" stroke="#26d3bf" stroke-width="5" fill="none" stroke-linecap="round" stroke-linejoin="round"/><path d="M60 12H38m0 0 7-6m-7 6 7 6" stroke="#ff5b45" stroke-width="5" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg><div><b>Ходите одновременно</b><span>Оба втайне ставят действия на ${CFG.AP} ОД. Потом планы играются разом.</span></div></div>
  <div class="how"><svg viewBox="0 0 64 52"><path d="M44 8 58 16v17L44 41 30 33V16z" fill="none" stroke="#ffbd33" stroke-width="4"/><path d="M2 46 38 27" stroke="#ffbd33" stroke-width="4" stroke-dasharray="7 5"/><circle cx="44" cy="24" r="4" fill="#ff5b45"/></svg><div><b>Угадай, где он будет</b><span>Тап по сопернику: пуля летит за ним. Выстрел в клетку ловит того, кто туда зайдёт.</span></div></div>
  <div class="how"><svg viewBox="0 0 64 52"><path d="M4 34h56v12H4z" fill="#5d7788"/><path d="M4 28h56v8H4z" fill="#b4c8d2"/><circle cx="46" cy="14" r="8" fill="#ff5b45"/><path d="M8 8 30 24" stroke="#ffbd33" stroke-width="4" stroke-dasharray="7 5"/><path d="m26 14 8 14M36 15 22 27" stroke="#fff" stroke-width="4" stroke-linecap="round"/></svg><div><b>Выбей ему ${CFG.HP} здоровья</b><span>Стреляй и прячься за стену в тот же ход. После ${CFG.MAX_TURNS} ходов побеждает тот, у кого здоровья больше.</span></div></div>`;
const hexIcon = (fill, more) => `<svg viewBox="0 0 30 30"><path d="M15 1 27.5 8v14L15 29 2.5 22V8z" fill="${fill}"/>${more || ''}</svg>`;
const LEGEND = `<div class="legend">${hexIcon('#b4c8d2', '<path d="M2.5 15v7L15 29l12.5-7v-7L15 22z" fill="#34454f"/><path d="M15 5 23.5 9.7v6L15 20l-8.5-4.3v-6z" fill="#4f6473"/>')}<span><b>Стена.</b> Не пройти и не прострелить</span>
  ${hexIcon('#c4bba7', '<path d="M15 6 23 10.5v9L15 24l-8-4.5v-9z" fill="#5f9440"/>')}<span><b>Клумба.</b> Не пройти, но пули летят поверх</span>
  ${hexIcon('#5fc9bc', '<circle cx="15" cy="15" r="3" fill="#fff"/>')}<span><b>Сюда дойдёшь,</b> и он тебя сейчас не видит</span>
  ${hexIcon('#b5cfc6', '<circle cx="15" cy="15" r="4" fill="#f0402c"/>')}<span><b>Сюда дойдёшь,</b> но он это место простреливает</span>
  ${hexIcon('#f6c56b', '<g fill="#c22a16"><ellipse cx="12" cy="17" rx="2.4" ry="4"/><ellipse cx="18" cy="12" rx="2.4" ry="4"/></g>')}<span><b>Следы:</b> сюда он успеет до твоего выстрела</span></div>`;
const soundBtn = () => `<button class="quiet" data-act="mute">${icon(G.save.muted ? 'mute' : 'sound')}${G.save.muted ? 'Звук: выкл' : 'Звук: вкл'}</button>`;
function goto(name, data){
  G.screen = name; log('screen', name); awake(); const ov = $('overlay'), card = $('card'), fr = $('frame');
  fr.classList.toggle('menu', !G.fight || G.phase === 'menu'); ov.className = name === 'game' ? '' : 'on' + (['help', 'pause', 'join', 'host', 'full', 'old', 'fail'].includes(name) ? ' dim' : '');
  if (name === 'game'){ layout(); return; }
  if (name === 'menu') card.innerHTML = `<h1>Дуэль <span>240</span></h1><p>Угадай, куда он пойдёт. Планы втайне, ход одновременно.</p>
    <button class="primary" data-act="host">Создать бой с другом</button><button data-act="join">Войти по коду</button><hr>
    <button data-act="bot">Бой с ботом</button>
    <div class="seg">${CORE.SKILLS.map((s, i) => `<button data-act="skill" data-v="${i}" class="${i === G.save.skill ? 'on' : ''}">${s.name}</button>`).join('')}</div>
    <div class="row"><button class="quiet" data-act="help">Как играть</button>${soundBtn()}</div>`;
  else if (name === 'help') card.innerHTML = `<h2>Как играть</h2>${HOW}${LEGEND}<button class="primary" data-act="back">Понятно</button>`;
  else if (name === 'pause') card.innerHTML = `<h2>${G.mode === 'net' ? 'Бой идёт' : 'Пауза'}</h2>${G.mode === 'net' ? '<p>Таймер не останавливается.</p>' : ''}<button class="primary" data-act="back">Вернуться в бой</button><button data-act="help">Как играть</button>${G.mode === 'bot' ? '<button data-act="again">Начать заново</button>' : ''}<div class="row">${soundBtn()}<button class="quiet" data-act="leave">Выйти в меню</button></div>`;
  else if (name === 'host') card.innerHTML = `<h2>Комната открыта</h2><p>Отправь ссылку сопернику и вернись сюда. Бой начнётся, как только он войдёт.</p><div class="code-big">${data.code}</div><button class="primary" data-act="share">Отправить ссылку</button><p class="dots">Ждём соперника</p>${HOW}<button class="quiet" data-act="leave">Закрыть комнату</button>`;
  else if (name === 'join') card.innerHTML = `<h2>${data && data.busy ? 'Подключаемся' : 'Войти по коду'}</h2>${data && data.busy ? `<div class="code-big">${esc(data.code)}</div><p class="${data.lost ? 'warn' : 'dots'}">${data.lost ? 'Хозяин комнаты пока не в игре. Попроси вернуться на страницу: бой начнётся сам. Если не помогло, проверь код.' : 'Соединяем с соперником'}</p>${HOW}` : '<input class="code" id="code" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="ABC234" aria-label="Код комнаты"><button class="primary" data-act="enter">Подключиться</button>'}<button class="quiet" data-act="leave">Назад</button>`;
  else if (name === 'full') card.innerHTML = '<h2>В комнате уже двое</h2><p>Попроси новую ссылку или создай свой бой.</p><button class="primary" data-act="host">Создать бой</button><button class="quiet" data-act="leave">В меню</button>';
  else if (name === 'old') card.innerHTML = '<h2>Игра обновилась</h2><p>У вас с соперником разные версии. Обновите страницу оба: бой не потеряется.</p><button class="primary" data-act="reload">Обновить</button><button class="quiet" data-act="leave">В меню</button>';
  else if (name === 'fail') card.innerHTML = '<h2>Комната не открылась</h2><p>Браузер не дал включить шифрование. Открой ссылку в обычном Chrome или Safari.</p><button class="primary" data-act="leave">В меню</button>';
  else if (name === 'end'){ card.innerHTML = endCard(data); layout(); }
}
function endCard(d){
  const S = G.stats, a = G.me, b = foe(), pc = (i) => S.shots[i] ? Math.round(100 * S.hits[i] / S.shots[i]) + '%' : '—';
  const title = d.v === 'draw' ? ['Ничья', ''] : d.v === a ? ['Победа', 'win'] : ['Поражение', 'lose'];
  return `<h2 class="${title[1]}">${title[0]}</h2><p>${d.why}</p><div class="stat"><span></span><b class="m">${esc(myName())}</b><b class="f">${esc(G.foeName)}</b><span>Нанёс урона</span><b>${S.dmg[a]}</b><b>${S.dmg[b]}</b><span>Точность</span><b>${pc(a)}</b><b>${pc(b)}</b><span>Ходов</span><b>${G.last.fight.turn}</b><b></b></div>
    ${G.mode === 'net' && G.alone ? '<p>Соперник вышел из комнаты.</p>' : `<button class="primary" data-act="rematch" ${G.rematch ? 'disabled' : ''}>${G.mode === 'net' ? (G.rematch ? 'Ждём соперника…' : G.foeRematch ? 'Принять реванш' : 'Реванш') : 'Ещё бой'}</button>`}<div class="row"><button data-act="endreplay">${icon('replay')}Повтор</button><button data-act="leave">Меню</button></div>`;
}
$('card').addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]'); if (!b) return; const act = b.dataset.act; SND.init(); snd('tap'); log('input', 'button', act);
  if (act === 'bot') startBot(); else if (act === 'skill'){ G.save.skill = +b.dataset.v; save(); goto('menu'); }
  else if (act === 'help') { G.backTo = G.screen; goto('help'); } else if (act === 'back') goto(G.screen === 'help' && G.backTo !== 'pause' && !inFight() ? 'menu' : 'game');
  else if (act === 'mute'){ G.save.muted = !G.save.muted; SND.mute(G.save.muted); save(); goto(G.screen); } else if (act === 'again') startBot(); else if (act === 'rematch') rematch(); else if (act === 'endreplay'){ goto('game'); replay(true); }
  else if (act === 'leave') leave(); else if (act === 'host') hostRoom(); else if (act === 'join'){ goto('join'); setTimeout(() => $('code') && $('code').focus(), 60); }
  else if (act === 'enter') joinRoom($('code').value); else if (act === 'share') share(); else if (act === 'reload') location.reload();
});
$('card').addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.id === 'code') joinRoom(e.target.value); e.stopPropagation(); });
const inFight = () => ['plan', 'wait', 'play'].includes(G.phase);
let toastAt = 0; function toast(t){ $('toast').textContent = t; $('toast').classList.add('on'); $('frame').classList.add('toasting'); toastAt = now() + 1900; }
let bannerAt = 0; function banner(t, c){ const b = $('banner'); b.classList.remove('on'); void b.offsetWidth; b.textContent = t; b.style.color = c || '#fff'; b.classList.add('on'); bannerAt = now() + 1000; }
function note(list, cls){ const n = $('note'); n.className = cls || (list && list.length ? list[0].tone : 'none'); $('note-t').innerHTML = (list || []).map(x => x.text).join(' '); $('b-replay').style.display = G.last && G.phase === 'plan' ? '' : 'none'; }

// Итог хода: сначала кто сколько потерял, потом причина.
function turnNote(){ const L = G.last; if (!L){ note([], 'none'); return; } const [he, my] = L.lost, tag = (c, who, n) => n ? `<i class="${c}">${who} −${n}</i>` : ''; note([{ text: tag('hit-foe', 'ему', he) + tag('hit-me', 'тебе', my) + L.why[0].text }], he > my ? 'good' : my > he ? 'bad' : L.why[0].tone); }
// --- бой ---
function startBot(){
  G.mode = 'bot'; G.me = 0; G.seed = Math.floor(Date.now() / 7) % 1e6; const st = Object.keys(CORE.STYLES), s = st[G.seed % 3]; G.bot = { style: s, skill: G.save.skill, seed: G.seed };
  G.foeName = 'Бот'; startMatch(G.save.arena++ % CORE.ARENAS.length); save();
}
const blank = () => ({ shots: [0, 0], hits: [0, 0], dmg: [0, 0] });
function startMatch(arena){
  G.fight = CORE.newFight(arena); G.last = null; G.rematch = G.foeRematch = G.alone = G.foeReady = false; G.stats = blank(); G.hp = G.fight.units.map(u => u.hp); G.texts = [];
  SCENE.setFight(G.fight, G.me); SCENE.zoomTo(1, null); log('event', 'match.start', `mode=${G.mode} arena=${arena} me=${G.me}`); $('foe-name').textContent = G.foeName; $('me-name').textContent = myName();
  beginTurn(); goto('game'); banner(G.fight.map.name.length > 13 ? 'К бою' : G.fight.map.name, '#ffbd33');
}
function beginTurn(){
  G.phase = 'plan'; G.plan = []; G.tool = null; G.play = null; G.hover = -1; G.deadline = now() + (G.fight.turn === 1 ? CFG.FIRST_MS : CFG.TURN_MS); G.beep = 0; G.foePlan = null; $('frame').classList.remove('play', 'replay');
  log('event', 'turn.start', G.fight.turn); if (G.fight.turn > 1){ snd('turn'); banner('Ход ' + G.fight.turn); }
  if (G.mode === 'bot'){ const f = G.fight; setTimeout(() => { if (G.fight === f && !G.foePlan) G.foePlan = CORE.botPlan(f, 1, G.bot); }, 30); }
  SND.hush(false); refresh(); hint(); layout();
}
// Подсказки первых боёв: одна строка за раз, исчезают после действия.
function hint(){
  if (G.phase !== 'plan') return; const teach = G.save.played < 2 && G.fight.turn <= 2;
  if (!teach){ turnNote(); return; }
  const c = comp(), f = G.fight.units[foe()], l = CFG.AP - c.spent, shot = G.plan.some(o => CORE.isShot(o.k) || o.k === 'nade'), open = CORE.dist(c.ghost.cell, f.cell) <= CFG.RANGE && CORE.clear(c.map, c.ghost.cell, f.cell, false); let t;
  if (G.last && !G.plan.length){ turnNote(); return; }
  if (!G.plan.length) t = open ? '<b>Коснись соперника</b>, чтобы выстрелить, или <b>бирюзовой клетки</b>, чтобы пойти.' : '<b>Коснись бирюзовой клетки</b>, чтобы пойти. Красная точка: там он тебя видит.';
  else if (!shot && open && l >= CFG.COST.quick) t = 'Он на виду. <b>Коснись соперника</b>, чтобы выстрелить с новой точки.';
  else if (!shot && l >= CFG.COST.quick) t = 'Отсюда его не видно. <b>Иди дальше</b> или поймай его: выбери выстрел и коснись клетки.';
  else if (shot && l >= CFG.COST.move) t = 'Остались ОД: <b>отойди за стену</b>, чтобы не поймать ответ.';
  else t = 'План готов. <b>Коснись себя</b>, чтобы посмотреть его ещё раз, или жми <b>«Готов»</b>.';
  note([{ text: t }], 'warn');
}
const strip = (plan) => plan.map(({ k, cell, target, lock }) => { const o = { k }; if (cell !== undefined) o.cell = cell; if (target !== undefined) o.target = target; if (lock) o.lock = lock; return o; });
const comp = () => CORE.compile(G.fight, G.plan, G.me);
function commit(auto){
  if (G.phase === 'play' && G.play.replay) stopReplay(); if (G.phase !== 'plan') return;
  G.phase = 'wait'; G.tool = null; log('event', 'commit', (auto ? 'timer ' : '') + G.plan.length); snd('ready'); buzz(15); refresh();
  if (G.mode === 'bot'){ if (!G.foePlan) G.foePlan = CORE.botPlan(G.fight, 1, G.bot); go([strip(G.plan), G.foePlan]); }
  else NET.commit(G.fight.turn, strip(G.plan));
}
function uncommit(){ if (G.phase !== 'wait' || G.mode !== 'net') return; if (NET.cancel(G.fight.turn)){ G.phase = 'plan'; snd('undo'); refresh(); hint(); } else toast('Поздно: соперник уже готов'); }
function go(plans){ digestTurn(G.fight, plans); snd('go'); startPlay(false); }
function digestTurn(fight, plans){
  const res = CORE.resolve(fight, plans), v = res.verdict !== null ? res.verdict : CORE.judge(res.after);
  G.last = { fight, plans, res, v, why: CORE.explain(fight, res, G.me), lost: [foe(), G.me].map(id => res.events.reduce((n, e) => n + (e.k === 'hit' && e.target === id ? e.amount : 0), 0)) }; log('event', 'turn.resolve', `turn=${fight.turn} verdict=${v} hp=${res.after.units.map(u => u.hp).join('/')}`);
  const hp = fight.units.map(u => u.hp); for (const e of res.events){ if (e.k === 'shot') G.stats.shots[e.u]++; if (e.k === 'hit'){ const real = Math.min(e.amount, hp[e.target]); hp[e.target] -= real; if (e.target !== e.u) G.stats.dmg[e.u] += real; if (e.text !== 'nade') G.stats.hits[e.u]++; } }
}
function startPlay(isReplay){
  const L = G.last, items = [0, 1].map(i => CORE.compile(L.fight, L.plans[i], i).items); let end = 8;
  for (const e of L.res.events) if (e.k !== 'wait') end = Math.max(end, e.t); end = Math.min(CFG.TICKS, end) + 3;
  G.play = { tick: 0, next: 0, hold: isReplay ? 120 : 260, pace: 1, fast: false, end, items, replay: isReplay, rate: isReplay ? CFG.REPLAY_RATE : 1, down: (L.res.events.find(e => e.k === 'down') || { t: -1 }) };
  G.phase = 'play'; G.tool = null; G.hp = L.fight.units.map(u => u.hp); G.texts = []; if (isReplay) SCENE.setFight(L.fight, G.me);   $('frame').classList.add('play'); $('frame').classList.remove('foe-ready'); $('frame').classList.toggle('replay', isReplay); SND.hush(true); if (!isReplay && G.save.played < 2) note([{ text: 'Коснись поля, чтобы ускорить' }], 'calm'); else note([], 'none'); lanes(); hud(); layout(); SCENE.track(L.fight, items, L.res); log('fx.start', isReplay ? 'replay' : 'turn');
}
function replay(fromEnd){ if (!G.last || (G.phase !== 'plan' && !fromEnd)) return; G.kept = { plan: G.plan, fromEnd }; startPlay(true); }
function stopReplay(){ const k = G.kept || {}; log('fx.end', 'replay'); $('frame').classList.remove('play', 'replay'); G.play = null; SCENE.zoomTo(1); G.hp = G.last.res.after.units.map(u => u.hp); SCENE.setFight(k.fromEnd ? G.last.res.after : G.fight, G.me); if (k.fromEnd){ G.phase = 'end'; hud(); goto('end', { v: G.last.v, why: whyEnd() }); return; } G.phase = 'plan'; G.plan = k.plan; refresh(); SCENE.settle(); hint(); layout(); }
function finishPlay(){
  if (G.play.replay){ stopReplay(); return; }
  log('fx.end', 'turn'); G.fight = G.last.res.after; G.play = null; SCENE.zoomTo(1); SCENE.setFight(G.fight, G.me);
  if (G.last.v !== null) endMatch(); else beginTurn();
}
function whyEnd(){
  const { v, res } = G.last, a = res.after; if (v === 'draw') return CORE.alive(a.units[0]) ? `${CFG.MAX_TURNS} ходов прошли, здоровья поровну.` : 'Вы убили друг друга одновременно.';
  const mine = v === G.me, dead = res.events.find(e => e.k === 'down');
  if (dead){ const h = res.events.filter(e => e.k === 'hit' && e.target === dead.target && e.t <= dead.t).pop(), own = h && h.u === h.target; if (own) return mine ? 'Он подорвался на своей гранате.' : 'Ты подорвался на своей гранате.'; const by = { nade: 'гранатой', aim: 'прицельным выстрелом', quick: 'быстрым выстрелом', burst: 'очередью' }[h ? h.text : 'aim']; return mine ? `Ты убил его ${by}.` : `Он убил тебя ${by}.`; }
  return `${CFG.MAX_TURNS} ходов прошли, здоровья больше у ${mine ? 'тебя' : 'него'}.`;
}
function endMatch(){
  const v = G.last.v, mine = v === G.me; G.phase = 'end'; G.save.played++; if (mine) G.save.wins++; save(); snd(v === 'draw' ? 'draw' : mine ? 'win' : 'lose'); buzz(mine ? [30, 50, 30, 50, 80] : [120]); hud(); note([], 'none');
  log('event', v === 'draw' ? 'match.draw' : mine ? 'match.win' : 'match.lose', `turns=${G.last.fight.turn}`); $('frame').classList.add('play'); goto('end', { v, why: whyEnd() });
}
function rematch(){ if (G.mode === 'bot'){ startBot(); return; } if (G.rematch) return; G.rematch = true; NET.rematch(); goto('end', { v: G.last.v, why: whyEnd() }); }
function leave(){ NET.leave(); G.code = ''; G.phase = 'menu'; G.play = null; $('frame').classList.remove('play', 'replay'); linkBar(''); if (location.hash) history.replaceState(null, '', location.pathname + location.search); showroom(); goto('menu'); }
function showroom(){ G.fight = null; SCENE.setFight(CORE.newFight(G.save.arena), 0); layout(); }

// --- комната ---
function linkBar(t){ let b = $('link'); if (!b){ b = document.createElement('div'); b.id = 'link'; $('frame').appendChild(b); } b.textContent = t; b.style.display = t ? 'block' : 'none'; }
function hostRoom(){ G.mode = 'net'; const code = NET.host(netEvents(), G.save.arena++ % CORE.ARENAS.length); save(); G.code = code; history.replaceState(null, '', '#j=' + code); goto('host', { code }); }
function joinRoom(raw){ const code = NET.clean(raw); if (!code){ toast('Код — 6 букв и цифр'); return; } G.mode = 'net'; G.code = code; history.replaceState(null, '', '#j=' + code); goto('join', { busy: true, code }); NET.join(code, netEvents()); }
async function share(){ const url = location.origin + location.pathname + '#j=' + G.code, text = 'Вызываю на дуэль. Заходи: '; try { if (navigator.share && matchMedia('(pointer:coarse)').matches){ await navigator.share({ title: 'Дуэль 240', text, url }); return; } } catch (e) { if (e.name === 'AbortError') return; } try { await navigator.clipboard.writeText(url); toast('Ссылка скопирована'); } catch (e) { toast(url); } }
function netEvents(){ return {
  lobby(){ goto('host', { code: G.code }); }, nohost(){ if (G.screen === 'join') goto('join', { busy: true, code: G.code, lost: true }); },
  start(o){ G.me = o.me; G.foeName = 'Соперник'; if (document.hidden) document.title = 'Соперник здесь!'; snd('join'); buzz([30, 40, 30]); linkBar(''); startMatch(o.arena); },
  // Вернулись в комнату: бой собирается заново по журналу планов.
  resume(o){
    G.me = o.me; G.foeName = 'Соперник'; linkBar(''); G.last = null; G.play = null; G.rematch = G.foeRematch = G.alone = G.foeReady = false; G.stats = blank(); G.texts = []; G.fight = CORE.newFight(o.arena); for (const plans of o.log){ digestTurn(G.fight, plans); G.fight = G.last.res.after; }
    G.hp = G.fight.units.map(u => u.hp); $('foe-name').textContent = G.foeName; $('me-name').textContent = myName(); SCENE.setFight(G.fight, G.me); SCENE.zoomTo(1, null); if (o.over){ G.phase = 'end'; hud(); $('frame').classList.add('play'); goto('end', { v: G.last.v, why: whyEnd() }); return; }
    beginTurn(); goto('game'); if (o.mine){ G.plan = o.mine.map(q => ({ ...q, b: ++G.bundle })); G.phase = 'wait'; refresh(); SCENE.settle(); } toast('Бой продолжается');
  },
  turn(plans){ if (G.phase === 'play') stopReplay(); G.foeReady = false; go(plans); },
  foeReady(on){ G.foeReady = on; refresh(); if (on && G.phase === 'plan'){ G.deadline = Math.min(G.deadline, now() + CFG.RUSH_MS); toast(`Соперник готов. У тебя ${Math.max(1, Math.ceil((G.deadline - now()) / 1000))} с`); snd('lock'); } },
  foeRematch(){ G.foeRematch = true; if (G.screen === 'end' && !G.rematch){ snd('lock'); goto('end', { v: G.last.v, why: whyEnd() }); } },
  link(o){ linkBar(o.state === 'ok' ? '' : o.state === 'self' ? 'Нет связи. Подключаемся…' : o.sec ? `Соперник отключился. Ждём ${o.sec} с` : 'Соперник не вернулся. Подожди или выйди в меню'); },
  full(){ goto('full'); }, old(){ goto('old'); }, fail(){ goto('fail'); },
  gone(){ linkBar(''); toast('Соперник вышел из комнаты'); if (G.phase === 'end' || (G.last && G.last.v !== null)){ G.alone = true; G.rematch = false; if (G.screen === 'end') goto('end', { v: G.last.v, why: whyEnd() }); } else leave(); },
}; }

// --- планирование ---
const left = () => CFG.AP - comp().spent;
function push(list, quiet){ G.bundle++; const before = G.plan.slice(); for (const o of list) G.plan.push({ ...o, b: G.bundle }); const c = comp(); if (c.problem){ G.plan = before; deny(c.problem); return false; } if (!quiet){ snd('add'); buzz(8); } log('input', 'order', list.map(o => o.k + (o.cell === undefined ? '' : ':' + o.cell)).join(' ')); refresh(); hint(); return true; }
function deny(t){ toast(t); snd('deny'); buzz(25); }
function walkTo(cell){
  const c = comp(), way = CORE.path(G.fight, G.me, c.ghost.cell, cell), can = Math.floor((CFG.AP - c.spent) / CFG.COST.move);
  if (cell === c.ghost.cell) return; if (!way.length){ const t = G.fight.map.cells[cell]; deny(cell === G.fight.units[foe()].cell ? 'Там соперник' : t === CORE.WALL ? 'Стена: не пройти и не прострелить' : t === CORE.LOW ? 'Клумба: не пройти, но стрелять через неё можно' : 'Сюда не пройти'); return; }
  if (!can){ deny('На шаг не хватает ОД'); return; } if (way.length > can) toast(`Хватило на ${can} из ${way.length}`); push(way.slice(0, can).map(q => ({ k: 'move', cell: q })));
}
const blockedBy = (it) => CORE.isShot(it.o.k) ? CORE.firstCover(G.fight.map.cells, it.from, it.o.lock === 'cell' ? it.o.cell : G.fight.units[foe()].cell, false, false) : -1;
const DMG = { quick: Math.round(CFG.DAMAGE * CFG.QUICK_RATE / 100), aim: CFG.DAMAGE, burst: [0, 1, 2].reduce((n, i) => n + Math.floor((CFG.DAMAGE * (CFG.BURST_RATE - i * CFG.BURST_DROP) + 50) / 100), 0), nade: CFG.NADE_CENTER };
const bestShot = (l) => ['aim', 'burst', 'quick'].find(k => l >= CFG.COST[k]);
function shoot(k, cell, unit){ const n = G.plan.length; if (push([k === 'nade' ? { k, cell } : unit ? { k, target: foe(), lock: 'unit' } : { k, cell, lock: 'cell' }])){ G.tool = null; refresh(); if (G.plan.length > n && blockedBy(comp().items[n]) >= 0) toast(unit ? 'Сейчас между вами стена. Попадёшь, если он выйдет' : 'На пути стена: пуля туда не долетит'); } }
function tapField(x, y){
  if (G.phase !== 'plan') { if (G.phase === 'wait' && G.mode === 'net') toast('Ты уже готов. Нажми «Изменить», чтобы править'); return; }
  const f = G.fight.units[foe()], a = SCENE.screen(SCENE.place(f.cell, 0.05)), b = SCENE.screen(SCENE.place(f.cell, 1.3)), cell = SCENE.pick(x, y), mark = G.view && G.view.mark, near = segDist(x, y, a, b) < 19 || cell === f.cell || (!!mark && Math.abs(x - mark.x) < mark.w / 2 && Math.abs(y - mark.y) < 13); log('input', 'tap', `cell=${cell}${near ? ' foe' : ''} tool=${G.tool || '-'}`);
  if (near){ const k = G.tool || bestShot(left()); if (k) shoot(k, f.cell, true); else deny(`Осталось ${left()} ОД, выстрел стоит от ${CFG.COST.quick}`); return; } if (cell < 0) return;
  if (G.tool){ shoot(G.tool, cell, false); return; } if (cell === comp().ghost.cell){ if (G.plan.length){ SCENE.again(); snd('tap'); } return; } walkTo(cell);
}
function segDist(x, y, a, b){ const dx = b.x - a.x, dy = b.y - a.y, k = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(x - a.x - dx * k, y - a.y - dy * k); }
function undo(){ if (G.phase !== 'plan' || !G.plan.length) return; const b = G.plan[G.plan.length - 1].b; while (G.plan.length && G.plan[G.plan.length - 1].b === b) G.plan.pop(); snd('undo'); log('input', 'undo'); refresh(); hint(); }
function wait4(){ if (G.phase !== 'plan') return; const n = Math.min(4, left()); if (n) push(Array.from({ length: n }, () => ({ k: 'wait' }))); }
function setTool(t){ if (G.phase !== 'plan') return; G.tool = G.tool === t || t === 'move' ? null : t; snd('tap'); log('input', 'tool', G.tool || 'off'); refresh(); if (G.tool) note([{ text: t === 'nade' ? 'Выбери клетку для гранаты. <b>Взрыв задевает и тебя.</b>' : '<b>По нему</b>: пуля летит за ним. <b>В клетку</b>: поймаешь, если зайдёт. Красные следы: куда он успеет.' }], 'warn'); else hint(); }
function flip(i){ const o = G.plan[i]; if (G.phase !== 'plan' || !o || !CORE.isShot(o.k)) return; const old = { ...o }; if (o.lock === 'unit'){ o.lock = 'cell'; o.cell = G.fight.units[foe()].cell; delete o.target; } else { o.lock = 'unit'; o.target = foe(); delete o.cell; } const p = comp().problem; if (p){ G.plan[i] = old; deny(p); } else { snd('lock'); toast(o.lock === 'unit' ? 'Выстрел следит за соперником' : 'Выстрел в клетку, где он стоит'); } refresh(); }

// --- отрисовка панели ---
const LABEL = { move: 'Шаг', quick: 'Быстрый', aim: 'Прицел', burst: 'Очередь', nade: 'Граната', wait: 'Ждёт' };
const SCALE = [10, 20, 30].map(n => `<i style="left:${n / CFG.TICKS * 100}%"></i>`).join(''); let shown = 0;
function chips(items, editable, upto){
  const out = [SCALE]; let i = 0; while (i < items.length){ const it = items[i]; let cost = it.cost, n = 1; if (it.o.k === 'wait') while (items[i + n] && items[i + n].o.k === 'wait'){ cost += items[i + n].cost; n++; }
    if (upto === undefined || it.start <= upto){ const shot = CORE.isShot(it.o.k), cls = shot ? 'shot' : it.o.k, wide = cost >= (shot ? 16 : 12); out.push(`<button class="chip ${cls}" style="left:${it.start / CFG.TICKS * 100}%;width:calc(${cost / CFG.TICKS * 100}% - 2px)" data-i="${i}" ${editable && shot ? '' : 'tabindex="-1"'} aria-label="${LABEL[it.o.k]} ${cost} ОД">${icon(it.o.k)}${wide ? LABEL[it.o.k] : ''}${shot ? icon(it.o.lock === 'cell' ? 'cell' : 'unit', 'lock') : ''}</button>`); } i += n; }
  return out.join('');
}
let laneKey = '';
function lanes(){
  if (G.phase === 'play' && G.play){ const t = Math.floor(G.play.tick), P = G.play, key = [0, 1].map(i => P.items[i].filter(x => x.start <= t).length).join() + P.replay; if (key !== laneKey){ laneKey = key; $('ap').textContent = 'ТЫ'; $('tr-me').innerHTML = chips(P.items[G.me], false, P.replay ? undefined : t); $('tr-foe').innerHTML = chips(P.items[foe()], false, P.replay ? undefined : t); } const tr = $('tr-me'), k = Math.min(1, P.tick / CFG.TICKS); $('head').style.left = tr.offsetLeft + tr.offsetWidth * k + 'px'; return; }
  laneKey = ''; if (!G.fight) return; const c = comp(), l = CFG.AP - c.spent; $('ap').innerHTML = `<b>${l}</b><small>ОД</small>`; $('ap').className = l ? '' : 'out'; $('tr-me').innerHTML = c.items.length ? chips(c.items, true) : SCALE + '<p>План хода: действия слева направо</p>'; if (c.items.length > shown && $('tr-me').lastElementChild) $('tr-me').lastElementChild.classList.add('new'); shown = c.items.length;
}
$('tr-me').addEventListener('click', (e) => { const b = e.target.closest('.chip'); if (b) flip(+b.dataset.i); });
function hud(){
  if (!G.fight) return; const f = G.phase === 'play' || G.phase === 'end' ? G.last.fight : G.fight; for (const [k, id] of [['me', G.me], ['foe', foe()]]){ const h = G.hp[id], s = `scaleX(${h / CFG.HP})`; $(k + '-hp').textContent = h; $(k + '-bar').style.transform = s; $(k + '-lag').style.transform = s; }
  $('turn').textContent = `${Math.min(f.turn, CFG.MAX_TURNS)}/${CFG.MAX_TURNS}`;
}
function refresh(){
  if (!G.fight || G.phase === 'play') return; const c = comp(), l = CFG.AP - c.spent, foeU = G.fight.units[foe()], map = c.map, me = c.ghost, plan = G.phase === 'plan';
  for (const b of $('tools').children){ const t = b.dataset.tool; b.classList.toggle('on', plan && (G.tool || 'move') === t); b.disabled = !plan || l < CFG.COST[t] || (t === 'nade' && me.nades < 1); } $('nade-s').textContent = me.nades ? CFG.COST.nade + ' ОД' : 'нет';
  $('b-undo').disabled = !plan || !G.plan.length; $('b-wait').disabled = !plan || !l; const r = $('b-ready'); r.className = plan ? (G.plan.length ? 'primary' + (l < CFG.COST.move ? ' go' : '') : 'primary skip') : 'primary wait';
  $('ready-t').textContent = plan ? (G.plan.length ? 'Готов' : 'Пропустить ход') : G.mode === 'net' ? 'Изменить' : 'Ходим'; $('ready-s').textContent = plan ? (G.plan.length && l >= CFG.COST.move ? `ещё ${l} ОД` : '') : G.mode === 'net' ? 'ждём соперника' : '';
  $('frame').classList.toggle('foe-ready', !!(G.mode === 'net' && G.foeReady)); lanes(); hud();
  const o = { items: c.items, startCell: G.fight.units[G.me].cell, ghostCell: me.cell, foeCell: foeU.cell, tool: plan ? G.tool : null };
  if (plan && !G.tool){ const d = CORE.flood(G.fight.map.cells, me.cell, foeU.cell), can = Math.floor(l / CFG.COST.move); o.reach = []; o.seen = new Set(); for (let q = 0; q < CORE.W * CORE.H; q++) if (!CORE.isVoid(q) && CORE.dist(foeU.cell, q) <= CFG.RANGE && CORE.clear(map, foeU.cell, q, false)) o.seen.add(q); for (let q = 0; q < d.length; q++) if (d[q] > 0 && d[q] <= can) o.reach.push(q); }
  if (plan && G.tool){ const nade = G.tool === 'nade', R = nade ? CFG.NADE_RANGE : CFG.RANGE; o.range = { cell: me.cell, r: R }; o.sight = []; for (let q = 0; q < CORE.W * CORE.H; q++) if (!CORE.isVoid(q) && q !== me.cell && (nade ? CORE.checkNade(map, me, q) === '' : CORE.dist(me.cell, q) <= R && map.cells[q] !== CORE.WALL && CORE.clear(map, me.cell, q, false))) o.sight.push(q); }
  o.foeAt = []; if (plan && G.tool){ const by = Math.min(CFG.TICKS, c.spent + CFG.COST[G.tool]), d = CORE.flood(G.fight.map.cells, foeU.cell, me.cell); for (const q of o.sight){ const at = d[q] * CFG.COST.move; if (d[q] > 0 && at <= by && q !== me.cell) o.foeAt.push({ cell: q, at }); } }
  SCENE.showPlan(o); G.view = { c, o };
}

// --- надписи поверх сцены ---
const ov = $('ov'), cx = ov.getContext('2d'); if (!cx.roundRect) cx.roundRect = cx.rect; let vw = 390, vh = 844, vd = 1;
function pill(x, y, t, bg, fg, s){ cx.font = `600 ${s || 14}px Duel, sans-serif`; const w = cx.measureText(t).width + 12, h = (s || 14) + 7; x = Math.max(w / 2 + 3, Math.min(vw - w / 2 - 3, x)); cx.fillStyle = bg; cx.beginPath(); cx.roundRect(x - w / 2, y - h / 2, w, h, 6); cx.fill(); cx.fillStyle = fg; cx.textAlign = 'center'; cx.textBaseline = 'middle'; cx.fillText(t, x, y + 1); return w; }
// Значки действий для холста: те же рисунки, что на кнопках.
const ICO = {}; for (const k of ['quick', 'aim', 'burst', 'nade']){ const e = $('i-' + k), at = ['fill', 'stroke', 'stroke-width', 'stroke-linecap'].map(n => e.getAttribute(n) ? `${n}="${e.getAttribute(n)}"` : '').join(' '); for (const c of ['#ffffff', '#2b1d02']){ const im = ICO[k + c] = new Image(); im.src = 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="72" height="72" color="${c}" ${at}>${e.innerHTML}</svg>`); } }
const glyph = (k, c, x, y, s) => { const im = ICO[k + c]; if (im.complete && im.naturalWidth) cx.drawImage(im, x - s / 2, y - s / 2, s, s); };
// Метка над соперником: что будет, если его коснуться.
function shotPill(x, y, k){ const w = pill(x, y, '     −' + DMG[k], '#ffbd33', '#2b1d02', 17); x = Math.max(w / 2 + 3, Math.min(vw - w / 2 - 3, x)); glyph(k, '#2b1d02', x - w / 2 + 15, y, 17); return w; }
// Кольцо над головой в розыгрыше: чем стреляет и сколько осталось до выстрела.
function charge(x, y, k, v, own){ const r = v > 0.88 ? 17 : 15; cx.fillStyle = '#0b171dee'; cx.beginPath(); cx.arc(x, y, r, 0, 7); cx.fill(); cx.lineWidth = 4; cx.strokeStyle = '#ffffff30'; cx.beginPath(); cx.arc(x, y, r - 2, 0, 7); cx.stroke(); cx.strokeStyle = v > 0.88 ? '#ffe08a' : own ? '#26d3bf' : '#ff5b45'; cx.beginPath(); cx.arc(x, y, r - 2, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * v); cx.stroke(); glyph(k, '#ffffff', x, y, 17); }
function drawOverlay(t){
  cx.setTransform(vd, 0, 0, vd, 0, 0); cx.clearRect(0, 0, vw, vh); if (!G.fight || G.phase === 'menu') return;
  if (G.phase === 'play') for (const id of [foe(), G.me]){
    if (G.hp[id] <= 0) continue; const p = SCENE.screen(SCENE.head(id)), w = 46; cx.fillStyle = '#0b171d'; cx.beginPath(); cx.roundRect(p.x - w / 2 - 2, p.y - 6, w + 4, 11, 4); cx.fill(); cx.fillStyle = id === G.me ? '#26d3bf' : '#ff5b45'; cx.fillRect(p.x - w / 2, p.y - 4, w * G.hp[id] / CFG.HP, 7);
    const it = G.play && G.play.items[id].find(x => (CORE.isShot(x.o.k) || x.o.k === 'nade') && G.play.tick >= x.start && G.play.tick < x.start + x.cost); if (it) charge(p.x, p.y - 27, it.o.k, (G.play.tick - it.start) / it.cost, id === G.me);
  }
  if ((G.phase === 'plan' || G.phase === 'wait') && G.view){
    const { c, o } = G.view, foeC = o.foeCell, open = CORE.clear(c.map, o.ghostCell, foeC, false), far = CORE.dist(o.ghostCell, foeC) > CFG.RANGE, p = SCENE.screen(SCENE.head(foe())), plan = G.phase === 'plan', l = CFG.AP - c.spent, seen = open && !far; G.view.mark = null;
    if (!SCENE.busy && !G.tool && plan && !G.texts.length){
      const y = Math.max(topH + 15, p.y - 16), x = p.y - 16 < topH + 12 ? p.x - 52 : p.x, k = bestShot(l); if (seen){ const a = SCENE.screen(SCENE.chest(G.me)), b = SCENE.screen(SCENE.chest(foe())); cx.setLineDash([3, 6]); cx.lineDashOffset = -t / 60; cx.lineWidth = 2.5; cx.strokeStyle = 'rgba(216,50,29,.75)'; cx.beginPath(); cx.moveTo(b.x, b.y); cx.lineTo(a.x, a.y); cx.stroke(); cx.setLineDash([]); }
      if (seen && k){ const by = y + Math.sin(t / 260) * 2; G.view.mark = { x, y: by, w: shotPill(x, by, k) }; } else if (!seen) pill(x, y, far ? 'далеко' : 'за стеной', '#3b4d55', '#fff', 14);
      const m = SCENE.screen(SCENE.place(o.ghostCell)); pill(m.x, m.y + 19, seen ? 'он тебя видит' : 'ты укрыт', seen ? '#c2301c' : '#0a5a52', '#fff', 13);
    }
    for (const q of o.foeAt){ const a = SCENE.screen(SCENE.place(q.cell)); cx.fillStyle = '#c22a16'; for (const e of [-1, 1]){ cx.beginPath(); cx.ellipse(a.x + e * 4, a.y - e * 3, 2.7, 4.6, 0.25, 0, 7); cx.fill(); } }
    const sum = {}; for (const it of c.items){ if (!CORE.isShot(it.o.k) && it.o.k !== 'nade') continue; const cell = it.o.lock === 'cell' || it.o.k === 'nade' ? it.o.cell : foeC, wall = blockedBy(it), s = sum[cell] = sum[cell] || { n: 0, wall: true }; if (wall < 0){ s.n += DMG[it.o.k]; s.wall = false; } else { const w = SCENE.screen(SCENE.place(wall, 0.7)); pill(w.x, w.y, '✕', '#d8321d', '#fff', 15); } }
    if (!SCENE.busy) for (const cell in sum){ const q = SCENE.screen(SCENE.place(+cell)), n = +cell === foeC ? SCENE.expect() : sum[cell].n; pill(q.x, q.y + 17, n ? '−' + n : 'в стену', n ? '#ffbd33' : '#8d8f8a', '#2b1d02', n ? 17 : 13); }
  }
  G.texts = G.texts.filter(x => t < x.t + x.d); for (const x of G.texts){ const k = (t - x.t) / x.d, p = SCENE.screen(x.p), s = x.s * (k < 0.12 ? 0.6 + k / 0.12 * 0.65 : 1.25 - Math.min(1, (k - 0.12) * 6) * 0.25); cx.globalAlpha = k > 0.7 ? (1 - k) / 0.3 : 1; cx.font = `700 ${s}px Duel, sans-serif`; cx.textAlign = 'center'; cx.textBaseline = 'middle'; cx.lineJoin = 'round'; cx.lineWidth = s * 0.16; cx.strokeStyle = '#0b171d'; const y = p.y - 30 * (1 - Math.pow(1 - k, 2)) - x.o; cx.strokeText(x.text, p.x, y); cx.fillStyle = x.c; cx.fillText(x.text, p.x, y); cx.globalAlpha = 1; }
}
function float(p, text, c, s, d){ const same = G.texts.filter(x => x.p.distanceTo(p) < 0.6 && now() - x.t < 260).length; G.texts.push({ p, text, c, s: s || 26, d: d || 1100, t: now(), o: same * 22 }); }

// --- розыгрыш ---
function onEvent(e, quiet){
  if (e.k === 'hit') G.hp[e.target] = Math.max(0, G.hp[e.target] - e.amount); const hit = SCENE.impact(e); if (quiet) return null;
  if (e.k === 'move') snd('step'); else if (e.k === 'shot') snd(e.text + 'shot'); else if (e.k === 'nade') snd('throwing'); else if (e.k === 'blast'){ snd('blast'); buzz(60); }
  else if (e.k === 'hit'){ const at = SCENE.chest(e.target), self = e.target === G.me; at.y += 0.7; float(at, '−' + e.amount, self ? '#ff6a55' : '#ffd257', e.amount >= 35 ? 38 : 28, 1300); snd(self ? 'hurt' : 'hit'); buzz(self ? 70 : 25); hud(); }
  else if (e.k === 'block' && e.text === 'Пуля ушла в стену'){ float(SCENE.place(e.to, 0.9), 'в стену', '#e8e2d6', 19); snd('wall'); }
  else if (e.k === 'miss'){ float(SCENE.place(e.to, 0.5), 'мимо', '#e8e2d6', 21); snd('whizz'); }
  else if (e.k === 'block'){ float(SCENE.place(e.from, 1), e.text === 'Столкновение' ? 'столкнулись!' : e.text === 'Место занято' ? 'занято' : 'не вышло', '#ffbd33', 20); snd('bump'); }
  else if (e.k === 'down'){ snd('down'); hud(); }
  return hit;
}
function stepPlay(dt){
  const P = G.play, ev = G.last.res.events, big = dt > 500; let ms = dt;
  if (P.hold > 0 && !big){ const h = Math.min(P.hold, ms); P.hold -= h; ms -= h; }
  // Замедление перед смертельным попаданием, камера наезжает на жертву.
  let rate = P.rate; if (P.down.t > 0 && P.tick > P.down.t - 5){ if (P.tick < P.down.t + 2) rate *= 0.4; if (!P.zoomed && !big){ P.zoomed = true; const v = SCENE.chest(P.down.target); SCENE.zoomTo(0.8, v); } }
  // Пусто — время бежит, рядом с выстрелом и взрывом идёт как есть.
  const HOT = ['shot', 'blast', 'hit', 'down', 'miss', 'block'], busy = ev.some(e => HOT.includes(e.k) && e.t - P.tick < 3.5 && P.tick - e.t < 1), aims = P.items.some(L => L.some(x => (CORE.isShot(x.o.k) || x.o.k === 'nade') && P.tick >= x.start && P.tick < x.start + x.cost));
  if (P.replay) P.pace = 1; else P.pace += ((busy ? 1 : aims ? CFG.PACE_AIM : CFG.PACE_RUN) * (P.fast ? 2.2 : 1) - P.pace) * Math.min(1, ms / 90);
  P.tick += ms / CFG.TICK_MS * rate * P.pace;
  while (P.next < ev.length && ev[P.next].t <= P.tick){ const e = ev[P.next++], r = onEvent(e, big); if (r && !big){ P.hold = Math.max(P.hold, r.stop); if (r.kill) P.end = Math.max(P.end, P.tick + 11); } }
  lanes(); if (P.tick >= P.end) finishPlay();
}

// --- цикл: rAF и сторож setInterval; время абсолютное, повторный вызов безопасен ---
let lastT = now(), shownSec = -1;
function tickTimer(t){
  const el = $('timer'), on = G.phase === 'plan' || G.phase === 'wait' || (G.phase === 'play' && G.play && G.play.replay && !(G.kept && G.kept.fromEnd)); if (!on){ if (shownSec !== null){ shownSec = null; el.textContent = '––'; el.className = 'off'; } return; }
  const paused = G.mode === 'bot' && ['pause', 'help'].includes(G.screen); if (paused){ G.deadline += t - lastT; return; } const sec = Math.max(0, Math.ceil((G.deadline - t) / 1000));
  if (sec !== shownSec){ shownSec = sec; el.textContent = sec; el.className = sec <= 10 && G.phase !== 'wait' ? 'hot' : ''; if (sec <= 10 && sec > 0 && G.phase === 'plan') snd('tick'); } if (sec === 0 && G.phase !== 'wait') commit(true);
}
function step(t){
  const dt = Math.max(0, t - lastT); tickTimer(t); lastT = t; const paused = G.screen === 'pause' && G.mode === 'bot'; if (G.phase === 'play' && G.play && !paused && (G.screen === 'game' || G.mode === 'net')) stepPlay(dt);
  const rt = G.phase === 'plan' || G.phase === 'wait' ? SCENE.actTick : -1; $('frame').classList.toggle('rehearse', rt >= 0); if (rt >= 0){ const tr = $('tr-me'); $('head').style.left = tr.offsetLeft + tr.offsetWidth * rt / CFG.TICKS + 'px'; }
  if (toastAt && t > toastAt){ $('toast').classList.remove('on'); $('frame').classList.remove('toasting'); toastAt = 0; } if (bannerAt && t > bannerAt){ $('banner').classList.remove('on'); bannerAt = 0; }
  SCENE.frame(t, Math.min(0.05, dt / 1000) * (G.play ? G.play.rate : 1), G.play ? G.play.tick : 0); drawOverlay(t);
}
let lastFrame = 0; function frame(){ lastFrame = performance.now(); if (!document.hidden) step(now()); requestAnimationFrame(frame); }
setInterval(() => { if (performance.now() - lastFrame > 160) step(now()); }, 80);

// --- раскладка: поле занимает место между шапкой и панелью; размер панели на время хода не дёргает камеру ---
let panelH = 0, topH = 58, key = '';
function layout(force){
  const r = $('frame').getBoundingClientRect(), cl = $('frame').classList, menu = cl.contains('menu'), play = cl.contains('play'), ended = G.screen === 'end', h = menu ? 0 : $('panel').offsetHeight; if (h && !play && h !== panelH){ panelH = h; $('frame').style.setProperty('--panel-h', h + 'px'); } if (!r.width) return;
  topH = $('top').offsetHeight || topH; const low = r.height < 740, top = menu ? 14 : topH + (low ? 8 : 20), bottom = menu ? r.height * 0.4 : ended ? Math.min(r.height * 0.6, $('card').offsetHeight + 22) : play ? h + 14 : (panelH || 200) + (low ? 40 : 50), k = [r.width, r.height, top, Math.round(bottom), devicePixelRatio].join(); if (k === key && !force) return; key = k; if (vw !== r.width || vh !== r.height || force){ vw = r.width; vh = r.height; vd = Math.min(devicePixelRatio || 1, 2); ov.width = Math.round(vw * vd); ov.height = Math.round(vh * vd); } SCENE.layout(vw, vh, { x: 0, y: top, w: vw, h: Math.max(120, vh - top - bottom) });
}
let fitT = 0; const refit = () => { clearTimeout(fitT); fitT = setTimeout(layout, 130); }; addEventListener('resize', refit); addEventListener('orientationchange', refit); setInterval(layout, 800);

// --- ввод ---
let down = null; const at = (e) => { const r = ov.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
ov.addEventListener('pointerdown', (e) => { SND.init(); down = { ...at(e), id: e.pointerId }; try { ov.setPointerCapture(e.pointerId); } catch (err) {} if (G.phase === 'plan') SCENE.hover(SCENE.pick(down.x, down.y)); });
ov.addEventListener('pointermove', (e) => { if (G.phase !== 'plan' || (e.pointerType !== 'mouse' && !down)) return; const p = at(e); SCENE.hover(SCENE.pick(p.x, p.y)); });
const up = (e) => { if (!down || e.pointerId !== down.id) return; const p = at(e), far = Math.hypot(p.x - down.x, p.y - down.y) > 14; down = null; if (e.pointerType !== 'mouse') SCENE.hover(-1); if (far || e.type === 'pointercancel') return; if (G.phase === 'play' && G.play){ if (G.play.replay) stopReplay(); else { G.play.fast = !G.play.fast; snd('tap'); } return; } tapField(p.x, p.y); };
ov.addEventListener('pointerup', up); ov.addEventListener('pointercancel', up);
for (const b of $('tools').children) b.onclick = () => setTool(b.dataset.tool);
$('b-undo').onclick = undo; $('b-wait').onclick = wait4; $('b-replay').onclick = () => { log('input', 'button', 'replay'); replay(false); };
$('b-ready').onclick = () => { SND.init(); if (G.phase === 'wait') uncommit(); else commit(false); };
$('b-menu').onclick = () => { snd('tap'); if (G.phase !== 'menu') goto('pause'); };
addEventListener('keydown', (e) => { const k = e.key.toLowerCase(), t = { 1: 'quick', 2: 'aim', 3: 'burst', 4: 'nade' }[k]; if (e.metaKey || e.ctrlKey || G.screen !== 'game') return; if (t) setTool(t); else if (k === 'z' || k === 'backspace') undo(); else if (k === 'w') wait4(); else if (k === 'enter') commit(false); else if (k === 'r') replay(false); else if (k === 'escape') goto('pause'); });
document.addEventListener('visibilitychange', () => { log('event', document.hidden ? 'hide' : 'show'); if (!document.hidden){ document.title = 'Дуэль 240'; NET.wake(); awake(); } });
// В комнате экран не гаснет: заснувший телефон рвёт связь.
let lock = null; async function awake(){ try { if (G.mode === 'net' && G.code && navigator.wakeLock && !document.hidden){ if (!lock || lock.released) lock = await navigator.wakeLock.request('screen'); } else if (lock){ await lock.release(); lock = null; } } catch (e) {} }
addEventListener('hashchange', () => { const h = location.hash.slice(1); if (h.startsWith('j=') && h.slice(2) !== G.code) joinRoom(h.slice(2)); });

// --- дебаг-хук ---
window.DUEL_240 = {
  G, state(){ return { screen: G.screen, phase: G.phase, mode: G.mode, me: G.me, turn: G.fight && G.fight.turn, hp: G.fight && G.fight.units.map(u => u.hp), cells: G.fight && G.fight.units.map(u => u.cell), plan: strip(G.plan), left: G.fight && G.phase !== 'play' ? left() : null, verdict: G.last && G.last.v, name: G.foeName }; },
  play(arena){ G.mode = 'bot'; G.me = 0; G.bot = { style: 'hunter', skill: G.save.skill, seed: 1 }; G.foeName = 'Бот'; startMatch((arena || 1) - 1); return this.state(); },
  goto(s, d){ if (s === 'end' && !G.last) return 'сначала бой'; goto(s, d || (s === 'end' ? { v: G.last.v, why: whyEnd() } : s === 'host' ? { code: 'ABC234' } : s === 'join' ? {} : undefined)); return G.screen; },
  tap(c){ const p = SCENE.screen(SCENE.place(c)); tapField(p.x, p.y); return this.state(); }, xy(c, y){ return SCENE.screen(SCENE.place(c, y || 0)); }, tool: setTool, undo, wait: wait4, ready: () => commit(false), replay: () => replay(false),
  auto(style){ G.plan = CORE.botPlan(G.fight, G.me, { style: style || 'hunter', skill: 1, seed: G.seed + 5 }).map((o, i) => ({ ...o, b: ++G.bundle })); refresh(); commit(false); return this.state(); },
  drive(sec){ const n = Math.ceil(sec * 30); for (let i = 0; i < n; i++){ skew += 1000 / 30; step(now()); } return this.state(); },
  fight(f){ G.fight = f; G.hp = f.units.map(u => u.hp); SCENE.setFight(f, G.me); beginTurn(); return this.state(); }, cam(o){ Object.assign(VIEW, o); SCENE.rebuild(); layout(true); refresh(); }, info: () => SCENE.info, reset(){ try { localStorage.removeItem(SAVE_KEY); } catch (e) {} location.reload(); },
};

// --- старт ---
SND.mute(G.save.muted); SCENE.onAct((e) => { const n = e.k === 'move' ? 'step' : e.k === 'shot' ? e.text + 'shot' : e.k === 'nade' ? 'throwing' : e.k === 'blast' ? 'blast' : ''; if (n) SND.play(n, n === 'step' ? 0.7 : 0.32); }); NET.log = log; NET.build = document.querySelector('meta[name=build]').content;
addEventListener('online', () => NET.wake());
try { SCENE.init($('gl')); } catch (e) { G.phase = 'menu'; $('overlay').className = 'on dim'; $('card').innerHTML = '<h2>Нужен WebGL</h2><p>Этот браузер не показывает 3D. Открой игру в Chrome или Safari.</p>'; log('event', 'fault', e.message); return; }
const boot = () => { showroom(); SCENE.warm(); const h = location.hash.slice(1); if (h.startsWith('j=') && NET.clean(h.slice(2))) joinRoom(h.slice(2)); else goto(h === 'help' ? 'help' : 'menu'); if (h === 'bot') startBot(); layout(true); requestAnimationFrame(frame); log('event', 'boot', 'three r' + THREE.REVISION); };
Promise.race([document.fonts ? document.fonts.load('600 20px Duel', 'Дуэль 240') : 0, new Promise(r => setTimeout(r, 1200))]).then(boot, boot);
})();
