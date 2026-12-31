import {
  GAP_X, GAP_Y, GRID, autoLayout, buildTree, colorOf, fromOffset, linkPath, sideOf, subtree, toOffset, visibleIds, ORIGIN, boundsOf, clearShift,
  BESIDE, INDENT, entrySide, isBeside, isDown, kindOf, orgPath, relationPath, spacing, startOf,
} from "./tree.js";
import { exportMap } from "./export.js";
import { POLYGONS, SHAPES, SHAPE_ICONS, flowPath, insetPolygon, shapeOf, usualTurn } from "./flow.js";
import { isDenied, newId, showCode } from "./store.js";
import { avatar, confirmDialog, copy, el, openDialog, toast, userColor, viewOnly } from "./ui.js";

const SVG = "http://www.w3.org/2000/svg";
const LAYOUTS = { both: "左右展開", right: "全部向右", left: "全部向左", down: "全部向下", org: "組織圖" };
const PANEL_KEY = "mindmap-panel";
const COLOR_NAMES = ["青綠", "珊瑚", "靛藍", "琥珀", "紫", "橄欖", "玫紅", "天藍"];

export function openEditor(root, store, mapId, goHome) {
  let map = null, nodes = {}, tree = null, pos = new Map();
  let selected = "root", editing = null, wantEdit = null, fitted = false, closed = false;
  let undoStack = [], redoStack = [], wantFit = false, wantRoom = null, drag = null;
  let multi = new Set(), selectMode = false, linking = null; // multi 只在選取兩個以上時使用，selected 一定在其中
  let settings = { layout: "both", mode: "auto", snap: true };
  const view = { x: 0, y: 0, k: 1 };
  const elements = new Map(), sizes = new Map(), links = new Map(), tags = new Map();
  const folds = new Map(); // 只能檢視時，收合狀態只留在自己的畫面
  const me = store.user.uid;

  // ── 畫面 ──────────────────────────────────────────────
  const btn = (label, title, fn, cls) =>
    el("button", { title, "aria-label": title, class: cls, onclick: fn }, label);
  const titleInput = el("input", { class: "map-title", "aria-label": "心智圖名稱", maxlength: "200", readonly: viewOnly && "" });
  const statusText = el("span", { class: "status", role: "status" });
  const people = el("div", { class: "people" });
  const svg = document.createElementNS(SVG, "svg");
  const grips = el("div", {}), gripOf = new Map(), lines = new Map(); // 流程圖線上可拖動的那一段
  const world = el("div", { class: "world" }, svg, grips);
  let hovered = null, addTo = null, sizing = null, bending = null;
  const entries = new Map(); // 流程圖每個方塊有箭頭進來的邊
  const sizers = el("div", { hidden: true }, ...[[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => {
    const b = el("div", { class: `sizer ${x * y > 0 ? "nwse" : "nesw"}`, title: "拖動調整大小，連按兩下恢復自動大小", "data-x": x, "data-y": y,
      onpointerdown: (e) => startSize(e, b), onpointermove: (e) => moveSize(e, b),
      onpointerup: (e) => endSize(e, true), onpointercancel: (e) => endSize(e, false),
      ondblclick: (e) => { e.stopPropagation(); resetSize(); } });
    return b;
  }));
  const adders = el("div", { class: "adders", hidden: true }, ...["up", "right", "down", "left"].map((dir) =>
    el("button", { class: "adder", tabindex: "-1", "data-dir": dir, onclick: () => { const id = addTo; showAdders(null); if (id) addToward(id, dir); } }, "＋")));
  world.append(adders, sizers);
  const canvas = el("div", { class: "canvas", tabindex: "0", "aria-label": "心智圖畫布" }, world);
  const undoBtn = btn("↶", "復原 (Ctrl+Z)", () => undo(), "step");
  const redoBtn = btn("↷", "重做 (Ctrl+Y)", () => redo(), "step");
  const childBtn = btn("＋子節點", "新增子節點 (Tab)", () => addChild());
  const siblingBtn = btn("＋同層", "新增同層節點 (Enter)", () => addSibling());
  const startBtn = btn("＋起始點", "新增起始點 (連按兩下空白處)", () => chooseStart());
  const deleteBtn = btn("刪除", "刪除節點 (Delete)", () => remove());
  const selectBtn = btn("框選", "框選多個節點 (Shift+拖曳空白處)", () => setSelectMode(!selectMode), "select-mode");
  const swatches = el("div", { class: "swatches", role: "group", "aria-label": "分支顏色" },
    ...COLOR_NAMES.map((n, i) => btn("", n, () => {
      const ids = picked();
      if (ids.length) commit(Object.fromEntries(ids.map((id) => [`${id}/color`, i])));
    }, `swatch c${i}`)));

  // 選到起始點或流程圖節點時，工具列上方多一列
  const typeBtns = [["mind", "心智圖"], ["flow", "流程圖"]].map(([k, name]) => el("button", { "data-k": k, onclick: () => setType(k) }, name));
  const shapeBtns = Object.entries(SHAPES).map(([k, name]) =>
    el("button", { "data-k": k, title: name, onclick: () => setShape(k) }, layoutIcon(k), el("span", {}, name)));
  const typeRow = el("div", { role: "group", "aria-label": "起始點型態" }, ...typeBtns);
  const shapeRow = el("div", { role: "group", "aria-label": "形狀" }, ...shapeBtns);
  const labelBtn = btn("連線文字", "上一步連過來那條線的文字", () => editLink(selected));
  const linkBtn = btn("連到…", "再拉一條線到其他步驟", () => startLink());
  const flowbar = el("div", { class: "flowbar" }, typeRow, shapeRow, labelBtn, linkBtn);

  const layoutBtns = Object.entries(LAYOUTS).map(([k, name]) =>
    el("button", { "data-k": k, onclick: () => setLayout(k) }, layoutIcon(k), el("span", {}, name)));
  const dirBtns = [["down", "向下"], ["right", "向右"]].map(([k, name]) =>
    el("button", { "data-k": k, onclick: () => setDir(k) }, layoutIcon(k === "down" ? "flow" : "flowRight"), el("span", {}, name)));
  const layoutTitle = el("h3", {});
  const layoutRow = el("div", { class: "layouts", role: "group", "aria-label": "心智圖分布方式" }, ...layoutBtns);
  const dirRow = el("div", { class: "layouts dirs", role: "group", "aria-label": "流程圖方向" }, ...dirBtns);
  const modeBtns = [["auto", "自動格線"], ["free", "自由拖動"]].map(([k, name]) =>
    el("button", { "data-k": k, onclick: () => setMode(k) }, name));
  const snapBox = el("input", { type: "checkbox", onchange: () => commit({ "@snap": snapBox.checked }) });
  const snapRow = el("label", {}, snapBox, "拖動時對齊格線");
  const tidyBtn = el("button", { onclick: () => (isFlow(selected) ? setDir(nodes[startOf(tree, selected)].dir || "down") : setLayout(settings.layout)) });
  const modeHint = el("p", {});
  const panel = el("details", { class: "panel", ontoggle: () => localStorage.setItem(PANEL_KEY, panel.open ? "1" : "0") },
    el("summary", {}, "版面設定"),
    layoutTitle, layoutRow, dirRow,
    el("h3", {}, "節點擺放"),
    el("div", { class: "modes", role: "group", "aria-label": "節點擺放" }, ...modeBtns),
    modeHint, snapRow, tidyBtn);
  panel.open = (localStorage.getItem(PANEL_KEY) ?? (innerWidth > 900 ? "1" : "0")) === "1";

  root.replaceChildren(el("div", { class: viewOnly ? "editor viewing" : "editor" },
    el("header", { class: "topbar" },
      btn("←", "回到我的心智圖", () => goHome(), "quiet"),
      titleInput, statusText, people,
      btn("匯出", "匯出成圖片或 PDF", showExport),
      btn("邀請", "邀請他人加入", showInvite, "primary")),
    canvas, !viewOnly && panel, !viewOnly && flowbar, viewOnly && el("p", { class: "view-note" }, "手機、平板僅供檢視"),
    !viewOnly && el("div", { class: "toolbar", role: "toolbar", "aria-label": "編輯工具" },
      selectBtn, childBtn, siblingBtn, startBtn,
      btn("編輯", "編輯文字 (F2 或連按兩下)", () => startEdit(selected)),
      deleteBtn, swatches, undoBtn, redoBtn),
    el("div", { class: "zoom" },
      btn("－", "縮小", () => zoomBy(1 / 1.2)),
      btn("全圖", "顯示整張圖", () => fit()),
      btn("＋", "放大", () => zoomBy(1.2)),
      !viewOnly && btn("?", "快速鍵", showHelp))));

  // ── 同步 ──────────────────────────────────────────────
  const session = store.openMap(mapId, {
    onMap(next) {
      map = next;
      nodes = {};
      const s = map.settings || {};
      settings = {
        layout: LAYOUTS[s.layout] ? s.layout : "both",
        mode: s.mode === "free" ? "free" : "auto",
        snap: s.snap !== false,
      };
      for (const [id, n] of Object.entries(map.nodes || {})) {
        if (typeof n.text === "string" && typeof n.parent === "string") nodes[id] = folds.has(id) ? { ...n, collapsed: folds.get(id) } : n;
      }
      if (!nodes.root) return;
      const oldParent = tree?.parent.get(selected);
      tree = buildTree(nodes);
      if (editing && !nodes[editing.id]) {
        clearTimeout(editing.timer);
        editing = null;
        toast("這個節點已被其他人刪除。");
      }
      if (multi.size) {
        const shown = new Set(visibleIds(nodes, tree));
        multi = new Set([...multi].filter((id) => shown.has(id)));
        if (multi.size && !multi.has(selected)) selected = [...multi][0];
        if (multi.size < 2) multi = new Set();
      }
      if (!nodes[selected]) select(nodes[oldParent] ? oldParent : "root");
      revealSelected();
      render();
      renderHeader();
      if (wantRoom) { const id = wantRoom; wantRoom = null; makeRoom(id); }
      if (!fitted) { fitted = true; fit(); canvas.focus(); }
      else if (wantFit) { wantFit = false; fit(); }
      if (wantEdit && nodes[wantEdit]) {
        const id = wantEdit;
        wantEdit = null;
        startEdit(id, true);
      }
    },
    onGone() { toast("這張心智圖已刪除，或你已不在成員名單中。"); goHome(); },
    onStatus({ online, pending }) {
      statusText.textContent = !online ? "離線，重新連線中…" : pending ? "儲存中…" : "已儲存";
      statusText.classList.toggle("warn", !online);
    },
    onError(e) {
      toast(isDenied(e) ? "這次修改沒有存入：節點可能已被刪除，或你沒有權限。" : `儲存失敗：${e.message}`);
    },
  });

  const others = () => {
    const out = [];
    for (const [uid, tabs] of Object.entries(map?.presence || {})) {
      if (!map.members[uid]) continue;
      for (const [tab, p] of Object.entries(tabs)) if (tab !== session.tab) out.push({ uid, ...p });
    }
    return out;
  };

  // ── 修改與復原 ─────────────────────────────────────────
  const inverse = (patch) => Object.fromEntries(Object.keys(patch).map((k) => {
    if (k[0] === "@") return [k, map.settings?.[k.slice(1)] ?? null];
    const [id, field] = k.split("/");
    return [k, (field ? nodes[id]?.[field] : nodes[id]) ?? null];
  }));
  function commit(patch) {
    if (viewOnly) return;
    undoStack.push(inverse(patch));
    if (undoStack.length > 100) undoStack.shift();
    redoStack = [];
    session.patchNodes(patch);
    updateToolbar();
  }
  function step(from, to) {
    if (editing) finishEdit(true);
    const patch = from.pop();
    if (patch) {
      // 略過已被別人刪除的節點
      for (const k of Object.keys(patch)) {
        const [id, field] = k.split("/");
        if (field && !nodes[id]) delete patch[k];
      }
      if (Object.keys(patch).length) { to.push(inverse(patch)); session.patchNodes(patch); }
    }
    updateToolbar();
  }
  const undo = () => step(undoStack, redoStack);
  const redo = () => step(redoStack, undoStack);

  function add(parent, order, side, spot, beside = false) {
    const id = newId("n");
    const node = { text: "", parent, order };
    if (isFlow(parent) && shapeOf(nodes[parent], isStart(parent)) === "decide") {
      const used = tree.children.get(parent).map((k) => nodes[k].label), label = ["是", "否"].find((t) => !used.includes(t));
      if (label) node.label = label;
    }
    if (isStart(parent) || beside) node.side = side;
    if (beside) node.dir = "right";
    const patch = { [id]: node };
    if (nodes[parent].collapsed) patch[`${parent}/collapsed`] = null;
    if (settings.mode === "free") node.pos = spot || freeSpot(parent);
    wantEdit = id;
    commit(patch);
  }
  // 新的起始點放在 at（預設為畫面中央），有東西擋住就移到旁邊最近的空位
  function chooseStart(at) {
    if (editing) finishEdit(true);
    const pick = (type, icon, name, hint) => el("button", { onclick: () => { dialog.close(); addStart(type, at); } },
      layoutIcon(icon), el("strong", {}, name), el("small", {}, hint));
    const dialog = openDialog("新增起始點", el("div", { class: "formats two" },
      pick("mind", "both", "心智圖", "從中心向外展開想法"), pick("flow", "flow", "流程圖", "步驟、判斷與箭頭")));
  }
  function addStart(type, at) {
    if (editing) finishEdit(true);
    if (!tree) return;
    const left = inset(), g = (v) => Math.round(v / GRID) * GRID;
    at ||= { x: (left + (canvas.clientWidth - left) / 2 - view.x) / view.k, y: ((canvas.clientHeight - foot()) / 2 - view.y) / view.k };
    const c = settings.snap || settings.mode === "auto" ? { x: g(at.x), y: g(at.y) } : at;
    const box = { x: c.x - 60, y: c.y - 30, w: 120, h: 60 }, down = type === "flow" || isDown(settings.layout); // 新流程圖預設向下
    const others = settings.mode === "free" ? [...pos.values()]
      : tree.roots.map((r) => boundsOf(subtree(tree, r).filter((id) => pos.has(id)).map((id) => pos.get(id))));
    const shift = clearShift(box, others, down), id = newId("n");
    wantEdit = id;
    commit({ [id]: {
      text: type === "flow" ? "開始" : "", ...(type === "flow" && { type }), parent: "", order: nodes[tree.roots.at(-1)].order + 1,
      pos: round({ a: "c", x: c.x + (down ? shift : 0), y: c.y + (down ? 0 : shift) }),
    } });
  }
  function addChild(parent = selected) {
    if (editing) finishEdit(true);
    if (!nodes[parent]) return;
    const kids = tree.children.get(parent);
    const left = kids.filter((k) => nodes[k].side === "l").length;
    add(parent, kids.length ? nodes[kids.at(-1)].order + 1 : 0, left < kids.length - left ? "l" : "r");
  }
  function addSibling() {
    if (editing) finishEdit(true);
    if (!nodes[selected]) return;
    if (isStart(selected)) return addChild();
    const parent = tree.parent.get(selected);
    const beside = isBeside(nodes, tree, selected);
    add(parent, ordersNear(parent, selected, true)[0], beside ? nodes[selected].side : sideOf(nodes, tree, selected), null, beside);
  }
  // 從流程圖方塊的某一邊新增：順著流程的一邊是下一步，其他邊是另一條分支
  function addBeside(id, dir) {
    if (editing) finishEdit(true);
    if (!nodes[id] || !isFlow(id)) return;
    const right = kindOf(nodes, tree, id) === "flowRight", free = settings.mode === "free";
    const kids = tree.children.get(id), ahead = dir === (right ? "right" : "down");
    const first = !ahead && (dir === "left" || dir === "up"), beside = !ahead && dir !== (right ? "left" : "up");
    const order = !kids.length ? 0 : first && !beside ? nodes[kids[0]].order - 1 : nodes[kids.at(-1)].order + 1;
    add(id, order, beside && first ? "l" : "r", free ? besideSpot(id, dir, right, ahead) : null, beside);
  }
  const OPPOSITE = { up: "down", down: "up", left: "right", right: "left" };
  // 心智圖節點可以新增的方向：遠離上層的一邊是子節點，兩旁是同層的前一個、後一個；線進來的一邊不能新增
  function mindSides(id) {
    const kind = kindOf(nodes, tree, id, settings.layout), child = (list) => Object.fromEntries(list.map((d) => [d, "child"]));
    if (isStart(id)) return child(settings.mode === "free" ? Object.keys(OPPOSITE) : isDown(kind) ? ["down"] : kind === "both" ? ["left", "right"] : [kind]);
    const out = OPPOSITE[entrySide(pos.get(tree.parent.get(id)), pos.get(id), isDown(kind), kind === "orgList")];
    return { [out]: "child", ...(out === "left" || out === "right" ? { up: "before", down: "after" } : { left: "before", right: "after" }) };
  }
  function addToward(id, dir) {
    if (editing) finishEdit(true);
    if (!nodes[id] || !pos.has(id)) return;
    if (isFlow(id)) return addBeside(id, dir);
    const what = mindSides(id)[dir], free = settings.mode === "free";
    if (what === "child") {
      const kids = tree.children.get(id), kind = kindOf(nodes, tree, id, settings.layout);
      const usual = isDown(kind) ? dir === "down" : dir === "left" || dir === "right";
      add(id, kids.length ? nodes[kids.at(-1)].order + 1 : 0, dir === "left" ? "l" : "r",
        !free ? null : usual ? freeSpot(id, null, dir === "left") : besideSpot(id, dir, false, false));
    } else if (what) {
      const parent = tree.parent.get(id);
      add(parent, ordersNear(parent, id, what === "after")[0], sideOf(nodes, tree, id), free ? siblingSpot(id, dir) : null);
    }
  }
  // 自由模式下緊鄰某個節點的同層位置；有東西擋住就沿同一方向再往外
  function siblingSpot(id, dir) {
    const all = computePositions(true), p = all.get(id), from = all.get(tree.parent.get(id)), kind = kindOf(nodes, tree, id, settings.layout);
    const gap = spacing(kind).cross, w = 60, h = 36, across = dir === "left" || dir === "right", sign = dir === "left" || dir === "up" ? -1 : 1;
    const box = across ? { x: sign > 0 ? p.x + p.w + gap : p.x - gap - w, y: p.y, w, h }
      : { x: p.x + p.w / 2 >= from.x + from.w / 2 ? p.x : p.x + p.w - w, y: sign > 0 ? p.y + p.h + gap : p.y - gap - h, w, h };
    const hit = () => [...all.values()].some((q) => box.x < q.x + q.w + 8 && box.x + w + 8 > q.x && box.y < q.y + q.h + 8 && box.y + h + 8 > q.y);
    for (let i = 0; i < 500 && hit(); i++) box[across ? "x" : "y"] += sign * 12;
    return round(toOffset(from, box, kind));
  }

  // 自由模式下的位置：緊鄰那一邊；有東西擋住時，往旁邊找空位
  function besideSpot(id, dir, right, ahead) {
    const all = computePositions(true), from = all.get(id), size = { w: 100, h: 44 };
    const gap = ahead ? spacing(right ? "flowRight" : "flow").main : BESIDE;
    const o = dir === "right" ? { a: "l", x: gap, y: 0 } : dir === "left" ? { a: "r", x: -gap, y: 0 }
      : { a: "c", x: 0, y: (dir === "down" ? 1 : -1) * (from.h / 2 + gap + size.h / 2) };
    const hit = () => {
      const b = fromOffset(from, o, size);
      return [...all.values()].some((p) => b.x < p.x + p.w + 8 && b.x + b.w + 8 > p.x && b.y < p.y + p.h + 8 && b.y + b.h + 8 > p.y);
    };
    if (ahead && hit()) return freeSpot(id);
    for (let i = 0; i < 500 && hit(); i++) if (dir === "up" || dir === "down") o.x += 12; else o.y += 12;
    return round(o);
  }
  // 在 target 前或後插入 moving 這些節點（未給則一個新節點）所需的順序值
  function ordersNear(parent, target, after, moving = []) {
    const list = tree.children.get(parent).filter((k) => !moving.includes(k)
      && (!isStart(parent) || kindOf(nodes, tree, parent, settings.layout) !== "both" || sideOf(nodes, tree, k) === sideOf(nodes, tree, target)));
    const i = list.indexOf(target);
    const a = nodes[list[after ? i : i - 1]]?.order, b = nodes[list[after ? i + 1 : i]]?.order;
    const n = Math.max(1, moving.length);
    return Array.from({ length: n }, (_, j) => (a == null ? b - n + j : b == null ? a + 1 + j : a + (b - a) * (j + 1) / (n + 1)));
  }
  function remove() {
    if (editing) finishEdit(true);
    const picked = tops(group());
    if (!picked.length) return;
    setLinking(null);
    const ids = picked.flatMap((id) => subtree(tree, id));
    const parent = tree.parent.get(picked[0]), list = tree.children.get(parent) || [], i = list.indexOf(picked[0]);
    const next = picked.length > 1 ? parent : list[i + 1] ?? list[i - 1] ?? parent;
    select(next ?? "root");
    commit(Object.fromEntries(ids.map((id) => [id, null])));
    if (ids.length > 1) toast(`已刪除 ${ids.length} 個節點，可按「復原」找回。`);
  }
  function toggle(id) {
    if (isStart(id) || !tree.children.get(id).length) return;
    if (viewOnly) {
      folds.set(id, !nodes[id].collapsed);
      nodes[id] = { ...nodes[id], collapsed: folds.get(id) };
      return render();
    }
    if (!nodes[id].collapsed && subtree(tree, id).includes(selected)) select(id);
    commit({ [`${id}/collapsed`]: nodes[id].collapsed ? null : true });
  }

  // ── 版面設定 ───────────────────────────────────────────
  const sizeOf = (id) => sizes.get(id) || { w: 80, h: 36 };
  const isStart = (id) => tree.depth.get(id) === 0;
  const isFlow = (id) => nodes[startOf(tree, id)].type === "flow";
  // 起始點沒有父節點，位置以原點為準
  const offsetIn = (all, id, p, kind) => {
    if (isStart(id)) return toOffset(ORIGIN, p, "down");
    const own = kindOf(nodes, tree, id, kind);
    // 流程圖側邊的節點以側邊對齊，文字變長時往外長
    return toOffset(all.get(tree.parent.get(id)), p, !isBeside(nodes, tree, id) ? own : own === "flow" ? "flowRight" : "flow");
  };
  // 自動排列下每個節點相對父節點的位置；收合而看不到的節點用展開後的排法推算
  function autoOffsets(kind) {
    const shown = autoLayout(nodes, tree, sizeOf, kind), full = autoLayout(nodes, tree, sizeOf, kind, true);
    return (id) => {
      const from = shown.has(id) ? shown : full;
      return offsetIn(from, id, from.get(id), kind);
    };
  }
  // 留到 0.5，寬高為奇數的節點中線才能完全對齊
  const round = (o) => ({ a: o.a, x: Math.round(o.x * 2) / 2, y: Math.round(o.y * 2) / 2 });
  function computePositions(expand = false) {
    if (settings.mode === "auto") return autoLayout(nodes, tree, sizeOf, settings.layout, expand, drag?.poses);
    const auto = autoOffsets(settings.layout), out = new Map();
    const walk = (id) => {
      if (nodes[id].collapsed && !isStart(id) && !expand) return;
      for (const k of tree.children.get(id)) {
        const o = drag?.poses?.get(k) || sizing?.poses.get(k) || nodes[k].pos || auto(k);
        out.set(k, fromOffset(out.get(id), o, sizeOf(k)));
        walk(k);
      }
    };
    for (const id of tree.roots) {
      const o = id === "root" ? { a: "c", x: 0, y: 0 } : drag?.poses?.get(id) || nodes[id].pos || auto(id);
      out.set(id, fromOffset(ORIGIN, o, sizeOf(id)));
      walk(id);
    }
    return out;
  }
  // 自由模式下，替 parent 的新子節點找一個不重疊的位置
  function freeSpot(parent, moving, toLeft) {
    const all = computePositions(true), from = all.get(parent), size = moving ? sizeOf(moving) : { w: 60, h: 36 };
    const skip = new Set(moving ? subtree(tree, moving) : []);
    const mid = (p) => p.x + p.w / 2;
    const own = kindOf(nodes, tree, parent, settings.layout);
    // 流程圖側邊的節點不算在下一步的那一排
    const kids = tree.children.get(parent).filter((k) => !skip.has(k)).map((k) => all.get(k))
      .filter((p) => (own === "flow" ? p.y >= from.y + from.h : own !== "flowRight" || p.x >= from.x + from.w));
    const kind = own === "org" && !isStart(parent) ? "orgList" : own, down = isDown(kind);
    const { cross, main } = spacing(kind);
    let box;
    if (down) {
      const last = kids.sort((a, b) => a.x + a.w - b.x - b.w).at(-1);
      box = { ...size, x: last ? last.x + last.w + cross : mid(from) - size.w / 2, y: last ? last.y : from.y + from.h + main };
    } else if (kind === "orgList") {
      const below = subtree(tree, parent).slice(1).filter((k) => !skip.has(k)).map((k) => all.get(k)).filter((p) => p.y >= from.y + from.h);
      box = { ...size, x: mid(from) + INDENT, y: below.length ? Math.max(...below.map((p) => p.y + p.h)) + cross : from.y + from.h + main };
    } else {
      const lefts = kids.filter((p) => mid(p) < mid(from));
      const left = kind === "flowRight" ? false : toLeft != null ? toLeft : !isStart(parent) ? mid(from) < mid(all.get(tree.parent.get(parent)))
        : kind === "both" ? lefts.length < kids.length - lefts.length : kind === "left";
      const last = kids.filter((p) => (mid(p) < mid(from)) === left).sort((a, b) => a.y + a.h - b.y - b.h).at(-1);
      box = { ...size, y: last ? last.y + last.h + cross : from.y + from.h / 2 - size.h / 2 };
      if (left) box.x = (last ? last.x + last.w : from.x - main) - size.w;
      else box.x = last ? last.x : from.x + from.w + main;
    }
    const others = [...all].filter(([id]) => !skip.has(id)).map(([, p]) => p);
    const hit = () => others.some((p) => box.x < p.x + p.w + 8 && box.x + box.w + 8 > p.x
      && box.y < p.y + p.h + 8 && box.y + box.h + 8 > p.y);
    for (let i = 0; i < 500 && hit(); i++) if (down) box.x += 12; else box.y += 12;
    return round(toOffset(from, box, kind));
  }
  // 選分布方式＝依該方式重新排好所有心智圖；手動位置會被取代，可復原。流程圖不受影響
  function setLayout(kind) {
    if (editing) finishEdit(true);
    const patch = { "@layout": kind }, auto = autoOffsets(kind);
    let replaced = false;
    for (const id of tree.parent.keys()) {
      if (isFlow(id)) continue;
      if (settings.mode === "free") { patch[`${id}/pos`] = round(auto(id)); replaced = true; }
      else if (nodes[id].pos) patch[`${id}/pos`] = null;
    }
    if (settings.mode === "free") pinStarts(patch, auto);
    wantFit = true;
    commit(patch);
    canvas.focus();
    if (replaced) toast("已重新排列，可按「復原」找回原本的位置。");
  }
  // 流程圖的方向，每張各自設定
  function setDir(dir) {
    if (editing) finishEdit(true);
    if (!isFlow(selected)) return;
    const start = startOf(tree, selected), patch = { [`${start}/dir`]: dir === "right" ? "right" : null };
    const moved = subtree(tree, start).slice(1).filter((id) => nodes[id].pos);
    for (const id of moved) patch[`${id}/pos`] = null;
    for (const id of subtree(tree, start)) if (nodes[id].bends) patch[`${id}/bends`] = null; // 線也回到自動位置
    wantFit = true;
    wantRoom = start;
    commit(patch);
    canvas.focus();
    if (moved.length && settings.mode === "free") toast("已重新排列，可按「復原」找回原本的位置。");
  }
  // 自由模式下，某張圖重新排列後變大而壓到別的圖時，移開到最近的空位（中心主題不動，改移別張）
  function makeRoom(id) {
    if (settings.mode !== "free" || !nodes[id] || !isStart(id)) return;
    const boxes = (start) => subtree(tree, start).filter((k) => pos.has(k)).map((k) => pos.get(k));
    const patch = {};
    for (const start of id === "root" ? tree.roots.slice(1) : [id]) {
      const others = id === "root" ? boxes("root") : tree.roots.filter((r) => r !== id).flatMap(boxes);
      const hit = boxes(start).some((a) => others.some((b) => a.x < b.x + b.w + 12 && a.x + a.w + 12 > b.x && a.y < b.y + b.h + 12 && a.y + a.h + 12 > b.y));
      if (!hit) continue;
      const down = isDown(kindOf(nodes, tree, id, settings.layout)), shift = clearShift(boundsOf(boxes(start)), others, down);
      const o = toOffset(ORIGIN, pos.get(start), "down");
      patch[`${start}/pos`] = round({ ...o, x: o.x + (down ? shift : 0), y: o.y + (down ? 0 : shift) });
    }
    if (!Object.keys(patch).length) return;
    // 併入同一步復原
    undoStack.push({ ...inverse(patch), ...undoStack.pop() });
    session.patchNodes(patch);
  }
  // 起始點會自動互相讓開，把目前實際的位置存下來
  function pinStarts(patch, at) {
    for (const id of tree.roots) {
      const o = id !== "root" && round(at(id)), was = nodes[id].pos;
      if (o && (o.x !== was?.x || o.y !== was?.y)) patch[`${id}/pos`] = o;
    }
  }
  function setMode(mode) {
    if (editing) finishEdit(true);
    if (mode === settings.mode) return;
    const patch = { "@mode": mode };
    if (mode === "free") {
      // 固定目前的位置，之後拖動一個節點不會牽動其他節點
      const auto = autoOffsets(settings.layout);
      for (const id of tree.parent.keys()) if (!nodes[id].pos) patch[`${id}/pos`] = round(auto(id));
      pinStarts(patch, auto);
    }
    commit(patch);
    canvas.focus();
  }
  function renderPanel() {
    if (!tree || !nodes[selected]) return;
    const flow = isFlow(selected), dir = nodes[startOf(tree, selected)].dir || "down";
    layoutTitle.textContent = flow ? "流程圖方向（目前這張）" : "心智圖分布方式";
    layoutRow.hidden = flow;
    dirRow.hidden = !flow;
    dirBtns.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.k === dir)));
    tidyBtn.textContent = flow ? "重新整齊排列這張流程圖" : "重新整齊排列心智圖";
    layoutBtns.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.k === settings.layout)));
    modeBtns.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.k === settings.mode)));
    const free = settings.mode === "free";
    snapBox.checked = settings.snap;
    snapRow.hidden = tidyBtn.hidden = !free;
    modeHint.textContent = free
      ? "節點可拖到任何位置，子節點會一起移動；靠近其他節點的中線或邊緣會自動貼齊，按住 Alt 可暫時不貼齊。拖到另一個節點上會改接過去。"
      : "同層節點自動對齊。拖動可調整順序或換到別的分支；新增的起始點可拖到任何位置。";
  }
  function layoutIcon(kind) {
    const icon = document.createElementNS(SVG, "svg"), path = document.createElementNS(SVG, "path");
    icon.setAttribute("viewBox", "0 0 40 24");
    icon.setAttribute("aria-hidden", "true");
    path.setAttribute("d", {
      both: "M16 9h8v6h-8zM24 12h4M28 5v14M28 5h8M28 19h8M16 12h-4M12 5v14M12 5H4M12 19H4",
      right: "M4 9h8v6H4zM12 12h8M20 4v16M20 4h14M20 12h14M20 20h14",
      left: "M28 9h8v6h-8zM28 12h-8M20 4v16M20 4H6M20 12H6M20 20H6",
      down: "M16 2h8v6h-8zM20 8v6M7 14h26M7 14v7M20 14v7M33 14v7",
      org: "M16 1h8v5h-8zM20 6v3M8 9h20M8 9v13M28 9v13M8 15h7M8 22h7M28 15h7M28 22h7",
      flow: "M14 1h12v5H14zM20 6v4M20 10l6 4-6 4-6-4zM20 18v5M26 14h7v8M30 19l3 3 3-3M17 20l3 3 3-3",
      flowRight: "M2 9h9v6H2zM11 12h5M16 12l6-5 6 5-6 5zM28 12h9M34 9l3 3-3 3",
      ...SHAPE_ICONS,
    }[kind]);
    icon.append(path);
    return icon;
  }

  // ── 流程圖 ─────────────────────────────────────────────
  const picked = () => (multi.size ? [...multi] : [selected]).filter((id) => nodes[id]);
  async function setType(type) {
    if (editing) finishEdit(true);
    const id = selected, same = () => !nodes[id] || !isStart(id) || (nodes[id].type === "flow") === (type === "flow");
    if (same()) return;
    const name = type === "flow" ? "流程圖" : "心智圖";
    const ok = await confirmDialog(`切換成${name}？`,
      `「${nodes[id].text.slice(0, 30)}」底下的節點會依${name}重新排列，手動擺放的位置會清除。切換後可按「復原」還原。`, "確定切換");
    canvas.focus();
    if (!ok || closed || same()) return;
    if (editing) finishEdit(true);
    const patch = { [`${id}/type`]: type === "flow" ? "flow" : null };
    // 生長方向不同，手動位置不再適用，改回自動排列
    for (const k of subtree(tree, id).slice(1)) if (nodes[k].pos) patch[`${k}/pos`] = null;
    wantRoom = id;
    commit(patch);
  }
  function setShape(shape) {
    if (editing) finishEdit(true);
    const ids = picked().filter(isFlow);
    if (ids.length) commit(Object.fromEntries(ids.map((id) => [`${id}/shape`, shape])));
    canvas.focus();
  }
  function setLinking(id) {
    linking = id;
    canvas.classList.toggle("linking", !!id);
    if (tree) paintState();
  }
  function startLink() {
    if (editing) finishEdit(true);
    if (linking) return setLinking(null);
    if (!nodes[selected]) return;
    setLinking(selected);
    toast(isFlow(selected) ? "請點選要連到的步驟，按 Esc 取消。" : "請點選要關聯的節點，按 Esc 取消。");
    canvas.focus();
  }
  function finishLink(target) {
    const from = linking;
    setLinking(null);
    if (!nodes[from] || !target || target === from) return;
    if (!isFlow(from)) return finishRelation(from, target);
    if (startOf(tree, target) !== startOf(tree, from)) return toast("只能連到同一張流程圖裡的步驟。");
    if (tree.parent.get(target) === from || nodes[from].to?.[target] != null) return toast("這兩個步驟已經連在一起了。");
    commit({ [`${from}/to`]: { ...nodes[from].to, [target]: "" } });
  }
  // 心智圖節點之間的虛線關聯，可跨分支、跨起始點
  function finishRelation(from, target) {
    if (isFlow(target)) return toast("虛線關聯只能連到心智圖的節點。");
    if (tree.parent.get(target) === from || tree.parent.get(from) === target) return toast("這兩個節點本來就是上下層。");
    if (nodes[from].to?.[target] != null || nodes[target].to?.[from] != null) return toast("這兩個節點已經有關聯了。");
    commit({ [`${from}/to`]: { ...nodes[from].to, [target]: "" } });
    editLink(from, target);
  }
  // to 未給時編輯上一步連到 id 的線；有給則是 id 額外連到 to 的線
  function editLink(id, to) {
    if (editing) finishEdit(true);
    if (viewOnly || !nodes[id] || (to ? nodes[id].to?.[to] == null : isStart(id))) return;
    const relation = !isFlow(id), title = relation ? "關聯文字" : "連線文字";
    const input = el("input", { maxlength: "40", "aria-label": title, placeholder: relation ? "例如：協辦、督導（可留空）" : "例如：是、否、通過" });
    input.value = (to ? nodes[id].to[to] : nodes[id].label) || "";
    const save = (text) => {
      dialog.close();
      if (!nodes[id]) return;
      commit(to ? { [`${id}/to`]: { ...nodes[id].to, [to]: text } } : { [`${id}/label`]: text || null });
      canvas.focus();
    };
    const drop = () => {
      dialog.close();
      const rest = { ...nodes[id]?.to };
      delete rest[to];
      const bends = { ...nodes[id]?.bends };
      delete bends[to];
      if (nodes[id]) commit({ [`${id}/to`]: Object.keys(rest).length ? rest : null, ...(nodes[id].bends && { [`${id}/bends`]: Object.keys(bends).length ? bends : null }) });
      canvas.focus();
    };
    const dialog = openDialog(title,
      el("form", { onsubmit: (e) => { e.preventDefault(); save(input.value.trim()); } }, input,
        el("div", { class: "row" }, ...(relation ? ["協辦", "督導"] : ["是", "否"]).map((t) => el("button", { type: "button", onclick: () => save(t) }, t))),
        el("footer", {}, to && el("button", { type: "button", class: "danger", onclick: drop }, relation ? "刪除關聯" : "刪除連線"), el("button", { class: "primary" }, "儲存"))));
    input.select();
  }

  // ── 選取與文字編輯 ──────────────────────────────────────
  const group = () => (multi.size ? [...multi] : [selected]).filter((id) => id !== "root" && nodes[id]);
  // 去掉祖先也被選取的節點（搬祖先時就會一起走），並依畫面順序排列
  function tops(ids) {
    const set = new Set(ids);
    return visibleIds(nodes, tree).filter((id) => {
      if (!set.has(id)) return false;
      for (let p = tree.parent.get(id); p; p = tree.parent.get(p)) if (set.has(p)) return false;
      return true;
    });
  }
  function setSelection(ids) {
    multi = ids.size > 1 ? ids : new Set();
    if (!ids.has(selected)) selected = [...ids].at(-1) ?? "root";
    session.setPresence(selected, false);
    paintState();
  }
  function toggleSelect(id) {
    if (id === "root") return;
    const ids = new Set(group());
    if (!ids.delete(id)) ids.add(id);
    setSelection(ids);
  }
  function setSelectMode(on) {
    if (editing) finishEdit(true);
    selectMode = on;
    canvas.classList.toggle("selecting", on);
    if (tree) paintState();
    canvas.focus();
  }
  function select(id) {
    if (editing && editing.id !== id) finishEdit(true);
    multi = new Set();
    selected = id;
    session.setPresence(id, !!editing);
    if (tree && nodes[id]) paintState();
  }
  // 選取的節點被別人收合起來時，改選看得到的祖先
  function revealSelected() {
    if (editing) return;
    let id = selected;
    for (let p = tree.parent.get(id); p; p = tree.parent.get(p)) if (nodes[p].collapsed && !isStart(p)) id = p;
    if (id !== selected && id !== wantEdit) select(id);
  }
  function startEdit(id, isNew = false) {
    if (viewOnly || !nodes[id] || editing?.id === id) return;
    const busy = others().find((p) => p.node === id && p.editing);
    if (busy) return toast(`${map.members[busy.uid].name} 正在編輯這個節點。`);
    if (editing) finishEdit(true);
    selected = id;
    multi = new Set();
    const text = elements.get(id).querySelector(".text");
    editing = { id, isNew, original: nodes[id].text, sent: nodes[id].text, text, timer: 0, composing: false };
    text.contentEditable = "plaintext-only";
    if (text.contentEditable !== "plaintext-only") text.contentEditable = "true";
    paintState();
    text.focus();
    getSelection().selectAllChildren(text);
    session.setPresence(id, true);
    ensureVisible(id);
  }
  const readText = () => editing.text.innerText.replace(/\r/g, "").replace(/\n$/, "").slice(0, 2000);
  function pushLive() {
    clearTimeout(editing.timer);
    editing.timer = setTimeout(() => {
      if (!editing || editing.composing) return;
      const text = readText();
      if (text !== editing.sent) { editing.sent = text; session.patchNodes({ [`${editing.id}/text`]: text }); }
    }, 350);
  }
  function finishEdit(save) {
    const e = editing;
    if (!e) return;
    const text = readText().trim();
    clearTimeout(e.timer);
    editing = null;
    e.text.contentEditable = "false";
    e.text.blur();
    getSelection().removeAllRanges();
    session.setPresence(selected, false);
    if (!nodes[e.id]) return;
    if (e.isNew && (!save || !text)) {
      // 空白的新節點不保留，也不留在復原紀錄
      const p = tree.parent.get(e.id);
      const back = undoStack.pop() || {};
      for (const k of Object.keys(back)) if (k.includes("/") && !nodes[k.split("/")[0]]) delete back[k];
      selected = p ?? "root";
      session.patchNodes({ ...back, [e.id]: null }); // 插在中間的節點取消時，後面的步驟要接回原位
    } else if (save && text && text !== e.original) {
      undoStack.push({ [`${e.id}/text`]: e.original });
      redoStack = [];
      if (text !== e.sent) session.patchNodes({ [`${e.id}/text`]: text });
    } else if (e.sent !== e.original) {
      session.patchNodes({ [`${e.id}/text`]: e.original });
    }
    render();
    canvas.focus({ preventScroll: true });
  }

  // ── 繪製 ──────────────────────────────────────────────
  function createNode(id) {
    const text = el("span", { class: "text", spellcheck: "false" });
    const fold = el("button", { class: "fold", tabindex: "-1", onclick: () => toggle(id) });
    const shape = document.createElementNS(SVG, "svg");
    shape.setAttribute("class", "shape");
    shape.setAttribute("preserveAspectRatio", "none");
    const ring = document.createElementNS(SVG, "polygon");
    ring.setAttribute("class", "ring");
    shape.append(ring, document.createElementNS(SVG, "polygon"));
    const node = el("div", { class: "node", "data-id": id }, text, shape, fold, el("span", { class: "who" }));
    text.addEventListener("input", () => { if (editing?.id === id) { render(); ensureVisible(id); pushLive(); } });
    text.addEventListener("compositionstart", () => { if (editing) editing.composing = true; });
    text.addEventListener("compositionend", () => { if (editing) { editing.composing = false; pushLive(); } });
    text.addEventListener("blur", () => { if (editing?.id === id && document.hasFocus()) finishEdit(true); });
    text.addEventListener("paste", (e) => {
      if (text.contentEditable === "plaintext-only") return;
      e.preventDefault();
      document.execCommand("insertText", false, e.clipboardData.getData("text/plain"));
    });
    world.append(node);
    return node;
  }
  function render() {
    if (!tree) return;
    const ids = visibleIds(nodes, tree), shown = new Set(ids);
    for (const [id, n] of elements) {
      if (shown.has(id)) continue;
      n.remove(); elements.delete(id);
      links.get(id)?.remove(); links.delete(id);
    }
    for (const id of ids) {
      if (!elements.has(id)) elements.set(id, createNode(id));
      const n = elements.get(id), text = n.firstChild, kids = tree.children.get(id).length;
      if (editing?.id !== id && text.textContent !== nodes[id].text) text.textContent = nodes[id].text;
      const flow = isFlow(id), shape = flow && shapeOf(nodes[id], isStart(id)), poly = POLYGONS[shape];
      n.className = `node ${flow ? `flow s-${shape}${poly ? " poly" : ""}` : `d${Math.min(2, tree.depth.get(id))}`} c${colorOf(nodes, tree, id)}`;
      n.style.padding = "";
      const { w, h } = sizing?.id === id && sizing.moved ? sizing : nodes[id];
      n.style.width = w ? `${w}px` : "";
      n.style.minHeight = h ? `${h}px` : "";
      n.classList.toggle("sized", !!(w || h));
      const fold = n.querySelector(".fold");
      fold.classList.toggle("open", !nodes[id].collapsed);
      n.classList.toggle("tint", !flow && isStart(id) && nodes[id].color != null);
      fold.hidden = isStart(id) || !kids;
      fold.textContent = nodes[id].collapsed ? subtree(tree, id).length - 1 : "−";
      fold.setAttribute("aria-label", nodes[id].collapsed ? "展開分支" : "收合分支");
    }
    // 菱形內能放字的範圍較小，依文字大小加寬
    for (const n of elements.values()) {
      if (!n.classList.contains("s-decide")) continue;
      if (n.style.width) n.style.padding = `0 ${Math.round(parseFloat(n.style.width) * 0.19)}px`;
      const { offsetWidth: w, offsetHeight: h } = n.firstChild;
      if (n.style.width) { n.style.paddingTop = n.style.paddingBottom = `${Math.round(h * 0.5)}px`; continue; }
      n.style.padding = `${Math.round(h * 0.5)}px ${Math.round(w * 0.32)}px`;
    }
    for (const id of ids) {
      const n = elements.get(id);
      const w = n.offsetWidth, h = n.offsetHeight, poly = isFlow(id) && POLYGONS[shapeOf(nodes[id], isStart(id))];
      sizes.set(id, { w, h });
      if (!poly) continue;
      const [ring, body] = n.querySelectorAll("polygon"), points = (d) => insetPolygon(poly, w, h, d).map((q) => q.join()).join(" ");
      ring.parentNode.setAttribute("viewBox", `0 0 ${w} ${h}`);
      ring.setAttribute("points", points(-4.25));
      body.setAttribute("points", points(1));
    }
    place();
    paintState();
  }
  function place() {
    pos = computePositions();
    entries.clear();
    const flows = new Map(), usedTags = new Set();
    for (const [id, p] of pos) {
      if (!isFlow(id)) continue;
      const start = startOf(tree, id);
      if (!flows.has(start)) flows.set(start, new Map());
      flows.get(start).set(id, { ...p, id, slant: shapeOf(nodes[id], isStart(id)) === "io" ? p.w * 0.04 : 0 });
    }
    // 同一個步驟分出去、轉折位置相近的線併成一條
    const turns = new Map();
    lines.clear();
    for (const boxes of flows.values()) for (const [id, from] of boxes) {
      const across = kindOf(nodes, tree, id) === "flowRight";
      const list = tree.children.get(id).filter((k) => boxes.has(k) && !isBeside(nodes, tree, k) && !bendOf(k))
        .map((k) => [k, usualTurn(from, boxes.get(k), across)]).filter(([, v]) => v != null).sort((a, b) => a[1] - b[1]);
      let first = -Infinity;
      for (const [k, v] of list) { if (v - first > 24) first = v; turns.set(k, first); }
    }
    const drawTag = (r, text, key, onclick) => {
      if (!tags.has(key)) tags.set(key, world.appendChild(el("button", { class: "tag", tabindex: "-1", onclick })));
      const tag = tags.get(key);
      usedTags.add(key);
      tag.textContent = text || "⋯";
      tag.classList.toggle("empty", !text);
      tag.title = "編輯連線";
      tag.style.transform = `translate(${r.x}px, ${r.y}px) translate(-50%, -50%)`;
    };
    const drawFlow = (path, from, to, boxes, lane, text, key, onclick) => {
      const r = flowPath(boxes.get(from), boxes.get(to), [...boxes.values()], lane, kindOf(nodes, tree, from) === "flowRight",
        { bend: bendOf(key), ...(!key.includes(">") && { beside: isBeside(nodes, tree, to), turn: turns.get(to) }) });
      if (r.bend) lines.set(key, { ...r.bend, from, to });
      if (!entries.has(to)) entries.set(to, new Set());
      entries.get(to).add(r.into);
      path.setAttribute("d", r.d);
      path.setAttribute("class", `c${colorOf(nodes, tree, from)} flow`);
      if (text || key.includes(">")) drawTag(r, text, key, onclick);
    };
    for (const [id, p] of pos) {
      const kind = kindOf(nodes, tree, id, settings.layout), vertical = isDown(kind), list = kind === "orgList";
      if (!elements.has(id)) continue;
      elements.get(id).style.transform = `translate(${p.x}px, ${p.y}px)`;
      if (isStart(id)) { links.get(id)?.remove(); links.delete(id); elements.get(id).classList.remove("b", "l"); continue; }
      if (!links.has(id)) links.set(id, svg.appendChild(document.createElementNS(SVG, "path")));
      const from = pos.get(tree.parent.get(id)), path = links.get(id), n = elements.get(id);
      n.classList.toggle("b", vertical || list);
      n.classList.toggle("list", list);
      n.classList.toggle("l", !vertical && !list && p.x + p.w / 2 < from.x + from.w / 2);
      if (isFlow(id)) {
        drawFlow(path, tree.parent.get(id), id, flows.get(startOf(tree, id)), 0, nodes[id].label, id, () => editLink(id));
        continue;
      }
      path.setAttribute("d", list || kind === "org" ? orgPath(from, p, list) : linkPath(from, p, vertical));
      path.setAttribute("class", `c${colorOf(nodes, tree, id)} d${Math.min(2, tree.depth.get(id))}`);
    }
    // 額外的連線：匯合或回到前面的步驟
    const usedLinks = new Set();
    for (const boxes of flows.values()) {
      let lane = 0;
      for (const from of boxes.keys()) for (const [to, text] of Object.entries(nodes[from].to || {})) {
        if (!boxes.has(to) || !elements.has(to) || !elements.has(from)) continue;
        const key = `${from}>${to}`;
        usedLinks.add(key);
        if (!links.has(key)) links.set(key, svg.appendChild(document.createElementNS(SVG, "path")));
        drawFlow(links.get(key), from, to, boxes, lane++, text, key, () => editLink(from, to));
      }
    }
    // 心智圖的虛線關聯
    for (const [from, p] of pos) {
      if (!nodes[from].to || isFlow(from) || !elements.has(from)) continue;
      for (const [to, text] of Object.entries(nodes[from].to)) {
        if (!pos.has(to) || !elements.has(to) || isFlow(to)) continue;
        const key = `${from}>${to}`, r = relationPath(p, pos.get(to));
        usedLinks.add(key);
        if (!links.has(key)) links.set(key, svg.appendChild(document.createElementNS(SVG, "path")));
        links.get(key).setAttribute("d", r.d);
        links.get(key).setAttribute("class", `c${colorOf(nodes, tree, from)} rel`);
        drawTag(r, text, key, () => editLink(from, to));
      }
    }
    for (const [key, path] of links) if (key.includes(">") && !usedLinks.has(key)) { path.remove(); links.delete(key); }
    for (const [key, tag] of tags) if (!usedTags.has(key)) { tag.remove(); tags.delete(key); }
    drawGrips();
    showSizers();
  }
  // ── 調整流程圖連線的位置 ─────────────────────────────────
  // 位置存在 bends：in 是上一步連過來的線，其他鍵是額外連線的目標
  const bendSlot = (key) => (key.includes(">") ? key.split(">") : [key, "in"]);
  function bendOf(key) {
    if (bending?.values.has(key)) return bending.values.get(key);
    const [id, slot] = bendSlot(key);
    return nodes[id]?.bends?.[slot];
  }
  function drawGrips() {
    if (viewOnly) return;
    for (const [key, r] of lines) {
      if (!gripOf.has(key)) {
        const g = el("div", { class: "grip", title: "拖動調整線的位置，靠近其他線會合併；連按兩下恢復自動",
          onpointerdown: (e) => startBend(e, key, g), onpointermove: moveBend,
          onpointerup: (e) => endBend(e, true), onpointercancel: (e) => endBend(e, false),
          onpointerenter: () => { if (!bending && lines.has(key)) merged(key).forEach((k) => gripOf.get(k)?.classList.add("near")); },
          onpointerleave: () => gripOf.forEach((g) => g.classList.remove("near")),
          ondblclick: (e) => { e.stopPropagation(); resetBend(key); } });
        gripOf.set(key, grips.appendChild(g));
      }
      const g = gripOf.get(key), wide = 14 * adderSize(), flat = r.axis === "y";
      const x = Math.min(r.p1.x, r.p2.x), y = Math.min(r.p1.y, r.p2.y), w = Math.abs(r.p1.x - r.p2.x), h = Math.abs(r.p1.y - r.p2.y);
      g.hidden = Math.max(w, h) < 8;
      g.classList.toggle("flat", flat);
      g.style.transform = flat ? `translate(${x}px, ${y - wide / 2}px)` : `translate(${x - wide / 2}px, ${y}px)`;
      g.style.width = `${flat ? w : wide}px`;
      g.style.height = `${flat ? wide : h}px`;
    }
    for (const [key, g] of gripOf) if (!lines.has(key)) { g.remove(); gripOf.delete(key); }
  }
  // 從同一個步驟出來、已經併在一起的線一起移動
  const merged = (key) => {
    const r = lines.get(key);
    return key.includes(">") ? [key] : [...lines].filter(([k, o]) => !k.includes(">") && o.from === r.from && o.kind === r.kind && Math.abs(o.at - r.at) < 0.6).map(([k]) => k);
  };
  function startBend(e, key, grip) {
    if (e.button || bending || linking || selectMode || e.shiftKey || e.ctrlKey || e.metaKey || !lines.has(key)) return;
    e.preventDefault(); e.stopPropagation();
    if (editing) finishEdit(true);
    showAdders(null);
    grip.setPointerCapture(e.pointerId);
    // 按住 Alt 只移動一條；併在一起時以選取的那一格為準
    const all = merged(key), keys = e.altKey ? [all.includes(selected) ? selected : key] : all;
    bending = { pointer: e.pointerId, x: e.clientX, y: e.clientY, keys, line: lines.get(key), values: new Map(), moved: false };
    grip.classList.add("active");
    bending.grip = grip;
  }
  function moveBend(e) {
    const b = bending;
    if (b?.pointer !== e.pointerId) return;
    const { axis, kind, base } = b.line, delta = axis === "y" ? e.clientY - b.y : e.clientX - b.x;
    if (!b.moved && Math.abs(delta) < 3) return;
    b.moved = true;
    let at = b.line.at + delta / view.k, near = 9 / view.k;
    const want = at;
    // 靠近其他同方向的線時貼上去，看起來就是一條
    const along = axis === "y" ? "x" : "y", span = (r) => [Math.min(r.p1[along], r.p2[along]) - 60, Math.max(r.p1[along], r.p2[along])], [lo, hi] = span(b.line);
    const close = (r) => { const [l, h] = span(r); return l < hi && lo < h; }; // 離得太遠、接不起來的線不吸附
    for (const [k, r] of lines) if (!b.keys.includes(k) && r.axis === axis && close(r) && Math.abs(r.at - want) < near) { near = Math.abs(r.at - want); at = r.at; }
    const value = `${kind}:${Math.round((at - base) * 10) / 10}`;
    const move = (v) => { b.values = new Map(b.keys.filter((k) => lines.has(k)).map((k) => [k, v])); place(); };
    move(value);
    // 每條線能拖到的範圍不同，以最先到底的那條為準，合併的線才不會分開
    const drawn = [...b.values.keys()].map((k) => lines.get(k)).filter((r) => r?.kind === kind).map((r) => r.at);
    const stop = drawn.reduce((best, v) => (Math.abs(v - b.line.at) < Math.abs(best - b.line.at) ? v : best), drawn[0]);
    if (drawn.some((v) => Math.abs(v - stop) > 0.1)) move(`${kind}:${Math.round((stop - base) * 10) / 10}`);
  }
  function endBend(e, save) {
    const b = bending;
    if (b?.pointer !== e.pointerId) return;
    b.grip.classList.remove("active");
    // 存實際畫出來的位置，拖過頭的部分不算
    const drawn = new Map([...b.values.keys()].filter((k) => lines.has(k)).map((k) => { const r = lines.get(k); return [k, `${r.kind}:${Math.round((r.at - r.base) * 10) / 10}`]; }));
    bending = null;
    if (save && b.moved) commitBends(drawn);
    place();
    canvas.focus({ preventScroll: true });
  }
  function commitBends(values) {
    const patch = {};
    for (const [key, value] of values) {
      const [id, slot] = bendSlot(key);
      if (!nodes[id]) continue;
      const next = { ...(patch[`${id}/bends`] || nodes[id].bends), [slot]: value };
      if (!value) delete next[slot];
      patch[`${id}/bends`] = Object.keys(next).length ? next : null;
    }
    if (Object.keys(patch).length) commit(patch);
  }
  function resetBend(key) {
    const keys = lines.has(key) ? merged(key).filter((k) => bendOf(k)) : [];
    if (!keys.length) return;
    commitBends(new Map(keys.map((k) => [k, null])));
    toast("已恢復自動位置。");
  }
  // 選取單一節點時，角落出現調整大小的控點。節點會往哪邊長，由它固定在哪一邊決定
  function growth(id) {
    const x = { side: 0 }, y = { side: 0 };
    if (!isStart(id)) {
      const p = pos.get(id), from = pos.get(tree.parent.get(id)), { a } = offsetIn(pos, id, p, settings.layout);
      if (a !== "c") x.side = a === "l" ? 1 : -1;
      if (a !== "c" && kindOf(nodes, tree, id, settings.layout) !== "orgList") return { x: x.side, y: 0 };
      if (p.y >= from.y + from.h) y.side = 1;
      else if (p.y + p.h <= from.y) y.side = -1;
    }
    return { x: x.side, y: y.side }; // 1、-1：只往那一邊長；0：以中心向兩邊長
  }
  function showSizers() {
    showAdders(hovered);
    const id = selected, p = pos?.get(id);
    sizers.hidden = viewOnly || !p || !elements.has(id) || multi.size > 0 || !!editing || !!linking || selectMode || !!(drag?.moved && !drag.pan);
    if (sizers.hidden) return;
    const g = sizing?.grow || growth(id), s = adderSize();
    for (const b of sizers.children) {
      const sx = +b.dataset.x, sy = +b.dataset.y;
      b.hidden = g.x === -sx || g.y === -sy;
      b.style.transform = `translate(${sx > 0 ? p.x + p.w + 4 : p.x - 4}px, ${sy > 0 ? p.y + p.h + 4 : p.y - 4}px) translate(-50%, -50%) scale(${s})`;
    }
  }
  function startSize(e, handle) {
    if (e.button || sizing || !pos?.has(selected)) return;
    e.preventDefault(); e.stopPropagation();
    handle.setPointerCapture(e.pointerId);
    const p = pos.get(selected);
    sizing = { id: selected, pointer: e.pointerId, x: e.clientX, y: e.clientY, from: { w: p.w, h: p.h }, grow: growth(selected), poses: new Map() };
    showAdders(null);
  }
  function moveSize(e, handle) {
    const s = sizing;
    if (s?.pointer !== e.pointerId) return;
    if (!nodes[s.id]) { sizing = null; return; }
    if (!s.moved && Math.hypot(e.clientX - s.x, e.clientY - s.y) < 3) return;
    s.moved = true;
    const flow = isFlow(s.id), narrow = { decide: 90, io: 110 }[flow && shapeOf(nodes[s.id], isStart(s.id))] || 48;
    const want = (axis, size, delta, least) => {
      const v = Math.max(least, Math.min(1200, s.from[size] + delta * +handle.dataset[axis] / view.k * (s.grow[axis] ? 1 : 2)));
      if (e.altKey) return Math.round(v);
      // 接近其他節點的寬或高時，變成一樣大
      let best = Math.round(v), near = 6 / view.k;
      for (const [id, p] of pos) if (id !== s.id && isFlow(id) === flow && p[size] >= least && Math.abs(p[size] - v) < near) { near = Math.abs(p[size] - v); best = p[size]; }
      return best;
    };
    s.w = want("x", "w", e.clientX - s.x, narrow);
    s.h = want("y", "h", e.clientY - s.y, 28);
    s.poses = new Map();
    render();
    // 自由模式下，方塊變大時把上下層推開，間距維持不變
    if (settings.mode === "free") {
      const now = sizes.get(s.id), dw = (now.w - s.from.w) / 2, dh = (now.h - s.from.h) / 2;
      const push = (id, w, h) => {
        const o = nodes[id].pos;
        const list = kindOf(nodes, tree, id, settings.layout) === "orgList";
        if (!o || (o.a !== "c" && !list)) return;
        const k = sizeOf(id), y = Math.abs(o.y) >= (h + (id === s.id ? s.from.h : k.h)) / 2;
        const x = !y && !list && Math.abs(o.x) >= (w + (id === s.id ? s.from.w : k.w)) / 2;
        if (x || y) s.poses.set(id, round({ a: o.a, x: o.x + (x ? Math.sign(o.x) * dw : 0), y: o.y + (y ? Math.sign(o.y) * dh : 0) }));
      };
      if (!isStart(s.id) && s.grow.y) { const from = sizeOf(tree.parent.get(s.id)); push(s.id, from.w, from.h); }
      for (const k of tree.children.get(s.id)) push(k, s.from.w, s.from.h);
      place();
    }
  }
  function endSize(e, save) {
    const s = sizing;
    if (s?.pointer !== e.pointerId) return;
    sizing = null;
    if (save && s.moved && nodes[s.id]) {
      const patch = { [`${s.id}/w`]: s.w, [`${s.id}/h`]: s.h };
      for (const [id, o] of s.poses) if (nodes[id]) patch[`${id}/pos`] = o;
      commit(patch);
    }
    render();
    canvas.focus({ preventScroll: true });
  }
  function resetSize() {
    if (nodes[selected]?.w == null && nodes[selected]?.h == null) return;
    commit({ [`${selected}/w`]: null, [`${selected}/h`]: null });
    toast("已恢復自動大小。");
  }
  // 選取節點，或滑鼠移到它的周邊時，可新增的邊出現「＋」；滑鼠所在的方塊優先
  const adderSize = () => Math.min(1.5, Math.max(0.6, 1 / view.k));
  function showAdders(id) {
    const fits = (k) => !viewOnly && k && pos?.has(k) && elements.has(k) && !linking && !selectMode && !sizing;
    hovered = fits(id) && !drag ? id : null;
    addTo = hovered || (fits(selected) && !multi.size && !editing && !(drag?.moved && !drag.pan) ? selected : null);
    if (!addTo) { adders.hidden = true; return; }
    id = addTo;
    adders.hidden = false;
    const p = pos.get(id);
    if (!isFlow(id)) {
      const sides = mindSides(id), list = kindOf(nodes, tree, id, settings.layout) === "orgList";
      for (const b of adders.children) {
        const what = sides[b.dataset.dir], sibling = what && what !== "child";
        b.hidden = !what;
        b.classList.toggle("small", !!sibling);
        if (!what) continue;
        // 同層之間很窄，用小一號的按鈕貼著邊緣，才不會蓋到旁邊的節點
        const s = sibling ? Math.min(1.1, adderSize()) : adderSize();
        putAdder(b, p, s, sibling ? 4 : 11 * s + (list ? 5 : 13), what === "child" ? "新增子節點" : what === "before" ? "在前面新增同層節點" : "在後面新增同層節點", list && sibling ? p.x + 8 : null);
      }
      return;
    }
    const s = adderSize(), kind = kindOf(nodes, tree, id), out = kind === "flowRight" ? "right" : "down";
    const back = kind === "flowRight" ? "left" : "up", decide = shapeOf(nodes[id], isStart(id)) === "decide";
    for (const b of adders.children) {
      const dir = b.dataset.dir, far = 11 * s + (dir === out ? 13 : 5);
      // 有箭頭進來的那一邊不能新增；自動格線下逆向也沒有位置可放
      b.hidden = !!entries.get(id)?.has(dir) || (dir === back && settings.mode === "auto");
      b.classList.remove("small");
      putAdder(b, p, s, far, dir === out ? "新增下一步" : decide ? "新增分支" : "從旁邊新增");
    }
  }
  function putAdder(b, p, s, far, title, atX = null) {
    const dir = b.dataset.dir;
    b.title = title;
    b.setAttribute("aria-label", title);
    const x = atX ?? (dir === "left" ? p.x - far : dir === "right" ? p.x + p.w + far : p.x + p.w / 2);
    const y = dir === "up" ? p.y - far : dir === "down" ? p.y + p.h + far : p.y + p.h / 2;
    b.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%) scale(${s})`;
  }
  function hoverAt(e) {
    if (e.pointerType === "touch" || e.buttons || !tree || !pos || e.target.closest?.(".adder, .sizer") || bending) return;
    const over = e.target.closest?.(".node")?.dataset.id;
    if (over) { if (over !== hovered) showAdders(over); return; }
    const at = toWorld(e.clientX, e.clientY), reach = 22 * adderSize() + 14;
    let best = null, least = reach;
    for (const [id, p] of pos) {
      const d = Math.max(p.x - at.x, at.x - p.x - p.w, p.y - at.y, at.y - p.y - p.h);
      if (d < least) { best = id; least = d; }
    }
    if (best !== hovered) showAdders(best);
  }
  function paintState() {
    const here = new Map();
    for (const p of others()) here.set(p.node, [...(here.get(p.node) || []), p]);
    const moving = drag?.tops ? movingIds(drag.tops) : new Set();
    for (const [id, n] of elements) {
      n.classList.toggle("dragging", moving.has(id));
      n.classList.toggle("selected", !viewOnly && (multi.size ? multi.has(id) : id === selected));
      n.classList.toggle("editing", editing?.id === id);
      const list = here.get(id), who = n.querySelector(".who");
      who.hidden = !list;
      n.classList.toggle("remote", !!list);
      if (list) {
        n.style.setProperty("--user", userColor(list[0].uid));
        who.textContent = [...new Set(list.map((p) => map.members[p.uid].name + (p.editing ? " 編輯中" : "")))].join("、");
      }
    }
    updateToolbar();
    showSizers();
  }
  function updateToolbar() {
    renderPanel();
    undoBtn.disabled = !undoStack.length;
    redoBtn.disabled = !redoStack.length;
    const none = !group().length;
    deleteBtn.disabled = none;
    siblingBtn.disabled = !tree || isStart(selected);
    selectBtn.textContent = multi.size ? `已選 ${multi.size}` : "框選";
    selectBtn.setAttribute("aria-pressed", String(selectMode));
    const color = !tree || !nodes[selected] ? -1 : isStart(selected) && !isFlow(selected) ? nodes[selected].color ?? -1 : colorOf(nodes, tree, selected);
    [...swatches.children].forEach((s, i) => {
      s.setAttribute("aria-pressed", String(i === color));
    });
    const ready = tree && nodes[selected], one = ready && !multi.size, flow = ready && picked().every(isFlow);
    typeRow.hidden = !one || !isStart(selected);
    shapeRow.hidden = !flow;
    labelBtn.hidden = !one || !flow || isStart(selected);
    linkBtn.hidden = !one || isFlow(selected) !== flow;
    linkBtn.textContent = flow ? "連到…" : "虛線關聯…";
    linkBtn.title = flow ? "再拉一條線到其他步驟" : "拉一條虛線到其他分支的節點";
    linkBtn.setAttribute("aria-label", linkBtn.title);
    flowbar.hidden = typeRow.hidden && shapeRow.hidden && linkBtn.hidden;
    if (!ready) return;
    childBtn.textContent = flow ? "＋下一步" : "＋子節點";
    typeBtns.forEach((b) => b.setAttribute("aria-pressed", String((b.dataset.k === "flow") === isFlow(selected))));
    shapeBtns.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.k === shapeOf(nodes[selected], isStart(selected)))));
    linkBtn.setAttribute("aria-pressed", String(!!linking));
  }
  function renderHeader() {
    if (document.activeElement !== titleInput) titleInput.value = map.meta.title;
    document.title = `${map.meta.title}｜心智圖`;
    const online = new Set([me, ...others().map((p) => p.uid)]);
    people.replaceChildren(...[...online].slice(0, 5).map((uid) => avatar(uid, map.members[uid])),
      online.size > 5 ? el("span", {}, `+${online.size - 5}`) : "");
  }
  titleInput.addEventListener("change", () => {
    const t = titleInput.value.trim();
    if (t && t !== map.meta.title) session.setTitle(t); else titleInput.value = map.meta.title;
  });
  titleInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.isComposing) { titleInput.blur(); canvas.focus(); }
  });

  // ── 視野 ──────────────────────────────────────────────
  const applyView = () => {
    world.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.k})`;
    // 圓點畫在每格中央，往回移半格就會落在格線交點上
    const g = GRID * view.k;
    canvas.style.backgroundPosition = `${view.x - g / 2}px ${view.y - g / 2}px`;
    canvas.style.backgroundSize = `${g}px ${g}px`;
    if (tree) showSizers();
  };
  function zoomAt(k, cx, cy) {
    k = Math.min(2.5, Math.max(0.2, k));
    view.x = cx - (cx - view.x) * (k / view.k);
    view.y = cy - (cy - view.y) * (k / view.k);
    view.k = k;
    applyView();
  }
  const zoomBy = (f) => zoomAt(view.k * f, canvas.clientWidth / 2, canvas.clientHeight / 2);
  // 寬螢幕上打開的設定區會佔掉左側
  const inset = () => (!viewOnly && panel.open && canvas.clientWidth > 700 ? panel.offsetWidth + 14 : 0);
  // 底部留給工具列；流程圖多一列
  const foot = () => (viewOnly || flowbar.hidden ? 70 : 126);
  function fit() {
    const all = [...pos.values()];
    if (!all.length) return;
    const x0 = Math.min(...all.map((p) => p.x)), x1 = Math.max(...all.map((p) => p.x + p.w));
    const y0 = Math.min(...all.map((p) => p.y)), y1 = Math.max(...all.map((p) => p.y + p.h));
    const left = inset(), W = canvas.clientWidth - left, H = canvas.clientHeight - foot(); // 底部留給工具列
    view.k = Math.max(0.2, Math.min(1.1, (W - 80) / (x1 - x0), (H - 80) / (y1 - y0)));
    view.x = left + W / 2 - ((x0 + x1) / 2) * view.k;
    view.y = H / 2 - ((y0 + y1) / 2) * view.k;
    applyView();
  }
  function ensureVisible(id) {
    const p = pos.get(id);
    if (!p) return;
    const m = 40, W = canvas.clientWidth, H = canvas.clientHeight - foot();
    const l = view.x + p.x * view.k, r = l + p.w * view.k, t = view.y + p.y * view.k, b = t + p.h * view.k;
    const left = inset() + m;
    if (l < left) view.x += left - l; else if (r > W - m) view.x -= r - W + m;
    if (t < m) view.y += m - t; else if (b > H - m) view.y -= b - H + m;
    applyView();
  }
  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    const r = canvas.getBoundingClientRect();
    if (e.ctrlKey || e.metaKey) zoomAt(view.k * Math.exp(-e.deltaY * 0.005), e.clientX - r.left, e.clientY - r.top);
    else {
      view.x -= e.shiftKey ? e.deltaY : e.deltaX;
      view.y -= e.shiftKey ? 0 : e.deltaY;
      applyView();
    }
    if (drag?.moved && !drag.pan) dragTo();
  }, { passive: false });
  // 瀏覽器為了露出輸入游標會自行捲動容器，會讓座標錯位
  canvas.addEventListener("scroll", () => { canvas.scrollLeft = canvas.scrollTop = 0; });

  // ── 滑鼠與觸控 ─────────────────────────────────────────
  const pointers = new Map();
  let pinch = null;
  const middle = () => {
    const [a, b] = [...pointers.values()], r = canvas.getBoundingClientRect();
    return { d: Math.hypot(a.x - b.x, a.y - b.y), x: (a.x + b.x) / 2 - r.left, y: (a.y + b.y) / 2 - r.top };
  };
  const toWorld = (x, y) => {
    const r = canvas.getBoundingClientRect();
    return { x: (x - r.left - view.x) / view.k, y: (y - r.top - view.y) / view.k };
  };
  // 中鍵只用來移動畫面；擋掉瀏覽器內建的中鍵自動捲動
  canvas.addEventListener("mousedown", (e) => { if (e.button === 1) e.preventDefault(); });
  canvas.addEventListener("pointerdown", (e) => {
    if (e.button === 1 && !pointers.size) {
      e.preventDefault();
      canvas.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      canvas.classList.add("panning");
      drag = { id: null, middle: true, moved: false, x: e.clientX, y: e.clientY, vx: view.x, vy: view.y };
      return;
    }
    if (e.button || e.target.closest(".fold, .tag, .adder")) return;
    showAdders(null);
    const id = viewOnly ? null : e.target.closest(".node")?.dataset.id; // 只能檢視時，從節點上拖曳也是移動畫面
    if (id && editing?.id === id) return;
    if (linking) { e.preventDefault(); return finishLink(id); }
    if (editing) finishEdit(true);
    canvas.focus({ preventScroll: true });
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) {
      endDrag();
      pinch = { ...middle(), k: view.k };
      pinch.d ||= 1;
      return;
    }
    if (pointers.size > 2 || !tree) return;
    const add = e.ctrlKey || e.metaKey, node = id && nodes[id];
    let tapped = false;
    if (node && (add || e.shiftKey)) return toggleSelect(id);
    if (node) {
      if (group().includes(id)) tapped = true; // 放開時才決定，因為可能是要拖整組
      else if (selectMode) toggleSelect(id);
      else select(id);
    }
    drag = {
      id: node ? id : null, tapped, moved: false,
      x: e.clientX, y: e.clientY, cx: e.clientX, cy: e.clientY, vx: view.x, vy: view.y,
      from: toWorld(e.clientX, e.clientY),
      marquee: !viewOnly && !node && (selectMode || e.shiftKey || add), base: add ? group() : [],
    };
  });
  canvas.addEventListener("pointerleave", () => showAdders(null));
  canvas.addEventListener("pointermove", (e) => {
    if (!pointers.size) hoverAt(e);
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch) {
      if (pointers.size !== 2) return;
      const m = middle();
      view.x += m.x - pinch.x; view.y += m.y - pinch.y;
      pinch.x = m.x; pinch.y = m.y;
      return zoomAt(pinch.k * m.d / pinch.d, m.x, m.y);
    }
    if (!drag) return;
    drag.cx = e.clientX; drag.cy = e.clientY; drag.loose = e.altKey;
    if (!drag.moved) {
      if (Math.hypot(drag.cx - drag.x, drag.cy - drag.y) < 6) return;
      drag.moved = true;
      drag.pan = !drag.marquee && (!drag.id || drag.id === "root");
      if (drag.id && !drag.pan) {
        drag.tops = tops(group());
        // 自動格線下，起始點可移動位置，一般節點則是換順序或分支；混選時以抓住的那一種為準
        let grabbed = drag.id;
        while (!drag.tops.includes(grabbed) && tree.parent.has(grabbed)) grabbed = tree.parent.get(grabbed);
        drag.free = settings.mode === "free" || isStart(grabbed);
        if (settings.mode === "auto") drag.tops = drag.tops.filter((id) => isStart(id) === drag.free);
      }
      if (!drag.pan) edgePan(drag);
    }
    dragTo();
  });
  // 拖到畫布邊緣時自動捲動，才能選取或搬到畫面外
  function edgePan(d) {
    if (drag !== d) return;
    const r = canvas.getBoundingClientRect(), m = 36;
    const speed = (v, lo, hi) => (v < lo + m ? Math.min(12, (lo + m - v) / 3) : v > hi - m ? -Math.min(12, (v - hi + m) / 3) : 0);
    const sx = speed(d.cx, r.left, r.right), sy = speed(d.cy, r.top, r.bottom);
    if (sx || sy) { view.x += sx; view.y += sy; applyView(); dragTo(); }
    requestAnimationFrame(() => edgePan(d));
  }
  function dragTo() {
    const d = drag;
    if (d.pan) {
      view.x = d.vx + d.cx - d.x; view.y = d.vy + d.cy - d.y;
      return applyView();
    }
    const at = toWorld(d.cx, d.cy);
    if (d.marquee) return marqueeTo(d, at);
    d.tops = d.tops.filter((id) => pos.has(id));
    if (!d.tops.length || !pos.has(d.id)) return endDrag();
    if (d.free) {
      d.start ||= new Map([d.id, tree.parent.get(d.id), ...d.tops].filter((id) => pos.has(id)).map((id) => [id, { ...pos.get(id) }]));
      let dx = at.x - d.from.x, dy = at.y - d.from.y;
      const s = d.start.get(d.id), box = () => ({ ...s, x: s.x + dx, y: s.y + dy });
      const near = d.loose ? null : aligner(d), lineX = near?.("x", box()), lineY = near?.("y", box());
      let grid = [0, 0];
      if (settings.snap && !d.loose) {
        // 格線對齊的是朝向父節點的那一緣（向下時是中線）與垂直中心；整組以抓住的節點為準
        const p = box();
        const { a } = offsetIn(d.start.has(tree.parent.get(d.id)) ? d.start : pos, d.id, p, settings.layout);
        const ax = a === "l" ? 0 : a === "r" ? p.w : p.w / 2;
        grid = [Math.round((p.x + ax) / GRID) * GRID - p.x - ax, Math.round((p.y + p.h / 2) / GRID) * GRID - p.y - p.h / 2];
      }
      // 每個方向先貼齊其他節點，附近沒有才貼格線；貼完格線若離某個節點只差一點，也直接貼齊
      if (lineX) dx += lineX.by; else { dx += grid[0]; if (grid[0]) dx += near("x", box())?.by || 0; }
      if (lineY) dy += lineY.by; else { dy += grid[1]; if (grid[1]) dy += near("y", box())?.by || 0; }
      d.aligned = near && [near("x", box()), near("y", box())];
      d.poses = new Map(d.tops.filter((id) => d.start.has(id)).map((id) => {
        const s = d.start.get(id);
        return [id, offsetIn(pos, id, { ...s, x: s.x + dx, y: s.y + dy }, settings.layout)];
      }));
      place();
      paintState();
    } else if (!d.ghost) {
      d.ghost = el("div", { class: "ghost" }, d.tops.length > 1 ? `${d.tops.length} 個節點` : nodes[d.tops[0]].text);
      document.body.append(d.ghost);
      paintState();
    }
    if (d.ghost) d.ghost.style.transform = `translate(${d.cx + 12}px, ${d.cy + 12}px)`;
    d.drop = dropAt(d);
    drawGuides(d);
    for (const [id, n] of elements) {
      if (d.drop?.target === id) n.dataset.drop = d.drop.where; else delete n.dataset.drop;
    }
  }
  // 找出最近的對齊線：中線對中線、邊對邊。有連線的節點只對中線，優先且範圍較大，連線才會拉直
  function aligner(d) {
    const moving = movingIds(d.tops), r = canvas.getBoundingClientRect();
    const a = toWorld(r.left, r.top), b = toWorld(r.right, r.bottom), reach = 8 / view.k;
    // 組織圖的清單本來就要縮排，不對上層的中線；虛線關聯是曲線，也不需要拉直
    const list = kindOf(nodes, tree, d.id, settings.layout) === "orgList", flow = isFlow(d.id);
    const linked = (id) => (!list && tree.parent.get(d.id) === id) || (flow && (nodes[id].to?.[d.id] !== undefined || nodes[d.id].to?.[id] !== undefined));
    const others = [...pos].filter(([id, p]) => nodes[id] && !moving.has(id)
      && (linked(id) || (p.x < b.x && p.x + p.w > a.x && p.y < b.y && p.y + p.h > a.y)));
    return (axis, box) => {
      const size = axis === "x" ? "w" : "h";
      let best = null;
      for (const [id, p] of others) {
        const link = linked(id), wide = link ? 1.5 : 1;
        for (const f of link ? [0.5] : [0.5, 0, 1]) {
          const at = p[axis] + p[size] * f, by = at - box[axis] - box[size] * f;
          const score = Math.abs(by) - (link ? 1000 : 0) + (f === 0.5 ? 0 : 1 / view.k);
          if (Math.abs(by) <= reach * wide && (!best || score < best.score)) best = { by, at, score };
        }
      }
      return best && { ...best, others };
    };
  }
  function drawGuides(d) {
    d?.guides?.forEach((n) => n.remove());
    if (!d?.aligned || d.drop || !pos.has(d.id)) return;
    d.guides = d.aligned.flatMap((hit, i) => {
      if (!hit || Math.abs(hit.by) > 0.6) return [];
      const [axis, size, cross, length] = i ? ["y", "h", "x", "w"] : ["x", "w", "y", "h"];
      const on = [pos.get(d.id), ...hit.others.map(([, p]) => p).filter((p) => [0, 0.5, 1].some((f) => Math.abs(p[axis] + p[size] * f - hit.at) < 0.6))];
      const lo = Math.min(...on.map((p) => p[cross])) - 14, hi = Math.max(...on.map((p) => p[cross] + p[length])) + 14;
      const line = document.createElementNS(SVG, "line");
      line.setAttribute("class", "guide");
      for (const [k, v] of Object.entries({ [`${axis}1`]: hit.at, [`${axis}2`]: hit.at, [`${cross}1`]: lo, [`${cross}2`]: hi })) line.setAttribute(k, v);
      return [svg.appendChild(line)];
    });
  }
  function marqueeTo(d, at) {
    const x0 = Math.min(at.x, d.from.x), x1 = Math.max(at.x, d.from.x);
    const y0 = Math.min(at.y, d.from.y), y1 = Math.max(at.y, d.from.y);
    d.box ||= canvas.appendChild(el("div", { class: "marquee" }));
    d.box.style.transform = `translate(${view.x + x0 * view.k}px, ${view.y + y0 * view.k}px)`;
    d.box.style.width = `${(x1 - x0) * view.k}px`;
    d.box.style.height = `${(y1 - y0) * view.k}px`;
    const hits = [...pos].filter(([id, p]) => id !== "root" && p.x < x1 && p.x + p.w > x0 && p.y < y1 && p.y + p.h > y0);
    setSelection(new Set([...d.base, ...hits.map(([id]) => id)]));
  }
  const movingIds = (list) => new Set(list.filter((id) => nodes[id]).flatMap((id) => subtree(tree, id)));
  function dropAt(d) {
    const free = d.free;
    if (free && d.tops.length > 1) return null; // 整組自由拖動只移動位置，避免誤接
    const n = document.elementFromPoint(d.cx, d.cy)?.closest(".node"), target = n?.dataset.id;
    if (!target || !nodes[target] || movingIds(d.tops).has(target)) return null;
    if (free && target === tree.parent.get(d.tops[0])) return null;
    const r = n.getBoundingClientRect();
    const f = isDown(kindOf(nodes, tree, target, settings.layout)) ? (d.cx - r.left) / r.width : (d.cy - r.top) / r.height;
    const where = isStart(target) || free ? "in" : f < 0.3 ? "before" : f > 0.7 ? "after" : "in";
    return { target, where, side: d.cx < r.left + r.width / 2 ? "l" : "r" };
  }
  function endDrag() {
    const d = drag;
    drag = null;
    canvas.classList.remove("panning");
    d?.ghost?.remove();
    d?.box?.remove();
    d?.guides?.forEach((n) => n.remove());
    elements.forEach((n) => { delete n.dataset.drop; n.classList.remove("dragging"); });
    if (d?.poses && tree) place();
  }
  canvas.addEventListener("pointerup", (e) => {
    pointers.delete(e.pointerId);
    if (pinch) { if (!pointers.size) pinch = null; return; }
    const d = drag;
    const landed = d?.poses && new Map([...d.poses.keys()].map((id) => [id, pos.get(id)]));
    endDrag();
    if (!d || d.middle) return;
    if (!d.moved) {
      if (d.tapped && multi.size) { if (selectMode) toggleSelect(d.id); else select(d.id); }
      else if (!d.id && multi.size && !d.base.length) select(selected);
      return;
    }
    if (d.pan || d.marquee) return;
    const patch = {};
    if (landed && !d.drop && settings.mode === "auto") {
      const moved = new Map([...d.poses].filter(([id]) => nodes[id] && isStart(id)));
      const all = autoLayout(nodes, tree, sizeOf, settings.layout, false, moved, true);
      pinStarts(patch, (id) => offsetIn(all, id, all.get(id)));
      if (Object.keys(patch).length) commit(patch);
      return;
    }
    if (landed && !d.drop) {
      // 還沒存過位置的節點一併固定，才不會因為這次搬動而重新排列
      const auto = autoOffsets(settings.layout);
      for (const id of tree.parent.keys()) if (!nodes[id].pos) patch[`${id}/pos`] = round(auto(id));
      for (const [id, o] of d.poses) {
        const p = landed.get(id);
        if (!nodes[id] || !p) continue;
        patch[`${id}/pos`] = round(o);
        // 記住在中心的哪一側，切回自動排列時才會留在同一邊
        const from = pos.get(tree.parent.get(id));
        if (!from) continue;
        if (isBeside(nodes, tree, id)) {
          // 還在上一步的旁邊就維持從側邊接線，拖到別處則恢復成一般的下一步
          const [at, len] = kindOf(nodes, tree, id) === "flow" ? ["x", "w"] : ["y", "h"];
          const away = p[at] >= from[at] + from[len] ? "r" : p[at] + p[len] <= from[at] ? "l" : null;
          if (!away) patch[`${id}/dir`] = null;
          else if (away !== nodes[id].side) patch[`${id}/side`] = away;
          continue;
        }
        const side = p.x + p.w / 2 < from.x + from.w / 2 ? "l" : "r";
        if (isStart(tree.parent.get(id)) && kindOf(nodes, tree, id, settings.layout) === "both" && nodes[id].side !== side) patch[`${id}/side`] = side;
      }
      if (Object.keys(patch).length) commit(patch);
      return;
    }
    const list = d.tops.filter((id) => nodes[id]);
    if (!d.drop || !list.length || !nodes[d.drop.target] || movingIds(list).has(d.drop.target)) return;
    const { target, where, side } = d.drop;
    let parent, orders;
    if (where === "in") {
      parent = target;
      const kids = tree.children.get(parent).filter((k) => !list.includes(k));
      const next = kids.length ? nodes[kids.at(-1)].order + 1 : 0;
      orders = list.map((_, i) => next + i);
      if (nodes[target].collapsed) patch[`${target}/collapsed`] = null;
    } else {
      parent = tree.parent.get(target);
      orders = ordersNear(parent, target, where === "after", list);
    }
    list.forEach((id, i) => {
      const spot = settings.mode === "free" ? freeSpot(parent, id) : null;
      if (spot || nodes[id].pos) patch[`${id}/pos`] = spot;
      patch[`${id}/parent`] = parent;
      if (nodes[id].dir) patch[`${id}/dir`] = null;
      if (nodes[id].bends?.in) patch[`${id}/bends`] = null;
      // 換到另一種圖時，分支內的手動位置改回自動排列
      if (isFlow(id) !== isFlow(parent)) for (const k of subtree(tree, id).slice(1)) if (nodes[k].pos) patch[`${k}/pos`] = null;
      patch[`${id}/order`] = orders[i];
      patch[`${id}/side`] = !isStart(parent) ? null : where === "in" ? side : sideOf(nodes, tree, target);
    });
    commit(patch);
  });
  canvas.addEventListener("pointercancel", (e) => {
    pointers.delete(e.pointerId);
    if (!pointers.size) pinch = null;
    endDrag();
  });
  canvas.addEventListener("dblclick", (e) => {
    if (viewOnly || e.shiftKey || e.ctrlKey || e.metaKey) return;
    // 指標被畫布捕捉時 target 會是畫布，改用座標找節點
    const id = document.elementFromPoint(e.clientX, e.clientY)?.closest(".node")?.dataset.id;
    if (e.target.closest?.(".tag, .fold, .adder")) return;
    if (id) startEdit(id);
    else if (!selectMode) chooseStart(toWorld(e.clientX, e.clientY));
  });
  // 按工具列時不讓輸入框先失焦
  root.querySelector(".toolbar")?.addEventListener("pointerdown", (e) => e.preventDefault());

  // ── 鍵盤 ──────────────────────────────────────────────
  function move(key) {
    const from = pos.get(selected), cx = from.x + from.w / 2, cy = from.y + from.h / 2;
    let best = null, score = Infinity;
    for (const [id, p] of pos) {
      if (id === selected) continue;
      const dx = p.x + p.w / 2 - cx, dy = p.y + p.h / 2 - cy;
      const [main, cross] = { ArrowLeft: [-dx, dy], ArrowRight: [dx, dy], ArrowUp: [-dy, dx], ArrowDown: [dy, dx] }[key];
      if (main <= 1) continue;
      const s = main + 2 * Math.abs(cross);
      if (s < score) { score = s; best = id; }
    }
    if (best) { select(best); ensureVisible(best); }
  }
  function onKey(e) {
    if (viewOnly || e.isComposing || e.keyCode === 229 || !tree || document.querySelector("dialog[open]")) return;
    if (editing) {
      if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); finishEdit(true); }
      else if (e.key === "Escape") { e.preventDefault(); finishEdit(false); }
      else if (e.key === "Tab") {
        e.preventDefault();
        finishEdit(true);
        addChild();
      }
      return;
    }
    const mod = e.ctrlKey || e.metaKey, key = e.key.toLowerCase();
    if (document.activeElement !== canvas) return;
    if (mod && key === "z") { e.preventDefault(); e.shiftKey ? redo() : undo(); }
    else if (mod && key === "y") { e.preventDefault(); redo(); }
    else if (mod && key === "a") { e.preventDefault(); setSelection(new Set([...pos.keys()].filter((id) => id !== "root"))); }
    else if (mod || e.altKey) return;
    else if (e.key === "Escape") { if (linking) setLinking(null); else if (multi.size) select(selected); else if (selectMode) setSelectMode(false); }
    else if (e.key === "Tab" && !e.shiftKey) { e.preventDefault(); addChild(); }
    else if (e.key === "Enter") { e.preventDefault(); addSibling(); }
    else if (e.key === "F2") { e.preventDefault(); startEdit(selected); }
    else if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); remove(); }
    else if (e.key === " ") { e.preventDefault(); toggle(selected); }
    else if (e.key.startsWith("Arrow")) { e.preventDefault(); move(e.key); }
  }
  const onLeave = (e) => { if (editing || session.hasPending()) e.preventDefault(); };
  document.addEventListener("keydown", onKey);
  addEventListener("beforeunload", onLeave);

  // ── 對話框 ─────────────────────────────────────────────
  function showInvite() {
    if (!map) return;
    const owner = map.meta.owner === me && !viewOnly; // 更換邀請碼、移除成員也只在電腦上做
    const body = el("div", {});
    const dialog = openDialog(viewOnly ? "邀請加入" : "邀請一起編輯", body);
    const draw = () => {
      const code = map.invite;
      const link = `${location.origin}${location.pathname}#/join/${code}`;
      body.replaceChildren(
        el("p", {}, "把邀請碼或連結傳給對方。對方登入 Google 後，在電腦上可一起編輯，手機和平板僅供檢視。"),
        el("output", { class: "code" }, showCode(code)),
        el("div", { class: "row" },
          el("button", { class: "primary", onclick: () => copy(link, "已複製邀請連結") }, "複製連結"),
          el("button", { onclick: () => copy(showCode(code), "已複製邀請碼") }, "複製邀請碼"),
          owner && el("button", { onclick: () => run(store.renewInvite(mapId, code), "已更換，舊邀請碼失效") }, "更換邀請碼")),
        el("h3", {}, "成員"),
        el("ul", { class: "members" }, ...Object.entries(map.members).map(([uid, m]) =>
          el("li", {}, avatar(uid, m), el("span", {}, m.name + (uid === me ? "（你）" : "")),
            el("small", {}, m.role === "owner" ? "擁有者" : "可編輯"),
            owner && uid !== me && el("button", { class: "quiet danger", onclick: async () => {
              if (await confirmDialog("移除成員", `${m.name} 將無法再開啟這張圖，邀請碼也會同時更換。`, "移除")) {
                run(store.renewInvite(mapId, map.invite, uid), "已移除，並更換邀請碼");
              }
            } }, "移除")))));
    };
    const run = async (promise, done) => {
      try { await promise; toast(done); if (dialog.open) draw(); }
      catch (e) { toast(`沒有完成：${e.message}`); }
    };
    draw();
  }
  function showExport() {
    if (!tree) return;
    if (editing) finishEdit(true);
    const formats = [["jpg", "JPEG", "一般圖片"], ["png", "PNG", "圖片，可去背"], ["pdf", "PDF", "適合列印，可去背"]];
    let format = "jpg";
    const box = el("input", { type: "checkbox" }), note = el("p", { class: "muted" });
    const choices = formats.map(([k, name, hint]) => el("button", { "data-k": k, onclick: () => { format = k; draw(); } },
      el("strong", {}, name), el("small", {}, hint)));
    const draw = () => {
      choices.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.k === format)));
      box.disabled = format === "jpg";
      if (box.disabled) box.checked = false;
      note.textContent = box.disabled ? "JPEG 不支援透明，要去背請選 PNG 或 PDF。" : "去背後，節點以外的地方都是透明的；不勾選則是白底。";
    };
    const go = el("button", { class: "primary", onclick: async () => {
      go.disabled = true;
      try {
        const { reduced } = await exportMap({ pos, elements, links, tags, zoom: view.k }, { format, transparent: box.checked, title: map.meta.title });
        dialog.close();
        toast(reduced ? "已匯出。這張圖很大，解析度已調低。" : "已匯出，檔案在瀏覽器的下載位置。");
      } catch (e) { toast(`無法匯出：${e.message}`); go.disabled = false; }
    } }, "下載");
    const dialog = openDialog("匯出心智圖", el("div", { class: "formats", role: "group", "aria-label": "檔案格式" }, ...choices),
      el("label", { class: "check" }, box, "去背（透明背景）"), note,
      el("p", { class: "muted" }, "會匯出整張圖；收合的分支只顯示隱藏的節點數。"), el("footer", {}, go));
    draw();
  }
  function showHelp() {
    const keys = [["Tab", "新增子節點"], ["Enter", "新增同層節點"], ["F2／連按兩下", "編輯文字"],
      ["Shift + Enter", "編輯時換行"], ["Esc", "取消編輯"], ["連按兩下空白處", "新增起始點"], ["Delete", "刪除節點與其分支"], ["空白鍵", "收合或展開"],
      ["方向鍵", "移動選取"], ["Ctrl + Z／Y", "復原／重做"], ["拖曳節點", "依左上「版面設定」移動或換分支"],
      ["拖曳流程圖的線", "調整線的位置；連按兩下恢復，按住 Alt 只移動一條"], ["Ctrl + 滾輪", "縮放"], ["拖曳空白處／按住中鍵拖曳", "移動畫面"],
      ["Shift + 拖曳空白處", "框選多個節點，再拖其中一個可一起移動"], ["Ctrl + 點節點", "加入或移出選取"], ["Ctrl + A", "全選"]];
    openDialog("快速鍵", el("dl", { class: "keys" }, ...keys.flatMap(([k, d]) => [el("dt", {}, k), el("dd", {}, d)])));
  }

  // 視窗大小改變（轉向、手機鍵盤）時維持畫面中心
  let width = canvas.clientWidth, height = canvas.clientHeight;
  const resized = new ResizeObserver(() => {
    view.x += (canvas.clientWidth - width) / 2;
    view.y += (canvas.clientHeight - height) / 2;
    width = canvas.clientWidth; height = canvas.clientHeight;
    applyView();
    if (editing) ensureVisible(editing.id);
  });
  resized.observe(canvas);

  applyView();
  updateToolbar();
  return () => {
    if (closed) return;
    resized.disconnect();
    if (editing) finishEdit(true);
    closed = true;
    endDrag();
    document.removeEventListener("keydown", onKey);
    removeEventListener("beforeunload", onLeave);
    document.querySelectorAll("dialog").forEach((d) => d.close());
    session.close();
  };
}
