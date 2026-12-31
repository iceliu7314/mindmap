// 流程圖：形狀與折線箭頭。
// 起始點的 type 為 "flow" 時整棵樹是流程圖，dir 為 "right" 時橫向；shape 是形狀、label 是上游連過來那條線的文字、
// to 是額外的連線 { 目標節點: 文字 }，用來匯合或回到前面的步驟。
export const SHAPES = { end: "開始／結束", step: "步驟", decide: "判斷", io: "資料" };
// 100×100 方框內的頂點；沒列出的形狀直接用圓角方框
export const POLYGONS = { decide: [[50, 0], [100, 50], [50, 100], [0, 50]], io: [[8, 0], [100, 0], [92, 100], [0, 100]] };
// 換算成 w×h 的實際座標，並把每一邊往內縮 d（負值為往外），外框才能和矩形的邊框一樣粗、一樣貼齊外緣
export function insetPolygon(points, w, h, d) {
  const edges = points.map(([x, y], i) => {
    const [x2, y2] = points[(i + 1) % points.length];
    const ax = x * w / 100, ay = y * h / 100, dx = x2 * w / 100 - ax, dy = y2 * h / 100 - ay, len = Math.hypot(dx, dy) || 1;
    return { x: ax - dy / len * d, y: ay + dx / len * d, dx, dy };
  });
  return edges.map((b, i) => {
    const a = edges.at(i - 1), k = ((b.x - a.x) * b.dy - (b.y - a.y) * b.dx) / (a.dx * b.dy - a.dy * b.dx || 1);
    return [a.x + a.dx * k, a.y + a.dy * k];
  });
}
export const SHAPE_ICONS = {
  end: "M9 5h22a7 7 0 0 1 0 14H9A7 7 0 0 1 9 5z", step: "M5 5h30v14H5z", decide: "M20 2l15 10-15 10L5 12z", io: "M11 5h26l-8 14H3z",
};
export const shapeOf = (node, isStart) => (SHAPES[node.shape] ? node.shape : isStart ? "end" : "step");

// 順著方向的線預設在哪裡轉折；不需要轉折或不是順著方向時回傳 null
export function usualTurn(from, p, across) {
  const [at, len, x, w, tail] = across ? ["x", "w", "y", "h", 78] : ["y", "h", "x", "w", 46];
  const end = (b) => (across && b.slant) || 0, y1 = from[at] + from[len] - end(from), y2 = p[at] + end(p);
  if (y2 - y1 < 24 || Math.abs(from[x] + from[w] / 2 - p[x] - p[w] / 2) < 1) return null;
  return Math.max(y1 + 10, y2 - tail);
}

