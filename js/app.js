import { createStore } from './store.js';
import { OWNER_UID } from './config.js';
import * as dict from './dict.js';
import { Player } from './player.js';
import { parseFuri, plainOf, hasFuri, stripMarkup, renderJP } from './lyrics.js';
import {
  $, $$, esc, uid, clone, fmtTime, parseTime, ytId, ytThumb, debounce, hasJa, isKanji, kanjiOf,
  timeAgo, ls, lsSet, rubyFromFurigana, icon, toast, openModal, confirmDialog, placeNear, download,
} from './util.js';

/* ═══════════════ state ═══════════════ */
const S = {
  store: null, user: null, songs: [], loaded: false, route: { name: 'home' },
  // song page
  songId: null, mode: null, draft: null, comments: [], unsubC: null, player: null,
  activeSid: null, loop: false, loopSid: null, follow: ls('follow', true), layout: ls('layout', 'inter'),
  furi: ls('furi', true), jpEdit: new Set(), sync: null, lineKey: null, selCtx: null,
  openCmts: new Set(), panelOpen: false, panelTab: 'search', lk: null, savedView: null,
  // home
  filter: 'all', q: '',
  // vocab
  vq: '', vsong: '',
};
const app = $('#app');
const canEdit = () => !!S.store?.isOwner;
const cur = () => (S.mode === 'edit' && S.draft ? S.draft : S.songs.find((s) => s.id === S.songId));

/* ═══════════════ model helpers ═══════════════ */
// คำแปลเก็บทีละบรรทัดคู่กับบรรทัดญี่ปุ่น — บรรทัดที่เป็น "↑" = ต่อจากบรรทัดบน (ใช้คำแปลเดียวกัน)
const JOIN = '↑';
const hasThText = (th) => !!(th || '').split('\n').some((l) => l.trim() && l.trim() !== JOIN);
const thOf = (v) => (v && v.trim() !== JOIN ? v : '');
function lineGroups(jp, th) {
  const out = []; let g = null;
  jp.forEach((l, i) => {
    if (!l.trim()) { g = null; out.push({ gap: true }); return; }
    if (g && (th[i] || '').trim() === JOIN) g.lines.push(i);
    else { g = { start: i, lines: [i] }; out.push(g); }
  });
  return out;
}
export const secStatus = (s) => (s.done ? 'done' : hasThText(s.th) ? 'draft' : 'todo');
function progress(song) {
  const secs = song?.sections || [];
  let done = 0, draft = 0;
  for (const s of secs) { const st = secStatus(s); if (st === 'done') done++; else if (st === 'draft') draft++; }
  const total = secs.length;
  return { total, done, draft, todo: total - done - draft, pct: total ? Math.round(((done + draft * 0.5) / total) * 100) : 0 };
}
function songState(song) {
  const p = progress(song);
  if (p.total && p.done === p.total) return 'done';
  if (p.done + p.draft > 0) return 'progress';
  return 'new';
}
const STATE_TH = { done: '翻訳完了', progress: '翻訳中', new: '未着手' };
const newSection = (label = '', jp = '') => ({ id: uid(), label, jp, th: '', time: null, done: false, note: '' });

function splitLyrics(text) {
  const blocks = String(text || '').replace(/\r\n?/g, '\n').split(/\n\s*\n+/).map((b) => b.trim()).filter(Boolean);
  return blocks.map((b, i) => {
    const lines = b.split('\n');
    const m = lines[0].trim().match(/^[\[【(（](.{1,24})[\]】)）]$/);
    if (m && lines.length > 1) return newSection(m[1].trim(), lines.slice(1).join('\n'));
    return newSection(`パート ${i + 1}`, b);
  });
}
const progBar = (p) =>
  `<div class="progress" title="完了 ${p.done} · 下書き ${p.draft} · 未翻訳 ${p.todo}"><i class="done" style="width:${p.total ? (p.done / p.total) * 100 : 0}%"></i><i class="draft" style="width:${p.total ? (p.draft / p.total) * 100 : 0}%"></i></div>`;
const avatar = (u, cls = '') =>
  `<span class="avatar ${cls}">${u?.photo ? `<img src="${esc(u.photo)}" alt="" referrerpolicy="no-referrer">` : esc((u?.name || '?').slice(0, 1))}</span>`;
const coverOf = (s) => ytThumb(s.youtubeId, 'hqdefault');
const allVocab = () => S.songs.flatMap((s) => (s.id === S.draft?.id ? S.draft : s).vocab?.map((v) => ({ ...v, songId: s.id, songTitle: s.title })) || []);

/* ═══════════════ boot ═══════════════ */
async function boot() {
  S.store = await createStore();
  S.store.onAuth((u) => {
    S.user = u;
    renderTop();
    if (S.route.name === 'song') syncSong(true); else renderPage();
  });
  // ฐานข้อมูลตอบไม่ได้ → บอกสาเหตุแทนการหมุนค้าง
  const dbHelp = (msg) => { S.dbMsg = msg; renderTop(); };
  window.addEventListener('utayaku:dberr', (e) => {
    const code = e.detail?.code || '';
    dbHelp(code === 'permission-denied'
      ? 'データを読み込めません — Firebase Console → Firestore → Rules に firestore.rules を貼り付けて Publish してください'
      : `接続に失敗しました (${esc(code || e.detail?.message || 'unknown')})`);
  });
  if (S.store.mode === 'firebase') setTimeout(() => {
    if (!S.loaded) dbHelp('Firestore に接続できません — Firestore Database を作成済みか確認し（Databases &amp; Storage → Firestore → Create database）、ページを再読み込みしてください');
  }, 8000);
  S.store.watchSongs((list) => {
    S.songs = list.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    S.loaded = true;
    if (S.dbMsg && list.length) { S.dbMsg = null; renderTop(); }
    if (S.route.name === 'song') syncSong(); else renderPage();
  });
  window.addEventListener('hashchange', route);
  bindGlobal();
  route();
}

function parseHash() {
  const p = location.hash.replace(/^#\/?/, '').split('/');
  if (p[0] === 'song' && p[1]) return { name: 'song', id: decodeURIComponent(p[1]), edit: p[2] === 'edit' };
  if (p[0] === 'vocab') return { name: 'vocab' };
  return { name: 'home' };
}
function route() {
  const prev = S.route;
  const r = parseHash();
  S.route = r;
  $$('.modal-wrap [data-close]').forEach((b) => b.click());
  $('.menu')?.remove();
  if (prev.name === 'song' && (r.name !== 'song' || r.id !== prev.id)) leaveSong();
  if (r.name !== prev.name || r.id !== prev.id) window.scrollTo(0, 0);
  renderTop();
  if (r.name === 'song') syncSong(); else renderPage();
}
function renderPage() {
  if (S.route.name === 'vocab') renderVocabPage();
  else renderHome();
}

/* ═══════════════ top bar ═══════════════ */
function renderTop() {
  const r = S.route.name;
  const u = S.user;
  const local = S.store?.mode === 'local';
  $('#topbar').innerHTML = `
    <a class="brand" href="#/"><span class="brand-mark">${icon('note')}</span><span class="brand-text"><b>カシヤク</b><small>歌詞訳ノート</small></span></a>
    <nav class="nav-links">
      <a href="#/" class="${r === 'home' ? 'on' : ''}">${icon('grid')}<span class="lbl">ダッシュボード</span></a>
      <a href="#/vocab" class="${r === 'vocab' ? 'on' : ''}">${icon('book')}<span class="lbl">単語帳</span></a>
    </nav>
    <div class="nav-right">
      <button class="icon-btn" data-act="theme" title="テーマ切替">${icon(isDark() ? 'sun' : 'moon')}</button>
      ${u ? `<button class="user-btn" data-act="usermenu" aria-label="ユーザーメニュー">${avatar(u)}${canEdit() ? '<span class="owner-dot" title="オーナー"></span>' : ''}</button>`
          : `<button class="btn sm" data-act="signin">${icon('user')} ${local ? 'オーナーに戻る' : 'ログイン'}</button>`}
    </div>`;
  $('#banner').innerHTML = (S.dbMsg ? `<div class="banner"><b>データベース</b> ${S.dbMsg}</div>` : '') + (local
    ? `<div class="banner"><b>お試しモード</b> データはこのブラウザにのみ保存されます — 公開するには README に沿って Firebase を設定してください ${!u ? '· <span>ゲストとして表示中</span>' : ''}</div>`
    : (u && !OWNER_UID ? `<div class="banner"><b>設定が未完了</b> config.js に OWNER_UID が未設定です — プロフィール画像から UID をコピーしてください</div>` : ''));
}
const isDark = () => {
  const t = document.documentElement.dataset.theme;
  return t ? t === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
};
function toggleTheme() {
  const next = isDark() ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  lsSet('theme', next);
  renderTop();
}
function userMenu(btn) {
  const old = $('.menu'); if (old) { old.remove(); return; }
  const u = S.user, local = S.store.mode === 'local';
  const m = document.createElement('div');
  m.className = 'menu';
  m.innerHTML = `
    <div class="menu-head">${avatar(u)}<div><b>${esc(u.name)}</b><span>${canEdit() ? 'オーナー · 編集可' : 'ゲスト · コメント可'}</span></div></div>
    ${!local && !canEdit() ? `<div class="uid-box">あなたがサイトのオーナーなら、この UID を <b>config.js</b> と <b>firestore.rules</b> に設定してください<code>${esc(u.uid)}</code><button class="btn sm" data-act="copyuid">${icon('copy')} UID をコピー</button></div>` : ''}
    ${canEdit() ? `<button data-act="newsong">${icon('plus')} 新しい曲を追加</button>
      <button data-act="export">${icon('download')} バックアップ (JSON)</button>
      <button data-act="import">${icon('upload')} インポート (JSON)</button>
      ${!local && localSongs().length ? `<button data-act="import-local">${icon('upload')} お試しモードの曲を移行 (${localSongs().length})</button>` : ''}` : ''}
    <button data-act="signout">${icon(local ? 'eye' : 'logout')} ${local ? 'ゲストとして表示' : 'ログアウト'}</button>`;
  btn.parentElement.appendChild(m);
  setTimeout(() => document.addEventListener('mousedown', function off(e) {
    if (!m.contains(e.target) && !btn.contains(e.target)) { m.remove(); document.removeEventListener('mousedown', off); }
  }), 0);
}
async function signIn() {
  try { await S.store.signIn(); } catch (e) { console.error(e); toast('ログインに失敗しました', 'err'); }
}

/* ═══════════════ HOME / DASHBOARD ═══════════════ */
function greet() {
  const h = new Date().getHours();
  return h < 11 ? 'おはよう' : h < 18 ? 'こんにちは' : 'こんばんは';
}
function renderHome() {
  if (!S.loaded) { app.innerHTML = `<div class="boot"><div class="boot-mark">${icon('note')}</div></div>`; return; }
  const songs = S.songs;
  const owner = canEdit();
  const prs = songs.map(progress);
  const totalSec = prs.reduce((a, p) => a + p.total, 0);
  const doneSec = prs.reduce((a, p) => a + p.done, 0);
  const draftSec = prs.reduce((a, p) => a + p.draft, 0);
  const overall = totalSec ? Math.round(((doneSec + draftSec * 0.5) / totalSec) * 100) : 0;
  const nDone = songs.filter((s) => songState(s) === 'done').length;
  const nProg = songs.filter((s) => songState(s) === 'progress').length;
  const vocab = allVocab();
  const cont = songs.find((s) => songState(s) !== 'done');
  const recent = [...vocab].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).slice(0, 8);
  const C = 2 * Math.PI * 40;

  let list = songs.filter((s) => S.filter === 'all' || songState(s) === S.filter);
  if (S.q) {
    const q = S.q.toLowerCase();
    list = list.filter((s) => [s.title, s.titleTh, s.artist].some((x) => (x || '').toLowerCase().includes(q)));
  }

  app.innerHTML = `<div class="page">
    <section class="home-hero">
      <div>
        <p class="eyebrow">歌詞訳ノート · Japanese → Thai</p>
        <h1>${owner ? greet() : '翻訳コレクション'}<span>${owner ? '今日はどの曲を訳そう？' : '日本の歌をタイ語に'}</span></h1>
        <p class="lead">${songs.length ? `コレクション ${songs.length} 曲 · 保存した単語 ${vocab.length} 語` : 'まだ曲がありません'}</p>
      </div>
      ${owner ? `<button class="btn primary" data-act="newsong">${icon('plus')} 新しい曲を追加</button>` : ''}
    </section>

    <section class="stats">
      <div class="card stat ring-card">
        <div class="ring"><svg viewBox="0 0 100 100"><circle class="trk" cx="50" cy="50" r="40"/><circle class="val" cx="50" cy="50" r="40" stroke-dasharray="${C}" stroke-dashoffset="${C}" data-off="${C * (1 - overall / 100)}"/></svg><em>${overall}%</em></div>
        <div><b style="font-size:20px">全体の進捗</b><br><span>翻訳済み ${doneSec + draftSec}/${totalSec} パート · 完了 ${doneSec}</span></div>
      </div>
      ${statCard('music', 'violet', songs.length, '全曲')}
      ${statCard('check', 'peri', nDone, '翻訳完了')}
      ${statCard('pen', 'lilac', nProg, '翻訳中')}
      ${statCard('book', 'deep', vocab.length, '保存した単語')}
    </section>

    <section class="dash-row">
      ${cont ? continueCard(cont) : `<div class="card continue" style="cursor:default"><div class="ct-meta"><p class="eyebrow">${icon('sparkle')} はじめに</p><h3 style="font-family:var(--f-head);font-weight:500">${!songs.length ? (owner ? '最初の曲を追加しましょう' : 'まだ翻訳がありません') : 'すべての曲が翻訳済みです'}</h3><p>${!songs.length ? (owner ? 'YouTube リンクと歌詞を貼るだけで、自動でパートに分けます' : '翻訳中です。また見に来てください') : (owner ? '新しい曲を追加しましょう' : '下の曲を開いて読んでみてください')}</p></div></div>`}
      <div class="card recent-words">
        <p class="block-title">${icon('bookmark')} 最近の単語</p>
        ${recent.length ? `<div class="word-chips">${recent.map((v) => `<a class="wchip" href="#/song/${v.songId}"><b>${esc(v.word)}</b><span>${esc(v.meaningTh || v.senses?.[0]?.glosses?.[0] || '')}</span></a>`).join('')}</div>`
          : `<div class="empty-mini">歌詞の単語を選択して検索・保存できます</div>`}
      </div>
    </section>

    <section>
      <div class="lib-head">
        <h2>コレクション <span class="chip">${songs.length}</span></h2>
        <div class="lib-tools">
          <div class="seg" role="tablist">
            ${[['all', 'すべて'], ['progress', '翻訳中'], ['done', '完了'], ['new', '未着手']].map(([k, l]) => `<button class="${S.filter === k ? 'on' : ''}" data-filter="${k}">${l}</button>`).join('')}
          </div>
          <label class="search-box">${icon('search')}<input class="input" id="home-q" placeholder="曲名・アーティストで検索" value="${esc(S.q)}"></label>
        </div>
      </div>
      ${songs.length === 0 ? emptyHome(owner) : list.length ? `<div class="song-grid">${list.map(songCard).join('')}</div>` : `<div class="empty"><h3>該当する曲が見つかりません</h3></div>`}
    </section>
  </div>`;

  requestAnimationFrame(() => $$('.ring .val').forEach((c) => (c.style.strokeDashoffset = c.dataset.off)));
  const qi = $('#home-q');
  qi?.addEventListener('input', debounce(() => {
    S.q = qi.value; const pos = qi.selectionStart; renderHome();
    const n = $('#home-q'); n.focus(); n.setSelectionRange(pos, pos);
  }, 200));
}
const statCard = (ic, tone, n, label) =>
  `<div class="card stat"><div class="stat-ico" style="background:var(--${tone}-soft);color:var(--${tone})">${icon(ic)}</div><b>${n}</b><span>${label}</span></div>`;
