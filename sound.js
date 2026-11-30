// Synthesized sound effects (no audio files). Sound.play(name, ...args); Sound.toggle().
// Palette: soft glassy bells, warm pads and filtered noise, all in C major pentatonic so overlapping sounds stay in tune.
const Sound = (() => {
  const KEY = 'gacha-sound';
  let on = true;
  try { on = localStorage.getItem(KEY) !== '0'; } catch {}
  let ctx, master, rev, noiseBuf, vmul = 1, riser = null;

  function init() {
    if (ctx || !on) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16; comp.ratio.value = 3; comp.attack.value = 0.003; comp.release.value = 0.2;
    const soft = ctx.createBiquadFilter(); soft.type = 'lowpass'; soft.frequency.value = 9000; // take the edge off everything
    master = ctx.createGain(); master.gain.value = 0.48; // louder overall; the compressor keeps peaks clean
    master.connect(soft); soft.connect(comp); comp.connect(ctx.destination);
    const len = ctx.sampleRate * 1.6, buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 2.5;
    }
    const conv = ctx.createConvolver(); conv.buffer = buf;
    rev = ctx.createGain(); rev.gain.value = 0.22;
    rev.connect(conv); conv.connect(soft);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const n = noiseBuf.getChannelData(0);
    for (let i = 0; i < n.length; i++) n[i] = Math.random() * 2 - 1;
  }

  const now = () => ctx.currentTime;
  const route = (node, wet = 1) => {
    node.connect(master);
    if (wet) { const g = ctx.createGain(); g.gain.value = wet; node.connect(g); g.connect(rev); }
  };
  const env = (g, s, vol, attack, dur) => {
    g.gain.setValueAtTime(0.0001, s);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol * vmul), s + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, s + Math.max(attack + 0.01, dur));
  };

  function tone({ type = 'sine', f = 440, f2, t = 0, dur = 0.3, vol = 0.3, attack = 0.005, lp, detune = 0, wet = 1, vib = 0 }) {
    const s = now() + t, o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.detune.value = detune;
    o.frequency.setValueAtTime(f, s);
    if (f2) o.frequency.exponentialRampToValueAtTime(f2, s + dur * 0.9);
    if (vib) { const l = ctx.createOscillator(), lg = ctx.createGain(); l.frequency.value = 5.5; lg.gain.value = vib; l.connect(lg); lg.connect(o.frequency); l.start(s); l.stop(s + dur + 0.1); }
    env(g, s, vol, attack, dur);
    let out = o;
    if (lp) { const fl = ctx.createBiquadFilter(); fl.frequency.value = lp; o.connect(fl); out = fl; }
    out.connect(g); route(g, wet);
    o.start(s); o.stop(s + dur + 0.1);
    return { o, g };
  }

  function noise({ t = 0, dur = 0.2, vol = 0.2, type = 'highpass', f = 3000, f2, q = 0.8, attack = 0.005, wet = 1 }) {
    const s = now() + t, src = ctx.createBufferSource(), fl = ctx.createBiquadFilter(), g = ctx.createGain();
    src.buffer = noiseBuf; src.loop = true;
    src.loopStart = Math.random(); // different grain each time
    fl.type = type; fl.Q.value = q; fl.frequency.setValueAtTime(f, s);
    if (f2) fl.frequency.exponentialRampToValueAtTime(f2, s + dur);
    env(g, s, vol, attack, dur);
    src.connect(fl); fl.connect(g); route(g, wet);
    src.start(s, Math.random()); src.stop(s + dur + 0.1);
    return { src, g, fl };
  }

  const PENTA = [0, 2, 4, 7, 9];
  const st = n => 523.25 * 2 ** (n / 12); // semitones from C5
  const pn = k => PENTA[((k % 5) + 5) % 5] + 12 * Math.floor(k / 5); // k-th pentatonic step

  // Glassy bell: sine + soft inharmonic partials, long gentle decay.
  const bell = (n, t = 0, vol = 0.18, dur = 1.1) => {
    tone({ f: st(n), t, dur, vol, attack: 0.004 });
    tone({ f: st(n) * 2.756, t, dur: dur * 0.35, vol: vol * 0.22, attack: 0.002 });
    tone({ f: st(n) * 5.404, t, dur: dur * 0.15, vol: vol * 0.08, attack: 0.002 });
  };
  // Warm pad: two detuned triangles per note through a lowpass, slow swell.
  const pad = (notes, t = 0, dur = 1, vol = 0.05) => notes.forEach(n => [-7, 7].forEach(d =>
    tone({ type: 'triangle', f: st(n - 12), t, dur, vol, attack: Math.min(0.12, dur * 0.25), lp: 2400, detune: d })));
  const arp = (notes, t = 0, gap = 0.06, vol = 0.16) => notes.forEach((n, k) => bell(n, t + k * gap, vol, 0.9));
  const boom = (t = 0, vol = 0.5) => { tone({ f: 110, f2: 38, t, dur: 0.5, vol }); noise({ t, dur: 0.18, vol: 0.12, type: 'lowpass', f: 600, wet: 0.3 }); };
  const sparkle = (count, t = 0, spread = 0.9) => { for (let k = 0; k < count; k++) bell(pn(15 + Math.floor(Math.random() * 8)), t + Math.random() * spread, 0.045, 0.4); };
  const shimmer = (t = 0, dur = 1.4, vol = 0.07) => noise({ t, dur, vol, type: 'highpass', f: 7000, f2: 5000, attack: 0.02 });

  const SFX = {
    tap: () => tone({ f: 1800, f2: 1200, dur: 0.035, vol: 0.07, wet: 0.2 }),
    whoosh: () => noise({ dur: 0.38, vol: 0.13, type: 'bandpass', f: 300, f2: 2200, q: 1.2, attack: 0.12 }),
    // One sustained tension sound for the whole charge; pitch target rises with the real tier.
    riser: (secs = 1, tier = 0) => {
      SFX.riserStop();
      const s = now(), top = 196 * 2 ** ((tier + 4) / 7);
      const a = tone({ f: 196, f2: top, dur: secs + 0.3, vol: 0.05 + tier * 0.012, attack: Math.max(0.05, secs * 0.6), vib: 3 + tier, wet: 0.5 });
      const b = noise({ dur: secs + 0.3, vol: 0.03 + tier * 0.015, type: 'bandpass', f: 500, f2: 3500 + tier * 600, q: 1.5, attack: Math.max(0.05, secs * 0.8), wet: 0.4 });
      riser = { gains: [a.g, b.g], s };
    },
    riserStop: () => {
      if (!riser) return;
      const s = now();
      riser.gains.forEach(g => { g.gain.cancelScheduledValues(s); g.gain.setValueAtTime(Math.max(0.0001, g.gain.value), s); g.gain.exponentialRampToValueAtTime(0.0001, s + 0.08); });
      riser = null;
    },
    rustle: (level = 0) => { for (let k = 0; k < 2; k++) noise({ t: k * 0.025 + Math.random() * 0.02, dur: 0.018, vol: 0.025 + level * 0.008, f: 4500 + Math.random() * 3000, wet: 0.1 }); },
    promo: (step = 1) => {
      bell([0, 4, 7, 12, 16, 19][Math.min(5, step)] + 12, 0, 0.17, 1.2);
      tone({ f: st(step * 2), f2: st(step * 2 + 12), dur: 0.25, vol: 0.04, attack: 0.08, wet: 0.6 });
      shimmer(0, 0.5, 0.04);
    },
    focus: () => { tone({ f: 55, f2: 70, dur: 0.9, vol: 0.12, attack: 0.5, wet: 0.2 }); noise({ dur: 0.9, vol: 0.05, type: 'bandpass', f: 300, f2: 1800, attack: 0.6 }); },
    // Paper rip: a burst of tiny noise grains sliding down in pitch.
    tear: () => {
      for (let k = 0; k < 16; k++) {
        const t = k * 0.014 + Math.random() * 0.006;
        noise({ t, dur: 0.012 + Math.random() * 0.012, vol: 0.09 + Math.random() * 0.08, type: 'bandpass', f: 5200 - k * 220, q: 2.5, wet: 0.15 });
      }
      tone({ f: 180, f2: 90, t: 0.2, dur: 0.12, vol: 0.12, wet: 0.2 });
    },
    rise: () => { noise({ dur: 0.45, vol: 0.08, type: 'highpass', f: 900, f2: 3500, attack: 0.25 }); tone({ f: 392, f2: 784, dur: 0.45, vol: 0.04, attack: 0.25, wet: 0.7 }); },
    slam: () => { boom(0, 0.45); pad([0, 7, 12], 0, 0.5, 0.05); bell(12, 0, 0.2, 0.9); noise({ dur: 0.25, vol: 0.08, type: 'bandpass', f: 900, f2: 300 }); },
    flip: (i = 0) => { noise({ dur: 0.03, vol: 0.06, f: 3500, wet: 0.1 }); tone({ type: 'triangle', f: st(pn(i + 5)), dur: 0.22, vol: 0.07, wet: 0.5 }); },
    hold: () => tone({ f: 330, f2: 660, dur: 0.5, vol: 0.035, attack: 0.3, vib: 6, wet: 0.5 }),
    // GOAT intro: a deep bell, then a slow choir chord swelling (I -> vi -> IV -> V).
    // GOAT intro, trailer style: a reversed swell into a huge low hit and bell, then a choir progression (I, vi, IV, V).
    goatIntro: () => {
      noise({ dur: 0.9, vol: 0.22, type: 'bandpass', f: 200, f2: 4000, q: 0.7, attack: 0.88, wet: 0.6 });
      tone({ f: 60, f2: 120, dur: 0.9, vol: 0.12, attack: 0.85, wet: 0.2 });
      const h = 0.9;
      tone({ f: 70, f2: 30, t: h, dur: 1.6, vol: 0.9, wet: 0.4 }); noise({ t: h, dur: 0.5, vol: 0.25, type: 'lowpass', f: 500, wet: 0.5 });
      bell(-12, h, 0.32, 3); bell(0, h, 0.26, 3); bell(12, h + 0.02, 0.14, 2.6);
      [[0, 4, 7, 14], [-3, 4, 9, 12], [-7, 0, 5, 9], [-5, 2, 7, 11]].forEach((ch, k) => {
        const t0 = h + 0.5 + k * 0.7;
        pad(ch, t0, 1.05, 0.09);
        ch.forEach(n => [-12, 0, 12].forEach(d => tone({ type: 'sawtooth', f: st(n - 12), t: t0, dur: 1.05, vol: 0.022, attack: 0.35, lp: 1700, detune: d })));
        tone({ f: st(ch[0] - 24), t: t0, dur: 1.05, vol: 0.18, attack: 0.05 });
      });
      shimmer(h + 2, 1.6, 0.07); sparkle(12, h + 2.2, 1.2);
    },
    // Snare roll that speeds up and grows, leading into the slam.
    roll: (secs = 0.6) => {
      let t = 0, gap = 0.07;
      while (t < secs) { noise({ t, dur: 0.05, vol: 0.06 + 0.22 * (t / secs), type: 'bandpass', f: 1800, q: 0.9, wet: 0.3 }); t += gap; gap = Math.max(0.025, gap * 0.9); }
      tone({ f: 200, f2: 800, dur: secs, vol: 0.06, attack: secs * 0.9, wet: 0.4 });
    },
    // BRAAM: detuned low brass with a low filter, a big hit and a crash.
    braam: () => {
      [0, 7, 12].forEach(n => [-15, 0, 15].forEach(d => tone({ type: 'sawtooth', f: st(n - 36), t: 0, dur: 1.8, vol: 0.06, attack: 0.03, lp: 900, detune: d })));
      [0, 12].forEach(n => tone({ type: 'square', f: st(n - 36), dur: 1.4, vol: 0.05, attack: 0.02, lp: 600 }));
      tone({ f: 80, f2: 32, dur: 1.2, vol: 1, wet: 0.3 }); noise({ dur: 0.35, vol: 0.3, type: 'lowpass', f: 700, wet: 0.4 });
      noise({ dur: 2.2, vol: 0.2, type: 'highpass', f: 6000, f2: 3500, wet: 0.8 });
    },
    // In memoriam: a soft bell melody moving from minor to major over a quiet pad. No drums.
    memoriam: () => {
      tone({ f: 55, f2: 35, dur: 2.4, vol: 0.35, attack: 0.05 });
      pad([-3, 0, 4], 0, 2.2, 0.07); pad([0, 4, 7], 2.0, 2.6, 0.07);
      [[9, 0], [7, 0.55], [4, 1.1], [7, 1.65], [12, 2.3], [11, 2.85], [12, 3.4]].forEach(([n, at]) => { bell(n, at, 0.18, 2); bell(n - 12, at, 0.08, 2); });
      shimmer(2.6, 2, 0.03);
    },
    hit: (tier = 0, memoriam = false) => {
      if (tier === 6) {
        if (memoriam) { tone({ f: 65, f2: 40, dur: 1.6, vol: 0.4 }); pad([0, 4, 7, 11, 14], 0, 3.4, 0.085); arp([12, 16, 19, 24, 28], 0.05, 0.2, 0.17); shimmer(0.1, 2.8, 0.07); return sparkle(16, 0.4, 2.2); }
        boom(0, 0.9); tone({ f: 55, f2: 30, dur: 1.4, vol: 0.6 }); arp([0, 4, 7, 12, 16, 19, 24, 28, 31], 0, 0.07, 0.22);
        pad([0, 4, 7, 11, 14, 19], 0.1, 3.2, 0.11);
        [0, 4, 7, 12].forEach(n => [-12, 0, 12].forEach(d => tone({ type: 'sawtooth', f: st(n), t: 0.1, dur: 3, vol: 0.03, attack: 0.4, lp: 2000, detune: d })));
        noise({ t: 0.05, dur: 2.4, vol: 0.18, type: 'highpass', f: 6000, f2: 3500, wet: 0.8 });
        shimmer(0.1, 2.8, 0.12); return sparkle(26, 0.3, 2);
      }
      if (tier === 0) return arp([12, 16], 0, 0.06, 0.12);
      if (tier === 1) return arp([12, 16, 19], 0, 0.055, 0.14);
      if (tier === 2) { boom(0, 0.25); pad([0, 4, 7], 0, 0.9); return arp([12, 16, 19, 24], 0, 0.06); }
      if (tier === 3) { boom(0, 0.4); pad([0, 4, 7, 11, 14], 0, 1.3, 0.055); arp([12, 16, 19, 23, 26], 0, 0.055); shimmer(0.05, 1.2); return sparkle(8, 0.2); }
      if (tier === 4) { boom(0, 0.5); pad([2, 6, 9, 14, 18], 0, 1.6, 0.06); arp([14, 18, 21, 26, 30, 33], 0, 0.05, 0.17); shimmer(0, 1.6, 0.09); return sparkle(12, 0.15); }
      // LR: fanfare
      arp([0, 4, 7, 12, 16, 19, 24], 0, 0.07, 0.18);
      boom(0.46, 0.6);
      pad([0, 4, 7, 11, 14, 19], 0.46, 2.4, 0.065);
      [0, 4, 7].forEach(n => [-12, 12].forEach(d => tone({ type: 'sawtooth', f: st(n), t: 0.46, dur: 2.2, vol: 0.018, attack: 0.5, lp: 1700, detune: d, wet: 1 })));
      shimmer(0.46, 2, 0.1); sparkle(18, 0.5, 1.6);
    },
    // LR build-up: a long crescendo (noise swell + rising tone + shimmer) that cuts off into the explosion.
    lrSwell: (secs = 1.3) => {
      noise({ dur: secs, vol: 0.16, type: 'bandpass', f: 250, f2: 6000, q: 0.9, attack: secs * 0.95, wet: 0.6 });
      tone({ f: 130, f2: 1046, dur: secs, vol: 0.06, attack: secs * 0.9, vib: 8, wet: 0.7 });
      tone({ type: 'triangle', f: 65, f2: 98, dur: secs, vol: 0.12, attack: secs * 0.8, wet: 0.2 });
      shimmer(secs * 0.4, secs * 0.6, 0.06);
    },
    crack: () => { bell(pn(18 + Math.floor(Math.random() * 6)), 0, 0.05, 0.25); noise({ dur: 0.015, vol: 0.05, f: 6000, wet: 0.2 }); },
    newChime: () => { bell(31, 0, 0.1, 0.5); bell(36, 0.08, 0.1, 0.7); },
    coin: () => { bell(35, 0, 0.08, 0.25); bell(40, 0.07, 0.08, 0.5); },
    count: (p = 0) => tone({ f: 1500 + 800 * p, dur: 0.025, vol: 0.025, wet: 0 }),
    best: () => { arp([12, 16, 19, 24, 28], 0, 0.07, 0.15); pad([0, 4, 7, 12], 0.1, 1.2, 0.04); },
    achieve: () => { arp([19, 24, 28], 0, 0.08, 0.13); sparkle(5, 0.2, 0.5); },
    unlock: () => { arp([12, 16, 19, 24], 0, 0.06, 0.14); pad([0, 4, 7], 0.2, 0.9, 0.05); },
  };

  return {
    get on() { return on; },
    unlock() { init(); if (ctx?.state === 'suspended' && on) ctx.resume(); },
    toggle() {
      on = !on;
      try { localStorage.setItem(KEY, on ? '1' : '0'); } catch {}
      if (on) this.unlock(); else { SFX.riserStop?.(); ctx?.suspend(); }
      return on;
    },
    play(name, ...args) {
      if (!on) return;
      init();
      if (!ctx) return;
      if (ctx.state === 'suspended') ctx.resume();
      try { SFX[name]?.(...args); } catch (e) { console.warn('sound', name, e); }
    },
    volume(m) { vmul = m; },
  };
})();
