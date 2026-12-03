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
const assets = { 'ui/index.html': path.join(root, 'ui', 'index.html') };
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
