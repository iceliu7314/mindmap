// 流程圖：形狀與折線箭頭。
// 起始點的 type 為 "flow" 時整棵樹是流程圖；shape 是形狀、label 是上游連過來那條線的文字、
// to 是額外的連線 { 目標節點: 文字 }，用來匯合或回到前面的步驟。
export const SHAPES = { end: "開始／結束", step: "步驟", decide: "判斷", io: "資料" };
// 100×100 方框內的頂點；沒列出的形狀直接用圓角方框
export const POLYGONS = { decide: [[50, 0], [100, 50], [50, 100], [0, 50]], io: [[8, 0], [100, 0], [92, 100], [0, 100]] };
export const SHAPE_ICONS = {
  end: "M9 5h22a7 7 0 0 1 0 14H9A7 7 0 0 1 9 5z", step: "M5 5h30v14H5z", decide: "M20 2l15 10-15 10L5 12z", io: "M11 5h26l-8 14H3z",
};
export const shapeOf = (node, isStart) => (SHAPES[node.shape] ? node.shape : isStart ? "end" : "step");

const arrow = (x, y, dx, dy) =>
  ` M${x - dx * 8 - dy * 5},${y - dy * 8 - dx * 5} L${x},${y} L${x - dx * 8 + dy * 5},${y - dy * 8 + dx * 5}`;

// from、p 是兩個節點的方框（slant 為平行四邊形側邊內縮量），boxes 是同一張流程圖的所有方框。
// 回傳路徑（含箭頭）與文字的位置。lane 讓多條繞行的線錯開。
export function flowPath(from, p, boxes, lane = 0) {
  const mx = (b) => b.x + b.w / 2, my = (b) => b.y + b.h / 2;
  const left = (b) => b.x + (b.slant || 0), right = (b) => b.x + b.w - (b.slant || 0);
  const blocked = (points) => points.slice(1).some(([x2, y2], i) => {
    const [x1, y1] = points[i];
    return boxes.some((b) => b.id !== from.id && b.id !== p.id && Math.min(x1, x2) < b.x + b.w + 4 && Math.max(x1, x2) > b.x - 4
      && Math.min(y1, y2) < b.y + b.h + 4 && Math.max(y1, y2) > b.y - 4);
  });
  const line = (points) => points.map(([x, y], i) => `${i ? "L" : "M"}${x},${y}`).join(" ");

  // 往下：從底部連到頂部
  const y1 = from.y + from.h, y2 = p.y;
  if (y2 - y1 >= 24) {
    const turn = Math.max(y1 + 10, y2 - 46);
    const points = Math.abs(mx(from) - mx(p)) < 1 ? [[mx(p), y1], [mx(p), y2]] : [[mx(from), y1], [mx(from), turn], [mx(p), turn], [mx(p), y2]];
    if (!blocked(points)) return { d: line(points) + arrow(mx(p), y2, 0, 1), x: mx(p), y: Math.max(y2 - 27, (y1 + y2) / 2 - 4) };
  }
  // 並排：從側邊連到側邊
  const toRight = mx(p) > mx(from), sx = toRight ? right(from) : left(from), ex = toRight ? left(p) : right(p);
  if ((toRight ? ex - sx : sx - ex) >= 4 && from.y < p.y + p.h && p.y < from.y + from.h) {
    const mid = (sx + ex) / 2, points = [[sx, my(from)], [mid, my(from)], [mid, my(p)], [ex, my(p)]];
    if (!blocked(points)) return { d: line(points) + arrow(ex, my(p), toRight ? 1 : -1, 0), x: mid, y: my(p) - 14 };
  }
  // 其他（往回走或被擋住）：從外側繞過去，選比較近的一邊
  const top = Math.min(my(from), my(p)), bottom = Math.max(my(from), my(p));
  const between = boxes.filter((b) => b.y - 8 < bottom && b.y + b.h + 8 > top).concat(from, p);
  const gap = 26 + lane * 12;
  const R = Math.max(...between.map((b) => b.x + b.w)) + gap, L = Math.min(...between.map((b) => b.x)) - gap;
  const useRight = R * 2 - right(from) - right(p) <= left(from) + left(p) - L * 2;
  const x = useRight ? R : L, a = useRight ? right(from) : left(from), b = useRight ? right(p) : left(p);
  return { d: line([[a, my(from)], [x, my(from)], [x, my(p)], [b, my(p)]]) + arrow(b, my(p), useRight ? -1 : 1, 0), x, y: (my(from) + my(p)) / 2 };
}
