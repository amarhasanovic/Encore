'use strict';
/* Repertoar – PWA za repertoar i setliste benda.
   Svi podaci se čuvaju lokalno na uređaju (localStorage). Backup: Više → Izvezi. */

const KEY = 'repertoar.v1';
const UI_KEY = 'repertoar.ui';
const ZANROVI = ['Zabavna', 'Urbano (pop-folk)', 'Narodno', 'Kafana / starogradske / sevdah'];
const TEMPA = ['Brza', 'Srednja', 'Spora'];
const VOKALI = ['Muški', 'Ženski', 'Duet', 'Oboje'];

let db = { version: 1, songs: [], setlists: [] };
let ui = { tab: 'pjesme', q: '', f: { zanr: '', tempo: '', vokal: '', lista: '', ton: '', tekst: '' }, sort: 'naslov', setlistId: null, editMode: false };

const $ = s => document.querySelector(s);
const view = $('#view');

/* ---------- pomoćne ---------- */
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = s => String(s ?? '').toLowerCase().replace(/đ/g, 'dj').normalize('NFD').replace(/[̀-ͯ]/g, '');
const collator = new Intl.Collator('bs', { sensitivity: 'base', numeric: true });
const pjesama = n => { const d = n % 10, h = n % 100; return `${n} ${d === 1 && h !== 11 ? 'pjesma' : (d >= 2 && d <= 4 && (h < 12 || h > 14)) ? 'pjesme' : 'pjesama'}`; };
const pjesmuAcc = n => pjesama(n).replace(/pjesma$/, 'pjesmu');
const uid = p => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const songById = id => db.songs.find(s => s.id === id);
const setlistById = id => db.setlists.find(l => l.id === id);

function saveLocal() {
  try { localStorage.setItem(KEY, JSON.stringify(db)); }
  catch (e) { toast('Greška pri snimanju: ' + e.message); }
}
// Snimi lokalno i javi sinhronizaciji (sync.js) da pošalje izmjene bendu.
function save() {
  saveLocal();
  window.dispatchEvent(new Event('encore:changed'));
}
const bandConnected = () => !!(window.EncoreSync && window.EncoreSync.connected());

/* Lične postavke po pjesmi (ne dijele se s bendom): transpozicija */
const TRANSP_KEY = 'repertoar.transp';
let transpMap = {};
try { transpMap = JSON.parse(localStorage.getItem(TRANSP_KEY) || '{}'); } catch (e) { transpMap = {}; }
const getTransp = id => transpMap[id] || 0;
function setTransp(id, n) {
  if (n) transpMap[id] = n; else delete transpMap[id];
  try { localStorage.setItem(TRANSP_KEY, JSON.stringify(transpMap)); } catch (e) { /* nije bitno */ }
}
function saveUi() {
  try { localStorage.setItem(UI_KEY, JSON.stringify({ tab: ui.tab, setlistId: ui.setlistId, f: ui.f, sort: ui.sort, fontSize: ui.fontSize })); } catch (e) { /* nije bitno */ }
}

let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.add('hidden'), 2200);
}

/* ---------- modal ---------- */
const modal = $('#modal'), sheet = $('#sheet');
let modalOnClose = null;
function openModal(html, onClose) {
  sheet.onclick = null; sheet.onchange = null;
  sheet.innerHTML = html; modal.classList.remove('hidden'); sheet.scrollTop = 0; modalOnClose = onClose || null;
}
function closeModal() {
  modal.classList.add('hidden'); sheet.innerHTML = ''; sheet.onclick = null; sheet.onchange = null;
  const cb = modalOnClose; modalOnClose = null; if (cb) cb();
}
modal.addEventListener('click', e => { if (e.target === modal) closeModal(); });

function confirmBox(text, okLabel = 'U redu', danger = false) {
  return new Promise(resolve => {
    let answered = false;
    openModal(`<h2>${esc(text)}</h2>
      <div class="btnrow"><button class="btn ${danger ? 'danger' : 'primary'}" data-ok>${esc(okLabel)}</button>
      <button class="btn" data-cancel>Odustani</button></div>`, () => { if (!answered) resolve(false); });
    sheet.querySelector('[data-ok]').onclick = () => { answered = true; closeModal(); resolve(true); };
    sheet.querySelector('[data-cancel]').onclick = () => { answered = true; closeModal(); resolve(false); };
  });
}

function inputBox(title, value = '', okLabel = 'Snimi') {
  return new Promise(resolve => {
    let answered = false;
    openModal(`<h2>${esc(title)}</h2>
      <form class="form" style="margin-top:12px"><input name="v" value="${esc(value)}" autocomplete="off">
      <div class="btnrow"><button class="btn primary">${esc(okLabel)}</button><button type="button" class="btn" data-cancel>Odustani</button></div></form>`,
      () => { if (!answered) resolve(null); });
    const form = sheet.querySelector('form'), inp = form.v;
    setTimeout(() => { inp.focus(); inp.select(); }, 50);
    form.onsubmit = e => { e.preventDefault(); answered = true; const v = inp.value.trim(); closeModal(); resolve(v || null); };
    sheet.querySelector('[data-cancel]').onclick = () => { answered = true; closeModal(); resolve(null); };
  });
}

/* ---------- učitavanje ---------- */
async function loadSeed() {
  const res = await fetch('data/songs.json', { cache: 'no-cache' });
  if (!res.ok) throw new Error('Ne mogu učitati početni spisak');
  return res.json();
}

async function init() {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved) db = JSON.parse(saved);
  } catch (e) { /* prazno */ }
  if (!db.songs || !db.songs.length) {
    try { db = { version: 1, songs: await loadSeed(), setlists: db.setlists || [] }; save(); }
    catch (e) { view.innerHTML = `<div class="empty"><p>${esc(e.message)}</p></div>`; }
  }
  try { Object.assign(ui, JSON.parse(localStorage.getItem(UI_KEY) || '{}')); } catch (e) { /* prazno */ }
  ui.f = Object.assign({ zanr: '', tempo: '', vokal: '', lista: '', ton: '', tekst: '' }, ui.f);
  if (db.songs) {
    let moved = false;
    db.songs.forEach(x => { if ('transp' in x) { if (x.transp) setTransp(x.id, x.transp); delete x.transp; moved = true; } });
    if (moved) saveLocal();
  }
  if (db.songs && mergeArtistVariants()) save();
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  render();
}

/* ---------- navigacija ---------- */
document.querySelectorAll('.tabbar button').forEach(b => b.addEventListener('click', () => {
  if (ui.tab === b.dataset.tab && b.dataset.tab === 'setliste') ui.setlistId = null;
  if (ui.tab !== b.dataset.tab) { selectMode = false; selected.clear(); }
  ui.tab = b.dataset.tab; ui.editMode = false; render(); view.scrollTop = 0;
}));
$('#back').addEventListener('click', () => { ui.setlistId = null; ui.editMode = false; selectMode = false; selected.clear(); render(); });

function setHeader(title, actionsHtml = '', back = false) {
  $('#title').textContent = title;
  $('#topActions').innerHTML = actionsHtml;
  $('#back').classList.toggle('hidden', !back);
}

// Osvježi prikaz poslije izmjena koje su stigle od benda, bez gubljenja fokusa u pretrazi.
function refreshFromRemote() {
  if (drag) return setTimeout(refreshFromRemote, 400);
  if (ui.tab === 'pjesme' && $('#songlist')) { renderSongList(); return; }
  if (ui.tab === 'setliste' && ui.setlistId && !setlistById(ui.setlistId)) ui.setlistId = null;
  render();
}

function render() {
  document.querySelectorAll('.tabbar button').forEach(b => b.classList.toggle('active', b.dataset.tab === ui.tab));
  if (ui.tab === 'pjesme') renderPjesme();
  else if (ui.tab === 'setliste') ui.setlistId && setlistById(ui.setlistId) ? renderSetlist() : renderSetliste();
  else renderVise();
  renderBulkBar();
  saveUi();
}

/* ---------- IZVOĐAČI: lista za izbor + zaštita od duplikata ---------- */
// Ključ za poređenje: bez razlike č/ć/c, š/s, ž/z, đ/dj/d, velika/mala slova, razmaci i interpunkcija.
const artistKey = a => norm(a).replace(/dj/g, 'd').replace(/[^a-z0-9]+/g, ' ').trim();
const diacriticCount = a => (String(a).match(/[čćšžđČĆŠŽĐ]/g) || []).length;
const cleanName = a => String(a || '').replace(/\s+/g, ' ').trim();

// Ista osoba pod različitim imenima (ključ = artistKey). Dopunjavaj po potrebi.
const ARTIST_ALIASES = {
  'dzej': 'Džej Ramadanovski',
  'dzej ramadanovski ili nedeljko bajic baja': 'Džej Ramadanovski',
  'nedeljko bajic baja': 'Nedjeljko Bajić Baja',
  'dado': 'Dado Polumenta'
};
const aliasOf = a => ARTIST_ALIASES[artistKey(a)] || a;

function artistStats() {
  const m = new Map();
  for (const s of db.songs) if (s.izvodjac) m.set(s.izvodjac, (m.get(s.izvodjac) || 0) + 1);
  return m;
}
// Od više pisanja istog imena bira ono s kvačicama (pa ono koje ima više pjesama).
function bestVariant(variants, counts) {
  return [...variants].sort((a, b) => diacriticCount(b) - diacriticCount(a) || (counts.get(b) || 0) - (counts.get(a) || 0) || a.localeCompare(b))[0];
}
// Vraća ime kako treba upisati; ako je novo pisanje "bolje" (ima kvačice), ispravlja i postojeće pjesme.
function canonicalArtist(name) {
  const v = aliasOf(cleanName(name)); if (!v) return '';
  const k = artistKey(v), counts = artistStats();
  const same = [...counts.keys()].filter(a => artistKey(a) === k);
  if (!same.length) return v;
  const best = bestVariant([...same, v], counts);
  if (same.some(a => a !== best)) db.songs.forEach(s => { if (s.izvodjac && artistKey(s.izvodjac) === k) s.izvodjac = best; });
  return best;
}
// Spaja već postojeće duplikate (npr. "Mirkovic" i "Mirković"). Vraća broj ispravljenih pjesama.
function mergeArtistVariants() {
  let aliased = 0;
  db.songs.forEach(s => { if (s.izvodjac) { const a = aliasOf(cleanName(s.izvodjac)); if (a !== s.izvodjac) { s.izvodjac = a; aliased++; } } });
  const counts = artistStats(), groups = new Map();
  for (const a of counts.keys()) { const k = artistKey(a); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(a); }
  let fixed = 0;
  for (const vars of groups.values()) {
    if (vars.length < 2) continue;
    const best = bestVariant(vars, counts);
    db.songs.forEach(s => { if (vars.includes(s.izvodjac) && s.izvodjac !== best) { s.izvodjac = best; fixed++; } });
  }
  db.songs.forEach(s => { const c = cleanName(s.izvodjac); if (c !== (s.izvodjac || '')) { s.izvodjac = c; fixed++; } });
  return fixed + aliased;
}

