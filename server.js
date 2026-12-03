'use strict';
// Hızlı İndir - yerel sunucu: panel (tarayıcıda açılır) + Chrome eklentisinin konuştuğu API.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { Manager } = require('./downloader');

const PORT = Number(process.env.HIZLI_PORT) || 17890;
const DATA = process.env.HIZLI_DATA || path.join(__dirname, 'data');
const ORIGIN = `http://127.0.0.1:${PORT}`;
const HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]);
const OPEN = process.argv.includes('--open');

function openPanel() {
  if (process.platform === 'win32') execFile('explorer.exe', [ORIGIN], () => {});
}

function send(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(data);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > 1024 * 1024) { reject(new Error('İstek çok büyük')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch { reject(new Error('Geçersiz istek')); }
    });
    req.on('error', reject);
  });
}

// Yalnızca kendi panelimiz ve tarayıcı eklentileri konuşabilsin; rastgele web sayfaları konuşamasın.
function allowed(req) {
  if (!HOSTS.has(String(req.headers.host || '').toLowerCase())) return false;
  const origin = req.headers.origin;
  if (origin && origin !== ORIGIN && origin !== `http://localhost:${PORT}` && !origin.startsWith('chrome-extension://')) return false;
  if (req.method === 'POST' && !/^application\/json/i.test(req.headers['content-type'] || '')) return false;
  return true;
}

const mgr = new Manager(DATA);

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, ORIGIN);
    if (!allowed(req)) return send(res, 403, { ok: false, error: 'İzin yok' });

    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      const html = fs.readFileSync(path.join(__dirname, 'ui', 'index.html'));
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(html);
    }
    if (req.method === 'GET' && url.pathname === '/api/ping') return send(res, 200, { ok: true, app: 'hizli-indir' });
    if (req.method === 'GET' && url.pathname === '/api/list') return send(res, 200, { ok: true, ...mgr.list() });

    if (req.method === 'POST') {
      const body = await readJson(req);
      if (url.pathname === '/api/add') {
        const t = await mgr.add(body);
        return send(res, 200, { ok: true, task: t.snapshot() });
      }
      if (url.pathname === '/api/action') {
        await mgr.action(String(body.id), String(body.action));
        return send(res, 200, { ok: true });
      }
      if (url.pathname === '/api/config') {
        mgr.setConfig(body);
        return send(res, 200, { ok: true, config: mgr.config });
      }
      if (url.pathname === '/api/clear') {
        mgr.clearDone();
        return send(res, 200, { ok: true });
      }
    }
    send(res, 404, { ok: false, error: 'Bulunamadı' });
  } catch (e) {
    send(res, 400, { ok: false, error: e.message || String(e) });
  }
});

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    console.log('Hızlı İndir zaten çalışıyor.');
    if (OPEN) openPanel();
    setTimeout(() => process.exit(0), 300);
  } else {
    console.error(e);
    process.exit(1);
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Hızlı İndir çalışıyor. Panel: ${ORIGIN}`);
  console.log(`İndirme klasörü: ${mgr.config.dir}`);
  console.log('Kapatmak için bu pencereyi kapatın (yarım kalanlar sonraki açılışta sürer).');
  if (OPEN) openPanel();
});

function quit() {
  mgr.shutdown().finally(() => process.exit(0));
}
process.on('SIGINT', quit);
process.on('SIGTERM', quit);
process.on('SIGHUP', quit);
