import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Windows only: the first time Chrome, Edge or Brave opens a profile, it tests whether the Windows password is blank by signing in
// with an empty one. Windows counts that as a wrong password, and enough of them lock the account for a while. The browser
// keeps the answer in "Local State", so it is written there first.
export function prepareProfile(dir) {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'Local State');
  const state = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  state.password_manager = { os_password_blank: false, os_password_last_changed: '9000000000000000000', ...state.password_manager };
  writeFileSync(file, JSON.stringify(state));
  return dir;
}
