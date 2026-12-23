// Data layer. Two versions with the same methods:
//   demo     - everything in this browser (localStorage), sample people and jobs
//   firebase - real logins (Firebase Auth) and shared live data (Firestore)
// The app only talks to the object returned by createStore().

import { sampleUsers, sampleProjects, DEMO_PASSWORD } from './sample.js';
import { jobNumber } from './rules.js';

const clone = (x) => JSON.parse(JSON.stringify(x));

export async function createStore(firebaseConfig) {
  return firebaseConfig ? firebaseStore(firebaseConfig) : localStore();
}

function checkSignUp(name, email, pw) {
  if (!(name || '').trim()) return 'Type your full name.';
  if (!/^\S+@\S+\.\S+$/.test(email || '')) return 'Type a valid email.';
  if ((pw || '').length < 6) return 'Use a password of at least 6 characters.';
  return null;
}

async function sha(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ---------------------------------------------------------------- demo

export async function localStore({ storage = globalThis.localStorage, session = globalThis.sessionStorage, now = () => Date.now() } = {}) {
  const KEY = 'fremont-tasks-demo-v1';
  const SKEY = 'fremont-tasks-user';
  const listeners = new Set();
  let db;

  async function seed() {
    const hash = await sha(DEMO_PASSWORD);
    return {
      users: sampleUsers.map((u) => ({ ...u, pw: hash })),
      projects: sampleProjects(now()),
      counter: 146,
    };
  }

  function read() {
    try {
      const raw = storage.getItem(KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }
  function write() {
    try {
      storage.setItem(KEY, JSON.stringify(db));
    } catch { /* private mode: keep working in memory */ }
  }
  const emit = () => listeners.forEach((f) => f());

  db = read();
  if (!db) {
    db = await seed();
    write();
  }

  if (globalThis.addEventListener) {
    globalThis.addEventListener('storage', (e) => {
      if (e.key !== KEY) return;
      const fresh = read();
      if (fresh) {
        db = fresh;
        emit();
      }
    });
  }

  const myId = () => {
    try { return session.getItem(SKEY); } catch { return null; }
  };
  const setMe = (id) => {
    try { id ? session.setItem(SKEY, id) : session.removeItem(SKEY); } catch { /* ignore */ }
  };
  const strip = (u) => {
    if (!u) return null;
    const { pw, ...rest } = u;
    return rest;
  };

  return {
    mode: 'demo',
    onChange(f) { listeners.add(f); return () => listeners.delete(f); },
    ready: Promise.resolve(),
    me() { return strip(db.users.find((u) => u.id === myId())); },
    users() { return db.users.map(strip); },
    projects() { return db.projects; },
    demoUsers() { return db.users.filter((u) => u.status === 'active').map(strip); },

    async signIn(email, pw) {
      const u = db.users.find((x) => x.email.toLowerCase() === (email || '').trim().toLowerCase());
      if (!u || u.pw !== (await sha(pw || ''))) return 'Wrong email or password.';
      if (u.status === 'disabled') return 'This account has been switched off. Ask the admin.';
      setMe(u.id); emit(); return null;
    },
    async quickSignIn(id) {
      setMe(id); emit(); return null;
    },
    async signUp(name, email, pw) {
      const bad = checkSignUp(name, email, pw);
      if (bad) return bad;
      db = read() || db;
      if (db.users.some((x) => x.email.toLowerCase() === email.trim().toLowerCase())) return 'That email already has an account.';
      const u = { id: 'u-' + Math.random().toString(36).slice(2, 9), name: name.trim(), email: email.trim(), role: 'pending', status: 'pending', pw: await sha(pw), createdAt: now() };
      db.users.push(u);
      write(); setMe(u.id); emit(); return null;
    },
    async signOut() { setMe(null); emit(); },

    async createProject(build) {
      db = read() || db;
      const res = build(jobNumber(db.counter + 1));
      if (res.error) return { error: res.error };
      db.counter += 1;
      const p = { ...res.project, id: 'p' + Date.now().toString(36) };
      db.projects.unshift(p);
      write(); emit();
      return { id: p.id };
    },
    async mutate(id, fn) {
      db = read() || db;
      const at = db.projects.findIndex((p) => p.id === id);
      if (at < 0) return 'That project no longer exists.';
      const p = clone(db.projects[at]);
      const err = fn(p);
      if (err) return err;
      db.projects[at] = p;
      write(); emit(); return null;
    },
    async updateUser(id, patch) {
      db = read() || db;
      const u = db.users.find((x) => x.id === id);
      if (!u) return 'That person no longer exists.';
      Object.assign(u, patch);
      write(); emit(); return null;
    },
    async resetDemo() {
      db = await seed(); write(); setMe(null); emit();
    },
  };
}

// ------------------------------------------------------------ firebase

const FB = 'https://www.gstatic.com/firebasejs/10.12.2/';

class UserError extends Error {}

const AUTH_ERRORS = {
  'auth/invalid-credential': 'Wrong email or password.',
  'auth/wrong-password': 'Wrong email or password.',
  'auth/user-not-found': 'Wrong email or password.',
  'auth/invalid-email': 'Type a valid email.',
  'auth/email-already-in-use': 'That email already has an account.',
  'auth/weak-password': 'Use a password of at least 6 characters.',
  'auth/too-many-requests': 'Too many tries. Wait a few minutes and try again.',
  'auth/network-request-failed': 'No connection. Check the internet and try again.',
};
const authMsg = (e) => AUTH_ERRORS[e && e.code] || 'Something went wrong. Try again.';

async function firebaseStore(config) {
  const [{ initializeApp }, A, F] = await Promise.all([
    import(FB + 'firebase-app.js'),
    import(FB + 'firebase-auth.js'),
    import(FB + 'firebase-firestore.js'),
  ]);
  const app = initializeApp(config);
  const auth = A.getAuth(app);
  const fs = F.getFirestore(app);
  const listeners = new Set();
  const emit = () => listeners.forEach((f) => f());

  let me = null;
  let users = [];
  let projects = [];
  let stopMe = null;
  let stopLists = [];
  let readyDone;
  const ready = new Promise((r) => (readyDone = r));

  const stopAll = () => {
    if (stopMe) stopMe();
    stopMe = null;
    stopLists.forEach((f) => f());
    stopLists = [];
  };

  const listen = () => {
    if (stopLists.length) return;
    stopLists.push(F.onSnapshot(F.collection(fs, 'users'), (snap) => {
      users = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      emit();
    }));
    stopLists.push(F.onSnapshot(F.collection(fs, 'projects'), (snap) => {
      projects = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
        .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      emit();
    }));
  };

  A.onAuthStateChanged(auth, (u) => {
    stopAll();
    if (!u) {
      me = null; users = []; projects = [];
      readyDone(); emit();
      return;
    }
    stopMe = F.onSnapshot(F.doc(fs, 'users', u.uid), (snap) => {
      me = snap.exists() ? { id: u.uid, ...snap.data() } : { id: u.uid, email: u.email, name: u.email, role: 'pending', status: 'pending' };
      if (me.status === 'active') listen();
      else { stopLists.forEach((f) => f()); stopLists = []; users = [me]; projects = []; }
      readyDone(); emit();
    }, () => { readyDone(); emit(); });
  });

  return {
    mode: 'firebase',
    ready,
    onChange(f) { listeners.add(f); return () => listeners.delete(f); },
    me() { return me; },
    users() { return users; },
    projects() { return projects; },
    demoUsers() { return []; },

    async signIn(email, pw) {
      try { await A.signInWithEmailAndPassword(auth, (email || '').trim(), pw || ''); return null; } catch (e) { return authMsg(e); }
    },
    async signUp(name, email, pw) {
      const bad = checkSignUp(name, email, pw);
      if (bad) return bad;
      try {
        const cred = await A.createUserWithEmailAndPassword(auth, email.trim(), pw);
        await F.setDoc(F.doc(fs, 'users', cred.user.uid), { name: name.trim(), email: email.trim(), role: 'pending', status: 'pending', createdAt: Date.now() });
        return null;
      } catch (e) { return authMsg(e); }
    },
    async signOut() { await A.signOut(auth); },

    async createProject(build) {
      try {
        const ref = F.doc(F.collection(fs, 'projects'));
        await F.runTransaction(fs, async (tx) => {
          const cref = F.doc(fs, 'meta', 'counter');
          const c = await tx.get(cref);
          const n = (c.exists() ? c.data().n : 0) + 1;
          const res = build(jobNumber(n));
          if (res.error) throw new UserError(res.error);
          tx.set(cref, { n });
          tx.set(ref, res.project);
        });
        return { id: ref.id };
      } catch (e) {
        return { error: e instanceof UserError ? e.message : 'Could not save. Check your connection and that your account can create projects.' };
      }
    },
    async mutate(id, fn) {
      try {
        await F.runTransaction(fs, async (tx) => {
          const ref = F.doc(fs, 'projects', id);
          const snap = await tx.get(ref);
          if (!snap.exists()) throw new UserError('That project no longer exists.');
          const p = clone(snap.data());
          const err = fn(p);
          if (err) throw new UserError(err);
          tx.set(ref, p);
        });
        return null;
      } catch (e) {
        return e instanceof UserError ? e.message : 'Could not save. Check your connection and try again.';
      }
    },
    async updateUser(id, patch) {
      try { await F.updateDoc(F.doc(fs, 'users', id), patch); return null; } catch { return 'Could not save. Only the admin can change people.'; }
    },
    async resetDemo() {},
  };
}
