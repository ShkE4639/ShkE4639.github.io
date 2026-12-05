// shadow.js — ベストタイムのときの動きを、半透明のキャラ(影)として、いまのプレイと同時に走らせる。
//
// やることは「ベストのときの入力ログを、同じ sim に流し直す」だけ。
// sim は同じ入力から必ず同じ結果になる(再現性のルール)ので、影はベストのときと全く同じ動きになる。
// 描画・時刻には触らない(sim と同じく、ステップ数だけで進める)。
//
// 使い方:
//   const sh = createShadow(p, 保存した入力ログ);   // 使えないログなら null
//   毎ステップ、本体を step() したあとに stepShadow(sh, p, 本体が走っているか) を呼ぶ。
//   sh.s が影の状態(sim と同じ形)。

import { createState, step, runLog } from './sim.js';

// ログを流し直して、ゴールまで行けるか確かめる。行けなければ null(壊れたログ・古い版のログ)。
// steps = スタートからゴールまでのステップ数。保存した値と比べれば、sim が変わって結果がずれたログも見つけられる。
export function createShadow(p, rec) {
  if (!rec || !Array.isArray(rec.taps) || rec.taps.length === 0) return null;
  const done = runLog(p, rec.taps);
  if (!done.cleared) return null;
  // 最初の「有効なタップ」を、影のステップ0にそろえる(それより前の、無視されたタップは捨てる)
  const base = done.startStep - 1;
  const taps = rec.taps.filter((t) => t.s >= base).map((t) => ({ ...t, s: t.s - base }));
  return { s: createState(), taps, i: 0, active: false, steps: done.finishStep - done.startStep };
}

// 本体が走りはじめた(最初のタップを押した)ステップから、影も同じ歩調で走りはじめる。
export function stepShadow(sh, p, running) {
  if (!sh.active) {
    if (!running) return;
    sh.active = true;
  }
  let tap = null;
  if (sh.i < sh.taps.length && sh.taps[sh.i].s === sh.s.step) tap = sh.taps[sh.i++];
  step(sh.s, p, tap);
}
