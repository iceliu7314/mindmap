// 與 Firebase 溝通的最底層。介面與 backend-demo.js 相同。
const SDK = "https://www.gstatic.com/firebasejs/12.0.0";

export async function createBackend(config) {
  const [{ initializeApp }, A, D] = await Promise.all([
    import(`${SDK}/firebase-app.js`),
    import(`${SDK}/firebase-auth.js`),
    import(`${SDK}/firebase-database.js`),
  ]);
  const app = initializeApp(config);
  const auth = A.getAuth(app);
  auth.languageCode = "zh-TW";
  const db = D.getDatabase(app);

  return {
    demo: false,
    now: () => D.serverTimestamp(),
    onUser: (cb) =>
      A.onAuthStateChanged(auth, (u) =>
        cb(u && { uid: u.uid, name: u.displayName || "使用者", photo: u.photoURL || "" })),
    async signIn() {
      const provider = new A.GoogleAuthProvider();
      provider.setCustomParameters({ prompt: "select_account" });
      await A.signInWithPopup(auth, provider);
    },
    signOut: () => A.signOut(auth),
    get: async (path) => (await D.get(D.ref(db, path))).val(),
    update: (paths) => D.update(D.ref(db), paths),
    listen: (path, cb, onCancel) => D.onValue(D.ref(db, path), (s) => cb(s.val()), onCancel),
    onConnected: (cb) => D.onValue(D.ref(db, ".info/connected"), (s) => cb(s.val() === true)),
    removeOnDisconnect: (path) => D.onDisconnect(D.ref(db, path)).remove(),
    cancelOnDisconnect: (path) => D.onDisconnect(D.ref(db, path)).cancel(),
  };
}
