/* Site editor: edits content/content.js and saves pictures into content/images. */
(function () {
  'use strict';
  const CG = window.CG;
  const $ = (s, e) => (e || document).querySelector(s);
  const FS = 'showDirectoryPicker' in window;
  const DRAFT = 'cg-editor-draft';
  const json = (c) => JSON.stringify(c);

  /* --------------------------------------------------------- tiny DOM kit */
  function h(tag, props, ...kids) {
    const [t, ...cls] = tag.split('.');
    const e = document.createElement(t || 'div');
    if (cls.length) e.className = cls.join(' ');
    if (props) for (const k in props) {
      const v = props[k];
      if (v == null || v === false) continue;
      if (k === 'style' && typeof v === 'object') for (const p in v) p.startsWith('--') ? e.style.setProperty(p, v[p]) : (e.style[p] = v[p]);
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (k === 'html') e.innerHTML = v;
      else if (k in e && typeof v !== 'string') e[k] = v;
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (const k of kids.flat()) if (k != null && k !== false) e.append(k.nodeType ? k : document.createTextNode(String(k)));
    return e;
  }
  const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

  /* --------------------------------------------------------------- state */
  const A = {
    c: CG.normalize(window.SITE_CONTENT || {}),
    saved: '', tab: 'pins', sel: null, dir: null, pendingDir: null, brain: null, savedAt: null,
  };
  A.saved = json(A.c);
  const isDirty = () => json(A.c) !== A.saved;

  /* ------------------------------------------------------------- helpers */
  function toast(msg, err) {
    const t = $('#toast'); t.textContent = msg; t.classList.toggle('err', !!err); t.classList.add('show');
    clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), err ? 6000 : 3200);
  }
  function ask(title, text, buttons) {
    return new Promise((res) => {
      const d = $('#dialog');
      $('.dlg-body', d).replaceChildren(h('h3', null, title), ...(Array.isArray(text) ? text : [h('p', null, text)]));
      const acts = $('.dlg-actions', d); acts.replaceChildren();
      buttons.forEach((b, i) => acts.append(h('button.btn' + (i === buttons.length - 1 ? '.primary' : '.ghost'), { type: 'button', onclick: () => { d.close(); res(i); } }, b)));
      d.onclose = () => res(-1);
      d.showModal();
    });
  }
  const nowISO = () => new Date().toISOString();
  const stamp = () => { const d = new Date(), p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`; };
  const slug = (s) => String(s || 'image').toLowerCase().replace(/\.[a-z0-9]+$/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'image';
  const rnd = () => Math.random().toString(36).slice(2, 6);
  const fmtTime = (d) => d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

  /* -------------------------------------------------------- file access */
  const idb = {
    open() { return new Promise((res, rej) => { const r = indexedDB.open('cg-editor', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); },
    async get(k) { try { const db = await this.open(); return await new Promise((res) => { const q = db.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => res(q.result); q.onerror = () => res(null); }); } catch (e) { return null; } },
    async set(k, v) { try { const db = await this.open(); await new Promise((res) => { const q = db.transaction('kv', 'readwrite').objectStore('kv').put(v, k); q.onsuccess = q.onerror = () => res(); }); } catch (e) {} },
  };
  async function dirOf(root, parts, create) { let d = root; for (const p of parts) d = await d.getDirectoryHandle(p, { create }); return d; }
  async function fileHandle(root, path, create) {
    const parts = path.split('/'); const name = parts.pop();
    return (await dirOf(root, parts, create)).getFileHandle(name, { create });
  }
  async function readText(root, path) { try { return await (await (await fileHandle(root, path, false)).getFile()).text(); } catch (e) { return null; } }
  async function exists(root, path) { try { await fileHandle(root, path, false); return true; } catch (e) { return false; } }
  async function writeFile(root, path, data) {
    const fh = await fileHandle(root, path, true);
    const w = await fh.createWritable(); await w.write(data); await w.close();
  }
  async function listDir(root, path) {
    try { const d = await dirOf(root, path.split('/').filter(Boolean), false); const out = []; for await (const [name, hd] of d.entries()) out.push({ name, hd }); return out; } catch (e) { return []; }
  }
  async function removeFile(root, path) { const parts = path.split('/'); const name = parts.pop(); await (await dirOf(root, parts, false)).removeEntry(name); }

  function parseContent(text) {
    if (!text) return null;
    const i = text.indexOf('{'), j = text.lastIndexOf('}');
    try { return JSON.parse(text.slice(i, j + 1)); } catch (e) { return null; }
  }
  const serialize = (c) => '/* Site content. Edit this with admin.html; you can also edit it by hand (it is plain JSON after the "=" sign). */\nwindow.SITE_CONTENT = ' + JSON.stringify(c, null, 2) + ';\n';

  async function findSiteRoot(dir, depth) {
    depth = depth == null ? 2 : depth;
    if ((await exists(dir, 'content/content.js')) && (await exists(dir, 'admin.html'))) return dir;
    if (!depth) return null;
    for await (const [name, hd] of dir.entries()) {
      if (hd.kind !== 'directory' || name.startsWith('.') || /^(node_modules|Library)$/.test(name)) continue;
      const found = await findSiteRoot(hd, depth - 1).catch(() => null);
      if (found) return found;
    }
    return null;
  }
  async function connect(o) {
    if (!FS) return noFS();
    if (A.pendingDir) {
      try { if ((await A.pendingDir.requestPermission({ mode: 'readwrite' })) === 'granted' && (await useDir(A.pendingDir, o))) return; } catch (e) {}
      A.pendingDir = null;
    }
    try {
      const picked = await window.showDirectoryPicker({ id: 'cg-site', mode: 'readwrite' });
      const dir = await findSiteRoot(picked);
      if (!dir) {
        const k = await ask('That’s not the website folder', [h('p', null, `You picked “${picked.name}”. Pick the folder named `, h('b', null, 'website'), ' instead: the one that has admin.html and index.html inside (on your Desktop, in Colin_Personal_Website).'),
          h('p', null, 'You don’t choose photos here. After connecting, add each photo from the picture box on a pin, link or the Look tab.')], ['Cancel', 'Try again']);
        if (k === 1) return connect(o);
        return;
      }
      await useDir(dir, o);
    } catch (e) { if (e.name !== 'AbortError') toast(e.message, true); }
  }
  async function useDir(dir, o) {
    o = o || {};
    // a remembered folder that has since been moved or renamed no longer works
    if (!(await exists(dir, 'content/content.js'))) { A.dir = null; A.pendingDir = null; renderBar(); toast('That folder has moved. Choose the website folder again (the one with admin.html inside).', true); return false; }
    A.dir = dir; A.pendingDir = null;
    await idb.set('dir', dir);
    const disk = parseContent(await readText(dir, 'content/content.js'));
    if (disk) {
      const dj = json(CG.normalize(disk));
      if (dj !== json(A.c)) {
        if (isDirty() && o.keep) { /* reconnecting after a move: keep what's open */ }
        else if (isDirty()) {
          const k = await ask('Your folder has a different version', 'The folder you connected has its own saved content. Keep the edits you have open here, or load the folder’s version?', ['Keep my edits', 'Load from folder']);
          if (k === 1) loadContent(disk, true);
        } else loadContent(disk, true);
      }
      A.saved = dj;
    }
    renderBar(); renderAll();
    toast('Connected to “' + dir.name + '”. Save writes straight into it.');
    return true;
  }
  async function restoreDir() {
    if (!FS) return;
    const dir = await idb.get('dir');
    if (!dir) return;
    try {
      const perm = await dir.queryPermission({ mode: 'readwrite' });
      if (!(await exists(dir, 'content/content.js'))) return;   // moved since last time: start unconnected
      if (perm === 'granted') await useDir(dir); else { A.pendingDir = dir; renderBar(); }
    } catch (e) {}
  }
  function noFS() {
    ask('Saving needs Chrome, Edge, Arc or Brave', [h('p', null, 'This browser can’t write to folders. You can still edit everything here and use “Download content.js”, then put that file in your website’s content folder (replacing the old one).'),
      h('p', null, 'Pictures need the folder, so add those from Chrome or Edge.')], ['OK']);
  }

  /* ----------------------------------------------------------- loading */
  function loadContent(raw, quiet) {
    A.c = CG.normalize(raw);
    if (!quiet) A.saved = json(A.c);
    A.sel = null;
    pushPreview();
  }

  /* -------------------------------------------------------------- saving */
  async function save() {
    if (!A.dir) return download();
    try {
      if ((await A.dir.queryPermission({ mode: 'readwrite' })) !== 'granted' && (await A.dir.requestPermission({ mode: 'readwrite' })) !== 'granted') throw new Error('the browser did not allow writing to the folder');
      const prev = await readText(A.dir, 'content/content.js');
      if (prev && prev !== serialize(A.c)) await writeFile(A.dir, `content/backups/content-${stamp()}.js`, prev);
      await writeFile(A.dir, 'content/content.js', serialize(A.c));
      await updateIndexHtml();
      pruneBackups(30);
      A.saved = json(A.c); A.savedAt = new Date();
      try { localStorage.removeItem(DRAFT); } catch (e) {}
      renderBar(); renderSide();
      toast('Saved to your folder.');
    } catch (e) {
      if (e && (e.name === 'NotFoundError' || /could not be found/i.test(e.message || ''))) return folderMoved();
      toast('Couldn’t save: ' + e.message, true);
    }
  }
  async function folderMoved() {
    A.dir = null; renderBar();
    const k = await ask('Your website folder moved', [h('p', null, 'The editor was connected to a folder that isn’t there anymore (it was moved or renamed). Your edits are safe; nothing was lost.'),
      h('p', null, 'Choose the website folder again, the one with admin.html inside, and the editor will save straight away.')], ['Cancel', 'Choose folder']);
    if (k !== 1) return;
    await connect({ keep: true });
    if (A.dir) save();
  }
  function download() {
    const a = h('a', { href: URL.createObjectURL(new Blob([serialize(A.c)], { type: 'text/javascript' })), download: 'content.js' });
    document.body.append(a); a.click(); a.remove();
    toast('Downloaded content.js. Put it in your website’s content folder, replacing the old one.');
  }
  async function updateIndexHtml() {
    const html = await readText(A.dir, 'index.html');
    if (!html || !html.includes('<!-- SEO:START')) return;
    const s = A.c.site, esc = CG.esc;
    const base = (s.url || '').trim().replace(/\/+$/, '');
    const desc = s.description || CG.plain(s.intro);
    const img = s.shareImage ? (base ? base + '/' + s.shareImage : s.shareImage) : '';
    const lines = [
      '<!-- SEO:START (rewritten by the editor when you save — edit there, not here) -->',
      `<title>${esc(s.name)}</title>`,
      `<meta name="description" content="${esc(desc)}">`,
      base ? `<link rel="canonical" href="${esc(base)}/">` : '',
      '<meta property="og:type" content="website">',
      `<meta property="og:title" content="${esc(s.name)}">`,
      `<meta property="og:description" content="${esc(desc)}">`,
      base ? `<meta property="og:url" content="${esc(base)}/">` : '',
      img ? `<meta property="og:image" content="${esc(img)}">` : '',
      `<meta name="twitter:card" content="${img ? 'summary_large_image' : 'summary'}">`,
      '<!-- SEO:END -->',
    ].filter(Boolean).join('\n');
    const out = html.replace(/<!-- SEO:START[\s\S]*?<!-- SEO:END -->/, lines);
    if (out !== html) await writeFile(A.dir, 'index.html', out);
  }
  async function pruneBackups(keep) {
    const files = (await listDir(A.dir, 'content/backups')).filter((f) => /^content-\d{8}-\d{6}\.js$/.test(f.name)).sort((a, b) => (a.name < b.name ? 1 : -1));
    for (const f of files.slice(keep)) { try { await removeFile(A.dir, 'content/backups/' + f.name); } catch (e) {} }
  }

  /* -------------------------------------------------------------- changes */
  const saveDraft = debounce(() => { try { if (isDirty()) localStorage.setItem(DRAFT, JSON.stringify({ at: nowISO(), json: json(A.c) })); else localStorage.removeItem(DRAFT); } catch (e) {} }, 400);
  const pushPreview = debounce(() => post({ type: 'cg:content', content: A.c }), 120);
  function changed(o) {
    o = o || {};
    renderBar(); saveDraft(); pushPreview();
    if (!o.keepList) renderSide();
  }

  /* -------------------------------------------------------------- preview */
  const frame = () => $('#frame');
  function post(m) { try { frame().contentWindow.postMessage(m, '*'); } catch (e) {} }
  /* send the latest content first, so the preview knows about brand-new pins before it's asked to show them */
  function postNow(m) { post({ type: 'cg:content', content: A.c }); post(m); }
  window.addEventListener('message', (e) => {
    const m = e.data || {};
    if (m.type === 'cg:ready') pushPreview();
    else if (m.type === 'cg:pin-click') { A.tab = 'pins'; A.sel = m.id; renderAll(false); }
    else if (m.type === 'cg:snapshot' && A.snapWait) { A.snapWait(m); A.snapWait = null; }
  });

  /* ================================================================ BAR */
  function renderBar() {
    const st = $('#status'), dirty = isDirty();
    st.className = 'status ' + (dirty ? 'dirty' : A.dir ? 'ok' : 'off');
    st.innerHTML = '<i></i>' + (dirty ? 'Unsaved changes' : A.dir ? (A.savedAt ? 'Saved ' + fmtTime(A.savedAt) : 'All saved') : 'Not connected to your folder');
    const cb = $('#connect');
    cb.textContent = A.dir ? '📁 ' + A.dir.name : A.pendingDir ? 'Reconnect folder' : FS ? 'Connect website folder' : 'Download content.js';
    cb.title = A.dir ? 'Connected. Click to choose a different folder.' : 'Choose your website folder so Save can write to it';
    cb.onclick = () => (FS ? connect() : download());
    const sb = $('#save');
    sb.disabled = !dirty && !!A.dir;
    sb.textContent = A.dir || !FS ? (A.dir ? 'Save' : 'Download') : 'Save';
    document.querySelectorAll('.tabs [data-tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === A.tab)));
    renderConnectBanner();
  }

  /* =============================================================== SIDE */
  const regionOf = (p) => CG.region(p.region);
  const pinColors = (p) => CG.pinColors(A.c, p);
  const CATS = '@categories';   // the categories page sits in the Pins tab
  const annId = () => { const a = CG.announcement(A.c); return a ? a.item.id : null; };
  function renderSide() {
    const s = $('#side'); s.replaceChildren();
    if (A.tab === 'pins') sidePins(s);
    else if (A.tab === 'links') sideLinks(s);
    else sideAnchorsFill(s, { look: LOOK_SECTIONS, site: SITE_SECTIONS, publish: PUB_SECTIONS }[A.tab]);
  }
  function sideItem(o) {
    return h('button.item' + (o.sel ? '.sel' : ''), { type: 'button', onclick: o.onclick, style: CG.pinPaint(o.colors || [o.color]) },
      h('i' + (o.hollow ? '.hollow' : '')), h('span.t', null, h('b', null, o.title || 'Untitled'), o.sub ? h('small', null, o.sub) : null), ...(o.tags || []).map((t) => h('span.tag.' + t.toLowerCase(), null, t)));
  }
  function sidePins(s) {
    const an = annId();
    s.append(h('div.side-head', null, h('h2', null, `Pins (${A.c.pins.length})`), h('button.btn.small.primary', { type: 'button', onclick: addPin }, '+ New pin')));
    const list = h('div.list');
    list.append(sideItem({ title: 'Categories', sub: 'Names and colours', color: 'var(--accent)', hollow: true, sel: A.sel === CATS, onclick: () => select('pins', CATS) }));
    A.c.pins.forEach((p) => {
      const tags = []; if (p.hidden) tags.push('Draft'); if (p.id === an) tags.push('New');
      list.append(sideItem({ title: p.title, sub: [(CG.pinCats(A.c, p)[0] || {}).label, CG.regionLabel(p)].filter(Boolean).join(' · '), colors: pinColors(p), sel: A.sel === p.id, tags, onclick: () => select('pins', p.id) }));
    });
    s.append(list);
    s.append(h('p.side-note', null, 'Click a pin on the preview to edit it.'));
  }
  function sideLinks(s) {
    s.append(h('div.side-head', null, h('h2', null, `Links (${A.c.links.length})`), h('button.btn.small.primary', { type: 'button', onclick: addLink }, '+ New link')));
    const list = h('div.list');
    A.c.links.forEach((l) => list.append(sideItem({ title: l.label || CG.domain(l.url) || 'Untitled link', sub: l.url ? CG.domain(l.url) : 'No address yet (hidden)', color: 'var(--accent)', hollow: !l.image, sel: A.sel === l.id,
      tags: l.url ? [] : ['Draft'], onclick: () => select('links', l.id) })));
    if (!A.c.links.length) list.append(h('p.side-note', null, 'No links yet.'));
    s.append(list);
    s.append(h('p.side-note', null, 'Links appear in the Links panel (top-right menu) as picture tiles, and as buttons in the About section.'));
  }
  const LOOK_SECTIONS = [['look-presets', 'Theme presets'], ['look-colours', 'Colours'], ['look-brain', 'Brain & slice'], ['look-bg', 'Page background'], ['look-panel', 'Side panel'], ['look-fx', 'Effects'], ['look-type', 'Typography'], ['look-scan', 'Scanning'], ['look-update', 'New-update banner']];
  const SITE_SECTIONS = [['site-basics', 'Name & intro'], ['site-about', 'About section'], ['site-share', 'Search & sharing']];
  const PUB_SECTIONS = [['pub-check', 'Before you publish'], ['pub-steps', 'How to publish'], ['pub-backups', 'Backups'], ['pub-images', 'Pictures'], ['pub-files', 'PDFs']];
  function sideAnchorsFill(s, secs) {
    s.append(h('div.side-head', null, h('h2', null, { look: 'Look', site: 'Site info', publish: 'Publish' }[A.tab])));
    const list = h('div.list');
    secs.forEach(([id, label]) => list.append(sideItem({ title: label, color: 'var(--accent)', hollow: true, onclick: () => { const t = document.getElementById(id); if (t) t.scrollIntoView({ behavior: 'smooth', block: 'start' }); } })));
    s.append(list);
  }

  /* ============================================================= EDITOR */
  function select(tab, id) {
    const tabChanged = tab !== A.tab;
    A.tab = tab; A.sel = id;
    renderAll(true);
    if (id === CATS) post({ type: 'cg:close' });
    else if (tab === 'pins' && id) postNow({ type: 'cg:focus', id, open: false });
    else if (tab === 'links') postNow({ type: 'cg:open', view: 'links' });
    else if (tabChanged) post({ type: 'cg:close' });
  }
  function renderAll(scrollTop) {
    renderBar();
    renderSide();
    const ed = $('#editor'); ed.replaceChildren();
    if (A.tab === 'pins') {
      const p = A.c.pins.find((x) => x.id === A.sel) || null;
      if (A.sel === CATS) ed.append(categoriesEditor());
      else if (!p) { A.sel = null; ed.append(pinsHome()); } else ed.append(pinEditor(p));
    } else if (A.tab === 'links') {
      const l = A.c.links.find((x) => x.id === A.sel);
      ed.append(l ? linkEditor(l) : linksHome());
    } else if (A.tab === 'look') ed.append(lookEditor());
    else if (A.tab === 'site') ed.append(siteEditor());
    else if (A.tab === 'publish') ed.append(publishView());
    if (scrollTop) ed.scrollTop = 0;
  }

  /* ---------- form controls ---------- */
  function field(label, control, hint) { return h('div.field', null, label ? h('label', null, label) : null, control, hint ? h('div.hint', { html: hint }) : null); }
  function text(get, set, o) {
    o = o || {};
    const i = h('input' + (o.big ? '.big' : ''), { type: o.type || 'text', value: get() || '', placeholder: o.placeholder || '', spellcheck: o.spell !== false });
    i.addEventListener('input', () => { set(i.value); changed({ keepList: !o.list }); });
    return i;
  }
  function area(get, set, o) {
    o = o || {};
    const t = h('textarea', { placeholder: o.placeholder || '', rows: o.rows || 6 });
    t.value = get() || '';
    t.addEventListener('input', () => { set(t.value); changed({ keepList: true }); });
    return t;
  }
  function toggle(label, sub, get, set) {
    const i = h('input', { type: 'checkbox', checked: !!get() });
    i.addEventListener('change', () => { set(i.checked); changed({ keepList: true }); });
    return h('label.toggle', null, h('span.tl', null, label, sub ? h('small', null, sub) : null), h('span.switch', null, i, h('span')));
  }
  function slider(label, min, max, step, get, set, fmt) {
    fmt = fmt || ((v) => v);
    const out = h('output', null, fmt(get()));
    const r = h('input', { type: 'range', min, max, step, value: get() });
    r.addEventListener('input', () => { set(+r.value); out.textContent = fmt(+r.value); changed({ keepList: true }); });
    return h('div.slider', null, h('span.lbl', null, label), out, r);
  }
  function color(label, get, set) {
    const c = h('input', { type: 'color', value: get() });
    const t = h('input', { type: 'text', value: get(), spellcheck: false, maxlength: 7 });
    c.addEventListener('input', () => { t.value = c.value; set(c.value); changed({ keepList: true }); });
    t.addEventListener('change', () => { if (/^#[0-9a-f]{6}$/i.test(t.value)) { c.value = t.value; set(t.value); changed({ keepList: true }); } else t.value = get(); });
    return field(label, h('div.color', null, c, t));
  }
  function select_(opts, get, set) {
    const s = h('select');
    opts.forEach((o) => {
      if (o.group) { const g = h('optgroup', { label: o.group }); o.items.forEach((it) => g.append(h('option', { value: it[0] }, it[1]))); s.append(g); }
      else s.append(h('option', { value: o[0] }, o[1]));
    });
    s.value = get();
    s.addEventListener('change', () => { set(s.value); changed(); });
    return s;
  }
  function seg(opts, get, set) {
    const box = h('div.seg');
    const draw = () => box.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === String(get())));
    opts.forEach(([v, l]) => box.append(h('button', { type: 'button', 'data-v': v, onclick: () => { set(v); draw(); changed({ keepList: true }); } }, l)));
    draw();
    return box;
  }
  function dateField(label, get, set, o) {
    o = o || {};
    const m0 = /^(\d{4})(?:-(\d{1,2}))?/.exec(get() || '') || [];
    const mo = h('select', null, h('option', { value: '' }, 'Month'), ...CG.MONTHS.map((m, i) => h('option', { value: String(i + 1).padStart(2, '0') }, m)));
    mo.value = m0[2] ? String(+m0[2]).padStart(2, '0') : '';
    const yr = h('input', { type: 'number', min: 1950, max: 2100, placeholder: 'Year', value: m0[1] || '' });
    const upd = () => { const y = yr.value.trim(); set(/^\d{4}$/.test(y) ? (mo.value ? `${y}-${mo.value}` : y) : ''); changed(); };
    mo.addEventListener('change', upd); yr.addEventListener('input', debounce(upd, 300));
    return field(label, h('div.row', null, mo, yr), o.hint);
  }
  function endField(get, set) {
    const v = get() || '';
    const mode = !v ? 'none' : /^present$/i.test(v) ? 'present' : 'date';
    const box = h('div');
    const dateBox = h('div', { style: { marginTop: '8px' } });
    const drawDate = (m) => { dateBox.replaceChildren(); if (m === 'date') dateBox.append(dateField('', () => (/^\d{4}/.test(get()) ? get() : ''), set)); };
    box.append(seg([['none', 'Single date'], ['present', 'Ongoing'], ['date', 'Until…']], () => (get() ? (/^present$/i.test(get()) ? 'present' : 'date') : 'none'), (m) => {
      if (m === 'none') set(''); else if (m === 'present') set('present'); else if (!/^\d{4}/.test(get())) set(String(new Date().getFullYear()));
      drawDate(m); changed();
    }), dateBox);
    drawDate(mode);
    return field('Ends', box);
  }
  function linksEditor(list, o) {
    o = o || {};
    const box = h('div.links-ed');
    const draw = () => {
      box.replaceChildren();
      list.forEach((l, i) => box.append(h('div.link-row', null,
        linkThumb(l, draw),
        text(() => l.label, (v) => (l.label = v), { placeholder: 'Label' }),
        text(() => l.url, (v) => (l.url = v.trim()), { placeholder: o.urlHint || 'https://… or attach a PDF', spell: false }),
        pdfButton((p) => { l.url = p; if (!l.label) l.label = prettyName(p); draw(); changed({ keepList: true }); }, { icon: true }),
        h('button.icon-btn', { type: 'button', title: 'Remove link', onclick: () => { list.splice(i, 1); draw(); changed({ keepList: true }); } }, '×'))));
      box.append(h('button.btn.small', { type: 'button', onclick: () => { list.push({ label: '', url: '', image: '' }); draw(); changed({ keepList: true }); } }, '+ Add link'));
    };
    draw();
    return box;
  }
  /* PDFs: copied into content/files, and the link points at them */
  async function addFile(file) {
    if (!file) return null;
    if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') { toast('That isn’t a PDF.', true); return null; }
    if (!A.dir) {
      if (!FS) { noFS(); return null; }
      const k = await ask('Connect your website folder first', 'PDFs are saved into your website folder (content/files), so the editor needs access to it.', ['Cancel', 'Choose folder']);
      if (k !== 1) return null;
      await connect(); if (!A.dir) return null;
    }
    const mb = file.size / 1048576;
    if (mb > 20) {
      const k = await ask('That PDF is large', [h('p', null, `It’s ${mb.toFixed(0)} MB, so visitors download all of that when they open it, and GitHub refuses files over 100 MB.`),
        h('p', null, 'To shrink it: open it in Preview → File → Export → Quartz Filter: Reduce File Size.')], ['Cancel', 'Use it anyway']);
      if (k !== 1) return null;
    }
    let name = slug(file.name) + '.pdf';
    if (await exists(A.dir, 'content/files/' + name)) {
      const k = await ask(`Replace ${name}?`, 'A PDF with this name is already on your site. Replace it (handy for an updated CV: every link to it gets the new version), or keep both?', ['Keep both', 'Replace']);
      if (k === -1) return null;
      if (k === 0) name = slug(file.name) + '-' + rnd() + '.pdf';
    }
    try {
      await writeFile(A.dir, 'content/files/' + name, file);
      toast(`Attached ${name} (${mb < 1 ? Math.max(1, Math.round(file.size / 1024)) + ' KB' : mb.toFixed(1) + ' MB'}).`);
      return 'content/files/' + name;
    } catch (e) { toast('Couldn’t attach that PDF: ' + e.message, true); return null; }
  }
  const prettyName = (path) => path.split('/').pop().replace(/\.pdf$/i, '').replace(/-[a-z0-9]{4}$/, '').replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  /* a button that picks a PDF and hands back its path */
  function pdfButton(onPath, o) {
    o = o || {};
    const input = h('input', { type: 'file', accept: 'application/pdf,.pdf', style: { position: 'absolute', inset: 0, opacity: 0, cursor: 'pointer' } });
    input.addEventListener('change', async () => { const p = await addFile(input.files[0]); input.value = ''; if (p) onPath(p); });
    return h('label.btn.small' + (o.icon ? '.icon-attach' : ''), { title: 'Attach a PDF that opens when people press this link', style: { position: 'relative', overflow: 'hidden' } }, o.icon ? '📎' : '📎 Attach PDF', input);
  }

  /* small square: click to give a link a picture (it then shows as a pressable card) */
  function linkThumb(l, redraw) {
    const input = h('input', { type: 'file', accept: 'image/*,.heic,.heif', style: { position: 'absolute', inset: 0, opacity: 0, cursor: 'pointer' } });
    input.addEventListener('change', async () => { const p = await addImage(input.files[0], 'link'); if (p) { l.image = p; redraw(); changed({ keepList: true }); } });
    if (!l.image) return h('label.thumb', { title: 'Add a picture people can press' }, h('span', null, '+'), input);
    return h('div.thumb.has', { title: 'Picture for this link' }, h('img', { src: l.image, alt: '' }),
      h('label.thumb-swap', { title: 'Replace picture' }, '↻', input),
      h('button.thumb-x', { type: 'button', title: 'Remove picture', onclick: () => { l.image = ''; redraw(); changed({ keepList: true }); } }, '×'));
  }
  /* several pictures at once, shown as a grid in the side panel */
  function gallery(list) {
    const box = h('div.gallery-ed');
    const draw = () => {
      box.replaceChildren();
      list.forEach((g, i) => box.append(h('div.thumb.has.big', null, h('img', { src: g.src, alt: '' }),
        h('button.thumb-x', { type: 'button', title: 'Remove', onclick: () => { list.splice(i, 1); draw(); changed({ keepList: true }); } }, '×'))));
      const input = h('input', { type: 'file', accept: 'image/*,.heic,.heif', multiple: true, style: { position: 'absolute', inset: 0, opacity: 0, cursor: 'pointer' } });
      input.addEventListener('change', async () => {
        for (const f of [...input.files]) { const p = await addImage(f, 'pin'); if (!p) break; list.push({ src: p, alt: '' }); draw(); changed({ keepList: true }); }
      });
      const add = h('label.thumb.big', { title: 'Add pictures' }, h('span', null, '+'), input);
      ['dragenter', 'dragover'].forEach((ev) => add.addEventListener(ev, (e) => { e.preventDefault(); add.classList.add('over'); }));
      ['dragleave', 'drop'].forEach((ev) => add.addEventListener(ev, () => add.classList.remove('over')));
      add.addEventListener('drop', async (e) => { e.preventDefault(); for (const f of [...e.dataTransfer.files]) { const p = await addImage(f, 'pin'); if (!p) break; list.push({ src: p, alt: '' }); draw(); changed({ keepList: true }); } });
      box.append(add);
    };
    draw();
    return box;
  }

  /* ---------- pictures ---------- */
  async function processImage(file, maxSide, q) {
    let src;
    try { src = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch (e) { src = await createImageBitmap(file); }
    const k = Math.min(1, maxSide / Math.max(src.width, src.height));
    const w = Math.round(src.width * k), hh = Math.round(src.height * k);
    const cv = h('canvas', { width: w, height: hh }); cv.getContext('2d').drawImage(src, 0, 0, w, hh);
    const toBlob = (type, qq) => new Promise((r) => cv.toBlob(r, type, qq));
    let blob = await toBlob('image/webp', q), ext = 'webp';
    if (!blob || blob.type !== 'image/webp') { blob = await toBlob('image/jpeg', 0.86); ext = 'jpg'; }
    return { blob, ext, w, h: hh };
  }
  const isHeic = (f) => /\.(heic|heif)$/i.test(f.name) || /image\/hei[cf]/i.test(f.type);
  function heicHelp() {
    return ask('iPhone photo (.HEIC)', [h('p', null, 'Chrome can’t open HEIC photos, so convert it to JPEG first. It takes a few seconds:'),
      h('p', null, h('b', null, 'In Finder: '), 'right-click the photo → Quick Actions → Convert Image → Format: JPEG → Convert. Then add the new .jpg file.'),
      h('p', null, 'To stop iPhone making HEIC files: Settings → Camera → Formats → Most Compatible.')], ['OK']);
  }
  async function addImage(file, kind) {
    if (!file) return null;
    if (!/^image\//.test(file.type) && !/\.(jpe?g|png|gif|webp|avif|bmp|tiff?|heic|heif)$/i.test(file.name)) { toast('That file isn’t a picture.', true); return null; }
    if (!A.dir) {
      if (!FS) { noFS(); return null; }
      const k = await ask('Connect your website folder first', 'Pictures are saved into your website folder (content/images), so the editor needs access to it.', ['Cancel', 'Choose folder']);
      if (k !== 1) return null;
      await connect(); if (!A.dir) return null;
    }
    const max = kind === 'bg' ? 2400 : kind === 'about' ? 1400 : kind === 'link' ? 1000 : 1600;
    let r;
    try { r = await processImage(file, max, kind === 'bg' ? 0.78 : 0.82); }
    catch (e) { if (isHeic(file)) heicHelp(); else toast('Couldn’t open that picture (' + (e.message || 'unknown format') + '). Try saving it as a JPEG first.', true); return null; }
    try {
      const path = `content/images/${slug(file.name)}-${rnd()}.${r.ext}`; // r from above
      await writeFile(A.dir, path, r.blob);
      toast(`Picture added (${r.w}×${r.h}, ${Math.round(r.blob.size / 1024)} KB).`);
      return path;
    } catch (e) { toast('Couldn’t add that picture: ' + e.message, true); return null; }
  }
  function picture(get, set, kind, o) {
    o = o || {};
    const box = h('div');
    const draw = () => {
      box.replaceChildren();
      const v = get();
      if (v) {
        box.append(h('div.pic', null, h('img', { src: v, alt: '' }), h('div.pic-bar', null, h('span.hint', null, v.split('/').pop()),
          h('label.btn.small', { style: { position: 'relative', overflow: 'hidden' } }, 'Replace', fileInput()),
          h('button.btn.small.danger', { type: 'button', onclick: () => { set(''); draw(); changed({ keepList: true }); } }, 'Remove'))));
      } else {
        const d = h('div.drop', null, h('div', null, o.empty || 'Drop a picture here or click to choose'), h('div.hint', { style: { marginTop: '4px' } }, 'It’s resized and compressed automatically, so phone photos are fine.'), fileInput());
        ['dragenter', 'dragover'].forEach((ev) => d.addEventListener(ev, (e) => { e.preventDefault(); d.classList.add('over'); }));
        ['dragleave', 'drop'].forEach((ev) => d.addEventListener(ev, () => d.classList.remove('over')));
        d.addEventListener('drop', async (e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; const p = await addImage(f, kind); if (p) { set(p); draw(); changed({ keepList: true }); } });
        box.append(d);
      }
    };
    const fileInput = () => { const i = h('input', { type: 'file', accept: 'image/*,.heic,.heif', style: { position: 'absolute', inset: 0, opacity: 0, cursor: 'pointer' } });
      i.addEventListener('change', async () => { const p = await addImage(i.files[0], kind); if (p) { set(p); draw(); changed({ keepList: true }); } }); return i; };
    draw();
    return box;
  }

  /* ---------- announcement box ---------- */
  function announceBox(item) {
    const a = A.c.announce, cur = CG.announcement(A.c);
    const isCur = cur && cur.item.id === item.id;
    const box = h('div.ann-box' + (isCur ? '.on' : ''));
    if (isCur) {
      box.append(h('p', null, h('b', null, 'This is your current update. '), 'Visitors see it drift across the background and in the “New” pill' + (a.days ? ` for ${a.days} days.` : '.')),
        h('button.btn.small', { type: 'button', onclick: () => postNow({ type: 'cg:sweep' }) }, 'Play'),
        h('button.btn.small.ghost', { type: 'button', onclick: () => { a.enabled = false; changed(); renderAll(); } }, 'Stop'));
    } else {
      box.append(h('p', null, 'Make this the ', h('b', null, 'new update'), ' visitors see when they arrive.'),
        h('button.btn.small.primary', { type: 'button', onclick: () => { a.enabled = true; a.itemId = item.id; a.at = nowISO(); changed(); renderAll(); setTimeout(() => postNow({ type: 'cg:sweep' }), 400); } }, 'Announce'));
    }
    return box;
  }

  /* ---------- pins ---------- */
  function addPin() {
    const p = { id: CG.uid('pin'), region: 'dlpfc', side: 'l', pos: null, title: 'New pin', date: '', end: '', image: '', imageAlt: '', gallery: [], panelImage: '', description: '', links: [], color: '', categories: [], hidden: false, added: nowISO() };
    A.c.pins.unshift(p);
    changed(); select('pins', p.id);
    setTimeout(() => { const t = $('#editor input.big'); if (t) { t.focus(); t.select(); } }, 30);
  }
  function pinsHome() {
    return h('div', null, h('div.ed-title', null, h('h1', null, 'Pins')),
      h('div.step', null, h('p', { style: { margin: 0, color: 'var(--muted)' } }, 'Each pin is one thing you’ve done, placed in the part of the brain that fits it. Pick one on the left, or add a new one. Give it a title, a category and a description, plus a picture if you want one. Pins in the same category light up together when someone opens one.'),
        h('div', { style: { marginTop: '14px' } }, h('button.btn.primary', { type: 'button', onclick: addPin }, '+ New pin'), ' ', h('button.btn', { type: 'button', onclick: () => select('pins', CATS) }, 'Edit categories'))));
  }
  function regionOptions() {
    const groups = new Map();
    CG.regions().forEach((r) => { if (!groups.has(r.group)) groups.set(r.group, []); groups.get(r.group).push([r.id, r.name]); });
    return [...groups].map(([g, items]) => ({ group: g, items }));
  }
  function pinEditor(p) {
    const wrap = h('div');
    wrap.append(h('div.ed-title', null, h('h1', null, 'Edit pin'),
      h('button.btn.small', { type: 'button', onclick: () => postNow({ type: 'cg:focus', id: p.id, open: true }) }, 'Show on preview ↗')));

    // 1 · where
    const r0 = regionOf(p) || CG.regions()[0];
    const fnLine = h('div.region-fn', null, r0 ? r0.fn : '');
    const sideBox = h('div');
    const coordsBox = h('div');
    const slices = slicePicker(p, () => { drawCoords(); changed({ keepList: true }); });
    const drawSide = () => {
      sideBox.replaceChildren();
      const r = regionOf(p);
      if (r && r.pos.l && r.pos.r) sideBox.append(field('Side', seg([['l', 'Left'], ['r', 'Right']], () => p.side, (v) => { p.side = v; p.pos = null; slices.redraw(); drawCoords(); })));
    };
    const drawCoords = () => {
      coordsBox.replaceChildren();
      const pos = CG.pinPos(p);
      const inp = (k, lbl) => { const i = h('input', { type: 'number', step: 1, value: Math.round(pos[k] * 10) / 10 }); i.addEventListener('change', () => { const q = CG.pinPos(p).slice(); q[k] = +i.value || 0; p.pos = q; slices.redraw(); changed({ keepList: true }); }); return h('label', null, lbl, i); };
      coordsBox.append(h('div.coords', null, inp(0, 'x  L–R'), inp(1, 'y  P–A'), inp(2, 'z  I–S'),
        h('div.row.fit', { style: { gap: '6px' } },
          h('button.btn.small', { type: 'button', title: 'Move the pin onto the nearest brain surface so it shows from outside', onclick: () => { const q = snapToSurface(CG.pinPos(p)); if (q) { p.pos = q; slices.redraw(); drawCoords(); changed({ keepList: true }); } } }, 'Onto surface'),
          p.pos ? h('button.btn.small.ghost', { type: 'button', title: 'Back to the region’s default spot', onclick: () => { p.pos = null; slices.redraw(); drawCoords(); changed({ keepList: true }); } }, 'Reset') : null)));
      coordsBox.append(h('div.hint', { style: { marginTop: '6px' } }, p.pos ? 'Fine-tuned position (MNI mm).' : 'At the region’s default spot. Click the slices to fine-tune; scroll on a slice to move through it.'));
    };
    const regSel = select_(regionOptions(), () => p.region, (v) => { p.region = v; p.pos = null; const r = regionOf(p); fnLine.textContent = r ? r.fn : ''; if (r && !(r.pos.l && r.pos.r)) p.side = 'm'; else if (p.side === 'm') p.side = 'l'; drawSide(); slices.redraw(); drawCoords(); postNow({ type: 'cg:focus', id: p.id, open: false }); });
    drawSide(); drawCoords();
    wrap.append(h('div.step', null, h('h3', null, h('span.n', null, '1'), 'Where in the brain'), field('Region', regSel), fnLine, sideBox, slices.el, coordsBox));

    // 2 · title
    wrap.append(h('div.step', null, h('h3', null, h('span.n', null, '2'), 'Title'), text(() => p.title, (v) => (p.title = v), { big: true, list: true, placeholder: 'e.g. Started research in the Quraishi Lab' })));

    // 3 · category
    wrap.append(h('div.step', { id: 'pin-category' }, h('h3', null, h('span.n', null, '3'), 'Category'), categoryPicker(p)));

    // 4 · picture
    const picStep = h('div.step', null, h('h3', null, h('span.n', null, '4'), 'Pictures', h('span.opt', null, 'optional')));
    const altBox = h('div');
    const drawAlt = () => { altBox.replaceChildren(); if (p.image) altBox.append(field('Describe the picture (for screen readers)', text(() => p.imageAlt, (v) => (p.imageAlt = v), { placeholder: 'e.g. Me presenting a poster at…' }))); };
    picStep.append(field('Main picture', picture(() => p.image, (v) => { p.image = v; drawAlt(); }, 'pin'), 'Shown under the title in the side panel. Click it on the site to see it full screen.'), altBox,
      field('More pictures', gallery(p.gallery), 'Add as many as you like. They show as a grid under the description.'));
    drawAlt();
    wrap.append(picStep);

    // 5 · description
    wrap.append(h('div.step', null, h('h3', null, h('span.n', null, '5'), 'Description'),
      area(() => p.description, (v) => (p.description = v), { rows: 7, placeholder: 'What happened, what you did, why it matters.' }),
      h('div.hint', { style: { marginTop: '6px' }, html: 'Formatting: <code>**bold**</code> <code>*italic*</code> <code>[link text](https://…)</code>, a blank line starts a new paragraph, <code>- </code> starts a list.' })));

    {
      wrap.append(h('div.step', null, h('h3', null, h('span.n', null, '6'), 'Links', h('span.opt', null, 'optional')),
        linksEditor(p.links), h('div.hint', { style: { marginTop: '8px' } }, 'Shown at the bottom of the pin’s side panel. Give a link a picture (the square on the left) and it becomes a card people can press; without one it’s a button.')));
      const more = h('details.step', { open: !!(p.date || p.panelImage) }, h('summary', null, 'Date, side-panel background & more'));
      more.append(dateField('When', () => p.date, (v) => (p.date = v), { hint: 'Shown under the title.' }), endField(() => p.end, (v) => (p.end = v)));
      more.append(field('Side-panel background for this pin', picture(() => p.panelImage, (v) => (p.panelImage = v), 'bg', { empty: 'Drop a background picture for this pin’s side panel' }), 'Optional. Overrides the side-panel background set in Look, just for this pin.'));
      const colBox = h('div');
      const drawCol = () => { colBox.replaceChildren(); if (p.color) colBox.append(color('Pin colour', () => p.color, (v) => (p.color = v))); };
      more.append(toggle('Custom pin colour', A.c.theme.pinColors === 'own' ? 'Otherwise it uses the colour from Look' : 'Only used if the pin has no category, or if Look → Colours → Pin colours is set to “Each pin’s own”', () => !!p.color, (v) => { p.color = v ? A.c.theme.accent : ''; drawCol(); renderSide(); }), colBox);
      more.append(toggle('Draft (hidden from visitors)', 'Still shows in this preview with a dashed outline', () => p.hidden, (v) => { p.hidden = v; renderSide(); }));
      drawCol();
      wrap.append(more);
      wrap.append(h('div.step', null, h('h3', null, 'New update'), announceBox(p)));
      wrap.append(h('div.foot-actions', null,
        h('button.btn.small', { type: 'button', onclick: () => { const q = CG.clone(p); q.id = CG.uid('pin'); q.title += ' (copy)'; q.added = nowISO(); A.c.pins.splice(A.c.pins.indexOf(p) + 1, 0, q); changed(); select('pins', q.id); } }, 'Duplicate'),
        h('span.spacer'),
        h('button.btn.small.danger', { type: 'button', onclick: async () => { if ((await ask('Delete this pin?', `“${p.title}” will be removed. You can still get it back from a backup (Publish tab) after saving.`, ['Cancel', 'Delete'])) === 1) { A.c.pins.splice(A.c.pins.indexOf(p), 1); if (A.c.announce.itemId === p.id) A.c.announce.itemId = ''; A.sel = null; changed(); renderAll(true); } } }, 'Delete pin')));
    }
    return wrap;
  }

  /* ---------- categories ---------- */
  const usedBy = (id) => A.c.pins.filter((p) => p.categories.includes(id)).length;
  const showPin = (p) => postNow({ type: 'cg:focus', id: p.id, open: false });
  function categoryPicker(p) {
    const box = h('div');
    const done = () => { draw(); changed(); showPin(p); };
    const draw = () => {
      const main = p.categories[0] || '';
      const sel = h('select', { 'aria-label': 'Main category' }, h('option', { value: '' }, 'No category'), ...A.c.categories.map((k) => h('option', { value: k.id }, k.label)));
      sel.value = main;
      sel.addEventListener('change', () => { p.categories = sel.value ? [sel.value, ...p.categories.slice(1).filter((id) => id !== sel.value)] : []; done(); });
      box.replaceChildren(field('Main category', sel, 'The first colour in the pin’s mix.'));
      if (main) box.append(field('Also belongs to', h('div.cat-chips', null, ...A.c.categories.filter((k) => k.id !== main).map((k) => {
        const on = p.categories.includes(k.id);
        return h('button.cat-chip' + (on ? '.on' : ''), { type: 'button', 'aria-pressed': String(on), style: { '--c': k.color }, onclick: () => { p.categories = on ? p.categories.filter((id) => id !== k.id) : [...p.categories, k.id]; done(); } }, h('i'), k.label);
      })), 'Optional. Each one adds its colour to the pin, and the pin lights up with that group.'));
      box.append(h('button.linkish', { type: 'button', onclick: () => select('pins', CATS) }, 'Edit category names and colours'));
    };
    draw();
    return box;
  }
  function categoriesEditor() {
    const wrap = h('div'), step = h('div.step');
    const draw = () => {
      step.replaceChildren(h('h3', null, 'Categories'));
      A.c.categories.forEach((k, i) => {
        const n = usedBy(k.id), move = (d) => { const l = A.c.categories; [l[i], l[i + d]] = [l[i + d], l[i]]; draw(); changed(); };
        const col = h('input', { type: 'color', value: k.color, 'aria-label': 'Colour of ' + k.label });
        col.addEventListener('input', () => { k.color = col.value; changed(); });
        step.append(h('div.cat-row', null, h('div.color', null, col), text(() => k.label, (v) => (k.label = v), { placeholder: 'Category name' }),
          h('span.hint', null, n + (n === 1 ? ' pin' : ' pins')),
          h('button.icon-btn', { type: 'button', title: 'Move up', disabled: !i, onclick: () => move(-1) }, '↑'),
          h('button.icon-btn', { type: 'button', title: 'Move down', disabled: i === A.c.categories.length - 1, onclick: () => move(1) }, '↓'),
          h('button.icon-btn', { type: 'button', title: 'Remove category', onclick: async () => {
            if (n && (await ask('Remove this category?', `“${k.label}” will be taken off ${n} pin${n === 1 ? '' : 's'}. The pins themselves stay.`, ['Cancel', 'Remove'])) !== 1) return;
            A.c.categories.splice(A.c.categories.indexOf(k), 1); A.c.pins.forEach((p) => (p.categories = p.categories.filter((id) => id !== k.id))); draw(); changed();
          } }, '×')));
      });
      step.append(h('button.btn.small', { type: 'button', style: { marginTop: '6px' }, onclick: () => { A.c.categories.push({ id: CG.uid('cat'), label: 'New category', color: '#c8d3df' }); draw(); changed(); const t = step.querySelectorAll('.cat-row input[type=text]'); t[t.length - 1].focus(); t[t.length - 1].select(); } }, '+ Add category'));
    };
    draw();
    wrap.append(h('div.ed-title', null, h('h1', null, 'Categories')), h('p.ed-sub', null, 'Visitors can click one or several of these at the bottom of the page to highlight just those pins, and opening a pin brings out the others in its categories. The order here is the order on the site.'), step);
    return wrap;
  }

  /* ---------- slice picker ---------- */
  const VIEWS = [
    { key: 'Axial', f: 2, u: 0, v: 1, flipU: false, flipV: true, e: ['L', 'R', 'A', 'P'] },
    { key: 'Coronal', f: 1, u: 0, v: 2, flipU: false, flipV: true, e: ['L', 'R', 'S', 'I'] },
    { key: 'Sagittal', f: 0, u: 1, v: 2, flipU: true, flipV: true, e: ['A', 'P', 'S', 'I'] },
  ];
  function slicePicker(p, onChange) {
    const el = h('div.slices');
    const S = 300;
    const cvs = VIEWS.map((V) => {
      const c = h('canvas', { width: S, height: S });
      const box = h('div.slice', null, c, h('span', null, V.key.toUpperCase()),
        h('em', { style: { left: '6px', top: '50%' } }, V.e[0]), h('em', { style: { right: '6px', top: '50%' } }, V.e[1]),
        h('em', { style: { left: '50%', top: '16px' } }, V.e[2]), h('em', { style: { left: '50%', bottom: '4px' } }, V.e[3]));
      el.append(box);
      let drag = false;
      const setFrom = (ev) => {
        if (!A.brain) return;
        const r = c.getBoundingClientRect(), x = ((ev.clientX - r.left) / r.width) * S, y = ((ev.clientY - r.top) / r.height) * S;
        const mm = pxToMm(V, x, y);
        const q = CG.pinPos(p).slice(); q[V.u] = Math.round(mm[0] * 2) / 2; q[V.v] = Math.round(mm[1] * 2) / 2;
        p.pos = q; redraw(); onChange();
      };
      c.addEventListener('pointerdown', (ev) => { drag = true; c.setPointerCapture(ev.pointerId); setFrom(ev); });
      c.addEventListener('pointermove', (ev) => { if (drag) setFrom(ev); });
      c.addEventListener('pointerup', () => { if (drag) { drag = false; postNow({ type: 'cg:focus', id: p.id, open: false }); } });
      c.addEventListener('wheel', (ev) => {
        ev.preventDefault(); if (!A.brain) return;
        const q = CG.pinPos(p).slice(); q[V.f] = Math.round((q[V.f] + (ev.deltaY > 0 ? -1.25 : 1.25)) * 4) / 4;
        p.pos = q; redraw(); onChange();
      }, { passive: false });
      return { c, V };
    });
    function geom(V) {
      const vol = A.brain.vol, W = vol.dims[V.u], H = vol.dims[V.v];
      const k = Math.min(S / W, S / H) * 0.96;
      return { W, H, k, ox: (S - W * k) / 2, oy: (S - H * k) / 2, vol };
    }
    function pxToMm(V, x, y) {
      const g = geom(V), sp = g.vol.spacing;
      let iu = (x - g.ox) / g.k - 0.5, iv = (y - g.oy) / g.k - 0.5;
      if (V.flipU) iu = g.W - 1 - iu; if (V.flipV) iv = g.H - 1 - iv;
      return [g.vol.origin[V.u] + iu * sp, g.vol.origin[V.v] + iv * sp];
    }
    function mmToPx(V, q) {
      const g = geom(V), sp = g.vol.spacing;
      let iu = (q[V.u] - g.vol.origin[V.u]) / sp, iv = (q[V.v] - g.vol.origin[V.v]) / sp;
      if (V.flipU) iu = g.W - 1 - iu; if (V.flipV) iv = g.H - 1 - iv;
      return [g.ox + (iu + 0.5) * g.k, g.oy + (iv + 0.5) * g.k];
    }
    const tmp = document.createElement('canvas');
    function redraw() {
      if (!A.brain) { cvs.forEach(({ c }) => { const x = c.getContext('2d'); x.fillStyle = '#000'; x.fillRect(0, 0, S, S); x.fillStyle = '#556'; x.font = '13px Inter, sans-serif'; x.textAlign = 'center'; x.fillText('Loading…', S / 2, S / 2); }); return; }
      const pos = CG.pinPos(p), vol = A.brain.vol, [nx, ny] = vol.dims;
      const others = A.c.pins.filter((o) => o.id !== p.id).map((o) => CG.pinPos(o));
      cvs.forEach(({ c, V }) => {
        const g = geom(V), x = c.getContext('2d');
        tmp.width = g.W; tmp.height = g.H;
        const tx = tmp.getContext('2d'), img = tx.createImageData(g.W, g.H);
        const kf = Math.round((pos[V.f] - vol.origin[V.f]) / vol.spacing);
        const idx = [0, 0, 0];
        for (let j = 0; j < g.H; j++) for (let i = 0; i < g.W; i++) {
          idx[V.f] = kf; idx[V.u] = V.flipU ? g.W - 1 - i : i; idx[V.v] = V.flipV ? g.H - 1 - j : j;
          let val = 0;
          if (kf >= 0 && kf < vol.dims[V.f]) val = vol.data[(idx[2] * ny + idx[1]) * nx + idx[0]];
          const o = (j * g.W + i) * 4, gv = val < 14 ? 0 : Math.min(255, (val - 20) * 1.15);
          img.data[o] = img.data[o + 1] = img.data[o + 2] = gv; img.data[o + 3] = 255;
        }
        tx.putImageData(img, 0, 0);
        x.fillStyle = '#000'; x.fillRect(0, 0, S, S);
        x.imageSmoothingEnabled = true; x.drawImage(tmp, g.ox, g.oy, g.W * g.k, g.H * g.k);
        // other pins near this slice
        others.forEach((q) => { if (Math.abs(q[V.f] - pos[V.f]) < 6) { const [px, py] = mmToPx(V, q); x.fillStyle = 'rgba(255,179,92,.45)'; x.beginPath(); x.arc(px, py, 3.5, 0, 7); x.fill(); } });
        const [px, py] = mmToPx(V, pos);
        x.strokeStyle = 'rgba(124,196,255,.55)'; x.lineWidth = 1;
        x.beginPath(); x.moveTo(0, py); x.lineTo(S, py); x.moveTo(px, 0); x.lineTo(px, S); x.stroke();
        { const v = CG.pinPaint(pinColors(p)), gr = x.createLinearGradient(px - 5, py - 5, px + 5, py + 5); gr.addColorStop(0.2, v['--ga']); gr.addColorStop(0.5, v['--gb']); gr.addColorStop(0.8, v['--gc']); x.fillStyle = gr; }
        x.strokeStyle = '#000'; x.lineWidth = 2;
        x.beginPath(); x.arc(px, py, 6, 0, 7); x.fill(); x.stroke();
      });
    }
    redraw();
    if (!A.brain) brainReady.then(redraw);
    return { el, redraw };
  }
  let brainReady = Promise.resolve();
  function snapToSurface(q) {
    if (!A.brain) return null;
    const m = A.brain.mesh, P = m.pos, N = m.nrm;
    let best = -1, bd = 1e9;
    for (let i = 0; i < m.count; i++) { const dx = P[i * 3] - q[0], dy = P[i * 3 + 1] - q[1], dz = P[i * 3 + 2] - q[2], d = dx * dx + dy * dy + dz * dz; if (d < bd) { bd = d; best = i; } }
    if (best < 0) return null;
    return [0, 1, 2].map((k) => Math.round((P[best * 3 + k] + N[best * 3 + k] * 0.8) * 10) / 10);
  }

  /* ---------- site-wide links ---------- */
  function addLink() {
    const l = { id: CG.uid('link'), label: 'New link', url: '', image: '', caption: '' };
    A.c.links.push(l);
    changed(); select('links', l.id);
    setTimeout(() => { const t = $('#editor input.big'); if (t) { t.focus(); t.select(); } }, 30);
  }
  function linksHome() {
    return h('div', null, h('div.ed-title', null, h('h1', null, 'Links'), h('button.btn.small', { type: 'button', onclick: () => postNow({ type: 'cg:open', view: 'links' }) }, 'Open on preview ↗')),
      h('div.step', null, h('p', { style: { margin: 0, color: 'var(--muted)' } }, 'Your links (LinkedIn, email, CV, papers, projects…) live in the Links panel as tiles with a picture to press. They also show as buttons in the About section. Pick one on the left, or add a new one.'),
        h('div', { style: { marginTop: '14px' } }, h('button.btn.primary', { type: 'button', onclick: addLink }, '+ New link'))));
  }
  function linkEditor(l) {
    const wrap = h('div'), i = A.c.links.indexOf(l);
    const move = (d) => { const j = i + d; if (j < 0 || j >= A.c.links.length) return; A.c.links.splice(i, 1); A.c.links.splice(j, 0, l); changed(); renderAll(); };
    wrap.append(h('div.ed-title', null, h('h1', null, 'Edit link'), h('button.btn.small', { type: 'button', onclick: () => postNow({ type: 'cg:open', view: 'links' }) }, 'Show on preview ↗')));
    wrap.append(h('div.step', null, h('h3', null, h('span.n', null, '1'), 'Picture to press', h('span.opt', null, 'optional')),
      picture(() => l.image, (v) => (l.image = v), 'link', { empty: 'Drop a picture or logo here' }), h('div.hint', { style: { marginTop: '6px' } }, 'Without a picture the tile shows the link’s first letter.')));
    wrap.append(h('div.step', null, h('h3', null, h('span.n', null, '2'), 'Label'), text(() => l.label, (v) => (l.label = v), { big: true, list: true, placeholder: 'e.g. LinkedIn' })));
    const isPdf = /\.pdf($|[?#])/i.test(l.url || '');
    wrap.append(h('div.step', null, h('h3', null, h('span.n', null, '3'), 'Address'),
      h('div.row', null, text(() => l.url, (v) => (l.url = v.trim()), { list: true, placeholder: 'https://… or attach a PDF', spell: false }),
        h('span.fit', null, pdfButton((p) => { l.url = p; if (!l.label || l.label === 'New link') l.label = prettyName(p); changed(); renderAll(); }))),
      isPdf && !/^https?:/i.test(l.url) ? h('div.hint', { style: { marginTop: '6px' } }, `Opens ${l.url.split('/').pop()} from your site in a new tab. Attach a new version with the same name to replace it everywhere.`) : null,
      h('div.hint', { style: { marginTop: '6px' }, html: 'A web address, <code>mailto:you@example.com</code> for email, or <b>Attach PDF</b> for a document (CV, poster, paper) that opens in the browser. A link without an address stays hidden.' })));
    wrap.append(h('div.step', null, h('h3', null, h('span.n', null, '4'), 'Caption', h('span.opt', null, 'optional')), text(() => l.caption, (v) => (l.caption = v), { placeholder: 'A few words under the label' })));
    wrap.append(h('div.foot-actions', null,
      h('button.btn.small', { type: 'button', disabled: i <= 0, onclick: () => move(-1) }, '↑ Move up'),
      h('button.btn.small', { type: 'button', disabled: i >= A.c.links.length - 1, onclick: () => move(1) }, '↓ Move down'),
      h('span.spacer'),
      h('button.btn.small.danger', { type: 'button', onclick: async () => { if ((await ask('Delete this link?', `“${l.label || l.url}” will be removed.`, ['Cancel', 'Delete'])) === 1) { A.c.links.splice(A.c.links.indexOf(l), 1); A.sel = null; changed(); renderAll(true); } } }, 'Delete link')));
    return wrap;
  }

  /* ---------- look ---------- */
  function lookEditor() {
    const t = A.c.theme, sc = A.c.scan, an = A.c.announce;
    const wrap = h('div');
    wrap.append(h('div.ed-title', null, h('h1', null, 'Look')), h('p.ed-sub', null, 'Colours, background and effects. Changes show in the preview as you go.'));
    const presets = h('div.presets');
    Object.entries(CG.PRESETS).forEach(([k, p]) => presets.append(h('button.preset' + (t.preset === k ? '.on' : ''), { type: 'button', onclick: () => { Object.assign(t, p, { preset: k }); delete t.label; changed(); renderAll(); } },
      h('div.sw', null, h('i', { style: { background: p.bg } }), h('i', { style: { background: p.brainColor } }), h('i', { style: { background: p.accent } }), h('i', { style: { background: p.pin } })), h('b', null, p.label))));
    wrap.append(h('div.step', { id: 'look-presets' }, h('h3', null, 'Theme presets'), presets, h('div.hint', { style: { marginTop: '8px' } }, 'A preset sets the colours below. Fine-tune anything afterwards.')));

    wrap.append(h('div.step', { id: 'look-colours' }, h('h3', null, 'Colours'),
      h('div.grid2', null, color('Accent', () => t.accent, (v) => (t.accent = v)), color('Pins', () => t.pin, (v) => (t.pin = v)),
        color('Background', () => t.bg, (v) => (t.bg = v)), color('Background glow', () => t.bg2, (v) => (t.bg2 = v)),
        color('Text', () => t.text, (v) => (t.text = v)), color('Brain', () => t.brainColor, (v) => (t.brainColor = v))),
      field('Pin colours', seg([['category', 'Mix of categories'], ['main', 'Main category'], ['own', 'Each pin’s own']], () => t.pinColors, (v) => { t.pinColors = v; renderSide(); }), 'Mix: a pin fades between the colours of every category it is in. When a visitor picks groups, pins switch to just those colours.'),
      toggle('Category list', 'At the bottom of the page. It shows what the colours mean, and visitors click it to highlight groups', () => t.catKey, (v) => (t.catKey = v)),
      field('Light or dark interface', seg([['dark', 'Dark'], ['light', 'Light']], () => t.mode, (v) => (t.mode = v)))));

    wrap.append(h('div.step', { id: 'look-brain' }, h('h3', null, 'Brain & slice'),
      field('Surface', seg(Object.entries(CG.BRAIN_STYLES).map(([k, s]) => [k, s.label]), () => t.brainStyle, (v) => (t.brainStyle = v))),
      field('Slice colours', seg(Object.entries(CG.SLICE_MAPS).map(([k, s]) => [k, s.label]), () => t.sliceMap, (v) => (t.sliceMap = v))),
      field('Inside of the brain', seg([['3d', '3D'], ['flat', 'Flat slice']], () => t.interior, (v) => (t.interior = v)), '3D opens the ventricles and folds up as real hollows. Flat slice is the original look.'),
      slider('Depth of the cut surface (3D)', 0.4, 2, 0.05, () => t.interiorRelief, (v) => (t.interiorRelief = v), (v) => v.toFixed(2) + '×'),
      slider('Slice contrast', 0.6, 1.8, 0.05, () => t.sliceContrast, (v) => (t.sliceContrast = v), (v) => v.toFixed(2)),
      slider('Ghost of the part you’ve scrolled past', 0, 0.8, 0.02, () => t.ghost, (v) => (t.ghost = v), (v) => (v ? Math.round(v * 100) + '%' : 'off')),
      toggle('Outline where the plane cuts', null, () => t.cutEdge, (v) => (t.cutEdge = v)),
      toggle('Scan frame around the slice', null, () => t.scanFrame, (v) => (t.scanFrame = v))));

    wrap.append(h('div.step', { id: 'look-bg' }, h('h3', null, 'Page background picture', h('span.opt', null, 'optional')),
      picture(() => t.bgImage, (v) => (t.bgImage = v), 'bg', { empty: 'Drop a background picture here' }),
      slider('Darken / lighten over the picture', 0, 1, 0.02, () => t.bgDim, (v) => (t.bgDim = v), (v) => Math.round(v * 100) + '%'),
      slider('Blur', 0, 30, 1, () => t.bgBlur, (v) => (t.bgBlur = v), (v) => v + 'px')));

    const firstPin = A.c.pins.find((p) => !p.hidden) || A.c.pins[0];
    wrap.append(h('div.step', { id: 'look-panel' }, h('h3', null, 'Side panel background picture', h('span.opt', null, 'optional')),
      h('div.hint', { style: { marginBottom: '10px' } }, 'The panel that slides in when someone opens a pin, the Index or Links. Each pin can also have its own (in the pin’s “more” section).'),
      picture(() => t.panelImage, (v) => (t.panelImage = v), 'bg', { empty: 'Drop a side-panel background picture here' }),
      slider('Darken over the picture', 0, 1, 0.02, () => t.panelDim, (v) => (t.panelDim = v), (v) => Math.round(v * 100) + '%'),
      slider('Blur', 0, 30, 1, () => t.panelBlur, (v) => (t.panelBlur = v), (v) => v + 'px'),
      firstPin ? h('button.btn.small', { type: 'button', onclick: () => postNow({ type: 'cg:focus', id: firstPin.id, open: true }) }, 'Open a pin in the preview') : null));

    wrap.append(h('div.step', { id: 'look-fx' }, h('h3', null, 'Effects'),
      toggle('Gentle sway', 'The brain slowly turns when nobody is dragging it', () => t.sway, (v) => (t.sway = v)),
      slider('Sway speed', 0.3, 2.5, 0.1, () => t.swaySpeed, (v) => (t.swaySpeed = v), (v) => v.toFixed(1) + '×'),
      toggle('Follow the cursor', 'A slight tilt toward the mouse', () => t.parallax, (v) => (t.parallax = v)),
      toggle('Pulse pins at the slice', null, () => t.pinPulse, (v) => (t.pinPulse = v)),
      toggle('Show hidden pins faintly', 'Hints at what’s deeper inside', () => t.xray, (v) => (t.xray = v)),
      slider('Pin size', 0.7, 1.6, 0.05, () => t.pinSize, (v) => (t.pinSize = v), (v) => v.toFixed(2) + '×'),
      slider('Film grain', 0, 0.15, 0.005, () => t.grain, (v) => (t.grain = v), (v) => (v ? Math.round(v * 1000) / 10 + '%' : 'off')),
      slider('Vignette', 0, 0.9, 0.05, () => t.vignette, (v) => (t.vignette = v), (v) => (v ? Math.round(v * 100) + '%' : 'off'))));

    wrap.append(h('div.step', { id: 'look-type' }, h('h3', null, 'Typography'),
      field('Fonts', select_(Object.entries(CG.FONTS).map(([k, f]) => [k, f.label]), () => t.font, (v) => (t.font = v)))));

    wrap.append(h('div.step', { id: 'look-scan' }, h('h3', null, 'Scanning'),
      field('Direction visitors start with', seg([['axial', 'Top → bottom'], ['coronal', 'Front → back'], ['sagittal', 'Left → right']], () => sc.axis, (v) => (sc.axis = v))),
      toggle('Let visitors switch direction', 'Shows the AX · COR · SAG switch', () => sc.axisToggle, (v) => (sc.axisToggle = v)),
      field('How far to scroll through the brain', seg([['short', 'Short'], ['medium', 'Medium'], ['long', 'Long']], () => sc.length, (v) => (sc.length = v)), 'Longer gives each pin more scroll time.')));

    const items = [['', 'The most recently added pin'], ...A.c.pins.map((p) => [p.id, p.title])];
    wrap.append(h('div.step', { id: 'look-update' }, h('h3', null, 'New-update banner'),
      toggle('Show the latest update', 'A “New” pill at the top of the page', () => an.enabled, (v) => (an.enabled = v)),
      toggle('Drift it across the background', 'Plays once per visitor, the first time they see that update', () => an.sweep, (v) => (an.sweep = v)),
      field('Which update', select_(items, () => (items.some((i) => i[0] === an.itemId) ? an.itemId : ''), (v) => { an.itemId = v; an.at = v ? nowISO() : ''; })),
      h('div.grid2', null, field('Label', text(() => an.label, (v) => (an.label = v), {})), field('Stop showing after (days)', text(() => String(an.days), (v) => (an.days = Math.max(0, parseInt(v, 10) || 0)), { type: 'number' }), '0 = keep showing')),
      h('button.btn.small', { type: 'button', onclick: () => postNow({ type: 'cg:sweep' }) }, '▶ Play it in the preview')));
    return wrap;
  }

  /* ---------- site info ---------- */
  function siteEditor() {
    const s = A.c.site;
    const wrap = h('div');
    wrap.append(h('div.ed-title', null, h('h1', null, 'Site info')));
    wrap.append(h('div.step', { id: 'site-basics' }, h('h3', null, 'Name & intro'),
      field('Your name', text(() => s.name, (v) => (s.name = v), { big: true })),
      field('Tagline', text(() => s.tagline, (v) => (s.tagline = v), { placeholder: 'e.g. Neuroscience · Yale College ’28' }), 'Small line under your name in the corner.'),
      field('Intro', area(() => s.intro, (v) => (s.intro = v), { rows: 3 }), 'Shown under your name before visitors start scrolling.')));
    wrap.append(h('div.step', { id: 'site-about' }, h('h3', null, 'About section'),
      h('div.hint', { style: { marginBottom: '10px' } }, 'Appears after the scan, at the bottom of the page.'),
      field('About you', area(() => s.about, (v) => (s.about = v), { rows: 7 })),
      field('Photo', picture(() => s.aboutImage, (v) => (s.aboutImage = v), 'about', { empty: 'Drop a photo of you here' }))));
    wrap.append(h('div.step', null, h('h3', null, 'Links'), h('div.hint', null, 'Links now have their own tab, with pictures. '), h('button.btn.small', { type: 'button', style: { marginTop: '8px' }, onclick: () => select('links', null) }, 'Go to Links')));
    wrap.append(h('div.step', { id: 'site-share' }, h('h3', null, 'Search & sharing'),
      field('Website address', text(() => s.url, (v) => (s.url = v.trim()), { placeholder: 'https://yourname.com', spell: false }), 'Fill this in once the site is live. It makes link previews (iMessage, LinkedIn…) show your picture.'),
      field('Description', area(() => s.description, (v) => (s.description = v), { rows: 3 }), 'One or two sentences for Google and link previews.'),
      field('Footer', text(() => s.footer, (v) => (s.footer = v), {})),
      field('Share picture', shareImageBox())));
    return wrap;
  }
  function shareImageBox() {
    const s = A.c.site, box = h('div');
    const draw = () => {
      box.replaceChildren();
      if (s.shareImage) box.append(h('div.pic', null, h('img', { src: s.shareImage + '?v=' + Date.now(), alt: '' }), h('div.pic-bar', null, h('span.hint', null, s.shareImage),
        h('button.btn.small', { type: 'button', onclick: () => makeShare().then(draw) }, 'Remake'), h('button.btn.small.danger', { type: 'button', onclick: () => { s.shareImage = ''; changed({ keepList: true }); draw(); } }, 'Remove'))));
      else box.append(h('div.row', null, h('button.btn', { type: 'button', onclick: () => makeShare().then(draw) }, 'Make one from the preview'), h('span.hint', null, '1200×630, with your name and the brain')));
    };
    draw();
    return box;
  }
  async function makeShare() {
    if (!A.dir) { if (FS) await connect(); else return noFS(); if (!A.dir) return; }
    const snap = await new Promise((res) => { A.snapWait = res; post({ type: 'cg:snapshot' }); setTimeout(() => { if (A.snapWait) { A.snapWait = null; res(null); } }, 4000); });
    if (!snap) return toast('The preview didn’t answer. Reload it and try again.', true);
    const img = new Image(); img.src = snap.url; await img.decode();
    const t = A.c.theme, s = A.c.site, W = 1200, H = 630;
    const cv = h('canvas', { width: W, height: H }), x = cv.getContext('2d');
    const g = x.createRadialGradient(W * 0.68, H * 0.42, 40, W * 0.6, H * 0.5, W * 0.75); g.addColorStop(0, t.bg2); g.addColorStop(1, t.bg);
    x.fillStyle = g; x.fillRect(0, 0, W, H);
    const k = Math.min((H * 1.05) / img.height, (W * 0.75) / img.width) * 1.0;
    const iw = img.width * k, ih = img.height * k;
    x.drawImage(img, W - iw * 0.92, (H - ih) / 2, iw, ih);
    const font = CG.FONTS[t.font] || CG.FONTS.editorial;
    try { await document.fonts.load(`64px ${font.display}`); } catch (e) {}
    x.fillStyle = t.text; x.font = `${font.displayWeight || 400} 76px ${font.display}`; x.textBaseline = 'alphabetic';
    x.fillText(s.name, 72, H - 150);
    x.fillStyle = CG.mix(t.text, t.bg, 0.4); x.font = '500 20px "IBM Plex Mono", monospace';
    x.fillText((s.tagline || '').toUpperCase(), 74, H - 104);
    x.fillStyle = t.accent; x.fillRect(74, H - 84, 46, 2);
    const blob = await new Promise((r) => cv.toBlob(r, 'image/jpeg', 0.88));
    await writeFile(A.dir, 'content/share.jpg', blob);
    s.shareImage = 'content/share.jpg';
    changed({ keepList: true });
    toast('Share picture saved as content/share.jpg');
  }

  /* ---------- publish ---------- */
  function publishView() {
    const c = A.c, wrap = h('div');
    wrap.append(h('div.ed-title', null, h('h1', null, 'Publish')));
    const checks = [];
    const add = (ok, msg, fix) => checks.push(h('div.check.' + (ok ? 'ok' : 'warn'), null, h('i', null, ok ? '✓' : '!'), h('div', null, msg, fix ? [' ', fix] : null)));
    const go = (tab, id, label) => h('button.linkish', { type: 'button', onclick: () => select(tab, id) }, label);
    add(!!A.dir, A.dir ? `Connected to “${A.dir.name}”.` : 'Not connected to your website folder, so Save can’t write to it yet.', !A.dir && FS ? h('button.linkish', { type: 'button', onclick: connect }, 'Connect') : null);
    add(!isDirty(), isDirty() ? 'You have unsaved changes.' : 'Everything is saved.', isDirty() ? h('button.linkish', { type: 'button', onclick: save }, 'Save now') : null);
    add(c.site.name && c.site.name !== 'Your Name', 'Your name is set.', null);
    const noDesc = c.pins.filter((p) => !p.description.trim());
    add(!noDesc.length, noDesc.length ? `${noDesc.length} pin${noDesc.length > 1 ? 's have' : ' has'} no description.` : 'Every pin has a description.', noDesc[0] ? go('pins', noDesc[0].id, 'Fix') : null);
    const noCat = c.pins.filter((p) => !p.hidden && !p.categories.length);
    if (noCat.length) add(false, `${noCat.length} pin${noCat.length > 1 ? 's have' : ' has'} no category, so ${noCat.length > 1 ? 'they won’t' : 'it won’t'} light up with any group.`, go('pins', noCat[0].id, 'Fix'));
    const drafts = c.pins.filter((p) => p.hidden);
    if (drafts.length) add(true, `${drafts.length} pin${drafts.length > 1 ? 's are drafts' : ' is a draft'} (hidden from visitors): ${drafts.map((p) => p.title).join(', ')}.`, null);
    const emptyLinks = c.links.filter((l) => !l.url);
    add(!emptyLinks.length, emptyLinks.length ? `${emptyLinks.length} link${emptyLinks.length > 1 ? 's have' : ' has'} no address yet (${emptyLinks.map((l) => l.label || 'untitled').join(', ')}). They stay hidden until you add one.` : 'All links have addresses.', emptyLinks.length ? go('links', emptyLinks[0].id, 'Add') : null);
    add(!!c.site.url, c.site.url ? 'Website address is set.' : 'Add your website address once it’s live, so link previews work.', !c.site.url ? go('site', null, 'Site info') : null);
    add(!!c.site.shareImage, c.site.shareImage ? 'Share picture is set.' : 'No share picture yet. Make one in Site info.', null);
    wrap.append(h('div.step', { id: 'pub-check' }, h('h3', null, 'Before you publish'), ...checks));

    wrap.append(h('div.step', { id: 'pub-steps' }, h('h3', null, 'How to publish'),
      h('ol.steps', null,
        h('li', null, h('b', null, 'Save here'), ' (', h('span.kbd', null, '⌘S'), '). Everything goes into your website folder.'),
        h('li', null, h('b', null, 'Push the folder to GitHub'), ' with GitHub Desktop: write a short summary, click ', h('i', null, 'Commit'), ', then ', h('i', null, 'Push origin'), '.'),
        h('li', null, h('b', null, 'Wait about a minute.'), ' GitHub Pages (or Netlify) rebuilds the live site automatically.')),
      h('p.hint', null, 'The first-time setup (GitHub account, Pages, custom domain) is written out step by step in README.md in your website folder.')));

    const bk = h('div.step', { id: 'pub-backups' }, h('h3', null, 'Backups'), h('div.hint', null, A.dir ? 'Loading…' : 'Connect your folder to see backups.'));
    wrap.append(bk);
    const im = h('div.step', { id: 'pub-images' }, h('h3', null, 'Pictures'), h('div.hint', null, A.dir ? 'Loading…' : 'Connect your folder to manage pictures.'));
    wrap.append(im);
    const fl = h('div.step', { id: 'pub-files' }, h('h3', null, 'PDFs'), h('div.hint', null, A.dir ? 'Loading…' : 'Connect your folder to manage PDFs.'));
    wrap.append(fl);
    if (A.dir) { fillBackups(bk); fillImages(im); fillFiles(fl); }
    return wrap;
  }
  async function fillBackups(box) {
    const files = (await listDir(A.dir, 'content/backups')).filter((f) => /^content-\d{8}-\d{6}\.js$/.test(f.name)).sort((a, b) => (a.name < b.name ? 1 : -1)).slice(0, 12);
    box.replaceChildren(h('h3', null, 'Backups'), h('div.hint', { style: { marginBottom: '8px' } }, 'Every save keeps the previous version (the last 30) in content/backups. These aren’t published.'));
    if (!files.length) box.append(h('div.hint', null, 'No backups yet. One is made each time you save.'));
    files.forEach((f) => {
      const m = /content-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})/.exec(f.name);
      const when = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
      box.append(h('div.check.ok', null, h('i', null, '↺'), h('div', { style: { flex: 1 } }, when.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })),
        h('button.btn.small', { type: 'button', onclick: async () => {
          const raw = parseContent(await readText(A.dir, 'content/backups/' + f.name));
          if (!raw) return toast('That backup couldn’t be read.', true);
          if ((await ask('Restore this backup?', 'It replaces what’s open in the editor. Nothing is written until you press Save.', ['Cancel', 'Restore'])) === 1) { loadContent(raw, true); changed(); renderAll(true); toast('Backup restored. Press Save to keep it.'); }
        } }, 'Restore')));
    });
  }
  async function fillFiles(box) {
    const files = (await listDir(A.dir, 'content/files')).filter((f) => f.hd.kind === 'file' && /\.pdf$/i.test(f.name));
    const str = json(A.c), unused = files.filter((f) => !str.includes('content/files/' + f.name));
    let total = 0; for (const f of files) { try { total += (await f.hd.getFile()).size; } catch (e) {} }
    box.replaceChildren(h('h3', null, 'PDFs'), h('div.check.ok', null, h('i', null, '✓'), h('div', null, files.length ? `${files.length} PDF${files.length === 1 ? '' : 's'} in content/files, ${(total / 1048576).toFixed(1)} MB in total. These are published.` : 'No PDFs yet. Use “Attach PDF” on any link.')));
    if (unused.length) box.append(h('div.check.warn', null, h('i', null, '!'), h('div', { style: { flex: 1 } }, `Not linked anywhere (still published): ${unused.map((f) => f.name).join(', ')}`),
      h('button.btn.small.danger', { type: 'button', onclick: async () => {
        if (isDirty()) return toast('Save first, so nothing you still need gets removed.', true);
        if ((await ask('Delete unlinked PDFs?', `${unused.length} file${unused.length > 1 ? 's' : ''} will be permanently deleted from content/files.`, ['Cancel', 'Delete'])) !== 1) return;
        for (const f of unused) { try { await removeFile(A.dir, 'content/files/' + f.name); } catch (e) {} }
        toast('Unlinked PDFs deleted.'); fillFiles(box);
      } }, 'Delete')));
  }
  async function fillImages(box) {
    const all = (await listDir(A.dir, 'content/images')).filter((f) => f.hd.kind === 'file' && !f.name.startsWith('.'));
    // only the editor's compressed .webp copies are published; originals you drop in yourself stay on your computer
    const files = all.filter((f) => /\.webp$/i.test(f.name)), originals = all.length - files.length;
    const str = json(A.c);
    const unused = files.filter((f) => !str.includes('content/images/' + f.name));
    let total = 0, big = [];
    for (const f of files) { try { const file = await f.hd.getFile(); total += file.size; if (file.size > 700 * 1024) big.push(f.name); } catch (e) {} }
    box.replaceChildren(h('h3', null, 'Pictures'),
      h('div.check.ok', null, h('i', null, '✓'), h('div', null, `${files.length} compressed picture${files.length === 1 ? '' : 's'} in content/images, ${Math.round(total / 1024)} KB in total. These are what get published.`)));
    if (originals) box.append(h('div.check.ok', null, h('i', null, '✓'), h('div', null, `${originals} original photo${originals === 1 ? '' : 's'} (JPG, HEIC…) also sit in content/images. They stay on your computer and are never published; only the compressed copies are.`)));
    if (big.length) box.append(h('div.check.warn', null, h('i', null, '!'), h('div', null, `Large files (over 700 KB): ${big.join(', ')}. Replacing them in the editor compresses them.`)));
    if (unused.length) box.append(h('div.check.warn', null, h('i', null, '!'), h('div', { style: { flex: 1 } }, `${unused.length} picture${unused.length > 1 ? 's aren’t' : ' isn’t'} used anymore: ${unused.map((f) => f.name).join(', ')}`),
      h('button.btn.small.danger', { type: 'button', onclick: async () => {
        if (isDirty()) return toast('Save first, so nothing you still need gets removed.', true);
        if ((await ask('Delete unused pictures?', `${unused.length} file${unused.length > 1 ? 's' : ''} will be permanently deleted from content/images.`, ['Cancel', 'Delete'])) !== 1) return;
        for (const f of unused) { try { await removeFile(A.dir, 'content/images/' + f.name); } catch (e) {} }
        toast('Unused pictures deleted.'); fillImages(box);
      } }, 'Delete')));
  }

  /* show the preview at a real desktop width (1440px) scaled to fit the pane */
  function fitFrame() {
    const wrap = $('.frame-wrap'), f = frame();
    const W = wrap.clientWidth, H = wrap.clientHeight;
    if (!W || !H) return;
    if (wrap.classList.contains('mobile')) {
      const vh = 844, k = Math.min(1, (H - 36) / vh);
      Object.assign(f.style, { width: '390px', height: vh + 'px', transform: `scale(${k})`, transformOrigin: 'top center', left: '50%', top: '18px', marginLeft: '-195px' });
    } else {
      const vw = 1440, vh = Math.max(820, Math.min(1000, Math.round((H / W) * vw))), k = Math.min(W / vw, H / vh);
      Object.assign(f.style, { width: vw + 'px', height: vh + 'px', transform: `scale(${k})`, transformOrigin: 'top left', left: Math.max(0, (W - vw * k) / 2) + 'px', top: Math.max(0, (H - vh * k) / 2) + 'px', marginLeft: '0' });
    }
  }

  /* clicking any picture box while not connected: connect first, then pick the photo */
  document.addEventListener('click', async (e) => {
    const inp = e.target;
    if (!(inp instanceof HTMLInputElement) || inp.type !== 'file' || A.dir) return;
    e.preventDefault(); e.stopPropagation();
    if (!FS) return noFS();
    const k = await ask('First, connect your website folder', [h('p', null, 'Pictures are saved into your website folder, so the editor needs access to it once.'),
      h('p', null, 'In the next window, choose the folder named ', h('b', null, 'website'), ' (the one with admin.html in it), then click “Edit files”. Not the PHOTOS folder: you pick your photo right after.')], ['Cancel', 'Choose website folder']);
    if (k !== 1) return;
    await connect();
    if (A.dir) toast('Connected. Now click the picture box again and choose your photo.');
  }, true);
  function renderConnectBanner() {
    let b = $('#connectBanner');
    if (!b) { b = h('div.banner.info', { id: 'connectBanner' }); $('#banner').after(b); }
    b.hidden = !FS || !!A.dir;
    if (b.hidden) return;
    b.replaceChildren(h('span.grow', null, h('b', null, 'Step 1: connect your website folder. '), 'Saving and adding pictures need it. Choose the folder named “website” (it has admin.html inside).'),
      h('button.btn.small.primary', { type: 'button', onclick: connect }, A.pendingDir ? 'Reconnect folder' : 'Connect website folder'));
  }

  /* ============================================================== BOOT */
  function boot() {
    document.querySelectorAll('.tabs [data-tab]').forEach((b) => (b.onclick = () => select(b.dataset.tab, null)));
    $('#save').onclick = save;
    document.addEventListener('keydown', (e) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save(); } });
    window.addEventListener('beforeunload', (e) => { if (isDirty() && A.dir) { e.preventDefault(); e.returnValue = ''; } });
    // preview device + reload
    document.querySelectorAll('#device button').forEach((b) => (b.onclick = () => {
      document.querySelectorAll('#device button').forEach((x) => x.classList.toggle('on', x === b));
      $('.frame-wrap').classList.toggle('mobile', b.dataset.d === 'mobile');
      fitFrame();
    }));
    new ResizeObserver(fitFrame).observe($('.frame-wrap'));
    $('#reload').onclick = () => { frame().src = 'index.html?preview&t=' + Date.now(); };
    frame().addEventListener('load', () => setTimeout(pushPreview, 50));
    // narrow screens: preview toggle
    const pv = h('button.btn.ghost', { type: 'button', id: 'pvtoggle', onclick: () => document.body.classList.toggle('show-preview') }, 'Preview');
    $('.bar-right').prepend(pv);
    const mq = window.matchMedia('(max-width: 1180px)'); const upd = () => (pv.style.display = mq.matches ? '' : 'none'); mq.addEventListener('change', upd); upd();
    // unsaved draft from an earlier session?
    try {
      const d = JSON.parse(localStorage.getItem(DRAFT) || 'null');
      if (d && d.json && d.json !== A.saved) {
        const b = $('#banner'); b.hidden = false; b.className = 'banner';
        b.replaceChildren(h('span.grow', null, `You have unsaved edits from ${new Date(d.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}.`),
          h('button.btn.small.primary', { type: 'button', onclick: () => { loadContent(JSON.parse(d.json), true); changed(); renderAll(true); b.hidden = true; } }, 'Restore them'),
          h('button.btn.small.ghost', { type: 'button', onclick: () => { localStorage.removeItem(DRAFT); b.hidden = true; } }, 'Discard'));
      }
    } catch (e) {}
    if (!FS) {
      const b = $('#banner');
      if (b.hidden) { b.hidden = false; b.className = 'banner info'; b.replaceChildren(h('span.grow', null, 'This browser can’t save into folders. Edits work, and “Download” gives you a content.js to put in the content folder. For one-click saving and pictures, open this page in Chrome, Edge, Arc or Brave.')); }
    }
    if (location.protocol === 'http:' || location.protocol === 'https:') {
      if (!/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) {
        const b = $('#banner'); b.hidden = false; b.className = 'banner info';
        b.replaceChildren(h('span.grow', null, 'You’re on the published copy of the editor. To make changes, open admin.html from the website folder on your computer, then publish.'));
      }
    }
    brainReady = CG.loadBrainData().then((d) => { A.brain = d; }).catch(() => {});
    renderAll(true);
    restoreDir();
  }
  boot();
})();
