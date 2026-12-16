// Service worker: starts the picker, fetches images it is allowed to read,
// opens the editor tab, and prints the editor tab to PDF via the DevTools protocol.

const DEFAULTS = { rootFolder: 'WebPagePDFs', paper: 'A4', includeHeader: true };
const PAPER_IN = { A4: [8.27, 11.69], Letter: [8.5, 11] };

chrome.action.onClicked.addListener(async (tab) => {
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
  } catch (e) {
    chrome.action.setBadgeBackgroundColor({ tabId: tab.id, color: '#d93025' });
    chrome.action.setBadgeText({ tabId: tab.id, text: '!' });
    setTimeout(() => chrome.action.setBadgeText({ tabId: tab.id, text: '' }), 3000);
  }
});

// Drafts (cleaned HTML handed to the editor) live in storage.local; drop them when the editor closes.
async function purgeDrafts() {
  const all = await chrome.storage.local.get(null);
  const keys = Object.keys(all).filter((k) => k.startsWith('draft_'));
  if (keys.length) await chrome.storage.local.remove(keys);
}
chrome.runtime.onStartup.addListener(purgeDrafts);
chrome.runtime.onInstalled.addListener(purgeDrafts);
chrome.tabs.onRemoved.addListener(async (tabId) => {
  const { draftTabs = {} } = await chrome.storage.session.get('draftTabs');
  if (draftTabs[tabId]) {
    await chrome.storage.local.remove(draftTabs[tabId]);
    delete draftTabs[tabId];
    await chrome.storage.session.set({ draftTabs });
  }
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  switch (msg && msg.type) {
    case 'fetchImage':
      fetchImage(msg.url).then(sendResponse, (e) => sendResponse({ ok: false, error: String(e) }));
      return true;
    case 'expectDownload':
      chrome.storage.session.set({ ['dl_' + msg.url]: msg.filename }).then(() => sendResponse({ ok: true }));
      return true;
    case 'openEditor':
      openEditor(msg.key).then(sendResponse, (e) => sendResponse({ ok: false, error: String(e) }));
      return true;
    case 'printTab':
      if (!sender.tab || !(sender.url || '').startsWith(chrome.runtime.getURL('editor.html'))) {
        sendResponse({ ok: false, error: 'Not allowed' });
        return false;
      }
      printTab(sender.tab.id, msg).then(sendResponse, (e) =>
        sendResponse({ ok: false, error: (e && e.message) || String(e) }));
      return true;
  }
  return false;
});

async function getSettings() {
  const s = await chrome.storage.local.get(Object.keys(DEFAULTS));
  return { ...DEFAULTS, ...s };
}

async function openEditor(key) {
  const tab = await chrome.tabs.create({
    url: chrome.runtime.getURL('editor.html?key=' + encodeURIComponent(key)),
    active: true,
  });
  const { draftTabs = {} } = await chrome.storage.session.get('draftTabs');
  draftTabs[tab.id] = key;
  await chrome.storage.session.set({ draftTabs });
  return { ok: true };
}

async function fetchImage(url) {
  // activeTab covers the clicked page's own origin (with cookies). Other hosts only allow this if they send
  // CORS headers; when both attempts fail, the editor tab loads the image directly from its address.
  const r = await fetch(url, { credentials: 'include' }).catch(() => fetch(url, { credentials: 'omit' }));
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const buf = await r.arrayBuffer();
  let type = (r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (!type.startsWith('image/')) {
    if (/\.svg(\?|#|$)/i.test(url)) type = 'image/svg+xml';
    else throw new Error('Not an image: ' + type);
  }
  const u8 = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < u8.length; i += 0x8000) {
    bin += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  }
  return { ok: true, dataUrl: `data:${type};base64,${btoa(bin)}` };
}

function cleanSegment(s) {
  return String(s)
    .replace(/\s*:\s*/g, ' - ')
    .replace(/\s+/g, ' ')
    .replace(/[<>:"|?*\\/\x00-\x1f]/g, '_')
    .replace(/[. ]+$/g, '')
    .trim()
    .slice(0, 120);
}
function cleanPath(p) {
  return String(p || '')
    .split(/[\\/]+/)
    .map((x) => x.trim())
    .filter((x) => x && x !== '.' && x !== '..')
    .map(cleanSegment)
    .filter(Boolean)
    .join('/');
}

async function printTab(tabId, m) {
  const s = await getSettings();
  const [w, h] = PAPER_IN[m.paper] || PAPER_IN.A4;
  const inch = (mm) => Math.max(0, Math.min(3, (Number(mm) || 0) / 25.4));
  const mg = m.margins || {};
  await chrome.debugger.attach({ tabId }, '1.3');
  let data;
  try {
    const r = await chrome.debugger.sendCommand({ tabId }, 'Page.printToPDF', {
      printBackground: true,
      landscape: !!m.landscape,
      paperWidth: w,
      paperHeight: h,
      marginTop: inch(mg.t),
      marginRight: inch(mg.r),
      marginBottom: inch(mg.b),
      marginLeft: inch(mg.l),
      transferMode: 'ReturnAsBase64',
    });
    data = r.data;
  } finally {
    await chrome.debugger.detach({ tabId }).catch(() => {});
  }
  const rawBytes = Math.floor(data.length * 0.75);
  if (rawBytes > 44 * 1024 * 1024) return { ok: false, tooLarge: true, bytes: rawBytes };  // too big to pass between extension parts
  const name = cleanSegment(m.name || 'page') || 'page';
  const filename = [cleanPath(s.rootFolder), cleanPath(m.relPath), name + '.pdf'].filter(Boolean).join('/');
  return { ok: true, b64: data, filename };
}

// Force the exact file name we chose for downloads this extension starts (blob: downloads can otherwise
// end up with a random name).
chrome.downloads.onDeterminingFilename.addListener((item, suggest) => {
  if (item.byExtensionId !== chrome.runtime.id) return;
  const k = 'dl_' + item.url;
  chrome.storage.session.get(k).then((o) => {
    const filename = o[k];
    if (filename) {
      chrome.storage.session.remove(k);
      suggest({ filename, conflictAction: 'uniquify' });
    } else suggest();
  });
  return true;
});
