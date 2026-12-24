/**
 * @file entry - The level editor's own chunk starts here
 * @description The router loads it for developers only; nothing else imports `src/site3d/editor`.
 */

import { LevelEditor } from './editor';

declare global {
  interface Window {
    /** For the browser test */
    levelEditor?: LevelEditor;
  }
}

export function showEditor(site: string): void {
  hideEditor();
  const editor = new LevelEditor(site);
  window.levelEditor = editor;
  void editor.open();
}

export function hideEditor(): void {
  window.levelEditor?.close();
  window.levelEditor = undefined;
}
