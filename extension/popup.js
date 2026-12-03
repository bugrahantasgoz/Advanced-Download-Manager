const enabled = document.getElementById('enabled');
const minSizeMB = document.getElementById('minSizeMB');
const statusEl = document.getElementById('status');

const openPanel = document.getElementById('openPanel');
openPanel.addEventListener('change', () => chrome.storage.local.set({ openPanel: openPanel.checked }));

chrome.storage.local.get({ enabled: true, minSizeMB: 1, openPanel: true }).then((s) => {
  openPanel.checked = s.openPanel !== false;
  enabled.checked = s.enabled !== false;
  minSizeMB.value = s.minSizeMB;
});
enabled.addEventListener('change', () => chrome.storage.local.set({ enabled: enabled.checked }));
minSizeMB.addEventListener('change', () => chrome.storage.local.set({ minSizeMB: Math.max(0, Number(minSizeMB.value) || 0) }));

fetch('http://127.0.0.1:17890/api/ping', { signal: AbortSignal.timeout(2000) })
  .then((r) => r.json())
  .then(() => { statusEl.textContent = 'Uygulama çalışıyor'; statusEl.className = 'ok'; })
  .catch(() => { statusEl.textContent = 'Uygulama kapalı - indirmeler Chrome\'da kalır'; statusEl.className = 'bad'; });
