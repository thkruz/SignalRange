/**
 * Missions begin at the computer, not on foot in the 3D rooms, and a test machine without a graphics card is not asked
 * about it. A spec about the rooms sets this back to { cookies: [], origins: [] }.
 */
export const START_STATE = {
  cookies: [
    { name: 'sr-start', value: 'seated' },
    { name: 'sr-graphics', value: 'software' },
  ].map((cookie) => ({ ...cookie, domain: '127.0.0.1', path: '/', expires: -1, httpOnly: false, secure: false, sameSite: /** @type {const} */ ('Lax') })),
  origins: [],
};
