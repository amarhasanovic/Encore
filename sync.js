// Encore – zajednički repertoar benda preko Firebase Firestore.
//
// Brisanje pjesama: samo vođa (ostali ih mogu dodavati i mijenjati).
// Struktura u bazi:
//   bands/{kod}                 { owner: uid, created }
//   bands/{kod}/members/{uid}   { role: 'owner'|'editor'|'viewer', name, invite?, joined }
//   bands/{kod}/invites/{token} { role, created, by }       – pozivni linkovi
//   bands/{kod}/devices/{token} { role, name, by, expires } – jednokratni link za drugi uređaj istog člana
//     (npr. iPhone: aplikacija na početnom ekranu ne dijeli memoriju sa Safarijem)
//   bands/{kod}/songs/{id}      – pjesme
//   bands/{kod}/setlists/{id}   – setliste
// Ko smije šta provjerava baza (firestore.rules), ne aplikacija:
//   pristup ima samo član; član postaješ samo preko važećeg pozivnog linka;
//   'viewer' samo gleda, 'editor' mijenja repertoar, 'owner' još i upravlja članovima i linkovima.
// Prijava je anonimna i automatska (svaki uređaj = jedan član). Firestore čuva kopiju na uređaju,
// pa sve radi i offline; izmjene se pošalju kad se vrati internet.
import {
  initializeApp, getAuth, signInAnonymously, onAuthStateChanged,
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager,
  collection, doc, setDoc, getDoc, getDocs, updateDoc, deleteDoc, onSnapshot, writeBatch
} from './vendor/firebase.js';

const firebaseConfig = {
  apiKey: 'AIzaSyDT5wGHwFrgWKG1ecbbU4-c4AEzyh-ARjs',
  authDomain: 'encore-5cf4f.firebaseapp.com',
  projectId: 'encore-5cf4f',
  storageBucket: 'encore-5cf4f.firebasestorage.app',
  messagingSenderId: '239116698608',
  appId: '1:239116698608:web:afbd45947e917c69c91335'
};

const BAND_KEY = 'encore.band';
const PENDING_KEY = 'encore.pending'; // {mode:'create'|'join', invite, name} dok ulazak u bend ne završi
const NAME_KEY = 'encore.name';
const DEVICE_TTL = 24 * 3600 * 1000; // link za drugi uređaj važi 24 h i samo jednom
const KINDS = ['songs', 'setlists'];
const ROLE_LABEL = { owner: 'Vođa', editor: 'Uređuje', viewer: 'Samo gleda' };
const App = window.EncoreApp;

let fb = null;            // { app, auth, fs }
let band = null, uid = null, role = null;
let members = new Map();  // uid -> { name, role }
let unsub = [];
let snap = { songs: new Map(), setlists: new Map() };       // stanje u bazi (kanonski JSON)
let remoteObj = { songs: new Map(), setlists: new Map() };  // stanje u bazi (objekti) – za vraćanje kod "samo gleda"
let loaded = { songs: false, setlists: false, members: false };
let ready = false, diffTimer = null, merging = null;
let status = { state: 'off', msg: '', lastServer: null, pending: false };
let boxEl = null;

