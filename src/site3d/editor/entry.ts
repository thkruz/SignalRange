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

let editor: LevelEditor | undefined;

export const isEditorOpen = (): boolean => editor !== undefined;

export function showEditor(site: string): void {
  hideEditor();
  editor = new LevelEditor(site);
  if (__DEV_HOOKS__) window.levelEditor = editor;
  void editor.open();
}

export function hideEditor(): void {
  editor?.close();
  editor = undefined;
  if (__DEV_HOOKS__) window.levelEditor = undefined;
}
