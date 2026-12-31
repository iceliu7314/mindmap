// 小型 DOM 工具。文字一律以 textContent 寫入，避免注入。
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else if (k === "class") node.className = v;
    else node.setAttribute(k, v === true ? "" : v);
  }
  node.append(...children.filter((c) => c != null && c !== false));
  return node;
}

let timer;
export function toast(message) {
  const box = document.getElementById("toast");
  box.textContent = message;
  box.classList.add("show");
  clearTimeout(timer);
  timer = setTimeout(() => box.classList.remove("show"), 4000);
}

export function openDialog(title, ...body) {
  const dialog = el("dialog", { "aria-label": title },
    el("header", {}, el("h2", {}, title),
      el("button", { class: "quiet", "aria-label": "關閉", onclick: () => dialog.close() }, "✕")),
    ...body);
  dialog.addEventListener("close", () => dialog.remove());
  dialog.addEventListener("click", (e) => { if (e.target === dialog) dialog.close(); });
  document.body.append(dialog);
  dialog.showModal();
  return dialog;
}

export function confirmDialog(title, text, action) {
  return new Promise((resolve) => {
    let ok = false;
    const dialog = openDialog(title, el("p", {}, text),
      el("footer", {},
        el("button", { onclick: () => dialog.close() }, "取消"),
        el("button", { class: "danger", onclick: () => { ok = true; dialog.close(); } }, action)));
    dialog.addEventListener("close", () => resolve(ok));
  });
}

export async function copy(text, done) {
  try { await navigator.clipboard.writeText(text); toast(done); }
  catch { toast("瀏覽器不允許複製，請手動選取文字。"); }
}

export const userColor = (uid) => {
  let h = 0;
  for (const c of uid) h = (h * 31 + c.charCodeAt(0)) % 360;
  return `hsl(${h} 60% 38%)`;
};

export function avatar(uid, member) {
  const a = el("span", { class: "avatar", title: member.name });
  a.style.setProperty("--user", userColor(uid));
  if (/^https:\/\//.test(member.photo || "")) {
    a.append(el("img", { src: member.photo, alt: member.name, referrerpolicy: "no-referrer" }));
  } else a.textContent = [...member.name][0] || "?";
  return a;
}

// 手機與平板只能檢視：主要用手指操作的裝置，不看視窗寬度，電腦縮小視窗仍可編輯
export const viewOnly = matchMedia("(pointer: coarse)").matches || /Android|iPhone|iPad|iPod/.test(navigator.userAgent);
