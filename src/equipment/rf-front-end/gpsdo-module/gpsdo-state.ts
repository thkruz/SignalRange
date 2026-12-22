import { Gpsdo, type GpsdoState } from '@klgs/equipment';

export type GPSDOState = GpsdoState;

/** A warmed-up unit locked to GNSS */
export const defaultGpsdoState: GPSDOState = Gpsdo.defaultState();
