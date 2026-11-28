import * as C from './core.js';

const LS = 'noteshub.v1';
const CFG = 'noteshub.cfg';
const $ = (id) => document.getElementById(id);

let notes = [];
try { notes = JSON.parse(localStorage.getItem(LS) || '[]'); } catch { /* leerer Start */ }
let cfg = {};
try { cfg = JSON.parse(localStorage.getItem(CFG) || '{}'); } catch { /* Standard */ }

const ui = { filter: 'all', q: '', sel: new Set(), open: null };

// ---------- Helfer ----------

function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v;
    else if (k in e) e[k] = v;
    else e.setAttribute(k, v);
  }
  e.append(...kids.flat().filter((x) => x != null && x !== false));
  return e;
}

let toastTimer;
function toast(msg, ms = 4000) {
  $('toast').textContent = msg;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($('toast').hidden = true), ms);
}

const fmtDate = (t) => new Date(t).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: '2-digit' });
const byId = (id) => notes.find((n) => n.id === id);
const live = () => notes.filter((n) => !n.deleted);
const saveCfg = () => localStorage.setItem(CFG, JSON.stringify(cfg));

function save(andSync = true) {
  try { localStorage.setItem(LS, JSON.stringify(notes)); } catch { toast('Speicher des Browsers ist voll – bitte Sicherung anlegen.'); }
  if (andSync) scheduleSync();
}

function touch(n) {
  n.updated = n.mod = Date.now();
  save();
}

// ---------- Abgleich mit dem Server ----------

let syncTimer;
let syncing = false;
let syncMode = 'unknown'; // ok | auth | local | offline

function setSync(mode) {
  syncMode = mode;
  const txt = { ok: '● abgeglichen', auth: '○ Token fehlt', local: '○ nur dieses Gerät', offline: '○ offline' }[mode] || '';
  $('sync').textContent = txt;
  $('set-status').textContent = {
    ok: 'Verbunden. Notizen werden zwischen allen Geräten abgeglichen.',
    auth: 'Der Server verlangt ein Zugangs-Token. Es steht in der Startmeldung des Servers.',
    local: 'Kein Server gefunden. Notizen liegen nur in diesem Browser.',
    offline: 'Server nicht erreichbar. Änderungen werden später abgeglichen.',
  }[mode] || '';
}

function scheduleSync(delay = 1200) {
  if (syncMode === 'local') return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(sync, delay);
}

async function sync() {
  if (syncing) return scheduleSync();
  syncing = true;
  try {
    const r = await fetch('api/sync', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + (cfg.token || '') },
      body: JSON.stringify({ notes }),
    });
    if (r.status === 401) return setSync('auth');
    if (!r.ok) return setSync('local');
    const data = await r.json();
    notes = C.mergeStates(notes, data.notes || []);
    save(false);
    setSync('ok');
    renderGrid();
  } catch {
    setSync('offline');
  } finally {
    syncing = false;
  }
}

// ---------- Übersicht ----------

function matches(n) {
  if (ui.filter === 'lists' && !n.items.length) return false;
  if (ui.filter === 'notes' && n.items.length) return false;
  if (ui.filter.startsWith('src:') && !n.sources.some((s) => s.source === ui.filter.slice(4))) return false;
  if (!ui.q) return true;
  const hay = [n.title, n.text, ...n.items.map((i) => i.text), ...n.tags].join('\n').toLowerCase();
  return ui.q.toLowerCase().split(/\s+/).every((w) => hay.includes(w));
}

function renderChips() {
  const all = live();
  const used = Object.keys(C.SOURCES).filter((s) => all.some((n) => n.sources.some((x) => x.source === s)));
  const defs = [['all', 'Alle'], ['lists', 'Listen'], ['notes', 'Notizen'], ...used.map((s) => ['src:' + s, C.SOURCES[s]])];
  if (!defs.some((d) => d[0] === ui.filter)) ui.filter = 'all';
  $('chips').replaceChildren(
    ...defs.map(([key, label]) =>
      h('button', { class: 'chip', 'aria-pressed': String(ui.filter === key), onclick: () => { ui.filter = key; renderGrid(); } }, label),
    ),
  );
}

