// 純函式：把節點資料整理成樹，並計算位置。
const GAP_X = 56, GAP_Y = 14;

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

// size(id) → {w,h}；回傳各節點左上角座標，中心主題的中點為 (0,0)
export function layout(nodes, tree, size) {
  const pos = new Map(), heights = new Map();
  const kids = (id) => (nodes[id].collapsed ? [] : tree.children.get(id));
  const block = (list) => list.reduce((s, id) => s + measure(id), 0) + GAP_Y * Math.max(0, list.length - 1);
  function measure(id) {
    if (!heights.has(id)) heights.set(id, Math.max(size(id).h, block(kids(id))));
    return heights.get(id);
  }
  function place(list, edge, centerY, dir) {
    let y = centerY - block(list) / 2;
    for (const id of list) {
      const { w, h } = size(id), full = measure(id), cy = y + full / 2;
      const x = dir > 0 ? edge : edge - w;
      pos.set(id, { x, y: cy - h / 2, w, h });
      place(kids(id), dir > 0 ? x + w + GAP_X : x - GAP_X, cy, dir);
      y += full + GAP_Y;
    }
  }
  const r = size("root");
  pos.set("root", { x: -r.w / 2, y: -r.h / 2, w: r.w, h: r.h });
  const top = tree.children.get("root");
  place(top.filter((id) => nodes[id].side !== "l"), r.w / 2 + GAP_X, 0, 1);
  place(top.filter((id) => nodes[id].side === "l"), -r.w / 2 - GAP_X, 0, -1);
  return pos;
}
