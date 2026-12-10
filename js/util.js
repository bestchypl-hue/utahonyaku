export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];

export const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
export const clone = (o) => JSON.parse(JSON.stringify(o));

// dp = จำนวนทศนิยมของวินาที (เช่น 2 → 0:13.80)
export function fmtTime(t, dp = 0) {
  if (t == null || isNaN(t)) return '--:--';
  t = Math.max(0, t);
  if (dp) {
    const f = 10 ** dp, c = Math.round(t * f) / f;
    return `${Math.floor(c / 60)}:${(c % 60).toFixed(dp).padStart(3 + dp, '0')}`;
  }
  t = Math.floor(t);
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
}
export function parseTime(s) {
  s = String(s ?? '').trim();
  if (!s) return null;
  const m = s.match(/^(\d+):(\d{1,2}(?:\.\d+)?)$/);
  if (m) return +m[1] * 60 + +m[2];
  const n = parseFloat(s);
  return isNaN(n) ? null : n;
}

export function ytId(url) {
  if (!url) return '';
  url = url.trim();
  if (/^[\w-]{11}$/.test(url)) return url;
  const m = url.match(/(?:v=|youtu\.be\/|shorts\/|embed\/|live\/)([\w-]{11})/);
  return m ? m[1] : '';
}
export const ytThumb = (id, q = 'hqdefault') => (id ? `https://i.ytimg.com/vi/${id}/${q}.jpg` : '');

export function debounce(fn, ms) {
  let t = null, args = null;
  const d = (...a) => { args = a; clearTimeout(t); t = setTimeout(run, ms); };
  const run = () => { t = null; const a = args; args = null; if (a) fn(...a); };
  d.flush = () => { if (t) { clearTimeout(t); run(); } };
  d.pending = () => !!t;
  return d;
}

export const hasJa = (s) => /[぀-ヿ㐀-鿿々〆ヵヶ]/.test(s);
export const isKanji = (c) => /[㐀-鿿々]/.test(c);
export const kanjiOf = (s) => [...new Set([...(s || '')].filter(isKanji))];

export function timeAgo(ts) {
  if (!ts) return '';
  const s = (Date.now() - ts) / 1000;
  if (s < 60) return 'たった今';
  if (s < 3600) return `${Math.floor(s / 60)} 分前`;
  if (s < 86400) return `${Math.floor(s / 3600)} 時間前`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)} 日前`;
  return new Date(ts).toLocaleDateString('ja-JP', { year: 'numeric', month: 'short', day: 'numeric' });
}

export function ls(key, def) {
  try { const v = localStorage.getItem('utayaku:' + key); return v == null ? def : JSON.parse(v); } catch { return def; }
}
export function lsSet(key, v) {
  try { localStorage.setItem('utayaku:' + key, JSON.stringify(v)); } catch {}
}

/* ── furigana / ruby ─────────────────────────────── */
// Jotoba format: "[抱|だ]きしめる", "[彼女|かの|じょ]を"
export function rubyFromFurigana(f, fallback = '') {
  if (!f) return esc(fallback);
  return f.replace(/\[([^\]|]+)\|([^\]]+)\]|([^[]+)/g, (m, k, r, plain) => {
    if (plain) return esc(plain);
    const parts = r.split('|');
    const chars = [...k];
    if (parts.length > 1 && parts.length === chars.length)
      return chars.map((c, i) => `<ruby>${esc(c)}<rt>${esc(parts[i])}</rt></ruby>`).join('');
    return `<ruby>${esc(k)}<rt>${esc(parts.join(''))}</rt></ruby>`;
  });
}

/* ── icons (lucide-style) ────────────────────────── */
const P = {
  plus: '<path d="M12 5v14M5 12h14"/>',
  play: '<path d="M7 4.5v15l12.5-7.5z" fill="currentColor" stroke-linejoin="round"/>',
  pause: '<rect x="6" y="4.5" width="4" height="15" rx="1" fill="currentColor"/><rect x="14" y="4.5" width="4" height="15" rx="1" fill="currentColor"/>',
  back: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>',
  fwd: '<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
  book: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>',
  grid: '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8z"/>',
  pen: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  trash: '<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/>',
  sliders: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  msg: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  repeat: '<path d="m17 1 4 4-4 4"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><path d="m7 23-4-4 4-4"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5"/><path d="M12 3v12"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>',
  note: '<path d="M9 17.5V5.8l11-2.3v11.7"/><path d="M9 9.6l11-2.3"/><circle cx="6.4" cy="17.6" r="2.6" fill="currentColor"/><circle cx="17.4" cy="15.3" r="2.6" fill="currentColor"/>',
  music: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
  sparkle: '<path d="M12 3l1.9 5.8L20 11l-6.1 2.2L12 19l-1.9-5.8L4 11l6.1-2.2z"/>',
  up: '<path d="m18 15-6-6-6 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  left: '<path d="M19 12H5M12 19l-7-7 7-7"/>',
  right: '<path d="m9 18 6-6-6-6"/>',
  bookmark: '<path d="m19 21-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/>',
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M8 13h8M8 17h5"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  ext: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  send: '<path d="M22 2 11 13"/><path d="m22 2-7 20-4-9-9-4z"/>',
  volume: '<path d="M11 5 6 9H2v6h4l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14"/>',
  follow: '<path d="M12 5v14"/><path d="m19 12-7 7-7-7"/>',
  rows: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 12h18"/>',
  cols: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M12 3v18"/>',
  copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  panel: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M15 3v18"/>',
  lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
};
export const icon = (n, cls = '') =>
  `<svg class="ico ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[n] || ''}</svg>`;

