/** The legal pages are on the home site */
export const PRIVACY_URL = 'https://signalrange.space/privacy';
export const TERMS_URL = 'https://signalrange.space/terms';

/** Opens in a new tab, so that a mission in progress stays where it is */
export const legalLink = (url: string, text: string, className = ''): string =>
  `<a${className ? ` class="${className}"` : ''} href="${url}" target="_blank" rel="noopener noreferrer">${text}</a>`;
