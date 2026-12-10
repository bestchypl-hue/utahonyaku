// ฟุริงานะในเนื้อเพลง
//   漢字[かんじ]      → คันจิที่อยู่ติดกันก่อน [ ] ได้ฟุริงานะ
//   星空|夢[ゆめ]     → ใช้ | (หรือ ｜) กำหนดจุดเริ่มเอง เมื่อคันจิอยู่ติดกันหลายคำ
//   รองรับวงเล็บเต็มความกว้าง ［ ］ ด้วย
import { esc } from './util.js';

const KANJI = '\\u3400-\\u9fff\\uf900-\\ufaff々〆ヶ';
const FURI_RE = new RegExp(`(?:[|｜]([^|｜\\[［\\]］\\n]+?)|([${KANJI}]+))[\\[［]([^\\]］\\n]+)[\\]］]`, 'g');

export function parseFuri(text) {
  const segs = [];
  let last = 0, m;
  FURI_RE.lastIndex = 0;
  while ((m = FURI_RE.exec(text || ''))) {
    if (m.index > last) segs.push({ t: text.slice(last, m.index) });
    segs.push({ t: m[1] ?? m[2], r: m[3] });
    last = FURI_RE.lastIndex;
  }
  if (last < (text || '').length) segs.push({ t: text.slice(last) });
  return segs;
}

export const plainOf = (text) => parseFuri(text).map((s) => s.t).join('');
export const hasFuri = (text) => parseFuri(text).some((s) => s.r);

// นับจำนวนเสียง (โมระ) โดยประมาณ ใช้ถ่วงเวลาสีไล่คาราโอเกะ
//   คะนะ = 1 (ตัวเล็ก ゃゅょ ฯลฯ รวมกับตัวหน้า = 0), คันจิที่ไม่มีฟุริงานะ ≈ 2,
//   ตัวอักษรอังกฤษ ≈ 0.5, ตัวเลข = 1, เว้นวรรค/เครื่องหมาย = 0
const SMALL = 'ぁぃぅぇぉゃゅょゎゕゖァィゥェォャュョヮヵヶㇰㇱㇲㇳㇴㇵㇶㇷㇸㇹㇺㇻㇼㇽㇾㇿ';
const KANA_RE = /[ぁ-ゖゝゞァ-ヺー-ヾ]/;
const KANJI_ONE = new RegExp(`[${KANJI}]`);
export function moraOf(s) {
  let n = 0;
  for (const ch of s || '') {
    if (SMALL.includes(ch)) continue;
    if (KANA_RE.test(ch)) n += 1;
    else if (KANJI_ONE.test(ch) || ch.codePointAt(0) > 0xffff) n += 2;
    else if (/[A-Za-zＡ-Ｚａ-ｚ]/.test(ch)) n += 0.5;
    else if (/[0-9０-９]/.test(ch)) n += 1;
  }
  return n;
}

// ลบมาร์กอัปฟุริงานะที่ไม่ครบ (เช่น ตอนลากคลุมไม่หมด)
export const stripMarkup = (s) =>
  plainOf(s).replace(/[\[［][^\]］]*[\]］]?/g, '').replace(/[|｜\]］]/g, '');

/**
 * แปลงบรรทัดเนื้อเพลงเป็น HTML: ruby (ถ้าเปิดฟุริงานะ) + ไฮไลต์คำศัพท์ที่บันทึกไว้
 * คำศัพท์จับคู่กับข้อความที่ตัดมาร์กอัปแล้ว จึงทำงานได้แม้มีฟุริงานะกำกับ
 */
export function renderJP(line, vocab = [], showFuri = true) {
  const segs = parseFuri(line);
  const plain = segs.map((s) => s.t).join('');
  const owner = new Array(plain.length).fill(-1);
  const matchVid = [];
  const forms = [];
  for (const v of vocab) for (const f of v.forms || [v.word]) if (f && plain.includes(f)) forms.push([f, v.id]);
  if (forms.length) {
    forms.sort((a, b) => b[0].length - a[0].length);
    let i = 0;
    while (i < plain.length) {
      const hit = forms.find(([f]) => plain.startsWith(f, i));
      if (hit) {
        const k = matchVid.push(hit[1]) - 1;
        for (let j = 0; j < hit[0].length; j++) owner[i + j] = k;
        i += hit[0].length;
      } else i++;
    }
  }
  let out = '', open = -1, pos = 0;
  const to = (k) => {
    if (k === open) return;
    if (open >= 0) out += '</span>';
    if (k >= 0) out += `<span class="vw" data-vid="${matchVid[k]}">`;
    open = k;
  };
  let ruby = false;
  for (const s of segs) {
    if (s.r) {
      let k = -1;
      for (let j = pos; j < pos + s.t.length; j++) if (owner[j] >= 0) { k = owner[j]; break; }
      to(k);
      // คำที่มีฟุริงานะ = 1 หน่วย ถ่วงด้วยจำนวนเสียงของคำอ่าน (แม้ซ่อนฟุริงานะอยู่)
      const body = showFuri ? `<ruby>${esc(s.t)}<rp>(</rp><rt>${esc(s.r)}</rt><rp>)</rp></ruby>` : esc(s.t);
      if (showFuri) ruby = true;
      out += `<span class="k" data-w="${moraOf(s.r)}">${body}</span>`;
      pos += s.t.length;
    } else {
      // ตัวอักษรทีละหน่วย (รวมตัวเล็กอย่าง ゃ ゅ ょ เข้ากับตัวหน้า)
      let j = 0;
      while (j < s.t.length) {
        let n = /[\ud800-\udbff]/.test(s.t[j]) ? 2 : 1;
        while (j + n < s.t.length && SMALL.includes(s.t[j + n]) && owner[pos + n] === owner[pos]) n++;
        to(owner[pos]);
        const u = s.t.slice(j, j + n);
        out += `<span class="k" data-w="${moraOf(u)}">${esc(u)}</span>`;
        j += n; pos += n;
      }
    }
  }
  to(-1);
  return { html: out, ruby };
}