function continueCard(s) {
  const p = progress(s);
  return `<a class="card continue" href="#/song/${s.id}${canEdit() ? '/edit' : ''}">
    ${s.youtubeId ? `<img src="${coverOf(s)}" alt="">` : ''}
    <div class="ct-meta"><p class="eyebrow">${canEdit() ? '前回の続きから' : '最近の更新'}</p>
      <h3>${esc(s.title)}</h3><p>${esc(s.artist || '')} · 更新 ${timeAgo(s.updatedAt)}</p>
      ${progBar(p)}<div class="sc-foot"><span><b>${p.pct}%</b> · ${p.done + p.draft}/${p.total} パート</span></div></div>
    <span class="btn sm primary go">${icon(canEdit() ? 'pen' : 'eye')} ${canEdit() ? '続きを訳す' : '読む'}</span></a>`;
}
function songCard(s, i) {
  const p = progress(s), st = songState(s);
  return `<a class="card song-card" href="#/song/${s.id}" style="animation-delay:${Math.min(i, 12) * 0.03}s">
    <div class="sc-cover">${s.youtubeId ? `<img src="${coverOf(s)}" alt="" loading="lazy">` : `<div class="noimg">${icon('note')}</div>`}
      <span class="status-pill st-${st}">${STATE_TH[st]}</span></div>
    <div class="sc-body"><div class="sc-title">${esc(s.title)}</div>
      <div class="sc-sub">${esc([s.artist, s.titleTh].filter(Boolean).join(' · ') || '—')}</div>
      ${progBar(p)}
      <div class="sc-foot"><span><b>${p.pct}%</b> · ${p.total} パート</span><span>${icon('book', '')} ${(s.vocab || []).length} 語</span></div>
    </div></a>`;
}
function emptyHome(owner) {
  return `<div class="empty"><div class="big">${icon('note')}</div><h3>${owner ? 'コレクションを始めましょう' : 'まだ曲がありません'}</h3>
    <p>${owner ? '曲を追加して YouTube リンクと歌詞を入れ、パートごとに少しずつ訳していきましょう' : 'まだ曲が追加されていません。また後で見に来てください'}</p>
    ${owner ? `<button class="btn primary" data-act="newsong">${icon('plus')} 新しい曲を追加</button>` : ''}</div>`;
}

/* ═══════════════ new / edit song info ═══════════════ */
function songInfoModal(song = null) {
  const isNew = !song;
  const s = song || { title: '', titleTh: '', artist: '', youtubeId: '' };
  openModal({
    title: isNew ? '新しい曲を追加' : '曲の情報を編集',
    wide: isNew,
    body: `<form id="song-form">
      <div class="row2">
        <label class="field"><span>曲名（日本語）*</span><input class="input jp" name="title" required value="${esc(s.title)}" placeholder="例: 夜に駆ける"></label>
        <label class="field"><span>タイ語タイトル / ローマ字</span><input class="input" name="titleTh" value="${esc(s.titleTh)}" placeholder="例: Yoru ni Kakeru · วิ่งเข้าหาราตรี"></label>
      </div>
      <div class="row2">
        <label class="field"><span>アーティスト</span><input class="input" name="artist" value="${esc(s.artist)}"></label>
        <label class="field"><span>YouTube リンク</span><input class="input" name="yt" value="${s.youtubeId ? 'https://youtu.be/' + s.youtubeId : ''}" placeholder="https://www.youtube.com/watch?v=..."></label>
      </div>
      <div id="yt-prev"></div>
      ${isNew ? `<label class="field"><span>歌詞（曲全体を貼り付けOK）</span>
        <textarea class="textarea jp" name="lyrics" rows="9" placeholder="パートの間に空行を入れると自動で分割します&#10;各パートの1行目に [Chorus] や 【サビ】 と書くと見出しになります"></textarea>
        <small class="split-preview" id="split-prev">あとで翻訳ページで入力してもOK</small></label>` : ''}
      <div class="modal-actions"><button type="button" class="btn ghost" data-close-modal>キャンセル</button>
        <button class="btn primary" type="submit">${icon(isNew ? 'sparkle' : 'check')} ${isNew ? '作成して翻訳開始' : '保存'}</button></div>
    </form>`,
    onMount: ({ el, close }) => {
      const f = $('#song-form', el);
      el.querySelector('[data-close-modal]').onclick = close;
      const upd = () => {
        const id = ytId(f.yt.value);
        $('#yt-prev', el).innerHTML = id ? `<div class="yt-preview"><img src="${ytThumb(id, 'mqdefault')}" alt="">${icon('check')} 動画が見つかりました</div>`
          : f.yt.value.trim() ? `<div class="yt-preview">リンクが正しくありません。YouTube のアドレスバーからコピーしてください</div>` : '';
      };
      f.yt.addEventListener('input', upd); upd();
      f.lyrics?.addEventListener('input', () => {
        const n = splitLyrics(f.lyrics.value).length;
        $('#split-prev', el).textContent = n ? `${n} パートに分割されます` : 'あとで翻訳ページで入力してもOK';
      });
      setTimeout(() => f.title.focus(), 50);
      f.onsubmit = async (e) => {
        e.preventDefault();
        const now = Date.now();
        const data = { title: f.title.value.trim(), titleTh: f.titleTh.value.trim(), artist: f.artist.value.trim(), youtubeId: ytId(f.yt.value) };
        if (!data.title) return;
        if (isNew) {
          const sections = splitLyrics(f.lyrics.value);
          const doc = { id: uid(), ...data, sections: sections.length ? sections : [newSection('パート 1')], vocab: [], createdAt: now, updatedAt: now };
          await S.store.saveSong(doc);
          close();
          location.hash = `#/song/${doc.id}/edit`;
          toast('曲を作成しました。翻訳を始めましょう ✨', 'ok');
        } else {
          const vidChanged = data.youtubeId !== cur().youtubeId;
          await mutateSong((x) => Object.assign(x, data));
          close();
          if (vidChanged) mountPlayer();
          renderHero();
          toast('保存しました', 'ok');
        }
      };
    },
  });
}

/* ═══════════════ SONG PAGE ═══════════════ */
function leaveSong() {
  saveNow.flush();
  S.player?.destroy(); S.player = null;
  S.unsubC?.(); S.unsubC = null; S.comments = [];
  S.songId = null; S.mode = null; S.draft = null; S.activeSid = null; S.loop = false; S.loopSid = null; S.sync = null; S.lineKey = null;
  S.openCmts.clear(); S.lk = null; S.savedView = null; S.panelOpen = false;
  hideTip(); hideSelPop();
}

function syncSong(authChanged = false) {
  const r = S.route;
  if (!S.loaded) { app.innerHTML = `<div class="boot"><div class="boot-mark">${icon('note')}</div></div>`; return; }
  const song = S.songs.find((s) => s.id === r.id);
  if (!song && !(S.draft && S.draft.id === r.id)) {
    leaveSong();
    app.innerHTML = `<div class="page"><div class="empty"><div class="big">？</div><h3>曲が見つかりません</h3><p>削除された可能性があります</p><a class="btn" href="#/">${icon('left')} ダッシュボードへ戻る</a></div></div>`;
    return;
  }
  const mode = r.edit && canEdit() ? 'edit' : 'read';
  const shellOk = S.songId === r.id && $('#song-shell');
  if (!shellOk) { S.songId = r.id; S.mode = null; buildShell(); }
  if (mode !== S.mode) {
    if (S.mode === 'edit') saveNow.flush();
    S.mode = mode; S.sync = null;
    S.draft = mode === 'edit' ? clone(song) : null;
    renderMain();
  } else if (mode === 'read') {
    renderMain(true);
  }
  renderHero();
  renderSecNav();
  if (authChanged || !shellOk) renderPanel();
  else if (S.panelTab === 'saved') renderPanel();
}

function buildShell() {
  const docked = window.innerWidth >= 1280 && ls('dock', true);
  S.panelOpen = docked;
  app.innerHTML = `
    <div id="song-hero"></div>
    <div id="song-shell" class="song-layout ${docked ? 'panel-docked' : ''}">
      <aside class="side-left">
        <div class="card player-card">
          <div class="player-frame" id="player-frame"></div>
          <div class="pctrl">
            <button class="icon-btn" data-act="p-back" title="5秒戻る (Alt+J)">${icon('back')}</button>
            <button class="icon-btn play" data-act="p-toggle" title="再生/一時停止 (Alt+K)" id="p-play">${icon('play')}</button>
            <button class="icon-btn" data-act="p-fwd" title="5秒進む (Alt+L)">${icon('fwd')}</button>
            <span class="time" id="p-time">0:00</span>
            <button class="icon-btn sm" data-act="p-loop" id="p-loop" title="現在のパートをリピート">${icon('repeat')}</button>
            <select id="p-rate" title="再生速度"><option value="0.5">0.5×</option><option value="0.75">0.75×</option><option value="1" selected>1×</option><option value="1.25">1.25×</option></select>
          </div>
        </div>
        <nav class="card sec-nav" id="sec-nav"></nav>
      </aside>
      <main id="song-main"></main>
      <aside class="card side-right ${docked ? 'open' : ''}" id="panel"></aside>
    </div>
    <div class="panel-scrim" id="panel-scrim"></div>
    <button class="panel-fab" data-act="panel-open" ${docked ? 'hidden' : ''}>${icon('book')} 辞書</button>`;
  mountPlayer();
  S.unsubC?.();
  S.unsubC = S.store.watchComments(S.songId, (list) => {
    S.comments = list.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    if (S.mode === 'read') { $$('.sec-card').forEach((el) => renderComments(el.dataset.sid)); }
    else $$('.cmt-count').forEach((el) => { const n = S.comments.filter((c) => c.sectionId === el.dataset.sid).length; el.innerHTML = `${icon('msg')} ${n}`; el.hidden = !n; });
  });
}