/* ---------- pomoćne ---------- */
function canon(o) {
  if (Array.isArray(o)) return '[' + o.map(canon).join(',') + ']';
  if (o && typeof o === 'object') {
    return '{' + Object.keys(o).filter(k => o[k] !== undefined && k !== 'id').sort()
      .map(k => JSON.stringify(k) + ':' + canon(o[k])).join(',') + '}';
  }
  return JSON.stringify(o === undefined ? null : o);
}
const clean = o => { const c = {}; for (const [k, v] of Object.entries(o)) if (v !== undefined && k !== 'id') c[k] = v; return c; };
const rand = n => {
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789';
  return [...crypto.getRandomValues(new Uint8Array(n))].map(x => abc[x % abc.length]).join('');
};
const normCode = c => String(c || '').trim().toLowerCase().replace(/\s+/g, '');
const inviteLink = (code, token, key = 'inv') => `${location.origin}${location.pathname}?band=${encodeURIComponent(code)}&${key}=${encodeURIComponent(token)}`;
// Iz linka (ili samo upita) izvuci kod benda i pozivnicu / link za drugi uređaj.
function parseLink(str) {
  const t = String(str || '').trim();
  let q = t.includes('?') ? t.slice(t.indexOf('?') + 1) : t;
  q = q.split('#')[0];
  const p = new URLSearchParams(q);
  return { band: normCode(p.get('band')), inv: (p.get('inv') || '').trim(), dev: (p.get('dev') || '').trim() };
}
const canEdit = () => role === 'owner' || role === 'editor';
const getPending = () => { try { return JSON.parse(localStorage.getItem(PENDING_KEY) || 'null'); } catch (e) { return null; } };
const ref = (...p) => doc(fb.fs, 'bands', band, ...p);

function setStatus(patch) {
  Object.assign(status, patch);
  drawDot(); if (boxEl && boxEl.isConnected) renderBox(boxEl);
}

function errorText(e) {
  const c = (e && e.code) || '';
  if (c.includes('operation-not-allowed') || c.includes('admin-restricted')) return 'Uključi Anonymous prijavu: Firebase konzola → Authentication → Sign-in method → Anonymous.';
  if (c.includes('permission-denied')) return 'Nemaš pristup ovom bendu. Traži novi pozivni link od vođe benda.';
  if (c.includes('not-found') || c.includes('failed-precondition')) return 'Firestore baza nije napravljena – Firebase konzola → Firestore Database → Create database.';
  if (c.includes('network') || c.includes('unavailable')) return 'Nema interneta – pokušaću ponovo kad se veza vrati.';
  return (e && e.message) || String(e);
}

/* ---------- Firebase ---------- */
function initFirebase() {
  if (fb) return fb;
  const app = initializeApp(firebaseConfig);
  const auth = getAuth(app);
  let fs;
  try {
    fs = initializeFirestore(app, {
      ignoreUndefinedProperties: true,
      localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() })
    });
  } catch (e) {
    fs = initializeFirestore(app, { ignoreUndefinedProperties: true });
  }
  fb = { app, auth, fs };
  return fb;
}

function whenSignedIn() {
  const { auth } = initFirebase();
  return new Promise((resolve, reject) => {
    const off = onAuthStateChanged(auth, async user => {
      if (user) { off(); resolve(user); return; }
      try { const cred = await signInAnonymously(auth); off(); resolve(cred.user); }
      catch (e) {
        if (!navigator.onLine || String(e.code).includes('network')) {
          setStatus({ state: 'offline', msg: 'Čekam internet za prvu prijavu…' });
          window.addEventListener('online', () => signInAnonymously(auth).catch(() => {}), { once: true });
        } else { off(); reject(e); }
      }
    });
  });
}

/* ---------- ulazak u bend ---------- */
// Pravi bend (vođa) ili ulazi preko pozivnog linka. Ponavlja se pri sljedećem pokretanju ako nije završeno.
async function becomeMember(p) {
  const meRef = ref('members', uid);
  // Već član (npr. ponovo otvoren isti link)? Ne-član dobija "permission-denied" pa idemo dalje.
  try { const me = await getDoc(meRef); if (me.exists()) return me.data().role; } catch (e) { /* nije član */ }
  if (p.mode === 'create') {
    await setDoc(ref(), { owner: uid, created: Date.now() });
    await setDoc(meRef, { role: 'owner', name: p.name || '', joined: Date.now() });
    return 'owner';
  }
  if (p.device) {
    // Isti član na drugom uređaju: uloga i ime iz linka, a link se pri ulasku briše (jednokratan).
    const dv = await getDoc(ref('devices', p.device));
    if (!dv.exists() || dv.data().expires < Date.now()) { const e = new Error('Link za drugi uređaj je već iskorišten ili je istekao. Napravi novi.'); e.code = 'bad-invite'; throw e; }
    const d = dv.data();
    const b = writeBatch(fb.fs);
    b.set(meRef, { role: d.role, name: d.name || p.name || '', device: p.device, joined: Date.now() });
    b.delete(ref('devices', p.device));
    await b.commit();
    if (d.name) localStorage.setItem(NAME_KEY, d.name);
    return d.role;
  }
  const inv = await getDoc(ref('invites', p.invite));
  if (!inv.exists()) { const e = new Error('Pozivni link nije važeći ili je poništen.'); e.code = 'bad-invite'; throw e; }
  const r = inv.data().role;
  await setDoc(meRef, { role: r, name: p.name || '', invite: p.invite, joined: Date.now() });
  return r;
}

