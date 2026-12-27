import { createRequire } from 'node:module';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

const { cleanAsset } = createRequire(import.meta.url)('../../scripts/strip-metadata.js') as {
  cleanAsset: (name: string, bytes: Buffer) => Buffer;
};

const SECRET = 'some-model.safetensors';
const picture = () => sharp({ create: { width: 24, height: 16, channels: 3, background: '#4a7' } }).withExif({ IFD0: { ImageDescription: SECRET } });
const pixels = (bytes: Buffer) => sharp(bytes).raw().toBuffer();

/** A PNG text chunk, as image generators write them (the CRC is not read by the cleaner) */
function withPngText(png: Buffer): Buffer {
  const text = Buffer.from(`prompt\0${SECRET}`, 'latin1');
  const head = Buffer.alloc(8);
  head.writeUInt32BE(text.length, 0);
  head.write('tEXt', 4, 'latin1');
  return Buffer.concat([png.subarray(0, 33), head, text, Buffer.alloc(4), png.subarray(33)]);
}

function riffChunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.write(type, 0, 'latin1');
  head.writeUInt32LE(data.length, 4);
  return Buffer.concat([head, data, Buffer.alloc(data.length % 2)]);
}

function glb(json: object, bin: Buffer): Buffer {
  const text = Buffer.from(JSON.stringify(json).padEnd(Math.ceil(JSON.stringify(json).length / 4) * 4));
  const body = Buffer.concat([bin, Buffer.alloc((4 - (bin.length % 4)) % 4)]);
  const u32 = (...n: number[]) => Buffer.from(new Uint32Array(n).buffer);
  return Buffer.concat([u32(0x46546c67, 2, 28 + text.length + body.length, text.length, 0x4e4f534a), text, u32(body.length, 0x004e4942), body]);
}

describe('metadata is removed before an upload', () => {
  it.each(['png', 'jpeg', 'webp'] as const)('%s: same pixels, nothing about the maker', async (format) => {
    const made = await picture().toFormat(format).toBuffer();
    const before = format === 'png' ? withPngText(made) : made;
    expect(before.includes(SECRET)).toBe(true);
    const after = cleanAsset(`a.${format}`, before);
    expect(after.includes(SECRET)).toBe(false);
    expect((await sharp(after).metadata()).exif).toBeUndefined();
    expect(await pixels(after)).toEqual(await pixels(made));
    expect(cleanAsset(`a.${format}`, after)).toEqual(after);
  });

  it('refuses a JPEG that is turned by its EXIF data', async () => {
    const turned = await sharp({ create: { width: 8, height: 4, channels: 3, background: '#000' } })
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer();
    expect(() => cleanAsset('a.jpg', turned)).toThrow(/turned/u);
  });

  it('mp3: only the frames stay', () => {
    const frames = Buffer.from([0xff, 0xfb, 0x90, 0x64, 1, 2, 3, 4]);
    const id3 = Buffer.concat([Buffer.from([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, SECRET.length]), Buffer.from(SECRET)]);
    const id3v1 = Buffer.concat([Buffer.from('TAG'), Buffer.alloc(125)]);
    expect(cleanAsset('a.mp3', Buffer.concat([id3, frames, id3v1]))).toEqual(frames);
  });

  it('wav: sound and loop points stay, the LIST chunk goes', () => {
    const chunks = [riffChunk('fmt ', Buffer.alloc(16)), riffChunk('LIST', Buffer.from(SECRET)), riffChunk('smpl', Buffer.alloc(36)), riffChunk('data', Buffer.from([1, 2, 3]))];
    const body = Buffer.concat([Buffer.from('WAVE'), ...chunks]);
    const after = cleanAsset('a.wav', riffChunk('RIFF', body));
    expect(after.includes(SECRET)).toBe(false);
    expect(after.includes('smpl')).toBe(true);
    expect(after.readUInt32LE(4)).toBe(after.length - 8);
  });

  it('glb: the tool name and the text in a picture inside the model go', async () => {
    const png = withPngText(await picture().png().toBuffer());
    const file = glb(
      {
        asset: { version: '2.0', generator: SECRET, copyright: SECRET },
        images: [{ mimeType: 'image/png', bufferView: 1 }],
        bufferViews: [
          { byteOffset: 0, byteLength: 4 },
          { byteOffset: 4, byteLength: png.length },
        ],
      },
      Buffer.concat([Buffer.from([9, 8, 7, 6]), png])
    );
    const after = cleanAsset('a.glb', file);
    expect(after.includes(SECRET)).toBe(false);
    expect(after.readUInt32LE(8)).toBe(after.length);
    const jsonLength = after.readUInt32LE(12);
    const view = JSON.parse(after.toString('utf8', 20, 20 + jsonLength)).bufferViews[1];
    const bin = after.subarray(28 + jsonLength);
    expect([...bin.subarray(0, 4)]).toEqual([9, 8, 7, 6]);
    expect(await pixels(bin.subarray(view.byteOffset, view.byteOffset + view.byteLength))).toEqual(await pixels(png));
  });

  it('ogg: comments go, and setup and sound packets stay', () => {
    const page = (n: number, flags: number, laces: number[], body: Buffer) => {
      const head = Buffer.alloc(27);
      head.write('OggS', 0, 'latin1');
      head[5] = flags;
      head.writeUInt32LE(77, 14);
      head.writeUInt32LE(n, 18);
      head[26] = laces.length;

      return Buffer.concat([head, Buffer.from(laces), body]);
    };
    const id = Buffer.from('\x01vorbis-id', 'latin1');
    // 300 bytes of comments and 40 of setup, on two pages
    const comments = Buffer.alloc(300, `\x03vorbis ${SECRET} `, 'latin1');
    const setup = Buffer.alloc(40, 5);
    const sound = Buffer.alloc(100, 7);
    const file = Buffer.concat([
      page(0, 2, [id.length], id),
      page(1, 0, [255], comments.subarray(0, 255)),
      page(2, 1, [45, 40], Buffer.concat([comments.subarray(255), setup])),
      page(3, 4, [100], sound),
    ]);
    const after = cleanAsset('a.ogg', file);
    expect(after.includes(SECRET)).toBe(false);
    const second = 28 + id.length;
    expect([after[second + 26], after[second + 27], after[second + 28]]).toEqual([2, 16, 40]);
    expect(after.subarray(second + 29 + 16, second + 29 + 56).equals(setup)).toBe(true);
    expect(after.subarray(-100).equals(sound)).toBe(true);
    // Page numbers run on without a gap
    expect(after.readUInt32LE(after.length - 128 + 18)).toBe(2);
    expect(cleanAsset('a.ogg', after).equals(after)).toBe(true);
  });

  it('a type without a cleaner is refused, not passed on', () => {
    expect(() => cleanAsset('a.flac', Buffer.from('fLaC'))).toThrow(/no metadata cleaner/u);
  });
});
