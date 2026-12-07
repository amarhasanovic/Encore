'use strict';
/* Repertoar – PWA za repertoar i setliste benda.
   Svi podaci se čuvaju lokalno na uređaju (localStorage). Backup: Više → Izvezi. */

const KEY = 'repertoar.v1';
const UI_KEY = 'repertoar.ui';
const ZANROVI = ['Zabavna', 'Urbano (pop-folk)', 'Narodno', 'Kafana / starogradske / sevdah'];
const TEMPA = ['Brza', 'Srednja', 'Spora'];
const VOKALI = ['Muški', 'Ženski', 'Duet', 'Oboje'];

let db = { version: 1, songs: [], setlists: [] };
let ui = { tab: 'pjesme', q: '', f: { zanr: '', tempo: '', vokal: '', lista: '', ton: '' }, sort: 'naslov', setlistId: null, editMode: false };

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

function save() {
  try { localStorage.setItem(KEY, JSON.stringify(db)); }
  catch (e) { toast('Greška pri snimanju: ' + e.message); }
}
function saveUi() {
  try { localStorage.setItem(UI_KEY, JSON.stringify({ tab: ui.tab, setlistId: ui.setlistId, f: ui.f, sort: ui.sort })); } catch (e) { /* nije bitno */ }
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
  sheet.innerHTML = html; modal.classList.remove('hidden'); sheet.scrollTop = 0; modalOnClose = onClose || null;
}
function closeModal() {
  modal.classList.add('hidden'); sheet.innerHTML = '';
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
  ui.f = Object.assign({ zanr: '', tempo: '', vokal: '', lista: '', ton: '' }, ui.f);
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  render();
}

/* ---------- navigacija ---------- */
document.querySelectorAll('.tabbar button').forEach(b => b.addEventListener('click', () => {
  if (ui.tab === b.dataset.tab && b.dataset.tab === 'setliste') ui.setlistId = null;
  if (ui.tab !== b.dataset.tab) { selectMode = false; selected.clear(); }
  ui.tab = b.dataset.tab; ui.editMode = false; render(); view.scrollTop = 0;
}));
$('#back').addEventListener('click', () => { ui.setlistId = null; ui.editMode = false; render(); });

function setHeader(title, actionsHtml = '', back = false) {
  $('#title').textContent = title;
  $('#topActions').innerHTML = actionsHtml;
  $('#back').classList.toggle('hidden', !back);
}

