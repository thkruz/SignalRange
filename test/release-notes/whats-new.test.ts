import { existsSync, readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { compareVersions, LAST_VERSION_KEY, markVersionSeen, RELEASE_NOTES, type ReleaseNotes, renderNotes, unseenNotes } from '../../src/release-notes/whats-new';

const note = (version: string): ReleaseNotes => ({ version, intro: `Intro ${version}`, items: [{ title: 'A', text: '<b>B</b>' }] });
const all = [note('2.1.0'), note('2.0.0'), note('1.1.0')];
const versions = (current: string): string[] => unseenNotes(current, all).map((n) => n.version);

describe('what is new', () => {
  beforeEach(() => localStorage.clear());

  it('compares versions by number', () => {
    expect(compareVersions('2.10.0', '2.9.0')).toBeGreaterThan(0);
    expect(compareVersions('1.1.0', '2.0.0')).toBeLessThan(0);
    expect(compareVersions('2.0.0-beta.1', '2.0.0')).toBe(0);
  });

  it('shows nothing to a new player', () => {
    localStorage.setItem('unrelated', '1');
    expect(versions('2.0.0')).toEqual([]);
  });

  it.each(['__SR_AUDIO__', 'sb-auth'])('knows a player of an older version by %s and shows the newest notes only', (key) => {
    localStorage.setItem(key, '{}');
    expect(versions('2.0.0')).toEqual(['2.0.0']);
  });

  it('shows every version since the last visit, once', () => {
    localStorage.setItem(LAST_VERSION_KEY, '1.1.0');
    expect(versions('2.1.0')).toEqual(['2.1.0', '2.0.0']);
    markVersionSeen('2.1.0');
    expect(versions('2.1.0')).toEqual([]);
  });

  it('keeps notes of a later version back, and escapes the text', () => {
    localStorage.setItem(LAST_VERSION_KEY, '1.1.0');
    expect(versions('1.1.1')).toEqual([]);
    expect(renderNotes([note('2.0.0')], '1.1.0')).toContain('2.0.0 (draft, not released)');
    expect(renderNotes([note('2.0.0')], '2.0.0')).toContain('&lt;b&gt;B&lt;/b&gt;');
  });

  it('shows the picture of a version, and the file is there', () => {
    const { image } = RELEASE_NOTES[0];
    expect(renderNotes(RELEASE_NOTES, '2.0.0')).toContain(`<img src="${image?.src}" alt="`);
    expect(existsSync(`public${image?.src}`)).toBe(true);
    expect(renderNotes([note('2.0.0')], '2.0.0')).not.toContain('<img');
  });

  it('is newest first, and the version in package.json is not a draft', () => {
    const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
    const sorted = [...RELEASE_NOTES].sort((a, b) => compareVersions(b.version, a.version));
    expect(RELEASE_NOTES).toEqual(sorted);
    expect(RELEASE_NOTES.find((n) => n.version === version)?.draft ?? false).toBe(false);
  });
});
