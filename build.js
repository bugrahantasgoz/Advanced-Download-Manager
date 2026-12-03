'use strict';
// HizliIndir.exe üretir: node build.js
// Node'un "single executable application" özelliğini kullanır; ek paket gerekmez.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = __dirname;
const dist = path.join(root, 'dist');
const work = path.join(dist, 'build');
const exe = path.join(dist, 'HizliIndir.exe');
fs.mkdirSync(work, { recursive: true });

// 1) İki kaynak dosyayı tek dosyada birleştir (exe içinde dosyadan require yapılamaz).
const downloader = fs.readFileSync(path.join(root, 'downloader.js'), 'utf8');
let server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
const needle = "require('./downloader')";
if (!server.includes(needle)) throw new Error('server.js içinde ' + needle + ' bulunamadı');
server = server.replace(needle, '__downloader');
const bundle =
  'const __downloader = (function () { const module = { exports: {} }; (function (module, exports) {\n' +
  downloader + '\n})(module, module.exports); return module.exports; })();\n' + server;
const main = path.join(work, 'bundle.js');
fs.writeFileSync(main, bundle);

// 2) Exe'yi oluştur; panel ve eklenti dosyaları içine gömülür.
const ico = path.join(work, 'HizliIndir.ico');
makeIcon(ico);
const assets = { 'ui/index.html': path.join(root, 'ui', 'index.html'), 'ui/icon.ico': ico };
for (const f of fs.readdirSync(path.join(root, 'extension'))) assets['extension/' + f] = path.join(root, 'extension', f);
const config = path.join(work, 'sea-config.json');
fs.writeFileSync(config, JSON.stringify({ main, output: exe, disableExperimentalSEAWarning: true, assets }, null, 2));
fs.rmSync(exe, { force: true });
execFileSync(process.execPath, ['--build-sea', config], { stdio: 'inherit' });

// 3) Konsol penceresi açılmasın: exe'yi "Windows uygulaması" olarak işaretle (PE Subsystem = 2).
const fd = fs.openSync(exe, 'r+');
const b = Buffer.alloc(4);
fs.readSync(fd, b, 0, 4, 0x3c);
const sub = b.readUInt32LE(0) + 24 + 68;
fs.readSync(fd, b, 0, 2, sub);
if (b.readUInt16LE(0) !== 3 && b.readUInt16LE(0) !== 2) throw new Error('Beklenmeyen exe biçimi');
b.writeUInt16LE(2, 0);
fs.writeSync(fd, b, 0, 2, sub);
fs.closeSync(fd);

console.log('Hazır:', exe, (fs.statSync(exe).size / 1048576).toFixed(0) + ' MB');

// 4) Kurulum sihirbazı: HizliIndir-Kurulum.exe (Windows'la gelen C# derleyicisiyle).
const csc = path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
if (!fs.existsSync(csc)) {
  console.log('C# derleyicisi bulunamadı, kurulum dosyası üretilmedi.');
  process.exit(0);
}
const zlib = require('zlib');

// Simge: mavi daire içinde beyaz indirme oku (16/32/48/256 piksel, .ico biçiminde).
function drawIcon(size) {
  const px = Buffer.alloc(size * size * 4);
  const k = size / 32;
  const segs = [[16, 7, 16, 20], [10, 14, 16, 20], [22, 14, 16, 20], [9, 25, 23, 25]];
  const SS = 4;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let circle = 0;
      let arrow = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const u = (x + (sx + 0.5) / SS) / k;
          const v = (y + (sy + 0.5) / SS) / k;
          if (Math.hypot(u - 16, v - 16) > 15) continue;
          circle++;
          for (const [x1, y1, x2, y2] of segs) {
            const dx = x2 - x1, dy = y2 - y1;
            const t = Math.max(0, Math.min(1, ((u - x1) * dx + (v - y1) * dy) / (dx * dx + dy * dy)));
            if (Math.hypot(u - (x1 + t * dx), v - (y1 + t * dy)) <= 1.75) { arrow++; break; }
          }
        }
      }
      const a = circle / (SS * SS);
      const w = circle ? arrow / circle : 0;
      const o = ((size - 1 - y) * size + x) * 4; // BMP satırları alttan üste
      px[o] = Math.round(235 + (255 - 235) * w); // B
      px[o + 1] = Math.round(111 + (255 - 111) * w); // G
      px[o + 2] = Math.round(31 + (255 - 31) * w); // R
      px[o + 3] = Math.round(a * 255);
    }
  }
  const head = Buffer.alloc(40);
  head.writeUInt32LE(40, 0);
  head.writeInt32LE(size, 4);
  head.writeInt32LE(size * 2, 8);
  head.writeUInt16LE(1, 12);
  head.writeUInt16LE(32, 14);
  const mask = Buffer.alloc(Math.ceil(size / 32) * 4 * size);
  return Buffer.concat([head, px, mask]);
}
function makeIcon(file) {
  const sizes = [16, 32, 48, 256];
  const images = sizes.map(drawIcon);
  const dir = Buffer.alloc(6 + 16 * sizes.length);
  dir.writeUInt16LE(1, 2);
  dir.writeUInt16LE(sizes.length, 4);
  let offset = dir.length;
  sizes.forEach((s, i) => {
    const e = 6 + 16 * i;
    dir[e] = s === 256 ? 0 : s;
    dir[e + 1] = s === 256 ? 0 : s;
    dir.writeUInt16LE(1, e + 4);
    dir.writeUInt16LE(32, e + 6);
    dir.writeUInt32LE(images[i].length, e + 8);
    dir.writeUInt32LE(offset, e + 12);
    offset += images[i].length;
  });
  fs.writeFileSync(file, Buffer.concat([dir, ...images]));
}

const payload = path.join(work, 'payload.gz');
fs.writeFileSync(payload, zlib.gzipSync(fs.readFileSync(exe), { level: 9 }));

const src = path.join(root, 'installer');
const common = ['/nologo', '/codepage:65001', '/target:winexe', '/optimize+', '/win32icon:' + ico,
  '/reference:System.Windows.Forms.dll', '/reference:System.Drawing.dll'];
const uninst = path.join(work, 'Kaldir.exe');
execFileSync(csc, [...common, '/out:' + uninst, path.join(src, 'Kaldir.cs'), path.join(src, 'Ortak.cs')], { stdio: 'inherit' });
const setup = path.join(dist, 'HizliIndir-Kurulum.exe');
execFileSync(csc, [...common, '/out:' + setup,
  '/resource:' + payload + ',payload', '/resource:' + uninst + ',uninstaller', '/resource:' + ico + ',icon',
  path.join(src, 'Setup.cs'), path.join(src, 'Ortak.cs')], { stdio: 'inherit' });
console.log('Hazır:', setup, (fs.statSync(setup).size / 1048576).toFixed(0) + ' MB');
