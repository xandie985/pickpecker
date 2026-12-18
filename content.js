// Injected on toolbar-icon click. Hover/click to pick blocks (and carve parts out of them),
// then "Finish" cleans the selection, inlines images and opens the editor tab.
(() => {
  // Reuse a live instance; replace one left behind by an earlier version of the extension (its
  // chrome.runtime is disconnected after a reload or update, so it can no longer work).
  if (window.__wp2pdf) {
    let alive = false;
    try { alive = !!(window.__wp2pdf.alive && window.__wp2pdf.alive()); } catch (e) { /* stale */ }
    if (alive) { window.__wp2pdf.toggle(); return; }
    try { window.__wp2pdf.stop && window.__wp2pdf.stop(); } catch (e) { /* stale */ }
    document.getElementById('wp2pdf-host')?.remove();
    document.documentElement.classList.remove('wp2pdf-on');
  }

  const SEL = 'data-wp2pdf-sel';
  const EX = 'data-wp2pdf-ex';
  const SKIP = new Set(['script', 'style', 'noscript', 'iframe', 'object', 'embed', 'link', 'meta',
    'template', 'frame', 'frameset', 'audio', 'source', 'track', 'button', 'input', 'select',
    'textarea', 'dialog', 'head', 'title', 'base', 'map', 'area']);
  const KEEP_ATTRS = ['colspan', 'rowspan', 'start', 'reversed', 'value', 'title', 'lang', 'dir', 'datetime', 'scope'];
  const IMG_EXT = /\.(png|jpe?g|gif|webp|avif|bmp|svg|tiff?)$/i;
  const INLINE_TAGS = new Set(['a', 'span', 'b', 'strong', 'i', 'em', 'code', 'small', 'sub', 'sup', 'label',
    'abbr', 'cite', 'mark', 'u', 's', 'q', 'time', 'kbd', 'img']);
  const BLOCK_TAGS = new Set(['div', 'p', 'section', 'article', 'header', 'footer', 'nav', 'aside', 'main', 'ul',
    'ol', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre', 'figure', 'figcaption']);
  const SEMANTIC = new Set(['time', 'article', 'main', 'nav', 'aside', 'header', 'footer', 'figure', 'figcaption', 'address']);
  const INHERITED = ['color', 'font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'text-align',
    'text-transform', 'letter-spacing', 'white-space', 'list-style-type', 'list-style-position', 'text-indent'];
  const SIDES = ['top', 'right', 'bottom', 'left'];
  const EVENTS = ['click', 'auxclick', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'dblclick', 'contextmenu', 'submit', 'selectstart', 'dragstart'];

  const selected = new Set();   // blocks that go into the PDF
  const excluded = new Set();   // parts inside selected blocks that are carved out
  const state = { active: false, base: null, level: 0, busy: false, header: true, cfg: null, cfgKey: null };
  const keys = { site: location.host, section: null };
  let frameCtx = { frames: [], frameId: 0, topUrl: '', topTitle: '' };
  const inSubframe = window !== window.top;
  { const seg = location.pathname.split('/').filter(Boolean)[0]; if (seg) keys.section = location.host + '/' + seg; }
  let host, shadow, ui, styleEl;

  // ---------- helpers ----------
  const abs = (u, base) => { try { return new URL(u, base || document.baseURI).href; } catch (e) { return null; } };
  const inUI = (e) => host && e.composedPath().includes(host);
  const isImageUrl = (u) => { try { return IMG_EXT.test(new URL(u).pathname); } catch (e) { return false; } };
  const within = (set, el) => { for (const s of set) if (s !== el && s.contains(el)) return true; return false; };

  // ---------- UI ----------
  function mount() {
    styleEl = document.createElement('style');
    styleEl.textContent =
      `[${SEL}]{outline:3px solid #fa500f !important;outline-offset:-3px !important;` +
      `box-shadow:inset 0 0 0 9999px rgba(250,80,15,.09) !important}` +
      `[${EX}]{outline:3px dashed #dc2626 !important;outline-offset:-3px !important;opacity:.4 !important;` +
      `box-shadow:inset 0 0 0 9999px rgba(220,38,38,.18) !important}` +
      `html.wp2pdf-on,html.wp2pdf-on *{cursor:crosshair !important;user-select:none !important;-webkit-user-select:none !important}`;
    document.documentElement.appendChild(styleEl);
    document.documentElement.classList.add('wp2pdf-on');

    host = document.createElement('div');
    host.id = 'wp2pdf-host';
    host.style.cssText = 'all:initial;position:fixed;top:0;left:0;width:0;height:0;z-index:2147483647;';
    shadow = host.attachShadow({ mode: 'open' });
    const svg = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
    const ICON = {
      help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .9-1 1.7M12 17h.01"/>',
      x: '<path d="M6 6l12 12M18 6L6 18"/>',
      folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
      target: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/>',
      erase: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
      forget: '<path d="M19 21l-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2zM9 10h6"/>',
      arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
    };
    shadow.innerHTML = `
<style>
  *{box-sizing:border-box;cursor:default;margin:0;padding:0}
  svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;flex:none}
  button,label.sw,select{cursor:pointer}
  button svg,label.sw *{cursor:pointer}
  .hover{position:fixed;pointer-events:none;border:2px dashed #ffaf00;background:rgba(255,175,0,.16);display:none}
  .hover span{position:absolute;top:-22px;left:-2px;font:600 11px/18px system-ui,sans-serif;padding:0 8px;border-radius:4px;white-space:nowrap;background:#ffaf00;color:#1e1e1e}
  .marq{position:fixed;pointer-events:none;display:none;border:2px dashed #fa500f;background:rgba(250,80,15,.1)}
  .hover.deselect{border-color:#57534e;background:rgba(87,83,78,.14)}.hover.deselect span{background:#1e1e1e;color:#fff}
  .hover.exclude{border:2px solid #e10500;background:rgba(225,5,0,.25)}.hover.exclude span{background:#e10500;color:#fff}
  .hover.restore{border:2px solid #15803d;background:rgba(22,163,74,.25)}.hover.restore span{background:#15803d;color:#fff}

  .bar{position:fixed;width:280px;max-height:calc(100vh - 16px);overflow:auto;background:#fffaeb;color:#1e1e1e;border:1px solid #e8dfc2;border-radius:14px;
       box-shadow:0 18px 50px rgba(30,20,0,.22),0 2px 8px rgba(30,20,0,.12);font:13px/1.4 Inter,system-ui,-apple-system,"Segoe UI",sans-serif}
  .stripes{display:flex;height:5px}.stripes i{flex:1}
  .stripes i:nth-child(1){background:#ffd800}.stripes i:nth-child(2){background:#ffaf00}.stripes i:nth-child(3){background:#ff8205}.stripes i:nth-child(4){background:#fa500f}.stripes i:nth-child(5){background:#e10500}
  .head{display:flex;align-items:center;gap:8px;padding:10px 10px 8px 14px;cursor:grab;touch-action:none;user-select:none}
  .head *{cursor:grab}.head.drag,.head.drag *{cursor:grabbing}
  .head .logo{display:flex}
  .head .logo img{width:24px;height:24px;pointer-events:none}
  .head b{flex:1;font-size:14px;letter-spacing:-.01em}
  .ib{display:flex;align-items:center;justify-content:center;width:28px;height:28px;border:0;border-radius:8px;background:transparent;color:#57534e}
  .head .ib,.head .ib *{cursor:pointer}
  .ib:hover,.ib.on{background:#fff0c2;color:#1e1e1e}
  .body{padding:0 14px 14px;display:flex;flex-direction:column;gap:10px}
  .chips{display:flex;gap:6px}
  .chip{flex:1;background:#fff;border:1px solid #eee6cc;border-radius:10px;padding:6px 10px;font-size:11px;color:#78716c}
  .chip strong{display:block;font-size:18px;line-height:1.2;color:#1e1e1e}
  .legend{display:flex;justify-content:space-between;font-size:11px;color:#57534e}
  .legend i{display:inline-block;width:8px;height:8px;border-radius:2px;margin-right:4px}
  .help{display:none;background:#fff;border:1px solid #eee6cc;border-radius:10px;padding:8px 10px;font-size:12px;color:#44403c}
  .help.open{display:grid;grid-template-columns:auto 1fr;gap:4px 10px}
  .help kbd{font:600 11px system-ui;background:#fff0c2;border-radius:4px;padding:1px 6px;justify-self:start;white-space:nowrap}
  .field{display:flex;align-items:center;gap:8px;background:#fff;border:1px solid #e8dfc2;border-radius:10px;padding:0 10px;color:#a8a29e}
  .field:focus-within{border-color:#fa500f;color:#fa500f}
  .field input{flex:1;min-width:0;border:0;outline:0;background:transparent;padding:8px 0;font:13px inherit;font-family:inherit;color:#1e1e1e;cursor:text}
  label.sw{display:flex;align-items:center;justify-content:space-between;font-size:12.5px}
  label.sw input{appearance:none;-webkit-appearance:none;width:32px;height:18px;border-radius:9px;background:#d6d3d1;position:relative;transition:background .15s}
  label.sw input::after{content:"";position:absolute;top:2px;left:2px;width:14px;height:14px;border-radius:50%;background:#fff;transition:left .15s}
  label.sw input:checked{background:#fa500f}label.sw input:checked::after{left:16px}
  select{width:100%;padding:6px 8px;border:1px solid #e8dfc2;border-radius:8px;background:#fff;color:#1e1e1e;font:12px system-ui;display:none}
  .bar.remember select{display:block}
  .tools{display:flex;gap:6px}
  .tools button{flex:1;display:flex;align-items:center;justify-content:center;gap:6px;padding:7px 4px;border:1px solid #e8dfc2;border-radius:10px;background:#fff;color:#1e1e1e;font:12px system-ui}
  .tools button:hover{background:#fff0c2}
  .primary{display:flex;align-items:center;justify-content:center;gap:8px;padding:10px;border:0;border-radius:10px;background:#1e1e1e;color:#fff;font:600 13px system-ui}
  .primary:hover{background:#fa500f}
  [hidden]{display:none !important}
  button:disabled{opacity:.45;cursor:default}
  .frame{display:flex;align-items:center;gap:8px;background:#fff;border:1px solid #eee6cc;border-radius:10px;padding:6px 8px 6px 10px;font-size:11.5px;color:#57534e}
  .frame span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .frame button{border:1px solid #e8dfc2;border-radius:8px;background:#fff0c2;color:#1e1e1e;font:600 11px system-ui;padding:4px 8px;white-space:nowrap}
  .frame button:hover{background:#ffd800}
  #status{font-size:12px;word-break:break-word;color:#57534e;border-radius:8px;padding:6px 9px;background:#fff}
  #status:empty{display:none}
  #status.ok{background:#ecfdf3;color:#166534}#status.err{background:#fef2f2;color:#b91c1c}#status.warn{background:#fff0c2;color:#854d0e}
</style>
<div class="hover" id="hover"><span id="tag"></span></div>
<div class="marq" id="marq"></div>
<div class="bar" id="bar">
  <div class="stripes"><i></i><i></i><i></i><i></i><i></i></div>
  <div class="head" id="head"><span class="logo"><img src="${chrome.runtime.getURL('icons/icon48.png')}" alt=""></span><b>PickPecker</b>
    <button class="ib" id="helpBtn" title="How to use">${svg(ICON.help)}</button>
    <button class="ib" id="cancel" title="Close (Esc)">${svg(ICON.x)}</button></div>
  <div class="body">
    <div class="chips"><div class="chip"><strong id="nSel">0</strong>selected</div><div class="chip"><strong id="nEx">0</strong>removed</div></div>
    <div class="frame" id="frameRow" hidden><span id="frameLbl"></span><button id="frameBtn"></button></div>
    <div class="legend"><span><i style="background:#ffaf00"></i>Add</span><span><i style="background:#fa500f"></i>Selected</span><span><i style="background:#e10500"></i>Remove</span><span><i style="background:#15803d"></i>Restore</span></div>
    <div class="help" id="help">
      <kbd>Click</kbd><span>Select a block</span>
      <kbd>Drag</kbd><span>Select many</span>
      <kbd>Click inside</kbd><span>Remove a part</span>
      <kbd>↑ ↓</kbd><span>Grow or shrink</span>
      <kbd>Esc</kbd><span>Close</span>
    </div>
    <div class="field">${svg(ICON.folder)}<input type="text" id="rel" placeholder="Subfolder (optional)" spellcheck="false"></div>
    <label class="sw">Original styling<input type="checkbox" id="keep"></label>
    <label class="sw">Remember for this site<input type="checkbox" id="saveCfg"></label>
    <select id="scope"><option value="site" id="optSite"></option><option value="section" id="optSection"></option></select>
    <div class="tools">
      <button id="main" title="Select the main article">${svg(ICON.target)}Auto</button>
      <button id="clear" title="Clear selection">${svg(ICON.erase)}Clear</button>
      <button id="delCfg" title="Forget saved choices" hidden>${svg(ICON.forget)}Forget</button>
    </div>
    <button id="finish" class="primary">Continue ${svg(ICON.arrow)}</button>
    <div id="status"></div>
  </div>
</div>`;
    document.documentElement.appendChild(host);

    ui = {};
    for (const id of ['hover', 'tag', 'bar', 'head', 'helpBtn', 'help', 'nSel', 'nEx', 'rel', 'keep', 'saveCfg', 'scope', 'optSite', 'optSection',
      'main', 'clear', 'delCfg', 'cancel', 'finish', 'status', 'marq', 'frameRow', 'frameLbl', 'frameBtn']) ui[id] = shadow.getElementById(id);
    setupFrameRow();
    ui.optSite.textContent = 'Whole site · ' + keys.site;
    if (keys.section) ui.optSection.textContent = 'Section · /' + keys.section.split('/')[1];
    else ui.optSection.remove();

    ui.helpBtn.onclick = () => { ui.helpBtn.classList.toggle('on', ui.help.classList.toggle('open')); keepOnScreen(); };
    ui.saveCfg.onchange = () => { ui.bar.classList.toggle('remember', ui.saveCfg.checked); keepOnScreen(); };
    ui.keep.onchange = () => chrome.storage.local.set({ keepStyle: ui.keep.checked });
    ui.clear.onclick = clearAll;
    ui.main.onclick = pickMain;
    ui.cancel.onclick = teardown;
    ui.finish.onclick = finish;
    ui.delCfg.onclick = forgetConfig;
    ui.rel.addEventListener('keydown', (e) => { if (e.key === 'Enter') finish(); });
    makeDraggable();

    for (const t of EVENTS) window.addEventListener(t, onBlock, true);
    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('scroll', updateHover, true);
    window.addEventListener('resize', updateHover, true);
    window.addEventListener('resize', keepOnScreen);
    state.active = true;
    refreshCount();
  }

  // ---------- movable panel ----------
  function placePanel(x, y) {
    const w = ui.bar.offsetWidth, h = ui.bar.offsetHeight;
    ui.bar.style.left = Math.max(8, Math.min(x, innerWidth - w - 8)) + 'px';
    ui.bar.style.top = Math.max(8, Math.min(y, innerHeight - h - 8)) + 'px';
  }
  function keepOnScreen() {
    if (!state.active) return;
    const r = ui.bar.getBoundingClientRect();
    placePanel(r.left, r.top);
  }
  function makeDraggable() {
    placePanel(innerWidth, innerHeight);                       // default: bottom-right corner
    chrome.storage.local.get('panelPos').then(({ panelPos }) => { if (panelPos && state.active) placePanel(panelPos.x, panelPos.y); }).catch(() => {});
    let from = null;
    ui.head.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.composedPath().some((n) => n.localName === 'button')) return;
      const r = ui.bar.getBoundingClientRect();
      from = { dx: e.clientX - r.left, dy: e.clientY - r.top };
      ui.head.setPointerCapture(e.pointerId);
      ui.head.classList.add('drag');
    });
    ui.head.addEventListener('pointermove', (e) => { if (from) placePanel(e.clientX - from.dx, e.clientY - from.dy); });
    const stop = () => {
      if (!from) return;
      from = null;
      ui.head.classList.remove('drag');
      const r = ui.bar.getBoundingClientRect();
      chrome.storage.local.set({ panelPos: { x: r.left, y: r.top } });
    };
    ui.head.addEventListener('pointerup', stop);
    ui.head.addEventListener('pointercancel', stop);
  }

  // ---------- frames ----------
  // The service worker starts the picker in the frame that holds the content (e.g. the app iframe of a
  // Hugging Face Space). Offer the other big frames of the tab, so a wrong guess is one click away.
  function setupFrameRow() {
    const others = (frameCtx.frames || []).filter((f) => f.frameId !== frameCtx.frameId);
    if (!others.length) return;
    const next = others.find((f) => !f.top) || others[0];
    ui.frameRow.hidden = false;
    ui.frameLbl.textContent = inSubframe ? 'Embedded page · ' + location.host : 'Outer page · ' + location.host;
    ui.frameLbl.title = location.href;
    ui.frameBtn.textContent = next.top ? 'Use outer page' : 'Use embedded page';
    ui.frameBtn.title = 'Pick inside ' + (next.host || 'the other frame');
    ui.frameBtn.onclick = () => {
      teardown();
      chrome.runtime.sendMessage({ type: 'startPicker', frameId: next.frameId }).catch(() => {});
    };
  }

  function teardown() {
    if (state.busy) return;
    for (const t of EVENTS) window.removeEventListener(t, onBlock, true);
    window.removeEventListener('pointermove', onMove, true);
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('scroll', updateHover, true);
    window.removeEventListener('resize', updateHover, true);
    window.removeEventListener('resize', keepOnScreen);
    setMarkers(false);
    selected.clear();
    excluded.clear();
    document.documentElement.classList.remove('wp2pdf-on');
    styleEl && styleEl.remove();
    host && host.remove();
    state.active = false;
    state.base = null;
  }

  function setStatus(text, cls) { ui.status.textContent = text; ui.status.className = cls || ''; }
  function refreshCount() {
    ui.nSel.textContent = selected.size;
    ui.nEx.textContent = excluded.size;
  }
  function setMarkers(on) {
    for (const el of selected) on ? el.setAttribute(SEL, '') : el.removeAttribute(SEL);
    for (const el of excluded) on ? el.setAttribute(EX, '') : el.removeAttribute(EX);
  }

  // ---------- hover / select / remove / restore ----------
  function currentHover() {
    let el = state.base;
    for (let i = 0; el && i < state.level; i++) {
      const p = el.parentElement;
      if (!p || p === document.documentElement) break;
      el = p;
    }
    return el;
  }
  function describe(el) {
    const cls = typeof el.className === 'string' && el.className.trim()
      ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : '';
    return el.localName + (el.id ? '#' + el.id : '') + cls;
  }
  // What would a click on `h` do?
  function classify(h) {
    for (const ex of excluded) if (ex.contains(h)) return { mode: 'restore', target: ex };
    if (selected.has(h)) return { mode: 'deselect', target: h };
    if (within(selected, h)) return { mode: 'exclude', target: h };
    return { mode: 'select', target: h, replaces: [...selected].filter((s) => h.contains(s)).length };
  }
  function updateHover() {
    const h = state.busy || !state.active ? null : currentHover();
    if (!h || h === document.documentElement || host.contains(h)) { ui.hover.style.display = 'none'; return; }
    const c = classify(h);
    const el = c.target;
    const r = el.getBoundingClientRect();
    Object.assign(ui.hover.style, {
      display: 'block', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px',
    });
    ui.hover.className = 'hover ' + c.mode;
    const label = {
      select: '+ Add  ' + describe(el) + (c.replaces ? ` (merges ${c.replaces})` : ''),
      deselect: 'Unselect',
      exclude: '✂ Remove  ' + describe(el),
      restore: '↩ Add back',
    }[c.mode];
    ui.tag.textContent = label;
    ui.tag.style.top = r.top < 26 ? (r.height + 4) + 'px' : '-22px';
  }
  // --- drag a box to act on several elements at once ---
  let drag = null, suppressClick = false;
  function collect(r) {
    const out = [];
    (function walk(parent) {
      for (const el of parent.children) {
        if (el === host || el === styleEl || SKIP.has(el.localName)) continue;
        const b = el.getBoundingClientRect();
        if (b.width === 0 && b.height === 0) continue;
        const ow = Math.min(b.right, r.r) - Math.max(b.left, r.l);
        const oh = Math.min(b.bottom, r.b) - Math.max(b.top, r.t);
        if (ow <= 0 || oh <= 0) continue;                                    // no overlap
        const area = Math.max(1, b.width * b.height);
        // Take an element whole when at least ~half of it is inside the box (tolerates padding/line-height
        // sticking out of a tight box); otherwise look at its children.
        if ((ow * oh) / area >= 0.5) out.push(el);
        else walk(el);
      }
    })(document.body);
    return out;
  }
  function finishDrag(e) {
    const d = drag;
    drag = null;
    ui.marq.style.display = 'none';
    if (!d || !d.on) return;
    suppressClick = true;
    setTimeout(() => { suppressClick = false; }, 0);
    const r = { l: Math.min(d.x, e.clientX), r: Math.max(d.x, e.clientX), t: Math.min(d.y, e.clientY), b: Math.max(d.y, e.clientY) };
    const cands = collect(r);
    const plan = [], seen = new Set();
    for (const el of cands) {          // decide everything first, then apply
      const c = classify(el);
      if (c.mode === 'deselect' || seen.has(c.target)) continue;
      seen.add(c.target);
      plan.push(c);
    }
    if (!plan.length) { setStatus('Nothing caught. Drag a bigger box.', 'warn'); return; }
    for (const c of plan) applyPlan(c);
    const n = (m) => plan.filter((c) => c.mode === m).length;
    setStatus(`${n('select')} added · ${n('exclude')} removed · ${n('restore')} restored`, 'ok');
    refreshCount();
    updateHover();
  }
  function onMove(e) {
    if (state.busy) return;
    if (drag) {
      if (e.buttons === 0) { drag = null; ui.marq.style.display = 'none'; }
      else {
        if (!drag.on && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 6) drag.on = true;
        if (drag.on) {
          ui.hover.style.display = 'none';
          Object.assign(ui.marq.style, {
            display: 'block', left: Math.min(drag.x, e.clientX) + 'px', top: Math.min(drag.y, e.clientY) + 'px',
            width: Math.abs(e.clientX - drag.x) + 'px', height: Math.abs(e.clientY - drag.y) + 'px',
          });
          return;
        }
      }
    }
    if (inUI(e)) { ui.hover.style.display = 'none'; return; }
    if (e.target !== state.base) { state.base = e.target; state.level = 0; }
    updateHover();
  }
  function onBlock(e) {
    if (inUI(e)) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    if (state.busy) return;
    if (e.type === 'pointerdown' && e.button === 0) drag = { x: e.clientX, y: e.clientY, on: false };
    else if (e.type === 'pointerup') finishDrag(e);
    else if (e.type === 'click') { if (!suppressClick) act(); }
  }
  function onKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); teardown(); return; }
    if (inUI(e) || state.busy) return;
    if (e.key === 'ArrowUp') { state.level++; e.preventDefault(); e.stopPropagation(); updateHover(); }
    else if (e.key === 'ArrowDown') { state.level = Math.max(0, state.level - 1); e.preventDefault(); e.stopPropagation(); updateHover(); }
  }
  function pruneExcluded() {
    for (const e of [...excluded]) {
      if (!within(selected, e)) { excluded.delete(e); e.removeAttribute(EX); }
    }
  }
  function addSelected(h) {
    for (const s of [...selected]) if (h.contains(s)) { selected.delete(s); s.removeAttribute(SEL); }
    selected.add(h);
    h.setAttribute(SEL, '');
    pruneExcluded();
  }
  function applyPlan(c) {
    const h = c.target;
    if (c.mode === 'restore') {
      excluded.delete(h); h.removeAttribute(EX);
    } else if (c.mode === 'deselect') {
      selected.delete(h); h.removeAttribute(SEL); pruneExcluded();
    } else if (c.mode === 'exclude') {
      for (const e of [...excluded]) if (h.contains(e)) { excluded.delete(e); e.removeAttribute(EX); }
      excluded.add(h); h.setAttribute(EX, '');
    } else {
      addSelected(h);
    }
  }
  function act() {
    const h = currentHover();
    if (!h || h === document.documentElement || host.contains(h)) return;
    applyPlan(classify(h));
    setStatus('');
    refreshCount();
    updateHover();
  }
  function clearAll() {
    setMarkers(false);
    selected.clear();
    excluded.clear();
    refreshCount();
    setStatus('');
  }
  const MAIN_SEL = 'article, main, [role=main], d-article, [itemprop=articleBody], #content, #main, .post, .article, ' +
    '.entry-content, .post-content, .article-body, .article-content, .markdown-body, #readme, #mw-content-text, .prose, .content';
  // The block holding most of the running text: each paragraph credits its parent and, less, its ancestors.
  function densest() {
    const score = new Map();
    for (const p of document.querySelectorAll('p, pre, li, blockquote, td, h2, h3')) {
      const n = (p.textContent || '').trim().length;
      if (n < 40 || host.contains(p)) continue;
      let e = p.parentElement, w = 1;
      for (let i = 0; i < 4 && e && e !== document.documentElement; i++, e = e.parentElement, w *= 0.6) {
        score.set(e, (score.get(e) || 0) + n * w);
      }
    }
    let best = null, top = 0;
    for (const [e, v] of score) if (v > top) { top = v; best = e; }
    return best;
  }
  function findMain() {
    const len = (e) => (e.innerText || '').trim().length;
    const cands = [...document.querySelectorAll(MAIN_SEL)].filter((e) => !host.contains(e) && e.getBoundingClientRect().width > 150)
      .map((e) => ({ e, n: len(e) })).filter((c) => c.n > 0);
    const bodyLen = len(document.body) || 1;
    if (cands.length) {
      const most = Math.max(...cands.map((c) => c.n));
      if (most >= 0.3 * bodyLen) {
        // The tightest candidate that still holds nearly all of that text (an <article> inside <main>).
        const good = cands.filter((c) => c.n >= 0.8 * most);
        return good.reduce((a, b) => (a.e.contains(b.e) ? b : a)).e;
      }
    }
    return densest() || document.body;
  }
  function pickMain() {
    const el = findMain();
    clearAll();
    addSelected(el);
    refreshCount();
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }

  // ---------- saved per-site config ----------
  const STATE_CLS = /^(active|current|selected|open|show|hover|focus|visible|hidden|js-.*|is-.*|has-.*|wp2pdf.*)$/i;
  const stableClass = (c) => c.length <= 40 && /^[\w-]+$/.test(c) && !/\d{3,}/.test(c) &&
    !/^(css|sc|jsx|svelte|ng|_)[-_]/i.test(c) && !STATE_CLS.test(c);
  const stableId = (id) => !!id && /^[A-Za-z][\w-]*$/.test(id) && !/\d{3,}/.test(id) &&
    document.querySelectorAll('#' + CSS.escape(id)).length === 1;
  function segFor(el) {
    if (stableId(el.id)) return '#' + CSS.escape(el.id);
    const cls = [...el.classList].filter(stableClass).slice(0, 3);
    return el.localName + cls.map((c) => '.' + CSS.escape(c)).join('');
  }
  function pathSelector(el) {
    const parts = [];
    for (let cur = el; cur && cur !== document.documentElement; cur = cur.parentElement) {
      if (cur === document.body) { parts.unshift('body'); break; }
      let seg = segFor(cur);
      if (seg[0] === '#') { parts.unshift(seg); break; }
      const p = cur.parentElement;
      if (p) {
        let same = 0;
        for (const c of p.children) { try { if (c.matches(seg)) same++; } catch (e) { /* ignore */ } }
        if (same > 1) seg += `:nth-child(${[...p.children].indexOf(cur) + 1})`;
      }
      parts.unshift(seg);
    }
    return parts.join(' > ');
  }
  // Two ways to find an element again on another page: its full path, or its own tag+classes.
  function record(el) {
    let p = pathSelector(el);
    try { if (document.querySelector(p) !== el) p = null; } catch (e) { p = null; }
    let l = null;
    const seg = segFor(el);
    if (seg[0] === '#' || seg.includes('.') || SEMANTIC.has(el.localName)) {
      try { if (document.querySelectorAll(seg).length <= 8) l = seg; } catch (e) { /* ignore */ }
    }
    return { p, l };
  }
  function resolve(rec, multi) {
    const ok = (el) => !host.contains(el);
    if (rec.p) { try { const a = [...document.querySelectorAll(rec.p)].filter(ok); if (a.length) return a; } catch (e) { /* ignore */ } }
    if (rec.l) { try { const b = [...document.querySelectorAll(rec.l)].filter(ok); if (b.length && b.length <= (multi ? 8 : 1)) return b; } catch (e) { /* ignore */ } }
    return [];
  }
  async function allConfigs() { return (await chrome.storage.local.get('siteConfigs')).siteConfigs || {}; }

  async function loadAndApplyConfig() {
    const all = await allConfigs();
    const key = keys.section && all[keys.section] ? keys.section : (all[keys.site] ? keys.site : null);
    state.cfgKey = key;
    state.cfg = key ? all[key] : null;
    const cfg = state.cfg;
    if (!cfg) return;
    ui.scope.value = key === keys.section ? 'section' : 'site';
    ui.keep.checked = !!cfg.keepStyle;
    ui.rel.value = cfg.relPath || '';
    ui.delCfg.hidden = false;
    for (const r of cfg.roots || []) {
      for (const el of resolve(r, false)) {
        if (el !== document.documentElement && !within(selected, el)) addSelected(el);
      }
    }
    for (const r of cfg.excludes || []) {
      for (const el of resolve(r, true)) if (within(selected, el)) excluded.add(el);
    }
    pruneExcluded();
    setMarkers(true);
    refreshCount();
    if (selected.size) {
      setStatus('Saved choices applied.', 'ok');
      [...selected][0].scrollIntoView({ block: 'center', behavior: 'smooth' });
    } else {
      setStatus('Saved choices don’t match this page.', 'warn');
    }
  }
  async function saveConfig() {
    const key = ui.scope.value === 'section' && keys.section ? keys.section : keys.site;
    const all = await allConfigs();
    all[key] = {
      ...(all[key] || {}),            // keeps margins/paper chosen in the editor
      roots: [...selected].map(record),
      excludes: [...excluded].map(record),
      relPath: ui.rel.value,
      keepStyle: ui.keep.checked,
      updated: Date.now(),
    };
    await chrome.storage.local.set({ siteConfigs: all });
    return key;
  }
  async function forgetConfig() {
    if (!state.cfgKey) return;
    const all = await allConfigs();
    delete all[state.cfgKey];
    await chrome.storage.local.set({ siteConfigs: all });
    setStatus('Saved choices deleted.', 'ok');
    state.cfgKey = null; state.cfg = null;
    ui.delCfg.hidden = true;
  }

  // ---------- cleaning ----------
  function bestImgUrls(img) {
    const lazy = img.getAttribute('data-src') || img.getAttribute('data-lazy-src') ||
      img.getAttribute('data-original') || img.getAttribute('data-lazy') || '';
    const cur = img.currentSrc || img.getAttribute('src') || '';
    const placeholder = !cur || (cur.startsWith('data:') && cur.length < 400);
    const out = [];
    if (placeholder && lazy) out.push(abs(lazy, img.baseURI));
    else if (cur) out.push(cur.startsWith('data:') || cur.startsWith('blob:') ? cur : abs(cur, img.baseURI));
    if (!out.length) {
      const ss = img.getAttribute('srcset') || img.getAttribute('data-srcset');
      if (ss) {
        const last = ss.split(',').pop().trim().split(/\s+/)[0];
        if (last) out.push(abs(last, img.baseURI));
      }
    }
    return out.filter(Boolean);
  }

  function makeImg(ctx, urls, el) {
    if (!urls.length) return null;
    const out = ctx.od.createElement('img');
    out.setAttribute('alt', (el && el.alt) || '');
    if (el) {
      const r = el.getBoundingClientRect();
      if (r.width > 0) out.style.width = Math.round(r.width) + 'px';
    }
    ctx.images.push({ el: out, urls });
    return out;
  }

  function cloneSvg(node, ctx, cs) {
    const r = node.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return null;
    const c = ctx.od.importNode(node, true);
    c.querySelectorAll('script,foreignObject').forEach((n) => n.remove());
    for (const n of [c, ...c.querySelectorAll('*')]) {
      for (const a of [...n.attributes]) if (/^on/i.test(a.name)) n.removeAttribute(a.name);
    }
    c.setAttribute('width', Math.round(r.width));
    c.setAttribute('height', Math.round(r.height));
    if (!c.getAttribute('viewBox')) c.setAttribute('viewBox', `0 0 ${Math.round(r.width)} ${Math.round(r.height)}`);
    c.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    c.style.color = cs.color;
    pullSvgRefs(node, c, ctx);
    return c;
  }
  // <use href="#icon"> and url(#grad) often point into a sprite sheet elsewhere on the page; copy those in.
  function pullSvgRefs(node, c, ctx) {
    const root = node.getRootNode();
    const lookup = (id) => (root.getElementById ? root.getElementById(id) : null) || document.getElementById(id);
    let defs = null;
    for (let pass = 0; pass < 3; pass++) {
      const want = new Set();
      for (const n of [c, ...c.querySelectorAll('*')]) {
        for (const a of n.attributes) {
          let m;
          if ((a.name === 'href' || a.name === 'xlink:href') && a.value.startsWith('#')) want.add(a.value.slice(1));
          const re = /url\(\s*['"]?#([^)'"\s]+)/g;
          while ((m = re.exec(a.value))) want.add(m[1]);
        }
      }
      let added = 0;
      for (const id of want) {
        try { if (c.querySelector('#' + CSS.escape(id))) continue; } catch (e) { continue; }
        const ref = lookup(id);
        if (!ref || ref.namespaceURI !== 'http://www.w3.org/2000/svg') continue;
        if (!defs) { defs = ctx.od.createElementNS('http://www.w3.org/2000/svg', 'defs'); c.insertBefore(defs, c.firstChild); }
        const k = ctx.od.importNode(ref, true);
        k.querySelectorAll('script,foreignObject').forEach((n) => n.remove());
        defs.appendChild(k);
        added++;
      }
      if (!added) break;
    }
  }

  // ---------- special content ----------
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const MATH_WRAP = /(^|\s)(katex|katex-display|MathJax|MathJax_Display|MathJax_SVG|MathJax_CHTML|MJXc-display)(\s|$)/;
  // Shadow roots of web components (open, or closed via chrome.dom) - but never browser-internal ones.
  const SHADOW_HOSTS = new Set(['article', 'aside', 'blockquote', 'body', 'div', 'footer', 'h1', 'h2', 'h3', 'h4', 'h5',
    'h6', 'header', 'main', 'nav', 'p', 'section', 'span']);
  function shadowOf(node) {
    const t = node.localName;
    if (!t.includes('-') && !SHADOW_HOSTS.has(t)) return null;
    if (node.shadowRoot) return node.shadowRoot;
    try { return chrome.dom && chrome.dom.openOrClosedShadowRoot ? chrome.dom.openOrClosedShadowRoot(node) : null; } catch (e) { return null; }
  }
  // Children as they are rendered: a shadow root replaces the light children, which come back through <slot>s.
  function renderedChildren(node) {
    if (node.localName === 'slot' && node.assignedNodes) {
      const a = node.assignedNodes({ flatten: true });
      return a.length ? a : [...node.childNodes];
    }
    const sr = shadowOf(node);
    return sr ? [...sr.childNodes] : [...node.childNodes];
  }
  // KaTeX and MathJax keep MathML next to their visual output; Chrome draws MathML natively and it needs no
  // stylesheet, unlike the visual HTML.
  function cloneMath(m, ctx, block) {
    const c = ctx.od.importNode(m, true);
    c.querySelectorAll('annotation,annotation-xml,script').forEach((n) => n.remove());
    for (const n of [c, ...c.querySelectorAll('*')]) {
      for (const a of [...n.attributes]) {
        if (/^on/i.test(a.name) || (/href$/i.test(a.name) && /^\s*javascript:/i.test(a.value))) n.removeAttribute(a.name);
      }
    }
    if (block) { c.setAttribute('display', 'block'); }
    return c;
  }
  function mathIn(node) {
    const sr = shadowOf(node);
    return (sr && sr.querySelector('math')) || node.querySelector('math');
  }
  // Charts such as Plotly stack several absolutely positioned <svg>/<canvas> layers; cloned one by one they
  // would land under each other. Detect that and flatten the layers into one <svg>.
  function graphicKids(node) {
    const out = [];
    for (const ch of node.children) {
      if (ch.matches('svg, canvas') || ch.querySelector(':scope > svg, :scope > canvas')) out.push(ch);
    }
    return out;
  }
  function isLayered(node) {
    const kids = graphicKids(node);
    if (kids.length < 2) return false;
    for (const ch of node.children) {
      if (kids.includes(ch) || !(ch.innerText || '').trim()) continue;
      const r = ch.getBoundingClientRect(), pos = getComputedStyle(ch).position;
      if (r.width < 2 || r.height < 2 || pos === 'absolute' || pos === 'fixed') continue;   // toolbars, tooltips
      return false;                                                                       // has real text of its own
    }
    const abs = kids.filter((k) => getComputedStyle(k).position === 'absolute').map((k) => k.getBoundingClientRect())
      .filter((r) => r.width > 4 && r.height > 4);
    for (let i = 0; i < abs.length; i++) {
      for (let j = i + 1; j < abs.length; j++) {
        const a = abs[i], b = abs[j];
        const ov = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) *
          Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
        if (ov >= 0.5 * Math.min(a.width * a.height, b.width * b.height)) return true;
      }
    }
    return false;
  }
  function hiddenUpTo(el, stop) {
    for (let e = el; e && e !== stop; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') return true;
    }
    return false;
  }
  function compositeGraphic(node, ctx) {
    const R = node.getBoundingClientRect();
    if (R.width < 2 || R.height < 2) return null;
    const od = ctx.od;
    const w = Math.round(R.width), h = Math.round(R.height);
    const out = od.createElementNS(SVG_NS, 'svg');
    out.setAttribute('xmlns', SVG_NS);
    out.setAttribute('width', w); out.setAttribute('height', h);
    out.setAttribute('viewBox', `0 0 ${w} ${h}`);
    const parts = [...node.querySelectorAll('svg, canvas')].filter((el) =>
      !(el.parentElement && el.parentElement.closest('svg')) &&
      !el.closest('.modebar, .modebar-container, [role=toolbar]') && !hiddenUpTo(el, node));
    for (const el of parts) {
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) continue;
      const x = Math.round(r.left - R.left), y = Math.round(r.top - R.top);
      if (el.localName === 'svg') {
        const c = cloneSvg(el, ctx, getComputedStyle(el));
        if (!c) continue;
        c.setAttribute('x', x); c.setAttribute('y', y);
        c.removeAttribute('style');
        out.appendChild(c);
      } else {
        let data = null;
        try { data = el.toDataURL('image/png'); } catch (e) { /* tainted */ }
        if (!data || data.length < 200) continue;
        const im = od.createElementNS(SVG_NS, 'image');
        im.setAttribute('href', data);
        im.setAttribute('x', x); im.setAttribute('y', y);
        im.setAttribute('width', Math.round(r.width)); im.setAttribute('height', Math.round(r.height));
        out.appendChild(im);
      }
    }
    return out.childNodes.length ? out : null;
  }
  // <iframe>: same-origin ones are cloned like the page; others become a link (YouTube: its thumbnail).
  function cloneFrame(node, ctx, cs, isRoot) {
    if (!isRoot && (cs.display === 'none' || cs.visibility === 'hidden')) return null;
    const r = node.getBoundingClientRect();
    if (r.width < 24 || r.height < 24) return null;
    let doc = null;
    try { doc = node.contentDocument; } catch (e) { /* cross-origin */ }
    if (doc && doc.body && ctx.depth < 3) {
      const out = ctx.od.createElement('div');
      ctx.depth++;
      for (const ch of doc.body.childNodes) { const k = cloneEl(ch, ctx, null, false); if (k) out.appendChild(k); }
      ctx.depth--;
      if (out.textContent.trim() || out.querySelector('img,svg,math')) return out;
    }
    const src = node.src || node.getAttribute('data-src') || '';
    if (!/^https?:/i.test(src)) return null;
    const a = ctx.od.createElement('a');
    const yt = src.match(/(?:youtube(?:-nocookie)?\.com\/embed\/|youtu\.be\/)([\w-]{11})/);
    if (yt) {
      a.setAttribute('href', 'https://www.youtube.com/watch?v=' + yt[1]);
      const img = makeImg(ctx, ['https://i.ytimg.com/vi/' + yt[1] + '/hqdefault.jpg'], null);
      if (img) { img.style.width = Math.round(Math.min(r.width, 640)) + 'px'; a.appendChild(img); a.appendChild(ctx.od.createElement('br')); }
      a.appendChild(ctx.od.createTextNode('▶ ' + (node.title || 'Video') + ' (YouTube)'));
    } else {
      let label = node.title || '';
      try { label = (label ? label + ' · ' : '') + new URL(src).host; } catch (e) { /* ignore */ }
      a.setAttribute('href', src);
      a.appendChild(ctx.od.createTextNode('Embedded content: ' + label));
    }
    const p = ctx.od.createElement('p');
    p.appendChild(a);
    return p;
  }
  // A picture drawn with CSS (hero images, avatars, figure tiles) and no text inside.
  function bgImage(node, cs) {
    const bi = cs.backgroundImage;
    if (!bi || bi === 'none' || !bi.includes('url(')) return null;
    const m = bi.match(/url\(\s*["']?([^"')]+)["']?\s*\)/);
    if (!m || m[1].startsWith('data:image/svg')) return null;
    const r = node.getBoundingClientRect();
    if (r.width < 48 || r.height < 48 || (node.textContent || '').trim()) return null;
    return abs(m[1], node.baseURI);
  }

  function applyStyle(out, cs, parentCs, tag) {
    const set = (p, v) => out.style.setProperty(p, v);
    for (const p of INHERITED) {
      const v = cs.getPropertyValue(p);
      if (!parentCs || parentCs.getPropertyValue(p) !== v) set(p, v);
    }
    const bg = cs.backgroundColor;
    if (bg && bg !== 'rgba(0, 0, 0, 0)') set('background-color', bg);
    for (const s of SIDES) {
      let m = parseFloat(cs.getPropertyValue('margin-' + s)) || 0;
      let p = parseFloat(cs.getPropertyValue('padding-' + s)) || 0;
      if (s === 'left' || s === 'right') { m = Math.max(-20, Math.min(m, 60)); p = Math.min(p, 60); }
      if (m) set('margin-' + s, m + 'px');
      if (p) set('padding-' + s, p + 'px');
      const bs = cs.getPropertyValue(`border-${s}-style`);
      const bw = cs.getPropertyValue(`border-${s}-width`);
      if (bs !== 'none' && bs !== 'hidden' && parseFloat(bw) > 0) {
        set(`border-${s}`, `${bw} ${bs} ${cs.getPropertyValue(`border-${s}-color`)}`);
      }
    }
    const td = cs.textDecorationLine;
    if (td && td !== 'none') set('text-decoration', td);
    if (cs.verticalAlign !== 'baseline') set('vertical-align', cs.verticalAlign);
    if (cs.borderCollapse === 'collapse') set('border-collapse', 'collapse');
    const d = cs.display;
    if (/flex|grid|contents/.test(d)) set('display', d.startsWith('inline') ? 'inline-block' : 'block');
    else if (INLINE_TAGS.has(tag) && d !== 'inline' && d !== 'inline-block' && d !== 'none') set('display', d);
    else if (BLOCK_TAGS.has(tag) && (d === 'inline' || d === 'inline-block')) set('display', d);
  }

  function cloneEl(node, ctx, parentCs, isRoot) {
    const od = ctx.od;
    if (node.nodeType === 3) return od.createTextNode(node.nodeValue);
    if (node.nodeType !== 1) return null;
    if (ctx.excluded.has(node)) return null;
    const tag = node.localName;
    if (tag === 'slot') {                           // inside a shadow root: render what is slotted in
      const frag = od.createDocumentFragment();
      for (const c of renderedChildren(node)) { const k = cloneEl(c, ctx, parentCs, false); if (k) frag.appendChild(k); }
      return frag;
    }
    const cs = getComputedStyle(node);

    if (tag === 'video') {
      const poster = node.getAttribute('poster');
      return poster ? makeImg(ctx, [abs(poster, node.baseURI)].filter(Boolean), null) : null;
    }
    if (tag === 'iframe' || tag === 'frame') return cloneFrame(node, ctx, cs, isRoot);
    if (tag === 'math') {
      if (!isRoot && (cs.display === 'none' || cs.visibility === 'hidden')) return null;
      return cloneMath(node, ctx, node.getAttribute('display') === 'block');
    }
    if (SKIP.has(tag)) return null;
    if (!isRoot && (cs.display === 'none' || cs.visibility === 'hidden')) return null;
    if (!isRoot) {
      const r = node.getBoundingClientRect();
      if (r.width <= 1 && r.height <= 1 && cs.overflow !== 'visible') return null; // sr-only text
    }
    if (tag === 'svg') return cloneSvg(node, ctx, cs);
    if (tag === 'mjx-container' || tag === 'd-math' || MATH_WRAP.test(typeof node.className === 'string' ? node.className : '')) {
      const m = mathIn(node);
      if (m) {
        const block = node.hasAttribute('block') || node.getAttribute('display') === 'true' ||
          /katex-display|MathJax_Display|MJXc-display/.test(node.className || '') || !!node.querySelector('.katex-display') ||
          (m.getAttribute('display') === 'block');
        return cloneMath(m, ctx, block);
      }
    }
    if (!ctx.inLayer && node.children.length > 1 && isLayered(node)) {
      ctx.inLayer = true;
      try { const g = compositeGraphic(node, ctx); if (g) return g; } finally { ctx.inLayer = false; }
    }
    if (tag === 'canvas') {
      try { return makeImg(ctx, [node.toDataURL('image/png')], null); } catch (e) { return null; }
    }
    if (tag === 'img') {
      if (node.complete && node.naturalWidth > 0 && node.naturalWidth <= 2 && node.naturalHeight <= 2) return null;
      let urls = bestImgUrls(node);
      if (ctx.link && !ctx.link.used) {         // image wrapped in a link to a bigger image
        urls = [ctx.link.url, ...urls];
        ctx.link.used = true;
      }
      return makeImg(ctx, urls, node);
    }

    // Custom elements become a <span> when they render inline (math, citations, badges), else a <div>.
    const outTag = (tag.includes('-') || tag === 'form' || tag === 'slot')
      ? (/^inline/.test(cs.display) ? 'span' : 'div')
      : (tag === 'picture' ? 'span' : tag);
    const out = od.createElement(outTag);
    for (const a of KEEP_ATTRS) if (node.hasAttribute(a)) out.setAttribute(a, node.getAttribute(a));

    const prevLink = ctx.link;
    let linkState = null;
    if (tag === 'a') {
      const href = node.getAttribute('href');
      const full = href && !/^\s*javascript:/i.test(href) ? abs(href, node.baseURI) : null;
      if (full) out.setAttribute('href', full);
      if (full && isImageUrl(full)) { linkState = { url: full, used: false }; ctx.link = linkState; }
    }
    if (ctx.keep) applyStyle(out, cs, parentCs, tag);
    const bgUrl = bgImage(node, cs);
    if (bgUrl) {
      const im = makeImg(ctx, [bgUrl], null);
      if (im) { im.style.width = Math.round(node.getBoundingClientRect().width) + 'px'; out.appendChild(im); }
    }

    for (const c of renderedChildren(node)) {
      const k = cloneEl(c, ctx, cs, false);
      if (k) out.appendChild(k);
    }
    if (tag === 'a') {
      ctx.link = prevLink;
      if (linkState && !linkState.used) {       // text link pointing at an image: embed it
        out.appendChild(od.createElement('br'));
        const img = makeImg(ctx, [linkState.url], null);
        if (img) out.appendChild(img);
      }
    }
    return out;
  }

  // ---------- image inlining ----------
  const imgCache = new Map();
  function fetchData(url) {
    if (url.startsWith('data:')) return Promise.resolve(url);
    if (!imgCache.has(url)) {
      imgCache.set(url, (async () => {
        try {
          if (url.startsWith('blob:')) {
            const b = await (await fetch(url)).blob();
            return await new Promise((res, rej) => {
              const fr = new FileReader();
              fr.onload = () => res(fr.result);
              fr.onerror = rej;
              fr.readAsDataURL(b);
            });
          }
          const r = await chrome.runtime.sendMessage({ type: 'fetchImage', url });
          return r && r.ok ? r.dataUrl : null;
        } catch (e) { return null; }
      })());
    }
    return imgCache.get(url);
  }
  async function inlineImages(ctx) {
    const items = ctx.images;
    let done = 0, next = 0;
    async function worker() {
      while (next < items.length) {
        const it = items[next++];
        let data = null;
        for (const u of it.urls) { data = await fetchData(u); if (data) break; }
        if (data) it.el.setAttribute('src', data);
        else it.el.setAttribute('src', it.urls[it.urls.length - 1]);   // the editor tab loads it from there
        setStatus(`Embedding images ${++done}/${items.length}…`);
      }
    }
    await Promise.all(Array.from({ length: Math.min(6, items.length) }, worker));
  }

  // ---------- output ----------
  const CSS_BASE = `
*{box-sizing:border-box}
img,svg,video{max-width:100% !important;height:auto}
img{page-break-inside:avoid}
table{max-width:100%}
tr,pre,blockquote,figure{page-break-inside:avoid}
a{overflow-wrap:anywhere}
.wp2pdf-src{font:9pt system-ui,sans-serif;color:#666;border-bottom:1px solid #ddd;padding-bottom:6px}
.wp2pdf-blk{margin-bottom:18px}`;
  const CSS_CLEAN = `
.wp2pdf-root{font:11pt/1.55 -apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:#111;overflow-wrap:break-word}
h1{font-size:22pt;line-height:1.25}h2{font-size:17pt}h3{font-size:14pt}h4,h5,h6{font-size:12pt}
h1,h2,h3,h4,h5,h6{margin:1em 0 .4em;page-break-after:avoid}
p{margin:.6em 0}
a{color:#0645ad;text-decoration:none}
table{border-collapse:collapse}td,th{border:1px solid #bbb;padding:4px 8px;vertical-align:top}
pre,code{font-family:Consolas,"Courier New",monospace;font-size:9.5pt;background:#f5f5f5}
pre{white-space:pre-wrap;padding:8px;border-radius:4px}
blockquote{border-left:3px solid #ccc;margin:1em 0;padding-left:1em;color:#444}
ul,ol{padding-left:1.6em}
figure{margin:1em 0}figcaption{font-size:9.5pt;color:#555}`;
  const CSS_KEEP = `.wp2pdf-root{overflow-wrap:break-word}`;

  function buildHtml(clones, ctx, url, title) {
    const od = ctx.od;
    const meta = od.createElement('meta'); meta.setAttribute('charset', 'utf-8'); od.head.appendChild(meta);
    const st = od.createElement('style'); st.textContent = CSS_BASE + (ctx.keep ? CSS_KEEP : CSS_CLEAN); od.head.appendChild(st);
    od.title = title || 'page';
    const root = od.createElement('div'); root.className = 'wp2pdf-root';
    od.body.appendChild(root);
    const block = (child) => {
      const w = od.createElement('div'); w.className = 'wp2pdf-blk';
      w.appendChild(child); root.appendChild(w);
    };
    if (state.header) {
      const h = od.createElement('div'); h.className = 'wp2pdf-src';
      h.appendChild(od.createTextNode('Source: '));
      const a = od.createElement('a'); a.setAttribute('href', url); a.textContent = url; h.appendChild(a);
      h.appendChild(od.createTextNode(' · Saved ' + new Date().toLocaleString()));
      block(h);
    }
    clones.forEach(block);
    return '<!DOCTYPE html>' + od.documentElement.outerHTML;
  }

  async function finish() {
    if (state.busy) return;
    if (!selected.size) { setStatus('Select at least one block first.', 'warn'); return; }
    state.busy = true;
    for (const b of ['finish', 'cancel', 'clear', 'main', 'delCfg']) ui[b].disabled = true;
    ui.hover.style.display = 'none';
    setMarkers(false);                // so highlight styles don't leak into computed styles
    try {
      let savedKey = null;
      if (ui.saveCfg.checked) savedKey = await saveConfig();

      setStatus('Cleaning page…');
      const roots = [...selected].sort((a, b) =>
        (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) ? -1 : 1);
      const ctx = {
        od: document.implementation.createHTMLDocument(''),
        images: [], keep: ui.keep.checked, link: null, excluded: new Set(excluded), depth: 0, inLayer: false,
      };
      // Collapsed <details> (FAQs, "show more", code folds) are part of what was picked: open them while copying.
      const opened = [];
      for (const r of roots) {
        for (const d of [r, ...r.querySelectorAll('details')]) {
          if (d.localName === 'details' && !d.open && !within(excluded, d) && !excluded.has(d)) { d.open = true; opened.push(d); }
        }
      }
      let clones;
      try { clones = roots.map((r) => cloneEl(r, ctx, null, true)).filter(Boolean); }
      finally { for (const d of opened) d.open = false; }
      if (!clones.length) throw new Error('Nothing visible in the selection.');
      await inlineImages(ctx);
      const srcUrl = inSubframe && frameCtx.topUrl ? frameCtx.topUrl : location.href;
      const title = document.title || frameCtx.topTitle || 'page';
      const html = buildHtml(clones, ctx, srcUrl, title);

      const cfgKey = ui.saveCfg.checked ? savedKey : null;
      const all = await allConfigs();
      const defCfg = all[cfgKey || (keys.section && all[keys.section] ? keys.section : keys.site)] || {};
      const draftKey = 'draft_' + crypto.randomUUID();
      setStatus('Opening editor…');
      await chrome.storage.local.set({
        [draftKey]: {
          html, title, url: srcUrl, relPath: ui.rel.value, cfgKey,
          margins: defCfg.margins || null, paper: defCfg.paper || null, landscape: !!defCfg.landscape, breakLevel: defCfg.breakLevel || 0, tight: !!defCfg.tight,
        },
      });
      const res = await chrome.runtime.sendMessage({ type: 'openEditor', key: draftKey });
      if (!res || !res.ok) throw new Error((res && res.error) || 'Could not open the editor');
      state.busy = false;
      teardown();
    } catch (err) {
      setStatus('Failed: ' + (err && err.message || err), 'err');
      state.busy = false;
      for (const b of ['finish', 'cancel', 'clear', 'main', 'delCfg']) ui[b].disabled = false;
      setMarkers(true);
    }
  }

  // ---------- boot ----------
  window.__wp2pdf = {
    toggle() { if (state.active) teardown(); else init(); },
    alive: () => !!(chrome.runtime && chrome.runtime.id),
    isActive: () => state.active,
    stop() { state.busy = false; teardown(); },
  };
  async function init() {
    if (window.__wp2pdfCtx) frameCtx = { ...frameCtx, ...window.__wp2pdfCtx };
    if (inSubframe) { try { window.focus(); } catch (e) { /* ignore */ } }   // so Esc and arrow keys reach us
    try {
      const s = await chrome.storage.local.get(['keepStyle', 'includeHeader']);
      state.header = s.includeHeader !== false;
      mount();
      ui.keep.checked = !!s.keepStyle;
    } catch (e) { mount(); }
    await loadAndApplyConfig();
  }
  init();
})();
