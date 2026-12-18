// stage.js — ステージの内容(障害物の配置)。ここの数字を直すだけで、ステージを変えられる。
//
// 障害物(ブロック)の書き方:
//   side: 'L' = 左の境界線から張り出す / 'R' = 右の境界線から張り出す
//   y   : ブロックの下の面の高さ(地面からのpx。上が +)
//   w   : 横幅(px)   h: 厚さ(px)
//   side を書かずに x(画面の左端からの位置)を書くと、空中に浮いたブロックになる。
//
// 動くブロック(kind: 'move'): 境界線の内側を、左右にゆっくり往復する。
//   y, w, h : 上と同じ   period: 1往復にかかるステップ数(60=1秒)   phase: 動きだしのずらし(0〜period)
//   当たり判定は「下から頭をぶつける」だけ(横から押されたり、乗れたりはしない)。
//   位置は「ステップ数」だけで決まる(乱数も時計も使わない)ので、いつ見ても同じ動きになる。
//
// 当たりのルール(sim.js):
//   上昇中だけ当たる。下から当たると頭をぶつけて落ち始め、横から当たると横の動きが止まる。
//   落下中は通り抜ける(上には乗れない)。落ちるのは時間のロスだけ、という考え方。
//
// 遊べる幅は 300px(境界線の内側)、キャラの幅は 32px。
// 横幅 w は 250 以下にすること(通り抜けられる隙間がなくなるため)。テストでも確認している。
//
// 考え方: 真上に跳び続けるとぶつかる位置にブロックを置き、斜めジャンプでよけさせる。
//   左のブロック(幅150)なら、キャラの中心が x=200 より右にいれば通れる。

export const OBSTACLES = [
  { side: 'L', y: 450,  w: 150, h: 28 },
  { side: 'R', y: 830,  w: 160, h: 28 },
  { side: 'L', y: 1210, w: 170, h: 28 },
  { side: 'R', y: 1590, w: 180, h: 28 },
  { side: 'L', y: 1970, w: 190, h: 28 },
  { side: 'R', y: 2350, w: 190, h: 28 },
  { side: 'L', y: 2730, w: 190, h: 28 },
  { side: 'R', y: 3110, w: 190, h: 28 },
  { side: 'L', y: 3490, w: 190, h: 28 },
  { side: 'R', y: 3870, w: 190, h: 28 },
  // 動くブロック(固定のブロックの、ちょうど中間の高さ)
  { kind: 'move', y: 640,  w: 90, h: 24, period: 270, phase: 0 },
  { kind: 'move', y: 1020, w: 90, h: 24, period: 240, phase: 90 },
  { kind: 'move', y: 1400, w: 90, h: 24, period: 270, phase: 180 },
  { kind: 'move', y: 1780, w: 90, h: 24, period: 240, phase: 30 },
  { kind: 'move', y: 2160, w: 90, h: 24, period: 270, phase: 120 },
  { kind: 'move', y: 2540, w: 90, h: 24, period: 240, phase: 210 },
  { kind: 'move', y: 2920, w: 90, h: 24, period: 270, phase: 60 },
  { kind: 'move', y: 3300, w: 90, h: 24, period: 240, phase: 150 },
  { kind: 'move', y: 3680, w: 90, h: 24, period: 270, phase: 0 },
];

// アイテム(バトルだけ)。キャラが重なると取れて、決まった時間だけ効果が自動で出る。
//   kind: 'high'  = 高く跳べる(自分。ジャンプの初速が上がる)
//         'pass'  = 障害物をすり抜ける(自分)
//         'slow'  = 相手を遅くする(取ると、相手のジャンプが一定時間低くなる)
//         'block' = 相手の頭の上にブロックを出す
//         'bad'   = 罠(取った自分のジャンプが一定時間低くなる)
//   x: 画面の左端からの位置  y: 中心の高さ。ブロックとブロックの間に置いてある。
// 効果の長さ・強さは sim.js の ITEM にある。
const ITEM_KINDS = ['high', 'slow', 'pass', 'block', 'high', 'bad', 'pass', 'slow', 'high', 'block'];
export const ITEMS = ITEM_KINDS.map((kind, k) => ({
  kind,
  x: [100, 260, 180, 120, 240][k % 5],
  y: 540 + 380 * k,
}));

// ステージの版。ブロックの配置や動きを変えたら 1 つ上げる(古いベストタイム・影の記録と混ざらないようにするため)。
export const STAGE_VERSION = 3;

// 境界線の位置(lineL, lineR)に合わせて、実際の座標(x, y, w, h)に直す。
export function buildObstacles(lineL, lineR) {
  // 低い順に並べて返す(sim やライバルが「次に上にあるブロック」を探すときに、この順を前提にしている)
  return OBSTACLES.slice().sort((a, b) => a.y - b.y).map((o) => {
    if (o.kind === 'move') {
      return { kind: 'move', x: lineL, y: o.y, w: o.w, h: o.h, minX: lineL, maxX: lineR - o.w, period: o.period, phase: o.phase };
    }
    const x = o.side === 'L' ? lineL : o.side === 'R' ? lineR - o.w : o.x;
    return { kind: 'fixed', x, y: o.y, w: o.w, h: o.h };
  });
}

// ブロックの、いまの左端の位置。固定のブロックはそのまま。動くブロックは、ステップ数から決まる(往復=三角波)。
// 四則演算だけ(sim.js の「再現性のルール」を守る)。
export function blockX(o, step) {
  if (o.kind !== 'move') return o.x;
  const t = ((step + o.phase) % o.period) / o.period;   // 0〜1
  const tri = t < 0.5 ? t * 2 : 2 - t * 2;               // 0→1→0
  return o.minX + tri * (o.maxX - o.minX);
}