// Padajuća lista izvođača ispod polja. Traži bez obzira na kvačice ("mirkovic" nađe "Mirković").
function attachArtistPicker(input) {
  const box = document.createElement('div'); box.className = 'ac-list hidden';
  const hint = document.createElement('div'); hint.className = 'ac-hint hidden';
  input.insertAdjacentElement('afterend', box); box.insertAdjacentElement('afterend', hint);
  const counts = artistStats();
  const all = [...counts.keys()].sort(collator.compare);
  const show = () => {
    const q = artistKey(input.value);
    const words = q.split(' ').filter(Boolean);
    let list = all.filter(a => { const k = artistKey(a); return words.every(w => k.split(' ').some(p => p.startsWith(w)) || k.includes(w)); });
    if (words.length) list.sort((a, b) => (artistKey(b).startsWith(q) - artistKey(a).startsWith(q)) || counts.get(b) - counts.get(a));
    const exact = all.find(a => artistKey(a) === q && q);
    hint.classList.toggle('hidden', !(exact && exact !== cleanName(input.value)));
    if (exact) hint.innerHTML = `Već postoji kao <b>${esc(exact)}</b> – biće upisano tako.`;
    list = list.filter(a => a !== cleanName(input.value)).slice(0, 8);
    box.innerHTML = list.map(a => `<div class="ac-item" data-v="${esc(a)}"><span>${esc(a)}</span><small>${counts.get(a)}</small></div>`).join('');
    box.classList.toggle('hidden', !list.length || document.activeElement !== input);
  };
  input.addEventListener('input', show);
  input.addEventListener('focus', show);
  input.addEventListener('blur', () => setTimeout(() => box.classList.add('hidden'), 150));
  box.addEventListener('pointerdown', e => e.preventDefault()); // da polje ne izgubi fokus prije izbora
  box.addEventListener('click', e => {
    const it = e.target.closest('.ac-item'); if (!it) return;
    input.value = it.dataset.v; box.classList.add('hidden'); hint.classList.add('hidden');
    input.dispatchEvent(new Event('change'));
  });
}

/* ---------- PJESME ---------- */
function allListe() {
  const set = new Set(); db.songs.forEach(s => (s.liste || []).forEach(l => set.add(l)));
  return [...set].sort(collator.compare);
}
function allTonaliteti() {
  const set = new Set(); db.songs.forEach(s => s.tonalitet && set.add(s.tonalitet));
  return [...set].sort(collator.compare);
}

function filteredSongs() {
  const q = norm(ui.q).trim(), f = ui.f;
  const words = q ? q.split(/\s+/) : [];
  let list = db.songs.filter(s => {
    if (f.zanr && s.zanr !== f.zanr) return false;
    if (f.tempo && s.tempo !== f.tempo) return false;
    if (f.vokal && s.vokal !== f.vokal) return false;
    if (f.ton && s.tonalitet !== f.ton) return false;
    if (f.lista && !(s.liste || []).includes(f.lista)) return false;
    if (f.tekst === 'da' && !s.tekst) return false;
    if (f.tekst === 'ne' && s.tekst) return false;
    if (words.length) {
      const hay = norm([s.naslov, s.izvodjac, s.ritam, s.napomena, s.tonalitet].join(' '));
      return words.every(w => hay.includes(w));
    }
    return true;
  });
  const key = ui.sort === 'izvodjac' ? 'izvodjac' : 'naslov';
  list.sort((a, b) => collator.compare(a[key] || '', b[key] || '') || collator.compare(a.naslov, b.naslov));
  return list;
}

function songMeta(s) {
  return `${s.tekst ? '<span class="badge txt" title="Ima tekst">♫</span>' : ''}
    ${s.tonalitet ? `<span class="badge">${esc(s.tonalitet)}</span>` : ''}
    ${s.bpm ? `<span class="badge">${s.bpm}</span>` : ''}
    ${s.tempo ? `<span class="dot ${esc(s.tempo)}" title="${esc(s.tempo)}"></span>` : ''}`;
}

function selectHtml(name, label, options, value) {
  return `<select data-filter="${name}" class="${value ? 'on' : ''}">
    <option value="">${esc(label)}</option>
    ${options.map(o => `<option value="${esc(o)}" ${o === value ? 'selected' : ''}>${esc(o)}</option>`).join('')}
  </select>`;
}

/* Grupni odabir (bulk) */
const selected = new Set();
let selectMode = false;

function setSelectMode(on) {
  selectMode = on; if (!on) selected.clear();
  render();
}

// Pjesme u otvorenoj setlisti (bez pauza i obrisanih), redom i bez duplikata.
function setlistSongs(l) { return [...new Set(l.items.filter(i => i.s && songById(i.s)).map(i => i.s))]; }

function renderBulkBar() {
  const bar = $('#bulkbar');
  const l = ui.tab === 'setliste' && ui.setlistId && setlistById(ui.setlistId);
  bar.classList.toggle('hidden', !(selectMode && (ui.tab === 'pjesme' || l)));
  if (!selectMode) return;
  const n = selected.size;
  if (l) {
    const ids = setlistSongs(l);
    const allOn = ids.length > 0 && ids.every(id => selected.has(id));
    bar.innerHTML = `
      <div class="bulk-info"><b>${n}</b> odabrano
        <button class="linkbtn" data-bulk="all">${allOn ? 'Poništi sve' : `Odaberi sve (${ids.length})`}</button></div>
      <div class="btnrow">
        <button class="btn small primary" data-bulk="edit" ${n ? '' : 'disabled'}>Uredi</button>
        <button class="btn small" data-bulk="stage" ${n ? '' : 'disabled'}>▶ Bina</button>
        <button class="btn small" data-bulk="setlist" ${n ? '' : 'disabled'}>+ U setlistu</button>
        <button class="btn small danger" data-bulk="remove" ${n ? '' : 'disabled'}>Ukloni iz setliste</button>
      </div>`;
    return;
  }
  const visible = filteredSongs();
  const allOn = visible.length > 0 && visible.every(s => selected.has(s.id));
  bar.innerHTML = `
    <div class="bulk-info"><b>${n}</b> odabrano
      <button class="linkbtn" data-bulk="all">${allOn ? 'Poništi prikazane' : `Odaberi prikazane (${visible.length})`}</button></div>
    <div class="btnrow">
      <button class="btn small primary" data-bulk="edit" ${n ? '' : 'disabled'}>Uredi</button>
      <button class="btn small" data-bulk="setlist" ${n ? '' : 'disabled'}>+ U setlistu</button>
      <button class="btn small danger" data-bulk="delete" ${n ? '' : 'disabled'}>Obriši</button>
    </div>`;
}

$('#bulkbar').addEventListener('click', async e => {
  const b = e.target.closest('[data-bulk]'); if (!b || b.disabled) return;
  const act = b.dataset.bulk;
  const l = ui.tab === 'setliste' && ui.setlistId && setlistById(ui.setlistId);
  if (l) {
    if (act === 'all') {
      const ids = setlistSongs(l), allOn = ids.every(id => selected.has(id));
      ids.forEach(id => allOn ? selected.delete(id) : selected.add(id));
      return render();
    }
    if (act === 'stage') return openStage(l.items.filter(i => i.s && selected.has(i.s)), 0);
    if (act === 'remove') {
      const n = selected.size;
      if (!await confirmBox(`Ukloniti ${pjesmuAcc(n)} iz setliste „${l.naziv}“? Pjesme ostaju u repertoaru.`, 'Ukloni', true)) return;
      l.items = l.items.filter(i => !selected.has(i.s));
      save(); setSelectMode(false); toast(`Uklonjeno iz setliste: ${n}`); return;
    }
  }
  if (act === 'all') {
    const visible = filteredSongs();
    const allOn = visible.every(s => selected.has(s.id));
    visible.forEach(s => allOn ? selected.delete(s.id) : selected.add(s.id));
    renderSongList(); return;
  }
  if (act === 'edit') return bulkEdit();
  if (act === 'setlist') return chooseSetlist([...selected]);
  if (act === 'delete') {
    const n = selected.size;
    if (!await confirmBox(`Obrisati ${pjesmuAcc(n)}? Brišu se i iz setlista.`, 'Obriši', true)) return;
    db.songs = db.songs.filter(s => !selected.has(s.id));
    db.setlists.forEach(l => l.items = l.items.filter(it => !selected.has(it.s)));
    save(); setSelectMode(false); toast(`Obrisano: ${n}`);
  }
});

