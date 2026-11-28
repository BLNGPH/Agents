// Gemeinsame Logik für Browser und Server: Datenmodell, Import, Dubletten, Zusammenführen.

export const SOURCES = {
  keep: 'Google Notizen',
  apple: 'Apple Notizen',
  onenote: 'OneNote',
  todo: 'Microsoft To Do',
  gtasks: 'Google Tasks',
  reminders: 'Apple Erinnerungen',
  evernote: 'Evernote',
  todoist: 'Todoist',
  simplenote: 'Simplenote',
  notion: 'Notion',
  samsung: 'Samsung Notes',
  markdown: 'Markdown / Obsidian',
  other: 'Andere',
  hub: 'Eigene',
};

export function uid() {
  const b = new Uint8Array(12);
  globalThis.crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}

const clean = (s) => String(s ?? '').replace(/\r\n?/g, '\n').replace(/ /g, ' ').trim();
const norm = (s) => clean(s).toLowerCase().replace(/\s+/g, ' ');

function toTime(v) {
  if (typeof v === 'number' && isFinite(v)) return v;
  const t = Date.parse(v);
  return isNaN(t) ? 0 : t;
}

function fnv(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16);
}

const CHECK = /^\s*(?:[-*•]\s*)?(?:\[( |x|X)\]|([☐☑✓✔]))\s*(.*)$/;
const BULLET = /^\s*[-*•◦]\s+(.*)$/;

/** Erkennt Text, der komplett aus Checkbox- oder Aufzählungszeilen besteht. */
export function splitChecklist(text) {
  const lines = clean(text).split('\n').filter((l) => l.trim());
  if (lines.length < 2) return null;
  const items = [];
  for (const l of lines) {
    let m = l.match(CHECK);
    if (m) {
      items.push({ text: m[3].trim(), done: /x/i.test(m[1] || '') || '☑✓✔'.includes(m[2] || '§') });
      continue;
    }
    m = l.match(BULLET);
    if (!m) return null;
    items.push({ text: m[1].trim(), done: false });
  }
  return items.filter((i) => i.text);
}

/** Jede nicht leere Zeile wird ein Listenpunkt (für die manuelle Umwandlung). */
export function linesToItems(text) {
  return clean(text)
    .split('\n')
    .map((l) => {
      const m = l.match(CHECK);
      if (m) return { id: uid(), text: m[3].trim(), done: /x/i.test(m[1] || '') || '☑✓✔'.includes(m[2] || '§') };
      const b = l.match(BULLET);
      return { id: uid(), text: (b ? b[1] : l).trim(), done: false };
    })
    .filter((i) => i.text);
}

/** Rohdaten einer Quelle -> einheitliche Notiz. */
export function normalize(raw, source = 'hub', now = Date.now()) {
  let text = clean(raw.text);
  let items = (raw.items || [])
    .map((i) => ({ id: uid(), text: clean(i.text), done: !!i.done }))
    .filter((i) => i.text);
  if (!items.length) {
    const s = splitChecklist(text);
    if (s && s.length) {
      items = s.map((i) => ({ id: uid(), ...i }));
      text = '';
    }
  }
  const created = toTime(raw.created) || toTime(raw.updated) || now;
  const updated = toTime(raw.updated) || created;
  const note = {
    id: uid(),
    title: clean(raw.title),
    text,
    items,
    tags: [...new Set((raw.tags || []).map(clean).filter(Boolean))],
    sources: [{ source, sourceId: raw.sourceId != null ? String(raw.sourceId) : null }],
    created,
    updated,
    mod: now,
    deleted: false,
  };
  note.sources[0].hash = fullHash(note);
  return note;
}

/** Inhalts-Fingerabdruck ohne Erledigt-Status: erkennt dieselbe Notiz aus zwei Apps. */
export function contentHash(n) {
  return fnv(norm(n.title) + '|' + norm(n.text) + '|' + n.items.map((i) => norm(i.text)).sort().join(';'));
}