function mountPlayer() {
  S.player?.destroy(); S.player = null;
  const frame = $('#player-frame');
  if (!frame) return;
  const song = cur();
  if (!song?.youtubeId) {
    frame.innerHTML = `<div class="no-video"><div>${icon('music')}YouTube リンクがありません${canEdit() ? `<br><button class="btn sm" style="margin-top:8px" data-act="songinfo">${icon('link')} リンクを追加</button>` : ''}</div></div>`;
    return;
  }
  frame.innerHTML = '<div id="yt"></div>';
  S.player = new Player($('#yt'), song.youtubeId, { onTime, onState: (p) => { const b = $('#p-play'); if (b) b.innerHTML = icon(p.playing ? 'pause' : 'play'); } });
}

function onTime(t) {
  const te = $('#p-time'); if (te) { const v = fmtTime(t, 2); if (te.textContent !== v) te.textContent = v; }
  const song = cur(); if (!song) return;
  const secs = song.sections;
  let active = null;
  for (const s of secs) if (s.time != null && s.time <= t + 0.02 && (!active || s.time >= active.time)) active = s;
  // loop
  if (S.loop && S.loopSid) {
    const i = secs.findIndex((s) => s.id === S.loopSid);
    const ls_ = secs[i];
    if (ls_?.time != null) {
      const next = secs.slice(i + 1).find((s) => s.time != null && s.time > ls_.time);
      const end = next ? next.time : S.player.duration;
      if (end && t >= end - 0.15) S.player.seek(ls_.time);
      if (t < ls_.time - 1) S.player.seek(ls_.time);
    }
  }
  const sid = active?.id || null;
  if (sid !== S.activeSid) {
    S.activeSid = sid;
    $$('.sec-card, .sec-edit, .sn-item').forEach((el) => el.classList.toggle('is-active', el.dataset.sid === sid));
    $$('.sn-item').forEach((el) => el.classList.toggle('active', el.dataset.sid === sid));
    if (sid && S.mode === 'read' && S.follow && S.player?.playing && !hasLineTimes(active)) {
      document.getElementById('sec-' + sid)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }
  karaoke(t, active, secs);
}

/* ─── karaoke: ไฮไลต์ทีละบรรทัด ─── */
const hasLineTimes = (sec) => !!sec?.lineTimes?.some((x) => x != null);
const lineTime = (sec, i) => sec.lineTimes?.[i] ?? null;
const nonEmptyIdx = (sec) => (sec.jp || '').split('\n').map((l, i) => (l.trim() ? i : -1)).filter((i) => i >= 0);
function setLineTime(sec, i, t) {
  sec.lineTimes ||= [];
  while (sec.lineTimes.length <= i) sec.lineTimes.push(null);
  sec.lineTimes[i] = t;
  if (t != null && nonEmptyIdx(sec)[0] === i) sec.time = t;
}
function karaoke(t, active, secs) {
  let li = null;
  if (hasLineTimes(active)) {
    const lt = active.lineTimes;
    let best = -1;
    lt.forEach((x, i) => { if (x != null && x <= t + 0.02 && (best < 0 || x >= lt[best])) best = i; });
    if (best >= 0) li = best;
  }
  const key = li != null ? active.id + ':' + li : null;
  if (key !== S.lineKey) {
    S.lineKey = key;
    S.kara = null;
    $$('.line .k.on, .line .k.cur').forEach((el) => { el.classList.remove('on', 'cur'); el.style.backgroundPosition = ''; });
    $$('.line.is-now').forEach((el) => el.classList.remove('is-now'));
    $$('.sec-card.karaoke').forEach((el) => el.classList.remove('karaoke'));
    $$('.gutter .now').forEach((el) => el.classList.remove('now'));
    if (key) {
      const card = document.getElementById('sec-' + active.id);
      const lineEl = card?.querySelector(`.line[data-li="${li}"]`);
      card?.classList.add('karaoke');
      lineEl?.classList.add('is-now');
      card?.querySelector(`.gutter [data-li="${li}"]`)?.classList.add('now');
      if (lineEl && S.mode === 'read' && S.follow && S.player?.playing) lineEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }
  if (!key) return;
  // เติมสีไล่จากซ้ายไปขวาตามเวลาของบรรทัด
  const lt = active.lineTimes, start = lt[li];
  let end = null;
  for (let j = li + 1; j < lt.length; j++) if (lt[j] != null && lt[j] > start) { end = lt[j]; break; }
  if (end == null) { const nx = secs.slice(secs.indexOf(active) + 1).find((s) => s.time != null && s.time > start); end = nx ? nx.time : start + 6; }
  end = Math.min(end, start + 12);
  const p = Math.max(0, Math.min(1, (t - start) / Math.max(0.5, end - start - 0.3)));
  const j = document.querySelector(`#sec-${active.id} .line[data-li="${li}"] .jp`);
  if (!j) return;
  if (S.kara?.root !== j) S.kara = karaMap(j);
  paintKara(p);
}

// สีไล่ตามจำนวนเสียง: แต่ละหน่วย (.k) ได้เวลาตามน้ำหนักโมระของมัน ไม่ใช่ตามความกว้างตัวอักษร
function karaMap(root) {
  const els = [...root.querySelectorAll('.k')];
  if (!els.length) return null;
  let w = els.map((el) => +el.dataset.w || 0);
  if (!w.some((x) => x > 0)) w = els.map(() => 1);
  const cum = [];
  let total = 0;
  for (const x of w) { cum.push(total); total += x; }
  return { root, els, w, cum, total, idx: -1 };
}
function paintKara(p) {
  const k = S.kara; if (!k) return;
  const W = p * k.total;
  let idx = k.cum.findIndex((c, i) => W < c + k.w[i]);
  if (idx < 0) idx = k.els.length;
  if (idx !== k.idx) {
    k.els.forEach((el, i) => {
      el.classList.toggle('on', i < idx);
      el.classList.toggle('cur', i === idx);
      if (i !== idx) el.style.backgroundPosition = '';
    });
    k.idx = idx;
  }
  const el = k.els[idx];
  if (el) el.style.backgroundPosition = `${(100 - ((W - k.cum[idx]) / k.w[idx]) * 100).toFixed(1)}% 0`;
}

function renderHero() {
  const s = cur(); if (!s) return;
  const p = progress(s), owner = canEdit();
  const el = $('#song-hero'); if (!el) return;
  const statsHTML = `${progBar(p)}<span class="chip accent">${p.pct}%</span>
            <span class="chip">${p.total} パート</span><span class="chip ok">${icon('check')} ${p.done} 完了</span>
            <span class="chip gold">${icon('book')} ${(s.vocab || []).length} 単語</span>`;
  const key = JSON.stringify([s.id, s.youtubeId, s.title, s.titleTh, s.artist, owner, S.mode]);
  if (el.dataset.key === key) { $('.hero-stats', el).innerHTML = statsHTML; return; }
  el.dataset.key = key;
  el.innerHTML = `<header class="song-hero">
    ${s.youtubeId ? `<div class="hero-bg" style="background-image:url(${coverOf(s)})"></div>` : ''}
    <div class="hero-inner">
      <a class="back" href="#/">${icon('left')} ダッシュボード</a>
      <div class="hero-row">
        ${s.youtubeId ? `<img class="hero-cover" src="${ytThumb(s.youtubeId, 'hqdefault')}" alt="" style="object-position:center">` : `<div class="hero-cover noimg">${icon('note')}</div>`}
        <div class="hero-meta">
          <div class="eyebrow">${esc(s.artist || 'Unknown artist')}</div>
          <h1>${esc(s.title)}</h1>
          ${s.titleTh ? `<div class="sub">${esc(s.titleTh)}</div>` : ''}
          <div class="hero-stats">${statsHTML}</div>
        </div>
        <div class="hero-actions">
          ${owner ? `<div class="seg"><button class="${S.mode === 'read' ? 'on' : ''}" data-act="mode-read">${icon('eye')} 読む</button><button class="${S.mode === 'edit' ? 'on' : ''}" data-act="mode-edit">${icon('pen')} 翻訳</button></div>
            <button class="icon-btn" data-act="songinfo" title="曲の情報を編集">${icon('sliders')}</button>
            <button class="icon-btn" data-act="delsong" title="曲を削除">${icon('trash')}</button>` : ''}
          <button class="btn sm" data-act="share">${icon('link')} リンクをコピー</button>
        </div>
      </div>
    </div></header>`;
}

function renderSecNav() {
  const s = cur(); const el = $('#sec-nav'); if (!s || !el) return;
  el.innerHTML = `<h4><span>パート</span><span>${progress(s).pct}%</span></h4>` +
    s.sections.map((x) => `<button class="sn-item ${x.id === S.activeSid ? 'active' : ''}" data-sid="${x.id}" data-act="goto">
      <span class="dot ${secStatus(x)}"></span><span class="lbl">${esc(x.label || '無題のパート')}</span><span class="t">${x.time != null ? fmtTime(x.time, 2) : ''}</span></button>`).join('');
}

function renderMain(keepScroll = false) {
  const main = $('#song-main'); if (!main) return;
  S.lineKey = null;
  if (S.mode === 'edit') (S.sync ? renderSync(main) : renderEdit(main)); else renderRead(main);
}

/* ─── read mode ─── */
function renderRead(main) {
  const s = cur();
  const vocab = s.vocab || [];
  const L = S.layout;
  main.innerHTML = `
    <div class="read-toolbar">
      <div class="seg">
        <button class="${L === 'inter' ? 'on' : ''}" data-layout="inter" title="日本語の下にタイ語">${icon('rows')} 対訳</button>
        <button class="${L === 'side' ? 'on' : ''}" data-layout="side" title="2列表示">${icon('cols')} 左右</button>
        <button class="${L === 'jp-only' ? 'on' : ''}" data-layout="jp-only">日本語</button>
        <button class="${L === 'th-only' ? 'on' : ''}" data-layout="th-only">タイ語</button>
      </div>
      <button class="icon-btn sm ${S.follow ? 'on' : ''}" data-act="follow" title="再生に合わせて自動スクロール">${icon('follow')}</button>
      ${s.sections.some((x) => hasFuri(x.jp)) ? `<button class="tog ${S.furi ? 'on' : ''}" data-act="furi" title="ふりがな表示切替">ふりがな</button>` : ''}
      <span class="spacer"></span>
      <span class="hint">${icon('search')} 単語を選択して検索</span>
    </div>
    ${s.sections.length ? s.sections.map((sec) => {
      const jp = (sec.jp || '').split('\n'), th = (sec.th || '').split('\n');
      const hasTh = hasThText(sec.th);
      const jpDiv = (i) => { const r = renderJP(jp[i], vocab, S.furi); return `<div class="jp ${r.ruby ? 'has-ruby' : ''}">${r.html || '&nbsp;'}</div>`; };
      const rows = lineGroups(jp, th).map((g) => {
        if (g.gap) return '<div class="line-gap"></div>';
        const thDiv = hasTh ? `<div class="th">${esc(thOf(th[g.start])) || '&nbsp;'}</div>` : '';
        if (g.lines.length === 1) return `<div class="line" data-li="${g.start}">${jpDiv(g.start)}${thDiv}</div>`;
        return `<div class="line-group"><div class="lg-jp">${g.lines.map((i) => `<div class="line" data-li="${i}">${jpDiv(i)}</div>`).join('')}</div>${thDiv}</div>`;
      });
      for (let i = jp.length; i < th.length; i++) if (thOf(th[i]).trim()) rows.push(`<div class="line"><div class="th">${esc(th[i])}</div></div>`);
      const nC = S.comments.filter((c) => c.sectionId === sec.id).length;
      const open = S.openCmts.has(sec.id);
      return `<section class="card sec-card ${sec.id === S.activeSid ? 'is-active' : ''}" id="sec-${sec.id}" data-sid="${sec.id}">
        <div class="sec-head"><span class="sec-label">${esc(sec.label || '—')}</span>
          ${sec.time != null ? `<button class="time-chip" data-act="seek" data-sid="${sec.id}">${icon('play')} ${fmtTime(sec.time, 2)}</button>` : ''}
          <span class="dot ${secStatus(sec)}" title="${{ done: '翻訳完了', draft: '下書き', todo: '未翻訳' }[secStatus(sec)]}"></span></div>
        <div class="lines ${L}">${rows.join('')}</div>
        ${!hasTh && L !== 'jp-only' ? `<div class="line" style="margin-top:8px"><div class="th empty-th">このパートはまだ翻訳されていません</div></div>` : ''}
        ${sec.note ? `<div class="sec-note"><b>📝 訳者メモ</b><span>${esc(sec.note)}</span></div>` : ''}
        <div class="sec-foot"><button class="cmt-toggle ${open ? 'on' : ''}" data-act="cmt-toggle" data-sid="${sec.id}">${icon('msg')} コメント ${nC ? `<span class="n">${nC}</span>` : ''}</button></div>
        <div class="cmt-box" id="cmt-${sec.id}" ${open ? '' : 'hidden'}></div>
      </section>`;
    }).join('') : `<div class="empty"><h3>歌詞がまだありません</h3>${canEdit() ? `<p>翻訳モードでパートを追加してください</p><button class="btn primary" data-act="mode-edit">${icon('pen')} 翻訳を始める</button>` : ''}</div>`}`;
  S.openCmts.forEach((sid) => renderComments(sid));
}

function renderComments(sid) {
  const box = document.getElementById('cmt-' + sid);
  const toggle = $(`.cmt-toggle[data-sid="${sid}"]`);
  const list = S.comments.filter((c) => c.sectionId === sid);
  if (toggle) toggle.innerHTML = `${icon('msg')} コメント ${list.length ? `<span class="n">${list.length}</span>` : ''}`;
  if (!box || box.hidden) return;
  const u = S.user;
  const draft = box.querySelector('textarea')?.value || '';
  box.innerHTML = `
    ${list.length ? list.map((c) => `<div class="cmt">${avatar({ name: c.name, photo: c.photo }, 'sm')}
      <div class="cmt-body"><div class="who">${esc(c.name)} ${c.uid === OWNER_UID || (S.store.mode === 'local' && c.uid === 'local-owner') ? '<span class="chip accent">訳者</span>' : ''}<span>${timeAgo(c.createdAt)}</span></div><p>${esc(c.text)}</p></div>
      ${u && (canEdit() || u.uid === c.uid) ? `<button class="icon-btn sm" data-act="cmt-del" data-cid="${c.id}" title="削除">${icon('trash')}</button>` : ''}</div>`).join('')
      : `<div class="cmt-empty">まだコメントはありません — 別の訳の提案や感想をどうぞ 💬</div>`}
    ${u ? `<form class="cmt-form" data-sid="${sid}"><textarea class="textarea" maxlength="1000" placeholder="${esc(u.name)} としてコメント…">${esc(draft)}</textarea><button class="btn primary sm" type="submit">${icon('send')}</button></form>`
      : `<div class="cmt-login"><span>コメントするにはログインしてください</span><button class="btn sm" data-act="signin">${icon('user')} ${S.store.mode === 'local' ? 'オーナーに戻る' : 'Google でログイン'}</button></div>`}`;
}

/* ─── edit mode ─── */
function renderEdit(main) {
  const s = S.draft;
  const focusSid = document.activeElement?.closest?.('.sec-edit')?.dataset.sid;
  main.innerHTML = `
    <div class="edit-toolbar">
      <span class="save-state saved" id="save-state">${icon('check')} 保存済み</span>
      <span class="spacer"></span>
      <span class="hint kb"><kbd>Enter</kbd> 次の行 · <kbd>Alt</kbd>+<kbd>K</kbd> 再生/停止 · <kbd>J</kbd>/<kbd>L</kbd> ±5秒 · ${icon('link')} 行をつなげて訳す</span>
      <button class="btn sm" data-act="sync-start">${icon('clock')} 行ごとにタイミング</button>
      <button class="btn sm" data-act="import">${icon('file')} 歌詞をまとめて貼り付け</button>
      <button class="btn sm primary" data-act="add-sec">${icon('plus')} パートを追加</button>
    </div>
    <div id="sec-list">${s.sections.map((sec, i) => secEditHTML(sec, i)).join('')}</div>
    <button class="add-sec" data-act="add-sec">${icon('plus')} 新しいパートを追加</button>`;
  $$('.ta, .se-note, .thl', main).forEach(autosize);
  S.draft.sections.forEach((sec) => updateCount(sec));
  if (focusSid) $(`.sec-edit[data-sid="${focusSid}"] .ta.jp`)?.focus();
}
function secEditHTML(sec, i) {
  return `${i > 0 ? `<div class="insert-here"><button data-act="insert-sec" data-idx="${i}">${icon('plus')} パートを挿入</button></div>` : ''}${cardHTML(sec)}`;
}
function cardHTML(sec) {
  const nC = S.comments.filter((c) => c.sectionId === sec.id).length;
  const editingJP = S.jpEdit.has(sec.id) || !(sec.jp || '').trim();
  return `<div class="card sec-edit ${sec.id === S.activeSid ? 'is-active' : ''}" id="sec-${sec.id}" data-sid="${sec.id}">
    <div class="se-head">
      <input class="se-label" data-f="label" list="label-presets" value="${esc(sec.label)}" placeholder="パート名">
      ${sec.time != null ? `<button class="time-chip" data-act="seek" data-sid="${sec.id}" title="このパートを再生">${icon('play')} ${fmtTime(sec.time, 2)}</button>` : ''}
      <span class="tr-count" data-count></span>
      <span class="chip accent cmt-count" data-sid="${sec.id}" title="コメント" ${nC ? '' : 'hidden'}>${icon('msg')} ${nC}</span>
      <div class="se-tools">
        <label class="done-check ${sec.done ? 'on' : ''}"><input type="checkbox" data-f="done" ${sec.done ? 'checked' : ''}> 翻訳完了</label>
        <button class="btn sm ${editingJP ? 'primary' : 'ghost'}" data-act="jp-edit">${icon(editingJP ? 'check' : 'pen')} ${editingJP ? '完了' : '歌詞を編集'}</button>
        <button class="icon-btn sm" data-act="sec-up" title="上へ">${icon('up')}</button>
        <button class="icon-btn sm" data-act="sec-down" title="下へ">${icon('down')}</button>
        <button class="icon-btn sm" data-act="sec-del" title="パートを削除">${icon('trash')}</button>
      </div>
    </div>
    ${editingJP ? `<div class="jp-editor">
        <textarea class="ta jp" data-f="jp" wrap="off" spellcheck="false" placeholder="このパートの歌詞を1行ずつ貼り付け…">${esc(sec.jp)}</textarea>
        <div class="jp-hint">💡 ふりがな: <b>夜空[よぞら]</b> と入力、または漢字を選択して <b>＋ふりがな</b> · 終わったら「完了」で行ごとの翻訳へ</div>
      </div>` : rowsHTML(sec)}
    <textarea class="textarea se-note" data-f="note" rows="1" placeholder="📝 訳者メモ（任意）— 含み、言葉遊びなど">${esc(sec.note || '')}</textarea>
  </div>`;
}
function rowsHTML(sec) {
  const jp = (sec.jp || '').split('\n'), th = (sec.th || '').split('\n'), vocab = S.draft.vocab || [];
  const extra = th.slice(jp.length).filter((l) => l.trim());
  return `<div class="tr-rows">${lineGroups(jp, th).map((g) => {
    if (g.gap) return '<div class="tr-gap"></div>';
    const jps = g.lines.map((i) => {
      const r = renderJP(jp[i], vocab, S.furi);
      const t = lineTime(sec, i);
      const joined = i !== g.start, canJoin = i > 0 && !!(jp[i - 1] || '').trim();
      const jb = joined || canJoin
        ? `<button class="tr-join ${joined ? 'on' : ''}" data-act="${joined ? 'unjoin' : 'join'}" data-li="${i}" tabindex="-1" title="${joined ? '切り離す（別々に訳す）' : '前の行とつなげる（1つの訳にまとめる）'}">${icon(joined ? 'x' : 'link')}</button>`
        : '<span></span>';
      return `<div class="tr-jp line" data-li="${i}">${t != null ? `<button class="tr-play" data-act="lt" data-li="${i}" tabindex="-1" title="この行を再生 (${fmtTime(t, 2)})">${icon('play')}</button>` : '<span></span>'}<div class="jp ${r.ruby ? 'has-ruby' : ''}">${r.html}</div>${jb}</div>`;
    }).join('');
    return `<div class="tr-row ${g.lines.length > 1 ? 'tr-group' : ''}">
      <div class="tr-jps">${jps}</div>
      <textarea class="thl" data-f="thl" data-li="${g.start}" rows="1" placeholder="${g.lines.length > 1 ? `${g.lines.length} 行まとめてタイ語訳…` : 'タイ語訳…'}">${esc(thOf(th[g.start]))}</textarea>
    </div>`;
  }).join('')}
  ${extra.length ? `<div class="tr-extra">⚠️ 対応する日本語の行がない訳が ${extra.length} 行あります: ${esc(extra.join(' / '))}</div>` : ''}</div>`;
}
function updateCount(sec) {
  const el = document.querySelector(`#sec-${sec.id} [data-count]`); if (!el) return;
  const jp = (sec.jp || '').split('\n'), th = (sec.th || '').split('\n');
  const groups = lineGroups(jp, th).filter((g) => !g.gap);
  const idx = groups.flatMap((g) => g.lines);
  const n = groups.filter((g) => thOf(th[g.start]).trim()).reduce((a, g) => a + g.lines.length, 0);
  el.textContent = idx.length ? `翻訳済み ${n}/${idx.length} 行` : '';
  el.classList.toggle('full', !!idx.length && n === idx.length);
}
function setThLine(sec, i, v) {
  const a = (sec.th || '').split('\n');
  while (a.length <= i) a.push('');
  a[i] = v;
  while (a.length && !a[a.length - 1].trim()) a.pop();
  sec.th = a.join('\n');
}
function rerenderCard(sec, focusSel) {
  const card = document.getElementById('sec-' + sec.id); if (!card) return;
  card.outerHTML = cardHTML(sec);
  const el = document.getElementById('sec-' + sec.id);
  $$('.ta, .se-note, .thl', el).forEach(autosize);
  updateCount(sec);
  if (focusSel) $(focusSel, el)?.focus();
}
// เมื่อเพิ่ม/ลบบรรทัดญี่ปุ่น ให้คำแปลและเวลาของแต่ละบรรทัดขยับตาม
function shiftLines(sec, oldText, newText) {
  const a = oldText.split('\n'), b = newText.split('\n'), d = b.length - a.length;
  if (!d) return;
  let p = 0; while (p < a.length && p < b.length && a[p] === b[p]) p++;
  const at = d > 0 ? (b[p] === '' || !(a[p] || '').startsWith(b[p] || '') ? p : p + 1) : (b[p] === a[p - d] ? p : p + 1);
  const apply = (arr, fill) => { if (d > 0) { if (at <= arr.length) arr.splice(at, 0, ...Array(d).fill(fill)); } else arr.splice(at, -d); };
  if (sec.lineTimes?.length) apply(sec.lineTimes, null);
  if ((sec.th || '').trim()) { const th = sec.th.split('\n'); apply(th, ''); sec.th = th.join('\n'); }
}
function moveThl(ta, dir) {
  const all = $$('#song-main .thl'); const k = all.indexOf(ta) + dir;
  const next = all[k]; if (!next) return false;
  next.focus(); const pos = dir > 0 ? next.value.length : next.value.length; next.setSelectionRange(pos, pos);
  next.closest('.tr-row')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  return true;
}

/* ─── sync mode: 行ごとにタイミング ─── */
function syncLines() {
  const out = [];
  S.draft.sections.forEach((sec) => (sec.jp || '').split('\n').forEach((l, i) => { if (l.trim()) out.push({ sec, i, text: l }); }));
  return out;
}
function startSync() {
  if (!S.player?.ready) return toast('YouTube 動画の読み込み完了を待ってください');
  const L = syncLines();
  if (!L.length) return toast('歌詞がまだありません');
  let ptr = L.findIndex((x) => lineTime(x.sec, x.i) == null);
  S.sync = { ptr: ptr < 0 ? 0 : ptr };
  renderMain();
  $('#song-main').scrollIntoView({ behavior: 'smooth', block: 'start' });
}
function renderSync(main) {
  const L = syncLines();
  S.sync.ptr = Math.max(0, Math.min(S.sync.ptr, L.length));
  const ptr = S.sync.ptr, c = L[ptr];
  const done = L.filter((x) => lineTime(x.sec, x.i) != null).length;
  const show = (x) => (x ? renderJP(x.text, [], S.furi).html : '&nbsp;');
  let lastSec = null;
  main.innerHTML = `
    <div class="edit-toolbar">
      <span class="chip accent">${icon('clock')} タイミングモード</span>
      <span class="hint kb"><kbd>Space</kbd> 歌い出し · <kbd>Backspace</kbd> 戻る · <kbd>Esc</kbd> 終了</span>
      <span class="spacer"></span>
      <button class="btn sm" data-act="sync-restart">${icon('back')} 最初からやり直す</button>
      <button class="btn sm ghost" data-act="sync-clear">${icon('trash')} タイミングを消去</button>
      <button class="btn sm primary" data-act="sync-exit">${icon('check')} 完了</button>
    </div>
    <div class="card sync-stage">
      ${c ? `<div class="sync-prev jp">${show(L[ptr - 1])}</div>
        <div class="sync-cur"><span class="sec-label">${esc(c.sec.label || '—')}</span><div class="jp">${show(c)}</div></div>
        <div class="sync-next jp">${show(L[ptr + 1])}</div>
        <button class="sync-tap" data-act="sync-tap">${icon('clock')} この行の歌い出しで押す <kbd>Space</kbd></button>`
      : `<div class="sync-done"><div class="big">🎉</div><b>すべての行のタイミングを記録しました</b><p>「読む」モードで再生するとカラオケ風にハイライトされます</p></div>`}
      <div class="sync-prog"><div class="progress"><i class="done" style="width:${L.length ? (done / L.length) * 100 : 0}%"></i></div><span>記録済み ${done}/${L.length} 行</span></div>
    </div>
    <div class="card sync-list" id="sync-list">${L.map((x, k) => {
      const head = x.sec !== lastSec ? `<div class="sl-head">${esc(x.sec.label || '—')}</div>` : '';
      lastSec = x.sec;
      const t = lineTime(x.sec, x.i);
      return `${head}<button class="sl-row ${k === ptr ? 'on' : ''} ${t != null ? 'has' : ''}" data-act="sync-goto" data-k="${k}"><span class="t">${t != null ? fmtTime(t, 2) : '—'}</span><span class="jp">${esc(plainOf(x.text))}</span></button>`;
    }).join('')}</div>`;
  const list = $('#sync-list'), row = $('.sl-row.on', list);
  if (row) list.scrollTop = row.offsetTop - list.clientHeight / 2 + row.clientHeight / 2;
}
function syncTap(e) {
  const x = syncLines()[S.sync.ptr]; if (!x) return;
  if (!S.player?.ready) return toast('動画の準備ができていません');
  setLineTime(x.sec, x.i, Math.round(S.player.timeAt(e?.timeStamp) * 100) / 100); // ละเอียด 0.01 วิ ณ จังหวะที่กดจริง
  S.sync.ptr++;
  touch(); renderSync($('#song-main'));
}
function syncUndo() {
  if (S.sync.ptr <= 0) return;
  S.sync.ptr--;
  const x = syncLines()[S.sync.ptr];
  const old = lineTime(x.sec, x.i);
  setLineTime(x.sec, x.i, null);
  if (old != null) S.player?.seek(Math.max(0, old - 2));
  touch(); renderSync($('#song-main'));
}

/* ─── auto furigana for a selection in the JP textarea ─── */
async function addFurigana({ ta, start, end }) {
  const sel = ta.value.slice(start, end);
  try {
    const w = (await dict.searchWords(sel)).words[0];
    const pieces = [...(w?.furigana || '').matchAll(/\[([^\]|]+)\|([^\]]+)\]/g)].map((m) => ({ k: m[1], r: m[2].split('|').join('') }));
    let res = '', rest = sel;
    for (const p of pieces) {
      const idx = rest.indexOf(p.k); if (idx < 0) continue;
      const before = rest.slice(0, idx);
      const prev = (res + before).slice(-1) || ta.value[start - 1] || '';
      res += before + (isKanji(prev) ? '|' : '') + p.k + `[${p.r}]`;
      rest = rest.slice(idx + p.k.length);
    }
    res += rest;
    if (res === sel) return toast('読みが見つかりません。漢字[かんじ] の形式で入力してください');
    ta.focus(); ta.setSelectionRange(start, end);
    if (!document.execCommand('insertText', false, res)) { ta.setRangeText(res, start, end, 'end'); ta.dispatchEvent(new Event('input', { bubbles: true })); }
    toast(`ふりがなを追加: ${res}`, 'ok');
  } catch (e) { console.error(e); toast('読みの取得に失敗しました', 'err'); }
}