function badges(n) {
  const seen = [...new Set(n.sources.map((s) => s.source))];
  return seen.map((s) => h('span', { class: 'badge ' + s }, C.SOURCES[s] || s));
}

function card(n) {
  const open = n.items.filter((i) => !i.done);
  const shown = [...open, ...n.items.filter((i) => i.done)].slice(0, 7);
  const first = n.text.split('\n')[0];
  const title = n.title || (n.items.length ? 'Liste' : first.slice(0, 60)) || 'Ohne Titel';
  const body = n.title || n.items.length ? n.text : n.text.slice(first.length).trim();
  return h(
    'article',
    { class: 'card' + (ui.sel.has(n.id) ? ' sel' : ''), onclick: () => openEditor(n.id) },
    h(
      'div',
      { class: 'head' },
      h('h2', {}, title),
      h('input', {
        type: 'checkbox',
        checked: ui.sel.has(n.id),
        'aria-label': 'Auswählen',
        onclick: (e) => e.stopPropagation(),
        onchange: (e) => { e.target.checked ? ui.sel.add(n.id) : ui.sel.delete(n.id); renderGrid(); },
      }),
    ),
    shown.length > 0 &&
      h(
        'ul',
        {},
        shown.map((i) =>
          h(
            'li',
            { class: i.done ? 'done' : '' },
            h('input', {
              type: 'checkbox',
              checked: i.done,
              'aria-label': i.text,
              onclick: (e) => e.stopPropagation(),
              onchange: (e) => { i.done = e.target.checked; touch(n); renderGrid(); },
            }),
            h('span', {}, i.text),
          ),
        ),
      ),
    n.items.length > shown.length && h('div', { class: 'more' }, `+ ${n.items.length - shown.length} weitere`),
    body && h('p', {}, body),
    h(
      'div',
      { class: 'meta' },
      badges(n),
      n.tags.map((t) => h('span', { class: 'tag' }, t)),
      h('span', {}, n.items.length ? `${n.items.length - open.length}/${n.items.length} erledigt · ` : '', fmtDate(n.updated)),
    ),
  );
}

function renderGrid() {
  renderChips();
  for (const id of [...ui.sel]) if (!byId(id) || byId(id).deleted) ui.sel.delete(id);
  const list = live().filter(matches).sort((a, b) => b.updated - a.updated);
  if (list.length) $('grid').replaceChildren(...list.map(card));
  else {
    $('grid').replaceChildren(
      h(
        'div',
        { class: 'empty' },
        h('b', {}, live().length ? 'Nichts gefunden' : 'Noch keine Notizen'),
        live().length ? 'Suche oder Filter anpassen.' : 'Über „Import“ Notizen aus anderen Apps einsammeln oder eine neue Liste anlegen.',
      ),
    );
  }
  $('selbar').hidden = ui.sel.size === 0;
  $('selcount').textContent = `${ui.sel.size} ausgewählt`;
  $('sel-merge').hidden = ui.sel.size < 2;
}

// ---------- Editor ----------

function newNote(asList) {
  const n = C.normalize({ title: asList ? 'Einkauf' : '', text: '' });
  notes.push(n);
  openEditor(n.id, true);
}

function openEditor(id, fresh = false) {
  const n = byId(id);
  if (!n) return;
  ui.open = id;
  $('ed-title').value = n.title;
  $('ed-text').value = n.text;
  $('ed-add').value = '';
  $('ed-meta').replaceChildren(...badges(n), h('span', {}, 'geändert ' + fmtDate(n.updated)));
  renderItems();
  $('editor').showModal();
  (fresh ? $('ed-title') : $('ed-add')).focus();
  if (fresh) $('ed-title').select();
}

