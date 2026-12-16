import { sanitizeText, wasStripped } from '../../src/feedback/feedback-rules';

const intact = (s: string) => {
  const r = sanitizeText(s, 'player');
  return r.ok && r.text === s && !wasStripped(r.stripped);
};

describe('feedback rules: legitimate joiners and emoji', () => {
  it.each([
    ['woman technologist, medium skin', '\u{1F469}\u{1F3FD}\u200D\u{1F4BB}'],
    ['runner with tone and sign', '\u{1F3C3}\u{1F3FD}\u200D♀️'],
    ['red hair with tone', '\u{1F9D1}\u{1F3FB}\u200D\u{1F9B0}'],
    ['handshake with two tones', '\u{1F469}\u{1F3FD}\u200D\u{1F91D}\u200D\u{1F468}\u{1F3FF}'],
  ])('keeps a ZWJ after a skin-tone modifier: %s', (_n, s) => {
    expect(intact(s)).toBe(true);
  });

  it.each([
    ['England', '\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}'],
    ['Scotland', '\u{1F3F4}\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F}'],
    ['Wales', '\u{1F3F4}\u{E0067}\u{E0062}\u{E0077}\u{E006C}\u{E0073}\u{E007F}'],
  ])('keeps the %s subdivision flag', (_n, s) => {
    expect(intact(s)).toBe(true);
  });

  it('strips other tag characters, including a hidden payload inside a flag', () => {
    const payload = '\u{1F3F4}\u{E0068}\u{E0069}\u{E007F}';
    const r = sanitizeText(`x${payload}`, 'player');
    expect(r.ok && r.text).toBe('x\u{1F3F4}');
    expect(r.stripped.tags).toBe(3);
    const bare = sanitizeText('a\u{E0067}\u{E0062}b', 'player');
    expect(bare.ok && bare.text).toBe('ab');
    const noFlag = sanitizeText('a\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}b', 'player');
    expect(noFlag.ok && noFlag.text).toBe('ab');
  });

  it.each([
    ['Persian ZWNJ', 'می\u200Cخواهم'],
    ['Sinhala ZWJ', 'ශ්\u200Dරී'],
    ['Bengali ZWJ', 'র\u200D্য'],
    ['Devanagari ZWJ', 'क्\u200Dष'],
  ])('keeps %s between same-script letters without a risk flag', (_n, s) => {
    expect(intact(s)).toBe(true);
  });

  it('still strips a joiner between Latin letters, across scripts, or in a run', () => {
    for (const j of ['\u200C', '\u200D']) {
      const latin = sanitizeText(`a${j}b`, 'player');
      expect(latin.ok && latin.text).toBe('ab');
      expect(latin.stripped.zeroWidth).toBe(1);
      const mixed = sanitizeText(`م${j}a`, 'player');
      expect(mixed.ok && mixed.text).toBe('مa');
      const run = sanitizeText(`م${j}${j}خ`, 'player');
      expect(run.ok && run.text).toBe('مخ');
    }
  });

  it('rejects a message of only U+2800 as empty', () => {
    for (const s of ['⠀', '⠀⠀⠀', ' ⠀\n⠀ ']) {
      const r = sanitizeText(s, 'player');
      expect(r).toMatchObject({ ok: false, reason: 'empty' });
    }
    const mixed = sanitizeText('⠀hi', 'player');
    expect(mixed.ok).toBe(true);
  });
});

