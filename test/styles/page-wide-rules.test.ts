import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const CSS = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.css'));

describe('style rules that search the page', () => {
  /*
   * body:has(.x) .y makes the browser look at every .y again after any change of text on the page. The rules for the
   * rooms did that and cost 6 ms a frame on the RX Analysis page: put a class on the body instead.
   */
  it('no rule asks the body whether the station rooms are there', () => {
    expect(CSS.length).toBeGreaterThan(50);
    const slow = CSS.filter((file) => /(?:body|html|:root):has\([^)]*station-room[^.\])]*[[)\]]/u.test(readFileSync(join('src', file), 'utf8').replace(/\/\*[\s\S]*?\*\//gu, '')));
    expect(slow).toEqual([]);
  });

  it('no rule asks a label whether its box is ticked: the words after the box can ask the box', () => {
    const slow = CSS.filter((file) => /:has\((?:> )?input:checked\) > span/u.test(readFileSync(join('src', file), 'utf8')));
    expect(slow).toEqual([]);
  });
});
