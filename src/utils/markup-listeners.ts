/**
 * @file markup-listeners - What used to be `onerror="..."`, `onload="..."` and `onclick="..."` in HTML strings
 * @description A content security policy blocks such inline handlers. The markup now carries a data attribute, and one
 * listener on the document does the work. The listeners use the capture phase: `error` and `load` do not bubble.
 */

const warned = new Set<string>();

/** Dev builds only: tell contributors without the R2 art why every cast portrait shows initials. */
export function warnMissingPortrait(src: string): void {
  if (process.env.NODE_ENV === 'production' || warned.has(src)) return;
  warned.add(src);
  // eslint-disable-next-line no-console
  console.warn(`[portrait] missing asset ${src}; run "npm run r2:pull" to fetch the character art`);
}

function showPortrait(img: HTMLImageElement, isShown: boolean): void {
  img.hidden = !isShown;
  if (img.nextElementSibling instanceof HTMLElement) img.nextElementSibling.hidden = isShown;
}

function onImage(event: Event): void {
  const img = event.target;
  if (!(img instanceof HTMLImageElement)) return;
  if (img.hasAttribute('data-portrait')) {
    showPortrait(img, event.type === 'load');
    if (event.type === 'error') warnMissingPortrait(img.src);
  } else if (event.type === 'error' && img.dataset.fallbackSrc) {
    const src = img.dataset.fallbackSrc;
    // Once only: the placeholder can be missing too
    delete img.dataset.fallbackSrc;
    img.src = src;
  }
}

function onClick(event: Event): void {
  if (!(event.target instanceof Element)) return;
  event.target.closest('.objective-header')?.parentElement?.classList.toggle('collapsed');
}

/** Call once at startup. A second call changes nothing: the same listener is added only once. */
export function installMarkupListeners(doc: Document = document): void {
  doc.addEventListener('error', onImage, true);
  doc.addEventListener('load', onImage, true);
  doc.addEventListener('click', onClick, true);
}
