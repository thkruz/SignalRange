import parts from '@app/site3d/catalog/parts-catalog.json';
import type { PartsCatalog, SiteLayout } from '@app/site3d/layout/site-layout';
import layout from './shack.layout.json';
import own from './shack-parts.json';

export const shackLayout = layout as unknown as SiteLayout;

/** The shared catalog, with the parts that only this room has */
export const shackCatalog = { ...parts, ...own } as unknown as PartsCatalog;
