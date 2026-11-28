// Notizen-Zentrale: liefert die Web-App aus, speichert den gemeinsamen Stand
// und nimmt Notizen von außen entgegen (Kurzbefehle, Make, Skripte).
// Start: node server.mjs   (keine Abhängigkeiten, Node 18+)

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { normalize, importNotes, mergeStates, SOURCES } from './core.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DATA = process.env.HUB_DATA || path.join(ROOT, 'data');
const PORT = Number(process.env.PORT || 8787);
const FILE = path.join(DATA, 'notes.json');
const STATIC = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/core.js': ['core.js', 'text/javascript; charset=utf-8'],
  '/sw.js': ['sw.js', 'text/javascript; charset=utf-8'],
  '/icon.svg': ['icon.svg', 'image/svg+xml'],
  '/manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json'],
};

fs.mkdirSync(DATA, { recursive: true });

let token = process.env.HUB_TOKEN;
if (!token) {
  const tf = path.join(DATA, 'token.txt');
  if (fs.existsSync(tf)) token = fs.readFileSync(tf, 'utf8').trim();
  else fs.writeFileSync(tf, (token = crypto.randomBytes(24).toString('base64url')), { mode: 0o600 });
}

let notes = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : [];

function save() {
  const tmp = FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(notes));
  fs.renameSync(tmp, FILE);
}

function authorized(req) {
  const given = (req.headers.authorization || '').replace(/^Bearer\s+/i, '') || req.headers['x-hub-token'] || '';
  const a = crypto.createHash('sha256').update(String(given)).digest();
  const b = crypto.createHash('sha256').update(token).digest();
  return crypto.timingSafeEqual(a, b);
}

function readJson(req, limit = 20 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('zu groß')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null')); } catch (e) { reject(e); }
    });
    req.on('error', reject);
  });
}

const send = (res, status, body) => {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
};

const validNote = (n) =>
  n && typeof n.id === 'string' && typeof n.mod === 'number' && Array.isArray(n.items) && Array.isArray(n.sources);

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname.startsWith('/api/')) {
      if (req.method !== 'POST') return send(res, 405, { error: 'nur POST' });
      if (!authorized(req)) return send(res, 401, { error: 'Token fehlt oder ist falsch' });
      const body = await readJson(req);

      // Abgleich mit einem Gerät
      if (url.pathname === '/api/sync') {
        notes = mergeStates(notes, ((body && body.notes) || []).filter(validNote));
        save();
        return send(res, 200, { notes });
      }

      // Einlieferung von außen: { source: "apple", notes: [{ title, text, id?, items?, updated? }] }
      if (url.pathname === '/api/ingest') {
        const source = body && SOURCES[body.source] ? body.source : 'hub';
        const list = Array.isArray(body) ? body : Array.isArray(body && body.notes) ? body.notes : body ? [body] : [];
        const incoming = list
          .filter((r) => r && typeof r === 'object')
          .map((r) => normalize({ ...r, sourceId: r.sourceId ?? r.id }, source));
        const result = importNotes(notes, incoming);
        notes = result.notes;
        save();
        return send(res, 200, result.stats);
      }
      return send(res, 404, { error: 'unbekannt' });
    }

    const entry = STATIC[url.pathname];
    if (!entry || (req.method !== 'GET' && req.method !== 'HEAD')) { res.writeHead(404); return res.end('Nicht gefunden'); }
    res.writeHead(200, { 'content-type': entry[1], 'cache-control': 'no-cache' });
    res.end(fs.readFileSync(path.join(ROOT, entry[0])));
  } catch (e) {
    send(res, 400, { error: String(e.message || e) });
  }
});

server.listen(PORT, () => {
  console.log(`Notizen-Zentrale läuft: http://localhost:${PORT}/#token=${token}`);
});
