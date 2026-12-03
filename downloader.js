'use strict';
// Hızlı İndir - çok bağlantılı, kaldığı yerden devam eden indirme motoru.
const http = require('http');
const https = require('https');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { execFile } = require('child_process');

const MIN_SEG = 1024 * 1024; // bir parçanın en küçük boyutu
const PART_EXT = '.hizli'; // yarım dosya uzantısı
const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const agents = {
  'http:': new http.Agent({ keepAlive: true }),
  'https:': new https.Agent({ keepAlive: true }),
};

function sleep(ms, signal) {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    if (signal) signal.addEventListener('abort', () => { clearTimeout(t); resolve(); }, { once: true });
  });
}

function httpError(status) {
  const e = new Error('Sunucu hatası: HTTP ' + status);
  e.http = status;
  return e;
}

// Yönlendirmeleri izleyen GET isteği. Yanıt gövdesi okunmadan döner.
function request(url, headers, signal, hops = 0) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(url); } catch { return reject(new Error('Geçersiz adres')); }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') {
      return reject(new Error('Yalnızca http/https adresleri desteklenir'));
    }
    const mod = u.protocol === 'https:' ? https : http;
    const req = mod.get(u, { headers, agent: agents[u.protocol], signal }, (res) => {
      const loc = res.headers.location;
      if (res.statusCode >= 300 && res.statusCode < 400 && loc) {
        res.resume();
        if (hops >= 10) return reject(new Error('Çok fazla yönlendirme'));
        let next;
        try { next = new URL(loc, u); } catch { return reject(new Error('Geçersiz yönlendirme')); }
        const h = { ...headers };
        if (next.host !== u.host) delete h.cookie; // çerezleri başka siteye taşıma
        return resolve(request(next.href, h, signal, hops + 1));
      }
      resolve({ res, url: u.href });
    });
    // 30 sn hiç veri gelmezse bağlantıyı kopmuş say
    req.setTimeout(30000, () => req.destroy(new Error('Sunucu yanıt vermiyor')));
    req.on('error', reject);
  });
}

function dispositionName(h) {
  if (!h) return '';
  let m = /filename\*\s*=\s*[^']*'[^']*'([^;]+)/i.exec(h);
  if (m) {
    try { return decodeURIComponent(m[1].trim()); } catch { /* alttakine düş */ }
  }
  m = /filename\s*=\s*"([^"]*)"/i.exec(h) || /filename\s*=\s*([^;]+)/i.exec(h);
  if (!m) return '';
  let v = m[1].trim();
  const utf = Buffer.from(v, 'latin1').toString('utf8');
  if (!utf.includes('�')) v = utf;
  if (/%[0-9a-f]{2}/i.test(v)) {
    try { v = decodeURIComponent(v); } catch { /* olduğu gibi kalsın */ }
  }
  return v;
}

function urlName(url) {
  try {
    const p = new URL(url).pathname.split('/').filter(Boolean).pop() || '';
    return decodeURIComponent(p);
  } catch { return ''; }
}

function sanitize(name) {
  let n = String(name || '').split(/[\\/]/).pop() || '';
  n = n.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '').trim();
  if (!n) n = 'indirme';
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(n)) n = '_' + n;
  if (n.length > 180) {
    const ext = path.extname(n).slice(0, 20);
    n = n.slice(0, 180 - ext.length) + ext;
  }
  return n;
}

// NTFS'te dosyayı "seyrek" işaretle: büyük dosyalarda baştan sıfır doldurma beklemesi olmaz.
function markSparse(file) {
  if (process.platform !== 'win32') return Promise.resolve();
  return new Promise((resolve) => execFile('fsutil', ['sparse', 'setflag', file], () => resolve()));
}