async function start(code, pending) {
  stop();
  band = code;
  localStorage.setItem(BAND_KEY, code);
  if (pending) localStorage.setItem(PENDING_KEY, JSON.stringify(pending));
  pending = pending || getPending();
  snap = { songs: new Map(), setlists: new Map() };
  remoteObj = { songs: new Map(), setlists: new Map() };
  loaded = { songs: false, setlists: false, members: false };
  ready = false; role = null; members = new Map();
  merging = pending ? pending.mode : null;
  setStatus({ state: 'connecting', msg: '' });
  try {
    uid = (await whenSignedIn()).uid;
    if (band !== code) return;
    if (pending) {
      if (!navigator.onLine) { setStatus({ state: 'offline' }); window.addEventListener('online', () => start(code), { once: true }); return; }
      role = await becomeMember(pending);
    }
  } catch (e) {
    if (pending && !String(e.code).includes('network') && !String(e.code).includes('unavailable')) {
      // Pravljenje/ulazak nije uspio – ne ostavljaj uređaj "zaglavljen" s tim kodom.
      const msg = e.code === 'bad-invite' ? e.message
        : String(e.code).includes('permission-denied') && pending.mode === 'create'
          ? 'Baza je odbila pravljenje benda. Provjeri da su u Firebaseu objavljena nova pravila (Firestore Database → Rules → zalijepi firestore.rules → Publish), pa pokušaj ponovo.'
          : errorText(e);
      leaveLocal(); setStatus({ msg }); App.toast(pending.mode === 'create' ? 'Bend nije napravljen' : msg);
      return;
    }
    setStatus({ state: 'error', msg: errorText(e) }); return;
  }
  if (band !== code) return;
  const { fs } = fb;
  unsub.push(onSnapshot(collection(fs, 'bands', code, 'members'), { includeMetadataChanges: false },
    s => onMembers(s), e => onListenError(e)));
  for (const kind of KINDS) {
    unsub.push(onSnapshot(collection(fs, 'bands', code, kind), { includeMetadataChanges: true },
      s => onRemote(kind, s), e => onListenError(e)));
  }
}

function stop() {
  unsub.forEach(u => { try { u(); } catch (e) { /* prazno */ } });
  unsub = []; ready = false; band = null; role = null; members = new Map();
  document.body.classList.remove('readonly', 'nodelete');
}
function leaveLocal() {
  stop(); localStorage.removeItem(BAND_KEY); localStorage.removeItem(PENDING_KEY);
  setStatus({ state: 'off', msg: '' });
}
// Uređaj zaglavljen u bendu kojem nema pristup (npr. starija verzija): očisti bez pitanja o članstvu.
function onListenError(e) {
  if (String(e.code).includes('permission-denied') && loaded.members) {
    // Bio je član, a sada baza odbija – vođa ga je uklonio
    leaveLocal(); App.toast('Više nisi član ovog benda'); return;
  }
  if (String(e.code).includes('permission-denied') && !getPending()) {
    // Uklonjen iz benda ili bend napravljen prije zaštite
    setStatus({ state: 'error', msg: 'Nemaš (više) pristup ovom bendu. Odspoji uređaj i traži novi pozivni link od vođe benda.' });
  } else setStatus({ state: 'error', msg: errorText(e) });
}

