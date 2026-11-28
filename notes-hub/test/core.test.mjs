import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as C from '../core.js';

const keepList = { title: 'Einkauf', textContent: '', listContent: [{ text: 'Milch', isChecked: false }, { text: 'Brot', isChecked: true }], labels: [{ name: 'Haushalt' }], createdTimestampUsec: 1700000000000000, userEditedTimestampUsec: 1700000100000000 };

test('Keep-Liste wird zur Liste mit Status und Label', () => {
  const n = C.normalize(C.parseKeep(keepList), 'keep');
  assert.equal(n.title, 'Einkauf');
  assert.deepEqual(n.items.map((i) => [i.text, i.done]), [['Milch', false], ['Brot', true]]);
  assert.deepEqual(n.tags, ['Haushalt']);
  assert.equal(n.updated, 1700000100000);
});

test('Papierkorb-Notizen aus Keep werden ausgelassen', () => {
  assert.deepEqual(C.parseJsonExport({ textContent: 'x', isTrashed: true }), { source: 'keep', raws: [] });
});

test('Checkbox-Text wird als Liste erkannt, Fließtext nicht', () => {
  assert.equal(C.normalize({ text: '- [ ] Eier\n- [x] Mehl' }).items[1].done, true);
  assert.equal(C.normalize({ text: 'Idee fürs Wochenende\nnoch offen' }).items.length, 0);
});

test('erneuter Import: unverändert wird übersprungen, lokale Änderung bleibt', () => {
  let r = C.importNotes([], [C.normalize(C.parseKeep(keepList), 'keep')]);
  assert.equal(r.stats.added, 1);
  r.notes[0].items[0].done = true; // in der Zentrale abgehakt
  r = C.importNotes(r.notes, [C.normalize(C.parseKeep(keepList), 'keep')]);
  assert.deepEqual(r.stats, { added: 0, updated: 0, duplicates: 0, skipped: 1 });
  assert.equal(r.notes[0].items[0].done, true);
});

test('erneuter Import: Änderung in der Quelle wird übernommen', () => {
  let r = C.importNotes([], [C.normalize(C.parseKeep(keepList), 'keep')]);
  const changed = { ...keepList, listContent: [...keepList.listContent, { text: 'Käse', isChecked: false }] };
  r = C.importNotes(r.notes, [C.normalize(C.parseKeep(changed), 'keep')]);
  assert.equal(r.stats.updated, 1);
  assert.equal(r.notes.length, 1);
  assert.equal(r.notes[0].items.length, 3);
});

test('gleicher Inhalt aus zweiter App ergibt eine Notiz mit zwei Quellen', () => {
  let r = C.importNotes([], [C.normalize(C.parseKeep(keepList), 'keep')]);
  r = C.importNotes(r.notes, [C.normalize({ title: 'einkauf', items: C.linesToItems('Brot\nMilch') }, 'apple')]);
  assert.equal(r.stats.duplicates, 1);
  assert.deepEqual(r.notes[0].sources.map((s) => s.source), ['keep', 'apple']);
});

test('gelöschte Notiz kommt beim nächsten Import nicht zurück', () => {
  let r = C.importNotes([], [C.normalize(C.parseKeep(keepList), 'keep')]);
  const notes = [C.tombstone(r.notes[0])];
  r = C.importNotes(notes, [C.normalize(C.parseKeep(keepList), 'keep')]);
  assert.equal(r.stats.skipped, 1);
  assert.equal(r.notes.filter((n) => !n.deleted).length, 0);
});

test('Zusammenführen vereinigt Punkte; offen schlägt erledigt', () => {
  const a = C.normalize({ title: 'Einkauf', items: [{ text: 'Milch', done: true }, { text: 'Brot' }] }, 'keep');
  const b = C.normalize({ title: 'Markt', items: [{ text: 'milch', done: false }, { text: 'Äpfel' }] }, 'todo');
  const m = C.combine([a, b]);
  assert.deepEqual(m.items.map((i) => [i.text, i.done]), [['Milch', false], ['Brot', false], ['Äpfel', false]]);
  assert.equal(m.sources.length, 2);
});

