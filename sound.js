// Synthesized sound effects (no audio files). Sound.play(name, ...args); Sound.toggle().
// Palette: soft plucks, warm bells and pads in the mid range, noise only through low/band filters (nothing hissy or buzzy).
// Every rarity plays the same motif (C-E-G-C), fuller and higher per tier, so players learn to hear the tier.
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
    comp.threshold.value = -18; comp.ratio.value = 3; comp.attack.value = 0.005; comp.release.value = 0.25;
    const soft = ctx.createBiquadFilter(); soft.type = 'lowpass'; soft.frequency.value = 6000; // no harsh top end anywhere
    master = ctx.createGain(); master.gain.value = 0.42;
    master.connect(soft); soft.connect(comp); comp.connect(ctx.destination);
    // Reverb: a smooth decaying noise impulse, darkened so the tail never hisses.
    const len = ctx.sampleRate * 2, buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      let lp = 0;
      for (let i = 0; i < len; i++) { lp += 0.35 * ((Math.random() * 2 - 1) - lp); d[i] = lp * (1 - i / len) ** 3; }
    }
    const conv = ctx.createConvolver(); conv.buffer = buf;
    rev = ctx.createGain(); rev.gain.value = 0.3;
    rev.connect(conv); conv.connect(soft);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const n = noiseBuf.getChannelData(0);
    for (let i = 0; i < n.length; i++) n[i] = Math.random() * 2 - 1;
  }

  // Hidden tab: stop the audio clock so nothing plays in the background.
  document.addEventListener('visibilitychange', () => { if (!ctx || !on) return; if (document.hidden) ctx.suspend(); else ctx.resume(); });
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
    if (vib) { const l = ctx.createOscillator(), lg = ctx.createGain(); l.frequency.value = 5; lg.gain.value = vib; l.connect(lg); lg.connect(o.frequency); l.start(s); l.stop(s + dur + 0.1); }
    env(g, s, vol, attack, dur);
    let out = o;
    if (lp) { const fl = ctx.createBiquadFilter(); fl.frequency.value = lp; o.connect(fl); out = fl; }
    out.connect(g); route(g, wet);
    o.start(s); o.stop(s + dur + 0.1);
    return { o, g };
  }

  function noise({ t = 0, dur = 0.2, vol = 0.2, type = 'lowpass', f = 1200, f2, q = 0.8, attack = 0.005, wet = 1 }) {
    const s = now() + t, src = ctx.createBufferSource(), fl = ctx.createBiquadFilter(), g = ctx.createGain();
    src.buffer = noiseBuf; src.loop = true;
    fl.type = type; fl.Q.value = q; fl.frequency.setValueAtTime(f, s);
    if (f2) fl.frequency.exponentialRampToValueAtTime(f2, s + dur);
    env(g, s, vol, attack, dur);
    src.connect(fl); fl.connect(g); route(g, wet);
    src.start(s, Math.random()); src.stop(s + dur + 0.1);
    return { src, g, fl };
  }

  const PENTA = [0, 2, 4, 7, 9];
  const st = n => 523.25 * 2 ** (Math.min(n, 24) / 12); // semitones from C5, capped at C7 so nothing gets shrill
  const pn = k => PENTA[((k % 5) + 5) % 5] + 12 * Math.floor(k / 5);

  // Soft pluck (kalimba-like): sine body + a quick octave glint.
  const pluck = (n, t = 0, vol = 0.14, dur = 0.7) => {
    tone({ f: st(n), t, dur, vol, attack: 0.003, wet: 0.6 });
    tone({ f: st(n) * 2, t, dur: dur * 0.25, vol: vol * 0.25, attack: 0.002, wet: 0.4 });
  };
  // Warm bell: sine with one gentle inharmonic partial and a long decay.
  const bell = (n, t = 0, vol = 0.14, dur = 1.4) => {
    tone({ f: st(n), t, dur, vol, attack: 0.004 });
    tone({ f: st(n) * 2.76, t, dur: dur * 0.3, vol: vol * 0.1, attack: 0.003 });
  };
  // Pad: detuned triangles through a low filter, slow swell.
  const pad = (notes, t = 0, dur = 1, vol = 0.045, lp = 1500) => notes.forEach(n => [-6, 6].forEach(d =>
    tone({ type: 'triangle', f: st(n - 12), t, dur, vol, attack: Math.min(0.25, dur * 0.3), lp, detune: d })));
  // Choir-ish: like a pad with vibrato and a slower attack.
  const choir = (notes, t = 0, dur = 1.2, vol = 0.04) => notes.forEach(n => [-8, 0, 8].forEach(d =>
    tone({ type: 'triangle', f: st(n - 12), t, dur, vol, attack: Math.min(0.4, dur * 0.4), lp: 1300, detune: d, vib: 2.5 })));
  // Sub + body + a 4 ms click on top (lowpassed so it gives punch without a sharp edge).
  const thump = (t = 0, vol = 0.45, f = 95) => { tone({ f, f2: 40, t, dur: 0.45, vol, wet: 0.2 }); noise({ t, dur: 0.12, vol: vol * 0.15, f: 400, wet: 0.2 }); noise({ t, dur: 0.004, vol: vol * 0.35, f: 2500, attack: 0.0005, wet: 0 }); };
  const air = (t = 0, dur = 1.2, vol = 0.03) => noise({ t, dur, vol, type: 'bandpass', f: 2200, f2: 1400, q: 0.6, attack: dur * 0.3 });
  const sparkle = (count, t = 0, spread = 0.9) => { for (let k = 0; k < count; k++) pluck(pn(6 + Math.floor(Math.random() * 5)), t + Math.random() * spread, 0.035, 0.5); };
  const motif = (base, t = 0, gap = 0.07, vol = 0.13, notes = [0, 4, 7, 12]) => notes.forEach((n, k) => pluck(base + n, t + k * gap, vol, 0.9));

  const SFX = {
    tap: () => tone({ f: 880, f2: 660, dur: 0.05, vol: 0.05, wet: 0.1 }),
    whoosh: () => noise({ dur: 0.35, vol: 0.08, type: 'bandpass', f: 220, f2: 900, q: 0.8, attack: 0.15, wet: 0.4 }),
    // One sustained tension sound for the whole charge; pitch target rises with the real tier.
    riser: (secs = 1, tier = 0) => {
      SFX.riserStop();
      const s = now(), top = 196 * 2 ** ((Math.min(tier, 5) + 5) / 8);
      const a = tone({ f: 196, f2: top, dur: secs + 0.3, vol: 0.045 + tier * 0.01, attack: Math.max(0.05, secs * 0.6), vib: 1 + tier * 0.6, wet: 0.5 });
      const b = noise({ dur: secs + 0.3, vol: 0.02 + tier * 0.007, type: 'bandpass', f: 300, f2: 1100 + tier * 200, q: 1, attack: Math.max(0.05, secs * 0.8), wet: 0.4 });
      riser = { gains: [a.g, b.g], s };
    },
    riserStop: () => {
      if (!riser) return;
      const s = now();
      riser.gains.forEach(g => { g.gain.cancelScheduledValues(s); g.gain.setValueAtTime(Math.max(0.0001, g.gain.value), s); g.gain.exponentialRampToValueAtTime(0.0001, s + 0.1); });
      riser = null;
    },
    rustle: (level = 0) => noise({ dur: 0.04, vol: 0.01 + level * 0.003, f: 1400, wet: 0.1 }),
    // Each colour step climbs the motif.
    promo: (step = 1) => { pluck([4, 7, 12, 16, 19, 24][Math.min(5, step)], 0, 0.15, 1); tone({ type: 'triangle', f: st([4, 7, 12, 16, 19, 24][Math.min(5, step)] - 12), dur: 0.6, vol: 0.04, attack: 0.05, lp: 1200 }); },
    focus: () => { tone({ f: 55, f2: 70, dur: 0.9, vol: 0.1, attack: 0.5, wet: 0.2 }); noise({ dur: 0.9, vol: 0.025, f: 500, attack: 0.6 }); },
    tear: () => {
      for (let k = 0; k < 8; k++) noise({ t: k * 0.02, dur: 0.025, vol: 0.05, type: 'bandpass', f: 2400 - k * 150, q: 1.5, wet: 0.15 });
      thump(0.18, 0.15, 150);
    },
    rise: () => { noise({ dur: 0.45, vol: 0.04, type: 'bandpass', f: 400, f2: 1500, attack: 0.25 }); tone({ f: 392, f2: 784, dur: 0.45, vol: 0.03, attack: 0.25, wet: 0.7 }); },
    slam: () => { thump(0, 0.45); pad([0, 7, 12], 0, 0.6, 0.05); bell(12, 0, 0.14, 1); },
    flip: (i = 0) => { noise({ dur: 0.04, vol: 0.025, type: 'bandpass', f: 1200, wet: 0.1 }); pluck(pn(i), 0, 0.05, 0.35); },
    hold: () => tone({ f: 330, f2: 495, dur: 0.5, vol: 0.025, attack: 0.3, vib: 2, wet: 0.5 }),
    // GOAT intro: a soft swell into a deep hit and low bells, then a choir progression (I, vi, IV, V).
    goatIntro: () => {
      noise({ dur: 0.9, vol: 0.12, f: 200, f2: 1800, attack: 0.85, wet: 0.6 });
      tone({ f: 60, f2: 110, dur: 0.9, vol: 0.1, attack: 0.85, wet: 0.2 });
      const h = 0.9;
      tone({ f: 70, f2: 32, t: h, dur: 1.6, vol: 0.8, wet: 0.4 }); noise({ t: h, dur: 0.4, vol: 0.15, f: 350, wet: 0.5 });
      bell(-12, h, 0.28, 3); bell(0, h, 0.2, 3); bell(7, h + 0.02, 0.1, 2.6);
      [[0, 4, 7, 14], [-3, 4, 9, 12], [-7, 0, 5, 9], [-5, 2, 7, 11]].forEach((ch, k) => {
        const t0 = h + 0.5 + k * 0.7;
        choir(ch, t0, 1.05, 0.035);
        tone({ f: st(ch[0] - 24), t: t0, dur: 1.05, vol: 0.15, attack: 0.05 });
      });
      motif(12, h + 2.6, 0.09, 0.08);
    },
    // Soft drum roll that grows into the slam.
    roll: (secs = 0.6) => {
      let t = 0, gap = 0.07;
      while (t < secs) { noise({ t, dur: 0.05, vol: 0.03 + 0.1 * (t / secs), type: 'bandpass', f: 900, q: 1, wet: 0.3 }); t += gap; gap = Math.max(0.03, gap * 0.9); }
      tone({ f: 110, f2: 220, dur: secs, vol: 0.06, attack: secs * 0.9, wet: 0.4 });
    },
    // BRAAM, warm version: low detuned triangles, a deep hit and a dark wash.
    braam: () => {
      [0, 7, 12].forEach(n => [-12, 0, 12].forEach(d => tone({ type: 'triangle', f: st(n - 36), dur: 1.8, vol: 0.09, attack: 0.03, lp: 500, detune: d })));
      tone({ f: 80, f2: 32, dur: 1.2, vol: 0.9, wet: 0.3 }); noise({ dur: 0.35, vol: 0.18, f: 500, wet: 0.4 });
      noise({ dur: 1.8, vol: 0.05, f: 1500, f2: 600, wet: 0.8 });
    },
    // In memoriam: a soft bell melody moving from minor to major over a quiet pad. No drums.
    memoriam: () => {
      tone({ f: 55, f2: 35, dur: 2.4, vol: 0.3, attack: 0.05 });
      pad([-3, 0, 4], 0, 2.2, 0.06); pad([0, 4, 7], 2.0, 2.6, 0.06);
      [[9, 0], [7, 0.55], [4, 1.1], [7, 1.65], [12, 2.3], [11, 2.85], [12, 3.4]].forEach(([n, at]) => { bell(n, at, 0.15, 2); bell(n - 12, at, 0.07, 2); });
    },
    // The rarity motif: same C-E-G-C every time, fuller per tier.
    hit: (tier = 0, memoriam = false) => {
      if (tier === 0) return motif(7, 0, 0.06, 0.1, [0, 5]);
      if (tier === 1) return motif(0, 0, 0.06, 0.11, [4, 7, 12]);
      if (tier === 2) { thump(0, 0.22); pad([0, 4, 7], 0, 0.9, 0.035); return motif(0, 0, 0.06, 0.13); }
      if (tier === 3) { thump(0, 0.35); pad([0, 4, 7, 11], 0, 1.4, 0.045); motif(0, 0, 0.06, 0.14); motif(12, 0.03, 0.06, 0.06); air(0.05, 1.2, 0.02); return sparkle(6, 0.25); }
      if (tier === 4) { thump(0, 0.45); pad([2, 6, 9, 14], 0, 1.7, 0.05); choir([2, 9, 14], 0.1, 1.6, 0.03); motif(2, 0, 0.055, 0.15); motif(14, 0.03, 0.055, 0.06); air(0, 1.4, 0.025); return sparkle(10, 0.2); }
      if (tier === 6 && memoriam) { tone({ f: 65, f2: 40, dur: 1.6, vol: 0.35 }); pad([0, 4, 7, 11, 14], 0, 3.4, 0.07); motif(12, 0.05, 0.2, 0.12); return sparkle(10, 0.6, 2); }
      // LR (and GOAT, bigger): the motif as a two-phrase fanfare over a choir.
      const big = tier === 6;
      motif(0, 0, 0.08, 0.16); motif(7, 0.4, 0.08, 0.16, [0, 5, 9, 12]);
      thump(0.4, big ? 0.8 : 0.6);
      if (big) tone({ f: 55, f2: 30, t: 0.4, dur: 1.4, vol: 0.5 });
      pad([0, 4, 7, 11, 14], 0.4, big ? 3.2 : 2.4, big ? 0.07 : 0.055);
      choir([0, 4, 7, 12], 0.45, big ? 3 : 2.2, big ? 0.045 : 0.035);
      air(0.45, 2, big ? 0.04 : 0.03);
      sparkle(big ? 20 : 14, 0.5, big ? 2 : 1.6);
    },
    lrSwell: (secs = 1.3) => {
      noise({ dur: secs, vol: 0.1, type: 'bandpass', f: 250, f2: 2500, q: 0.8, attack: secs * 0.95, wet: 0.6 });
      tone({ f: 130, f2: 523, dur: secs, vol: 0.06, attack: secs * 0.9, vib: 3, wet: 0.7 });
      tone({ type: 'triangle', f: 65, f2: 98, dur: secs, vol: 0.1, attack: secs * 0.8, wet: 0.2 });
    },
    crack: () => { pluck(pn(5 + Math.floor(Math.random() * 5)), 0, 0.04, 0.3); noise({ dur: 0.02, vol: 0.03, type: 'bandpass', f: 1800, wet: 0.2 }); },
    newChime: () => { pluck(16, 0, 0.08, 0.6); pluck(24, 0.08, 0.07, 0.8); },
    coin: () => { pluck(19, 0, 0.06, 0.3); pluck(24, 0.07, 0.06, 0.5); },
    count: (p = 0) => tone({ f: 660 + 330 * p, dur: 0.03, vol: 0.012, wet: 0 }),
    best: () => { motif(12, 0, 0.08, 0.13); pad([0, 4, 7, 12], 0.1, 1.2, 0.035); },
    achieve: () => { motif(7, 0, 0.08, 0.11, [0, 5, 9]); sparkle(4, 0.2, 0.5); },
    unlock: () => { motif(0, 0, 0.07, 0.12); pad([0, 4, 7], 0.2, 0.9, 0.04); },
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
