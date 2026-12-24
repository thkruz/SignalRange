import parts from '@app/site3d/catalog/parts-catalog.json';
import type { PartsCatalog, SiteLayout } from '@app/site3d/layout/site-layout';
import { bareRoom } from './mission-equipment';
import layout from './shack.layout.json';
import own from './shack-parts.json';

/** Everything in the file: the room, the equipment of every mission and the places for a carried antenna */
export const shackFile = layout as unknown as SiteLayout;

/** The room before a mission puts anything out */
export const shackLayout = bareRoom(shackFile);

/** The shared catalog, with the parts that only this room has */
export const shackCatalog = { ...parts, ...own } as unknown as PartsCatalog;