/* ---------- članovi ---------- */
function onMembers(s) {
  members = new Map();
  s.forEach(d => members.set(d.id, d.data()));
  const me = members.get(uid);
  if (!me) {
    if (loaded.members || !s.metadata.fromCache) {
      leaveLocal(); App.toast('Više nisi član ovog benda'); return;
    }
    return;
  }
  loaded.members = true;
  const was = role; role = me.role;
  document.body.classList.toggle('readonly', role === 'viewer');
  document.body.classList.toggle('nodelete', role !== 'owner');
  if (was && was !== role) App.toast('Tvoja uloga u bendu: ' + ROLE_LABEL[role]);
  if (was !== role) App.refresh();
  setStatus({});
}

/* ---------- primanje izmjena ---------- */
function onRemote(kind, s) {
  const db = App.db;
  const fromCache = s.metadata.fromCache;
  if (!fromCache) status.lastServer = new Date();
  status.pending = s.metadata.hasPendingWrites;

  if (!loaded[kind]) {
    if (s.empty && fromCache) { setStatus({ state: navigator.onLine ? 'connecting' : 'offline' }); return; }
    const remote = new Map();
    s.forEach(d => remote.set(d.id, { id: d.id, ...d.data() }));
    remoteObj[kind] = new Map([...remote].map(([id, o]) => [id, structuredClone(o)]));
    snap[kind] = new Map([...remote].map(([id, o]) => [id, canon(o)]));
    const local = db[kind] || [];
    let list;
    if (merging === 'create') {
      const m = new Map(remote); local.forEach(o => { if (!m.has(o.id)) m.set(o.id, o); }); list = [...m.values()];
    } else if (merging === 'join' && canEdit()) {
      list = mergeOnJoin(kind, local, remote);
    } else {
      list = [...remote.values()]; // baza je istina
    }
    db[kind] = kind === 'setlists' ? list.sort((a, b) => (b.created || 0) - (a.created || 0)) : list;
    loaded[kind] = true;
    App.saveLocal();
    if (loaded.songs && loaded.setlists) {
      ready = true; merging = null;
      localStorage.removeItem(PENDING_KEY);
      scheduleDiff(0);
    }
    App.refresh();
    setStatus({ state: 'ok' });
    return;
  }

  let changed = false;
  for (const ch of s.docChanges()) {
    const id = ch.doc.id;
    if (ch.type === 'removed') { snap[kind].delete(id); remoteObj[kind].delete(id); }
    else { const o = { id, ...ch.doc.data() }; snap[kind].set(id, canon(o)); remoteObj[kind].set(id, structuredClone(o)); }
    if (ch.doc.metadata.hasPendingWrites) continue; // naš upis – već je lokalno
    const arr = db[kind];
    const i = arr.findIndex(o => o.id === id);
    if (ch.type === 'removed') {
      if (i >= 0) { arr.splice(i, 1); changed = true; }
      if (kind === 'songs') db.setlists.forEach(l => { const n = l.items.length; l.items = l.items.filter(it => it.s !== id); if (n !== l.items.length) changed = true; });
    } else {
      const o = { id, ...ch.doc.data() };
      if (i >= 0) { if (canon(arr[i]) !== canon(o)) { arr[i] = o; changed = true; } }
      else { if (kind === 'setlists') arr.unshift(o); else arr.push(o); changed = true; }
    }
  }
  if (changed) { App.saveLocal(); App.refresh(); }
  setStatus({ state: fromCache && !navigator.onLine ? 'offline' : 'ok' });
}