describe('feedback rules: joiner keep list follow-ups (#316)', () => {
  it.each([
    ['Persian ZWNJ after a vowel mark (mi-khahad)', 'می\u200Cخواهَ\u200Cم'],
    ['Persian ZWNJ after sukun (ketab-ha)', 'کتابْ\u200Cها'],
    ['Devanagari nukta base then halant ZWJ', 'क\u093C\u094D\u200D'],
    ['Devanagari NFC reorder: halant typed before nukta', 'क\u094D\u093C\u200D'.normalize('NFC')],
    ['Devanagari ZWNJ after halant at word end', 'क्\u200C'],
    ['Devanagari ZWJ after halant at word end', 'क्\u200D'],
    ['old Malayalam chillu encoding (n + virama + ZWJ) at word end', 'അവൻ'.replace('ൻ', 'ന്\u200D')],
    ['old Malayalam chillu mid-word', 'ന്\u200Dഅ'],
    ['Sinhala rakaransaya ZWJ', 'ශ්\u200Dරී'],
    ['Syriac ZWNJ between letters', 'ܐ\u200Cܒ'],
    ['Myanmar ZWNJ after asat', 'က်\u200Cက'],
    ['Myanmar ZWJ after stacker mid-word', 'က\u1039\u200Dက'],
    ['Khmer ZWNJ between letters', 'ក\u200Cខ'],
    ['Khmer ZWNJ after coeng mid-word', 'ក\u17D2\u200Cខ'],
    ['Devanagari ZWJ after halant before whitespace', 'क्\u200D क'],
    ['Devanagari ZWNJ after halant before punctuation', 'क्\u200C,'],
    ['Mongolian ZWJ between letters', '\u1820\u200D\u1821'],
    ['Mongolian ZWNJ between letters', '\u1820\u200C\u1821'],
    ['N\u2019Ko ZWNJ between letters', '\u07CA\u200C\u07CB'],
  ])('keeps %s', (_n, s) => {
    expect(intact(s)).toBe(true);
  });

  it.each([
    ['Latin pair', 'a\u200Db'],
    ['Latin pair ZWNJ', 'a\u200Cb'],
    ['Latin before a virama-less Devanagari', 'a\u200Dक'],
    ['Arabic letter into Latin', 'ب\u200Ca'],
    ['Arabic vowel mark into Latin', 'بَ\u200Ca'],
    ['Latin mark base then Arabic', 'aَ\u200Cب'],
    ['joiner at word end after an Indic letter (no virama)', 'क\u200D'],
    ['joiner after virama then Latin', 'क्\u200Da'],
    ['Myanmar letter into Latin', 'က\u200Da'],
    ['Khmer letter into Latin', 'ក\u200Ca'],
    ['Mongolian into Latin', '\u1820\u200Da'],
    ['Syriac into Latin', 'ܐ\u200Ca'],
    ['virama on a Latin base, joiner at end', 'a\u094D\u200D'],
    ['virama on a Latin base, then space', 'a\u094D\u200D b'],
    ['virama on a Latin base, mid-word (old hole)', 'a\u094D\u200Dक'],
    ['Khmer coeng on a Latin base', 'a\u17D2\u200C'],
    ['Myanmar stacker on a Latin base', 'a\u1039\u200D'],
    ['bare virama and joiner at text start', '\u094D\u200D'],
    ['Khmer coeng and joiner at word end', 'ក\u17D2\u200C'],
    ['Myanmar stacker and joiner at word end', 'က\u1039\u200D'],
    ['joiner after virama before a digit', 'क्\u200D1'],
    ['joiner after virama before an emoji', 'क्\u200D\u{1F600}'],
    ['second joiner after a virama', 'क्\u200D\u200Dक'],
    ['Inherited mark on a Latin base, virama path', 'a\u0951\u094D\u200Dक'],
    ['Mongolian FVS joiner chain', 'a\u180B\u200D\u180B\u200D\u180B\u200D\u180Bb'],
    ['Khmer inherent vowel joiner chain', 'a\u17B4\u200C\u17B4\u200D\u17B4\u200C\u17B4b'],
    ['Khmer coeng with inherent vowel chain', 'ក\u17D2\u200D\u17B4\u200D\u17B4\u200D\u17B4'],
    ['Mongolian FVS chain between Mongolian letters', '\u1820\u180B\u200D\u180C\u200D\u180D\u200D\u1821'],
  ])('still strips and flags %s', (_n, s) => {
    const r = sanitizeText(s, 'player');
    expect(r.ok).toBe(true);
    expect(wasStripped(r.stripped)).toBe(true);
    if (r.ok) expect(r.text).not.toMatch(/[\u200C\u200D]/u);
  });
});