function render() {
  document.querySelectorAll('.tabbar button').forEach(b => b.classList.toggle('active', b.dataset.tab === ui.tab));
  if (ui.tab === 'pjesme') renderPjesme();
  else if (ui.tab === 'setliste') ui.setlistId && setlistById(ui.setlistId) ? renderSetlist() : renderSetliste();
  else renderVise();
  renderBulkBar();
  saveUi();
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
  return `${s.tonalitet ? `<span class="badge">${esc(s.tonalitet)}</span>` : ''}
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
  renderPjesme();
}

function renderBulkBar() {
  const bar = $('#bulkbar');
  bar.classList.toggle('hidden', !(selectMode && ui.tab === 'pjesme'));
  if (!selectMode) return;
  const n = selected.size;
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
      <label>Izvođač<input name="izvodjac" placeholder="${keep}" autocomplete="off"></label>
      <label>Dodaj u liste (odvojene zarezom)<input name="addListe" list="listeOpts" placeholder="npr. Svadbe" autocomplete="off"></label>
      <label>Ukloni iz liste<select name="rmLista"><option value="">${keep}</option>${liste.map(l => `<option>${esc(l)}</option>`).join('')}</select></label>
      <label>Napomena<input name="napomena" placeholder="${keep}" autocomplete="off"></label>
      <datalist id="listeOpts">${liste.map(l => `<option value="${esc(l)}">`).join('')}</datalist>
      <div class="btnrow"><button class="btn primary">Primijeni na ${ids.length}</button><button type="button" class="btn" data-close>Odustani</button></div>
    </form>`);
  sheet.querySelectorAll('[data-close]').forEach(b => b.onclick = closeModal);
  sheet.querySelector('form').onsubmit = e => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const sel = k => { const v = fd.get(k); return v === '__clear' ? '' : (v || null); };
    const txt = k => { const v = fd.get(k).trim(); return v ? v : null; };
    const ch = { zanr: sel('zanr'), tempo: sel('tempo'), vokal: sel('vokal'), tonalitet: txt('tonalitet'), ritam: txt('ritam'), izvodjac: txt('izvodjac'), napomena: txt('napomena') };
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
  $('#clearF').addEventListener('click', () => { ui.q = ''; ui.f = { zanr: '', tempo: '', vokal: '', lista: '', ton: '' }; renderPjesme(); saveUi(); });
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
      <label>Izvođač<input name="izvodjac" value="${esc(s.izvodjac)}" autocomplete="off"></label>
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
  sheet.querySelector('form').onsubmit = e => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const data = {
      naslov: fd.get('naslov').trim(), izvodjac: fd.get('izvodjac').trim(), tonalitet: fd.get('tonalitet').trim(),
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
  setHeader(l.naziv, `<button class="btn primary" data-act="stage-list" ${l.items.length ? '' : 'disabled'}>▶ Bina</button>`, true);
  const edit = ui.editMode;
  let n = 0;
  const rows = l.items.map((it, i) => {
    const controls = edit ? `<div class="reorder">
        <button class="btn" data-up="${i}" ${i === 0 ? 'disabled' : ''} aria-label="Gore">↑</button>
        <button class="btn" data-down="${i}" ${i === l.items.length - 1 ? 'disabled' : ''} aria-label="Dole">↓</button>
        <button class="btn danger" data-rm="${i}" aria-label="Ukloni">✕</button></div>` : '';
    if (it.p !== undefined) {
      return `<li class="row pause" data-idx="${i}"><span class="num">—</span><div class="main"><div class="t">${esc(it.p || 'Pauza')}</div></div>${controls}</li>`;
    }
    const s = songById(it.s); n++;
    if (!s) return `<li class="row" data-idx="${i}"><span class="num">${n}</span><div class="main"><div class="t">(obrisana pjesma)</div></div>${controls}</li>`;
    return `<li class="row" data-idx="${i}"><span class="num">${n}</span>
      <div class="main"><div class="t">${esc(s.naslov)}</div><div class="a">${esc(s.izvodjac || '—')}${s.ritam ? ' · ' + esc(s.ritam) : ''}</div></div>
      ${edit ? controls : `<div class="meta">${songMeta(s)}</div>`}</li>`;
  }).join('');
  view.innerHTML = `
    <div class="setlist-head">
      <button class="btn primary small" data-act="pick">+ Pjesme</button>
      <button class="btn small" data-act="pause">+ Pauza</button>
      <button class="btn small" data-act="edit-mode">${edit ? 'Gotovo' : 'Redoslijed'}</button>
      <button class="btn small" data-act="rename">Preimenuj</button>
      <button class="btn small" data-act="dup">Kopiraj</button>
      <button class="btn small danger" data-act="del-list">Obriši</button>
    </div>
    ${l.items.length ? `<ul class="list">${rows}</ul>` : `<div class="empty"><p>Setlista je prazna.</p><button class="btn primary" data-act="pick">+ Dodaj pjesme</button></div>`}`;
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
    <div class="section"><h2>Backup</h2>
      <p>Podaci su sačuvani samo na ovom uređaju. Izvezi backup povremeno, a preko istog fajla prebaciš repertoar na drugi iPad ili iPhone, ili ga pošalješ ostatku benda.</p>
      <div class="btnrow">
        <button class="btn primary" data-act="export">Izvezi backup</button>
        <button class="btn" data-act="import">Uvezi backup</button>
        <input type="file" id="importFile" accept=".json,application/json" class="hidden">
      </div></div>
    <div class="section"><h2>Početni spisak</h2>
      <p>Vraća pjesme na spisak iz Excela. Tvoje izmjene i dodane pjesme se brišu, setliste ostaju.</p>
      <button class="btn danger" data-act="reset">Vrati početni spisak</button></div>
    <div class="section"><h2>Na bini</h2>
      <p>Tap desno ili swipe ulijevo = sljedeća pjesma, tap lijevo ili swipe udesno = prethodna. Bluetooth pedala koja šalje strelice ili Page Up/Down radi isto. Ekran se ne gasi dok je bina otvorena.</p></div>
    <div class="section"><h2>Instalacija</h2>
      <p>U Safariju: Share → Add to Home Screen. Nakon prvog otvaranja aplikacija radi i bez interneta.</p></div>`;
  $('#importFile').addEventListener('change', importFile);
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
    if (!await confirmBox(`Uvesti ${songs.length} pjesama i ${setlists.length} setlista? Trenutni podaci na ovom uređaju se zamjenjuju.`, 'Uvezi', true)) return;
    db = { version: 1, songs, setlists }; save(); ui.setlistId = null; render(); toast('Backup uvezen');
  } catch (err) { toast('Greška: ' + err.message); }
}

async function resetSongs() {
  if (!await confirmBox('Vratiti pjesme na početni spisak? Izmjene pjesama se brišu.', 'Vrati', true)) return;
  try {
    db.songs = await loadSeed();
    const ids = new Set(db.songs.map(s => s.id));
    db.setlists.forEach(l => l.items = l.items.filter(i => i.p !== undefined || ids.has(i.s)));
    save(); render(); toast('Početni spisak vraćen');
  } catch (e) { toast(e.message); }
}

/* ---------- BINA (stage mode) ---------- */
const stage = $('#stage');
let st = { items: [], i: 0, wake: null };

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
  stage.classList.add('hidden');
  if (st.wake) { st.wake.release().catch(() => {}); st.wake = null; }
}
function itemLabel(it) {
  if (!it) return '';
  if (it.p !== undefined) return it.p || 'Pauza';
  const s = songById(it.s); return s ? s.naslov : '(obrisana)';
}
function drawStage() {
  const it = st.items[st.i], next = st.items[st.i + 1];
  const total = st.items.length;
  let body;
  if (it.p !== undefined) {
    body = `<div class="stage-body stage-pause"><div class="stage-title">${esc(it.p || 'Pauza')}</div></div>`;
  } else {
    const s = songById(it.s) || { naslov: '(obrisana pjesma)' };
    const badges = [
      s.tonalitet && ['Tonalitet', s.tonalitet],
      (s.bpm || s.tempo) && ['Tempo', s.bpm ? s.bpm + ' BPM' : s.tempo],
      s.ritam && ['Ritam', s.ritam]
    ].filter(Boolean);
    body = `<div class="stage-body">
      <div class="stage-title">${esc(s.naslov)}</div>
      <div class="stage-artist">${esc(s.izvodjac || '')}${s.vokal ? ' · ' + esc(s.vokal) + ' vokal' : ''}</div>
      ${badges.length ? `<div class="stage-badges">${badges.map(([k, v]) => `<div class="stage-badge"><span>${k}</span><b>${esc(v)}</b></div>`).join('')}</div>` : ''}
      ${s.napomena ? `<div class="stage-note">${esc(s.napomena)}</div>` : ''}
    </div>`;
  }
  stage.innerHTML = `
    <div class="stage-top"><span>${st.i + 1} / ${total}</span><button class="btn" data-stage-close>✕ Zatvori</button></div>
    ${body}
    <div class="stage-next"><span>${st.i > 0 ? '‹ ' + esc(itemLabel(st.items[st.i - 1])) : ''}</span>
      <span>${next ? 'Sljedeća: <b>' + esc(itemLabel(next)) + '</b> ›' : '<b>Kraj setliste</b>'}</span></div>`;
}
function stageGo(d) {
  const n = st.i + d;
  if (n < 0 || n >= st.items.length) return;
  st.i = n; drawStage();
}

let touchX = null, touchY = null, swiped = false;
stage.addEventListener('touchstart', e => { touchX = e.touches[0].clientX; touchY = e.touches[0].clientY; swiped = false; }, { passive: true });
stage.addEventListener('touchend', e => {
  if (touchX === null) return;
  const dx = e.changedTouches[0].clientX - touchX, dy = e.changedTouches[0].clientY - touchY;
  if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) { swiped = true; stageGo(dx < 0 ? 1 : -1); }
  touchX = null;
});
stage.addEventListener('click', e => {
  if (e.target.closest('[data-stage-close]')) { closeStage(); return; }
  if (swiped) { swiped = false; return; }
  stageGo(e.clientX < window.innerWidth * 0.33 ? -1 : 1);
});
document.addEventListener('keydown', e => {
  if (stage.classList.contains('hidden')) { if (e.key === 'Escape' && !modal.classList.contains('hidden')) closeModal(); return; }
  if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'].includes(e.key)) { e.preventDefault(); stageGo(1); }
  else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'].includes(e.key)) { e.preventDefault(); stageGo(-1); }
  else if (e.key === 'Escape') closeStage();
});

/* ---------- klikovi u glavnom prikazu ---------- */
document.addEventListener('click', async e => {
  if (!stage.classList.contains('hidden') || e.target.closest('#modal')) return;
  const t = e.target;
  const act = t.closest('[data-act]')?.dataset.act;
  const l = ui.setlistId && setlistById(ui.setlistId);

  if (act === 'new-song') return editSong(null);
  if (act === 'select-on') return setSelectMode(true);
  if (act === 'select-off') return setSelectMode(false);
  if (act === 'stage-filtered') {
    const list = filteredSongs();
    if (list.length > 400) return toast('Previše pjesama – suzi pretragu ili filtere');
    return openStage(list.map(s => ({ s: s.id })), 0);
  }
  if (act === 'new-setlist') { const nl = await newSetlist(); if (nl) { ui.setlistId = nl.id; render(); } return; }
  if (act === 'stage-list' && l) return openStage(l.items, 0);
  if (act === 'pick' && l) return pickSongs();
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
  if (openList) { ui.setlistId = openList.dataset.openList; ui.editMode = false; render(); view.scrollTop = 0; return; }

  if (l && ui.editMode) {
    const up = t.closest('[data-up]'), down = t.closest('[data-down]'), rm = t.closest('[data-rm]');
    const swap = (a, b) => { [l.items[a], l.items[b]] = [l.items[b], l.items[a]]; save(); render(); };
    if (up) return swap(+up.dataset.up, +up.dataset.up - 1);
    if (down) return swap(+down.dataset.down, +down.dataset.down + 1);
    if (rm) { l.items.splice(+rm.dataset.rm, 1); save(); return render(); }
    return;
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

init();
