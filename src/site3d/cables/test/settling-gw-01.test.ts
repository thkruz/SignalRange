import file from '../../layout/gw-01.json';
import type { SiteLayout } from '../../layout/site-layout';
import { checkSettling } from './settling-checks';

checkSettling('GW-01', file as unknown as SiteLayout);
