// Hızlı İndir - Chrome indirmelerini yakalayıp yerel uygulamaya aktarır.
// Uygulama kapalıysa ya da dosyayı hızlandıramayacaksa indirme Chrome'da normal şekilde sürer.
const APP = 'http://127.0.0.1:17890';

async function settings() {
  const s = await chrome.storage.local.get({ enabled: true, minSizeMB: 1 });
  return { enabled: s.enabled !== false, minSize: Math.max(0, Number(s.minSizeMB) || 0) * 1024 * 1024 };
}

async function cookieHeader(url) {
  try {
    const list = await chrome.cookies.getAll({ url });
    return list.map((c) => `${c.name}=${c.value}`).join('; ');
  } catch {
    return '';
  }
}

async function sendToApp(payload) {
  const r = await fetch(APP + '/api/add', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(10000),
  });
  const j = await r.json();
  if (!j.ok) throw new Error(j.error || 'Uygulama indirmeyi kabul etmedi');
  return j;
}

// true dönerse indirmeyi uygulama devraldı.
async function takeOver(item) {
  const url = item.finalUrl || item.url;
  if (!/^https?:/i.test(url)) return false; // blob:, data: vb. yalnızca tarayıcıda indirilebilir
  const cfg = await settings();
  if (!cfg.enabled) return false;
  if (item.fileSize > 0 && item.fileSize < cfg.minSize) return false;

  await sendToApp({
    url,
    filename: (item.filename || '').split(/[\\/]/).pop(),
    referrer: item.referrer || '',
    cookies: await cookieHeader(url),
    userAgent: navigator.userAgent,
    mime: item.mime || '',
    minSize: cfg.minSize,
    fromBrowser: true,
  });

  try { await chrome.downloads.cancel(item.id); } catch { /* zaten bitmiş olabilir */ }
  try { await chrome.downloads.erase({ id: item.id }); } catch { /* önemli değil */ }
  showPanel();
  return true;
}

// İndirme uygulamaya geçince paneli öne getir (ayarlardan kapatılabilir).
async function showPanel() {
  try {
    const s = await chrome.storage.local.get({ openPanel: true });
    if (s.openPanel === false) return;
    const tabs = (await chrome.tabs.query({})).filter((t) => (t.url || '').startsWith(APP));
    if (tabs.length) {
      await chrome.tabs.update(tabs[0].id, { active: true });
      await chrome.windows.update(tabs[0].windowId, { focused: true });
    } else {
      await chrome.tabs.create({ url: APP });
    }
  } catch { /* panel açılamadıysa indirme yine de sürer */ }
}

// Uygulamaya "eklenti kurulu" bilgisini ver (paneldeki kurulum kutusu kapanır).
function hello() {
  fetch(APP + '/api/hello', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(3000),
  }).catch(() => {});
}
chrome.runtime.onStartup.addListener(hello);
hello();

chrome.downloads.onDeterminingFilename.addListener((item, suggest) => {
  takeOver(item)
    .then((taken) => { if (!taken) suggest(); })
    .catch(() => suggest());
  return true; // suggest() sonradan çağrılacak
});

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: 'hizli-indir',
    title: 'Hızlı İndir ile indir',
    contexts: ['link', 'image', 'video', 'audio'],
  });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== 'hizli-indir') return;
  const url = info.linkUrl || info.srcUrl;
  if (!url || !/^https?:/i.test(url)) return;
  try {
    await sendToApp({
      url,
      referrer: info.pageUrl || (tab && tab.url) || '',
      cookies: await cookieHeader(url),
      userAgent: navigator.userAgent,
    });
  } catch {
    // Uygulama kapalı ya da kabul etmedi: Chrome'un kendi indirmesine bırak.
    // (Uygulama kapalıyken onDeterminingFilename de devralamaz, döngü oluşmaz.)
    chrome.downloads.download({ url });
  }
});