class Task {
  constructor(mgr, d) {
    Object.assign(this, {
      id: crypto.randomUUID(), url: '', directUrl: null, headers: {}, name: '', dir: '',
      total: -1, resumable: false, segments: [], status: 'queued', error: '',
      addedAt: Date.now(), doneAt: 0, conns: 8,
    }, d);
    this.mgr = mgr;
    this.fh = null;
    this.active = 0;
    this.samples = [];
    this.speed = 0;
    this.note = '';
    this.ac = null;
    this.running = null;
  }

  get file() { return path.join(this.dir, this.name); }
  get part() { return this.file + PART_EXT; }

  get downloaded() {
    if (this.status === 'done') return Math.max(this.total, 0);
    let n = 0;
    for (const s of this.segments) {
      n += s.end >= 0 ? Math.max(0, Math.min(s.pos, s.end + 1) - s.start) : s.pos;
    }
    return n;
  }

  toJSON() {
    const { id, url, directUrl, headers, name, dir, total, resumable, status, error, addedAt, doneAt, conns } = this;
    const segments = this.segments.map(({ start, end, pos, done }) => ({ start, end, pos, done }));
    return { id, url, directUrl, headers, name, dir, total, resumable, segments, status, error, addedAt, doneAt, conns };
  }

  snapshot() {
    const total = this.total;
    const done = this.status === 'done';
    return {
      id: this.id, name: this.name, dir: this.dir, url: this.url, total,
      downloaded: this.downloaded, speed: this.speed, status: this.status, error: this.error,
      note: this.status === 'downloading' ? this.note : '', conns: this.active,
      resumable: this.resumable, addedAt: this.addedAt,
      segs: done ? [[0, 1]] : total > 0
        ? this.segments.map((s) => [s.start / total, Math.max(0, Math.min(s.pos, s.end + 1) - s.start) / total])
        : [],
    };
  }

  reqHeaders(url) {
    const h = { 'user-agent': this.headers.ua || DEFAULT_UA, accept: '*/*', 'accept-encoding': 'identity' };
    if (this.headers.referer) h.referer = this.headers.referer;
    if (this.headers.cookie) {
      try {
        if (new URL(url).host === new URL(this.url).host) h.cookie = this.headers.cookie;
      } catch { /* çerez gönderme */ }
    }
    return h;
  }

  // Dosya boyutunu ve sunucunun parçalı indirmeyi destekleyip desteklemediğini öğren.
  async probe() {
    const ac = new AbortController();
    const { res, url } = await request(this.url, { ...this.reqHeaders(this.url), range: 'bytes=0-0' }, ac.signal);
    const info = { finalUrl: url, type: res.headers['content-type'] || '', disposition: res.headers['content-disposition'] || '' };
    const status = res.statusCode;
    const cr = /bytes\s+\d+-\d+\/(\d+)/i.exec(res.headers['content-range'] || '');
    res.destroy();
    ac.abort();
    if (status === 206 && cr) {
      this.total = Number(cr[1]);
      this.resumable = true;
    } else if (status === 200 || status === 206) {
      const len = Number(res.headers['content-length']);
      this.total = status === 200 && Number.isFinite(len) && len >= 0 ? len : -1;
      this.resumable = false;
    } else {
      throw httpError(status);
    }
    this.directUrl = url !== this.url ? url : null;
    return info;
  }

  split() {
    if (!this.resumable) return null;
    let best = null;
    let rem = 0;
    for (const s of this.segments) {
      if (!s.busy || s.done) continue;
      const r = s.end - s.pos + 1;
      if (r > rem) { rem = r; best = s; }
    }
    if (!best || rem < 2 * MIN_SEG) return null;
    const mid = best.pos + Math.ceil(rem / 2);
    const seg = { start: mid, end: best.end, pos: mid, done: false, busy: false, fails: 0 };
    best.end = mid - 1;
    this.segments.push(seg);
    return seg;
  }