// Ulazak u postojeći bend: baza je glavna, ali ne gubi ono što imaš samo ti.
function mergeOnJoin(kind, local, remote) {
  if (remote.size === 0) return local;
  const out = new Map(remote);
  for (const o of local) {
    if (out.has(o.id)) {
      if (kind === 'songs') {
        const r = out.get(o.id);
        if (o.tekst && !r.tekst) out.set(o.id, { ...r, tekst: o.tekst });
      }
    } else if (kind === 'setlists' || !/^s\d+$/.test(o.id)) {
      out.set(o.id, o);
    }
  }
  return [...out.values()];
}

/* ---------- slanje izmjena ---------- */
function scheduleDiff(ms = 300) {
  if (!band || !ready) return;
  clearTimeout(diffTimer);
  diffTimer = setTimeout(pushDiff, ms);
}

// "Samo gleda": lokalne izmjene se vraćaju na stanje iz baze.
function revertLocal() {
  const db = App.db;
  db.songs = [...remoteObj.songs.values()].map(o => structuredClone(o));
  db.setlists = [...remoteObj.setlists.values()].map(o => structuredClone(o)).sort((a, b) => (b.created || 0) - (a.created || 0));
  App.saveLocal(); App.refresh();
  App.toast('Imaš samo pregled – izmjene nisu dozvoljene');
}

async function pushDiff() {
  if (!ready || !band || !fb) return;
  if (!role) { clearTimeout(diffTimer); diffTimer = setTimeout(pushDiff, 500); return; } // uloga još nije stigla
  const db = App.db; let ops = [];
  for (const kind of KINDS) {
    const localMap = new Map((db[kind] || []).map(o => [o.id, o]));
    for (const [id, o] of localMap) if (snap[kind].get(id) !== canon(o)) ops.push(['set', kind, id, o]);
    for (const id of snap[kind].keys()) if (!localMap.has(id)) ops.push(['del', kind, id]);
  }
  if (!ops.length) return;
  if (!canEdit()) { revertLocal(); return; }
  if (role !== 'owner') {
    // Brisanje pjesama je samo za vođu – vrati obrisane pjesme
    const blocked = ops.filter(([op, kind]) => op === 'del' && kind === 'songs');
    if (blocked.length) {
      blocked.forEach(([, , id]) => { const o = remoteObj.songs.get(id); if (o) db.songs.push(structuredClone(o)); });
      ops = ops.filter(o => !blocked.includes(o));
      App.saveLocal(); App.refresh();
      App.toast('Samo vođa benda može brisati pjesme');
      if (!ops.length) return;
    }
  }
  for (const [op, kind, id, o] of ops) {
    if (op === 'set') { snap[kind].set(id, canon(o)); remoteObj[kind].set(id, structuredClone(o)); }
    else { snap[kind].delete(id); remoteObj[kind].delete(id); }
  }
  setStatus({ pending: true });
  for (let i = 0; i < ops.length; i += 450) {
    const b = writeBatch(fb.fs);
    for (const [op, kind, id, o] of ops.slice(i, i + 450)) {
      const r = doc(fb.fs, 'bands', band, kind, id);
      if (op === 'set') b.set(r, clean(o)); else b.delete(r);
    }
    b.commit().then(() => setStatus({ pending: false, lastServer: new Date(), state: 'ok' }))
      .catch(e => setStatus({ state: 'error', msg: errorText(e) }));
  }
}

window.addEventListener('encore:changed', () => scheduleDiff());
window.addEventListener('online', () => setStatus({ state: band ? 'connecting' : 'off' }));
window.addEventListener('offline', () => band && setStatus({ state: 'offline' }));

/* ---------- pozivni linkovi i članovi (vođa) ---------- */
async function createInvite(r) {
  const token = rand(20);
  await setDoc(ref('invites', token), { role: r, created: Date.now(), by: uid });
  return inviteLink(band, token);
}
async function createDeviceLink() {
  const token = rand(20);
  const me = members.get(uid) || {};
  await setDoc(ref('devices', token), { role, name: me.name || '', by: uid, expires: Date.now() + DEVICE_TTL });
  return inviteLink(band, token, 'dev');
}
async function revokeInvites() {
  const all = await getDocs(collection(fb.fs, 'bands', band, 'invites'));
  await Promise.all(all.docs.map(d => deleteDoc(d.ref)));
  return all.size;
}

