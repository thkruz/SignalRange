import { describe, expect, it } from 'vitest';
import catalogFile from '../../src/site3d/catalog/parts-catalog.json';
import { canConnect } from '../../src/site3d/layout/connect';
import type { PartsCatalog, PortType, SiteLayout } from '../../src/site3d/layout/site-layout';
import { cableTrouble } from '../../src/site3d/layout/validate';
import layoutFile from '../../src/site3d/layout/vt-01.json';

const layout = layoutFile as unknown as SiteLayout;
const catalog = catalogFile as unknown as PartsCatalog;
const port = (model: string, label: string): PortType => catalog[model].ports.find((p) => p.label === label) as PortType;

describe('the pad between the coupler and the analyzer selector', () => {
  const sample = port('coupler', 'Sample port');
  const selector = port('analyzer-selector', 'Transmit sample in');

  it('joins the C-band sample port and the input of the selector', () => {
    expect(canConnect(sample, port('pad-20db', 'Input')).ok).toBe(true);
    expect(canConnect(port('pad-20db', 'Output'), selector).ok).toBe(true);
  });

  it('leaves no problem at the two cables of the station', () => {
    expect(JSON.stringify(cableTrouble(layout, catalog))).not.toMatch(/link-5[67]\b/u);
  });

  it('still shows a really wrong connection', () => {
    expect(canConnect(port('pad-20db', 'Output'), port('net-switch', 'Console port')).ok).toBe(false);
    // Two outputs, and an L-band input fed with C band without the pad
    expect(canConnect(sample, selector).ok).toBe(false);
  });
});