function renderItems() {
  const n = byId(ui.open);
  if (!n) return;
  $('ed-items').replaceChildren(
    ...n.items.map((i) =>
      h(
        'div',
        { class: 'it' + (i.done ? ' done' : '') },
        h('input', { type: 'checkbox', checked: i.done, 'aria-label': 'Erledigt', onchange: (e) => { i.done = e.target.checked; touch(n); renderItems(); } }),
        h('input', { type: 'text', value: i.text, 'aria-label': 'Listenpunkt', oninput: (e) => { i.text = e.target.value; touch(n); } }),
        h('button', { class: 'ghost', 'aria-label': 'Punkt entfernen', onclick: () => { n.items = n.items.filter((x) => x !== i); touch(n); renderItems(); } }, '✕'),
      ),
    ),
  );
  $('ed-clear').hidden = !n.items.some((i) => i.done);
  $('ed-tolist').hidden = !n.text.trim();
}

function closeEditor() {
  const n = byId(ui.open);
  ui.open = null;
  if (n) {
    n.items = n.items.filter((i) => i.text.trim());
    if (C.isEmpty(n)) notes = notes.filter((x) => x !== n); // nie befüllt: spurlos verwerfen
    save();
  }
  if ($('editor').open) $('editor').close();
  renderGrid();
}

function addItems(value) {
  const n = byId(ui.open);
  const parts = value.split(',').map((s) => s.trim()).filter(Boolean);
  if (!n || !parts.length) return;
  for (const t of parts) n.items.push({ id: C.uid(), text: t, done: false });
  touch(n);
  renderItems();
}

function removeNotes(ids) {
  notes = notes.map((n) => (ids.includes(n.id) ? C.tombstone(n) : n));
  save();
}

// ---------- Sprachbefehle ----------

const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
let rec = null;

function toggleMic() {
  if (rec) return rec.stop();
  rec = new Speech();
  rec.lang = 'de-DE';
  rec.interimResults = false;
  rec.onresult = (e) => {
    const said = e.results[0][0].transcript;
    const n = byId(ui.open);
    if (!n) return;
    const msg = C.applyVoice(n, C.parseVoice(said));
    touch(n);
    renderItems();
    toast(`„${said}“ → ${msg}`);
  };
  rec.onerror = (e) => toast(e.error === 'not-allowed' ? 'Mikrofon-Zugriff wurde nicht erlaubt.' : 'Nichts verstanden.');
  rec.onend = () => { rec = null; $('mic').classList.remove('on'); };
  $('mic').classList.add('on');
  rec.start();
}

// ---------- Import ----------

/** HTML (OneNote-Seite, Evernote-Inhalt, exportierte Notiz) -> Text und Checkboxen. */
function htmlToRaw(html, fallbackTitle = '') {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const BLOCK = /^(P|DIV|LI|H[1-6]|TR|UL|OL|TABLE|BLOCKQUOTE|PRE|SECTION|ARTICLE)$/;
  const lines = [];
  const items = [];
  let buf = '';
  let todo = null;
  const flush = () => {
    const t = buf.replace(/\s+/g, ' ').trim();
    if (t) todo ? items.push({ text: t, done: todo.done }) : lines.push(t);
    buf = '';
    todo = null;
  };
  const walk = (node) => {
    for (const c of node.childNodes) {
      if (c.nodeType === 3) { buf += c.nodeValue; continue; }
      if (c.nodeType !== 1 || /^(SCRIPT|STYLE|TITLE)$/.test(c.tagName)) continue;
      const block = BLOCK.test(c.tagName);
      if (block || c.tagName === 'BR') flush();
      const tag = c.getAttribute('data-tag') || '';
      if (tag.split(',').some((t) => t.trim().startsWith('to-do'))) todo = { done: tag.includes('completed') };
      if (c.tagName === 'EN-TODO') todo = { done: c.getAttribute('checked') === 'true' };
      if (c.tagName === 'INPUT' && c.type === 'checkbox') todo = { done: c.hasAttribute('checked') };
      walk(c);
      if (block) flush();
    }
  };
  walk(doc.body);
  flush();
  const title = (doc.title || '').trim() || fallbackTitle;
  if (lines[0] === title) lines.shift();
  return { title, text: lines.join('\n'), items };
}