function bulkEdit() {
  const ids = [...selected];
  const keep = 'bez promjene';
  const opt = arr => `<option value="">${keep}</option>` + arr.map(o => `<option>${esc(o)}</option>`).join('') + `<option value="__clear">(obriši vrijednost)</option>`;
  const liste = allListe();
  openModal(`
    <div class="sheet-head"><div><h2>Uredi ${pjesmuAcc(ids.length)}</h2><div class="sub">Mijenja se samo ono što popuniš. Prazno = bez promjene.</div></div>
      <button class="btn icon" data-close aria-label="Zatvori">✕</button></div>
    <form class="form">
      <div class="two">
        <label>Žanr<select name="zanr">${opt(ZANROVI)}</select></label>
        <label>Tempo<select name="tempo">${opt(TEMPA)}</select></label>
      </div>
      <div class="two">
        <label>Vokal<select name="vokal">${opt(VOKALI)}</select></label>
        <label>BPM<input name="bpm" type="number" inputmode="numeric" min="30" max="300" placeholder="${keep}"></label>
      </div>
      <div class="two">
        <label>Tonalitet<input name="tonalitet" placeholder="${keep}" autocomplete="off"></label>
        <label>Ritam / matrica<input name="ritam" placeholder="${keep}" autocomplete="off"></label>
      </div>
      <label class="ac">Izvođač<input name="izvodjac" placeholder="${keep}" autocomplete="off" autocorrect="off" spellcheck="false"></label>
      <label>Dodaj u liste (odvojene zarezom)<input name="addListe" list="listeOpts" placeholder="npr. Svadbe" autocomplete="off"></label>
      <label>Ukloni iz liste<select name="rmLista"><option value="">${keep}</option>${liste.map(l => `<option>${esc(l)}</option>`).join('')}</select></label>
      <label>Napomena<input name="napomena" placeholder="${keep}" autocomplete="off"></label>
      <datalist id="listeOpts">${liste.map(l => `<option value="${esc(l)}">`).join('')}</datalist>
      <div class="btnrow"><button class="btn primary">Primijeni na ${ids.length}</button><button type="button" class="btn" data-close>Odustani</button></div>
    </form>`);
  sheet.querySelectorAll('[data-close]').forEach(b => b.onclick = closeModal);
  attachArtistPicker(sheet.querySelector('[name="izvodjac"]'));
  sheet.querySelector('form').onsubmit = e => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const sel = k => { const v = fd.get(k); return v === '__clear' ? '' : (v || null); };
    const txt = k => { const v = fd.get(k).trim(); return v ? v : null; };
    const ch = { zanr: sel('zanr'), tempo: sel('tempo'), vokal: sel('vokal'), tonalitet: txt('tonalitet'), ritam: txt('ritam'), izvodjac: txt('izvodjac') && canonicalArtist(txt('izvodjac')), napomena: txt('napomena') };
    const bpm = parseInt(fd.get('bpm'), 10) || null;
    const add = fd.get('addListe').split(',').map(x => x.trim()).filter(Boolean);
    const rm = fd.get('rmLista');
    const anything = Object.values(ch).some(v => v !== null) || bpm || add.length || rm;
    if (!anything) { closeModal(); return; }
    let changed = 0;
    for (const id of ids) {
      const s = songById(id); if (!s) continue;
      const before = JSON.stringify(s);
      for (const [k, v] of Object.entries(ch)) if (v !== null) s[k] = v;
      if (bpm) s.bpm = bpm;
      s.liste = s.liste || [];
      add.forEach(l => { if (!s.liste.includes(l)) s.liste.push(l); });
      if (rm) s.liste = s.liste.filter(l => l !== rm);
      if (JSON.stringify(s) !== before) changed++;
    }
    save(); closeModal(); setSelectMode(false); toast(`Izmijenjeno: ${pjesama(changed)}`);
  };
}

function renderPjesme() {
  setHeader('Pjesme', selectMode
    ? `<button class="btn primary" data-act="select-off">Gotovo</button>`
    : `<button class="btn" data-act="select-on">Odaberi</button>
    <button class="btn icon" data-act="stage-filtered" aria-label="Bina">▶</button>
    <button class="btn icon primary" data-act="new-song" aria-label="Nova pjesma">+</button>`);
  const f = ui.f;
  view.innerHTML = `
    <div class="searchbar">
      <input class="search" id="q" type="search" placeholder="Traži naslov, izvođača, ritam…" value="${esc(ui.q)}" autocomplete="off" autocorrect="off" spellcheck="false">
      <div class="filters">
        ${selectHtml('zanr', 'Žanr', ZANROVI, f.zanr)}
        ${selectHtml('tempo', 'Tempo', TEMPA, f.tempo)}
        ${selectHtml('vokal', 'Vokal', VOKALI, f.vokal)}
        ${selectHtml('lista', 'Lista', allListe(), f.lista)}
        ${selectHtml('ton', 'Tonalitet', allTonaliteti(), f.ton)}
        <select data-filter="tekst" class="${f.tekst ? 'on' : ''}"><option value="">Tekst</option>
          <option value="da" ${f.tekst === 'da' ? 'selected' : ''}>Ima tekst</option><option value="ne" ${f.tekst === 'ne' ? 'selected' : ''}>Nema tekst</option></select>
        <select data-sort><option value="naslov" ${ui.sort === 'naslov' ? 'selected' : ''}>A–Ž po naslovu</option>
          <option value="izvodjac" ${ui.sort === 'izvodjac' ? 'selected' : ''}>A–Ž po izvođaču</option></select>
      </div>
      <div class="count"><span id="cnt"></span><button class="linkbtn" id="clearF">Očisti filtere</button></div>
    </div>
    <ul class="list" id="songlist"></ul>`;
  const q = $('#q');
  q.addEventListener('input', () => { ui.q = q.value; renderSongList(); });
  view.querySelectorAll('[data-filter]').forEach(sel => sel.addEventListener('change', () => {
    ui.f[sel.dataset.filter] = sel.value; sel.classList.toggle('on', !!sel.value); saveUi(); renderSongList();
  }));
  view.querySelector('[data-sort]').addEventListener('change', e => { ui.sort = e.target.value; saveUi(); renderSongList(); });
  $('#clearF').addEventListener('click', () => { ui.q = ''; ui.f = { zanr: '', tempo: '', vokal: '', lista: '', ton: '', tekst: '' }; renderPjesme(); saveUi(); });
  renderSongList();
}

function renderSongList() {
  const list = filteredSongs();
  const anyFilter = ui.q || Object.values(ui.f).some(Boolean);
  $('#cnt').textContent = pjesama(list.length);
  $('#clearF').classList.toggle('hidden', !anyFilter);
  const key = ui.sort === 'izvodjac' ? 'izvodjac' : 'naslov';
  let last = null, html = '';
  for (const s of list) {
    const letter = (norm(s[key]).charAt(0) || '#').toUpperCase();
    const L = /[A-Z]/.test(letter) ? (s[key] || '').charAt(0).toUpperCase() : '#';
    if (!ui.q && L !== last) { html += `<li class="letter">${esc(L)}</li>`; last = L; }
    const on = selected.has(s.id);
    html += `<li class="row${on ? ' sel' : ''}" data-song="${esc(s.id)}">
      ${selectMode ? `<span class="check ${on ? 'on' : ''}">${on ? '✓' : ''}</span>` : ''}
      <div class="main"><div class="t">${esc(s.naslov)}</div><div class="a">${esc(s.izvodjac || '—')}${s.ritam ? ' · ' + esc(s.ritam) : ''}</div></div>
      <div class="meta">${songMeta(s)}</div></li>`;
  }
  $('#songlist').innerHTML = html || `<li class="empty"><p>Nema pjesama za ovu pretragu.</p></li>`;
  renderBulkBar();
}

/* ---------- detalji pjesme ---------- */
function openSong(id) {
  const s = songById(id); if (!s) return;
  openModal(`
    <div class="sheet-head"><div><h2>${esc(s.naslov)}</h2><div class="sub">${esc(s.izvodjac || 'Nepoznat izvođač')}</div></div>
      <button class="btn icon" data-close aria-label="Zatvori">✕</button></div>
    <div class="kv">
      <div><span>Tonalitet</span><b>${esc(s.tonalitet || '—')}</b></div>
      <div><span>Tempo</span><b>${esc(s.tempo || '—')}${s.bpm ? ' · ' + s.bpm + ' BPM' : ''}</b></div>
      <div><span>Ritam / matrica</span><b>${esc(s.ritam || '—')}</b></div>
      <div><span>Žanr</span><b>${esc(s.zanr || '—')}</b></div>
      <div><span>Vokal</span><b>${esc(s.vokal || '—')}</b></div>
    </div>
    ${s.napomena ? `<div class="note">${esc(s.napomena)}</div>` : ''}
    ${(s.liste || []).length ? `<div class="tags">${s.liste.map(l => `<span class="tag">${esc(l)}</span>`).join('')}</div>` : ''}
    <div class="textbox">
      ${s.tekst
        ? `<div class="textprev">${renderChordText(s.tekst.split('\n').slice(0, 6).join('\n'), getTransp(s.id))}</div>
           <div class="btnrow"><button class="btn small primary" data-a="text-show">♫ Tekst na bini</button>
           <button class="btn small" data-a="text">Uredi tekst</button></div>`
        : `<div class="sub" style="margin:0 0 8px">Nema teksta ni akorda.</div>
           <button class="btn small primary" data-a="text">🔎 Nađi tekst i akorde</button>`}
    </div>
    <div class="btnrow">
      <button class="btn primary" data-a="add">+ U setlistu</button>
      <button class="btn" data-a="stage">▶ Na bini</button>
      <button class="btn" data-a="edit">Uredi</button>
      <button class="btn danger" data-a="del">Obriši</button>
    </div>`);
  sheet.querySelector('[data-close]').onclick = closeModal;
  sheet.querySelector('[data-a="add"]').onclick = () => chooseSetlist(id);
  sheet.querySelector('[data-a="stage"]').onclick = () => { closeModal(); openStage([{ s: id }], 0); };
  sheet.querySelector('[data-a="edit"]').onclick = () => editSong(id);
  sheet.querySelector('[data-a="text"]').onclick = () => editText(id);
  const ts = sheet.querySelector('[data-a="text-show"]');
  if (ts) ts.onclick = () => { closeModal(); openStage([{ s: id }], 0); };
  sheet.querySelector('[data-a="del"]').onclick = async () => {
    if (await confirmBox(`Obrisati „${s.naslov}“?`, 'Obriši', true)) {
      db.songs = db.songs.filter(x => x.id !== id);
      db.setlists.forEach(l => l.items = l.items.filter(it => it.s !== id));
      save(); render(); toast('Pjesma obrisana');
    }
  };
}

