// 純函式：把節點資料整理成樹，並計算位置。
export const GRID = 28, GAP_X = 56, GAP_Y = 14;

// 起始點：中心主題 (root) 與其他 parent 為空字串的節點，各自是一棵樹，depth 為 0。
export function buildTree(nodes) {
  const parent = new Map(), children = new Map();
  const ids = Object.keys(nodes);
  const byOrder = (a, b) => nodes[a].order - nodes[b].order || (a < b ? -1 : 1);
  const roots = ["root", ...ids.filter((id) => id !== "root" && nodes[id].parent === "").sort(byOrder)];
  ids.forEach((id) => children.set(id, []));
  for (const id of ids) {
    if (roots.includes(id)) continue;
    // 父節點被別人刪掉時，掛回中心，內容才不會消失
    const p = nodes[id].parent !== id && nodes[nodes[id].parent] ? nodes[id].parent : "root";
    parent.set(id, p);
    children.get(p).push(id);
  }
  const depth = new Map();
  const walk = (id, d) => {
    depth.set(id, d);
    children.get(id).forEach((c) => walk(c, d + 1));
  };
  roots.forEach((id) => walk(id, 0));
  // 兩人同時互相搬移可能形成迴圈：從任一點剪開，掛回中心
  for (const id of ids.sort()) {
    if (depth.has(id)) continue;
    const siblings = children.get(parent.get(id));
    siblings.splice(siblings.indexOf(id), 1);
    parent.set(id, "root");
    children.get("root").push(id);
    walk(id, 1);
  }
  children.forEach((list) => list.sort(byOrder));
  return { parent, children, depth, roots };
}

export const sideOf = (nodes, tree, id) => {
  while (tree.depth.get(id) > 1) id = tree.parent.get(id);
  return nodes[id]?.side === "l" ? "l" : "r";
};

export function startOf(tree, id) {
  while (tree.parent.has(id)) id = tree.parent.get(id);
  return id;
}
// 節點所在那棵樹的生長方向：流程圖看起始點自己的設定（flow 向下、flowRight 向右），其餘依版面設定。
// 組織圖（org）第一層橫向展開，第二層起是往下縮排的清單（orgList）
export function kindOf(nodes, tree, id, kind) {
  const start = nodes[startOf(tree, id)];
  return start.type !== "flow" ? (kind === "org" && tree.depth.get(id) > 1 ? "orgList" : kind) : start.dir === "right" ? "flowRight" : "flow";
}
// 節點之間的距離：cross 為同層之間、main 為上下層之間。流程圖要留位置給箭頭和文字
export const spacing = (kind) => ({
  flow: { cross: 40, main: 72 }, flowRight: { cross: 30, main: 104 }, down: { cross: 24, main: GAP_X },
  org: { cross: 40, main: GAP_X }, orgList: { cross: 16, main: 20 },
}[kind] || { cross: GAP_Y, main: GAP_X });
export const isDown = (kind) => kind === "down" || kind === "flow" || kind === "org";
// 流程圖裡從側邊長出的節點：dir 為 "right"（只有起始點的 dir 才是整張圖的方向），side 為 "l" 時在左側（橫向時為上方）
export const isBeside = (nodes, tree, id) => tree.parent.has(id) && nodes[id].dir === "right" && nodes[startOf(tree, id)].type === "flow";
export const BESIDE = 64; // 側邊節點與上一步的距離，留給箭頭和文字
export const INDENT = 26; // 組織圖清單的左緣到上層中線的距離

export function subtree(tree, id) {
  const out = [id];
  for (let i = 0; i < out.length; i++) out.push(...tree.children.get(out[i]));
  return out;
}

// 分支顏色：自己的 → 祖先的 → 依第一層順序輪流
export function colorOf(nodes, tree, id) {
  if (nodes[startOf(tree, id)].type === "flow") return nodes[id].color ?? 0;
  for (;;) {
    if (nodes[id].color != null) return nodes[id].color;
    if (tree.depth.get(id) <= 1) break;
    id = tree.parent.get(id);
  }
  return tree.depth.get(id) ? tree.children.get(tree.parent.get(id)).indexOf(id) % 8 : 0;
}

export function visibleIds(nodes, tree) {
  const out = [];
  const walk = (id) => {
    out.push(id);
    if (!nodes[id].collapsed || !tree.depth.get(id)) tree.children.get(id).forEach(walk);
  };
  tree.roots.forEach(walk);
  return out;
}

