/**
 * @file draft-rooms.test - A test run is the normal game with another layout, and nothing more
 */
import { useDraft } from '@app/site3d/play/draft-rooms';
import { SITES } from '@app/site3d/sites';
import { describe, expect, it } from 'vitest';

describe('useDraft', () => {
  it('gives the station the draft in place of the built layout', async () => {
    const site = Object.values(SITES)[0];
    const built = await site.layout();
    const draft = { ...built, racks: built.racks.slice(1) };
    useDraft({ site: Object.keys(SITES)[0], layoutText: JSON.stringify(draft) } as never);
    expect(await site.layout()).toEqual(draft);
  });
});