function editSong(id) {
  const s = id ? songById(id) : { naslov: '', izvodjac: '', vokal: '', zanr: '', tempo: '', bpm: null, tonalitet: '', ritam: '', liste: [], napomena: '' };
  const opt = (arr, v) => `<option value=""></option>` + arr.map(o => `<option ${o === v ? 'selected' : ''}>${esc(o)}</option>`).join('');
  openModal(`
    <div class="sheet-head"><h2>${id ? 'Uredi pjesmu' : 'Nova pjesma'}</h2><button class="btn icon" data-close aria-label="Zatvori">✕</button></div>
    <form class="form">
      <label>Naslov<input name="naslov" required value="${esc(s.naslov)}" autocomplete="off"></label>
      <label class="ac">Izvođač<input name="izvodjac" value="${esc(s.izvodjac)}" placeholder="Počni kucati ili izaberi…" autocomplete="off" autocorrect="off" spellcheck="false"></label>
      <div class="two">
        <label>Tonalitet<input name="tonalitet" value="${esc(s.tonalitet)}" placeholder="npr. Gm" autocomplete="off"></label>
        <label>BPM<input name="bpm" type="number" inputmode="numeric" min="30" max="300" value="${s.bpm ?? ''}"></label>
      </div>
      <div class="two">
        <label>Tempo<select name="tempo">${opt(TEMPA, s.tempo)}</select></label>
        <label>Vokal<select name="vokal">${opt(VOKALI, s.vokal)}</select></label>
      </div>
      <label>Žanr<select name="zanr">${opt(ZANROVI, s.zanr)}</select></label>
      <label>Ritam / matrica<input name="ritam" value="${esc(s.ritam)}" autocomplete="off"></label>
      <label>Liste (odvojene zarezom)<input name="liste" value="${esc((s.liste || []).join(', '))}" autocomplete="off"></label>
      <label>Napomena<textarea name="napomena">${esc(s.napomena)}</textarea></label>
      <div class="btnrow"><button class="btn primary">Snimi</button><button type="button" class="btn" data-close>Odustani</button></div>
    </form>`);
  sheet.querySelectorAll('[data-close]').forEach(b => b.onclick = closeModal);
  attachArtistPicker(sheet.querySelector('[name="izvodjac"]'));
  sheet.querySelector('form').onsubmit = e => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const data = {
      naslov: fd.get('naslov').trim(), izvodjac: canonicalArtist(fd.get('izvodjac')), tonalitet: fd.get('tonalitet').trim(),
      bpm: parseInt(fd.get('bpm'), 10) || null, tempo: fd.get('tempo'), vokal: fd.get('vokal'), zanr: fd.get('zanr'),
      ritam: fd.get('ritam').trim(), napomena: fd.get('napomena').trim(),
      liste: fd.get('liste').split(',').map(x => x.trim()).filter(Boolean)
    };
    if (!data.naslov) return;
    if (id) Object.assign(s, data);
    else db.songs.push(Object.assign({ id: uid('u') }, data));
    save(); closeModal(); render(); toast(id ? 'Izmjene snimljene' : 'Pjesma dodana');
  };
}

// songIds: jedna pjesma (string) ili niz (grupni odabir). Pjesme koje su već u setlisti se preskaču.
function chooseSetlist(songIds) {
  const ids = Array.isArray(songIds) ? songIds : [songIds];
  const multi = Array.isArray(songIds);
  const lists = db.setlists;
  const addTo = l => {
    const have = new Set(l.items.map(i => i.s));
    const toAdd = ids.filter(id => !have.has(id));
    toAdd.forEach(id => l.items.push({ s: id })); save();
    if (multi) setSelectMode(false);
    toast(toAdd.length ? `Dodano u „${l.naziv}“: ${toAdd.length}` : `Već su u „${l.naziv}“`);
  };
  openModal(`
    <div class="sheet-head"><h2>${multi ? `Dodaj ${pjesmuAcc(ids.length)} u setlistu` : 'Dodaj u setlistu'}</h2><button class="btn icon" data-close aria-label="Zatvori">✕</button></div>
    <ul class="list">${lists.map(l => {
      const have = ids.filter(id => l.items.some(i => i.s === id)).length;
      return `<li class="row" data-l="${esc(l.id)}"><div class="main"><div class="t">${esc(l.naziv)}</div>
      <div class="a">${l.items.filter(i => i.s).length} pjesama</div></div>${have ? `<span class="badge">${multi ? have + ' već tu' : 'već je tu'}</span>` : ''}</li>`;
    }).join('')}</ul>
    <div class="btnrow"><button class="btn primary" data-new>+ Nova setlista</button></div>`);
  sheet.querySelector('[data-close]').onclick = closeModal;
  sheet.querySelectorAll('[data-l]').forEach(r => r.onclick = () => { closeModal(); addTo(setlistById(r.dataset.l)); });
  sheet.querySelector('[data-new]').onclick = async () => {
    const l = await newSetlist(); if (!l) return;
    addTo(l); render();
  };
}

/* ---------- SETLISTE ---------- */
async function newSetlist() {
  const d = new Date();
  const naziv = await inputBox('Nova setlista', `Svirka ${d.getDate()}.${d.getMonth() + 1}.`, 'Napravi');
  if (!naziv) return null;
  const l = { id: uid('l'), naziv, created: Date.now(), items: [] };
  db.setlists.unshift(l); save(); return l;
}

function renderSetliste() {
  setHeader('Setliste', `<button class="btn icon primary" data-act="new-setlist" aria-label="Nova setlista">+</button>`);
  if (!db.setlists.length) {
    view.innerHTML = `<div class="empty"><p>Još nemaš nijednu setlistu.</p><button class="btn primary" data-act="new-setlist">+ Napravi prvu setlistu</button></div>`;
    return;
  }
  view.innerHTML = `<div class="cards">${db.setlists.map(l => {
    const n = l.items.filter(i => i.s).length;
    return `<div class="card" data-open-list="${esc(l.id)}"><div class="main"><div class="t">${esc(l.naziv)}</div>
      <div class="a">${n} pjesama${l.items.some(i => i.p) ? ' · ' + l.items.filter(i => i.p).length + ' pauza' : ''}</div></div>
      <button class="btn icon" data-stage-list="${esc(l.id)}" aria-label="Bina" ${l.items.length ? '' : 'disabled'}>▶</button></div>`;
  }).join('')}</div>`;
}

function renderSetlist() {
  const l = setlistById(ui.setlistId);
  setHeader(l.naziv, selectMode
    ? `<button class="btn primary" data-act="select-off">Gotovo</button>`
    : `${l.items.length ? '<button class="btn" data-act="select-on">Odaberi</button>' : ''}
       <button class="btn primary" data-act="stage-list" ${l.items.length ? '' : 'disabled'}>▶ Bina</button>`, true);
  const edit = ui.editMode && !selectMode, sel = selectMode;
  let n = 0;
  const rows = l.items.map((it, i) => {
    const handle = sel ? '' : `<span class="handle" data-handle aria-label="Povuci za promjenu redoslijeda" title="Povuci">≡</span>`;
    const controls = (edit ? `<div class="reorder">
        <button class="btn" data-up="${i}" ${i === 0 ? 'disabled' : ''} aria-label="Gore">↑</button>
        <button class="btn" data-down="${i}" ${i === l.items.length - 1 ? 'disabled' : ''} aria-label="Dole">↓</button>
        <button class="btn danger" data-rm="${i}" aria-label="Ukloni">✕</button></div>` : '') + handle;
    if (it.p !== undefined) {
      return `<li class="row pause" data-idx="${i}"><span class="num">—</span><div class="main"><div class="t">${esc(it.p || 'Pauza')}</div></div>${controls}</li>`;
    }
    const s = songById(it.s); n++;
    if (!s) return `<li class="row" data-idx="${i}"><span class="num">${n}</span><div class="main"><div class="t">(obrisana pjesma)</div></div>${controls}</li>`;
    const on = sel && selected.has(s.id);
    return `<li class="row${on ? ' sel' : ''}" data-idx="${i}" data-sid="${esc(s.id)}">${sel ? `<span class="check ${on ? 'on' : ''}">${on ? '✓' : ''}</span>` : ''}<span class="num">${n}</span>
      <div class="main"><div class="t">${esc(s.naslov)}</div><div class="a">${esc(s.izvodjac || '—')}${s.ritam ? ' · ' + esc(s.ritam) : ''}</div></div>
      ${edit ? '' : `<div class="meta">${songMeta(s)}</div>`}${controls}</li>`;
  }).join('');
  view.innerHTML = `
    <div class="setlist-head">
      <button class="btn primary small" data-act="pick">+ Pjesme</button>
      <button class="btn small" data-act="suggest">✨ Prijedlog</button>
      <button class="btn small" data-act="pause">+ Pauza</button>
      ${sel ? '' : `<button class="btn small" data-act="edit-mode">${edit ? 'Gotovo' : 'Uredi'}</button>`}
      <button class="btn small" data-act="rename">Preimenuj</button>
      <button class="btn small" data-act="dup">Kopiraj</button>
      <button class="btn small danger" data-act="del-list">Obriši</button>
    </div>
    ${l.items.length > 1 && !sel ? '<div class="draghint">Povuci ≡ gore ili dole za promjenu redoslijeda</div>' : ''}
    ${l.items.length ? `<ul class="list" id="setlist-rows">${rows}</ul>` : `<div class="empty"><p>Setlista je prazna.</p><button class="btn primary" data-act="pick">+ Dodaj pjesme</button></div>`}`;
}

function pickSongs() {
  const l = setlistById(ui.setlistId);
  let q = '';
  openModal(`
    <div class="sheet-head"><h2>Dodaj pjesme</h2><button class="btn primary" data-close>Gotovo</button></div>
    <input class="search" id="pq" type="search" placeholder="Traži…" autocomplete="off" autocorrect="off" spellcheck="false">
    <div class="count" id="pcnt" style="margin:8px 0"></div>
    <div class="picklist"><ul class="list" id="plist"></ul></div>`, () => render());
  const draw = () => {
    const words = norm(q).trim().split(/\s+/).filter(Boolean);
    const inList = new Set(l.items.map(i => i.s));
    const list = db.songs.filter(s => !words.length || words.every(w => norm(s.naslov + ' ' + s.izvodjac).includes(w)))
      .sort((a, b) => collator.compare(a.naslov, b.naslov));
    $('#pcnt').textContent = `U setlisti: ${l.items.filter(i => i.s).length}`;
    $('#plist').innerHTML = list.slice(0, 300).map(s => `<li class="row" data-pick="${esc(s.id)}">
      <span class="check ${inList.has(s.id) ? 'on' : ''}">${inList.has(s.id) ? '✓' : ''}</span>
      <div class="main"><div class="t">${esc(s.naslov)}</div><div class="a">${esc(s.izvodjac || '—')}</div></div>
      <div class="meta">${songMeta(s)}</div></li>`).join('') +
      (list.length > 300 ? `<li class="empty"><p>Prikazano prvih 300 – suzi pretragu.</p></li>` : '');
  };
  sheet.querySelector('[data-close]').onclick = closeModal;
  $('#pq').addEventListener('input', e => { q = e.target.value; draw(); });
  $('#plist').addEventListener('click', e => {
    const row = e.target.closest('[data-pick]'); if (!row) return;
    const id = row.dataset.pick;
    const idx = l.items.findIndex(i => i.s === id);
    if (idx >= 0) l.items.splice(idx, 1); else l.items.push({ s: id });
    save(); draw();
  });
  draw();
}