function autosize(ta) {
  ta.style.height = 'auto';
  ta.style.height = ta.scrollHeight + (ta.classList.contains('ta') ? 2 : 2) + 'px';
}
function setSaveState(st) {
  const el = $('#save-state'); if (!el) return;
  el.className = 'save-state ' + st;
  el.innerHTML = st === 'saving' ? `${icon('clock')} 保存中…` : st === 'err' ? '保存に失敗しました' : `${icon('check')} 保存済み`;
}
const saveNow = debounce(async () => {
  if (!S.draft) return;
  S.draft.updatedAt = Date.now();
  try { await S.store.saveSong(clone(S.draft)); setSaveState('saved'); }
  catch (e) { console.error(e); setSaveState('err'); toast('保存に失敗しました: ' + (e.code || e.message), 'err'); }
}, 700);
const refreshMeta = debounce(() => { renderSecNav(); renderHero(); }, 250);
function touch() { setSaveState('saving'); saveNow(); refreshMeta(); }

async function mutateSong(fn, songId = S.songId) {
  if (S.mode === 'edit' && S.draft?.id === songId) { fn(S.draft); touch(); return; }
  const base = S.songs.find((x) => x.id === songId); if (!base) return;
  const s = clone(base); fn(s); s.updatedAt = Date.now();
  try { await S.store.saveSong(s); } catch (e) { console.error(e); toast('保存に失敗しました', 'err'); }
}