describe('feedback rules: Inherited mark that is itself invisible', () => {
  it('keeps the ZWNJ after a CGJ on an Arabic base, but flags the CGJ', () => {
    const r = sanitizeText('ب\u034F\u200Cب', 'player');
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.text).toBe('ب\u200Cب');
    if (r.ok) expect(wasStripped(r.stripped)).toBe(true);
  });
});

describe('feedback rules: invisible neighbours never vouch for a joiner', () => {
  it('drops every joiner in a 10000-long Mongolian FVS chain', () => {
    const r = sanitizeText(`a${'\u180B\u200D'.repeat(10000)}`, 'developer');
    expect(r.ok).toBe(true);
    if (r.ok) expect(Array.from(r.text.matchAll(/[\u200C\u200D]/gu)).length).toBe(0);
  });
  it('accepts no invisible code point as a neighbour in U+0000-U+2FFFF', () => {
    const inv = /^[\p{Bidi_Control}\p{Default_Ignorable_Code_Point}\p{Cf}\u115F\u1160\u3164\uFFA0\u{E0000}-\u{E0FFF}]$/u;
    const hosts = ['\u0915', '\u0628', '\u1820', '\u1780', '\u1000'];
    const bad: string[] = [];
    for (let cp = 0; cp <= 0x2ffff; cp++) {
      if (cp >= 0xd800 && cp <= 0xdfff) continue;
      const c = String.fromCodePoint(cp);
      // Script=Inherited marks (CGJ, variation selectors) resolve to their base by design.
      if (!inv.test(c) || c === '\u200C' || c === '\u200D' || /^\p{Script=Inherited}$/u.test(c)) continue;
      for (const h of hosts) {
        for (const s of [`${h}${c}\u200D${h}`, `${h}\u200D${c}${h}`, `${h}${c}\u200C`]) {
          const r = sanitizeText(s, 'developer');
          if (r.ok && /[\u200C\u200D]/u.test(r.text)) bad.push(`${cp.toString(16)}:${h}`);
        }
      }
    }
    expect(bad).toEqual([]);
  });
});

// Per script: [name, base letter, script-specific mark (or Inherited mark where the script has none),
// following letter]. A joiner is legitimate only when the base, every mark and the next letter are
// of that script; every other host must behave as before the keep list existed (strip and flag).
const SCRIPT_TABLE: ReadonlyArray<readonly [string, string, string, string]> = [
  ['Arabic', '\u0628', '\u0610', '\u062E'],
  ['Arabic inherited mark', '\u0628', '\u064E', '\u062E'],
  ['Syriac', '\u0710', '\u0730', '\u0712'],
  ["N'Ko", '\u07CA', '\u07EB', '\u07CB'],
  ['Mongolian', '\u1820', '\u18A9', '\u1821'],
  ['Myanmar', '\u1000', '\u103A', '\u1001'],
  ['Khmer', '\u1780', '\u17B6', '\u1781'],
  ['Devanagari', '\u0915', '\u093E', '\u0916'],
  ['Bengali', '\u0995', '\u09BE', '\u0996'],
  ['Gurmukhi', '\u0A15', '\u0A3E', '\u0A16'],
  ['Gujarati', '\u0A95', '\u0ABE', '\u0A96'],
  ['Oriya', '\u0B15', '\u0B3E', '\u0B16'],
  ['Tamil', '\u0B95', '\u0BBE', '\u0B99'],
  ['Telugu', '\u0C15', '\u0C3E', '\u0C16'],
  ['Kannada', '\u0C95', '\u0CBE', '\u0C96'],
  ['Malayalam', '\u0D15', '\u0D3E', '\u0D16'],
  ['Sinhala', '\u0D9A', '\u0DCF', '\u0D9B'],
];
const FOREIGN_BASES: ReadonlyArray<readonly [string, string]> = [
  ['Latin', 'a'],
  ['Cyrillic', '\u0431'],
  ['Greek', '\u03B1'],
  ['Hebrew', '\u05D0'],
  ['Thai', '\u0E01'],
];