/* ---------- VIŠE ---------- */
function renderVise() {
  setHeader('Više');
  const s = db.songs;
  const cnt = (k, v) => s.filter(x => x[k] === v).length;
  view.innerHTML = `
    <div class="section"><h2>Pregled</h2><div class="stats">
      <div class="stat"><b>${s.length}</b><span>pjesama ukupno</span></div>
      ${ZANROVI.map(z => `<div class="stat"><b>${cnt('zanr', z)}</b><span>${esc(z)}</span></div>`).join('')}
      ${TEMPA.map(t => `<div class="stat"><b>${cnt('tempo', t)}</b><span><span class="dot ${t}"></span> ${t}</span></div>`).join('')}
      <div class="stat"><b>${s.filter(x => x.tonalitet).length}</b><span>s upisanim tonalitetom</span></div>
      <div class="stat"><b>${db.setlists.length}</b><span>setlista</span></div>
    </div></div>
    <div class="section"><h2>Bend – zajednički repertoar</h2><div id="syncBox"><p>Učitavam sinhronizaciju…</p></div></div>
    <div class="section"><h2>Backup</h2>
      <p>Podaci su sačuvani samo na ovom uređaju. Izvezi backup povremeno, a preko istog fajla prebaciš repertoar na drugi iPad ili iPhone, ili ga pošalješ ostatku benda.</p>
      <div class="btnrow">
        <button class="btn primary" data-act="export">Izvezi backup</button>
        <button class="btn" data-act="import">Uvezi backup</button>
        <input type="file" id="importFile" accept=".json,application/json" class="hidden">
      </div></div>
    <div class="section owner-only"><h2>Početni spisak</h2>
      <p>Vraća pjesme na spisak iz Excela. Tvoje izmjene i dodane pjesme se brišu, setliste ostaju.</p>
      <button class="btn danger" data-act="reset">Vrati početni spisak</button></div>
    <div class="section"><h2>Na bini</h2>
      <p>Tap desno ili swipe ulijevo = sljedeća pjesma, tap lijevo ili swipe udesno = prethodna. Bluetooth pedala koja šalje strelice ili Page Up/Down radi isto. Ekran se ne gasi dok je bina otvorena.</p></div>
    <div class="section"><h2>Instalacija</h2>
      <p>U Safariju: Share → Add to Home Screen. Nakon prvog otvaranja aplikacija radi i bez interneta.</p></div>`;
  $('#importFile').addEventListener('change', importFile);
  if (window.EncoreSync) window.EncoreSync.renderBox($('#syncBox'));
  else setTimeout(() => { const b = $('#syncBox'); if (b && !window.EncoreSync) b.innerHTML = '<p>Sinhronizacija nije učitana. Osvježi stranicu dok ima interneta.</p>'; }, 4000);
}

async function exportData() {
  const d = new Date();
  const name = `repertoar-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.json`;
  const blob = new Blob([JSON.stringify(db, null, 1)], { type: 'application/json' });
  const file = new File([blob], name, { type: 'application/json' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: 'Repertoar backup' }); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

async function importFile(e) {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    const songs = Array.isArray(data) ? data : data.songs;
    if (!Array.isArray(songs) || !songs.every(s => s && s.id && s.naslov !== undefined)) throw new Error('Ovo nije backup repertoara.');
    const setlists = Array.isArray(data.setlists) ? data.setlists : db.setlists;
    if (!await confirmBox(`Uvesti ${songs.length} pjesama i ${setlists.length} setlista? ${bandConnected() ? 'Ovo zamjenjuje podatke CIJELOG BENDA.' : 'Trenutni podaci na ovom uređaju se zamjenjuju.'}`, 'Uvezi', true)) return;
    db = { version: 1, songs, setlists }; mergeArtistVariants(); save(); ui.setlistId = null; render(); toast('Backup uvezen');
  } catch (err) { toast('Greška: ' + err.message); }
}

async function resetSongs() {
  if (!await confirmBox(bandConnected() ? 'Vratiti pjesme na početni spisak za CIJELI BEND? Sve izmjene i dodane pjesme se brišu svima.' : 'Vratiti pjesme na početni spisak? Izmjene pjesama se brišu.', 'Vrati', true)) return;
  try {
    db.songs = await loadSeed();
    const ids = new Set(db.songs.map(s => s.id));
    db.setlists.forEach(l => l.items = l.items.filter(i => i.p !== undefined || ids.has(i.s)));
    save(); render(); toast('Početni spisak vraćen');
  } catch (e) { toast(e.message); }
}

