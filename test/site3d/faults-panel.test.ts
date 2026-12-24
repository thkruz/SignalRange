/**
 * @file faults-panel.test - The editor's panel for deliberate faults
 */
import { readFileSync } from 'node:fs';
import rawCatalog from '@app/site3d/catalog/parts-catalog.json';
import { FaultsPanel, idOf } from '@app/site3d/editor/faults-panel';
import type { PartsCatalog, SiteLayout } from '@app/site3d/layout/site-layout';
import { vi } from 'vitest';

const layout = JSON.parse(readFileSync('src/site3d/layout/vt-01.json', 'utf8')) as SiteLayout;

describe('the panel', () => {
  let part: string | undefined;
  let cable: string | undefined;
  let said: string[];
  let panel: FaultsPanel;
  let root: HTMLElement;
  const press = (name: string): void => [...root.querySelectorAll('button')].find((b) => b.textContent === name)?.click();
  const pick = (label: string, value: string): void => {
    const list = root.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`);
    if (!list) throw new Error(`no list ${label}`);
    list.value = value;
    list.dispatchEvent(new Event('change'));
  };
  const draw = (): void => root.replaceChildren(panel.panel());

  beforeEach(() => {
    [part, cable, said, root] = [undefined, undefined, [], document.createElement('div')];
    panel = new FaultsPanel(
      { layout: () => layout, chosenPart: () => part, chosenCable: () => cable, show: () => undefined, say: (text) => said.push(text), redraw: draw },
      rawCatalog as unknown as PartsCatalog
    );
    draw();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('makes a variant with the three kinds of fault, and says what each one does', () => {
    const before = JSON.stringify(layout);
    expect(panel.variantFor('VT-01')).toBeUndefined();
    press('New variant');
    cable = 'link-48';
    draw();
    press('Take this cable away');
    cable = 'link-59';
    draw();
    pick('Wrong port for the plug', 'to gpsdo.A:10 MHz out 3');
    [part, cable] = ['net-switch.A', undefined];
    draw();
    press('Take the power from this part');
    expect(panel.variantFor('VT-01')?.faults).toEqual([
      { kind: 'missing-cable', cable: 'link-48' },
      { kind: 'wrong-port', cable: 'link-59', end: 'to', port: 'gpsdo.A:10 MHz out 3' },
      { kind: 'no-power', part: 'net-switch.A' },
    ]);
    expect(panel.trouble()).toBeUndefined();
    expect([...root.querySelectorAll('li small')].map((s) => s.textContent)).toEqual([
      'Room and simulation',
      'Room and simulation',
      expect.stringMatching(/^.+ \(net-switch\.A\) is dark\.$/u),
    ]);
    expect(root.querySelector('h2')?.textContent).toBe('Deliberate faults (3)');
    expect(JSON.stringify(layout)).toBe(before);
  });

  it('makes one outlet of a power strip dead', () => {
    press('New variant');
    part = 'pdu.A';
    draw();
    pick('Dead outlet', 'pdu.A:Outlet 6');
    expect(panel.variantFor('VT-01')?.faults).toEqual([{ kind: 'dead-outlet', port: 'pdu.A:Outlet 6' }]);
    expect(panel.trouble()).toBeUndefined();
    expect(root.querySelector('li')?.textContent).toMatch(/^Dead outlet: .+, Outlet 6.*Room and simulation$/u);
  });

  it('says that the other cord feeds the unit on a dead outlet', () => {
    press('New variant');
    part = 'pdu.A';
    draw();
    pick('Dead outlet', 'pdu.A:Outlet 4');
    expect(root.querySelector('li small')?.textContent).toBe('The other power cord still feeds this unit');
  });

  it('says what the signal does in the wrong port, after a test run', () => {
    press('New variant');
    const link = layout.cables.find((c) => c.from === 'tx-modem.1:Transmit IF out (J7)');
    cable = link?.id;
    draw();
    pick('Wrong port for the plug', 'to if-hybrid:Combiner monitor');
    expect(root.querySelector('li p')?.textContent).toBe('Play this layout to measure the signal in this cable.');
    panel.measured({ 'tx-modem.1:Transmit IF out (J7)': { signalClass: 'IF', levelDbm: -15 } });
    draw();
    expect(root.querySelector('li p')?.textContent).toBe('Signal: -15.0 dBm. This port is an output. Damage unknown: no published limit.');
  });

  it('opens a variant of this station, and says when the server cannot save it', async () => {
    vi.stubGlobal('fetch', () => Promise.resolve(new Response('no', { status: 404 })));
    pick('Fault variant to open', 'gps-antenna-wrong-port');
    expect(root.textContent).toContain('Wrong port');
    press('Save variant');
    await vi.waitFor(() => expect(said.at(-1)).toContain('not saved: this server cannot save (404)'));
  });

  it.each<[string, Partial<Record<'part' | 'cable', string>>]>([
    ['a ground cable', { cable: layout.cables.find((c) => c.kind === 'ground')?.id }],
    ['a network cable', { cable: layout.cables.find((c) => c.kind === 'lan')?.id }],
    ['a chair', { part: 'office-chair.1' }],
    ['the second clock', { part: 'gpsdo.B' }],
    ['a power strip outlet of the redundancy controller', { cable: layout.cables.find((c) => c.to === 'redundancy-controller:AC in 1')?.id }],
  ])('offers no fault for %s', (_, chosen) => {
    press('New variant');
    [part, cable] = [chosen.part, chosen.cable];
    draw();
    expect(root.textContent).toContain('There is no fault to add here.');
    expect(root.querySelectorAll('select')).toHaveLength(0);
  });

  it('opens an old variant with a fault that is no longer offered, removes it, and saves either way', async () => {
    const ground = layout.cables.find((c) => c.kind === 'ground')?.id ?? '';
    const old = {
      version: 1,
      name: 'Old one',
      station: 'VT-01',
      faults: [
        { kind: 'missing-cable', cable: ground },
        { kind: 'missing-cable', cable: 'link-48' },
      ],
    };
    vi.stubGlobal('fetch', (_: string, init?: RequestInit) =>
      Promise.resolve(new Response(JSON.stringify(init?.method === 'POST' ? { file: 'old.json' } : { old }), { headers: { 'Content-Type': 'application/json' } }))
    );
    await panel.load();
    draw();
    pick('Fault variant to open', 'old');
    expect([...root.querySelectorAll('li small')].map((s) => s.textContent)).toEqual(['Has no effect in this version', 'Room and simulation']);
    expect(panel.trouble()).toBeUndefined();
    press('Save variant');
    await vi.waitFor(() => expect(said.at(-1)).toContain('Saved as'));
    press('Remove fault');
    expect(panel.variantFor('VT-01')?.faults).toEqual([{ kind: 'missing-cable', cable: 'link-48' }]);
  });

  it('makes a file name of a name', () => {
    expect(idOf('  GPS cable, wrong port! ')).toBe('gps-cable-wrong-port');
    expect(idOf('???')).toBe('');
  });
});
