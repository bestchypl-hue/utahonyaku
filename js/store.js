// Data layer — ใช้ได้ 2 แบบ: local (localStorage) และ firebase (Firestore + Google Auth)
import { firebaseConfig, OWNER_UID } from './config.js';

const FB = 'https://www.gstatic.com/firebasejs/10.12.2';

export async function createStore() {
  // ?local ในลิงก์ = ใช้โหมดทดลอง (เก็บในเบราว์เซอร์) ไว้ลองดีไซน์โดยไม่แตะฐานข้อมูลจริง
  const forceLocal = new URLSearchParams(location.search).has('local');
  if (!forceLocal && firebaseConfig && firebaseConfig.apiKey) {
    try { return await createFirebaseStore(); }
    catch (e) { console.error('Firebase init failed, fallback to local', e); }
  }
  return createLocalStore();
}

const strip = (o) => JSON.parse(JSON.stringify(o)); // ตัด undefined ออก (Firestore ไม่รับ)

/* ───────────── LOCAL (โหมดทดลอง) ───────────── */
function createLocalStore() {
  const K = { songs: 'utayaku:songs', cmts: 'utayaku:comments', guest: 'utayaku:guest' };
  const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const save = (k, v) => localStorage.setItem(k, JSON.stringify(v));
  let songs = load(K.songs, {});
  let comments = load(K.cmts, {});
  let guest = load(K.guest, false);
  const me = { uid: 'local-owner', name: '自分', photo: '' };
  const songSubs = new Set(), authSubs = new Set(), cSubs = new Map();
  const user = () => (guest ? null : me);
  const emitSongs = () => songSubs.forEach((f) => f(Object.values(songs).map(strip)));
  const emitC = (sid) => (cSubs.get(sid) || new Set()).forEach((f) => f(strip(comments[sid] || [])));
  const emitAuth = () => authSubs.forEach((f) => f(user()));

  // sync ข้ามแท็บ
  window.addEventListener('storage', (e) => {
    if (e.key === K.songs) { songs = load(K.songs, {}); emitSongs(); }
    if (e.key === K.cmts) { comments = load(K.cmts, {}); [...cSubs.keys()].forEach(emitC); }
  });

  return {
    mode: 'local',
    get user() { return user(); },
    get isOwner() { return !guest; },
    onAuth(cb) { authSubs.add(cb); cb(user()); return () => authSubs.delete(cb); },
    async signIn() { guest = false; save(K.guest, false); emitAuth(); },
    async signOut() { guest = true; save(K.guest, true); emitAuth(); },
    watchSongs(cb) { songSubs.add(cb); cb(Object.values(songs).map(strip)); return () => songSubs.delete(cb); },
    async saveSong(s) { songs[s.id] = strip(s); save(K.songs, songs); emitSongs(); },
    async deleteSong(id) { delete songs[id]; delete comments[id]; save(K.songs, songs); save(K.cmts, comments); emitSongs(); },
    watchComments(sid, cb) {
      if (!cSubs.has(sid)) cSubs.set(sid, new Set());
      cSubs.get(sid).add(cb);
      cb(strip(comments[sid] || []));
      return () => cSubs.get(sid)?.delete(cb);
    },
    async addComment(sid, c) {
      (comments[sid] ||= []).push({ ...c, id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6) });
      save(K.cmts, comments); emitC(sid);
    },
    async deleteComment(sid, cid) {
      comments[sid] = (comments[sid] || []).filter((c) => c.id !== cid);
      save(K.cmts, comments); emitC(sid);
    },
  };
}

/* ───────────── FIREBASE ───────────── */
async function createFirebaseStore() {
  const [{ initializeApp }, fs, au] = await Promise.all([
    import(`${FB}/firebase-app.js`),
    import(`${FB}/firebase-firestore.js`),
    import(`${FB}/firebase-auth.js`),
  ]);
  const app = initializeApp(firebaseConfig);
  const db = fs.getFirestore(app);
  const auth = au.getAuth(app);
  let user = null;
  let authKnown = false;
  const authSubs = new Set();
  au.onAuthStateChanged(auth, (u) => {
    authKnown = true;
    user = u ? { uid: u.uid, name: u.displayName || 'ユーザー', photo: u.photoURL || '' } : null;
    authSubs.forEach((f) => f(user));
  });

  return {
    mode: 'firebase',
    get user() { return user; },
    get authKnown() { return authKnown; },
    get isOwner() { return !!user && !!OWNER_UID && user.uid === OWNER_UID; },
    onAuth(cb) { authSubs.add(cb); if (authKnown) cb(user); return () => authSubs.delete(cb); },
    signIn: () => au.signInWithPopup(auth, new au.GoogleAuthProvider()),
    signOut: () => au.signOut(auth),
    watchSongs(cb) {
      return fs.onSnapshot(
        fs.collection(db, 'songs'),
        (snap) => cb(snap.docs.map((d) => ({ ...d.data(), id: d.id }))),
        (err) => { console.error('songs', err); window.dispatchEvent(new CustomEvent('utayaku:dberr', { detail: err })); cb([]); },
      );
    },
    saveSong: (s) => fs.setDoc(fs.doc(db, 'songs', s.id), strip(s)),
    async deleteSong(id) {
      const cs = await fs.getDocs(fs.collection(db, 'songs', id, 'comments'));
      await Promise.all(cs.docs.map((d) => fs.deleteDoc(d.ref)));
      await fs.deleteDoc(fs.doc(db, 'songs', id));
    },
    watchComments(sid, cb) {
      return fs.onSnapshot(
        fs.query(fs.collection(db, 'songs', sid, 'comments'), fs.orderBy('createdAt')),
        (snap) => cb(snap.docs.map((d) => ({ ...d.data(), id: d.id }))),
        (err) => console.error('comments', err),
      );
    },
    addComment: (sid, c) => fs.addDoc(fs.collection(db, 'songs', sid, 'comments'), strip(c)),
    deleteComment: (sid, cid) => fs.deleteDoc(fs.doc(db, 'songs', sid, 'comments', cid)),
  };
}