/* ---------- TEKST I AKORDI ---------- */
// Domaći sistem: H = si, B = si-bemol. Ako tekst nema nijedan H akord, tretira se kao međunarodni (B = si, Bb = si-bemol).
const NOTE_IDX = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 10, H: 11 };
const NAMES_DOM = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'G#', 'A', 'B', 'H'];
const NAMES_INT = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'G#', 'A', 'Bb', 'B'];
const CHORD_RE = /^([A-H])(#|b)?((?:maj|min|m|dim|aug|sus|add|M|\+|°|ø|-)?[0-9]*(?:(?:maj|sus|add|dim|b|#|\+|-)?[0-9]+)*)(?:\/([A-H])(#|b)?)?$/;
const CHORD_EXTRA = /^(\||\|\||:\|\|?|\|\|?:|[x×]\d+|\d+[x×]|-+|\/|%|N\.?C\.?|\(|\))$/i;

function isChord(tok) { return CHORD_RE.test(tok.replace(/^\(|\)$/g, '')); }
function noteIndex(root, acc, dom) {
  let i = root === 'B' && !dom ? 11 : NOTE_IDX[root];
  if (acc === '#') i++; else if (acc === 'b') i--;
  return (i + 12) % 12;
}
function transposeChord(tok, n, dom) {
  if (!n) return tok;
  const pre = tok.startsWith('(') ? '(' : '', post = tok.endsWith(')') ? ')' : '';
  const core = tok.slice(pre.length, tok.length - post.length);
  const m = core.match(CHORD_RE); if (!m) return tok;
  const names = dom ? NAMES_DOM : NAMES_INT;
  const shift = (r, a) => names[(noteIndex(r, a, dom) + n + 120) % 12];
  return pre + shift(m[1], m[2]) + m[3] + (m[4] ? '/' + shift(m[4], m[5]) : '') + post;
}
function transposeKey(key, n) {
  if (!key || !n) return key;
  return key.replace(/[A-H](#|b)?m?/g, k => transposeChord(k, n, true));
}
function isChordLine(line) {
  const toks = line.trim().split(/\s+/).filter(Boolean);
  return toks.length > 0 && toks.some(isChord) && toks.every(t => isChord(t) || CHORD_EXTRA.test(t));
}
const LABEL_RE = /^\s*\[?(ref(ren)?|r|chorus|strofa|verse|v\d*|intro|outro|solo|bridge|most|kraj|pre-?chorus|instrumental|interludij)\b[^a-zčćšžđ]*\d*\]?\s*:?\s*$/i;

// Vraća HTML s istaknutim akordima, transponovano za n polutonova.
function renderChordText(text, n) {
  // Domaći sistem (H) osim ako tekst ima B akorde, a nijedan H (npr. Ultimate Guitar).
  const chordRoot = r => new RegExp(`(^|[\\s\\[(\\/])${r}(#|b|m|maj|sus|dim|aug|add|\\d|\\/|\\]|\\)|\\s|$)`, 'm').test(text);
  const dom = chordRoot('H') || !chordRoot('B');
  const out = [];
  for (const raw of String(text).replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.replace(/\t/g, '    ');
    const dir = line.match(/^\s*\{\s*(\w+)\s*:?\s*(.*?)\s*\}\s*$/);
    if (dir) {
      const k = dir[1].toLowerCase();
      if (['c', 'comment', 'ci', 'comment_italic', 'soc', 'start_of_chorus', 'sov', 'start_of_verse'].includes(k))
        out.push(`<div class="lb">${esc(dir[2] || (k.startsWith('soc') || k === 'start_of_chorus' ? 'Refren' : ''))}</div>`);
      continue;
    }
    if (/\[[^\]\s]+\]/.test(line) && !LABEL_RE.test(line)) {
      // ChordPro: [Am]tekst
      let chords = '', lyric = '', any = false;
      const re = /\[([^\]]+)\]/g; let last = 0, m;
      while ((m = re.exec(line))) {
        lyric += line.slice(last, m.index); last = re.lastIndex;
        if (!isChord(m[1])) { lyric += m[0]; continue; }
        any = true;
        const c = transposeChord(m[1], n, dom);
        if (chords.length > lyric.length) lyric += ' '.repeat(chords.length - lyric.length);
        chords += ' '.repeat(lyric.length - chords.length) + c + ' ';
      }
      lyric += line.slice(last);
      if (any) out.push(`<div class="ch">${esc(chords.trimEnd())}</div>`);
      out.push(`<div class="ly">${esc(lyric) || ' '}</div>`);
      continue;
    }
    // "Intro: Am F C G" – oznaka pa akordi
    const pm = line.match(/^(\s*[A-Za-zČĆŠŽĐčćšžđ][\wČĆŠŽĐčćšžđ .-]{0,20}:\s*)(.+)$/);
    const pre = pm && isChordLine(pm[2]) ? pm[1] : '';
    if (pre || isChordLine(line)) {
      // Akordi iznad teksta: zadrži kolone
      let res = pre, m; const re = /\S+/g; re.lastIndex = pre.length;
      while ((m = re.exec(line))) {
        const c = isChord(m[0]) ? transposeChord(m[0], n, dom) : m[0];
        res += res.length < m.index ? ' '.repeat(m.index - res.length) : (res && !res.endsWith(' ') ? ' ' : '');
        res += c;
      }
      out.push(`<div class="ch">${esc(res)}</div>`);
      continue;
    }
    if (LABEL_RE.test(line)) { out.push(`<div class="lb">${esc(line.trim().replace(/^\[|\]$/g, ''))}</div>`); continue; }
    out.push(`<div class="ly">${esc(line) || ' '}</div>`);
  }
  return out.join('');
}

function searchLinks(s) {
  const q = `${s.naslov} ${s.izvodjac || ''}`.trim();
  const g = x => 'https://www.google.com/search?q=' + encodeURIComponent(x);
  return [
    ['Google: akordi', g(`${q} akordi`)],
    ['pesmarica.rs', g(`site:pesmarica.rs ${q}`)],
    ['tekstovi.net', g(`site:tekstovi.net ${q}`)],
    ['Ultimate Guitar', 'https://www.ultimate-guitar.com/search.php?search_type=title&value=' + encodeURIComponent(q)],
    ['YouTube', 'https://www.youtube.com/results?search_query=' + encodeURIComponent(q)]
  ];
}

// Sheet: traži na internetu + zalijepi tekst. `after` = poziva se poslije snimanja (npr. bina).
function editText(id, after) {
  const s = songById(id); if (!s) return;
  openModal(`
    <div class="sheet-head"><div><h2>Tekst i akordi</h2><div class="sub">${esc(s.naslov)}${s.izvodjac ? ' · ' + esc(s.izvodjac) : ''}</div></div>
      <button class="btn icon" data-close aria-label="Zatvori">✕</button></div>
    <div class="label">1. Nađi na internetu</div>
    <div class="btnrow links">${searchLinks(s).map(([n, u]) => `<a class="btn small" href="${esc(u)}" target="_blank" rel="noopener">${esc(n)} ↗</a>`).join('')}</div>
    <div class="label">2. Kopiraj tekst s akordima i zalijepi ovdje</div>
    <form class="form">
      <textarea name="tekst" class="mono" rows="12" placeholder="[Am]Kad si [F]sama…&#10;&#10;ili akordi u redu iznad teksta:&#10;Am        F&#10;Kad si sama…">${esc(s.tekst || '')}</textarea>
      <div class="btnrow">
        <button class="btn primary">Snimi</button>
        <button type="button" class="btn" data-paste>Zalijepi iz clipboarda</button>
        ${s.tekst ? '<button type="button" class="btn danger" data-clear>Obriši tekst</button>' : ''}
      </div>
    </form>`);
  const form = sheet.querySelector('form'), ta = form.tekst;
  sheet.querySelector('[data-close]').onclick = closeModal;
  sheet.querySelector('[data-paste]').onclick = async () => {
    try {
      const t = await navigator.clipboard.readText();
      if (!t) return toast('Clipboard je prazan');
      ta.value = ta.value.trim() ? ta.value.trimEnd() + '\n\n' + t : t;
    } catch (e) { ta.focus(); toast('Drži prst u polju → Paste'); }
  };
  const clear = sheet.querySelector('[data-clear]');
  if (clear) clear.onclick = async () => {
    if (await confirmBox('Obrisati tekst ove pjesme?', 'Obriši', true)) { s.tekst = ''; setTransp(s.id, 0); save(); render(); toast('Tekst obrisan'); if (after) after(); }
  };
  form.onsubmit = e => {
    e.preventDefault();
    s.tekst = ta.value.replace(/\r\n?/g, '\n').replace(/\s+$/, '');
    save(); closeModal(); render(); toast(s.tekst ? 'Tekst snimljen' : 'Tekst obrisan');
    if (after) after(); else if (s.tekst) openSong(id);
  };
}

/* ---------- ŠTA DALJE? (prijedlozi na uređaju, bez interneta) ---------- */
const TEMPO_RANK = { Spora: 1, Srednja: 2, Brza: 3 };
const PLAYED_KEY = 'repertoar.played';
let sugOpts = { tempo: 'isto', zanr: 'isti', vokal: false };

// "Večer" traje do 8 ujutro, pa svirka preko ponoći ostaje ista večer.
function eveningId() { const d = new Date(Date.now() - 8 * 3600e3); return d.toISOString().slice(0, 10); }
function loadPlayed() {
  try { const p = JSON.parse(localStorage.getItem(PLAYED_KEY) || '{}'); if (p.day === eveningId()) return new Set(p.ids || []); } catch (e) { /* prazno */ }
  return new Set();
}
let played = loadPlayed();
function savePlayed() { try { localStorage.setItem(PLAYED_KEY, JSON.stringify({ day: eveningId(), ids: [...played] })); } catch (e) { /* nije bitno */ } }
function markPlayed(id) { if (!id) return; if (eveningId() !== (JSON.parse(localStorage.getItem(PLAYED_KEY) || '{}').day)) played = new Set(); played.add(id); savePlayed(); }

// Tonalitet → pozicija u kvintnom krugu (molovi preko paralelnog dura). "Gm / Dm" → uzima prvi.
function parseKey(k) {
  const m = String(k || '').match(/([A-H])(#|b)?(m(?!aj))?/);
  if (!m) return null;
  const pc = noteIndex(m[1], m[2], true), minor = !!m[3];
  const major = minor ? (pc + 3) % 12 : pc;
  return { pc, minor, fifths: (major * 7) % 12 };
}
function keyRelation(a, b) {
  const A = parseKey(a), B = parseKey(b);
  if (!A || !B) return null;
  if (A.pc === B.pc && A.minor === B.minor) return 'isti';
  let d = Math.abs(A.fifths - B.fifths); d = Math.min(d, 12 - d);
  if (d === 0) return 'paralelni';
  if (A.pc === B.pc) return 'istoimeni';
  if (d === 1) return 'susjedni';
  if (d === 2) return 'blizu';
  return 'daleko';
}
function tempoRank(s) {
  if (s.bpm) return s.bpm >= 118 ? 3 : s.bpm >= 92 ? 2 : 1;
  return TEMPO_RANK[s.tempo] || 0;
}

// Vraća [{s, score, why[]}] sortirano.
function suggest(ref, exclude, recentArtists) {
  const rt = tempoRank(ref);
  const res = [];
  for (const s of db.songs) {
    if (exclude.has(s.id) || s.id === ref.id) continue;
    if (sugOpts.zanr === 'isti' && ref.zanr && s.zanr !== ref.zanr) continue;
    if (sugOpts.zanr !== 'isti' && sugOpts.zanr !== 'bilo' && s.zanr !== sugOpts.zanr) continue;
    let score = 0; const why = [];

    const rel = keyRelation(ref.tonalitet, s.tonalitet);
    const kp = { isti: 30, paralelni: 26, susjedni: 18, istoimeni: 10, blizu: 6, daleko: 0 }[rel];
    if (kp !== undefined) { score += kp; if (kp >= 18) why.push(rel === 'isti' ? 'isti ton' : rel === 'paralelni' ? 'paralelni ton' : 'susjedni ton'); }
    else score += 7; // nepoznat tonalitet – neutralno

    const st2 = tempoRank(s);
    if (rt && st2) {
      const d = st2 - rt;
      let tp = 0;
      if (sugOpts.tempo === 'isto') tp = d === 0 ? 25 : Math.abs(d) === 1 ? 10 : 0;
      else if (sugOpts.tempo === 'dizi') tp = d === 1 ? 25 : d === 2 ? 18 : d === 0 ? (rt === 3 ? 22 : 8) : -20;
      else tp = d === -1 ? 25 : d === -2 ? 18 : d === 0 ? (rt === 1 ? 22 : 8) : -20;
      score += tp;
      if (ref.bpm && s.bpm) {
        const diff = s.bpm - ref.bpm;
        const ok = sugOpts.tempo === 'isto' ? Math.abs(diff) <= 6 : sugOpts.tempo === 'dizi' ? diff > 0 && diff <= 20 : diff < 0 && diff >= -20;
        if (ok) { score += 8; why.push(`${s.bpm} BPM`); }
      }
      if (tp >= 18) why.push(d === 0 ? 'isti tempo' : d > 0 ? 'brža' : 'sporija');
    } else score += 6;

    if (ref.zanr && s.zanr === ref.zanr) { score += 12; if (sugOpts.zanr !== 'isti') why.push('isti žanr'); }
    if (sugOpts.vokal && ref.vokal && s.vokal && s.vokal !== ref.vokal) { score += 14; why.push(s.vokal.toLowerCase() + ' vokal'); }
    if (s.ritam && ref.ritam && s.ritam === ref.ritam) { score += 6; why.push('isti ritam'); }
    const shared = (s.liste || []).filter(l => (ref.liste || []).includes(l)).length;
    score += Math.min(shared, 3) * 3;
    if (s.izvodjac && recentArtists.has(s.izvodjac)) score -= 35;
    if (s.tekst) score += 2;
    res.push({ s, score, why });
  }
  // Mala nasumičnost među jednakima da prijedlozi nisu uvijek isti
  res.forEach(r => r.score += Math.random() * 3);
  return res.sort((a, b) => b.score - a.score);
}

// ctx: { ref: song, items: niz stavki (setlista ili lista na bini), pos: indeks iza kojeg se ubacuje, onPick(song, play) }
function openSuggestions(ctx) {
  const ref = ctx.ref;
  if (!ref) { toast('Nema pjesme za poređenje – dodaj ili otvori neku pjesmu'); return; }
  const draw = () => {
    const exclude = new Set([...played, ...ctx.items.filter(i => i.s).map(i => i.s)]);
    const recent = new Set(ctx.items.slice(Math.max(0, ctx.pos - 2), ctx.pos + 1).map(i => songById(i.s)?.izvodjac).filter(Boolean));
    if (ref.izvodjac) recent.add(ref.izvodjac);
    const list = suggest(ref, exclude, recent).slice(0, 10);
    const seg = (name, opts) => `<div class="seg">${opts.map(([v, l]) => `<button type="button" class="${sugOpts[name] === v ? 'on' : ''}" data-opt="${name}" data-v="${v}">${l}</button>`).join('')}</div>`;
    const key = ref.tonalitet ? ` · ${esc(ref.tonalitet)}` : '';
    sheet.innerHTML = `
      <div class="sheet-head"><div><h2>Šta dalje?</h2><div class="sub">Poslije: <b>${esc(ref.naslov)}</b>${key}${ref.bpm ? ' · ' + ref.bpm + ' BPM' : ref.tempo ? ' · ' + esc(ref.tempo) : ''}</div></div>
        <button class="btn icon" data-close aria-label="Zatvori">✕</button></div>
      <div class="sugopts">
        ${seg('tempo', [['smiri', '↓ Smiri'], ['isto', 'Isti tempo'], ['dizi', '↑ Diži']])}
        <div class="sugrow">
          <select data-zanr>${[['isti', 'Isti žanr'], ['bilo', 'Bilo koji žanr'], ...ZANROVI.map(z => [z, z])].map(([v, l]) => `<option value="${esc(v)}" ${sugOpts.zanr === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
          <button type="button" class="btn small ${sugOpts.vokal ? 'primary' : ''}" data-opt="vokal">Mijenjaj vokal</button>
        </div>
      </div>
      <ul class="list sug">${list.map(({ s, why }) => `<li class="row" data-sug="${esc(s.id)}">
          <div class="main"><div class="t">${esc(s.naslov)}</div><div class="a">${esc(s.izvodjac || '—')}</div>
          ${why.length ? `<div class="why">${why.slice(0, 3).map(w => `<span>${esc(w)}</span>`).join('')}</div>` : ''}</div>
          <div class="meta">${songMeta(s)}</div>
          <button class="btn small" data-q="${esc(s.id)}" aria-label="Ubaci kao sljedeću">+ Sljedeća</button>
          ${ctx.canPlay ? `<button class="btn small primary" data-play="${esc(s.id)}" aria-label="Sviraj sada">▶</button>` : ''}
        </li>`).join('') || '<li class="empty"><p>Nema prijedloga s ovim uslovima. Probaj „Bilo koji žanr“.</p></li>'}</ul>
      <div class="sugfoot">Večeras svirano: ${played.size} <button class="linkbtn" data-reset-played>Nova večer</button></div>`;
  };
  openModal('');
  draw();
  sheet.onclick = e => {
    const t = e.target;
    if (t.closest('[data-close]')) { closeModal(); return; }
    const o = t.closest('[data-opt]');
    if (o) { const n = o.dataset.opt; sugOpts[n] = n === 'vokal' ? !sugOpts.vokal : o.dataset.v; draw(); return; }
    if (t.closest('[data-reset-played]')) { played = new Set(); savePlayed(); draw(); toast('Nova večer – svirano resetovano'); return; }
    const q = t.closest('[data-q]'), pl = t.closest('[data-play]');
    if (q || pl) { const s = songById((q || pl).dataset.q || (pl && pl.dataset.play)); closeModal(); ctx.onPick(s, !!pl); return; }
    const row = t.closest('[data-sug]');
    if (row) { const s = songById(row.dataset.sug); closeModal(); ctx.onPick(s, false); }
  };
  sheet.onchange = e => { if (e.target.matches('[data-zanr]')) { sugOpts.zanr = e.target.value; draw(); } };
}

// Prijedlog iz setliste (dodaje na kraj).
function suggestForSetlist(l) {
  const songs = l.items.filter(i => i.s);
  const last = songs.length ? songById(songs[songs.length - 1].s) : null;
  openSuggestions({
    ref: last, items: l.items, pos: l.items.length - 1, canPlay: false,
    onPick: s => { l.items.push({ s: s.id }); save(); render(); toast(`Dodano: ${s.naslov}`); }
  });
}

// Prijedlog s bine (ubacuje iza trenutne).
function suggestOnStage() {
  let ref = null;
  for (let i = st.i; i >= 0 && !ref; i--) if (st.items[i].s) ref = songById(st.items[i].s);
  openSuggestions({
    ref, items: st.items, pos: st.i, canPlay: true,
    onPick: (s, play) => {
      st.items.splice(st.i + 1, 0, { s: s.id }); save();
      if (play) stageGo(1); else { drawStage(); toast(`Sljedeća: ${s.naslov}`); }
    }
  });
}

/* ---------- BINA (stage mode) ---------- */
const stage = $('#stage');
let st = { items: [], i: 0, wake: null, scroll: 0, raf: null, shownId: null, shownAt: 0 };
const PLAYED_AFTER_MS = 20000; // pjesma se računa kao svirana ako je bila na ekranu 20+ s
function notePlayed() { if (st.shownId && Date.now() - st.shownAt >= PLAYED_AFTER_MS) markPlayed(st.shownId); st.shownId = null; }
const SCROLL_SPEEDS = [0, 12, 22, 35]; // px u sekundi

async function keepAwake() {
  try { if ('wakeLock' in navigator) st.wake = await navigator.wakeLock.request('screen'); } catch (e) { /* nije podržano */ }
}
document.addEventListener('visibilitychange', () => { if (!stage.classList.contains('hidden') && document.visibilityState === 'visible') keepAwake(); });

function openStage(items, start = 0) {
  if (!items.length) return;
  st.items = items; st.i = Math.min(start, items.length - 1);
  $('#toast').classList.add('hidden');
  stage.classList.remove('hidden'); keepAwake(); drawStage();
}
function closeStage() {
  notePlayed();
  stopScroll();
  stage.classList.add('hidden');
  if (st.wake) { st.wake.release().catch(() => {}); st.wake = null; }
}
function itemLabel(it) {
  if (!it) return '';
  if (it.p !== undefined) return it.p || 'Pauza';
  const s = songById(it.s); return s ? s.naslov : '(obrisana)';
}
function defaultFont() { return Math.min(window.innerWidth, window.innerHeight) < 500 ? 17 : 24; }
function currentSong() { const it = st.items[st.i]; return it && it.s ? songById(it.s) : null; }

function stopScroll() { st.scroll = 0; if (st.raf) cancelAnimationFrame(st.raf); st.raf = null; }
function startScroll() {
  if (st.raf) cancelAnimationFrame(st.raf);
  let lastT = null, acc = 0;
  const step = t => {
    const box = stage.querySelector('.stage-text');
    if (!box || !st.scroll) { st.raf = null; return; }
    if (lastT !== null) {
      acc += SCROLL_SPEEDS[st.scroll] * (t - lastT) / 1000;
      if (acc >= 1) { box.scrollTop += Math.floor(acc); acc -= Math.floor(acc); }
    }
    lastT = t; st.raf = requestAnimationFrame(step);
  };
  st.raf = requestAnimationFrame(step);
}

function drawStage() {
  stopScroll();
  const it = st.items[st.i], next = st.items[st.i + 1];
  const total = st.items.length;
  if (it.s !== st.shownId) { notePlayed(); st.shownId = it.s || null; st.shownAt = Date.now(); }
  const nextBar = `<div class="stage-next"><span>${st.i > 0 ? '‹ ' + esc(itemLabel(st.items[st.i - 1])) : ''}</span>
      <span>${next ? 'Sljedeća: <b>' + esc(itemLabel(next)) + '</b> ›' : '<b>Kraj setliste</b>'}</span></div>`;
  const isSong = it.s && songById(it.s);
  const top = `<div class="stage-top"><span>${st.i + 1} / ${total}</span><div class="stage-actions">${isSong ? '<button class="btn" data-st="text" aria-label="Tekst i akordi">🔎</button>' : ''}<button class="btn" data-st="ideas">✨ Šta dalje?</button><button class="btn" data-stage-close>✕ Zatvori</button></div></div>`;
  stage.classList.remove('textmode');

  if (it.p !== undefined) {
    stage.innerHTML = top + `<div class="stage-body stage-pause"><div class="stage-title">${esc(it.p || 'Pauza')}</div></div>` + nextBar;
    return;
  }
  const s = songById(it.s) || { naslov: '(obrisana pjesma)' };
  const n = getTransp(s.id);
  const key = transposeKey(s.tonalitet, n);

  if (s.tekst) {
    stage.classList.add('textmode');
    const fs = ui.fontSize || defaultFont();
    stage.innerHTML = `
      <div class="stage-top">
        <div class="stage-head"><span class="cnt">${st.i + 1}/${total}</span>
          <b>${esc(s.naslov)}</b><span class="art">${esc(s.izvodjac || '')}</span></div>
        <div class="stage-actions"><button class="btn" data-st="text" aria-label="Tekst i akordi">🔎</button><button class="btn" data-st="ideas" aria-label="Šta dalje?">✨</button><button class="btn" data-stage-close>✕</button></div></div>
      <div class="stage-chips">
        ${key ? `<span class="chip">Ton <b>${esc(key)}</b>${n ? ` <small>(orig. ${esc(s.tonalitet)})</small>` : ''}</span>` : ''}
        ${s.bpm || s.tempo ? `<span class="chip"><b>${s.bpm ? s.bpm + ' BPM' : esc(s.tempo)}</b></span>` : ''}
        ${s.ritam ? `<span class="chip">${esc(s.ritam)}</span>` : ''}
        ${s.napomena ? `<span class="chip note-chip">${esc(s.napomena)}</span>` : ''}
      </div>
      <div class="stage-text" style="font-size:${fs}px">${renderChordText(s.tekst, n)}<div class="end-space"></div></div>
      <div class="stage-bar">
        <button class="btn" data-st="prev" ${st.i === 0 ? 'disabled' : ''} aria-label="Prethodna">‹</button>
        <button class="btn" data-st="fs-" aria-label="Manja slova">A−</button>
        <button class="btn" data-st="fs+" aria-label="Veća slova">A+</button>
        <button class="btn" data-st="tr-" aria-label="Pola tona niže">♭</button>
        <span class="tr">${n > 0 ? '+' + n : n}</span>
        <button class="btn" data-st="tr+" aria-label="Pola tona više">♯</button>
        <button class="btn" data-st="scroll" aria-label="Auto-scroll">⏵</button>
        <button class="btn" data-st="next" ${next ? '' : 'disabled'} aria-label="Sljedeća">›</button>
      </div>
      ${nextBar}`;
    return;
  }

  const badges = [
    key && ['Tonalitet', key],
    (s.bpm || s.tempo) && ['Tempo', s.bpm ? s.bpm + ' BPM' : s.tempo],
    s.ritam && ['Ritam', s.ritam]
  ].filter(Boolean);
  stage.innerHTML = top + `<div class="stage-body">
      <div class="stage-title">${esc(s.naslov)}</div>
      <div class="stage-artist">${esc(s.izvodjac || '')}${s.vokal ? ' · ' + esc(s.vokal) + ' vokal' : ''}</div>
      ${badges.length ? `<div class="stage-badges">${badges.map(([k, v]) => `<div class="stage-badge"><span>${k}</span><b>${esc(v)}</b></div>`).join('')}</div>` : ''}
      ${s.napomena ? `<div class="stage-note">${esc(s.napomena)}</div>` : ''}
      ${isSong ? `<div class="stage-links">
        <div class="stage-links-t">Tekst i akordi</div>
        <div class="btnrow">${searchLinks(s).map(([n, u]) => `<a class="btn" href="${esc(u)}" target="_blank" rel="noopener">${esc(n)} ↗</a>`).join('')}
          <button class="btn primary" data-st="text">＋ Zalijepi tekst</button></div></div>` : ''}
    </div>` + nextBar;
}
function stageGo(d) {
  const n = st.i + d;
  if (n < 0 || n >= st.items.length) return;
  st.i = n; drawStage();
}
// Pedala / strelica dole: ako ima teksta, prvo skrola stranicu, na kraju teksta ide na sljedeću pjesmu.
function stagePage(d) {
  const box = stage.querySelector('.stage-text');
  if (box) {
    const page = box.clientHeight * 0.85;
    const atEnd = box.scrollTop + box.clientHeight >= box.scrollHeight - 4;
    const atTop = box.scrollTop <= 2;
    if (d > 0 && !atEnd) { box.scrollTop += page; return; }
    if (d < 0 && !atTop) { box.scrollTop -= page; return; }
  }
  stageGo(d);
}

function stageAction(a) {
  const s = currentSong();
  if (a === 'ideas') return suggestOnStage();
  if (a === 'text' && s) { stopScroll(); return editText(s.id, drawStage); }
  if (a === 'prev') return stageGo(-1);
  if (a === 'next') return stageGo(1);
  if (a === 'fs-' || a === 'fs+') {
    ui.fontSize = Math.max(12, Math.min(56, (ui.fontSize || defaultFont()) + (a === 'fs+' ? 2 : -2))); saveUi();
    const box = stage.querySelector('.stage-text'); if (box) box.style.fontSize = ui.fontSize + 'px';
    return;
  }
  if ((a === 'tr-' || a === 'tr+') && s) {
    let n = getTransp(s.id) + (a === 'tr+' ? 1 : -1);
    if (n > 6) n -= 12; if (n < -6) n += 12;
    setTransp(s.id, n);
    const box = stage.querySelector('.stage-text'), top = box ? box.scrollTop : 0, sc = st.scroll;
    drawStage();
    const nb = stage.querySelector('.stage-text'); if (nb) nb.scrollTop = top;
    if (sc) { st.scroll = sc; startScroll(); markScroll(); }
    return;
  }
  if (a === 'scroll') {
    st.scroll = (st.scroll + 1) % SCROLL_SPEEDS.length;
    if (st.scroll) startScroll(); else stopScroll();
    markScroll();
  }
}
function markScroll() {
  const b = stage.querySelector('[data-st="scroll"]'); if (!b) return;
  b.textContent = st.scroll ? '⏵' + st.scroll : '⏵';
  b.classList.toggle('primary', !!st.scroll);
}

let touchX = null, touchY = null, swiped = false;
stage.addEventListener('touchstart', e => { touchX = e.touches[0].clientX; touchY = e.touches[0].clientY; swiped = false; }, { passive: true });
stage.addEventListener('touchend', e => {
  if (touchX === null) return;
  const dx = e.changedTouches[0].clientX - touchX, dy = e.changedTouches[0].clientY - touchY;
  if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) { swiped = true; stageGo(dx < 0 ? 1 : -1); }
  touchX = null;
});
stage.addEventListener('click', e => {
  if (e.target.closest('[data-stage-close]')) { closeStage(); return; }
  if (e.target.closest('a')) return; // linkovi za tekst/akorde se otvaraju, ne mijenjaju pjesmu
  const b = e.target.closest('[data-st]');
  if (b) { if (!b.disabled) stageAction(b.dataset.st); return; }
  if (swiped) { swiped = false; return; }
  if (stage.classList.contains('textmode')) return; // u tekstu tap ne mijenja pjesmu (da ne promaši dok skrolaš)
  stageGo(e.clientX < window.innerWidth * 0.33 ? -1 : 1);
});
document.addEventListener('keydown', e => {
  if (!modal.classList.contains('hidden')) { if (e.key === 'Escape') { closeModal(); } return; }
  if (stage.classList.contains('hidden')) return;
  if (['ArrowRight', 'Enter'].includes(e.key)) { e.preventDefault(); stageGo(1); }
  else if (['ArrowLeft', 'Backspace'].includes(e.key)) { e.preventDefault(); stageGo(-1); }
  else if (['ArrowDown', 'PageDown', ' '].includes(e.key)) { e.preventDefault(); stagePage(1); }
  else if (['ArrowUp', 'PageUp'].includes(e.key)) { e.preventDefault(); stagePage(-1); }
  else if (e.key === 'Escape') closeStage();
});


/* ---------- drag & drop redoslijeda u setlisti (prst i miš) ---------- */
let drag = null;
view.addEventListener('pointerdown', e => {
  const h = e.target.closest('[data-handle]'); if (!h) return;
  const l = ui.setlistId && setlistById(ui.setlistId); if (!l) return;
  const row = h.closest('[data-idx]'); if (!row) return;
  e.preventDefault();
  try { h.setPointerCapture(e.pointerId); } catch (err) { /* stariji browseri */ }
  const rows = [...view.querySelectorAll('#setlist-rows > [data-idx]')];
  const from = rows.indexOf(row);
  drag = {
    l, h, row, rows, from, to: from, startY: e.clientY, lastY: e.clientY, scroll0: view.scrollTop,
    mids: rows.map(r => { const b = r.getBoundingClientRect(); return b.top + view.scrollTop + b.height / 2; }),
    height: row.getBoundingClientRect().height, timer: null
  };
  row.classList.add('dragging');
  rows.forEach(r => { if (r !== row) r.classList.add('shifting'); });
  drag.timer = setInterval(dragAutoScroll, 16);
});
function dragUpdate() {
  const d = drag; if (!d) return;
  const dy = d.lastY - d.startY + (view.scrollTop - d.scroll0);
  d.row.style.transform = `translateY(${dy}px)`;
  const center = d.mids[d.from] + dy;
  let to = 0;
  d.mids.forEach((m, i) => { if (i !== d.from && m < center) to++; });
  d.to = to;
  d.rows.forEach((r, i) => {
    if (i === d.from) return;
    let shift = 0;
    if (d.from < d.to && i > d.from && i <= d.to) shift = -d.height;
    if (d.to < d.from && i >= d.to && i < d.from) shift = d.height;
    r.style.transform = shift ? `translateY(${shift}px)` : '';
  });
}
function dragAutoScroll() {
  if (!drag) return;
  const b = view.getBoundingClientRect(), edge = 70;
  let v = 0;
  if (drag.lastY < b.top + edge) v = -Math.ceil((b.top + edge - drag.lastY) / 6);
  else if (drag.lastY > b.bottom - edge) v = Math.ceil((drag.lastY - (b.bottom - edge)) / 6);
  if (v) { view.scrollTop += v; dragUpdate(); }
}
view.addEventListener('pointermove', e => { if (!drag) return; e.preventDefault(); drag.lastY = e.clientY; dragUpdate(); });
function dragEnd() {
  const d = drag; if (!d) return;
  drag = null; clearInterval(d.timer);
  // Indeksi redova = indeksi u setlisti (svaka stavka je jedan red)
  if (d.to !== d.from) {
    const [it] = d.l.items.splice(d.from, 1);
    d.l.items.splice(d.to, 0, it);
    save();
  }
  dragJustEnded = true; setTimeout(() => { dragJustEnded = false; }, 50);
  render();
}
let dragJustEnded = false;
view.addEventListener('pointerup', dragEnd);
view.addEventListener('pointercancel', dragEnd);

/* ---------- klikovi u glavnom prikazu ---------- */
document.addEventListener('click', async e => {
  if (!stage.classList.contains('hidden') || e.target.closest('#modal')) return;
  if (e.target.closest('[data-handle]') || dragJustEnded) return;
  const t = e.target;
  const act = t.closest('[data-act]')?.dataset.act;
  const l = ui.setlistId && setlistById(ui.setlistId);

  if (act === 'new-song') return editSong(null);
  if (act === 'select-on') { ui.editMode = false; return setSelectMode(true); }
  if (act === 'select-off') return setSelectMode(false);
  if (act === 'stage-filtered') {
    const list = filteredSongs();
    if (list.length > 400) return toast('Previše pjesama – suzi pretragu ili filtere');
    return openStage(list.map(s => ({ s: s.id })), 0);
  }
  if (act === 'new-setlist') { const nl = await newSetlist(); if (nl) { ui.setlistId = nl.id; render(); } return; }
  if (act === 'stage-list' && l) return openStage(l.items, 0);
  if (act === 'pick' && l) return pickSongs();
  if (act === 'suggest' && l) return suggestForSetlist(l);
  if (act === 'pause' && l) { const p = await inputBox('Pauza / napomena', 'Pauza', 'Dodaj'); if (p) { l.items.push({ p }); save(); render(); } return; }
  if (act === 'edit-mode') { ui.editMode = !ui.editMode; return render(); }
  if (act === 'rename' && l) { const n = await inputBox('Naziv setliste', l.naziv); if (n) { l.naziv = n; save(); render(); } return; }
  if (act === 'dup' && l) {
    const n = await inputBox('Naziv kopije', l.naziv + ' (kopija)', 'Kopiraj'); if (!n) return;
    const c = { id: uid('l'), naziv: n, created: Date.now(), items: l.items.map(i => ({ ...i })) };
    db.setlists.unshift(c); ui.setlistId = c.id; save(); render(); return toast('Setlista kopirana');
  }
  if (act === 'del-list' && l) {
    if (await confirmBox(`Obrisati setlistu „${l.naziv}“?`, 'Obriši', true)) {
      db.setlists = db.setlists.filter(x => x.id !== l.id); ui.setlistId = null; save(); render();
    }
    return;
  }
  if (act === 'export') return exportData();
  if (act === 'import') return $('#importFile').click();
  if (act === 'reset') return resetSongs();

  const stageList = t.closest('[data-stage-list]');
  if (stageList) { const sl = setlistById(stageList.dataset.stageList); if (sl) openStage(sl.items, 0); return; }
  const openList = t.closest('[data-open-list]');
  if (openList) { ui.setlistId = openList.dataset.openList; ui.editMode = false; selectMode = false; selected.clear(); render(); view.scrollTop = 0; return; }

  if (l && ui.editMode) {
    const up = t.closest('[data-up]'), down = t.closest('[data-down]'), rm = t.closest('[data-rm]');
    const swap = (a, b) => { [l.items[a], l.items[b]] = [l.items[b], l.items[a]]; save(); render(); };
    if (up) return swap(+up.dataset.up, +up.dataset.up - 1);
    if (down) return swap(+down.dataset.down, +down.dataset.down + 1);
    if (rm) { l.items.splice(+rm.dataset.rm, 1); save(); return render(); }
    return;
  }
  if (l && selectMode) {
    const row = t.closest('[data-sid]'); if (!row) return;
    const id = row.dataset.sid;
    selected.has(id) ? selected.delete(id) : selected.add(id);
    return render();
  }
  if (l) {
    const row = t.closest('[data-idx]');
    if (row) return openStage(l.items, +row.dataset.idx);
  }
  const songRow = t.closest('[data-song]');
  if (songRow && selectMode) {
    const id = songRow.dataset.song;
    selected.has(id) ? selected.delete(id) : selected.add(id);
    const on = selected.has(id), c = songRow.querySelector('.check');
    songRow.classList.toggle('sel', on); c.classList.toggle('on', on); c.textContent = on ? '✓' : '';
    return renderBulkBar();
  }
  if (songRow) return openSong(songRow.dataset.song);
});

/* ---------- offline ---------- */
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

// Veza za sync.js (ES modul)
window.EncoreApp = {
  get db() { return db; },
  set db(v) { db = v; },
  saveLocal, refresh: refreshFromRemote, toast, confirmBox, inputBox, esc, render,
  loadSeed, get tab() { return ui.tab; }
};

init();
