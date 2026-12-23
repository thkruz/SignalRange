import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CableLink, SiteLayout } from '../../layout/site-layout';
import type { CableRoute } from '../format';
import { fromLegacy, type LegacyLinks, type LegacyModel, type LegacyPlan, lookupPorts } from '../legacy-plan';
import type { CableInput } from '../route-cables';
import { VT01_FITTINGS, vt01Routes } from '../vt01-routes';

const ART = join(process.cwd(), 'src/private/art/equipment');
/** The art folder is a private submodule and its models are built, so a public checkout has neither */
export const hasArt = existsSync(join(ART, 'models/hpa.json')) && existsSync(join(ART, 'layout.json'));

const json = <T>(file: string): T => JSON.parse(readFileSync(join(ART, file), 'utf8')) as T;

export type Station = SiteLayout & { routes: readonly CableRoute[] };

export function loadVt01(): { station: Station; input: (s: Station) => CableInput; models: Record<string, LegacyModel> } {
  const plan = json<LegacyPlan>('layout.json');
  const models = Object.fromEntries(
    readdirSync(join(ART, 'models'))
      .filter((f) => f.endsWith('.json'))
      .map((f) => [f.slice(0, -5), json<LegacyModel>(`models/${f}`)])
  );
  const { layout, catalog } = fromLegacy(plan, json<LegacyLinks>('connections.json'), models);
  const brushes = layout.racks[0].units.filter((u) => u.model === 'brush-panel').map((u) => u.part);
  const station: Station = { ...layout, routes: vt01Routes(layout.racks[0].id, brushes) };

  return { station, models, input: (s) => ({ layout: s, placement: lookupPorts(s, catalog, models), fittings: VT01_FITTINGS }) };
}

export const withLinks = (s: Station, cables: readonly CableLink[]): Station => ({ ...s, cables });
