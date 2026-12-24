import type { SiteLayout } from '../../layout/site-layout';
import file from '../../layout/vt-01.json';
import { checkSettling } from './settling-checks';

checkSettling('VT-01', file as unknown as SiteLayout);