  // Bir parçayı indirir. Parça bittiyse true döner.
  async fetchSeg(seg) {
    const ranged = this.resumable;
    if (!ranged) {
      seg.pos = 0;
      await this.fh.truncate(0);
    }
    const url = this.directUrl || this.url;
    const headers = this.reqHeaders(url);
    if (ranged) headers.range = `bytes=${seg.pos}-${seg.end}`;
    const { res } = await request(url, headers, this.ac.signal);
    try {
      if (res.statusCode !== (ranged ? 206 : 200)) {
        this.directUrl = null; // süresi dolmuş bağlantı olabilir, asıl adresten yeniden dene
        throw httpError(res.statusCode);
      }
      if (ranged) {
        const m = /bytes\s+(\d+)-/i.exec(res.headers['content-range'] || '');
        if (!m || Number(m[1]) !== seg.pos) throw httpError(res.statusCode);
      }
      for await (const chunk of res) {
        if (this.status !== 'downloading') return false;
        let buf = chunk;
        if (ranged) {
          const room = seg.end - seg.pos + 1; // seg.end başka bir bağlantıya bölününce küçülebilir
          if (room <= 0) break;
          if (buf.length > room) buf = buf.subarray(0, room);
        }
        const at = seg.pos;
        await this.fh.write(buf, 0, buf.length, at);
        seg.pos = at + buf.length;
        seg.fails = 0;
        this.note = '';
        if (ranged && seg.pos > seg.end) break;
      }
    } finally {
      res.destroy();
    }
    if (this.status !== 'downloading') return false;
    if (ranged) {
      if (seg.pos <= seg.end) throw new Error('Bağlantı erken kapandı');
    } else {
      if (this.total > 0 && seg.pos < this.total) throw new Error('Bağlantı erken kapandı');
      this.total = seg.pos;
      seg.end = seg.pos - 1;
    }
    return true;
  }

  async worker() {
    this.active++;
    try {
      while (this.status === 'downloading') {
        const seg = this.segments.find((s) => !s.done && !s.busy) || this.split();
        if (!seg) break;
        seg.busy = true;
        try {
          if (await this.fetchSeg(seg)) seg.done = true;
        } catch (e) {
          if (this.status !== 'downloading') break;
          seg.fails = (seg.fails || 0) + 1;
          this.note = e.message + ' - yeniden deneniyor';
          if (e.http) {
            // Sunucu bu kadar bağlantıya izin vermiyor olabilir: bağlantı sayısını azalt.
            if (seg.fails >= 3 && this.active > 1) break;
            if (seg.fails >= 6) { this.note = e.message; break; }
          }
          // Ağ hatalarında pes etme: bağlantı gelene kadar aralıklarla dene.
          await sleep(Math.min(15000, 500 * 2 ** Math.min(seg.fails, 5)), this.ac.signal);
        } finally {
          seg.busy = false;
        }
      }
    } finally {
      this.active--;
    }
  }

  async run() {
    this.status = 'downloading';
    this.error = '';
    this.note = '';
    this.samples = [];
    this.ac = new AbortController();
    try {
      await fsp.mkdir(this.dir, { recursive: true });
      const keep = this.resumable && this.segments.length > 0 && fs.existsSync(this.part);
      if (!keep) this.segments = [];
      this.fh = await fsp.open(this.part, keep ? 'r+' : 'w+');
      if (!keep) {
        if (this.resumable && this.total > 0) {
          const n = Math.max(1, Math.min(this.conns, Math.floor(this.total / MIN_SEG)));
          const size = Math.ceil(this.total / n);
          for (let start = 0; start < this.total; start += size) {
            this.segments.push({ start, end: Math.min(this.total - 1, start + size - 1), pos: start, done: false });
          }
          await markSparse(this.part);
          await this.fh.truncate(this.total);
        } else {
          this.segments.push({ start: 0, end: this.total > 0 ? this.total - 1 : -1, pos: 0, done: this.total === 0 });
        }
      }
      for (const s of this.segments) { s.busy = false; s.fails = 0; }
      const n = this.resumable ? this.conns : 1;
      await Promise.all(Array.from({ length: n }, () => this.worker()));
      await this.fh.close();
      this.fh = null;
      if (this.status !== 'downloading') return; // duraklatıldı ya da iptal edildi
      if (!this.segments.every((s) => s.done)) throw new Error(this.note || 'İndirme tamamlanamadı');
      const part = this.part; // ad değişirse yarım dosyanın yolu da değişir, önce al
      if (fs.existsSync(this.file)) this.name = this.mgr.uniqueName(this.dir, this.name, this);
      await fsp.rename(part, this.file);
      this.status = 'done';
      this.doneAt = Date.now();
      this.headers = {};
      this.directUrl = null;
    } catch (e) {
      if (this.fh) {
        await this.fh.close().catch(() => {});
        this.fh = null;
      }
      if (this.status === 'downloading') {
        this.status = 'error';
        this.error = e.message;
      }
    } finally {
      this.speed = 0;
      this.mgr.changed();
      this.mgr.pump();
    }
  }
}

