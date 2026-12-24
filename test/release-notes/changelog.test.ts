import { describe, expect, it } from 'vitest';
import { insert, section } from '../../scripts/changelog.mjs';

const text = section({
  version: '2.0.0',
  date: '2026-12-24',
  note: { intro: 'Intro.', items: [{ title: 'Rooms', text: 'Walk.' }] },
  subjects: ['feat(site3d): :sparkles: walk with the keys (#1)', 'feat: ✨ say more', 'fix(ui): :bug: close', 'perf: faster', 'Merge something', 'chore: x'],
});

describe('changelog', () => {
  it('takes the notes of the game, the features by part, and counts the rest', () => {
    expect(text).toContain('## 2.0.0 (2026-12-24)\n\nIntro.\n\n- **Rooms:** Walk.');
    expect(text).toContain('- **general**\n  - Say more\n- **site3d**\n  - Walk with the keys (#1)');
    expect(text).toContain('Also 1 fixes and 1 performance changes.');
  });

  it('puts the newest first and replaces a section', () => {
    const old = insert('# Changelog\n\n', '1.1.0', '## 1.1.0 (2026-01-01)\n\nOld.\n');
    const once = insert(old, '2.0.0', text);
    expect(once.indexOf('## 2.0.0')).toBeLessThan(once.indexOf('## 1.1.0'));
    expect(insert(once, '2.0.0', text)).toBe(once);
  });
});
