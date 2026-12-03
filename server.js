'use strict';
// Hızlı İndir - yerel sunucu: panel (tarayıcıda açılır) + Chrome eklentisinin konuştuğu API.
// Hem "node server.js" ile hem de tek dosyalık HizliIndir.exe olarak çalışır.
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, spawn } = require('child_process');
const { Manager } = require('./downloader');

// Exe olarak mı çalışıyoruz? (Node "single executable application")
let sea = null;
try {
  const s = require('node:sea');
  if (s.isSea()) sea = s;
} catch { /* eski Node */ }
const IS_EXE = Boolean(sea);

const PORT = Number(process.env.HIZLI_PORT) || 17890;
const HOME = IS_EXE ? path.join(process.env.LOCALAPPDATA || os.homedir(), 'HizliIndir') : __dirname;
const DATA = process.env.HIZLI_DATA || path.join(HOME, 'data');
const EXT_DIR = path.join(HOME, 'extension');
const EXT_FILES = ['manifest.json', 'background.js', 'popup.html', 'popup.js'];
const ORIGIN = `http://127.0.0.1:${PORT}`;
const HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]);
const AUTOSTART = process.argv.includes('--autostart');
const OPEN = IS_EXE ? !AUTOSTART : process.argv.includes('--open');

function log(...a) {
  try { console.log(...a); } catch { /* penceresiz çalışırken konsol yok */ }
}

function openPanel() {
  if (process.platform === 'win32') execFile('explorer.exe', [ORIGIN], () => {});
}

// Exe içine gömülü eklenti dosyalarını Chrome'un yükleyebileceği bir klasöre çıkar.
function extractExtension() {
  if (!IS_EXE) return;
  try {
    fs.mkdirSync(EXT_DIR, { recursive: true });
    for (const f of EXT_FILES) fs.writeFileSync(path.join(EXT_DIR, f), Buffer.from(sea.getAsset('extension/' + f)));
  } catch (e) {
    log('Eklenti dosyaları çıkarılamadı:', e.message);
  }
}

function panelHtml() {
  if (IS_EXE) return Buffer.from(sea.getAsset('ui/index.html'));
  return fs.readFileSync(path.join(__dirname, 'ui', 'index.html'));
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

extractExtension();
const mgr = new Manager(DATA);

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, ORIGIN);
    if (!allowed(req)) return send(res, 403, { ok: false, error: 'İzin yok' });

    // Eklenti bir kez bile konuştuysa paneldeki kurulum kutusu gizlenir.
    if (String(req.headers.origin || '').startsWith('chrome-extension://') && !mgr.config.extSeen) {
      mgr.config.extSeen = true;
      mgr.changed();
    }

    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(panelHtml());
    }
    if (req.method === 'GET' && url.pathname === '/api/ping') return send(res, 200, { ok: true, app: 'hizli-indir' });
    if (req.method === 'GET' && url.pathname === '/api/list') return send(res, 200, { ok: true, extDir: EXT_DIR, ...mgr.list() });

    if (req.method === 'POST') {
      const body = await readJson(req);
      if (url.pathname === '/api/hello') return send(res, 200, { ok: true });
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
      if (url.pathname === '/api/setup') {
        // Eklenti kurulumu için: klasörü ve Chrome'un eklenti sayfasını aç.
        execFile('explorer.exe', [EXT_DIR], () => {});
        execFile('cmd.exe', ['/c', 'start', '', 'chrome', 'chrome://extensions'], { windowsHide: true }, () => {});
        return send(res, 200, { ok: true, extDir: EXT_DIR });
      }
    }
    send(res, 404, { ok: false, error: 'Bulunamadı' });
  } catch (e) {
    send(res, 400, { ok: false, error: e.message || String(e) });
  }
});

