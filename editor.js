// Editor tab: shows the cleaned content on a paper-sized preview, lets the user reorder /
// edit / delete parts and choose margins, then prints this very tab to PDF.
(async () => {
  const $ = (id) => document.getElementById(id);
  const key = new URLSearchParams(location.search).get('key');
  const data = key ? (await chrome.storage.local.get(key))[key] : null;
  if (!data) {
    document.body.innerHTML = '<p style="padding:24px;font:14px system-ui">This draft is no longer available. Close this tab and clip the page again.</p>';
    return;
  }
  const settings = await chrome.storage.local.get({ paper: 'A4' });

  // ---------- paper & margins ----------
  const PAPERS = { A4: [210, 297], Letter: [215.9, 279.4] };
  const MIN_MM = 5;            // safe minimum: printers/viewers clip closer than this
  const MAX_FRAC = 0.25;       // safe maximum per side: 25% of the page width (content keeps >= 50%)
  const SIDES = [['t', 'Top'], ['r', 'Right'], ['b', 'Bottom'], ['l', 'Left']];
  let paper = PAPERS[data.paper] ? data.paper : (PAPERS[settings.paper] ? settings.paper : 'A4');
  let landscape = !!data.landscape;
  const m = Object.assign({ t: MIN_MM, r: MIN_MM, b: MIN_MM, l: MIN_MM }, data.margins || {});

  const dims = () => { const [w, h] = PAPERS[paper]; return landscape ? [h, w] : [w, h]; };
  const maxMm = () => Math.floor(dims()[0] * MAX_FRAC);
  const clamp = (v) => {
    v = Number(v);
    if (!isFinite(v)) v = MIN_MM;
    return Math.round(Math.min(maxMm(), Math.max(MIN_MM, v)));
  };

  const inputs = {};
  for (const [k, label] of SIDES) {
    const wrap = document.createElement('div');
    wrap.className = 'm';
    wrap.innerHTML = `<span>${label}</span><input type="range" step="1"><input type="number" step="1">`;
    const [range, num] = wrap.querySelectorAll('input');
    inputs[k] = { range, num };
    const onInput = (src) => () => setMargin(k, src.value, src === num);
    range.addEventListener('input', onInput(range));
    num.addEventListener('input', onInput(num));
    num.addEventListener('change', () => setMargin(k, num.value, false));
    $('mrows').appendChild(wrap);
  }
  function setMargin(k, v, typing) {
    if (typing && (v === '' || Number(v) < MIN_MM)) return;   // let the user finish typing; fixed on change
    const c = clamp(v);
    if ($('link').checked) for (const [s] of SIDES) m[s] = c; else m[k] = c;
    layout();
  }

  const host = $('paperHost');
  const shadow = host.attachShadow({ mode: 'open' });
  function layout() {
    const mx = maxMm();
    for (const [k] of SIDES) {
      m[k] = clamp(m[k]);
      inputs[k].range.min = inputs[k].num.min = MIN_MM;
      inputs[k].range.max = inputs[k].num.max = mx;
      inputs[k].range.value = inputs[k].num.value = m[k];
    }
    const [w, h] = dims();
    $('limits').textContent = `${MIN_MM}–${mx} mm`;
    $('pageinfo').textContent = `${paper} · ${w} × ${h} mm`;
    for (const b of document.querySelectorAll('[data-preset]')) {
      b.classList.toggle('on', SIDES.every(([k]) => m[k] === Number(b.dataset.preset)));
    }
    host.style.width = w + 'mm';
    host.style.minHeight = h + 'mm';
    host.style.padding = `${m.t}mm ${m.r}mm ${m.b}mm ${m.l}mm`;
    const c = shadow.getElementById('c');
    if (c) c.style.setProperty('--pg', (h - m.t - m.b) + 'mm');
  }
  $('paper').value = paper;
  $('land').checked = landscape;
  $('paper').onchange = () => { paper = $('paper').value; layout(); };
  $('land').onchange = () => { landscape = $('land').checked; layout(); };
  for (const b of document.querySelectorAll('[data-preset]')) {
    b.onclick = () => { for (const [k] of SIDES) m[k] = Number(b.dataset.preset); layout(); };
  }
  let breakLevel = [0, 1, 2, 3].includes(Number(data.breakLevel)) ? Number(data.breakLevel) : 0;
  $('brk').value = String(breakLevel);
  let tight = !!data.tight;
  let applyBreaks = () => { c.className = 'wp2pdf-root' + (breakLevel ? ' b' + breakLevel : '') + (tight ? ' tight' : ''); };
  $('brk').onchange = () => { breakLevel = Number($('brk').value); applyBreaks(); };
  $('noteX').onclick = () => { $('note').style.display = 'none'; };
  $('name').value = data.title || 'page';
  $('rel').value = data.relPath || '';

  // ---------- content ----------
  const doc = new DOMParser().parseFromString(data.html, 'text/html');
  const css = (doc.querySelector('style') || {}).textContent || '';
  const rootEl = doc.querySelector('.wp2pdf-root');
  shadow.innerHTML = `
<style>${css}</style>
<style>
  #c{outline:none;min-height:40px;
     background-image:repeating-linear-gradient(to bottom,transparent 0,transparent calc(var(--pg,250mm) - 1px),rgba(220,38,38,.45) calc(var(--pg,250mm) - 1px),rgba(220,38,38,.45) var(--pg,250mm))}
  .wp2pdf-blk{position:relative}
  .wp2pdf-blk:hover{outline:1px dashed #ff8205;outline-offset:3px}
  .drop-before{box-shadow:0 -4px 0 #fa500f}.drop-after{box-shadow:0 4px 0 #fa500f}
  .hov{position:absolute;pointer-events:none;border:2px solid #dc2626;background:rgba(220,38,38,.22);display:none;z-index:5}
  .fbar{position:absolute;display:none;z-index:6;gap:2px;background:#1e1e1e;border-radius:6px;padding:2px;font:13px system-ui}
  .fbar button,.fbar .h{background:transparent;color:#fff;border:0;border-radius:4px;padding:2px 7px;cursor:pointer;font:inherit}
  .fbar .h{cursor:grab}
  .fbar button:hover,.fbar .h:hover{background:#fa500f}
  #c.b1 h1,#c.b2 h1,#c.b2 h2,#c.b3 h1,#c.b3 h2,#c.b3 h3{break-before:page;page-break-before:always}
  .hide-part{display:none !important}
  #c.tight{line-height:1.3}
  #c.tight :is(p,ul,ol,blockquote,pre,figure,h1,h2,h3,h4,h5,h6){margin-top:.25em !important;margin-bottom:.25em !important}
  #c.tight .wp2pdf-blk{margin-bottom:6px}
  #c.tight li{margin:0 !important}
  #c h1.nobrk,#c h2.nobrk,#c h3.nobrk{break-before:auto !important;page-break-before:auto !important}
  #c h1.nobrk::before,#c h2.nobrk::before,#c h3.nobrk::before{display:none !important}
  @media screen{
    #c.b1 h1::before,#c.b2 h1::before,#c.b2 h2::before,#c.b3 h1::before,#c.b3 h2::before,#c.b3 h3::before{
      content:'new page';display:block;font:600 10px/14px system-ui,sans-serif;color:#fa500f;text-align:center;
      border-top:2px dashed #fa500f;padding-top:2px;margin-bottom:8px}
  }
  @media print{.hov,.fbar{display:none !important}#c{background:none !important}.wp2pdf-blk:hover{outline:none}}
</style>
<div id="c" class="wp2pdf-root" contenteditable="true"></div>
<div class="hov" id="hov"></div>
<div class="fbar" id="fbar"><span class="h" id="h" draggable="true" title="Drag to reorder">⠿</span>
  <button id="up" title="Move up">▲</button><button id="dn" title="Move down">▼</button>
  <button id="split" title="Split into separate parts you can reorder">⇲</button><button id="del" title="Delete block">✕</button></div>`;
  const c = shadow.getElementById('c');
  c.innerHTML = rootEl ? rootEl.innerHTML : '<p>Nothing to show.</p>';
  const hov = shadow.getElementById('hov');
  const fbar = shadow.getElementById('fbar');
  applyBreaks();
  layout();

  // The first heading never starts a new page when nothing real precedes it (otherwise page 1 is blank
  // apart from the 'Source:' line).
  function markFirstBreak() {
    c.querySelectorAll('.nobrk').forEach((e) => e.classList.remove('nobrk'));
    if (!breakLevel) return;
    const first = c.querySelector(['h1', 'h2', 'h3'].slice(0, breakLevel).join(','));
    if (!first) return;
    const r = document.createRange();
    r.setStart(c, 0);
    r.setEndBefore(first);
    const frag = r.cloneContents();
    frag.querySelectorAll('.wp2pdf-src').forEach((e) => e.remove());
    const empty = !frag.textContent.trim() && !frag.querySelector('img,svg,table,hr');
    if (empty) first.classList.add('nobrk');
  }
  const origApply = applyBreaks;
  applyBreaks = () => { origApply(); markFirstBreak(); };
  applyBreaks();
  let mt = null;
  new MutationObserver(() => { clearTimeout(mt); mt = setTimeout(markFirstBreak, 150); })
    .observe(c, { childList: true, subtree: true, characterData: true });

  // File name: the first, biggest heading (H1, else H2 ...), falling back to the page title.
  function deriveName() {
    for (let l = 1; l <= 6; l++) {
      for (const h of c.querySelectorAll('h' + l)) {
        const t = h.textContent.replace(/\s+/g, ' ').trim();
        if (t) return t;
      }
    }
    return data.title || 'page';
  }
  let nameDirty = false;
  $('name').addEventListener('input', () => { nameDirty = true; });
  $('name').value = deriveName();

  const setStatus = (t, cls) => { $('status').textContent = t || ''; $('status').className = cls || ''; };
  // Images that could not be embedded are loaded from their address here; printing must wait for them.
  const imagesReady = () => Promise.all([...c.querySelectorAll('img')].map((im) => im.complete || new Promise((done) => {
    im.addEventListener('load', done, { once: true });
    im.addEventListener('error', done, { once: true });
    setTimeout(done, 15000);
  })));
  imagesReady().then(() => {
    const broken = [...c.querySelectorAll('img')].filter((im) => im.complete && !im.naturalWidth).length;
    if (broken) setStatus(`${broken} image(s) could not be loaded.`, 'err');
  });

  // ---------- undo ----------
  const hist = [];
  let cleaned = null;          // { depth, tight } while a "Clean empty lines" step can still be undone
  let cleanedTotal = 0;
  const snap = () => {
    hist.push(c.innerHTML);
    if (hist.length > 40) { hist.shift(); if (cleaned) cleaned.depth--; }
  };
  const showCleaned = (on) => {
    $('compact').classList.toggle('done', on);
    $('compactLabel').textContent = on ? `✓ Cleaned · ${cleanedTotal} removed` : 'Clean empty lines';
  };
  $('undo').onclick = undo;
  $('tight').checked = tight;
  $('tight').onchange = () => { tight = $('tight').checked; applyBreaks(); };
  $('compact').onclick = compact;

  // Remove empty paragraphs, blank <br> runs and whitespace-only wrappers, then tighten spacing.
  function compact() {
    const KEEP = 'img,svg,math,video,canvas,table,hr,iframe,picture,object,embed';
    const blank = (t) => !t.replace(/[\s\u00a0\u200b\u200c\u200d\ufeff]+/g, '');
    const wasTight = tight;
    snap();
    if (!cleaned) cleaned = { depth: hist.length, tight: wasTight };
    let removed = 0;
    for (const br of [...c.querySelectorAll('br')]) {
      if (br.closest('pre')) continue;
      const side = (n, dir) => { while (n && n.nodeType === 3 && blank(n.nodeValue)) n = n[dir]; return n; };
      const prev = side(br.previousSibling, 'previousSibling');
      const next = side(br.nextSibling, 'nextSibling');
      if (!prev || !next || (prev.nodeName === 'BR')) { br.remove(); removed++; }
    }
    for (const el of [...c.querySelectorAll('*')].reverse()) {
      if (!el.isConnected || el.closest('pre') || el.closest('table') || el.closest('math') || el.tagName === 'BR') continue;
      if (el.matches(KEEP) || el.querySelector(KEEP)) continue;
      if (blank(el.textContent)) { el.remove(); removed++; }
    }
    for (const n of [...c.querySelectorAll('*')]) {       // stray blank text nodes between blocks
      for (const t of [...n.childNodes]) {
        if (t.nodeType === 3 && blank(t.nodeValue) && n.tagName !== 'PRE' && !/^(SPAN|A|B|I|EM|STRONG|CODE|LABEL)$/.test(n.tagName)) {
          if (t.previousSibling && t.nextSibling && t.previousSibling.nodeType === 1 && t.nextSibling.nodeType === 1 &&
              /^(SPAN|A|B|I|EM|STRONG|CODE|IMG)$/.test(t.previousSibling.tagName)) continue;   // keep spaces between inline items
          t.remove();
        }
      }
    }
    tight = true;
    $('tight').checked = true;
    applyBreaks();
    curBlk = null; fbar.style.display = 'none';
    cleanedTotal += removed;
    showCleaned(true);
    setStatus('');
  }
  function undo() {
    if (!hist.length) return;
    c.innerHTML = hist.pop();
    if (cleaned && hist.length < cleaned.depth) {       // the clean-up itself was undone
      tight = cleaned.tight; $('tight').checked = tight; applyBreaks();
      cleaned = null; cleanedTotal = 0; showCleaned(false);
    }
    fbar.style.display = 'none'; hov.style.display = 'none';
  }

  // ---------- modes ----------
  let mode = 'edit';
  function setMode(mm) {
    mode = mm;
    c.contentEditable = mm === 'edit' ? 'true' : 'false';
    $('mEdit').classList.toggle('on', mm === 'edit');
    $('mDel').classList.toggle('on', mm === 'del');
    fbar.style.display = 'none'; hov.style.display = 'none';
  }
  $('mEdit').onclick = () => setMode('edit');
  $('mDel').onclick = () => setMode('del');

  // ---------- block controls (edit mode) ----------
  let curBlk = null;
  const blocks = () => [...c.children].filter((e) => e.classList.contains('wp2pdf-blk'));
  const rel = (el) => {
    const r = el.getBoundingClientRect(), h = host.getBoundingClientRect();
    return { left: r.left - h.left, top: r.top - h.top, width: r.width, height: r.height, right: r.right - h.left };
  };
  c.addEventListener('mouseover', (e) => {
    if (mode !== 'edit') return;
    const b = e.target.closest && e.target.closest('.wp2pdf-blk');
    if (!b || b === curBlk) return;
    curBlk = b;
    fbar.style.display = 'flex';
    const r = rel(b);
    fbar.style.top = Math.max(0, r.top - 2) + 'px';
    fbar.style.left = Math.max(0, r.right - fbar.offsetWidth - 2) + 'px';
  });
  host.addEventListener('mouseleave', () => { if (mode === 'edit') { fbar.style.display = 'none'; curBlk = null; } });

  const move = (b, dir) => {
    const list = blocks(), i = list.indexOf(b), j = i + dir;
    if (i < 0 || j < 0 || j >= list.length) return;
    snap();
    if (dir < 0) c.insertBefore(b, list[j]); else c.insertBefore(list[j], b);
    curBlk = null; fbar.style.display = 'none';
  };
  shadow.getElementById('up').onclick = () => curBlk && move(curBlk, -1);
  shadow.getElementById('dn').onclick = () => curBlk && move(curBlk, 1);
  shadow.getElementById('del').onclick = () => {
    if (!curBlk) return;
    snap(); curBlk.remove(); curBlk = null; fbar.style.display = 'none';
  };
  shadow.getElementById('split').onclick = () => curBlk && split(curBlk);

  function split(b) {
    let el = b;
    for (;;) {
      if (/^(TABLE|PRE)$/.test(el.tagName)) { setStatus('Tables and code blocks cannot be split.', 'err'); return; }
      const kids = [...el.childNodes].filter((n) => n.nodeType === 1 || (n.nodeType === 3 && n.nodeValue.trim()));
      if (kids.length === 1 && kids[0].nodeType === 1 && !/^(IMG|svg|A|SPAN)$/i.test(kids[0].tagName)) el = kids[0];
      else break;
    }
    const parts = [...el.childNodes].filter((n) => n.nodeType === 1 || (n.nodeType === 3 && n.nodeValue.trim()));
    if (parts.length < 2) { setStatus('Nothing to split here.', 'err'); return; }
    snap();
    const wrapTag = /^(UL|OL)$/.test(el.tagName) ? el : null;
    const frag = document.createDocumentFragment();
    for (const p of parts) {
      const nb = document.createElement('div');
      nb.className = 'wp2pdf-blk';
      if (wrapTag) { const w = wrapTag.cloneNode(false); w.appendChild(p); nb.appendChild(w); }
      else if (p.nodeType === 3) { const sp = document.createElement('p'); sp.appendChild(p); nb.appendChild(sp); }
      else nb.appendChild(p);
      frag.appendChild(nb);
    }
    b.replaceWith(frag);
    curBlk = null; fbar.style.display = 'none';
    setStatus(`Split into ${parts.length} parts.`, 'ok');
  }

  // drag & drop reordering
  let dragBlk = null, dropBlk = null, dropBefore = true;
  const clearDrop = () => c.querySelectorAll('.drop-before,.drop-after').forEach((e) => e.classList.remove('drop-before', 'drop-after'));
  shadow.getElementById('h').addEventListener('dragstart', (e) => {
    dragBlk = curBlk;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', 'wp2pdf');
    if (dragBlk) e.dataTransfer.setDragImage(dragBlk, 10, 10);
  });
  c.addEventListener('dragover', (e) => {
    if (!dragBlk) return;
    e.preventDefault();
    const b = e.target.closest && e.target.closest('.wp2pdf-blk');
    clearDrop();
    if (!b || b === dragBlk) { dropBlk = null; return; }
    const r = b.getBoundingClientRect();
    dropBlk = b;
    dropBefore = e.clientY < r.top + r.height / 2;
    b.classList.add(dropBefore ? 'drop-before' : 'drop-after');
  });
  c.addEventListener('drop', (e) => {
    if (!dragBlk) return;
    e.preventDefault();
    clearDrop();
    if (dropBlk && dropBlk !== dragBlk) {
      snap();
      c.insertBefore(dragBlk, dropBefore ? dropBlk : dropBlk.nextSibling);
    }
    dragBlk = dropBlk = null; curBlk = null; fbar.style.display = 'none';
  });
  shadow.getElementById('h').addEventListener('dragend', () => { clearDrop(); dragBlk = dropBlk = null; });

  // ---------- remove-elements mode ----------
  let base = null, level = 0;
  const target = () => {
    let el = base;
    for (let i = 0; el && i < level; i++) {
      if (!el.parentElement || el.parentElement === c) break;
      el = el.parentElement;
    }
    return el;
  };
  const showHov = () => {
    const t = target();
    if (mode !== 'del' || !t || t === c) { hov.style.display = 'none'; return; }
    const r = rel(t);
    Object.assign(hov.style, { display: 'block', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
  };
  c.addEventListener('mousemove', (e) => {
    if (mode !== 'del') return;
    if (e.target !== base) { base = e.target; level = 0; }
    showHov();
  });
  c.addEventListener('click', (e) => {
    if (mode === 'edit') return;
    e.preventDefault();
    const t = target();
    if (!t || t === c) return;
    snap();
    t.remove();
    base = null; hov.style.display = 'none';
  });
  document.addEventListener('keydown', (e) => {
    if (mode === 'del' && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      level = Math.max(0, level + (e.key === 'ArrowUp' ? 1 : -1));
      e.preventDefault(); showHov();
    } else if ((e.ctrlKey || e.metaKey) && e.key === 's') {
      e.preventDefault(); save();
    } else if (e.key === 'Escape' && mode === 'del') setMode('edit');
  });

  // ---------- save ----------
  $('close').onclick = () => chrome.tabs.getCurrent((t) => t && chrome.tabs.remove(t.id));
  $('save').onclick = save;
  let saving = false;
  const roman = (n) => {
    const t = [[10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
    let o = '';
    for (const [v, r] of t) while (n >= v) { o += r; n -= v; }
    return o;
  };
  // Rough PDF weight of a block: embedded image bytes dominate.
  const weight = (b) => {
    let w = 20000 + b.textContent.length * 2;
    for (const im of b.querySelectorAll('img')) w += (im.getAttribute('src') || '').length * 0.75;
    return w;
  };
  const HARD_LIMIT = 40 * 1024 * 1024;   // largest single PDF we transfer reliably (Chrome caps messages near 64 MB)

  // Split into n parts of roughly equal weight (never an empty part).
  function planParts(n) {
    const list = blocks();
    n = Math.max(1, Math.min(n, list.length));
    if (n === 1) return [list];
    const w = list.map(weight);
    const total = w.reduce((t, x) => t + x, 0);
    const parts = [];
    let cur = [], acc = 0;
    for (let i = 0; i < list.length; i++) {
      cur.push(list[i]); acc += w[i];
      const left = list.length - i - 1, partsLeft = n - parts.length - 1;
      if (partsLeft > 0 && (acc >= (total / n) * (parts.length + 1) || left <= partsLeft)) {
        parts.push(cur); cur = [];
      }
    }
    if (cur.length) parts.push(cur);
    return parts;
  }

  async function printNow(name) {
    const res = await chrome.runtime.sendMessage({
      type: 'printTab', name, relPath: $('rel').value, margins: { ...m }, paper, landscape,
    });
    if (!res) throw new Error('PDF creation failed');
    if (!res.ok && !res.tooLarge) throw new Error(res.error || 'PDF creation failed');
    return res;
  }
  async function download(res) {
    const bin = atob(res.b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
    await chrome.runtime.sendMessage({ type: 'expectDownload', url, filename: res.filename });
    const id = await chrome.downloads.download({ url, filename: res.filename, conflictAction: 'uniquify', saveAs: false });
    const saved = await waitDownload(id);
    URL.revokeObjectURL(url);
    return saved || res.filename;
  }
  const showOnly = (keep) => {
    const k = new Set(keep);
    for (const b of blocks()) b.classList.toggle('hide-part', !k.has(b));
  };

  async function save() {
    if (saving) return;
    saving = true;
    $('save').disabled = true;
    try {
      if (!nameDirty) $('name').value = deriveName();
      markFirstBreak();
      hov.style.display = 'none'; fbar.style.display = 'none';
      if (document.activeElement) document.activeElement.blur();
      getSelection().removeAllRanges();
      const base = $('name').value || 'page';
      const userLimit = Math.min(45, Math.max(0, Number($('maxmb').value) || 0)) * 1024 * 1024;
      const limit = userLimit ? Math.min(userLimit, HARD_LIMIT) : HARD_LIMIT;
      const saved = [];
      let partsCount = 1;
      try {
        // 1) Print everything as ONE file. Only split if it is genuinely too big.
        setStatus('Creating PDF…');
        await imagesReady();
        await new Promise((r) => setTimeout(r, 150));
        const whole = await printNow(base);
        const size = whole.ok ? Math.floor(whole.b64.length * 0.75) : whole.bytes;
        if (whole.ok && size <= limit) {
          saved.push(await download(whole));
        } else {
          // 2) Too big: split into equal-ish parts by actual size.
          const n = Math.max(2, Math.ceil(size / (limit * 0.9)));
          const parts = planParts(n);
          partsCount = parts.length;
          if (parts.length < 2) throw new Error('This content is too large for a single PDF and cannot be split further. Use ⇲ to split big blocks, or remove some images.');
          for (let i = 0; i < parts.length; i++) {
            setStatus(`File is ${(size / 1048576).toFixed(0)} MB, saving in ${parts.length} parts. Creating part ${i + 1} of ${parts.length}…`);
            showOnly(parts[i]);
            await new Promise((r) => setTimeout(r, 150));
            const res = await printNow(`${base} - Part ${roman(i + 1)}`);
            if (!res.ok) throw new Error(`Part ${i + 1} is still too large (${(res.bytes / 1048576).toFixed(0)} MB). Split big blocks with ⇲ or remove images.`);
            saved.push(await download(res));
          }
        }
      } finally {
        c.querySelectorAll('.hide-part').forEach((b) => b.classList.remove('hide-part'));
      }
      if (data.cfgKey) await updateConfig();
      setStatus((partsCount > 1 ? `Saved ${partsCount} parts (the full file was too large for one PDF): ` : 'Saved: ') +
        (partsCount > 1 ? saved.map((p) => p.split(/[\\/]/).pop()).join(', ') : saved[0]) +
        (data.cfgKey ? ' (margins and page breaks saved to site config)' : ''), 'ok');
    } catch (err) {
      setStatus('Failed: ' + (err && err.message || err), 'err');
    } finally {
      saving = false;
      $('save').disabled = false;
    }
  }
  function waitDownload(id) {
    return new Promise((resolve) => {
      const finish = async () => {
        chrome.downloads.onChanged.removeListener(on);
        const [it] = await chrome.downloads.search({ id });
        resolve(it && it.filename);
      };
      const on = (d) => { if (d.id === id && d.state && d.state.current !== 'in_progress') finish(); };
      chrome.downloads.onChanged.addListener(on);
      chrome.downloads.search({ id }).then(([it]) => { if (it && it.state !== 'in_progress') finish(); });
      setTimeout(finish, 60000);
    });
  }
  async function updateConfig() {
    const all = (await chrome.storage.local.get('siteConfigs')).siteConfigs || {};
    if (!all[data.cfgKey]) return;
    Object.assign(all[data.cfgKey], { margins: { ...m }, paper, landscape, breakLevel, tight, relPath: $('rel').value });
    await chrome.storage.local.set({ siteConfigs: all });
  }
})();