/* ── toast ───────────────────────────────────────── */
export function toast(msg, type = '') {
  let box = $('#toasts');
  if (!box) { box = document.createElement('div'); box.id = 'toasts'; document.body.appendChild(box); }
  const t = document.createElement('div');
  t.className = 'toast ' + type;
  t.innerHTML = msg;
  box.appendChild(t);
  requestAnimationFrame(() => t.classList.add('in'));
  setTimeout(() => { t.classList.remove('in'); setTimeout(() => t.remove(), 300); }, 2600);
}

/* ── modal ───────────────────────────────────────── */
export function openModal({ title = '', body = '', wide = false, onMount, onClose } = {}) {
  const wrap = document.createElement('div');
  wrap.className = 'modal-wrap';
  wrap.innerHTML = `<div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true">
      <div class="modal-head"><h3>${title}</h3><button class="icon-btn" data-close aria-label="閉じる">${icon('x')}</button></div>
      <div class="modal-body">${body}</div></div>`;
  document.body.appendChild(wrap);
  document.body.classList.add('no-scroll');
  requestAnimationFrame(() => wrap.classList.add('in'));
  const close = () => {
    wrap.classList.remove('in');
    document.body.classList.remove('no-scroll');
    setTimeout(() => wrap.remove(), 200);
    document.removeEventListener('keydown', onKey);
    onClose?.();
  };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  wrap.addEventListener('mousedown', (e) => { if (e.target === wrap) close(); });
  wrap.querySelector('[data-close]').addEventListener('click', close);
  const api = { el: wrap.querySelector('.modal'), close };
  onMount?.(api);
  return api;
}

export function confirmDialog(message, { ok = 'OK', danger = false, title = '確認' } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const m = openModal({
      title,
      body: `<p class="confirm-msg">${message}</p>
        <div class="modal-actions"><button class="btn ghost" data-no>キャンセル</button>
        <button class="btn ${danger ? 'danger' : 'primary'}" data-yes>${ok}</button></div>`,
      onClose: () => { if (!done) resolve(false); },
    });
    m.el.querySelector('[data-no]').onclick = () => { done = true; resolve(false); m.close(); };
    m.el.querySelector('[data-yes]').onclick = () => { done = true; resolve(true); m.close(); };
    m.el.querySelector('[data-yes]').focus();
  });
}

/* ── floating positioning ────────────────────────── */
export function placeNear(el, rect, gap = 8) {
  const w = el.offsetWidth, h = el.offsetHeight;
  const vw = window.innerWidth, vh = window.innerHeight;
  let top = rect.top - h - gap;
  let below = false;
  if (top < 8) { top = rect.bottom + gap; below = true; }
  if (top + h > vh - 8) top = Math.max(8, vh - h - 8);
  let left = rect.left + (rect.width || 0) / 2 - w / 2;
  left = Math.max(8, Math.min(left, vw - w - 8));
  el.style.top = top + 'px';
  el.style.left = left + 'px';
  el.classList.toggle('below', below);
}

export function download(filename, text) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