/* ---------- UI ---------- */
function drawDot() {
  let d = document.getElementById('syncDot');
  if (!d) {
    d = document.createElement('span'); d.id = 'syncDot'; d.className = 'syncdot';
    d.addEventListener('click', () => document.querySelector('.tabbar [data-tab="vise"]')?.click());
    document.querySelector('.titlewrap')?.appendChild(d);
  }
  if (!band) { d.className = 'syncdot hidden'; return; }
  const st = status.state === 'error' ? 'err' : (status.state === 'ok' && !status.pending && navigator.onLine) ? 'ok' : 'wait';
  d.className = 'syncdot ' + st;
  d.title = st === 'ok' ? 'Sinhronizovano s bendom' : st === 'err' ? 'Greška u sinhronizaciji' : 'Čeka sinhronizaciju';
}

function statusLine() {
  const t = status.lastServer ? status.lastServer.toLocaleTimeString('bs', { hour: '2-digit', minute: '2-digit' }) : null;
  if (status.state === 'error') return `<span class="sync-err">⚠ ${App.esc(status.msg)}</span>`;
  if (!navigator.onLine || status.state === 'offline') return '<span class="sync-wait">● Offline – izmjene se čuvaju i šalju kad bude interneta.</span>';
  if (status.state === 'connecting') return '<span class="sync-wait">● Povezujem…</span>';
  if (status.pending) return '<span class="sync-wait">● Šaljem izmjene…</span>';
  return `<span class="sync-ok">✓ Sinhronizovano${t ? ' · ' + t : ''}</span>`;
}

function memberList() {
  const esc = App.esc;
  const owner = role === 'owner';
  const rows = [...members.entries()]
    .sort((a, b) => ['owner', 'editor', 'viewer'].indexOf(a[1].role) - ['owner', 'editor', 'viewer'].indexOf(b[1].role) || String(a[1].name).localeCompare(b[1].name))
    .map(([id, m]) => {
      const me = id === uid;
      const ctl = owner && !me
        ? `<select data-role="${esc(id)}">${['viewer', 'editor', 'owner'].map(r => `<option value="${r}" ${m.role === r ? 'selected' : ''}>${ROLE_LABEL[r]}</option>`).join('')}</select>
           <button class="btn small danger" data-remove="${esc(id)}" aria-label="Ukloni">✕</button>`
        : `<span class="tag">${ROLE_LABEL[m.role] || m.role}</span>`;
      return `<li class="member"><span class="mname">${esc(m.name || 'Bez imena')}${me ? ' <small>(ovaj uređaj)</small>' : ''}</span>${ctl}</li>`;
    }).join('');
  return `<ul class="members">${rows}</ul>`;
}

