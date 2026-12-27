/** `sr-cables=model` shows the cables that are part of the room models instead of the routed ones, to compare the two */
export const CABLES_COOKIE = 'sr-cables';

export const areCablesRouted = (cookies: string): boolean => !cookies.split(';').some((c) => c.trim() === `${CABLES_COOKIE}=model`);