function importLyricsModal() {
  openModal({
    title: '歌詞をまとめて貼り付け', wide: true,
    body: `<p class="muted" style="margin-top:0">パートの間に空行を入れると自動で分割します（1行目に [Chorus] や 【サビ】 と書くとパート名になります）</p>
      <textarea class="textarea jp" id="imp-text" rows="12"></textarea>
      <small class="split-preview" id="imp-prev"></small>
      <div class="modal-actions"><button class="btn ghost" data-mode="append">既存のパートの後に追加</button><button class="btn primary" data-mode="replace">すべて置き換え</button></div>`,
    onMount: ({ el, close }) => {
      const ta = $('#imp-text', el);
      ta.addEventListener('input', () => { $('#imp-prev', el).textContent = `${splitLyrics(ta.value).length} パートになります`; });
      ta.focus();
      $$('[data-mode]', el).forEach((b) => (b.onclick = async () => {
        const secs = splitLyrics(ta.value);
        if (!secs.length) return;
        if (b.dataset.mode === 'replace' && S.draft.sections.some((x) => x.th?.trim()) &&
          !(await confirmDialog('既存のパートと翻訳はすべて消えます。よろしいですか？', { danger: true, ok: '置き換え' }))) return;
        if (b.dataset.mode === 'replace') S.draft.sections = secs; else S.draft.sections.push(...secs);
        close(); touch(); renderMain();
        toast(`${secs.length} パートを追加しました`, 'ok');
      }));
    },
  });
}

/* ═══════════════ DICTIONARY PANEL ═══════════════ */
function openPanel(tab) {
  if (tab) S.panelTab = tab;
  S.panelOpen = true;
  $('#panel')?.classList.add('open');
  $('#panel-scrim')?.classList.add('open');
  const fab = $('.panel-fab'); if (fab) fab.hidden = true;
  if (window.innerWidth >= 1280) { $('#song-shell')?.classList.add('panel-docked'); lsSet('dock', true); }
  renderPanel();
}
function closePanel() {
  S.panelOpen = false;
  $('#panel')?.classList.remove('open');
  $('#panel-scrim')?.classList.remove('open');
  const fab = $('.panel-fab'); if (fab) fab.hidden = false;
  if (window.innerWidth >= 1280) { $('#song-shell')?.classList.remove('panel-docked'); lsSet('dock', false); }
}

function renderPanel() {
  const el = $('#panel'); if (!el) return;
  const s = cur(); if (!s) return;
  const nV = (s.vocab || []).length;
  el.innerHTML = `
    <div class="panel-head">
      <div class="panel-tabs">
        <button class="${S.panelTab === 'search' ? 'on' : ''}" data-tab="search">${icon('search')} 検索</button>
        <button class="${S.panelTab === 'saved' ? 'on' : ''}" data-tab="saved">${icon('bookmark')} 曲の単語 <span class="n">${nV}</span></button>
      </div>
      <button class="icon-btn sm" data-act="panel-close" title="閉じる">${icon('x')}</button>
    </div>
    <div class="panel-body" id="panel-body"></div>`;
  const body = $('#panel-body');
  if (S.panelTab === 'search') renderSearchTab(body);
  else renderSavedTab(body);
}

function renderSearchTab(body) {
  const lk = S.lk;
  body.innerHTML = `
    <form class="dict-form" id="dict-form">${icon('search')}<input class="input" name="q" placeholder="日本語・ローマ字・英語で検索" value="${esc(lk?.q || '')}" autocomplete="off"></form>
    <div id="dict-out"></div>`;
  $('#dict-form').onsubmit = (e) => { e.preventDefault(); const q = e.target.q.value.trim(); if (q) lookup(q); };
  const out = $('#dict-out');
  if (!lk) {
    out.innerHTML = `<div class="dict-hint"><div class="big">辞書</div>歌詞の単語を選択して「検索」<br>または上の欄に入力してください<br><br>
      ${canEdit() ? '見つけたら <b>この曲に保存</b> — 歌詞内でハイライトされ、マウスを乗せると意味が表示されます' : ''}</div>`;
    return;
  }
  if (lk.loading) { out.innerHTML = skeleton(); return; }
  if (lk.error) { out.innerHTML = `<div class="dict-hint">辞書の読み込みに失敗しました。もう一度お試しください<br><br>${extLinks(lk.q)}</div>`; return; }
  if (!lk.words.length) {
    const kj = kanjiOf(lk.q);
    out.innerHTML = `<div class="dict-hint" style="padding-bottom:10px">「${esc(lk.q)}」は辞書に見つかりません${kj.length ? '<br>漢字情報を表示 ↓' : ''}</div>
      ${kj.length ? `<div class="wd-block"><h4>漢字</h4><div id="kj-only"></div></div>` : ''}<div class="ext-links" style="justify-content:center">${extLinks(lk.q)}</div>`;
    if (kj.length) hydrateKanji($('#kj-only'), kj, lk.kanji, null);
    return;
  }
  out.innerHTML = `${lk.words.length > 1 ? `<div class="cands">${lk.words.slice(0, 8).map((w, i) => `<button class="cand ${i === lk.idx ? 'on' : ''}" data-cand="${i}">${esc(w.word)}${w.word !== w.reading ? `<small>${esc(w.reading)}</small>` : ''}</button>`).join('')}</div>` : ''}
    <div id="wd-wrap"></div>`;
  const w = lk.words[lk.idx];
  const entry = { ...w, kanji: kanjiOf(w.word).map((c) => lk.kanji.find((k) => k.c === c) || { c }) };
  showDetail($('#wd-wrap'), entry, { surface: lk.surface });
}

