/** How far down the wide banner sits on each mission's card (percent), mission 1 first: 0 shows the top of the picture. */
const BANNER_PERCENT: Record<string, readonly number[]> = {
  nats: [15, 15, 35, 25, 85, 50, 10, 60, 20, 35, 50, 80, 30, 25, 15, 45, 50, 25, 75, 45, 30, 20, 40, 60],
  'nats-eu': [30, 50, 40, 20, 35, 25, 30, 15, 60, 35, 40, 30, 30, 50, 40, 30, 35, 45, 45, 50, 20, 40, 50, 20, 15, 50, 20, 50],
};

/** Frame existing artwork without changing menu geometry between selections. */
export function selectionArtworkPosition(imageUrl: string): string {
  const positions: Record<string, string> = {
    'signal-hunter/2/card.png': '50% 0%', // Milky Way above the station.
    'signal-hunter/4/card.png': '50% 10%', // Lightning above the mountain ridge.
  };
  if (positions[imageUrl]) {
    return positions[imageUrl];
  }
  const card = /^(nats|nats-eu)\/(\d+)\/card\.webp$/u.exec(imageUrl);
  const percent = card && BANNER_PERCENT[card[1]][Number(card[2]) - 1];
  if (typeof percent === 'number') {
    return `50% ${percent}%`;
  }
  if (imageUrl.startsWith('home-sdr/')) {
    return '50% 55%';
  }
  // Frontline (S1-S16): the equipment is in the lower half of the picture
  if (/^frontline\/(cards\/|physical\/(site|card)-forward)/u.test(imageUrl)) {
    return '50% 65%';
  }
  return '50% 30%';
}
