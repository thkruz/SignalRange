import type { SiteLayout } from './site-layout';

const lines = (values: readonly unknown[], pad: string): string => (values.length ? `[\n${values.map((v) => `${pad}  ${JSON.stringify(v)}`).join(',\n')}\n${pad}]` : '[]');

/** The file of a layout, one thing to a line, so that moving a lamp changes one line */
export function layoutText(layout: SiteLayout): string {
  const racks = layout.racks.map(({ units, ...rack }) => `    ${JSON.stringify(rack).slice(0, -1)},"units":${lines(units, '    ')}}`);
  const outside = Object.entries(layout.outside).map(([id, end]) => `    ${JSON.stringify(id)}: ${JSON.stringify(end)}`);
  const shape = Object.entries(layout.shape ?? {}).map(([name, value]) => `    ${JSON.stringify(name)}: ${JSON.stringify(value)}`);

  return `{
  "version": ${layout.version},
  "station": ${JSON.stringify(layout.station)},${layout.like === undefined ? '' : `\n  "like": ${JSON.stringify(layout.like)},`}
  "rooms": ${lines(layout.rooms, '  ')},
  "racks": [${racks.length ? `\n${racks.join(',\n')}\n  ` : ''}],
  "items": ${lines(layout.items, '  ')},
  "cables": ${lines(layout.cables, '  ')},
  "routes": ${lines(layout.routes, '  ')},${layout.titles ? `\n  "titles": ${JSON.stringify(layout.titles)},` : ''}
  "outside": {${outside.length ? `\n${outside.join(',\n')}\n  ` : ''}},
  "spots": ${lines(layout.spots, '  ')}${shape.length ? `,\n  "shape": {\n${shape.join(',\n')}\n  }` : ''}${layout.fittings ? `,\n  "fittings": ${JSON.stringify(layout.fittings)}` : ''}
}
`;
}
