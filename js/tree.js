// 純函式：把節點資料整理成樹，並計算位置。
export const GRID = 28, GAP_X = 56, GAP_Y = 14;

export function buildTree(nodes) {
  const parent = new Map(), children = new Map();
  const ids = Object.keys(nodes);
  const byOrder = (a, b) => nodes[a].order - nodes[b].order || (a < b ? -1 : 1);
  ids.forEach((id) => children.set(id, []));
  for (const id of ids) {
    if (id === "root") continue;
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
  walk("root", 0);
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
  return { parent, children, depth };
}

export const sideOf = (nodes, tree, id) => {
  while (tree.depth.get(id) > 1) id = tree.parent.get(id);
  return nodes[id]?.side === "l" ? "l" : "r";
};

export function subtree(tree, id) {
  const out = [id];
  for (let i = 0; i < out.length; i++) out.push(...tree.children.get(out[i]));
  return out;
}

// 分支顏色：自己的 → 祖先的 → 依第一層順序輪流
export function colorOf(nodes, tree, id) {
  for (;;) {
    if (nodes[id].color != null) return nodes[id].color;
    if (tree.depth.get(id) <= 1) break;
    id = tree.parent.get(id);
  }
  return id === "root" ? 0 : tree.children.get("root").indexOf(id) % 8;
}

export function visibleIds(nodes, tree) {
  const out = [];
  const walk = (id) => {
    out.push(id);
    if (!nodes[id].collapsed || id === "root") tree.children.get(id).forEach(walk);
  };
  walk("root");
  return out;
}

// 自動排列：同一層對齊成欄（向下生長時對齊成列）。
// size(id) → {w,h}；回傳各節點左上角座標，中心主題的中點為 (0,0)。
// expand 為 true 時連收合的分支也一起計算。
export function autoLayout(nodes, tree, size, kind, expand = false) {
  const pos = new Map();
  const vertical = kind === "down";
  const gap = vertical ? 24 : GAP_Y;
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
        place(kids(id), edge + extent[level] + GAP_X, mid, level + 1);
        c += spans.get(id) + gap;
      }
    };
    place(list, main("root") / 2 + GAP_X, 0, 0);
  }

  const r = size("root"), top = tree.children.get("root");
  pos.set("root", { x: -r.w / 2, y: -r.h / 2, w: r.w, h: r.h });
  if (kind === "both") {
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
  if (kind === "down") return { a: "c", x: dx, y };
  return dx >= 0 ? { a: "l", x: p.x - from.x - from.w, y } : { a: "r", x: p.x + p.w - from.x, y };
}
export function fromOffset(from, o, { w, h }) {
  const y = from.y + from.h / 2 + o.y - h / 2;
  const x = o.a === "l" ? from.x + from.w + o.x
    : o.a === "r" ? from.x + o.x - w
      : from.x + from.w / 2 + o.x - w / 2;
  return { x, y, w, h };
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