function renderBox(el) {
  boxEl = el;
  const esc = App.esc;
  if (!band) {
    el.innerHTML = `
      <p>Svi članovi benda vide iste pjesme, setliste i tekstove, i izmjene se pojave kod svih za par sekundi. Radi i bez interneta.</p>
      <p>U bend se ulazi samo preko pozivnog linka koji pošalje vođa benda. Vođa bira ko smije uređivati, a ko samo gledati.</p>
      ${status.msg ? `<p class="sync-err">⚠ ${esc(status.msg)}</p>` : ''}
      <div class="btnrow">
        <button class="btn primary" data-sync="create">Napravi bend</button>
        <button class="btn" data-sync="paste">Imam link</button>
      </div>
      <p style="margin-top:10px">Dobio si link? Otvori ga, ili ga kopiraj i ovdje dodirni „Imam link“ (npr. u aplikaciji na početnom ekranu).</p>`;
  } else {
    const owner = role === 'owner';
    el.innerHTML = `
      <p>Bend: <b class="code">${esc(band)}</b>${role ? ` · tvoja uloga: <b>${ROLE_LABEL[role]}</b>` : ''}</p>
      <p>${statusLine()}</p>
      ${owner ? `
        <div class="label-s">Pozovi u bend (link šalješ npr. Viberom):</div>
        <div class="btnrow">
          <button class="btn primary" data-sync="inv-editor">Link za uređivanje</button>
          <button class="btn" data-sync="inv-viewer">Link samo za gledanje</button>
        </div>` : ''}
      ${role ? `
        <div class="label-s">Isti si član i na drugom uređaju ili u aplikaciji s početnog ekrana:</div>
        <div class="btnrow"><button class="btn" data-sync="device">Link za moj drugi uređaj</button></div>` : ''}
      ${members.size ? `<div class="label-s">Članovi (${members.size}):</div>${memberList()}` : ''}
      <div class="btnrow" style="margin-top:12px">
        ${owner ? '<button class="btn" data-sync="revoke">Poništi sve pozivne linkove</button>' : ''}
        <button class="btn danger" data-sync="leave">${owner || !role ? 'Odspoji ovaj uređaj' : 'Napusti bend'}</button>
      </div>
      <p style="margin-top:10px">Lične stvari ostaju samo na ovom uređaju: transpozicija, veličina slova na bini i „večeras svirano“.</p>`;
  }
  el.onclick = onBoxClick;
  el.onchange = onBoxChange;
}

async function askName() {
  const n = await App.inputBox('Tvoje ime (vide ga ostali u bendu)', localStorage.getItem(NAME_KEY) || '', 'Dalje');
  if (n) localStorage.setItem(NAME_KEY, n);
  return n;
}

async function onBoxClick(e) {
  const t = e.target;
  const rm = t.closest('[data-remove]');
  if (rm) {
    const m = members.get(rm.dataset.remove);
    if (!await App.confirmBox(`Ukloniti ${m && m.name ? m.name : 'člana'} iz benda? Gubi pristup odmah.`, 'Ukloni', true)) return;
    try { await deleteDoc(ref('members', rm.dataset.remove)); App.toast('Član uklonjen'); } catch (err) { App.toast(errorText(err)); }
    return;
  }
  const a = t.closest('[data-sync]')?.dataset.sync; if (!a) return;
  if (a === 'create') {
    status.msg = '';
    if (!navigator.onLine) return App.toast('Za pravljenje benda treba internet');
    if (!await App.confirmBox(`Napraviti zajednički repertoar? ${App.db.songs.length} pjesama i ${App.db.setlists.length} setlista s ovog uređaja ide u bazu, a ti postaješ vođa benda.`, 'Napravi')) return;
    const name = await askName(); if (name === null) return;
    start('bend-' + rand(12), { mode: 'create', name });
    App.toast('Bend napravljen – pozovi ostale');
  }
  if (a === 'inv-editor' || a === 'inv-viewer') {
    if (!navigator.onLine) return App.toast('Za pozivni link treba internet');
    try {
      const r = a === 'inv-editor' ? 'editor' : 'viewer';
      const url = await createInvite(r);
      const text = r === 'editor' ? 'Encore – naš repertoar. Otvori link da uđeš u bend (možeš uređivati):' : 'Encore – naš repertoar. Otvori link da uđeš u bend (samo pregled):';
      if (navigator.share) { try { await navigator.share({ title: 'Encore', text, url }); return; } catch (err) { if (err.name === 'AbortError') return; } }
      copy(url, 'Pozivni link kopiran');
    } catch (err) { App.toast(errorText(err)); }
  }
  if (a === 'device') {
    if (!navigator.onLine) return App.toast('Za link treba internet');
    try {
      const url = await createDeviceLink();
      await App.inputBox('Kopiraj link i otvori ga na drugom uređaju (ili u aplikaciji s početnog ekrana: Više → Imam link). Važi 24 h, samo jednom.', url, 'OK');
      copy(url, 'Link kopiran');
    } catch (err) { App.toast(errorText(err)); }
  }
  if (a === 'paste') {
    const txt = await App.inputBox('Zalijepi pozivni link', '', 'Dalje'); if (!txt) return;
    const l = parseLink(txt);
    if (!l.band || (!l.inv && !l.dev)) return App.toast('To nije pozivni link');
    confirmJoin(l.band, l, null);
  }
  if (a === 'revoke') {
    if (!await App.confirmBox('Poništiti sve poslane pozivne linkove? Ko je već u bendu ostaje, ali niko novi ne može ući preko starih linkova.', 'Poništi', true)) return;
    try { const n = await revokeInvites(); App.toast(`Poništeno linkova: ${n}`); } catch (err) { App.toast(errorText(err)); }
  }
  if (a === 'leave') {
    const owner = role === 'owner';
    if (!role) { leaveLocal(); App.toast('Odspojeno'); return; } // nije ni ušao u bend
    const msg = owner
      ? 'Odspojiti ovaj uređaj? Ostaješ vođa, ali za povratak na ovaj uređaj ti treba link (napravi ga s drugog uređaja ili prije odspajanja: „Link za moj drugi uređaj“). Podaci ostaju na uređaju.'
      : 'Napustiti bend? Podaci ostaju na ovom uređaju, ali se više ne sinhronizuju. Za povratak ti treba novi pozivni link.';
    if (!await App.confirmBox(msg, owner ? 'Odspoji' : 'Napusti', true)) return;
    if (!owner && uid) { try { await deleteDoc(ref('members', uid)); } catch (err) { /* offline – svejedno odspoji */ } }
    leaveLocal(); App.toast(owner ? 'Odspojeno' : 'Napustio si bend');
  }
}

