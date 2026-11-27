// assist.js — 練習モードの補助表示を「出すかどうか」だけ決める(描画はしない・sim は読むだけ)。
// 毎ステップ、sim を進めたあとに updateAssist() を呼ぶ。結果は assist の ring / msg / wall に入る。
//
//   ring  落ちはじめの数回、「今タップ!」の輪を出す
//   msg   困っていそうなときの一言(地面で2回続けて、空中ジャンプできずに着地 / 壁ぎわで1秒動けない)
//   wall  壁ぎわで動けないとき、どちら側の壁か('L' か 'R')。外側の帯を点滅させる
//
// 調整するときは、下の数字だけ変えればよい。

export const ASSIST = {
  ringJumps: 10,   // 輪を出すのは、最初の何回のジャンプまでか(大きいほど長く出る)
  ringSteps: 24,   // 落ちはじめてから何ステップの間、輪を出すか(24=0.4秒)
  landMisses: 2,   // 空中ジャンプできずに着地を何回続けたら、案内を出すか
  wallSteps: 60,   // 壁ぎわに何ステップいたら、案内を出すか(60=1秒)
};

export const MSG_LAND = '落ちはじめたら、もう一度タップ!';
export const MSG_WALL = {
  L: '← 左の線の外をタップで、壁から離れる',
  R: '右の線の外をタップで、壁から離れる →',
};

// opts: { ring, land, wall } どの補助を使うか
export function createAssist(opts) {
  return {
    opts: { ring: false, land: false, wall: false, ...opts },
    ring: false,
    msg: null,
    wall: null,
    stuck: 0,            // 壁ぎわにいるステップ数
    takeoffJumps: null,  // 地面から跳んだ時点のジャンプ回数
    wasGround: true,
    misses: 0,           // 空中ジャンプできずに着地した回数(連続)
  };
}

export function updateAssist(a, s, p) {
  // 落ちはじめの輪
  a.ring = a.opts.ring && s.falling && !s.onGround && s.jumps < ASSIST.ringJumps && s.fallSteps <= ASSIST.ringSteps;

  // 「地面から跳んで、空中でもう一度跳べずに着地」を数える
  if (a.wasGround && !s.onGround) a.takeoffJumps = s.jumps;
  if (!a.wasGround && s.onGround) a.misses = s.jumps === a.takeoffJumps ? a.misses + 1 : 0;
  if (!s.onGround && a.takeoffJumps !== null && s.jumps > a.takeoffJumps) a.misses = 0;
  a.wasGround = s.onGround;

  // 壁ぎわで動けない
  const atL = s.x <= p.xMin + 0.5;
  const atR = s.x >= p.xMax - 0.5;
  if ((atL || atR) && s.phase === 'running') a.stuck++;
  else a.stuck = 0;
  a.wall = a.opts.wall && a.stuck >= ASSIST.wallSteps ? (atL ? 'L' : 'R') : null;

  // 一言(壁の案内を優先)
  if (a.wall) a.msg = MSG_WALL[a.wall];
  else if (a.opts.land && a.misses >= ASSIST.landMisses && s.onGround) a.msg = MSG_LAND;
  else a.msg = null;
}
