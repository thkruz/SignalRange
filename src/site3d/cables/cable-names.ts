import type { CableKind, PartsCatalog, SiteLayout } from '../layout/site-layout';

/** What a player reads about a cable: what it is, and the two things it joins */
export interface CableName {
  name: string;
  from: string;
  to: string;
}

const KINDS: Record<CableKind, string> = {
  data: 'Data cable',
  tx: 'Transmit coax',
  power: 'Power cord',
  waveguide: 'Waveguide',
  rx: 'Receive coax',
  ref: '10 MHz reference coax',
  control: 'Control cable',
  lan: 'Network cable',
  stack: 'Switch stacking cable',
  fiber: 'Fiber',
  rf: 'RF coax',
  dc: 'DC cable',
  ground: 'Ground wire',
  video: 'Video cable',
  usb: 'USB cable',
  audio: 'Audio cable',
  probe: 'Probe cable',
};

/** `hpa.A:Mains inlet` is "High power amplifier A, Mains inlet" */
function endName(layout: SiteLayout, catalog: PartsCatalog, ref: string): string {
  const at = ref.indexOf(':');
  const [part, port] = at < 0 ? [ref, ''] : [ref.slice(0, at), ref.slice(at + 1)];
  if (part.startsWith('@')) {
    return layout.outside[part.slice(1)]?.name ?? part.slice(1);
  }
  const model = [...layout.racks.flatMap((r) => r.units), ...layout.items].find((p) => p.part === part)?.model ?? part.split('.')[0];
  const tag = part.includes('.') ? ` ${part.slice(part.indexOf('.') + 1)}` : '';

  const own = layout.titles?.[part];

  return `${own ?? `${catalog[model]?.title ?? model}${tag}`}${port ? `, ${port}` : ''}`;
}

export function cableName(layout: SiteLayout, catalog: PartsCatalog, id: string): CableName | undefined {
  const link = layout.cables.find((c) => c.id === id);

  return link && { name: KINDS[link.kind], from: endName(layout, catalog, link.from), to: endName(layout, catalog, link.to) };
}