// from、p 是兩個節點的方框（slant 為平行四邊形側邊內縮量），boxes 是同一張流程圖的所有方框。
// 回傳路徑（含箭頭）、文字的位置，以及箭頭從目標的哪一邊進入（into）。lane 讓多條繞行的線錯開。
// beside 為 true 時優先從側邊接出（從側邊新增的節點）。
// turn 是和同一個上一步的其他線共用的轉折位置；bend 是手動調整的位置，格式為「走法:距離」，
// 走法 v 順著方向、h 並排、t 從側邊繞到前端、o 從外側繞；目前走法不同時不採用。
// 回傳的 bend 是可以拖動的那一段：at 為目前位置、base 為距離的起算點、axis 為拖動的方向。
// 橫向時把 x、y 對調，用同一套「往下」的算法，最後再對調回來。
export function flowPath(from, p, boxes, lane = 0, across = false, { beside = false, turn: shared, bend } = {}) {
  const want = bend?.[0], off = bend ? +bend.slice(2) : 0;
  const clamp = (v, a, b) => Math.max(Math.min(a, b), Math.min(Math.max(a, b), v));
  if (across) {
    const flip = (b) => ({ id: b.id, x: b.y, y: b.x, w: b.h, h: b.w, inset: b.slant || 0 });
    from = flip(from); p = flip(p); boxes = boxes.map(flip);
  }
  const mx = (b) => b.x + b.w / 2, my = (b) => b.y + b.h / 2;
  const side = (b) => (across ? 0 : b.slant || 0), end = (b) => b.inset || 0;
  const left = (b) => b.x + side(b), right = (b) => b.x + b.w - side(b);
  const blocked = (points) => points.slice(1).some(([x2, y2], i) => {
    const [x1, y1] = points[i];
    return boxes.some((b) => b.id !== from.id && b.id !== p.id && Math.min(x1, x2) < b.x + b.w + 4 && Math.max(x1, x2) > b.x - 4
      && Math.min(y1, y2) < b.y + b.h + 4 && Math.max(y1, y2) > b.y - 4);
  });
  const at = ([x, y]) => (across ? `${y},${x}` : `${x},${y}`);
  const line = (points) => points.map((q, i) => (i ? "L" : "M") + at(q)).join(" ");
  // 箭頭指向 (dx, dy)
  const finish = (points, dx, dy, x, y, kind, base, i = 1) => {
    const [ex, ey] = points.at(-1);
    const head = [[ex - dx * 8 - dy * 5, ey - dy * 8 - dx * 5], [ex, ey], [ex - dx * 8 + dy * 5, ey - dy * 8 + dx * 5]];
    const [ax, ay] = across ? [dy, dx] : [dx, dy];
    const flat = kind === "v" || kind === "t", [p1, p2] = (kind ? [points[i], points[i + 1]] : []).map(([a, b]) => (across ? { x: b, y: a } : { x: a, y: b }));
    const grip = kind && { kind, base, at: points[i][flat ? 1 : 0], axis: flat !== across ? "y" : "x", p1, p2 };
    return { bend: grip, d: `${line(points)} ${line(head)}`, x: across ? y : x, y: across ? x : y, into: ax > 0 ? "left" : ax < 0 ? "right" : ay > 0 ? "up" : "down" };
  };

  // 並排：從側邊連到側邊
  const sideways = (loose) => {
    const toRight = mx(p) > mx(from), sx = toRight ? right(from) : left(from), ex = toRight ? left(p) : right(p);
    if ((toRight ? ex - sx : sx - ex) < (loose ? 20 : 4) || (!loose && (from.y >= p.y + p.h || p.y >= from.y + from.h))) return null;
    // 中間轉折被擋住時，改在離開 from 不遠處轉折
    const near = sx + (toRight ? 22 : -22), own = want === "h" && Math.abs(ex - sx) >= 24;
    for (const turn of own ? [clamp(sx + off, sx + (toRight ? 8 : -8), ex - (toRight ? 14 : -14))] : loose ? [(sx + ex) / 2, near] : [(sx + ex) / 2]) {
      const points = [[sx, my(from)], [turn, my(from)], [turn, my(p)], [ex, my(p)]];
      // 有高低差時文字放在靠近目標的那一段
      const x = Math.abs(my(from) - my(p)) < 1 ? turn : (turn + ex) / 2;
      if (own || !blocked(points)) return finish(points, toRight ? 1 : -1, 0, x, across ? my(p) : my(p) - 14, "h", sx);
    }
    // 旁邊也有東西時，從側邊出來、繞到目標的前端
    const y2 = p.y + end(p), turn = want === "t" ? clamp(my(from) + off, my(from) + 8, y2 - 14) : y2 - (across ? 78 : 46), points = [[sx, my(from)], [near, my(from)], [near, turn], [mx(p), turn], [mx(p), y2]];
    return loose && y2 - 22 > my(from) && turn > my(from) && (want === "t" || !blocked(points)) ? finish(points, 0, 1, mx(p), (turn + y2) / 2 - 4, "t", my(from), 2) : null;
  };
  const first = beside && sideways(true);
  if (first) return first;
  // 順著方向：從尾端連到前端。橫向時文字也是橫的，要留比較長的一段
  const y1 = from.y + from.h - end(from), y2 = p.y + end(p), tail = across ? 78 : 46;
  if (y2 - y1 >= 24) {
    const usual = Math.max(y1 + 10, y2 - tail), own = want === "v";
    if (Math.abs(mx(from) - mx(p)) < 1) {
      const points = [[mx(p), y1], [mx(p), y2]];
      if (!blocked(points)) return finish(points, 0, 1, mx(p), (y1 + y2) / 2 - 4);
    } else for (const turn of own ? [clamp(y1 + off, y1 + 8, y2 - 14)] : shared == null ? [usual] : [shared, usual]) {
      const points = [[mx(from), y1], [mx(from), turn], [mx(p), turn], [mx(p), y2]];
      if (own || !blocked(points)) return finish(points, 0, 1, mx(p), (turn + y2) / 2 - 4, "v", y1);
    }
  }
  const level = sideways(false);
  if (level) return level;
  // 其他（往回走或被擋住）：從外側繞過去，選比較近的一邊
  const top = Math.min(my(from), my(p)), bottom = Math.max(my(from), my(p));
  const between = boxes.filter((b) => b.y - 8 < bottom && b.y + b.h + 8 > top).concat(from, p);
  const gap = 26 + lane * 12;
  const R = Math.max(...between.map((b) => b.x + b.w)) + gap, L = Math.min(...between.map((b) => b.x)) - gap;
  const useRight = R * 2 - right(from) - right(p) <= left(from) + left(p) - L * 2;
  let x = useRight ? R : L;
  if (want === "o") {
    // 手動位置不能落在兩端的方塊裡，落在裡面時移到最近的外側
    const spots = [mx(from) + off, ...[from, p].flatMap((b) => [left(b) - 14, right(b) + 14])];
    const free = spots.filter((v) => [from, p].every((b) => v <= left(b) - 13 || v >= right(b) + 13));
    x = free.reduce((best, v) => (Math.abs(v - spots[0]) < Math.abs(best - spots[0]) ? v : best));
  }
  const a = x > mx(from) ? right(from) : left(from), after = x > mx(p);
  return finish([[a, my(from)], [x, my(from)], [x, my(p)], [after ? right(p) : left(p), my(p)]], after ? -1 : 1, 0, x, (my(from) + my(p)) / 2, "o", mx(from));
}