// 起始點的位置以整張圖的原點為準，記錄自己的中心
export const ORIGIN = { x: 0, y: 0, w: 0, h: 0 };
const TREE_GAP = 40;
// 把 box 沿單一方向移到不碰到 others 的最近位置，回傳位移
export function clearShift(box, others, vertical) {
  const [at, len] = vertical ? ["x", "w"] : ["y", "h"], near = TREE_GAP - 8; // 留誤差，避免取整後又被推開
  const free = (v) => {
    const b = { ...box, [at]: v };
    return !others.some((o) => b.x < o.x + o.w + near && b.x + b.w + near > o.x && b.y < o.y + o.h + near && b.y + b.h + near > o.y);
  };
  const spots = [box[at], ...others.flatMap((o) => [o[at] + o[len] + TREE_GAP, o[at] - TREE_GAP - box[len]])].filter(free);
  return spots.reduce((best, v) => (Math.abs(v - box[at]) < Math.abs(best) ? v - box[at] : best), Infinity);
}
export function boundsOf(boxes) {
  const x = Math.min(...boxes.map((p) => p.x)), y = Math.min(...boxes.map((p) => p.y));
  return { x, y, w: Math.max(...boxes.map((p) => p.x + p.w)) - x, h: Math.max(...boxes.map((p) => p.y + p.h)) - y };
}