function renderSavedTab(body) {
  const s = cur();
  const vocab = [...(s.vocab || [])].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  if (S.savedView) {
    const v = vocab.find((x) => x.id === S.savedView);
    if (v) {
      body.innerHTML = `<button class="panel-back" data-act="saved-back">${icon('left')} この曲の単語一覧</button><div id="wd-wrap"></div>`;
      showDetail($('#wd-wrap'), v, { saved: v });
      return;
    }
    S.savedView = null;
  }
  body.innerHTML = vocab.length
    ? `<div class="saved-list">${vocab.map((v) => `<button class="sv-item" data-vid="${v.id}" data-act="open-saved"><div><b>${esc(v.word)}</b><div class="r">${esc(v.reading)}</div></div><span class="m">${esc(v.meaningTh || v.senses?.[0]?.glosses?.[0] || '')}</span></button>`).join('')}</div>`
    : `<div class="dict-hint"><div class="big">単語</div>この曲にはまだ単語が保存されていません${canEdit() ? '<br>単語を検索して保存するとここに表示されます' : ''}</div>`;
}

const skeleton = () => `<div style="display:grid;gap:10px"><div class="skel" style="height:46px;width:60%"></div><div class="skel" style="height:16px;width:40%"></div><div class="skel" style="height:70px"></div><div class="skel" style="height:110px"></div></div>`;
const extLinks = (w) => {
  const L = dict.links(w);
  return `<a href="${L.jisho}" target="_blank" rel="noopener">Jisho ${icon('ext')}</a><a href="${L.weblio}" target="_blank" rel="noopener">Weblio ${icon('ext')}</a><a href="${L.gtrans}" target="_blank" rel="noopener">Google 翻訳 ${icon('ext')}</a>`;
};

async function lookup(q, surface) {
  q = q.trim(); if (!q) return;
  S.lk = { q, surface: surface || (hasJa(q) ? q : ''), loading: true };
  S.panelTab = 'search';
  if (!S.panelOpen) openPanel('search'); else renderPanel();
  const token = (S.lkToken = Symbol());
  try {
    const r = await dict.searchWords(q);
    if (token !== S.lkToken) return;
    S.lk = { ...S.lk, loading: false, words: r.words, kanji: r.kanji, idx: 0 };
  } catch (e) {
    console.error(e);
    if (token !== S.lkToken) return;
    S.lk = { ...S.lk, loading: false, error: true };
  }
  if (S.panelTab === 'search') renderPanel();
}

/* word detail (shared by panel & vocab modal) */
function pitchHTML(p) {
  if (!p?.length) return '';
  return `<span class="pitch" title="アクセント">${p.map((x) => `<span class="${x.high ? 'h' : ''}">${esc(x.part)}</span>`).join('')}</span>`;
}
function findSaved(song, entry) {
  return (song?.vocab || []).find((v) => v.word === entry.word && v.reading === entry.reading);
}
function showDetail(wrap, entry, { surface = '', saved = null, song = cur(), modal = null } = {}) {
  const mine = saved || findSaved(song, entry);
  const owner = canEdit();
  const pos = [...new Set(entry.senses.flatMap((s) => s.pos).map(dict.posJa))].slice(0, 4);
  const kj = kanjiOf(entry.word);
  wrap.innerHTML = `<article class="wd">
    <div class="wd-head">
      <div class="wd-word"><span>${entry.furigana ? rubyFromFurigana(entry.furigana, entry.word) : esc(entry.word)}</span>
        ${entry.audio ? `<button class="icon-btn sm" data-act="audio" data-src="${esc(entry.audio)}" title="発音を聞く">${icon('volume')}</button>` : ''}</div>
      <div class="wd-reading">${esc(entry.reading)} ${pitchHTML(entry.pitch)}</div>
      <div class="wd-tags">${entry.common ? '<span class="chip ok">よく使う語</span>' : ''}${pos.map((p) => `<span class="chip indigo">${esc(p)}</span>`).join('')}</div>
    </div>
    ${mine ? `<div class="wd-block"><div class="my-mean"><div class="lbl">自分の訳</div><p>${esc(mine.meaningTh || '—')}</p>${mine.note ? `<div class="note">📝 ${esc(mine.note)}</div>` : ''}</div></div>` : ''}
    <div class="wd-block"><h4>意味（英語）</h4>
      <ol class="senses">${entry.senses.slice(0, 6).map((s) => `<li>${s.pos.length ? `<span class="pos">${esc(s.pos.map(dict.posJa).join(' · '))}</span>` : ''}${esc(s.glosses.join('; '))}</li>`).join('')}</ol>
      <div class="th-auto" data-slot="thai"><small>タイ語自動翻訳</small><span class="skel" style="height:14px;width:120px;display:inline-block"></span></div>
    </div>
    ${owner ? `<div class="save-box" data-slot="save"></div>` : ''}
    <div class="wd-block"><h4>例文</h4><div data-slot="ex"><div class="skel" style="height:50px"></div></div></div>
    ${kj.length ? `<div class="wd-block"><h4>この語の漢字</h4><div data-slot="kanji"></div></div>` : ''}
    <div class="wd-block"><h4>外部リンク</h4><div class="ext-links">${extLinks(entry.word)}</div></div>
  </article>`;

  // thai auto
  const firstGloss = entry.senses[0]?.glosses.slice(0, 3).join('; ') || '';
  let autoTh = '';
  const thSlot = $('[data-slot="thai"]', wrap);
  if (firstGloss) dict.toThai(firstGloss).then((t) => {
    autoTh = t;
    thSlot.innerHTML = t ? `<small>タイ語自動翻訳</small><span>${esc(t)}</span>` : '<small>タイ語自動翻訳</small><span class="muted">—</span>';
    const inp = $('[name="meaningTh"]', wrap);
    if (inp && !inp.value && !mine) { inp.placeholder = t || inp.placeholder; inp.dataset.auto = t; }
  }).catch(() => (thSlot.hidden = true));
  else thSlot.hidden = true;

  // save box
  const sb = $('[data-slot="save"]', wrap);
  if (sb) renderSaveBox(sb, entry, mine, { surface, song, wrap, modal });

  // examples
  const exSlot = $('[data-slot="ex"]', wrap);
  const exP = entry.examples?.length && mine ? Promise.resolve(entry.examples) : dict.sentences(entry.word);
  exP.then((list) => {
    entry._examples = list;
    exSlot.innerHTML = list.length ? list.map((x) => `<div class="ex"><div class="ja">${markWord(x.furigana ? rubyFromFurigana(x.furigana, x.jp) : esc(x.jp), entry.word)}</div><div class="en">${esc(x.en || '')}</div></div>`).join('')
      : '<div class="muted" style="font-size:13px">例文が見つかりません</div>';
  }).catch(() => (exSlot.innerHTML = '<div class="muted" style="font-size:13px">例文の読み込みに失敗しました</div>'));

  // kanji
  const kSlot = $('[data-slot="kanji"]', wrap);
  if (kSlot) hydrateKanji(kSlot, kj, entry.kanji || [], entry.word);
}
function markWord(html, word) {
  // ไฮไลต์คำเฉพาะกรณีที่ไม่ถูกแยกด้วย ruby
  if (!word || html.includes('<ruby>')) return html;
  return html.split(esc(word)).join(`<mark>${esc(word)}</mark>`);
}

function hydrateKanji(slot, chars, known, word) {
  const mineAll = allVocab();
  slot.innerHTML = chars.map((c) => `<div class="kj" data-kj="${esc(c)}"><div class="kj-char">${esc(c)}</div>
    <div class="kj-mean"><span class="skel" style="height:14px;width:100px;display:inline-block"></span></div><div class="kj-read"></div>
    <div class="kj-more">
      ${(() => {
        const inMine = mineAll.filter((v) => v.word.includes(c) && v.word !== word);
        const uniq = [...new Map(inMine.map((v) => [v.word + v.songId, v])).values()].slice(0, 8);
        return uniq.length ? `<div class="lbl">♡ 自分のコレクション</div><div class="kw-list" style="margin-bottom:8px">${uniq.map((v) => `<a class="kw mine" href="#/song/${v.songId}" title="${esc(v.songTitle)}"><b>${esc(v.word)}</b><span>${esc(v.songTitle)}</span></a>`).join('')}</div>` : '';
      })()}
      <div class="lbl">この漢字を使う他の語</div><div class="kw-list" data-kw><span class="skel" style="height:34px;width:100%"></span></div>
    </div></div>`).join('');
  chars.forEach((c) => {
    const box = $(`[data-kj="${CSS.escape(c)}"]`, slot);
    const k0 = known.find((k) => k.c === c && k.meanings?.length);
    (k0 ? Promise.resolve(k0) : dict.kanjiInfo(c)).then((k) => {
      $('.kj-mean', box).textContent = (k.meanings || []).slice(0, 4).join(', ') || '—';
      $('.kj-read', box).innerHTML = `${k.on?.length ? `<b>音</b>${esc(k.on.join('、'))} ` : ''}${k.kun?.length ? ` <b>訓</b>${esc(k.kun.join('、'))}` : ''}
        <div style="margin-top:3px">${k.jlpt ? `<span class="chip gold" style="height:20px">JLPT N${k.jlpt}</span> ` : ''}${k.strokes ? `<span class="chip" style="height:20px">${k.strokes} 画</span>` : ''}</div>`;
    }).catch(() => ($('.kj-mean', box).textContent = '—'));
    dict.kanjiWords(c).then((list) => {
      const pick = list.filter((w) => w.word !== word).slice(0, 8);
      $('[data-kw]', box).innerHTML = pick.length ? pick.map((w) => `<button class="kw" data-look="${esc(w.word)}" title="${esc(w.gloss)}"><b>${esc(w.word)}</b><span>${esc(w.reading)} · ${esc(w.gloss)}</span></button>`).join('') : '<span class="muted" style="font-size:12px">—</span>';
    }).catch(() => ($('[data-kw]', box).innerHTML = '<span class="muted" style="font-size:12px">読み込み失敗</span>'));
  });
}

function renderSaveBox(sb, entry, mine, { surface, song, wrap, modal }) {
  if (mine && !sb.dataset.editing) {
    sb.innerHTML = `<div class="saved-flag"><span class="chip ok">${icon('check')} この曲に保存済み</span>
      <span><button class="btn sm ghost" data-sb="edit">${icon('pen')} 編集</button><button class="icon-btn sm" data-sb="del" title="曲から削除">${icon('trash')}</button></span></div>`;
    sb.style.padding = '8px 10px';
    $('[data-sb="edit"]', sb).onclick = () => { sb.dataset.editing = '1'; renderSaveBox(sb, entry, mine, { surface, song, wrap, modal }); };
    $('[data-sb="del"]', sb).onclick = async () => {
      if (!(await confirmDialog(`「${esc(entry.word)}」をこの曲から削除しますか？`, { danger: true, ok: '削除' }))) return;
      await mutateSong((s) => { s.vocab = (s.vocab || []).filter((v) => v.id !== mine.id); }, song.id);
      afterVocabChange(); modal?.close();
      toast('単語を削除しました');
    };
    return;
  }
  sb.style.padding = '';
  sb.innerHTML = `<h5>${icon('bookmark')} ${mine ? '単語を編集' : 'この曲に保存'}</h5>
    <label class="field"><span>タイ語の意味（自分用）</span><input class="input" name="meaningTh" value="${esc(mine?.meaningTh || '')}" placeholder="自動翻訳中…"></label>
    <label class="field"><span>メモ / 歌詞での文脈</span><textarea class="textarea" name="note" placeholder="例: この歌ではこの意味で…">${esc(mine?.note || '')}</textarea></label>
    ${surface && surface !== entry.word ? `<small class="muted" style="display:block;margin:-4px 0 10px;font-size:12px">歌詞内の「${esc(surface)}」と「${esc(entry.word)}」をハイライトします</small>` : ''}
    <div class="acts">${mine ? '<button class="btn sm ghost" data-sb="cancel">キャンセル</button>' : ''}<button class="btn sm primary" data-sb="save">${icon('check')} ${mine ? '保存' : 'この単語を保存'}</button></div>`;
  $('[data-sb="cancel"]', sb)?.addEventListener('click', () => { delete sb.dataset.editing; renderSaveBox(sb, entry, mine, { surface, song, wrap, modal }); });
  $('[data-sb="save"]', sb).onclick = async () => {
    const mt = $('[name="meaningTh"]', sb), nt = $('[name="note"]', sb);
    const meaningTh = mt.value.trim() || mt.dataset.auto || '';
    if (mine) {
      await mutateSong((s) => { const v = s.vocab.find((x) => x.id === mine.id); if (v) { v.meaningTh = meaningTh; v.note = nt.value.trim(); } }, song.id);
    } else {
      const forms = new Set([entry.word]);
      if (surface && hasJa(surface)) forms.add(surface);
      if ((entry.flags?.verb || entry.flags?.iadj) && entry.word.length >= 2) {
        const stem = entry.word.slice(0, -1);
        if ([...stem].some(isKanji)) forms.add(stem);
      }
      const v = {
        id: uid(), word: entry.word, reading: entry.reading, furigana: entry.furigana || '', common: !!entry.common,
        senses: entry.senses.slice(0, 5), pitch: entry.pitch || [], audio: entry.audio || '', flags: entry.flags || {},
        kanji: [], examples: (entry._examples || []).slice(0, 3), meaningTh, note: nt.value.trim(),
        surface: surface || '', forms: [...forms], createdAt: Date.now(),
      };
      const kj = kanjiOf(entry.word);
      v.kanji = await Promise.all(kj.map((c) => {
        const k = (entry.kanji || []).find((x) => x.c === c && x.meanings?.length);
        return k ? Promise.resolve(k) : dict.kanjiInfo(c).catch(() => ({ c, meanings: [] }));
      }));
      await mutateSong((s) => { (s.vocab ||= []).push(v); }, song.id);
    }
    afterVocabChange();
    toast(mine ? '更新しました' : `「${esc(entry.word)}」を保存しました ✨`, 'ok');
    const fresh = findSaved(S.draft?.id === song.id ? S.draft : S.songs.find((x) => x.id === song.id), entry);
    if (modal) { modal.close(); return; }
    delete sb.dataset.editing;
    showDetail(wrap, entry, { surface, saved: fresh, song: cur() });
  };
}
function afterVocabChange() {
  if (S.route.name === 'song') {
    if (S.mode === 'read') renderMain();
    renderHero();
    const n = $('.panel-tabs [data-tab="saved"] .n'); if (n) n.textContent = (cur()?.vocab || []).length;
    if (S.panelTab === 'saved') renderPanel();
  } else if (S.route.name === 'vocab') renderVocabPage();
}

