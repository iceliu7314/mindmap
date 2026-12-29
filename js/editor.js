import { buildTree, colorOf, layout, sideOf, subtree, visibleIds } from "./tree.js";
import { isDenied, newId, showCode } from "./store.js";
import { avatar, confirmDialog, copy, el, openDialog, toast, userColor } from "./ui.js";

const SVG = "http://www.w3.org/2000/svg";
const COLOR_NAMES = ["青綠", "珊瑚", "靛藍", "琥珀", "紫", "橄欖", "玫紅", "天藍"];

export function openEditor(root, store, mapId, goHome) {
  let map = null, nodes = {}, tree = null, pos = new Map();
  let selected = "root", editing = null, wantEdit = null, fitted = false, closed = false;
  let undoStack = [], redoStack = [];
  const view = { x: 0, y: 0, k: 1 };
  const elements = new Map(), sizes = new Map(), links = new Map();
  const me = store.user.uid;

  // ── 畫面 ──────────────────────────────────────────────
  const btn = (label, title, fn, cls) =>
    el("button", { title, "aria-label": title, class: cls, onclick: fn }, label);
  const titleInput = el("input", { class: "map-title", "aria-label": "心智圖名稱", maxlength: "200" });
  const statusText = el("span", { class: "status", role: "status" });
  const people = el("div", { class: "people" });
  const svg = document.createElementNS(SVG, "svg");
  const world = el("div", { class: "world" }, svg);
  const canvas = el("div", { class: "canvas", tabindex: "0", "aria-label": "心智圖畫布" }, world);
  const undoBtn = btn("↶", "復原 (Ctrl+Z)", () => undo());
  const redoBtn = btn("↷", "重做 (Ctrl+Y)", () => redo());
  const childBtn = btn("＋子節點", "新增子節點 (Tab)", () => addChild());
  const siblingBtn = btn("＋同層", "新增同層節點 (Enter)", () => addSibling());
  const deleteBtn = btn("刪除", "刪除節點 (Delete)", () => remove());
  const swatches = el("div", { class: "swatches", role: "group", "aria-label": "分支顏色" },
    ...COLOR_NAMES.map((n, i) => btn("", n, () => commit({ [`${selected}/color`]: i }), `swatch c${i}`)));

  root.replaceChildren(el("div", { class: "editor" },
    el("header", { class: "topbar" },
      btn("←", "回到我的心智圖", () => goHome(), "quiet"),
      titleInput, statusText, people,
      btn("邀請", "邀請他人一起編輯", showInvite, "primary")),
    canvas,
    el("div", { class: "toolbar", role: "toolbar", "aria-label": "編輯工具" },
      childBtn, siblingBtn,
      btn("編輯", "編輯文字 (F2 或連按兩下)", () => startEdit(selected)),
      deleteBtn, swatches, undoBtn, redoBtn),
    el("div", { class: "zoom" },
      btn("－", "縮小", () => zoomBy(1 / 1.2)),
      btn("全圖", "顯示整張圖", () => fit()),
      btn("＋", "放大", () => zoomBy(1.2)),
      btn("?", "快速鍵", showHelp))));

  // ── 同步 ──────────────────────────────────────────────
  const session = store.openMap(mapId, {
    onMap(next) {
      map = next;
      nodes = {};
      for (const [id, n] of Object.entries(map.nodes || {})) {
        if (typeof n.text === "string" && typeof n.parent === "string") nodes[id] = n;
      }
      if (!nodes.root) return;
      const oldParent = tree?.parent.get(selected);
      tree = buildTree(nodes);
      if (editing && !nodes[editing.id]) {
        clearTimeout(editing.timer);
        editing = null;
        toast("這個節點已被其他人刪除。");
      }
      if (!nodes[selected]) select(nodes[oldParent] ? oldParent : "root");
      revealSelected();
      render();
      renderHeader();
      if (!fitted) { fitted = true; fit(); canvas.focus(); }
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
    const [id, field] = k.split("/");
    return [k, (field ? nodes[id]?.[field] : nodes[id]) ?? null];
  }));
  function commit(patch) {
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

  function add(parent, order, side) {
    const id = newId("n");
    const node = { text: "", parent, order };
    if (parent === "root") node.side = side;
    const patch = { [id]: node };
    if (nodes[parent].collapsed) patch[`${parent}/collapsed`] = null;
    wantEdit = id;
    commit(patch);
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
    if (selected === "root") return addChild();
    const parent = tree.parent.get(selected);
    add(parent, orderNear(parent, selected, true), sideOf(nodes, tree, selected));
  }
  function orderNear(parent, target, after, moving) {
    const list = tree.children.get(parent).filter((k) => k !== moving
      && (parent !== "root" || sideOf(nodes, tree, k) === sideOf(nodes, tree, target)));
    const i = list.indexOf(target);
    const a = nodes[list[after ? i : i - 1]]?.order, b = nodes[list[after ? i + 1 : i]]?.order;
    if (a == null) return b - 1;
    return b == null ? a + 1 : (a + b) / 2;
  }
  function remove() {
    if (editing) finishEdit(true);
    if (selected === "root" || !nodes[selected]) return;
    const ids = subtree(tree, selected);
    const parent = tree.parent.get(selected), list = tree.children.get(parent), i = list.indexOf(selected);
    const next = list[i + 1] ?? list[i - 1] ?? parent;
    select(next);
    commit(Object.fromEntries(ids.map((id) => [id, null])));
    if (ids.length > 1) toast(`已刪除 ${ids.length} 個節點，可按「復原」找回。`);
  }
  function toggle(id) {
    if (id === "root" || !tree.children.get(id).length) return;
    if (!nodes[id].collapsed && subtree(tree, id).includes(selected)) select(id);
    commit({ [`${id}/collapsed`]: nodes[id].collapsed ? null : true });
  }

  // ── 選取與文字編輯 ──────────────────────────────────────
  function select(id) {
    if (editing && editing.id !== id) finishEdit(true);
    selected = id;
    session.setPresence(id, !!editing);
    if (tree && nodes[id]) paintState();
  }
  // 選取的節點被別人收合起來時，改選看得到的祖先
  function revealSelected() {
    if (editing) return;
    let id = selected;
    for (let p = tree.parent.get(id); p; p = tree.parent.get(p)) if (nodes[p].collapsed && p !== "root") id = p;
    if (id !== selected && id !== wantEdit) select(id);
  }
  function startEdit(id, isNew = false) {
    if (!nodes[id] || editing?.id === id) return;
    const busy = others().find((p) => p.node === id && p.editing);
    if (busy) return toast(`${map.members[busy.uid].name} 正在編輯這個節點。`);
    if (editing) finishEdit(true);
    selected = id;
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
      undoStack.pop();
      selected = p;
      session.patchNodes({ [e.id]: null });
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
    const node = el("div", { class: "node", "data-id": id }, text, fold, el("span", { class: "who" }));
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
      const side = id === "root" ? "" : sideOf(nodes, tree, id);
      n.className = `node d${Math.min(2, tree.depth.get(id))} c${colorOf(nodes, tree, id)} ${side}`;
      const fold = n.querySelector(".fold");
      fold.hidden = id === "root" || !kids;
      fold.textContent = nodes[id].collapsed ? subtree(tree, id).length - 1 : "−";
      fold.setAttribute("aria-label", nodes[id].collapsed ? "展開分支" : "收合分支");
    }
    for (const id of ids) {
      const n = elements.get(id);
      sizes.set(id, { w: n.offsetWidth, h: n.offsetHeight });
    }
    pos = layout(nodes, tree, (id) => sizes.get(id));
    for (const id of ids) {
      const p = pos.get(id);
      elements.get(id).style.transform = `translate(${p.x}px, ${p.y}px)`;
      if (id === "root") continue;
      if (!links.has(id)) links.set(id, svg.appendChild(document.createElementNS(SVG, "path")));
      const from = pos.get(tree.parent.get(id)), dir = sideOf(nodes, tree, id) === "l" ? -1 : 1;
      const x1 = dir > 0 ? from.x + from.w : from.x, y1 = from.y + from.h / 2;
      const x2 = dir > 0 ? p.x : p.x + p.w, y2 = p.y + p.h / 2, mid = (x1 + x2) / 2;
      const path = links.get(id);
      path.setAttribute("d", `M${x1},${y1} C${mid},${y1} ${mid},${y2} ${x2},${y2}`);
      path.setAttribute("class", `c${colorOf(nodes, tree, id)} d${Math.min(2, tree.depth.get(id))}`);
    }
    paintState();
  }
  function paintState() {
    const here = new Map();
    for (const p of others()) here.set(p.node, [...(here.get(p.node) || []), p]);
    for (const [id, n] of elements) {
      n.classList.toggle("selected", id === selected);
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
  }
  function updateToolbar() {
    undoBtn.disabled = !undoStack.length;
    redoBtn.disabled = !redoStack.length;
    deleteBtn.disabled = siblingBtn.disabled = selected === "root";
    const color = tree && nodes[selected] ? colorOf(nodes, tree, selected) : -1;
    [...swatches.children].forEach((s, i) => {
      s.disabled = selected === "root";
      s.setAttribute("aria-pressed", String(i === color && selected !== "root"));
    });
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
    canvas.style.backgroundPosition = `${view.x}px ${view.y}px`;
    canvas.style.backgroundSize = `${28 * view.k}px ${28 * view.k}px`;
  };
  function zoomAt(k, cx, cy) {
    k = Math.min(2.5, Math.max(0.2, k));
    view.x = cx - (cx - view.x) * (k / view.k);
    view.y = cy - (cy - view.y) * (k / view.k);
    view.k = k;
    applyView();
  }
  const zoomBy = (f) => zoomAt(view.k * f, canvas.clientWidth / 2, canvas.clientHeight / 2);
  function fit() {
    const all = [...pos.values()];
    if (!all.length) return;
    const x0 = Math.min(...all.map((p) => p.x)), x1 = Math.max(...all.map((p) => p.x + p.w));
    const y0 = Math.min(...all.map((p) => p.y)), y1 = Math.max(...all.map((p) => p.y + p.h));
    const W = canvas.clientWidth, H = canvas.clientHeight - 70; // 底部留給工具列
    view.k = Math.max(0.2, Math.min(1.1, (W - 80) / (x1 - x0), (H - 80) / (y1 - y0)));
    view.x = W / 2 - ((x0 + x1) / 2) * view.k;
    view.y = H / 2 - ((y0 + y1) / 2) * view.k;
    applyView();
  }
  function ensureVisible(id) {
    const p = pos.get(id);
    if (!p) return;
    const m = 40, W = canvas.clientWidth, H = canvas.clientHeight - 70;
    const l = view.x + p.x * view.k, r = l + p.w * view.k, t = view.y + p.y * view.k, b = t + p.h * view.k;
    if (l < m) view.x += m - l; else if (r > W - m) view.x -= r - W + m;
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
  }, { passive: false });
  // 瀏覽器為了露出輸入游標會自行捲動容器，會讓座標錯位
  canvas.addEventListener("scroll", () => { canvas.scrollLeft = canvas.scrollTop = 0; });

  // ── 滑鼠與觸控 ─────────────────────────────────────────
  const pointers = new Map();
  let drag = null, pinch = null;
  canvas.addEventListener("pointerdown", (e) => {
    if (e.button || e.target.closest(".fold")) return;
    const id = e.target.closest(".node")?.dataset.id;
    if (id && editing?.id === id) return;
    if (editing) finishEdit(true);
    canvas.focus({ preventScroll: true });
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) {
      endDrag();
      const [a, b] = [...pointers.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), k: view.k };
      return;
    }
    if (id && nodes[id]) select(id);
    drag = { id, x: e.clientX, y: e.clientY, vx: view.x, vy: view.y, moved: false };
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && pointers.size === 2) {
      const [a, b] = [...pointers.values()], r = canvas.getBoundingClientRect();
      zoomAt(pinch.k * Math.hypot(a.x - b.x, a.y - b.y) / pinch.d, (a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top);
      return;
    }
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 6) return;
    drag.moved = true;
    if (!drag.id || drag.id === "root") {
      view.x = drag.vx + dx; view.y = drag.vy + dy;
      return applyView();
    }
    if (!nodes[drag.id]) return endDrag();
    if (!drag.ghost) {
      drag.ghost = el("div", { class: "ghost" }, nodes[drag.id].text);
      document.body.append(drag.ghost);
      elements.get(drag.id)?.classList.add("dragging");
    }
    drag.ghost.style.transform = `translate(${e.clientX + 12}px, ${e.clientY + 12}px)`;
    drag.drop = dropAt(e.clientX, e.clientY);
    for (const [id, n] of elements) {
      if (drag.drop?.target === id) n.dataset.drop = drag.drop.where; else delete n.dataset.drop;
    }
  });
  function dropAt(x, y) {
    const n = document.elementFromPoint(x, y)?.closest(".node");
    const target = n?.dataset.id;
    if (!target || !nodes[target] || subtree(tree, drag.id).includes(target)) return null;
    const r = n.getBoundingClientRect(), f = (y - r.top) / r.height;
    const where = target === "root" ? "in" : f < 0.3 ? "before" : f > 0.7 ? "after" : "in";
    return { target, where, side: x < r.left + r.width / 2 ? "l" : "r" };
  }
  function endDrag() {
    drag?.ghost?.remove();
    elements.forEach((n) => { delete n.dataset.drop; n.classList.remove("dragging"); });
    drag = null;
  }
  canvas.addEventListener("pointerup", (e) => {
    pointers.delete(e.pointerId);
    if (pinch) { if (!pointers.size) pinch = null; return; }
    const d = drag;
    endDrag();
    if (!d?.drop || !nodes[d.id] || !nodes[d.drop.target] || subtree(tree, d.id).includes(d.drop.target)) return;
    const { target, where, side } = d.drop;
    const patch = {};
    let parent, order;
    if (where === "in") {
      parent = target;
      const kids = tree.children.get(parent).filter((k) => k !== d.id);
      order = kids.length ? nodes[kids.at(-1)].order + 1 : 0;
      if (nodes[target].collapsed) patch[`${target}/collapsed`] = null;
    } else {
      parent = tree.parent.get(target);
      order = orderNear(parent, target, where === "after", d.id);
    }
    patch[`${d.id}/parent`] = parent;
    patch[`${d.id}/order`] = order;
    patch[`${d.id}/side`] = parent !== "root" ? null : where === "in" ? side : sideOf(nodes, tree, target);
    commit(patch);
  });
  canvas.addEventListener("pointercancel", (e) => {
    pointers.delete(e.pointerId);
    if (!pointers.size) pinch = null;
    endDrag();
  });
  canvas.addEventListener("dblclick", (e) => {
    // 指標被畫布捕捉時 target 會是畫布，改用座標找節點
    const id = document.elementFromPoint(e.clientX, e.clientY)?.closest(".node")?.dataset.id;
    if (id) startEdit(id);
  });
  // 按工具列時不讓輸入框先失焦
  root.querySelector(".toolbar").addEventListener("pointerdown", (e) => e.preventDefault());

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
    if (e.isComposing || e.keyCode === 229 || !tree || document.querySelector("dialog[open]")) return;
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
    else if (mod || e.altKey) return;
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
    const owner = map.meta.owner === me;
    const body = el("div", {});
    const dialog = openDialog("邀請一起編輯", body);
    const draw = () => {
      const code = map.invite;
      const link = `${location.origin}${location.pathname}#/join/${code}`;
      body.replaceChildren(
        el("p", {}, "把邀請碼或連結傳給對方。對方登入 Google 後就能一起編輯。"),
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
  function showHelp() {
    const keys = [["Tab", "新增子節點"], ["Enter", "新增同層節點"], ["F2／連按兩下", "編輯文字"],
      ["Shift + Enter", "編輯時換行"], ["Esc", "取消編輯"], ["Delete", "刪除節點與其分支"], ["空白鍵", "收合或展開"],
      ["方向鍵", "移動選取"], ["Ctrl + Z／Y", "復原／重做"], ["拖曳節點", "搬到別的分支或調整順序"],
      ["Ctrl + 滾輪", "縮放"], ["拖曳空白處", "移動畫面"]];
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