async function onBoxChange(e) {
  const s = e.target.closest('[data-role]'); if (!s) return;
  try { await updateDoc(ref('members', s.dataset.role), { role: s.value }); App.toast('Uloga promijenjena'); }
  catch (err) { App.toast(errorText(err)); }
}

function copy(t, msg) {
  (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject())
    .then(() => App.toast(msg)).catch(() => App.inputBox('Kopiraj ručno', t, 'OK'));
}

async function joinFromLink(code, l) {
  if (!navigator.onLine) return App.toast('Za ulazak u bend treba internet');
  if (l.dev) {
    // Isti član – ime dolazi iz linka
    start(code, { mode: 'join', device: l.dev, name: localStorage.getItem(NAME_KEY) || '' });
  } else {
    const name = await askName(); if (name === null) return;
    start(code, { mode: 'join', invite: l.inv, name });
  }
  App.toast('Ulazim u bend…');
}

async function confirmJoin(code, l, saved) {
  const msg = saved ? `Prebaciti se u drugi bend? Trenutno si u ${saved}.`
    : l.dev ? 'Povezati ovaj uređaj s tvojim članstvom u bendu?'
      : 'Ući u zajednički repertoar benda? Pjesme, setliste i tekstovi će se sinhronizovati s ostalima.';
  if (await App.confirmBox(msg, 'Uđi u bend')) joinFromLink(code, l);
}

/* ---------- pokretanje ---------- */
window.EncoreSync = { connected: () => !!band, renderBox, code: () => band, canEdit: () => !band || canEdit() };

(async () => {
  const link = parseLink(location.search);
  const invBand = link.band;
  if (invBand) history.replaceState(null, '', location.pathname);
  const saved = localStorage.getItem(BAND_KEY);
  if (saved) start(saved);
  drawDot();
  const vise = document.getElementById('syncBox'); if (vise) renderBox(vise);
  if (invBand) {
    setTimeout(async () => {
      if (!link.inv && !link.dev) { App.toast('Ovaj link nema pozivnicu – traži novi link od vođe benda'); return; }
      if (invBand === saved) { App.toast('Već si u ovom bendu'); return; }
      confirmJoin(invBand, link, saved);
    }, 600);
  }
})();