function parseEnex(xml) {
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  const time = (s) => (s || '').replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/, '$1-$2-$3T$4:$5:$6Z');
  return [...doc.querySelectorAll('note')].map((n) => {
    const get = (t) => n.querySelector(':scope > ' + t)?.textContent || '';
    const raw = htmlToRaw(get('content'));
    return {
      ...raw,
      title: get('title'),
      sourceId: get('title') + '|' + get('created'),
      tags: [...n.querySelectorAll(':scope > tag')].map((t) => t.textContent),
      created: time(get('created')),
      updated: time(get('updated')),
    };
  });
}

/** Eine Datei beliebigen Formats -> [{source, raw}] */
async function readEntry(name, getText, fallbackSource, modified = 0) {
  const ext = name.toLowerCase().split('.').pop();
  const text = await getText();
  const base = name.replace(/^.*\//, '').replace(/\.[^.]+$/, '');
  if (ext === 'json') {
    let obj;
    try { obj = JSON.parse(text); } catch { return []; }
    const r = C.parseJsonExport(obj, name);
    return r ? r.raws.map((raw) => ({ source: r.source, raw })) : [];
  }
  if (ext === 'enex') return parseEnex(text).map((raw) => ({ source: 'evernote', raw }));
  if (ext === 'csv') {
    const raw = C.parseTodoistCsv(text, name);
    return raw ? [{ source: 'todoist', raw }] : [];
  }
  if (ext === 'html' || ext === 'htm') return [{ source: fallbackSource, raw: { ...htmlToRaw(text, base), updated: modified } }];
  if (['txt', 'md', 'markdown'].includes(ext)) return [{ source: fallbackSource, raw: C.parseTextFile(name, text, modified) }];
  return [];
}

async function importFiles(fileList, fallbackSource) {
  const found = [];
  let unknown = 0;
  for (const f of fileList) {
    try {
      if (f.name.toLowerCase().endsWith('.zip')) {
        // HTML im ZIP auslassen: Google Takeout legt jede Notiz zusätzlich als HTML ab.
        const entries = await C.unzip(await f.arrayBuffer(), (n) => /\.(json|enex|csv|txt|md|markdown)$/i.test(n));
        for (const e of entries) found.push(...(await readEntry(e.name, () => e.text(), fallbackSource)));
      } else {
        const got = await readEntry(f.name, () => f.text(), fallbackSource, f.lastModified);
        if (!got.length) unknown++;
        found.push(...got);
      }
    } catch (err) {
      toast(`${f.name}: ${err.message}`);
      return;
    }
  }
  applyImport(found.map(({ source, raw }) => C.normalize(raw, source)), unknown);
}

function applyImport(incoming, unknown = 0) {
  const r = C.importNotes(notes, incoming);
  notes = r.notes;
  save();
  renderGrid();
  const s = r.stats;
  const parts = [`${s.added} neu`];
  if (s.updated) parts.push(`${s.updated} aktualisiert`);
  if (s.duplicates) parts.push(`${s.duplicates} Dubletten zusammengeführt`);
  if (s.skipped) parts.push(`${s.skipped} unverändert`);
  if (unknown) parts.push(`${unknown} Dateien nicht erkannt`);
  toast('Import: ' + parts.join(' · '), 7000);
  if (s.added || s.updated || s.duplicates) $('import').close();
}

// ---------- Microsoft (OneNote, To Do) über Graph ----------

const MS_AUTH = 'https://login.microsoftonline.com/common/oauth2/v2.0';
const redirectUri = () => location.origin + location.pathname;
const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function msLogin() {
  const clientId = $('ms-client').value.trim();
  const want = [$('ms-todo').checked && 'todo', $('ms-onenote').checked && 'onenote'].filter(Boolean);
  if (!clientId) return toast('Bitte zuerst die Anwendungs-ID eintragen.');
  if (!want.length) return toast('Bitte To Do oder OneNote auswählen.');
  if (!crypto.subtle) return toast('Die Microsoft-Anmeldung funktioniert nur über HTTPS oder localhost.');
  cfg.msClient = clientId;
  saveCfg();
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(48)));
  const state = b64url(crypto.getRandomValues(new Uint8Array(12)));
  const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  sessionStorage.setItem('ms', JSON.stringify({ verifier, state, want }));
  const scope = want.map((w) => (w === 'todo' ? 'Tasks.Read' : 'Notes.Read')).join(' ');
  location.href = `${MS_AUTH}/authorize?` + new URLSearchParams({
    client_id: clientId, response_type: 'code', redirect_uri: redirectUri(), scope,
    code_challenge: challenge, code_challenge_method: 'S256', state,
  });
}