test('Geräteabgleich: jüngere Änderung gewinnt', () => {
  const n = C.normalize({ title: 'A' });
  const newer = { ...n, title: 'B', mod: n.mod + 5 };
  assert.equal(C.mergeStates([n], [newer])[0].title, 'B');
  assert.equal(C.mergeStates([newer], [n])[0].title, 'B');
});

test('Google Tasks, Simplenote und Todoist werden erkannt', () => {
  const g = C.parseJsonExport({ kind: 'tasks#taskLists', items: [{ kind: 'tasks#taskList', id: 'L1', title: 'Meine Aufgaben', items: [{ title: 'Steuer', status: 'needsAction' }, { title: 'Alt', status: 'completed' }, { title: 'Weg', deleted: true }] }] });
  assert.equal(g.source, 'gtasks');
  assert.deepEqual(g.raws[0].items, [{ text: 'Steuer', done: false }, { text: 'Alt', done: true }]);
  const s = C.parseJsonExport({ activeNotes: [{ id: 'x', content: 'Titel\nInhalt', tags: ['a'] }] });
  assert.deepEqual([s.source, s.raws[0].title, s.raws[0].text], ['simplenote', 'Titel', 'Inhalt']);
  const t = C.parseTodoistCsv('TYPE,CONTENT,DESCRIPTION\ntask,"Brot, dunkel",\nsection,Obst,\ntask,Äpfel,\n', 'Einkauf.csv');
  assert.deepEqual([t.title, t.items.map((i) => i.text)], ['Einkauf', ['Brot, dunkel', 'Äpfel']]);
});

test('eingefügter Text: Trenner und Titelzeile', () => {
  const r = C.parsePasted('Einkauf\nMilch\nBrot\n---\nNur eine Zeile');
  assert.deepEqual(r, [{ title: 'Einkauf', text: 'Milch\nBrot' }, { title: '', text: 'Nur eine Zeile' }]);
});

test('Sprachbefehle', () => {
  assert.deepEqual(C.parseVoice('Milch und Eier erledigt'), { action: 'done', items: ['Milch', 'Eier'] });
  assert.deepEqual(C.parseVoice('Hake Brot ab.'), { action: 'done', items: ['Brot'] });
  assert.deepEqual(C.parseVoice('Butter, Käse hinzufügen'), { action: 'add', items: ['Butter', 'Käse'] });
  assert.deepEqual(C.parseVoice('Käse löschen'), { action: 'remove', items: ['Käse'] });
  assert.deepEqual(C.parseVoice('Tomaten'), { action: 'add', items: ['Tomaten'] });
  const n = C.normalize({ title: 'E', items: [{ text: 'Vollmilch' }, { text: 'Eier' }] });
  assert.match(C.applyVoice(n, C.parseVoice('Milch erledigt')), /Vollmilch erledigt/);
  assert.equal(n.items[0].done, true);
  assert.match(C.applyVoice(n, C.parseVoice('Zucker erledigt')), /nicht gefunden: Zucker/);
});

test('ZIP aus dem Takeout wird gelesen (deflate)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-'));
  fs.mkdirSync(path.join(dir, 'Takeout/Google Notizen'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'Takeout/Google Notizen/Einkauf.json'), JSON.stringify(keepList, null, 2).repeat(1));
  fs.writeFileSync(path.join(dir, 'Takeout/Google Notizen/Einkauf.html'), '<html>doppelt</html>');
  execFileSync('python3', ['-c', 'import shutil,sys; shutil.make_archive(sys.argv[1]+"/t","zip",sys.argv[1],"Takeout")', dir]);
  const files = await C.unzip(fs.readFileSync(path.join(dir, 't.zip')), (n) => n.endsWith('.json'));
  assert.equal(files.length, 1);
  assert.equal(JSON.parse(await files[0].text()).title, 'Einkauf');
});
