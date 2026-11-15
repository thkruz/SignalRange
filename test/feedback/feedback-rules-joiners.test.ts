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