async function graph(url, tokenValue, asText = false) {
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(url, { headers: { authorization: 'Bearer ' + tokenValue } });
    if (r.status === 429 && attempt < 4) {
      await new Promise((res) => setTimeout(res, (Number(r.headers.get('retry-after')) || 5) * 1000));
      continue;
    }
    if (!r.ok) throw new Error(`Microsoft antwortet mit ${r.status}`);
    return asText ? r.text() : r.json();
  }
}

async function graphAll(url, tokenValue, max = 500) {
  const out = [];
  while (url && out.length < max) {
    const d = await graph(url, tokenValue);
    out.push(...(d.value || []));
    url = d['@odata.nextLink'];
  }
  return out;
}

async function msFinish() {
  const p = new URLSearchParams(location.search);
  const saved = JSON.parse(sessionStorage.getItem('ms') || 'null');
  if (!saved || (!p.get('code') && !p.get('error'))) return;
  sessionStorage.removeItem('ms');
  history.replaceState(null, '', redirectUri());
  if (p.get('error')) return toast('Microsoft-Anmeldung abgebrochen: ' + (p.get('error_description') || p.get('error')), 8000);
  if (p.get('state') !== saved.state) return toast('Microsoft-Anmeldung ungültig (state).');
  try {
    toast('Hole Daten von Microsoft …', 60000);
    const tr = await fetch(`${MS_AUTH}/token`, {
      method: 'POST',
      body: new URLSearchParams({
        client_id: cfg.msClient, grant_type: 'authorization_code', code: p.get('code'),
        redirect_uri: redirectUri(), code_verifier: saved.verifier,
      }),
    });
    const tok = await tr.json();
    if (!tok.access_token) throw new Error(tok.error_description || 'kein Zugriffstoken erhalten');
    const G = 'https://graph.microsoft.com/v1.0/me';
    const incoming = [];
    if (saved.want.includes('todo')) {
      for (const l of await graphAll(`${G}/todo/lists`, tok.access_token)) {
        const tasks = await graphAll(`${G}/todo/lists/${l.id}/tasks?$filter=status ne 'completed'&$top=100`, tok.access_token);
        incoming.push(C.normalize({ sourceId: l.id, title: l.displayName, items: tasks.map((t) => ({ text: t.title, done: false })) }, 'todo'));
      }
    }
    if (saved.want.includes('onenote')) {
      const pages = await graphAll(`${G}/onenote/pages?$select=id,title,createdDateTime,lastModifiedDateTime&$top=100`, tok.access_token, 300);
      for (const pg of pages) {
        const raw = htmlToRaw(await graph(`${G}/onenote/pages/${pg.id}/content`, tok.access_token, true), pg.title);
        incoming.push(C.normalize({ ...raw, title: pg.title || raw.title, sourceId: pg.id, created: pg.createdDateTime, updated: pg.lastModifiedDateTime }, 'onenote'));
      }
    }
    applyImport(incoming);
  } catch (e) {
    toast('Microsoft-Import fehlgeschlagen: ' + e.message, 9000);
  }
}

// ---------- Verdrahtung ----------

$('q').addEventListener('input', (e) => { ui.q = e.target.value.trim(); renderGrid(); });
$('new-list').onclick = () => newNote(true);
$('new-note').onclick = () => newNote(false);
$('open-import').onclick = () => $('import').showModal();
$('open-settings').onclick = () => { $('set-token').value = cfg.token || ''; $('settings').showModal(); };
document.querySelectorAll('[data-close]').forEach((b) => (b.onclick = () => b.closest('dialog').close()));

