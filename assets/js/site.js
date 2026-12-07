/* Visitor site: scroll to slice, pins, side panel (pins, index, links), update sweep. */
(function () {
  'use strict';
  const CG = window.CG;
  const $ = (s, el) => (el || document).querySelector(s);
  const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
  const esc = CG.esc;
  const PREVIEW = /[?&]preview\b/.test(location.search);
  const reduced = CG.prefersReducedMotion();
  const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const damp = (cur, target, rate, dt) => cur + (target - cur) * (1 - Math.exp(-rate * dt));
  const isMobile = () => window.innerWidth <= 760;

  const P0 = 0.035, P1 = 0.985; // share of the scan section spent before / after the cut

  const S = {
    c: null, view: null, data: null, axis: 'axial',
    progress: 0, pins: [], pinEls: new Map(), active: null,
    dragYaw: 0, dragPitch: 0, lastInteract: -1e9, t0: performance.now(),
    yaw: 0, pitch: 0, shiftX: 0, shiftY: 0, needs: true,
    panel: null, panelStack: [], scrollAnim: null, mouse: [0, 0], ann: null,
  };

  /* ================================================================ content */
  function applyContent(raw) {
    const c = (S.c = CG.normalize(raw));
    const t = c.theme;
    CG.applyTheme(t);
    document.title = c.site.name;
    $('.brand-name').textContent = c.site.name;
    $('.brand-tag').textContent = c.site.tagline || '';
    $('.intro-name').textContent = c.site.name;
    $('.intro-text').textContent = c.site.intro || '';
    // about
    $('.about-name').textContent = c.site.name;
    $('.about-body').innerHTML = CG.md(c.site.about || '');
    const media = $('.about-media');
    if (c.site.aboutImage) { media.hidden = false; media.querySelector('img').src = c.site.aboutImage; media.querySelector('img').alt = c.site.name; }
    else media.hidden = true;
    $('.about-inner').classList.toggle('with-media', !!c.site.aboutImage);
    const links = $('.about-links'); links.innerHTML = '';
    const live = c.links.filter((l) => l.url);
    live.forEach((l, i) => {
      const a = el('a', 'btn' + (i === 0 ? ' primary' : ''), esc(l.label || CG.domain(l.url)));
      a.href = CG.safeUrl(l.url); if (CG.isExternal(l.url)) { a.target = '_blank'; a.rel = 'noopener'; }
      links.appendChild(a);
    });
    document.querySelectorAll('.nav [data-open="links"]').forEach((b) => (b.hidden = !live.length));
    $('.about').hidden = !(c.site.about || live.length || c.site.aboutImage);
    $('.foot-text').textContent = c.site.footer || '© ' + new Date().getFullYear() + ' ' + c.site.name;
    // background + effects
    const bg = $('.bg');
    bg.classList.toggle('has-img', !!t.bgImage);
    $('.bg-img').style.backgroundImage = t.bgImage ? `url("${t.bgImage}")` : '';
    $('.fx-grain').style.backgroundImage = t.grain > 0 ? `url(${grainTexture()})` : 'none';
    setPanelBg();
    document.querySelector('meta[name="theme-color"]').setAttribute('content', t.bg);
    // scan length + axis
    $('.scan').style.height = (CG.SCAN_LENGTH[c.scan.length] || 4.5) * 100 + 'vh';
    if (!S.axisChosen) S.axis = c.scan.axis in CG.AXES ? c.scan.axis : 'axial';
    buildAxes();
    // pins
    S.pins = c.pins.filter((p) => PREVIEW || !p.hidden);
    if (S.view) { S.view.setTheme(t); buildPins(); buildRuler(); }
    setupAnnouncement();
    if (S.panel) refreshPanel();
    S.needs = true;
  }

  let grainURL = null;
  function grainTexture() {
    if (grainURL) return grainURL;
    const cv = document.createElement('canvas'); cv.width = cv.height = 160;
    const ctx = cv.getContext('2d'), img = ctx.createImageData(160, 160);
    for (let i = 0; i < img.data.length; i += 4) { const v = Math.random() * 255; img.data[i] = img.data[i + 1] = img.data[i + 2] = v; img.data[i + 3] = 255; }
    ctx.putImageData(img, 0, 0);
    return (grainURL = cv.toDataURL('image/png'));
  }

  /* ================================================================== axes */
  function buildAxes() {
    const box = $('.axes'); box.innerHTML = '';
    box.hidden = !S.c.scan.axisToggle;
    Object.entries(CG.AXES).forEach(([k, a]) => {
      const b = el('button', '', a.short);
      b.type = 'button'; b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(k === S.axis)); b.title = a.label + ' slices';
      b.onclick = () => setAxis(k, true);
      box.appendChild(b);
    });
  }
  function setAxis(k, user) {
    if (k === S.axis && S.view) return;
    S.axis = k; if (user) S.axisChosen = true;
    if (S.view) {
      S.view.axis = k;
      S.view.s = S.view.axisRange(k)[0];   // rebuild, then sweep the cut back in
      S.dragYaw *= 0.3;
      buildRuler();
    }
    buildAxes();
    S.needs = true;
  }

  /* ================================================================ scroll */
  function scanScrollRange() {
    const sec = $('.scan');
    return Math.max(1, sec.offsetHeight - window.innerHeight);
  }
  function readProgress() {
    S.progress = Math.min(1, Math.max(0, window.scrollY / scanScrollRange()));
  }
  function sFromProgress(p) {
    const [a, b] = S.view.axisRange(S.axis);
    const t = Math.min(1, Math.max(0, (p - P0) / (P1 - P0)));
    return a + (b - a) * t;
  }
  function progressForS(s) {
    const [a, b] = S.view.axisRange(S.axis);
    return P0 + (P1 - P0) * Math.min(1, Math.max(0, (s - a) / (b - a)));
  }
  function progressForPin(pin) {
    const ax = CG.AXES[S.axis], c = CG.pinPos(pin)[ax.idx];
    return progressForS(c + ax.sign * 2.5);
  }
  function scrollToProgress(p, ms) {
    const from = window.scrollY, to = p * scanScrollRange();
    if (S.scrollAnim) cancelAnimationFrame(S.scrollAnim.raf);
    if (reduced || Math.abs(to - from) < 2) { window.scrollTo(0, to); return; }
    const dur = ms || Math.min(1400, 500 + Math.abs(to - from) * 0.25), t0 = performance.now();
    const anim = (S.scrollAnim = { raf: 0 });
    const step = (now) => {
      const k = Math.min(1, (now - t0) / dur), e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
      window.scrollTo(0, from + (to - from) * e);
      if (k < 1 && S.scrollAnim === anim) anim.raf = requestAnimationFrame(step); else if (S.scrollAnim === anim) S.scrollAnim = null;
    };
    anim.raf = requestAnimationFrame(step);
  }
  const cancelScrollAnim = () => { if (S.scrollAnim) { cancelAnimationFrame(S.scrollAnim.raf); S.scrollAnim = null; } };

  /* ================================================================== pins */
  function pinColor(p) { return p.color || S.c.theme.pin; }
  function buildPins() {
    const box = $('.pins'); box.innerHTML = ''; S.pinEls.clear();
    const annId = S.ann && S.ann.kind === 'pin' ? S.ann.item.id : null;
    S.pins.forEach((p) => {
      const e = el('div', 'pin');
      e.style.setProperty('--c', pinColor(p));
      if (p.id === annId) e.classList.add('is-new');
      if (p.hidden) e.classList.add('is-draft');
      if (!S.c.theme.xray) e.classList.add('xray-off');
      e.innerHTML = `<span class="pin-ring"></span><span class="pin-dot"></span>
        <span class="pin-label"><b>${esc(p.title)}</b><small>${esc(CG.regionLabel(p))}</small></span>`;
      const hit = el('button', 'pin-hit'); hit.type = 'button';
      hit.setAttribute('aria-label', p.title + ', ' + CG.regionLabel(p));
      hit.addEventListener('click', (ev) => { ev.stopPropagation(); openPin(p, { fly: false }); if (PREVIEW) parent.postMessage({ type: 'cg:pin-click', id: p.id }, '*'); });
      hit.addEventListener('pointerenter', () => { e.classList.add('hover'); });
      hit.addEventListener('pointerleave', () => { e.classList.remove('hover'); });
      hit.addEventListener('focus', () => e.classList.add('hover'));
      hit.addEventListener('blur', () => e.classList.remove('hover'));
      e.appendChild(hit);
      box.appendChild(e);
      S.pinEls.set(p.id, { e, p, pos: CG.pinPos(p), state: '' });
    });
    S.needs = true;
  }
  let lastOcc = { yaw: 1e9, pitch: 1e9, s: 1e9, axis: '' };
  function updatePins() {
    const v = S.view;
    const recompute = Math.abs(lastOcc.yaw - v.yaw) > 0.25 || Math.abs(lastOcc.pitch - v.pitch) > 0.25 || Math.abs(lastOcc.s - v.s) > 0.25 || lastOcc.axis !== S.axis || S.pinsDirty;
    if (recompute) { lastOcc = { yaw: v.yaw, pitch: v.pitch, s: v.s, axis: S.axis }; S.pinsDirty = false; }
    const W = v.cssW;
    S.pinEls.forEach((o) => {
      if (recompute) {
        const st = v.pinState(o.pos);
        if (st !== o.state) { o.state = st; o.e.dataset.state = st; }
      }
      const pr = v.project(o.state === 'cut' ? v.onPlane(o.pos) : o.pos);
      const off = pr.w <= 0 || pr.x < -40 || pr.y < -40 || pr.x > W + 40 || pr.y > v.cssH + 40;
      o.sd = o.state === 'cut' ? v.signedDist(o.pos) : -99;
      o.e.classList.toggle('offscreen', off);
      o.e.classList.toggle('flip', pr.x > W * 0.62);
      o.e.style.transform = `translate3d(${pr.x.toFixed(1)}px,${pr.y.toFixed(1)}px,0)`;
    });
    // label only the (up to two) pins closest to the slice, so it never gets crowded
    const near = [...S.pinEls.values()].filter((o) => o.state === 'cut' && o.sd > -4.5).sort((a, b) => Math.abs(a.sd + 1) - Math.abs(b.sd + 1)).slice(0, 2);
    S.pinEls.forEach((o) => o.e.classList.toggle('lab', near.includes(o)));
  }
  function setActivePin(id) {
    S.active = id;
    S.pinEls.forEach((o) => o.e.classList.toggle('active', o.p.id === id));
    document.querySelectorAll('.ruler-pin').forEach((r) => r.classList.toggle('on', r.dataset.id === id));
  }

  /* ================================================================= ruler */
  function buildRuler() {
    const v = S.view, ax = CG.AXES[S.axis], [a, b] = v.axisRange(S.axis);
    const ticks = $('.ruler-ticks'); ticks.innerHTML = '';
    const lo = Math.min(a, b), hi = Math.max(a, b);
    for (let m = Math.ceil(lo / 10) * 10; m <= hi; m += 10) {
      const y = ((m - a) / (b - a)) * 100;
      const i = el('i', m % 50 === 0 ? 'major' : ''); i.style.top = y + '%'; ticks.appendChild(i);
      if (m % 50 === 0) { const sp = el('span', '', (m > 0 ? '+' : '') + m); sp.style.top = y + '%'; ticks.appendChild(sp); }
    }
    const rp = $('.ruler-pins'); rp.innerHTML = '';
    S.pins.forEach((p) => {
      const c = CG.pinPos(p)[ax.idx];
      const y = Math.min(100, Math.max(0, ((c + ax.sign - a) / (b - a)) * 100));
      const d = el('button', 'ruler-pin', `<span class="tip">${esc(p.title)}</span>`);
      d.type = 'button'; d.dataset.id = p.id; d.style.top = y + '%'; d.style.setProperty('--c', pinColor(p));
      d.setAttribute('aria-label', 'Go to ' + p.title);
      d.addEventListener('click', (e) => { e.stopPropagation(); flyTo(p, true); });
      rp.appendChild(d);
    });
    const dir = { axial: ['Top', 'Bottom'], coronal: ['Front', 'Back'], sagittal: ['Left', 'Right'] }[S.axis];
    $('.ruler-label').innerHTML = `${ax.label} · ${dir[0]} → ${dir[1]}`;
    $('.ruler').classList.add('ready');
  }
  function updateRuler() {
    const v = S.view, ax = CG.AXES[S.axis], [a, b] = v.axisRange(S.axis);
    const track = $('.ruler-track'), h = track.clientHeight;
    const t = Math.min(1, Math.max(0, (v.s - a) / (b - a)));
    $('.ruler-head').style.transform = `translateY(${(t * h).toFixed(1)}px)`;
    const inside = v.s <= v.max[ax.idx] + 2 && v.s >= v.min[ax.idx] - 0.5;
    const mm = Math.round(v.s);
    $('.ruler-read').textContent = inside ? `${ax.letter} ${mm > 0 ? '+' : ''}${mm} mm` : '';
  }
  function rulerDrag() {
    const track = $('.ruler-track');
    let on = false;
    const go = (e) => {
      const r = track.getBoundingClientRect();
      const t = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
      const [a, b] = S.view.axisRange(S.axis);
      cancelScrollAnim();
      window.scrollTo(0, progressForS(a + (b - a) * t) * scanScrollRange());
    };
    track.addEventListener('pointerdown', (e) => { if (e.target.closest('.ruler-pin')) return; on = true; track.setPointerCapture(e.pointerId); go(e); });
    track.addEventListener('pointermove', (e) => { if (on) go(e); });
    track.addEventListener('pointerup', () => (on = false));
    track.addEventListener('pointercancel', () => (on = false));
  }

  /* ========================================================== interaction */
  function setupDrag() {
    const cv = $('.gl');
    let down = null;
    cv.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY, id: e.pointerId, moved: false, type: e.pointerType }; });
    window.addEventListener('pointermove', (e) => {
      S.mouse = [e.clientX / window.innerWidth - 0.5, e.clientY / window.innerHeight - 0.5];
      if (!down || e.pointerId !== down.id) { if (S.c.theme.parallax) S.needs = true; return; }
      const dx = e.clientX - down.x, dy = e.clientY - down.y;
      if (!down.moved && Math.hypot(dx, dy) > 4) { down.moved = true; cv.classList.add('dragging'); try { cv.setPointerCapture(e.pointerId); } catch (_) {} }
      if (down.moved) {
        S.dragYaw -= dx * 0.28;
        if (down.type === 'mouse') S.dragPitch = Math.max(-28, Math.min(42, S.dragPitch + dy * 0.2));
        down.x = e.clientX; down.y = e.clientY;
        S.lastInteract = performance.now(); S.needs = true;
      }
    });
    const end = () => { if (down) { cv.classList.remove('dragging'); down = null; } };
    window.addEventListener('pointerup', end); window.addEventListener('pointercancel', end);
    window.addEventListener('wheel', cancelScrollAnim, { passive: true });
    window.addEventListener('touchstart', cancelScrollAnim, { passive: true });
  }

  /* ================================================================ panel */
  function panelEl() { return $('.panel'); }
  function showPanel(view, push) {
    if (push && S.panel) S.panelStack.push(S.panel); else if (!push) S.panelStack = [];
    S.panel = view;
    renderPanel();
    const p = panelEl();
    p.classList.add('open'); p.setAttribute('aria-hidden', 'false'); document.body.classList.add('panel-open');
    document.querySelectorAll('.nav [data-open]').forEach((b) => b.classList.toggle('is-on', b.dataset.open === view.type));
    S.needs = true;
    requestAnimationFrame(() => $('.panel-scroll').focus({ preventScroll: true }));
  }
  function closePanel() {
    const p = panelEl();
    p.classList.remove('open'); p.setAttribute('aria-hidden', 'true'); document.body.classList.remove('panel-open');
    S.panel = null; S.panelStack = [];
    setActivePin(null);
    document.querySelectorAll('.nav [data-open]').forEach((b) => b.classList.remove('is-on'));
    if (!PREVIEW && location.hash && location.hash !== '#about') history.replaceState(null, '', location.pathname + location.search);
    S.needs = true;
  }
  function back() {
    const prev = S.panelStack.pop();
    if (!prev) return closePanel();
    S.panel = prev; renderPanel();
  }
  function refreshPanel() {
    if (!S.panel) return;
    if (S.panel.type === 'pin') {
      const p = S.c.pins.find((x) => x.id === S.panel.id);
      if (!p) return closePanel();
    }
    renderPanel();
  }
  function bar() {
    const b = el('div', 'p-bar');
    if (S.panelStack.length) {
      const prev = S.panelStack[S.panelStack.length - 1];
      const bk = el('button', 'p-back', '← ' + (prev.type === 'index' ? 'Index' : prev.type === 'links' ? 'Links' : 'Back'));
      bk.type = 'button'; bk.onclick = back; b.appendChild(bk);
    }
    const x = el('button', 'p-close', '×'); x.type = 'button'; x.setAttribute('aria-label', 'Close'); x.onclick = closePanel;
    b.appendChild(x);
    return b;
  }
  function renderPanel() {
    const box = $('.panel-inner'); box.innerHTML = '';
    box.appendChild(bar());
    const v = S.panel;
    const pin = v.type === 'pin' ? S.c.pins.find((p) => p.id === v.id) : null;
    setPanelBg(pin && pin.panelImage);
    if (pin) renderPin(box, pin);
    else if (v.type === 'index') renderIndex(box);
    else if (v.type === 'links') renderLinks(box);
    $('.panel-scroll').scrollTop = 0;
  }
  /* side-panel background picture: a pin's own picture wins over the one set in Look */
  function setPanelBg(override) {
    const src = override || S.c.theme.panelImage || '';
    const p = panelEl();
    p.classList.toggle('has-img', !!src);
    $('.panel-img').style.backgroundImage = src ? `url("${src}")` : '';
  }
  /* newest first by start date; ongoing items break ties; undated ones go last */
  function timeOrder() {
    const start = (p) => CG.dateKey(p.date);
    const end = (p) => (/^present$/i.test(p.end || '') ? 99999999 : CG.dateKey(p.end) || start(p) || 0);
    return S.pins.slice().sort((a, b) => {
      const ka = start(a), kb = start(b);
      if (ka === null || kb === null) return ka === kb ? 0 : ka === null ? 1 : -1;
      return kb - ka || end(b) - end(a) || a.title.localeCompare(b.title);
    });
  }
  function renderPin(box, p) {
    if (!p) return;
    const r = CG.region(p.region) || { fn: '' };
    const head = el('div', '');
    head.innerHTML = `<span class="chip" style="--c:${esc(pinColor(p))}"><i></i>${esc(CG.regionLabel(p))}</span>
      ${r.fn ? `<p class="p-fn">${esc(r.fn)}</p>` : ''}
      <h2 class="p-title">${esc(p.title)}</h2>
      ${p.date || p.end ? `<div class="p-date">${esc(CG.fmtRange(p.date, p.end))}</div>` : ''}`;
    box.appendChild(head);
    const pics = [p.image ? { src: p.image, alt: p.imageAlt || '' } : null, ...(p.gallery || [])].filter((g) => g && g.src);
    if (p.image) {
      const fig = el('figure', 'p-fig');
      const img = el('img'); img.src = p.image; img.alt = p.imageAlt || ''; img.loading = 'lazy'; img.decoding = 'async';
      fig.appendChild(img);
      fig.onclick = () => lightbox(pics, 0);
      box.appendChild(fig);
    }
    if (p.description) box.appendChild(el('div', 'p-body rich', CG.md(p.description)));
    const extra = pics.slice(p.image ? 1 : 0);
    if (extra.length) {
      const g = el('div', 'p-gallery' + (extra.length === 1 ? ' one' : ''));
      extra.forEach((pic, k) => {
        const b = el('button', 'p-thumb'); b.type = 'button'; b.setAttribute('aria-label', 'Open picture' + (pic.alt ? ': ' + pic.alt : ''));
        const im = el('img'); im.src = pic.src; im.alt = pic.alt || ''; im.loading = 'lazy'; im.decoding = 'async';
        b.appendChild(im); b.onclick = () => lightbox(pics, k + (p.image ? 1 : 0));
        g.appendChild(b);
      });
      box.appendChild(g);
    }
    const links = (p.links || []).filter((l) => l.url);
    const cards = links.filter((l) => l.image), plain = links.filter((l) => !l.image);
    if (cards.length) {
      const lc = el('div', 'p-cards');
      cards.forEach((l) => lc.appendChild(linkTile(l, 'card')));
      box.appendChild(lc);
    }
    if (plain.length) {
      const lk = el('div', 'p-links');
      plain.forEach((l) => { const a = el('a', 'btn', esc(l.label || CG.domain(l.url)) + (CG.isExternal(l.url) ? ' ↗' : '')); a.href = CG.safeUrl(l.url); if (CG.isExternal(l.url)) { a.target = '_blank'; a.rel = 'noopener'; } lk.appendChild(a); });
      box.appendChild(lk);
    }
    // prev / next in scan order
    const order = timeOrder(), i = order.findIndex((x) => x.id === p.id);
    if (i >= 0 && order.length > 1) {
      const nav = el('div', 'p-nav');
      const prev = el('button', '', '← ' + esc(order[i - 1] ? order[i - 1].title : ''));
      const next = el('button', '', esc(order[i + 1] ? order[i + 1].title : '') + ' →');
      prev.type = next.type = 'button';
      prev.disabled = !order[i - 1]; next.disabled = !order[i + 1];
      prev.onclick = () => order[i - 1] && flyTo(order[i - 1], true, true);
      next.onclick = () => order[i + 1] && flyTo(order[i + 1], true, true);
      nav.append(prev, el('span', '', `${i + 1} / ${order.length}`), next);
      box.appendChild(nav);
    }
  }
  function renderIndex(box) {
    box.appendChild(el('div', '', `<span class="chip"><i style="background:var(--accent)"></i>${S.pins.length} pins · newest first</span><h2 class="p-title">Index</h2>`));
    let group = null, sec = null;
    timeOrder().forEach((p) => {
      const g = CG.year(p.date) || 'More about me';
      if (g !== group) { group = g; sec = el('div', 'ix-group'); sec.appendChild(el('h3', '', esc(g))); box.appendChild(sec); }
      const b = el('button', 'ix-item', `<i></i><span>${esc(p.title)}</span><small>${esc(CG.fmtRange(p.date, p.end))}</small>`);
      b.type = 'button'; b.style.setProperty('--c', pinColor(p));
      b.onclick = () => flyTo(p, true, true);
      sec.appendChild(b);
    });
  }
  /* a link as a pressable tile (picture on top) or card */
  function linkTile(l, kind) {
    const a = el('a', 'tile' + (kind === 'card' ? ' card' : '') + (l.image ? '' : ' no-img'));
    a.href = CG.safeUrl(l.url);
    if (CG.isExternal(l.url)) { a.target = '_blank'; a.rel = 'noopener'; }
    const label = l.label || CG.domain(l.url);
    a.innerHTML = `<span class="tile-media">${l.image ? `<img src="${esc(l.image)}" alt="" loading="lazy" decoding="async">` : `<b>${esc(label.charAt(0).toUpperCase())}</b>`}</span>
      <span class="tile-text"><strong>${esc(label)}</strong>${l.caption ? `<small>${esc(l.caption)}</small>` : ''}<em>${esc(CG.domain(l.url))}${CG.isExternal(l.url) ? ' ↗' : ''}</em></span>`;
    return a;
  }
  function renderLinks(box) {
    const live = S.c.links.filter((l) => l.url);
    box.appendChild(el('div', '', `<span class="chip"><i style="background:var(--accent)"></i>${live.length} link${live.length === 1 ? '' : 's'}</span><h2 class="p-title">Links</h2>`));
    const grid = el('div', 'tiles');
    live.forEach((l) => grid.appendChild(linkTile(l)));
    if (!live.length) grid.appendChild(el('p', 'tl-intro', 'No links yet.'));
    box.appendChild(grid);
  }

  /* ============================================================= lightbox */
  function lightbox(pics, i) {
    if (!pics.length) return;
    let k = i || 0;
    const lb = el('div', 'lightbox'); lb.setAttribute('role', 'dialog'); lb.setAttribute('aria-label', 'Picture');
    const img = el('img'), cap = el('p', 'lb-cap');
    const close = el('button', 'lb-close', '×'); close.type = 'button'; close.setAttribute('aria-label', 'Close');
    const prev = el('button', 'lb-nav lb-prev', '←'), next = el('button', 'lb-nav lb-next', '→');
    prev.type = next.type = 'button';
    const show = () => { img.src = pics[k].src; img.alt = pics[k].alt || ''; cap.textContent = pics[k].alt || ''; prev.hidden = next.hidden = pics.length < 2; };
    const done = () => { lb.classList.remove('show'); document.removeEventListener('keydown', key, true); setTimeout(() => lb.remove(), 250); };
    const key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); done(); } else if (e.key === 'ArrowRight') { k = (k + 1) % pics.length; show(); } else if (e.key === 'ArrowLeft') { k = (k - 1 + pics.length) % pics.length; show(); } };
    prev.onclick = (e) => { e.stopPropagation(); k = (k - 1 + pics.length) % pics.length; show(); };
    next.onclick = (e) => { e.stopPropagation(); k = (k + 1) % pics.length; show(); };
    close.onclick = done; lb.onclick = (e) => { if (e.target === lb) done(); };
    lb.append(img, cap, prev, next, close);
    document.body.appendChild(lb); show();
    document.addEventListener('keydown', key, true);
    requestAnimationFrame(() => lb.classList.add('show'));
    close.focus();
  }

  function openPin(p, o) {
    o = o || {};
    setActivePin(p.id);
    showPanel({ type: 'pin', id: p.id }, !!o.push);
    if (!PREVIEW) history.replaceState(null, '', '#' + p.id);
  }
  function flyTo(p, open, push) {
    if (!S.view) return;
    scrollToProgress(progressForPin(p));
    if (open) openPin(p, { push: push && !!S.panel && S.panel.type !== 'pin' });
  }
  function openItem(item) { flyTo(item, true); }

  /* ========================================================= announcement */
  function setupAnnouncement() {
    S.ann = CG.announcement(S.c);
    const pill = $('.new-pill');
    if (!S.ann) { pill.hidden = true; pill.classList.remove('show'); return; }
    pill.hidden = false;
    $('.new-label', pill).textContent = S.c.announce.label || 'New';
    $('.new-title', pill).textContent = S.ann.item.title;
    pill.onclick = () => openItem(S.ann.item);
    if (S.view) requestAnimationFrame(() => pill.classList.add('show'));
  }
  function seenKey() { return 'cg-seen-update'; }
  function maybeSweep(force) {
    const a = S.ann;
    if (!a || (!S.c.announce.sweep && !force)) return;
    if (!force) {
      if (PREVIEW || reduced) return;
      try { if (localStorage.getItem(seenKey()) === a.key) return; localStorage.setItem(seenKey(), a.key); } catch (e) {}
    }
    const track = $('.sweep-track');
    const when = a.item.date ? ' · ' + CG.fmtDate(a.item.date) : '';
    track.innerHTML = `<b>${esc(S.c.announce.label || 'New')}</b>${esc(a.item.title)}<span style="opacity:.5">${esc(when)}</span>`;
    const vw = window.innerWidth, w = track.scrollWidth;
    const speed = Math.max(170, vw * 0.15); // px per second
    const dur = ((vw + w) / speed) * 1000;
    if (track.getAnimations) track.getAnimations().forEach((x) => x.cancel());
    track.animate(
      [{ transform: `translateX(${vw}px)`, opacity: 0 }, { opacity: 0.12, offset: 0.08 }, { opacity: 0.12, offset: 0.9 }, { transform: `translateX(${-w}px)`, opacity: 0 }],
      { duration: dur, easing: 'linear', fill: 'forwards' }
    );
  }

  /* ================================================================= loop */
  let last = performance.now(), frames = [], dprCap = 1.75;
  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    const v = S.view, c = S.c, t = c.theme, ax = CG.AXES[S.axis];
    if (!v) return;
    const sTarget = sFromProgress(S.progress);
    const ds = Math.abs(sTarget - v.s);
    v.s = ds < 0.02 ? sTarget : damp(v.s, sTarget, 7.5, dt);
    // camera
    const time = (now - S.t0) / 1000;
    const idle = Math.min(1, Math.max(0, (now - S.lastInteract - 4000) / 3000));
    const swayOn = t.sway && !reduced;
    const sp = t.swaySpeed || 1;
    const swayYaw = swayOn ? Math.sin(time * 0.13 * sp) * 16 * idle : 0;
    const swayPitch = swayOn ? Math.sin(time * 0.09 * sp + 1.3) * 3.5 * idle : 0;
    const par = t.parallax && !reduced ? S.mouse : [0, 0];
    const yawT = ax.yaw + S.dragYaw + swayYaw - par[0] * 7;
    const pitchT = ax.pitch + S.dragPitch + swayPitch + par[1] * 5;
    v.yaw = damp(v.yaw, yawT, 5, dt); v.pitch = damp(v.pitch, pitchT, 5, dt);
    // layout: make room for the panel
    const open = !!S.panel;
    const sx = open && !isMobile() ? -Math.min(0.5, 460 / window.innerWidth) : 0;
    const sy = open && isMobile() ? 0.66 : isMobile() ? 0.08 : 0;
    v.shiftX = damp(v.shiftX, sx, 6, dt); v.shiftY = damp(v.shiftY, sy, 6, dt);
    const zT = isMobile() ? (open ? 0.62 : 0.92) : (open ? 0.86 : 0.8);
    v.zoom = damp(v.zoom, zT, 6, dt);
    const moving = ds > 0.02 || Math.abs(yawT - v.yaw) > 0.01 || Math.abs(pitchT - v.pitch) > 0.01 || Math.abs(sx - v.shiftX) > 0.001 || Math.abs(sy - v.shiftY) > 0.001 || Math.abs(zT - v.zoom) > 0.001;
    if (moving || S.needs || swayOn) {
      S.needs = false;
      if (stageVisible) { v.render(); updatePins(); updateRuler(); }
      adapt(dt);
    }
    // intro fades out as the cut starts
    const k = 1 - smooth(0, P0 * 1.3, S.progress);
    const intro = $('.intro');
    intro.style.opacity = k.toFixed(3); intro.style.transform = `translateY(${((1 - k) * -18).toFixed(1)}px)`;
    requestAnimationFrame(frame);
  }
  function adapt(dt) {
    frames.push(dt);
    if (frames.length < 90) return;
    frames.sort((a, b) => a - b);
    const med = frames[45]; frames = [];
    if (med > 0.03 && dprCap > 1) { dprCap = Math.max(1, dprCap - 0.35); S.view.opts.dprCap = dprCap; S.needs = true; }
  }
  let stageVisible = true;

  /* ================================================================= boot */
  async function boot() {
    applyContent(window.SITE_CONTENT || {});
    document.querySelectorAll('.nav [data-open]').forEach((b) => (b.onclick = () => {
      if (S.panel && S.panel.type === b.dataset.open) return closePanel();
      showPanel({ type: b.dataset.open });
    }));
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && S.panel) closePanel(); });
    $('.foot-top').addEventListener('click', (e) => { e.preventDefault(); scrollToProgress(0); });
    $('.brand').addEventListener('click', (e) => { e.preventDefault(); scrollToProgress(0); });
    window.addEventListener('scroll', () => { readProgress(); if (S.progress > 0.004) $('.hint').style.opacity = 0; }, { passive: true });
    window.addEventListener('resize', () => { S.needs = true; S.pinsDirty = true; });
    readProgress();
    if (PREVIEW) setupPreview();
    try {
      const data = await CG.loadBrainData();
      const cv = $('.gl');
      S.view = new CG.BrainView(cv, data, { preserve: false });
      S.view.axis = S.axis; S.view.s = S.view.axisRange(S.axis)[0];
      S.view.setTheme(S.c.theme);
      buildPins(); buildRuler(); setupDrag(); rulerDrag();
      new IntersectionObserver((en) => { stageVisible = en[0].isIntersecting; if (stageVisible) S.needs = true; }).observe($('.stage'));
      cv.addEventListener('webglcontextlost', (e) => { e.preventDefault(); });
      requestAnimationFrame((t) => { last = t; frame(t); });
      requestAnimationFrame(() => { cv.classList.add('ready'); $('.loader').classList.add('done'); });
      setupAnnouncement();
      setTimeout(() => maybeSweep(false), 900);
      // deep link
      const id = decodeURIComponent(location.hash.slice(1));
      const target = id && S.c.pins.find((p) => p.id === id);
      if (target) setTimeout(() => flyTo(target, true), 300);
      if (PREVIEW) parent.postMessage({ type: 'cg:ready' }, '*');
    } catch (err) {
      console.warn('3D scan unavailable:', err);
      fallback(err);
    }
  }
  function fallback(err) {
    $('.loader').classList.add('done');
    $('.ruler').hidden = true; $('.intro').hidden = true;
    $('.scan').style.height = 'auto';
    const f = $('.fallback'); f.hidden = false;
    $('.stage').style.position = 'relative'; $('.stage').style.height = 'auto';
    f.innerHTML = `<h1 class="intro-name">${esc(S.c.site.name)}</h1><p>${esc(S.c.site.intro || '')}</p><p class="mono">The 3D brain needs a newer browser (${esc(err && err.message || 'WebGL 2')}). Everything is listed below.</p>`;
    const box = el('div', '');
    renderIndexInto(box);
    f.appendChild(box);
  }
  function renderIndexInto(box) {
    timeOrder().forEach((p) => {
      const d = el('div', 'ix-group');
      d.innerHTML = `<h3>${esc(CG.regionLabel(p))}${p.date ? ' · ' + esc(CG.fmtRange(p.date, p.end)) : ''}</h3><h2 class="p-title" style="font-size:26px">${esc(p.title)}</h2>${p.image ? `<img src="${esc(p.image)}" alt="" style="border-radius:12px;margin:12px 0;max-width:520px" loading="lazy">` : ''}<div class="rich" style="max-width:62ch">${CG.md(p.description)}</div>`;
      box.appendChild(d);
    });
  }

  /* ============================================================== preview */
  function setupPreview() {
    window.addEventListener('message', (e) => {
      const m = e.data || {};
      if (m.type === 'cg:content') { applyContent(m.content); }
      else if (m.type === 'cg:focus') {
        const p = S.c.pins.find((x) => x.id === m.id);
        if (p) { flyTo(p, !!m.open); if (!m.open) setActivePin(p.id); }
      }
      else if (m.type === 'cg:sweep') { setupAnnouncement(); maybeSweep(true); }
      else if (m.type === 'cg:open') { if (m.view) showPanel({ type: m.view }); }
      else if (m.type === 'cg:close') closePanel();
      else if (m.type === 'cg:snapshot' && S.view) {
        const prev = S.panel; if (prev) closePanel();
        S.view.shiftX = 0; S.view.shiftY = 0;
        const url = S.view.snapshot('image/png');
        parent.postMessage({ type: 'cg:snapshot', url, w: S.view.canvas.width, h: S.view.canvas.height }, '*');
      }
    });
  }

  CG.site = { S, flyTo, openPin, closePanel, setAxis, scrollToProgress, applyContent };
  boot();
})();
