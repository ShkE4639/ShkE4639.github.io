// interfere.js — 妨害ゲージ。ぴったりのタイミングでジャンプするとたまり、満タンで1回、相手の頭の上にブロックを出せる。
// プレイヤーもライバルも、同じルールでためる(ライバルだけ有利、ということはない)。
// ゲージの増え方を変えたいときは、下の数字だけ直す。
//
//   need         満タンになるポイント(大きいほど、妨害を出しにくい)
//   perfectSec   タップの遅れがこの秒数以内なら「ぴったり」(perfectGain ポイント)
//   goodSec      この秒数以内なら「まずまず」(goodGain ポイント)

export const GAUGE = { need: 5, perfectSec: 0.05, goodSec: 0.1, perfectGain: 1, goodGain: 0.5 };

export function createGauge() {
  return { value: 0, jumps: 0 };
}

// 毎ステップ、sim を進めたあとに呼ぶ。ジャンプしたステップだけ、増えたポイントを返す(それ以外は 0)。
export function updateGauge(g, s) {
  const ev = s.jumpEvent;
  if (!ev || ev.n === g.jumps) return 0;
  g.jumps = ev.n;
  const late = s.lastLateness;
  if (late === null || late === undefined) return 0; // 地面からのジャンプは数えない
  const gain = late <= GAUGE.perfectSec ? GAUGE.perfectGain : late <= GAUGE.goodSec ? GAUGE.goodGain : 0;
  g.value = Math.min(GAUGE.need, g.value + gain);
  return gain;
}

export function isFull(g) {
  return g.value >= GAUGE.need;
}

// 妨害を出したとき(ゲージを空にする)
export function spend(g) {
  g.value = 0;
}
