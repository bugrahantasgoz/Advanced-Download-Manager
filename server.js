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

// ---- Uygulama penceresi ----
// Panel, tarayıcı sekmesi yerine kendi penceresinde açılır (adres çubuğu ve sekme yok, görev
// çubuğunda ayrı durur). Pencereyi Windows'la gelen Edge'in "uygulama modu" çizer; Edge yoksa Chrome.
const WINDOW_MODE = IS_EXE || process.argv.includes('--window');
let lastUi = 0; // panel en son ne zaman veri istedi (pencere açık mı anlamak için)
let lastLaunch = 0;

function findBrowser() {
  const roots = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean);
  const names = ['Microsoft\\Edge\\Application\\msedge.exe', 'Google\\Chrome\\Application\\chrome.exe'];
  for (const n of names) {
    for (const r of roots) {
      const p = path.join(r, n);
      if (fs.existsSync(p)) return p;
    }
  }
  return null;
}

// Açık pencereyi öne getir (simge durumundaysa geri yükle).
function activateWindow() {
  const script = `
Add-Type -Namespace W -Name U -MemberDefinition '[DllImport("user32.dll")] public static extern bool ShowWindowAsync(System.IntPtr h, int c); [DllImport("user32.dll")] public static extern bool SetForegroundWindow(System.IntPtr h); [DllImport("user32.dll")] public static extern bool IsIconic(System.IntPtr h);'
Get-Process msedge, chrome -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -like '*Hızlı İndir' } | ForEach-Object {
  if ([W.U]::IsIconic($_.MainWindowHandle)) { [void][W.U]::ShowWindowAsync($_.MainWindowHandle, 9) }
  [void][W.U]::SetForegroundWindow($_.MainWindowHandle)
}`;
  try {
    spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden',
      '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { windowsHide: true, stdio: 'ignore' }).on('error', () => {});
  } catch { /* öne getirilemedi */ }
}

function openPanel() {
  if (process.platform !== 'win32') return;
  const now = Date.now();
  if (now - lastUi < 2500) return activateWindow();
  if (now - lastLaunch < 5000) return; // pencere açılıyor
  lastLaunch = now;
  const browser = WINDOW_MODE ? findBrowser() : null;
  if (!browser) return void execFile('explorer.exe', [ORIGIN], () => {});
  launchWindow(browser, 0);
}

function launchWindow(browser, attempt) {
  lastLaunch = Date.now();
  try {
    spawn(browser, [
      '--app=' + ORIGIN, '--user-data-dir=' + path.join(HOME, 'window'), '--window-size=980,720',
      '--no-first-run', '--no-default-browser-check',
    ], { detached: true, stdio: 'ignore' }).on('error', () => execFile('explorer.exe', [ORIGIN], () => {})).unref();
  } catch {
    return void execFile('explorer.exe', [ORIGIN], () => {});
  }
  // İlk kullanımda Edge profilini oluşturup pencere açmadan kapanabiliyor: pencere gelmediyse yeniden dene.
  setTimeout(() => {
    if (Date.now() - lastUi < 4000) return;
    if (attempt < 1) launchWindow(browser, attempt + 1);
    else execFile('explorer.exe', [ORIGIN], () => {});
  }, 12000);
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
    if (req.method === 'GET' && url.pathname === '/icon.ico' && IS_EXE) {
      res.writeHead(200, { 'content-type': 'image/x-icon', 'cache-control': 'max-age=86400' });
      return res.end(Buffer.from(sea.getAsset('ui/icon.ico')));
    }
    if (req.method === 'GET' && url.pathname === '/api/ping') return send(res, 200, { ok: true, app: 'hizli-indir' });
    if (req.method === 'GET' && url.pathname === '/api/list') {
      if (url.searchParams.has('ui')) lastUi = Date.now();
      return send(res, 200, { ok: true, extDir: EXT_DIR, panelOpen: Date.now() - lastUi < 2500, ...mgr.list() });
    }

    if (req.method === 'POST') {
      const body = await readJson(req);
      if (url.pathname === '/api/hello') return send(res, 200, { ok: true });
      if (url.pathname === '/api/show') {
        openPanel();
        return send(res, 200, { ok: true });
      }
      if (url.pathname === '/api/add') {
        const t = await mgr.add(body);
        if (body.fromBrowser) openPanel(); // Chrome'dan gelen indirmede pencereyi öne getir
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
function Show-Panel {
  try { Invoke-RestMethod -Uri ($url + '/api/show') -Method Post -ContentType 'application/json' -Body '{}' | Out-Null }
  catch { Start-Process $url }
}
$menu = New-Object System.Windows.Forms.ContextMenuStrip
$open = $menu.Items.Add('Hızlı İndir''i aç')
$open.add_Click({ Show-Panel })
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
$ni.add_MouseClick({ if ($_.Button -eq 'Left') { Show-Panel } })
$ni.Visible = $true
if ($first) { $ni.ShowBalloonTip(5000, 'Hızlı İndir', 'Pencereyi kapatsanız da arka planda çalışır. Açmak için bu simgeye tıklayın, çıkmak için sağ tıklayın.', 'Info') }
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
    // Çalışan kopyadan penceresini göstermesini iste, sonra çık.
    if (OPEN) {
      const r = http.request(ORIGIN + '/api/show', { method: 'POST', headers: { 'content-type': 'application/json' } }, (x) => x.resume());
      r.on('error', () => {});
      r.end('{}');
    }
    setTimeout(() => process.exit(0), 1500);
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
