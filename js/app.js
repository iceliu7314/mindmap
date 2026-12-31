import { firebaseConfig } from "./firebase-config.js";
import { createStore } from "./store.js";
import { openEditor } from "./editor.js";
import { avatar, confirmDialog, el, toast, viewOnly } from "./ui.js";

const root = document.getElementById("app");
let backend, store = null, cleanup = null;

const go = (hash) => { if (location.hash === hash) route(); else location.hash = hash; };
const goHome = () => go("#/");

const AUTH_ERRORS = {
  "auth/popup-blocked": "登入視窗被瀏覽器擋住了，請允許彈出視窗後再試一次。",
  "auth/unauthorized-domain": "這個網址還沒加入 Firebase 的授權網域，請到 Authentication → 設定 → 授權網域新增。",
  "auth/operation-not-allowed": "Firebase 還沒啟用 Google 登入，請到 Authentication → 登入方式啟用。",
  "auth/network-request-failed": "連不上網路，請檢查連線後再試一次。",
};

async function signIn() {
  try { await backend.signIn(); }
  catch (e) {
    if (["auth/popup-closed-by-user", "auth/cancelled-popup-request"].includes(e.code)) return;
    toast(AUTH_ERRORS[e.code] || `登入失敗：${e.message}`);
  }
}

function showLogin() {
  const joining = location.hash.startsWith("#/join/");
  document.title = "心智圖";
  root.replaceChildren(el("main", { class: "login" },
    el("h1", {}, "心智圖"),
    el("p", {}, joining ? "有人邀請你一起編輯心智圖。登入後就會直接開啟。" : "把想法展開成圖，和夥伴同時編輯。"),
    el("button", { class: "primary big", onclick: signIn }, backend.demo ? "以示範身分進入" : "使用 Google 帳號登入")));
}

function showHome() {
  document.title = "我的心智圖";
  const list = el("div", { class: "maps" }, el("p", { class: "muted" }, "載入中…"));
  const code = el("input", { placeholder: "例如 ABCD-2345", "aria-label": "邀請碼", autocomplete: "off", maxlength: "20" });
  const createBtn = el("button", { class: "primary", onclick: async () => {
    createBtn.disabled = true;
    try { go(`#/m/${await store.createMap()}`); }
    catch (e) { toast(`無法建立：${e.message}`); createBtn.disabled = false; }
  } }, "新增心智圖");

  root.replaceChildren(el("main", { class: "home" },
    el("header", {}, el("h1", {}, "我的心智圖"),
      avatar(store.user.uid, store.user),
      el("button", { class: "quiet", onclick: () => backend.signOut() }, "登出")),
    el("div", { class: "actions" }, !viewOnly && createBtn,
      el("form", { onsubmit: (e) => { e.preventDefault(); if (code.value.trim()) join(code.value); } },
        code, el("button", {}, "用邀請碼加入"))),
    list));

  cleanup = store.watchMaps((maps) => {
    if (!maps.length) {
      return list.replaceChildren(el("p", { class: "muted" }, viewOnly ? "還沒有心智圖。請用電腦新增，或輸入別人給你的邀請碼。" : "還沒有心智圖。新增一張，或輸入別人給你的邀請碼。"));
    }
    list.replaceChildren(...maps.map((m) => {
      const mine = m.owner === store.user.uid;
      return el("article", {},
        el("a", { href: `#/m/${m.id}` }, m.title),
        el("small", {}, `${mine ? "我建立的" : "受邀編輯"}・${new Date(m.updatedAt).toLocaleString("zh-TW", { dateStyle: "medium", timeStyle: "short" })}`),
        !viewOnly && el("button", { class: "quiet danger", "aria-label": `${mine ? "刪除" : "退出"}「${m.title}」`, onclick: async () => {
          const ok = await confirmDialog(mine ? "刪除心智圖" : "退出心智圖",
            mine ? `「${m.title}」會從所有成員那裡永久刪除，無法復原。` : `你將無法再開啟「${m.title}」，除非再次受邀。`,
            mine ? "永久刪除" : "退出");
          if (!ok) return;
          try { await (mine ? store.deleteMap(m.id) : store.leaveMap(m.id)); }
          catch (e) { toast(`沒有完成：${e.message}`); }
        } }, mine ? "刪除" : "退出"));
    }));
  }, (e) => list.replaceChildren(el("p", { class: "muted" }, `無法載入：${e.message}`)));
}

async function join(code) {
  const current = store;
  try {
    const id = await store.join(code);
    // 換掉網址，按「上一頁」才不會又觸發加入
    if (store === current) { history.replaceState(null, "", `#/m/${id}`); route(); }
  } catch (e) {
    if (store !== current) return;
    toast(e.message);
    if (location.hash.startsWith("#/join/")) goHome();
  }
}

function route() {
  cleanup?.();
  cleanup = null;
  if (!store) return showLogin();
  const [, page, arg] = location.hash.split("/");
  if (page === "m" && /^[a-z0-9]+$/.test(arg || "")) cleanup = openEditor(root, store, arg, goHome);
  else if (page === "join" && arg) {
    root.replaceChildren(el("main", { class: "login" }, el("p", {}, "正在加入心智圖…")));
    join(arg);
  } else showHome();
}

async function start() {
  // 網址加上 ?demo 可在不碰正式資料的情況下試用
  const demo = !firebaseConfig.apiKey || new URLSearchParams(location.search).has("demo");
  const { createBackend } = await import(demo ? "./backend-demo.js" : "./backend-firebase.js");
  backend = await createBackend(firebaseConfig);
  document.getElementById("demo").hidden = !demo;
  addEventListener("hashchange", route);
  backend.onUser((user) => {
    cleanup?.();
    cleanup = null;
    store = user && createStore(backend, user);
    route();
  });
}

start().catch((e) => {
  root.replaceChildren(el("main", { class: "login" },
    el("h1", {}, "無法啟動"),
    el("p", {}, `請檢查網路連線與 js/firebase-config.js 的設定。（${e.message}）`)));
});