// 自動排列：同一層對齊成欄（向下生長時對齊成列）。
// size(id) → {w,h}；回傳各節點左上角座標，中心主題的中點為 (0,0)。
// expand 為 true 時連收合的分支也一起計算。
// 每個起始點自成一棵樹，互相重疊時後面的會讓開。
// moving 是拖動中的起始點位置：不讓開別人；settle 為 true（放開）時才移到最近的空位。
export function autoLayout(nodes, tree, size, kind, expand = false, moving = new Map(), settle = false) {
  const all = new Map(), taken = [];
  for (const id of [...tree.roots.filter((k) => !moving.has(k)), ...moving.keys()]) {
    const own = kindOf(nodes, tree, id, kind);
    const one = layoutTree(nodes, tree, size, own, expand, id), o = moving.get(id) || nodes[id].pos;
    let dx = id !== "root" && o ? o.x : 0, dy = id !== "root" && o ? o.y : 0;
    const box = boundsOf([...one.values()]);
    box.x += dx; box.y += dy;
    if (id !== "root" && (!moving.has(id) || settle)) {
      const shift = clearShift(box, taken, isDown(own));
      if (isDown(own)) { dx += shift; box.x += shift; } else { dy += shift; box.y += shift; }
    }
    taken.push(box);
    one.forEach((p, k) => all.set(k, { ...p, x: p.x + dx, y: p.y + dy }));
  }
  return all;
}
function layoutTree(nodes, tree, size, kind, expand, root) {
  const pos = new Map();
  const vertical = isDown(kind), { cross: gap, main: step } = spacing(kind);
  const main = (id) => (vertical ? size(id).h : size(id).w);
  const cross = (id) => (vertical ? size(id).w : size(id).h);
  const kids = (id) => (nodes[id].collapsed && !expand ? [] : tree.children.get(id));

  function arrange(list, sign) {
    const spans = new Map(), extent = [];
    const block = (l) => l.reduce((s, id) => s + spans.get(id), 0) + gap * Math.max(0, l.length - 1);
    const measure = (id, level) => {
      extent[level] = Math.max(extent[level] || 0, main(id));
      kids(id).forEach((k) => measure(k, level + 1));
      spans.set(id, Math.max(cross(id), block(kids(id))));
    };
    list.forEach((id) => measure(id, 0));
    const place = (l, edge, center, level) => {
      let c = center - block(l) / 2;
      for (const id of l) {
        const { w, h } = size(id), mid = c + spans.get(id) / 2;
        pos.set(id, vertical
          ? { x: mid - w / 2, y: edge, w, h }
          : { x: sign > 0 ? edge : -edge - w, y: mid - h / 2, w, h });
        place(kids(id), edge + extent[level] + step, mid, level + 1);
        c += spans.get(id) + gap;
      }
    };
    place(list, main(root) / 2 + step, 0, 0);
  }

  const r = size(root), top = tree.children.get(root);
  pos.set(root, { x: -r.w / 2, y: -r.h / 2, w: r.w, h: r.h });
  if (kind === "flow" || kind === "flowRight") {
    // 每一段記錄各層的左右邊界，側邊的節點才能緊鄰上一步又不壓到下方的步驟。g 是中線對齊的同一列
    const shape = (id) => {
      const half = cross(id) / 2, g = { h: main(id) }, out = { g, items: [{ id, c: 0, level: 0, g }], lo: [-half], hi: [half] };
      const merge = (s, c, down) => {
        s.items.forEach((i) => out.items.push({ ...i, c: i.c + c, level: i.level + down }));
        s.lo.forEach((v, k) => {
          out.lo[k + down] = Math.min(out.lo[k + down] ?? Infinity, v + c);
          out.hi[k + down] = Math.max(out.hi[k + down] ?? -Infinity, s.hi[k] + c);
        });
      };
      const list = kids(id), next = list.filter((k) => !isBeside(nodes, tree, k)).map(shape);
      if (next.length) {
        let c = 0, even = true;
        const mids = next.map((s) => {
          const l = -Math.min(...s.lo), r = Math.max(...s.hi), mid = c + l;
          if (Math.abs(l - r) > 0.01) even = false;
          c += l + r + gap;
          return mid;
        });
        const center = even ? (c - gap) / 2 : (mids[0] + mids.at(-1)) / 2;
        next.forEach((s, i) => merge(s, mids[i] - center, 1));
      }
      for (const sign of [1, -1]) {
        // 同一側有好幾個時，後面的依序往下一層放
        list.filter((k) => isBeside(nodes, tree, k) && (nodes[k].side === "l") === (sign < 0)).forEach((k, down) => {
          const s = shape(k);
          let c = half + BESIDE + (sign > 0 ? -s.lo[0] : s.hi[0]);
          s.lo.forEach((v, i) => {
            const edge = sign > 0 ? out.hi[i + down] : -(out.lo[i + down] ?? NaN);
            if (edge > -Infinity) c = Math.max(c, edge + (i + down ? gap : BESIDE) + (sign > 0 ? -v : s.hi[i]));
          });
          if (!down) {
            g.h = Math.max(g.h, s.g.h);
            s.items.forEach((i) => { if (i.g === s.g) i.g = g; });
          }
          merge(s, sign * c, down);
        });
      }
      return out;
    };
    const { g, items } = shape(root), extent = [];
    for (const i of items) extent[i.level] = Math.max(extent[i.level] || 0, i.g.h);
    const edges = [-g.h / 2];
    extent.forEach((v, i) => edges.push(edges[i] + v + step));
    for (const { id, c, level, g } of items) {
      const { w, h } = size(id), m = edges[level] + g.h / 2;
      pos.set(id, vertical ? { x: c - w / 2, y: m - h / 2, w, h } : { x: m - w / 2, y: c - h / 2, w, h });
    }
  } else if (kind === "org") {
    // 清單由上往下排，每一項的下層接在它下面再往右縮排；回傳這一段的右緣與下緣
    const list = (id, x, y) => {
      const { w, h } = size(id), { cross: row, main: first } = spacing("orgList");
      pos.set(id, { x, y, w, h });
      const end = { right: x + w, bottom: y + h };
      kids(id).forEach((k, i) => {
        const b = list(k, x + w / 2 + INDENT, end.bottom + (i ? row : first));
        end.right = Math.max(end.right, b.right); end.bottom = b.bottom;
      });
      return end;
    };
    let x = 0;
    for (const id of top) x = list(id, x, r.h / 2 + step).right + gap;
    if (top.length) {
      const mid = (id) => pos.get(id).x + pos.get(id).w / 2, shift = (mid(top[0]) + mid(top.at(-1))) / 2;
      pos.forEach((p, id) => { if (id !== root) p.x -= shift; });
    }
  } else if (kind === "both") {
    arrange(top.filter((id) => nodes[id].side !== "l"), 1);
    arrange(top.filter((id) => nodes[id].side === "l"), -1);
  } else arrange(top, kind === "left" ? -1 : 1);
  return pos;
}