// ---- Bildirim alanı (saat yanı) simgesi: yalnızca exe olarak çalışırken ----
let tray = null;
function psq(s) { return "'" + String(s).replace(/'/g, "''") + "'"; }
function startTray() {
  if (!IS_EXE || process.platform !== 'win32') return;
  const script = `
$url = ${psq(ORIGIN)}
$exe = ${psq(process.execPath)}
$ppid = ${process.pid}
$first = ${AUTOSTART ? '$false' : '$true'}
$runKey = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$bmp = New-Object System.Drawing.Bitmap 32,32
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = 'AntiAlias'
$g.FillEllipse((New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(31,111,235))), 1, 1, 30, 30)
$pen = New-Object System.Drawing.Pen ([System.Drawing.Color]::White), 3.5
$g.DrawLine($pen, 16, 7, 16, 20); $g.DrawLine($pen, 10, 14, 16, 20); $g.DrawLine($pen, 22, 14, 16, 20); $g.DrawLine($pen, 9, 25, 23, 25)
$ni = New-Object System.Windows.Forms.NotifyIcon
$ni.Icon = [System.Drawing.Icon]::FromHandle($bmp.GetHicon())
$ni.Text = 'Hızlı İndir'
$menu = New-Object System.Windows.Forms.ContextMenuStrip
$open = $menu.Items.Add('Paneli aç')
$open.add_Click({ Start-Process $url })
$auto = $menu.Items.Add('Windows açılışında başlat')
$auto.CheckOnClick = $true
$auto.Checked = [bool](Get-ItemProperty -Path $runKey -Name 'HizliIndir' -ErrorAction SilentlyContinue)
$auto.add_Click({
  if ($auto.Checked) { Set-ItemProperty -Path $runKey -Name 'HizliIndir' -Value ('"' + $exe + '" --autostart') }
  else { Remove-ItemProperty -Path $runKey -Name 'HizliIndir' -ErrorAction SilentlyContinue }
})
[void]$menu.Items.Add('-')
$quit = $menu.Items.Add('Çıkış')
$quit.add_Click({ $ni.Visible = $false; [System.Windows.Forms.Application]::Exit() })
$ni.ContextMenuStrip = $menu
$ni.add_DoubleClick({ Start-Process $url })
$ni.Visible = $true
if ($first) { $ni.ShowBalloonTip(5000, 'Hızlı İndir', 'Arka planda çalışıyor. Panel ve çıkış için bu simgeye sağ tıklayın.', 'Info') }
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 2000
$timer.add_Tick({ if (-not (Get-Process -Id $ppid -ErrorAction SilentlyContinue)) { $ni.Visible = $false; [System.Windows.Forms.Application]::Exit() } })
$timer.Start()
[System.Windows.Forms.Application]::Run()
$ni.Dispose()
`;
  const started = Date.now();
  try {
    tray = spawn('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden',
      '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64'),
    ], { windowsHide: true, stdio: 'ignore' });
    tray.on('error', () => { tray = null; });
    // Simgeden "Çıkış" seçilince uygulama da kapanır. Simge hiç açılamadıysa uygulama çalışmayı sürdürür.
    tray.on('exit', () => { tray = null; if (Date.now() - started > 8000) quit(); });
  } catch { tray = null; }
}

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    log('Hızlı İndir zaten çalışıyor.');
    if (OPEN) openPanel();
    setTimeout(() => process.exit(0), 300);
  } else {
    log(e);
    process.exit(1);
  }
});

server.listen(PORT, '127.0.0.1', () => {
  log(`Hızlı İndir çalışıyor. Panel: ${ORIGIN}`);
  log(`İndirme klasörü: ${mgr.config.dir}`);
  if (!IS_EXE) log('Kapatmak için bu pencereyi kapatın (yarım kalanlar sonraki açılışta sürer).');
  startTray();
  if (OPEN) openPanel();
});

let quitting = false;
function quit() {
  if (quitting) return;
  quitting = true;
  if (tray) { try { tray.kill(); } catch { /* zaten kapanmış */ } }
  mgr.shutdown().finally(() => process.exit(0));
}
process.on('SIGINT', quit);
process.on('SIGTERM', quit);
process.on('SIGHUP', quit);