describe('feedback rules: a joiner is never kept on a foreign base, for every script', () => {
  for (const [name, base, mark, next] of SCRIPT_TABLE) {
    for (const j of ['\u200C', '\u200D']) {
      it(`${name}: keeps ${j === '\u200C' ? 'ZWNJ' : 'ZWJ'} only on a same-script base`, () => {
        const ok = sanitizeText(`${base}${mark}${j}${next}`, 'player');
        // Never weaker than before: where the joiner survives, nothing was flagged only for other reasons.
        if (ok.ok && ok.text.includes(j)) expect(wasStripped(ok.stripped)).toBe(false);
        for (const [fname, fbase] of FOREIGN_BASES) {
          for (const s of [
            `${fbase}${mark}${j}${next}`,
            `${fbase}${mark}${mark}${j}${next}`,
            `${fbase}${mark}${j}${mark}${j}${next}`,
            `${fbase}${mark}${j}${fbase}`,
            `${base}${mark}${j}${fbase}`,
          ]) {
            const r = sanitizeText(s, 'player');
            expect(r.ok, `${name} on ${fname}`).toBe(true);
            if (r.ok) {
              expect(r.text.includes(j), `${name} mark on ${fname} base keeps the joiner`).toBe(false);
              expect(wasStripped(r.stripped), `${name} on ${fname} flagged`).toBe(true);
            }
          }
        }
      });
      it(`${name}: strips ${j === '\u200C' ? 'ZWNJ' : 'ZWJ'} after an orphan mark and across scripts`, () => {
        for (const other of SCRIPT_TABLE) {
          if (other[0] === name || other[0].startsWith(name) || name.startsWith(other[0])) continue;
          for (const s of [`${other[1]}${mark}${j}${next}`, `${base}${mark}${j}${other[3]}`, `${other[1]}${other[2]}${j}${next}`]) {
            const r = sanitizeText(s, 'player');
            if (r.ok) {
              expect(r.text.includes(j), `${other[0]} / ${name}`).toBe(false);
              expect(wasStripped(r.stripped)).toBe(true);
            }
          }
        }
        const orphan = sanitizeText(`${mark}${j}${next}`, 'player');
        if (orphan.ok) {
          expect(orphan.text.includes(j)).toBe(false);
          expect(wasStripped(orphan.stripped)).toBe(true);
        }
      });
    }
  }

  it.each([
    ['Myanmar asat on Latin', 'a\u103A\u200C\u1000'],
    ['Myanmar asat run on Latin', `a${'\u103A\u200C'.repeat(5)}\u103A`],
    ['Khmer mark on Latin', 'x\u17B6\u200C\u1780'],
    ['Syriac mark on Latin', 'a\u0730\u200C\u0710'],
    ["N'Ko mark on Latin", 'a\u07EB\u200C\u07CA'],
    ['Mongolian mark on Latin', 'a\u18A9\u200D\u1820'],
    ['Myanmar mark on Khmer letter', '\u1780\u103A\u200D\u1000'],
    ['Arabic mark on Latin', 'a\u0610\u200C\u0628'],
    ['Devanagari mark on Latin', 'x\u093E\u200C\u0916'],
    ['orphan Devanagari mark', '\u093C\u200D\u093E'],
  ])('r3 finding: %s is stripped and flagged', (_n, s) => {
    const r = sanitizeText(s, 'player');
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.text).not.toMatch(/[\u200C\u200D]/u);
      expect(wasStripped(r.stripped)).toBe(true);
    }
  });
});