// 自由位置以「相對父節點」記錄，搬動父節點時整個分支會跟著走。
// a 是對齊點：l = 自己的左緣對父節點右緣、r = 自己的右緣對父節點左緣、c = 中線對中線。
// 這樣文字變長時會往外長，不會壓到父節點。
export function toOffset(from, p, kind) {
  const y = p.y + p.h / 2 - from.y - from.h / 2;
  const dx = p.x + p.w / 2 - from.x - from.w / 2;
  if (isDown(kind)) return { a: "c", x: dx, y };
  return dx >= 0 ? { a: "l", x: p.x - from.x - from.w, y } : { a: "r", x: p.x + p.w - from.x, y };
}
export function fromOffset(from, o, { w, h }) {
  const y = from.y + from.h / 2 + o.y - h / 2;
  const x = o.a === "l" ? from.x + from.w + o.x
    : o.a === "r" ? from.x + o.x - w
      : from.x + from.w / 2 + o.x - w / 2;
  return { x, y, w, h };
}

// 組織圖的直角連線；自由拖動後位置不適合時退回一般曲線
export function orgPath(from, p, list) {
  const x1 = from.x + from.w / 2, y1 = from.y + from.h, x2 = p.x + p.w / 2, y2 = p.y + p.h / 2;
  if (!list && p.y >= y1 + 8) {
    const turn = y1 + Math.min(24, (p.y - y1) / 2);
    return `M${x1},${y1} V${turn} H${x2} V${p.y}`;
  }
  if (list && y2 > y1 + 4 && p.x >= x1 + 6) return `M${x1},${y1} V${y2} H${p.x}`;
  if (list && y2 > y1 + 4 && p.x + p.w <= x1 - 6) return `M${x1},${y1} V${y2} H${p.x + p.w}`;
  return linkPath(from, p, true);
}

// 不同分支之間的關聯線：從側邊拉出曲線，箭頭指向 p；左右沒有錯開時從右側繞過去
export function relationPath(from, p) {
  const y1 = from.y + from.h / 2, y2 = p.y + p.h / 2, r1 = from.x + from.w, r2 = p.x + p.w;
  let x1, x2, c1, c2, dir;
  if (p.x >= r1 + 24 || r2 <= from.x - 24) {
    dir = p.x > from.x ? 1 : -1;
    x1 = dir > 0 ? r1 : from.x; x2 = dir > 0 ? p.x : r2;
    const bend = Math.max(40, Math.abs(x2 - x1) / 2);
    c1 = x1 + dir * bend; c2 = x2 - dir * bend;
  } else {
    dir = -1; x1 = r1; x2 = r2;
    c1 = c2 = Math.max(r1, r2) + Math.min(140, Math.max(40, Math.abs(y2 - y1) / 4));
  }
  const tip = `M${x2},${y2} l${-dir * 7},-4.5 M${x2},${y2} l${-dir * 7},4.5`;
  return { d: `M${x1},${y1} C${c1},${y1} ${c2},${y2} ${x2},${y2} ${tip}`, x: (x1 + x2 + 3 * (c1 + c2)) / 8, y: (y1 + y2) / 2 };
}

// 心智圖的線從節點 p 的哪一邊進來，判斷方式和 orgPath、linkPath 相同
export function entrySide(from, p, vertical, list) {
  const mx = p.x + p.w / 2, fx = from.x + from.w / 2, bottom = from.y + from.h;
  if (list && p.y + p.h / 2 > bottom + 4) {
    if (p.x >= fx + 6) return "left";
    if (p.x + p.w <= fx - 6) return "right";
  }
  const apartX = p.x >= from.x + from.w || p.x + p.w <= from.x, apartY = p.y >= bottom || p.y + p.h <= from.y;
  if (apartY && (vertical || list || !apartX)) return p.y > from.y ? "up" : "down";
  return mx >= fx ? "left" : "right";
}

// 兩個方塊之間的連線
export function linkPath(from, p, vertical) {
  const apartX = p.x >= from.x + from.w || p.x + p.w <= from.x;
  const apartY = p.y >= from.y + from.h || p.y + p.h <= from.y;
  if (apartY && (vertical || !apartX)) {
    const down = p.y > from.y, x1 = from.x + from.w / 2, x2 = p.x + p.w / 2;
    const y1 = down ? from.y + from.h : from.y, y2 = down ? p.y : p.y + p.h, mid = (y1 + y2) / 2;
    return `M${x1},${y1} C${x1},${mid} ${x2},${mid} ${x2},${y2}`;
  }
  const right = p.x + p.w / 2 >= from.x + from.w / 2, y1 = from.y + from.h / 2, y2 = p.y + p.h / 2;
  const x1 = right ? from.x + from.w : from.x, x2 = right ? p.x : p.x + p.w, mid = (x1 + x2) / 2;
  return `M${x1},${y1} C${mid},${y1} ${mid},${y2} ${x2},${y2}`;
}