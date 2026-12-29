// 心智圖的資料操作：建立、邀請、加入、成員、同步。
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // 不含易混淆的 0 O 1 I
const ID_CHARS = "abcdefghijklmnopqrstuvwxyz0123456789";

const random = (chars, n) => {
  // 256 可被 32 整除；ID 的些微偏差無妨
  const bytes = crypto.getRandomValues(new Uint8Array(n));
  return Array.from(bytes, (b) => chars[b % chars.length]).join("");
};
export const newId = (prefix) => prefix + random(ID_CHARS, 14);
const newCode = () => random(CODE_CHARS, 8);

export const isDenied = (e) => /permission.?denied/i.test(`${e?.code} ${e?.message}`);
export const cleanCode = (s) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");
export const showCode = (c) => `${c.slice(0, 4)}-${c.slice(4)}`;

export function createStore(backend, user) {
  const profile = () => {
    const p = { name: user.name.slice(0, 100) };
    if (user.photo && user.photo.length <= 1000) p.photo = user.photo;
    return p;
  };

  return {
    user,

    watchMaps(cb, onError) {
      let run = 0;
      return backend.listen(`userMaps/${user.uid}`, async (ids) => {
        const mine = ++run;
        try {
          const list = await Promise.all(Object.keys(ids || {}).map(async (id) => {
            try {
              const meta = await backend.get(`maps/${id}/meta`);
              return meta && { id, ...meta };
            } catch (e) {
              if (!isDenied(e)) throw e;
              // 圖已刪除，或自己已被移出
              backend.update({ [`userMaps/${user.uid}/${id}`]: null }).catch(() => {});
              return null;
            }
          }));
          if (mine === run) cb(list.filter(Boolean).sort((a, b) => b.updatedAt - a.updatedAt));
        } catch (e) { if (mine === run) onError(e); }
      }, onError);
    },

    async createMap() {
      const id = newId("m");
      const code = newCode();
      await backend.update({
        [`maps/${id}`]: {
          meta: { title: "未命名心智圖", owner: user.uid, updatedAt: backend.now() },
          invite: code,
          members: { [user.uid]: { role: "owner", ...profile() } },
          nodes: { root: { text: "中心主題", parent: "", order: 0 } },
        },
      });
      // 規則會檢查圖的擁有者，所以邀請碼要在圖建立之後才寫入
      await backend.update({
        [`invites/${code}`]: { mapId: id },
        [`userMaps/${user.uid}/${id}`]: backend.now(),
      });
      return id;
    },

    async join(input) {
      const code = cleanCode(input);
      if (!/^[A-Z2-9]{8}$/.test(code)) throw new Error("邀請碼是 8 個英數字，請再確認一次。");
      const mapId = await backend.get(`invites/${code}/mapId`);
      if (!mapId) throw new Error("找不到這個邀請碼，可能已經更換。請向對方索取新的邀請碼。");
      let member = true;
      try { await backend.get(`maps/${mapId}/meta`); }
      catch (e) { if (!isDenied(e)) throw e; member = false; }
      if (!member) {
        await backend.update({ [`maps/${mapId}/members/${user.uid}`]: { role: "editor", code, ...profile() } });
      }
      await backend.update({ [`userMaps/${user.uid}/${mapId}`]: backend.now() });
      return mapId;
    },

    async deleteMap(id) {
      const code = await backend.get(`maps/${id}/invite`);
      const paths = { [`maps/${id}`]: null, [`userMaps/${user.uid}/${id}`]: null };
      if (code) paths[`invites/${code}`] = null;
      await backend.update(paths);
    },

    leaveMap: (id) => backend.update({
      [`maps/${id}/members/${user.uid}`]: null,
      [`maps/${id}/presence/${user.uid}`]: null,
      [`userMaps/${user.uid}/${id}`]: null,
    }),

    // 更換邀請碼；給 removeUid 時一併移除該成員，讓對方無法用舊碼回來
    renewInvite(id, oldCode, removeUid) {
      const code = newCode();
      const paths = { [`maps/${id}/invite`]: code, [`invites/${code}`]: { mapId: id } };
      if (oldCode) paths[`invites/${oldCode}`] = null;
      if (removeUid) {
        paths[`maps/${id}/members/${removeUid}`] = null;
        paths[`maps/${id}/presence/${removeUid}`] = null;
      }
      return backend.update(paths);
    },

    openMap(id, { onMap, onGone, onStatus, onError }) {
      const base = `maps/${id}`;
      const tab = newId("t");
      const presencePath = `${base}/presence/${user.uid}/${tab}`;
      let presence = { node: "root", editing: false };
      let pending = 0, online = false, closed = false;

      const status = () => !closed && onStatus({ online, pending });
      const write = async (paths) => {
        pending++; status();
        try { await backend.update(paths); }
        catch (e) { if (!closed) onError(e); }
        finally { pending--; status(); }
      };
      const sendPresence = () => backend.update({ [presencePath]: presence }).catch(() => {});

      const stopMap = backend.listen(base,
        (map) => { if (!closed) map?.members?.[user.uid] ? onMap(map) : onGone(); },
        () => { if (!closed) onGone(); });
      const stopConn = backend.onConnected((ok) => {
        online = ok; status();
        if (ok) backend.removeOnDisconnect(presencePath).then(() => !closed && sendPresence(), () => {});
      });

      return {
        // patch 的鍵是「節點 id」、「節點 id/欄位」或「@設定名稱」
        patchNodes(patch) {
          const paths = { [`${base}/meta/updatedAt`]: backend.now() };
          for (const [k, v] of Object.entries(patch)) {
            paths[k[0] === "@" ? `${base}/settings/${k.slice(1)}` : `${base}/nodes/${k}`] = v;
          }
          return write(paths);
        },
        setTitle: (title) => write({
          [`${base}/meta/title`]: title.slice(0, 200),
          [`${base}/meta/updatedAt`]: backend.now(),
        }),
        setPresence(node, editing) {
          if (presence.node === node && presence.editing === editing) return;
          presence = { node, editing };
          if (online) sendPresence();
        },
        tab,
        hasPending: () => pending > 0,
        close() {
          if (closed) return;
          closed = true;
          stopMap(); stopConn();
          backend.cancelOnDisconnect(presencePath).catch(() => {});
          backend.update({ [presencePath]: null }).catch(() => {});
        },
      };
    },
  };
}