const VIRAMA_OF: Readonly<Record<string, string>> = {
  Myanmar: '\u1039',
  Khmer: '\u17D2',
  Devanagari: '\u094D',
  Bengali: '\u09CD',
  Gurmukhi: '\u0A4D',
  Gujarati: '\u0ACD',
  Oriya: '\u0B4D',
  Tamil: '\u0BCD',
  Telugu: '\u0C4D',
  Kannada: '\u0CCD',
  Malayalam: '\u0D4D',
  Sinhala: '\u0DCA',
};

const fbase0 = 'x';

const strippedAndFlagged = (s: string, label: string) => {
  const r = sanitizeText(s, 'player');
  if (!r.ok) return;
  expect(r.text, label).not.toMatch(/[\u200C\u200D]/u);
  expect(wasStripped(r.stripped), `${label} flagged`).toBe(true);
};

describe('feedback rules: a virama joiner walks back through marks to a same-script letter', () => {
  it.each([
    ['Latin, Khmer nikahit, coeng, ZWJ, Khmer KA', 'a\u17C6\u17D2\u200D\u1780'],
    ['no base: Khmer vowel E, coeng, ZWJ, Khmer KA', '\u17C1\u17D2\u200D\u1780'],
    ['Latin, Myanmar vowel I, virama, ZWJ, Myanmar KA', 'a\u102D\u1039\u200D\u1000'],
    ['no base: Myanmar vowel I, virama, ZWNJ, Myanmar KA', '\u102D\u1039\u200C\u1000'],
    ['Latin, Devanagari vowel I, virama, ZWJ, space', 'x\u093F\u094D\u200D '],
    ['Latin, nukta, virama, ZWJ at end', 'x\u093C\u094D\u200D'],
    ['no base: nukta, virama, ZWNJ, full stop', '\u093C\u094D\u200C.'],
    ['Latin, Malayalam vowel AA, virama, ZWJ at end', 'x\u0D3E\u0D4D\u200D'],
  ])('r4 finding: %s is stripped and flagged', (n, s) => {
    const r = sanitizeText(s, 'player');
    expect(r.ok).toBe(true);
    strippedAndFlagged(s, n);
  });

  for (const [name, , mark, next] of SCRIPT_TABLE) {
    const virama = VIRAMA_OF[name];
    if (!virama) continue;
    it(`${name}: foreign or missing base under mark + virama + joiner is stripped`, () => {
      for (const j of ['\u200C', '\u200D']) {
        for (const tail of [next, '', ' ', '.']) {
          for (const [fname, fbase] of FOREIGN_BASES) strippedAndFlagged(`${fbase}${mark}${virama}${j}${tail}`, `${name} on ${fname}`);
          strippedAndFlagged(`${mark}${virama}${j}${tail}`, `${name} with no base`);
          strippedAndFlagged(`${fbase0}${mark}${mark}${virama}${j}${tail}`, `${name} two marks on Latin`);
        }
      }
    });
  }
});

// Script of one code point, written apart from the production rules: 'Common' and 'Inherited' are not
// script-specific; anything outside the listed scripts gets a name of its own.
const SCRIPT_NAMES = [
  'Latin',
  'Greek',
  'Cyrillic',
  'Hebrew',
  'Thai',
  'Arabic',
  'Syriac',
  'Nko',
  'Mongolian',
  'Myanmar',
  'Khmer',
  'Devanagari',
  'Bengali',
  'Gurmukhi',
  'Gujarati',
  'Oriya',
  'Tamil',
  'Telugu',
  'Kannada',
  'Malayalam',
  'Sinhala',
  'Gothic',
  'Han',
  'Hangul',
  'Common',
  'Inherited',
] as const;
const SCRIPT_RES = SCRIPT_NAMES.map((n) => [n, new RegExp(`^\\p{Script=${n}}$`, 'u')] as const);
const scriptOf = (c: string): string => SCRIPT_RES.find(([, re]) => re.test(c))?.[0] ?? `other-${c.codePointAt(0)?.toString(16)}`;
const isMark = (c: string) => /^\p{M}$/u.test(c);
const isVisibleLetter = (c: string) => /^\p{L}$/u.test(c) && !/^[\p{Default_Ignorable_Code_Point}\p{Cf}]$/u.test(c);
const hex = (s: string) => Array.from(s, (c) => `U+${(c.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}`).join(' ');
const jcount = (t: string) => Array.from(t.matchAll(/[\u200C\u200D]/gu)).length;
const keptCount = (s: string) => {
  const r = sanitizeText(s, 'developer');
  return r.ok ? jcount(r.text) : 0;
};

