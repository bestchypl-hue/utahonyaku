// พจนานุกรม: Jotoba (คำ/ประโยค/คันจิ), kanjiapi.dev (คำอื่นที่มีคันจิ), MyMemory (แปลอังกฤษ→ไทยอัตโนมัติ)
const JOTOBA = 'https://jotoba.de';
const mem = new Map();

function cached(key, fn) {
  if (mem.has(key)) return mem.get(key);
  const p = fn().catch((e) => { mem.delete(key); throw e; });
  mem.set(key, p);
  return p;
}

async function jpost(kind, query) {
  const r = await fetch(`${JOTOBA}/api/search/${kind}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, language: 'English', no_english: false }),
  });
  if (!r.ok) throw new Error('jotoba ' + r.status);
  return r.json();
}

const POS = {
  Noun: 'คำนาม', Verb: 'คำกริยา', Adjective: 'คำคุณศัพท์', Adverb: 'คำวิเศษณ์', AdverbTo: 'คำวิเศษณ์ (と)',
  Expr: 'สำนวน', Particle: 'คำช่วย', Pronoun: 'สรรพนาม', Conjunction: 'คำเชื่อม', Interjection: 'คำอุทาน',
  Suffix: 'ปัจจัย (ต่อท้าย)', Prefix: 'อุปสรรค (นำหน้า)', Counter: 'ลักษณนาม', Numeric: 'ตัวเลข',
  Auxilary: 'คำช่วย', AuxilaryVerb: 'กริยานุเคราะห์', AuxilaryAdj: 'คุณศัพท์นุเคราะห์', Copula: 'คำเชื่อม (だ)',
  Unclassified: '',
};
const SUB = {
  Ichidan: 'กลุ่ม 2', Godan: 'กลุ่ม 1', Transitive: 'สกรรมกริยา', Intransitive: 'อกรรมกริยา',
  Keiyoushi: 'い-adj', Na: 'な-adj', No: 'の-adj', Suru: 'する', SuruIncluded: 'する', SuruSpecial: 'する',
  Kuru: 'くる', Irregular: 'ผันพิเศษ', Normal: '', Pren: '連体詞', Taru: 'たる', Ku: 'く', Shiku: 'しく',
};

function posLabel(p) {
  if (typeof p === 'string') return POS[p] ?? p;
  const [k, v] = Object.entries(p || {})[0] || [];
  if (!k) return '';
  if (k === 'Verb' && (v === 'Transitive' || v === 'Intransitive')) return SUB[v];
  const base = POS[k] ?? k;
  let sub = '';
  if (typeof v === 'string') sub = SUB[v] ?? v;
  else if (v && typeof v === 'object') {
    const [k2, v2] = Object.entries(v)[0] || [];
    sub = (SUB[k2] ?? k2 ?? '') + (k2 === 'Godan' && typeof v2 === 'string' ? ` (〜${godanEnd(v2)})` : '');
  }
  return sub ? `${base} · ${sub}` : base;
}
const GODAN = { Bu: 'ぶ', Gu: 'ぐ', Ku: 'く', Mu: 'む', Nu: 'ぬ', Ru: 'る', Su: 'す', Tsu: 'つ', U: 'う', IkuYuku: 'く', RuIrreg: 'る', USpecial: 'う', Aru: 'る' };
const godanEnd = (v) => GODAN[v] || v.toLowerCase();

function flagsOf(senses) {
  const s = JSON.stringify(senses);
  return { verb: s.includes('"Verb"'), iadj: s.includes('Keiyoushi') };
}

function normWord(w) {
  const rd = w.reading || {};
  const senses = (w.senses || []).map((s) => ({
    glosses: s.glosses || [],
    pos: [...new Set((s.pos || []).map(posLabel).filter(Boolean))],
  }));
  return {
    word: rd.kanji || rd.kana,
    reading: rd.kana || '',
    furigana: rd.furigana || '',
    common: !!w.common,
    senses,
    pitch: (w.pitch || []).map((p) => ({ part: p.part, high: !!p.high })),
    audio: w.audio ? JOTOBA + w.audio : '',
    flags: flagsOf(w.senses || []),
  };
}
function normKanji(k) {
  return {
    c: k.literal, meanings: k.meanings || [], on: k.onyomi || [], kun: k.kunyomi || [],
    jlpt: k.jlpt || null, strokes: k.stroke_count || null, grade: k.grade || null,
  };
}

export function searchWords(q) {
  return cached('w:' + q, async () => {
    const d = await jpost('words', q);
    return { words: (d.words || []).map(normWord), kanji: (d.kanji || []).map(normKanji) };
  });
}

export function sentences(q) {
  return cached('s:' + q, async () => {
    const d = await jpost('sentences', q);
    return (d.sentences || []).slice(0, 5).map((s) => ({ jp: s.content, furigana: s.furigana, en: s.translation || s.eng }));
  });
}

export function kanjiInfo(c) {
  return cached('k:' + c, async () => {
    const r = await fetch(`https://kanjiapi.dev/v1/kanji/${encodeURIComponent(c)}`);
    if (!r.ok) throw new Error('kanjiapi');
    const k = await r.json();
    return { c, meanings: k.meanings || [], on: k.on_readings || [], kun: k.kun_readings || [], jlpt: k.jlpt || null, strokes: k.stroke_count || null, grade: k.grade || null };
  });
}

export function kanjiWords(c) {
  return cached('kw:' + c, async () => {
    const r = await fetch(`https://kanjiapi.dev/v1/words/${encodeURIComponent(c)}`);
    if (!r.ok) throw new Error('kanjiapi');
    const list = await r.json();
    const out = [], seen = new Set();
    for (const w of list) {
      const v = (w.variants || []).find((x) => x.written?.includes(c)) || (w.variants || [])[0];
      if (!v || seen.has(v.written)) continue;
      seen.add(v.written);
      out.push({
        word: v.written, reading: v.pronounced,
        gloss: (w.meanings?.[0]?.glosses || []).slice(0, 2).join('; '),
        score: (v.priorities || []).length,
      });
    }
    out.sort((a, b) => b.score - a.score || a.word.length - b.word.length);
    return out;
  });
}

export function toThai(text) {
  return cached('th:' + text, async () => {
    const r = await fetch(`https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=en|th`);
    const d = await r.json();
    const t = d?.responseData?.translatedText || '';
    if (!t || /MYMEMORY|QUERY LENGTH|INVALID|PLEASE SELECT/i.test(t)) return '';
    return t;
  });
}

export const links = (w) => ({
  jisho: `https://jisho.org/search/${encodeURIComponent(w)}`,
  weblio: `https://www.weblio.jp/content/${encodeURIComponent(w)}`,
  gtrans: `https://translate.google.com/?sl=ja&tl=th&text=${encodeURIComponent(w)}`,
});
