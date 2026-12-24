/**
 * @file isolate - Cuts a test run off from everything that is saved
 * @description The level editor plays its draft in a frame inside its own page. In that frame, this runs before any other
 * code of the game, so what the game keeps goes to a copy in memory that ends with the frame: no account, no cookie, no
 * storage, no request that writes. Anywhere else it does nothing.
 */

import type { Signals } from '../faults/cable-signal';
import type { FaultVariant } from '../faults/variant';

/** The draft that the editor hands to its frame. It lives on the frame element alone, so no other page can start with it. */
export interface TestRun {
  /** Deliberate faults to play with, for the station of the mission */
  readonly variant?: FaultVariant;
  /** Gets what the simulation has on the cables that are in a wrong port, about once a second */
  readonly report?: (signals: Signals) => void;
  /** The station of the mission, by the name in the address of the level editor */
  readonly site: string;
  readonly layoutText: string;
  /** The folder of the room models, where the layout is that of a copy of the station */
  readonly assets?: string;
}
export type TestFrame = HTMLIFrameElement & { testRun?: TestRun };

const isAccount = (key: string): boolean => /^(?:sb-|sr_auth)/u.test(key);

/** The browser's storage as it was, for the length of the test run */
class CopiedStorage implements Storage {
  private readonly kept_ = new Map<string, string>();

  constructor(from: Storage) {
    for (let i = 0; i < from.length; i++) {
      const key = from.key(i);
      if (key !== null && !isAccount(key)) this.kept_.set(key, from.getItem(key) ?? '');
    }
  }
  get length(): number {
    return this.kept_.size;
  }
  key(index: number): string | null {
    return [...this.kept_.keys()][index] ?? null;
  }
  getItem(key: string): string | null {
    return this.kept_.get(String(key)) ?? null;
  }
  setItem(key: string, value: string): void {
    this.kept_.set(String(key), String(value));
  }
  removeItem(key: string): void {
    this.kept_.delete(String(key));
  }
  clear(): void {
    this.kept_.clear();
  }
}

export function isolate(win: Window & typeof globalThis): void {
  const replace = (on: object, name: string, how: PropertyDescriptor): void => {
    Object.defineProperty(on, name, { configurable: true, ...how });
  };
  for (const name of ['localStorage', 'sessionStorage'] as const) {
    const copy = new CopiedStorage(win[name]);
    replace(win, name, { value: copy });
    // Better no test run than one that writes to the real progress
    if (win[name] !== copy) throw new Error(`the test run has no ${name} of its own`);
  }

  const cookies = new Map<string, string>();
  for (const pair of win.document.cookie.split('; ')) {
    const [name] = pair.split('=', 1);
    if (name && !isAccount(name)) cookies.set(name, pair.slice(name.length + 1));
  }
  // Nobody is asked about statistics here, and none are sent
  cookies.set('sr_analytics_consent', 'denied');
  replace(win.document, 'cookie', {
    get: () => [...cookies].map(([name, value]) => `${name}=${value}`).join('; '),
    set: (text: string) => {
      const [pair] = text.split(';', 1);
      const [name] = pair.split('=', 1);
      if (/;\s*expires=Thu, 01 Jan 1970/iu.test(text)) cookies.delete(name);
      else cookies.set(name, pair.slice(name.length + 1));
    },
  });

  // The account of the editor's page is told to other pages of the browser this way, and a sign-out here would reach it
  replace(win, 'BroadcastChannel', { value: undefined });

  const ask = win.fetch.bind(win);
  replace(win, 'fetch', {
    value: (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const method = (init?.method ?? (input instanceof win.Request ? input.method : 'GET')).toUpperCase();
      if (method === 'GET' || method === 'HEAD') return ask(input, init);

      return Promise.reject(new TypeError(`A test run saves nothing: ${method} was not sent`));
    },
  });
  replace(win.navigator, 'sendBeacon', { value: () => false });
}

/** Undefined in every page but the editor's frame. A frame of another site cannot be read and gives null. */
export const testRun: TestRun | undefined = (window.frameElement as TestFrame | null)?.testRun;

if (testRun) isolate(window);
