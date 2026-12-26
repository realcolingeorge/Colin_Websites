/* Shared helpers for the site and the editor: content defaults, themes, dates, markdown, links. */
(function () {
  'use strict';
  const CG = (window.CG = window.CG || {});

  /* ---------------------------------------------------------------- themes */
  CG.PRESETS = {
    midnight: { label: 'Midnight', mode: 'dark', bg: '#06080c', bg2: '#0e1622', text: '#e8ecf1', accent: '#7cc4ff', pin: '#ffb35c', brainStyle: 'porcelain', brainColor: '#d8d2cc', sliceMap: 'gray' },
    graphite: { label: 'Graphite', mode: 'dark', bg: '#0a0a0b', bg2: '#19191c', text: '#ededed', accent: '#ff8a3d', pin: '#ff8a3d', brainStyle: 'porcelain', brainColor: '#cfc8c0', sliceMap: 'bone' },
    aurora: { label: 'Aurora', mode: 'dark', bg: '#04090a', bg2: '#0b1c1d', text: '#e6f2ef', accent: '#5cf2c6', pin: '#f5c86a', brainStyle: 'glass', brainColor: '#22363a', sliceMap: 'ice' },
    clinical: { label: 'Clinical', mode: 'light', bg: '#e9edf1', bg2: '#ffffff', text: '#11161d', accent: '#2457ff', pin: '#e4572e', brainStyle: 'porcelain', brainColor: '#c7ccd3', sliceMap: 'gray' },
    paper: { label: 'Paper', mode: 'light', bg: '#f2ece3', bg2: '#fbf8f2', text: '#29221e', accent: '#b4532a', pin: '#b4532a', brainStyle: 'tissue', brainColor: '#dcb0a4', sliceMap: 'ember' },
  };

  CG.FONTS = {
    editorial: { label: 'Editorial (Instrument Serif + Inter)', display: "'Instrument Serif', Georgia, serif", body: "'Inter', system-ui, sans-serif", url: 'family=Instrument+Serif&family=Inter:wght@400;500;600' },
    clinical: { label: 'Clinical (IBM Plex)', display: "'IBM Plex Sans', system-ui, sans-serif", body: "'IBM Plex Sans', system-ui, sans-serif", url: 'family=IBM+Plex+Sans:wght@300;400;500;600', displayWeight: 300 },
    modern: { label: 'Modern (Manrope)', display: "'Manrope', system-ui, sans-serif", body: "'Manrope', system-ui, sans-serif", url: 'family=Manrope:wght@300;400;500;600;700', displayWeight: 300 },
    classic: { label: 'Classic (Cormorant + Source Sans)', display: "'Cormorant Garamond', Georgia, serif", body: "'Source Sans 3', system-ui, sans-serif", url: 'family=Cormorant+Garamond:wght@400;500&family=Source+Sans+3:wght@400;500;600' },
    system: { label: 'System fonts (fastest)', display: "ui-serif, Georgia, serif", body: "system-ui, -apple-system, 'Segoe UI', sans-serif", url: '' },
  };
  const MONO_URL = 'family=IBM+Plex+Mono:wght@400;500';

  CG.SLICE_MAPS = {
    gray: { label: 'Grayscale', stops: ['#0b0d10', '#6d737b', '#f3f5f7'] },
    bone: { label: 'Bone', stops: ['#0b0b0e', '#7b7f8c', '#f6f1e6'] },
    ice: { label: 'Ice', stops: ['#03121a', '#2f7f98', '#e9fbff'] },
    ember: { label: 'Ember', stops: ['#160705', '#a4442a', '#fff1df'] },
    accent: { label: 'Accent', stops: ['#05070a', 'ACCENT', '#ffffff'] },
  };

  CG.BRAIN_STYLES = {
    porcelain: { label: 'Porcelain', rim: 0.35, spec: 0.18, ao: 0.9, diffuse: 1.0 },
    tissue: { label: 'Tissue', rim: 0.25, spec: 0.28, ao: 0.85, diffuse: 1.0 },
    glass: { label: 'Glass', rim: 1.2, spec: 0.45, ao: 0.7, diffuse: 0.55 },
  };

  CG.SCAN_LENGTH = { short: 3, medium: 4.5, long: 6.5 };

  /* --------------------------------------------------------------- content */
  CG.DEFAULTS = {
    version: 4,
    site: {
      name: 'Your Name',
      tagline: '',
      intro: 'Scroll to scan through my brain. Every pin is something I have done, placed where that kind of thinking happens.',
      about: '',
      aboutImage: '',
      footer: '',
      description: '',
      url: '',
      shareImage: '',
    },
    theme: Object.assign({}, { preset: 'midnight' }, {
      mode: 'dark', bg: '#06080c', bg2: '#0e1622', text: '#e8ecf1', accent: '#7cc4ff', pin: '#ffb35c',
      brainStyle: 'porcelain', brainColor: '#d8d2cc', sliceMap: 'gray', sliceContrast: 1,
      font: 'editorial', bgImage: '', bgDim: 0.55, bgBlur: 0,
      panelImage: '', panelDim: 0.8, panelBlur: 0,
      grain: 0.05, vignette: 0.45, ghost: 0.28, cutEdge: true, scanFrame: true,
      sway: true, swaySpeed: 1, parallax: true, pinPulse: true, xray: true, pinSize: 1,
      interior: '3d', interiorRelief: 1, pinColors: 'category', catKey: true,
    }),
    scan: { axis: 'axial', axisToggle: true, length: 'medium' },
    announce: { enabled: true, itemId: '', sweep: true, days: 45, label: 'New' },
    categories: [
      { id: 'medicine', label: 'Medicine', color: '#ff6b6b' },
      { id: 'research', label: 'Research & Engineering', color: '#5aa9ff' },
      { id: 'work', label: 'Professional Experience', color: '#ffc145' },
      { id: 'campus', label: 'Campus & Community', color: '#57d98a' },
      { id: 'education', label: 'Education', color: '#9b7bff' },
      { id: 'leadership', label: 'Leadership', color: '#ff7ac6' },
      { id: 'personal', label: 'Beyond the Résumé', color: '#5fe3e0' },
    ],
    pins: [],
    links: [],
  };

  const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
  function deepFill(target, defaults) {
    for (const k in defaults) {
      if (!(k in target) || target[k] === undefined || target[k] === null) target[k] = clone(defaults[k]);
      else if (isObj(defaults[k]) && isObj(target[k])) deepFill(target[k], defaults[k]);
    }
    return target;
  }
  const clone = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
  CG.clone = clone;

  CG.uid = (p) => (p || 'id') + '-' + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-3);

  CG.normalize = function (raw) {
    const c = deepFill(clone(raw || {}), CG.DEFAULTS);
    // the old timeline pin is retired
    c.pins = (c.pins || []).filter((p) => !p.timeline).map((p) => deepFill(p, { id: CG.uid('pin'), region: 'dlpfc', side: 'l', pos: null, title: 'Untitled', date: '', end: '', image: '', imageAlt: '', gallery: [], panelImage: '', description: '', links: [], color: '', categories: [], hidden: false, added: '' }));
    c.categories = c.categories.map((k) => deepFill(k, { id: CG.uid('cat'), label: 'New category', color: '#7cc4ff' }));
    for (const k of ['csf', 'paths', 'pathStyle', 'pathStrength', 'pathColor']) delete c.theme[k];   // retired
    delete c.connections;
    const cats = new Set(c.categories.map((k) => k.id));
    c.pins.forEach((p) => {
      p.categories = p.categories.filter((id, i, all) => cats.has(id) && all.indexOf(id) === i);
      p.links = (p.links || []).map((l) => deepFill(l, { label: '', url: '', image: '' }));
      p.gallery = (p.gallery || []).filter((g) => g && g.src).map((g) => deepFill(g, { src: '', alt: '' }));
    });
    // site-wide links (older versions kept them under site.links)
    if ((!c.links || !c.links.length) && c.site.links && c.site.links.length) c.links = c.site.links;
    delete c.site.links;
    c.links = (c.links || []).map((l) => deepFill(l, { id: CG.uid('link'), label: '', url: '', image: '', caption: '' }));
    return c;
  };

  /* ------------------------------------------------------------ categories */
  /* a pin's categories in order; the first is its main one */
  CG.pinCats = (c, p) => (p.categories || []).map((id) => c.categories.find((k) => k.id === id)).filter(Boolean);
  /* the colours a pin wears: every category it is in, or just the ones in focus (a Set of ids) when it has any */
  CG.pinColors = function (c, p, focus) {
    if (c.theme.pinColors !== 'own') {
      const cats = CG.pinCats(c, p), now = focus ? cats.filter((k) => focus.has(k.id)) : [];
      const use = now.length ? now : c.theme.pinColors === 'main' ? cats.slice(0, 1) : cats;
      if (use.length) return use.map((k) => k.color);
    }
    return [p.color || c.theme.pin];
  };
  /* those colours as CSS variables: a dot fades from --ga through --gb to --gc, and glows in --gb. Always three, so a change can fade. */
  CG.pinPaint = function (colors) {
    const n = colors.length, mid = n < 3 ? colors : colors.slice(1, -1);
    return { '--ga': colors[0], '--gb': mid.reduce((m, k, i) => (k === m ? m : CG.mix(m, k, 1 / (i + 1)))), '--gc': colors[n - 1] };
  };
  /* every other pin that shares a category with p: [{ pin, cat }], grouped in p's category order */
  CG.mates = function (c, p, pins) {
    const mine = CG.pinCats(c, p);
    return pins.filter((o) => o.id !== p.id).map((o) => {
      const shared = mine.filter((k) => o.categories.includes(k.id));
      return { pin: o, cat: shared.find((k) => k.id === o.categories[0]) || shared[0] };
    }).filter((m) => m.cat).sort((a, b) => mine.indexOf(a.cat) - mine.indexOf(b.cat));
  };

  /* --------------------------------------------------------------- regions */
  CG.regions = () => window.BRAIN_REGIONS || [];
  CG.region = (id) => CG.regions().find((r) => r.id === id);
  CG.pinPos = function (pin) {
    if (Array.isArray(pin.pos) && pin.pos.length === 3 && pin.pos.every((n) => isFinite(n))) return pin.pos;
    const r = CG.region(pin.region);
    if (!r) return [0, 0, 0];
    return r.pos[pin.side] || r.pos.m || r.pos.l || Object.values(r.pos)[0];
  };
  CG.regionLabel = function (pin) {
    const r = CG.region(pin.region);
    if (!r) return '';
    const bilateral = r.pos.l && r.pos.r;
    if (!bilateral) return r.name;
    const x = CG.pinPos(pin)[0];
    const nm = /^(Broca|Wernicke)/.test(r.name) ? r.name : r.name.charAt(0).toLowerCase() + r.name.slice(1);
    return (x < 0 ? 'Left ' : 'Right ') + nm;
  };

  /* ----------------------------------------------------------------- dates */
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  CG.MONTHS = MONTHS;
  CG.fmtDate = function (d) {
    if (!d) return '';
    if (/^present$/i.test(d)) return 'Present';
    const m = /^(\d{4})(?:-(\d{1,2}))?(?:-(\d{1,2}))?$/.exec(String(d).trim());
    if (!m) return String(d);
    if (m[3]) return `${MONTHS[+m[2] - 1]} ${+m[3]}, ${m[1]}`;
    if (m[2]) return `${MONTHS[+m[2] - 1]} ${m[1]}`;
    return m[1];
  };
  CG.fmtRange = (a, b) => (a && b ? `${CG.fmtDate(a)} – ${CG.fmtDate(b)}` : CG.fmtDate(a || b));
  CG.dateKey = function (d) {
    const m = /^(\d{4})(?:-(\d{1,2}))?(?:-(\d{1,2}))?/.exec(String(d || ''));
    if (!m) return null;
    return +m[1] * 10000 + (+(m[2] || 0)) * 100 + +(m[3] || 0);
  };
  CG.year = (d) => (/^(\d{4})/.exec(String(d || '')) || [])[1] || '';

  /* the item being announced as the latest update */
  CG.announcement = function (c) {
    const a = c.announce;
    if (!a || !a.enabled) return null;
    const all = c.pins.filter((p) => !p.hidden).map((p) => ({ kind: 'pin', ref: p }));
    let pick = a.itemId ? all.find((i) => i.ref.id === a.itemId) : null;
    if (!pick) {
      pick = all.filter((i) => i.ref.added).sort((x, y) => (y.ref.added > x.ref.added ? 1 : -1))[0] || null;
    }
    if (!pick) return null;
    const stamp = a.itemId === pick.ref.id && a.at ? a.at : pick.ref.added;
    const ageDays = stamp ? (Date.now() - Date.parse(stamp)) / 864e5 : 0;
    if (a.days > 0 && stamp && ageDays > a.days) return null;
    return { kind: pick.kind, item: pick.ref, stamp: stamp || '', key: pick.ref.id + '|' + (stamp || '') };
  };

  /* -------------------------------------------------------------- markdown */
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  CG.esc = esc;
  const safeUrl = (u) => (/^(https?:|mailto:|tel:|#|\.{0,2}\/|[\w-]+\/|[\w-]+\.[a-z]{2,5}($|[/?#]))/i.test(u.trim()) && !/^\s*javascript:/i.test(u) ? u.trim() : '#');
  CG.safeUrl = safeUrl;
  function inline(s) {
    return esc(s)
      .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, t, u) => `<a href="${esc(safeUrl(u.replace(/&amp;/g, '&')))}" target="_blank" rel="noopener">${t}</a>`)
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>')
      .replace(/`([^`]+)`/g, '<code>$1</code>');
  }
  CG.md = function (text) {
    const blocks = String(text || '').replace(/\r/g, '').split(/\n{2,}/);
    return blocks.map((b) => {
      const lines = b.split('\n');
      if (lines.every((l) => /^\s*[-•*]\s+/.test(l))) return '<ul>' + lines.map((l) => '<li>' + inline(l.replace(/^\s*[-•*]\s+/, '')) + '</li>').join('') + '</ul>';
      if (/^#{1,3}\s/.test(b)) return '<h4>' + inline(b.replace(/^#{1,3}\s/, '')) + '</h4>';
      return b.trim() ? '<p>' + lines.map(inline).join('<br>') + '</p>' : '';
    }).join('');
  };
  CG.domain = function (u) {
    u = String(u || '');
    if (/^mailto:/i.test(u)) return u.slice(7).split('?')[0];
    if (/^tel:/i.test(u)) return u.slice(4);
    const m = /^https?:\/\/(?:www\.)?([^/?#]+)/i.exec(u);
    if (/\.pdf($|[?#])/i.test(u)) return m ? m[1] + ' · PDF' : 'PDF';   // a document, not a website
    return m ? m[1] : u.replace(/^\.?\//, '');
  };
  CG.isExternal = (u) => !/^(mailto:|tel:|#)/i.test(String(u || ''));
  CG.plain = (text) => String(text || '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/[*`#]/g, '').replace(/\s+/g, ' ').trim();

  /* ---------------------------------------------------------------- colour */
  CG.hex2rgb = function (h) {
    h = String(h || '#000').replace('#', '');
    if (h.length === 3) h = h.split('').map((c) => c + c).join('');
    const n = parseInt(h.slice(0, 6), 16) || 0;
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  CG.rgba = (h, a) => `rgba(${CG.hex2rgb(h).join(',')},${a})`;
  CG.lum = (h) => { const [r, g, b] = CG.hex2rgb(h).map((v) => v / 255); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  CG.mix = function (a, b, t) {
    const A = CG.hex2rgb(a), B = CG.hex2rgb(b);
    return '#' + A.map((v, i) => Math.round(v + (B[i] - v) * t).toString(16).padStart(2, '0')).join('');
  };

  /* apply theme as CSS variables + fonts (safe to call repeatedly) */
  CG.applyTheme = function (t, doc) {
    doc = doc || document;
    const r = doc.documentElement.style;
    const dark = t.mode !== 'light';
    const font = CG.FONTS[t.font] || CG.FONTS.editorial;
    const muted = CG.mix(t.text, t.bg, dark ? 0.42 : 0.38);
    const set = (k, v) => r.setProperty(k, v);
    set('--bg', t.bg); set('--bg2', t.bg2); set('--text', t.text); set('--muted', muted);
    set('--faint', CG.mix(t.text, t.bg, 0.7));
    set('--line', CG.rgba(t.text, dark ? 0.12 : 0.14));
    set('--line-strong', CG.rgba(t.text, dark ? 0.22 : 0.26));
    set('--panel', CG.rgba(t.bg2, dark ? 0.94 : 0.96));
    set('--panel-solid', t.bg2);
    set('--chip', CG.rgba(t.text, dark ? 0.07 : 0.06));
    set('--accent', t.accent); set('--accent-soft', CG.rgba(t.accent, 0.16));
    set('--on-accent', CG.lum(t.accent) > 0.55 ? '#0b0d10' : '#ffffff');
    set('--pin', t.pin);
    set('--font-display', font.display); set('--font-body', font.body);
    set('--display-weight', font.displayWeight || 400);
    set('--grain', t.grain); set('--vignette', t.vignette);
    set('--bg-dim', t.bgDim); set('--bg-blur', (t.bgBlur || 0) + 'px');
    set('--panel-dim', t.panelDim); set('--panel-blur', (t.panelBlur || 0) + 'px');
    set('--panel-bar', CG.rgba(t.bg2, 0.9));
    set('--pin-scale', t.pinSize || 1);
    doc.documentElement.dataset.mode = dark ? 'dark' : 'light';
    doc.documentElement.dataset.pulse = t.pinPulse ? 'on' : 'off';
    // fonts
    const href = 'https://fonts.googleapis.com/css2?' + [font.url, MONO_URL].filter(Boolean).join('&') + '&display=swap';
    let link = doc.getElementById('cg-fonts');
    if (!link) { link = doc.createElement('link'); link.id = 'cg-fonts'; link.rel = 'stylesheet'; doc.head.appendChild(link); }
    if (link.getAttribute('href') !== href) link.setAttribute('href', href);
  };

  CG.prefersReducedMotion = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
})();