function fullHash(n) {
  return contentHash(n) + ':' + fnv(n.items.map((i) => norm(i.text) + (i.done ? '1' : '0')).join(';'));
}

export const isEmpty = (n) => !n.title && !n.text && !n.items.length;

/**
 * Einseitiger Import. Regeln:
 * - gleiche Quelle + gleiche ID: nur übernehmen, wenn sich die Notiz in der Quelle geändert hat
 * - in der Zentrale gelöschte Notizen kommen nicht zurück
 * - gleicher Inhalt aus anderer Quelle: keine zweite Notiz, nur Quelle ergänzen
 */
export function importNotes(notes, incoming, now = Date.now()) {
  const out = notes.slice();
  const stats = { added: 0, updated: 0, duplicates: 0, skipped: 0 };
  for (const inc of incoming) {
    if (isEmpty(inc)) { stats.skipped++; continue; }
    const src = inc.sources[0];
    const sameSrc = (s) => s.source === src.source && s.sourceId === src.sourceId;
    let ex = src.sourceId != null ? out.find((n) => n.sources.some(sameSrc)) : null;
    if (ex) {
      const known = ex.sources.find(sameSrc);
      if (ex.deleted || known.hash === src.hash) { stats.skipped++; continue; }
      Object.assign(ex, { title: inc.title, text: inc.text, items: inc.items, updated: inc.updated, mod: now });
      ex.tags = [...new Set([...ex.tags, ...inc.tags])];
      known.hash = src.hash;
      stats.updated++;
      continue;
    }
    const h = contentHash(inc);
    ex = out.find((n) => !n.deleted && contentHash(n) === h);
    if (ex) {
      if (ex.sources.some(sameSrc)) { stats.skipped++; continue; }
      ex.sources.push(src);
      ex.tags = [...new Set([...ex.tags, ...inc.tags])];
      ex.mod = now;
      stats.duplicates++;
      continue;
    }
    out.push(inc);
    stats.added++;
  }
  return { notes: out, stats };
}

/** Abgleich zweier Stände (Gerät <-> Server): pro Notiz gewinnt die jüngere Änderung. */
export function mergeStates(a, b) {
  const map = new Map(a.map((n) => [n.id, n]));
  for (const n of b) {
    const cur = map.get(n.id);
    if (!cur || (n.mod || 0) > (cur.mod || 0)) map.set(n.id, n);
  }
  return [...map.values()];
}

/** Löschmarke: Inhalt weg, Quellen bleiben, damit ein erneuter Import die Notiz nicht zurückholt. */
export function tombstone(n, now = Date.now()) {
  return { id: n.id, title: '', text: '', items: [], tags: [], sources: n.sources, created: n.created, updated: now, mod: now, deleted: true };
}

/** Mehrere Notizen zu einer zusammenführen (z. B. drei Einkaufszettel). */
export function combine(list, now = Date.now()) {
  const items = new Map();
  for (const n of list) {
    for (const i of n.items) {
      const k = norm(i.text);
      const cur = items.get(k);
      if (cur) cur.done = cur.done && i.done;
      else items.set(k, { id: uid(), text: i.text, done: i.done });
    }
  }
  const texts = [...new Set(list.map((n) => n.text).filter(Boolean))];
  const sources = [];
  for (const s of list.flatMap((n) => n.sources)) {
    if (!sources.some((x) => x.source === s.source && x.sourceId === s.sourceId)) sources.push(s);
  }
  return {
    id: uid(),
    title: list.map((n) => n.title).find(Boolean) || '',
    text: texts.join('\n\n'),
    items: [...items.values()],
    tags: [...new Set(list.flatMap((n) => n.tags))],
    sources,
    created: Math.min(...list.map((n) => n.created)),
    updated: now,
    mod: now,
    deleted: false,
  };
}

// ---------- Quellen-Parser ----------