/* ─── hover tooltip on saved words ─── */
let tipTimer = null;
function showTip(el) {
  clearTimeout(tipTimer);
  const song = cur(); const v = song?.vocab?.find((x) => x.id === el.dataset.vid); if (!v) return;
  const tip = $('#tip');
  tip.innerHTML = `<div class="w">${v.furigana ? rubyFromFurigana(v.furigana, v.word) : esc(v.word)}</div>
    <div class="rd">${esc(v.reading)}</div>
    ${v.meaningTh ? `<div class="th">${esc(v.meaningTh)}</div>` : ''}
    <div class="en">${esc(v.senses?.[0]?.glosses?.slice(0, 3).join('; ') || '')}</div>
    ${v.kanji?.length ? `<div class="kjs">${v.kanji.map((k) => `<span><b>${esc(k.c)}</b>${esc((k.meanings || []).slice(0, 2).join(', '))}</span>`).join('')}</div>` : ''}
    <div class="foot">クリックで詳細</div>`;
  tip.hidden = false;
  placeNear(tip, el.getBoundingClientRect());
}
function hideTip() { clearTimeout(tipTimer); const t = $('#tip'); if (t) t.hidden = true; }

/* ─── selection → lookup popup ─── */
function showSelPop(text, rect, furi = false) {
  const p = $('#selpop');
  p.innerHTML = `<button data-act="sel-lookup">${icon('search')} 「<b>${esc(text.length > 12 ? text.slice(0, 12) + '…' : text)}</b>」を検索</button>${furi ? `<button class="alt" data-act="sel-furi" title="選択した漢字に読みを追加">＋ふりがな</button>` : ''}`;
  p.dataset.text = text;
  p.hidden = false;
  placeNear(p, rect);
}
function hideSelPop() { const p = $('#selpop'); if (p) p.hidden = true; }
function handleSelection(e) {
  if (e.target.closest?.('#selpop')) return;
  hideSelPop();
  if (S.route.name !== 'song') return;
  let text = '', rect = null, furi = false;
  S.selCtx = null;
  const ta = e.target.closest?.('textarea.ta.jp');
  if (ta) {
    const raw = ta.value.slice(ta.selectionStart, ta.selectionEnd);
    text = stripMarkup(raw);
    S.selCtx = { ta, start: ta.selectionStart, end: ta.selectionEnd };
    furi = !/[\[［\n]/.test(raw) && [...raw].some(isKanji);
    const x = e.clientX ?? ta.getBoundingClientRect().left, y = e.clientY ?? ta.getBoundingClientRect().top;
    rect = { left: x, top: y - 6, bottom: y + 14, width: 0 };
  } else {
    const sel = getSelection();
    if (!sel.rangeCount || sel.isCollapsed) return;
    const node = sel.anchorNode?.nodeType === 3 ? sel.anchorNode.parentElement : sel.anchorNode;
    if (!node?.closest?.('#song-main .jp, .ex .ja, .wd-word')) return;
    const frag = sel.getRangeAt(0).cloneContents();
    frag.querySelectorAll('rt, rp').forEach((n) => n.remove());
    text = frag.textContent;
    rect = sel.getRangeAt(0).getBoundingClientRect();
  }
  text = text.replace(/\s+/g, '').trim();
  if (!text || text.length > 30 || !hasJa(text)) return;
  showSelPop(text, rect, furi);
}

/* ═══════════════ VOCAB PAGE ═══════════════ */
function renderVocabPage() {
  if (!S.loaded) { app.innerHTML = `<div class="boot"><div class="boot-mark">${icon('note')}</div></div>`; return; }
  const all = allVocab().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  let list = all;
  if (S.vsong) list = list.filter((v) => v.songId === S.vsong);
  if (S.vq) {
    const q = S.vq.toLowerCase();
    list = list.filter((v) => [v.word, v.reading, v.meaningTh, v.note, ...(v.senses || []).flatMap((s) => s.glosses)].some((x) => (x || '').toLowerCase().includes(q)));
  }
  const kanjiCount = new Set(all.flatMap((v) => kanjiOf(v.word))).size;
  app.innerHTML = `<div class="page">
    <div class="page-head"><p class="eyebrow">単語帳 · Vocabulary</p><h1>単語帳</h1>
      <p>全曲から保存した単語 ${all.length} 語 · 漢字 ${kanjiCount} 字</p></div>
    <div class="vocab-tools">
      <label class="search-box">${icon('search')}<input class="input" id="vq" placeholder="単語・読み・意味で検索" value="${esc(S.vq)}"></label>
      <select class="input" id="vsong"><option value="">すべての曲</option>${S.songs.filter((s) => s.vocab?.length).map((s) => `<option value="${s.id}" ${S.vsong === s.id ? 'selected' : ''}>${esc(s.title)} (${s.vocab.length})</option>`).join('')}</select>
    </div>
    ${list.length ? `<div class="vocab-grid">${list.map((v, i) => `<button class="card vcard" data-act="vocab-open" data-sid="${v.songId}" data-vid="${v.id}" style="animation-delay:${Math.min(i, 20) * 0.02}s">
      <div class="w">${v.furigana ? rubyFromFurigana(v.furigana, v.word) : esc(v.word)}</div>
      <div class="th">${esc(v.meaningTh || '—')}</div>
      <div class="en">${esc(v.senses?.[0]?.glosses?.slice(0, 2).join('; ') || '')}</div>
      <div class="song">${icon('music')} ${esc(v.songTitle)}</div></button>`).join('')}</div>`
      : `<div class="empty"><div class="big">単</div><h3>${all.length ? '該当する単語がありません' : 'まだ単語がありません'}</h3><p>${all.length ? '' : '曲を開いて歌詞の単語を選択し、検索・保存しましょう'}</p></div>`}
  </div>`;
  const vq = $('#vq');
  vq.addEventListener('input', debounce(() => { S.vq = vq.value; const p = vq.selectionStart; renderVocabPage(); const n = $('#vq'); n.focus(); n.setSelectionRange(p, p); }, 200));
  $('#vsong').onchange = (e) => { S.vsong = e.target.value; renderVocabPage(); };
}
function vocabModal(songId, vid) {
  const song = S.songs.find((s) => s.id === songId);
  const v = song?.vocab?.find((x) => x.id === vid); if (!v) return;
  openModal({
    title: `<span style="font-size:14px;color:var(--ink-3)">${icon('music')} <a href="#/song/${song.id}" style="color:var(--accent)">${esc(song.title)}</a></span>`,
    body: '<div id="vm"></div>',
    onMount: (m) => {
      showDetail($('#vm', m.el), v, { saved: v, song, modal: m });
      m.el.addEventListener('click', (e) => { if (e.target.closest('a[href^="#/song"]')) m.close(); });
    },
  });
}

/* ═══════════════ backup ═══════════════ */
function exportData() {
  download(`kashiyaku-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify({ app: 'utayaku', version: 1, songs: S.songs }, null, 2));
}
// เพลงที่ค้างอยู่ในโหมดทดลอง (localStorage ของเบราว์เซอร์นี้) — ไว้ย้ายขึ้น Firebase
function localSongs() {
  try { return Object.values(JSON.parse(localStorage.getItem('utayaku:songs')) || {}); } catch { return []; }
}
async function importLocal() {
  const songs = localSongs();
  if (!songs.length) return toast('お試しモードの曲はありません');
  const dup = songs.filter((s) => S.songs.some((x) => x.id === s.id)).length;
  if (!(await confirmDialog(`お試しモードの ${songs.length} 曲をオンラインに移行しますか？${dup ? `（既存の ${dup} 曲を上書き）` : ''} お試しモードのデータは削除されません`, { ok: '移行する' }))) return;
  try {
    for (const s of songs) await S.store.saveSong(s);
    toast(`${songs.length} 曲をオンラインに移行しました`, 'ok');
  } catch (e) { console.error(e); toast('移行に失敗しました: ' + (e.code || e.message), 'err'); }
}
function importData() {
  const inp = document.createElement('input');
  inp.type = 'file'; inp.accept = 'application/json,.json';
  inp.onchange = async () => {
    try {
      const data = JSON.parse(await inp.files[0].text());
      const songs = data.songs || [];
      if (!songs.length) return toast('ファイルに曲データがありません', 'err');
      const dup = songs.filter((s) => S.songs.some((x) => x.id === s.id)).length;
      if (!(await confirmDialog(`${songs.length} 曲をインポートしますか？${dup ? `（既存の ${dup} 曲を上書き）` : ''}`, { ok: 'インポート' }))) return;
      for (const s of songs) await S.store.saveSong(s);
      toast(`${songs.length} 曲をインポートしました`, 'ok');
    } catch (e) { console.error(e); toast('ファイルが正しくありません', 'err'); }
  };
  inp.click();
}

/* ═══════════════ global events ═══════════════ */
function bindGlobal() {
  document.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-act],[data-tab],[data-layout],[data-filter],[data-cand],[data-look]');
    if (!t) return;
    if (t.dataset.tab) { S.panelTab = t.dataset.tab; S.savedView = null; renderPanel(); return; }
    if (t.dataset.layout) { S.layout = t.dataset.layout; lsSet('layout', S.layout); renderMain(); return; }
    if (t.dataset.filter) { S.filter = t.dataset.filter; renderHome(); return; }
    if (t.dataset.cand != null) { S.lk.idx = +t.dataset.cand; renderPanel(); return; }
    if (t.dataset.look) {
      if (S.route.name === 'song') lookup(t.dataset.look);
      else { $('.modal-wrap [data-close]')?.click(); window.open(dict.links(t.dataset.look).jisho, '_blank', 'noopener'); }
      return;
    }
    const act = t.dataset.act;
    const card = t.closest('.sec-edit');
    const sec = card && S.draft?.sections.find((x) => x.id === card.dataset.sid);
    switch (act) {
      case 'theme': return toggleTheme();
      case 'usermenu': return userMenu(t);
      case 'signin': return signIn();
      case 'signout': $('.menu')?.remove(); await S.store.signOut(); return;
      case 'copyuid': navigator.clipboard?.writeText(S.user.uid); return toast('UID をコピーしました', 'ok');
      case 'newsong': $('.menu')?.remove(); return songInfoModal();
      case 'export': $('.menu')?.remove(); return exportData();
      case 'import-local': $('.menu')?.remove(); return importLocal();
      case 'import':
        if (S.route.name === 'song' && S.mode === 'edit' && !t.closest('.menu')) return importLyricsModal();
        $('.menu')?.remove(); return importData();
      case 'songinfo': return songInfoModal(cur());
      case 'delsong': {
        const s = cur();
        if (!(await confirmDialog(`「${esc(s.title)}」を翻訳・単語・コメントごと削除しますか？元に戻せません`, { danger: true, ok: '完全に削除' }))) return;
        saveNow.pending() && saveNow.flush();
        const id = s.id; S.draft = null;
        location.hash = '#/';
        await S.store.deleteSong(id);
        return toast('曲を削除しました');
      }
      case 'share': navigator.clipboard?.writeText(location.href.replace(/\/edit$/, '')); return toast('リンクをコピーしました', 'ok');
      case 'mode-read': location.hash = `#/song/${S.songId}`; return;
      case 'mode-edit': location.hash = `#/song/${S.songId}/edit`; return;
      case 'p-toggle': return S.player?.toggle();
      case 'p-back': return S.player?.nudge(-5);
      case 'p-fwd': return S.player?.nudge(5);
      case 'p-loop':
        S.loop = !S.loop;
        S.loopSid = S.activeSid || S.loopSid || cur()?.sections.find((x) => x.time != null)?.id;
        t.classList.toggle('on', S.loop);
        return toast(S.loop ? '現在のパートをリピート' : 'リピート解除');
      case 'follow': S.follow = !S.follow; lsSet('follow', S.follow); t.classList.toggle('on', S.follow); return;
      case 'seek': case 'goto': {
        const s = cur()?.sections.find((x) => x.id === t.dataset.sid);
        if (act === 'goto') document.getElementById('sec-' + t.dataset.sid)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        if (s?.time != null && S.player) { S.player.seek(s.time, true); if (S.loop) S.loopSid = s.id; }
        else if (act === 'seek') toast('このパートはタイミング未設定です');
        return;
      }
      case 'settime': {
        if (!S.player?.ready) return toast('動画がないか、まだ読み込み中です');
        sec.time = Math.round(S.player.time * 100) / 100;
        touch(); return;
      }
      case 'add-sec': case 'insert-sec': {
        const n = newSection(`パート ${S.draft.sections.length + 1}`);
        if (act === 'insert-sec') S.draft.sections.splice(+t.dataset.idx, 0, n); else S.draft.sections.push(n);
        touch(); renderMain();
        setTimeout(() => { const el = document.getElementById('sec-' + n.id); el?.scrollIntoView({ behavior: 'smooth', block: 'center' }); $('.ta.jp', el)?.focus(); }, 30);
        return;
      }
      case 'sec-up': case 'sec-down': {
        const a = S.draft.sections, i = a.indexOf(sec), j = act === 'sec-up' ? i - 1 : i + 1;
        if (j < 0 || j >= a.length) return;
        [a[i], a[j]] = [a[j], a[i]]; touch(); renderMain();
        document.getElementById('sec-' + sec.id)?.scrollIntoView({ block: 'center' });
        return;
      }
      case 'sec-del': {
        if ((sec.jp || sec.th) && !(await confirmDialog(`パート「${esc(sec.label || '無題')}」を削除しますか？`, { danger: true, ok: '削除' }))) return;
        S.draft.sections = S.draft.sections.filter((x) => x !== sec); touch(); renderMain(); return;
      }
      case 'cmt-toggle': {
        const sid = t.dataset.sid, box = document.getElementById('cmt-' + sid);
        if (S.openCmts.has(sid)) { S.openCmts.delete(sid); box.hidden = true; t.classList.remove('on'); }
        else { S.openCmts.add(sid); box.hidden = false; t.classList.add('on'); renderComments(sid); $('textarea', box)?.focus(); }
        return;
      }
      case 'cmt-del':
        if (!(await confirmDialog('このコメントを削除しますか？', { danger: true, ok: '削除' }))) return;
        try { await S.store.deleteComment(S.songId, t.dataset.cid); } catch { toast('削除に失敗しました', 'err'); }
        return;
      case 'panel-open': return openPanel();
      case 'panel-close': return closePanel();
      case 'sel-furi': { const c = S.selCtx; hideSelPop(); if (c) addFurigana(c); return; }
      case 'furi': S.furi = !S.furi; lsSet('furi', S.furi); return renderMain();
      case 'sync-start': return startSync();
      case 'sync-tap': return syncTap(e);
      case 'sync-exit': S.sync = null; renderMain(); return;
      case 'sync-restart': S.sync.ptr = 0; S.player?.seek(0, true); return renderSync($('#song-main'));
      case 'sync-clear':
        if (!(await confirmDialog('この曲のすべての行のタイミングを消去しますか？', { danger: true, ok: '消去' }))) return;
        S.draft.sections.forEach((x) => (x.lineTimes = []));
        S.sync.ptr = 0; touch(); return renderSync($('#song-main'));
      case 'sync-goto': {
        const L = syncLines(), k = +t.dataset.k, x = L[k];
        S.sync.ptr = k;
        const tt = lineTime(x.sec, x.i) ?? (L[k - 1] ? lineTime(L[k - 1].sec, L[k - 1].i) : null);
        if (tt != null) S.player?.seek(Math.max(0, tt - 2), true);
        return renderSync($('#song-main'));
      }
      case 'lt': { const tt = lineTime(sec, +t.dataset.li); if (tt != null) S.player?.seek(tt, true); return; }
      case 'join': case 'unjoin': {
        const i = +t.dataset.li, th = (sec.th || '').split('\n');
        while (th.length <= i) th.push('');
        let g = i;
        if (act === 'join') {
          g = i - 1; while (g > 0 && th[g].trim() === JOIN) g--;
          const mine = thOf(th[i]).trim();
          th[g] = [thOf(th[g]).trim(), mine].filter(Boolean).join(' ');
          th[i] = JOIN;
        } else th[i] = '';
        while (th.length && !th[th.length - 1].trim()) th.pop();
        sec.th = th.join('\n');
        rerenderCard(sec, `.thl[data-li="${g}"]`);
        touch(); return;
      }
      case 'jp-edit': {
        const editing = S.jpEdit.has(sec.id) || !(sec.jp || '').trim();
        if (editing) {
          if (!(sec.jp || '').trim()) { toast('先に歌詞を入力してください'); $('.ta.jp', card)?.focus(); return; }
          S.jpEdit.delete(sec.id); rerenderCard(sec, '.thl');
        } else { S.jpEdit.add(sec.id); rerenderCard(sec, '.ta.jp'); }
        return;
      }
      case 'sel-lookup': { const text = $('#selpop').dataset.text; hideSelPop(); getSelection().removeAllRanges(); return lookup(text, text); }
      case 'open-saved': S.savedView = t.dataset.vid; return renderPanel();
      case 'saved-back': S.savedView = null; return renderPanel();
      case 'audio': { const a = new Audio(t.dataset.src); a.play().catch(() => toast('音声を再生できません')); return; }
      case 'vocab-open': return vocabModal(t.dataset.sid, t.dataset.vid);
    }
  });

  // click highlighted word → open detail in panel
  document.addEventListener('click', (e) => {
    const w = e.target.closest('.vw'); if (!w || getSelection().toString()) return;
    hideTip(); S.savedView = w.dataset.vid; openPanel('saved');
  });
  document.addEventListener('mouseover', (e) => { const w = e.target.closest?.('.vw'); if (w) showTip(w); });
  document.addEventListener('mouseout', (e) => { if (e.target.closest?.('.vw')) tipTimer = setTimeout(hideTip, 80); });
  document.addEventListener('scroll', () => hideTip(), { passive: true, capture: true });

  document.addEventListener('mouseup', (e) => setTimeout(() => handleSelection(e), 10));
  document.addEventListener('keyup', (e) => { if (e.shiftKey && e.target.matches?.('textarea.ta.jp')) handleSelection(e); });
  document.addEventListener('touchend', (e) => setTimeout(() => handleSelection(e), 250));
  document.addEventListener('mousedown', (e) => { if (!e.target.closest('#selpop')) hideSelPop(); });

  $('#app').addEventListener('click', (e) => { if (e.target.id === 'panel-scrim') closePanel(); });

  // edit inputs
  document.addEventListener('input', (e) => {
    const f = e.target.dataset?.f; const card = e.target.closest('.sec-edit');
    if (!f || !card || !S.draft) return;
    const sec = S.draft.sections.find((x) => x.id === card.dataset.sid); if (!sec) return;
    if (f === 'time') return; // handled on change
    if (f === 'done') { sec.done = e.target.checked; e.target.closest('.done-check').classList.toggle('on', sec.done); }
    else if (f === 'thl') setThLine(sec, +e.target.dataset.li, e.target.value.replace(/\n/g, ' '));
    else {
      if (f === 'jp') shiftLines(sec, sec.jp || '', e.target.value);
      sec[f] = e.target.value;
    }
    if (e.target.tagName === 'TEXTAREA') autosize(e.target);
    if (f === 'jp' || f === 'thl') updateCount(sec);
    touch();
  });
  document.addEventListener('change', (e) => {
    if (e.target.id === 'p-rate') return S.player?.setRate(+e.target.value);
    if (e.target.dataset?.f !== 'time') return;
    const card = e.target.closest('.sec-edit'); const sec = S.draft?.sections.find((x) => x.id === card?.dataset.sid); if (!sec) return;
    sec.time = parseTime(e.target.value); e.target.value = sec.time != null ? fmtTime(sec.time, 2) : '';
    touch();
  });
  // comments submit
  document.addEventListener('submit', async (e) => {
    const form = e.target.closest('.cmt-form'); if (!form) return;
    e.preventDefault();
    const ta = $('textarea', form); const text = ta.value.trim(); if (!text || !S.user) return;
    const btn = $('button', form); btn.disabled = true;
    try {
      await S.store.addComment(S.songId, { sectionId: form.dataset.sid, text: text.slice(0, 1000), uid: S.user.uid, name: S.user.name, photo: S.user.photo || '', createdAt: Date.now() });
      ta.value = '';
    } catch (err) { console.error(err); toast('コメントの送信に失敗しました', 'err'); }
    btn.disabled = false;
  });
  document.addEventListener('paste', (e) => {
    const ta = e.target.closest?.('.thl'); if (!ta) return;
    const txt = e.clipboardData?.getData('text') || '';
    if (!/\n/.test(txt.trim())) return;
    e.preventDefault();
    const lines = txt.replace(/\r/g, '').split('\n').map((l) => l.trim()).filter(Boolean);
    const card = ta.closest('.sec-edit'), sec = S.draft.sections.find((x) => x.id === card.dataset.sid);
    const rows = $$('.thl', card), k0 = rows.indexOf(ta);
    lines.forEach((l, k) => { const r = rows[k0 + k]; if (!r) return; r.value = l; setThLine(sec, +r.dataset.li, l); autosize(r); });
    const over = k0 + lines.length - rows.length;
    updateCount(sec); touch();
    toast(over > 0 ? `貼り付けました · ${over} 行は入りきりませんでした` : `${lines.length} 行の訳を貼り付けました`, over > 0 ? '' : 'ok');
  });
  document.addEventListener('keydown', (e) => {
    if (e.target.classList?.contains('thl') && !e.isComposing) {
      const ta = e.target;
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); moveThl(ta, 1); return; }
      if (e.key === 'ArrowDown' && ta.selectionEnd === ta.value.length && moveThl(ta, 1)) { e.preventDefault(); return; }
      if (e.key === 'ArrowUp' && ta.selectionStart === 0 && moveThl(ta, -1)) { e.preventDefault(); return; }
    }
    if (e.target.closest?.('.cmt-form') && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); e.target.closest('.cmt-form').requestSubmit(); }
    if (S.route.name === 'song' && e.altKey && !e.ctrlKey) {
      const k = e.key.toLowerCase();
      if (k === 'k') { e.preventDefault(); S.player?.toggle(); }
      if (k === 'j') { e.preventDefault(); S.player?.nudge(-5); }
      if (k === 'l') { e.preventDefault(); S.player?.nudge(5); }
    }
    if (S.sync && S.mode === 'edit' && S.route.name === 'song' && !e.altKey && !e.ctrlKey && !e.target.matches?.('input, textarea, select') && !$('.modal-wrap')) {
      if (e.code === 'Space') { e.preventDefault(); document.activeElement?.blur?.(); if (!e.repeat) syncTap(e); return; }
      if (e.key === 'Backspace') { e.preventDefault(); syncUndo(); return; }
      if (e.key === 'Escape') { S.sync = null; renderMain(); return; }
    }
    if (e.key === 'Escape') { hideSelPop(); hideTip(); if (S.panelOpen && window.innerWidth < 1280 && !$('.modal-wrap')) closePanel(); }
  });
  window.addEventListener('beforeunload', () => saveNow.flush());
  // ทำให้ autosize ทำงานหลังฟอนต์โหลด
  document.fonts?.ready.then(() => $$('.ta, .se-note, .thl').forEach(autosize));
}

boot();
