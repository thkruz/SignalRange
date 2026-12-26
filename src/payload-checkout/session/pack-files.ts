/**
 * @file Pack the ground system's files for a checkpoint
 * @description A checkpoint goes to browser storage and to the player's account,
 * so it must stay small. Each content is kept once, text as text, a picture of
 * the scene only as a mark, and the logs that nothing needs after a restore not at all.
 */

import type { SavedFiles } from '@klgs/host/fs';

/** Recorded telemetry and dish angles. A restored session starts these logs again. */
const LEFT_OUT = /\/(?:packets|tracking)\.jsonl$/u;
export const isLeftOut = (path: string): boolean => LEFT_OUT.test(path);
const IS_TEXT = /\.(?:json|jsonl|bak)$/u;

type Content = { text: string } | { base64: string } | 'scene';

export interface PackedFiles {
  folders: string[];
  contents: Content[];
  /** Path, time and the place of its content in `contents`. */
  files: [path: string, mtimeMs: number, content: number][];
}

export function toBase64(bytes: Uint8Array): string {
  let text = '';
  for (const byte of bytes) {
    text += String.fromCharCode(byte);
  }
  return btoa(text);
}

export const fromBase64 = (text: string): Uint8Array => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

export function packFiles(saved: SavedFiles, scene: Uint8Array): PackedFiles {
  const sceneBase64 = toBase64(scene);
  const places = new Map<string, number>();
  const contents: Content[] = [];
  const files = saved.files
    .filter(({ path }) => !isLeftOut(path))
    .map(({ path, data, mtimeMs }): PackedFiles['files'][number] => {
      let place = places.get(data);
      if (place === undefined) {
        place = contents.length;
        places.set(data, place);
        if (data === sceneBase64) {
          contents.push('scene');
        } else {
          contents.push(IS_TEXT.test(path) ? { text: new TextDecoder('utf-8', { ignoreBOM: true }).decode(fromBase64(data)) } : { base64: data });
        }
      }
      return [path, mtimeMs, place];
    });
  return { folders: saved.folders, contents, files };
}

export function unpackFiles(packed: PackedFiles, scene: Uint8Array): SavedFiles {
  const contents = packed.contents.map((content) => {
    if (content === 'scene') {
      return toBase64(scene);
    }
    return 'text' in content ? toBase64(new TextEncoder().encode(content.text)) : content.base64;
  });
  return { folders: packed.folders, files: packed.files.map(([path, mtimeMs, place]) => ({ path, mtimeMs, data: contents[place] })) };
}
