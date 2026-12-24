/** The brightest pixel of a JPEG, 0 to 255. Needs a browser. */
export async function brightestPixel(jpeg: Uint8Array): Promise<number> {
  const bitmap = await createImageBitmap(new Blob([new Uint8Array(jpeg)], { type: 'image/jpeg' }));
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) {
    throw new Error('No canvas to read the picture with');
  }
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  let brightest = 0;
  for (let i = 0; i < data.length; i += 4) {
    brightest = Math.max(brightest, data[i], data[i + 1], data[i + 2]);
  }
  return brightest;
}
