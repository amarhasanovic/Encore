// Encore – sinhronizacija s bendom preko Firebase Firestore.
// Podaci: bands/{kodBenda}/songs/{id} i bands/{kodBenda}/setlists/{id}.
// Aplikacija radi i bez ovoga (lokalno); sync samo šalje i prima izmjene.
// Firestore čuva kopiju na uređaju, pa radi i offline: izmjene se pošalju kad se vrati internet.
import {
  initializeApp, getAuth, signInAnonymously, onAuthStateChanged,
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager,
  collection, doc, onSnapshot, writeBatch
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
const MODE_KEY = 'encore.bandMode'; // 'create' | 'join' dok prvo spajanje ne završi
const KINDS = ['songs', 'setlists'];
const App = window.EncoreApp;

let fb = null;            // { app, auth, fs }
let band = null;
let unsub = [];
let snap = { songs: new Map(), setlists: new Map() };   // zadnje stanje u bazi (kanonski JSON)
let loaded = { songs: false, setlists: false };
let ready = false, pendingDiff = false, diffTimer = null;
let status = { state: 'off', msg: '', lastServer: null, pending: false };
let boxEl = null;

/* ---------- pomoćne ---------- */
// Kanonski JSON (sortirani ključevi, bez undefined) – za poređenje lokalno vs baza.
function canon(o) {
  if (Array.isArray(o)) return '[' + o.map(canon).join(',') + ']';
  if (o && typeof o === 'object') {
    return '{' + Object.keys(o).filter(k => o[k] !== undefined && k !== 'id').sort()
      .map(k => JSON.stringify(k) + ':' + canon(o[k])).join(',') + '}';
  }
  return JSON.stringify(o === undefined ? null : o);
}
const clean = o => { const c = {}; for (const [k, v] of Object.entries(o)) if (v !== undefined && k !== 'id') c[k] = v; return c; };
const newCode = () => {
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789';
  const r = crypto.getRandomValues(new Uint8Array(10));
  return 'bend-' + [...r].map(x => abc[x % abc.length]).join('');
};
const normCode = c => String(c || '').trim().toLowerCase().replace(/\s+/g, '');
const inviteLink = code => location.origin + location.pathname + '?band=' + encodeURIComponent(code);

function setStatus(patch) {
  Object.assign(status, patch);
  drawDot(); if (boxEl && boxEl.isConnected) renderBox(boxEl);
}

function errorText(e) {
  const c = (e && e.code) || '';
  if (c.includes('operation-not-allowed') || c.includes('admin-restricted')) return 'Uključi Anonymous prijavu: Firebase konzola → Authentication → Sign-in method → Anonymous.';
  if (c.includes('permission-denied')) return 'Baza odbija pristup – provjeri pravila (Firestore → Rules).';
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
    fs = initializeFirestore(app, { ignoreUndefinedProperties: true }); // npr. privatni prozor bez IndexedDB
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

/* ---------- start / stop ---------- */
async function start(code, mode) {
  stop();
  band = code;
  localStorage.setItem(BAND_KEY, code);
  if (mode) localStorage.setItem(MODE_KEY, mode);
  snap = { songs: new Map(), setlists: new Map() };
  loaded = { songs: false, setlists: false };
  ready = false;
  setStatus({ state: 'connecting', msg: 'Povezujem…' });
  try { await whenSignedIn(); }
  catch (e) { setStatus({ state: 'error', msg: errorText(e) }); return; }
  if (band !== code) return; // u međuvremenu odspojeno
  const { fs } = fb;
  for (const kind of KINDS) {
    const col = collection(fs, 'bands', code, kind);
    unsub.push(onSnapshot(col, { includeMetadataChanges: true },
      s => onRemote(kind, s),
      e => setStatus({ state: 'error', msg: errorText(e) })));
  }
}

function stop() {
  unsub.forEach(u => { try { u(); } catch (e) { /* prazno */ } });
  unsub = []; ready = false; band = null;
}

/* ---------- primanje izmjena ---------- */
function onRemote(kind, s) {
  const db = App.db;
  const fromCache = s.metadata.fromCache;
  if (!fromCache) status.lastServer = new Date();
  status.pending = s.metadata.hasPendingWrites;

  if (!loaded[kind]) {
    // Prazan keš (npr. prvi put) nije pouzdan – čekaj odgovor servera.
    if (s.empty && fromCache) { setStatus({ state: navigator.onLine ? 'connecting' : 'offline' }); return; }
    const remote = new Map();
    s.forEach(d => remote.set(d.id, { id: d.id, ...d.data() }));
    snap[kind] = new Map([...remote].map(([id, o]) => [id, canon(o)]));
    const mode = localStorage.getItem(MODE_KEY);
    if (mode === 'join' && kind === 'songs' && remote.size === 0) {
      // Pogrešan kod – ne pravi slučajno novi bend
      stop(); localStorage.removeItem(BAND_KEY); localStorage.removeItem(MODE_KEY);
      setStatus({ state: 'off' }); App.toast('Bend s tim kodom ne postoji ili je prazan');
      return;
    }
    const local = db[kind] || [];
    let list;
    if (mode === 'create') {
      // Novi bend: sve lokalno ide gore (ako u bazi već nešto ima, to ostaje)
      const m = new Map(remote); local.forEach(o => { if (!m.has(o.id)) m.set(o.id, o); }); list = [...m.values()];
    } else if (mode === 'join') {
      list = mergeOnJoin(kind, local, remote);
    } else {
      list = [...remote.values()]; // baza je istina
    }
    db[kind] = kind === 'setlists' ? list.sort((a, b) => (b.created || 0) - (a.created || 0)) : list;
    loaded[kind] = true;
    App.saveLocal();
    if (loaded.songs && loaded.setlists) {
      ready = true;
      localStorage.removeItem(MODE_KEY);
      scheduleDiff(0);
    }
    App.refresh();
    setStatus({ state: 'ok' });
    return;
  }

  let changed = false;
  for (const ch of s.docChanges()) {
    if (ch.doc.metadata.hasPendingWrites) continue; // naš upis – već je lokalno
    const id = ch.doc.id;
    const arr = db[kind];
    const i = arr.findIndex(o => o.id === id);
    if (ch.type === 'removed') {
      snap[kind].delete(id);
      if (i >= 0) { arr.splice(i, 1); changed = true; }
      if (kind === 'songs') db.setlists.forEach(l => { const n = l.items.length; l.items = l.items.filter(it => it.s !== id); if (n !== l.items.length) changed = true; });
    } else {
      const o = { id, ...ch.doc.data() };
      snap[kind].set(id, canon(o));
      if (i >= 0) { if (canon(arr[i]) !== canon(o)) { arr[i] = o; changed = true; } }
      else { if (kind === 'setlists') arr.unshift(o); else arr.push(o); changed = true; }
    }
  }
  if (changed) { App.saveLocal(); App.refresh(); }
  setStatus({ state: fromCache && !navigator.onLine ? 'offline' : 'ok' });
}

// Pridruživanje postojećem bendu: baza je glavna, ali ne gubi ono što imaš samo ti.
function mergeOnJoin(kind, local, remote) {
  if (remote.size === 0) return local; // prazan bend – postaje tvoj
  const out = new Map(remote);
  for (const o of local) {
    if (out.has(o.id)) {
      if (kind === 'songs') {
        const r = out.get(o.id);
        if (o.tekst && !r.tekst) out.set(o.id, { ...r, tekst: o.tekst }); // tvoj tekst ide bendu
      }
    } else if (kind === 'setlists' || !/^s\d+$/.test(o.id)) {
      out.set(o.id, o); // tvoje setliste i pjesme koje si ti dodao
    } // pjesme iz početnog spiska kojih nema u bazi – bend ih je obrisao
  }
  return [...out.values()];
}

/* ---------- slanje izmjena (diff lokalno vs baza) ---------- */
function scheduleDiff(ms = 300) {
  if (!band) return;
  if (!ready) { pendingDiff = true; return; }
  clearTimeout(diffTimer);
  diffTimer = setTimeout(pushDiff, ms);
}

async function pushDiff() {
  if (!ready || !band || !fb) return;
  const db = App.db, ops = [];
  for (const kind of KINDS) {
    const localMap = new Map((db[kind] || []).map(o => [o.id, o]));
    for (const [id, o] of localMap) {
      const c = canon(o);
      if (snap[kind].get(id) !== c) { ops.push(['set', kind, id, clean(o)]); snap[kind].set(id, c); }
    }
    for (const id of [...snap[kind].keys()]) {
      if (!localMap.has(id)) { ops.push(['del', kind, id]); snap[kind].delete(id); }
    }
  }
  pendingDiff = false;
  if (!ops.length) return;
  setStatus({ pending: true });
  // Firestore batch: max 500 operacija
  for (let i = 0; i < ops.length; i += 450) {
    const b = writeBatch(fb.fs);
    for (const [op, kind, id, data] of ops.slice(i, i + 450)) {
      const ref = doc(fb.fs, 'bands', band, kind, id);
      if (op === 'set') b.set(ref, data); else b.delete(ref);
    }
    // Offline: commit se završi tek kad se vrati internet; lokalno je već upisano.
    b.commit().then(() => setStatus({ pending: false, lastServer: new Date(), state: 'ok' }))
      .catch(e => setStatus({ state: 'error', msg: errorText(e) }));
  }
}

window.addEventListener('encore:changed', () => scheduleDiff());
window.addEventListener('online', () => setStatus({ state: band ? 'connecting' : 'off' }));
window.addEventListener('offline', () => band && setStatus({ state: 'offline' }));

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

function renderBox(el) {
  boxEl = el;
  const esc = App.esc;
  if (!band) {
    el.innerHTML = `
      <p>Svi članovi benda vide iste pjesme, setliste i tekstove, i izmjene se pojave kod svih za par sekundi. Radi i bez interneta – izmjene se pošalju kad se veza vrati.</p>
      <div class="btnrow">
        <button class="btn primary" data-sync="create">Napravi bend</button>
        <button class="btn" data-sync="join">Pridruži se kodom</button>
      </div>
      <p style="margin-top:10px">„Napravi bend“ šalje podatke s ovog uređaja u zajedničku bazu i daje ti kod/link za ostale.</p>`;
  } else {
    el.innerHTML = `
      <p>Bend: <b class="code">${esc(band)}</b></p>
      <p>${statusLine()}</p>
      <div class="btnrow">
        <button class="btn primary" data-sync="share">Pozovi člana benda</button>
        <button class="btn" data-sync="copy">Kopiraj kod</button>
        <button class="btn danger" data-sync="leave">Odspoji ovaj uređaj</button>
      </div>
      <p style="margin-top:10px">Lične stvari ostaju samo na ovom uređaju: transpozicija, veličina slova na bini i „večeras svirano“.</p>`;
  }
  el.onclick = onBoxClick;
}

async function onBoxClick(e) {
  const a = e.target.closest('[data-sync]')?.dataset.sync; if (!a) return;
  if (a === 'create') {
    if (!navigator.onLine) return App.toast('Za pravljenje benda treba internet');
    if (!await App.confirmBox(`Napraviti zajednički repertoar? ${App.db.songs.length} pjesama i ${App.db.setlists.length} setlista s ovog uređaja ide u bazu.`, 'Napravi')) return;
    start(newCode(), 'create');
    App.toast('Bend napravljen – pošalji link ostalima');
  }
  if (a === 'join') {
    const code = normCode(await App.inputBox('Kod benda', '', 'Pridruži se'));
    if (code) joinBand(code);
  }
  if (a === 'share') {
    const url = inviteLink(band);
    const text = 'Encore – naš zajednički repertoar. Otvori link i pridruži se:';
    if (navigator.share) { try { await navigator.share({ title: 'Encore', text, url }); return; } catch (err) { if (err.name === 'AbortError') return; } }
    copy(url, 'Link za poziv kopiran');
  }
  if (a === 'copy') copy(band, 'Kod kopiran');
  if (a === 'leave') {
    if (!await App.confirmBox('Odspojiti ovaj uređaj od benda? Podaci ostaju na uređaju, ali se više ne sinhronizuju.', 'Odspoji', true)) return;
    stop(); localStorage.removeItem(BAND_KEY); localStorage.removeItem(MODE_KEY);
    setStatus({ state: 'off' }); App.toast('Odspojeno');
  }
}

function copy(t, msg) {
  (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject())
    .then(() => App.toast(msg)).catch(() => App.inputBox('Kopiraj ručno', t, 'OK'));
}

async function joinBand(code) {
  if (code.length < 10) return App.toast('Kod nije ispravan');
  if (!navigator.onLine) return App.toast('Za pridruživanje treba internet');
  if (band === code) return App.toast('Već si u tom bendu');
  start(code, 'join');
  App.toast('Pridružujem se bendu…');
}

/* ---------- pokretanje ---------- */
window.EncoreSync = { connected: () => !!band, renderBox, code: () => band };

(async () => {
  const params = new URLSearchParams(location.search);
  const invite = normCode(params.get('band'));
  if (invite) history.replaceState(null, '', location.pathname);
  const saved = localStorage.getItem(BAND_KEY);
  if (saved) start(saved, localStorage.getItem(MODE_KEY));
  drawDot();
  const vise = document.getElementById('syncBox'); if (vise) renderBox(vise);
  if (invite && invite !== saved) {
    // malo sačekaj da se app iscrta
    setTimeout(async () => {
      const msg = saved ? `Prebaciti se u bend ${invite}? Trenutno si u ${saved}.` : 'Pridružiti se zajedničkom repertoaru benda? Pjesme i setliste će se sinhronizovati s ostalima.';
      if (await App.confirmBox(msg, 'Pridruži se')) joinBand(invite);
    }, 600);
  }
})();