class Manager {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.stateFile = path.join(dataDir, 'state.json');
    this.config = { dir: path.join(os.homedir(), 'Downloads'), conns: 8, maxActive: 3 };
    this.tasks = [];
    this.dirty = false;
    fs.mkdirSync(dataDir, { recursive: true });
    try {
      const s = JSON.parse(fs.readFileSync(this.stateFile, 'utf8'));
      Object.assign(this.config, s.config);
      this.tasks = (s.tasks || []).map((d) => new Task(this, d));
      for (const t of this.tasks) if (t.status === 'downloading') t.status = 'queued'; // yarım kalanları sürdür
    } catch { /* ilk çalıştırma */ }
    this.timer = setInterval(() => this.tick(), 500);
    this.ticks = 0;
    this.pump();
  }

  // Durum değişikliklerini (bitti, duraklatıldı, eklendi...) hemen diske yaz.
  changed() {
    this.dirty = true;
    if (this.saveSoon) return;
    this.saveSoon = setImmediate(() => { this.saveSoon = null; this.save(); });
  }

  tick() {
    const now = Date.now();
    let busy = false;
    for (const t of this.tasks) {
      if (t.status !== 'downloading') continue;
      busy = true;
      t.samples.push([now, t.downloaded]);
      if (t.samples.length > 10) t.samples.shift();
      const [t0, d0] = t.samples[0];
      t.speed = now > t0 ? Math.max(0, ((t.downloaded - d0) * 1000) / (now - t0)) : 0;
    }
    if (++this.ticks % 4 === 0 && (busy || this.dirty)) this.save();
  }

  save() {
    this.dirty = false;
    const tmp = this.stateFile + '.tmp';
    try {
      fs.writeFileSync(tmp, JSON.stringify({ config: this.config, tasks: this.tasks }));
      fs.renameSync(tmp, this.stateFile);
    } catch (e) {
      console.error('Durum kaydedilemedi:', e.message);
    }
  }

  uniqueName(dir, name, self) {
    const ext = path.extname(name);
    const base = name.slice(0, name.length - ext.length);
    for (let i = 0; ; i++) {
      const cand = i ? `${base} (${i})${ext}` : name;
      const full = path.join(dir, cand);
      const taken = fs.existsSync(full) || fs.existsSync(full + PART_EXT) ||
        this.tasks.some((t) => t !== self && t.status !== 'done' && t.dir === dir && t.name.toLowerCase() === cand.toLowerCase());
      if (!taken) return cand;
    }
  }

  pump() {
    let running = this.tasks.filter((t) => t.status === 'downloading').length;
    const queued = this.tasks.filter((t) => t.status === 'queued').sort((a, b) => a.addedAt - b.addedAt);
    for (const t of queued) {
      if (running >= this.config.maxActive) break;
      running++;
      t.conns = this.config.conns;
      t.running = t.run();
    }
  }

  async add(o) {
    const url = String(o.url || '').trim();
    if (!/^https?:\/\//i.test(url)) throw new Error('Geçerli bir http/https adresi girin');
    const same = this.tasks.find((t) => t.url === url && (t.status === 'downloading' || t.status === 'queued'));
    if (same) return same;
    const t = new Task(this, {
      url, dir: this.config.dir, conns: this.config.conns,
      headers: { ua: String(o.userAgent || ''), referer: String(o.referrer || ''), cookie: String(o.cookies || '') },
    });
    const info = await t.probe();
    const given = o.filename ? sanitize(o.filename) : '';
    if (o.fromBrowser) {
      // Tarayıcıdan gelenlerde yalnızca gerçekten hızlandırabileceklerimizi devral.
      if (!t.resumable) throw new Error('Sunucu parçalı indirmeyi desteklemiyor');
      if (o.minSize && t.total < o.minSize) throw new Error('Dosya küçük');
      const html = /^text\/html/i.test(info.type);
      if (html && !/^text\/html/i.test(o.mime || '') && !/\.html?$/i.test(given)) {
        throw new Error('Sunucu dosya yerine sayfa döndürdü');
      }
    }
    t.name = this.uniqueName(t.dir, given || sanitize(dispositionName(info.disposition) || urlName(info.finalUrl) || urlName(url)));
    this.tasks.unshift(t);
    this.changed();
    this.pump();
    return t;
  }

  async stop(t, status) {
    t.status = status;
    if (t.ac) t.ac.abort();
    if (t.running) await t.running;
    t.status = status;
  }

  async action(id, action) {
    const t = this.tasks.find((x) => x.id === id);
    if (!t) throw new Error('İndirme bulunamadı');
    if (action === 'pause') {
      if (t.status === 'downloading' || t.status === 'queued') await this.stop(t, 'paused');
    } else if (action === 'resume') {
      if (t.status === 'paused' || t.status === 'error') {
        if (t.running) await t.running;
        t.status = 'queued';
        t.error = '';
      }
    } else if (action === 'remove') {
      const wasDone = t.status === 'done';
      await this.stop(t, 'removed');
      this.tasks = this.tasks.filter((x) => x !== t);
      if (!wasDone) await fsp.unlink(t.part).catch(() => {});
    } else if (action === 'open') {
      if (t.status === 'done' && fs.existsSync(t.file)) execFile('explorer.exe', [t.file], () => {});
      else throw new Error('Dosya bulunamadı');
    } else if (action === 'folder') {
      const f = t.status === 'done' ? t.file : t.part;
      if (fs.existsSync(f)) execFile('explorer.exe', ['/select,', f], () => {});
      else execFile('explorer.exe', [t.dir], () => {});
    } else {
      throw new Error('Bilinmeyen işlem');
    }
    this.changed();
    this.pump();
  }

  clearDone() {
    this.tasks = this.tasks.filter((t) => t.status !== 'done');
    this.changed();
  }

  setConfig(c) {
    if (c.dir !== undefined) {
      const dir = path.resolve(String(c.dir).trim());
      fs.mkdirSync(dir, { recursive: true });
      this.config.dir = dir;
    }
    if (c.conns !== undefined) this.config.conns = Math.max(1, Math.min(32, Math.floor(Number(c.conns)) || 8));
    if (c.maxActive !== undefined) this.config.maxActive = Math.max(1, Math.min(10, Math.floor(Number(c.maxActive)) || 3));
    this.changed();
    this.pump();
  }

  list() {
    return { config: this.config, tasks: this.tasks.map((t) => t.snapshot()) };
  }

  async shutdown() {
    clearInterval(this.timer);
    const live = this.tasks.filter((t) => t.status === 'downloading');
    for (const t of live) if (t.ac) t.ac.abort();
    // 'downloading' olarak kaydet ki sonraki açılışta kendiliğinden sürsün
    this.save();
  }
}

module.exports = { Manager };