/** Mulberry32: fixed seed, same strings on every run. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('feedback rules: generated strings never keep a joiner off a same-script letter', () => {
  it('holds for every kept joiner in 6000 seeded strings', () => {
    const scriptPools = SCRIPT_TABLE.map(([name, base, mark, next]) => [base, mark, next, ...(VIRAMA_OF[name] ? [VIRAMA_OF[name]] : [])]);
    const joiners = ['‌', '‍'];
    const shared = [
      'a',
      'x',
      'Z',
      '0',
      '7',
      ' ',
      '\u00A0',
      '\u3000',
      '.',
      ',',
      '!',
      '-',
      '\u200C',
      '\u200D',
      '\u200C',
      '\u200D',
      '\uFE00',
      '\uFE0F',
      '\u{E0100}',
      '\u034F',
      '\u0301',
      '\u093C',
      '\u{10330}',
      ...scriptPools.flat(),
    ];
    const next = rng(0x5eed);
    const pick = <T>(a: readonly T[]): T => a[Math.floor(next() * a.length)] as T;
    const failures: string[] = [];
    let generated = 0;
    let checked = 0;
    for (let n = 0; n < 6000; n++) {
      // Most of every string comes from one focus script plus joiners, so same-script joins occur often.
      const focus = pick(scriptPools);
      const len = 2 + Math.floor(next() * 6);
      let raw = '';
      for (let k = 0; k < len; k++) {
        const r = next();
        raw += r < 0.5 ? pick(focus) : r < 0.7 ? pick(joiners) : pick(shared);
      }
      generated += 1;
      const s = raw.normalize('NFC');
      const cps = Array.from(s);
      // Kept joiners among the first k: each decision reads only the text before the joiner and one
      // code point after it, so the prefix up to the joiner plus one code point decides the same way.
      let prevKept = 0;
      let total = 0;
      for (let k = 0; k < cps.length; k++) {
        if (cps[k] !== '\u200C' && cps[k] !== '\u200D') continue;
        const upTo = keptCount(cps.slice(0, k + 2).join(''));
        const kept = upTo > prevKept;
        prevKept = upTo;
        if (!kept) continue;
        total += 1;
        checked += 1;
        let b = k - 1;
        while (b >= 0 && isMark(cps[b] as string)) b -= 1;
        const letter = b >= 0 ? (cps[b] as string) : '';
        const scripts = new Set(
          cps
            .slice(Math.max(b, 0), k)
            .map(scriptOf)
            .filter((sc) => sc !== 'Common' && sc !== 'Inherited')
        );
        if (letter === '' || !isVisibleLetter(letter) || scripts.size !== 1) failures.push(`${hex(s)} (joiner #${k})`);
      }
      if (total !== keptCount(s)) failures.push(`${hex(s)} (prefix count ${total} vs whole ${keptCount(s)})`);
    }
    expect(failures).toEqual([]);
    expect(generated).toBe(6000);
    // The run is only meaningful if it reaches the keep paths often.
    expect(checked).toBeGreaterThan(300);
    console.info(`joiner invariant: ${generated} strings, ${checked} kept joiners checked`);
  });
});
