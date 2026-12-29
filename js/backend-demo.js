// 示範模式：用 localStorage 模擬資料庫，同一瀏覽器的不同分頁各是一位使用者。
const KEY = "mindmap-demo-db";
const USER = "mindmap-demo-user";
const NAMES = ["小安", "阿哲", "怡君", "Mia", "Leo", "佳穎"];

const read = () => JSON.parse(localStorage.getItem(KEY) || "{}");
const denied = () => Object.assign(new Error("Permission denied"), { code: "PERMISSION_DENIED" });

function getIn(obj, path) {
  return path.split("/").reduce((o, k) => (o == null ? null : o[k] ?? null), obj);
}

function setIn(obj, path, value) {
  const keys = path.split("/");
  const last = keys.pop();
  const trail = [];
  let o = obj;
  for (const k of keys) {
    if (o[k] == null || typeof o[k] !== "object") {
      if (value === null) return;
      o[k] = {};
    }
    trail.push([o, k]);
    o = o[k];
  }
  if (value !== null) { o[last] = value; return; }
  delete o[last];
  // 與 Firebase 一致：空物件不存在
  for (const [parent, k] of trail.reverse()) {
    if (Object.keys(parent[k]).length) break;
    delete parent[k];
  }
}

export async function createBackend() {
  let user = JSON.parse(sessionStorage.getItem(USER) || "null");
  const listeners = new Set();
  const userCbs = new Set();
  const onExit = new Set();

  const check = (db, path) => {
    const [top, id] = path.split("/");
    if (top === "maps" && !db.maps?.[id]?.members?.[user?.uid]) throw denied();
  };
  const fire = () => {
    const db = read();
    for (const l of [...listeners]) {
      if (!listeners.has(l)) continue;
      try { check(db, l.path); } catch (e) { listeners.delete(l); l.onCancel?.(e); continue; }
      const json = JSON.stringify(getIn(db, l.path));
      if (json !== l.last) { l.last = json; l.cb(JSON.parse(json)); }
    }
  };
  const write = (paths) => {
    const db = read();
    for (const [p, v] of Object.entries(paths)) {
      const m = p.match(/^(maps\/[^/]+\/nodes\/[^/]+)\/.+/);
      if (m && !getIn(db, m[1])) throw denied();
      setIn(db, p, v === null ? null : JSON.parse(JSON.stringify(v)));
    }
    localStorage.setItem(KEY, JSON.stringify(db));
    fire();
  };
  const setUser = (u) => {
    user = u;
    if (u) sessionStorage.setItem(USER, JSON.stringify(u));
    else sessionStorage.removeItem(USER);
    userCbs.forEach((cb) => cb(u));
  };

  addEventListener("storage", (e) => { if (e.key === KEY) fire(); });
  addEventListener("pagehide", () => {
    if (onExit.size) write(Object.fromEntries([...onExit].map((p) => [p, null])));
  });

  return {
    demo: true,
    now: () => Date.now(),
    onUser(cb) { userCbs.add(cb); queueMicrotask(() => cb(user)); return () => userCbs.delete(cb); },
    async signIn() {
      const uid = "demo" + Math.random().toString(36).slice(2, 10);
      setUser({ uid, name: NAMES[Math.floor(Math.random() * NAMES.length)], photo: "" });
    },
    async signOut() { setUser(null); },
    async get(path) { const db = read(); check(db, path); return getIn(db, path); },
    async update(paths) { write(paths); },
    listen(path, cb, onCancel) {
      const l = { path, cb, onCancel, last: undefined };
      listeners.add(l);
      queueMicrotask(fire);
      return () => listeners.delete(l);
    },
    onConnected(cb) { queueMicrotask(() => cb(true)); return () => {}; },
    async removeOnDisconnect(path) { onExit.add(path); },
    async cancelOnDisconnect(path) { onExit.delete(path); },
  };
}
