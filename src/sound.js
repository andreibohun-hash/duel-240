// Звук: синтез WebAudio без файлов. SND.init() вызывается первым касанием, иначе iOS молчит.
const SND = (() => {
  let ac = null, master = null, noise = null, muted = false, wind = null;
  function init(){
    if (ac){ if (ac.state === 'suspended') ac.resume().catch(() => {}); return; }
    try { ac = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return; }
    const comp = ac.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 5;
    master = ac.createGain(); master.gain.value = muted ? 0 : 0.9; master.connect(comp).connect(ac.destination);
    noise = ac.createBuffer(1, ac.sampleRate * 1.5, ac.sampleRate);
    const d = noise.getChannelData(0); let a = 9301; for (let i = 0; i < d.length; i++){ a = (a * 16807) % 2147483647; d[i] = a / 1073741823.5 - 1; }
    // Ветер на платформе: тихий фон, чтобы паузы планирования не были мёртвыми.
    const s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain(), lfo = ac.createOscillator(), lg = ac.createGain();
    s.buffer = noise; s.loop = true; f.type = 'bandpass'; f.frequency.value = 320; f.Q.value = 0.6; g.gain.value = 0.018;
    lfo.frequency.value = 0.13; lg.gain.value = 0.01; lfo.connect(lg).connect(g.gain); s.connect(f).connect(g).connect(master); s.start(); lfo.start(); wind = g;
  }
  function env(g, t, a, peak, d){ g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + a + d); }
  function tone(o){                                  // o: f, to, d, v, type, at
    if (!ac || muted) return;
    const t = ac.currentTime + (o.at || 0), s = ac.createOscillator(), g = ac.createGain();
    s.type = o.type || 'sine'; s.frequency.setValueAtTime(o.f, t); if (o.to) s.frequency.exponentialRampToValueAtTime(o.to, t + o.d);
    env(g, t, o.a || 0.004, o.v, o.d); s.connect(g).connect(master); s.start(t); s.stop(t + o.d + 0.1);
  }
  function hiss(o){                                  // o: f, to, q, d, v, type, at
    if (!ac || muted) return;
    const t = ac.currentTime + (o.at || 0), s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
    s.buffer = noise; s.playbackRate.value = o.rate || 1; f.type = o.type || 'lowpass'; f.frequency.setValueAtTime(o.f, t);
    if (o.to) f.frequency.exponentialRampToValueAtTime(o.to, t + o.d); f.Q.value = o.q || 0.7;
    env(g, t, o.a || 0.002, o.v, o.d); s.connect(f).connect(g).connect(master); s.start(t, (o.f % 7) / 10); s.stop(t + o.d + 0.1);
  }
  const FX = {
    step(){ hiss({ f: 700, to: 200, d: 0.09, v: 0.16 }); tone({ f: 95, to: 60, d: 0.07, v: 0.14 }); },
    aimshot(){ hiss({ f: 6500, to: 500, d: 0.34, v: 0.85 }); tone({ f: 190, to: 42, d: 0.26, v: 0.8, type: 'triangle' }); hiss({ f: 1400, to: 300, d: 0.7, v: 0.16, at: 0.06 }); },
    quickshot(){ hiss({ f: 5200, to: 700, d: 0.2, v: 0.62 }); tone({ f: 230, to: 60, d: 0.15, v: 0.55, type: 'triangle' }); },
    burstshot(){ hiss({ f: 5800, to: 900, d: 0.13, v: 0.52 }); tone({ f: 250, to: 80, d: 0.1, v: 0.45, type: 'triangle' }); },
    lock(){ tone({ f: 1250, to: 1500, d: 0.05, v: 0.07, type: 'square' }); },
    hit(){ hiss({ f: 1600, to: 260, d: 0.16, v: 0.5 }); tone({ f: 160, to: 70, d: 0.18, v: 0.6 }); tone({ f: 900, to: 500, d: 0.06, v: 0.16, type: 'square' }); },
    hurt(){ hiss({ f: 900, to: 160, d: 0.24, v: 0.6 }); tone({ f: 120, to: 45, d: 0.3, v: 0.75 }); },
    wall(){ hiss({ f: 3800, to: 1200, d: 0.1, v: 0.35, type: 'highpass' }); tone({ f: 2100, to: 850, d: 0.17, v: 0.1, type: 'triangle' }); },
    whizz(){ hiss({ f: 2600, to: 700, d: 0.22, v: 0.16, type: 'bandpass', q: 5 }); },
    bump(){ tone({ f: 140, to: 70, d: 0.14, v: 0.5 }); hiss({ f: 800, to: 200, d: 0.1, v: 0.3 }); },
    throwing(){ hiss({ f: 900, to: 2400, d: 0.2, v: 0.14, type: 'bandpass', q: 2 }); },
    blast(){ hiss({ f: 3200, to: 70, d: 1.1, v: 1.1 }); tone({ f: 110, to: 24, d: 0.8, v: 1.1 }); hiss({ f: 500, to: 90, d: 1.6, v: 0.3, at: 0.1 }); },
    take(){ [660, 880, 1320].forEach((f, i) => tone({ f, d: 0.16, v: 0.17, at: i * 0.07, type: 'triangle' })); },
    taken(){ [520, 390, 290].forEach((f, i) => tone({ f, d: 0.18, v: 0.17, at: i * 0.08, type: 'triangle' })); },
    down(){ tone({ f: 200, to: 38, d: 0.7, v: 0.6, type: 'triangle' }); hiss({ f: 500, to: 120, d: 0.35, v: 0.4, at: 0.35 }); },
    tap(){ tone({ f: 620, to: 740, d: 0.045, v: 0.1, type: 'triangle' }); },
    add(){ tone({ f: 480, to: 620, d: 0.06, v: 0.12, type: 'triangle' }); hiss({ f: 2400, d: 0.03, v: 0.07 }); },
    undo(){ tone({ f: 520, to: 340, d: 0.08, v: 0.11, type: 'triangle' }); },
    deny(){ tone({ f: 190, to: 150, d: 0.12, v: 0.16, type: 'square' }); },
    ready(){ tone({ f: 392, d: 0.09, v: 0.16, type: 'triangle' }); tone({ f: 587, d: 0.16, v: 0.16, type: 'triangle', at: 0.08 }); },
    go(){ hiss({ f: 300, to: 3000, d: 0.3, v: 0.13, type: 'bandpass', q: 1.5 }); tone({ f: 98, to: 196, d: 0.3, v: 0.24, type: 'sawtooth' }); },
    tick(){ tone({ f: 1050, d: 0.035, v: 0.1, type: 'square' }); },
    turn(){ tone({ f: 440, d: 0.12, v: 0.1, type: 'triangle' }); tone({ f: 660, d: 0.2, v: 0.08, type: 'triangle', at: 0.09 }); },
    join(){ [523, 659, 784].forEach((f, i) => tone({ f, d: 0.18, v: 0.15, at: i * 0.09, type: 'triangle' })); },
    win(){ [392, 523, 659, 784, 1046].forEach((f, i) => { tone({ f, d: 0.34, v: 0.17, at: i * 0.11, type: 'triangle' }); tone({ f: f / 2, d: 0.4, v: 0.1, at: i * 0.11, type: 'sawtooth' }); }); },
    lose(){ [330, 277, 233, 165].forEach((f, i) => tone({ f, d: 0.42, v: 0.17, at: i * 0.17, type: 'triangle' })); },
    draw(){ [392, 392, 330].forEach((f, i) => tone({ f, d: 0.3, v: 0.15, at: i * 0.16, type: 'triangle' })); },
  };
  return {
    init, names: Object.keys(FX),
    play(name){ if (FX[name]) try { FX[name](); } catch (e) {} },
    hush(on){ if (wind && ac) wind.gain.setTargetAtTime(on ? 0.005 : 0.018, ac.currentTime, 0.3); },
    mute(on){ muted = on; if (master && ac) master.gain.setTargetAtTime(on ? 0 : 0.9, ac.currentTime, 0.02); },
  };
})();