/** Eine Notiz aus dem Google-Takeout-Export (JSON-Datei pro Notiz). */
export function parseKeep(obj, filename = '') {
  if (!obj || typeof obj !== 'object' || !('textContent' in obj || 'listContent' in obj)) return null;
  if (obj.isTrashed) return null;
  return {
    sourceId: obj.createdTimestampUsec ? String(obj.createdTimestampUsec) : filename.replace(/^.*\//, ''),
    title: obj.title,
    text: obj.textContent,
    items: (obj.listContent || []).map((i) => ({ text: i.text, done: i.isChecked })),
    tags: [...(obj.labels || []).map((l) => l.name), ...(obj.isArchived ? ['archiviert'] : [])],
    created: obj.createdTimestampUsec ? obj.createdTimestampUsec / 1000 : 0,
    updated: obj.userEditedTimestampUsec ? obj.userEditedTimestampUsec / 1000 : 0,
  };
}

/** Erkennt JSON-Exporte: Google Notizen, Google Tasks (beide Takeout), Simplenote. */
export function parseJsonExport(obj, filename = '') {
  if (!obj || typeof obj !== 'object') return null;
  if ('textContent' in obj || 'listContent' in obj) {
    const k = parseKeep(obj, filename);
    return { source: 'keep', raws: k ? [k] : [] };
  }
  if (Array.isArray(obj.items) && (obj.kind === 'tasks#taskLists' || (obj.items[0] && obj.items[0].kind === 'tasks#taskList'))) {
    return {
      source: 'gtasks',
      raws: obj.items.map((l) => ({
        sourceId: l.id || l.title,
        title: l.title,
        updated: l.updated,
        items: (l.items || [])
          .filter((t) => !t.deleted && !t.hidden && clean(t.title))
          .map((t) => ({ text: t.title, done: t.status === 'completed' })),
      })),
    };
  }
  if (Array.isArray(obj.activeNotes)) {
    return {
      source: 'simplenote',
      raws: obj.activeNotes.map((n) => {
        const c = clean(n.content);
        const nl = c.indexOf('\n');
        return {
          sourceId: n.id,
          title: nl < 0 ? '' : c.slice(0, nl),
          text: nl < 0 ? c : c.slice(nl + 1),
          tags: n.tags,
          created: n.creationDate,
          updated: n.lastModified,
        };
      }),
    };
  }
  return null;
}

export function parseCsv(text) {
  const rows = [];
  let row = [], cur = '', q = false;
  text = text.replace(/^\ufeff/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c !== '"') cur += c;
      else if (text[i + 1] === '"') { cur += '"'; i++; }
      else q = false;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
    else if (c !== '\r') cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows;
}

/** Todoist-Projektexport (CSV mit den Spalten TYPE und CONTENT): eine Liste pro Datei. */
export function parseTodoistCsv(text, filename = '') {
  const rows = parseCsv(text);
  const head = (rows[0] || []).map((h) => h.trim().toUpperCase());
  const type = head.indexOf('TYPE'), content = head.indexOf('CONTENT');
  if (type < 0 || content < 0) return null;
  const title = filename.replace(/^.*\//, '').replace(/\.[^.]+$/, '');
  return {
    sourceId: title,
    title,
    items: rows.slice(1).filter((r) => r[type] === 'task' && clean(r[content])).map((r) => ({ text: r[content], done: false })),
  };
}

/** Text- oder Markdown-Datei: Dateiname bzw. erste Überschrift wird Titel. */
export function parseTextFile(name, content, modified = 0) {
  let text = clean(content);
  let title = name.replace(/^.*\//, '').replace(/\.[^.]+$/, '');
  const m = text.match(/^#\s+(.+)\n?/);
  if (m) {
    title = m[1].trim();
    text = text.slice(m[0].length).trim();
  }
  return { sourceId: null, title, text, updated: modified };
}

/** Eingefügter Text: mehrere Notizen durch eine Zeile mit --- trennen; erste Zeile ist der Titel. */
export function parsePasted(content) {
  return clean(content)
    .split(/\n\s*-{3,}\s*\n/)
    .map(clean)
    .filter(Boolean)
    .map((block) => {
      const nl = block.indexOf('\n');
      return nl < 0 ? { title: '', text: block } : { title: block.slice(0, nl).replace(/^#\s+/, '').trim(), text: block.slice(nl + 1) };
    });
}

/** Minimaler ZIP-Leser (stored + deflate, kein ZIP64). Liefert [{name, text()}]. */
export async function unzip(buffer, filter = () => true) {
  const u8 = new Uint8Array(buffer);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let eocd = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Keine gültige ZIP-Datei');
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  if (p === 0xffffffff) throw new Error('ZIP zu groß (ZIP64) – bitte im Takeout nur „Notizen“ auswählen');
  const dec = new TextDecoder();
  const files = [];
  for (let n = 0; n < count && dv.getUint32(p, true) === 0x02014b50; n++) {
    const method = dv.getUint16(p + 10, true);
    const size = dv.getUint32(p + 20, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extra = dv.getUint16(p + 30, true);
    const comment = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    const name = dec.decode(u8.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extra + comment;
    if (name.endsWith('/') || !filter(name)) continue;
    const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
    const data = u8.subarray(start, start + size);
    files.push({
      name,
      async text() {
        if (method === 0) return dec.decode(data);
        if (method !== 8) throw new Error('Nicht unterstützte ZIP-Kompression');
        const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
        return dec.decode(await new Response(stream).arrayBuffer());
      },
    });
  }
  return files;
}

// ---------- Sprachbefehle für Listen ----------

const splitItems = (s) => s.split(/\s*,\s*|\s+und\s+/).map((x) => x.trim()).filter(Boolean);

/** „Milch und Eier erledigt“, „Butter hinzufügen“, „Hake Brot ab“, „Käse löschen“. Ohne Befehlswort: hinzufügen. */
export function parseVoice(utterance) {
  const s = clean(utterance).replace(/[.!?]+$/, '');
  let m;
  if ((m = s.match(/^(?:hake|streiche)\s+(.+?)\s+(?:ab|durch)$/i))) return { action: 'done', items: splitItems(m[1]) };
  if ((m = s.match(/^(.+?)\s+(?:ist |sind )?(?:erledigt|abhaken|abgehakt|gekauft|fertig|haben wir)$/i))) return { action: 'done', items: splitItems(m[1]) };
  if ((m = s.match(/^(.+?)\s+(?:löschen|entfernen|streichen)$/i))) return { action: 'remove', items: splitItems(m[1]) };
  if ((m = s.match(/^(?:füge\s+)?(.+?)\s+(?:hinzufügen|hinzu|dazu|ergänzen|auf die liste)$/i))) return { action: 'add', items: splitItems(m[1]) };
  return { action: 'add', items: splitItems(s) };
}

/** Wendet einen Sprachbefehl auf eine Notiz an und gibt eine Rückmeldung zurück. */
export function applyVoice(note, cmd) {
  const find = (t) => {
    const k = norm(t);
    return note.items.find((i) => norm(i.text) === k) || note.items.find((i) => norm(i.text).includes(k) || k.includes(norm(i.text)));
  };
  const hit = [];
  const miss = [];
  for (const t of cmd.items) {
    if (cmd.action === 'add') {
      const ex = find(t);
      if (ex) ex.done = false;
      else note.items.push({ id: uid(), text: t.charAt(0).toUpperCase() + t.slice(1), done: false });
      hit.push(t);
      continue;
    }
    const ex = find(t);
    if (!ex) { miss.push(t); continue; }
    if (cmd.action === 'done') ex.done = true;
    else note.items = note.items.filter((i) => i !== ex);
    hit.push(ex.text);
  }
  const verb = { add: 'hinzugefügt', done: 'erledigt', remove: 'gelöscht' }[cmd.action];
  return [hit.length ? `${hit.join(', ')} ${verb}` : '', miss.length ? `nicht gefunden: ${miss.join(', ')}` : ''].filter(Boolean).join(' · ');
}
