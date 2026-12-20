// audio.js — 効果音。音のファイルは使わず、Web Audio API でその場で合成する(ファイルも権利の心配もない)。
// ブラウザの決まりで、最初の画面タップ(ユーザー操作)のあとでないと音が出ない。unlock() をタップ時に呼ぶ。
//
// 音を変えたいときは、下の SOUNDS の数字だけ直す。
//   f0→f1 : 音の高さ(Hz)が、最初から最後までどう変わるか(上がる/下がる)
//   dur   : 長さ(秒)    gain : 大きさ(0〜1)    type : 音色 sine(丸い) triangle(やわらかい) square(ファミコン風)

const MASTER_SCALE = 0.5; // 全体の上限(音量100%でも、大きすぎないようにする)

export const SOUNDS = {
  jump:   { type: 'triangle', f0: 380, f1: 760, dur: 0.11, gain: 0.30 }, // 真上のジャンプ。斜めは少し低く
  perfect:{ type: 'sine',     f0: 1480, f1: 1480, dur: 0.07, gain: 0.12 }, // ぴったりのタイミングのときの「キラッ」
  land:   { type: 'sine',     f0: 150, f1: 55,  dur: 0.13, gain: 0.35 },
  bump:   { type: 'square',   f0: 110, f1: 60,  dur: 0.10, gain: 0.22 },
  reject: { type: 'square',   f0: 170, f1: 140, dur: 0.09, gain: 0.12 },
  ui:     { type: 'sine',     f0: 880, f1: 880, dur: 0.04, gain: 0.20 },
};
const CLEAR_NOTES = [523, 659, 784, 1047]; // ド ミ ソ ド(クリアの音)
const PERFECT_LATENESS = 0.05;             // タップの遅れがこの秒数以内なら「ぴったり」

export function createAudio() {
  let ctx = null;
  let master = null;
  let volume = 0.6;

  function unlock() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      try {
        ctx = new AC();
        master = ctx.createGain();
        master.gain.value = volume * MASTER_SCALE;
        master.connect(ctx.destination);
      } catch {
        ctx = null;
        return;
      }
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  }

  function setVolume(percent) {
    volume = Math.max(0, Math.min(100, percent)) / 100;
    if (master) master.gain.value = volume * MASTER_SCALE;
  }

  // 1つの音(高さが f0→f1 に変わりながら、すぐ小さくなる)
  function tone({ type, f0, f1, dur, gain }, { delay = 0, pan = 0, detune = 1 } = {}) {
    const t = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(f0 * detune, t);
    if (f1 !== f0) osc.frequency.exponentialRampToValueAtTime(f1 * detune, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.004);          // プチッというノイズを避ける短い立ち上がり
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g);
    let out = g;
    if (pan !== 0 && ctx.createStereoPanner) {
      const pn = ctx.createStereoPanner();
      pn.pan.value = pan;
      g.connect(pn);
      out = pn;
    }
    out.connect(master);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  // ev は collectEvents() が返す { name, ... }
  function play(ev) {
    if (!ctx || volume === 0 || ctx.state !== 'running') return;
    switch (ev.name) {
      case 'jump': {
        const tilt = ev.tilt || 0;
        // 斜めほど少し低く、跳ぶ向きの側から鳴る(右へ跳べば右から)
        tone(SOUNDS.jump, { detune: 1 - Math.abs(tilt) * 0.18, pan: -tilt * 0.5 });
        if (ev.lateness !== null && ev.lateness !== undefined && ev.lateness <= PERFECT_LATENESS) {
          tone(SOUNDS.perfect, { delay: 0.02 });
        }
        break;
      }
      case 'clear':
        CLEAR_NOTES.forEach((f, i) => tone({ type: 'triangle', f0: f, f1: f, dur: 0.22, gain: 0.30 }, { delay: i * 0.09 }));
        break;
      case 'crumble': // 岩が崩れた(ガラガラ)
        tone({ type: 'sawtooth', f0: 220, f1: 50, dur: 0.28, gain: 0.22 });
        tone({ type: 'square', f0: 140, f1: 40, dur: 0.22, gain: 0.18 }, { delay: 0.04 });
        break;
      case 'hit':    // 相手のアイテムの影響を受けた(下がる音)
        tone({ type: 'square', f0: 520, f1: 180, dur: 0.18, gain: 0.2 });
        break;
      case 'item':   // アイテムを取った(ピロリン)
        tone({ type: 'triangle', f0: 660, f1: 660, dur: 0.08, gain: 0.26 });
        tone({ type: 'triangle', f0: 990, f1: 990, dur: 0.14, gain: 0.26 }, { delay: 0.07 });
        break;
      default:
        if (SOUNDS[ev.name]) tone(SOUNDS[ev.name]);
    }
  }

  return { unlock, setVolume, play };
}