$('ed-title').oninput = (e) => { const n = byId(ui.open); if (n) { n.title = e.target.value; touch(n); } };
$('ed-text').oninput = (e) => { const n = byId(ui.open); if (n) { n.text = e.target.value; touch(n); $('ed-tolist').hidden = !n.text.trim(); } };
$('ed-add').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); addItems(e.target.value); e.target.value = ''; } };
$('ed-tolist').onclick = () => {
  const n = byId(ui.open);
  n.items.push(...C.linesToItems(n.text));
  n.text = $('ed-text').value = '';
  touch(n);
  renderItems();
};
$('ed-clear').onclick = () => { const n = byId(ui.open); n.items = n.items.filter((i) => !i.done); touch(n); renderItems(); };
$('ed-delete').onclick = () => { const id = ui.open; ui.open = null; $('editor').close(); removeNotes([id]); renderGrid(); };
$('ed-close').onclick = closeEditor;
$('editor').addEventListener('close', () => { if (ui.open) closeEditor(); });
if (Speech) $('mic').onclick = toggleMic;
else $('mic').hidden = true;

$('sel-clear').onclick = () => { ui.sel.clear(); renderGrid(); };
$('sel-delete').onclick = () => {
  if (!confirm(`${ui.sel.size} Notizen löschen?`)) return;
  removeNotes([...ui.sel]);
  ui.sel.clear();
  renderGrid();
};
$('sel-merge').onclick = () => {
  const picked = [...ui.sel].map(byId).filter(Boolean);
  const merged = C.combine(picked);
  removeNotes(picked.map((n) => n.id));
  notes.push(merged);
  ui.sel.clear();
  save();
  renderGrid();
  toast(`${picked.length} Notizen zusammengeführt.`);
};

const generic = ['apple', 'reminders', 'samsung', 'notion', 'markdown', 'onenote', 'other'];
for (const id of ['imp-files-src', 'imp-text-src']) $(id).append(...generic.map((s) => h('option', { value: s }, C.SOURCES[s])));
$('imp-files').onchange = async (e) => { await importFiles([...e.target.files], $('imp-files-src').value); e.target.value = ''; };
$('imp-text-go').onclick = () => {
  const asList = $('imp-text-list').checked;
  const raws = C.parsePasted($('imp-text').value).map((r) => (asList ? { title: r.title, items: C.linesToItems(r.text) } : r));
  if (!raws.length) return toast('Bitte zuerst Text einfügen.');
  applyImport(raws.map((r) => C.normalize(r, $('imp-text-src').value)));
  $('imp-text').value = '';
};
$('ms-redirect').textContent = redirectUri();
$('ms-client').value = cfg.msClient || '';
$('ms-go').onclick = msLogin;

$('set-save').onclick = () => { cfg.token = $('set-token').value.trim(); saveCfg(); syncMode = 'unknown'; sync(); };
$('set-export').onclick = () => {
  const a = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify(notes, null, 1)], { type: 'application/json' })), download: `notizen-${new Date().toISOString().slice(0, 10)}.json` });
  a.click();
  URL.revokeObjectURL(a.href);
};
$('set-import').onchange = async (e) => {
  try {
    const data = JSON.parse(await e.target.files[0].text());
    if (!Array.isArray(data) || !data.every((n) => n && typeof n.id === 'string' && Array.isArray(n.items))) throw new Error();
    notes = C.mergeStates(notes, data);
    save();
    renderGrid();
    toast('Sicherung eingelesen.');
  } catch {
    toast('Das ist keine Sicherung der Notizen-Zentrale.');
  }
  e.target.value = '';
};

// Token bequem per Link übernehmen: …/#token=abc
const hashToken = new URLSearchParams(location.hash.slice(1)).get('token');
if (hashToken) {
  cfg.token = hashToken;
  saveCfg();
  history.replaceState(null, '', location.pathname + location.search);
}

renderGrid();
msFinish();
sync();
setInterval(() => { if (!document.hidden && !ui.open && syncMode !== "local") sync(); }, 30000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
