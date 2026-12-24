import { existsSync } from 'node:fs';
import { join } from 'node:path';

/** Brave, Chrome or Edge as installed on Windows; undefined means the browser Playwright brings */
export function installedBrowser() {
  const roots = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)']].filter(Boolean);
  const apps = ['BraveSoftware/Brave-Browser/Application/brave.exe', 'Google/Chrome/Application/chrome.exe', 'Microsoft/Edge/Application/msedge.exe'];
  return apps.flatMap((app) => roots.map((root) => join(root, app))).find((path) => existsSync(path));
}
